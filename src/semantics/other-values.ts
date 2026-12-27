/**
 * Does something in the model give a feature another value than the one it states? Asked before the text of a value is put in the
 * place of a name ({@link ./written-lists}, {@link ./constraint-bodies}): what is put in is read for every part that has the text,
 * and one of them may have another value.
 *
 * One answer for all who ask. What STANDS IN for a feature is what redefines it, what has its name in a special of its owner, and
 * a value given by a path (`:>> ok.most = 5;`). Beside these a feature may be SOME of its values (`part spare :> wheels { … }`), and
 * a binding may end at any of them.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { stepsNamed, NotRead } from './calculation-kinds';
import { isBindingEdge } from './connectors';
import { constraintsAbove, isConstraint } from './constraint-generals';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { refOf } from './expression-tokens';

/** A feature in the place of another. */
export interface StandIn {
  f: ElementRecord;
  /** The feature or type whose own it is: its owner, or the last step before it on a path; `undefined` where a path cannot be followed. */
  of: ElementId | undefined;
}
/** One end of a binding, as seen from the other. */
export interface Bound {
  edge: ElementRecord;
  other: ElementId;
}

interface Index {
  rev: number;
  standIns: ReadonlyMap<ElementId, readonly StandIn[]>;
  some: ReadonlyMap<ElementId, readonly ElementRecord[]>;
  bound: ReadonlyMap<ElementId, readonly Bound[]>;
  /** What specialises an element, a clause that names a constraint among it. */
  specials: ReadonlyMap<ElementId, ReadonlySet<ElementId>>;
  /** {@link placesOf}, once asked. */
  places: Map<ElementId, ReadonlySet<ElementId>>;
}

const indexes = new WeakMap<Model, Index>();

function indexOf(model: Model): Index {
  const hit = indexes.get(model);
  if (hit?.rev === model.rev) return hit;
  const [standIns, some, bound, specials] = [new Map<ElementId, StandIn[]>(), new Map<ElementId, ElementRecord[]>(), new Map<ElementId, Bound[]>(), new Map<ElementId, Set<ElementId>>()];
  const add = <T>(to: Map<ElementId, T[]>, id: ElementId, x: T): void => void (to.get(id)?.push(x) ?? to.set(id, [x]));
  const names = new Map<ElementId, ReadonlyMap<string, readonly ElementRecord[]>>();
  const namedIn = (owner: ElementId, name: string): readonly ElementRecord[] => {
    let of = names.get(owner);
    if (of === undefined) {
      const by = new Map<string, ElementRecord[]>();
      for (const f of model.children(owner)) if (isUsage(f.eClass)) add(by, effectiveNameOf(model, f) ?? '', f);
      names.set(owner, (of = by));
    }
    return of.get(name) ?? [];
  };
  for (const e of model.all()) {
    if (e.attrs.isLibrary === true) continue;
    if (isBindingEdge(e)) {
      const [s, t] = [e.source?.[0], e.target?.[0]];
      if (s === undefined || t === undefined || s === t) continue;
      add(bound, s, { edge: e, other: t });
      add(bound, t, { edge: e, other: s });
      continue;
    }
    if (e.eClass === 'Subsetting' || e.eClass === 'ReferenceSubsetting') {
      const s = model.get(e.source?.[0] ?? '');
      if (s !== undefined && s.attrs.isLibrary !== true && isUsage(s.eClass)) for (const t of e.target ?? []) add(some, t, s);
    }
    if (!isUsage(e.eClass) && !e.eClass.endsWith('Definition')) continue;
    const above = isConstraint(e) ? constraintsAbove(model, e) : generalizationsOf(model, e.id);
    for (const g of above) if (g.attrs.isLibrary !== true) specials.set(g.id, (specials.get(g.id) ?? new Set()).add(e.id));
    if (!isUsage(e.eClass) || e.ownerId === null) continue;
    const path = model.relationshipsFrom(e.id).find((r) => r.eClass === 'Redefinition' && typeof r.attrs.chain === 'string')?.attrs.chain as string | undefined;
    const of = path === undefined ? e.ownerId : holderOf(model, e, path);
    const redefined = redefinedClosure(model, e);
    for (const g of redefined) add(standIns, g.id, { f: e, of });
    const name = effectiveNameOf(model, e);
    if (path !== undefined || name === undefined) continue;
    const owner = model.require(e.ownerId);
    for (const g of isConstraint(owner) ? constraintsAbove(model, owner) : generalizationsOf(model, owner.id)) {
      if (g.attrs.isLibrary !== true) for (const f of namedIn(g.id, name)) if (!redefined.some((r) => r.id === f.id)) add(standIns, f.id, { f: e, of });
    }
  }
  const index: Index = { rev: model.rev, standIns, some, bound, specials, places: new Map() };
  indexes.set(model, index);
  return index;
}

/** The feature the path of the value `leaf` goes through last: `ok` of `:>> ok.most = 5;`. */
function holderOf(model: Model, leaf: ElementRecord, path: string): ElementId | undefined {
  const ref = refOf(path);
  try {
    return ref === undefined ? undefined : stepsNamed(model, { id: `${leaf.id}::path`, eClass: leaf.eClass, ownerId: leaf.ownerId, attrs: {} } as ElementRecord, ref).at(-2)?.id;
  } catch (e) {
    if (e instanceof NotRead) return undefined;
    throw e;
  }
}

/**
 * What may say something of the features of `where`: itself, what specialises it, what has its name in a special of its owner,
 * and all that one of these is besides, `Big` of `part :>> w : Big;`.
 */
function placesOf(model: Model, index: Index, where: ElementId): ReadonlySet<ElementId> {
  const hit = index.places.get(where);
  if (hit !== undefined) return hit;
  const inPlace = new Set([where]);
  // A set is walked with what is added to it on the way.
  for (const id of inPlace) for (const more of [...(index.specials.get(id) ?? []), ...(index.standIns.get(id) ?? []).map((s) => s.f.id)]) inPlace.add(more);
  const places = new Set([...inPlace].flatMap((id) => [id, ...generalizationsOf(model, id).map((g) => g.id)]));
  index.places.set(where, places);
  return places;
}

/** The bindings that end at the feature `id`. */
export const boundTo = (model: Model, id: ElementId): readonly Bound[] => indexOf(model).bound.get(id) ?? [];
/** The features that are some of the values of `id`. */
export const someOf = (model: Model, id: ElementId): readonly ElementRecord[] => indexOf(model).some.get(id) ?? [];

/**
 * What stands in for one of `line`, a feature with all it redefines. `where` is what has the feature where it is read: then only
 * what that, or a special of it, has counts.
 */
export function standInsFor(model: Model, line: readonly ElementRecord[], where?: ElementId): StandIn[] {
  const index = indexOf(model);
  const own = new Set(line.map((f) => f.id));
  const places = where === undefined ? undefined : placesOf(model, index, where);
  const counts = ({ f, of }: StandIn): boolean => !own.has(f.id) && (of === undefined || places === undefined || places.has(of));
  return [...new Map(line.flatMap((f) => index.standIns.get(f.id) ?? []).filter(counts).map((s) => [s.f.id, s])).values()];
}

/** The feature that gives one of `line` another value there, by a value of its own or by a binding; `undefined` where none does. */
export const givenElsewhere = (model: Model, line: readonly ElementRecord[], where?: ElementId): ElementRecord | undefined =>
  standInsFor(model, line, where).find(({ f }) => f.attrs.value !== undefined || boundTo(model, f.id).length > 0)?.f;
