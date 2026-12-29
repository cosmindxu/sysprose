/**
 * KerML **name resolution** over a {@link Model}.
 *
 * Implements the OMG KerML scoping rules for resolving a (possibly qualified)
 * name to the element it denotes, following — in priority order — the three
 * sources of members a Namespace exposes:
 *
 *  1. **Owned members** — elements directly contained by the scope (in this
 *     denormalised metamodel, its non-relationship children), plus *alias*
 *     memberships (a `Membership` relationship carrying `attrs.memberName`,
 *     re-exposing another element under a new name — the KerML `as` alias).
 *     An unnamed redefinition is one of them, by its effective name ({@link resolveRestated}).
 *  2. **Inherited members** — the (public) owned members of every general type
 *     in {@link generalizationsWithImplicit}, so a Usage sees the features it
 *     inherits from its types and from the implicit standard-library base.
 *  3. **Imported members** — members brought in by the scope's `Import`
 *     relationships: a {@link NamespaceImport} (`::*`, or recursive `::**` when
 *     `attrs.isRecursive`) exposes the imported namespace's *public* members
 *     (recursively re-exporting that namespace's own public imports), and a
 *     {@link MembershipImport} exposes a single named element.
 *
 * Visibility is honoured: a scope sees its own members regardless of
 * visibility, but only *public* members are visible through inheritance or
 * across an import boundary. A MEMBER defaults to public; an IMPORT is the
 * opposite — its visibility defaults to PRIVATE (KerML §8.3.2.4.2
 * `Import::visibility`, "The default is private"; SysML v2 §7.5.3), so a bare
 * `import P::*;` brings `P`'s members into the importing namespace but does not
 * re-export them, and only an explicit `public import` does.
 *
 * Two entry points are exposed:
 *  - {@link resolveName} — resolve a simple (or, for convenience, qualified)
 *    name in a given scope (or the global root scope when `scopeId` is `null`).
 *  - {@link resolveQualifiedNameFull} — resolve a `A::B::C` qualified name by
 *    walking segment-by-segment through the scoping rules above.
 *
 * BUNDLED-LIBRARY NOTE: as of F2 the converted standard library
 * (`src/library/std/stdlib.json`) DOES carry the KerML `Import`/`Membership`
 * relationship elements (`NamespaceImport`/`MembershipImport`/alias `Membership`)
 * from the upstream `.kerml` sources. A qualified name such as `ISQ::MassValue` —
 * where `ISQ` publicly imports `ISQBase`, which owns `MassValue` — therefore
 * resolves by the genuine KerML import walk (the same walk used for user models).
 * {@link resolveQualifiedNameFull} additionally retains a library-wide lookup
 * ({@link findLibraryType}) purely as a safety net for any import target that
 * fails to dereference.
 *
 * Both entry points are memoised per {@link Model} and cycle-safe; the walks are
 * bounded (owned children are indexed, generalization closures are memoised and
 * short, and import traversal guards against re-visiting a namespace), so they
 * never explode over the ~38k-element standard library.
 *
 * Spec references: docs/02-omg-standard-reference.md (KerML Namespaces,
 * Memberships, Imports & name resolution).
 */

import { globalName, isStatementLabel, qualifiedSegments } from '@core/index';
import { type ElementId, type ElementRecord, type Model, isRelationship, isUsage } from '@core/index';
import { findLibraryType } from '@core/index';
import { keywordFeatures } from './bind';
import { generalizationsWithImplicit } from './featuring';
import { isReplacedIn, redefinedClosure } from './inheritance';

/* ─────────────────────────── memoisation caches ─────────────────────────── */

type NameCache = Map<string, ElementRecord | undefined>;
/** Cache holds the model revision it was computed at, so a mutation invalidates it. */
interface RevCache {
  rev: number;
  map: NameCache;
}
const nameCache = new WeakMap<Model, RevCache>();
/**
 * The same memo for the walks that IGNORE import visibility — the mapper asks
 * one of these for every reference it could not bind, to tell a name that is
 * genuinely absent from one that is only not re-exported (SH1). A separate
 * cache because the two answers differ for one (scope, name) key.
 */
const permissiveNameCache = new WeakMap<Model, RevCache>();
const qnameCache = new WeakMap<Model, RevCache>();

const cacheFor = (store: WeakMap<Model, RevCache>, model: Model): NameCache => {
  let c = store.get(model);
  if (!c || c.rev !== model.rev) {
    // Stale (or absent): a rename/reparent/retype since last use would make the
    // memoised name→element results wrong. Rebuild at the current revision.
    c = { rev: model.rev, map: new Map() };
    store.set(model, c);
  }
  return c.map;
};

/* ───────────────────────────── visibility helpers ───────────────────────── */

/** Is this element an import (or the view `expose` twin of one)? */
function isImportLike(el: ElementRecord): boolean {
  return el.eClass === 'NamespaceImport' || el.eClass === 'MembershipImport' || el.eClass === 'Expose';
}

/**
 * May a namespace that IMPORTS (or inherits from) `el`'s owner see `el`?
 *
 * A member is public unless it explicitly declares `attrs.visibility ===
 * 'private'` — the notation's default for a member is public. An IMPORT is the
 * opposite: its visibility defaults to PRIVATE. KerML §8.3.2.4.2
 * `Import::visibility` says "The default is private", and SysML v2 §7.5.3
 * repeats that "if the import is private (which is the default in the abstract
 * syntax), then the imported memberships become private relative to the
 * importing namespace". So only an explicit `public import` re-exports, and a
 * bare `import P::*;` must not. `protected` is "the same as private" for
 * import purposes (§8.3.2.4.7 / §7.5.3); its extra visibility is to the
 * specializations of a defining namespace, a walk this resolver does not make.
 *
 * Reading absence as public made every default import a re-export: a name a
 * package imported privately resolved in a third package that imported the
 * first (SH1, 2026-12-07).
 *
 * Exported because this is also the boundary a QUALIFIED name crosses when it
 * descends into a namespace the reference is not written inside
 * ({@link resolveExportedMember}): `A::x` written in `B` may read `A`'s public
 * members only, so it must not answer with `A`'s private ones either.
 */
export function isPublic(el: ElementRecord): boolean {
  if (isImportLike(el)) return el.attrs.visibility === 'public';
  return el.attrs.visibility !== 'private';
}

/** Does an element expose `name` as its (own) declared or short name? */
function matchesOwnName(el: ElementRecord, name: string): boolean {
  if (isStatementLabel(el)) return el.declaredShortName === name; // `accept Go;` declares no `Go`
  return el.declaredName === name || el.declaredShortName === name;
}

/**
 * The alias name a `Membership`/`MembershipImport` relationship exposes, if any
 * (the KerML `member as alias` form). Stored on `attrs.memberName`.
 */
function aliasNameOf(rel: ElementRecord): string | undefined {
  const n = rel.attrs.memberName;
  return typeof n === 'string' && n !== '' ? n : undefined;
}

/* ───────────────────────────── member enumeration ───────────────────────── */

/**
 * The members of a LARGE scope by name, for one model revision: its non-relationship children by own name and short
 * name, and its alias memberships by the name they expose, each in child order — what {@link resolveOwned}'s two
 * passes find, without a walk of every child for every name. A usage of fifteen hundred redefinitions asks one name
 * of the same type each, and the walk made that fifteen hundred squared. A scope of a few children is walked, as
 * the index would cost more than it saves; `undefined` says so.
 */
interface ScopeIndex {
  own: Map<string, ElementRecord[]>;
  alias: Map<string, ElementRecord[]>;
}
const INDEXED_FROM = 24;
const scopeIndexes = new WeakMap<Model, { rev: number; byScope: Map<ElementId | null, ScopeIndex | null> }>();
function scopeIndex(model: Model, scopeId: ElementId | null): ScopeIndex | undefined {
  let cache = scopeIndexes.get(model);
  if (cache === undefined || cache.rev !== model.rev) {
    cache = { rev: model.rev, byScope: new Map() };
    scopeIndexes.set(model, cache);
  }
  const known = cache.byScope.get(scopeId);
  if (known !== undefined) return known ?? undefined;
  const children = scopeId === null ? model.roots() : model.children(scopeId);
  if (children.length < INDEXED_FROM) {
    cache.byScope.set(scopeId, null);
    return undefined;
  }
  const index: ScopeIndex = { own: new Map(), alias: new Map() };
  const add = (map: Map<string, ElementRecord[]>, key: string | undefined, child: ElementRecord): void => {
    if (key === undefined) return;
    const same = map.get(key);
    if (same === undefined) map.set(key, [child]);
    else if (same[same.length - 1] !== child) same.push(child);
  };
  for (const child of children) {
    if (!isRelationship(child.eClass)) {
      if (!isStatementLabel(child)) add(index.own, child.declaredName, child);
      add(index.own, child.declaredShortName, child);
    } else if (child.eClass === 'Membership') {
      const alias = aliasNameOf(child);
      if (alias !== undefined) add(index.alias, alias, child);
      else {
        add(index.alias, child.declaredName, child);
        add(index.alias, child.declaredShortName, child);
      }
    }
  }
  cache.byScope.set(scopeId, index);
  return index;
}

/**
 * Resolve `name` among the OWNED members of `scopeId` (its non-relationship
 * children, plus alias `Membership` children). When `publicOnly` is set, private
 * members are skipped (used when looking across an inheritance/import boundary).
 * A `null` scope searches the model's root elements (the global namespace).
 */
function resolveOwned(
  model: Model,
  scopeId: ElementId | null,
  name: string,
  publicOnly: boolean,
): ElementRecord | undefined {
  const index = scopeIndex(model, scopeId);
  if (index !== undefined) {
    for (const child of index.own.get(name) ?? []) {
      if (!publicOnly || isPublic(child)) return child;
    }
    for (const child of index.alias.get(name) ?? []) {
      if (publicOnly && !isPublic(child)) continue;
      const targetId = (child.target ?? [])[0];
      const target = targetId ? model.get(targetId) : undefined;
      if (target) return target;
    }
    return resolveVariantReference(model, scopeId === null ? model.roots() : model.children(scopeId), name, publicOnly);
  }
  const children = scopeId === null ? model.roots() : model.children(scopeId);
  // First pass: direct (owned) members by their own name.
  for (const child of children) {
    if (isRelationship(child.eClass)) continue;
    if (publicOnly && !isPublic(child)) continue;
    if (matchesOwnName(child, name)) return child;
  }
  // Second pass: alias memberships (a Membership relationship re-exposing an
  // element under `attrs.memberName` — or, for an alias the TEXTUAL mapper
  // built, under its own `declaredName`/`declaredShortName`).
  //
  // Two producers write aliases and they name them differently. The library
  // converter writes `attrs.memberName` (all 268 Memberships in stdlib.json
  // carry it, none carries a declaredName), while `alias A for T;` in source
  // becomes a Membership whose declaredName is `A`. Keying only on
  // `memberName` made every textual alias invisible to name resolution, so
  // `part p : A` bound to the Membership RELATIONSHIP itself through the
  // containment fallback and validation then reported a feature typed by a
  // non-type. The declared name is consulted only when there is no
  // `memberName`, so library aliases keep their single exposed name.
  for (const child of children) {
    if (child.eClass !== 'Membership') continue;
    if (publicOnly && !isPublic(child)) continue;
    const alias = aliasNameOf(child);
    if (alias !== undefined ? alias !== name : !matchesOwnName(child, name)) continue;
    const targetId = (child.target ?? [])[0];
    const target = targetId ? model.get(targetId) : undefined;
    if (target) return target;
  }
  return resolveVariantReference(model, children, name, publicOnly);
}

/**
 * Third pass: an unnamed `variant` usage answers to the name of the feature it
 * references. SysML v2 `Usage::namingFeature()`: "If this Usage is a variant,
 * then its naming Feature is the referencedFeature of its
 * ownedReferenceSubsetting" — so in `variation part engine { variant
 * smallEngine; }`, `engine::smallEngine` names the variant (the usage the
 * variation owns), not the package's `smallEngine` it references. Only a
 * variant with neither a name nor a short name of its own is read so; every
 * other unnamed usage keeps KerML's rule (its first redefinition), which this
 * pass does not touch.
 */
const NAMED_BY_REFERENCE = new Set(['PerformActionUsage', 'ExhibitStateUsage', 'IncludeUseCaseUsage']);

function resolveVariantReference(
  model: Model,
  children: readonly ElementRecord[],
  name: string,
  publicOnly: boolean,
): ElementRecord | undefined {
  for (const child of children) {
    // `perform a;` and `exhibit s;` are named after what they perform or exhibit too (their naming feature, §8.3.17.14): read so
    // where the member is looked for from outside, by inheritance; beside it, the name still finds the action itself.
    if (child.attrs.isVariant !== true && !(publicOnly && NAMED_BY_REFERENCE.has(child.eClass)) || isRelationship(child.eClass)) continue;
    if (child.declaredName !== undefined || child.declaredShortName !== undefined) continue;
    if (publicOnly && !isPublic(child)) continue;
    const rs = model.children(child.id).find((c) => c.eClass === 'ReferenceSubsetting');
    const refId = (rs?.target ?? [])[0];
    const referenced = refId ? model.get(refId) : undefined;
    if (referenced && matchesOwnName(referenced, name)) return child;
  }
  return undefined;
}

/**
 * The features of each scope that declare no name, by the name of what they redefine (KerML 7.3.4.5, `effectiveName` and
 * `effectiveShortName`), the first of a name: read once for one revision of the model. `null` for a scope that has none.
 */
const restatedIn = new WeakMap<Model, { rev: number; byScope: Map<ElementId, Map<string, ElementRecord> | null> }>();

function restatedNames(model: Model, scopeId: ElementId): Map<string, ElementRecord> | null {
  let cache = restatedIn.get(model);
  if (cache === undefined || cache.rev !== model.rev) {
    cache = { rev: model.rev, byScope: new Map() };
    restatedIn.set(model, cache);
  }
  const known = cache.byScope.get(scopeId);
  if (known !== undefined) return known;
  const names = new Map<string, ElementRecord>();
  for (const child of model.children(scopeId)) {
    if (child.declaredName !== undefined || child.declaredShortName !== undefined || !isUsage(child.eClass) || child.attrs.implicit === true) continue;
    const from = redefinedClosure(model, child).find((g) => g.declaredName !== undefined);
    for (const name of [from?.declaredName, from?.declaredShortName]) {
      if (name !== undefined && !names.has(name)) names.set(name, child);
    }
  }
  const found = names.size > 0 ? names : null;
  cache.byScope.set(scopeId, found);
  return found;
}

/**
 * The feature of `scopeId` that redefines one named `name` and declares no name itself: with `part def S :> S0 { part :>> c; }`
 * the `c` of `S::c` is this one, and S0's is no member of S (KerML 7.3.4.5: a redefined feature is not inherited). Asked after
 * the members that declare the name and before what the scope inherits. Passed over, `satisfy R by S::c;` was a promise of
 * every S0, and Save wrote it `by S0::c`.
 */
function resolveRestated(model: Model, scopeId: ElementId, name: string, publicOnly: boolean): ElementRecord | undefined {
  const hit = restatedNames(model, scopeId)?.get(name);
  return hit !== undefined && (!publicOnly || isPublic(hit)) ? hit : undefined;
}

/**
 * Resolve `name` among the members INHERITED by `scopeId` — the public owned
 * members of each of its general types (explicit generals + implicit library
 * base), and what those types import publicly. Cycle-safe via {@link generalizationsWithImplicit} (itself memoised) and,
 * over the imports, `visited`.
 */
export function resolveInherited(
  model: Model,
  scopeId: ElementId,
  name: string,
  visited: Set<string> = new Set<string>(),
  /** The feature the name is asked for: what it redefines itself is what it means by that name. */
  asker?: ElementId,
): ElementRecord | undefined {
  // `t.effect` is the effect a transition is written with (`do send …`, `do action { … }`; Actions::TransitionAction::effect).
  if (name === 'effect' && model.get(scopeId)?.eClass === 'TransitionUsage') {
    const effect = model.children(scopeId).find((c) => c.attrs.effectSend === true || c.attrs.effectAction === true);
    if (effect) return effect;
  }
  for (const general of generalizationsWithImplicit(model, scopeId)) {
    const hit = resolveOwned(model, general.id, name, /* publicOnly */ true) ?? resolveRestated(model, general.id, name, true);
    // With `part def S :> S0 { part c2 :>> c; }` an S has no `c` (KerML 7.3.4.5): the name is looked for further on, and further out.
    if (hit && !isReplacedIn(model, scopeId, hit, asker)) return hit;
  }
  // What a general type imports with `public import` or `protected import` is inherited with its own members (KerML
  // Type::nonPrivateMemberships over Namespace::membershipsOfVisibility, §8.3.3.1.10): `part def D { public import Q::C; }`
  // makes `C` a name of every `D`. What it imports privately, the default, stays its own.
  for (const general of generalizationsWithImplicit(model, scopeId)) {
    for (const rel of model.children(general.id)) {
      if (!isImportLike(rel) || (rel.attrs.visibility !== 'public' && rel.attrs.visibility !== 'protected')) continue;
      const hit = resolveViaImports(model, general.id, name, visited, /* publicOnly */ false, rel);
      if (hit) return hit;
    }
  }
  // What a usage refers to by a reference subsetting is a general of it like any other (KerML §7.3.4.5), so its members are
  // inherited: with `perform action takePhoto references takePicture;`, `takePhoto.focus` is takePicture's. Asked last:
  // `generalizationsOf` leaves these out, because what is read of a type is not read of a reference.
  // A flow or a message with its ends is a relationship here, and a feature in the standard: `call.start`, `:>> msg`.
  for (const general of generalizationsWithImplicit(model, scopeId)) {
    const flow = model.children(general.id).find((c) => c.eClass === 'Flow' && c.declaredName === name && isPublic(c));
    if (flow) return flow;
  }
  // A semantic keyword on a general type (`#project occurrence def P`, `occurrence p : P`) gives its features to what P types too.
  const keyed = generalizationsWithImplicit(model, scopeId).filter((g) => g.attrs.isLibrary !== true).flatMap((g) => keywordFeatures(model, g.id));
  const memberOf = (id: ElementId): ElementRecord | undefined => resolveOwned(model, id, name, true) ?? resolveRestated(model, id, name, true);
  for (const general of [...referencedFeatures(model, scopeId), ...keywordFeatures(model, scopeId), ...keyed]) {
    const hit = memberOf(general.id) ?? generalizationsWithImplicit(model, general.id).map((g) => memberOf(g.id)).find((h) => h !== undefined);
    if (hit) return hit;
  }
  return undefined;
}

/** What `id` refers to by a bound reference subsetting, then what that refers to, nearest first. */
export function referencedFeatures(model: Model, id: ElementId): ElementRecord[] {
  const out: ElementRecord[] = [];
  const queue = [id];
  const seen = new Set<ElementId>(queue);
  while (queue.length > 0) {
    const at = queue.shift()!;
    // A snapshot or a time slice is a portion of what owns it (SysML v2 §7.9.3), so it has the same features.
    const self = model.get(at);
    const whole = self?.ownerId != null && (self.attrs.isSnapshot === true || self.attrs.isTimeslice === true) ? model.get(self.ownerId) : undefined;
    if (whole !== undefined && !seen.has(whole.id) && (isUsage(whole.eClass) || whole.eClass.endsWith('Definition'))) {
      seen.add(whole.id);
      out.push(whole);
      queue.push(whole.id);
    }
    for (const r of model.relationshipsFrom(at)) {
      if (r.eClass !== 'ReferenceSubsetting') continue;
      for (const t of r.target ?? []) {
        const el = model.get(t);
        if (el === undefined || seen.has(t)) continue;
        seen.add(t);
        out.push(el);
        queue.push(t);
      }
    }
  }
  return out;
}

/**
 * Resolve `name` as seen when IMPORTING namespace `nsId` — i.e. among its
 * *public* members. This includes the namespace's public owned + inherited
 * members and, transitively, the members re-exported by its own public
 * namespace imports (and, when `recursive`, its public owned sub-namespaces).
 * `visited` guards against import cycles.
 *
 * THE GUARD IS KEYED ON THE PAIR (namespace, recursive), not the namespace
 * alone, because the two visits ask DIFFERENT questions and `visited` is shared
 * across every import of one scope for one lookup. With
 *
 *     package U { import Lib::*; import Lib::**; }
 *
 * the plain import was walked first, found nothing, and marked `Lib` visited;
 * the recursive one then returned on the first line without ever descending
 * into `Lib::Sub`, and `resolveName`'s per-model name cache memoised that
 * negative for the rest of the parse. Swapping the two lines changed what the
 * name denoted — the same failure mode `src/semantics/bind.ts` exists to
 * eliminate: the same text, two meanings, chosen by declaration order.
 */
function resolveImportedFrom(
  model: Model,
  nsId: ElementId,
  name: string,
  recursive: boolean,
  visited: Set<string>,
  allowNonPublicImports: boolean,
): ElementRecord | undefined {
  // A RECURSIVE visit subsumes a non-recursive one (it does everything the
  // non-recursive visit does, then descends), so an earlier recursive visit
  // also settles the non-recursive question. The converse is false, and that
  // asymmetry is the whole point of keying on the pair.
  const recursiveKey = `R:${nsId}`;
  const key = recursive ? recursiveKey : `N:${nsId}`;
  if (visited.has(key) || visited.has(recursiveKey)) return undefined;
  visited.add(key);

  // Public owned + inherited members of the imported namespace.
  const owned = resolveOwned(model, nsId, name, /* publicOnly */ true) ?? resolveRestated(model, nsId, name, true);
  if (owned) return owned;
  const inherited = resolveInherited(model, nsId, name, visited);
  if (inherited) return inherited;

  // Re-exported public imports of the imported namespace, and (when recursive)
  // its public owned sub-namespaces.
  const reexport = resolveViaImports(model, nsId, name, visited, /* publicOnly */ true, undefined, allowNonPublicImports);
  if (reexport) return reexport;

  if (recursive) {
    for (const child of model.children(nsId)) {
      if (isRelationship(child.eClass) || !isPublic(child)) continue;
      const hit = resolveImportedFrom(model, child.id, name, true, visited, allowNonPublicImports);
      if (hit) return hit;
    }
  }
  return undefined;
}

/**
 * Resolve `name` through the `Import` relationships declared by `scopeId`.
 * `NamespaceImport` targets are followed into the imported namespace's public
 * members; `MembershipImport` targets expose a single (optionally aliased)
 * element. When `publicOnly` is set (re-export context), only public imports of
 * the scope contribute.
 */
function resolveViaImports(
  model: Model,
  scopeId: ElementId,
  name: string,
  visited: Set<string>,
  publicOnly: boolean,
  only?: ElementRecord,
  allowNonPublicImports = false,
): ElementRecord | undefined {
  for (const rel of only ? [only] : model.children(scopeId)) {
    if (publicOnly && !allowNonPublicImports && !isPublic(rel)) continue;

    if (rel.eClass === 'NamespaceImport') {
      const nsId = (rel.target ?? [])[0];
      if (!nsId) continue;
      const recursive = rel.attrs.isRecursive === true;
      // `import all P::*;` (KerML §7.2.5.4) takes the private members of P with the rest, and what P imports for itself.
      if (rel.attrs.importAll === true && !visited.has(`A:${nsId}`)) {
        visited.add(`A:${nsId}`);
        const own = resolveOwned(model, nsId, name, false) ?? resolveViaImports(model, nsId, name, visited, false, undefined, allowNonPublicImports);
        if (own) return own;
      }
      const hit = resolveImportedFrom(model, nsId, name, recursive, visited, allowNonPublicImports);
      if (hit) return hit;
    } else if (rel.eClass === 'MembershipImport' || rel.eClass === 'Expose') {
      const targetId = (rel.target ?? [])[0];
      const target = targetId ? model.get(targetId) : undefined;
      if (!target) continue;
      // The imported MEMBERSHIP's name: `import P1::C;` with `alias C for A` makes `C` visible, not `A` (KerML
      // §7.4.12: a membership import imports the membership, under its member name). The binder resolves the
      // import's target through the alias, so the written path's last segment is the name it exposes.
      const written = typeof rel.attrs.importedName === 'string' ? qualifiedSegments(rel.attrs.importedName).pop() : undefined;
      const writtenName = written === undefined || written.startsWith('*') ? undefined : written;
      const exposedName = aliasNameOf(rel) ?? writtenName ?? target.declaredName ?? target.declaredShortName;
      if (exposedName === name || (aliasNameOf(rel) === undefined && writtenName === undefined && target.declaredShortName === name)) return target;
    }
  }
  return undefined;
}

/**
 * Resolve `name` in the namespace `nsId` as a DIFFERENT namespace importing it
 * sees the namespace: its public owned and inherited members and the members
 * its own `public import`s re-export. `undefined` when the name is not
 * readable from outside `nsId`.
 *
 * This is the view a qualified name's later segment has once the path CROSSES
 * into `nsId` — `A::x` written in `B` is not `B`'s insider view of `A`, even
 * when `B` imports `A` — and the view an import has of its target
 * (`import A::x;` names a public member of `A`). `resolveName(model, nsId, x)`
 * would answer as an insider, so `A { import P::*; }` made a qualified `A::x`
 * bind `P::x` although only an explicit `public import P::*;` re-exports it —
 * the SH1 hole reached by the qualified spelling (review 2026-12-07).
 *
 * `allowNonPublicImports` sets the IMPORT visibility rule aside for the
 * mapper's diagnosis only; a private MEMBER stays unreadable either way, which
 * is what keeps a private-member refusal from being reported as an
 * import-visibility finding. No binding is ever decided from it.
 */
export function resolveExportedMember(
  model: Model,
  nsId: ElementId,
  name: string,
  allowNonPublicImports = false,
): ElementRecord | undefined {
  const query = name.trim();
  if (query === '') return undefined;
  const cache = cacheFor(allowNonPublicImports ? permissiveNameCache : nameCache, model);
  const key = `exported ${nsId} ${query}`;
  if (cache.has(key)) return cache.get(key);
  const result = resolveImportedFrom(model, nsId, query, /* recursive */ false, new Set<string>(), allowNonPublicImports);
  cache.set(key, result);
  return result;
}

/**
 * One segment of a qualified name AFTER the first: `from` is the namespace the
 * previous segment denoted. A namespace the name is written inside — one on the
 * reference's own scope chain — is read as an insider, and so is a LIBRARY
 * namespace (the converted library did not carry every import's visibility word,
 * so its qualified paths are resolved through the insider walk). Every other
 * namespace is entered from OUTSIDE and answers only its public members and
 * what its `public import`s re-export ({@link resolveExportedMember}).
 *
 * Shared with `src/semantics/bind.ts` so a hop in a qualified name means one
 * thing in the resolver and in the mapper's diagnosis of it.
 */
export function resolveSegment(
  model: Model,
  from: ElementRecord,
  seg: string,
  allowNonPublicImports: boolean,
  insider: ReadonlySet<ElementId>,
): ElementRecord | undefined {
  return from.attrs.isLibrary === true || insider.has(from.id)
    ? resolveMember(model, from.id, seg, allowNonPublicImports)
    : resolveExportedMember(model, from.id, seg, allowNonPublicImports);
}

/**
 * The distinct elements `name` denotes through the IMPORTS of `scopeId`, each import asked on its own — two imports
 * that expose different elements under one name make the name ambiguous in the scope (KerML), where {@link resolveName}
 * answers the first. `undefined` when the scope's own or inherited members answer to the name with an element `accept`
 * takes (they shadow every import, so nothing is ambiguous); empty when no import exposes it, and for a qualified
 * name. `accept` keeps only the elements the caller is looking for, as {@link resolveName}'s callers do. For the root
 * scope (`null`) the imports are the root elements that are imports.
 */
export function importedAnswers(
  model: Model,
  scopeId: ElementId | null,
  name: string,
  accept: (el: ElementRecord) => boolean = () => true,
): ElementRecord[] | undefined {
  const query = name.trim();
  if (query === '' || query.includes('::')) return [];
  if (scopeId === null) {
    // The root "namespace" is a set of roots: its imports are the root elements that are imports.
    const found: ElementRecord[] = [];
    for (const root of model.roots()) {
      if (root.eClass !== 'NamespaceImport' && root.eClass !== 'MembershipImport') continue;
      const nsId = (root.target ?? [])[0];
      const hit = nsId ? resolveName(model, nsId, query) : undefined;
      if (hit && accept(hit) && !found.some((x) => x.id === hit.id)) found.push(hit);
    }
    return found;
  }
  const shadow = resolveOwned(model, scopeId, query, /* publicOnly */ false) ?? resolveRestated(model, scopeId, query, false) ?? resolveInherited(model, scopeId, query);
  if (shadow && accept(shadow)) return undefined;
  const out: ElementRecord[] = [];
  for (const rel of model.children(scopeId)) {
    if (rel.eClass !== 'NamespaceImport' && rel.eClass !== 'MembershipImport' && rel.eClass !== 'Expose') continue;
    // One import at a time: a fresh visited set, so what an earlier import walked is asked again.
    const hit = resolveViaImports(model, scopeId, query, new Set<string>(), false, rel);
    if (hit && accept(hit) && !out.some((x) => x.id === hit.id)) out.push(hit);
  }
  return out;
}

/**
 * Is a simple `name`, asked from `scopeId`, ambiguous through imports? The distinct elements it denotes when two or
 * more imports of the nearest scope that answers expose different ones (≥2 elements = ambiguous), `undefined`
 * otherwise. Asked at the nearest scope whose own members or imports answer to the name, as full name resolution is: a
 * member the scope declares itself shadows every import. A qualified name is not asked. `accept` keeps only the
 * elements the caller is looking for ({@link importedAnswers}).
 */
export function ambiguousImportedName(
  model: Model,
  name: string,
  scopeId: ElementId | null,
  accept: (el: ElementRecord) => boolean = () => true,
): ElementRecord[] | undefined {
  if (name === '' || name.includes('::')) return undefined;
  const seen = new Set<ElementId>();
  for (let cur = scopeId; !seen.has(cur as ElementId); cur = cur === null ? null : (model.get(cur)?.ownerId ?? null)) {
    if (cur !== null) seen.add(cur);
    const answers = importedAnswers(model, cur, name, accept);
    if (answers === undefined) return undefined; // the scope's own member shadows the imports
    if (answers.length > 1) return answers;
    if (answers.length === 1) return undefined;
    if (cur === null) break;
  }
  return undefined;
}

/* ─────────────────────────────── public API ─────────────────────────────── */

/**
 * Resolve a name in a scope following the KerML scoping rules (owned, then
 * inherited, then imported members). `scopeId === null` resolves against the
 * global root namespace. `name` is normally a simple identifier; a qualified
 * `A::B` name is also accepted and resolved segment-by-segment starting from the
 * given scope. Returns the denoted {@link ElementRecord}, or `undefined`.
 *
 * Memoised per model; cycle-safe.
 */
export function resolveName(
  model: Model,
  scopeId: ElementId | null,
  name: string,
  allowNonPublicImports = false,
): ElementRecord | undefined {
  const query = name.trim();
  if (query === '') return undefined;

  // Convenience: a qualified name is walked segment-by-segment from this scope.
  // Every segment after the first CROSSES into the namespace the previous one
  // denotes, and from outside that namespace only its public members are
  // readable — unless it is a namespace this name is written inside (an
  // enclosing owner) or a library namespace (whose converted imports do not all
  // carry their visibility word; see resolveExportedMember).
  if (query.includes('::')) {
    const segs = qualifiedSegments(query);
    if (segs.length === 0) return undefined;
    const ours = new Set<ElementId>();
    for (let s: ElementId | null = scopeId; s !== null && !ours.has(s); s = model.get(s)?.ownerId ?? null) ours.add(s);
    let cur: ElementRecord | undefined = resolveMember(model, scopeId, segs[0], allowNonPublicImports);
    for (let i = 1; i < segs.length && cur; i++) cur = resolveSegment(model, cur, segs[i], allowNonPublicImports, ours);
    return cur;
  }

  return resolveMember(model, scopeId, query, allowNonPublicImports);
}

/** {@link resolveName} for one name as the model holds it, without quotes: `x::y`, written `'x::y'`, is one name and no path. */
export function resolveMember(model: Model, scopeId: ElementId | null, query: string, allowNonPublicImports = false): ElementRecord | undefined {
  const cache = cacheFor(allowNonPublicImports ? permissiveNameCache : nameCache, model);
  const key = `${scopeId ?? ' root'} ${query}`;
  if (cache.has(key)) return cache.get(key);
  // Guard re-entrancy (a scope reachable from its own imports) by seeding the
  // cache with `undefined` before recursing.
  cache.set(key, undefined);

  let result: ElementRecord | undefined = resolveOwned(model, scopeId, query, /* publicOnly */ false);
  if (!result && scopeId !== null) result = resolveRestated(model, scopeId, query, false) ?? resolveInherited(model, scopeId, query);
  if (!result && scopeId !== null) {
    result = resolveViaImports(model, scopeId, query, new Set<string>(), /* publicOnly */ false, undefined, allowNonPublicImports);
  }

  cache.set(key, result);
  return result;
}

/**
 * Resolve a fully-qualified `A::B::C` name by walking the KerML scoping rules
 * segment-by-segment: the first segment is resolved in the global root scope,
 * each subsequent segment in the scope of the previously resolved element.
 *
 * When the scoped walk fails, this falls back to {@link findLibraryType}, which
 * answers exactly two things: a strict path from the LIBRARY roots (so a user
 * `package Parts` cannot shadow `Parts::Part` for the whole file), and a bare
 * name or unit symbol by index. It does NOT match the last segment of a
 * qualified name — a written path the library does not contain is answered by
 * the walk or not at all — so a re-exported member such as `ISQ::MassValue` is
 * the WALK's answer (the converted library keeps the `Import` relationships it
 * follows), never the fallback's. Returns `undefined` when nothing matches.
 *
 * Memoised per model; cycle-safe.
 */
export function resolveQualifiedNameFull(
  model: Model,
  qname: string,
): ElementRecord | undefined {
  const query = qname.trim();
  if (query === '') return undefined;

  const cache = cacheFor(qnameCache, model);
  if (cache.has(query)) return cache.get(query);

  const segs = qualifiedSegments(globalName(query) ?? query);
  let cur: ElementRecord | undefined;
  if (segs.length > 0) {
    cur = resolveMember(model, null, segs[0]);
    // The name is anchored at the roots, so every later hop enters a namespace from outside (a library one excepted,
    // see resolveSegment): this walk must not read what a non-public import withholds.
    for (let i = 1; i < segs.length && cur; i++) cur = resolveSegment(model, cur, segs[i], false, new Set());
  }

  // Fallback: a library path shadowed at the root, or a bare/short name.
  const result = cur ?? findLibraryType(model, query);
  cache.set(query, result);
  return result;
}
