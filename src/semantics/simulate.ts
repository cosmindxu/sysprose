/**
 * Time-stepped simulation of SysML v2 state machines.
 *
 * The `@semantics` layer already has a deterministic, run-to-completion state
 * machine interpreter ({@link runStateMachine}) that handles hierarchical,
 * orthogonal, history and `after(n)` timed machines. What it does NOT provide is
 * a STATEFUL, interactive stepper with a live clock, event injection and a
 * per-step time-series — which is what an actual simulation (and, later, an FMI
 * co-simulation master sharing one clock) needs.
 *
 * {@link SimulationSession} supplies exactly that, WITHOUT re-implementing state
 * machine semantics: it accumulates a driving script (named events + discrete
 * time advances) and, for each step, re-runs the tested interpreter over the
 * script-so-far, capturing an immutable {@link SimSample} (clock, active states,
 * value snapshot, transitions fired THIS step, live constraint status). Since
 * `runStateMachine` is deterministic and the script only grows by appending, each
 * region's fired subsequence only extends — but the interpreter concatenates the
 * regions' fired lists BY REGION, not chronologically, so the cumulative `fired`
 * is NOT positionally prefix-stable for orthogonal machines. The per-step delta is
 * therefore a MULTISET difference (by fire signature) of consecutive cumulative
 * lists, which is correct regardless of region grouping. This trades O(n²) re-runs
 * for correctness-by-delegation and zero semantic drift; traces are capped
 * (default 500 samples) to bound the cost.
 */

import { pathValuesNested } from './path-values';
import { writtenBeside } from './written-text';
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import {
  cutOffSentence,
  discoverTriggers,
  runComplete,
  MAX_COMPLETION,
  refusalStopsRun,
  refusedStepSentence,
  runStateMachine,
  type StateFire,
  type StateRunResult,
  type StateStep,
} from './execute';
import { quantityRefsIn } from './units-eval';
import { runScope, scopeOver } from './run-scope';
import { isNonNormativeStatement } from './statement-kind';
import { solve } from './solver';
import { reportedValues } from './run-value';
import { exactDigits, heldIn } from './run-number';
import { clockStepOf } from './mc/config';
import { afterDuration, evalStr, isThing, machineRegion, regionScope } from './mc/config';
import { ownsMachine } from './mc/explore';
import { effectiveNameOf } from './inheritance';

/** A primitive simulation value (what a value snapshot / plot can carry). */
export type SimValue = number | boolean | string;

/** Live status of one constraint/requirement against the current sim values. */
export interface SimConstraintStatus {
  id: ElementId;
  name: string;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  status: 'satisfied' | 'violated' | 'unknown';
}

/** A transition that fired during a single simulation step. */
export interface SimFire {
  id: ElementId;
  from: ElementId;
  to: ElementId;
  trigger: string;
}

/**
 * A step the run stopped at without taking it ({@link SimSample.refused}): the
 * transition it would have fired next, from where it stood, under its label.
 */
export interface SimRefusal extends SimFire {
  /**
   * `refusedStepSentence`'s words for it, composed when the sample was
   * captured: the sample is a snapshot, and an edit made after it (a rename or
   * a delete in place, which does not stop the session) must not reword it.
   */
  sentence: string;
  /**
   * True when the whole run stopped there. False on a parallel machine (set
   * only through the API), whose regions are each driven on their own, until
   * every region has refused: the region the step came in stopped, and the
   * regions that have not stopped run on.
   */
  stopsRun: boolean;
  /**
   * The other regions' refusals of a parallel machine, in region order, each
   * with its own sentence. Absent unless a second region refused; this
   * refusal is the first region's.
   */
  others?: Array<SimFire & { sentence: string }>;
}

/** An immutable snapshot of the machine at one point on the simulation timeline. */
export interface SimSample {
  /** 0-based sample index (0 = the initial sample before any driving step). */
  index: number;
  /** Cumulative discrete clock (sum of time advances so far). */
  clock: number;
  /** The event injected at this step (`null` for the initial sample / a pure advance). */
  event: string | null;
  /** Currently-active state ids (one leaf per concurrent region). */
  activeStates: ElementId[];
  /** Declared names of the active states (aligned with `activeStates`). */
  activeStateNames: string[];
  /**
   * Snapshot of the value store (feature/variable name → primitive value). A number that is infinite, or not a number, is
   * in words (`reportedValue`), for JSON has no such number; {@link notFinite} names it.
   */
  values: Record<string, SimValue>;
  /** The names in `values` whose number is in words: a string may hold the same words. Absent where there is none. */
  notFinite?: string[];
  /** The numbers in `values` that are rounded there, for JSON's readers hold no such number: their exact digits, or a fraction. Absent where there is none. */
  exact?: Record<string, string>;
  /** Transitions that fired DURING this step (delta since the previous sample). */
  fired: SimFire[];
  /** Live constraint/requirement status against this sample's values. */
  constraints: SimConstraintStatus[];
  /**
   * Parametric/derived values from solving the simulated context's constraint +
   * binding network with the machine's live values fixed (feature name → solved
   * number). Empty unless `solve` is enabled — Phase 3 parametrics in the loop.
   * Note: a feature carrying its own literal value is treated as an INPUT (held
   * at that value), not re-derived by a constraint.
   */
  solved: Record<string, number>;
  /**
   * Whether the parametric solve converged this step (true when solve is off). False too where a value of the run is not a
   * finite number: nothing is solved then.
   */
  solvedOk: boolean;
  /** Has the machine ended (`StateRunResult.complete`), in a run that was not cut off? */
  complete: boolean;
  /**
   * Set from the sample on at which the run was cut off with a transition still to take
   * (`StateRunResult.completionBudgetHit`): the active states and the values are where it was cut, and this says so.
   */
  cutOff?: string;
  /** The guards the run could not decide up to here (`StateRunResult.undecided`): another run may be the one the text gives. */
  undecided?: string[];
  /**
   * The step the run stopped at without taking it, from this sample on: a step
   * into the machine's own root or into a node under an action, which the
   * interpreter does not take (`StateRunResult.refused`). Absent while the run
   * has taken every step it came to. Once set, no later step fires — on a
   * parallel machine, no later step of the region it came in
   * ({@link SimRefusal.stopsRun}).
   */
  refused?: SimRefusal;
  /**
   * Why the run did not start (`StateRunResult.unopened`): a start the interpreter does not read, or a clock it
   * does not have. Absent when the run started. The sample then has no active state, and this says why.
   */
  unopened?: string;
}

/** One driving step: inject a named `event`, and/or `advance` the clock. */
export interface SimStep {
  event?: string;
  advance?: number;
}

/** A whole simulation run as a serialisable time-series. */
export interface SimTrace {
  behaviorId: ElementId;
  behaviorName: string;
  /** How long one step of `clock` is, `10 [s]`, where the waits of the machine say a unit; absent where they say none. */
  clockStep?: string;
  /** When the first wait is over that is still open where the run ends, by `clock`: it would go on then. Absent where none is open. */
  nextWait?: number;
  /** The injectable event alphabet discovered from the machine's transitions. */
  triggers: string[];
  samples: SimSample[];
  complete: boolean;
  /** Active states at the end of the run. */
  finalStates: ElementId[];
  /** True when the run hit the sample cap before the script finished. */
  truncated: boolean;
}

export interface SimOptions {
  /** Cap on trace length (default 500). */
  maxSamples?: number;
  /** Bound on automatic completion-transition chasing per step (default {@link MAX_COMPLETION}). */
  maxCompletion?: number;
  /** Initial value-store bindings (feature name → value), applied on every re-run. */
  initialStore?: Record<string, unknown>;
  /**
   * Solve the numeric parametric/constraint network each step, with the machine's
   * live values held constant, populating each sample's `solved` (Phase 3).
   */
  solve?: boolean;
}

const DEFAULT_MAX_SAMPLES = 500;

/**
 * A stateful, interactive simulator for one state machine. Drive it with
 * {@link inject}/{@link advance}/{@link step}; read {@link trace} for the
 * time-series or {@link toTrace} for a serialisable snapshot.
 */
export class SimulationSession {
  readonly behaviorId: ElementId;
  private readonly maxCompletion: number;
  private readonly maxSamples: number;
  private readonly initialStore?: Record<string, unknown>;
  private readonly withSolve: boolean;
  /** The parametric CONTEXT: the machine's owning part/system (else the machine). */
  private readonly contextId: ElementId;
  /** contextId + its descendant ids — the scope of the parametric solve + report. */
  private readonly contextIds: Set<ElementId>;
  private script: StateStep[] = [];
  private samples: SimSample[] = [];
  /** When the first wait open at the last sample is over ({@link StateRunResult.nextWait}). */
  private due: number | undefined;
  /** Did the cap on the samples end a step before its time had passed? */
  private capped = false;
  /** The previous sample's cumulative fired list (for a signature-based delta). */
  private prevFired: SimFire[] = [];

  constructor(
    private readonly model: Model,
    behaviorId: ElementId,
    opts: SimOptions = {},
  ) {
    this.behaviorId = behaviorId;
    this.maxCompletion = opts.maxCompletion ?? MAX_COMPLETION;
    this.maxSamples = Math.max(1, opts.maxSamples ?? DEFAULT_MAX_SAMPLES);
    this.initialStore = opts.initialStore;
    this.withSolve = opts.solve ?? false;
    // The parametric context is the machine's OWNING part/system (a nested state
    // machine mutates and is constrained through its owner's attributes); fall
    // back to the machine itself for a top-level machine.
    this.contextId = model.get(behaviorId)?.ownerId ?? behaviorId;
    this.contextIds = this.withSolve
      ? new Set([this.contextId, ...pathValuesNested(model).descendants(this.contextId).map((e) => e.id)])
      : new Set();
    this.reset();
  }

  /** Clear the script and re-capture the initial sample. */
  reset(): SimSample {
    this.script = [];
    this.samples = [];
    this.prevFired = [];
    this.capped = false;
    return this.capture(null);
  }

  /** Cumulative discrete clock. */
  get clock(): number {
    return sumAdvances(this.script);
  }

  /** The captured time-series so far (read-only). */
  get trace(): readonly SimSample[] {
    return this.samples;
  }

  /** The injectable event alphabet (named triggers, excluding timed `after(n)`). */
  get triggers(): string[] {
    return discoverTriggers(this.model, this.behaviorId);
  }

  /** Inject a named event, take one step, and return the new sample. */
  inject(event: string): SimSample {
    return this.step({ event });
  }

  /** Advance the clock by `dt` ticks, take one step, and return the new sample. */
  advance(dt = 1): SimSample {
    return this.step({ advance: dt });
  }

  /** When the first wait is over that is open in the states of the last sample, by {@link clock}; `undefined` where none is. */
  get nextWait(): number | undefined {
    return this.due;
  }

  /** How long one step of {@link clock} is, `10 [s]`; `undefined` where the waits of the machine write no unit. */
  get clockStep(): string | undefined {
    return clockStepOf(this.model, this.behaviorId);
  }

  /** Let time go on to the end of the first wait that is open, and return the sample there; `undefined` where none is, or the samples are full. */
  toNextWait(): SimSample | undefined {
    if (this.due === undefined || this.samples.length >= this.maxSamples) return undefined;
    return this.step({ advance: this.due - this.clock });
  }

  /**
   * Apply one driving step (event and/or time advance) and capture a sample. An event comes before the time of its step passes. Where
   * a wait is over on the way there is a sample at that time too, so each shows what happens at its own.
   */
  step(s: SimStep): SimSample {
    // Enforce the sample cap uniformly (not only in run()): once reached, the
    // interactive drivers become no-ops returning the last captured sample.
    if (this.samples.length >= this.maxSamples) return this.samples[this.samples.length - 1];
    const event = s.event !== undefined && s.event !== '' ? s.event : null;
    if (event !== null) this.script.push(event);
    const until = this.clock + (typeof s.advance === 'number' && s.advance > 0 ? s.advance : 0);
    if (until === this.clock) return this.capture(event);
    const isFull = (): boolean => (this.capped = this.samples.length >= this.maxSamples);
    let open = event;
    if (event !== null && (this.runNow().nextWait ?? until) < until) {
      this.capture(event);
      open = null;
      if (isFull()) return this.samples.at(-1)!;
    }
    while (open === null && this.due !== undefined && this.due < until) {
      this.script.push({ advance: this.due - this.clock });
      this.capture(null);
      if (isFull()) return this.samples.at(-1)!;
    }
    this.script.push({ advance: until - this.clock });
    return this.capture(open);
  }

  /** Drive a whole script (batched), returning the serialisable trace. */
  run(script: SimStep[]): SimTrace {
    let truncated = false;
    for (const s of script) {
      if (this.samples.length >= this.maxSamples) {
        truncated = true;
        break;
      }
      this.step(s);
    }
    return this.toTrace(truncated || this.capped);
  }

  /** A serialisable snapshot of the run so far. */
  toTrace(truncated = false): SimTrace {
    const last = this.samples[this.samples.length - 1];
    return {
      behaviorId: this.behaviorId,
      behaviorName: this.model.get(this.behaviorId)?.declaredName ?? '',
      ...((step) => (step === undefined ? {} : { clockStep: step }))(this.clockStep),
      ...(this.due === undefined ? {} : { nextWait: this.due }),
      triggers: this.triggers,
      samples: this.samples.slice(),
      complete: last?.complete ?? false,
      finalStates: last ? last.activeStates.slice() : [],
      truncated,
    };
  }

  /** The interpreter over the current script. */
  private runNow(): StateRunResult {
    return runStateMachine(this.model, this.behaviorId, this.script, { maxCompletion: this.maxCompletion, store: this.initialStore });
  }

  /** Re-run it and capture a sample. */
  private capture(event: string | null): SimSample {
    const res = this.runNow();
    this.due = res.nextWait;
    // runStateMachine drives each concurrent region through the WHOLE script
    // before the next, concatenating fired lists BY REGION — so the cumulative
    // `fired` is not positionally prefix-stable. Compute the per-step delta as a
    // multiset difference (by fire signature) against the previous cumulative.
    const cumulative: SimFire[] = res.fired.map((f) => ({
      id: f.transitionId,
      from: f.from,
      to: f.to,
      trigger: f.trigger,
    }));
    const fired = multisetDelta(this.prevFired, cumulative);
    this.prevFired = cumulative;

    const sample: SimSample = {
      index: this.samples.length,
      clock: sumAdvances(this.script),
      event,
      activeStates: res.activeStates.slice(),
      activeStateNames: res.activeStates.map((id) => stateName(this.model, id)),
      ...snapshotValues(res.valueStore),
      fired,
      complete: runComplete(res),
      ...(res.undecided === undefined ? {} : { undecided: res.undecided }),
      ...(res.completionBudgetHit === true ? { cutOff: cutOffSentence(this.maxCompletion) } : {}),
      // constraints filled in below (they overlay the parametric-solved values).
      constraints: [],
      solved: {},
      solvedOk: true,
      ...(res.refused === undefined ? {} : { refused: this.refusalOf(res) }),
      ...(res.unopened === undefined ? {} : { unopened: res.unopened }),
    };
    // What the text says by a path is read where the run reads it.
    const model = pathValuesNested(this.model);
    let byId: ReadonlyMap<ElementId, number> = new Map();
    if (this.withSolve) {
      const { solved, ok, values } = this.solveSample(model, res.valueStore);
      sample.solved = solved;
      sample.solvedOk = ok;
      byId = values;
    }
    sample.constraints = checkConstraintsWithStore(model, this.behaviorId, res.valueStore, byId);
    // A machine that was not run has no values to judge a constraint over: the ones the text states are of no moment of it.
    if (res.unopened !== undefined) for (const c of sample.constraints) c.status = 'unknown';
    this.samples.push(sample);
    return sample;
  }

  /**
   * The sample's refusal: the first region's, worded for how many regions have
   * refused, with the others' beside it and `stopsRun` read over all of them.
   */
  private refusalOf(res: StateRunResult): SimRefusal {
    const all = res.refusals ?? (res.refused === undefined ? [] : [res.refused]);
    const regions = { stopped: all.length, of: res.regionCount ?? 1 };
    const say = (f: StateFire): SimFire & { sentence: string } => ({
      id: f.transitionId,
      from: f.from,
      to: f.to,
      trigger: f.trigger,
      sentence: refusedStepSentence(this.model, this.behaviorId, f.transitionId, regions),
    });
    const [first, ...rest] = all.map(say);
    return {
      ...first!,
      stopsRun: refusalStopsRun(this.model, this.behaviorId, res),
      ...(rest.length === 0 ? {} : { others: rest }),
    };
  }

  /**
   * Solve the model's numeric constraint + binding network with the machine's
   * CURRENT values held constant (overriding the static literals), returning the
   * determined feature values by name — the parametric/derived quantities for
   * this step (Phase 3). Library features are excluded; name collisions keep the
   * last determined value.
   */
  private solveSample(model: Model, store: Map<string, unknown>): { solved: Record<string, number>; ok: boolean; values: ReadonlyMap<ElementId, number> } {
    // A value that is no finite number cannot be held constant, and solved with the one the text states instead the answer
    // would be of another run.
    if ([...store.values()].some((v) => typeof v === 'number' && !Number.isFinite(v))) return { solved: {}, ok: false, values: new Map() };
    const fixed = new Map<ElementId, number>();
    const scope = regionScope(model, this.behaviorId);
    for (const [name, v] of store) {
      if (typeof v !== 'number') continue;
      // The feature the run keeps under the name, and not one of a part inside that is named the same.
      const f = scope.feature(name) ?? scope.inside(name);
      if (f) fixed.set(f.id, v);
    }
    // Solve only the simulated CONTEXT's constraint network (scopeId), and report
    // only that context's features — so an unrelated part's same-named feature
    // can neither leak into `solved` nor collide with a real derived value.
    const result = solve(model, { fixed, scopeId: this.contextId });
    const out: Record<string, number> = {};
    for (const [id, val] of result.values) {
      if (!this.contextIds.has(id)) continue;
      const el = model.get(id);
      if (!el || el.attrs.isLibrary === true || !el.declaredName) continue;
      const meant = scope.feature(el.declaredName);
      if (meant === undefined || meant.id === id) out[el.declaredName] = val;
    }
    return { solved: out, ok: result.converged, values: result.values };
  }
}

/**
 * Convenience: build a session and drive it with `script` in one call, returning
 * the serialisable time-series.
 */
export function simulateStateMachine(
  model: Model,
  behaviorId: ElementId,
  script: SimStep[] = [],
  opts: SimOptions = {},
): SimTrace {
  model = pathValuesNested(model);
  return new SimulationSession(model, behaviorId, opts).run(script);
}

/**
 * Has the run come to rest at `sample`: is it complete, cut off
 * ({@link SimSample.cutOff}), or stopped at a step it does not take
 * ({@link SimSample.refused}) with the whole run stopped? No clock advance moves
 * such a run on, or none that is a run of the machine, so the Simulation tab's Play stops there rather
 * than re-run the interpreter over a growing script up to the sample cap. A
 * parallel machine whose one region stopped is not at rest: its other regions
 * run on ({@link SimRefusal.stopsRun}).
 */
export function simulationAtRest(sample: SimSample): boolean {
  return sample.complete || sample.cutOff !== undefined || sample.refused?.stopsRun === true;
}

/** A state in the text: `state def`, `state`, `exhibit state`. */
const STATES = new Set(['StateDefinition', 'StateUsage', 'ExhibitStateUsage']);

/**
 * Is `id` a state machine that can be time-stepped (a state definition, a state
 * or an `exhibit state`, whose own region holds at least one transition)?
 *
 * THE REGION, NOT EVERY DESCENDANT, the containment the interpreter runs over
 * (`runRegion`, `machineRegion`): a `state def` written inside is a machine
 * of its own. And the OUTERMOST state, as every walk has it (`stateMachinesIn`, `./mc/explore`): one inside it is performed as its
 * machine comes to it, and run by itself it would start from values no run gives it. Read over every descendant, a `state def Wrapper` holding only a
 * nested `state def Inner` was the Simulation tab's machine, `Inner` — the one
 * with the transitions — was never offered, and the run of `Wrapper` had no
 * state at all, since its region holds none of `Inner`'s.
 */
export function isSimulatable(model: Model, id: ElementId): boolean {
  const el = model.get(id);
  if (!el || !STATES.has(el.eClass) || !hasSteps(model, el)) return false;
  if (el.eClass === 'StateDefinition') return true;
  for (let p = el.ownerId === null ? undefined : model.get(el.ownerId); p !== undefined && !(isThing(p) && !ownsMachine(model, p)); p = p.ownerId === null ? undefined : model.get(p.ownerId)) {
    if (ownsMachine(model, p) || (STATES.has(p.eClass) && hasSteps(model, p))) return false;
  }
  return true;
}

/** A variation is a choice of its variants, each a machine of its own, and no state around them. */
const hasSteps = (model: Model, el: ElementRecord): boolean => (el.attrs.isVariation !== true || ownsMachine(model, el)) && machineRegion(model, el.id).descendants.some((e) => e.eClass === 'TransitionUsage');

/** The machines of the model a run can be made of, in the order they are written: what the Simulation tab offers and `simulate` takes. */
export const machinesToRun = (model: Model): ElementRecord[] => model.all().filter((el) => el.attrs.isLibrary !== true && isSimulatable(model, el.id));

/** Does the machine wait for a time anywhere (`accept after 5`, `after(n)`), in a step it has from its general too? */
export function hasWait(model: Model, id: ElementId): boolean {
  return machineRegion(model, id).descendants.some((e) => e.eClass === 'TransitionUsage' && afterDuration(e) !== undefined);
}

export { discoverTriggers };

/* ─────────────────────────────── helpers ─────────────────────────────── */

/** The name of a state, the one it redefines giving it where it states none. */
const stateName = (model: Model, id: ElementId): string => {
  const s = model.get(id);
  if (s === undefined) return '';
  // The end has the name it is written with (`then done`).
  return effectiveNameOf(model, s) ?? (s.eClass === 'DoneNode' ? 'done' : '');
};

/** Sum the discrete time advances of a driving script. */
function sumAdvances(script: StateStep[]): number {
  let t = 0;
  for (const s of script) if (typeof s === 'object' && s !== null) t += s.advance;
  return t;
}

/** A stable signature for a fired transition (id + endpoints + trigger). */
function fireKey(f: SimFire): string {
  return `${f.id} ${f.from} ${f.to} ${f.trigger}`;
}

/**
 * The multiset difference `next − prev` (by fire signature): the fires present in
 * the new cumulative list beyond the previous one, in `next` order. Correct even
 * when the interpreter concatenates fired lists by region (so a new fire from an
 * earlier-processed region lands in the middle, not the tail).
 */
function multisetDelta(prev: SimFire[], next: SimFire[]): SimFire[] {
  const counts = new Map<string, number>();
  for (const f of prev) {
    const k = fireKey(f);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const delta: SimFire[] = [];
  for (const f of next) {
    const k = fireKey(f);
    const c = counts.get(k) ?? 0;
    if (c > 0) counts.set(k, c - 1); // matched an already-reported fire
    else delta.push(f);
  }
  return delta;
}

/** The primitives of a value store, a number that is not finite in words, and the names of those that are. */
function snapshotValues(store: Map<string, unknown>): { values: Record<string, SimValue>; notFinite?: string[]; exact?: Record<string, string> } {
  const plain = [...store].filter(([, v]) => typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string');
  const exact = [...heldIn(store)].flatMap(([k, v]) => ((d) => (d === undefined ? [] : [[k, d] as const]))(exactDigits(v)));
  return { ...(reportedValues(plain) as { values: Record<string, SimValue>; notFinite?: string[] }), ...(exact.length === 0 ? {} : { exact: Object.fromEntries(exact) }) };
}

/**
 * The verdict of every constraint and requirement the simulated behaviour holds, over the values of the run: read as a
 * guard of the machine is ({@link evalStr}), with units, and with what is worked out from a value the run has changed
 * worked out again. A name that has no value so has the one the parametric solve found for its feature, if any.
 *
 * Only the behaviour's OWN constraints see the run's values: they are kept by bare name, and elsewhere in the model that
 * name may be another feature's.
 */
function checkConstraintsWithStore(
  model: Model,
  behaviorId: ElementId,
  shown: ReadonlyMap<string, unknown>,
  solved: ReadonlyMap<ElementId, number>,
): SimConstraintStatus[] {
  const store = heldIn(shown);
  const inScope = new Set<ElementId>(model.descendants(behaviorId).map((e) => e.id));
  inScope.add(behaviorId);
  const out: SimConstraintStatus[] = [];
  for (const el of model.ofKind('ConstraintUsage', 'RequirementUsage')) {
    if (el.attrs.isLibrary === true) continue;
    if (!inScope.has(el.id)) continue;
    // A `#prose` / `#prompt` statement binds nothing, so it has no status to
    // report: the Problems panel is silent about it and this panel must be too,
    // or the same statement is a violation in one surface and absent from the
    // other with no way for the author to tell which is right.
    if (isNonNormativeStatement(model, el.id)) continue;
    const expr = el.attrs.expression;
    if (typeof expr !== 'string' || expr.trim() === '') continue;
    // Its own names (a parameter it declares), then those around it, up to the machine's.
    const scope = scopeOver(runScope(model, el.id), regionScope(model, stateAround(model, el.id, behaviorId)));
    let v = evalStr(expr, store, scope);
    if (typeof v !== 'boolean' && solved.size > 0) {
      const over = new Map(store);
      for (const n of quantityRefsIn(expr) ?? []) {
        const f = scope.feature(n);
        if (f !== undefined && !store.has(n) && solved.has(f.id)) over.set(n, solved.get(f.id));
      }
      v = evalStr(expr, over, scope);
    }
    out.push({ id: el.id, name: el.declaredName ?? '', expression: expr, ...writtenBeside(model, el.id, expr), status: v === true ? 'satisfied' : v === false ? 'violated' : 'unknown' });
  }
  return out;
}

/** The innermost state of the machine `id` stands in, or the machine. */
function stateAround(model: Model, id: ElementId, machineId: ElementId): ElementId {
  for (let up = model.get(id)?.ownerId ?? null; up !== null; up = model.get(up)?.ownerId ?? null) {
    if (up === machineId || model.get(up)?.eClass === 'StateUsage') return up;
  }
  return machineId;
}
