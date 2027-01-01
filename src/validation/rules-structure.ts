/**
 * Structure rules over multiplicities and bindings: `multiplicity-conformance`
 * and `binding-conformance`. Their own module, so they can be tested and
 * reviewed on their own; the registry in `rules.ts` lists them.
 *
 * Spec readings (SysML v2, `/tmp/ps3/spec/part1.txt`, verified by reading):
 *  - §7.6.3 Usages (lines ~3330-3362): a multiplicity is a range
 *    `[lowerBound..upperBound]` of natural numbers; a single bound is both
 *    bounds. A range whose lower bound exceeds its upper bound has no cardinality
 *    that satisfies it.
 *  - §7.6.1 (lines ~2836-2846): "A subsetting usage has a subset of the values of
 *    the subsetted usage"; its multiplicity may further constrain the subsetted
 *    one (the example subsets `wheels [4..8]` by features `[1..1]` and `[0..1]`,
 *    so a subsetting feature's LOWER bound may be below the superset's, and
 *    several subsetters' lower bounds add up). What cannot hold is an upper bound
 *    above the superset's: the subset can then hold more values than the set.
 *  - §7.6.3 (lines ~3350-3358): a usage that subsets or redefines inherits the
 *    constraints of the usage; the example `ref item redefines children[0]`
 *    narrows `children[0..numberOfChildren]`. A redefinition replaces the
 *    redefined feature in its owner, so it may only narrow: its range must lie
 *    within the redefined feature's (KerML: a redefining feature's multiplicity
 *    is a constraint on the same values).
 *  - §7.13.3 Bindings as Usages (lines ~5145-5175): a binding relates two
 *    features by `bind a = b`; §7.13.4 reads it as "the feature is equivalent to"
 *    the other, and the graphical notation (8.2.3.13, line ~13696) says "the
 *    usage-nodes at the ends of a binding-connection must be of compatible
 *    types". The text of 7.13.3 states no multiplicity equality; a binding whose
 *    ends declare multiplicities with no cardinality in common cannot hold, which
 *    is all that is flagged (differing but overlapping ranges are legal).
 *
 * Wave 2 (BD3, BD6-BD9, BD11) adds `subset-type-conformance`,
 * `disjoint-sum-exceeds`, `enum-value-not-member`, `value-multiplicity-mismatch`,
 * `specialization-kind-incompatible` and `unresolved-value-chain`; each carries its
 * own spec reading above its rule. All are WARNINGS.
 *
 * Both of the first two are WARNINGS (user ruling, to be promoted to errors later). Only bounds
 * written as natural-number literals are read; a bound that names a usage, an
 * inherited multiplicity, or an unresolved type gives no finding.
 */

import { isRelationship, statementSubject } from '@core/index';
import type { ElementId, ElementRecord, Model } from '@core/index';
import { findLibraryType, isUnimportedLibraryName, resolveDeclaredTypeName } from '../library/resolve';
import { conforms } from '../semantics/conformance';
import { definitionEndsOf, directedFeaturesOf, endPairs, conjugatedAlike, portConjugated } from '../semantics/port-conformance';
import { resolveQualifiedNameFull } from '../semantics';
import { childNamed, findTypeFeature, keywordFeatures, namedInContext, namesPayload, namesStatementLocal, resolveFullName, specialisesImplied } from '../semantics/bind';
import { evaluate, parseExpr } from '../semantics/expr';
import { configurationsSelecting, familyConfigurations, solveCutAny, variantGuard } from '../semantics/variability';
import type { ExprNode } from '../semantics/expr';
import { effectiveFeaturesWithLibrary } from '../semantics/featuring';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, isEnumeratedValue, redefinedBy, redefinedClosure } from '../semantics/inheritance';
import { DIRECT_SUPERTYPES, isKindOf } from '../semantics/metaclasses';
import { whereNamed } from '../text/where-named';
import type { Diagnostic, ValidationRule } from './types';

/** A feature's declared type element (a name in `attrs.type`/`typeRef`, else its FeatureTyping), `undefined` when absent or unresolved. */
function declaredTypeElementId(model: Model, featureId: ElementId): ElementId | undefined {
  const el = model.get(featureId);
  if (!el) return undefined;
  const raw = el.attrs.type ?? el.attrs.typeRef;
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name !== '') {
    const lib = findLibraryType(model, name);
    if (lib) return lib.id;
    const q = resolveQualifiedNameFull(model, name);
    if (q) return q.id;
  }
  for (const r of model.relationshipsFrom(featureId)) {
    if (r.eClass === 'FeatureTyping') {
      const t = r.target?.[0];
      if (t && model.has(t)) return t;
    }
  }
  return undefined;
}

/** A range `[lo, hi]`; `hi` is `Infinity` for `*`. */
interface Range {
  lo: number;
  hi: number;
}

/**
 * The range a feature's own `attrs.multiplicity` states, or `undefined` when it
 * states none or a bound is not a plain literal. `5` is `[5, 5]`, `*` is
 * `[0, *]` (§7.6.3), `1..*` and `2..4` are themselves.
 */
export function statedRange(el: ElementRecord): Range | undefined {
  const m = el.attrs.multiplicity;
  if (typeof m !== 'string') return undefined;
  const parts = m.replace(/^\[|\]$/g, '').split('..').map((x) => x.trim());
  const bound = (s: string): number | undefined => (s === '*' ? Infinity : /^\d+$/.test(s) ? Number(s) : undefined);
  if (parts.length === 1) {
    const b = bound(parts[0]!);
    if (b === undefined) return undefined;
    return b === Infinity ? { lo: 0, hi: Infinity } : { lo: b, hi: b };
  }
  if (parts.length !== 2) return undefined;
  const lo = bound(parts[0]!);
  const hi = bound(parts[1]!);
  if (lo === undefined || hi === undefined || lo === Infinity) return undefined;
  return { lo, hi };
}

/**
 * The range already computed for an element in one rule run: a `Range`, `undefined` (nothing is stated on any
 * reachable redefinition path), or `null` (a path states a range this reader cannot read, or the path is a cycle).
 */
type EffectiveRangeMemo = Map<ElementId, Range | undefined | null>;

/**
 * The multiplicity a feature EFFECTIVELY has (§7.6.3, lines ~3350-3366: a usage with no multiplicity of its own
 * inherits the multiplicity constraints of the usage it redefines): the range the feature itself states, else the
 * intersection of the ranges it inherits through its `:>>` redefinitions (so the answer cannot depend on the order
 * the redefined names are written). `undefined` when no readable range is stated in the chain; `null` when some
 * feature in it states a range this reader cannot read (`[n]`, `[0..k]`): that range is the feature's multiplicity,
 * a later redefinition does not replace it, and the caller stays silent rather than inventing a count.
 *
 * This is deliberately not `effectiveMultiplicityOf` (src/semantics/defining-equation.ts): that helper refuses to
 * guess a redefinition-inherited multiplicity, while this rule must read one to report a finding.
 *
 * `memo` is the answer already computed for an element during ONE call of the rule: a redefinition lattice reaches
 * its shared ancestors on every path, so the walk is exponential without it (2^depth paths per valued feature), and
 * the rule runs on every edit (the editor's and `sysml-check`'s synchronous `checkText`). The answer does not depend
 * on the caller's `seen`: a miss is either `undefined` (nothing stated on any reachable path), a `Range` (every
 * reachable path that states one states that range), or `null` (a cycle, or a stated-but-unreadable range), and a
 * node that recursed into itself sees itself in `seen` and is `null` on a fresh walk too. `seen` stays only to
 * answer an id that is still in progress; the answer is memoised once it is known.
 */
function effectiveRangeOf(
  model: Model,
  el: ElementRecord,
  seen: ReadonlySet<ElementId>,
  memo: EffectiveRangeMemo,
): Range | undefined | null {
  if (memo.has(el.id)) return memo.get(el.id);
  if (el.attrs.multiplicity !== undefined) {
    const stated = statedRange(el) ?? null;
    memo.set(el.id, stated);
    return stated;
  }
  if (seen.has(el.id)) return null; // a redefinition cycle declares no readable range; do not memoise it under this path
  const next = new Set(seen).add(el.id);
  let acc: Range | undefined;
  let undecided = false;
  for (const rel of model.relationshipsFrom(el.id)) {
    if (rel.eClass !== 'Redefinition') continue;
    for (const targetId of rel.target ?? []) {
      const target = model.get(targetId);
      if (!target || target.id === el.id) continue;
      const inherited = effectiveRangeOf(model, target, next, memo);
      if (inherited === undefined) continue;
      if (inherited === null) {
        undecided = true;
        continue;
      }
      // Redefinitions constrain the same values, so the feature has to fit every one of them.
      acc = acc === undefined ? inherited : { lo: Math.max(acc.lo, inherited.lo), hi: Math.min(acc.hi, inherited.hi) };
    }
  }
  const range = undecided ? null : acc;
  memo.set(el.id, range);
  return range;
}

/** {@link effectiveRangeOf} collapsed for the rule: `undefined` whenever no readable range is decided. */
function effectiveRange(model: Model, el: ElementRecord, memo: EffectiveRangeMemo): Range | undefined {
  const range = effectiveRangeOf(model, el, new Set(), memo);
  return range === null ? undefined : range;
}

/** The owned usage kinds §7.6.3 gives the implicit `[1..1]` to (the same set `effectiveMultiplicityOf` reads). */
const IMPLICIT_ONE_KINDS: ReadonlySet<string> = new Set(['AttributeUsage', 'PartUsage', 'PortUsage', 'ItemUsage']);

/** Has the usage the `[1..1]` that §7.6.3 declares for one that writes none, owned by a type, subsetting and redefining nothing? */
function implicitlyOne(model: Model, el: ElementRecord): boolean {
  if (el.attrs.multiplicity !== undefined || !IMPLICIT_ONE_KINDS.has(el.eClass) || el.ownerId === null) return false;
  const owner = model.get(el.ownerId);
  if (!owner || (!isKindOf(owner.eClass, 'Definition') && !isKindOf(owner.eClass, 'Usage'))) return false;
  if (isKindOf(owner.eClass, 'MetadataUsage') || isKindOf(owner.eClass, 'MetadataDefinition')) return false; // a body's features are the metadata definition's (§7.27.2)
  if (el.attrs.specializes !== undefined || el.attrs.redefines !== undefined || el.attrs.references !== undefined) return false; // one that did not resolve
  return !model.relationshipsFrom(el.id).some((r) => r.eClass === 'Subsetting' || r.eClass === 'ReferenceSubsetting' || r.eClass === 'Redefinition');
}

/**
 * The multiplicity a usage is held to: the one it states or redefines, else the `[1..1]` it, or the usage it redefines,
 * is implicitly declared with. A `part f : D;` redefined as `[0]`, or bound to a `[3..4]`, went unremarked without it.
 */
function heldRange(model: Model, el: ElementRecord, memo: EffectiveRangeMemo): { range: Range; implicit: boolean } | undefined {
  const range = effectiveRangeOf(model, el, new Set(), memo);
  if (range === null) return undefined;
  if (range !== undefined) return { range, implicit: false };
  const one = implicitlyOne(model, el) || redefinedClosure(model, el).some((g) => g.attrs.isLibrary !== true && implicitlyOne(model, g));
  return one ? { range: { lo: 1, hi: 1 }, implicit: true } : undefined;
}

function show(r: Range): string {
  const hi = r.hi === Infinity ? '*' : String(r.hi);
  return r.lo === r.hi ? `[${hi}]` : `[${r.lo}..${hi}]`;
}

export function qualifiedLabel(model: Model, el: ElementRecord): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur: ElementRecord | undefined = el;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.declaredName ?? cur.declaredShortName ?? `«${cur.eClass}»`);
    cur = cur.ownerId !== null ? model.get(cur.ownerId) : undefined;
  }
  return parts.join('::');
}

/** The name a redefining feature goes by: its own, else the one it redefines. */
function featureLabel(model: Model, el: ElementRecord): string {
  if (el.declaredName ?? el.declaredShortName) return qualifiedLabel(model, el);
  const red = model.relationshipsFrom(el.id).find((r) => r.eClass === 'Redefinition');
  const t = red?.target?.[0] ? model.get(red.target[0]) : undefined;
  const owner = el.ownerId !== null ? model.get(el.ownerId) : undefined;
  return `${owner ? qualifiedLabel(model, owner) + '::' : ''}${t?.declaredName ?? `«${el.eClass}»`}`;
}

export const multiplicityConformance: ValidationRule = {
  id: 'multiplicity-conformance',
  description: 'A multiplicity with lower above upper, a subsetting feature above its superset, or a redefinition that widens.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const memo: EffectiveRangeMemo = new Map();
    const out: Diagnostic[] = [];
    const mk = (message: string, elementId: ElementId): void => {
      out.push({ id: `multiplicity-conformance#${n++}`, ruleId: 'multiplicity-conformance', severity: 'warning', message, elementId });
    };
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
      const own = statedRange(el);
      if (own && own.lo > own.hi) {
        mk(`${featureLabel(model, el)} declares multiplicity ${show(own)}, whose lower bound is above its upper bound: no number of values satisfies it (§7.6.3).`, el.id);
      }
    }
    for (const rel of model.userAll()) {
      if (rel.attrs.isLibrary === true) continue;
      // `part y [3] ::> a` is a subsetting too (§7.6.5); an end's is judged as the connection's (`connector-end-multiplicity`).
      const refSub = rel.eClass === 'ReferenceSubsetting' && model.get(rel.source?.[0] ?? '')?.attrs.isEnd !== true;
      if (rel.eClass !== 'Subsetting' && rel.eClass !== 'Redefinition' && !refSub) continue;
      const subId = rel.source?.[0];
      const superId = rel.target?.[0];
      if (!subId || !superId) continue;
      const sub = model.get(subId);
      const sup = model.get(superId);
      if (!sub || !sup || sub.attrs.implicit === true) continue;
      const a = statedRange(sub);
      const held = a && heldRange(model, sup, memo);
      if (!a || !held) continue;
      const b = held.range;
      const said = `${show(b)}${held.implicit ? ', which it has by default (§7.6.3),' : ''}`;
      if (a.lo > a.hi || b.lo > b.hi) continue;
      if (rel.eClass !== 'Redefinition') {
        if (a.hi > b.hi) {
          mk(`${featureLabel(model, sub)} ${show(a)} subsets ${qualifiedLabel(model, sup)} ${said}, but its upper bound is above the subsetted feature's: a subset of the values cannot have more of them (§7.6.1).`, sub.id);
        }
      } else if (a.hi > b.hi || a.lo < b.lo) {
        mk(`${featureLabel(model, sub)} ${show(a)} redefines ${qualifiedLabel(model, sup)} ${said} and widens its bounds: a redefinition may only narrow the multiplicity of the feature it redefines (§7.6.3).`, sub.id);
      }
    }
    return out;
  },
};

/** The type a feature is declared with, else the one its prototype is (an implicit per-usage copy carries none). */
function typeOf(model: Model, id: ElementId): ElementId | undefined {
  const own = declaredTypeElementId(model, id);
  if (own) return own;
  for (const g of generalizationsOf(model, id)) {
    if (g.eClass.endsWith('Definition')) continue;
    const t = declaredTypeElementId(model, g.id);
    if (t) return t;
  }
  return undefined;
}

/** The multiplicity a feature states, else its prototype's (the redefined feature the end copy stands for). */
function rangeOf(model: Model, el: ElementRecord): Range | undefined {
  const own = statedRange(el);
  if (own) return own;
  if (el.attrs.implicit !== true) return undefined;
  for (const g of generalizationsOf(model, el.id)) {
    if (g.eClass.endsWith('Definition')) continue;
    const r = statedRange(g);
    if (r) return r;
  }
  return undefined;
}

export const bindingConformance: ValidationRule = {
  id: 'binding-conformance',
  description: 'The ends of a binding have types that do not conform either way, or multiplicities with no cardinality in common.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const memo: EffectiveRangeMemo = new Map();
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.eClass !== 'BindingConnectorAsUsage' || el.attrs.staleEnd === true) continue;
      const aId = el.source?.[0];
      const bId = el.target?.[0];
      const a = aId ? model.get(aId) : undefined;
      const b = bId ? model.get(bId) : undefined;
      if (!a || !b) continue;
      const mk = (message: string): void => {
        out.push({ id: `binding-conformance#${n++}`, ruleId: 'binding-conformance', severity: 'warning', message, elementId: el.id });
      };
      const ta = typeOf(model, a.id);
      const tb = typeOf(model, b.id);
      if (ta && tb && !conforms(model, ta, tb) && !conforms(model, tb, ta)) {
        mk(
          `Binding ${qualifiedLabel(model, el)} relates ${qualifiedLabel(model, a)} : ${model.get(ta)?.declaredName ?? ta} to ${qualifiedLabel(model, b)} : ${model.get(tb)?.declaredName ?? tb}, and neither type specialises the other: a binding makes its two features equivalent, so their types must be compatible (§7.13.3, §8.2.3.13).`,
        );
      } else if (ta && tb && a.eClass === 'PortUsage' && b.eClass === 'PortUsage' && !conjugatedAlike(model, a.id, b.id)) {
        // `bind q = inner.p` with `q : ~P`, `p : P`: a conjugated port definition specialises nothing (KerML disallows an
        // ownedSpecialization on a conjugated type, §8.3.12), so ~P and P do not conform either way.
        const [c, plain] = portConjugated(model, a.id) ? [a, b] : [b, a];
        mk(
          `Binding ${qualifiedLabel(model, el)} relates the conjugated port ${qualifiedLabel(model, c)} : ~${model.get(typeOf(model, c.id)!)?.declaredName ?? ''} to ${qualifiedLabel(model, plain)} : ${model.get(typeOf(model, plain.id)!)?.declaredName ?? ''}; a conjugated port definition does not specialise the original, so the two do not conform and the binding cannot make them equivalent (§7.12.3, §7.13.3). A delegating binding joins ports of the same conjugation.`,
        );
      }
      const ra = rangeOf(model, a) ?? heldRange(model, a, memo)?.range;
      const rb = rangeOf(model, b) ?? heldRange(model, b, memo)?.range;
      if (ra && rb && ra.lo <= ra.hi && rb.lo <= rb.hi && (ra.hi < rb.lo || rb.hi < ra.lo)) {
        mk(
          `Binding ${qualifiedLabel(model, el)} relates ${qualifiedLabel(model, a)} ${show(ra)} to ${qualifiedLabel(model, b)} ${show(rb)}: the two multiplicities have no cardinality in common, so the binding cannot hold (§7.13.3).`,
        );
      }
    }
    return out;
  },
};


/** Every type a feature declares: its `:` name and each FeatureTyping, resolved ones only. */
function allDeclaredTypes(model: Model, featureId: ElementId): ElementId[] {
  const out: ElementId[] = [];
  const first = declaredTypeElementId(model, featureId);
  if (first) out.push(first);
  for (const r of model.relationshipsFrom(featureId)) {
    if (r.eClass !== 'FeatureTyping') continue;
    const t = r.target?.[0];
    if (t && model.has(t) && !out.includes(t)) out.push(t);
  }
  return out;
}

export const isUserElement = (el: ElementRecord): boolean => el.attrs.isLibrary !== true && el.attrs.implicit !== true;

/**
 * BD3 `subset-type-conformance`.
 *
 * Spec (§7.6.1, lines ~2836-2846): "A subsetting usage has a subset of the values
 * of the subsetted usage". Every value of the subsetter is then a value of the
 * subsetted usage, so the subsetter's type must be the subsetted usage's type or
 * a specialisation of it (§7.6.3: a usage that subsets inherits the subsetted
 * usage's constraints, its typing among them). `part b : B subsets a` over
 * `part a : A` with neither of A, B specialising the other has values that are
 * not values of `a`. A subsetter's types are those it declares and those of the
 * features it redefines (a redefinition has the redefined feature's typing, §7.6.3);
 * one that only inherits a type through the subsetting has it by the subsetting
 * itself. It is judged only when it has some type and none conforms; a type that
 * does not resolve gives no finding.
 * Redefinitions are `redefinition-conformance`'s.
 */
export const subsetTypeConformance: ValidationRule = {
  id: 'subset-type-conformance',
  description: "A subsetting feature's declared type does not conform to the subsetted feature's type.",
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const rel of model.userAll()) {
      if (rel.eClass !== 'Subsetting' || rel.attrs.isLibrary === true) continue;
      const subId = rel.source?.[0];
      const superId = rel.target?.[0];
      if (!subId || !superId || subId === superId) continue;
      const sub = model.get(subId);
      const sup = model.get(superId);
      if (!sub || !sup || !isUserElement(sub)) continue;
      const subTypes = allDeclaredTypes(model, subId);
      // A redefining feature has the typing of the feature it redefines (`part c redefines x subsets a`, `x : B`).
      const seen = new Set<ElementId>([subId]);
      const queue = [subId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const r of model.relationshipsFrom(cur)) {
          const t = r.eClass === 'Redefinition' ? r.target?.[0] : undefined;
          if (!t || seen.has(t) || !model.has(t) || t === superId) continue;
          seen.add(t);
          queue.push(t);
          for (const ty of allDeclaredTypes(model, t)) if (!subTypes.includes(ty)) subTypes.push(ty);
        }
      }
      const supType = typeOf(model, superId);
      if (subTypes.length === 0 || !supType) continue;
      if (subTypes.some((t) => conforms(model, t, supType))) continue;
      // A type MORE general than the subsetted one (`part :>> engine :> engine::e4`, `engine : Engine`, `e4 : E4 :>
      // Engine`) is not in conflict: the feature is typed by both, and the subsetting already narrows its values to E4
      // (§7.6.1, "may further constrain"). Only a type disjoint from it — neither specialising the other — is.
      if (subTypes.some((t) => conforms(model, supType, t))) continue;
      // Every item definition is an Item without saying so (checkItemDefinitionSpecialization), one of the library's too.
      if (model.qualifiedName(supType) === 'Items::Item' && subTypes.some((t) => isKindOf(model.get(t)?.eClass ?? '', 'ItemDefinition'))) continue;
      // So is every definition of a kind one of the library type its kind has: `verification t : V :> verificationCases;`.
      // Anything, and what a semantic keyword (`#role part def Boss`, or `#role` on the subsetting usage itself) makes the type.
      if (subTypes.some((t) => specialisesImplied(model, t, supType))) continue;
      if (keywordFeatures(model, subId).some((k) => specialisesImplied(model, k.id, supType))) continue;
      const name = (id: ElementId): string => model.get(id)?.declaredName ?? id;
      const things = [...subTypes, supType].every((t) => isKindOf(model.get(t)?.eClass ?? '', 'OccurrenceDefinition'));
      out.push({
        id: `subset-type-conformance#${n++}`,
        ruleId: 'subset-type-conformance',
        // One occurrence may be of two definitions neither of which knows the other (KerML §7.3.2.1), as the standard's own causes
        // are situations: legal, and said as such.
        severity: 'warning',
        message: `${featureLabel(model, sub)} : ${subTypes.map(name).join(', ')} subsets ${effectiveQualifiedName(model, sup.id)} : ${name(supType)}, and neither type specialises the other: ` +
          (things ? 'each of its values is both (§7.6.1), which is legal, and rarely meant.' : `a subset of the values must be values of the subsetted feature's type (§7.6.1).`),
        elementId: sub.id,
      });
    }
    return out;
  },
};

/** Can two guards hold in one configuration? Not when they name two different variants of the one variation point (a sibling pair: one is chosen, §8.4.2.3). */
function guardsCompatible(a: ElementRecord[], b: ElementRecord[]): boolean {
  return !a.some((x) => b.some((y) => x.id !== y.id && x.ownerId === y.ownerId));
}

/** The most search nodes the heaviest-clique search may visit for one superset before it is reported as not searched. */
const CLIQUE_NODE_BUDGET = 500_000;

/**
 * BD6 `disjoint-sum-exceeds`.
 *
 * Spec: §7.6.1 (lines ~2836-2846) a subsetting feature holds a subset of the
 * values of the subsetted one; KerML `disjoint a from b` (the Disjoining
 * relationship, textual `disjoint a from b;`) says the two share no value. Where
 * features that pairwise disjoint from each other all subset one feature, each
 * holds at least its own lower bound of values, none of them shared, so the
 * lower bounds add up inside the superset: the sum must not exceed the
 * superset's upper bound. (`wheels [4]` with `front [3]` and `rear [3]` disjoint
 * from each other would need six.) Only bounds written as literals are read; a
 * superset that writes none is held to what it redefines, or to its implicit `[1..1]` (§7.6.3).
 *
 * Through variants (§7.6.1 variation, §8.4.2.3: exactly one variant of a variation
 * point is chosen): features that sit in different variants of one variation point are
 * never present together, so they are left out of one another's sum (the sum was
 * wrongly taken over alternatives before). A feature inside a variant exists only in
 * the configurations that select it: a sum that needs variants is reported as an
 * `info` naming them ("exceeds only when ... are selected"), because the
 * constraints of the family may exclude that selection. The V4 configuration enumeration (it reads the
 * family constraints) then decides: no valid configuration selects them → silent; every valid one does →
 * warning "in every valid configuration"; some → info "exceeds only in: ...". A cut enumeration or an
 * undecided family keeps the info reading, never a warning. When the enumeration is read, every valid
 * configuration is judged on its own: each disjoint clique among the features it keeps that exceeds is reported once,
 * with the configurations it exceeds in (warning only when every valid configuration has it). Past the V4 cap the exact
 * search `solveCutAny` decides the disjunction of every exceeding clique's selection (witness configuration; warning when no valid
 * configuration avoids it; unknown = old info reading), not per configuration. More than 14 candidates: every exceeding
 * clique is enumerated by branch and bound (node budget; abandoned = that configuration not checked), judged by the family reading above. A sum that needs no variant is the warning
 * and holds "in every configuration".
 */
export const disjointSumExceeds: ValidationRule = {
  id: 'disjoint-sum-exceeds',
  description: 'Features declared disjoint that subset one feature have lower bounds adding up above its upper bound, or something is of two disjoint types.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const disjoint = new Map<ElementId, Set<ElementId>>();
    for (const rel of model.userAll()) {
      if (rel.eClass !== 'Disjoining' || rel.attrs.isLibrary === true) continue;
      const a = rel.source?.[0];
      const b = rel.target?.[0];
      if (!a || !b || a === b) continue;
      for (const [x, y] of [[a, b], [b, a]] as const) {
        const set = disjoint.get(x) ?? new Set<ElementId>();
        set.add(y);
        disjoint.set(x, set);
      }
    }
    if (disjoint.size === 0) return out;
    // `part def D :> S, T;` or `part d : S, T;` with `disjoint S from T;`: the two types share no instance (KerML §7.3.2.5).
    for (const el of model.userAll()) {
      if (!isUserElement(el) || isRelationship(el.eClass) || el.attrs.implicit === true) continue;
      const general = [...new Set([...generalizationsOf(model, el.id).map((g) => g.id), ...allDeclaredTypes(model, el.id)])].filter((g) => disjoint.has(g) && isKindOf(model.get(g)?.eClass ?? '', 'Definition'));
      const pair = general.flatMap((a) => general.filter((b) => a < b && disjoint.get(a)!.has(b)).map((b) => [a, b] as const))[0];
      // Said once, where the two meet: not again on everything under it.
      if (!pair || generalizationsOf(model, el.id).some((g) => { const up = generalizationsOf(model, g.id).map((x) => x.id); return pair.every((p) => p === g.id || up.includes(p)); })) continue;
      const nm = (id: ElementId): string => model.get(id)?.declaredName ?? id;
      out.push({ id: `disjoint-sum-exceeds#${n++}`, ruleId: 'disjoint-sum-exceeds', severity: 'warning', message: `${qualifiedLabel(model, el)} is both ${nm(pair[0])} and ${nm(pair[1])}, which are declared disjoint: nothing can be (KerML disjoining).`, elementId: el.id });
    }
    const rangeMemo: EffectiveRangeMemo = new Map();
    const subsetters = new Map<ElementId, ElementId[]>();
    for (const rel of model.userAll()) {
      if (rel.eClass !== 'Subsetting' || rel.attrs.isLibrary === true) continue;
      const sub = rel.source?.[0];
      const sup = rel.target?.[0];
      if (!sub || !sup || !disjoint.has(sub)) continue;
      const list = subsetters.get(sup) ?? [];
      if (!list.includes(sub)) list.push(sub);
      subsetters.set(sup, list);
    }
    for (const [supId, subs] of subsetters) {
      const sup = model.get(supId);
      const hi = sup ? heldRange(model, sup, rangeMemo)?.range : undefined;
      if (!sup || !hi || hi.hi === Infinity || subs.length < 2) continue;
      const lowers = new Map<ElementId, number>();
      for (const s of subs) {
        const r = model.get(s) ? statedRange(model.get(s)!) : undefined;
        if (r && r.lo <= r.hi) lowers.set(s, r.lo);
      }
      // One that may be empty takes no part: a subset too many by itself is `multiplicity-conformance`'s finding.
      const cand = subs.filter((s) => (lowers.get(s) ?? 0) > 0);
      const guards = new Map<ElementId, ElementRecord[]>(cand.map((s) => [s, variantGuard(model, model.require(s))]));
      const supGuard = variantGuard(model, sup);
      const compat = (c: ElementId, s: ElementId): boolean => !!disjoint.get(c)?.has(s) && guardsCompatible(guards.get(c)!, guards.get(s)!) && guardsCompatible(supGuard, guards.get(s)!);
      // The heaviest set of pairwise-disjoint subsetters (a clique): exact branch and bound (a branch is cut when its
      // sum plus every lower bound still addable cannot beat the best), over the candidates `pool` (a configuration
      // keeps only the features whose variants it selects). Same visiting order as the plain search, so ties resolve alike.
      // Past NODE_BUDGET nodes the search is abandoned (`null`): not searched, nothing claimed.
      const heaviest = (pool: ElementId[]): { best: ElementId[]; bestSum: number } | null => {
        let best: ElementId[] = [];
        let bestSum = 0;
        let nodes = 0;
        let over = false;
        const search = (chosen: ElementId[], rest: ElementId[], sum: number): void => {
          if (over) return;
          if (++nodes > CLIQUE_NODE_BUDGET) {
            over = true;
            return;
          }
          if (sum > bestSum) {
            bestSum = sum;
            best = chosen;
          }
          const ext = rest.filter((s) => chosen.every((c) => compat(c, s)) && guardsCompatible(supGuard, guards.get(s)!));
          if (sum + ext.reduce((t, s) => t + lowers.get(s)!, 0) <= bestSum) return;
          ext.forEach((s, i) => search([...chosen, s], ext.slice(i + 1), sum + lowers.get(s)!));
        };
        search([], pool, 0);
        return over ? null : { best, bestSum };
      };
      /** Every maximal clique of `pool` whose lower bounds add up above the superset's upper bound. */
      const exceeding = (pool: ElementId[]): ElementId[][] => {
        const found: ElementId[][] = [];
        const grow = (chosen: ElementId[], rest: ElementId[], sum: number): void => {
          const ext = rest.filter((s) => chosen.every((c) => compat(c, s)) && guardsCompatible(supGuard, guards.get(s)!));
          if (ext.length === 0) {
            if (chosen.length >= 2 && sum > hi.hi) found.push(chosen);
            return;
          }
          ext.forEach((s, i) => grow([...chosen, s], ext.slice(i + 1), sum + lowers.get(s)!));
          // A clique that stops here is maximal only if no later candidate extends it; the loop above covers every ordered extension.
        };
        grow([], pool, 0);
        // Keep the maximal ones only (a subset of another found clique is not reported).
        return found.filter((c, i) => !found.some((d, j) => j !== i && c.every((x) => d.includes(x)) && (d.length > c.length || (d.length === c.length && j < i))));
      };
      /** Like `exceeding` with the branch and bound (a branch is cut when the sum plus every lower bound still addable cannot exceed) under the node budget; `null` past it. */
      const exceedingBounded = (pool: ElementId[]): ElementId[][] | null => {
        const found: ElementId[][] = [];
        let nodes = 0;
        let over = false;
        const grow = (chosen: ElementId[], rest: ElementId[], sum: number): void => {
          if (over) return;
          if (++nodes > CLIQUE_NODE_BUDGET) {
            over = true;
            return;
          }
          const ext = rest.filter((s) => chosen.every((c) => compat(c, s)) && guardsCompatible(supGuard, guards.get(s)!));
          if (sum + ext.reduce((t, s) => t + lowers.get(s)!, 0) <= hi.hi) return;
          if (ext.length === 0) {
            if (chosen.length >= 2 && sum > hi.hi) found.push(chosen);
            return;
          }
          ext.forEach((s, i) => grow([...chosen, s], ext.slice(i + 1), sum + lowers.get(s)!));
        };
        grow([], pool, 0);
        if (over) return null;
        return found.filter((c, i) => !found.some((d, j) => j !== i && c.every((x) => d.includes(x)) && (d.length > c.length || (d.length === c.length && j < i))));
      };
      const top = heaviest(cand);
      if (top === null) {
        out.push({
          id: `disjoint-sum-exceeds#${n++}`,
          ruleId: 'disjoint-sum-exceeds',
          severity: 'info',
          message: `${qualifiedLabel(model, sup)} ${show(hi)}: the search for disjoint subsetters whose lower bounds exceed its upper bound ran out of budget, so it is not checked (§7.6.1, KerML disjoining).`,
          elementId: supId,
        });
        continue;
      }
      const { best, bestSum } = top;
      if (best.length < 2 || bestSum <= hi.hi) continue;
      const describe = (clique: ElementId[]): string => clique.map((s) => `${featureLabel(model, model.require(s))} ${show({ lo: lowers.get(s)!, hi: statedRange(model.require(s))!.hi })}`).join(', ');
      const neededOf = (clique: ElementId[]): Map<ElementId, ElementRecord> => {
        const m = new Map<ElementId, ElementRecord>();
        for (const g of [...supGuard, ...clique.flatMap((s) => guards.get(s)!)]) m.set(g.id, g);
        return m;
      };
      /** The variant selections of every minimal exceeding clique (deduplicated); `null` past the search or count budget. */
      const exceedingSelections = (): string[][] | null => {
        const groups = new Map<string, string[]>();
        let nodes = 0;
        let over = false;
        const grow = (chosen: ElementId[], rest: ElementId[], sum: number): void => {
          if (over) return;
          if (++nodes > CLIQUE_NODE_BUDGET) {
            over = true;
            return;
          }
          if (chosen.length >= 2 && sum > hi.hi) {
            const ids = [...neededOf(chosen).keys()].sort();
            groups.set(ids.join('|'), ids);
            return;
          }
          const ext = rest.filter((s) => chosen.every((c) => compat(c, s)) && guardsCompatible(supGuard, guards.get(s)!));
          if (sum + ext.reduce((t, s) => t + lowers.get(s)!, 0) <= hi.hi) return;
          ext.forEach((s, i) => grow([...chosen, s], ext.slice(i + 1), sum + lowers.get(s)!));
        };
        grow([], cand, 0);
        return over ? null : [...groups.values()];
      };
      const allGuardIds = [...new Set([...supGuard, ...cand.flatMap((s) => guards.get(s)!)].map((g) => g.id))];
      const cfgs = allGuardIds.length > 0 ? familyConfigurations(model, allGuardIds) : null;
      if (cfgs !== null && cfgs.length > 0) {
        // Per valid configuration: every exceeding clique among the features that configuration keeps.
        const byClique = new Map<string, { clique: ElementId[]; where: string[][] }>();
        const unchecked: string[][] = [];
        for (const cfg of cfgs) {
          const keeps = (s: ElementId): boolean => guards.get(s)!.every((g) => cfg.kept.has(g.id));
          if (!supGuard.every((g) => cfg.kept.has(g.id))) continue;
          const pool = cand.filter(keeps);
          let found: ElementId[][];
          if (cand.length <= 14) found = exceeding(pool);
          else {
            // Past 14 candidates: every exceeding clique among the kept features, by branch and bound under the node budget.
            const all = exceedingBounded(pool);
            if (all === null) {
              unchecked.push(cfg.label);
              continue;
            }
            found = all;
          }
          for (const clique of found) {
            const key = [...clique].sort().join('|');
            const e = byClique.get(key) ?? { clique, where: [] };
            e.where.push(cfg.label);
            byClique.set(key, e);
          }
        }
        for (const { clique, where } of byClique.values()) {
          const every = where.length === cfgs.length;
          const when = every ? 'in every valid configuration' : where.length <= 10 ? `exceeds only in: ${where.map((c) => c.join(', ')).join('; ')}` : `exceeds in ${where.length} of ${cfgs.length} valid configurations`;
          const sum = clique.reduce((t, s) => t + lowers.get(s)!, 0);
          out.push({
            id: `disjoint-sum-exceeds#${n++}`,
            ruleId: 'disjoint-sum-exceeds',
            severity: every ? 'warning' : 'info',
            message: `${describe(clique)} are disjoint and subset ${qualifiedLabel(model, sup)} ${show(hi)}: their lower bounds add up to ${sum}, above its upper bound ${hi.hi}, so they cannot all hold (§7.6.1, KerML disjoining), ${when}.`,
            elementId: clique[0]!,
          });
        }
        if (unchecked.length > 0) {
          out.push({
            id: `disjoint-sum-exceeds#${n++}`,
            ruleId: 'disjoint-sum-exceeds',
            severity: 'info',
            message: `${qualifiedLabel(model, sup)} ${show(hi)}: the search for disjoint subsetters whose lower bounds exceed its upper bound ran out of budget in ${unchecked.length} of ${cfgs.length} valid configurations, so those are not checked (§7.6.1, KerML disjoining).`,
            elementId: supId,
          });
        }
        continue;
      }
      const names = describe(best);
      const needed = neededOf(best);
      let severity: 'warning' | 'info' = needed.size === 0 ? 'warning' : 'info';
      let when = needed.size === 0 ? 'in every configuration' : `only when ${[...needed.values()].map((v) => qualifiedLabel(model, v)).join(', ')} ${needed.size === 1 ? 'is' : 'are'} selected`;
      let note = needed.size === 0 ? '' : ' (the family constraints are not read here)';
      if (needed.size > 0) {
        // Cut or unread enumeration, or a family that does not hold every variant: the selection-only reading, never a warning.
        const fam = configurationsSelecting(model, [...needed.keys()]);
        if (fam === null) {
          // Enumeration cut at the cap: the exact search decides over EVERY exceeding clique (a disjunction of their
          // selections), so an excluded heaviest clique does not silence a lighter one that is valid.
          const groups = exceedingSelections();
          if (groups !== null) {
            const sol = groups.some((g) => g.length === 0) ? { witness: [] as string[], every: true } : solveCutAny(model, groups);
            if (sol === 'excluded') continue;
            if (sol !== null) {
              if (sol.every) {
                severity = 'warning';
                when = 'in every valid configuration';
                note = '';
              } else {
                when = `exceeds in at least one valid configuration: ${sol.witness.join(', ')}`;
                note = '';
              }
            }
          }
        }
        if (fam !== null && fam.total > 0) {
          if (fam.selecting.length === 0) continue;
          if (fam.selecting.length === fam.total) {
            severity = 'warning';
            when = 'in every valid configuration';
            note = '';
          } else if (fam.selecting.length <= 10) {
            when = `exceeds only in: ${fam.selecting.map((c) => c.join(', ')).join('; ')}`;
            note = '';
          }
        }
      }
      out.push({
        id: `disjoint-sum-exceeds#${n++}`,
        ruleId: 'disjoint-sum-exceeds',
        severity,
        message: `${names} are disjoint and subset ${qualifiedLabel(model, sup)} ${show(hi)}: their lower bounds add up to ${bestSum}, above its upper bound ${hi.hi}, so they cannot all hold (§7.6.1, KerML disjoining), ${when}${note}.`,
        elementId: best[0]!,
      });
    }
    return out;
  },
};

/** Is `f` an enumerated value: a usage the body of an enumeration definition declares (`enum red;`, or the keyword-less `red;`)? */
function isLiteral(model: Model, f: ElementRecord): boolean {
  const owner = f.ownerId !== null ? model.get(f.ownerId) : undefined;
  return owner?.eClass === 'EnumerationDefinition' && isKindOf(f.eClass, 'Usage');
}

/** Enumeration-literal names an enumeration definition has: its own and those it inherits. */
function literalsOf(model: Model, enumId: ElementId): Set<string> {
  const names = new Set<string>();
  for (const f of effectiveFeaturesWithLibrary(model, enumId)) {
    if (!isLiteral(model, f)) continue;
    const nm = effectiveNameOf(model, f);
    if (nm) names.add(nm);
  }
  return names;
}

/**
 * BD7 `enum-value-not-member`.
 *
 * Spec §7.8.2 (lines ~3782-3800): "An enumeration usage is restricted to only
 * the set of enumerated values specified in its definition"; an attribute usage
 * defined by an enumeration definition is "semantically restricted to take on
 * only the values allowed by its enumeration definition". A feature typed by an
 * enumeration definition and bound to `Color::blue`, when `Color` has no `blue`,
 * is bound to a value outside its type; so is one bound to a literal of ANOTHER
 * enumeration definition, or (where the enumeration definition specialises no
 * attribute definition, whose values the literals could stand for, §7.8.2) to a
 * number, Boolean or string literal. A plain name that does not resolve, or one
 * that resolves to something that is not an enumeration literal, gives no
 * finding (it may be a feature holding one).
 */
export const enumValueNotMember: ValidationRule = {
  id: 'enum-value-not-member',
  description: "A value bound to an enumeration-typed feature is not one of that enumeration definition's literals.",
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || el.attrs.value === undefined || !isKindOf(el.eClass, 'Usage')) continue;
      // `uncl : Level = 0;` in `enum def Level :> Natural` is a literal of it, and says which value it stands for (§7.8.2).
      if (el.ownerId !== null && model.get(el.ownerId)?.eClass === 'EnumerationDefinition') continue;
      // A redefinition with no type of its own (`attribute :>> c = Size::big`) has the redefined feature's (§7.6.3).
      const enumId = [el, ...redefinedClosure(model, el)]
        .map((f) => allDeclaredTypes(model, f.id).find((t) => model.get(t)?.eClass === 'EnumerationDefinition'))
        .find((t) => t !== undefined);
      if (!enumId) continue;
      const enumDef = model.require(enumId);
      const lits = literalsOf(model, enumId);
      const v = el.attrs.value;
      const mk = (what: string): void => {
        out.push({
          id: `enum-value-not-member#${n++}`,
          ruleId: 'enum-value-not-member',
          severity: 'warning',
          message: `${featureLabel(model, el)} : ${enumDef.declaredName ?? enumId} is bound to ${what}, which is not one of ${enumDef.declaredName ?? 'its enumeration'}'s literals (${[...lits].join(', ') || 'none'}): an enumeration-typed feature takes only its definition's values (§7.8.2).`,
          elementId: el.id,
        });
      };
      // What the enumeration narrows, a value type of the library among them (`enum def Bore :> ISQ::LengthValue { enum = 80 [mm]; }`).
      const generalsOfEnum = generalizationsOf(model, enumId).filter((g) => g.attrs.implicit !== true && !(g.attrs.isLibrary === true && /^Base::|^Attributes::/.test(model.qualifiedName(g.id) ?? '')));
      if (typeof v === 'number' || typeof v === 'boolean') {
        // Over a value type (`enum def Bore :> LengthValue { enum = 60 [mm]; enum = 80 [mm]; }`) the value is one the literals
        // stand for, asked only where each says its value and all in the unit used here.
        const stated = model.children(enumId).filter((c) => isLiteral(model, c));
        const others = stated.length > 0 && stated.every((c) => typeof c.attrs.value === typeof v && c.attrs.unit === el.attrs.unit && c.attrs.value !== v);
        if (generalsOfEnum.length === 0 || others) mk(`the literal ${String(el.attrs.valueText ?? v)}`);
        continue;
      }
      if (typeof v !== 'string') continue;
      const text = v.trim();
      if (/^"(?:[^"\\]|\\.)*"$/.test(text)) {
        if (generalsOfEnum.length === 0) mk(`the string ${text}`);
        continue;
      }
      if (!/^[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*$/.test(text)) continue;
      const hit = resolveFullName(model, text, el.ownerId, { exclude: el.id });
      if (hit) {
        if (!isLiteral(model, hit)) continue;
        const owner = hit.ownerId !== null ? model.get(hit.ownerId) : undefined;
        if (owner?.eClass === 'EnumerationDefinition' && owner.id !== enumId && !generalsOfEnum.some((g) => g.id === owner.id)) {
          mk(`${qualifiedLabel(model, hit)}, a literal of ${owner.declaredName ?? 'another enumeration'}`);
        }
        continue;
      }
      const segs = text.split('::');
      if (segs.length < 2) continue;
      const prefix = resolveFullName(model, segs.slice(0, -1).join('::'), el.ownerId);
      if (prefix?.id === enumId && !lits.has(segs[segs.length - 1]!)) mk(`${text}`);
    }
    return out;
  },
};

/**
 * Is `text` a single scalar expression over literals only (`2 * 3 + 1`, `-4`, `"a" + "b"`)? It is parsed and
 * evaluated by the existing evaluator; a name, call, conditional, list, range or anything it cannot evaluate is no.
 */
function literalArithmetic(text: string): boolean {
  if (text.includes(',') || text.includes('..')) return false;
  let node: ExprNode;
  try {
    node = parseExpr(text);
  } catch {
    return false;
  }
  const pure = (n: ExprNode): boolean => {
    switch (n.kind) {
      case 'num':
      case 'str':
      case 'bool':
        return true;
      case 'unary':
        return pure(n.operand);
      case 'binary':
        return pure(n.left) && pure(n.right);
      default:
        return false;
    }
  };
  if (!pure(node)) return false;
  const r = evaluate(node, () => undefined);
  return 'value' in r && r.value !== null && r.value !== undefined && !(typeof r.value === 'number' && !Number.isFinite(r.value));
}

/**
 * The features a written name or feature chain names, resolved from the owning namespace of the feature that writes
 * it: `x`, `P::x` or `q.p.values` (§7.6.6, lines ~3469-3475: the head resolves in the local namespace as usual, each
 * later segment is a feature of the one before). Only a usage is a value source; a name that does not resolve, or a
 * segment that is not a feature, gives `undefined`.
 */
function valueCountPath(model: Model, scope: ElementRecord, node: Extract<ExprNode, { kind: 'ref' }>): ElementRecord[] | undefined {
  const first = node.qualifier !== undefined ? `${node.qualifier}::${node.path[0]!}` : node.path[0]!;
  let cur: ElementRecord | undefined = resolveFullName(model, first, scope.ownerId, { exclude: scope.id });
  if (!cur || !isKindOf(cur.eClass, 'Usage') || cur.id === scope.id) return undefined;
  const path = [cur];
  for (const segment of node.path.slice(1)) {
    const next: ElementRecord | undefined = childNamed(model, cur.id, segment) ?? findTypeFeature(model, cur, segment);
    if (!next || !isKindOf(next.eClass, 'Usage')) return undefined;
    cur = next;
    path.push(cur);
  }
  return path;
}

/**
 * Is this segment of a feature chain exactly ONE value per value of the feature before it? A chain that spans a
 * feature with several values (`part p : F [2]`, then `p.values`) would need every segment's count multiplied; this
 * rule keeps such a chain undecided and silent instead of guessing. A segment that states no multiplicity takes the
 * implicit `[1..1]` of an attribute, item, part or port usage that owns no subsetting or redefinition (§7.6.3).
 */
function oneValueSegment(model: Model, el: ElementRecord, memo: EffectiveRangeMemo): boolean {
  const range = effectiveRange(model, el, memo);
  if (range) return range.lo === 1 && range.hi === 1;
  return implicitlyOne(model, el);
}

/**
 * The number of values an expression gives, where the evaluator's reading decides it: a literal is one value;
 * arithmetic whose every operand is one value is one value; a name or feature chain gives the values of the value
 * list the feature it names states (`=`, `:=`, or a `default`, which is one value), else the count of its effective
 * multiplicity when that is exactly `[n]`; a call of a calculation whose result states exactly `[n]` gives that many;
 * a parenthesised sequence is the sum of its parts. A chain through a feature that has more than one value is
 * undecided, and so is anything else (an unresolved name, a conditional, a range, an arrow): `undefined`.
 */
function decidedCount(model: Model, scope: ElementRecord, node: ExprNode, memo: EffectiveRangeMemo, depth = 0): number | undefined {
  if (depth > 6) return undefined;
  switch (node.kind) {
    case 'num':
    case 'str':
    case 'bool':
      return 1;
    case 'unary':
      return decidedCount(model, scope, node.operand, memo, depth + 1) === 1 ? 1 : undefined;
    case 'binary':
      return decidedCount(model, scope, node.left, memo, depth + 1) === 1 && decidedCount(model, scope, node.right, memo, depth + 1) === 1 ? 1 : undefined;
    case 'ref': {
      const path = valueCountPath(model, scope, node);
      if (!path) return undefined;
      // Every segment but the last has to stand for exactly one value, or the chain's count is undecided.
      for (const segment of path.slice(0, -1)) if (!oneValueSegment(model, segment, memo)) return undefined;
      const leaf = path[path.length - 1]!;
      const range = effectiveRange(model, leaf, memo);
      const exact = range && range.lo === range.hi ? range.lo : undefined;
      // A `default` can be overridden, so the feature's multiplicity says more than its list: an exact one decides, a
      // ranged one leaves the count open, and only a feature that states none is read from the default.
      if (leaf.attrs.defaultValue === true && range) return exact;
      // Otherwise the value list the named feature states decides the count; its effective multiplicity is the fallback.
      const stated = valueCount(model, leaf, memo, depth + 1);
      return stated?.exact ? stated.count : exact;
    }
    case 'call': {
      const fn = resolveFullName(model, node.name, scope.ownerId, { exclude: scope.id });
      if (!fn || (fn.eClass !== 'CalculationDefinition' && fn.eClass !== 'CalculationUsage')) return undefined;
      const results = model.children(fn.id).filter((c) => isKindOf(c.eClass, 'Usage') && (c.attrs.featureRole === 'return' || c.attrs.direction === 'return' || c.attrs.isResult === true));
      if (results.length !== 1) return undefined;
      const range = statedRange(results[0]!);
      return range && range.lo === range.hi ? range.lo : undefined;
    }
    default:
      return undefined;
  }
}

/** The decided count of a text that parses as one expression, or `undefined`. */
function decidedCountOfText(model: Model, el: ElementRecord, text: string, memo: EffectiveRangeMemo, depth: number): number | undefined {
  let node: ExprNode;
  try {
    node = parseExpr(text);
  } catch {
    return undefined;
  }
  return decidedCount(model, el, node, memo, depth);
}

/**
 * The values a written value expression gives: `count` and `exact`, or `undefined` when the reading cannot decide how
 * many. An empty list `()` gives none; a literal or arithmetic over literals gives one; a name, a chain, a call or
 * a parenthesised list gives what {@link decidedCount} decides. Anything else is undecided. A `default` is counted
 * like any other value: `default (1.0, 2.0)` supplies two.
 *
 * Memoised per rule run: without it a chain of value lists that each name the next several times costs (list
 * length)^depth. The depth is part of the key because the recursion cap makes the answer depend on it.
 */
function valueCount(model: Model, el: ElementRecord, memo: EffectiveRangeMemo, rdepth = 0): ValueCount {
  let counts = VALUE_COUNTS.get(memo);
  if (!counts) VALUE_COUNTS.set(memo, (counts = new Map()));
  const key = `${rdepth} ${el.id}`;
  if (!counts.has(key)) counts.set(key, countValues(model, el, memo, rdepth));
  return counts.get(key);
}

type ValueCount = { count: number; exact: boolean } | undefined;

/** The counts of one rule run, dropped with that run's range memo. */
const VALUE_COUNTS = new WeakMap<EffectiveRangeMemo, Map<string, ValueCount>>();

/** The reading {@link valueCount} memoises. */
function countValues(model: Model, el: ElementRecord, memo: EffectiveRangeMemo, rdepth: number): ValueCount {
  const v = el.attrs.value;
  if (typeof v === 'number' || typeof v === 'boolean') return { count: 1, exact: true };
  if (typeof v !== 'string') return undefined;
  const text = v.trim();
  // An empty parenthesised list states no values at all.
  if (/^\(\s*\)$/.test(text)) return { count: 0, exact: true };
  const literal = (t: string): boolean => /^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(t) || /^"(?:[^"\\]|\\.)*"$/.test(t) || t === 'true' || t === 'false';
  if (literal(text) || literalArithmetic(text)) return { count: 1, exact: true };
  if (!text.startsWith('(') && !text.includes(',') && !text.includes('..')) {
    const d = decidedCountOfText(model, el, text, memo, rdepth);
    return d === undefined ? undefined : { count: d, exact: true };
  }
  if (!text.startsWith('(') || !text.endsWith(')')) return undefined;
  // Split at top-level commas; give up on a text where the first `(` does not close at the end.
  const parts: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      cur += c;
      if (c === '\\') cur += text[++i] ?? '';
      else if (c === '"') quote = false;
      continue;
    }
    if (c === '"') quote = true;
    if (c === '(' || c === '[' || c === '{') {
      depth++;
      if (depth === 1) continue;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        if (i !== text.length - 1) return undefined;
        continue;
      }
    } else if (c === ',' && depth === 1) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (depth !== 0 || quote) return undefined;
  parts.push(cur.trim());
  if (parts.some((p) => p === '' || p.includes('..'))) return undefined;
  // `(a, b)` is a sequence; `(a)` alone is a parenthesised expression, which may itself stand for many values.
  const decided = parts.map((p) => (literal(p) || literalArithmetic(p) ? 1 : decidedCountOfText(model, el, p, memo, rdepth)));
  if (parts.length === 1) return decided[0] === undefined ? undefined : { count: decided[0], exact: true };
  if (decided.every((d) => d !== undefined)) return { count: decided.reduce((a, b) => a! + b!, 0)!, exact: true };
  return { count: parts.length, exact: false };
}

/**
 * BD8 `value-multiplicity-mismatch`.
 *
 * Spec §7.13.4 (lines ~5173-5215): a feature value relationship, bound
 * (`=`) or default, relates a usage to a value expression whose result provides
 * the values of the feature, and implies a binding between them (§7.13.3, the
 * two are equivalent); §7.6.3 (lines ~3330-3362): the multiplicity of a usage is
 * the number of values it has. A feature whose upper bound is 1 (`[1]`,
 * `[0..1]`) given a list of several values holds more than it may; a feature
 * bound (not given a default or initial value) to a literal, or to a list of
 * literals, whose lower bound exceeds the number of values written has fewer.
 * The multiplicity compared is the feature's EFFECTIVE one (§7.6.3, lines
 * ~3350-3366: a usage with no multiplicity of its own inherits the constraints
 * of the usage it redefines, so `attribute a : Real :>> r` over `r [2]` is read
 * as `[2]`). The count is read from the value list the model states: a literal,
 * a parenthesised list's item count, a name or feature chain's resolved `=`/`:=`
 * value list (else its exact effective multiplicity), a call of a calculation
 * with an exact result multiplicity, and arithmetic over single values. A name
 * of a defaulted feature reads that feature's multiplicity first, since the
 * default can be overridden; an empty list `()` states none. A
 * value whose count cannot be decided gives no finding, and neither does a chain
 * through a feature that has more than one value, or a multiplicity that is
 * stated but not a plain literal range (`[n]`, `[0..k]`). Arithmetic over
 * literals alone (`2 * 3 + 1`) evaluates to one scalar and is read as a single
 * value.
 */
export const valueMultiplicityMismatch: ValidationRule = {
  id: 'value-multiplicity-mismatch',
  description: 'A feature bound to more values than its upper bound, or to fewer literal values than its lower bound.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    // One memo for the whole run: a redefinition lattice is walked once, not once per valued feature and chain segment.
    const memo: EffectiveRangeMemo = new Map();
    for (const el of model.userAll()) {
      if (!isUserElement(el) || el.attrs.value === undefined || !isKindOf(el.eClass, 'Usage')) continue;
      const held = heldRange(model, el, memo);
      // `(1.0, 2.0, 3.0) [m]` is one vector quantity: `[` takes the numbers and the unit and gives one value.
      if (typeof el.attrs.unit === 'string' && (held?.implicit === true || held?.range.hi === 1)) continue;
      const range = held?.range;
      const vc = valueCount(model, el, memo);
      if (!range || !vc || range.lo > range.hi) continue;
      const bound = el.attrs.defaultValue !== true && el.attrs.initialValue !== true;
      let why: string | undefined;
      if (vc.count > range.hi) {
        why = `${vc.count} values, above its upper bound`;
      } else if (bound && vc.exact && vc.count < range.lo) {
        why = `${vc.count} value${vc.count === 1 ? '' : 's'}, below its lower bound`;
      }
      if (!why) continue;
      const declared = statedRange(el);
      out.push({
        id: `value-multiplicity-mismatch#${n++}`,
        ruleId: 'value-multiplicity-mismatch',
        severity: 'warning',
        message: `${featureLabel(model, el)} ${declared ? `declares multiplicity ${show(range)}` : held!.implicit ? `writes no multiplicity, so it has ${show(range)} (§7.6.3),` : `inherits the effective multiplicity ${show(range)} from what it redefines`} but its value gives ${why}: a feature value provides the values of the feature, so their number must fit its multiplicity (§7.13.4, §7.6.3).`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/**
 * BD9 `specialization-kind-incompatible`.
 *
 * Spec §7.6.2 / §7.7.2 (line ~3665: "An attribute definition may only specialize
 * other attribute definitions (including enumeration definitions) or KerML data
 * types"), §7.8.2 (line ~3790: an enumeration definition must not subclassify
 * another enumeration definition) and the metaclass hierarchy of §8.3 (mirrored
 * by `DIRECT_SUPERTYPES`): a definition subclassifies one of its own line of
 * metaclasses. The legal pairs, specific : general, are those where one
 * metaclass is the other or a subtype of the other:
 *   - attribute def / enum def with attribute def / enum def only (never an
 *     occurrence-side definition: item, part, port, connection, action, state,
 *     calculation, constraint, requirement, case, view, metadata ...);
 *   - the occurrence side: item def with item, part, occurrence, metadata def;
 *     part def with part, item, occurrence, connection, interface, allocation,
 *     flow, view, rendering def; port def with port, occurrence (and its
 *     conjugate); action def with action, state, calculation, constraint,
 *     requirement, case, occurrence; and so on up and down each chain;
 *   - never across chains: `item def :> attribute def`, `part def :> port def`,
 *     `part def :> action def`, `port def :> item def`.
 * `enum def :> enum def` is the one same-kind pair that is not legal.
 * Both ends must be definitions of a known metaclass; implicit and library
 * specialisations are not read.
 *
 * Usage level (§7.6.3, line ~3300, and §8.3: every usage kind must subset its own base
 * usage, "A PartUsage must subset, directly or indirectly, the base PartUsage parts"): a
 * usage that subsets, redefines or reference-subsets another follows the same line of
 * metaclasses, so `attribute x :> p` over a part usage, or `part q :> port r`, are
 * flagged. A `ref` usage and the bare `Usage` metaclass stand for any kind and are not read.
 */
export const specializationKindIncompatible: ValidationRule = {
  id: 'specialization-kind-incompatible',
  description: 'A definition specialises a definition of an incompatible kind (item def :> attribute def, part def :> port def, enum def :> enum def).',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const rel of model.userAll()) {
      const usageLevel = rel.eClass === 'Subsetting' || rel.eClass === 'Redefinition' || rel.eClass === 'ReferenceSubsetting';
      if ((rel.eClass !== 'Subclassification' && !usageLevel) || rel.attrs.isLibrary === true || rel.attrs.implicit === true) continue;
      const subId = rel.source?.[0];
      const supId = rel.target?.[0];
      const sub = subId ? model.get(subId) : undefined;
      const sup = supId ? model.get(supId) : undefined;
      if (!sub || !sup || !isUserElement(sub) || sub.id === sup.id) continue;
      // An actor or a stakeholder is a part usage (§7.21.3), held as a clause here; and `perform`, `exhibit` and `include`
      // name any action, state or use case, a case among the actions (§7.17.6, §7.18.4, §7.25).
      if ([sub, sup].some((e) => e.attrs.requirementRole === 'actor' || e.attrs.requirementRole === 'stakeholder')) continue;
      if (rel.eClass === 'ReferenceSubsetting' && sub.eClass === 'PerformActionUsage' && isKindOf(sup.eClass, 'ActionUsage')) continue;
      // A usage-level pair reads only the specific usage kinds: a reference usage (`ref x`) or the bare `Usage` may stand for any.
      const known = (e: ElementRecord): boolean =>
        usageLevel
          ? e.eClass.endsWith('Usage') && e.eClass in DIRECT_SUPERTYPES && e.eClass !== 'ReferenceUsage' && e.eClass !== 'Usage'
          : e.eClass.endsWith('Definition') && e.eClass in DIRECT_SUPERTYPES;
      if (!known(sub) || !known(sup)) continue;
      let why: string | undefined;
      if (!usageLevel && sub.eClass === 'EnumerationDefinition' && sup.eClass === 'EnumerationDefinition') {
        why = 'an enumeration definition must not specialise another enumeration definition: its literals would add to the values the general allows (§7.8.2)';
      } else if (!isKindOf(sub.eClass, sup.eClass) && !isKindOf(sup.eClass, sub.eClass)) {
        why = `a «${sub.eClass}» and a «${sup.eClass}» are on different lines of the metaclass hierarchy, so neither is a kind of the other (§7.6.2, §7.7.2)`;
      }
      if (!why) continue;
      out.push({
        id: `specialization-kind-incompatible#${n++}`,
        ruleId: 'specialization-kind-incompatible',
        severity: 'warning',
        message: `${qualifiedLabel(model, sub)} (${sub.eClass}) ${usageLevel ? rel.eClass === 'Redefinition' ? 'redefines' : 'subsets' : 'specialises'} ${qualifiedLabel(model, sup)} (${sup.eClass}): ${why}.`,
        elementId: sub.id,
      });
    }
    return out;
  },
};

/**
 * A value that is exactly one feature chain, as its names: the head (a qualified name, its `::` steps
 * joined, quotes removed) and the `.`-steps after it. Names are plain (`[A-Za-z_]\w*`) or quoted
 * (`'a b'`); anything else (calls, operators, indexes) gives `undefined`.
 */
export function parseValueChain(text: string): { head: string; rest: string[] } | undefined {
  const name = "(?:[A-Za-z_]\\w*|'(?:[^'\\\\]|\\\\.)+')";
  const re = new RegExp(`^${name}(?:::${name})*(?:\\.${name})*$`);
  const t = text.trim();
  if (!re.test(t)) return undefined;
  const parts: string[] = [];
  const tok = new RegExp(`${name}|::|\\.`, 'g');
  const sep: string[] = [];
  for (const m of t.matchAll(tok)) {
    if (m[0] === '::' || m[0] === '.') sep.push(m[0]);
    else {
      parts.push(m[0].startsWith("'") ? m[0].slice(1, -1) : m[0]);
    }
  }
  const dotted = sep.indexOf('.');
  const headLen = (dotted === -1 ? sep.length : dotted) + 1;
  return { head: parts.slice(0, headLen).join('::'), rest: parts.slice(headLen) };
}

/**
 * BD11 `unresolved-value-chain`.
 *
 * Spec §7.6.6 (lines ~3469-3475): "Each qualified name in a feature chain must
 * resolve to a Usage (or, more generally, a KerML Feature). The first qualified
 * name in a feature chain is resolved in the local namespace as usual.
 * Subsequent qualified names are then resolved using the previously resolved
 * usage (feature) as the context namespace." A value `= e.nosuch` whose head `e`
 * resolves to a usage, but where `e`'s own and inherited features (through every
 * type it has, the library included) hold no `nosuch`, names nothing. No existing
 * `ref/` code reads value expressions (they cover relationship targets), so this
 * is a rule of its own. Only a value that is exactly one dotted chain of plain
 * names is read, and only where each step's feature has a resolved type and no
 * type is left unresolved; otherwise nothing is concluded. Names may be quoted
 * (`'my part'.mass`) and the head may be a `::` qualified name (`Pkg::e.mass`).
 */
export const unresolvedValueChain: ValidationRule = {
  id: 'unresolved-value-chain',
  description: 'A value that is a feature chain whose later name is not a feature of the one before.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || !isKindOf(el.eClass, 'Usage')) continue;
      const v = el.attrs.value;
      if (typeof v !== 'string') continue;
      const chain = parseValueChain(v);
      if (!chain || chain.rest.length === 0) continue;
      const segs = [chain.head, ...chain.rest];
      let cur = resolveFullName(model, chain.head, el.ownerId, { exclude: el.id });
      if (!cur || cur.attrs.isLibrary === true || !isKindOf(cur.eClass, 'Usage')) continue;
      // `trigger.scene`, of `action trigger accept scene : Scene;`: what it receives is a feature of the accept.
      if (namedInContext(model, v.trim(), el.ownerId, el.id) !== undefined) continue;
      if (segs.some((_, i) => i > 0 && namesPayload(model, el, segs.slice(0, i + 1).join('.')))) continue;
      for (let i = 1; i < segs.length && cur; i++) {
        const seg = segs[i]!;
        const next: ElementRecord | undefined = childNamed(model, cur.id, seg) ?? findTypeFeature(model, cur, seg);
        if (next) {
          cur = next;
          continue;
        }
        const types = allDeclaredTypes(model, cur.id);
        const raw = cur.attrs.type ?? cur.attrs.typeRef;
        const unresolvedType = typeof raw === 'string' && raw.trim() !== '' && declaredTypeElementId(model, cur.id) === undefined;
        const known = types.length > 0 && !unresolvedType;
        const inherited = new Set<string>();
        for (const t of types) {
          for (const f of effectiveFeaturesWithLibrary(model, t)) {
            const nm = effectiveNameOf(model, f);
            if (nm) inherited.add(nm);
          }
        }
        for (const f of effectiveFeaturesWithLibrary(model, cur.id)) {
          const nm = effectiveNameOf(model, f);
          if (nm) inherited.add(nm);
        }
        if (known && !inherited.has(seg)) {
          out.push({
            id: `unresolved-value-chain#${n++}`,
            ruleId: 'unresolved-value-chain',
            severity: 'warning',
            message: `Value ${v.trim()} of ${featureLabel(model, el)}: ${segs.slice(0, i).join('.')} has no feature "${seg}", so the chain names nothing (§7.6.6).`,
            elementId: el.id,
          });
        }
        cur = undefined;
      }
    }
    return out;
  },
};

/**
 * BD5 `connector-end-multiplicity`.
 *
 * Spec reading (SysML v2, `/tmp/ps3/spec/part1.txt`, §7.13.2, lines ~5025-5112,
 * verified by reading): an end of a connection carries a CROSS multiplicity,
 * written `end [0..1] part hub` on a connection definition or `connect [1] hub
 * ::> a to [0..4] device ::> b` on a usage; it counts the values of that end per
 * set of values of the other end ("a Device must have at most one Hub as its hub";
 * "connects each one of the networkHubs to at most four of the networkDevices"),
 * and a usage's cross multiplicity "further constrains" the one it inherits.
 * Two shapes cannot hold and are flagged (warnings):
 *  - the usage writes a cross multiplicity whose upper bound exceeds the upper bound
 *    of the part the end relates (`connect [5] wheels to hub` over `wheels : Wheel [4]`),
 *    or whose lower bound does; or exceeds the upper bound of the definition end it redefines;
 *  - no cross multiplicity is written (the usage inherits the definition end's), the definition end allows at most n,
 *    and the related part has more than n times the product of the other ends' upper bounds at least
 *    (`part a : W [3]` on an end `[0..2]` with a single other part: all connect to that one instance; `[1..2]` others: more than 2n).
 * An end feature "must have multiplicity 1..1" (§7.13.2, verified by reading), so a multiplicity written after the name of
 * a usage body end (`end part a [9] references x`, the end's own, not a cross multiplicity) other than 1..1 is flagged.
 * Read only: `connect [m] a to [n] b` and its two-end list form `connect ([m] a, [n] b)` (with or
 * without `end ::>` names), and a connection body of two or more `end [m] part x references a`
 * ends (the spec's EndUsagePrefix form, §8.2.2.7; a definition end's `end [m] part x` is read like
 * `end part x [m]`); bounds written as number literals, an end related to a feature owned beside
 * the connection (never a chain). A body of three or more `end … references` ends is read end by end (each against the
 * product of the others); the list form of three or more ends is a syntax error, and any other body shape is not read.
 * A chain end (`a.p`) is counted as the product of the multiplicities along the chain (KerML feature chaining); an unbounded or
 * undecided factor leaves it unread. The ends of a connection/interface DEFINITION are held to 1..1 after the name too (§7.13.2:
 * "end features of a connection definition or usage ... must have multiplicity 1..1"; the cross multiplicity precedes the keyword).
 * A cross subsetting (`crosses` / `=>`, §7.13.2 l.4955-4970, verified by reading) makes the cross feature's own multiplicity the end's cross
 * multiplicity: a written one that does not lie within the cross feature's stated literal range is flagged.
 */
/**
 * SysML v2 §8.4.9.1 (Part 1 l.25727, verified by reading): "The validateCrossSubsettingCrossedFeature constraint requires that
 * the target of a CrossSubsetting be a feature chain consisting of the other connectionEnd and the cross feature." On a binary
 * connection (exactly two ends), a cross subsetting written as a two-segment chain whose first segment names the end itself, or a
 * member of the connection that is not an end, is wrong. A target not written as a chain, one of another length, an unresolved
 * name, an end of a connection with other than two ends, or a first segment that names neither the end nor a plain member is left
 * unchecked (an inherited or redefined end can go by another name).
 */
export const crossSubsettingCrossedFeature: ValidationRule = {
  id: 'cross-subsetting-crossed-feature',
  description: 'A cross subsetting on a binary connection whose target chain does not start with the other end.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.staleEnd === true) continue;
      if (!['ConnectionDefinition', 'InterfaceDefinition', 'ConnectionUsage', 'InterfaceUsage', 'Connector'].includes(el.eClass)) continue;
      const kids = model.children(el.id).filter((c) => !isRelationship(c.eClass) && c.attrs.implicit !== true);
      const ends = kids.filter((c) => c.attrs.isEnd === true);
      if (ends.length !== 2 || ends.some((e) => e.declaredName === undefined)) continue;
      for (const o of ends) {
        const rel = model.relationshipsFrom(o.id).find((r) => r.eClass === 'CrossSubsetting');
        const chain = typeof rel?.attrs.chain === 'string' ? rel.attrs.chain.trim() : undefined;
        if (!rel || !rel.target?.[0] || chain === undefined) continue;
        const parts = chain.split('.').map((x) => x.trim());
        if (parts.length !== 2 || parts.some((x) => x === '' || /[^A-Za-z0-9_]/.test(x))) continue;
        const other = ends.find((e) => e.id !== o.id)!;
        const first = parts[0]!;
        if (first === other.declaredName) continue;
        const member = first === o.declaredName ? o : kids.find((c) => c.id !== o.id && c.declaredName === first);
        if (member === undefined) continue;
        out.push({
          id: `cross-subsetting-crossed-feature#${n++}`,
          ruleId: 'cross-subsetting-crossed-feature',
          severity: 'warning',
          message: `${el.eClass.endsWith('Definition') ? 'Connection definition' : 'Connection'} ${qualifiedLabel(model, el)}: the cross subsetting of the end ${o.declaredName} targets \`${chain}\`, which starts with ${member === o ? 'the end itself' : `${first}, not an end`}; the target of a cross subsetting must be a feature chain of the other end ${other.declaredName} and the cross feature (\`${other.declaredName}.<cross feature>\`, §8.4.9.1, validateCrossSubsettingCrossedFeature).`,
          elementId: o.id,
        });
      }
    }
    return out;
  },
};

export const connectorEndMultiplicity: ValidationRule = {
  id: 'connector-end-multiplicity',
  description: 'A connection end whose multiplicity lies outside that of the part it connects or of the definition end it redefines.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.staleEnd === true) continue;
      const isDef = ['ConnectionDefinition', 'InterfaceDefinition'].includes(el.eClass);
      if (!isDef && !['ConnectionUsage', 'InterfaceUsage', 'Connector'].includes(el.eClass)) continue;
      const mk = (message: string): void => {
        out.push({ id: `connector-end-multiplicity#${n++}`, ruleId: 'connector-end-multiplicity', severity: 'warning', message, elementId: el.id });
      };
      const written = (raw: unknown): Range | undefined =>
        typeof raw === 'string' ? statedRange({ attrs: { multiplicity: raw } } as unknown as ElementRecord) : undefined;
      // An end's cross multiplicity: written before the keyword (`end [m] part x`), or the multiplicity of the end's owned cross
      // feature (`end x_cross [m] ref x : T;`, §8.4.9.1 ownedCrossFeature, verified by reading), the same thing.
      const crossMultOf = (e: ElementRecord): unknown =>
        e.attrs.endCrossMult ?? model.children(e.id).find((c) => c.attrs.ownedCross === true)?.attrs.multiplicity;
      // A cross subsetting (`end [0..1] part hub : Hub crosses device.connectingHub`, §7.13.2 l.4955-4970, verified by reading):
      // the cross feature's own multiplicity IS the end's cross multiplicity, so the one written before the keyword must lie
      // within it (a chain target is read as its last feature, the cross feature). A cross feature with no stated or a
      // non-literal multiplicity, an unresolved target, or an end with no written cross multiplicity is left unchecked.
      for (const o of model.children(el.id).filter((c) => c.attrs.isEnd === true)) {
        const crossRel = model.relationshipsFrom(o.id).find((r) => r.eClass === 'CrossSubsetting');
        const crossTarget = crossRel?.target?.[0] ? model.get(crossRel.target[0]) : undefined;
        const w = written(crossMultOf(o));
        const cf = crossTarget ? statedRange(crossTarget) : undefined;
        if (w && cf && w.lo <= w.hi && cf.lo <= cf.hi && (w.lo < cf.lo || w.hi > cf.hi)) {
          mk(`${isDef ? 'Connection definition' : 'Connection'} ${qualifiedLabel(model, el)}: the end ${o.declaredName ?? qualifiedLabel(model, o)} is written ${show(w)} but its cross feature ${qualifiedLabel(model, crossTarget!)} has ${show(cf)}: the cross feature's multiplicity is the end's cross multiplicity, so the written one must lie within it (§7.13.2).`);
        }
      }
      if (isDef) {
        // §7.13.2 (verified by reading): the end features of a connection definition "must have multiplicity 1..1" too; the
        // spec's own example writes the cross multiplicity before the keyword (`end [0..1] part hub : Hub`). A multiplicity
        // after the name is the end's own. Only the end the definition owns is judged (an inherited one is judged where owned).
        for (const o of model.children(el.id).filter((c) => c.attrs.isEnd === true)) {
          const own = statedRange(o);
          if (own && !(own.lo === 1 && own.hi === 1)) {
            mk(`Connection definition ${qualifiedLabel(model, el)}: the end ${o.declaredName ?? qualifiedLabel(model, o)} is written ${show(own)} after its name, but an end feature of a connection must have multiplicity 1..1 (§7.13.2); a cross multiplicity goes before the keyword (\`end [m] part x : T\`).`);
          }
        }
        continue;
      }
      // The two ends, each with the part it relates, the cross multiplicity written on it and the definition end it
      // redefines. Read from `connect [m] a to [n] b` / `connect ([m] a, [n] b)` (stored on the connection), or from
      // two or more `end [m] part x references a` bodies; any other shape is left unread.
      interface End { rel: ElementRecord; cross: Range | undefined; end: ElementRecord | undefined; label: string }
      const chainMult = new Map<ElementId, Range>();
      const rangeIn = (x: ElementRecord): Range | undefined => chainMult.get(x.id) ?? rangeOf(model, x);
      const sameOwner = (id: ElementId | undefined): ElementRecord | undefined => {
        const rel = id ? model.get(id) : undefined;
        if (!rel) return undefined;
        if (rel.ownerId === el.ownerId) return rel;
        // A chain end (`a.p`) is the usage-scoped feature the chain materialises, owned by `a`. Its instances are counted
        // along the chain: the product of the multiplicities of every usage the chain passes through (feature chaining,
        // KerML 7.3.4.6: a value of the chain is a value of p of a value of a). An undecided or unbounded factor leaves it unread.
        // One written where the path leads (`axle.wheel` over `part axle [2] { part wheel [2]; }`) is counted the same way.
        const usage = (x: ElementRecord): boolean => isKindOf(x.eClass, 'Usage');
        if (rel.attrs.implicit !== true && !usage(rel)) return undefined;
        let lo = 1;
        let hi = 1;
        let many = false;
        // A port or part that writes no multiplicity is one of its whole (§7.6.3), here as on an end named without a path.
        const plainOne = generalizationsOf(model, rel.id).find((g) => !g.eClass.endsWith('Definition'));
        const own = rangeOf(model, rel) ?? (implicitlyOne(model, rel.attrs.implicit === true && plainOne !== undefined ? plainOne : rel) ? { lo: 1, hi: 1 } : undefined);
        if (!own || !Number.isFinite(own.hi)) return undefined;
        lo *= own.lo;
        hi *= own.hi;
        for (let o = rel.ownerId ? model.get(rel.ownerId) : undefined; o && o.id !== el.ownerId; o = o.ownerId ? model.get(o.ownerId) : undefined) {
          if (o.attrs.implicit !== true && o.ownerId !== el.ownerId && !(usage(o) && (statedRange(o) !== undefined || implicitlyOne(model, o)))) return undefined;
          let r = statedRange(o);
          if (!r && o.attrs.multiplicity !== undefined) return undefined;
          if (!r && model.relationshipsFrom(o.id).some((x) => ['Subsetting', 'Redefinition'].includes(x.eClass))) return undefined;
          if (!r && o.attrs.implicit === true) r = rangeOf(model, o);
          if (!r && o.attrs.implicit !== true) r = { lo: 1, hi: 1 };
          if (!r || !Number.isFinite(r.hi)) return undefined;
          lo *= r.lo;
          hi *= r.hi;
          if (r.hi > 1) many = true;
        }
        // The product bounds the chain's DISTINCT values from above only: two instances on the way may reach the same
        // value (a reference feature, or a shared part), so with a many-instance step the lower bound is 0, never the
        // product (a product lower bound would claim instances that may not exist: a wrong warning).
        chainMult.set(rel.id, { lo: many ? 0 : lo, hi });
        return rel;
      };
      const ends: (End | undefined)[] = [];
      if (el.source?.[0] && el.target?.[0] && el.attrs.bodyEnds !== true) {
        const pairs = endPairs(model, el.id);
        (['source', 'target'] as const).forEach((which) => {
          const rel = sameOwner(el[which]![0]);
          ends.push(
            rel && {
              rel,
              cross: written(which === 'source' ? el.attrs.sourceCrossMult : el.attrs.targetCrossMult),
              end: pairs.find((x) => x.related === rel.id)?.end,
              label: `${which} end ${qualifiedLabel(model, rel)}`,
            },
          );
        });
      } else {
        const owned = model.children(el.id).filter((c) => c.attrs.isEnd === true);
        if (owned.length < 2) continue;
        const defEnds = definitionEndsOf(model, el.id);
        // A multiplicity written AFTER the name of a usage's end is the end feature's own (§7.13.2: `end part hub ::>
        // mainSwitch[1]`), and an end feature "must have multiplicity 1..1": any other bound cannot hold.
        for (const o of owned) {
          const own = statedRange(o);
          if (own && !(own.lo === 1 && own.hi === 1)) {
            mk(`Connection ${qualifiedLabel(model, el)}: the end ${o.declaredName ?? qualifiedLabel(model, o)} is written ${show(own)}, but an end feature of a connection must have multiplicity 1..1 (§7.13.2); a multiplicity of connected instances goes before the end (\`end [m] part x references a\`).`);
          }
        }
        owned.forEach((o, i) => {
          const refs = model
            .relationshipsFrom(o.id)
            .filter((r) => ['ReferenceSubsetting', 'Subsetting', 'Redefinition'].includes(r.eClass));
          const rel = refs.length === 1 ? sameOwner(refs[0]!.target?.[0]) : undefined;
          ends.push(
            rel && {
              rel,
              cross: written(crossMultOf(o)),
              end: o.declaredName !== undefined ? defEnds.find((d) => d.declaredName === o.declaredName) : undefined,
              label: `${i === 0 ? 'source' : i === 1 ? 'target' : `end ${i + 1}`} end ${qualifiedLabel(model, rel)}`,
            },
          );
        });
      }
      for (const [i, me] of ends.entries()) {
        if (!me) continue;
        const { rel, cross: c, end, label } = me;
        // The other ends, all read (an unread one leaves the third check unjudged). KerML: an end's cross multiplicity
        // is read against the product of the OTHER ends' instances, so a connection of n ends is checked end by end.
        const others = ends.filter((_, j) => j !== i).map((x) => x?.rel);
        const p = rangeIn(rel);
        const crossOfEnd = end ? written(crossMultOf(end)) : undefined;
        const e = crossOfEnd ?? (end ? statedRange(end) : undefined);
        const one = p === undefined && implicitlyOne(model, rel); // a part that writes no multiplicity is one (§7.6.3)
        if (c && p && c.lo <= c.hi && (c.hi > p.hi || c.lo > p.hi)) {
          mk(
            `Connection ${qualifiedLabel(model, el)}: the ${label} is written ${show(c)} but ${qualifiedLabel(model, rel)} has ${show(p)}: an end cannot connect more instances than the part has (§7.13.2).`,
          );
        } else if (c && one && c.lo <= c.hi && c.lo > 1) {
          mk(
            `Connection ${qualifiedLabel(model, el)}: the ${label} is written ${show(c)} but ${qualifiedLabel(model, rel)} is one part (§7.6.3): an end cannot connect more instances than the part has (§7.13.2).`,
          );
        } else if (c && e && (c.hi > e.hi || (crossOfEnd !== undefined && c.lo < crossOfEnd.lo))) {
          mk(
            `Connection ${qualifiedLabel(model, el)}: the ${label} is written ${show(c)} but the definition end ${end!.declaredName ?? ''} allows ${show(e)}: a usage may only narrow the cross multiplicity it inherits (§7.13.2).`,
          );
        } else if (!c && crossOfEnd && crossOfEnd.lo > (p?.hi ?? (one ? 1 : Infinity))) {
          // The usage inherits the definition end's cross multiplicity: each thing at the other end needs that many here.
          mk(
            `Connection ${qualifiedLabel(model, el)}: the ${label} has at most ${p?.hi ?? 1} instance${(p?.hi ?? 1) === 1 ? '' : 's'}, but the definition end ${end!.declaredName ?? ''} asks for at least ${crossOfEnd.lo} for each at the other end (§7.13.2).`,
          );
        } else if (!c && e && p && others.length > 0 && others.every((x) => x !== undefined)) {
          // A part usage that states no multiplicity and specialises nothing has the default 1 (§7.6.3).
          const plain = (x: ElementRecord): boolean =>
            x.eClass === 'PartUsage' && x.attrs.multiplicity === undefined && x.attrs.implicit !== true &&
            !model.relationshipsFrom(x.id).some((r) => ['Subsetting', 'Redefinition', 'ReferenceSubsetting'].includes(r.eClass));
          // The usage writes no cross multiplicity, so it inherits the definition end's (a redefinition). Each tuple of
          // the other ends' instances links at most e.hi of this end's, so all of p.lo instances connected need
          // (the product of the others' upper bounds) tuples at least.
          let tuples = 1;
          for (const x of others) {
            const o = rangeIn(x!) ?? (plain(x!) ? { lo: 1, hi: 1 } : undefined);
            if (!o || !Number.isFinite(o.hi)) { tuples = NaN; break; }
            tuples *= o.hi;
          }
          if (Number.isFinite(tuples) && p.lo > e.hi * tuples) {
            const what = others.length === 1 && tuples === 1
              ? `the single ${qualifiedLabel(model, others[0]!)}`
              : `at most ${tuples} instance${tuples === 1 ? '' : 's'} of the other end${others.length > 1 ? 's' : ''} (${others.map((x) => qualifiedLabel(model, x!)).join(', ')})`;
            mk(
              `Connection ${qualifiedLabel(model, el)}: the ${label} has ${show(p)} instances all connected to ${what}, but the definition end ${end!.declaredName ?? ''} allows at most ${e.hi} per instance of ${others.length > 1 ? 'the others' : 'the other'} (§7.13.2).`,
            );
          }
        }
      }
    }
    return out;
  },
};

/** SysML v2 §8.4.5.1: individual definitions denote at most one instance. */
export const individualConformance: ValidationRule = {
  id: 'individual-conformance',
  description: 'Individual declarations and the multiplicity constraint implied by an individual type.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    const reported = new Set<string>();
    const emit = (el: ElementRecord, issue: string, text: string) => {
      const key = `${el.id}:${issue}`;
      if (reported.has(key)) return;
      reported.add(key);
      out.push({ id: `individual-conformance#${out.length}`, ruleId: 'individual-conformance', severity: 'warning', message: text, elementId: el.id });
    };
    // `individual x : I;`, with no kind keyword and with or without a `ref`, is an individual occurrence (§7.9.4, §8.2.2.9); it is
    // kept as a plain reference.
    const isOccurrence = (el: ElementRecord) => isKindOf(el.eClass, 'OccurrenceDefinition') || isKindOf(el.eClass, 'OccurrenceUsage') ||
      (el.eClass === 'ReferenceUsage' && el.attrs.isIndividual === true);
    const isUsage = (el: ElementRecord) => el.eClass.endsWith('Usage');
    const directTypes = (el: ElementRecord): ElementRecord[] => model.relationshipsFrom(el.id)
      .filter((r) => r.eClass === 'FeatureTyping')
      .map((r) => r.target?.[0] ? model.get(r.target[0]) : undefined)
      .filter((x): x is ElementRecord => x !== undefined);
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true) continue;
      const individual = el.attrs.isIndividual === true;
      const typed = directTypes(el);
      if (individual && !isOccurrence(el)) {
        emit(el, 'kind', `The individual modifier on ${qualifiedLabel(model, el)} is only defined for an occurrence (§8.4.5.1).`);
      }
      const individualKindUnread = el.attrs.isTimeslice === true || el.attrs.isSnapshot === true || el.attrs.isPortion === true;
      if (individual && isOccurrence(el) && isUsage(el) && !individualKindUnread) {
        const individualTypes = [...new Map(typed.filter((t) => t.attrs.isIndividual === true).map((t) => [t.id, t])).values()];
        const hasSpecialization = model.relationshipsFrom(el.id).some((r) => ['Subsetting', 'Redefinition', 'Specialization'].includes(r.eClass));
        if (typed.length && !individualTypes.length) emit(el, 'type', `${qualifiedLabel(model, el)} is declared individual but none of its resolved types is an individual definition (§8.4.5.1).`);
        if (!typed.length && !hasSpecialization) emit(el, 'type', `${qualifiedLabel(model, el)} is declared individual without an individual definition or specialization (§8.4.5.1).`);
      }
      const individualTypeIds = new Set(typed.filter((t) => t.attrs.isIndividual === true).map((t) => t.id));
      if (isOccurrence(el) && individualTypeIds.size > 1) emit(el, 'multiple-types', `${qualifiedLabel(model, el)} is typed by more than one individual definition (§8.4.5.1).`);
      if (!isOccurrence(el) || el.attrs.isAbstract === true || el.attrs.isNonunique === true || (Array.isArray(el.attrs.modifiers) && el.attrs.modifiers.includes('nonunique'))) continue;
      const range = statedRange(el);
      if (!range || range.lo <= 1) continue;
      // A declared but unresolved specialization may carry a nonunique or other
      // constraint that changes the cardinality reading. Do not infer the
      // individual bound from only the resolved typing edge.
      if (['specializes', 'redefines', 'references'].some((key) => {
        const refs = el.attrs[key];
        return Array.isArray(refs) ? refs.length > 0 : typeof refs === 'string' && refs.length > 0;
      })) continue;
      if (model.relationshipsFrom(el.id).some((r) => ['Subsetting', 'Redefinition', 'Specialization'].includes(r.eClass) &&
        (r.target ?? []).some((id) => !model.has(id)))) continue;
      const frontier = typed.map((t) => t.id);
      const seen = new Set<string>();
      let carriesIndividual = false;
      let unresolved = false;
      while (frontier.length) {
        const id = frontier.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const t = model.get(id);
        if (!t) { unresolved = true; break; }
        if (t.attrs.isIndividual === true) carriesIndividual = true;
        for (const r of model.relationshipsFrom(id).filter((x) => ['Subclassification', 'Subsetting', 'Redefinition', 'Specialization'].includes(x.eClass))) {
          const target = r.target?.[0];
          if (!target || !model.has(target)) { unresolved = true; break; }
          frontier.push(target);
        }
        if (unresolved) break;
      }
      if (!unresolved && carriesIndividual) emit(el, 'multiplicity', `${qualifiedLabel(model, el)} has lower multiplicity ${range.lo} over an individual definition, which denotes at most one instance (§8.4.5.1).`);
    }
    return out;
  },
};

/** SysML v2 §7.9.3 placement constraints for time-slice and snapshot usages. */
export const timesliceSnapshotPlacement: ValidationRule = {
  id: 'timeslice-snapshot-placement',
  description: 'A time-slice and snapshot usage is placed in an occurrence and does not carry both modifiers.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true) continue;
      const ts = el.attrs.isTimeslice === true;
      const snap = el.attrs.isSnapshot === true;
      if (!ts && !snap) continue;
      const label = qualifiedLabel(model, el);
      const add = (code: string, message: string, target: ElementRecord) => out.push({
        id: `timeslice-snapshot-placement#${out.length}`, ruleId: 'timeslice-snapshot-placement', severity: 'warning', message, elementId: target.id,
      });
      if (ts && snap) add('both', `${label} cannot be both a time-slice and a snapshot (§7.9.3).`, el);
      if (isKindOf(el.eClass, 'Definition')) {
        add('definition', `${label} is a definition; time-slice and snapshot keywords apply to usages (§7.9.3).`, el);
      } else if (!isKindOf(el.eClass, 'OccurrenceUsage') && el.eClass !== 'ReferenceUsage') {
        add('kind', `${label} is not an occurrence usage, as required for a time-slice or snapshot (§7.9.3).`, el);
      }
      let owner = el.ownerId ? model.get(el.ownerId) : undefined;
      while (owner && owner.attrs.isLibrary === true) owner = owner.ownerId ? model.get(owner.ownerId) : undefined;
      // A portion of a portion, and one in an individual or a reference with no kind keyword, which holds whatever it is typed by.
      if (!owner || !(owner.eClass === 'ReferenceUsage' || isKindOf(owner.eClass, 'OccurrenceUsage') || isKindOf(owner.eClass, 'OccurrenceDefinition'))) {
        add('owner', `${label} is not owned by an occurrence usage or occurrence definition (§7.9.3).`, el);
      }
    }
    return out;
  },
};

const COMPOSITE_BY_DEFAULT = new Set(['OccurrenceUsage', 'ItemUsage', 'PartUsage', 'ConnectionUsage', 'InterfaceUsage', 'ActionUsage', 'StateUsage']);

/**
 * `referential-features` — features that the spec requires to be referential (non-composite), written composite:
 *
 * - SysML v2 §8.3.7.2 validateAttributeDefinitionFeatures, §8.3.7.3 validateAttributeUsageFeatures: "All features of an
 *   AttributeDefinition [AttributeUsage] must be non-composite" — an attribute has no independent identity other than
 *   its value, so it owns no parts, items or occurrences;
 * - §7.12.2: "All the features of a port definition or port usage, other than any nested port usages, must be
 *   referential (non-composite)".
 *
 * Read: a usage of one of the structural and behavioural kinds that are composite unless written otherwise
 * (occurrence, item, part, connection, interface, action, state), owned directly by an attribute or port definition or
 * usage, and not written `ref`, not an `end` and not directed (§8.3 Usage: "A Usage that is directed, an end feature or has no
 * featuringTypes must be referential"). A port usage
 * is referential wherever its owner is not a port (validatePortUsageIsReference), and an attribute is always
 * referential, so neither is judged; calculation, constraint and requirement usages are expressions this rule does not
 * read. Warning.
 */
export const referentialFeatures: ValidationRule = {
  id: 'referential-features',
  description: 'A composite feature is written in an attribute or port definition or usage, whose features must be referential.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (el.attrs.isLibrary === true || el.attrs.implicit === true || !COMPOSITE_BY_DEFAULT.has(el.eClass)) continue;
      if (el.attrs.isRef === true || el.attrs.isEnd === true || typeof el.attrs.direction === 'string') continue;
      // An event occurrence is a reference by rule (validateEventOccurrenceUsageIsReference, §8.3.9).
      if (el.attrs.isEvent === true) continue;
      const owner = el.ownerId !== null ? model.get(el.ownerId) : undefined;
      if (owner === undefined || owner.attrs.isLibrary === true) continue;
      const attributeOwner = isKindOf(owner.eClass, 'AttributeDefinition') || isKindOf(owner.eClass, 'AttributeUsage');
      const portOwner = owner.eClass === 'PortDefinition' || owner.eClass === 'PortUsage';
      if (!attributeOwner && !portOwner) continue;
      const clause =
        'all the features of a port definition or port usage, other than nested port usages, must be referential (SysML v2 §7.12.2)';
      out.push({
        id: `referential-features#${out.length}`,
        ruleId: 'referential-features',
        // §7.6.1: "any nested features of attributes definitions and usages are also always referential", whether or not `ref`
        // is written; a port's have to be made so.
        severity: attributeOwner ? 'info' : 'warning',
        message: attributeOwner
          ? `${qualifiedLabel(model, el)} is read as a reference, though no \`ref\` is written: a feature of an attribute is always referential (SysML v2 §7.6.1, §7.7).`
          : `${qualifiedLabel(model, el)} is a composite ${el.eClass} owned by ${qualifiedLabel(model, owner)}; ${clause}. Write it \`ref\`, or move it out.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/** The modifiers SysML v2 admits on a usage only (`RefPrefix` / `BasicUsagePrefix`, §8.2.2.6.2), as the mapper stores them. */
const USAGE_ONLY_FLAGS: ReadonlyArray<[string, string]> = [
  ['isRef', 'ref'], ['isReadonly', 'readonly'], ['isDerived', 'derived'], ['isComposite', 'composite'],
  ['isPortion', 'portion'], ['isEnd', 'end'], ['isNonunique', 'nonunique'], ['isOrdered', 'ordered'],
  ['isConst', 'const'], ['isConstant', 'constant'], ['isVar', 'var'],
];

/**
 * `definition-usage-prefix` — SysML v2 §8.2.2.6.1: a definition is declared with `BasicDefinitionPrefix = isAbstract ?=
 * 'abstract' | isVariation ?= 'variation'` and `DefinitionDeclaration = Identification SubclassificationPart?`: no
 * direction, no `ref`/`derived`/`readonly`/`end`/… (those are `RefPrefix` and `BasicUsagePrefix`, usages only) and no
 * multiplicity. The parser accepts them on a definition and no reader takes them, so `ref part def X;` or
 * `part def X [2];` would load as if the word were not there. Warning.
 */
export const definitionUsagePrefix: ValidationRule = {
  id: 'definition-usage-prefix',
  description: 'A definition is written with a direction, a usage-only modifier, or a multiplicity.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || !isKindOf(el.eClass, 'Definition')) continue;
      const words = USAGE_ONLY_FLAGS.filter(([k]) => el.attrs[k] === true).map(([, w]) => `\`${w}\``);
      if (typeof el.attrs.direction === 'string') words.unshift(`the direction \`${el.attrs.direction}\``);
      if (typeof el.attrs.multiplicity === 'string') words.push(`the multiplicity [${el.attrs.multiplicity}]`);
      if (words.length === 0) continue;
      out.push({
        id: `definition-usage-prefix#${n++}`,
        ruleId: 'definition-usage-prefix',
        severity: 'warning',
        message: `Definition "${qualifiedLabel(model, el)}" is written with ${words.join(', ')}, which only a usage takes: a definition admits \`abstract\` or \`variation\` and no multiplicity (SysML v2 §8.2.2.6.1), so this is not read.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

const ENUM_LITERAL_KEYWORDS: ReadonlyArray<[string, string]> = [
  ['isAbstract', 'abstract'], ['isVariant', 'variant'], ['isVariation', 'variation'], ...USAGE_ONLY_FLAGS,
];

/**
 * `enumeration-members` — SysML v2 §7.8.2: "Any owned members of an enumeration definition must be enumeration usages";
 * an enumerated value "may not include the keyword variant nor any of the other property keywords … (i.e, any direction
 * keywords, abstract, derived, etc.)" and "may not have any explicitly declared definition other than that enumeration
 * definition". A non-enumeration feature in the body, a keyword on a literal, or a literal typed by another definition
 * is reported. (An enumeration definition is a variation, validateEnumerationDefinitionIsVariation.) Warning.
 */
export const enumerationMembers: ValidationRule = {
  id: 'enumeration-members',
  description: 'An enumeration definition owns a feature that is not an enumerated value, or a value with a keyword or another type.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const mk = (message: string, elementId: ElementId): void => {
      out.push({ id: `enumeration-members#${n++}`, ruleId: 'enumeration-members', severity: 'warning', message, elementId });
    };
    for (const def of model.ofKind('EnumerationDefinition')) {
      if (!isUserElement(def)) continue;
      const dn = qualifiedLabel(model, def);
      for (const c of model.children(def.id)) {
        // An annotation is no value: the notation takes one beside the values, a comment, a `doc` or a `@M { … }`
        // (EnumerationBody: `AnnotatingMember | EnumerationUsageMember`).
        if (!isUserElement(c) || isRelationship(c.eClass) || !isKindOf(c.eClass, 'Usage') || c.eClass === 'MetadataUsage') continue;
        const literal = c.eClass === 'EnumerationUsage' || (c.eClass === 'ReferenceUsage' && typeof c.attrs.unparsedText !== 'string');
        if (!literal) {
          mk(`Enumeration definition "${dn}" owns ${qualifiedLabel(model, c)}, a ${c.eClass.replace(/Usage$/, '').toLowerCase()} usage; every owned member of an enumeration definition is an enumerated value (SysML v2 §7.8.2).`, c.id);
          continue;
        }
        const words = ENUM_LITERAL_KEYWORDS.filter(([k]) => c.attrs[k] === true).map(([, w]) => `\`${w}\``);
        if (typeof c.attrs.direction === 'string') words.unshift(`\`${c.attrs.direction}\``);
        if (words.length > 0) {
          mk(`The enumerated value ${qualifiedLabel(model, c)} is written with ${words.join(', ')}; an enumerated value takes no direction or property keyword (SysML v2 §7.8.2).`, c.id);
        }
        const others = allDeclaredTypes(model, c.id).filter((t) => t !== def.id);
        if (others.length > 0) {
          mk(`The enumerated value ${qualifiedLabel(model, c)} is typed by ${others.map((t) => model.get(t)?.declaredName ?? t).join(', ')}; an enumerated value has no definition other than its enumeration definition ${def.declaredName ?? ''} (SysML v2 §7.8.2).`, c.id);
        }
      }
    }
    return out;
  },
};

/**
 * `specialization-target-kind` — SysML v2 §7.6.2: a definition specialises "general definitions" (`part def D :> W`);
 * §7.6.3: a usage subsets "usages" (`part w :> v`). A definition whose `:>` names a usage, or a usage whose `:>` names a
 * definition, relates things of the wrong kind (a definition classifies, a usage is a feature), and no reader gives
 * it a meaning. (A redefinition naming a definition is `redefinition-not-inherited`.) Warning.
 */
export const specializationTargetKind: ValidationRule = {
  id: 'specialization-target-kind',
  description: 'A definition specialises a usage, or a usage subsets a definition.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    for (const r of model.userAll()) {
      if (r.attrs.isLibrary === true || (r.eClass !== 'Subclassification' && r.eClass !== 'Subsetting')) continue;
      const src = r.source?.[0] ? model.get(r.source[0]) : undefined;
      const tgt = r.target?.[0] ? model.get(r.target[0]) : undefined;
      if (!src || !tgt || !isUserElement(src)) continue;
      const badDef = r.eClass === 'Subclassification' && isKindOf(src.eClass, 'Definition') && isKindOf(tgt.eClass, 'Usage');
      const badUse = r.eClass === 'Subsetting' && isKindOf(src.eClass, 'Usage') && isKindOf(tgt.eClass, 'Definition');
      if (!badDef && !badUse) continue;
      out.push({
        id: `specialization-target-kind#${n++}`,
        ruleId: 'specialization-target-kind',
        severity: 'warning',
        message: badDef
          ? `Definition "${qualifiedLabel(model, src)}" specialises ${qualifiedLabel(model, tgt)}, a usage; a definition specialises definitions (SysML v2 §7.6.2). Type a usage by it instead, or name its definition.`
          : `Usage "${qualifiedLabel(model, src)}" subsets ${qualifiedLabel(model, tgt)}, a definition; a usage subsets usages (SysML v2 §7.6.3). Write \`: ${tgt.declaredName ?? ''}\` to type it.`,
        elementId: src.id,
      });
    }
    return out;
  },
};

/**
 * `inherited-name-conflict` — SysML v2 §7.6.2: "All inherited features must have names that are distinct from each other
 * and any owned features of the specializing definition"; for usages "with the same rules for conflicting names"
 * (§7.6.3). Two features of one name inherited from unrelated generals, or an owned feature named as an inherited one
 * it does not redefine, give one type two features of one name. A feature redefined (by the specialising type or
 * along the way) is not inherited, so `:>> A::x, B::x` resolves the conflict. Library features are not read. Warning.
 */
export const inheritedNameConflict: ValidationRule = {
  id: 'inherited-name-conflict',
  description: 'A type inherits two features of one name, or owns a feature named as an inherited one it does not redefine.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    // `attribute :>> w;` goes by the name it redefines, and is inherited under it.
    const nameHeld = (f: ElementRecord): string | undefined => f.declaredName ?? effectiveNameOf(model, f);
    const named = (f: ElementRecord): boolean =>
      isUserElement(f) && !isRelationship(f.eClass) && isKindOf(f.eClass, 'Usage') && nameHeld(f) !== undefined && !assigns(f);
    // `assign o := 5;` is held under the name of what it changes, and declares no `o` (§7.17.9).
    const assigns = (f: ElementRecord): boolean => f.eClass === 'AssignmentActionUsage' && f.attrs.statementNamed !== true;
    for (const el of model.userAll()) {
      if (!isUserElement(el) || isRelationship(el.eClass) || el.attrs.isVariation === true) continue;
      if (!isKindOf(el.eClass, 'Definition') && !isKindOf(el.eClass, 'Usage')) continue;
      // A metadata body (`@PropertyPattern { attribute pattern = "absence"; }`) gives the metadata definition's features
      // their values (§7.27.2); the features it writes are those, not new ones.
      if (el.eClass === 'MetadataUsage' || el.eClass === 'MetadataDefinition') continue;
      const generals = generalizationsOf(model, el.id).filter((g) => g.attrs.isLibrary !== true && g.id !== el.id);
      if (generals.length === 0) continue;
      const own = model.children(el.id).filter((c) => isUserElement(c) && !isRelationship(c.eClass) && isKindOf(c.eClass, 'Usage'));
      const inherited = new Map<ElementId, ElementRecord>();
      // A private feature is the general's own, and is not inherited (KerML 8.3.3.1.10): one of that name here is another.
      for (const g of generals) for (const c of model.children(g.id)) if (named(c) && c.attrs.visibility !== 'private' && !isEnumeratedValue(c, g)) inherited.set(c.id, c);
      if (inherited.size === 0) continue;
      const redefined = new Set<ElementId>();
      for (const f of [...own, ...inherited.values()]) for (const r of redefinedClosure(model, f)) redefined.add(r.id);
      // KerML Type::removeRedefinedFeatures: an inherited feature also gives way where an owned one directly redefines what it
      // redefines itself, so `:>> w` over a `:>> w` of the general is one feature, whichever of the two the name found.
      const direct = new Set<ElementId>(own.flatMap((f) => redefinedBy(model, f).map((r) => r.id)));
      const live = [...inherited.values()].filter((f) => !redefined.has(f.id) && !redefinedClosure(model, f).some((r) => direct.has(r.id)));
      const byName = new Map<string, ElementRecord[]>();
      for (const f of live) byName.set(nameHeld(f)!, [...(byName.get(nameHeld(f)!) ?? []), f]);
      const related = (a: ElementRecord, b: ElementRecord): boolean => {
        if (a.ownerId === null || b.ownerId === null) return false;
        if (a.ownerId === b.ownerId) return true;
        return generalizationsOf(model, a.ownerId).some((g) => g.id === b.ownerId) ||
          generalizationsOf(model, b.ownerId).some((g) => g.id === a.ownerId);
      };
      const behavioural = ['ActionUsage', 'ActionDefinition', 'ConstraintUsage', 'ConstraintDefinition'].some((k) => isKindOf(el.eClass, k));
      const mk = (message: string): void => {
        out.push({ id: `inherited-name-conflict#${n++}`, ruleId: 'inherited-name-conflict', severity: 'warning', message, elementId: el.id });
      };
      for (const [nm, fs0] of byName) {
        const fs = fs0.filter((f) => typeof f.attrs.requirementRole !== 'string' && !(behavioural && typeof f.attrs.direction === 'string'));
        const clash = fs.find((a) => fs.some((b) => b.id !== a.id && !related(a, b)));
        if (clash === undefined) continue;
        const pair = fs.filter((b) => b.id !== clash.id && !related(clash, b));
        mk(`"${qualifiedLabel(model, el)}" inherits two features named \`${nm}\`, ${qualifiedLabel(model, clash)} and ${pair.map((p) => qualifiedLabel(model, p)).join(', ')}; inherited features must have distinct names (SysML v2 §7.6.2). Redefine both (\`:>> ${pair.concat(clash).map((p) => qualifiedLabel(model, p)).join(', ')}\`) or rename one.`);
      }
      // A parameter of a behaviour or constraint (`constraint c : R { in cap = 3; }`) redefines the inherited parameter
      // of its position implicitly (KerML §7.4.7, SysML v2 §7.17.2, §7.19.2), so a directed feature there is not new.
      for (const f of own) {
        // `:>> w` declares no name and goes by the one it redefines: under two generals that each own a `w` it takes
        // the first, and the other stays inherited beside it.
        const name = f.declaredName ?? effectiveNameOf(model, f);
        if (name === undefined) continue;
        if (behavioural && typeof f.attrs.direction === 'string') continue;
        // So does its result (`return x;`), which there is one of; and an end under the name of an inherited end is that end.
        if (f.attrs.featureRole === 'return') continue;
        if (f.attrs.isEnd === true && [...inherited.values()].some((g) => g.attrs.isEnd === true && nameHeld(g) === name)) continue;
        // A requirement's or case's `subject`, actors and stakeholders redefine the general's of that role (§7.20.2).
        if (typeof f.attrs.requirementRole === 'string') continue;
        // `event e;` refers to an `e` and declares none (§8.2.2.9 EventOccurrenceUsage).
        if (f.eClass === 'ReferenceUsage' && f.attrs.isEvent === true) continue;
        if (assigns(f)) continue;
        // A connection's end redefines the end of its definition at the same position implicitly (KerML
        // checkFeatureEndRedefinition, SysML v2 §7.13.2), so `end hub ::> x;` under that end's name is not new.
        if (f.attrs.isEnd === true && f.declaredName !== undefined) {
          const at = own.filter((c) => c.attrs.isEnd === true).findIndex((c) => c.id === f.id);
          const end = definitionEndsOf(model, el.id)[at];
          if (end !== undefined && (end.declaredName ?? effectiveNameOf(model, end)) === f.declaredName) continue;
        }
        const hit = byName.get(name)?.find((i) => !redefinedClosure(model, f).some((r) => r.id === i.id));
        if (hit === undefined) continue;
        // `out x;` in `action a : A`, where A has `out x;`, is A's parameter (KerML §7.4.7), wherever it is redefined again.
        const home = hit.ownerId === null ? undefined : model.get(hit.ownerId);
        if (typeof f.attrs.direction === 'string' && typeof hit.attrs.direction === 'string' && home && (isKindOf(home.eClass, 'ActionUsage') || isKindOf(home.eClass, 'ActionDefinition'))) continue;
        if (f.declaredName === undefined) {
          const taken = redefinedClosure(model, f).find((r) => r.declaredName === name);
          mk(`"${qualifiedLabel(model, el)}" redefines ${taken ? qualifiedLabel(model, taken) : `\`${name}\``} and still inherits ${qualifiedLabel(model, hit)} of the same name; \`:>> ${name}\` redefines one feature, so name both (\`:>> ${taken ? qualifiedLabel(model, taken) : name}, ${qualifiedLabel(model, hit)}\`) (SysML v2 §7.6.2).`);
          continue;
        }
        mk(`"${qualifiedLabel(model, el)}" owns ${qualifiedLabel(model, f)} and inherits ${qualifiedLabel(model, hit)} of the same name without redefining it; an owned feature's name must differ from the inherited ones (SysML v2 §7.6.2). Write \`:>> ${f.declaredName}\` to redefine it, or rename it.`);
      }
    }
    return out;
  },
};

/**
 * `assignment-to-constant` — SysML v2 §8.3.17.5 validateAssignmentActionUsage: "The featureTarget of the referent of an
 * AssignmentActionUsage must be able to have time-varying values", and a `constant` (or `readonly`) feature "must have
 * the same values on every snapshot" (§8.3.6, isConstant). `entry assign x := 5;`, `assign x := 1;` in an action, or a
 * transition's `do assign x := 2` over such an `x` asserts a change the declaration forbids; the walk and the
 * interpreter would otherwise take the new value. The target is resolved from the assignment's own scope outward.
 * Warning.
 */
export const assignmentToConstant: ValidationRule = {
  id: 'assignment-to-constant',
  description: 'An assignment changes a feature declared constant or readonly.',
  severity: 'warning',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const constant = (f: ElementRecord | undefined): boolean =>
      f !== undefined && (f.attrs.isReadonly === true || f.attrs.isConstant === true || f.attrs.isConst === true);
    const report = (where: ElementRecord, target: ElementRecord, how: string): void => {
      const word = target.attrs.isReadonly === true ? 'readonly' : 'constant';
      out.push({
        id: `assignment-to-constant#${n++}`,
        ruleId: 'assignment-to-constant',
        severity: 'warning',
        message: `${how} assigns ${qualifiedLabel(model, target)}, which is declared \`${word}\`: an assignment's target must be able to vary over time, and a ${word} feature has the same value on every snapshot (SysML v2 §8.3.17.5 validateAssignmentActionUsage).`,
        elementId: where.id,
      });
    };
    for (const el of model.userAll()) {
      if (!isUserElement(el)) continue;
      const assigned = el.eClass === 'AssignmentActionUsage' ? statementSubject(el) : undefined;
      if (assigned !== undefined) {
        const t = resolveFullName(model, assigned, el.ownerId, { exclude: el.id });
        if (constant(t)) report(el, t!, `The assignment \`${assigned} := …\``);
      } else if (el.eClass === 'TransitionUsage' && typeof el.attrs.effect === 'string') {
        const m = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(el.attrs.effect);
        if (m === null) continue;
        const t = resolveFullName(model, m[1]!, el.ownerId, { exclude: el.id });
        if (constant(t)) report(el, t!, `The effect \`do assign ${m[1]} := …\` of transition ${el.declaredName ?? qualifiedLabel(model, el)}`);
      }
    }
    return out;
  },
};

/** The definitions `el` is typed by itself, not those above them: a special that is not abstract may stand for itself. */
const definitionsAbove = (model: Model, el: ElementRecord): ElementRecord[] =>
  model
    .edgesFrom(el.id)
    .filter((e) => e.eClass === 'FeatureTyping' && e.attrs.implicit !== true)
    .flatMap((e) => (e.target ?? []).map((t) => model.get(t)))
    .filter((d): d is ElementRecord => d !== undefined);

/** Modifiers the parser keeps and Save writes back, and no check or analysis reads — each said, never dropped. */
const UNREAD_MODIFIERS: ReadonlyArray<[string, string, string]> = [
  ['isPortion', 'portion', 'a portion of an occurrence (§7.9.2)'],
  ['isDerived', 'derived', 'a feature whose values are computed from others (§7.6.1)'],
  ['isVar', 'var', 'a variable feature (KerML §7.3.4)'],
  ['isConstant', 'constant', 'a feature whose value does not change over time (§7.6.3)'],
  ['isEvent', 'event', 'an event occurrence (§7.9.4)'],
  ['isMember', 'member', 'a member that is not a feature of its owner (§7.5)'],
  ['isSufficient', 'all', 'a sufficient type, classifying every instance with its features (KerML §7.3.2)'],
];

const valueOf = (el: ElementRecord): unknown => el.attrs.valueText ?? el.attrs.value ?? el.attrs.defaultValue ?? el.attrs.initialValue;

/**
 * The value of `require constraint c = m < 4;`: the parser reads it as a nameless feature after the constraint, which has
 * no body then. (`assume` and `assert` too.)
 */
function valueBeside(model: Model, el: ElementRecord): unknown {
  if (el.attrs.declares !== 'constraint' || el.attrs.expression !== undefined || model.children(el.id).length > 0) return undefined;
  const siblings = el.ownerId === null ? [] : model.children(el.ownerId);
  const next = siblings[siblings.findIndex((s) => s.id === el.id) + 1];
  if (next === undefined || next.declaredName !== undefined || next.attrs.keywordless !== true) return undefined;
  return valueOf(next);
}

/**
 * `constraint-value-not-read` — `constraint c = m < 4;`. The value of a constraint is not its condition: a check, a proof
 * and a report read the expression in its body. Said, for the text looks like a condition that is judged. Info.
 */
export const constraintValueNotRead: ValidationRule = {
  id: 'constraint-value-not-read',
  description: 'A constraint has its condition written as a value (`constraint c = m < 4;`), which no check reads.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || !(el.eClass === 'ConstraintUsage' || el.eClass === 'ConstraintDefinition')) continue;
      // An actor and a stakeholder are read as constraints of that role: theirs is a value.
      if (el.attrs.requirementRole === 'actor' || el.attrs.requirementRole === 'stakeholder') continue;
      const value = valueOf(el) ?? valueBeside(model, el);
      if (value === undefined || value === '') continue;
      out.push({
        id: `constraint-value-not-read#${out.length}`,
        ruleId: 'constraint-value-not-read',
        severity: 'info',
        message: `${qualifiedLabel(model, el)} has a value, \`${String(value)}\`, and no check reads the value of a constraint: a check reads what its body says, \`{ ${String(value)} }\`.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/**
 * `modifier-not-read` — a usage written with a modifier the tool accepts and keeps but does not read in any check:
 * `portion`, `derived`, `var`, `event`, `member`, `all`. No verdict depends on it, so a reader is told rather than
 * left to assume the checks took it into account. (A definition with a usage-only modifier is
 * `definition-usage-prefix`'s.) Info.
 */
export const modifierNotRead: ValidationRule = {
  id: 'modifier-not-read',
  description: 'A usage carries a modifier (portion, derived, var, constant, event, member, all, abstract, ordered, …) that no check reads.',
  severity: 'info',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const directedPorts: ElementRecord[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || isRelationship(el.eClass)) continue;
      const isDef = isKindOf(el.eClass, 'Definition');
      for (const [k, w, what] of UNREAD_MODIFIERS) {
        if (el.attrs[k] !== true || (isDef && k !== 'isSufficient')) continue;
        out.push({
          id: `modifier-not-read#${n++}`,
          ruleId: 'modifier-not-read',
          severity: 'info',
          message: `${qualifiedLabel(model, el)} is written \`${w}\` (${what}); the keyword is kept and saved, and no check or analysis reads it, so no verdict takes it into account.`,
          elementId: el.id,
        });
      }
      if (isDef) continue;
      const say = (w: string, what: string, read: string): void => {
        out.push({ id: `modifier-not-read#${n++}`, ruleId: 'modifier-not-read', severity: 'info', message: `${qualifiedLabel(model, el)} is written \`${w}\` (${what}); ${read}.`, elementId: el.id });
      };
      // An abstract usage: its values are values of features that subset it (§7.6.3). A variation is abstract already, and a
      // connector may leave out its ends for it (`connector-endpoints`).
      if (el.attrs.isAbstract === true && el.attrs.isVariation !== true) say('abstract', 'its values are those of features that subset it, §7.6.3', 'the checks read it as they read one that is not');
      else if (['PartUsage', 'ItemUsage', 'PortUsage'].includes(el.eClass)) {
        const of = definitionsAbove(model, el).find((d) => d.attrs.isAbstract === true && d.attrs.isVariation !== true && isUserElement(d));
        const at = of === undefined ? [] : effectiveFeatures(model, el.id).filter((f) => f.attrs.defaultValue === true && isUserElement(f) && whereNamed(model, f.id).uses.some((u) => !u.joins && u.by.length > 0));
        if (of !== undefined && at.length > 0) {
          const names = at.map((f) => `\`${effectiveNameOf(model, f)}\``);
          const named = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
          out.push({ id: `modifier-not-read#${n++}`, ruleId: 'modifier-not-read', severity: 'info', message: `${qualifiedLabel(model, of)} is written \`abstract\`, so what ${qualifiedLabel(model, el)} stands for is of a special of it (KerML §7.3.2); the checks read ${named} at the default given there, which a special may replace.`, elementId: el.id });
        }
      }
      const words = Array.isArray(el.attrs.modifiers) ? el.attrs.modifiers.map(String) : [];
      if (words.includes('ordered')) say('ordered', 'its values have an order, §7.6.3', 'no check or analysis reads the order');
      if (words.includes('nonunique')) say('nonunique', 'a value may occur more than once, §7.6.3', 'it is checked against the feature it subsets and on an individual, and every count takes its values as distinct');
      if (el.eClass === 'StateUsage') {
        if (el.attrs.isRef === true) say('ref', 'a state performed elsewhere, §7.6.3', 'the walk performs it here, as one of its own');
        const m = statedRange(el);
        if (m && !(m.lo === 1 && m.hi === 1)) say(`[${String(el.attrs.multiplicity)}]`, 'how many performances it has, §7.6.3', 'the walk enters it whenever a transition leads to it, and counts none');
      }
      if (el.eClass === 'PortUsage' && typeof el.attrs.direction === 'string' && directedFeaturesOf(model, el.id).length > 0) directedPorts.push(el);
    }
    // Once a model: an exported one may write it on every port.
    const p = directedPorts[0];
    if (p !== undefined) {
      const more = directedPorts.length > 1 ? ` (and ${directedPorts.length - 1} more port${directedPorts.length > 2 ? 's' : ''})` : '';
      out.push({ id: `modifier-not-read#${n++}`, ruleId: 'modifier-not-read', severity: 'info', message: `${qualifiedLabel(model, p)}${more} is written \`${String(p.attrs.direction)}\` (a direction on the port itself, §7.12.1); its features have directions of their own, and the interface checks read those.`, elementId: p.id });
    }
    return out;
  },
};

/**
 * `setting-not-read` — text the loader keeps and Save writes back but no check or analysis reads (the setting
 * inventory of 2026-12-21): the `to` target of a `send` or `perform` action (§7.17.7), the `to` of a `send … to`
 * usage, an import's filter conditions (§7.5.4, `import P::*[@M];` — names are resolved as if unfiltered), and a
 * `first`/`then` prefix that stands for no succession (a `first` prefix, or a `then` with no action member before
 * it, or in a state body). Info, so that no verdict is read as having taken it into account.
 */
export const settingNotRead: ValidationRule = {
  id: 'setting-not-read',
  description: 'A kept setting (send/perform target, import filter, a first/then prefix with no succession) that no check reads.',
  severity: 'info',
  run(model) {
    let n = 0;
    const out: Diagnostic[] = [];
    const say = (el: ElementRecord, what: string): void => {
      out.push({
        id: `setting-not-read#${n++}`,
        ruleId: 'setting-not-read',
        severity: 'info',
        message: `${qualifiedLabel(model, el)}: ${what} is kept and saved, and no check or analysis reads it, so no verdict takes it into account.`,
        elementId: el.id,
      });
    };
    const thenTargets = new Set<string>();
    for (const el of model.userAll()) if (el.attrs.thenPrefix === true) for (const t of el.target ?? []) thenTargets.add(t);
    for (const el of model.userAll()) {
      if (!isUserElement(el)) continue;
      if (typeof el.attrs.actionTarget === 'string') say(el, `the \`to ${el.attrs.actionTarget}\` target`);
      if (el.attrs.initialValue === true && el.attrs.value !== undefined && !el.eClass.endsWith('ActionUsage')) {
        out.push({ id: `setting-not-read#${n++}`, ruleId: 'setting-not-read', severity: 'info', message: `${qualifiedLabel(model, el)}: its value is an initial one (\`:=\`, §7.13.4) and may change later; the checks of values take it as the value throughout, and a dwell named by it is refused.`, elementId: el.id });
      }
      if (typeof el.attrs.sendTarget === 'string') say(el, `the \`to ${el.attrs.sendTarget}\` target`);
      if (typeof el.attrs.payloadNew === 'string') say(el, `what \`new ${statementSubject(el) ?? ''}(${el.attrs.payloadNew})\` gives the item sent`);
      if (Array.isArray(el.attrs.filters) && el.attrs.filters.length > 0) say(el, `the import filter \`[${el.attrs.filters.join('][')}]\` (names are resolved as if unfiltered)`);
      if (el.attrs.succession === 'first') say(el, 'the `first` prefix');
      // Between parts, a succession flow is checked as the flow it is; only a run of an action follows its order.
      const at = el.attrs.successionFlow === true && el.ownerId !== null ? model.get(el.ownerId) : undefined;
      if (el.attrs.successionFlow === true && at?.eClass !== 'ActionUsage' && at?.eClass !== 'ActionDefinition') say(el, 'the order `succession flow` gives its two ends');
      if (el.attrs.succession === 'then' && !thenTargets.has(el.id)) say(el, 'the `then` prefix (no action member before it to follow)');
    }
    return out;
  },
};

/**
 * `library-name-not-imported` — KerML §8.2.3.5.4: a name is resolved among what its namespace declares, inherits and
 * imports. `attribute m : Real;` with no import of `ScalarValues` names nothing there; this tool takes the element the
 * bundled library has under the name, which another tool refuses. One finding per root, listing the names. Info.
 */
export const libraryNameNotImported: ValidationRule = {
  id: 'library-name-not-imported',
  description: 'A bare library name used where no import brings it in, found by the library index.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    const byRoot = new Map<ElementId, Map<string, string>>();
    const first = new Map<ElementId, ElementId>();
    for (const el of model.userAll()) {
      if (!isUserElement(el)) continue;
      const names = Array.isArray(el.attrs.unimportedNames) ? el.attrs.unimportedNames.filter((x): x is string => typeof x === 'string') : [];
      if (typeof el.attrs.type === 'string' && isUnimportedLibraryName(model, el.attrs.type, el.ownerId, el.id)) names.push(el.attrs.type.trim());
      if (names.length === 0) continue;
      let root = el;
      for (let o = el.ownerId; o !== null; o = root.ownerId) {
        const up = model.get(o);
        if (up === undefined) break;
        root = up;
      }
      if (!first.has(root.id)) first.set(root.id, el.id);
      const found = byRoot.get(root.id) ?? new Map<string, string>();
      for (const n of names) {
        const lib = findLibraryType(model, n);
        if (lib) found.set(n, model.qualifiedName(lib.id));
      }
      byRoot.set(root.id, found);
    }
    let n = 0;
    for (const [root, names] of byRoot) {
      if (names.size === 0) continue;
      const list = [...names].map(([k, v]) => `\`${k}\` as ${v}`).join(', ');
      out.push({
        id: `library-name-not-imported#${n++}`,
        ruleId: 'library-name-not-imported',
        severity: 'info',
        message: `${qualifiedLabel(model, model.get(root)!)} uses library names no import brings into scope, read by the library's own index: ${list}. Another tool may refuse them (KerML §8.2.3.5.4).`,
        elementId: first.get(root)!,
      });
    }
    return out;
  },
};

/**
 * `import-visibility` — SysML v2 §7.5.3: "The visibility of an import is always shown explicitly by placing the keyword
 * private, protected, or public before the import declaration" (BNF `Import = visibility = VisibilityIndicator 'import'
 * …`). An import without one is read as `private`, the default of the abstract syntax. Info.
 */
export const importVisibility: ValidationRule = {
  id: 'import-visibility',
  description: 'An import written without private, protected or public.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || (el.eClass !== 'NamespaceImport' && el.eClass !== 'MembershipImport')) continue;
      if (typeof el.attrs.visibility === 'string' || typeof el.attrs.importedName !== 'string') continue;
      out.push({
        id: `import-visibility#${out.length}`,
        ruleId: 'import-visibility',
        severity: 'info',
        message: `\`import ${el.attrs.importedName};\` states no visibility, which SysML v2 §7.5.3 requires; it is read as \`private import ${el.attrs.importedName};\`.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/**
 * `nonunique-over-unique` — KerML validateSubsettingUniquenessConformance: a feature that subsets or redefines a unique
 * one is unique, its values being among the other's, which admit no repetition (SysML v2 §7.6.3: a usage is unique
 * unless written `nonunique`). Only an explicit general of the model is judged. Warning.
 */
export const nonuniqueOverUnique: ValidationRule = {
  id: 'nonunique-over-unique',
  description: 'A nonunique feature subsets or redefines a unique one.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    const nonunique = (f: ElementRecord): boolean =>
      f.attrs.isNonunique === true || (Array.isArray(f.attrs.modifiers) && f.attrs.modifiers.includes('nonunique'));
    // A feature that states nothing inherits what it redefines states.
    const isNonunique = (f: ElementRecord): boolean => nonunique(f) || redefinedClosure(model, f).some(nonunique);
    for (const rel of model.userAll()) {
      if (!isUserElement(rel) || (rel.eClass !== 'Subsetting' && rel.eClass !== 'Redefinition' && rel.eClass !== 'ReferenceSubsetting')) continue;
      const sub = model.get(rel.source?.[0] ?? '');
      const sup = model.get(rel.target?.[0] ?? '');
      if (!sub || !sup || !isUserElement(sup) || sub.attrs.implicit === true || !nonunique(sub) || isNonunique(sup)) continue;
      out.push({
        id: `nonunique-over-unique#${out.length}`,
        ruleId: 'nonunique-over-unique',
        severity: 'warning',
        message: `${qualifiedLabel(model, sub)} is \`nonunique\` and ${rel.eClass === 'Redefinition' ? 'redefines' : 'subsets'} ${qualifiedLabel(model, sup)}, which is unique: its values are among the other's, which admit no repetition (KerML validateSubsettingUniquenessConformance).`,
        elementId: sub.id,
      });
    }
    return out;
  },
};

/**
 * `value-type-not-found` — an attribute typed by a name nothing loaded has (`attribute r : Gone;`). The name is kept as
 * text and the file loads, since a value type may live in a package not given to the tool; but no check reads the type,
 * so it is said. A part, port or item typed so is an error (`unresolved-type-ref`), and a name an import withholds is
 * `mapper/import-visibility`. Asked only with the library loaded. Info.
 */
export const valueTypeNotFound: ValidationRule = {
  id: 'value-type-not-found',
  description: 'An attribute is typed by a name nothing loaded has.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    if (!model.hasLibrary) return out;
    for (const el of model.userAll()) {
      if (!isUserElement(el) || (el.eClass !== 'AttributeUsage' && el.eClass !== 'AttributeDefinition') || typeof el.attrs.type !== 'string') continue;
      const type = el.attrs.type.trim();
      if (type === '' || model.relationshipsFrom(el.id).some((r) => r.eClass === 'FeatureTyping')) continue;
      if (resolveDeclaredTypeName(model, type, el.ownerId, el.id)) continue;
      if (resolveFullName(model, type, el.ownerId, { exclude: el.id, allowNonPublicImports: true })) continue;
      out.push({
        id: `value-type-not-found#${out.length}`,
        ruleId: 'value-type-not-found',
        severity: 'info',
        message: `${qualifiedLabel(model, el)} is typed by \`${type}\`, which names nothing loaded: the name is kept as text and no check reads the attribute's type.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/**
 * `trigger-not-declared` — SysML v2 §7.17.8: an accept written with a single name (`accept Go then b;`) names the
 * DEFINITION of what it accepts, not an event. A name nothing loaded has leaves the payload without a type; the walks
 * still take it as an event of that name, so it is said. A typed payload (`accept x : T`) is judged by
 * `accept-payload-unresolved`. Info.
 */
export const triggerNotDeclared: ValidationRule = {
  id: 'trigger-not-declared',
  description: 'An accept names a type nothing loaded has.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    if (!model.hasLibrary) return out;
    for (const el of model.userAll()) {
      if (!isUserElement(el)) continue;
      let name: unknown;
      if (el.eClass === 'TransitionUsage') name = typeof el.attrs.payloadName === 'string' || el.attrs.changeTrigger === true ? undefined : el.attrs.trigger;
      else if (el.eClass === 'AcceptActionUsage' && el.attrs.actionKind === 'accept') {
        name = model.relationshipsFrom(el.id).some((r) => r.eClass === 'FeatureTyping') || typeof el.attrs.typeRef === 'string' ? undefined : statementSubject(el);
      }
      const sent = el.eClass === 'SendActionUsage' && el.attrs.actionKind === 'send' ? statementSubject(el) : undefined;
      if (sent !== undefined) {
        if (resolveFullName(model, sent, el.ownerId, { exclude: el.id }) !== undefined || findLibraryType(model, sent) !== undefined) continue;
        out.push({
          id: `trigger-not-declared#${out.length}`,
          ruleId: 'trigger-not-declared',
          severity: 'info',
          message: `${qualifiedLabel(model, el)} sends \`${sent}\`, which names nothing loaded (SysML v2 §7.17.7): what is sent has no type a receiver could accept.`,
          elementId: el.id,
        });
        continue;
      }
      if (typeof name !== 'string' || !/^[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*$/.test(name.trim())) continue;
      if (resolveFullName(model, name.trim(), el.id) !== undefined || findLibraryType(model, name.trim()) !== undefined) continue;
      out.push({
        id: `trigger-not-declared#${out.length}`,
        ruleId: 'trigger-not-declared',
        severity: 'info',
        message: `${qualifiedLabel(model, el)} accepts \`${name.trim()}\`, which names nothing loaded: an accept's single name is the type of what it accepts (SysML v2 §7.17.8). The walks take it as an event of that name.`,
        elementId: el.id,
      });
    }
    return out;
  },
};

/** Words of the expression notation that name nothing (KerML §8.2.5.8). */
const EXPRESSION_WORDS = new Set([
  'if', 'else', 'and', 'or', 'xor', 'not', 'implies', 'true', 'false', 'null', 'new', 'all', 'istype', 'hastype', 'as', 'meta', 'in', 'out',
  'inout', 'return', 'about', 'default', 'ref', 'attribute', 'private', 'doc',
]);

/**
 * The first name of every path an expression's text reads: `a` of `a.b`, `Q::x` whole, the arguments and the function of
 * `min(a, b)`, the items of a list, what stands in an `->op(…)` or a body `{in x; x + a}` (whose own `x` is left out).
 * Read off the text, as the expression reader takes only a part of the notation. Left out: strings, what `[…]` holds (a
 * unit or an index), a later step (after `.`, `->`), and the name of a named argument (`f(x = 1)`).
 */
export function headNamesOf(text: string): string[] {
  const t = text.replace(/"(?:[^"\\]|\\.)*"/g, ' 0 ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  const name = "(?:[A-Za-z_]\\w*|'(?:[^'\\\\]|\\\\.)+')";
  const locals = new Set<string>();
  if (t.includes('{')) for (const m of t.matchAll(new RegExp(`\\b(?:in|out|inout|attribute|ref|private)\\s+(${name})`, 'g'))) locals.add(m[1]!);
  const out: string[] = [];
  let bracket = 0;
  let last = 0;
  for (const m of t.matchAll(new RegExp(`${name}(?:\\s*::\\s*${name})*`, 'g'))) {
    for (const ch of t.slice(last, m.index)) bracket += ch === '[' ? 1 : ch === ']' ? -1 : 0;
    const before = t.slice(0, m.index).trimEnd();
    const after = t.slice(m.index + m[0].length).trimStart();
    last = m.index + m[0].length;
    if (bracket > 0 || EXPRESSION_WORDS.has(m[0]) || locals.has(m[0])) continue;
    if (/\d$/.test(t.slice(0, m.index))) continue; // the exponent of `1e3`
    // `2.` ends a number, and the `c1.` of `c1.pb` a name.
    if ((before.endsWith('.') && !/(?:^|[^\w'])\d+\.$/.test(before)) || before.endsWith('->') || before.endsWith('::')) continue;
    if (/^=(?!=)/.test(after) && /[(,]$/.test(before)) continue;
    // The spaces around `::` go; the ones in a quoted name are part of it.
    out.push(m[0].replace(/'(?:[^'\\]|\\.)+'|\s+/g, (x) => (x.startsWith("'") ? x : '')));
  }
  return out;
}

/** What `name`, the name of a feature that `el` or what it stands in would inherit, is called there: `cc` after `attribute cc :>> c;`. */
function calledOtherwise(model: Model, el: ElementRecord, name: string): string | undefined {
  for (const at of model.ancestors(el.id)) {
    const f = effectiveFeatures(model, at.id).find((x) => [...redefinedClosure(model, x)].some((g) => g.declaredName === name && g.attrs.visibility !== 'private'));
    if (f !== undefined) return effectiveNameOf(model, f);
  }
  return undefined;
}

/**
 * `value-name-unresolved` — a feature value reads a name nothing in scope or in the library has (`attribute e : Real =
 * nosuch + 1;`). KerML §8.2.3.5: a feature reference in an expression is resolved in the feature's scope. Only the first
 * step of each path is judged (a later one is `unresolved-value-chain`'s), and nothing where a supertype is unresolved,
 * which could have declared the name. Warning.
 */
export const valueNameUnresolved: ValidationRule = {
  id: 'value-name-unresolved',
  description: 'A feature value reads a name that resolves to nothing.',
  severity: 'warning',
  run(model) {
    const out: Diagnostic[] = [];
    if (!model.hasLibrary) return out;
    const holed = (id: ElementId | null): boolean => {
      for (let cur = id; cur !== null; cur = model.get(cur)?.ownerId ?? null) {
        const e = model.get(cur);
        if (e === undefined) return false;
        for (const x of [e, ...generalizationsOf(model, e.id)]) {
          if (x.attrs.isLibrary !== true && (x.attrs.typeRef !== undefined || x.attrs.specializes !== undefined || x.attrs.redefines !== undefined || x.attrs.references !== undefined)) return true;
        }
        for (const c of model.children(cur)) {
          if ((c.eClass === 'NamespaceImport' || c.eClass === 'MembershipImport') && (c.target ?? []).length === 0) return true;
        }
      }
      return false;
    };
    for (const el of model.userAll()) {
      if (!isUserElement(el) || !isKindOf(el.eClass, 'Usage') || typeof el.attrs.value !== 'string') continue;
      for (const head of new Set(headNamesOf(el.attrs.value))) {
        const plain = head.replace(/'/g, '');
        if (plain === '' || resolveFullName(model, head, el.id) !== undefined || findLibraryType(model, plain) !== undefined) continue;
        if (head.includes('::')) {
          // `engine::e4` where `engine` is redefined here with variants of its own; a word an enumeration lacks is
          // `enum-value-not-member`'s.
          if (resolveQualifiedNameFull(model, plain) !== undefined || resolveFullName(model, head, el.ownerId, { current: true }) !== undefined) continue;
          if (resolveFullName(model, head.slice(0, head.lastIndexOf('::')), el.id)?.eClass === 'EnumerationDefinition') continue;
        }
        if (namesStatementLocal(model, plain, el.ownerId) || namedInContext(model, head, el.ownerId, el.id) !== undefined) continue;
        if (holed(el.id)) continue;
        const now = calledOtherwise(model, el, plain);
        out.push({
          id: `value-name-unresolved#${out.length}`,
          ruleId: 'value-name-unresolved',
          severity: 'warning',
          message: `The value \`${el.attrs.value}\` of ${qualifiedLabel(model, el)} reads \`${head}\`, ${now === undefined ? 'which names nothing in scope, so the value is not determined' : `which a redefinition calls \`${now}\` here. This tool reads it as that one; the standard finds it by the new name alone, so write \`${now}\``}.`,
          elementId: el.id,
        });
      }
    }
    return out;
  },
};

/**
 * `feature-not-accessible` — a connector end or a subsetting names a feature of a definition its own context is not: the
 * `a` of `connect V::a to b;` or `part c :> V::a;` written where nothing is a `V`. A feature has values only in the things
 * its owner types, so the path has to say which `V` (`v.a`) (KerML validateConnectorTypeFeaturing,
 * validateSubsettingFeaturingTypes). Judged only for a feature a definition owns, named without a chain; a variant or an
 * enumerated value is named by its definition legally (§7.6.7, §7.8), and a reference subsetting (`exhibit
 * VehicleStates::operating`, §7.18.4) is not read here. Info: this tool reads the feature as one quantity that every `V`
 * shares.
 */
export const featureNotAccessible: ValidationRule = {
  id: 'feature-not-accessible',
  description: 'A connector end or subsetting names a feature of a definition its context is not.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    const withheld = (featureId: ElementId | undefined, from: ElementId | null): ElementRecord | undefined => {
      const f = featureId === undefined ? undefined : model.get(featureId);
      if (!f || !isUserElement(f) || f.attrs.implicit === true || f.attrs.isVariant === true || !isKindOf(f.eClass, 'Usage')) return undefined;
      const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
      if (!owner || !isKindOf(owner.eClass, 'Definition') || isEnumeratedValue(f, owner)) return undefined;
      for (let cur = from; cur !== null; cur = model.get(cur)?.ownerId ?? null) {
        if (cur === owner.id || generalizationsOf(model, cur).some((g) => g.id === owner.id)) return undefined;
      }
      return f;
    };
    const say = (el: ElementRecord, where: string, f: ElementRecord): void => {
      const owner = model.get(f.ownerId!)!;
      out.push({
        id: `feature-not-accessible#${out.length}`,
        ruleId: 'feature-not-accessible',
        severity: 'info',
        message: `${where} ${effectiveQualifiedName(model, f.id)}, a feature of the definition ${owner.declaredName ?? qualifiedLabel(model, owner)}, where nothing is one; it is read as one feature every ${owner.declaredName ?? 'such thing'} shares. SysML names it through a usage (\`x.${effectiveNameOf(model, f) ?? 'f'}\`) (KerML validateConnectorTypeFeaturing, validateSubsettingFeaturingTypes).`,
        elementId: el.id,
      });
    };
    for (const el of model.userAll()) {
      if (!isUserElement(el) || el.attrs.implicit === true) continue;
      if (['ConnectionUsage', 'InterfaceUsage', 'BindingConnectorAsUsage', 'Flow', 'SuccessionFlow', 'Succession'].includes(el.eClass)) {
        const said = new Set<ElementId>();
        const read = (id: ElementId | undefined, chain: unknown): void => {
          // `V::a.o`: the chain starts at `V::a`, and that is the feature the context has to have.
          const first = typeof chain === 'string' ? /^(?:'(?:\\.|[^'\\])*'|[^.'])+/.exec(chain)?.[0] : undefined;
          const at = first !== undefined ? resolveFullName(model, first, el.ownerId, { exclude: el.id })?.id : id;
          const f = chain === undefined || first !== undefined ? withheld(at, el.ownerId) : undefined;
          if (!f || said.has(f.id)) return;
          said.add(f.id);
          say(el, `${qualifiedLabel(model, el)} connects`, f);
        };
        read(el.source?.[0], el.attrs.sourceChain);
        read(el.target?.[0], el.attrs.targetChain);
        if (!el.source?.length && !el.target?.length) {
          for (const e of model.children(el.id).filter((c) => c.attrs.isEnd === true))
            for (const r of model.relationshipsFrom(e.id).filter((x) => x.eClass === 'ReferenceSubsetting')) read(r.target?.[0], r.attrs.chain);
        }
      } else if (el.eClass === 'Subsetting' && el.attrs.chain === undefined) {
        const src = model.get(el.source?.[0] ?? '');
        const f = src && isUserElement(src) ? withheld(el.target?.[0], src.ownerId) : undefined;
        if (f) say(src!, `${qualifiedLabel(model, src!)} subsets`, f);
      }
    }
    return out;
  },
};

/**
 * `send-payload-is-type` — SysML v2 §7.17.7: the payload of a send action is an EXPRESSION whose result is sent.
 * `send Go via p;` where `Go` is a definition names a type, not a value (`send new Go() via p;` makes one). The walks
 * and the interface checks read both alike, as sending some `Go`, and the first is said. Info.
 */
export const sendPayloadIsType: ValidationRule = {
  id: 'send-payload-is-type',
  description: 'A send names a definition where the payload is a value.',
  severity: 'info',
  run(model) {
    const out: Diagnostic[] = [];
    for (const el of model.userAll()) {
      if (!isUserElement(el) || el.eClass !== 'SendActionUsage' || el.attrs.actionKind !== 'send' || el.attrs.payloadNew !== undefined) continue;
      const name = statementSubject(el);
      const t = name === undefined ? undefined : resolveFullName(model, name, el.ownerId, { exclude: el.id });
      if (!t || !isKindOf(t.eClass, 'Definition')) continue;
      out.push({
        id: `send-payload-is-type#${out.length}`,
        ruleId: 'send-payload-is-type',
        severity: 'info',
        message: `${qualifiedLabel(model, el)} sends \`${name}\`, a definition, where SysML v2 §7.17.7 takes an expression that gives a value; it is read as sending some ${name}.`,
        elementId: el.id,
      });
    }
    return out;
  },
};
