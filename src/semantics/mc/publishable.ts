/**
 * May this absence be stated? — one predicate for the decreasing side, one gate
 * for the increasing one, and the two registers of what this lane claims
 * (plan `docs/06-model-checking-implementation-plan.md` §2.3).
 *
 * WHY THIS FILE EXISTS. The rule that governs every absence claim used to live
 * twice: a local `const publishable` in `reachOne` (`./explore`) and a local
 * `const exhaustive` in `checkProperty` (`./patterns`), each carrying a comment
 * saying the other must not be deleted alone. They DID drift apart for exactly
 * one commit — `reach` withholding its lists over an undetermined guard while
 * `check-behaviour` printed `pass` over the same machine — and the repair was to
 * read the same fields off the same walk. Two readers were survivable; the
 * verification lane adds five more, so the conjunction is lifted here and both
 * shipped readers now call it. Its two remaining producers —
 * `timedTransitions` and `timedLabels` — arrived with the commit that retains
 * the successor relation, so `ExploreResult` satisfies {@link ExactnessWalk}
 * structurally and `walkIsExact` is called on a real walk.
 *
 * THE INCREASING GATE IS WIRED, AND EXACTLY ONE PUBLISHED CLAIM READS IT.
 * `reachOne` (`./explore`) evaluates it on every machine it walks, records the
 * answer — with the four clause figures beside it — in the exactness CENSUS,
 * and gates ONE field on it: the trap list (register row A6, and its rider W2).
 * Every other verdict, list, count and sentence that ships reads `decreasingOk`
 * and nothing else, which is what keeps a machine carrying a dwell from losing
 * a sound `verification/unreachable-state` finding the day the gate arrived —
 * and the trap list reads `walkIsExact` and nothing looser, which is what
 * keeps the same machine from being told *no trap* over an escape the walk
 * supplied itself. The census exists so that the features which will read the
 * gate next can be retired on a measured number rather than on a memory.
 *
 * WHY THERE ARE TWO CONJUNCTIONS AND NOT ONE. Publishability is not one
 * property, and a single `ok` would have shipped a regression on behaviour that
 * already works. The claims `reach` and `check-behaviour` publish today —
 * a state nobody enters, a transition nobody fires, a `pass`, a `vacuous` — are
 * monotone-DECREASING in the edge relation: add an edge and each of those lists
 * can only shrink, so an engine that offers MORE edges than the machine grants
 * cannot invent one of them. They read {@link Publishability.decreasingOk},
 * which is their shipped conjunction and nothing more.
 *
 * The claims the lane is about to add run the other way. *"Nothing this walk
 * found is inescapable"*, *"every reachable configuration can get back to
 * `standby`"*, *"no fair cycle"* — each of those gets EASIER to state as edges
 * are added, so the same over-approximation that keeps the first set honest
 * falsifies the second. Those read {@link Exactness.walkIsExact}, which asks a
 * different question: is the relation this walk retained the relation the
 * machine states? Wiring an increasing claim to `decreasingOk`, or a witness to
 * a bound, is what {@link ABSENCE_CLAIMS} and {@link WITNESS_CLAIMS} turn from a
 * review comment into a red test.
 *
 * WHAT THE GATE DOES NOT COVER, AND WHERE THAT HALF IS ANSWERED. `walkIsExact`
 * asks *every edge the machine has was retained, and every edge retained is one
 * the machine has*. The second direction is answered OFF THE MODEL by
 * `edgeCensus` (`./explore`): an edge-bearing element nobody accounted for lands
 * in the census's `unaccounted` bucket, which refuses the machine outright — so
 * {@link Exactness.seenWhole} is already false and no absence is published over
 * it. That is why this file carries no clause for it, and why a sixth edge kind
 * costs no register row: the census catches it without having been told what to
 * look for. The clauses below are the other direction, and they are all of
 * one kind — an edge that IS in the relation but whose AVAILABILITY at a
 * configuration the walk gets wrong. The fourth, the chase budget, joined the
 * first three when the walk began to follow the budget the interpreter runs
 * under (`./explore`, the note above `exploreMachine`).
 */

import type { ElementId, Model } from '@core/index';
import type { BoundHit } from './explore';
import { dwellTicks, isDwellLabel, isParallelState, machineRegion, triggerLabelOf } from './config';

/* ══════════════════════ the decreasing side ══════════════════════ */

/**
 * What {@link publishabilityOf} reads out of a walk.
 *
 * Structural rather than `ExploreResult`, for one reason: this predicate is
 * also handed the product-search result in `checkProperty`, and a test that
 * wants to exercise one clause should not have to fabricate thirteen fields.
 * Every `ExploreResult` satisfies it.
 */
export interface PublishabilityWalk {
  readonly exhaustive: boolean;
  /** An order of the regions of a parallel state the walk does not follow, and why. */
  readonly ordersUnread?: string;
  readonly bounds: { readonly alphabet: readonly string[] };
  /** The events actually offered — a bound can stop the walk before some are. */
  readonly offered: ReadonlySet<string>;
  readonly unsupported: readonly unknown[];
  readonly undeterminedGuards: readonly unknown[];
}

/**
 * The five conditions a monotone-DECREASING absence claim is published under.
 *
 * There is deliberately no bare `ok`. A single boolean cannot express a
 * per-claim requirement, and the one that was drafted would have flipped
 * `publishable` false on any machine carrying a dwell transition — emptying a
 * sound `verification/unreachable-state` finding out of a shipped command and
 * printing *"a trigger the machine names was never offered"* on a walk that
 * offered every one of them.
 */
export interface Publishability {
  /** `walk.exhaustive` — the walk finished inside every bound. */
  readonly exhaustive: boolean;
  /**
   * Every named trigger was actually offered.
   *
   * DEFENSIVE, and both shipped readers keep it for the same reason:
   * `exploreMachine` offers the whole alphabet wherever it can decide that the
   * interpreter takes its next event — where no completion transition is due,
   * or where the chase budget is spent — and every chase a finished walk
   * follows ends at such a place unless a completion guard there was left
   * undecided, which `guardsDetermined` refuses on its own. So this holds
   * wherever the other conjuncts do, and can only go false if that changes. A
   * walk that started filtering the triggers it offers at those places would
   * silently narrow what "unreachable" means.
   */
  readonly alphabetOffered: boolean;
  /** `walk.unsupported.length === 0` — no construct this engine refuses. */
  readonly supported: boolean;
  /**
   * `walk.undeterminedGuards.length === 0` — no transition guard was consulted
   * and left undecided.
   *
   * TRANSCRIBED AS THAT EXPRESSION AND NOTHING ELSE. *"No declared value for a
   * feature the guard reads"* is STRICTLY NARROWER: `'undetermined'` also covers
   * a non-boolean operand under `not`/`and`/`or`, a mixed-type comparison and
   * non-finite arithmetic, so `not mode` over a fully valued `mode` is
   * undetermined while `mode` itself is decided. A narrower copy would regress a
   * withholding that already ships, on a walk no model in this tree can yet
   * exhibit: `test/fixtures/verification/models/guard-undetermined.sysml`
   * (`c929278`) is the ONE corpus model carrying guards, and its undecided row
   * has a non-empty `unresolved`, so both readings agree on it. The model that
   * separates them — `not mode` over a fully valued `mode` — arrives with
   * commit 2's `trapguard-typed.sysml`; until then the only thing that tells the
   * two apart is the synthetic row in this module's own test.
   */
  readonly guardsDetermined: boolean;
  /**
   * `found.boundHit === 'none'`. PRODUCT SEARCH ONLY.
   *
   * On a walk-only claim no search ran, there is no `found`, and this field is
   * ABSENT — never `false`, which would print "bound exhausted" about a bound
   * nobody hit.
   */
  readonly searchComplete?: boolean;
  /**
   * The conjunction over the fields present. What a monotone-decreasing claim
   * asks for, and the only thing the claims that ship today read.
   */
  readonly decreasingOk: boolean;
  /**
   * Why publication is or is not allowed, in one line.
   *
   * UNREAD TODAY, AND NOT A TRANSCRIPTION OF ANY SHIPPED ROW. `reachOne` still
   * composes its own `qualification` from `boundsSentence`/`boundSentence`, and
   * its four branches do not share one template — the `exhaustive` branch
   * carries no reason tail at all and the unsupported branch carries no
   * `under <bounds>` — so a reader must not build a row out of this field
   * expecting it to reproduce one. It is the REASON half only. The two
   * byte-identical copies of `boundsSentence` ARE collapsed now — one
   * definition in `./explore`, imported by `./patterns` — but that only removes
   * the obstacle: the four branches still do not share a template, so wiring
   * this field would move a published sentence in a way no reader asked for,
   * and the shape a row would need is not the shape this field has.
   */
  readonly sentence: string;
}

/** That the walk does not follow every order of the regions, and why not. */
export const ordersSentence = (why: string): string =>
  `the regions of a parallel state are performed in no order (SysML v2 §7.18.1), and not every one was followed: ${why}`;

/** The decreasing conjunction, in one place, for every reader of it. */
export function publishabilityOf(
  walk: PublishabilityWalk,
  /**
   * The product search, when there was one. `checkProperty` passes its `found`;
   * a walk-only claim passes nothing and gets no `searchComplete` field.
   */
  search?: { readonly boundHit: BoundHit },
): Publishability {
  const exhaustive = walk.exhaustive;
  const alphabetOffered = walk.bounds.alphabet.every((t) => walk.offered.has(t));
  const supported = walk.unsupported.length === 0;
  const guardsDetermined = walk.undeterminedGuards.length === 0;
  const searchComplete = search === undefined ? undefined : search.boundHit === 'none';
  const decreasingOk =
    exhaustive && alphabetOffered && supported && guardsDetermined && (searchComplete ?? true);

  // The branch ORDER is the shipped one, read off `reachOne`'s qualification:
  // an unsupported construct outranks an undecided guard, which outranks a
  // bound, and the alphabet is only ever named when no bound was hit — a reader
  // shown "a trigger was never offered" after a bound would raise the wrong
  // thing.
  const sentence = !supported
    ? 'a construct this engine does not explore was found, so no figure below is a claim of absence'
    : !guardsDetermined
      ? 'a guard the walk consulted decided nothing, so an edge the model states may be missing'
      : !exhaustive
        ? walk.ordersUnread !== undefined
          ? ordersSentence(walk.ordersUnread)
          : 'the walk did not finish, so an absence list would be a lower bound'
        : searchComplete === false
          ? 'the product search did not finish, so no bad prefix having been found is not the absence of one'
          : !alphabetOffered
            ? 'a trigger the machine names was never offered'
            : 'the walk saw the whole configuration graph its own step relation admits';

  return {
    exhaustive,
    alphabetOffered,
    supported,
    guardsDetermined,
    ...(searchComplete === undefined ? {} : { searchComplete }),
    decreasingOk,
    sentence,
  };
}

/* ══════════════════════ the increasing side ══════════════════════ */

/**
 * Which clause of {@link Exactness} failed, for the `inconclusive` sentence.
 *
 * Exactly one is reported, in the order {@link walkIsExact} evaluates them, so
 * two machines that fail for two reasons never print the same sentence.
 */
export type FailedClause = 'bound' | 'unsupported' | 'environment' | 'time' | 'store' | 'budget' | null;

/**
 * What {@link walkIsExact} reads out of a walk.
 *
 * EVERY `ExploreResult` SATISFIES THIS. `timedTransitions` and `timedLabels`
 * ship with the commit that retains the successor relation, so
 * `walkIsExact(walk, walk.bounds)` on a real walk is a call this tree makes.
 * The argument stays STRUCTURAL for the same reason
 * {@link PublishabilityWalk}'s does: `checkProperty` (`./patterns`) hands the
 * predicate the PRODUCT-SEARCH result, which is not an `ExploreResult`, and a
 * test exercising one clause should not have to fabricate every other field.
 */
export interface ExactnessWalk extends PublishabilityWalk {
  readonly boundHit: BoundHit;
  /**
   * Every walkable transition of this machine for which `afterDuration` is
   * defined — a numeric `attrs.after` OR an `after(n)` trigger string.
   *
   * THE TRANSITION SET, NOT AN ALPHABET SUBSET, and the difference is the whole
   * of clause (b): a transition carrying only `attrs.after` is a completion
   * transition, contributes no label at all, and a clause scoped to alphabet
   * contributors reads empty on a machine every edge of which is a dwell.
   */
  readonly timedTransitions: ReadonlySet<ElementId>;
  /**
   * The dwell labels that reached the alphabet. GATES NOTHING. Its only reader
   * is the `alphabet ∖ timedLabels` subtraction that decides whether a non-empty
   * alphabet is real triggers or all dwells — so its producer must range over
   * the SAME relation the alphabet does (`regionTransitions`), which is a WIDER
   * one than {@link ExactnessWalk.timedTransitions}'. A producer scoped to the
   * narrower set leaves an off-stack dwell's label in the difference, and
   * {@link walkIsExact} then names the environment clause on a machine whose
   * every trigger is a dwell.
   */
  readonly timedLabels: ReadonlySet<string>;
  /**
   * Configurations where the interpreter's chase budget was spent with a
   * completion transition still due, on a walk that carries the chase position
   * (`ExploreResult.chaseStops`). Optional, and absent read as 0, so a
   * structural walk a test builds need not name it.
   */
  readonly chaseStops?: number;
}

/**
 * THE GATE FOR THE WHOLE INCREASING SIDE. One predicate, two named halves.
 *
 * Read {@link Exactness.walkIsExact} from an increasing absence claim; read
 * {@link Exactness.relationIsTheMachines} from an EXISTENTIAL witness — a bound
 * can hide such a witness and can never invent one; read `walkIsExact` again
 * from a MAXIMALITY witness (*this cycle has no exit*, *this run has no
 * successor*), which a bound and an undecided guard both manufacture. Nothing on
 * the increasing side reads anything else from this family, and the register's
 * `kind` column is what selects between the two readings.
 */
export interface Exactness {
  /**
   * The walk saw the graph whole: `exhaustive` ∧ `boundHit === 'none'` ∧ nothing
   * unsupported.
   *
   * Both conjuncts of the first are stated because neither implies the other:
   * the unsupported early return sets `exhaustive: false` with
   * `boundHit: 'none'`, and a bound sets `boundHit` before it continues. The
   * `unsupported` conjunct is also where the ELEMENT-SET half of exactness is
   * enforced — an `unaccounted` census row refuses the machine, so a missing
   * edge KIND falsifies this field without a clause of its own.
   */
  readonly seenWhole: boolean;
  /**
   * THE PROPERTY: every edge the machine has was retained, and every edge
   * retained is one the machine has. The four clauses below are how the second
   * direction is checked — not what it means — and they are all of one kind, an
   * edge that IS in the relation but whose availability at a configuration the
   * walk gets wrong:
   *
   *  • (b) no dwell — `timedTransitions` is empty. The walk offers the edge
   *    without waiting out its dwell and advances no clock, so a run that takes
   *    it is a run of no environment.
   *  • (c) no named trigger — `bounds.alphabet` is empty. This engine has no
   *    carrier for *which triggers can the environment actually supply*, so the
   *    only alphabet it can be exact over is the empty one.
   *  • (d) no undecided guard — `undeterminedGuards` is empty, read as the
   *    shipped predicate and not as a narrower "no declared value".
   *  • (e) no chase stopped by its budget — `chaseStops` is 0. Where the
   *    interpreter's 64-step budget is spent with a completion transition
   *    still due, the walk follows the interpreter and does not fire it: the
   *    relation holds a resting point the BUDGET makes, and not the edge the
   *    machine states there. (A machine that names no trigger keeps the
   *    relation it states instead, and fails no clause for it: there the two
   *    claims read over where a run ends check `budgetStops` themselves —
   *    `./patterns`, `modalityOf` and `recoveryRow`.)
   */
  readonly relationIsTheMachines: boolean;
  /** Both halves. The name every register cell and verdict row reads. */
  readonly walkIsExact: boolean;
  /** Which clause failed. `null` exactly when {@link walkIsExact} holds. */
  readonly failedClause: FailedClause;
  /** The one-line reason, printed beside every claim this gate withholds. */
  readonly sentence: string;
}

/**
 * What each failed clause says to a reader, once, so no two spell it alike.
 *
 * EXPORTED because one of them is printed by a claim that does not read this
 * gate at all: A0's `otherwise` cell is *the row is withheld and the store
 * sentence prints in its place*, and `reachOne` withholds a deadlock row on the
 * per-configuration conjunct rather than on `walkIsExact`. The sentence is the
 * same sentence either way — an edge the model states is absent from the
 * relation — and a second copy of it in `./explore` is the two-copies defect
 * this file exists to stop.
 */
export const CLAUSE_SENTENCE: Record<Exclude<FailedClause, null>, string> = {
  bound: 'the walk stopped at a bound, so an edge it never followed is missing from the relation',
  unsupported:
    'the walk did not run: a construct this engine does not explore was found, and an unexplored graph holds nothing',
  environment:
    'the walk offers every trigger the machine names wherever it can decide that the interpreter takes its next event, and nothing here establishes that an environment would supply them',
  time: 'the walk offers every dwell transition without waiting out its dwell and advances no clock, so it holds an edge the interpreter would never take',
  store:
    'a guard the walk consulted decided nothing, so an edge the model states is absent from the relation',
  budget:
    'the interpreter\u2019s chase budget is spent with a completion transition still due, so where a run of this machine ends is decided by the budget and not by the edges the machine states',
};

/* ══════════════════════ the standing sentences (§2.4) ══════════════════════ */

/**
 * §2.4(a) — the environment sentence, printed beside a witness that consumed a
 * trigger, beside every escape from a trap, and beside a `recovery` the
 * environment clause refused.
 *
 * `exploreMachine` offers the whole alphabet wherever it can decide that the
 * interpreter takes its next event — at a configuration where no completion
 * transition is due, and at one where the chase budget is spent with one still
 * due — so a witness that consumes a trigger is a claim under a maximally
 * cooperative environment, one that sends every trigger at every such place,
 * and about no other. The sentence names both places because it once said the
 * walk offered the alphabet everywhere, which stopped being true when the walk
 * began to obey run-to-completion (review B's M1). It says "could decide"
 * because of the one place the two part: where nothing is due but a completion
 * transition whose guard is undecided, the interpreter reads the guard as false
 * and takes its next event, and the walk offers no trigger — it fails closed,
 * and the store clause withholds every absence on that machine — so "wherever
 * the interpreter takes its next event" alone would claim an offer the walk
 * never made (the S4 review's `undet-env` probe). The plan's text names `abort`
 * because its example does; the sentence is a FUNCTION OF THE TRIGGERS because
 * a constant is not. Three lanes pinned the constant verbatim with the example
 * trigger inside it, and `reach` on `latch.sysml` — a machine naming `unlatch`
 * and nothing else — printed *a witness that consumes `abort`* about a trigger
 * the file never mentions. Each name is backticked and they are joined in the
 * order given, which is the caller's to choose: trace order for a witness,
 * alphabet order for a report.
 *
 * THROWS ON NO TRIGGER. A sentence about the environment that names no trigger
 * is the defect the F2 fix removed from the cover row — a machine naming no
 * trigger at all printed a sentence about the environment it lacks — and a
 * caller that reaches here with `[]` has that defect again. It is an error and
 * not an empty string, so the regression is a red test rather than a quiet
 * blank in a transcript.
 */
export function environmentSentence(triggers: readonly string[]): string {
  if (triggers.length === 0) {
    throw new Error(
      'environmentSentence: §2.4(a) is a sentence about the trigger(s) a run consumed, and this call named none — the caller is printing the environment sentence about a run that consumed no trigger',
    );
  }
  const named = triggers.map((t) => `\`${t}\``).join(', ');
  return `the environment offered every trigger this machine names wherever the walk could decide that the interpreter takes its next event (no completion transition due, or the chase budget spent), so a witness that consumes ${named} is a claim about that environment and not about one that withholds it`;
}

/**
 * The triggers an environment would have to send, read off an alphabet alone:
 * every label that is not a dwell spelled as a trigger.
 *
 * For the reader that holds a `MachineReach` and not the walk. The exactness
 * gate's own subtraction is `alphabet ∖ timedLabels`; `MachineReach` publishes
 * the alphabet and not the set, and adding the set reddens the payload's
 * key-for-key pins for one sentence's sake. On any model the CLI can load the
 * two subtractions coincide (see {@link isDwellLabel}). The order is the
 * alphabet's — the order the bounds line beside the sentence already prints.
 */
export function environmentTriggers(alphabet: readonly string[]): string[] {
  return alphabet.filter((t) => !isDwellLabel(t));
}

/**
 * §2.4(c) — the dwell sentence, printed on every verdict line whose walk has a
 * non-empty `timedTransitions`, beside whatever claim survives.
 *
 * It is a DISCLOSURE and not a gate: where a claim is increasing the gate
 * withholds it and this says why; where a claim is a positive witness, the
 * register's row says whether it is re-worded (`covered`, a trap's entry path)
 * or withheld (a maximality witness). The second half names both spellings of a
 * dwell, because a machine whose dwells carry no label at all exists.
 */
export const DWELL_SENTENCE =
  'this walk advances no clock: a transition carrying an `after(n)` dwell is offered without waiting out its dwell — as a named event where the dwell is written as a trigger, as a completion where it is written as `attrs.after` — so a step taken across one is a step the interpreter may never take';

/**
 * §2.4(d) — the simulator sentence, printed beside every increasing claim and
 * every published witness whenever the walk found a nondeterministic choice.
 *
 * `walkIsExact` establishes that the retained relation is the MACHINE's; it
 * establishes nothing about what the shipped interpreter does with it, and the
 * two differ at every declaration-order tie-break. Deliberately never gated
 * away: the verdict is about the model, and the reader is told so.
 */
export const SIMULATOR_SENTENCE =
  'every claim above is about this MACHINE\'s semantics — the walk explores both branches of a nondeterministic choice; the simulator takes the first declared one, so a run this verdict quantifies over may be a run `simulate` never produces';

/**
 * The residue's own sentence, because `'bound'` must not tell a lie.
 *
 * The residue is reported as `'bound'` — the union is five values and the plan
 * pins it there — but it is reached with `boundHit === 'none'`, and
 * `CLAUSE_SENTENCE.bound` would then say *"the walk stopped at a bound"* about a
 * walk that named none, sending a reader to `--max-configs` for a defect that is
 * not there. The clause NAME stays; the prose says what actually happened.
 */
const RESIDUAL_SENTENCE =
  'the walk did not finish and named no bound, so an edge it never followed may be missing from the relation';

/** The whole-graph sentence, for the one case where nothing failed. */
const EXACT_SENTENCE =
  'the walk saw the whole graph, and the relation it retained is the one this machine states';

/* ══════════════════════ the standing sentences ══════════════════════ */

/**
 * The three standing sentences of plan §2.4, each written ONCE and printed by
 * every lane beside the claim it qualifies — verbatim from the plan, so that
 * the copies each lane defines are byte-identical and collapse to one.
 *
 * WHY THEY ARE HERE AND NOT IN A REPORT FILE. Each names a mechanism this
 * gate's clauses read — the environment (c), the clock (b), and the one the
 * gate does NOT cover, the simulator's tie-break — and a sentence about a
 * mechanism belongs beside the predicate that decides it. `CLAUSE_SENTENCE`
 * above says why a claim was WITHHELD; these say what a claim that survived is
 * a claim ABOUT, and the two are different sentences on purpose.
 */

/**
 * The first clause that failed, in the order {@link walkIsExact} states.
 *
 * Written as a table rather than a chain of ternaries so the ORDER is the
 * thing a reader checks: two machines that fail for two reasons must never
 * print the same sentence, and 'environment' before 'time' is the order the
 * modality's own row-precedence rule reads.
 */
function firstFailedClause(failed: {
  bound: boolean;
  unsupported: boolean;
  environment: boolean;
  time: boolean;
  store: boolean;
  budget: boolean;
  residual: boolean;
}): FailedClause {
  if (failed.bound) return 'bound';
  if (failed.unsupported) return 'unsupported';
  if (failed.environment) return 'environment';
  if (failed.time) return 'time';
  if (failed.store) return 'store';
  if (failed.budget) return 'budget';
  if (failed.residual) return 'bound';
  return null;
}

/**
 * Is the relation this walk retained the relation the machine states?
 *
 * `bounds` is passed separately rather than read off `walk.bounds` because
 * `checkProperty` runs the walk under one bounds record and the product search
 * under another, and clause (c) is about the alphabet the CLAIM was made under.
 */
export function walkIsExact(
  walk: ExactnessWalk,
  bounds: { readonly alphabet: readonly string[] },
): Exactness {
  const seenWhole = walk.exhaustive && walk.boundHit === 'none' && walk.unsupported.length === 0;
  const noDwell = walk.timedTransitions.size === 0;
  const noTrigger = bounds.alphabet.length === 0;
  const guardsDetermined = walk.undeterminedGuards.length === 0;
  const noBudgetStop = (walk.chaseStops ?? 0) === 0;
  const relationIsTheMachines = noDwell && noTrigger && guardsDetermined && noBudgetStop;

  // THE ORDER IS LOAD-BEARING. `'environment'` comes FIRST of the three
  // relation clauses: an author whose machine names `abort` has something to do
  // about it, and the dwell sentence would send them to the wrong carrier. A
  // named trigger is one the alphabet holds and `timedLabels` does not — a
  // machine whose whole alphabet is `after(n)` spellings fails on time, not on
  // its environment.
  const namedTrigger = bounds.alphabet.some((t) => !walk.timedLabels.has(t));
  const failedClause: FailedClause = firstFailedClause({
    bound: !walk.exhaustive && walk.boundHit !== 'none',
    unsupported: walk.unsupported.length > 0,
    environment: namedTrigger,
    time: !noDwell || !noTrigger,
    store: !guardsDetermined,
    // LAST of the relation clauses: every clause before it names something an
    // author does in the model, and a machine that names a trigger or a dwell
    // already fails on that one. Only a machine whose relation is otherwise the
    // machine's — no trigger, no dwell, every guard decided — is told this.
    budget: !noBudgetStop,
    // The residue, named so this field can never read `null` while the gate
    // reads false: `seenWhole` fails with no bound named and no unsupported row
    // only if `exhaustive` and `boundHit` disagree. Today's `exploreMachine`
    // sets them together, and the day it does not, a walk that stopped short is
    // reported as one rather than as nothing.
    residual: !seenWhole,
  });

  return {
    seenWhole,
    relationIsTheMachines,
    walkIsExact: seenWhole && relationIsTheMachines,
    failedClause,
    sentence:
      failedClause === null
        ? EXACT_SENTENCE
        : failedClause === 'bound' && walk.boundHit === 'none'
          ? RESIDUAL_SENTENCE
          : failedClause === 'bound' && walk.boundHit === 'orders'
            ? ordersSentence(walk.ordersUnread ?? 'two of them meet')
          : CLAUSE_SENTENCE[failedClause],
  };
}

/**
 * The recovery-only relaxation of {@link walkIsExact} for literal serial dwells.
 *
 * `recovery` asks about CONFIGURATION reachability, and a clock-erased
 * configuration is reached by a dwell at the same target whether the walk took
 * the edge at once or the clock waited its ticks. The walk's relation is
 * therefore the machine's for this question when every dwell has a literal
 * positive-integer reading, is not a completion transition (a completion the
 * interpreter fires at once, while the walk labels it `''`), and no two dwells
 * can be enabled at one configuration. The last is what stops the preempted
 * dwell: with `after(5)` and `after(60)` out of one state the walk keeps both
 * edges, while the clock fires `after(5)` first and leaves the state.
 *
 * The test is STATIC and conservative: two dwell sources are coactive when they
 * are the same state, one is an ancestor of the other, or their least common
 * ancestor is a parallel state. A machine it over-refuses stays on the old
 * `time` sentence; a machine it admits is admitted for both directions.
 *
 * Only a base failure on `time` is relaxed. A bound, unsupported, environment,
 * store or budget failure — and an exact base — is returned unchanged, so every
 * existing refusal sentence and code is preserved.
 */
export function clockedRecoveryExactness(
  base: Exactness,
  walk: ExactnessWalk,
  bounds: { readonly alphabet: readonly string[] },
  model: Model,
  machineId: ElementId,
): Exactness {
  if (base.failedClause !== 'time' || !base.seenWhole) return base;
  if (!literalSerialDwells(walk, bounds, model, machineId)) return base;
  return {
    ...base,
    relationIsTheMachines: true,
    walkIsExact: true,
    failedClause: null,
    sentence: EXACT_SENTENCE,
  };
}

/** Does every dwell in the machine have a literal, non-completion, serial reading? */
function literalSerialDwells(
  walk: ExactnessWalk,
  bounds: { readonly alphabet: readonly string[] },
  model: Model,
  machineId: ElementId,
): boolean {
  if (walk.timedTransitions.size === 0) return false;
  if (bounds.alphabet.some((t) => !isDwellLabel(t) || !walk.timedLabels.has(t))) return false;
  const region = machineRegion(model, machineId);
  if (region.refused !== undefined) return false;
  // Every dwell the region states must be one the walk retained; an off-stack
  // dwell the walk never offered is exactly the edge a clock could still fire.
  const dwells = region.transitions.filter((t) => t.attrs.after !== undefined || isDwellLabel(triggerLabelOf(t)));
  for (const tr of dwells) {
    if (!walk.timedTransitions.has(tr.id)) return false;
    if (dwellTicks(tr, model) === undefined) return false;
    const label = triggerLabelOf(tr);
    if (label === '' || !isDwellLabel(label)) return false;
    if (tr.source?.[0] === undefined) return false;
  }
  for (let i = 0; i < dwells.length; i++) {
    for (let j = i + 1; j < dwells.length; j++) {
      const a = dwells[i]!.source?.[0];
      const b = dwells[j]!.source?.[0];
      if (a !== undefined && b !== undefined && coactive(region, model, a, b)) return false;
    }
  }
  return true;
}

/** Can two states be active in one configuration? */
function coactive(
  region: ReturnType<typeof machineRegion>,
  model: Model,
  a: ElementId,
  b: ElementId,
): boolean {
  if (a === b) return true;
  const ancestors = (id: ElementId): Set<ElementId> => {
    const out = new Set<ElementId>([id]);
    for (let p = region.parentOf(id); p !== null; p = region.parentOf(p)) out.add(p);
    return out;
  };
  const aboveA = ancestors(a);
  if (aboveA.has(b)) return true;
  for (let p = region.parentOf(b); p !== null; p = region.parentOf(p)) {
    if (aboveA.has(p)) return isParallelState(model, p);
  }
  return false;
}

/* ══════════════════════ the two registers ══════════════════════ */

/** `A0`…`A15` for an absence row, `W1`…`W6` for a witness one. */
export type ClaimId = string;

/**
 * Which way the claim moves as edges are added to the relation.
 *
 * A closed enumeration wide enough for its own data. `mixed` is a row whose two
 * halves disagree — A0, decreasing in the over-approximating mechanisms and
 * increasing in the undecided-guard one; A8 and A10, decreasing in edges but
 * quantifying over the RUN set, which the cooperative environment changes; A13,
 * whose `no cut set` half and whose published cut sets run in opposite
 * directions. `not-a-walk` is a claim that is not about a configuration graph.
 */
export type Polarity = 'decreasing' | 'increasing' | 'mixed' | 'not-a-walk';

/**
 * What the producer reads out of this family, and it is one of exactly four
 * values.
 *
 * A per-mechanism conjunction here is a red test: the whole point of collapsing
 * five clause-sets into one gate is that the increasing side has ONE gate and no
 * menu. Everything that is not a member of this family goes in `alsoRequires`.
 */
export type WalkRequires = 'decreasingOk' | 'walkIsExact' | 'relationIsTheMachines' | null;

/** Where a claim is composed, when it is composed anywhere yet. */
export interface ProducerRef {
  /** Repository-relative path. */
  readonly file: string;
  /** A symbol declared in that file. */
  readonly symbol: string;
}

/** One row of {@link ABSENCE_CLAIMS}. */
export interface AbsenceClaim {
  readonly id: ClaimId;
  /** The sentence a reader would quote back at us. */
  readonly claim: string;
  /** The feature that publishes it. */
  readonly feature: string;
  readonly polarity: Polarity;
  /** The mechanism the polarity flips in. Free-form, and never empty. */
  readonly polarityNote: string;
  readonly walkRequires: WalkRequires;
  /**
   * Conjuncts that are NOT members of the walk-predicate family: acyclicity, a
   * fair continuation, solver digests, a non-empty dependency template.
   *
   * NO ENTRY HERE MAY NAME A MEMBER OF THE BOUND FAMILY — `seenWhole`,
   * `decreasingOk`, `searchComplete`. That is where a bound condition would
   * otherwise creep back onto a witness one conjunct at a time.
   */
  readonly alsoRequires: readonly string[];
  /** What is published instead when the gate does not hold. */
  readonly otherwise: string;
  /** `null` while the feature that composes the claim is not built. */
  readonly producedBy: ProducerRef | null;
}

/** One row of {@link WITNESS_CLAIMS}. */
export interface WitnessClaim extends AbsenceClaim {
  /**
   * An EXISTENTIAL witness says *this run exists*: a bound can hide it and can
   * never invent it, so the row reads `relationIsTheMachines` and names no
   * bound. A MAXIMALITY witness says *this cycle has no exit* or *this run has
   * no successor* — an absence wearing a witness's clothes, falsified by a
   * MISSING edge, which a bound and an undecided guard both produce — so it
   * reads the whole gate.
   */
  readonly kind: 'existential' | 'maximality';
  /**
   * May a per-step check stand in for {@link walkRequires}?
   *
   * The per-step alternative: no step of the witness was taken across a dwell
   * transition and no step crossed a transition in `undeterminedGuards`. It is a
   * per-TRACE check over the edges the trace used, not a walk-level one, and the
   * dwell half is tested as `afterDuration(step.transition) !== undefined` on
   * the step's transition id — never against the recorded label, which a
   * numeric-`attrs.after` step leaves empty.
   */
  readonly perStepAlternative: boolean;
  /**
   * The absence row this witness prints inside, or `null` when it stands alone.
   *
   * A rider prints only where its host publishes, so its effective gate is the
   * host's conjoined with its own; the column exists so a rider cannot name a
   * gate weaker than the family its host is in and have that pass unremarked.
   */
  readonly ridesOn: ClaimId | null;
}

const REACH_ONE: ProducerRef = { file: 'src/semantics/mc/explore.ts', symbol: 'reachOne' };
const CHECK_PROPERTY: ProducerRef = {
  file: 'src/semantics/mc/patterns.ts',
  symbol: 'checkProperty',
};
/**
 * The modality's one producer (§3.R). Both A8 and W3 name it, which is the
 * point: the two values are gated together, by one function reading one
 * predicate, and the reflection suite reads that function's source to check
 * that it reads `walkIsExact` and nothing from the decreasing family.
 */
const MODALITY_OF: ProducerRef = { file: 'src/semantics/mc/patterns.ts', symbol: 'modalityOf' };

/**
 * Every claim in this lane whose truth is *"nothing of this kind exists"*.
 *
 * Data, so that a test can walk it. Adding a claim without a condition, wiring
 * an increasing claim to the decreasing conjunction, or letting a bound
 * condition back in as an `alsoRequires` conjunct is a red test in
 * `test/unit/semantics.mc.publishable.test.ts` rather than a review comment.
 */
export const ABSENCE_CLAIMS: readonly AbsenceClaim[] = [
  {
    id: 'A0',
    claim: 'state X has no enabled outgoing transition and is not marked final',
    feature: 'reach — `verification/deadlock` (ships today, gated today)',
    polarity: 'mixed',
    polarityNote:
      'decreasing in the over-approximating mechanisms, increasing in the undecided-guard one: a missing edge invents this row',
    walkRequires: 'decreasingOk',
    // THE ONE ESCAPE IN THE REGISTER, and it is legal by stating why: the
    // conjunct names the very mechanism the note identifies. It SHIPS now, in
    // `reachOne`: the array used to be emptied walk-wise, one undetermined
    // guard anywhere silencing every row, and the question is now asked of the
    // configuration each row is about — over its whole active stack, since an
    // edge leaving a composite is an edge out of every configuration inside it.
    // That is a strengthening of the row's AVAILABILITY and not a relaxation of
    // its gate: wherever every guard decided, the set of undecided edges is
    // empty and the two readings are the same expression.
    //
    // WHAT THE `walkRequires` CELL RECORDS, AND WHAT THE PRODUCER APPLIES. The
    // cell is the plan's column (§2.3, row A0) and the polarity rule above
    // reads it — A0 is the one escape, and the escape is legal because this
    // conjunct names the mechanism the note names. The producer applies this
    // conjunct and NO member of the walk-wise family to the deadlock rows, and
    // it cannot without regressing them: `decreasingOk` includes `exhaustive`,
    // and the `verification/deadlock` catalogue entry says a bound does not
    // withhold the row; `guardsDecided` subsumes this conjunct and would empty
    // the array whole again, which is the reading that loses the decided sink.
    // The reflection suite reads `reachOne`'s source and pins that wiring —
    // the conjunct applied, neither walk-wise symbol applied — so the cell and
    // the producer cannot drift apart unnoticed a second time.
    alsoRequires: [
      'no outgoing transition of the deadlocked leaf is in `walk.undeterminedGuards`',
    ],
    otherwise: 'the row is withheld and the store sentence prints in its place',
    producedBy: REACH_ONE,
  },
  {
    id: 'A1',
    claim: 'state X is not entered on any explored run',
    feature: 'reach (ships today)',
    polarity: 'decreasing',
    polarityNote: 'add edges and the unreachable list can only shrink',
    walkRequires: 'decreasingOk',
    alsoRequires: [],
    otherwise: 'list emptied',
    producedBy: REACH_ONE,
  },
  {
    id: 'A2',
    claim: 'transition T never fires',
    feature: 'reach (ships today)',
    polarity: 'decreasing',
    polarityNote: 'add edges and the dead-transition list can only shrink',
    walkRequires: 'decreasingOk',
    alsoRequires: [],
    otherwise: 'list emptied',
    producedBy: REACH_ONE,
  },
  {
    id: 'A3',
    claim: 'pass — holds on every reachable configuration',
    feature: 'check-behaviour (ships today)',
    polarity: 'decreasing',
    polarityNote: 'add edges and a bad prefix is easier to find, so the pass is harder to state',
    walkRequires: 'decreasingOk',
    alsoRequires: [],
    otherwise: 'inconclusive',
    producedBy: CHECK_PROPERTY,
  },
  {
    id: 'A4',
    claim: 'vacuous: no explored run opens the scope',
    feature: 'check-behaviour (ships today)',
    polarity: 'decreasing',
    polarityNote: 'add edges and a run that opens the scope is easier to find',
    walkRequires: 'decreasingOk',
    alsoRequires: [],
    otherwise: 'inconclusive',
    producedBy: CHECK_PROPERTY,
  },
  {
    id: 'A5',
    claim: 'not covered',
    feature: 'cover (§3.1)',
    polarity: 'decreasing',
    polarityNote: 'an extra edge can only turn it into `covered`',
    walkRequires: 'decreasingOk',
    // The seeded store is DISCLOSED by the bounds line in every lane and is not
    // a conjunct on this side: this claim's polarity is not flipped by a missing
    // edge.
    alsoRequires: [],
    otherwise: 'inconclusive, `verification/bound-exhausted`',
    producedBy: CHECK_PROPERTY,
  },
  {
    id: 'A6',
    claim: 'the trap list is complete, including "no trap"',
    feature: 'reach traps — bottom strongly-connected components (§3.2a)',
    polarity: 'increasing',
    polarityNote:
      '"nothing this walk found is inescapable" gets easier to state as edges are added, so the over-approximation falsifies it',
    walkRequires: 'walkIsExact',
    alsoRequires: [],
    otherwise: 'rows suppressed, never shortened, with the failed clause named',
    // The producer is where the GATE is applied — `reachOne`'s ternary on
    // `gate.walkIsExact` — not where the component arithmetic lives, for the
    // reason A0–A4 point at the same symbol: the reflection suite reads the
    // wiring off that function's source.
    //
    // ONE HALF OF THIS ROW WOULD BE SOUND UNDER `decreasingOk`, AND IT IS NOT
    // WIRED THAT WAY. *"Nothing leaves S"* is an absence over the edge relation
    // — adding edges can only destroy a trap — so an over-approximating walk
    // cannot invent one; only a MISSING edge can, and every under-approximation
    // this engine has is a clause of `seenWhole` or the store clause. But the
    // same row prints the positive `entry` witness (W2) and the list's
    // emptiness is the increasing *no trap*, so the field is gated whole on
    // `walkIsExact`. A per-claim relaxation is a written sentence (W2's
    // re-wording, `TRAP_ENTRY_WALK_ADMITS` in `./explore`) and never a silent
    // edit of this cell.
    producedBy: REACH_ONE,
  },
  {
    id: 'A7',
    claim: '`recoverable`, and the cannot-reach count',
    feature: 'recovery — reverse reachability to a named state (§3.2b)',
    polarity: 'increasing',
    polarityNote: 'reaching a named state from everywhere gets easier as edges are added',
    walkRequires: 'walkIsExact',
    // NO product-search condition, and that is deliberate: `recovery` never
    // reaches `search`, so `Publishability.searchComplete` has no value on this
    // path. Reading it as `false` would print "bound exhausted" about a bound
    // nobody hit. The one conjunct is the chase budget's, on the walk a
    // machine that names no trigger keeps: the relation follows a chase past
    // where every run of it ends, and a run that ends away from `p` gets back
    // to nothing (`ExploreResult.budgetStops`).
    alsoRequires: [
      '`recoverable` only where every configuration in `budgetStops` holds `p`',
      '`recoverable` over literal dwells only where every dwell is a non-completion dwell with a literal positive-integer reading and no two can be enabled at one configuration',
    ],
    otherwise: 'inconclusive, naming the failed clause',
    producedBy: { file: 'src/semantics/mc/patterns.ts', symbol: 'recoveryRow' },
  },
  {
    id: 'A8',
    claim: '`guaranteed` — every run violates',
    feature: 'the guaranteed / potential modality (§3.R)',
    polarity: 'mixed',
    polarityNote:
      'decreasing in edges, but a quantification over the run set, which the cooperative environment changes',
    walkRequires: 'walkIsExact',
    // Every run, as the interpreter runs it: on the walk a machine that names
    // no trigger keeps, a run ends where the budget stops its one chase, and
    // one that keeps clear of the violation for the whole budget is a run
    // that never reaches it (`ExploreResult.budgetStops`).
    alsoRequires: ['no `maxCompletion`-step path from the opening inside G₀ where `budgetStops` is non-empty'],
    otherwise: '`potential` or `not-decided`',
    producedBy: MODALITY_OF,
  },
  {
    id: 'A9',
    claim: 'current within this proof’s scope',
    feature: 'staleness scoped to a proof footprint (§3.3b)',
    polarity: 'not-a-walk',
    polarityNote: 'a set of global solver facts, not a fact about any configuration graph',
    walkRequires: null,
    // THE FIRST CONJUNCT IS THE FOOTPRINT AND NOT THE CORE, and the substitution
    // was measured rather than preferred: commit 10 recorded the unsat core's
    // MEMBERSHIP moving with solver-context warmth, and an evidence record is
    // promised byte-identical across two runs over an unchanged file, so nothing
    // derived from the core may be stored. The footprint is the encoder's own
    // read-closure computed from the MODEL, it is what the core is a subset of,
    // and it is reproducible. The two conjuncts after the premises are the GOAL, which no
    // digest of the proof's CONTEXT reaches: measured, editing the clause
    // itself left all four of the plan's conjuncts unmoved. They are two
    // because the record's own key digest is blind to units by design — so a
    // relabelled clause stays matchable to its record — and relabelling the
    // feature a clause reads from `[kg]` to `[t]` turns `proved` into
    // `refuted`. Every row digest in the scope therefore carries the relation
    // AND the scale it is read at. The last is WHO WAS ASKED: a `satisfy` is no axiom.
    alsoRequires: [
      'footprint content digest unmoved',
      'footprint membership unmoved',
      'axiom-set digest unmoved',
      'premise-row digest unmoved',
      'the clause’s own obligation digest unmoved',
      'the clause read at the same scale',
      'the parts a `satisfy` names for the requirement the same, where the record says them',
    ],
    otherwise: '`stale`, naming every part that moved',
    producedBy: { file: 'src/api/evidence.ts', symbol: 'scopedStaleness' },
  },
  {
    id: 'A10',
    claim: 'holds on every maximal run',
    feature: 'liveness over the whole product graph — the pass (docs/04 non-goal 4, as amended)',
    polarity: 'mixed',
    polarityNote:
      'decreasing in edges, but a quantification over the run set: an environment that withholds a trigger the walk offered can stall a delivery the pass counts',
    walkRequires: 'decreasingOk',
    // A pass over the interpreter's product relation stands on three things beyond the walk being whole: the
    // run set it quantifies over is the one `LIVENESS_FAIRNESS` names (every trigger offered), every state the
    // interpreter's chase budget CUT carries a monitor state no continuation can violate, and — for the two
    // scopes the lasso does not read — no owed cycle and no owed sink anywhere in the product graph.
    alsoRequires: [
      '`publishabilityOf(…).alphabetOffered` — every trigger the machine names was offered, so the run set the pass quantifies over is the one `LIVENESS_FAIRNESS` names',
      'every product state the interpreter’s chase budget cut carries a monitor state no continuation can violate (`monitorSaturated`)',
      'for a `before`/`between` scope, no owed cycle and no owed sink in the product graph (`owedRunOf` returns none)',
    ],
    otherwise: 'inconclusive, naming the condition',
    producedBy: { file: 'src/semantics/mc/patterns.ts', symbol: 'livenessRow' },
  },
  {
    id: 'A11',
    claim: 'no fair cycle, and no finite maximal run avoids `p`',
    feature: 'liveness under a declared, checked fairness assumption — fair-SCC (§3.5b — HELD; no producer ships)',
    polarity: 'increasing',
    polarityNote: 'a `p`-avoiding fair cycle is easier to exhibit as edges are added',
    walkRequires: 'walkIsExact',
    alsoRequires: ['the fair-continuation condition', 'both run classes checked'],
    otherwise: 'inconclusive',
    producedBy: null,
  },
  {
    id: 'A12',
    // The label IS the sentence §3.6 permits, and the scope is part of it. Drop
    // the trailing clause and what remains is the form `claims.test.ts`
    // reserves: unqualified, it reads as a claim about the two machines
    // themselves rather than about the comparison this walk could actually
    // make, over the labels they share. Caught by the widened guard the first
    // time this register and that guard met — including on the comment that
    // first tried to explain it by spelling the banned form out.
    claim: 'no simulation relation exists over the common labels',
    feature: 'stutter-simulation between an abstract machine and its refinement (§3.6)',
    polarity: 'increasing',
    polarityNote: 'an extra edge in the child makes the search fail more easily',
    walkRequires: 'walkIsExact',
    alsoRequires: ['evaluated on BOTH walks, child and parent, and both must hold'],
    otherwise: 'inconclusive',
    producedBy: null,
  },
  {
    id: 'A13',
    claim: 'no cut set up to order N, and the cut sets it publishes',
    feature: 'behavioural fault tree by failure-mode injection (§3.8)',
    polarity: 'mixed',
    polarityNote: '`no cut set` decreasing, each published cut set increasing',
    walkRequires: 'walkIsExact',
    alsoRequires: ['evaluated on EVERY injected walk', 'every order-≤N query decided'],
    otherwise: 'inconclusive, never `no cut set`, and no cut set is published bare',
    producedBy: null,
  },
  {
    id: 'A14',
    claim: 'no cut set (contract lane)',
    feature: 'fault-tree over contracts (ships today)',
    polarity: 'not-a-walk',
    polarityNote: 'a set of solver answers over contracts, with no configuration graph in it',
    walkRequires: null,
    alsoRequires: ['baseline non-vacuous', 'every check decided'],
    otherwise: 'inconclusive: contract set vacuous',
    producedBy: { file: 'src/semantics/fault-tree.ts', symbol: 'groupDetail' },
  },
  {
    id: 'A15',
    claim: 'no in port fails condition 2',
    feature: 'the signature census, conditions 1 and 2 (§3.7b)',
    polarity: 'not-a-walk',
    polarityNote: 'structural: a fact about ports and dependency templates',
    walkRequires: null,
    alsoRequires: ['the census non-degenerate', 'a non-empty dependency template'],
    otherwise: 'the feature is not built',
    producedBy: null,
  },
];

/**
 * The second register: positive witnesses, because a refutation is a positive
 * claim too.
 *
 * A witness that stands on a walk whose relation is not the machine's is a run
 * of no system. The rows carry `kind` because two of the six are not
 * existential at all: a maximality witness is an absence wearing a witness's
 * clothes and reads the whole gate.
 */
export const WITNESS_CLAIMS: readonly WitnessClaim[] = [
  {
    id: 'W1',
    claim: 'the `covered` witness trace',
    feature: 'cover (§3.1)',
    kind: 'existential',
    polarity: 'increasing',
    polarityNote: 'a witness run gets easier to exhibit as edges are added',
    walkRequires: 'relationIsTheMachines',
    perStepAlternative: true,
    ridesOn: null,
    // The replay is what holds the walk and the interpreter to ONE run where
    // they part on the driving discipline — the chase budget was such a part.
    // It covers the `fail` (bad-prefix) witness the same way, which has no row
    // of its own here: both are replayed by the one call in `checkProperty`.
    alsoRequires: ['`found.violation !== null`', '`replayWitness(…).replays` — the interpreter takes the run'],
    otherwise:
      'the walk-admits re-wording where the relation gate fails — a bound can hide a witness and can never invent one; a witness that does not replay is withheld as inconclusive (`verification/witness-not-replayed`)',
    producedBy: CHECK_PROPERTY,
  },
  {
    id: 'W2',
    claim: 'a trap’s `entry` path',
    feature: 'reach traps (§3.2a)',
    kind: 'existential',
    polarity: 'increasing',
    polarityNote: 'an entry path gets easier to exhibit as edges are added',
    walkRequires: 'relationIsTheMachines',
    perStepAlternative: true,
    ridesOn: 'A6',
    alsoRequires: [],
    otherwise:
      'the row is already suppressed with A6; this clause is what stops a per-claim relaxation of the gate being made silently',
    // Rides on A6 and is composed where A6 is applied. The per-step
    // alternative the column records has NO producer yet — the retained
    // relation carries node numbers and no transition per edge, so nothing can
    // ask whether a step of the `entry` path crossed a dwell — which is why the
    // re-wording it would print exists as a constant and is asserted unprinted.
    producedBy: REACH_ONE,
  },
  {
    id: 'W3',
    claim: 'potential — the named avoiding cycle or full-relation sink, or the run the chase budget stops',
    feature: 'the guaranteed / potential modality (§3.R)',
    kind: 'maximality',
    // The per-step alternative does NOT substitute here: the claim is that the
    // cycle or sink has no exit, and a missing edge is exactly what invents one.
    polarity: 'mixed',
    polarityNote:
      'the cycle is exhibited (increasing) but its having no exit is an absence (decreasing) — a missing edge invents it',
    walkRequires: 'walkIsExact',
    perStepAlternative: false,
    ridesOn: null,
    // The run it names is a run of the interpreter's: on the walk a machine
    // that names no trigger keeps, a run is one chase stopped after
    // `maxCompletion` steps, so a cycle or a sink a path inside G₀ reaches
    // only past the budget is one no avoiding run gets to, and the run the
    // budget stops inside G₀ is named instead (`ExploreResult.budgetStops`).
    alsoRequires: [
      'a memoryless monitor',
      'a configuration-valued atom',
      'a named cycle or sink entered inside G₀ within `maxCompletion` steps where `budgetStops` is non-empty',
    ],
    otherwise: '`not decided`, with the reason split by §3.R’s `not decided` rows',
    producedBy: MODALITY_OF,
  },
  {
    id: 'W4',
    claim: 'the refuting finite maximal run — a run that stops where nothing is enabled while the property is still owed',
    feature: 'liveness over the whole product graph — the finite-maximal-run half (docs/04 non-goal 4, as amended)',
    kind: 'maximality',
    // The per-step alternative may substitute for the OVER-APPROXIMATING clauses
    // only — never for `seenWhole` and never for the store clause. A dwell or a
    // trigger the walk supplies can only ADD edges, which makes terminality
    // harder to claim; a bound and an undecided guard REMOVE them, which
    // manufactures it. The column is a boolean, so the partial substitution is
    // recorded here rather than as data, and `false` is the reading that cannot
    // publish something the alternative would not license.
    polarity: 'mixed',
    polarityNote:
      'the run is exhibited (increasing) but its having no successor is an absence (decreasing) — a configuration the chase budget cut, or one whose only way on is a trigger the environment withholds, is indistinguishable from a terminal one',
    walkRequires: 'decreasingOk',
    perStepAlternative: false,
    ridesOn: null,
    alsoRequires: [
      'the product node the run ends at has no outgoing edge, and it is not one the interpreter’s chase budget cut',
      '`publishabilityOf(…).alphabetOffered` — every trigger the machine names was offered',
    ],
    otherwise: 'inconclusive',
    producedBy: { file: 'src/semantics/mc/patterns.ts', symbol: 'livenessRow' },
  },
  {
    id: 'W5',
    claim: 'refuted under fairness — the lasso',
    feature: 'fair-SCC liveness (§3.5b) — HELD; no producer ships',
    kind: 'existential',
    polarity: 'increasing',
    polarityNote: 'a lasso gets easier to exhibit as edges are added',
    walkRequires: 'relationIsTheMachines',
    perStepAlternative: true,
    ridesOn: 'A11',
    alsoRequires: [],
    otherwise: 'inconclusive',
    producedBy: null,
  },
  {
    id: 'W6',
    claim: 'each published cut set',
    feature: 'behavioural fault tree (§3.8)',
    kind: 'existential',
    polarity: 'increasing',
    polarityNote: 'a cut set gets easier to exhibit as edges are added',
    walkRequires: 'relationIsTheMachines',
    perStepAlternative: true,
    ridesOn: 'A13',
    alsoRequires: [],
    otherwise:
      'inconclusive; A13’s gate holds the whole report first, so in practice no cut set is published and no `no cut set` is printed',
    producedBy: null,
  },
  {
    id: 'W7',
    claim: 'a completion livelock: the interpreter’s chase goes round this cycle, entered by this `entry` path',
    feature: 'reach and check-behaviour — `verification/completion-livelock` (U1; docs/06 §8.8)',
    kind: 'existential',
    polarity: 'mixed',
    polarityNote:
      'the cycle and its way in are exhibited (increasing: a bound can hide them and never invent them), but that the chase stays on the cycle is the absence of another way off — an undecided guard on a trigger-less transition out of it invents that, and a dwell the walk takes without waiting invents a step',
    // THE PER-STEP ALTERNATIVE IS WHAT THE PRODUCER APPLIES, ALWAYS, and in
    // place of the relation gate rather than beside it. Every step the row
    // stands on is one the walk took, so a bound takes nothing from it (the
    // CLI reference's `--max-configs` cell says so), and the claim is decided
    // per configuration of the cycle — no trigger-less transition out of one of
    // them has a guard the walk could not evaluate (`store`), and no step of the
    // chase round it is a dwell (`time`) — which is stricter on the cycle than
    // the walk-wise gate and needs none of its clauses elsewhere. The gate's
    // `environment` clause refuses two of v9's ten (the PA SwarmMember
    // machines name `peerVerdict` and four more), and the claim that only an
    // event moves the run on holds whatever events an environment sends; its
    // `budget` clause refuses a walk that followed a chase the budget stops,
    // and that stop is the very fact the row reports. Where a step fails the
    // per-step check, the row is WITHHELD with a `withheld` line naming the
    // clause — never dropped.
    //
    // THE WAY IN, per step too. `entry` is a run the SIMULATOR makes — each
    // step the transition `runStateMachine` takes for its input (the first
    // enabled, never a dwell), reaching the cycle with the budget to go once
    // round — wherever the walk holds one; else the walk's own shortest path,
    // printed with the walk-only wording and the state where it first parts
    // from the simulator. The finding's hedge is read off THIS row's way in,
    // never off the machine's choice rows: the walk withholds a choice row over
    // an undecided guard inside the choice's level and still takes both
    // branches, which published a way in no `simulate` run takes, unhedged.
    walkRequires: 'relationIsTheMachines',
    perStepAlternative: true,
    ridesOn: null,
    alsoRequires: [
      'per step of the cycle, always in place of the relation gate: no trigger-less transition out of one of its configurations is in `walk.undeterminedGuards` (`store`), and no chase step round it is in `timedTransitions` (`time`)',
      'the `entry` path is the simulator’s own run with the budget to go once round, or the finding says the way in is a run of the walk and where it parts from the simulator',
    ],
    otherwise:
      'the row is withheld and a `withheld` line naming the clause (`store` or `time`) prints in its place; an `entry` the simulator does not make prints with the walk-only wording',
    producedBy: { file: 'src/semantics/mc/explore.ts', symbol: 'livelocksOf' },
  },
  {
    id: 'W8',
    claim: 'the lasso — a prefix and a cycle the interpreter takes, repeated forever, on which nothing delivers what the property asks',
    feature: 'liveness over the whole product graph — the cycle half (docs/04 non-goal 4, as amended)',
    kind: 'existential',
    polarity: 'increasing',
    polarityNote: 'a lasso gets easier to exhibit as edges (and offered triggers) are added, and it is published only where the interpreter replays it',
    walkRequires: 'decreasingOk',
    perStepAlternative: true,
    ridesOn: null,
    alsoRequires: [
      '`replayWitness(…).replays` — the interpreter takes every step of the run, at the user’s maxCompletion',
      '`publishabilityOf(…).alphabetOffered` — every trigger the machine names was offered',
      'no product state the chase budget cut is owed (the cut fence passed)',
    ],
    otherwise: 'inconclusive (`verification/witness-not-replayed`), never a fail',
    producedBy: { file: 'src/semantics/mc/patterns.ts', symbol: 'livenessRow' },
  },
];

/**
 * The members of the bound family, by the name a register cell would use.
 *
 * A witness row that names one of these has had a bound condition re-added to
 * it, which is what makes a bounded run publishable as a decided one.
 */
export const BOUND_FAMILY: readonly string[] = ['seenWhole', 'decreasingOk', 'searchComplete'];

/** Why a state, a transition or a run is neither claimed nor denied that takes an event before the steps that need none are done (`./dispatch`). */
export const EVENT_BETWEEN =
  'only by an event that comes between two steps that need none: a run takes those steps first, and the standard does not say that it must (KerML 9.2.11.1)';
/** The same where the runs that take one there are more than are followed: what is said of a state or transition the others do not come to. */
export const BETWEEN_OPEN =
  'no run comes to it that takes the steps that need no event first; whether one does that takes an event between two of them was not followed to the end (KerML 9.2.11.1 leaves that order open)';
