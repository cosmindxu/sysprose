/**
 * THE reference resolver — KerML full name resolution, library-free.
 *
 * WHY THIS MODULE EXISTS. Reference binding used to be split across two
 * resolvers with different scoping rules. The textual mapper resolved BACKWARD
 * references at parse time with an owned-only scope walk that never consulted
 * inherited or imported members and never dereferenced an alias; the library
 * binder resolved the FORWARD ones afterwards with the spec's rule (per scope:
 * owned → inherited → imported, then outward). Whichever ran first won, so
 * `part w : W` inside `part def Car :> Base` denoted the OUTER `P::W` when `W`
 * was declared earlier in the file and the INHERITED `P::Base::W` when it was
 * declared later — the same text, two meanings, chosen by declaration order.
 * The spec (KerML v1.0 §8.2.3.5.3/§8.2.3.5.4) is explicit that resolution is
 * over the finished namespace, so the inherited answer is the right one in both
 * orders. This module is the single rule both callers now use.
 *
 * LIBRARY-FREE ON PURPOSE. It imports no library data module, so the mapper can
 * call it inside `parseModel` without dragging the multi-MB standard-library
 * bundle onto the parse path — and `--no-library` checking resolves everything
 * that does not genuinely need the library. The library layer
 * (`src/library/resolve.ts`) composes on top by adding its own last-resort
 * lookup.
 *
 * WHAT "FULL RESOLUTION" MEANS HERE (§8.2.3.5.4), in order:
 *  1. per namespace, from the referencing scope OUTWARD, the local resolution
 *     of the first segment — owned + alias, then inherited, then imported
 *     members (`resolveName`). A hit the caller REJECTS does not stop the walk:
 *     the answer may be one scope further out;
 *  2. root-level imports, which no enclosing namespace covers;
 *  3. an owned-containment descent from each scope — the pre-existing walk,
 *     kept because it reaches things §8.2.3.5.4 does not: a relationship
 *     element named as a reference (`flow f;` then `satisfy R by f;`) is not a
 *     Namespace member at all, yet the notation lets you name it;
 *  4. a root-anchored qualified name.
 *
 * Steps 3–4 are FALLBACKS, never overrides: they run only when the spec walk
 * found nothing acceptable, so nothing that resolved before this module existed
 * stopped resolving, and nothing they reach can shadow a spec-correct answer.
 */

import { findLibraryType, isStatementLabel } from '@core/index';
import {
  globalName,
  globalStep,
  isDefinition,
  isRelationship,
  isUsage,
  refSegments,
  type ElementId,
  type ElementRecord,
  type Model,
} from '@core/index';
import { namesOne } from './constraint-generals';
import { generalizationsWithImplicit, kindBaseOf } from './featuring';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, mostSpecificOwned, ownFeatures, redefinedBy, redefinedClosure, effectiveFeatures } from './inheritance';
import { importedAnswers, isPublic, referencedFeatures, resolveExportedMember, resolveInherited, resolveMember, resolveSegment } from './resolve-names';

/** Options for {@link resolveFullName}. */
export interface ResolveFullNameOptions {
  /**
   * The element doing the referencing. It can never be its own answer, which is
   * what keeps `part w :>> w` from redefining itself.
   */
  exclude?: ElementId;
  /**
   * Is this element an acceptable answer? Applied to the FINAL element only —
   * an intermediate segment is a namespace being walked through, not the
   * denoted element, so `Q::Later` resolves even though a caller that only
   * accepts types would reject the package `Q` on its own.
   *
   * A rejected candidate does not end the search: the walk continues outward,
   * exactly as it would had the name not matched at all.
   */
  accept?: (el: ElementRecord) => boolean;
  /**
   * Walk import boundaries WITHOUT their visibility, so a name that is only
   * not re-exported still answers. The mapper uses this to tell a reference it
   * refused because of import visibility from one that is genuinely unbound
   * (SH1); no binding decision is ever made from it.
   */
  allowNonPublicImports?: boolean;
  /**
   * Read each inherited feature as the one that REDEFINES it in the namespace it is found through. A redefined
   * feature is not inherited (§7.6.2: "a redefining usage replaces the redefined usage in the context of redefining
   * usage"), so in `part def V2 :> V { part :>> wheels[4]; part front :> wheels[1]; }` the name `wheels` is V2's
   * feature, not V's. Asked by the `:>`/`::>` binder and by Save, which has to spell what that binder reads back.
   */
  current?: boolean;
  /** Told what the first step of the name is, where the whole of it is found: a nearer thing of that name that has not the rest is passed by. */
  onStart?: (first: ElementRecord) => void;
  /** Only this may the first step be: the beginning of a name whose whole starts there. */
  start?: ElementId;
}

/**
 * `hit`, found by name in `contextId`, or the one feature of `contextId` (own or inherited) that redefines it and that
 * no other such feature redefines. Two unrelated redefiners leave the name ambiguous, and `hit` stands.
 */
function currentFeature(
  model: Model,
  contextId: ElementId,
  hit: ElementRecord | undefined,
  exclude: ElementId | undefined,
): ElementRecord | undefined {
  // The copy a binding or a connector made of an inherited feature stands for that feature: what redefines it is asked of that.
  if (hit?.attrs.implicit === true) {
    const from = redefinedBy(model, hit)[0];
    const own = from === undefined ? undefined : currentFeature(model, contextId, from, exclude);
    if (own !== undefined && own.id !== from!.id && own.attrs.implicit !== true) return own;
  }
  if (hit === undefined || !isUsage(hit.eClass)) return hit;
  const byKeyword = keywordRedefiner(model, contextId, hit, exclude);
  if (byKeyword !== undefined) return byKeyword;
  if (redefinerIds(model, hit.id).length === 0) return hit;
  const owners = new Set<ElementId>([contextId, ...redefinitionGenerals(model, contextId).map((g) => g.id)]);
  // The context's OWN member of the name is the one the name finds; only an inherited one gives way.
  if (hit.ownerId === null || hit.ownerId === contextId || !owners.has(hit.ownerId)) return hit;
  const found = new Set<ElementId>();
  for (const id of allRedefinersOf(model, hit.id)) {
    const f = model.get(id);
    if (!f || id === exclude || f.attrs.implicit === true || f.ownerId === null || !owners.has(f.ownerId)) continue;
    found.add(id);
  }
  const most = [...found].filter((id) => !redefinedByOneOf(model, id, found));
  return most.length === 1 ? model.get(most[0]!) : hit;
}

/**
 * The feature of `contextId`, or of its nearest general, that redefines `hit` where `hit` comes from a semantic keyword:
 * `#project occurrence def P { requirement :>> needs { requirement low; } … needs.low … }`, with `needs` a feature of the
 * keyword's base type. What the keyword gives is read as names only ({@link borrowedGenerals}), so such a `:>>` has no edge
 * and stands as text; the name is still the redefining feature's (§7.6.2).
 */
function keywordRedefiner(model: Model, contextId: ElementId, hit: ElementRecord, exclude: ElementId | undefined): ElementRecord | undefined {
  for (const id of [contextId, ...generalizationsWithImplicit(model, contextId).map((g) => g.id)]) {
    if (id === hit.ownerId) return undefined;
    if (!keywordFeatures(model, id).some((k) => k.id === hit.ownerId || generalizationsWithImplicit(model, k.id).some((g) => g.id === hit.ownerId))) continue;
    const own = model.children(id).find((c) => c.id !== exclude && c.declaredName === undefined && Array.isArray(c.attrs.redefines) && c.attrs.redefines.some((r) => named(hit, String(r).replace(/^'(.*)'$/, '$1'))));
    if (own !== undefined) return own;
  }
  return undefined;
}

/** Does this element answer to `seg`, by declared name or short name? */
function named(el: ElementRecord, seg: string): boolean {
  return (el.declaredName === seg && !isStatementLabel(el)) || el.declaredShortName === seg;
}

/** Enclosing-scope chain (innermost → outermost → the `null` root scope). */
function scopeChain(model: Model, scopeId: ElementId | null): Array<ElementId | null> {
  const scopes: Array<ElementId | null> = [];
  let cur: ElementId | null = scopeId;
  const guard = new Set<ElementId>();
  while (cur != null && !guard.has(cur)) {
    scopes.push(cur);
    guard.add(cur);
    cur = model.get(cur)?.ownerId ?? null;
  }
  scopes.push(null);
  return scopes;
}

/**
 * Walk the segments AFTER the first, from a resolved anchor. Each segment is
 * looked up by the same scoping rules (so `Pkg::Nested::x` sees inherited and
 * imported members at every hop), falling back to plain containment for the
 * elements `resolveName` does not enumerate.
 */
function descendFrom(
  model: Model,
  anchor: ElementRecord,
  rest: readonly string[],
  allowNonPublicImports: boolean,
  insider: ReadonlySet<ElementId>,
  current = false,
  exclude?: ElementId,
): ElementRecord | undefined {
  let cur: ElementRecord | undefined = anchor;
  for (const seg of rest) {
    if (!cur) return undefined;
    // A hop into a namespace the reference is NOT written inside crosses a
    // visibility boundary: only that namespace's public members, and what its
    // `public import`s re-export, are readable there. Asking `resolveName(cur,
    // seg)` would answer as an insider, so `A::Box` bound a `P::Box` that `A`
    // imports privately — the SH1 hole, reached by the qualified spelling
    // (review 2026-12-07). Two namespaces keep the insider view: one on the
    // reference's own scope chain (`Q::R::x` written in `Q`), and a LIBRARY
    // namespace, whose converted imports do not all carry their visibility word
    // (only 43 of 576), so the qualified library paths (`ISQ::MassValue`) are
    // still resolved through the walk that follows them.
    const inside: boolean = cur.attrs.isLibrary === true || insider.has(cur.id);
    const from: ElementId = cur.id;
    const next: ElementRecord | undefined =
      resolveSegment(model, cur, seg, allowNonPublicImports, insider) ??
      model.children(from).find((c) => named(c, seg) && (inside || isPublic(c)));
    cur = current ? currentFeature(model, from, next, exclude) : next;
  }
  return cur;
}

/**
 * Owned-containment descent through `segs` starting at one scope.
 *
 * The first segment is a member of a scope the reference is written in (or of
 * the root namespace), so it needs no visibility filter. Each later hop is into
 * a namespace that is not on the reference's own scope chain, where only a
 * PUBLIC member is readable — `A::Hidden` written in `B` must not reach a
 * `private` member of `A`, the same boundary {@link descendFrom} applies. A
 * library namespace keeps the insider view for the reason given there.
 */
function descendMatchIn(
  model: Model,
  segs: readonly string[],
  scope: ElementId | null,
  insider: ReadonlySet<ElementId>,
): ElementRecord | undefined {
  let candidates = scope === null ? model.roots() : model.children(scope);
  // Is the scope the next segment is looked up in one the reference is written
  // inside? The first lookup starts in `scope`, which is the reference's own
  // scope or an ancestor (or the root namespace), so it always is.
  let inside = true;
  let found: ElementRecord | undefined;
  for (const seg of segs) {
    found = candidates.find((e) => named(e, seg) && (inside || isPublic(e)));
    if (!found) return undefined;
    candidates = model.children(found.id);
    inside = found.attrs.isLibrary === true || insider.has(found.id);
  }
  return found;
}

const GIVES_NAMES = /Import$|^Membership$/;

/**
 * Is `name`, written in `from`, something else than `found`, a feature that `at` further out has by that name? The nearest one is meant
 * (KerML §8.2.3.5): what an import or an alias gives, which a walk outwards over features alone comes past, and, where that walk did
 * not begin in `from` (`isElsewhere`), a feature of what stands around `from`. A name every occurrence has from the library is no nearer one.
 */
export function isGivenNearer(model: Model, from: ElementId, name: string, at: ElementId, found: ElementId, isElsewhere = false): boolean {
  const isOther = (meant: ElementId): boolean => {
    if (meant === found) return false;
    const line = new Set([meant, ...redefinedClosure(model, model.require(meant)).map((g) => g.id)]);
    return ![found, ...redefinedClosure(model, model.require(found)).map((g) => g.id)].some((id) => line.has(id));
  };
  for (let a: ElementId | null = from; a !== null && a !== at; a = model.get(a)?.ownerId ?? null) {
    const own = isElsewhere ? effectiveFeatures(model, a).find((f) => f.attrs.isLibrary !== true && effectiveNameOf(model, f) === name) : undefined;
    if (own !== undefined) return isOther(own.id);
    if (!model.children(a).some((c) => GIVES_NAMES.test(c.eClass))) continue;
    const meant = resolveFullName(model, /^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replace(/(['\\])/g, '\\$1')}'`, a);
    if (meant !== undefined) return isOther(meant.id);
  }
  return false;
}

const WORDS = new WeakMap<Model, { rev: number; of: Map<ElementId, Set<string>> }>();
/** Does the text written in `id` say `name`? */
function says(model: Model, id: ElementId, name: string): boolean {
  let hit = WORDS.get(model);
  if (hit === undefined || hit.rev !== model.rev) WORDS.set(model, (hit = { rev: model.rev, of: new Map() }));
  let words = hit.of.get(id);
  if (words === undefined) {
    hit.of.set(id, (words = new Set()));
    for (const el of [model.require(id), ...model.descendants(id)]) if (!/^(Comment|Documentation|TextualRepresentation)$/.test(el.eClass)) for (const v of Object.values(el.attrs)) for (const w of (typeof v === 'string' ? v : v !== null && typeof v === 'object' ? JSON.stringify(v) : '').match(/'(?:[^'\\]|\\.)*'|[A-Za-z_]\w*/g) ?? []) words.add(w.replace(/^'|'$/g, ''));
  }
  return words.has(name);
}

/**
 * Is `name`, read in `context` and found in `at`, something else where it is written? Then the place it is written in: `context`, or the
 * general of it whose text says the name; `context` too where both say it, which is no one place.
 */
export function isMeantElsewhere(model: Model, context: ElementId, name: string, at: ElementId, found: ElementId): ElementId | undefined {
  if (at !== context && isGivenNearer(model, context, name, at, found)) return context;
  const by = generalizationsOf(model, context).filter((g) => g.attrs.isLibrary !== true && says(model, g.id, name) && isGivenNearer(model, g.id, name, at, found, true));
  return by.length === 0 ? undefined : by.length > 1 || says(model, context, name) ? context : by[0]!.id;
}

/**
 * Resolve a (possibly qualified or dotted) reference written in `scopeId`,
 * following KerML full resolution. Returns the denoted element, or `undefined`.
 *
 * `ref` is the source spelling: `::` and `.` both separate segments and a
 * quoted segment stays whole (`'a.b'::c`), per {@link refSegments}.
 */
const RESOLVED = new WeakMap<Model, { rev: number; byKey: Map<string, ElementRecord | undefined> }>();
export function resolveFullName(
  model: Model,
  ref: string,
  scopeId: ElementId | null,
  opts: ResolveFullNameOptions = {},
): ElementRecord | undefined {
  if (opts.accept !== undefined || opts.onStart !== undefined || opts.start !== undefined) {
    return resolveFullNameUncached(model, ref, scopeId, opts);
  }
  let hit = RESOLVED.get(model);
  if (hit === undefined || hit.rev !== model.rev) RESOLVED.set(model, (hit = { rev: model.rev, byKey: new Map() }));
  const key = `${scopeId ?? ''}\u0000${opts.exclude ?? ''}\u0000${opts.current === true ? 'c' : ''}${opts.allowNonPublicImports === true ? 'a' : ''}\u0000${ref}`;
  if (hit.byKey.has(key)) return hit.byKey.get(key);
  const found = resolveFullNameUncached(model, ref, scopeId, opts);
  hit.byKey.set(key, found);
  return found;
}

function resolveFullNameUncached(
  model: Model,
  ref: string,
  scopeId: ElementId | null,
  opts: ResolveFullNameOptions = {},
): ElementRecord | undefined {
  const byStep = resolveGlobalStep(model, ref, scopeId, (r) => resolveFullName(model, r, scopeId, opts));
  if (byStep !== undefined) return byStep.hit;
  // `$::A::B` (KerML BNF QualifiedName): `A` is a root, and no nearer `A` hides it.
  const global = globalName(ref);
  const segs = refSegments(global ?? ref);
  if (segs.length === 0) return undefined;
  const head = segs[0];
  const rest = segs.slice(1);
  const accept = opts.accept;
  const exclude = opts.exclude;
  const allowNonPublicImports = opts.allowNonPublicImports === true;
  const ok = (el: ElementRecord | undefined): ElementRecord | undefined =>
    el && el.id !== exclude && (accept === undefined || accept(el)) ? el : undefined;
  const written = scopeChain(model, scopeId);
  const scopes = global === undefined ? written : [null];
  /**
   * The scopes the reference is WRITTEN inside. A qualified name reads its
   * first segment from one of them, and `Q::R::x` written in `Q` may read `Q`'s
   * private members while it walks back through it; every other namespace the
   * path enters is entered from outside ({@link descendFrom}).
   */
  const insider = new Set<ElementId>(written.filter((s): s is ElementId => s !== null));
  const fromAnchor = (anchor: ElementRecord | undefined): ElementRecord | undefined => {
    if (anchor === undefined || (opts.start !== undefined && anchor.id !== opts.start)) return undefined;
    const hit = ok(rest.length === 0 ? anchor : descendFrom(model, anchor, rest, allowNonPublicImports, insider, opts.current === true, exclude));
    if (hit) opts.onStart?.(anchor);
    return hit;
  };

  // (1) Local resolution at each namespace, walking outward.
  for (const scope of scopes) {
    // `call.start`, of `flow call from a.o to b.i;` beside it: a flow with its ends is a relationship here, and has a flow's features.
    let local = resolveMember(model, scope, head, allowNonPublicImports) ?? (rest.length > 0 && scope !== null ? model.children(scope).find((c) => c.eClass === 'Flow' && c.declaredName === head) : undefined);
    // `perform x :>> V::x { … }`: the name an unnamed redefinition goes by is that of the feature it takes the place of.
    if (exclude !== undefined && scope !== null && scope === model.get(exclude)?.ownerId && (local === undefined || (local.id === exclude && !named(local, head)))) local = resolveInherited(model, scope, head, undefined, exclude);
    // The body of `satisfy r by p { … }` has the members of r, before what is named so further out (SysML v2 7.21.4).
    if (local === undefined && scope !== null) local = memberOfSatisfied(model, scope, head, exclude);
    const hit = fromAnchor(opts.current === true && scope !== null ? currentFeature(model, scope, local, exclude) : local);
    if (hit) return hit;
  }

  // (2) Root-level imports — `resolveName(model, null, …)` cannot see them,
  //     because the root "namespace" is a set of roots, not an element.
  for (const root of model.roots()) {
    if (root.eClass !== 'NamespaceImport' && root.eClass !== 'MembershipImport') continue;
    if (global !== undefined && root.attrs.visibility !== 'public') continue;
    const nsId = (root.target ?? [])[0];
    if (!nsId) continue;
    const ns = model.get(nsId);
    // An import of this file sees what the imported namespace re-exports, not
    // its insider view (a library namespace excepted, as in descendFrom).
    const hit = fromAnchor(
      ns && ns.attrs.isLibrary === true
        ? resolveMember(model, nsId, head, allowNonPublicImports)
        : resolveExportedMember(model, nsId, head, allowNonPublicImports),
    );
    if (hit) return hit;
  }

  // (3) Owned-containment descent — reaches named relationship elements and
  //     anything else that is not a Namespace member.
  for (const scope of scopes) {
    const hit = ok(descendMatchIn(model, segs, scope, insider));
    if (hit) return hit;
  }

  // (4) A fully-qualified name anchored at the roots — the same descent as
  //     step (3)'s root scope, stated on its own because that is the step the
  //     library layer's fallback rule cites. The visibility boundary applies
  //     to it like any other hop.
  return ok(descendMatchIn(model, segs, null, insider));
}

/** The classes of a package, which holds types and is none. */
const PACKAGE_CLASSES: ReadonlySet<string> = new Set(['Package', 'LibraryPackage']);

/**
 * `part d : Drone;` under `import Sup::**;`, where the package `Sup::Drone` holds a definition `Drone`: a typing takes an
 * element of the metaclass it asks for (KerML §8.2.3.5), which the package is not. The definition that an import of the
 * nearest scope exposes under that name, where there is one and no second. Every other `hit`, what {@link resolveFullName}
 * read the name as, is the answer itself; so is a package of a scope the reference is written in, which hides the imports.
 */
export function definitionNotPackage(model: Model, name: string, scopeId: ElementId | null, hit: ElementRecord | undefined): ElementRecord | undefined {
  if (hit === undefined || !PACKAGE_CLASSES.has(hit.eClass) || refSegments(name).length !== 1 || globalName(name) !== undefined) return hit;
  const seg = refSegments(name)[0]!;
  const accept = (e: ElementRecord): boolean => isDefinition(e.eClass) && !PACKAGE_CLASSES.has(e.eClass);
  for (const scope of scopeChain(model, scopeId)) {
    if (hit.ownerId === scope) return hit;
    const found = new Map<ElementId, ElementRecord>();
    for (const e of importedAnswers(model, scope, seg, accept) ?? []) found.set(e.id, e);
    for (const rel of scope === null ? model.roots() : model.children(scope)) {
      if (rel.eClass !== 'NamespaceImport' || rel.attrs.isRecursive !== true) continue;
      const seen = new Set<ElementId>();
      const walk = (ns: ElementId | undefined): void => {
        if (ns === undefined || seen.has(ns)) return;
        seen.add(ns);
        const e = resolveExportedMember(model, ns, seg);
        if (e !== undefined && accept(e)) found.set(e.id, e);
        for (const c of model.children(ns)) if (!isRelationship(c.eClass) && isPublic(c)) walk(c.id);
      };
      walk((rel.target ?? [])[0]);
    }
    if (found.size > 0) return found.size === 1 ? [...found.values()][0] : hit;
  }
  return hit;
}

/**
 * A feature chain with a step written by a global name (`sensor.$::A::Sensor::rate`), read by `resolve` as the chain that
 * steps by the feature's own name (`sensor.rate`) — and only where that step is the feature named, or what the chain has
 * for it (a redefinition of it, or a copy). Undefined where no step is written so; `hit` is undefined where it is not.
 */
export function resolveGlobalStep(model: Model, ref: string, scopeId: ElementId | null, resolve: (ref: string) => ElementRecord | undefined): { hit?: ElementRecord } | undefined {
  const step = globalStep(ref);
  if (step === undefined) return undefined;
  const feature = resolveFullName(model, step.feature, scopeId);
  const met = feature && resolve(`${step.before}.${step.name}`);
  if (met === undefined || (met.id !== feature!.id && !generalizationsWithImplicit(model, met.id).some((g) => g.id === feature!.id))) return {};
  const hit = step.after === '' ? met : resolve(`${step.before}.${step.name}${step.after}`);
  return hit === undefined ? {} : { hit };
}

/**
 * Resolve the feature a Redefinition redefines — KerML §8.2.3.5.1, which gives
 * `:>>` its OWN rule rather than plain full resolution: "the basic name
 * resolution process is repeated with the general Type of each ownedSpecialization
 * of the owningType considered in turn as the local Namespace".
 *
 * WHY IT CANNOT BE ORDINARY RESOLUTION. `part def Car :> Base { part w :>> w; }`
 * is the canonical redefinition, and ordinary resolution answers it with the
 * redefining feature itself; excluding that, with an outer `w` if one exists.
 * Both are wrong — the whole point of the declaration is the INHERITED `w`. So
 * the generals of the owning type are asked first, nearest first, and only then
 * does this fall back to {@link resolveFullName}, which is what still resolves a
 * qualified `:>> Other::w` or a redefinition written at package level.
 *
 * The redefining feature is excluded throughout, so a redefinition can never be
 * its own target.
 *
 * A simple name lands on the MOST SPECIFIC feature the owning type inherits
 * for it ({@link mostSpecificRedefining}): in `part s : Q2 { attribute :>> M;
 * }`, `M` finds Q's declared `M` by name, but Q2's unnamed `attribute :>> M
 * default = 2.0` redefines it and is Q2's `M` (KerML's effective name) — a
 * redefinition of Q's `M` read Q's 1 in s, so `s.M == 2.0` was refuted on
 * every surface. The implicit end copy of a usage-body binding takes the same
 * feature (`resolveChainEnd` in the text mapper, U10).
 */
export function resolveRedefinedFeature(
  model: Model,
  ref: string,
  featureId: ElementId,
  scopeId: ElementId | null,
): ElementRecord | undefined {
  const byStep = resolveGlobalStep(model, ref, scopeId, (r) => resolveRedefinedFeature(model, r, featureId, scopeId));
  if (byStep !== undefined) return byStep.hit;
  if (globalName(ref) !== undefined) return redefinitionFallback(model, ref, featureId, scopeId);
  return redefinitionHits(model, ref, featureId, scopeId, false).first ?? redefinitionFallback(model, ref, featureId, scopeId);
}

/**
 * The owners whose features the saved file may read otherwise than the page does: a page edited by hand keeps what the
 * file cannot say, so a row read through one of these scopes is not read.
 *
 * - `twins`: the owner holds two features under one name (a name or a short name). The file finds the first in its
 *   text, the page the first it holds, and a `:>> x` or a binding end that names it lands on either.
 * - `redefinition`: the owner holds a feature whose Redefinition edge the file does not keep as it stands. Its target
 *   is no feature the owner inherits and no name or path of it finds it by the mapper's own rule
 *   ({@link resolveRedefinedFeature}), or it is of another kind, or it makes a cycle with what it redefines (a retarget
 *   by the SDK or the Properties panel). Saved, the edge is dropped or lands elsewhere, and the owner's features differ.
 *
 * - `order`: the owner inherits, from two general types whose features do not mask one another (neither specialises the
 *   other, or the specific one's feature does not redefine the line of the general one's and answer to every name it does),
 *   a renamed redefiner (`attribute q :>> a`) and a feature whose name it answers to (P2's `a`; a part `p` beside
 *   `attribute p :>> b`), or two features of one name of which one states a value and the other does not, or two of one
 *   name that hold content of their own, and the two are not one line. Which the name finds, and which a masked name leaves out, depends on the order of the owner's generals
 *   ({@link generalizationsOf}), which a page edited by hand (a typing bound after the redefinition) and the file it saves
 *   (the typing before it) do not share. Two of one name that both state a plain value are the name clash
 *   (`DefiningEquations.clash`), which says so itself.
 *
 * The owner is listed, and for `twins` both members, for a `redefinition` of a cycle or an unfound target the feature
 * too: a caller reads what is typed by, subsets or specialises one through its generals (`DefiningEquations.partedHolder`). A model read from text has `twins` scopes, which the reopened file shares (it
 * abstains the same way), and a `redefinition` one where the text redefines by a path what its owner does not inherit.
 * Library elements are never listed.
 */
export type UnreadScope = 'twins' | 'redefinition' | 'order';
export function unreadScopes(model: Model): Map<ElementId, UnreadScope> {
  const out = new Map<ElementId, UnreadScope>();
  const names = new Map<ElementId, Map<string, ElementId>>();
  const typed = (id: ElementId | null): id is ElementId => {
    const o = id === null ? undefined : model.get(id);
    return o !== undefined && (isDefinition(o.eClass) || isUsage(o.eClass)) && o.attrs.isLibrary !== true;
  };
  for (const e of model.userAll()) {
    if (e.attrs.implicit === true || isRelationship(e.eClass)) continue;
    if (!typed(e.ownerId)) continue;
    // `assign got := 1;` is held under the name it sets, and declares no second `got`.
    if (e.eClass === 'AssignmentActionUsage') continue;
    // `assert lim;` beside `constraint lim { … }` refers to it by its name (SysML v2 §7.20.2), and declares no second `lim`.
    if (namesOne(model, e)) continue;
    let seen = names.get(e.ownerId);
    for (const n of new Set([e.declaredName, e.declaredShortName])) {
      if (n === undefined || n === '') continue;
      if (seen === undefined) names.set(e.ownerId, (seen = new Map()));
      const first = seen.get(n);
      if (first !== undefined) {
        // The owner and both members: what is typed by or specialises a twin reads the file's pick of the two as well.
        out.set(e.ownerId, 'twins');
        out.set(first, 'twins');
        out.set(e.id, 'twins');
      } else seen.set(n, e.id);
    }
  }
  for (const r of model.ofKind('Redefinition')) {
    if (r.attrs.isLibrary === true) continue;
    const f = model.get((r.source ?? [])[0] ?? '');
    const t = model.get((r.target ?? [])[0] ?? '');
    // An owner of twins keeps that scope. One a redefinition marked already is marked again, and the feature of this one too:
    // skipping it left the feature of a second bad redefinition unlisted whenever the walk met another of its owner first.
    if (!f || !t || !typed(f.ownerId) || f.attrs.isLibrary === true || out.get(f.ownerId) === 'twins') continue;
    // The keyword-less `:>> x` is a reference usage that redefines a feature of any kind (the mapper makes one in a metadata body).
    const otherKind = t.eClass !== f.eClass && f.eClass !== 'ReferenceUsage' && t.eClass !== 'ReferenceUsage';
    if (otherKind) out.set(f.ownerId, 'redefinition');
    // The feature itself too: what subsets it reads the target the file lands on (a cycle, a target no name finds).
    else if (redefinedClosure(model, t).some((g) => g.id === f.id) || !redefinitionIsKept(model, f, t)) {
      out.set(f.ownerId, 'redefinition');
      out.set(f.id, 'redefinition');
    }
  }
  orderDependentOwners(model, out);
  return out;
}

/**
 * Add to `out` the owners that inherit, from two general types whose features do not mask one another, two features that
 * stand for one name and are not one line ({@link UnreadScope} `order`): a renamed redefiner beside a feature of the
 * name it redefines, two of one name of which one states a value and the other does not, or two that hold content of
 * their own (unless they redefine one line: DM2, DN2). Two features of one name that both state a plain value are the
 * name clash, which says so itself; two that state nothing are read alike whichever the name finds. Owners related by
 * specialisation count too, unless the specific feature masks the general one's.
 */
function orderDependentOwners(model: Model, out: Map<ElementId, UnreadScope>): void {
  const user = (f: ElementRecord): boolean => f.attrs.isLibrary !== true && f.attrs.implicit !== true && f.eClass !== 'AssignmentActionUsage';
  // Only an owner with two general types that own features can be asked twice (most models hold none).
  const holders = new Set<ElementId>();
  for (const f of model.userAll()) if (user(f) && f.ownerId !== null && isUsage(f.eClass)) holders.add(f.ownerId);
  const lines = new Map<ElementId, ElementRecord[]>();
  const generalsOf = (id: ElementId): ElementRecord[] => {
    let hit = lines.get(id);
    if (hit === undefined) lines.set(id, (hit = generalizationsOf(model, id)));
    return hit;
  };
  // The line a feature redefines, and every name it answers to: its own, and the names of what it redefines (`q :>> a` is `q` and `a`).
  const closures = new Map<ElementId, ElementRecord[]>();
  const closureOf = (f: ElementRecord): ElementRecord[] => {
    let hit = closures.get(f.id);
    if (hit === undefined) closures.set(f.id, (hit = [...redefinedClosure(model, f)]));
    return hit;
  };
  const lines2 = new Map<ElementId, Set<ElementId>>();
  const lineOf = (f: ElementRecord): Set<ElementId> => {
    let hit = lines2.get(f.id);
    if (hit === undefined) lines2.set(f.id, (hit = new Set(closureOf(f).map((x) => x.id))));
    return hit;
  };
  const sharesLine = (a: ElementRecord, b: ElementRecord): boolean => {
    const la = lineOf(a);
    return closureOf(b).some((x) => la.has(x.id));
  };
  const names = new Map<ElementId, Set<string>>();
  const namesOf = (f: ElementRecord): Set<string> => {
    let n = names.get(f.id);
    if (n !== undefined) return n;
    n = new Set<string>();
    const own = effectiveNameOf(model, f);
    if (own !== undefined) n.add(own);
    for (const g of closureOf(f)) {
      const gn = effectiveNameOf(model, g);
      if (gn !== undefined) n.add(gn);
    }
    names.set(f.id, n);
    return n;
  };
  // What the feature states ITSELF: a value it inherits from the line it redefines is the other's as well.
  const valued = (f: ElementRecord): boolean => f.attrs.value !== undefined && f.attrs.value !== null;
  const nested = (f: ElementRecord): boolean => model.children(f.id).some((c) => isUsage(c.eClass) && user(c));
  const generalIds = new Map<ElementId, Set<ElementId>>();
  const generalIdsOf = (id: ElementId): Set<ElementId> => {
    let hit = generalIds.get(id);
    if (hit === undefined) generalIds.set(id, (hit = new Set(generalsOf(id).map((g) => g.id))));
    return hit;
  };
  const related = (a: ElementId, b: ElementId): boolean => a === b || generalIdsOf(a).has(b) || generalIdsOf(b).has(a);
  /** Do the two features, inherited side by side, stand for one name and not one line, so that the order of the generals picks one? (Per pair: the owners that inherit both ask it alike.) */
  const readsByOrder = (r: ElementRecord, f: ElementRecord): boolean => {
    const rel = related(r.ownerId!, f.ownerId!);
    // One owner specialises the other: its feature masks the general's of its name, when it answers to every name the general's does.
    if (rel) {
      const [sp, ge] = generalIdsOf(r.ownerId!).has(f.ownerId!) ? [r, f] : [f, r];
      if (sharesLine(sp, ge) && effectiveNameOf(model, sp) === effectiveNameOf(model, ge) && [...namesOf(ge)].every((n) => namesOf(sp).has(n))) return false;
    }
    if (effectiveNameOf(model, f) === effectiveNameOf(model, r)) {
      // One name. Two plain values are the clash `DefiningEquations.clash` names. Features that stand for no other name
      // and state alike with no content of their own (two values, or none) are read alike whichever the name finds. A
      // renamed one that the other masks loses its other name.
      if (!rel && valued(r) && valued(f) && !nested(r) && !nested(f)) return false;
      // Alike and of one line (DM2, DN2: two redefinitions of a feature both inherit): the diamond the per-instance
      // readings abstain on. Alike but unrelated (two fresh features of one name) is read in the order of the generals.
      if (!rel && namesOf(r).size === 1 && namesOf(f).size === 1 && valued(r) === valued(f)) {
        if (!nested(r) && !nested(f)) return false;
        if (sharesLine(r, f)) return false;
      }
    }
    return true;
  };
  const pairs = new Map<ElementId, Map<ElementId, boolean>>();
  for (const o of model.userAll()) {
    if (!user(o) || out.has(o.id) || !(isDefinition(o.eClass) || isUsage(o.eClass))) continue;
    const generals = generalsOf(o.id).filter((g) => g.attrs.isLibrary !== true);
    if (generals.filter((g) => holders.has(g.id)).length < 2) continue;
    // Only an owner with a diamond above it can be asked in two orders: one chain of single generals is read in the one order.
    if (![o, ...generals].some((g) => model.typesOf(g.id).filter((t) => t.attrs.isLibrary !== true).length >= 2)) continue;
    // As effectiveFeatures meets them: what the owner and its generals own, less what any of them redefines. A stale end
    // copy (implicit, redefining nothing: the serializer's isStaleCopy) counts too: the saved file has no such copy, so
    // the name finds the other general's features there, and the page, whose clash rule takes the valueless copy first
    // and compares nothing, read a value the file does not (soak seed 32180 with raw edits: page F where the file abstains).
    const staleCopy = (f: ElementRecord): boolean =>
      f.attrs.implicit === true && f.attrs.isLibrary !== true && !model.children(f.id).some((r) => r.eClass === 'Redefinition' && (r.source ?? [])[0] === f.id);
    const candidates = [...ownFeatures(model, o.id), ...generals.flatMap((g) => ownFeatures(model, g.id))].filter((f) => user(f) || staleCopy(f));
    const redefined = new Set<ElementId>();
    for (const f of candidates) for (const g of closureOf(f)) redefined.add(g.id);
    const byName = new Map<string, ElementRecord[]>();
    for (const f of candidates) {
      if (redefined.has(f.id) || f.ownerId === o.id || f.ownerId === null) continue;
      for (const n of namesOf(f)) {
        const l = byName.get(n);
        if (l === undefined) byName.set(n, [f]);
        else l.push(f);
      }
    }
    search: for (const same of byName.values()) {
      for (let i = 0; i < same.length; i++) {
        const r = same[i]!;
        for (let j = i + 1; j < same.length; j++) {
          const f = same[j]!;
          if (f === r || r.ownerId === f.ownerId) continue;
          let row = pairs.get(r.id);
          if (row === undefined) pairs.set(r.id, (row = new Map()));
          let flagged = row.get(f.id);
          if (flagged === undefined) row.set(f.id, (flagged = readsByOrder(r, f)));
          if (!flagged) continue;
          out.set(o.id, 'order');
          break search;
        }
      }
    }
  }
}

/** Does the owner of `f` inherit `t`, or does a name the text can write for `t` find it by the mapper's rule from `f`? */
function redefinitionIsKept(model: Model, f: ElementRecord, t: ElementRecord): boolean {
  // A library feature is inherited through the base type every definition has by default (`connect a to done` makes
  // a `done` that redefines `Parts::Part::done`), which generalizationsWithImplicit lists.
  if (t.ownerId !== null && generalizationsWithImplicit(model, f.ownerId!).some((g) => g.id === t.ownerId)) return true;
  // The file spells the target by its name or by its path (`Save` writes the one the next open resolves to it).
  for (const ref of [effectiveNameOf(model, t), effectiveQualifiedName(model, t.id)]) {
    if (ref !== undefined && !ref.includes('«') && resolveRedefinedFeature(model, ref, f.id, f.ownerId)?.id === t.id) return true;
  }
  return false;
}

/**
 * Is the SIMPLE name `ref` a name whose redefinition target depends on the order of the owner's generals? Two of them
 * find different features for it, neither redefining the other (P3's own `b :>> a` beside the `b` P3 inherits from P,
 * for a nested `:>> b` in a usage typed P2 that redefines a feature typed P3): the rule takes the first general that finds
 * one, and the generals are listed in the order their relationships were made, which a page edited by hand and the file
 * it saves do not share (a typing bound after the redefinition, or before). The text can still say which feature it
 * means by a qualified name, so Save writes that one ({@link refTo}).
 */
export function redefinitionNameIsOrderDependent(
  model: Model,
  ref: string,
  featureId: ElementId,
  scopeId: ElementId | null,
): boolean {
  const segs = refSegments(ref);
  // A name that fewer than two features of the model bear cannot be found twice (the check is cheap for the many).
  if (segs.length !== 1 || (nameCounts(model).get(segs[0]!) ?? 0) < 2) return false;
  return redefinitionHits(model, ref, featureId, scopeId, true).distinct > 1;
}

/** How many non-relationship elements bear each declared name or short name, once per model revision. */
const NAME_COUNTS = new WeakMap<Model, { rev: number; counts: Map<string, number> }>();
function nameCounts(model: Model): Map<string, number> {
  const hit = NAME_COUNTS.get(model);
  if (hit && hit.rev === model.rev) return hit.counts;
  const counts = new Map<string, number>();
  for (const e of model.all()) {
    if (isRelationship(e.eClass)) continue;
    for (const n of new Set([e.declaredName, e.declaredShortName])) if (n !== undefined) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  NAME_COUNTS.set(model, { rev: model.rev, counts });
  return counts;
}

/** What the redefinition rule finds among the generals of the owning type: the first hit, and with `all` how many differ. */
function redefinitionHits(
  model: Model,
  ref: string,
  featureId: ElementId,
  scopeId: ElementId | null,
  all: boolean,
): { first?: ElementRecord; distinct: number } {
  const segs = refSegments(ref);
  if (segs.length === 0) return { distinct: 0 };
  const head = segs[0];
  const rest = segs.slice(1);
  const owningType = model.get(featureId)?.ownerId ?? null;
  const insiderScopes = new Set<ElementId>(scopeChain(model, scopeId).filter((s): s is ElementId => s !== null));

  // An EXPLICIT `:>>` is read as the parse that made its file read it, and that parse never meets the implicit end
  // copies a definition-level `bind` makes (`part def Q3 :> Q2 { bind p.load = L; }` gives Q3 a valueless `L`): they
  // are no candidates for it, or one edit would land `part r1 : Q3 { attribute :>> L; }` on Q3's copy where the file
  // lands it on Q2's `:>> L`. An implicit end copy itself is placed by the editor's own rule (`endCopyProto`).
  const explicit = model.get(featureId)?.attrs.implicit !== true;
  const found = new Set<ElementId>();
  let first: ElementRecord | undefined;
  if (owningType !== null) {
    // Explicit generals first — including the FeatureTyping targets of a usage
    // owner, so `part c : Engine { part p :>> port1; }` finds Engine's feature —
    // then the full closure (transitive generals + implicit library bases).
    const seen = new Set<ElementId>();
    const own = redefinitionGenerals(model, owningType);
    const search = (generals: ElementRecord[]): void => {
      for (const general of generals) {
        if (seen.has(general.id)) continue;
        seen.add(general.id);
        let anchor = resolveMember(model, general.id, head);
        // Which of the line a `:>> c` redefines is the rule's to say, from the feature that declares the name.
        if (anchor && rest.length === 0 && !named(anchor, head)) anchor = redefinedClosure(model, anchor).find((g) => named(g, head)) ?? anchor;
        if (anchor && explicit && anchor.attrs.implicit === true) anchor = resolveWithoutCopies(model, general.id, head);
        if (!anchor) continue;
        // A qualified or dotted name (`:>> Q::M`) says which feature it means.
        const hit =
          rest.length === 0
            ? mostSpecificRedefining(model, generals, anchor, featureId, explicit)
            : descendFrom(model, anchor, rest, /* allowNonPublicImports */ false, insiderScopes);
        if (hit && hit.id !== featureId && !(explicit && hit.attrs.implicit === true)) {
          first ??= hit;
          found.add(hit.id);
          if (!all) break;
        }
      }
    };
    search(own);
    // What the owner borrows names from is asked only where its generals have none of the name: working it out walks the
    // generals again, and nearly every redefinition is found without it.
    if (first === undefined) search(borrowedGenerals(model, owningType));
  }
  return { ...(first ? { first } : {}), distinct: found.size };
}

/** The redefinition rule's last resort: full resolution from the scope, without the redefining feature. */
function redefinitionFallback(
  model: Model,
  ref: string,
  featureId: ElementId,
  scopeId: ElementId | null,
): ElementRecord | undefined {
  const explicit = model.get(featureId)?.attrs.implicit !== true;
  return resolveFullName(model, ref, scopeId, {
    exclude: featureId,
    ...(explicit ? { accept: (el: ElementRecord) => el.attrs.implicit !== true } : {}),
  });
}

/** What a `satisfy` is about: its requirement, also where that is asked at the places it names ({@link ./asked-of}). */
const satisfiedBy = (s: ElementRecord): readonly ElementId[] => (s.attrs.isInPlaces === true ? [String(s.attrs.isAbout)] : (s.target ?? []));

/** The member `head` that the body of the `satisfy` `scope` has of its requirement; `undefined` where `scope` is no `satisfy`. */
function memberOfSatisfied(model: Model, scope: ElementId, head: string, exclude: ElementId | undefined): ElementRecord | undefined {
  const satisfy = model.get(scope);
  if (satisfy?.eClass !== 'Satisfy') return undefined;
  for (const r of satisfiedBy(satisfy)) {
    const hit = !model.has(r) ? undefined : (model.children(r).find((c) => isUsage(c.eClass) && c.id !== exclude && named(c, head)) ?? resolveInherited(model, r, head, undefined, exclude));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/**
 * What `resolveName` finds for `head` in `general` when the implicit end copies are left out, as the parse meets it: the
 * first member named so that is no copy, in `general` and then in each type it specialises, nearest first. A copy the
 * name finds first is not the answer, nor the feature it redefines: a type further along the line may own one of the
 * name (`D2`'s new `N2`, past `D3`'s copy of `D1`'s, for a `D4 :> D3, D2`).
 */
function resolveWithoutCopies(model: Model, general: ElementId, head: string): ElementRecord | undefined {
  for (const g of [general, ...generalizationsWithImplicit(model, general).map((x) => x.id)]) {
    const hit = model.children(g).find((c) => !isRelationship(c.eClass) && c.attrs.implicit !== true && named(c, head) && (g === general || c.attrs.visibility !== 'private'));
    if (hit) return hit;
  }
  return undefined;
}

/** The types whose features `:>>` is read against in `owningType`: its explicit generals, then the full closure. */
function redefinitionGenerals(model: Model, owningType: ElementId): ElementRecord[] {
  return [...annotationDefinition(model, owningType), ...model.typesOf(owningType), ...generalizationsWithImplicit(model, owningType), ...referencedVariant(model, owningType)];
}

/**
 * The generals an element has for the names in its body that no typing or subsetting of it states: what it refers to
 * (`perform a.b { in :>> x; }`, `requirement references r { … }`, a variant), what a requirement clause names (`require r {
 * :>> actual = m; }`), the objective an objective stands for in a more general case, and the feature a user-defined keyword
 * gives (`#cause c { :>> probability = 0.1; }`, SysML v2 §7.27.4). Names only: no value is read through them.
 */
export function borrowedGenerals(model: Model, id: ElementId): ElementRecord[] {
  const el = model.get(id);
  if (el === undefined) return [];
  const direct: ElementRecord[] = [...referencedFeatures(model, id)];
  const role = el.attrs.requirementRole;
  if (typeof role === 'string' && el.attrs.declares === undefined && el.declaredName !== undefined && role !== 'subject' && role !== 'actor' && role !== 'objective') {
    const named = resolveFullName(model, el.declaredName, el.ownerId, { exclude: id });
    if (named) direct.push(named);
  }
  // `include 'add fuel' { … }`, `render asTable { … }`: the word after the keyword names what is included or rendered.
  if ((el.eClass === 'IncludeUseCaseUsage' || el.eClass === 'RenderingUsage') && el.declaredName !== undefined) {
    const named = resolveFullName(model, el.declaredName, el.ownerId, { exclude: id }) ?? (model.hasLibrary ? findLibraryType(model, el.declaredName) : undefined);
    if (named) direct.push(named);
  }
  if ((role === 'objective' || role === 'subject') && el.ownerId !== null) {
    for (const g of generalizationsWithImplicit(model, el.ownerId)) direct.push(...model.children(g.id).filter((c) => c.attrs.requirementRole === role));
  }
  direct.push(...keywordFeatures(model, id));
  // The body of `satisfy r by p { … }` is the satisfied requirement's (§7.21.4).
  if (el.eClass === 'Satisfy') {
    for (const t of satisfiedBy(el)) if (model.has(t)) direct.push(model.require(t));
    // One put there to ask the same at another place has that body too.
    if (typeof el.attrs.bodyOf === 'string' && model.has(el.attrs.bodyOf)) direct.push(model.require(el.attrs.bodyOf));
    // Read while the file is still being bound, its requirement is the name written.
    const named = (el.target ?? []).length === 0 && typeof el.attrs.targetRef === 'string' ? resolveFullName(model, el.attrs.targetRef, el.ownerId, { exclude: id }) : undefined;
    if (named) direct.push(named);
  }
  // A type of the library an attribute names, held as text (`attribute pf : QuantityPowerFactor { :>> quantity = … }`).
  const generals = generalizationsWithImplicit(model, id).filter((g) => g.attrs.isLibrary !== true);
  for (const g of model.hasLibrary ? [el, ...generals] : []) {
    const typed = g.attrs.type ?? g.attrs.typeRef;
    if (typeof typed !== 'string') continue;
    const t = resolveFullName(model, typed, g.ownerId, { exclude: g.id }) ?? findLibraryType(model, typed);
    if (t) direct.push(t);
  }
  // What its generals refer to in turn (`perform :>> t` over `perform test;`), and the feature it redefines by a name the
  // library gives, which stays text: `:>> coordinateFrame { :>> transformation … }`.
  for (const g of generals) direct.push(...referencedFeatures(model, g.id));
  for (const g of model.hasLibrary ? [el, ...generals] : []) {
    for (const ref of Array.isArray(g.attrs.redefines) ? g.attrs.redefines.map(String) : []) {
      const named = resolveRedefinedFeature(model, ref, g.id, g.ownerId) ?? namelessNamed(model, g, ref);
      if (named) direct.push(named);
    }
  }
  const out = new Map<ElementId, ElementRecord>();
  for (const g of direct) for (const x of [g, ...generalizationsWithImplicit(model, g.id)]) if (x.id !== id && !out.has(x.id)) out.set(x.id, x);
  return [...out.values()];
}

/** Does a general of `el`'s owner have a feature that is `ref` by what it redefines (`attribute :>> length [1];`, with no name of its own)? */
export function inheritsNamed(model: Model, el: ElementRecord, ref: string): boolean {
  return namelessNamed(model, el, ref) !== undefined;
}

function namelessNamed(model: Model, el: ElementRecord, ref: string): ElementRecord | undefined {
  if (el.ownerId === null || /[.:]/.test(ref)) return undefined;
  const redefines = (c: ElementRecord): boolean => (Array.isArray(c.attrs.redefines) ? c.attrs.redefines.includes(ref) : c.attrs.redefines === ref);
  const generals = [...generalizationsWithImplicit(model, el.ownerId), ...borrowedGenerals(model, el.ownerId)];
  for (const g of generals) {
    const hit = model.children(g.id).find((c) => c.id !== el.id && c.declaredName === undefined && !isRelationship(c.eClass) && (effectiveNameOf(model, c) === ref || redefines(c)));
    if (hit) return hit;
  }
  return undefined;
}

/** Does `ref` name what an accept action receives: `trigger.cmd`, for `action trigger accept cmd : Cmd;`? */
export function namesPayload(model: Model, el: ElementRecord, ref: string): boolean {
  const segs = refSegments(ref);
  if (segs.length < 2) return false;
  const act = resolveFullName(model, segs.slice(0, -1).join('.'), el.ownerId, { exclude: el.id });
  return act?.eClass === 'AcceptActionUsage' && (act.attrs.payload === segs.at(-1) || act.attrs.payloadName === segs.at(-1));
}

/**
 * What `ref` names written in `scopeId`, each step read as the feature that is current there: `sp.t`, where `port :>> sp { in t; }`
 * redefines the `sp` the type gives, and the features an enclosing usage has from what it refers to (`perform action :>> fam`
 * over `perform T::fam;`). Whether a name is there, for the rules that say one is missing; no value is read through it.
 */
export function namedInContext(model: Model, ref: string, scopeId: ElementId | null, exclude?: ElementId): ElementRecord | undefined {
  const direct = resolveFullName(model, ref, scopeId, { exclude, current: true });
  if (direct) return direct;
  const [head, ...rest] = refSegments(ref);
  if (head === undefined) return undefined;
  // `cylinder1.shape.radius` over `item :>> shape : Cylinder;`: a redefinition of a library feature is held as text and has no name.
  let cur = resolveFullName(model, head, scopeId, { exclude, current: true });
  for (const seg of rest) {
    if (cur === undefined) break;
    const at: ElementRecord = cur;
    const own = model.children(at.id).find((c) => c.id !== exclude && c.declaredName === undefined && Array.isArray(c.attrs.redefines) && c.attrs.redefines.includes(seg));
    cur = own ?? childNamed(model, at.id, seg) ?? findTypeFeature(model, at, seg) ?? borrowedGenerals(model, at.id).flatMap((g) => model.children(g.id)).find((c) => named(c, seg));
  }
  if (cur !== undefined) return cur;
  for (const scope of scopeChain(model, scopeId)) {
    if (scope === null) break;
    for (const general of borrowedGenerals(model, scope)) {
      const anchor = model.children(general.id).find((c) => c.id !== exclude && named(c, head));
      const hit = anchor && (rest.length === 0 ? anchor : descendFrom(model, anchor, rest, false, new Set(), true, exclude));
      if (hit) return hit;
    }
  }
  return undefined;
}

/** The name a loop gives its item (`for x in xs`), or a transition what it accepts (`accept c : Cmd do …`), is in scope in its body. */
export function namesStatementLocal(model: Model, name: string, scopeId: ElementId | null): boolean {
  return scopeChain(model, scopeId).some((s) => {
    const el = s === null ? undefined : model.get(s);
    if (el?.eClass === 'ForLoopActionUsage') return el.attrs.loopVar === name;
    return el?.eClass === 'TransitionUsage' && el.attrs.payloadName === name;
  });
}

/** The features the user-defined keywords of `id` make it a kind of (`#cause`, `#systemdd`; SysML v2 §7.27.4). */
export function keywordFeatures(model: Model, id: ElementId): ElementRecord[] {
  const el = model.get(id);
  const words = el?.attrs.metadata;
  if (el === undefined || !Array.isArray(words)) return [];
  return words.map((w) => keywordBase(model, String(w), el.ownerId)).filter((b): b is ElementRecord => b !== undefined && b.id !== id);
}

/** The feature `#word` makes an element a kind of: the `baseType` of its metadata definition, `:>> baseType = causes meta SysML::Usage;`. */
function keywordBase(model: Model, word: string, scope: ElementId | null): ElementRecord | undefined {
  const def = resolveFullName(model, word, scope, { accept: (e) => e.eClass === 'MetadataDefinition' });
  if (def === undefined) return undefined;
  for (const d of [def, ...generalizationsWithImplicit(model, def.id)]) {
    for (const c of model.children(d.id)) {
      const names = [c.declaredName, ...model.relationshipsFrom(c.id).filter((r) => r.eClass === 'Redefinition').flatMap((r) => (r.target ?? []).map((t) => model.get(t)?.declaredName)), ...(Array.isArray(c.attrs.redefines) ? c.attrs.redefines : [c.attrs.redefines])];
      const m = typeof c.attrs.value === 'string' && names.includes('baseType') ? /^\s*(.+?)\s+(?:meta|as)\s/.exec(c.attrs.value) : null;
      if (m) return resolveFullName(model, m[1]!, d.id, { exclude: c.id });
    }
  }
  return undefined;
}

/**
 * Is every value of the type `specific` one of `general`, counting what the standard adds without a word in the text:
 *  - everything is a `Base::Anything` (KerML §8.4.3.2: a type with no other general specialises it);
 *  - an element is of the library type its kind has, and so is the library's own `constraint def` or `requirement def` that
 *    names no general (`Requirements::RequirementConstraintCheck` is a `Constraints::ConstraintCheck`, thus a performance);
 *  - a definition written with a semantic keyword specialises the base type of the keyword, or each type of it where that is a
 *    feature: `#role part def Boss` is a `Role` when `role` has `:>> baseType = roles meta SysML::Type;` and `roles : Role`
 *    (KerML §7.4.13, checkMetadataFeatureSemanticSpecialization).
 */
export function specialisesImplied(model: Model, specific: ElementId, general: ElementId): boolean {
  if (specific === general || model.qualifiedName(general) === 'Base::Anything') return true;
  const seen = new Set<ElementId>([specific]);
  const queue = [specific];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const el = model.get(cur);
    if (el === undefined) continue;
    const explicit = model.typesOf(cur);
    const base = el.attrs.isLibrary === true && explicit.length > 0 ? undefined : kindBaseOf(model, el.eClass);
    for (const g of [...explicit, ...(base ? [base] : []), ...keywordFeatures(model, cur)]) {
      if (g.id === general) return true;
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      queue.push(g.id);
    }
  }
  return false;
}

/**
 * What `variant six { port :>> q; }` stands for (SysML v2 §7.6.7, VariantReference): the usage declared elsewhere that it
 * names by a reference subsetting, with what that specialises. Its body redefines their features.
 */
export function referencedVariant(model: Model, ownerId: ElementId): ElementRecord[] {
  if (model.get(ownerId)?.attrs.variantRef !== true) return [];
  return model
    .relationshipsFrom(ownerId)
    .filter((r) => r.eClass === 'ReferenceSubsetting')
    .flatMap((r) => r.target ?? [])
    .map((t) => model.get(t))
    .filter((t): t is ElementRecord => t !== undefined)
    .flatMap((t) => [t, ...generalizationsWithImplicit(model, t.id)]);
}

/**
 * The `metadata def` an annotation is typed by (`@T about X { ref :>> approved = true; }`, `metadata T about X { … }`),
 * with what it specialises: the MetadataUsage keeps its type as the string `attrs.type`, with no FeatureTyping, so the
 * features its body redefines are T's. Empty for any other owner, and when T is not a metadata definition of the model
 * (a library type resolves later: the cell keeps its textual `attrs.redefines` until the library binder,
 * `src/library/resolve.ts`, reads it by this rule).
 */
function annotationDefinition(model: Model, ownerId: ElementId): ElementRecord[] {
  const owner = model.get(ownerId);
  if (owner?.eClass !== 'MetadataUsage' || owner.attrs.annotation !== true || typeof owner.attrs.type !== 'string') return [];
  const def = resolveFullName(model, owner.attrs.type, owner.ownerId, { accept: (el) => el.eClass === 'MetadataDefinition' });
  return def ? [def, ...generalizationsWithImplicit(model, def.id)] : [];
}

/**
 * Does the owner of `featureId` hold another feature on `hit`'s line, or one that bears a name `hit` or what it
 * redefines bears? That is what makes {@link resolveRedefinedFeature} keep the base feature a name finds instead of
 * `hit` (a name two of the usage's features would bear, or one feature that two names would take): the part of
 * {@link joinsTwo} a feature's OWN name meets once the name is `hit`'s. With `among`, only those siblings count: the
 * editor asks it of the features an edit has just touched, to tell a collision the edit made (a sibling renamed
 * into `hit`'s name) from one the text was loaded with, which it leaves as written.
 */
export function sharesLineWithSibling(
  model: Model,
  hit: ElementRecord,
  featureId: ElementId,
  among?: ReadonlySet<ElementId>,
): boolean {
  const ownerId = model.get(featureId)?.ownerId ?? null;
  if (ownerId === null) return false;
  const owners = new Set<ElementId>(redefinitionGenerals(model, ownerId).map((g) => g.id));
  return joinsTwo(model, owners, hit, hit, featureId, among);
}

/**
 * The feature that stands for `anchor` in a type whose general types are
 * `generals`: the one most specific among `anchor` and the features of those
 * types that redefine it, transitively — the rule {@link findTypeFeature}
 * gives the implicit end copy the text mapper makes (U10). Name resolution matches
 * declared names only, so it finds Q's `M` past `attribute :>> M default =
 * 2.0` in `part def Q2 :> Q`, which KerML calls `M` and which hides Q's from
 * everything Q2 types. A redefinition under another name is taken too:
 * `attribute M2 redefines M` is what a Q2 has for M (every surface reads `t.M`
 * as t's M2 in `part t : Q2`), so `attribute :>> M = 5.0` in a Q2 redefines
 * M2 and is known by its name — Save writes it `:>> M2` — and `v.M2` reads
 * that 5, where it read Q2's default beside it.
 *
 * Only the ONE most specific: where two general types each redefine it and
 * neither the other (`part q : Q2, Q3`, or `part def Q23 :> Q2, Q3`), neither
 * is, and `anchor` is kept, as the end copy keeps it (MI1, MI3) — unless one
 * of the features is owned by a type that specialises the owners of all the
 * others (`part def Q23 :> Q2, Q3 { attribute :>> M = 5.0; }`, whose own `M`
 * is what a Q23 has for M, as `t.M` reads it in `part t : Q23`): that one is
 * ({@link mostSpecificOwned}). An `anchor` the general types do not own (an
 * imported one) is kept as found.
 *
 * `anchor` is kept too where the one most specific feature would make TWO
 * features one ({@link joinsTwo}): Q2's `attribute X :>> M, N` would take both
 * `:>> M = 1.0` and `:>> N = 2.0` of `part s : Q2`, and the SMT engine read
 * X's two values as inconsistent axioms beside a check that refuted `s.N ==
 * 2.0` (MU); `attribute :>> M = 5.0` would take the name M2 beside `attribute
 * M2 = 9.0` in the same `part v : R` (CL), or beside a `:>> K` that takes the
 * name M2 as well in `part v : R, S`, or beside an M2 of S's own. Each keeps
 * the feature its name finds, as before, which every surface reads alike.
 *
 * With `explicit` (the redefining feature is one the text writes), the implicit end copies of a `bind` are no hit.
 */
function mostSpecificRedefining(
  model: Model,
  generals: readonly ElementRecord[],
  anchor: ElementRecord,
  featureId: ElementId,
  explicit = false,
): ElementRecord {
  const owners = new Set<ElementId>();
  for (const g of generals) owners.add(g.id);
  if (anchor.ownerId === null || !owners.has(anchor.ownerId)) return anchor;
  // Walk the redefinitions back from `anchor` (the edge index), through the general types' features only.
  const hits: ElementRecord[] = [];
  const seen = new Set<ElementId>([anchor.id]);
  const queue: ElementRecord[] = [anchor];
  for (let i = 0; i < queue.length; i++) {
    const g = queue[i];
    for (const id of redefinerIds(model, g.id)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const f = model.get(id);
      if (!f || f.ownerId === null || !owners.has(f.ownerId)) continue;
      // An explicit `:>>` meets no implicit end copy ({@link resolveRedefinedFeature}), nor a line through one.
      if (explicit && f.attrs.implicit === true) continue;
      queue.push(f);
      hits.push(f);
    }
  }
  if (hits.length === 0) return anchor;
  // A hit is the most specific when no other hit redefines it, through any number of redefinitions: asking each hit
  // for its redefiners stops at the first hit found, so a chain of depth D over one feature costs D, not D cubed, on
  // every `:>>` of a usage typed by its deepest general.
  const hitIds = new Set<ElementId>();
  for (const h of hits) hitIds.add(h.id);
  const most = hits.length === 1 ? hits : hits.filter((h) => !redefinedByOneOf(model, h.id, hitIds));
  const one = mostSpecificOwned(model, most);
  return one !== undefined && !joinsTwo(model, owners, anchor, one, featureId) ? one : anchor;
}

/**
 * {@link named}, or — for a feature that declares no name — whether it is
 * a redefinition of a feature named `seg` (KerML's effective name):
 * `attribute :>> load = 50.0` in `part p` is p's `load`. A connector or `bind`
 * end `p.load` then lands on that explicit redefinition, not on an implicit
 * copy materialised beside it — a second, valueless `p::load` the binding held
 * while every scope read the redefinition.
 */
function memberNamed(model: Model, e: ElementRecord, seg: string): boolean {
  if (named(e, seg)) return true;
  return e.declaredName === undefined && e.declaredShortName === undefined && effectiveNameOf(model, e) === seg;
}

/**
 * The child of `ownerId` a chain segment `seg` names: one {@link memberNamed}
 * `seg`, else one that REDEFINES a feature named `seg` under another name —
 * `attribute heavy redefines load = 50.0` is p's `load` too, as the feature it
 * redefines is no member of p beside it. Read as no child, `bind w = p.load`
 * materialised an implicit, valueless `p::load` next to `heavy`, and the
 * binding held the copy while every scope read `heavy`'s 50.
 */
export function childNamed(model: Model, ownerId: ElementId, seg: string): ElementRecord | undefined {
  const kids = model.children(ownerId);
  return (
    kids.find((e) => memberNamed(model, e, seg)) ??
    kids.find((e) => !isRelationship(e.eClass) && redefinedClosure(model, e).some((g) => named(g, seg)))
  );
}

/**
 * Transitive specialization closure of `el`: every element reachable through
 * resolved specialization relationships (FeatureTyping / Subsetting /
 * Redefinition / Subclassification) plus still-textual `attrs.typeRef` strings
 * (resolved in-model, read-only — this never binds a typeRef; that stays
 * `resolveTypeReferences`' job). Cycle-safe (A :> B :> A terminates).
 */
function typeClosure(model: Model, el: ElementRecord): ElementRecord[] {
  const out: ElementRecord[] = [];
  const seen = new Set<ElementId>([el.id]);
  const stack: ElementRecord[] = [el];
  while (stack.length) {
    const cur = stack.pop()!;
    const next: ElementRecord[] = [...model.typesOf(cur.id)];
    const typeRef = cur.attrs.typeRef;
    if (typeof typeRef === 'string') {
      const t = resolveFullName(model, typeRef, cur.ownerId, { exclude: cur.id });
      if (t) next.push(t);
    }
    for (const n of next) {
      if (!seen.has(n.id)) {
        seen.add(n.id);
        out.push(n);
        stack.push(n);
      }
    }
  }
  return out;
}

/**
 * Feature named `seg` inherited from `el`'s type closure (not a direct child)
 * — by its effective name ({@link childNamed}), and the most specific one: a
 * feature another type of the closure redefines is not inherited beside it.
 * `part def S :> P { attribute :>> load = 5.0; }` gives `s : S` S's load; the
 * walk took P's by declared name, and the implicit copy it materialised for
 * `bind w = s.load` redefined P's `load` — masking S's 5 in `s` itself.
 */
export function findTypeFeature(model: Model, el: ElementRecord, seg: string, unique = false): ElementRecord | undefined {
  const hits: ElementRecord[] = [];
  for (const t of typeClosure(model, el)) {
    const hit = childNamed(model, t.id, seg);
    // A private feature is the type's own, and nothing of that type has it by its name (KerML 8.3.3.1.10).
    if (hit && isPublic(hit) && !hits.includes(hit)) hits.push(hit);
  }
  const most = hits.filter((h) => !hits.some((o) => o !== h && redefinedClosure(model, o).includes(h)));
  // `unique`: none where two types each redefine it and neither the other (Q2's and Q3's `:>> L`, both general to Q23)
  // — unless one is owned by a type below the others' owners (Q23's own `:>> L`, which a Q23 has for L).
  if (unique) return mostSpecificOwned(model, most);
  return most[0] ?? hits[0];
}

/**
 * The feature the implicit end copy of a usage-body binding redefines when the name `head` finds `hit` among the
 * features the usage `scopeEl` inherits: the ONE most specific feature its types have for the name where that
 * redefines `hit` (`part q : Q2 { bind p.load = L; }` finds Q's declared `L`, but Q2's `attribute :>> L = 50.0` is
 * what a Q2 has for it — a copy redefining Q's `L` read the general value in q, MI6), else `hit`. The text mapper
 * makes the copy by it ({@link findTypeFeature}); the editor moves a copy to it when an edit changed what the usage
 * inherits, so the page holds the copy the saved file makes anew.
 */
export function endCopyProto(model: Model, scopeEl: ElementRecord, head: string, hit: ElementRecord): ElementRecord {
  const special = findTypeFeature(model, scopeEl, head, true);
  if (!special || special === hit) return hit;
  if (redefinedClosure(model, special).includes(hit)) return special;
  // `hit` is itself an implicit copy (made first, where the text puts a `bind` before the override in another
  // type of the line): the one most specific feature the types have, no copy, that redefines what the copy
  // redefines is the nearest override, whatever order the text made them in (D2's `:>> N default = 15.0` over D1's
  // copy of Q0's `N`: u1.N reads 15 in every order of the members).
  if (hit.attrs.implicit === true && special.attrs.implicit !== true) {
    const of = redefinedClosure(model, hit);
    if (of.length > 0 && redefinedClosure(model, special).some((g) => of.includes(g))) return special;
  }
  return hit;
}

/**
 * Does `scopeEl` have a feature for `head`, no copy, that the end copy on `proto` does not stand on or above, and no
 * feature of a type below it hides? Any such feature (a `default`, a value written with `=`, an expression, a typed or
 * named override, a feature an `assert` or a binding reads) is hidden by the copy, and the reading turns on which feature
 * it was made on. A line (D1's `bind`, a copy `D1::N`, under D2's explicit `:>> N default = 15.0` below it, which meets
 * no copy so it redefines Q0's `N` beside D1's copy) is settled: {@link endCopyProto} lands D3's copy on D2's `N`, the
 * nearest, in every order of the text. What is left is two unrelated lines (`part def D3 :> D1, D2`) or a clash of values
 * (`D3 :> D2, D2b`), where `u1.N` read 12 or 15 by the order of the text. The binding (or other chain connector) is left unread, as one the editor cannot
 * follow (`attrs.partedEnd`): the scope that owns it offers no name on any surface. In a usage, two unrelated lines are
 * left to the rule of the inherited pair (`q : Q2, Q3`); a line of overrides the copy passed over is not.
 */
export function leavesOutOverride(model: Model, scopeEl: ElementRecord, head: string, proto: ElementRecord): boolean {
  const line = new Set<ElementId>([proto.id, ...redefinedClosure(model, proto).map((g) => g.id)]);
  // A feature of a type that `proto`'s owner specialises is hidden by it (Q23's `:>> M`, over Q2's and Q3's).
  const below = proto.ownerId === null ? [] : generalizationsWithImplicit(model, proto.ownerId);
  const off: ElementRecord[] = [];
  for (const t of generalizationsWithImplicit(model, scopeEl.id)) {
    const g = t.attrs.isLibrary === true ? undefined : childNamed(model, t.id, head);
    if (g && g.attrs.implicit !== true && !line.has(g.id) && !below.some((b) => b.id === g.ownerId) && !off.includes(g)) off.push(g);
  }
  if (off.length === 0) return false;
  // In a usage, features of types that specialise none of the others (the inherited pair `q : Q2, Q3`) are read and
  // named by their own rule; a line of them, one type below another, is the override the copy passed over.
  const below1 = (x: ElementRecord, y: ElementRecord): boolean => x.ownerId !== null && generalizationsWithImplicit(model, x.ownerId).some((b) => b.id === y.ownerId);
  return isDefinition(scopeEl.eClass) || off.some((x) => off.every((y) => y.id === x.id || below1(x, y)));
}

/**
 * What {@link mostSpecificRedefining} and {@link joinsTwo} ask of the model's edges and children again and again, kept
 * for one revision of the model: a chain of D definitions, each redefining the one above, makes D such calls over D
 * features, and a lookup per ask made a parse of it cost D cubed.
 */
interface BindMemo {
  rev: number;
  /** A feature → the ids of the features that redefine it directly, in the edge index's order. */
  redefiners: Map<ElementId, ElementId[]>;
  /** A feature → every feature that redefines it, through any number of redefinitions. */
  allRedefiners: Map<ElementId, ReadonlySet<ElementId>>;
  /** An owner → its children by declared name, in order. */
  names: Map<ElementId, Map<string, ElementRecord[]>>;
  /** An owner → its features by effective name ({@link effectiveNameOf}), in order. */
  effectiveNames: Map<ElementId, Map<string, ElementRecord[]>>;
  /** An owner → its children that can lie on a line of redefinitions: a declared name, or a redefinition of their own. */
  bearers: Map<ElementId, { list: ElementRecord[]; ids: Set<ElementId> }>;
}
const bindMemos = new WeakMap<Model, BindMemo>();
function memoOf(model: Model): BindMemo {
  let memo = bindMemos.get(model);
  if (memo === undefined || memo.rev !== model.rev) {
    memo = {
      rev: model.rev,
      redefiners: new Map(),
      allRedefiners: new Map(),
      names: new Map(),
      effectiveNames: new Map(),
      bearers: new Map(),
    };
    bindMemos.set(model, memo);
  }
  return memo;
}

/** The ids of the features that redefine `id` DIRECTLY — the sources of the Redefinitions that target it. */
function redefinerIds(model: Model, id: ElementId): readonly ElementId[] {
  const memo = memoOf(model);
  let ids = memo.redefiners.get(id);
  if (ids === undefined) {
    ids = [];
    for (const r of model.relationshipsTo(id)) {
      if (r.eClass === 'Redefinition') for (const x of r.source ?? []) ids.push(x);
    }
    memo.redefiners.set(id, ids);
  }
  return ids;
}

/**
 * Every feature that redefines `id`, through any number of redefinitions — the reverse of `redefinedClosure`, over
 * the same edges. `stop` is asked about each as it is found and ends the walk early on `true`.
 */
function redefinersOf(model: Model, id: ElementId, stop?: (found: ElementId) => boolean): Set<ElementId> {
  const out = new Set<ElementId>();
  const queue: ElementId[] = [id];
  while (queue.length > 0) {
    const g = queue.pop()!;
    for (const x of redefinerIds(model, g)) {
      if (x === id || out.has(x) || !model.get(x)) continue;
      out.add(x);
      if (stop?.(x)) return out;
      queue.push(x);
    }
  }
  return out;
}

/** {@link redefinersOf} without a stop: every `:>>` of a usage asks it of one anchor. */
function allRedefinersOf(model: Model, id: ElementId): ReadonlySet<ElementId> {
  const memo = memoOf(model);
  let all = memo.allRedefiners.get(id);
  if (all === undefined) {
    all = redefinersOf(model, id);
    memo.allRedefiners.set(id, all);
  }
  return all;
}

/**
 * Does any of `among` redefine `id`, through any number of redefinitions? A direct redefiner, nearly always the
 * answer, is looked at first.
 */
function redefinedByOneOf(model: Model, id: ElementId, among: ReadonlySet<ElementId>): boolean {
  for (const x of redefinerIds(model, id)) if (x !== id && among.has(x) && model.get(x)) return true;
  let found = false;
  redefinersOf(model, id, (x) => (found = among.has(x)));
  return found;
}

/**
 * Would redefining `hit`, the most specific feature for `anchor`, make two
 * features one, or put one name on two? Either:
 *
 *  - `hit` MERGES: it also redefines a feature outside `anchor`'s line (Q2's
 *    `attribute X :>> M, N`, found from M, redefines N too), so a usage's
 *    `:>> M` and `:>> N` would both land on X; or
 *  - the redefining feature's owner already has a feature of that line: one
 *    declared under a name `hit` or what it redefines bears (`attribute M2 =
 *    9.0` beside `attribute :>> M = 5.0`, when `hit` is R's `M2 redefines M`),
 *    or one whose own line meets it, through what it redefines or what
 *    redefines that (`attribute :>> M2 = 9.0` there, a second `:>> M`, or a
 *    `:>> K` in `part v : R, S` whose S has `M2 redefines K`, which would take
 *    the name M2 as well); or
 *  - `hit` would RENAME the feature (`M2 redefines M`: `v`'s `:>> M` is then
 *    known as M2), and the owner inherits another feature of that name off the
 *    line (S's own `M2 default = 7.0` in `part v : R, S`): `v.M2` read the one
 *    of v's own and masked S's, where the name stood ambiguous.
 *
 * Order-independent, so the mapper's rounds settle: a sibling is judged by its
 * declared name and by the line its redefinitions lie in (what they redefine,
 * and everything of the general types' that redefines that), never by the
 * feature it has taken this round — that is `hit` or `anchor`, one line
 * either way, and judging by it let two siblings each give way to the other
 * and take it back. Implicit end copies are left out: the mapper makes them
 * after its rounds, so the serializer's re-parse test must not see them either.
 */
function joinsTwo(
  model: Model,
  owners: ReadonlySet<ElementId>,
  anchor: ElementRecord,
  hit: ElementRecord,
  featureId: ElementId,
  among?: ReadonlySet<ElementId>,
): boolean {
  const above = redefinedClosure(model, hit);
  const anchorLine = new Set<ElementId>([anchor.id, ...redefinedClosure(model, anchor).map((g) => g.id)]);
  // A feature `hit` redefines is on the line when it is `anchor` or below it, or redefines `anchor` itself.
  const redefinersOfAnchor = allRedefinersOf(model, anchor.id);
  if (above.some((g) => !anchorLine.has(g.id) && !redefinersOfAnchor.has(g.id))) return true;
  const ownerId = model.get(featureId)?.ownerId ?? null;
  if (ownerId === null) return false;
  const line = [hit, ...above];
  const renamed = hit.declaredName ?? above.find((g) => g.declaredName !== undefined)?.declaredName;
  if (renamed !== undefined && renamed !== effectiveNameOf(model, anchor)) {
    const onLine = new Set<ElementId>([...line.map((g) => g.id), ...anchorLine, ...redefinersOfAnchor]);
    for (const id of owners) {
      if (featuresNamed(model, id, renamed).some((f) => !onLine.has(f.id))) return true;
    }
  }
  // What is left asks about the owner's other features: an owner with none that bears a name or redefines something
  // (the definitions of a chain, each holding one `:>>`) joins nothing, and its line is not walked. The guard must
  // name every kind of sibling the tests below it can find (a Redefinition's source, a declared name): a third kind
  // added below has to be added to {@link bearersOf} too, or this returns before it is asked.
  if (!hasOtherBearer(model, ownerId, featureId, among)) return false;
  const names = new Set<string>(line.flatMap((g) => (g.declaredName !== undefined ? [g.declaredName] : [])));
  // Every feature of the general types that bears one of those names, with what each redefines: a sibling that
  // redefines any of them lies in a line the hit's meets (at a feature the one redefines or is, the other the same).
  // One walk from all of them, each feature met once: a closure per feature made a deep chain cost its depth cubed.
  const reach = new Set<ElementId>();
  const toExpand: ElementRecord[] = [];
  const reachFrom = (f: ElementRecord): void => {
    if (reach.has(f.id)) return;
    reach.add(f.id);
    toExpand.push(f);
  };
  for (const id of owners) {
    for (const name of names) {
      for (const f of childrenNamed(model, id, name)) if (isUsage(f.eClass)) reachFrom(f);
    }
  }
  for (const g of line) reachFrom(g);
  while (toExpand.length > 0) for (const g of redefinedBy(model, toExpand.pop()!)) reachFrom(g);
  // A sibling whose line meets the hit's redefines (through any number of redefinitions) a feature in `reach`, or
  // one that does: asked of the redefiners of `reach`, whose few edges are looked up, never of each of the usage's
  // features in turn.
  const queue = [...reach];
  const seen = new Set<ElementId>(reach);
  while (queue.length > 0) {
    for (const x of redefinerIds(model, queue.pop()!)) {
      if (seen.has(x)) continue;
      seen.add(x);
      queue.push(x);
      const f = model.get(x);
      if (f && f.ownerId === ownerId && f.id !== featureId && f.attrs.implicit !== true && (!among || among.has(f.id))) return true;
    }
  }
  // A sibling declared under one of those names.
  for (const name of names) {
    const bearing = childrenNamed(model, ownerId, name);
    if (bearing.some((sib) => sib.id !== featureId && sib.attrs.implicit !== true && (!among || among.has(sib.id)))) return true;
  }
  return false;
}

/**
 * The children of `ownerId` declared under `name`, in order — an index of the owner's children by declared name.
 * {@link joinsTwo} asks it once per name of the line for each `:>>` it reads, where a scan of the owner's features
 * per call made a usage of N redefinitions cost N squared.
 */
function childrenNamed(model: Model, ownerId: ElementId, name: string): readonly ElementRecord[] {
  const memo = memoOf(model);
  let index = memo.names.get(ownerId);
  if (index === undefined) {
    index = new Map();
    for (const c of model.children(ownerId)) {
      if (c.declaredName === undefined) continue;
      const same = index.get(c.declaredName);
      if (same === undefined) index.set(c.declaredName, [c]);
      else same.push(c);
    }
    memo.names.set(ownerId, index);
  }
  return index.get(name) ?? [];
}

/**
 * The features `ownerId` owns whose effective name is `name`, in order — the effective names of an owner's features
 * are asked once per owner, where each ask walked the redefinitions of every one of them.
 */
function featuresNamed(model: Model, ownerId: ElementId, name: string): readonly ElementRecord[] {
  const memo = memoOf(model);
  let index = memo.effectiveNames.get(ownerId);
  if (index === undefined) {
    index = new Map();
    for (const f of ownFeatures(model, ownerId)) {
      const effective = effectiveNameOf(model, f);
      if (effective === undefined) continue;
      const same = index.get(effective);
      if (same === undefined) index.set(effective, [f]);
      else same.push(f);
    }
    memo.effectiveNames.set(ownerId, index);
  }
  return index.get(name) ?? [];
}

/**
 * The children of `ownerId` {@link joinsTwo} can find on a line of redefinitions: one that is not an implicit end
 * copy and bears a declared name, or redefines something (is the source of a Redefinition).
 */
function bearersOf(model: Model, ownerId: ElementId): { list: ElementRecord[]; ids: Set<ElementId> } {
  const memo = memoOf(model);
  let bearers = memo.bearers.get(ownerId);
  if (bearers === undefined) {
    const list = model
      .children(ownerId)
      .filter(
        (c) =>
          c.attrs.implicit !== true &&
          (c.declaredName !== undefined || model.relationshipsFrom(c.id).some((r) => r.eClass === 'Redefinition')),
      );
    bearers = { list, ids: new Set(list.map((c) => c.id)) };
    memo.bearers.set(ownerId, bearers);
  }
  return bearers;
}

/**
 * Does `ownerId` hold a {@link bearersOf bearer} other than `featureId`, one of `among` when given? The editor asks
 * with the few features an edit touched, of a usage that may hold a thousand `:>>`: the smaller of the two is walked,
 * so a settle of N redefinitions does not cost N squared here.
 */
function hasOtherBearer(model: Model, ownerId: ElementId, featureId: ElementId, among?: ReadonlySet<ElementId>): boolean {
  const { list, ids } = bearersOf(model, ownerId);
  if (among !== undefined && among.size < list.length) {
    for (const id of among) if (id !== featureId && ids.has(id)) return true;
    return false;
  }
  return list.some((c) => c.id !== featureId && (!among || among.has(c.id)));
}

/**
 * Give every import its `target` (and `source`) so `resolveName`'s import walk
 * can see it.
 *
 * The textual mapper creates `NamespaceImport`/`MembershipImport` elements with
 * only `attrs.importedName`, because at parse time the imported namespace may be
 * declared later in the file or live in a standard library that is not loaded
 * yet. Without a target every import was a no-op for name resolution on any
 * parsed model — `import Lib::*;` bound nothing, silently. Idempotent: an
 * import that already has a target is left alone.
 *
 * `fallback` is the caller's namespace of last resort (the library layer passes
 * `findLibraryType`); this module has none of its own, which is what keeps it
 * usable from inside a parse.
 *
 * @returns the number of imports newly bound.
 */
export function resolveImportTargets(
  model: Model,
  fallback?: (name: string) => ElementRecord | undefined,
): number {
  let bound = 0;
  model.transaction(() => {
    for (const el of model.all()) {
      if (el.attrs.isLibrary === true) continue;
      if (el.eClass !== 'NamespaceImport' && el.eClass !== 'MembershipImport') continue;
      if ((el.target ?? []).length > 0) continue;
      const raw = el.attrs.importedName;
      if (typeof raw !== 'string' || raw.trim() === '') continue;
      const recursive = /::\*\*\s*$/.test(raw);
      // `A::*::**` reaches what `A::**` does: the members of A, and theirs.
      const name = raw.replace(/(?:::\*+)+\s*$/, '').trim();
      if (name === '') continue;
      // An import names a NAMESPACE — a package is the usual answer, so the
      // type-candidate filter the typing resolver uses would reject exactly the
      // right hit. Only relationships are excluded.
      //
      // NO RAW CONTAINMENT FALLBACK HERE. It used to answer a qualified name by
      // containment when the walk above failed, which silently imported a
      // `private` member of the target namespace (`import A::Hidden;`) and
      // re-opened the SH1 boundary the walk now applies: `resolveFullName`'s
      // last step is the same root-anchored containment walk, WITH visibility.
      const target =
        resolveFullName(model, name, el.ownerId, {
          exclude: el.id,
          accept: (hit) => !isRelationship(hit.eClass),
        }) ?? fallback?.(name);
      if (!target || target.id === el.id) continue;
      model.update(el.id, {
        target: [target.id],
        ...(el.ownerId !== null && (el.source ?? []).length === 0 ? { source: [el.ownerId] } : {}),
      });
      if (recursive) model.setAttrs(el.id, { isRecursive: true });
      bound++;
    }
  });
  return bound;
}
