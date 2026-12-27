/**
 * What a machine reads that something beside it may change while it runs.
 *
 * A walk is of one machine. The part that exhibits it may exhibit another, perform an action, or take what a flow brings, and so may
 * the parts around it and in it: they run beside it (an exhibited state and a performed action are behaviours of the whole part, SysML
 * v2 §7.17.6, §7.18.2), and nothing puts their steps in an order with those of the machine. A value one of them assigns is not known to
 * the walk where the machine reads it. With `k` setting `g` and `st` waiting for `if g == 1`, the walk of `st` alone called the state
 * behind that guard unreachable.
 *
 * TWO THINGS ARE KEPT APART. That the guard never holds is no answer at any time: the other may have moved before. That it holds with
 * the values the machine itself gives is one for as long as the other cannot have moved: it has nothing to do before an event comes,
 * and none it waits for has come on this run. After that ({@link Outside.wakes}) neither is.
 *
 * THE DO ACTION OF A STATE IS THE SAME WITHIN THE MACHINE ({@link Doing}). It goes on while the machine is in the state, and an event
 * may come before it has run or ended (§7.18.2): with `state c { do assign g := 1; }` a guard `g == 0` of a transition out of `c` may
 * still hold, and `g` may never be set. The walk follows the runs in which it is done at once, which are runs; what rests on a value it
 * changes is not denied by them, until something gives the value anew or the state is left because the action is done.
 *
 * Which features two names mean is read as everywhere else ({@link RunScope}, `../run-scope`): `h.g` from the part around, a
 * redefinition under another name, and what a binding holds equal.
 */
import { type ElementId, type ElementRecord, type Model, isDefinition, isUsage } from '@core/index';
import { itemFlowsOf } from '../connectors';
import { exploreMachine, type StepActs } from './explore';
import { effectiveNameOf, generalizationsOf, redefinedBy, redefinedClosure } from '../inheritance';
import { isKindOf } from '../metaclasses';
import { oneWith } from '../run-scope';
import {
  assignedPath,
  cascadeOf,
  effectTouch,
  guardTouch,
  initialSubstate,
  isCompletion,
  isDwellLabel,
  isParallelState,
  isThing,
  machineRegion,
  parallelRegions,
  performedActions,
  regionScope,
  regionTransitions,
  rootBehaviours,
  strAttr,
  textTouch,
  touchOf,
  triggerLabelOf,
  type StepEffects,
  type Touch,
} from './config';

/** A value the machine reads, and what beside it changes it. */
export interface Meeting {
  readonly value: string;
  readonly by: string;
  /** Set where it is the do action of a state of the machine itself. */
  readonly inside?: true;
  /** Set where it is the machine itself, which may be entered again and never runs beside itself. */
  readonly again?: true;
}

/** What the do actions of the states of a machine may not have done yet where an event comes. */
export interface Doing {
  /** What the guard of `tr` reads that one of them may not have given its value, in a configuration with these states. */
  guard(tr: ElementRecord, active: readonly ElementId[], open: ReadonlySet<ElementId>): Meeting | undefined;
  /** What stays so after a step: the values a do action was to give when its state was left. */
  after(open: ReadonlySet<ElementId>, before: readonly ElementId[], fired: readonly ElementRecord[], effects: StepEffects, active: readonly ElementId[]): ReadonlySet<ElementId>;
}

export interface Outside {
  /** What the guard of `tr` reads that something beside the machine changes. */
  guard(tr: ElementRecord): Meeting | undefined;
  /** The same for the expressions {@link outsideOf} was given beside the machine. */
  readonly asked: Meeting | undefined;
  /** The same for what a do action of the machine may not have done yet. */
  readonly askedDoing: Meeting | undefined;
  readonly doing: Doing | undefined;
  /** May one of them have changed something the machine reads before any event comes? */
  readonly atOnce: boolean;
  /** May one of them have moved once the machine has taken an event of this label? */
  wakes(label: string): boolean;
  /** Every value the machine reads that is changed beside it, the first writer of each. */
  readonly all: readonly Meeting[];
}

/** Why a guard is not decided, in the words of the reports. */
export const besideSentence = (m: Meeting): string => m.inside === true
  ? `the do action of ${m.by} changes \`${m.value}\`, and an event may come before it has (SysML v2 §7.18.2), so the value is not known until that action is done`
  : m.again === true
  ? `${m.by} changes \`${m.value}\` itself and may be entered again, starting then from what it left, so the value is not known to a walk that starts it once`
  : `${m.by} changes \`${m.value}\` beside this machine, and nothing puts the one before the other, so its value is not known to a walk of this machine alone`;

/** The same for a run. */
export const aloneSentence = (m: Meeting): string => m.again === true
  ? `the run starts this machine once: ${m.by} changes \`${m.value}\`, which it reads, and may be entered again, starting then from what it left`
  : `the run is of this machine alone: ${m.by} changes \`${m.value}\`, which it reads, and nothing puts the one before the other`;

/** Something that runs by itself and changes values. */
interface Writer {
  readonly id: ElementId;
  readonly label: string;
  /** The features it changes, and those it changes before any event comes. */
  readonly ids: ReadonlySet<ElementId>;
  readonly early: ReadonlySet<ElementId>;
  /** The last names of what it changes where no feature of the name was found, and whether there is a change it does not name. */
  readonly names: ReadonlySet<string>;
  /** The labels of the events it waits for; a wait for a time is `null`. */
  readonly on: ReadonlySet<string | null>;
  /** The machines it is read through, and the actions it performs. */
  readonly bases: ReadonlySet<ElementId>;
  readonly performs: ReadonlySet<ElementId>;
  /** Does a part perform it, whatever else does? */
  readonly always?: boolean;
  readonly again?: true;
}

interface Cached {
  rev: number;
  writers?: Writer[];
  redefiners?: ReadonlyMap<ElementId, readonly ElementRecord[]>;
  kinds: Map<ElementId, readonly ElementRecord[]>;
  late: Map<ElementId, boolean>;
  /** The machines whose walk is under way ({@link unchangedFor}). */
  walking: Set<ElementId>;
  of: Map<string, Outside | undefined>;
}
const CACHE = new WeakMap<Model, Cached>();

function cacheOf(model: Model): Cached {
  let c = CACHE.get(model);
  if (c === undefined || c.rev !== model.rev) CACHE.set(model, (c = { rev: model.rev, kinds: new Map(), late: new Map(), walking: new Set(), of: new Map() }));
  return c;
}

const isState = (x: ElementRecord): boolean => isKindOf(x.eClass, 'StateUsage');
const isAction = (x: ElementRecord): boolean => isKindOf(x.eClass, 'ActionUsage') && x.eClass !== 'TransitionUsage' && !isState(x);
const isBehaviour = (x: ElementRecord): boolean => isKindOf(x.eClass, 'ActionUsage') || isKindOf(x.eClass, 'ActionDefinition');

/** Does it run by itself: a usage that stands in no other behaviour? A definition is performed where a usage is of it. */
function runsItself(model: Model, x: ElementRecord): boolean {
  for (let o = x.ownerId === null ? undefined : model.get(x.ownerId); o !== undefined; o = o.ownerId === null ? undefined : model.get(o.ownerId)) {
    if (isBehaviour(o)) return false;
    if (isThing(o)) return true;
  }
  return true;
}

/** What redefines each feature: where a part or a kind of it states it anew, it is the same feature there. */
export function redefinersOf(model: Model): ReadonlyMap<ElementId, readonly ElementRecord[]> {
  const cache = cacheOf(model);
  if (cache.redefiners === undefined) {
    const out = new Map<ElementId, ElementRecord[]>();
    for (const f of model.all()) if (f.attrs.isLibrary !== true) for (const g of redefinedBy(model, f)) out.set(g.id, [...(out.get(g.id) ?? []), f]);
    cache.redefiners = out;
  }
  return cache.redefiners;
}

/** Every feature that has the value `f` has, in the parts that state it anew as well (`part p : H { :>> g = v; }`). */
function sameValue(model: Model, f: ElementRecord): ReadonlySet<ElementId> {
  const out = new Set(oneWith(model, f));
  const queue = [f];
  for (let g = queue.pop(); g !== undefined; g = queue.pop()) {
    for (const r of redefinersOf(model).get(g.id) ?? []) {
      if (out.has(r.id)) continue;
      queue.push(r);
      for (const id of [r.id, ...oneWith(model, r)]) out.add(id);
    }
  }
  return out;
}

/** What is of `x`, a definition or a usage, or of a kind of it. */
function allOf(model: Model, x: ElementRecord): readonly ElementRecord[] {
  const { kinds } = cacheOf(model);
  let hit = kinds.get(x.id);
  if (hit === undefined) kinds.set(x.id, (hit = model.all().filter((u) => u.attrs.isLibrary !== true && generalizationsOf(model, u.id).some((g) => g.id === x.id))));
  return hit;
}

/** The usages among them. */
const kindsOf = (model: Model, x: ElementRecord): readonly ElementRecord[] => allOf(model, x).filter((u) => isUsage(u.eClass));

/** The usages of a definition or of a kind of it, one that states another anew left out. */
function usagesOf(model: Model, def: ElementRecord): ElementRecord[] {
  const all = kindsOf(model, def);
  const ids = new Set(all.map((u) => u.id));
  return all.filter((u) => !generalizationsOf(model, u.id).some((g) => ids.has(g.id)));
}

/**
 * Is every `x` there is one that begins only when something else has run: a part that a state or an action holds and the machine of it,
 * or a state of a machine that is of the definition `x`? What the values around it are by then is not in a walk of `x`. Where one of
 * them is there from the start, a run of that one is what the walk follows; a definition that nothing uses is read as such a one.
 */
function comesLate(model: Model, x: ElementRecord): boolean {
  const { late } = cacheOf(model);
  let hit = late.get(x.id);
  if (hit === undefined) late.set(x.id, (hit = !fromStart(model, x, new Set())));
  return hit;
}

/** Is a state entered, on a run of the machine it is in, before that has changed anything in question? */
type Unchanged = (machine: ElementId, states: readonly ElementId[]) => boolean;

/**
 * {@link Unchanged} for the features `read` by the machine `x`, where only the machines that hold it change them: a way of the walk of
 * the one it is in that leads there, no step of which changes one. What `x` does itself as it opens is its own.
 */
function unchangedFor(model: Model, x: ElementRecord, read: ReadonlySet<ElementId>, changing: ReadonlySet<ElementId>): Unchanged {
  return (machine, states) => {
    const { walking } = cacheOf(model);
    if (walking.has(machine) || [...changing].some((w) => w !== machine)) return false;
    walking.add(machine);
    try {
      const walk = exploreMachine(model, machine);
      const scope = regionScope(model, machine);
      const changes = (t: Touch | undefined): boolean => t !== undefined && ([...t.writeIds].some((id) => [...sameValue(model, model.require(id))].some((i) => read.has(i))) || [...t.writes].some((n) => n === '*' || scope.feature(n) === undefined && scope.around(n) === undefined));
      const free = (acts: StepActs): boolean =>
        acts.performed.every((p) => model.ancestors(p.actionId).some((a) => a.id === x.id) || !changes(touchOf(model, model.require(p.actionId), scope))) && acts.fired.every((t) => !changes(effectTouch(model, model.require(t), scope)?.touch));
      const known = walk.actTable.map(free);
      const met = new Set<number>();
      if (free(walk.openingActs) && walk.openings === 1) met.add(0);
      for (const i of met) {
        if (states.every((s) => walk.configStates[i]!.includes(s))) return true;
        walk.successors[i]!.forEach((to, k) => known[walk.successorActs[i]![k]!] === true && met.add(to));
      }
      return false;
    } finally {
      walking.delete(machine);
    }
  };
}

function fromStart(model: Model, x: ElementRecord, seen: Set<ElementId>, unchanged?: Unchanged): boolean {
  if (seen.has(x.id)) return false;
  seen.add(x.id);
  const kinds = kindsOf(model, x);
  if (isDefinition(x.eClass)) return kinds.length === 0 || kinds.some((u) => fromStart(model, u, seen, unchanged));
  // An abstract one is there only as one of its kinds (SysML v2 §7.6.3).
  return ((x.attrs.isAbstract !== true || kinds.length === 0) && holderFromStart(model, x, seen, unchanged)) || kinds.some((u) => fromStart(model, u, seen, unchanged));
}

/** Is what the usage `x` is written in there from the start, and `x` with it? */
function holderFromStart(model: Model, x: ElementRecord, seen: Set<ElementId>, unchanged?: Unchanged): boolean {
  const on: ElementId[] = isState(x) ? [x.id] : [];
  for (let o = model.get(x.ownerId ?? ''); o !== undefined; o = model.get(o.ownerId ?? '')) {
    if (!isState(o) && o.eClass !== 'StateDefinition') {
      if (isBehaviour(o)) return false;
      return !isThing(o) || fromStart(model, o, seen, unchanged);
    }
    const up = model.get(o.ownerId ?? '');
    // The machine all of these are states of opens in them, before it has taken any transition.
    if (o.eClass === 'StateDefinition' || up === undefined || !(isState(up) || up.eClass === 'StateDefinition')) {
      const { first } = standsAtOnce(model, o.id);
      return (on.every((s) => first.has(s)) || unchanged?.(o.id, on) === true) && fromStart(model, o, seen, unchanged);
    }
    on.push(o.id);
  }
  return true;
}

const atMostOne = (m: unknown): boolean => m === undefined || /^\s*\[?\s*(?:\d+\s*\.\.\s*)?[01]\s*\]?\s*(?:ordered|nonunique|\s)*$/.test(String(m));

/**
 * May the state `s`, written in the state or machine `inside`, be entered again: does a way of transitions lead from it to it? Asked of
 * every machine that has the state: a kind of the one it is written in may add the way (SysML v2 §7.6.3), and what it states anew is
 * the same state there. Where one of them is not read, it may.
 */
function comesBack(model: Model, s: ElementRecord, inside: ElementRecord): boolean {
  let root = inside;
  for (let up = model.get(root.ownerId ?? ''); up !== undefined && isState(root) && (isState(up) || up.eClass === 'StateDefinition'); up = model.get(root.ownerId ?? '')) root = up;
  const withAncestors = (id: ElementId): ElementId[] => [id, ...model.ancestors(id).map((a) => a.id)];
  return [root, ...allOf(model, root)].some((machine) => {
    const { transitions, refused } = machineRegion(model, machine.id);
    if (refused !== undefined) return true;
    const outer = new Set([...withAncestors(root.id), ...withAncestors(machine.id)]);
    const line = (id: ElementId): ElementId[] =>
      [...sameValue(model, model.require(id))].flatMap((one) => [...withAncestors(one), ...model.descendants(one).map((d) => d.id)]).filter((x) => !outer.has(x));
    const here = new Set(line(s.id));
    const met = new Set(here);
    for (const id of met) {
      for (const t of transitions) {
        if (t.source?.[0] !== id) continue;
        if (here.has(t.target![0]!)) return true;
        for (const to of line(t.target![0]!)) met.add(to);
      }
    }
    return false;
  });
}

/**
 * May there be more than one of `x` in one `within`, or at all where that is `undefined`? A part in a state is there anew each time, and
 * so is a state in it: those come one after another, and with `atOnce` only the ones that may run beside each other are asked for.
 */
function many(model: Model, x: ElementRecord, within: ElementId | undefined, atOnce = false, seen = new Set<ElementId>()): boolean {
  let from = x;
  for (let at: ElementRecord | undefined = x; at !== undefined && at.id !== within; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    if (seen.has(at.id)) return true;
    seen.add(at.id);
    if (!atOnce && at !== x && isBehaviour(at) && !(isState(from) && (isState(at) || at.eClass === 'StateDefinition') && !comesBack(model, from, at))) return true;
    from = at;
    if (isDefinition(at.eClass)) {
      const usages = usagesOf(model, at);
      return usages.length > 1 || (usages.length === 1 && many(model, usages[0]!, within, atOnce, seen));
    }
    if (isUsage(at.eClass) && !atMostOne([at, ...redefinedClosure(model, at)].find((g) => g.attrs.multiplicity !== undefined)?.attrs.multiplicity)) return true;
  }
  return false;
}

/**
 * The machine itself as another instance of it has it: `part h[2]` and a state definition used in two parts each run their own, and
 * where both change one value of what is around them, each does so beside the other.
 */
function otherInstance(model: Model, machine: ElementRecord, far: ReadonlySet<ElementId>): Writer | undefined {
  const w = machineWriter(model, machine);
  const own = [machine.id, ...w.bases];
  const around = [machine, ...model.ancestors(machine.id)];
  const kindOf = (a: ElementId, b: ElementId): boolean => a === b || generalizationsOf(model, a).some((g) => g.id === b);
  const shared = (id: ElementId): boolean => {
    if (own.includes(id) || model.ancestors(id).some((a) => own.includes(a.id))) return false;
    const owner = model.get(id)?.ownerId;
    const within = owner == null ? undefined : around.find((a) => kindOf(a.id, owner) || kindOf(owner, a.id));
    return many(model, machine, within?.id);
  };
  if (!many(model, machine, undefined)) return undefined;
  const ids = new Set<ElementId>();
  for (const id of w.ids) {
    if (ids.has(id)) continue;
    const all = sameValue(model, model.get(id)!);
    if ([...all].some((x) => far.has(x) || shared(x))) for (const x of [id, ...all]) ids.add(x);
  }
  const again = !many(model, machine, undefined, true);
  return ids.size === 0 ? undefined : { ...w, ...(again ? { again } : { label: `another instance of ${w.label}` }), ids, early: new Set([...w.early].filter((id) => ids.has(id))), names: new Set() };
}

/** The features `touches` change, read in the scope they were made in, and the names no feature was found for. */
class Changes {
  readonly ids = new Set<ElementId>();
  readonly names = new Set<string>();
  constructor(private readonly model: Model) {}
  add(touch: Touch, owner: ElementId, acts: readonly ElementRecord[] = []): void {
    const scope = regionScope(this.model, owner);
    for (const id of touch.writeIds) this.feature(id);
    for (const n of touch.writes) {
      if (n === '*') continue;
      const f = scope.denoted(n) ?? scope.feature(n);
      if (f === undefined) this.names.add(n.split('.').at(-1)!);
      else this.feature(f.id);
    }
    for (const a of acts) {
      const path = assignedPath(a);
      if (path !== undefined) {
        const from = regionScope(this.model, a.ownerId ?? owner);
        const f = from.denoted(path) ?? scope.denoted(path);
        if (f === undefined) this.names.add(path.split('.').at(-1)!);
        else this.feature(f.id);
      } else if (strAttr(a, 'effect') !== undefined || strAttr(a, 'body') !== undefined) this.names.add('*');
    }
  }
  /** A parameter of a usage is that of its definition, by its name or its place (SysML v2 §7.6.4): what the definition gives it, it has. */
  handOver(acts: readonly ElementRecord[]): void {
    const given = (x: ElementRecord): ElementRecord[] => this.model.children(x.id).filter((c) => c.attrs.direction !== undefined);
    for (const x of acts) {
      const mine = given(x);
      if (mine.length === 0) continue;
      for (const { id } of generalizationsOf(this.model, x.id)) {
        const g = this.model.get(id);
        if (g === undefined || !isBehaviour(g)) continue;
        given(g).forEach((p, i) => {
          const to = mine.find((m) => m.declaredName === p.declaredName) ?? mine[i];
          if (this.ids.has(p.id) && to !== undefined) this.feature(to.id);
        });
      }
    }
  }
  private feature(id: ElementId): void {
    if (this.ids.has(id)) return;
    const f = this.model.get(id);
    if (f === undefined) return;
    for (const other of sameValue(this.model, f)) this.ids.add(other);
  }
}

/** The behaviours a state or a machine has of its own. */
const phasesOf = (model: Model, at: ElementId, root: ElementId): ElementRecord[] =>
  (['entry', 'do', 'exit'] as const).flatMap((p) => (at === root ? rootBehaviours(model, root, p) : model.children(at).filter((c) => c.attrs.stateSubaction === p)));

/** The states a machine or a region comes to with no event at all. */
function standsAtOnce(model: Model, machineId: ElementId): { states: Set<ElementId>; /** Of these, the ones it opens in. */ first: ReadonlySet<ElementId>; taken: ElementRecord[] } {
  const { parentOf } = machineRegion(model, machineId);
  const states = new Set<ElementId>([machineId]);
  const enter = (s: ElementId): void => {
    for (let up = parentOf(s); up !== null && up !== machineId; up = parentOf(up)) states.add(up);
    for (const x of cascadeOf(model, s, new Map())) {
      states.add(x);
      if (isParallelState(model, x)) regions(x);
    }
  };
  const regions = (p: ElementId): void => {
    for (const r of parallelRegions(model, p)) {
      states.add(r.id);
      if (isParallelState(model, r.id)) regions(r.id);
      const first = initialSubstate(model, r.id);
      if (first !== null) enter(first);
    }
  };
  if (isParallelState(model, machineId)) regions(machineId);
  const first = initialSubstate(model, machineId);
  if (first !== null) enter(first);
  const opens = new Set(states);
  const taken: ElementRecord[] = [];
  const free = regionTransitions(model, machineId).filter((t) => isCompletion(t) || t.attrs.changeTrigger === true);
  for (let more = true; more; ) {
    more = false;
    for (const t of free) {
      if (taken.includes(t) || !states.has(t.source![0]!)) continue;
      taken.push(t);
      enter(t.target![0]!);
      more = true;
    }
  }
  return { states, first: opens, taken };
}

function machineWriter(model: Model, m: ElementRecord): Writer {
  const all = new Changes(model);
  const early = new Changes(model);
  const performs = new Set<ElementId>();
  const { bases, transitions, descendants } = machineRegion(model, m.id);
  const scope = regionScope(model, m.id);
  const once = standsAtOnce(model, m.id);
  const add = (touch: Touch, acts: readonly ElementRecord[], now: boolean): void => {
    const done = acts.flatMap((a) => performedActions(model, a));
    for (const a of done) performs.add(a.id);
    for (const c of now ? [all, early] : [all]) {
      c.add(touch, m.id, done);
      c.handOver(done);
    }
  };
  for (const s of [m.id, ...descendants.filter(isState).map((d) => d.id)]) {
    for (const a of phasesOf(model, s, m.id)) add(touchOf(model, a, scope), [a], once.states.has(s) && (a.attrs.stateSubaction !== 'exit' || once.taken.length > 0));
  }
  for (const t of transitions) {
    const e = effectTouch(model, t, scope);
    if (e !== undefined) add(e.touch, e.acts, once.taken.includes(t));
  }
  const on = new Set<string | null>();
  for (const t of transitions) {
    const label = triggerLabelOf(t);
    if (label !== '' && t.attrs.changeTrigger !== true) on.add(isDwellLabel(label) ? null : label);
    else if (t.attrs.after !== undefined) on.add(null);
  }
  return { id: m.id, label: `\`${model.qualifiedName(m.id) || m.id}\``, ids: all.ids, early: early.ids, names: all.names, on, bases: new Set(bases), performs };
}

function actionWriter(model: Model, a: ElementRecord): Writer | undefined {
  const done = performedActions(model, a);
  if (!done.some((x) => x.eClass === 'AssignmentActionUsage' || x.eClass === 'AcceptActionUsage' || strAttr(x, 'effect') !== undefined || strAttr(x, 'body') !== undefined)) return undefined;
  const all = new Changes(model);
  all.add(touchOf(model, a, regionScope(model, a.id)), a.id, done);
  // What a definition names is read where that is written, too.
  for (const d of done) if (isKindOf(d.eClass, 'ActionDefinition')) all.add(touchOf(model, d, regionScope(model, d.id)), d.id);
  all.handOver(done);
  return { id: a.id, label: `\`${model.qualifiedName(a.id) || a.id}\``, ids: all.ids, early: all.ids, names: all.names, on: new Set(), bases: new Set(), performs: new Set(done.map((x) => x.id).filter((id) => id !== a.id)), always: a.eClass === 'PerformActionUsage' };
}

function writersOf(model: Model): Writer[] {
  const cache = cacheOf(model);
  if (cache.writers !== undefined) return cache.writers;
  const out: Writer[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || (!isState(el) && !isAction(el)) || !runsItself(model, el)) continue;
    const w = isState(el) ? machineWriter(model, el) : actionWriter(model, el);
    if (w !== undefined && (w.ids.size > 0 || w.names.size > 0)) out.push(w);
  }
  // An action that another behaviour performs by its name is one with that behaviour's, unless the part performs it as well.
  const performed = new Set(out.flatMap((w) => [...w.performs]));
  const writers = out.filter((w) => !performed.has(w.id) || w.always);
  for (const f of itemFlowsOf(model)) {
    const to = f.target === undefined ? undefined : model.get(f.target);
    if (to === undefined || model.get(f.id)?.attrs.isLibrary === true) continue;
    const ids = new Set([to.id, ...oneWith(model, to)]);
    writers.push({ id: f.id, label: `the flow \`${f.name === '' ? `to ${to.declaredName ?? effectiveNameOf(model, to) ?? to.id}` : model.qualifiedName(f.id)}\``, ids, early: ids, names: new Set(), on: new Set(), bases: new Set(), performs: new Set() });
  }
  cache.writers = writers;
  return writers;
}

/** The machine of a part that is written in a state runs only while that part is there: what a row about it says after its bounds. */
export function onlyWhile(model: Model, machineId: ElementId): string {
  const machine = model.get(machineId);
  if (machine === undefined) return '';
  const used = comesLate(model, machine) ? '; every use of it is in a state or an action, and it runs only while that is active, so what it reaches is reached only then' : '';
  if (isDefinition(machine.eClass)) return used;
  let part = false;
  for (const a of model.ancestors(machineId)) {
    if (isDefinition(a.eClass)) return used;
    if (isThing(a)) part = true;
    else if (part && isState(a)) return `; it runs only while \`${model.qualifiedName(a.id) || a.id}\` is active, so what it reaches is reached only then`;
  }
  return '';
}

/** What beside the machine changes something it reads, or something `texts` read over its names; `undefined` where nothing does. */
export function outsideOf(model: Model, machineId: ElementId, texts: readonly string[] = []): Outside | undefined {
  const { of } = cacheOf(model);
  const key = [machineId, ...texts].join('\n');
  if (of.has(key)) return of.get(key);
  const out = readOutside(model, machineId, texts);
  of.set(key, out);
  return out;
}

function readOutside(model: Model, machineId: ElementId, texts: readonly string[]): Outside | undefined {
  const machine = model.get(machineId);
  if (machine === undefined) return undefined;
  const { bases, descendants, transitions } = machineRegion(model, machineId);
  const scope = regionScope(model, machineId);
  const own = new Set<ElementId>([machineId, ...bases]);
  const acts: Array<{ touch: Touch; performs: readonly ElementRecord[] }> = [];
  for (const s of [machineId, ...descendants.filter(isState).map((d) => d.id)]) for (const a of phasesOf(model, s, machineId)) acts.push({ touch: touchOf(model, a, scope), performs: performedActions(model, a) });
  for (const t of transitions) {
    const e = effectTouch(model, t, scope);
    if (e !== undefined) acts.push({ touch: e.touch, performs: e.acts.flatMap((a) => performedActions(model, a)) });
  }
  const mine = new Set(acts.flatMap((a) => a.performs.map((x) => x.id)));
  const others = writersOf(model).filter((w) => !own.has(w.id) && !w.bases.has(machineId) && (!mine.has(w.id) || w.always === true));
  const asks: Touch = textTouch(model, texts, scope);
  const touches = [asks, ...acts.map((a) => a.touch), ...transitions.flatMap((t) => guardTouch(model, t, scope) ?? [])];
  const far = new Set(touches.flatMap((t) => [...t.farIds]));
  const self = acts.some((a) => a.touch.writeIds.size > 0) ? otherInstance(model, machine, far) : undefined;
  if (self !== undefined) others.push(self);
  const { doing, dones } = doingOf(model, machineId, phasesOf);
  if (others.length === 0 && doing === undefined) return undefined;

  const nameOf = (id: ElementId): string | undefined => {
    const f = model.get(id);
    return f === undefined ? undefined : (f.declaredName ?? effectiveNameOf(model, f));
  };
  /** Is it a feature of a definition both are of? Each has its own then, and only a path (`e.n`) reads that of the other. */
  const ofEach = (id: ElementId, w: Writer): boolean => {
    if (w === self || far.has(id)) return false;
    const shared = [...own].filter((x) => x === w.id || w.bases.has(x));
    return shared.length > 0 && model.ancestors(id).some((a) => shared.includes(a.id));
  };
  const met = new Set<Writer>();
  const meeting = (value: string, w: Writer): Meeting => ({ value, by: w.label, ...(w.again === true ? { again: true } : {}) });
  /** What the machine works out itself from a value of another. */
  const worked = new Map<ElementId, Meeting>();
  const reads = (touch: Touch): Meeting | undefined => {
    let first: Meeting | undefined;
    for (const id of touch.readIds) first ??= worked.get(id);
    for (const w of others) {
      for (const id of touch.readIds) {
        const name = nameOf(id);
        if (ofEach(id, w)) continue;
        if (!w.ids.has(id) && !w.names.has('*') && !(name !== undefined && w.names.has(name))) continue;
        met.add(w);
        first ??= meeting(name ?? id, w);
        break;
      }
      // A path that leads to nothing found may lead to what has that name.
      const name = touch.farNames.size === 0 ? undefined : [...touch.farNames].find((n) => w.names.has('*') || w.names.has(n) || [...w.ids].some((id) => nameOf(id) === n));
      if (name === undefined) continue;
      met.add(w);
      first ??= meeting(name, w);
    }
    return first;
  };
  for (let more = true; more; ) {
    more = false;
    for (const { touch } of acts) {
      const m = reads(touch);
      if (m === undefined) continue;
      for (const id of touch.writeIds) {
        if (worked.has(id)) continue;
        worked.set(id, m);
        more = true;
      }
    }
  }
  const guards = new Map<ElementId, Meeting | undefined>();
  const all = new Map<string, Meeting>();
  const keep = (m: Meeting | undefined): Meeting | undefined => (m === undefined || all.has(m.value) ? m : (all.set(m.value, m), m));
  for (const m of worked.values()) keep(m);
  for (const t of transitions) {
    const g = guardTouch(model, t, scope);
    guards.set(t.id, g === undefined ? undefined : keep(reads(g)));
  }
  const read = new Set<ElementId>(touches.flatMap((t) => [...t.readIds]));
  const asked = keep(reads(asks));
  let askedDoing: Meeting | undefined;
  for (const id of asks.readIds) askedDoing ??= dones.get(id);
  if (all.size === 0 && (doing === undefined || (askedDoing === undefined && !transitions.some((t) => [...(guardTouch(model, t, scope)?.readIds ?? [])].some((id) => dones.has(id)))))) return undefined;

  const sends = acts.some((a) => a.performs.some((x) => x.eClass === 'SendActionUsage'));
  const changing = new Set([...met].filter((w) => w !== self).map((w) => w.id));
  const late = met.size > 0 && comesLate(model, machine) && !fromStart(model, machine, new Set(), unchangedFor(model, machine, read, changing));
  const atOnce = late || [...met].some((w) => w.names.size > 0 || touches.some((t) => t.farNames.size > 0) || (w.on.size > 0 && sends) || [...w.early].some((id) => read.has(id)));
  const labels = [...new Set([...met].flatMap((w) => [...w.on]))];
  const known = new Map<string, boolean>();
  return {
    guard: (tr) => guards.get(tr.id),
    asked,
    askedDoing,
    doing,
    atOnce,
    wakes: (label) => {
      let hit = known.get(label);
      if (hit === undefined) known.set(label, (hit = isDwellLabel(label) ? labels.includes(null) : labels.some((l) => l !== null && sameEvent(model, l, label))));
      return hit;
    },
    all: [...all.values()],
  };
}

const NONE: ReadonlySet<ElementId> = new Set();

/** The values the do actions of the states of the machine give, with what is worked out from them, and how far they are given. */
function doingOf(model: Model, machineId: ElementId, phases: typeof phasesOf): { doing: Doing | undefined; dones: ReadonlyMap<ElementId, Meeting> } {
  const { descendants, transitions } = machineRegion(model, machineId);
  const scope = regionScope(model, machineId);
  const wide = (ids: Iterable<ElementId>): Set<ElementId> => {
    const out = new Set<ElementId>();
    for (const id of ids) {
      const f = model.get(id);
      if (f !== undefined) for (const x of [id, ...oneWith(model, f)]) out.add(x);
    }
    return out;
  };
  interface Act { reads: ReadonlySet<ElementId>; writes: ReadonlySet<ElementId>; sure: boolean }
  const actOf = (touch: Touch, acts: readonly ElementRecord[]): Act => ({ reads: touch.readIds, writes: wide(touch.writeIds), sure: acts.length === 1 && acts[0]!.eClass === 'AssignmentActionUsage' });
  const dos = new Map<ElementId, Act>();
  const dones = new Map<ElementId, Meeting>();
  for (const s of descendants.filter(isState)) {
    const acts = phases(model, s.id, machineId).filter((a) => a.attrs.stateSubaction === 'do').map((a) => actOf(touchOf(model, a, scope), [a]));
    const writes = new Set(acts.flatMap((a) => [...a.writes]));
    if (writes.size === 0) continue;
    dos.set(s.id, { reads: new Set(acts.flatMap((a) => [...a.reads])), writes, sure: true });
    for (const id of writes) {
      const f = model.get(id)!;
      if (!dones.has(id)) dones.set(id, { value: f.declaredName ?? effectiveNameOf(model, f) ?? id, by: `\`${model.qualifiedName(s.id) || s.id}\``, inside: true });
    }
  }
  if (dos.size === 0) return { doing: undefined, dones };
  const performs = new Map<ElementId, Act>();
  for (const s of [machineId, ...descendants.filter(isState).map((d) => d.id)]) for (const a of phases(model, s, machineId)) if (a.attrs.stateSubaction !== 'do') performs.set(a.id, actOf(touchOf(model, a, scope), [a]));
  const effects = new Map<ElementId, Act>();
  for (const t of transitions) {
    const e = effectTouch(model, t, scope);
    if (e !== undefined) effects.set(t.id, { ...actOf(e.touch, e.acts), ...(e.acts.length === 0 ? { sure: e.touch.writeIds.size === 1 } : {}) });
  }
  for (let more = true; more; ) {
    more = false;
    for (const a of [...dos.values(), ...performs.values(), ...effects.values()]) {
      const from = [...a.reads].find((id) => dones.has(id));
      if (from === undefined) continue;
      for (const id of a.writes) if (!dones.has(id)) dones.set(id, dones.get(from)!), (more = true);
    }
  }
  const guards = new Map(transitions.map((t) => [t.id, guardTouch(model, t, scope)?.readIds ?? NONE]));
  const leaf = (s: ElementId): boolean => !descendants.some((d) => d.ownerId === s && isState(d));
  /** The states whose do action is done where the transition is taken: it waits for that of its source. */
  const doneAt = (t: ElementRecord): ElementId | undefined => (isCompletion(t) && t.source?.[0] !== undefined && leaf(t.source[0]) ? t.source[0] : undefined);
  const meets = (ids: ReadonlySet<ElementId>, active: readonly ElementId[], open: ReadonlySet<ElementId>, done?: ElementId): ElementId | undefined => {
    for (const id of ids) if (open.has(id) || active.some((s) => s !== done && dos.get(s)?.writes.has(id) === true)) return id;
    return undefined;
  };
  return {
    dones,
    doing: {
      guard: (tr, active, open) => {
        const id = meets(guards.get(tr.id) ?? NONE, active, open, doneAt(tr));
        return id === undefined ? undefined : dones.get(id);
      },
      after: (open, before, fired, done, active) => {
        const out = new Set(open);
        const ended = new Set(fired.map(doneAt));
        const left = before.filter((s) => dos.has(s) && (!active.includes(s) || done.visited.includes(s)));
        for (const s of left) {
          const act = dos.get(s)!;
          const known = ended.has(s) && meets(act.reads, before, open, s) === undefined;
          for (const id of act.writes) if (!known) out.add(id);
          else if (!before.some((x) => x !== s && dos.get(x)?.writes.has(id) === true)) out.delete(id);
        }
        const give = (act: Act | undefined, during: readonly ElementId[]): void => {
          if (act === undefined) return;
          const unsure = meets(act.reads, active, out) !== undefined;
          for (const id of act.writes) if (unsure) out.add(id);
          else if (act.sure && !during.some((s) => dos.get(s)?.writes.has(id) === true)) out.delete(id);
        };
        for (const p of done.performed) if (p.phase === 'exit') give(performs.get(p.actionId), left.filter((s) => s !== p.stateId));
        for (const t of fired) give(effects.get(t.id), []);
        for (const p of done.performed) if (p.phase === 'entry') give(performs.get(p.actionId), []);
        return out;
      },
    },
  };
}

/** May one thing that arrives be taken under both labels: the same name, or two types of which one is a kind of the other? */
function sameEvent(model: Model, a: string, b: string): boolean {
  if (a === b) return true;
  const named = (n: string): ElementRecord[] => model.all().filter((e) => e.attrs.isLibrary !== true && e.declaredName === n.split(/::|\./).at(-1));
  const kinds = (n: string): Set<ElementId> => new Set(named(n).flatMap((e) => [e.id, ...generalizationsOf(model, e.id).map((g) => g.id)]));
  const [x, y] = [kinds(a), kinds(b)];
  return named(a).some((e) => y.has(e.id)) || named(b).some((e) => x.has(e.id));
}
