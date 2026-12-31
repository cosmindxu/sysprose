/**
 * `bounds` — what is the tightest value this measure can take under the model's
 * AXIOMS?
 *
 * THE CHARTER OF THIS FILE, IN ONE LINE: **a bound is exact or it says it is
 * not, and every line names which clauses were axioms.** Everything below is
 * one of those two sentences made mechanical:
 *
 *  - **A measure is a value of ONE THING, and the bound is of that thing with all that holds of it.** Which thing a name asks about (the
 *    part, or any one of a type) and what holds of it is the rule of {@link ./asked-thing}, written there and nowhere else. An end is
 *    given only where (1) all of it can hold together, asked of the solver: of a thing that cannot be made no value has an end, and the
 *    answer is `vacuous`, whether or not what contradicts itself shares a variable with the measure ({@link Prepared.beside}); and (2)
 *    none of it was refused, or left undecided by the solver, that might change the answer: `inconclusive`, with what that was.
 *  - **`require` clauses are NOT axioms.** A requirement is what is being
 *    checked, not a fact about the design, so the axiom set is exactly what
 *    {@link obligationsOf} files as `axiom`: feature values, `bind` equalities
 *    and `assert constraint` bodies. That is why `--measure uav.mtow --free all`
 *    answers **unbounded above** on a file that plainly states
 *    `require constraint { uav.mtow <= 25.0 [kg] }`, and why the exclusion is
 *    repeated on every verdict line rather than once in a header.
 *    `--with-requirements` folds those bodies in, as the implication the
 *    shipped library says a requirement IS, and the line then says so.
 *  - **`assume` clauses are not axioms either, and for the same reason.** An
 *    `assume` is the guard a requirement applies under — requirement context,
 *    not a statement about the design — so folding it in silently would
 *    constrain a measure by half a requirement while the line said no
 *    requirement had been read. The standard's own way to state a range as a
 *    FACT is `assert constraint { … }` (§2.1), and that is an axiom here.
 *  - **Optimality is claimed only where νZ can deliver it, and never on its word.** An optimum is
 *    published once two plain checks confirm it. z3's `Optimize` is
 *    complete for LINEAR real arithmetic; over a nonlinear objective or a
 *    nonlinear axiom set it still returns a value, and calling that value "the
 *    optimum" would be the one sentence §3.7 forbids outright. Such a run is
 *    `bound-without-optimality`, under its own code, and it is exit 2 — a code
 *    `--allow-inconclusive` could lower would put a non-optimal bound back into
 *    a green build through the flag's back door, which is why this outcome does
 *    not share a code with the two merely-undecided ones.
 *  - **An axiom a gate refused is an axiom the bound was not computed over.**
 *    Dropping one WIDENS the design space, so the answer is looser than the
 *    model's — and "looser than the model's" is not a bound this command may
 *    publish as one: a file whose only ceiling on a quantity is a relation the
 *    encoder refused would otherwise read "unbounded above". So a refusal that
 *    is about the thing asked stands the row down: one in reach of the
 *    objective may move the end (`refusalReaches`, the one reach test every
 *    command shares), and any other may leave no such thing. A refusal about
 *    another thing is only listed.
 *  - **Two instances are two unknowns.** A feature with no value read through
 *    an instance has that instance's own symbol (`ContractVariable.instance`),
 *    so `d = a.v - b.v` ranges over two values, never the one an identification
 *    of the two would leave.
 *  - **The point z3 stopped at is re-read before the number is published.**
 *    §5's witness gate, which every other SAT-returning surface of this lane
 *    applies: the design point comes back through {@link ./expr}'s own
 *    evaluator and the assertions are re-read at it. A bound is the one answer
 *    here that IS a number the encoder produced, so it is the surface with the
 *    least redundancy — a mis-scaled factor or a flipped sign in a relation the
 *    objective reaches would otherwise be published as `exactly`.
 *  - **Three answers a single number cannot tell apart.** νZ reports a bound as
 *    `[infinity, rational, epsilon]`, and the three coefficients are three
 *    different sentences: unbounded (there is no optimum), a supremum the
 *    design approaches and never attains (`x < 5` has no maximum), and an
 *    optimum that is attained. {@link ObjectiveBound} keeps all three and this
 *    module prints the one that is true.
 *
 * THE OBJECTIVE IS THE STORED MAGNITUDE, and the result is reported in the unit
 * the feature declares. One variable per feature, declared in its STORAGE unit,
 * is the encoder's own charter ({@link ./smt/encode}) — `capacity = 640.0 [Wh]`
 * is the symbol `640`, not `2304000` — and each relation lifts its READS by
 * whatever its own scale map grants. So maximising the symbol maximises the
 * quantity in the unit the file writes, and the SI value is reported beside it
 * rather than instead of it. A feature that declares no unit stores coherent SI
 * already, and the line says which of the two a reader is holding.
 *
 * WHAT THIS IS NOT: the heuristic `optimize` in {@link ./solver}, which is a
 * coordinate descent with a golden-section line search over bounded design
 * variables. That one returns a point it found; this one returns a bound z3
 * proved. The report names both so the two are never read as one, and the L8
 * corpus pins the direction of the difference: a heuristic search may fall
 * short of the optimum and may never beat it.
 *
 * The backend is passed IN, exactly as {@link ./consistency} and
 * {@link ./refinement} take it: whether a solver exists is decided once, in
 * `src/api/verification.ts`, and an absent solver is `verification/tool-absent`
 * rather than a fallback to anything.
 */

import { twoValuesIn } from './evaluate-model';
import { isDefinition, type ElementId, type Model } from '@core/index';
import {
  contractsOf,
  sortOf,
  type Contract,
  type ContractVariable,
  type Fragment,
  type Refusal,
  type RefusalReason,
} from './contracts';
import { isDesignValueAxiom, isLiteralValueAxiom, limitsHeld } from './consistency';
import { askedAmong, askedByName, type AskedByName } from './asked-of';
import { askedReadings, assertsOfSubject, factsOf, isThing, onTypes, placeNamed, readByType, valueNamed, type AskedReading, type Place, type Silent, type Statement } from './asked-thing';
import { isPackage, isPlainName, Named, namesIn, pathOf, spelledName, stepsOf } from './asked-names';
import { isBindingEdge } from './connectors';
import { requirementReadings } from './requirement-readings';
import { equatedPartsMeasureRefusal, joinedDefaultsOf, sharedDefinitions } from './defining-equation';
import { releasedRows } from './released-values';
import { askedBack, counts, type Back } from './asked-back';
import { changedByFlows, flowSentence, flowsAsEqualities, valueFlowsOf, type FlowsAsked } from './value-flows';
import { unsaidOf } from './account';
import { misreadNames } from './misread-names';
import { before, isSign, textOf, tokensOf } from './expression-tokens';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf } from './inheritance';
import { STEP_KINDS, unreadHere } from './path-values';
import { parseRelationBody } from './relations';
import { blockEnd, testOf } from './written-lists';
import { refText, type ExprNode } from './expr';
import { operandDerivation, refusalSentence } from './units-eval';
import { rereadRelation, termRational, tieSentence, type PointValues } from './exact';
import {
  featureOfValue,
  isCurrentWorklist,
  isFreedValueAxiom,
  isReadByNameOnly,
  refusedByName,
  isValueRead,
  obligationsOf,
  reachesAnything,
  reachOfRow,
  reachedBy,
  reachWhereAsked,
  redefinedLine,
  whatIsRead,
  refusalReaches,
  unreadRowRefusal,
  type Obligation,
  type RefusalReach,
} from './obligations';
import {
  encodeRelation,
  encodeScript,
  encodeVariables,
  renderRational,
  type Rational,
  symbolOf,
  type EncodeVariable,
  type EncodedRelation,
  type ScriptAssertion,
  type SmtScript,
} from './smt/encode';
import {
  attachClasses,
  classifyRow,
  ClassRollup,
  pinnedSymbolsOf,
  refusedClassOf,
  scriptClassOf,
} from './smt/classes';
import {
  rereadPoint,
  sortedCore,
  type ObjectiveBound,
  type OptimizeSense,
  type WitnessValue,
  type Z3Backend,
} from './smt/z3-bridge';

/* ─────────────────────────────── the codes ───────────────────────────────── */

/**
 * A bound z3 returned that νZ does not certify as the optimum.
 *
 * ITS OWN CODE, and not one of the two `--allow-inconclusive` may lower. The
 * flag's scope is stated over codes (§2), so filing this under
 * `verification/unsupported-construct` would let `--allow-inconclusive` turn
 * "we found 47.3 and cannot show it is the tightest" into exit 0 — which is
 * exactly "presenting a non-optimal bound as the optimum", the sentence §3.7
 * puts on its MUST-NEVER list, arriving through a flag instead of through a
 * verdict line.
 */
export const OPTIMALITY_NOT_ESTABLISHED_CODE = 'verification/optimality-not-established';

/** Every code this module can file, for the exit-contract tables to key on. */
export const BOUNDS_CODES: readonly string[] = [
  OPTIMALITY_NOT_ESTABLISHED_CODE,
  'verification/inconsistent-axioms',
  'verification/timeout',
  'verification/not-evaluable',
  'verification/unsupported-construct',
];

/**
 * The sentence every verdict line of this command carries about its axiom set.
 *
 * Composed HERE and nowhere else, because §3.7 requires the exclusion to be
 * repeated on every line rather than stated once: a reader who scrolls to a row
 * saying "max mtow: unbounded above" over a file containing
 * `require constraint { uav.mtow <= 25.0 [kg] }` has to be able to see, on that
 * row, that the requirement was not an axiom of it.
 */
export const AXIOMS_ONLY_NOTE =
  'the model’s axioms — feature values, `bind` equalities and `assert constraint` bodies; ' +
  '`require` and `assume` clauses excluded, because a requirement is what is being checked, not a fact';

/** The same sentence when `--with-requirements` folded the requirement bodies in. */
export const WITH_REQUIREMENTS_NOTE =
  'the model’s axioms PLUS the `require` bodies, each asserted as the implication ' +
  '`assume ⇒ require` the shipped library states a requirement to be (`--with-requirements`)';

/* ──────────────────────────────── the shapes ─────────────────────────────── */

/** Which direction, or both. */
export type BoundsSense = OptimizeSense | 'both';

/** How a bounds run is aimed, released and bounded. */
export interface BoundsOptions {
  /** The solver. Absence is decided by the caller, never here. */
  backend: Z3Backend;
  /** The feature whose tightest value is asked for. */
  measureId: ElementId;
  /**
   * The symbol it is read by, where that is an INSTANCE's own (`R::p1::m2`,
   * for `p1.m2`: `ContractVariable.instance` of ./contracts) rather than the
   * feature's qualified name.
   */
  measureSymbol?: string;
  /**
   * The measure as the caller spelled it (`--measure top.a.load`), where that
   * is a dotted path: read through an unread part-valued binding, it is no
   * bound even where it resolves to a definition's own feature
   * ({@link equatedPartsMeasureRefusal}).
   */
  measureSpelling?: string;
  /** `min`, `max`, or both. Two senses are two scripts — see {@link Z3Backend.optimize}. */
  sense?: BoundsSense;
  /** Feature values released, already resolved to qualified names by the caller. */
  free?: ReadonlySet<string>;
  /** Release every feature the file states a LITERAL value for (`--free all`). */
  freeAll?: boolean;
  /** Fold the `require` bodies into the axiom set, and say so on every line. */
  withRequirements?: boolean;
  /** The per-check budget in ms. Every check in this lane is bounded. */
  timeoutMs?: number;
  /**
   * The model's worklist (`obligationsOf(model)`, default options) where the
   * caller already read it, at the model's revision `rowsRev`: used only while
   * the model is still at that revision, and only if it is that very list
   * (recorded by `obligationsOf`); read afresh otherwise, as for a list from
   * another model, a `scopeId` or `--missing` read, or one built by hand.
   */
  rows?: readonly Obligation[];
  rowsRev?: number;
}

/** What one optimisation came to. */
export type BoundOutcome =
  /** An optimum νZ gave and two plain checks confirmed, attained at the witness. */
  | 'optimum'
  /** An exact bound the design approaches and never attains (`x < 5`). */
  | 'supremum'
  | 'infimum'
  /** No finite bound in this direction, under the axioms that were asserted. */
  | 'unbounded'
  /**
   * A bound with no claim that it is the tightest one — a nonlinear run.
   *
   * Finite or infinite: an `oo` reached over a nonlinear script is as much an
   * unestablished claim about the tightest value as a number is, so it files
   * here rather than as `unbounded`.
   */
  | 'bound-without-optimality'
  /** The axioms cannot hold together, so every bound over them is entailed by nothing. */
  | 'vacuous'
  /** A timeout, or a script the solver refused. */
  | 'inconclusive';

/** One direction, and what the optimiser made of it. */
export interface Bound {
  sense: OptimizeSense;
  outcome: BoundOutcome;
  /** The `verification/*` code, for a row that is not a decided bound. */
  code: string | null;
  /** The sentence a person reads. It always names which clauses were axioms. */
  detail: string;
  /** The bound in the magnitude the model STORES, or `null` when there is none. */
  value: number | null;
  /** The same bound lifted to coherent SI (`value·factor + offset`), or `null`. */
  siValue: number | null;
  /** z3's own rendering of the bound — the exact answer, `oo` and `epsilon` included. */
  term: string;
  /** The point the optimiser stopped at, for a decided bound. Empty otherwise. */
  witness: WitnessValue[];
  /** How many solver checks this row cost. */
  checks: number;
}

/** The feature a run is about, named the way a verdict line names it. */
export interface MeasureRef {
  id: ElementId;
  qualifiedName: string;
  declaredName?: string;
  /** The declared unit, or `null` for a feature that stores coherent SI. */
  unit: string | null;
  /** The factor taking the stored magnitude into SI (`si = value·factor + offset`). */
  siFactor: number;
  siOffset: number;
}

/** One relation nothing asserted, with the gate that refused it. */
export interface RefusedAxiom {
  id: ElementId;
  qualifiedName: string;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  reason: RefusalReason;
  detail: string;
}

/** What one bounds run came to. */
export interface BoundsResult {
  measure: MeasureRef | null;
  /**
   * The measure as the caller wrote it (`w.p2.load`), set only on a run refused for the value an instance or a
   * part-valued binding may carry ({@link equatedPartsMeasureRefusal}): the feature it resolved to is the
   * definition's shared one (`SA7::T0::load`), which is not what the caller asked about.
   */
  asked?: string;
  bounds: Bound[];
  /** Were the `require` bodies folded in? */
  withRequirements: boolean;
  /** The feature values released, sorted — what `--free` actually let go. */
  released: string[];
  /** How many axioms were asserted, after the reachability trim. */
  axioms: number;
  /** The `require` bodies folded in, by requirement, under the flag only. */
  requirements: string[];
  /** Axioms a gate refused: listed, never dropped silently. */
  refused: RefusedAxiom[];
  /** Is the script z3 saw nonlinear in its BYTES — the question νZ's completeness turns on? */
  nonlinear: boolean;
  /** The plan's two-word fragment vocabulary, over the script this run ran. */
  fragment: Fragment;
  /** The `set-logic` the script declared. `''` when none ran. */
  logic: string;
  /** The unsat core of the axiom check, when the axioms cannot hold together. */
  vacuityCore: string[];
  /** Total solver checks, the axiom check included. */
  checks: number;
  /** The per-check budget every check above ran under. */
  timeoutMs: number | undefined;
}

/* ────────────────────────── encoding one relation ────────────────────────── */

/** One worklist row, encoded under its own scale and the run's free set. */
interface EncodedRow {
  row: Obligation;
  encoded?: EncodedRelation;
  vars: EncodeVariable[];
  refusal?: Refusal;
  /**
   * May the witness gate re-read this row? Absent means yes.
   *
   * False for the DEFINING EQUATION of a derived feature, and for the reason
   * {@link ./consistency}'s own gate gives for skipping the structural axioms:
   * the re-read follows z3's exact rationals only where exact arithmetic
   * follows the expression (`rereadRelation` of ./exact), so a definition
   * through an operation it does not (a fractional power) would meet a tie
   * nothing decides — and reporting an encoder defect for a rounding
   * difference would make the gate a nuisance rather than a check. A feature
   * value the file states as a LITERAL is re-read: it is exact on both sides,
   * and it is where a wrong unit factor would show.
   */
  rereadable?: boolean;
}

/**
 * Encode one row under its OWN scale decision and the caller's free set.
 *
 * The same three lines `judgeBySmt`, `checkConsistency` and `checkRefinement`
 * run, for the same reason: a relation the gates left in raw magnitudes
 * (`range = 5.0 [km]` against a bare `<= 10.0`) is read in kilometres by every
 * surface of this tool, and an encoder that scaled it because it COULD would
 * report `5000 <= 10`. `row.scaled` is the gates' own answer and it is what is
 * passed; nothing here re-derives it.
 */
function encodeRow(row: Obligation, free: ReadonlySet<string>): EncodedRow {
  const spellings = new Set<string>(free);
  for (const v of row.vars) if (free.has(v.qualifiedName)) spellings.add(v.path);
  const vars = encodeVariables(row.vars, row.sortPerVar, { scaled: row.scaled, free: spellings });
  // A row over a name this tool reads no value for here is not asserted
  // (see `unreadRowRefusal`).
  const unread = unreadRowRefusal(row);
  if (unread) return { row, vars, refusal: unread };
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

/** Everything one encoded row asserts: its relation, and the guards its encoding added. */
function termsOf(row: EncodedRow): string[] {
  if (!row.encoded) return [];
  return [row.encoded.term, ...row.encoded.sideConditions.map((s) => s.term)];
}

/** A refused row, in the shape the report lists it under. */
function refusalOf(row: EncodedRow): RefusedAxiom {
  return {
    id: row.row.element.id,
    qualifiedName: row.row.element.qualifiedName,
    expression: row.row.expression,
    reason: row.refusal?.reason ?? 'unparseable',
    detail: row.refusal?.detail ?? 'the relation was not encoded',
  };
}

/* ───────────────────────────── the assertion set ─────────────────────────── */

/** One assertion, with the row (or rows) it was built from. */
interface Assertion {
  assertion: ScriptAssertion;
  rows: EncodedRow[];
  /**
   * The rows that form the ANTECEDENT, for a requirement folded in as `A ⇒ G`.
   *
   * Absent for an axiom, whose every row is asserted outright. The witness gate
   * needs the split for the reason {@link ./consistency}'s does: what was
   * asserted is the implication, and re-reading a conditional requirement's
   * guarantee at a point its own assumption excludes would report an encoder
   * defect for a requirement that simply does not apply there.
   */
  premiseRows?: EncodedRow[];
}

/** Every symbol an assertion reads. */
function readsOf(a: Assertion): string[] {
  return a.rows.flatMap((r) => r.encoded?.reads ?? []);
}

/**
 * The assertions this measure can reach, by shared symbols.
 *
 * The same closure {@link ./consistency}'s `reachableAxioms` and
 * {@link ./refinement}'s `reachableGamma` compute, and sound for the same
 * reason: an assertion that shares no variable with the objective, directly or
 * transitively, factorises — an assignment satisfying one can always be pasted
 * onto an assignment satisfying the other — so it can change neither the
 * optimum nor whether one exists. What it WOULD change is the answer to "can
 * these hold together at all": a contradiction in an unrelated corner of the
 * file would otherwise make every bound in the model vacuous, which is a
 * statement about that corner dressed as one about this measure.
 */
function reachable(
  all: readonly Assertion[],
  seeds: readonly string[],
): { kept: Assertion[]; reached: Set<string> } {
  const reached = new Set<string>(seeds);
  const kept: Assertion[] = [];
  const taken = new Set<Assertion>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of all) {
      if (taken.has(a)) continue;
      const reads = readsOf(a);
      if (!reads.some((r) => reached.has(r))) continue;
      taken.add(a);
      kept.push(a);
      for (const r of reads) reached.add(r);
      grew = true;
    }
  }
  // `reached` is returned as well as used: it is the set the refused-axiom rule
  // below is written over, and recomputing it there would be a second reading
  // of one closure.
  return { kept, reached };
}

/**
 * A requirement as ONE assertion: `A ⇒ G`, which is what a requirement MEANS.
 *
 * The shipped library says so in its own words — `Requirements::RequirementCheck`
 * is `allTrue(assumptions()) implies allTrue(constraints())` — and `verify` and
 * `consistency` read the same file the same way, so the three commands cannot
 * disagree about what folding a requirement in does. Asserting `A ∧ G` instead
 * would make a mode-conditional requirement constrain a design point its own
 * assumption excludes.
 *
 * A requirement with a clause a gate refused contributes NOTHING: dropping a
 * conjunct of `G` weakens the constraint (a wider design space, a looser bound
 * that reads as the model's) and dropping one of `A` strengthens it (a tighter
 * bound than the file states). Both directions are wrong, so the whole
 * implication stands down and the refusal is listed.
 */
function requirementAssertion(
  contract: Contract,
  clauses: readonly EncodedRow[],
): Assertion | undefined {
  if (clauses.length === 0 || clauses.some((c) => !c.encoded)) return undefined;
  const premises = clauses.filter((c) => c.row.role === 'premise');
  const goals = clauses.filter((c) => c.row.role !== 'premise');
  const consequent = conjunction(goals.flatMap(termsOf));
  if (consequent === null) return undefined;
  const antecedent = conjunction(premises.flatMap(termsOf));
  return {
    assertion: {
      kind: 'premise',
      // A requirement read where a `satisfy` binds its subject is named so.
      name: clauses[0]?.row.requirement?.qualifiedName ?? contract.qualifiedName,
      term: antecedent === null ? consequent : `(=> ${antecedent} ${consequent})`,
    },
    rows: [...clauses],
    premiseRows: premises,
  };
}

/* ──────────────────────────────── the run ────────────────────────────────── */

/** Everything a run needs before a solver is involved. */
export interface Prepared {
  measure: MeasureRef | null;
  /** The name the relations read it by: its type's, where the model states one number for all of these. */
  symbol: string;
  /** The value asked for, and the thing it is a value of, by the names a row gives them. */
  own: string;
  thing: string;
  assertions: Assertion[];
  refused: RefusedAxiom[];
  /**
   * The refusals that can change THIS answer — a subset of {@link refused}.
   *
   * A refused relation sharing a symbol with what the objective reaches, or one
   * with no readable variable at all (its reach is unknown, and the
   * conservative reading of unknown is that it might matter — a feature value
   * excepted, which reaches its own feature: {@link reachOfRow}). The rest
   * factorise: an assignment satisfying them can always be pasted onto one
   * satisfying the objective's own closure, so they can move neither the bound
   * nor whether one exists, and listing them is all this run owes them.
   */
  relevantRefusals: RefusedAxiom[];
  /** The rows behind {@link relevantRefusals}, in the same order: the refused context the constraint class lists. */
  relevantRefusedRows: EncodedRow[];
  /**
   * Why the measure may read a value a binding or a value that equates two
   * parts carries, which no axiom states ({@link equatedPartsMeasureRefusal}), or its own value is refused where a check reads it,
   * or `undefined`.
   */
  equated?: string;
  /** The statement that says so, where it is one. */
  equatedBy?: ElementId;
  /** Which of the refusals are of a number that a flow may replace, and of nothing else ({@link ./value-flows}). */
  openNumbers?: ReadonlySet<ElementId>;
  /** Why there can be no such thing, where a value it is given says so by itself ({@link ./values-of-none}). */
  none?: string;
  released: string[];
  requirements: string[];
  /** Every variable the assertions may read, plus the objective's own. */
  variables: EncodeVariable[];
  nonlinear: boolean;
  syntacticNonlinear: boolean;
  /**
   * What else holds of the thing the measure is of, and shares no variable with it. It moves no end, and where it cannot hold there is
   * no such thing: of an E whose requirements contradict each other `E::b` has no least value.
   */
  beside: {
    assertions: Assertion[];
    variables: EncodeVariable[];
    /** What of it was not read: whether there is such a thing is then not known. */
    refusals: RefusedAxiom[];
    /** The solver did not say whether it can hold, and why. */
    undecided?: NotSaid;
  };
  /**
   * Of what counts among what holds of the thing: what reads no number of it (of others and of constants), and what is of constants alone.
   * Where the first cannot hold and the second can, it is another thing there can be none of, and not this one. Nothing is here where
   * the thing reads a number of another: then it cannot be where that one cannot. And what is of it and of nothing else: where that
   * cannot hold there is no such thing, whatever the others are.
   */
  elsewhere: { withOthers: Assertion[]; ofConstants: Assertion[]; ofItself: Assertion[] };
  /** The one more of a type that is asked about, by its name, and the type. */
  named?: { one: string; type: string };
  /**
   * The same without `parts`, which the thing need not have and a relation reads: an end is given only where it is one with them and
   * without them.
   */
  without?: { parts: readonly string[]; prepared: Prepared };
  /** Things a relation asked here may hold of as well, by its name of their type: where one of them cannot be, it is not told. */
  alongside?: readonly Prepared[];
  /** The things a number of which a relation of a package reads beside this one. */
  lenders?: readonly Prepared[];
}

/** What a check leaves open that is answered with neither yes nor no. */
interface NotSaid {
  code: 'verification/timeout' | 'verification/not-evaluable';
  why: string;
}

/** Is `answer` neither `sat` nor `unsat`? Then it is no answer, and what is asked is not known: it is not taken for the other one. */
function notSaid(answer: { status: string; reason: string }): NotSaid | undefined {
  if (answer.status === 'sat' || answer.status === 'unsat') return undefined;
  const reason = answer.reason || 'no reason given';
  return answer.status === 'unknown' ? { code: 'verification/timeout', why: `the solver did not say (${reason})` } : { code: 'verification/not-evaluable', why: `the solver failed (${reason})` };
}

/** The variables of `assertions`, each once. */
function variablesOf(assertions: readonly Assertion[]): EncodeVariable[] {
  return [...new Map(assertions.flatMap((a) => a.rows).flatMap((r) => r.vars).reverse().map((v) => [v.qualifiedName, v] as const)).values()].reverse();
}

/** A relation refused as its type states it is one relation, not one more for each instance it is read in. */
function once(refused: readonly RefusedAxiom[]): RefusedAxiom[] {
  const ids = new Set(refused.map((r) => r.id));
  return [...new Map(refused.filter((r) => !r.id.includes('@') || !ids.has(r.id.split('@')[0]!)).map((r) => [r.id, r])).values()];
}

const COMPARING: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '==', '=']);
const NUMBERS_OF: ReadonlySet<string> = new Set(['sum', 'product', 'min', 'max', 'abs']);

/**
 * `sum(ws.w) + n <= 5.5`, where nothing else reads n: whatever the sum is, some n meets it. So it rules out nothing, though it is
 * not read. Nor does `ws->forAll { in w : W; w.m <= 2.5 }` where nothing else reads the m of any. `alone` says of a feature that
 * nothing else reads it.
 */
function isMetByOne(model: Model, row: Obligation, alone: (id: ElementId, symbol?: string) => boolean): boolean {
  if (row.source !== 'assert' || row.node === null) return false;
  let { node } = row;
  let item: string | undefined;
  if (node.kind === 'arrow') {
    const tokens = tokensOf(node.text);
    const from = tokens.findIndex((t) => isSign(t, '{'));
    if (!/^->\s*forAll\s*\{/.test(node.text) || blockEnd(tokens, from) !== before(tokens, tokens.length)) return false;
    const test = testOf(tokens.slice(from + 1, blockEnd(tokens, from)));
    const body = test === undefined ? undefined : parseRelationBody(textOf(test.body))?.node;
    if (body == null) return false;
    [node, item] = [body, test!.name];
  }
  if (node.kind !== 'binary' || !COMPARING.has(node.op)) return false;
  const summands = (n: ExprNode): ExprNode[] => (n.kind === 'binary' && (n.op === '+' || n.op === '-') ? [...summands(n.left), ...summands(n.right)] : n.kind === 'unary' && n.op !== 'not' ? summands(n.operand) : [n]);
  const names: string[] = [];
  const isNumber = (n: ExprNode): boolean => {
    if (n.kind === 'ref') names.push(refText(n));
    if (n.kind === 'call') return NUMBERS_OF.has(n.name.split('::').at(-1)!) && n.args.every(isNumber);
    if (n.kind === 'binary') return ['+', '-', '*'].includes(n.op) && isNumber(n.left) && isNumber(n.right);
    return n.kind === 'num' || n.kind === 'ref' || (n.kind === 'unary' && n.op !== 'not' && isNumber(n.operand));
  };
  const all = [...summands(node.left), ...summands(node.right)];
  if (!all.every(isNumber)) return false;
  return all.some((n) => {
    if (n.kind !== 'ref' || names.filter((x) => x === refText(n)).length !== 1) return false;
    if (item !== undefined) {
      // What an item has, and all that has a say in it.
      const of = (row.unreadDeps ?? []).filter((id) => model.get(id)?.eClass === 'AttributeUsage');
      return n.path.length === 2 && n.path[0] === item && names.every((x) => x === refText(n)) && of.length > 0 && of.every((id) => effectiveNameOf(model, model.require(id)) === n.path[1] && sortOf(model, id) === 'Real' && alone(id));
    }
    const v = row.vars.find((x) => x.path === refText(n));
    return v !== undefined && !isReadByNameOnly(model, v.featureId) && row.vars.filter((x) => x.featureId === v.featureId).length === 1 && row.sortPerVar[v.path] === 'Real' && v.restricted === undefined && v.symbol === undefined && alone(v.featureId, v.qualifiedName);
  });
}

/**
 * `a != b` of two parts: that they are not one, which says nothing of what they have. So it is met wherever they can be two: not where a
 * place of the model gives both names one thing (`ref :>> left = lampA; ref :>> right = lampA;`), or gives one of them what is not found.
 */
function isOfTwo(model: Model, { source, node, vars }: Obligation): boolean {
  if (source !== 'assert' || node?.kind !== 'binary' || node.op !== '!=' || node.left.kind !== 'ref' || node.right.kind !== 'ref' || vars.length !== 2) return false;
  if (!vars.every((v) => STEP_KINDS.has(model.get(v.featureId)?.eClass ?? ''))) return false;
  const names = new Named(model);
  const edges = model.all().filter((e) => e.attrs.isLibrary !== true && (isBindingEdge(e) || e.eClass === 'ReferenceSubsetting'));
  /** All that `id` is given by its own text or by that of what redefines or subsets it, and those themselves where none says what they are. */
  const whichOf = (id: ElementId): ReadonlySet<ElementId> | undefined => {
    const line = model.all().filter((e) => STEP_KINDS.has(e.eClass) && (e.id === id || generalizationsOf(model, e.id).some((g) => g.id === id)));
    const all = [...line, ...line.flatMap((e) => generalizationsOf(model, e.id).filter((g) => g.attrs.isLibrary !== true && STEP_KINDS.has(g.eClass)))];
    // What a binding or `::>` says it is, is not followed here.
    if (all.some((e) => edges.some((b) => [...(b.source ?? []), ...(b.target ?? [])].includes(e.id)))) return undefined;
    const out = new Set<ElementId>();
    for (const e of all) {
      const { value } = e.attrs;
      const given = value === undefined || value === null ? e : typeof value === 'string' && isPlainName(value) ? names.follow(namesIn(value), e.ownerId) : undefined;
      // One that is given as another reference is what that one is.
      if (given === undefined || (given !== e && given.attrs.value !== undefined)) return undefined;
      out.add(given.id);
    }
    return out;
  };
  const [a, b] = vars.map((v) => whichOf(v.featureId));
  return a !== undefined && b !== undefined && ![...a].some((id) => b.has(id));
}

/** A statement of the reading, encoded. */
interface Said extends Statement {
  encoded: EncodedRow[];
}

const worklists = new WeakMap<Model, { rev: number; rows: readonly Obligation[] }>();
/** The worklist of `model`, read once for all that is asked of it: `consistency` asks of each type whether there can be one. */
function worklistOnce(model: Model): readonly Obligation[] {
  let hit = worklists.get(model);
  if (hit === undefined || hit.rev !== model.rev) worklists.set(model, (hit = { rev: model.rev, rows: obligationsOf(model) }));
  return hit.rows;
}

/**
 * The pure half of a run: read the thing the measure is of ({@link ./asked-thing}), release, encode, and gather what holds of it.
 *
 * Separated from the deciding half because BOTH halves are needed even when
 * there is no solver: a tool-absent run still has to name the measure it did
 * not bound and the axiom set it would have bounded it over.
 */
export function prepareBounds(model: Model, opts: PrepareOptions): Prepared {
  return prepareEach(model, [opts])[0]!;
}

export interface PrepareOptions {
  measureId: ElementId;
  measureSymbol?: string;
  measureSpelling?: string;
  free?: ReadonlySet<string>;
  freeAll?: boolean;
  withRequirements?: boolean;
  /** The worklist read at revision `rowsRev`, as {@link BoundsOptions.rows}. */
  rows?: readonly Obligation[];
  rowsRev?: number;
  /** It is asked only whether there can be this thing, beside another ({@link Prepared.alongside}). */
  isAlongside?: boolean;
  /** Of the requirements, these alone. */
  among?: ReadonlySet<ElementId>;
  /** What is withheld for what is said of another part alone is asked ({@link ./asked-back}). */
  back?: Back;
}

/**
 * {@link prepareBounds} for each of `all`, which release the same and take the same back. One reading is made for all of them, with what
 * is asked of each beside the model, and its worklist is made once: that is what a question spends its time on.
 */
export function prepareEach(model: Model, all: readonly PrepareOptions[]): Prepared[] {
  const [common] = all;
  if (common === undefined) return [];
  // A caller's rows are used only if they are this model's own default worklist
  // at its current revision; any others are read afresh (C-F4).
  const stated =
    common.rows !== undefined && common.rowsRev === model.rev && isCurrentWorklist(model, common.rows)
      ? common.rows
      : worklistOnce(model);

  const held = common.freeAll === true ? limitsHeld(model, stated) : model;
  if (held !== model) return prepareEach(held, all.map((opts) => ({ ...opts, rows: undefined })));

  // THE RELEASE. `--free F` drops the axiom that PINS F, exactly as it does in
  // `verify`; `--free all` drops every feature value the file states, which is
  // the mode `consistency` runs in by default. Nothing else is dropped: a
  // `bind` edge and an `assert constraint` are separate statements about the
  // design and deleting them would widen the space past what was asked for.
  const names = new Set<string>(common.free ?? []);
  const literals = new Set<ElementId>();
  if (common.freeAll === true) {
    // `all` is every value the file STATES — a closed expression — and not
    // every feature-value row: `mtow = emptyMass + payload` says how the model
    // COMPUTES a quantity, and releasing it would answer over a design that has
    // no equations in it. Nor is it a limit a requirement states or a constant
    // of a package. The rule is `consistency`'s, imported rather than rewritten.
    for (const r of stated) {
      if (!isDesignValueAxiom(model, r)) continue;
      names.add(r.element.qualifiedName);
      literals.add(r.instance?.baseId ?? r.element.id);
    }
  }
  const released = [...names].sort();

  const contracts = contractsOf(model);
  const byName = askedByName(model, true);
  const ofTypes = onTypes(model, contracts);
  const questions = all.map((opts) => {
    // The value it is written as and no other: `s.w.dia`, where what it is there is not read, is not that of any W. A name alone says of
    // no thing whose value it is: it is that of the one it is unique for.
    const isWhose = opts.measureSpelling !== undefined && opts.measureSpelling !== model.qualifiedName(opts.measureId) && namesIn(opts.measureSpelling).length > 1;
    const spelled = [opts.measureSpelling, ...(isWhose ? [] : [opts.measureSymbol, spelledName(model, opts.measureId)])].find((name) => name !== undefined && (placeNamed(model, name) ?? valueNamed(model, name)) !== undefined);
    // Asked whether there can be one of a type, the type is the place.
    const asType = opts.isAlongside === true && isDefinition(model.require(opts.measureId).eClass) ? model.require(opts.measureId) : undefined;
    const place: Place | undefined = asType !== undefined ? { root: asType, path: '', feature: asType } : spelled === undefined ? undefined : placeNamed(model, spelled);
    const isAsked = (c: Contract): boolean => (opts.withRequirements === true && opts.among?.has(c.id) !== false) || assertsOfSubject(model, c.id);
    // What a requirement asserts of its subject is a fact, whether requirements are asked or not.
    const requirements = ofTypes.filter(isAsked);
    const asks = new Set(contracts.filter(isAsked).map((c) => c.id));
    const named: Pick<AskedByName, 'of' | 'isPlaced'> = { isPlaced: byName.isPlaced, of: (root) => { const { at, open } = byName.of(root); return { at: at.filter((x) => asks.has(x.requirement)), open: open.filter((x) => asks.has(x.requirement)) }; } };
    return { opts, place, requirements, named, others: [] as ElementId[], read: [] as ElementId[], prepared: undefined as Prepared | undefined };
  });
  for (;;) {
    const left = questions.filter((q) => q.prepared === undefined);
    if (left.length === 0) return questions.map((q) => q.prepared!);
    const placed = askedReadings(model, left.flatMap((q) => (q.place === undefined ? [] : [{ root: q.place.root, others: q.others, read: q.read, requirements: q.requirements, named: q.named }])));
    const made = placed[0]?.model ?? model;
    const whole = [...new Set(placed.flatMap((r) => r.roots))].filter((id) => isThing(made.require(id)));
    const worklist = { whole, ...(left.length === 1 ? { measured: left[0]!.opts.measureId } : {}) };
    const run = names.size === 0 ? undefined : releasedRows(made, [...stated], names, { ids: literals, worklist });
    const reading = run?.model ?? made;
    const rows = askedBack(reading === model && whole.length === 0 ? stated : reading === made ? obligationsOf(reading, worklist) : run!.rows, common.back, released.length > 0);
    for (const q of left) {
      const { opts, place } = q;
      const asked: AskedReading = { ...(place === undefined ? { roots: [], read: new Set(), asked: new Map(), askedOf: new Set(), onEvery: new Set(), open: [], isPlaced: () => false } : placed.shift()!), model: reading };
      const read = { ...asked, rows: readByType(asked, rows), free: run?.free ?? names, releasedOf: new Set(literals) };
      const found = gather(model, stated, read, place, contracts, opts, released);
      // The one more of a type that another question has put there is none of this one's.
      const prepared = { ...found, more: found.more.filter((id) => model.has(id)), read: found.read.filter((id) => model.has(id)) };
      // Nothing is asked for twice: without a place nothing is taken in, and what is asked for stays asked for.
      const isNew = (id: ElementId): boolean => !q.others.includes(id) && !q.read.includes(id);
      if (prepared.more.some((id) => !q.others.includes(id)) || prepared.read.some(isNew)) {
        q.others.push(...prepared.more);
        q.read = [...q.read, ...prepared.read].filter((id) => !q.others.includes(id));
        continue;
      }
      const beside = (ids: readonly ElementId[]): Prepared[] => (opts.isAlongside === true ? [] : ids).map((id) => prepareBounds(model, { ...opts, isAlongside: true, measureId: id, measureSymbol: undefined, measureSpelling: spelledName(model, id) }));
      const misread = opts.isAlongside === true || place === undefined ? undefined : misreadMeasure(model, place);
      const relevantRefusals = misread === undefined ? prepared.relevantRefusals : [...prepared.relevantRefusals, { id: place!.feature.id, qualifiedName: opts.measureSpelling ?? model.qualifiedName(opts.measureId), expression: place!.path, reason: 'unread-definition' as const, detail: misread }];
      q.prepared = { ...prepared, relevantRefusals, alongside: beside(prepared.others), lenders: beside(prepared.lending) };
    }
  }
}

/** Why the value the measure is read by is that of another thing than the one it names: asked where a step of it is a reference or an end. */
function misreadMeasure(model: Model, { root, path }: Place): string | undefined {
  const there = sharedDefinitions(model).denote(root.id);
  const isOther = path.split('.').some((_, k, steps) => { const step = there.get(steps.slice(0, k).join('.'))?.feature; return step?.attrs.isRef === true || step?.attrs.isEnd === true; });
  return isOther ? misreadNames(model, [{ at: root.id, text: path }]) : undefined;
}

/** What is asked over, of the reading `read`; and what else it has to be made with, if anything. */
function gather(
  model: Model,
  stated: readonly Obligation[],
  read: AskedReading & { rows: readonly Obligation[]; free: ReadonlySet<string>; releasedOf: ReadonlySet<ElementId> },
  place: Place | undefined,
  contracts: readonly Contract[],
  opts: { measureId: ElementId; measureSymbol?: string; measureSpelling?: string; withRequirements?: boolean; freeAll?: boolean; among?: ReadonlySet<ElementId> },
  released: string[],
): Prepared & { more: ElementId[]; read: ElementId[]; others: ElementId[]; lending: ElementId[] } {
  const { rows, free } = read;
  const definitions = sharedDefinitions(read.model);
  // The measure by the name it has in the thing, once values are released: `h.x` is not every H's x then.
  const at = place === undefined || place.path === '' ? undefined : definitions.denote(read.roots[0]!).get(place.path);
  const measureId = at?.feature.id ?? opts.measureId;
  const measureName = at !== undefined ? definitions.symbolOf(at) : (opts.measureSymbol ?? model.qualifiedName(measureId));

  const statements: Said[] = [];
  const encodedOf = new Map<Obligation, EncodedRow>();
  for (const as of rows) {
    // A clause that is asked about is one thing, and one that is taken for a fact another.
    const refused = as.role === 'obligation' && as.encodable === true && opts.withRequirements === true ? refusedByName(read.model, as) : undefined;
    const row = refused === undefined ? as : { ...as, encodable: refused };
    const encoded = encodeRow(row, free);
    encodedOf.set(as, encoded);
    if (row.role !== 'axiom' || (row.source === 'feature-value' && isFreedValueAxiom(row, free))) continue;
    encoded.rereadable = row.source !== 'feature-value' || isLiteralValueAxiom(read.model, row);
    statements.push({ rows: [row], encoded: [encoded] });
  }
  if (opts.withRequirements === true) {
    const { members, rowsOf } = requirementReadings(read.model, contracts, rows);
    // Each requirement's own reading, and its reading in every context that
    // binds its subject and reads it differently (`satisfy R by p`): one
    // implication each, every goal under the assumptions of its own reading.
    const asked: Said[] = [];
    for (const contract of members) {
      if (opts.among?.has(contract.id) === false) continue;
      const readings = new Map<ElementId, EncodedRow[]>();
      for (const row of rowsOf.get(contract.id) ?? []) {
        const key = row.requirement!.id;
        readings.set(key, [...(readings.get(key) ?? []), encodedOf.get(row) ?? encodeRow(row, free)]);
      }
      for (const clauses of readings.values()) asked.push({ rows: clauses.map((c) => c.row), encoded: clauses, contract });
    }
    // As it is written it is asked of who reads it so: where each that satisfies it has a reading of its own, of nobody.
    statements.push(...askedAmong(read.model, asked, ({ rows: them }) => {
      const row = them.find((x) => x.role === 'obligation') ?? them[0];
      return row === undefined ? undefined : { clause: row.instance?.baseId ?? row.element.id, context: row.instance?.contextId, isOfPath: row.instance?.path !== undefined };
    }, true));
  }
  const assertionsOf = (s: Said): Assertion[] => {
    if (s.contract !== undefined) return [requirementAssertion(s.contract, s.encoded)].flatMap((a) => a ?? []);
    const [row] = s.encoded;
    const label = row!.row.element.qualifiedName || row!.row.expression;
    return termsOf(row!).map((term) => ({ assertion: { kind: 'axiom', name: label, term }, rows: [row!] }));
  };
  const readable = statements.map((s) => ({ s, assertions: assertionsOf(s) }));
  const own = at === undefined ? measureName : `${at.instance}::${definitions.nameOf(at.feature) ?? ''}`;
  /**
   * Every refusal beside what it would have read, for the reach test
   * ({@link refusalReaches}): the features by id, and the encoder's symbols
   * and the features' own names beside them. A row over a value this tool does
   * not read here (`unread-definition`) reads it by a symbol of its own, which
   * no asserted relation shares — so a reach taken over that symbol alone
   * never met it, and `p.e <= 1.0` (refused) beside P's `e == x * 2.0` left
   * the maximum of `x` at 100 "exactly" where the requirement makes it 0.5.
   */
  const refused = readable.flatMap(({ s, assertions: none }) => {
    if (none.length > 0) return [];
    // A requirement is withheld WHOLE, so what it would have read is every clause of it, the encoded ones included: `p.x <= 5.0`
    // beside a refused `p.z % 2.0 == 0.0` was withheld with it, and a reach taken over the refused clause alone left `max x`
    // "unbounded above", exit 0.
    const r = s.encoded.map((row) => reachOfRow(row.row, row.vars.map((x) => x.qualifiedName)));
    const reach: RefusalReach = { features: r.flatMap((x) => x.features), symbols: r.flatMap((x) => x.symbols), extraDeps: r.flatMap((x) => x.extraDeps ?? []), anything: r.some(reachesAnything) };
    return [{ s, reach, rows: s.encoded.filter((row) => !row.encoded) }];
  });
  const facts = factsOf({ ...read, at: own }, measureName, measureId, readable.filter((x) => x.assertions.length > 0).map((x) => x.s), refused);
  // The measure's own facets are read off ANY row that names it — including one
  // this run does not assert. A feature released by `--free all` is still the
  // feature the file declares, with the unit the file declares.
  const naming = (list: readonly Obligation[], is: (x: ContractVariable) => boolean): ContractVariable | undefined => list.flatMap((r) => r.vars).find(is);
  const v = naming(rows, (x) => x.qualifiedName === measureName) ?? naming([...rows, ...stated].filter((r) => r.encodable === true), (x) => x.featureId === measureId);
  const measure: MeasureRef | null = v === undefined ? null : {
    id: measureId,
    qualifiedName: own,
    ...(model.get(measureId)?.declaredName !== undefined ? { declaredName: model.get(measureId)!.declaredName! } : {}),
    unit: v.unit,
    siFactor: v.siFactor,
    siOffset: v.siOffset,
  };

  /** What a part says that need not be there rules nothing out where nobody else reads what it has; `isWithout`, no such part is there. */
  const isGone = (s: Said, isWithout: boolean): boolean => facts.absent(s).some((part) => isWithout || !facts.readAbsent.has(part));
  /** Is it a relation of constants alone, `m <= 5.0` over the m of a package, that is held as the type says it? It says the same in each of the type. */
  const isHeldAlready = (r: (typeof refused)[number]): boolean => {
    const [row, ...more] = r.rows.map((x) => x.row);
    const reads = (of: Obligation): string => of.vars.map((x) => `${x.path} ${x.qualifiedName}`).sort().join('\n');
    if (row?.instance === undefined || more.length > 0 || r.s.contract !== undefined || row.source !== 'assert' || row.vars.length === 0 || !row.vars.every((x) => facts.isOfNobody(x.qualifiedName))) return false;
    return [...facts.held].some(({ rows: [x] }) => x!.instance === undefined && x!.element.id === row.instance!.baseId && reads(x!) === reads(row));
  };
  /** Is it what a requirement takes in that names its own subject, and is asked of that by name? */
  const isAskedByName = (r: (typeof refused)[number]): boolean => r.s.rows.every((row) => {
    const el = read.model.get(row.instance?.baseId ?? row.element.id);
    return el !== undefined && read.isPlaced(el.attrs.requirementRole === 'subject' && row.source === 'feature-value' ? (el.ownerId ?? '') : el.id);
  });
  // What is written of it, and no statement that is held of it here says. A flow is asked as an equality by itself ({@link withFlows}).
  const isFlow = new Set(valueFlowsOf(model).map((f) => f.id));
  // The value of a thing that nothing limits is not held, and is read all the same.
  const heldRows = readable.filter((x) => x.assertions.length > 0 && (facts.held.has(x.s) || featureOfValue(x.s.rows[0]!) !== undefined)).flatMap((x) => x.s.rows);
  // A value that is released is not said here, and is not overlooked.
  const releasedOf = new Set([...read.releasedOf, ...[...free].flatMap((name) => placeNamed(read.model, name)?.feature.id ?? read.model.resolveQualifiedName(name)?.id ?? []), ...rows.flatMap((r) => (r.source === 'feature-value' && isFreedValueAxiom(r, free) ? [featureOfValue(r) ?? r.element.id, r.instance?.baseId ?? r.element.id] : [])), ...rows.flatMap((r) => r.vars.flatMap((x) => (free.has(x.qualifiedName) ? [x.featureId] : [])))]);
  // One of a package has the one row, and whether that is about the thing is told above.
  const rowed = new Set(rows.map((r) => r.element.id));
  const isOfPackage = (id: ElementId): boolean => read.model.has(id) && read.model.ancestors(id).every(isPackage);
  const unsaidHere = place === undefined ? [] : (unsaidOf(read.model, heldRows, read.roots.filter((id) => !read.read.has(id)), releasedOf) ?? []).filter((u) => !isFlow.has(u.statement.id) && !(rowed.has(u.statement.id) && isOfPackage(u.statement.id)));
  const over = (isWithout: boolean): Prepared => {
    const assertions = readable.filter((x) => facts.held.has(x.s) && !isGone(x.s, isWithout)).flatMap((x) => x.assertions);
    const { kept, reached } = reachable(assertions, [measureName]);
    const beside = assertions.filter((a) => !kept.includes(a));
    const reachedSet = reachedBy([...kept.flatMap((a) => a.rows.map((r) => ({ vars: r.row.vars, symbols: r.vars.map((x) => x.qualifiedName) }))), { vars: [], symbols: reached }]);
    const features = new Set(reachedSet.features).add(measureId);
    // A value that nothing asked here reads limits nothing.
    const about = refused.filter((r) => facts.concerns(r.s, r.reach) && !isHeldAlready(r) && !isAskedByName(r) && !(isWithout && isGone(r.s, true)) && !(r.rows.length === 1 && isOfTwo(read.model, r.rows[0]!.row)));
    const readHere = [whatIsRead(read.model, assertions.flatMap((a) => a.rows.map((r) => r.row)), about.flatMap((r) => r.rows.map((x) => x.row)))];
    const concerning = about.flatMap((r): ((typeof refused)[number] & { near: boolean })[] => {
      const isOutside = facts.limitsOutside(r.s);
      const reach = isOutside ? r.reach : reachWhereAsked(read.model, r.s.rows[0]!, r.reach, readHere);
      if (!facts.concerns(r.s, reach)) return [];
      const near = refusalReaches(reach, { features, symbols: reachedSet.symbols });
      if (near) return [{ ...r, near }];
      // One that shares nothing with the measure moves no end, but may leave no such thing. Not where it need not hold, or can be met.
      const alone = (id: ElementId, symbol?: string): boolean => {
        // What is said of another's value, or that a constant has one, is not among what holds of these.
        if (symbol !== undefined && !facts.isOfThing(symbol)) return false;
        const line = redefinedLine(read.model, id);
        const isIt = (x: ElementId): boolean => x === id || line.includes(x) || redefinedLine(read.model, x).includes(id);
        // Nor can what the model gives a number be chosen: 7 is the m of every W, whoever reads it.
        if (rows.some((x) => { const of = x.role === 'axiom' ? featureOfValue(x) : undefined; return of !== undefined && isIt(of); })) return false;
        return !isIt(measureId) && !assertions.some((a) => a.rows.some(({ row }) => row.vars.some((x) => isIt(x.featureId)))) && !about.some((o) => o !== r && [...o.reach.features, ...(o.reach.extraDeps ?? [])].some(isIt));
      };
      const isMet = ({ row }: EncodedRow): boolean =>
        (featureOfValue(row) !== undefined && row.valueIsLimited !== true && !isOutside && !isValueRead(read.model, row, readHere)) || isMetByOne(read.model, row, alone);
      return isGone(r.s, isWithout) || (r.rows.length === 1 && isMet(r.rows[0]!)) ? [] : [{ ...r, near }];
    });
    // Without a place it is not known what holds of it: `k` in a part where a binding joins it to what is not read. Nor where it is left unread.
    const left = measure === null && at !== undefined ? unreadHere(at.feature) : undefined;
    // What its type says of a value counts though no relation reads it: a `Natural` is no less than 0.
    const isRead = variablesOf(kept).some((x) => x.qualifiedName === measureName);
    const alike = isRead || v?.restricted === undefined ? undefined : [...encodedOf.values()].flatMap((row) => row.vars).find((x) => x.qualifiedName === v.qualifiedName);
    const typed = alike && { ...alike, qualifiedName: measureName };
    const why =
      typed !== undefined && typed.floor === undefined ? `which numbers a ${typed.restricted} may be is not read`
      : place === undefined ? `\`${opts.measureSpelling ?? own}\` is not read in what it is a value of, so what holds of it is not known`
      : left !== undefined && at!.feature.attrs.noOne !== true ? `${left} is not read there`
      : left;
    const nowhere = why === undefined ? [] : [{ symbol: measureName, feature: at?.feature ?? model.require(measureId), name: own, why }];
    const isNear = (name: string): boolean => reachedSet.symbols.has(name) || [own, ...reachedSet.symbols].some((x) => x.startsWith(`${name}::`));
    // What a part has that need not be there rules nothing out either, as with {@link isGone}.
    const here = facts.silent.filter((t) => !facts.absentAt(t.name).some((part) => isWithout || !facts.readAbsent.has(part)));
    const none = here.find((t) => t.isNone === true)?.why;
    const silent = [...nowhere, ...here.filter((t) => t.isNone !== true)].map((t: Silent) => ({ near: isNear(t.symbol), isOwn: t.isOwn, axiom: { id: t.feature.id, qualifiedName: t.name, expression: '', reason: 'unread-definition' as const, detail: t.why } }));
    // And what no row says at all, by the account of what is written.
    const known = new Set(about.flatMap((r) => r.s.rows.map((row) => (row.instance?.baseId ?? row.element.id).replace(/[#@].*$/, ''))));
    const unsaid = unsaidHere.filter((u) => !known.has(u.statement.id)).map((u) => ({ near: u.of.some((f) => redefinedLine(read.model, f).some((x) => features.has(x))), axiom: { id: u.statement.id, qualifiedName: effectiveQualifiedName(model, u.statement.id), expression: String(u.statement.attrs.expression ?? ''), reason: 'unread-definition' as const, detail: u.why } }));
    const listed = (near: boolean): RefusedAxiom[] => [...once(concerning.filter((r) => r.near === near).flatMap((r) => r.rows.map(refusalOf))), ...silent.filter((t) => t.near === near && (near || t.isOwn !== true)).map((t) => t.axiom), ...unsaid.filter((u) => u.near === near).map((u) => u.axiom)];
    // A value the check will not read has no bound to print either: `x : Real = m` over 5000 [g] was "5000 exactly", in no unit.
    const value = free.has(measureName) ? undefined : operandDerivation(model, measureId);
    // The one more of a type that is put there for the question is known to that reading alone.
    // A path that starts with its package is the path in that package: `P::w.r.load` is read through what `w.r.load` is.
    const asked = opts.measureSpelling?.includes('.') === true ? placeNamed(model, opts.measureSpelling) : undefined;
    const spellings = [opts.measureSpelling, ...(asked === undefined || asked.path === '' ? [] : [pathOf([effectiveNameOf(model, asked.root) ?? '', ...stepsOf(asked.path)])])];
    const carried = [...new Set(spellings)].map((name) => equatedPartsMeasureRefusal(read.named === undefined ? model : read.model, measureId, measureName, name)).find((it) => it !== undefined);
    const equated =
      carried?.why ??
      (value !== undefined ? refusalSentence(value.derivation, measureName, value.byDefinition) : undefined) ??
      // Nor has one an asserted relation gives it over a name of two values: of those the model states for a feature,
      // these axioms may hold one alone, the other being of the part it is bound to (`f.u` beside `:>> e.u = 2 [kg]; bind e.u = f.u`).
      (free.size > 0 ? undefined : twoValuesAmong(model, kept.flatMap((a) => a.rows))) ??
      // Nor is there an end over two defaults that a binding joins and that differ: with neither of them read it was "no limit".
      // A default that is released is none in the reading that is asked: where one is left, or none, there is nothing to choose between.
      (opts.freeAll === true ? [] : [...new Set([measureName, ...kept.flatMap((a) => a.rows.flatMap((r) => r.row.vars.map((v) => v.qualifiedName)))])])
        .map((x) => joinedDefaultsOf(read.model, x)).find((why) => why !== undefined);
    const readsNone = (is: (symbol: string) => boolean) => (a: Assertion): boolean => a.rows.every((r) => r.row.vars.every((x) => !is(x.qualifiedName)));
    // Of constants it does not read, by itself or by another, it is no matter that they cannot hold; of those tied to one it reads it is.
    const amongConstants = assertions.filter(readsNone((x) => !facts.isOfNobody(x)));
    const tied = new Set<string>();
    for (let size = -1; size !== tied.size; ) {
      size = tied.size;
      for (const a of amongConstants) {
        const names = a.rows.flatMap((r) => r.row.vars.map((v) => v.qualifiedName));
        if (names.some((x) => tied.has(x) || facts.isRead(x))) for (const x of names) tied.add(x);
      }
    }
    const ofConstants = amongConstants.filter(readsNone((x) => !tied.has(x)));
    const withOthers = assertions.filter(readsNone((x) => !facts.isOfNobody(x) && (!facts.isOfOther(x) || facts.isNeeded(x))));
    return {
      measure,
      symbol: measureName,
      own,
      thing: place === undefined ? own : effectiveQualifiedName(read.model, read.roots[0]!),
      assertions: kept,
      refused: once(refused.flatMap((r) => r.rows.map(refusalOf))),
      relevantRefusals: listed(true),
      relevantRefusedRows: concerning.filter((r) => r.near).flatMap((r) => r.rows),
      ...(equated !== undefined ? { equated } : {}),
      ...(carried?.by !== undefined ? { equatedBy: carried.by } : {}),
      openNumbers: new Set([...unsaidHere.map((u) => ({ id: u.statement.id, of: u.statement.id })), ...concerning.flatMap((r) => r.rows.map((x) => ({ id: refusalOf(x).id, of: x.row.element.id.split('@')[0]! })))]
        .filter(({ of }) => read.model.get(of)?.attrs.isNumberOpen === true).map(({ id }) => id)),
      ...(none !== undefined ? { none } : {}),
      released,
      requirements: [...new Set(readable.flatMap(({ s: { contract }, assertions: made }) => (contract !== undefined && made.some((a) => kept.includes(a)) ? [contract.qualifiedName] : [])))],
      variables: [...variablesOf(kept), ...(typed?.floor === undefined ? [] : [typed])],
      nonlinear: kept.some((a) => a.rows.some((r) => r.encoded?.nonlinear === true)),
      syntacticNonlinear: kept.some((a) => a.rows.some((r) => r.encoded?.syntacticNonlinear === true)),
      beside: { assertions: beside, variables: variablesOf(beside), refusals: listed(false) },
      elsewhere: { withOthers: withOthers.length > ofConstants.length ? withOthers : [], ofConstants, ofItself: assertions.filter((a) => !withOthers.includes(a) && readsNone(facts.isOfOther)(a)) },
      ...(read.named === undefined ? {} : { named: read.named }),
    };
  };
  const parts = [...facts.readAbsent];
  return { ...over(false), ...(parts.length === 0 ? {} : { without: { parts, prepared: over(true) } }), more: facts.more, read: facts.read, others: facts.alongside, lending: facts.lenders };
}

function twoValuesAmong(model: Model, rows: readonly EncodedRow[]): string | undefined {
  for (const { row } of rows) {
    const el = row.source === 'assert' ? model.get(row.element.id) : undefined;
    const why = el?.ownerId == null || typeof el.attrs.expression !== 'string' ? undefined : twoValuesIn(model, el.ownerId, el.attrs.expression);
    if (why !== undefined) return why;
  }
  return undefined;
}

/** The senses one run asks for, in a fixed order so two runs print alike. */
function sensesOf(sense: BoundsSense | undefined): OptimizeSense[] {
  if (sense === 'both') return ['min', 'max'];
  return [sense ?? 'max'];
}

const refusalsSentence = (refused: readonly RefusedAxiom[]): string =>
  refused.map((r) => `${r.qualifiedName}: ${r.reason}${r.reason === 'unread-definition' ? `, ${r.detail}` : ''}`).join('; ');

/** The sentence every row of this run carries about what stood behind it. */
function axiomSentence(prepared: Prepared, withRequirements: boolean): string {
  // Of a type the answer is for one more of it: what a special or a usage gives instead (`:>> m = 8.0`) is a matter of that one.
  const whose = prepared.named === undefined ? '' : ` of a \`${prepared.named.type}\` of which nothing more is said`;
  const head = `over ${prepared.assertions.length} assertion(s)${whose} — ${withRequirements ? WITH_REQUIREMENTS_NOTE : AXIOMS_ONLY_NOTE}`;
  const released =
    prepared.released.length === 0
      ? 'no feature value was released'
      : `${prepared.released.length} feature value(s) released (${prepared.released.join(', ')})`;
  const refused =
    prepared.refused.length === 0
      ? '0 relations refused'
      : `${prepared.refused.length} relation(s) refused by a gate and not asserted (${prepared.refused
          .map((r) => `${r.qualifiedName}: ${r.reason}`)
          .join('; ')})`;
  return `${head}; ${released}; ${refused}`;
}

/* ─────────────────────── the witness re-evaluation gate ──────────────────── */

/**
 * Substitute the design point back through this tool's own evaluator.
 *
 * §5's rule, applied at the one surface of this lane whose ANSWER is a number
 * the encoder produced: a bound has less redundancy behind it than a
 * refutation, so a wrong unit factor, a sign error or a mis-scaled offset in a
 * relation the objective reaches would otherwise be published as `exactly`.
 * What is re-read is every assertion the objective could reach, in the scope
 * shape {@link ./consistency}'s gate uses — and a requirement folded in by
 * `--with-requirements` is re-read as the IMPLICATION it was asserted as, never
 * as a bare guarantee at a point its own assumption excludes.
 *
 * The point is the optimiser's model COMPLETED ({@link rereadPoint}), not the
 * witness a row prints. A symbol it still has no value for is an unread
 * relation, and an unread relation is NOT a confirmation: it comes back as a
 * failure, because "the point could not be checked" and "the point checks
 * out" must not be the same answer. See {@link EncodedRow.rereadable} for the
 * one class of row this gate deliberately does not read, and why.
 */
function confirmBoundWitness(
  assertions: readonly Assertion[],
  values: PointValues,
): { ok: true } | { ok: false; why: string } {
  /** One row re-read at the point, or the reason it could not be. */
  const reread = (row: EncodedRow): boolean | string => {
    const node = row.row.node;
    if (node === null) return `\`${row.row.expression}\` has no readable body`;
    // Over z3's exact rationals and the decimals written (`rereadRelation` of
    // ./exact). z3 computes `12 × (40 − 7.41) / 60 × 0.12` as the rational
    // 0.78216 and assigns the defined feature exactly that, where binary64
    // makes 0.7821600000000001 of it; and `a + b <= 0.3` at a = 1/10, b = 2/10
    // is true of the decimals and false of their doubles, so a bound over
    // either was "not confirmed" by arithmetic that in fact confirmed it.
    const out = rereadRelation(node, row.vars, values);
    if (!('value' in out)) {
      return out.tie
        ? `\`${row.row.expression}\` cannot be decided at the point the solver chose: ${tieSentence(out.tie)}`
        : `\`${row.row.expression}\` could not be re-read at the point the solver chose`;
    }
    if (typeof out.value !== 'boolean') {
      return (
        `this tool’s own evaluator makes \`${row.row.expression}\` ${String(out.value)} at the point ` +
        'the solver chose, not a truth value'
      );
    }
    return out.value;
  };
  for (const a of assertions) {
    const premises = a.premiseRows ?? [];
    let engaged = true;
    for (const p of premises) {
      if (p.rereadable === false || p.row.node === null) continue;
      const value = reread(p);
      if (typeof value === 'string') return { ok: false, why: value };
      if (!value) {
        engaged = false;
        break;
      }
    }
    if (!engaged) continue;
    for (const row of a.rows) {
      if (premises.includes(row)) continue;
      if (row.rereadable === false || row.row.node === null) continue;
      const value = reread(row);
      if (typeof value === 'string') return { ok: false, why: value };
      if (!value) {
        return {
          ok: false,
          why:
            `this tool’s own evaluator makes \`${row.row.expression}\` false at the point the solver ` +
            'chose, not true',
        };
      }
    }
  }
  return { ok: true };
}

/**
 * The tightest value a measure can take, in each direction that was asked for.
 *
 * Asynchronous only because the solver is. Everything else is a pure function
 * of the model and the options.
 */
export async function checkBounds(model: Model, opts: BoundsOptions): Promise<BoundsResult> {
  const rollup = new ClassRollup('bounds');
  const { named, ...answer } = await withFlows(model, opts, await checkBoundsBack(model, opts, rollup));
  const result = named === undefined ? answer : namedByType(answer, named);
  // The run is decided by z3 where any row came from an answer: a bound (or its absence) or the axioms' unsat.
  const decided = result.bounds.some((b) => b.outcome !== 'inconclusive');
  return attachClasses(result, rollup.statement({ scope: 'run', basis: decided ? 'solver' : 'none', z3: opts.backend.version }));
}

/** `found`, with no bound that is another one with the flows between values as equalities ({@link flowsAsEqualities}), as `verify` leaves a word. */
async function withFlows(model: Model, opts: BoundsOptions, found: Awaited<ReturnType<typeof checkBoundsBack>>): Promise<typeof found> {
  const isOpen = (b: Bound): boolean => b.outcome === 'inconclusive';
  const equal = found.bounds.every(isOpen) ? undefined : flowsAsEqualities(model);
  if (equal === undefined) return found;
  let checks = found.checks;
  const { rows: _rows, rowsRev: _rev, ...asked } = opts;
  const again = async (reading: Model): Promise<(b: Bound) => boolean> => {
    const other = await checkBoundsBack(reading, asked, new ClassRollup('bounds'));
    checks += other.checks;
    return (b) => other.bounds.some((c) => c.sense === b.sense && isSameBound(c, b));
  };
  const same = await again(equal);
  const changed = found.bounds.filter((b) => !isOpen(b) && !same(b));
  if (changed.length === 0) return { ...found, checks };
  const all = obligationsOf(equal);
  const symbol = opts.measureSymbol;
  const flows: FlowsAsked = { all, rows: all.filter((r) => r.vars.some((v) => (symbol === undefined ? v.featureId === opts.measureId : (v.symbol ?? v.qualifiedName) === symbol))) };
  // A bound says that no design is beyond it.
  const other = new Set(await changedByFlows(model, changed, () => flows, again, () => true));
  const name = opts.measureSpelling ?? found.measure?.qualifiedName ?? 'it';
  return { ...found, checks, bounds: found.bounds.map((b) => (other.has(b) ? { sense: b.sense, outcome: 'inconclusive', code: 'verification/not-evaluable', detail: `no ${b.sense} of \`${name}\` is claimed: ${flowSentence(model, flows)}`, value: null, siValue: null, term: '', witness: [], checks: b.checks } : b)) };
}

/** What has the script declare the value asked for with the range its type gives it, where no relation reads it. */
function ofTypeAlone({ variables, assertions, symbol }: Prepared): ScriptAssertion[] {
  const v = variables.find((x) => x.qualifiedName === symbol && x.floor !== undefined);
  const name = symbolOf(symbol);
  if (v === undefined || name === undefined || variablesOf(assertions).some((x) => x.qualifiedName === symbol)) return [];
  return [{ kind: 'type', name: symbol, term: `(>= ${name} ${name})` }];
}

/** `of` with the name of the one more of a type that was asked about put as the type's: what is found of it holds of every one. */
export function namedByType<T>(of: T, named: { one: string; type: string }): T {
  const name = named.one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [within, itself] = [new RegExp(` in ${name}(?![\\w':])`, 'g'), new RegExp(`${name}(?![\\w'])`, 'g')];
  return inStrings(of, (x) => x.replace(within, '').replace(itself, () => named.type));
}

/** `of` with each text in it as `put` has it. */
function inStrings<T>(of: T, put: (text: string) => string): T {
  const each = (x: unknown): unknown => {
    if (typeof x === 'string') return put(x);
    if (Array.isArray(x)) return x.map(each);
    return x !== null && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, each(v)])) : x;
  };
  return each(of) as T;
}

/**
 * The run itself. The constraint class of what it sent is read from `rollup` by {@link checkBounds}: a label,
 * which nothing here branches on.
 */
/** What is asked, and asked again without what is said of another part alone where it is left open for that ({@link ./asked-back}). */
async function checkBoundsBack(model: Model, opts: BoundsOptions, rollup: ClassRollup): Promise<BoundsResult & Pick<Prepared, 'named'>> {
  const { apart, ...found } = await checkBoundsInner(model, opts, rollup);
  if (apart === '' || found.bounds.every((b) => b.outcome !== 'inconclusive')) return found;
  const [without, all] = [await checkBoundsInner(model, opts, rollup, 'without'), await checkBoundsInner(model, opts, rollup, 'all')];
  const bounds = found.bounds.map((b) => {
    if (b.outcome !== 'inconclusive') return b;
    const [less, more] = [without, all].map((x) => x.bounds.find((c) => c.sense === b.sense));
    const its = counts(less, more, (x) => x.outcome === 'vacuous', isSameBound);
    return its === undefined || its.outcome === 'inconclusive' ? b : { ...its, detail: `${its.detail}. ${apart}` };
  });
  return { ...found, bounds, checks: found.checks + without.checks + all.checks };
}
const isSameBound = (a: Bound, b: Bound): boolean => a.outcome === b.outcome && a.term === b.term && a.value === b.value;

async function checkBoundsInner(model: Model, opts: BoundsOptions, rollup: ClassRollup, back?: Back): Promise<BoundsResult & Pick<Prepared, 'named'> & { apart: string }> {
  const withRequirements = opts.withRequirements === true;
  const prepared = prepareBounds(model, {
    measureId: opts.measureId,
    ...(opts.measureSymbol !== undefined ? { measureSymbol: opts.measureSymbol } : {}),
    ...(opts.measureSpelling !== undefined ? { measureSpelling: opts.measureSpelling } : {}),
    ...(opts.free !== undefined ? { free: opts.free } : {}),
    ...(opts.freeAll !== undefined ? { freeAll: opts.freeAll } : {}),
    withRequirements,
    ...(opts.rows !== undefined ? { rows: opts.rows, rowsRev: opts.rowsRev } : {}),
    ...(back === undefined ? {} : { back }),
  });
  const result = await decided(model, prepared, opts, rollup);
  const isGiven = (b: Bound): boolean => b.code === null || b.outcome === 'bound-without-optimality';
  const census = axiomSentence(prepared, withRequirements);
  const open = (b: Bound, why: string): Bound => ({ sense: b.sense, outcome: 'inconclusive', code: 'verification/not-evaluable', detail: `no ${b.sense} of \`${prepared.own}\` is claimed: ${why}. ${census}`, value: null, siValue: null, term: '', witness: [], checks: b.checks });
  let { bounds, checks } = result;
  if (prepared.without !== undefined && bounds.some((b) => b.outcome !== 'inconclusive')) {
    const { parts, prepared: less } = prepared.without;
    const other = await decided(model, less, opts, rollup);
    checks += other.checks;
    const said = (b: Bound): string => (b.outcome === 'vacuous' ? 'there can be no such thing' : b.outcome === 'inconclusive' ? `the ${b.sense} is not known` : b.outcome === 'unbounded' ? `there is no ${b.sense}` : `the ${b.sense} is ${b.value}`);
    bounds = bounds.map((b, i) => {
      const c = other.bounds[i]!;
      return b.outcome === 'inconclusive' || (b.outcome === c.outcome && b.term === c.term && b.value === c.value) ? b : open(b, `${parts.map((p) => `\`${p}\``).join(', ')} need not be there, and a relation reads what is in it: with it ${said(b)}, without it ${said(c)}`);
    });
  }
  const held = async (of: readonly Assertion[]): Promise<{ status: string; core: readonly string[] }> => {
    const answer = await canHoldTogether(of, opts.backend, opts.timeoutMs);
    checks += answer.checks;
    return answer;
  };
  const canHold = async (of: readonly Assertion[]): Promise<string> => (await held(of)).status;
  /** What holds of another thing, asked by itself: can there be one? */
  const canBe = async (other: Prepared): Promise<string> => (other.none !== undefined ? 'unsat' : canHold([...other.assertions, ...other.beside.assertions]));
  const leaveOpen = (why: string): void => void (bounds = bounds.map((b) => (isGiven(b) ? open(b, why) : b)));
  for (const other of bounds.some(isGiven) ? (prepared.alongside ?? []) : []) {
    const refusals = [...other.relevantRefusals, ...other.beside.refusals];
    if (refusals.length === 0 && other.equated === undefined && (await canBe(other)) === 'sat') continue;
    leaveOpen(`a relation names a value by its type, which \`${other.thing}\` is or has one of too, and ${refusals.length > 0 ? 'it is not known whether there can be such a thing' : 'there can be none, or it is not known'}: whether the relation holds of that one is not told`);
  }
  for (const other of bounds.some(isGiven) ? (prepared.lenders ?? []) : []) {
    const can = await canBe(other);
    const isRead = other.relevantRefusals.length + other.beside.refusals.length === 0;
    if (can === 'sat' && isRead) continue;
    leaveOpen(`a relation reads a number of \`${other.thing}\`, and ${can === 'unsat' ? 'there can be no such thing' : 'whether there can be such a thing is not known'}`);
  }
  const { withOthers, ofConstants, ofItself } = prepared.elsewhere;
  if (withOthers.length > 0 && bounds.some((b) => b.outcome === 'vacuous') && (await canHold(withOthers)) === 'unsat' && (await canHold(ofConstants)) !== 'unsat') {
    // What is said of it alone may leave no such thing by itself: then it is no matter what the others are.
    const { status, core } = await held(ofItself);
    const why = status === 'unsat' ? `there can be no such \`${prepared.thing}\`: what is said of it cannot hold together (core ${core.length > 0 ? core.join(', ') : 'the solver named none'}). ${census}` : undefined;
    bounds = bounds.map((b) => (b.outcome !== 'vacuous' ? b : why === undefined ? open(b, `what is said of other things cannot hold together, and that says nothing of \`${prepared.thing}\``) : { ...b, detail: why }));
  }
  return { ...result, bounds, checks, apart: [...new Set(prepared.relevantRefusedRows.flatMap(({ row }) => (row.apart?.isHeld === true ? [row.apart.note] : [])))].join(', ') };
}

/** Can all of these hold together, and if not, which ones cannot? */
export async function canHoldTogether(of: readonly Assertion[], backend: Z3Backend, timeoutMs?: number): Promise<{ status: string; core: readonly string[]; checks: number }> {
  if (of.length === 0) return { status: 'sat', core: [], checks: 0 };
  const is = (k: 'nonlinear' | 'syntacticNonlinear'): boolean => of.some((a) => a.rows.some((r) => r.encoded?.[k] === true));
  const script = encodeScript({ variables: variablesOf(of), assertions: of.map((a) => a.assertion), nonlinear: is('nonlinear'), syntacticNonlinear: is('syntacticNonlinear') });
  const { status, core } = await backend.check(script.text, { timeoutMs, variables: script.symbols, witness: false });
  return { status, core: sortedCore(core), checks: 1 };
}

/** What the solver says of what was prepared. */
async function decided(model: Model, prepared: Prepared, opts: BoundsOptions, rollup: ClassRollup): Promise<BoundsResult & Pick<Prepared, 'named'>> {
  const withRequirements = opts.withRequirements === true;
  const census = axiomSentence(prepared, withRequirements);
  const base = {
    measure: prepared.measure,
    withRequirements,
    released: prepared.released,
    axioms: prepared.assertions.length,
    requirements: prepared.requirements,
    refused: prepared.refused,
    nonlinear: prepared.syntacticNonlinear,
    timeoutMs: opts.timeoutMs,
    ...(prepared.named === undefined ? {} : { named: prepared.named }),
  };

  if (prepared.none !== undefined) {
    const detail = (sense: string): string => `there can be no such \`${prepared.thing}\`, and without one \`${prepared.own}\` has no ${sense}: ${prepared.none}. ${census}`;
    return {
      ...base,
      asked: prepared.own,
      bounds: sensesOf(opts.sense).map((sense) => ({ sense, outcome: 'vacuous' as const, code: 'verification/inconsistent-axioms', detail: detail(sense), value: null, siValue: null, term: '', witness: [], checks: 0 })),
      fragment: 'qf-lra',
      logic: '',
      vacuityCore: [],
      checks: 0,
    };
  }

  // A MEASURE NO RELATION READS IS NOT A MEASURE THIS LANE CAN BOUND. There is
  // no variable to declare, no sort to give it and no axiom about it — and
  // "unbounded", the arithmetically true answer, would read as a finding about
  // a model that never mentions the quantity in a relation at all.
  if (prepared.measure === null) {
    // One a gate refused may read it all the same.
    const refused = [...prepared.relevantRefusals, ...prepared.beside.refusals];
    return {
      ...base,
      asked: prepared.own,
      // ONE ROW PER SENSE, exactly as a run that reached the solver publishes:
      // `--sense both` asks two questions and gets two answers, and a payload
      // whose shape depended on whether a solver had loaded would make the
      // tool-absent census a different document from the run it stands in for.
      bounds: sensesOf(opts.sense).map((sense) => ({
        sense,
        outcome: 'inconclusive' as const,
        code: 'verification/unsupported-construct',
        detail:
          `no relation this lane encodes reads \`${prepared.own}\`, so there is nothing to optimise over: ` +
          (refused.length > 0
            ? `${refused.length} relation(s) that read it, or may, were refused (${refusalsSentence(refused)}). `
            : 'a measure is bounded by the relations that mention it. ') +
          `${census}`,
        value: null,
        siValue: null,
        term: '',
        witness: [],
        checks: 0,
      })),
      fragment: 'qf-lra',
      logic: '',
      vacuityCore: [],
      checks: 0,
    };
  }

  // A MEASURE THAT MAY READ A VALUE AN UNREAD PART-VALUED BINDING CARRIES has
  // no bound in these axioms. They state no equality for a binding or a value
  // that equates two parts (`bind pp = top.a` beside pp's own `load default =
  // 3.0`), so what they bound is the measure's own value alone: "3 exactly"
  // where the model makes it top's a's 50. Every surface leaves a relation
  // that reads such a value undecided; so does this one, before any solver
  // runs. A limit of this tool, not of the model: never a decided row.
  if (prepared.equated !== undefined) {
    // Named as asked: the resolved feature is the shared definition's, and no bound of it is what was refused.
    const name = opts.measureSpelling ?? prepared.measure.qualifiedName;
    return {
      ...base,
      ...(opts.measureSpelling !== undefined ? { asked: opts.measureSpelling } : {}),
      bounds: sensesOf(opts.sense).map((sense) => ({
        sense,
        outcome: 'inconclusive' as const,
        code: 'verification/not-evaluable',
        detail:
          `no ${sense} of \`${name}\` is claimed: ${prepared.equated}. That is a limit of this tool, not a ` +
          `defect in the model. ${census}`,
        value: null,
        siValue: null,
        term: '',
        witness: [],
        checks: 0,
      })),
      fragment: 'qf-lra',
      logic: '',
      vacuityCore: [],
      checks: 0,
    };
  }

  const symbol = symbolOf(prepared.symbol);
  const script = encodeScript({
    variables: prepared.variables,
    assertions: [...prepared.assertions.map((a) => a.assertion), ...ofTypeAlone(prepared)],
    nonlinear: prepared.nonlinear,
    syntacticNonlinear: prepared.syntacticNonlinear,
  });
  // Every check below is over this one script (the objective is added to its text, not to its shape). The axioms
  // it asserts decide what is pinned; the refused rows the measure reaches are context refused.
  const asserted = prepared.assertions.flatMap((a) => a.rows);
  rollup.guard((r) => {
    r.refuse(
      prepared.relevantRefusedRows.map((e) => refusedClassOf(e.row, e.refusal ?? { reason: 'unparseable', detail: '' }, { model })),
    );
    r.add(
      scriptClassOf(script.shape, script.logic, new Map(prepared.variables.map((v) => [v.qualifiedName, v.sort] as const))),
      [...new Set(asserted)].filter((e) => e.encoded !== undefined).map((e) => classifyRow(e.row, { model, encoded: e.encoded! })),
      () =>
        pinnedSymbolsOf(
          model,
          prepared.assertions.filter((a) => a.assertion.kind === 'axiom').flatMap((a) => a.rows),
        ),
    );
  });
  // THE OBJECTIVE HAS TO BE DECLARED EVEN WHEN NOTHING ASSERTS IT. `encodeScript`
  // declares the symbols its assertions actually read, which is right for a
  // check and wrong for an optimisation: `--free all` releases the very axiom
  // that pinned the measure, and `(maximize |…::mtow|)` over an undeclared
  // symbol is a script z3 refuses outright — reported as a defect in this tool
  // rather than as the unbounded answer it is.
  const declared = script.symbols.includes(prepared.symbol);
  const objectiveSort =
    prepared.variables.find((v) => v.qualifiedName === prepared.symbol)?.sort ??
    'Real';
  const preamble = declared || symbol === undefined ? '' : `(declare-fun ${symbol} () ${objectiveSort})\n`;
  const symbols = declared
    ? script.symbols
    : [...script.symbols, prepared.symbol];

  let checks = 0;
  // STEP 0: can the axioms hold together at all? A bound over an unsatisfiable
  // set is entailed by a contradiction, exactly as a refinement obligation is,
  // and the core is what makes the row actionable. Its model is never read.
  let isBeside = false;
  let consistency = await opts.backend.check(script.text, {
    timeoutMs: opts.timeoutMs,
    variables: script.symbols,
    witness: false,
  });
  checks += 1;
  // And what else is said of the same thing ({@link Prepared.beside}): it shares no variable, so it is a question of its own.
  if (consistency.status !== 'unsat' && prepared.beside.assertions.length > 0) {
    const { assertions, variables } = prepared.beside;
    const is = (k: 'nonlinear' | 'syntacticNonlinear'): boolean => assertions.some((a) => a.rows.some((r) => r.encoded?.[k] === true));
    const other = encodeScript({ variables, assertions: assertions.map((a) => a.assertion), nonlinear: is('nonlinear'), syntacticNonlinear: is('syntacticNonlinear') });
    const held = await opts.backend.check(other.text, { timeoutMs: opts.timeoutMs, variables: other.symbols, witness: false });
    checks += 1;
    if (held.status === 'unsat') [consistency, isBeside] = [held, true];
    else prepared.beside.undecided = notSaid(held);
  }
  const unsaid = notSaid(consistency);
  const vacuityCore = consistency.status === 'unsat' ? sortedCore(consistency.core) : [];

  const bounds: Bound[] = [];
  const mixed = mixesSorts(symbols, prepared.variables);
  for (const sense of sensesOf(opts.sense)) {
    if (consistency.status === 'unsat') {
      bounds.push({
        sense,
        outcome: 'vacuous',
        code: 'verification/inconsistent-axioms',
        detail:
          (isBeside
            ? `there can be no such \`${prepared.thing}\`, and without one \`${prepared.own}\` has no ${sense}: what else holds of it cannot hold together `
            : `the assertions this bound would stand on cannot hold together `) +
          `(core ${vacuityCore.length > 0 ? vacuityCore.join(', ') : 'the solver named none'})` +
          (isBeside ? '. ' : `, so every bound over them is entailed by a contradiction and none is claimed. `) +
          census,
        value: null,
        siValue: null,
        term: '',
        witness: [],
        checks: 0,
      });
      continue;
    }
    const before = checks;
    let isConfirmed = false;
    const outcome = await opts.backend.optimize(
      `${script.text}${preamble}(${sense === 'max' ? 'maximize' : 'minimize'} ${symbol})\n`,
      sense,
      { timeoutMs: opts.timeoutMs, variables: symbols },
    );
    checks += 1;
    // AN OPTIMUM IS CHECKED, NOT TRUSTED, WHATEVER THE SORTS: it is kept when two plain checks agree with it, a decision
    // procedure that is not νZ: nothing feasible lies beyond it and the value itself is taken. z3's optimiser has open
    // faults on scripts of Integers alone too (issues 11517, 11558, 11581). Of a mixed-sort script (see {@link mixesSorts})
    // no other answer is kept either. What is not kept is replaced by one established over an integer branch
    // ({@link establishedOverBranches}), or withheld.
    const optimum = outcome.bound !== null && outcome.bound.infinite === 0 && outcome.bound.epsilon === 0;
    if (
      (mixed || (optimum && !prepared.syntacticNonlinear)) &&
      prepared.relevantRefusals.length === 0 &&
      prepared.beside.refusals.length === 0 &&
      outcome.status === 'sat' &&
      outcome.bound !== null
    ) {
      const b = outcome.bound;
      const value = optimum ? termRational(b.term) : undefined;
      const claims = value === undefined ? [] : ([[sense === 'max' ? '>' : '<', 'unsat'], ['=', 'sat']] as const).map(([op, want]) => [measureIs(symbol!, objectiveSort, op, value), want] as const);
      let kept = claims.length > 0;
      if (kept) {
        for (const [claim, want] of claims) {
          if (claim === undefined) {
            kept = false;
            break;
          }
          const answer = await opts.backend.check(`${script.text}${preamble}(assert ${claim})\n`, {
            timeoutMs: opts.timeoutMs,
            variables: symbols,
            witness: false,
          });
          checks += 1;
          if (answer.status !== want) {
            kept = false;
            break;
          }
        }
      }
      if (!kept) {
        const branched = prepared.syntacticNonlinear
          ? { why: 'the script is not linear, so no branch of it is the pure linear real arithmetic νZ decides', checks: 0 }
          : !mixed && objectiveSort !== 'Int'
            ? { why: 'no feature of the script is an Integer, so it has no other branch', checks: 0 }
            : await establishedOverBranches(sense, {
              prepared,
              opts,
              script,
              preamble,
              symbol: symbol!,
              symbols,
              objectiveSort,
              census,
            });
        checks += branched.checks;
        if ('row' in branched) {
          bounds.push({ ...branched.row, checks: checks - before });
          continue;
        }
        bounds.push({
          sense,
          outcome: 'inconclusive',
          code: OPTIMALITY_NOT_ESTABLISHED_CODE,
          detail:
            `no ${sense} of \`${prepared.measure.qualifiedName}\` is claimed: ` +
            (mixed
              ? `the script mixes Integer and Real ` +
                `features, a shape on which z3’s νZ was found to answer with a bound that a feasible point lies beyond ` +
                `(an infimum or a supremum approached from outside the feasible set, or an optimum that is not the ` +
                `tightest), so an answer of that kind is withheld unless it is established`
              : `z3’s νZ answered \`${b.term}\`, which the plain solver does not confirm (that nothing feasible lies beyond ` +
                `it, and that a design takes it), so it is withheld unless it is established`) +
            `: an optimum two plain checks ` +
            `confirm, or a bound νZ finds over one integer branch (every Integer feature fixed at a feasible ` +
            `point’s value) that one plain check shows nothing feasible lies beyond. None was: ${branched.why}. A ` +
            `limit of this tool, not a defect in the model. ${census}`,
          value: null,
          siValue: null,
          term: '',
          witness: [],
          checks: checks - before,
        });
        continue;
      }
      isConfirmed = true;
    }
    const row = boundRow(sense, outcome, prepared, census, checks - before);
    // Where the plain check did not say that the assertions can hold together, only a design that another one found shows it.
    if (unsaid !== undefined && !isConfirmed && (row.code === null || outcome.status === 'unsat')) {
      const detail = `whether the assertions this bound would stand on can hold together is not known, and where they cannot \`${prepared.own}\` has no ${sense}: ${unsaid.why}. ${census}`;
      bounds.push({ sense, outcome: 'inconclusive', code: unsaid.code, detail, value: null, siValue: null, term: '', witness: [], checks: checks - before });
      continue;
    }
    bounds.push(row);
  }

  return {
    ...base,
    bounds,
    fragment: script.fragment,
    logic: script.logic,
    vacuityCore,
    checks,
  };
}

/**
 * Does the script declare both an Integer and a Real symbol?
 *
 * z3's νZ over such a script answered with a bound that a feasible point lies beyond: `min x = infimum 3/4` where
 * `x = 0` is feasible (`x` Real in `[0, 1]`, `y` Integer, `y + x > 0.5`), `max x = supremum 0` where `x = 1` is,
 * and, with no strict comparison anywhere, `max x = 1 + epsilon` for `x` in `[0, 2]` beside `y - 2x <= 1` and
 * `y` in `[-4, 2]`, where 2 is attained. Scripts of one sort were right on every model of the probe battery.
 */
function mixesSorts(symbols: readonly string[], variables: readonly EncodeVariable[]): boolean {
  const sorts = new Set<string>();
  for (const name of symbols) {
    const sort = variables.find((v) => v.qualifiedName === name)?.sort;
    if (sort !== undefined) sorts.add(sort);
  }
  return sorts.has('Int') && sorts.has('Real');
}

/** How many integer branches {@link establishedOverBranches} tries before it keeps the withheld answer. */
export const MIXED_BRANCH_CAP = 16;

/** What every optimum stands on that no branch established. */
const CONFIRMED_NOTE = 'confirmed by two plain checks beside z3’s νZ';

/** What a row stands on that a branch established. */
const BRANCH_ESTABLISHED_NOTE =
  'established over an integer branch: every Integer feature fixed at a feasible point’s value, z3’s νZ over the ' +
  'pure-Real rest, and one plain check over the whole script that nothing feasible lies beyond it';

/**
 * A MIXED-SORT ANSWER ESTABLISHED OVER ONE INTEGER BRANCH, or the reason there is none.
 *
 * The feasible set is the union of its integer branches: the same assertions with every Integer symbol fixed at
 * one value. Fixed (`fixedIntegers` of {@link encodeScript}), a branch is linear real arithmetic, the fragment νZ is
 * trusted on in every all-Real script. So, starting from a feasible point a plain check gives:
 *  1. fix every Integer symbol at the point's value and optimise the branch with νZ, which gives `v`;
 *  2. check the WHOLE script for a point beyond `v` — strictly beyond for an attained value, at or beyond for
 *     a value the branch only approaches. `unsat` establishes `v`: the branch reaches it (an attained one is asked for
 *     in its turn), nothing feasible lies past it, and nothing attains an approached one;
 *  3. `sat` is a feasible point beyond `v`: the next branch starts from it.
 * An unbounded branch is a subset of the feasible set, so the whole set is unbounded and needs no check. An
 * Integer measure is constant in a branch, so its unboundedness is never established this way. What this relies
 * on is the plain check over a mixed script (as the two checks beside νZ already do) and νZ over linear real
 * arithmetic (as every all-Real bound does). After {@link MIXED_BRANCH_CAP} branches, or on any answer that is
 * not one of these, the row stays withheld and says why.
 */
async function establishedOverBranches(
  sense: OptimizeSense,
  run: {
    prepared: Prepared;
    opts: BoundsOptions;
    script: SmtScript;
    preamble: string;
    symbol: string;
    symbols: readonly string[];
    objectiveSort: string;
    census: string;
  },
): Promise<{ row: Bound; checks: number } | { why: string; checks: number }> {
  const { prepared, opts, script, preamble, symbol, symbols } = run;
  let checks = 0;
  const declared = new Set(script.symbols);
  const integers = symbols.filter((n) => prepared.variables.find((v) => v.qualifiedName === n)?.sort === 'Int');
  const unfixed = integers.find((n) => !declared.has(n));
  if (unfixed !== undefined) {
    return { why: `the encoder cannot fix the integer symbol \`${unfixed}\`, which no assertion reads`, checks };
  }
  const intMeasure = run.objectiveSort === 'Int';
  const ask = (text: string) => opts.backend.check(text, { timeoutMs: opts.timeoutMs, variables: symbols });
  let point = await ask(`${script.text}${preamble}`);
  checks += 1;
  if (point.status !== 'sat') return { why: `the plain check for a feasible point answered ${point.status}`, checks };
  for (let branch = 1; branch <= MIXED_BRANCH_CAP; branch += 1) {
    const fixed = new Map<string, bigint>();
    for (const name of integers) {
      const term = [...point.witness, ...point.completion].find((w) => w.symbol === name)?.term;
      const k = term === undefined ? undefined : integerOfTerm(term);
      if (k === undefined) return { why: `a feasible point gave \`${name}\` no integer value to fix`, checks };
      fixed.set(name, k);
    }
    const branchScript = encodeScript({
      variables: prepared.variables,
      assertions: prepared.assertions.map((a) => a.assertion),
      nonlinear: prepared.nonlinear,
      syntacticNonlinear: prepared.syntacticNonlinear,
      fixedIntegers: fixed,
    });
    const left = integers.find((n) => !branchScript.fixed.includes(n));
    if (left !== undefined) {
      return { why: `the encoder cannot fix the integer symbol \`${left}\`, which is read other than as a number`, checks };
    }
    // An Integer measure is fixed with the rest: its branch optimum is its value.
    const measured = intMeasure ? fixed.get(prepared.symbol) : undefined;
    const objective = measured === undefined ? symbol : renderRational({ num: measured, den: 1n });
    const answer = await opts.backend.optimize(
      `${branchScript.text}${preamble}(${sense === 'max' ? 'maximize' : 'minimize'} ${objective})\n`,
      sense,
      { timeoutMs: opts.timeoutMs, variables: symbols },
    );
    checks += 1;
    const b = answer.bound;
    if (answer.status !== 'sat' || b === null) {
      return { why: `νZ over integer branch ${branch} answered ${answer.status}${answer.reason ? ` (${answer.reason})` : ''}`, checks };
    }
    // The fixed values are the branch's own point, in the order the symbols are printed: a point without them
    // is one the re-read cannot read, and a witness without them is not the design.
    const values = new Map(answer.witness.map((w) => [w.symbol, w] as const));
    for (const [name, k] of fixed) values.set(name, { symbol: name, term: integerTerm(k), value: Number(k) });
    const outcome = {
      ...answer,
      witness: symbols.flatMap((n) => values.get(n) ?? []),
      completion: answer.completion.filter((w) => !fixed.has(w.symbol)),
    };
    const toward = sense === 'max' ? 1 : -1;
    if (b.infinite !== 0) {
      if (b.infinite !== toward || intMeasure) {
        return { why: `νZ over integer branch ${branch} answered \`${b.term}\`, which no branch establishes`, checks };
      }
      return { row: establishedRow(boundRow(sense, outcome, prepared, run.census, 0), run.census), checks };
    }
    const v = b.finite === undefined ? undefined : termRational(b.finite);
    // An approached bound lies on the far side of the sense: `v + ε` for a min, `v − ε` for a max.
    if (v === undefined || (b.epsilon !== 0 && (intMeasure || Math.sign(b.epsilon) !== -toward))) {
      return { why: `νZ over integer branch ${branch} answered \`${b.term}\`, which no plain check can compare`, checks };
    }
    const beyond = sense === 'max' ? (b.epsilon === 0 ? '>' : '>=') : b.epsilon === 0 ? '<' : '<=';
    const claim = measureIs(symbol, run.objectiveSort, beyond, v);
    if (claim === undefined) return { why: `νZ over integer branch ${branch} gave an Integer measure the value \`${b.term}\``, checks };
    const past = await ask(`${script.text}${preamble}(assert ${claim})\n`);
    checks += 1;
    if (past.status === 'unsat') {
      if (b.epsilon === 0) {
        // Nor is νZ's word taken that the branch reaches it.
        const taken = await ask(`${script.text}${preamble}(assert ${measureIs(symbol, run.objectiveSort, '=', v)!})\n`);
        checks += 1;
        if (taken.status !== 'sat') return { why: `νZ over integer branch ${branch} answered \`${b.term}\`, and the plain check for a design that takes it answered ${taken.status}`, checks };
      }
      return { row: establishedRow(boundRow(sense, outcome, prepared, run.census, 0), run.census), checks };
    }
    if (past.status !== 'sat') {
      return { why: `the plain check beyond the value of integer branch ${branch} answered ${past.status}`, checks };
    }
    point = past;
  }
  return { why: `the cap of ${MIXED_BRANCH_CAP} integer branches was reached before one was established`, checks };
}

/** A row {@link establishedOverBranches} decided, saying what it stands on; an undecided one as it is. */
function establishedRow(row: Bound, census: string): Bound {
  if (row.outcome === 'optimum') {
    return { ...row, detail: row.detail.replace(CONFIRMED_NOTE, BRANCH_ESTABLISHED_NOTE) };
  }
  if (row.outcome !== 'unbounded' && row.outcome !== 'supremum' && row.outcome !== 'infimum') return row;
  const head = row.detail.endsWith(census) ? row.detail.slice(0, row.detail.length - census.length) : `${row.detail} `;
  return { ...row, detail: `${head}(${BRANCH_ESTABLISHED_NOTE}) ${census}` };
}

/** `symbol op v`, in the sort the measure is declared in; `undefined` where an Integer is compared with what is none. */
function measureIs(symbol: string, sort: string, op: string, v: Rational): string | undefined {
  if (sort !== 'Int') return `(${op} ${symbol} ${renderRational(v)})`;
  return v.den === 1n ? `(${op} ${symbol} ${integerTerm(v.num)})` : undefined;
}

/** z3's rendering of an integer (`3`, `(- 2)`) as the integer it is, or `undefined` for anything else. */
function integerOfTerm(term: string): bigint | undefined {
  const t = term.trim();
  const neg = /^\(-\s+(\d+)\)$/.exec(t);
  if (neg) return -BigInt(neg[1]);
  return /^\d+$/.test(t) ? BigInt(t) : undefined;
}

/** An integer as z3 writes it. */
function integerTerm(k: bigint): string {
  return k < 0n ? `(- ${-k})` : `${k}`;
}

/** One optimiser answer as a row, with the claim it is allowed to make. */
function boundRow(
  sense: OptimizeSense,
  outcome: {
    status: string;
    reason: string;
    timeoutMs: number;
    bound: ObjectiveBound | null;
    witness: WitnessValue[];
    completion: WitnessValue[];
  },
  prepared: Prepared,
  census: string,
  checks: number,
): Bound {
  const word = sense === 'max' ? 'max' : 'min';
  const name = prepared.measure?.qualifiedName ?? '';
  const empty = { sense, value: null, siValue: null, term: '', witness: [] as WitnessValue[], checks };
  if (outcome.status === 'unknown') {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/timeout',
      detail:
        `the optimiser did not answer inside ${outcome.timeoutMs} ms (${outcome.reason || 'no reason given'}), ` +
        `so nothing is claimed about the ${word} of \`${name}\`. ${census}`,
    };
  }
  if (outcome.status === 'unsat') {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/not-evaluable',
      detail: `z3’s νZ answered that the assertions cannot hold together, and the plain check that they can: of two answers that contradict each other neither is used. ${census}`,
    };
  }
  if (outcome.status !== 'sat' || outcome.bound === null) {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/not-evaluable',
      detail:
        `the solver refused the script this tool produced: ${outcome.reason || 'no bound came back'}. ` +
        `That is a defect in this tool, not in the model. ${census}`,
    };
  }

  // AN AXIOM A GATE REFUSED IN REACH OF THE OBJECTIVE IS A MISSING AXIOM, and a
  // bound over a set smaller than the file's is not the file's bound. Dropping
  // one WIDENS the design space, so the row that would be published is looser
  // than the model's — and every decided outcome here is a claim that it is
  // not: `unbounded` says no ceiling exists, `optimum` says this one is the
  // tightest. The reach test is the one {@link ./engines/smt} applies before it
  // publishes a refutation, for the same reason and over the same closure.
  if (prepared.relevantRefusals.length > 0) {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/not-evaluable',
      detail:
        `the ${word} of \`${name}\` was computed over a PARTIAL axiom set: ` +
        `${prepared.relevantRefusals.length} relation(s) a gate refused read, or may read, what this ` +
        `objective reaches (${refusalsSentence(prepared.relevantRefusals)}), and the very relation that was dropped may be the one that bounds it. A bound ` +
        `over a widened space is looser than the model’s, so none is claimed. ${census}`,
    };
  }

  // And what a relation not read may make impossible has no end either: `consistency` is undecided there.
  const unsure = prepared.beside.refusals;
  const { undecided } = prepared.beside;
  if (unsure.length > 0 || undecided !== undefined) {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: undecided === undefined ? 'verification/not-evaluable' : undecided.code,
      detail:
        `whether there can be such a thing at all is not known, and without one \`${name}\` has no ${word}: ` +
        (undecided === undefined
          ? `${unsure.length} relation(s) that hold of it could not be read (${refusalsSentence(unsure)})`
          : `asked whether what else holds of it can hold together, ${undecided.why}`) +
        `. ${census}`,
    };
  }

  const bound = outcome.bound;
  const scale = prepared.measure;
  const si = (v: number): number => v * (scale?.siFactor ?? 1) + (scale?.siOffset ?? 0);
  const unit = scale?.unit;
  const inUnit = (v: number): string =>
    unit === null || unit === undefined
      ? `${v} (coherent SI; the feature declares no unit)`
      : `${v} [${unit}] (${si(v)} in coherent SI)`;

  // THE POINT IS RE-READ BEFORE ANY OF IT IS PUBLISHED. §5's gate, and it comes
  // before the three decided outcomes rather than beside the one that prints a
  // witness: what the gate checks is the ENCODING, and an encoding this tool
  // cannot reproduce is one no answer of this run may stand on — the `oo` and
  // the supremum included, whose rows publish no point at all.
  const confirmation = confirmBoundWitness(prepared.assertions, rereadPoint(outcome));
  if (!confirmation.ok) {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/not-evaluable',
      term: bound.term,
      detail:
        `the optimiser answered and this tool’s own evaluator would not confirm the point it stopped ` +
        `at: ${confirmation.why}. A bound whose design point this tool cannot reproduce is a statement ` +
        `about the encoding and not about the model, so none is claimed. ${census}`,
    };
  }

  if (bound.infinite !== 0) {
    // NOT EVEN AN `oo` IS PROVED OVER A NONLINEAR SCRIPT. νZ is complete for
    // linear real arithmetic and nothing else, and "unbounded" is as much a
    // claim about the tightest value as a number is — so the nonlinearity rule
    // below governs this branch too rather than being skipped by it.
    if (prepared.syntacticNonlinear) {
      return {
        ...empty,
        outcome: 'bound-without-optimality',
        code: OPTIMALITY_NOT_ESTABLISHED_CODE,
        term: bound.term,
        detail:
          `${word} \`${name}\`: no finite bound came back (z3: \`${bound.term}\`), and this script is ` +
          `not linear — νZ is complete for linear real arithmetic, so an unboundedness it reached over ` +
          `a nonlinear script is not one it established either. ${census}`,
      };
    }
    return {
      ...empty,
      outcome: 'unbounded',
      term: bound.term,
      // NO WITNESS ON AN UNBOUNDED ROW. The optimiser still hands back the
      // point it stopped at, and that point is not a witness to anything: an
      // objective with no maximum has no maximising design, so printing
      // `mtow = 0` beside "unbounded above" invites exactly the reading the row
      // exists to deny.
      witness: [],
      detail:
        `${word} \`${name}\`: unbounded ${sense === 'max' ? 'above' : 'below'} — ${census}`,
      code: null,
    };
  }
  const value = bound.value;
  if (value === null) {
    return {
      ...empty,
      outcome: 'inconclusive',
      code: 'verification/not-evaluable',
      term: bound.term,
      detail:
        `the optimum has no decimal reading (\`${bound.term}\`) — an algebraic number this tool ` +
        `will not round into a verdict. ${census}`,
    };
  }
  // NONLINEAR: A VALUE, NEVER "THE OPTIMUM". νZ is complete for linear real
  // arithmetic; what it returns over a nonlinear script is a bound it reached,
  // and §3.7 forbids presenting one of those as the optimum. The test is over
  // the SYNTAX of the script z3 was handed, which is the same question the
  // `set-logic` line answers and the conservative one: a product whose operand
  // an axiom happens to pin still reaches z3 as `(* |a| |b|)`.
  if (prepared.syntacticNonlinear) {
    return {
      ...empty,
      outcome: 'bound-without-optimality',
      code: OPTIMALITY_NOT_ESTABLISHED_CODE,
      term: bound.term,
      value,
      siValue: si(value),
      witness: outcome.witness,
      detail:
        `${word} \`${name}\`: bound found at ${inUnit(value)}, optimality not established (nonlinear) — ` +
        `z3’s νZ is complete for linear real arithmetic and this script is not linear, so this is a ` +
        `value it reached and not one it established as the tightest. ${census}`,
    };
  }
  if (bound.epsilon !== 0) {
    return {
      ...empty,
      outcome: sense === 'max' ? 'supremum' : 'infimum',
      code: null,
      term: bound.term,
      value,
      siValue: si(value),
      // NO WITNESS ON A SUPREMUM ROW EITHER, and for the reason the row itself
      // gives: the bound is never attained, so no design takes it and the point
      // the optimiser stopped at is a feasible design that is NOT at the bound.
      // Printing `payload = 5` beside "6 exactly, approached and never
      // attained" invites the one reading this row exists to deny. The point is
      // still re-read above — the gate is about the encoding, not about what is
      // printed.
      witness: [],
      detail:
        `${word} \`${name}\`: ${inUnit(value)} exactly, ${sense === 'max' ? 'approached from below' : 'approached from above'} ` +
        `and never attained — the assertions bound it strictly (z3: \`${bound.term}\`), so no design ` +
        `takes this value. ${census}`,
    };
  }
  return {
    ...empty,
    outcome: 'optimum',
    code: null,
    term: bound.term,
    value,
    siValue: si(value),
    witness: outcome.witness,
    detail:
      `${word} \`${name}\` = ${inUnit(value)} exactly (linear optimum, ${CONFIRMED_NOTE}) ` +
      `${census}`,
  };
}
