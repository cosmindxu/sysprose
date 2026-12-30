/**
 * Which waits of a machine (`accept after n`, SysML v2 §7.17.8, §7.18.3) are surely over on some run.
 *
 * The walk has no clock: it offers every wait at any time. What it never comes to is never come to; what it comes to over a wait
 * may be out of reach, where another wait is over first. ONE RULE, in two halves:
 *
 *  1. A wait that a shorter one without a guard, out of the same state or one around it, always comes before is never over: the
 *     walk does not offer it (`comesTooLate`, `./config`).
 *  2. Any other wait is surely over on some run only where nothing can cut it short: every other wait out of its state is at
 *     least as long in the same unit, none out of a state around it or a state inside it leads out of its state, none runs in
 *     another region at the same time, and no change is waited for beside it. An event is no hindrance: it need not come.
 *
 * A wait of neither kind leaves the machine undecided where the answer would be yes.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { afterDuration, dwellTicks, isParallelState, machineRegion } from './config';

export const WAIT_SENTENCE =
  'the walk has no clock, and something else may leave its state before this wait is over';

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
    if (other.chain.includes(own.from)) return other.t.target?.[0] === own.from || !chain(other.t.target![0]!).includes(own.from);
    const meet = own.chain.find((s) => other.chain.includes(s));
    return meet !== undefined && isParallelState(model, meet);
  };
  // An instant (`accept at`) may have passed before its state is entered.
  return rivals.filter((r) => isWait(r.t) && (r.t.attrs.timeTriggerAt === true || rivals.some((o) => o !== r && mayCutShort(r, o)))).map((r) => r.t);
}
