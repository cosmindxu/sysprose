/** What a constraint takes its body and its parameters from: all it specialises, and what a clause such as `assert lim { … }` names. */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { unquoteName } from '@core/index';
import { resolveFullName } from './bind';
import { effectiveNameOf, generalizationsOf } from './inheritance';

export const CLAUSES: ReadonlySet<unknown> = new Set(['assert', 'require', 'assume']);
export const isConstraint = (e: ElementRecord): boolean => e.eClass === 'ConstraintUsage' && e.attrs.isLibrary !== true;
/** `assert lim { … }`: a clause that names a constraint instead of declaring one. */
export const namesOne = (e: ElementRecord): boolean => CLAUSES.has(e.attrs.requirementRole) && e.attrs.declares === undefined && e.declaredName !== undefined && isConstraint(e);

/** The constraint a clause names, which the load leaves a name. A clause introduces none: beside another of the same name it is about what the name means without either. */
function constraintNamed(model: Model, el: ElementRecord): ElementRecord | undefined {
  const name = unquoteName(el.declaredName);
  for (let from = el.ownerId; from !== null; from = model.require(from).ownerId) {
    const hit = resolveFullName(model, el.declaredName!, from, { exclude: el.id });
    if (hit === undefined) return undefined;
    if (!namesOne(hit)) return isConstraint(hit) ? hit : undefined;
    from = hit.ownerId;
    if (from === null) return undefined;
    const inherited = generalizationsOf(model, from).flatMap((g) => model.children(g.id)).find((c) => effectiveNameOf(model, c) === name && !namesOne(c));
    if (inherited !== undefined) return isConstraint(inherited) ? inherited : undefined;
  }
  return undefined;
}

/** All `el` specialises, the nearest first, and what a clause names among it. */
export function constraintsAbove(model: Model, el: ElementRecord): ElementRecord[] {
  const out = new Map<ElementId, ElementRecord>();
  const add = (e: ElementRecord): void => {
    const named = namesOne(e) ? constraintNamed(model, e) : undefined;
    for (const g of [...(named === undefined ? [] : [named]), ...(named === undefined ? [] : generalizationsOf(model, named.id)), ...generalizationsOf(model, e.id)]) {
      if (g.id === el.id || out.has(g.id) || g.attrs.isLibrary === true) continue;
      out.set(g.id, g);
      if (namesOne(g)) add(g);
    }
  };
  add(el);
  return [...out.values()];
}

/** The scopes the names of a relation are read in, in that order: its owner's, and its own unless its body was put in ({@link ./constraint-bodies}). */
export const scopesOf = (el: ElementRecord): ElementId[] => (el.ownerId == null ? [el.id] : el.attrs.bodyPutIn === true ? [el.ownerId] : [el.ownerId, el.id]);
