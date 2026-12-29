/**
 * `sum((a, b))` and `(w1, w2)->forAll { in w : Wheel; w.mass <= most }`, read as what they say of each item: `a + b`, and
 * `(w1.mass <= most) and (w2.mass <= most)`.
 *
 * The text is put in for the reading every part of the tool is handed ({@link ./path-values}), as a call's formula is, and only
 * where the model says which items there are:
 *  - a list that is written out, there or as the value of the feature named, and that nothing in the model replaces;
 *  - a feature of a fixed count (`part wheels : Wheel[4]`) that nothing tells apart: each then has the same value, and the sum
 *    is `4 * wheels.mass`. The value has to be stated: four values that nobody states need not be one, for a sum or a `forAll`.
 * Two equal values of a list are both counted. `sum` is the library's; a function of the model with that name is no sum.
 *
 * ONE OR ALL. `wheels.mass` is the mass of every wheel, and so stands in a list alone. Put in for an item it is the mass of one of
 * them, and the name says so ({@link Token.one}): beside it, `wheels.mass` as the author writes it still is every wheel's.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, unquoteName } from '@core/index';
import { namesStatementLocal, resolveFullName } from './bind';
import { FIELDS, LONGEST, noted, withCalls, writtenText, type Need, type PutInText } from './calculation-calls';
import { declaredKind, holdsOne, kindOf, NotRead, stepsNamed, typeOf, unfit } from './calculation-kinds';
import { conforms } from './conformance';
import { after, argumentsOf, before, closing, headOf, isAbsentValue, isSign, notRead, operandOf, partsOf, readable, refOf, resultText, shown, sign, textOf, tokensOf, trimmed, Unread, WORDS, type Token } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, ownFeatures, redefinedClosure } from './inheritance';
import { boundTo, givenElsewhere, someOf, standInsFor } from './other-values';

/** The features whose stated values a text needs ({@link PutInText.needs}). */
export type Needs = Map<ElementId, { how: Need; name: string }>;

/** One item of a list, or `times` of them that nothing tells apart. */
interface Item {
  tokens: Token[];
  times: number;
}

const LISTED = /->\s*forAll\b|\bsum'?\s*\(/;
export const SUM = /^(?:Numerical|Real|Rational|Integer)Functions::sum$|^QuantityCalculations::sum$/;
export const FOR_ALL = /^ControlFunctions::forAll$/;

/** `model` with every sum and `forAll` over a list it states put in, or `model` itself where there is none. */
export function listsPutIn(model: Model): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  const unread = new Map<ElementId, string[]>();
  for (const el of model.all()) {
    // What a constraint definition says is read where a constraint gives its parameters values ({@link ./constraint-bodies}).
    if (el.attrs.isLibrary === true || el.eClass === 'ConstraintDefinition') continue;
    for (const field of FIELDS) {
      const text = el.attrs[field];
      if (typeof text !== 'string' || !LISTED.test(text)) continue;
      try {
        const needs: Needs = new Map();
        const out = textOf(withLists(model, el, tokensOf(text), needs));
        if (out === text) continue;
        changes.set(el.id, { ...changes.get(el.id), [field]: out });
        put.push({ id: el.id, field, written: writtenText(el, field), formula: writtenText({ attrs: { ...el.attrs, [field]: out } }, field), needs });
      } catch (e) {
        if (!(e instanceof Unread)) throw e;
        unread.set(el.id, [...(unread.get(el.id) ?? []), e.message]);
      }
    }
  }
  for (const id of unread.keys()) changes.delete(id);
  return changes.size === 0 && unread.size === 0 ? model : noted(model, changes, unread, put.filter((t) => !unread.has(t.id)));
}

/** `tokens`, written at `at`, with their sums and `forAll`s put in. Every name left stands for one value. Throws {@link Unread}. */
export function withLists(model: Model, at: ElementRecord, tokens: readonly Token[], needs: Needs = new Map()): Token[] {
  const lists = new Lists(model, at, needs);
  const out = lists.putIn(tokens);
  lists.oneEach(out);
  if (textOf(out).length > LONGEST) throw new Unread(shown(textOf(tokens)), `written out it is longer than ${LONGEST} characters`);
  return out;
}

/** The features `ref` goes through at `at`, where it names some. */
function namedBy(model: Model, at: ElementRecord, name: string): ElementRecord[] | undefined {
  const ref = refOf(name);
  try {
    return ref && stepsNamed(model, at, ref);
  } catch (e) {
    if (e instanceof NotRead) return undefined;
    throw e;
  }
}

/** A clause written in the element `ownerId`, which the model does not hold: with calls, sums and `forAll`s put in, or why one is not read. */
export function clausePutIn(model: Model, ownerId: ElementId, text: string): { formula: string } | { unread: string } {
  const at: ElementRecord = { id: `${ownerId}::clause`, eClass: 'ConstraintUsage', declaredName: undefined, declaredShortName: undefined, ownerId, attrs: { expression: text } };
  try {
    return { formula: withCalls(model, at, LISTED.test(text) ? textOf(withLists(model, at, tokensOf(text))) : text) };
  } catch (e) {
    if (e instanceof Unread) return { unread: e.message };
    throw e;
  }
}

/** The name of what `name`, read at `at`, or `at` itself, needs and no part of the model states; `undefined` where it has a value or is none. */
export function unvalued(model: Model, at: ElementRecord, name: string | undefined): string | undefined {
  const f = name === undefined ? at : namedBy(model, at, name)?.at(-1);
  if (f === undefined || (f.eClass !== 'AttributeUsage' && f.eClass !== 'ReferenceUsage') || f.attrs.isLibrary === true) return undefined;
  // A binding gives it a value this tool may read.
  if (lineOf(model, f).some((g) => boundTo(model, g.id).length > 0)) return undefined;
  const { without } = settled(model, f, undefined);
  if (without?.why !== 'missing') return undefined;
  return without.name === effectiveNameOf(model, f) ? (name ?? without.name) : without.name;
}

/** `f` and all it redefines. */
const lineOf = (model: Model, f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)];

class Lists {
  constructor(
    private readonly model: Model,
    private readonly at: ElementRecord,
    private readonly needs: Needs,
  ) {}

  putIn(tokens: readonly Token[]): Token[] {
    /** What was put in for a sum or a `forAll` stays together: in parentheses of its own, or in those it stands in alone. */
    const out: (Token | Token[])[] = [];
    const flat = (parts: readonly (Token | Token[])[]): Token[] => {
      const solid = parts.filter((p) => Array.isArray(p) || p.is !== 'space');
      const alone = (p: Token[]): boolean => {
        const [before, next] = [-1, 1].map((d) => solid[solid.indexOf(p) + d]);
        return !Array.isArray(before) && isSign(before, '(') && !Array.isArray(next) && isSign(next, ')');
      };
      return parts.flatMap((p) => (!Array.isArray(p) ? [p] : alone(p) ? p : operandOf(p)));
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      const open = after(tokens, i);
      if (isSign(t, '->') && unquoteName(tokens[open]?.text ?? '') === 'forAll') {
        const from = startOfList(out);
        const end = blockEnd(tokens, after(tokens, open));
        if (from === undefined || end === undefined) throw new Unread('forAll', 'what it asks of each item is not written as `{ in x : T; … }`');
        if (tokens[open]!.known !== true) this.isLibrarys('forAll', FOR_ALL);
        out.push(this.each(flat(out.splice(from)), tokens.slice(after(tokens, open) + 1, end)));
        i = end;
        continue;
      }
      if (isSum(tokens, i) && (t.known === true || this.isLibrarys(t.text, SUM))) {
        const close = closing(tokens, open);
        if (close === undefined) throw new Unread('sum', 'its parenthesis does not close');
        out.push(this.sum(argumentsOf(tokens.slice(open + 1, close))));
        i = close;
        continue;
      }
      out.push(t);
    }
    // Nor does what is the whole text need any.
    const [only, more] = out.filter((p) => Array.isArray(p) || p.is !== 'space');
    return more === undefined && Array.isArray(only) ? only : flat(out);
  }

  private isLibrarys(name: string, wanted: RegExp): boolean {
    return isListFunction(this.model, name, this.model.has(this.at.id) ? this.at.id : this.at.ownerId, wanted);
  }

  /**
   * Holds each name of `tokens` to one value: one that goes through a feature of several is every value of it, but for one put in
   * for an item. Of such an item `callee` needs the value the model states, for what nobody states need not be the same in each.
   */
  oneEach(tokens: readonly Token[], callee?: string): void {
    for (const [i, t] of tokens.entries()) {
      const next = tokens[after(tokens, i)];
      // What is asked of a list in another way is not read at all, and each reader says so.
      if (t.is !== 'name' || WORDS.has(t.text) || isSign(next, '(') || isSign(next, '->')) continue;
      const steps = namedBy(this.model, this.at, t.text) ?? [];
      const several = steps.flatMap((f, k) => (holdsOne(this.model, f) ? [] : [k]));
      if (several.some((k) => k >= (t.one ?? 0))) throw new Unread(t.text, 'it holds more than one value');
      if (callee === undefined || several.length === 0) continue;
      const f = steps.at(-1)!;
      const { by, without } = settled(this.model, f, steps.at(-2)?.id ?? placeOf(this.model, this.at.ownerId, f));
      if (without !== undefined) throw new Unread(callee, `\`${without.name === effectiveNameOf(this.model, f) ? t.text : without.name}\` ${WITHOUT[without.why]}`);
      for (const id of by) this.needs.set(id, { how: 'alike', name: t.text });
    }
  }

  private sum(args: readonly Token[][]): Token[] {
    if (args.length !== 1) throw new Unread('sum', 'it adds one list, written `sum((a, b))`');
    const items = this.items('sum', this.putIn(args[0]!));
    if (items.length === 0) throw new Unread('sum', 'its list is empty, which says nothing of a unit');
    const out = items.flatMap(({ tokens, times }, i) => [...tokensOf(`${i === 0 ? '' : ' + '}${times === 1 ? '' : `${times} * `}`), ...operandOf(tokens)]);
    this.oneEach(out, 'sum');
    if (this.kind('sum', out).is !== 'number') throw new Unread('sum', 'its items are no numbers');
    return out;
  }

  private kind(callee: string, tokens: readonly Token[]): NonNullable<ReturnType<typeof kindOf>> {
    this.oneEach(tokens);
    const body = readable(withCalls(this.model, this.at, textOf(tokens)));
    if (body === undefined) throw new Unread(callee, 'an item is no expression this tool reads');
    try {
      return kindOf(body.node, { model: this.model, at: this.at, literals: body.literals, counted: true })!;
    } catch (e) {
      if (e instanceof NotRead) throw new Unread(callee, e.message);
      throw e;
    }
  }

  /** `{ in w : Wheel; w.mass <= most }` of each item of a list, between its braces. */
  private each(list: readonly Token[], block: readonly Token[]): Token[] {
    const read = testOf(block);
    if (read === undefined) throw new Unread('forAll', 'what it asks of each item is not written as `{ in x : T; … }`');
    const { name, type, body } = read;
    // An item put into it could name what the inner one declares.
    if (body.some((t) => isSign(t, '{'))) throw new Unread('forAll', 'it asks one `forAll` inside another');
    const items = this.items('forAll', list);
    if (items.length === 0) throw new Unread('forAll', 'its list is empty');
    const asked = items.map(({ tokens: item }) => {
      if (type !== undefined) this.ofType(item, name, type);
      const path = item.length === 1 && item[0]!.is === 'name' ? item[0]! : undefined;
      const test = this.putIn(
        body.flatMap((t): Token[] => {
          if (t.is !== 'name') return [t];
          const [head, rest] = headOf(t.text);
          const first = partsOf(head);
          if (unquoteName(first[0]!) !== name) return [t];
          if (first.length > 1 || (rest !== '' && path === undefined)) throw new Unread('forAll', `\`${t.text}\` is read of an item that is no name`);
          return path === undefined ? operandOf(item) : [{ ...path, text: path.text + rest }];
        }),
      );
      this.oneEach(test, 'forAll');
      return trimmed(test);
    });
    if (asked.length === 1) return asked[0]!;
    return asked.flatMap((t, i) => [...(i === 0 ? [] : tokensOf(' and ')), sign('('), ...t, sign(')')]);
  }

  /** Is the item of the type a `forAll` declares for it? */
  private ofType(item: readonly Token[], name: string, type: string): void {
    const text = textOf(item);
    const no = (why: string): Unread => new Unread('forAll', `\`${name}\` is a ${type} and \`${shown(text)}\` ${why}`);
    const want = resolveFullName(this.model, type, this.model.has(this.at.id) ? this.at.id : this.at.ownerId);
    if (want === undefined) throw no('cannot be held to it: the type names nothing here');
    const f = namedBy(this.model, this.at, text)?.at(-1);
    const has = f === undefined ? undefined : typeOf(this.model, f);
    if (has !== undefined && conforms(this.model, has.id, want.id)) return;
    const pseudo: ElementRecord = { id: `${want.id}::item`, eClass: 'AttributeUsage', declaredName: undefined, declaredShortName: undefined, ownerId: this.at.ownerId, attrs: { type } };
    const declared = declaredKind(this.model, pseudo);
    const why = declared == null ? 'need not be one' : unfit(declared, this.kind('forAll', item));
    if (why !== undefined) throw no(why);
  }

  /** The items a collection has, by what the model states. */
  private items(callee: string, tokens: readonly Token[]): Item[] {
    const solid = trimmed(tokens);
    if (isSign(solid[0], '(') && closing(solid, 0) === solid.length - 1) return argumentsOf(solid.slice(1, -1)).flatMap((arg) => this.items(callee, arg));
    if (solid.some((t) => isSign(t, '..'))) throw new Unread(callee, 'it goes over a range of numbers');
    if (solid.length === 0) throw new Unread(callee, 'an item of its list is missing');
    const [t, more] = solid as [Token, Token?];
    const { text } = t;
    const ref = more === undefined && t.is === 'name' ? refOf(text) : undefined;
    if (ref === undefined) return [{ tokens: solid, times: 1 }];
    let steps: ElementRecord[];
    try {
      steps = stepsNamed(this.model, this.at, ref);
    } catch (e) {
      if (e instanceof NotRead) throw new Unread(callee, notRead(text) ?? e.message);
      throw e;
    }
    const many = steps.filter((f, k) => k >= (t.one ?? 0) && !holdsOne(this.model, f));
    if (many.length === 0) return [{ tokens: solid, times: 1 }];
    if (many.length > 1) throw new Unread(callee, `\`${text}\` goes through more than one feature of several values`);
    const f = many[0]!;
    const name = effectiveNameOf(this.model, f) ?? text;
    const count = countOf(this.model, f);
    if (count === 0) throw new Unread(callee, `there is no \`${name}\`: its multiplicity is 0`);
    // What a name beside this one has, only what that has or a special of it can give anew.
    const where = steps.length > 1 ? undefined : placeOf(this.model, this.at.ownerId, f);
    const stated = lineOf(this.model, f).find((g) => g.attrs.value !== undefined);
    if (stated !== undefined) return this.written(callee, text, name, f, stated, steps.length, where);
    if (count === 'optional') throw new Unread(callee, `there may be no \`${name}\``);
    if (count === undefined) throw new Unread(callee, f.eClass === 'AttributeUsage' || f.attrs.direction !== undefined ? `\`${name}\` has no value` : `the model does not say how many \`${name}\` there are: \`${name}\` has no fixed count, such as \`[4]\``);
    if (f.eClass === 'AttributeUsage') throw new Unread(callee, `\`${name}\` has no value`);
    const apart = tellsApart(this.model, f, where);
    if (apart !== undefined) throw new Unread(callee, `\`${effectiveNameOf(this.model, apart) ?? 'a part'}\` is one of \`${name}\` and says something of its own, so they need not be alike`);
    return [{ tokens: [{ ...t, one: steps.length }], times: count }];
  }

  /** The items of the list the model writes as the value of `f`, in the names of where it is read. */
  private written(callee: string, text: string, name: string, f: ElementRecord, stated: ElementRecord, steps: number, where: ElementId | undefined): Item[] {
    const value = tokensOf(resultText(stated).trim());
    const isList = isSign(value[0], '(') && closing(value, 0) === value.length - 1;
    const left = value.length === 1 ? notRead(value[0]!.text) : undefined;
    if (left !== undefined) throw new Unread(callee, left);
    if (typeof stated.attrs.value !== 'string' || (!isList && !(value.length === 1 && value[0]!.is === 'name'))) throw new Unread(callee, `\`${name}\` holds several values and is given \`${shown(resultText(stated))}\``);
    if (steps > 1) throw new Unread(callee, `\`${text}\` is a list written in another place`);
    if (stated.attrs.initialValue === true) throw new Unread(callee, `\`${name}\` can be given another value while it runs`);
    const line = lineOf(this.model, f);
    const other = givenElsewhere(this.model, line, where) ?? line.flatMap((g) => boundTo(this.model, g.id)).map((b) => b.edge)[0];
    if (other !== undefined) throw new Unread(callee, `\`${name}\` is given another value in \`${this.model.qualifiedName(other.ownerId ?? other.id)}\``);
    if (!this.needs.has(stated.id)) this.needs.set(stated.id, { how: 'in', name });
    const names = value.map((t): Token => {
      if (t.is !== 'name' || WORDS.has(t.text)) return t;
      const here = nameIn(this.model, t.text, stated.ownerId, this.at.ownerId, where);
      if (here === undefined) throw new Unread(callee, notRead(t.text) ?? `\`${name}\` holds \`${t.text}\`, which means something else here`);
      return { is: 'name', text: here };
    });
    return this.items(callee, names);
  }
}

/**
 * Is `name`, written in `scope`, the library's function `wanted`? A refusal where it names nothing, `false` where the model has a
 * calculation of its own by that name.
 */
export function isListFunction(model: Model, name: string, scope: ElementId | null, wanted: RegExp): boolean {
  const hit = resolveFullName(model, name, scope);
  if (hit !== undefined && hit.attrs.isLibrary !== true) {
    if (hit.eClass === 'CalculationDefinition' || hit.eClass === 'CalculationUsage') return false;
    throw new Unread(name, `\`${model.qualifiedName(hit.id)}\` is no function this tool reads`);
  }
  if (hit === undefined || !wanted.test(model.qualifiedName(hit.id))) throw new Unread(name, hit === undefined ? 'the name is not imported here' : `\`${model.qualifiedName(hit.id)}\` is no function this tool reads`);
  return true;
}

/** Is the name at `i` called as `sum((a, b))` is, by itself and not of a list before it? */
export const isSum = (tokens: readonly Token[], i: number): boolean =>
  tokens[i]!.is === 'name' && isSign(tokens[after(tokens, i)], '(') && partsOf(tokens[i]!.text).at(-1)!.replace(/'/g, '') === 'sum' && !isSign(tokens[before(tokens, i)], '->');

/** Where the list before an arrow starts in `parts`: at a name, or at the parenthesis that opens it. */
export function startOfList(parts: readonly (Token | Token[])[]): number | undefined {
  const tokens = parts.map((p) => (Array.isArray(p) ? sign('…') : p));
  let i = before(tokens, tokens.length);
  if (tokens[i]?.is === 'name') return i;
  if (!isSign(tokens[i], ')')) return undefined;
  let depth = 0;
  for (; i >= 0; i--) {
    if (isSign(tokens[i], ')')) depth++;
    if (isSign(tokens[i], '(') && --depth === 0) break;
  }
  const called = tokens[before(tokens, i)];
  return i < 0 || (called?.is === 'name' && !WORDS.has(called.text)) ? undefined : i;
}

/** Where the brace at `open` closes. */
export function blockEnd(tokens: readonly Token[], open: number): number | undefined {
  if (!isSign(tokens[open], '{')) return undefined;
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (isSign(tokens[i], '{')) depth++;
    if (isSign(tokens[i], '}') && --depth === 0) return i;
  }
  return undefined;
}

/** `in ref w : Wheel; w.mass <= most` as its parameter and its test. */
export function testOf(block: readonly Token[]): { name: string; type: string | undefined; body: Token[]; typeAt: number | undefined } | undefined {
  const at = block.flatMap((t, i) => (t.is === 'space' ? [] : [i]));
  let i = 0;
  const next = (): Token | undefined => block[at[i]!];
  if (next()?.text !== 'in') return undefined;
  i++;
  if (['ref', 'attribute', 'part', 'item', 'port'].includes(next()?.text ?? '') && block[at[i + 1]!]?.is === 'name') i++;
  const name = next()?.is === 'name' ? unquoteName(next()!.text) : undefined;
  i++;
  let type: string | undefined;
  let typeAt: number | undefined;
  if (isSign(next(), ':')) {
    typeAt = at[++i];
    type = next()?.is === 'name' ? next()!.text : undefined;
    if (type === undefined) return undefined;
    i++;
  }
  if (name === undefined || !isSign(next(), ';')) return undefined;
  const body = trimmed(block.slice(at[i]! + 1));
  if (body.length === 0 || body.some((t, j) => isSign(t, ';') && !inBlock(body, j))) return undefined;
  return { name, type, body, typeAt };
}

/** Is the token at `i` inside braces of its own? */
const inBlock = (tokens: readonly Token[], i: number): boolean => tokens.slice(0, i).reduce((n, t) => n + (isSign(t, '{') ? 1 : isSign(t, '}') ? -1 : 0), 0) > 0;

/** How many values `f` holds by what it and the features it redefines state: a number, `optional` for `[0..1]`, `undefined` where no one number is stated. */
export function countOf(model: Model, f: ElementRecord): number | 'optional' | undefined {
  const stated = lineOf(model, f).flatMap((g) => (g.attrs.multiplicity === undefined ? [] : [String(g.attrs.multiplicity)]));
  const counts = stated.map((m) => {
    const [, lower, upper] = /^\s*\[?\s*(\d+)\s*(?:\.\.\s*(\d+)\s*)?\]?\s*$/.exec(m) ?? [];
    if (lower === undefined) return undefined;
    return upper === undefined || upper === lower ? Number(lower) : lower === '0' && upper === '1' ? ('optional' as const) : undefined;
  });
  const fixed = counts.filter((c) => typeof c === 'number');
  return counts[0] !== undefined && fixed.every((c) => c === fixed[0]) ? counts[0] : undefined;
}

/** A feature that is some of the values of `f`, had by `where`, and says something `f` does not: the values of `f` are then not alike. */
function tellsApart(model: Model, f: ElementRecord, where: ElementId | undefined): ElementRecord | undefined {
  const line = lineOf(model, f);
  const count = countOf(model, f);
  const others = standInsFor(model, line, where).map((s) => s.f);
  // The reading writes the count down, and a special may have another.
  const recounted = others.find((g) => countOf(model, g) !== count);
  if (recounted !== undefined) return recounted;
  const own = new Set([...line, ...others, ...generalizationsOf(model, f.id)].map((g) => g.id));
  return [...line, ...others].flatMap((g) => someOf(model, g.id)).find((s) => s.attrs.value !== undefined || ownFeatures(model, s.id).length > 0 || generalizationsOf(model, s.id).some((g) => !own.has(g.id)));
}

/** Why a value is not one the model states. */
const WITHOUT = {
  missing: 'has no value',
  runs: 'can be given another value while it runs, so the values need not be alike',
  unread: 'is given a value this tool does not read, so the values need not be alike',
} as const;

/** The features whose stated values give a feature its own, or the one that keeps it from having one, with why. */
interface Settled {
  by: ReadonlySet<ElementId>;
  without?: { name: string; why: keyof typeof WITHOUT };
}

/** {@link settled} by feature and place, `null` while it is asked: the value of a feature may be a sum over itself. */
const asked = new WeakMap<Model, { rev: number; of: Map<string, Settled | null> }>();

/**
 * What the value of `f`, read of `where`, rests on, down to what is stated: in what stands in for it there as well, and anywhere
 * where no place is given.
 */
function settled(model: Model, f: ElementRecord, where: ElementId | undefined): Settled {
  let memo = asked.get(model);
  if (memo === undefined || memo.rev !== model.rev) asked.set(model, (memo = { rev: model.rev, of: new Map() }));
  const name = effectiveNameOf(model, f) ?? '?';
  const key = `${f.id} ${where ?? ''}`;
  const hit = memo.of.get(key);
  if (hit !== undefined) return hit ?? { by: new Set(), without: { name, why: 'unread' } };
  memo.of.set(key, null);
  const line = lineOf(model, f);
  const stated = line.find((g) => g.attrs.value !== undefined);
  const by = new Set<ElementId>();
  let without: Settled['without'];
  if (stated === undefined) without = { name, why: line.some((g) => boundTo(model, g.id).length > 0) ? 'unread' : 'missing' };
  // Where the multiplicity 0 leaves no part there is no value to be another.
  const others = stated === undefined ? [] : standInsFor(model, line, where).filter((s) => s.f.attrs.value !== undefined && !isAbsentValue(s.f.attrs.value));
  for (const { f: g, of } of stated === undefined ? [] : [{ f: stated, of: where }, ...others]) {
    if (without !== undefined) break;
    by.add(g.id);
    without = g.attrs.initialValue === true ? { name, why: 'runs' } : needsOf(model, g, of, name, by);
  }
  const found = { by, ...(without === undefined ? {} : { without }) };
  memo.of.set(key, found);
  return found;
}

/** Adds to `by` what the text of the value of `g`, which gives `name` one in `where`, rests on; what keeps it from having one. */
function needsOf(model: Model, g: ElementRecord, where: ElementId | undefined, name: string, by: Set<ElementId>): Settled['without'] {
  if (typeof g.attrs.value !== 'string') return undefined;
  try {
    const needs: Needs = new Map();
    const value = withLists(model, g, tokensOf(withCalls(model, g, g.attrs.value)), needs);
    for (const id of needs.keys()) by.add(id);
    for (const [i, t] of value.entries()) {
      if (t.is !== 'name' || WORDS.has(t.text)) continue;
      const to = isSign(value[after(value, i)], '(') ? undefined : namedBy(model, g, t.text);
      if (to === undefined) return { name, why: 'unread' };
      const f = to.at(-1)!;
      // A name alone is one of what the value is read of, or of something around it, whatever that is.
      const of = settled(model, f, to.at(-2)?.id ?? (where !== undefined && has(model, where, f) ? where : undefined));
      if (of.without !== undefined) return of.without;
      for (const id of of.by) by.add(id);
    }
    return undefined;
  } catch (e) {
    if (e instanceof Unread) return { name, why: 'unread' };
    throw e;
  }
}

/** Is the feature `f` one `id` has, by its own or by what it specialises? */
const has = (model: Model, id: ElementId, f: ElementRecord): boolean => id === f.ownerId || generalizationsOf(model, id).some((g) => g.id === f.ownerId);

/** What has the feature `f` where a name beside `at` finds it: `at`, or what is around it; `undefined` where none of these has it. */
export const placeOf = (model: Model, at: ElementId | null, f: ElementRecord): ElementId | undefined =>
  at === null || f.ownerId === null ? undefined : [at, ...model.ancestors(at).map((a) => a.id)].find((a) => has(model, a, f));

/**
 * `name`, written in `from`, as it has to be written in `at` to name the same feature: `x` for `Owner::x` where `at`, or what is
 * around it, has what the owner has; as it is; or in full, where it is a feature of a package or comes by an import. `undefined`
 * where none of these names it. A text that speaks of what has it is read of `where`: a feature this has in the place of the one
 * named is the same one.
 */
export function nameIn(model: Model, name: string, from: ElementId | null, at: ElementId | null, where: ElementId | undefined): string | undefined {
  const [head, rest] = headOf(name);
  const meant = resolveFullName(model, head, from);
  if (meant === undefined) return undefined;
  const line = where === undefined ? undefined : new Set([where, ...generalizationsOf(model, where).map((g) => g.id)]);
  const same = (text: string): boolean => {
    if (namesStatementLocal(model, unquoteName(partsOf(text)[0]!)!, at)) return false;
    const read = resolveFullName(model, text, at, { current: true });
    if (read === undefined) return false;
    if (read.id === meant.id) return true;
    return meant.ownerId !== null && read.ownerId !== null && line?.has(meant.ownerId) === true && line.has(read.ownerId) && redefinedClosure(model, read).some((g) => g.id === meant.id);
  };
  const full = [...model.ancestors(meant.id).reverse(), meant];
  const named = full.slice(0, -1).every((e) => /Package$/.test(e.eClass) || e.eClass === 'EnumerationDefinition') && full.every((e) => e.declaredName !== undefined);
  const inFull = named ? [full.map((e) => (/^[A-Za-z_]\w*$/.test(e.declaredName!) ? e.declaredName! : `'${e.declaredName!.replace(/['\\]/g, '\\$&')}'`)).join('::')] : [];
  const parts = partsOf(head);
  const around = isUsage(meant.eClass) && placeOf(model, at, meant) !== undefined;
  const asIs = parts.length > 1 || !isUsage(meant.eClass) || meant.attrs.isLibrary === true;
  const way = [...(around ? [parts.at(-1)!] : []), ...(asIs ? [head] : []), ...inFull, head].find(same);
  return way === undefined ? undefined : way + rest;
}
