/**
 * The explorer's reading of a parallel state (SysML v2 §7.18.2) — the SAME reading `runHierRegion`
 * (`../execute.ts`) performs, so that `reach` and `check-behaviour` decide the machine the simulator runs.
 *
 * WHAT IS EXPLORED. A parallel state `p` nested in an ordinary machine, entered as a whole. A configuration that is in
 * `p` carries one active stack per region (`MachineConfig.par`). An event is taken by ONE region (`./dispatch`), any that
 * has a transition enabled on it: each is explored, the first written being the interpreter's, and within the region the
 * innermost level first, every enabled one there. The end of a wait is each region's own, and so is offered to all of them,
 * each seeing the store the previous one left. An event that leaves `p` (or a state that holds it) exits every region first. Trigger-less transitions of a region are chased, region by region, as
 * ordinary completion steps.
 *
 * A PARALLEL MACHINE ROOT (`state def M parallel { state nav {…} state comms {…} }`) is that same parallel state with
 * the machine as `p`: it opens in `[M]` with every child state entered as a region ({@link rootConfig}), nothing
 * leaves it, and the walk is the one below.
 *
 * NESTED PARALLEL STATES. A region whose active stack ends in a parallel state enters that state's regions too
 * (depth first; `ParRegion.par`), so the active regions form a tree. Declaration order is FLATTENED depth first: an
 * event is looked for a taker in the first region, then to the regions of the parallel state that region ends in, then to the
 * next region, and so on. A region's own transitions (those that leave the nested state or a state that holds it)
 * and the nested regions are never both enabled on one event (refused statically, below), so within a region the
 * nested regions follow it. A completion chases the nested regions first, then the region. The nested parallel state
 * completes when all its regions are final; leaving it exits its regions (inner first) before the state itself.
 *
 * A REGION THAT IS ITSELF A PARALLEL STATE has no stack of its own (`ParRegion.stack` is empty): its substates are regions of it,
 * entered at once, offered events in the same flattened order, final when they all are, exited inner first.
 *
 * WHAT IS REFUSED (`parallelRefusal`), with the interpreter's own reasons where it refuses too: a region that is
 * an entry action naming a start, a history state inside, a
 * transition between regions or out of one, a step into a region, a region with an unread start, a COUPLED parallel
 * state of more than {@link MAX_ORDERED_REGIONS} regions — and two reasons the explorer adds:
 *   - an event a region takes AND a transition leaving `p` (or a state holding it) takes: the interpreter stops there
 *     rather than choose; the explorer refuses the trigger statically.
 *   - a timed (`after`) transition inside a region, which the interpreter never fires in a region.
 */
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import {
  type EnabledTransition,
  type MachineConfig,
  type ParConfig,
  type ParRegion,
  type StepEffects,
  type StepInput,
  type StepResult,
  type UndeterminedGuard,
  type StepCandidates,
  actionsNamed,
  activeStatesOf,
  cascadeOf,
  regionDwellRefusal,
  isDwellLabel,
  entryControlEdges,
  entryStartUnreadOf,
  hashConfig,
  initialConfig,
  endRoot,
  machineEnded,
  openRoot,
  regionShapes,
  isCompletion,
  isFinalState,
  regionsAllFinal,
  isHistoryComposite,
  isHistoryPseudostate,
  isParallelState,
  machineRegion,
  parallelRegions,
  performedActions,
  priorityLevel,
  regionScope,
  runStatePhase,
  stepCandidates,
  stepConfig,
  strAttr,
  touchesMeet,
  triggerLabelOf,
  undecidedNow,
} from './config';

import { goesToOne } from './dispatch';
import type { Outside } from './outside';
import { type Followed, type OrderOutcome, type Orders, entryOrders, inputOrders, regionTouches, regionsAfter, stepOrders, toldOnce, withEvents } from './region-orders';

export { regionsAllFinal };

/**
 * May an event come before the completion transitions due here? A state whose do action goes on is not complete, and an event may
 * come before that action is done (SysML v2 §7.18.2, §7.18.3). A run performs a do action at once, so it never takes such a step.
 */
export function eventBeforeDone(model: Model, enabled: readonly EnabledTransition[]): boolean {
  return enabled.length > 0 && enabled.flatMap(transitionsOf).every((t) => model.children(t.transition.source?.[0] ?? '').some((c) => c.attrs.stateSubaction === 'do'));
}

/** Is any state in this machine's region (below its root) a parallel state? */
export function hasNestedParallel(model: Model, machineId: ElementId): boolean {
  return machineRegion(model, machineId).descendants.some(
    (e) => e.id !== machineId && e.eClass !== 'TransitionUsage' && isParallelState(model, e.id),
  );
}

/** Is the machine a parallel one with regions to perform: marked parallel, holding at least one state? */
export function isParallelRoot(model: Model, machineId: ElementId): boolean {
  return isParallelState(model, machineId) && machineRegion(model, machineId).directStates(machineId).length > 0;
}

/**
 * The opening of a parallel machine ROOT, before its regions are entered: the machine is the active state, as a
 * parallel state nested in an ordinary machine is once the machine reaches it. The machine's own entry is performed
 * before (`openRoot`, as for any machine root); the regions are entered by {@link enterRegions} here and by the
 * interpreter's own copy of it.
 */
export function rootConfig(machineId: ElementId, seed: Parameters<typeof initialConfig>[2] = {}): StepResult {
  const clock = seed.clock ?? 0;
  return {
    config: {
      regionId: machineId,
      stack: [machineId],
      store: new Map(seed.store ?? []),
      clock,
      entryTime: new Map([[machineId, clock]]),
      history: new Map(seed.history ?? []),
    },
    effects: { visited: [], fired: [], performed: [] },
  };
}

/** Identifier-like tokens of a text. */
function tokens(text: unknown, into: Set<string>): void {
  if (typeof text !== 'string') return;
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*|'[^']*'/g)) into.add(m[0].replace(/^'|'$/g, ''));
}

/** What a region reads or writes in the attribute store: every name in its transitions' guards/effects and its states' actions. */
function regionNames(model: Model, regionId: ElementId, ids: ReadonlySet<ElementId>): { all: Set<string>; writes: Set<string> } {
  const all = new Set<string>();
  const writes = new Set<string>();
  const addEffect = (text: unknown): void => {
    tokens(text, all);
    if (typeof text === 'string') {
      const i = text.indexOf('=');
      if (i > 0 && text[i + 1] !== '=') {
        const lhs = text.slice(0, i).trim().replace(/:$/, '').replace(/^'|'$/g, '');
        if (lhs !== '') writes.add(lhs);
      }
    }
  };
  const addAction = (x: ElementRecord | undefined): void => {
    if (x) for (const a of performedActions(model, x)) addOwn(a);
  };
  const addOwn = (x: ElementRecord): void => {
    if (x.eClass === 'AssignmentActionUsage') {
      const t = strAttr(x, 'target') ?? strAttr(x, 'referent') ?? strAttr(x, 'feature') ?? x.declaredName;
      if (t) {
        writes.add(t.replace(/^'|'$/g, ''));
        all.add(t.replace(/^'|'$/g, ''));
      }
    }
    for (const k of ['value', 'expression', 'condition', 'until', 'guard', 'collection']) tokens(x.attrs[k], all);
    for (const f of model.children(x.id)) if (f.eClass !== 'AssignmentActionUsage') tokens(f.attrs.value, all);
    for (const asg of model.children(x.id).filter((c) => c.eClass === 'AssignmentActionUsage')) {
      const t = strAttr(asg, 'target') ?? strAttr(asg, 'referent') ?? strAttr(asg, 'feature') ?? asg.declaredName;
      if (t) {
        writes.add(t.replace(/^'|'$/g, ''));
        all.add(t.replace(/^'|'$/g, ''));
      }
      tokens(asg.attrs.value, all);
      tokens(strAttr(asg, 'expression'), all);
    }
    addEffect(strAttr(x, 'effect'));
  };
  const addRef = (ref: ElementRecord): void => addAction(ref);
  const view = machineRegion(model, regionId);
  for (const el of view.descendants) {
    if (el.id === regionId || !ids.has(el.id)) continue;
    if (el.eClass === 'TransitionUsage') {
      tokens(el.attrs.guard, all);
      const eff = strAttr(el, 'effect');
      addEffect(eff);
      for (const w of model.children(el.id)) if (w.attrs.effectAction === true) addAction(w);
      const type = strAttr(el, 'effectType');
      if (type !== undefined) for (const x of actionsNamed(model, el, type)) addAction(x);
      if (eff !== undefined && el.attrs.effectRef === true && /^[A-Za-z_'][^=]*$/.test(eff.trim())) for (const x of actionsNamed(model, el, eff.trim())) addAction(x);
    }
    if (el.attrs.stateSubaction !== undefined) addRef(el);
    for (const c of model.children(el.id)) if (c.attrs.stateSubaction !== undefined) addRef(c);
    if (el.attrs.stateSubaction !== undefined) {
      for (const asg of model.children(el.id).filter((c) => c.eClass === 'AssignmentActionUsage')) {
        const t = strAttr(asg, 'target') ?? strAttr(asg, 'referent') ?? strAttr(asg, 'feature') ?? asg.declaredName;
        if (t) {
          writes.add(t.replace(/^'|'$/g, ''));
          all.add(t.replace(/^'|'$/g, ''));
        }
        tokens(asg.attrs.value, all);
        tokens(strAttr(asg, 'expression'), all);
      }
      addEffect(strAttr(el, 'effect'));
      tokens(el.attrs.value, all);
      tokens(strAttr(el, 'expression'), all);
      const target = strAttr(el, 'target') ?? strAttr(el, 'referent') ?? strAttr(el, 'feature') ?? el.declaredName;
      if (el.eClass === 'AssignmentActionUsage' || strAttr(el, 'target') !== undefined) {
        if (target) writes.add(target.replace(/^'|'$/g, ''));
        if (target) all.add(target.replace(/^'|'$/g, ''));
      }
    }
  }
  for (const a of model.children(regionId)) {
    if (a.attrs.stateSubaction === undefined) continue;
    addRef(a);
    for (const asg of model.children(a.id).filter((c) => c.eClass === 'AssignmentActionUsage')) {
      const t = strAttr(asg, 'target') ?? strAttr(asg, 'referent') ?? strAttr(asg, 'feature') ?? asg.declaredName;
      if (t) {
        writes.add(t.replace(/^'|'$/g, ''));
        all.add(t.replace(/^'|'$/g, ''));
      }
      tokens(asg.attrs.value, all);
      tokens(strAttr(asg, 'expression'), all);
    }
    addEffect(strAttr(a, 'effect'));
    tokens(a.attrs.value, all);
    tokens(strAttr(a, 'expression'), all);
    const t = strAttr(a, 'target') ?? strAttr(a, 'referent') ?? strAttr(a, 'feature');
    if (t) {
      writes.add(t.replace(/^'|'$/g, ''));
      all.add(t.replace(/^'|'$/g, ''));
    }
  }
  return { all, writes };
}

export interface ParallelRefusal {
  /** The sentence, citing §7.18.2. */
  reason: string;
  /** The parallel state it is about. */
  elementId: ElementId;
}

/** The label a transition is taken on: its trigger text, `''` for a completion transition. */
const labelOf = (tr: ElementRecord): string => (isCompletion(tr) ? '' : triggerLabelOf(tr));

/** The most regions of a COUPLED parallel state whose every order is explored (4! = 24 orders). */
export const MAX_ORDERED_REGIONS = 4;

/** Is one region's write an attribute another region reads or writes? Then the order the regions are applied in can decide the outcome. */
function regionsCoupled(model: Model, regionIds: readonly ElementId[]): boolean {
  if (regionIds.length < 2) return false;
  const scope = regionScope(model, regionIds[0]!);
  let known = COUPLED.get(scope);
  if (known === undefined) COUPLED.set(scope, (known = new Map()));
  const key = regionIds.join(' ');
  if (!known.has(key)) known.set(key, regionsMeet(model, regionIds));
  return known.get(key)!;
}

const COUPLED = new WeakMap<object, Map<string, boolean>>();

function regionsMeet(model: Model, regionIds: readonly ElementId[]): boolean {
  const names = regionIds.map((r) => regionNames(model, r, new Set(machineRegion(model, r).descendants.map((e) => e.id))));
  for (let i = 0; i < names.length; i++) {
    for (let j = 0; j < names.length; j++) {
      if (i !== j && [...names[i].writes].some((w) => names[j].all.has(w))) return true;
    }
  }
  // And by what the names mean: a guard on a value that rests on one another region changes.
  const touches = regionIds.map((r) => regionTouches(model, r));
  return touches.some((a, i) => touches.some((b, j) => j > i && a.some((x) => b.some((y) => touchesMeet(x, y)))));
}

/** Every permutation of 0..n-1, the identity (declaration order) first. */
function permutations(n: number): number[][] {
  const out: number[][] = [];
  const go = (rest: number[], acc: number[]): void => {
    if (rest.length === 0) out.push(acc);
    else rest.forEach((x, k) => go([...rest.slice(0, k), ...rest.slice(k + 1)], [...acc, x]));
  };
  go(Array.from({ length: n }, (_, i) => i), []);
  return out;
}

/**
 * Why a machine holding a parallel state below its root cannot be explored, or `undefined`. The interpreter's own
 * refusals (`nestedParallelRefusal`, `../execute.ts`), in its words, then the explorer's three; a differential test
 * (`semantics.mc.parallel.test.ts`) compares the two lists shape by shape.
 */
export function parallelRefusal(model: Model, machineId: ElementId): ParallelRefusal | undefined {
  const view = machineRegion(model, machineId);
  const pars = view.descendants.filter(
    (e) => e.id !== machineId && e.eClass !== 'TransitionUsage' && isParallelState(model, e.id),
  );
  const root = isParallelRoot(model, machineId);
  const name = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  const out = (elementId: ElementId, reason: string): ParallelRefusal => ({
    elementId,
    reason: `${reason} (SysML v2 §7.18.2)`,
  });
  // A parallel machine root is checked as the parallel state it is: its regions are its child states.
  for (const p of root ? [model.get(machineId)!] : pars) {
    const inside = new Set(machineRegion(model, p.id).descendants.map((e) => e.id));
    // A parallel state inside a region is performed (a tree of regions), and so is a REGION that is itself a parallel state
    // (`state p parallel { state r parallel { … } }`): its own substates are regions of it, entered at once.
    if (entryControlEdges(model, p.id).length > 0) {
      return out(p.id, `its parallel state ${name(p.id)} has an entry action naming a start, but a parallel state enters all its regions, each at its own start`);
    }
    const regions = parallelRegions(model, p.id);
    if (regions.some((r) => entryStartUnreadOf(model, machineRegion(model, r.id), view.directStates(r.id)))) {
      return out(p.id, `a region of its parallel state ${name(p.id)} has an entry action naming a start that this interpreter does not read`);
    }
    if (
      [...inside].some((id) => {
        const e = model.get(id)!;
        return isHistoryPseudostate(e) || (e.eClass === 'StateUsage' && isHistoryComposite(model, id));
      })
    ) {
      return out(p.id, `its parallel state ${name(p.id)} holds a history state, whose resumption inside concurrent regions is not performed`);
    }
    const regionOf = (id: ElementId): ElementId | undefined =>
      regions.find((r) => r.id === id || machineRegion(model, r.id).descendants.some((e) => e.id === id))?.id;
    for (const tr of view.transitions) {
      const from = tr.source?.[0];
      const to = tr.target?.[0];
      // A step into the machine's own root is refused by the census (`step-outside-states`); the run stops there.
      if (root && to === p.id) continue;
      if (from !== undefined && to !== undefined && inside.has(from) && regionOf(from) !== (inside.has(to) ? regionOf(to) : undefined)) {
        return out(p.id, `a transition of its parallel state ${name(p.id)} leaves its region or connects two regions, which a parallel state does not allow and this interpreter does not perform`);
      }
      if (from === p.id && isCompletion(tr) && regions.length === 0) {
        return out(p.id, `its parallel state ${name(p.id)} has no region, so it never completes and its completion transition is not performed`);
      }
      if (to !== undefined && inside.has(to) && from !== undefined && !inside.has(from) && from !== p.id) {
        return out(p.id, `a transition steps into a region of its parallel state ${name(p.id)}, which is not performed`);
      }
      // A completion transition of a parallel machine ROOT may name a state of the machine (the old orthogonal join).
      if (to !== undefined && inside.has(to) && from === p.id && !(root && isCompletion(tr))) {
        return out(p.id, `a transition from its parallel state ${name(p.id)} steps into one of its own regions, which is not performed`);
      }
    }
    // — the explorer's own three —
    const regionTrs = view.transitions.filter((t) => t.source?.[0] !== undefined && inside.has(t.source[0]));
    const dwellWhy = regionDwellRefusal(model, regionTrs, (t) => regionOf(t.source![0]), name(p.id));
    if (dwellWhy !== undefined) return out(p.id, dwellWhy);
    // The states the machine is in while `p` is: `p` and the states that hold it, up to the machine's root.
    const holders = new Set<ElementId>([p.id]);
    for (let o = view.parentOf(p.id); o !== null && o !== undefined; o = view.parentOf(o)) holders.add(o);
    const regionLabels = new Set(regionTrs.map(labelOf).filter((l) => l !== ''));
    for (const tr of view.transitions) {
      const from = tr.source?.[0];
      if (from === undefined || !holders.has(from)) continue;
      const l = labelOf(tr);
      if (l !== '' && regionLabels.has(l)) {
        return out(p.id, `the event \`${l}\` is taken by a transition of a region of its parallel state ${name(p.id)} and by a transition that leaves it or a state that holds it, and the interpreter stops there rather than choose; no verdict is given over it`);
      }
    }
    // Coupled regions are EXPLORED in every order ({@link candidatesOf}); the permutations are capped.
    if (regions.length > MAX_ORDERED_REGIONS && regionsCoupled(model, regions.map((r) => r.id))) {
      return out(
        p.id,
        `its parallel state ${name(p.id)} has ${regions.length} regions that are coupled through the attribute store, and the walk explores every order of at most ${MAX_ORDERED_REGIONS} regions (${MAX_ORDERED_REGIONS}! orders); no exhaustive verdict is given over more`,
      );
    }
  }
  return undefined;
}

/**
 * Enter every region of the parallel state that ends `cfg.stack`, in declaration order, each at its own start — the
 * interpreter's `enterPar`. A region whose start leaves it in a parallel state of its own enters that state's regions
 * at once (depth first), so the regions form a tree ({@link ParRegion.par}).
 */
export function enterRegions(model: Model, cfg: MachineConfig): StepResult {
  const top = cfg.stack[cfg.stack.length - 1];
  const noEffects: StepEffects = { visited: [], fired: [], performed: [] };
  if (top === undefined || !isParallelState(model, top) || cfg.par !== undefined) return { config: cfg, effects: noEffects };
  const visited: ElementId[] = [];
  const performed: StepEffects['performed'][number][] = [];
  const w = new Map(cfg.store);
  const scope = regionScope(model, cfg.regionId);
  const regs: ParRegion[] = [];
  for (const r of parallelRegions(model, top)) {
    visited.push(r.id);
    runStatePhase(model, r.id, 'entry', w, scope, performed);
    runStatePhase(model, r.id, 'do', w, scope, performed);
    if (isParallelState(model, r.id)) {
      // A region that is itself a parallel state: no stack of its own, its substates are regions entered at once.
      const n = enterRegions(model, { regionId: top, stack: [r.id], store: w, clock: cfg.clock, entryTime: new Map(), history: cfg.history });
      visited.push(...n.effects.visited);
      performed.push(...n.effects.performed);
      w.clear();
      for (const [k, v] of n.config.store) w.set(k, v);
      regs.push({ id: r.id, stack: [], entryTime: new Map(), ...(n.config.par === undefined ? {} : { par: n.config.par }) });
      continue;
    }
    const o = initialConfig(model, r.id, { store: w, clock: cfg.clock });
    visited.push(...o.effects.visited);
    performed.push(...o.effects.performed);
    const n = enterRegions(model, o.config);
    visited.push(...n.effects.visited);
    performed.push(...n.effects.performed);
    w.clear();
    for (const [k, v] of n.config.store) w.set(k, v);
    regs.push({ id: r.id, stack: n.config.stack, entryTime: n.config.entryTime, ...(n.config.par === undefined ? {} : { par: n.config.par }) });
  }
  return {
    config: { ...cfg, store: w, par: { id: top, regs } },
    effects: { visited, fired: [], performed },
  };
}

/** The machine's own entry and do, `initialConfig`, then the regions of a parallel state the machine opens in. */
export function openConfig(
  model: Model,
  regionId: ElementId,
  seed: Parameters<typeof initialConfig>[2] = {},
): StepResult {
  const o = beforeRegions(model, regionId, seed);
  const e = enterRegions(model, o.config);
  return atEnd(model, { config: e.config, effects: merge(o.effects, e.effects) });
}

/** {@link openConfig} up to the regions of the parallel state it opens in. */
function beforeRegions(model: Model, regionId: ElementId, seed: Parameters<typeof initialConfig>[2] = {}): StepResult {
  const store = new Map(seed.store ?? []);
  const performed: StepEffects['performed'][number][] = [];
  openRoot(model, regionId, store, performed);
  const o = isParallelRoot(model, regionId) ? rootConfig(regionId, { ...seed, store }) : initialConfig(model, regionId, { ...seed, store });
  return { config: o.config, effects: merge({ visited: [], fired: [], performed }, o.effects) };
}

/** Every way the machine opens. */
export interface Openings {
  /** {@link openConfig} first, which is a run's; then what the regions it opens in come to in the other orders. */
  readonly openings: readonly StepResult[];
  /** Why there may be more ({@link Orders.unread}). */
  readonly unread?: string;
  /** {@link Orders} on a state passed within the opening. */
  readonly passed?: ElementId;
}

export function openConfigs(model: Model, regionId: ElementId, seed: Parameters<typeof initialConfig>[2] = {}, of?: Outside, coming: readonly string[] = [], followed?: Followed): Openings {
  const found = withEvents(coming, followed, () => openingsOf(model, regionId, seed, of));
  if (of === undefined) return found;
  return {
    ...found,
    openings: found.openings.map((o) => {
      const active = activeStatesOf(o.config);
      const fired = o.effects.fired.flatMap((f) => model.get(f.transitionId) ?? []);
      return { ...o, config: { ...o.config, beside: { of, moved: of.atOnce, active, open: of.doing?.after(new Set(), [], fired, o.effects, active) ?? new Set() } } };
    }),
  };
}

function openingsOf(model: Model, regionId: ElementId, seed: Parameters<typeof initialConfig>[2], of: Outside | undefined): Openings {
  const before = beforeRegions(model, regionId, seed);
  const e = enterRegions(model, before.config);
  const entered: StepResult = { config: e.config, effects: merge(before.effects, e.effects) };
  const first = atEnd(model, entered);
  const top = before.config.stack.at(-1);
  if (top === undefined || !isParallelState(model, top)) return { openings: [first] };
  const orders = entryOrders(model, of === undefined ? before.config : { ...before.config, beside: { of, moved: of.atOnce, active: activeStatesOf(before.config), open: new Set() } });
  const openings = [first];
  const seen = new Set([hashConfig(first.config)]);
  let passed: ElementId | undefined;
  for (const o of orders.outcomes) {
    passed ??= o.passed;
    const other = atEnd(model, inOrder(entered, o, before.effects.performed));
    const key = hashConfig(other.config);
    if (seen.has(key) && o.fired.length === 0) continue;
    seen.add(key);
    openings.push(other);
  }
  return { openings, ...(orders.unread === undefined ? {} : { unread: orders.unread }), ...(passed === undefined ? {} : { passed }) };
}

/** `r`, what a step comes to in the order the regions are written in, as `o` has it: what it enters, and `before` the regions, are the same. */
function inOrder(r: StepResult, o: OrderOutcome, before: StepEffects['performed'] = []): StepResult {
  return {
    config: { ...r.config, store: o.store, ...(r.config.par === undefined ? {} : { par: regionsAfter(r.config.par, o) }) },
    effects: { visited: [...r.effects.visited, ...o.visited], fired: [...r.effects.fired, ...firesOf(o.fired)], performed: [...before, ...o.performed] },
  };
}

const firesOf = (fired: readonly EnabledTransition[]): StepEffects['fired'] =>
  fired.map((f) => ({ transitionId: f.transition.id, from: f.transition.source![0]!, to: f.transition.target![0]!, trigger: f.label }));

/** `r`, with the machine's own exit performed where it has brought the machine to its end. Nothing leaves that configuration. */
function atEnd(model: Model, r: StepResult): StepResult {
  const { config: cfg } = r;
  if (!machineEnded(model, cfg.regionId, cfg.stack, cfg.par === undefined ? undefined : regionShapes(cfg.par))) return r;
  const store = new Map(cfg.store);
  const performed: StepEffects['performed'][number][] = [];
  endRoot(model, cfg.regionId, store, performed);
  return { config: { ...cfg, store }, effects: merge(r.effects, { visited: [], fired: [], performed }) };
}

function merge(a: StepEffects, b: StepEffects): StepEffects {
  return { visited: [...a.visited, ...b.visited], fired: [...a.fired, ...b.fired], performed: [...a.performed, ...b.performed] };
}

/** The configuration of one region, on the run's store. */
function regionView(cfg: MachineConfig, i: number): MachineConfig {
  const rg = cfg.par!.regs[i];
  return {
    regionId: rg.id,
    stack: rg.stack,
    store: cfg.store,
    clock: cfg.clock,
    entryTime: rg.entryTime,
    history: cfg.history,
    ...(rg.par === undefined ? {} : { par: rg.par }),
    ...(cfg.beside === undefined ? {} : { beside: cfg.beside }),
  };
}

/** Take one choice inside region `i` — a transition of the region, or a macro of the regions of a parallel state it ends in. */
function stepInRegion(model: Model, cfg: MachineConfig, i: number, choice: EnabledTransition): StepResult {
  const r = advance(model, regionView(cfg, i), choice);
  const regs = cfg.par!.regs.map((rg, k) =>
    k === i ? { id: rg.id, stack: r.config.stack, entryTime: r.config.entryTime, ...(r.config.par === undefined ? {} : { par: r.config.par }) } : rg,
  );
  return { config: { ...cfg, store: r.config.store, par: { id: cfg.par!.id, regs } }, effects: r.effects };
}

/**
 * Leave every region (inner to outer, regions in declaration order; a region's own nested regions before the state
 * that holds them) — the interpreter's `exitPar`. `scopeId` is the region the parallel state sits in.
 */
function exitPar(model: Model, p: ParConfig, scopeId: ElementId, w: Map<string, unknown>, performed: StepEffects['performed'][number][]): void {
  const scope = regionScope(model, scopeId);
  for (const rg of p.regs) {
    if (rg.par !== undefined) exitPar(model, rg.par, rg.id, w, performed);
    for (let i = rg.stack.length - 1; i >= 0; i--) runStatePhase(model, rg.stack[i], 'exit', w, scope, performed);
    runStatePhase(model, rg.id, 'exit', w, scope, performed);
  }
}

function exitRegions(model: Model, cfg: MachineConfig): StepResult {
  const performed: StepEffects['performed'][number][] = [];
  const w = new Map(cfg.store);
  exitPar(model, cfg.par!, cfg.regionId, w, performed);
  const { par: _par, ...rest } = cfg;
  void _par;
  return { config: { ...rest, store: w }, effects: { visited: [], fired: [], performed } };
}

/** What a configuration's regions offer on one input, and what holds back. */
export interface ParCandidates extends StepCandidates {
  /** Per region, the alternatives at its innermost level where it has more than one: a hidden choice inside the region. */
  readonly regionChoices: readonly { cfg: MachineConfig; enabled: EnabledTransition[] }[];
  /** The regions that could each take this event, of which one does (`./dispatch`), in declaration order; absent for input that is not one event. */
  readonly takers?: readonly ElementId[];
  /** Why a step from here may come to more than these choices do: an order of the regions that is not followed ({@link Orders.unread}). */
  readonly unread?: string;
  /** A state one of these choices comes to and leaves again ({@link OrderOutcome.passed}). */
  readonly passed?: ElementId;
}

/**
 * {@link stepCandidates}, for a configuration that may be in a parallel state. Without `cfg.par` it IS
 * `stepCandidates`. With it: a TRIGGER enabled outside the regions (it leaves `p` or a state holding it) is that
 * transition alone; otherwise the regions' steps, one macro choice per combination of alternatives. A COMPLETION is
 * the regions' trigger-less steps first (each region that has one takes it), the outer ones only when no region has
 * any — the interpreter's `settle`. A TIMEOUT is the outer one's (a region's `after` is refused). With `coming`, those events may also
 * be taken by a region while another is between two of its actions; and where `followed` is given, what it has is left out.
 */
export function candidatesOf(model: Model, cfg: MachineConfig, input: StepInput, resolveNames = false, coming: readonly string[] = [], followed?: Followed): ParCandidates {
  return withEvents(coming, followed, () => withOrders(model, cfg, declaredCandidates(model, cfg, input, resolveNames, true)));
}

/** Has the machine regions side by side that touch one value: may what one does between two actions of another matter? */
export function hasCoupledRegions(model: Model, machineId: ElementId): boolean {
  const states = [machineId, ...machineRegion(model, machineId).descendants.filter((e) => e.eClass !== 'TransitionUsage').map((e) => e.id)];
  return states.some((s) => isParallelState(model, s) && regionsCoupled(model, parallelRegions(model, s).map((r) => r.id)));
}

/** `found`, the steps of `cfg` region by region, with what the regions do in them in another order. */
function withOrders(model: Model, cfg: MachineConfig, found: ParCandidates): ParCandidates {
  if (found.enabled.length === 0 && cfg.par === undefined) return found;
  // The same steps with what the regions do in them in another order, after them: the head of the list stays the interpreter's.
  const others: EnabledTransition[] = [];
  let { unread, passed } = found;
  for (const choice of found.enabled) {
    if (choice.macro !== undefined || choice.outcome !== undefined || !(cfg.par !== undefined || entersRegions(model, cfg, choice))) continue;
    const orders = stepOrders(model, cfg, choice);
    unread ??= orders.unread;
    if (orders.outcomes.length < 2 && !toldOnce()) continue;
    const written = advance(model, cfg, choice);
    for (const o of orders.outcomes) {
      passed ??= o.passed;
      const outcome = inOrder(written, o);
      if (o.fired.length > 0) others.push({ ...choice, macro: { picks: [choice, ...o.fired] }, outcome });
      else if (hashConfig(outcome.config, false) !== hashConfig(written.config, false)) others.push({ ...choice, outcome });
    }
  }
  if (others.length === 0 && unread === found.unread) return found;
  return { ...found, enabled: [...found.enabled, ...others], ...(unread === undefined ? {} : { unread }), ...(passed === undefined ? {} : { passed }) };
}

/** Does taking `choice` enter a parallel state? */
function entersRegions(model: Model, cfg: MachineConfig, choice: EnabledTransition): boolean {
  return isParallelState(model, cascadeOf(model, choice.transition.target![0]!, cfg.history).at(-1)!);
}

/** The steps of the regions of `cfg` in the orders the choices `known` do not have, and why there may be more. */
function otherOrders(model: Model, cfg: MachineConfig, input: StepInput, known: ReadonlySet<string>): { others: EnabledTransition[]; orders: Orders; passed?: ElementId } {
  const orders = inputOrders(model, cfg, input);
  const others: EnabledTransition[] = [];
  let passed: ElementId | undefined;
  for (const o of orders.outcomes) {
    if (o.fired.length === 0) continue;
    const outcome = inOrder({ config: cfg, effects: { visited: [], fired: [], performed: [] } }, o);
    if (known.has(endOf(outcome.config, o.fired))) continue;
    passed ??= o.passed;
    others.push({ transition: o.fired[0]!.transition, level: cfg.stack.length - 1, label: input.kind === 'trigger' ? input.trigger : '', macro: { picks: o.fired }, outcome });
  }
  return { others, orders, ...(passed === undefined ? {} : { passed }) };
}

/** Where a step ends and by which transitions: two orders that agree in both are one step. */
const endOf = (config: MachineConfig, fired: readonly EnabledTransition[]): string => `${hashConfig(config, false)} ${fired.map((t) => t.transition.id).sort().join('+')}`;

/**
 * {@link candidatesOf}, with what the regions do in a step taken region by region; with `withOthers`, the other orders of regions that
 * meet as well.
 */
function declaredCandidates(model: Model, cfg: MachineConfig, input: StepInput, resolveNames: boolean, withOthers: boolean): ParCandidates {
  if (cfg.par === undefined) return { ...stepCandidates(model, cfg, input, resolveNames), regionChoices: [] };
  const outer = stepCandidates(model, cfg, input, resolveNames);
  if (input.kind === 'timeout') return { ...outer, regionChoices: [] };
  if (input.kind === 'trigger' && goesToOne(input.trigger)) return oneTakes(model, cfg, input, resolveNames, withOthers, outer);
  const undetermined: UndeterminedGuard[] = [...outer.undetermined];
  const regionChoices: { cfg: MachineConfig; enabled: EnabledTransition[] }[] = [];
  const n = cfg.par.regs.length;
  // Every order the regions may be applied in: declaration order alone where they are uncoupled (every order then
  // gives the same result), every permutation where they are coupled (the specification fixes none).
  const ids = cfg.par.regs.map((r) => r.id);
  const coupled = n > 1 && n <= MAX_ORDERED_REGIONS && regionsCoupled(model, ids);
  const orders = coupled ? permutations(n) : [Array.from({ length: n }, (_, i) => i)];
  const macros: { picks: (EnabledTransition | null)[]; order: number[]; at: MachineConfig }[] = [];
  const seen = new Set<string>();
  const ends = new Set<string>();
  let unread: string | undefined;
  let passed: ElementId | undefined;
  orders.forEach((order, oi) => {
    // Branches: the partial macro (picks so far, by region) and the configuration it leaves.
    let branches: { picks: (EnabledTransition | null)[]; at: MachineConfig }[] = [{ picks: new Array(n).fill(null), at: cfg }];
    for (const i of order) {
      const next: typeof branches = [];
      let first = true;
      for (const b of branches) {
        // Where the regions meet, the other orders are found with those of the regions inside them, below.
        const view = regionView(b.at, i);
        const inner = declaredCandidates(model, view, input, resolveNames, withOthers && !coupled);
        const found = withOthers && !coupled ? withOrders(model, view, inner) : inner;
        unread ??= found.unread;
        passed ??= found.passed;
        if (first) {
          for (const u of found.undetermined) {
            if (oi === 0 || !undetermined.some((x) => x.transition?.id === u.transition?.id && x.level === cfg.stack.length)) {
              undetermined.push({ ...u, level: cfg.stack.length });
            }
          }
          first = false;
        }
        if (found.enabled.length === 0) {
          next.push(b);
          continue;
        }
        // A region that ends in a parallel state of its own answers with that state's macros (its choices came with them).
        const nestedMacros = found.enabled[0].macro !== undefined;
        const innermost = found.enabled[0].level;
        const priority = priorityLevel(found.enabled);
        const alts = nestedMacros ? found.enabled : found.enabled.filter((e) => e.level >= priority);
        // A dwell is offered to each region independently: under the clock a region takes it only once its own state's
        // count is met, so two regions carrying one dwell label need not fire together. The skip branch keeps the walk a
        // superset of the clocked runs (an existential result still has to replay through the interpreter).
        if ((input.kind === 'trigger' && isDwellLabel(input.trigger)) || alts.every((a) => a.maybe === true)) next.push(b);
        if (oi === 0) regionChoices.push(...found.regionChoices);
        const hidden = found.enabled.filter((e) => e.level === innermost && e.outcome === undefined);
        if (!nestedMacros && hidden.length > 1 && oi === 0) regionChoices.push({ cfg: regionView(b.at, i), enabled: hidden });
        for (const a of alts) {
          const picks = b.picks.slice();
          picks[i] = a;
          next.push({ picks, at: stepInRegion(model, b.at, i, a).config });
        }
      }
      branches = next;
    }
    for (const b of branches) {
      if (!b.picks.some((p) => p !== null)) continue;
      // Two orders are one step only where the same transitions bring them to the same place: with region 1's exit setting the
      // `g` a self-loop of region 2 asks for, one order takes the loop and the other does not, and both end alike.
      const k = `${hashConfig(b.at)} ${b.picks.map((p) => (p === null ? '-' : transitionsOf(p).map((t) => t.transition.id).join('+'))).join(' ')}`;
      if (oi > 0 && seen.has(k)) continue;
      seen.add(k);
      if (coupled) ends.add(endOf(b.at, b.picks.flatMap((p) => (p === null ? [] : transitionsOf(p)))));
      macros.push({ ...b, order });
    }
  });
  const more = coupled && withOthers ? otherOrders(model, cfg, input, ends) : undefined;
  unread ??= more?.orders.unread;
  for (const u of more?.orders.undetermined ?? []) if (!undetermined.some((x) => x.transition.id === u.transition.id)) undetermined.push({ ...u, level: cfg.stack.length });
  passed ??= more?.passed;
  const why = { ...(unread === undefined ? {} : { unread }), ...(passed === undefined ? {} : { passed }) };
  // Whether a region goes on by what another beside the machine has done is not known, and so not where the step comes to.
  if (cfg.beside?.moved === true && undecidedNow(undetermined)) return { enabled: [], undetermined, regionChoices: [], ...why };
  if (input.kind === 'completion' && macros.length === 0) {
    // (Where events come at any moment, one taken while a region asks whether it goes on: asked of the event as well, and told once.)
    return { ...outer, enabled: toldOnce() ? [...outer.enabled, ...(more?.others ?? [])] : outer.enabled, undetermined, regionChoices: [], ...why };
  }
  // Not one event: a wait of a state around the regions is one more thing that may come due.
  const dwell = input.kind === 'trigger' && isDwellLabel(input.trigger);
  if (input.kind === 'trigger' && outer.enabled.length > 0 && !dwell && !outer.enabled.every((e) => e.maybe === true)) return { ...outer, regionChoices: [] };
  const level = cfg.stack.length - 1;
  const enabled: EnabledTransition[] = macros.map((b) => {
    const rep = b.picks.find((p) => p !== null)!;
    return { transition: rep.transition, level, label: rep.label, macro: { picks: b.picks, order: b.order }, ...(b.picks.every((p) => p === null || p.maybe === true) ? { maybe: true as const } : {}) };
  });
  if (more !== undefined) enabled.push(...more.others);
  const both = dwell || [...enabled, ...outer.enabled].some((e) => e.maybe === true);
  return { enabled: both ? [...enabled, ...outer.enabled] : enabled, undetermined, regionChoices, ...why };
}

/** {@link declaredCandidates} for one event: a step for each transition of each region that may take it (`./dispatch`). */
function oneTakes(model: Model, cfg: MachineConfig, input: StepInput, resolveNames: boolean, withOthers: boolean, outer: StepCandidates): ParCandidates {
  const par = cfg.par!;
  const n = par.regs.length;
  const coupled = n > 1 && regionsCoupled(model, par.regs.map((r) => r.id));
  const level = cfg.stack.length - 1;
  const undetermined: UndeterminedGuard[] = [...outer.undetermined];
  const regionChoices: { cfg: MachineConfig; enabled: EnabledTransition[] }[] = [];
  const takers: ElementId[] = [];
  const enabled: EnabledTransition[] = [];
  const ends = new Set<string>();
  let unread: string | undefined;
  let passed: ElementId | undefined;
  for (let i = 0; i < n; i++) {
    const view = regionView(cfg, i);
    const inner = declaredCandidates(model, view, input, resolveNames, withOthers && !coupled);
    const found = withOthers && !coupled ? withOrders(model, view, inner) : inner;
    unread ??= found.unread;
    passed ??= found.passed;
    for (const u of found.undetermined) undetermined.push({ ...u, level: cfg.stack.length });
    if (found.enabled.length === 0) continue;
    regionChoices.push(...found.regionChoices);
    // A region that ends in a parallel state of its own answers with the steps of that state's regions.
    const nested = found.enabled[0]!.macro !== undefined;
    takers.push(...(nested ? found.takers ?? [] : [par.regs[i]!.id]));
    const innermost = found.enabled[0]!.level;
    const hidden = found.enabled.filter((e) => e.level === innermost && e.outcome === undefined);
    if (!nested && hidden.length > 1) regionChoices.push({ cfg: view, enabled: hidden });
    const priority = priorityLevel(found.enabled);
    for (const a of nested ? found.enabled : found.enabled.filter((e) => e.level >= priority)) {
      const picks = par.regs.map((_, k) => (k === i ? a : null));
      const choice: EnabledTransition = { transition: a.transition, level, label: a.label, macro: { picks }, ...(a.maybe === true ? { maybe: true as const } : {}) };
      if (coupled && withOthers) ends.add(endOf(advance(model, cfg, choice).config, transitionsOf(a)));
      enabled.push(choice);
    }
  }
  if (coupled && withOthers) {
    const more = otherOrders(model, cfg, input, ends);
    unread ??= more.orders.unread;
    passed ??= more.passed;
    for (const u of more.orders.undetermined) if (!undetermined.some((x) => x.transition.id === u.transition.id)) undetermined.push({ ...u, level: cfg.stack.length });
    enabled.push(...more.others);
  }
  const why = { ...(unread === undefined ? {} : { unread }), ...(passed === undefined ? {} : { passed }) };
  if (cfg.beside?.moved === true && undecidedNow(undetermined)) return { enabled: [], undetermined, regionChoices: [], ...why };
  if (outer.enabled.some((e) => e.maybe !== true)) return { ...outer, regionChoices: [] };
  return { enabled: [...enabled, ...outer.enabled], undetermined, regionChoices, takers, ...why };
}

/** Take one step of the machine ({@link advance}); one that brings it to its end performs its own exit. */
export function advanceConfig(model: Model, cfg: MachineConfig, choice: EnabledTransition): StepResult {
  const r = atEnd(model, advance(model, cfg, choice));
  if (cfg.beside === undefined) return r;
  // What waits for the same event as the machine may have taken it too.
  const { of } = cfg.beside;
  // (Of every event in the step: another region may have taken one in the middle of it.)
  const moved = cfg.beside.moved || [choice, ...transitionsOf(choice)].some((t) => t.label !== '' && of.wakes(t.label));
  const active = activeStatesOf(r.config);
  const open = of.doing?.after(cfg.beside.open, cfg.beside.active, transitionsOf(choice).map((t) => t.transition), r.effects, active) ?? cfg.beside.open;
  return { ...r, config: { ...r.config, beside: { of, moved, active, open } } };
}

/**
 * {@link stepConfig}, for a configuration that may be in a parallel state, and for a step that enters one: a macro
 * choice takes its regions' picks in order; any other choice first leaves every region, then steps, then enters the
 * regions of a parallel state it lands in.
 */
function advance(model: Model, cfg: MachineConfig, choice: EnabledTransition): StepResult {
  if (choice.outcome !== undefined) return choice.outcome;
  if (choice.macro !== undefined) {
    let at = cfg;
    let effects: StepEffects = { visited: [], fired: [], performed: [] };
    const picks = choice.macro.picks;
    (choice.macro.order ?? picks.map((_, i) => i)).forEach((i) => {
      const p = picks[i];
      if (p === null || p === undefined) return;
      const r = stepInRegion(model, at, i, p);
      at = r.config;
      effects = merge(effects, r.effects);
    });
    return { config: at, effects };
  }
  let base = cfg;
  let effects: StepEffects = { visited: [], fired: [], performed: [] };
  if (cfg.par !== undefined) {
    const x = exitRegions(model, cfg);
    base = x.config;
    effects = x.effects;
  }
  const s = stepConfig(model, base, choice);
  const e = enterRegions(model, s.config);
  return { config: e.config, effects: merge(merge(effects, s.effects), e.effects) };
}

/** Every transition a choice takes: itself, or each region's pick of a macro. */
export function transitionsOf(choice: EnabledTransition): readonly EnabledTransition[] {
  return choice.macro === undefined ? [choice] : choice.macro.picks.filter((p): p is EnabledTransition => p !== null).flatMap(transitionsOf);
}

/**
 * The transitions a choice fires in the order they are APPLIED (a macro takes its regions in `macro.order`, a nested
 * macro inside its region's turn), and whether that order is the interpreter's: declaration order, at every level.
 */
export function firesApplied(choice: EnabledTransition): { readonly ids: readonly string[]; readonly declaration: boolean } {
  if (choice.outcome !== undefined) return { ids: transitionsOf(choice).map((t) => t.transition.id), declaration: false };
  if (choice.macro === undefined) return { ids: [choice.transition.id], declaration: true };
  const picks = choice.macro.picks;
  const order = (choice.macro.order ?? picks.map((_, i) => i)).filter((i) => picks[i] !== null && picks[i] !== undefined);
  let declaration = order.every((v, k) => k === 0 || order[k - 1] < v);
  const ids: string[] = [];
  for (const i of order) {
    const r = firesApplied(picks[i]!);
    declaration = declaration && r.declaration;
    ids.push(...r.ids);
  }
  return { ids, declaration };
}
