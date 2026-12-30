/**
 * A LIMIT WITH A STRUCTURE, `attribute l : Lims;` in a requirement or a package, WHERE A PART HAS A `Lims` AS WELL.
 *
 * `attribute def Lims { attribute max : Real = 3.0; }` gives each Lims its max. A question about any design leaves open what the
 * design states, and asks for what a requirement states ({@link ./requirement-clauses}, `standsOutright`). The one number of the
 * definition is both, so in the reading for such a question each limit states it itself, as `attribute l : Lims { attribute :>> max =
 * 3.0; }` does, and what the definition states is the number of the parts.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { effectiveFeatures, effectiveNameOf, generalizationsOf } from './inheritance';
import { land, readingFrom } from './path-values';
import { isRequirementElement, standsOutright, usesOf } from './requirement-clauses';
import { statesValue } from './states-value';

/** The reading `model` in which each limit and constant has itself the numbers `stated` of its attribute definition; `model` where none has one. */
export function limitsStated(model: Model, stated: ReadonlySet<ElementId>): Model {
  const kinds = new Set([...stated].flatMap((id) => { const owner = model.get(model.get(id)?.ownerId ?? ''); return owner?.eClass === 'AttributeDefinition' ? [owner.id] : []; }));
  if (kinds.size === 0) return model;
  const isRoot = (f: ElementRecord): boolean => {
    const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
    return f.attrs.isLibrary !== true && (owner === undefined || owner.eClass.endsWith('Package') || isRequirementElement(owner)) && standsOutright(model, f) && f.attrs.value === undefined;
  };
  // One in another attribute definition is in what is of that one.
  const reach = new Set(kinds);
  for (const k of reach) for (const f of usesOf(model, k)) { const owner = model.get(f.ownerId ?? ''); if (owner?.eClass === 'AttributeDefinition') reach.add(owner.id); }
  const roots = [...new Set([...reach].flatMap((k) => usesOf(model, k)))].filter(isRoot);
  if (roots.length === 0) return model;
  // The general first: what it is given is what a special has.
  const above = new Map(roots.map((f) => [f.id, generalizationsOf(model, f.id).length]));
  roots.sort((a, b) => above.get(a.id)! - above.get(b.id)!);
  return readingFrom(model, (m) => {
    const given = new Set(stated);
    const state = (at: ElementId, around: ReadonlySet<ElementId>): void => {
      const its = [m.require(at), ...generalizationsOf(m, at)].filter((g) => reach.has(g.id));
      if (its.length === 0 || its.every((g) => around.has(g.id))) return;
      const inside = new Set([...around, ...its.map((g) => g.id)]);
      for (const f of effectiveFeatures(m, at)) {
        if (!statesValue(m, f) || f.attrs.isLibrary === true) continue;
        const has = given.has(f.id);
        if (f.ownerId === at) { if (f.attrs.value === undefined) state(f.id, inside); continue; }
        if (!has && (f.attrs.value !== undefined || !generalizationsOf(m, f.id).some((g) => reach.has(g.id)))) continue;
        const id = `${at}::stated::${f.id}`;
        const { value, valueText, unit, defaultValue } = f.attrs;
        const name = effectiveNameOf(m, f);
        m.create('AttributeUsage', { id, ownerId: at, ...(name === undefined ? {} : { declaredName: name }), attrs: has ? { value, ...(valueText === undefined ? {} : { valueText }), ...(unit === undefined ? {} : { unit }), ...(defaultValue === undefined ? {} : { defaultValue }) } : {} });
        m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id] });
        land(m, id, f.id, at);
        if (has) given.add(id);
        else state(id, inside);
      }
    };
    for (const f of roots) state(f.id, new Set());
  });
}
