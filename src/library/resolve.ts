/**
 * Type-reference resolution against the loaded standard library.
 *
 * The textual parser preserves unresolved feature typings as strings on
 * `attrs` (a non-attribute feature keeps `attrs.typeRef`; an AttributeUsage
 * keeps `attrs.type`) rather than fabricating dangling relationships. Once the
 * standard library has been loaded into the same {@link Model} (see
 * {@link ../index}.loadStandardLibrary), those textual references can be bound
 * to real library types.
 *
 * {@link resolveTypeReferences} walks every NON-library element and, for each
 * still-unresolved typing, creates a {@link FeatureTyping} to the resolved
 * library (or user) type — mirroring exactly the shape the parser/factory
 * produce for an in-model typing (ownerId = feature, source = [feature],
 * target = [type]). For plain feature typings it also removes the now-redundant
 * `attrs.typeRef`; attribute typings keep their `attrs.type` string for display
 * while gaining the semantic FeatureTyping link.
 *
 * The pass is idempotent: an element that already carries a FeatureTyping to a
 * real type is skipped, so running it repeatedly (bootstrap, after every
 * apply/import) never duplicates relationships.
 *
 * This module is deliberately JSON-free (it imports no library-data module) so
 * that importing it — from validation, the UI store, etc. — never pulls the
 * multi-MB library bundle onto the entry graph. The library data is loaded
 * elsewhere ({@link ../full-library} / {@link ../standard-library}); this module
 * only *resolves* against whatever library elements are already present.
 */

import {
  Model,
  findLibraryType,
  isRelationship,
  isUsage,
  type ElementId,
  type ElementRecord,
} from '@core/index';
import {
  resolveFullName,
  resolveImportTargets as bindImportTargets,
  resolveRedefinedFeature,
} from '../semantics/bind';
import { generalizationsWithImplicit } from '../semantics/featuring';
import { resolveQualifiedNameFull } from '../semantics/resolve-names';

// `findLibraryType` lives in core (src/core/scope.ts) so that the semantics
// layer can use it without depending on this module — that dependency was a
// cycle waiting to happen once this module needed the full KerML resolver.
// Re-exported here for the callers and tests that always imported it from
// the library layer.
export { findLibraryType } from '@core/index';

/** True when `el` already owns a FeatureTyping whose target exists in-model. */
function hasResolvedFeatureTyping(model: Model, el: ElementRecord): boolean {
  return model
    .children(el.id)
    .some((c) => c.eClass === 'FeatureTyping' && (c.target ?? []).some((t) => model.has(t)));
}

/** Delete a single attribute key from an element and emit a change event. */
function clearAttr(model: Model, id: ElementId, key: string): void {
  const el = model.get(id);
  if (!el || !(key in el.attrs)) return;
  delete el.attrs[key];
  // Re-emit so subscribers (UI `rev`, diagram) see the mutation.
  model.setAttrs(id, {});
}

/** Create the canonical FeatureTyping relationship for `featureId → typeId`. */
function addFeatureTyping(model: Model, featureId: ElementId, typeId: ElementId): void {
  model.create('FeatureTyping', {
    ownerId: featureId,
    source: [featureId],
    target: [typeId],
  });
}

/**
 * Create the relationship a resolved `:>` would have had at parse time — a
 * Subclassification from a definition, a Subsetting from a usage, owned by its
 * source — and drop the name it replaces from `attrs.specializes`, which is
 * also what retracts the name's "Unresolved reference" warning.
 */
function addSpecialization(model: Model, id: ElementId, targetId: ElementId, name: string, key: 'specializes' | 'redefines' = 'specializes'): void {
  const el = model.get(id);
  if (!el) return;
  model.create(key === 'redefines' ? 'Redefinition' : el.eClass.endsWith('Definition') ? 'Subclassification' : 'Subsetting', {
    ownerId: id,
    source: [id],
    target: [targetId],
  });
  const rest = (el.attrs[key] as string[]).filter((n) => n !== name);
  if (rest.length > 0) model.setAttrs(id, { [key]: rest });
  else clearAttr(model, id, key);
}

/**
 * The library `metadata def` an annotation types `cell`'s owner by (`@VerificationCases::VerificationMethod { attribute
 * :>> kind = test; }`), with the types it specialises: the features a `:>>` in its body may redefine. The parse reads
 * such a body against a metadata definition of the file only (bind.ts `annotationDefinition`), so the cell keeps its
 * `:>>` as a name until the library is merged. Empty for any other owner, and for a type of the user's own, which the
 * parse already read.
 */
const FLOW_OWNERS = new Set(['FlowDefinition', 'FlowUsage', 'Flow', 'SuccessionFlowUsage']);

function libraryAnnotationHomes(model: Model, cell: ElementRecord): Set<ElementId> {
  const owner = cell.ownerId !== null ? model.get(cell.ownerId) : undefined;
  // A flow definition or usage redefines the payload of its library base (SysML v2 §7.16.2: "The payload of a flow
  // definition can be constrained by redefining the payload feature of the flow", `ref item :>> payload : Fuel;`).
  // Only the library bases its implicit specialization reaches are homes, so a user feature is never bound this way.
  if (owner !== undefined && owner.attrs.isLibrary !== true && FLOW_OWNERS.has(owner.eClass)) {
    return new Set(generalizationsWithImplicit(model, owner.id).filter((g) => g.attrs.isLibrary === true).map((g) => g.id));
  }
  if (owner?.eClass !== 'MetadataUsage' || owner.attrs.annotation !== true || typeof owner.attrs.type !== 'string') return new Set();
  const def = resolveDeclaredTypeName(model, owner.attrs.type, owner.ownerId, owner.id);
  if (def?.eClass !== 'MetadataDefinition' || def.attrs.isLibrary !== true) return new Set();
  return new Set([def.id, ...generalizationsWithImplicit(model, def.id).map((g) => g.id)]);
}

/**
 * True when `type` is a member of the `ScalarValues` library package (e.g.
 * `Real`, `Integer`, `Boolean`, `String`). Attribute typings are only bound to
 * scalar value types per the module brief.
 */
function isScalarValueType(model: Model, type: ElementRecord): boolean {
  if (type.attrs.isLibrary !== true) return false;
  const owner = type.ownerId ? model.get(type.ownerId) : undefined;
  return owner?.declaredName === 'ScalarValues';
}

/**
 * Resolve every unresolved textual type reference on NON-library elements
 * against the loaded standard library (falling back to a user-model qualified
 * name), materialising a {@link FeatureTyping} for each one bound.
 *
 * @returns the number of references newly resolved (FeatureTypings created).
 */
/**
 * Is `el` something a feature may legally be typed by? Packages are namespaces,
 * not types; binding a feature to one yields a `feature-typing-non-type` error
 * further down the pipeline, so a candidate walk steps over them.
 */
function isTypeCandidate(el: ElementRecord): boolean {
  return !isRelationship(el.eClass) && el.eClass !== 'Package' && el.eClass !== 'LibraryPackage';
}

/**
 * The scope-chain resolution for one type name — KerML v1.0 §8.2.3.5.4 "full
 * resolution", implemented once in `src/semantics/bind.ts` and shared with the
 * textual mapper so a name cannot denote different elements in the two passes.
 *
 * All this layer adds is WHAT COUNTS AS AN ANSWER: the element itself is never
 * its own type (the mapper already self-binds `part Wheel : Wheel`), a Package
 * is a namespace rather than a type, and a library element surfacing through an
 * implicit base such as `Parts::Part` must not win over a user declaration one
 * scope further out — the library is the namespace of LAST resort, consulted by
 * {@link resolveTypeReferences} after this returns nothing.
 */
function resolveUserType(
  model: Model,
  name: string,
  scopeId: ElementId | null,
  excludeId: ElementId,
): ElementRecord | undefined {
  return resolveFullName(model, name, scopeId, {
    exclude: excludeId,
    accept: (hit) => hit.attrs.isLibrary !== true && isTypeCandidate(hit),
  });
}

/**
 * The library-side half of type resolution for ONE written name: the library's
 * own index first, then the genuine KerML walk from the roots.
 *
 * WHY BOTH, IN THIS ORDER. {@link findLibraryType} answers a bare name (`Real`),
 * a unit symbol (`m`) and a path the library strictly contains (`SI::metre`) off
 * an index, but it refuses a qualified path it does not contain rather than
 * guessing from the last segment. {@link resolveQualifiedNameFull} then walks
 * owned, inherited AND IMPORTED members at every hop, which is what still
 * resolves a member re-exported through a package import — `ISQ::MassValue`,
 * defined in `ISQBase`, or `AnalysisTooling::Real`, defined in `ScalarValues`.
 *
 * Factored out because BOTH branches of {@link resolveTypeReferences} need it
 * and only one of them used to have it: an `attribute a : AnalysisTooling::Real`
 * silently lost its typing while `item b : AnalysisTooling::Real` in the same
 * file kept it — one written path, two answers, decided by metaclass.
 */
function resolveLibraryTypeName(model: Model, name: string): ElementRecord | undefined {
  return findLibraryType(model, name) ?? resolveQualifiedNameFull(model, name);
}

/**
 * The element a feature's written type name denotes, by the full binder chain:
 * the user model first (the library is the namespace of LAST resort), then
 * {@link resolveLibraryTypeName}.
 *
 * Exported so a report that has to ask "what does this unfollowed type string
 * name?" (`src/api/analytics.ts`) asks the binder rather than re-deriving an
 * answer that could differ from the one the model was built with.
 */
export function resolveDeclaredTypeName(
  model: Model,
  name: string,
  scopeId: ElementId | null,
  excludeId: ElementId,
): ElementRecord | undefined {
  const query = name.trim();
  if (query === '') return undefined;
  return resolveUserType(model, query, scopeId, excludeId) ?? resolveImportedLibraryType(model, query, scopeId, excludeId) ?? resolveLibraryTypeName(model, query);
}

/**
 * Whether a bare name reaches a library element only by the library's name index: nothing the scope declares, inherits
 * or imports has it. KerML gives such a name no meaning there (§8.2.3.5.4); this tool takes the library's element, and
 * the `library-name-not-imported` rule says so.
 */
const UNIMPORTED = new WeakMap<Model, { rev: number; byKey: Map<string, boolean> }>();
export function isUnimportedLibraryName(model: Model, name: string, scopeId: ElementId | null, excludeId: ElementId): boolean {
  const query = name.trim();
  if (query === '' || query.includes('::') || query.includes('.')) return false;
  let cache = UNIMPORTED.get(model);
  if (cache === undefined || cache.rev !== model.rev) UNIMPORTED.set(model, (cache = { rev: model.rev, byKey: new Map() }));
  const key = `${scopeId ?? ''}\u0000${excludeId}\u0000${query}`;
  const hit = cache.byKey.get(key);
  if (hit !== undefined) return hit;
  // A name the library does not hold at all is no library name, whatever the model's own scopes say.
  const found =
    findLibraryType(model, query) !== undefined &&
    !(resolveUserType(model, query, scopeId, excludeId) ?? resolveImportedLibraryType(model, query, scopeId, excludeId));
  cache.byKey.set(key, found);
  return found;
}

/**
 * A library element the name reaches through the scope's own imports (`private import ISQElectromagnetism::*;` then
 * `:> magneticDipoleMoment`), asked before the library's first-wins name index: that index answers a simple name
 * with whichever library package declares it first (`ISQAtomicNuclear::magneticDipoleMoment`), ignoring what the
 * writer imported (KerML §8.2.3.5.4: a name is resolved in its namespace, imports included, before any outer one).
 * Only a bare name is asked here; a qualified path keeps the library walk.
 */
function resolveImportedLibraryType(
  model: Model,
  name: string,
  scopeId: ElementId | null,
  excludeId: ElementId,
): ElementRecord | undefined {
  if (name.includes('::') || name.includes('.')) return undefined;
  return resolveFullName(model, name, scopeId, {
    exclude: excludeId,
    accept: (hit) => hit.attrs.isLibrary === true && isTypeCandidate(hit),
  });
}

/**
 * Give every import its `target` so `resolveName`'s import walk can see it —
 * the shared, library-free pass from `src/semantics/bind.ts` plus this layer's
 * namespace of last resort, so `import ISQ::*;` binds to bundled library
 * content the parse could not see.
 *
 * @returns the number of imports newly bound.
 */
export function resolveImportTargets(model: Model): number {
  return bindImportTargets(model, (name) => findLibraryType(model, name));
}

/** One binding the pure phase decided on; applied in the mutating phase. */
interface PendingBinding {
  elementId: ElementId;
  targetId: ElementId;
  clearTypeRef: boolean;
  /** A further type of a usage with more than one, to take off `attrs.alsoTyped`. */
  also?: string;
  /** The bare name, when only the library's name index has it ({@link isUnimportedLibraryName}). */
  unimported?: string;
  /**
   * Set for a `:>` the parse left unresolved: the name as written, to drop
   * from `attrs.specializes` once the relationship stands in for it.
   */
  specializes?: string;
  /** Set for a `:>>` the parse left unresolved: the name as written, to drop from `attrs.redefines`. */
  redefines?: string;
}

/**
 * Bind each `alias Torque for ISQ::TorqueValue;` the parse left by name: it resolves within the file, and the library is
 * only here. What the parse then typed by `Torque` it typed by the alias itself, there being nothing behind it, and every
 * such typing was reported as typed by no type; those are moved to what the alias stands for.
 */
function resolveLibraryAliases(model: Model): void {
  const found: { alias: ElementRecord; target: ElementId }[] = [];
  for (const el of model.ofKind('Membership')) {
    if (el.attrs.isLibrary === true || typeof el.attrs.aliasFor !== 'string') continue;
    const target = resolveDeclaredTypeName(model, el.attrs.aliasFor, el.ownerId, el.id);
    if (target && target.id !== el.id) found.push({ alias: el, target: target.id });
  }
  if (found.length === 0) return;
  model.transaction(() => {
    for (const { alias, target } of found) {
      model.update(alias.id, { target: [target] });
      clearAttr(model, alias.id, 'aliasFor');
      for (const rel of [...model.relationshipsTo(alias.id)]) {
        if (rel.id !== alias.id) model.update(rel.id, { target: (rel.target ?? []).map((t) => (t === alias.id ? target : t)) });
      }
    }
  });
}

/**
 * Resolve every unresolved textual type reference on NON-library elements —
 * the element's own namespaces first (KerML §8.2.3.5.4), then the bundled
 * standard library, then a root-anchored qualified name — materialising a
 * {@link FeatureTyping} for each one bound.
 *
 * TWO PHASES, TO A FIXPOINT. `Model.emit` bumps `rev` on every mutation even
 * inside a transaction, and every resolver memo (name cache, generalization
 * closures, the ~38k-element library index) is keyed on `rev` — so binding one
 * reference used to cold-start every cache for the next. Phase 1 is pure reads
 * with hot caches; phase 2 applies. But a binding can ENABLE a resolution
 * (`part c : Car { part w : Wheel; }` — `w` resolves through `c`'s type only
 * once `c` is typed), so the pair loops until phase 1 finds nothing new. Bounded
 * by the number of unresolved references.
 *
 * @returns the number of references newly resolved (FeatureTypings created).
 */
export function resolveTypeReferences(model: Model): number {
  let resolved = 0;
  resolveImportTargets(model);
  resolveLibraryAliases(model);

  for (;;) {
    // Phase 1 — decide, without mutating.
    const pending: PendingBinding[] = [];
    const redundant: ElementId[] = [];
    for (const el of model.userAll()) {
      // never touch library content

      // (1) A `:>` the parse could not resolve, kept as a name in
      //     attrs.specializes — `attribute def ConfidenceLevel :> ScalarValues::Real;`,
      //     `part def P :> Parts::Part;`. The parse resolves within the file
      //     only, so every specialization of a library definition landed here
      //     and stayed a bare string with a standing warning, while the same
      //     name after `:` was bound by (2) and (3). Same resolution chain as a typing.
      const specializes = el.attrs.specializes;
      if (Array.isArray(specializes)) {
        for (const name of specializes) {
          if (typeof name !== 'string' || name.trim() === '') continue;
          const target = resolveDeclaredTypeName(model, name, el.ownerId, el.id);
          if (target && target.id !== el.id) {
            pending.push({ elementId: el.id, targetId: target.id, clearTypeRef: false, specializes: name, ...(isUnimportedLibraryName(model, name, el.ownerId, el.id) ? { unimported: name.trim() } : {}) });
          }
        }
      }

      // (1b) A `:>>` in the body of an annotation typed by a LIBRARY metadata definition, by the redefinition rule the
      //      parse reads every other `:>>` by, and only onto a feature of that definition or what it specialises: the
      //      rule's last resort (a name anywhere in scope) binds nothing here. A library-typed usage's `:>>` (`part y :
      //      ISQ::MassValue { attribute :>> num; }`) is not read so and keeps its warning.
      const redefines = el.attrs.redefines;
      if (Array.isArray(redefines)) {
        const homes = libraryAnnotationHomes(model, el);
        const flowOwned = homes.size > 0 && FLOW_OWNERS.has(model.get(el.ownerId ?? '')?.eClass ?? '');
        for (const name of homes.size > 0 ? redefines : []) {
          if (typeof name !== 'string' || name.trim() === '') continue;
          if (flowOwned && name !== 'payload') continue; // a flow's only library redefinition read here is its payload
          const target = resolveRedefinedFeature(model, name, el.id, el.ownerId);
          if (target && target.ownerId !== null && homes.has(target.ownerId)) {
            pending.push({ elementId: el.id, targetId: target.id, clearTypeRef: false, redefines: name });
          }
        }
      }

      // (2a) The further types of a usage with more than one (`part v : V, SpatialItem;`).
      const also = el.eClass === 'AttributeUsage' ? undefined : el.attrs.alsoTyped;
      if (Array.isArray(also)) {
        for (const name of also) {
          const target = typeof name === 'string' ? resolveDeclaredTypeName(model, name, el.ownerId, el.id) : undefined;
          if (target && target.id !== el.id && !isUsage(target.eClass)) pending.push({ elementId: el.id, targetId: target.id, clearTypeRef: false, also: String(name) });
        }
      }

      // (2) Plain feature typing preserved as attrs.typeRef (PartUsage, PortUsage…).
      const typeRef = el.attrs.typeRef;
      if (typeof typeRef === 'string' && typeRef.trim() !== '') {
        if (hasResolvedFeatureTyping(model, el)) {
          redundant.push(el.id); // already typed by a real type — the textual ref is redundant
          continue;
        }
        const target = resolveDeclaredTypeName(model, typeRef, el.ownerId, el.id);
        const unimported = isUnimportedLibraryName(model, typeRef, el.ownerId, el.id);
        // The index answers unit symbols too: `part a : A;` with no `A` in sight is no ampere. A usage is no type to
        // guess, so the name stays unresolved and its warning stands.
        if (unimported && target && isUsage(target.eClass)) continue;
        if (target && target.id !== el.id) {
          pending.push({ elementId: el.id, targetId: target.id, clearTypeRef: true, ...(unimported ? { unimported: typeRef.trim() } : {}) });
        }
        continue;
      }

      // (3) Attribute typing preserved as an attrs.type string naming a
      //     ScalarValues type. Keep the display string; add the semantic link.
      if (el.eClass === 'AttributeUsage') {
        const type = el.attrs.type;
        if (typeof type === 'string' && type.trim() !== '' && !hasResolvedFeatureTyping(model, el)) {
          // The SAME library chain branch (1) uses. Ending on `findLibraryType`
          // alone made the metaclass decide whether a re-exported path such as
          // `AnalysisTooling::Real` was followed at all; the `isScalarValueType`
          // gate below — not the resolver — is what keeps attribute typings to
          // `ScalarValues` members.
          const target = resolveLibraryTypeName(model, type);
          if (target && isScalarValueType(model, target)) {
            pending.push({ elementId: el.id, targetId: target.id, clearTypeRef: false });
          }
        }
      }
    }

    if (pending.length === 0 && redundant.length === 0) break;

    // Phase 2 — apply.
    model.transaction(() => {
      for (const id of redundant) clearAttr(model, id, 'typeRef');
      for (const b of pending) {
        if (b.unimported !== undefined) model.setAttrs(b.elementId, { unimportedNames: [...((model.get(b.elementId)?.attrs.unimportedNames as string[] | undefined) ?? []), b.unimported] });
        if (b.specializes !== undefined) {
          addSpecialization(model, b.elementId, b.targetId, b.specializes);
        } else if (b.redefines !== undefined) {
          addSpecialization(model, b.elementId, b.targetId, b.redefines, 'redefines');
        } else {
          addFeatureTyping(model, b.elementId, b.targetId);
          if (b.also !== undefined) {
            const rest = ((model.get(b.elementId)?.attrs.alsoTyped as string[] | undefined) ?? []).filter((n) => n !== b.also);
            model.setAttrs(b.elementId, { alsoTyped: rest.length > 0 ? rest : undefined });
          }
          if (b.clearTypeRef) clearAttr(model, b.elementId, 'typeRef');
        }
        resolved++;
      }
    });
    if (pending.length === 0) break; // only redundancies were cleared; nothing new can resolve
  }

  return resolved;
}
