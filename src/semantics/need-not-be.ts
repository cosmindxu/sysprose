/**
 * What is said in something that need not be there is no fact of what is around it.
 *
 * `part h [0..1] { bind b.k = a.o; }`: k is the o of a where there is an h, and without one nobody says so. It is the same in one of several
 * variants, at each step on the way from the statement up to what it speaks of, and in a type of which there need be none. Such a binding,
 * and a reference by which such a part speaks of what is around it, `part h : Harness [0..1] { ref part :>> x = a; }`, is taken out of the
 * reading that every check is handed, and leaves a note ({@link ./said-beside}): it is told as not read, and no word leaves that could be another
 * by it. A special that says that there is one, `part :>> h [1];`, has the binding. What is asserted in such a part keeps its own
 * verdict, and is no fact of the rest ({@link saidOnlyThere}, asked by ./obligations).
 */
import { isDefinition, isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { firstNamed, isPackage, maybeNone, namesOf, statedBy } from './connected-ends';
import { isBindingEdge } from './connectors';
import { unreadText } from './calculation-calls';
import { partsOf, tokensOf, WORDS } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { AGAIN, named } from './one-thing';
import { readingFrom } from './path-values';
import { isWhole, ownAt, pairsOf } from './said-beside';
import { unquoteName } from '@core/index';

const isUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
const isAskedOnly = (e: ElementRecord): boolean => /^(?:Requirement|Constraint|Calculation|Concern|View|Metadata)|Case/.test(e.eClass) || e.attrs.requirementRole !== undefined;

/** What `el` stands in, from the nearest up to the type or the part of a package. */
function stepsUp(model: Model, el: ElementRecord): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (let o = el.ownerId === null ? undefined : model.get(el.ownerId); o !== undefined && !isPackage(o); o = o.ownerId === null ? undefined : model.get(o.ownerId)) {
    out.push(o);
    if (isDefinition(o.eClass)) break;
  }
  return out;
}

/** Which things of a model have to be there. */
class There {
  private readonly types = new Map<ElementId, boolean>();
  private users: Map<ElementId, ElementRecord[]> | undefined;
  constructor(private readonly model: Model) {}

  /** Need there be no `step`: one that may be none, a variant, or a type that nothing has to be of? */
  isOpen(step: ElementRecord): boolean {
    return isDefinition(step.eClass) ? !this.hasOne(step) : isUsage(step.eClass) && (step.attrs.isVariant === true || maybeNone(this.model, step));
  }
  private hasOne(type: ElementRecord): boolean {
    const known = this.types.get(type.id);
    if (known !== undefined) return known;
    // One that has itself in it is there by another alone.
    this.types.set(type.id, false);
    if (this.users === undefined) {
      this.users = new Map();
      for (const u of this.model.all()) if (isUser(u) && isUsage(u.eClass)) for (const g of generalizationsOf(this.model, u.id)) if (isUser(g) && isDefinition(g.eClass)) this.users.set(g.id, [...(this.users.get(g.id) ?? []), u]);
    }
    const is = (this.users.get(type.id) ?? []).some((u) => { const way = [u, ...stepsUp(this.model, u)]; return !way.some((s) => isAskedOnly(s) || this.isOpen(s)); });
    this.types.set(type.id, is);
    return is;
  }

  /** The steps from `el` up that need not be there, below something that `ends` name: each end by how many steps up what has it is. */
  open(steps: readonly ElementRecord[], ends: readonly number[]): ElementRecord[] {
    const highest = Math.max(...ends);
    return steps.filter((s, k) => k < highest && this.isOpen(s));
  }
}

/**
 * How many of `steps` have to be gone up to the one that the feature `id` is of: all, where it is of none. A name by a type,
 * `bind Supply::level = Sink::level;`, is that of what the type around it has.
 */
function levelOf(model: Model, steps: readonly ElementRecord[], id: ElementId): number {
  const line = new Set([id, ...model.ancestors(id).map((a) => a.id)]);
  const owners = new Set([...line].map((x) => model.get(x)?.ownerId));
  const k = steps.findIndex((s) => line.has(s.id) || generalizationsOf(model, s.id).some((g) => isUser(g) && owners.has(g.id)));
  if (k >= 0) return k;
  const isOfType = model.ancestors(id).some((a) => isDefinition(a.eClass));
  return isOfType && steps.length > 0 && isDefinition(steps.at(-1)!.eClass) ? steps.length - 1 : steps.length;
}

/** Is `id` a thing of a package, and neither of a type nor of one of `steps`? */
const isOfPackage = (model: Model, steps: readonly ElementRecord[], id: ElementId): boolean =>
  !model.ancestors(id).some((a) => (isDefinition(a.eClass) && !isPackage(a)) || steps.some((s) => s.id === a.id)) && !steps.some((s) => s.id === id);

const sentence = (model: Model, step: ElementRecord): string => {
  const name = `\`${effectiveNameOf(model, step) ?? 'a part without a name'}\``;
  return isDefinition(step.eClass) ? `there need be no ${name}, and what is said in one of things around it is said by nobody then`
    : step.attrs.isVariant === true ? `${name} is one of several variants, and what is said in it of things around it is said by nobody where another is chosen`
    : `${name} need not be there, and what is said in it of things around it is said by nobody then`;
};

const mayNotBe = (model: Model, s: ElementRecord): boolean => !isDefinition(s.eClass) && (s.attrs.isVariant === true || maybeNone(model, s));

/** Does `el` stand in something that need not be there, or need it not be there itself? */
export const standsInWhatNeedNotBe = (model: Model, el: ElementRecord): boolean => [el, ...stepsUp(model, el)].some((s) => mayNotBe(model, s));

/**
 * How many of `steps` have to be gone up to what each name of `text` is of, written in the one at `from`: and to what each of those is
 * worked out from, for by `attribute gap : Real = b.k - a.o; assert constraint { gap <= 1.0 }` the k of b is no more than so much.
 */
function levelsOf(model: Model, steps: readonly ElementRecord[], text: string, from = 0, seen: ReadonlySet<ElementId> = new Set(), inside: readonly ElementId[] = []): number[] {
  return tokensOf(text).flatMap((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return [];
    const [first, ...rest] = partsOf(t.text).map((n) => unquoteName(n)!);
    const its = t.text.includes('::') ? undefined : inside.map((id) => firstNamed(model, id, first!)).find((g) => g !== undefined);
    if (its !== undefined) return [from, ...(rest.length > 0 ? [] : levelsOfValue(model, steps, its, from, seen))];
    const k = t.text.includes('::') ? -1 : steps.findIndex((s, i) => i >= from && firstNamed(model, s.id, first!) !== undefined);
    if (k < 0) return [steps.length];
    let f = firstNamed(model, steps[k]!.id, first!);
    for (const name of rest) f = f === undefined ? undefined : firstNamed(model, f.id, name);
    return [k, ...(f === undefined || rest.length > 0 ? [] : levelsOfValue(model, steps, f, k, seen))];
  });
}
/** The same of the value of `f`, a feature of the step at `k` or of something in it, which has the names in the value first. */
function levelsOfValue(model: Model, steps: readonly ElementRecord[], f: ElementRecord, k: number, seen: ReadonlySet<ElementId> = new Set()): number[] {
  const value = seen.has(f.id) || isWhole(f) ? undefined : statedBy(model, f)?.attrs.value;
  if (typeof value !== 'string') return [];
  const inside: ElementId[] = [];
  for (let o = f.ownerId === null ? undefined : model.get(f.ownerId); o !== undefined && o.id !== steps[k]!.id; o = o.ownerId === null || isDefinition(o.eClass) ? undefined : model.get(o.ownerId)) {
    // A number of a package is there whatever else is.
    if (isPackage(o)) return [];
    inside.push(o.id);
  }
  return levelsOf(model, steps, value, k, new Set([...seen, f.id]), inside);
}

/** Why what `el` asserts is no fact of what it names: it stands in something that need not be there, and that is around it. */
export function saidOnlyThere(model: Model, el: ElementRecord): string | undefined {
  const { expression } = el.attrs;
  const around = stepsUp(model, el);
  if (typeof expression !== 'string' || !around.some((s) => mayNotBe(model, s))) return undefined;
  const levels = levelsOf(model, around, expression);
  const open = levels.length === 0 ? undefined : around.find((s, k) => k < Math.max(...levels) && mayNotBe(model, s));
  return open === undefined ? undefined : sentence(model, open);
}

/** The same of what `u` says of something that `top` has, around it. */
export function saidOnlyUpTo(model: Model, u: ElementRecord, top: ElementId): string | undefined {
  const steps = [u, ...stepsUp(model, u)];
  const k = steps.findIndex((s) => s.id === top);
  const open = steps.slice(0, k < 0 ? steps.length : k).find((s) => mayNotBe(model, s));
  return open === undefined ? undefined : sentence(model, open);
}

/** Is the value of `f`, a feature of `holder`, worked out from what is around `holder`: named there, or what a reference or an end of it is? */
function isFromAround(model: Model, holder: ElementRecord, f: ElementRecord, seen: ReadonlySet<ElementId> = new Set()): boolean {
  const value = seen.has(f.id) ? undefined : statedBy(model, f)?.attrs.value;
  return typeof value === 'string' && tokensOf(value).some((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return false;
    const g = t.text.includes('::') ? undefined : firstNamed(model, holder.id, unquoteName(partsOf(t.text)[0]!)!);
    return g === undefined || (isWhole(g) ? [g, ...redefinedClosure(model, g)].some((x) => x.attrs.isRef === true || x.attrs.isEnd === true || x.attrs.value !== undefined) : isFromAround(model, holder, g, new Set([...seen, f.id])));
  });
}

/** The same of what a type asserts of the last of `way`, the features down to it from what has them all, in whose names it is `text`. */
export function saidOnlyBelow(model: Model, way: readonly ElementRecord[], text: string): string | undefined {
  if (!way.slice(1).some((s) => mayNotBe(model, s))) return undefined;
  const names = way.slice(1).map((s) => effectiveNameOf(model, s));
  const depths = tokensOf(text).flatMap((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return [];
    const path = partsOf(t.text).map((n) => unquoteName(n));
    const k = names.findIndex((name, i) => name === undefined || name !== path[i]);
    if (k >= 0) return [k];
    const [holder, first] = [way.at(-1)!, path[names.length]];
    const f = first === undefined ? undefined : firstNamed(model, holder.id, first);
    return [f !== undefined && isFromAround(model, holder, f) ? 0 : names.length];
  });
  const open = depths.length === 0 ? undefined : way.slice(1 + Math.min(...depths)).find((s) => mayNotBe(model, s));
  return open === undefined ? undefined : sentence(model, open);
}

/** Does the holder of `q`, or a type of it, say something by that name: assert or bind it, or what is worked out from it, or connect it? */
function isSpokenOf(model: Model, q: ElementRecord): boolean {
  const kinds = [model.require(q.ownerId!), ...generalizationsOf(model, q.ownerId!)].filter((k) => isUser(k) && !isPackage(k));
  const all = kinds.flatMap((k) => model.descendants(k.id)).filter(isUser);
  const line = [q, ...redefinedClosure(model, q)];
  const about = new Set(line.flatMap((f) => effectiveNameOf(model, f) ?? []));
  const isNamed = (text: unknown): boolean => typeof text === 'string' && tokensOf(text).some((t) => t.is === 'name' && about.has(unquoteName(partsOf(t.text)[0]!)!));
  const isIn = (id: ElementId | undefined): boolean => id !== undefined && model.has(id) && [model.require(id), ...model.ancestors(id)].some((f) => kinds.some((k) => k.id === f.ownerId) && about.has(effectiveNameOf(model, f) ?? ''));
  for (let size = -1; size !== about.size;) {
    size = about.size;
    for (const f of all) if (isUsage(f.eClass) && isNamed(f.attrs.value)) { if (isWhole(f) && !line.includes(f)) return true; about.add(effectiveNameOf(model, f) ?? ''); }
  }
  return all.some((e) => (e.eClass === 'ConstraintUsage' && e.attrs.requirementRole === 'assert' ? isNamed(e.attrs.expression) : (e.source ?? []).length + (e.target ?? []).length > 0 && (isUsage(e.eClass) || isBindingEdge(e)) && (isIn(e.source?.[0]) || isIn(e.target?.[0]))));
}

/** The features that redefine `u`, directly or not. */
export function redefining(model: Model, u: ElementId, seen = new Set<ElementId>()): ElementRecord[] {
  return model.relationshipsTo(u).flatMap((r) => {
    const by = r.eClass === 'Redefinition' ? model.get(r.source?.[0] ?? r.ownerId ?? '') : undefined;
    if (by === undefined || seen.has(by.id) || !isUser(by)) return [];
    seen.add(by.id);
    return [by, ...redefining(model, by.id, seen)];
  });
}

/** `model` without what is said only where something is that need not be there, with a note of each; `model` itself where there is nothing. */
export function withoutSaidOnlyThere(model: Model): Model {
  const there = new There(model);
  const edges = model.all().flatMap((b) => {
    if (!isUser(b) || !isBindingEdge(b) || b.ownerId === null || b.source?.length !== 1 || b.target?.length !== 1 || !model.has(b.source[0]!) || !model.has(b.target[0]!)) return [];
    const steps = stepsUp(model, b);
    // A binding of two things of the package, `bind a.x = b.x;`, speaks of nothing that the type has: the x is one of the type of a, and a is a
    // part of the package. Where one end is the type's own, it says what each of the type is, and who asks about the type asks of one.
    const ways = [b.attrs.sourceChain, b.attrs.targetChain].map((text) => (steps.length === 0 || typeof text !== 'string' || !text.includes('.') ? undefined : named(model, b, text.trim())));
    const ids = [b.source[0]!, b.target[0]!];
    const isAround = steps.length > 0 && ids.every((id, i) => isOfPackage(model, steps, ways[i]?.[0]?.id ?? id));
    const levels = isAround ? [steps.length] : ids.flatMap((id) => { const k = levelOf(model, steps, id); return k >= steps.length ? [k] : [k, ...levelsOfValue(model, steps, model.require(id), k)]; });
    const open = steps.length === 0 ? [] : there.open(steps, levels);
    return open.length === 0 ? [] : [{ b, open, ends: [b.source[0]!, b.target[0]!] as const, ways }];
  });
  const given = model.all().flatMap((q) => {
    const { value } = q.attrs;
    if (!isUser(q) || !isWhole(q) || q.ownerId === null || typeof value !== 'string' || namesOf(value.trim()) === undefined) return [];
    const steps = stepsUp(model, q);
    const way = steps.some((s) => there.isOpen(s)) ? named(model, q, value.trim()) : undefined;
    const [open] = way === undefined ? [] : there.open(steps, [levelOf(model, steps, way[0]!.id)]);
    return open === undefined || !isSpokenOf(model, q) ? [] : [{ q, open, way: way! }];
  });
  if (edges.length + given.length === 0) return model;
  return readingFrom(model, (m) => {
    for (const { b, open, ends, ways } of edges) {
      const [step] = open;
      const placeOf = (i: 0 | 1): string[] => { const way = ways[i]; return way === undefined ? [ends[i]] : [way[0]!.id, ...way.slice(1).map((s) => effectiveNameOf(model, s) ?? '')]; };
      m.remove(b.id);
      m.create('Comment', { id: b.id, ownerId: b.ownerId, attrs: { implicit: true, onlyNamed: true, saidBy: b.id, one: placeOf(0), other: placeOf(1), why: sentence(model, step!) } });
      // One that says that there is one has it.
      if (open.length > 1 || isDefinition(step!.eClass) || step!.ownerId === null) continue;
      const below = (id: ElementId, top: ElementId): string[] | undefined => {
        const names: string[] = [];
        for (let f = model.get(id); f !== undefined; f = f.ownerId === null ? undefined : model.get(f.ownerId)) { if (f.id === top) return names; names.unshift(effectiveNameOf(model, f) ?? ''); }
        return undefined;
      };
      for (const v of redefining(model, step!.id)) {
        if (v.ownerId === null || there.isOpen(v)) continue;
        const ownerId = ownAt(m, v.id, below(b.ownerId!, step!.id) ?? []);
        const [source, target] = ends.map((id) => { const path = below(id, step!.ownerId!); return path === undefined ? id : ownAt(m, v.ownerId!, path); });
        if (ownerId !== undefined && source !== undefined && target !== undefined) m.create(b.eClass, { id: `${v.id}::there${AGAIN}${b.id}`, ownerId, source: [source], target: [target], attrs: { saidBy: b.id } });
      }
    }
    for (const { q, open, way } of given) {
      const isGivenAbove = redefinedClosure(model, q).some((g) => statedBy(model, g)?.attrs.value !== undefined);
      m.setAttrs(q.id, { value: isGivenAbove ? unreadText(String(q.attrs.value)) : undefined, valueText: undefined });
      const pairs = pairsOf(model, { from: q.id, path: [], is: q }, { from: way[0]!.id, path: way.slice(1).map((s) => effectiveNameOf(model, s) ?? ''), is: way.at(-1)! });
      for (const [k, [one, other]] of pairs.entries()) m.create('Comment', { id: `${q.id}::there${k}${AGAIN}${q.id}`, ownerId: q.ownerId, attrs: { implicit: true, onlyNamed: true, saidBy: q.id, one: [...one], other: [...other], why: sentence(model, open) } });
    }
  });
}

/**
 * The constraints that only something says that need not be there: each in a part that may be none or in a variant, or in a type that has
 * parts and all of them such. Not where a special says that there is one, `part :>> h [1];`, and below `scope` no more than what stands in it:
 * who asks about such a part asks of one that is there.
 */
export function saidInWhatNeedNotBe(model: Model, scope?: ElementId): ElementRecord[] {
  const parts = new Map<ElementId, ElementRecord[]>();
  let hasParts = false;
  const partsOfType = (type: ElementRecord): readonly ElementRecord[] => {
    if (!hasParts) for (const u of model.all()) if (isUser(u) && isUsage(u.eClass) && !isAskedOnly(u)) for (const g of generalizationsOf(model, u.id)) if (isUser(g) && isDefinition(g.eClass)) parts.set(g.id, [...(parts.get(g.id) ?? []), u]);
    hasParts = true;
    return parts.get(type.id) ?? [];
  };
  const isOpen = (s: ElementRecord): boolean => mayNotBe(model, s) && redefining(model, s.id).every((v) => mayNotBe(model, v));
  const types = new Map<ElementId, boolean>();
  const isOpenType = (type: ElementRecord): boolean => {
    const known = types.get(type.id);
    if (known !== undefined) return known;
    // One that has itself in it is there by another alone.
    types.set(type.id, true);
    const its = partsOfType(type);
    const is = its.length > 0 && its.every((u) => isOpenAt([u, ...stepsUp(model, u)]));
    types.set(type.id, is);
    return is;
  };
  const isOpenAt = (steps: readonly ElementRecord[]): boolean => steps.some((s) => (isDefinition(s.eClass) ? isOpenType(s) : isOpen(s)));
  return model.ofKind('ConstraintUsage').filter((c) => {
    if (!isUser(c)) return false;
    const steps = stepsUp(model, c);
    const k = scope === undefined ? -1 : steps.findIndex((s) => s.id === scope);
    return isOpenAt(k < 0 ? steps : steps.slice(0, k));
  });
}
