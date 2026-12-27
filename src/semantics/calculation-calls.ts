/**
 * A call of a calculation of the model, read as the calculation's result with the arguments in it.
 *
 * `calc def Area { in w : LengthValue; in h : LengthValue; return a = w * h; }` makes `Area(2 [m], 3 [m]) > 5 [m**2]` say what
 * `((2 [m]) * (3 [m])) > 5 [m**2]` says. The text is put in here, once, for the reading of the model every part of the tool is
 * handed ({@link ./path-values}): no reader knows of calls, so no two can read one differently. The model keeps its text.
 *
 * A call is put in only where the formula means at the call what it means in the calculation:
 *  - the result is one expression over the `in` parameters, and every parameter is in it;
 *  - each argument, and the result, is of the type declared for it, by what the model declares ({@link ./calculation-kinds});
 *  - no plain number stands beside a quantity: it would be read in the unit of whichever feature came to stand there.
 * A text with a call that is not put in stays as written, whole, and no part of the tool decides it. {@link unreadCalls} says why.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, isUsage, unquoteName } from '@core/index';
import { namesStatementLocal, resolveFullName } from './bind';
import { declaredKind, featureNamed, holdsOne, isQuantity, kindOf, NotRead, PLAIN, unfit, withArticle, type KindScope, type ValueKind } from './calculation-kinds';
import { exprRef, refText, type ExprNode } from './expr';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { parseRelationBody } from './unit-literals';

/** Where an element holds an expression. */
const FIELDS = ['value', 'expression', 'guard', 'condition', 'until', 'collection', 'from', 'to', 'effect', 'trigger'] as const;
/** The longest text a call may become: calculations that each call the next twice double it at every step. */
const LONGEST = 10_000;

/** The sentences on the calls of a reading that are not read, by the element that writes them. */
const UNREAD = new WeakMap<Model, { rev: number; of: ReadonlyMap<ElementId, readonly string[]> }>();

/** Why the calls the element `id` writes are not read in the reading `model`: a sentence for each of its texts, or none. */
export function unreadCalls(model: Model, id: ElementId): readonly string[] {
  const known = UNREAD.get(model);
  // Where no call is read the reading is the model itself, which an edit changes.
  return known?.rev === model.rev ? (known.of.get(id) ?? []) : [];
}

/** The same as one sentence, for a row that says why it is undecided; `undefined` where every call is read. */
export function unreadCall(model: Model, id: ElementId): string | undefined {
  const all = unreadCalls(model, id);
  return all.length === 0 ? undefined : all.join('; ');
}

/** A text of the model and what it is read as. */
export interface PutInText {
  id: ElementId;
  /** Whether it is the value of a feature, which a report writes as `x == …`. */
  value: boolean;
  written: string;
  formula: string;
}

/** The texts of a reading that calls were put into. */
const PUT_IN = new WeakMap<Model, readonly PutInText[]>();

/** The texts of the reading `model` that calls were put into, with what the author wrote. */
export function putInTexts(model: Model): readonly PutInText[] {
  return PUT_IN.get(model) ?? [];
}

/** The texts of the reading `model` that no call was put into: a formula among them is written by hand. */
export function formulasByHand(model: Model): ReadonlySet<string> {
  const put = new Set(putInTexts(model).map((t) => t.id));
  const out = new Set<string>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || put.has(el.id)) continue;
    for (const field of FIELDS) if (typeof el.attrs[field] === 'string') out.add(writtenText(el, field));
  }
  return out;
}

/** `model` with the calls of its calculations put in, or `model` itself where there is none to put in. */
export function callsPutIn(model: Model): Model {
  const texts: { el: ElementRecord; field: (typeof FIELDS)[number]; text: string }[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    for (const field of FIELDS) {
      const text = el.attrs[field];
      if (typeof text === 'string' && CALL.test(text)) texts.push({ el, field, text });
    }
  }
  if (texts.length === 0) return model;
  const calls = new Calls(model);
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  const unread = new Map<ElementId, string[]>();
  for (const { el, field, text } of texts) {
    try {
      const read = calls.read(el, field, text);
      if (read === undefined) continue;
      changes.set(el.id, { ...changes.get(el.id), ...read });
      const written = writtenText(el, field);
      put.push({ id: el.id, value: field === 'value', written, formula: writtenText({ attrs: { ...el.attrs, ...read } }, field) });
    } catch (e) {
      if (!(e instanceof Unread)) throw e;
      unread.set(el.id, [...(unread.get(el.id) ?? []), e.message]);
    }
  }
  // An element read in part would be decided by the part: none of its texts is put in.
  for (const id of unread.keys()) changes.delete(id);
  const reading = changes.size === 0 ? model : model.readingWith(changes);
  UNREAD.set(reading, { rev: reading.rev, of: unread });
  if (reading !== model) PUT_IN.set(reading, put.filter((t) => !unread.has(t.id)));
  return reading;
}

/** What is known of the calls of the reading `from`, for `to`, a reading made of it. */
export function callsNotedAs(from: Model, to: Model): void {
  const unread = UNREAD.get(from);
  if (unread?.rev === from.rev) UNREAD.set(to, { rev: to.rev, of: unread.of });
  const put = PUT_IN.get(from);
  if (put !== undefined) PUT_IN.set(to, put);
}

/** A clause written in the element `ownerId`, which the model does not hold: with the calls put in, or why one is not read. */
export function clausePutIn(model: Model, ownerId: ElementId, text: string): { formula: string } | { unread: string } {
  if (!CALL.test(text)) return { formula: text };
  const at: ElementRecord = { id: `${ownerId}::clause`, eClass: 'ConstraintUsage', declaredName: undefined, declaredShortName: undefined, ownerId, attrs: { expression: text } };
  try {
    return { formula: String(new Calls(model).read(at, 'expression', text)?.expression ?? text) };
  } catch (e) {
    if (e instanceof Unread) return { unread: e.message };
    throw e;
  }
}

/** A call that is not read, with the whole sentence. */
class Unread extends Error {
  constructor(
    readonly callee: string,
    why: string,
  ) {
    super(`\`${callee}\` is not read: ${why}`);
  }
}

const NAME = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
const CALL = new RegExp(String.raw`${NAME}\s*\(`);
const TOKEN = new RegExp(
  String.raw`(?<string>"(?:\\.|[^"\\])*")|(?<unit>\[[^\]]*\])|(?<name>\$?${NAME}(?:\s*(?:::|\.)\s*\$?${NAME})*)|(?<number>(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|(?<space>\s+)|(?<sign>==|!=|<=|>=|\*\*|->|::|\.\.|[^])`,
  'g',
);
/** Is `text` a number, with or without a sign and a unit, a Boolean or a string: a value whatever the model says? */
const isLiteral = (text: string): boolean => /^(?:[-+]?\s*(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?(?:\s*\[[^\]]*\])?|true|false|"(?:\\.|[^"\\])*")$/.test(text.trim());

/** Words of the notation that a parenthesis may follow. */
const WORDS = new Set(['if', 'then', 'else', 'and', 'or', 'xor', 'implies', 'not', 'true', 'false', 'null', 'new', 'when', 'as', 'istype', 'hastype', 'meta', 'all']);

interface Token {
  is: 'string' | 'unit' | 'name' | 'number' | 'space' | 'sign';
  text: string;
}

function tokensOf(text: string): Token[] {
  return [...text.matchAll(TOKEN)].map((m) => {
    const [is, held] = Object.entries(m.groups!).find(([, v]) => v !== undefined) as [Token['is'], string];
    return { is, text: held };
  });
}

const textOf = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join('');
const isSign = (t: Token | undefined, sign: string): boolean => t?.is === 'sign' && t.text === sign;
/** The next token after `i` that is no space. */
function after(tokens: readonly Token[], i: number): number {
  let j = i + 1;
  while (tokens[j]?.is === 'space') j++;
  return j;
}

/** `text` as an operand: in parentheses, but for a name, a string or a number with no sign and no unit. */
const operand = (text: string): string => {
  const tokens = tokensOf(text.trim());
  return tokens.length === 1 && tokens[0]!.is !== 'sign' ? text.trim() : `(${text.trim()})`;
};

/** The text of a field as the reports print it. */
function writtenText(el: { attrs: Record<string, unknown> }, field: string): string {
  const text = field === 'value' && typeof el.attrs.valueText === 'string' ? el.attrs.valueText : String(el.attrs[field]);
  return field === 'value' && typeof el.attrs.unit === 'string' ? `${text} [${el.attrs.unit}]` : text;
}

/** A value or a result as an expression: `(e) [kg]` is e times one kilogram. */
function resultText(el: ElementRecord): string {
  const { value, valueText, unit } = el.attrs;
  const text = typeof valueText === 'string' && Number(valueText) === value ? valueText : String(value);
  if (typeof unit !== 'string' || unit === '') return text;
  return typeof value === 'number' ? `${text} [${unit}]` : `(${text}) * 1.0 [${unit}]`;
}

/** An expression that must be of a declared type where the call stands: an argument, or a result. */
interface Claim {
  text: string;
  /** The expression as its own place writes it. */
  written: string;
  declared: { type: string; kind: ValueKind } | undefined;
  /** The call inside the calculation it is about, as the start of its sentence; empty for the call itself. */
  where: string;
  /** The claim's sentence, given why it does not hold. */
  say: (why: string) => string;
}

/** A formula put in the place of a call, with what has to hold of it there. */
interface PutIn {
  callee: string;
  text: string;
  claims: Claim[];
}

interface Parameter {
  name: string;
  el: ElementRecord;
  declared: { type: string; kind: ValueKind } | undefined;
  /** The value the calculation gives it, a default or, where `fixed`, the only one. */
  value: string | undefined;
  fixed: boolean;
}

interface Calculation {
  el: ElementRecord;
  parameters: Parameter[];
  result: string;
  declared: { type: string; kind: ValueKind } | undefined;
  /** What has to hold of the calls that were put into its result and its values, in its own names. */
  claims: Claim[];
}

class Calls {
  private readonly known = new Map<ElementId, Calculation>();
  /** The calculations whose results are being read, each called by the one before it. */
  private readonly reading = new Set<ElementId>();

  constructor(private readonly model: Model) {}

  /** The attributes that hold the text of `field` with its calls put in; `undefined` where it has no call of a calculation. */
  read(el: ElementRecord, field: (typeof FIELDS)[number], text: string): Record<string, AttrValue | undefined> | undefined {
    const put: PutIn[] = [];
    const tokens = this.putIn(tokensOf(text), el, put);
    if (put.length === 0) return undefined;
    const callee = put[0]!.callee;
    const out = textOf(tokens.map((t) => (typeof t === 'string' ? { is: 'sign', text: t } : t)));
    if (out.length > LONGEST) throw new Unread(callee, `written out it is longer than ${LONGEST} characters`);
    const kinds = new Map<string, ValueKind>();
    for (const [i, p] of put.entries()) kinds.set(resultName(text, i), this.checked(el, p));
    this.around(el, field, text, tokens, put, kinds);
    if (field !== 'value') return { [field]: out };
    const united = typeof el.attrs.unit === 'string';
    // A result that is a literal is what the feature states, as if it were written there.
    const literal = /^\s*(-?\s*(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*(?:\[([^\]]*)\])?\s*$/.exec(out);
    if (literal !== null) return literalAttrs(literal[1]!.replace(/\s/g, ''), literal[2]?.trim());
    return out.trim() === 'true' || out.trim() === 'false' ? { value: out.trim() === 'true' } : { value: united ? operand(out) : out };
  }

  /** `tokens` with each call replaced by a text, which goes to `put` as well. */
  private putIn(tokens: readonly Token[], at: ElementRecord, put: PutIn[], inner: Claim[] = []): (Token | string)[] {
    const out: (Token | string)[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      const open = after(tokens, i);
      const called = t.is === 'name' && isSign(tokens[open], '(') && !WORDS.has(t.text) ? this.calleeOf(t.text, at) : undefined;
      if (called === undefined || this.follows(tokens, i, '->')) {
        out.push(t);
        continue;
      }
      const close = closing(tokens, open);
      if (close === undefined) throw new Unread(t.text, 'its parenthesis does not close');
      const next = tokens[after(tokens, close)];
      if (isSign(next, '.') || isSign(next, '->') || isSign(next, '#') || isSign(next, '::')) throw new Unread(t.text, 'a feature of its result is asked for');
      if (next?.is === 'unit') throw new Unread(t.text, 'a unit is put on its result');
      // Calls in the arguments first: what they become is written here, as the rest of the argument is.
      const args = argumentsOf(tokens.slice(open + 1, close)).map((arg) => {
        const start = nameOfArgument(arg)?.end ?? 0;
        return [...arg.slice(0, start), ...this.withCallsIn(arg.slice(start), at, inner)];
      });
      const p = this.formula(t.text, called, args, at);
      put.push({ ...p, claims: [...inner.splice(0), ...p.claims] });
      out.push(p.text);
      i = close;
    }
    // A call that is the whole text needs no parentheses.
    const alone = out.filter((t) => typeof t === 'string' || t.is !== 'space').length === 1;
    return alone ? out : out.map((t) => (typeof t === 'string' ? operand(t) : t));
  }

  /** `tokens` with its calls put in, as tokens of the same place; what has to hold of each goes to `claims`. */
  private withCallsIn(tokens: readonly Token[], at: ElementRecord, claims: Claim[]): Token[] {
    const put: PutIn[] = [];
    const out = this.putIn(tokens, at, put, claims);
    for (const p of put) claims.push(...p.claims.map((c) => (c.where === '' ? { ...c, where: `in its call of \`${p.callee}\`, ` } : c)));
    return out.flatMap((t) => (typeof t === 'string' ? tokensOf(t) : [t]));
  }

  private follows(tokens: readonly Token[], i: number, sign: string): boolean {
    let j = i - 1;
    while (tokens[j]?.is === 'space') j--;
    return isSign(tokens[j], sign);
  }

  /** The calculation of the model `name` names at `at`; `undefined` for anything else, the library's own among it. */
  private calleeOf(name: string, at: ElementRecord): ElementRecord | undefined {
    const ends = [this.model.has(at.id) ? at.id : at.ownerId, at.ownerId].map((s) => resolveFullName(this.model, name, s));
    const hit = ends.find((e) => e !== undefined && isCalculation(e));
    if (hit === undefined || hit.attrs.isLibrary === true) return undefined;
    if (name.replace(/'(?:\\.|[^'\\])*'/g, '').includes('.')) throw new Unread(name, 'it is called through a part');
    if (ends.every((e) => e !== undefined) && ends[0]!.id !== ends[1]!.id) throw new Unread(name, 'its name names two things here');
    return hit;
  }

  /** The formula of a call, in the names of where the call stands. */
  private formula(callee: string, el: ElementRecord, args: readonly Token[][], at: ElementRecord): PutIn {
    const calc = this.calculation(callee, el);
    const { parameters } = calc;
    const given = this.given(callee, calc, args);
    // The value of each parameter in the names of the call, made when the result or another value first reads it.
    const values = new Map<string, string>();
    const open = new Set<string>();
    const valueOf = (p: Parameter): string => {
      const hit = values.get(p.name);
      if (hit !== undefined) return hit;
      if (open.has(p.name)) throw new Unread(callee, `\`${p.name}\` is given by itself`);
      open.add(p.name);
      const text = given.get(p.name) ?? (p.value === undefined ? undefined : putInto(p.value));
      if (text === undefined) throw new Unread(callee, `\`${p.name}\` has no value`);
      this.expression(callee, text, given.has(p.name) ? 'an argument is no expression this tool reads' : `the value of \`${p.name}\` is no expression this tool reads`);
      values.set(p.name, text);
      return text;
    };
    const putInto = (written: string): string => {
      const tokens = tokensOf(written);
      const text = textOf(
        tokens.map((t, i): Token => {
          if (t.is !== 'name' || WORDS.has(t.text)) return t;
          if (isSign(tokens[after(tokens, i)], '(')) throw new Unread(callee, `it calls \`${t.text}\`, which this tool does not read`);
          const p = parameters.find((x) => x.name === unquoteName(t.text));
          return p === undefined ? { is: 'name', text: this.nameAt(callee, t.text, calc, at) } : { is: 'sign', text: operand(valueOf(p)) };
        }),
      );
      if (text.length > LONGEST) throw new Unread(callee, `written out it is longer than ${LONGEST} characters`);
      return text;
    };
    const text = putInto(calc.result);
    // One that only a default reads which the call replaces is an argument all the same, and has to be a value. The formula does not
    // show it, so nothing would say that `1.0 / z` is none: only a literal is known to be one.
    for (const p of parameters) if (given.has(p.name) && isLiteral(given.get(p.name)!) && parameters.some((q) => given.has(q.name) && q.value !== undefined && namesOf(q.value).has(p.name))) valueOf(p);
    for (const p of parameters) if (!values.has(p.name)) throw new Unread(callee, given.has(p.name) || p.value !== undefined ? `its body does not read \`${p.name}\`` : `\`${p.name}\` has no value`);
    this.expression(callee, text, 'its result is no expression this tool reads');
    const claims = parameters.map((p): Claim => {
      const { declared } = p;
      return { text: values.get(p.name)!, written: given.get(p.name) ?? p.value!, declared, where: '', say: (why) => (declared === undefined ? why : `\`${p.name}\` is ${withArticle(declared.type)} and ${why}`) };
    });
    // What has to hold of the calls in the calculation has to hold of them here, with these arguments.
    claims.unshift(...calc.claims.map((c) => ({ ...c, text: putInto(c.text) })));
    claims.push({ text, written: calc.result, declared: calc.declared, where: '', say: (why) => (calc.declared === undefined ? why : `its result is ${withArticle(calc.declared.type)} and ${why}`) });
    return { callee, text, claims };
  }

  /** The argument each parameter is given, by its place or by its name. */
  private given(callee: string, { parameters }: Calculation, args: readonly Token[][]): Map<string, string> {
    const out = new Map<string, string>();
    const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
    if (args.length > parameters.length) throw new Unread(callee, `it has ${count(parameters.length, 'parameter')} and is given ${count(args.length, 'argument')}`);
    const named = args.map(nameOfArgument);
    if (named.some((n) => n !== undefined) && named.some((n) => n === undefined)) throw new Unread(callee, 'some of its arguments are given by name and some by place');
    for (const [i, arg] of args.entries()) {
      const name = named[i];
      const p = name === undefined ? parameters[i]! : parameters.find((x) => x.name === name.name);
      if (p === undefined) throw new Unread(callee, `it has no parameter \`${name!.name}\``);
      if (out.has(p.name)) throw new Unread(callee, `\`${p.name}\` is given twice`);
      if (p.fixed) throw new Unread(callee, `\`${p.name}\` is given, and the calculation holds it to \`${p.value}\``);
      out.set(p.name, textOf(arg.slice(name?.end ?? 0)).trim());
    }
    return out;
  }

  /**
   * `name` of a calculation, as the call has to write it to mean the same: as it is where it does, and in full where it is a
   * feature of a package or a literal of an enumeration. A feature of a definition is another one in each instance, and its full
   * name reads the definition's own, so such a name has to mean the same as it is.
   */
  private nameAt(callee: string, name: string, calc: Calculation, at: ElementRecord): string {
    const { model } = this;
    const [head, rest] = headOf(name);
    const meant = resolveFullName(model, head, calc.el.id);
    if (meant === undefined) throw new Unread(callee, `its body reads \`${name}\`, which names nothing`);
    if (meant.ownerId === calc.el.id) throw new Unread(callee, `its body reads \`${name}\`, ${calc.parameters.some((p) => p.el.id === meant.id) ? 'something of a parameter' : 'its own result'}`);
    const here = model.has(at.id) ? at.id : at.ownerId;
    const same = (text: string): boolean => [here, at.ownerId].every((s) => [false, true].every((current) => resolveFullName(model, text, s, { current })?.id === meant.id) && !namesStatementLocal(model, unquoteName(partsOf(text)[0]!)!, s));
    if (same(head) || this.hasInPlace(calc.el, meant, head, at)) return name;
    const around = model.ancestors(meant.id);
    const enumerated = around[0]?.eClass === 'EnumerationDefinition';
    if ((enumerated ? around.slice(1) : around).every((e) => e.eClass === 'Package' || e.eClass === 'LibraryPackage')) {
      const full = [...around.reverse(), meant].map((e) => e.declaredName ?? e.declaredShortName);
      const text = full.every((n) => n !== undefined) ? full.map((n) => exprRef(n!.replace(/\./g, '\u0000')).replace(/\u0000/g, '.')).join('::') : '';
      if (text !== '' && same(text)) return text + rest;
    }
    throw new Unread(callee, `its body reads \`${name}\`, which means something else where it is called`);
  }

  /**
   * A calculation usage is a feature: a part that inherits it reads, for a feature beside it, the one the part has in its place.
   * Is that what `name` names at `at`? Both have to be had by the nearest thing around the call that has the calculation.
   */
  private hasInPlace(calc: ElementRecord, meant: ElementRecord, name: string, at: ElementRecord): boolean {
    const { model } = this;
    if (calc.eClass !== 'CalculationUsage' || calc.ownerId === null || meant.ownerId !== calc.ownerId || name.includes('::')) return false;
    const holder = [...(model.has(at.id) ? [at] : [model.require(at.ownerId!)]), ...model.ancestors(model.has(at.id) ? at.id : at.ownerId!)].find((e) => generalizationsOf(model, e.id).some((g) => g.id === calc.ownerId));
    if (holder === undefined) return false;
    const read = [model.has(at.id) ? at.id : at.ownerId, at.ownerId].map((s) => resolveFullName(model, name, s, { current: true }));
    const f = read[0];
    if (f === undefined || read[1]?.id !== f.id || namesStatementLocal(model, unquoteName(name)!, at.ownerId)) return false;
    const had = f.ownerId === holder.id || generalizationsOf(model, holder.id).some((g) => g.id === f.ownerId);
    return had && effectiveNameOf(model, f) === unquoteName(name) && redefinedClosure(model, f).some((g) => g.id === meant.id);
  }

  /** What `el` says it calculates. */
  private calculation(callee: string, el: ElementRecord): Calculation {
    const hit = this.known.get(el.id);
    if (hit !== undefined) return hit;
    const no = (why: string): Unread => new Unread(callee, why);
    const generals = generalizationsOf(this.model, el.id).filter((g) => g.attrs.isLibrary !== true);
    const members = this.model.children(el.id).filter((c) => !isRelationship(c.eClass) && !/^(?:Documentation|Comment|TextualRepresentation|MetadataUsage)$/.test(c.eClass));
    const other = this.replaced(el);
    if (other !== undefined) throw no(`\`${this.model.qualifiedName(other.ownerId!)}\` has another calculation in its place`);
    // `calc c : Area;` says nothing of its own: it calculates what Area does.
    if (el.eClass === 'CalculationUsage' && generals.length === 1 && generals[0]!.eClass === 'CalculationDefinition' && members.length === 0 && el.attrs.expression === undefined && holdsOne(this.model, el)) return this.calculation(callee, generals[0]!);
    if (el.eClass === 'CalculationUsage' && generals.length === 1 && el.attrs.expression === undefined && holdsOne(this.model, el)) {
      const bound = this.bound(callee, el, generals[0]!, members);
      if (bound !== undefined) return bound;
    }
    if (generals.length > 0) throw no('it specialises another calculation');
    const isResult = (c: ElementRecord): boolean => c.attrs.featureRole === 'return' || c.attrs.isResult === true;
    const parameters: Parameter[] = [];
    for (const c of members.filter((m) => !isResult(m))) {
      if (c.attrs.direction === undefined || !isUsage(c.eClass)) throw no('it has steps of its own');
      if (c.attrs.direction !== 'in') throw no(`\`${c.declaredName ?? '?'}\` is not an \`in\` parameter`);
      if (c.declaredName === undefined) throw no('it has a parameter with no name');
      if (!holdsOne(this.model, c)) throw no(`\`${c.declaredName}\` holds more than one value`);
      if (c.attrs.initialValue === true) throw no(`\`${c.declaredName}\` can be given another value while it runs`);
      const value = c.attrs.value === undefined ? undefined : resultText(c);
      parameters.push({ name: c.declaredName, el: c, declared: this.declared(callee, c, c.declaredName), value, fixed: value !== undefined && c.attrs.defaultValue !== true });
    }
    const results = members.filter(isResult);
    const body = typeof el.attrs.expression === 'string' && el.attrs.expression.trim() !== '' ? el.attrs.expression : undefined;
    const stated = results.filter((r) => r.attrs.value !== undefined);
    if (results.length > 1 || (body !== undefined && stated.length > 0)) throw no('it states two results');
    if (stated.some((r) => r.attrs.defaultValue === true || r.attrs.initialValue === true)) throw no('its result can be given another value');
    if (results.some((r) => !holdsOne(this.model, r))) throw no('its result holds more than one value');
    const result = stated[0] === undefined ? body : resultText(stated[0]);
    if (result === undefined) throw no('it states no result');
    // The calls in it are put in in its own names, once: a call of it takes the result with the rest.
    if (this.reading.has(el.id)) throw no('it calls itself');
    this.reading.add(el.id);
    const claims: Claim[] = [];
    const read = (text: string): string => {
      try {
        const out = textOf(this.withCallsIn(tokensOf(text), el, claims));
        if (out.length + claims.reduce((n, c) => n + c.text.length, 0) > LONGEST) throw no(`written out it is longer than ${LONGEST} characters`);
        return out;
      } catch (e) {
        throw e instanceof Unread && e.callee !== callee ? no(`it calls ${e.message.replace(/^(`.*?`) is not read/, '$1, which is not read')}`) : e;
      }
    };
    for (const f of [stated[0], ...parameters.map((p) => p.el)]) if (f !== undefined) this.unitOnValue(f, claims);
    const declared = results[0] === undefined ? undefined : this.declared(callee, results[0], undefined);
    let calc: Calculation;
    try {
      calc = { el, parameters: parameters.map((p) => ({ ...p, value: p.value === undefined ? undefined : read(p.value) })), result: read(result), declared, claims };
    } finally {
      this.reading.delete(el.id);
    }
    this.known.set(el.id, calc);
    return calc;
  }

  /**
   * `calc area : Area { in w = width; in h = 3 [m]; }` as what `area()` calculates: Area of these values, each written where the
   * usage is. Its parameters are Area's by their place (KerML 7.3.4.5), so each has to have the name at its place as well.
   */
  private bound(callee: string, el: ElementRecord, general: ElementRecord, members: readonly ElementRecord[]): Calculation | undefined {
    if (general.eClass !== 'CalculationDefinition' || members.some((m) => m.attrs.direction !== 'in' || m.attrs.value === undefined || m.attrs.initialValue === true || !holdsOne(this.model, m))) return undefined;
    const { parameters } = this.calculation(callee, general);
    if (members.length > parameters.length || members.some((m, i) => effectiveNameOf(this.model, m) !== parameters[i]!.name || redefinedClosure(this.model, m).some((g) => g.ownerId === general.id && g.id !== parameters[i]!.el.id))) return undefined;
    const claims: Claim[] = [];
    // `w = width`, as an argument given by name.
    const args = members.map((m, i): Token[] => [{ is: 'name', text: exprRef(parameters[i]!.name) }, { is: 'sign', text: '=' }, ...this.withCallsIn(tokensOf(resultText(m)), el, claims)]);
    // `in a = len [m]`: len is a plain number, or it is no value at all.
    for (const m of members) this.unitOnValue(m, claims);
    const p = this.formula(callee, general, args, el);
    const calc: Calculation = { el, parameters: [], result: p.text, declared: undefined, claims: [...claims, ...p.claims] };
    this.known.set(el.id, calc);
    return calc;
  }

  /**
   * A calculation that stands in the place of the usage `el` in a special of its owner: one that redefines it, under any name,
   * or has its name there. A text of the owner that calls `el` calls
   * that one there, and one text cannot say both.
   */
  private replaced(el: ElementRecord): ElementRecord | undefined {
    const { ownerId } = el;
    if (el.eClass !== 'CalculationUsage' || ownerId === null) return undefined;
    return this.model.ofKind('CalculationUsage').find(
      (c) =>
        c.id !== el.id && c.ownerId !== null && c.attrs.isLibrary !== true &&
        (redefinedClosure(this.model, c).some((g) => g.id === el.id) ||
          (effectiveNameOf(this.model, c) === el.declaredName && generalizationsOf(this.model, c.ownerId).some((g) => g.id === ownerId))),
    );
  }

  /** Claims that what `f` puts a unit on is a plain number: `m [kg]` is a number of kilograms, or it is no value at all. */
  private unitOnValue(f: ElementRecord, claims: Claim[]): void {
    if (typeof f.attrs.value !== 'string' || typeof f.attrs.unit !== 'string') return;
    const text = f.attrs.value;
    claims.push({ text, written: text, declared: { type: 'Real', kind: PLAIN }, where: '', say: (why) => `it puts a unit on \`${text}\`, which ${why.replace(/^`[^`]*` /, '')}` });
  }

  /** The type `f`, a parameter or a result, declares; `undefined` where it declares none. */
  private declared(callee: string, f: ElementRecord, name: string | undefined): { type: string; kind: ValueKind } | undefined {
    const declared = declaredKind(this.model, f);
    if (declared === null) throw new Unread(callee, `${name === undefined ? 'its result' : `\`${name}\``} is of a type this tool does not read as a value`);
    return declared;
  }

  /** `text` as an expression every part of the tool reads. */
  private expression(callee: string, text: string, otherwise: string): { node: ExprNode; literals: KindScope['literals'] } {
    const body = parseRelationBody(text);
    if (body === undefined || (body.hadUnit && !body.resolved)) throw new Unread(callee, otherwise);
    if (callsSomething(body.node)) throw new Unread(callee, otherwise);
    return body;
  }

  /** The kind of the result of a call, where all it claims holds at `at`. */
  private checked(at: ElementRecord, p: PutIn): ValueKind {
    let kind: ValueKind | undefined;
    for (const claim of p.claims) {
      const { node, literals } = this.expression(p.callee, claim.text, 'its result is no expression this tool reads');
      try {
        this.notItself(at, node);
        kind = kindOf(node, { model: this.model, at, literals });
      } catch (e) {
        if (!(e instanceof NotRead)) throw e;
        // What a claim says of a type stands before why the value is not of it, where only the value's type is in question.
        throw new Unread(p.callee, claim.where + (/^the type of/.test(e.message) ? claim.say(e.message) : e.message));
      }
      const why = claim.declared === undefined || kind === undefined ? undefined : unfit(claim.declared, kind);
      if (why !== undefined) throw new Unread(p.callee, claim.where + claim.say(`\`${shown(claim.written)}\` ${why}`));
    }
    return kind!;
  }

  /** `attribute k : Real = F(k);` is given by itself, which says nothing of it. */
  private notItself(at: ElementRecord, node: ExprNode): void {
    if (at.attrs.value === undefined || !isUsage(at.eClass) || at.attrs.actionKind !== undefined) return;
    for (const ref of refsIn(node)) {
      const text = refText(ref);
      if (/^__u/.test(text)) continue;
      if (resolveFullName(this.model, text, at.ownerId)?.id === at.id) throw new NotRead(`\`${text}\` is given by itself`);
    }
  }

  /** What stands around the calls of a text: a value of another kind beside a result, or a type the whole is not of. */
  private around(el: ElementRecord, field: string, text: string, tokens: readonly (Token | string)[], put: readonly PutIn[], results: ReadonlyMap<string, ValueKind>): void {
    const callee = put[0]!.callee;
    let n = 0;
    const named = textOf(tokens.map((t) => (typeof t === 'string' ? { is: 'name', text: resultName(text, n++) } : t))).replace(/^\s*when\b/, '');
    for (const statement of field === 'collection' ? itemsOf(named) : statementsOf(named)) {
      if (![...results.keys()].some((r) => statement.includes(r))) continue;
      const { node, literals } = this.expression(callee, statement, 'it stands beside something this tool does not read');
      let kind: ValueKind | undefined;
      try {
        kind = kindOf(node, { model: this.model, at: el, literals, results });
      } catch (e) {
        if (!(e instanceof NotRead)) throw e;
        throw new Unread(callee, e.message);
      }
      // `x = Dbl(y)` in an effect assigns to x.
      if (field === 'effect' && node.kind === 'binary' && node.op === '=' && node.left.kind === 'ref') {
        this.ofType(callee, this.assignedTo(el, node.left), kindOf(node.right, { model: this.model, at: el, literals, results }), shown(text));
        continue;
      }
      if (field !== 'value' || kind === undefined) continue;
      if (typeof el.attrs.unit === 'string' && isQuantity(kind)) throw new Unread(callee, 'a unit is put on its result, a quantity');
      if (typeof el.attrs.unit === 'string') continue;
      this.ofType(callee, this.holderOf(el), kind, shown(text));
    }
  }

  /** A value that a call gives is of the type of the feature that takes it. */
  private ofType(callee: string, holder: ElementRecord | undefined, kind: ValueKind | undefined, text: string): void {
    if (kind === undefined) return;
    if (holder === undefined) {
      if (isQuantity(kind)) throw new Unread(callee, 'the type of what it is assigned to cannot be told');
      return;
    }
    const declared = declaredKind(this.model, holder);
    // A quantity of another kind is refused by every reader of the feature, and `derived-dimension-mismatch` says so.
    if (declared === null || declared === undefined || isQuantity(kind)) return;
    const why = unfit(declared, kind);
    if (why !== undefined) throw new Unread(callee, `\`${holder.declaredName ?? 'the feature'}\` is ${withArticle(declared.type)} and \`${text}\` ${why}`);
  }

  /** The feature a value is of: the element itself, or what an assignment names. */
  private holderOf(el: ElementRecord): ElementRecord | undefined {
    if (el.attrs.actionKind === undefined) return el;
    const target = typeof el.declaredName === 'string' ? parseRelationBody(el.declaredName)?.node : undefined;
    return target?.kind === 'ref' && el.ownerId !== null ? this.assignedTo(this.model.require(el.ownerId), target) : undefined;
  }

  private assignedTo(at: ElementRecord, target: Extract<ExprNode, { kind: 'ref' }>): ElementRecord | undefined {
    try {
      return featureNamed(this.model, at, target);
    } catch (e) {
      if (e instanceof NotRead) return undefined;
      throw e;
    }
  }
}

/** The names a text reads, without quotes. */
const namesOf = (text: string): ReadonlySet<string> => new Set(tokensOf(text).flatMap((t) => (t.is === 'name' ? [unquoteName(t.text)!] : [])));

const isCalculation = (el: ElementRecord): boolean => el.eClass === 'CalculationDefinition' || el.eClass === 'CalculationUsage';

/** The names of `A::b.c`, as they are written. */
const partsOf = (name: string): string[] => name.match(new RegExp(String.raw`\$|${NAME}`, 'g')) ?? [name];

/** `A::b.c` as the feature it starts from, `A::b`, and the path from there, `.c`. */
function headOf(name: string): [string, string] {
  const at = name.replace(/'(?:\\.|[^'\\])*'/g, (q) => '_'.repeat(q.length)).indexOf('.');
  return at < 0 ? [name, ''] : [name.slice(0, at), name.slice(at)];
}

/** A name for the result of the i-th call that `text` does not use. */
function resultName(text: string, i: number): string {
  let name = '__call';
  while (text.includes(name)) name += 'l';
  return `${name}${i}_`;
}

/** The attributes a load gives a feature whose value is this number. */
function literalAttrs(text: string, unit: string | undefined): Record<string, AttrValue> {
  return { value: Number(text), ...(String(Number(text)) === text ? {} : { valueText: text }), ...(unit === undefined ? {} : { unit }) };
}

const shown = (text: string): string => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/** The statements of an effect, `x = 1; y = 2`. */
function statementsOf(text: string): string[] {
  const out = [''];
  for (const t of tokensOf(text)) if (isSign(t, ';')) out.push('');
    else out[out.length - 1] += t.text;
  return out;
}

/** The parts of what a `for` goes over that are each an expression: the items of `(a, b)`, the bounds of `1..n`. */
function itemsOf(text: string): string[] {
  const all = tokensOf(text.trim());
  const tokens = isSign(all[0], '(') && closing(all, 0) === all.length - 1 ? all.slice(1, -1) : all;
  const out = [''];
  let depth = 0;
  for (const t of tokens) {
    if (isSign(t, '(')) depth++;
    if (isSign(t, ')')) depth--;
    if (depth === 0 && (isSign(t, ',') || isSign(t, '..'))) out.push('');
    else out[out.length - 1] += t.text;
  }
  return out;
}

/** Where the parenthesis at `open` closes; `undefined` where it does not, as in a text half typed. */
function closing(tokens: readonly Token[], open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (isSign(tokens[i], '(')) depth++;
    else if (isSign(tokens[i], ')') && --depth === 0) return i;
  }
  return undefined;
}

/** The arguments between the parentheses of a call. */
function argumentsOf(tokens: readonly Token[]): Token[][] {
  const out: Token[][] = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (isSign(t, '(') || isSign(t, '{')) depth++;
    if (isSign(t, ')') || isSign(t, '}')) depth--;
    if (depth === 0 && isSign(t, ',')) out.push([]);
    else out[out.length - 1]!.push(t);
  }
  return out.length === 1 && out[0]!.every((t) => t.is === 'space') ? [] : out;
}

/** Is there a call or an arrow in the expression, neither of which any part of the tool reads? */
function callsSomething(node: ExprNode): boolean {
  switch (node.kind) {
    case 'call':
    case 'arrow':
      return true;
    case 'unary':
      return callsSomething(node.operand);
    case 'binary':
      return callsSomething(node.left) || callsSomething(node.right);
    case 'if':
      return callsSomething(node.cond) || callsSomething(node.then) || callsSomething(node.else);
    default:
      return false;
  }
}

/** The name of `w = 2 [m]` and where what it is given begins; `undefined` for an argument given by its place. */
function nameOfArgument(tokens: readonly Token[]): { name: string; end: number } | undefined {
  const at = tokens.findIndex((t) => t.is !== 'space');
  const sign = after(tokens, at);
  if (at < 0 || tokens[at]!.is !== 'name' || !isSign(tokens[sign], '=')) return undefined;
  return { name: unquoteName(tokens[at]!.text)!, end: sign + 1 };
}

function refsIn(node: ExprNode): Extract<ExprNode, { kind: 'ref' }>[] {
  switch (node.kind) {
    case 'ref':
      return [node];
    case 'unary':
      return refsIn(node.operand);
    case 'binary':
      return [...refsIn(node.left), ...refsIn(node.right)];
    case 'if':
      return [...refsIn(node.cond), ...refsIn(node.then), ...refsIn(node.else)];
    default:
      return [];
  }
}
