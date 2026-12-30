/**
 * AST → Model mapper for the Langium-backed SysML v2 textual parser.
 *
 * {@link astToModel} runs the Langium services on a source string, walks the
 * resulting AST in DOCUMENT ORDER and builds a live {@link Model} through
 * `Model.create` — producing the *exact same element/relationship shapes* the
 * legacy recursive-descent parser produced (see `../parser.ts`), so the
 * serializer and the whole test suite keep working unchanged.
 *
 * Faithfulness contract (mirrors the legacy parser precisely):
 *  - Metaclass names come from {@link TEXTUAL_KEYWORD} (keyword + `def` +
 *    prefixes → concrete metaclass).
 *  - Attribute typing (`: T` on an attribute) is stored as the plain string
 *    `attrs.type`; resolved typing/specialization on any other feature becomes a
 *    real relationship element (FeatureTyping / Subclassification / Subsetting /
 *    Redefinition / ReferenceSubsetting) owned by the feature.
 *  - Cross-references (typings, connection ends, satisfy/allocate/transition
 *    endpoints) are resolved by qualified/relative name AGAINST THE MODEL BUILT
 *    SO FAR — exactly like the single-pass legacy resolver — so forward
 *    references stay unresolved and are preserved textually in `attrs`
 *    (`typeRef` / `sourceRef` / `targetRef` / `specializes` / `redefines` /
 *    `references`) with a `warning` diagnostic.
 *  - `direction` / `multiplicity` / `value` / `reqId` / `text` / `trigger` /
 *    `guard` / `effect` / `expression` / `stateSubaction` / `requirementRole`
 *    are stored on `attrs` with the identical keys the legacy parser used.
 *  - Langium lexer/parser diagnostics are mapped to `error` {@link ParseDiagnostic}s.
 *
 * The grammar itself is a clean-room implementation of the OMG SysML v2 / KerML
 * textual notation (see `sysml.langium` and docs/LICENSES.md).
 */

import {
  Model,
  ModelFactory,
  isDefinition,
  isUsage,
  isMembership,
  isRequirement as isRequirementKind,
  isRelationship,
  isSpecialization,
  globalName,
  plainChain,
  qualifiedSegments,
  refSegments,
  TEXTUAL_KEYWORD,
  unquoteName,
  type ElementId,
  type ElementRecord,
  type AttrValue,
  type ChangeEvent,
} from '@core/index';
import {
  childNamed,
  endCopyProto,
  findTypeFeature,
  inheritsNamed,
  leavesOutOverride,
  namesPayload,
  definitionNotPackage,
  resolveFullName,
  resolveGlobalStep,
  resolveImportTargets,
  resolveRedefinedFeature,
} from '@semantics/bind';
import { generalizationsWithImplicit } from '@semantics/featuring';
import { isKindOf } from '@semantics/metaclasses';
import { CONTROL_NODE_KINDS } from '@core/metamodel';
import { effectiveNameOf, generalizationsOf, goneAround, isRedefinedAway, redefinedClosure } from '@semantics/inheritance';
import {
  EVIDENCE_DEFINITION,
  EVIDENCE_QUALIFIED_NAME,
  FAULT_HYPOTHESIS_DEFINITION,
  FAULT_HYPOTHESIS_QUALIFIED_NAME,
  PROPERTY_PATTERN_DEFINITION,
  PROPERTY_PATTERN_QUALIFIED_NAME,
} from '@semantics/verification-vocabulary';
import { resolveMember } from '@semantics/resolve-names';
import { RM_METADATA_NAME, VERIFICATION_METHOD_VALUES, negatedClauseExpression } from '@semantics/requirements';
import { VERIFICATION_METHOD_DEF } from '@semantics/verify';
import type { AstNode, CstNode } from 'langium';
import { GrammarUtils } from 'langium';
import { ENDS_INHERITED_BY, endsInheritedFrom } from '@semantics/connectors';
import type { ParseResult, ParseDiagnostic } from '../types';
import type { TextRange } from '@validation/types';
import { parseDocument } from './module';
import { trackReads } from './read-tracking';
import { notationsAt } from './unread-notations';
import { NOT_SAVED_MARK, placeLineComments } from './line-comments';
import { findUnterminatedDelimiter } from './lexical-scan';
import { bracePairs, rehomeAfterFault } from './rehome';
import {
  acceptTriggerKindFence,
  codeForParserError,
  expectedFromMessage,
  foundFromMessage,
  refineParserError,
  renderHint,
} from './diagnostic-codes';
import { keywordsAsNames, type KeywordAsName } from './keyword-names';
import type {
  AcceptClause,
  Body,
  Alias,
  Allocate,
  Annotation,
  BehaviorStmt,
  Bind,
  BracketExpr,
  Comment as CommentNode,
  Connect,
  TextualRep as TextualRepNode,
  ControlNode,
  Definition,
  Dependency,
  Derive,
  Doc,
  Expression,
  FirstThen,
  ElseThen,
  IfStmt,
  Import,
  LoopStmt,
  Member,
  Multiplicity,
  Refine,
  RelationshipStmt,
  RequirementClause,
  ReturnStmt,
  Satisfy,
  Specialization,
  StateBehavior,
  Succession,
  Trace,
  Transition,
  Verify,
} from './generated/ast';

/* ───────────────────────── keyword / prefix tables ──────────────────────── */

/** Space-stripped keyword (e.g. `partdef`, `usecase`) → metaclass. */
const KEYWORD_TO_ECLASS = new Map<string, string>();
for (const [eClass, kw] of Object.entries(TEXTUAL_KEYWORD)) {
  KEYWORD_TO_ECLASS.set(kw.replace(/\s+/g, ''), eClass);
}
// `metadata` has no TEXTUAL_KEYWORD entry (the legacy parser never mapped it);
// map it best-effort so the mapper never crashes on a valid metadata keyword.
KEYWORD_TO_ECLASS.set('metadata', 'MetadataUsage');
KEYWORD_TO_ECLASS.set('metadatadef', 'MetadataDefinition');
// The grammar also accepts the `render` alias for rendering usages.
KEYWORD_TO_ECLASS.set('render', 'RenderingUsage');

/** The words KerML reserves and SysML does not (SysML v2 §8.2.2.1.2), which this grammar reads at the start of a declaration. */
const KERML_WORDS: ReadonlySet<string> = new Set(['type', 'classifier', 'class', 'datatype', 'struct', 'behavior', 'interaction', 'function', 'predicate', 'metaclass', 'feature', 'step', 'expr', 'bool', 'inv', 'connector', 'association', 'multiplicity', 'namespace']);

/** The members that annotate what holds them (SysML v2 §8.2.2.4 AnnotatingElement). */
const ANNOTATING_NODES: ReadonlySet<string> = new Set(['Doc', 'Comment', 'TextualRep', 'Annotation']);

const DIRECTIONS = new Set(['in', 'out', 'inout']);

/** Control-node keyword → metaclass (mirrors the legacy CONTROL_NODE_KEYWORD). */
const CONTROL_NODE_ECLASS: Record<string, string> = {
  fork: 'ForkNode',
  join: 'JoinNode',
  merge: 'MergeNode',
  decide: 'DecisionNode',
  initial: 'InitialNode',
  done: 'DoneNode',
};

/** Behavioural action-statement keyword → metaclass (SysML action/state usages). */
/**
 * Is this the short-name-only parallel spelling, `state <M> parallel { … }` (or `exhibit state <M> parallel { … }`)?
 *
 * SysML v2 reserves `parallel` (§7.18.2; BNF `StateUsageBody`: `';' | ( isParallel ?= 'parallel' )? '{' … '}'`), so
 * the spec reads that text as a parallel state with short name `M` and no name. This grammar keeps `parallel` an
 * ordinary identifier, and the parser fills the optional name slot with it, so the reading is taken here instead, on
 * the exact shape only: a short name, then the bare (unquoted) word `parallel`, then nothing but the body. Any other
 * text keeps the name — `state <M> parallel;`, `state <M> parallel : T { … }`, `state <M> 'parallel' { … }` — and the
 * writer quotes a short-named state's name `parallel` before a body, so the reading never changes on a save.
 */
function readsShortNameParallel(node: {
  shortName?: string;
  name?: string;
  body?: AstNode;
  $cstNode?: AstNode['$cstNode'];
}): boolean {
  if (node.shortName === undefined || node.name !== 'parallel' || node.body?.$cstNode === undefined) return false;
  const cst = node.$cstNode;
  if (cst === undefined) return false;
  const head = cst.root.fullText
    .slice(cst.offset, node.body.$cstNode.offset)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  return />\s*parallel\s*$/.test(head);
}

const BEHAVIOR_ECLASS: Record<string, string> = {
  accept: 'AcceptActionUsage',
  send: 'SendActionUsage',
  assign: 'AssignmentActionUsage',
  perform: 'PerformActionUsage',
  exhibit: 'ExhibitStateUsage',
  include: 'IncludeUseCaseUsage',
  terminate: 'ActionUsage',
};

/** Loop-statement keyword → metaclass. */
const LOOP_ECLASS: Record<string, string> = {
  while: 'WhileLoopActionUsage',
  until: 'WhileLoopActionUsage',
  loop: 'WhileLoopActionUsage',
  for: 'ForLoopActionUsage',
};

/* ─────────────────────────── small utilities ────────────────────────────── */

/**
 * Inner text of an `ML_COMMENT` token (`/* … *\/`), trimmed like the lexer.
 *
 * `raw` is typed as `string` by the generated AST but is genuinely `undefined`
 * when error recovery hands back a Comment node whose body never terminated —
 * an unterminated `/*` at end of file. That threw a TypeError out of
 * `parseModel`, so an agent whose only mistake was forgetting `*\/` got a crash
 * instead of a diagnostic. Degrade to an empty body and let the parser's own
 * errors describe the problem.
 */
function stripBlockComment(raw: string | undefined): string {
  if (raw === undefined || raw === null) return '';
  let s = raw;
  if (s.startsWith('/*')) s = s.slice(2);
  if (s.endsWith('*/')) s = s.slice(0, -2);
  return s.trim();
}

/**
 * The source lexeme of a numeric value, when `String(value)` would not
 * reproduce it and only while `Number(lexeme)` still denotes the value.
 *
 * `terminal NUMBER returns number` converts at CST→AST time, so by the time the
 * mapper sees `1500.0` it is the JS number 1500 and re-serializes as `1500`;
 * `1e3` becomes `1000`. The number stays in `attrs.value` — the solver, unit
 * evaluation, conformance and the query engine all read it as a number — and
 * the lexeme travels beside it in `attrs.valueText`, which the serializer
 * prefers only while it still denotes the same number. Clean cases (`= 42`)
 * get no attribute at all, so the model stays byte-identical for them.
 */
function valueTextFor(expr: Expression, value: unknown): { valueText?: string } {
  if (typeof value !== 'number') return { valueText: undefined };
  const lexeme = expr.$cstNode?.text?.trim();
  // Keep the lexeme only while `Number(lexeme)` reproduces the value — the same
  // guard the serializer applies when it reads it back. A folded signed
  // literal written as `- 2` has a lexeme `Number()` cannot parse; storing it
  // would make parse → serialize → parse drift, so it is dropped here.
  return {
    valueText: lexeme && lexeme !== String(value) && Number(lexeme) === value ? lexeme : undefined,
  };
}

/** 1-based line/column of an AST node (falls back to 1,1). */
function posOf(node: AstNode | undefined): { line: number; column: number } {
  const start = node?.$cstNode?.range?.start;
  if (!start) return { line: 1, column: 1 };
  return { line: (start.line ?? 0) + 1, column: (start.character ?? 0) + 1 };
}

/**
 * Position of the end of `text`, used when an error points at the EOF token.
 *
 * Chevrotain's EOF token carries NaN line/column, which reached agents as
 * `NaN:NaN` — a position that cannot be navigated to and that breaks any
 * consumer doing arithmetic on it. An error at end of file is precisely the
 * "you forgot a closing brace" case, so it must report the last real position.
 */
function eofPos(text: string): { line: number; column: number; offset: number } {
  const lines = text.split('\n');
  return {
    line: lines.length,
    column: (lines[lines.length - 1]?.length ?? 0) + 1,
    offset: text.length,
  };
}

/**
 * The LEXER's name for a token: `'ID'` for an identifier, the keyword itself
 * for a keyword. It is the only non-guessing answer to "did the author write a
 * word the grammar knows?", which `refineParserError` needs to tell a
 * misspelled keyword from a stray identifier.
 */
function tokenTypeName(token: unknown): string | undefined {
  return (token as { tokenType?: { name?: string } } | undefined)?.tokenType?.name;
}

/**
 * Full source span of an AST node: 1-based line/column, 0-based offsets.
 *
 * Returns `undefined` when the node carries no CST node — which is exactly the
 * error-recovery case, where the parser synthesised the node and there is no
 * honest position to report. Callers must degrade rather than invent one.
 */
function rangeOf(node: AstNode | undefined): TextRange | undefined {
  return spanOf(node?.$cstNode);
}

function spanOf(cst: CstNode | undefined): TextRange | undefined {
  const r = cst?.range;
  if (!cst || !r) return undefined;
  return {
    start: {
      line: (r.start.line ?? 0) + 1,
      column: (r.start.character ?? 0) + 1,
      offset: cst.offset ?? 0,
    },
    end: {
      line: (r.end.line ?? 0) + 1,
      column: (r.end.character ?? 0) + 1,
      offset: cst.end ?? cst.offset ?? 0,
    },
  };
}

/**
 * Format a multiplicity node back into the legacy compact string form, or
 * `undefined` when there is no bound to format.
 *
 * `[]` and an unclosed `[` both parse (with an error) into a Multiplicity whose
 * `lower` is absent. `String(m.lower)` turned that into the seven letters
 * `undefined`, which the serializer then wrote into the user's file as if it
 * were notation — and `undefined` is a legal `MultTerm` (a QualifiedName
 * bound), so the saved file re-parsed CLEAN, with a phantom feature standing in
 * for the bound the author lost: one error in, zero errors out. A bound that
 * could not be read is simply absent; the parse error stays the honest report
 * of what happened.
 *
 * The same holds half a step along. `[0..]` reads its LOWER bound and not its
 * upper one, and writing the lower alone invents `[0]` — a different,
 * well-formed bound the author never wrote, after which the file checks clean.
 * The `..` is the evidence that a range was meant, so it is read back off the
 * source text with quoted segments removed first (a bound may be an
 * unrestricted name, and `['a..b']` is one bound, not two).
 */
function formatMultiplicity(m: Multiplicity): string | undefined {
  if (m.lower === undefined || m.lower === null) return undefined;
  const lo = String(m.lower);
  if (m.upper !== undefined && m.upper !== null) return `${lo}..${String(m.upper)}`;
  const outsideQuotes = (m.$cstNode?.text ?? '').replace(/'(?:\\.|[^'\\])*'/g, '');
  return outsideQuotes.includes('..') ? undefined : lo;
}

/** The multiplicities of a declaration that could actually be read, in order. */
function readableMultiplicities(mults: Multiplicity[] | undefined): string[] {
  return (mults ?? []).map(formatMultiplicity).filter((m): m is string => m !== undefined);
}

/**
 * A transition's change trigger, `accept when c` (SysML v2 §7.17.8): the signal arrives when `c` goes from false to true, and at
 * once where it is true already (`Observation::ObserveChange` waits only if it is false). Nothing else of a machine runs while a
 * state with no states of its own waits, so `c` keeps its value there and the trigger is an event that arrives only where `c`
 * holds: the event is named by the text, the condition is the guard. Where that is not so, the machine is refused before it is
 * run (`changeTriggerUnread`, `@semantics/mc/config`).
 */
function kindTriggerAttrs(kind: 'when' | 'at', c: Expression): Record<string, AttrValue> {
  // `accept at t`: a time trigger like `accept after d`, with an instant in place of a duration (`timeTriggerLabel`).
  if (kind === 'at') return { timeTrigger: exprText(c), timeTriggerAt: true };
  return { trigger: `when ${exprText(c)}`, guard: exprText(c), changeTrigger: true };
}

/** The clause of a transition's effect that sends, in either form of a transition. */
type SentEffect = { sendPayload?: Expression; sendName?: string; sendVia?: string; sendTo?: string };
/** The clause of a transition's effect that is an action written out. */
type WrittenEffect = { effect?: string; effectType?: string; effectBody?: Body; isEffectAction?: boolean };

/**
 * The path a statement is written with, whose first segment the grammar gives as its `name` and the others as its `chain`, joined
 * as written: `perform b2.act;` is b2's, `perform B::act;` B's. What stands between two of them is taken from their places in the
 * text: `s` is also in the word `assign`.
 */
function writtenPath(node: AstNode & { name?: string; chain: readonly string[] }): string {
  const places = [GrammarUtils.findNodeForProperty(node.$cstNode, 'name'), ...GrammarUtils.findNodesForProperty(node.$cstNode, 'chain')];
  const source = node.$cstNode?.root.fullText ?? '';
  const joined = (i: number): string => {
    const [before, here] = [places[i], places[i + 1]];
    const between = before === undefined || here === undefined ? '' : source.slice(before.end, here.offset).replace(/\/\/[^\n]*|\/\*[^]*?\*\//g, '');
    return between.trim() === '.' ? '.' : '::';
  };
  return node.name! + node.chain.map((seg, i) => joined(i) + seg).join('');
}

/** A satisfier written as a feature chain: two or more segments, each a plain name or a single-quoted unrestricted name. */
const SATISFIER_CHAIN = /^(?:\$::)?(?:[A-Za-z_]\w*::)*(?:[A-Za-z_]\w*|'(?:\\.|[^'\\])*')(?:\.(?:[A-Za-z_]\w*|'(?:\\.|[^'\\])*'))+$/;

/** Verbatim source text of an expression node (trimmed), for free-form fragments. */
function cstText(n: AstNode | undefined): string {
  return (n?.$cstNode?.text ?? '').trim();
}

function exprText(expr: Expression | undefined): string {
  return (expr?.$cstNode?.text ?? '').trim();
}

/**
 * The unit spelled by a bracket operand, as `attrs.unit` stores it: quoted
 * name segments unquoted (`'m/s'` → `m/s`, `SI::'watt hour'` → `SI::watt hour`)
 * and whitespace outside quotes removed (`m / s` → `m/s`), separators kept as
 * written. Quotes are the notation's escape, not part of the unit; the
 * serializer puts them back (`unitLexeme`) only where the grammar needs them.
 */
function unitTextOf(text: string): string {
  return text.replace(/'((?:\\.|[^'\\])*)'|\s+/g, (_m, inner: string | undefined) =>
    inner === undefined ? '' : inner.replace(/\\(.)/g, '$1'),
  );
}

/* ───────────────────────── shared name resolution ───────────────────────── */

/** Enclosing-scope chain (innermost → outermost → null root scope). */
function scopeChain(model: Model, scopeOwnerId: ElementId | null): Array<ElementId | null> {
  const scopes: Array<ElementId | null> = [];
  let cur: ElementId | null = scopeOwnerId;
  const guard = new Set<ElementId>();
  while (cur != null && !guard.has(cur)) {
    scopes.push(cur);
    guard.add(cur);
    cur = model.get(cur)?.ownerId ?? null;
  }
  scopes.push(null);
  return scopes;
}

function nameMatches(e: ElementRecord, seg: string): boolean {
  return e.declaredName === seg || e.declaredShortName === seg;
}

/**
 * Can a usage-scoped mirror of `el` be materialised for a connector end?
 *
 * Only FEATURES are mirrored. A definition, package or relationship reached
 * through inheritance is named, not owned: copying one would invent a nested
 * definition nobody wrote, so those bind directly instead.
 */
function isMaterialisableFeature(el: ElementRecord): boolean {
  return (
    !isDefinition(el.eClass) &&
    !isRelationship(el.eClass) &&
    el.eClass !== 'Package' &&
    el.eClass !== 'LibraryPackage'
  );
}

/* ─────────────── connector feature-chain endpoint resolution ─────────────── */

/**
 * Connector-family metaclasses whose textual endpoints (`connect a.p to b.p`)
 * are FEATURE CHAINS: a later segment may name a feature declared on the TYPE
 * of the usage reached by the earlier segments (or on the type of an enclosing
 * usage, for a bare `p`). Only these classes get chain materialization —
 * transitions, satisfies, aliases, typings etc. keep the plain resolver.
 */
const CHAIN_CONNECTOR_CLASSES = new Set([
  'ConnectionUsage',
  'Connector',
  'InterfaceUsage',
  'BindingConnectorAsUsage',
  'Flow',
  'FlowUsage',
]);

/**
 * Ensure `owner` has a usage-scoped feature mirroring the type-owned `proto`:
 * reuse an existing same-named child, else materialize an IMPLICIT nested usage
 * (`attrs.implicit === true`, suppressed by the serializer) that redefines
 * `proto`. This is the standard implicit-feature materialization that keeps
 * `connect a.p to b.p` endpoints distinct per usage (no self-edges) and owned
 * by the usage (so IBD edges land on the usage nodes).
 *
 * `head` is the name the text wrote for it. A copy is named by the feature it redefines (`M` found D1's `M`, and
 * the most specific feature D4 has for it is `N2`: the copy is `N2`), which the next parse may not resolve to the
 * copy; the copy keeps the name the author wrote (`attrs.endHead`), and the serializer writes that.
 */
function ensureImplicitFeature(
  model: Model,
  owner: ElementRecord,
  proto: ElementRecord,
  head?: string,
): ElementRecord {
  // An unnamed redefinition (`attribute :>> load`) is named by what it redefines.
  const name = proto.declaredName ?? proto.declaredShortName ?? effectiveNameOf(model, proto) ?? '';
  const existing = childNamed(model, owner.id, name);
  if (existing) return existing;
  const attrs: Record<string, AttrValue> = { implicit: true };
  if (head !== undefined && head !== name) attrs.endHead = head;
  if (typeof proto.attrs.direction === 'string') attrs.direction = proto.attrs.direction;
  // DETERMINISTIC id (no randomness): a stable hash of a fixed prefix + the
  // owner's QUALIFIED NAME + the feature name. The qualified-name path is stable
  // across parses and across collab clients (it is built from declared names,
  // not the random per-element UUIDs), so re-derivation and concurrent clients
  // converge on the SAME id instead of minting duplicate same-named implicit
  // features. `<owner-qname>::name` is unique (a name is unique among an owner's
  // children), so the id is collision-safe.
  const ownerQName = model.qualifiedName(owner.id);
  const fid = implicitId('impl', ownerQName, name);
  // A copy of an unnamed redefinition takes the name it is found by: unnamed, two sibling copies
  // (`part :>> a; part :>> b;`) shared one qualified name, and their own copies' ids collided.
  const unnamed = proto.declaredName === undefined && proto.declaredShortName === undefined;
  const created = model.create(proto.eClass, {
    id: model.has(fid) ? undefined : fid,
    ownerId: owner.id,
    declaredName: unnamed && name !== '' ? name : proto.declaredName,
    declaredShortName: proto.declaredShortName,
    attrs,
  });
  const rid = implicitId('impl-redef', ownerQName, name);
  model.create('Redefinition', {
    id: model.has(rid) ? undefined : rid,
    ownerId: created.id,
    source: [created.id],
    target: [proto.id],
  });
  return created;
}

/** Deterministic, collision-safe id from a prefix + parts (FNV-1a, no randomness). */
function implicitId(prefix: string, ...parts: string[]): string {
  const key = parts.join(' ');
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const hex = (h >>> 0).toString(16).padStart(8, '0');
  return `${prefix}-${hex}`;
}

/** The names leading from `cur` to what its alias `name` stands for, when that is inside the alias's own owner. */
function aliasPath(model: Model, cur: ElementRecord, name: string): string[] | undefined {
  for (const o of [cur, ...generalizationsWithImplicit(model, cur.id)]) {
    const alias = model.children(o.id).find((c) => c.eClass === 'Membership' && nameMatches(c, name));
    if (alias === undefined) continue;
    const path: string[] = [];
    let at = model.get(alias.target?.[0] ?? '');
    while (at && at.id !== o.id) {
      const n = at.declaredName ?? at.declaredShortName;
      if (n === undefined || n === name) return undefined;
      path.unshift(n);
      at = at.ownerId === null ? undefined : model.get(at.ownerId);
    }
    return at && path.length > 0 ? path : undefined;
  }
  return undefined;
}

/**
 * Walk a chain `segs` starting from `anchor`. Each segment prefers a direct
 * containment child; failing that, a feature inherited through the type
 * closure. `commit=false` is a side-effect-free dry run (an inherited feature
 * is traversed as the type-owned prototype itself); `commit=true` materializes
 * an implicit usage-scoped feature per inherited hop. Both modes visit the
 * same names, so a successful dry run guarantees a successful commit.
 */
function walkChain(
  model: Model,
  anchor: ElementRecord,
  segs: string[],
  commit: boolean,
): ElementRecord | undefined {
  let cur = anchor;
  const left = [...segs];
  let hops = 0;
  while (left.length > 0) {
    const seg = left.shift()!;
    const direct = childNamed(model, cur.id, seg);
    if (direct && direct.eClass !== 'Membership') {
      cur = direct;
      continue;
    }
    const proto = direct ? undefined : findTypeFeature(model, cur, seg);
    if (!proto || proto.eClass === 'Membership') {
      // `p.pq` under `alias pq for q;`, written in `p` or in what types it: the path of what the alias stands for.
      const path = aliasPath(model, cur, seg);
      if (path === undefined || ++hops > 8) return undefined;
      left.unshift(...path);
      continue;
    }
    cur = commit ? ensureImplicitFeature(model, cur, proto, seg) : proto;
  }
  return cur;
}

/**
 * Resolve a connector endpoint reference as a feature chain, materializing
 * implicit usage-scoped features for segments that live on types. Returns the
 * usage-scoped endpoint element, or `undefined` when the chain is genuinely
 * unresolvable (in which case NO implicit element is created — resolution is
 * dry-run first, so a half-resolvable `a.b.missing` leaves no debris).
 */
function resolveChainEnd(
  model: Model,
  ref: string,
  scopeOwnerId: ElementId | null,
  unsettled?: { copy: boolean },
): ElementRecord | undefined {
  const byStep = resolveGlobalStep(model, ref, scopeOwnerId, (r) => resolveChainEnd(model, r, scopeOwnerId, unsettled));
  if (byStep !== undefined) return byStep.hit;
  const global = globalName(ref);
  const segs = refSegments(global ?? ref);
  if (segs.length === 0) return undefined;
  const scopes = global === undefined ? scopeChain(model, scopeOwnerId) : [null];

  const [head, ...rest] = segs;
  const tryAnchor = (anchor: ElementRecord): ElementRecord | undefined => {
    if (!walkChain(model, anchor, rest, false)) return undefined; // dry run
    return walkChain(model, anchor, rest, true);
  };

  // ANCHOR DISCOVERY uses the spec walk (owned + alias → inherited → imported,
  // outward), so `connect a to x` finds the `x` a supertype contributes instead
  // of an unrelated `x` in an enclosing package. But an anchor reached through
  // INHERITANCE OR A TYPE is only a prototype: binding the endpoint to it
  // directly would make every usage of the same definition share one endpoint
  // element, collapsing `connect a.p to b.p` into a self-edge on the
  // definition. Such an anchor is MATERIALISED as a usage-scoped implicit
  // feature instead — which is what keeps `battery.powerOut` distinct per
  // connection in examples/uav-isr.sysml.
  //
  // INHERITANCE, and nothing else. The test is that the anchor's owner is in
  // the scope's own generals closure — NOT merely "the scope does not own it",
  // which was also true of a member reached through `import Lib::*;`. A package
  // inherits nothing, so there is no prototype to mirror there: mirroring one
  // fabricated an implicit `P::x` plus a Redefinition and bound the connector
  // to the invention instead of the imported feature. An imported anchor is a
  // real element the author named; it binds directly.
  //
  // Every LATER segment stays with walkChain for the same reason: it prefers
  // containment and materialises per inherited hop.
  for (const s of scopes) {
    const hit = resolveMember(model, s, head);
    if (!hit) continue;
    const scopeEl = s === null ? undefined : model.get(s);
    const inherited =
      s !== null &&
      hit.ownerId != null &&
      hit.ownerId !== s &&
      generalizationsWithImplicit(model, s).some((g) => g.id === hit.ownerId);
    if (!inherited || scopeEl === undefined || !isMaterialisableFeature(hit)) {
      const end = tryAnchor(hit);
      if (end) return end;
      continue;
    }
    // The copy mirrors the MOST SPECIFIC inherited feature, as {@link findTypeFeature} picks a later
    // segment's: in `part q : Q2 { bind p.load = L; }` the name finds Q's declared `L`, but Q2's
    // `attribute :>> L = 50.0` redefines it, and a copy redefining Q's L read the general value (or
    // none) in q — every surface then let P's default stand where the binding gives 50. Only the ONE
    // most specific: where two general types each redefine it (MI1's Q2 and Q3, a clash), neither is.
    const proto = endCopyProto(model, scopeEl, head, hit);
    if (!walkChain(model, proto, rest, false)) continue; // dry run before materializing
    if (unsettled && leavesOutOverride(model, scopeEl, head, proto)) unsettled.copy = true;
    const anchor = ensureImplicitFeature(model, scopeEl, proto, head);
    const end = walkChain(model, anchor, rest, true);
    if (end) return end;
  }
  // Containment fallback: a name `resolveName` does not enumerate (a named
  // relationship element) can still be a connector end.
  for (const s of scopes) {
    const kids = s === null ? model.roots() : model.children(s);
    const hit = kids.find((e) => nameMatches(e, head));
    if (hit) {
      const end = tryAnchor(hit);
      if (end) return end;
    }
  }
  // Finally a bare `p` naming a feature of an enclosing usage's TYPE.
  for (const s of scopes) {
    if (s === null) continue;
    const scopeEl = model.get(s);
    if (!scopeEl) continue;
    const proto = findTypeFeature(model, scopeEl, head);
    if (!proto) continue;
    if (!walkChain(model, proto, rest, false)) continue; // dry run before materializing
    const anchor = ensureImplicitFeature(model, scopeEl, proto, head);
    const end = walkChain(model, anchor, rest, true);
    if (end) return end;
  }
  return undefined;
}

/**
 * `els` with the connectors a package (or the file's root) owns after all the others, each group in its own order.
 * A connector's chain end is made of the end copies the walk finds on the types it passes through: a package-level
 * `bind Y = top.a.a.load` written BEFORE the definition `T1 { bind a.load = L; part a : T0; }` found only T0's `load`
 * (T1's own `bind` had no end copy yet), where written after it finds T1's copy that redefines T0's, so the chain end
 * redefined less in one text order than in the other. A package-level connector is owned by no type, so no other
 * connector is made of what it leaves: resolving it last gives the closure of its end in either order of the text.
 */
function packageLevelLast(model: Model, els: readonly ElementRecord[]): ElementRecord[] {
  const packageLevel = (el: ElementRecord): boolean => {
    if (!CHAIN_CONNECTOR_CLASSES.has(el.eClass)) return false;
    if (el.ownerId === null) return true;
    const owner = model.get(el.ownerId)?.eClass;
    return owner === 'Package' || owner === 'LibraryPackage';
  };
  return [...els.filter((el) => !packageLevel(el)), ...els.filter(packageLevel)];
}

/**
 * Post-type-binding pass: re-resolve still-textual connector endpoints as
 * feature chains. Needed when a chain traverses a type only bound AFTER parse
 * time (a standard-library type resolved by `resolveTypeReferences`). Safe to
 * re-run (idempotent: implicit features are found and reused, resolved
 * endpoints are skipped). Exposed via the text module for the UI store; the
 * mapper runs the same logic at parse time for types known in-source.
 *
 * @returns the number of endpoint references newly resolved.
 */
export function resolveConnectorFeatureChains(model: Model): number {
  let resolved = 0;
  model.transaction(() => {
    for (const el of packageLevelLast(model, model.all())) {
      if (!CHAIN_CONNECTOR_CLASSES.has(el.eClass)) continue;
      if (el.attrs.isLibrary === true) continue;
      resolved += resolveChainEndpointsOf(model, el);
    }
    inheritConnectionEnds(model);
  });
  return resolved;
}

/** The names of a path and what stands between them, quoted names whole. */
const PATH_PARTS = /'(?:\\.|[^'\\])*'|::|\.|[^.:'\s]+/g;

/** What a connection has of the one whose ends it inherits, beside the ends. */
const INHERITED_END_ATTRS = ['sourceEndName', 'targetEndName', 'sourceCrossMult', 'targetCrossMult'] as const;

/**
 * Give a connection that writes no ends (`connection :>> l { attribute cap = 5; }`) those of the one it redefines or subsets
 * ({@link endsInheritedFrom}), as its owner has them: the path the other was written by, read in this one's owner, so a part
 * the owner redefines is the part it joins there. `attrs.endsInherited` keeps which, and Save leaves them out while they are.
 * Read again after an edit ({@link settleInheritedEnds}), they follow the other's; one a person moved is the connection's own.
 *
 * @returns the ends that connections had and have no more.
 */
function inheritConnectionEnds(model: Model): ElementId[] {
  const left: ElementId[] = [];
  // Down from the model's own packages: the library is ten times what most models are, and this is done after every edit.
  const able: ElementRecord[] = [];
  const todo = [...model.roots()].reverse();
  while (todo.length > 0) {
    const el = todo.pop()!;
    if (el.attrs.isLibrary === true) continue;
    if (ENDS_INHERITED_BY.has(el.eClass)) able.push(el);
    todo.push(...[...model.children(el.id)].reverse());
  }
  // First which ends are a connection's own now, then those that follow them, whichever is written first.
  const own = new Set<ElementId>();
  for (const el of able) {
    const had = el.attrs.endsInherited;
    if (had === undefined || had === `${el.source?.[0]} ${el.target?.[0]}`) continue;
    own.add(el.id);
    left.push(...String(had).split(' ').filter((id) => model.has(id)));
    model.setAttrs(el.id, { endsInherited: undefined });
  }
  for (const el of able) {
    if (own.has(el.id)) continue;
    const had = el.attrs.endsInherited;
    const from = endsInheritedFrom(model, el);
    const ends = [from?.source, from?.target].map((side) => (side?.length === 1 ? model.get(side[0]!) : undefined));
    if (from === undefined || ends[0] === undefined || ends[1] === undefined) {
      if (had === undefined) continue;
      left.push(...(el.source ?? []), ...(el.target ?? []));
      model.update(el.id, { source: [], target: [] });
      model.setAttrs(el.id, Object.fromEntries(['endsInherited', 'sourceChain', 'targetChain', ...INHERITED_END_ATTRS].map((k) => [k, undefined])));
      continue;
    }
    const [source, target] = (['source', 'target'] as const).map((side, i) => {
      const chain = from.attrs[`${side}Chain`];
      const path = typeof chain === 'string' ? chain : pathBelow(model, ends[i]!, from.ownerId);
      const here = path === undefined || el.ownerId === from.ownerId ? undefined : resolveChainEnd(model, path, el.ownerId);
      return { id: (here ?? ends[i]!).id, chain: path !== undefined && here !== undefined && chainBeyondOwnership(model, here, path, el.ownerId) ? path : undefined };
    });
    const now = `${source!.id} ${target!.id}`;
    const attrs: Record<string, AttrValue | undefined> = { endsInherited: now, sourceChain: source!.chain, targetChain: target!.chain };
    for (const k of INHERITED_END_ATTRS) attrs[k] = from.attrs[k];
    if (had !== now) {
      if (had !== undefined) left.push(...el.source!, ...el.target!);
      model.update(el.id, { source: [source!.id], target: [target!.id] });
    }
    if (Object.entries(attrs).some(([k, v]) => el.attrs[k] !== v)) model.setAttrs(el.id, attrs);
  }
  return left;
}

/**
 * Read the inherited ends of connections again after `events`, the changes of one edit: the end of the connection they
 * redefine was moved, a part on the way was redefined, renamed or removed. An edit of values alone changes none.
 *
 * @returns the owners of the ends they had and have no more, whose copies nothing may refer to now.
 */
export function settleInheritedEnds(model: Model, events: readonly ChangeEvent[]): ElementId[] {
  const moves = (ev: ChangeEvent): boolean =>
    ev.type !== 'update' || (ev.element !== undefined && ENDS_INHERITED_BY.has(ev.element.eClass)) || (ev.fields ?? []).some((f) => f !== 'attrs');
  if (!events.some(moves)) return [];
  const left = model.transaction(() => inheritConnectionEnds(model));
  return [...new Set(left.flatMap((id) => (model.has(id) ? model.ancestors(id).map((a) => a.id) : [])))];
}

/** The path of `el` from `scope`, by the names of its owners; undefined where it is not below it, or one has no name. */
function pathBelow(model: Model, el: ElementRecord, scope: ElementId | null): string | undefined {
  const steps: string[] = [];
  for (let cur: ElementRecord | undefined = el; cur !== undefined && cur.id !== scope; cur = cur.ownerId === null ? undefined : model.get(cur.ownerId)) {
    const name = effectiveNameOf(model, cur);
    if (name === undefined) return undefined;
    steps.unshift(/^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replace(/[\\']/g, '\\$&')}'`);
    if (cur.ownerId === scope) return steps.join('.');
  }
  return undefined;
}

/**
 * Does the dotted path `written` name its end through features the end's owners do not spell? A path such as
 * `engine.fuelOut`, whose end is owned by `engine`, owned in turn by the connector's scope, is recovered from ownership;
 * a path through a typed usage (`b.q.inner` resolving to a definition's `inner`) is not.
 */
function chainBeyondOwnership(model: Model, end: ElementRecord, written: string, scope: ElementId | null): boolean {
  const segs = written.split('.');
  if (segs.length < 2) return false;
  let cur: ElementRecord | undefined = end;
  for (let i = segs.length - 1; i >= 0; i--) {
    if (cur === undefined || (cur.declaredName ?? cur.declaredShortName) !== segs[i]) return true;
    cur = cur.ownerId === null ? undefined : model.get(cur.ownerId);
  }
  return (cur?.id ?? null) !== scope;
}

/** Chain-resolve the still-textual endpoints of one connector. @returns count. */
function resolveChainEndpointsOf(model: Model, el: ElementRecord): number {
  let n = 0;
  const scope = el.ownerId;
  // A connector (a binding, a `connect`, an interface, a flow) whose end copy hides an override it cannot choose between
  // is left unread ({@link leavesOutOverride}): the editor's mark for a binding the page cannot follow, which withholds
  // the scope that owns it on every surface.
  const unsettled = { copy: false };
  if (typeof el.attrs.sourceRef === 'string' && (el.source?.length ?? 0) === 0) {
    const r = resolveChainEnd(model, el.attrs.sourceRef, scope, unsettled);
    if (r && r.id !== el.id) {
      model.update(el.id, { source: [r.id] });
      // A path the end's owners do not spell stays beside the end it resolved to: the ports along it conjugate what the
      // end carries. A path ownership spells is read from the owners, and the model keeps no copy of it.
      const written = el.attrs.sourceRef;
      model.setAttrs(el.id, { sourceRef: undefined, ...(chainBeyondOwnership(model, r, written, scope) ? { sourceChain: written } : {}) });
      n++;
    }
  }
  if (typeof el.attrs.targetRef === 'string' && (el.target?.length ?? 0) === 0) {
    const r = resolveChainEnd(model, el.attrs.targetRef, scope, unsettled);
    if (r && r.id !== el.id) {
      model.update(el.id, { target: [r.id] });
      // A path the end's owners do not spell stays beside the end it resolved to: the ports along it conjugate what the
      // end carries. A path ownership spells is read from the owners, and the model keeps no copy of it.
      const written = el.attrs.targetRef;
      model.setAttrs(el.id, { targetRef: undefined, ...(chainBeyondOwnership(model, r, written, scope) ? { targetChain: written } : {}) });
      n++;
    }
  }
  if (unsettled.copy && el.attrs.copyHides !== true) model.setAttrs(el.id, { partedEnd: true, copyHides: true });
  n += resolveEndFeatureChains(model, el);
  return n;
}

/**
 * The owned end features of a connection written as a list of three or more ends or as a body of `end … references`
 * ends (SysML v2 §8.2.2.13): an end whose reference is a feature chain (`b.p`) names the usage-scoped feature the chain
 * reaches, exactly as the end of a binary connector does ({@link resolveChainEnd}), so the end is read against that
 * feature and not the definition's. The path as written stays on the relationship (`attrs.chain`) for the writer. A
 * chain that does not resolve is left as it was (unchecked). Idempotent.
 */
function resolveEndFeatureChains(model: Model, el: ElementRecord): number {
  let n = 0;
  for (const end of model.children(el.id)) {
    if (end.attrs.isEnd !== true) continue;
    const rels = model.relationshipsFrom(end.id).filter((r) => r.eClass === 'ReferenceSubsetting');
    if (rels.length !== 1) continue;
    const rel = rels[0]!;
    const chain = rel.attrs.chain;
    if (typeof chain !== 'string' || !chain.includes('.')) continue;
    const r = resolveChainEnd(model, chain, el.ownerId);
    if (r && r.id !== end.id && rel.target?.[0] !== r.id) {
      model.update(rel.id, { target: [r.id] });
      n++;
    }
  }
  bindBodyEnds(model, el);
  return n;
}

/**
 * A connection or interface whose ends are written in its body (`connection c : D { end :>> a ::> x; end :>> b ::> y; }`,
 * SysML v2 §7.13.2) connects the features they reference, as `connect a ::> x to b ::> y` does. Two such ends become its
 * `source` and `target`, with the definition end each redefines by name, so every reading of a binary connection sees
 * them. `bodyEnds` tells Save that the body spells them; three or more are read end by end, like the list form.
 * An end with no `:>>` is matched by position (KerML checkFeatureEndRedefinition). Idempotent.
 */
function bindBodyEnds(model: Model, el: ElementRecord): void {
  if (el.eClass !== 'ConnectionUsage' && el.eClass !== 'InterfaceUsage') return;
  const cur = model.get(el.id);
  if (cur === undefined || cur.attrs.naryList === true) return;
  if (cur.attrs.bodyEnds !== true && ((cur.source?.length ?? 0) > 0 || (cur.target?.length ?? 0) > 0)) return;
  if (typeof cur.attrs.sourceRef === 'string' || typeof cur.attrs.targetRef === 'string') return;
  const read: { ref: ElementId; chain?: string; name?: string; cross?: AttrValue }[] = [];
  for (const end of model.children(el.id)) {
    if (end.attrs.isEnd !== true) continue;
    const from = model.relationshipsFrom(end.id);
    const refs = from.filter((r) => r.eClass === 'ReferenceSubsetting');
    const ref = refs.length === 1 ? refs[0]!.target?.[0] : undefined;
    if (ref === undefined) return;
    const redefined = from.filter((r) => r.eClass === 'Redefinition').flatMap((r) => r.target ?? []);
    const named = redefined.length === 1 ? model.get(redefined[0]!) : undefined;
    const name = named ? effectiveNameOf(model, named) : undefined;
    const written = refs[0]!.attrs.chain;
    const target = model.get(ref);
    read.push({
      ref,
      ...(typeof written === 'string' && target && chainBeyondOwnership(model, target, written, el.ownerId) ? { chain: written } : {}),
      ...(name !== undefined ? { name } : {}),
      ...(end.attrs.endCrossMult !== undefined ? { cross: end.attrs.endCrossMult } : {}),
    });
  }
  if (read.length < 2) return;
  if (read.length > 2) {
    if (cur.attrs.bodyEnds !== true) model.setAttrs(el.id, { bodyEnds: true });
    return;
  }
  const [a, b] = read as [(typeof read)[0], (typeof read)[0]];
  if (cur.source?.[0] === a.ref && cur.target?.[0] === b.ref) return;
  model.update(el.id, { source: [a.ref], target: [b.ref] });
  model.setAttrs(el.id, {
    bodyEnds: true,
    ...(a.chain ? { sourceChain: a.chain } : {}),
    ...(b.chain ? { targetChain: b.chain } : {}),
    ...(a.name ? { sourceEndName: a.name } : {}),
    ...(b.name ? { targetEndName: b.name } : {}),
    ...(a.cross !== undefined ? { sourceCrossMult: a.cross } : {}),
    ...(b.cross !== undefined ? { targetCrossMult: b.cross } : {}),
  });
}

/* ─────────────────────────────── the mapper ─────────────────────────────── */

/** The SysproseVerification carriers, both spellings, as the readers accept them. */
const UNREAD_ABOUT_CARRIERS: ReadonlySet<string> = new Set([
  EVIDENCE_DEFINITION,
  EVIDENCE_QUALIFIED_NAME,
  FAULT_HYPOTHESIS_DEFINITION,
  FAULT_HYPOTHESIS_QUALIFIED_NAME,
  PROPERTY_PATTERN_DEFINITION,
  PROPERTY_PATTERN_QUALIFIED_NAME,
]);


/**
 * The offset of the first `;` at or after `from` that is not inside a string or a comment (same skipping rules as
 * {@link bracePairs}), or -1. A plain `indexOf` cut `abstract def "a;b" ;` inside its string.
 */
function semicolonOutsideText(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === ';') return i;
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) return -1;
      i = close + 1;
    } else if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < text.length && text[k] !== '\n' && text[k] !== c) {
        if (text[k] === '\\') k++;
        k++;
      }
      i = k;
    }
  }
  return -1;
}

/**
 * The standard carriers a reader takes from the element they are written in,
 * matched on the LAST `::` segment as verify.ts `metadataTypeNames` does (a file
 * may qualify or import them): the method gate reads `VerificationMethod` off
 * the case and `getRequirementMetadata` reads `RequirementMetadata` off the
 * requirement, and neither looks at `about`.
 */
const UNREAD_ABOUT_SEGMENTS: ReadonlySet<string> = new Set([VERIFICATION_METHOD_DEF, RM_METADATA_NAME]);

/** A transition's effect as text: `do eff` is the action's name, `do assign x := e` the assignment `x = e` (the form the interpreter applies). */
function effectTextOf(c: { effect?: string; assignTarget?: string; assignValue?: Expression }): string | undefined {
  if (c.assignTarget !== undefined && c.assignValue !== undefined) return `${c.assignTarget} = ${exprText(c.assignValue)}`;
  return c.effect;
}

class Mapper {
  readonly model = new Model();
  readonly factory = new ModelFactory(this.model);
  readonly diagnostics: ParseDiagnostic[] = [];

  /**
   * The source text and the offsets the lexer could not tokenise, for the one
   * place the AST is known to be lossy: a bracket unit whose spelling holds a
   * character the lexer skipped (`[m²]` reaches the parser as `[m]`). The unit
   * is then sliced from the source, so the model never carries a silently
   * different dimension — the lexer error itself is still reported.
   */
  source = '';
  /** Where a keyword stands in the place of a name; it has been said of each. */
  private readonly keywordOffsets = new Set<number>();
  lexerErrorOffsets: number[] = [];

  /**
   * Source span of every element this mapper created (Agent Diagnostics
   * Contract). A SIDE TABLE — never written onto `ElementRecord`, because a
   * range belongs to one source text, not to the model.
   */
  readonly ranges = new Map<ElementId, TextRange>();

  /**
   * The target of the last succession mapped in each owner scope.
   *
   * SysML chains successions: `first a then b; then c; then d;` means a→b→c→d,
   * where a bare `then X` continues from the PREVIOUS succession's target. The
   * mapper used to require both endpoints, so every bare `then` was dropped —
   * silently, with no diagnostic. examples/uav-isr.sysml writes three of them
   * and got one succession. Keyed by owner so two sibling behaviours cannot
   * chain into each other.
   */
  private readonly lastSuccessionTarget = new Map<ElementId | null, string>();
  /**
   * The source a `then` has in an action body (SysML v2 §7.17.4: "the nearest occurrence lexically previous to the
   * then"): the action or control node written last before it, or what a `first x;` alone names. A succession is not an
   * occurrence, so `fork f; then a; then b;` leads from `f` to both. `beside`: nothing but successions written so has
   * come since, and Save may write the word back.
   */
  private readonly thenSource = new Map<ElementId | null, { id?: ElementId; ref?: string; node?: AstNode; used?: boolean; beside: boolean; visibility?: string }>();
  /** Every `first x;` read, to say of one that no `then` follows. */
  private readonly firstsAlone: { ref?: string; node?: AstNode; used?: boolean; visibility?: string; owner?: ElementId | null }[] = [];

  /** The edges {@link edgeFromNearest} made from a step, to say of one that leads back to it. */
  private readonly fromNearest: { id: ElementId; node: AstNode; target: string }[] = [];

  private isActionOwner(ownerId: ElementId | null): boolean {
    const o = ownerId === null ? undefined : this.model.get(ownerId);
    return o !== undefined && !this.isStateOwner(ownerId) && (isKindOf(o.eClass, 'ActionUsage') || isKindOf(o.eClass, 'ActionDefinition'));
  }

  /** `private first a; then b;`: the visibility of the `first`, kept by the edge that follows it first. */
  private leadVisibility(near: { used?: boolean; visibility?: string }): Record<string, AttrValue> {
    return near.visibility !== undefined && near.used !== true ? { firstVisibility: near.visibility } : {};
  }

  /** An edge from what a `then` (or `if c then`) in an action leads from (§7.17.4, §7.17.5), or undefined when nothing does. */
  private edgeFromNearest(eClass: 'Succession' | 'TransitionUsage', ownerId: ElementId | null, target: string, node: AstNode, attrs: Record<string, AttrValue> = {}): ElementRecord | undefined {
    const near = this.thenSource.get(ownerId);
    if (near === undefined) return undefined;
    const lead = this.leadVisibility(near);
    near.used = true;
    if (near.id === undefined) return this.makeEdge(eClass, ownerId, near.ref, target, node, { ...attrs, ...lead });
    const short = near.beside || this.model.get(near.id)?.declaredName === undefined;
    const edge = this.create(eClass, { ownerId: ownerId ?? undefined, source: [near.id], target: [], attrs: { ...attrs, targetRef: target, ...(short ? { thenShort: true } : {}) } });
    this.deferEnds(edge.id, undefined, target, node, 'ref/unresolved-reference', (r) => `Unresolved reference '${r}'`);
    this.fromNearest.push({ id: edge.id, node, target });
    return edge;
  }

  /** `first a then b; action y; then z;` led from `b` here, and leads from `y`: said wherever the two differ. */
  private sayThenSource(node: FirstThen, ownerId: ElementId | null, before: string): void {
    const near = this.thenSource.get(ownerId);
    const el = near?.id === undefined ? undefined : this.model.get(near.id);
    const name = near?.ref ?? el?.declaredName ?? (el === undefined ? undefined : `the unnamed ${el.eClass} above it`);
    if (name === undefined || name === unquoteName(before)) return;
    const code = 'mapper/then-source';
    const found = `then ${node.target}`;
    this.diagnostics.push({
      message:
        `\`${found};\` leads from \`${name}\`, the nearest action written before it (SysML v2 §7.17.4). Earlier versions of this tool read it from \`${before}\`, ` +
        `where the succession before it ends: if that was meant, write \`first ${before} then ${node.target};\`.`,
      ...posOf(node),
      severity: 'info',
      source: 'mapper',
      code,
      found,
      hint: renderHint(code, { found }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /**
   * The entry action just mapped in each owner scope, while the members after it are still `then X;`.
   *
   * SysML v2 §7.18.2: `entry; then off;` (or `entry action initial; then off;`) is a succession FROM the entry action
   * TO the state entered first — BNF `StateBodyItem`: `EntryActionMember ( EntryTransitionMember )*`, where an
   * `EntryTransitionMember` is `'then' TargetSuccession ';'`. The source is the entry action whether or not it has a
   * name, so the edge is made from its id rather than a reference. Only the members written straight after the entry
   * action read so; any other member ends the run, and a later bare `then` is the ordinary chained one.
   */
  /** `entry X;` / `do X;` / `exit X;` written bare: reference or declaration is decided after resolution. */
  private readonly bareStateRefs = new Map<ElementId, { name: string; node: AstNode; qualified: boolean }>();
  private readonly pendingEntry = new Map<ElementId | null, ElementId>();

  /** Owners whose last member was a refused target-transition `accept …` / `if …`: the `then X;` after it is refused too. */
  private readonly refusedTargetThen = new Set<ElementId | null>();

  /** Refuse a SysML v2 §7.18 state form that is read but not interpreted (`mapper/state-form-unread`). */
  private refuseStateForm(node: AstNode, what: string): void {
    const code = 'mapper/state-form-unread';
    this.diagnostics.push({
      message: `${what} is a SysML v2 §7.18 form this tool does not interpret, so it is not read.`,
      ...posOf(node),
      severity: 'error',
      source: 'mapper',
      code,
      found: what,
      hint: renderHint(code, { found: what }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /**
   * Refuse an accept action that waits for a time or a change (`mapper/accept-trigger-kind-unread`): both are read on a
   * transition, and no action waits for either here.
   */
  private refuseTriggerKind(node: AstNode, kind: 'at' | 'when'): void {
    const code = 'mapper/accept-trigger-kind-unread';
    this.diagnostics.push({
      message: acceptTriggerKindFence(kind),
      ...posOf(node),
      severity: 'error',
      source: 'mapper',
      code,
      found: kind,
      hint: renderHint(code, { found: kind }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /**
   * Record on the element that owns a refused step that its machine's graph is missing an edge
   * (`attrs.stateFormRefused` = the code), for the pre-run gate both engines read before a run and a walk. The gate
   * itself lands in F4, so at F3 the marker is written only (SysML v2 §7.18.3: a refused transition is absent, so the
   * graph is not the one written); the serializer names the attributes it emits, so the saved text does not move.
   */
  private markRefusedStep(ownerId: ElementId | null, code: string, node?: AstNode): void {
    if (ownerId === null) return;
    // The refused statement's own text, kept on the owner so Save can say what it leaves out (`// Not saved:`) rather
    // than drop the statement unmarked: it is not mapped, so no element would otherwise remember it.
    const text = node?.$cstNode?.text.replace(/\s+/g, ' ').trim();
    const prior = this.model.get(ownerId)?.attrs.refusedSteps;
    const steps = Array.isArray(prior) ? prior.map(String) : [];
    if (text !== undefined && text !== '') steps.push(`${text} (${code})`);
    this.model.setAttrs(ownerId, { stateFormRefused: code, ...(steps.length > 0 ? { refusedSteps: steps } : {}) });
  }

  /** What keeps a change or time trigger (`accept when c`, `accept at t`, §7.17.8) from being read, or `undefined`. */
  private kindTriggerRefusal(kind: 'when' | 'at', node: { via?: string; guard?: unknown }): string | undefined {
    // The signal is sent once, when the condition becomes true, and the guard is read when it arrives: a guard that is false
    // then leaves the transition waiting for the condition to change again, which reading the two as one condition would lose.
    if (kind === 'when' && node.guard !== undefined) return 'with a guard beside it, which is read once, when the signal of the change arrives (SysML v2 §7.17.8, §7.18.3)';
    if (node.via !== undefined) return 'through a port or another receiver (`via`)';
    return undefined;
  }

  /** Refuse an accepter written with a payload name and a duration (`mapper/accept-delay-unread`). */
  private pushAcceptDelay(c: AcceptClause): void {
    const code = 'mapper/accept-delay-unread';
    this.diagnostics.push({
      message: `Unexpected expression after 'accept ${c.payload}': a payload name and a duration written together select neither an event nor the relative time trigger \`accept after <duration>\` (SysML v2 §7.17.8).`,
      ...posOf(c),
      severity: 'error',
      source: 'mapper',
      code,
      hint: renderHint(code, {}),
      ...(rangeOf(c) ? { range: rangeOf(c) } : {}),
    });
  }

  /** The trigger kind an accept statement names (§7.17.8): `when` or `at`, unquoted and with an expression after it. */
  private plainTriggerKind(node: BehaviorStmt): 'at' | 'when' | undefined {
    return node.isChange ? 'when' : node.isInstant ? 'at' : undefined;
  }

  /** `then X;` nodes already read as the target of a target-transition `accept …`. */
  private readonly consumedThen = new Set<AstNode>();

  /** Target-transition shorthand statements already read (so a following one shares their source). */
  private readonly shorthandNodes = new Set<AstNode>();

  /**
   * The SOURCE of a target transition (SysML v2 §7.18.3, `state off; accept E then on;`): the state declared just
   * before, looking back over comments and over earlier target transitions of the same source. Anything else
   * before it (the entry action, a do action, an action, nothing) is not a state to leave, so it gives undefined.
   */
  private targetTransitionSource(node: AstNode): string | undefined {
    const members = ((node.$container as { members?: AstNode[] } | undefined)?.members ?? []) as AstNode[];
    for (let i = members.indexOf(node) - 1; i >= 0; i--) {
      const m = members[i] as any;
      if (m.$type === 'Doc' || m.$type === 'Comment' || m.$type === 'TextualRep') continue;
      if (m.$type === 'FirstThen' && m.source === undefined && this.consumedThen.has(m)) continue;
      if ((m.$type === 'IfStmt' || m.$type === 'BehaviorStmt' || m.$type === 'FirstThen') && this.shorthandNodes.has(m)) continue;
      if (m.$type === 'Definition' && m.keyword === 'state' && !m.isDef && m.name !== undefined) return unquoteName(m.name);
      return undefined;
    }
    return undefined;
  }

  /** The `then X;` written right after an `accept …` statement, if it has one. */
  private followingThen(node: AstNode): FirstThen | undefined {
    const members = ((node.$container as { members?: AstNode[] } | undefined)?.members ?? []) as AstNode[];
    const next = members[members.indexOf(node) + 1] as FirstThen | undefined;
    return next && next.$type === 'FirstThen' && next.source === undefined && next.target ? next : undefined;
  }

  /** A TransitionUsage from a target-transition shorthand: the long form `transition first S accept … then T;`. */
  private createTargetTransition(node: AstNode, ownerId: ElementId | null, srcRef: string, tgtRef: string, attrs: Record<string, AttrValue>, sends?: SentEffect, body?: WrittenEffect): void {
    const el = this.create('TransitionUsage', {
      ownerId: ownerId ?? undefined,
      source: [],
      target: [],
      attrs: { ...attrs, sourceRef: srcRef, targetRef: tgtRef },
    });
    this.deferEnds(
      el.id,
      srcRef,
      tgtRef,
      node,
      'ref/unresolved-transition-end',
      (r) => `Unresolved transition target '${r}'`,
      (r) => `Unresolved transition source '${r}'`,
    );
    if (sends !== undefined) this.effectSend(sends, el.id);
    if (body?.effectBody !== undefined) this.effectAction(body, el.id);
    this.shorthandNodes.add(node);
  }

  /** `do action u : U { … }` as a transition's effect (§7.18.3): an action of its own, with the name and the type written. */
  private effectAction(c: WrittenEffect, transitionId: ElementId): void {
    void c.isEffectAction; // `do u { … }` and `do action u { … }` both declare it
    const act = this.create('ActionUsage', { ownerId: transitionId, declaredName: unquoteName(c.effect), attrs: { effectAction: true } });
    if (c.effectType !== undefined) this.deferredSpecs.push({ elementId: act.id, op: ':', ref: c.effectType, node: c as unknown as AstNode });
    for (const m of c.effectBody!.members) this.mapMember(m, act.id);
  }

  /**
   * `do send new T(…) via p to q` as a transition's effect (SysML v2 §7.18.3): the send action the transition performs, owned
   * by it. It changes no value of the machine that sends; the interface checks read what goes out of which port, and refuse a
   * machine with a send they do not attribute.
   */
  private effectSend(c: SentEffect, transitionId: ElementId): void {
    const made = c.sendPayload?.$type === 'ConstructorExpr' ? c.sendPayload : undefined;
    this.create('SendActionUsage', {
      ownerId: transitionId,
      declaredName: unquoteName(made !== undefined ? made.type : c.sendName),
      attrs: {
        actionKind: 'send',
        effectSend: true,
        ...(made !== undefined ? { payloadNew: made.args.length > 0 ? made.args.map((a) => cstText(a)).join(', ') : true } : {}),
        ...(c.sendPayload?.$type === 'StringLiteral' ? { payloadText: exprText(c.sendPayload) } : {}),
        ...(c.sendVia ? { via: c.sendVia } : {}),
        ...(c.sendTo ? { actionTarget: c.sendTo } : {}),
      },
    });
  }

  private isStateOwner(ownerId: ElementId | null): boolean {
    const c = ownerId != null ? this.model.get(ownerId)?.eClass : undefined;
    return c === 'StateDefinition' || (c !== undefined && isKindOf(c, 'StateUsage'));
  }

  /**
   * Warnings about an unresolved SPECIALIZATION reference, paired with the
   * element and attribute that still hold the unresolved name.
   *
   * These warnings are true at parse time but become STALE once the library
   * binder resolves the reference (a forward reference to a type declared later
   * in the file is the normal case). The binder runs outside this mapper, so the
   * pairing is published on the {@link ParseResult} and retracted by whoever
   * runs the binder — see `retractResolvedSpecializationWarnings`. Without this,
   * a perfectly valid model reports "Unresolved reference" for every forward
   * type reference in it.
   */
  readonly deferredSpecializationWarnings: Array<{
    diagnostic: ParseDiagnostic;
    elementId: ElementId;
    attr: string;
    ref?: string;
  }> = [];

  /**
   * Every `:`/`:>`/`:>>`/`::>` written in the source, in DECLARATION ORDER,
   * recorded as a NAME rather than resolved on the spot.
   *
   * Resolution happens once, in {@link resolveDeferredRefs}, because the answer
   * depends on the finished namespace: what `W` denotes inside
   * `part def Car :> Base` cannot be known until `Car :> Base` itself is bound,
   * which cannot be known until every declaration has been seen. Resolving as
   * the mapper walked the AST is what made declaration order decide the answer.
   */
  private readonly deferredSpecs: DeferredSpec[] = [];
  /** The `~` of each element's first type, and whether another of its types is written the other way. */
  private readonly typingTildes = new Map<ElementId, { first: boolean; mixed: boolean }>();
  /** `perform x;` usages (§7.17.6) by the written name, kept as the usage's name when `x` resolves to nothing. */
  private readonly performByName = new Map<ElementId, string>();
  /** The concerns written after `frame` ({@link framesNext}). */
  private readonly framed = new Set<AstNode>();

  /**
   * Warnings that are only TRUE if the reference is still unresolved once
   * {@link resolveDeferredRefs} has finished. They are held here rather than
   * emitted at the declaration, so a reference to something declared later in
   * the file never produces a warning that a later pass has to take back.
   */
  private readonly pendingWarnings: PendingWarning[] = [];

  /**
   * Owner namespace → the namespaces its imports bring into scope, built once
   * for {@link scopeGainedGeneral}. Imports are all bound before the
   * specialization fixpoint runs and never change after, so the map is stable.
   */
  private importTargetsByScope: Map<ElementId, ElementId[]> | null = null;

  /**
   * The member declaration currently being mapped. Every element created while
   * it is on the stack is attributed to its span, which is what an agent needs:
   * "the problem is in THIS declaration, at these lines".
   */
  private readonly nodeStack: AstNode[] = [];
  /** The members a refused `assert not satisfy …` keeps in its own verbatim text ({@link negatedSatisfyOf}). */
  private readonly negatedSatisfyKept = new Set<AstNode>();

  /**
   * The parser errors of THIS parse, as the two offsets the residue hunt needs.
   *
   * When a member's keyword is unknown, the `Body` rule does not fault on it:
   * it takes the trailing-expression branch, so the bad word is consumed as an
   * expression and the mismatch is reported on the token AFTER it. Those two
   * offsets — where the residue text begins (`previousToken`) and where the
   * parser stopped (`token`) — are the only things error recovery leaves
   * behind (`resyncedTokens` is always empty), and they are what
   * {@link residueOfFault} and {@link markUnparsedResidue} run on.
   */
  private faultErrors: ReadonlyArray<{ tokenOffset: number; previousToken?: TokenSpan }> = [];

  /**
   * Residues found while walking: the source offset each faulty declaration
   * starts at, the offset the parser stopped at, and the element the swallowed
   * text was welded onto as `attrs.expression`. Filled by
   * {@link noteResidueOfFault} at the two trailing-expression sites, consumed
   * by {@link markUnparsedResidue} once every element (and its range) exists.
   */
  private readonly faultResidues: Array<{
    start: number;
    tokenOffset: number;
    weldedTo: ElementId;
  }> = [];

  /**
   * Keyword-less usages that hold nothing but a prefix (`abstract`, `#k abstract`) and end exactly at the token
   * before a fault: the declaration that prefix led (`abstract def X;`, whose `def` the grammar does not take
   * after a modifier) is the next element. Filled where the usage is built, turned into residues by
   * {@link markUnparsedResidue}, which drops the prefix element once its text lives on the next one.
   */
  private readonly faultPrefixes: ElementId[] = [];

  /**
   * The `Verify` elements built from a BARE `verify R;` requirement clause, and
   * the name each one would have declared had it been read as a clause.
   *
   * The reference reading is provisional: it is right only when `R` names a
   * requirement. `verify Deep::far;` does not parse (the clause slot holds one
   * `Name`), and what error recovery leaves behind is `verify Deep;` plus a
   * stray `far;` — so a reference reading bound a traceability edge from the
   * case to the PACKAGE `Deep`, an assertion the file never made, and the next
   * save wrote it out as a stable fixed point. {@link bindEndpointRefs} keeps
   * the grammar's own clause reading for any target that is not a requirement.
   */
  private readonly bareVerifyClauses = new Map<ElementId, string>();

  /**
   * Create an element and record its source span. Every `create` inside the
   * mapper goes through here so ranges cannot silently go missing when a new
   * mapping branch is added.
   */
  private create(
    eClass: string,
    opts: Parameters<Model['create']>[1] = {},
    node?: AstNode,
  ): ElementRecord {
    const el = this.model.create(eClass, opts);
    if (this.nodeStack.length > 0) this.made.push(el);
    // `node` is for elements built AFTER the AST walk (the deferred resolution
    // sweep), where the declaration stack is empty but the declaration that
    // asked for the element is still known.
    const range = rangeOf(node ?? this.nodeStack[this.nodeStack.length - 1]);
    if (range) this.ranges.set(el.id, range);
    return el;
  }

  /**
   * `mapper/parsed-detail-unread`: a statement whose parsed text the mapping did not carry (see read-tracking.ts).
   * A statement the mapper already refused with an error is not reported twice.
   */
  reportUnread(details: ReadonlyArray<{ statement: AstNode; props: ReadonlyArray<{ prop: string; text: string }> }>): void {
    const errorAt = this.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => d.range?.start.offset ?? -1);
    for (const d of details) {
      const c = d.statement.$cstNode;
      if (c !== undefined && errorAt.some((o) => o >= c.offset && o < c.end)) continue;
      // A statement kept word for word carries every part of it, and has been said.
      let kept = false;
      for (let a: AstNode | undefined = d.statement; a !== undefined && !kept; a = a.$container) kept = this.keptNodes.has(a);
      if (kept) continue;
      // A member of a statement refused whole (`allocation def …`, `namespace …`: an error at its start) was never mapped.
      let refusedAncestor = false;
      for (let a = d.statement.$container; a !== undefined && !refusedAncestor; a = a.$container) {
        const ac = a.$cstNode;
        if (ac !== undefined && errorAt.includes(ac.offset)) refusedAncestor = true;
      }
      if (refusedAncestor) continue;
      const texts = [...new Set(d.props.map((p) => p.text || `its ${p.prop}`))];
      // `:`, `Q` and `: Q` are one specialization read three ways: keep the widest.
      const parts = texts.filter((t) => !texts.some((u) => u !== t && u.includes(t))).map((t) => (t.startsWith('its ') ? t : `\`${t}\``));
      this.warn(
        `This statement's ${parts.join(', ')} ${parts.length === 1 ? 'was' : 'were'} parsed and not read: no element carries ${parts.length === 1 ? 'it' : 'them'}, so no check takes ${parts.length === 1 ? 'it' : 'them'} into account and Save does not write ${parts.length === 1 ? 'it' : 'them'} back.`,
        d.statement,
        'mapper/parsed-detail-unread',
      );
    }
  }

  /** `first [0..1] a then [0..1] b;`: the multiplicities of a succession's ends, kept and written back; no walk or run reads them. */
  private keepEndMultiplicities(edgeId: ElementId, node: AstNode, src: Multiplicity[] = [], tgt: Multiplicity[] = []): void {
    if (src.length === 0 && tgt.length === 0) return;
    const text = (m: Multiplicity[]): string | undefined => {
      const one = readableMultiplicities(m)[0];
      return one === undefined ? undefined : `[${one}]`;
    };
    this.model.setAttrs(edgeId, { sourceMult: text(src), targetMult: text(tgt) });
    this.sayKept(node, [text(src), text(tgt)].filter((x) => x !== undefined).join(' and '), 'how often each end takes part in the succession (SysML v2 §7.13.2) is read by no walk or run, which take it as once');
  }

  /**
   * A detail the grammar reads on a connector-like statement and nothing downstream does: end multiplicities on a
   * succession, binding or flow, `:>` on a flow end, `all` on a succession. Said, so that no verdict is read as having
   * taken it into account, and so that Save, which does not write it, is not a silent loss.
   */
  private refuseEndDetail(node: AstNode, what: string, parts: Array<[string, boolean]>): void {
    const live = parts.filter(([, on]) => on).map(([p]) => p);
    if (live.length === 0) return;
    this.warn(
      `The ${live.join(', ')} on this ${what} ${live.length === 1 ? 'is' : 'are'} not read: no check, analysis or walk takes ${live.length === 1 ? 'it' : 'them'} into account, and Save does not write ${live.length === 1 ? 'it' : 'them'} back (SysML v2 §8.2.2.13 connector ends, §7.13.2).`,
      node,
      'mapper/end-detail-unread',
    );
  }

  private warn(message: string, node?: AstNode, code?: string, subs: { found?: string } = {}): ParseDiagnostic {
    const { line, column } = posOf(node);
    const diag: ParseDiagnostic = {
      message,
      line,
      column,
      severity: 'warning',
      source: 'mapper',
      ...(code ? { code, hint: renderHint(code, subs) } : {}),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    };
    this.diagnostics.push(diag);
    return diag;
  }

  /**
   * Record a reference that MIGHT be unresolved. Nothing is emitted here: the
   * warning is written only if, after the whole file has been mapped and every
   * reference resolved, `attr` still holds `ref`.
   */
  private defer(
    elementId: ElementId,
    attr: string,
    ref: string,
    message: string,
    code: string,
    node: AstNode,
    retractOnRef = true,
    survives?: () => boolean,
  ): void {
    this.pendingWarnings.push({
      elementId,
      attr,
      ref,
      message,
      code,
      node,
      retractOnRef,
      ...(survives ? { survives } : {}),
    });
  }

  /** Does `el.attrs[attr]` still hold `ref`? (An array attr holds several.) */
  private stillUnresolved(w: PendingWarning): boolean {
    const el = this.model.get(w.elementId);
    if (!el) return false;
    // A shared slot cannot answer for one name among several — the site gave a
    // predicate that asks about THIS name instead.
    if (w.survives) return w.survives();
    const v = el.attrs[w.attr];
    if (v === undefined) return false;
    if (Array.isArray(v)) return v.includes(w.ref);
    return typeof v === 'string' ? v === w.ref : true;
  }

  /**
   * Emit the warnings whose reference is STILL unresolved, in source order.
   *
   * Source order, not the order the passes happened to decide things in: an
   * agent reads diagnostics as a list of places to go, and grouping them by
   * which internal pass gave up sends it up and down the file.
   *
   * One warning per (code, message, span). A statement with several targets —
   * `subtype Missing specializes B, C;` — creates one relationship PER target
   * and defers the SOURCE warning on each, which would tell the author twice
   * that `Missing` is missing. The duplicates still all register for
   * retraction, so the library binder resolving any one of them takes the
   * single warning back.
   */
  private emitPendingWarnings(): void {
    const live = this.pendingWarnings.filter((w) => this.stillUnresolved(w));
    live.sort((a, b) => (a.node.$cstNode?.offset ?? 0) - (b.node.$cstNode?.offset ?? 0));
    const emitted = new Map<string, ParseDiagnostic>();
    for (const w of live) {
      // A name can be out of scope for a reason the generic warning does not
      // say: a namespace this file imports brings it in through an import that
      // is not `public`, and only a `public import` re-exports (a bare `import`
      // is private — KerML §8.3.2.4.2, SysML v2 §7.5.3). The author cannot see
      // that difference in the generic unresolved-reference warning, and the two
      // fixes differ. So ask the resolver once more with import visibility set
      // aside: a hit there is proof that nothing but the visibility rule
      // withholds the name, and the finding names the rule (SH1).
      const hidden = this.hiddenByImportVisibility(w);
      const code = hidden ? 'mapper/import-visibility' : w.code;
      const message = hidden
        ? `'${w.ref}' is not visible here: it is reachable only through an import that is not ` + '`public`' + `, so the namespace that imports it does not re-export it (SysML v2 §7.5.3: a bare ` + '`import`' + ` is private).`
        : w.message;
      const key = `${code} ${message} ${w.node.$cstNode?.offset ?? -1}`;
      const diag = emitted.get(key) ?? this.warn(message, w.node, code, hidden ? { found: w.ref } : {});
      emitted.set(key, diag);
      // Register for RETRACTION by the library binder: a reference that only
      // the standard library can resolve is still unresolved here, and the
      // warning must disappear once the binder succeeds.
      this.deferredSpecializationWarnings.push({
        diagnostic: diag,
        elementId: w.elementId,
        attr: w.attr,
        ...(w.retractOnRef ? { ref: w.ref } : {}),
      });
    }
  }

  /* ────────────────────────── name resolution ───────────────────────────── */

  private resolveRef(
    ref: string,
    scopeOwnerId: ElementId | null,
    excludeId?: ElementId,
  ): ElementRecord | undefined {
    const opts = excludeId === undefined ? {} : { exclude: excludeId };
    // A path through features redefined with no name of their own (`part redefines axle { port drive; }`, then `axle.drive`) is
    // read through what the context has for each name, where the plain reading ends at the feature redefined.
    return resolveFullName(this.model, ref, scopeOwnerId, opts) ?? (/[.:]/.test(ref) ? resolveFullName(this.model, ref, scopeOwnerId, { ...opts, current: true }) : undefined);
  }

  /** The path a reference to `r` was written by, where it says more than `r` does (which usage's feature), as the element keeps it. */
  private chainKept(r: ElementRecord, ref: string, scope: ElementId | null, always = false): string | undefined {
    const written = plainChain(ref.trim());
    return SATISFIER_CHAIN.test(written) && (always || chainBeyondOwnership(this.model, r, written, scope)) ? written : undefined;
  }

  /**
   * Is this deferred reference refused ONLY because import visibility withholds
   * the name it spells?
   *
   * The generic `ref/unresolved-*` warnings say a name is not there. A name may
   * be there, in a namespace this file imports, and simply not be RE-EXPORTED
   * out of it — only a `public import` re-exports, while a bare `import` is
   * private (KerML §8.3.2.4.2 `Import::visibility`, SysML v2 §7.5.3). So ask
   * the resolver once more with import visibility set aside: a hit there proves
   * that nothing but the visibility rule withholds the name, and the finding
   * names that rule instead of leaving the author to guess.
   *
   * THIS RESOLVES NOTHING. The reference stays unbound, its text keeps the
   * name, and this answer never enters a relationship — it only chooses the
   * diagnostic code.
   */
  private hiddenByImportVisibility(w: PendingWarning): boolean {
    const el = this.model.get(w.elementId);
    if (el === undefined) return false;
    const scope = el.ownerId ?? null;
    // The reference must be out of reach WITH the rule in force — otherwise the
    // warning is live for some other reason (a statement whose slot was never
    // bound, say), and naming visibility would send the author the wrong way.
    if (resolveFullName(this.model, w.ref, scope, { exclude: w.elementId }) !== undefined) return false;
    return (
      resolveFullName(this.model, w.ref, scope, {
        exclude: w.elementId,
        allowNonPublicImports: true,
      }) !== undefined
    );
  }

  /* ────────────────────────────── entry ────────────────────────────────── */

  /**
   * Map the members, repair recovery damage, then resolve deferred references.
   *
   * `fault` is the source offset of the first parser error, when there was one.
   * Error recovery parses every declaration after a fault one scope OUT of its
   * body (see `rehome.ts`), so the re-homing runs BEFORE resolution: a
   * reference that failed only because of wrong ownership then resolves
   * normally, instead of producing a false "unresolved" finding.
   *
   * Warnings come LAST, after resolution, so the only ones written are about
   * references nothing in the file resolves.
   */
  run(members: Member[], fault?: Fault): void {
    this.faultErrors = fault?.errors ?? [];
    this.model.transaction(() => {
      for (const m of members) this.mapMember(m, null);
      if (fault) {
        this.markUnparsedResidue(fault.text);
        rehomeAfterFault(this.model, fault.text, this.ranges, fault.offset);
      }
      this.resolveDeferredRefs();
      this.sayUsagePaths();
      this.sayPlainSatisfied();
      this.emitPendingWarnings();
      this.keepLineComments(members, fault !== undefined);
    });
  }

  /** The element each member's text became: the first one made for it in its owner. */
  private readonly memberElement = new Map<AstNode, ElementId>();
  private readonly made: ElementRecord[] = [];

  /** Keep the file's `//` comments beside the declarations they stand by (./line-comments), and say which have no place. */
  private keepLineComments(members: Member[], faulted: boolean): void {
    const root = members[0]?.$container;
    if (root === undefined) return;
    // Past a syntax error the parser's spans are not the author's, so no comment is placed by them: all are named instead.
    const { placed, notKept } = placeLineComments(
      root,
      faulted ? [] : members,
      (n) => {
        const id = this.memberElement.get(n);
        return id !== undefined && this.model.has(id) ? id : undefined;
      },
      (id) => typeof this.model.get(id)?.attrs.unparsedText === 'string',
      (text) => text.startsWith(NOT_SAVED_MARK),
      (id, text) => [this.model.require(id), ...this.model.descendants(id)].some((e) => Object.entries(e.attrs).some(([k, v]) => k !== 'lineComments' && typeof v === 'string' && v.includes(text))),
    );
    for (const [id, v] of placed) this.model.setAttrs(id, { lineComments: { ...v } });
    const first = notKept[0];
    if (first === undefined) return;
    const code = 'mapper/comment-not-kept';
    const found = first.text.trim().slice(0, 60);
    this.diagnostics.push({
      message:
        (faulted
          ? `The file has a syntax error, so its ${notKept.length} \`//\` comment(s), from \`${found}\` on, are not kept: a save of the model does not write them back. `
          : `${notKept.length} \`//\` comment(s) stand by no declaration that can hold them, the first being \`${found}\`: a save does not write them back. `) +
        'One on a line of its own between declarations, or behind one, is kept.',
      line: first.range.start.line + 1,
      column: first.range.start.character + 1,
      range: spanOf(first),
      severity: 'info',
      source: 'mapper',
      code,
      found,
      hint: renderHint(code, { found }),
    });
  }

  /**
   * Note a trailing expression that may be the RESIDUE of a faulted member
   * rather than a real body expression.
   *
   * `Body` is `'{' members* expr? '}'`, so an unknown leading word is not a
   * member fault: the rule takes the trailing-expression branch, swallows the
   * word, and only then mismatches on the token after it. The swallowed word
   * is welded onto the PARENT as `attrs.expression` — which is how
   * `package P { blok def Vehicle; }` used to save as `Vehicle;` plus a
   * dangling `blok` at the end of the body, a file that re-parses CLEAN.
   *
   * NOTHING IS STRIPPED HERE. The offsets alone cannot tell the residue of
   * `blok def Vehicle;` from a REAL one-reference constraint body whose fault
   * is the token after it (`constraint c { a x }` parses identically: a bare
   * `RefExpr` ending at the token before the mismatch). Stripping on that
   * evidence deleted the constraint's expression, so the strip is deferred to
   * {@link markUnparsedResidue} and happens only if the residue text is
   * actually attached to an element — the strip and the mark are two halves of
   * one signal, and losing the text both ways is the one outcome forbidden.
   *
   * The candidate test stays narrow: only a bare reference (`RefExpr`) that
   * either BEGINS at the token before the fault (`blok def Vehicle;`) or ENDS
   * there (`A::B c;`, one reference spelled with several tokens). The parser's
   * own CST cannot answer this — it is truncated at the fault, so the error
   * token lies outside every AST span.
   */
  private noteResidueOfFault(expr: Expression | undefined, weldedTo: ElementId): void {
    const cst = expr?.$cstNode;
    // A `#`-led expression is a metadata prefix the declaration after it never took
    // (`#k [2] :> y;` parses `#k [2]` as the body's expression and faults at `:>`).
    if (expr === undefined || cst === undefined) return;
    if (expr.$type !== 'RefExpr' && !cst.text.startsWith('#')) return;
    for (const e of this.faultErrors) {
      const prev = e.previousToken;
      if (prev === undefined) continue;
      // Chevrotain end offsets are INCLUSIVE; CST `end` is exclusive.
      const endsAtPrevToken = prev.endOffset !== undefined && cst.end === prev.endOffset + 1;
      if (cst.offset === prev.startOffset || endsAtPrevToken) {
        this.faultResidues.push({ start: cst.offset, tokenOffset: e.tokenOffset, weldedTo });
        return;
      }
    }
  }

  /**
   * Can this element carry `unparsedText` — i.e. will the serializer emit it
   * as a statement of its own?
   *
   * Kept in sync with `bodyMembers` in `src/text/serializer.ts`: a
   * specialization may be rendered INLINE on its source's declaration line, an
   * implicit-containment membership and a `FeatureValue` are never text at all.
   * Marking one of those hid the residue instead of preserving it — the save
   * dropped the text and the file re-parsed CLEAN, which is the exact
   * laundering this pass exists to stop.
   */
  private canCarryResidue(id: ElementId): boolean {
    const el = this.model.get(id);
    if (el === undefined) return false;
    if (isSpecialization(el.eClass)) return false;
    if (isMembership(el.eClass) && el.eClass !== 'Membership') return false;
    if (el.eClass === 'FeatureValue') return false;
    return true;
  }

  /**
   * Give the residue of each faulted declaration its own source text back, so
   * a save reproduces the fault instead of hiding it.
   *
   * The declaration's TAIL still parses (`blok def Vehicle;` leaves a
   * keyword-less `Vehicle`), so the element exists and carries a range; what
   * is missing is everything before it. `unparsedText` is the source from
   * where the residue began to the end of that element, and the serializer
   * emits it verbatim and nothing else. When that lands, the swallowed text is
   * removed from the parent it was welded onto — the strip happens HERE, and
   * only here, so text is never lost twice.
   *
   * Four guards keep a wrong span out of the file:
   *  - the file must be brace-balanced (an unbalanced one is ambiguous about
   *    every scope, and `rehomeAfterFault` declines on the same signal);
   *  - the element must sit in the same brace body as the fault;
   *  - no `;` or `}` may separate the fault from it, because a residue is ONE
   *    statement — without that test the mark swallowed the healthy
   *    declaration that merely came next (`blok 5;` + `part def B { … }`) and
   *    froze its whole subtree behind a verbatim string;
   *  - the sliced text must itself be brace-balanced, so a bodied residue
   *    (`blok def V { part x; }`) is emitted whole rather than cut at its
   *    first `;`, which would re-parse to a DIFFERENT fault.
   */
  private markUnparsedResidue(text: string): void {
    if (this.faultResidues.length === 0 && this.faultPrefixes.length === 0) return;
    const pairs = bracePairs(text);
    if (pairs === undefined) return;
    // A prefix-only usage that ends at the token before a fault is the residue's FIRST half: its text starts the
    // residue, and the element goes once the next element carries the whole statement.
    const dropped = new Map<number, ElementId>();
    for (const id of this.faultPrefixes) {
      const r = this.ranges.get(id);
      const el = this.model.get(id);
      if (r === undefined || el === undefined || this.model.children(id).length > 0) continue;
      const own = text.slice(r.start.offset, r.end.offset);
      // Only tags and modifier words: nothing a save could not write again from the next element's text.
      if (!/^(?:#(?:'[^']*'|[^\s#;{}]+)\s+)*[a-z]+(?:\s+[a-z]+)*$/i.test(own)) continue;
      for (const e of this.faultErrors) {
        const prev = e.previousToken;
        if (prev === undefined || prev.endOffset === undefined || r.end.offset !== prev.endOffset + 1) continue;
        this.faultResidues.push({ start: r.start.offset, tokenOffset: e.tokenOffset, weldedTo: id });
        dropped.set(r.start.offset, id);
        break;
      }
    }
    /** The `{` of the innermost body containing `offset`; -1 at file level. */
    const scopeOf = (offset: number): number => {
      let best = -1;
      for (const p of pairs) {
        if (p.open < offset && offset < p.close && p.open > best) best = p.open;
      }
      return best;
    };
    const ranged = [...this.ranges]
      .map(([id, r]) => ({ id, start: r.start.offset, end: r.end.offset }))
      .filter((x) => this.model.get(x.id)?.attrs.implicit !== true)
      .sort((a, b) => a.start - b.start);

    for (const residue of this.faultResidues) {
      const scope = scopeOf(residue.tokenOffset);
      const target = ranged.find(
        (x) =>
          x.start >= residue.tokenOffset &&
          x.end > residue.start &&
          scopeOf(x.start) === scope &&
          !/[;}]/.test(text.slice(residue.tokenOffset, x.start)) &&
          this.canCarryResidue(x.id),
      );
      if (target === undefined) {
        // A prefix with nothing after it to carry the statement (`abstract def;`) carries it itself, up to the
        // `;` that ends it, when no `{` or `}` comes first.
        const prefix = dropped.get(residue.start);
        const semi = prefix === undefined ? -1 : semicolonOutsideText(text, residue.tokenOffset);
        if (prefix === undefined || prefix !== residue.weldedTo || semi < 0) continue;
        const verbatim = text.slice(residue.start, semi + 1);
        if (/[{}]/.test(verbatim) || scopeOf(semi) !== scope) continue;
        if (typeof this.model.get(prefix)?.attrs.unparsedText !== 'string') this.model.setAttrs(prefix, { unparsedText: verbatim });
        continue;
      }
      const el = this.model.get(target.id);
      if (el === undefined || typeof el.attrs.unparsedText === 'string') continue;
      // The prefix is dropped only when it carries nothing else: an earlier residue (`blok abstract def X;`) may
      // already hang its text on it, and removing it would lose that word for good. Then it stays, as before.
      const prefix = dropped.get(residue.start);
      if (prefix !== undefined && prefix === residue.weldedTo && typeof this.model.get(prefix)?.attrs.unparsedText === 'string') continue;
      const verbatim = text.slice(residue.start, target.end);
      if (bracePairs(verbatim) === undefined) continue; // would re-parse differently
      this.model.setAttrs(target.id, { unparsedText: verbatim });
      // The other half of the mark: the text now lives on the residue element,
      // so it must not ALSO stay welded onto the body that swallowed it.
      if (prefix !== undefined && prefix === residue.weldedTo) {
        this.model.remove(prefix);
        this.ranges.delete(prefix);
      } else this.model.setAttrs(residue.weldedTo, { expression: undefined });
    }
  }

  /**
   * THE resolution point — every textual reference in the file is bound here,
   * once, against the finished model.
   *
   * WHY ONE POINT. Binding used to be split: the mapper resolved whatever
   * happened to exist when it reached a declaration, and the library binder
   * picked up the rest afterwards with DIFFERENT scoping rules. Which resolver
   * answered a given reference therefore depended on where in the file it was
   * written, and the two disagreed about inherited members, so `part w : W`
   * inside `part def Car :> Base` denoted the outer `W` when written after its
   * declaration and the inherited one when written before.
   *
   * THE ORDER MATTERS, and it is the whole design:
   *
   *  1. INDIRECTIONS — in-file imports and aliases. Nothing can resolve
   *     *through* `import Lib::*;` or `alias A for W;` until they have a
   *     target, and their own targets may be declared later.
   *  2. THE SPECIALIZATION FAMILY (`:>` / `:>>` / `::>`), to a FIXPOINT and
   *     BEFORE any typing is decided. These build the inheritance graph every
   *     later answer depends on, and binding one can enable another (`A :> B`
   *     where `B :> C` is itself forward), so one sweep is not enough. It is
   *     this ORDERING that answers `part def W; part def Base :> Grand;
   *     part def Car :> Base { part w1 : W; } part def Grand { part def W; }`
   *     with `Grand::W`: `Car`'s inheritance is complete before `w1` is asked.
   *  3. TYPINGS (`:`) — which also add generals — then the endpoints, aliases
   *     and dependencies that read the finished graph.
   *  4. RE-DECISION, for the generals step 2 cannot see: a TYPING adds one too.
   *     In `part def W; part c : T { part w1 : W; } part def T :> G;
   *     part def G { part def W; }`, `c : T` and `w1 : W` are decided in the
   *     same round, and only once `c` is typed can `w1` see `G::W`. So a
   *     reference bound in an earlier round is re-decided when anything it
   *     resolves THROUGH gained a general — its scope chain, those scopes'
   *     generals, and the namespaces they import ({@link scopeGainedGeneral}) —
   *     and, before the loop is allowed to stop, unconditionally, because that
   *     gate is an approximation of a transitive import walk and cannot be
   *     trusted to be the last word on whether an answer is stale. Monotone —
   *     generals are only ever ADDED, so a re-decision moves inward and the
   *     loop terminates.
   *
   * WHICH mechanism answers WHICH witness, because they are easy to confuse:
   * the ORDERING in (2) answers the transitive-supertype witness (`Base :>
   * Grand` forward), and the RE-DECISION in (4) answers the typing-chain
   * witness (`c : T` gaining a general). Either alone survives the loss of the
   * other on those two; losing BOTH loses the I4 witnesses themselves.
   *
   * Each round DECIDES without mutating and then APPLIES, because `Model.emit`
   * bumps `rev` on every mutation and every resolver memo is keyed on `rev`:
   * interleaving would cold-start the name cache and the generalization
   * closures once per binding.
   */
  private resolveDeferredRefs(): void {
    // (1) The names other names resolve THROUGH: in-file imports and aliases.
    //     Both must be bound BEFORE anything else, because `part p : A;` where
    //     `alias A for Real2;` reads the alias's TARGET — an unbound alias made
    //     `p` bind to the alias Membership itself and validation then reported a
    //     feature typed by a non-type. They can also feed each other
    //     (`import Lib::*;` then `alias A for AWidget;`), so they loop until
    //     nothing new binds. Library-free: `import Lib::*;` where `Lib` is in
    //     this file resolves without the standard library being loaded at all.
    const indirections = this.model
      .all()
      .filter(
        (e) =>
          e.eClass === 'NamespaceImport' ||
          e.eClass === 'MembershipImport' ||
          (e.eClass === 'Membership' && typeof e.attrs.aliasFor === 'string'),
      ).length;
    for (let round = 0; round <= indirections; round++) {
      if (resolveImportTargets(this.model) + this.bindAliases() === 0) break;
    }

    // (2) The specialization family to a fixpoint, BEFORE any typing is
    //     decided, so the inheritance graph is complete when typings resolve.
    this.specializationFixpoint((r) => r.op !== ':', /* verify */ false);
    // (3)+(4) Then everything, re-deciding earlier answers each round — and
    // this one VERIFIES: its filter covers every request, including the ones
    // the specialization-only pass above decided, so one ungated round here
    // answers for both and the file pays a single extra resolution pass.
    this.specializationFixpoint(() => true, /* verify */ true);
    // `ref :>> pus : J;` over `ref pus :>> pc;`: the name written is the redefining feature's own, not the farthest one's, which
    // the type no longer has (KerML Type::removeRedefinedFeatures).
    for (const req of this.deferredSpecs) {
      const target = req.op === ':>>' && req.targetId !== undefined ? this.model.get(req.targetId) : undefined;
      if (target?.declaredName === undefined || req.relId === undefined || !this.model.has(req.relId) || unquoteName(req.ref) !== target.declaredName) continue;
      if (redefinedClosure(this.model, target).some((g) => g.declaredName !== undefined && g.declaredName !== target.declaredName)) this.model.setAttrs(req.relId, { ownName: true });
    }

    // Endpoints, aliases and dependencies. They READ the graph above and never
    // extend it — a bound connector end adds no general — so one sweep is a
    // fixpoint.
    this.bindEndpointRefs();
    this.bindDoneTargets();
    this.bindActionStartDone();
    this.bindThenPrefixes();
    this.sayUnusedFirsts();
    this.sayThenItself();

    // Whatever is still unbound falls back to its textual form.
    this.recordUnresolvedSpecs();
    this.restoreSpecializationOrder();
    this.bindBareStateRefs();
  }

  /**
   * `connect drive ::> gearbox.out to axle ::> rear.in { flow drive.torque to axle.torque; }` (§8.2.2.13 ConnectorEnd): the
   * names are the connection's own ends, so a flow or a connection in its body goes between what they refer to. The path is kept for the save.
   */
  private readonly connectEndTexts = new Map<ElementId, { source?: string; target?: string }>();

  private bindThroughNamedEnds(flow: ElementRecord, scope: ElementId | null): void {
    const around = scope === null ? undefined : this.model.get(scope);
    if (around === undefined || (around.attrs.sourceEndName === undefined && around.attrs.targetEndName === undefined)) return;
    for (const side of ['source', 'target'] as const) {
      const ref = flow.attrs[`${side}Ref`];
      if (typeof ref !== 'string') continue;
      const [head] = refSegments(ref);
      const path = /^(?:'(?:\\.|[^'\\])*'|[^.:']+)\s*\.\s*(.+)$/.exec(ref)?.[1];
      const end = (['source', 'target'] as const).find((s) => {
        const name = around.attrs[`${s}EndName`];
        return typeof name === 'string' && unquoteName(name) === head;
      });
      if (end === undefined || path === undefined || resolveFullName(this.model, ref, scope, { exclude: flow.id }) !== undefined) continue;
      // From the port the end is bound to, where it is: the path to it may step through a redefinition with no name.
      if (CHAIN_CONNECTOR_CLASSES.has(around.eClass) && (around[end]?.length ?? 0) === 0) resolveChainEndpointsOf(this.model, around);
      // An allocation names the feature by its path from outside (`f.x`), which says whose x it is; it is read as `allocate f.x` is.
      const port = flow.eClass === 'Allocation' ? undefined : this.model.get(around.id)?.[end]?.[0];
      const hit = port === undefined ? undefined : resolveChainEnd(this.model, path, port, { copy: false });
      if (hit !== undefined && hit.id !== flow.id) {
        this.model.update(flow.id, { [side]: [hit.id] });
        this.model.setAttrs(flow.id, { [`${side}Ref`]: undefined, [`${side}ByEnd`]: ref });
        continue;
      }
      const text = this.connectEndTexts.get(around.id)?.[end];
      if (text === undefined) continue;
      // Where nothing is found so, an allocation keeps the text written, and its warning.
      if (flow.eClass === 'Allocation' && this.resolveRef(`${text}.${path}`, scope, flow.id) === undefined) continue;
      this.model.setAttrs(flow.id, { [`${side}Ref`]: `${text}.${path}`, [`${side}ByEnd`]: ref });
      const own = this.connectEndTexts.get(flow.id);
      if (own !== undefined) own[side] = `${text}.${path}`;
    }
  }

  /**
   * `then done;` (SysML v2 §7.18.3): a transition to `done` says its source state is the final state of the
   * containing state. When no element named `done` is visible, the target binds to the containing state's own
   * nameless `done` control node (the one `done;` writes, made when the state has none), which is what the walk
   * and the interpreter already read as an ending.
   */
  private bindDoneTargets(): void {
    for (const el of this.model.all()) {
      if (el.eClass !== 'TransitionUsage' || el.attrs.targetRef !== 'done' || (el.target?.length ?? 0) > 0) continue;
      if (el.ownerId == null || !this.isStateOwner(el.ownerId)) continue;
      const owner = el.ownerId;
      let done = this.model.children(owner).find((c) => c.eClass === 'DoneNode' && c.declaredName === undefined);
      if (!done) done = this.create('DoneNode', { ownerId: owner });
      this.model.update(el.id, { target: [done.id] });
      this.model.setAttrs(el.id, { targetRef: undefined });
    }
  }

  /**
   * `first start then a;` / `succession a then done;` in an action (SysML v2 §7.17.2: "every action inherits the
   * features start and done from … Actions::Action"). When no element of either name is visible, the end binds to a
   * nameless control node of the action standing for the inherited feature (`attrs.actionEnd`): an `InitialNode` for
   * `start`, a `DoneNode` for `done`, which the interpreter reads as the action's start and end. Save writes the word
   * back and does not emit the node. A state's `then done;` is left to its own reading.
   */
  /**
   * `action a; then action b;` / `then if c { … }` / `then while c { … }` in an action (SysML v2 §7.17.2: a `then`
   * before an action member is a succession from the member before it). The prefix becomes that Succession, marked
   * `thenPrefix` so that Save writes the prefix back and not a second succession line. Only in actions: in a state
   * body a `then` belongs to the entry action (read elsewhere).
   */
  private bindThenPrefixes(): void {
    // (the prefixes after a `first x;` alone were bound as they were read)
    const isFlow = (e: ElementRecord): boolean =>
      (CONTROL_NODE_KINDS as readonly string[]).includes(e.eClass) || e.eClass === 'ActionUsage' || e.eClass.endsWith('ActionUsage');
    for (const owner of this.model.all()) {
      if (['StateUsage', 'StateDefinition', 'ExhibitStateUsage'].some((k) => isKindOf(owner.eClass, k))) continue;
      if (!isKindOf(owner.eClass, 'ActionUsage') && !isKindOf(owner.eClass, 'ActionDefinition')) continue;
      let prev: ElementRecord | undefined;
      for (const c of this.model.children(owner.id)) {
        if (!isFlow(c) || typeof c.attrs.actionEnd === 'string') continue;
        const led = this.model.edgesTo(c.id).some((e) => e.attrs.thenPrefix === true); // after a `first x;`
        if (c.attrs.succession === 'then' && prev !== undefined && !led) {
          this.create('Succession', { ownerId: owner.id, source: [prev.id], target: [c.id], attrs: { thenPrefix: true } });
        }
        prev = c;
      }
    }
  }

  /** `action a; action b; then b;` leads from `b` to itself, where `first a then b;` was most likely meant. */
  private sayThenItself(): void {
    for (const { id, node, target } of this.fromNearest) {
      const e = this.model.get(id);
      if (e?.source?.[0] === undefined || e.source[0] !== e.target?.[0]) continue;
      const code = 'mapper/then-itself';
      const found = `then ${target}`;
      this.diagnostics.push({
        message: `\`${found};\` leads from \`${target}\` to itself: \`${target}\` is the nearest action written before it, which is its source (SysML v2 §7.17.4). If another step comes first, name it: \`first a then ${target};\`.`,
        ...posOf(node),
        severity: 'warning',
        source: 'mapper',
        code,
        found,
        hint: renderHint(code, { found }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
    }
  }

  /** `first x;` that no `then` follows says nothing, and one outside an action is not the notation. */
  private sayUnusedFirsts(): void {
    for (const f of this.firstsAlone) {
      if (f.used === true || f.node === undefined) continue;
      this.keptNodes.add(f.node);
      const owner = f.owner == null ? undefined : this.model.get(f.owner);
      if (owner !== undefined) {
        const held = Array.isArray(owner.attrs.loneFirsts) ? owner.attrs.loneFirsts : [];
        this.model.setAttrs(owner.id, { loneFirsts: [...held, `${f.visibility !== undefined ? `${f.visibility} ` : ''}first ${f.ref};`] });
      }
      const code = 'mapper/kept-as-written';
      const found = `first ${f.ref};`;
      this.diagnostics.push({
        message: `\`${found}\` orders nothing: it names the source of a \`then\` after it in an action (SysML v2 §7.17.4), and none follows. For an order, write both ends: \`first a then b;\`.`,
        ...posOf(f.node),
        severity: 'info',
        source: 'mapper',
        code,
        found,
        hint: renderHint(code, { found }),
        ...(rangeOf(f.node) ? { range: rangeOf(f.node) } : {}),
      });
    }
  }

  private bindActionStartDone(): void {
    const isAction = (id: ElementId | null): boolean => {
      const o = id == null ? undefined : this.model.get(id);
      if (o === undefined) return false;
      if (['StateUsage', 'StateDefinition', 'ExhibitStateUsage'].some((k) => isKindOf(o.eClass, k))) return false;
      return isKindOf(o.eClass, 'ActionUsage') || isKindOf(o.eClass, 'ActionDefinition');
    };
    const nodeFor = (owner: ElementId, word: 'start' | 'done'): ElementRecord => {
      const kind = word === 'start' ? 'InitialNode' : 'DoneNode';
      const have = this.model.children(owner).find((c) => c.eClass === kind && c.attrs.actionEnd === word);
      return have ?? this.create(kind, { ownerId: owner, attrs: { actionEnd: word } });
    };
    for (const el of this.model.all()) {
      if ((el.eClass !== 'Succession' && el.eClass !== 'TransitionUsage') || el.ownerId === null) continue;
      const owner = el.ownerId;
      const inState = !isAction(owner);
      if (inState && el.eClass === 'TransitionUsage') continue; // a state's transitions have their own reading
      if (inState && !['StateUsage', 'StateDefinition'].some((k) => isKindOf(this.model.get(owner)?.eClass ?? '', k))) continue;
      // `first start then off;` in a state too: a state is an action (§7.18.1), and it opens where its start leads.
      if (el.attrs.sourceRef === 'start' && (el.source?.length ?? 0) === 0 && this.resolveRef('start', owner, el.id) === undefined) {
        this.model.update(el.id, { source: [nodeFor(owner, 'start').id] });
        this.model.setAttrs(el.id, { sourceRef: undefined });
      }
      if (!inState && el.attrs.targetRef === 'done' && (el.target?.length ?? 0) === 0 && this.resolveRef('done', owner, el.id) === undefined) {
        this.model.update(el.id, { target: [nodeFor(owner, 'done').id] });
        this.model.setAttrs(el.id, { targetRef: undefined });
      }
    }
  }

  /** `entry act { in v = 3; }`: a state behaviour that performs the action of that name with something added to it. */
  private readonly statePerforms = new Map<ElementId, string>();

  /** The action `name` means after an `entry`, `do` or `exit` of a state: one visible there that is no state's own behaviour. */
  private performedAction(id: ElementId, el: ElementRecord, name: string): ElementRecord | undefined {
    const target = resolveFullName(this.model, name, el.ownerId, { exclude: id, accept: (t) => t.attrs.stateSubaction === undefined }) ?? this.resolveRef(name, el.ownerId, id);
    return target !== undefined && target.attrs.stateSubaction === undefined && target.id !== id &&
      (isKindOf(target.eClass, 'ActionDefinition') || isKindOf(target.eClass, 'ActionUsage')) &&
      !isKindOf(target.eClass, 'StateUsage') && !isKindOf(target.eClass, 'StateDefinition') && !isKindOf(target.eClass, 'TransitionUsage')
      ? target
      : undefined;
  }

  /**
   * `entry X;` / `do X;` / `exit X;` (no `action`, no body, no typing): the spec reads X as a reference to an existing
   * action (SysML v2 §7.18.2). When an action named X is visible from the state, the behaviour becomes nameless, owns a
   * subsetting of X and carries `stateSubactionRef`; the serializer writes it back as `entry X;`. When none is, the
   * declaration reading is kept, and a warning says so (`mapper/state-ref-unresolved`).
   */
  private bindBareStateRefs(): void {
    for (const [id, name] of this.statePerforms) {
      const el = this.model.get(id);
      const target = el === undefined ? undefined : this.performedAction(id, el, name);
      if (target === undefined) continue;
      const acts = [target, ...generalizationsOf(this.model, target.id).filter((g) => g.attrs.isLibrary !== true)]
        .some((a) => typeof a.attrs.effect === 'string' || isKindOf(a.eClass, 'AssignmentActionUsage') || this.model.descendants(a.id).some((d) => isKindOf(d.eClass, 'ActionUsage')));
      if (acts) this.model.setAttrs(id, { performsUnread: this.model.qualifiedName(target.id) });
    }
    // Take the candidates' own names off first, so that one `entry a;` cannot be read as the target of a `do a;`.
    for (const [id, r] of this.bareStateRefs) if (!r.qualified) this.model.clearName(id);
    for (const [id, { name, node, qualified }] of this.bareStateRefs) {
      const el = this.model.get(id);
      if (!el) continue;
      const target = this.performedAction(id, el, name);
      if (target === undefined && qualified) {
        this.model.remove(id);
        this.refuseStateForm(node, `\`${String(el.attrs.stateSubaction)} ${name};\`, which names no action visible from the state`);
        continue;
      }
      if (target === undefined) {
        this.model.rename(id, name);
        this.model.setAttrs(id, { stateBareName: name });
        this.defer(
          id, 'stateBareName', name,
          `\`${String(el.attrs.stateSubaction)} ${name};\` names no action visible from the state, so it is read as declaring a new action \`${name}\`, not as a reference to one (SysML v2 §7.18.2)`,
          'mapper/state-ref-unresolved', node,
        );
        continue;
      }
      this.model.setAttrs(id, { stateSubactionRef: true });
      this.create('Subsetting', { ownerId: id, source: [id], target: [target.id] }, node);
    }
  }

  /**
   * Decide-then-apply rounds over the deferred specializations matching
   * `filter`, until no answer changes.
   *
   * A request already bound is RE-decided: that is what closes the
   * transitive-supertype witness in the class comment. Retargeting an existing
   * relationship (rather than creating a second one) is what keeps the element
   * set stable and the pass idempotent.
   *
   * `verify` MAKES THE GATE COST-ONLY. {@link scopeGainedGeneral} is a FAST
   * PATH that skips re-deciding references nothing relevant changed under, and
   * it is a hand-written approximation of a resolver it cannot follow exactly:
   * `resolveName`'s import walk is TRANSITIVE, and `resolveFullName` also asks
   * intermediate anchors of a qualified name and root-level imports, none of
   * which the gate's direct-import map reaches. It has twice been found too
   * narrow rather than merely conservative, each time freezing a round-1 answer
   * the mapper's OWN resolver disagreed with (a general gained behind a
   * directly imported namespace, then behind a RE-EXPORTED one —
   * `Use → Mid → H`). Rather than widen the approximation a third time and
   * hope, a `verify` pass re-decides EVERY request ungated before the loop is
   * allowed to stop, so the gate can only ever cost a round, never an answer.
   *
   * Only the caller whose filter covers every request passes `verify`: a second
   * ungated pass over a subset would answer nothing the full one does not, and
   * an ungated pass is the expensive thing here (it is the one shape that
   * re-resolves the whole file).
   */
  private specializationFixpoint(
    filter: (r: DeferredSpec) => boolean,
    verify: boolean,
  ): void {
    // Each round either changes an answer or stops; an answer can change at
    // most once per general added, and generals only grow.
    const limit = this.deferredSpecs.length + 2;
    /** Elements that gained a general in the previous round; null = decide everything. */
    let gained: Set<ElementId> | null = null;
    for (let round = 0; round < limit; round++) {
      // Phase 1 — decide, without mutating (every resolver memo stays hot).
      let decided = this.decideSpecRound(filter, gained);
      if (decided.length === 0) {
        // Nothing the GATE offered changed. Round 0 already asked everything,
        // so there is nothing left to verify; otherwise ask everything before
        // calling this a fixpoint.
        if (!verify || gained === null) return;
        decided = this.decideSpecRound(filter, null);
        if (decided.length === 0) return;
      }

      // Phase 2 — apply.
      const nowGained = new Set<ElementId>();
      for (const { req, targetId } of decided) {
        const el = this.model.get(req.elementId);
        if (!el) continue;
        if (req.relId !== undefined) {
          this.model.update(req.relId, { target: [targetId] });
        } else {
          // A subsetting written as a path (`part p2 :> q.p1;`) keeps the path as written (`attrs.chain`, like a
          // `satisfy`'s `sourceChain`): the target is the feature the path ends in (Q's p1), and the sentences and the
          // saved text say the path the author wrote.
          const endOwner = req.op === '::>' && el.attrs.isEnd === true && el.ownerId != null ? this.model.get(el.ownerId) : undefined;
          const naryEnd = endOwner !== undefined && (endOwner.attrs.naryList === true || CHAIN_CONNECTOR_CLASSES.has(endOwner.eClass));
          const cross: Record<string, string> = req.op === '=>' ? { crossForm: (req.node as Specialization).op === '=>' ? '=>' : 'crosses' } : {};
          // So does a redefinition whose path steps through a type (`:>> cmd.lv = 4;`): its target, C's `lv`, is every C's.
          const landed = req.op === ':>>' && req.ref.includes('.') ? this.model.get(targetId) : undefined;
          const through = landed !== undefined && chainBeyondOwnership(this.model, landed, plainChain(req.ref.trim()), el.ownerId);
          const chain = (through || req.op === ':>' || req.op === '=>' || req.op === '::>' || naryEnd) && !isDefinition(el.eClass) && req.ref.includes('.') ? { chain: plainChain(req.ref.trim()) } : this.throughUsage(req.ref, req.op, el) ? { chain: req.ref.trim() } : undefined;
          const own = req.conjugated !== undefined && this.typingTildes.get(el.id)?.mixed ? { conjugated: req.conjugated } : undefined;
          const rel = this.create(
            relClassForOp(req.op, isDefinition(el.eClass)),
            { ownerId: el.id, source: [el.id], target: [targetId], ...(chain || own || req.op === '=>' ? { attrs: { ...chain, ...own, ...cross } } : {}) },
            req.node,
          );
          req.relId = rel.id;
        }
        req.targetId = targetId;
        nowGained.add(el.id);
      }
      gained = nowGained;
    }
  }

  /**
   * `constraint k :> v::c;`: c as `v` has it, which the target, the c every V has, does not say. Kept for a constraint, whose
   * names are read as the features of what has it.
   */
  private throughUsage(ref: string, op: DeferredSpec['op'], el: ElementRecord): boolean {
    if (el.eClass !== 'ConstraintUsage' || op === ':') return false;
    const parts: string[] = ref.trim().match(PATH_PARTS) ?? [];
    const before = parts.slice(0, Math.max(parts.lastIndexOf('::'), 0)).join('');
    const owner = before === '' ? undefined : this.resolveRef(before, el.ownerId, el.id);
    return owner !== undefined && isUsage(owner.eClass);
  }

  /**
   * One DECIDE phase: the answers that would change, without mutating anything.
   *
   * `gained` is the set of elements that gained a general in the previous round
   * — the fast-path gate. `null` decides EVERY request in `filter`, which is
   * both the first round and the verification round
   * {@link specializationFixpoint} runs before it is allowed to stop.
   */
  private decideSpecRound(
    filter: (r: DeferredSpec) => boolean,
    gained: Set<ElementId> | null,
  ): Array<{ req: DeferredSpec; targetId: ElementId }> {
    const decided: Array<{ req: DeferredSpec; targetId: ElementId }> = [];
    for (const req of this.deferredSpecs) {
      if (!filter(req)) continue;
      // An ALREADY-BOUND reference is only worth re-deciding when something it
      // resolves through gained a general since — that is the only way full
      // resolution can produce a different (nearer) answer. Without this gate
      // every round re-resolves every reference in the file, which is quadratic
      // on a big flat package and usually finds nothing.
      if (req.targetId !== undefined && gained !== null && !this.scopeGainedGeneral(req, gained)) {
        continue;
      }
      const target = this.resolveSpecTarget(req);
      if (!target || target.id === req.targetId) continue;
      decided.push({ req, targetId: target.id });
    }
    return decided;
  }

  /**
   * Did anything this reference resolves THROUGH gain a general last round?
   *
   * A FAST PATH, not a decision procedure: an answer of `false` only skips a
   * re-decision for one round, because {@link specializationFixpoint} re-decides
   * every request UNGATED before it terminates. It has to be read that way,
   * because it is an approximation of a resolver it cannot follow exactly —
   * `resolveName`'s import walk is TRANSITIVE (`resolveImportedFrom` follows the
   * imported namespace's own public imports), while the map below records each
   * scope's DIRECT import targets only.
   *
   * "Through" is therefore the scope chain, the general types of each scope, and
   * the namespaces each scope imports directly (plus THEIR generals) — most of
   * what `resolveName` consults: owned + alias, then inherited, then imported.
   * Walking only the scope chain made it miss even the direct case: in
   *
   *     package P { part def Grand { part def W; } part def T :> Grand;
   *                 part H : T; }
   *     package Outer { part def W;
   *                     package Use { import P::H::*; part def C :> W; } }
   *
   * `H : T` and `C :> W` are decided in the SAME round, so `C` first answers
   * with `Outer::W`; the general `H` then gains is on a namespace reached
   * through `Use`'s import, which the scope walk never visits. Write the same
   * model with `Mid` in between — `package Mid { import P::H::*; }` and
   * `import Mid::*;` in `Use` — and even the direct-import map does not reach
   * `H`, which is why the verification round, not this walk, is what makes the
   * answer right.
   *
   * Import targets are read from a map built ONCE (imports are all bound in
   * step (1) and never change afterwards): scanning each scope's children per
   * request per round would be quadratic on a big flat package, which is the
   * cost this gate exists to avoid.
   */
  private scopeGainedGeneral(req: DeferredSpec, gained: Set<ElementId>): boolean {
    const imports = this.importTargetsByScope ?? this.buildImportTargets();
    let scope = this.model.get(req.elementId)?.ownerId ?? null;
    const seen = new Set<ElementId>();
    while (scope !== null && !seen.has(scope)) {
      seen.add(scope);
      if (this.namespaceGained(scope, gained)) return true;
      for (const nsId of imports.get(scope) ?? []) {
        if (this.namespaceGained(nsId, gained)) return true;
      }
      scope = this.model.get(scope)?.ownerId ?? null;
    }
    return false;
  }

  /** Did `id` — or anything it inherits from — gain a general last round? */
  private namespaceGained(id: ElementId, gained: Set<ElementId>): boolean {
    if (gained.has(id)) return true;
    for (const g of generalizationsWithImplicit(this.model, id)) {
      if (gained.has(g.id)) return true;
    }
    return false;
  }

  /** Owner namespace → the namespaces its imports bring into scope. */
  private buildImportTargets(): Map<ElementId, ElementId[]> {
    const map = new Map<ElementId, ElementId[]>();
    for (const el of this.model.all()) {
      if (el.eClass !== 'NamespaceImport' && el.eClass !== 'MembershipImport') continue;
      const owner = el.ownerId;
      const nsId = (el.target ?? [])[0];
      if (owner == null || !nsId) continue;
      const cur = map.get(owner);
      if (cur) cur.push(nsId);
      else map.set(owner, [nsId]);
    }
    this.importTargetsByScope = map;
    return map;
  }

  /**
   * Bind `alias N for Target;` Memberships whose target now resolves.
   *
   * @returns the number newly bound.
   */
  private bindAliases(): number {
    let bound = 0;
    for (const el of this.model.all()) {
      if (el.eClass !== 'Membership') continue;
      if ((el.target ?? []).length > 0) continue;
      const ref = el.attrs.aliasFor;
      if (typeof ref !== 'string') continue;
      const r = this.resolveRef(ref, el.ownerId, el.id);
      if (!r || r.id === el.id) continue;
      this.model.update(el.id, { target: [r.id] });
      const targetChain = this.chainKept(r, ref, el.ownerId);
      this.model.setAttrs(el.id, { aliasFor: undefined, ...(targetChain ? { targetChain } : {}) });
      bound++;
    }
    return bound;
  }

  /** The element one deferred specialization denotes, or `undefined`. */
  private resolveSpecTarget(req: DeferredSpec): ElementRecord | undefined {
    const el = this.model.get(req.elementId);
    if (!el) return undefined;
    // The scope is read NOW, not at map time: `rehomeAfterFault` may have moved
    // the declaration back into the body it was written in.
    const scope = el.ownerId;
    // KerML §8.2.3.5.1 gives a redefinition its own rule — the generals of the
    // owning type are the local namespaces, tried before ordinary resolution.
    // A `:>` name is resolved WITHOUT excluding the declaring element: a feature
    // or definition that writes its own name after `:>` (`part p1 :> p1;`)
    // denotes ITSELF, the name shadowing any outer one, and the specialization
    // cycle it makes is the rule's to report. `:>>` keeps its own rule above,
    // and `:`/`::>` still exclude the element they type.
    if (req.op === ':>>') return resolveRedefinedFeature(this.model, req.ref, el.id, scope);
    const hit = resolveFullName(this.model, req.ref, scope, {
      ...(req.op === ':>' ? {} : { exclude: el.id }),
      ...(req.op === ':' ? {} : { current: true }),
    });
    // A package types nothing: where one was found, a definition of the name that an import exposes is what is meant.
    return req.op === ':' || (req.op === ':>' && isDefinition(el.eClass)) ? definitionNotPackage(this.model, req.ref, scope, hit) : hit;
  }

  /**
   * Specializations that never resolved fall back to the textual form the
   * serializer and the library binder read — and get their warning queued.
   *
   * An unresolved `:` on an ATTRIBUTE stays SILENT (`attrs.type`): a value type
   * (`Real`, `String`, …) usually lives outside the loaded scope, and warning
   * about every one of them would bury the references that are genuinely
   * broken. Pinned by the `L3-unresolved-attribute-type-is-silent` fixture.
   * A type that import visibility withholds is not such a case, and is reported.
   */
  private recordUnresolvedSpecs(): void {
    for (const req of this.deferredSpecs) {
      if (req.relId !== undefined) continue;
      const el = this.model.get(req.elementId);
      if (!el) continue;
      // An unresolved `perform x;` keeps the reading it had before the performed action was a relationship: a usage named x.
      const performName = this.performByName.get(el.id);
      if (performName !== undefined && req.op === '::>' && !/::|\./.test(req.ref.replace(/'(?:\\.|[^'\\])*'/g, ''))) {
        this.model.update(el.id, { declaredName: performName });
        this.model.setAttrs(el.id, { performByName: true });
        continue;
      }
      if (req.op === ':') {
        if (el.eClass === 'AttributeUsage' || el.eClass === 'AttributeDefinition') {
          const slot = this.model.get(el.id)?.attrs.type;
          if (typeof slot === 'string' && slot !== req.ref) {
            const held = this.model.get(el.id)?.attrs.alsoTyped;
            this.model.setAttrs(el.id, { alsoTyped: [...(Array.isArray(held) ? held : []), req.ref] });
          } else this.model.setAttrs(el.id, { type: req.ref });
          // The one exception to the silence: the type IS there and import visibility withholds it (SH1).
          // `emitPendingWarnings` names that rule; any other unresolved value type queues nothing that survives.
          const pending = { elementId: el.id, ref: req.ref } as PendingWarning;
          this.defer(
            el.id,
            'type',
            req.ref,
            `Unresolved reference '${req.ref}'`,
            'ref/unresolved-specialization',
            req.node,
            /* retractOnRef */ true,
            () => this.model.get(el.id) !== undefined && this.hiddenByImportVisibility(pending),
          );
          continue;
        }
        // One name goes in the slot; a second type (`part v : V, SpatialItem;`) is kept beside it, and bound with it.
        const typed = this.model.relationshipsFrom(el.id).some((r) => r.eClass === 'FeatureTyping') || typeof this.model.get(el.id)?.attrs.typeRef === 'string';
        const held = this.model.get(el.id)?.attrs.alsoTyped;
        this.model.setAttrs(el.id, typed ? { alsoTyped: [...(Array.isArray(held) ? held : []), req.ref] } : { typeRef: req.ref });
        // `typeRef` is a single slot; two unresolved `:` types on one feature
        // (`part x : Gone1, Gone2;`) overwrite each other. Two consequences,
        // and they need different answers. RETRACTION still tests only that
        // the slot was emptied (`retractOnRef` false) — the library binder
        // clears the slot, it does not rewrite a name. EMISSION cannot use the
        // slot at all: testing `typeRef === 'Gone1'` dropped the first name's
        // warning and reported only the last. Every request that reaches here
        // is one the fixpoint already failed to bind, so the answer is simply
        // yes, as long as the element survived.
        this.defer(
          el.id,
          'typeRef',
          req.ref,
          `Unresolved reference '${req.ref}'`,
          'ref/unresolved-specialization',
          req.node,
          /* retractOnRef */ false,
          () => this.model.get(el.id) !== undefined,
        );
        continue;
      }
      const key = req.op === ':>>' ? 'redefines' : req.op === '::>' ? 'references' : req.op === '=>' ? 'crosses' : 'specializes';
      const cur = (el.attrs[key] as string[] | undefined) ?? [];
      this.model.setAttrs(el.id, { [key]: [...cur, req.ref], ...(req.op === '=>' ? { crossForm: (req.node as Specialization).op === '=>' ? '=>' : 'crosses' } : {}) });
      this.defer(
        el.id,
        key,
        req.ref,
        `Unresolved reference '${req.ref}'`,
        'ref/unresolved-specialization',
        req.node,
      );
    }
  }

  /**
   * Put each element's specialization relationships back into DECLARATION
   * order.
   *
   * The fixpoint decides `:>` before `:`, so `part def A : T :> B;` would
   * otherwise own its Subclassification before its FeatureTyping and re-emit as
   * `part def A :> B : T;`. `specializationFragments` in the serializer reads
   * them in child order, and `reparent` to the same owner moves a child to the
   * end — so replaying the declarations in order restores it.
   */
  private restoreSpecializationOrder(): void {
    const byOwner = new Map<ElementId, ElementId[]>();
    for (const req of this.deferredSpecs) {
      if (req.relId === undefined) continue;
      const list = byOwner.get(req.elementId);
      if (list) list.push(req.relId);
      else byOwner.set(req.elementId, [req.relId]);
    }
    for (const [ownerId, relIds] of byOwner) {
      if (relIds.length < 2) continue;
      const current = this.model.children(ownerId).filter((c) => relIds.includes(c.id));
      if (current.every((c, i) => c.id === relIds[i])) continue; // already in order
      for (const relId of relIds) this.model.reparent(relId, ownerId);
    }
  }

  /**
   * Bind the endpoint, alias and dependency references — every reference that
   * names an element rather than a type.
   *
   * Runs over a snapshot: relationships created above are not revisited.
   */
  private bindEndpointRefs(): void {
    const worklist = packageLevelLast(this.model, this.model.all());
    for (const el of worklist) {
      // Capture the scope once — the reparent below mutates el.ownerId, and
      // every ref in this statement resolves against the scope it was written
      // in, not a re-homed owner.
      const scope = el.ownerId;
      const spec = isSpecialization(el.eClass);

      // Multi-endpoint Dependency: rebuild source/target from the clients/
      // suppliers name lists (the single sourceRef/targetRef holds only the
      // first endpoint, so it is lossy for these).
      if (el.eClass === 'Dependency') {
        this.upgradeDependency(el, scope);
        continue;
      }

      // Connector endpoint that is a FEATURE CHAIN through a type (`a.p` where
      // `p` is declared on the type of `a`, or a bare `p` on the type of an
      // enclosing usage): materialize an implicit usage-scoped feature and bind
      // the endpoint to THAT — never to the shared type-owned feature (which
      // would collapse same-type connectors into self-edges and re-home edges
      // onto the definition). The chain resolver owns EVERY segment of a
      // connector end, so it runs FIRST for these classes; the plain resolver
      // below only sees what it could not bind (a qualified cross-package name).
      if (el.eClass === 'Flow' || el.eClass === 'Allocation' || CHAIN_CONNECTOR_CLASSES.has(el.eClass)) this.bindThroughNamedEnds(el, scope);
      if (CHAIN_CONNECTOR_CLASSES.has(el.eClass)) resolveChainEndpointsOf(this.model, el);

      // Endpoint source. For a specialization relationship owned by its source
      // (mapRelationshipStmt), re-home it onto the resolved source so the
      // serializer's specializationFragments can emit it.
      const sref = el.attrs.sourceRef;
      let sourceResolved = (el.source?.length ?? 0) > 0;
      if (typeof sref === 'string' && !sourceResolved) {
        const r = this.resolveRef(sref, scope, el.id);
        if (r && r.id !== el.id) {
          this.model.update(el.id, { source: [r.id] });
          // A satisfier named by a feature CHAIN (`satisfy R by q1.p`) is q1's
          // p, which the resolved feature (Q's p) no longer says: the chain is
          // kept for the verification lane, which reads R at that instance.
          // So is an end of any other relation (`allocate f0.o to c1.p`, `first x.k then y.k`, `dependency from b1.f to b2.f`):
          // the feature is the type's, which every usage shares, and the save wrote that.
          const sourceChain = this.chainKept(r, sref, scope, el.eClass === 'Satisfy');
          this.model.setAttrs(el.id, { sourceRef: undefined, ...(sourceChain ? { sourceChain } : {}) });
          // `satisfy R by a::c` names S0's c by its letter, and a's as `a.c` does: which, the feature alone no longer says.
          // Nor does it say that `S::c` was written of an S that has redefined c away, and names no part of it.
          if (el.eClass === 'Satisfy' && this.needsSpelling(sref, el, r)) this.model.setAttrs(el.id, { sourceSpelled: sref.trim() });
          sourceResolved = true;
          // A `:>`-family relationship built while its source name was still
          // unbound defaulted to Subsetting (mapRelationshipStmt). Now that the
          // source is known, upgrade to Subclassification when it is a
          // definition — matching what the inline `part def A :> B;` form and
          // a re-parse of the serialized text produce.
          if (el.eClass === 'Subsetting' && isDefinition(r.eClass)) {
            this.model.update(el.id, { eClass: 'Subclassification' });
          }
          // A relationship STATEMENT belongs to its source, so the serializer
          // can inline it back onto that declaration.
          if ((spec || el.eClass === 'Disjoining') && el.ownerId !== r.id) {
            this.model.reparent(el.id, r.id);
          }
        }
      }
      // Endpoint target. A specialization relationship whose source is still
      // dangling must NOT get a resolved target — a half-relationship would be
      // mis-inlined onto its (wrong) owner.
      const tref = el.attrs.targetRef;
      if (typeof tref === 'string' && (el.target?.length ?? 0) === 0 && (!spec || sourceResolved)) {
        // A Redefinition STATEMENT is the same construct as the inline `:>>`,
        // so it must use the same rule (KerML §8.2.3.5.1) — otherwise
        // `redefinition w redefines w;` self-bound and reported
        // `specialization-cycle` while `part w :>> w;` was clean, and one
        // save/re-parse silently made the error disappear. The source feature
        // is already bound above, which is what the rule needs.
        const srcId = (el.source ?? [])[0];
        const r =
          el.eClass === 'Redefinition' && srcId
            ? resolveRedefinedFeature(this.model, tref, srcId, this.model.get(srcId)?.ownerId ?? scope)
            : this.resolveRef(tref, scope, el.id);
        if (r && r.id !== el.id && this.mayBindVerifyTarget(el, r)) {
          this.model.update(el.id, { target: [r.id] });
          const targetChain = this.chainKept(r, tref, scope);
          this.model.setAttrs(el.id, { targetRef: undefined, ...(targetChain ? { targetChain } : {}) });
        }
      }

      // Alias (`alias N for Target`).
      if (
        el.eClass === 'Membership' &&
        typeof el.attrs.aliasFor === 'string' &&
        (el.target ?? []).length === 0
      ) {
        const r = this.resolveRef(el.attrs.aliasFor, scope, el.id);
        if (r && r.id !== el.id) {
          this.model.update(el.id, { target: [r.id] });
          const targetChain = this.chainKept(r, el.attrs.aliasFor, scope);
          this.model.setAttrs(el.id, { aliasFor: undefined, ...(targetChain ? { targetChain } : {}) });
        }
      }
    }
    inheritConnectionEnds(this.model);
  }

  /**
   * Guard for the bare `verify R;` clause: only a REQUIREMENT can be verified.
   *
   * Answers whether the target binding may proceed. When `R` names something else —
   * a package, a part definition — the provisional reference reading is undone
   * and the grammar's own clause reading is restored: a `ConstraintUsage` named
   * `R` with `requirementRole = 'verify'`, which is exactly what the clause
   * alternative at `sysml.langium`:282 says the text declares. Nothing is
   * invented and nothing is lost — the text round-trips as `verify R;` either
   * way — but the model no longer asserts a traceability edge the file never
   * made. An UNRESOLVED name is left alone: it keeps its textual `targetRef`
   * and raises `ref/unresolved-requirement`, like every other requirement
   * relationship.
   */
  private mayBindVerifyTarget(el: ElementRecord, target: ElementRecord): boolean {
    const declaredName = this.bareVerifyClauses.get(el.id);
    if (declaredName === undefined) return true;
    if (isRequirementKind(target.eClass)) return true;
    // `verify Deep::near;` names it by a path, where `verify 'a::b';` does by one name.
    const byPath = typeof el.attrs.targetRef === 'string' && qualifiedSegments(el.attrs.targetRef).length > 1;
    this.model.update(el.id, {
      eClass: 'ConstraintUsage',
      declaredName,
      source: [],
      target: [],
    });
    this.model.setAttrs(el.id, { targetRef: undefined, requirementRole: 'verify', ...(byPath ? { byPath } : {}) });
    return false;
  }

  /**
   * Rebuild a Dependency's `source`/`target` endpoint arrays from its full
   * `clients`/`suppliers` name lists (finding F4/D3). The build-time
   * `sourceRef`/`targetRef` capture only the FIRST unresolved client/supplier, so
   * a multi-endpoint dependency with any forward endpoint would otherwise be left
   * with wrong endpoints even though every name is resolvable now.
   */
  private upgradeDependency(el: ElementRecord, scope: ElementId | null): void {
    const resolveList = (key: string): ElementId[] | undefined => {
      const refs = el.attrs[key];
      if (!Array.isArray(refs)) return undefined;
      const ids: ElementId[] = [];
      for (const ref of refs) {
        const r = typeof ref === 'string' ? this.resolveRef(ref, scope) : undefined;
        if (r) ids.push(r.id);
      }
      return ids;
    };
    const endpoints: { source?: ElementId[]; target?: ElementId[] } = {};
    const clears: Record<string, AttrValue | undefined> = {};

    const clientIds = resolveList('clients');
    if (clientIds && clientIds.length > (el.source?.length ?? 0)) {
      endpoints.source = clientIds;
      if (clientIds.length === (el.attrs.clients as unknown[]).length) clears.sourceRef = undefined;
    } else if (typeof el.attrs.sourceRef === 'string' && (el.source?.length ?? 0) === 0) {
      const r = this.resolveRef(el.attrs.sourceRef, scope);
      if (r) {
        endpoints.source = [r.id];
        clears.sourceRef = undefined;
        const kept = this.chainKept(r, el.attrs.sourceRef, scope);
        if (kept !== undefined) clears.sourceChain = kept;
      }
    }

    const supplierIds = resolveList('suppliers');
    if (supplierIds && supplierIds.length > (el.target?.length ?? 0)) {
      endpoints.target = supplierIds;
      if (supplierIds.length === (el.attrs.suppliers as unknown[]).length) clears.targetRef = undefined;
    } else if (typeof el.attrs.targetRef === 'string' && (el.target?.length ?? 0) === 0) {
      const r = this.resolveRef(el.attrs.targetRef, scope);
      if (r) {
        endpoints.target = [r.id];
        clears.targetRef = undefined;
        const kept = this.chainKept(r, el.attrs.targetRef, scope);
        if (kept !== undefined) clears.targetChain = kept;
      }
    }

    if (endpoints.source || endpoints.target) this.model.update(el.id, endpoints);
    if (Object.keys(clears).length) this.model.setAttrs(el.id, clears);
  }

  /* ────────────────────────────── members ──────────────────────────────── */

  private mapMember(node: Member, ownerId: ElementId | null): void {
    // The `satisfy` of `assert not satisfy R by s;`, and a block comment before it, are kept whole by the clause.
    if (this.negatedSatisfyKept.has(node)) return;
    this.nodeStack.push(node);
    const from = this.made.length;
    try {
      this.mapMemberInner(node, ownerId);
    } finally {
      this.nodeStack.pop();
      for (let i = from; i < this.made.length; i++) {
        if (this.made[i].ownerId !== ownerId) continue;
        this.memberElement.set(node, this.made[i].id);
        if ((CONTROL_NODE_KINDS as readonly string[]).includes(this.made[i].eClass) || (this.made[i].eClass.endsWith('ActionUsage') && this.made[i].attrs.stateSubaction === undefined)) {
          const step = this.made[i];
          const near = this.thenSource.get(ownerId);
          if (near?.ref !== undefined && step.attrs.succession === 'then' && this.isActionOwner(ownerId)) {
            // `first start; then action b;` — the source is the one `first` names, not a member before it.
            // It is written where its `first` is; without a node here it would take the range of the action around it, and
            // `rehomeAfterFault` would then give it that action's body.
            const lead = this.leadVisibility(near);
            near.used = true;
            const edge = this.create('Succession', { ownerId: ownerId ?? undefined, source: [], target: [step.id], attrs: { sourceRef: near.ref, thenPrefix: true, afterFirst: true, ...lead } }, near.node ?? node);
            this.deferEnds(edge.id, near.ref, undefined, node, 'ref/unresolved-reference', (r) => `Unresolved reference '${r}'`);
          }
          this.thenSource.set(ownerId, { id: step.id, beside: true });
        } else if (!((node.$type === 'FirstThen' && (node as FirstThen).source === undefined) || (node.$type === 'IfStmt' && (node as IfStmt).thenTarget !== undefined) || node.$type === 'ElseThen')) {
          const near = this.thenSource.get(ownerId);
          if (near !== undefined) near.beside = false;
        }
        break;
      }
    }
  }

  private mapMemberInner(node: Member, ownerId: ElementId | null): void {
    const guardedEntryThen = node.$type === 'IfStmt' && (node as IfStmt).thenTarget !== undefined && this.pendingEntry.has(ownerId);
    if (!guardedEntryThen && (node.$type !== 'FirstThen' || (node as FirstThen).source !== undefined)) this.pendingEntry.delete(ownerId);
    if (node.$type !== 'FirstThen' && !(node.$type === 'BehaviorStmt' || node.$type === 'IfStmt')) this.refusedTargetThen.delete(ownerId);
    switch (node.$type) {
      case 'Doc':
        return this.mapDoc(node as Doc, ownerId);
      case 'Comment': {
        // `comment C about A, B locale "en-GB" /* … */`. The name, the `about`
        // targets and the locale are all in the grammar and were all dropped
        // here, so a save rewrote the statement as a bare `comment` and the
        // reader lost what it was about. `about` holds raw qualified names —
        // the same shape `@Meta about X` stores (see mapAnnotation) — because
        // a comment may point at something declared later, or outside the file.
        const cm = node as CommentNode;
        const cmAttrs: Record<string, AttrValue> = { body: stripBlockComment(cm.body) };
        if (cm.about && cm.about.length) cmAttrs.about = [...cm.about];
        // Presence, not truth: `locale ""` is a tag the author wrote, and
        // dropping it here is the same silent loss this case exists to fix.
        if (cm.locale !== undefined) cmAttrs.locale = cm.locale;
        this.create('Comment', {
          ownerId: ownerId ?? undefined,
          declaredName: unquoteName(cm.name),
          ...(cm.shortName !== undefined ? { declaredShortName: unquoteName(cm.shortName) } : {}),
          attrs: cmAttrs,
        });
        return;
      }
      case 'TextualRep': {
        // A free-standing `/* … */` block comment, or a `rep`/`language` textual
        // representation. Captured as a TextualRepresentation element so it
        // survives round-trip (the serializer re-emits it); previously dropped
        // (finding L2). Body text is stripped of its `/* */` delimiters.
        const tr = node as TextualRepNode;
        // `locale "en_US" /* … */` (§8.2.2.4.2): a comment with a language tag and no word `comment`.
        if (tr.locale !== undefined) {
          this.create('Comment', { ownerId: ownerId ?? undefined, attrs: { body: stripBlockComment(tr.body), locale: tr.locale } });
          return;
        }
        const trAttrs: Record<string, AttrValue> = { body: stripBlockComment(tr.body) };
        if (tr.language) trAttrs.language = tr.language;
        this.create('TextualRepresentation', {
          ownerId: ownerId ?? undefined,
          declaredName: unquoteName(tr.name),
          ...(tr.shortName !== undefined ? { declaredShortName: unquoteName(tr.shortName) } : {}),
          attrs: trAttrs,
        });
        return;
      }
      case 'Annotation':
        return this.mapAnnotation(node as Annotation, ownerId);
      case 'Alias':
        return this.mapAlias(node as Alias, ownerId);
      case 'Dependency':
        return this.mapDependency(node as Dependency, ownerId);
      case 'Bind':
        return this.mapBind(node as Bind, ownerId);
      case 'RelationshipStmt':
        return this.mapRelationshipStmt(node as RelationshipStmt, ownerId);
      case 'ReturnStmt':
        return this.mapReturnStmt(node as ReturnStmt, ownerId);
      case 'LoopStmt':
        return this.mapLoopStmt(node as LoopStmt, ownerId);
      case 'IfStmt':
        return this.mapIfStmt(node as IfStmt, ownerId);
      case 'BehaviorStmt':
        return this.mapBehaviorStmt(node as BehaviorStmt, ownerId);
      case 'Filter':
        this.keepAsWritten(node, ownerId, 'filter', 'a condition on the members of a package or a view (SysML v2 §7.5.4); every member is read, whether it meets the condition or not');
        return;
      case 'Import':
        return this.mapImport(node as Import, ownerId);
      case 'Connect':
        return this.mapConnect(node as Connect, ownerId);
      case 'Satisfy':
        return this.mapSatisfy(node as Satisfy, ownerId);
      case 'Verify': {
        const v = node as Verify;
        this.mapRequirementRelation('Verify', v.requirement, v.by, node, ownerId, v.visibility);
        return;
      }
      case 'Refine': {
        const r = node as Refine;
        this.mapRequirementRelation('Refine', r.requirement, r.by, node, ownerId, r.visibility);
        return;
      }
      case 'Trace': {
        const t = node as Trace;
        this.mapRequirementRelation('Trace', t.requirement, t.to, node, ownerId, t.visibility);
        return;
      }
      case 'Derive': {
        const d = node as Derive;
        this.mapRequirementRelation('Derive', d.requirement, d.from, node, ownerId, d.visibility);
        return;
      }
      case 'Allocate':
        return this.mapAllocate(node as Allocate, ownerId);
      case 'Succession': {
        const s = node as Succession;
        // `succession S first a if c then b;` (§7.17.5) is taken only where `c` holds: a transition with a guard, as `if c then b;` is.
        const edge = s.guard ? this.makeEdge('TransitionUsage', ownerId, s.source, s.target, node, { guard: exprText(s.guard) }) : this.makeEdge('Succession', ownerId, s.source, s.target, node);
        // `succession s1 first a then b;` — the succession's own name (BNF SuccessionAsUsage).
        if (s.visibility) this.model.setAttrs(edge.id, { visibility: s.visibility });
        const sName = unquoteName(s.name);
        if (sName !== undefined) this.model.update(edge.id, { declaredName: sName });
        for (const spec of s.specializations ?? []) this.applySpecialization(edge, spec);
        if (s.body) for (const m of s.body.members) this.mapMember(m, edge.id);
        if (!s.guard) this.keepEndMultiplicities(edge.id, node, s.srcMult, s.t2Mult);
        this.refuseEndDetail(node, 'succession', [
          ...(s.guard ? [...(s.srcMult ?? []), ...(s.t2Mult ?? [])] : []).map((m): [string, boolean] => [`end multiplicity \`${cstText(m)}\``, true]),
          ['`all`', s.isSufficient === true],
          ...[...(s.succMult ?? []), ...(s.tgtMult ?? [])].map((m): [string, boolean] => [`end multiplicity \`${cstText(m)}\``, true]),
        ]);
        return;
      }
      case 'FirstThen': {
        const ft = node as FirstThen;
        if (!ft.target) {
          if (ft.source === undefined) return;
          const alone = { ref: ft.source, node: ft as AstNode, used: false, beside: false, owner: ownerId, ...(ft.visibility ? { visibility: ft.visibility } : {}) };
          this.firstsAlone.push(alone);
          if (this.isActionOwner(ownerId)) this.thenSource.set(ownerId, alone);
          return;
        }
        if (this.consumedThen.has(node)) return; // read with the target-transition `accept … then X;` before it
        if (ft.source === undefined && this.refusedTargetThen.delete(ownerId)) return; // the refused `accept … then X;`
        const entry = ft.source === undefined ? this.pendingEntry.get(ownerId) : undefined;
        if (entry !== undefined) {
          // `entry; then off;` — the succession from the entry action to the state it opens in (SysML v2 §7.18.2).
          const edge = this.create('Succession', {
            ownerId: ownerId ?? undefined,
            source: [entry],
            target: [],
            attrs: { targetRef: ft.target, entryTransition: true },
          });
          this.deferEnds(edge.id, undefined, ft.target, node, 'ref/unresolved-reference', (r) => `Unresolved reference '${r}'`);
          return;
        }
        if (ft.guard !== undefined) {
          // `first a if c then b;` (§7.17.5).
          this.makeEdge('TransitionUsage', ownerId, ft.source, ft.target, node, { guard: exprText(ft.guard) });
          this.lastSuccessionTarget.set(ownerId, ft.target);
          return;
        }
        // `state a; then b;` (§7.18.3, a target transition with no accepter and no guard): taken once `a` is done.
        const left = ft.source === undefined && this.isStateOwner(ownerId) ? this.targetTransitionSource(node) : undefined;
        if (left !== undefined) {
          this.createTargetTransition(node, ownerId, left, ft.target, {});
          return;
        }
        const before = this.lastSuccessionTarget.get(ownerId);
        const inAction = ft.source === undefined && this.isActionOwner(ownerId);
        if (inAction) {
          if (before !== undefined) this.sayThenSource(ft, ownerId, before);
          const edge = this.edgeFromNearest('Succession', ownerId, ft.target, node);
          if (edge !== undefined) {
            if (ft.body) for (const m of ft.body.members) this.mapMember(m, edge.id);
            this.lastSuccessionTarget.set(ownerId, ft.target);
            return;
          }
        }
        // Outside an action, a bare `then X` chains from the previous succession's target.
        const source = ft.source ?? (inAction ? undefined : before);
        if (!source) {
          const code = 'parse/dangling-then';
          this.diagnostics.push({
            message: !inAction
              ? `'then ${ft.target}' has nothing to follow — no preceding succession in this scope.`
              : `'then ${ft.target}' has nothing to follow — no action is written above it in this body (SysML v2 §7.17.4).` +
                (before === undefined ? '' : ` Earlier versions of this tool read it from \`${before}\`: if that was meant, write \`first ${before} then ${ft.target};\`.`),
            ...posOf(node),
            severity: 'error',
            source: 'mapper',
            code,
            found: 'then',
            hint: renderHint(code, { found: 'then' }),
            ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
          });
          return;
        }
        const edge = this.makeEdge('Succession', ownerId, source, ft.target, node);
        this.keepEndMultiplicities(edge.id, node, ft.srcMult, ft.tgtMult);
        if (ft.body) for (const m of ft.body.members) this.mapMember(m, edge.id);
        this.lastSuccessionTarget.set(ownerId, ft.target);
        return;
      }
      case 'ElseThen': {
        const et = node as ElseThen;
        // "the guards evaluate to false on all of an immediately preceding set of conditional successions" (§7.17.5).
        const guards: string[] = [];
        const kids = ownerId === null ? [] : this.model.children(ownerId);
        const near = this.thenSource.get(ownerId);
        // `first gate; if c then a; else b;`: led by the name the `first` gives.
        const from = (k: ElementRecord): boolean => (near?.id !== undefined ? k.source?.[0] === near.id : near?.ref !== undefined && k.attrs.sourceRef === near.ref);
        for (let i = kids.length - 1; i >= 0 && near !== undefined; i--) {
          const k = kids[i]!;
          if (k.eClass !== 'TransitionUsage' || !from(k) || typeof k.attrs.guard !== 'string' || k.attrs.isElse === true) break;
          guards.unshift(k.attrs.guard);
        }
        if (guards.length > 0 && this.isActionOwner(ownerId)) {
          const edge = this.edgeFromNearest('TransitionUsage', ownerId, et.target, node, { guard: guards.map((g) => `not (${g})`).join(' and '), ...(near?.id !== undefined ? { isElse: true } : {}) });
          // Behind a source given by its name each succession is written with that name, and this one with its guard.
          if (edge !== undefined && near?.id !== undefined) this.model.setAttrs(edge.id, { thenShort: true });
          return;
        }
        this.refuseStateForm(node, `\`else ${et.target}\` with no \`if c then x;\` straight before it`);
        return;
      }
      case 'Transition':
        return this.mapTransition(node as Transition, ownerId);
      case 'StateBehavior':
        return this.mapStateBehavior(node as StateBehavior, ownerId);
      case 'ControlNode':
        return this.mapControlNode(node as ControlNode, ownerId);
      case 'RequirementClause':
        return this.mapRequirementClause(node as RequirementClause, ownerId);
      case 'Definition':
        return this.mapDefinition(node as Definition, ownerId);
      default:
        return;
    }
  }

  private mapDoc(node: Doc, ownerId: ElementId | null): void {
    const body = stripBlockComment(node.body);
    const owner = ownerId != null ? this.model.get(ownerId) : undefined;
    // The first unnamed `doc` is the requirement's statement; a named one, or a second, is a note of its own beside it.
    const ofRequirement = owner?.eClass === 'RequirementUsage' || owner?.eClass === 'RequirementDefinition';
    if (owner && ofRequirement && node.name === undefined && node.shortName === undefined && owner.attrs.text === undefined && body !== '') {
      this.model.setAttrs(owner.id, { text: body, ...(node.locale !== undefined ? { textLocale: node.locale } : {}) });
    } else {
      // F-follow-up: `doc name /* … */` carries an optional name — preserve it
      // so the serializer's `doc ${name} /* … */` round-trips.
      const docName = node.name !== undefined ? unquoteName(node.name) : undefined;
      this.create('Documentation', {
        ownerId: ownerId ?? undefined,
        declaredName: docName,
        ...(node.shortName !== undefined ? { declaredShortName: unquoteName(node.shortName) } : {}),
        attrs: { body, ...(ofRequirement ? { note: true } : {}), ...(node.locale !== undefined ? { locale: node.locale } : {}) },
      });
    }
  }

  /**
   * A statement that is legal, that no check uses, and that no metaclass here holds: kept word for word, so a save writes it
   * back, and said (`mapper/kept-as-written`), so no reader takes a verdict to rest on it.
   */
  private readonly keptNodes = new Set<AstNode>();

  private keepAsWritten(node: AstNode, ownerId: ElementId | null, form: string, why: string, hint?: string): void {
    this.keptNodes.add(node);
    this.create('ReferenceUsage', { ownerId: ownerId ?? undefined, attrs: { keywordless: true, keptStatement: form, unparsedText: node.$cstNode?.text ?? '' } });
    this.sayKept(node, form, why, hint);
  }

  /** What its definition states over its ends is asked of it too, and has no answer there ({@link endUnreadBecause} of `connected-ends`). */
  private keepAllocation(node: Allocate | Definition, ownerId: ElementId | null): void {
    const inBody = node.body?.members.some((m) => 'prefixes' in m && (m.prefixes as string[]).includes('end')) === true;
    const why = inBody
      ? 'an allocation that names its ends in its body (SysML v2 §7.15); the allocation checks follow `allocate … to …`'
      : 'source' in node && node.source !== undefined
        ? 'an allocation among more than two ends (SysML v2 §7.15); the allocation checks follow pairs'
        : 'an allocation with no ends of its own (SysML v2 §7.15), so nothing is allocated by it here';
    this.keepAsWritten(node, ownerId, 'allocation', why, 'Nothing has to change. The allocation checks do not follow it, and a constraint that its definition states over its ends is left undecided.');
  }

  private sayKept(node: AstNode, form: string, why: string, hint?: string): void {
    const code = 'mapper/kept-as-written';
    const text = (node.$cstNode?.text ?? form).replace(/\s+/g, ' ').slice(0, 80);
    this.diagnostics.push({
      message: `\`${text}\` is kept as written: ${why}.`,
      ...posOf(node),
      severity: 'info',
      source: 'mapper',
      code,
      found: form,
      hint: hint ?? renderHint(code, { found: form }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /** Say where a member ends with no `;`: what follows it is read as one of its own, a value cut short among them (`= 2 t;`). */
  sayUnended(ast: AstNode): void {
    if (this.lexerErrorOffsets.length > 0) return;
    const queue: AstNode[] = [ast];
    for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
      for (const [key, held] of Object.entries(node)) {
        if (key.startsWith('$')) continue;
        const inside = (Array.isArray(held) ? held : [held]).filter((c): c is AstNode => typeof c === 'object' && c !== null && '$type' in c);
        queue.push(...inside);
        if (key === 'members') inside.forEach((c, i) => this.sayIfUnended(c, inside[i + 1]));
        // `enum def E { red; blue }`: the last name is no result, for only a calculation, a constraint or an action has one.
        const of = node.$container as Definition | undefined;
        if (node.$type === 'Body' && key === 'expr' && of?.$type === 'Definition' && OF_NO_RESULT.has(of.keyword ?? '') && /^(?:\w+|'[^']*')$/.test(inside[0]?.$cstNode?.text ?? '')) this.sayIfUnended(inside[0]!, undefined);
      }
    }
  }

  /** A keyword where a name is to be ({@link keywordsAsNames}). */
  sayKeyword({ word, offset }: KeywordAsName, severity: 'error' | 'warning'): void {
    this.keywordOffsets.add(offset);
    const before = this.source.slice(0, offset).split('\n');
    const start = { line: before.length, column: before[before.length - 1]!.length + 1, offset };
    const code = 'mapper/keyword-as-name';
    this.diagnostics.push({
      message: `\`${word}\` is a keyword here, so it is not read as a name. In quotes it is one: \`'${word}'\`.`,
      line: start.line,
      column: start.column,
      severity,
      source: 'mapper',
      code,
      found: word,
      hint: renderHint(code, { found: word }),
      range: { start, end: { line: start.line, column: start.column + word.length, offset: offset + word.length } },
    });
  }

  private sayIfUnended(node: AstNode, next: AstNode | undefined): void {
    const written = node.$cstNode;
    if (next?.$cstNode !== undefined && this.keywordOffsets.has(next.$cstNode.offset)) return;
    if (written === undefined || /(?:[;}]|\*\/)$/.test(this.source.slice(Math.max(written.offset, written.end - 2), written.end)) || endedByTheNext(node, next, this.source)) return;
    if (node.$type === 'Definition' && this.ownedCrossPair(node as Definition)?.head === node) return;
    const code = 'mapper/no-semicolon';
    const one = (n: AstNode): string => (n.$cstNode?.text ?? '').replace(/\s+/g, ' ');
    const text = one(node);
    const rest = next === undefined ? '' : one(next);
    const said = text.length > 80 ? `… ${text.slice(-78)}` : text;
    const number = /=\s*([-+]?\d[\d.]*(?:[eE][-+]?\d+)?)$/.exec(text)?.[1];
    const unit =
      number === undefined || next === undefined || !/^\w+;?$/.test(rest)
        ? ''
        : written.end === next.$cstNode?.offset
          ? ' A number is written in decimal digits, with nothing between them.'
          : ` A unit is written in brackets: \`${number} [${rest.replace(';', '')}]\`.`;
    this.diagnostics.push({
      message: `No \`;\` stands after \`${said}\`${next === undefined ? '' : `, so \`${rest.length > 40 ? `${rest.slice(0, 38)}…` : rest}\` is read as a declaration of its own`}.${unit}`,
      ...posOf(node),
      severity: 'warning',
      source: 'mapper',
      code,
      hint: renderHint(code, {}),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  private mapImport(node: Import, ownerId: ElementId | null): void {
    // The grammar allows a bare `import ;` (nameless) — treat it as a no-op
    // rather than crashing on `undefined.includes` (deep-session E2E finding).
    const name = node.importedName;
    if (!name) return;
    const wildcard = name.includes('*');
    const attrs: Record<string, AttrValue> = { importedName: name };
    if (node.visibility) attrs.visibility = node.visibility;
    if (node.isAll) attrs.importAll = true;
    // `expose vehicle::**;` (§7.26.2) is an import: the names it exposes are the view's too.
    // It takes the private members too (`Expose::isImportAll`).
    if (node.isExpose) Object.assign(attrs, { isExpose: true, importAll: true });
    if (node.filters && node.filters.length) {
      attrs.filters = node.filters.map((f) => exprText(f));
    }
    const el = this.create(wildcard ? 'NamespaceImport' : 'MembershipImport', {
      ownerId: ownerId ?? undefined,
      attrs,
    });
    if (node.isExpose) this.sayKept(node, 'expose', 'what a view exposes (SysML v2 §7.26); its names are found in the view, and no check reads what the view shows');
    else if (node.filters && node.filters.length) this.sayKept(node, 'import filter', 'the condition in brackets (SysML v2 §7.5.4) is not applied, so every member is imported, whether it meets it or not');
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /**
   * `@Type { … }` or `metadata Type about … { … }` metadata annotation (printed
   * back as `@Type …`) → a MetadataUsage carrying the type. A visibility word
   * and the name and short name of `metadata <sn> N : Type about …` (or `@N : Type`) are kept on the usage;
   * read like the unprefixed, unnamed twin.
   */
  private mapAnnotation(node: Annotation, ownerId: ElementId | null): void {
    const attrs: Record<string, AttrValue> = { annotation: true, type: node.type };
    const about = !!(node.about && node.about.length);
    if (about) attrs.about = [...node.about];
    if (node.visibility) attrs.visibility = node.visibility;
    const el = this.create('MetadataUsage', {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      declaredShortName: unquoteName(node.shortName),
      attrs,
    });
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
    // Every carrier below is read from the element it is WRITTEN IN; no reader
    // looks at `about`. Accepted silently, a carrier written beside its target
    // would be dropped or read on the wrong element, and a verdict would be
    // given over a half-read model (a `VerificationMethod` beside its case reads
    // as "no method declared" and the case is JUDGED). Refuse it instead: the
    // load degrades, so the checks abstain. A carrier is recognised by its type
    // (qualified or not) or, as verify.ts `methodOf` does for an alias, by a
    // `kind` cell naming a VerificationMethodKind literal.
    if (about && (this.isUnreadAboutCarrier(node.type) || this.holdsMethodKind(el.id))) {
      const code = 'mapper/carrier-about-unread';
      this.diagnostics.push({
        message: `'${node.type}' is read on the element it is written in; \`about\` is not read.`,
        ...posOf(node),
        severity: 'error',
        source: 'mapper',
        code,
        found: node.type,
        hint: renderHint(code, { found: node.type }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
    }
  }

  private isUnreadAboutCarrier(type: string): boolean {
    return UNREAD_ABOUT_CARRIERS.has(type) || UNREAD_ABOUT_SEGMENTS.has(type.split('::').pop() ?? type);
  }

  /** Does the usage own a `kind` cell whose value names a VerificationMethodKind literal? */
  private holdsMethodKind(id: ElementId): boolean {
    return this.model.children(id).some((cell) => {
      const redefines = cell.attrs.redefines;
      const isKind =
        cell.declaredName === 'kind' ||
        (Array.isArray(redefines) && redefines.some((r) => String(r).split('::').pop() === 'kind'));
      const raw = cell.attrs.value;
      return (
        isKind &&
        typeof raw === 'string' &&
        raw
          .replace(/^\s*\(|\)\s*$/g, '')
          .split(',')
          .some((t) => (VERIFICATION_METHOD_VALUES as readonly string[]).includes((t.split('::').pop() ?? t).trim()))
      );
    });
  }

  /** `alias N for Target` → a named Membership pointing at the target. */
  private mapAlias(node: Alias, ownerId: ElementId | null): void {
    const targetRef = node.target;
    const attrs: Record<string, AttrValue> = {};
    if (node.visibility) attrs.visibility = node.visibility;
    if (targetRef) attrs.aliasFor = targetRef;
    const el = this.create('Membership', {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      declaredShortName: unquoteName(node.shortName),
      target: [],
      attrs,
    });
    if (targetRef) {
      this.defer(el.id, 'aliasFor', targetRef, `Unresolved alias target '${targetRef}'`, 'ref/unresolved-alias-target', node);
    }
    // F-follow-up: `alias b for a { … }` body members were silently dropped.
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /** `dependency (id from)? clients… to suppliers…` → a Dependency relationship. */
  private mapDependency(node: Dependency, ownerId: ElementId | null): void {
    const attrs: Record<string, AttrValue> = {};
    // `#refinement dependency a to b;` (§7.27.4): its own keywords.
    if (node.prefixMeta.length > 0) attrs.metadata = node.prefixMeta.map((p) => p.type);
    if (node.client.length) attrs.sourceRef = node.client[0];
    if (node.supplier.length) attrs.targetRef = node.supplier[0];
    // The full lists are kept only when there is more than one endpoint (a
    // single one lives on sourceRef/targetRef) — the shape the serializer and
    // `upgradeDependency` both read.
    if (node.client.length > 1) attrs.clients = [...node.client];
    if (node.supplier.length > 1) attrs.suppliers = [...node.supplier];
    const el = this.create('Dependency', {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      declaredShortName: unquoteName(node.shortName),
      source: [],
      target: [],
      attrs,
    });
    // Its body holds annotations and nothing else (BNF RelationshipBody): anything else there is left unread, and said so.
    for (const m of node.body?.members ?? []) {
      if (ANNOTATING_NODES.has(m.$type) || (m.$type === 'Definition' && m.keyword === 'metadata' && !m.isDef)) this.mapMember(m, el.id);
    }
    // A multi-endpoint dependency keeps only its FIRST name in sourceRef /
    // targetRef, so the slot cannot say which of `a, missing` failed — tested
    // against the slot it named `a`, the one that resolved. Each name therefore
    // carries a predicate that re-asks the real question about ITSELF once the
    // fixpoint has run. The retraction entry stays slot-shaped (`retractOnRef`
    // false): the library binder empties the slot, it does not rewrite a name.
    const stillMissing = (ref: string) => () => this.resolveRef(ref, ownerId) === undefined;
    for (const c of node.client) {
      this.defer(el.id, 'sourceRef', c, `Unresolved dependency client '${c}'`, 'ref/unresolved-dependency-end', node, false, stillMissing(c));
    }
    for (const sup of node.supplier) {
      this.defer(el.id, 'targetRef', sup, `Unresolved dependency supplier '${sup}'`, 'ref/unresolved-dependency-end', node, false, stillMissing(sup));
    }
  }

  /** `bind a = b` / `binding a = b` → a BindingConnectorAsUsage endpoint pair. */
  private mapBind(node: Bind, ownerId: ElementId | null): void {
    const attrs: Record<string, AttrValue> = {};
    if (node.ofPayload) attrs.ofPayload = node.ofPayload;
    const el = this.makeEdge('BindingConnectorAsUsage', ownerId, node.source, node.target, node, attrs, node.name);
    for (const spec of node.specializations ?? []) this.applySpecialization(el, spec);
    this.refuseEndDetail(node, 'binding', [...(node.bindMult ?? []), ...(node.srcMult ?? []), ...(node.ofMult ?? []), ...(node.tgtMult ?? [])]
      .map((m): [string, boolean] => [`multiplicity \`${cstText(m)}\``, true]));
    // F-follow-up: `bind a = b { … }` body members were silently dropped.
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /**
   * Named KerML relationship statement (`subset X subsets Y;`, `typing t X : Y;`,
   * `disjoint A from B;`). Each becomes a specialization-family (or Disjoining)
   * relationship element, owned by the resolved source when possible.
   */
  private mapRelationshipStmt(node: RelationshipStmt, ownerId: ElementId | null): void {
    const srcRef = node.source;

    if (node.kind === 'disjoint') {
      const tgtRef = node.target;
      const dj = this.create('Disjoining', {
        ownerId: ownerId ?? undefined,
        source: [],
        target: [],
        attrs: {
          ...(srcRef ? { sourceRef: srcRef } : {}),
          ...(tgtRef ? { targetRef: tgtRef } : {}),
        },
      });
      if (srcRef) {
        this.defer(dj.id, 'sourceRef', srcRef, `Unresolved relationship source '${srcRef}'`, 'ref/unresolved-reference', node);
      }
      if (tgtRef) {
        this.defer(dj.id, 'targetRef', tgtRef, `Unresolved disjoint target '${tgtRef}'`, 'ref/unresolved-reference', node);
      }
      return;
    }

    for (const spec of node.specializations) {
      const op = normalizeSpecOp(spec.op);
      for (const tgtRef of spec.types) {
        // The relationship METACLASS depends on whether the source is a
        // definition (`subtype A specializes B;` on a definition must build a
        // Subclassification, exactly like the inline `part def A :> B;` form),
        // and the source name is not resolved yet — so this defaults to
        // Subsetting and `bindEndpointRefs` upgrades it once the source binds.
        const rel = this.create(relClassForOp(op, false), {
          ownerId: ownerId ?? undefined,
          source: [],
          target: [],
          attrs: {
            ...(srcRef ? { sourceRef: srcRef } : {}),
            targetRef: tgtRef,
          },
        });
        if (srcRef) {
          this.defer(rel.id, 'sourceRef', srcRef, `Unresolved relationship source '${srcRef}'`, 'ref/unresolved-reference', node);
        }
        this.defer(rel.id, 'targetRef', tgtRef, `Unresolved reference '${tgtRef}'`, 'ref/unresolved-specialization', spec);
      }
    }
  }

  /** `return (ref)? name (: T)? (= expr)?` → a result ReferenceUsage feature. */
  private mapReturnStmt(node: ReturnStmt, ownerId: ElementId | null): void {
    const el = this.create('ReferenceUsage', {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      attrs: { featureRole: 'return' },
    });
    for (const spec of node.specializations) this.applySpecialization(el, spec);
    const mults = readableMultiplicities(node.multiplicity);
    if (mults.length) this.model.setAttrs(el.id, { multiplicity: mults[mults.length - 1] });
    if (node.valueOp && node.value) {
      this.model.setAttrs(el.id, this.splitValueUnit(node.value));
      // `:=` provenance (F-follow-up): keep return/behavior statements from
      // drifting to `=` on re-emission.
      this.recordValueOperator(el, node.valueOp);
    }
    // `return r { attribute limit; }` (SysML v2 ReturnParameterMember takes a usage, and a usage has a body).
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /** `while/until c { … }`, `for x : T in coll { … }`, `loop { … }`. */
  private mapLoopStmt(node: LoopStmt, ownerId: ElementId | null): void {
    // `loop { … } until c;`, `while b { … } until c;` (SysML v2 §7.17.6 WhileLoopNode), with a name or without: the grammar
    // reads the trailing `until c;` as a statement of its own; it is the `until` of the loop just before it, kept on that loop.
    if (node.kind === 'until' && node.body === undefined && node.named === undefined && node.cond !== undefined) {
      const members = (node.$container as { members?: AstNode[] } | undefined)?.members ?? [];
      const before = members.slice(0, node.$containerIndex ?? 0).reverse().find((m) => m.$type !== 'TextualRep' && m.$type !== 'Comment');
      const prev = before === undefined ? undefined : this.model.get(this.memberElement.get(before) ?? '');
      if (prev?.eClass === 'WhileLoopActionUsage' && prev.attrs.loopKind !== 'until' && prev.attrs.until === undefined) {
        this.model.setAttrs(prev.id, { until: exprText(node.cond) });
        return;
      }
      this.refuseNotation(node, cstText(node), 'an `until` with no `loop` or `while` straight before it (§7.17.6)');
    }
    if (node.body === undefined && node.named === undefined) this.sayNoBody(node, node.kind);
    const eClass = LOOP_ECLASS[node.kind] ?? 'ActionUsage';
    const attrs: Record<string, AttrValue> = { loopKind: node.kind };
    if (node.cond) attrs.condition = exprText(node.cond);
    if (node.coll) attrs.collection = exprText(node.coll);
    const loopVar = unquoteName(node.var);
    if (loopVar) attrs.loopVar = loopVar;
    if (node.varType) attrs.loopVarType = node.varType;
    if (node.succession) attrs.succession = node.succession;
    const el = this.create(eClass, { ownerId: ownerId ?? undefined, attrs });
    if (node.named) this.mapNamedBody(node.named, el.id);
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /** A loop that ends in neither `;` nor a body: what follows it is read beside it, and may be meant as its body. */
  private sayNoBody(node: AstNode, kind: string): void {
    const text = (node.$cstNode?.text ?? ';').trimEnd();
    if (!text.endsWith(';') && kind !== 'until') this.refuseNotation(node, text, 'a loop with no body straight after it (§7.17.6). Write `{ … }` after it');
  }

  /** `loop action a { … }`, `if c action b { … }` (BNF ActionBodyParameter): the body is an action declared there, the one member. */
  private mapNamedBody(node: Definition, ownerId: ElementId): void {
    this.mapMember(node, ownerId);
    const id = this.memberElement.get(node);
    if (id !== undefined) this.model.setAttrs(id, { asBody: true });
  }

  /** Report a notation that is not SysML v2, or that nothing here reads, by its name and its clause (`mapper/notation-not-read`). */
  private refuseNotation(node: AstNode, found: string, why: string): void {
    const code = 'mapper/notation-not-read';
    const text = found.replace(/\s+/g, ' ').trim().slice(0, 80);
    this.diagnostics.push({
      message: `\`${text}\` is not read: ${why}.`,
      ...posOf(node),
      severity: 'error',
      source: 'mapper',
      code,
      found: text,
      hint: renderHint(code, { found: text }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /** `if c { … } (else { … })?` → an IfActionUsage with a guard condition. */
  private mapIfStmt(node: IfStmt, ownerId: ElementId | null): void {
    if (this.namedStatements.has(node)) return;
    if (node.thenTarget !== undefined) {
      // `entry; if c then off;` (SysML v2 §7.18.2): a GUARDED succession from the entry action. It is kept with its
      // guard, which the start reading and the walk both refuse (a conditional start is not a start they take).
      const entry = this.pendingEntry.get(ownerId);
      if (entry !== undefined) {
        const edge = this.create('Succession', {
          ownerId: ownerId ?? undefined,
          source: [entry],
          target: [],
          attrs: { targetRef: node.thenTarget, entryTransition: true, guard: exprText(node.cond) },
        });
        this.deferEnds(edge.id, undefined, node.thenTarget, node, 'ref/unresolved-reference', (r) => `Unresolved reference '${r}'`);
        return;
      }
      const ifSrc = this.isStateOwner(ownerId) ? this.targetTransitionSource(node) : undefined;
      if (ifSrc !== undefined) {
        this.createTargetTransition(node, ownerId, ifSrc, node.thenTarget, { guard: exprText(node.cond) });
        return;
      }
      // `decide; if c then x;` (§7.17.5): a conditional succession from the nearest action before it.
      if (this.isActionOwner(ownerId) && node.succession === undefined && this.edgeFromNearest('TransitionUsage', ownerId, node.thenTarget, node, { guard: exprText(node.cond) }) !== undefined) return;
      this.refuseStateForm(
        node,
        this.isStateOwner(ownerId)
          ? `the target-transition shorthand \`if ${exprText(node.cond)} then ${node.thenTarget}\` with no state before it to leave`
          : `\`if ${exprText(node.cond)} then ${node.thenTarget}\` outside a state body`,
      );
      if (this.isStateOwner(ownerId)) {
        this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
        this.refusedTargetThen.add(ownerId);
      }
      return;
    }
    const el = this.create('IfActionUsage', { ownerId: ownerId ?? undefined, attrs: { ...this.ifAttrs(node), ...(node.succession ? { succession: node.succession } : {}) } });
    this.mapIfBodies(node, el);
  }

  /** What an `if` action keeps of its condition and of a way on that is a name. */
  private ifAttrs(node: IfStmt): Record<string, AttrValue> {
    return {
      condition: exprText(node.cond),
      ...(node.target ? { thenTarget: node.target } : {}),
      ...(node.elseTarget ? { elseTarget: node.elseTarget } : {}),
      ...(node.elseBody || node.elseNamed || node.elseIf ? { hasElse: true } : {}),
    };
  }

  /** The members of the branches of the `if` action `el`. */
  private mapIfBodies(node: IfStmt, el: ElementRecord): void {
    if (node.thenNamed) this.mapNamedBody(node.thenNamed, el.id);
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
    // The else-branch members are tagged, so that the then/else split survives: Save writes them back in their
    // branch, and the interpreter runs the branch the condition picks.
    if (node.elseBody || node.elseNamed) {
      const before = new Set(this.model.children(el.id).map((c) => c.id));
      if (node.elseNamed) this.mapNamedBody(node.elseNamed, el.id);
      for (const m of node.elseBody?.members ?? []) this.mapMember(m, el.id);
      for (const c of this.model.children(el.id)) if (!before.has(c.id)) this.model.setAttrs(c.id, { ifBranch: 'else' });
    }
    if (node.elseIf) {
      // `else if d { … }` is an `else` branch that holds one `if` (§7.17.7).
      const before = new Set(this.model.children(el.id).map((c) => c.id));
      this.mapIfStmt(node.elseIf, el.id);
      for (const c of this.model.children(el.id)) if (!before.has(c.id)) this.model.setAttrs(c.id, { ifBranch: 'else' });
    }
  }

  /** accept / send / assign / perform / exhibit / include / terminate action. */
  /** Statements read as part of the `action NAME` written before them ({@link namedStatement}). */
  private readonly namedStatements = new Set<AstNode>();

  /**
   * `action acc accept k : Go via p;`, `action s1 assign n := 1;`, `action snd send Sig to c;` (SysML v2 §7.17.8,
   * §7.17.9: "an assignment part between the usual action declaration part and the action body"): ONE action usage with
   * the declared name. The grammar reads the declaration and the statement as two members; a declaration that ends in
   * neither `;` nor a body, followed by such a statement, is the first half of it. So is `action n : T if c { … } else { … }`
   * (§7.17.11: "a typical action declaration, but without the usual action body"), with all a declaration may have.
   */
  private namedStatement(node: Definition): BehaviorStmt | IfStmt | undefined {
    if (node.keyword !== 'action' || node.isDef || node.body !== undefined) return undefined;
    if ((node.$cstNode?.text ?? ';').trimEnd().endsWith(';')) return undefined;
    const members = ((node.$container as { members?: AstNode[] } | undefined)?.members ?? []) as AstNode[];
    const next = members[members.indexOf(node) + 1] as BehaviorStmt | IfStmt | undefined;
    if (next?.$type === 'IfStmt') {
      return node.ctrl === undefined && next.succession === undefined && next.thenTarget === undefined && next.target === undefined ? next : undefined;
    }
    if (next === undefined || next.$type !== 'BehaviorStmt' || next.succession !== undefined || next.visibility !== undefined) return undefined;
    return next.kind === 'accept' || next.kind === 'assign' || next.kind === 'send' ? next : undefined;
  }

  private mapBehaviorStmt(node: BehaviorStmt, ownerId: ElementId | null, declared?: Definition): void {
    if (declared === undefined && this.namedStatements.has(node)) return;
    if (node.kind === 'accept' && (node.delay || node.isChange || node.isInstant || node.guard || node.effect || node.effectBody || node.assignTarget || node.isSend) && !(declared === undefined && node.succession === undefined && this.isStateOwner(ownerId))) {
      // `action def A { accept at 10[s]; }`: an `at`/`when` accepter outside a state body names the same trigger
      // kind this tool does not read, so it earns the same code at every accepter position (Decision 4). A `do send`
      // effect is refused on its own too, as the long form refuses its accepter and its send-effect clause: both codes.
      const kind = this.plainTriggerKind(node);
      const waits = kind !== undefined ? `${kind} ${exprText(node.change!)}` : (node.name === 'after' || node.delayWord === 'after') && node.delay !== undefined ? `after ${exprText(node.delay)}` : undefined;
      const signal = node.delayWord === 'after' ? unquoteName(node.name) : undefined;
      if (waits !== undefined && !node.guard && !node.effect && !node.assignTarget && !node.isSend && node.via === undefined) {
        // An accept action that waits for a time or for a change (§7.17.8): a step like any other, which a run says it cannot take.
        // `action w accept after 5[s];`: the name, the order and the visibility stand in the declaration before it.
        const succession = declared?.succession ?? node.succession;
        const el = this.create('AcceptActionUsage', {
          ownerId: ownerId ?? undefined,
          ...(declared !== undefined ? { declaredName: unquoteName(declared.name), declaredShortName: unquoteName(declared.shortName) } : {}),
          attrs: {
            actionKind: 'accept', waitsFor: waits,
            ...(declared !== undefined ? { statementNamed: true } : {}),
            ...(declared?.visibility ? { visibility: declared.visibility } : {}),
            ...(signal !== undefined ? { payloadName: signal } : {}),
            ...(succession ? { succession } : {}),
          },
        });
        if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
        return;
      }
      if (kind !== undefined) this.refuseTriggerKind(node, kind);
      if (kind === undefined || node.isSend) {
        this.refuseStateForm(node, `\`accept ${node.name ?? ''}\` with a delay, a guard or an effect outside a state body`);
      }
      return;
    }
    if (node.kind === 'accept' && declared === undefined && node.succession === undefined && this.isStateOwner(ownerId)) {
      // `state off; accept TurnOn via commPort then on;` (OnOff5/6, SysML v2 §7.18.3): the TARGET TRANSITION, a
      // transition out of the state written just before (and, chained, out of the same state again). It is read as
      // the long form `transition first off accept TurnOn via commPort then on;`. With no state before it, no `then X;`
      // after it, or any part that would be dropped (a typing, a multiplicity, a value, a body, `to`), it is refused
      // whole, and the `then X;` that completes it with it: read as an accept ACTION beside the states it would be a
      // different statement.
      const what = `the target-transition shorthand \`accept ${node.name ?? ''}…\``;
      const src = this.targetTransitionSource(node);
      const then = this.followingThen(node);
      // `accept s : T then on;` (§7.17.8): one plain typing `: T` is the payload type, read as the trigger T with payload name s.
      const sp = node.specializations[0];
      const payloadType = node.specializations.length === 1 && sp.op === ':' && sp.types.length === 1 && !sp.conjugated ? sp.types[0] : undefined;
      // `accept E [g] then on;` is NOT read: in SysML v2 a guard is written `if g` (§7.18.3) and `[g]` after the payload name is its
      // MULTIPLICITY (§7.17.8), so a bracket here is refused rather than read as a guard (the long form's UML-style `[g]` guard is a
      // departure filed in TODO.md, not a reading to extend).
      const bracketGuard: string | undefined = undefined;
      const extras = (node.specializations.length > 0 && payloadType === undefined) || (node.multiplicity.length > 0 && bracketGuard === undefined) || node.valueOp !== undefined ||
        node.body !== undefined || node.target !== undefined || node.shortName !== undefined || node.chain.length > 0 || node.isAbstract;
      const timed = node.name === 'after' && node.delay !== undefined && !node.via;
      // `state off; accept at 10[s] then on;` / `accept when flag then on;`: the accepter's trigger kind is not read,
      // so the shorthand transition is refused whole and the `then on;` that completes it is refused with it.
      const kind = this.plainTriggerKind(node);
      if (kind !== undefined) {
        // `state a; accept when n > 5 then b;`: the change trigger, or `accept at t`, read as the long form reads it.
        const why = this.kindTriggerRefusal(kind, node) ?? (src === undefined ? 'with no state before it to leave' : then === undefined ? 'with no `then` target' : undefined);
        if (why !== undefined) {
          this.refuseStateForm(node, `\`accept ${kind} …\` ${why}`);
          this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
          this.refusedTargetThen.add(ownerId);
          return;
        }
      }
      if (src === undefined || then === undefined || extras || (node.name === undefined && kind === undefined) || (node.delay !== undefined && !timed)) {
        const why = src === undefined ? 'with no state before it to leave' : then === undefined ? 'with no `then` target' : 'with a part this tool does not read';
        this.refuseStateForm(node, `${what} ${why}`);
        this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
        this.refusedTargetThen.add(ownerId);
        return;
      }
      const attrs: Record<string, AttrValue> = {};
      if (kind !== undefined) Object.assign(attrs, kindTriggerAttrs(kind, node.change!));
      else if (timed) attrs.timeTrigger = exprText(node.delay!);
      else if (payloadType !== undefined) { attrs.trigger = payloadType; attrs.payloadName = unquoteName(node.name) ?? node.name!; }
      else attrs.trigger = node.name!; // as written, quotes and all, as the long form keeps it: one event has one spelling
      if (node.guard) attrs.guard = exprText(node.guard);
      else if (bracketGuard !== undefined) attrs.guard = bracketGuard;
      const eff = node.effectBody ? undefined : effectTextOf(node);
      if (eff) attrs.effect = eff;
      if (node.effectType && !node.effectBody) attrs.effectType = node.effectType;
        // `do X` (no `action` keyword) is a REFERENCE to the action X (SysML v2 §7.18.2/§7.18.3, like `entry X;`); `do action X`
        // DECLARES a new effect action named X (OnOff4: `do action powerUp : PowerUp;`) and refers to nothing.
        if (eff && node.effect && !node.isEffectAction && !node.assignTarget) attrs.effectRef = true;
      if (node.via && !timed) attrs.via = node.via;
      this.consumedThen.add(then);
      this.createTargetTransition(node, ownerId, src, then.target!, attrs, node.isSend ? node : undefined, node);
      return;
    }
    // `send new Req(…) via p;` (§7.17.7): the payload is a new value of the type named. The element is the one `send Req`
    // makes, so every reading of what is sent finds the type where it looks; how it was written is kept beside it.
    const made = node.kind === 'send' && node.sendPayload?.$type === 'ConstructorExpr' ? node.sendPayload : undefined;
    // `assign counter.count := 0;` (§7.17.9) and `terminate a.b;` (§7.17.10): the same, the path kept as the name.
    const sentPath = (node.kind === 'send' || node.kind === 'assign' || node.kind === 'terminate') && node.name !== undefined && node.chain.length > 0
      ? writtenPath(node) : undefined;
    // `exhibit A::B :> C;` (SysML v2 §7.18.4): an exhibit state usage with no name; the qualified name after `exhibit` is its
    // exhibited state, read as the reference subsetting `::> A::B` (as `exhibit state x references A::B;`), then the written ones.
    const exhibitedChain = node.kind === 'exhibit' && node.chain && node.chain.length > 0 ? writtenPath(node) : undefined;
    // `perform x;` / `perform a.b;` (SysML v2 §7.17.6): no `action` keyword and no short name, so the written name is the
    // PERFORMED action, related to the usage by a reference subsetting (§7.17.6: "the performed action is related to the perform
    // action usage by a reference subsetting"); the usage itself carries no name, as `exhibit A::B;` above.
    // `include a.uc1;` (§7.25) names the use case it includes the same way, where the name is a path.
    const performedRef = (node.kind === 'perform' && !node.isAction || node.kind === 'include' && node.chain.length > 0) && node.shortName === undefined && node.name !== undefined
      ? writtenPath(node) : undefined;
    const eClass = BEHAVIOR_ECLASS[node.kind] ?? 'ActionUsage';
    const attrs: Record<string, AttrValue> = { actionKind: node.kind };
    if (made !== undefined) attrs.payloadNew = made.args.length > 0 ? made.args.map((a) => cstText(a)).join(', ') : true;
    if (node.sendPayload?.$type === 'StringLiteral') attrs.payloadText = exprText(node.sendPayload);
    if (node.isAbstract) attrs.isAbstract = true;
    // `action stop terminate;` declares `stop`; `terminate stop;` names what ends (§7.17.10).
    if (node.kind === 'terminate' && node.name !== undefined && /^(?:(?:first|then)\s+)?action\b/.test(node.$cstNode?.text ?? '')) attrs.statementNamed = true;
    // `exhibit s;` and `include u;` refer to a state or a use case, `exhibit state s;` and `include use case u;` declare one
    // (BNF ExhibitStateUsage, IncludeUseCaseUsage): the one with no keyword is written back with none.
    if (node.name !== undefined && node.chain.length === 0 && (node.kind === 'exhibit' ? !node.exhibitState : node.kind === 'include' && !node.isUseCase)) attrs.byName = true;
    if (node.isVariation) attrs.isVariation = true;
    if (node.isVariant) attrs.isVariant = true;
    if (node.modifiers.length > 0) attrs.modifiers = [...node.modifiers];
    if (node.kind === 'assign' && sentPath !== undefined) attrs.assignsPath = true;
    if (node.via) attrs.via = node.via;
    if (node.target) attrs.actionTarget = node.target;
    if (node.succession) attrs.succession = node.succession;
    // `exhibit state es parallel { … }` (SysML v2 §8.2.2.18.2: an exhibit state usage ends in `StateUsageBody`). The
    // grammar admits the keyword on `exhibit` alone, and `exhibit state <M> parallel { … }` the way `state` does.
    const shortParallel = node.kind === 'exhibit' && node.exhibitState && readsShortNameParallel(node);
    if (node.isParallel || shortParallel) attrs.isParallel = true;
    if (declared !== undefined) {
      attrs.statementNamed = true;
      if (declared.succession) attrs.succession = declared.succession;
      if (declared.visibility) attrs.visibility = declared.visibility;
      const subject = made !== undefined ? made.type : sentPath ?? unquoteName(node.name);
      if (subject !== undefined) attrs[node.kind === 'assign' ? 'referent' : 'payload'] = subject;
    }
    const el = this.create(eClass, declared !== undefined ? {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(declared.name),
      declaredShortName: unquoteName(declared.shortName),
      attrs,
    } : {
      ownerId: ownerId ?? undefined,
      declaredName: shortParallel || exhibitedChain !== undefined || performedRef !== undefined ? undefined : made !== undefined ? made.type : sentPath ?? unquoteName(node.name),
      declaredShortName: unquoteName(node.shortName),
      attrs,
    });
    if (exhibitedChain !== undefined) this.deferredSpecs.push({ elementId: el.id, op: '::>', ref: exhibitedChain, node });
    if (performedRef !== undefined) {
      this.deferredSpecs.push({ elementId: el.id, op: '::>', ref: performedRef, node });
      this.performByName.set(el.id, unquoteName(node.name) ?? node.name!);
    }
    for (const spec of [...(declared?.specializations ?? []), ...node.specializations]) this.applySpecialization(el, spec);
    const mults = readableMultiplicities(node.multiplicity);
    if (mults.length) this.model.setAttrs(el.id, { multiplicity: mults[mults.length - 1] });
    if (node.valueOp && node.value) {
      this.model.setAttrs(el.id, this.splitValueUnit(node.value));
      this.recordValueOperator(el, node.valueOp);
    }
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /** The owned end features of a list-form connection of three or more ends (see the call sites). */
  private createNaryEnds(
    el: ElementRecord,
    ends: { ref: string; name?: string; mult: Multiplicity[] }[],
    node: AstNode,
  ): void {
    this.model.setAttrs(el.id, { naryList: true });
    for (const e of ends) {
      const mults = readableMultiplicities(e.mult);
      const endEl = this.create('ReferenceUsage', {
        ownerId: el.id,
        ...(e.name ? { declaredName: e.name } : {}),
        attrs: { isEnd: true, ...(mults.length ? { endCrossMult: mults[mults.length - 1]! } : {}) },
      });
      this.deferredSpecs.push({ elementId: endEl.id, op: '::>', ref: e.ref, node });
    }
  }

  private mapConnect(node: Connect, ownerId: ElementId | null): void {
    const srcRef = node.source;
    const tgtRef = node.target;
    if (node.moreEnds.length > 0 && srcRef && tgtRef) {
      const el = this.create('ConnectionUsage', { ownerId: ownerId ?? undefined, source: [], target: [], attrs: {} });
      this.createNaryEnds(el, [srcRef, tgtRef, ...node.moreEnds].map((ref) => ({ ref, mult: [] })), node);
      return;
    }
    const el = this.create('ConnectionUsage', {
      ownerId: ownerId ?? undefined,
      source: [],
      target: [],
      attrs: {
        ...(srcRef ? { sourceRef: srcRef } : {}),
        ...(tgtRef ? { targetRef: tgtRef } : {}),
      },
    });
    this.deferEnds(el.id, srcRef, tgtRef, node, 'ref/unresolved-connection-end', (r) => `Unresolved connection end '${r}'`);
  }

  /** The ends written with `::`, looked at once every name is bound ({@link sayUsagePaths}). */
  private readonly qualifiedEnds: { elementId: ElementId; ref: string; side: 'source' | 'target'; node: AstNode }[] = [];

  /**
   * `allocate fn::supply to s::t;`: `::` names a feature AS A MEMBER of `fn`, `fn.supply` names it as fn's own value
   * (§7.6.6). The two bind the same feature here; a connector relates values, so SysML writes the chain.
   */
  private sayUsagePaths(): void {
    for (const { elementId, ref, side, node } of this.qualifiedEnds) {
      const el = this.model.get(elementId);
      if (!el || !['Allocation', 'ConnectionUsage', 'InterfaceUsage', 'BindingConnectorAsUsage', 'Flow'].includes(el.eClass)) continue;
      // Up to the last `::`, one in a quoted name (`s::'a::b'`) not counted.
      const parts: string[] = ref.trim().match(PATH_PARTS) ?? [];
      const cut = parts.slice(0, Math.max(parts.lastIndexOf('::'), 0)).join('');
      const owner = cut === '' ? undefined : this.resolveRef(cut, el.ownerId, el.id);
      if (!owner || !isUsage(owner.eClass)) continue;
      let inside = false;
      for (let cur: ElementId | null = el.ownerId; cur !== null; cur = this.model.get(cur)?.ownerId ?? null) if (cur === owner.id) inside = true;
      if (inside) continue;
      // The path says which usage's feature it is, as `n1.l` does, and Save writes it: `Net::l` is every Net's.
      const dotted = this.valuePath(ref, el);
      const end = el[side]?.[0] === undefined ? undefined : this.model.get(el[side]![0]!);
      // A path the owners spell is written from them, and names one feature either way.
      if (el.eClass === 'Allocation' && end !== undefined && chainBeyondOwnership(this.model, end, dotted, el.ownerId) && resolveFullName(this.model, dotted, el.ownerId, { exclude: el.id })?.id === end.id) {
        this.model.setAttrs(el.id, { [`${side}Chain`]: dotted, ...(dotted === ref.trim() ? {} : { [`${side}Spelled`]: ref }) });
      }
      if (dotted === ref.trim()) continue;
      this.sayNotation(node, 'mapper/usage-path-spelling', '::',
        `\`${ref}\` names a feature through the usage \`${cut}\` with \`::\`; it is read as \`${dotted}\`, the feature chain SysML v2 §7.6.6 writes there, and another tool may refuse it.`);
    }
  }

  /**
   * `ref` with a `.` before each feature of the usage before it: `P::s1::n::l` is `P::s1.n.l`. A definition, a package, an
   * alias or an imported name in a usage is no value of it and keeps `::` (`sys::Inner::c.l`).
   */
  private valuePath(ref: string, el: ElementRecord): string {
    const parts = ref.trim().match(PATH_PARTS) ?? [];
    let out = '';
    let before: ElementRecord | undefined;
    for (let i = 0; i < parts.length; i += 2) {
      const [sep, name] = [parts[i - 1] ?? '', parts[i]!];
      const here = this.resolveRef(`${out}${sep}${name}`, el.ownerId, el.id);
      const dot = sep === '::' && before !== undefined && isUsage(before.eClass) && here !== undefined && this.isFeatureNamed(before, here, refSegments(name)[0] ?? name);
      out += `${dot ? '.' : sep}${name}`;
      before = here;
    }
    return out;
  }

  /** Does `ref` go on with `::` after a usage (`a::c`, `W::n::c`), or name what the type it is read in has redefined away? */
  private needsSpelling(ref: string, el: ElementRecord, found?: ElementRecord): boolean {
    const parts: string[] = ref.trim().match(PATH_PARTS) ?? [];
    const first = parts.length === 1 ? found : this.resolveRef(parts[0] ?? '', el.ownerId, el.id);
    if (first !== undefined && goneAround(this.model, el.ownerId, first) !== undefined) return true;
    for (let i = 1, before = ''; i < parts.length; i += 2) {
      before += `${parts[i - 2] ?? ''}${parts[i - 1]!}`;
      if (parts[i] !== '::') continue;
      const at = this.resolveRef(before, el.ownerId, el.id);
      if (isUsage(at?.eClass ?? '')) return true;
      const next = i + 1 === parts.length - 1 ? found : this.resolveRef(`${before}::${parts[i + 1]!}`, el.ownerId, el.id);
      if (at !== undefined && next !== undefined && isRedefinedAway(this.model, at, next)) return true;
    }
    return false;
  }

  /** Has the usage `of` the feature `f`, its own or inherited, under this name and not by an alias or an import? */
  private isFeatureNamed(of: ElementRecord, f: ElementRecord, name: string): boolean {
    if (!isUsage(f.eClass) && !CHAIN_CONNECTOR_CLASSES.has(f.eClass)) return false;
    const holders = new Set([of, ...redefinedClosure(this.model, of), ...generalizationsOf(this.model, of.id)].map((g) => g.id));
    return holders.has(f.ownerId ?? '') && (effectiveNameOf(this.model, f) === name || f.declaredShortName === name);
  }

  /**
   * Queue the "unresolved endpoint" warnings for a two-ended statement. They
   * fire only if the deferred pass leaves the ref in place.
   */
  private deferEnds(
    elementId: ElementId,
    srcRef: string | undefined,
    tgtRef: string | undefined,
    node: AstNode,
    code: string,
    message: (ref: string) => string,
    srcMessage?: (ref: string) => string,
  ): void {
    for (const [side, ref] of [['source', srcRef], ['target', tgtRef]] as const) if (ref?.includes('::')) this.qualifiedEnds.push({ elementId, ref, side, node });
    if (srcRef) this.defer(elementId, 'sourceRef', srcRef, (srcMessage ?? message)(srcRef), code, node);
    if (tgtRef) this.defer(elementId, 'targetRef', tgtRef, message(tgtRef), code, node);
  }

  /** The requirements declared by a `satisfy requirement r …` with no type ({@link sayPlainSatisfied}). */
  private readonly plainSatisfied: { node: Satisfy; id: ElementId }[] = [];

  /** Is a requirement of this name declared beside the statement, or by an earlier `satisfy requirement` there? */
  private requirementBeside(node: Satisfy, name: string): boolean {
    const members = ((node.$container as { members?: AstNode[] } | undefined)?.members ?? []) as AstNode[];
    const at = members.indexOf(node);
    return members.some((m, i) => {
      if (m.$type === 'Definition') return unquoteName((m as Definition).name) === name && (m as Definition).keyword === 'requirement';
      return i < at && m.$type === 'Satisfy' && unquoteName((m as Satisfy).declName ?? ((m as Satisfy).isDeclared ? (m as Satisfy).requirement : undefined)) === name;
    });
  }

  private saySatisfyDeclares(node: Satisfy, how: string): void {
    const code = 'mapper/satisfy-declares';
    const found = node.requirement ?? '';
    this.diagnostics.push({
      message: `\`satisfy requirement ${found}\` declares a requirement (SysML v2 §7.21.4) and refers to none; ${how}.`,
      ...posOf(node),
      severity: 'warning',
      source: 'mapper',
      code,
      found,
      hint: renderHint(code, { found }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  /** Say where a requirement so declared was most likely meant as a reference: it states nothing, or hides one of its name. */
  private sayPlainSatisfied(): void {
    for (const { node, id } of this.plainSatisfied) {
      const el = this.model.get(id);
      if (el === undefined) continue;
      const outer = el.ownerId === null ? undefined : resolveFullName(this.model, node.requirement!, this.model.get(el.ownerId)?.ownerId ?? null, { exclude: id, accept: (r) => r.eClass === 'RequirementUsage' || r.eClass === 'RequirementDefinition' });
      if (outer !== undefined) this.saySatisfyDeclares(node, 'the one of that name outside is another requirement, which this does not satisfy');
      else if ((node.body?.members.length ?? 0) === 0) this.saySatisfyDeclares(node, 'the one it declares states nothing to satisfy');
    }
  }

  private mapSatisfy(node: Satisfy, ownerId: ElementId | null): void {
    if (node.negated) {
      void node.isDeclared; // `requirement` stands in the text kept below
      // `not satisfy r by p;` is `assert not satisfy r by p;` with the word left out (§7.21.4), and held back the same way.
      const code = 'mapper/negated-assert-unread';
      const written = `${node.isAsserted ? 'assert ' : ''}not satisfy ${node.requirement ?? ''}${node.satisfier ? ` by ${node.satisfier}` : ''}`;
      this.diagnostics.push({
        message: `\`${written}\` is not read: a negated satisfaction is neither checked nor asserted, so no surface judges ${node.requirement ?? 'it'} for ${node.satisfier ?? 'its owner'}; state what must fail as \`assert not constraint { … }\` over ${node.satisfier ?? 'its owner'}'s values.`,
        ...posOf(node),
        severity: 'warning',
        source: 'mapper',
        code,
        found: written,
        hint: renderHint(code, { found: written }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
      this.create('ConstraintUsage', { ownerId: ownerId ?? undefined, attrs: { requirementRole: 'assert', ...(node.visibility ? { visibility: node.visibility } : {}), negated: true, unparsedText: node.$cstNode?.text ?? written } });
      return;
    }
    let reqRef = node.requirement;
    // `satisfy requirement r { … }` with no type declares r all the same (§7.21.4). A path is no name of a declaration, and a
    // second r beside a first cannot be declared: both are read as the reference they spell, and said.
    const declares = node.isDeclared && reqRef !== undefined && refSegments(reqRef).length === 1;
    const beside = declares && this.requirementBeside(node, unquoteName(reqRef)!);
    if (node.isDeclared && (!declares || beside)) this.saySatisfyDeclares(node, `it is read as \`satisfy ${reqRef};\`, a reference to the requirement ${beside ? 'declared beside it' : 'at that path'}`);
    const declaresPlain = declares && !beside;
    if (node.specializations.length > 0 || declaresPlain) {
      // `satisfy requirement r : R by p;` (§7.21.4) declares r where it is satisfied: a requirement usage, and its satisfaction.
      const name = unquoteName(node.declName ?? (declaresPlain ? reqRef : undefined)) ?? `satisfied${this.model.all().filter((e) => e.eClass === 'Satisfy').length + 1}`;
      const req = this.create('RequirementUsage', { ownerId: ownerId ?? undefined, declaredName: name });
      for (const spec of node.specializations) this.applySpecialization(req, spec);
      if (node.body) for (const m of node.body.members) this.mapMember(m, req.id);
      if (declaresPlain) this.plainSatisfied.push({ node, id: req.id });
      else reqRef = node.declName ?? name;
    }
    const heldBody = node.specializations.length === 0 && !declaresPlain ? node.body : undefined;
    const satRef = node.satisfier;
    const el = this.create('Satisfy', {
      ownerId: ownerId ?? undefined,
      source: [],
      target: [],
      attrs: {
        // `assert satisfy r by p;` (§7.21.4) is `satisfy r by p;` with the word it leaves out.
        ...(node.isAsserted ? { asserted: true } : {}),
        ...((node.prefixMeta ?? []).length > 0 ? { metadata: node.prefixMeta.map((p) => p.type) } : {}),
        ...(node.visibility ? { visibility: node.visibility } : {}),
        ...(reqRef ? { targetRef: reqRef } : {}),
        ...(satRef ? { sourceRef: satRef } : {}),
      },
    });
    this.deferEnds(
      el.id,
      satRef,
      reqRef,
      node,
      'ref/unresolved-requirement',
      (r) => `Unresolved requirement '${r}'`,
      (r) => `Unresolved satisfier '${r}'`,
    );
    // `satisfy r by p { … }`: the body is the satisfaction's (§7.21.4).
    if (heldBody) for (const m of heldBody.members) this.mapMember(m, el.id);
  }

  /**
   * `verify R by X;` / `refine R by X;` / `trace R to X;` / `derive R from X;`
   * — requirement cross-relationships mirroring {@link mapSatisfy}: the
   * REFERENCED ELEMENT is the `source` endpoint and the REQUIREMENT is the
   * `target` endpoint (uniform with Satisfy: satisfier=source,
   * requirement=target — see factory.satisfy / analytics.requirementSatisfaction).
   * Unresolved (e.g. forward) names fall back to the textual
   * `targetRef`/`sourceRef` attrs and are re-resolved by
   * {@link resolveDeferredRefs}, exactly like Satisfy.
   */
  private mapRequirementRelation(
    eClass: 'Verify' | 'Refine' | 'Trace' | 'Derive',
    reqRef: string | undefined,
    elemRef: string | undefined,
    node: AstNode,
    ownerId: ElementId | null,
    visibility?: string,
  ): ElementRecord {
    const el = this.create(eClass, {
      ownerId: ownerId ?? undefined,
      source: [],
      target: [],
      attrs: {
        ...(visibility ? { visibility } : {}),
        ...(reqRef ? { targetRef: reqRef } : {}),
        ...(elemRef ? { sourceRef: elemRef } : {}),
      },
    });
    this.deferEnds(
      el.id,
      elemRef,
      reqRef,
      node,
      'ref/unresolved-requirement',
      (r) => `Unresolved requirement '${r}'`,
      (r) => `Unresolved ${eClass.toLowerCase()} element '${r}'`,
    );
    return el;
  }

  private mapAllocate(node: Allocate, ownerId: ElementId | null): void {
    if (node.source === undefined || node.moreEnds.length > 0) {
      this.keepAllocation(node, ownerId);
      return;
    }
    const definedBy = node.specializations.filter((sp) => sp.op === ':').flatMap((sp) => sp.types);
    const beside = [...readableMultiplicities(node.multiplicity).map((m) => `[${m}]`), ...node.specializations.filter((sp) => sp.op !== ':').map((sp) => `${sp.op} ${sp.types.join(', ')}`)];
    const srcRef = node.source;
    const tgtRef = node.target;
    // An unresolved end is KEPT as its textual ref. The legacy parser stored
    // nothing, so `allocate a to Missing;` lost the name outright and re-emitted
    // a half statement; the serializer's endpoint fallback reads it now.
    const el = this.create('Allocation', {
      ownerId: ownerId ?? undefined,
      ...(node.name === undefined ? {} : { declaredName: unquoteName(node.name) }),
      source: [],
      target: [],
      attrs: {
        ...(srcRef ? { sourceRef: srcRef } : {}),
        ...(tgtRef ? { targetRef: tgtRef } : {}),
        // `allocation a : D allocate logical ::> x to physical ::> y;` (§7.15): a relationship here and no feature, so its
        // typing and the definition's ends it redefines are kept as the names written, as a flow's are.
        ...(definedBy.length > 0 ? { definedBy: definedBy.join(', ') } : {}),
        // What else its declaration says (`[0..1]`, `:>> f2l`) is kept as written, for the same reason.
        ...(beside.length > 0 ? { declaredBeside: beside.join(' ') } : {}),
        ...(node.srcEnd ? { sourceEndName: node.srcEnd } : {}),
        ...(node.tgtEnd ? { targetEndName: node.tgtEnd } : {}),
      },
    });
    if (node.srcEnd || node.tgtEnd) this.connectEndTexts.set(el.id, { source: srcRef, target: tgtRef });
    this.deferEnds(
      el.id,
      srcRef,
      tgtRef,
      node,
      'ref/unresolved-allocation-end',
      (r) => `Unresolved allocation target '${r}'`,
      (r) => `Unresolved allocation source '${r}'`,
    );
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /** Resolve a source/target pair and build an endpoint-bearing edge element. */
  private makeEdge(
    eClass: string,
    ownerId: ElementId | null,
    aRef: string | undefined,
    bRef: string | undefined,
    node: AstNode,
    attrs: Record<string, AttrValue> = {},
    name?: string,
  ): ElementRecord {
    const el = this.create(eClass, {
      ownerId: ownerId ?? undefined,
      ...(name === undefined ? {} : { declaredName: unquoteName(name) }),
      source: [],
      target: [],
      attrs: {
        ...attrs,
        ...(aRef ? { sourceRef: aRef } : {}),
        ...(bRef ? { targetRef: bRef } : {}),
      },
    });
    this.deferEnds(el.id, aRef, bRef, node, 'ref/unresolved-reference', (r) => `Unresolved reference '${r}'`);
    return el;
  }

  /** The notations of this tool's own already reported, each once a file. */
  private readonly saidNotations = new Set<string>();

  /** An info that `written` is read, and is not SysML v2 notation, which writes `standard`. Once a file for each code and form. */
  private sayNotation(node: AstNode, code: string, form: string, message: string): void {
    if (this.saidNotations.has(form)) return;
    this.saidNotations.add(form);
    this.diagnostics.push({
      message,
      ...posOf(node),
      severity: 'info',
      source: 'mapper',
      code,
      found: form,
      hint: renderHint(code, { found: form }),
      ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
    });
  }

  private mapTransition(node: Transition, ownerId: ElementId | null): void {
    if (node.arrow) {
      this.sayNotation(node, 'mapper/transition-arrow', '->',
        `\`transition ${node.source ?? ''} -> ${node.target ?? ''}\` is this tool's own notation, read as \`transition first ${node.source ?? ''} … then ${node.target ?? ''}\`; another SysML v2 tool may refuse it (§8.2.2.18.3).`);
    }
    let trigger: string | undefined;
    let guard: string | undefined;
    let effect: string | undefined;
    let timeTrigger: string | undefined;
    let effectType: string | undefined;
    let effectRef = false;
    let bracketGuard = false;
    let acceptVia: string | undefined;
    let payloadName: string | undefined;
    let sendEffect: SentEffect | undefined;
    let refusedAccept = false;
    let refusedAcceptCode: string | undefined;
    let change: Expression | undefined;
    let effectBody: WrittenEffect | undefined;
    let changeKind: 'when' | 'at' = 'when';
    for (const c of node.clauses) {
      if (c.$type === 'AcceptClause') {
        // `accept when n > 5` / `accept at t` (§7.17.8): the change trigger and the time trigger.
        if (c.isChange || c.isInstant) {
          changeKind = c.isChange ? 'when' : 'at';
          const why = this.kindTriggerRefusal(changeKind, { via: c.via, guard: node.clauses.find((x) => x.$type === 'GuardClause') });
          if (why === undefined) change = c.change;
          else {
            this.refuseStateForm(c, `\`accept ${changeKind} …\` ${why}`);
            refusedAccept = true;
            refusedAcceptCode = 'mapper/state-form-unread';
          }
          continue;
        }
        // `accept after 5[min]` (SysML v2 §7.18.3): a TIME trigger, not an event named `after`. Only the exact shape
        // `after` + a delay expression reads so; a payload name followed by an expression is not a form the
        // notation has, and is refused rather than read as the event.
        if (c.delay) {
          if (c.payload === 'after' && !c.payloadType && !c.via) timeTrigger = exprText(c.delay);
          else {
            this.pushAcceptDelay(c);
            refusedAccept = true;
            refusedAcceptCode = 'mapper/accept-delay-unread';
          }
        } else {
          // `accept sig : Signal` (§7.17.8): triggered by a transfer whose payload is a Signal; `sig` names that payload.
          if (c.payloadType) { trigger = c.payloadType; payloadName = c.payload; }
          else trigger = c.payload;
          if (c.via) acceptVia = c.via;
        }
      }
      else if (c.$type === 'GuardClause') {
        if (c.bracket) bracketGuard = true;
        guard = exprText(c.expr);
      }
      else if (c.$type === 'EffectClause') {
        if (c.isSend) sendEffect = c;
        if (c.effectBody) {
          effectBody = c;
          continue;
        }
        effect = effectTextOf(c);
        if (c.effectType) effectType = c.effectType;
        // `do X` is a reference to the action X; `do action X` declares a new one (SysML v2 §7.18.3).
        effectRef = !!c.effect && !c.isEffectAction && !c.assignTarget;
      }
    }
    if (bracketGuard) {
      // `accept E [g]` (UML's guard): SysML v2 writes a guard `if g` (§7.18.3) and reads `[g]` after the payload as its
      // multiplicity (§7.17.8). Reading it as either would change what the transition means, so it is refused with the hint.
      this.refuseStateForm(node, `the guard written \`[…]\` (in SysML v2 a guard is \`if …\`; \`[…]\` after the payload is its multiplicity)`);
      this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
      return;
    }
    if (refusedAccept) {
      // I1 — a refused accepter is refused WHOLE: returning before the TransitionUsage is created is what stops the
      // walk reading `accept when … via p` as an untriggered completion edge. The marker on the owner records
      // the edge the machine's graph is missing; both engines read it at the F4 pre-run gate (SysML v2 §7.18.3).
      this.markRefusedStep(ownerId, refusedAcceptCode!, node);
      return;
    }
    const srcRef = node.source;
    const tgtRef = node.target;
    const attrs: Record<string, AttrValue> = {};
    if (node.visibility) attrs.visibility = node.visibility;
    if (trigger) attrs.trigger = trigger;
    if (trigger && payloadName) attrs.payloadName = payloadName;
    if (timeTrigger) attrs.timeTrigger = timeTrigger;
    if (guard) attrs.guard = guard;
    if (change) Object.assign(attrs, kindTriggerAttrs(changeKind, change));
    if (effect) attrs.effect = effect;
    if (effectType) attrs.effectType = effectType;
    if (effect && effectRef) attrs.effectRef = true;
    if (acceptVia) attrs.via = acceptVia;
    const el = this.create('TransitionUsage', {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      source: [],
      target: [],
      attrs: {
        ...attrs,
        ...(srcRef ? { sourceRef: srcRef } : {}),
        ...(tgtRef ? { targetRef: tgtRef } : {}),
      },
    });
    if (sendEffect !== undefined) this.effectSend(sendEffect, el.id);
    if (effectBody !== undefined) this.effectAction(effectBody, el.id);
    // `then b { /* why */ }`: the notes in a transition's body are kept with it; anything else there is said to be unread.
    for (const m of node.body?.members ?? []) if (m.$type === 'Doc' || m.$type === 'Comment' || m.$type === 'TextualRep') this.mapMember(m, el.id);
    // Only a REDEFINITION has a meaning for a transition (it replaces the inherited one, `machineRegion`); a typing or
    // subsetting tail would be accepted and read as nothing, so it is refused.
    for (const spec of node.specializations) {
      if (spec.op === ':>>' || spec.op === 'redefines') this.applySpecialization(el, spec);
      else this.refuseStateForm(spec, `\`transition … ${spec.op} …\` (only \`:>>\` / \`redefines\` is read on a transition)`);
    }
    this.deferEnds(
      el.id,
      srcRef,
      tgtRef,
      node,
      'ref/unresolved-transition-end',
      (r) => `Unresolved transition target '${r}'`,
      (r) => `Unresolved transition source '${r}'`,
    );
  }

  /** `entry` / `do` / `exit` (action)? (name)? (: T)? (= value)? (body)? — kept like any behaviour statement's. */
  private mapStateBehavior(node: StateBehavior, ownerId: ElementId | null): void {
    // `entry action e loop { … }`: an entry, do or exit action has a body and no loop of its own (BNF StateActionUsage), and the
    // loop after it would stand in the state, where nothing runs it.
    const after = ((node.$container as { members?: AstNode[] } | undefined)?.members ?? [])[(node.$containerIndex ?? -2) + 1];
    if (after?.$type === 'LoopStmt' && node.body === undefined && node.inline === undefined && !(node.$cstNode?.text ?? ';').trimEnd().endsWith(';')) {
      this.refuseStateForm(node, `\`${(node.$cstNode?.text ?? node.kind).trim()} ${(after as LoopStmt).kind} …\`, a loop in place of the body (write \`${node.kind} action { ${(after as LoopStmt).kind} … }\`)`);
      this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
      return;
    }
    // `entry state off;`: the word ends nothing, and the grammar reads an empty behaviour before the next declaration.
    if (node.inline === undefined && node.body === undefined && !(node.$cstNode?.text ?? ';').trimEnd().endsWith(';')) {
      this.sayNotation(node, 'mapper/notation-beyond-grammar', node.kind,
        `\`${(node.$cstNode?.text ?? node.kind).trim()}\` ends in neither \`;\` nor a body, and is read as \`${(node.$cstNode?.text ?? node.kind).trim()};\` before what follows it; SysML v2 §8.2.2.18.1 requires one, and another tool may refuse it.`);
    }
    if (node.inline) {
      // `entry assign x := 1;` (SysML v2 §7.18.2): the entry/do/exit action is the assignment, read as the long form
      // `entry action { assign x := 1; }` reads: a nameless behaviour owning the assignment. Only an assignment is
      // read (nothing interprets a `send`), and only in its plain shape; any other action written in place of the
      // body is refused whole rather than kept as a bare behaviour beside a loose action statement.
      const i = node.inline;
      const plain =
        i.kind === 'assign' && i.name !== undefined && i.valueOp !== undefined && i.value !== undefined &&
        !node.isAction && node.name === undefined && node.chain.length === 0 && node.specializations.length === 0 &&
        node.multiplicity.length === 0 && node.value === undefined && node.body === undefined &&
        i.succession === undefined && i.visibility === undefined && !i.isAbstract && i.shortName === undefined &&
        i.specializations.length === 0 && i.multiplicity.length === 0 && i.via === undefined && i.target === undefined &&
        i.body === undefined;
      const sends =
        i.kind === 'send' && i.sendPayload !== undefined && !node.isAction && node.name === undefined && node.chain.length === 0 &&
        node.specializations.length === 0 && node.multiplicity.length === 0 && node.value === undefined && node.body === undefined &&
        i.succession === undefined && i.visibility === undefined && !i.isAbstract && i.shortName === undefined && i.name === undefined &&
        i.specializations.length === 0 && i.multiplicity.length === 0 && i.value === undefined && i.body === undefined;
      if (!plain && !sends) {
        this.refuseStateForm(node, `\`${node.kind} ${i.kind} …\`, an action written in place of the ${node.kind} action's body (only \`${node.kind} assign x := e;\` and \`${node.kind} send new T() via p;\` are read)`);
        this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
        return;
      }
      const behaviour = this.create('ActionUsage', { ownerId: ownerId ?? undefined, attrs: { stateSubaction: node.kind } });
      if (node.kind === 'entry') this.pendingEntry.set(ownerId, behaviour.id);
      this.mapBehaviorStmt(i, behaviour.id);
      return;
    }
    // `entry P::a;` (a qualified name) can only be a reference: nothing declares a qualified name.
    const qualified = node.chain.length > 0;
    const el = this.create('ActionUsage', {
      ownerId: ownerId ?? undefined,
      ...(qualified ? {} : { declaredName: unquoteName(node.name) }),
      attrs: { stateSubaction: node.kind },
    });
    if (node.kind === 'entry') this.pendingEntry.set(ownerId, el.id);
    // `entry X;` with no `action` keyword and nothing after the name is a REFERENCE to an existing action X
    // (SysML v2 §7.18.2); it is decided once names resolve ({@link bindBareStateRefs}), the declaration reading
    // standing when no action of that name is visible.
    // A body does not make it a declaration (BNF StatePerformActionUsage: an OwnedReferenceSubsetting, then an ActionBody):
    // `entry act { }` performs `act` too. Where the body holds more than notes, or a typing or a value follows the name, what
    // is performed is `act` with something added, which no walk reads ({@link statePerforms}).
    const plainTail = node.specializations.length === 0 && node.multiplicity.length === 0 && node.value === undefined;
    const notesOnly = (node.body?.members ?? []).every((m) => m.$type === 'Doc' || m.$type === 'Comment' || m.$type === 'TextualRep') && node.body?.expr === undefined;
    if (!node.isAction && node.name !== undefined && plainTail && notesOnly) {
      const full = [unquoteName(node.name) ?? '', ...node.chain.map((c) => unquoteName(c) ?? '')].join('::');
      this.bareStateRefs.set(el.id, { name: full, node, qualified });
    } else if (!node.isAction && node.name !== undefined && !qualified) {
      this.model.setAttrs(el.id, { byName: true });
      this.statePerforms.set(el.id, unquoteName(node.name) ?? node.name);
    } else if (qualified) {
      this.model.remove(el.id);
      this.refuseStateForm(node, `\`${node.kind} ${[node.name, ...node.chain].join('::')}\` with a typing, a body or a value`);
      return;
    }
    // `entry action warmup : WarmUp;`, `do action exercise : Exercise { action a; then action b; }` (SysML v2
    // §7.18.2): the type, the multiplicity and the body are the action's own, as on any action usage. They used to be
    // parsed and dropped, so the state lost its entry action's type and its do action's steps with no diagnostic.
    for (const spec of node.specializations) this.applySpecialization(el, spec);
    const mults = readableMultiplicities(node.multiplicity);
    if (mults.length) this.model.setAttrs(el.id, { multiplicity: mults[mults.length - 1] });
    if (node.valueOp && node.value) {
      this.model.setAttrs(el.id, this.splitValueUnit(node.value));
      this.recordValueOperator(el, node.valueOp);
    }
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  private mapControlNode(node: ControlNode, ownerId: ElementId | null): void {
    // `enum def Level { initial { … } managed; }`: a name as an enumerated value, and where it has a type or a body and no action
    // runs. A bare `initial;` anywhere else is the control node.
    const literal = ownerId !== null && this.model.get(ownerId)?.eClass === 'EnumerationDefinition';
    const declares = node.specializations.length > 0 || (node.body?.members.length ?? 0) > 0;
    if (node.kind === 'initial' && node.name === undefined && node.succession === undefined && ownerId !== null && (literal || (declares && !this.isActionOwner(ownerId) && !this.isStateOwner(ownerId)))) {
      const el = this.create(literal ? 'EnumerationUsage' : 'ReferenceUsage', { ownerId, declaredName: 'initial', attrs: { keywordless: true } });
      for (const spec of node.specializations) this.applySpecialization(el, spec);
      if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
      return;
    }
    const eClass = CONTROL_NODE_ECLASS[node.kind] ?? node.kind;
    if (node.kind === 'done' || node.kind === 'initial') {
      // `fork`, `join`, `merge` and `decide` are the control nodes of the notation (§8.2.2.17.3); an action starts at
      // `start` and ends at `done`, features every action has, named by a succession.
      const own = `${node.kind}${node.name === undefined ? '' : ` ${node.name}`}`;
      this.sayNotation(node, 'mapper/notation-beyond-grammar', node.kind,
        `\`${own};\` declares a node of this tool's own; SysML v2 names ${node.kind === 'done' ? 'the end of an action in a succession (`then done;`' : 'the start of an action in a succession (`first start;`'}, §7.17.4), and another tool may refuse it.`);
    }
    const el = this.create(eClass, {
      ownerId: ownerId ?? undefined,
      declaredName: unquoteName(node.name),
      ...(node.succession === 'then' ? { attrs: { succession: 'then' } } : {}),
    });
    if (node.body) for (const m of node.body.members) this.mapMember(m, el.id);
  }

  /**
   * `verify R;` — the bare reference form of the `verify` clause.
   *
   * The grammar (`sysml.langium`:282) reads `R` as the DECLARED NAME of a new
   * clause, uniform with `actor a;` and `frame f;`. A reader does not: `verify`
   * names an existing requirement and says this case checks it, which is what
   * the `verify R by X;` statement form means and what every traceability
   * surface wants. So the mapper reads the name as a REFERENCE whenever the
   * clause declares nothing else — no specialization, no multiplicity, no
   * value, no body. Anything more and the reference reading would have to throw
   * that content away, so the clause reading wins instead.
   */
  private isBareVerifyReference(node: RequirementClause): boolean {
    return (
      node.kind === 'verify' &&
      node.name !== undefined &&
      node.specializations.length === 0 &&
      node.multiplicity.length === 0 &&
      node.value === undefined &&
      node.body === undefined &&
      node.members.length === 0
    );
  }

  private mapRequirementClause(node: RequirementClause, ownerId: ElementId | null): void {
    const visibility: Record<string, AttrValue> = node.visibility
      ? { visibility: node.visibility }
      : {};
    if (this.isBareVerifyReference(node)) {
      // The name is passed VERBATIM, as the `verify R by X;` statement form
      // passes `v.requirement`: this slot is a source LEXEME that the deferred
      // resolver reads and the writer echoes when the name does not resolve.
      // Unquoting it here turned `verify 'A::B';` into `verify A::B;` on save —
      // one statement written into a slot the grammar reads as a single `Name`,
      // which re-parsed as two.
      const rel = this.mapRequirementRelation(
        'Verify',
        // `verify spec.massRequirement;` (§7.24.2) names it by a path.
        node.chain.length > 0 ? writtenPath(node) : node.name,
        undefined,
        node,
        ownerId,
        node.visibility,
      );
      // The reference reading is provisional until the name is resolved: only a
      // REQUIREMENT can be verified, and the clause reading is kept for anything
      // else (see `mayBindVerifyTarget`).
      this.bareVerifyClauses.set(rel.id, node.chain.length > 0 ? writtenPath(node) : unquoteName(node.name) ?? '');
      return;
    }
    // `assert not constraint c { B }` states that B does NOT hold (`require not` and `assume not` are no published form,
    // and are read alike). It is read as the plain clause over `not (B)`: the clause the workaround `assert constraint c
    // { not (B) }` writes, which every reader already judges, so the four surfaces cannot read it otherwise than that
    // clause, and the save writes it back as it was written (`negated`, {@link negatedClauseBody}). Only a clause with a
    // body that is one expression is read so, beside members the negation leaves standing ({@link negationKeepsMember}:
    // a comment, a `doc`, an attribute with a `=` value or none, mapped as the plain clause maps them): a negated clause
    // that names or specialises a constraint (`assert not constraint c :> K { … }`), a requirement, one with no body or
    // no expression, or one holding any other member is refused with a finding of its own (the load degrades, the checks
    // abstain), kept as written with no expression for any reader to take as the plain clause.
    if (node.negated && !this.readsNegatedClause(node)) {
      this.keptNodes.add(node); // word for word, below
      const code = 'mapper/negated-assert-unread';
      const name = unquoteName(node.name);
      const kept = this.negatedSatisfyOf(node);
      const satisfy = kept?.at(-1) as Satisfy | undefined;
      if (kept && satisfy) {
        for (const m of kept) this.negatedSatisfyKept.add(m);
        // `assert not satisfy R by s0;` parses as a bare `assert not` and the `satisfy` beside it. Read apart, the
        // `satisfy` would be judged as a plain satisfaction, the opposite of what is written: it is not mapped, and
        // the clause keeps the whole statement, from `assert` to the end of the `satisfy`, so the save writes it back.
        const req = satisfy.requirement ?? '';
        const by = satisfy.satisfier;
        const written = `${node.kind} not satisfy ${req}${by ? ` by ${by}` : ''}`;
        this.diagnostics.push({
          message: `\`${written}\` is not read: a negated satisfaction is neither checked nor asserted, so no surface judges ${req} for ${by ?? 'its owner'}; state what must fail as \`assert not constraint { … }\` over ${by ?? 'its owner'}'s values.`,
          ...posOf(node),
          severity: 'warning',
          source: 'mapper',
          code,
          found: written,
          hint: renderHint(code, { found: written }),
          ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
        });
        this.create('ConstraintUsage', {
          ownerId: ownerId ?? undefined,
          attrs: {
            requirementRole: node.kind,
            negated: true,
            ...visibility,
            unparsedText: this.source.slice(node.$cstNode!.offset, satisfy.$cstNode!.end),
          },
        });
        return;
      }
      this.diagnostics.push({
        message: `\`${node.kind} not\` is not read: the negation of ${name ? `\`${name}\`` : 'the clause'} is neither checked nor asserted.`,
        ...posOf(node),
        severity: 'warning',
        source: 'mapper',
        code,
        ...(name ? { found: name } : {}),
        hint: renderHint(code, name ? { found: name } : {}),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
      const verbatim = node.$cstNode?.text;
      // A name is declared only by a TERMINATED clause — `assert not constraint c;` or `assert not constraint c { … }`.
      // A clause with no `;` in its own text is the swallowed head of an expression (`assert not x > 1.0` parses as
      // `assert not x`, then two unmatched tokens), so `x` is not a declaration and calling it one made
      // `validation/duplicate-name` fire beside this refusal whenever a sibling held `x`. The finding above still
      // names it; only the phantom declaration goes.
      const terminated = node.$cstNode !== undefined && /[;{]/.test(node.$cstNode.text);
      this.create('ConstraintUsage', {
        ownerId: ownerId ?? undefined,
        // `assert not lim { … }` refers to a `lim`, and only `assert not constraint lim { … }` declares one (§8.2.2.20).
        declaredName: terminated && node.declares !== undefined ? name : undefined,
        attrs: {
          requirementRole: node.kind,
          negated: true,
          ...(node.declares ? { declares: node.declares } : {}),
          ...visibility,
          ...(verbatim ? { unparsedText: verbatim } : {}),
        },
      });
      return;
    }
    if (node.kind === 'subject') {
      const el = this.create('ReferenceUsage', {
        ownerId: ownerId ?? undefined,
        declaredName: unquoteName(node.name),
        attrs: { requirementRole: 'subject', ...visibility },
      });
      for (const spec of node.specializations) this.applySpecialization(el, spec);
      this.mapRequirementClauseTail(node, el);
      return;
    }
    const clausePath = node.chain.length > 0 && node.name !== undefined ? writtenPath(node) : undefined;
    // require / assume / assert constraint, actor, stakeholder, objective, frame
    const el = this.create('ConstraintUsage', {
      ownerId: ownerId ?? undefined,
      // `require spec.massRequirement;` (§7.21.2) refers to one by a path, which is no name of the clause's own.
      declaredName: clausePath !== undefined ? undefined : unquoteName(node.name),
      attrs: {
        requirementRole: node.kind,
        ...visibility,
        // `require #goal constraint c { … }` (§7.21.2, §7.27.4): the clause's own keywords.
        ...(node.prefixMeta.length > 0 ? { metadata: node.prefixMeta.map((p) => p.type) } : {}),
        // Which of the published grammar's two alternatives the author wrote:
        // `require sat;` REFERENCES an existing constraint, `require constraint
        // sat;` DECLARES a new one, and the two build the same element. Without
        // the keyword recorded the writer cannot tell them apart, and pushing
        // `constraint` unconditionally rewrote every reference into a
        // declaration on every save.
        ...(node.declares ? { declares: node.declares } : node.kind === 'verify' && node.isRequirement ? { declares: 'requirement' } : this.framesNext(node) ? { declares: 'concern' } : {}),
        // `assert lim { … }`: the name is that of the constraint it refers to, even where nothing has that name.
        ...(!node.declares && node.name !== undefined && clausePath === undefined && /^(?:assert|require|assume)$/.test(node.kind) ? { refers: true } : {}),
        ...(node.negated ? { negated: true } : {}),
      },
    });
    if (clausePath !== undefined) this.deferredSpecs.push({ elementId: el.id, op: '::>', ref: clausePath, node });
    for (const spec of node.specializations) this.applySpecialization(el, spec);
    this.mapRequirementClauseTail(node, el);
    // The negated clause's expression is the negation of its body, as the plain clause `{ not (B) }` states it.
    const body = this.model.get(el.id)?.attrs.expression;
    if (node.negated && typeof body === 'string') this.model.setAttrs(el.id, { expression: negatedClauseExpression(body) });
  }

  /**
   * `frame concern c { … }` (SysML v2 §7.20.3) is read as a `frame` with no name and the concern beside it. Both keep that
   * they are one statement, so that the save writes it as one.
   */
  private framesNext(node: RequirementClause): boolean {
    if (node.kind !== 'frame' || node.name !== undefined || /[;{]/.test(node.$cstNode?.text ?? ';')) return false;
    const siblings = node.$containerProperty ? (node.$container as unknown as Record<string, unknown>)[node.$containerProperty] : undefined;
    const next = Array.isArray(siblings) && node.$containerIndex !== undefined ? (siblings[node.$containerIndex + 1] as AstNode | undefined) : undefined;
    if (next?.$type !== 'Definition' || (next as Definition).keyword !== 'concern' || (next as Definition).isDef) return false;
    this.framed.add(next);
    return true;
  }

  /**
   * The `satisfy` a bare negated clause negates, with the block comments written between them, in text order:
   * `assert not satisfy R by s;` parses as the clause `assert not` (no `constraint`, name, body or `;`) and, next in
   * the same owner, the `Satisfy` statement.
   */
  private negatedSatisfyOf(node: RequirementClause): AstNode[] | undefined {
    const cst = node.$cstNode;
    if (
      !node.negated ||
      node.declares !== undefined ||
      node.name !== undefined ||
      node.specializations.length > 0 ||
      node.members.length > 0 ||
      node.expr !== undefined ||
      cst === undefined ||
      /[;{]/.test(cst.text)
    ) {
      return undefined;
    }
    const siblings = node.$containerProperty ? (node.$container as unknown as Record<string, unknown>)[node.$containerProperty] : undefined;
    if (!Array.isArray(siblings) || node.$containerIndex === undefined) return undefined;
    const kept: AstNode[] = [];
    const fullText = cst.root.fullText;
    let prevEnd = cst.end;
    for (const next of siblings.slice(node.$containerIndex + 1) as AstNode[]) {
      if (next.$cstNode === undefined) return undefined;
      // Only whitespace and comments may lie between the pieces: an unrelated `satisfy` further on is not negated.
      const gap = fullText.slice(prevEnd, next.$cstNode.offset).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      if (gap.trim() !== '') return undefined;
      prevEnd = next.$cstNode.end;
      kept.push(next);
      if (next.$type === 'Satisfy') return kept;
      if (next.$type !== 'TextualRep' || (next as TextualRepNode).language !== undefined) return undefined;
    }
    return undefined;
  }

  /** Is this negated clause one this tool reads as the negation of its body ({@link negatedClauseExpression})? */
  private readsNegatedClause(node: RequirementClause): boolean {
    return (
      node.body === undefined &&
      node.members.every((m) => negationKeepsMember(m)) &&
      node.expr !== undefined &&
      node.specializations.length === 0 &&
      node.declares !== 'requirement'
    );
  }

  /**
   * Everything a requirement clause carries after its declaration head:
   * multiplicity, feature value, body members and trailing expression.
   *
   * This used to read `node.expr` and nothing else, which deleted the content of
   * every clause that carries a `Body` — `objective { … }`, `actor a { … }`,
   * `stakeholder h { … }`, `frame f { … }` — and the doc note and multiplicity
   * and value of the ones that do not. The deletion was idempotent, so a save
   * destroyed the standard's own home for a behaviour's precondition and
   * postcondition without a diagnostic and without a second save noticing.
   *
   * The two clause shapes hold the same two things in different places: the
   * `require`/`assume`/`assert` alternative inlines `members` and `expr` on the
   * clause itself, every other alternative wraps them in a `Body`
   * (`sysml.langium`:279-287). Both are walked here.
   */
  private mapRequirementClauseTail(node: RequirementClause, el: ElementRecord): void {
    const mults = readableMultiplicities(node.multiplicity);
    if (mults.length) this.model.setAttrs(el.id, { multiplicity: mults[mults.length - 1] });
    if (node.valueOp && node.value) {
      this.model.setAttrs(el.id, this.splitValueUnit(node.value));
      this.recordValueOperator(el, node.valueOp);
    }
    // Walked in document order, like every other body — single-pass resolution.
    for (const m of node.body ? node.body.members : node.members) this.mapMember(m, el.id);
    const expr = node.body ? node.body.expr : node.expr;
    if (expr) {
      // The expression is always written; `markUnparsedResidue` takes it back
      // if this turns out to be a swallowed unknown keyword it can re-home.
      this.model.setAttrs(el.id, { expression: exprText(expr) });
      this.noteResidueOfFault(expr, el.id);
    }
  }

  /* ─────────────────────── definitions / usages ────────────────────────── */

  /**
   * The spec's owned cross feature form (SysML v2 §8.4.9.1, `end e1_cross [1..4] nonunique ordered ref e1 : T1;`, the B2 and
   * Ternary examples, verified by reading): the cross feature's name, multiplicity and modifiers stand first and the end's own
   * declaration follows, with no `;` between. The grammar reads it as two members; `ownedCrossPair` recognises the pair
   * (head = the cross feature, tail = the end `ref e1 : T1`) so the end is read as e1 owning the cross feature e1_cross.
   */
  private readonly memberIndex = new WeakMap<object, Map<AstNode, number>>();

  private ownedCrossPair(node: Definition): { head: Definition; tail: Definition } | undefined {
    const container = node.$container as { members?: AstNode[] } | undefined;
    const members = (container?.members ?? []) as AstNode[];
    // One index per container, built once: an indexOf per member is quadratic on a package of many members.
    let index = container ? this.memberIndex.get(container) : undefined;
    if (container && index === undefined) {
      index = new Map(members.map((m, i) => [m, i]));
      this.memberIndex.set(container, index);
    }
    const at = index?.get(node) ?? -1;
    if (at < 0) return undefined;
    const isHead = (h: AstNode | undefined, t: AstNode | undefined): boolean => {
      const a = h as Definition | undefined;
      const b = t as Definition | undefined;
      if (!a || !b || a.$type !== 'Definition' || b.$type !== 'Definition') return false;
      return (
        a.keyword === undefined && !a.isDef && a.name !== undefined && a.shortName === undefined &&
        (a.prefixes ?? []).length === 1 && a.prefixes[0] === 'end' && a.prefixMeta.length === 0 &&
        a.body === undefined && a.valueOp === undefined && a.preMult.length === 0 &&
        a.endMult.length === 0 && a.$cstNode?.text?.trimEnd().endsWith(';') === false &&
        !b.isDef && b.name !== undefined && b.succession === undefined && b.endMult.length === 0 &&
        // `end inCart [0..1] item cart : ShoppingCart [1];` has a kind keyword there (§8.2.2.7: any usage may follow the prefix).
        (b.keyword !== undefined
          ? b.prefixes.length === 0 && isKindOf(KEYWORD_TO_ECLASS.get(b.keyword) ?? '', 'Usage')
          : b.prefixes.length === 1 && b.prefixes[0] === 'ref')
      );
    };
    if (isHead(node, members[at + 1])) return { head: node, tail: members[at + 1] as Definition };
    if (isHead(members[at - 1], node)) return { head: members[at - 1] as Definition, tail: node };
    return undefined;
  }

  /**
   * `in ref type : T;`, `step = 1.0;`: a word KerML keeps and SysML does not (§8.2.2.1.2), used as a name. It is one as an
   * enumerated value, after `ref`, and where a type, a value or a direction is given and nothing else is. Any other form
   * (`namespace { … }`, `feature;`, `connector from a to b;`) is a KerML declaration with no name, which is refused.
   */
  private isNamedByKermlWord(node: Definition, ownerId: ElementId | null): boolean {
    if (node.keyword === undefined || !KERML_WORDS.has(node.keyword)) return false;
    if (node.name !== undefined || node.shortName !== undefined || node.isDef || node.isSufficient) return false;
    if (node.flowFrom !== undefined || node.connectSource !== undefined || node.sendTarget !== undefined || node.ofPayload !== undefined || node.via !== undefined || node.ctrl !== undefined) return false;
    const prefixes = node.prefixes ?? [];
    if (prefixes.includes('ref')) return true;
    if (prefixes.length === 0 && ownerId !== null && this.model.get(ownerId)?.eClass === 'EnumerationDefinition') return true;
    if (node.body !== undefined) return false;
    return node.valueOp !== undefined || node.specializations.some((s) => s.op === ':') || prefixes.some((p) => DIRECTIONS.has(p));
  }

  private mapDefinition(node: Definition, ownerId: ElementId | null): void {
    // `connect [0..1] a to [1] b;` is a connection usage with its declaration left out.
    if (node.keyword === 'connect') (node as { keyword: string }).keyword = 'connection';
    // `abstract ref allocation f2l [0..1] { … }`: declared, and given its ends elsewhere.
    if (node.keyword === 'allocation' && !node.isDef) {
      this.keepAllocation(node, ownerId);
      return;
    }
    if (this.isNamedByKermlWord(node, ownerId)) {
      (node as { name?: string }).name = node.keyword;
      (node as { keyword?: string }).keyword = undefined;
    }
    // `succession flow a.o to b.i;` (SysML v2 §7.16.1): a flow, and the source ends before the target starts. Without its
    // two ends (`succession flow f : F;`) it is refused below, by its own keyword.
    const successionFlow = node.keyword === 'successionflow' && !node.isDef && (node.flowFrom !== undefined || node.sendTarget !== undefined);
    if (successionFlow) {
      if (this.isStateOwner(ownerId)) {
        this.refuseStateForm(node, '`succession flow` in a state, which orders what this walk does not order by a flow');
        this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
        return;
      }
      (node as { keyword: string }).keyword = 'flow';
    }
    const statement = this.namedStatement(node);
    if (statement !== undefined) this.namedStatements.add(statement);
    const branches = statement?.$type === 'IfStmt' ? statement : undefined;
    if (statement !== undefined && statement.$type !== 'IfStmt') {
      // `action :>> s1 assign x := 1;`: an assignment has no typing of its own, so what stands before the word is the step's.
      const redefines = statement.kind === 'assign' && node.specializations.every((s) => s.op === ':>>' || s.op === 'redefines');
      const extra = (node.specializations.length > 0 && !redefines) || node.multiplicity.length > 0 || node.valueOp !== undefined || node.via !== undefined ||
        (node.prefixes ?? []).length > 0 || (node.prefixMeta ?? []).length > 0 || (node.modifiers ?? []).length > 0;
      if (extra) {
        this.refuseStateForm(node, `\`${cstText(node)} ${statement.kind} …\`, a typing, multiplicity or modifier on a named ${statement.kind} action`);
        // In a state it is performed by nothing, so the machine is the one written.
        if (!this.isStateOwner(ownerId)) this.markRefusedStep(ownerId, 'mapper/state-form-unread', node);
        return;
      }
      this.mapBehaviorStmt(statement, ownerId, node);
      return;
    }
    const pair = this.ownedCrossPair(node);
    if (pair && pair.head === node) return;
    // `interface a.p to b.q;` / `interface a to b;` (SysML v2 §8.2.2.14 InterfaceUsageDeclaration: the declaration
    // part is empty and `connect` is omitted): what the grammar took as a name and a `to` target are the two ends.
    const chain = node.nameChain ?? [];
    if (
      node.keyword === 'interface' && !node.isDef && node.name !== undefined && node.sendTarget !== undefined &&
      node.connectSource === undefined && (node.specializations ?? []).length === 0 && (node.multiplicity ?? []).length === 0 &&
      node.valueOp === undefined && node.ofPayload === undefined && node.flowFrom === undefined
    ) {
      const n = node as { -readonly [K in keyof Definition]: Definition[K] };
      n.connectSource = [node.name, ...chain].join('.');
      n.connectTarget = node.sendTarget;
      n.connTgtMult = node.sendMult;
      n.sendMult = [];
      n.name = undefined;
      n.sendTarget = undefined;
      n.nameChain = [];
    } else if (
      (node.keyword === 'flow' || node.keyword === 'message') && !node.isDef && node.name !== undefined && node.sendTarget !== undefined &&
      node.flowFrom === undefined && (node.specializations ?? []).length === 0 && (node.multiplicity ?? []).length === 0 &&
      node.valueOp === undefined && node.ofPayload === undefined
    ) {
      // `flow a.o to b.i;` (SysML v2 §8.2.2.16 FlowDeclaration): with no `from`, what stands before `to` is the first end.
      const n = node as { -readonly [K in keyof Definition]: Definition[K] };
      n.flowFrom = [node.name, ...chain].join('.');
      n.flowTo = node.sendTarget;
      n.toMult = node.sendMult;
      n.sendMult = [];
      n.name = undefined;
      n.sendTarget = undefined;
      n.nameChain = [];
    } else if (chain.length > 0) {
      // A feature chain where a declaration's name stands is legal only as the first end of an interface's short form.
      const code = 'mapper/dotted-declaration-name';
      const found = [node.name, ...chain].join('.');
      this.diagnostics.push({
        message: `'${found}' stands where the name of this ${node.keyword ?? ''} declaration goes; a name has no '.' in it, and only an interface may omit 'connect' before its ends (SysML v2 §8.2.2.14).`,
        ...posOf(node),
        severity: 'error',
        source: 'mapper',
        code,
        found,
        hint: renderHint(code, { found }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
      const verbatim = node.$cstNode?.text;
      this.create('ReferenceUsage', {
        ownerId: ownerId ?? undefined,
        attrs: { keywordless: true, ...(verbatim ? { unparsedText: verbatim } : {}) },
      });
      return;
    }
    // A bare `parallel { … }` with no keyword of its own: `parallel` is valid only on a state (SysML v2 §7.18.2), so it is
    // the tail of the statement before it (`exhibit action ea parallel { … }`, `part p parallel { … }`), not an element.
    if (node.keyword === undefined && node.name === 'parallel' && node.body !== undefined) {
      const cst = node.$cstNode;
      const head = cst ? cst.root.fullText.slice(cst.offset, cst.offset + 8) : '';
      if (/^parallel(?![A-Za-z0-9_])/.test(head)) {
        const code = 'parse/parallel-not-on-state';
        this.diagnostics.push({
          message: `'parallel' is valid only on a state definition or state usage (SysML v2 §7.18.2); here it follows another kind of statement, so it would read as a separate usage named 'parallel' that takes the body.`,
          ...posOf(node),
          severity: 'error',
          source: 'mapper',
          code,
          found: 'parallel',
          hint: renderHint(code, { found: 'parallel' }),
          ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
        });
      }
    }
    const prefixes = node.prefixes ?? [];
    const direction = prefixes.find((p) => DIRECTIONS.has(p));
    // `in port out x` — two different directions on one feature. The first
    // used to win silently; the author needs to be told which one was kept.
    const directions = [...new Set(prefixes.filter((p) => DIRECTIONS.has(p)))];
    if (directions.length > 1) {
      const code = 'parse/conflicting-direction';
      this.diagnostics.push({
        message: `Conflicting directions ${directions.map((d) => `'${d}'`).join(' and ')}; '${direction}' was kept.`,
        ...posOf(node),
        severity: 'warning',
        source: 'mapper',
        code,
        found: directions[1],
        hint: renderHint(code, { found: directions[1] }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
    }
    const hasLibrary = prefixes.includes('library');
    const flags = prefixes.filter((p) => !DIRECTIONS.has(p) && p !== 'library');

    // Resolve the concrete metaclass.
    let eClass: string | undefined;
    if (node.keyword) {
      if (hasLibrary && node.keyword === 'package') {
        eClass = 'LibraryPackage';
      } else {
        eClass = KEYWORD_TO_ECLASS.get(node.keyword + (node.isDef ? 'def' : ''));
      }
    } else if (node.isDef && (prefixes.includes('individual') || (node.prefixMeta ?? []).length > 0)) {
      // `individual def I :> X;` (§7.9.4) is an occurrence definition with one instance. `#situation def Failure;` (BNF
      // ExtendedDefinition) is a definition whose kind its keyword gives, which is not worked out: read as an occurrence's.
      eClass = 'OccurrenceDefinition';
      if (!prefixes.includes('individual')) {
        const word = (node.prefixMeta ?? []).map((p) => `#${p.type}`).join(' ');
        this.sayKept(node, `${word} def`, `the kind that \`${word}\` gives the definition (SysML v2 §7.27.4) is not worked out, so no check reads it as a part, an item or a port`);
      }
    } else if (!node.isDef) {
      // Keyword-less feature: `out fuelOut : Fuel;` or `end p : T;`: a ReferenceUsage, directed or not (BNF
      // DefaultReferenceUsage, SysML v2 §8.2.2.6), and one a user-defined keyword leads (`#situation batteryLow;`,
      // `#k :>> L = 3;`: BNF ExtendedUsage), which is read as the same feature tagged.
      // In an enumeration definition's body it is an enumerated value (BNF EnumeratedValue : EnumerationUsage =
      // 'enum'? Usage, §8.2.2.8).
      const inEnum = ownerId !== null && this.model.get(ownerId)?.eClass === 'EnumerationDefinition' && prefixes.length === 0;
      eClass = inEnum ? 'EnumerationUsage' : 'ReferenceUsage';
    } else {
      return; // `def` with no keyword and no prefix: the grammar has no such form
    }
    if (!eClass) {
      // A keyword the GRAMMAR accepts but this tool models no metaclass for —
      // the KerML type/feature family (`namespace`, `class`, `feature`,
      // `step`, … 21 of them). This used to `return` here, which dropped the
      // declaration AND its whole body without a trace of the text. The
      // declaration is kept instead, carrying its own source: the serializer
      // re-emits that verbatim and nothing else, so a save can neither delete
      // the author's model nor pretend it was understood.
      const code = 'mapper/unsupported-keyword';
      const kw = node.keyword === 'successionflow' ? 'succession flow' : node.keyword;
      this.diagnostics.push({
        message: `Unsupported keyword '${kw}'`,
        ...posOf(node),
        severity: 'error',
        source: 'mapper',
        code,
        found: kw,
        hint: renderHint(code, { found: kw }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
      const verbatim = node.$cstNode?.text;
      this.create('ReferenceUsage', {
        ownerId: ownerId ?? undefined,
        declaredName: unquoteName(node.name),
        attrs: {
          keywordless: true,
          ...(verbatim ? { unparsedText: verbatim } : {}),
        },
      });
      return;
    }

    // A `flow (of payload)? from A to B` usage becomes a Flow relationship with
    // resolved endpoints (additive — only when the from/to clause is present).
    if (node.flowFrom !== undefined || node.flowTo !== undefined) {
      const flowAttrs: Record<string, AttrValue> = {};
      if (node.ofPayload) flowAttrs.payload = node.ofPayload;
      // `of item1 : Item1` (BNF PayloadFeature, §8.2.2.16): the payload's own name, beside its type.
      if (node.ofName) flowAttrs.payloadName = unquoteName(node.ofName) ?? node.ofName;
      // `message of T from a to b` (§7.16.3) is kept a message: its ends are events, not flow ends, and Save writes
      // the keyword back instead of turning it into a streaming `flow`.
      if (node.keyword === 'message') flowAttrs.isMessage = true;
      // `of c : C = m.c` (§7.16.3): what the payload is bound to.
      if (node.ofValue && node.ofValueOp) Object.assign(flowAttrs, { payloadValue: exprText(node.ofValue), ...(node.ofValueOp === '=' ? {} : { payloadValueOp: node.ofValueOp }) });
      if (successionFlow) flowAttrs.successionFlow = true;
      if (node.flowFrom) flowAttrs.sourceRef = node.flowFrom;
      this.refuseEndDetail(node, node.keyword === 'message' ? 'message' : 'flow', [
        ...[...(node.fromMult ?? []), ...(node.toMult ?? [])].map((m): [string, boolean] => [`multiplicity \`${cstText(m)}\``, true]),
        ...[...(node.fromSpecs ?? []), ...(node.toSpecs ?? [])].map((m): [string, boolean] => [`end specialization \`${cstText(m)}\``, true]),
      ]);
      if (node.flowTo) flowAttrs.targetRef = node.flowTo;
      // `flow f : FlowDef from … to …`: a Flow relationship is not a feature, so the typing is kept as the names written
      // (`attrs.definedBy`), read by `connector-typing-kind` and written back by the serializer.
      const definedBy = node.specializations.filter((sp) => sp.op === ':' && !sp.conjugated).flatMap((sp) => sp.types);
      if (definedBy.length > 0) flowAttrs.definedBy = definedBy.join(', ');
      // `flow :>> publish_message from … to …`: what it redefines or subsets, kept as written like its typing.
      const others = node.specializations.filter((sp) => sp.op !== ':').map((sp) => `${sp.op} ${sp.types.join(', ')}`);
      if (others.length > 0) flowAttrs.alsoOf = others;
      if (node.visibility) flowAttrs.visibility = node.visibility;
      // `then message m …;` (§7.17.4) orders it after what stands before: kept, and followed by no run, since it is no step.
      if (node.succession) {
        flowAttrs.succession = node.succession;
        this.sayKept(node, `${node.succession} ${node.keyword}`, 'the order it gives a flow or a message is followed by no run and no check');
      }
      const count = readableMultiplicities(node.ofMult);
      if (count.length > 0) flowAttrs.payloadMult = count[count.length - 1]!;
      // `flow f [3] from … to …`: how many flows, which a budget asks before it adds the demand of one.
      const flows = readableMultiplicities(node.multiplicity);
      if (flows.length > 0) flowAttrs.multiplicity = flows[flows.length - 1]!;
      const flow = this.create('Flow', {
        ownerId: ownerId ?? undefined,
        declaredName: unquoteName(node.name),
        source: [],
        target: [],
        attrs: flowAttrs,
      });
      this.deferEnds(
        flow.id,
        node.flowFrom,
        node.flowTo,
        node,
        'ref/unresolved-flow-end',
        (r) => `Unresolved flow target '${r}'`,
        (r) => `Unresolved flow source '${r}'`,
      );
      // `flow … from a to b { doc /* … */ }`: the body is the flow's (UsageBody).
      if (node.body) for (const m of node.body.members) this.mapMember(m, flow.id);
      return;
    }

    // Assemble creation attrs (direction + modifier flags + reqId).
    const attrs: Record<string, AttrValue> = {};
    if (direction) attrs.direction = direction;
    for (const f of flags) attrs[`is${f[0].toUpperCase()}${f.slice(1)}`] = true;
    // `part def all S;` — a sufficient type (KerML §7.3.2); kept so Save writes it and `modifier-not-read` says it.
    if (node.isSufficient) attrs.isSufficient = true;
    // `parallel` just before a state definition's or usage's body (SysML v2
    // §7.18.2). The flag name is `isParallel` because that is what the model
    // checker reads (`src/semantics/mc/explore.ts` also accepts the API's
    // `parallel`). Only the state rule sets it, so no other declaration can.
    if (node.isDef && !node.keyword) attrs.noKeyword = true;
    if (node.isParallel) attrs.isParallel = true;
    const shortParallel = node.keyword === 'state' && readsShortNameParallel(node);
    if (shortParallel) attrs.isParallel = true;
    // Keyword-less provenance (F5 residual): a purely name-led feature such as
    // an enum literal (`low = 0.25;`) is a ReferenceUsage WITHOUT the `ref`
    // keyword; the serializer uses this marker to re-emit it keyword-less.
    // A `ref x :>> A;` declaration leads with the `ref` PREFIX (not a keyword),
    // so it keeps its keyword on re-emission.
    if (!node.keyword && (eClass === 'ReferenceUsage' || eClass === 'EnumerationUsage') && prefixes.every((p) => DIRECTIONS.has(p))) {
      attrs.keywordless = true;
    }

    // Additive descriptors preserved on attrs (do not affect existing shapes:
    // each key is set only when the corresponding syntax is present).
    if (this.framed.has(node)) attrs.framed = true;
    if (node.keyword === 'render') attrs.viewRendering = node.isRendering ? 'render rendering' : 'render';
    if (node.visibility) attrs.visibility = node.visibility;
    if (node.succession) attrs.succession = node.succession;
    if (node.via) attrs.via = node.via;
    if (node.ofPayload) attrs.ofPayload = node.ofPayload;
    if (node.ofName) attrs.payloadName = unquoteName(node.ofName) ?? node.ofName;
    if (node.ofValue && node.ofValueOp) Object.assign(attrs, { payloadValue: exprText(node.ofValue), ...(node.ofValueOp === '=' ? {} : { payloadValueOp: node.ofValueOp }) });
    const payloadCount = readableMultiplicities(node.ofMult);
    if (payloadCount.length > 0) attrs.payloadMult = payloadCount[payloadCount.length - 1]!;
    if (node.sendTarget) attrs.sendTarget = node.sendTarget;
    if (node.modifiers && node.modifiers.length) attrs.modifiers = [...node.modifiers];
    if (node.prefixMeta && node.prefixMeta.length) {
      attrs.metadata = node.prefixMeta.map((p) => p.type);
    }
    if (node.isReturn) attrs.featureRole = 'return';
    if (node.ctrl) {
      // `action a loop { … } until c;` (BNF WhileLoopNode, ForLoopNode: an ActionNodePrefix, then the loop): the loop the unnamed
      // form is, with a name.
      if (eClass === 'ActionUsage') {
        eClass = LOOP_ECLASS[node.ctrl]!;
        if (node.name === undefined && node.shortName === undefined) attrs.loopDeclared = true;
      } else this.refuseNotation(node, `${node.keyword ?? ''}${node.isDef ? ' def' : ''} ${node.name ?? ''} ${node.ctrl}`, 'a loop is an action usage (§7.17.6). Write `action a loop { … } until c;`');
      attrs.loopKind = node.ctrl;
      if (node.body === undefined && node.ctrlNamed === undefined) this.sayNoBody(node, node.ctrl);
      if (node.ctrlCond) attrs.condition = exprText(node.ctrlCond);
      if (node.ctrlColl) attrs.collection = exprText(node.ctrlColl);
      if (node.ctrlVar) attrs.loopVar = unquoteName(node.ctrlVar) ?? node.ctrlVar;
      if (node.ctrlType) attrs.loopVarType = node.ctrlType;
    }
    if (branches !== undefined && eClass === 'ActionUsage') {
      eClass = 'IfActionUsage';
      Object.assign(attrs, this.ifAttrs(branches), node.name === undefined && node.shortName === undefined ? { ifDeclared: true } : {});
    }

    const declaredShortName = unquoteName(node.shortName);
    // `state <M> parallel { … }`: the word sat in the name slot (see readsShortNameParallel) and is the keyword.
    // `variant smallEngine;` — a variant declaration with no kind keyword is a REFERENCE to a usage declared elsewhere
    // (SysML v2 §7.6.7, BNF VariantReference): the variant is a nameless usage whose reference subsetting names it,
    // never a fresh feature that happens to share the name. `attrs.variantRef` lets the serializer write it back so.
    const variantRefName =
      // `render Views::asElementTable;`: the rendering a view uses, given by a path (§7.26).
      !node.isDef && (node.keyword === 'render' ? !node.isRendering && refSegments(node.name ?? '').length > 1 : !node.keyword && (prefixes[0] === 'variant' || (prefixes[0] === 'event' && refSegments(node.name ?? '').length > 1)) && prefixes.length === 1) &&
      node.name !== undefined && node.shortName === undefined && !node.preMult?.length && !node.valueOp &&
      !node.isSufficient
        ? (refSegments(node.name).length > 1 ? node.name : unquoteName(node.name))
        : undefined;
    const declaredName = shortParallel || variantRefName !== undefined ? undefined : unquoteName(node.name);

    const isRequirement = eClass === 'RequirementUsage' || eClass === 'RequirementDefinition';
    if (isRequirement && declaredShortName) attrs.reqId = declaredShortName;

    const el = this.create(eClass, {
      ownerId: ownerId ?? undefined,
      declaredName,
      declaredShortName,
      attrs,
    });

    if (variantRefName !== undefined) {
      this.model.setAttrs(el.id, { variantRef: true });
      this.deferredSpecs.push({ elementId: el.id, op: '::>', ref: variantRefName, node });
    }

    if (
      variantRefName === undefined &&
      eClass === 'ReferenceUsage' && !node.keyword && !node.isDef && declaredName === undefined && !node.body &&
      node.specializations.length === 0 && !node.multiplicity?.length && !node.valueOp && this.faultErrors.length > 0
    ) {
      this.faultPrefixes.push(el.id);
    }

    // The end `e1` of an owned cross feature form: the preceding member `end e1_cross [1..4] …` is its cross feature.
    if (pair && pair.tail === node) {
      this.model.setAttrs(el.id, { isEnd: true });
      const head = pair.head;
      const crossAttrs: Record<string, AttrValue> = { ownedCross: true };
      const cm = readableMultiplicities(head.multiplicity);
      if (cm.length) crossAttrs.multiplicity = cm[cm.length - 1]!;
      if (head.modifiers.length) crossAttrs.modifiers = [...head.modifiers];
      const cross = this.create('ReferenceUsage', { ownerId: el.id, declaredName: unquoteName(head.name), attrs: crossAttrs });
      // `end c : T1 ref e : U;`: the end is the e, and the c is what crosses to it (SysML v2 §8.2.2.7 EndUsagePrefix).
      for (const spec of head.specializations) this.applySpecialization(cross, spec);
    }

    // Specializations (resolved against the model built so far).
    for (const spec of node.specializations) this.applySpecialization(el, spec);

    if (eClass === 'AllocationDefinition') this.sayKept(node, 'allocation def', 'a kind of allocation (SysML v2 §7.15); the allocation checks follow the allocations between elements, and a constraint in its definition is read in each allocation of this kind',
      'Nothing has to change. A constraint written in it is checked for each allocation typed by it.');
    // Multiplicity — a real `[m..n]` count range, declared BEFORE the value.
    // A unit on the value (`= 1500 [kg]`) is a bracket expression and lands in
    // `attrs.unit` through `splitValueUnit`, never in attrs.multiplicity (the
    // legacy parser conflated the two — finding D1/H11). The semantics layer
    // reads `attrs.unit` first, falling back to a unit-named attrs.multiplicity
    // for models saved by the old parser.
    const mults = readableMultiplicities(node.multiplicity);
    if (mults.length) this.model.setAttrs(el.id, { multiplicity: mults[mults.length - 1] });
    // `part [1] x`: a multiplicity between the keyword and the name. SysML v2 §8.2.2.6.2 UsageDeclaration is
    // `Identification FeatureSpecializationPart?` — the name comes first, the multiplicity after it — so this is not
    // SysML, and no reader takes it. Refuse it (the load degrades and the checks abstain) rather than drop the count.
    const preMults = readableMultiplicities(node.preMult);
    if (preMults.length) {
      const code = 'mapper/pre-name-multiplicity';
      const found = preMults[preMults.length - 1]!;
      this.diagnostics.push({
        message: `The multiplicity ${found} before the name ${declaredName ?? ''} is not read: SysML v2 writes it after the name.`,
        ...posOf(node),
        severity: 'error',
        source: 'mapper',
        code,
        found,
        hint: renderHint(code, { found }),
        ...(rangeOf(node) ? { range: rangeOf(node) } : {}),
      });
    }
    // `end [0..2] part device`: the cross multiplicity written between `end` and the keyword (§8.2.2.7), kept apart
    // from the multiplicity after the name so each is written back where it stood.
    const endMults = readableMultiplicities(node.endMult);
    if (endMults.length) this.model.setAttrs(el.id, { endCrossMult: endMults[endMults.length - 1] });

    // Feature value ( = / := ), with its unit split off.
    if (node.valueOp && node.value) {
      this.model.setAttrs(el.id, this.splitValueUnit(node.value));
      this.recordValueOperator(el, node.valueOp);
    }

    // Inline `connection c connect A to B` / `interface i connect A to B`.
    if (node.connMore !== undefined && node.connMore.length > 0 && node.connectSource !== undefined && node.connectTarget !== undefined) {
      // The list form of three or more ends (§8.2.2.13 NaryConnectorPart): each end becomes an owned end feature with a
      // reference subsetting to its part and its cross multiplicity stored, the shape an `end [m] x references a;` body
      // produces, so the end-by-end readings apply. `naryList` keeps the written form for the serializer.
      this.createNaryEnds(el, [
        { ref: node.connectSource, name: node.connSrcEnd, mult: node.connSrcMult },
        { ref: node.connectTarget, name: node.connTgtEnd, mult: node.connTgtMult },
        ...node.connMore.map((m) => ({ ref: m.ref, name: m.endName, mult: m.mult })),
      ], node);
    } else if (node.connectSource !== undefined || node.connectTarget !== undefined) {
      const srcRef = node.connectSource;
      const tgtRef = node.connectTarget;
      const patch: Record<string, AttrValue> = {};
      if (srcRef) patch.sourceRef = srcRef;
      if (tgtRef) patch.targetRef = tgtRef;
      // `connect sender ::> a.p to receiver ::> b.q` (§8.2.2.13 ConnectorEnd):
      // the definition end each related feature redefines, by name.
      if (node.connSrcEnd) patch.sourceEndName = unquoteName(node.connSrcEnd) ?? node.connSrcEnd;
      if (node.connTgtEnd) patch.targetEndName = unquoteName(node.connTgtEnd) ?? node.connTgtEnd;
      // The cross multiplicity written on an end (`connect [2] a to [1] b`, §7.13.2), stored as written.
      const srcMult = readableMultiplicities(node.connSrcMult);
      const tgtMult = readableMultiplicities(node.connTgtMult);
      if (srcMult.length) patch.sourceCrossMult = srcMult[srcMult.length - 1]!;
      if (tgtMult.length) patch.targetCrossMult = tgtMult[tgtMult.length - 1]!;
      this.connectEndTexts.set(el.id, { source: srcRef, target: tgtRef });
      this.model.update(el.id, { source: [], target: [], attrs: patch });
      this.deferEnds(el.id, srcRef, tgtRef, node, 'ref/unresolved-connection-end', (r) => `Unresolved connection end '${r}'`);
    }

    if (node.ctrlNamed) this.mapNamedBody(node.ctrlNamed, el.id);
    if (branches !== undefined) this.mapIfBodies(branches, el);
    // Body members (walked in document order → single-pass resolution).
    if (node.body) {
      for (const m of node.body.members) this.mapMember(m, el.id);
      // The trailing expression of a constraint/calculation body. It is always
      // written; if it turns out to be the residue of a faulted member the
      // `Body` rule swallowed, `markUnparsedResidue` moves it to that
      // declaration — but only once it has somewhere honest to put it.
      if (node.body.expr) {
        this.model.setAttrs(el.id, { expression: exprText(node.body.expr) });
        this.noteResidueOfFault(node.body.expr, el.id);
      }
    }
  }

  /**
   * Record HOW a value was written, beside the value itself: `:=` (an initial
   * value) as `initialValue`, and `default` (`default = 1.0`, `default := 1.0`,
   * `default 1.0`) as `defaultValue`.
   *
   * The two are different statements in KerML, and the second is the one the
   * semantics reads. `attribute load = 1.0` BINDS load for every instance of
   * the type that owns it — a redefinition that gives it another value is a
   * contradiction — while `attribute load default = 1.0` is overridable: a
   * redefinition's value replaces it in its own context. The mapper used to
   * drop `default`, so the two spellings mapped to one element and no surface
   * could tell an overridable default from a binding. Nothing is recorded for
   * a plain `=`, so a model without either keeps exactly its old attributes.
   */
  private recordValueOperator(el: ElementRecord, op: string): void {
    const attrs: Record<string, AttrValue> = {};
    if (op === ':=' || op.endsWith(':=')) attrs.initialValue = true;
    if (op.startsWith('default')) attrs.defaultValue = true;
    if (Object.keys(attrs).length > 0) this.model.setAttrs(el.id, attrs);
  }

  /**
   * A feature value with its unit split off, in the shape `attrs` stores:
   * `value` (number / boolean / verbatim expression text), `unit` when the
   * value's TOP node is a bracket expression, and `valueText` beside a number
   * whose written form `String(value)` would not reproduce.
   *
   * Only the outermost bracket is a unit annotation on the value: `18.5 [kg]`,
   * `(1 + 2) [m]`, `num#(1) [mRef.mRefs#(1)]`. A bracket deeper in the tree
   * (`229835/900 [K]`, `2 * 3 [kg]`) is part of the expression and stays in
   * its verbatim text, exactly as the notation reads it. A sign in front of the
   * bracket (`-5 [m]`, a UnaryExpr over the BracketExpr because the bracket
   * binds tighter) folds under the same bare-number guard as `mapValue`.
   */
  private splitValueUnit(
    expr: Expression,
  ): { value: string | number | boolean; unit?: string; valueText?: string } {
    // Every value written after `=`, whatever declares it.
    if (/(?:^|[(,=])\s*all\s+[A-Za-z_'$]/.test(cstText(expr))) this.sayKept(expr, '= all', 'every instance of a type as a value (a KerML extent expression); no check works it out, so the value counts as not known');
    if (expr.$type === 'BracketExpr') {
      const value = this.mapValue(expr.base);
      const unit = this.unitOf(expr);
      return { value, ...(unit ? { unit } : {}), ...valueTextFor(expr.base, value) };
    }
    if (
      expr.$type === 'UnaryExpr' &&
      (expr.op === '-' || expr.op === '+') &&
      expr.operand?.$type === 'BracketExpr' &&
      expr.operand.base.$type === 'NumberLiteral' &&
      /^[0-9]/.test(expr.operand.base.$cstNode?.text ?? '')
    ) {
      const magnitude = expr.operand.base.value;
      const value = expr.op === '-' ? -magnitude : magnitude;
      // The lexeme is the sign plus the base's own text (`-2.50`): the
      // UnaryExpr's text would carry the bracket. Kept under the same guard as
      // `valueTextFor` — only while it still denotes the number.
      const lexeme = expr.op + (expr.operand.base.$cstNode?.text ?? '').trim();
      const unit = this.unitOf(expr.operand);
      return {
        value,
        ...(unit ? { unit } : {}),
        valueText: lexeme !== String(value) && Number(lexeme) === value ? lexeme : undefined,
      };
    }
    const value = this.mapValue(expr);
    return { value, ...valueTextFor(expr, value) };
  }

  /**
   * The unit a bracket expression annotates its base with, as `attrs.unit`
   * spells it. A reference (`kg`, `SI::kg`, `'in'`, `SI::'watt hour'`) is
   * unquoted; any other operand (`m/s`, `W*h`, `mRef.mRefs#(1)`) is its source
   * text with whitespace removed, so `[m / s]` and `[m/s]` are one unit. When
   * the lexer skipped a character inside the bracket (`[m²]`), the AST has lost
   * it and the unit is the SOURCE slice between the brackets instead.
   *
   * Returns '' (no unit) when the bracket has no operand: `= 5 []`, `= 5 [;`,
   * `= 5 [initial]` are routine mid-edit states that the parser recovers from
   * with `arg` unset, and the parse error is the whole report — a mapper that
   * dereferenced the missing operand cost the agent the entire file as an
   * internal error instead of one positioned diagnostic.
   */
  private unitOf(bracket: BracketExpr): string {
    const cst = bracket.$cstNode;
    if (cst && this.lexerErrorOffsets.some((o) => o >= cst.offset && o < cst.end)) {
      const open = this.source.indexOf('[', bracket.base.$cstNode?.end ?? cst.offset);
      const close = cst.end - 1;
      if (open !== -1 && open < close && this.source[close] === ']') {
        const sliced = this.source.slice(open + 1, close).trim();
        if (sliced) return sliced;
      }
    }
    const arg = bracket.arg as Expression | undefined;
    if (!arg) return '';
    return unitTextOf(arg.$type === 'RefExpr' ? arg.ref : exprText(arg));
  }

  /** Map a single value expression to the legacy primitive-or-verbatim form. */
  private mapValue(expr: Expression): string | number | boolean {
    switch (expr.$type) {
      case 'NumberLiteral':
        return expr.value;
      case 'BracketExpr':
        // A bracket that is not the top of a feature value is part of the
        // expression (`2 * 3 [kg]`); it is kept as the notation reads it.
        return exprText(expr);
      case 'BoolLiteral':
        return expr.value === 'true';
      case 'StringLiteral':
        // The legacy parser kept the quotes so the value round-trips; the raw
        // CST text is exactly that quoted literal.
        return expr.$cstNode?.text ?? JSON.stringify(expr.value);
      case 'UnaryExpr':
        // The NUMBER terminal is unsigned and the sign is a unary operator, so
        // `-2.50` arrives here rather than as a NumberLiteral. It still denotes
        // a number, and the query engine and the export contract expect one.
        // Only a sign directly on a bare number folds: parentheses are
        // transparent in the AST, so `-(2)` also has a NumberLiteral operand,
        // and the digit-start test on the operand's own text is what keeps it
        // (and `-x`, `--2`, `not true`, `~x`) an expression string.
        // The operand is optional in practice: a dangling `= -;` is parsed
        // with recovery and reaches here with no operand, and must fall
        // through to the verbatim text like any other malformed value.
        if (
          (expr.op === '-' || expr.op === '+') &&
          expr.operand?.$type === 'NumberLiteral' &&
          /^[0-9]/.test(expr.operand.$cstNode?.text ?? '')
        ) {
          return expr.op === '-' ? -expr.operand.value : expr.operand.value;
        }
        return exprText(expr);
      default:
        return exprText(expr);
    }
  }

  /* ───────────────────────── specialization ────────────────────────────── */

  private applySpecialization(el: ElementRecord, spec: Specialization): void {
    const op = normalizeSpecOp(spec.op);
    // SysML v2 §7.13.2 (l.4955-4970): "Only end features may have cross subsetting relationships". The relationship is still
    // read (nothing is dropped), but a cross feature on anything else is ill-formed and said so.
    if (op === '=>' && el.attrs.isEnd !== true) {
      this.warn(
        `\`${spec.op}\` (a cross subsetting) is written on ${el.declaredName ?? 'a feature'}, which is not an end feature; only end features may have one (§7.13.2).`,
        spec,
        'mapper/cross-subsetting-non-end',
      );
    }
    const turned = conjugatedTypes(spec, this.source);
    // The element's own `~` is of all its types; where they differ (`port p : D, ~E;`), each typing keeps its own beside it.
    const typed = this.typingTildes.get(el.id);
    if (op === ':') this.typingTildes.set(el.id, { first: typed?.first ?? turned[0] === true, mixed: typed?.mixed === true || turned.some((t) => t !== (typed?.first ?? turned[0])) });
    if ((op !== ':' || typed === undefined) && turned[0] === true) this.model.setAttrs(el.id, { conjugated: true });
    // RECORD, do not resolve. What a name denotes depends on the finished
    // namespace — inherited members included — which does not exist until the
    // whole file has been mapped. `resolveDeferredRefs` decides, in declaration
    // order, once. (The scope is read there too, because error recovery may
    // still move this declaration.)
    spec.types.forEach((ref, i) => {
      this.deferredSpecs.push({ elementId: el.id, op, ref, node: spec, ...(op === ':' ? { conjugated: turned[i] === true } : {}) });
    });
  }
}

/** Which of a clause's names have a `~` before them; the grammar keeps the first one's. */
function conjugatedTypes(spec: Specialization, source: string): boolean[] {
  if (spec.types.length < 2) return spec.types.map(() => spec.conjugated === true);
  const names = spec.$cstNode ? GrammarUtils.findNodesForProperty(spec.$cstNode, 'types') : [];
  return spec.types.map((_, i) => {
    if (i === 0 || names.length !== spec.types.length) return spec.conjugated === true;
    const between = source.slice(names[i - 1]!.end, names[i]!.offset);
    return between.replace(/\/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').includes('~');
  });
}

/** One token's span as Chevrotain reports it (`endOffset` is INCLUSIVE). */
interface TokenSpan {
  startOffset: number;
  endOffset?: number;
  image?: string;
}

/**
 * What a faulted parse hands the recovery passes: the source, the offset of
 * the first fault (re-homing's gate), and the two token offsets of EVERY parser
 * error — where the residue text starts and where the parser stopped.
 */
interface Fault {
  text: string;
  offset: number;
  errors: ReadonlyArray<{ tokenOffset: number; previousToken?: TokenSpan }>;
}

/** One `:`/`:>`/`:>>`/`::>` written in the source, awaiting resolution. */
interface DeferredSpec {
  elementId: ElementId;
  /** Canonical operator: `:` | `:>` | `:>>` | `::>` | `=>` (a cross subsetting, written `crosses` or `=>`). */
  op: string;
  /** The name as written. */
  ref: string;
  /** A typing's own `~`. */
  conjugated?: boolean;
  /** The declaration it was written in — for the diagnostic position. */
  node: AstNode;
  /** The relationship created for it, once bound (retargeted on re-decision). */
  relId?: ElementId;
  /** The element it currently denotes, once bound. */
  targetId?: ElementId;
}

/** A warning that is only emitted if its reference is still unresolved at the end. */
interface PendingWarning {
  elementId: ElementId;
  attr: string;
  ref: string;
  message: string;
  code: string;
  node: AstNode;
  /** Retract when the attr no longer holds THIS ref (vs. merely being empty). */
  retractOnRef: boolean;
  /**
   * Decide emission from what actually FAILED, rather than from `attrs[attr]`.
   *
   * The slot test is only sound when the slot is this warning's own. Several
   * endpoint names share ONE slot — a multi-endpoint `dependency a, missing to
   * b` keeps only `a` in `sourceRef`, and `part x : Gone1, Gone2;` overwrites
   * `typeRef` — so the slot test named the endpoint that RESOLVED and stayed
   * silent about the one that did not. Sites with a shared slot pass a
   * predicate that re-asks the real question about THIS name.
   */
  survives?: () => boolean;
}

/** Specialization-family relationship metaclass for a canonical operator. */
function relClassForOp(op: string, definitionOwner: boolean): string {
  if (op === ':') return 'FeatureTyping';
  if (op === ':>>') return 'Redefinition';
  if (op === '::>') return 'ReferenceSubsetting';
  if (op === '=>') return 'CrossSubsetting';
  return definitionOwner ? 'Subclassification' : 'Subsetting';
}

/** Normalize a SpecOp (operator or keyword spelling) to the canonical operator. */
function normalizeSpecOp(op: string): string {
  switch (op) {
    case 'specializes':
    case 'subsets':
      return ':>';
    case 'redefines':
      return ':>>';
    case 'references':
      return '::>';
    case 'crosses':
      return '=>';
    case 'definedby':
      return ':';
    default:
      return op; // already one of ':' ':>' ':>>' '::>' '=>'
  }
}

/**
 * Is this member of a negated clause's body one the negation leaves standing, so the clause is read as the plain
 * clause over `not (expr)` with the member mapped as the positive clause maps it (`assert constraint c { attribute y =
 * 2.0; not (load > y) }`)? A `comment`, a `doc`, a bare block comment or an annotation (`@M`) means nothing a reader
 * judges. An attribute usage with a `=` value or none, typed at most, is a feature of the clause that holds whatever its
 * result is: only the result expression is negated. A textual representation that carries text in a language, with no
 * name of its own, is mapped as the positive clause maps it too: it is text about the clause, not the clause's
 * expression. Anything else is refused: a nested constraint, requirement, part or calc (what a clause nested under
 * `not` states is unsettled), a `default` or `:=` value (its interplay with decision 14 under the negation is
 * unsettled), a NAMED textual representation (it declares a name under the negation, and what a name declared under
 * `not` denotes is unsettled), and any prefix, subsetting, redefinition, multiplicity or body of the attribute's own.
 */
function negationKeepsMember(m: Member): boolean {
  switch (m.$type) {
    case 'Doc':
    case 'Comment':
    case 'Annotation':
      return true;
    case 'TextualRep': {
      const tr = m as TextualRepNode;
      return tr.name === undefined;
    }
    case 'Definition': {
      const d = m as Definition;
      return (
        d.keyword === 'attribute' &&
        !d.isDef &&
        !d.isSufficient &&
        d.succession === undefined &&
        d.prefixes.length === 0 &&
        d.prefixMeta.length === 0 &&
        d.modifiers.length === 0 &&
        d.preMult.length === 0 &&
        d.multiplicity.length === 0 &&
        d.specializations.every((s) => !s.conjugated && s.types.length === 1 && normalizeSpecOp(s.op) === ':') &&
        (d.valueOp === undefined || d.valueOp === '=') &&
        d.body === undefined &&
        d.via === undefined &&
        d.ofPayload === undefined &&
        d.flowFrom === undefined &&
        d.connectSource === undefined &&
        d.sendTarget === undefined &&
        d.ctrl === undefined
      );
    }
    default:
      return false;
  }
}

/* ───────────────────────────── public entry ─────────────────────────────── */

/** What has no result, so that a name at the end of its body is a declaration. */
const OF_NO_RESULT: ReadonlySet<string> = new Set(['enum', 'part', 'item', 'attribute', 'port', 'occurrence', 'connection', 'interface', 'allocation', 'metadata']);

/** Is `node` a part of a statement that `next` goes on with, as the grammar cuts it: `accept S` `then on;`, `action a` `send x;`? */
function endedByTheNext(node: AstNode, next: AstNode | undefined, source: string): boolean {
  if (next?.$cstNode === undefined) return false;
  const head = source.slice(node.$cstNode!.offset, node.$cstNode!.end);
  const then = /^\w*/.exec(source.slice(next.$cstNode.offset))![0];
  // Both are told on their own: `parallel` is of a state alone, and an `entry` that nothing ends is beyond the grammar.
  if (then === 'parallel' || head.trim() === 'entry') return true;
  if (/^(?:(?:public|private|protected)\s+)?accept\b/.test(head)) return then === 'then';
  if (/^(?:then\s+)?(?:#?[\w:.]+\s+)*?action\b/.test(head)) return /^(?:send|accept|assign|if|while|loop|for|terminate)$/.test(then);
  return /^frame$/.test(head.trim()) && then === 'concern';
}

/**
 * Parse SysML v2 textual notation into a {@link Model} with diagnostics, using
 * the Langium grammar + this AST->Model mapper. Drop-in replacement for the
 * legacy `parseModel`: identical {@link ParseResult} contract.
 */
export function astToModel(text: string): ParseResult {
  const { ast, lexerErrors, parserErrors } = parseDocument(text);
  const mapper = new Mapper();
  mapper.source = text;
  mapper.lexerErrorOffsets = lexerErrors
    .map((e) => e.offset)
    .filter((o): o is number => typeof o === 'number');

  // Map Chevrotain lexer diagnostics. `offset`/`length` give an exact span.
  for (const e of lexerErrors) {
    const line = e.line ?? 1;
    const column = e.column ?? 1;
    const offset = e.offset ?? 0;
    const length = e.length ?? 1;
    const found = text.slice(offset, offset + length) || undefined;
    const code = /unterminated|unclosed/i.test(e.message)
      ? 'lexer/unterminated-string'
      : 'lexer/illegal-char';
    mapper.diagnostics.push({
      message: e.message,
      line,
      column,
      severity: 'error',
      source: 'lexer',
      code,
      ...(found ? { found } : {}),
      hint: renderHint(code, { found }),
      range: {
        start: { line, column, offset },
        end: { line, column: column + length, offset: offset + length },
      },
    });
  }

  // What this tool is known not to read is refused by its name, ahead of the parser's word on the token it met.
  // Where the parser stopped FIRST: a later error is mostly an artefact of that one, and would name a sound statement.
  const stopped = parserErrors.map((e) => e.token?.startOffset).filter((o): o is number => Number.isFinite(o));
  const first = stopped.length > 0 ? [Math.min(...stopped)] : [];
  for (const n of notationsAt(text, first)) {
    const code = 'mapper/notation-not-read';
    const before = text.slice(0, n.offset);
    const line = before.split('\n').length;
    const column = n.offset - (before.lastIndexOf('\n') + 1) + 1;
    mapper.diagnostics.push({
      message: `\`${n.found}\` is not read: ${n.why}.`,
      line,
      column,
      severity: 'error',
      source: 'mapper',
      code,
      found: n.found,
      hint: renderHint(code, { found: n.found }),
      range: { start: { line, column, offset: n.offset }, end: { line, column: column + n.length, offset: n.offset + n.length } },
    });
  }

  // Map Chevrotain parser diagnostics. The exception CLASS carries what the
  // message only says in prose, so it becomes the stable `code`; `expected`
  // and `found` are recovered so an agent does not have to parse English.
  // An unterminated delimiter makes every later parse error an artefact of the
  // delimiter, so report the delimiter itself and suppress the cascade. Without
  // this the agent gets four messages about tokens inside its own prose and none
  // that mentions the comment it forgot to close.
  const unterminated = findUnterminatedDelimiter(text);
  if (unterminated) {
    const code =
      unterminated.kind === 'comment' ? 'lexer/unterminated-comment' : 'lexer/unterminated-string';
    mapper.diagnostics.length = 0;
    mapper.diagnostics.push({
      message:
        unterminated.kind === 'comment'
          ? 'Unterminated block comment: this /* is never closed.'
          : 'Unterminated string literal: this quote is never closed before the end of the line.',
      line: unterminated.line,
      column: unterminated.column,
      severity: 'error',
      source: 'lexer',
      code,
      found: unterminated.found,
      hint: renderHint(code, { found: unterminated.found }),
      range: {
        start: { line: unterminated.line, column: unterminated.column, offset: unterminated.offset },
        end: {
          line: unterminated.line,
          column: unterminated.column + unterminated.found.length,
          offset: unterminated.offset + unterminated.found.length,
        },
      },
    });
    mapper.run(ast.members ?? []);
    return {
      model: mapper.model,
      diagnostics: mapper.diagnostics,
      ranges: mapper.ranges,
      deferredSpecializationWarnings: mapper.deferredSpecializationWarnings,
    };
  }

  const eof = eofPos(text);
  // "Expecting end of file but found X" is only meaningful when the parse
  // OTHERWISE succeeded. After an earlier error the parser has already bailed
  // mid-declaration, so the leftover text is an artefact of that error, not an
  // independent one — reporting it sends the agent to fix a brace that is fine.
  const meaningfulParserErrors =
    parserErrors.length > 1
      ? parserErrors.filter((e) => e.name !== 'NotAllInputParsedException')
      : parserErrors;
  // `attribute class;`: one sentence of the word in place of what the parser made of it.
  const inPlaceOfNames = keywordsAsNames(text);
  for (const k of inPlaceOfNames) mapper.sayKeyword(k, parserErrors.length > 0 ? 'error' : 'warning');
  const ofAKeyword = (offset: number | undefined): boolean => inPlaceOfNames.some((k) => k.offset === offset);
  const others = (meaningfulParserErrors.length > 0 ? meaningfulParserErrors : parserErrors).filter(
    (e) => !ofAKeyword(e.token?.startOffset) && !ofAKeyword((e as { previousToken?: TokenSpan }).previousToken?.startOffset),
  );
  for (const e of others) {
    const tok = e.token;
    const code = codeForParserError(e.name);
    const expected = expectedFromMessage(e.message);
    // Chevrotain's EOF token has an empty image and NaN positions; report the
    // end of the file rather than propagating NaN to the agent.
    const atEof =
      tok === undefined ||
      !Number.isFinite(tok.startLine ?? NaN) ||
      (tok.image ?? '') === '';
    const rawFound = tok?.image ?? foundFromMessage(e.message);
    const foundToken = atEof ? '<end of file>' : rawFound;
    // Chevrotain reports where parsing STOPPED, which for a misspelled or
    // misordered keyword is one token past the mistake. Refine using the
    // previous token so the diagnostic names what the agent actually wrote.
    const srcLines = text.split('\n');
    const refined = atEof
      ? undefined
      : refineParserError(
          code,
          rawFound,
          (e as { previousToken?: { image?: string } }).previousToken?.image,
          srcLines[(tok?.startLine ?? 1) - 1],
          {
            ...(tokenTypeName(tok) ? { found: tokenTypeName(tok) } : {}),
            ...(tokenTypeName((e as { previousToken?: unknown }).previousToken)
              ? { previous: tokenTypeName((e as { previousToken?: unknown }).previousToken) }
              : {}),
          },
        );
    const found = refined?.found ?? foundToken;
    const line = atEof ? eof.line : (tok?.startLine ?? 1);
    const column = atEof ? eof.column : (tok?.startColumn ?? 1);
    const offset = atEof ? eof.offset : (tok?.startOffset ?? 0);
    mapper.diagnostics.push({
      message: e.message,
      line,
      column,
      severity: 'error',
      source: 'parser',
      code: refined?.code ?? code,
      ...(expected.length > 0 ? { expected } : {}),
      ...(found ? { found } : {}),
      hint: renderHint(refined?.code ?? code, { found, expected }),
      range: {
        start: { line, column, offset },
        end: atEof
          ? { line, column, offset }
          : {
              line: Number.isFinite(tok?.endLine ?? NaN) ? (tok?.endLine as number) : line,
              // Chevrotain end positions are INCLUSIVE; the contract's are exclusive.
              column: (Number.isFinite(tok?.endColumn ?? NaN) ? (tok?.endColumn as number) : column) + 1,
              offset: (Number.isFinite(tok?.endOffset ?? NaN) ? (tok?.endOffset as number) : offset) + 1,
            },
      },
    });
  }

  // Recovery may have parsed declarations after the first fault one scope
  // out; the mapper re-homes them from the brace structure before resolving.
  const firstFault = parserErrors
    .map((e) => e.token?.startOffset)
    .filter((o): o is number => typeof o === 'number' && Number.isFinite(o))
    .sort((a, b) => a - b)[0];
  // Each error's own token pair travels with it: `previousToken` is where the
  // faulty declaration's text begins (the parser stops one token PAST the
  // mistake), which is the only handle on the text recovery skipped —
  // `resyncedTokens` is always empty.
  if (parserErrors.length === 0) mapper.sayUnended(ast);
  const faultErrors = parserErrors
    .map((e) => ({
      tokenOffset: e.token?.startOffset,
      previousToken: (e as { previousToken?: TokenSpan }).previousToken,
    }))
    .filter(
      (e): e is { tokenOffset: number; previousToken: TokenSpan | undefined } =>
        typeof e.tokenOffset === 'number' && Number.isFinite(e.tokenOffset),
    );
  // Every property the parser set is tracked for a read; a clean parse whose mapping leaves one unread has dropped a
  // piece of the author's text, and says so (no silent drop). A file with parse errors is already loud, and recovery
  // leaves partial nodes behind, so it is not asked.
  const tracker = lexerErrors.length === 0 && parserErrors.length === 0 ? trackReads(ast) : undefined;
  mapper.run(
    ast.members ?? [],
    firstFault === undefined ? undefined : { text, offset: firstFault, errors: faultErrors },
  );
  if (tracker !== undefined) mapper.reportUnread(tracker.unread());
  return {
    model: mapper.model,
    diagnostics: mapper.diagnostics,
    ranges: mapper.ranges,
    deferredSpecializationWarnings: mapper.deferredSpecializationWarnings,
  };
}


/** The parse finding a finding {@link retractResolvedSpecializationWarnings} rewrote stands for. */
export const replacedParseDiagnostic = new WeakMap<ParseDiagnostic, ParseDiagnostic>();

/**
 * Drop "Unresolved reference" warnings whose reference the LIBRARY BINDER has
 * since resolved.
 *
 * Call after `resolveTypeReferences`. A warning is retracted only when the
 * attribute that held the unresolved name is gone — i.e. the binder actually
 * bound it — so a genuinely unresolvable name keeps its warning. Mutates and
 * returns `diagnostics`' filtered copy; the parse result itself is untouched.
 */
export function retractResolvedSpecializationWarnings(
  model: Model,
  result: ParseResult,
): ParseDiagnostic[] {
  const stale = new Set<ParseDiagnostic>();
  const followed = new Map<ParseDiagnostic, ParseDiagnostic>();
  for (const w of result.deferredSpecializationWarnings) {
    const el = model.get(w.elementId);
    if (!el) continue;
    const v = el.attrs[w.attr];
    // Still unresolved while the attribute holds the name. An ARRAY attribute
    // (`specializes`) holds several, so "the attribute is gone" would keep
    // three warnings alive because one of the three names is still broken.
    const held =
      v !== undefined &&
      (w.ref === undefined
        ? true
        : Array.isArray(v)
          ? v.includes(w.ref)
          : typeof v === 'string'
            ? v === w.ref
            : true);
    if (!held) {
      stale.add(w.diagnostic);
      continue;
    }
    // The binder leaves some names as text that do name something once the library is there: a feature a general has from it
    // (`item :>> shape`, `:>> length = 5 [m]`), or a general's own nameless one. They are found, so nothing is wrong with them.
    // An end of a connector that no check follows is said, as an info.
    // A dependency's slot holds its first name only and cannot answer for the others, so it is left alone (`ref` is unset).
    if (!model.hasLibrary || w.ref === undefined) continue;
    const refs = [w.ref];
    const end = w.attr === 'sourceRef' || w.attr === 'targetRef';
    const found = (ref: string): boolean =>
      w.attr === 'redefines'
        ? resolveRedefinedFeature(model, ref, el.id, el.ownerId) !== undefined || inheritsNamed(model, el, ref)
        : resolveFullName(model, ref, el.ownerId, { exclude: el.id, current: true }) !== undefined || (end && namesPayload(model, el, ref));
    if (!['redefines', 'references', 'specializes', 'sourceRef', 'targetRef'].includes(w.attr) || !refs.every(found)) continue;
    if (end) {
      followed.set(w.diagnostic, { ...w.diagnostic, severity: 'info', code: 'mapper/kept-as-written', message: `\`${refs.join(', ')}\` is a feature the standard library gives; no check follows a connection to it.`, hint: renderHint('mapper/kept-as-written', { found: refs.join(', ') }) });
      replacedParseDiagnostic.set(followed.get(w.diagnostic)!, w.diagnostic);
    } else stale.add(w.diagnostic);
  }
  return stale.size === 0 && followed.size === 0 ? result.diagnostics : result.diagnostics.filter((d) => !stale.has(d)).map((d) => followed.get(d) ?? d);
}
