/**
 * WHAT IS WRITTEN AND LIMITS NOTHING. A word that says there is such a thing needs all that is said of it to be read ({@link ./there-is},
 * ./bounds). A statement that leaves every other one as it is cannot take that word back, whether it is read or not:
 *  - an assertion that nothing gives a body;
 *  - what stands in the metadata of a thing: it is said of the annotation;
 *  - a value nobody reads, of a feature nobody gives another one and whose type takes any: `:>> length = 140 [mm];`. Each such value
 *    that is itself read by such ones alone is one as well.
 * Which statements read or give a value is asked of the account ({@link ./account}). A name of a feature the library has is not followed
 * there, nor is what is said of a part that is given as another: whoever writes such a name anywhere is taken to mean this one.
 */
import { isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import { isPlainName, Named, namesIn } from './asked-names';
import { resolveFullName, resolveRedefinedFeature } from './bind';
import { sameNumber } from './connected-ends';
import { isBindingEdge } from './connectors';
import { restrictedDomainOf, sortOf } from './contracts';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { STEP_KINDS } from './path-values';
import { dimEqual } from './units';
import { dimensionalFacets } from './units-eval';

const isOfUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
const isValued = (e: ElementRecord): boolean => e.attrs.value !== undefined && e.attrs.value !== null;

/**
 * Is `c` an assertion that has no body, nor has anything it is one of: `assert constraint k : Rule { in cap = m; }` of a
 * `constraint def Rule { in cap : Real; }`? Then nothing says when it holds. What it says in words does not either. One in another
 * language, `rep language "ocl"`, is a body that is not read.
 */
export function hasNoBody(model: Model, c: ElementRecord): boolean {
  if (c.eClass !== 'ConstraintUsage' || c.attrs.refers === true) return false;
  const all = [c, ...generalizationsOf(model, c.id)];
  const isOpen = (p: ElementRecord): boolean => p.attrs.direction === 'in' && p.attrs.multiplicity === undefined && takesAny(model, p);
  const saysNothing = (k: ElementRecord, of: ElementRecord): boolean => ['Documentation', 'Comment', 'FeatureTyping', 'Subclassification'].includes(k.eClass) || (isOpen(k) && (of === c || !isValued(k)));
  // A type or a general that is not there is in its attributes, by its name.
  const isPlain = (x: ElementRecord): boolean => Object.keys(x.attrs).every((k) => k === 'requirementRole' || k === 'declares' || k === 'lineComments');
  return all.every((x) => /^(?:Constraint|Calculation)(?:Usage|Definition)$/.test(x.eClass) && isPlain(x) && model.children(x.id).every((k) => saysNothing(k, x)));
}

/** Does the type of `f` take every number, `Natural` and one with a limit of its own do not? */
const takesAny = (model: Model, f: ElementRecord): boolean => restrictedDomainOf(model, f.id) === undefined && sortOf(model, f.id) !== 'Int';

/** Does what `f` is one of say something of its values, as a type of the author with a constraint or a value in it, or an enumeration? */
const isLimitedByType = (model: Model, f: ElementRecord): boolean =>
  [f, ...redefinedClosure(model, f)].some((g) => !takesAny(model, g) || model.typesOf(g.id).some((t) => [t, ...generalizationsOf(model, t.id)].some((x) => x.eClass === 'EnumerationDefinition' || (isOfUser(x) && model.descendants(x.id).some((k) => k.eClass === 'ConstraintUsage' || isBindingEdge(k) || isValued(k))))));

/** Has the expression a value for each value of what it reads? A function may have none for some, and so has a quotient; a sum has one, and one of a number, `sqrt(2)`. One put together, `new Translation((x, 0.0))`, has. */
function hasValueAlways(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const rest = value.replace(/\bnew\s+[\w:']+|\bsum(?=\()/g, '').replace(/\b(?:sqrt|sin|cos|tan)\(\s*[1-9][\d.]*(?:\s*\*\s*pi)?(?:\s*\/\s*[1-9][\d.]*)?\s*\)/g, '1').replace(/\/\s*[1-9][\d.]*/g, '');
  return !/[\w']\s*\(|[/%^]|\*\*/.test(rest);
}

/** What the account knows of the statements about the things that are asked about. */
export interface Readers {
  /** The statements that read the value of `f`. */
  of(f: ElementRecord): readonly ElementId[];
  /** Does another statement than `f` itself give it a value? */
  isGivenElse(f: ElementRecord): boolean;
}

/** Of the values `all`, those that limit nothing, as those of `known` do not. */
export function idleValues(model: Model, all: readonly ElementRecord[], readers: Readers, known: ReadonlySet<ElementId> = new Set()): ReadonlySet<ElementId> {
  const values = all.filter(isValued);
  if (values.length === 0) return new Set();
  const texts = new Texts(model);
  const named = new Named(model);
  // Who reads one that is said elsewhere the account does not tell: it goes by its name, and the result of a calculation by that of each
  // such calculation. The subject of a requirement that asks nothing is read by nobody but who names the requirement.
  const nameOf = (f: ElementRecord | undefined): string[] => [(f === undefined ? undefined : effectiveNameOf(model, f)) ?? []].flat();
  const names = (f: ElementRecord): string[] =>
    isResult(f) ? [f, ...model.all().filter((e) => isOfUser(e) && generalizationsOf(model, e.id).some((g) => g.id === f.id))].flatMap(nameOf)
      : isOfNoDemand(model, f) ? nameOf(model.get(f.ownerId ?? '')) : [...redefinedNames(f), ...nameOf(f)];
  const pool = new Set([...values, ...texts.ofLibrary()]);
  for (const f of pool) for (const id of names(f).flatMap((n) => texts.saying(n))) { const by = model.require(id); if (isResult(by) || (isValued(by) && (names(by).length > 0 || isOfNoDemand(model, by)))) pool.add(by); }
  const local = [...pool].filter((f) => (isResult(f) && isOfAnyResult(model, f)) || isOfNoDemand(model, f) || (isIdleBut(model, named, f, texts) && !readers.isGivenElse(f)));
  const idle = new Set(known);
  // One that is read by itself, in a ring of equations, is no such one.
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of local) {
      if (idle.has(f.id) || ![...readers.of(f), ...names(f).flatMap((n) => texts.saying(n))].every((id) => id === f.id || idle.has(id) || isJoiningOnly(model, id))) continue;
      idle.add(f.id);
      grew = true;
    }
  }
  return idle;
}

/** What it redefines by a name that is not followed: a feature of the library. */
const redefinedNames = (f: ElementRecord): string[] => (Array.isArray(f.attrs.redefines) ? f.attrs.redefines.map((r) => String(r).split(/::|\./).at(-1)!.replace(/^'|'$/g, '')) : []);
/** Is its value a thing, and no number or text? */
const isThing = (model: Model, f: ElementRecord): boolean =>
  f.attrs.requirementRole === 'subject' || (f.eClass === 'ReferenceUsage' && f.declaredName !== undefined) || [f, ...redefinedClosure(model, f)].some((g) => isOfUser(g) && STEP_KINDS.has(g.eClass));

/** Is nothing asserted of the type, nor of what is in it, and is all found that it is one of? */
const isUnlimited = (model: Model, type: ElementRecord | undefined): boolean => type !== undefined && [type, ...generalizationsOf(model, type.id)].filter(isOfUser).every((g) => [g, ...model.descendants(g.id)].every((k) =>
  k.eClass !== 'ConstraintUsage' && !isBindingEdge(k) && ['typeRef', 'specializes', 'references', 'redefines'].every((x) => k.attrs[x] === undefined) && (!isUsage(k.eClass) || (STEP_KINDS.has(k.eClass) ? model.typesOf(k.id).length === 0 : hasValueAlways(k.attrs.value) && takesAny(model, k)))));

/** Is it a calculation or an analysis that says what it results in? It asserts nothing. */
const isResult = (e: ElementRecord): boolean => /^(?:Calculation|AnalysisCase)(?:Usage|Definition)$/.test(e.eClass);

/** Is what it results in of a type that takes any? */
const isOfAnyResult = (model: Model, e: ElementRecord): boolean => [e, ...generalizationsOf(model, e.id)].filter(isOfUser).every((g) => model.children(g.id).every((k) => k.attrs.featureRole !== 'return' || !isLimitedByType(model, k)));

/** What may stand in one that says nothing. */
const SAYS_WHAT_IT_IS = /^(?:(?:Port|Reference|Part|Item|Attribute)Usage|FeatureTyping|Specialization|Subclassification|(?:Reference)?Subsetting|Redefinition|Documentation|Comment|TextualRepresentation)$/;
/** Is nothing asked, asserted or given by `e`, by what is in it or by what it is one of, a flow among it, and is all of that found? */
const saysNothing = (model: Model, e: ElementRecord): boolean => [e, ...generalizationsOf(model, e.id)].filter(isOfUser).every((g) => [g, ...model.descendants(g.id)].every((k) =>
  (k === g || SAYS_WHAT_IT_IS.test(k.eClass)) && !hasExpression(k) && (!isValued(k) || k.attrs.requirementRole === 'subject') && ['typeRef', 'specializes', 'references', 'redefines'].every((x) => k.attrs[x] === undefined)));
const hasExpression = (e: ElementRecord): boolean => typeof e.attrs.expression === 'string' && e.attrs.expression.trim() !== '';

/** Is it the subject of a requirement that asks nothing? */
const isOfNoDemand = (model: Model, f: ElementRecord): boolean => { const of = f.attrs.requirementRole === 'subject' && f.ownerId !== null ? model.get(f.ownerId) : undefined; return of !== undefined && (of.attrs.requirementRole === 'objective' || /^Requirement(?:Usage|Definition)$/.test(of.eClass)) && saysNothing(model, of) && !isLimitedByType(model, f); };

/** Is it a connection, or in one, that says no more than what is joined to what? What an end is of, the thing joined there is too. */
const isJoiningOnly = (model: Model, id: ElementId): boolean => { const c = [model.require(id), ...model.ancestors(id)].find((e) => /^(?:Connection|Interface)Usage$/.test(e.eClass)); return c !== undefined && saysNothing(model, c) &&
  [c, ...generalizationsOf(model, c.id)].filter(isOfUser).every((g) => model.descendants(g.id).every((k) => !STEP_KINDS.has(k.eClass) || model.typesOf(k.id).every((t) => isUnlimited(model, t)))); };

/** Is it there for the end of such a connection alone, as the hub of `connect axle.mount to wheel.hub`? */
const isEndOnly = (model: Model, k: ElementRecord): boolean => k.attrs.implicit === true && !isValued(k) && model.children(k.id).every((c) => !isUsage(c.eClass)) &&
  [...model.relationshipsTo(k.id), ...model.relationshipsFrom(k.id)].filter(isOfUser).every((r) => /^(?:Redefinition|FeatureTyping|Subsetting)$/.test(r.eClass) || isJoiningOnly(model, r.id));

/** Is all in order with `f` but, it may be, who reads it? */
function isIdleBut(model: Model, named: Named, f: ElementRecord, texts: Texts): boolean {
  if (!isValued(f) || !isUsage(f.eClass) || f.attrs.initialValue === true || !hasValueAlways(f.attrs.value) || !texts.hasAllOf(f)) return false;
  if (['typeRef', 'specializes', 'references', 'sourceChain'].some((k) => f.attrs[k] !== undefined) || model.children(f.id).some((k) => (isUsage(k.eClass) && !isEndOnly(model, k)) || isBindingEdge(k))) return false;
  // What subsets it has its values, and one that redefines it may say more of it.
  const saysMore = (id: ElementId): boolean => { const g = model.get(id); return g !== undefined && (isValued(g) || model.children(id).length > 0); };
  if (model.relationshipsTo(f.id).some((r) => isOfUser(r) && (/Subsetting$/.test(r.eClass) || (r.eClass === 'Redefinition' && (r.source ?? []).some(saysMore))))) return false;
  const count = f.attrs.multiplicity;
  const list = typeof f.attrs.value === 'string' ? (/^\(([^()]*)\)$/.exec(f.attrs.value.trim())?.[1] ?? f.attrs.value).split(',').map((x) => x.trim()) : [];
  if (count !== undefined && !/^(?:[01]\.\.)?\*$/.test(String(count)) && String(count) !== String(Math.max(1, list.length))) return false;
  if (redefinedNames(f).length > 0 && (!isOfLibrary(model, f) || texts.givesAnother(f, redefinedNames(f)))) return false;
  if (!isThing(model, f)) return !isLimitedByType(model, f);
  // One that is given as another, or as several, says of these what it is itself.
  return list.length > 0 && list.every((name) => {
    // One more of a type of which nothing is asserted there can be.
    const type = /^new\s+([\w:]+)\(\s*\)$/.exec(name)?.[1];
    if (type !== undefined) return isUnlimited(model, resolveFullName(model, type, f.ownerId));
    // The second of four there is, `wheel#(2)`.
    const [, path = name, nth] = /^(.*\S)\s*#\s*\(\s*([1-9]\d*)\s*\)$/.exec(name) ?? [];
    const to = isPlainName(path) ? named.follow(namesIn(path), f.ownerId) : undefined;
    if (to === undefined || (nth !== undefined && Number(/^\d+/.exec(String([to, ...redefinedClosure(model, to)].find((g) => g.attrs.multiplicity !== undefined)?.attrs.multiplicity))?.[0] ?? 0) < Number(nth))) return false;
    const line = new Set([to.id, ...generalizationsOf(model, to.id).map((g) => g.id)]);
    return generalizationsOf(model, f.id).every((g) => !isOfUser(g) || line.has(g.id));
  });
}

/** Are the features `f` redefines by a name that is not followed all of the library, and is all found that what `f` is in is one of? What is not there may say anything. */
function isOfLibrary(model: Model, f: ElementRecord, most = 20): boolean {
  const generals = (Array.isArray(f.attrs.redefines) ? f.attrs.redefines.map(String) : []).map((ref) => resolveRedefinedFeature(model, ref, f.id, f.ownerId));
  const unit = dimensionalFacets(model, f.id).unitDimension;
  const isOfUnit = (g: ElementRecord): boolean => { const kind = dimensionalFacets(model, g.id).kindDimension; return typeof f.attrs.value !== 'number' || (unit === undefined || kind === undefined ? unit === kind : dimEqual(unit, kind)); };
  if (!generals.every((g) => g !== undefined && !isOfUser(g) && takesAny(model, g) && isOfUnit(g))) return false;
  const whole = f.ownerId === null ? undefined : model.get(f.ownerId);
  return whole === undefined || (most > 0 && [whole, ...generalizationsOf(model, whole.id)].filter(isOfUser).every((g) =>
    ['typeRef', 'specializes', 'references'].every((k) => g.attrs[k] === undefined) && (g.attrs.type === undefined || model.typesOf(g.id).length > 0) && isOfLibrary(model, g, most - 1)));
}

const namesOfText = (text: string): string[] => [...text.matchAll(/([\p{L}_][\p{L}\p{N}_]*)|'([^']*)'/gu)].map(([, word, quoted]) => (word ?? quoted)!);

/** Who writes which names, by the words of all that is written. */
class Texts {
  private readonly by = new Map<string, Set<ElementId>>();
  private readonly redefining = new Map<string, ElementRecord[]>();
  private readonly declared = new Set<string>();
  constructor(private readonly model: Model) {
    for (const el of model.all()) {
      for (const n of [el.declaredName, el.declaredShortName]) if (typeof n === 'string') this.declared.add(n);
      if (!isOfUser(el) || /^(?:Documentation|Comment|TextualRepresentation)$/.test(el.eClass)) continue;
      for (const name of redefinedNames(el)) this.redefining.set(name, [...(this.redefining.get(name) ?? []), el]);
      for (const [k, v] of Object.entries(el.attrs)) if (k !== 'redefines' && k !== 'unit' && k !== 'lineComments') for (const text of Array.isArray(v) ? v : [v]) if (typeof text === 'string') this.add(el, text);
      // An end that names a feature of the library is put into the model for it, by that name.
      if ((el.source ?? el.target) === undefined || el.eClass === 'FeatureTyping') continue;
      const isOfOne = /^(?:Redefinition|Specialization|Subclassification|Subsetting|ReferenceSubsetting)$/.test(el.eClass);
      for (const id of [...(isOfOne ? [] : (el.source ?? [])), ...(el.target ?? [])]) { const to = model.get(id); if (to !== undefined && isOfUser(to)) for (const name of [to.declaredName ?? [], redefinedNames(to)].flat()) this.put(name, el.id); }
    }
  }
  private put(name: string, id: ElementId): void { this.by.set(name, (this.by.get(name) ?? new Set()).add(id)); }
  private add(el: ElementRecord, text: string): void { for (const name of namesOfText(text)) this.put(name, el.id); }
  /** Is each name in the value of `f` one that something has? */
  hasAllOf(f: ElementRecord): boolean { return typeof f.attrs.value !== 'string' || namesOfText(f.attrs.value.replace(/"[^"]*"|\bnew\b/g, '')).every((n) => this.declared.has(n) || /^(?:true|false|null|and|or|not|xor|implies|if|else|as|istype|hastype)$/.test(n)); }
  ofLibrary(): readonly ElementRecord[] { return [...this.redefining.values()].flat(); }
  saying(name: string): readonly ElementId[] { return [...(this.by.get(name) ?? [])]; }
  /** Does one of the same line as the whole of `f` give one of these `names` another value? */
  givesAnother(f: ElementRecord, names: readonly string[]): boolean {
    const line = (el: ElementRecord): ReadonlySet<ElementId> => new Set(el.ownerId === null ? [] : [el.ownerId, ...generalizationsOf(this.model, el.ownerId).map((g) => g.id)]);
    const own = line(f);
    return names.some((n) => this.redefining.get(n)!.some((o) => o.id !== f.id && (isValued(o) || this.model.children(o.id).length > 0) && !sameNumber(o, f) && (own.has(o.ownerId ?? '') || line(o).has(f.ownerId ?? ''))));
  }
}

/** Does it stand in the metadata of something? */
export const isInMetadata = (model: Model, el: ElementRecord): boolean => [el, ...model.ancestors(el.id)].some((a) => a.eClass === 'MetadataUsage');
