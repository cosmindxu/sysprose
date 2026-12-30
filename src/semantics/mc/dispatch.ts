/**
 * WHO TAKES AN EVENT. The one place this rule is written; the walk, the runs, the properties and the comparisons follow it.
 *
 * From `StatePerformances.kerml` and KerML 9.2.11.1, `Performances.kerml` (`isDispatch` true, `dispatchScope` the root of the
 * composition) and `Triggers.kerml`:
 *
 *  1. SCOPE. An event is one transfer. In one machine, all its regions and the regions in them together, at most one transition accepts
 *     it. Two machines, of two parts or of one, are two scopes: each may accept it once.
 *  2. WHICH REGION. Any whose active state has a transition for it with a true guard. The text prefers none: the walk follows each, a
 *     run takes the first one written and says which regions missed the event.
 *  3. INNER AND OUTER. The text gives no order between a state and one inside it. The declared reading stays: the inner one wins; where
 *     a region and a state around the regions both wait for one event nothing is told.
 *  4. NOT TAKEN, OR TAKEN. An event no transition can accept as it comes is dropped, and one that is taken is gone: the state it leads
 *     to began after it came. Nothing is kept for later (`deferrable`).
 *  5. SEVERAL COPIES are several transfers. Two of them can move two regions, one after the other.
 *  6. SET BY THE MODEL. `isDispatch` belongs to each state, not to the machine as a whole, so what a model that sets it, or another
 *     feature of the rule, means for every state is not read: such a machine is not walked and not run ({@link dispatchRefusal}).
 *  7. TIME AND CHANGE. Each `accept after`, `accept at` and `accept when` makes a signal of its own (`TriggerAfter`, `TriggerAt` and
 *     `TriggerWhen` give a new one each), so there is nothing two regions could compete for: each takes its own ({@link goesToOne}).
 *  8. END OF REGIONS. A transition without a trigger accepts nothing. A parallel state is complete when every region is; two regions
 *     that end on `e` need two of them.
 *  9. BETWEEN TWO STEPS THAT NEED NO EVENT one may come: `isRunToCompletion` keeps transitions out of an entry, and forbids nothing
 *     else. That such steps come before the next event is the reading of a run, not of the text. What holds with them first and not
 *     when an event comes between is undecided, and says so (`EVENT_BETWEEN`, `./publishable`).
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { generalizationsOf } from '../inheritance';
import { isDwellLabel, machineRegion } from './config';

/** Is what `label` names one transfer that all regions of the machine wait for, of which one takes it? Rule 7 names what is not. */
export const goesToOne = (label: string): boolean => label !== '' && !isDwellLabel(label) && !/^when\b/.test(label.trim());

/** The features the rule rests on (`Occurrence`, `StatePerformance`), with the value the rule takes them to have where it is one. */
const RESTS_ON: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['isDispatch', true], ['isRunToCompletion', true], ['isTriggerDuring', true],
  ['dispatchScope', undefined], ['runToCompletionScope', undefined], ['incomingTransferSort', undefined],
  ['deferrable', undefined], ['acceptable', undefined], ['accepted', undefined],
]);

/** What is said of an event that several `regions` wait for; in a run, of those that waited in vain, with the ones it `gave` it to. */
export function oneTakesSentence(label: string, regions: readonly string[], gave?: readonly string[]): string {
  const all = (xs: readonly string[]): string => xs.map((x) => `\`${x}\``).join(' and ');
  return gave === undefined
    ? `\`${label}\` is waited for by ${all(regions)} at once, and only one of them takes it (KerML 9.2.11.1): each possibility is followed`
    : `\`${label}\` went to ${all(gave)} where ${all(regions)} waited for it too: only one region takes an event (KerML 9.2.11.1), the text does not say which, and a run gives it to the first one written`;
}

/** Which feature of the rule the machine, a state of it or one of what they are of sets otherwise than the rule has it, as a sentence. */
export function dispatchRefusal(model: Model, machineId: ElementId): { reason: string; elementId: ElementId } | undefined {
  const view = machineRegion(model, machineId);
  const holders = new Set<ElementId>([machineId, ...view.bases, ...view.descendants.map((e) => e.id)]);
  for (const id of [...holders]) if (/State/.test(model.get(id)?.eClass ?? '')) for (const g of generalizationsOf(model, id)) if (g.attrs.isLibrary !== true) holders.add(g.id);
  // The part that performs the machine decides one of them for it (`isRunToCompletion default this.isRunToCompletion`).
  const part = model.get(machineId)?.ownerId;
  if (part != null) holders.add(part);
  for (const id of holders) {
    for (const f of model.children(id)) {
      const name = setBy(f);
      if (name === undefined || (id === part && !/^(isR|r)unToCompletion/.test(name))) continue;
      const usual = RESTS_ON.get(name);
      if (usual !== undefined && (f.attrs.value === usual || f.attrs.value === String(usual))) continue;
      return {
        elementId: f.id,
        reason: `\`${model.qualifiedName(id) || id}\` sets \`${name}\`, which decides who takes an event (KerML 9.2.11.1); only its usual value is read`,
      };
    }
  }
  return undefined;
}

/** The feature of the rule that `f` redefines, by the name it is written with. */
function setBy(f: ElementRecord): string | undefined {
  const named = Array.isArray(f.attrs.redefines) ? f.attrs.redefines : [];
  return named.map((n) => String(n).split(/::|\./).at(-1)!).find((n) => RESTS_ON.has(n));
}
