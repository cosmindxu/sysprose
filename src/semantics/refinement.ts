/**
 * `refine --via composition` — do the component contracts, together with the
 * equalities the model actually states, entail the system contract?
 *
 * THE CHARTER OF THIS FILE, IN ONE LINE: **the obligations are Cimatti's, in
 * NORMAL FORM, over a γ the tool's own value semantics already honour — and an
 * unsatisfiable antecedent is never printed as "refined".** Everything below is
 * one of those three clauses made mechanical:
 *
 *  - **Normal form is load-bearing, not a flourish.** `nf(C) = ¬A ∨ G`. With
 *    bare guarantees the static check is UNSOUND under mutual support: take
 *    A₁ = G₂ = p and A₂ = G₁ = p against a system contract ⟨true, p⟩. Both
 *    bare-guarantee obligations pass, and yet an implementation with `p` false
 *    satisfies each component contract and breaks the system guarantee.
 *    `cimatti-2015` reduces to normal form precisely for the refinement checks,
 *    and so does this. `cofer-2012`'s soundness argument rests on a temporal
 *    order a static check does not have, and is not borrowed here.
 *  - **Step (0) comes before every obligation.** `check(A ∧ ⋀ nf(C′) ∧ γ)`.
 *    Sub-contracts C₁ = ⟨true, x > 10⟩ and C₂ = ⟨true, x < 5⟩ over one bind
 *    class make the antecedent of obligation (3) unsatisfiable, so (3) holds
 *    VACUOUSLY — and without step (0) the tool prints "obligation (3) proved"
 *    for an architecture whose components cannot coexist and whose system
 *    guarantee is absurd. A vacuity is `verification/contract-set-vacuous`,
 *    inconclusive, exit 2, and no flag launders it.
 *  - **γ is what the model STATES and what this tool already computes.** It is
 *    the `bind` / `BindingConnector` equalities and the directional item flows
 *    `propagateValues` carries ("carry the source value forward to the target",
 *    {@link ./connectors}), encoded as `target = source`. A γ that diverged
 *    from `propagateValues` would break the whole lane's stated gate, because
 *    `checkConstraints`, the app and every existing report already honour those
 *    flows — and an unencoded flow produces exactly the false negative §3.6's
 *    worked example shows: "assumption of `flightComputer` not discharged:
 *    witness …voltage = 0" is what you get when a flow that DOES carry the
 *    voltage was not encoded.
 *  - **A bare `connection` is not an equality.** It is listed under
 *    {@link RefinementGroup.notEncoded} with the `bind` hint, never folded in
 *    silently. `--connections-as-equalities` opts into the OCRA reading, and
 *    when it is used the fact is printed on every verdict line. The refusal is
 *    a STRICTER reading than the one published path takes — `cristoforetti-2026`
 *    §4.1 translates `connect` and `bind` alike into OCRA ports and connections
 *    — and that counter-evidence is recorded rather than buried.
 *  - **Nothing here is temporal.** This is the propositional/numeric shape, not
 *    OCRA's temporal refinement. No verdict may mention ordering or time, and
 *    none of them does.
 *
 * WHAT A "SYSTEM" AND ITS "COMPONENTS" ARE, read off the model rather than
 * guessed. A contract is attached to a part by the standard's own `satisfy`
 * edge, which {@link Contract.satisfiedBy} already reads. A contract whose
 * satisfier P transitively OWNS the satisfiers of other contracts is a system
 * contract, and those others are its components — with the nearest such
 * enclosing part winning, so a three-level tree decomposes level by level
 * rather than flattening two levels into one obligation. A contract nothing
 * satisfies, and a part with no contract-bearing parts under it, form no group:
 * a refinement question needs both halves and inventing one would answer about
 * a decomposition the file does not state.
 *
 * WHY THE WORKLIST RATHER THAN THE CLAUSES. Every relation here comes from
 * {@link obligationsOf} — the same gatherer `verify` and `consistency` read —
 * so the three commands cannot disagree about which relations a gate refused or
 * whether one is judged in SI or in the magnitudes the file stores. The only
 * relations built here are γ's, and they are gated through the SAME
 * {@link gateRelation} a `bind` axiom goes through, with the `identity`
 * exemption a binding earns (it states that two features denote one quantity,
 * so it converts across an affine map rather than being refused on one).
 *
 * The backend is passed IN, exactly as {@link ./consistency} and
 * {@link ./engines/smt} take it: whether a solver exists is decided once, in
 * `src/api/verification.ts`, and an absent solver is `verification/tool-absent`
 * rather than a fallback to anything.
 */

import { isDefinition, isUsage, refSegments, type ElementId, type ElementRecord, type Model } from '@core/index';
import { splitQualified } from '@core/names';
import {
  bindingEquivalenceClasses,
  connectorEndsOf,
  isBindingEdge,
  isConnector,
  itemFlowsOf,
} from './connectors';
import {
  contractsOf,
  gateRelation,
  isUserModelElement,
  type Contract,
  type ContractRef,
  type ContractSubject,
  type ContractVariable,
  type Encodable,
  type Fragment,
  type Refusal,
  type RefusalReason,
  type VarSort,
} from './contracts';
import { bindingHolder, carriedEnd, pathBelow, readsContradictedDefinition, shadowedNamesOf, sharedDefinitions } from './defining-equation';
import { evaluateFeatureValue } from './evaluate-model';
import {
  affineRational,
  evaluateDecided,
  rereadRelation,
  statedRational,
  tieSentence,
  type PointValues,
  type Rational,
  withinTolerance,
} from './exact';
import { type ExprNode } from './expr';
import {
  joinedEquality,
  rowElement,
  obligationsOf,
  reachOf,
  reachedBy,
  refusalReaches,
  type Obligation,
  type ReachedSet,
  type RefusalReach,
} from './obligations';
import { lowerQualifiedBody, namesReadIn, statedByQualifiedName } from './relations';
import {
  attachClasses,
  keepClasses,
  classifyRow,
  ClassRollup,
  scriptClassOf,
  type ClassifiableRow,
  type RowClass,
  type RowKind,
  type ScriptClass,
} from './smt/classes';
import { parseRelationBody } from './unit-literals';
import {
  encodeRelation,
  encodeScript,
  encodeVariables,
  notTerm,
  type EncodeVariable,
  type EncodedRelation,
  type ScriptAssertion,
} from './smt/encode';
import {
  rereadPoint,
  sortedCore,
  type CheckOutcome,
  type WitnessValue,
  type Z3Backend,
} from './smt/z3-bridge';
import { linkFailureCensus, withheldEdges, type LinkFailureCensus, type LinkFailureEvent } from './link-failures';
import { isQualified, type DerivationMemo } from './units-eval';
import { bodySays, goneFrom, isOfKind, pathNames, placeName, promisesIn, type HeldPromise, type WrittenPromise } from './promises';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { featureNamed, STEP_KINDS } from './path-values';
import { clausesSaidBy, isRequirementElement } from './requirement-clauses';
import { isWholeRow, wholeContract } from './whole-contract';
import { askedBack, counts, type Back } from './asked-back';
import { flowsCounted } from './value-flows';
import { asOne, doubted, featureAt, isOf, mayBeAbsent, partsMissing, promisedBeside, severalAmong, twoVariants, variantsRead, variationsIn, type Missing, type Several } from './whole-system';
import { unreadOf, unreadSentence } from './there-is';
import { placeNamed } from './asked-thing';
import { unsaidOf } from './account';
import { CALLS_UNREAD, FactIndex, meeting, type Fact, type ReadName, type Says, type Stated } from './system-facts';
import {
  declaredDefinitions,
  definitionEndsFor,
  endMismatchesAgainst,
  pairEndsAgainst,
  type EndMismatch,
  type PairedEnd,
} from './port-conformance';

/* ─────────────────────────────── the codes ───────────────────────────────── */

/** An obligation the solver refuted, with a witness. */
export const REFINEMENT_FAILED_CODE = 'verification/refinement-failed';

/**
 * A component assumption over a quantity NO connection reaches.
 *
 * The structural half of a refuted obligation (4), separated from
 * {@link REFINEMENT_FAILED_CODE} because the two have different fixes: an
 * assumption its siblings simply do not guarantee is a design problem, and one
 * over a feature no `bind` and no `flow` touches is a WIRING problem — the
 * model never said the two quantities are one.
 */
export const UNCONNECTED_ASSUMPTION_CODE = 'verification/unconnected-assumption';

/** An obligation nothing decided: a timeout, a refused clause, an empty question. */
export const REFINEMENT_UNDECIDED_CODE = 'verification/refinement-undecided';

/** Step (0): the sub-contracts, the connections and the system assumption collide. */
export const CONTRACT_SET_VACUOUS_CODE = 'verification/contract-set-vacuous';

/**
 * A `derive` or `refine` chain the file states that is NOT a refinement.
 *
 * Its own code rather than {@link REFINEMENT_FAILED_CODE}, because the fix is a
 * different one and the reader is a different person: a composition failure
 * says the parts do not add up, and this says the requirement somebody derived
 * asks for something its parent does not — either it assumes MORE than the
 * parent grants (so the derived set applies where the parent's guarantee is not
 * in force), or the children together do not entail what the parent promised.
 * Both are edits to a requirement, not to an architecture.
 */
export const DERIVATION_NOT_REFINEMENT_CODE = 'verification/derivation-not-refinement';

/** Every code this module can file, for the exit-contract tables to key on. */
export const REFINEMENT_CODES: readonly string[] = [
  REFINEMENT_FAILED_CODE,
  UNCONNECTED_ASSUMPTION_CODE,
  REFINEMENT_UNDECIDED_CODE,
  CONTRACT_SET_VACUOUS_CODE,
  DERIVATION_NOT_REFINEMENT_CODE,
];

/**
 * The hint a bare `connection` is listed under, composed HERE and nowhere else.
 *
 * §3.6 states it as a sentence a reader acts on, and a second spelling of it in
 * a renderer is how the report and the documentation come to say two different
 * things about the one refusal this command makes on purpose.
 */
export const CONNECTION_HINT =
  'a connection is not an equality; bind the attributes if they are one quantity.';

/**
 * The words every verdict line carries when the opt-in was used.
 *
 * §3.6 requires the fact to be printed on EVERY verdict line, not once in a
 * header, because a reader who scrolls to a row has been handed a different
 * claim: under the flag a bare `connect` was read as a value equality, which is
 * the OCRA reading and not this tool's default.
 */
export const CONNECTIONS_AS_EQUALITIES_NOTE =
  'bare `connect` edges were read as value equalities (`--connections-as-equalities`)';

/**
 * The metaclasses `connect` produces — the ONLY ones the opt-in may read.
 *
 * `CONNECTOR_KINDS` in {@link ./connectors} is wider on purpose: it is every
 * metaclass that carries two connected features, which is the set
 * `propagateValues` walks, and it holds `Allocation` and `InterfaceUsage`. The
 * opt-in is narrower than the walk because its own sentence
 * ({@link CONNECTIONS_AS_EQUALITIES_NOTE}) is about `connect`, §3.6's opt-in is
 * about `connect`, and `cristoforetti-2026` §4.1's counter-evidence is about
 * `connect`. Reading an `allocate` as `target == source` would state a value
 * equality no one wrote and print a sentence about `connect` edges over a file
 * that has none.
 */
const CONNECT_KINDS = new Set(['Connector', 'ConnectionUsage']);

/** Why an edge that is a connector but not a `connect` is refused even under the opt-in. */
function notAConnectHint(eClass: string): string {
  if (eClass === 'Allocation' || eClass === 'AllocationUsage') {
    return (
      'an allocation maps one element onto another for traceability and states nothing about their ' +
      'values, and it is not a bare `connect`, so `--connections-as-equalities` does not read it ' +
      'either; bind the attributes if they are one quantity.'
    );
  }
  if (eClass === 'InterfaceUsage' || eClass === 'InterfaceDefinition') {
    return (
      'an interface joins ports through connections of its own rather than equating two values, and ' +
      'it is not a bare `connect`, so `--connections-as-equalities` does not read it either; bind ' +
      'the attributes if they are one quantity.'
    );
  }
  return (
    `\`${eClass}\` is a connector but not a bare \`connect\`, and ` +
    '`--connections-as-equalities` reads only `connect`; bind the attributes if they are one quantity.'
  );
}

/* ──────────────────────────────── the shapes ─────────────────────────────── */

/** Which family of edges a refinement run reads. */
export type RefinementVia = 'composition' | 'derive' | 'refine' | 'all';

/**
 * The family ONE group was read from. `all` is a run, never a group.
 *
 * On the group rather than only on the run, because the two families answer
 * different questions over different edges and a reader handed a mixed run has
 * to be able to tell which of them a row is about: a composition group is about
 * the parts of a system, and a derivation group is about a requirement somebody
 * wrote down from another requirement.
 */
export type RefinementFamily = 'composition' | 'derive' | 'refine';

/** How a refinement run is narrowed, bounded and told what to encode. */
export interface RefinementOptions {
  /** The solver. Absence is decided by the caller, never here. */
  backend: Z3Backend;
  /** Only the decomposition at this element: a system contract, or the part it is about. */
  elementId?: ElementId;
  /** Which family of edges to read: composition, derivation, refinement, or all three. */
  via?: RefinementVia;
  /** Read a bare `connect` as a value equality — the OCRA reading, opt-in. */
  connectionsAsEqualities?: boolean;
  /** The per-check budget in ms. Every check in this lane is bounded. */
  timeoutMs?: number;
}

/** One relation nothing asserted, with the gate that refused it. */
export interface RefusedClause {
  id: ElementId;
  qualifiedName: string;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  reason: RefusalReason;
  detail: string;
  /** The contract it belongs to, or `null` for a γ edge. */
  contract: string | null;
}

/** What one γ edge IS: an equality the model states, and which construct stated it. */
export type GammaKind = 'bind' | 'flow' | 'connection';

/** One equality γ asserts, named the way a verdict line names it. */
export interface GammaEdge {
  kind: GammaKind;
  id: ElementId;
  qualifiedName: string;
  /** `left == right`, in qualified names — the relation as it is asserted. */
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  left: string;
  right: string;
}

/**
 * A connector this run refused to read as an equality.
 *
 * Listed rather than dropped, and counted on every verdict line: a connection
 * that disappears from a refinement question reads as one that carried the
 * value it does not carry.
 */
export interface UnencodedConnection {
  id: ElementId;
  qualifiedName: string;
  eClass: string;
  /** The connected features, by qualified name. */
  ends: string[];
  /** The sentence §3.6 requires beside it. */
  hint: string;
}

/** Which of Cimatti's two obligations a row is. */
export type RefinementObligationKind = 'composition' | 'assumption';

/** What one obligation came to. */
export type ObligationOutcome =
  | 'proved'
  | 'refuted'
  | 'undecided'
  /** The component assumes nothing, so there is no (4) to discharge. */
  | 'no-assumption';

/** One of Cimatti's obligations, and what the solver made of it. */
export interface RefinementObligation {
  kind: RefinementObligationKind;
  /** The component obligation (4) is about; `null` for obligation (3). */
  component: ContractRef | null;
  /** The part that component's contract is satisfied by, when there is one. */
  part: ContractRef | null;
  outcome: ObligationOutcome;
  /** The `verification/*` code, for a row that is not `proved`. */
  code: string | null;
  /** The sentence a person reads. It always carries the γ census. */
  detail: string;
  /** The counterexample, for `refuted` and empty otherwise. */
  witness: WitnessValue[];
  /** Was every asserted relation re-read as true at that point, in process? */
  witnessConfirmed: boolean;
  /** Which numbers of the model the counterexample does not keep, and why that is none the less one. */
  aside?: string;
  /** How many solver checks this row cost. */
  checks: number;
}

/** One fact of the model a group's proofs may stand on, beside γ: how a value is computed, or what the system asserts. */
export interface StatedFact {
  id: ElementId;
  qualifiedName: string;
  expression: string;
  /** The part it is read at, by name. */
  place: string;
  kind: 'assert' | 'value';
}

/** What this command concluded about one decomposition. */
export type RefinementOutcome = 'refined' | 'not-refined' | 'vacuous' | 'inconclusive';

/** One system contract, its components, and what came of the obligations. */
export interface RefinementGroup {
  /** Which family of edges this group was read from. */
  via: RefinementFamily;
  /** The system contract C = ⟨A, G⟩ — or, `--via derive|refine`, the parent requirement. */
  system: ContractRef;
  /** The `<R-PWR-000>` short name of the system contract, or `''`. */
  shortId: string;
  subject: ContractSubject | null;
  /**
   * The part the system contract is satisfied by.
   *
   * `null` for a DERIVATION group, and that is not an omission: a `derive` edge
   * joins two requirements and says nothing about who satisfies either of them,
   * so naming a part there would attribute the answer to an architecture the
   * edge never mentioned.
   */
  part: ContractRef | null;
  /** The sub-contracts C′, each with the part that satisfies it. */
  components: Array<{ contract: ContractRef; shortId: string; part: ContractRef | null }>;
  outcome: RefinementOutcome;
  /** The `verification/*` code, for a group that is not `refined`. */
  code: string | null;
  /** The sentence a person reads. It always carries the γ census and the mode. */
  detail: string;
  obligations: RefinementObligation[];
  /** The equalities γ asserted, in the order they were read. */
  gamma: GammaEdge[];
  /** What else the model states and the scripts asserted; absent where nothing does. */
  facts?: StatedFact[];
  /** Connectors nothing read as an equality, each with the `bind` hint. */
  notEncoded: UnencodedConnection[];
  /** Relations of this group's contracts that nothing asserted. */
  refused: RefusedClause[];
  /** The unsat core of step (0), when step (0) answered unsat. */
  vacuityCore: string[];
  /** The plan's two-word fragment vocabulary, over the scripts this group ran. */
  fragment: Fragment;
  /** The `set-logic` the last script actually declared. `''` when none ran. */
  logic: string;
  /** How many solver checks this group cost, step (0) included. */
  checks: number;
}

/** What one run came to. */
export interface RefinementResult {
  groups: RefinementGroup[];
  via: RefinementVia;
  /** Was the OCRA reading of a bare `connect` opted into? */
  connectionsAsEqualities: boolean;
  /** How many `bind` equalities γ asserted, over the whole run. */
  bindEqualities: number;
  /** How many item flows γ asserted, over the whole run. */
  itemFlows: number;
  /** How many bare connections γ asserted, under the opt-in only. */
  connectionEqualities: number;
  /** Every connector nothing read as an equality, each listed ONCE. */
  notEncoded: UnencodedConnection[];
  /** Every relation nothing asserted, over the whole run, each listed ONCE. */
  refused: RefusedClause[];
  /** How many contracts were considered at all. */
  contracts: number;
  /**
   * `derive`/`refine` edges whose other end states no contract this lane reads.
   *
   * Counted so that "this model states no chain at all" is a sentence about the
   * file rather than about what this lane could group.
   */
  unreadEdges: number;
  /** Total solver checks. */
  checks: number;
  /** The per-check budget every check above ran under. */
  timeoutMs: number | undefined;
}

/* ────────────────────────── encoding one relation ────────────────────────── */

/**
 * The part of a worklist row this module encodes.
 *
 * A structural type rather than {@link Obligation} itself, because two of this
 * command's relations are not worklist rows at all: a γ item flow is a
 * synthetic `target == source` over two element ids, and it must go through the
 * SAME gates an author's `==` goes through or γ would assert something the
 * numeric surface refuses.
 */
interface RelationRow {
  id: ElementId;
  /** The relation an instance row reads in a context (`Obligation.instance`); else `id`. */
  baseId: ElementId;
  qualifiedName: string;
  expression: string;
  node: ExprNode | null;
  vars: ContractVariable[];
  sortPerVar: Record<string, VarSort>;
  scaled: boolean;
  encodable: Encodable;
  /** Of an equality of γ made here: the features its two ends name. A binding of the worklist has those of its element. */
  ends?: readonly [ElementId, ElementId];
}

/**
 * A relation of this command as the constraint-class register reads it ({@link classifyRow} of
 * ./smt/classes): a label only, which nothing here branches on. `kind` is `clause` for an author's
 * contract and `gamma` for a synthetic item-flow equality, and the variables are the ones
 * {@link encodeRow} encodes: no symbol of its own, because this command reads a name as the feature
 * it names.
 */
export function classifiableOf(
  row: Pick<RelationRow, 'node' | 'vars' | 'sortPerVar' | 'scaled' | 'encodable'>,
  kind: RowKind,
): { row: ClassifiableRow; kind: RowKind } {
  return {
    row: {
      node: row.node,
      vars: row.vars.map(({ symbol: _symbol, ...v }) => v),
      sortPerVar: row.sortPerVar,
      scaled: row.scaled,
      encodable: row.encodable,
    },
    kind,
  };
}

/** One row, encoded under its own scale decision. */
interface EncodedRow {
  row: RelationRow;
  /** `undefined` when the row could not be encoded — the reason is beside it. */
  encoded?: EncodedRelation;
  vars: EncodeVariable[];
  refusal?: Refusal;
}

/** The worklist row a {@link RelationRow} was made from, for the one fact the class register reads off it: the instance. */
const ORIGIN = new WeakMap<RelationRow, Obligation>();

/** A worklist row as this module reads it. */
function rowOf(o: Obligation): RelationRow {
  const row: RelationRow = {
    id: o.element.id,
    baseId: o.instance?.baseId ?? o.element.id,
    qualifiedName: o.element.qualifiedName,
    expression: o.expression,
    node: o.node,
    vars: o.vars,
    sortPerVar: o.sortPerVar,
    scaled: o.scaled,
    encodable: o.encodable,
  };
  ORIGIN.set(row, o);
  return row;
}

/**
 * `row`, refused where a name in it is read through a thing given whole by a `default`: over `attribute w : V default = c.v;` the reading
 * of `s.w.m` is `c.v.m`. That is what the system starts from and no promise, and a proof on it would not say so.
 */
function withoutDefaults(model: Model, row: RelationRow): RelationRow {
  const o = ORIGIN.get(row);
  const at = o?.instance?.contextId ?? model.get(row.baseId)?.ownerId;
  if (at == null || row.encodable !== true || !row.vars.some((v) => v.path.includes('.'))) return row;
  const denoted = sharedDefinitions(model).denote(at);
  /** The step of `steps` that is given whole by a value it only starts from. What an end is connected to is no such value: it is read as what it is there. */
  const startsFrom = (steps: readonly string[], from = 1): { step: string; value: string } | undefined => {
    for (let i = from; i < steps.length; i++) {
      const f = denoted.get(steps.slice(0, i).join('.'))?.feature;
      const given = f === undefined || f.attrs.requirementRole === 'subject' ? undefined : [f, ...redefinedClosure(model, f)].find((g) => g.attrs.value !== undefined && g.attrs.value !== null);
      if (given === undefined || (given.attrs.defaultValue !== true && given.attrs.initialValue !== true)) continue;
      const value = String(given.attrs.value);
      if (given.attrs.connectedEnd === undefined) return { step: steps[i - 1]!, value };
      const around = steps.slice(0, i - 2);
      const to = startsFrom([...around, ...refSegments(value), ''], around.length + 1);
      if (to !== undefined) return to;
    }
    return undefined;
  };
  for (const v of row.vars) {
    const it = startsFrom(refSegments(v.path));
    if (it === undefined) continue;
    const out: RelationRow = { ...row, encodable: { reason: 'unread-definition', detail: `\`${v.path}\` is read through \`${it.step} == ${it.value}\`, which is only a value it starts from, and no promise` } };
    if (o !== undefined) ORIGIN.set(out, o);
    return out;
  }
  return row;
}

/** Is the row read for one instance, and not in a requirement, whose subject is any part of its type? */
const ofInstance = (o: Obligation | undefined): boolean => o?.instance !== undefined && !isWholeRow(o);

const CLASSIFIABLE = new WeakMap<RelationRow, ClassifiableRow>();

/**
 * One encoded row of this command, sorted into its constraint class (a label: nothing here branches on it).
 * `kind` is `clause` for a contract's clause and `gamma` for an equality of γ. Memoised on the row.
 */
function classOfRow(model: Model, e: EncodedRow, kind: RowKind): RowClass {
  let c = CLASSIFIABLE.get(e.row);
  if (c === undefined) {
    const instance = ORIGIN.get(e.row)?.instance;
    c = { ...classifiableOf(e.row, kind).row, ...(instance !== undefined ? { instance } : {}) };
    CLASSIFIABLE.set(e.row, c);
  }
  return classifyRow(c, { model, ...(e.encoded !== undefined ? { encoded: e.encoded } : {}), kind });
}

/** The rows an encoded contract asserts, in the order they are read. */
const rowsOfContract = (c: EncodedContract): EncodedRow[] => [...c.assumptions, ...c.guarantees].filter((r) => r.encoded !== undefined);

/**
 * One script was sent. `rows` are the encoded clauses and γ equalities it asserts. Nothing in this command is
 * pinned (it asserts no value and no definition), so every nonlinear site reads `free`.
 */
function sentOver(rollup: ClassRollup, model: Model, script: { scriptClass: () => ScriptClass }, clauses: readonly EncodedRow[], gamma: readonly EncodedRow[]): void {
  rollup.guard((r) =>
    r.add(script.scriptClass(), [
      ...clauses.filter((e) => e.encoded !== undefined).map((e) => classOfRow(model, e, 'clause')),
      ...gamma.filter((e) => e.encoded !== undefined).map((e) => classOfRow(model, e, 'gamma')),
    ]),
  );
}

/** What a group left out: its contracts' refused clauses and every γ edge a gate refused, as context refused. */
function refusedClassesOf(model: Model, contracts: readonly EncodedContract[], gamma: Gamma): RowClass[] {
  return [
    ...contracts.flatMap((c) => c.refusedRows.map((e) => classOfRow(model, e, 'clause'))),
    ...gamma.refusedReach.map((r) => classOfRow(model, r.row, 'gamma')),
  ];
}

/**
 * Encode one row under its OWN scale decision.
 *
 * The same three lines `judgeBySmt` and `checkConsistency` run, for the same
 * reason: a relation the gates left in raw magnitudes (`range = 5.0 [km]`
 * against a bare `<= 10.0`) is read in kilometres by every surface of this
 * tool, and an encoder that scaled it because it COULD would report
 * `5000 <= 10`. `row.scaled` is the gates' own answer and it is what is passed;
 * nothing here re-derives it.
 *
 * NOTHING IS FREED AND NOTHING IS PINNED. A refinement obligation is a claim
 * about every implementation the contracts admit, so the model's own feature
 * values are not axioms of it — Cimatti's (3) and (4) quantify over the
 * component behaviours, not over one design point. That is why no free set is
 * threaded through here and why `--free` has no meaning for this command.
 *
 * NOR IS A VALUE READ, so a name this tool reads no value for in a clause's
 * context (`Obligation.unread`) is read here as the FEATURE it names. The
 * symbol of its own the other commands give it (`ContractVariable.symbol`)
 * keeps a value the model never states from being pinned or asserted — and
 * this command asserts no value and no definition, only γ and the contracts.
 * Read by a symbol of its own on each side, `sys.cell.e <= 10.0` over `c.e <=
 * 1.0` was two unrelated symbols and a false refutation; refused, it was
 * undecided where the refinement holds.
 */
function encodeRow(row: RelationRow): EncodedRow {
  const vars = encodeVariables(
    row.vars.map(({ symbol: _symbol, ...v }) => v),
    row.sortPerVar,
    { scaled: row.scaled },
  );
  if (row.node === null || row.encodable !== true) {
    return {
      row,
      vars,
      refusal:
        row.encodable === true
          ? { reason: 'unparseable', detail: 'the relation has no readable body' }
          : row.encodable,
    };
  }
  const encoded = encodeRelation(row.node, vars);
  return encoded.ok ? { row, vars, encoded } : { row, vars, refusal: encoded.refusal };
}

/** `(and …)` over the terms that are actually there, or `null` for none. */
function conjunction(terms: readonly string[]): string | null {
  if (terms.length === 0) return null;
  if (terms.length === 1) return terms[0];
  return `(and ${terms.join(' ')})`;
}

/**
 * Everything one encoded row asserts: its relation, and the guards its encoding
 * added.
 *
 * A `≠ 0` guard is an ENCODING assumption rather than a fact the model states,
 * and it travels with the relation that obliged it — dropping the relation and
 * keeping its guard would assert something about a divisor nothing divides by.
 */
function termsOf(row: EncodedRow): string[] {
  if (!row.encoded) return [];
  return [row.encoded.term, ...row.encoded.sideConditions.map((s) => s.term)];
}

/** Why a clause was refused; of one no other command lists, in words too. */
const reasonOf = (r: RefusedClause): string => (r.reason === 'unread-definition' ? `${r.reason}, ${r.detail}` : r.reason);

/** A refused row, in the shape the report lists it under. */
function refusalOf(row: EncodedRow, contract: string | null): RefusedClause {
  return {
    id: row.row.id,
    qualifiedName: row.row.qualifiedName,
    expression: row.row.expression,
    reason: row.refusal?.reason ?? 'unparseable',
    detail: row.refusal?.detail ?? 'the relation was not encoded',
    contract,
  };
}

/* ─────────────────────────── one contract, encoded ───────────────────────── */

/**
 * One contract in normal form, with everything a report has to say about it.
 *
 * `nf` is `null` for the truth: a contract with no encoded guarantee is
 * `¬A ∨ ⊤`, which is ⊤ whatever A says, and asserting it would put a tautology
 * into every script for nothing.
 */
interface EncodedContract {
  /** What it says again of one of several, as contracts of their own: `nf` holds them all ({@link withAgain}). */
  also?: readonly EncodedContract[] | undefined;
  contract: Contract;
  part: ContractRef | null;
  /** The interface usage this contract was instantiated at, when it is an interface contract. */
  interface?: ContractRef;
  assumptions: EncodedRow[];
  guarantees: EncodedRow[];
  refused: RefusedClause[];
  /** The rows behind {@link refused}. */
  refusedRows: EncodedRow[];
  /** `nf(C) = ¬A ∨ G`, or `null` when it is ⊤. */
  nf: string | null;
  /** `A`, or `null` when the contract states no assumption at all. */
  antecedent: string | null;
  /** Did a gate refuse a clause of this contract? */
  hasRefusal: boolean;
  /**
   * Is some `assume` clause of this contract missing from `A`?
   *
   * True when a gate refused one, and true when the worklist produced no row
   * for one at all — the two are the same fact for every purpose here: `A` as
   * built is a PROPER SUBSET of the conjunction the file states, and every use
   * of this contract has to be told so. See {@link encodeContract} for why the
   * direction is fatal rather than merely conservative.
   */
  hasRefusedAssumption: boolean;
  vars: EncodeVariable[];
  nonlinear: boolean;
  syntacticNonlinear: boolean;
  /** The part of a system it is read at, by name, and the name there of what it reads ({@link placed}). */
  at?: PlacedAt;
}

/** `usage` names what the part has of the requirement it satisfies: a value of that one's own is another in each promise. */
interface PlacedAt {
  place: string;
  move: (name: string) => string;
  usage: string;
}

/**
 * Read one contract's clauses off the worklist and put it in normal form.
 *
 * A REFUSED CONJUNCT IS DROPPED AND REPORTED, and WHICH HALF OF THE CONTRACT it
 * came from decides whether that is safe — the two halves of `nf(C) = ¬A ∨ G`
 * do not move in the same direction, and reading them as if they did is how a
 * missing relation buys a proof:
 *
 *  - **A dropped conjunct of G weakens `nf(C)`.** `¬A ∨ (g₁ ∧ g₂)` entails
 *    `¬A ∨ g₁`, so as a PREMISE the smaller form is implied by the real one and
 *    a proof obtained under it is still a proof.
 *  - **A dropped conjunct of A STRENGTHENS `nf(C)`.** `¬(a₁ ∧ a₂)` is
 *    `¬a₁ ∨ ¬a₂`, and dropping `a₂` leaves `¬a₁`, which entails it rather than
 *    following from it. So `¬a₁ ∨ G` is STRONGER than the normal form the file
 *    states, and asserting it as a premise asserts an axiom the model does not
 *    contain. In the limit — every `assume` refused — `antecedent` is `null`
 *    and `nf` collapses to `G`, i.e. "this component promises its guarantee
 *    unconditionally", which is precisely what the file did NOT say.
 *
 * So {@link hasRefusedAssumption} is recorded here and is fatal downstream:
 * {@link judgeGroup} keeps such a contract OUT of the premise set (the only
 * sound premise for a normal form with an unknown conjunct of A is ⊤) and files
 * its own obligation (4) as undecided, which stands the whole group down.
 *
 * As a GOAL any refused conjunct is fatal in both halves — a weaker `nf(C)` is
 * easier to entail and a weaker `A_U` is easier to discharge — so a system
 * contract with any refused clause is never proved here, and neither is the
 * obligation (4) of a component whose `A_U` lost one. Both facts are on the
 * group, so a reader is never left to infer which of them they are holding.
 */
function encodeContract(
  contract: Contract,
  part: ContractRef | null,
  rows: ReadonlyMap<ElementId, EncodedRow[]>,
): EncodedContract {
  // A contract is read at the part that satisfies it — R's clauses with the
  // subject standing for that part, where that reads them differently
  // (`satisfiedBy` of {@link prepare}) — never at its subject type's values.
  const key = part ? satisfiedBy(contract.id, part.id) : undefined;
  const clauses = (key === undefined ? undefined : rows.get(key)) ?? rows.get(contract.id) ?? [];
  const assumptionIds = new Set(contract.assumptions.map((a) => a.id));
  const assumptions = clauses.filter((c) => assumptionIds.has(c.row.baseId));
  const guarantees = clauses.filter((c) => !assumptionIds.has(c.row.baseId));
  const refused: RefusedClause[] = [];
  const refusedRows: EncodedRow[] = [];
  for (const c of clauses) {
    if (c.encoded) continue;
    refused.push(refusalOf(c, contract.qualifiedName));
    refusedRows.push(c);
  }

  const antecedent = conjunction(assumptions.flatMap(termsOf));
  const consequent = conjunction(guarantees.flatMap(termsOf));
  const nf =
    consequent === null
      ? null
      : antecedent === null
        ? consequent
        : `(or ${notTerm(antecedent)} ${consequent})`;

  const vars: EncodeVariable[] = [];
  const seen = new Set<string>();
  for (const c of clauses) {
    for (const v of c.vars) {
      if (seen.has(v.qualifiedName)) continue;
      seen.add(v.qualifiedName);
      vars.push(v);
    }
  }
  return {
    contract,
    part,
    assumptions,
    guarantees,
    refused,
    refusedRows,
    nf,
    antecedent,
    hasRefusal: refused.length > 0,
    // Against the SOURCE clause count, not against `antecedent === null`: an
    // `assume` the worklist produced no row for at all is missing from `A` just
    // as surely as one a gate refused, and the difference is invisible here.
    // And the body of a `satisfy`, which is not read, may assume more.
    hasRefusedAssumption:
      assumptions.filter((a) => a.encoded).length !== contract.assumptions.length || clauses.some((c) => c.row.encodable === UNREAD_BODY),
    vars,
    nonlinear: clauses.some((c) => c.encoded?.nonlinear === true),
    syntacticNonlinear: clauses.some((c) => c.encoded?.syntacticNonlinear === true),
  };
}

/* ─────────────────────────────────── γ ───────────────────────────────────── */

/** One γ edge, encoded, with the reading a report prints beside it. */
interface EncodedGamma {
  edge: GammaEdge;
  row: EncodedRow;
  /** Set where it is no equality of γ but a fact beside, walked with it ({@link asGamma}). */
  fact?: FactRow;
}

/**
 * A synthetic equality over two features, gated exactly as a `bind` axiom is.
 *
 * `identity` is passed for the same reason `bindAxiom` passes it: an equality
 * that STATES two features denote one quantity converts across an affine map
 * rather than being refused on one, where an author's `==` — which publishes a
 * verdict — does not. A γ edge is the first kind, always.
 */
function equalityRow(
  model: Model,
  el: ElementRecord,
  left: ElementId,
  right: ElementId,
  memo: DerivationMemo,
): { row: RelationRow; left: string; right: string } | undefined {
  // Read as a binding's ends are ({@link carriedEnd}): `flow from battery.v to radio.s` carries what the contracts of
  // `battery` and `radio` read, not two copies no contract names, which left the flow out without a word.
  const holder = bindingHolder(model, el)?.holder.id ?? el.ownerId;
  const [l, r] = [carriedEnd(model, left, holder)!, carriedEnd(model, right, holder)!];
  if (!model.has(l) || !model.has(r)) return undefined;
  const { reading, expression } = joinedEquality(model, el, [left, l], [right, r], memo);
  return {
    row: {
      id: el.id,
      baseId: el.id,
      qualifiedName: model.qualifiedName(el.id),
      expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable: reading.encodable,
      ends: [left, right],
    },
    left: model.qualifiedName(l),
    right: model.qualifiedName(r),
  };
}

/**
 * The γ edges one decomposition can reach, by shared symbols.
 *
 * The same closure `reachableAxioms` computes in {@link ./consistency}, and
 * sound for the same reason: an equality that shares no variable with a group's
 * contracts, directly or transitively, factorises — a satisfying assignment for
 * one can always be pasted onto a satisfying assignment for the other — so
 * carrying it changes neither satisfiability nor entailment. What it DOES change
 * is the census a reader is shown: "over 6 bind equalities" printed on a
 * decomposition that used one of them is a figure about the file rather than
 * about the answer, and this command's whole verdict turns on which equalities
 * were asserted.
 *
 * A name in `given` leads to nothing: it is one number, whatever else is joined to it.
 */
function reachableGamma(
  gamma: readonly EncodedGamma[],
  seeds: readonly string[],
  given: ReadonlySet<string> = new Set(),
): EncodedGamma[] {
  const reached = new Set<string>(seeds.filter((s) => !given.has(s)));
  const kept: EncodedGamma[] = [];
  const taken = new Set<EncodedGamma>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of gamma) {
      if (taken.has(g)) continue;
      const reads = g.row.encoded?.reads ?? [];
      if (!reads.some((r) => reached.has(r))) continue;
      taken.add(g);
      kept.push(g);
      for (const r of reads) if (!given.has(r)) reached.add(r);
      grew = true;
    }
  }
  return kept;
}

/**
 * Where the value stands that one end of the equality `el` names, read as `v` in `row`: in the nearest of what `el` is written in that
 * has it. `bind x = d.x;` in the body of `a : C` is of a's x, though x and what it is are said in C.
 */
function endPlace(model: Model, el: ElementRecord, row: RelationRow, v: ContractVariable): string | undefined {
  const ends = row.ends ?? [el.source?.[0], el.target?.[0]];
  const end = v.path === '__l' ? ends[0] : v.path === '__r' ? ends[1] : row.vars.length === 2 ? ends[row.vars.indexOf(v)] : undefined;
  if (end === undefined) return undefined;
  for (let at = el.ownerId === null ? undefined : model.get(el.ownerId); at !== undefined && !at.eClass.endsWith('Package'); at = at.ownerId == null ? undefined : model.get(at.ownerId)) {
    const path = pathBelow(model, end, at.id);
    if (path !== undefined) return [effectiveQualifiedName(model, at.id), ...refSegments(path).slice(0, -1)].join('::');
  }
  return undefined;
}

/**
 * A feature with a number of its own is one symbol in every part of its type ({@link DefiningEquations.symbolOf}): where
 * the number is asserted, that is what it is. This command asserts none, so two parts of `part def C { attribute y default
 * = 0.5; }` shared one y, and S's bound on c's was "refined" by what d promises. Here each part read has its own, by its place.
 *
 * `shared` names the symbols read of the type too, where several parts are: which part's that is, nothing says.
 */
function apartByPart(
  model: Model,
  contracts: readonly EncodedContract[],
  gamma: readonly StatedGamma[],
  /** The names the facts beside them read ({@link readWithFacts}), each its part's own; `all` to have every one so. */
  beside: readonly string[] | 'all' = [],
  /** The name a part has where the one it is read by is another name of it. */
  settled: (place: string) => string = (place) => place,
): { contracts: EncodedContract[]; gamma: EncodedGamma[]; shared: Map<string, string> } {
  const definitions = sharedDefinitions(model);
  const names = new Map<string, Set<string>>();
  const ofType = new Set<string>();
  /** The part each variable that has no instance is read in. */
  const partsRead = (row: RelationRow, part: ContractRef | null, place: string | undefined, move: (name: string) => string): Map<ContractVariable, string> => {
    const from = ORIGIN.get(row);
    const el = from !== undefined ? rowElement(model, from) : model.get(row.baseId);
    const out = new Map<ContractVariable, string>();
    const vars = row.vars.filter((v) => v.instance === undefined);
    if (el === undefined || vars.length === 0) return out;
    const read = definitions.readersOf(el, vars.map((v) => v.path));
    // A row read for an instance is read in it: S's c, where the walk begins at the subject `s` of the contract S is held to.
    const there = !ofInstance(from) ? undefined : definitions.instancesRead(el, vars.map((v) => v.path), from!.instance!.path);
    for (const v of vars) {
      const frame = read.get(v.path);
      const [head, ...below] = refSegments(v.path).slice(0, -1);
      const subject = frame !== undefined && head !== undefined && below.length === 0 && model.get(frame.reader)?.attrs.requirementRole === 'subject';
      if (frame === undefined) {
        const place = part === null ? endPlace(model, el, row, v) : undefined;
        if (place !== undefined) out.set(v, settled(move(place)));
        continue;
      }
      const reader = model.get(frame.reader);
      // The same end where an heir gives that feature a value of its own (`attribute :>> t = c.y;`): of the heir, so of each part that is one.
      if (part === null && !v.path.includes('.') && reader !== undefined && !isUsage(reader.eClass)) {
        out.set(v, settled(move(frame.instance)));
        continue;
      }
      if (!subject && (!isUsage(reader?.eClass ?? '') || isRequirementElement(reader!))) continue;
      // What a contract reads below its subject (`p.cell.charge`) is below the part it is read at, not below any of its type.
      out.set(v, settled(place === undefined || ofInstance(from) ? move(there?.get(v.path) ?? frame.instance) : [place, ...below].join('::')));
    }
    return out;
  };
  const note = (row: RelationRow, ...where: [ContractRef | null, string | undefined, (name: string) => string]): void => {
    const parts = partsRead(row, ...where);
    const [, at] = where;
    for (const v of row.vars) {
      // One a promise reads by the name it has at the part the promise is made of is that part's own already.
      const p = parts.get(v) ?? (at !== undefined && v.qualifiedName.startsWith(`${at}::`) ? v.qualifiedName.split('::').slice(0, -1).join('::') : undefined);
      if (p === undefined) ofType.add(v.qualifiedName);
      else names.set(v.qualifiedName, (names.get(v.qualifiedName) ?? new Set()).add(p));
    }
  };
  const same = (name: string): string => name;
  for (const c of contracts) for (const r of [...c.assumptions, ...c.guarantees]) note(r.row, c.part, c.at?.place, c.at?.move ?? same);
  for (const { g, rebase } of gamma) note(g.row.row, null, undefined, rebase);

  const shared = new Map<string, string>();
  const renamed = new Set<string>();
  // Of one part alone it is that part's under any name, unless the part's own is there beside it.
  const used = new Set([...contracts.flatMap((c) => [...c.assumptions, ...c.guarantees]), ...gamma.map(({ g }) => g.row)].flatMap((e) => e.row.vars.map((v) => v.qualifiedName)));
  if (beside !== 'all') for (const name of beside) used.add(name);
  for (const [symbol, read] of names) {
    if (beside !== 'all' && read.size < 2 && ![...read].some((p) => `${p}::${symbol.split('::').pop()!}` !== symbol && used.has(`${p}::${symbol.split('::').pop()!}`))) continue;
    if (ofType.has(symbol)) shared.set(symbol, `\`${symbol}\` is read in ${[...read].sort().map((r) => `\`${r}\``).join(' and ')}, and of the type both are of`);
    else renamed.add(symbol);
  }
  if (renamed.size === 0) return { contracts: [...contracts], gamma: gamma.map(({ g }) => g), shared };

  const again = (e: EncodedRow, ...where: [ContractRef | null, string | undefined, (name: string) => string]): EncodedRow => {
    const parts = partsRead(e.row, ...where);
    if (!e.row.vars.some((v) => parts.has(v) && renamed.has(v.qualifiedName))) return e;
    const vars = e.row.vars.map((v) => {
      const name = renamed.has(v.qualifiedName) ? parts.get(v) : undefined;
      const f = model.get(v.featureId);
      return name === undefined || f === undefined ? v : { ...v, qualifiedName: `${name}::${effectiveNameOf(model, f) ?? v.path.split('.').pop()!}` };
    });
    const row: RelationRow = { ...e.row, vars };
    const from = ORIGIN.get(e.row);
    if (from !== undefined) ORIGIN.set(row, from);
    return encodeRow(row);
  };
  return {
    contracts: contracts.map((c) => {
      if (c.interface !== undefined) return c;
      const rows = [...c.assumptions, ...c.guarantees];
      return withRows(c, rows, rows.map((r) => again(r, c.part, c.at?.place, c.at?.move ?? same)));
    }),
    gamma: gamma.map(({ g, rebase }) => {
      const row = again(g.row, null, undefined, rebase);
      return row === g.row ? g : { edge: edgeNamed(g.edge, row.row.vars), row };
    }),
    shared,
  };
}

/** `c`, whose clauses were `rows`, with the clauses `read`. */
function withRows(c: EncodedContract, rows: readonly EncodedRow[], read: EncodedRow[]): EncodedContract {
  if (read.every((r, i) => r === rows[i])) return c;
  return { ...encodeContract(c.contract, c.part, new Map([[c.part ? satisfiedBy(c.contract.id, c.part.id) : c.contract.id, read]])), ...(c.at === undefined ? {} : { at: c.at }) };
}

/** One decomposition as its rows are read: the system, its components and the γ they reach, each part's features its own. */
interface ReadGroup {
  system: EncodedContract;
  components: EncodedContract[];
  gamma: GroupGamma;
  /** What the model states beside, of the values read; `undefined` where it states nothing. */
  facts: FactReading | undefined;
  /** Why the group is not read over the parts it names ({@link apartByPart}), or not by all that is promised of them. */
  misread: string[];
  /** The numbers its parts state for themselves with `=`, which a counterexample may leave aside ({@link leftAside}). */
  chosen?: readonly Fact[];
}

/** What a counterexample leaves aside: `y == 3` of the part d, where it gives d another y. */
function leftAside(model: Model, read: ReadGroup, values: PointValues): string | undefined {
  const text = (f: Fact): string => `\`${f.row.expression.replace(/\s+/g, ' ')}\` of \`${f.place}\``;
  const worked = (read.facts?.design ?? []).filter((f) => !f.fact.soft && truthOf([f.row], values) === false).map((f) => text(f.fact));
  // Of one design a value has the name it has in the type.
  const written = (read.chosen ?? []).filter((f) => {
    const stated = Number(/^\S+ == (\S+)$/.exec(f.row.expression.replace(/\s+/g, ' '))?.[1] ?? NaN);
    const has = [f.of!, ...f.vars.map((v) => model.qualifiedName(v.featureId))].map((n) => values.get(n)).find((v) => v !== undefined);
    return !Number.isNaN(stated) && typeof has === 'number' && !withinTolerance(has, stated);
  }).map(text);
  const said = [...new Set([...worked, ...written])].sort();
  return said.length === 0 ? undefined : `it leaves ${said.join(' and ')} aside: a number a part states for itself is a choice of this design and no promise, and the question is asked of every part that keeps its promises`;
}

/**
 * One group is read in one part, the system's: S's t, S's c. What a type of it says is said of it too, so S0's `bind t = c.y` is
 * S's for `part def S :> S0`, and `satisfy Sub by S0::c` is a promise of S's c ({@link promisesIn}). Read each where it is
 * written, S's t met no promise, and a decomposition that holds was "not refined".
 */
function readGroup(model: Model, prepared: Prepared, d: Decomposition, without = false, alike: readonly (readonly string[])[] = []): ReadGroup {
  const missing = without ? missingOf(model, d) : undefined;
  const read = readWithin(model, prepared, d, d.components, { part: d.systemPart, at: d.at }, missing && ((name) => missing(name) === undefined), alike);
  return { ...read, misread: [...read.misread, ...d.open.map((s) => unplacedSentence(model, s))] };
}

/**
 * The system of `d` and `made`, as they read within `part`, named `at`; and of these what is said of parts that are `there` alone. What
 * is said of each of several parts is said of each with a name of its own ({@link saidOfEach}). `alike` are parts with the same values.
 */
function readWithin(model: Model, prepared: Prepared, d: Decomposition, made: readonly Component[], { part, at }: { part: ElementRecord; at: string }, there: (name: string) => boolean = () => true, alike: readonly (readonly string[])[] = []): ReadGroup {
  const isThere = (row: { vars: readonly ContractVariable[] }): boolean => row.vars.every((v) => there(v.qualifiedName));
  const rebase = inSystem(model, part, at);
  const own = [placed(model, prepared, d.system, d.promise, d.at, rebase), ...made.map((c) => placed(model, prepared, c.contract, c.promise, c.at, rebase))];
  const settled = own.map((c) => settledContract(model, prepared, c));
  // What each reads by where it stands, where the type gives it a number too: only so is it told whether its part is there.
  const byPlace = apartByPart(model, settled, [], 'all', (of) => prepared.facts.settledPart(of)).contracts;
  const contracts = settled.filter((c, i) => i === 0 || (there(c.at!.place) && clausesOf([byPlace[i]!]).every((r) => isThere(r.row))));
  // The equalities of it, and of what holds it or else is read: those may join its values too.
  const wired = (stated: Stated, of: readonly EncodedContract[] = contracts): StatedGamma[] =>
    [...gammaIn(model, prepared.gamma.encoded, part, at, rebase, of, stated.joining), ...gammaAround(model, prepared, stated, at)].map((s) => ({ ...s, g: settledGamma(model, prepared, s.g) }));
  const scope = scopeOf(model, prepared, d);
  // What the system is made of: a part elsewhere that something is compared with is the one the file has.
  const isPartOf = (place: string): boolean => place !== at && (place.startsWith(`${at}::`) || contracts.some((c, i) => i > 0 && c.at?.place === place));
  // What a fact names of one of several is read of it too.
  const plainly = readWithFacts(model, prepared, contracts, wired, false, undefined, isPartOf);
  const byFacts = plainly.facts.flatMap((f) => f.vars.map((v) => v.qualifiedName));
  const each = saidOfEach(model, scope, contracts, wired({ facts: [], joining: [], parts: [], roots: new Map(), variants: new Set() }), byFacts);
  const all = each === undefined ? plainly
    : readWithFacts(model, prepared, [...each.contracts, ...each.again.map((a) => a.contract)], (stated) => {
        const gamma = each.gamma(wired(stated, each.contracts));
        return [...gamma, ...alikeRows(model, scope, alike, [...clausesOf([...each.contracts, ...each.again.map((a) => a.contract)]), ...gamma.map(({ g }) => g.row)], stated.facts)];
      }, false, each.facts, isPartOf);
  const isSaidThere = (f: Fact): boolean => there(f.place) && isThere(f) && (f.about ?? []).every(there);
  const read = { ...all, contracts: each === undefined ? all.contracts : withAgain(all.contracts, contracts.length, each.again.map((a) => a.of)), gamma: all.gamma.filter((g) => isThere(g.row.row)), facts: all.facts.filter(isSaidThere), rest: { facts: all.rest.facts.filter(isSaidThere), gamma: all.rest.gamma.filter((g) => isThere(g.row.row)) } };
  const [system, ...components] = read.contracts as [EncodedContract, ...EncodedContract[]];
  const facts = sortFacts(model, prepared, read, {
    isSystem: (place) => place === at,
    isMade: isPartOf,
    promised: components,
    asked: [system, ...components],
  });
  return { system, components, gamma: gammaFor(read.gamma, read.contracts, facts?.sure ?? []), facts, misread: [...read.shared.values()], chosen: read.stated.filter((f) => f.kind === 'value' && !f.soft && f.said !== true && isPartOf(f.place) && f.refusal === undefined) };
}

/** What holds the parts a question is about, its name, and whether something is said of a value of a part of it, but by the promises `dropped`. */
interface Scope {
  root: ElementRecord;
  at: string;
  facts: FactIndex;
  told: (dropped?: ReadonlySet<number>) => (place: string, value: string) => boolean;
}
const scopeOf = (model: Model, prepared: Prepared, d: Decomposition): Scope => ({ root: d.promise.holder, at: holderName(model, d), facts: prepared.facts, told: (dropped) => toldIn(model, prepared, d, dropped) });

/** `v`, read in a part, under the name `name` of a part of the same kind. */
const inPlace = (v: ContractVariable, name: string): ContractVariable => ({ ...v, qualifiedName: name, instance: { path: name.slice(0, name.lastIndexOf('::')), reader: v.instance?.reader ?? v.featureId, enclosing: v.instance?.enclosing ?? [] } });
/** `e` with the names `to` gives; `undefined` where that changes none. */
function renamedRow(e: EncodedRow, to: (name: string) => string): EncodedRow | undefined {
  if (e.row.vars.every((v) => to(v.qualifiedName) === v.qualifiedName)) return undefined;
  const row: RelationRow = { ...e.row, vars: e.row.vars.map((v) => inPlace(v, to(v.qualifiedName))) };
  const from = ORIGIN.get(e.row);
  if (from !== undefined) ORIGIN.set(row, from);
  return encodeRow(row);
}

/**
 * What is said of each of several parts is said of one of them by its own name too: `cs.y >= 2.0` of c1, for `part c1 : C :> cs;` (KerML
 * 7.3.4.4), and of a variation of the variant it is (SysML 7.6.7). So where a name is read of c1, every clause, equality and assert that
 * reads cs is read again with c1 for it. What is promised OF the cs is a promise of c1 already ({@link promisesIn}), and may be
 * broken by c1 alone. `undefined` where nothing read is one of several.
 */
function saidOfEach(model: Model, { root, at }: Scope, given: readonly EncodedContract[], stated: readonly StatedGamma[], more: readonly string[] = []) {
  const names = (rows: readonly EncodedRow[]): string[] => rows.flatMap((r) => r.row.vars.map((v) => v.qualifiedName));
  const apart = apartByPart(model, given, stated, 'all');
  const read = [...new Set([...names([...clausesOf(apart.contracts), ...apart.gamma.map((g) => g.row)]), ...more])];
  const several = severalAmong(model, root, at, read);
  if (several.length === 0) return undefined;
  const ways = several.flatMap((of) => of.ones.filter((o) => read.some((n) => n.startsWith(`${o}::`))).map((one) => ({ of, one })));
  /** The readings of `x` with one for several, and of these again. */
  const again = <T>(x: T, rename: (x: T, to: (name: string) => string) => T | undefined, key: (x: T) => string, skip: (of: Several) => boolean = () => false): T[] => {
    const out = [x];
    const seen = new Set([key(x)]);
    for (const y of out) for (const { of, one } of ways) {
      const z = skip(of) || out.length > 50 ? undefined : rename(y, (n) => asOne(n, of, one));
      if (z !== undefined && !seen.has(key(z))) { seen.add(key(z)); out.push(z); }
    }
    return out.slice(1);
  };
  const keyOf = (rows: readonly EncodedRow[]): string => names(rows).join();
  const contracts = apart.contracts;
  return {
    contracts,
    again: contracts.flatMap((c, of) => {
      const place = c.at?.place ?? '';
      return again(c, (x, to) => {
        // What the system owes is asked, and not said: of it, what it assumes is.
        const rows = clausesOf([x]);
        const now = rows.map((r) => (of === 0 && !x.assumptions.includes(r) ? r : (renamedRow(r, to) ?? r)));
        return now.every((r, i) => r === rows[i]) ? undefined : withRows(x, rows, now);
      }, (x) => keyOf(clausesOf([x])), (s) => place === s.place || place.startsWith(`${s.place}::`)).map((contract) => ({ of, contract }));
    }),
    gamma: (rows: readonly StatedGamma[]): StatedGamma[] => {
      const own = apartByPart(model, contracts, rows, 'all').gamma;
      return [...rows, ...own.flatMap((g) => again(g, (x, to) => {
        const row = renamedRow(x.row, to);
        return row && { edge: edgeNamed(x.edge, row.row.vars), row };
      }, (x) => keyOf([x.row]))).map((g) => ({ g, rebase: (name: string) => name }))];
    },
    facts: (facts: readonly Fact[]): Fact[] => facts.flatMap((f) => [f, ...(f.kind !== 'assert' ? [] : again(f, (x, to) => ([...x.vars.map((v) => v.qualifiedName), ...(x.about ?? [])].every((n) => to(n) === n) ? undefined : { ...x, vars: x.vars.map((v) => inPlace(v, to(v.qualifiedName))), ...(x.about === undefined ? {} : { about: x.about.map(to) }) }), (x) => [...x.vars.map((v) => v.qualifiedName), ...(x.about ?? [])].join(), (s) => f.place === s.place || f.place.startsWith(`${s.place}::`)))]),
  };
}

/** The first `count` of `read`, each with those of the rest that say it again, of the one `of` names: they stand and fall together. */
function withAgain(read: readonly EncodedContract[], count: number, of: readonly number[]): EncodedContract[] {
  return read.slice(0, count).map((c, i) => {
    const more = read.slice(count).filter((_, j) => of[j] === i);
    if (more.length === 0) return c;
    const vars = [...new Map([c, ...more].flatMap((x) => x.vars).map((v) => [v.qualifiedName, v])).values()];
    const shape = { vars, nonlinear: [c, ...more].some((x) => x.nonlinear), syntacticNonlinear: [c, ...more].some((x) => x.syntacticNonlinear) };
    if (i > 0) return { ...c, ...shape, also: more, nf: conjunction([c, ...more].flatMap((x) => x.nf ?? [])) };
    const antecedent = conjunction([c, ...more].flatMap((x) => x.antecedent ?? []));
    const owed = conjunction(c.guarantees.flatMap(termsOf));
    return { ...c, ...shape, assumptions: [c, ...more].flatMap((x) => x.assumptions), antecedent, nf: owed === null || antecedent === null ? c.nf : `(or ${notTerm(antecedent)} ${owed})` };
  });
}

/** That the parts of each set of `alike` have the same values, of those that `rows` or `facts` read. */
function alikeRows(model: Model, { root, at }: Scope, alike: readonly (readonly string[])[], rows: readonly EncodedRow[], facts: readonly Fact[]): StatedGamma[] {
  const known = new Map([...facts.flatMap((f) => f.vars.map((v) => [v.qualifiedName, { v, sort: rowOf(f.row).sortPerVar[v.path] }] as const)), ...rows.flatMap((r) => r.row.vars.map((v) => [v.qualifiedName, { v, sort: r.row.sortPerVar[v.path] }] as const))]);
  return alike.flatMap((places) => {
    const of = (name: string): string | undefined => [...places].sort((a, b) => b.length - a.length).find((p) => name.startsWith(`${p}::`));
    const values = new Set([...known.keys()].flatMap((n) => { const p = of(n); return p === undefined ? [] : [n.slice(p.length + 2)]; }));
    return [...values].flatMap((value) => {
      const like = places.flatMap((p) => known.get(`${p}::${value}`) ?? [])[0];
      if (like === undefined) return [];
      const [first, ...rest] = places.flatMap((p) => {
        const name = `${p}::${value}`;
        const v = known.get(name)?.v;
        const feature = v === undefined ? featureAt(model, root, name.slice(at.length + 2).split('::')) : undefined;
        return v !== undefined ? [v] : feature === undefined ? [] : [{ ...inPlace(like.v, name), featureId: feature.id }];
      });
      return rest.map((other): StatedGamma => {
        const vars = [{ ...inPlace(first!, first!.qualifiedName), path: 'a' }, { ...inPlace(other, other.qualifiedName), path: 'b' }];
        const same = first!.unit === other.unit && first!.siFactor === other.siFactor && first!.siOffset === other.siOffset;
        const label = `${first!.qualifiedName} == ${other.qualifiedName}`;
        const row = encodeRow({
          id: root.id, baseId: root.id, qualifiedName: label, expression: label, vars, scaled: false,
          node: { kind: 'binary', op: '==', left: { kind: 'ref', path: ['a'] }, right: { kind: 'ref', path: ['b'] } },
          sortPerVar: like.sort === undefined ? {} : { a: like.sort, b: like.sort },
          encodable: same ? true : { reason: 'unread-definition', detail: 'the two are in different units' },
        });
        return { g: { edge: { kind: 'bind', id: root.id, qualifiedName: label, expression: label, left: first!.qualifiedName, right: other.qualifiedName }, row }, rebase: (name) => name };
      });
    });
  });
}

/** The part of what holds the system of `d` a name hangs on and that may be missing there ({@link partsMissing}); the variant `chosen` is there. */
const missingOf = (model: Model, d: Decomposition, chosen: readonly string[] = []): ((name: string) => Missing | undefined) =>
  partsMissing(model, d.promise.holder, holderName(model, d), [d.at, ...chosen]);

const holderName = (model: Model, d: Decomposition): string => effectiveQualifiedName(model, d.promise.holder.id);

/**
 * What has to hold together for the whole to be built that `d` is a part of, with the parts it cannot do without; `undefined` where its
 * own group asks as much, and nothing it asks hangs on another part.
 */
function readWhole(model: Model, prepared: Prepared, d: Decomposition, always: boolean, chosen: readonly string[] = [], alike: readonly (readonly string[])[] = []): (ReadGroup & { name: string }) | undefined {
  const [holder, name] = [d.promise.holder, holderName(model, d)];
  const missing = missingOf(model, d, chosen);
  const made = d.whole.filter((c) => missing(c.at) === undefined);
  if (!always && made.every((c) => d.components.some((o) => o.contract === c.contract && o.at === c.at))) return undefined;
  return { ...readWithin(model, prepared, d, made, { part: holder, at: name }, (n) => missing(n) === undefined, alike), name };
}

/** `d` without what is promised of a part as one of several alone ({@link promisesIn}) where nothing else speaks of that part. */
function withoutIdle(model: Model, prepared: Prepared, d: Decomposition): Decomposition {
  if (!d.components.some((c) => c.byThat)) return d;
  const { system, components, gamma, facts } = readGroup(model, prepared, d);
  const namesOf = (rows: readonly EncodedRow[]): string[] => rows.flatMap((r) => r.row.vars.map((v) => v.qualifiedName));
  const spoken = namesOf([...clausesOf([system, ...components.filter((_, i) => d.components[i]!.byThat !== true)]), ...gamma.rows.map((g) => g.row)]);
  const stated = facts === undefined ? [] : [facts.sure, facts.known, facts.firm, facts.fixed, facts.unread].flat().map((f) => f.fact.vars.map((v) => v.qualifiedName));
  const isIdle = ({ at }: Component): boolean => {
    const own = (name: string): boolean => name.startsWith(`${at}::`);
    return !spoken.some(own) && !stated.some((names) => names.some(own) && !names.every(own));
  };
  return { ...d, components: d.components.filter((c) => !c.byThat || !isIdle(c)) };
}

/** What is asked of a group: does what is promised, but by the components `dropped`, give what the system owes, or what a component assumes? */
interface Goal {
  goal: 'owed' | number;
  dropped?: ReadonlySet<number>;
  /** Whether an equality is kept. */
  joined?: (g: EncodedGamma) => boolean;
  failed?: (place: string) => boolean;
}

/** {@link Goal} of `read`, which may join more than the group whose `run` it is. */
async function askGroup(model: Model, run: RunWith, { system, components, gamma, facts }: ReadGroup, { goal, dropped = new Set(), joined = () => true, failed }: Goal): Promise<Asked> {
  const kept = components.filter((c, i) => i !== goal && !dropped.has(i) && !c.hasRefusedAssumption && c.nf !== null);
  const wired = gamma.rows.filter((g) => joined(g));
  const more = [...clausesOf([system, ...components]), ...wired.map((g) => g.row)];
  const vars: EncodedRow[] = [system, ...components].map((c) => ({ row: more[0]!.row, vars: c.vars }));
  return askWith(model, (assertions, clauses, beside) => run(assertions, clauses, [...more, ...vars, ...beside]), failed === undefined ? facts : whereFailed(facts, gamma.rows, failed, joined), {
    assumed: goal === 'owed' || system.antecedent === null ? [] : [{ name: 'the system assumption', contract: system }],
    premises: kept.map((c) => heldAmong(c, components)),
    gamma: wired,
    denied: { name: 'the goal', ...(goal === 'owed' ? { contract: system, half: 'nf' } : { contract: components[goal]!, half: 'assumptions' }) },
  });
}

/**
 * Why it is not told that there is such a system as a counterexample needs: what is said of it and is no fact of it here ({@link unreadOf},
 * {@link FactIndex.isSaidOf}). One that is a fact and is not read holds a counterexample back where it says something of what that rests on
 * ({@link askWith}), and never where it is only nearby.
 */
const UNTOLD = new WeakMap<FactIndex, Map<string, string>>();
function untold(model: Model, facts: FactIndex, at: string): string | undefined {
  let of = UNTOLD.get(facts);
  if (of === undefined) UNTOLD.set(facts, (of = new Map()));
  let said = of.get(at);
  if (said === undefined) {
    const id = placeNamed(model, at)?.feature.id ?? model.resolveQualifiedName(at)?.id;
    const unsaid = id === undefined ? null : unsaidOf(model, facts.worklist, [id]);
    // What it says of a value that no row and no equality reads is nothing a counterexample rests on: a name, a note.
    const nearby = new Set(unsaid?.filter((u) => !facts.isRead(u.of)).map((u) => u.statement.id));
    const isFar = (x: ElementId): boolean => nearby.has(x) || facts.isSaidOf(at, x);
    const open = unsaid?.filter((u) => !isFar(u.statement.id));
    // Asked first of the rows there are: {@link unreadOf} reads the whole model again for each system. Who finds nothing there finds nothing here.
    const { unread, why } = open?.length === 0 ? { unread: [], why: undefined } : unreadOf(model, { name: at }, { freeAll: true });
    const named = unread.filter((r) => !isFar(r.id));
    const [first] = open ?? [];
    said = named.length > 0 ? unreadSentence(at, named) : (why ?? (first === undefined ? '' : `whether there can be such a \`${at}\` is not known: ${first.why}`));
    of.set(at, said);
  }
  return said === '' ? undefined : `a counterexample was found, and ${said}`;
}
/** {@link untold} of the first of `systems` it is so of. */
const untoldAmong = (model: Model, facts: FactIndex, systems: Iterable<string>): string | undefined => {
  for (const at of systems) { const why = untold(model, facts, at); if (why !== undefined) return why; }
  return undefined;
};

/**
 * A counterexample is one of a system that can be ({@link doubted}): where the values it gives may have to be those of another part, it is
 * asked for with these alike, and stands where there is one. `asked` is what `question` came to of `read`.
 */
async function standing(model: Model, run: RunWith, { root, at, facts: index, told }: Scope, reread: (alike: readonly (readonly string[])[]) => ReadGroup, read: ReadGroup, asked: Asked, question: Goal, already: readonly (readonly string[])[] = []): Promise<Asked> {
  if (asked.outcome.status !== 'sat' || asked.open !== undefined) return asked;
  const { system, components, gamma, facts } = read;
  const goal = question.goal === 'owed' ? clausesOf([system]) : components[question.goal]!.assumptions;
  const joined = [...components.map((c) => clausesOf([c])), ...gamma.rows.map((g) => [g.row]), ...(facts === undefined ? [] : [...facts.sure, ...facts.known].map((f) => [f.row]))].map((rows) => readNames(rows).map((n) => n.name));
  const names = new Set(readNames(goal).map((n) => n.name));
  for (let size = -1; size !== names.size; ) {
    size = names.size;
    for (const of of joined) if (of.some((n) => names.has(n))) for (const n of of) names.add(n);
  }
  const several = severalAmong(model, root, at, names);
  if (several.length === 0) return asked;
  const no = (why: string): Asked => ({ ...asked, open: `a counterexample was found, and ${why}` });
  for (const r of goal) {
    const two = twoVariants(several, r.row.vars.map((v) => v.qualifiedName));
    if (two !== undefined) return no(`\`${r.row.expression}\` reads two variants of \`${two.place}\`, and no system has both`);
  }
  // Where a condition reads a variant, the variation is that one.
  const chosen = variantsRead(several, readNames(goal).map((n) => n.name));
  const isOther = (set: readonly string[]): boolean => chosen.some(({ place, one }) => set.includes(place) && !set.includes(one) && several.some((s) => s.variants && s.place === place && s.ones.some((o) => set.includes(o))));
  const other = chosen.find(() => already.some(isOther));
  if (other !== undefined) return no(`\`${other.place}\` is another of its variants there than \`${other.one}\`, which is read of it`);
  const doubts = [
    ...doubted(model, root, at, several, names, told(question.dropped)).filter((x) => !chosen.some((c) => x.alike[0]!.includes(c.place) && x.alike[0]!.includes(c.one))),
    ...chosen.filter((c) => several.some((s) => s.place === c.place && [...names].some((n) => isOf(n, s)))).map((c) => ({ why: `it gives a value to \`${c.place}\` that its variant \`${c.one}\`, which is read of it, has not`, alike: [[c.place, c.one]] })),
  ].filter((x) => !x.alike.some((set) => already.some((a) => set.every((p) => a.includes(p)))));
  if (doubts.length === 0) return asked;
  // All of them at once, and where that cannot be, one after another of the ones a value may be of.
  const ways = [doubts.map((x) => x.alike[0]!), ...(doubts.length > 1 ? [] : doubts[0]!.alike.slice(1).map((set) => [set]))];
  for (const way of ways) {
    const with_ = reread([...already, ...way]);
    if (with_.gamma.rows.some((g) => g.row.encoded === undefined) || with_.misread.length > 0) continue;
    // Alike in nothing that is read, it is the same question again.
    if (way.some((set) => !with_.gamma.rows.some((g) => g.row.row.vars.every((v) => set.some((p) => v.qualifiedName.startsWith(`${p}::`)))))) continue;
    // Alike with one of them, its values may have to be those of another in turn.
    const again = await standing(model, run, { root, at, facts: index, told }, reread, with_, await askGroup(model, run, with_, question), question, [...already, ...way]);
    if (again.outcome.status === 'sat' && again.open === undefined) return again;
  }
  return no(doubts[0]!.why);
}
/**
 * Is something said of the value `value` of the part `place`: promised, joined, asserted or computed? The promises `dropped`, by their
 * number in `d`, count for nothing; what else is promised of the same part does.
 */
function toldIn(model: Model, prepared: Prepared, d: Decomposition, dropped: ReadonlySet<number> = new Set()): (place: string, value: string) => boolean {
  const [holder, at] = [d.promise.holder, holderName(model, d)];
  const promised = promisesIn(model).of(holder).held.filter((h) => !h.byThat).map((h) => placeName(model, holder, h.place));
  const within = (name: string, place: string): boolean => name === place || name.startsWith(`${place}::`);
  let wired: Set<string> | undefined;
  let clauses: Set<string> | undefined;
  return (place, value) => {
    if (promised.some((p) => within(p, place))) return true;
    // What it keeps as one of several counts where the question has it apart.
    if (d.components.some((c, i) => c.byThat && !dropped.has(i) && within(c.at, place))) return true;
    // What is promised of the part around it may speak of it.
    // Each value by where it stands, where the type gives it a number too.
    const rebase = inSystem(model, holder, at);
    const settled = (of: string): string => prepared.facts.settledPart(of);
    clauses ??= new Set(readNames(clausesOf(apartByPart(model, d.components.filter((c, i) => !c.byThat && !dropped.has(i)).map((c) => placed(model, prepared, c.contract, c.promise, c.at, rebase)), [], 'all', settled).contracts)).map((n) => n.name));
    if (clauses.has(`${place}::${value}`)) return true;
    wired ??= new Set(apartByPart(model, [], gammaWhere(model, saidOfOwn(model, prepared.gamma.encoded, kindsOf(model, holder)), rebase).map((g) => ({ g, rebase })), 'all', settled).gamma.flatMap((g) => g.row.row.vars.map((v) => v.qualifiedName)));
    if (wired.has(`${place}::${value}`)) return true;
    const name = `${place}::${value}`;
    const part = featureAt(model, holder, name.slice(at.length + 2).split('::'));
    return part !== undefined && prepared.facts.stated([{ name, featureId: part.id }]).facts.some((f) =>
      (f.kind === 'value' ? f.of === name && !prepared.facts.isPlain(f) : f.vars.some((v) => v.qualifiedName === name) || (f.refusal !== undefined && (f.about ?? [name]).includes(name))));
  };
}

/** The equalities of the systems `stated` is of, but of the one at `except`, and of the parts of each. */
function gammaAround(model: Model, prepared: Prepared, stated: Stated, except?: string): StatedGamma[] {
  return [...stated.roots].flatMap(([name, root]) => (name === except ? [] : gammaIn(model, prepared.gamma.encoded, root, name, inSystem(model, root, name), [], stated.joining)));
}

/* ─────────────── what the model states beside promises and wiring ─────────────── */

/*
 * ONE RULE says what a fact may do ({@link sortFacts}, {@link askWith}):
 *
 *  - SURE, and a premise like γ: how the model computes a value (`attribute t : Real = c.y + d.y;`, at the system or at a part of
 *    it), what the system itself asserts, and the plain values those read beside them (`= k * t` with `k = 2.0`; `= c.y + r.v` too, with `= 1.0` for the v of an r nobody promises anything of). So is each value a
 *    requirement or a package gives (`attribute lim : Real = 2.0;`, a `default` that stands there too): it is part of what is
 *    required, and no part can have another.
 *  - KNOWN, and never a premise: what a part asserts, a `default` of the system, a number of it that no formula reads, a value of a part
 *    that is worked out from others and what that reads, and what is asserted elsewhere. A part's own assert is no promise of it: taken
 *    for one, it would make the promise the model lacks look unneeded. So where it alone excludes every counterexample, nothing is said,
 *    and it is named.
 *  - A DESIGN POINT, and not read at all: a number a part states for a feature of its own, by `=` or by `default`, written out or
 *    worked out from numbers with `=` of that part alone (`y = k * 1.0` with `k = 3.0`), unless it is a parameter: one that a formula beside it reads, or a
 *    formula of what the part is in where nobody promises anything of the part ({@link isReplaced}), and no promise, wiring or what is
 *    owed speaks of. The question is about every part that keeps its promises, and not about the one the file holds:
 *    one that promises `y <= 3` may have 3, whatever stands there today. So it neither proves nor stands against a counterexample.
 *  - What is UNREAD may exclude a counterexample as well, and is named: where it is about a value in question ({@link askWith}), or about
 *    one that something else of the same system speaks of, so that there may be no such system. One that is only nearby holds nothing
 *    back. A proof stands beside an assertion that calls a function, and names it; beside another it waits, as what it says is not known.
 *
 * It counts wherever it stands in the system, in a part beside those asked about or in an interface between them, where it is about a
 * value in question, or about one that such a statement is about, and so on ({@link meeting}).
 *
 * So a counterexample is one only where it stands beside all the model states, and whatever the values are that nothing here tells:
 * those of what is unread ({@link apartFrom}), and that of a division where it divides by 0. There the fact it is in says nothing,
 * and is no promise that the divisor is another.
 *
 * And nothing is claimed of a system that cannot be ({@link askTogether}): where what is asserted, of the parts too, and how values are
 * computed, by a `default` too, and the numbers the system has with `=`, cannot hold together with the promises; or where all the file fixes, the plain values of the parts
 * included, contradicts itself before any promise: of the values in question or of any other of it. A plain `default` that cannot
 * stand is another matter: it is there to be given anew, so it is left out.
 */

/** One fact, encoded, and the name a script asserts it under. */
interface FactRow {
  fact: Fact;
  row: EncodedRow;
  label: string;
  /** A value that is computed from no other. */
  plain: boolean;
  /** Of the system asked about itself, and not of a part of it. */
  ofSystem: boolean;
  /** The values it gives, by the names of the question. */
  gives: readonly string[];
  /** Those it reads beside, of one that is not read what it is about; absent where that is not told. */
  reads: readonly string[] | undefined;
}

/** The facts of one question, by what they may be used for. */
interface FactReading {
  sure: FactRow[];
  known: FactRow[];
  /** Those of {@link known} that are asserted, or how a value is computed. */
  firm: FactRow[];
  /** All that no heir may change, plain values of parts included; none where {@link sure} and {@link firm} say as much. */
  fixed: FactRow[];
  /** What a part states of its own features, of this design alone: read only where the file contradicts itself. */
  design: FactRow[];
  /** Those that are not read. */
  unread: FactRow[];
  /** The equalities {@link known} leads to, beside the group's own. */
  gamma: EncodedGamma[];
  /** What is stated of the system and about no value in question: it only has to hold together. */
  rest: { facts: FactRow[]; gamma: EncodedGamma[] };
  /** Those of the rest that are not read, and are about what something else there speaks of too: whether both can be is not told. */
  aloof: FactRow[];
}

/** A fact as the walk over the equalities takes it. */
const asGamma = (f: FactRow): EncodedGamma => ({
  edge: { kind: 'bind', id: f.fact.row.element.id, qualifiedName: f.label, expression: f.fact.row.expression, left: '', right: '' },
  row: f.row,
  fact: f,
});

/** A fact as it is held: where it divides by 0 it says nothing. */
const factAssertions = (facts: readonly FactRow[]): ScriptAssertion[] => facts.flatMap((f): ScriptAssertion[] => {
  if (f.row.encoded === undefined) return [];
  const { term, sideConditions } = f.row.encoded;
  return [{ kind: 'axiom', name: f.label, term: sideConditions.length === 0 ? term : `(=> ${conjunction(sideConditions.map((s) => s.term))!} ${term})` }];
});
const edgeAssertions = (gamma: readonly EncodedGamma[]): ScriptAssertion[] => gamma.flatMap((g) => termsOf(g.row).map((term) => ({ kind: 'axiom' as const, name: g.edge.qualifiedName, term })));

const divides = (f: FactRow): boolean => (f.row.encoded?.sideConditions.length ?? 0) > 0;
/** That no fact divides by 0. */
const divisorsHeld = (facts: readonly FactRow[]): ScriptAssertion[] => facts.flatMap((f) => (f.row.encoded?.sideConditions ?? []).map((s) => ({ kind: 'axiom' as const, name: f.label, term: s.term })));

/** Each value a row reads under the name it has in the part that holds it, where that part redefines it under another. */
function settledRow(model: Model, prepared: Prepared, e: EncodedRow): EncodedRow {
  const vars = e.row.vars.map((v) => named(model, v, prepared.facts.settled({ name: v.qualifiedName, featureId: v.featureId })));
  if (vars.every((v, i) => v === e.row.vars[i])) return e;
  const row: RelationRow = { ...e.row, vars };
  const from = ORIGIN.get(e.row);
  if (from !== undefined) ORIGIN.set(row, from);
  return encodeRow(row);
}
function settledContract(model: Model, prepared: Prepared, c: EncodedContract): EncodedContract {
  const rows = [...c.assumptions, ...c.guarantees];
  return withRows(c, rows, rows.map((r) => settledRow(model, prepared, r)));
}
function settledGamma(model: Model, prepared: Prepared, g: EncodedGamma): EncodedGamma {
  const row = settledRow(model, prepared, g.row);
  return row === g.row ? g : { edge: edgeNamed(g.edge, row.row.vars), row };
}

const readNames = (rows: readonly EncodedRow[]): ReadName[] => rows.flatMap((r) => r.row.vars.map((v) => ({ name: v.qualifiedName, featureId: v.featureId })));
const clausesOf = (contracts: readonly EncodedContract[]): EncodedRow[] => contracts.flatMap((c) => [...c.assumptions, ...c.guarantees]);

/** Contracts and equalities, each part's features its own ({@link apartByPart}), and every fact about what they read. */
interface WithFacts {
  contracts: EncodedContract[];
  gamma: EncodedGamma[];
  shared: Map<string, string>;
  facts: Fact[];
  /** What is stated of the same systems and about other values. */
  rest: { facts: Fact[]; gamma: EncodedGamma[] };
  /** All that is stated of those systems, what no question reads too. */
  stated: readonly Fact[];
}

const edgeKey = (g: EncodedGamma): string => [g.edge.kind, g.row.row.baseId, ...g.row.row.vars.map((v) => v.qualifiedName)].join('\n');
const namesOf = (g: EncodedGamma): string[] => g.row.row.vars.map((v) => v.qualifiedName);

/** An equality of two things with all they have, which is not read: what it says of each of those; nothing where they are one. */
function joinedWhole(model: Model, prepared: Prepared, g: EncodedGamma): Fact[] | undefined {
  if (!g.row.row.vars.some((v) => { const f = model.get(v.featureId); return f !== undefined && prepared.facts.isWhole(f); })) return undefined;
  if (new Set(namesOf(g)).size === 1) return [];
  return [prepared.facts.unlisted(model.get(g.edge.id) ?? model.require(g.edge.id.split('@')[0]!), { name: '', chain: [] }, g.edge.expression, `a ${g.edge.kind === 'flow' ? 'flow' : 'binding'} of two things with all they have, and what that says of each is not read`, namesOf(g), { joins: true })];
}

/** The values some facts read. */

/** What a fact is about, for {@link meeting}. */
const saysOf = (f: Fact): Says =>
  f.refusal === undefined
    ? { about: [...f.vars.map((v) => v.qualifiedName), ...(f.of === undefined ? [] : [f.of])], whole: false, free: f.of === undefined ? [] : [f.of] }
    : { about: f.about, whole: true, free: f.joins === true ? (f.about ?? []) : f.of === undefined ? [] : [f.of] };

/** The value `name` of `g`, where that is one of any part of a type: of the one part of that type there is in the system; else as it is. */
function ofTheOne(model: Model, stated: Stated, places: ReadonlyMap<string, ReadonlySet<string>>, g: EncodedGamma, name: string): string {
  const v = g.row.row.vars.find((x) => x.qualifiedName === name)!;
  const f = model.get(v.featureId);
  const owner = f?.ownerId == null ? undefined : model.get(f.ownerId);
  if (f === undefined || owner === undefined || isUsage(owner.eClass) || v.instance !== undefined || name !== `${effectiveQualifiedName(model, owner.id)}::${effectiveNameOf(model, f) ?? ''}` || stated.roots.has(effectiveQualifiedName(model, owner.id))) return name;
  const of = new Set([...(places.get(name) ?? []), ...stated.parts.filter((p) => generalizationsOf(model, p.part.id).some((k) => k.id === owner.id)).map((p) => `${p.name}::${effectiveNameOf(model, f)}`)]);
  return of.size === 1 ? [...of][0]! : name;
}

/**
 * Is all that is stated beside promises and wiring a number of a part, and one for what the wiring makes one quantity? Then none of it is
 * read ({@link sortFacts}), and what is asked keeps the names it has in the text.
 */
function isOneDesign(prepared: Prepared, facts: readonly Fact[], gamma: readonly EncodedGamma[], isMade: (place: string) => boolean): boolean {
  if (!facts.every((f) => f.of !== undefined && f.said !== true && f.refusal === undefined && f.place !== '' && isMade(f.place) && prepared.facts.isPlain(f) && encodeRow({ ...rowOf(f.row), vars: f.vars }).encoded !== undefined)) return false;
  const groups = new Map<string, Set<string>>();
  for (const f of facts) groups.set(f.of!, new Set([...(groups.get(f.of!) ?? []), f.row.expression.slice(f.row.expression.indexOf('==') + 2).trim()]));
  for (const g of gamma) {
    const names = readsOf(g.row);
    const values = new Set(names.flatMap((n) => [...(groups.get(n) ?? [])]));
    for (const [n, of] of [...groups]) if (names.some((x) => groups.get(x) === of)) groups.set(n, values);
    for (const n of names) groups.set(n, values);
  }
  return [...groups.values()].every((of) => of.size < 2);
}

/**
 * `gammaFrom` gives the equalities of the systems some statements are of, and of the parts of them. What is stated leads on to
 * equalities, and those to other systems, till no more is found.
 */
function readWithFacts(model: Model, prepared: Prepared, contracts: readonly EncodedContract[], gammaFrom: (stated: Stated) => StatedGamma[], keepAll = false, again: (facts: readonly Fact[]) => Fact[] = (f) => [...f], isMade: (place: string) => boolean = () => false): WithFacts {
  const settled = (place: string): string => prepared.facts.settledPart(place);
  const asked = readNames(clausesOf(apartByPart(model, contracts, [], 'all', settled).contracts));
  // What a contract says of a value by its type, and the part it says it of.
  const places = new Map<string, Set<string>>();
  for (const [i, c] of apartByPart(model, contracts, [], 'all', settled).contracts.entries()) {
    const plainly = clausesOf([contracts[i]!]);
    for (const [j, r] of clausesOf([c]).entries()) for (const [k, v] of r.row.vars.entries()) if (plainly[j]!.row.vars[k]!.instance === undefined) places.set(plainly[j]!.row.vars[k]!.qualifiedName, (places.get(plainly[j]!.row.vars[k]!.qualifiedName) ?? new Set()).add(v.qualifiedName));
  }
  let names = asked;
  for (;;) {
    const plainly = prepared.facts.stated(names);
    const stated: Stated = { ...plainly, facts: again(plainly.facts) };
    const written = gammaFrom(stated).map((s) => ({ ...s, g: settledGamma(model, prepared, s.g) }));
    const apart = apartByPart(model, contracts, written, 'all', settled).gamma;
    // `bind Bus::voltage = Supply::voltage;`: of any bus, and so of the one there is.
    const every = written.map((s, i) => {
      const row = renamedRow(apart[i]!.row, (n) => ofTheOne(model, stated, places, apart[i]!, n));
      if (row === undefined) return s;
      const g = { edge: edgeNamed(apart[i]!.edge, row.row.vars), row };
      apart[i] = g;
      return { g, rebase: (name: string) => name };
    });
    const first = new Map<string, number>();
    for (const [i, g] of apart.entries()) if (!first.has(edgeKey(g))) first.set(edgeKey(g), i);
    const systemsOfNames = (g: EncodedGamma): string[] => readNames([g.row]).flatMap((n) => { const at = prepared.facts.systemOf(n.name); return at === undefined || at === n.name ? [] : [at]; });
    // Of the systems asked about, and what those lead to: a model may hold others.
    const found = [...first.values()].map((i) => ({ own: apart[i]!, as: every[i]! }));
    const near = found.filter((g) => systemsOfNames(g.own).some((at) => stated.roots.has(at)));
    // Two systems joined to one number of a package have nothing of each other: that they are joined to it says no more than the number.
    const given = new Set<string>();
    for (let size = -1; size !== given.size; ) {
      size = given.size;
      for (const f of stated.facts) if (f.kind === 'value' && f.place === '' && f.of !== undefined && f.refusal === undefined && f.vars.every((v) => v.qualifiedName === f.of || given.has(v.qualifiedName))) given.add(f.of);
    }
    const led = new Set(reachableGamma(found.map((g) => g.own), [...asked, ...readNames(near.map((g) => g.own.row)), ...stated.facts.flatMap((f) => f.vars.map((v) => ({ name: v.qualifiedName })))].map((n) => n.name), given));
    const gamma = found.filter((g) => led.has(g.own) || near.includes(g) || keepAll);
    // Names not asked for yet: with each round there are more of them, and the file has so many.
    const askedFor = new Set(names.map((n) => n.name));
    const elsewhere = readNames([...led].map((g) => g.row)).filter((n) => {
      if (askedFor.has(n.name)) return false;
      const at = prepared.facts.systemOf(n.name);
      // A feature of a package is its own root: what the package gives it is asked for too.
      return (at !== undefined && !stated.roots.has(at)) || prepared.facts.variantsOn(n.name).some((v) => !stated.variants.has(v));
    });
    if (elsewhere.length > 0) {
      // Those of a package first: what a number leads to is not asked for.
      const ofPackages = elsewhere.filter((n) => prepared.facts.systemOf(n.name) === n.name);
      names = [...names, ...(ofPackages.length > 0 ? ofPackages : elsewhere)];
      continue;
    }
    const joined = gamma.map((g) => joinedWhole(model, prepared, g.own));
    const facts = [...stated.facts, ...joined.flatMap((f) => f ?? [])];
    const edges = gamma.filter((_, i) => joined[i] === undefined);
    const { met, beside } = meeting(asked.map((n) => n.name), [...facts.map(saysOf), ...edges.map(({ own }): Says => ({ about: namesOf(own), whole: false, free: namesOf(own) }))]);
    const here = facts.filter((_, i) => met.has(i));
    const rest = { facts: facts.filter((_, i) => beside.has(i)), gamma: edges.filter((_, i) => beside.has(facts.length + i)).map((g) => g.own) };
    // Of one design nothing is read, and what is asked keeps the names it has in the text.
    const used = isOneDesign(prepared, here, gamma.map((g) => g.own), isMade) ? [] : here;
    const read = [...new Set(used.flatMap((f) => f.vars.map((v) => v.qualifiedName)))];
    // By its own name in each part, or by the one it has for all of a type.
    const reached = new Set([
      ...reachableGamma(gamma.map((g) => g.own), [...asked.map((n) => n.name), ...read]).map((g) => gamma.findIndex((x) => x.own === g)),
      ...reachableGamma(gamma.map((g) => g.as.g), [...contracts.flatMap((c) => c.vars.map((v) => v.qualifiedName)), ...read]).map((g) => gamma.findIndex((x) => x.as.g === g)),
    ]);
    const kept = gamma.filter((_, i) => keepAll || reached.has(i)).map((g) => g.as);
    return {
      ...apartByPart(model, contracts, kept, read, settled),
      facts: used,
      rest,
      stated: facts,
    };
  }
}

/** May another that keeps a promise stand in the place of the part `place`? Of one nobody promises anything of a formula reads the numbers it has. */
const isReplaced = (promised: readonly EncodedContract[], place: string): boolean =>
  promised.some((c) => c.at !== undefined && (place === c.at.place || place.startsWith(`${c.at.place}::`) || c.at.place.startsWith(`${place}::`)));

/** What each fact may be used for, by the rule above; `undefined` where there is none. */
function sortFacts(model: Model, prepared: Prepared, read: WithFacts, of: { isSystem: (place: string) => boolean; isMade: (place: string) => boolean; promised: readonly EncodedContract[]; asked: readonly EncodedContract[] }): FactReading | undefined {
  const inRequirements = of.asked.flatMap((c) => prepared.facts.inRequirement(c.contract.id));
  if (read.facts.length === 0 && inRequirements.length === 0 && read.rest.facts.length === 0) return undefined;
  const spoken = new Set(readNames([...clausesOf(of.promised), ...read.gamma.map((g) => g.row)]).map((n) => n.name));
  // Plain: a value that reads no other, or none but plain ones of its own part.
  const plain = new Set<string>();
  const isPlain = (f: Fact): boolean => f.kind === 'value' && f.refusal === undefined && (prepared.facts.isPlain(f) || f.vars.every((v) => v.qualifiedName === f.of || (plain.has(v.qualifiedName) && v.qualifiedName === `${f.place}::${v.qualifiedName.split('::').pop()!}`)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of read.facts) if (f.of !== undefined && !plain.has(f.of) && !spoken.has(f.of) && isPlain(f)) grew = plain.add(f.of) !== undefined;
  }
  const owed = new Set(readNames(clausesOf(of.asked)).map((n) => n.name));
  const readByFacts = new Set(read.facts.filter((f) => !isPlain(f)).flatMap((f) => f.vars.map((v) => v.qualifiedName)));
  // Of what a promise or the wiring speaks of, or what is owed and nothing else the model states reads: no parameter of a formula.
  const isChosen = (f: Fact): boolean => f.of !== undefined && (spoken.has(f.of) || (owed.has(f.of) && !readByFacts.has(f.of)));
  // A number a part states for a feature of its own is this design's, where a refinement is about every part that keeps its promises.
  // One that a formula or an assert beside it reads, and nobody else speaks of, is a parameter of that, whether or not anything reads
  // the formula.
  const partOf = (f: Fact): string => f.part ?? f.place;
  /** Is `g` a value worked out in the thing the part of `f` is in, where nobody promises anything of that part? */
  const isWorkedFrom = (g: Fact, f: Fact): boolean => g.kind === 'value' && f.place.startsWith(`${g.place}::`) && !isReplaced(of.promised, f.place);
  const isParameter = (f: Fact): boolean => read.stated.some((g) => g !== f && (partOf(g) === partOf(f) || isWorkedFrom(g, f)) && g.of !== f.of && (g.vars.some((v) => v.qualifiedName === f.of) || (g.names ?? g.about)?.includes(f.of!) === true));
  // Worked out from numbers that stand: what reads a `default` is a formula of what another part may give anew.
  const mayDiffer = new Set(read.facts.filter((f) => f.soft && f.of !== undefined).map((f) => f.of!));
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of read.facts) if (f.of !== undefined && !mayDiffer.has(f.of) && f.vars.some((v) => v.qualifiedName !== f.of && mayDiffer.has(v.qualifiedName))) grew = mayDiffer.add(f.of) !== undefined;
  }
  // One a promise speaks of keeps its formula: a part that promises `q <= 1.0` may have another number, and none that is not 2.0 * u.
  const promisedOf = new Set(readNames(clausesOf(of.promised)).map((n) => n.name));
  const isNumber = (f: Fact): boolean => prepared.facts.isPlain(f) || (isPlain(f) && !promisedOf.has(f.of!) && !f.vars.some((v) => v.qualifiedName !== f.of && mayDiffer.has(v.qualifiedName)));
  const isDesign = (f: Fact): boolean => f.said !== true && f.of !== undefined && f.place !== '' && of.isMade(f.place) && isNumber(f) && (spoken.has(f.of) || owed.has(f.of) || !isParameter(f));
  const symbols = [...new Set([...readNames([...clausesOf(read.contracts), ...read.gamma.map((g) => g.row)]).map((n) => n.name), ...read.facts.flatMap((f) => f.vars.map((v) => v.qualifiedName))])];
  const within = (names: readonly string[]): string[] => symbols.filter((x) => names.some((n) => x === n || x.startsWith(`${n}::`)));
  const { isSystem } = of;
  const rowsOf = (facts: readonly Fact[]): FactRow[] => facts.map((fact): FactRow => {
    const origin = rowOf(fact.row);
    const row: RelationRow = { ...origin, vars: fact.vars, ...(fact.refusal === undefined ? {} : { encodable: fact.refusal as Refusal }) };
    ORIGIN.set(row, fact.row);
    const read = encodeRow(row);
    const of = fact.of === undefined ? [] : read.encoded === undefined ? within([fact.of]) : [fact.of];
    const about = read.encoded !== undefined || fact.refusal === undefined ? fact.vars.map((v) => v.qualifiedName) : fact.about === undefined ? undefined : within(fact.about);
    return { fact, plain: isPlain(fact), ofSystem: isSystem(fact.place), row: read, label: `${fact.row.expression.replace(/\s+/g, ' ')}${fact.place === '' ? '' : ` in ${fact.place}`}`, gives: of, reads: about?.filter((n) => !of.includes(n)) };
  });
  const rows = rowsOf(read.facts);
  const every = rows.filter((r) => r.row.encoded !== undefined);
  const fixed = every.filter((r) => !r.fact.soft);
  const encoded = every.filter((r) => !isDesign(r.fact));
  /** `these` with the numbers they read: those of a package, of the system and, where a value is worked out from them, of a part nobody promises anything of, and with `parts` those a part gives what it computes and asserts. */
  const withNumbers = (these: readonly FactRow[], parts: boolean): Set<FactRow> => {
    const out = new Set(these);
    for (let grew = true; grew; ) {
      grew = false;
      for (const r of encoded) {
        const f = r.fact;
        if (out.has(r) || f.soft || !r.plain || isChosen(f)) continue;
        if ([...out].some((s) => s.fact.vars.some((v) => v.qualifiedName === f.of) && ((parts && partOf(s.fact) === partOf(f)) || f.place === '' || of.isSystem(f.place) || (of.isMade(f.place) && isWorkedFrom(s.fact, f))))) grew = out.add(r) !== undefined;
      }
    }
    return out;
  };
  const sure = withNumbers(encoded.filter(({ fact: f, plain }) => f.said === true || (!f.soft && !plain && (f.kind === 'value' || of.isSystem(f.place)))), true);
  const seeds = readNames(clausesOf(of.asked)).map((n) => n.name);
  const reachedSure = new Set(reachableGamma([...read.gamma, ...[...sure].map(asGamma)], seeds).flatMap((g) => g.fact ?? []));
  const known = encoded.filter((r) => !reachedSure.has(r));
  // The number of a package is that in every system, by whatever the question comes to it.
  const firm = known.filter((r) => !r.plain || r.fact.place === '');
  const base = new Set(reachableGamma([...read.gamma, ...[...reachedSure].map(asGamma)], seeds));
  const all = new Set([...seeds, ...every.flatMap((r) => readsOf(r.row))]);
  const gamma = reachableGamma(read.gamma, [...all]).filter((g) => !base.has(g));
  for (const g of [...base, ...gamma]) for (const s of readsOf(g.row)) all.add(s);
  const unread = rows.filter((r) => r.row.encoded === undefined);
  // What a requirement asserts holds of whatever it is about, and is read nowhere here.
  for (const o of inRequirements) {
    const row = rowOf(o);
    unread.push({ plain: false, ofSystem: false, fact: { row: o, vars: o.vars, place: '', kind: 'assert', soft: false, through: [], refusal: { reason: 'unread-definition', detail: 'asserted in the requirement' } }, row: { row, vars: [], refusal: { reason: 'unread-definition', detail: 'asserted in the requirement' } }, label: o.expression, gives: [], reads: undefined });
  }
  const others = rowsOf(read.rest.facts);
  const rest = { facts: others.filter((r) => r.row.encoded !== undefined), gamma: read.rest.gamma };
  const about = (f: Fact): readonly string[] | undefined => saysOf(f).about;
  const isOf = (a: string, b: string): boolean => a === b || a.startsWith(`${b}::`) || b.startsWith(`${a}::`);
  const spokenOf = [...others.filter((r) => !(r.plain && r.fact.soft)).map((r) => ({ r, names: about(r.fact) ?? [] })), ...rest.gamma.map((g) => ({ r: undefined, names: namesOf(g) }))];
  const aloof = others.filter((r) => r.row.encoded === undefined && (about(r.fact) === undefined || spokenOf.some((o) => o.r !== r && o.names.some((a) => about(r.fact)!.some((b) => isOf(a, b))))));
  return { sure: [...reachedSure], known, firm: firm.length === 0 ? [] : [...withNumbers(firm, false)].filter((r) => !reachedSure.has(r)), fixed: fixed.some((r) => r.plain) ? fixed : [], design: every.filter((r) => isDesign(r.fact)), unread, gamma, rest, aloof };
}

/** How far a witness was checked: against what was read here, and not against all the file states. */
export const REREAD = 'checked again against the clauses, equalities and facts read here';

/** What cannot hold together where a core is named, of all that was asked, `of`: where only the model's own statements are in it, these. */
export const clashing = (core: readonly string[], of: string): string => (core.length > 0 && core.every((c) => c.startsWith('axiom:')) ? 'what the model states of its own values, whatever is promised,' : of);

/** The one of `systems`, each a type or usage of a package, that the part `place` is or is in. */
const systemOf = (systems: ReadonlySet<string>, place: string): string | undefined => {
  for (let end = place.length; end > 0; end = place.lastIndexOf('::', end - 1)) if (systems.has(place.slice(0, end))) return place.slice(0, end);
  return undefined;
};
const systemsOf = (systems: ReadonlySet<string>, contracts: readonly EncodedContract[]): Set<string> => new Set(contracts.flatMap((c) => (c.at === undefined ? [] : [systemOf(systems, c.at.place) ?? c.at.place])));

/** Of the facts of a whole model, those one question from `seeds` over `contracts` meets; `joined` is what it reaches by. */
function factsFor(prepared: Prepared, all: FactReading | undefined, gamma: readonly EncodedGamma[], joined: readonly EncodedGamma[], seeds: readonly string[], contracts: readonly EncodedContract[], systems: ReadonlySet<string>): FactReading | undefined {
  if (all === undefined) return undefined;
  const within = systemsOf(systems, contracts);
  const asserted = new Set(contracts.flatMap((c) => prepared.facts.inRequirement(c.contract.id)));
  const sure = joined.flatMap((g) => g.fact ?? []);
  // By where it is written, or by what it names: `part w { assert constraint { s1.c.y <= 1.0 } }` is said of s1.
  const near = (f: FactRow): boolean => within.has(systemOf(systems, f.fact.place) ?? f.fact.place) || [...f.gives, ...(f.reads ?? f.fact.names ?? [])].some((n) => within.has(systemOf(systems, n) ?? n));
  const stated = [...all.sure, ...all.known, ...all.design, ...all.unread, ...all.rest.facts];
  const edges = [...gamma, ...all.rest.gamma];
  const { met, beside } = meeting([...seeds, ...sure.flatMap((f) => readsOf(f.row)), ...joined.flatMap((g) => readsOf(g.row))], [
    ...stated.map((f): Says => ({ about: f.reads === undefined ? undefined : [...f.gives, ...f.reads], whole: false, free: f.fact.joins === true ? [...f.gives, ...(f.reads ?? [])] : f.gives })),
    ...edges.map((g): Says => ({ about: readsOf(g.row), whole: false, free: readsOf(g.row) })),
  ]);
  const here = stated.filter((f, i) => met.has(i) && !sure.includes(f));
  const design = here.filter((f) => all.design.includes(f));
  const known = here.filter((f) => f.row.encoded !== undefined && !design.includes(f));
  const fixed = [...sure, ...known, ...design].filter((f) => !f.fact.soft);
  return {
    sure,
    known,
    design,
    firm: known.filter((f) => !f.plain || all.firm.includes(f)),
    fixed: fixed.some((f) => f.plain) ? fixed : [],
    unread: here.filter((f) => f.row.encoded === undefined && (f.fact.row.role !== 'axiom' || f.reads !== undefined || asserted.has(f.fact.row) || near(f))),
    gamma: edges.filter((g, i) => met.has(stated.length + i) && !joined.includes(g)),
    aloof: [...all.aloof, ...all.unread.filter((f) => beside.has(stated.indexOf(f)))].filter(near),
    // With what a package gives: `c.u < 4.0` and `c.u >= L` cannot both be where L is 4.0.
    rest: { facts: stated.filter((f, i) => beside.has(i) && f.row.encoded !== undefined && (near(f) || (f.fact.kind === 'value' && f.fact.place === ''))), gamma: edges.filter((_, i) => beside.has(stated.length + i)) },
  };
}

/** A contract, and the name a script has it under. */
interface Held {
  name: string;
  contract: EncodedContract;
}

/** What one script holds and what it denies, by contract, so that it can be asked again without what is not told. */
interface Question {
  /** Held outright: what a system, or a provider, assumes. */
  assumed: readonly Held[];
  /** Held in normal form. */
  premises: readonly Held[];
  gamma: readonly EncodedGamma[];
  /** Denied: a contract's normal form, or what it assumes or guarantees alone. */
  denied?: Held & { half: 'nf' | 'assumptions' | 'guarantees' };
}

/** What a question came to, what a counterexample to it has to be, and why nothing may be said by it. */
interface Asked {
  outcome: CheckOutcome;
  confirm: (values: PointValues) => { ok: true } | { ok: false; why: string };
  open?: string;
  /** What was not read beside a proof: it stands whatever that says, and where that leaves no such system it says nothing of one. */
  unread?: string;
}

const termOf = (rows: readonly EncodedRow[]): string => conjunction(rows.flatMap(termsOf)) ?? 'true';

function assertionsOf(q: Question): ScriptAssertion[] {
  const premise = (name: string, term: string | null): ScriptAssertion[] => (term === null ? [] : [{ kind: 'premise', name, term }]);
  const d = q.denied;
  return [
    ...q.assumed.flatMap((h) => premise(h.name, h.contract.antecedent)),
    ...q.premises.flatMap((h) => premise(h.name, h.contract.nf)),
    ...edgeAssertions(q.gamma),
    ...(d === undefined ? [] : [{ kind: 'goal' as const, name: d.name, term: notTerm(d.half === 'nf' ? (d.contract.nf ?? 'true') : termOf(d.contract[d.half])) }]),
  ];
}

/** Its premises, with what each says again of one of several ({@link saidOfEach}) by itself. */
const eachPremise = (q: Question): Held[] => q.premises.flatMap((h) => (h.contract.also === undefined ? [h] : [{ ...h, contract: withClauses(h.contract, h.contract.assumptions, h.contract.guarantees) }, ...h.contract.also.map((contract) => ({ name: h.name, contract }))]));

/** The clauses it holds and denies, for the class of what is sent. */
function rowsAsked(q: Question): EncodedRow[] {
  const d = q.denied;
  return [
    ...q.assumed.flatMap((h) => h.contract.assumptions),
    ...eachPremise(q).flatMap((h) => rowsOfContract(h.contract)),
    ...(d === undefined ? [] : d.half === 'nf' ? rowsOfContract(d.contract) : d.contract[d.half]),
  ];
}

const confirms = (q: Question, beside: readonly EncodedRow[]): Asked['confirm'] => (values) =>
  confirmCounterexample(values, {
    assumed: q.assumed.flatMap((h) => h.contract.assumptions),
    premises: eachPremise(q).map((h) => h.contract),
    gamma: [...q.gamma.map((g) => g.row), ...beside],
    goalFalse:
      q.denied === undefined || q.denied.half === 'nf'
        ? q.denied!.contract
        : q.denied.half === 'assumptions'
          ? { antecedentOnly: true, contract: q.denied.contract }
          : { guaranteeOnly: true, contract: q.denied.contract },
  });

const factNamed = ({ fact: f }: FactRow): string => {
  if (f.called !== undefined) return f.called;
  const text = `\`${f.row.expression.replace(/\s+/g, ' ')}\``;
  return `${text}${f.place === '' ? '' : f.kind === 'assert' ? `, which \`${f.place}\` asserts` : f.soft ? `, which is only a value \`${f.place}\` starts from` : `, a value of \`${f.place}\``}`;
};

/** Does an `unsat` rest on the fact? A core names an assertion by kind and name, with `_` for what no symbol may hold and `#2` for a second of one name. */
const rests = (o: CheckOutcome, f: FactRow): boolean => {
  const label = `axiom:${f.label}`.replace(/[|\\]/g, '_');
  return o.core.some((c) => c === label || (c.startsWith(`${label}#`) && /^\d+$/.test(c.slice(label.length + 1))));
};

type RunWith = (assertions: ScriptAssertion[], clauses: readonly EncodedRow[], beside: readonly EncodedRow[]) => Promise<CheckOutcome>;

/** The usages a fact is of that may be absent, and the fact with them. */
const absentOf = (model: Model, f: FactRow): string[] => f.fact.through.filter((e) => e.attrs.isVariant === true || (e.eClass !== 'AttributeUsage' && mayBeAbsent(model, e))).map((e) => model.qualifiedName(e.id));
/** Each of what is not read, and why. */
const unreadNamed = (unread: readonly FactRow[]): string =>
  [...new Set(unread.map((f) => `${f.fact.called === undefined && f.fact.row.expression === '' ? `the assert \`${f.fact.row.element.qualifiedName}\`` : factNamed(f)} (${f.row.refusal?.detail ?? 'not read'})`))].join('; ');

/** What a row says, each conjunct of it by itself. */
function conjunctsOf(e: EncodedRow): EncodedRow[] {
  const { node } = e.row;
  if (e.encoded === undefined || node?.kind !== 'binary' || node.op !== 'and') return [e];
  return [node.left, node.right].flatMap((n) => conjunctsOf(encodeRow({ ...e.row, node: n })));
}

/** `c` with the clauses given, in normal form. */
const withClauses = (c: EncodedContract, assumptions: EncodedRow[], guarantees: EncodedRow[]): EncodedContract => {
  const antecedent = conjunction(assumptions.flatMap(termsOf));
  const consequent = conjunction(guarantees.flatMap(termsOf));
  return { ...c, also: undefined, assumptions, guarantees, antecedent, nf: consequent === null ? null : antecedent === null ? consequent : `(or ${notTerm(antecedent)} ${consequent})` };
};

/** What is said of values: that a relation holds of them, or how some are had from the others. */
interface Saying {
  reads: readonly string[];
  gives: readonly string[];
}

/** What a question and the facts beside it say of values, and which are `bound`: spoken of by more than how they are had. */
interface SaidIn {
  /** The one name of a value that equalities give several. */
  of: (name: string) => string;
  saying: (f: FactRow) => Saying;
  readBy: (rows: readonly EncodedRow[]) => string[];
  said: Saying[];
  bound: ReadonlySet<string>;
}

function saidIn(q: Question, facts: readonly FactRow[], gamma: readonly EncodedGamma[], unread: readonly FactRow[]): SaidIn {
  // What an equality joins is one value.
  const same = new Map<string, string>();
  const of = (s: string): string => {
    let at = s;
    for (let up = same.get(at); up !== undefined; up = same.get(at)) at = up;
    return at;
  };
  for (const g of [...q.gamma, ...gamma]) {
    const [first, ...rest] = readsOf(g.row).map(of);
    for (const r of rest) if (of(r) !== of(first!)) same.set(of(r), of(first!));
  }
  const saying = (f: FactRow): Saying => ({ gives: f.gives.map(of), reads: (f.reads ?? []).map(of) });
  const readBy = (rows: readonly EncodedRow[]): string[] => rows.flatMap((r) => r.row.vars.map((v) => of(v.qualifiedName)));
  const said: Saying[] = [
    ...q.assumed.flatMap((h) => h.contract.assumptions.map((r) => ({ gives: [], reads: readBy([r]) }))),
    ...eachPremise(q).map((h) => ({ gives: [], reads: readBy([...h.contract.assumptions, ...h.contract.guarantees]) })),
    ...[...facts, ...unread].map(saying),
  ];
  const given = new Set<string>();
  const bound = new Set<string>();
  for (const x of said) {
    if (x.gives.length === 0) for (const r of x.reads) bound.add(r);
    for (const g of x.gives) (given.has(g) ? bound : given).add(g);
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const x of said) if (x.gives.some((g) => bound.has(g))) for (const r of x.reads) if (!bound.has(r)) grew = bound.add(r) !== undefined;
  }
  return { of, saying, readBy, said, bound };
}

/**
 * Those of `unread` that may contradict what else is said: all but how a value is had that nothing else binds.
 */
function mayContradict(q: Question, facts: FactReading, unread: readonly FactRow[]): FactRow[] {
  const { of, bound } = saidIn(q, [...facts.sure, ...facts.known], facts.gamma, unread);
  return unread.filter((f) => f.gives.length === 0 || f.gives.some((g) => bound.has(of(g))));
}

/**
 * `q` and the facts beside it without the values `untold`, and without all that says something of one: what is left says nothing of
 * them, so a counterexample to it is one whatever they are. `undefined` where nothing that is denied is left.
 *
 * A value had from an untold one is untold; so is each value a relation holds of beside one. What an untold value is had from is
 * told, unless something else is said of that value too: `t = max(c.y, d.y)` says nothing of c.y, but with `t <= 5.0` it does.
 */
function apartFrom(q: Question, facts: readonly FactRow[], gamma: readonly EncodedGamma[], untold: readonly string[], unread: readonly FactRow[]): { q: Question; facts: FactRow[]; gamma: EncodedGamma[] } | undefined {
  const { of, saying, readBy, said, bound } = saidIn(q, facts, gamma, unread);
  const gone = new Set(untold.map(of));
  for (let grew = true; grew; ) {
    grew = false;
    const lose = (names: readonly string[]): void => {
      for (const n of names) if (!gone.has(n)) grew = gone.add(n) !== undefined;
    };
    for (const x of said) {
      if (x.reads.some((r) => gone.has(r))) lose(x.gives.length === 0 ? x.reads : x.gives);
      if (x.gives.some((g) => gone.has(g) && bound.has(g))) lose(x.reads);
    }
  }
  const told = (rows: readonly EncodedRow[]): boolean => readBy(rows).every((r) => !gone.has(r));
  const d = q.denied;
  if (d === undefined) return undefined;
  const half = d.half === 'assumptions' ? 'assumptions' : 'guarantees';
  if (d.half === 'nf' && !told(d.contract.assumptions)) return undefined;
  const left = d.contract[half].flatMap(conjunctsOf).filter((r) => r.encoded !== undefined && readsOf(r).every((s) => !gone.has(of(s))));
  if (left.length === 0) return undefined;
  return {
    q: {
      assumed: q.assumed.map((h) => ({ ...h, contract: withClauses(h.contract, h.contract.assumptions.filter((r) => told([r])), h.contract.guarantees) })),
      premises: eachPremise(q).filter((h) => told([...h.contract.assumptions, ...h.contract.guarantees])),
      gamma: q.gamma.filter((g) => told([g.row])),
      denied: { ...d, contract: half === 'assumptions' ? withClauses(d.contract, left, d.contract.guarantees) : withClauses(d.contract, d.contract.assumptions, left) },
    },
    facts: facts.filter((f) => { const x = saying(f); return ![...x.reads, ...x.gives].some((r) => gone.has(r)); }),
    gamma: gamma.filter((g) => told([g.row])),
  };
}

/**
 * Is what `q` denies a consequence? By the sure facts alone it may be; a counterexample to it has to stand beside every other fact
 * too, and beside what is `promised` that only those facts lead to.
 */
async function askWith(model: Model, run: RunWith, facts: FactReading | undefined, q: Question, promised: readonly Held[] = []): Promise<Asked> {
  const asked = await askBeside(model, run, facts, q, promised);
  if (asked.outcome.status !== 'sat' || asked.open !== undefined || (facts?.aloof.length ?? 0) === 0) return asked;
  return { ...asked, open: `a counterexample was found, and whether such a system can be is not known without ${unreadNamed(facts!.aloof)}` };
}

/** {@link askWith}, but for what is stated of the system beside and not read. */
async function askBeside(model: Model, run: RunWith, facts: FactReading | undefined, q: Question, promised: readonly Held[]): Promise<Asked> {
  const clauses = rowsAsked(q);
  if (facts === undefined) return { outcome: await run(assertionsOf(q), clauses, []), confirm: confirms(q, []) };
  const rowsIn = (of: readonly FactRow[]): EncodedRow[] => of.map((f) => f.row);
  const first = await run([...assertionsOf(q), ...factAssertions(facts.sure)], clauses, rowsIn(facts.sure));
  const plainly: Asked = { outcome: first, confirm: confirms(q, rowsIn(facts.sure)) };
  const { unread } = facts;
  // Of a system that may not be there is no proof, and no counterexample: what is promised beside is kept in it too.
  const wider: Question = { ...q, premises: [...q.premises, ...promised] };
  const doubt = mayContradict(wider, facts, unread);
  if (first.status === 'unsat') {
    // Of an assertion that calls a function all is known but what that gives: the proof stands beside it, and says so. Of what else is not
    // read it is not known what it says at all.
    if (doubt.some((f) => f.fact.refusal !== CALLS_UNREAD || f.fact.kind !== 'assert')) return { ...plainly, open: `whether all that is stated can hold together is not known without ${unreadNamed(doubt)}` };
    const beside = doubt.length === 0 ? {} : { unread: unreadNamed(doubt) };
    const absent = facts.sure.filter((f) => rests(first, f)).flatMap((f) => absentOf(model, f)).sort();
    return { ...plainly, ...beside, ...(absent.length === 0 ? {} : { open: `the proof stands on a value of ${[...new Set(absent)].map((p) => `\`${p}\``).join(', ')}, which may be absent` }) };
  }
  if (first.status !== 'sat') return plainly;
  let known = facts.known;
  /** `of` beside the facts `there`, none of which divides by 0 but those of `zero`, which do. */
  const ask = async (of: Question, there: readonly FactRow[], gamma: readonly EncodedGamma[], zero?: FactRow): Promise<Asked> => {
    const beside = [...rowsIn(there), ...gamma.map((g) => g.row)];
    const divisor = zero === undefined ? [] : [{ kind: 'axiom' as const, name: zero.label, term: notTerm(conjunction(zero.row.encoded!.sideConditions.map((s) => s.term))!) }];
    const outcome = await run([...assertionsOf(of), ...factAssertions(there), ...divisorsHeld(there), ...edgeAssertions(gamma), ...divisor], clauses, zero === undefined ? beside : [...beside, zero.row]);
    return { outcome, confirm: confirms(of, beside) };
  };
  if (unread.length > 0) {
    const apart = doubt.length > 0 ? undefined : apartFrom(wider, [...facts.sure, ...known], facts.gamma, unread.flatMap((f) => f.gives), unread);
    const asked = apart === undefined ? undefined : await ask(apart.q, apart.facts, apart.gamma);
    if (asked?.outcome.status === 'sat') return asked;
    return { ...plainly, open: `a counterexample was found without ${unreadNamed(unread)}: not read here, and it may exclude it` };
  }
  if (known.length === 0 && !facts.sure.some(divides)) return plainly;
  let whole = await ask(wider, [...facts.sure, ...known], facts.gamma);
  // Plain values to start from that cannot stand even where nothing is denied exclude everything, and so say nothing.
  const start = (f: FactRow): boolean => f.fact.soft && f.plain;
  if (whole.outcome.status === 'unsat' && known.some((f) => start(f) && rests(whole.outcome, f)) && (await ask({ ...wider, denied: undefined }, [...facts.sure, ...known], facts.gamma)).outcome.status === 'unsat') {
    known = known.filter((f) => !start(f));
    whole = await ask(wider, [...facts.sure, ...known], facts.gamma);
  }
  if (whole.outcome.status !== 'unsat') return whole;
  const there = [...facts.sure, ...known];
  const dividing = there.filter(divides);
  if (dividing.length > 0) {
    const anyhow = await run([...assertionsOf(wider), ...factAssertions(there), ...edgeAssertions(facts.gamma)], clauses, [...rowsIn(there), ...facts.gamma.map((g) => g.row)]);
    if (anyhow.status !== 'unsat') {
      // A divisor the promises leave no other value than 0 makes them hold for nothing, and no counterexample ({@link askTogether}).
      const can = async (of: Question): Promise<boolean> => (await ask({ ...of, denied: undefined }, there, facts.gamma)).outcome.status !== 'unsat';
      if (!(await can(wider)) && (await can({ ...wider, assumed: [], premises: [] }))) {
        return { ...plainly, open: `what is promised, asserted and computed holds together only where ${[...new Set(dividing.map(factNamed))].join(' or ')} divides by 0, and has no value` };
      }
      for (const zero of dividing) {
        const rest = there.filter((f) => f !== zero);
        const by = new Set(zero.row.encoded!.sideConditions.flatMap((s) => s.variables));
        const given = zero.fact.of !== undefined ? [zero.fact.of] : zero.fact.vars.map((v) => v.qualifiedName).filter((n) => !by.has(n));
        // Where something else is said of each value the quotient would give, or it gives none (`1.0 / u >= 1.0`), that may not be so of what
        // has no value: whether there is such a system is not told, as beside what is not read.
        const { of: symbol, bound } = saidIn(wider, rest, facts.gamma, []);
        if (given.every((n) => bound.has(symbol(n)))) continue;
        const apart = apartFrom(wider, rest, facts.gamma, given, []);
        const asked = apart === undefined ? undefined : await ask(apart.q, apart.facts, apart.gamma, zero);
        if (asked?.outcome.status === 'sat') return asked;
      }
      return { ...plainly, open: `every counterexample needs a value of ${[...new Set(dividing.map(factNamed))].join(' or ')} where it divides by 0, and it has none there` };
    }
    whole = { ...whole, outcome: anyhow };
  }
  const by = known.filter((f) => rests(whole.outcome, f));
  return { ...plainly, open: `the promises and the connections alone do not give it, and ${[...new Set((by.length > 0 ? by : known).map(factNamed))].join(', and ')}, excludes every counterexample: that is no promise, and it is not taken for one` };
}

/**
 * `facts` where the parts `failed` names have broken a promise, or an equality of `gamma` is not `kept`: a plain value at one end of a
 * joint is the value that joint brings (`bus.voltage = 24.0`, bound to the supply's), and is none where what brings it has failed.
 * Nor is a `default` one of a part that has: it is there to be given anew. What the part asserts and computes it keeps to all the same.
 */
function whereFailed(facts: FactReading | undefined, gamma: readonly EncodedGamma[], failed: (place: string) => boolean, kept: (g: EncodedGamma) => boolean): FactReading | undefined {
  if (facts === undefined) return undefined;
  const joints = [...gamma, ...facts.gamma];
  const lost = new Set([...joints.filter((g) => !kept(g)).flatMap(namesOf), ...joints.flatMap(namesOf).filter((n) => failed(n.split('::').slice(0, -1).join('::')))]);
  for (let size = -1; size !== lost.size; ) {
    size = lost.size;
    for (const g of joints) if (namesOf(g).some((n) => lost.has(n))) for (const n of namesOf(g)) lost.add(n);
  }
  return { ...facts, known: facts.known.filter((f) => !(f.fact.soft && failed(f.fact.place)) && !(f.plain && f.fact.of !== undefined && lost.has(f.fact.of))) };
}

/** `c` as one script of the promises of `all` holds it. */
const heldAmong = (c: EncodedContract, all: readonly EncodedContract[]): Held => ({ name: premiseName(c, all), contract: c });

/** Whether something can be, and why that is not told, where it is not. */
interface Together {
  outcome: CheckOutcome;
  open?: string;
  /** That it cannot, where a part that may be absent is there. */
  unless?: CheckOutcome;
}

/** Can all of `there` hold together with `q`? */
async function askHeld(model: Model, run: RunWith, q: Question, there: readonly FactRow[], gamma: readonly EncodedGamma[]): Promise<Together> {
  const send = (of: readonly FactRow[], more: readonly ScriptAssertion[]): Promise<CheckOutcome> => run([...assertionsOf(q), ...factAssertions(of), ...more, ...edgeAssertions(gamma)], rowsAsked(q), [...of.map((f) => f.row), ...gamma.map((g) => g.row)]);
  const outcome = await send(there, divisorsHeld(there));
  if (outcome.status !== 'unsat') return { outcome };
  const dividing = there.filter(divides);
  const plainly = dividing.length === 0 ? outcome : await send(there, []);
  if (plainly.status === 'sat') return { outcome: plainly, open: `what is promised, asserted and computed holds together only where ${[...new Set(dividing.map(factNamed))].join(' or ')} divides by 0, and has no value` };
  // Of a part that may be absent nothing holds where it is.
  const absent = there.filter((f) => absentOf(model, f).length > 0);
  if (plainly.status !== 'unsat' || absent.length === 0) return { outcome: plainly };
  const without = await askHeld(model, run, q, there.filter((f) => !absent.includes(f)), gamma);
  return without.outcome.status !== 'sat' || without.open !== undefined ? without : { ...without, open: `what is promised, asserted and computed holds together only without ${[...new Set(absent.flatMap((f) => absentOf(model, f)))].sort().map((p) => `\`${p}\``).join(', ')}, which may be absent`, unless: plainly };
}

/** Can what is promised, whatever is asserted and how values are computed hold together, and what the file fixes by itself? */
async function askTogether(model: Model, run: RunWith, facts: FactReading | undefined, q: Question): Promise<Together> {
  const first = await askHeld(model, run, q, facts?.sure ?? [], []);
  if (first.outcome.status !== 'sat' || first.open !== undefined || facts === undefined) return first;
  if (facts.firm.length > 0) {
    const second = await askHeld(model, run, q, [...facts.sure, ...facts.firm], facts.gamma);
    if (second.outcome.status !== 'sat' || second.open !== undefined) return second;
  }
  // `attribute t : Real = 9.0; bind t = c.y;` of the system, beside a promised `c.y <= 4.0`: no such system can be, as with an assert.
  const own = facts.known.filter((f) => f.ofSystem && f.plain && !f.fact.soft && !facts.firm.includes(f));
  if (own.length > 0) {
    const third = await askHeld(model, run, q, [...facts.sure, ...facts.firm, ...own], facts.gamma);
    if (third.outcome.status !== 'sat' || third.open !== undefined) return third;
  }
  return (await askFixed(model, run, facts, q.gamma)) ?? first;
}

/**
 * Step (0) as asked: `of` says of what, `whole` that this was the whole the system is part of ({@link readWhole}), and `doubt` why an
 * answer that it can hold together is not one about all the file states.
 */
export interface StepZero {
  outcome: CheckOutcome;
  of: string;
  whole: boolean;
  doubt: string | null;
  /** Why it is not told whether it can. */
  open?: string;
}

/** Can the whole be built that the system is a part of ({@link readWhole}), where `assume` is what the system assumes, in words? */
async function askWhole(model: Model, run: RunWith, whole: ReadGroup & { name: string }, assume: { name: string; words: string }): Promise<StepZero> {
  const { system, components, gamma, facts, name, misread } = whole;
  const assumed = system.antecedent === null ? [] : [{ name: assume.name, contract: system }];
  const kept = components.filter((c) => !c.hasRefusedAssumption && c.nf !== null);
  const rows = [...system.assumptions, ...clausesOf(components), ...gamma.rows.map((g) => g.row)];
  const { outcome, open } = await askTogether(model, (assertions, clauses, beside) => run(assertions, clauses, [...rows, ...beside]), facts, { assumed, premises: kept.map((c) => heldAmong(c, components)), gamma: gamma.rows });
  const why = outcome.status !== 'sat' ? null : misread.length > 0 ? misreadSentence(misread) : (zeroDoubt(model, rereadPoint(outcome), components) ?? assumedDoubt(rereadPoint(outcome), components));
  return {
    outcome,
    of: `the promises of all parts of \`${name}\`, those further down too, the connections and ${assume.words}`,
    whole: true,
    doubt: why === null ? null : `whether \`${name}\` can be built with all that is promised of its parts is not told: ${why}`,
    ...(open === undefined ? {} : { open: `whether \`${name}\` can be built with all that is promised of its parts is not told: ${open}` }),
  };
}

/**
 * A part that states no number may be all of those it is one of ({@link doubted}), and what is said of it is then said of each. Where no
 * whole can be built in which it is, nothing tells whether there is one. `undefined` where there is, and where no part is in question.
 */
async function askAlike(model: Model, run: RunWith, prepared: Prepared, d: Decomposition, read: ReadGroup, assume: { name: string; words: string }): Promise<StepZero | undefined> {
  const { root, at, told } = scopeOf(model, prepared, d);
  const names = new Set([...readNames([...clausesOf([read.system, ...read.components]), ...read.gamma.rows.map((g) => g.row)]).map((n) => n.name), ...(read.facts === undefined ? [] : [...read.facts.sure, ...read.facts.known].flatMap((f) => readsOf(f.row)))]);
  const several = severalAmong(model, root, at, names).filter((s) => !s.variants);
  for (const doubt of several.length === 0 ? [] : doubted(model, root, at, several, names, told())) {
    let can: StepZero | undefined;
    for (const set of doubt.alike) {
      const with_ = readWhole(model, prepared, d, true, [], [set])!;
      if (with_.gamma.rows.some((g) => g.row.encoded === undefined)) continue;
      const now = await askWhole(model, run, with_, assume);
      if (now.outcome.status !== 'sat' || now.open !== undefined) continue;
      can = now;
      break;
    }
    const [all, ...ones] = doubt.alike[0]!.map((p) => `\`${p.slice(at.length + 2)}\``);
    if (can === undefined) return { outcome: { status: 'unknown', reason: '', timeoutMs: 0 } as CheckOutcome, of: at, whole: true, doubt: null, open: `whether \`${at}\` can be built with all that is promised of its parts is not told: ${ones.join(' and ')} may be all of ${all}, and no such system was found (write \`[1]\` where each is one)` };
  }
  return undefined;
}

/**
 * {@link askWhole} of what `d` is a part of, and where it can be built, with each variant of a variation in turn until it can be with one;
 * `undefined` where there is nothing to ask beside its own group.
 */
async function askBuilt(model: Model, run: RunWith, prepared: Prepared, d: Decomposition, group: ReadGroup, always: boolean, assume: { name: string; words: string }): Promise<StepZero | undefined> {
  const whole = readWhole(model, prepared, d, always);
  let answer = whole && (await askWhole(model, run, whole, assume));
  if (answer !== undefined && (answer.outcome.status !== 'sat' || answer.open !== undefined)) return answer;
  const missing = missingOf(model, d);
  for (const { place, variants } of variationsIn(model, d.promise.holder, holderName(model, d), [d.at, ...d.whole.map((c) => c.at)])) {
    if (missing(place) !== undefined) continue;
    const with_: StepZero[] = [];
    for (const variant of variants) {
      with_.push(await askWhole(model, run, readWhole(model, prepared, d, true, [variant])!, assume));
      if (with_.at(-1)!.outcome.status !== 'unsat') break;
    }
    const last = with_.at(-1)!;
    if (last.outcome.status === 'unsat') return { ...last, of: `${last.of}, whichever variant \`${place}\` is,`, outcome: { ...last.outcome, core: [...new Set(with_.flatMap((w) => w.outcome.core))] } };
    if (last.outcome.status !== 'sat' || last.open !== undefined) return last;
    if (answer === undefined || last.doubt !== null) answer = last;
    if (last.doubt !== null) return last;
  }
  return (await askAlike(model, run, prepared, d, whole ?? group, assume)) ?? answer;
}

/** `of` without the values worked out that no other of them, and none of `joins`, reads or gives. */
function thatIsRead(of: readonly FactRow[], joins: readonly EncodedGamma[]): FactRow[] {
  const joined = new Set(joins.flatMap((g) => readsOf(g.row)));
  let left = [...of];
  for (let was = -1; was !== left.length; ) {
    was = left.length;
    left = left.filter((f, i) => f.fact.kind !== 'value' || f.plain || f.gives.length === 0 || f.gives.some((x) => joined.has(x) || left.some((g, j) => j !== i && (readsOf(g.row).includes(x) || g.gives.includes(x)))));
  }
  return left;
}

/**
 * The answer where all the file fixes, with the equalities `gamma` and no promise, is not found to hold together; or what it states of
 * the system beside, about no value in question.
 */
async function askFixed(model: Model, run: RunWith, facts: FactReading | undefined, gamma: readonly EncodedGamma[]): Promise<Together | undefined> {
  if (facts === undefined) return undefined;
  if (facts.fixed.length > 0) {
    const out = await askHeld(model, run, { assumed: [], premises: [], gamma }, facts.fixed, facts.gamma);
    if (out.outcome.status !== 'sat' || out.open !== undefined) return out;
  }
  const { facts: rest, gamma: joins } = facts.rest;
  const firm = rest.filter((f) => !f.plain);
  const fixed = rest.filter((f) => !f.fact.soft);
  // Values that are each given once, and nothing else, hold together.
  const once = (of: readonly FactRow[]): boolean => joins.length === 0 && of.every((f) => f.gives.length === 1) && new Set(of.flatMap((f) => f.gives)).size === of.length;
  for (const of of firm.length === fixed.length && firm.every((f) => fixed.includes(f)) ? [firm] : [firm, fixed]) {
    if (once(of)) continue;
    const beside: Question = { assumed: [], premises: [], gamma: [] };
    let out = await askHeld(model, run, beside, of, joins);
    // A value that divides by 0 and that nothing reads may have none.
    if (out.open !== undefined && of.some(divides)) out = await askHeld(model, run, beside, thatIsRead(of, joins), joins);
    if (out.outcome.status !== 'sat') return { outcome: out.outcome };
    // Where a part of it may be absent the system can be.
    if (out.open !== undefined && out.unless === undefined) return out;
  }
  return undefined;
}

/** The facts a proof may stand on, as a verdict line counts them. */
const factSentence = (facts: FactReading | undefined): string =>
  facts === undefined || facts.sure.length === 0 ? '' : `, with ${facts.sure.length} fact(s) the model states (${facts.sure.map((f) => `\`${f.label}\``).join(', ')})`;

/** What is promised of a part as one of those it is one of ({@link promisesIn}), as a verdict line says it. */
function onesSentence(d: Decomposition): string {
  const by = new Map<string, Set<string>>();
  for (const c of d.components) if (c.byThat) for (const of of c.oneOf) by.set(of, new Set([...(by.get(of) ?? []), c.at]));
  return [...by]
    .map(([of, ones]) => {
      const names = [...ones].map((o) => `\`${o}\``).join(', ');
      const one = ones.size === 1;
      return [...ones].every((o) => o.startsWith(`${of}::`))
        ? `; ${names} ${one ? 'is a variant' : 'are variants'} of \`${of}\` and so ${one ? 'keeps' : 'keep'} what is promised of it (SysML 7.6.7)`
        : `; ${names} ${one ? 'is one' : 'are some'} of \`${of}\` and so ${one ? 'keeps' : 'keep'} what is promised of these (KerML 7.3.4.4): \`${of}\` stands for the others here`;
    })
    .join('');
}

/** The same as a report lists them. */
const factsStated = (facts: FactReading | undefined): { facts?: StatedFact[] } =>
  facts === undefined || facts.sure.length === 0
    ? {}
    : { facts: facts.sure.map(({ fact: f }) => ({ id: f.row.element.id, qualifiedName: f.row.element.qualifiedName, expression: f.row.expression, place: f.place, kind: f.kind })) };

/** The contract `contract` as the promise `p` makes it, read at the part `place` of a system whose names `rebase` gives. */
function placed(model: Model, prepared: Prepared, contract: Contract, p: WrittenPromise, place: string, rebase: (name: string) => string): EncodedContract {
  const instance = prepared.instances.get(p.satisfy.id);
  // Its own rows, or those of any subject: two promises of one element (`satisfy Top by A::p; satisfy Top by aa.p;`) are of two parts.
  const part = partAt(model, { part: p.source, at: place });
  const own = prepared.rows.get(asPromised(satisfiedBy(contract.id, p.source.id), p.satisfy.id)) ?? prepared.rows.get(contract.id) ?? [];
  const there = encodeContract(contract, part, new Map([[contract.id, own]]));
  // Refused because an heir reads the part otherwise (`unread-binding`): which part it is, `place` says, and it is read as of any.
  const ofAny = prepared.rows.get(contract.id) ?? [];
  const clauses = [...there.assumptions, ...there.guarantees];
  const c = withRows(there, clauses, clauses.map((r) => (r.refusal?.reason === 'unread-binding' ? (ofAny.find((o) => o.row.baseId === r.row.baseId && o.encoded !== undefined) ?? r) : r)));
  // The names its part has where the promise is written: what is read below one of them is read below `place`.
  const from = [...new Set([...(instance === undefined ? [] : [instance]), effectiveQualifiedName(model, p.source.id), placeName(model, p.holder, pathNames(model, p))])].sort((a, b) => b.length - a.length);
  const move = (name: string): string => {
    const own = from.find((f) => name === f || name.startsWith(`${f}::`));
    return own === undefined ? rebase(name) : `${place}${name.slice(own.length)}`;
  };
  const at = { place, move, usage: sharedDefinitions(model).usageNameOf(model.require(contract.id)) };
  const rows = [...c.assumptions, ...c.guarantees];
  return { ...withRows({ ...c, at }, rows, rows.map((r) => readAt(model, r, at))), at };
}

/** `d` with what is a component of it by the letter of `a::c` too. */
const withLoose = (d: Decomposition): Decomposition => ({ ...d, components: [...d.components, ...d.loose], loose: [], whole: [...d.whole, ...d.wholeLoose], wholeLoose: [] });
/** Those that change what is asked of it. */
const looseOf = (d: Decomposition): Component[] => [...d.loose, ...d.wholeLoose.filter((w) => !d.loose.some((c) => c.contract === w.contract && c.at === w.at))];

/** What a promise that cannot be placed ({@link promisesIn}) leaves unsaid. */
const unplacedSentence = (model: Model, s: ElementRecord): string => {
  const satisfied = effectiveNameOf(model, model.get(s.target?.[0] ?? '') ?? s) ?? '';
  const by = String(s.attrs.sourceSpelled ?? s.attrs.sourceChain ?? s.attrs.sourceRef ?? (s.source?.[0] === undefined ? '' : model.qualifiedName(s.source[0])));
  const gone = goneFrom(model, s);
  if (gone !== undefined) return `\`satisfy ${satisfied} by ${by}\` names no part: \`${effectiveQualifiedName(model, gone.type.id)}\` has redefined \`${gone.name}\` and does not inherit it, so which part is meant is not told, and it may be one of this system`;
  // No name where the text of it could not be read.
  return by === ''
    ? `a \`satisfy ${satisfied}\` has no part that could be read, and it may be one of this system`
    : `\`satisfy ${satisfied} by ${by}\` names a part this lane cannot place, and it may be one of this system`;
};

/** Why nothing is said where a promise written `a::c` would change the answer. */
const spellingSentence = (model: Model, loose: readonly Component[]): string =>
  [...new Set(loose.map(({ promise: p }) => {
    const [spelled, letter] = [String(p.satisfy.attrs.sourceSpelled ?? p.satisfy.attrs.sourceChain), effectiveQualifiedName(model, p.source.id).split('::').slice(-2).join('::')];
    return `\`satisfy ${effectiveNameOf(model, model.get(p.satisfy.target![0]!)!) ?? ''} by ${spelled}\` names a part of one usage, or by its letter that of all of its type, and the answer here is another if it is the second: write \`${letter}\` for every one, or \`${[...pathNames(model, p)].reduce((path, name) => `${path}.${name}`, effectiveNameOf(model, p.holder) ?? '')}\` for this one`;
  }))].join('; ');

/**
 * The name in the system `part`, read at `at`, of what `name` names in a type of it: `P::S0::c::y` is `P::S::c::y`, and
 * `P::S::c2::y` where S has `part c2 :>> c;`. Any other name as it is.
 */
function inSystem(model: Model, part: ElementRecord, at: string): (name: string) => string {
  // The name each feature of the system goes by there, by that of each feature it redefines.
  const now = new Map<string, string>();
  for (const f of effectiveFeatures(model, part.id)) {
    const name = effectiveNameOf(model, f);
    if (name === undefined || f.attrs.isLibrary === true) continue;
    for (const g of redefinedClosure(model, f)) if (g.declaredName !== undefined && g.declaredName !== name) now.set(g.declaredName, name);
  }
  const types = [part, ...generalizationsOf(model, part.id)]
    .filter((g) => g.attrs.isLibrary !== true)
    .map((g) => ({ prefix: `${effectiveQualifiedName(model, g.id)}::`, has: new Set(model.children(g.id).filter((c) => isUsage(c.eClass)).map((c) => effectiveNameOf(model, c))) }));
  // The features of a type further up are the nearer one's too, and named in it where a part of it is read.
  const all = new Set(types.flatMap((t) => [...t.has]));
  return (name) => {
    const type = types.find((t) => name.startsWith(t.prefix));
    if (types.some((t) => t.prefix === `${name}::`)) return at;
    if (type === undefined || name.startsWith(`${at}::`)) return name;
    const rest = name.slice(type.prefix.length);
    const [head, ...below] = rest.split('::') as [string, ...string[]];
    return all.has(head) ? [at, now.get(head) ?? head, ...below].join('::') : name;
  };
}

/** `v` under the name `name`, as read in the part that holds it. */
function named(model: Model, v: ContractVariable, name: string): ContractVariable {
  if (name === v.qualifiedName) return v;
  const path = name.split('::').slice(0, -1).join('::');
  return { ...v, qualifiedName: name, instance: { path, reader: v.instance?.reader ?? model.get(v.featureId)?.ownerId ?? v.featureId, enclosing: v.instance?.enclosing ?? [] } };
}

/** `r` read at the part `at`: read as of any subject of its type, it is that part's own. A feature with a number of its own is {@link apartByPart}'s. */
function readAt(model: Model, r: EncodedRow, at: PlacedAt): EncodedRow {
  const definitions = sharedDefinitions(model);
  const from = ORIGIN.get(r.row);
  const el = from === undefined ? model.get(r.row.baseId) : rowElement(model, from);
  if (el === undefined) return r;
  const frames = definitions.readersOf(el, r.row.vars.map((v) => v.path));
  const vars = r.row.vars.map((v) => {
    const f = model.get(v.featureId);
    const frame = frames.get(v.path);
    if (f === undefined || frame === undefined) return v;
    const [head, ...below] = refSegments(v.path);
    // A requirement's own (`lim`, `b.lim`) is of no part, and not the feature of that name its part may have.
    if (isRequirementElement(model.require(frame.reader))) return named(model, v, f.attrs.requirementRole === 'subject' ? at.place : [at.place, at.usage, ...refSegments(v.path)].join('::'));
    if (v.instance === undefined && definitions.pinnedIn(frame.reader, f)) return v;
    const ofSubject = !ofInstance(from) && below.length > 0 && head !== undefined && v.qualifiedName === `${frame.instance}::${below.at(-1)!}`;
    return named(model, v, ofSubject ? [at.place, ...below].join('::') : at.move(v.qualifiedName));
  });
  if (vars.every((v, i) => v === r.row.vars[i])) return r;
  const row: RelationRow = { ...r.row, vars };
  if (from !== undefined) ORIGIN.set(row, from);
  return encodeRow(row);
}

/** The edge under the names `vars` have. */
function edgeNamed(edge: GammaEdge, vars: readonly ContractVariable[]): GammaEdge {
  const [left, right] = vars.map((v) => v.qualifiedName);
  return { ...edge, expression: vars.map((v) => v.qualifiedName).join(' == '), ...(vars.length === 2 ? { left: left!, right: right! } : {}) };
}

/** One equality, and the name in the part it is said of there of what a type of that names. */
interface StatedGamma {
  g: EncodedGamma;
  rebase: (name: string) => string;
}

/**
 * `gamma` as it is said of the system `part`, read at `at`, and of every part below it that `contracts`, or an equality of one,
 * read: S0's `bind t = c.y` holds of the p of A for `part p : S0`, as of S0.
 */
function gammaIn(model: Model, gamma: readonly EncodedGamma[], part: ElementRecord, at: string, rebase: (name: string) => string, contracts: readonly EncodedContract[], beside: readonly string[] = []): StatedGamma[] {
  const out = gammaWhere(model, saidOfOwn(model, gamma, kindsOf(model, part)), rebase).map((g): StatedGamma => ({ g, rebase }));
  const seen = new Set([at]);
  const within = new Map<ElementId, Set<ElementId>>();
  const statedIn = (g: EncodedGamma): Set<ElementId> => {
    const id = g.row.row.baseId;
    if (!within.has(id)) within.set(id, new Set(model.ancestors(id).map((a) => a.id)));
    return within.get(id)!;
  };
  const names = [...contracts.flatMap((c) => [...c.assumptions, ...c.guarantees].flatMap((e) => e.row.vars)), ...out.flatMap(({ g }) => g.row.row.vars)].map((v) => v.qualifiedName);
  names.push(...beside.map((place) => `${place}::`));
  for (const name of names) {
    if (!name.startsWith(`${at}::`)) continue;
    const on = new Set([part.id]);
    let [here, place] = [part, at];
    for (const step of name.slice(at.length + 2).split('::').slice(0, -1)) {
      const next = featureNamed(model, here.id, step);
      // A type that holds itself has no last part.
      if (next === undefined || on.has(next.id)) break;
      on.add(next.id);
      [here, place] = [next, `${place}::${step}`];
      if (seen.has(place)) continue;
      seen.add(place);
      const kinds = [here, ...generalizationsOf(model, here.id)].filter((g) => g.attrs.isLibrary !== true).map((g) => g.id);
      const said = gamma.filter((g) => kinds.some((k) => statedIn(g).has(k)));
      if (said.length === 0) continue;
      const there = inSystem(model, here, place);
      for (const g of gammaWhere(model, said, there)) {
        out.push({ g, rebase: there });
        names.push(...g.row.row.vars.map((v) => v.qualifiedName));
      }
    }
  }
  // One that has no part to its names yet is another at each place it is read ({@link apartByPart}).
  const places = [...new Set(out.map((s) => s.rebase))];
  const keyOf = (s: StatedGamma): string => (s.g.row.row.vars.every((v) => v.instance !== undefined) ? keyOfGamma(s.g) : `${keyOfGamma(s.g)}\n${places.indexOf(s.rebase)}`);
  return [...new Map(out.map((s) => [keyOf(s), s] as const).reverse()).values()].reverse();
}

/** One equality at one place is one, however it was come to. */
const keyOfGamma = (g: EncodedGamma): string => [g.edge.kind, g.row.row.baseId, ...g.row.row.vars.map((v) => v.qualifiedName)].join('\n');

/** `g` with each of its names as `to` has it. */
function movedTo(model: Model, g: EncodedGamma, to: (v: ContractVariable) => string): EncodedGamma {
  const { row } = g.row;
  const vars = row.vars.map((v) => named(model, v, to(v)));
  if (vars.every((v, i) => v === row.vars[i])) return g;
  const from = ORIGIN.get(row);
  const again: RelationRow = { ...row, vars };
  if (from !== undefined) ORIGIN.set(again, from);
  return { edge: edgeNamed(g.edge, vars), row: encodeRow(again) };
}

/**
 * `gamma` as it is said of what it is written in, where that is none of `kinds`: a special S2 of S, or a part `s1 : S`, that says
 * `bind d.u = c.m` says it of its own d and c. The names are those S and its generals gave them, and so would be taken for S's.
 */
function saidOfOwn(model: Model, gamma: readonly EncodedGamma[], kinds: ReadonlySet<ElementId>): EncodedGamma[] {
  const readings = new Map<ElementId, (name: string) => string>();
  return gamma.map((g) => {
    // Its names are read where both its ends are ({@link bindingHolder}): `bind x = c.x;` in the body of a is said in what has a and c.
    const edge = model.get(g.row.row.baseId);
    const holder = edge === undefined ? undefined : bindingHolder(model, edge)?.holder;
    const by = holder === undefined ? undefined : [holder, ...model.ancestors(holder.id)].find((a) => isDefinition(a.eClass) || isUsage(a.eClass));
    if (by === undefined || kinds.has(by.id)) return g;
    if (!readings.has(by.id)) readings.set(by.id, inSystem(model, by, effectiveQualifiedName(model, by.id)));
    // A number has no part to its name yet: read for an instance it is of that one, and the writer's own has it by where the row is read ({@link apartByPart}).
    const from = ORIGIN.get(g.row.row);
    const el = from === undefined ? undefined : rowElement(model, from);
    const there = el === undefined || !ofInstance(from) ? undefined : sharedDefinitions(model).instancesRead(el, g.row.row.vars.map((v) => v.path), from!.instance!.path);
    return movedTo(model, g, (v) => {
      const f = model.get(v.featureId);
      if (v.instance !== undefined || f?.attrs.value === undefined || (there === undefined && refSegments(v.path).length > 1)) return readings.get(by.id)!(v.qualifiedName);
      const place = there?.get(v.path);
      return place === undefined ? v.qualifiedName : `${place}::${effectiveNameOf(model, f) ?? v.path.split('.').pop()!}`;
    });
  });
}
const kindsOf = (model: Model, part: ElementRecord): Set<ElementId> => new Set([part, ...generalizationsOf(model, part.id)].filter((g) => g.attrs.isLibrary !== true).map((g) => g.id));

/** `gamma` with what a type of the system joins joined in the system, each equality once. */
function gammaWhere(model: Model, gamma: readonly EncodedGamma[], rebase: (name: string) => string): EncodedGamma[] {
  const seen = new Set<string>();
  const out: EncodedGamma[] = [];
  const moved = gamma.map((g) => movedTo(model, g, (v) => (v.instance === undefined && model.get(v.featureId)?.attrs.value !== undefined ? v.qualifiedName : rebase(v.qualifiedName))));
  // Those the model states at the system itself first: a type's says the same again.
  for (const g of [...moved.filter((g, i) => g === gamma[i]), ...moved.filter((g, i) => g !== gamma[i])]) {
    if (seen.has(keyOfGamma(g))) continue;
    seen.add(keyOfGamma(g));
    out.push(g);
  }
  return out;
}

/** The γ one decomposition asserts, and the features it joins. */
interface GroupGamma {
  rows: EncodedGamma[];
  edges: GammaEdge[];
  /** Every feature an asserted equality of THIS group touches. */
  connected: Set<string>;
}

/** The γ edges these contracts reach, with the census that goes with them. */
function gammaFor(
  gamma: readonly EncodedGamma[],
  contracts: readonly EncodedContract[],
  facts: readonly FactRow[] = [],
): GroupGamma {
  const seeds: string[] = [];
  for (const c of contracts) for (const v of c.vars) seeds.push(v.qualifiedName);
  const rows = reachableGamma([...gamma, ...facts.map(asGamma)], seeds).filter((g) => g.fact === undefined);
  const connected = new Set<string>();
  for (const r of [...rows, ...facts]) for (const symbol of r.row.encoded?.reads ?? []) connected.add(symbol);
  return { rows, edges: rows.map((r) => r.edge), connected };
}

/** The whole connection assertion of a model, plus what it refused to read. */
interface Gamma {
  encoded: EncodedGamma[];
  notEncoded: UnencodedConnection[];
  refused: RefusedClause[];
  /** Each refused edge beside what it would have read ({@link refusedGammaIn}). */
  refusedReach: Array<{ clause: RefusedClause; reach: RefusalReach; row: EncodedRow }>;
  /** Every feature an ENCODED γ edge touches, by qualified name. */
  connected: Set<string>;
}

/**
 * Build γ: the `bind` equalities, the directional item flows, and — under the
 * opt-in only — the bare connections.
 *
 * THE BIND HALF IS TAKEN OFF THE WORKLIST rather than rebuilt. `obligationsOf`
 * already files one gated `axiom` row per binding edge, so reading them here is
 * what keeps γ and the axiom set of `verify` from ever disagreeing about which
 * equality a gate refused. {@link bindingEquivalenceClasses} is read beside
 * them for what the rows cannot answer — which features the model has joined
 * into ONE quantity, transitively — because that is the question
 * "is this assumption over something no connection reaches" is asked against,
 * and an edge list answers it only one hop at a time.
 *
 * THE FLOW HALF IS `target = source`, which is exactly step (b) of
 * {@link propagateValues}: "carry the source value forward to the target". A
 * flow is directional and this encoding is symmetric, and that is a deliberate
 * over-approximation of a value that has already arrived — the static question
 * this command answers has no ordering in it, so there is no moment at which
 * the target does not yet hold what the source sent.
 */
function buildGamma(
  model: Model,
  worklist: readonly Obligation[],
  connectionsAsEqualities: boolean,
): Gamma {
  const memo: DerivationMemo = new Map();
  const encoded: EncodedGamma[] = [];
  const refused: RefusedClause[] = [];
  const refusedReach: Gamma['refusedReach'] = [];
  const notEncoded: UnencodedConnection[] = [];
  const connected = new Set<string>();

  const take = (edge: GammaEdge, row: EncodedRow): void => {
    if (!row.encoded) {
      const clause = refusalOf(row, null);
      refused.push(clause);
      refusedReach.push({ clause, reach: reachOf(row.row.vars, row.vars.map((v) => v.qualifiedName)), row });
      return;
    }
    encoded.push({ edge, row });
    // From the symbols the encoding actually READ, not from the endpoint names
    // beside them: what discharges an assumption is the equality that was
    // asserted, and an endpoint an encoding never reached is not connected by it.
    for (const symbol of row.encoded.reads) connected.add(symbol);
  };

  // (a) `bind` / BindingConnector — off the worklist, already gated.
  const bindEdges = new Set<ElementId>();
  for (const o of worklist) {
    if (o.role !== 'axiom' || o.source !== 'bind') continue;
    bindEdges.add(o.element.id);
    const el = model.get(o.element.id);
    const ends = el ? connectorEndsOf(model, el.id) : [];
    const row = encodeRow(rowOf(o));
    const edge: GammaEdge = {
      kind: 'bind',
      id: o.element.id,
      qualifiedName: o.element.qualifiedName,
      expression: o.expression,
      left: ends[0] !== undefined ? model.qualifiedName(ends[0]) : '',
      right: ends[1] !== undefined ? model.qualifiedName(ends[1]) : '',
    };
    // A type's, as it is of one instance: `t == c.y` alone says not whose t.
    take(o.instance === undefined ? edge : edgeNamed(edge, row.row.vars), row);
  }
  // Every member of a binding class denotes one quantity, transitively, so the
  // whole class counts as connected once any of its edges encoded.
  for (const members of bindingEquivalenceClasses(model)) {
    const names = members.map((m) => model.qualifiedName(m));
    if (!names.some((n) => connected.has(n))) continue;
    for (const n of names) connected.add(n);
  }

  // (b) The item flows `propagateValues` carries, as `target = source`.
  const flowEdges = new Set<ElementId>();
  for (const flow of itemFlowsOf(model)) {
    const el = model.get(flow.id);
    if (!el || !isUserModelElement(model, el)) continue;
    flowEdges.add(flow.id);
    const built = flow.source === undefined || flow.target === undefined ? undefined : equalityRow(model, el, flow.target, flow.source, memo);
    if (!built) {
      const ends = [flow.source, flow.target].flatMap((e) => (e !== undefined && model.has(e) ? [model.qualifiedName(e)] : []));
      // One with no ends at all carries nothing from anywhere.
      if (ends.length > 0) notEncoded.push({ id: el.id, qualifiedName: model.qualifiedName(el.id), eClass: el.eClass, ends, hint: 'the flow names fewer than two features, so there is no equality to state.' });
      continue;
    }
    take(
      {
        kind: 'flow',
        id: flow.id,
        qualifiedName: model.qualifiedName(flow.id),
        expression: built.row.expression,
        left: built.left,
        right: built.right,
      },
      encodeRow(built.row),
    );
  }

  // (c) Everything else that is a connector: a bare `connection`, which is NOT
  //     an equality unless the reader opted into the OCRA reading.
  for (const el of model.all()) {
    if (!isUserModelElement(model, el) || !isConnector(el)) continue;
    if (isBindingEdge(el) || bindEdges.has(el.id) || flowEdges.has(el.id)) continue;
    const ends = connectorEndsOf(model, el.id);
    const names = ends.map((e) => model.qualifiedName(e));
    // THE OPT-IN IS ABOUT `connect`, AND ONLY ABOUT `connect`. `CONNECTOR_KINDS`
    // is deliberately wider than that — it is the set of metaclasses that carry
    // two connected features, which is what `propagateValues` walks — and it
    // holds `Allocation` and `InterfaceUsage` too. Neither is a `connect`: an
    // allocation is a traceability mapping from one element onto another and an
    // interface joins ports through connections of its own, so reading either
    // as `target == source` would assert a value equality nobody wrote, under a
    // flag whose own sentence says "bare `connect` edges were read as value
    // equalities" — a false statement about a file that contains no `connect`.
    // §3.6's opt-in and `cristoforetti-2026` §4.1 are both about `connect`.
    if (!connectionsAsEqualities || !CONNECT_KINDS.has(el.eClass)) {
      notEncoded.push({
        id: el.id,
        qualifiedName: model.qualifiedName(el.id),
        eClass: el.eClass,
        ends: names,
        // The hint names WHAT WAS REFUSED, with or without the flag: "a
        // connection is not an equality" over an `allocate` describes something
        // the file does not contain, and the reader is left to guess which
        // edge the sentence is about.
        hint: CONNECT_KINDS.has(el.eClass) ? CONNECTION_HINT : notAConnectHint(el.eClass),
      });
      continue;
    }
    // The opt-in chains the ends: `connect a to b to c` is one quantity under
    // the OCRA reading, and a chain is what says so with n−1 equalities.
    let any = false;
    for (let i = 1; i < ends.length; i += 1) {
      const built = equalityRow(model, el, ends[i]!, ends[i - 1]!, memo);
      if (!built) continue;
      any = true;
      take(
        {
          kind: 'connection',
          id: el.id,
          qualifiedName: model.qualifiedName(el.id),
          expression: built.row.expression,
          left: built.left,
          right: built.right,
        },
        encodeRow(built.row),
      );
    }
    if (!any) {
      notEncoded.push({
        id: el.id,
        qualifiedName: model.qualifiedName(el.id),
        eClass: el.eClass,
        ends: names,
        hint: 'the connector names fewer than two features, so there is no equality to state.',
      });
    }
  }

  return { encoded, notEncoded, refused, refusedReach, connected };
}

/* ────────────────────────────── the grouping ─────────────────────────────── */

/** One contract, as a promise makes it of a part of the system, and the name of that part. */
interface Component {
  contract: Contract;
  part: ElementRecord;
  promise: WrittenPromise;
  at: string;
  /** The parts, by name, of which it is one, and each of which the same is promised of; and whether that alone says it of this one. */
  oneOf: readonly string[];
  byThat: boolean;
}

/** One system contract with the components the model says decompose it. */
interface Decomposition {
  system: Contract;
  systemPart: ElementRecord;
  promise: WrittenPromise;
  /** The part the system contract is satisfied at, by name. */
  at: string;
  components: Component[];
  /** What is a component by the letter of `a::c` alone ({@link promisesIn}). */
  loose: Component[];
  /** What is promised of every other part of what holds it, and of those below its components ({@link promisedBeside}); and by the letter alone. */
  whole: Component[];
  wholeLoose: Component[];
  /** The promises that may be of a part of it and cannot be placed. */
  open: readonly ElementRecord[];
  /**
   * Every part a contract is attached to, model-wide — the same set that
   * decided which system each component belongs to, kept so
   * {@link notEncodedFor} can attribute a connector by exactly that rule.
   */
  partIds: ReadonlySet<ElementId>;
  /** The parts that satisfy the system contract, each with a group of its own. */
  systemIds: ReadonlySet<ElementId>;
}

/**
 * Every part that satisfies a contract — the reader's own elements, each once,
 * in model order. `satisfy CellReq by Pack::c1; satisfy CellReq by Pack::c2;`
 * is two sub-contracts, one per cell, each read over its own cell's symbols:
 * grouped with the first alone, c2 had no contract at all under per-instance
 * symbols, and `c1.x + c2.x <= 0.2` was "not refined" by a witness with c2.x =
 * 1.1 that breaks CellReq on c2 — and the fault tree called the top event open.
 */
function satisfiersOf(model: Model, contract: Contract): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (const ref of contract.satisfiedBy) {
    const el = model.get(ref.id);
    // An interface definition is not a part. Its contract is instantiated at
    // every connected interface USAGE instead (`interfaceBindings`), so reading
    // it at the definition would judge the contract over the definition's
    // generic ends — and file a `unread-binding` row for the unwired `s.<end>`.
    if (el && el.eClass === 'InterfaceDefinition') continue;
    // A part the loader wrote for one a `bind` or this `satisfy` names in an heir (`S::d` of a `d` S has from S0) is the reader's too.
    if (el && el.attrs.isLibrary !== true && (isUserModelElement(model, el) || el.attrs.implicit === true) && !out.some((o) => o.id === el.id)) out.push(el);
  }
  return out;
}

/**
 * Every usage typed by each definition, so the enclosing walk can cross a TYPE.
 *
 * Built once per run rather than asked per step, because {@link Model.typesOf}
 * is a forward edge and the walk needs the reverse one.
 */
function usagesByType(model: Model): Map<ElementId, ElementId[]> {
  const index = new Map<ElementId, ElementId[]>();
  for (const el of model.all()) {
    if (!isUserModelElement(model, el)) continue;
    for (const t of model.typesOf(el.id)) {
      const list = index.get(t.id);
      if (list) list.push(el.id);
      else index.set(t.id, [el.id]);
    }
  }
  return index;
}

/**
 * The elements that enclose `id`, nearest first, ACROSS TYPES as well as owners.
 *
 * CONTAINMENT ALONE IS NOT THE ENCLOSING RELATION A SysML v2 FILE WRITES.
 * `satisfy R by Sub::leaf` names a part usage whose *owner* is the part
 * DEFINITION `Sub`, and `Sub` is never a satisfier of anything; a walk that
 * only climbed `ownerId` would stop there and the contract on `leaf` would join
 * no decomposition at all — silently, with the run still exiting 0 over the
 * level above it. The model does say where `leaf` lives: `part sub : Sub`
 * types a usage by `Sub`, so every instance of `Sub` — every usage typed by it
 * — encloses `leaf`. So the walk takes both edges, breadth-first, and
 * "nearest" is by the number of hops rather than by owner depth alone.
 *
 * The breadth-first order matters when a definition is instantiated more than
 * once: each instantiation is an equally near enclosing part, and the caller
 * takes the first contract-bearing one it meets. The others that satisfy the
 * same contract are asked by {@link enclosedBy}.
 */
function enclosingChain(
  model: Model,
  id: ElementId,
  byType: ReadonlyMap<ElementId, readonly ElementId[]>,
): ElementId[] {
  const out: ElementId[] = [];
  const seen = new Set<ElementId>([id]);
  // `part c2 :>> c;` is typed by c and is c: it encloses nothing of it, and what encloses c2 encloses c.
  const itself = new Set<ElementId>([id]);
  let frontier: ElementId[] = [id];
  // Bounded by the element count: every id enters `seen` at most once.
  while (frontier.length > 0) {
    const next: ElementId[] = [];
    for (const cur of frontier) {
      const owner = model.get(cur)?.ownerId ?? null;
      const hops: ElementId[] = owner != null ? [owner] : [];
      // A definition is enclosed by the usages that instantiate it.
      for (const u of byType.get(cur) ?? []) hops.push(u);
      for (const h of hops) {
        if (seen.has(h)) continue;
        seen.add(h);
        if (itself.has(cur) && h !== owner && isUsage(model.require(cur).eClass)) itself.add(h);
        else out.push(h);
        next.push(h);
      }
    }
    frontier = next;
  }
  return out;
}

/** Does the promise `p` make the contract `c`: that of its requirement, which is read with all that it inherits? */
function makes(p: WrittenPromise, c: Contract): boolean {
  if (!c.satisfiedBy.some((ref) => ref.id === p.source.id)) return false;
  return (p.satisfy.target ?? []).includes(c.id);
}

/**
 * Group the contracts into decompositions: a system, and the components under it.
 *
 * A component is a promise that holds of a part of the system ({@link promisesIn}), and the nearest contract-bearing part wins. A
 * three-level tree — a system, its subsystem, and the subsystem's parts — therefore yields two groups, each checked against the
 * contracts one level below it, which is what Cimatti's Theorem 1 is about. Flattening it would ask whether the leaves entail the
 * top directly, an obligation the model never states and one whose failure would name the wrong level.
 */
function decompositionsOf(model: Model, prepared: Pick<Prepared, 'contracts'>, elementId: ElementId | undefined): Decomposition[] {
  const { contracts } = prepared;
  const order = new Map(contracts.map((c, i) => [c, i]));
  const promises = promisesIn(model);
  const all = new Map<string, ElementRecord[]>(contracts.map((c) => [c.id, satisfiersOf(model, c)]));
  const partIds = new Set([...all.values()].flatMap((parts) => parts.map((p) => p.id)));
  const out: Decomposition[] = [];
  for (const system of contracts) {
    const systemIds = new Set(all.get(system.id)!.map((p) => p.id));
    const systems = new Map<string, { promise: WrittenPromise; names: readonly string[] }>();
    for (const promise of promises.written) {
      if (!systemIds.has(promise.source.id) || !makes(promise, system)) continue;
      const names = pathNames(model, promise);
      const at = placeName(model, promise.holder, names);
      if (!systems.has(at)) systems.set(at, { promise, names });
    }
    const groups = [...systems].map(([at, { promise, names }]) => {
      const { held, loose, open: around } = promises.of(promise.holder);
      // One of a part that is there and not to be followed may be of any; one of no known part, of what is within this system.
      const placedOnes = new Set(promises.written.map((p) => p.satisfy.id));
      const open = [...new Set([...around.filter((s) => placedOnes.has(s.id)), ...promises.of(promise.source).open])].filter((s) => s.target![0] !== system.id); // another promise of what is asked changes no answer to it
      const within = (place: readonly string[], around: readonly string[]): boolean => place.length > around.length && around.every((n, i) => n === place[i]);
      const below = held.filter((h) => within(h.place, names));
      const isSystem = new Set(held.filter((h) => makes(h.promise, system)).map((h) => placeName(model, promise.holder, h.place)));
      // The NEAREST contract-bearing part around it decides which system a component belongs to; anything else flattens the tree. What
      // is promised of it as one of several is asked of those: it stands beside what is promised further down in it.
      const nearer = (o: HeldPromise, h: HeldPromise): boolean => !o.byThat && within(o.place, names) && within(h.place, o.place) && !h.oneOf.some((p) => p.join('::') === o.place.join('::'));
      const made = (of: readonly HeldPromise[]): Component[] =>
        of.flatMap((h) => {
          const place = placeName(model, promise.holder, h.place);
          return contracts.filter((c) => all.get(c.id)!.some((p) => p.id === h.promise.source.id) && makes(h.promise, c)).map((contract) => ({ contract, part: h.byThat ? h.part : h.promise.source, promise: h.promise, at: place, oneOf: h.oneOf.map((p) => placeName(model, promise.holder, p)), byThat: h.byThat }));
        }).sort((a, b) => order.get(a.contract)! - order.get(b.contract)!);
      const components = (of: readonly HeldPromise[]): Component[] =>
        made(of.filter((h) => within(h.place, names) && !below.some((o) => nearer(o, h)))).filter((c) => c.contract.id !== system.id && !isSystem.has(c.at));
      return { part: promise.source, promise, at, components: components(held), loose: components(loose), whole: made(promisedBeside(held, names)), wholeLoose: made(promisedBeside(loose, names)), open };
    });
    // A part that satisfies it beside one whose parts have contracts, and has none itself, is said and not decided. So is one
    // where what is promised is promised of another of its kind (`satisfy Top by S; satisfy Sub by s.c;`): of s, not of S.
    const ofAnother = (part: ElementRecord): boolean =>
      promises.written.some((p) => p.path.length > 0 && p.holder.id !== part.id && [part, ...generalizationsOf(model, part.id)].some((g) => g.attrs.isLibrary !== true && isOfKind(model, p.holder, g.id)));
    if (groups.every((g) => g.components.length === 0 && g.loose.length === 0 && g.open.length === 0 && !ofAnother(g.part))) continue;
    for (const g of groups) {
      if (
        elementId !== undefined &&
        elementId !== system.id &&
        elementId !== g.part.id &&
        !g.components.some((c) => c.contract.id === elementId || c.part.id === elementId)
      ) {
        continue;
      }
      out.push({ system, systemPart: g.part, promise: g.promise, at: g.at, components: g.components, loose: g.loose, whole: g.whole, wholeLoose: g.wholeLoose, open: g.open, partIds, systemIds });
    }
  }
  return out;
}

/** The parts for which `bears` holds that enclose `id` ({@link enclosingChain}) with no other such part between. */
function enclosedBy(model: Model, id: ElementId, byType: ReadonlyMap<ElementId, readonly ElementId[]>, bears: (id: ElementId) => boolean): Set<ElementId> {
  const out = new Set<ElementId>();
  const seen = new Set<ElementId>([id]);
  const itself = new Set<ElementId>([id]);
  for (const queue = [id]; queue.length > 0; ) {
    const cur = queue.shift()!;
    const owner = model.get(cur)?.ownerId ?? null;
    for (const h of [...(owner != null ? [owner] : []), ...(byType.get(cur) ?? [])]) {
      if (seen.has(h)) continue;
      seen.add(h);
      if (itself.has(cur) && h !== owner && isUsage(model.require(cur).eClass)) itself.add(h);
      if (bears(h) && !itself.has(h)) out.add(h);
      else queue.push(h);
    }
  }
  return out;
}

/**
 * The connectors this decomposition — and not another one in the same file — is
 * about.
 *
 * γ IS TRIMMED PER GROUP AND SO IS ITS REFUSED HALF. A verdict line that
 * printed "1 connection(s) not encoded" over a decomposition that contains no
 * connector, and then named a connector belonging to a different one, is a
 * figure about the FILE dressed as a figure about the answer — the exact
 * failure the γ trim exists against, seen from the other side. The rule is the
 * one that assigned the components: a connector belongs to the group whose
 * system part is the NEAREST contract-bearing part enclosing it, and a
 * connector with no such part belongs to no group at all and is only ever
 * reported at run level.
 */
function notEncodedFor(
  model: Model,
  all: readonly UnencodedConnection[],
  decomposition: Decomposition,
  byType: ReadonlyMap<ElementId, readonly ElementId[]>,
): UnencodedConnection[] {
  return all.filter((c) => {
    const nearest = enclosingChain(model, c.id, byType).find((a) => decomposition.partIds.has(a));
    if (nearest === undefined || !decomposition.systemIds.has(nearest)) return false;
    return decomposition.systemIds.size === 1 || enclosedBy(model, c.id, byType, (id) => decomposition.systemIds.has(id)).has(decomposition.systemPart.id);
  });
}

/* ───────────────────────── derivation and refinement ─────────────────────── */

/**
 * One parent requirement and the requirements the file DERIVES from it (or that
 * REFINE it), read with the orientation the mapper actually stores.
 *
 * THE ORIENTATION IS MEASURED, NOT ASSUMED, and the two families store it the
 * opposite way round — which is the whole reason this is one function with a
 * `via` rather than two copies of one rule:
 *
 *  - `derive requirement D from R;` maps to `Derive` with **source = R** (the
 *    original) and **target = D** (the derived), so `Contract.derivedFrom` on
 *    `D` names `R`. The parent is what a child POINTS AT.
 *  - `refine requirement X by Y;` maps to `Refine` with **source = Y** (the
 *    element doing the refining) and **target = X**, uniform with `satisfy`
 *    (`mapRequirementRelation`: the referenced element is the source and the
 *    requirement is the target). So `Contract.refinedBy` on `X` names `Y`, and
 *    the parent is what a child IS POINTED AT BY.
 *
 * Getting that backwards would not fail loudly: it would check the mirror
 * obligations and report "refines" for a chain written the other way up, which
 * is why the corpus pins the reversed direction as a refutation.
 */
interface Derivation {
  via: 'derive' | 'refine';
  /** R — the requirement being refined toward. */
  parent: Contract;
  /** The D's — the requirements the file writes down from it. */
  children: Contract[];
}

/**
 * Group the contracts into derivation chains, one parent at a time.
 *
 * THE EDGES THIS LANE CANNOT READ ARE COUNTED, NOT DISCARDED. A
 * `derive requirement Child from rig;` names a part on its other end, so it
 * states no obligation over two contracts and produces no group — and a run
 * that reported only the groups would then tell a reader "this model states no
 * `derive` chain at all", which is false about a file that plainly writes one.
 * They come back beside the groups so the sentence can be true.
 */
function derivationsOf(
  contracts: readonly Contract[],
  elementId: ElementId | undefined,
  via: 'derive' | 'refine',
): { groups: Derivation[]; unread: number } {
  const byId = new Map<ElementId, Contract>(contracts.map((c) => [c.id, c]));
  const out: Derivation[] = [];
  let unread = 0;
  if (via === 'derive') {
    for (const candidate of contracts) {
      for (const ref of candidate.derivedFrom) {
        if (!byId.has(ref.id) || ref.id === candidate.id) unread += 1;
      }
    }
  }
  for (const parent of contracts) {
    const children: Contract[] = [];
    if (via === 'derive') {
      // Every contract that names THIS one as what it was derived from.
      for (const candidate of contracts) {
        if (candidate.id === parent.id) continue;
        if (candidate.derivedFrom.some((r) => r.id === parent.id)) children.push(candidate);
      }
    } else {
      for (const ref of parent.refinedBy) {
        const child = byId.get(ref.id);
        // A `refine … by` whose target is not a contract at all — a part, a
        // case — states no obligation this lane can check, and inventing one
        // from an element with no `assume`/`require` would answer about a
        // contract the file does not have.
        if (child && child.id !== parent.id) children.push(child);
        else unread += 1;
      }
    }
    if (children.length === 0) continue;
    if (
      elementId !== undefined &&
      elementId !== parent.id &&
      !children.some((c) => c.id === elementId)
    ) {
      continue;
    }
    out.push({ via, parent, children });
  }
  return { groups: out, unread };
}

/**
 * Judge one derivation chain: the derived set assumes no more, and together it
 * entails what the parent promised.
 *
 * THE TWO OBLIGATIONS, from §3.6, over the measured orientation:
 *
 *  - **assumption**, per derived requirement *D*: `A_R ∧ γ ⊨ A_D`. A derived
 *    requirement that assumes MORE than its parent applies in fewer situations
 *    than the parent's guarantee is claimed in, so discharging the parent by
 *    discharging the children would leave the gap unproved. This is the row the
 *    plan's own case pins: "a derived requirement with a stronger assumption
 *    does not refine, with a witness".
 *  - **composition**: `A_R ∧ ⋀ nf(C_D) ∧ γ ⊨ G_R`. The children, in normal
 *    form, entail the parent's guarantee. Normal form for the same reason as in
 *    a composition group — with bare guarantees the check is unsound under
 *    mutual support — and `nf(C_D) = ¬A_D ∨ G_D` is the form §3.6 writes as
 *    `nf(G_D)` in shorthand: the conjunct is the child CONTRACT's normal form,
 *    which is what makes the pair of obligations sound together.
 *
 * Step (0) runs first here too. A parent assumption that contradicts the
 * children's normal forms entails both obligations for free, and "derivation
 * refines" over a contradiction is the same false verdict §3.6's step (0)
 * exists to prevent one level down.
 */
async function judgeDerivation(input: DerivationInput): Promise<RefinementGroup> {
  const rollup = new ClassRollup('refine', input.rollup);
  const group = await judgeDerivationInner({ ...input, rollup });
  return attachClasses(group, rollup.statement({ scope: 'group', basis: solverBasisOf(group), z3: input.backend.version }));
}

interface DerivationInput {
  model: Model;
  derivation: Derivation;
  prepared: Prepared;
  connectionsAsEqualities: boolean;
  backend: Z3Backend;
  timeoutMs: number | undefined;
  /** The run's roll-up of what was sent: a group's own rolls into it ({@link judgeDerivation}). */
  rollup: ClassRollup;
}

/** The judgement of {@link judgeDerivation}, byte for byte; its constraint class is read from `input.rollup` by the wrapper. */
async function judgeDerivationInner(input: DerivationInput): Promise<RefinementGroup> {
  const { derivation, prepared, connectionsAsEqualities } = input;
  const stated = [derivation.parent, ...derivation.children].map((c) => encodeContract(c, null, prepared.rows));
  const { model } = input;
  // Of any one that is of the subject's type.
  const subjects = [...new Set(stated.flatMap((c) => c.contract.subject?.typeId ?? []))];
  const names = new Set(subjects.map((id) => effectiveQualifiedName(model, id)));
  const kinds = new Set(subjects.flatMap((id) => [...kindsOf(model, model.require(id))]));
  const wired = saidOfOwn(model, prepared.gamma.encoded, kinds).map((g): StatedGamma => ({ g, rebase: (name) => name }));
  // What they are about is itself what is made, with all its parts.
  const isMade = (place: string): boolean => [...names].some((n) => place === n || place.startsWith(`${n}::`));
  const root = subjects.length === 1 ? model.get(subjects[0]!) : undefined;
  const at = [...names][0] ?? '';
  const chain = (alike: readonly (readonly string[])[] = []): ReadGroup => {
    const scope = root && { root, at, facts: prepared.facts, told: () => () => true };
    const each = scope && saidOfEach(model, scope, stated, wired);
    // What holds what it speaks of may join its values too.
    const around = (of: Stated): StatedGamma[] => [...wired, ...gammaAround(model, prepared, of)];
    const all = each === undefined ? readWithFacts(model, prepared, stated, around, false, undefined, isMade) : readWithFacts(model, prepared, [...each.contracts, ...each.again.map((a) => a.contract)], (of) => {
      const gamma = each.gamma(around(of));
      return [...gamma, ...alikeRows(model, scope!, alike, [...clausesOf([...each.contracts, ...each.again.map((a) => a.contract)]), ...gamma.map(({ g }) => g.row)], of.facts)];
    }, false, each.facts, isMade);
    const contracts = each === undefined ? all.contracts : withAgain(all.contracts, stated.length, each.again.map((a) => a.of));
    const [system, ...components] = contracts as [EncodedContract, ...EncodedContract[]];
    const facts = sortFacts(model, prepared, { ...all, contracts }, { isSystem: (place) => names.has(place), isMade, promised: components, asked: contracts });
    return { system, components, gamma: gammaFor(all.gamma, contracts, facts?.sure ?? []), facts, misread: [] };
  };
  const read = chain();
  const { system: parent, components: children, gamma: groupGamma, facts } = read;
  const said = new Set(readNames([...clausesOf([parent, ...children]), ...groupGamma.rows.map((g) => g.row)]).map((n) => n.name));
  // A chain says of a part what its requirements do.
  const held = (of: Asked, question: Goal): Promise<Asked> => (root === undefined ? Promise.resolve(of) : standing(model, run, { root, at, facts: prepared.facts, told: () => (place, value) => said.has(`${place}::${value}`) }, chain, read, of, question));
  const gammaEdges = groupGamma.edges;
  // A DERIVATION IS NOT ABOUT WIRING. `notEncoded` is attributed to the
  // decomposition a connector sits in, and a `derive` edge sits in no
  // decomposition at all — so this group lists none rather than borrowing
  // another group's connectors to pad its census.
  const census = `${gammaSentence(gammaEdges, [], connectionsAsEqualities)}${factSentence(facts)} (a derivation chain, not a wiring question)`;
  const word = derivation.via === 'derive' ? 'derived' : 'refining';
  const refused = [
    ...parent.refused,
    ...children.flatMap((c) => c.refused),
    ...prepared.gamma.refused,
  ];
  // What this group left out is context refused, whether or not a script gets as far as being sent.
  input.rollup.guard((r) => r.refuse(refusedClassesOf(input.model, [parent, ...children], prepared.gamma)));
  if (children.some((c) => c.hasRefusedAssumption)) input.rollup.markPartial();
  const gammaRows = groupGamma.rows.map((g) => g.row);

  const base = {
    via: derivation.via,
    system: contractRef(derivation.parent),
    shortId: derivation.parent.shortId,
    subject: derivation.parent.subject,
    part: null,
    components: derivation.children.map((c) => ({
      contract: contractRef(c),
      shortId: c.shortId,
      part: null,
    })),
    obligations: [] as RefinementObligation[],
    gamma: gammaEdges,
    ...factsStated(facts),
    notEncoded: [] as UnencodedConnection[],
    refused,
    vacuityCore: [] as string[],
    fragment: 'qf-lra' as Fragment,
    logic: '',
    checks: 0,
  };

  // A PARENT WITH A REFUSED CLAUSE IS NOT THE PARENT THE FILE STATES, in either
  // half: `G_R` is the goal of the composition obligation, where a dropped
  // conjunct weakens it, and `A_R` is asserted as a plain premise of both
  // obligations, where a dropped conjunct weakens the premise set and can
  // produce a REFUTATION the file does not deserve. One is a proof bought
  // cheaply and the other is a false alarm, so nothing is claimed either way.
  if (parent.hasRefusal || parent.nf === null) {
    return {
      ...base,
      outcome: 'inconclusive',
      code: REFINEMENT_UNDECIDED_CODE,
      detail:
        (parent.nf === null
          ? `\`${derivation.parent.qualifiedName}\` states no guarantee this lane encodes, so there is ` +
            `nothing for its ${word} requirement(s) to entail`
          : `a gate refused ${parent.refused.length} clause(s) of \`${derivation.parent.qualifiedName}\`, ` +
            `and neither half of a derivation obligation survives a missing conjunct — the goal would be ` +
            `weaker and the premise set would be too, so nothing is claimed ` +
            `(${parent.refused.map((r) => `${r.qualifiedName}: ${reasonOf(r)}`).join('; ')})`) +
        `. ${census}`,
    };
  }

  // A CHILD WHOSE `A_D` LOST A CONJUNCT IS NOT A PREMISE — and the test is the
  // one {@link judgeGroup} applies to a component, for the same reason and with
  // the same asymmetry. Reading it as "any refusal" instead cost a real
  // verdict: a child that lost a conjunct of its GUARANTEE has an `nf` that is
  // WEAKER than the file's ({@link encodeContract}: `¬A ∨ (g₁ ∧ g₂)` entails
  // `¬A ∨ g₁`), so asserting the smaller form proves obligation (2) from LESS
  // than the model states — sound, and merely harder. Withholding it instead
  // shrank the premise set below the file's and published a REFUTATION at exit
  // 1, with a confirmed witness at a design the withheld child forbids. A
  // refused `assume` is the other direction and is still fatal: `¬a₁` entails
  // `¬a₁ ∨ ¬a₂`, so the smaller form is an axiom the model does not contain.
  const withheld = children.filter((c) => c.hasRefusedAssumption);
  const premises = children
    .filter((c) => !c.hasRefusedAssumption)
    .map((c) => ({ contract: c, term: c.nf }))
    .filter((p): p is { contract: EncodedContract; term: string } => p.term !== null);
  // What every published obligation is held to ({@link guarded}). A withheld
  // child is this function's own rule below, so only γ is passed here.
  const guard = {
    untold: () => untoldAmong(model, prepared.facts, names),
    refusedGamma: refusedGammaIn(
      prepared.gamma,
      reachedOfScript([parent, ...premises.map((p) => p.contract)], [...groupGamma.rows, ...(facts?.sure ?? [])]),
    ),
    // A child whose `require` lost a conjunct is asserted, and weaker than the file states it.
    withheld: withheldIn(
      children.filter((c) => c.hasRefusal && !c.hasRefusedAssumption),
      reachedOfScript([parent, ...premises.map((p) => p.contract)], [...groupGamma.rows, ...(facts?.sure ?? [])]),
    ),
    census,
  };
  const assumed: Held[] = [{ name: `${derivation.parent.qualifiedName}::assume`, contract: parent }];
  const promises: Held[] = premises.map((p) => ({ name: p.contract.contract.qualifiedName, contract: p.contract }));

  const variables = [
    ...parent.vars,
    ...children.flatMap((c) => c.vars),
    ...groupGamma.rows.flatMap((g) => g.row.vars),
  ];
  const nonlinear =
    parent.nonlinear ||
    children.some((c) => c.nonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.nonlinear === true);
  const syntacticNonlinear =
    parent.syntacticNonlinear ||
    children.some((c) => c.syntacticNonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.syntacticNonlinear === true);

  let checks = 0;
  let logic = '';
  let fragment: Fragment = 'qf-lra';
  // `clauses` are the rows the script asserts, for the constraint class of what was sent (a label).
  const run: RunWith = async (assertions, clauses, beside) => {
    const script = scriptOf(assertions, [...variables, ...beside.flatMap((r) => r.vars)], {
      nonlinear: nonlinear || beside.some((r) => r.encoded?.nonlinear === true),
      syntacticNonlinear: syntacticNonlinear || beside.some((r) => r.encoded?.syntacticNonlinear === true),
    });
    logic = script.logic;
    fragment = script.fragment;
    checks += 1;
    sentOver(input.rollup, input.model, script, clauses, [...gammaRows, ...beside]);
    return input.backend.check(script.text, {
      timeoutMs: input.timeoutMs,
      variables: script.symbols,
    });
  };
  // ── step (0): can the parent assumption and the children hold together? ────
  const { outcome: zero, open: unclear } = await askTogether(input.model, run, facts, { assumed, premises: promises, gamma: groupGamma.rows });
  if (unclear !== undefined) {
    return { ...base, checks, logic, fragment, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${unclear}, so nothing is claimed. ${census}` };
  }
  if (zero.status === 'unsat') {
    const core = sortedCore(zero.core);
    return {
      ...base,
      checks,
      logic,
      fragment,
      outcome: 'vacuous',
      code: CONTRACT_SET_VACUOUS_CODE,
      vacuityCore: core,
      detail:
        `vacuous: \`${derivation.parent.qualifiedName}\`’s assumption and the ${word} requirement(s) ` +
        `cannot hold together (core ${core.length > 0 ? core.join(', ') : 'the solver named none'}) — ` +
        `every obligation over them holds for nothing, so none is claimed. ${census}`,
    };
  }
  if (zero.status !== 'sat') {
    return {
      ...base,
      checks,
      logic,
      fragment,
      outcome: 'inconclusive',
      code: zero.status === 'unknown' ? 'verification/timeout' : 'verification/not-evaluable',
      detail:
        zero.status === 'unknown'
          ? `the solver was asked whether this chain can hold together at all and did not answer ` +
            `(${zero.reason || 'unknown'} after ${zero.timeoutMs} ms). Nothing is claimed. ${census}`
          : `the solver refused the script this tool produced: ${zero.reason}. That is a defect in this ` +
            `tool, not in the model. ${census}`,
    };
  }

  const obligations: RefinementObligation[] = [];
  // Step (0)'s `sat`, re-read against the clauses it was answered without.
  const doubt = withoutRefused(zeroDoubt(input.model, rereadPoint(zero), children));

  // ── the assumption obligation, per derived requirement: A_R ∧ γ ⊨ A_D ──────
  for (const child of children) {
    // THE REFUSAL TEST READS THE `assume` HALF ONLY, exactly as obligation (4)
    // does in {@link judgeGroup}: `A_D` is the GOAL of this row, so a refused
    // `assume` leaves a goal weaker than the file's — easier to discharge, the
    // one direction in which a missing relation buys a verdict — while a
    // refused `require` leaves `A_D` untouched and this row answerable.
    if (child.hasRefusedAssumption) {
      obligations.push({
        kind: 'assumption',
        component: contractRef(child.contract),
        part: null,
        outcome: 'undecided',
        code: REFINEMENT_UNDECIDED_CODE,
        detail:
          `${child.contract.assumptions.length} \`assume\` clause(s) of \`${child.contract.qualifiedName}\` ` +
          `were stated and ${child.assumptions.filter((a) => a.encoded).length} of them encoded, so ` +
          `\`A_D\` as built is not the assumption the file states: dropping a conjunct of it weakens the ` +
          `goal of this row, and dropping one from its \`nf\` STRENGTHENS a premise of the composition ` +
          `row. Nothing is claimed about it and its normal form was not asserted. ${census}`,
        witness: [],
        witnessConfirmed: false,
        checks: 0,
      });
      continue;
    }
    if (child.antecedent === null) {
      obligations.push({
        kind: 'assumption',
        component: contractRef(child.contract),
        part: null,
        outcome: 'no-assumption',
        code: null,
        detail:
          `\`${child.contract.qualifiedName}\` assumes nothing, so it cannot assume more than ` +
          `\`${derivation.parent.qualifiedName}\` does and there is no obligation to discharge. ${census}`,
        witness: [],
        witnessConfirmed: false,
        checks: 0,
      });
      continue;
    }
    const before = checks;
    const { outcome, confirm, open, unread } = await held(await askWith(input.model, run, facts, {
      assumed,
      premises: [],
      gamma: groupGamma.rows,
      denied: { name: `${child.contract.qualifiedName}::assume`, contract: child, half: 'assumptions' },
    }), { goal: children.indexOf(child), dropped: new Set(children.keys()) });
    obligations.push(
      obligationRow({
        kind: 'assumption',
        component: contractRef(child.contract),
        part: null,
        outcome,
        open,
        unread,
        checks: checks - before,
        census,
        proved:
          `\`${child.contract.qualifiedName}\` assumes no more than \`${derivation.parent.qualifiedName}\` ` +
          `does (negation unsat), ${census}`,
        refuted:
          `\`${child.contract.qualifiedName}\` assumes MORE than \`${derivation.parent.qualifiedName}\` ` +
          `grants, so it applies where the parent’s guarantee is not in force`,
        code: DERIVATION_NOT_REFINEMENT_CODE,
        confirm,
      }),
    );
    obligations[obligations.length - 1] = guarded(obligations[obligations.length - 1], {
      ...guard,
      zeroDoubt: null,
    });
  }

  // ── the composition obligation: A_R ∧ ⋀ nf(C_D) ∧ γ ⊨ G_R ─────────────────
  if (premises.length === 0) {
    obligations.push({
      kind: 'composition',
      component: null,
      part: null,
      outcome: 'undecided',
      code: REFINEMENT_UNDECIDED_CODE,
      detail:
        `no ${word} requirement of this chain contributes a normal form this lane may assert, so the ` +
        `antecedent is the parent’s assumption alone — and entailing a parent’s guarantee from its own ` +
        `assumption is a claim about that requirement, not about its derivation. ${census}`,
      witness: [],
      witnessConfirmed: false,
      checks: 0,
    });
  } else {
    const before = checks;
    const { outcome, confirm, open, unread } = await held(await askWith(input.model, run, facts, {
      assumed,
      premises: promises,
      gamma: groupGamma.rows,
      denied: { name: `${derivation.parent.qualifiedName}::require`, contract: parent, half: 'guarantees' },
    }), { goal: 'owed' });
    obligations.push(
      obligationRow({
        kind: 'composition',
        component: null,
        part: null,
        outcome,
        open,
        unread,
        checks: checks - before,
        census,
        proved:
          `the ${premises.length} ${word} requirement(s) together entail ` +
          `\`${derivation.parent.qualifiedName}\`’s guarantee (negation unsat), ${census} — in normal form ` +
          `\`nf(C) = ¬A ∨ G\`, so mutual support cannot buy the verdict`,
        refuted:
          `the ${word} requirement(s) do NOT entail \`${derivation.parent.qualifiedName}\`’s guarantee: ` +
          `a design satisfying every one of them breaks the requirement they were written from`,
        code: DERIVATION_NOT_REFINEMENT_CODE,
        confirm,
      }),
    );
    obligations[obligations.length - 1] = guarded(obligations[obligations.length - 1], {
      ...guard,
      zeroDoubt: doubt,
    });
    // A REFUTATION IS NEVER PUBLISHED OVER A PREMISE SET SMALLER THAN THE
    // FILE'S. A child withheld above lost a conjunct of its `A_D`, so its real
    // normal form is one this run never asserted — and the very clause that was
    // dropped may exclude the design point just found. A PROOF under a smaller
    // premise set stays a proof (it used less than the file states); a
    // refutation does not, so this row is downgraded rather than the group
    // being stood down wholesale. The same asymmetry {@link ./engines/smt}
    // applies to a refused axiom in reach of a goal.
    const composition = obligations[obligations.length - 1];
    if (composition.outcome === 'refuted' && withheld.length > 0) {
      obligations[obligations.length - 1] = {
        ...composition,
        outcome: 'undecided',
        code: REFINEMENT_UNDECIDED_CODE,
        detail:
          `a design point breaking \`${derivation.parent.qualifiedName}\`’s guarantee was found under a ` +
          `PARTIAL premise set: ${withheld.length} ${word} requirement(s) ` +
          `(${withheld.map((c) => c.contract.qualifiedName).join(', ')}) had an \`assume\` clause a gate ` +
          `refused and were not asserted, and the very clause that was dropped may exclude this point. ` +
          `A proof under a partial premise set would still be sound; a refutation is not. ${census}`,
      };
    }
  }

  const outcome = outcomeOf(obligations);
  return {
    ...base,
    checks,
    logic,
    fragment,
    obligations,
    outcome,
    code: groupCodeOf(outcome, obligations),
    detail: derivationDetail(outcome, obligations, derivation, premises.length, census, refused) + textAlone(model, outcome, derivation.parent.id),
  };
}

/** The derivation group's sentence, which always carries the census and the family. */
function derivationDetail(
  outcome: RefinementOutcome,
  obligations: readonly RefinementObligation[],
  derivation: Derivation,
  asserted: number,
  census: string,
  refused: readonly RefusedClause[],
): string {
  const discharged = obligations.filter((o) => o.outcome === 'proved').length;
  const open = obligations.filter((o) => o.outcome === 'refuted' || o.outcome === 'undecided').length;
  const family = derivation.via === 'derive' ? 'derivation' : 'refinement';
  const head =
    outcome === 'refined'
      ? `${family} refines: ${discharged} obligation(s) proved over ${asserted} of ${derivation.children.length} ${family === 'derivation' ? 'derived' : 'refining'} requirement(s), ${census}`
      : outcome === 'not-refined'
        ? `${family} does NOT refine: ${open} obligation(s) not discharged over ${derivation.children.length} ${family === 'derivation' ? 'derived' : 'refining'} requirement(s), ${census}`
        : `${family} not decided: ${open} obligation(s) undecided over ${derivation.children.length} ${family === 'derivation' ? 'derived' : 'refining'} requirement(s), ${census}`;
  return (
    `${head}. ` +
    (refused.length === 0
      ? '0 relations refused'
      : `${refused.length} relation(s) refused by a gate and not asserted (${refused
          .map((r) => `${r.qualifiedName}: ${reasonOf(r)}`)
          .join('; ')})`) +
    '. Nothing here is about ordering or time'
  );
}

/* ──────────────────────────────── the run ────────────────────────────────── */

/** Everything a run needs before a solver is involved. */
interface Prepared {
  contracts: Contract[];
  /** The instance each `satisfy` reads its subject at (`satisfy Sub by s.c;`), by the relationship. */
  instances: Map<ElementId, string>;
  rows: Map<ElementId, EncodedRow[]>;
  gamma: Gamma;
  worklist: Obligation[];
  /** What the model states of its values, off the same worklist ({@link FactIndex}). */
  facts: FactIndex;
  /** The reverse typing index {@link enclosingChain} walks, built once. */
  byType: Map<ElementId, ElementId[]>;
}

/**
 * The pure half of a run: read the worklist, encode every clause and build γ.
 *
 * Separated from the deciding half because BOTH halves are needed even when
 * there is no solver. A tool-absent run still has to say which decompositions
 * it did not decide and over how many equalities — "0 obligation(s) on 0
 * decomposition(s)" over a file full of component contracts is a census of
 * nothing dressed as a census of the model, and it is exactly how an absent
 * solver would read as a model with no architecture in it.
 */
function prepare(model: Model, connectionsAsEqualities: boolean, back?: Back): Prepared {
  const worklist = [...askedBack(obligationsOf(model), back, true)];
  const rows = new Map<ElementId, EncodedRow[]>();
  const definitions = sharedDefinitions(model);
  for (const o of worklist) {
    // A requirement read where a `satisfy R by x` binds its subject is filed
    // under R and x ({@link satisfiedBy}); read elsewhere, under its own id.
    // x is the feature the relationship records, as the contract's
    // `satisfiedBy` names it ({@link encodeContract} looks it up so): the
    // satisfaction reads an instance's own redefinition of it (`satisfy R by
    // w.p1`), and filed under that one, its rows were never found, and the
    // contract was read at R's generic rows.
    const satisfied = o.instance?.requirementId !== undefined ? definitions.satisfaction(o.instance.contextId) : undefined;
    const recorded = satisfied ? (model.get(o.instance!.contextId)?.source?.[0] ?? satisfied.satisfier.id) : undefined;
    const id = satisfied ? satisfiedBy(o.instance!.requirementId!, recorded!) : o.requirement?.id;
    // A row whose role is `axiom` is context even inside a requirement body
    // (`assert constraint`), and the synthetic `no-formal-clause` row is not a
    // relation at all: neither is part of what a contract ASSUMES or PROMISES,
    // which is all normal form is built from.
    if (id === undefined || o.role === 'axiom' || o.source === 'none') continue;
    const encoded = encodeRow(withoutDefaults(model, rowOf(o)));
    for (const key of satisfied ? [id, asPromised(id, o.instance!.contextId)] : [id]) {
      const list = rows.get(key);
      if (list) list.push(encoded);
      else rows.set(key, [encoded]);
    }
  }
  // What a requirement inherits or holds is promised with it, and owed with it ({@link wholeContract}).
  const memo: DerivationMemo = new Map();
  const contracts = contractsOf(model).map((c) => {
    const promised = [...rows.keys()].filter((k) => k.startsWith(`${satisfiedBy(c.id, '' as ElementId)}`));
    // A clause that says of an instance what it says of any subject may have no row there: it is read as of any, and never left out.
    const ofAny = rows.get(c.id) ?? [];
    for (const key of promised) {
      const list = rows.get(key)!;
      rows.set(key, [...list, ...ofAny.filter((r) => !list.some((o) => o.row.baseId === r.row.baseId))]);
    }
    const whole = wholeContract(model, c, memo);
    if (whole === undefined) return c;
    const more = whole.rows.map((o) => encodeRow(withoutDefaults(model, rowOf(o))));
    for (const key of [c.id, ...promised]) {
      const list = rows.get(key) ?? [];
      rows.set(key, [...list.filter((r) => !more.some((m) => m.row.baseId === r.row.baseId)), ...more]);
    }
    return whole.contract;
  });
  // What a `satisfy` says in its own body is of the requirement as that part has it, and is not read: nor is the requirement, there.
  const inRequirement = (id: ElementId): boolean => {
    for (let e = model.get(id); e !== undefined; e = e.ownerId === null ? undefined : model.get(e.ownerId)) if (isRequirementElement(e)) return true;
    return false;
  };
  const ofBody = (r: EncodedRow): EncodedRow => {
    // Of a value the requirement has of its own nothing is known there, and the number it has elsewhere is not named for it.
    const row: RelationRow = { ...r.row, vars: r.row.vars.filter((v) => !inRequirement(v.featureId)), encodable: UNREAD_BODY };
    const from = ORIGIN.get(r.row);
    if (from !== undefined) ORIGIN.set(row, from);
    return encodeRow(row);
  };
  for (const s of model.ofKind('Satisfy')) {
    if (!bodySays(model, s)) continue;
    for (const c of contracts.filter((x) => s.target?.includes(x.id) === true)) for (const part of s.source ?? []) {
      const key = satisfiedBy(c.id, part);
      for (const k of [key, asPromised(key, s.id)]) rows.set(k, (rows.get(k) ?? rows.get(c.id) ?? []).map(ofBody));
    }
  }
  const instances = new Map<ElementId, string>();
  for (const s of model.ofKind('Satisfy')) {
    const instance = definitions.satisfaction(s.id) === undefined ? undefined : definitions.subjectInstance(s.id)?.instance;
    if (instance !== undefined) instances.set(s.id, instance);
  }
  const gamma = buildGamma(model, worklist, connectionsAsEqualities);
  return {
    contracts,
    instances,
    rows,
    gamma,
    worklist,
    facts: new FactIndex(model, worklist, gamma.encoded.map((g) => g.row.row.baseId), gamma.encoded.flatMap((g) => g.row.row.vars.map((v) => v.featureId))),
    byType: usagesByType(model),
  };
}

/** Why a requirement is not read where the body of its `satisfy` says something of it. */
const UNREAD_BODY: Refusal = { reason: 'unread-definition', detail: 'what the body of its `satisfy` says is not read' };

/** Is `c` promised or owed by a `satisfy` with such a body? */
const saysMore = (c: EncodedContract): boolean => [...c.assumptions, ...c.guarantees].some((r) => r.row.encodable === UNREAD_BODY);

/** The key {@link prepare} files a requirement read at the part that satisfies it under. */
function satisfiedBy(requirementId: ElementId, partId: ElementId): string {
  return `${requirementId} satisfied by ${partId}`;
}

/** That of the rows it has as one `satisfy` of the two. */
function asPromised(key: string, satisfy: ElementId): string {
  return `${key} as ${satisfy}`;
}

/** The reference shape every row of this report names an element by. */
function refOf(model: Model, el: ElementRecord): ContractRef {
  return {
    id: el.id,
    eClass: el.eClass,
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    // `part :>> boat { … }` has the name of what it redefines.
    qualifiedName: effectiveQualifiedName(model, el.id),
  };
}

/** A contract as this report names it. */
function contractRef(contract: Contract): ContractRef {
  return {
    id: contract.id,
    eClass: contract.eClass,
    ...(contract.declaredName !== undefined ? { declaredName: contract.declaredName } : {}),
    qualifiedName: contract.qualifiedName,
  };
}

/**
 * The families one `--via` asks for, in a fixed order so two runs print alike.
 *
 * `all` is a RUN and never a group: the three families read different edges and
 * answer different questions, so a run over all of them is three sets of groups
 * side by side, each row saying which family it came from — not one merged
 * answer that would have to be read differently depending on where it came from.
 */
function familiesOf(via: RefinementVia): RefinementFamily[] {
  return via === 'all' ? ['composition', 'derive', 'refine'] : [via];
}

/**
 * The census a run with NO SOLVER can still take, with every group undecided.
 *
 * The same shape {@link checkRefinement} returns, so the report above it does
 * not branch: every decomposition is `inconclusive` under the code the caller
 * names, the γ census is real, and nothing was decided — which is exit 2 by
 * {@link RefinementResult} carrying no `refined` group at all.
 */
export function refinementCensus(
  model: Model,
  opts: { elementId?: ElementId; via?: RefinementVia; connectionsAsEqualities?: boolean },
  undecided: { code: string; detail: string },
): RefinementResult {
  const connectionsAsEqualities = opts.connectionsAsEqualities === true;
  const via = opts.via ?? 'composition';
  const prepared = prepare(model, connectionsAsEqualities);
  const groups: RefinementGroup[] = [];
  let unreadEdges = 0;
  // THE FAMILY LOOP IS `familiesOf`, and it is the same loop {@link
  // checkRefinement} runs — deliberately, and not as a tidy-up. A census taken
  // family-by-family in one order and a run taken in another publish the same
  // groups in different places under `--via all`, so a reader comparing a
  // no-solver run against a solved one sees rows move for no reason.
  const derivations = familiesOf(via).flatMap((f) => {
    if (f === 'composition') return [];
    const found = derivationsOf(prepared.contracts, opts.elementId, f);
    unreadEdges += found.unread;
    return found.groups;
  });
  const decompositions = familiesOf(via).includes('composition')
    ? decompositionsOf(model, prepared, opts.elementId)
    : [];
  for (const family of familiesOf(via)) {
    if (family === 'composition') {
      for (const d of decompositions) groups.push(censusDecomposition(model, withoutIdle(model, prepared, d), prepared, connectionsAsEqualities, undecided));
      continue;
    }
    for (const d of derivations.filter((x) => x.via === family)) {
      groups.push(censusDerivation(d, prepared, connectionsAsEqualities, undecided));
    }
  }
  return runResult(groups, {
    via: opts.via ?? 'composition',
    connectionsAsEqualities,
    gamma: prepared.gamma,
    contracts: prepared.contracts.length,
    unreadEdges,
    checks: 0,
    timeoutMs: undefined,
  });
}

/** One derivation chain as an undecided census row. */
function censusDerivation(
  d: Derivation,
  prepared: Prepared,
  connectionsAsEqualities: boolean,
  undecided: { code: string; detail: string },
): RefinementGroup {
  const parent = encodeContract(d.parent, null, prepared.rows);
  const children = d.children.map((c) => encodeContract(c, null, prepared.rows));
  const gamma = gammaFor(prepared.gamma.encoded, [parent, ...children]).edges;
  return {
    via: d.via,
    system: contractRef(d.parent),
    shortId: d.parent.shortId,
    subject: d.parent.subject,
    part: null,
    components: d.children.map((c) => ({
      contract: contractRef(c),
      shortId: c.shortId,
      part: null,
    })),
    outcome: 'inconclusive',
    code: undecided.code,
    detail: `${undecided.detail}. ${gammaSentence(gamma, [], connectionsAsEqualities)}`,
    obligations: [],
    gamma,
    notEncoded: [],
    refused: [
      ...parent.refused,
      ...children.flatMap((c) => c.refused),
      ...prepared.gamma.refused,
    ],
    vacuityCore: [],
    fragment: 'qf-lra',
    logic: '',
    checks: 0,
  };
}

/** The part read at `at`, named so: `aa::p` for `satisfy Top by aa.p;`, whose p is A's, and `aa::p::c`, whose c is S0's. */
const partAt = (model: Model, { part, at }: Pick<Component, 'part' | 'at'>): ContractRef => ({ ...refOf(model, part), ...(at === effectiveQualifiedName(model, part.id) ? {} : { qualifiedName: at, declaredName: splitQualified(at).at(-1)! }) });
const systemPartRef = (model: Model, d: Decomposition): ContractRef => partAt(model, { part: d.systemPart, at: d.at });

/** One decomposition as an undecided census row. */
function censusDecomposition(
  model: Model,
  d: Decomposition,
  prepared: Prepared,
  connectionsAsEqualities: boolean,
  undecided: { code: string; detail: string },
): RefinementGroup {
  const { system: encodedSystem, components: encodedComponents, gamma: { edges: gamma } } = readGroup(model, prepared, d);
  const notEncoded = notEncodedFor(model, prepared.gamma.notEncoded, d, prepared.byType);
  return {
    via: 'composition',
    system: contractRef(d.system),
    shortId: d.system.shortId,
    subject: d.system.subject,
    part: systemPartRef(model, d),
    components: d.components.map((c) => ({
      contract: contractRef(c.contract),
      shortId: c.contract.shortId,
      part: partAt(model, c),
    })),
    outcome: 'inconclusive',
    code: undecided.code,
    detail: `${undecided.detail}. ${gammaSentence(gamma, notEncoded, connectionsAsEqualities)}`,
    obligations: [],
    gamma,
    notEncoded,
    refused: [
      ...encodedSystem.refused,
      ...encodedComponents.flatMap((c) => c.refused),
      ...prepared.gamma.refused,
    ],
    vacuityCore: [],
    fragment: 'qf-lra',
    logic: '',
    checks: 0,
  };
}

/** Assemble the run-level figures from the groups and the γ census. */
function runResult(
  groups: RefinementGroup[],
  ctx: {
    via: RefinementVia;
    connectionsAsEqualities: boolean;
    gamma: Gamma;
    contracts: number;
    unreadEdges: number;
    checks: number;
    timeoutMs: number | undefined;
  },
): RefinementResult {
  const kinds = ctx.gamma.encoded.map((g) => g.edge.kind);
  const refused: RefusedClause[] = [];
  const seen = new Set<ElementId>();
  for (const r of [...groups.flatMap((g) => g.refused), ...ctx.gamma.refused]) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    refused.push(r);
  }
  return {
    groups,
    via: ctx.via,
    connectionsAsEqualities: ctx.connectionsAsEqualities,
    bindEqualities: kinds.filter((k) => k === 'bind').length,
    itemFlows: kinds.filter((k) => k === 'flow').length,
    connectionEqualities: kinds.filter((k) => k === 'connection').length,
    notEncoded: ctx.gamma.notEncoded,
    refused,
    contracts: ctx.contracts,
    unreadEdges: ctx.unreadEdges,
    checks: ctx.checks,
    timeoutMs: ctx.timeoutMs,
  };
}

/**
 * The γ census every verdict line in this command carries.
 *
 * §3.6's own verdict vocabulary is "over 4 sub-contracts, 6 bind equalities and
 * 2 item flows; 9 connections not encoded as equalities", and it is composed
 * HERE so a renderer cannot print half of it. The opt-in is named in the same
 * sentence, because a reader who cannot see it has been handed the OCRA reading
 * of their model under this tool's name.
 */
function gammaSentence(
  gamma: readonly GammaEdge[],
  notEncoded: readonly UnencodedConnection[],
  connectionsAsEqualities: boolean,
): string {
  const binds = gamma.filter((g) => g.kind === 'bind').length;
  const flows = gamma.filter((g) => g.kind === 'flow').length;
  const connections = gamma.filter((g) => g.kind === 'connection').length;
  return (
    `${binds} bind equalit${binds === 1 ? 'y' : 'ies'} and ${flowsCounted(flows)}` +
    (connectionsAsEqualities
      ? `, plus ${connections} connection equalit${connections === 1 ? 'y' : 'ies'} — ${CONNECTIONS_AS_EQUALITIES_NOTE}` +
        // The opt-in does NOT empty this list: it reads `connect`, and an
        // `allocate` or an interface stays refused under it. A verdict line
        // that hid the remainder would say the whole wiring had been read.
        (notEncoded.length > 0
          ? `; ${notEncoded.length} connector(s) still not encoded as equalities, because the opt-in reads \`connect\` only`
          : '')
      : `; ${notEncoded.length} connection(s) not encoded as equalities`)
  );
}

/**
 * Decide whether the component contracts entail the system contract.
 *
 * Asynchronous only because the solver is. Everything else is a pure function
 * of the model and the options.
 */
export async function checkRefinement(
  model: Model,
  opts: RefinementOptions,
): Promise<RefinementResult> {
  const found = await checkRefinementOnce(model, opts);
  // What reads something that is said of another part alone is asked again without that, and with all of it ({@link ./asked-back}).
  const isOpen = (g: RefinementGroup): boolean => g.outcome === 'inconclusive' && g.refused.length > 0;
  const held = found.groups.some(isOpen) ? new Map(obligationsOf(model).flatMap((r) => (r.apart?.isHeld === true ? [[r.element.id, r.apart.note] as const] : []))) : new Map<string, string>();
  const saidIn = (g: RefinementGroup): string => (isOpen(g) ? [...new Set(g.refused.flatMap((r) => held.get(r.id) ?? []))].join(', ') : '');
  if (held.size === 0 || !found.groups.some((g) => saidIn(g) !== '')) return found;
  const keyOf = (g: RefinementGroup): string => [g.via, g.system.id, g.part?.qualifiedName ?? '', ...g.components.map((c) => c.contract.id)].join(' ');
  const [without, all] = [await checkRefinementOnce(model, opts, 'without'), await checkRefinementOnce(model, opts, 'all')];
  const [less, more] = [without, all].map((x) => new Map(x.groups.map((g) => [keyOf(g), g])));
  const groups = found.groups.map((g) => {
    const its = saidIn(g) === '' ? undefined : counts(less!.get(keyOf(g)), more!.get(keyOf(g)), (x) => x.outcome === 'refined' || x.outcome === 'vacuous', (a, b) => a.outcome === b.outcome);
    return its === undefined || its.outcome === 'inconclusive' ? g : keepClasses({ ...its, detail: `${its.detail}. ${saidIn(g)}` }, its);
  });
  return keepClasses({ ...found, groups, checks: found.checks + without.checks + all.checks }, all);
}
async function checkRefinementOnce(model: Model, opts: RefinementOptions, back?: Back): Promise<RefinementResult> {
  const connectionsAsEqualities = opts.connectionsAsEqualities === true;
  const via = opts.via ?? 'composition';
  const prepared = prepare(model, connectionsAsEqualities, back);
  const groups: RefinementGroup[] = [];
  let checks = 0;
  let unreadEdges = 0;
  // WHAT WAS SENT, over the whole run, beside each group's own (a label: nothing below branches on it).
  const run = new ClassRollup('refine');
  for (const family of familiesOf(via)) {
    if (family === 'composition') {
      for (const d of decompositionsOf(model, prepared, opts.elementId)) {
        const judge = (of: Decomposition): Promise<RefinementGroup> =>
          judgeGroup({ model, decomposition: withoutIdle(model, prepared, of), prepared, connectionsAsEqualities, backend: opts.backend, timeoutMs: opts.timeoutMs, rollup: run });
        const group = await judge(d);
        checks += group.checks;
        const other = looseOf(d).length === 0 ? undefined : await judge(withLoose(d));
        checks += other?.checks ?? 0;
        groups.push(
          other === undefined || other.outcome === group.outcome
            ? group
            : { ...group, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${spellingSentence(model, looseOf(d))}. ${gammaSentence(group.gamma, group.notEncoded, connectionsAsEqualities)}`, obligations: [] },
        );
      }
      continue;
    }
    const found = derivationsOf(prepared.contracts, opts.elementId, family);
    unreadEdges += found.unread;
    for (const d of found.groups) {
      const group = await judgeDerivation({
        model,
        derivation: d,
        prepared,
        connectionsAsEqualities,
        backend: opts.backend,
        timeoutMs: opts.timeoutMs,
        rollup: run,
      });
      checks += group.checks;
      groups.push(group);
    }
  }
  return attachClasses(
    runResult(groups, {
      via,
      connectionsAsEqualities,
      gamma: prepared.gamma,
      contracts: prepared.contracts.length,
      unreadEdges,
      checks,
      timeoutMs: opts.timeoutMs,
    }),
    run.statement({ scope: 'run', basis: groups.some((g) => g.outcome !== 'inconclusive') ? 'solver' : 'none', z3: opts.backend.version }),
  );
}

interface JudgeInput {
  model: Model;
  decomposition: Decomposition;
  /** Of the system without the parts it can be built without ({@link missingParts}). */
  without?: boolean;
  prepared: Prepared;
  connectionsAsEqualities: boolean;
  backend: Z3Backend;
  timeoutMs: number | undefined;
  /** The run's roll-up of what was sent: a group's own rolls into it ({@link judgeGroup}). */
  rollup: ClassRollup;
}

/** One script, and the labels it gave each assertion. */
function scriptOf(
  assertions: readonly ScriptAssertion[],
  variables: readonly EncodeVariable[],
  flags: { nonlinear: boolean; syntacticNonlinear: boolean },
): { text: string; logic: string; fragment: Fragment; symbols: string[]; labels: string[]; scriptClass: () => ScriptClass } {
  const seen = new Set<string>();
  const declared: EncodeVariable[] = [];
  for (const v of variables) {
    if (seen.has(v.qualifiedName)) continue;
    seen.add(v.qualifiedName);
    declared.push(v);
  }
  const script = encodeScript({
    variables: declared,
    assertions,
    nonlinear: flags.nonlinear,
    syntacticNonlinear: flags.syntacticNonlinear,
  });
  return {
    text: script.text,
    logic: script.logic,
    fragment: script.fragment,
    symbols: script.symbols,
    labels: script.labels,
    scriptClass: () => scriptClassOf(script.shape, script.logic, new Map(declared.map((v) => [v.qualifiedName, v.sort] as const))),
  };
}

/**
 * Judge one decomposition: step (0), obligation (3), then obligation (4) per
 * component.
 *
 * THE ORDER IS THE CONTRACT. Step (0) runs first and its `unsat` stops
 * everything: an architecture whose sub-contracts, connections and system
 * assumption cannot hold together entails every obligation for free, and
 * printing "obligation (3) proved" over it is the exact failure §3.6 step (0)
 * exists to prevent. A group is `refined` only when step (0) answered `sat`,
 * obligation (3) was proved, and every component assumption was discharged —
 * "never say `refined` while any obligation is undecided" is the same rule, and
 * it is enforced by {@link outcomeOf} rather than by whoever reads the rows.
 */
async function judgeGroup(input: JudgeInput): Promise<RefinementGroup> {
  const rollup = new ClassRollup('refine', input.rollup);
  const group = await judgeGroupInner({ ...input, rollup });
  return attachClasses(group, rollup.statement({ scope: 'group', basis: solverBasisOf(group), z3: input.backend.version }));
}

/** z3 decided a group where any of its obligations (or its vacuity check) came from an answer. */
const solverBasisOf = (g: RefinementGroup): 'solver' | 'none' => (g.outcome === 'inconclusive' && g.obligations.every((o) => o.outcome === 'undecided' || o.outcome === 'no-assumption') ? 'none' : 'solver');

/**
 * The judgement of {@link judgeGroup}, byte for byte. The group's constraint class is read from `input.rollup`
 * by its wrapper: a label, which nothing here branches on.
 */
async function judgeGroupInner(input: JudgeInput): Promise<RefinementGroup> {
  const { model, decomposition, prepared, connectionsAsEqualities } = input;
  const systemPart = systemPartRef(model, decomposition);
  const read = readGroup(model, prepared, decomposition, input.without);
  const { system, components, gamma: groupGamma, facts, misread } = read;
  const scope = scopeOf(model, prepared, decomposition);
  const reread = (alike: readonly (readonly string[])[]): ReadGroup => readGroup(model, prepared, decomposition, false, alike);
  const gammaEdges = groupGamma.edges;
  const notEncoded = notEncodedFor(
    model,
    prepared.gamma.notEncoded,
    decomposition,
    prepared.byType,
  );
  const census = `${gammaSentence(gammaEdges, notEncoded, connectionsAsEqualities)}${factSentence(facts)}${onesSentence(decomposition)}`;
  const refused = [
    ...system.refused,
    ...components.flatMap((c) => c.refused),
    ...prepared.gamma.refused,
  ];
  // What this group left out is context refused, whether or not a script gets as far as being sent.
  input.rollup.guard((r) => r.refuse(refusedClassesOf(model, [system, ...components], prepared.gamma)));
  if (notEncoded.length > 0 || components.some((c) => c.hasRefusedAssumption)) input.rollup.markPartial();
  const gammaRows = groupGamma.rows.map((g) => g.row);

  const base = {
    via: 'composition' as const,
    system: contractRef(decomposition.system),
    shortId: decomposition.system.shortId,
    subject: decomposition.system.subject,
    part: systemPart,
    components: decomposition.components.map((c) => ({
      contract: contractRef(c.contract),
      shortId: c.contract.shortId,
      part: partAt(model, c),
    })),
    obligations: [] as RefinementObligation[],
    gamma: gammaEdges,
    ...factsStated(facts),
    notEncoded,
    refused,
    vacuityCore: [] as string[],
    fragment: 'qf-lra' as Fragment,
    logic: '',
    checks: 0,
  };

  // A GOAL WITH A REFUSED CONJUNCT IS NOT THE GOAL THE FILE STATES. Dropping it
  // would weaken `nf(C)`, and a weaker goal is easier to entail — the one
  // direction in which a missing relation buys a verdict rather than costing
  // one. So the whole group stands down, with the refusal named.
  if (system.hasRefusal || system.nf === null) {
    return {
      ...base,
      outcome: 'inconclusive',
      code: REFINEMENT_UNDECIDED_CODE,
      detail:
        (system.nf === null && system.refused.length === 0
          ? `the system contract states no guarantee this lane encodes, so there is no \`nf(C)\` to entail: ` +
            `a refinement question needs something to refine TO`
          : `a gate refused ${system.refused.length} clause(s) of the system contract, and dropping a ` +
            `conjunct of \`nf(C)\` would weaken the very goal being proved — so nothing is claimed ` +
            `about this decomposition (${system.refused.map((r) => `${r.qualifiedName}: ${reasonOf(r)}`).join('; ')})`) +
        `. ${census}`,
    };
  }
  // A SUB-CONTRACT READ OVER ANOTHER INSTANCE than the system reads is no
  // premise about the system's ({@link readGroup}).
  if (misread.length > 0) {
    return { ...base, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${misreadSentence(misread)}. ${census}` };
  }
  // Nor is one stated of a TYPE a premise about the parts the wiring and the system speak of ({@link typeReadComponents}).
  const byType = typeReadComponents(model, system, components, prepared.gamma);
  if (byType.length > 0) {
    return { ...base, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${typeReadSentence(byType)}. ${census}` };
  }

  // A COMPONENT WHOSE `A` LOST A CONJUNCT IS NOT A PREMISE. Its `nf` as built
  // is STRONGER than the normal form the file states (`¬a₁` entails
  // `¬a₁ ∨ ¬a₂`, and with every `assume` gone it collapses to a bare `G`), so
  // asserting it would prove obligation (3) from an axiom the model does not
  // contain — the one direction in which a refused relation buys a verdict.
  // The only sound premise for a normal form with an unknown conjunct of A is
  // ⊤, which is to say: leave it out. Its own obligation (4) is filed undecided
  // below, so the group can never come back `refined` on the strength of the
  // siblings alone.
  const premises = components
    .filter((c) => !c.hasRefusedAssumption)
    .map((c) => ({ contract: c, term: c.nf }))
    .filter((p): p is { contract: EncodedContract; term: string } => p.term !== null);
  // What every published obligation is held to ({@link guarded}): the refused
  // γ edges and withheld contracts that reach what this group asserts.
  const reached = reachedOfScript([system, ...premises.map((p) => p.contract)], [...groupGamma.rows, ...(facts?.sure ?? [])]);
  const guard = {
    untold: () => untold(model, scope.facts, scope.at),
    refusedGamma: refusedGammaIn(prepared.gamma, reached),
    // One whose `assume` lost a conjunct is no premise; one whose `require` did is a weaker one than the file states.
    // A proof stands on either set; a counterexample may break the very clause that was dropped.
    withheld: withheldIn(
      components.filter((c) => c.hasRefusal || c.hasRefusedAssumption),
      reached,
    ),
    census,
  };

  // AN EMPTY PREMISE SET IS NOT A REFINEMENT. `⊤ ∧ γ ⊨ nf(C)` is a claim about
  // the system contract standing alone, and calling it "refined" would say the
  // components entail something they never mentioned.
  if (components.length === 0) {
    return {
      ...base,
      outcome: 'inconclusive',
      code: REFINEMENT_UNDECIDED_CODE,
      detail: `no part of \`${systemPart.qualifiedName}\` satisfies a contract, so what it is made of promises nothing the system contract could follow from. ${census}`,
    };
  }
  if (premises.length === 0) {
    return {
      ...base,
      outcome: 'inconclusive',
      code: REFINEMENT_UNDECIDED_CODE,
      detail:
        `no sub-contract of this decomposition contributes a normal form this lane may assert — ` +
        `${components.filter((c) => c.hasRefusedAssumption && !saysMore(c)).length} of ${components.length} had an ` +
        `\`assume\` clause a gate refused, which is not a premise, ` +
        `${components.some(saysMore) ? `${components.filter(saysMore).length} a \`satisfy\` with a body that is not read, ` : ''}` +
        `${components.filter((c) => c.hasRefusal && !c.hasRefusedAssumption).length} a \`require\` clause refused ` +
        `(${[...new Set(components.flatMap((c) => c.refused.map(reasonOf)))].join(', ') || 'none'}), and the rest state no guarantee ` +
        `this lane encodes. The antecedent of obligation (3) is therefore empty, and entailing a ` +
        `system contract from nothing is a claim about that contract alone and not about its ` +
        `decomposition. ${census}`,
    };
  }

  const variables = [
    ...system.vars,
    ...components.flatMap((c) => c.vars),
    ...groupGamma.rows.flatMap((g) => g.row.vars),
  ];
  const nonlinear =
    system.nonlinear ||
    components.some((c) => c.nonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.nonlinear === true);
  const syntacticNonlinear =
    system.syntacticNonlinear ||
    components.some((c) => c.syntacticNonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.syntacticNonlinear === true);

  const assumed: Held[] = [{ name: `${decomposition.system.qualifiedName}::assume`, contract: system }];
  const promises: Held[] = premises.map((p) => ({ name: premiseName(p.contract, components), contract: p.contract }));

  let checks = 0;
  let logic = '';
  let fragment: Fragment = 'qf-lra';
  // `clauses` are the rows the script asserts, for the constraint class of what was sent (a label).
  const run: RunWith = async (assertions, clauses, beside) => {
    const script = scriptOf(assertions, [...variables, ...beside.flatMap((r) => r.vars)], {
      nonlinear: nonlinear || beside.some((r) => r.encoded?.nonlinear === true),
      syntacticNonlinear: syntacticNonlinear || beside.some((r) => r.encoded?.syntacticNonlinear === true),
    });
    logic = script.logic;
    fragment = script.fragment;
    checks += 1;
    sentOver(input.rollup, model, script, clauses, [...gammaRows, ...beside]);
    return input.backend.check(script.text, {
      timeoutMs: input.timeoutMs,
      variables: script.symbols,
    });
  };
  // ── step (0): can any implementation satisfy A ∧ ⋀ nf(C′) ∧ γ at all? ──────
  const { outcome: zero, open: unclear, unless } = await askTogether(model, run, facts, { assumed, premises: promises, gamma: groupGamma.rows });
  // That they cannot; where a part that may be absent is left out, they may.
  const clash = zero.status === 'unsat' ? zero : unless;
  // And where they can: can the whole be built that this is a part of, with what is promised of all its other parts? So it is asked
  // where they cannot and one of them may be missing, for then it may be built without that one.
  const without = clash !== undefined ? missingParts(model, decomposition, read, [system, ...components]) : [];
  const asked: StepZero = (input.without !== true && ((zero.status === 'sat' && unclear === undefined) || without.length > 0)
    ? await askBuilt(model, run, prepared, decomposition, read, without.length > 0, { name: `${decomposition.system.qualifiedName}::assume`, words: 'the system assumption' })
    : undefined) ?? { outcome: zero, of: 'the sub-contracts, the connections and the system assumption', whole: false, doubt: null };
  // What the same is of a system without the parts it can be built without, where what it owes does not speak of them: what is proved
  // there holds with them too, and a counterexample is one of it. Asked once: that system has none of them, and leaves out no more.
  const owedOf = (): boolean => missingParts(model, decomposition, { ...read, components: [], gamma: { ...groupGamma, rows: [] } }, [system]).length > 0;
  const ofThoseWithout = async (): Promise<RefinementGroup | undefined> => {
    const less = input.without === true || owedOf() ? undefined : await judgeGroupInner({ ...input, without: true });
    checks += less?.checks ?? 0;
    return less;
  };
  if ((without.length === 0 && unclear !== undefined) || asked.open !== undefined) {
    return { ...base, checks, logic, fragment, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${asked.open ?? unclear}, so nothing is claimed. ${census}` };
  }
  if (without.length > 0 && asked.outcome.status === 'sat') {
    const why = cannotBeWithout(clash!, 'the sub-contracts, the connections and the system assumption', without);
    const less = await ofThoseWithout();
    if (less !== undefined && less.outcome !== 'inconclusive') return { ...less, checks, detail: `${why}. Of that one: ${less.detail}` };
    return { ...base, checks, logic, fragment, outcome: 'inconclusive', code: REFINEMENT_UNDECIDED_CODE, detail: `${why}, and nothing is claimed of it. ${census}` };
  }
  if (asked.outcome.status === 'unsat') {
    const core = sortedCore(asked.outcome.core);
    return {
      ...base,
      checks,
      logic,
      fragment,
      outcome: 'vacuous',
      code: CONTRACT_SET_VACUOUS_CODE,
      vacuityCore: core,
      detail:
        `vacuous: ${clashing(core, asked.of)} cannot hold together ` +
        `(core ${core.length > 0 ? core.join(', ') : 'the solver named none'}) — ` +
        `${asked.whole ? 'there is no such system, and every refinement obligation over a part of it' : 'every refinement obligation over them'} holds for nothing, so none is claimed. ${census}`,
    };
  }
  if (asked.outcome.status !== 'sat') {
    return {
      ...base,
      checks,
      logic,
      fragment,
      outcome: 'inconclusive',
      code: asked.outcome.status === 'unknown' ? 'verification/timeout' : 'verification/not-evaluable',
      detail:
        asked.outcome.status === 'unknown'
          ? `the solver was asked whether ${asked.of} ` +
            `can hold together and did not answer (${asked.outcome.reason || 'unknown'} after ${asked.outcome.timeoutMs} ms). ` +
            `Nothing is claimed: an obligation over an antecedent nobody has shown satisfiable is not a ` +
            `proof. ${census}`
          : `the solver refused the script this tool produced: ${asked.outcome.reason}. That is a defect in this ` +
            `tool, not in the model. ${census}`,
    };
  }

  const obligations: RefinementObligation[] = [];
  // Step (0)'s `sat`, re-read against the clauses it was answered without.
  const doubt = withoutRefused(zeroDoubt(model, rereadPoint(zero), components)) ?? asked.doubt;
  // A counterexample is one of a system that can be: where a promise further down is not read, whether there is one is not told.
  const beyond = (outcome: CheckOutcome, open: string | undefined): string | undefined => open ?? (outcome.status === 'sat' && asked.doubt !== null ? `a counterexample was found, and ${asked.doubt}` : undefined);

  // ── obligation (3): ⋀ nf(C′) ∧ γ ⊨ nf(C) ─────────────────────────────────
  {
    const before = checks;
    const { outcome, confirm, open, unread } = await standing(model, run, scope, reread, read, await askWith(model, run, facts, {
      assumed: [],
      premises: promises,
      gamma: groupGamma.rows,
      denied: { name: `${decomposition.system.qualifiedName}::nf`, contract: system, half: 'nf' },
    }), { goal: 'owed' });
    obligations.push(
      obligationRow({
        kind: 'composition',
        component: null,
        part: null,
        outcome,
        open: beyond(outcome, open),
        unread,
        checks: checks - before,
        census,
        aside: (values) => leftAside(model, read, values),
        proved:
          `obligation (3) proved (negation unsat) over ${premises.length} sub-contract(s), ${census}` +
          ` — in normal form \`nf(C) = ¬A ∨ G\`, so mutual support cannot buy the verdict`,
        refuted:
          `obligation (3) refuted: the sub-contracts and the connections admit an implementation that ` +
          `breaks the system contract`,
        code: REFINEMENT_FAILED_CODE,
        confirm,
      }),
    );
    obligations[obligations.length - 1] = guarded(obligations[obligations.length - 1], {
      ...guard,
      zeroDoubt: doubt,
    });
  }

  // ── obligation (4): A ∧ ⋀_{S′≠U} nf(C′) ∧ γ ⊨ A_U, per component ─────────
  for (const component of components) {
    // THE REFUSAL TEST COMES FIRST, and it reads the SOURCE clause count rather
    // than `antecedent === null`. A component all of whose `assume` clauses a
    // gate refused has a null antecedent too, and taking the branch below would
    // publish "this component promises its guarantee unconditionally" — a
    // sentence about a contract the file does not contain — and let the group
    // go green off it. `no-assumption` is only ever the truth when the contract
    // states no assumption at all.
    if (component.hasRefusedAssumption) {
      obligations.push({
        kind: 'assumption',
        component: contractRef(component.contract),
        part: component.part,
        outcome: 'undecided',
        code: REFINEMENT_UNDECIDED_CODE,
        detail: saysMore(component) ? `${UNREAD_BODY.detail}, and it may say what this component assumes: nothing is claimed about it, and its promise was not used. ${census}` :
          `${component.contract.assumptions.length} \`assume\` clause(s) of this component were stated ` +
          `and ${component.assumptions.filter((a) => a.encoded).length} of them encoded, so \`A_U\` as ` +
          `built is not the assumption the file states: dropping a conjunct of \`A_U\` weakens the goal ` +
          `of obligation (4), and dropping one from its \`nf\` STRENGTHENS a premise of obligation (3). ` +
          `Nothing is claimed about this component and its normal form was not asserted. ${census}`,
        witness: [],
        witnessConfirmed: false,
        checks: 0,
      });
      continue;
    }
    if (component.antecedent === null) {
      obligations.push({
        kind: 'assumption',
        component: contractRef(component.contract),
        part: component.part,
        outcome: 'no-assumption',
        code: null,
        detail:
          `no assumption to discharge: this component promises its guarantee unconditionally, so ` +
          `obligation (4) is empty for it. ${census}`,
        witness: [],
        witnessConfirmed: false,
        checks: 0,
      });
      continue;
    }
    const before = checks;
    const { outcome, confirm, open, unread } = await standing(model, run, scope, reread, read, await askWith(model, run, facts, {
      assumed,
      premises: promises.filter((p) => p.contract !== component),
      gamma: groupGamma.rows,
      denied: { name: `${component.contract.qualifiedName}::assume`, contract: component, half: 'assumptions' },
    }), { goal: components.indexOf(component) });
    const unreached = assumptionReach(
      component,
      groupGamma.connected,
      premises.map((p) => p.contract),
    );
    const name = component.part?.declaredName ?? component.contract.qualifiedName;
    obligations.push(
      obligationRow({
        kind: 'assumption',
        component: contractRef(component.contract),
        part: component.part,
        outcome,
        open: beyond(outcome, open),
        unread,
        checks: checks - before,
        census,
        aside: (values) => leftAside(model, read, values),
        proved: `assumption of \`${name}\` discharged by its siblings and the connections (negation unsat), ${census}`,
        refuted:
          `assumption of \`${name}\` not discharged` +
          (unreached.length > 0
            ? `: nothing connects ${unreached.map((u) => `\`${u}\``).join(', ')} — a connection is not an ` +
              `equality unless the model binds it`
            : ': its siblings do not guarantee what it assumes'),
        code: unreached.length > 0 ? UNCONNECTED_ASSUMPTION_CODE : REFINEMENT_FAILED_CODE,
        confirm,
      }),
    );
    obligations[obligations.length - 1] = guarded(obligations[obligations.length - 1], {
      ...guard,
      zeroDoubt: null,
    });
  }

  const outcome = outcomeOf(obligations);
  // A proof that used the promise or the wiring of a part the system may do without holds only where the part is there, unless there is
  // one without it. A counterexample stands: the part may be there.
  const optional = outcome === 'refined' ? missingParts(model, decomposition, read, [system, ...components]) : [];
  const less = optional.length === 0 ? undefined : await ofThoseWithout();
  if (optional.length > 0 && less?.outcome !== 'refined') {
    return {
      ...base,
      checks,
      logic,
      fragment,
      obligations,
      outcome: 'inconclusive',
      code: REFINEMENT_UNDECIDED_CODE,
      detail: `${optionalSentence(missingWords(optional))}. ${census}`,
    };
  }
  return {
    ...base,
    checks,
    logic,
    fragment,
    obligations,
    outcome,
    code: groupCodeOf(outcome, obligations),
    detail: groupDetail(outcome, obligations, premises.length, census, refused) + textAlone(model, outcome, system.contract.id),
  };
}

/**
 * The parts a decomposition stands on that the system may do without (`part k : Mid [0..1];`): one that satisfies a
 * sub-contract, or that an equality of γ goes through, itself or a part that holds it. Each is read as present, so with
 * `flow a.o to k.s; flow k.o to b.s;` a system without its `k` was called refined on the promise `k` makes.
 */
function optionalParts(model: Model, components: readonly EncodedContract[], edges: readonly GammaEdge[], except?: ElementId): string[] {
  const out = new Set<string>();
  const above = (id: ElementId | null | undefined): void => {
    for (let cur = id ?? null; cur !== null; ) {
      const e = model.get(cur);
      if (e === undefined || !isUsage(e.eClass)) return;
      if (e.id !== except && e.eClass !== 'AttributeUsage' && mayBeAbsent(model, e)) out.add(model.qualifiedName(e.id));
      cur = e.ownerId;
    }
  };
  for (const c of components) above(c.part?.id);
  for (const g of edges) for (const end of connectorEndsOf(model, g.id)) above(model.get(end)?.ownerId);
  return [...out].sort();
}

/**
 * The same of a decomposition, by the place each part has in what holds the system: `satisfy R by M::k;` is a promise of the k of every m
 * of S, and S may have no m. What leads to the system asked is there, and what an heir says of a part is so of the heir's. `spoken` are
 * the contracts of which what they speak of counts too: with no k, what is promised of a k says nothing.
 */
function missingParts(model: Model, d: Decomposition, { components, gamma }: ReadGroup, spoken: readonly EncodedContract[]): Missing[] {
  const missing = missingOf(model, d);
  const names = [...components.flatMap((c) => c.at?.place ?? []), ...[...clausesOf(spoken), ...gamma.rows.map((g) => g.row)].flatMap((r) => r.row.vars.map((v) => v.qualifiedName))];
  return [...new Set(names.flatMap((n) => missing(n) ?? []))].sort((a, b) => (a.place < b.place ? -1 : 1));
}

/** Those parts in words, and why there may be none of them. */
const missingWords = (parts: readonly Missing[]): { names: string; may: string; them: string } => {
  const [one, variants] = [parts.length === 1, parts.filter((p) => p.variant).length];
  return {
    names: parts.map((p) => `\`${p.place}\``).join(', '),
    may: variants === 0 ? `${one ? 'its' : 'their'} multiplicity admits none` : variants < parts.length ? 'a system may have none of them' : one ? 'it is one variant of several' : 'they are variants',
    them: one ? 'it' : 'them',
  };
};

/** What cannot hold together, `of`, with parts present that a system can be built without. */
function cannotBeWithout(zero: CheckOutcome, of: string, without: readonly Missing[]): string {
  const { names, may, them } = missingWords(without);
  return `with ${names} present ${of} cannot hold together (core ${sortedCore(zero.core).join(', ') || 'the solver named none'}), and ${may}: a system without ${them} can be built`;
}

/** The sentence a proof that stands on parts that may be absent is withheld with ({@link optionalParts}). */
function optionalSentence({ names, may, them }: ReturnType<typeof missingWords>): string {
  return (
    `every obligation is proved with ${names} present, and ${may}: without ${them} the ` +
    `promise and the wiring this stands on are gone, so nothing is claimed of every system the model admits`
  );
}

/**
 * The sub-contracts satisfied by a DEFINITION whose features the system contract or the connections read at a part of
 * it: `satisfy SnkC by Snk;` reads `Snk::s`, while `bind a.v = k1.s;` equates `Sys::k1::s`. The contract holds of k1
 * too, but this lane asserts it of the type's own symbol alone, so the premises are PARTIAL, as {@link readGroup}
 * says of its case: a counterexample may break the contract at k1, a proof may stand on premises that cannot all hold
 * there, and a cut set may be one only because k1's contract is missing. Each is named with the reading it leaves out.
 */
function typeReadComponents(
  model: Model,
  system: EncodedContract | null,
  components: readonly EncodedContract[],
  gamma: { encoded: readonly EncodedGamma[] },
): string[] {
  const varsOf = (c: EncodedContract) => [...c.assumptions, ...c.guarantees].flatMap((r) => r.row.vars);
  const elsewhere = [...(system === null ? [] : varsOf(system)), ...gamma.encoded.flatMap((g) => g.row.row.vars)];
  const out: string[] = [];
  for (const c of components) {
    if (c.part === null || !c.part.eClass.endsWith('Definition')) continue;
    // Read at a part of the type, it is that part's.
    if (c.at !== undefined && c.at.place !== effectiveQualifiedName(model, c.part.id)) continue;
    const own = new Set<ElementId>(varsOf(c).map((v) => v.featureId));
    const at = elsewhere.find((v) => {
      const f = model.get(v.featureId);
      return f !== undefined && !own.has(f.id) && redefinedClosure(model, f).some((g) => own.has(g.id));
    });
    if (at) out.push(`${c.contract.qualifiedName} is satisfied by the definition \`${c.part.qualifiedName}\`, and the wiring or the system contract reads \`${at.qualifiedName}\``);
  }
  return out;
}

/** The sentence a decomposition with a contract stated of a type stands down with ({@link typeReadComponents}). */
function typeReadSentence(byType: readonly string[]): string {
  return (
    `a sub-contract is stated of a type where the system is wired part by part (${byType.join('; ')}): it holds of each ` +
    `part, and this lane reads it of the type alone, so the premises are PARTIAL and nothing is claimed either ` +
    `way — state it of the part (\`satisfy … by Sys::part;\`)`
  );
}

/**
 * The group's outcome, read off its rows and never off a count of the good ones.
 *
 * "Never say `refined` while any obligation is undecided" (§3.6's MUST-NEVER
 * list) is one line here rather than a rule a renderer has to remember, and the
 * order is the contract: a refutation outranks an undecided row, because it is
 * a decided finding about the model, and an undecided row outranks every proof.
 */
function outcomeOf(obligations: readonly RefinementObligation[]): RefinementOutcome {
  if (obligations.some((o) => o.outcome === 'refuted')) return 'not-refined';
  if (obligations.some((o) => o.outcome === 'undecided')) return 'inconclusive';
  return obligations.some((o) => o.outcome === 'proved') ? 'refined' : 'inconclusive';
}

/** The group's code: the first row that explains the outcome, or none. */
function groupCodeOf(
  outcome: RefinementOutcome,
  obligations: readonly RefinementObligation[],
): string | null {
  if (outcome === 'refined') return null;
  const wanted = outcome === 'not-refined' ? 'refuted' : 'undecided';
  return obligations.find((o) => o.outcome === wanted)?.code ?? REFINEMENT_UNDECIDED_CODE;
}

/** What is said beside "refined" of the requirements in `id` that are text alone: part of what is owed (§7.21.2), and nothing here reads it. */
function textAlone(model: Model, outcome: RefinementOutcome, id: ElementId): string {
  if (outcome !== 'refined' || !model.has(id)) return '';
  const found = new Map<ElementId, string>();
  const seen = new Set([id]);
  for (const at of seen) {
    for (const f of effectiveFeatures(model, at)) {
      if (!isUsage(f.eClass) || !isRequirementElement(f) || f.attrs.isLibrary === true || seen.has(f.id)) continue;
      seen.add(f.id);
      if (clausesSaidBy(model, f).length === 0) found.set(f.id, effectiveQualifiedName(model, f.id));
    }
  }
  return found.size === 0 ? '' : `. Not read, as no constraint says it: ${[...found.values()].join(', ')}`;
}

/** The group's sentence, which always carries the γ census and the refused count. */
function groupDetail(
  outcome: RefinementOutcome,
  obligations: readonly RefinementObligation[],
  subContracts: number,
  census: string,
  refused: readonly RefusedClause[],
): string {
  const discharged = obligations.filter((o) => o.outcome === 'proved').length;
  const open = obligations.filter((o) => o.outcome === 'refuted' || o.outcome === 'undecided').length;
  const head =
    outcome === 'refined'
      ? `refines: ${discharged} obligation(s) proved over ${subContracts} sub-contract(s), ${census}`
      : outcome === 'not-refined'
        ? `does NOT refine: ${open} obligation(s) not discharged over ${subContracts} sub-contract(s), ${census}`
        : `not decided: ${open} obligation(s) undecided over ${subContracts} sub-contract(s), ${census}`;
  return (
    `${head}. ` +
    (refused.length === 0
      ? '0 relations refused'
      : `${refused.length} relation(s) refused by a gate and not asserted (${refused
          .map((r) => `${r.qualifiedName}: ${reasonOf(r)}`)
          .join('; ')})`) +
    '. Nothing here is about ordering or time'
  );
}

/**
 * The variables a component's assumption reads that NOTHING in the group reaches.
 *
 * WHY THE SIBLINGS COUNT AND NOT ONLY γ. The two codes exist because their
 * fixes differ: `verification/unconnected-assumption` says "the model never
 * said these two quantities are one — bind them", and
 * `verification/refinement-failed` says "your siblings simply do not guarantee
 * what this one assumes". Deciding between them from γ alone files a pure
 * DESIGN failure — a sibling that constrains the very same symbol, but not
 * strongly enough — under a wiring hint no `bind` can act on, and the witness
 * printed beside it shows the symbol constrained. So a symbol a sibling's
 * normal form reads is reached, whether or not an equality joins it to
 * anything, and only a symbol nothing in the group mentions is unconnected.
 */
function assumptionReach(
  component: EncodedContract,
  connected: ReadonlySet<string>,
  siblings: readonly EncodedContract[],
): string[] {
  const reached = new Set<string>(connected);
  for (const s of siblings) {
    if (s === component) continue;
    for (const row of [...s.assumptions, ...s.guarantees]) {
      for (const symbol of row.encoded?.reads ?? []) reached.add(symbol);
    }
  }
  const out: string[] = [];
  for (const a of component.assumptions) {
    for (const v of a.vars) {
      if (reached.has(v.qualifiedName) || out.includes(v.qualifiedName)) continue;
      out.push(v.qualifiedName);
    }
  }
  return out;
}

/* ────────────────── one obligation row, and the witness gate ─────────────── */

/**
 * Turn one solver answer into a row.
 *
 * A `sat` is a COUNTEREXAMPLE, and it is re-read through this tool's own
 * evaluator before it is printed — the same gate `verify` and `consistency`
 * apply to a witness, for the same reason: it catches an encoding built wrong
 * (a flipped comparison, a mis-scaled factor, a numeral that is not the number
 * this tool holds) in the direction that matters. A counterexample this tool
 * cannot reproduce is `inconclusive: witness not confirmed`, never a refutation.
 */
/** What was not read beside a proof, said after it. */
const standsWithout = (unread: string): string => `. Not read here: ${unread}. The proof stands without it; whether it leaves room for such a system is not told`;

function obligationRow(input: {
  kind: RefinementObligationKind;
  component: ContractRef | null;
  part: ContractRef | null;
  outcome: CheckOutcome;
  checks: number;
  census: string;
  proved: string;
  refuted: string;
  code: string;
  confirm: (values: PointValues) => { ok: true } | { ok: false; why: string };
  /** Why the answer is none, whatever the solver said ({@link askWith}). */
  open?: string | undefined;
  /** What was not read beside a proof ({@link Asked}). */
  unread?: string | undefined;
  /** What to say of the counterexample ({@link leftAside}). */
  aside?: (values: PointValues) => string | undefined;
}): RefinementObligation {
  const shape = {
    kind: input.kind,
    component: input.component,
    part: input.part,
    checks: input.checks,
  };
  if (input.open !== undefined) {
    return { ...shape, outcome: 'undecided', code: REFINEMENT_UNDECIDED_CODE, detail: `${input.open}, so nothing is claimed. ${input.census}`, witness: [], witnessConfirmed: false };
  }
  if (input.outcome.status === 'unsat') {
    return {
      ...shape,
      outcome: 'proved',
      code: null,
      detail: `${input.proved}${input.unread === undefined ? '' : standsWithout(input.unread)}. Nothing here is about ordering or time`,
      witness: [],
      witnessConfirmed: false,
    };
  }
  if (input.outcome.status !== 'sat') {
    return {
      ...shape,
      outcome: 'undecided',
      code: input.outcome.status === 'unknown' ? 'verification/timeout' : 'verification/not-evaluable',
      detail:
        input.outcome.status === 'unknown'
          ? `unknown after ${input.outcome.timeoutMs} ms (${input.outcome.reason || 'no reason given'}) — ` +
            `nothing is claimed either way. ${input.census}`
          : `the solver refused the script this tool produced: ${input.outcome.reason}. That is a defect ` +
            `in this tool, not in the model. ${input.census}`,
      witness: [],
      witnessConfirmed: false,
    };
  }
  // Re-read at z3's model COMPLETED, not at the witness printed below (see
  // `rereadPoint`): `¬A` settles a premise without the symbols of its `G`.
  const confirmation = input.confirm(rereadPoint(input.outcome));
  if (!confirmation.ok) {
    return {
      ...shape,
      outcome: 'undecided',
      code: 'verification/not-evaluable',
      detail:
        `a counterexample was found and this tool’s own evaluator would not confirm it: ` +
        `${confirmation.why}. A counterexample this tool cannot reproduce is not evidence that the ` +
        `obligation fails. ${input.census}`,
      witness: input.outcome.witness,
      witnessConfirmed: false,
    };
  }
  const aside = input.aside?.(rereadPoint(input.outcome));
  return {
    ...shape,
    outcome: 'refuted',
    code: input.code,
    detail:
      `${input.refuted}: witness ${witnessSentence(input.outcome.witness)} (stored magnitudes), ` +
      `${REREAD}. ${aside === undefined ? '' : `Note that ${aside}. `}${input.census}. Nothing here is about ordering or time`,
    witness: input.outcome.witness,
    witnessConfirmed: true,
    ...(aside === undefined ? {} : { aside }),
  };
}

/** The counterexample, in the magnitudes the file stores. */
function witnessSentence(witness: readonly WitnessValue[]): string {
  if (witness.length === 0) return '(no symbol was assigned)';
  return witness
    .map((w) => `${w.symbol} = ${typeof w.value === 'number' || typeof w.value === 'boolean' ? String(w.value) : w.term}`)
    .join(', ');
}

/** What a counterexample must reproduce for this tool to publish it. */
interface Counterexample {
  /**
   * Clauses asserted as a PLAIN conjunction — the system assumption `A`, which
   * obligation (4) asserts outright rather than in normal form.
   */
  assumed: readonly EncodedRow[];
  /** Contracts whose normal form was asserted as a premise. */
  premises: readonly EncodedContract[];
  /** The γ equalities. */
  gamma: readonly EncodedRow[];
  /**
   * The goal, negated: a whole contract's normal form (obligation 3), one
   * component's antecedent (obligation 4), or — on a derivation chain, where
   * the parent's assumption is asserted as a premise rather than folded into a
   * normal form — one contract's GUARANTEE alone.
   */
  goalFalse:
    | EncodedContract
    | { antecedentOnly: true; contract: EncodedContract }
    | { guaranteeOnly: true; contract: EncodedContract };
}

/**
 * Substitute the counterexample back through this tool's own evaluator.
 *
 * WHAT IS RE-READ IS WHAT WAS ASSERTED — every premise's normal form, every γ
 * equality, and the negated goal — because a point that does not satisfy the
 * premises is not a counterexample to anything. A relation this evaluator
 * cannot read at the point is NOT a confirmation: it comes back as a failure,
 * so "the point could not be checked" and "the point checks out" are never the
 * same answer. The one place that has to be careful about it is
 * {@link normalFormAt}: a solver assigns the symbols its answer needed and no
 * others, so a premise satisfied through `¬A` leaves `G`'s symbols unassigned,
 * and reading that as "unreadable" rather than as "already settled" would
 * reject the commonest genuine counterexample this command finds.
 */
function confirmCounterexample(
  values: PointValues,
  what: Counterexample,
): { ok: true } | { ok: false; why: string } {
  for (const g of what.gamma) {
    const v = truthOf([g], values);
    if (typeof v === 'string') return { ok: false, why: v };
    if (!v) {
      return {
        ok: false,
        why: `this tool’s own evaluator makes the connection \`${g.row.expression}\` false at the point the solver chose`,
      };
    }
  }
  {
    const v = truthOf(what.assumed, values);
    if (typeof v === 'string') return { ok: false, why: v };
    if (!v) {
      return {
        ok: false,
        why: 'this tool’s own evaluator makes the system assumption false at the point the solver chose, so the point does not satisfy what was assumed',
      };
    }
  }
  for (const p of what.premises) {
    const v = normalFormAt(p, values);
    if (typeof v === 'string') return { ok: false, why: v };
    if (!v) {
      return {
        ok: false,
        why: `this tool’s own evaluator makes \`nf(${p.contract.shortId || p.contract.qualifiedName})\` false at the point the solver chose, so the point does not satisfy what was assumed`,
      };
    }
  }
  const goal =
    'antecedentOnly' in what.goalFalse
      ? truthOf(what.goalFalse.contract.assumptions, values)
      : 'guaranteeOnly' in what.goalFalse
        ? truthOf(what.goalFalse.contract.guarantees, values)
        : normalFormAt(what.goalFalse, values);
  if (typeof goal === 'string') return { ok: false, why: goal };
  if (goal) {
    return {
      ok: false,
      why: 'this tool’s own evaluator makes the obligation HOLD at the point the solver called a counterexample',
    };
  }
  return { ok: true };
}

/**
 * `nf(C) = ¬A ∨ G` evaluated at a point, or the reason it could not be.
 *
 * BOTH DISJUNCTS ARE TRIED BEFORE THE POINT IS CALLED UNREADABLE, and that is
 * not tidiness — it is what keeps the witness gate from rejecting the most
 * ordinary refutation this command finds. A solver's model assigns the symbols
 * its answer needed and no others, and a premise `¬A ∨ G` satisfied through
 * `¬A` needs nothing from `G`: the symbols of that guarantee are simply absent
 * from the model. Reading `G` first and returning "could not be re-read" would
 * then degrade every counterexample that falsifies a sibling's assumption —
 * the archetypal shape of a failed obligation (4) — to
 * `verification/not-evaluable`, a code `--allow-inconclusive` does not lower.
 * A disjunct that is TRUE settles the disjunction whatever the other one is, so
 * an unreadable half is only fatal when the readable half did not settle it.
 * The point is now z3's model COMPLETED (`rereadPoint`), so a declared symbol
 * the model left out has a value here after all; the order still decides a
 * half that reads a value with no number at all (an algebraic root).
 */
function normalFormAt(
  contract: EncodedContract,
  values: PointValues,
): boolean | string {
  const guarantee = truthOf(contract.guarantees, values);
  if (guarantee === true) return true;
  const assumption = truthOf(contract.assumptions, values);
  if (assumption === false) return true;
  if (typeof guarantee === 'string') return guarantee;
  if (typeof assumption === 'string') return assumption;
  return false;
}

/** The conjunction of these rows at a point, or the reason one could not be read. */
function truthOf(
  rows: readonly EncodedRow[],
  values: PointValues,
): boolean | string {
  let all = true;
  for (const row of rows) {
    const node = row.row.node;
    if (node === null) return `\`${row.row.expression}\` has no readable body`;
    // Over z3's exact rationals and the decimals written (`rereadRelation` of
    // ./exact): read in binary64, `x <= 0.1`, `y <= 0.2` ⇒ `x + y <= 0.3` had a
    // "confirmed" counterexample at x = 1/10, y = 2/10, and printed `does NOT
    // refine`, exit 1.
    const out = rereadRelation(node, row.vars, values);
    if (!('value' in out)) {
      return out.tie
        ? `\`${row.row.expression}\` cannot be decided at the point the solver chose: ${tieSentence(out.tie)}`
        : `\`${row.row.expression}\` could not be re-read at the point the solver chose`;
    }
    if (typeof out.value !== 'boolean') {
      return `this tool’s own evaluator makes \`${row.row.expression}\` ${String(out.value)} at the point the solver chose, not a truth value`;
    }
    if (!out.value) all = false;
  }
  return all;
}

/* ──────────── what a verdict stood on, checked before it is published ──────────── */

/** What one script's asserted relations read: the contracts' encoded clauses, and γ. */
function reachedOfScript(contracts: readonly EncodedContract[], gamma: readonly { row: EncodedRow }[]): ReachedSet {
  return reachedBy([
    ...contracts
      .flatMap((c) => [...c.assumptions, ...c.guarantees])
      .filter((r) => r.encoded !== undefined)
      .map((r) => ({ vars: r.row.vars, symbols: r.encoded?.reads ?? [] })),
    ...gamma.map((g) => ({ vars: g.row.row.vars, symbols: g.row.encoded?.reads ?? [] })),
  ]);
}

/** The γ edges a gate refused that reach what a group asserts ({@link refusalReaches}). */
function refusedGammaIn(gamma: Gamma, reached: ReachedSet): RefusedClause[] {
  return gamma.refusedReach.filter((r) => refusalReaches(r.reach, reached)).map((r) => r.clause);
}

/** The withheld contracts — an `assume` refused — whose clauses reach what a group asserts. */
function withheldIn(withheld: readonly EncodedContract[], reached: ReachedSet): EncodedContract[] {
  return withheld.filter((c) =>
    refusalReaches(reachOf([...c.assumptions, ...c.guarantees].flatMap((r) => r.row.vars)), reached),
  );
}

/** The sentence a decomposition whose sub-contracts are read elsewhere stands down with ({@link readGroup}). */
function misreadSentence(misread: readonly string[]): string {
  return (
    `the sub-contracts are not read over the instances the system contract reads (${misread.join('; ')}): ` +
    `a sub-contract may hold of the system's instance too, and the premise set is then PARTIAL — a ` +
    `counterexample over it may break a contract the file states, and a proof may stand on an antecedent ` +
    `the missing reading makes unsatisfiable — so nothing is claimed about this decomposition`
  );
}

/** The refusals a point can be re-read through: shapes the evaluator reads as the numeric surface does. */
const REREADABLE: ReadonlySet<RefusalReason> = new Set<RefusalReason>(['unsupported-operator', 'non-numeric-operand']);

/**
 * Why step (0)'s `sat` is not shown to hold of the contracts the FILE states,
 * or `null` where it is.
 *
 * Step (0) asserts each premise's normal form WITHOUT the guarantee clauses a
 * gate refused, and dropping a conjunct makes a set easier to satisfy: a
 * component promising `c.x % 4.0 >= 3.5` and `5 <= c.x <= 5.5` promises
 * nothing any design meets, and the decomposition was printed `refined`, exit
 * 0, over that vacuity. So each refused clause of a premise is re-read at the
 * point step (0) found — where the premise's own `assume` does not settle its
 * normal form there — reading a feature the point does not assign at the
 * model's own value (nothing asserted reads it, so any value is admitted, and
 * a string compare over the model's mode is satisfiable on its own). A clause
 * that does not hold there, or that is a refusal no point can be re-read
 * through, leaves the vacuity undecided.
 */
function zeroDoubt(
  model: Model,
  values: PointValues,
  components: readonly EncodedContract[],
): string | null {
  for (const p of components) {
    const refused = p.guarantees.filter((g) => g.encoded === undefined);
    // One whose `assume` was refused is no premise, and has a row of its own that says so.
    if (refused.length === 0 || p.hasRefusedAssumption) continue;
    const name = p.contract.shortId || p.contract.qualifiedName;
    const assumed = truthOf(p.assumptions, values);
    if (assumed === false) continue;
    if (typeof assumed === 'string') return `${assumed} (an assumption of \`${name}\`)`;
    for (const g of refused) {
      const reason = g.refusal?.reason ?? 'unparseable';
      if (!REREADABLE.has(reason)) {
        return `\`${g.row.expression}\` of \`${name}\` was refused (${reason}) and no point can be re-read through it`;
      }
      const v = rereadAt(model, g, values);
      if (v !== true) {
        return typeof v === 'string'
          ? v
          : `\`${g.row.expression}\` of \`${name}\` is false at the point step (0) found`;
      }
    }
  }
  return null;
}

/** What {@link zeroDoubt} leaves open, as a verdict says it. */
const withoutRefused = (why: string | null): string | null => (why === null ? null : `step (0) found the antecedent satisfiable only without the clause(s) a gate refused, and ${why}`);

/** The same of the contracts step (0) left out, an `assume` of them being refused: is one of them not seen to be kept at its point? */
function assumedDoubt(values: PointValues, contracts: readonly EncodedContract[]): string | null {
  for (const c of contracts) {
    if (!c.hasRefusedAssumption) continue;
    if (truthOf(c.assumptions.filter((a) => a.encoded !== undefined), values) === false) continue;
    if (c.guarantees.every((g) => g.encoded !== undefined) && truthOf(c.guarantees, values) === true) continue;
    return `an assumption of \`${c.contract.shortId || c.contract.qualifiedName}\` was refused (${[...new Set(c.refused.map(reasonOf))].join(', ') || 'not read'})`;
  }
  return null;
}

/**
 * One refused clause at a point, reading what the point does not assign at the
 * model's own value.
 *
 * A refused row carries no lowered body (the gates return none), so its text
 * is parsed here — only where it reads PLAIN numbers, booleans and strings:
 * with no `[unit]` literal and no declared unit on any operand, the stored
 * magnitude the point holds is the number the numeric surface reads, and
 * anything else has no reading at a point that this function could vouch for.
 */
function rereadAt(model: Model, row: EncodedRow, values: PointValues): boolean | string {
  const body = row.row.node === null ? parseRelationBody(row.row.expression) : undefined;
  const plain =
    body !== undefined && !body.hadUnit && body.literals.size === 0 && row.row.vars.every((v) => v.unit === null);
  const node = row.row.node ?? (plain ? body!.node : null);
  if (node === null) return `\`${row.row.expression}\` has no reading at a point this tool can vouch for`;
  const find = (name: string): EncodeVariable | undefined =>
    row.vars.find((x) => x.path === name || x.qualifiedName === name);
  /** The model's own feature behind a variable the point leaves out. */
  const stated = (v: EncodeVariable): ElementRecord | undefined => {
    const feature = row.row.vars.find((x) => x.path === v.path);
    return feature ? model.get(feature.featureId) : undefined;
  };
  const scope = (name: string): unknown => {
    const v = find(name);
    if (!v) return undefined;
    const raw = values.get(v.qualifiedName);
    if (raw !== undefined) return typeof raw === 'boolean' ? raw : raw * v.factor + v.offset;
    const el = stated(v);
    if (!el) return undefined;
    const value = el.attrs.value;
    if (typeof value === 'number') return value * v.factor + v.offset;
    if (typeof value === 'boolean') return value;
    // A String two asserted equations give two values reads as neither: the first one written is no value of it.
    if (readsContradictedDefinition(model, el.id)) return undefined;
    const r = evaluateFeatureValue(model, el.id);
    return 'value' in r && typeof r.value === 'string' ? r.value : undefined;
  };
  // Each number exactly, as the point's rational or the decimal the model
  // states, so the clause is decided as the solver reads it.
  const exact = (name: string): Rational | undefined => {
    const v = find(name);
    if (!v) return undefined;
    const point = values.exact?.get(v.qualifiedName);
    if (point !== undefined) return affineRational(point, v);
    if (values.has(v.qualifiedName)) return undefined;
    const el = stated(v);
    const value = el?.attrs.value;
    const written = typeof value === 'number' ? statedRational(value, el!.attrs.valueText) : undefined;
    return written && affineRational(written, v);
  };
  const out = evaluateDecided(node, scope, exact);
  if (!('value' in out)) {
    return out.tie
      ? `\`${row.row.expression}\` cannot be decided at the point step (0) found: ${tieSentence(out.tie)}`
      : `\`${row.row.expression}\` could not be re-read at the point step (0) found`;
  }
  return typeof out.value === 'boolean' ? out.value : `\`${row.row.expression}\` is not a truth value at that point`;
}

/** What a published obligation has to survive, beside the solver's own answer. */
interface ObligationGuard {
  /** γ edges a gate refused that reach the group: a refutation over them is not one. */
  refusedGamma: readonly RefusedClause[];
  /** Contracts with a clause a gate refused, an `assume` or a `require`, that reach the group: likewise. */
  withheld: readonly EncodedContract[];
  /** Step (0)'s `sat` not shown of the contracts the file states, in words — a proof of (3) may be vacuous. */
  zeroDoubt: string | null;
  /** Why it is not told that there is such a system as a counterexample is ({@link untold}). */
  untold: () => string | undefined;
  census: string;
}

/**
 * One obligation row, held to what it stood on.
 *
 * A REFUTATION needs the whole premise set: over a γ edge or a contract a gate
 * refused (a `kg = m` bind, an `assume` refused), the very relation that was
 * dropped may exclude the point — `bind Alpha::m = Beta::m` refused, a
 * counterexample at `alpha.m = 2 kg` was published as a refutation, exit 1.
 * A PROOF survives a partial premise set, but not, for obligation (3), a step
 * (0) that was satisfiable only without a refused clause ({@link zeroDoubt}).
 */
function guarded(o: RefinementObligation, g: ObligationGuard): RefinementObligation {
  if (o.outcome === 'refuted' && g.refusedGamma.length > 0) {
    return {
      ...o,
      outcome: 'undecided',
      code: 'verification/not-evaluable',
      witnessConfirmed: false,
      detail:
        `a counterexample was found over a PARTIAL connection set: ` +
        `${g.refusedGamma.map((r) => `${r.qualifiedName}: ${reasonOf(r)}`).join('; ')} ` +
        `${g.refusedGamma.length === 1 ? 'was' : 'were'} refused by a gate and may exclude this point. A proof under ` +
        `a partial premise set would still be sound; a refutation is not, and \`--allow-inconclusive\` does not ` +
        `forgive it. ${g.census}`,
    };
  }
  if (o.outcome === 'refuted' && g.withheld.length > 0) {
    return {
      ...o,
      outcome: 'undecided',
      code: REFINEMENT_UNDECIDED_CODE,
      witnessConfirmed: false,
      detail:
        `a counterexample was found under a PARTIAL premise set: ${g.withheld.length} sub-contract(s) ` +
        `(${g.withheld.map((c) => c.contract.qualifiedName).join(', ')}) had a clause a gate refused ` +
        `(${[...new Set(g.withheld.flatMap((c) => c.refused.map(reasonOf)))].join(', ') || 'not read'}), and the very clause that was dropped may exclude this point. A proof under a ` +
        `partial premise set would still be sound; a refutation is not. ${g.census}`,
    };
  }
  if (o.outcome === 'refuted') {
    const why = g.untold();
    return why === undefined ? o : { ...o, outcome: 'undecided', code: REFINEMENT_UNDECIDED_CODE, witness: [], witnessConfirmed: false, detail: `${why}, so nothing is claimed. ${g.census}` };
  }
  if (o.outcome !== 'proved') return o;
  if (g.zeroDoubt !== null) {
    return {
      ...o,
      outcome: 'undecided',
      code: REFINEMENT_UNDECIDED_CODE,
      detail:
        `the negation was unsat, but ${g.zeroDoubt} — so whether this obligation holds vacuously is undecided. ${g.census}`,
    };
  }
  return o;
}

/* ─────────────── the seam the fault-tree lane injects failures through ───── */

/**
 * What one obligation (3) came to, with the guarantees of a fault set dropped.
 *
 * Raw on purpose: the sentences a reader gets belong to whoever asked the
 * question, and a fault tree's are not a refinement report's — "obligation (3)
 * refuted" and "{battery} is a cut set" are the same solver answer described to
 * two different readers. What travels here is the answer and the evidence for
 * it.
 */
export interface InjectedOutcome {
  /**
   * `holds` — the negation was unsat, so the top event survives this fault set.
   * `fails` — a counterexample was found AND this tool's own evaluator
   * reproduced it. `undecided` — everything else, including a counterexample
   * the evaluator would not confirm.
   */
  status: 'holds' | 'fails' | 'undecided';
  /** The `verification/*` code for an undecided row, `null` otherwise. */
  code: string | null;
  /** Why it was undecided, or the empty string when it was decided. */
  detail: string;
  witness: WitnessValue[];
  witnessConfirmed: boolean;
  /** How many solver checks this answer cost. Always 1. */
  checks: number;
  logic: string;
  fragment: Fragment;
}

/**
 * One decomposition, prepared for fault injection.
 *
 * WHY THIS SEAM EXISTS AT ALL, rather than a second transcription of the normal
 * form inside `./fault-tree`. A cut set is DEFINED as a set of sub-contracts
 * whose failure makes obligation (3) fail, so the two commands have to be
 * asking the solver the same question about the same encoding: a fault tree
 * built over a second reading of `nf(C) = ¬A ∨ G`, a second γ, or a second
 * refusal policy would enumerate cut sets of an architecture `refine` never
 * judged, and the two answers would drift apart in exactly the direction that
 * costs something — a "no cut set" over a premise set that is not the file's.
 * So the normal form, γ, the refusal asymmetry and the witness gate stay here,
 * in one file, and the fault tree asks this object.
 */
export interface InjectionTarget {
  system: ContractRef;
  shortId: string;
  subject: ContractSubject | null;
  /** The part the system contract is satisfied by. Never `null` for a decomposition. */
  part: ContractRef;
  /** The sub-contracts, in model order: one basic event each. */
  components: Array<{ contract: ContractRef; shortId: string; part: ContractRef | null }>;
  /** The equalities γ asserted for this group. */
  gamma: GammaEdge[];
  /** What else the model states and the checks asserted; absent where nothing does. */
  facts?: StatedFact[];
  /** Connectors this group is about that nothing read as an equality. */
  notEncoded: UnencodedConnection[];
  /** Relations of this group's contracts that nothing asserted. */
  refused: RefusedClause[];
  /** The γ census sentence every verdict line of this group must carry. */
  census: string;
  /** The same with what is promised of a part by the letter of `a::c` alone, and what to say where the two answers differ. */
  spelled?: { other: InjectionTarget; detail: string };
  /**
   * Non-null when NOTHING may be injected here, with the reason.
   *
   * The three cases are {@link judgeGroup}'s own, and they are fatal here for a
   * sharper reason than they are there. A cut set is published as a finding
   * about an architecture, and every one of these leaves the premise set
   * SMALLER than the file states: a refused conjunct of the system contract
   * weakens the goal, a component whose `assume` lost a conjunct has a normal
   * form stronger than the file's and is kept out, and an empty premise set
   * makes every fault set trivially a cut set. Enumerating over any of them
   * would print cut sets of a model the reader does not have.
   */
  standDown: { code: string; detail: string } | null;
  /**
   * Step (0): can `A ∧ ⋀ nf(C′) ∧ γ` hold at all, and can the whole be built that the system is a part of?
   *
   * Run ONCE per group by the caller, and once is enough for a whole
   * enumeration: dropping premises only ever makes a satisfiable antecedent
   * more satisfiable, so a baseline that answered `sat` cannot become `unsat`
   * under any fault set. A baseline that answered `unsat` is a contract set
   * that entails everything, which is why §3.9 reports it as vacuous rather
   * than as "no cut set".
   *
   * `of` says what was asked. `doubt` is why the answer is not one about the
   * contracts the file states, or `null`: a `sat` found without a refused
   * clause that does not re-read as holding at that point ({@link zeroDoubt})
   * — over which an obligation (3) that holds may hold vacuously.
   */
  baseline(opts: SolverOptions): Promise<StepZero & { checks: number; /** What is not told of the whole it is part of, where a counterexample may be of none that can be. */ beyond?: string | null }>;
  /**
   * Obligation (3), with the guarantees of `dropped` — indexes into
   * {@link components} — removed from the premises.
   *
   * A basic event is "sub-contract *i* not honoured", and a component that does
   * not honour its contract promises NOTHING: its normal form leaves the
   * premise set entirely rather than being replaced by something weaker. That
   * is the same injection `stewart-2021` makes into an AGREE contract and the
   * same one `bozzano-2014` calls a basic event. By index, not by contract: one
   * contract satisfied by two parts is two components, and two basic events.
   */
  obligationThree(
    dropped: ReadonlySet<number>,
    opts: SolverOptions,
    /** Links (by element id) whose `LinkFailure` is injected: the γ equalities every carrier path of which holds one are withheld. */
    failedLinks?: ReadonlySet<ElementId>,
  ): Promise<InjectedOutcome>;
  /**
   * The declared link failures whose carrier paths reach an equality of this group, in model order: one basic event
   * each, after the sub-contracts. Empty (and the enumeration byte-identical to before) when the model declares none.
   */
  linkFaults: LinkFailureEvent[];
  /**
   * What this decomposition left out, as context refused: its contracts' refused clauses and every γ edge a gate
   * refused. For the constraint class of the enumeration (a label).
   */
  refusedClasses?: () => readonly RowClass[];
}

/** How a fault-tree check is run: the solver, its budget, and where to record what was sent. */
export interface SolverOptions {
  backend: Z3Backend;
  timeoutMs?: number;
  /** The constraint-class roll-up the scripts sent are recorded in. A label: nothing here reads it back. */
  rollup?: ClassRollup;
}

/** The census a fault-tree run reports at RUN level, beside its groups. */
export interface InjectionCensus {
  targets: InjectionTarget[];
  /** How many contracts the model states at all. */
  contracts: number;
  bindEqualities: number;
  itemFlows: number;
  connectionEqualities: number;
  /** Every connector nothing read as an equality, model-wide, listed once. */
  notEncoded: UnencodedConnection[];
  /** Every relation nothing asserted, model-wide, listed once. */
  refused: RefusedClause[];
  /** The `LinkFailure` carriers the model states, with the carrier paths of the encoded equalities. */
  linkFailures: LinkFailureCensus;
}

/**
 * Prepare every decomposition the model states for fault injection.
 *
 * Pure: no solver is touched here, and that is deliberate rather than
 * incidental. A run with no backend still has to say which decompositions it
 * did not decide and over how many equalities — {@link refinementCensus} exists
 * for the same reason one lane up — so the census and the deciding half are
 * separated at the same seam in both.
 */
export function faultInjectionTargets(
  model: Model,
  opts: { elementId?: ElementId; connectionsAsEqualities?: boolean } = {},
): InjectionCensus {
  const connectionsAsEqualities = opts.connectionsAsEqualities === true;
  const prepared = prepare(model, connectionsAsEqualities);
  const links = linkFailureCensus(model, prepared.gamma.encoded.map((g) => g.edge));
  const targets: InjectionTarget[] = [];
  for (const decomposition of decompositionsOf(model, prepared, opts.elementId)) {
    const targetOf = (d: Decomposition): InjectionTarget => injectionTarget(model, withoutIdle(model, prepared, d), prepared, connectionsAsEqualities, links);
    const target = targetOf(decomposition);
    if (looseOf(decomposition).length > 0) target.spelled = { other: targetOf(withLoose(decomposition)), detail: spellingSentence(model, looseOf(decomposition)) };
    targets.push(target);
  }
  const kinds = prepared.gamma.encoded.map((g) => g.edge.kind);
  const refused: RefusedClause[] = [];
  const seen = new Set<ElementId>();
  for (const r of [...targets.flatMap((t) => t.refused), ...prepared.gamma.refused]) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    refused.push(r);
  }
  return {
    targets,
    contracts: prepared.contracts.length,
    bindEqualities: kinds.filter((k) => k === 'bind').length,
    itemFlows: kinds.filter((k) => k === 'flow').length,
    connectionEqualities: kinds.filter((k) => k === 'connection').length,
    notEncoded: prepared.gamma.notEncoded,
    refused,
    linkFailures: links,
  };
}

/** One decomposition, encoded once and asked many times. */
function injectionTarget(
  model: Model,
  decomposition: Decomposition,
  prepared: Prepared,
  connectionsAsEqualities: boolean,
  links: LinkFailureCensus,
): InjectionTarget {
  const systemPart = systemPartRef(model, decomposition);
  const read = readGroup(model, prepared, decomposition);
  const { system, components, gamma: groupGamma, facts, misread } = read;
  const scope = scopeOf(model, prepared, decomposition);
  const reread = (alike: readonly (readonly string[])[]): ReadGroup => readGroup(model, prepared, decomposition, false, alike);
  const notEncoded = notEncodedFor(model, prepared.gamma.notEncoded, decomposition, prepared.byType);
  const census = `${gammaSentence(groupGamma.edges, notEncoded, connectionsAsEqualities)}${factSentence(facts)}${onesSentence(decomposition)}`;
  const refused = [
    ...system.refused,
    ...components.flatMap((c) => c.refused),
    ...prepared.gamma.refused,
  ];
  const withheld = components.filter((c) => c.hasRefusal || c.hasRefusedAssumption);
  const premises = components
    .map((c, index) => ({ contract: c, term: c.nf, index }))
    .filter((p) => !p.contract.hasRefusedAssumption)
    .filter((p): p is { contract: EncodedContract; term: string; index: number } => p.term !== null);
  const heldAs = (p: { contract: EncodedContract }): Held => ({ name: premiseName(p.contract, components), contract: p.contract });
  // What every answer is held to, as {@link judgeGroup} holds its rows.
  const refusedGamma = refusedGammaIn(
    prepared.gamma,
    reachedOfScript([system, ...premises.map((p) => p.contract)], [...groupGamma.rows, ...(facts?.sure ?? [])]),
  );

  const byType = typeReadComponents(model, system, components, prepared.gamma);
  const optional = missingParts(model, decomposition, read, []).filter((p) => !p.variant);
  const standDown: { code: string; detail: string } | null =
    system.hasRefusal || system.nf === null
      ? {
          code: REFINEMENT_UNDECIDED_CODE,
          detail:
            system.nf === null && system.refused.length === 0
              ? 'the system contract states no guarantee this lane encodes, so there is no top event to ' +
                'injure: a fault tree needs a failure to be a failure OF something'
              : `a gate refused ${system.refused.length} clause(s) of the system contract, and dropping a ` +
                'conjunct of `nf(C)` would weaken the very obligation a cut set is defined as breaking — ' +
                'so no fault was injected here ' +
                `(${system.refused.map((r) => `${r.qualifiedName}: ${reasonOf(r)}`).join('; ')})`,
        }
      : withheld.length > 0
        ? {
            code: REFINEMENT_UNDECIDED_CODE,
            detail:
              `${withheld.length} of ${components.length} sub-contract(s) ` +
              `(${withheld.map((c) => c.contract.qualifiedName).join(', ')}) had a clause a ` +
              `gate refused (${[...new Set(withheld.flatMap((c) => c.refused.map(reasonOf)))].join('; ')}), so their normal forms are not the file’s. Every fault ` +
              'set would then be judged against a premise set SMALLER than the model states — which ' +
              'invents cut sets and cannot rule one out — so nothing was enumerated',
          }
        : premises.length === 0
          ? {
              code: REFINEMENT_UNDECIDED_CODE,
              detail:
                'no sub-contract of this decomposition contributes a normal form this lane may assert, ' +
                'so there is no guarantee to withdraw and every fault set would be the empty one',
            }
          : misread.length > 0
            ? { code: REFINEMENT_UNDECIDED_CODE, detail: `${misreadSentence(misread)}, and no fault was injected` }
            : byType.length > 0
              ? { code: REFINEMENT_UNDECIDED_CODE, detail: `${typeReadSentence(byType)}, and no fault was injected` }
              : optional.length > 0
                ? {
                    code: REFINEMENT_UNDECIDED_CODE,
                    detail:
                      `the multiplicity of ${missingWords(optional).names} admits none, and a system without ` +
                      `${optional.length === 1 ? 'it' : 'them'} has no such contract to lose: the cut sets would be those of the ` +
                      `system that has every part, so no fault was injected`,
                  }
                : null;

  const variables = [
    ...system.vars,
    ...components.flatMap((c) => c.vars),
    ...groupGamma.rows.flatMap((g) => g.row.vars),
  ];
  const nonlinear =
    system.nonlinear ||
    components.some((c) => c.nonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.nonlinear === true);
  const syntacticNonlinear =
    system.syntacticNonlinear ||
    components.some((c) => c.syntacticNonlinear) ||
    groupGamma.rows.some((g) => g.row.encoded?.syntacticNonlinear === true);

  const gammaRows = groupGamma.rows.map((g) => g.row);
  const groupEdges = new Set(groupGamma.edges.map((e) => e.qualifiedName));
  const linkFaults = links.events.filter((e) => e.carried.some((c) => groupEdges.has(c)));
  const run = async (
    assertions: ScriptAssertion[],
    clauses: readonly EncodedRow[],
    beside: readonly EncodedRow[],
    opts: SolverOptions,
  ): Promise<{ outcome: CheckOutcome; logic: string; fragment: Fragment }> => {
    const script = scriptOf(assertions, [...variables, ...beside.flatMap((r) => r.vars)], {
      nonlinear: nonlinear || beside.some((r) => r.encoded?.nonlinear === true),
      syntacticNonlinear: syntacticNonlinear || beside.some((r) => r.encoded?.syntacticNonlinear === true),
    });
    if (opts.rollup) sentOver(opts.rollup, model, script, clauses, [...gammaRows, ...beside]);
    const outcome = await opts.backend.check(script.text, {
      ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
      variables: script.symbols,
    });
    return { outcome, logic: script.logic, fragment: script.fragment };
  };

  /**
   * Where one of several breaks a promise, not each of them keeps it: the values of the several are those of another, that does, as
   * `first` asks, or of the one that does not. With those it keeps what else is promised of it.
   */
  const brokenByOne = async (first: Asked, ask: RunWith, joined: (g: EncodedGamma) => boolean, failed: ReadonlySet<number>): Promise<Asked & { without: ReadonlySet<number> }> => {
    let answer = { ...first, without: failed };
    const of = decomposition.components;
    const seen = new Set<string>();
    for (const i of failed) for (const several of of[i]!.oneOf) {
      if (answer.outcome.status === 'sat' && answer.open === undefined) return answer;
      if (!of.some((c) => c.contract === of[i]!.contract && c.at === several)) continue;
      const [a, b] = [several.split('::'), of[i]!.at.split('::')];
      while (a.length > 1 && b.length > 1 && a.at(-1) === b.at(-1)) { a.pop(); b.pop(); }
      const [all, one] = [a.join('::'), b.join('::')];
      if (seen.has(`${all} ${one}`)) continue;
      seen.add(`${all} ${one}`);
      const within = (place: string): boolean => place === one || place.startsWith(`${one}::`);
      const dropped = new Set([...failed, ...of.flatMap((c, j) => ([...failed].some((k) => of[k]!.contract === c.contract && within(of[k]!.at) && of[k]!.oneOf.includes(c.at)) ? [j] : []))]);
      const places = [...dropped].map((k) => of[k]!.at);
      const question: Goal = { goal: 'owed', dropped, joined, failed: (p) => places.some((q) => p === q || p.startsWith(`${q}::`)) };
      const like = reread([[all, one]]);
      const found = await standing(model, ask, scope, reread, like, await askGroup(model, ask, like, question), question, [[all, one]]);
      if (found.outcome.status !== 'unsat' || found.open !== undefined) answer = { ...found, without: dropped };
    }
    return answer;
  };

  return {
    system: contractRef(decomposition.system),
    shortId: decomposition.system.shortId,
    subject: decomposition.system.subject,
    part: systemPart,
    components: decomposition.components.map((c) => ({
      contract: contractRef(c.contract),
      shortId: c.contract.shortId,
      part: partAt(model, c),
    })),
    gamma: groupGamma.edges,
    ...factsStated(facts),
    notEncoded,
    refused,
    census,
    standDown,
    refusedClasses: () => refusedClassesOf(model, [system, ...components], prepared.gamma),
    baseline: async (opts) => {
      let checks = 0;
      const ask: RunWith = async (assertions, clauses, beside) => { checks += 1; return (await run(assertions, clauses, beside, opts)).outcome; };
      const { outcome: zero, open, unless } = await askTogether(
        model,
        ask,
        facts,
        { assumed: [{ name: `${decomposition.system.qualifiedName}::assume`, contract: system }], premises: premises.map(heldAs), gamma: groupGamma.rows },
      );
      const assumed = 'the top requirement’s assumption';
      const doubt = zero.status !== 'sat' ? null : withoutRefused(zeroDoubt(model, rereadPoint(zero), components));
      const of = `the sub-contracts, the connections and ${assumed}`;
      const clash = zero.status === 'unsat' ? zero : unless;
      const without = clash !== undefined ? missingParts(model, decomposition, read, [system, ...components]) : [];
      const asked = (zero.status === 'sat' && open === undefined) || without.length > 0 ? await askBuilt(model, ask, prepared, decomposition, read, without.length > 0, { name: `${decomposition.system.qualifiedName}::assume`, words: assumed }) : undefined;
      if (asked === undefined || (open !== undefined && without.length === 0)) return { outcome: zero, of, whole: false, doubt, checks, ...(open === undefined ? {} : { open }) };
      const instead = without.length > 0 && asked.outcome.status === 'sat' ? cannotBeWithout(clash!, of, without) : null;
      return { ...asked, doubt: instead ?? doubt ?? asked.doubt, beyond: asked.doubt, checks };
    },
    linkFaults,
    obligationThree: async (failed, opts, failedLinks) => {
      const dropped = failed;
      const kept = premises.filter((p) => !dropped.has(p.index));
      // A failed link withholds the equalities every carrier path of which holds one; nothing else changes.
      const withheld =
        failedLinks === undefined || failedLinks.size === 0
          ? new Set<ElementId>()
          : withheldEdges(links.paths, failedLinks);
      const keptGamma = withheld.size === 0 ? groupGamma.rows : groupGamma.rows.filter((g) => !withheld.has(g.edge.id));
      let sent = { checks: 0, logic: '', fragment: 'qf-lra' as Fragment };
      // A part that has broken a promise has other values than the file gives it, and is one of its type all the same.
      const broken = [...dropped].flatMap((i) => components[i]?.at?.place ?? []);
      const isBroken = (place: string): boolean => broken.some((b) => place === b || place.startsWith(`${b}::`));
      const asking: RunWith = async (assertions, clauses, more) => {
        const r = await run(assertions, clauses, more, opts);
        sent = { checks: sent.checks + 1, logic: r.logic, fragment: r.fragment };
        return r.outcome;
      };
      const isKept = (g: EncodedGamma): boolean => !withheld.has(g.edge.id);
      const first = await standing(model, asking, scope, reread, read, await askWith(
        model,
        asking,
        whereFailed(facts, groupGamma.rows, isBroken, isKept),
        { assumed: [], premises: kept.map(heldAs), gamma: keptGamma, denied: { name: `${decomposition.system.qualifiedName}::nf`, contract: system, half: 'nf' } },
      ), { goal: 'owed', dropped, joined: isKept, failed: isBroken });
      const { outcome, confirm, open } = await brokenByOne(first, asking, isKept, dropped);
      if (open !== undefined) {
        return { ...sent, status: 'undecided', code: REFINEMENT_UNDECIDED_CODE, detail: open, witness: [], witnessConfirmed: false };
      }
      const injected = injectedOutcome(outcome, sent, confirm);
      // The rows of {@link guarded}, for a cut set and for its absence.
      if (injected.status === 'fails' && refusedGamma.length > 0) {
        return {
          ...injected,
          status: 'undecided',
          code: 'verification/not-evaluable',
          witnessConfirmed: false,
          detail:
            `a counterexample was found over a PARTIAL connection set: ` +
            `${refusedGamma.map((r) => `${r.qualifiedName}: ${reasonOf(r)}`).join('; ')} was refused by a gate and may ` +
            'exclude this point',
        };
      }
      const why = injected.status === 'fails' ? untold(model, scope.facts, scope.at) : undefined;
      if (why !== undefined) return { ...injected, status: 'undecided', code: REFINEMENT_UNDECIDED_CODE, detail: why, witness: [], witnessConfirmed: false };
      return injected;
    },
  };
}

/**
 * The name a component's normal form is asserted under: its contract's, and
 * the part's beside it where the contract is a component more than once
 * ({@link satisfiersOf}), so an unsat core names which of them it holds.
 */
function premiseName(c: EncodedContract, all: readonly EncodedContract[]): string {
  const twice = all.filter((o) => o.contract.id === c.contract.id).length > 1;
  const at = c.part ?? c.interface;
  return twice && at ? `${c.contract.qualifiedName} on ${c.at?.place ?? at.qualifiedName}` : c.contract.qualifiedName;
}

/**
 * One solver answer about an injected obligation (3), through the witness gate.
 *
 * THE GATE IS NOT OPTIONAL HERE EITHER. A `sat` is the counterexample that
 * makes a fault set a cut set, and a counterexample this tool's own evaluator
 * cannot reproduce is an encoder defect rather than a failure of the
 * architecture — so it comes back `undecided`, and the enumeration above is
 * then forbidden to claim the absence of a single point of failure.
 */
function injectedOutcome(
  outcome: CheckOutcome,
  shape: { checks: number; logic: string; fragment: Fragment },
  confirm: (values: PointValues) => { ok: true } | { ok: false; why: string },
): InjectedOutcome {
  if (outcome.status === 'unsat') {
    return { ...shape, status: 'holds', code: null, detail: '', witness: [], witnessConfirmed: false };
  }
  if (outcome.status !== 'sat') {
    return {
      ...shape,
      status: 'undecided',
      code: outcome.status === 'unknown' ? 'verification/timeout' : 'verification/not-evaluable',
      detail:
        outcome.status === 'unknown'
          ? `unknown after ${outcome.timeoutMs} ms (${outcome.reason || 'no reason given'})`
          : `the solver refused the script this tool produced: ${outcome.reason}. That is a defect in ` +
            'this tool, not in the model',
      witness: [],
      witnessConfirmed: false,
    };
  }
  const confirmation = confirm(rereadPoint(outcome));
  if (!confirmation.ok) {
    return {
      ...shape,
      status: 'undecided',
      code: 'verification/not-evaluable',
      detail:
        `a counterexample was found and this tool’s own evaluator would not confirm it: ` +
        `${confirmation.why}. A counterexample this tool cannot reproduce is not evidence that the ` +
        'top event occurs',
      witness: outcome.witness,
      witnessConfirmed: false,
    };
  }
  return {
    ...shape,
    status: 'fails',
    code: null,
    detail: `witness ${witnessSentence(outcome.witness)} (stored magnitudes), ${REREAD}`,
    witness: outcome.witness,
    witnessConfirmed: true,
  };
}

/* ──────────────────── assume–guarantee composition (opt-in) ──────────────── */

/*
 * `contracts --compose`: does the provider's guarantee discharge the consumer's assumption?
 *
 * The reading is Benveniste et al., "Contracts for System Design" (Foundations and Trends in EDA,
 * 2015): a contract is the pair (A, G) with the saturated form `nf(C) = ¬A ∨ G`, and two contracts
 * composed over a connection are COMPATIBLE where the environment the one gives the other
 * satisfies the other's assumption. Here, for one `assume` clause `a` of contract U (read at the
 * part that satisfies it): the contracts of the parts reached through the model's own equalities
 * (a `bind`, a directional item flow — {@link buildGamma}) together with those equalities must
 * entail `a`. NO SYSTEM CONTRACT IS NEEDED: unlike `refine`'s obligation (4), which reads the
 * siblings of one decomposition, this reads whatever the wiring reaches.
 *
 * Premises are normal forms `¬A_P ∨ G_P`, never bare guarantees: a provider whose own assumption
 * nothing discharges promises nothing, so the chain a←b←c is closed by c's guarantee discharging
 * b's assumption and not by b's guarantee alone. The consumer itself is never a premise (an
 * assumption is not proved from the contract that makes it), which is also what stops two contracts
 * discharging each other in a circle. A refused conjunct of a provider's `assume` withholds the
 * provider (see {@link encodeContract}); a refused equality reaching the clause makes a non-proof
 * undecided, never "open" or "refuted" — dropping a premise can only cost a proof.
 */

/** What one assumption came to under composition. */
export type ComposeOutcome = 'discharged' | 'refuted' | 'open' | 'undecided';

/** One `assume` clause, read against the guarantees the wiring reaches. */
export interface ComposeRow {
  /** The contract the clause belongs to, and the part it is read at. */
  contract: ContractRef;
  part: ContractRef | null;
  /** The interface usage the clause was instantiated at, when it sits on an interface contract. */
  interface?: ContractRef;
  assumption: { id: ElementId; qualifiedName: string; expression: string; written?: string };
  outcome: ComposeOutcome;
  /** The contracts (at their parts or interface usages) whose guarantees were premises of the answer. */
  providers: Array<{ contract: ContractRef; part: ContractRef | null; interface?: ContractRef }>;
  /** Branchable cause of an `open` / `undecided` row; `null` otherwise. */
  reason: string | null;
  detail: string;
  /** The counterexample of a `refuted` row, in stored magnitudes. */
  witness: WitnessValue[];
  witnessConfirmed: boolean;
  checks: number;
}

/** The run. */
export interface ComposeResult {
  rows: ComposeRow[];
  bindEqualities: number;
  itemFlows: number;
  notEncoded: UnencodedConnection[];
  /** Part-bound contract instances — unchanged by interface contracts. */
  contracts: number;
  /** Interface contracts that supplied an assumption, present only when there is at least one. */
  interfaceContracts?: number;
  /** `(interface contract, usage)` pairs instantiated, present only when there is at least one. */
  interfaceInstances?: number;
  /** Interface contracts with no accepted usage, present only when there is at least one. */
  uninstantiated?: number;
  checks: number;
  timeoutMs: number | undefined;
}

/** Options of {@link checkCompose}. */
export interface ComposeOptions {
  backend: Z3Backend;
  /** Only the assumptions of the contract(s) at this element: a requirement, or a part that satisfies one. */
  elementId?: ElementId;
  timeoutMs?: number;
}

/* ─────────────────────── contracts on interface definitions ──────────────── */

/** One accepted or refused instantiation of an interface contract at a usage. */
interface InterfaceInstance {
  usage: ElementRecord;
  /** The end pairing, when the usage maps both ends. */
  pairs?: PairedEnd[];
  /** Why the usage has no clause instance; absent when it has one. */
  reason?: string;
  detail?: string;
}

/** A contract whose subject is an interface definition, and every usage typed by it. */
interface InterfaceBinding {
  contract: Contract;
  definition: ElementRecord;
  instances: InterfaceInstance[];
}

/** The end names a contract's clause paths pass through (`s.<end>…`). */
function clauseEndNames(model: Model, contract: Contract): Set<string> {
  const out = new Set<string>();
  const subject = contract.subject?.name;
  if (subject === undefined) return out;
  for (const clause of [...contract.assumptions, ...contract.guarantees]) {
    const body = parseRelationBody(clause.expression);
    if (!body) continue;
    for (const name of namesReadIn(body.node)) {
      const segs = name.split('.');
      if (segs.length >= 2 && segs[0] === subject) out.add(segs[1]!);
    }
  }
  return out;
}

/** The name an end is written by, if it has one. */
function endNameOf(model: Model, end: ElementRecord): string | undefined {
  return effectiveNameOf(model, end) ?? end.declaredName;
}

/**
 * Whether the usage's own definition `d` redefines an end a clause names.
 *
 * The clause names the subject definition's end; if the usage's type redefines
 * that end, the quantity the clause maps to is not the one the contract was
 * written about, and no substitution is sound.
 */
function redefinedUsedEnd(
  model: Model,
  d: ElementRecord,
  subjectDef: ElementRecord,
  usedNames: ReadonlySet<string>,
): string | undefined {
  if (d.id === subjectDef.id) return undefined;
  const usageEnds = definitionEndsFor(model, d.id);
  for (const name of usedNames) {
    const declared = definitionEndsFor(model, subjectDef.id).find((e) => endNameOf(model, e) === name);
    const redefined = usageEnds.find((e) => endNameOf(model, e) === name);
    if (declared !== undefined && redefined !== undefined && redefined.id !== declared.id) return name;
  }
  return undefined;
}

/** Every contract whose subject is an interface definition, with its typed usages. */
function interfaceBindings(model: Model, contracts: readonly Contract[]): InterfaceBinding[] {
  const out: InterfaceBinding[] = [];
  const usages = model.all().filter((e) => e.eClass === 'InterfaceUsage' && isUserModelElement(model, e));
  for (const contract of contracts) {
    let definition: ElementRecord | undefined;
    for (const ref of contract.satisfiedBy) {
      const el = model.get(ref.id);
      if (el?.eClass === 'InterfaceDefinition') {
        definition = el;
        break;
      }
    }
    if (definition === undefined) continue;
    const usedNames = clauseEndNames(model, contract);
    const instances: InterfaceInstance[] = [];
    for (const usage of usages) {
      const defs = declaredDefinitions(model, usage.id);
      if (defs.length === 0) continue;
      if (defs.length > 1) {
        instances.push({
          usage,
          reason: 'multiple-typings',
          detail: `the interface usage has ${defs.length} declared typings; one is needed to read the ends`,
        });
        continue;
      }
      const d = defs[0]!;
      if (d.id !== definition.id && !generalizationsOf(model, d.id).some((g) => g.id === definition.id)) continue;
      const redefined = redefinedUsedEnd(model, d, definition, usedNames);
      if (redefined !== undefined) {
        instances.push({
          usage,
          reason: 'redefined-end',
          detail: `\`${model.qualifiedName(d.id)}\` redefines the \`${redefined}\` end the clause names, so the clause is not about this usage's end`,
        });
        continue;
      }
      const pairing = pairEndsAgainst(model, usage.id, definition.id);
      if (!('pairs' in pairing)) {
        instances.push({ usage, reason: pairing.reason, detail: pairing.detail });
        continue;
      }
      const mismatches = endMismatchesAgainst(model, usage.id, definition.id);
      if (mismatches.length > 0) {
        instances.push({ usage, reason: 'end-not-conforming', detail: endMismatchDetail(model, mismatches) });
        continue;
      }
      instances.push({ usage, pairs: pairing.pairs });
    }
    out.push({ contract, definition, instances });
  }
  return out;
}

/** The sentence a refused end mapping reads. */
function endMismatchDetail(model: Model, mismatches: readonly EndMismatch[]): string {
  return mismatches
    .map(
      (m) =>
        `\`${endNameOf(model, m.end) ?? 'end'}\` ${m.reason === 'conjugation' ? 'needs the conjugate port' : 'is not classified by the end definition'}`,
    )
    .join('; ');
}

/** A feature named by `segs` on `baseId`, `'ambiguous'`, or `undefined`. */
function resolveSuffixFeature(
  model: Model,
  baseId: ElementId,
  segs: readonly string[],
): ElementRecord | 'ambiguous' | undefined {
  let cur = model.get(baseId);
  for (const seg of segs) {
    if (cur === undefined) return undefined;
    const matches = effectiveFeatures(model, cur.id).filter((f) => (effectiveNameOf(model, f) ?? f.declaredName) === seg);
    if (matches.length === 0) return undefined;
    if (matches.length > 1) return 'ambiguous';
    cur = matches[0];
  }
  return cur;
}

/** One clause instantiated at the actual end features, or why it could not be. */
type InterfaceClauseInstantiation = { row: RelationRow } | { reason: string; detail: string };

/**
 * Read one clause of an interface contract at one usage's ends.
 *
 * The contract is written over the subject (`s.<end>…`); the usage maps each
 * end to an actual feature (`a.p`, `b.q`). Every path is re-rooted at that
 * feature's SUFFIX, and the variable symbol is the actual path
 * (`Cmp::a::p::rate`) — per usage, so two usages of one part do not share a
 * symbol. No equality between the interface end and the actual feature is
 * invented: the clause is read at the actual feature itself.
 */
function instantiateInterfaceClause(
  model: Model,
  clause: Contract['assumptions'][number],
  contract: Contract,
  definition: ElementRecord,
  pairs: readonly PairedEnd[],
  memo: DerivationMemo,
): InterfaceClauseInstantiation {
  const written = parseRelationBody(clause.expression);
  if (!written) return { reason: 'unread-clause', detail: `\`${clause.expression}\` does not parse as a relation` };
  const clauseEl = model.get(clause.id);
  const body = lowerQualifiedBody(model, written, clauseEl?.ownerId ?? clause.id);
  const subject = contract.subject?.name;
  if (subject === undefined) {
    return { reason: 'not-through-end', detail: 'the contract names no subject, so no clause path can be re-rooted at an end' };
  }
  const byEnd = new Map<string, PairedEnd>();
  for (const p of pairs) {
    const name = endNameOf(model, p.end);
    if (name !== undefined) byEnd.set(name, p);
  }
  const names = namesReadIn(body.node).filter((n) => !body.literals.has(n));
  const nameToId = new Map<string, ElementId>();
  const roots = new Map<string, { related: ElementId; suffix: string[] }>();
  for (const name of new Set(names)) {
    const segs = name.split('.');
    if (segs.length < 3 || segs[0] !== subject) {
      return {
        reason: 'not-through-end',
        detail: `\`${name}\` is not a path through the contract subject \`${subject}\` and an end`,
      };
    }
    const end = segs[1]!;
    const pair = byEnd.get(end);
    if (pair === undefined) {
      return {
        reason: 'unknown-end',
        detail: `\`${end}\` is not an end of the interface definition \`${definition.declaredName ?? model.qualifiedName(definition.id)}\``,
      };
    }
    const suffix = segs.slice(2);
    const leaf = resolveSuffixFeature(model, pair.related, suffix);
    if (leaf === 'ambiguous') {
      return { reason: 'ambiguous-feature', detail: `\`${suffix.join('.')}\` names more than one feature on \`${model.qualifiedName(pair.related)}\`` };
    }
    if (leaf === undefined) {
      return {
        reason: 'unresolved-feature',
        detail: `\`${suffix.join('.')}\` names no feature on \`${model.qualifiedName(pair.related)}\``,
      };
    }
    nameToId.set(name, leaf.id);
    roots.set(name, { related: pair.related, suffix });
  }

  if (clauseEl !== undefined) {
    const shadowed = shadowedNamesOf(model, clauseEl, names);
    if (shadowed.length > 0) {
      return {
        reason: 'unread-clause',
        detail: `\`${shadowed.join('`, `')}\` is shadowed by a feature the clause's own scope declares, so it is not read`,
      };
    }
  }

  const reading = gateRelation(
    model,
    body.node,
    nameToId,
    body.literals,
    body.hadUnit,
    memo,
    body.node.kind === 'ref' && !body.hadUnit,
    clause.expression,
  );
  for (const v of reading.variables) {
    const root = roots.get(v.path);
    if (root === undefined) continue;
    v.qualifiedName = `${effectiveQualifiedName(model, root.related)}::${root.suffix.join('::')}`;
    delete v.instance;
    delete v.symbol;
  }
  return {
    row: {
      id: clause.id,
      baseId: clause.id,
      qualifiedName: clause.qualifiedName,
      expression: clause.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable: reading.encodable,
    },
  };
}

/** An interface contract instantiated at one usage, encoded like a part-bound contract. */
function encodeInterfaceContract(
  model: Model,
  contract: Contract,
  usage: ElementRecord,
  rows: EncodedRow[],
): EncodedContract {
  const encoded = encodeContract(contract, null, new Map([[contract.id, rows]]));
  return { ...encoded, interface: refOf(model, usage) };
}

/** The undecided row a refused interface instantiation is reported as, one per `assume` clause. */
function interfaceRefusalRows(
  model: Model,
  contract: Contract,
  usage: ElementRecord | undefined,
  reason: string,
  detail: string,
): ComposeRow[] {
  return contract.assumptions.map((clause) => ({
    contract: contractRef(contract),
    part: null,
    ...(usage !== undefined ? { interface: refOf(model, usage) } : {}),
    assumption: { id: clause.id, qualifiedName: clause.qualifiedName, expression: clause.expression },
    outcome: 'undecided' as const,
    providers: [],
    reason,
    detail,
    witness: [],
    witnessConfirmed: false,
    checks: 0,
  }));
}

const sameContractAt = (a: EncodedContract, b: EncodedContract): boolean => a === b;

/** Does the point `witness` give what one of `clauses` calls by its full name another number than the one it has for good? Then it is no counterexample. */
function movedFromFullName(model: Model, clauses: readonly EncodedRow[], witness: readonly WitnessValue[]): string | undefined {
  for (const { row } of clauses) for (const v of row.vars.filter((x) => isQualified(x.path))) {
    const stated = statedByQualifiedName(model, v.path, model.get(row.baseId)?.ownerId ?? row.baseId);
    const at = witness.find((w) => w.symbol === (v.symbol ?? v.qualifiedName))?.value;
    if (stated !== undefined && at !== undefined && at !== Number(stated.number)) return `the promises and the connections alone do not give it, and the counterexample found gives \`${v.path}\` another number than the ${stated.number} that is stated for it`;
  }
  return undefined;
}

/** The reads of one row's encoding. */
const readsOf = (r: EncodedRow): string[] => r.encoded?.reads ?? [];

/**
 * Judge every `assume` clause of every part-bound contract against the guarantees the model's
 * equalities reach. Asynchronous only because the solver is.
 */
export async function checkCompose(model: Model, opts: ComposeOptions): Promise<ComposeResult> {
  const prepared = prepare(model, false);
  const first = await composeOnce(model, prepared, opts, false);
  if (first.loose.length === 0) return first.result;
  // What the letter of `a::c` alone promises of a part is no premise, and no answer it would change is given.
  const other = await composeOnce(model, prepared, opts, true);
  const rows = first.result.rows.map((row, i): ComposeRow =>
    other.result.rows[i]?.outcome === row.outcome
      ? row
      : { ...row, outcome: 'undecided', reason: 'usage-path-spelling', detail: spellingSentence(model, first.loose), witness: [], witnessConfirmed: false },
  );
  return { ...first.result, rows, checks: first.result.checks + other.result.checks };
}

/** Every promise at every part of the systems that promise something ({@link promisesIn}), each named by its place, and the γ of each. */
function promisedParts(model: Model, prepared: Prepared, withLetter: boolean): {
  enc: EncodedContract[];
  /** Those asked for: at the parts of what the text promises something of. With what may be promised there and cannot be placed. */
  asked: Map<EncodedContract, readonly ElementRecord[]>;
  /** The equalities of them all, and of what else is `stated` of beside. */
  gamma: (stated: Stated) => StatedGamma[];
  loose: Component[];
  /** The types and usages the promises are of, by name: a part of none itself, unless something is promised of it. */
  systems: ReadonlySet<string>;
} {
  const promises = promisesIn(model);
  const holders = new Set(promises.written.map((p) => p.holder.id));
  const roots = new Map<ElementId, ElementRecord>(promises.written.map((p) => [p.holder.id, p.holder]));
  for (const el of model.all()) {
    if (STEP_KINDS.has(el.eClass) && el.attrs.isLibrary !== true && el.ownerId !== null && model.get(el.ownerId)?.eClass.endsWith('Package') === true) roots.set(el.id, el);
  }
  const satisfiers = new Map(prepared.contracts.map((c) => [c.id, new Set(satisfiersOf(model, c).map((p) => p.id))]));
  const found: { c: EncodedContract; order: number; heir: boolean; asked?: readonly ElementRecord[] }[] = [];
  const loose: Component[] = [];
  const within: ((stated: Stated) => StatedGamma[])[] = [() => saidOfOwn(model, prepared.gamma.encoded, new Set()).map((g) => ({ g, rebase: (name: string) => name })), (stated) => gammaAround(model, prepared, { ...stated, roots: new Map([...stated.roots].filter(([name]) => !systems.has(name))) })];
  const systems = new Set<string>();
  for (const root of roots.values()) {
    const here = promises.of(root);
    if (here.held.length === 0 && here.loose.length === 0) continue;
    const rebase = inSystem(model, root, effectiveQualifiedName(model, root.id));
    const before = found.length;
    for (const [k, h] of [...here.held, ...here.loose].entries()) {
      const byLetter = k >= here.held.length;
      const at = placeName(model, root, h.place);
      for (const [order, contract] of prepared.contracts.entries()) {
        if (!satisfiers.get(contract.id)!.has(h.promise.source.id) || !makes(h.promise, contract)) continue;
        if (byLetter) loose.push({ contract, part: h.promise.source, promise: h.promise, at, oneOf: [], byThat: h.byThat });
        if (byLetter && !withLetter) continue;
        const c = settledContract(model, prepared, placed(model, prepared, contract, h.promise, at, rebase));
        found.push({ c, order, heir: h.promise.holder.id !== root.id, ...(!byLetter && holders.has(root.id) ? { asked: [...here.open, ...here.openOfItself] } : {}) });
      }
    }
    const mine = found.slice(before).map((f) => f.c);
    systems.add(effectiveQualifiedName(model, root.id));
    within.push((stated) => gammaIn(model, prepared.gamma.encoded, root, effectiveQualifiedName(model, root.id), rebase, mine, stated.joining));
  }
  // In the model's order, and first where it is written.
  found.sort((a, b) => a.order - b.order || Number(a.heir) - Number(b.heir));
  return { enc: found.map((f) => f.c), asked: new Map(found.flatMap((f) => (f.asked === undefined ? [] : [[f.c, f.asked] as const]))), gamma: (stated) => within.flatMap((of) => of(stated)), loose, systems };
}

async function composeOnce(model: Model, prepared: Prepared, opts: ComposeOptions, withLetter: boolean): Promise<{ result: ComposeResult; loose: Component[] }> {
  const { enc: partEnc, asked, gamma: gammaOf, loose, systems } = promisedParts(model, prepared, withLetter);

  // Contracts on an interface definition are instantiated at every connected
  // interface usage, not at the definition: the clause's `s.<end>` is re-rooted
  // at the usage's actual feature (see `instantiateInterfaceClause`).
  const memo: DerivationMemo = new Map();
  const interfaceEnc: EncodedContract[] = [];
  const interfaceRows: ComposeRow[] = [];
  let interfaceContracts = 0;
  let interfaceInstances = 0;
  let uninstantiated = 0;
  for (const binding of interfaceBindings(model, prepared.contracts)) {
    const contractInScope = opts.elementId === undefined || binding.contract.id === opts.elementId;
    const instances =
      opts.elementId === undefined || contractInScope
        ? binding.instances
        : binding.instances.filter((i) => i.usage.id === opts.elementId);
    if (!contractInScope && instances.length === 0) continue;
    interfaceContracts += 1;
    let accepted = 0;
    if (instances.length === 0) {
      interfaceRows.push(
        ...interfaceRefusalRows(
          model,
          binding.contract,
          undefined,
          'uninstantiated-interface',
          'no connected interface usage is typed by the contract subject, so the contract has no end mapping',
        ),
      );
    }
    for (const instance of instances) {
      if (instance.reason !== undefined) {
        interfaceRows.push(
          ...interfaceRefusalRows(model, binding.contract, instance.usage, instance.reason, instance.detail ?? ''),
        );
        continue;
      }
      if (prepared.rows.get(satisfiedBy(binding.contract.id, instance.usage.id))?.some((r) => r.row.encodable === UNREAD_BODY) === true) {
        interfaceRows.push(...interfaceRefusalRows(model, binding.contract, instance.usage, UNREAD_BODY.reason, UNREAD_BODY.detail));
        continue;
      }
      accepted += 1;
      interfaceInstances += 1;
      const encodedRows: EncodedRow[] = [];
      for (const clause of [...binding.contract.assumptions, ...binding.contract.guarantees]) {
        const instantiated = instantiateInterfaceClause(
          model,
          clause,
          binding.contract,
          binding.definition,
          instance.pairs ?? [],
          memo,
        );
        if ('reason' in instantiated) {
          // A refused `assume` is a row; a refused `require` is dropped, which
          // only weakens the normal form used as a premise.
          if (clause.role === 'assume') {
            interfaceRows.push(
              ...interfaceRefusalRows(
                model,
                binding.contract,
                instance.usage,
                instantiated.reason,
                instantiated.detail,
              ),
            );
          }
          continue;
        }
        encodedRows.push(encodeRow(instantiated.row));
      }
      interfaceEnc.push(encodeInterfaceContract(model, binding.contract, instance.usage, encodedRows));
    }
    if (accepted === 0) uninstantiated += 1;
  }

  // What a system asserts is its own; what a part asserts that something is promised of, or that is in one, is no promise of it.
  const promisedAt = new Set([...partEnc, ...interfaceEnc].flatMap((c) => c.at?.place ?? []));
  const isMade = (place: string): boolean => !systems.has(place) || promisedAt.has(place);
  const apart = readWithFacts(model, prepared, [...partEnc, ...interfaceEnc], gammaOf, true, undefined, isMade);
  const enc = apart.contracts;
  const factsAll = sortFacts(model, prepared, apart, { isSystem: (place) => systems.has(place) && !promisedAt.has(place), isMade, promised: enc, asked: enc });
  // What the text states once is said of each system it is of, and once of each.
  const gammaAll = [...new Map(apart.gamma.map((g) => [[g.edge.kind, g.row.row.baseId, ...g.row.row.vars.map((v) => v.qualifiedName)].join('\n'), g])).values()];
  const stated = [...gammaAll, ...(factsAll?.sure ?? []).map(asGamma)];
  const openAt = new Map(partEnc.flatMap((c, i) => (asked.has(c) ? [[enc[i]!, asked.get(c)!] as const] : [])));
  const samePart = (a: EncodedContract, b: EncodedContract): boolean => a.at !== undefined && a.at.place === b.at?.place;
  const rows: ComposeRow[] = [...interfaceRows];
  let checks = 0;

  for (const u of enc) {
    if (u.interface === undefined && !openAt.has(u)) continue;
    if (
      opts.elementId !== undefined &&
      u.contract.id !== opts.elementId &&
      u.part?.id !== opts.elementId &&
      u.interface?.id !== opts.elementId
    ) {
      continue;
    }
    for (const a of u.assumptions) {
      const base = {
        contract: contractRef(u.contract),
        part: u.part,
        ...(u.interface !== undefined ? { interface: u.interface } : {}),
        assumption: { id: a.row.baseId, qualifiedName: a.row.qualifiedName, expression: a.row.expression },
        witness: [] as WitnessValue[],
        witnessConfirmed: false,
      };
      if (!a.encoded) {
        rows.push({
          ...base,
          outcome: 'undecided',
          providers: [],
          reason: a.refusal?.reason ?? 'unparseable',
          detail: `the clause was not read by a gate (${a.refusal?.reason ?? 'unparseable'}: ${a.refusal?.detail ?? 'no readable body'}), so no guarantee is compared to it`,
          checks: 0,
        });
        continue;
      }

      const open = openAt.get(u) ?? [];
      if (open.length > 0) {
        rows.push({ ...base, outcome: 'undecided', providers: [], reason: 'unplaced-promise', detail: `${open.map((o) => unplacedSentence(model, o)).join('; ')}, so nothing is claimed`, checks: 0 });
        continue;
      }

      // The providers closure: contracts whose guarantee shares a γ class with this clause's
      // symbols, then every one whose guarantee shares a symbol or a γ class with what those read, to a fixpoint: `y > 3`
      // beside `u > y` says as much of u as a promise that names it, and a counterexample that breaks it is none. Never the
      // consumer itself nor another contract of the consumer's own part (a part's other promises are not what the wiring
      // delivers to it).
      const chain: EncodedContract[] = [];
      const seeds = new Set<string>(readsOf(a));
      const queue: string[][] = [readsOf(a)];
      const withheld: EncodedContract[] = [];
      /** What the providers read: what another promise says of it is said beside theirs, with no equality between them. */
      const promised = new Set<string>();
      while (queue.length > 0) {
        const symbols = queue.shift()!;
        const viaClass = new Set<string>();
        for (const g of reachableGamma(stated, symbols)) for (const s of readsOf(g.row)) viaClass.add(s);
        for (const p of enc) {
          if (sameContractAt(p, u) || samePart(p, u) || chain.includes(p) || withheld.includes(p) || p.nf === null) continue;
          // An interface instance reads actual feature symbols (`Cmp::a::p::rate`),
          // so it can be matched directly with a contract that reads the same
          // actual symbol: the equalities γ carries do not name interface ends.
          // Two usages of one part still have distinct symbols, so this cannot
          // join two different usages.
          const direct =
            u.interface !== undefined || p.interface !== undefined || chain.some((c) => c.interface !== undefined);
          const touches = p.guarantees.some((g) => readsOf(g).some((s) => viaClass.has(s) || promised.has(s) || (direct && seeds.has(s))));
          if (!touches) continue;
          if (p.hasRefusedAssumption) {
            withheld.push(p);
            continue;
          }
          chain.push(p);
          const read = [...p.assumptions, ...p.guarantees].flatMap(readsOf);
          for (const s of read) {
            seeds.add(s);
            promised.add(s);
          }
          queue.push(read);
        }
      }
      const joined = reachableGamma(stated, [...seeds]);
      const gammaRows = joined.filter((g) => g.fact === undefined);
      const reached = reachedOfScript([{ ...u, assumptions: [a], guarantees: [] }, ...chain], joined);
      const refusedGamma = refusedGammaIn(prepared.gamma, reached);
      const isOwn = (p: EncodedContract): boolean => sameContractAt(p, u) || samePart(p, u);
      // A contract no promise of which was read is in neither list, and may exclude the point as well.
      const unread = enc.filter((p) => !isOwn(p) && p.nf === null && p.guarantees.some((g) => g.encoded === undefined));
      const withheldReach = withheldIn([...withheld, ...chain.filter((c) => c.hasRefusal), ...unread.filter((p) => chain.length > 0 || saysMore(p))], reached);
      // What is promised beside in the systems of the providers, and in that of the consumer: nothing asked reads it, and where it cannot be kept there is no such
      // system, so that anything would be said of it.
      const providing = systemsOf(systems, [u, ...chain]);
      const beside = enc.filter((p) => !isOwn(p) && p.nf !== null && !p.hasRefusedAssumption && p.at !== undefined && providing.has(systemOf(systems, p.at.place) ?? p.at.place) && !chain.includes(p));
      const facts = factsFor(prepared, factsAll, gammaAll, joined, [...seeds, ...clausesOf(beside).flatMap(readsOf)], [u, ...chain], systems);
      const heldAs = (p: EncodedContract): Held => ({ name: premiseName(p, enc), contract: p });
      const alsoPromised = beside.map(heldAs);
      const providers = chain.map((p) => ({
        contract: contractRef(p.contract),
        part: p.part,
        ...(p.interface !== undefined ? { interface: p.interface } : {}),
      }));

      const together = [...new Set([...seeds, ...joined.flatMap((g) => readsOf(g.row))])].flatMap((symbol) => apart.shared.get(symbol) ?? []);
      if (together.length > 0) {
        rows.push({ ...base, outcome: 'undecided', providers, reason: 'stated-of-a-type', detail: misreadSentence(together), checks: 0 });
        continue;
      }
      if (chain.length === 0) {
        // Not an environment assumption when the wiring reaches this contract's part, or a provider's, and the contract
        // is stated of the type ({@link typeReadComponents}).
        const byType = [
          ...typeReadComponents(model, null, [u], prepared.gamma),
          ...typeReadComponents(model, null, enc.filter((p) => p !== u), { encoded: gammaRows }),
        ];
        if (byType.length > 0) {
          rows.push({
            ...base,
            outcome: 'undecided',
            providers,
            reason: 'stated-of-a-type',
            detail: typeReadSentence(byType),
            checks: 0,
          });
        } else if (refusedGamma.length > 0 || withheldReach.length > 0) {
          rows.push({
            ...base,
            outcome: 'undecided',
            providers,
            reason: refusedGamma[0]?.reason ?? 'withheld-provider',
            detail: refusedDetail(refusedGamma, withheldReach, 'no guarantee could be compared to this assumption'),
            checks: 0,
          });
        } else {
          rows.push({
            ...base,
            outcome: 'open',
            providers,
            reason: gammaRows.length === 0 ? 'unconnected' : 'unpromised',
            detail:
              gammaRows.length === 0
                ? 'no equality (a `bind` or an item flow) reaches what this assumption reads: it is an environment assumption, listed and never a failure'
                : 'an equality reaches what this assumption reads, but no contract on the other side guarantees anything over it: it is an environment assumption, listed and never a failure',
            checks: 0,
          });
        }
        continue;
      }

      const variables = [...a.vars, ...chain.flatMap((p) => p.vars), ...gammaRows.flatMap((g) => g.row.vars)];
      const nonlinear = a.encoded.nonlinear || chain.some((p) => p.nonlinear) || gammaRows.some((g) => g.row.encoded?.nonlinear === true);
      const syntacticNonlinear = a.encoded.syntacticNonlinear || chain.some((p) => p.syntacticNonlinear) || gammaRows.some((g) => g.row.encoded?.syntacticNonlinear === true);
      const where = u.interface !== undefined ? ` on ${u.interface.qualifiedName}` : '';
      const own = { ...u, assumptions: [a], guarantees: [] as EncodedRow[] };
      const question: Question = { assumed: [], premises: chain.map(heldAs), gamma: gammaRows, denied: { name: `${u.contract.qualifiedName}::assume${where}`, contract: own, half: 'assumptions' } };
      const run: RunWith = async (assertions, _clauses, more) => {
        checks += 1;
        const beside = [...more, ...clausesOf(alsoPromised.map((h) => h.contract)).filter((r) => r.encoded !== undefined)];
        const script = scriptOf(assertions, [...variables, ...beside.flatMap((r) => r.vars)], {
          nonlinear: nonlinear || beside.some((r) => r.encoded?.nonlinear === true),
          syntacticNonlinear: syntacticNonlinear || beside.some((r) => r.encoded?.syntacticNonlinear === true),
        });
        return opts.backend.check(script.text, { timeoutMs: opts.timeoutMs, variables: script.symbols });
      };
      const before = checks;
      const CANNOT_HOLD = 'the providers\' contracts and the equalities between them cannot hold together';
      /** The row where a provider cannot keep all it promises, the contracts nothing here reads included; `undefined` where it can. */
      const unkept = async (): Promise<ComposeRow | undefined> => {
        const fixed = await askFixed(model, run, facts, gammaRows);
        if (fixed?.open !== undefined) return notSaid(fixed.open);
        if (fixed !== undefined && fixed.outcome.status !== 'unsat') return undecidedRow(base, providers, fixed.outcome, checks - before);
        if (fixed !== undefined) return { ...base, outcome: 'undecided', providers, reason: 'vacuous', detail: 'what the file states contradicts itself, so nothing is claimed', checks: checks - before };
        if (beside.length === 0) return undefined;
        const firm = facts?.firm ?? [];
        const joins = reachableGamma(stated, [...seeds, ...[...clausesOf(beside), ...firm.map((f) => f.row)].flatMap(readsOf)]);
        const there = [...new Set([...joins.flatMap((g) => g.fact ?? []), ...firm])];
        const out = await askHeld(model, run, { assumed: [], premises: [...chain, ...beside].map(heldAs), gamma: [] }, there, joins.filter((g) => g.fact === undefined));
        if (out.open !== undefined) return notSaid(out.open);
        if (out.outcome.status === 'sat') return undefined;
        if (out.outcome.status !== 'unsat') return undecidedRow(base, providers, out.outcome, checks - before);
        return { ...base, outcome: 'undecided', providers, reason: 'vacuous', detail: `${CANNOT_HOLD}, what they promise beside what is read here included, so nothing is claimed`, checks: checks - before };
      };

      const notSaid = (why: string): ComposeRow => ({ ...base, outcome: 'undecided', providers, reason: 'model-facts', detail: `${why}, so nothing is claimed`, checks: checks - before });
      const asked = await askWith(model, run, facts, question, alsoPromised);
      const first = asked.outcome;
      if (first.status === 'unsat') {
        // A proof from premises nothing satisfies is a vacuity, not a discharge.
        const { outcome: alive, open: unclear } = await askTogether(model, run, facts, { ...question, denied: undefined });
        if (unclear !== undefined || (alive.status === 'sat' && asked.open !== undefined)) {
          rows.push(notSaid(unclear ?? asked.open!));
          continue;
        }
        if (alive.status === 'unsat') {
          rows.push({
            ...base,
            outcome: 'undecided',
            providers,
            reason: 'vacuous',
            detail: `${CANNOT_HOLD}, so the entailment holds for nothing and none is claimed`,
            checks: checks - before,
          });
        } else if (alive.status === 'sat' && optionalParts(model, chain, gammaRows.map((g) => g.edge), u.part?.id).length > 0) {
          const optional = optionalParts(model, chain, gammaRows.map((g) => g.edge), u.part?.id);
          rows.push({
            ...base,
            outcome: 'undecided',
            providers,
            reason: 'optional-part',
            detail: optionalSentence(missingWords(optional.map((place) => ({ place, variant: false })))),
            checks: checks - before,
          });
        } else if (alive.status === 'sat') {
          rows.push((await unkept()) ?? {
            ...base,
            outcome: 'discharged',
            providers,
            reason: null,
            detail: `discharged: the normal forms of ${chain.length} provider contract(s) and the connecting equalities entail it (negation unsat)${asked.unread === undefined ? '' : standsWithout(asked.unread)}`,
            checks: checks - before,
          });
        } else {
          rows.push(undecidedRow(base, providers, alive, checks - before));
        }
        continue;
      }
      if (first.status !== 'sat') {
        rows.push(undecidedRow(base, providers, first, checks - before));
        continue;
      }
      // A counterexample: dropped equalities or withheld providers could have closed it, so it is
      // a finding only where none of them reaches this clause.
      if (refusedGamma.length > 0 || withheldReach.length > 0) {
        rows.push({
          ...base,
          outcome: 'undecided',
          providers,
          reason: refusedGamma[0]?.reason ?? 'withheld-provider',
          detail: refusedDetail(refusedGamma, withheldReach, 'a counterexample was found without them, and they could remove it'),
          checks: checks - before,
        });
        continue;
      }
      if (asked.open !== undefined) {
        rows.push(notSaid(asked.open));
        continue;
      }
      // Does the counterexample need a provider's own assumption to fail? Then it is an open
      // dependency, not a broken promise.
      const conditional = chain.some((p) => p.antecedent !== null);
      let second: CheckOutcome = first;
      let confirm = asked.confirm;
      if (conditional) {
        const again = await askWith(model, run, facts, { ...question, assumed: chain.filter((p) => p.antecedent !== null).map((p) => ({ name: `${p.contract.qualifiedName}::assume`, contract: p })) }, alsoPromised);
        second = again.outcome;
        confirm = again.confirm;
        if (second.status === 'unsat') {
          rows.push({
            ...base,
            outcome: 'open',
            providers,
            reason: 'conditional',
            detail:
              'holds only where the providers\' own assumptions hold, and nothing here discharges them (' +
              chain.filter((p) => p.antecedent !== null).map((p) => `\`${p.contract.qualifiedName}\``).join(', ') +
              '): an environment assumption one level up, listed and never a failure',
            checks: checks - before,
          });
          continue;
        }
        if (second.status !== 'sat') {
          rows.push(undecidedRow(base, providers, second, checks - before));
          continue;
        }
        if (again.open !== undefined) {
          rows.push(notSaid(again.open));
          continue;
        }
      }
      const unsaid = untoldAmong(model, prepared.facts, providing);
      if (unsaid !== undefined) {
        rows.push(notSaid(unsaid));
        continue;
      }
      const confirmation = confirm(rereadPoint(second));
      if (!confirmation.ok) {
        rows.push({
          ...base,
          outcome: 'undecided',
          providers,
          reason: 'witness-not-confirmed',
          detail: `a counterexample was found and this tool's own evaluator would not confirm it: ${confirmation.why}`,
          witness: second.witness,
          checks: checks - before,
        });
        continue;
      }
      const moved = movedFromFullName(model, [a, ...clausesOf(chain)], second.witness);
      if (moved !== undefined) {
        rows.push(notSaid(moved));
        continue;
      }
      rows.push((await unkept()) ?? {
        ...base,
        outcome: 'refuted',
        providers,
        reason: null,
        detail: `refuted: the providers keep their promises and the equalities hold, and this assumption fails — witness ${witnessSentence(second.witness)} (stored magnitudes), ${REREAD}`,
        witness: second.witness,
        witnessConfirmed: true,
        checks: checks - before,
      });
    }
  }
  const edges = prepared.gamma.encoded;
  const result: ComposeResult = {
    rows,
    bindEqualities: edges.filter((g) => g.edge.kind === 'bind').length,
    itemFlows: edges.filter((g) => g.edge.kind === 'flow').length,
    notEncoded: prepared.gamma.notEncoded,
    contracts: asked.size,
    ...(interfaceContracts > 0 ? { interfaceContracts, interfaceInstances, uninstantiated } : {}),
    checks,
    timeoutMs: opts.timeoutMs,
  };
  return { result, loose };
}

function refusedDetail(refused: readonly RefusedClause[], withheld: readonly EncodedContract[], why: string): string {
  return (
    `${why}: ` +
    [
      ...refused.map((r) => `equality \`${r.expression}\` refused (${r.reason}: ${r.detail})`),
      ...new Set(withheld.map((c) =>
        saysMore(c)
          ? `contract \`${c.contract.qualifiedName}\` left out: ${UNREAD_BODY.detail}`
          : c.hasRefusedAssumption
          ? `contract \`${c.contract.qualifiedName}\` withheld, an \`assume\` clause of it was refused`
          : `a promise of contract \`${c.contract.qualifiedName}\` left out: ${c.refused.map((r) => `\`${r.expression}\` (${r.reason})`).join(', ')}`,
      )),
    ].join('; ')
  );
}

function undecidedRow(
  base: Pick<ComposeRow, 'contract' | 'part' | 'interface' | 'assumption' | 'witness' | 'witnessConfirmed'>,
  providers: ComposeRow['providers'],
  out: CheckOutcome,
  checks: number,
): ComposeRow {
  return {
    ...base,
    outcome: 'undecided',
    providers,
    reason: out.status === 'unknown' ? 'timeout' : 'solver-refused',
    detail:
      out.status === 'unknown'
        ? `the solver did not answer (${out.reason || 'unknown'} after ${out.timeoutMs} ms); nothing is claimed`
        : `the solver refused the script this tool produced: ${out.status === 'sat' || out.status === 'unsat' ? '' : out.reason}`,
    checks,
  };
}
