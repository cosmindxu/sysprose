/**
 * What another name of a thing says of it is named, and not read.
 *
 * A reference, an end or a binding says which thing it is, and with that it says more of the thing. By `ref part light : Small = lamp;` lamp
 * is a Small, and by `end part l : Small` so is what is connected there, whatever type it is written with (KerML 7.4.6, SysML 7.13.2);
 * by `bind h.q = a;` each number of the one is that of the other (KerML 7.4.7), and by `attribute b :> a;`, where there is one a, b is
 * one of a (KerML 7.3.4.4). None of this is read: no check is handed a fact, a number or a relation of it. What is handed on is a note of each,
 * a comment beside the name that no reader reads, and the worklist has a row of it that is refused ({@link saidByNames}, asked by
 * ./obligations): over the numbers of the thing that the statement may be about, so that no word leaves that could be another by it. A
 * word that stands without it stays.
 *
 * It is named wherever it is written, also in what need not be there, for with that it is so. What this finds no numbers for is told by
 * {@link ./asked-names} and by the account ({@link ./account}), as is a name of which it is not found what it is.
 */
import { isDefinition, isRelationship, isUsage, unquoteName, type ElementId, type ElementRecord, type Model } from '@core/index';
import { resolveFullName } from './bind';
import { firstNamed, isPackage, namesOf, quote, statedBy } from './connected-ends';
import { isBindingEdge } from './connectors';
import { isReadAsOther } from './defining-equation';
import { before, isSign, partsOf, resultText, tokensOf, WORDS } from './expression-tokens';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { AGAIN, named } from './one-thing';
import { land, readingFrom, STEP_KINDS } from './path-values';

/** So many numbers of two wholes are paired, and so far down; so many are named of one thing. */
const MOST = 60;
const DEEPEST = 4;
const NAMED = 200;

/** What one statement says of a thing by another name: the numbers it may be about, by their names from the holder of the name. */
interface Note { of: ElementRecord; names: ReadonlySet<string> }

const isUser = (e: ElementRecord): boolean => e.attrs.isLibrary !== true;
export const isWhole = (f: ElementRecord): boolean => isUsage(f.eClass) && (STEP_KINDS.has(f.eClass) || (f.attrs.isRef === true && f.eClass !== 'AttributeUsage'));
const isOne = (model: Model, f: ElementRecord): boolean => [f, ...redefinedClosure(model, f)].every((g) => g.attrs.multiplicity === undefined || /^\[?\s*1\s*(?:\.\.\s*1\s*)?\]?$/.test(String(g.attrs.multiplicity)));
/** The first feature of the line that `f` redefines: two of one line are one feature. */
const rootOf = (model: Model, f: ElementRecord): ElementId => redefinedClosure(model, f).at(-1)?.id ?? f.id;
const featuresOf = (model: Model, id: ElementId): ElementRecord[] => effectiveFeatures(model, id).filter(isUser);
/** `f` and all it is one of, of the user's own. */
const kindsOf = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...generalizationsOf(model, f.id)].filter(isUser);
const LIMITED = /^(?:Natural|Positive|Integer|Boolean|String)$/;

/** The numbers, texts and the like that are `f` or in it, each by its names after `path`. */
function numbersAt(model: Model, f: ElementRecord, path: readonly string[], depth = 0): string[][] {
  const inner = featuresOf(model, f.id).filter((g) => g.eClass === 'AttributeUsage' || isWhole(g));
  if (f.eClass === 'AttributeUsage' && inner.length === 0) return [[...path]];
  return depth > DEEPEST ? [] : inner.flatMap((g) => { const name = effectiveNameOf(model, g); return name === undefined ? [] : numbersAt(model, g, [...path, name], depth + 1); }).slice(0, NAMED);
}

/** The numbers at the end of `rest` from `f`, or as far as that leads. */
function numbersBelow(model: Model, f: ElementRecord, path: readonly string[], rest: readonly string[]): string[][] {
  const [name, ...more] = rest;
  const next = name === undefined ? undefined : firstNamed(model, f.id, name);
  return next === undefined || !isUser(next) ? numbersAt(model, f, path) : numbersBelow(model, next, [...path, name!], more);
}

/**
 * What the statements of `kinds`, types or a body, may be about of a thing that is one of them, by the names from the holder of its other
 * name down to it, `way`. `thing` is what it is.
 */
function notesOf(model: Model, kinds: readonly ElementRecord[], thing: ElementRecord, way: readonly string[]): Note[] {
  const its = (f: ElementRecord): ElementRecord | undefined => featuresOf(model, thing.id).find((g) => rootOf(model, g) === rootOf(model, f));
  const nameOf = (f: ElementRecord): string[] => [...way, effectiveNameOf(model, f) ?? ''];
  return kinds.flatMap((t) => model.children(t.id).flatMap((c): Note[] => {
    if (!isUser(c) || c.attrs.implicit === true || isDefinition(c.eClass)) return [];
    const names = new Set<string>();
    const add = (all: readonly string[][]): void => { for (const path of all) names.add(path.map(quote).join('.')); };
    /** What `text` of `el` names: of the thing; by what only the type has, what that is worked out from; and of a package. */
    const read = (el: ElementRecord, text: string, seen: ReadonlySet<ElementId> = new Set()): void => {
      const tokens = tokensOf(text);
      for (const [i, token] of tokens.entries()) {
        if (token.is !== 'name' || WORDS.has(token.text) || isSign(tokens[before(tokens, i)], '.')) continue;
        const [first, ...rest] = partsOf(token.text).map((n) => unquoteName(n)!);
        const own = token.text.includes('::') ? undefined : firstNamed(model, t.id, first!);
        if (own === undefined) {
          const outside = resolveFullName(model, token.text.includes('::') ? token.text : first!, el.id) ?? resolveFullName(model, token.text.includes('::') ? token.text : first!, t.ownerId);
          if (outside === undefined || !isUser(outside) || !isUsage(outside.eClass) || !model.ancestors(outside.id).every(isPackage)) continue;
          for (const path of numbersBelow(model, outside, [], token.text.includes('::') ? [] : rest)) names.add([effectiveQualifiedName(model, outside.id), ...path.map(quote)].join('.'));
          continue;
        }
        const f = isUser(own) ? its(own) : undefined;
        if (f !== undefined) { add(numbersBelow(model, f, nameOf(f), rest)); continue; }
        if (isUser(own) && !seen.has(own.id)) for (const by of [own, ...redefinedClosure(model, own)]) if (by.attrs.value !== undefined && by.attrs.value !== null) read(by, resultText(by), new Set([...seen, own.id]));
      }
    };
    /** What is written in `c` and in all it has, but for what is only asked. */
    const readAll = (): void => {
      for (const e of [c, ...model.descendants(c.id), ...(c.eClass === 'ConstraintUsage' ? generalizationsOf(model, c.id) : [])]) {
        if (!isUser(e) || (e.eClass === 'ConstraintUsage' && c.eClass !== 'ConstraintUsage' && e.attrs.requirementRole !== 'assert')) continue;
        if (typeof e.attrs.expression === 'string') read(e, e.attrs.expression);
        if (e.attrs.value !== undefined && e.attrs.value !== null) read(e, resultText(e));
        if (!isRelationship(e.eClass) && !isBindingEdge(e) && (e.source ?? []).length + (e.target ?? []).length === 0) continue;
        for (const [chain, id] of [[e.attrs.sourceChain, e.source?.[0]], [e.attrs.targetChain, e.target?.[0]]]) {
          const path = typeof chain === 'string' ? chain : pathDown(model, t, String(id));
          if (path !== undefined) read(e, path);
        }
      }
    };
    const f = isUsage(c.eClass) && c.eClass !== 'ConstraintUsage' ? its(c) : undefined;
    let more: Note[] = [];
    if (f !== undefined && isWhole(c)) {
      const known = new Set(kindsOf(model, f).map((g) => g.id));
      more = notesOf(model, kindsOf(model, c).filter((g) => !known.has(g.id)), f, nameOf(f));
      // Which part it is, it is said to be.
      if (c.attrs.value !== undefined) add(numbersAt(model, f, nameOf(f)));
    } else if (f !== undefined) {
      const has = new Set(model.typesOf(f.id).map((x) => x.id));
      const isSaid = c.attrs.value !== undefined || model.children(c.id).some((x) => isUsage(x.eClass)) || model.typesOf(c.id).some((x) => !has.has(x.id) && (isUser(x) || LIMITED.test(x.declaredName ?? '')));
      if (isSaid) { add(numbersAt(model, f, nameOf(f))); readAll(); }
    } else if (/^Satisfy/.test(c.eClass)) add(numbersAt(model, thing, way));
    else if (c.eClass !== 'ConstraintUsage' || c.attrs.requirementRole === 'assert') {
      // A number that only the type has says nothing of the others by itself, nor does the binding it is worked out by.
      if (c.eClass !== 'AttributeUsage' && !isWorkedOutBy(model, t, c, (e) => its(e) !== undefined)) readAll();
    }
    return [...(names.size === 0 ? [] : [{ of: c, names }]), ...more];
  }));
}

const sayers = new WeakMap<Model, { rev: number; by: Map<string, Set<ElementId>> }>();
/** By each name, what says something with it: a value, an assertion or what is asked, a binding or an end, a feature with a value, and what is one of it. */
function saysWith(model: Model): Map<string, Set<ElementId>> {
  const known = sayers.get(model);
  if (known !== undefined && known.rev === model.rev) return known.by;
  const by = new Map<string, Set<ElementId>>();
  const add = (name: string | undefined, id: ElementId): void => { if (name !== undefined) by.set(name, (by.get(name) ?? new Set()).add(id)); };
  for (const e of model.all()) {
    if (!isUser(e) || (e.eClass === 'ConstraintUsage' && e.attrs.requirementRole === undefined)) continue;
    if (e.attrs.value !== undefined) add(effectiveNameOf(model, e), e.id);
    for (const a of ['expression', 'value', 'sourceChain', 'targetChain']) if (typeof e.attrs[a] === 'string') for (const x of tokensOf(e.attrs[a])) if (x.is === 'name') for (const n of partsOf(x.text)) add(unquoteName(n) ?? n, e.id);
    if (e.eClass !== 'FeatureTyping') for (const id of [e.source?.[0], e.target?.[0]]) if (id !== undefined && model.has(id)) add(effectiveNameOf(model, model.require(id)), e.id);
  }
  sayers.set(model, { rev: model.rev, by });
  return by;
}

/**
 * Is the binding `c`, in the body `t`, only what a number is worked out by that is of that body or of the package around it, and of nothing
 * else: `attribute k : Real; bind k = x;`? No more is said of that number then: no text that says something has its name.
 */
function isWorkedOutBy(model: Model, t: ElementRecord, c: ElementRecord, isOfThing: (e: ElementRecord) => boolean): boolean {
  if (!isBindingEdge(c)) return false;
  const k = [c.source?.[0], c.target?.[0]].map((id) => (id === undefined ? undefined : model.get(id))).find((e) => e !== undefined && e.eClass === 'AttributeUsage' && !isOfThing(e) && featuresOf(model, e.id).length === 0 &&
    e.attrs.value === undefined && (e.ownerId === t.id || (e.ownerId === t.ownerId && e.ownerId !== null && isPackage(model.require(e.ownerId)))) && kindsOf(model, e).length === 1 && !model.typesOf(e.id).some((x) => LIMITED.test(x.declaredName ?? '')));
  return k !== undefined && [...(saysWith(model).get(effectiveNameOf(model, k) ?? '') ?? [])].every((id) => id === c.id);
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

/** The things a name is, each where it is said: of a reference by its value, of an end of a definition by what each usage connects there. */
function thingsOf(model: Model, q: ElementRecord, links: ReadonlyMap<ElementId, readonly ElementRecord[]>): readonly ElementRecord[] | undefined {
  if (q.attrs.isEnd === true && links.has(q.id)) return links.get(q.id);
  const by = statedBy(model, q);
  if (by === undefined || typeof by.attrs.value !== 'string' || namesOf(by.attrs.value.trim()) === undefined) return undefined;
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

/** Each two numbers that are one if `x` and `y` are, by where each starts and its names from there; all that either has, where it is not told which. */
export function pairsOf(model: Model, x: Stands, y: Stands): readonly (readonly [readonly string[], readonly string[]])[] {
  const both = numbersOfBoth(model, x.is, y.is);
  if (both !== undefined) return both.map(([a, b]) => [[x.from, ...x.path, ...a], [y.from, ...y.path, ...b]]);
  const all = [x, y].flatMap((s) => numbersAt(model, s.is, []).map((path) => [s.from, ...s.path, ...path]));
  return all.map((path, k) => [path, all[(k + 1) % all.length]!]);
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
    // Of two types that each have one of the name, the one found can be of the second with the copy there already.
    if (m.has(id)) { at = id; continue; }
    m.create(f.eClass, { id, ownerId: at, declaredName: name, attrs: { implicit: true, ...(f.attrs.isRef === true ? { isRef: true } : {}) } });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id] });
    land(m, id, f.id, at);
    at = id;
  }
  return at;
}

/** `model` with a note of what is said by each other name of a thing; `model` itself where there is nothing. */
export function saidBeside(model: Model): Model {
  const notes: { id: ElementId; ownerId: ElementId | null; attrs: Record<string, string | boolean | string[]> }[] = [];
  const names = model.all().filter((q) => isUser(q) && isWhole(q) && q.ownerId !== null && (q.attrs.isEnd === true || typeof statedBy(model, q)?.attrs.value === 'string'));
  const isName = new Set(names.map((q) => q.id));
  const links = names.some((q) => q.attrs.isEnd === true) ? connectedAt(model) : new Map<ElementId, ElementRecord[]>();
  for (const q of names) {
    const name = effectiveNameOf(model, q);
    const things = thingsOf(model, q, links);
    if (name === undefined || things === undefined) continue;
    // What the body of a reference in a type or a part asserts is put in its names there ({@link ./reference-bodies}), and a value that
    // it gives a part of the same is that of the part ({@link ./one-thing}).
    const isRead = (f: ElementRecord): boolean => q.attrs.isEnd !== true && !isPackage(model.require(q.ownerId!)) && !(f.eClass === 'AttributeUsage' && isElsewhere(model, q, isName));
    const saidAbove = new Set(redefinedClosure(model, q).filter((g) => isName.has(g.id) && thingsOf(model, g, links) !== undefined).flatMap((g) => kindsOf(model, g).map((x) => x.id)));
    const said = new Map<ElementId, { of: ElementRecord; names: Set<string>; type: ElementRecord }>();
    for (const thing of new Set(things)) {
      const has = new Set(kindsOf(model, thing).map((g) => g.id));
      for (const t of kindsOf(model, q)) {
        if (saidAbove.has(t.id) || has.has(t.id)) continue;
        for (const { of, names: about } of notesOf(model, [t], thing, [name])) {
          if (t.id === q.id && isRead(of)) continue;
          const known = said.get(of.id) ?? { of, names: new Set<string>(), type: t };
          for (const x of about) known.names.add(x);
          said.set(of.id, known);
        }
      }
    }
    const what = things.length === 1 ? `\`${effectiveNameOf(model, things[0]!) ?? ''}\`` : 'each part that is connected there';
    for (const { of, names: about, type } of said.values()) notes.push({ id: `${q.id}::said${AGAIN}${of.id}`, ownerId: q.ownerId, attrs: {
      onlyNamed: true, saidBy: of.id, saidOf: q.id, about: [...about].slice(0, NAMED),
      why: `\`${name}\` is ${what}, and what ${type.id === q.id ? 'is said in its body' : `is said of every \`${effectiveNameOf(model, type) ?? ''}\``} is not read of that by this name`,
    } });
  }
  // What a name of its own says anew in a part of the type: `ref part :>> y = a;`.
  const givenAnew = new Set(model.all().filter((q) => isUser(q) && isWhole(q) && (isGivenByName(model, q) || isValued(q))).flatMap((q) => redefinedClosure(model, q).map((g) => g.id)));
  /** A note of each two numbers that are one if `x` and `y` are. */
  const pair = (id: ElementId, by: ElementRecord, x: Stands, y: Stands, why: string): void => {
    for (const [k, [one, other]] of pairsOf(model, x, y).entries()) notes.push({ id: `${id}::${k}${AGAIN}${by.id}`, ownerId: by.ownerId, attrs: { onlyNamed: true, saidBy: by.id, one: [...one], other: [...other], why } });
  };
  /** A binding for each equality of two parts, for what a value in the one may be by the other. */
  const equal: { id: ElementId; ownerId: ElementId; source: ElementId[]; target: ElementId[]; attrs: Record<string, string | boolean> }[] = [];
  for (const b of model.all()) {
    if (!isUser(b) || b.ownerId === null) continue;
    if (isBindingEdge(b)) {
      const [x, y] = [model.get(b.source?.[0] ?? ''), model.get(b.target?.[0] ?? '')];
      if (x === undefined || y === undefined || !isWhole(x) || !isWhole(y) || !isOne(model, x) || !isOne(model, y) || isReadAsOther(model, b.id)) continue;
      const [one, other] = [x, y].map((f) => standsAt(model, { from: f.id, path: [], is: f }, givenAnew));
      if (one !== undefined && other !== undefined) pair(b.id, b, one, other, 'a binding of two parts makes each number of the one that of the other, and that is not read');
    } else if (b.eClass === 'ConstraintUsage' && b.attrs.requirementRole === 'assert' && b.attrs.negated !== true && b.attrs.isNegated !== true && typeof b.attrs.expression === 'string') {
      // `assert constraint { r == a }` of two parts says that they are one, as a binding does.
      const sides = b.attrs.expression.split('==');
      const [x, y] = sides.length !== 2 ? [] : sides.map((text) => byName(model, b, text.trim(), givenAnew));
      if (x === undefined || y === undefined || !isWhole(x.is) || !isWhole(y.is)) continue;
      pair(b.id, b, x, y, 'two parts that are said to be equal have each number in common, and that is not read');
      equal.push({ id: `${b.id}::equal`, ownerId: b.ownerId, source: [x.is.id], target: [y.is.id], attrs: { sourceChain: sides[0]!.trim(), targetChain: sides[1]!.trim(), isNotFollowed: true } });
    }
  }
  // `attribute b : Real :> a;` where there is one a is that a: each of the values of b is one of a.
  for (const r of model.ofKind('Subsetting')) {
    const [g, f] = [model.get(r.source?.[0] ?? r.ownerId ?? ''), model.get(r.target?.[0] ?? '')];
    if (g === undefined || f === undefined || g.ownerId === null || ![g, f].every((x) => isUser(x) && x.eClass === 'AttributeUsage' && x.attrs.isEnd !== true && featuresOf(model, x.id).length === 0) || !isOne(model, f)) continue;
    // Where nobody says anything of a, there is nothing to say of b by it.
    if (g.attrs.value === undefined && [...(saysWith(model).get(effectiveNameOf(model, f) ?? '') ?? [])].every((id) => id === r.id)) continue;
    const owner = model.require(g.ownerId);
    const path = typeof r.attrs.chain === 'string' ? namesOf(r.attrs.chain) : [effectiveNameOf(model, f) ?? ''];
    if (isPackage(owner) || !(isUsage(owner.eClass) || isDefinition(owner.eClass)) || path === undefined || firstNamed(model, owner.id, path[0]!) === undefined) continue;
    notes.push({ id: `${g.id}::one${AGAIN}${r.id}`, ownerId: owner.id, attrs: { onlyNamed: true, saidBy: r.id, one: [g.id], other: [owner.id, ...path], why: `\`${effectiveNameOf(model, g) ?? ''}\` is one of \`${path.join('.')}\`, of which there is one, and that the two have one number is not read` } });
  }
  return notes.length === 0 ? model : readingFrom(model, (m) => {
    for (const { id, ownerId, attrs } of notes) if (!m.has(id)) m.create('Comment', { id, ownerId, attrs: { implicit: true, ...attrs } });
    for (const { attrs, ...of } of equal) if (!m.has(of.id)) m.create('BindingConnectorAsUsage', { ...of, attrs: { implicit: true, ...attrs } });
  });
}

/**
 * The reading `model` with each statement that it has a note of written out, for the names in it alone ({@link ./obligations} refuses each
 * row of it): `n == n` for every number it may be about, and a binding of two that may be one. `undefined` where there is no note.
 */
export function saidByNames(model: Model): Model | undefined {
  const notes = model.ofKind('Comment').filter((e) => e.attrs.onlyNamed === true);
  if (notes.length === 0) return undefined;
  return readingFrom(model, (m) => {
    for (const { id, ownerId, attrs } of notes) {
      m.remove(id);
      const { about, one, other, implicit: _, ...rest } = attrs;
      if (Array.isArray(about)) { m.create('ConstraintUsage', { id, ownerId, attrs: { ...rest, requirementRole: 'assert', declares: 'constraint', expression: about.map((n) => `${n} == ${n}`).join(' and ') } }); continue; }
      const [source, target] = [one, other].map((at) => (Array.isArray(at) ? ownAt(m, at[0]!, at.slice(1)) : undefined));
      if (source !== undefined && target !== undefined) m.create('BindingConnectorAsUsage', { id, ownerId, source: [source], target: [target], attrs: rest });
    }
  });
}
