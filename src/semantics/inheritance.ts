/**
 * KerML inheritance semantics over a {@link Model}.
 *
 * Implements two pure queries from the OMG KerML specification's specialization
 * and feature-membership rules (see docs/02-omg-standard-reference.md):
 *
 *  - {@link generalizationsOf} — the transitive closure of a type's general
 *    types, following the whole specialization family
 *    (Subclassification / Subsetting / FeatureTyping / Redefinition /
 *    ReferenceSubsetting / Conjugation / Specialization); cycle-safe and
 *    library-aware.
 *  - {@link effectiveFeatures} — a type's own features plus every feature
 *    inherited from its generals, with redefinition resolution: a redefining
 *    feature masks the inherited feature it redefines — by its Redefinition,
 *    whatever its name, or by its effective name ({@link effectiveNameOf}).
 *
 * Both functions are deterministic (own-first, then inherited in generalization
 * order) and never mutate the model.
 */

import { asSegment, type ElementId, type ElementRecord, type Model, isDefinition, isUsage } from '@core/index';

/**
 * All direct and transitive general types of `typeId`, via the specialization
 * relationship family. Order is a breadth-first walk from the direct generals
 * outward; each type appears once. Cycle-safe; includes standard-library types.
 *
 * The starting type itself is NOT included.
 */
const GENERAL_CACHE = new WeakMap<Model, { rev: number; byType: Map<ElementId, ElementRecord[]> }>();
export function generalizationsOf(model: Model, typeId: ElementId): ElementRecord[] {
  let hit = GENERAL_CACHE.get(model);
  if (hit === undefined || hit.rev !== model.rev) GENERAL_CACHE.set(model, (hit = { rev: model.rev, byType: new Map() }));
  let found = hit.byType.get(typeId);
  if (found === undefined) {
    found = generalsBfs(model, typeId);
    hit.byType.set(typeId, found);
  }
  return found.slice();
}

/**
 * The general a variant has BY RULE, not by a relationship in the model (SysML v2 §8.4.2.3): a variant Usage of a
 * variation DEFINITION is implicitly typed by (defined by) it, and a variant of a variation USAGE implicitly subsets
 * it. The model does not materialise the implied relationship (it would be written back as text the author never
 * wrote); it is a derived fact, read here and by every walk of generals ({@link generalizationsOf}, the
 * implicit-library closure of `featuring`). `[]` for anything that is not a variant owned by a variation.
 */
export function variantGeneral(model: Model, id: ElementId): ElementRecord[] {
  const el = model.get(id);
  if (el === undefined || !isUsage(el.eClass) || el.ownerId === null) return [];
  const owner = model.get(el.ownerId);
  if (owner !== undefined && isEnumeratedValue(el, owner)) return [owner];
  if (el.attrs.isVariant !== true) return [];
  if (owner === undefined || owner.attrs.isVariation !== true || owner.id === id) return [];
  if (owner.eClass.endsWith('Definition') || isUsage(owner.eClass)) return [owner];
  return [];
}

/** The part a variant names that is declared elsewhere (`variant xa;`, SysML v2 §7.6.7): the variant is that part. */
export function namedByVariant(model: Model, e: ElementRecord): ElementRecord[] {
  if (e.attrs.variantRef !== true) return [];
  return model.relationshipsFrom(e.id).filter((r) => r.eClass === 'ReferenceSubsetting').flatMap((r) => (r.target ?? []).flatMap((t) => model.get(t) ?? []));
}

/**
 * Whether `f` is an enumerated value of `owner`: an enumeration definition is always a variation and its enumerated
 * values are its variants, written without `variant` (SysML v2 §7.8.1, §8.3.8 validateEnumerationDefinitionIsVariation).
 */
export function isEnumeratedValue(f: ElementRecord, owner: ElementRecord): boolean {
  return owner.eClass === 'EnumerationDefinition' && f.eClass === 'EnumerationUsage' && f.ownerId === owner.id;
}

/** Whether `f` is a variant of the variation `owner` (a variant is a variation's member, not a feature it passes on). */
function isVariantOfVariation(model: Model, f: ElementRecord, owner: ElementRecord): boolean {
  return isEnumeratedValue(f, owner) || f.attrs.isVariant === true && owner.attrs.isVariation === true && f.ownerId === owner.id;
}

/**
 * Is `f` what the reading of a model adds at a variation to leave a value unread there (`withholdVariations` of
 * `path-values`), asked for one of its variants, or for what is one: a variant has its own value of it, or its type's.
 */
function isOfOtherVariants(model: Model, f: ElementRecord, typeId: ElementId): boolean {
  const variation = f.attrs.ofVariation;
  if (variation === undefined) return false;
  const selects = (id: ElementId): boolean => [model.get(id), ...generalsBfs(model, id)].some((g) => g?.attrs.isVariant === true && g.ownerId === variation);
  return selects(typeId) || model.ancestors(typeId).some((a) => selects(a.id));
}

function generalsBfs(model: Model, typeId: ElementId): ElementRecord[] {
  const out: ElementRecord[] = [];
  const seen = new Set<ElementId>([typeId]);
  const queue: ElementId[] = [typeId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const general of [...model.typesOf(cur), ...variantGeneral(model, cur)]) {
      if (seen.has(general.id)) continue;
      seen.add(general.id);
      out.push(general);
      queue.push(general.id);
    }
  }
  return out;
}

/**
 * The features directly owned by `typeId` — its owned Usages/features in
 * declaration (containment) order. `assign x := 5;` is held under the name x and says what x becomes when the step runs:
 * it declares no x, so it is not among them.
 */
export function ownFeatures(model: Model, typeId: ElementId): ElementRecord[] {
  return model.children(typeId).filter((c) => isUsage(c.eClass) && c.eClass !== 'AssignmentActionUsage');
}

/**
 * The features `f` redefines DIRECTLY — the targets of its Redefinitions.
 */
export function redefinedBy(model: Model, f: ElementRecord): ElementRecord[] {
  let memo = redefinedByMemos.get(model);
  if (memo === undefined || memo.rev !== model.rev) {
    memo = { rev: model.rev, byFeature: new Map() };
    redefinedByMemos.set(model, memo);
  }
  let found = memo.byFeature.get(f.id);
  if (found === undefined) {
    found = [];
    for (const r of model.relationshipsFrom(f.id)) {
      if (r.eClass !== 'Redefinition') continue;
      for (const t of r.target ?? []) {
        const g = model.get(t);
        if (g && g.id !== f.id) found.push(g);
      }
    }
    memo.byFeature.set(f.id, found);
  }
  return found.slice();
}
/** {@link redefinedBy} for the model's revision: a closure walk asks the same feature again at every feature below it. */
const redefinedByMemos = new WeakMap<Model, { rev: number; byFeature: Map<ElementId, ElementRecord[]> }>();

/**
 * Every feature `f` redefines, through any number of redefinitions, nearest
 * first (a breadth-first walk). Cycle-safe; `f` itself is not included.
 */
const REDEFINED_CLOSURE = new WeakMap<Model, { rev: number; byFeature: Map<ElementId, ElementRecord[]> }>();
export function redefinedClosure(model: Model, f: ElementRecord): readonly ElementRecord[] {
  let memo = REDEFINED_CLOSURE.get(model);
  if (memo === undefined || memo.rev !== model.rev) REDEFINED_CLOSURE.set(model, (memo = { rev: model.rev, byFeature: new Map() }));
  const hit = memo.byFeature.get(f.id);
  if (hit !== undefined) return hit;
  const out: ElementRecord[] = [];
  const seen = new Set<ElementId>([f.id]);
  const queue = redefinedBy(model, f);
  while (queue.length > 0) {
    const g = queue.shift()!;
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    out.push(g);
    queue.push(...redefinedBy(model, g));
  }
  memo.byFeature.set(f.id, out);
  return out.slice();
}

const WRITTEN_OVER = new WeakMap<Model, { rev: number; of: Map<ElementId, ElementRecord[]> }>();
/** The features of the file that redefine `id`, without the copies connections make of it: a port may have one on each of its parts. */
function writtenOver(model: Model, id: ElementId): readonly ElementRecord[] {
  let known = WRITTEN_OVER.get(model);
  if (known?.rev !== model.rev) WRITTEN_OVER.set(model, (known = { rev: model.rev, of: new Map() }));
  let hit = known!.of.get(id);
  if (hit === undefined) {
    hit = model.relationshipsTo(id).filter((r) => r.eClass === 'Redefinition').flatMap((r) => r.source ?? []).map((s) => model.get(s)).filter((by) => by !== undefined && by.attrs.implicit !== true && by.ownerId !== null) as ElementRecord[];
    known!.of.set(id, hit);
  }
  return hit;
}

/**
 * Does `typeId`, or a general of it, have another feature in the place of `f`, a feature of the model that `typeId` would inherit? It
 * does not inherit `f` then (KerML 7.3.4.5), so the name `f` declares is not `f`'s there: the feature in its place has its own.
 * `asker` is a feature that asks for itself and is not counted.
 */
export function isReplacedIn(model: Model, typeId: ElementId, f: ElementRecord, asker?: ElementId): boolean {
  if (f.attrs.isLibrary === true) return false;
  const seen = new Set<ElementId>([f.id]);
  const queue = [f.id];
  let line: ReadonlySet<ElementId> | undefined;
  for (let i = 0; i < queue.length; i++) {
    for (const by of writtenOver(model, queue[i]!)) {
      if (seen.has(by.id) || by.id === asker) continue;
      line ??= generalIdsOf(model, typeId);
      if (by.ownerId === typeId || line.has(by.ownerId!)) return true;
      seen.add(by.id);
      queue.push(by.id);
    }
  }
  return false;
}

/**
 * What the subject `f` of a requirement is one of: its type, or that of the subject it redefines, `subject :>> s;`. The subject of a
 * requirement redefines that of what the requirement is of, whatever its name and without a word on it (SysML, SubjectMembership):
 * `requirement r : R { subject = w; }` is about what R is about.
 */
export function subjectTypeOf(model: Model, f: ElementRecord): ElementRecord | undefined {
  const typeIn = (of: readonly ElementRecord[]): ElementRecord | undefined => of.flatMap((g) => model.typesOf(g.id)).find((t) => t.attrs.requirementRole !== 'subject');
  const own = typeIn([f, ...redefinedClosure(model, f)]);
  if (own !== undefined || f.ownerId === null || f.attrs.requirementRole !== 'subject') return own;
  return typeIn(generalizationsOf(model, f.ownerId).flatMap((g) => (g.attrs.isLibrary === true ? [] : model.children(g.id).filter((c) => c.attrs.requirementRole === 'subject'))));
}

/**
 * The one of `features` whose owner specialises the owner of every other — the
 * feature a type that inherits them all has for their name, as its effective
 * feature set has it: `part def Q23 :> Q2, Q3 { attribute :>> M = 5.0; }` over
 * Q2's and Q3's own `:>> M` (it redefines Q's `M` and neither of theirs, the
 * name finding no more specific). `features` of one gives that one; `undefined`
 * where no owner is below all the others, or two of the features share one.
 *
 * Only an owner with as many general types as any other can be below all the others (each of theirs is among its
 * generals, so theirs are among them too), so only those are checked, against the one set of generals each has, and
 * the first in `features` order that holds is the answer — a lattice of N features costs N, not N squared.
 */
export function mostSpecificOwned(model: Model, features: readonly ElementRecord[]): ElementRecord | undefined {
  if (features.length <= 1) return features[0];
  let most = -1;
  let candidates: ElementRecord[] = [];
  for (const f of features) {
    if (f.ownerId === null) continue;
    const count = generalIdsOf(model, f.ownerId).size;
    if (count > most) {
      most = count;
      candidates = [f];
    } else if (count === most) candidates.push(f);
  }
  for (const f of candidates) {
    const generals = generalIdsOf(model, f.ownerId!);
    if (features.every((o) => o === f || (o.ownerId !== null && o.ownerId !== f.ownerId && generals.has(o.ownerId)))) {
      return f;
    }
  }
  return undefined;
}

/**
 * The ids {@link generalizationsOf} gives for `typeId`, kept for the model's revision: a lattice of definitions each
 * specialising the ones above asks for the same closure at every `:>>` of every usage typed below it, and a walk per
 * ask made a parse of such a lattice (160 levels) cost 12 s.
 */
function generalIdsOf(model: Model, typeId: ElementId): ReadonlySet<ElementId> {
  let cache = generalIdCaches.get(model);
  if (cache === undefined || cache.rev !== model.rev) {
    cache = { rev: model.rev, byType: new Map() };
    generalIdCaches.set(model, cache);
  }
  let ids = cache.byType.get(typeId);
  if (ids === undefined) {
    // The walk of generalizationsOf, kept as ids: the type itself is never among them, a cycle back to it included.
    const seen = new Set<ElementId>([typeId]);
    const queue: ElementId[] = [typeId];
    for (let i = 0; i < queue.length; i++) {
      for (const general of model.typesOf(queue[i]!)) {
        if (seen.has(general.id)) continue;
        seen.add(general.id);
        queue.push(general.id);
      }
    }
    seen.delete(typeId);
    ids = seen;
    cache.byType.set(typeId, ids);
  }
  return ids;
}
const generalIdCaches = new WeakMap<Model, { rev: number; byType: Map<ElementId, ReadonlySet<ElementId>> }>();

/**
 * Does the feature `h` answer to `name`: its effective name, or — a feature that redefines two at once (`attribute X :>>
 * M, N;`, written in either order) — the name of any it redefines? The effective name of an unnamed line is its FIRST
 * target's, so the order of the targets decided which name masked it.
 */
function answersTo(model: Model, h: ElementRecord, name: string): boolean {
  if (effectiveNameOf(model, h) === name) return true;
  const targets = redefinedBy(model, h);
  return targets.length >= 2 && targets.some((t) => effectiveNameOf(model, t) === name);
}

/**
 * The features `f` masks BY NAME in its owner's effective feature set
 * ({@link effectiveFeatures}) — every feature of a general type of `f`'s owner
 * with `f`'s effective name that `f` does not redefine — with what each of
 * them redefines in turn. `attribute load = 50.0` written in `part p : P`
 * without `:>>` hides P's `load` just as a redefinition would; `[]` for a
 * feature that masks nothing.
 */
export function maskedByName(model: Model, f: ElementRecord): ElementRecord[] {
  const name = effectiveNameOf(model, f);
  if (name === undefined || f.ownerId == null) return [];
  const out: ElementRecord[] = [];
  const seen = new Set<ElementId>([f.id, ...redefinedClosure(model, f).map((g) => g.id)]);
  for (const general of generalizationsOf(model, f.ownerId)) {
    for (const h of ownFeatures(model, general.id)) {
      if (seen.has(h.id) || !answersTo(model, h, name)) continue;
      for (const g of [h, ...redefinedClosure(model, h)]) {
        if (seen.has(g.id)) continue;
        seen.add(g.id);
        out.push(g);
      }
    }
  }
  return out;
}

/**
 * The names `typeId` re-reads as a feature other than the one a general wrote under them: an own feature (`own`) of
 * `typeId` or of one of its non-library generals — a usage's types among them — declared under an inherited name
 * without `:>>` ({@link maskedByName}), with the features it hides (`hidden`, each with what it redefines) and the
 * general that declares it anew (`general`). KerML does not allow the shape (§7.3.2.1: an owned member's name must
 * differ from every inherited member's), so a general's body re-spelled there by name is not the model's reading.
 * A library general's feature and a parameter on either side (a directed feature, a requirement's subject, actor or
 * stakeholder) are left out: a step's parameters redefine the general's (KerML checkFeatureParameterRedefinition), so
 * `in cap = …` and `subject s = p` hide nothing. The nearest declaration of a
 * name wins. Memoised per model revision.
 */
export function hiddenByName(
  model: Model,
  typeId: ElementId,
): ReadonlyMap<string, { own: ElementId; hidden: readonly ElementId[]; general: ElementId }> {
  let cache = hiddenCaches.get(model);
  if (cache === undefined || cache.rev !== model.rev) {
    cache = { rev: model.rev, byType: new Map() };
    hiddenCaches.set(model, cache);
  }
  let found = cache.byType.get(typeId);
  if (found === undefined) {
    const out = new Map<string, { own: ElementId; hidden: readonly ElementId[]; general: ElementId }>();
    const types = [typeId, ...generalizationsOf(model, typeId).filter((g) => g.attrs.isLibrary !== true).map((g) => g.id)];
    for (const t of types) {
      for (const cf of ownFeatures(model, t)) {
        if (isParameter(cf)) continue;
        const name = effectiveNameOf(model, cf);
        if (name === undefined || out.has(name)) continue;
        const hidden = maskedByName(model, cf).filter(
          (g) => !isParameter(g) && g.ownerId != null && model.get(g.ownerId)?.attrs.isLibrary !== true,
        );
        if (hidden.length > 0) out.set(name, { own: cf.id, hidden: hidden.map((g) => g.id), general: t });
      }
    }
    found = out;
    cache.byType.set(typeId, found);
  }
  return found;
}
/** A directed feature, or a requirement's subject, actor or stakeholder (a ParameterMembership): it redefines the general's. */
export function isParameter(f: ElementRecord): boolean {
  return f.attrs.direction !== undefined || f.attrs.requirementRole !== undefined;
}
const hiddenCaches = new WeakMap<
  Model,
  { rev: number; any?: boolean; byType: Map<ElementId, ReadonlyMap<string, { own: ElementId; hidden: readonly ElementId[]; general: ElementId }>> }
>();

/**
 * Does any element of the model own a feature {@link hiddenByName} lists — one declared under an inherited name without
 * `:>>`? Most models own none, and a reader then asks no more. Memoised per model revision.
 */
export function anyHiddenByName(model: Model): boolean {
  let cache = hiddenCaches.get(model);
  if (cache === undefined || cache.rev !== model.rev) {
    cache = { rev: model.rev, byType: new Map() };
    hiddenCaches.set(model, cache);
  }
  if (cache.any === undefined) {
    const owners = new Set<ElementId>();
    for (const f of model.all()) if (f.ownerId != null && isUsage(f.eClass) && f.attrs.isLibrary !== true) owners.add(f.ownerId);
    cache.any = [...owners].some((id) => model.get(id)?.attrs.isLibrary !== true && hiddenByName(model, id).size > 0);
  }
  return cache.any;
}

/**
 * The name a feature is known by — KerML's `effectiveName`: its declared
 * name, else, for a redefinition written without one (`attribute :>> load =
 * 50.0`, `attribute redefines load = 50.0`), the effective name of the first
 * feature it redefines. `undefined` for an unnamed feature that redefines
 * nothing named. Cycle-safe.
 *
 * Every scope used to read `declaredName` alone, so an unnamed redefinition
 * claimed no name: the usage's `load` read the DEFINITION's (`p.load` was 1,
 * not 50), and the verification lane filed no axiom for the 50 at all.
 */
const EFFECTIVE_NAME = new WeakMap<Model, { rev: number; byId: Map<ElementId, string | null> }>();
export function effectiveNameOf(model: Model, f: ElementRecord): string | undefined {
  if (f.declaredName !== undefined) return f.declaredName;
  let cache = EFFECTIVE_NAME.get(model);
  if (cache === undefined || cache.rev !== model.rev) EFFECTIVE_NAME.set(model, (cache = { rev: model.rev, byId: new Map() }));
  const hit = cache.byId.get(f.id);
  if (hit !== undefined) return hit ?? undefined;
  let found: string | undefined;
  for (const g of redefinedClosure(model, f)) {
    if (g.declaredName !== undefined) { found = g.declaredName; break; }
  }
  cache.byId.set(f.id, found ?? null);
  return found;
}

/**
 * The qualified name of `id` with every segment spelled by its effective name
 * ({@link effectiveNameOf}): `R::q::p::load` for `part q : Q { part :>> p {
 * attribute :>> load = 50.0; } }`, where {@link Model.qualifiedName} reads
 * `R::q::«PartUsage»::«AttributeUsage»` — a spelling two unnamed redefinitions
 * of one owner share, so they would read as ONE symbol to the verification
 * lane (`p.a + p.b` as 2·a). Equal to the qualified name for every element
 * whose owners are all named, or unnamed without redefining anything. A
 * `satisfy` that says something in its body is told from the others beside it
 * ({@link satisfyNameOf}).
 */
const EFFECTIVE_QNAME = new WeakMap<Model, { rev: number; byId: Map<ElementId, string> }>();
export function effectiveQualifiedName(model: Model, id: ElementId): string {
  let cache = EFFECTIVE_QNAME.get(model);
  if (cache === undefined || cache.rev !== model.rev) EFFECTIVE_QNAME.set(model, (cache = { rev: model.rev, byId: new Map() }));
  const hit = cache.byId.get(id);
  if (hit !== undefined) return hit;
  const parts: string[] = [];
  const visited = new Set<ElementId>();
  let cur = model.get(id);
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    parts.unshift(asSegment(effectiveNameOf(model, cur) ?? cur.declaredShortName ?? satisfyNameOf(model, cur) ?? `«${cur.eClass}»`));
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  const name = parts.join('::');
  cache.byId.set(id, name);
  return name;
}

/**
 * The `satisfy` whose body the satisfaction `id` has: its own, or, for one that is put there to ask the same at another place, that of the
 * `satisfy` it asks for (`attrs.bodyOf`). What a `satisfy` says between its braces belongs to what is asked, wherever that is.
 */
export function bodyOf(model: Model, id: ElementId): ElementId {
  const of = model.get(id)?.attrs.bodyOf;
  return typeof of === 'string' ? of : id;
}

/** The features the body of the satisfaction `id` has ({@link bodyOf}). */
export const featuresSaid = (model: Model, id: ElementId): ElementRecord[] => ownFeatures(model, bodyOf(model, id));

/**
 * What a `satisfy` with features in its body is called, `«satisfy r by p»`, and `«satisfy r by p»#2` for the second that reads the same:
 * the `lim` of each is a value of its own.
 */
export function satisfyNameOf(model: Model, el: ElementRecord): string | undefined {
  if (el.eClass !== 'Satisfy' || el.ownerId === null || featuresSaid(model, el.id).length === 0) return undefined;
  const named = (id: ElementId | undefined): string => (id === undefined || !model.has(id) ? '…' : (effectiveNameOf(model, model.require(id)) ?? '…'));
  const spelled = (s: ElementRecord): string => {
    const chain = s.attrs.sourceChain ?? s.attrs.sourceRef;
    const by = typeof chain === 'string' ? chain.trim() : s.source?.[0] === undefined ? '' : named(s.source[0]);
    // One that is asked at the places it names ({@link ./asked-of}) keeps what it is about.
    const of = s.target?.[0] ?? (typeof s.attrs.isAbout === 'string' ? s.attrs.isAbout : undefined);
    return `«satisfy ${named(of)}${by === '' ? '' : ` by ${by.replaceAll('::', '.')}`}»`;
  };
  const own = spelled(el);
  const alike = model.children(el.ownerId).filter((s) => s.eClass === 'Satisfy' && featuresSaid(model, s.id).length > 0 && spelled(s) === own);
  const at = alike.indexOf(el);
  return at > 0 ? `${own}#${at + 1}` : own;
}

/**
 * The effective feature set of `typeId`: own features first (in declaration
 * order), then features inherited from every general type, with redefinition
 * resolution.
 *
 * Redefinition rule (KerML: a redefined feature is not an inherited member):
 * an inherited feature is dropped when a more-specific feature already
 * contributed REDEFINES it — by an explicit Redefinition, transitively, whatever
 * its name (`attribute :>> load = 50.0` declares none, `attribute heavy
 * redefines load` another one) — or when one with the same effective name
 * ({@link effectiveNameOf}) already appears. Matching by declared name alone
 * left `P::load` in the effective set of `part p : P { attribute :>> load =
 * 50.0; }` under the name `load`, so every scope read the definition's value.
 *
 * A copy that would hide one of its name ({@link hidingCopies}) is no feature of the type, whichever general is listed first:
 * Z's `connect x.n to s` gives Z's x an n of its own, and that hid the n of A2 from `part :>> x : A2` in a Z.
 */
const EFFECTIVE = new WeakMap<Model, { rev: number; byType: Map<ElementId, ElementRecord[]> }>();
export function effectiveFeatures(model: Model, typeId: ElementId, said: readonly ElementRecord[] = []): readonly ElementRecord[] {
  // The inherited set of a type is asked for many times with no extra features; a model revision is its boundary.
  if (said.length === 0) {
    let cache = EFFECTIVE.get(model);
    if (cache === undefined || cache.rev !== model.rev) EFFECTIVE.set(model, (cache = { rev: model.rev, byType: new Map() }));
    const hit = cache.byType.get(typeId);
    if (hit !== undefined) return hit;
    const built = effectiveFeaturesUncached(model, typeId, said);
    cache.byType.set(typeId, built);
    return built.slice();
  }
  return effectiveFeaturesUncached(model, typeId, said);
}

function effectiveFeaturesUncached(model: Model, typeId: ElementId, said: readonly ElementRecord[]): ElementRecord[] {
  const result: ElementRecord[] = [];
  const claimedNames = new Set<string>();
  const seenIds = new Set<ElementId>();
  let candidates = [...said, ...ownFeatures(model, typeId)];
  for (const general of generalizationsOf(model, typeId)) {
    // A variation's variants are its variants, not features its specializations inherit (VariantMembership is no
    // FeatureMembership, §8.4.2.3): a variant reads the variation's features, not its sibling variants.
    candidates.push(...ownFeatures(model, general.id).filter((f) => !isVariantOfVariation(model, f, general) && !isOfOtherVariants(model, f, typeId)));
  }
  const hiding = hidingCopies(model, candidates);
  if (hiding.size > 0) candidates = candidates.filter((f) => !hiding.has(f.id));
  // Every feature ANY candidate redefines, before any is contributed: a
  // feature a more specific one redefines is not inherited, whichever general
  // the walk meets first — `part def C :> P, A` met P's `load` before A's `:>>
  // load = 5.0` and read P's.
  const redefinedIds = new Set<ElementId>();
  for (const f of candidates) for (const g of redefinedClosure(model, f)) redefinedIds.add(g.id);

  for (const feat of candidates) {
    if (seenIds.has(feat.id) || redefinedIds.has(feat.id)) continue;
    const name = effectiveNameOf(model, feat);
    // A named feature already claimed by a more-specific type is masked.
    if (name !== undefined && claimedNames.has(name)) continue;
    seenIds.add(feat.id);
    if (name !== undefined) claimedNames.add(name);
    result.push(feat);
  }
  return result;
}

/** Is `f` a copy the loader made for a path to end at (`connect x.n to s;` gives x an n of its own), with nothing below it but copies? */
export function isEmptyCopy(model: Model, f: ElementRecord): boolean {
  return f.attrs.implicit === true && f.attrs.value === undefined && model.children(f.id).every((c) => !isUsage(c.eClass) || isEmptyCopy(model, c));
}

/** Does `f`, or a feature of it, have a reason why its value is not read (the reading of ./connected-ends puts it there)? */
const holdsBack = (model: Model, f: ElementRecord): boolean => f.attrs.heldBack !== undefined || model.children(f.id).some((c) => isUsage(c.eClass) && holdsBack(model, c));

const NO_COPY: ReadonlySet<ElementId> = new Set();

/**
 * The copies among `candidates`, the features of a type and of its generals, that say nothing and would hide one that does: a
 * feature of the copy's name that the copy does not redefine, and no other candidate but a copy does. What a binding gives at
 * a copy (`bind x.n.dia = w;`) is not lost with it: a binding is read by the path of its end.
 */
function hidingCopies(model: Model, candidates: readonly ElementRecord[]): ReadonlySet<ElementId> {
  const copies = candidates.filter((f) => f.attrs.implicit === true && isEmptyCopy(model, f) && !holdsBack(model, f));
  if (copies.length === 0) return NO_COPY;
  const others = candidates.filter((f) => !copies.includes(f));
  const gone = new Set(others.flatMap((f) => redefinedClosure(model, f).map((g) => g.id)));
  const out = new Set<ElementId>();
  for (const copy of copies) {
    const name = effectiveNameOf(model, copy);
    const over = redefinedClosure(model, copy);
    if (name !== undefined && others.some((f) => !gone.has(f.id) && !over.includes(f) && effectiveNameOf(model, f) === name)) out.add(copy.id);
  }
  return out;
}

/**
 * Is `f` a feature of a general of the type `t` that `t` does not have, having redefined it away: the c of S0 for an S with `part c2
 * :>> c;`, or with a private one of its own? A redefined feature is not inherited (KerML 7.3.4.5), so `S::c` names nothing, though
 * the name search finds S0's.
 */
export function isRedefinedAway(model: Model, t: ElementRecord, f: ElementRecord): boolean {
  if (!isDefinition(t.eClass) || f.ownerId === null || f.ownerId === t.id || !isUsage(f.eClass)) return false;
  const generals = generalizationsOf(model, t.id);
  return generals.some((g) => g.id === f.ownerId) && [t, ...generals].some((g) => model.children(g.id).some((c) => c.id !== f.id && redefinedClosure(model, c).some((x) => x.id === f.id)));
}

/** The type around `ownerId` that has redefined `f` away ({@link isRedefinedAway}), so that `f` is not found by its bare name there. */
export function goneAround(model: Model, ownerId: ElementId | null, f: ElementRecord): ElementRecord | undefined {
  for (let at = ownerId === null ? undefined : model.get(ownerId); at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) if (isRedefinedAway(model, at, f)) return at;
  return undefined;
}

/**
 * The features of `typeId` hidden by NAME alone among what it inherits — two
 * features of two of its general types under one name, neither redefining the
 * other (`part def C :> A, B` over A's and B's `:>> load`): name → the
 * feature {@link effectiveFeatures} keeps first, then the others. A name one
 * of `typeId`'s own features claims is not among them — but for one
 * `transparent` says states nothing of its own, which leaves the pair as it
 * finds it.
 */
export function inheritedNameClashes(
  model: Model,
  typeId: ElementId,
  transparent?: (f: ElementRecord) => boolean,
): Map<string, ElementRecord[]> {
  let candidates: ElementRecord[] = [];
  let contributing = 0;
  for (const general of generalizationsOf(model, typeId)) {
    if (general.attrs.isLibrary === true) continue;
    const features = ownFeatures(model, general.id).filter((f) => !isOfOtherVariants(model, f, typeId));
    if (features.length > 0) contributing++;
    candidates.push(...features);
  }
  // One general type contributes no two features of one name.
  if (contributing < 2) return new Map();
  const mine = ownFeatures(model, typeId);
  const hiding = hidingCopies(model, [...mine, ...candidates]);
  if (hiding.size > 0) candidates = candidates.filter((f) => !hiding.has(f.id));
  const own = new Set<string>();
  for (const f of mine) {
    const n = effectiveNameOf(model, f);
    if (n !== undefined && !hiding.has(f.id) && transparent?.(f) !== true) own.add(n);
  }
  const redefinedIds = new Set<ElementId>();
  for (const f of candidates) for (const g of redefinedClosure(model, f)) redefinedIds.add(g.id);
  const byName = new Map<string, ElementRecord[]>();
  for (const f of candidates) {
    if (redefinedIds.has(f.id)) continue;
    const n = effectiveNameOf(model, f);
    if (n === undefined || own.has(n)) continue;
    const list = byName.get(n);
    if (!list) byName.set(n, [f]);
    else if (!list.includes(f)) list.push(f);
  }
  for (const [n, list] of byName) if (list.length < 2) byName.delete(n);
  return byName;
}
