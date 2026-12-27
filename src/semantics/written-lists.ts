/**
 * `sum((a, b))` and `(w1, w2)->forAll { in w : Wheel; w.mass <= most }`, read as what they say of each item: `a + b`, and
 * `(w1.mass <= most) and (w2.mass <= most)`.
 *
 * The text is put in for the reading every part of the tool is handed ({@link ./path-values}), as a call's formula is, and only
 * where the model says which items there are:
 *  - a list that is written out, there or as the value of the feature named, and that nothing in the model replaces;
 *  - a feature of a fixed count (`part wheels : Wheel[4]`) that nothing tells apart: each then has the same value, and the sum
 *    is `4 * wheels.mass`. The value has to be stated: four values that nobody states need not be one.
 * Two equal values of a list are both counted. `sum` is the library's; a function of the model with that name is no sum.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isUsage, unquoteName } from '@core/index';
import { namesStatementLocal, resolveFullName } from './bind';
import { FIELDS, LONGEST, noted, withCalls, writtenText, type PutInText } from './calculation-calls';
import { declaredKind, holdsOne, kindOf, NotRead, stepsNamed, typeOf, unfit } from './calculation-kinds';
import { conforms } from './conformance';
import { isBindingEdge } from './connectors';
import type { ExprNode } from './expr';
import { after, argumentsOf, callsSomething, closing, headOf, isSign, namesOf, operand, partsOf, resultText, shown, textOf, tokensOf, Unread, WORDS, type Token } from './expression-tokens';
import { effectiveNameOf, generalizationsOf, ownFeatures, redefinedClosure } from './inheritance';
import { parseRelationBody } from './unit-literals';

/** One item of a list, or `times` of them that nothing tells apart. */
interface Item {
  text: string;
  times: number;
}

/** The features of several values whose values are read as one. */
type Several = Set<ElementId>;

const LISTED = /->\s*forAll\b|\bsum'?\s*\(/;
const SUM = /^(?:Numerical|Real|Rational|Integer)Functions::sum$|^QuantityCalculations::sum$/;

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
        const out = withLists(model, el, text, new Set());
        if (out === text) continue;
        changes.set(el.id, { ...changes.get(el.id), [field]: out });
        put.push({ id: el.id, value: field === 'value', written: writtenText(el, field), formula: writtenText({ attrs: { ...el.attrs, [field]: out } }, field) });
      } catch (e) {
        if (!(e instanceof Unread)) throw e;
        unread.set(el.id, [...(unread.get(el.id) ?? []), e.message]);
      }
    }
  }
  for (const id of unread.keys()) changes.delete(id);
  return changes.size === 0 && unread.size === 0 ? model : noted(model, changes, unread, put.filter((t) => !unread.has(t.id)));
}

/** `text`, written at `at`, with its sums and `forAll`s put in; the features read as one go to `several`. Throws {@link Unread}. */
export function withLists(model: Model, at: ElementRecord, text: string, several: Several): string {
  const tokens = new Lists(model, at, several).putIn(tokensOf(text));
  const out = textOf(tokens);
  // Four values read as one stand for each of them in a sum or a `forAll`, and for none of them beside it.
  for (const t of several.size === 0 ? [] : tokens) {
    const ref = t.is === 'name' && !WORDS.has(t.text) ? refOf(t.text) : undefined;
    if (ref !== undefined && namedBy(model, at, ref)?.some((f) => several.has(f.id)) === true) throw new Unread(t.text, 'it holds more than one value');
  }
  if (out.length > LONGEST) throw new Unread(shown(text), `written out it is longer than ${LONGEST} characters`);
  return out;
}

/** The features `ref` goes through at `at`, where it names some. */
function namedBy(model: Model, at: ElementRecord, ref: Extract<ExprNode, { kind: 'ref' }>): ElementRecord[] | undefined {
  try {
    return stepsNamed(model, at, ref);
  } catch (e) {
    if (e instanceof NotRead) return undefined;
    throw e;
  }
}

/** A clause written in the element `ownerId`, which the model does not hold: with calls, sums and `forAll`s put in, or why one is not read. */
export function clausePutIn(model: Model, ownerId: ElementId, text: string): { formula: string } | { unread: string } {
  const at: ElementRecord = { id: `${ownerId}::clause`, eClass: 'ConstraintUsage', declaredName: undefined, declaredShortName: undefined, ownerId, attrs: { expression: text } };
  try {
    return { formula: withCalls(model, at, LISTED.test(text) ? withLists(model, at, text, new Set()) : text) };
  } catch (e) {
    if (e instanceof Unread) return { unread: e.message };
    throw e;
  }
}

/** The name of what `name`, read at `at`, or `at` itself, needs and no part of the model states; `undefined` where it has a value or is none. */
export function unvalued(model: Model, at: ElementRecord, name: string | undefined): string | undefined {
  const ref = name === undefined ? undefined : refOf(name);
  if (name !== undefined && ref === undefined) return undefined;
  const steps = ref === undefined ? [at] : namedBy(model, at, ref);
  const f = steps?.at(-1);
  if (f === undefined || (f.eClass !== 'AttributeUsage' && f.eClass !== 'ReferenceUsage') || f.attrs.isLibrary === true) return undefined;
  if (isBound(model, f)) return undefined;
  const without = unsettled(model, f);
  if (without?.missing !== true) return undefined;
  return without.name === effectiveNameOf(model, f) ? (name ?? without.name) : without.name;
}

/** Does a binding end at `f` or at what it redefines? It then has a value this tool may read. */
const isBound = (model: Model, f: ElementRecord): boolean => {
  const line = new Set([f.id, ...redefinedClosure(model, f).map((g) => g.id)]);
  return [...model.all()].some((e) => isBindingEdge(e) && e.attrs.isLibrary !== true && [...(e.source ?? []), ...(e.target ?? [])].some((id) => line.has(id)));
};

class Lists {
  constructor(
    private readonly model: Model,
    private readonly at: ElementRecord,
    private readonly several: Several,
  ) {}

  putIn(tokens: readonly Token[]): Token[] {
    let out: Token[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      const open = after(tokens, i);
      if (isSign(t, '->') && unquoteName(tokens[open]?.text ?? '') === 'forAll') {
        const from = startOfList(out);
        const end = blockEnd(tokens, after(tokens, open));
        if (from === undefined || end === undefined) throw new Unread('forAll', 'what it asks of each item is not written as `{ in x : T; … }`');
        this.isLibrarys('forAll', /^ControlFunctions::forAll$/);
        const each = this.each(out.slice(from), tokens.slice(after(tokens, open) + 1, end));
        out = [...out.slice(0, from), { is: 'sign', text: each }];
        i = end;
        continue;
      }
      if (t.is === 'name' && isSign(tokens[open], '(') && !WORDS.has(t.text) && partsOf(t.text).at(-1)!.replace(/'/g, '') === 'sum' && !isSign(before(out), '->') && this.isLibrarys(t.text, SUM)) {
        const close = closing(tokens, open);
        if (close === undefined) throw new Unread('sum', 'its parenthesis does not close');
        out.push({ is: 'sign', text: this.sum(argumentsOf(tokens.slice(open + 1, close))) });
        i = close;
        continue;
      }
      out.push(t);
    }
    // What is the whole text needs no parentheses.
    const alone = out.filter((t) => t.is !== 'space').length === 1;
    return alone ? out : out.map((t) => (t.is === 'sign' && t.text.length > 2 && t.text !== 'and' ? { ...t, text: operand(t.text) } : t));
  }

  /** Is `name` the library's function; a refusal where it names nothing, `false` where the model has one of its own by that name. */
  private isLibrarys(name: string, wanted: RegExp): boolean {
    const hit = resolveFullName(this.model, name, this.model.has(this.at.id) ? this.at.id : this.at.ownerId);
    if (hit !== undefined && hit.attrs.isLibrary !== true) {
      if (hit.eClass === 'CalculationDefinition' || hit.eClass === 'CalculationUsage') return false;
      throw new Unread(name, `\`${this.model.qualifiedName(hit.id)}\` is no function this tool reads`);
    }
    if (hit === undefined || !wanted.test(this.model.qualifiedName(hit.id))) throw new Unread(name, hit === undefined ? 'the name is not imported here' : `\`${this.model.qualifiedName(hit.id)}\` is no function this tool reads`);
    return true;
  }

  private sum(args: readonly Token[][]): string {
    if (args.length !== 1) throw new Unread('sum', 'it adds one list, written `sum((a, b))`');
    const items = this.items('sum', this.putIn(args[0]!));
    if (items.length === 0) throw new Unread('sum', 'its list is empty, which says nothing of a unit');
    const text = items.map(({ text: t, times }) => (times === 1 ? operand(t) : `${times} * ${operand(t)}`)).join(' + ');
    const kind = this.kind('sum', text);
    if (kind.is !== 'number') throw new Unread('sum', 'its items are no numbers');
    return text;
  }

  private kind(callee: string, text: string): NonNullable<ReturnType<typeof kindOf>> {
    const body = parseRelationBody(withCalls(this.model, this.at, text));
    if (body === undefined || (body.hadUnit && !body.resolved) || callsSomething(body.node)) throw new Unread(callee, 'an item is no expression this tool reads');
    try {
      return kindOf(body.node, { model: this.model, at: this.at, literals: body.literals, several: this.several })!;
    } catch (e) {
      if (e instanceof NotRead) throw new Unread(callee, e.message);
      throw e;
    }
  }

  /** `{ in w : Wheel; w.mass <= most }` of each item of a list, between its braces. */
  private each(list: readonly Token[], block: readonly Token[]): string {
    const read = testOf(block);
    if (read === undefined) throw new Unread('forAll', 'what it asks of each item is not written as `{ in x : T; … }`');
    const { name, type, body } = read;
    // An item put into it could name what the inner one declares.
    if (body.some((t) => isSign(t, '{'))) throw new Unread('forAll', 'it asks one `forAll` inside another');
    const items = this.items('forAll', list);
    if (items.length === 0) throw new Unread('forAll', 'its list is empty');
    const asked = items.map(({ text }) => {
      if (type !== undefined) this.ofType(text, name, type);
      const own = tokensOf(text);
      const path = own.length === 1 && own[0]!.is === 'name';
      return textOf(
        this.putIn(
          body.map((t): Token => {
            if (t.is !== 'name') return t;
            const [head, rest] = headOf(t.text);
            const first = partsOf(head);
            if (unquoteName(first[0]!) !== name) return t;
            if (first.length > 1 || (rest !== '' && !path)) throw new Unread('forAll', `\`${t.text}\` is read of an item that is no name`);
            return rest === '' && !path ? { is: 'sign', text: operand(text) } : { is: 'name', text: text + rest };
          }),
        ),
      ).trim();
    });
    if (asked.length === 1) return asked[0]!;
    return asked.map((t) => `(${t})`).join(' and ');
  }

  /** Is the item `text` of the type a `forAll` declares for it? */
  private ofType(text: string, name: string, type: string): void {
    const no = (why: string): Unread => new Unread('forAll', `\`${name}\` is a ${type} and \`${shown(text)}\` ${why}`);
    const want = resolveFullName(this.model, type, this.model.has(this.at.id) ? this.at.id : this.at.ownerId);
    const ref = refOf(text);
    if (want === undefined) throw no('cannot be held to it: the type names nothing here');
    const f = ref === undefined ? undefined : stepsNamed(this.model, this.at, ref).at(-1)!;
    const has = f === undefined ? undefined : typeOf(this.model, f);
    if (has !== undefined && conforms(this.model, has.id, want.id)) return;
    const pseudo: ElementRecord = { id: `${want.id}::item`, eClass: 'AttributeUsage', declaredName: undefined, declaredShortName: undefined, ownerId: this.at.ownerId, attrs: { type } };
    const declared = declaredKind(this.model, pseudo);
    const why = declared == null ? 'need not be one' : unfit(declared, this.kind('forAll', text));
    if (why !== undefined) throw no(why);
  }

  /** The items a collection has, by what the model states. */
  private items(callee: string, tokens: readonly Token[]): Item[] {
    const solid = tokens.filter((t) => t.is !== 'space');
    if (isSign(solid[0], '(') && closing(solid, 0) === solid.length - 1) {
      const inner = argumentsOf(tokens.slice(tokens.indexOf(solid[0]!) + 1, tokens.lastIndexOf(solid.at(-1)!)));
      return inner.flatMap((arg) => this.items(callee, arg));
    }
    if (solid.some((t) => isSign(t, '..'))) throw new Unread(callee, 'it goes over a range of numbers');
    const text = textOf(tokens).trim();
    if (text === '') throw new Unread(callee, 'an item of its list is missing');
    const ref = solid.length === 1 && solid[0]!.is === 'name' ? refOf(text) : undefined;
    if (ref === undefined) return [{ text, times: 1 }];
    let steps: ElementRecord[];
    try {
      steps = stepsNamed(this.model, this.at, ref);
    } catch (e) {
      if (e instanceof NotRead) throw new Unread(callee, e.message);
      throw e;
    }
    const many = steps.filter((f) => !holdsOne(this.model, f));
    if (many.length === 0) return [{ text, times: 1 }];
    if (many.length > 1) throw new Unread(callee, `\`${text}\` goes through more than one feature of several values`);
    const f = many[0]!;
    const name = effectiveNameOf(this.model, f) ?? text;
    const stated = [f, ...redefinedClosure(this.model, f)].find((g) => g.attrs.value !== undefined);
    if (stated !== undefined) return this.written(callee, text, name, f, stated, steps.length);
    const count = countOf(this.model, f);
    if (count === 'optional') throw new Unread(callee, `there may be no \`${name}\``);
    if (count === undefined) throw new Unread(callee, f.eClass === 'AttributeUsage' || f.attrs.direction !== undefined ? `\`${name}\` has no value` : `the model does not say how many \`${name}\` there are: \`${name}\` has no fixed count, such as \`[4]\``);
    if (count === 0) throw new Unread(callee, `there is no \`${name}\``);
    if (f.eClass === 'AttributeUsage') throw new Unread(callee, `\`${name}\` has no value`);
    const apart = tellsApart(this.model, f);
    if (apart !== undefined) throw new Unread(callee, `\`${effectiveNameOf(this.model, apart) ?? 'a part'}\` is one of \`${name}\` and says something of its own, so they need not be alike`);
    if (callee === 'sum') {
      const without = unsettled(this.model, steps.at(-1)!);
      const said = without?.name === effectiveNameOf(this.model, steps.at(-1)!) ? text : without?.name;
      if (without !== undefined) throw new Unread(callee, without.missing ? `\`${said}\` has no value` : `\`${said}\` is given a value this tool does not read, so the values need not be alike`);
    }
    this.several.add(f.id);
    return [{ text, times: count }];
  }

  /** The items of the list the model writes as the value of `f`, in the names of where it is read. */
  private written(callee: string, text: string, name: string, f: ElementRecord, stated: ElementRecord, steps: number): Item[] {
    const { value } = stated.attrs;
    const written = tokensOf(resultText(stated).trim());
    const isList = isSign(written[0], '(') && closing(written, 0) === written.length - 1;
    if (typeof value !== 'string' || (!isList && !(written.length === 1 && written[0]!.is === 'name'))) throw new Unread(callee, `\`${name}\` holds several values and is given \`${shown(resultText(stated))}\``);
    if (steps > 1) throw new Unread(callee, `\`${text}\` is a list written in another place`);
    if (stated.attrs.initialValue === true) throw new Unread(callee, `\`${name}\` can be given another value while it runs`);
    const other = givenOtherwise(this.model, stated, this.at.ownerId, new Set([f.id, ...redefinedClosure(this.model, f).map((g) => g.id)]));
    if (other !== undefined) throw new Unread(callee, `\`${name}\` is given another value in \`${other}\``);
    const names = written.map((t): Token => {
      if (t.is !== 'name' || WORDS.has(t.text)) return t;
      const here = nameIn(this.model, t.text, stated.ownerId, this.at.ownerId, true);
      if (here === undefined) throw new Unread(callee, `\`${name}\` holds \`${t.text}\`, which means something else here`);
      return { is: 'name', text: here };
    });
    return this.items(callee, names);
  }
}

const before = (tokens: readonly Token[]): Token | undefined => tokens.filter((t) => t.is !== 'space').at(-1);

/** Where the list before an arrow starts in `tokens`: at a name, or at the parenthesis that opens it. */
function startOfList(tokens: readonly Token[]): number | undefined {
  let i = tokens.length - 1;
  while (tokens[i]?.is === 'space') i--;
  if (tokens[i]?.is === 'name') return i;
  if (!isSign(tokens[i], ')')) return undefined;
  let depth = 0;
  for (; i >= 0; i--) {
    if (isSign(tokens[i], ')')) depth++;
    if (isSign(tokens[i], '(') && --depth === 0) break;
  }
  const called = before(tokens.slice(0, Math.max(i, 0)));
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
  const body = block.slice(at[i]! + 1);
  while (body.at(-1)?.is === 'space') body.pop();
  if (body.length === 0 || body.some((t, j) => isSign(t, ';') && !inBlock(body, j))) return undefined;
  return { name, type, body, typeAt };
}

/** Is the token at `i` inside braces of its own? */
const inBlock = (tokens: readonly Token[], i: number): boolean => tokens.slice(0, i).reduce((n, t) => n + (isSign(t, '{') ? 1 : isSign(t, '}') ? -1 : 0), 0) > 0;

/** `text` as the one name or path it is. */
export function refOf(text: string): Extract<ExprNode, { kind: 'ref' }> | undefined {
  const node = parseRelationBody(text)?.node;
  return node?.kind === 'ref' ? node : undefined;
}

/** How many values `f` holds by what it and the features it redefines state: a number, `optional` for `[0..1]`, `undefined` where no one number is stated. */
export function countOf(model: Model, f: ElementRecord): number | 'optional' | undefined {
  const stated = [f, ...redefinedClosure(model, f)].flatMap((g) => (g.attrs.multiplicity === undefined ? [] : [String(g.attrs.multiplicity)]));
  const counts = stated.map((m) => {
    const [, lower, upper] = /^\s*\[?\s*(\d+)\s*(?:\.\.\s*(\d+)\s*)?\]?\s*$/.exec(m) ?? [];
    if (lower === undefined) return undefined;
    return upper === undefined || upper === lower ? Number(lower) : lower === '0' && upper === '1' ? ('optional' as const) : undefined;
  });
  const fixed = counts.filter((c) => typeof c === 'number');
  return counts[0] !== undefined && fixed.every((c) => c === fixed[0]) ? counts[0] : undefined;
}

/** The features that redefine one of `line`, in every special of the owner. */
const redefiners = (model: Model, line: ReadonlySet<ElementId>): ElementRecord[] => model.ofKind('Redefinition').flatMap((r) => (r.attrs.isLibrary === true ? [] : [model.get(r.source?.[0] ?? '')])).filter((g): g is ElementRecord => g !== undefined && !line.has(g.id) && redefinedClosure(model, g).some((x) => line.has(x.id)));

/** A feature that is some of the values of `f` and says something `f` does not: the values of `f` are then not alike. */
function tellsApart(model: Model, f: ElementRecord): ElementRecord | undefined {
  const line = new Set([f.id, ...redefinedClosure(model, f).map((g) => g.id)]);
  const count = countOf(model, f);
  for (const g of redefiners(model, line)) {
    // The reading writes the count down, and a special may have another.
    if (countOf(model, g) !== count) return g;
    line.add(g.id);
  }
  const types = new Set(generalizationsOf(model, f.id).map((g) => g.id));
  for (const id of line) {
    for (const r of model.relationshipsTo(id)) {
      if (r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
      const s = model.get(r.source?.[0] ?? '');
      if (s === undefined || s.attrs.isLibrary === true || !isUsage(s.eClass)) continue;
      if (s.attrs.value !== undefined || ownFeatures(model, s.id).length > 0 || generalizationsOf(model, s.id).some((g) => g.id !== f.id && !types.has(g.id) && !line.has(g.id))) return s;
    }
  }
  return undefined;
}

/** Why the value of a feature is not one the model states: what has none, or what is given one this tool does not read. */
interface Unsettled {
  name: string;
  missing: boolean;
}

/** The features {@link unsettled} is at: the value of one may be a sum over itself. */
const asking = new Set<ElementId>();

/** What the value of `f` needs and the model does not state; `undefined` where all of it is stated, in every special of it as well. */
function unsettled(model: Model, f: ElementRecord, nested = false): Unsettled | undefined {
  const name = effectiveNameOf(model, f) ?? '?';
  if (asking.has(f.id)) return { name, missing: false };
  asking.add(f.id);
  try {
    return needsOf(model, f, name, nested);
  } finally {
    asking.delete(f.id);
  }
}

function needsOf(model: Model, f: ElementRecord, name: string, nested: boolean): Unsettled | undefined {
  const needs = (g: ElementRecord): Unsettled | undefined => {
    if (typeof g.attrs.value !== 'string') return undefined;
    try {
      const several: Several = new Set();
      const value = withCalls(model, g, LISTED.test(g.attrs.value) ? withLists(model, g, g.attrs.value, several) : g.attrs.value);
      for (const ref of namesOf(value)) {
        if (WORDS.has(ref)) continue;
        const node = refOf(ref);
        const to = node === undefined ? undefined : stepsNamed(model, g, node);
        if (to === undefined || !to.every((x) => several.has(x.id) || holdsOne(model, x))) return { name, missing: false };
        const without = unsettled(model, to.at(-1)!, true);
        if (without !== undefined) return without;
      }
      return undefined;
    } catch (e) {
      if (e instanceof NotRead || e instanceof Unread) return { name, missing: false };
      throw e;
    }
  };
  const stated = [f, ...redefinedClosure(model, f)].find((g) => g.attrs.value !== undefined);
  if (stated === undefined) return { name, missing: true };
  const own = needs(stated);
  if (own !== undefined) return own;
  for (const g of nested ? [] : model.ofKind('AttributeUsage', 'ReferenceUsage')) {
    if (g.attrs.value === undefined || !redefinedClosure(model, g).some((x) => x.id === f.id)) continue;
    const without = needs(g);
    if (without !== undefined) return without;
  }
  return undefined;
}

/**
 * Where the model gives the feature `f` another value than the one written at it: in a special of what `scope` is, by a
 * redefinition or under its name, or by a binding. `line` is what the value was read through.
 */
export function givenOtherwise(model: Model, f: ElementRecord, scope: ElementId | null, line: ReadonlySet<ElementId>): string | undefined {
  const name = effectiveNameOf(model, f);
  const place = (g: ElementRecord): string => model.qualifiedName(g.ownerId ?? g.id);
  const same = new Set<ElementId>([f.id, ...line]);
  for (const g of model.all()) {
    if (g.id === f.id || g.attrs.isLibrary === true || !isUsage(g.eClass) || g.ownerId === null || line.has(g.id)) continue;
    const special = scope !== null && generalizationsOf(model, g.ownerId).some((x) => x.id === scope);
    if (!special || !(redefinedClosure(model, g).some((x) => x.id === f.id) || (name !== undefined && effectiveNameOf(model, g) === name))) continue;
    if (g.attrs.value !== undefined) return place(g);
    same.add(g.id);
  }
  const bound = [...model.all()].find((e) => isBindingEdge(e) && e.attrs.isLibrary !== true && [...(e.source ?? []), ...(e.target ?? [])].some((id) => same.has(id)));
  return bound === undefined ? undefined : place(bound);
}

/**
 * `name`, written in `from`, as it has to be written in `at` to name the same feature: as it is; `x` for `Owner::x` where `at` is
 * the owner or a special of it; or in full. `undefined` where none of these names it. Where `inPlace`, the feature `at` has in
 * the place of the one named is the same one, as a body that is inherited reads it.
 */
export function nameIn(model: Model, name: string, from: ElementId | null, at: ElementId | null, inPlace: boolean): string | undefined {
  const [head, rest] = headOf(name);
  const meant = resolveFullName(model, head, from);
  if (meant === undefined) return undefined;
  const has = at === null ? undefined : [at, ...generalizationsOf(model, at).map((g) => g.id)];
  const same = (text: string): boolean => {
    if (namesStatementLocal(model, unquoteName(partsOf(text)[0]!)!, at)) return false;
    const read = resolveFullName(model, text, at, { current: true });
    if (read === undefined) return false;
    if (read.id === meant.id) return true;
    return inPlace && meant.ownerId !== null && has?.includes(meant.ownerId) === true && redefinedClosure(model, read).some((g) => g.id === meant.id);
  };
  const parts = partsOf(head);
  for (const text of [parts.at(-1)!, head]) if (same(text) && (parts.length === 1 || text === head || (meant.ownerId !== null && isUsage(meant.eClass)))) return text + rest;
  const full = [...model.ancestors(meant.id).reverse(), meant];
  if (!full.slice(0, -1).every((e) => /Package$/.test(e.eClass) || e.eClass === 'EnumerationDefinition') || full.some((e) => e.declaredName === undefined)) return undefined;
  const text = full.map((e) => (/^[A-Za-z_]\w*$/.test(e.declaredName!) ? e.declaredName! : `'${e.declaredName!.replace(/['\\]/g, '\\$&')}'`)).join('::');
  return same(text) ? text + rest : undefined;
}
