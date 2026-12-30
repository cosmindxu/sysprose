/** By which ways relations read their values: the features of each step of a name, `v` and its `x` for `v.x`, where the relation is read. */
import type { ElementId, Model } from '@core/index';
import { sharedDefinitions } from './defining-equation';
import type { Obligation } from './obligations';

/** Each way of more than one step, the feature whose value is read last. A step that is not found is left out. */
export function waysRead(model: Model, rows: Iterable<Obligation>): ElementId[][] {
  const out = new Map<string, ElementId[]>();
  for (const r of rows) {
    const at = r.instance?.contextId ?? model.get(r.element.id)?.ownerId;
    if (at == null || !model.has(at)) continue;
    const there = sharedDefinitions(model).denote(at);
    for (const v of r.vars) {
      const steps = v.path.split('.');
      if (steps.length < 2) continue;
      const way = steps.flatMap((_, k) => (k === steps.length - 1 ? [v.featureId] : there.get(steps.slice(0, k + 1).join('.'))?.feature.id ?? []));
      out.set(way.join(' '), way);
    }
  }
  return [...out.values()];
}
