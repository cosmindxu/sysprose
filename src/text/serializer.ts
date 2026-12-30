/**
 * Serializer: {@link Model} → SysML v2 textual notation.
 *
 * Output is designed to be **re-parseable** by {@link parseModel}: keywords come
 * from {@link TEXTUAL_KEYWORD}, specialization operators from
 * {@link SPECIALIZATION_OPERATOR}, and cross-references are emitted as the
 * shortest scope-relative path that {@link parseModel} resolves back to the same
 * element (falling back to a fully-qualified `::` name when the target is not a
 * descendant of the reference's owning scope).
 *
 * Containment is rendered as nested `{ … }` bodies; a feature's specialization
 * relationships (typing/subsetting/redefinition) are rendered inline on its
 * declaration line, while endpoint-bearing usages (connections, transitions,
 * satisfy/allocate, successions) are rendered as their own statements.
 */

import { qualifiedSegments, statementSubject } from '@core/index';
import {
  Model,
  TEXTUAL_KEYWORD,
  isControlNode,
  isDefinition,
  isMembership,
  isRelationship,
  isRequirement,
  isSpecialization,
  isTypingSpecialization,
  type ChangeEvent,
  type ElementId,
  type ElementRecord,
} from '@core/index';
import { childNamed, definitionNotPackage, endCopyProto, findTypeFeature, leavesOutOverride, redefinitionNameIsOrderDependent, resolveFullName, resolveRedefinedFeature, sharesLineWithSibling, type ResolveFullNameOptions } from '@semantics/bind';
import { refSegments } from '@core/names';
import { escaped } from '@core/strings';
import { NAME } from '@semantics/expression-tokens';
import { effectiveNameOf, redefinedClosure } from '@semantics/inheritance';
import { isKindOf } from '@semantics/metaclasses';
import { settleInheritedEnds } from './langium/map-to-model';
import { generalizationsWithImplicit } from '@semantics/featuring';
import { resolveInherited, resolveMember } from '@semantics/resolve-names';
import { UnwritableNoteBodyError, isWritableNoteBody } from '@semantics/notes';
import { NOT_SAVED_MARK, type LineComments } from './langium/line-comments';
import { namesOne } from '@semantics/constraint-generals';
import { negatedClauseBody } from '@semantics/requirements';

const INDENT = '    ';

/**
 * Canonical declaration-prefix modifier order (KerML feature declaration).
 * Emitting flags in this fixed order makes serialization deterministic
 * regardless of how `attrs` was built — fixes review finding L1, whose output
 * order depended on `Object.keys` insertion order. Any additional `is*` flag not
 * listed here is still emitted (sorted, after these) so no modifier is dropped.
 */
const MODIFIER_ORDER: readonly string[] = [
  'isAbstract', 'isVariation', 'isReadonly', 'isDerived', 'isComposite',
  'isPortion', 'isVariant', 'isStandard', 'isRef', 'isConst',
  'isConstant', 'isVar', 'isMember', 'isIndividual', 'isSnapshot', 'isTimeslice', 'isEvent',
  'isEnd', 'isNonunique', 'isOrdered',
];
const KINDLESS_OCCURRENCE: readonly string[] = ['isIndividual', 'isSnapshot', 'isTimeslice', 'isEvent'];
const MODIFIER_ORDER_SET = new Set<string>(MODIFIER_ORDER);

/**
 * Thrown when a requirement reference cannot be written into the one-`Name`
 * slot that holds it.
 *
 * The sibling of {@link UnwritableNoteBodyError}, and for the same reason: the
 * alternative to refusing is a file that parses cleanly and means something
 * else. `verify 'A::B';` written unquoted becomes `verify A;` plus a second
 * statement `B;`, and the re-check is clean — the exact laundering the L6
 * ratchet exists to catch. Reaching this is an assertion failure, not a user
 * path: the mapper keeps the author's own lexeme, so every parsed model writes
 * a name the grammar can read back.
 */
export class UnwritableRequirementRefError extends Error {
  constructor(
    /** Relationship whose endpoint could not be written. */
    readonly elementId: string,
    /** The clause keyword the endpoint would have followed (`verify`). */
    readonly keyword: string,
    /** The text that is not one `Name`. */
    readonly text: string,
  ) {
    super(
      `Cannot serialize ${elementId}: "${text}" is not a single name, and ` +
        `\`${keyword} <name>;\` holds exactly one. Writing it would split one ` +
        'statement into two that name different elements.',
    );
    this.name = 'UnwritableRequirementRefError';
  }
}

/** Serialize an entire model to text (roots in declaration order). */
export function serializeModel(model: Model): string {
  return model
    .roots()
    .map((r) => serializeElement(model, r.id, 0))
    .join('\n\n');
}

/**
 * Thrown inside {@link serializeElement} when an end of a statement is reached by no name: the path to it goes
 * through an unnamed redefinition that {@link effectiveSegment} cannot spell (for a binding, connection, flow or
 * interface a member of its owner before it goes by its effective name, or it is the head of the path; for another
 * statement one declared by the name, or an earlier unnamed one; a redefined feature with no name), or a NAMED segment behind an earlier member of
 * its name ({@link EarlierMemberOfName}). The placeholder `«AttributeUsage»` the path would carry is no text a terminal
 * reads (`unexpected character`), and the end is lost on the next load whatever is written there.
 */
class NoNameReachesEnd extends Error {
  constructor(
    readonly elementId: ElementId,
    /** The path as the serializer would have written it, the placeholder in it. */
    readonly ref: string,
    /** The end is NAMED, but an earlier member of its owner goes by the name ({@link EarlierMemberOfName}). */
    readonly earlier = false,
  ) {
    super(`no name reaches ${ref}`);
    this.name = 'NoNameReachesEnd';
  }
}

/**
 * Thrown by {@link refTo} for a statement whose end is NAMED but is not the member of its owner the next load reads
 * the name as (a chain statement: the first that goes by it, `childNamed`; any other: the first one DECLARED by it): the
 * path would reopen on another feature with nothing said. {@link endpoint} turns it into {@link NoNameReachesEnd}.
 */
class EarlierMemberOfName extends Error {
  constructor(readonly ref: string) {
    super(`an earlier member goes by the name of ${ref}`);
    this.name = 'EarlierMemberOfName';
  }
}

/** The word a statement of this metaclass goes by in the note Save writes in its place. */
const STATEMENT_WORD: Record<string, string> = {
  BindingConnectorAsUsage: 'binding',
  ConnectionUsage: 'connection',
  Connector: 'connection',
  InterfaceUsage: 'interface',
  Flow: 'flow',
  FlowUsage: 'flow',
  Succession: 'succession',
  SuccessionFlow: 'succession',
  Allocation: 'allocation',
  Dependency: 'dependency',
  Disjoining: 'disjoining',
  Membership: 'alias',
  TransitionUsage: 'transition',
  TransitionFeature: 'transition',
  Satisfy: 'satisfy',
  Verify: 'verify',
  Refine: 'refine',
  Trace: 'trace',
  Derive: 'derive',
  Subsetting: 'specialization',
  Subclassification: 'specialization',
  Specialization: 'specialization',
  ReferenceSubsetting: 'specialization',
  CrossSubsetting: 'specialization',
  Redefinition: 'redefinition',
  FeatureTyping: 'typing',
};

/** What the note written in a statement's place starts with ({@link serializeElement}): a writer that cannot keep the text looks for it. */
export { NOT_SAVED_MARK };

/**
 * Serialize a single element (and its body) at the given indentation depth.
 *
 * A statement with an end that no name reaches ({@link NoNameReachesEnd}) is not written: Save writes a line
 * comment in its place that says so, so the file reopens without `unexpected character` and does not lose the
 * end unsaid. The text then parses to a model without that statement, so it is another model than the one on
 * screen, which the load health reads (`MeasuredText.rewritten`). Nothing else changes.
 */
export function serializeElement(model: Model, id: ElementId, indent = 0): string {
  const outer = leftOut;
  const mine = new Set<string>();
  leftOut = mine;
  try {
    const text = withLineComments(model.require(id), serializeElementOf(model, id, indent), indent);
    // A specialization written on the declaration's own line (`attribute w :> q.v`) that no name reaches is left out of the
    // line, and the note stands above it: the declaration and its body are kept.
    return mine.size === 0 ? text : [...mine].map((note) => `${INDENT.repeat(indent)}${note}`).join('\n') + `\n${text}`;
  } catch (err) {
    if (!(err instanceof NoNameReachesEnd) || err.elementId !== id) throw err;
    return `${INDENT.repeat(indent)}${notSavedNote(model.require(id).eClass, err)}`;
  } finally {
    leftOut = outer;
  }
}

/** The `//` comments kept beside a declaration (./langium/line-comments), written where they stood. */
function withLineComments(el: ElementRecord, text: string, indent: number): string {
  const c = el.attrs.lineComments as LineComments | undefined;
  if (c === undefined || c === null || typeof c !== 'object' || el.attrs.implicit === true) return text;
  const pad = INDENT.repeat(indent);
  const lines = (c.before ?? []).map((x) => pad + x);
  // One with no body left to hold them has them above it.
  if (!text.trimEnd().endsWith('}')) lines.push(...(c.end ?? []).map((x) => pad + x));
  if (text !== '') lines.push(typeof c.after === 'string' ? `${text} ${c.after}` : text);
  else if (typeof c.after === 'string') lines.push(pad + c.after);
  lines.push(...(c.tail ?? []).map((x) => pad + x));
  return lines.join('\n');
}

/** The notes of the inline specializations the declaration being written leaves out ({@link serializeElement}). */
let leftOut: Set<string> | undefined;

/** The comment Save writes in the place of a statement, or above a declaration, whose end no name reaches. */
function notSavedNote(eClass: string, err: NoNameReachesEnd): string {
  const word = STATEMENT_WORD[eClass] ?? 'statement';
  // One line: a name holding a line break must not end the comment and leave the rest to be read as code.
  const ref = err.ref.replace(/«([^»]*)»/g, '(unnamed $1)').replace(/\s+/g, ' ');
  return (
    `${NOT_SAVED_MARK}a ${word} whose end no name reaches (${ref}). ` +
    (err.earlier
      ? 'Rename the earlier member of its name, or move this one before it, to save it.'
      : 'Name the unnamed redefinition on its path to save it.')
  );
}

function serializeElementOf(model: Model, id: ElementId, indent: number): string {
  const el = model.require(id);
  const pad = INDENT.repeat(indent);

  // Implicit features (usage-scoped connector endpoints materialized by the
  // feature-chain resolver) have no textual declaration — they are re-derived on
  // parse and only referenced by the connector's path. `bodyMembers` already
  // filters them out of container bodies; this guards a DIRECT call on one so it
  // never leaks a spurious declaration.
  if (el.attrs.implicit === true) return '';

  // A FAULTED SAVE STAYS HONEST. When a declaration could not be parsed, the
  // mapper keeps its original source on the element (`unparsedText`): either
  // the residue of a syntax fault or a grammar-legal keyword this tool models
  // no metaclass for. Emitting that text verbatim — and NOTHING else, its
  // subtree included, so a body is not written twice — means the saved file
  // reproduces its own fault on re-parse. The alternative was silent laundering:
  // `blok def Vehicle;` came back as a clean `Vehicle;` and the corruption
  // became undetectable.
  const unparsed = el.attrs.unparsedText;
  if (typeof unparsed === 'string' && unparsed.trim() !== '') {
    return unparsed
      .split('\n')
      .map((line, i) => (i === 0 ? `${pad}${line}` : line))
      .join('\n');
  }

  // Annotations.
  const named = [...(el.declaredShortName !== undefined ? [`<${quoteName(el.declaredShortName)}>`] : []), ...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : [])];
  if (el.eClass === 'Documentation') {
    const name = named.map((n) => ` ${n}`).join('');
    return `${pad}doc${name}${localeOf(el.attrs.locale)} /* ${noteBody(el, 'body')} */`;
  }
  if (el.eClass === 'Comment') {
    // Grammar order: `comment (<short name>)? (name)? ('about' A, B)? ('locale' STRING)? /* … */`.
    // The name goes through the same quoting rule as every other declared name
    // because the grammar's `Name` is only `ID | UNRESTRICTED_NAME | SoftKeyword`:
    // a name that is a HARD keyword (`part`, `comment`) or is not a plain
    // identifier (`my note`) does not parse back as a name at all — it becomes a
    // mismatched token and the rest of the line is swept into recovery. (Soft
    // keywords like `about` and `locale` are in `Name`, so Chevrotain resolves
    // those toward the name on its own; they are quoted only because
    // `RESERVED_WORDS` does not distinguish the two, which costs nothing.)
    //
    // The guards below test for PRESENCE, not truth: an empty locale is a
    // language tag the author wrote, and an empty name is a name the validator
    // reports as blank. Dropping either on save would launder the file exactly
    // the way the missing name/about/locale did.
    const parts = ['comment', ...named];
    const about = el.attrs.about;
    if (Array.isArray(about) && about.length) parts.push('about', about.map(String).join(', '));
    const locale = el.attrs.locale;
    if (typeof locale === 'string') parts.push('locale', quoteString(locale));
    parts.push(`/* ${noteBody(el, 'body')} */`);
    return `${pad}${parts.join(' ')}`;
  }
  if (el.eClass === 'TextualRepresentation') {
    const lang = el.attrs.language;
    if (typeof lang === 'string' && lang.length) {
      const repName = named.length > 0 ? `rep ${named.join(' ')} ` : '';
      return `${pad}${repName}language ${quoteString(lang)} /* ${noteBody(el, 'body')} */`;
    }
    return `${pad}/* ${noteBody(el, 'body')} */`;
  }

  // Imports.
  if (el.eClass === 'NamespaceImport' || el.eClass === 'MembershipImport') {
    const iv = el.attrs.visibility;
    const ivis = iv === 'public' || iv === 'private' || iv === 'protected' ? `${iv} ` : '';
    const filters = Array.isArray(el.attrs.filters)
      ? el.attrs.filters.map((f) => `[${String(f)}]`).join('')
      : '';
    return renderWithBody(model, el, indent, `${ivis}${el.attrs.isExpose === true ? 'expose' : 'import'} ${el.attrs.importAll === true && el.attrs.isExpose !== true ? 'all ' : ''}${importedText(model, el)}${filters}`);
  }

  // Endpoint-bearing statements. Connection/flow USAGES that carry no endpoints
  // (e.g. `flow f : T;`, `connection c : C;`) are plain features — they fall
  // through to the generic path (keyword `flow`/`connection`); routing them to
  // the connect/from…to statement forms would emit `connect  to ;` / `from  to`.
  if (
    (el.eClass === 'ConnectionUsage' || el.eClass === 'InterfaceUsage' || el.eClass === 'Connector') &&
    hasEndpoints(el, model)
  )
    return connectionLine(model, el, indent);
  if (el.eClass === 'Satisfy') return satisfyLine(model, el, pad);
  if (el.eClass === 'Verify') return verifyLine(model, el, pad);
  if (el.eClass === 'Refine') return refineLine(model, el, pad);
  if (el.eClass === 'Trace') return traceLine(model, el, pad);
  if (el.eClass === 'Derive') return deriveLine(model, el, pad);
  if (el.eClass === 'Allocation') return allocateLine(model, el, indent);
  if (el.eClass === 'Succession' || el.eClass === 'SuccessionFlow') return successionLine(model, el, indent);
  if (el.eClass === 'TransitionUsage' || el.eClass === 'TransitionFeature')
    return transitionLine(model, el, pad);
  if (el.eClass === 'Dependency') return dependencyLine(model, el, indent);
  if ((el.eClass === 'Flow' || el.eClass === 'FlowUsage') && hasEndpoints(el))
    return flowLine(model, el, indent);
  if (el.eClass === 'BindingConnectorAsUsage') return bindLine(model, el, indent);
  if (el.eClass === 'Disjoining') return disjoiningLine(model, el, pad);
  if (el.eClass === 'Membership') return aliasLine(model, el, indent);
  // Specialization-family relationship that cannot be inlined on its source's
  // declaration line (unresolved endpoint, or source ≠ owner): emit the KerML
  // relationship-statement form (`redefinition b :>> a;`) that re-parses to the
  // same element. Previously these fell through to the generic path — a
  // root-level dangling `subset a subsets b;` serialized as the bare eClass
  // `Subsetting;`, which re-parsed as a ReferenceUsage NAMED "Subsetting".
  if (isSpecialization(el.eClass)) return relationshipStmtLine(model, el, pad);
  if (isControlNode(el.eClass)) return controlNodeLine(model, el, indent);

  // Dedicated H17 statement forms (attribute- or eClass-dispatched). Each emits
  // the surface syntax the Langium grammar parses back into the same element;
  // these kinds otherwise fall through to the generic path, which would emit
  // their raw eClass (e.g. `AcceptActionUsage`) as a keyword — unparseable.
  if (el.attrs.actionKind !== undefined) return behaviorLine(model, el, indent);
  if (LOOPS.has(el.eClass) && !isDeclaredLoop(el))
    return loopLine(model, el, indent);
  if (el.eClass === 'IfActionUsage') return ifLine(model, el, indent);
  if (el.attrs.featureRole === 'return') return returnLine(model, el, indent);
  if (el.attrs.requirementRole !== undefined) return requirementClauseLine(model, el, indent);
  if (el.attrs.stateSubaction !== undefined) return stateBehaviorLine(model, el, indent);
  if (el.eClass === 'MetadataUsage' && el.attrs.annotation === true)
    return annotationLine(model, el, indent);

  // Generic node: header + optional body.
  return nodeWithBody(model, el, indent);
}

/* ────────────────────────────── headers ───────────────────────────────── */

const LOOPS = new Set(['WhileLoopActionUsage', 'ForLoopActionUsage']);

/** Is the loop written with the declaration of an action before it (`action a : T loop { … }`)? */
const isDeclaredLoop = (el: ElementRecord): boolean => LOOPS.has(el.eClass) && (el.declaredName !== undefined || el.declaredShortName !== undefined || el.attrs.loopDeclared === true);

/** Is the `if` written with the declaration of an action before it (`action a : T if c { … }`)? */
const isDeclaredIf = (el: ElementRecord): boolean => el.eClass === 'IfActionUsage' && (el.declaredName !== undefined || el.declaredShortName !== undefined || el.attrs.ifDeclared === true);

function keywordOf(el: ElementRecord): string {
  // `action a loop { … }`: a loop, or an `if`, with a declaration of its own is written as the action it is.
  if (LOOPS.has(el.eClass) || el.eClass === 'IfActionUsage') return 'action';
  return TEXTUAL_KEYWORD[el.eClass] ?? el.eClass;
}

/**
 * Quote a declared name that is not a bare identifier so it survives round-trip
 * (the inverse of the mapper's `unquoteName`). A name with spaces/specials or a
 * reserved literal like `true` would otherwise reparse as multiple elements or a
 * keyword. Plain identifiers pass through unchanged.
 */
const PLAIN_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Every reserved word in sysml.langium: Langium lexes each as a token that
// outranks ID, so an identifier-shaped name equal to any of these must be
// quoted or it reparses as a keyword. Quoting is always safe (all name
// positions accept the unrestricted `'…'` form).
const RESERVED_WORDS = new Set<string>([
  'about', 'abstract', 'accept', 'action', 'actor', 'alias', 'all', 'allocate',
  'allocation', 'analysis', 'and', 'as', 'assert', 'assign', 'assoc', 'association',
  'assume', 'attribute', 'behavior', 'bind', 'binding', 'bool', 'by', 'calc', 'case',
  'chains', 'class', 'classifier', 'comment', 'composite', 'concern', 'conjugates',
  'connect', 'connection', 'connector', 'const', 'constant', 'constraint', 'crosses',
  'datatype', 'decide', 'def', 'default', 'defined', 'dependency', 'derive', 'derived',
  'differences', 'disjoint', 'do', 'doc', 'else', 'end', 'entry', 'enum', 'event',
  'exhibit', 'exit', 'expr', 'false', 'feature', 'featured', 'filter', 'first', 'flow',
  'for', 'fork', 'frame', 'from', 'function', 'hastype', 'if', 'implies', 'import',
  'in', 'include', 'individual', 'initial', 'inout', 'interaction', 'interface', 'intersects',
  'inv', 'inverse', 'istype', 'item', 'join', 'language', 'library', 'locale', 'loop',
  'member', 'merge', 'message', 'meta', 'metaclass', 'metadata', 'multiplicity',
  'namespace', 'new', 'nonunique', 'not', 'null', 'objective', 'occurrence', 'of', 'or',
  'ordered', 'out', 'package', 'part', 'perform', 'port', 'portion', 'predicate',
  'private', 'protected', 'public', 'readonly', 'redefines', 'redefinition', 'ref',
  'references', 'refine', 'render', 'rendering', 'rep', 'require', 'requirement', 'return',
  'satisfy', 'send', 'snapshot', 'specializes', 'stakeholder', 'standard', 'state',
  'step', 'struct', 'subclassifier', 'subject', 'subset', 'subsets', 'subtype',
  'succession', 'terminate', 'then', 'timeslice', 'to', 'trace', 'transition', 'true', 'type',
  'typed', 'typing', 'unions', 'until', 'use', 'var', 'variant', 'variation',
  'verification', 'verify', 'via', 'view', 'viewpoint', 'while', 'xor',
]);
export function quoteName(name: string): string {
  if (PLAIN_IDENT.test(name) && !RESERVED_WORDS.has(name)) return name;
  return `'${escaped(name, "'")}'`;
}

/** What an import names, as written while that still reads what it imports, and else as the path to it: `Lib::Sub::*`. */
export function importedText(model: Model, el: ElementRecord): string {
  const written = attrStr(el, 'importedName');
  const target = el.target?.[0];
  if (target === undefined || !model.has(target) || unprintableRef(written)) return written;
  const stars = /(?:::\*+)+\s*$/.exec(written)?.[0].trim() ?? '';
  const accept = (hit: ElementRecord): boolean => !isRelationship(hit.eClass);
  const reads = (ref: string, scope: ElementId | null): ElementRecord | undefined => resolveFullName(model, ref, scope, { exclude: el.id, accept });
  const name = written.slice(0, written.length - (/(?:::\*+)+\s*$/.exec(written)?.[0].length ?? 0)).trim();
  const now = reads(name, el.ownerId);
  // The library an import names is found by its own search; and one that finds nothing where it did is written anew.
  if (now?.id === target || (now === undefined && model.require(target).attrs.isLibrary === true)) return written;
  // A bare name that only another import brings in would not outlive that one.
  const near = refTo(model, target, el.ownerId, reads);
  const home = model.require(target).ownerId;
  const path = /[.:]/.test(near) || home === null || model.ancestors(el.id).some((a) => a.id === home) ? near : qualifiedRef(model, target);
  return path === '' || reads(path, el.ownerId)?.id !== target ? written : `${path}${stars}`;
}

/**
 * Write a value as a grammar STRING (`"…"`).
 *
 * Every caller here has a value that came back OUT of a STRING terminal, so it
 * may already contain the characters that terminal is delimited by. The
 * terminal is `/"(\\.|[^"\\])*"/`, so a bare `"` or `\` inside the value ends
 * the string early or eats the next character; `language "a\"b"` used to save
 * as `language "a"b"` and the re-parse died on `lexer/unterminated-string`,
 * losing the rest of the file to recovery. `JSON.stringify` escapes exactly
 * what that terminal escapes — `"`, `\` and the control characters, which the
 * grammar reads back through the same `\\.` branch — so the value survives the
 * round trip byte for byte.
 */
function quoteString(value: string): string {
  return JSON.stringify(value);
}

function nameOf(el: ElementRecord): string {
  const n = el.declaredName ?? el.declaredShortName;
  return n !== undefined ? quoteName(n) : '';
}

/**
 * The name the author wrote for an implicit end copy (`attrs.endHead`, set where the mapper makes it), while the next
 * parse still reads it onto the copy's own line: a copy is named by the most specific feature it redefines (`N2` for
 * `bind Zb = M`), and that name can find another feature on the next open. A head the edit has since renamed away,
 * shadowed by a feature of the usage, or given a closer feature by a type, is dropped, and the copy goes by its own
 * name as before ({@link endCopyFeature}).
 */
function endHeadOf(model: Model, el: ElementRecord): string | undefined {
  const head = el.attrs.endHead;
  if (el.attrs.implicit !== true || typeof head !== 'string' || head === '') return undefined;
  const from = model.children(el.id).find((r) => r.eClass === 'Redefinition' && (r.source ?? [])[0] === el.id)?.target?.[0];
  if (from === undefined || !lineNames(model, from).has(head)) return undefined;
  const owner = el.ownerId === null ? undefined : model.get(el.ownerId);
  if (!owner) return undefined;
  if (model.children(owner.id).some((c) => c.id !== el.id && c.attrs.implicit !== true && (c.declaredName === head || c.declaredShortName === head))) {
    return undefined;
  }
  return endCopyFeature(model, owner, head)?.id === from ? head : undefined;
}

/** The name a path writes `el` by: the name the author wrote for an implicit end copy, else its own. */
function writtenName(model: Model, el: ElementRecord): string {
  const head = endHeadOf(model, el);
  return head !== undefined ? quoteName(head) : nameOf(el);
}

/** The owned cross feature of an end (§8.4.9.1), the one the mapper reads from `end e1_cross [m] ref e1 : T;`. */
function ownedCrossOf(model: Model, el: ElementRecord): ElementRecord | undefined {
  return model.children(el.id).find((c) => c.attrs.ownedCross === true && !isRelationship(c.eClass));
}

/** Build the declaration header (keyword, modifiers, name, specializations…). */
function header(model: Model, el: ElementRecord): string {
  const parts: string[] = framePrefix(model, el);

  // Declaration prefixes in grammar order (Definition rule): succession marker,
  // prefix metadata, visibility, then direction / modifier flags, then keyword.

  // Succession-chain marker (`first` / `then`).
  parts.push(...successionPrefix(model, el));

  // Prefix metadata annotations (`#Safety`).
  const meta = el.attrs.metadata;
  // On an end the tag stands after `end` (`end #cause x : T;`, §7.27.4), below.
  if (Array.isArray(meta) && el.attrs.isEnd !== true) for (const m of meta) parts.push(`#${String(m)}`);

  // Visibility keyword (`public` / `private` / `protected`).
  const vis = el.attrs.visibility;
  if (vis === 'public' || vis === 'private' || vis === 'protected') parts.push(String(vis));

  // Direction prefix (ports / directed features).
  const dir = el.attrs.direction;
  if (dir === 'in' || dir === 'out' || dir === 'inout') parts.push(String(dir));

  // Modifier flags (isAbstract → abstract, …) in a fixed canonical order so the
  // output is deterministic (fixes L1). Any additional is*-flag is emitted
  // afterwards, sorted, so none is ever dropped.
  // `individual x : I;`, `snapshot s;`, `event e;` (§8.2.2.9 IndividualUsage, PortionUsage, EventOccurrenceUsage): the word stands
  // where the kind keyword does, and a `ref` before it only where one was written.
  const kindlessOccurrence = el.eClass === 'ReferenceUsage' && KINDLESS_OCCURRENCE.some((k) => el.attrs[k] === true);
  for (const k of MODIFIER_ORDER) {
    // A ReferenceUsage's keyword is already `ref`; don't also emit the isRef flag
    // (would produce `ref ref x`, which reparses to the same element but ugly).
    if (k === 'isRef' && el.eClass === 'ReferenceUsage' && !kindlessOccurrence) continue;
    if (el.attrs[k] === true) parts.push(k.slice(2).toLowerCase());
    // `end [0..2] part device`: the cross multiplicity written right after `end`.
    // The spec's owned cross feature (§8.4.9.1): `end e1_cross [1..4] nonunique ordered ref e1 : T1;`, the cross feature's
    // name, multiplicity and modifiers standing right after `end`.
    if (k === 'isEnd' && el.attrs.isEnd === true) {
      const oc = ownedCrossOf(model, el);
      if (oc?.declaredName !== undefined) {
        parts.push(quoteName(oc.declaredName));
        parts.push(...specializationFragments(model, oc));
        if (typeof oc.attrs.multiplicity === 'string' && oc.attrs.multiplicity !== '') parts.push(`[${oc.attrs.multiplicity}]`);
        if (Array.isArray(oc.attrs.modifiers)) for (const m of oc.attrs.modifiers) parts.push(String(m));
      }
    }
    if (k === 'isEnd' && el.attrs.isEnd === true && typeof el.attrs.endCrossMult === 'string' && el.attrs.endCrossMult !== '') {
      parts.push(`[${el.attrs.endCrossMult}]`);
    }
    if (k === 'isEnd' && el.attrs.isEnd === true && Array.isArray(meta)) for (const m of meta) parts.push(`#${String(m)}`);
  }
  for (const k of Object.keys(el.attrs).sort()) {
    // `isParallel` is not a leading modifier: SysML v2 §7.18.2 puts `parallel`
    // just before the body, and it is written there ({@link parallelSuffix}).
    if (k === 'isParallel' || k === 'isSufficient') continue;
    if (k.startsWith('is') && k.length > 2 && el.attrs[k] === true && !MODIFIER_ORDER_SET.has(k)) {
      parts.push(k.slice(2).toLowerCase());
    }
  }

  // Keyword-less ReferenceUsage provenance (F5 residual): an enum literal
  // (`low = 0.25;`) was declared without the `ref` keyword; re-emit it
  // keyword-less so the reparse does not add a spurious isRef flag.
  // A variant reference (`variant smallEngine;`, SysML v2 §7.6.7) has no keyword: its name is the subsetting's target.
  // So has an event given by a path (`event a.b;`, §7.9.5).
  const variantRef = el.attrs.variantRef === true && (el.attrs.isVariant === true || el.attrs.isEvent === true || el.attrs.viewRendering === 'render') && el.declaredName === undefined;
  // `end #cause x : T;` has no kind keyword, and `ref` there would be read back as one written.
  // Nor is it written on any other end that had none: `end p1 : P;` of an interface is a port (BNF DefaultInterfaceEnd).
  const taggedEnd = el.eClass === 'ReferenceUsage' && el.attrs.isEnd === true && el.attrs.isRef !== true;
  if ((!variantRef || el.attrs.viewRendering === 'render') && !taggedEnd && !kindlessOccurrence && !((el.eClass === 'ReferenceUsage' || el.eClass === 'EnumerationUsage') && el.attrs.keywordless === true)) {
    parts.push(el.attrs.noKeyword === true ? 'def' : typeof el.attrs.viewRendering === 'string' ? el.attrs.viewRendering : keywordOf(el));
  }
  // `all` (sufficient, KerML §7.3.2) stands after the keyword, before the name (BNF DeclarationTail).
  if (el.attrs.isSufficient === true) parts.push('all');

  // Short name <…> — requirements carry their id here.
  //
  // The element's OWN short name wins. Every reader prefers it
  // (`semantics/requirements.ts` requirementShortId), and so does the one
  // writer: `setRequirementShortId`, which both id controls in the app go
  // through, sets `declaredShortName` and REMOVES `attrs.reqId`. It has to be
  // that way round on both sides — when this line preferred the legacy key, an
  // edited short name displayed as the new id and saved as the old one; and
  // when the panels wrote the legacy key alone while this line preferred the
  // short name, the same thing happened the other way. The legacy key is still
  // produced — by the mapper, which sets both slots from the same token, by the
  // factory, which writes only `reqId`, and by any saved JSON — so it stays as
  // the fallback that keeps those models emitting their id.
  //
  // The element's own short name is tested for PRESENCE: `<''>` is a blank id
  // — a state the file can hold, which no validation rule reports today — and
  // dropping it on save would silently collapse it into "no id" (finding
  // grammar-text-3). The legacy FALLBACK keeps its
  // truthiness test: nothing in the app writes `attrs.reqId` any more, but a
  // factory call or a saved JSON may hold `''` there, and that means "no id
  // here", not "an id that is blank" — only a short name can be blank.
  const legacyId = isRequirement(el.eClass) ? el.attrs.reqId : undefined;
  const short =
    el.declaredShortName ??
    (typeof legacyId === 'string' && legacyId !== '' ? legacyId : undefined);
  if (short !== undefined) parts.push(`<${quoteName(short)}>`);

  // Presence, not truth, for the declared name as well — and at every sibling
  // site below. `part def ''` is a name the validator reports as blank; a save
  // that dropped the quotes turned that error into an OK file and left behind a
  // `split-declaration` warning that told the reader something false.
  // `quoteName('')` already emits `''`.
  if (el.declaredName !== undefined) parts.push(stateDeclName(el, short));

  // Inline specializations.
  const specFrags = specializationFragments(model, el);
  if (variantRef) {
    const at = specFrags.findIndex((f) => f.startsWith('::> '));
    if (at >= 0) {
      const ref = specFrags.splice(at, 1)[0].slice(4);
      // `event a.b;` refers by its path; the last name alone would declare an event of that name.
      const id = (el.attrs.isEvent === true || el.attrs.viewRendering === 'render') && !/[.:]/.test(ref) ? model.relationshipsFrom(el.id).find((r) => r.eClass === 'ReferenceSubsetting')?.target?.[0] : undefined;
      parts.push(id === undefined ? ref : qualifiedRef(model, id));
    }
  }
  parts.push(...specFrags);

  // Multiplicity.
  const mult = multiplicityLexeme(el);
  if (mult !== undefined) parts.push(`[${mult}]`);

  // Feature modifiers (`ordered` / `nonunique`) — emitted AFTER the name, in the
  // declaration-tail spec section (grammar FeatureModifier in DeclSpecs). As a
  // leading prefix these would instead parse as is*-flags, so position matters.
  const mods = el.attrs.modifiers;
  if (Array.isArray(mods)) for (const m of mods) parts.push(String(m));

  // DeclMiddle clauses on a generic definition (grammar order: via, of, to,
  // value, ctrl). `sendTarget`/`ofPayload`/`via` here are the definition-path
  // variants (behaviour statements carry their own via/target via behaviorLine).
  if (typeof el.attrs.via === 'string') parts.push('via', el.attrs.via);
  if (typeof el.attrs.ofPayload === 'string') {
    parts.push('of');
    if (typeof el.attrs.payloadName === 'string') parts.push(quoteName(el.attrs.payloadName), ':');
    parts.push(typeof el.attrs.payloadMult === 'string' ? `${el.attrs.ofPayload}[${el.attrs.payloadMult}]` : el.attrs.ofPayload);
    if (typeof el.attrs.payloadValue === 'string') parts.push(typeof el.attrs.payloadValueOp === 'string' ? el.attrs.payloadValueOp : '=', el.attrs.payloadValue);
  }
  if (typeof el.attrs.sendTarget === 'string') parts.push('to', el.attrs.sendTarget);

  // Feature value. `:=` marks an initial value, `default` an overridable one;
  // `=` a bound one. A trailing `attrs.unit` (e.g. `[kg]`) is emitted after the value.
  if (el.attrs.value !== undefined) {
    const clause: string[] = [...valueOperator(el), valueLexeme(el)];
    if (typeof el.attrs.unit === 'string' && el.attrs.unit !== '') clause.push(`[${unitLexeme(el.attrs.unit)}]`);
    parts.push(...clause);
  }

  // Inline control clause (grammar DeclMiddle ctrl): `… while c` / `… for x in c`.
  if (typeof el.attrs.loopKind === 'string') parts.push(...loopClause(el));

  parts.push(...parallelSuffix(el));

  return parts.join(' ');
}

/**
 * The `parallel` keyword just before a state declaration's body (SysML v2
 * §7.18.2; the BNF writes `StateDefBody`/`StateUsageBody` as
 * `';' | ( isParallel ?= 'parallel' )? '{' … '}'`).
 *
 * Written only for a state declaration that has a name or a short name, and on
 * a state definition, a state usage or an exhibit state usage (§7.18.4: an
 * exhibit state ends in the same body). The grammar reads `state def parallel
 * { … }` as a state named `parallel` so that identifiers keep parsing, which
 * means the modifier has no unambiguous spelling with nothing in front of it.
 * Behind a short name it has one: `state <M> parallel { … }` is read as the
 * keyword (the mapper's `readsShortNameParallel`), and a state that is NAMED
 * `parallel` behind a short name is written quoted ({@link stateDeclName}). A
 * state with neither name nor short name carrying `isParallel` (an API-built
 * model — no text can produce one) therefore keeps the flag in the model and
 * does not write the keyword.
 */
function parallelSuffix(el: ElementRecord): string[] {
  if (el.attrs.isParallel !== true) return [];
  if (el.eClass !== 'StateDefinition' && el.eClass !== 'StateUsage' && el.eClass !== 'ExhibitStateUsage') return [];
  if (el.declaredName === undefined && el.declaredShortName === undefined) return [];
  return ['parallel'];
}

/**
 * A declared name, quoted when it is `parallel` behind a short name: the mapper reads the bare word in that place,
 * straight before a body, as the keyword (`state <M> parallel { … }`, SysML v2 §7.18.2), so a state NAMED `parallel`
 * with a short name is written `state <M> 'parallel' …` and keeps its name on the next load.
 */
function stateDeclName(el: ElementRecord, short: string | undefined): string {
  const name = el.declaredName ?? '';
  return name === 'parallel' && short !== undefined ? "'parallel'" : quoteName(name);
}

/** The last segment of a qualified reference (`ScalarValues::Real` → `Real`). */
function lastSegment(ref: string): string {
  const i = ref.lastIndexOf('::');
  return i === -1 ? ref : ref.slice(i + 2);
}

/**
 * Is this reference unprintable — an anonymous element (`«PartDefinition»`) or a
 * target that is no longer in the model (empty name)?
 *
 * Emitting either produces text that does not mean what the model means: `«…»`
 * is not valid notation and re-parses as a wrongly-named element, and an empty
 * reference serializes as `: ''`. Both are worse than omitting the fragment.
 */
function unprintableRef(ref: string): boolean {
  return ref === '' || ref.includes('«') || ref.includes("''");
}

/**
 * Is `ref`, the path the text would write for the feature `denotedId`, one that steps into a usage (`G::w1.p.p1`) and
 * goes through a usage with no name of its own, `denotedId` itself or one that owns it? The path then goes by the
 * effective name of the unnamed part (`part :>> p`), which the page resolves and the next parse does not: it cannot read
 * a redefinition by such a path, so the text has no way to name the target (a retarget by the SDK or the Properties
 * panel to a nested unnamed part, or to a feature of one, or a feature moved into one). Saved, the file has no such
 * redefinition.
 */
function pathThroughUnnamed(model: Model, ref: string, denotedId: ElementId): boolean {
  // The segments the path names are `denotedId` and as many owners above it as it has dots: a usage further up that the
  // path starts below is no step of it (an upper bound where a quoted name holds a dot, which only walks further).
  let steps = ref.split('.').length;
  if (steps < 2) return false;
  for (let o: ElementId | null | undefined = denotedId; o !== null && o !== undefined && steps > 0; o = model.get(o)?.ownerId, steps--) {
    const el = model.get(o);
    if (!el || !el.eClass.endsWith('Usage')) return false;
    if (el.declaredName === undefined && el.declaredShortName === undefined) return true;
  }
  return false;
}

/** Inline `: Type`, `:> Super`, `:>> redef`, `::> ref` fragments. */
function specializationFragments(model: Model, el: ElementRecord): string[] {
  const out: string[] = [];

  // Attribute typing stored as a plain string. A conjugated type keeps its `~`.
  const conj = el.attrs.conjugated === true ? '~' : '';
  const displayType =
    typeof el.attrs.type === 'string'
      ? el.attrs.type
      : typeof el.attrs.typeRef === 'string'
        ? el.attrs.typeRef
        : undefined;
  if (displayType !== undefined) out.push(`: ${conj}${displayType}`);
  // The further types of a usage with more than one, where the library does not bind them.
  if (Array.isArray(el.attrs.alsoTyped)) for (const t of el.attrs.alsoTyped) out.push(`: ${String(t)}`);

  // Unresolved specialization references kept on attrs (conjugated → `~`).
  pushRefList(out, ':>', el.attrs.specializes, conj);
  pushRefList(out, ':>>', el.attrs.redefines, conj);
  pushRefList(out, '::>', el.attrs.references, conj);
  pushRefList(out, crossFormOf(el.attrs.crossForm), el.attrs.crosses, conj);

  // Resolved specialization relationships whose SOURCE is this feature. The
  // source check guards against inlining a child specialization sourced
  // elsewhere (e.g. an F4-upgraded statement whose source is still dangling) —
  // that would falsely read as `<owner> :> target`.
  // A cross subsetting the end's source owns elsewhere (made through the API, owned by the package) has no statement form
  // either, so it is written on the end's line too, as `crosses`/`=>` after the declaration the spec's textual notation allows.
  const elsewhere = model.relationshipsFrom(el.id).filter((r) => r.eClass === 'CrossSubsetting' && r.ownerId !== el.id);
  for (const rel of [...model.children(el.id), ...elsewhere]) {
    if (!isSpecialization(rel.eClass)) continue;
    if ((rel.source ?? [])[0] !== el.id) continue;
    const targetId = (rel.target ?? [])[0];
    if (!targetId) continue;
    // The re-parse of an inlined `:>>` uses the redefinition rule and excludes
    // the redefining feature; every other operator uses full resolution with
    // the same exclusion the mapper applies.
    let ref: string;
    try {
      if (rel.eClass === 'Redefinition') {
        const form = redefinitionForm(model, targetId, el.ownerId, el.id);
        ref = form.ref;
        // A path to a feature behind an earlier member of its name reopens on that member.
        if (form.via !== undefined && leftOut !== undefined) assertFirstOfName(model, form.via, ref, 'name');
      } else {
        ref = refTo(model, targetId, el.ownerId, specResolver(model, rel.eClass, el.id), leftOut === undefined ? undefined : 'name');
      }
    } catch (err) {
      // The target is NAMED, but an earlier member of its owner goes by the name: the next load reads the name as that one.
      if (!(err instanceof EarlierMemberOfName) || leftOut === undefined) throw err;
      leftOut.add(notSavedNote(rel.eClass, new NoNameReachesEnd(rel.id, err.ref, true)));
      continue;
    }
    // A subsetting the author wrote as a path (`:> q.p1`) is written as the path while it still reads the same target.
    const chain = (rel.eClass === 'Redefinition' || rel.eClass === 'Subsetting' || rel.eClass === 'ReferenceSubsetting' || rel.eClass === 'CrossSubsetting') && typeof rel.attrs.chain === 'string' ? rel.attrs.chain : undefined;
    if (chain !== undefined && !unprintableRef(chain)) {
      // `connect b.f to …` leaves a copy of `f` on `b`, which the path now meets first; the load reads it before the
      // copy is made, so a copy that redefines the target is the same target.
      if (isOrCopies(model, specResolver(model, rel.eClass, el.id)(chain, el.ownerId), targetId)) ref = chain;
    }
    // An unnamed redefinition (`part :>> wheels [4];`) goes by its effective name, which the binder reads back as it.
    if (unprintableRef(ref)) ref = effectiveRef(model, targetId, el.ownerId, specResolver(model, rel.eClass, el.id)) ?? ref;
    const op = rel.eClass === 'CrossSubsetting' ? crossFormOf(rel.attrs.crossForm) : operatorFor(rel.eClass);
    // Do not restate a typing the display string already expresses. After the
    // library binder runs, an attribute carries BOTH `attrs.type = 'Real'` and a
    // FeatureTyping to `ScalarValues::Real`; emitting both produced
    // `attribute mass : Real : ScalarValues::Real`, which is not what anyone
    // wrote. The authored display string wins: it is what the user typed, and
    // the binder deterministically rebuilds the relationship from it.
    if (op === ':' && displayType !== undefined && lastSegment(ref) === lastSegment(displayType)) {
      continue;
    }
    // Never emit an anonymous or dangling target — see `unprintableRef`.
    if (unprintableRef(ref)) continue;
    // The `~` is of the port's type (BNF ConjugatedPortTyping); what the port subsets, redefines or refers to has none.
    // `port p : D, ~E;`: each typing has its own.
    out.push(`${op} ${op !== ':' ? '' : typeof rel.attrs.conjugated === 'boolean' ? (rel.attrs.conjugated ? '~' : '') : conj}${ref}`);
  }
  // A definition has one list of what it specialises (BNF SubclassificationPart): `:> A, B`, where a usage may repeat the sign.
  const supers = isDefinition(el.eClass) ? out.filter((f) => f.startsWith(':> ')) : [];
  if (supers.length < 2) return out;
  const at = out.indexOf(supers[0]!);
  return out.map((f, i) => (i === at ? `:> ${supers.map((x) => x.slice(3)).join(', ')}` : f)).filter((f, i) => i === at || !supers.includes(f));
}

/** Is what a path meets the feature `id`, or the copy of it that a connection by the same path leaves on the usage? */
const isOrCopies = (model: Model, met: ElementRecord | undefined, id: ElementId): boolean =>
  met?.id === id || (met?.attrs.implicit === true && model.relationshipsFrom(met.id).some((r) => r.eClass === 'Redefinition' && r.target?.[0] === id));

/** A reference to an unnamed redefinition by its effective name, where `reads` takes that spelling back to it. */
function effectiveRef(model: Model, targetId: ElementId, scope: ElementId | null, reads: RefResolver): string | undefined {
  const target = model.get(targetId);
  // A variant written as a reference (`variant smallEngine;`) goes by the name of the usage it references (§7.6.7).
  // So does what `perform a;`, `exhibit s;` and `include u;` perform, exhibit and include (§8.3.17.14).
  const referenced = target !== undefined && (target.attrs.isVariant === true || ['PerformActionUsage', 'ExhibitStateUsage', 'IncludeUseCaseUsage'].includes(target.eClass)) ? model.relationshipsFrom(targetId).find((r) => r.eClass === 'ReferenceSubsetting')?.target?.[0] : undefined;
  const name = target ? effectiveNameOf(model, target) ?? (referenced ? model.get(referenced)?.declaredName : undefined) : undefined;
  if (target === undefined || name === undefined || target.ownerId === null) return undefined;
  const last = quoteName(name);
  const owner = model.get(target.ownerId);
  const candidates = [last];
  if (owner !== undefined) {
    const sep = owner.eClass.endsWith('Usage') ? '.' : '::';
    const path = refTo(model, owner.id, scope);
    candidates.push(`${unprintableRef(path) ? effectiveRef(model, owner.id, scope, reads) ?? path : path}${sep}${last}`);
    candidates.push(`${qualifiedRef(model, owner.id)}::${last}`);
  }
  return candidates.find((c) => !unprintableRef(c) && reads(c, scope)?.id === targetId);
}

function pushRefList(out: string[], op: string, v: unknown, conj = ''): void {
  if (Array.isArray(v)) for (const r of v) out.push(`${op} ${conj}${String(r)}`);
}

/** The spelling a cross subsetting was written in (`=>` or `crosses`; the keyword when nothing was read). */
function crossFormOf(form: unknown): string {
  return form === '=>' ? '=>' : 'crosses';
}

function operatorFor(eClass: string): string {
  switch (eClass) {
    case 'FeatureTyping':
      return ':';
    case 'Redefinition':
      return ':>>';
    case 'ReferenceSubsetting':
      return '::>';
    case 'Subclassification':
    case 'Subsetting':
    case 'Specialization':
    default:
      return ':>';
  }
}

/* ────────────────────────────── bodies ────────────────────────────────── */

function nodeWithBody(model: Model, el: ElementRecord, indent: number): string {
  return withUntil(el, renderActionBody(model, el, indent, header(model, el)));
}

/** The body of a loop or of a branch where it is one action with a declaration of its own (`loop action a { … }`), as text. */
function namedBody(model: Model, members: readonly ElementRecord[], indent: number): string | undefined {
  if (members.length !== 1 || members[0]!.attrs.asBody !== true) return undefined;
  return serializeElement(model, members[0]!.id, indent).trimStart().replace(/;$/, ' { }');
}

/** {@link renderWithBody}, or for a loop the named action that is its body. */
function renderActionBody(model: Model, el: ElementRecord, indent: number, head: string): string {
  if (!LOOPS.has(el.eClass)) return renderWithBody(model, el, indent, head);
  const body = namedBody(model, bodyMembers(model, el), indent);
  // A loop has a body, be it an empty one (BNF ActionBodyParameter).
  return body === undefined ? renderWithBody(model, el, indent, head).replace(/;$/, ' { }') : `${INDENT.repeat(indent)}${head} ${body}`;
}

/** `loop { … } until c;` and `action a loop { … } until c;` (SysML v2 §7.17.6): the `until` the mapper keeps on the loop. */
function withUntil(el: ElementRecord, line: string): string {
  return typeof el.attrs.until === 'string' && el.attrs.until !== '' ? `${line.replace(/;$/, '')} until ${el.attrs.until};` : line;
}

/**
 * Render `<head>;` or `<head> { …body… }` for an element whose declaration head
 * is already built. Body = optional requirement doc + constraint/calculation
 * expression + nested members. Shared by the generic path and the dedicated
 * H17 statement forms below.
 */
function renderWithBody(
  model: Model,
  el: ElementRecord,
  indent: number,
  head: string,
  expressionText?: string,
): string {
  const pad = INDENT.repeat(indent);
  const lines: string[] = [];

  // Requirement description → doc comment.
  if (isRequirement(el.eClass) && typeof el.attrs.text === 'string' && el.attrs.text.length) {
    lines.push(`${INDENT.repeat(indent + 1)}doc${localeOf(el.attrs.textLocale)} /* ${noteBody(el, 'text')} */`);
  }

  for (const child of bodyMembers(model, el)) {
    // Skip members that serialize to nothing (implicit features, or a
    // specialization relationship with no statement form / anonymous endpoint) —
    // otherwise the empty string would spuriously force an empty `{ }` body.
    const s = serializeElement(model, child.id, indent + 1);
    if (s !== '') lines.push(s);
  }

  // `first start;` that no `then` follows: at the end, where none can.
  if (Array.isArray(el.attrs.loneFirsts)) for (const f of el.attrs.loneFirsts) lines.push(`${INDENT.repeat(indent + 1)}${String(f)}`);

  const kept = (el.attrs.lineComments as LineComments | undefined)?.end;
  if (Array.isArray(kept)) for (const c of kept) lines.push(`${INDENT.repeat(indent + 1)}${c}`);

  // A statement the mapper refused (`accept at …`, `accept when …`, a `do send …` effect) is not in the model, so it is
  // not written; Save says so in the body that held it, with the statement and its code, instead of dropping it unmarked.
  const refused = el.attrs.refusedSteps;
  if (Array.isArray(refused)) {
    for (const step of refused) {
      lines.push(`${INDENT.repeat(indent + 1)}${NOT_SAVED_MARK}a statement refused at load, not in the model: ${String(step).replace(/\s+/g, ' ')}`);
    }
  }

  // Constraint/calculation expression body — emitted LAST because the grammar
  // Body is `'{' members* expr? '}'` (a trailing expression must follow the
  // members, else the reparse fails). Emitted even when members are present.
  const expr = expressionText ?? el.attrs.expression;
  if (typeof expr === 'string' && expr.length) {
    lines.push(`${INDENT.repeat(indent + 1)}${expr}`);
  }

  if (lines.length === 0) {
    // `parallel` is legal only immediately before a body (SysML v2 §7.18.2), so
    // a parallel state with no members must still write an empty one:
    // `state def Modes parallel;` does not parse and would lose the keyword.
    if (parallelSuffix(el).length > 0) return `${pad}${head} { }`;
    return `${pad}${head};`;
  }
  return `${pad}${head} {\n${lines.join('\n')}\n${pad}}`;
}

/* ─────────────────── dedicated H17 statement forms ─────────────────────── */

/** Leading `first` / `then` succession marker. */
function successionPrefix(model: Model, el: ElementRecord): string[] {
  const s = el.attrs.succession;
  // `first start; then action b;` (SysML v2 §7.17.4): the source named apart, so that `b` need not have a name.
  const led = s === 'then' ? model.edgesTo(el.id).find((e) => e.attrs.thenPrefix === true && e.attrs.afterFirst === true) : undefined;
  if (led !== undefined) return [`${typeof led.attrs.firstVisibility === 'string' ? `${led.attrs.firstVisibility} ` : ''}first ${endWord(model, led, 'source')};`, 'then'];
  return s === 'first' || s === 'then' ? [String(s)] : [];
}

/** `[m..n]` multiplicity fragment, if present. */
function multFragment(el: ElementRecord): string[] {
  const m = multiplicityLexeme(el);
  return m === undefined ? [] : [`[${m}]`];
}

/**
 * Content that stops being multiplicity content once it is written: `]` (or an
 * unmatched `[`) ends the bracket, a line break ends the line, and `/*` or the
 * note terminator opens or closes a note across it. Everything after such a
 * character is read back as model structure — the note-body defect in a second
 * field, and this one is reachable from the Properties multiplicity box, which
 * writes whatever is typed straight into `attrs.multiplicity`.
 */
const UNWRITABLE_MULTIPLICITY_RE = /[[\]\n\r]|\/\*|\*\//;

/**
 * Thrown when a multiplicity cannot be written back inside its brackets.
 *
 * Loud, not quiet, for the reason the whole file follows: dropping the value
 * would produce a file that parses cleanly and says something the model does
 * not. The Problems panel always names the element as well — every value this
 * refuses is also reported by `validation/malformed-multiplicity`, since none
 * of these characters can occur in a well-formed bound or in the bare
 * identifier that rule exempts as a trailing unit.
 */
export class UnwritableMultiplicityError extends Error {
  constructor(
    /** Element whose multiplicity could not be written. */
    readonly elementId: string,
    /** The value that could not be written. */
    readonly value: string,
  ) {
    super(
      `Cannot serialize ${elementId}: its multiplicity "${value}" would close the ` +
        'brackets it is written into, and the rest would be read back as model structure.',
    );
    this.name = 'UnwritableMultiplicityError';
  }
}

/**
 * The multiplicity to write, or `undefined` when there is none.
 *
 * The serializer's question is whether the value can be WRITTEN BACK, never
 * whether it is well formed — that is `validation/malformed-multiplicity`'s
 * question, and a serializer that answered it too dropped the bound on save, so
 * the error the checker had just reported was gone from the saved file: one
 * error in, zero out. It also cost bounds that were never in doubt, because a
 * `MultTerm` may be a QUALIFIED NAME and a name may be written unrestricted
 * (`['my bound']`, `['größe']`).
 *
 * The sentinel that started finding grammar-text-2 is not caught here and
 * cannot be: `undefined` IS a legal `MultTerm`, so no shape check can tell it
 * from a name someone meant. That fix belongs in the mapper, which knows the
 * bound was never read.
 */
function multiplicityLexeme(el: ElementRecord): string | undefined {
  const m = el.attrs.multiplicity;
  if (typeof m !== 'string' || m === '') return undefined;
  if (UNWRITABLE_MULTIPLICITY_RE.test(m)) throw new UnwritableMultiplicityError(el.id, m);
  return m;
}

/**
 * The feature-value operator as the author wrote it: `=` (a binding), `:=`
 * (an initial value), and either after `default` — the one the semantics
 * reads as overridable by a redefinition, which `=` alone is not.
 */
function valueOperator(el: ElementRecord): string[] {
  const op = el.attrs.initialValue === true ? ':=' : '=';
  return el.attrs.defaultValue === true ? ['default', op] : [op];
}

/** `:=` / `=` / `default =` feature-value clause, if present. */
function valueClause(el: ElementRecord): string[] {
  if (el.attrs.value === undefined) return [];
  const parts: string[] = [...valueOperator(el), valueLexeme(el)];
  // Value unit stored in `attrs.unit` (`= 1500 [kg]`); never conflated with
  // the multiplicity bracket (finding D1/H11).
  if (typeof el.attrs.unit === 'string' && el.attrs.unit !== '') parts.push(`[${unitLexeme(el.attrs.unit)}]`);
  return parts;
}

/**
 * A bare name, number, or a `#( i )` index — one operand of a unit expression
 * the grammar reads without quotes. Reserved words are excluded because the
 * expression grammar lexes them as keywords (`in`).
 */
const UNIT_OPERAND = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+)(?:(?:::|\.)(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+))*(?:#\([0-9]+\))?$/;

/**
 * The notation for a unit stored in `attrs.unit`, i.e. the operand of the
 * bracket expression `value [unit]`. `attrs.unit` holds the unit UNQUOTED
 * (`m/s`, `SI::watt hour`, `m²`), because quotes are the notation's escape
 * rather than part of the unit. A unit the expression grammar reads as it is
 * — a name, a qualified name, or an ASCII unit expression over `*`, `/`, `^`
 * (`m/s`, `W*h`, `m^2`, `Mbit/s`) — is emitted bare; anything else (a reserved
 * word, a space, a non-ASCII symbol) is quoted per `::`-segment as an
 * unrestricted name, which the grammar reads back to the same unit
 * (`['in']`, `['W⋅h']`, `['m²']`, `[SI::'watt hour']`). Emitting the raw
 * string would produce notation the parser rejects — `[SI::watt hour]` — and
 * a saved model that cannot be read back.
 */
export function unitLexeme(unit: string): string {
  const plain = (text: string): boolean =>
    text.split(/[*/^]/).every((op) => UNIT_OPERAND.test(op.trim()) && op.trim().split(/::|\.|#/).every((seg) => !RESERVED_WORDS.has(seg)));
  // `m/s**2`, `m**(-2)*s`, `J/(kg*K)`: expressions too (KerML §8.2.5.8), and no unit is named so.
  const bare = plain(unit) || plain(unit.replace(/(\*\*|\^)\s*\(?\s*-?\s*(\d+)\s*\)?/g, '^$2').replace(/[()]/g, ''));
  if (bare) return unit;
  return unit.split('::').map((seg) => quoteName(seg)).join('::');
}

/** What a statement names, as written: `new Req(…)`, a path (`getReading.reading`), or a name. */
function sentText(el: ElementRecord, subject: string): string {
  if (typeof el.attrs.payloadText === 'string') return el.attrs.payloadText;
  const made = el.attrs.payloadNew;
  if (made !== undefined) return `new ${/['.:]/.test(subject) ? subject : quoteName(subject)}(${typeof made === 'string' ? made : ''})`;
  return (el.attrs.actionKind === 'send' || el.attrs.assignsPath === true || el.attrs.actionKind === 'terminate') && /[.:]/.test(subject) ? subject : quoteName(subject);
}

/** The word that makes `perform`, `exhibit` and `include` declare what they use, where a name alone refers to it (§8.2.2.17, .18, .24). */
const WORD_AFTER: Record<string, string> = { perform: 'action', exhibit: 'state', include: 'use case' };

/** accept / send / assign / perform / exhibit / include / terminate action. */
function behaviorLine(model: Model, el: ElementRecord, indent: number): string {
  const parts = [...successionPrefix(model, el), ...(el.attrs.isAbstract === true ? ['abstract'] : []), ...(el.attrs.isVariation === true ? ['variation'] : el.attrs.isVariant === true ? ['variant'] : []), String(el.attrs.actionKind)];
  // `action s1 assign n := 1;`: the declaration's name before the statement, whose own word is its referent or payload.
  if (el.attrs.statementNamed === true) {
    const own = [...(el.declaredShortName !== undefined ? [`<${quoteName(el.declaredShortName)}>`] : []), ...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : [])];
    const subject = statementSubject({ ...el, declaredName: undefined });
    // An assignment has no typing of its own: what the step redefines stands before the word (`action :>> s1 assign x := 1;`).
    const before = el.attrs.actionKind === 'assign';
    parts.splice(parts.length - 1, 0, 'action', ...own, ...(before ? specializationFragments(model, el) : []));
    if (typeof el.attrs.visibility === 'string') parts.unshift(el.attrs.visibility);
    if (subject !== undefined || typeof el.attrs.payloadText === 'string') parts.push(sentText(el, subject ?? ''));
    if (typeof el.attrs.waitsFor === 'string') parts.push(...(typeof el.attrs.payloadName === 'string' ? [quoteName(el.attrs.payloadName)] : []), el.attrs.waitsFor);
    parts.push(...(before ? [] : specializationFragments(model, el)), ...multFragment(el));
    if (typeof el.attrs.via === 'string') parts.push('via', el.attrs.via);
    if (typeof el.attrs.actionTarget === 'string') parts.push('to', el.attrs.actionTarget);
    parts.push(...valueClause(el));
    return renderWithBody(model, el, indent, parts.join(' '));
  }
  // `exhibit state es parallel { … }`: the grammar reads `parallel` after `exhibit` only behind a name or a short
  // name, and `exhibit state` is the spec's spelling of the usage that carries one (SysML v2 §7.18.4).
  if (typeof el.attrs.waitsFor === 'string') return renderWithBody(model, el, indent, `${parts.join(' ')} ${typeof el.attrs.payloadName === 'string' ? `${quoteName(el.attrs.payloadName)} ` : ''}${el.attrs.waitsFor}`);
  const parallel = el.attrs.actionKind === 'exhibit' ? parallelSuffix(el) : [];
  // `perform action x;` declares the performed action; `perform x;` names an existing one (SysML v2 §7.17.6), so a named
  // perform usage keeps `action` unless it is the unresolved `perform x;` reading (attrs.performByName).
  if (el.attrs.actionKind === 'perform' && el.declaredName !== undefined && el.attrs.performByName !== true) parts.push('action');
  const kind = String(el.attrs.actionKind);
  const frags = [...specializationFragments(model, el), ...multFragment(el), ...(Array.isArray(el.attrs.modifiers) ? el.attrs.modifiers.map(String) : [])];
  // An unnamed `perform` whose fragment is the reference subsetting reads back as `perform x;`.
  // So does an `exhibit` or `include` of a path; a single name there would be read as the usage's own.
  const refers = el.declaredName === undefined && el.declaredShortName === undefined && WORD_AFTER[kind] !== undefined
    ? frags.findIndex((f) => f.startsWith('::> ') && !f.includes(',') && (kind === 'perform' || /[.:]/.test(f.slice(4))))
    : -1;
  if (WORD_AFTER[kind] !== undefined && (el.declaredName === undefined ? refers < 0 : kind !== 'perform' && el.attrs.byName !== true)) parts.push(WORD_AFTER[kind]!);
  if (el.declaredShortName !== undefined) parts.push(`<${quoteName(el.declaredShortName)}>`);
  if (typeof el.attrs.payloadText === 'string') parts.push(el.attrs.payloadText);
  else if (el.declaredName !== undefined) parts.push(el.attrs.actionKind === 'send' || el.attrs.assignsPath === true || el.attrs.actionKind === 'terminate' ? sentText(el, el.declaredName) : stateDeclName(el, el.declaredShortName));
  if (refers >= 0) parts.push(frags.splice(refers, 1)[0]!.slice(4));
  parts.push(...frags);
  if (typeof el.attrs.via === 'string') parts.push('via', el.attrs.via);
  if (typeof el.attrs.actionTarget === 'string') parts.push('to', el.attrs.actionTarget);
  parts.push(...valueClause(el), ...parallel);
  return renderWithBody(model, el, indent, parts.join(' '));
}

/** while/until/for/loop clause fragments — shared by loopLine and inline ctrl. */
function loopClause(el: ElementRecord): string[] {
  const kind = String(el.attrs.loopKind);
  const cond = typeof el.attrs.condition === 'string' ? el.attrs.condition : '';
  const coll = typeof el.attrs.collection === 'string' ? el.attrs.collection : '';
  if (kind === 'while' || kind === 'until') return [kind, cond];
  if (kind === 'for') {
    const out = ['for'];
    if (typeof el.attrs.loopVar === 'string') out.push(el.attrs.loopVar);
    if (typeof el.attrs.loopVarType === 'string') out.push(':', el.attrs.loopVarType);
    out.push('in', coll);
    return out;
  }
  return ['loop'];
}

/** `while c`, `until c`, `for x : T in coll`, `loop` (standalone statement). */
function loopLine(model: Model, el: ElementRecord, indent: number): string {
  return withUntil(el, renderActionBody(model, el, indent, [...successionPrefix(model, el), ...loopClause(el)].join(' ')));
}

/** `if c { … }` / `if c target;`, optional `else { … }` / `else target`. */
function ifLine(model: Model, el: ElementRecord, indent: number): string {
  const pad = INDENT.repeat(indent);
  const cond = typeof el.attrs.condition === 'string' ? el.attrs.condition : '';
  // `action n : T if c { … }` (SysML v2 §7.17.11): the declaration of the action before its condition.
  const head = [...(isDeclaredIf(el) ? [header(model, el)] : successionPrefix(model, el)), 'if', cond].join(' ');

  const thenTarget = el.attrs.thenTarget;
  const elseTarget = el.attrs.elseTarget;
  const elseIsTarget = typeof elseTarget === 'string';
  const elseIsBody = el.attrs.hasElse === true && !elseIsTarget;

  // The grammar merges then-body and else-body members onto the one element, so
  // the then/else split is not recoverable (documented limitation) — but the
  // element SET is. When the then-branch is a bare target, any members must be
  // the else-body (grammar: target XOR then-body), so they go in the else block.
  // Members tagged `ifBranch: 'else'` (by the mapper) belong to the else body; the rest to the then body. A model
  // built without the tag keeps the old reading: every member in the one block.
  const all = bodyMembers(model, el);
  const block = (cs: ElementRecord[]): string => {
    const named = namedBody(model, cs, indent);
    if (named !== undefined) return ` ${named}`;
    const lines = cs.map((c) => serializeElement(model, c.id, indent + 1)).filter((s) => s !== '');
    return lines.length ? ` {\n${lines.join('\n')}\n${pad}}` : ' { }';
  };
  const elseMembers = all.filter((c) => c.attrs.ifBranch === 'else');
  if (elseMembers.length > 0 && typeof thenTarget !== 'string' && typeof elseTarget !== 'string') {
    const thenMembers = all.filter((c) => c.attrs.ifBranch !== 'else');
    return `${pad}${head}${block(thenMembers)} else${block(elseMembers)}`;
  }
  const members = all;
  const memberBlock = block(all);

  let thenPart: string;
  let elsePart: string;
  let lastIsTarget: boolean;
  if (typeof thenTarget === 'string') {
    thenPart = ` ${thenTarget}`;
    if (elseIsTarget) {
      elsePart = ` else ${elseTarget}`;
      lastIsTarget = true;
    } else if (members.length || elseIsBody) {
      elsePart = ` else${memberBlock}`;
      lastIsTarget = false;
    } else {
      elsePart = '';
      lastIsTarget = true;
    }
  } else {
    thenPart = memberBlock;
    if (elseIsTarget) {
      elsePart = ` else ${elseTarget}`;
      lastIsTarget = true;
    } else if (elseIsBody) {
      elsePart = ' else { }';
      lastIsTarget = false;
    } else {
      elsePart = '';
      lastIsTarget = false;
    }
  }
  return `${pad}${head}${thenPart}${elsePart}${lastIsTarget ? ';' : ''}`;
}

/** `return name (= value)?`. */
function returnLine(model: Model, el: ElementRecord, indent: number): string {
  // `return attribute r : Real = e;` (BNF ReturnParameterMember): a usage of any other kind is written as that kind is.
  if (el.eClass !== 'ReferenceUsage') return renderWithBody(model, el, indent, `return ${header(model, el)}`);
  const parts = ['return'];
  if (el.declaredName !== undefined) parts.push(quoteName(el.declaredName));
  parts.push(...specializationFragments(model, el), ...multFragment(el), ...valueClause(el));
  return renderWithBody(model, el, indent, parts.join(' '));
}

/**
 * The `public` / `private` / `protected` keyword an element carries, as zero or
 * one declaration-prefix word.
 *
 * {@link header} does the same thing for a definition or usage; a requirement
 * clause is not built by `header` and so simply LOST its visibility — the
 * grammar carries it (`sysml.langium`:278) and `public objective { … }` came
 * back as `objective { … }`, idempotently.
 */
function visibilityPrefix(el: ElementRecord): string[] {
  const vis = el.attrs.visibility;
  return vis === 'public' || vis === 'private' || vis === 'protected' ? [String(vis)] : [];
}

/** Clause kinds whose content is a CONSTRAINT: `require`, `assume`, `assert`. */
const CONSTRAINT_CLAUSE_KINDS = new Set(['require', 'assume', 'assert']);

/**
 * The keyword that follows `require`/`assume`/`assert`, or `''` for none.
 *
 * The published grammar gives `RequirementConstraintUsage` two alternatives and
 * they mean different things. `require sat;` is an `OwnedReferenceSubsetting`:
 * it NAMES an existing constraint `sat`. `require constraint sat;` is a
 * `ConstraintUsageDeclaration`: it DECLARES a new one. Both map to the same
 * element, so the writer cannot tell them apart from the model alone — it reads
 * `attrs.declares`, which the mapper fills in from the author's own keyword.
 *
 * Pushing `constraint` unconditionally (the first form of this fix) rewrote
 * every reference into a declaration on every save — measured on five files of
 * the OMG's own published models, `require Load;` → `require constraint Load;`,
 * a different model with no diagnostic either way.
 *
 * An ANONYMOUS clause still gets the keyword whatever the model says: the
 * reference alternative has no name to subset, so `require { … }` matches no
 * published alternative at all, and that — not the named form — is the writer
 * defect this commit closes.
 */
function clauseDeclarator(model: Model, el: ElementRecord): string[] {
  const declares = el.attrs.declares;
  if (typeof declares === 'string' && declares) return [declares];
  // One built in the editor says neither: it declares its name unless something else there has it.
  return el.declaredName === undefined || !namesOne(model, el) ? ['constraint'] : [];
}

/** Requirement clause: `subject`, `require constraint`, `objective`, … */
function requirementClauseLine(model: Model, el: ElementRecord, indent: number): string {
  const role = String(el.attrs.requirementRole);
  const parts = [...visibilityPrefix(el), role];
  // A negated clause (`assert not constraint c { B }`) holds the expression `not (B)`: it is written back as it was
  // read. One whose expression is any other text has been edited since (the flag is stale) and is written plain.
  const expression = typeof el.attrs.expression === 'string' ? el.attrs.expression : undefined;
  const negatedBody = el.attrs.negated === true && expression !== undefined ? negatedClauseBody(expression) : undefined;
  if (negatedBody !== undefined || (el.attrs.negated === true && expression === undefined)) parts.push('not');
  if (Array.isArray(el.attrs.metadata)) parts.push(...el.attrs.metadata.map((m) => `#${String(m)}`));
  const frags = specializationFragments(model, el);
  // `require spec.mass;` (§7.21.2): a clause with no name of its own refers to the constraint its path names.
  const refers = CONSTRAINT_CLAUSE_KINDS.has(role) && el.declaredName === undefined && el.attrs.declares === undefined ? frags.findIndex((f) => f.startsWith('::> ') && !f.includes(',')) : -1;
  if (refers >= 0) parts.push(frags.splice(refers, 1)[0]!.slice(4));
  else if (CONSTRAINT_CLAUSE_KINDS.has(role)) parts.push(...clauseDeclarator(model, el));
  // `verify requirement q : R;` declares a requirement, `verify q;` refers to one (BNF RequirementVerificationUsage).
  if (role === 'verify' && el.attrs.declares === 'requirement') parts.push('requirement');
  if (el.declaredName !== undefined) parts.push(el.attrs.byPath === true ? qualifiedSegments(el.declaredName).map(quoteName).join('::') : quoteName(el.declaredName));
  parts.push(...frags, ...multFragment(el), ...valueClause(el));
  return renderWithBody(model, el, indent, parts.join(' '), negatedBody);
}

/**
 * State behaviour: `entry` / `do` / `exit` (optionally named). A named one is written `entry action <name>`: SysML v2
 * §7.18.2 reads `entry <name>;` without the `action` keyword as a REFERENCE to an existing action, and the model holds
 * a declaration, so the keyword says what the model holds (this parser accepts both spellings for it).
 */
function stateBehaviorLine(model: Model, el: ElementRecord, indent: number): string {
  const parts = [String(el.attrs.stateSubaction)];
  if (el.attrs.stateSubactionRef === true) {
    // A reference (`entry X;`): the subsetting it owns names the action, and is not written as a `:>`.
    const rel = model.children(el.id).find((c) => isSpecialization(c.eClass));
    const target = rel === undefined ? undefined : (rel.target ?? [])[0];
    if (target !== undefined) return renderWithBody(model, el, indent, `${parts[0]} ${qualifiedRef(model, target)}`);
  }
  if (el.declaredName === undefined && specializationFragments(model, el).length === 0 && multFragment(el).length === 0 && valueClause(el).length === 0) {
    // A nameless behaviour that is one plain assignment is written `entry assign x := 1;` (SysML v2 §7.18.2), the
    // form that reads back as the same model; any other body keeps the long form.
    const body = bodyMembers(model, el);
    if (body.length === 1 && body[0].eClass === 'AssignmentActionUsage') {
      const one = serializeElement(model, body[0].id, 0);
      if (/^assign [^\n{}]*;$/.test(one)) return `${INDENT.repeat(indent)}${parts[0]} ${one}`;
    }
    // `entry send new S() to q;` the same (BNF StateSendActionUsage).
    if (body.length === 1 && body[0].eClass === 'SendActionUsage' && body[0].attrs.payloadNew !== undefined && body[0].attrs.statementNamed !== true) {
      const one = serializeElement(model, body[0].id, 0);
      if (/^send new [^\n{}]*;$/.test(one)) return `${INDENT.repeat(indent)}${parts[0]} ${one}`;
    }
  }
  if (el.declaredName !== undefined) parts.push(...(el.attrs.byName === true ? [] : ['action']), quoteName(el.declaredName));
  parts.push(...specializationFragments(model, el), ...multFragment(el), ...valueClause(el));
  return renderWithBody(model, el, indent, parts.join(' '));
}

/** `@Type` metadata annotation, with optional `about A, B` and body (also the print of the unnamed `metadata Type about …`). */
function annotationLine(model: Model, el: ElementRecord, indent: number): string {
  // A named annotation keeps its Identification (`<sn> N`) before the type: `metadata <sn> N : T about …` with an
  // `about` target, `@<sn> N : T` without (the keyword spelling alone would reparse as a plain usage).
  const about = el.attrs.about;
  const hasAbout = Array.isArray(about) && about.length > 0;
  const identification = [
    ...(el.declaredShortName !== undefined ? [`<${quoteName(el.declaredShortName)}>`] : []),
    ...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : []),
  ].join(' ');
  const spelled =
    identification === ''
      ? `@${attrStr(el, 'type')}`
      : `${hasAbout ? 'metadata ' : '@'}${identification} : ${attrStr(el, 'type')}`;
  const parts = [...visibilityPrefix(el), spelled];
  if (Array.isArray(about) && hasAbout) parts.push('about', about.map(String).join(', '));
  return renderWithBody(model, el, indent, parts.join(' '));
}

/**
 * Whether a specialization relationship is rendered INLINE on `parent`'s
 * declaration line by {@link specializationFragments} (which requires the
 * relationship's source to be the parent and its target to be resolved). Kept
 * in exact sync with that function's guards so a relationship is emitted
 * exactly once: inline when possible, else as a relationship statement.
 */
function isInlinedSpecialization(parent: ElementRecord, rel: ElementRecord): boolean {
  return (rel.source ?? [])[0] === parent.id && (rel.target ?? [])[0] !== undefined;
}

/** Children to render as body members (excludes inlined relationships). */
function bodyMembers(model: Model, el: ElementRecord): ElementRecord[] {
  const naryEnds = naryListEnds(model, el) !== undefined;
  return model.children(el.id).filter((c) => {
    // The ends of a list-form connection are written inside `connect (…)`, not as members.
    if (naryEnds && c.attrs.isEnd === true) return false;
    // The owned cross feature of an end is written in the end's own header.
    if (c.attrs.ownedCross === true) return false;
    if (isSpecialization(c.eClass)) return !isInlinedSpecialization(el, c);
    // Implicit (chain-materialized) features are not source text: they are
    // re-derived from `connect a.p to b.p` endpoints on every parse, so
    // emitting them as standalone declarations would duplicate them.
    if (c.attrs.implicit === true) return false;
    // `Membership` (an alias) is rendered as its own `alias … for …;` statement;
    // the implicit containment memberships (Owning/Feature/Variant) are not text.
    if (isMembership(c.eClass) && c.eClass !== 'Membership') return false;
    if (c.eClass === 'FeatureValue') return false;
    // Of `frame concern c;` the word is written before the concern.
    return !framesConcern(c);
  });
}

const framesConcern = (c: ElementRecord): boolean => c.attrs.requirementRole === 'frame' && c.attrs.declares === 'concern';
/** `frame`, with its visibility, before a concern that was declared where it is framed (`frame concern c;`): the one next before it. */
function framePrefix(model: Model, el: ElementRecord): string[] {
  if (el.attrs.framed !== true || el.ownerId === null) return [];
  const beside = model.children(el.ownerId);
  const frame = beside.slice(0, beside.findIndex((c) => c.id === el.id)).reverse().find(framesConcern);
  return frame === undefined ? [] : [...visibilityPrefix(frame), 'frame'];
}

/* ───────────────────────── endpoint statements ────────────────────────── */

/**
 * The statements whose ends the next load reads as FEATURE CHAINS (`resolveChainEnd` of the text mapper, which serves
 * these classes only: `CHAIN_CONNECTOR_CLASSES` in `map-to-model.ts`). Every other statement (allocation, succession,
 * transition, dependency, disjoining, alias) reopens its ends through `resolveFullName`, a different rule.
 */
const CHAIN_STATEMENT_CLASSES: ReadonlySet<string> = new Set([
  'ConnectionUsage',
  'Connector',
  'InterfaceUsage',
  'BindingConnectorAsUsage',
  'Flow',
  'FlowUsage',
]);

/** `ref` without its quoted names: a `«` left in it is the placeholder of an unnamed element on the path. */
function reachedByNoName(ref: string): boolean {
  return ref.replace(/'(?:\\.|[^'\\])*'/g, '').includes('«');
}

/**
 * The text of one end of a statement. An end no name reaches ({@link NoNameReachesEnd}) refuses the statement,
 * unless `skipped`: the caller skips a statement whose end is anonymous itself (`relationshipStmtLine`).
 */
function endpoint(model: Model, el: ElementRecord, which: 'source' | 'target', skipped = false): string {
  const id = (el[which] ?? [])[0];
  if (id) {
    // `flow drive.torque to …` in a connection that names its end `drive`: written so while the feature keeps its name.
    const byEnd = which === 'source' ? el.attrs.sourceByEnd : el.attrs.targetByEnd;
    if (typeof byEnd === 'string' && refSegments(byEnd).at(-1) === effectiveNameOf(model, model.require(id))) return byEnd;
    // The path an end was written by says WHICH usage's feature it is (`first x.k then y.k` over one definition's `k`),
    // while it still reads the same feature. A connector's ends are features of their own, spelled by their owners.
    const chain = which === 'source' ? el.attrs.sourceChain : el.attrs.targetChain;
    if (
      typeof chain === 'string' && !CHAIN_STATEMENT_CLASSES.has(el.eClass) && !unprintableRef(chain) &&
      isOrCopies(model, resolveFullName(model, chain, el.ownerId, { exclude: el.id }), id)
    ) return chain;
    let ref: string;
    try {
      // `alias W for Lib::W;`: the name of the alias is no spelling of what it stands for, for it would read as the alias itself.
      const byAlias = el.eClass === 'Membership' ? (r: string, scope: ElementId | null) => (r === el.declaredName || r === el.declaredShortName ? undefined : resolveFullName(model, r, scope)) : undefined;
      ref = refTo(model, id, el.ownerId, byAlias, CHAIN_STATEMENT_CLASSES.has(el.eClass) ? 'chain' : 'name');
    } catch (err) {
      if (!(err instanceof EarlierMemberOfName)) throw err;
      if (skipped) return err.ref;
      throw new NoNameReachesEnd(el.id, err.ref, true);
    }
    // `message from driver.start to …` where driver has `perform start;`: the performed action's name reaches it.
    if (reachedByNoName(ref)) ref = effectiveRef(model, id, el.ownerId, (r, scope) => resolveFullName(model, r, scope, { exclude: el.id })) ?? ref;
    if (!skipped && reachedByNoName(ref)) throw new NoNameReachesEnd(el.id, ref);
    return ref;
  }
  const through = which === 'source' ? el.attrs.sourceByEnd : el.attrs.targetByEnd;
  if (typeof through === 'string') return through;
  const refAttr = which === 'source' ? el.attrs.sourceRef : el.attrs.targetRef;
  return typeof refAttr === 'string' ? refAttr : '';
}

/** Whether a connection/flow carries any endpoint (resolved id or unresolved ref). */
function hasEndpoints(el: ElementRecord, model?: Model): boolean {
  // Ends its own body spells (`{ end :>> a ::> x; … }`) are written there, not in a `connect` clause.
  if (el.attrs.bodyEnds === true) return false;
  // So are those of the connection it redefines, until one of them is moved.
  if (el.attrs.endsInherited !== undefined && el.attrs.endsInherited === `${el.source?.[0]} ${el.target?.[0]}`) return false;
  return (
    (model !== undefined && naryListEnds(model, el) !== undefined) ||
    (el.source?.length ?? 0) > 0 ||
    (el.target?.length ?? 0) > 0 ||
    typeof el.attrs.sourceRef === 'string' ||
    typeof el.attrs.targetRef === 'string'
  );
}

/**
 * `connection c : T connect a.p to b.q { … }` — and the same for `interface`.
 *
 * The declaration head is the generic one, so the type, multiplicity and body
 * (its doc, its own members) are kept. This used to write `connection <name>
 * connect a to b;` from scratch, which dropped a connection's type and body —
 * and an `interface` never came here at all: it took the generic path, kept
 * its type and lost its ends, so `interface peerLink : MeshInterface connect
 * memberA.meshOut to memberB.meshIn` was exported as `interface peerLink :
 * MeshInterface;`. A bare anonymous connection keeps the short `connect a to b`.
 */
function connectionLine(model: Model, el: ElementRecord, indent: number): string {
  const nary = naryListEnds(model, el);
  if (nary !== undefined) {
    const connectN = `connect (${nary.join(', ')})`;
    const bareN = el.declaredName === undefined && !(Array.isArray(el.attrs.metadata) && el.attrs.metadata.length > 0) && el.eClass !== 'InterfaceUsage' && nary.every((t) => !t.includes('[') && !t.includes('::>')) && specializationFragments(model, el).length === 0;
    return renderWithBody(model, el, indent, bareN ? connectN : `${header(model, el)} ${connectN}`);
  }
  const named = (which: 'source' | 'target'): string => {
    const end = which === 'source' ? el.attrs.sourceEndName : el.attrs.targetEndName;
    const cross = which === 'source' ? el.attrs.sourceCrossMult : el.attrs.targetCrossMult;
    const mult = typeof cross === 'string' && cross !== '' ? `[${cross}] ` : '';
    return `${mult}${typeof end === 'string' && end !== '' ? `${quoteName(end)} ::> ` : ''}${endpoint(model, el, which)}`;
  };
  const connect = `connect ${named('source')} to ${named('target')}`;
  const bare =
    el.declaredName === undefined && el.eClass !== 'InterfaceUsage' && specializationFragments(model, el).length === 0 && !(Array.isArray(el.attrs.metadata) && el.attrs.metadata.length > 0);
  return renderWithBody(model, el, indent, bare ? connect : `${header(model, el)} ${connect}`);
}

/**
 * The ends of a connection read from the list form of three or more ends (`connect ([m] a, b ::> c, d)`, §8.2.2.13
 * NaryConnectorPart), each written from its owned end feature: cross multiplicity, the definition end it names, and the
 * part it references. Undefined when the connection was not read from that form or an end cannot be written.
 */
function naryListEnds(model: Model, el: ElementRecord): string[] | undefined {
  if (el.attrs.naryList !== true) return undefined;
  const ends = model.children(el.id).filter((c) => c.attrs.isEnd === true);
  if (ends.length < 3) return undefined;
  const out: string[] = [];
  for (const e of ends) {
    const rel = model.relationshipsFrom(e.id).filter((r) => r.eClass === 'ReferenceSubsetting');
    let ref: string | undefined;
    const [chain, to] = [rel[0]?.attrs.chain, rel[0]?.target?.[0]];
    // The words an end was written by are kept while they lead to what it joins.
    if (rel.length === 1 && typeof chain === 'string' && chain !== '' && (to === undefined || isOrCopies(model, resolveFullName(model, chain, el.ownerId, { exclude: e.id }), to))) {
      ref = chain;
    } else if (rel.length === 1 && rel[0]!.target?.[0]) {
      try {
        ref = refTo(model, rel[0]!.target[0], el.ownerId, undefined, 'chain');
      } catch {
        return undefined;
      }
    } else if (rel.length === 0 && Array.isArray(e.attrs.references) && e.attrs.references.length === 1) {
      ref = String(e.attrs.references[0]);
    }
    if (!ref || ref.includes('«')) return undefined;
    const cross = typeof e.attrs.endCrossMult === 'string' && e.attrs.endCrossMult !== '' ? `[${e.attrs.endCrossMult}] ` : '';
    out.push(`${cross}${e.declaredName !== undefined ? `${quoteName(e.declaredName)} ::> ` : ''}${ref}`);
  }
  return out;
}

/** All endpoint texts on one side (resolved paths, or a single textual-ref fallback). */
function endpointList(model: Model, el: ElementRecord, which: 'source' | 'target'): string[] {
  const ids = el[which] ?? [];
  // One end written by a path is written by it again ({@link endpoint}).
  if (ids.length === 1 && typeof (which === 'source' ? el.attrs.sourceChain : el.attrs.targetChain) === 'string') return [endpoint(model, el, which)];
  // `satisfy r by S::c;` is of the c of an S, where S has it from S0: `S0::c` is of every S0's (`placeOf` of @semantics/promises).
  const spelled = which === 'source' ? el.attrs.sourceSpelled : undefined;
  if (ids.length === 1 && typeof spelled === 'string' && !unprintableRef(spelled) && resolveFullName(model, spelled, el.ownerId, { exclude: el.id })?.id === ids[0]) return [spelled];
  if (ids.length > 0) {
    return ids.map((id) => {
      try {
        // The next load reads the ends of a requirement relationship by `resolveFullName`, as an allocation's.
        return refTo(model, id, el.ownerId, undefined, 'name');
      } catch (err) {
        if (!(err instanceof EarlierMemberOfName)) throw err;
        throw new NoNameReachesEnd(el.id, err.ref, true);
      }
    });
  }
  const refAttr = which === 'source' ? el.attrs.sourceRef : el.attrs.targetRef;
  return typeof refAttr === 'string' && refAttr ? [refAttr] : [];
}

/**
 * Requirement cross-relationship statement(s) — `<vis>? <keyword> <req> <prep>
 * <elem>;` — mirroring the `satisfy R by X` form: the requirement is the TARGET
 * endpoint and the related element the SOURCE endpoint (factory.satisfy
 * convention). Emits ONE statement per (target, source) pair so a multi-endpoint
 * relationship round-trips fully instead of losing all but the first; preserves
 * `visibility`; an unresolved endpoint falls back to its textual ref, and a pair
 * whose endpoint is empty or resolves to an ANONYMOUS element (`«…»`) is skipped
 * rather than emitted as unparseable text.
 */
function requirementRelLine(
  model: Model,
  el: ElementRecord,
  pad: string,
  keyword: string,
  prep: string,
): string {
  const vis = el.attrs.visibility;
  const visPrefix = vis === 'public' || vis === 'private' || vis === 'protected' ? `${vis} ` : '';
  const reqs = endpointList(model, el, 'target');
  const elems = endpointList(model, el, 'source');
  const lines: string[] = [];
  for (const req of reqs) {
    for (const elem of elems) {
      if (!req || !elem || req.includes('«') || elem.includes('«')) continue;
      lines.push(`${pad}${visPrefix}${keyword} ${req} ${prep} ${elem};`);
    }
  }
  return lines.join('\n');
}

/**
 * Is `text` ONE `Name` token — a plain identifier that is not a keyword, or a
 * single-quoted name?
 *
 * The slot `requirementOnlyLine` writes into is `name=Name`
 * (`sysml.langium`:282), which holds exactly one such token. `A::B`, `A.B` and
 * `has space` are not one, and writing them there does not fail loudly: the
 * re-parse takes `verify A;` and leaves `B;` behind as a second statement, or
 * (for a name that happens to be a keyword) `verify;` and `end ref;`. One
 * statement silently becomes two and the file re-checks clean.
 */
const QUOTED_NAME = /^'(?:\\.|[^'\\])*'$/;
/** Is `text` a path of names, `Deep::far` or `spec.mass` (§7.24.2)? Read back as the one reference it is. */
function isNamePath(text: string): boolean {
  const segs = text.match(/'(?:\\.|[^'\\])*'|[^'.:\s]+/g) ?? [];
  return segs.length > 1 && segs.every(isSingleName) && text.replace(/'(?:\\.|[^'\\])*'|[^'.:\s]+/g, 'x').match(/^x(?:(?:::|\.)x)+$/) !== null;
}

function isSingleName(text: string): boolean {
  if (QUOTED_NAME.test(text)) return true;
  return PLAIN_IDENT.test(text) && !RESERVED_WORDS.has(text);
}

/**
 * The tail-less form — `<vis>? <keyword> <req>;` — for a requirement
 * relationship that names a requirement and nothing to relate it to. Only the
 * `verify` clause produces one; the same skipping rules as
 * {@link requirementRelLine} apply, so an anonymous or empty target emits
 * nothing rather than unparseable text.
 *
 * A target text that is neither one `Name` nor a path of them is REFUSED rather than written. It is an
 * assertion, not a user path — the mapper stores the author's own lexeme and
 * only binds a target the enclosing scope can name simply — so reaching it
 * means the model was built some other way, and the honest answer is the same
 * one {@link UnwritableNoteBodyError} gives: no file, rather than a file that
 * parses cleanly and means something else.
 */
function requirementOnlyLine(
  model: Model,
  el: ElementRecord,
  pad: string,
  keyword: string,
): string {
  const visPrefix = visibilityPrefix(el).map((v) => `${v} `).join('');
  return endpointList(model, el, 'target')
    .filter((req) => req && !req.includes('«'))
    .map((req) => {
      if (!isSingleName(req) && !isNamePath(req)) throw new UnwritableRequirementRefError(el.id, keyword, req);
      return `${pad}${visPrefix}${keyword} ${req};`;
    })
    .join('\n');
}

function satisfyLine(model: Model, el: ElementRecord, pad: string): string {
  // `#check satisfy r by p;`: the keywords of the user it is led by.
  const words = Array.isArray(el.attrs.metadata) ? el.attrs.metadata.map((m) => `#${String(m)} `).join('') : '';
  const plain = satisfyHead(model, el, pad);
  const bare = plain === '' ? plain : plain.split('\n').map((l) => `${pad}${words}${l.slice(pad.length)}`).join('\n');
  // A body (`satisfy r by p { … }`) belongs to the one statement written.
  if (bodyMembers(model, el).length === 0 || bare === '' || bare.includes('\n')) return bare;
  return renderWithBody(model, el, Math.floor(pad.length / INDENT.length), bare.trim().replace(/;$/, ''));
}

function satisfyHead(model: Model, el: ElementRecord, pad: string): string {
  // `satisfy r;` in a part or a view (§7.21.4) names no `by`: what holds it satisfies r.
  if ((el.source ?? []).length === 0 && el.attrs.sourceRef === undefined) return requirementOnlyLine(model, el, pad, el.attrs.asserted === true ? 'assert satisfy' : 'satisfy');
  return requirementRelLine(model, el, pad, el.attrs.asserted === true ? 'assert satisfy' : 'satisfy', 'by');
}

function verifyLine(model: Model, el: ElementRecord, pad: string): string {
  // `verify R;` — the requirement-clause form carries no `by` element at all
  // (see `Mapper.isBareVerifyReference`). `requirementRelLine` pairs every
  // source with every target, so a Verify with neither a resolved source nor a
  // textual `sourceRef` would render as the empty string and be dropped.
  if ((el.source ?? []).length === 0 && el.attrs.sourceRef === undefined)
    return requirementOnlyLine(model, el, pad, 'verify');
  return requirementRelLine(model, el, pad, 'verify', 'by');
}

function refineLine(model: Model, el: ElementRecord, pad: string): string {
  return requirementRelLine(model, el, pad, 'refine', 'by');
}

function traceLine(model: Model, el: ElementRecord, pad: string): string {
  return requirementRelLine(model, el, pad, 'trace', 'to');
}

function deriveLine(model: Model, el: ElementRecord, pad: string): string {
  return requirementRelLine(model, el, pad, 'derive', 'from');
}

function allocateLine(model: Model, el: ElementRecord, indent: number): string {
  const typed = typeof el.attrs.definedBy === 'string' ? `: ${el.attrs.definedBy} ` : '';
  const beside = typeof el.attrs.declaredBeside === 'string' ? `${el.attrs.declaredBeside} ` : '';
  const named = el.declaredName !== undefined || beside !== '' ? `allocation ${el.declaredName !== undefined ? `${quoteName(el.declaredName)} ` : ''}${typed}${beside}` : '';
  const end = (side: 'source' | 'target'): string => {
    const name = el.attrs[side === 'source' ? 'sourceEndName' : 'targetEndName'];
    return `${typeof name === 'string' ? `${name} ::> ` : ''}${endpoint(model, el, side)}`;
  };
  return renderWithBody(model, el, indent, `${named}allocate ${end('source')} to ${end('target')}`);
}

/** An end bound to the action's inherited `start` / `done` (`attrs.actionEnd`, §7.17.2) is written as that word. */
function endWord(model: Model, el: ElementRecord, side: 'source' | 'target'): string {
  const e = model.get((el[side] ?? [])[0] ?? '');
  return typeof e?.attrs.actionEnd === 'string' ? e.attrs.actionEnd : endpoint(model, el, side);
}

/** Is the source of this `then x;` / `if c then x;` still the nearest action written before it (§7.17.4)? */
function leadsFromNearest(model: Model, el: ElementRecord): boolean {
  if (el.attrs.thenShort !== true || el.ownerId === null) return false;
  const siblings = model.children(el.ownerId);
  for (let i = siblings.findIndex((c) => c.id === el.id) - 1; i >= 0; i--) {
    const c = siblings[i];
    if (typeof c.attrs.actionEnd === 'string') continue;
    if (c.eClass.endsWith('Node') || (c.eClass.endsWith('ActionUsage') && c.attrs.stateSubaction === undefined)) return c.id === el.source?.[0];
  }
  return false;
}

function successionLine(model: Model, el: ElementRecord, indent: number): string {
  const pad = INDENT.repeat(indent);
  // The succession a `then` prefix stands for (`then action b;`) is written by that prefix on its target.
  if (el.attrs.thenPrefix === true) return '';
  // `entry; then off;` — the succession from a state's entry action to the state it opens in (SysML v2 §7.18.2) is
  // written as the bare `then` straight after that entry action, which is where the mapper reads it back from; the
  // entry action need not have a name.
  if (isEntryThen(model, el)) {
    const g = typeof el.attrs.guard === 'string' && el.attrs.guard ? el.attrs.guard : undefined;
    return `${pad}${g !== undefined ? `if ${g} ` : ''}then ${endpoint(model, el, 'target')};`;
  }
  const word = (side: 'source' | 'target'): string => {
    const mult = side === 'source' ? el.attrs.sourceMult : el.attrs.targetMult;
    return `${typeof mult === 'string' ? `${mult} ` : ''}${endWord(model, el, side)}`;
  };
  if (leadsFromNearest(model, el)) return renderWithBody(model, el, indent, `then ${word('target')}`);
  const decl = [...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : []), ...specializationFragments(model, el)];
  const named = decl.length > 0 ? `${decl.join(' ')} ` : '';
  return renderWithBody(model, el, indent, `${visibilityPrefix(el).map((v) => `${v} `).join('')}succession ${named}first ${word('source')} then ${word('target')}`);
}

/**
 * Is this succession an entry action's `then`, still written straight after it? The siblings between the two may be
 * only other entry `then`s of the same action (BNF `EntryActionMember ( EntryTransitionMember )*`).
 */
function isEntryThen(model: Model, el: ElementRecord): boolean {
  const from = el.source?.length === 1 ? model.get(el.source[0]) : undefined;
  if (from === undefined || from.attrs.stateSubaction !== 'entry' || from.ownerId !== el.ownerId) return false;
  if ((el.target ?? []).length > 1) return false;
  // `entry action init; first init then off;` names its source, and is written so.
  if (el.attrs.entryTransition !== true && from.declaredName !== undefined && el.attrs.guard === undefined) return false;
  const siblings = el.ownerId === null ? model.roots() : model.children(el.ownerId);
  const at = siblings.findIndex((c) => c.id === el.id);
  for (let i = at - 1; i >= 0; i--) {
    const prev = siblings[i];
    if (prev.id === from.id) return true;
    if (prev.eClass !== 'Succession' || prev.source?.[0] !== from.id) return false;
  }
  return false;
}

function dependencyLine(model: Model, el: ElementRecord, indent: number): string {
  // Multiple clients/suppliers are stored as attr lists (the mapper keeps them
  // only when >1); a single one lives on the source/target endpoint.
  const clients = Array.isArray(el.attrs.clients)
    ? el.attrs.clients.map(String).join(', ')
    : endpoint(model, el, 'source');
  const suppliers = Array.isArray(el.attrs.suppliers)
    ? el.attrs.suppliers.map(String).join(', ')
    : endpoint(model, el, 'target');
  const id: string[] = [];
  if (el.declaredShortName !== undefined) id.push(`<${quoteName(el.declaredShortName)}>`);
  if (el.declaredName !== undefined) id.push(quoteName(el.declaredName));
  const named = id.length ? `${id.join(' ')} from ` : '';
  const words = Array.isArray(el.attrs.metadata) ? el.attrs.metadata.map((m) => `#${String(m)} `).join('') : '';
  return renderWithBody(model, el, indent, `${words}dependency ${named}${clients} to ${suppliers}`);
}

function flowLine(model: Model, el: ElementRecord, indent: number): string {
  // A flow is a `from … to …` usage; the optional `of <payload>` precedes it.
  // (Without `from`/`to` the parser would not rebuild a Flow relationship.)
  const named = el.declaredName !== undefined ? ` ${quoteName(el.declaredName)}` : '';
  const carried = typeof el.attrs.payloadName === 'string' ? `${quoteName(el.attrs.payloadName)} : ` : '';
  const payload = typeof el.attrs.payload === 'string' ? ` of ${carried}${el.attrs.payload}${typeof el.attrs.payloadMult === 'string' ? `[${el.attrs.payloadMult}]` : ''}${typeof el.attrs.payloadValue === 'string' ? ` ${typeof el.attrs.payloadValueOp === 'string' ? el.attrs.payloadValueOp : '='} ${el.attrs.payloadValue}` : ''}` : '';
  const definedBy = typeof el.attrs.definedBy === 'string' ? ` : ${el.attrs.definedBy}` : '';
  const count = typeof el.attrs.multiplicity === 'string' && el.attrs.multiplicity !== '' ? ` [${el.attrs.multiplicity}]` : '';
  const word = el.attrs.isMessage === true ? 'message' : el.attrs.successionFlow === true ? 'succession flow' : 'flow';
  const also = Array.isArray(el.attrs.alsoOf) ? ` ${el.attrs.alsoOf.map(String).join(' ')}` : '';
  const lead = [...visibilityPrefix(el), ...successionPrefix(model, el)].map((w) => `${w} `).join('');
  return renderWithBody(model, el, indent, `${lead}${word}${named}${definedBy}${also}${count}${payload} from ${endpoint(model, el, 'source')} to ${endpoint(model, el, 'target')}`);
}

function bindLine(model: Model, el: ElementRecord, indent: number): string {
  const src = endpoint(model, el, 'source');
  const tgt = endpoint(model, el, 'target');
  const payload = typeof el.attrs.ofPayload === 'string' ? el.attrs.ofPayload : '';
  const declared = [...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : []), ...specializationFragments(model, el)];
  if (el.declaredName !== undefined && src && tgt && !payload) return renderWithBody(model, el, indent, `binding ${declared.join(' ')} bind ${src} = ${tgt}`);
  // The plain `bind` form requires a source and cannot carry a payload.
  if (src && !payload) {
    const head = tgt ? `bind ${src} = ${tgt}` : `bind ${src}`;
    return renderWithBody(model, el, indent, head);
  }
  // The `binding` form makes every operand optional and supports `of <payload>`.
  const seg = [`binding`];
  if (src) seg.push(src);
  if (payload) seg.push(`of ${payload}`);
  if (tgt) seg.push(`= ${tgt}`);
  return renderWithBody(model, el, indent, seg.join(' '));
}

function disjoiningLine(model: Model, el: ElementRecord, pad: string): string {
  return `${pad}disjoint ${endpoint(model, el, 'source')} from ${endpoint(model, el, 'target')};`;
}

/**
 * KerML relationship-statement keyword + operator for each specialization-family
 * metaclass the parser can build from a `RelationshipStmt` (`subset A subsets
 * B;`, `redefinition r redefines x;`, …). Re-parsing `<kind> <src> <op> <tgt>;`
 * reproduces the same metaclass: the mapper classifies by the OPERATOR (plus
 * whether a resolved source is a definition — Subsetting vs Subclassification).
 */
const RELATIONSHIP_STMT_FORM: Record<string, { kind: string; op: string }> = {
  Subsetting: { kind: 'subset', op: ':>' },
  Subclassification: { kind: 'subtype', op: ':>' },
  Specialization: { kind: 'subtype', op: ':>' },
  Redefinition: { kind: 'redefinition', op: ':>>' },
  FeatureTyping: { kind: 'typing', op: ':' },
  ReferenceSubsetting: { kind: 'subset', op: '::>' },
};

/**
 * A specialization-family relationship that is NOT inlined on its source's
 * declaration line (unresolved source or target, or source ≠ owner): emit the
 * relationship-statement form. Endpoints fall back to their textual
 * `sourceRef`/`targetRef` when unresolved; a relationship with a missing or
 * anonymous (`«…»`) endpoint — or a kind with no statement form (Conjugation)
 * — is skipped rather than emitted as unparseable text (previous behaviour:
 * silently dropped or, at root level, emitted as a bare eClass).
 */
function relationshipStmtLine(model: Model, el: ElementRecord, pad: string): string {
  const form = RELATIONSHIP_STMT_FORM[el.eClass];
  if (!form) return '';
  const src = endpoint(model, el, 'source', true);
  const tgt = endpoint(model, el, 'target', true);
  if (!src || !tgt || src.includes('«') || tgt.includes('«')) return '';
  return `${pad}${form.kind} ${src} ${form.op} ${tgt};`;
}

/** `alias N for Target;` — a named Membership (resolved target or `aliasFor` ref). */
function aliasLine(model: Model, el: ElementRecord, indent: number): string {
  const vis = el.attrs.visibility;
  const visPrefix = vis === 'public' || vis === 'private' || vis === 'protected' ? `${vis} ` : '';
  const short =
    el.declaredShortName !== undefined ? `<${quoteName(el.declaredShortName)}> ` : '';
  const name = el.declaredName !== undefined ? `${quoteName(el.declaredName)} ` : '';
  const tid = (el.target ?? [])[0];
  const target = tid
    ? endpoint(model, el, 'target')
    : typeof el.attrs.aliasFor === 'string'
      ? el.attrs.aliasFor
      : '';
  const head = `${visPrefix}alias ${short}${name}for ${target}`;
  return renderWithBody(model, el, indent, head);
}

/** A transition's effect text: an assignment `x = e` is written `assign x := e` (SysML v2 §7.18.3), an action name as it is. */
function effectClauseText(effect: string): string {
  // What it assigns may be a path: `do assign lib.x := 5`.
  const m = new RegExp(String.raw`^(${NAME}(?:(?:\.|::)${NAME})*)\s*=(?!=)\s*([^]+)$`).exec(effect.trim());
  return m === null ? effect : `assign ${m[1]} := ${m[2]}`;
}

/** Is this transition triggered by a change (`accept when c`, §7.17.8)? Not once its event was renamed or its condition cleared. */
function isChangeTrigger(el: ElementRecord): boolean {
  return el.attrs.changeTrigger === true && String(el.attrs.trigger ?? '').startsWith('when ') && typeof el.attrs.guard === 'string' && el.attrs.guard !== '';
}

function transitionLine(model: Model, el: ElementRecord, pad: string): string {
  const kids = el.attrs.isElse === true && el.ownerId !== null ? model.children(el.ownerId) : [];
  const above = kids[kids.findIndex((c) => c.id === el.id) - 1];
  // `else` follows the guarded successions it is the rest of; anywhere else its own guard says the same.
  if (leadsFromNearest(model, el) && above?.eClass === 'TransitionUsage' && above.source?.[0] === el.source?.[0]) return `${pad}else ${endWord(model, el, 'target')};`;
  if (leadsFromNearest(model, el)) return `${pad}if ${String(el.attrs.guard)} then ${endWord(model, el, 'target')};`;
  // `private first a; if c then b;`: the visibility is the `first`'s, which the next statement leads from.
  if (typeof el.attrs.firstVisibility === 'string') return `${pad}${el.attrs.firstVisibility} first ${endWord(model, el, 'source')};\n${pad}if ${String(el.attrs.guard)} then ${endWord(model, el, 'target')};`;
  // Between the steps of an action a guarded succession has no `transition` (BNF GuardedSuccession, §8.2.2.17.5).
  const holder = el.ownerId === null ? undefined : model.get(el.ownerId);
  const inAction = holder !== undefined && !['StateUsage', 'StateDefinition', 'ExhibitStateUsage'].includes(holder.eClass) && (isKindOf(holder.eClass, 'ActionUsage') || isKindOf(holder.eClass, 'ActionDefinition')) &&
    ['trigger', 'timeTrigger', 'effect', 'changeTrigger'].every((k) => el.attrs[k] === undefined) && typeof el.attrs.guard === 'string' && model.children(el.id).every((c) => c.eClass === 'Redefinition');
  const bare = inAction && el.declaredName === undefined && specializationFragments(model, el).length === 0;
  const parts = [...visibilityPrefix(el), ...(bare ? [] : [inAction ? 'succession' : 'transition'])];
  if (el.declaredName !== undefined) parts.push(quoteName(el.declaredName));
  // `transition t2 :>> t1 first …`: a transition that redefines an inherited one (the Redefinition child).
  parts.push(...specializationFragments(model, el));
  parts.push('first', endWord(model, el, 'source'));
  // A change trigger is its condition: the event's name and the guard are two readings of it.
  const change = isChangeTrigger(el);
  if (change) parts.push('accept when', String(el.attrs.guard));
  else if (typeof el.attrs.trigger === 'string' && el.attrs.trigger) {
    // `accept sig : Signal` (§7.17.8): the trigger is the payload type, `sig` the payload name.
    if (typeof el.attrs.payloadName === 'string' && el.attrs.payloadName) parts.push('accept', `${quoteName(el.attrs.payloadName)} : ${el.attrs.trigger}`);
    else parts.push('accept', el.attrs.trigger);
    if (typeof el.attrs.via === 'string' && el.attrs.via) parts.push('via', el.attrs.via);
  }
  if (typeof el.attrs.timeTrigger === 'string' && el.attrs.timeTrigger) parts.push(el.attrs.timeTriggerAt === true ? 'accept at' : 'accept after', el.attrs.timeTrigger);
  if (!change && typeof el.attrs.guard === 'string' && el.attrs.guard) parts.push(`if ${el.attrs.guard}`);
  if (typeof el.attrs.effect === 'string' && el.attrs.effect) {
    const typed = typeof el.attrs.effectType === 'string' && el.attrs.effectType ? ` : ${el.attrs.effectType}` : '';
    // `do X` refers to an existing action; `do action X` declares a new one (SysML v2 §7.18.3).
    const declared = el.attrs.effectRef !== true && /^(?:[A-Za-z_][A-Za-z0-9_]*|'[^']*')(?:::(?:[A-Za-z_][A-Za-z0-9_]*|'[^']*'))*$/.test(String(el.attrs.effect).trim());
    parts.push('do', typed ? `action ${el.attrs.effect}${typed}` : declared ? `action ${el.attrs.effect}` : effectClauseText(el.attrs.effect));
  }
  // `do send new T() via p`: the send action the transition owns (§7.18.3).
  for (const c of model.children(el.id)) {
    if (c.attrs.effectSend !== true) continue;
    parts.push('do send', sentText(c, c.declaredName ?? ''));
    if (typeof c.attrs.via === 'string') parts.push('via', c.attrs.via);
    if (typeof c.attrs.actionTarget === 'string') parts.push('to', c.attrs.actionTarget);
  }
  for (const c of model.children(el.id)) if (c.attrs.effectAction === true) parts.push('do', renderWithBody(model, c, Math.floor(pad.length / INDENT.length), ['action', ...(c.declaredName !== undefined ? [quoteName(c.declaredName)] : []), ...specializationFragments(model, c)].join(' ')).trim().replace(/;$/, ' { }'));
  // A nameless `done` control node is what `then done;` binds to (SysML v2 §7.18.3).
  const tgt = model.get((el.target ?? [])[0] ?? '');
  parts.push('then', tgt?.eClass === 'DoneNode' && tgt.declaredName === undefined ? 'done' : endWord(model, el, 'target'));
  const notes = model.children(el.id).filter((c) => c.eClass === 'Documentation' || c.eClass === 'Comment' || c.eClass === 'TextualRepresentation');
  if (notes.length > 0) {
    const depth = Math.floor(pad.length / INDENT.length);
    return `${pad}${parts.join(' ')} {\n${notes.map((n) => serializeElement(model, n.id, depth + 1)).join('\n')}\n${pad}}`;
  }
  return `${pad}${parts.join(' ')};`;
}

function controlNodeLine(model: Model, el: ElementRecord, indent: number): string {
  // The node standing for an action's inherited `start` / `done` is not written: the succession names the feature.
  if (typeof el.attrs.actionEnd === 'string') return '';
  const kw: Record<string, string> = {
    ForkNode: 'fork',
    JoinNode: 'join',
    MergeNode: 'merge',
    DecisionNode: 'decide',
    InitialNode: 'initial',
    DoneNode: 'done',
  };
  const word = kw[el.eClass] ?? el.eClass;
  return renderWithBody(model, el, indent, [...successionPrefix(model, el), word, ...(el.declaredName !== undefined ? [quoteName(el.declaredName)] : [])].join(' '));
}

/* ─────────────────────────── reference paths ──────────────────────────── */

/**
 * How a caller says "this is the rule my reference will be re-parsed under".
 * Given the candidate spelling and the scope it will be read from, it answers
 * the element that spelling denotes — or undefined.
 */
type RefResolver = (simple: string, scopeOwnerId: ElementId | null, opts?: ResolveFullNameOptions) => ElementRecord | undefined;

/**
 * The resolver for one specialization-family relationship, mirroring
 * `Mapper.resolveSpecTarget` exactly — that symmetry IS the round-trip
 * guarantee, so the two must be changed together.
 */
export function specResolver(model: Model, relClass: string, sourceId: ElementId): RefResolver {
  // A simple name the rule answers by the ORDER of the owner's generals is no spelling of the feature it answers with:
  // the file it is saved in may order them otherwise (`redefinitionNameIsOrderDependent`), so it is spelled by its path.
  if (relClass === 'Redefinition') {
    return (simple, scope) =>
      redefinitionNameIsOrderDependent(model, simple, sourceId, scope) ? undefined : resolveRedefinedFeature(model, simple, sourceId, scope);
  }
  // `:>` does NOT exclude the declaring element (see `Mapper.resolveSpecTarget`): a feature or definition that
  // writes its own name after `:>` denotes ITSELF, shadowing an outer name. So a bare name is a spelling of the
  // target only when the re-parse reads it back as the target — which `refTo` checks; where it now reads as the
  // source, the target is spelled by its dotted or qualified path. `:`/`::>` keep the exclusion the mapper applies.
  const op = operatorFor(relClass);
  const exclude = op === ':' || op === '::>' ? { exclude: sourceId } : {};
  const current = op === ':' ? {} : { current: true };
  const types = relClass === 'FeatureTyping' || relClass === 'Subclassification';
  return (simple, scope, opts) => {
    const hit = resolveFullName(model, simple, scope, { ...exclude, ...current, ...opts });
    return types ? definitionNotPackage(model, simple, scope, hit) : hit;
  };
}

/**
 * Render a reference to `targetId` usable from `scopeOwnerId`, preferring the
 * SHORTEST form that still denotes the same element from that scope:
 *
 *  1. the simple name, when resolving it from this scope finds the same element
 *     (KerML resolves outward through enclosing namespaces, so a sibling of an
 *     ancestor is reachable by its bare name);
 *  2. the dotted relative path, when the target is a descendant of the scope;
 *  3. the fully-qualified `::` name.
 *
 * Step 1 exists because the alternative is noise: a feature typed by a
 * definition declared beside its owner would otherwise serialize as
 * `port fuelIn : VehicleModel::FuelPort` when the author wrote `: FuelPort`.
 * Both re-parse to the same model, but only one of them is what anyone wrote.
 *
 * Step 1 asks THE RESOLVER, not a private owned-only walk. The two used to
 * disagree: the walk knew nothing of inherited or imported members, so a
 * feature typed through `import Lib::*;` re-emitted as `part w : Lib::Widget;`
 * and one redefining an inherited feature as `part b :>> P::D::a;` — qualified
 * paths nobody wrote, for names that resolve perfectly well on their own.
 *
 * WHICH resolver is the caller's business, because "the simple name is enough"
 * only means "re-parsing it binds the same element" if the test uses the rule
 * the RE-PARSE will use. A `:>>` re-parses under KerML §8.2.3.5.1 (the generals
 * of the owning type first, the redefining feature excluded), and that answers
 * differently from full resolution: with `E :> D2, D3` where `D2 :> D` and both
 * `D` and `D3` own an `a`, full resolution says `D3::a` and the redefinition
 * rule says `D::a` — so emitting the simple name silently RETARGETED the
 * Redefinition on the next load. The caller passes `resolve`; the default is
 * plain full resolution, which is the rule for every other reference.
 */
function refTo(
  model: Model,
  targetId: ElementId,
  scopeOwnerId: ElementId | null,
  resolve?: RefResolver,
  reads?: EndReading,
): string {
  const answer = resolve ?? ((simple: string, scope: ElementId | null) =>
    resolveFullName(model, simple, scope));
  const target = model.get(targetId);
  // A copy written under the author's name goes by the path (`writtenName`): its own name may find another feature.
  const simple = target && endHeadOf(model, target) === undefined ? nameOf(target) : undefined;
  if (simple && !simple.startsWith('«') && answer(simple, scopeOwnerId)?.id === targetId) {
    return simple;
  }
  const rel = relativePath(model, targetId, scopeOwnerId, false, reads);
  if (rel) return rel;
  const qn = qualifiedRef(model, targetId);
  if (!qn.includes('«')) {
    if (reads) assertFirstOfName(model, targetId, qn, reads);
    // A nearer namespace that bears the name of the path's root hides it: the path is then written from the global one.
    if (scopeOwnerId !== null && answer(qn, scopeOwnerId)?.id !== targetId && answer(`$::${qn}`, scopeOwnerId)?.id === targetId) return `$::${qn}`;
    return qn;
  }
  // An unnamed redefinition on the path (`p.load` for `attribute :>> load = 30.0;` in `p`) is spelled
  // by its effective name — the name a `bind`/`connect` end reads it by — never as `«AttributeUsage»`.
  // Only a path that would carry a placeholder takes this spelling; a fully named one is unchanged.
  if (reads === 'chain') return relativePath(model, targetId, scopeOwnerId, 'first', reads) ?? relativePath(model, targetId, null, 'first', reads) ?? qn;
  // A path that the next load would not take back to it is not written: the caller says so instead.
  const readBack = (path: string | undefined): string | undefined => (path !== undefined && answer(path, scopeOwnerId)?.id === targetId ? path : undefined);
  return effectiveRef(model, targetId, scopeOwnerId, answer) ?? readBack(relativePath(model, targetId, scopeOwnerId, 'unique', reads)) ?? readBack(relativePath(model, targetId, null, 'unique', reads)) ?? qn;
}

/** How the next load reads the ends of a statement: as a feature chain (a binding, connection, flow, interface), or by `resolveFullName`. */
type EndReading = 'chain' | 'name';

/**
 * Whether the next load reads a NAMED segment of a path as another member: an earlier member of its owner goes by the
 * name (a chain: `childNamed`, the first member that does, an unnamed redefinition of it too; `resolveFullName`: the
 * first member DECLARED by it). An unnamed segment is {@link effectiveSegment}'s.
 */
function behindAnEarlierMember(model: Model, el: ElementRecord, reads: EndReading): boolean {
  const name = endHeadOf(model, el) ?? el.declaredName ?? el.declaredShortName;
  if (name === undefined || name === '' || el.ownerId === null) return false;
  for (const c of model.children(el.ownerId)) {
    if (c.id === el.id) return false;
    // A chain-materialized copy is no source text: the next load makes it again, after the members the file declares.
    if (c.attrs.implicit === true || isSpecialization(c.eClass)) continue;
    if (c.declaredName === name || c.declaredShortName === name) return true;
    if (reads === 'chain' && c.declaredName === undefined && c.declaredShortName === undefined && effectiveNameOf(model, c) === name) return true;
  }
  return false;
}

/** An end spelled by the qualified name: every segment after the first root is read as the path says. */
function assertFirstOfName(model: Model, targetId: ElementId, ref: string, reads: EndReading): void {
  let cur = model.get(targetId);
  while (cur && cur.ownerId !== null) {
    if (behindAnEarlierMember(model, cur, reads)) throw new EarlierMemberOfName(ref);
    cur = model.get(cur.ownerId);
  }
}

/**
 * The spelling of an unnamed element on a path: the effective name
 * ({@link effectiveNameOf}) of an unnamed redefinition, when the next load reads that name as THIS member. Which
 * member that is depends on the statement. A chain end (`chain`: a binding, connection, flow or interface) reads the
 * first member of its owner that goes by the name ({@link childNamed}, the rule `resolveChainEnd` of the text mapper
 * walks): the first of two unnamed `:>> M` (`duplicate` makes the second) is `M`; the second one, or an unnamed
 * redefinition after a named `M`, is reached by no name. Every other statement reads its ends through
 * `resolveFullName`, which takes a member DECLARED by the name first, wherever it stands, and then the first unnamed
 * redefinition that goes by it (`resolveRestated`), an unnamed head too (`load` alone, in its owner's scope).
 */
function effectiveSegment(model: Model, el: ElementRecord, chain: boolean): string | undefined {
  const name = effectiveNameOf(model, el);
  if (name === undefined || el.ownerId === null) return undefined;
  if (chain) return childNamed(model, el.ownerId, name)?.id === el.id ? quoteName(name) : undefined;
  return resolveMember(model, el.ownerId, name)?.id === el.id ? quoteName(name) : undefined;
}

/**
 * {@link refTo} for the target of `sourceId`'s Redefinition, under the redefinition rule: the name that the next
 * load takes back to the same feature, or to the feature the edited model has for it.
 *
 * The text writes a redefinition by a NAME, and the rule (`resolveRedefinedFeature`) lands a simple name on
 * the MOST SPECIFIC feature the owner inherits for it, so the name a target is written by is a choice:
 *
 *  1. For a feature that declares no name of its own, a BASE name — the name of a named feature the target
 *     redefines (Q's `M` for R's `M2 redefines M`, or for Q2's unnamed `:>> M default = 2.0`), the farthest first —
 *     where the rule lands it on the target. `part v : R { attribute :>> M = 5.0; }` is written as it was, and the
 *     load runs the rule's check that two of the usage's features do not come to bear one name
 *     ({@link sharesLineWithSibling}); written `:>> M2` it would not, and a sibling named `M2` later would leave
 *     two features of that name.
 *  2. The target's OWN name, where the rule lands it there.
 *  3. A target without a name of its own is written by a base name where the rule lands it elsewhere in the same
 *     line, after an edit changed what the usage inherits (the Properties panel's type field retypes s to Q4 :>
 *     Q2, whose own `:>> M` is then the most specific); the next load redefines what it lands on, and
 *     {@link settleRedefinitions} moves the page there.
 *  4. Elsewhere (s retyped to an unrelated type that has an `M` of its own, or none) the feature itself, by
 *     {@link refTo}: a qualified name redefines what it names. A target without a name of its own and without a
 *     base to write is written by the qualified name of the nearest named feature it redefines.
 *
 * Every other reference to an unnamed element stays unprintable, as full resolution matches declared names only.
 *
 * `lands` is the feature the reference was found to land on, where it was asked.
 */
function redefinitionForm(
  model: Model,
  targetId: ElementId,
  scopeOwnerId: ElementId | null,
  sourceId: ElementId,
): { ref: string; lands?: ElementId; via?: ElementId } {
  const resolve = specResolver(model, 'Redefinition', sourceId);
  const target = model.get(targetId);
  if (!target) return { ref: refTo(model, targetId, scopeOwnerId, resolve) };
  const bases = namedBases(model, target);
  // A feature that declares no name of its own (`attribute :>> M = 5.0;`) is known by the name it redefines, and the
  // base name is the one its author wrote. A named one (`attribute M3 redefines M2;`) names what it redefines.
  const ownName = model.relationshipsFrom(sourceId).some((r) => r.eClass === 'Redefinition' && r.target?.[0] === targetId && r.attrs.ownName === true);
  if (!ownName && nameOf(model.get(sourceId) ?? target) === '') {
    for (const base of bases) {
      const simple = quoteName(base.declaredName!);
      if (resolve(simple, scopeOwnerId)?.id === targetId) return { ref: simple, lands: targetId };
    }
  }
  const own = nameOf(target);
  if (own !== '' && !own.startsWith('«') && resolve(own, scopeOwnerId)?.id === targetId) return { ref: own, lands: targetId };
  if (own === '') {
    // The nearest base first.
    for (const base of [...bases].reverse()) {
      const simple = quoteName(base.declaredName!);
      const answer = resolve(simple, scopeOwnerId);
      if (answer && answer.id !== sourceId && inLineOf(model, answer, base)) return { ref: simple, lands: answer.id };
    }
    if (bases.length > 0) {
      const via = bases[bases.length - 1]!.id;
      return { ref: refTo(model, via, scopeOwnerId, resolve), via };
    }
  }
  // Spelled by a path to `via`, not by a name that was found to land on a feature.
  return { ref: refTo(model, targetId, scopeOwnerId, resolve), via: targetId };
}

/** The named features `target` redefines, through any number of redefinitions, the farthest first. */
function namedBases(model: Model, target: ElementRecord): ElementRecord[] {
  return redefinedClosure(model, target)
    .filter((g) => g.declaredName !== undefined && !g.declaredName.startsWith('«'))
    .reverse();
}

/** Is `feature` the `base` or a feature that redefines it? */
function inLineOf(model: Model, feature: ElementRecord, base: ElementRecord): boolean {
  return feature.id === base.id || redefinedClosure(model, feature).some((g) => g.id === base.id);
}

/**
 * Where `sourceId`'s redefinition of `targetId` goes when the edit that has just touched `touched` made a sibling
 * bear a name on the target's line (a feature renamed `M2` beside a `:>> M` that took R's `M2`): the base feature
 * the base name lands on, as the load of `:>> M` beside the sibling lands it. Only the features the edit touched
 * count — a collision the text was loaded with is as written. `undefined` where there is none to move to.
 */
function healedLanding(
  model: Model,
  targetId: ElementId,
  scopeOwnerId: ElementId | null,
  sourceId: ElementId,
  touched: ReadonlySet<ElementId>,
): ElementId | undefined {
  const target = model.get(targetId);
  if (!target || nameOf(target) === '' || nameOf(model.get(sourceId) ?? target) !== '') return undefined;
  if (!sharesLineWithSibling(model, target, sourceId, touched)) return undefined;
  const resolve = specResolver(model, 'Redefinition', sourceId);
  for (const base of namedBases(model, target)) {
    const answer = resolve(quoteName(base.declaredName!), scopeOwnerId);
    if (
      answer &&
      answer.id !== sourceId &&
      answer.id !== targetId &&
      inLineOf(model, answer, base) &&
      !sharesLineWithSibling(model, answer, sourceId, touched)
    ) {
      return answer.id;
    }
  }
  return undefined;
}

function redefinitionRef(
  model: Model,
  targetId: ElementId,
  scopeOwnerId: ElementId | null,
  sourceId: ElementId,
): string {
  return redefinitionForm(model, targetId, scopeOwnerId, sourceId).ref;
}

/** The ends of `ids` and, through any number of typings, specializations, subsettings and redefinitions, what specialises them. */
function withSpecialisers(model: Model, ids: Iterable<ElementId>): ElementId[] {
  const out: ElementId[] = [];
  const seen = new Set<ElementId>();
  for (const id of ids) if (!seen.has(id) && model.has(id)) (seen.add(id), out.push(id));
  for (let i = 0; i < out.length; i++) {
    for (const r of model.relationshipsTo(out[i]!)) {
      if (!isTypingSpecialization(r.eClass)) continue;
      for (const x of r.source ?? []) {
        if (seen.has(x) || !model.has(x)) continue;
        seen.add(x);
        out.push(x);
      }
    }
  }
  return out;
}

/**
 * What the changes in a command's events may have left on a feature the saved text does not put them on, for
 * {@link settleRedefinitions} to ask.
 *
 *  - `types`: the types whose redefinitions are ALL asked. What they inherit changed: the source of a typing,
 *    specialization or subsetting that came, went or moved; the owners an element was moved between, and the owners of
 *    the features that redefine what moved (a path to it is another one now); an element that came with its subtree (a
 *    paste, a duplicate); an element whose kind changed; an import.
 *  - `named`: the types whose redefinitions are asked when their target's line bears one of `names`. A feature added,
 *    removed or renamed, or a redefinition drawn or erased, changes only what a NAME finds in the types around it, and
 *    a redefinition can land elsewhere for it only if it is known by a name its target's line holds (the target's own
 *    name and those of the features it redefines). `names` are the names the changes name: those an element has and
 *    had, and those of the lines a redefinition drawn or erased joins or parts.
 *
 * A change of an element's `attrs` alone is passed over: no name, owner or relationship moved. `touched` are the
 * features and types the changes name, which tell a collision of names the edit made from one the text had.
 */
export interface DirtiedRedefinitions {
  types: Set<ElementId>;
  named: Set<ElementId>;
  names: Set<string>;
  touched: Set<ElementId>;
}

export function redefinitionsDirtiedBy(model: Model, events: readonly ChangeEvent[]): DirtiedRedefinitions {
  const types = new Set<ElementId>();
  const named = new Set<ElementId>();
  const names = new Set<string>();
  const touched = new Set<ElementId>();
  // What the events removed: its name outlives it in its record.
  const removed = new Map<ElementId, ElementRecord>();
  for (const ev of events) if (ev.type === 'remove' && ev.element) removed.set(ev.element.id, ev.element);
  const mark = (set: Set<ElementId>, id: ElementId | null | undefined): void => {
    if (id !== null && id !== undefined && model.has(id)) set.add(id);
  };
  const nameOfRecord = (el: ElementRecord): void => {
    if (el.declaredName !== undefined) names.add(el.declaredName);
    if (el.declaredShortName !== undefined) names.add(el.declaredShortName);
  };
  /** The names of `id` and of every feature it redefines: the line above it. */
  const addLine = (id: ElementId): void => {
    const el = model.get(id) ?? removed.get(id);
    if (!el) return;
    nameOfRecord(el);
    if (model.has(id)) for (const g of redefinedClosure(model, el)) nameOfRecord(g);
  };
  for (const ev of events) {
    const el = ev.element;
    if (ev.type === 'order' || ev.type === 'reset' || !el || el.attrs.isLibrary === true) continue;
    if (ev.type === 'update' && ev.fields !== undefined && ev.fields.every((f) => f === 'attrs')) continue;
    if (ev.type === 'reparent') {
      mark(types, ev.previousOwnerId);
      mark(types, el.ownerId);
      touched.add(el.id);
      // A redefinition that names what moved by its path (an unrelated owner's `w1::a`): the path is another now, or
      // none (an unnamed owner has no path to write).
      for (const d of [el, ...model.descendants(el.id)]) {
        for (const r of model.relationshipsTo(d.id)) {
          if (r.eClass === 'Redefinition') for (const x of r.source ?? []) mark(types, model.get(x)?.ownerId);
        }
      }
      continue;
    }
    if (isRelationship(el.eClass)) {
      if (el.eClass === 'Redefinition') {
        const sources = [...(el.source ?? []), ...(ev.previousSource ?? [])];
        for (const x of sources) {
          // Its own nested redefinitions resolve through the target it has taken; the features around it are asked
          // of the names of the lines it joins or parts.
          mark(types, x);
          mark(named, model.get(x)?.ownerId);
          touched.add(x);
        }
        for (const x of [...sources, ...(el.target ?? []), ...(ev.previousTarget ?? [])]) addLine(x);
      } else if (isTypingSpecialization(el.eClass)) {
        for (const x of [...(el.source ?? []), ...(ev.previousSource ?? [])]) {
          mark(types, x);
          touched.add(x);
        }
      } else if (el.eClass === 'NamespaceImport' || el.eClass === 'MembershipImport') {
        mark(types, el.ownerId);
      }
      continue;
    }
    if (ev.type === 'update' && (ev.fields === undefined || ev.fields.includes('eClass'))) {
      // The kind of an element is what decides whether it is a feature: everything around it is asked.
      mark(types, el.ownerId);
      mark(types, el.id);
      touched.add(el.id);
      continue;
    }
    // An element added, removed, renamed: what its owner's types hold under its names changed.
    mark(named, el.ownerId);
    // And the owners of the features that redefine it, through any number of redefinitions, where such an owner is no
    // specialiser of this one (a `:>>` its retargeted `:>` left on the renamed feature): the settle reaches the
    // specialisers of what it is asked, not these, so the copies below them would keep a name the file no longer finds.
    if (ev.type === 'update' && el.ownerId !== null && model.has(el.id)) {
      const seen = new Set<ElementId>([el.id]);
      const queue: ElementId[] = [el.id];
      let below: Set<ElementId> | undefined;
      for (let i = 0; i < queue.length; i++) {
        for (const r of model.relationshipsTo(queue[i]!)) {
          if (r.eClass !== 'Redefinition') continue;
          for (const x of r.source ?? []) {
            if (seen.has(x)) continue;
            seen.add(x);
            queue.push(x);
            const home = model.get(x)?.ownerId;
            if (home === null || home === undefined) continue;
            below ??= new Set(withSpecialisers(model, [el.ownerId]));
            if (!below.has(home)) mark(named, home);
          }
        }
      }
    }
    nameOfRecord(el);
    for (const n of ev.previousNames ?? []) names.add(n);
    if (ev.type !== 'remove') touched.add(el.id);
    // An element that came with its subtree (a paste, a duplicate) is settled whole.
    if (ev.type === 'add') mark(types, el.id);
  }
  for (const id of types) named.delete(id);
  return { types, named, names, touched };
}

/** The names the text could write `targetId` by: its own and those of the features it redefines. */
function lineNames(model: Model, targetId: ElementId): ReadonlySet<string> {
  const out = new Set<string>();
  const target = model.get(targetId);
  if (!target) return out;
  for (const g of [target, ...redefinedClosure(model, target)]) {
    for (const n of [g.declaredName, g.declaredShortName]) if (n !== undefined && n !== '' && !n.startsWith('«')) out.add(n);
  }
  return out;
}

/**
 * Where the next parse puts the implicit end copy `copy` of a usage-body binding that redefines `from` (`part r : Q2 {
 * bind p.load = L; }` makes `r::L`): on the feature the mapper gives it then, by the rule that made it. A copy in an
 * explicit usage redefines what the name finds among the features the usage inherits, or the one most specific
 * feature its types have for it where that redefines it ({@link endCopyProto}, U10): a retype of `r` to Q takes the
 * copy off Q2's `:>> L` and onto Q's `L`, and a retype back onto Q2's again. A copy of a name no feature the usage
 * inherits bears (an unnamed `:>> M` is known by it), and a copy in a copy (a hop of a chain, `p` of `p.load`),
 * redefine the feature its owner's types have for the name.
 *
 * `undefined` where the copy stays (it already is on that feature); `null` where the next parse would make none
 * (nothing its owner inherits is known by the name): a STALE copy, which the settle parts from the feature it
 * redefined ({@link isStaleCopy}), so the page does not prove through a copy the saved file does not make.
 */
function endCopyLanding(model: Model, copy: ElementRecord, from: ElementId): ElementId | null | undefined {
  const owner = copy.ownerId === null ? undefined : model.get(copy.ownerId);
  // By the name the author wrote for it, where the saved text writes that ({@link endHeadOf}); else by its own.
  const name = endHeadOf(model, copy) ?? copy.declaredName;
  if (!owner || name === undefined || name === '') return undefined;
  const proto = endCopyFeature(model, owner, name);
  if (proto === undefined) return null;
  return proto.id !== from && proto.id !== copy.id ? proto.id : undefined;
}

/**
 * Is `el` an implicit end copy that redefines nothing? The settle leaves one when the saved text would make none: its
 * name is no longer one its owner inherits (after a retype, a delete or a rename), so the saved file reads the binding
 * that holds it with an unresolved end. The page reads such a copy as a feature of its owner with no value and no
 * relation to the feature it redefined: the binding then carries nothing through it, and an equation over it is not
 * decided, as the file's unresolved name is not. Revived by a later settle that finds the name again.
 */
export function isStaleCopy(model: Model, el: ElementRecord): boolean {
  return el.attrs.implicit === true && !model.children(el.id).some((r) => r.eClass === 'Redefinition' && (r.source ?? [])[0] === el.id);
}

/**
 * Does a type `owner` inherits from hold a stale copy ({@link isStaleCopy}) known by `name`? The saved file has no such
 * copy, so what the name finds there, and the one feature the types have for it, is another feature (a type below, an
 * unnamed `:>> N`) that the page's lookups ({@link endCopyFeature}) cannot see past the stale copy they meet first: the
 * page would part the copy of a binding the file makes on that feature (soak seed 91332, the page T where the file read F).
 * Only where a feature of those types answers to the name besides, so the file finds that one: the copy is then parted and
 * its binding withheld, as one the page cannot follow.
 */
function shadowedByStale(model: Model, owner: ElementRecord, name: string): boolean {
  const types = generalizationsWithImplicit(model, owner.id);
  const bears = (c: ElementRecord): boolean => c.declaredName === name || c.declaredShortName === name;
  if (!types.some((t) => model.children(t.id).some((c) => bears(c) && isStaleCopy(model, c)))) return false;
  // Only where a feature of those types answers to the name besides: nothing else there, and the file finds nothing either.
  return types.some((t) =>
    model.children(t.id).some(
      (c) =>
        !isRelationship(c.eClass) &&
        !isStaleCopy(model, c) &&
        (bears(c) || [c, ...redefinedClosure(model, c)].some((g) => g.declaredName === name || g.declaredShortName === name) || effectiveNameOf(model, c) === name),
    ),
  );
}

/** A feature of `ownerId` other than `exceptId` that bears `name` (its own, or by a feature it redefines). */
function otherNamed(model: Model, ownerId: ElementId, name: string, exceptId: ElementId): ElementRecord | undefined {
  const own = model.children(ownerId).find((c) => c.id !== exceptId && !isRelationship(c.eClass) && (c.declaredName === name || c.declaredShortName === name));
  const hit = own ?? childNamed(model, ownerId, name);
  return hit !== undefined && hit.id !== exceptId ? hit : undefined;
}

/** The feature the next parse gives the implicit end copy `name` of `owner` to redefine (the rule of {@link endCopyLanding}). */
function endCopyFeature(model: Model, owner: ElementRecord, name: string): ElementRecord | undefined {
  const hit = owner.attrs.implicit === true ? undefined : resolveInherited(model, owner.id, name);
  const proto = hit === undefined ? findTypeFeature(model, owner, name) : endCopyProtoOf(model, owner, name, hit);
  // A stale copy is no feature the next parse has: it makes no copy over it.
  return proto !== undefined && isStaleCopy(model, proto) ? undefined : proto;
}

function endCopyProtoOf(model: Model, owner: ElementRecord, name: string, hit: ElementRecord): ElementRecord | undefined {
  // Only a feature is mirrored: a definition or a package the name finds is bound to directly.
  if (!isDefinition(hit.eClass) && !isRelationship(hit.eClass) && hit.eClass !== 'Package' && hit.eClass !== 'LibraryPackage') {
    return endCopyProto(model, owner, name, hit);
  }
  return undefined;
}

/** The feature the next load gives the implicit end copy `copy` to redefine; `undefined` where it makes none, as nothing its owner inherits has the name. */
export function featureCopied(model: Model, copy: ElementRecord): ElementRecord | undefined {
  const owner = copy.ownerId === null ? undefined : model.get(copy.ownerId);
  const name = endHeadOf(model, copy) ?? copy.declaredName;
  return owner === undefined || name === undefined || name === '' ? undefined : endCopyFeature(model, owner, name);
}

/** The path that reads as `id` where `scope` is. */
export const pathTo = (model: Model, id: ElementId, scope: ElementId | null, but?: ElementId): string => refTo(model, id, scope, (ref, at) => resolveFullName(model, ref, at, { exclude: but }));

/** What `rel`, stated in the head of `of`, names `id` by there: `:>> m`, `: Lib::T`. */
export const headText = (model: Model, rel: ElementRecord, of: ElementRecord, id: ElementId): string =>
  of.attrs.stateSubactionRef === true ? qualifiedRef(model, id) : rel.eClass === 'Redefinition' ? redefinitionForm(model, id, of.ownerId, of.id).ref : refTo(model, id, of.ownerId, specResolver(model, rel.eClass, of.id));

/** Is it a connection, a binding or a flow, whose ends are written as paths to what they reach? */
export const endsByPath = (el: ElementRecord): boolean => CHAIN_STATEMENT_CLASSES.has(el.eClass);

/** The most rounds {@link settleRedefinitions} makes: it stops at the first that moves nothing, so this only ends a cycle. */
const MAX_SETTLE_ROUNDS = 64;

/**
 * Move the redefinitions in `changed` (types, or usages: the owners of the features that redefine) and in
 * everything that specialises them to the feature the saved text puts them on when it is read again: each is
 * written as {@link redefinitionForm} writes it, and resolved by the redefinition rule as the next parse resolves
 * it; the implicit end copy of a usage-body binding, which the text leaves out, goes where the next parse makes it
 * ({@link endCopyLanding}). An edit that changes what a type inherits or has (the Properties panel's type field, a line drawn from it
 * to a type, a typing deleted, a feature moved, renamed or removed) leaves a redefinition on a feature it no
 * longer has: `part s : Q2 { attribute :>> M; }` retyped to Q kept its `:>> M` on Q2's unnamed `:>> M default =
 * 2.0`, which Save writes as `:>> M` and the next load lands on Q's `M` — the page read 2 and the file 1. A
 * redefinition whose written form lands on its own target stays; one the text cannot express at all (its target has
 * no name and redefines nothing that has) goes, as Save writes the feature without it.
 *
 * Only the redefinitions OWNED by a changed type are asked (a nested one resolves through the target its parent's
 * `part :>> p` has taken, so a parent that moved asks its own children in the next round), and every move of a
 * round is decided before any is made, as the mapper's rounds decide: a sibling is read against the model of the
 * round before it. A chain of nested redefinitions, or of the copies of a `bind p1.p2.p3.p4.x = ...`, takes a round
 * per hop, so the rounds go on until one moves nothing ({@link MAX_SETTLE_ROUNDS} is a guard against a cycle of moves,
 * not the depth that is settled).
 *
 * `touched` are the features the edit changed ({@link redefinitionsDirtiedBy}): where one of them now bears a name
 * on a redefined feature's line, the redefinition goes back to the base feature the load of its base name would
 * keep it on, as the text with that name kept the two features apart. A collision of names the text was loaded
 * with is as written.
 *
 * With `names`, the first round asks only the redefinitions whose target's line bears one of them
 * ({@link DirtiedRedefinitions.named}); the rounds after it ask what the moves of the round before changed.
 *
 * @returns how many redefinitions moved.
 */
export function settleRedefinitions(
  model: Model,
  changed: ElementId | Iterable<ElementId>,
  touched?: ReadonlySet<ElementId>,
  names?: ReadonlySet<string>,
): number {
  const first = withSpecialisers(model, typeof changed === 'string' ? [changed] : changed);
  // Two frontiers: the types asked of everything they own (`deep`), and those asked of the lines `filter` names
  // (`shallow`: a type the moves of the round before left a sibling in).
  let deep: ElementId[] = names === undefined ? first : [];
  let shallow: ElementId[] = names === undefined ? [] : first;
  let filter: ReadonlySet<string> | undefined = names;
  let moved = 0;
  /** The copies the settle made stale or put back: the bindings that end in them are marked after the rounds. */
  const staled = new Set<ElementId>();
  /** Of those, the copies the saved file merges into another feature of their owner ({@link markStaleBindings}). */
  const parted = new Set<ElementId>();
  for (let round = 0; round < MAX_SETTLE_ROUNDS && deep.length + shallow.length > 0; round++) {
    const moves: Array<{ rel: ElementId; to: ElementId | null; from: ElementId; feature: ElementId; owner: ElementId; make?: true; copy?: true; parted?: true; rename?: string }> = [];
    const lines = new Map<ElementId, ReadonlySet<string>>();
    const ask = (typeId: ElementId, only: ReadonlySet<string> | undefined): void => {
      const type = model.get(typeId);
      if (!type || type.attrs.isLibrary === true) return;
      for (const f of model.children(typeId)) {
        if (f.attrs.isLibrary === true) continue;
        // The text leaves an implicit end copy out, and the next parse makes it anew: on the feature the mapper gives
        // it then, which is where the page puts it now.
        const copy = f.attrs.implicit === true;
        for (const rel of model.children(f.id)) {
          if (rel.eClass !== 'Redefinition' || (rel.source ?? [])[0] !== f.id || (rel.target ?? []).length !== 1) continue;
          const from = rel.target![0]!;
          let line = lines.get(from);
          if (line === undefined) lines.set(from, (line = lineNames(model, from)));
          if (copy) {
            // Moved in place, never removed and made again: a binding holds the copy, and removing it would take the
            // binding along. A copy the next parse would not make (nothing its owner inherits is named so) is parted
            // from the feature it redefined and stays as a stale copy ({@link isStaleCopy}); a later settle that finds
            // the name again puts it back. It is known by its own name, which the line of the feature it redefines may
            // not bear (`M2` for `X :>> M`).
            if (only !== undefined && !(f.declaredName !== undefined && only.has(f.declaredName)) && ![...line].some((n) => only.has(n))) continue;
            // A stale copy in a type below hides what the name finds there: the copy is parted and its binding withheld.
            const written = endHeadOf(model, f) ?? f.declaredName;
            if (written !== undefined && written !== '' && shadowedByStale(model, model.get(typeId)!, written)) {
              moves.push({ rel: rel.id, to: null, from, feature: f.id, owner: typeId, copy: true, parted: true });
              continue;
            }
            const to = endCopyLanding(model, f, from);
            if (to !== undefined) moves.push({ rel: rel.id, to, from, feature: f.id, owner: typeId, ...(to === null ? { copy: true as const } : {}) });
            else {
              // A copy that stays is asked again whether a member of its owner now bears its name ({@link claimedCopy}).
              staled.add(f.id);
              // The copy stays on the feature, but the next parse names it by that feature's name now (a renamed
              // `:>> M` makes the copy `Zd3`, not `N2`): the copy takes the name, or, where another feature of the
              // owner bears it, the binding merges into that one and the copy is parted (stale).
              const target = model.get(from);
              const want = target && (target.declaredName ?? target.declaredShortName ?? effectiveNameOf(model, target));
              if (want !== undefined && want !== '' && want !== f.declaredName) {
                if (otherNamed(model, typeId, want, f.id) !== undefined) moves.push({ rel: rel.id, to: null, from, feature: f.id, owner: typeId, copy: true, parted: true });
                else moves.push({ rel: '', to: from, from, feature: f.id, owner: typeId, rename: want });
              }
            }
            continue;
          }
          // A target with no name the text can write (the feature it redefined is gone, and it has none of its own):
          // Save writes the feature without the redefinition, so the page does too.
          if (line.size === 0) {
            moves.push({ rel: rel.id, to: null, from, feature: f.id, owner: typeId });
            continue;
          }
          if (only !== undefined && ![...line].some((n) => only.has(n))) continue;
          const form = redefinitionForm(model, from, f.ownerId, f.id);
          if (unprintableRef(form.ref)) {
            moves.push({ rel: rel.id, to: null, from, feature: f.id, owner: typeId });
            continue;
          }
          let to = form.lands ?? resolveRedefinedFeature(model, form.ref, f.id, f.ownerId)?.id;
          // A path the text cannot read (it steps through an unnamed part): Save writes the feature without it.
          if (pathThroughUnnamed(model, form.ref, to ?? from)) {
            moves.push({ rel: rel.id, to: null, from, feature: f.id, owner: typeId });
            continue;
          }
          if (to === from && touched !== undefined) to = healedLanding(model, from, f.ownerId, f.id, touched) ?? to;
          if (to === undefined || to === from || to === f.id) continue;
          moves.push({ rel: rel.id, to, from, feature: f.id, owner: typeId });
        }
        // A stale copy redefines nothing: the name it is known by finds a feature again (a retype back, a feature
        // renamed back), and the next parse would make the copy redefine it.
        if (copy && isStaleCopy(model, f)) {
          const name = f.declaredName;
          if (only !== undefined && !(name !== undefined && only.has(name))) continue;
          const owner = model.get(typeId);
          if (owner && name !== undefined && name !== '' && shadowedByStale(model, owner, name)) {
            staled.add(f.id);
            parted.add(f.id);
            continue;
          }
          const proto = owner && name !== undefined && name !== '' ? endCopyFeature(model, owner, name) : undefined;
          // A feature of the owner already bears the name the copy would take: it merges into that one, so none is made.
          const protoName = proto && (proto.declaredName ?? proto.declaredShortName ?? effectiveNameOf(model, proto));
          const taken = protoName !== undefined && protoName !== name && otherNamed(model, typeId, protoName, f.id) !== undefined;
          if (proto && proto.id !== f.id && !taken) moves.push({ rel: '', to: proto.id, from: proto.id, feature: f.id, owner: typeId, make: true, copy: true });
          else {
            staled.add(f.id);
            if (taken) parted.add(f.id);
          }
        }
      }
    };
    const deepSet = new Set(deep);
    for (const typeId of deep) ask(typeId, undefined);
    for (const typeId of shallow) if (!deepSet.has(typeId)) ask(typeId, filter);
    if (moves.length === 0) break;
    // What the moves leave a sibling to meet: the names of the lines they part and join, and of the features that moved.
    const movedNames = new Set<string>();
    if (names !== undefined) {
      const add = (id: ElementId | null): void => {
        const el = id === null ? undefined : model.get(id);
        if (!el) return;
        for (const g of [el, ...redefinedClosure(model, el)]) {
          if (g.declaredName !== undefined) movedNames.add(g.declaredName);
          if (g.declaredShortName !== undefined) movedNames.add(g.declaredShortName);
        }
      };
      for (const mv of moves) (add(mv.feature), add(mv.from), add(mv.to));
    }
    model.transaction(() => {
      for (const mv of moves) {
        if (mv.rename !== undefined) model.update(mv.feature, { declaredName: mv.rename });
        else if (mv.make) model.create('Redefinition', { id: model.has(`impl-redef-${mv.feature}`) ? undefined : `impl-redef-${mv.feature}`, ownerId: mv.feature, source: [mv.feature], target: [mv.to!] });
        else if (mv.to === null) model.remove(mv.rel);
        else model.update(mv.rel, { target: [mv.to] });
      }
    });
    moved += moves.length;
    for (const mv of moves) {
      if (!mv.copy) continue;
      staled.add(mv.feature);
      if (mv.parted) parted.add(mv.feature);
    }
    // The features that moved ask what is nested in them (it resolves through the target they have taken); the
    // types around them ask what the moves left them, by the names of the lines that changed.
    deep = withSpecialisers(model, moves.map((mv) => mv.feature));
    const owners = withSpecialisers(model, moves.map((mv) => mv.owner));
    if (names === undefined) {
      deep = [...new Set([...deep, ...owners])];
      shallow = [];
    } else {
      const deepNext = new Set(deep);
      shallow = owners.filter((x) => !deepNext.has(x));
      filter = movedNames;
    }
  }
  if (staled.size > 0) markStaleBindings(model, staled, parted);
  return moved;
}

/**
 * Is `el` an implicit end copy whose owner has a member of its own that bears the copy's name (after a rename, or a
 * member made, on the line the copy was made for)? The saved file makes no copy there: it binds that member, which
 * the page does not (a stale copy, or one on another feature), so it cannot say what the file reads of the binding.
 * A stale copy no member of its owner bears is read by the file as an unresolved end, which binds nothing.
 */
function claimedCopy(model: Model, el: ElementRecord): boolean {
  if (el.attrs.implicit !== true || el.ownerId === null || el.declaredName === undefined || el.declaredName === '') return false;
  const name = el.declaredName;
  return model.children(el.ownerId).some(
    (c) =>
      c.id !== el.id &&
      c.attrs.implicit !== true &&
      !isRelationship(c.eClass) &&
      [c, ...redefinedClosure(model, c)].some((g) => g.declaredName === name || g.declaredShortName === name),
  );
}

/** The chain connectors beside a binding (map-to-model's CHAIN_CONNECTOR_CLASSES): the mapper's `partedEnd` mark is made on them too. */
const OTHER_CHAIN_CONNECTORS: ReadonlySet<string> = new Set(['ConnectionUsage', 'Connector', 'InterfaceUsage', 'Flow', 'FlowUsage']);

/**
 * Mark the bindings that end in a stale copy, or in a feature a stale copy owns (`attrs.staleEnd`), and clear the mark
 * of those that no longer do. The saved file has no such copy, so it reads such a binding with an unresolved end, which
 * binds nothing: every reader of a binding (`isBindingEdge`, `isBindingConnector`) leaves a marked one aside.
 *
 * Where a member of the copy's owner bears its name ({@link claimedCopy}) the file binds that member instead, and the
 * page cannot say which feature the binding joins in the file, or what value it contradicts: the binding is marked
 * `attrs.partedEnd` too, and the scope of the element that owns it offers no name (DefiningEquations.partedHolder), so
 * no row naming one is decided (soak seeds 333, 1115 and 3034: the page FF, the file ??).
 */
function markStaleBindings(model: Model, copies: ReadonlySet<ElementId>, parted: ReadonlySet<ElementId>): void {
  const ids: ElementId[] = [...copies];
  for (let i = 0; i < ids.length; i++) for (const c of model.children(ids[i]!)) if (!isRelationship(c.eClass)) ids.push(c.id);
  /** 0: no end is a stale or claimed copy; 1: one is stale; 2: one is claimed by a member of its owner. */
  const staleChain = (id: ElementId): 0 | 1 | 2 => {
    let out: 0 | 1 = 0;
    for (let o: ElementId | null | undefined = id; o !== null && o !== undefined; o = model.get(o)?.ownerId) {
      const el = model.get(o);
      if (!el) return 0;
      if (parted.has(el.id) || claimedCopy(model, el)) return 2;
      if (isStaleCopy(model, el)) out = 1;
    }
    return out;
  };
  // An end that is an implicit copy hiding an override the types give the name (the mapper's mark, kept for the page
  // as the copy stands now: a rename, a retype or an Undo settles the copy again, and the mark follows).
  const hidesOverride = (id: ElementId): boolean => {
    const c = model.get(id);
    if (!c || c.attrs.implicit !== true || c.ownerId === null || c.declaredName === undefined) return false;
    const owner = model.get(c.ownerId);
    const red = model.children(c.id).find((r) => r.eClass === 'Redefinition' && (r.target ?? []).length === 1);
    const from = red === undefined ? undefined : model.get(red.target![0]!);
    return owner !== undefined && from !== undefined && leavesOutOverride(model, owner, endHeadOf(model, c) ?? c.declaredName, from);
  };
  model.transaction(() => {
    for (const id of new Set(ids)) {
      for (const b of model.edgesOf(id)) {
        if (b.attrs.isLibrary === true || isRelationship(b.eClass)) continue;
        if (!b.eClass.startsWith('BindingConnector')) {
          // Another chain connector (`connect`, an interface, a flow) is never stale or claimed here: only the mapper's
          // mark for an end copy that hides an override follows the copy as it stands.
          if (!OTHER_CHAIN_CONNECTORS.has(b.eClass)) continue;
          const hides = [...(b.source ?? []), ...(b.target ?? [])].some(hidesOverride);
          if ((b.attrs.partedEnd === true) !== hides || (b.attrs.copyHides === true) !== hides) {
            model.setAttrs(b.id, { partedEnd: hides ? true : undefined, copyHides: hides ? true : undefined });
          }
          continue;
        }
        const ends = [...(b.source ?? []), ...(b.target ?? [])].map(staleChain);
        const stale = ends.some((e) => e === 1);
        // A copy parted by an earlier settle stays so while it is stale: the name it was merged under is not kept.
        const hides = [...(b.source ?? []), ...(b.target ?? [])].some(hidesOverride);
        const apart = ends.includes(2) || (stale && b.attrs.partedEnd === true && b.attrs.copyHides !== true) || hides;
        if ((b.attrs.staleEnd === true) !== stale || (b.attrs.partedEnd === true) !== apart || (b.attrs.copyHides === true) !== hides) {
          model.setAttrs(b.id, { staleEnd: stale ? true : undefined, partedEnd: apart ? true : undefined, copyHides: hides ? true : undefined });
        }
      }
    }
  });
}

/**
 * A `:>> m` that names nothing is kept as a name ({@link ./follow-names}, and the reading of a text). Once an edit gives it a
 * feature to redefine, it redefines that one, as in the file saved then. One of the library is not asked: the text is read first.
 */
function bindKeptRedefinitions(model: Model): number {
  let bound = 0;
  for (const el of model.filter((e) => e.attrs.redefines !== undefined && e.attrs.isLibrary !== true)) {
    if (!Array.isArray(el.attrs.redefines)) continue;
    const kept = el.attrs.redefines.map(String);
    const left = kept.filter((ref) => {
      const to = resolveRedefinedFeature(model, ref, el.id, el.ownerId);
      if (to === undefined || to.attrs.isLibrary === true || to.id === el.id) return true;
      model.create('Redefinition', { ownerId: el.id, source: [el.id], target: [to.id], ...(ref.includes('.') ? { attrs: { chain: ref } } : {}) });
      bound++;
      return false;
    });
    if (left.length < kept.length) model.setAttrs(el.id, { redefines: left.length > 0 ? left : undefined });
  }
  return bound;
}

/**
 * Settle what `events` (the changes of one edit, in any order) left: the redefinitions {@link redefinitionsDirtiedBy}
 * names, moved where the saved text puts them ({@link settleRedefinitions}). The one call every route that edits a model
 * ends in: a command of the editor, the SDK, a raw call on the model on screen, a REST commit's working copy. A failure
 * leaves the edit as it stood: a model may differ from its file, not lose the edit.
 *
 * @returns how many redefinitions moved.
 */
export function settleRedefinitionsAfter(model: Model, events: readonly ChangeEvent[]): number {
  if (events.length === 0) return 0;
  try {
    let moved = bindKeptRedefinitions(model);
    const dirtied = redefinitionsDirtiedBy(model, events);
    if (dirtied.types.size > 0) moved += settleRedefinitions(model, dirtied.types, dirtied.touched);
    if (dirtied.named.size > 0) moved += settleRedefinitions(model, dirtied.named, dirtied.touched, dirtied.names);
    const freed = settleInheritedEnds(model, events);
    moved += dropOrphanCopies(model, events, freed);
    return moved;
  } catch (err) {
    console.error('settleRedefinitions failed', err);
    return 0;
  }
}

/**
 * An implicit end copy that nothing outside its own subtree refers to any more (the binding that made it went) is not in the
 * saved file: it goes too, or it would keep resolving, and hiding an override, on a page whose file has no such member.
 * Only the owners of what `events` removed and of the ends it had are asked, and `freed`, then the owners of the copies that redefined a copy dropped.
 *
 * @returns how many copies were dropped.
 */
function dropOrphanCopies(model: Model, events: readonly ChangeEvent[], freed: readonly ElementId[] = []): number {
  const queue: ElementId[] = [...freed];
  for (const ev of events) {
    if (ev.type !== 'remove' || !ev.element) continue;
    if (ev.element.ownerId !== null) queue.push(ev.element.ownerId);
    // The copies made for its ends are where the ends are: in a part of its owner that is written, or that is a copy too.
    for (const end of [...(ev.element.source ?? []), ...(ev.element.target ?? [])]) if (model.has(end)) queue.push(...model.ancestors(end).map((a) => a.id));
  }
  let dropped = 0;
  for (let i = 0; i < queue.length; i++) {
    const owner = queue[i]!;
    if (!model.has(owner)) continue;
    for (const c of [...model.children(owner)]) {
      if (c.attrs.implicit !== true || isRelationship(c.eClass) || c.attrs.isLibrary === true) continue;
      const own = new Set<ElementId>([c.id, ...model.descendants(c.id).map((d) => d.id)]);
      if ([...own].some((id) => model.edgesOf(id).some((e) => !own.has(e.id)))) continue;
      // What the dropped copy redefined may have been held by it alone.
      for (const id of own) {
        for (const e of model.edgesFrom(id)) {
          if (e.eClass !== 'Redefinition') continue;
          for (const t of e.target ?? []) {
            const home = model.get(t)?.ownerId;
            if (home !== null && home !== undefined) queue.push(home);
          }
        }
      }
      model.remove(c.id);
      dropped++;
    }
  }
  return dropped;
}

/** A redefinition whose target is about to go, with the reference the saved text writes it by now. */
export interface RedefinitionToRetarget {
  rel: ElementId;
  ref: string;
}

/**
 * The redefinitions that stay when `going` (the elements a removal is about to take, what they own and the edges
 * that reference them) goes, and whose target does not: each with the reference Save writes it by now (the base
 * name `M` of a target that redefines Q's `M`, however it is named itself). Taken BEFORE the removal;
 * {@link retargetRedefinitions} reads it back after.
 */
export function redefinitionsToRetarget(model: Model, going: ReadonlySet<ElementId>): RedefinitionToRetarget[] {
  const out: RedefinitionToRetarget[] = [];
  for (const g of going) {
    for (const rel of model.relationshipsTo(g)) {
      if (rel.eClass !== 'Redefinition' || going.has(rel.id) || (rel.source ?? []).length !== 1 || (rel.target ?? []).length !== 1) continue;
      const f = model.get(rel.source![0]!);
      if (!f || going.has(f.id) || rel.ownerId !== f.id || f.attrs.isLibrary === true || f.attrs.implicit === true) continue;
      const ref = redefinitionRef(model, g, f.ownerId, f.id);
      if (!unprintableRef(ref)) out.push({ rel: rel.id, ref });
    }
  }
  return out;
}

/**
 * After the removal {@link redefinitionsToRetarget} listed for: land each redefinition `Model.remove` moved up the
 * chain (to the nearest feature that stays) on the feature its reference finds now, where that is below it in
 * the same line — a level the walk skipped (Q4's `M4 redefines Q::M` beside Q2's `:>> M`: deleted, `part s : Q4 {
 * attribute :>> M; }` reads Q2's, as the text without M4 does). A reference that lands elsewhere leaves it where
 * the walk put it.
 *
 * @returns how many redefinitions moved.
 */
export function retargetRedefinitions(model: Model, listed: readonly RedefinitionToRetarget[]): number {
  let moved = 0;
  model.transaction(() => {
    for (const { rel: relId, ref } of listed) {
      const rel = model.get(relId);
      const f = rel ? model.get((rel.source ?? [])[0] ?? '') : undefined;
      const now = (rel?.target ?? [])[0];
      if (!rel || !f || now === undefined) continue;
      const hit = resolveRedefinedFeature(model, ref, f.id, f.ownerId);
      if (!hit || hit.id === f.id || hit.id === now || !redefinedClosure(model, hit).some((g) => g.id === now)) continue;
      model.update(relId, { target: [hit.id] });
      moved++;
    }
  });
  return moved;
}

/**
 * Have `model` follow every removal made in it as the saved text reads it: the redefinitions that stay and whose
 * target goes land on the feature the name they are saved by finds now ({@link redefinitionsToRetarget},
 * {@link retargetRedefinitions}), where `Model.remove`'s walk up the removed target's redefinitions would skip a
 * level. For a model somebody removes from: the editor's model on screen (a command, the SDK, a peer's edit), the
 * working copy of a REST commit. Only the EXPLICIT redefinitions whose target goes are landed: an implicit end copy
 * stays where `Model.remove` put it, and a typing or specialization removed or retargeted is settled by nothing
 * here: the settle that ends the edit does that ({@link settleRedefinitionsAfter}, for a command, the SDK, a raw call
 * on the model on screen and a REST commit). A failure leaves the removal as `Model.remove`
 * walks it: a model may differ from its file, not lose the delete. Returns the call that stops following.
 */
export function followRedefinitionRemovals(model: Model): () => void {
  return model.addRemovalPlanner((going) => {
    try {
      const listed = redefinitionsToRetarget(model, going);
      if (listed.length === 0) return undefined;
      return () => {
        try {
          retargetRedefinitions(model, listed);
        } catch (err) {
          console.error('retargetRedefinitions failed', err);
        }
      };
    } catch (err) {
      console.error('redefinitionsToRetarget failed', err);
      return undefined;
    }
  });
}

/**
 * The path from `scope` down to `targetId`, each step written the way the
 * notation writes it: `::` into a package or a definition (a membership, as
 * in `Hazards::LostLinkHazard`), `.` into a usage (a feature chain, as in
 * `vehicle.engine`). Joining every step with `.` wrote `Hazards.LostLinkHazard`
 * for a package member, which reads as a feature of a feature; the resolver
 * accepts both separators, so this changes the text and not what it binds.
 */
function relativePath(
  model: Model,
  targetId: ElementId,
  scope: ElementId | null,
  effective: false | 'first' | 'unique' = false,
  reads?: EndReading,
): string | undefined {
  const names: string[] = [];
  const owners: ElementRecord[] = [];
  let cur: ElementRecord | undefined = model.get(targetId);
  const guard = new Set<ElementId>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    const head = cur.ownerId === scope;
    const nm = writtenName(model, cur) || (effective && (!head || effective === 'unique') ? effectiveSegment(model, cur, effective === 'first') : undefined);
    if (!nm) return undefined; // anonymous ancestor — cannot path through it
    // A named segment is read by name: one behind an earlier member of its name is not it. The head is read lexically
    // (`resolveFullName`: the first member DECLARED by the name), whatever the statement.
    if (reads && writtenName(model, cur) && behindAnEarlierMember(model, cur, head ? 'name' : reads)) {
      throw new EarlierMemberOfName(qualifiedRef(model, targetId));
    }
    names.unshift(nm);
    owners.unshift(cur);
    if (head) {
      return names.reduce((path, name, i) => `${path}${owners[i - 1]!.eClass.endsWith('Usage') ? '.' : '::'}${name}`);
    }
    if (cur.ownerId === null) break;
    cur = model.get(cur.ownerId);
  }
  return undefined;
}

function qualifiedRef(model: Model, targetId: ElementId): string {
  // F2 residual: quote each name so a package named 'my pkg' round-trips
  // ('my pkg'::Target) instead of emitting an unparseable raw path. Name by name, for one may hold `::` itself.
  const target = model.get(targetId);
  if (target === undefined) return '';
  return [target, ...model.ancestors(targetId)].reverse().map((e) => {
    const name = e.declaredName ?? e.declaredShortName;
    return name === undefined ? `«${e.eClass}»` : quoteName(name);
  }).join('::');
}

/* ──────────────────────────────── values ──────────────────────────────── */

/**
 * The text to emit for a feature value: the author's own lexeme when the model
 * still carries it AND it still denotes the current number.
 *
 * `attrs.valueText` is written by the parser beside a numeric `attrs.value`
 * (`1500.0`, `1e3`). Any later change to the value — the Properties panel, the
 * SDK, a collaborator — makes the lexeme stale; the `Number(t) === v` guard is
 * what makes that safe, not any discipline at the write sites.
 */
function valueLexeme(el: ElementRecord): string {
  const v = el.attrs.value;
  const t = el.attrs.valueText;
  if (typeof v === 'number' && typeof t === 'string' && t !== '' && Number(t) === v) return t;
  return formatValue(v);
}

function formatValue(v: unknown): string {
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return String(v);
  // Objects/arrays (allowed by AttrValue) must not degrade to "[object Object]";
  // emit valid JSON so the value survives round-trip.
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function attrStr(el: ElementRecord, key: string): string {
  const v = el.attrs[key];
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

/**
 * The text of a note body, or a THROW when it has none that can be written.
 *
 * This is emitted with no escaping at all, into a terminal that has no escape
 * for its own terminator (see `semantics/notes.ts`, which also records the one
 * other verbatim-written string — a value expression — that this does not
 * cover). A body carrying it closes the note early and everything
 * after it is re-read as declarations — silently, because the corrupted file
 * parses. Refusing to produce the file is the honest answer: the write
 * boundaries refuse such a value and `validation/unwritable-note-body` reports a
 * model that already holds one, so reaching this throw means both were bypassed.
 */
/** ` locale "en_US"` of a documentation (§8.2.2.4.2), or nothing. */
function localeOf(locale: unknown): string {
  return typeof locale === 'string' ? ` locale ${quoteString(locale)}` : '';
}

function noteBody(el: ElementRecord, key: 'body' | 'text'): string {
  const text = attrStr(el, key);
  if (!isWritableNoteBody(text)) throw new UnwritableNoteBodyError(el.id, key);
  return text;
}
