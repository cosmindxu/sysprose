/**
 * Which waits of a machine (`accept after n`, SysML v2 §7.17.8, §7.18.3) are surely over on some run.
 *
 * The walk has no clock: it offers every wait at any time. What it never comes to is never come to; what it comes to over a wait
 * may be out of reach, where another wait is over first. ONE RULE, in three parts:
 *
 *  1. A wait that a shorter one without a guard, out of the same state or one around it, always comes before is never over: the
 *     walk does not offer it (`comesTooLate`, `./config`).
 *  2. Any other wait is surely over on some run only where nothing can cut it short: every other wait out of its state is at
 *     least as long in the same unit, none out of a state around it or a state inside it leads out of its state (nor, where it has a guard, is
 *     over inside it and may change what the guard reads), none runs in
 *     another region at the same time, and no change is waited for beside it. An event is no hindrance: it need not come.
 *
 *  3. Or where some run takes it, the seconds counted ({@link timedRuns}).
 *
 * A wait of no such kind leaves the machine undecided where the answer would be yes, and what the walk comes to over such waits only is
 * told neither reached nor unreachable ({@link comeToWithout}).
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { afterDuration, dwellTicks, guardTextOf, isParallelState, machineRegion } from './config';
import type { ExploreResult } from './explore';

export const WAIT_SENTENCE =
  'the walk has no clock, and something else may leave its state before this wait is over';

/** Of a state or transition the walk comes to over such waits only. */
export const OVER_WAIT = `only after a wait: ${WAIT_SENTENCE}`;

/** The transitions of `came` that are taken after a wait, and of which it is not told whether that wait is ever over. */
export function waitsNotCompared(model: Model, machineId: ElementId, came: readonly ElementRecord[]): ElementRecord[] {
  const region = machineRegion(model, machineId);
  const isWait = (t: ElementRecord): boolean => afterDuration(t) !== undefined;
  /** `id` and the states around it, innermost first, the machine last. */
  const chain = (id: ElementId): ElementId[] => {
    const out: ElementId[] = [];
    for (let at: ElementId | null = id; at !== null && !out.includes(at); at = region.parentOf(at)) out.push(at);
    return out;
  };
  const rivals = came.filter((t) => isWait(t) || t.attrs.changeTrigger === true).map((t) => ({ t, from: t.source![0]!, chain: chain(t.source![0]!) }));
  const mayCutShort = (own: (typeof rivals)[number], other: (typeof rivals)[number]): boolean => {
    if (other.from === own.from) {
      if (!isWait(other.t)) return true;
      const [n, m] = [dwellTicks(own.t, model), dwellTicks(other.t, model)];
      return n === undefined || m === undefined || m < n;
    }
    if (own.chain.includes(other.from)) return true;
    if (other.chain.includes(own.from)) return guardTextOf(own.t) !== undefined || other.t.target?.[0] === own.from || !chain(other.t.target![0]!).includes(own.from);
    const meet = own.chain.find((s) => other.chain.includes(s));
    return meet !== undefined && isParallelState(model, meet);
  };
  // An instant (`accept at`) may have passed before its state is entered.
  return rivals.filter((r) => isWait(r.t) && (r.t.attrs.timeTriggerAt === true || rivals.some((o) => o !== r && mayCutShort(r, o)))).map((r) => r.t);
}

/** The most points in time {@link timedRuns} follows. */
const TIMED_POINTS = 20_000;

/**
 * What runs of the machine come to with their time counted: a step of `walk` over a wait takes what is left of it, and is taken only
 * where no other wait open there is over before; an event comes at once. Sure, and not all: a run whose event comes later, or whose
 * shorter wait ends with its guard false, is not followed.
 */
export function timedRuns(model: Model, machineId: ElementId, walk: ExploreResult): { states: Set<ElementId>; transitions: Set<ElementId> } {
  const out = { states: new Set<ElementId>(), transitions: new Set<ElementId>() };
  const region = machineRegion(model, machineId);
  /** `id` and the states around it. */
  const chain = (id: ElementId | undefined): ElementId[] => {
    const ids: ElementId[] = [];
    for (let at = id ?? null; at !== null && !ids.includes(at); at = region.parentOf(at)) ids.push(at);
    return ids;
  };
  /** What a step leaves and what it enters, each with all that is in it: the two states just inside the innermost one around both. */
  const moved = (t: ElementRecord): (ElementId | undefined)[] => {
    const [from, to] = [chain(t.source?.[0]), chain(t.target?.[0])];
    const both = from.slice(1).find((s) => to.indexOf(s) > 0);
    return both === undefined ? [undefined] : [from[from.indexOf(both) - 1], to[to.indexOf(both) - 1]];
  };
  /** The waits out of a state, with their length: none where it is not told, or where the end is no matter of how long. */
  const waitsOf = new Map<ElementId, { id: ElementId; ticks: number | undefined }[]>();
  for (const t of region.transitions) {
    const from = t.source?.[0];
    if (from === undefined || (afterDuration(t) === undefined && t.attrs.changeTrigger !== true)) continue;
    const ticks = t.attrs.changeTrigger === true || t.attrs.timeTriggerAt === true ? undefined : dwellTicks(t, model);
    waitsOf.set(from, [...(waitsOf.get(from) ?? []), { id: t.id, ticks }]);
  }
  const waiting = new Set([...waitsOf.values()].flat().map((w) => w.id));
  interface Point { at: number; age: ReadonlyMap<ElementId, number> }
  const points: Point[] = Array.from({ length: walk.openings }, (_, at) => ({ at, age: new Map() }));
  const seen = new Set<string>();
  for (const { at, age } of points) {
    const active = walk.configStates[at]!;
    const key = `${at}|${active.map((s) => (waitsOf.has(s) ? age.get(s) ?? 0 : '')).join()}`;
    if (seen.has(key)) continue;
    if (seen.size >= TIMED_POINTS) break;
    seen.add(key);
    for (const s of active) out.states.add(s);
    const open = active.flatMap((s) => (waitsOf.get(s) ?? []).map((w) => ({ id: w.id, left: w.ticks === undefined ? undefined : w.ticks - (age.get(s) ?? 0) })));
    walk.successors[at]!.forEach((to, k) => {
      const { fired } = walk.actTable[walk.successorActs[at]![k]!]!;
      // Several take one step together, each in its own region: at one time.
      const [passes, ...others] = fired.map((t) => (waiting.has(t) ? open.find((w) => w.id === t)?.left : 0));
      if (others.some((n) => n !== passes) || passes === undefined || passes < 0 || (passes > 0 && open.some((w) => w.left === undefined || w.left < passes))) return;
      for (const t of fired) out.transitions.add(t);
      const anew = fired.flatMap((t) => moved(model.require(t)));
      if (anew.includes(undefined)) return;
      const stays = active.filter((s) => !chain(s).some((x) => anew.includes(x)));
      points.push({ at: to, age: new Map(stays.map((s) => [s, (age.get(s) ?? 0) + passes])) });
    });
  }
  return out;
}

/** The states `walk` comes to and the transitions it takes without one of the waits `open` before. */
export function comeToWithout(walk: ExploreResult, open: ReadonlySet<ElementId>): { states: Set<ElementId>; transitions: Set<ElementId> } {
  const states = new Set<ElementId>();
  const transitions = new Set(walk.openingActs.fired);
  const met = new Set(Array.from({ length: walk.openings }, (_, i) => i));
  for (const i of met) {
    for (const s of walk.configStates[i]!) states.add(s);
    walk.successors[i]!.forEach((to, k) => {
      const { fired } = walk.actTable[walk.successorActs[i]![k]!]!;
      if (fired.some((t) => open.has(t))) return;
      met.add(to);
      for (const t of fired) transitions.add(t);
    });
  }
  return { states, transitions };
}
