/**
 * The worklist of a run that releases values (`--free`, and `consistency`, which releases every one the design states: a limit in a
 * requirement and a constant of a package stand).
 *
 * A value is one number in every instance of its feature, so the worklist reads it by one name wherever it is read. Released,
 * it is no longer one number: H's x, that of a special `H2 :> H` and that of each part of either are as many values as those
 * of a feature the file says nothing of. Dropping the row that states the number and keeping the one name let what H2
 * asserts, `x >= 1.0`, hold of every H, and `s.x >= 0.5` was proved of a plain H, which may have 0. So the worklist is made
 * again over a reading in which the released features state no value, and each instance has a name of its own there, as it has
 * where the file states none.
 *
 * `bind Bus::voltage = Pack::voltage;` in a rack names the features of the types for those of its parts: what the one Bus of
 * the model has. While there is one, that value stays one value under the type's name; where there are more, the relation does
 * not say of which it holds, and is not read.
 *
 * What says one thing of several items for the one value the model states of them, `4 * w.mass` for the sum of four masses, is not
 * read either once that value is released ({@link readingWithout}).
 */
import { isDefinition, type ElementId, type ElementRecord, type Model } from '@core/index';
import { conforms } from './conformance';
import { effectiveQualifiedName, redefinedClosure } from './inheritance';
import type { Refusal } from './contracts';
import { obligationsOf, type Obligation, type ObligationOptions } from './obligations';
import { boundReading, isOne, readingWithout, releasedReading, STEP_KINDS } from './path-values';

export interface ReleasedRows {
  /** The model without the values released: what `rows` is the worklist of. */
  model: Model;
  rows: readonly Obligation[];
  /** The names asked for, and that of each instance the value released was the value of. */
  free: ReadonlySet<string>;
}

/** The last answer for a worklist: every record of one run asks for the same. */
const last = new WeakMap<readonly Obligation[], { rev: number; key: string; of: ReleasedRows }>();

/** `rows`, the worklist of `model`, with the values of the features `names` and `ids` name released. */
export function releasedRows(
  model: Model,
  rows: readonly Obligation[],
  names: ReadonlySet<string>,
  opts: { ids?: ReadonlySet<ElementId>; worklist?: ObligationOptions } = {},
): ReleasedRows {
  if (names.size === 0 && (opts.ids === undefined || opts.ids.size === 0)) return { model, rows, free: names };
  const released = new Set<ElementId>(opts.ids ?? []);
  for (const el of model.all()) if (el.attrs.isLibrary !== true && names.has(effectiveQualifiedName(model, el.id))) released.add(el.id);
  // The value of one instance is released by its symbol, which no element has.
  const open = new Set(released);
  for (const { vars } of rows) for (const v of vars) if (names.has(v.qualifiedName) && !open.has(v.featureId)) for (const g of [v.featureId, ...redefinedClosure(model, model.require(v.featureId)).map((f) => f.id)]) open.add(g);
  if (released.size === 0) {
    const reading = readingWithout(model, (id) => open.has(id));
    return { model: reading, rows: reading === model ? rows : obligationsOf(reading, opts.worklist ?? {}), free: names };
  }
  const bound = new Map([...released].flatMap((id) => { const g = boundAbove(model, id, released); return g === undefined ? [] : [[id, g] as const]; }));
  const key = `${[...released].sort().join('\n')}\n\n${[...names].sort().join('\n')}\n\n${opts.worklist?.scopeId ?? ''}\n\n${(opts.worklist?.whole ?? []).join('\n')}`;
  const hit = last.get(rows);
  if (hit !== undefined && hit.rev === model.rev && hit.key === key) return hit.of;
  if (bound.size > 0) {
    // What is released is what the feature states: what its general binds holds of it, and is its value then.
    const left = new Set([...names].filter((n) => ![...bound.keys()].some((id) => effectiveQualifiedName(model, id) === n)));
    const other = new Map([...bound].filter(([id, g]) => ['value', 'unit'].some((k) => model.get(id)!.attrs[k] !== g.attrs[k])));
    const held = other.size === 0 ? model : boundReading(model, other);
    const of = releasedRows(held, held === model ? rows : obligationsOf(held, opts.worklist ?? {}), left, { ...opts, ids: new Set([...released].filter((id) => !bound.has(id))) });
    last.set(rows, { rev: model.rev, key, of });
    return of;
  }
  // A value the relations name by its type stays where there is one of that type. The worklist at hand names it as the released
  // one does, so this is settled before that one is made: to make it is what a run spends its time on.
  const stays = (list: readonly Obligation[]): ElementId[] => [...new Set([...namedByType(model, list, released).values()].flat())].filter((id) => isInstantiatedOnce(model, model.get(id)!.ownerId!));
  for (const id of stays(rows)) [released, open].forEach((s) => s.delete(id));
  const from = readingWithout(model, (id) => open.has(id));
  let reading = released.size === 0 ? from : releasedReading(from, released);
  let again: readonly Obligation[] = reading === model ? rows : obligationsOf(reading, opts.worklist ?? {});
  const more = stays(again);
  if (more.length > 0) {
    for (const id of more) released.delete(id);
    reading = released.size === 0 ? from : releasedReading(from, released);
    again = reading === model ? rows : obligationsOf(reading, opts.worklist ?? {});
  }
  const byType = namedByType(model, again, released);
  if ([...byType.values()].flat().some((id) => released.has(id))) again = again.map((r) => ((byType.get(r.element.id) ?? []).some((id) => released.has(id)) && r.encodable === true ? { ...r, encodable: OF_WHICH } : r));
  const free = new Set(names);
  const known = new Map<ElementId, boolean>();
  // The value a feature has is the nearest one stated on its line: another one than the released is not released with it.
  const states = (g: ElementRecord): boolean => released.has(g.id) || g.attrs.value !== undefined;
  const isReleased = (id: ElementId): boolean => {
    let hit = known.get(id);
    if (hit === undefined) {
      const f = model.get(id);
      const from = f === undefined ? undefined : [f, ...redefinedClosure(model, f)].find(states);
      known.set(id, (hit = from !== undefined && released.has(from.id)));
    }
    return hit;
  };
  for (const r of again) for (const v of r.vars) if (isReleased(v.featureId)) free.add(v.qualifiedName);
  const of = { model: reading, rows: again, free };
  last.set(rows, { rev: model.rev, key, of });
  return of;
}

/**
 * The general of `id` that binds the feature to a value nothing here releases. `attribute x = 2.0;` in H is of every H, and of
 * an H2 whose `:>> x = 2.0` is released: only a `default` gives way (KerML, `isDefault` of a FeatureValue). Taken for free, x <= 3.0 had a design against it.
 */
const boundAbove = (model: Model, id: ElementId, released: ReadonlySet<ElementId>): ElementRecord | undefined =>
  redefinedClosure(model, model.require(id)).find((g) => g.attrs.value !== undefined && g.attrs.defaultValue !== true && g.attrs.initialValue !== true && !released.has(g.id));

/** Why a relation that names a feature by its type is not read where there are several of that type, each with a value of its own. */
export const OF_WHICH: Refusal = {
  reason: 'unread-definition',
  detail: 'the relation names a feature of a type from outside it, and the model has more than one of that type: the value is each one’s own, and the relation does not say of which it holds',
};

/** The features of `released` that an axiom written outside their type names by the type (`Bus::voltage`), by the axiom. */
function namedByType(model: Model, rows: readonly Obligation[], released: ReadonlySet<ElementId>): Map<ElementId, ElementId[]> {
  const out = new Map<ElementId, ElementId[]>();
  for (const r of rows) {
    if (r.role !== 'axiom' || (r.source !== 'bind' && r.source !== 'assert')) continue;
    const el = model.get(r.element.id);
    if (el === undefined) continue;
    const ends = new Set([...(el.source ?? []), ...(el.target ?? [])]);
    const around = model.ancestors(el.id);
    const named = r.vars.filter((v) => released.has(v.featureId) && (ends.has(v.featureId) || v.path.includes('::'))).map((v) => v.featureId);
    const foreign = named.filter((id) => {
      const type = model.get(id)?.ownerId;
      return type != null && isDefinition(model.get(type)?.eClass ?? '') && !around.some((a) => conforms(model, a.id, type));
    });
    if (foreign.length > 0) out.set(el.id, foreign);
  }
  return out;
}

/** Has the model one instance of `id` at most: no special of it, one part of it, and that in what there is one of in its turn? */
function isInstantiatedOnce(model: Model, id: ElementId, on: readonly ElementId[] = []): boolean {
  const el = model.get(id);
  if (el === undefined || on.includes(id)) return false;
  const others = [...model.all()].filter((e) => e.id !== id && e.attrs.isLibrary !== true && e.attrs.implicit !== true && e.attrs.asked !== true && e.attrs.requirementRole === undefined && (isDefinition(e.eClass) || STEP_KINDS.has(e.eClass)) && conforms(model, e.id, id));
  if (isDefinition(el.eClass)) return others.length === 0 || (others.length === 1 && !isDefinition(others[0]!.eClass) && isInstantiatedOnce(model, others[0]!.id, [...on, id]));
  if (!STEP_KINDS.has(el.eClass)) return true;
  return others.length === 0 && isOne(model, el) && model.ancestors(id).every((a) => isInstantiatedOnce(model, a.id, [...on, id]));
}
