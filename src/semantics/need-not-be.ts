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

const sentence = (model: Model, step: ElementRecord): string => {
  const name = `\`${effectiveNameOf(model, step) ?? 'a part without a name'}\``;
  return isDefinition(step.eClass) ? `there need be no ${name}, and what is said in one of things around it is said by nobody then`
    : step.attrs.isVariant === true ? `${name} is one of several variants, and what is said in it of things around it is said by nobody where another is chosen`
    : `${name} need not be there, and what is said in it of things around it is said by nobody then`;
};

/** Why what `el` asserts is no fact of what it names: it stands in something that need not be there, and that is around it. */
export function saidOnlyThere(model: Model, el: ElementRecord): string | undefined {
  const { expression } = el.attrs;
  const steps = stepsUp(model, el).filter((s) => !isDefinition(s.eClass));
  if (typeof expression !== 'string' || !steps.some((s) => s.attrs.isVariant === true || maybeNone(model, s))) return undefined;
  const around = stepsUp(model, el);
  const levels = tokensOf(expression).flatMap((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return [];
    const first = unquoteName(partsOf(t.text)[0]!)!;
    const k = t.text.includes('::') ? -1 : around.findIndex((s) => firstNamed(model, s.id, first) !== undefined);
    return [k < 0 ? around.length : k];
  });
  const [open] = levels.length === 0 ? [] : new There(model).open(around, levels).filter((s) => !isDefinition(s.eClass));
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
    const open = steps.length === 0 ? [] : there.open(steps, [b.source[0]!, b.target[0]!].map((id) => levelOf(model, steps, id)));
    return open.length === 0 ? [] : [{ b, open, ends: [b.source[0]!, b.target[0]!] as const }];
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
    for (const { b, open, ends } of edges) {
      const [step] = open;
      m.remove(b.id);
      m.create('Comment', { id: b.id, ownerId: b.ownerId, attrs: { implicit: true, onlyNamed: true, saidBy: b.id, one: [ends[0]], other: [ends[1]], why: sentence(model, step!) } });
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
