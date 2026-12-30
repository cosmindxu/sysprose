/**
 * `check-behaviour` — safety patterns over a configuration graph, and the three
 * things this engine refuses to say (plan §3.8).
 *
 * WHAT IT DECIDES, AND WHAT IT CANNOT. A property pattern is a shape with atoms
 * in it (`./atoms`) and a SCOPE it holds over. Four of the eight patterns in the
 * catalogue are SAFETY properties: every violation of one has a finite bad
 * prefix, so a search over the configuration graph either finds a run that
 * breaks it — and prints that run — or, having seen the whole graph, does not.
 * One is a GUARANTEE: `cover` asks whether some run enters a situation, which
 * is Manna–Pnueli's `◇β` — not finitely refutable, so the bad-prefix engine
 * cannot refute it, but finitely WITNESSABLE, so the same search that refutes
 * `absence` confirms it. Its two answers are `covered` and `not-covered`, and
 * neither is laundered into the four words beside them: `covered` is a witness (row
 * W1 of `./publishable`), `not-covered` a decided absence (row A5) — a missing
 * behaviour, never a violated requirement, so it exits 2 and spends the 1 only
 * under `--cover-required`.
 * One is BRANCHING-TIME: `recovery` asks whether a named state is reachable
 * from EVERY reachable configuration — `AG EF p` — which no bad-prefix search
 * decides in either direction, so it never reaches one: {@link recoveryRow} is a
 * reverse-reachability pass over the relation the walk retained, and it
 * publishes `recoverable` or `not recoverable` only where `walkIsExact` holds.
 * Two of them are LIVENESS: `existence` and `response` are violated only by an
 * INFINITE run that never delivers what was promised, and a bad-prefix search
 * finds no bad prefix for either. Under a naive "no violation found => pass"
 * rule that would print the strongest verdict this command has for exactly the
 * two properties it cannot decide, so the bad-prefix search never runs for them:
 * {@link livenessRow} is a LASSO search over the product of the configuration
 * graph and a scope monitor ({@link liveStep}, {@link lassoOf}), and it decides
 * only where the walk saw its graph whole — the gate a safety `pass` stands on.
 * The product relation it searches is the INTERPRETER's, and the chase budget
 * cuts it, so a decision also needs the cut fence: every state the budget cut
 * must carry a monitor state no continuation can violate ({@link monitorSaturated}),
 * a `before`/`between` run that owes forever is refused ({@link owedRunOf}), and
 * a row the cut relation would make VACUOUS is refused (a vacuity is a claim
 * about the whole machine, and the run may open the scope past the cut). Where
 * the walk is not whole both report `inconclusive: liveness not checked
 * in-process`, as they always did (docs/04 non-goal 4, lifted for that case
 * alone); the product-relation fences report their own sentences
 * ({@link LIVENESS_CUT_SENTENCE}). The fairness assumption is
 * {@link LIVENESS_FAIRNESS}, printed on every verdict.
 * `vogel-2022`, this lane's own citation for the catalogue, is explicit that
 * response is the path-formula exception; that is why it needs a lasso at all.
 *
 * THREE SENTENCES THIS FILE MUST NEVER PRODUCE, and where each is stopped:
 *
 *  1. **A pass on a partial walk.** `exhaustive` is read off `exploreMachine`'s
 *     result — the four conditions §3.8 states, plus the fifth this tool learned
 *     the hard way, that every guard the walk consulted decided something — and
 *     a `pass` is written only when all five hold. A bound hit, an unsupported
 *     construct or a guard nothing in the model decides makes the property
 *     `inconclusive`, never `pass`: the absence of a bad prefix in half a graph
 *     is not the absence of one, and neither is its absence in a graph missing
 *     an edge nobody decided.
 *  2. **A pass on a property class this engine cannot decide.** See the liveness
 *     paragraph above.
 *  3. **A pass over an antecedent that never holds.** A property whose scope no
 *     run ever opens is `vacuous` — inconclusive, exit 2 — because "P never
 *     happens after Q" is worth nothing on a machine that never reaches Q.
 *     Vacuity is this plan's one declared deviation from the standard (§6), and
 *     `--strict-vacuity` makes it an error rather than a row to scroll past. It
 *     does NOT change the exit code, and nothing here launders it back to green.
 *
 * A FAIL, ON THE OTHER HAND, DOES NOT NEED EXHAUSTION. The witness is a real
 * run of this semantics — the walk branches only on the declaration-order
 * tie-break the notation leaves undecided — so finding one in a partial walk
 * still refutes the property. The asymmetry is the point: a bound can hide a
 * violation, and it can never invent one.
 *
 * WHY THE WALK IS RUN TWICE. `exploreMachine` answers "was this graph seen
 * whole", which is one authority for every absence claim in this lane, and the
 * product search below answers "is there a bad prefix". Folding the second into
 * the first would put the publishability conditions in two places, and the one
 * thing worse than paying for a second walk is two readings of what
 * `exhaustive` means. That is not a slogan: this file and `reachOne` DID drift
 * apart for exactly one commit, `reach` withholding its lists over an
 * undetermined guard while `check-behaviour` printed `pass` and `exhaustive`
 * over the same machine, and the repair was to read the fifth condition off the
 * same walk result rather than to recompute it. The repair is now structural:
 * the conjunction itself is `publishabilityOf` in `./publishable`, this file and
 * `reachOne` both call it, and the only thing this one adds is the
 * product-search conjunct it passes in.
 */

import { hasOtherNames } from '../reading-names';
import { pathValuesNested, inItsNames } from '../path-values';
import { answerOfProperty, withAnswers, type AnswerCounts, type Answered } from '../answer';
import type { ElementId, ElementRecord, Model } from '@core/index';
import type { Diagnostic } from '@validation/types';
import {
  PROPERTY_PATTERN_DEFINITION,
  PROPERTY_PATTERN_QUALIFIED_NAME,
} from '../verification-vocabulary';
import {
  MALFORMED_PROPERTY_CODE,
  UNKNOWN_ATOM_CODE,
  atomHolds,
  formulaHolds,
  formulaReadsStore,
  expressionRefusal,
  expressionsIn,
  readAtom,
  type Atom,
  type AtomRefusal,
  type Observation,
} from './atoms';
import {
  MAX_COMPLETION,
  afterDuration,
  dwellTicks,
  followingBothWays,
  priorityLevel,
  hashConfig,
  leafOf,
  activeLeavesOf,
  machineRegion,
  inInstance,
  resumesHistory,
  seedStore,
  defaultsReadBy,
  triggerLabelOf,
  undecidedNow,
  type MachineConfig,
  type StepInput,
} from './config';
import { checkConformance } from './conformance';
// `boundsSentence` is IMPORTED and no longer copied. This file carried a
// byte-identical second definition of it, and the sentence it composes is the
// one every absence row in every lane is qualified by — so the two copies had to
// move together or say two different things about the same walk. That is the
// defect the publishability conjunction had one document down, and it is fixed
// the same way: one definition, two readers.
import {
  BEHAVIOUR_UNSUPPORTED_CODE,
  BEHAVIOUR_WARNING_CODES,
  BOUND_EXHAUSTED_CODE,
  DEFAULT_MAX_CONFIGS,
  DEFAULT_MAX_DEPTH,
  GUARD_UNDETERMINED_CODE,
  boundAdvice,
  boundSentence,
  chaseEnds,
  boundsSentence,
  classifyBottoms,
  constructsOf,
  exploreMachine,
  noEntryNote,
  givenAnew,
  instanceContextsOf,
  hasChoice,
  livelockFinding,
  livelockWithheldFinding,
  livelocksOf,
  machineAlphabet,
  machineStates,
  ownsMachine,
  stateMachinesIn,
  transitionLabel,
  walkableTransitions,
  type BoundHit,
  type ExploreBounds,
  type ExploreOptions,
  leafHolds,
  type ExploreResult,
  stateRef,
  transitionRef,
  type StateRef,
  type TransitionRef,
  type UnsupportedConstruct,
  mayTake,
} from './explore';
import { SEMANTIC_PROFILE, type ProfileField } from './profile';
import { advanceConfig, candidatesOf, eventBeforeDone, firesApplied, hasCoupledRegions, hasNestedParallel, isParallelRoot, openConfigs, transitionsOf, type ParCandidates } from './parallel';
import { besideSentence, onlyWhile, outsideOf, type Meeting, type Outside } from './outside';
import { MAX_WALK_ORDER_STATES_BETWEEN, ordersSpent, withinOrders } from './region-orders';
import { carriersOn } from '../keywords';
// The interpreter, for ONE reader: every witness this file publishes is replayed
// through it first (`replayWitness`). A copy of its driving rules would be a
// second reading of when a chase runs and when it stops — the gap a witness
// fell through when this search read the chase budget one way and the
// interpreter another.
import { runStateMachine, type StateStep } from '../execute';
// One definition of "may this absence be stated", shared with `reachOne` — and
// the one gate the modality reads for BOTH of its values (`walkIsExact`) and
// the exactness gate's relation half, which is what the `covered` witness
// reads, with the standing sentences (§2.4) the modality's rows and the cover
// warrant print beside a withheld or a published answer. `./explore` prints
// them as well and imports nothing from here, so this file cannot be their home.
import {
  CLAUSE_SENTENCE,
  DWELL_SENTENCE,
  clockedRecoveryExactness,
  environmentSentence,
  SIMULATOR_SENTENCE,
  publishabilityOf,
  walkIsExact,
  type FailedClause,
  BETWEEN_OPEN,
  EVENT_BETWEEN,
} from './publishable';
// Component arithmetic over the retained relation, for the avoiding cycle.
// `./scc` decides nothing about what may be published; `modalityOf` asks the
// gate first and reads the components only where it holds.
import { acyclic, reverseReachable, tarjanComponents, type Components } from './scc';

/* ───────────────────────────── the catalogue ────────────────────────────── */

/** The eight patterns, split by what a bad-prefix search can decide. */
export type PatternName =
  | 'absence'
  | 'universality'
  | 'bounded-existence'
  | 'precedence'
  | 'cover'
  | 'recovery'
  | 'existence'
  | 'response';

/**
 * Safety is decided here in the refuting direction; a guarantee is decided here
 * in the WITNESSING direction (`cover` — Manna–Pnueli's `◇β`, confirmed by one
 * run and never refuted by a finite prefix); a branching-time pattern
 * (`recovery` — `AG EF p`) is decided in BOTH directions by reverse
 * reachability over the retained relation, and by no run at all; liveness is
 * not decided in-process at all.
 */
export type PatternClass = 'safety' | 'guarantee' | 'branching' | 'liveness';

/** The five scopes, spelled as a reader writes them in the carrier. */
export type ScopeName = 'globally' | 'before' | 'after' | 'between' | 'after-until';

/** What one pattern needs, what it means, and whether this engine can decide it. */
export interface PatternSpec {
  readonly name: PatternName;
  readonly kind: PatternClass;
  /** The atom fields it needs, beyond the scope's own. */
  readonly fields: readonly ('p' | 's')[];
  /** Does it need a count? Only `bounded-existence` does. */
  readonly needsCount: boolean;
  /** One sentence, in the words the verdict line prints. */
  readonly reading: string;
}

/**
 * The catalogue, in `vogel-2022`'s split, plus the one guarantee row.
 *
 * The order is safety first, and it is not cosmetic: the four this engine
 * decides come first so a reader scanning `--help` or the guide meets what the
 * command can do before what it refuses, and the two liveness rows carry the
 * refusal in their own reading rather than in a footnote. `cover` sits BETWEEN
 * the two groups and not at the end, because `test/unit/cli-reference.test.ts`
 * asserts that the liveness pair is the LAST TWO of `PATTERN_NAMES` — the
 * `--pattern` help row says "the last two are LIVENESS" — and appending would
 * have moved that guard for a reason nobody wanted.
 */
export const PATTERNS: readonly PatternSpec[] = [
  {
    name: 'absence',
    kind: 'safety',
    fields: ['p'],
    needsCount: false,
    reading: 'P never holds',
  },
  {
    name: 'universality',
    kind: 'safety',
    fields: ['p'],
    needsCount: false,
    reading: 'P holds at every configuration',
  },
  {
    name: 'bounded-existence',
    kind: 'safety',
    fields: ['p'],
    needsCount: true,
    reading: 'P holds at most N time(s)',
  },
  {
    name: 'precedence',
    kind: 'safety',
    fields: ['p', 's'],
    needsCount: false,
    reading: 'S holds before P ever does',
  },
  {
    // THE ONE GUARANTEE. `existence` below asks the same question of EVERY run
    // and is liveness; `cover` asks it of SOME run, which one witness settles.
    name: 'cover',
    kind: 'guarantee',
    fields: ['p'],
    needsCount: false,
    reading: 'P holds on some run',
  },
  {
    // THE ONE BRANCHING-TIME ROW. Not a property of a run at all: from every
    // configuration the walk reached, is there SOME continuation that enters
    // P? A bad-prefix search finds no bad prefix for it on any graph and would
    // return `pass` for free, which is why `checkProperty` dispatches it to
    // `recoveryRow` before any search runs. Before the liveness pair for the
    // reason `cover` is.
    name: 'recovery',
    kind: 'branching',
    fields: ['p'],
    needsCount: false,
    reading: 'P is reachable from every reachable configuration',
  },
  {
    name: 'existence',
    kind: 'liveness',
    fields: ['p'],
    needsCount: false,
    reading: 'P holds at some point',
  },
  {
    name: 'response',
    kind: 'liveness',
    fields: ['p', 's'],
    needsCount: false,
    reading: 'every P is followed by an S',
  },
];

/** What one scope needs and what it means. */
export interface ScopeSpec {
  readonly name: ScopeName;
  /** The atom fields it needs. */
  readonly fields: readonly ('q' | 'r')[];
  /**
   * The fields whose holding OPENS the scope — the antecedent, for vacuity.
   *
   * Not the same list as {@link fields}, and the difference is the whole
   * vacuity rule. `after Q until R` needs both atoms and is opened by Q alone,
   * so a run that never reaches R is still a run the property spoke about;
   * `before R` needs only R and is opened — for the purpose of having said
   * anything — only when an R actually arrives, because `<>R -> (!P U R)` is
   * true and empty on a run without one. A vacuity row that named the wrong
   * atom would send a reader to fix the wrong half of their property.
   */
  readonly antecedent: readonly ('q' | 'r')[];
  /** One sentence, in the words the verdict line prints. */
  readonly reading: string;
}

/**
 * The five scopes.
 *
 * `before` and `between` both require their CLOSING atom to occur before a
 * violation counts, and that is Dwyer's reading rather than a convenience: "P
 * is absent before R" is `<>R -> (!P U R)`, so on a run where R never happens
 * there is nothing to violate. A search that reported the P alone would report
 * a violation of a property that holds.
 */
export const SCOPES: readonly ScopeSpec[] = [
  { name: 'globally', fields: [], antecedent: [], reading: 'over the whole run' },
  { name: 'before', fields: ['r'], antecedent: ['r'], reading: 'before the first R' },
  { name: 'after', fields: ['q'], antecedent: ['q'], reading: 'from the first Q onwards' },
  {
    name: 'between',
    fields: ['q', 'r'],
    antecedent: ['q', 'r'],
    reading: 'between each Q and the next R',
  },
  {
    name: 'after-until',
    fields: ['q', 'r'],
    antecedent: ['q'],
    reading: 'after each Q until the next R (or the end)',
  },
];

/** The atom fields a property can carry, which are also the carrier's attributes. */
export const PROPERTY_FIELDS = ['pattern', 'scope', 'p', 'q', 'r', 's', 'n'] as const;

/* ──────────────────────────── what a property is ────────────────────────── */

/** Where a property came from, printed on its verdict line. */
export type PropertySource = 'model' | 'flag';

/** One property as written, before anything is resolved. */
export interface PropertyText {
  readonly pattern: string;
  readonly scope: string;
  readonly p?: string;
  readonly q?: string;
  readonly r?: string;
  readonly s?: string;
  readonly n?: string;
  readonly source: PropertySource;
  /** The element the carrier sits on, or `null` for a `--pattern` flag. */
  readonly carrier: string | null;
  /**
   * Attribute names on the carrier that are not property fields.
   *
   * Present only when there ARE some, so a property nobody mistyped is the same
   * object it always was. `--pattern` refuses an unknown key outright; a
   * carrier cannot, because it is read from a model whose other attributes are
   * none of this module's business — so the ones inside a `PropertyPattern`
   * carrier are collected here and refused at {@link resolveProperty}, where
   * every other unreadable property is refused.
   */
  readonly unknownFields?: readonly string[];
  /**
   * The nested `state def` this carrier sits in, when that definition owns no
   * transition: it is no machine of its own, and the machine it is written in
   * stops at it, so no walk stands on its states. Present only then, and
   * refused at {@link checkProperty} rather than dropped (see
   * {@link propertiesOf}).
   */
  readonly stranded?: string;
}

/** One property, resolved against the machine it is about. */
interface ResolvedProperty {
  readonly text: PropertyText;
  readonly pattern: PatternSpec;
  readonly scope: ScopeSpec;
  readonly atoms: { p?: Atom; q?: Atom; r?: Atom; s?: Atom };
  readonly count: number;
}

/* ─────────────────────────────── the verdict ────────────────────────────── */

/**
 * The six words this command may reach. Nothing here is ever `proved`.
 *
 * `covered` and `not-covered` are `cover`'s alone (plan §2.2) and the
 * vocabulary is CLOSED after them. Neither is laundered into the four it grew
 * from: `covered ⇒ pass` would file a witness under a word that means "on every
 * reachable configuration", and `not-covered ⇒ inconclusive` would file a
 * DECIDED absence under the word this tool reserves for undecided. The exit
 * arithmetic in {@link behaviourReport} and the summary line in
 * `scripts/sysprose.ts` both count all six, and a guard asserts the six buckets
 * sum to the row count — a word counted nowhere falls through to exit 0.
 */
export type PropertyClaim = 'pass' | 'fail' | 'vacuous' | 'inconclusive' | 'covered' | 'not-covered';

/**
 * The census one `cover` row publishes on `--json` (plan §2.5, §3.1).
 *
 * `coverUnreachedBehindUndefinedGuard` is correction 23's exposure counted
 * rather than argued about: the states this cover did not reach whose EVERY
 * inbound walkable transition carries a guard the walk could not evaluate. A
 * state nothing points at is not counted — `[].every()` is true and an orphan
 * is not "behind" anything. `coverUnreached` is the denominator — every state
 * of the machine the walk did not reach, orphans included — so the refusal
 * sentence can quote the exposure as a fraction rather than as a universal.
 */
export interface CoverCensus {
  readonly atomKind: Atom['kind'];
  readonly scope: ScopeName;
  readonly coverUnreached: number;
  readonly coverUnreachedBehindUndefinedGuard: number;
}

/**
 * The census one `recovery` row publishes on `--json` (plan §2.5, §3.2b, §5 row
 * 9): which atom kind it read, how many configurations hold the target, how
 * many cannot reach it, how many of those `reach` would report as a trap, and
 * which clause of the exactness gate — if any — withheld the answer.
 *
 * THREE-VALUED where `TrapCensus` is, for the same reason: `cannotReach` and
 * `bottomSccOverlap` are answers about the MACHINE and read `null` whenever
 * the row was refused — by the gate, or by the atom kind — because a
 * `cannotReach: 0` on a refused walk would read as a decided absence.
 * `targetConfigs` is a fact about the RETAINED relation and stays a number on
 * every walk the arm READ — a gate refusal carries the count it collected —
 * but it is `null` on the two refusals that come before the target set is
 * collected at all (a scope this pattern gives no semantics to, an atom kind
 * it cannot observe): a `0` there would read as "no configuration holds it",
 * the same species of decided-looking absence, about a set never computed.
 *
 * The kill measurement (§3.2b): if `cannotReach` is always either 0 or the
 * whole complement of the opening's component, this pattern answers the
 * question `reach`'s trap row already answers.
 */
export interface RecoveryCensus {
  readonly atomKind: Atom['kind'];
  readonly targetConfigs: number | null;
  readonly cannotReach: number | null;
  readonly bottomSccOverlap: number | null;
  readonly refusedByGate: FailedClause;
}

/** One observation of the witness run, in the words the trace prints. */
export interface TraceStep {
  /** 0 for the opening configuration, then one per step. */
  index: number;
  /** The event offered: a trigger name, `''` for completion, `-` for the opening. */
  event: string;
  transition: TransitionRef | null;
  leaf: StateRef | null;
  stack: readonly StateRef[];
  /** Which of the property's own atoms hold here, by field name. */
  holds: readonly string[];
  /** On a step of concurrent regions (parallel state): the transitions fired, in the order applied; `declaration` says whether that is the interpreter's order. */
  fires?: readonly string[];
  declaration?: boolean;
  /** On a parallel machine: every active leaf here (one per region). */
  leaves?: readonly ElementId[];
  /**
   * On a LASSO witness (a violated liveness property): this step is part of the
   * cycle the run repeats forever. The steps before the first one are the prefix.
   */
  cycle?: boolean;
}

/**
 * The shape of a lasso counterexample: a prefix, then a cycle repeated forever —
 * or, where the prefix ends in a configuration nothing is enabled in, no cycle
 * at all and the run stays there (`stutter`).
 */
export interface Lasso {
  readonly prefixSteps: number;
  readonly cycleSteps: number;
  readonly stutter: boolean;
}

/** The three answers the modality can give about a refutation (plan §3.R). */
export type ModalityValue = 'guaranteed' | 'potential' | 'not-decided';

/**
 * Whether the violation a `fail` row printed happens on SOME run or on EVERY
 * run of the machine (plan §3.R). It annotates the refutation; it replaces
 * nothing on the row, and no count or exit code reads it.
 *
 * `guaranteed` — every maximal run of the machine reaches the violation. An
 * absence claim (register row A8): *no run avoids it*. `potential` — some run
 * avoids it, and {@link Modality.sentence} names that run: a cycle that never
 * enters the violating configuration, or a configuration of the FULL retained
 * relation with no way out (register row W3, a maximality witness — the claim
 * is that the cycle or the sink has no exit, which a missing edge invents).
 * `not-decided` — one of the seven refusals of §3.R, with the reason in the
 * sentence and, where the reason is the walk, the clause of the exactness gate
 * that failed in {@link Modality.failedClause}.
 *
 * BOTH VALUES READ ONE PREDICATE. Neither `guaranteed` nor `potential` is ever
 * composed unless `walkIsExact` holds: the first quantifies over the run set,
 * which the cooperative environment changes; the second names a run with no
 * exit, which a bound, a dwell the walk takes without waiting it out and a
 * guard nothing decided all manufacture. The value and the failed clause
 * together are this feature's census.
 */
export interface Modality {
  readonly value: ModalityValue;
  /**
   * The one line the report prints: the value word first, then the reason or
   * the named run. On a decided value over a walk that recorded a
   * nondeterministic choice, the simulator sentence is appended to it — one
   * string, one printed line.
   */
  readonly sentence: string;
  /**
   * Which clause of `walkIsExact` withheld the answer — `null` where the gate
   * held, AND `null` where the answer was withheld for a reason that is not
   * the gate's (rows 2, 3 and 4: the monitor carries state, or the atom is one
   * the retained relation cannot observe). So `value === 'not-decided' &&
   * failedClause !== null` reads exactly "refused by the gate", and the four
   * buckets of the census stay separable: a triggered machine refused at row 3
   * is an atom refusal, not an environment one.
   */
  readonly failedClause: FailedClause;
  /**
   * The avoiding run, as the sentence prints it: the cycle with its first
   * configuration repeated at the end, or the one configuration a run stops in.
   * `null` on every value but `potential`.
   */
  readonly avoiding: readonly StateRef[] | null;
}

/** What one property came to, and everything a reader needs to argue with it. */
export interface PropertyVerdict {
  /** The machine it is about. */
  machine: StateRef & { eClass: string };
  /** The property as written, with its provenance. */
  property: PropertyText;
  /** `absence` / `safety`, resolved — absent when the property was refused. */
  pattern: PatternName | null;
  patternClass: PatternClass | null;
  scope: ScopeName | null;
  /** The English reading the verdict holds under. */
  sentence: string;
  claim: PropertyClaim;
  /** The `verification/*` code, for any row that is not a pass. */
  code: string | null;
  detail: string;
  /** Did an explored run ever open the property's scope? */
  activated: boolean;
  bounds: ExploreBounds;
  /**
   * PRODUCT states the search saw — and, on a row with a witness, only those
   * seen UP TO the witness, because the search returns at the first breach.
   */
  configs: number;
  /**
   * Configurations of the MACHINE graph, `exploreMachine`'s own count.
   *
   * A second, LABELLED number beside {@link configs}, because `base` sets
   * `configs: found.configs` on every row and no sentence may quote that as a
   * total (§2.4b). The `not covered … over W configuration(s)` sentence names
   * this field, so the JSON and the prose cannot publish two unlabelled counts.
   */
  machineConfigs: number;
  exhaustive: boolean;
  boundHit: BoundHit;
  /** The sentence every figure on this row is true UNDER. */
  qualification: string;
  unsupported: readonly UnsupportedConstruct[];
  /** The run this row stands on — a bad prefix, or a `cover` witness. EMPTY on every other claim. */
  witness: readonly TraceStep[];
  /**
   * Some run or every run? Composed on a `fail` row and on no other claim.
   *
   * REQUIRED, `null` elsewhere, rather than optional: a `--json` consumer reads
   * a stable key set, and a row that carries no modality says so by carrying
   * the key. `counts` and `exitCode` never read it (plan §3.R: the exit-code
   * contract is unchanged).
   */
  modality: Modality | null;
  /** Present on a `fail` row of a liveness pattern: the shape of its lasso. */
  lasso?: Lasso;
  /**
   * The attributes this DECIDED verdict reads that the walk seeded from a
   * `default` (a start value a specialisation may redefine), as `n = 0
   * (default, redefinable)`. Present only when there are some; `=` never is.
   */
  defaults?: readonly string[];
  /** Present on a `cover` row that reached the walk, and on no other. */
  cover?: CoverCensus;
  /** Present on a `recovery` row that reached the walk, and on no other. */
  recovery?: RecoveryCensus;
}

/** What `check-behaviour` publishes. */
export interface BehaviourReport {
  /** The machine the run was scoped to. */
  machine: (StateRef & { eClass: string }) | null;
  /** Where the walk starts when the text names no start, which every verdict below rests on (`MachineReach.startNote`). */
  startNote?: string;
  properties: readonly (PropertyVerdict & Answered)[];
  answers: AnswerCounts;
  /** The reading every verdict holds under (plan §3.8). */
  profile: readonly ProfileField[];
  counts: {
    passed: number;
    failed: number;
    vacuous: number;
    inconclusive: number;
    covered: number;
    notCovered: number;
  };
  /** Was the vacuity row raised to an error? It changes no exit code (§2). */
  strictVacuity: boolean;
  /** Does a `not-covered` row spend the 1? It changes no claim word (§2.2). */
  coverRequired: boolean;
  exitCode: 0 | 1 | 2;
  diagnostics: Diagnostic[];
}

/** What a caller may set. */
export interface BehaviourOptions extends ExploreOptions {
  /** The machine to check. Required: a property is about one machine. */
  machineId: ElementId;
  /** One property from the command line, in the `key=value` spelling. */
  pattern?: string;
  /** Raise the vacuity row to an ERROR. It changes no exit code (§2). */
  strictVacuity?: boolean;
  /**
   * Exit 1 on a `not-covered` row. It raises the exit code and NEVER the claim:
   * promoting `not-covered` to `fail` would print `verification/refuted` about
   * a design that violates nothing — the defect `cover` exists to fix,
   * reproduced by the fix (§2.2).
   */
  coverRequired?: boolean;
  /**
   * Also check that the machine, where it specialises another (`state def X :> Y`), preserves the traces of its
   * general ({@link conformanceVerdict}). Off by default: it adds a row to every specialising machine's report.
   */
  conformance?: boolean;
}

/* ──────────────────────────── reading a property ────────────────────────── */

/** A property text, or the reason it could not be read. */
type TextResult =
  | { readonly ok: true; readonly text: PropertyText }
  | { readonly ok: false; readonly detail: string };

/**
 * Read the `key=value` spelling `--pattern` takes.
 *
 * ONE GRAMMAR FOR BOTH DOORS. The fields are exactly the carrier's attributes,
 * in the same names, so a property typed at a terminal and one written into a
 * file are the same property and a reader learns one vocabulary. The separator
 * is `,` or `;`, and a field value may hold neither — which is the one thing
 * the carrier form can express and this one cannot, and is said in the help
 * text rather than left to be discovered.
 */
export function parsePropertyText(raw: string, source: PropertySource = 'flag'): TextResult {
  const fields = new Map<string, string>();
  for (const part of raw.split(/[,;]/)) {
    const chunk = part.trim();
    if (chunk === '') continue;
    const eq = chunk.indexOf('=');
    if (eq <= 0) {
      return {
        ok: false,
        detail:
          `\`${chunk}\` is not a \`key=value\` field. A property is written ` +
          `\`pattern=absence, scope=globally, p=state failsafe\` — the same field names the ` +
          `\`@${PROPERTY_PATTERN_DEFINITION}\` carrier uses.`,
      };
    }
    const key = chunk.slice(0, eq).trim();
    const value = chunk.slice(eq + 1).trim();
    if (!(PROPERTY_FIELDS as readonly string[]).includes(key)) {
      return {
        ok: false,
        detail: `\`${key}\` is not a property field — they are ${PROPERTY_FIELDS.join(', ')}.`,
      };
    }
    if (fields.has(key)) {
      return { ok: false, detail: `\`${key}\` is given twice; a property states each field once.` };
    }
    fields.set(key, value);
  }
  if (fields.size === 0) {
    return {
      ok: false,
      detail:
        'no fields at all. A property is written `pattern=absence, scope=globally, p=state failsafe`.',
    };
  }
  return {
    ok: true,
    text: {
      pattern: fields.get('pattern') ?? '',
      scope: fields.get('scope') ?? 'globally',
      ...(fields.has('p') ? { p: fields.get('p')! } : {}),
      ...(fields.has('q') ? { q: fields.get('q')! } : {}),
      ...(fields.has('r') ? { r: fields.get('r')! } : {}),
      ...(fields.has('s') ? { s: fields.get('s')! } : {}),
      ...(fields.has('n') ? { n: fields.get('n')! } : {}),
      source,
      carrier: null,
    },
  };
}

/** The text a carrier cell holds, unquoted — the lexeme shape facets use. */
function cellText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string') return parsed;
    } catch {
      // A malformed literal is still text somebody wrote: hand it back unquoted
      // rather than dropping the carrier it is on.
    }
    return raw.slice(1, -1);
  }
  return raw;
}

/**
 * Is this element a `@SysproseVerification::PropertyPattern { … }` carrier?
 *
 * Both spellings of the type, for the reason `isEvidenceCarrier` accepts both:
 * the parser stores what was written, and a tool that could not read the short
 * form after telling the reader to import the package would be refusing its own
 * documentation. A non-annotating `metadata PropertyPattern` is NOT a carrier —
 * that owns facets for its owner, and reading it as a property would let two
 * carriers collide.
 */
export function isPropertyCarrier(el: ElementRecord): boolean {
  if (el.eClass !== 'MetadataUsage' || el.attrs.annotation !== true) return false;
  const type = el.attrs.type;
  return type === PROPERTY_PATTERN_QUALIFIED_NAME || type === PROPERTY_PATTERN_DEFINITION;
}

/**
 * A LONE DEFINITION: a `state def` that owns no transition, nor does a state inside it, and is written inside
 * no machine. It is no machine of its own (`ownsMachine`, `./explore`), and no
 * machine's text holds it, so no machine's {@link propertiesOf} reads what it
 * carries — unlike a nested definition that owns no transition, whose carriers
 * the machine it is written in reports. A library element is never one.
 *
 * OWNERSHIP ONLY, AND A TYPED USE DOES NOT CHANGE IT: `state m2 : Modes` inside
 * a machine leaves `Modes` lone, because no run of the machine enters the
 * definition's states (`docs/06` §8.15). Its properties stay `not checked`.
 */
export function isLoneDefinition(model: Model, el: ElementRecord): boolean {
  if (el.eClass !== 'StateDefinition' || el.attrs.isLibrary === true || ownsMachine(model, el)) return false;
  for (let p: ElementId | null = el.ownerId; p != null; ) {
    const owner = model.get(p);
    if (owner === undefined) break;
    if (ownsMachine(model, owner)) return false;
    p = owner.ownerId;
  }
  return true;
}

/**
 * The lone definitions ({@link isLoneDefinition}) at or under `scopeId`, or in
 * the whole model when it is absent, that carry a property, in model order —
 * the outermost of them only: one written inside another is left out, since
 * the outer one's {@link propertiesOf} reads its carriers already.
 *
 * WHAT A REFERENCE CAN NAME BESIDE A MACHINE. Named, such a definition reports
 * what it carries as not checked ({@link checkProperty}), and nothing else
 * does. So a reference that holds one beside a machine is not answered with
 * the machine alone, which checked that machine and passed the definition's
 * properties over in silence (exit 0 when the machine's own held); it is
 * refused with both listed (`behaviourMachineFor`, `./report-lines`). And the
 * app's pick rows, which list what a person can select, list these beside the
 * machines.
 */
export function loneCarriersIn(model: Model, scopeId?: ElementId): ElementRecord[] {
  const pool =
    scopeId === undefined
      ? model.all()
      : [model.get(scopeId), ...model.descendants(scopeId)].filter((el): el is ElementRecord => el !== undefined);
  const carriers = pool.filter((el) => isLoneDefinition(model, el) && propertiesOf(model, el.id).length > 0);
  const ids = new Set(carriers.map((el) => el.id));
  return carriers.filter((el) => {
    for (let p: ElementId | null = el.ownerId; p != null; p = model.get(p)?.ownerId ?? null) {
      if (ids.has(p)) return false;
    }
    return true;
  });
}

/**
 * The sentence that names the machines written inside a lone definition, which
 * are each checked by their own names and never by the definition's: `''` when
 * there is none. Printed on every `not checked` row about the definition, and
 * by the refusal of a state written in it, so a reader has the reference that
 * decides each machine inside (the O8 S2 review's `top3` probe). `verb` is the
 * command's own word for what it does to a machine — `check-behaviour` checks,
 * `reach` walks — so a refusal never speaks for the other command.
 */
export function machinesInsideSentence(model: Model, definitionId: ElementId, verb = 'checked'): string {
  // One that has its steps from another is a machine where it is asked for, and is not written inside itself.
  const inside = stateMachinesIn(model, definitionId).filter((m) => m.id !== definitionId).map((m) => `\`${model.qualifiedName(m.id) || m.id}\``);
  if (inside.length === 0) return '';
  return inside.length === 1
    ? `The machine written inside it, ${inside[0]}, is ${verb} when it is named itself.`
    : `The machines written inside it — ${inside.join(', ')} — are each ${verb} when named themselves.`;
}

/**
 * Every property carried inside one machine, in model order.
 *
 * Read from the machine AND its region: the natural home for a property about
 * a machine is the machine itself, and the natural home for one about a state
 * is that state. Both are inside the graph the walk covers, so both are about
 * the same runs.
 *
 * THE REGION, NOT EVERY DESCENDANT. A `state def` written inside the machine is
 * a machine of its own (`stateMachinesIn`, `./explore`), and a carrier on it or
 * on one of its states is a claim about ITS runs. Read from every descendant,
 * that carrier was checked against the outer walk as well, which never stands
 * on the nested definition's states — so `absence of state y` carried by
 * `Inner` printed PASS under `Outer` and FAIL under `Inner`, and the outer
 * machine's pick row counted a property that was not its own.
 * `machineRegion` stops below the nested definition but keeps the
 * definition itself, whose own carriers are its, so it is skipped as a holder.
 *
 * UNLESS THE DEFINITION IS NO MACHINE. A nested `state def` that owns no
 * transition is not a machine (`ownsMachine`, `./explore`), and the outer walk
 * still stops at it, so the region reading alone left its carriers checked by
 * no surface at all: `check-behaviour --element Outer` said the machine states
 * no property, and the refusal for `--element Outer::Inner` sent the reader
 * back to `Outer`. Such a carrier is read HERE, on the machine whose text holds
 * it, marked `stranded` with the definition it sits in, and refused as
 * inconclusive — a property somebody wrote is never dropped from the run, for
 * the same reason a misspelled field is not (the S4 review's `q4` probe). The
 * definition's own region is read the same way, down to a nested definition
 * that IS a machine, whose carriers are its own.
 *
 * AND A LONE DEFINITION, NAMED BY ITSELF. A top-level `state def` that owns no
 * transition ({@link isLoneDefinition}) is in no machine's text, so the reading
 * above never reaches its carriers. Given as `machineId` — what a reference
 * that is such a definition and carries a property names
 * (`behaviourMachineFor`, `./report-lines`) — its carriers are read the same
 * way, every one marked `stranded`, and refused at {@link checkProperty}. A
 * machine written inside it keeps its own carriers: a nested definition that
 * owns a transition, and a composite state that does, which in a definition
 * that is no machine is a machine of its own (`stateMachinesIn`).
 */
export function propertiesOf(model: Model, machineId: ElementId): PropertyText[] {
  const out: PropertyText[] = [];
  // In model order: a stranded definition's carriers are read where it stands
  // in the region, between the machine's own.
  const holders: { holder: ElementRecord; stranded?: string }[] = [];
  const machineEl = model.get(machineId);
  const lone =
    machineEl !== undefined && isLoneDefinition(model, machineEl)
      ? model.qualifiedName(machineId) || machineId
      : undefined;
  if (machineEl) holders.push({ holder: machineEl, ...(lone !== undefined ? { stranded: lone } : {}) });
  // Under a lone definition only: is `el`, or what holds it below `regionId`,
  // a machine of its own?
  const inMachineBelow = (el: ElementRecord, regionId: ElementId): boolean => {
    for (let at: ElementRecord | undefined = el; at !== undefined && at.id !== regionId; ) {
      if (ownsMachine(model, at)) return true;
      at = at.ownerId != null ? model.get(at.ownerId) : undefined;
    }
    return false;
  };
  const region = (regionId: ElementId, stranded: string | undefined): void => {
    const view = machineRegion(model, regionId);
    for (const el of view.descendants) {
      // A property a general machine carries is checked on that machine, not again here.
      if (view.inheritedFrom(el.id) !== undefined) continue;
      if (lone !== undefined && inMachineBelow(el, regionId)) continue;
      if (el.eClass !== 'StateDefinition') {
        holders.push({ holder: el, ...(stranded !== undefined ? { stranded } : {}) });
        continue;
      }
      if (ownsMachine(model, el)) continue;
      const name = model.qualifiedName(el.id) || el.id;
      holders.push({ holder: el, stranded: name });
      region(el.id, name);
    }
  };
  region(machineId, lone);
  for (const { holder, stranded } of holders) {
    for (const carrier of carriersOn(model, holder.id, isPropertyCarrier)) {
      const cells = new Map<string, string>();
      const unknown: string[] = [];
      for (const cell of model.children(carrier.id)) {
        if (cell.eClass !== 'AttributeUsage') continue;
        const name = cell.declaredName ?? '';
        const value = cellText(cell.attrs.value);
        if (name === '' || value === undefined) continue;
        // A CELL THIS MODULE DOES NOT KNOW IS NOT A CELL TO SKIP. `scope` is
        // the one field with a default, so a carrier written `scpoe = "after"`
        // silently re-read as `scope = globally` is a DIFFERENT property — and
        // one this command will happily decide, print a witness for and exit 1
        // on, about a claim nobody made. Collected and refused, exactly as the
        // `--pattern` grammar refuses an unknown key.
        if (!(PROPERTY_FIELDS as readonly string[]).includes(name)) {
          unknown.push(name);
          continue;
        }
        cells.set(name, value);
      }
      out.push({
        pattern: cells.get('pattern') ?? '',
        scope: cells.get('scope') ?? 'globally',
        ...(cells.has('p') ? { p: cells.get('p')! } : {}),
        ...(cells.has('q') ? { q: cells.get('q')! } : {}),
        ...(cells.has('r') ? { r: cells.get('r')! } : {}),
        ...(cells.has('s') ? { s: cells.get('s')! } : {}),
        ...(cells.has('n') ? { n: cells.get('n')! } : {}),
        source: 'model',
        carrier: model.qualifiedName(holder.id) || holder.id,
        ...(unknown.length > 0 ? { unknownFields: unknown } : {}),
        ...(stranded !== undefined ? { stranded } : {}),
      });
    }
  }
  return out;
}

/* ──────────────────────────── resolving a property ──────────────────────── */

/** A resolved property, or the refusal that stopped it. */
type ResolveResult =
  | { readonly ok: true; readonly property: ResolvedProperty }
  | { readonly ok: false; readonly refusal: AtomRefusal };

function malformed(detail: string): { ok: false; refusal: AtomRefusal } {
  return { ok: false, refusal: { code: MALFORMED_PROPERTY_CODE, detail, candidates: [] } };
}

/**
 * Resolve a written property against the machine.
 *
 * Every refusal here is `verification/malformed-property` or
 * `verification/unknown-atom`, and every one of them makes the property
 * INCONCLUSIVE rather than absent: a property nobody could read is not a
 * property that holds, and dropping it from the run would let a typo look like
 * a clean sweep.
 */
function resolveProperty(model: Model, machineId: ElementId, text: PropertyText): ResolveResult {
  if (text.unknownFields !== undefined && text.unknownFields.length > 0) {
    return malformed(
      `${text.unknownFields.map((f) => `\`${f}\``).join(', ')} ` +
        `${text.unknownFields.length === 1 ? 'is not a property field' : 'are not property fields'} — ` +
        `they are ${PROPERTY_FIELDS.join(', ')}. The carrier is refused rather than read without ` +
        'them: `scope` defaults, so a misspelled one would quietly become a different property and ' +
        'be decided as if somebody had written it.',
    );
  }
  const pattern = PATTERNS.find((p) => p.name === text.pattern);
  if (!pattern) {
    return malformed(
      `\`${text.pattern === '' ? '(none)' : text.pattern}\` is not a pattern in the catalogue — ` +
        `it holds ${PATTERNS.map((p) => `\`${p.name}\``).join(', ')}.`,
    );
  }
  const scope = SCOPES.find((s) => s.name === text.scope);
  if (!scope) {
    return malformed(
      `\`${text.scope === '' ? '(none)' : text.scope}\` is not a scope — ` +
        `they are ${SCOPES.map((s) => `\`${s.name}\``).join(', ')}.`,
    );
  }
  const atoms: { p?: Atom; q?: Atom; r?: Atom; s?: Atom } = {};
  const fields: readonly ('p' | 'q' | 'r' | 's')[] = [...pattern.fields, ...scope.fields];
  for (const field of fields) {
    const written = text[field];
    if (written === undefined || written.trim() === '') {
      return malformed(
        `\`${pattern.name}\` ${scope.fields.includes(field as 'q' | 'r') ? `over the \`${scope.name}\` scope ` : ''}` +
          `needs a \`${field}\` atom (${readingFor(pattern, scope)}), and the property states none.`,
      );
    }
    const read = readAtom(model, machineId, written);
    if (!read.ok) return { ok: false, refusal: read.refusal };
    atoms[field] = read.atom;
  }
  let count = 0;
  if (pattern.needsCount) {
    const raw = (text.n ?? '').trim();
    const parsed = Number(raw);
    if (raw === '' || !Number.isInteger(parsed) || parsed < 0) {
      return malformed(
        `\`bounded-existence\` needs an \`n\` — the number of times P may hold — and this ` +
          `property states ${raw === '' ? 'none' : `\`${raw}\``}. A bound nobody wrote is a bound ` +
          'nobody meant, so there is no default.',
      );
    }
    count = parsed;
  }
  return { ok: true, property: { text, pattern, scope, atoms, count } };
}

/**
 * The English reading of a pattern over a scope, with the atoms filled in.
 *
 * ONE PASS, NOT FIVE. The placeholders are single letters, and an atom's own
 * text may contain one: `state N`, `state P`, a guard expression over a feature
 * called `R`. Substituting them one letter at a time re-scans text that was
 * just written in, so `absence of state N` came out as "`state 0` never holds"
 * — a verdict, and a `verification/refuted` message, naming a state the model
 * does not have. A single alternation with a replacer function never looks at
 * its own output.
 */
function readingFor(pattern: PatternSpec, scope: ScopeSpec, atoms?: ResolvedProperty['atoms'], n = 0): string {
  const fill = (letter: string, atom: Atom | undefined): string =>
    atom ? `\`${atom.text}\`` : letter;
  const body = pattern.reading.replace(/\b[PSN]\b/g, (letter) =>
    letter === 'P' ? fill('P', atoms?.p) : letter === 'S' ? fill('S', atoms?.s) : String(n),
  );
  const where = scope.reading.replace(/\b[QR]\b/g, (letter) =>
    letter === 'Q' ? fill('Q', atoms?.q) : fill('R', atoms?.r),
  );
  return `${body}, ${where}`;
}

/* ─────────────────────────────── the monitor ────────────────────────────── */

/**
 * The valuation of one observation: which of the property's atoms hold there.
 *
 * `undefined` for an atom the property does not use. An atom that could not be
 * evaluated does not reach here — it becomes a refusal at the call site, which
 * is the fail direction `./atoms` states.
 */
interface Valuation {
  p?: boolean;
  q?: boolean;
  r?: boolean;
  s?: boolean;
}

/**
 * What a monitor remembers between observations.
 *
 * It is a DFA state, and it is part of the search key: two visits to one
 * configuration with different monitor states are different futures, and
 * merging them would let a run that had already seen Q inherit the answer of
 * one that had not.
 */
interface Monitor {
  /** Is a scope segment open here? */
  readonly open: boolean;
  /** Has a segment ever opened on this run? — the vacuity question. */
  readonly activated: boolean;
  /** Has a segment CLOSED on this run? `before` and `between` need it. */
  readonly closed: boolean;
  /** OCCURRENCES of P in the current segment, saturating at the bound + 1. */
  readonly count: number;
  /**
   * Did P hold at the PREVIOUS observation of this segment?
   *
   * `bounded-existence` counts occurrences of P and not configurations at which
   * P holds, which are different numbers the moment a P persists: a composite
   * state entered once is on the active stack at every observation until it is
   * left, and counting each of those would refute "P holds at most once" about
   * a machine that enters it exactly once. Dwyer's at-most-N formula —
   * `!P W (P W (!P W (P W []!P)))` for N = 2 — counts the maximal intervals in
   * which P holds, so this bit is what turns the count into a RISING EDGE.
   */
  readonly pHeld: boolean;
  /** Has S held in the current segment? — `precedence`. */
  readonly sSeen: boolean;
  /** Has P held in an open segment at all? — precedence's own antecedent. */
  readonly pSeen: boolean;
  /** A violation is established once the segment's closing condition is met. */
  readonly pending: boolean;
  /** Established: this run breaks the property. */
  readonly violated: boolean;
}

const OPENING: Monitor = {
  open: false,
  activated: false,
  closed: false,
  count: 0,
  pHeld: false,
  sSeen: false,
  pSeen: false,
  pending: false,
  violated: false,
};

/** A process-local key for a monitor state — the second half of the search key. */
function monitorKey(m: Monitor): string {
  return `${m.open ? 1 : 0}${m.activated ? 1 : 0}${m.closed ? 1 : 0}${m.count}${m.pHeld ? 1 : 0}${m.sSeen ? 1 : 0}${m.pSeen ? 1 : 0}${m.pending ? 1 : 0}${m.violated ? 1 : 0}`;
}

/**
 * One step of the monitor: fold one observation's valuation into the state.
 *
 * THE ORDER OF THE THREE HALVES IS THE SEMANTICS, and each is Dwyer's rather
 * than a convenience:
 *
 *  - **Closing first.** `!P U R` asks P to be false at every observation
 *    STRICTLY BEFORE the first R, so at the R itself P is allowed. Checking P
 *    first would report a violation at the very observation that ends the
 *    scope.
 *  - **Then S, then P**, for the same reason on `precedence`: `!P U S` allows P
 *    at the observation where S first holds.
 *  - **Opening last, inclusive, and NOT where the closing atom also holds.**
 *    `after Q` is `[](Q -> [](…))`, which puts the Q observation itself inside
 *    the scope — so a P at the Q is inside it. The opening is applied after the
 *    closing so that a `between` segment which ends at this observation is shut
 *    before the test that would re-open it. And the two two-atom scopes carry
 *    Dwyer's `Q & !R` conjunct — `[]((Q & !R & <>R) -> (!P U R))` for `between`
 *    and `[]((Q & !R) -> (!P W R))` for `after … until` — so an observation
 *    where Q and R hold TOGETHER opens nothing at all. Without that conjunct a
 *    machine whose Q always coincides with its R (a composite state and the
 *    substate its entry cascades into, say, or a trigger and the state it lands
 *    in) would open a segment the property never opened, and the run that
 *    followed would be printed as a `fail` refuting nothing.
 */
function monitorStep(p: ResolvedProperty, m: Monitor, v: Valuation): Monitor {
  if (m.violated) return m;
  const { pending } = m;
  let { open, activated, closed, count, pHeld, sSeen, pSeen } = m;
  const scope = p.scope.name;

  // `before R` IS OPEN FROM THE OPENING CONFIGURATION, and saying so here
  // rather than in the opening block below is what makes an R at that very
  // first observation close a scope that was already running. Without it the
  // closing test — which asks whether a segment is open — would find none on
  // the first observation, the scope would open AFTER the R that should have
  // ended it, and `absence of P before R` on a machine whose opening state IS
  // the R would check P over a segment the property says is empty.
  if (scope === 'before' && !closed) open = true;

  // ── closing ──
  if (open && v.r === true && (scope === 'before' || scope === 'between' || scope === 'after-until')) {
    open = false;
    closed = true;
    // THE ANTECEDENT OF `before` AND `between` IS THE CLOSING ATOM, not the
    // opening one. "P is absent before R" is `<>R -> (!P U R)`: on a run where
    // R never happens the property is true and says nothing, so the scope
    // counts as OPENED for the vacuity question only once an R has closed it.
    if (scope === 'before' || scope === 'between') activated = true;
    if (pending) return { ...m, open, activated, closed, pending: false, violated: true };
    // A `between` segment that closes takes its per-segment counters with it,
    // `pHeld` among them: the next segment's first P is a new occurrence.
    count = 0;
    pHeld = false;
    sSeen = false;
  }

  // ── opening ──
  if (!open) {
    if (scope === 'globally') {
      open = true;
      activated = true;
    } else if (scope === 'before') {
      // Open from the start, and once closed it never re-opens: there is only
      // one "before the first R". `activated` is NOT set here — see above.
      open = !closed;
    } else if (v.q === true && !(v.r === true && (scope === 'between' || scope === 'after-until'))) {
      // DWYER'S `Q & !R`, and it is the whole reason this test is not just
      // `v.q === true`. Both two-atom scopes are written over `Q & !R`, so an
      // observation at which the closing atom holds as well opens no segment:
      // there is nothing between a Q and an R that are the same observation.
      // `after Q` has no R to conflict with and is unaffected.
      open = true;
      count = 0;
      pHeld = false;
      sSeen = false;
      // `after` and `after-until` have no closing requirement, so reaching Q is
      // the whole antecedent.
      if (scope === 'after' || scope === 'after-until') activated = true;
    }
  }
  if (!open) {
    return { open, activated, closed, count, pHeld: false, sSeen, pSeen, pending, violated: false };
  }

  // ── the pattern, inside an open segment ──
  // `[]((Q & !R) -> (!P W (S | R)))` asks an S of EVERY observation where Q holds, not of the first alone: an S before a
  // later Q does not answer for it. Where Q is a composite state that stays active, or is entered again before an R, the
  // S has to come after the last of them. (`after Q` is Dwyer's `[]!Q | <>(Q & (!P W S))`: the first Q alone.) For the
  // other safety patterns the earliest Q asks the most, so opening once is enough.
  if (p.pattern.name === 'precedence' && v.q === true && (scope === 'between' || scope === 'after-until')) sSeen = false;
  if (v.s === true) sSeen = true;
  if (v.p === true) pSeen = true;
  let breach = false;
  switch (p.pattern.name) {
    case 'absence':
    case 'cover':
      // BYTE-FOR-BYTE THE SAME BREACH. `cover` is `absence` read the other way
      // round: the "bad prefix" of `absence of P` is exactly the witness of
      // `cover P`, so the monitor is shared and only the verdict tail in
      // `checkProperty` reads the breach differently. Listed explicitly rather
      // than left to `default` so a new pattern cannot fall through this switch
      // into a silent "no breach".
      breach = v.p === true;
      break;
    case 'universality':
      breach = v.p !== true;
      break;
    case 'bounded-existence':
      // A RISING EDGE, not an observation. `p.count` bounds the number of times
      // P OCCURS, and a P that persists across a run of configurations occurred
      // once — see {@link Monitor.pHeld}.
      // An event taken and a transition fired last no longer than the step: two in a row are two.
      if (v.p === true && (!pHeld || p.atoms.p?.kind === 'trigger' || p.atoms.p?.kind === 'fires')) count = Math.min(count + 1, p.count + 1);
      breach = count > p.count;
      break;
    case 'precedence':
      breach = v.p === true && !sSeen;
      break;
    default:
      // The liveness patterns never reach here: `checkProperty` answers them
      // before a walk starts. Left explicit so a new pattern cannot fall
      // through this switch into a silent "no breach".
      breach = false;
  }

  if (!breach) {
    return { open, activated, closed, count, pHeld: v.p === true, sSeen, pSeen, pending, violated: false };
  }
  // `before` and `between` need the segment to CLOSE before the breach counts:
  // on a run where R never comes, there is nothing to violate. `globally`,
  // `after` and `after-until` establish it on the spot.
  const needsClosing = scope === 'before' || scope === 'between';
  return {
    open,
    activated,
    closed,
    count,
    pHeld: v.p === true,
    sSeen,
    pSeen,
    pending: needsClosing,
    violated: !needsClosing,
  };
}

/* ────────────────────────────── the search ──────────────────────────────── */

/** One node of the product search: a configuration, a monitor, and how we got here. */
interface ProductNode {
  readonly config: MachineConfig;
  /** `hashConfig(config)`, kept so the search hashes each configuration once. */
  readonly hash: string;
  readonly monitor: Monitor;
  readonly depth: number;
  /** Events taken from the opening: what the depth bound counts, as in `./explore`. */
  readonly events: number;
  /**
   * Completion steps fired since the last event: how far into its chase the
   * interpreter is here. Kept at 0, in the keyed search, wherever no completion
   * transition is due — the only place it decides anything.
   */
  readonly completionRun: number;
  readonly parent: ProductNode | null;
  readonly input: StepInput | null;
  readonly transition: ElementRecord | null;
  /** On a step of concurrent regions: every transition it fires, in the order applied, and whether that is declaration order. */
  readonly macro?: { readonly ids: readonly string[]; readonly declaration: boolean };
  /** Some step to here, or the opening, takes the regions in another order than they are written in: no run of the interpreter. */
  readonly otherOrder: boolean;
  /** Some step to here takes an event with a step due that needs none: whether it is taken there SysML does not say. */
  readonly inAChase?: boolean;
  /** Which of the property's atoms hold here, for the trace. */
  readonly holds: readonly string[];
}

/** What the product search came to. */
interface SearchResult {
  readonly violation: ProductNode | null;
  readonly activated: boolean;
  readonly pSeen: boolean;
  readonly configs: number;
  readonly boundHit: BoundHit;
  /** Set when an atom could not be evaluated where the walk offered it. */
  readonly refusal: AtomRefusal | null;
}

/** The valuation of one observation, or the refusal that stopped the walk. */
function valuationOf(
  model: Model,
  property: ResolvedProperty,
  obs: Observation,
): { ok: true; value: Valuation; holds: string[] } | { ok: false; refusal: AtomRefusal } {
  const value: Valuation = {};
  const holds: string[] = [];
  for (const field of ['p', 'q', 'r', 's'] as const) {
    const atom = property.atoms[field];
    if (!atom) continue;
    const held = atomHolds(model, atom, obs);
    if (held === undefined) return { ok: false, refusal: expressionRefusal(model, atom, obs) };
    value[field] = held;
    if (held) holds.push(field);
  }
  return { ok: true, value, holds };
}

/** What beside the machine changes something it or an atom of the property reads. */
function besideOf(model: Model, machineId: ElementId, property: ResolvedProperty): Outside | undefined {
  const texts = Object.values(property.atoms).flatMap((a) => (a === undefined ? [] : a.kind === 'expression' ? [a.argument] : a.kind === 'formula' ? expressionsIn(a.formula!) : []));
  return outsideOf(model, machineId, texts);
}

/** Why a row whose atoms read such a value is not decided. */
const askedBeside = (m: Meeting): string => `the property reads \`${m.value}\`, and ${besideSentence(m)}`;

/**
 * Breadth-first search of the product of the configuration graph and the
 * monitor, stopping at the first established violation.
 *
 * BREADTH-FIRST so the witness is the SHORTEST run that breaks the property. A
 * depth-first search would find a violation just as reliably and print a
 * hundred-step trace where a three-step one exists, and a witness nobody reads
 * is a witness that does not refute anything to the person holding it.
 *
 * The successor rule is `exploreMachine`'s, exactly: every transition enabled
 * at the INNERMOST active level, which is the set the interpreter's
 * declaration-order tie-break picks one from. Crossing the priority rule would
 * produce configurations no run of this semantics enters, and a "witness" drawn
 * from one would be a trace the model does not admit.
 *
 * AND SO IS THE CHASE BUDGET. `chaseKeyed` is the walk's own answer to "does
 * the position change what a run does next on this machine"
 * (`ExploreResult.chaseKeyed`), and where it does, a product node carries the
 * chase position beside the configuration and the monitor, and at the budget
 * offers the alphabet and no completion — the interpreter's next event, taken
 * where its chase stopped. Where it does not, the search is the one it always
 * was, and a run it would have to chase past the budget is refused — unless
 * `budgetEndsRun`: on a machine that names no trigger and has no dwell, every
 * run is the one chase from the opening, the interpreter ends it where the
 * budget stops it and nothing follows, so a completion step past the budget is
 * one no run takes, and the search does not take it either. There the search
 * without the position is exact: every step is a completion step, so a node's
 * chase position is its depth, and the breadth-first order meets each node
 * first at its smallest. It used to refuse that step, and a monitor counting
 * round a completion cycle — `bounded-existence` of a state at most 40 times
 * round a two-state cycle, which a run enters 32 times — came back
 * inconclusive rather than decided (`docs/06` §8.12).
 */
function search(
  model: Model,
  machineId: ElementId,
  property: ResolvedProperty,
  bounds: ExploreBounds,
  chaseKeyed: boolean,
  budgetEndsRun: boolean,
  live?: LiveGraph,
  /** Offer the events as well wherever a step that needs none is due (`./dispatch`, 9). */
  anyEvent = false,
): SearchResult {
  const stepMonitor = live === undefined ? monitorStep : liveStep;
  const coming = anyEvent ? bounds.alphabet : [];
  const COMPLETION: StepInput = { kind: 'completion' };
  const triggers: StepInput[] = bounds.alphabet.map((trigger): StepInput => ({ kind: 'trigger', trigger }));
  const inputs: StepInput[] = [COMPLETION, ...triggers];
  const seeded = new Map<string, unknown>();
  const machineEl = model.get(machineId);
  if (machineEl) seedStore(model, machineEl, seeded);
  const beside = besideOf(model, machineId, property);
  const { openings } = openConfigs(model, machineId, { store: seeded }, beside, coming);
  // An atom reads what another beside the machine changes: what it says is so only as long as that one cannot have moved.
  const unsure = (config: MachineConfig): boolean => beside?.asked !== undefined && config.beside?.moved === true;
  // The walk's key: the history map only where a composite resumes from it.
  const history = resumesHistory(model, machineId);
  let activated = false;
  let pSeen = false;
  // A violation on a run the interpreter does not take: it stands only where no run of its own breaks the property (`replayWitness`).
  let violation: ProductNode | null = null;
  const roots: ProductNode[] = [];
  for (const [i, opening] of openings.entries()) {
    const first = valuationOf(model, property, { config: opening.config, input: null, transition: null });
    if (!first.ok) return { violation: null, activated: false, pSeen: false, configs: 0, boundHit: 'none', refusal: first.refusal };
    const root: ProductNode = {
      config: opening.config,
      hash: hashConfig(opening.config, history),
      monitor: stepMonitor(property, OPENING, first.value),
      depth: 0,
      events: 0,
      completionRun: 0,
      parent: null,
      input: null,
      transition: null,
      // The regions entered in another order than they are written in.
      ...(i === 0 ? {} : { macro: { ids: opening.effects.fired.map((f) => f.transitionId), declaration: false } }),
      otherOrder: i > 0,
      holds: first.holds,
    };
    activated ||= root.monitor.activated;
    pSeen ||= root.monitor.pSeen;
    if (root.monitor.violated && unsure(root.config)) continue;
    if (!root.monitor.violated) roots.push(root);
    else if (i === 0) return { violation: root, activated, pSeen, configs: 1, boundHit: 'none', refusal: null };
    else violation ??= root;
  }

  // What the completion input finds at a configuration, asked once per
  // configuration: the keyed search needs it to build a key before it admits a
  // node, and again when it dequeues one.
  const completionCache = new Map<string, ParCandidates>();
  const completionAt = (config: MachineConfig, hash: string): ParCandidates => {
    let found = completionCache.get(hash);
    if (found === undefined) {
      found = candidatesOf(model, config, COMPLETION, false, coming);
      completionCache.set(hash, found);
    }
    return found;
  };
  // The orders of the regions are looked for once at a configuration, whatever the monitor says there: so no more than in the walk,
  // and where that did not reach the end of them ({@link withinOrders}) neither is claimed to.
  const triggerCache = new Map<string, ParCandidates['enabled']>();
  const enabledAt = (here: ProductNode, input: Extract<StepInput, { kind: 'trigger' }>): ParCandidates['enabled'] => {
    if (here.config.par === undefined) return candidatesOf(model, here.config, input, false, coming).enabled;
    const key = `${input.trigger}|${here.hash}`;
    let found = triggerCache.get(key);
    if (found === undefined) triggerCache.set(key, (found = candidatesOf(model, here.config, input, false, coming).enabled));
    return found;
  };
  // The walk's key rule: the chase position joins the key only where the walk
  // carried it and a completion transition is due — the one place it decides
  // what happens next.
  const keyOf = (config: MachineConfig, hash: string, monitor: Monitor, run: number): string =>
    chaseKeyed && completionAt(config, hash).enabled.length > 0
      ? `${hash}|${monitorKey(monitor)}#${run}`
      : `${hash}|${monitorKey(monitor)}`;

  const seen = new Set<string>();
  const queue: ProductNode[] = [];
  for (const root of roots) {
    const rootKey = keyOf(root.config, root.hash, root.monitor, 0);
    if (seen.has(rootKey)) continue;
    seen.add(rootKey);
    if (live !== undefined) {
      live.nodes.set(rootKey, root);
      live.order.push(rootKey);
    }
    queue.push(root);
  }
  let boundHit: BoundHit = 'none';

  while (queue.length > 0) {
    if (ordersSpent()) {
      boundHit = 'orders';
      break;
    }
    const here = queue.shift()!;
    // RUN-TO-COMPLETION IS THE PROFILE'S OWN RULE, SO THE SEARCH OBEYS IT TOO.
    // The interpreter fires a trigger-less (completion) transition before it
    // accepts any event, so at a configuration where one is enabled — or where
    // its guard is undetermined, which fails closed — no event is offered here
    // either. Without this the search takes runs the profile forbids, and a
    // `fail` or `covered` witness can stand on a configuration no run reaches
    // (the over-approximation `./explore` no longer makes) — until the chase
    // budget is spent, where the interpreter takes the next event instead.
    const completion = completionAt(here.config, here.hash);
    const due = completion.enabled.length > 0;
    const stopped = chaseKeyed && due && here.completionRun >= bounds.maxCompletion;
    // A chase the budget stopped: the interpreter takes the next EVENT here, and a run with none ends.
    // THE STATE IS A CUT of the product relation: a completion step is due here and the interpreter
    // does not take it, while the specification's run goes on past it. `due` is true, so `keyOf` carries
    // the `#run` suffix and reproduces the key this node was admitted under.
    if (live !== undefined && stopped) {
      live.cut.add(keyOf(here.config, here.hash, here.monitor, here.completionRun));
    }
    // An event where a step that needs none is due: taken or not, SysML does not say (the note in `./explore`).
    const early = due && !eventBeforeDone(model, completion.enabled);
    if (live !== undefined && early && !anyEvent && triggers.some((t) => mayTake(model, here.config, t))) live.between.add(keyOf(here.config, here.hash, here.monitor, here.completionRun));
    const offeredInputs: StepInput[] = stopped
      ? triggers
      : anyEvent && early
      ? inputs
      : (due && !eventBeforeDone(model, completion.enabled)) || undecidedNow(completion.undetermined)
        ? [COMPLETION]
        : inputs;
    for (const input of offeredInputs) {
      const enabled =
        input.kind === 'trigger' ? enabledAt(here, input) : completion.enabled;
      if (enabled.length === 0) continue;
      const priority = priorityLevel(enabled);
      for (const choice of enabled) {
        if (choice.level < priority) continue;
        if (choice.maybe === true) live?.unsure.add(keyOf(here.config, here.hash, here.monitor, here.completionRun));
        const next = advanceConfig(model, here.config, choice);
        const run = input.kind === 'completion' ? here.completionRun + 1 : 0;
        // THE CHASE BUDGET CUT THE RELATION HERE, and the source is marked BEFORE anything can drop
        // the step: the `seen` test below `continue`s past the budget gate, so a completion step whose
        // target key is already admitted used to leave no mark at all — and the lasso then read its
        // source as a node with nothing enabled and published a stutter over it. The mark is the
        // SOURCE's admitted key (`!chaseKeyed`, so `keyOf` ignores the run and matches it exactly).
        if (live !== undefined && !chaseKeyed && run > bounds.maxCompletion) {
          live.cut.add(keyOf(here.config, here.hash, here.monitor, here.completionRun));
        }
        const obs: Observation = {
          config: next.config,
          input,
          transition: choice.transition,
          ...(choice.macro === undefined ? {} : { fired: transitionsOf(choice).map((t) => t.transition.id) }),
        };
        const valued = valuationOf(model, property, obs);
        if (!valued.ok) {
          return {
            violation: null,
            activated,
            pSeen,
            configs: seen.size,
            boundHit,
            refusal: valued.refusal,
          };
        }
        const monitor = stepMonitor(property, here.monitor, valued.value);
        const hash = hashConfig(next.config, history);
        const key = keyOf(next.config, hash, monitor, run);
        // THE LASSO SEARCH NEEDS THE EDGES, the ones into keys already seen
        // above all: a cycle is an edge back. The node built here is the one
        // admitted below when the key is new, so a node and the edge that first
        // met it are one object and the prefix of a lasso is its parent chain.
        const edgeNode: ProductNode | null =
          live === undefined
            ? null
            : {
                config: next.config,
                hash,
                monitor,
                depth: here.depth + 1,
                events: here.events + (input.kind === 'completion' ? 0 : 1),
                completionRun: chaseKeyed && completionAt(next.config, hash).enabled.length === 0 ? 0 : run,
                parent: here,
                input,
                transition: choice.transition,
                ...(choice.macro === undefined && choice.outcome === undefined ? {} : { macro: firesApplied(choice) }),
                inAChase: here.inAChase === true || (input.kind === 'trigger' && (stopped || (anyEvent && early))),
                otherOrder: here.otherOrder || (due && !stopped && input.kind === 'trigger') || (choice.macro === undefined && choice.outcome === undefined ? false : !firesApplied(choice).declaration),
                holds: valued.holds,
              };
        if (live !== undefined && edgeNode !== null && !(!chaseKeyed && run > bounds.maxCompletion)) {
          live.edges.push({ from: keyOf(here.config, here.hash, here.monitor, here.completionRun), to: key, node: edgeNode });
        }
        // A key already seen is never a violation: the monitor is in the key,
        // `violated` is in the monitor, and a violated node returns below the
        // first time it is met instead of being admitted.
        if (seen.has(key)) continue;
        // THE CHASE BUDGET COMES BEFORE THE VIOLATION TEST. A configuration
        // the search reaches only by chasing past the budget is one no run of
        // the interpreter enters — its chase stops short of it — so a monitor
        // that breaks there breaks on nothing. The keyed search never chases
        // past the budget (it offers events there instead); the search without
        // the chase position refuses a chase longer than the budget rather
        // than report a violation on it — on a machine whose walk found none,
        // and on one that names no trigger, where nothing follows a stopped
        // chase and the walk kept its relation. This test used to come AFTER
        // the violation check, and `cover
        // state c66` on a 70-step chain printed `covered` over a run the
        // interpreter stops at `c65` on, every time. `>`, not `>=`: a
        // configuration reached in exactly `maxCompletion` completion steps is
        // one the interpreter reaches cleanly. Where nothing follows a stopped
        // chase (`budgetEndsRun`), the step is not refused but not taken: the
        // run ends where the budget stopped it, and that is no bound.
        if (!chaseKeyed && run > bounds.maxCompletion) {
          if (!budgetEndsRun) boundHit = 'completion';
          continue;
        }
        // THE VACUITY FLAGS FOLD ONLY WHAT THE SEARCH ADMITS, so AFTER the gate
        // above. A step the budget drops is one no run takes, and a scope it
        // would open or close — or a P it would show — is one no run sees:
        // folded before the gate, the `s0` one step past the budget on a
        // trigger-less 65-state cycle closed `between s64 and s0` and turned
        // the vacuous row into a `pass` with exit 0, while `reach` on the same
        // machine said the step back to `s0` is taken by no run. Nothing is
        // lost by folding after the `seen` test too: both flags are in the
        // monitor, and the monitor is in the key, so a key met again carries
        // the flags it was folded with the first time. (The valuation above
        // still reads a step this gate drops. Where `budgetEndsRun` over a walk
        // that finished, that cannot refuse a row: a node's chase position
        // there is its depth, and the walk without the position met past the
        // budget no configuration it had not admitted inside it, so this one
        // was valued first, at a shallower node inside the budget. Over a walk
        // that did not finish it can, and a refusal is the fail-closed answer
        // there: no pass and no vacuity stands on such a walk.)
        activated = activated || monitor.activated;
        pSeen = pSeen || monitor.pSeen;
        const node: ProductNode = edgeNode ?? {
          config: next.config,
          hash,
          monitor,
          depth: here.depth + 1,
          events: here.events + (input.kind === 'completion' ? 0 : 1),
          // The keyed search keeps the position only where it is in the key.
          completionRun: chaseKeyed && completionAt(next.config, hash).enabled.length === 0 ? 0 : run,
          parent: here,
          input,
          transition: choice.transition,
          ...(choice.macro === undefined && choice.outcome === undefined ? {} : { macro: firesApplied(choice) }),
          inAChase: here.inAChase === true || (input.kind === 'trigger' && (stopped || (anyEvent && early))),
          otherOrder: here.otherOrder || (due && !stopped && input.kind === 'trigger') || (choice.macro === undefined && choice.outcome === undefined ? false : !firesApplied(choice).declaration),
          holds: valued.holds,
        };
        if (monitor.violated) {
          if (unsure(node.config)) continue;
          if (node.otherOrder) {
            violation ??= node;
            continue;
          }
          return {
            violation: node,
            activated,
            pSeen,
            configs: seen.size,
            boundHit,
            refusal: null,
          };
        }
        // The two remaining bounds, in `exploreMachine`'s own order, the depth
        // bound counting events as it does there.
        if (node.events > bounds.maxDepth) {
          boundHit = 'depth';
          continue;
        }
        if (seen.size >= bounds.maxConfigs) {
          boundHit = 'configs';
          continue;
        }
        seen.add(key);
        if (live !== undefined) {
          live.nodes.set(key, node);
          live.order.push(key);
        }
        queue.push(node);
      }
    }
  }
  return { violation, activated, pSeen, configs: seen.size, boundHit, refusal: null };
}

/* ───────────────────────────── liveness: the lasso ───────────────────────── */

/**
 * THE FAIRNESS ASSUMPTION LIVENESS IS DECIDED UNDER, stated once and printed on
 * every liveness verdict this engine publishes (docs/04 non-goal 4).
 *
 * Dwyer's `existence` and `response` are plain LTL over the runs of the system,
 * so the reading the catalogue supports is the plain one: NO FAIRNESS. A run
 * that loops forever while a transition out of the loop stays enabled is a run
 * of the machine, and it counts against the property. The one thing assumed on
 * top is that the environment is LIVE — the same cooperative environment
 * `recovery` and the modality read — so that a run goes on while any transition
 * is enabled, and a configuration where none is repeats forever (the standard
 * stutter extension of a finite maximal run). Both halves are uniform across
 * every liveness property; neither is chosen per model.
 */
export const LIVENESS_FAIRNESS =
  'no fairness among the enabled transitions (a run may loop forever while a way out of the loop stays enabled) ' +
  'and a live environment (a run goes on while any transition is enabled, and a configuration where none is ' +
  'enabled repeats forever)';

/**
 * Why a cut state makes the product graph a relation the interpreter takes and the specification does not:
 * stated once, because the cut refusal and every decided row on a cut graph name the same boundary.
 */
export const LIVENESS_CUT_SENTENCE =
  'The interpreter’s chase budget cuts the product search’s run relation: a completion step is due at a cut state and the interpreter does not take it, while the specification’s run goes on past it';

/**
 * The whole remit of the liveness lane, in the one sentence `check-behaviour` prints under its head:
 * what a decided letter rests on in both directions, and what is left undecided in each. Stated once
 * and exported, so the CLI text cannot drift from the rule the rows are produced under.
 */
export const LIVENESS_REMIT =
  'liveness (`existence`, `response`) is decided over the product of the configuration graph and a scope monitor, by a lasso search under no fairness and a live environment (a run goes on while anything is enabled); a pass also needs every state the interpreter’s chase budget cut to carry a monitor state no continuation can violate, a fail a run the interpreter takes, and a `before`/`between` run that stays open owing forever, or a row the budget would make vacuous, is left undecided; over any other walk they report inconclusive';

/** One edge of the product graph a liveness search collects. */
interface LiveEdge {
  readonly from: string;
  readonly to: string;
  /** The observation the edge took, parented at the node it left. */
  readonly node: ProductNode;
}

/** The product graph a liveness search collects: nodes by key, in discovery order, and every edge. */
interface LiveGraph {
  readonly nodes: Map<string, ProductNode>;
  readonly order: string[];
  readonly edges: LiveEdge[];
  /**
   * The keys of the SOURCE states at which the chase budget cut the run: a completion step was due and
   * the interpreter did not take it. Every key here is an admitted node's key ({@link keyOf}), including
   * the case where the dropped step's target was already admitted, and that is what makes the fence
   * total ({@link monitorSaturated}).
   */
  readonly cut: Set<string>;
  /** The states where an event would be accepted with a step due that needs none: it may be taken there, or not. */
  readonly between: Set<string>;
  /** The states left by a transition whose guard cannot be told, in the search that follows it both ways: a run may stay there. */
  readonly unsure: Set<string>;
}

/**
 * One step of the LIVENESS monitor — {@link monitorStep}'s sibling, over the
 * same scopes and the same `Monitor` record. `pending` is read as OWED: an
 * obligation of the pattern is open and not yet met. `violated` is only the
 * FINITE half of a liveness violation, the one a scope with a closing atom
 * produces: the segment closes with the obligation still owed, which no
 * continuation repairs. The infinite half is found afterwards, as a cycle of
 * owed nodes ({@link lassoOf}).
 *
 * Dwyer's formulas, per scope, with `R` taken STRICTLY (the discharging atom
 * must hold at an observation where R does not, and the closing test runs
 * first, as in {@link monitorStep}):
 *  - `existence P`: owed from the segment's start until a P; `before R` and
 *    `between` and `after … until` are violated by an R met while owed;
 *    `after … until` and `between` re-arm at every Q that is not an R.
 *  - `response P -> S`: every P owes an S at or after it; one S clears every
 *    owed P; an R met while owed violates `before`, `between`, `after … until`.
 *  - `between` and `before` say nothing about a run that never closes, so only
 *    `globally`, `after` and `after … until` can be violated by a cycle.
 */
function liveStep(p: ResolvedProperty, m: Monitor, v: Valuation): Monitor {
  if (m.violated) return m;
  const scope = p.scope.name;
  const exist = p.pattern.name === 'existence';
  const hasR = scope === 'before' || scope === 'between' || scope === 'after-until';
  const rHolds = v.r === true;
  let { open, activated, closed, pending: owed, pSeen } = m;

  // `before R` is open from the first observation, with its obligation owed
  // already, so an R at that very observation closes a segment that owed.
  if (scope === 'before' && !closed && !open) {
    open = true;
    owed = exist;
  }
  // ── closing ──
  if (open && rHolds && hasR) {
    open = false;
    closed = true;
    if (scope === 'before' || scope === 'between') activated = true;
    if (owed) return { ...m, open, activated, closed, pending: false, violated: true };
    owed = false;
  }
  // ── opening, and the re-arming of the two repeating scopes ──
  if (!open) {
    if (scope === 'globally') {
      open = true;
      activated = true;
      owed = exist;
    } else if (scope !== 'before' && v.q === true && !(rHolds && (scope === 'between' || scope === 'after-until'))) {
      open = true;
      owed = exist;
      if (scope === 'after' || scope === 'after-until') activated = true;
    }
  } else if (exist && v.q === true && !rHolds && (scope === 'between' || scope === 'after-until')) {
    owed = true;
  }
  if (!open) {
    return { open, activated, closed, count: 0, pHeld: false, sSeen: false, pSeen, pending: false, violated: false };
  }
  // ── the pattern, inside an open segment ──
  if (exist) {
    if (v.p === true) owed = false;
  } else {
    if (v.p === true) {
      pSeen = true;
      owed = true;
    }
    if (v.s === true) owed = false;
  }
  return { open, activated, closed, count: 0, pHeld: false, sSeen: false, pSeen, pending: owed, violated: false };
}

/**
 * Does this monitor state survive EVERY continuation — the only licence a liveness row has to stand a
 * `pass` or a `fail` on a product relation the interpreter's chase budget cut?
 *
 * A cut state is reached by a prefix both readings share ({@link liveStep} is a function of the
 * observation sequence), so its monitor is the state the specification's run is in there; the run goes
 * on past the cut and the interpreter does not. The cut is harmless exactly when no continuation can
 * break the property from that monitor state. The table below is read off {@link liveStep}, cell by
 * cell, and holds for ALL valuations of P, Q, R and S — which is what makes it O(1) and independent of
 * the budget:
 *
 *  - `existence` / `globally` and `before`: `!pending` is absorbing — P has held, and no `liveStep`
 *    branch arms a `globally` or `before` obligation again (the opening branch runs only while
 *    `!open`, and a `before` close does not reopen).
 *  - `existence` / `after`: `activated && !pending` — Q has opened the scope and P has held; an
 *    `after` segment never re-arms and never closes.
 *  - `existence` / `between` and `after-until`: nothing is saturated — a later Q re-arms the
 *    obligation and a later R can close the segment while it is owed.
 *  - `response` / `before`: `closed` — after the close nothing arms, and `P` met later owes nothing
 *    because the scope is already closed. Every other response scope is unsatisfiable: a later P arms
 *    an obligation no continuation is known to answer (`between` can also close owing).
 *
 * `violated` is false on every admitted node (a violated node is returned as a violation, never
 * admitted), but the fence is answerable on its own terms and says so: a violated monitor state is not
 * saturated.
 */
function monitorSaturated(p: ResolvedProperty, m: Monitor): boolean {
  if (m.violated) return false;
  const scope = p.scope.name;
  if (p.pattern.name === 'existence') {
    if (scope === 'globally' || scope === 'before') return !m.pending;
    if (scope === 'after') return m.activated && !m.pending;
    return false;
  }
  return scope === 'before' && m.closed;
}

/** What the lasso search found: the node a counterexample leaves its prefix at, and the cycle (empty = stutter). */
interface LassoFound {
  readonly entry: string;
  readonly cycle: readonly LiveEdge[];
}

/**
 * The infinite run of a product graph that owes forever, or `null` where none exists — the lasso
 * search's answer for EVERY scope, so the scopes the lasso does not read can be fenced with it.
 *
 * Over the product graph a search collected WHOLE (the caller has checked that),
 * an infinite run that owes forever is exactly one of two shapes: a cycle every
 * node of which is OWED (found as a strongly connected component of the owed
 * subgraph — `./scc`'s Tarjan — with at least one edge), or a node with no
 * successor at all that is owed (the run stays there: the stutter extension
 * {@link LIVENESS_FAIRNESS} names). Only `globally`, `after` and
 * `after … until` are violated this way; a scope that needs its R to arrive
 * (`before`, `between`) is violated by the finite prefix the search returns.
 *
 * The counterexample chosen is the one entered earliest in discovery order,
 * which is the one with the shortest prefix, and the cycle through its entry is
 * the shortest the owed subgraph offers. Both are deterministic.
 */
function owedRunOf(g: LiveGraph): LassoFound | null {
  const index = new Map<string, number>();
  g.order.forEach((k, i) => index.set(k, i));
  const owed = g.order.map((k) => g.nodes.get(k)!.monitor.pending);
  const out: number[][] = g.order.map(() => []);
  const hasEdge: boolean[] = g.order.map(() => false);
  const edgesOf: LiveEdge[][] = g.order.map(() => []);
  for (const e of g.edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined) continue;
    hasEdge[a] = true;
    if (owed[a] && owed[b]) {
      out[a].push(b);
      edgesOf[a].push(e);
    }
  }
  let best: { at: number; found: LassoFound } | null = null;
  // The stutter: an owed node nothing leaves.
  for (let i = 0; i < g.order.length; i++) {
    if (owed[i] && !hasEdge[i]) {
      best = { at: i, found: { entry: g.order[i], cycle: [] } };
      break;
    }
  }
  const comps = tarjanComponents(out);
  for (const members of comps.members) {
    const hasCycle = members.length > 1 || out[members[0]].includes(members[0]);
    if (!hasCycle || !owed[members[0]]) continue;
    const entry = members[0];
    if (best !== null && best.at <= entry) continue;
    // The shortest cycle through `entry`, inside its component.
    const comp = comps.componentOf[entry];
    const prev = new Map<number, LiveEdge & { fromIdx: number }>();
    const queue: number[] = [entry];
    let closing: (LiveEdge & { fromIdx: number }) | null = null;
    for (let qi = 0; qi < queue.length && closing === null; qi++) {
      const a = queue[qi];
      for (const e of edgesOf[a]) {
        const b = index.get(e.to)!;
        if (comps.componentOf[b] !== comp) continue;
        if (b === entry) {
          closing = { ...e, fromIdx: a };
          break;
        }
        if (!prev.has(b)) {
          prev.set(b, { ...e, fromIdx: a });
          queue.push(b);
        }
      }
    }
    if (closing === null) continue;
    const cycle: LiveEdge[] = [closing];
    for (let at = closing.fromIdx; at !== entry; ) {
      const e = prev.get(at)!;
      cycle.unshift(e);
      at = e.fromIdx;
    }
    best = { at: entry, found: { entry: g.order[entry], cycle } };
  }
  return best === null ? null : best.found;
}

/**
 * The lasso of a violated liveness property, or `null` where none exists.
 *
 * A lasso is only the VIOLATION for the scopes whose answer is an infinite owed run — `globally`,
 * `after` and `after … until`. A `before` or `between` scope is violated by a FINITE prefix (an R met
 * while owed) and says nothing about a run that never closes, so `lassoOf` is `null` there. That is
 * exactly why `livenessRow` reads the graph through {@link owedRunOf} as well: a `before`/`between`
 * run that owes forever is invisible to this function but visible to the pass sentence it would refute.
 *
 * RETAINED SPLIT, not called: `livenessRow` derives this value inline from its single {@link owedRunOf}
 * pass, so nothing calls this wrapper — it stays the alternate fence the P12 checkpoint mutates in.
 */
function lassoOf(p: ResolvedProperty, g: LiveGraph): LassoFound | null {
  const scope = p.scope.name;
  return scope === 'before' || scope === 'between' ? null : owedRunOf(g);
}

/* ─────────────────────────── rows and rendering ─────────────────────────── */

/** The witness run, opening configuration first. */
function traceOf(model: Model, leaf: ProductNode): TraceStep[] {
  const chain: ProductNode[] = [];
  for (let n: ProductNode | null = leaf; n !== null; n = n.parent) chain.unshift(n);
  return chain.map((n, index) => {
    const active = leafOf(n.config);
    return {
      index,
      event: n.input === null ? '-' : n.input.kind === 'trigger' ? n.input.trigger : '',
      transition: n.transition ? transitionRef(model, n.transition) : null,
      leaf: active === null ? null : stateRef(model, active),
      stack: n.config.stack.map((s) => stateRef(model, s)),
      holds: n.holds,
      ...(n.macro === undefined ? {} : { fires: n.macro.ids, declaration: n.macro.declaration }),
      ...(n.config.par === undefined ? {} : { leaves: activeLeavesOf(n.config) }),
    };
  });
}

/** That the walk has a state in no configuration of a run that goes through it ({@link ExploreResult.passed}). */
const passedSentence = (model: Model, state: ElementId): string =>
  `a region may come to \`${model.qualifiedName(state) || state}\` and leave it again while another region is between two of its actions (SysML v2 §7.18.1), so the steps of the walk do not show every sequence of states`;

/**
 * Why a cycle cannot be run for ever, where it takes time and never leaves a state with a dwell of its own: that state's
 * count is not started again by a pass, so it is met on some pass, however long. `undefined` where there is none.
 */
function outlastedDwell(model: Model, entry: TraceStep, cycle: readonly TraceStep[]): string | undefined {
  const timed = (id: ElementId): boolean => {
    const t = model.get(id);
    return t !== undefined && afterDuration(t) !== undefined;
  };
  if (!cycle.some((s) => (s.fires ?? (s.transition === null ? [] : [s.transition.id])).some(timed))) return undefined;
  const active = (s: TraceStep): Set<ElementId> => {
    const out = new Set<ElementId>(s.stack.map((x) => x.id));
    for (const leaf of s.leaves ?? []) {
      for (let e = model.get(leaf); e !== undefined; e = e.ownerId == null ? undefined : model.get(e.ownerId)) out.add(e.id);
    }
    return out;
  };
  const sets = [entry, ...cycle].map(active);
  const left = new Set(cycle.flatMap((s) => s.fires ?? (s.transition === null ? [] : [s.transition.id])).flatMap((id) => model.get(id)?.source ?? []));
  for (const id of sets[0]) {
    if (left.has(id) || !sets.every((s) => s.has(id))) continue; // left, and its count started again, in the cycle
    const dwell = model.all().find((t) => t.eClass === 'TransitionUsage' && t.source?.includes(id) === true && afterDuration(t) !== undefined);
    if (dwell !== undefined) {
      return `the cycle takes time and never leaves \`${model.qualifiedName(id)}\`, whose own dwell ${transitionLabel(transitionRef(model, dwell))} comes due on some pass`;
    }
  }
  return undefined;
}

/** Does a witness replay through the interpreter — and, where it does not, where not and why. */
export interface WitnessReplay {
  readonly replays: boolean;
  /** The witness step (its `index`) the interpreter parted from it at; `null` when it replays. */
  readonly step: number | null;
  /** One clause a reader can check against the trace; `''` when it replays. */
  readonly reason: string;
}

/**
 * Replay a witness through `runStateMachine` — the interpreter itself, not a
 * copy of its rules — and say whether it takes the same run.
 *
 * THE INVARIANT EVERY PUBLISHED WITNESS IS HELD TO. The search and the
 * interpreter share the step relation, but not the driving discipline — when a
 * chase runs, when it stops at its budget, when an event is taken, which event
 * an event no transition accepts is dropped at — and a witness the interpreter
 * would not take is a `fail` that refutes nothing, or a `covered` that
 * witnesses nothing. The chase budget is the gap that shipped: a 70-step chain
 * printed `covered` for a state the interpreter's chase stops five steps short
 * of. So before a row stands on its witness, the interpreter is driven with the
 * witness's events, and must fire the witness's transitions in the witness's
 * order, entering the state each step enters.
 *
 * THE TIE-BREAK IS THE ONE CHOICE THE REPLAY MAKES THE WITNESS'S WAY. Where two
 * transitions are enabled at the innermost level, the search explores both and
 * the simulator takes the first declared one; the profile names that as the
 * one choice the notation leaves open, and every row over a machine with one
 * says so. `RunStateOptions.follow` makes the interpreter take the witness's
 * branch there — and only there: run-to-completion, the chase budget, priority
 * and the events are its own. Replayed with the run's own `maxCompletion`.
 */
export function replayWitness(
  model: Model,
  machineId: ElementId,
  witness: readonly TraceStep[],
  maxCompletion: number,
): WitnessReplay {
  if (witness.length === 0) return { replays: true, step: null, reason: '' };
  // A machine that IS a parallel state opens at its composite with every region entered (`rootConfig` then `enterRegions`),
  // so its witness carries one leaf per region and is replayed region by region, as a nested parallel state's is.
  if (hasNestedParallel(model, machineId) || isParallelRoot(model, machineId)) return replayParallelWitness(model, machineId, witness, maxCompletion);
  const steps = witness.slice(1);
  // Where the interpreter opens: its first entries, before any chase.
  const opened = runStateMachine(model, machineId, [], { maxCompletion: 0 }).visited;
  const openingLeaf = witness[0].leaf?.id ?? null;
  if ((opened[opened.length - 1] ?? null) !== openingLeaf) {
    return {
      replays: false,
      step: 0,
      reason: `the witness opens in \`${witness[0].leaf?.qualifiedName ?? 'no state'}\` and the interpreter in \`${
        opened.length > 0 ? model.qualifiedName(opened[opened.length - 1]) || opened[opened.length - 1] : 'no state'
      }\``,
    };
  }
  // A step across a dwell is replayed on the interpreter's abstract discrete clock: its n ticks are inserted just
  // before it, one at a time, and no event of that name is sent — the run must then fire exactly the transitions the
  // witness fires, so a competing transition that a tick enables first (or a completion that fires before the
  // dwell) makes the witness not replay and the row stays inconclusive.
  const driver: StateStep[] = [];
  for (const s of steps) {
    const rec = s.transition === null ? undefined : model.get(s.transition.id);
    const ticks = rec === undefined ? undefined : dwellTicks(rec, model);
    if (ticks !== undefined) {
      for (let k = 0; k < ticks; k++) driver.push({ advance: 1 });
    } else if (s.event !== '') driver.push(s.event);
  }
  const run = runStateMachine(model, machineId, driver, {
    maxCompletion,
    follow: steps.map((s) => s.transition?.id ?? ''),
  });
  const rests = restingLeaves(model, machineId, run.visited, run.fired);
  const qn = (id: ElementId | null | undefined): string =>
    id == null ? 'no state' : model.qualifiedName(id) || id;
  for (let i = 0; i < steps.length; i++) {
    const want = steps[i];
    const got = run.fired[i];
    const same =
      got !== undefined && got.transitionId === want.transition?.id && got.trigger === want.event;
    if (same) {
      // THE LEAF, NOT A MEMBER OF THE STACK. The same transition fired is the
      // same target entered; what can still part is how far in the run goes
      // from there. This test used to accept the target anywhere on the
      // witness's stack, so a witness that cascaded from `Inner` into
      // `Inner::x` replayed against a run that stayed at `Inner` — and every
      // atom the row read at that step was read of a state no run entered.
      if (rests[i] !== (want.leaf?.id ?? null)) {
        return {
          replays: false,
          step: want.index,
          reason: `at step ${want.index} the witness fires \`${qn(got.transitionId)}\` and enters \`${qn(want.leaf?.id)}\`, and the interpreter fires it and enters \`${qn(rests[i])}\``,
        };
      }
      // THE STACK TOO, WHERE THE INTERPRETER KEEPS ONE (`StateFire.stack`, the
      // hierarchical path): the leaf is the stack's last member, and a run can
      // stand in the same leaf under other states than the witness's, which
      // every atom the row reads about those states would then misstate.
      if (got.stack !== undefined && !sameIds(got.stack, want.stack.map((s) => s.id))) {
        const path = (ids: readonly ElementId[]): string => (ids.length === 0 ? 'no state' : ids.map((id) => `\`${qn(id)}\``).join(' > '));
        return {
          replays: false,
          step: want.index,
          reason: `at step ${want.index} the witness stands in ${path(want.stack.map((s) => s.id))} and the interpreter in ${path(got.stack)}`,
        };
      }
      continue;
    }
    // THE ENDPOINT LABEL WITHOUT ITS TRIGGER, on both sides: `transitionLabel`
    // carries its own backticks around the trigger, so wrapping it nests them,
    // and a qualified name prints the same `…::«TransitionUsage»` for every
    // anonymous transition, so the two sides would read as one. The event
    // follows the label below.
    const bare = (t: TransitionRef): string => `\`${transitionLabel({ ...t, label: '' })}\``;
    const taken = want.transition === null ? 'nothing' : bare(want.transition);
    const gotTr = got === undefined ? undefined : model.get(got.transitionId);
    const instead =
      got === undefined
        ? 'fires nothing more'
        : `fires ${gotTr ? bare(transitionRef(model, gotTr)) : `\`${got.transitionId}\``}${got.trigger === '' ? ' as a completion' : ` on \`${got.trigger}\``}`;
    return {
      replays: false,
      step: want.index,
      reason: `at step ${want.index} the witness fires ${taken}${want.event === '' ? ' as a completion' : ` on \`${want.event}\``} and the interpreter ${instead}`,
    };
  }
  return { replays: true, step: null, reason: '' };
}

/**
 * {@link replayWitness} for a machine with a parallel state. A witness step is an event (or a completion); on
 * concurrent regions it fires one transition per region, which the interpreter lists one by one. The witness's fires,
 * flattened step by step in the order the macro applied them, must be the interpreter's fires in sequence; and where
 * the macro applied the regions in a non-declaration order (coupled regions are explored in every order) the
 * interpreter cannot reproduce it and the witness is withheld. At the end of every event (before a completion step)
 * the interpreter's active leaves must be the witness's.
 */
function replayParallelWitness(
  model: Model,
  machineId: ElementId,
  witness: readonly TraceStep[],
  maxCompletion: number,
): WitnessReplay {
  const qn = (id: ElementId | null | undefined): string => (id == null ? 'no state' : model.qualifiedName(id) || id);
  const steps = witness.slice(1);
  const wanted = steps.map((s) => (s.fires !== undefined ? [...s.fires] : s.transition === null ? [] : [s.transition.id]));
  for (const s of witness) {
    if (s.declaration === false) {
      return {
        replays: false,
        step: s.index,
        reason: `at step ${s.index} the witness applies the concurrent regions in an order other than declaration order (coupled regions are explored in every order), and the interpreter applies them in declaration order only`,
      };
    }
  }
  const leavesOf = (r: { activeStates: ElementId[] }): string => r.activeStates.slice().sort().join('|');
  const opened = runStateMachine(model, machineId, [], { maxCompletion: 0 });
  if (leavesOf(opened) !== (witness[0].leaves ?? (witness[0].leaf ? [witness[0].leaf.id] : [])).slice().sort().join('|')) {
    return { replays: false, step: 0, reason: `the witness opens in ${(witness[0].leaves ?? []).map(qn).join(', ') || qn(witness[0].leaf?.id)} and the interpreter in ${opened.activeStates.map(qn).join(', ') || 'no state'}` };
  }
  const follow = wanted.flat();
  // A step across a dwell is replayed on the abstract discrete clock, as on a plain machine: its ticks stand for it
  // (the interpreter's tick advances every region at once and fires the dwells then enabled as an event does), and
  // the fires and the leaves after it are checked as for an event, so a run a tick sends elsewhere does not replay.
  const driver: StateStep[] = [];
  const upTo: number[] = []; // the driver length once step i is done
  for (const s of steps) {
    if (s.event !== '') {
      const ticks = Math.max(0, ...(s.fires ?? (s.transition === null ? [] : [s.transition.id])).map((id) => {
        const rec = model.get(id);
        return rec === undefined ? 0 : dwellTicks(rec, model) ?? 0;
      }));
      if (ticks > 0) for (let k = 0; k < ticks; k++) driver.push({ advance: 1 });
      else driver.push(s.event);
    }
    upTo.push(driver.length);
  }
  const run = runStateMachine(model, machineId, driver, { maxCompletion, follow });
  let at = 0;
  for (let i = 0; i < steps.length; i++) {
    for (const id of wanted[i]) {
      const got = run.fired[at];
      if (got === undefined || got.transitionId !== id || got.trigger !== steps[i].event) {
        const instead = got === undefined ? 'fires nothing more' : `fires \`${qn(got.transitionId)}\`${got.trigger === '' ? ' as a completion' : ` on \`${got.trigger}\``}`;
        return {
          replays: false,
          step: steps[i].index,
          reason: `at step ${steps[i].index} the witness fires \`${qn(id)}\`${steps[i].event === '' ? ' as a completion' : ` on \`${steps[i].event}\``} and the interpreter ${instead}`,
        };
      }
      at++;
    }
  }
  if (run.fired.length !== at) {
    return { replays: false, step: steps.length > 0 ? steps[steps.length - 1].index : 0, reason: `the interpreter fires ${run.fired.length - at} more transition(s) than the witness` };
  }
  // The states, where an event ends: the interpreter run on the events so far.
  for (let i = 0; i < steps.length; i++) {
    if (i + 1 < steps.length && steps[i + 1].event === '') continue;
    const prefix = runStateMachine(model, machineId, driver.slice(0, upTo[i]), { maxCompletion, follow });
    const want = (steps[i].leaves ?? (steps[i].leaf ? [steps[i].leaf!.id] : [])).slice().sort().join('|');
    if (leavesOf(prefix) !== want) {
      return {
        replays: false,
        step: steps[i].index,
        reason: `at step ${steps[i].index} the witness stands in ${(steps[i].leaves ?? []).map(qn).join(', ') || qn(steps[i].leaf?.id)} and the interpreter in ${prefix.activeStates.map(qn).join(', ') || 'no state'}`,
      };
    }
  }
  return { replays: true, step: null, reason: '' };
}

const sameIds = (a: readonly ElementId[], b: readonly ElementId[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The state a run stands on after each of its fires, read off the
 * interpreter's own `visited` list — `null` where that list cannot be lined up
 * with the fires, which the caller reads as a departure.
 *
 * Every fire appends the states it enters. On the hierarchical path, through
 * `stepConfig`, that is first the states that hold its target and were not
 * active, outermost first, each the owner of the next and the last the
 * target's own owner (a step exits to the least common ancestor of its two
 * ends and enters the rest of the way down, `docs/06` §8.10); then its target;
 * then each initial substate it cascades into, every one a direct substate of
 * the one before. The opening appends its own cascade the same way. A cascade
 * ends on a state with no substate, so the next fire's entries can never
 * continue it. On the flat path a fire appends its target alone, which is the
 * point: a run there does not cascade, and a witness that did is not that run.
 */
function restingLeaves(
  model: Model,
  machineId: ElementId,
  visited: readonly ElementId[],
  fired: readonly { readonly to: ElementId }[],
): (ElementId | null)[] {
  // The states a container holds IN THIS MACHINE, as its region reads them.
  const region = machineRegion(model, machineId);
  const cascadeEnd = (i: number): number => {
    let j = i;
    while (j + 1 < visited.length && region.directStates(visited[j]).some((s) => s.id === visited[j + 1])) j++;
    return j;
  };
  /**
   * Where a fire into `to` appended `to`, its entries starting at `i`: `i`
   * itself, or past the states it entered on the way down — exactly the run of
   * `to`'s owners, outermost first, that ends at its own owner. Anything else
   * is a departure (`-1`).
   */
  const targetAt = (i: number, to: ElementId): number => {
    if (i >= visited.length) return -1;
    if (visited[i] === to) return i;
    const owners: ElementId[] = []; // innermost first
    for (let p = model.get(to)?.ownerId ?? null; p != null; p = model.get(p)?.ownerId ?? null) owners.push(p);
    let k = owners.indexOf(visited[i]);
    if (k < 0) return -1;
    let j = i;
    for (; k >= 0; k--, j++) if (visited[j] !== owners[k]) return -1;
    return visited[j] === to ? j : -1;
  };
  const out: (ElementId | null)[] = [];
  let at = visited.length === 0 ? 0 : cascadeEnd(0) + 1;
  for (const f of fired) {
    at = targetAt(at, f.to);
    if (at < 0) {
      out.push(null);
      at = visited.length;
      continue;
    }
    const end = cascadeEnd(at);
    out.push(visited[end]);
    at = end + 1;
  }
  return out;
}

/** The row a refused property produces: inconclusive, with the reason. */
function refusedRow(
  machine: StateRef & { eClass: string },
  text: PropertyText,
  refusal: AtomRefusal,
  bounds: ExploreBounds,
): PropertyVerdict {
  return {
    machine,
    property: text,
    pattern: null,
    patternClass: null,
    scope: null,
    sentence: `${text.pattern || '(no pattern)'} — not read`,
    claim: 'inconclusive',
    code: refusal.code,
    detail: refusal.detail,
    activated: false,
    bounds,
    configs: 0,
    machineConfigs: 0,
    exhaustive: false,
    boundHit: 'none',
    qualification: 'nothing was checked: the property could not be read',
    unsupported: [],
    witness: [],
    modality: null,
  };
}

/* ──────────────────────────── the one property ──────────────────────────── */

/**
 * Decide one property against one machine (plan §3.8).
 *
 * The order of the refusals is the order of what is knowable. A property that
 * cannot be READ is refused before a walk is paid for; a LIVENESS property is
 * refused before one too, because no length of walk would change the answer; a
 * machine with an unsupported construct is refused because it was never walked
 * at all. Only then is a bad-prefix search run, and only a search that found no
 * prefix over a graph seen WHOLE may return a pass.
 */
export function checkProperty(
  model: Model,
  machineId: ElementId,
  text: PropertyText,
  opts: ExploreOptions = {},
): PropertyVerdict {
  if (hasOtherNames(model)) return inItsNames(model, checkProperty, machineId, text, opts);
  model = pathValuesNested(model);
  let verdict = checkPropertyRow(model, machineId, text, opts);
  // A recovery is told of machines with waits alone: one may be over before the steps that need nothing are done (`./dispatch`, 9). It
  // stands where it is so both ways.
  if (verdict.patternClass === 'branching' && (verdict.claim === 'pass' || verdict.claim === 'fail') && exploreMachine(model, machineId, opts).between &&
    checkPropertyRow(model, machineId, text, { ...opts, eventsBetween: true }).claim !== verdict.claim) {
    verdict = {
      ...verdict,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: \`${verdict.sentence}\` is so or not ${EVENT_BETWEEN}. No flag decides it.`,
      exhaustive: false,
      qualification: 'nothing was decided: a wait may be over between two steps that need no event',
    };
  }
  // A DECIDED verdict that reads an attribute the walk seeded from a `default`
  // says so, by name: it holds for that start value, which a specialisation may
  // redefine. The note moves no verdict, and `=` never earns one.
  const decided = verdict.claim === 'pass' || verdict.claim === 'fail' || verdict.claim === 'covered' || verdict.claim === 'not-covered';
  if (!decided) return verdict;
  const defaults = defaultsReadBy(model, machineId, [text.p, text.q, text.r, text.s]);
  if (defaults.length === 0) return verdict;
  const lead = { pass: 'Holds for', fail: 'Refuted for', covered: 'Covered for', 'not-covered': 'Not covered for' }[
    verdict.claim as 'pass' | 'fail' | 'covered' | 'not-covered'
  ];
  return { ...verdict, defaults, detail: `${verdict.detail} ${lead} ${defaults.join(', ')}.` };
}

const leafNameOf = (model: Model, config: MachineConfig): string => {
  const names = activeLeavesOf(config).map((id) => model.qualifiedName(id) || id);
  return names.join('` and `');
};

/** The most steps without an event one after the other in a run. */
function longestChaseOf(run: readonly TraceStep[]): number {
  let most = 0;
  let now = 0;
  for (const step of run.slice(1)) most = Math.max(most, (now = step.event === '' ? now + 1 : 0));
  return most;
}

/**
 * {@link search} over the runs that also take an event between two steps that need none. What it finds is never told as so, only that it
 * may be, so a guard that cannot be told is followed both ways.
 */
const searchBetween = (model: Model, machineId: ElementId, property: ResolvedProperty, bounds: ExploreBounds, live?: LiveGraph): SearchResult =>
  withinOrders(() => followingBothWays(() => search(model, machineId, property, bounds, false, false, live, true)), MAX_WALK_ORDER_STATES_BETWEEN);

/** Is the one state or transition an absence or a cover asks about come to by no run at all, in whatever order (`perhapsReached`, `./explore`)? */
const neverComesToIt = (walk: ExploreResult, { pattern, atoms: { p } }: ResolvedProperty): boolean =>
  (pattern.name === 'absence' || pattern.name === 'cover') && p?.elementId !== undefined &&
  ((p.kind === 'state' && !walk.reachable.has(p.elementId)) || (p.kind === 'fires' && !walk.fired.has(p.elementId)));

function checkPropertyRow(
  model: Model,
  machineId: ElementId,
  text: PropertyText,
  opts: ExploreOptions = {},
): PropertyVerdict {
  const machineEl = model.get(machineId);
  const machine: StateRef & { eClass: string } = {
    ...stateRef(model, machineId),
    eClass: machineEl?.eClass ?? '',
  };
  let bounds: ExploreBounds = {
    maxConfigs: Math.max(1, opts.maxConfigs ?? DEFAULT_MAX_CONFIGS),
    maxDepth: Math.max(0, opts.maxDepth ?? DEFAULT_MAX_DEPTH),
    maxCompletion: Math.max(0, opts.maxCompletion ?? MAX_COMPLETION),
    alphabet: machineAlphabet(model, machineId),
  };

  // A LONE DEFINITION IS NO MACHINE, so every property about it is refused
  // before it is read — a carrier it holds, and a `--pattern` given against it
  // alike. Walked, it would be a relation of successions or of nothing, and a
  // verdict over that would be about a machine nobody wrote. The nested
  // sentence below would be false of it: no machine holds it.
  //
  // AND THE ROW NAMES THE MACHINES WRITTEN INSIDE IT. Named, such a definition
  // reports these rows and nothing else, so a verdict a machine inside it
  // reaches — a FAIL — is not on this run; without their names the reader had
  // no pointer to the reference that decides it (the S2 review's `top3` probe).
  if (machineEl !== undefined && isLoneDefinition(model, machineEl)) {
    const inside = machinesInsideSentence(model, machineId);
    const insideClause = inside === '' ? '' : ` ${inside}`;
    const remedy =
      text.source === 'flag'
        ? 'Name the machine the property is about, or give the definition the transitions that make it a machine checked by itself.'
        : 'Put the carrier on the machine or the state it is about, or give the definition the transitions that make it a machine checked by itself.';
    return {
      ...refusedRow(
        machine,
        text,
        {
          code: BEHAVIOUR_UNSUPPORTED_CODE,
          detail:
            `inconclusive: \`${machine.qualifiedName}\` is a \`state def\` that owns no transition and is ` +
            'written inside no machine — it is no machine of its own and sits in none — so no walk checks ' +
            `this property and nothing about it is claimed.${insideClause} ${remedy}`,
          candidates: [],
        },
        bounds,
      ),
      sentence: `${text.pattern || '(no pattern)'} — not checked`,
      qualification: 'nothing was checked: the definition named is no machine this engine walks, and sits in none',
    };
  }

  // A CARRIER NO WALK STANDS ON, refused before it is read: its atoms would be
  // read against this machine, which is not the one it was written in, and a
  // verdict about either would be about a machine nobody named (`propertiesOf`).
  if (text.stranded !== undefined) {
    return {
      ...refusedRow(
        machine,
        text,
        {
          code: BEHAVIOUR_UNSUPPORTED_CODE,
          detail:
            `inconclusive: this property is carried by \`${text.stranded}\`, a \`state def\` written ` +
            'inside this machine that owns no transition — it is no machine of its own, and this ' +
            'machine’s walk stops at it and never stands on its states — so no walk checks it and ' +
            'nothing about it is claimed. Put the carrier on the machine or the state it is about, ' +
            'give the definition the transitions that make it a machine checked by itself, or write ' +
            `it as a composite state (\`state ${text.stranded.split('::').pop()} { … }\`) to make its ` +
            'states part of this machine.',
          candidates: [],
        },
        bounds,
      ),
      sentence: `${text.pattern || '(no pattern)'} — not checked`,
      qualification: 'nothing was checked: no machine this engine walks stands on the definition that carries it',
    };
  }

  const resolved = resolveProperty(model, machineId, text);
  if (!resolved.ok) return refusedRow(machine, text, resolved.refusal, bounds);
  const property = resolved.property;
  const sentence = readingFor(property.pattern, property.scope, property.atoms, property.count);

  // The one authority on whether the graph was seen whole. It also owns the
  // unsupported-construct refusal, which is why it is asked first: a machine
  // this engine does not explore has no answer, not a partial one.
  const walk = exploreMachine(model, machineId, opts);
  // The walk's own: it follows a chase that comes to rest to its end, however long (`exploreMachine`).
  bounds = walk.bounds;
  const row = {
    machine,
    property: text,
    pattern: property.pattern.name,
    patternClass: property.pattern.kind,
    scope: property.scope.name,
    sentence,
    bounds,
  };
  // LIVENESS, decided only over a graph the walk saw whole (docs/04 non-goal 4,
  // lifted for exactly that case). A bad-prefix search returns no bad prefix for
  // `existence` or `response` on ANY graph, so it never runs for them: the arm
  // is a lasso search over the interpreter's product relation, fenced at the
  // chase budget's cut states, at the scopes the lasso does not read and at a
  // vacuity the cut would make false; it sits before the unsupported refusal
  // below because its own refusal for an unwalked machine is the liveness one.
  if (property.pattern.kind === 'liveness') return livenessRow(model, machineId, walk, property, row, bounds);
  if (walk.unsupported.length > 0) {
    return {
      ...row,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail:
        `the machine was not walked: ${walk.unsupported.map((u) => u.detail).join(' ')} ` +
        'Nothing about this property is claimed — an unexplored graph holds no bad prefix and no ' +
        'absence of one.',
      activated: false,
      configs: 0,
      machineConfigs: 0,
      exhaustive: false,
      boundHit: walk.boundHit,
      qualification: `not explored — ${constructsOf(walk.unsupported)}`,
      unsupported: walk.unsupported,
      witness: [],
      modality: null,
    };
  }
  // The FIFTH condition, and it is `reachOne`'s: a guard the walk consulted and
  // could not evaluate is not a guard that is false. A property no bad prefix
  // violated over a graph some of whose edges were never decided is
  // inconclusive, not a pass — the withheld edge is exactly the one that might
  // have led to the violation. Read from the SAME `exploreMachine` result the
  // other four are read from, so the two commands cannot drift on it: `reach`
  // withholding its absence lists while this one wrote `pass` and `exhaustive`
  // over the same machine was the tool contradicting itself on one file.
  const guardsDecided = walk.undeterminedGuards.length === 0;
  // THE THIRD DISPATCH ARM, AND ITS POSITION IS THE SPECIFICATION (plan §3.2b).
  // `recovery` is branching-time — `AG EF p` — and the search below is a
  // bad-prefix search, which finds no bad prefix for it on ANY graph and would
  // return `pass` for free. So the arm sits here and nowhere else: AFTER the
  // unsupported refusal above, which is the only enforcement point on this
  // function for the `unsupported` conjunct of `seenWhole`, and BEFORE the
  // search, which must never run for it. The walk exists here; two lines
  // higher it would not.
  if (property.pattern.kind === 'branching') return recoveryRow(model, walk, property, row, bounds);
  // NOTHING FOLLOWS A CHASE THE BUDGET STOPS on a machine that names no
  // trigger and steps on no dwell: no event moves a stopped run on, and no
  // clock advance enables a transition. A dwell is excluded even where it
  // names no trigger (an `attrs.after` set through the API on a trigger-less
  // transition): the interpreter fires it on a clock advance after the chase
  // stopped, and the chase goes on from there. Read from the walk's own census.
  const budgetEndsRun = bounds.alphabet.length === 0 && walk.timedTransitions.size === 0;
  let found = withinOrders(() => search(model, machineId, property, bounds, walk.chaseKeyed, budgetEndsRun));
  // WHERE THE BUDGET STOPS A CHASE THE MACHINE GOES ON WITH, that search has seen the interpreter's runs alone. What it did not find
  // is looked for on the runs that go on, each chase to its end, before an absence is told: a state the hundredth step of a loop
  // comes to is reached though another chase of the machine goes round for ever.
  //
  // AND WHAT IT FOUND ONLY BY AN EVENT BETWEEN TWO STEPS THAT NEED NONE is neither claimed nor denied (`EVENT_BETWEEN`), be that where
  // the budget stopped a chase or anywhere before one is done: where nothing broke the property without, it is looked for with one.
  let doubt: ProductNode | null = null;
  if ((walk.chaseCut || walk.between) && found.refusal === null && (found.violation === null || found.violation.inAChase === true)) {
    const near = found;
    const far = walk.chaseCut ? withinOrders(() => search(model, machineId, property, { ...bounds, maxCompletion: Infinity }, false, false)) : near;
    if (far.violation !== null) {
      bounds = { ...bounds, maxCompletion: Math.max(bounds.maxCompletion, longestChaseOf(traceOf(model, far.violation))) };
      found = far;
    } else {
      found = {
        ...far,
        activated: near.activated || far.activated,
        pSeen: near.pSeen || far.pSeen,
        configs: Math.max(near.configs, far.configs),
        boundHit: near.boundHit !== 'none' && near.boundHit !== 'completion' ? near.boundHit : far.boundHit,
      };
      doubt = near.violation;
      if (doubt === null && far.refusal === null && walk.between) {
        const any = searchBetween(model, machineId, property, { ...bounds, maxCompletion: Infinity });
        doubt = any.violation;
        found = {
          ...found,
          activated: found.activated || any.activated,
          pSeen: found.pSeen || any.pSeen,
          boundHit: found.boundHit !== 'none' ? found.boundHit : any.boundHit,
          refusal: any.refusal,
        };
      }
    }
  }
  // ONE DEFINITION, in `./publishable`, and this is the reader that adds the
  // product-search conjunct: `found.boundHit === 'none'` becomes
  // `Publishability.searchComplete`, which is a field only a claim that ran a
  // search HAS — a walk-only claim gets no value there rather than `false`,
  // which would print "bound exhausted" about a bound nobody hit. The
  // `unsupported` conjunct the predicate also carries is vacuous by the time
  // control reaches here: the early return above already refused the machine.
  const exhaustive = publishabilityOf(walk, found).decreasingOk;
  // A chase that goes on for ever is what the walk itself stopped at.
  const boundHit = found.boundHit !== 'none' && !(found.boundHit === 'completion' && walk.boundHit !== 'none') ? found.boundHit : walk.boundHit;
  const qualification = exhaustive
    ? `exhaustive under ${boundsSentence(bounds)}`
    : !guardsDecided
      ? // Neither `exhaustive` nor `partial`: the walk FINISHED, so "partial"
        // would be false too, and either word answers a question this row
        // declined. Same sentence `reachOne` prints, for the same reason.
        `undetermined under ${boundsSentence(bounds)} — ${walk.undeterminedGuards.length} guard(s) the walk could not evaluate${
          boundHit === 'none' ? '' : `, and ${boundSentence(boundHit, walk.ordersUnread)}`
        }`
      : `partial under ${boundsSentence(bounds)} — ${
          boundHit === 'none'
            ? 'a trigger the machine names was never offered'
            : boundSentence(boundHit, walk.ordersUnread)
        }`;
  const isCover = property.pattern.name === 'cover';
  const base = {
    ...row,
    bounds,
    configs: found.configs,
    machineConfigs: walk.configs,
    exhaustive,
    boundHit,
    qualification,
    unsupported: [] as readonly UnsupportedConstruct[],
    activated: found.activated,
    // The modality is a fact about a REFUTATION and about nothing else; the
    // `fail` return below overrides this, and every other claim keeps it.
    modality: null as Modality | null,
    // The census rides on EVERY cover row that reached the walk, the
    // guard-undetermined one included: correction 23's number is most useful
    // exactly where the row is withheld.
    ...(isCover ? { cover: coverCensus(model, machineId, walk, property) } : {}),
  };

  // An atom that could not be evaluated where the walk offered it. Never read
  // as `false`: `absence of `mode == 3`` would then PASS on a machine whose
  // store has no `mode` at all.
  if (found.refusal !== null) {
    return {
      ...base,
      claim: 'inconclusive',
      code: found.refusal.code,
      detail: found.refusal.detail,
      // NOT `base`'s figures. The walk stopped at the observation the atom
      // could not be read on, so it decided nothing — and a row that decided
      // nothing must not publish `exhaustive`, for `refusedRow`'s reason.
      exhaustive: false,
      qualification: 'nothing was decided: an atom could not be evaluated where the walk offered it',
      witness: [],
    };
  }

  if (doubt !== null) {
    return {
      ...base,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail:
        `inconclusive: ${isCover ? 'the only runs that show it' : 'the only runs that break it'} come to \`${leafNameOf(model, doubt.config)}\` ` +
        `${EVENT_BETWEEN}. No flag decides it: give the transition that needs no event a trigger, so that the machine rests there.`,
      exhaustive: false,
      qualification: 'nothing was decided: an event may be taken between two steps that need none',
      witness: [],
    };
  }

  // NOTHING IS CLAIMED OF EVERY RUN where those that take an event between two such steps were not followed to their end.
  if (found.violation === null && walk.betweenOpen === true && !neverComesToIt(walk, property)) {
    return {
      ...base,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: ${isCover ? 'no run shows it' : 'no run breaks it'} that takes the steps that need no event first, and ${BETWEEN_OPEN.replace(/^.*?; /, '')}. No flag decides it.`,
      exhaustive: false,
      qualification: 'nothing was decided: the runs that take an event between two steps that need none were not followed to their end',
      witness: [],
    };
  }

  // A VIOLATION STANDS ON A PARTIAL WALK. The witness is a run this semantics
  // admits, so a bound that stopped the search elsewhere takes nothing away
  // from it. The asymmetry is deliberate: a bound can hide a violation and can
  // never invent one.
  if (found.violation !== null) {
    const witness = traceOf(model, found.violation);
    // THE REPLAY INVARIANT: a row stands on its witness only where the
    // interpreter takes that run. Where it does not, the search and the
    // interpreter have parted on the driving discipline, and the row says so
    // under its own code instead of refuting — or witnessing — on a run the
    // model's own interpreter never makes.
    const replay = replayWitness(model, machineId, witness, bounds.maxCompletion);
    if (!replay.replays) {
      return {
        ...base,
        claim: 'inconclusive',
        code: WITNESS_NOT_REPLAYED_CODE,
        detail:
          `inconclusive: the ${isCover ? 'witness' : 'bad prefix'} this search found (${witness.length - 1} step(s)) ` +
          `does not replay through the interpreter — ${replay.reason}. Nothing is claimed about this property: ` +
          `a run the interpreter does not take ${isCover ? 'witnesses' : 'refutes'} nothing.`,
        exhaustive: false,
        qualification: 'nothing was decided: the run the search found is not one the interpreter takes',
        witness: [],
      };
    }
    // The search RETURNED at the first violation, so `configs` counts the
    // product states seen up to the witness and is not the size of the
    // product space. `exhaustive` is still true of the machine graph — that
    // is `exploreMachine`'s figure — and printing the two side by side under
    // one word invited the count to be read as the second.
    const witnessQualification = `${qualification} — the count beside it is the product states seen up to the witness, not the size of the product space`;
    // THE FIRST FORK: `cover`'s breach is a WITNESS, not a refutation. Routing
    // it through the `fail` return below would print `verification/refuted`
    // and exit 1 about a design that does what its author asked — the polarity
    // defect this pattern exists to fix. The claim is `covered`, the code is
    // none, and the warrant is `coverWarrant`'s: register row W1.
    if (isCover) {
      return {
        ...base,
        qualification: witnessQualification,
        claim: 'covered',
        code: null,
        detail: coverWarrant(model, walk, bounds, found.violation, witness.length - 1, sentence),
        witness,
      };
    }
    return {
      ...base,
      qualification: witnessQualification,
      claim: 'fail',
      code: 'verification/refuted',
      detail:
        `fail — witness trace of ${witness.length - 1} step(s): ${sentence}. The run below is one ` +
        'this semantics admits; the simulator’s declaration-order tie-break may never take it.',
      witness,
      // Some run, or every run? Composed here and nowhere else, from the walk
      // the function opened with and never from `found` — the prefix walked
      // before the first witness is an accident of where the search stopped.
      modality: modalityOf(model, property, walk, bounds),
    };
  }

  // A PASS NEEDS THE WHOLE GRAPH, AND SO DOES A VACUITY. Everything above this
  // line stands on a partial walk — a violation is a run this semantics admits
  // whatever else went unexplored. Nothing below it does, and vacuity is on
  // this side of the line for the reason a pass is: "no explored run opens the
  // scope" is a claim of ABSENCE, and a walk that stopped at a bound has not
  // established one. Reporting it as `vacuous` printed "its antecedent is never
  // met" about an antecedent the walk simply had not reached yet, and
  // `--strict-vacuity` filed that as an error against a model that was fine.
  // ...AND A GUARD THE WALK COULD NOT EVALUATE TAKES BOTH AWAY, for the reason a
  // bound does and one a bound does not: the graph this search ran over is
  // missing an edge nothing decided, so "no bad prefix" and "no run opened the
  // scope" are both absences it did not establish. Ahead of the bound branch
  // because the two are fixed differently — this one in the model, that one with
  // `--max-configs` — and a reader given the wrong sentence raises the wrong
  // thing. `--allow-inconclusive` is scoped to `verification/timeout` and
  // `verification/unsupported-construct`, so this row keeps exit 2.
  const about = besideOf(model, machineId, property);
  const asked = about?.asked ?? about?.askedDoing;
  if (asked !== undefined) {
    return {
      ...base,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: ${isCover ? 'no witness was found, and the not-covered claim is not made' : 'no bad prefix was found, and that is no pass'}: ${askedBeside(asked)}.`,
      exhaustive: false,
      qualification: 'nothing was decided: the property reads a value the walk does not know',
      witness: [],
    };
  }
  if (!guardsDecided) {
    const g = walk.undeterminedGuards[0];
    return {
      ...base,
      claim: 'inconclusive',
      code: GUARD_UNDETERMINED_CODE,
      detail:
        `inconclusive: ${walk.undeterminedGuards.length} guard(s) on this machine could not be ` +
        `evaluated — the first is \`${g.guard}\`${
          g.why !== undefined
            ? ` (${g.why})`
            : g.unresolved.length > 0
            ? ` (no value is in scope for ${g.unresolved.map((n) => `\`${n}\``).join(', ')})`
            : ` (${g.units ?? 'it did not evaluate to a value'})`
        }. The walk did not decide whether those transitions are enabled, so this ` +
        'property was searched over a graph missing an edge that may well be there — and one of ' +
        // NAMES THE TWO LISTS THAT GO WALK-WISE, and no longer the third. A
        // no-way-out row is withheld per configuration (register row A0), so a
        // machine can publish one of them while this command reports the whole
        // property inconclusive — and this sentence, which is about the SAME
        // machine and is the one place the two commands speak about each other,
        // must not describe `reach` as withholding a row `reach` prints.
        'the runs it hides is exactly where a bad prefix would be. This is NOT a pass: `reach` on ' +
        'the same machine withholds its unreachable and dead lists for the same reason.',
      witness: [],
    };
  }
  // NO BOUND WAS HIT, so the one clause left is the alphabet's: a trigger the
  // machine names that the walk never offered. That is not an exhausted bound
  // and no flag decides it, so it has its own code and a sentence that names
  // the triggers — `--max-configs` advice here sends a reader round a loop.
  if (!exhaustive && boundHit === 'none') {
    const unoffered = bounds.alphabet.filter((t) => !walk.offered.has(t));
    const names = unoffered.map((t) => `\`${t}\``).join(', ');
    return {
      ...base,
      claim: 'inconclusive',
      code: TRIGGER_NOT_OFFERED_CODE,
      detail:
        `inconclusive: no bound was hit, but the walk never offered ${names || 'a trigger the machine names'} at any configuration, ` +
        `so a run that takes it was not searched${isCover ? ' and the not-covered claim is not made' : ', and no bad prefix having been found is not the absence of one'}. ` +
        'No flag decides this: a re-run with larger bounds walks the same graph and comes back the same.',
      witness: [],
    };
  }
  if (boundHit === 'orders') {
    const none = isCover ? 'no witness was found, and the not-covered claim is not made' : found.activated ? 'no bad prefix was found' : "no explored run opened the property's scope";
    return {
      ...base,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: ${none}: ${boundSentence(boundHit, walk.ordersUnread)}. A run in another order may be the one looked for. ${boundAdvice(boundHit)}`,
      witness: [],
    };
  }
  if (!exhaustive) {
    return {
      ...base,
      claim: 'inconclusive',
      code: BOUND_EXHAUSTED_CODE,
      // `not-covered` is register row A5, a decreasing absence: it is withheld
      // here exactly where `pass` is, and this row says which claim went.
      detail: isCover
        ? `inconclusive: bound exhausted — the not-covered claim is not made. No witness was found and the walk did not finish — ${boundSentence(boundHit, walk.ordersUnread) || 'a trigger the machine names was never offered'}. ` +
          `A missing witness in part of a graph is not a missing behaviour. ${boundAdvice(boundHit)}`
        : `inconclusive: ${found.activated ? 'no bad prefix was found' : "no explored run opened the property's scope"}, and the walk did not finish — ${boundSentence(boundHit, walk.ordersUnread) || 'a trigger the machine names was never offered'}. ` +
          'The absence of a violation in part of a graph is not the absence of one, and neither is ' +
          `the absence of an antecedent. ${boundAdvice(boundHit)}`,
      witness: [],
    };
  }

  // A state passed within one step is in no configuration of that run. Whether it is ever stood in the other orders tell, for the
  // region may wait in it; what comes before or after it on that run nothing tells.
  if (walk.passed !== undefined && !(property.scope.name === 'globally' && ['absence', 'universality', 'cover'].includes(property.pattern.name))) {
    return {
      ...base,
      claim: 'inconclusive',
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: no bad prefix was found, but ${passedSentence(model, walk.passed)}. ${boundAdvice('orders')}`,
      exhaustive: false,
      witness: [],
    };
  }

  // VACUITY, in the two forms this engine detects. Both are antecedents that
  // never hold, and neither is a pass: a property whose scope no run opens says
  // nothing, and `precedence` over a P that never happens is true of every
  // machine. Sub-formula-replacement vacuity is NOT done (§6), and the row says
  // which two were checked rather than implying a general vacuity check.
  if (!found.activated) {
    return {
      ...base,
      claim: 'vacuous',
      code: null,
      detail:
        `vacuous: no explored run opens the \`${property.scope.name}\` scope — its antecedent ` +
        `(${property.scope.antecedent.map((f) => `\`${property.atoms[f]!.text}\``).join(', ')}) is ` +
        'never met, so the property is true of this machine for a reason that has nothing to do ' +
        'with it. It is inconclusive and exits 2; `--strict-vacuity` raises it to an error and ' +
        'changes no exit code.',
      witness: [],
    };
  }
  if (property.pattern.name === 'precedence' && !found.pSeen) {
    return {
      ...base,
      claim: 'vacuous',
      code: null,
      detail:
        `vacuous: \`${property.atoms.p!.text}\` holds on no explored run, so "${sentence}" is ` +
        'true of this machine without S ever being reached. It is inconclusive and exits 2; ' +
        '`--strict-vacuity` raises it to an error and changes no exit code.',
      witness: [],
    };
  }

  // THE SECOND FORK: no breach over a graph seen whole is `pass` for an
  // assertion and `not-covered` for a cover — a DECIDED absence (register row
  // A5, read off `decreasingOk` like every other decreasing claim), which is a
  // missing behaviour and not a violated requirement. It carries a code and
  // exits 2; `--cover-required` spends the 1 for it and changes no word here.
  // The count it quotes is `machineConfigs`, never `found.configs` (§2.4b).
  if (isCover) {
    return {
      ...base,
      claim: 'not-covered',
      code: NOT_COVERED_CODE,
      detail:
        `not covered under ${boundsSentence(bounds)} — over ${walk.configs} configuration(s): ` +
        `${sentence} — and no explored run holds \`${property.atoms.p!.text}\` inside an open ` +
        'scope segment. A decided absence: the design as written admits no such run within these ' +
        'bounds. It is a missing behaviour and not a violated requirement, so it exits 2; ' +
        '`--cover-required` spends the 1 for it instead.',
      witness: [],
    };
  }

  return {
    ...base,
    claim: 'pass',
    code: null,
    detail:
      `pass — holds on every reachable configuration: ${sentence}. ${qualification}, over ` +
      `${found.configs} product state(s).`,
    witness: [],
  };
}


/** The refusal a liveness property keeps wherever its walk is not whole: inconclusive, exit 2, no flag lowers it. */
function livenessRefusal(
  row: Pick<PropertyVerdict, 'machine' | 'property' | 'pattern' | 'patternClass' | 'scope' | 'sentence' | 'bounds'>,
  name: string,
  why: string,
  boundHit: BoundHit,
  unsupported: readonly UnsupportedConstruct[],
): PropertyVerdict {
  return {
    ...row,
    claim: 'inconclusive',
    // THE BEHAVIOUR LANE'S OWN CODE, and not the SMT lane's
    // `verification/unsupported-construct`. That code's published entry says
    // it is one of the two `--allow-inconclusive` may lower to exit 0 and
    // sends the reader to `obligations --missing`; filing a liveness refusal
    // under it would print, in the catalogue a reader checks, that the one
    // row this command must never lower is lowerable.
    code: BEHAVIOUR_UNSUPPORTED_CODE,
    detail:
      `inconclusive: liveness not checked in-process on this walk. \`${name}\` is violated ` +
      'only by an infinite run that never delivers what it promised, and this engine decides that ' +
      'only over a configuration graph the walk saw WHOLE — no bound hit, no guard it could not ' +
      'evaluate, no construct it does not explore — by a lasso search under ' +
      `${LIVENESS_FAIRNESS}. ${why} It stays inconclusive until the walk is whole; there is no flag that lowers it.`,
    activated: false,
    configs: 0,
    machineConfigs: 0,
    exhaustive: false,
    boundHit,
    qualification: 'not decided: this walk is not a whole graph, and liveness is decided over a whole one only',
    unsupported,
    witness: [],
    modality: null,
  };
}

/**
 * "a graph the walk saw whole", or the cut disclosure that replaces it once the budget cut the relation
 * the row is decided over — stated once so a decided row cannot disclose the cut in one place and claim
 * the whole graph in another. `cutTail` says what the disclosure still supports on that row.
 */
function cutGraphPhrase(g: LiveGraph, cutTail: string): string {
  return g.cut.size === 0
    ? 'a graph the walk saw whole'
    : `the product graph this search built — the chase budget cut ${g.cut.size} state(s) of it, ${cutTail}`;
}

/**
 * A `existence` or `response` property, decided by a lasso search over the
 * product of the configuration graph and the liveness monitor — and only where
 * the walk saw its graph whole ({@link publishabilityOf}`.decreasingOk`, the
 * same gate a `pass` on a safety pattern stands on). Everywhere else it is
 * {@link livenessRefusal}.
 *
 * Over that graph, the product relation is the INTERPRETER's and the chase budget
 * cuts it, so three fences stand between `exhaustive` and a verdict: every state
 * a cut (the budget stopped a completion step due there) must carry a monitor
 * state no continuation can violate ({@link monitorSaturated}) — a `pass` or a
 * `fail` over the whole relation needs it; a `before`/`between` run that owes
 * forever is refused, because the lasso does not read those scopes
 * ({@link owedRunOf}); and a row the cut relation would make VACUOUS is refused,
 * because vacuity is a claim about the whole machine and the run may open the
 * scope past the cut. A decided row on a cut graph discloses how many states the
 * budget fenced.
 *
 * A violation is a LASSO: a prefix and a cycle repeated forever, or a prefix
 * ending where nothing is enabled. The witness carries both, with the cycle's
 * steps marked, and is replayed through the interpreter like a safety witness
 * (the cycle once). The fairness assumption rides on every verdict row.
 */
function livenessRow(
  model: Model,
  machineId: ElementId,
  walk: ExploreResult,
  property: ResolvedProperty,
  row: Pick<PropertyVerdict, 'machine' | 'property' | 'pattern' | 'patternClass' | 'scope' | 'sentence' | 'bounds'>,
  bounds: ExploreBounds,
): PropertyVerdict {
  const name = property.pattern.name;
  const gate = publishabilityOf(walk);
  const refuse = (why: string): PropertyVerdict =>
    livenessRefusal(row, name, why, walk.boundHit, walk.unsupported);
  if (!gate.decreasingOk) return refuse(`${gate.sentence[0].toUpperCase()}${gate.sentence.slice(1)}.`);
  if (walk.passed !== undefined) return refuse(`${passedSentence(model, walk.passed)}.`);
  const about = besideOf(model, machineId, property);
  const asked = about?.asked ?? about?.askedDoing;
  if (asked !== undefined) return refuse(`Here ${askedBeside(asked)}.`);
  // A dwell the walk offers as an event at any time (a clock-free over-approximation): every run of the clocked
  // machine is a run of this graph (a dwell is taken only once its ticks have passed, which the graph allows), so a
  // pass here holds there, and a violating run is published only where it replays on the interpreter's abstract
  // discrete clock (`replayWitness`, ticks inserted). A dwell whose duration is not a literal positive integer has
  // no clocked reading, so no liveness verdict is made in either direction over it.
  const unclocked = [...walk.timedTransitions].some((id) => {
    const tr = model.get(id);
    return tr === undefined || dwellTicks(tr, model) === undefined;
  });
  if (unclocked) return refuse(`Timing is over-approximated here: ${DWELL_SENTENCE}`);
  const budgetEndsRun = bounds.alphabet.length === 0 && walk.timedTransitions.size === 0;
  const newGraph = (): LiveGraph => ({ nodes: new Map(), order: [], edges: [], cut: new Set(), between: new Set(), unsure: new Set() });
  const graph = newGraph();
  const found = withinOrders(() => search(model, machineId, property, bounds, walk.chaseKeyed, budgetEndsRun, graph));
  const exhaustive = publishabilityOf(walk, found).decreasingOk;
  // A cut-graph decided row names the fenced states in its qualification; a cut-free one is byte-identical
  // to what it always printed (no golden row has a cut, so this moves no fixture row).
  const qualification =
    graph.cut.size > 0
      ? `exhaustive under ${boundsSentence(bounds)}; ${graph.cut.size} state(s) fenced at the chase budget`
      : `exhaustive under ${boundsSentence(bounds)}`;
  const base = {
    ...row,
    configs: found.configs,
    machineConfigs: walk.configs,
    exhaustive,
    boundHit: found.boundHit !== 'none' ? found.boundHit : walk.boundHit,
    qualification,
    unsupported: [] as readonly UnsupportedConstruct[],
    activated: found.activated,
    modality: null as Modality | null,
  };
  // THE WALK IS WHOLE AND THE PRODUCT RELATION IS NOT. `livenessRefusal`'s paragraph ("this walk is not a
  // whole graph") would be false here, so each fence states its own reason in its own sentence.
  const cutRefusal = (why: string): PropertyVerdict => ({
    ...base,
    claim: 'inconclusive',
    code: BEHAVIOUR_UNSUPPORTED_CODE,
    detail:
      `inconclusive: liveness not decided over this walk — the walk is whole, but the product search’s relation ` +
      `is the interpreter’s and the chase budget cuts it at ${graph.cut.size} product state(s). ${why} ` +
      `${LIVENESS_CUT_SENTENCE}. It stays inconclusive: no flag raises the interpreter’s chase budget.`,
    exhaustive: false,
    qualification: 'nothing was decided: the product search’s run relation is the interpreter’s, and the chase budget cuts it',
    witness: [],
  });
  // The `before`/`between` fence is about a run that OWES forever, not about a cut: on such a machine the
  // cut paragraph above would be false, so it gets its own sentence.
  const scopeRefusal = (): PropertyVerdict => ({
    ...base,
    claim: 'inconclusive',
    code: BEHAVIOUR_UNSUPPORTED_CODE,
    detail:
      `inconclusive: liveness not decided over this walk — a run of this machine keeps the \`${property.scope.name}\` scope ` +
      'open with the property still owed and never closes it. The finite branch reports only a close met while owed, and ' +
      'the lasso search reads only the scopes whose violation is an infinite owed run; a pass here would claim no run ' +
      'owes forever, which this graph contradicts. Neither verdict is claimed.',
    exhaustive: false,
    qualification: 'nothing was decided: a run of this machine owes the property forever without closing the scope',
    witness: [],
  });
  if (found.refusal !== null) {
    return {
      ...base,
      claim: 'inconclusive',
      code: found.refusal.code,
      detail: found.refusal.detail,
      exhaustive: false,
      qualification: 'nothing was decided: an atom could not be evaluated where the walk offered it',
      witness: [],
    };
  }
  if (!exhaustive) {
    return refuse(
      `The product search did not finish — ${boundSentence(found.boundHit) || 'a bound was hit'}.`,
    );
  }
  // THE CUT FENCE. A state the budget stopped a due completion at is one both readings reach, and only
  // the specification's run leaves it with the completion taken; the cut is harmless exactly when no
  // continuation from that monitor state can break the property. It comes BEFORE the violation and
  // lasso branches because both read the whole relation: a run reached along a post-stop event edge is
  // one the interpreter does not take, and a witness on it refutes nothing.
  for (const k of graph.cut) {
    const node = graph.nodes.get(k);
    if (node !== undefined && !monitorSaturated(property, node.monitor)) {
      return cutRefusal(
        'At a cut state the next completion step is one the specification takes and the interpreter does not, ' +
          'so the infinite run the specification reads and the run the interpreter takes can part, and neither verdict is claimed.',
      );
    }
  }
  // The same of an event taken before the steps that need none are done: the run that takes it is not in this graph.
  const early = (hasCoupledRegions(model, machineId) && bounds.alphabet.length > 0 ? graph.order : [...graph.between]).map((k) => graph.nodes.get(k)).find((n) => n !== undefined && !monitorSaturated(property, n.monitor));
  const openBetween = (node: ProductNode): PropertyVerdict => ({
    ...base,
    claim: 'inconclusive',
    code: BEHAVIOUR_UNSUPPORTED_CODE,
    detail: `inconclusive: at \`${leafNameOf(model, node.config)}\` the property is not settled, and what is said of every run is broken ${EVENT_BETWEEN}. No flag decides it.`,
    exhaustive: false,
    qualification: 'nothing was decided: an event may be taken between two steps that need none',
    witness: [],
  });
  if (early !== undefined && walk.chaseCut) return openBetween(early);
  const sentence = row.sentence;
  const notReplayed = (witness: readonly TraceStep[], what: string, reason: string): PropertyVerdict => ({
    ...base,
    claim: 'inconclusive',
    code: WITNESS_NOT_REPLAYED_CODE,
    detail:
      `inconclusive: the ${what} this search found (${witness.length - 1} step(s)) does not replay through ` +
      `the interpreter — ${reason}. Nothing is claimed about this property: a run the interpreter does not take refutes nothing.`,
    exhaustive: false,
    qualification: 'nothing was decided: the run the search found is not one the interpreter takes',
    witness: [],
  });
  // A finite violation: a scope with a closing atom closed while the property
  // still owed. No continuation repairs it, so it needs no fairness at all.
  if (found.violation !== null) {
    const witness = traceOf(model, found.violation);
    const replay = replayWitness(model, machineId, witness, bounds.maxCompletion);
    if (!replay.replays) return notReplayed(witness, 'violating prefix', replay.reason);
    return {
      ...base,
      claim: 'fail',
      code: 'verification/refuted',
      detail:
        `fail — witness trace of ${witness.length - 1} step(s): ${sentence}. The scope closes at the last step ` +
        `with the property still owing what it promised, and no continuation repairs that, so no fairness assumption is needed. ` +
        'The run below is one this semantics admits; the simulator’s declaration-order tie-break may never take it.',
      witness,
    };
  }
  // The infinite half: an owed run over the whole product graph, asked ONCE — the lasso branch and the
  // `before`/`between` fence are two readings of the same single Tarjan pass (docs/06 §8.18 in S2).
  const owedRun = owedRunOf(graph);
  const lasso =
    property.scope.name === 'before' || property.scope.name === 'between' ? null : owedRun;
  if (lasso !== null) {
    const entry = graph.nodes.get(lasso.entry)!;
    let leaf: ProductNode = entry;
    for (const e of lasso.cycle) leaf = { ...e.node, parent: leaf };
    const trace = traceOf(model, leaf);
    const prefixSteps = trace.length - 1 - lasso.cycle.length;
    const witness = trace.map((t) => (t.index > prefixSteps ? { ...t, cycle: true } : t));
    const cycle = witness.filter((t) => t.cycle === true);
    const outlasted = outlastedDwell(model, witness[prefixSteps], cycle);
    if (outlasted !== undefined) return notReplayed(witness, 'lasso', outlasted);
    // Twice round: the first pass starts from the clocks the prefix left, every later one from those a pass leaves.
    const replay = replayWitness(model, machineId, [...witness, ...cycle], bounds.maxCompletion);
    if (!replay.replays) return notReplayed(witness, 'lasso', replay.reason);
    const stutter = lasso.cycle.length === 0;
    const shape = stutter
      ? `a prefix of ${prefixSteps} step(s), after which the run stays in \`${witness[witness.length - 1].leaf?.qualifiedName ?? 'its last configuration'}\` forever — nothing is enabled there`
      : `a prefix of ${prefixSteps} step(s), then a cycle of ${lasso.cycle.length} step(s) repeated forever`;
    return {
      ...base,
      claim: 'fail',
      code: 'verification/refuted',
      lasso: { prefixSteps, cycleSteps: lasso.cycle.length, stutter },
      detail:
        `fail — lasso counterexample: ${shape}, and nothing on it delivers what the property asks (${sentence}). ` +
        `Decided over ${cutGraphPhrase(graph, 'none of them on this run')}, under ${LIVENESS_FAIRNESS}. ` +
        'The run below is one this semantics admits; the simulator’s declaration-order tie-break may never take it.',
      witness,
    };
  }
  // THE SCOPES THE LASSO DOES NOT READ. `before` and `between` are violated only by a close met while
  // owed, so `lassoOf` says nothing about a run that never closes; the pass sentence claims "no cycle
  // and no stuck configuration owes it", which the owed run of this graph contradicts. Refuse instead —
  // a finite close-while-owed has already failed above, so this reaches only an owed-forever run.
  if (owedRun !== null && lasso === null) return scopeRefusal();
  // No run breaks it that takes the steps without an event first. A run that takes one between them is asked too.
  if (early !== undefined) {
    const wide = newGraph();
    const far = searchBetween(model, machineId, property, bounds, wide);
    if (far.refusal !== null || far.boundHit !== 'none') return refuse(`The product search did not finish — ${boundSentence(far.boundHit) || 'an atom could not be evaluated'}.`);
    if (walk.betweenOpen === true) return refuse(`${BETWEEN_OPEN}.`);
    if (far.violation !== null || wide.unsure.size > 0 || owedRunOf(wide) !== null || far.activated !== found.activated || (name === 'response' && far.pSeen !== found.pSeen)) return openBetween(early);
  }
  // A VACUOUS ROW IS A CLAIM ABOUT THE WHOLE MACHINE ("no run ever opens the scope", "P holds on no
  // run"), and the cut relation cannot support it: the run may open the scope past the cut (a chain's
  // Q one state past the budget), and `--strict-vacuity` would raise the false sentence to an error.
  // A genuine vacuity on a cut graph is refused too — conservatism is acceptable, a false claim is not.
  if (graph.cut.size > 0 && (!found.activated || (name === 'response' && !found.pSeen))) {
    return cutRefusal(
      `The row would be vacuous over the explored relation — no explored run meets the \`${property.scope.name}\` scope’s antecedent — ` +
        'but the chase budget cuts the relation, so the antecedent may be met past the cut and the vacuous sentence would be a claim about a machine the search did not see whole.',
    );
  }
  // Vacuity, in the two forms the safety patterns detect.
  if (!found.activated) {
    return {
      ...base,
      claim: 'vacuous',
      code: null,
      detail:
        `vacuous: no explored run opens the \`${property.scope.name}\` scope — its antecedent ` +
        `(${property.scope.antecedent.map((f) => `\`${property.atoms[f]!.text}\``).join(', ')}) is ` +
        'never met, so the property is true of this machine for a reason that has nothing to do ' +
        'with it. It is inconclusive and exits 2; `--strict-vacuity` raises it to an error and ' +
        'changes no exit code.',
      witness: [],
    };
  }
  if (name === 'response' && !found.pSeen) {
    return {
      ...base,
      claim: 'vacuous',
      code: null,
      detail:
        `vacuous: \`${property.atoms.p!.text}\` holds on no explored run inside an open scope segment, so "${sentence}" is ` +
        'true of this machine without anything being owed. It is inconclusive and exits 2; ' +
        '`--strict-vacuity` raises it to an error and changes no exit code.',
      witness: [],
    };
  }
  return {
    ...base,
    claim: 'pass',
    code: null,
    detail:
      `pass — holds on every maximal run: ${sentence}. Decided by a lasso search over ${found.configs} product ` +
      `state(s) of ${cutGraphPhrase(graph, 'and every cut state carries a monitor state no continuation can violate')} — ` +
      `no cycle and no stuck configuration owes it — under ${LIVENESS_FAIRNESS}; ` +
      `${qualification}.`,
    witness: [],
  };
}

/* ─────────────────────────────── the modality ───────────────────────────── */

/**
 * The reason a store-valued atom is refused, spelled ONCE for two readers:
 * §3.R's row 4 (`modalityOf`, as `not decided: …`) and §3.2b's atom-kind gate
 * (`recoveryRow`, as a `verification/malformed-property` refusal). Exported so
 * the two sections cannot drift back apart — the draft plan had them stating
 * opposite gates for one restriction.
 */
export const STORE_ATOM_REASON = 'this atom reads the store, which this walk does not retain';

/**
 * The reason a step-valued atom is refused by `recovery`: `trigger` and `fires`
 * hold on a STEP (`atomHolds` reads `obs.input` and `obs.transition`), and a
 * configuration graph has no steps to select target nodes from. Ungated, the
 * target set would be empty and the row would publish a refutation — exit 1,
 * `verification/refuted` — about a well-formed model on the strength of an atom
 * kind the engine cannot observe, which is the one path in the plan where a
 * tool limitation would earn a refutation (§3.2b MUST-NEVER).
 */
export const STEP_ATOM_REASON =
  'a trigger is observed on a step, not at a configuration, so `recovery` has no target set to reverse from';


/**
 * The seven `not decided` sentences of plan §3.R, rows 1–7, spelled once.
 *
 * Rows 1, 5, 6 and 7 are the clauses of `walkIsExact` as four sentences rather
 * than one, because an author whose machine names `abort` and one whose
 * machine guards on something the walk could not read have two different
 * things to do about it, and *"this walk is not exact"* would tell neither
 * which. Row 7 says *a condition the walk could not decide* and not *an
 * attribute with no declared value*: the store clause is the SHIPPED
 * `undeterminedGuards` predicate, which also covers `not mode` over a fully
 * valued `mode` (`trapguard-typed.sysml`), and the narrower sentence would be
 * false on the one corpus model that tells the two readings apart.
 */
const NOT_DECIDED = {
  walk: 'not decided: the walk was not exhaustive',
  step: 'not decided: this atom is a property of a step, not of a configuration, so the product does not collapse onto the configuration graph',
  store: `not decided: ${STORE_ATOM_REASON}`,
  environment:
    'not decided: this machine names triggers, and "every run" would be a claim about an environment this walk has no carrier for',
  time: 'not decided: this machine carries `after(n)` dwell transitions this walk takes without advancing a clock, so a run that avoids the violation may be one the interpreter never takes',
  guard:
    'not decided: a transition of this machine is guarded by a condition the walk consulted and could not decide, so this walk never offered an edge the model states and a run that avoids the violation may be one it could not see',
  budget:
    'not decided: the interpreter\u2019s chase budget stops a run of this machine with a completion transition still due, so a run that ends there ends at the budget and not at anything the machine states',
} as const;

/** Row 9's sentence: the absence claim, register row A8. */
const GUARANTEED_SENTENCE = 'guaranteed — every maximal run of this machine reaches it';

/**
 * The configurations of *G₀*: reachable from the opening WITHIN the
 * non-violating subgraph, in breadth-first order.
 *
 * SEEDED FROM THE OPENINGS AND NOWHERE ELSE, and empty when every opening itself
 * violates — `absence (state standby)` on a machine that opens in `standby`
 * is refuted at step 0 and every run violates. Reachability is taken INSIDE
 * *G*: a cycle entered only by passing through a violating configuration is
 * a cycle no violation-avoiding run reaches, and naming it would be a sentence
 * about a run that does not exist.
 */
function avoidingReach(
  successors: readonly (readonly number[])[],
  openings: number,
  violates: (node: number) => boolean,
): number[] {
  const seen = new Uint8Array(successors.length);
  const order = Array.from({ length: openings }, (_, v) => v).filter((v) => !violates(v));
  for (const v of order) seen[v] = 1;
  for (let head = 0; head < order.length; head++) {
    for (const w of successors[order[head]]) {
      if (seen[w] === 1 || violates(w)) continue;
      seen[w] = 1;
      order.push(w);
    }
  }
  return order;
}

/**
 * The breadth-first depth of every node from the opening, over `successors`,
 * `-1` where the opening does not reach it. Read over *G₀*'s induced relation,
 * it is the fewest steps a run takes to a configuration while keeping clear of
 * the violation — which the chase budget bounds on a machine that names no
 * trigger.
 */
function depthsFromOpening(successors: readonly (readonly number[])[], openings: readonly number[]): Int32Array {
  const depth = new Int32Array(successors.length).fill(-1);
  const queue = [...openings];
  for (const v of openings) depth[v] = 0;
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of successors[v]) {
      if (depth[w] !== -1) continue;
      depth[w] = depth[v] + 1;
      queue.push(w);
    }
  }
  return depth;
}

/**
 * One cycle of the first cyclic component of a relation, as a closed walk.
 *
 * The component chosen is the one whose smallest member is smallest — the
 * closest to the opening in discovery order, which is what a reader is most
 * likely to be able to follow — and the cycle is the SHORTEST one through that
 * member, found breadth-first inside the component and closed back on it. A
 * self-loop is a cycle of one node and prints as `hazard → hazard`.
 * Returns `null` when the relation has no cycle at all.
 *
 * `admits` narrows the members a cycle may start at, and so the components it
 * may be shown in: the modality passes the configurations a run of the
 * interpreter reaches before its chase budget stops it. The component is then
 * the one whose smallest ADMITTED member is smallest, and the cycle starts
 * there. Admitting every member is the rule above, unchanged.
 */
function exhibitCycle(
  successors: readonly (readonly number[])[],
  comps: Components,
  admits: (node: number) => boolean = () => true,
): number[] | null {
  let start = -1;
  let member: number[] | null = null;
  for (const members of comps.members) {
    const cyclic =
      members.length > 1 || (successors[members[0]] ?? []).includes(members[0]);
    if (!cyclic) continue;
    // Ascending (`tarjanComponents`), so the first admitted member is the smallest.
    const first = members.find(admits);
    if (first === undefined) continue;
    if (start === -1 || first < start) {
      start = first;
      member = [...members];
    }
  }
  if (member === null) return null;
  const inside = new Set(member);
  const parent = new Map<number, number>([[start, -1]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of successors[v] ?? []) {
      if (!inside.has(w)) continue;
      if (w === start) {
        // Closed: walk the parents back from `v` to `start`, then repeat `start`.
        const path: number[] = [];
        for (let n = v; n !== -1; n = parent.get(n)!) path.unshift(n);
        path.push(start);
        return path;
      }
      if (parent.has(w)) continue;
      parent.set(w, v);
      queue.push(w);
    }
  }
  // Unreachable: a cyclic component holds a closed walk through every member.
  return null;
}

/**
 * Some run, or every run? — the guaranteed / potential modality on a `fail`
 * (plan §3.R). THE ONE PRODUCER OF BOTH VALUES, and the dispatch is the plan's
 * nine rows in their stated order, because the precedence is part of the
 * specification: a machine satisfying rows 5, 6 and 7 at once prints row 5.
 *
 * It reads {@link walkIsExact} and nothing from the decreasing family — never
 * `decreasingOk`, never `publishabilityOf` — and it reads the WALK the caller
 * opened with, never `found`: the prefix the product search walked before its
 * first witness is an accident of where the search stopped, and `enabled[0]`
 * is the simulator's tie-break, which correction 13 forbids a verdict to be
 * derived from.
 *
 * Rows 8 and 9 are decided over the retained relation explicitly. Let *V* be
 * the violating configurations — those where `p` holds for `absence`, those
 * where it does not for `universality` — *G* the subgraph induced on the
 * others, and *G₀* the part of *G* reachable from the opening within *G*. A
 * run avoiding the violation exists iff *G₀* holds a cycle, or holds a
 * configuration with no successor IN THE FULL RELATION. Both scopings are
 * load-bearing: *"reachable"* alone admits a cycle behind a violation, and *"no
 * successor in G"* calls `nominal` a sink when its only edge leads into
 * `hazard` — a sink is a sink in the full graph or it is not a sink.
 */
function modalityOf(
  model: Model,
  property: ResolvedProperty,
  walk: ExploreResult,
  bounds: ExploreBounds,
): Modality {
  const gate = walkIsExact(walk, bounds);
  // `clause` is the gate's failed clause by default — the rows that ARE the
  // gate's refusal (1, 5, 6, 7) — and `null` where the row's reason is the
  // monitor's or the atom's, so the field never names a clause the sentence
  // did not: `failedClause !== null` on a `not-decided` value reads "refused
  // by the gate", and nothing else.
  const withheld = (sentence: string, clause: FailedClause = gate.failedClause): Modality => ({
    value: 'not-decided',
    sentence,
    failedClause: clause,
    avoiding: null,
  });

  // Row 1 — the walk was not seen whole. The `unsupported` arm is unreachable
  // here: `checkProperty` refuses an unsupported machine before it searches,
  // so no `fail` ever reaches this function over one. It is dispatched all the
  // same, because the gate names it and a row is selected by the clause.
  if (gate.failedClause === 'bound' || gate.failedClause === 'unsupported') {
    return withheld(`${NOT_DECIDED.walk} — ${gate.sentence}`);
  }
  // Row 2 — a stateful monitor. `search` short-circuits at the first
  // violation, so the PRODUCT graph does not exist here; only a memoryless
  // monitor — `absence` or `universality`, `globally` — collapses onto the
  // configuration graph the walk retained. The parenthesis names whichever of
  // the two made it stateful.
  const memoryless =
    property.pattern.name === 'absence' || property.pattern.name === 'universality';
  if (!memoryless || property.scope.name !== 'globally') {
    const carrier = memoryless ? property.scope.name : property.pattern.name;
    return withheld(
      `not decided: this monitor carries state (\`${carrier}\`), so the product does not collapse onto the configuration graph`,
      null,
    );
  }
  // Rows 3 and 4 — an atom the retained relation cannot observe. `fires` and
  // `trigger` are properties of a STEP; `expression` needs the store, which the
  // walk does not retain — left open, no configuration is ever marked
  // violating, *G* is the whole graph and every cyclic machine reads
  // `potential`, whatever the model says.
  const atom = property.atoms.p;
  if (atom === undefined) return withheld(NOT_DECIDED.store, null);
  if (atom.kind === 'trigger' || atom.kind === 'fires') return withheld(NOT_DECIDED.step, null);
  if (atom.kind === 'expression' || (atom.kind === 'formula' && formulaReadsStore(atom.formula!))) return withheld(NOT_DECIDED.store, null);
  // Rows 5, 6, 7 — the three relation clauses of the gate, in the gate's own
  // order (`environment` first: a named trigger is something the author can
  // act on, and the dwell sentence would send them to the wrong carrier) —
  // and after them the chase budget's, which only a machine none of the three
  // refuses ever reaches.
  switch (gate.failedClause) {
    case 'environment':
      return withheld(NOT_DECIDED.environment);
    case 'time':
      return withheld(`${NOT_DECIDED.time} — ${DWELL_SENTENCE}`);
    case 'store':
      return withheld(`${NOT_DECIDED.guard} — ${CLAUSE_SENTENCE.store}`);
    case 'budget':
      return withheld(NOT_DECIDED.budget);
    case null:
      break;
  }
  // Rows 8 and 9 — and only here, under the whole gate. The check is stated
  // even though `failedClause === null` already implies it, because this is
  // the line the MUST-NEVER list is about.
  if (!gate.walkIsExact) return withheld(`${NOT_DECIDED.walk} — ${gate.sentence}`);
  if (walk.passed !== undefined) return withheld(`${NOT_DECIDED.walk} — ${passedSentence(model, walk.passed)}`);

  const target = atom.elementId!;
  const holdsAt = (i: number): boolean =>
    atom.kind === 'formula'
      ? formulaHolds(atom.formula!, walk.configStates[i]) === true
      : atom.kind === 'state'
        ? walk.configStates[i].includes(target)
        : leafHolds(walk, i, target);
  const violates = (i: number): boolean =>
    property.pattern.name === 'absence' ? holdsAt(i) : !holdsAt(i);
  const g0 = avoidingReach(walk.successors, walk.openings, violates);
  const inG0 = new Uint8Array(walk.successors.length);
  for (const i of g0) inG0[i] = 1;
  const induced = walk.successors.map((targets, v) =>
    inG0[v] === 1 ? targets.filter((w) => inG0[w] === 1) : [],
  );
  // THE CHASE BUDGET, on a machine that names no trigger and keeps the
  // relation it states (`ExploreResult.budgetStops` non-empty): every run of
  // it is the one chase from the opening, stopped after `maxCompletion` steps.
  // A cycle or a sink of *G₀* is a run of the interpreter that avoids the
  // violation only where a path INSIDE *G₀* gets there within the budget — a
  // breadth-first depth over the induced relation, not over the full one,
  // whose shortcut through a violating configuration is exactly what such a
  // run cannot take. Measured: `s0 → p1 … p70 → a ⇄ b` beside `s0 → v → p40`
  // named the cycle `a → b → a` as the run that avoids `v`, though the only
  // run that does is stopped by the budget at `p64`, and every run that
  // reaches the cycle goes through `v`.
  const depth = walk.budgetStops.length > 0 ? depthsFromOpening(induced, g0.filter((v) => v < walk.openings)) : null;
  const withinBudget = (i: number): boolean =>
    depth === null || (depth[i] !== -1 && depth[i] <= bounds.maxCompletion);
  const comps = tarjanComponents(induced);
  const cyclic = !acyclic(induced, comps);
  const cycle = cyclic ? exhibitCycle(induced, comps, withinBudget) : null;
  // THE FULL RELATION, never the induced one: `walk.successors[i]`, not
  // `induced[i]`.
  const sink = g0.find((i) => walk.successors[i].length === 0 && withinBudget(i));
  const nameOf = (i: number): StateRef => {
    const leaf = walk.configLeaves[i];
    const stack = walk.configStates[i];
    return stateRef(model, leaf ?? stack[stack.length - 1] ?? '');
  };
  const verb = property.pattern.name === 'absence' ? 'enters' : 'leaves';
  // The (d) trigger is `hasChoice`: the recorded rows and a withheld one
  // (§2.4(d)). The withheld arm is vacuous here: a walk that withheld one has a
  // non-empty `undeterminedGuards`, so `walkIsExact` fails on its store clause
  // and row 7 has already returned.
  const simulator =
    hasChoice(walk) ? ` — ${SIMULATOR_SENTENCE}` : '';

  if (cycle !== null) {
    const run = cycle.map(nameOf);
    return {
      value: 'potential',
      sentence: `potential — some run avoids it: the cycle ${run.map((s) => s.name).join(' → ')} never ${verb} \`${atom.argument}\`${simulator}`,
      failedClause: null,
      avoiding: run,
    };
  }
  if (sink !== undefined) {
    const stop = nameOf(sink);
    return {
      value: 'potential',
      sentence: `potential — some run avoids it: the run that stops in \`${stop.name}\` never ${verb} \`${atom.argument}\`${simulator}`,
      failedClause: null,
      avoiding: [stop],
    };
  }
  if (depth !== null && (cyclic || g0.some((i) => walk.successors[i].length === 0))) {
    // *G₀* holds a cycle or a sink, but none inside the budget: the run that
    // avoids the violation is a path of `maxCompletion` steps inside *G₀*,
    // and it ends where the budget stops it — there is one, since a path
    // inside *G₀* to a cycle or a sink past the budget is longer than that.
    const ends = chaseEnds(walk.successors, walk.openings, bounds.maxCompletion, (i) => inG0[i] === 1);
    if (ends.length === 0) return withheld(NOT_DECIDED.budget, 'budget');
    const stop = nameOf(ends[0]);
    return {
      value: 'potential',
      sentence: `potential — some run avoids it: the run the chase budget stops in \`${stop.name}\` never ${verb} \`${atom.argument}\`${simulator}`,
      failedClause: null,
      avoiding: [stop],
    };
  }
  // WHERE A RUN ENDS, on a machine that names no trigger and keeps the
  // relation it states (`ExploreResult.budgetStops`). No cycle and no sink of
  // *G* keeps clear of the violation, so every path of the relation reaches
  // it — but a run of the interpreter is one chase, ended by the budget after
  // `maxCompletion` steps, and a path of that many steps inside *G* is a run
  // that ends before it gets there. The relation says `guaranteed` and the
  // interpreter says `potential`; neither is published. (A `potential` above
  // names a cycle or a sink only where a path inside *G₀* reaches it within
  // the budget, and otherwise the run the budget stops — see `withinBudget`.)
  // Measured: a 70-step chain the walk reached the end of by a shorter
  // tie-break branch printed `every run? guaranteed` beside a `fail` whose
  // declaration-order run the budget stops at the 64th state.
  if (
    walk.budgetStops.length > 0 &&
    chaseEnds(walk.successors, walk.openings, bounds.maxCompletion, (i) => inG0[i] === 1).length > 0
  ) {
    return withheld(NOT_DECIDED.budget, 'budget');
  }
  return {
    value: 'guaranteed',
    sentence: `${GUARANTEED_SENTENCE}${simulator}`,
    failedClause: null,
    avoiding: null,
  };
}

/* ─────────────────────────── the recovery pattern ───────────────────────── */

/**
 * The three §3.2b refusal sentences, one per clause of the exactness gate,
 * each followed by the standing sentence for its mechanism (§2.4).
 *
 * The store sentence says *a condition the walk consulted and could not decide*
 * and NOT the plan's *an attribute with no declared value*, for the reason
 * `modalityOf`'s row 7 gives: the store clause is the shipped
 * `undeterminedGuards` predicate, which also covers `not mode` over a fully
 * valued `mode` (`trapguard-typed.sysml`), and the narrower sentence would be
 * false on the one corpus model that tells the two readings apart.
 */
const RECOVERY_REFUSED: Record<'time' | 'store' | 'budget', string> & {
  /**
   * A function of the triggers the clause failed on, because the standing
   * sentence names them: `alphabet ∖ timedLabels`, the gate's own subtraction,
   * computed at the one call site that holds the walk. Never called with
   * `[]` — the environment clause fails only when that difference is non-empty.
   */
  environment: (triggers: readonly string[]) => string;
} = {
  environment: (triggers) =>
    'inconclusive: this machine names triggers this walk offers wherever it can decide that the interpreter takes its next event, so "reachable from every configuration" would be a claim about an environment this walk has no carrier for — ' +
    environmentSentence(triggers),
  time:
    'inconclusive: this machine carries `after(n)` dwell transitions this walk takes without advancing a clock, so "reachable from every configuration" would be a claim about escapes this walk invented — ' +
    DWELL_SENTENCE,
  store:
    'inconclusive: a transition of this machine is guarded by a condition the walk consulted and could not decide, so this walk never offered an edge the model states and neither direction of this claim is made — ' +
    CLAUSE_SENTENCE.store,
  budget:
    'inconclusive: a run of this machine comes to rest where the interpreter\u2019s chase budget stops it and gets back to nothing from there, while the transitions the machine states lead on, so neither direction of this claim is made — ' +
    CLAUSE_SENTENCE.budget,
};

/**
 * How many of `cannot` sit inside a trap — the second of §3.2b's two numbers,
 * under its own question. Read off the SAME classifier and exemption order
 * `reach` applies, so the *"Of these, N form a set nothing leaves"* clause can
 * never disagree with the `verification/unrecoverable-mode` row on one machine.
 */
function trapOverlap(model: Model, walk: ExploreResult, cannot: ReadonlySet<number>): number {
  let overlap = 0;
  for (const members of classifyBottoms(model, walk, tarjanComponents(walk.successors)).traps) {
    for (const i of members) if (cannot.has(i)) overlap++;
  }
  return overlap;
}

/** The shortest number of steps from an opening into `target`, breadth-first over the relation. */
function nearestDepth(successors: readonly (readonly number[])[], openings: number, target: ReadonlySet<number>): number {
  const depth = new Int32Array(successors.length).fill(-1);
  const queue = Array.from({ length: openings }, (_, v) => v);
  for (const v of queue) depth[v] = 0;
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    if (target.has(v)) return depth[v];
    for (const w of successors[v]) {
      if (depth[w] !== -1) continue;
      depth[w] = depth[v] + 1;
      queue.push(w);
    }
  }
  // Every node the walk numbered is reachable from an opening by construction, so a
  // non-empty target the loop never met is a defect in the producer.
  throw new Error('a configuration of the walk is not reachable from its opening');
}

/**
 * `recovery` — reverse reachability to a named state (plan §3.2b): from every
 * configuration the walk reached, can the machine get back to `p`? THE ONE
 * PRODUCER OF BOTH ANSWERS, register row A7, and the arm `checkProperty`
 * dispatches to instead of the bad-prefix search.
 *
 * ONE GATE, BOTH DIRECTIONS, AND WHY. `recoverable` (∀ configuration ∃ run into
 * `p`) is monotone-INCREASING in the edge relation: every over-approximating
 * mechanism of this walk — a dwell offered without a clock, a trigger offered
 * without an environment — can invent it, so it reads `walkIsExact` like every
 * increasing claim. `not recoverable` (∃ configuration reaching no target) is an
 * absence over REVERSE reachability, monotone-DECREASING in edges, so on the
 * dwell and trigger mechanisms alone the decreasing conjunction would be a sound
 * gate for that half — but not under an UNDER-approximation: a guard the walk
 * consulted and could not decide (`trapguard.sysml`: the escape edge is absent,
 * measured `cannot 2`) removes an edge the model states and MANUFACTURES the
 * refutation, `verification/refuted` at exit 1 on a design that declares the
 * way back. A bound and a missing edge kind are the other two, and both are
 * already inside `seenWhole`. So both halves are gated on the whole of
 * `walkIsExact` and print under ONE `qualification`; a per-direction relaxation
 * would put two exhaustiveness promises on one row and re-admit the trapguard
 * refutation through the store. Nothing here reads the decreasing family, the
 * product search, or its prefix — the reflection suite pins that off the
 * source.
 *
 * THE TARGET PREDICATE IS `atomHolds`'s OWN SELECTION. A `state` atom holds
 * where the id is on the active STACK (`configStates[i].includes`), a `node`
 * atom where it is the active LEAF (`configLeaves[i] ===`) — exactly as
 * `atomHolds` reads them, so `recovery` and `absence` cannot disagree about
 * one atom inside one command. One predicate for both was the draft's error:
 * on any composite state it flips the verdict AND the exit code (measured,
 * §3.2b). `walk.reachable` is never a target predicate — it is the entry
 * cascade, and a state can be in it without being any configuration's leaf.
 * Reverse reachability is REFLEXIVE: a configuration already holding `p`
 * reaches it in zero steps.
 *
 * ORDER OF THE REFUSALS, which is the order of what is knowable: a scope this
 * pattern gives no semantics to; an atom kind the configuration graph cannot
 * observe (`trigger`, `fires`, `expression` — each with the reason its own
 * kind earns, the last byte-identical to §3.R's row 4); a walk that did not
 * see the graph whole; a relation that is not the machine's, one clause at a
 * time; THEN an empty target set, which over an exact walk is a decided
 * refutation and never `vacuous` — there is no antecedent left unopened; and
 * only then the reverse-reachability pass.
 */
function recoveryRow(
  model: Model,
  walk: ExploreResult,
  property: ResolvedProperty,
  row: Pick<PropertyVerdict, 'machine' | 'property' | 'pattern' | 'patternClass' | 'scope' | 'sentence' | 'bounds'>,
  bounds: ExploreBounds,
): PropertyVerdict {
  const atom = property.atoms.p!;
  // Every row this arm composes carries the machine's own count twice —
  // `configs` is the product-search figure elsewhere and there is no product
  // search here — an empty witness (a set is not a run), no modality (a
  // `not recoverable` is not a bad-prefix `fail`), and an open scope.
  const shape = {
    ...row,
    configs: walk.configs,
    machineConfigs: walk.configs,
    boundHit: walk.boundHit,
    unsupported: [] as readonly UnsupportedConstruct[],
    activated: true,
    witness: [] as readonly TraceStep[],
    modality: null as Modality | null,
  };
  const refused = (
    code: string,
    detail: string,
    qualification: string,
    census: Omit<RecoveryCensus, 'atomKind'>,
  ): PropertyVerdict => ({
    ...shape,
    claim: 'inconclusive',
    code,
    detail,
    exhaustive: false,
    qualification,
    recovery: { atomKind: atom.kind, ...census },
  });
  // Nothing below the two refusals that use this ran: no target set was
  // collected, so its count is `null` and not a `0` a `--json` reader would
  // take for "no configuration holds it".
  const notRead = { targetConfigs: null, cannotReach: null, bottomSccOverlap: null, refusedByGate: null };

  // (1) The scope. §3.2b gives a scope no semantics and every example is
  // `globally`; a scope is a monitor over a RUN, and this question is asked of
  // configurations. Refused rather than read as `globally`, which would decide
  // a property nobody wrote.
  if (property.scope.name !== 'globally') {
    return refused(
      MALFORMED_PROPERTY_CODE,
      `inconclusive: \`recovery\` is read over \`globally\` only — a scope selects segments of a run, and "reachable from every reachable configuration" is a question about configurations, not about the segments \`${property.scope.name}\` would select; the property was not read.`,
      'nothing was checked: this pattern reads no scope but `globally`',
      notRead,
    );
  }
  // (2) The atom-kind gate, which is part of the arm. Only `state` and `node`
  // are observed AT a configuration; the other three would leave the target
  // set empty and land on the refutation row below.
  const readsStore = atom.kind === 'expression' || (atom.kind === 'formula' && formulaReadsStore(atom.formula!));
  if (atom.kind === 'trigger' || atom.kind === 'fires' || readsStore) {
    const reason = readsStore ? STORE_ATOM_REASON : STEP_ATOM_REASON;
    return refused(
      MALFORMED_PROPERTY_CODE,
      `inconclusive: \`${atom.text}\` was not read by \`recovery\` — ${reason}`,
      'nothing was checked: this pattern reads `state` and `node` atoms only',
      notRead,
    );
  }

  // (3) The gate, computed once; and the target set, read through
  // `atomHolds`'s own selection for the kind. Recovery relaxes the gate for a
  // machine whose dwells are literal and serial; every other clause is the
  // shared gate's, unchanged.
  const gate = clockedRecoveryExactness(walkIsExact(walk, bounds), walk, bounds, model, walk.machineId);
  const id = atom.elementId!;
  const targets: number[] = [];
  for (let i = 0; i < walk.configs; i++) {
    // prettier-ignore
    const holds = atom.kind === 'formula' ? formulaHolds(atom.formula!, walk.configStates[i]) === true : atom.kind === 'state' ? walk.configStates[i].includes(id) : leafHolds(walk, i, id);
    if (holds) targets.push(i);
  }
  const withheld = {
    targetConfigs: targets.length,
    cannotReach: null,
    bottomSccOverlap: null,
    refusedByGate: gate.failedClause,
  };

  // (4) The walk did not see the graph whole. `unsupported` never reaches here
  // — `checkProperty` refused it above — so the clause is `bound` or the
  // residue, and both print the bound code.
  if (!gate.seenWhole) {
    return refused(
      walk.boundHit === 'orders' ? BEHAVIOUR_UNSUPPORTED_CODE : BOUND_EXHAUSTED_CODE,
      `inconclusive: ${walk.boundHit === 'orders' ? '' : 'bound exhausted — '}the recovery claim is not made. ${gate.sentence}; neither "reachable from every configuration" nor its complement is a claim a partial relation supports. ${boundAdvice(walk.boundHit)}`,
      gate.sentence,
      withheld,
    );
  }
  // (5) The relation is not the machine's. One switch on the gate's own
  // clause, in its own order, so two machines failing for two reasons never
  // print one sentence. The codes: the store clause files under the same code
  // `reach` and the search branch file that mechanism under; a trigger and a
  // dwell are questions this engine cannot decide HERE, the liveness refusal's
  // precedent — never `null`, which only a `vacuous` row carries today.
  switch (gate.failedClause) {
    case 'environment':
      return refused(
        BEHAVIOUR_UNSUPPORTED_CODE,
        RECOVERY_REFUSED.environment(bounds.alphabet.filter((t) => !walk.timedLabels.has(t))),
        gate.sentence,
        withheld,
      );
    case 'time':
      return refused(BEHAVIOUR_UNSUPPORTED_CODE, RECOVERY_REFUSED.time, gate.sentence, withheld);
    case 'store':
      return refused(GUARD_UNDETERMINED_CODE, RECOVERY_REFUSED.store, gate.sentence, withheld);
    // A question this engine cannot decide HERE, like a trigger or a dwell:
    // the relation is the interpreter's, and the resting point is its budget's.
    // Its own code, and not the unsupported-construct one the other two
    // share: there is no construct here the engine does not explore, and the
    // catalogue's entry for that code would say the machine was not walked.
    case 'budget':
      return refused(RECOVERY_BUDGET_CODE, RECOVERY_REFUSED.budget, gate.sentence, withheld);
    default:
      break;
  }

  const qualification =
    walk.timedTransitions.size > 0
      ? `exhaustive under ${boundsSentence(bounds)}, with each dwell a literal positive-integer tick and at most one dwell enabled per configuration`
      : `exhaustive under ${boundsSentence(bounds)}`;
  const decided = (claim: 'pass' | 'fail', code: string | null, detail: string, cannot: number, overlap: number): PropertyVerdict => ({
    ...shape,
    claim,
    code,
    detail,
    exhaustive: gate.walkIsExact,
    qualification,
    recovery: {
      atomKind: atom.kind,
      targetConfigs: targets.length,
      cannotReach: cannot,
      bottomSccOverlap: overlap,
      refusedByGate: null,
    },
  });

  // The second of §3.2b's two numbers, printed under its own question and only
  // when there is one — the same clause on both `fail` rows, so the census
  // never carries a figure the text withholds.
  const overlapClause = (overlap: number): string =>
    overlap > 0 ? ` Of these, ${overlap} form a set nothing leaves — \`reach\` reports them as \`verification/unrecoverable-mode\`.` : '';

  // (6) An empty target set over an exact walk is a decided refutation, NOT a
  // vacuity: `AG EF p` over a non-empty reachable set with no `p` anywhere is
  // false, and there is no antecedent left unopened. Two reasons a target set
  // is empty, told apart by the STACKS and not by the atom kind: the state is
  // on some stack but the leaf of none — a composite, which only the `node`
  // reading can miss, and which `reach` reports reachable (measured on the
  // composite fixture) — or it is on no stack at all, which is `reach`'s
  // `verification/unreachable-state` whichever reading asked. Branching on
  // the kind alone gave a plain unreachable leaf the composite explanation
  // under `node` and withheld the pointer that was true of it.
  if (targets.length === 0) {
    const all = new Set<number>();
    for (let i = 0; i < walk.configs; i++) all.add(i);
    const overlap = trapOverlap(model, walk, all);
    const onSomeStack = walk.configStates.some((stack) => stack.includes(id));
    const none = `so none of the ${walk.configs} configuration(s) this walk reached can reach it`;
    const where = onSomeStack
      ? `is the active leaf of no reachable configuration, ${none} — the design as written never rests in \`${atom.argument}\` itself; a composite state is on the stack inside its substates and the leaf of none, which \`state ${atom.argument}\` would read.`
      : `is on the stack of no reachable configuration, ${none} — the design as written has no way into \`${atom.argument}\` at all; \`reach\` reports it under \`verification/unreachable-state\`.`;
    return decided('fail', 'verification/refuted', `not recoverable: \`${atom.text}\` ${where}${overlapClause(overlap)}`, walk.configs, overlap);
  }

  // (7) The reverse pass, reflexive, over the retained relation.
  const canReach = reverseReachable(walk.successors, targets);
  const cannot: number[] = [];
  for (let i = 0; i < walk.configs; i++) if (!canReach.has(i)) cannot.push(i);
  if (cannot.length === 0) {
    // (8) WHERE A RUN ENDS, on a machine that names no trigger and keeps the
    // relation it states (`ExploreResult.budgetStops`). Every configuration
    // reaches `p` in that relation — but a run of the interpreter ENDS where
    // the budget stops its one chase, and gets back to nothing from there. So
    // the relation's `recoverable` is the interpreter's too only where every
    // such stop already holds `p`; where one does not, the two readings part
    // and neither is published. A refutation needs no such check: a
    // configuration that cannot reach `p` along the transitions the machine
    // states cannot in any run of it either. Measured: a three-state cycle
    // printed `recoverable` for a state the interpreter's run never enters.
    const targetSet = new Set(targets);
    if (walk.budgetStops.some((i) => !targetSet.has(i))) {
      return refused(RECOVERY_BUDGET_CODE, RECOVERY_REFUSED.budget, CLAUSE_SENTENCE.budget, {
        targetConfigs: targets.length,
        cannotReach: null,
        bottomSccOverlap: null,
        refusedByGate: 'budget',
      });
    }
    return decided(
      'pass',
      null,
      `recoverable: \`${atom.text}\` is reachable from every reachable configuration, ${qualification}${
        hasChoice(walk) ? ` — ${SIMULATOR_SENTENCE}` : ''
      }`,
      0,
      0,
    );
  }
  const cannotSet = new Set(cannot);
  const overlap = trapOverlap(model, walk, cannotSet);
  // The set is named by the STATE each configuration rests in, once per
  // state — a state is what a reader can find in the model, a configuration
  // is not. Deduplicated by the leaf's identity and not its spelling, so two
  // same-named leaves under different composites are two entries and not
  // one; spelled by their qualified names when the simple ones collide; and
  // when one state hosts more than one configuration, the count and the
  // list disagree on purpose and the row says so, so the cardinality of the
  // set can always be read against the number that introduces it.
  const leaves: ElementId[] = [];
  for (const i of cannot) {
    const states = walk.configStates[i];
    const leaf = walk.configLeaves[i] ?? states[states.length - 1];
    if (!leaves.includes(leaf)) leaves.push(leaf);
  }
  const refs = leaves.map((leaf) => stateRef(model, leaf));
  const spelt = new Map<string, number>();
  for (const ref of refs) spelt.set(ref.name, (spelt.get(ref.name) ?? 0) + 1);
  const names = refs.map((ref) => ((spelt.get(ref.name) ?? 0) > 1 ? ref.qualifiedName : ref.name));
  const resting = names.length < cannot.length ? ` (${names.length} state(s), holding the ${cannot.length} configurations between them)` : '';
  const openingLeaf = walk.configLeaves[0];
  const opening = stateRef(model, openingLeaf ?? walk.configStates[0][walk.configStates[0].length - 1]).name;
  return decided(
    'fail',
    'verification/refuted',
    `not recoverable: ${cannot.length} configuration(s) cannot reach \`${atom.text}\`: {${names.join(', ')}}${resting}; the nearest is entered in ${nearestDepth(walk.successors, walk.openings, cannotSet)} step(s) from \`${opening}\`.${overlapClause(overlap)}`,
    cannot.length,
    overlap,
  );
}

/* ─────────────────────────── the cover witness ──────────────────────────── */

/** The two warrants a `covered` row may carry, in the words the row prints. */
export const SEMANTICS_ADMITS = 'a run this semantics admits';
export const WALK_ADMITS = 'a run this WALK admits';

/**
 * The warrant of a `covered` row — register row W1, and the FIRST affirmative
 * claim this lane publishes.
 *
 * The bare wording (`SEMANTICS_ADMITS`) needs `relationIsTheMachines` OR the
 * per-step alternative: no step of the witness was taken across a transition
 * with `afterDuration` defined — tested on the step's TRANSITION RECORD and
 * never on its recorded label, which a numeric `attrs.after` step leaves
 * empty — and none crossed a transition in `undeterminedGuards`. Where that
 * disjunction fails the claim SURVIVES and the warrant is re-worded
 * (`WALK_ADMITS`, naming the mechanism the step used): a bound can hide a
 * witness and can never invent one, so this is never `inconclusive` — but the
 * walk offers every dwell without waiting it out and advances no clock, so a
 * trace across one is a trace the interpreter may never take, and saying
 * "this semantics admits" of it would be the sentence the plan bans verbatim.
 *
 * READS NO MEMBER OF THE BOUND FAMILY — not `decreasingOk`, not `seenWhole`,
 * not `searchComplete`, not `boundHit`. `test/unit/semantics.mc.patterns.test.ts`
 * asserts that by reading this function's source, and the `--max-configs d`
 * frontier case asserts it by running one.
 */
function coverWarrant(
  model: Model,
  walk: ExploreResult,
  bounds: ExploreBounds,
  leaf: ProductNode,
  steps: number,
  sentence: string,
): string {
  const undetermined = new Set(walk.undeterminedGuards.map((g) => g.transition.id));
  const crossed: string[] = [];
  let dwell = false;
  let store = false;
  // The triggers the witness consumed, leaf-first as the walk visits them and
  // reversed below into TRACE order, so the sentence names the first
  // consumption first and each trigger once.
  const consumedBackward: string[] = [];
  let index = steps;
  for (let n: ProductNode | null = leaf; n !== null && n.parent !== null; n = n.parent, index--) {
    // §2.4(a) is about an ENVIRONMENT — one that supplied the triggers this
    // trace consumed, which the sentence names. The walk also offers every
    // `after(n)` dwell as a named event (plan §2.3: "the trace is a run of NO
    // environment"), so a step whose input is a dwell label consumed nothing
    // an environment sends; `timedLabels` and the alphabet range over the same
    // relation, so the subtraction is the one `walkIsExact`'s environment
    // clause makes. Without it a machine naming no trigger at all printed a
    // sentence about the environment it lacks.
    if (n.input?.kind === 'trigger' && !walk.timedLabels.has(n.input.trigger)) {
      consumedBackward.push(n.input.trigger);
    }
    const tr = n.transition;
    if (tr === null) continue;
    const label = transitionLabel(transitionRef(model, tr));
    if (afterDuration(tr) !== undefined) {
      dwell = true;
      crossed.unshift(
        `step ${index} fires \`${triggerLabelOf(tr) || `after(${afterDuration(tr)})`}\` (${label}), a dwell this engine offers as a named event without advancing a clock`,
      );
    } else if (undetermined.has(tr.id)) {
      store = true;
      crossed.unshift(`step ${index} crosses ${label}, whose guard the walk read against a store nothing valued`);
    }
  }
  const exact = walkIsExact(walk, bounds).relationIsTheMachines;
  const bare = exact || (!dwell && !store);
  const consumed = [...new Set(consumedBackward.reverse())];
  const riders = [
    ...(consumed.length > 0 ? [environmentSentence(consumed)] : []),
    ...(dwell ? [DWELL_SENTENCE] : []),
    ...(hasChoice(walk) ? [SIMULATOR_SENTENCE] : []),
  ];
  const head = bare
    ? `covered — witness trace of ${steps} step(s), ${SEMANTICS_ADMITS}: ${sentence}`
    : `covered — witness trace of ${steps} step(s), ${WALK_ADMITS}: ${crossed.join('; ')}, so the interpreter may never take this trace. ${sentence}`;
  return [head, ...riders].join(' — ');
}

/**
 * Correction 23's exposure, counted: the unreached states, and how many of
 * them sit behind an undecided guard alone. Both numbers, because the refusal
 * sentence quotes them as a fraction: "1 of 4" is a fact a reader can check
 * against the model, where "every" was a universal nothing computed — an
 * unreached state behind a guard the walk DID decide, or behind an unguarded
 * edge from another unreached state, is not behind an undecided one.
 */
function coverCensus(
  model: Model,
  machineId: ElementId,
  walk: ExploreResult,
  property: ResolvedProperty,
): CoverCensus {
  const undetermined = new Set(walk.undeterminedGuards.map((g) => g.transition.id));
  const walkable = walkableTransitions(model, machineId);
  let unreached = 0;
  let behind = 0;
  for (const state of machineStates(model, machineId)) {
    if (walk.reachable.has(state.id)) continue;
    unreached++;
    const inbound = walkable.filter((tr) => tr.target?.[0] === state.id);
    if (inbound.length > 0 && inbound.every((tr) => undetermined.has(tr.id))) behind++;
  }
  return {
    atomKind: property.atoms.p!.kind,
    scope: property.scope.name,
    coverUnreached: unreached,
    coverUnreachedBehindUndefinedGuard: behind,
  };
}

/* ──────────────────────────────── the report ────────────────────────────── */

/**
 * A `fail` or `covered` row whose witness the interpreter does not take
 * (`replayWitness`): withheld as inconclusive rather than published on a run
 * the model's own interpreter never makes. Info, like every code that says
 * what was NOT decided — and a row under it is a defect in this engine, not
 * in the model, which the hint says.
 */
export const WITNESS_NOT_REPLAYED_CODE = 'verification/witness-not-replayed';

/** The code `--strict-vacuity` raises a vacuity row to. Declared at commit 5. */
const STRICT_VACUITY_CODE = 'verification/vacuous-property';

/** A `cover` no explored run witnessed, over a graph seen whole: a decided absence, info. */
export const NOT_COVERED_CODE = 'verification/not-covered';
/** The error `--cover-required` ADDS beside {@link NOT_COVERED_CODE} — never in place of it. */
export const COVER_REQUIRED_CODE = 'verification/cover-required';
/** A specialising machine that does not preserve the traces of its general (`./conformance`). */
export const SPECIALISATION_CODE = 'verification/specialisation-not-preserved';

/**
 * A search that found nothing over a walk no bound stopped, in which a trigger
 * the machine names was never offered (M2). Not `bound-exhausted`: no bound was
 * hit, and no flag decides it. Info, exit 2 like every undecided property.
 */
export const TRIGGER_NOT_OFFERED_CODE = 'verification/trigger-not-offered';
/**
 * A `recovery` the interpreter's chase budget withholds (M2): a run comes to
 * rest where the budget stops it and gets back to nothing from there. Not an
 * unsupported construct, and not a bound a flag raises. Info, exit 2.
 */
export const RECOVERY_BUDGET_CODE = 'verification/recovery-budget-withheld';

/** The codes this command can raise that no other part of the lane declares. */
export const PROPERTY_PATTERN_CODES: ReadonlySet<string> = new Set([
  TRIGGER_NOT_OFFERED_CODE,
  RECOVERY_BUDGET_CODE,
  MALFORMED_PROPERTY_CODE,
  UNKNOWN_ATOM_CODE,
  NOT_COVERED_CODE,
  COVER_REQUIRED_CODE,
  WITNESS_NOT_REPLAYED_CODE,
]);

/**
 * The sentence printed beside EVERY `cover` row `--cover-required` declines to
 * spend the 1 on (correction 23): the row is not `not-covered` at all but
 * `inconclusive` under `verification/guard-undetermined`, so the flag has no
 * decided absence to grade. An answer about an unbound model parameter is not
 * an answer about a design that violates something.
 *
 * COUNTED, NOT UNIVERSAL. An earlier wording said "every unreached state of
 * this cover sits behind a guard over an attribute with no declared value" —
 * a claim nothing computed: the census counts the states behind an undecided
 * guard ALONE, and a machine with an unreached state behind a guard the walk
 * did decide (`k : Integer = 4` under `if k == 3`), or behind an unguarded
 * edge out of another unreached state, printed that universal falsely. The
 * sentence now quotes the census as a fraction the reader can check against
 * the model, and prints on every withheld cover — a census of 0 is a fact
 * about the model too, and the flag declined on that row all the same.
 */
export function coverRequiredRefusal(census: CoverCensus): string {
  const { coverUnreached: unreached, coverUnreachedBehindUndefinedGuard: behind } = census;
  const states =
    unreached === 0
      ? 'no state of this machine is unreached'
      : `${behind} of its ${unreached} unreached state(s) sit${behind === 1 ? 's' : ''} behind a guard over an attribute with no declared value, on which the walk took no edge`;
  return `--cover-required not applied: this cover is inconclusive under verification/guard-undetermined, not \`not covered\`, so there is no decided absence to spend the 1 on — ${states} — exit 2, not 1`;
}

/** The six counts a `check-behaviour` run reports. */
export type BehaviourCounts = BehaviourReport['counts'];

/**
 * §2.2's arithmetic: the exit code a set of counts adds up to.
 *
 * A word counted in none of the six buckets would fall through this ternary to
 * exit 0 — a green run that decided nothing — which is why the suite asserts
 * the buckets sum to `rows.length`. Exported so the page, which recounts the
 * words after demoting a row, applies the terminal's arithmetic and not a copy.
 */
export function exitCodeOf(
  counts: BehaviourCounts,
  rowCount: number,
  coverRequired: boolean,
): 0 | 1 | 2 {
  return counts.failed > 0
    ? 1
    : coverRequired && counts.notCovered > 0
      ? 1
      : counts.vacuous > 0 || counts.inconclusive > 0 || counts.notCovered > 0 || rowCount === 0
        ? 2
        : 0;
}

/**
 * Does this behaviour pattern hold on every reachable configuration, and can
 * this design reach the situation I name (plan §3.8, model-checking plan §3.1,
 * §3.2b — `recovery` asks the second question of EVERY configuration)?
 *
 * It JUDGES, which is why it carries an exit code where `reachReport` does not:
 * a property is a claim somebody wrote into a file, and a claim that fails is a
 * finding about the model. The arithmetic is §2's, over six words — `fail` is
 * 1, `vacuous`, `inconclusive` and `not-covered` are 2, `covered` and `pass`
 * are both discharged, a run with NOTHING to decide is 2 as well, because exit
 * 0 says every property was shown to hold and a model that states none has
 * been shown nothing — and `--cover-required` moves `not-covered` to 1 without
 * touching the word.
 */
export function behaviourReport(model: Model, opts: BehaviourOptions): BehaviourReport {
  if (hasOtherNames(model)) return inItsNames(model, behaviourReport, opts);
  model = pathValuesNested(model);
  const { machineId, pattern, strictVacuity = false, coverRequired = false, conformance = false, ...explore } = opts;
  const machineEl = model.get(machineId);
  const machine: (StateRef & { eClass: string }) | null = machineEl
    ? { ...stateRef(model, machineId), eClass: machineEl.eClass }
    : null;

  const texts: PropertyText[] = [...propertiesOf(model, machineId)];
  const rows: PropertyVerdict[] = [];
  const bounds: ExploreBounds = {
    maxConfigs: Math.max(1, explore.maxConfigs ?? DEFAULT_MAX_CONFIGS),
    maxDepth: Math.max(0, explore.maxDepth ?? DEFAULT_MAX_DEPTH),
    maxCompletion: Math.max(0, explore.maxCompletion ?? MAX_COMPLETION),
    alphabet: machineAlphabet(model, machineId),
  };
  // `pattern !== undefined` ALONE. An empty or all-blank value — a CI line
  // whose shell variable expanded to nothing — used to be dropped here, and the
  // run then reported on the carriers alone and looked like a clean sweep, or
  // said "none was given" about a flag that was. `parsePropertyText` already
  // refuses it with the right words ("no fields at all"), so it lands as a
  // refused row like every other unreadable spelling.
  if (pattern !== undefined) {
    const parsed = parsePropertyText(pattern, 'flag');
    if (parsed.ok) texts.push(parsed.text);
    else {
      // A `--pattern` this tool cannot read is reported as a ROW rather than
      // thrown away: it is inconclusive, it exits 2, and the reader sees which
      // of their properties was not checked. Silence here would be a run that
      // reported on the carriers alone and looked like a clean sweep.
      rows.push(
        refusedRow(
          machine ?? { id: machineId, name: '', qualifiedName: machineId, eClass: '' },
          {
            pattern: pattern.trim(),
            scope: '',
            source: 'flag',
            carrier: null,
          },
          { code: MALFORMED_PROPERTY_CODE, detail: parsed.detail, candidates: [] },
          bounds,
        ),
      );
    }
  }
  const only = onlyWhile(model, machineId);
  for (const text of texts) {
    const row = checkProperty(model, machineId, text, explore);
    rows.push(only === '' ? row : { ...row, qualification: `${row.qualification}${only}` });
  }
  // Each instance that redefines a value the machine's guards read checks the same properties over its own values
  // (`instanceContextsOf`, as `reach` walks it); a row is added where its verdict is not the definition's.
  const fenced: Array<Omit<Diagnostic, 'id' | 'ruleId' | 'source'>> = [];
  if (machine !== null && machineEl !== undefined) {
    const first = rows.length - texts.length;
    const own = rows.slice(first);
    const asked = texts.map((t) => [t.p, t.q, t.r, t.s].filter((x) => x !== undefined));
    /** Of each property, the instances where it comes to the same or cannot be asked. */
    const seen = texts.map(() => new Set<ElementId>());
    for (const c of instanceContextsOf(model, machineEl, asked.flat())) {
      const where = model.qualifiedName(c.holder.id) || c.holder.id;
      if (c.refusal !== undefined) {
        fenced.push({
          severity: 'info',
          message: `\`${machine.qualifiedName}\` is not checked in \`${where}\`: ${c.refusal}`,
          elementId: c.holder.id,
          elementName: where,
          code: BEHAVIOUR_UNSUPPORTED_CODE,
          hint: 'Nothing is claimed of this machine in that instance: its values contradict each other, so no verdict over them is a reading of the model.',
        });
        for (const s of seen) s.add(c.holder.id);
        continue;
      }
      inInstance({ owner: c.owner, instance: c.holder.id }, () => {
        texts.forEach((text, k) => {
          const row = checkProperty(model, machineId, text, explore);
          const base = own[k];
          if (base !== undefined && base.claim === row.claim && base.code === row.code) {
            seen[k]!.add(c.holder.id);
            return;
          }
          rows.push({ ...row, machine: { ...row.machine, qualifiedName: `${row.machine.qualifiedName} in ${where}` } });
        });
      });
    }
    own.forEach((row, k) => {
      const note = row.claim === 'inconclusive' ? '' : givenAnew(model, machineEl, seen[k]!, asked[k]!);
      if (note !== '') rows[first + k] = { ...row, qualification: `${row.qualification}${note}`, detail: `${row.detail.replace(/\.$/, '')}${note}.` };
    });
  }
  if (conformance && machine !== null) {
    const verdict = conformanceVerdict(model, machineId, machine, bounds, explore);
    if (verdict !== null) rows.push(verdict);
  }

  const counts = {
    passed: rows.filter((r) => r.claim === 'pass').length,
    failed: rows.filter((r) => r.claim === 'fail').length,
    vacuous: rows.filter((r) => r.claim === 'vacuous').length,
    inconclusive: rows.filter((r) => r.claim === 'inconclusive').length,
    covered: rows.filter((r) => r.claim === 'covered').length,
    notCovered: rows.filter((r) => r.claim === 'not-covered').length,
  };
  // §2.2's arithmetic, in one place so the page applies the same one.
  const exitCode = exitCodeOf(counts, rows.length, coverRequired);

  const findings: Array<Omit<Diagnostic, 'id' | 'ruleId' | 'source'>> = [...fenced];
  for (const row of rows) {
    if (row.claim === 'vacuous') {
      // Without the flag a vacuity is a ROW and not a finding — visible in the
      // report and in the exit code, and easy to scroll past, which is exactly
      // what `--strict-vacuity` exists to change (§2). With it, one error.
      if (!strictVacuity) continue;
      findings.push({
        severity: 'error',
        message: `\`${row.machine.qualifiedName}\`: ${row.sentence} — ${row.detail}`,
        elementId: row.machine.id,
        elementName: row.machine.qualifiedName,
        code: STRICT_VACUITY_CODE,
        hint: 'The flag changes the code and the severity and NOTHING else: the claim stays `vacuous`, the row stays undecided, and the run exits 2 exactly as it does without the flag. Fix the antecedent so the property stands on something that can happen.',
      });
      continue;
    }
    if (row.claim === 'not-covered' && coverRequired) {
      // THE DEDICATED BRANCH, mirroring `--strict-vacuity`'s above in shape
      // and NOT in its `continue`. The generic push below derives severity
      // from the CLAIM, and a `not-covered` row is not `fail` — so this code,
      // catalogued `error`, would otherwise be emitted `info`. And the flagged
      // run must still emit the `verification/not-covered` info finding the
      // plain run emits (§2.2): the two runs differ by this added error and
      // the exit code, and by nothing else. A `continue` here drops the info
      // row, which is exactly the substitution shape the plan forbids.
      findings.push({
        severity: 'error',
        message: `\`${row.machine.qualifiedName}\`: ${row.sentence} — ${row.detail}`,
        elementId: row.machine.id,
        elementName: row.machine.qualifiedName,
        code: COVER_REQUIRED_CODE,
        hint: 'The flag spends the 1 and changes NOTHING else: the claim stays `not-covered`, the row stays a decided absence, and `verification/not-covered` is still filed beside this. A missing behaviour is a defect only because you said so with the flag — add the run the cover asks for, or drop the flag and read the row as the answer it is.',
      });
    }
    if (row.code === null) continue;
    findings.push({
      // Severity is a property of the CODE, read off the same sets the
      // catalogue guard compares — never a per-branch override. `fail` rows
      // are the lane's one refutation; a `BEHAVIOUR_WARNING_CODES` member is a
      // finding about the MODEL (a guard nothing valued); everything else says
      // what was not decided.
      severity: row.claim === 'fail' ? 'error' : BEHAVIOUR_WARNING_CODES.has(row.code) ? 'warning' : 'info',
      message: `\`${row.machine.qualifiedName}\`: ${row.sentence} — ${row.detail}`,
      elementId: row.machine.id,
      elementName: row.machine.qualifiedName,
      code: row.code,
      hint:
        row.claim === 'fail' && row.patternClass === 'branching' && row.recovery?.targetConfigs === 0
          ? // The empty-target refutation names no configuration and counts
            // no steps — there is no nearest one — so the hint that promised
            // both would point at text the row does not carry.
            'No configuration this walk reached holds the state the property names, so every one of them is on the list and there is no nearest one to count steps to. The row says which of two things that is: a state the design has no way into, or a composite the `node` reading never rests in and the `state` reading would find. Add the way in, or name the reading that matches the state.'
          : row.claim === 'fail' && row.patternClass === 'branching'
          ? // A `recovery` refutation is a SET, not a run: there is no trace
            // to read, and the hint that sends a reader to one would send
            // them to an empty block.
            'Read the set: each configuration named cannot reach the state the property names, over the relation this machine states, and the nearest of them is entered in the number of steps given. Where `reach` reports part of it as `verification/unrecoverable-mode`, that is the same set seen from the other side. Add the way back the design is missing, or name a state that is reachable from there.'
          : row.claim === 'fail'
          ? 'Read the witness trace: it is a run this semantics admits, printed step by step with the atoms that hold at each one. The simulator may never take it — that is what makes it worth printing.'
          : row.claim === 'not-covered'
            ? // The "pass `--cover-required`" clause is printed on a flagged run
              // too, where it is advice about a flag already given. That is the
              // cost of §2.2's rule that the info finding is BYTE-IDENTICAL
              // between a flagged and a plain run, and the rule wins: the
              // error row beside it is what says the flag was applied.
              'This row IS decided: over a graph the walk saw whole, no run enters the situation the cover names. It is a missing behaviour and not a violated requirement, so it exits 2 — pass `--cover-required` to make it exit 1, which adds `verification/cover-required` and changes no word above.'
            : row.code === WITNESS_NOT_REPLAYED_CODE
              ? 'Nothing is claimed about this property, and nothing here is a defect in the model: the search and the interpreter disagree about one run, which is a defect in this engine. The row names the step where the two parted and what the interpreter does there instead; the Simulation tab takes the first declared transition at a tie, so it cannot follow a witness that took another branch of one. Report the model.'
              : 'Nothing is claimed about this property. A row that says what was not decided is the one thing a silence could never say.',
    });
  }
  // THE MACHINE'S COMPLETION LIVELOCKS, filed beside the properties — once per
  // cycle, in `reach`'s words (`livelockFinding`), and AFTER every property's
  // finding so each of those keeps its position. A warning about the machine
  // and not a verdict on any property: it moves no count and no exit code, so
  // a property that passes over a machine that never comes to rest still
  // passes, and the run says beside it that the machine never comes to rest.
  // Read off the walk `reach` takes — the one each property above was decided
  // over, which `exploreMachine` keeps per model revision, so filing them
  // walks the machine again only where no property did. A WITHHELD row is
  // filed too, as `verification/completion-livelock-withheld` (info) after the
  // published ones: `reach` prints it as a `withheld` line, which carries no
  // code, and a command that files findings has to say what it declined to
  // say. A lone definition is no machine, and has none to file.
  // The properties a general machine carries are checked on it, and said so here.
  for (const b of machineRegion(model, machineId).bases) {
    const k = propertiesOf(model, b).length;
    if (k === 0 || machine === null) continue;
    findings.push({
      severity: 'info',
      message:
        `\`${machine.qualifiedName}\`: ${k} propert${k === 1 ? 'y' : 'ies'} of \`${model.qualifiedName(b) || b}\` not checked in \`${machine.qualifiedName}\`.`,
      elementId: machine.id,
      elementName: machine.qualifiedName,
      code: BEHAVIOUR_UNSUPPORTED_CODE,
      hint: 'A property a general machine carries is checked on that machine, which this walk reads alone; check it there.',
    });
  }
  if (machine !== null && machineEl !== undefined && !isLoneDefinition(model, machineEl)) {
    const walk = exploreMachine(model, machineId, explore);
    const { livelocks, withheld } = livelocksOf(model, walk);
    for (const l of livelocks) findings.push(livelockFinding(machine, l, walk.bounds));
    for (const l of withheld) findings.push(livelockWithheldFinding(machine, l));
  }

  return {
    machine,
    ...(machineEl !== undefined && machine !== null ? noEntryNote(model, machineEl) : {}),
    ...withAnswers('check-behaviour', 'properties', rows, answerOfProperty),
    profile: SEMANTIC_PROFILE,
    counts,
    strictVacuity,
    coverRequired,
    exitCode,
    diagnostics: findings.map((d, i) => ({
      id: `verification#${i}`,
      ruleId: 'verification',
      source: 'verification',
      ...d,
    })),
  };
}

/**
 * The conformance row of a specialising machine (`./conformance`), or `null` where it specialises nothing. A row of
 * the same shape as a property's, so it prints, counts and exits like one: `pass` and `inconclusive` as they are,
 * `fail` under {@link SPECIALISATION_CODE} with the trace of the general machine the specialising one cannot follow.
 */
export function conformanceVerdict(
  model: Model,
  machineId: ElementId,
  machine: StateRef & { eClass: string },
  bounds: ExploreBounds,
  opts: ExploreOptions = {},
): PropertyVerdict | null {
  const out = checkConformance(model, machineId, opts);
  if (out.kind === 'none') return null;
  const g = stateRef(model, out.general);
  const alpha = `{${out.alphabet.join(', ') || 'no event'}}`;
  const sentence = `\`${machine.qualifiedName}\` preserves the \`${g.qualifiedName}\` traces over alphabet ${alpha}`;
  const read =
    'Compared: the active states and the event labels of every run of the general machine against the walk of the specialising one, ' +
    'restricted to the general machine\u2019s events, and the actions each step performs (effects, entry/do/exit) as text; stores are not compared, and nothing here claims the specialising machine refines the general or says anything about what it adds.';
  const base = {
    machine,
    property: { pattern: 'conformance', scope: '', source: 'flag', carrier: null } as PropertyText,
    pattern: null,
    patternClass: null,
    scope: null,
    sentence,
    activated: true,
    bounds,
    boundHit: 'none' as BoundHit,
    unsupported: [] as readonly UnsupportedConstruct[],
    modality: null,
  };
  if (out.kind === 'inconclusive') {
    return {
      ...base,
      claim: 'inconclusive',
      code: out.bound ? BOUND_EXHAUSTED_CODE : BEHAVIOUR_UNSUPPORTED_CODE,
      detail: `inconclusive: ${out.reason}. Nothing is claimed about whether \`${machine.qualifiedName}\` preserves the traces of \`${g.qualifiedName}\`.`,
      configs: 0,
      machineConfigs: 0,
      exhaustive: false,
      qualification: 'nothing was decided: no conformance is claimed',
      witness: [],
    };
  }
  if (out.kind === 'pass') {
    return {
      ...base,
      claim: 'pass',
      code: null,
      detail: `pass \u2014 every run of \`${g.qualifiedName}\` (${out.yConfigs} configuration(s)) over ${alpha} is a run \`${machine.qualifiedName}\` (${out.xConfigs} configuration(s)) can follow, over both walks seen whole. ${read}`,
      configs: out.pairs,
      machineConfigs: out.xConfigs,
      exhaustive: true,
      qualification: `exhaustive under ${boundsSentence(bounds)}`,
      witness: [],
    };
  }
  const witness: TraceStep[] = out.witness.map((s, index) => ({
    index,
    event: s.event,
    transition: null,
    leaf: s.leaf === null ? null : stateRef(model, s.leaf),
    stack: s.stack.map((id) => stateRef(model, id)),
    holds: [],
  }));
  const events = out.witness.filter((s) => s.event !== '-' && s.event !== '').map((s) => `\`${s.event}\``);
  return {
    ...base,
    claim: 'fail',
    code: SPECIALISATION_CODE,
    detail:
      `fail \u2014 witness trace of ${witness.length - 1} step(s) of \`${g.qualifiedName}\` that \`${machine.qualifiedName}\` cannot follow` +
      (events.length > 0 ? ` (events ${events.join(', ')})` : '') +
      (out.actionReason !== undefined
        ? `: ${out.actionReason}, though it stands in the same states. ${read}`
        : `: the last step goes to \`${witness[witness.length - 1].leaf?.qualifiedName ?? 'no active state'}\` in the general machine and no step of the specialising one under the same label stands in the same states. ${read}`),
    configs: out.witness.length,
    machineConfigs: out.xWalk.configs,
    exhaustive: true,
    qualification: `exhaustive under ${boundsSentence(bounds)}`,
    witness,
  };
}

/** One witness step as a line a person reads. */
export function traceLine(step: TraceStep): string {
  const head = `${String(step.index).padStart(2, ' ')}  `;
  const event =
    step.index === 0 ? 'start' : step.event === '' ? 'completion' : `on \`${step.event}\``;
  const via = step.transition === null ? '' : ` ${transitionLabel(step.transition)}`;
  const where = step.leaf === null ? '(no active state)' : step.leaf.qualifiedName;
  const holds = step.holds.length > 0 ? `  [holds ${step.holds.join(', ')}]` : '';
  return `${head}${event}${via} → ${where}${holds}`;
}
