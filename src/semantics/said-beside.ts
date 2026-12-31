/**
 * What is said of a thing by another name of it is written beside that name.
 *
 * A reference, an end or a binding says which thing it is, and with that it says more of the thing. By `ref part light : Small = lamp;` lamp
 * is a Small, and by `end part l : Small` so is what is connected there, whatever type it is written with (KerML 7.4.6, SysML 7.13.2);
 * by `bind h.q = a;` each number of the one is that of the other (KerML 7.4.7). Every reader follows `light.load` and `l.load` to the thing, and
 * reads `bind h.q.o = a.o`. So there is one rule, in the reading that every check is handed: what a Small says is written over the name,
 * `assert constraint { light.load <= 5.0 }`, where the name is, and a binding of two wholes as one of each number both have.
 *
 * What cannot be written so is left as it is, and is told as not read ({@link ./asked-names}): a default, a type of its own for a number, a
 * link in the type. A name of which all is written is noted ({@link isSaidBeside}).
 */
import { isDefinition, isRelationship, isUsage, unquoteName, type AttrValue, type ElementId, type ElementRecord, type Model } from '@core/index';
import { resolveFullName } from './bind';
import { firstNamed, isPackage, namesOf, quote, statedBy } from './connected-ends';
import { isBindingEdge } from './connectors';
import { after, before, isSign, partsOf, resultText, textOf, tokensOf, WORDS } from './expression-tokens';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { AGAIN, named } from './one-thing';
import { land, readingFrom, STEP_KINDS } from './path-values';

/** So many numbers of two wholes are made one, and so far down. */
const MOST = 60;
const DEEPEST = 4;

/** `model` without the numbers that names say of a thing: a question about any design releases them as those of the thing itself. */
export function withoutSaidNumbers(model: Model): Model {
  const said = model.ofKind('ConstraintUsage').filter((e) => e.attrs.saidNumber === true);
  return said.length === 0 ? model : readingFrom(model, (m) => { for (const e of said) m.remove(e.id); });
}

/** Is all that the name `f` says of what it is written beside it, or is there nothing? Of an end that the reading put in a usage, where that is so of the one it stands for. */
export const isSaidBeside = (model: Model, f: ElementRecord): boolean => f.attrs.saidBeside === true || (f.attrs.addedForEnds !== undefined && redefinedClosure(model, f).every((g) => g.attrs.isEnd !== true || g.attrs.saidBeside === true));

/** One thing that is said, over the names from the holder of the name. `isNumber`: it is a number of the design, which a question about any design releases. */
interface Fact { of: ElementRecord; text: string; isNumber?: boolean }
/** What cannot be written over the name. */
class NotSo extends Error {}

const isUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
const isWhole = (f: ElementRecord): boolean => isUsage(f.eClass) && (STEP_KINDS.has(f.eClass) || (f.attrs.isRef === true && f.eClass !== 'AttributeUsage'));
const isOne = (model: Model, f: ElementRecord): boolean => [f, ...redefinedClosure(model, f)].every((g) => g.attrs.multiplicity === undefined || /^\[?\s*1\s*(?:\.\.\s*1\s*)?\]?$/.test(String(g.attrs.multiplicity)));
/** The first feature of the line that `f` redefines: two of one line are one feature. */
const rootOf = (model: Model, f: ElementRecord): ElementId => redefinedClosure(model, f).at(-1)?.id ?? f.id;
const featuresOf = (model: Model, id: ElementId): ElementRecord[] => effectiveFeatures(model, id).filter(isUser);
/** `f` and all it is one of, of the user's own. */
const kindsOf = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...generalizationsOf(model, f.id)].filter(isUser);
const LIMITED = /^(?:Natural|Positive|Integer|Boolean|String)$/;

/** Has `thing`, or what is said anew of it in a part of the type, a default for its number `f`? */
function hasDefault(model: Model, thing: ElementRecord, f: ElementRecord): boolean {
  if (statedBy(model, f)?.attrs.defaultValue === true) return true;
  const isThing = (g: ElementRecord): boolean => { const owner = g.ownerId === null ? undefined : model.get(g.ownerId); return owner !== undefined && [owner, ...generalizationsOf(model, owner.id)].some((x) => x.id === thing.id); };
  return model.ofKind('AttributeUsage').some((g) => g.attrs.defaultValue === true && isUser(g) && rootOf(model, g) === rootOf(model, f) && isThing(g));
}

/** What `kinds`, types or a body, say of each thing that is one of them, over the names from their holder down to it, `way`. `thing` is what it is. */
function told(model: Model, kinds: readonly ElementRecord[], thing: ElementRecord, way: readonly string[]): Fact[] {
  const out: Fact[] = [];
  const itsOwn = (f: ElementRecord): ElementRecord | undefined => featuresOf(model, thing.id).find((g) => rootOf(model, g) === rootOf(model, f));
  for (const t of kinds) for (const c of model.children(t.id)) {
    if (!isUser(c) || c.attrs.implicit === true) continue;
    if (isBindingEdge(c)) {
      const ends = [[c.attrs.sourceChain, c.source?.[0]], [c.attrs.targetChain, c.target?.[0]]].map(([chain, id]) => (typeof chain === 'string' ? chain : pathDown(model, t, String(id))));
      if (ends.some((e) => e === undefined)) throw new NotSo();
      out.push({ of: c, text: ends.map((e) => overName(model, t, t, e!, thing, way)).join(' == ') });
      continue;
    }
    if (c.eClass === 'ConstraintUsage') {
      if (c.attrs.requirementRole !== 'assert') continue;
      const { expression } = c.attrs;
      if (typeof expression !== 'string' || expression.trim() === '' || model.children(c.id).some((x) => isUsage(x.eClass))) throw new NotSo();
      const text = overName(model, t, c, expression, thing, way);
      out.push({ of: c, text: c.attrs.negated === true || c.attrs.isNegated === true ? `not (${text})` : text });
      continue;
    }
    if (isDefinition(c.eClass)) continue;
    if (isRelationship(c.eClass)) {
      if (/^(?:Connect|Interface|Flow|Allocat|SuccessionFlow|Message|Satisfy)/.test(c.eClass)) throw new NotSo();
      continue;
    }
    if (!isUsage(c.eClass)) continue;
    const its = itsOwn(c);
    if (c.eClass === 'AttributeUsage') {
      // A number that the thing does not have says nothing of those it has.
      if (its === undefined) continue;
      if (c.attrs.defaultValue === true || c.attrs.initialValue === true || model.children(c.id).some((x) => isUsage(x.eClass) || x.eClass === 'ConstraintUsage')) throw new NotSo();
      const has = new Set(model.typesOf(its.id).map((x) => x.id));
      if (model.typesOf(c.id).some((x) => !has.has(x.id) && LIMITED.test(x.declaredName ?? ''))) throw new NotSo();
      if (c.attrs.value === undefined) continue;
      if (typeof c.attrs.value === 'boolean' || (typeof c.attrs.value === 'string' && c.attrs.value.includes('"'))) throw new NotSo();
      // A default gives way to it, and an assertion makes none give way.
      if (hasDefault(model, thing, its)) throw new NotSo();
      const tokens = tokensOf(resultText(c));
      const isNumber = tokens.every((x, i) => x.is !== 'name' || isSign(tokens[before(tokens, i)], '['));
      out.push({ of: c, text: `${[...way, effectiveNameOf(model, its) ?? ''].map(quote).join('.')} == ${overName(model, t, t, resultText(c), thing, way)}`, isNumber });
      continue;
    }
    if (STEP_KINDS.has(c.eClass)) {
      const isMore = [c, ...generalizationsOf(model, c.id)].some((g) => isUser(g) && model.children(g.id).some((x) => isUser(x) && (x.eClass === 'ConstraintUsage' || x.attrs.value !== undefined || isBindingEdge(x))));
      if (its === undefined || c.attrs.value !== undefined) { if (isMore) throw new NotSo(); continue; }
      const known = new Set(kindsOf(model, its).map((g) => g.id));
      out.push(...told(model, kindsOf(model, c).filter((g) => !known.has(g.id)), its, [...way, effectiveNameOf(model, its) ?? '']));
      continue;
    }
    if (model.descendants(c.id).some((x) => x.attrs.requirementRole === 'assert')) throw new NotSo();
  }
  return out;
}

/** The names from `t` down to the feature `id` in it. */
function pathDown(model: Model, t: ElementRecord, id: ElementId): string | undefined {
  const names: string[] = [];
  for (let f = model.get(id); f !== undefined; f = f.ownerId === null ? undefined : model.get(f.ownerId)) {
    if (f.id === t.id || (names.length === 1 && [t, ...generalizationsOf(model, t.id)].some((g) => g.id === f!.id))) return names.map(quote).join('.');
    const name = effectiveNameOf(model, f);
    if (name === undefined) return undefined;
    names.unshift(name);
  }
  return undefined;
}

/** `text`, of `el` in the type or body `t`, with each name of what is one of `t` written from the name `way` that `thing` has. */
function overName(model: Model, t: ElementRecord, el: ElementRecord, text: string, thing: ElementRecord, way: readonly string[], depth = 0): string {
  const tokens = tokensOf(text);
  return textOf(tokens.map((token, i) => {
    if (token.is !== 'name' || WORDS.has(token.text)) return token;
    const [last, next] = [before(tokens, i), after(tokens, i)];
    // A call, a named argument or one of a list has names of its own.
    if (isSign(tokens[last], '.') || isSign(tokens[last], '#') || isSign(tokens[last], '->') || isSign(tokens[next], '->') || isSign(tokens[next], '(') || isSign(tokens[next], '=') || isSign(tokens[next], '{') || isSign(tokens[next], '#')) throw new NotSo();
    const [first, ...rest] = partsOf(token.text).map((n) => unquoteName(n)!);
    const own = token.text.includes('::') ? undefined : firstNamed(model, t.id, first!);
    if (own === undefined || !isUser(own)) {
      // Something around it, which has to be the same thing by that name everywhere: one of a package, by its full name.
      const outside = resolveFullName(model, token.text.includes('::') ? token.text : first!, el.id) ?? resolveFullName(model, token.text.includes('::') ? token.text : first!, t.ownerId);
      if (outside === undefined || model.ancestors(outside.id).some((a) => isUsage(a.eClass) || isDefinition(a.eClass))) throw new NotSo();
      return { ...token, text: [effectiveQualifiedName(model, outside.id), ...(token.text.includes('::') ? [] : rest.map(quote))].join('.') };
    }
    const its = featuresOf(model, thing.id).find((g) => rootOf(model, g) === rootOf(model, own));
    if (its !== undefined) return { ...token, text: [...way, effectiveNameOf(model, its) ?? '', ...rest].map(quote).join('.') };
    // What only the type has, and gives a value: that value.
    const by = rest.length > 0 || depth > 3 || own.eClass !== 'AttributeUsage' ? undefined : statedBy(model, own);
    if (by === undefined || by.attrs.defaultValue === true || by.attrs.initialValue === true || by.ownerId === null) throw new NotSo();
    return { ...token, text: `(${overName(model, model.require(by.ownerId), model.require(by.ownerId), resultText(by), thing, way, depth + 1)})` };
  }));
}

/** The things a name is, each where it is said: of a reference by its value, of an end of a definition by what each usage connects there. */
function thingsOf(model: Model, q: ElementRecord, links: ReadonlyMap<ElementId, readonly ElementRecord[]>): readonly ElementRecord[] | undefined {
  if (q.attrs.isEnd === true) return links.get(q.id);
  const by = statedBy(model, q);
  if (by === undefined || typeof by.attrs.value !== 'string' || by.attrs.defaultValue === true || namesOf(by.attrs.value.trim()) === undefined) return undefined;
  const thing = named(model, by, by.attrs.value.trim())?.at(-1);
  return thing === undefined ? undefined : [thing];
}

/** Is what `q` is given nothing that its holder has of its own: something around it, or what another name there is? */
function isElsewhere(model: Model, q: ElementRecord, isName: ReadonlySet<ElementId>): boolean {
  const by = statedBy(model, q)!;
  const path = namesOf(String(by.attrs.value).trim());
  return path === undefined || firstNamed(model, q.ownerId!, path[0]!) === undefined || (named(model, by, String(by.attrs.value).trim()) ?? []).some((f) => isName.has(f.id) || f.attrs.isRef === true);
}

/** What is connected at each end, by the end and by each it redefines. */
function connectedAt(model: Model): Map<ElementId, ElementRecord[]> {
  const out = new Map<ElementId, ElementRecord[]>();
  for (const u of model.all()) {
    if (!isUser(u) || isDefinition(u.eClass) || isBindingEdge(u) || (u.source ?? []).length !== 1 || (u.target ?? []).length !== 1 || !/^(?:Connect|Interface|Allocat)/.test(u.eClass)) continue;
    const types = isUsage(u.eClass) || typeof u.attrs.definedBy !== 'string' ? [] : [resolveFullName(model, u.attrs.definedBy, u.ownerId)].flatMap((t) => (t === undefined ? [] : [t, ...generalizationsOf(model, t.id)]));
    const all = isUsage(u.eClass) ? featuresOf(model, u.id) : [u, ...types].flatMap((t) => model.children(t.id));
    const ends = all.filter((f) => isUsage(f.eClass) && [f, ...redefinedClosure(model, f)].some((g) => g.attrs.isEnd === true));
    const order = orderOf(model, [...new Set(ends.map((f) => rootOf(model, f)))]);
    for (const [k, name] of [u.attrs.sourceEndName, u.attrs.targetEndName].entries()) {
      const thing = model.get((k === 0 ? u.source : u.target)![0]!);
      const by = typeof name === 'string' ? ends.find((f) => effectiveNameOf(model, f) === name) : undefined;
      const root = typeof name === 'string' ? by && rootOf(model, by) : order[k];
      if (thing === undefined || root === undefined) continue;
      for (const g of new Set(ends.filter((f) => rootOf(model, f) === root).flatMap((f) => [f, ...redefinedClosure(model, f)]))) out.set(g.id, [...(out.get(g.id) ?? []), thing]);
    }
  }
  return out;
}
/** The ends in the order they are declared in. */
function orderOf(model: Model, roots: readonly ElementId[]): ElementId[] {
  const place = (id: ElementId): number => { const { ownerId } = model.require(id); return ownerId === null ? 0 : model.children(ownerId).findIndex((c) => c.id === id); };
  return [...roots].sort((a, b) => place(a) - place(b));
}

/**
 * The numbers that `x` and `y` both have, each by its names from the one and from the other; nothing where there are too many. Nor where
 * each has a feature of its own by one name, `part boat { part lamp; } part other { part lamp; }`: whether these are one is not told.
 */
function numbersOfBoth(model: Model, x: ElementRecord, y: ElementRecord, depth = 0): [string[], string[]][] | undefined {
  const out: [string[], string[]][] = [];
  const theirs = new Map(featuresOf(model, y.id).map((g) => [rootOf(model, g), g]));
  const named = new Set([...theirs.values()].filter((g) => isUsage(g.eClass)).map((g) => effectiveNameOf(model, g)));
  for (const f of featuresOf(model, x.id)) {
    const g = isUsage(f.eClass) ? theirs.get(rootOf(model, f)) : undefined;
    const a = isUsage(f.eClass) ? effectiveNameOf(model, f) : undefined;
    const b = g === undefined ? undefined : effectiveNameOf(model, g);
    if (g === undefined && a !== undefined && named.has(a)) return undefined;
    if (g === undefined || a === undefined || b === undefined) continue;
    if (f.eClass === 'AttributeUsage') {
      if (featuresOf(model, f.id).length > 0) return undefined;
      out.push([[a], [b]]);
    } else if (STEP_KINDS.has(f.eClass)) {
      if (!isOne(model, f) || !isOne(model, g)) return undefined;
      const inner = depth >= DEEPEST ? undefined : numbersOfBoth(model, f, g, depth + 1);
      if (inner === undefined) return undefined;
      out.push(...inner.map(([p, q]): [string[], string[]] => [[a, ...p], [b, ...q]]));
    }
    if (out.length > MOST) return undefined;
  }
  return out;
}

const isValued = (f: ElementRecord): boolean => f.attrs.value !== undefined && f.attrs.value !== null;
/** `ref part r ::> a;` or `:> a`: another way to say what it is. */
const isGivenByName = (model: Model, f: ElementRecord): boolean => model.relationshipsFrom(f.id).some((r) => {
  const to = model.get(r.target?.[0] ?? '');
  return (r.eClass === 'ReferenceSubsetting' || r.eClass === 'Subsetting') && to !== undefined && isUser(to) && isUsage(to.eClass);
});
interface Stands { from: ElementId; path: string[]; is: ElementRecord }
/**
 * What the end `f` of a binding is: a part itself, and of a reference that is given by a name the part of that name. Nothing for what is
 * connected at an end, which each usage says ({@link ./one-thing}), nor where a default, a list or a condition gives it, or where a part of
 * the type is given another. `ref part r = x;` in a type names the x beside it: in `bind s.r = o;` that of s, and never that of the type.
 */
function standsAt(model: Model, first: Stands, givenAnew: ReadonlySet<ElementId>): Stands | undefined {
  let at = first;
  for (let n = 0; n < 8; n++) {
    const { is } = at;
    if (givenAnew.has(is.id) || [is, ...model.ancestors(is.id)].some((a) => a.attrs.isEnd === true) || isGivenByName(model, is)) return undefined;
    const by = statedBy(model, is);
    if (by === undefined || !isValued(by)) return at;
    const text = typeof by.attrs.value === 'string' && by.attrs.defaultValue !== true ? by.attrs.value.trim() : undefined;
    const next = text === undefined ? undefined : byName(model, by, text, givenAnew);
    const first = next === undefined ? undefined : model.get(next.from);
    if (next === undefined || first === undefined) return undefined;
    if (model.ancestors(first.id).every(isPackage)) { at = next; continue; }
    const place = at.path.length > 0 ? { from: at.from, path: at.path.slice(0, -1) } : { from: is.ownerId, path: [] };
    if (first.ownerId !== by.ownerId || place.from === null) return undefined;
    at = { from: place.from, path: [...place.path, effectiveNameOf(model, first) ?? '', ...next.path], is: next.is };
  }
  return undefined;
}
/** What `text`, a plain name in the words of `el`, leads to; nothing where a step of it is another thing by a name of its own. */
function byName(model: Model, el: ElementRecord, text: string, givenAnew: ReadonlySet<ElementId>): Stands | undefined {
  const steps = namesOf(text) === undefined ? undefined : named(model, el, text);
  const last = steps?.at(-1);
  if (steps === undefined || last === undefined || steps.slice(0, -1).some((s) => givenAnew.has(s.id) || isGivenByName(model, s) || statedBy(model, s)?.attrs.value !== undefined)) return undefined;
  return { from: steps[0]!.id, path: steps.slice(1).map((s) => effectiveNameOf(model, s) ?? ''), is: last };
}

/** The feature at the end of `path` from `from`: a copy that says nothing where it has it from a general. */
export function ownAt(m: Model, from: ElementId, path: readonly string[]): ElementId | undefined {
  let at = from;
  for (const name of path) {
    const f = firstNamed(m, at, name);
    if (f === undefined) return undefined;
    if (f.ownerId === at) { at = f.id; continue; }
    const id = `${at}::said::${f.id}`;
    m.create(f.eClass, { id, ownerId: at, declaredName: name, attrs: { implicit: true, ...(f.attrs.isRef === true ? { isRef: true } : {}) } });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id] });
    land(m, id, f.id, at);
    at = id;
  }
  return at;
}

/** `model` with what is said by each name of a thing written beside it; `model` itself where there is nothing. */
export function saidBeside(model: Model): Model {
  const facts: { q: ElementRecord; said: Fact[] }[] = [];
  const noted: ElementId[] = [];
  const moved: ElementRecord[] = [];
  const names = model.all().filter((q) => isUser(q) && isWhole(q) && q.ownerId !== null && (q.attrs.isEnd === true || typeof statedBy(model, q)?.attrs.value === 'string'));
  const isName = new Set(names.map((q) => q.id));
  const links = names.some((q) => q.attrs.isEnd === true) ? connectedAt(model) : new Map<ElementId, ElementRecord[]>();
  for (const q of names) {
    const name = effectiveNameOf(model, q);
    const things = thingsOf(model, q, links);
    if (name === undefined || things === undefined || !isOne(model, q)) continue;
    // The types that not each of the things has anyway, and that nothing it redefines has said by now.
    const kinds = things.map((thing) => new Set(kindsOf(model, thing).map((g) => g.id)));
    const saidAbove = new Set(redefinedClosure(model, q).filter((g) => isName.has(g.id) && thingsOf(model, g, links) !== undefined).flatMap((g) => kindsOf(model, g).map((x) => x.id)));
    const more = kindsOf(model, q).filter((t) => !saidAbove.has(t.id) && kinds.some((has) => !has.has(t.id)));
    const body = model.children(q.id).filter((c) => isUser(c) && c.attrs.implicit !== true && (isUsage(c.eClass) || isBindingEdge(c)));
    // What the body of a reference in a type or a part asserts is put in its names there ({@link ./reference-bodies}), and a value that
    // it gives a part of the same is that of the part ({@link ./one-thing}). One that it gives something else is said here.
    const isOfPackage = isPackage(model.require(q.ownerId!));
    try {
      const said = more.flatMap((t) => {
        // By the names of the first, and only where it can be said of each.
        const [all] = things.map((thing) => told(model, [t], thing, [name])) as [Fact[]];
        return t.id !== q.id || q.attrs.isEnd === true || isOfPackage ? all : all.filter((f) => f.of.eClass === 'AttributeUsage' && isElsewhere(model, q, isName));
      });
      if (said.length > 0) facts.push({ q, said });
      if (q.attrs.isEnd === true || isOfPackage || body.length === 0) noted.push(q.id);
      if (q.attrs.isEnd !== true) moved.push(...said.flatMap((f) => (model.ancestors(f.of.id).some((a) => a.id === q.id) ? [f.of] : [])));
    } catch (e) { if (!(e instanceof NotSo)) throw e; }
  }
  // What a name of its own says anew in a part of the type: `ref part :>> y = a;`.
  const givenAnew = new Set(model.all().filter((q) => isUser(q) && isWhole(q) && (isGivenByName(model, q) || isValued(q))).flatMap((q) => redefinedClosure(model, q).map((g) => g.id)));
  const joined = model.all().flatMap((b) => {
    if (!isUser(b) || !isBindingEdge(b) || b.ownerId === null) return [];
    const [x, y] = [model.get(b.source?.[0] ?? ''), model.get(b.target?.[0] ?? '')];
    if (x === undefined || y === undefined || !isWhole(x) || !isWhole(y) || !isOne(model, x) || !isOne(model, y)) return [];
    const [one, other] = [x, y].map((f) => standsAt(model, { from: f.id, path: [], is: f }, givenAnew));
    const both = one === undefined || other === undefined ? undefined : numbersOfBoth(model, one.is, other.is);
    return both === undefined || both.length === 0 ? [] : [{ b, one: one!, other: other!, both }];
  });
  // And `assert constraint { r == a }` of two parts says that they are one, as a binding does. The relation itself stays unread.
  const equated = model.ofKind('ConstraintUsage').flatMap((c) => {
    const sides = isUser(c) && c.ownerId !== null && c.attrs.requirementRole === 'assert' && c.attrs.negated !== true && c.attrs.isNegated !== true && typeof c.attrs.expression === 'string' ? c.attrs.expression.split('==') : [];
    const ends = sides.length !== 2 ? [] : sides.map((text) => byName(model, c, text.trim(), givenAnew));
    const [x, y] = ends;
    return x === undefined || y === undefined || ![x, y].every(({ is }) => isWhole(is) && isOne(model, is)) ? [] : [{ c, x, y }];
  });
  // `attribute b : Real :> a;` where there is one a is that a: each of the values of b is one of a (KerML 7.3.4.4).
  const subsets = model.ofKind('Subsetting').flatMap((r) => {
    const [g, f] = [model.get(r.source?.[0] ?? r.ownerId ?? ''), model.get(r.target?.[0] ?? '')];
    if (g === undefined || f === undefined || g.ownerId === null || ![g, f].every((x) => isUser(x) && x.eClass === 'AttributeUsage' && x.attrs.isEnd !== true && isOne(model, x) && featuresOf(model, x.id).length === 0)) return [];
    const owner = model.require(g.ownerId);
    const path = typeof r.attrs.chain === 'string' ? namesOf(r.attrs.chain) : [effectiveNameOf(model, f) ?? ''];
    if (isPackage(owner) || !(isUsage(owner.eClass) || isDefinition(owner.eClass)) || path === undefined || path.length > 1 || firstNamed(model, owner.id, path[0]!) === undefined) return [];
    return [{ r, g, owner, path }];
  });
  if (facts.length + noted.length + joined.length + equated.length + subsets.length === 0) return model;
  return readingFrom(model, (m) => {
    for (const id of noted) m.setAttrs(id, { saidBeside: true });
    for (const c of moved) if (c.eClass === 'AttributeUsage') m.setAttrs(c.id, { value: undefined, valueText: undefined, unit: undefined }); else m.remove(c.id);
    for (const { q, said } of facts) for (const [k, { of, text, isNumber }] of said.entries()) {
      m.create('ConstraintUsage', { id: `${q.id}::${k}${AGAIN}${of.id}`, ownerId: q.ownerId!, attrs: { requirementRole: 'assert', declares: 'constraint', expression: text, saidBy: of.id, saidOf: q.id, ...(isNumber === true ? { saidNumber: true } : {}) } as Record<string, AttrValue> });
    }
    for (const { r, g, owner, path } of subsets) {
      const target = ownAt(m, owner.id, path);
      if (target === undefined || target === g.id) continue;
      m.setAttrs(g.id, { saidBeside: true });
      m.create('BindingConnectorAsUsage', { id: `${g.id}::one${AGAIN}${r.id}`, ownerId: owner.id, source: [g.id], target: [target], attrs: { saidBy: r.id } });
    }
    for (const { c, x, y } of equated) {
      const [source, target] = [ownAt(m, x.from, x.path), ownAt(m, y.from, y.path)];
      if (source !== undefined && target !== undefined) m.create('BindingConnectorAsUsage', { id: `${c.id}::whole${AGAIN}${c.id}`, ownerId: c.ownerId, source: [source], target: [target], attrs: { saidBy: c.id } });
    }
    for (const { b, one, other, both } of joined) {
      const ends = both.map(([a, c]) => [ownAt(m, one.from, [...one.path, ...a]), ownAt(m, other.from, [...other.path, ...c])] as const);
      // Where one of the numbers is not found from there, the binding stays one that is not read.
      if (ends.some(([source, target]) => source === undefined || target === undefined)) continue;
      m.setAttrs(b.id, { saidBeside: true });
      for (const [k, [source, target]] of ends.entries()) m.create(b.eClass, { id: `${b.id}::${k}${AGAIN}${b.id}`, ownerId: b.ownerId, source: [source!], target: [target!], attrs: { saidBy: b.id } });
    }
  });
}
