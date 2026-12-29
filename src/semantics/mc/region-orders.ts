/**
 * What the regions of a parallel state do in one step, in every order the text allows.
 *
 * The substates of a parallel state "are performed concurrently" (SysML v2 §7.18.1, §7.18.2): nothing puts what one region does on
 * leaving its states, on its transition and on entering its states before or after what another does. Within one region the order is
 * given: the states are left innermost first, the effect starts "after the source state is deactivated, and must complete before the
 * target state is activated", and an entry comes before all else in its state (`succession entry then middle`,
 * StatePerformances::StatePerformance). So a step of several regions is a partial order of small steps, and where two regions touch
 * one value the result can depend on how they fall between each other.
 *
 * THE GRAIN. One assignment is one small step: its value is "evaluated at the time of the assignment" (§7.17.9) and given
 * "atomically" (§7.17.1). So is asking a guard. An action of several steps is not: a step of another region may fall between two of
 * them. This module performs a behaviour whole, so where more than one of its steps meets another region it says that it has not
 * followed every order ({@link Orders.unread}).
 *
 * WHAT NO ENTRY FALLS INTO. No transition is performed during an entry (`isRunToCompletion`, true by default; KerML 9.2.11.1). A
 * transition performance holds its guard, what it accepts and its effect (KerML 9.2.10.1), and the source is left between the guard
 * and the effect; the states inside the source end before the performance begins (`nonDoMiddle then self`, 9.2.11.2.2). So no entry
 * falls from the guard or the accept to the effect, one may fall between two exits further in, and a transition with neither
 * trigger nor guard holds its effect alone: an entry may fall between the exit of its source and that.
 *
 * A REGION DOES NOT WAIT FOR ANOTHER. One that has done its part of the step, or has none in it, may take a transition that needs no
 * event while another is still between two of its actions: nothing in the text holds it back, so a guard may read a value the other
 * holds for that moment only. It may wait as well. Both are followed.
 *
 * AN EVENT IS TAKEN BY ONE REGION (`./dispatch`), each that can in turn: it takes it as it comes, and the others only go on beside it.
 * The end of a wait is each region's own. It is accepted only by a state that was active when it came ("must end (arrive) during the
 * transitionLinkSource", 9.2.11.1), so a region that goes on first leaves it to the states it stays in.
 *
 * WHAT IS NOT FOLLOWED, AND SAID. A region that may go on while the state around it is already being left; a guard asked before
 * states further in are left, where the entry of another region changes what it reads; an action of several steps that another region
 * meets; and more orders than {@link MAX_ORDER_STATES} and {@link MAX_WALK_ORDER_STATES} can hold.
 *
 * WHERE NOTHING IS SHARED THERE IS ONE ORDER. A small step that meets nothing another region still has to do is taken at once: every
 * other place for it gives the same. So regions that touch no common value come to exactly one outcome, the declared one.
 */
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import type { Scope } from '../evaluate-model';
import { goesToOne } from './dispatch';
import {
  EffectNotApplied,
  type EnabledTransition,
  type MachineConfig,
  type ParConfig,
  type ParRegion,
  type StepInput,
  type StepResult,
  type Touch,
  type UndeterminedGuard,
  applyTransitionEffect,
  cascadeOf,
  dueAt,
  effectTouch,
  exitTouches,
  guardTouch,
  initialSubstate,
  isCompletion,
  isDwellLabel,
  isParallelState,
  machineRegion,
  meetsTwice,
  parallelRegions,
  priorityLevel,
  regionScope,
  regionShapes,
  regionsAllFinal,
  regionTransitions,
  runStatePhase,
  stepCandidates,
  stepSpan,
  touchOf,
  touchesMeet,
  triggerEquals,
  undecidedNow,
  followingBothWays,
  hashConfig,
} from './config';

/** The most states of one step, between two of its small steps, that are looked at. */
export const MAX_ORDER_STATES = 1_000;
/**
 * The most of them over all the steps of one walk. Past it the walk ends and says that it cannot tell: a count and no time, so that the
 * answer is the same on every machine. (Of the machines drawn to try this, none that was followed to its end took more than 12,000.)
 */
export const MAX_WALK_ORDER_STATES = 20_000;
/** The same of a walk where events may come between the small steps ({@link withEvents}): there are more orders, each looked at once. */
export const MAX_WALK_ORDER_STATES_BETWEEN = 2_000;
let left = Infinity;

/** Run `walk`, one walk or search over the steps of a machine, within {@link MAX_WALK_ORDER_STATES}. */
export function withinOrders<T>(walk: () => T, most = MAX_WALK_ORDER_STATES): T {
  const before = left;
  left = Math.min(left, most);
  try {
    return walk();
  } finally {
    left = before;
  }
}

/** Has the walk under way looked at as many as it may? */
export const ordersSpent = (): boolean => left <= 0;

/**
 * What one wider walk (`./dispatch`, 9) has followed: the states between two small steps, in all its steps together, for what comes of one is
 * the same whichever step led to it. A step that comes to one already followed ends there, and what it did until then is kept here.
 * So everything a step comes to has to be gone on from by whoever asks first, the question of a step without an event among them, and
 * the key of a state holds all that decides what comes of it. `once` is false beside another machine, where what was done on the way
 * decides too: there each step is followed by itself.
 */
export interface Followed {
  readonly once: boolean;
  readonly seen: Set<string>;
  readonly fired: Set<ElementId>;
  readonly visited: Set<ElementId>;
}
export const nothingFollowed = (once: boolean): Followed => ({ once, seen: new Set(), fired: new Set(), visited: new Set() });

/** The events that may come while a region is between two of its actions, none in a run; and what the walk has followed, where it asks for states alone. */
let coming: readonly string[] = [];
let followed: Followed | undefined;
/** Is what a step comes to told once only, so that no one who asks may leave any of it out? */
export const toldOnce = (): boolean => followed !== undefined;

/** Run `find`, which asks for orders, with `events` coming at any moment of the step but during an entry. */
export function withEvents<T>(events: readonly string[], known: Followed | undefined, find: () => T): T {
  const before = [coming, followed] as const;
  [coming, followed] = [events, known?.once === true ? known : undefined];
  try {
    return known === undefined ? find() : followingBothWays(find);
  } finally {
    [coming, followed] = before;
  }
}

type Phase = 'entry' | 'do' | 'exit';
type Performed = StepResult['effects']['performed'][number][];

/** What one region does next that nothing falls into. */
interface Small {
  readonly t: 'small';
  readonly id: string;
  /** The same for the same behaviour, wherever in the step it stands. */
  readonly what: string;
  readonly kind: Phase | 'effect';
  /** The transition it belongs to, where that has an effect: from its guard to its effect no entry comes between. */
  readonly within?: string;
  readonly touch: Touch;
  /** The actions it performs, and the scope they are read in. */
  readonly does: readonly ElementRecord[];
  readonly at: ElementId;
  readonly run: (store: Map<string, unknown>, performed: Performed) => void;
}
/** A region asking which of its transitions it takes. */
interface Choose {
  readonly t: 'choose';
  readonly path: string;
  readonly region: ParRegion;
  readonly input: StepInput;
  readonly guards: readonly Touch[];
  /** What each transition it may take does. */
  readonly ways: ReadonlyMap<ElementId, Way>;
  /** What it may do with no event before it asks. */
  readonly next: readonly Touch[];
  /** The guards that read what the exit of a state further in changes: by the text they are asked after it (`askedLater`, `./config`). */
  readonly late: readonly Touch[];
}
/** What taking one transition does, what the region is then, and whether no entry of another comes from its guard on. */
interface Way {
  readonly does: Prog;
  readonly becomes: ParRegion;
  readonly opens: boolean;
  /** Its guard, where states further in are left after it is asked. */
  readonly early?: Touch;
  readonly enters: readonly ElementId[];
}
/** A region that has done its part, and what it may do from there with no event. */
interface Rest {
  readonly t: 'rest';
  readonly path: string;
  readonly region: ParRegion;
  readonly next: readonly Touch[];
  /** It was entered in this step. */
  readonly fresh?: boolean;
  /** It is about to be left with the state around it. */
  readonly leaving?: boolean;
}
type Prog = Small | Choose | Rest | { readonly t: 'seq'; readonly xs: readonly Prog[] } | { readonly t: 'par'; readonly ids: readonly ElementId[]; readonly xs: readonly Prog[] };

const NOTHING: Prog = { t: 'seq', xs: [] };
const seq = (xs: readonly Prog[]): Prog => {
  const left = xs.filter((x) => x !== NOTHING);
  return left.length === 0 ? NOTHING : left.length === 1 ? left[0]! : { t: 'seq', xs: left };
};
const par = (ids: readonly ElementId[], xs: readonly Prog[]): Prog => (xs.every((x) => x === NOTHING) ? NOTHING : { t: 'par', ids, xs });

/** One end of a step: what it comes to, and the transitions taken, in the order they were taken in. */
export interface OrderOutcome {
  readonly store: ReadonlyMap<string, unknown>;
  readonly performed: Performed;
  readonly fired: readonly EnabledTransition[];
  /** The states entered by them. */
  readonly visited: readonly ElementId[];
  /** The regions that took a transition, by their place in the tree. */
  readonly became: ReadonlyMap<string, ParRegion>;
  /** The state a region came to and left again within the step, where one did: no configuration between two steps shows it. */
  readonly passed?: ElementId;
}

export interface Orders {
  readonly outcomes: readonly OrderOutcome[];
  /** Two regions that meet, with the value, where any do. */
  readonly met?: string;
  /** Why the outcomes may not be all there are, or absent. */
  readonly unread?: string;
  /** Guards that could not be decided on the way. */
  readonly undetermined: readonly UndeterminedGuard[];
}

/* ───────────────────────────── the small steps ───────────────────────────── */

const quoted = (model: Model, id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;

const TOUCHES = new WeakMap<object, Map<string, unknown>>();
/** `make()`, kept for as long as the names it was read by mean the same. */
function kept<T>(scope: object, key: string, make: () => T): T {
  let known = TOUCHES.get(scope);
  if (known === undefined) TOUCHES.set(scope, (known = new Map()));
  if (!known.has(key)) known.set(key, make());
  return known.get(key) as T;
}

function joinTouches(ts: readonly Touch[]): Touch {
  const all = <K extends keyof Touch>(k: K): Set<string> => new Set(ts.flatMap((t) => [...t[k]]));
  return { reads: all('reads'), writes: all('writes'), arrivals: all('arrivals'), readIds: all('readIds'), writeIds: all('writeIds'), farIds: all('farIds'), farNames: all('farNames') };
}

const phaseActs = (model: Model, stateId: ElementId, phase: Phase): ElementRecord[] => model.children(stateId).filter((c) => c.attrs.stateSubaction === phase);

/** What a state does on one phase, read in the scope of `at`. */
function phaseOf(model: Model, stateId: ElementId, phase: Phase, at: ElementId, path: string, within?: string): Prog {
  const acts = phaseActs(model, stateId, phase);
  if (acts.length === 0) return NOTHING;
  const scope = regionScope(model, at);
  return {
    t: 'small',
    id: `${path}${phase} ${stateId}`,
    what: `${phase} ${stateId}`,
    kind: phase,
    ...(within === undefined ? {} : { within }),
    touch: kept(scope, `${phase} ${stateId}`, () => joinTouches(acts.map((a) => touchOf(model, a, scope)))),
    does: acts,
    at,
    run: (store, performed) => runStatePhase(model, stateId, phase, store, scope, performed),
  };
}

const enterOf = (model: Model, stateId: ElementId, at: ElementId, path: string): Prog => seq([phaseOf(model, stateId, 'entry', at, path), phaseOf(model, stateId, 'do', at, path)]);

/** The regions of the parallel state `top`, which stand at `at` in the tree, as they are entered (`enterRegions`, `./parallel`). */
function entering(model: Model, top: ElementId, holder: ElementId, clock: number, path: string, at: string): { does: Prog; config: ParConfig; enters: ElementId[] } {
  const regs: ParRegion[] = [];
  const enters: ElementId[] = [];
  const xs = parallelRegions(model, top).map((r, i) => {
    const here = `${path}${i}.`;
    const first = enterOf(model, r.id, holder, here);
    enters.push(r.id);
    if (isParallelState(model, r.id)) {
      const inner = entering(model, r.id, top, clock, here, `${at}${i}.`);
      enters.push(...inner.enters);
      regs.push({ id: r.id, stack: [], entryTime: new Map(), par: inner.config });
      return seq([first, inner.does]);
    }
    const start = initialSubstate(model, r.id);
    const stack = start === null ? [] : cascadeOf(model, start, new Map());
    const last = stack.at(-1);
    const inner = last !== undefined && isParallelState(model, last) ? entering(model, last, r.id, clock, here, `${at}${i}.`) : undefined;
    const region: ParRegion = { id: r.id, stack, entryTime: new Map(stack.map((s) => [s, clock])), ...(inner === undefined ? {} : { par: inner.config }) };
    regs.push(region);
    enters.push(...stack, ...(inner?.enters ?? []));
    return seq([first, ...stack.map((s) => enterOf(model, s, r.id, here)), inner?.does ?? NOTHING, restOf(model, region, `${at}${i}`, { fresh: true })]);
  });
  return { does: par(regs.map((r) => r.id), xs), config: { id: top, regs }, enters };
}

/** The regions of `p` as they are left (`exitPar`, `./parallel`). */
function leaving(model: Model, p: ParConfig, holder: ElementId, path: string): Prog {
  return par(
    p.regs.map((r) => r.id),
    p.regs.map((r, i) => {
      const exits = seq([
        r.par === undefined ? NOTHING : leaving(model, r.par, r.id, `${path}${i}.`),
        ...[...r.stack].reverse().map((s) => phaseOf(model, s, 'exit', holder, `${path}${i}.`)),
        phaseOf(model, r.id, 'exit', holder, `${path}${i}.`),
      ]);
      return seq([restOf(model, r, `${path}${i}`, { leaving: true }), exits]);
    }),
  );
}

/**
 * What taking `choice` in `cfg` does, and the stack and regions it leaves (`stepConfig`, `./config`, with the regions around it).
 * `at` is where the regions of `cfg` stand in the tree.
 */
function taking(model: Model, cfg: MachineConfig, choice: EnabledTransition, path: string, at: string): Omit<Way, 'becomes'> & { becomes: Pick<ParRegion, 'stack' | 'entryTime' | 'par'>; kept: readonly ElementId[] } {
  const tr = choice.transition;
  const scope = regionScope(model, cfg.regionId);
  const { keep, above } = stepSpan(model, cfg, choice);
  const entered = [...above, ...cascadeOf(model, tr.target![0]!, cfg.history)];
  const effect = kept(scope, `effect ${tr.id}`, () => effectTouch(model, tr, scope));
  const guard = guardOf(model, tr, scope);
  const own = `${path}t ${tr.id} `;
  // From its guard, or what it accepts, to its effect it is one performance.
  const within = effect !== undefined && (guard !== undefined || !isCompletion(tr)) ? own : undefined;
  const last = entered.at(-1)!;
  const inner = isParallelState(model, last) ? entering(model, last, cfg.regionId, cfg.clock, `${own}in `, at) : undefined;
  const doing: Prog =
    effect === undefined
      ? NOTHING
      : { t: 'small', id: `${own}effect`, what: `effect ${tr.id}`, kind: 'effect', ...(within === undefined ? {} : { within }), touch: effect.touch, does: effect.acts, at: cfg.regionId, run: (store) => applyTransitionEffect(model, tr, store, scope) };
  const further = seq([
    cfg.par === undefined ? NOTHING : leaving(model, cfg.par, cfg.regionId, `${own}out `),
    ...cfg.stack.slice(choice.level + 1).reverse().map((s) => phaseOf(model, s, 'exit', cfg.regionId, own)),
  ]);
  return {
    opens: within !== undefined && !acts(further),
    ...(within !== undefined && guard !== undefined && acts(further) ? { early: guard } : {}),
    enters: [...entered, ...(inner?.enters ?? [])],
    does: seq([
      further,
      ...cfg.stack.slice(keep, choice.level + 1).reverse().map((s) => phaseOf(model, s, 'exit', cfg.regionId, own, within)),
      doing,
      ...entered.map((s) => enterOf(model, s, cfg.regionId, own)),
      inner?.does ?? NOTHING,
    ]),
    kept: cfg.stack.slice(0, keep),
    becomes: {
      stack: [...cfg.stack.slice(0, keep), ...entered],
      entryTime: new Map([...cfg.entryTime, ...entered.map((s) => [s, cfg.clock] as const)]),
      ...(inner === undefined ? {} : { par: inner.config }),
    },
  };
}

/** What asking the guard of `tr` reads. */
const guardOf = (model: Model, tr: ElementRecord, scope: Scope): Touch | undefined => kept(scope, `guard ${tr.id}`, () => guardTouch(model, tr, scope));

const viewOf = (cfg: MachineConfig, r: ParRegion, store: ReadonlyMap<string, unknown>): MachineConfig => ({
  regionId: r.id,
  stack: r.stack,
  store,
  clock: cfg.clock,
  entryTime: r.entryTime,
  history: cfg.history,
  ...(r.par === undefined ? {} : { par: r.par }),
  ...(cfg.beside === undefined ? {} : { beside: cfg.beside }),
});

/** Where the regions of `p` stand whose own transitions wait for `input`, in declaration order. */
function waiting(model: Model, p: ParConfig, input: Extract<StepInput, { kind: 'trigger' }>, path: string): string[] {
  return p.regs.flatMap((r, i) => [
    ...(regionTransitions(model, r.id).some((tr) => r.stack.includes(tr.source![0]!) && triggerEquals(tr, input.trigger)) ? [`${path}${i}`] : []),
    ...(r.par === undefined ? [] : waiting(model, r.par, input, `${path}${i}.`)),
  ]);
}

/**
 * The regions of `p` as they are offered `input`: each asks its own transitions, or passes the input to the regions it ends in. With
 * `taker`, only the region that stands there does, and the others have no part in the step.
 */
function offering(model: Model, cfg: MachineConfig, p: ParConfig, input: StepInput, path: string, taker?: string): Prog {
  return par(
    p.regs.map((r) => r.id),
    p.regs.map((r, i) => {
      const here = `${path}${i}`;
      const after = (x: ParRegion): Prog => restOf(model, x, here);
      if (taker !== undefined && taker !== here) {
        return taker.startsWith(`${here}.`) ? seq([offering(model, cfg, r.par!, input, `${here}.`, taker), after(r)]) : idleRegion(model, r, here);
      }
      const asks = asking(model, cfg, r, input, here, after);
      // A region's own transitions and those of the regions it ends in never take one event (`parallelRefusal`), and it goes on
      // with none only once those are all final.
      const inner = r.par !== undefined && (asks === undefined || (input.kind === 'completion' && !regionsAllFinal(model, regionShapes(r.par))));
      if (inner) return seq([offering(model, cfg, r.par!, input, `${here}.`), after(r)]);
      if (asks === undefined) return after(r);
      // The regions it ends in may go on before it leaves them.
      return r.par === undefined || input.kind === 'completion' ? asks : seq([idle(model, r.par, `${here}.`, { leaving: true }), asks]);
    }),
  );
}

/**
 * The region `r`, which stands at `here` in the tree, asking its own transitions: of `held` alone, where the event came while only
 * those were active. `after` is what follows, by the region as it then is and the states it stayed in.
 */
function asking(model: Model, cfg: MachineConfig, r: ParRegion, input: StepInput, here: string, after: (x: ParRegion, stayed: readonly ElementId[]) => Prog, held?: readonly ElementId[]): Choose | undefined {
  const view = viewOf(cfg, r, cfg.store);
  const scope = regionScope(model, r.id);
  const mine = regionTransitions(model, r.id).filter(
    (tr) => (held ?? r.stack).includes(tr.source![0]!) && r.stack.includes(tr.source![0]!) && (input.kind === 'trigger' ? triggerEquals(tr, input.trigger) : input.kind === 'timeout' ? dueAt(model, view, tr) !== undefined : isCompletion(tr)),
  );
  if (mine.length === 0) return undefined;
  const ways = new Map(
    mine.map((tr) => {
      const { becomes, does, kept: stayed, ...way } = taking(model, view, { transition: tr, level: r.stack.indexOf(tr.source![0]!), label: '' }, `${here}.`, `${here}.`);
      const region: ParRegion = { id: r.id, ...becomes };
      return [tr.id, { ...way, does: seq([does, after(region, stayed)]), becomes: region }] as const;
    }),
  );
  const late = mine.flatMap((tr) => {
    const guard = guardOf(model, tr, scope);
    const inside = [...r.stack.slice(r.stack.indexOf(tr.source![0]!) + 1), ...(r.par === undefined ? [] : statesIn(r.par))];
    return guard !== undefined && inside.some((s) => exitTouches(model, s, scope).some((t) => meet(t, guard))) ? [guard] : [];
  });
  return { t: 'choose', path: here, region: r, input, late, guards: mine.flatMap((tr) => guardOf(model, tr, scope) ?? []), ways, next: input.kind === 'completion' ? [] : chaseTouches(model, r) };
}

const statesIn = (p: ParConfig): ElementId[] => p.regs.flatMap((r) => [r.id, ...r.stack, ...(r.par === undefined ? [] : statesIn(r.par))]);

/** The regions of `p` as they stand, none of them doing anything in the step. */
const idle = (model: Model, p: ParConfig, path: string, how: Pick<Rest, 'leaving'> = {}): Prog =>
  par(p.regs.map((r) => r.id), p.regs.map((r, i) => idleRegion(model, r, `${path}${i}`, how)));

const idleRegion = (model: Model, r: ParRegion, path: string, how: Pick<Rest, 'leaving'> = {}): Prog =>
  seq([r.par === undefined ? NOTHING : idle(model, r.par, `${path}.`, how), restOf(model, r, path, how)]);

/**
 * What a region that has done its part may come to do with no event, by its own transitions: the regions it ends in have such an end
 * of their own, beside it.
 */
function restOf(model: Model, region: ParRegion, path: string, how: Pick<Rest, 'fresh' | 'leaving'> = {}): Prog {
  const next = chaseTouches(model, region, how.leaving);
  return next.length === 0 ? NOTHING : { t: 'rest', path, region, next, ...how };
}

/**
 * Everything a region may come to read and change from where it stands with no event at all, one transition after the other; with the
 * events that are `coming` too, unless `alone`.
 */
function chaseTouches(model: Model, region: ParRegion, alone = false): readonly Touch[] {
  const scope = regionScope(model, region.id);
  const withAny = coming.length > 0 && !alone;
  return kept(scope, `chase ${withAny ? 'any ' : ''}${region.stack.join(' ')}`, () => {
    const transitions = regionTransitions(model, region.id).filter((tr) => withAny || isCompletion(tr));
    const { parentOf } = machineRegion(model, region.id);
    const standing = new Set(region.stack);
    const out: Touch[] = [];
    const taken = new Set<ElementId>();
    const phases = (s: ElementId, ps: readonly Phase[]): void => {
      for (const p of ps) for (const a of phaseActs(model, s, p)) out.push(touchOf(model, a, scope));
    };
    for (let more = true; more; ) {
      more = false;
      for (const tr of transitions) {
        if (taken.has(tr.id) || !standing.has(tr.source![0]!)) continue;
        taken.add(tr.id);
        more = true;
        for (const t of [guardTouch(model, tr, scope), effectTouch(model, tr, scope)?.touch]) if (t !== undefined) out.push(t);
        // Every state it may leave or enter: those around its two ends and all inside them.
        for (const [end, ps] of [[tr.source![0]!, ['exit']], [tr.target![0]!, ['entry', 'do', 'exit']]] as const) {
          const around: ElementId[] = [];
          for (let s: ElementId | null | undefined = end; s !== null && s !== undefined && s !== region.id; s = parentOf(s)) around.push(s);
          const within = machineRegion(model, end).descendants.filter((e) => e.eClass === 'StateUsage').map((e) => e.id);
          for (const s of [...around, ...within]) {
            phases(s, ps);
            if (ps.length > 1) standing.add(s);
          }
          // What a parallel state inside goes on to do is all of what it holds.
          if (ps.length > 1) {
            for (const s of [end, ...within].filter((x) => isParallelState(model, x))) {
              for (const x of machineRegion(model, s).transitions) for (const t of [guardTouch(model, x, scope), effectTouch(model, x, scope)?.touch]) if (t !== undefined) out.push(t);
            }
          }
        }
      }
    }
    return out;
  });
}

/** Everything a region may ever read and change. */
export function regionTouches(model: Model, regionId: ElementId): Touch[] {
  const scope = regionScope(model, regionId);
  const view = machineRegion(model, regionId);
  return [regionId, ...view.descendants.filter((e) => e.eClass === 'StateUsage').map((e) => e.id)]
    .flatMap((s) => (['entry', 'do', 'exit'] as const).flatMap((p) => phaseActs(model, s, p)))
    .map((a) => touchOf(model, a, scope))
    .concat(view.transitions.flatMap((tr) => [guardTouch(model, tr, scope), effectTouch(model, tr, scope)?.touch].flatMap((t) => t ?? [])));
}

/* ─────────────────────────────── the orders ──────────────────────────────── */

const PENDING = new WeakMap<Prog, readonly Touch[]>();
/** Everything `p` may still read and change. */
function pending(p: Prog): readonly Touch[] {
  let known = PENDING.get(p);
  if (known === undefined) {
    known =
      p.t === 'small' ? [p.touch] : p.t === 'rest' ? p.next : p.t === 'choose' ? [...p.guards, ...p.next, ...[...p.ways.values()].flatMap((w) => pending(w.does))] : p.xs.flatMap(pending);
    PENDING.set(p, known);
  }
  return known;
}
/** Where a region stands, as text. */
const shapeOf = (r: ParRegion): string => `${r.id}[${r.stack.join(' ')}${r.par === undefined ? '' : `{${r.par.regs.map(shapeOf).join(' ')}}`}]`;
/** What is left to do in `p`, as text. */
const leftOf = (p: Prog): string =>
  p.t === 'small' ? p.id : p.t === 'rest' ? `rest ${p.path} ${p.fresh === true ? 'fresh ' : ''}${p.leaving === true ? 'leaving ' : ''}${shapeOf(p.region)}` : p.t === 'choose' ? `choose ${p.path} ${p.input.kind === 'trigger' ? p.input.trigger : p.input.kind} ${[...p.ways.keys()].join(' ')} ${shapeOf(p.region)}` : `${p.t}(${p.xs.map(leftOf).join(',')})`;
/** Is anything of the step itself left in `p`? */
const acts = (p: Prog): boolean => p.t === 'small' || p.t === 'choose' || ((p.t === 'seq' || p.t === 'par') && p.xs.some(acts));

/** Is there a region in `p` that has done its part and is not about to be left? */
const stays = (p: Prog): boolean => (p.t === 'rest' ? p.leaving !== true : (p.t === 'seq' || p.t === 'par') && p.xs.some(stays));

/** The regions of `p` that are left in this step and still stand. */
const beingLeft = (p: Prog): Rest[] => (p.t === 'rest' ? (p.leaving === true ? [p] : []) : p.t === 'seq' || p.t === 'par' ? p.xs.flatMap(beingLeft) : []);

/** A small step that can come next, what is left once it has, and what stands beside it, with the two regions. */
interface Ready {
  readonly head: Small | Choose | Rest;
  readonly then: (rest: Prog) => Prog;
  readonly beside: readonly { readonly prog: Prog; readonly mine: ElementId; readonly other: ElementId }[];
}

function ready(p: Prog): Ready[] {
  switch (p.t) {
    case 'seq': {
      const [first, ...after] = p.xs;
      if (first === undefined) return [];
      const heads = ready(first).map((r) => ({ ...r, then: (x: Prog) => seq([r.then(x), ...after]) }));
      if (acts(first)) return heads;
      // A region that has done its part holds nothing up. One being left goes on no more.
      const beside = stays(first) ? [first] : [];
      return [...heads, ...ready(seq(after)).map((r) => ({ ...r, then: (x: Prog) => seq([...beside, r.then(x)]) }))];
    }
    case 'par':
      return p.xs.flatMap((x, i) =>
        ready(x).map((r) => ({
          head: r.head,
          then: (y: Prog) => par(p.ids, p.xs.map((o, k) => (k === i ? r.then(y) : o))),
          beside: [...r.beside, ...p.xs.flatMap((o, k) => (k === i || o === NOTHING ? [] : [{ prog: o, mine: p.ids[i]!, other: p.ids[k]! }]))],
        })),
      );
    default:
      return [{ head: p, then: (x) => x, beside: [] }];
  }
}

/** The value two touches meet over, as a sentence names it. */
function metOver(model: Model, a: Touch, b: Touch): string {
  for (const [w, o] of [[a, b], [b, a]] as const) {
    for (const n of w.writes) if (n !== '*' && (o.reads.has(n) || o.writes.has(n))) return `\`${n}\``;
    for (const id of w.writeIds) if (o.readIds.has(id) || o.writeIds.has(id)) return quoted(model, id);
  }
  return 'a value this reading cannot name';
}

interface Under {
  prog: Prog;
  store: ReadonlyMap<string, unknown>;
  performed: Performed;
  fired: EnabledTransition[];
  visited: readonly ElementId[];
  became: ReadonlyMap<string, ParRegion>;
  passed: ElementId | undefined;
  /** The transitions being performed whose effect is still to come. */
  open: ReadonlySet<string>;
  /** The guards asked before states further in are left, by the transition, until its source is. */
  early: ReadonlyMap<string, Touch>;
  /** The small steps taken, whatever their order: one character each ({@link follow}), sorted. */
  done: string;
}

const STORE_KEYS = new WeakMap<ReadonlyMap<string, unknown>, string>();
/** `v` where JSON keeps it apart from every other value, and a pair no value is where it does not. */
const apart = (_: string, v: unknown): unknown => (v === undefined || (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0))) || typeof v === 'bigint' ? { [typeof v]: String(v) } : v);
/** A store as text. None is changed once it is asked about. */
export function storeKey(s: ReadonlyMap<string, unknown>): string {
  let known = STORE_KEYS.get(s);
  if (known === undefined) STORE_KEYS.set(s, (known = JSON.stringify([...s].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)), apart)));
  return known;
}

const MEET = new WeakMap<Touch, WeakMap<Touch, boolean>>();
/** {@link touchesMeet}, asked once: a touch is kept for as long as the names it was read by mean the same. */
function meet(a: Touch, b: Touch): boolean {
  let known = MEET.get(a);
  if (known === undefined) MEET.set(a, (known = new WeakMap()));
  let is = known.get(b);
  if (is === undefined) known.set(b, (is = touchesMeet(a, b)));
  return is;
}

/** What a small step makes of a store: the values after it and the actions performed, or why it is not performed. */
type Did = { readonly store: ReadonlyMap<string, unknown>; readonly performed: Performed } | { readonly not: string };
const DID = new WeakMap<object, Map<string, Did>>();
/** The most answers kept for the names of one place. */
const MAX_DID = 20_000;

/** `h` on `store`: the same step on the same values comes to the same, so it is performed once. */
function perform(model: Model, h: Small, store: ReadonlyMap<string, unknown>): Did {
  const scope = regionScope(model, h.at);
  let known = DID.get(scope);
  if (known === undefined || known.size > MAX_DID) DID.set(scope, (known = new Map()));
  const key = `${h.what}#${storeKey(store)}`;
  let did = known.get(key);
  if (did === undefined) {
    const after = new Map(store);
    const performed: Performed = [];
    try {
      h.run(after, performed);
      did = { store: after, performed };
    } catch (e) {
      if (!(e instanceof EffectNotApplied)) throw e;
      did = { not: e.message };
    }
    known.set(key, did);
  }
  return did;
}

const without = <T>(m: ReadonlyMap<string, T>, key: string): ReadonlyMap<string, T> => (m.has(key) ? new Map([...m].filter(([k]) => k !== key)) : m);

/** How far the orders are followed: `first`, only the transition a run takes of several; `tell`, only until a second end is found. */
interface Extent {
  readonly first?: boolean;
  readonly tell?: boolean;
}

function follow(model: Model, cfg: MachineConfig, prog: Prog, { first = false, tell = false }: Extent = {}, what = ''): Orders {
  const outcomes = new Map<string, OrderOutcome>();
  const seen = new Set<string>();
  const undetermined: UndeterminedGuard[] = [];
  let met: string | undefined;
  let unread: string | undefined;
  const todo: Under[] = [{ prog, store: new Map(cfg.store), performed: [], fired: [], visited: [], became: new Map(), passed: undefined, open: new Set(), early: new Map(), done: '' }];
  // Where the machine stood, for the states between: those of one place are the same whatever the step (`whole`, above all what was left).
  const from = followed === undefined ? '' : `${hashConfig({ ...cfg, store: new Map() })}~${what}`;
  // Steps and stores by number: the same few are met again and again, and their names are long.
  const steps = new Map<string, number>();
  const stores = new Map<string, number>();
  const storeOf = new Map<ReadonlyMap<string, unknown>, number>();
  const numberIn = (all: Map<string, number>, key: string): number => {
    const known = all.get(key);
    if (known === undefined) all.set(key, all.size);
    return known ?? all.size - 1;
  };
  /** `done` and the step `id`. */
  const and = (done: string, id: string): string => {
    const c = String.fromCharCode(numberIn(steps, id));
    let i = done.length;
    while (i > 0 && done[i - 1]! > c) i--;
    return done.slice(0, i) + c + done.slice(i);
  };
  const placeOf = (u: Under): string => `${leftOf(u.prog)}#${[...u.became].map(([k, x]) => `${k}:${shapeOf(x)}`).sort().join('|')}`;
  const add = (u: Under): void => {
    if (followed !== undefined) {
      // States alone are asked for: what was done on the way is noted at once, and where the regions stand is all that is followed.
      for (const f of u.fired) followed.fired.add(f.transition.id);
      for (const v of u.visited) followed.visited.add(v);
      const whole = `${from}#${storeKey(u.store)}#${[...u.open].sort().join(' ')}#${placeOf(u)}`;
      if (followed.seen.has(whole)) return;
      followed.seen.add(whole);
      seen.add(whole);
      todo.push({ ...u, fired: u.fired.slice(0, 1), visited: [], performed: [], done: '' });
      return;
    }
    let store = storeOf.get(u.store);
    if (store === undefined) storeOf.set(u.store, (store = numberIn(stores, storeKey(u.store))));
    // With events coming a region may go round in the step, and what it has done has no end: where it stands and what it took once has.
    const did = coming.length === 0 ? u.done : `${placeOf(u)}#${[...new Set(u.fired.map((f) => numberIn(steps, `>${f.transition.id}`)))].sort().join(' ')}`;
    const key = `${store}#${[...u.open].map((o) => numberIn(steps, o)).join(' ')}#${did}`;
    if (seen.has(key)) return;
    seen.add(key);
    todo.push(u);
  };
  /** The region as it is now, with what the regions it ends in have come to. */
  const nowOf = (u: Under, r: ParRegion, path: string): ParRegion => (r.par === undefined ? r : { ...r, par: regionsAfter(r.par, u, `${path}.`) });
  /** `u` with the transitions `ways` of the region at `h.path` taken, one each. */
  const taken = (u: Under, r: Ready, h: Choose, ways: readonly EnabledTransition[], alone: boolean, fresh = false): Under[] =>
    ways.map((e): Under => {
      const way = h.ways.get(e.transition.id)!;
      const own = `${h.path}.t ${e.transition.id} `;
      const became = new Map([...u.became].filter(([k]) => !k.startsWith(`${h.path}.`)));
      return {
        ...u,
        prog: r.then(way.does),
        fired: [...u.fired, e],
        visited: [...u.visited, ...way.enters],
        became: became.set(h.path, way.becomes),
        passed: u.passed ?? (fresh || u.became.has(h.path) ? h.region.stack.at(-1) : undefined),
        open: way.opens && !alone ? new Set([...u.open, own]) : u.open,
        early: way.early === undefined ? u.early : new Map([...u.early, [own, way.early]]),
        done: and(u.done, `${h.path}>${e.transition.id}`),
      };
    });
  /** Take the head of `r` from `u`. */
  const take = (u: Under, r: Ready, alone: boolean): Under[] => {
    const h = r.head;
    if (h.t === 'rest') return [{ ...u, prog: r.then(NOTHING) }];
    if (h.t === 'small') {
      const did = perform(model, h, u.store);
      if ('not' in did) {
        // In this order it cannot be performed: what comes of it is not known, and the order written has its own refusal.
        unread ??= `in one order of the regions, ${did.not}`;
        return [];
      }
      const open = new Set(u.open);
      if (h.kind === 'effect') open.delete(h.within ?? '');
      else if (h.within !== undefined && !alone) open.add(h.within);
      return [{ ...u, store: did.store, performed: did.performed.length === 0 ? u.performed : [...u.performed, ...did.performed], open, early: h.within === undefined ? u.early : without(u.early, h.within), prog: r.then(NOTHING), done: and(u.done, h.id) }];
    }
    if (unread === undefined && h.late.some((g) => r.beside.some((b) => pending(b.prog).some((t) => meet(t, g))))) {
      unread = `a guard of ${quoted(model, h.region.id)} is asked once the states further in are left, which changes what it reads, and what another region does may fall between the two`;
    }
    const found = stepCandidates(model, viewOf(cfg, h.region, u.store), h.input);
    for (const x of found.undetermined) if (!undetermined.some((y) => y.transition.id === x.transition.id)) undetermined.push(x);
    const enabled = found.enabled.filter((e) => h.ways.has(e.transition.id));
    const priority = enabled.length === 0 ? 0 : priorityLevel(enabled);
    const open = enabled.filter((e) => e.level >= priority);
    const ways = first ? open.slice(0, 1) : open;
    const out = taken(u, r, h, ways, alone);
    // A wait of one region need not be over with another's (`candidatesOf`).
    if (ways.every((e) => e.maybe === true) || (!first && h.input.kind === 'trigger' && isDwellLabel(h.input.trigger))) {
      out.push({ ...u, prog: r.then(idleRegion(model, h.region, h.path)), done: and(u.done, `${h.path}>`) });
    }
    return out;
  };
  /** Say so where the region of `l`, which is being left with the state around it, may take a transition with no event in `u`. */
  const mayGoOn = (u: Under, l: Rest, say: () => string): void => {
    const found = stepCandidates(model, viewOf(cfg, nowOf(u, l.region, l.path), u.store), { kind: 'completion' });
    if (found.enabled.length > 0 || undecidedNow(found.undetermined)) unread ??= `${say()}, and ${quoted(model, l.region.id)} may go on with no event before the state around it is left`;
  };
  /**
   * What `u` comes to where the region of the head of `r` does not wait for the others and takes a transition that needs no event now.
   * One that has not yet been asked about the event leaves it to the states it stays in.
   */
  const goOn = (u: Under, r: Ready, say: () => string): Under[] => {
    const h = r.head as Rest | Choose;
    const asked = h.t === 'choose' ? h.input : undefined;
    const region = nowOf(u, h.region, h.path);
    const leaving = h.t === 'rest' && h.leaving === true;
    const out: Under[] = [];
    // (A region that is being left takes no event any more: one that came before is one it took before.)
    for (const input of [{ kind: 'completion' } as const, ...(leaving ? [] : coming.map((trigger) => ({ kind: 'trigger', trigger }) as const))]) {
      const found = stepCandidates(model, viewOf(cfg, region, u.store), input);
      if (found.enabled.length === 0 && !undecidedNow(found.undetermined)) continue;
      if (leaving || undecidedNow(found.undetermined)) {
        unread ??= `${say()}, and ${quoted(model, h.region.id)} may go on with ${input.kind === 'completion' ? 'no event' : 'an event'} before ${leaving ? 'the state around it is left' : 'the other has done its part of the step'}`;
        continue;
      }
      const rests = (x: ParRegion): Prog => restOf(model, x, h.path);
      const asks = asking(model, cfg, region, input, h.path, (x, stayed) => (asked === undefined ? undefined : asking(model, cfg, x, asked, h.path, rests, stayed)) ?? rests(x));
      if (asks === undefined) continue;
      met ??= say();
      const priority = priorityLevel(found.enabled);
      const open = found.enabled.filter((e) => e.level >= priority);
      out.push(...taken(u, r, asks, first ? open.slice(0, 1) : open, false, h.t === 'rest' && h.fresh === true));
    }
    return out;
  };

  const most = followed !== undefined ? MAX_WALK_ORDER_STATES_BETWEEN : MAX_ORDER_STATES;
  // (Where a region may go round in the step, the shortest way to each state is looked at first.)
  for (let at = 0; coming.length > 0 ? at < todo.length : todo.length > 0; at++) {
    const u = coming.length > 0 ? todo[at]! : todo.pop()!;
    if (seen.size > most || (met !== undefined && seen.size > left)) {
      unread ??= `${met ?? 'its regions meet'}, and there are more orders than are followed (${seen.size > most ? `${most} states of one step` : `${coming.length > 0 ? MAX_WALK_ORDER_STATES_BETWEEN : MAX_WALK_ORDER_STATES} states over all the steps of one walk`})`;
      break;
    }
    const now = ready(u.prog).filter((r) => r.head.t !== 'rest' || r.beside.some((b) => acts(b.prog)));
    if (now.length === 0) {
      const key = `${storeKey(u.store)}#${u.fired.map((f) => f.transition.id).sort().join('|')}#${coming.length > 0 ? placeOf(u) : [...u.became.keys()].sort().join('|')}`;
      if (!outcomes.has(key)) outcomes.set(key, { store: u.store, performed: u.performed, fired: u.fired, visited: u.visited, became: u.became, ...(u.passed === undefined ? {} : { passed: u.passed }) });
      if (tell && outcomes.size > 1) break;
      continue;
    }
    const meets = (r: Ready): { a: Touch; b: Touch; mine: ElementId; other: ElementId } | undefined => {
      const mine = r.head.t === 'small' ? [r.head.touch] : r.head.t === 'choose' ? [...r.head.guards, ...r.head.next] : r.head.next;
      for (const side of r.beside) for (const b of pending(side.prog)) for (const a of mine) if (meet(a, b)) return { a, b, mine: side.mine, other: side.other };
      return undefined;
    };
    const with_ = now.map((r) => ({ r, m: meets(r) }));
    // What meets nothing is taken at once: any other place for it gives the same.
    const free = with_.find((x) => x.m === undefined);
    if (free !== undefined) {
      const next = take(u, free.r, true);
      if (next.length === 1) todo.push(next[0]!);
      else for (const x of next) add(x);
      continue;
    }
    for (const { r, m } of with_) {
      const say = (): string => `${quoted(model, m!.mine)} and ${quoted(model, m!.other)} both touch ${metOver(model, m!.a, m!.b)}`;
      const h = r.head;
      if (h.t === 'rest' || (h.t === 'choose' && h.next.length > 0 && r.beside.some((b) => acts(b.prog)))) for (const x of goOn(u, r, say)) add(x);
      if (h.t === 'rest') continue;
      met ??= say();
      if (h.t === 'small' && h.kind === 'entry') {
        // No transition is performed during an entry, and none begins before the entry is over.
        if (u.open.size > 0) continue;
        if (unread === undefined && [...u.early.values()].some((g) => meet(g, h.touch))) unread = `${say()}, which a guard was asked about before states further in were left`;
      }
      if (h.t === 'small' && unread === undefined) {
        const others = r.beside.flatMap((b) => pending(b.prog));
        if (meetsTwice(model, h.does, regionScope(model, h.at), (t) => others.some((o) => touchesMeet(t, o)))) {
          unread = `${say()}, and what the ${h.kind === 'effect' ? 'effect of a transition' : `${h.kind} action`} of ${quoted(model, m!.mine)} does with it takes several steps, between which the other may come`;
        }
      }
      for (const x of take(u, r, false)) {
        if (h.t === 'small' && unread === undefined) for (const l of r.beside.flatMap((b) => beingLeft(b.prog))) if (l.next.some((t) => meet(t, h.touch))) mayGoOn(x, l, say);
        add(x);
      }
    }
  }
  if (met !== undefined) left -= seen.size; // (a step in which nothing meets has one order, and costs none)
  return { outcomes: [...outcomes.values()], undetermined, ...(met === undefined ? {} : { met }), ...(unread === undefined ? {} : { unread }) };
}

/* ──────────────────────────────── the asks ───────────────────────────────── */

/**
 * The regions of `cfg` offered one input, in every order: every outcome, one in which none took anything among them. Where a region
 * has several transitions each is followed, or, with `first`, only the first, which is the one a run takes. One event is taken by one
 * region, each in turn, or with `first` by the first that can.
 */
export function inputOrders(model: Model, cfg: MachineConfig, input: StepInput, extent: Extent = {}): Orders {
  if (input.kind === 'trigger' && goesToOne(input.trigger)) {
    const all: { outcomes: OrderOutcome[]; undetermined: UndeterminedGuard[]; met?: string; unread?: string } = { outcomes: [], undetermined: [] };
    for (const taker of waiting(model, cfg.par!, input, '')) {
      const one = follow(model, cfg, offering(model, cfg, cfg.par!, input, '', taker), extent);
      const takes = one.outcomes.filter((o) => o.fired.length > 0);
      all.undetermined.push(...one.undetermined);
      if (takes.length === 0) continue;
      all.outcomes.push(...takes);
      all.met ??= one.met;
      all.unread ??= one.unread;
      if (extent.first === true) break;
    }
    return all;
  }
  return follow(model, cfg, offering(model, cfg, cfg.par!, input, ''), extent);
}

/** `choice`, a transition around the regions of `cfg` or into a parallel state, with what those regions do in every order. */
export function stepOrders(model: Model, cfg: MachineConfig, choice: EnabledTransition, extent: Extent = {}): Orders {
  return follow(model, cfg, taking(model, cfg, choice, '', '').does, extent, choice.transition.id);
}

/** The regions of the parallel state that ends the stack of `cfg`, entered in every order. */
export function entryOrders(model: Model, cfg: MachineConfig, extent: Extent = {}): Orders {
  return follow(model, cfg, entering(model, cfg.stack.at(-1)!, cfg.regionId, cfg.clock, '', '').does, extent);
}

/** What `outcome` leaves of the regions `p`, which stand at `path` in the tree. */
export function regionsAfter(p: ParConfig, outcome: Pick<OrderOutcome, 'became'>, path = ''): ParConfig {
  if (outcome.became.size === 0) return p;
  return {
    id: p.id,
    regs: p.regs.map((r, i) => {
      const now = outcome.became.get(`${path}${i}`) ?? r;
      return now.par === undefined ? now : { ...now, par: regionsAfter(now.par, outcome, `${path}${i}.`) };
    }),
  };
}
