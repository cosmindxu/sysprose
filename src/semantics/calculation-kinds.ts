/**
 * What kind of value an expression of the model gives: a number with its dimension, true or false, a string, a literal of an
 * enumeration. Read from what the model declares, never from a value, so the answer is the same in every instance.
 *
 * It serves the reading of a calculation's calls ({@link ./calculation-calls}). A formula put in the place of a call must
 * mean there what it means where it is written, and that holds only where every value in it is of a known kind: a plain number
 * beside a feature is read in the unit that feature declares, and a parameter declares none.
 */
import { isStringLiteral } from '@core/strings';
import type { ElementId, ElementRecord, Model } from '@core/index';
import { refSegments } from '@core/index';
import { constraintsAbove } from './constraint-generals';
import { childNamed, findTypeFeature, resolveFullName } from './bind';
import { literalExponent, refText, type ExprNode } from './expr';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import type { MarkerDimensions } from './unit-literals';
import { amountOfKind, DIMENSIONLESS, dimEqual, divideDim, multiplyDim, powDim, resolveUnit, type Dimension } from './units';
import { dimensionalFacets } from './units-eval';

/** How narrow a number is known to be: a value of each is one of every later one. */
const NUMBERS = ['Positive', 'Natural', 'Integer', 'Rational', 'Real'];
const REAL = NUMBERS.length - 1;
const INTEGER = NUMBERS.indexOf('Integer');
const RATIONAL = NUMBERS.indexOf('Rational');

export type ValueKind =
  /** `of` is empty for a plain number, and says what a quantity of dimension one counts (an angle, bits). */
  | { is: 'number'; dimension: Dimension; of: string; level: number }
  | { is: 'boolean' }
  | { is: 'string' }
  | { is: 'enumeration'; of: ElementId };
type NumberKind = Extract<ValueKind, { is: 'number' }>;

/** Why an expression is not read, as the end of a sentence. */
export class NotRead extends Error {}

const plain = (level: number): NumberKind => ({ is: 'number', dimension: DIMENSIONLESS, of: '', level });
/** A plain number, of no narrower kind known. */
export const PLAIN: ValueKind = plain(REAL);
const isPlain = (k: ValueKind): boolean => k.is === 'number' && k.of === '' && dimEqual(k.dimension, DIMENSIONLESS);
export const isQuantity = (k: ValueKind): boolean => k.is === 'number' && !isPlain(k);
const inUnit = (unit: string): NumberKind | undefined => {
  const u = resolveUnit(unit);
  if (!u) return undefined;
  return { is: 'number', dimension: u.dimension, of: dimEqual(u.dimension, DIMENSIONLESS) ? (u.amountOf ?? 'one') : '', level: REAL };
};

/** What `kind` is, for a sentence. */
function describe(kind: ValueKind): string {
  if (kind.is === 'number') return isPlain(kind) ? 'a plain number' : 'a quantity';
  return kind.is === 'boolean' ? 'true or false' : kind.is === 'string' ? 'a string' : 'a value of an enumeration';
}

/** A name as a sentence says it: `an Integer`, `a LengthValue`. */
export const withArticle = (name: string): string => `${/^[AEIOU]/i.test(name) ? 'an' : 'a'} ${name}`;

/** `f` and what it redefines, by the text or as a parameter: `in most;` of a constraint is the `most` of its definition. */
function lineOf(model: Model, f: ElementRecord): ElementRecord[] {
  const line = [f, ...redefinedClosure(model, f)];
  const owner = f.attrs.direction === undefined || f.ownerId === null ? undefined : model.get(f.ownerId);
  if (owner?.eClass !== 'ConstraintUsage') return line;
  const name = effectiveNameOf(model, f);
  const same = constraintsAbove(model, owner).flatMap((g) => model.children(g.id)).filter((g) => g.attrs.direction !== undefined && effectiveNameOf(model, g) === name);
  return [...new Set([...line, ...same.flatMap((g) => [g, ...redefinedClosure(model, g)])])];
}

/** Does the feature hold exactly one value, by what it and the features it redefines state? */
export function holdsOne(model: Model, f: ElementRecord): boolean {
  return lineOf(model, f).every((g) => g.attrs.multiplicity === undefined || /^\s*\[?\s*1\s*(?:\.\.\s*1\s*)?\]?\s*$/.test(String(g.attrs.multiplicity)));
}

/** The type `f` states, itself or through what it redefines. */
export function typeOf(model: Model, f: ElementRecord): ElementRecord | undefined {
  for (const g of lineOf(model, f)) {
    const typed = model.relationshipsFrom(g.id).find((r) => r.eClass === 'FeatureTyping' && r.attrs.implicit !== true);
    const type = typed && model.get(typed.target?.[0] ?? '');
    if (type) return type;
    const text = g.attrs.type ?? g.attrs.typeRef;
    if (typeof text === 'string' && text !== '') return resolveFullName(model, text, g.ownerId);
  }
  return undefined;
}

/** The kind of value the declared type of `f` stands for, `undefined` where it declares none, `null` where that is no such type. */
export function declaredKind(model: Model, f: ElementRecord): { type: string; kind: ValueKind } | null | undefined {
  const type = typeOf(model, f);
  if (type === undefined) return lineOf(model, f).some((g) => g.attrs.type !== undefined || g.attrs.typeRef !== undefined) ? null : undefined;
  const name = type.declaredName ?? '';
  if (type.eClass === 'EnumerationDefinition') return { type: name, kind: { is: 'enumeration', of: type.id } };
  const { kindDimension, kindName } = dimensionalFacets(model, lineOf(model, f).find((g) => dimensionalFacets(model, g.id).kindDimension !== undefined)?.id ?? f.id);
  if (kindDimension !== undefined) return { type: name, kind: { is: 'number', dimension: kindDimension, of: dimEqual(kindDimension, DIMENSIONLESS) ? (amountOfKind(kindName ?? '') ?? 'one') : '', level: REAL } };
  const generals = [type, ...generalizationsOf(model, type.id)].filter((g) => g.attrs.isLibrary === true).map((g) => g.declaredName ?? '');
  const level = NUMBERS.findIndex((n) => generals.includes(n));
  if (level >= 0) return { type: name, kind: plain(level) };
  if (generals.includes('Boolean')) return { type: name, kind: { is: 'boolean' } };
  if (generals.includes('String')) return { type: name, kind: { is: 'string' } };
  return null;
}

/** The kind of value the feature `f`, written `text`, has. */
function featureKind(model: Model, f: ElementRecord, text: string): ValueKind {
  const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
  if (f.eClass === 'EnumerationUsage' && owner?.eClass === 'EnumerationDefinition') return { is: 'enumeration', of: owner.id };
  if (f.eClass !== 'AttributeUsage' && f.eClass !== 'ReferenceUsage') throw new NotRead(`\`${text}\` is no value this tool reads`);
  const { unit } = dimensionalFacets(model, f.id);
  const declared = declaredKind(model, f);
  if (declared === null) throw new NotRead(`the type of \`${text}\` cannot be told`);
  if (declared !== undefined) return declared.kind;
  // With no type, only a number, a Boolean or a string it is held to says what it is.
  const held = f.attrs.defaultValue !== true && f.attrs.initialValue !== true ? f.attrs.value : undefined;
  const kind = typeof held === 'number' ? (unit === undefined ? plain(REAL) : inUnit(unit)) : typeof held === 'boolean' ? { is: 'boolean' as const } : typeof held === 'string' && isStringLiteral(held) ? { is: 'string' as const } : undefined;
  if (kind === undefined) throw new NotRead(`the type of \`${text}\` cannot be told`);
  return kind;
}

/** The feature a name or a path read at `at` names; each step of it holds one value, or that was asked before (`counted`). */
export function featureNamed(model: Model, at: ElementRecord, node: Extract<ExprNode, { kind: 'ref' }>, counted = false): ElementRecord {
  const steps = stepsNamed(model, at, node);
  if (!counted && !steps.every((f) => holdsOne(model, f))) throw new NotRead(`\`${refText(node)}\` holds more than one value`);
  return steps[steps.length - 1]!;
}

/** The name a path starts with, `A::b` of `A::b.c`, each part in quotes. */
export const headText = (node: Extract<ExprNode, { kind: 'ref' }>): string =>
  [...(node.qualifier === undefined ? [] : refSegments(node.qualifier)), node.path[0]!].map((s) => `'${s.replace(/[\\']/g, '\\$&')}'`).join('::');

/** The features a path read at `at` goes through, each the same one from the element itself and from what it stands in. */
export function stepsNamed(model: Model, at: ElementRecord, node: Extract<ExprNode, { kind: 'ref' }>): ElementRecord[] {
  const text = refText(node);
  const [, ...rest] = node.path;
  const head = headText(node);
  const inner = model.has(at.id) ? at.id : at.ownerId;
  // The body of a definition is read by its own names alone; that of any other element is read in the scope of its owner.
  const [inside, beside] = [inner, at.eClass === 'ConstraintDefinition' ? inner : at.ownerId].map((s) => resolveFullName(model, head, s));
  if (beside === undefined && inside === undefined) throw new NotRead(`\`${text}\` names nothing here`);
  if (inside !== undefined && beside !== undefined && inside.id !== beside.id) throw new NotRead(`\`${text}\` names two things here`);
  const steps = [(inside ?? beside)!];
  for (const seg of rest) {
    const f = steps[steps.length - 1]!;
    const next = childNamed(model, f.id, seg) ?? findTypeFeature(model, f, seg, true);
    if (next === undefined) throw new NotRead(`\`${text}\` names nothing here`);
    steps.push(next);
  }
  return steps;
}

export interface KindScope {
  model: Model;
  /** The element the expression is written in. */
  at: ElementRecord;
  /** The `[unit]` literals of the text, by marker. */
  literals: MarkerDimensions;
  /** The kinds of the results of the calls, by the name that stands for each. Without it every value is asked after. */
  results?: ReadonlyMap<string, ValueKind>;
  /** Each name was asked before how many values it holds: one that goes through several stands for one of them ({@link ./written-lists}). */
  counted?: true;
}

/** A kind, `undefined` where it is not told, and whether the result of a call is in it. */
interface Found {
  kind?: ValueKind;
  called: boolean;
}

const ORDER = new Set(['<', '<=', '>', '>=']);
const EQUAL = new Set(['=', '==', '!=']);
const LOGIC = new Set(['and', 'or', 'xor', 'implies']);

function sameKind(a: ValueKind, b: ValueKind): boolean {
  if (a.is === 'number') return b.is === 'number' && a.of === b.of && dimEqual(a.dimension, b.dimension);
  return a.is === b.is && (a.is !== 'enumeration' || a.of === (b as typeof a).of);
}

/**
 * The kind of value `node` gives, `undefined` where it is not told. Throws {@link NotRead} where a value is beside one of
 * another kind: anywhere in a formula, and in the text around a call only where the result of the call is one of the two.
 */
export function kindOf(node: ExprNode, scope: KindScope): ValueKind | undefined {
  return find(node, scope).kind;
}

function find(node: ExprNode, scope: KindScope): Found {
  const all = scope.results === undefined;
  const beside = (a: Found, b: Found): void => {
    if (!all && !a.called && !b.called) return;
    if (a.kind === undefined || b.kind === undefined) {
      const known = a.kind ?? b.kind;
      if (known !== undefined && isQuantity(known)) throw new NotRead('the kind of the value beside its result cannot be told');
      return;
    }
    if (sameKind(a.kind, b.kind)) return;
    const mixed = (isPlain(a.kind) && isQuantity(b.kind)) || (isPlain(b.kind) && isQuantity(a.kind));
    if (mixed) throw new NotRead(all ? 'it puts a plain number beside a quantity' : 'a plain number stands beside its result, a quantity');
    throw new NotRead(all ? 'it compares values of two kinds' : 'its result stands beside a value of another kind');
  };
  const mustBe = (f: Found, is: ValueKind['is'], what: string): void => {
    if ((all || f.called) && f.kind !== undefined && f.kind.is !== is) throw new NotRead(all ? `it needs ${what} where it has ${describe(f.kind)}` : `its result is ${describe(f.kind)} where ${what} is needed`);
  };
  switch (node.kind) {
    case 'num':
      if (node.literal !== undefined) throw new NotRead('it holds a unit this tool does not read');
      return { kind: plain(!Number.isInteger(node.value) ? RATIONAL : node.value > 0 ? 0 : 1), called: false };
    case 'bool':
      return { kind: { is: 'boolean' }, called: false };
    case 'str':
      return { kind: { is: 'string' }, called: false };
    case 'ref': {
      const name = refText(node);
      const result = scope.results?.get(name);
      if (result !== undefined) return { kind: result, called: true };
      const literal = scope.literals.get(name);
      if (literal !== undefined) return { kind: inUnit(literal.unit), called: false };
      try {
        return { kind: featureKind(scope.model, featureNamed(scope.model, scope.at, node, scope.counted), name), called: false };
      } catch (e) {
        if (all || !(e instanceof NotRead)) throw e;
        return { called: false };
      }
    }
    case 'unary': {
      const f = find(node.operand, scope);
      mustBe(f, node.op === 'not' ? 'boolean' : 'number', node.op === 'not' ? 'true or false' : 'a number');
      if (node.op === '-' && f.kind?.is === 'number') return { kind: { ...f.kind, level: Math.max(f.kind.level, INTEGER) }, called: f.called };
      return f;
    }
    case 'if': {
      const [c, a, b] = [node.cond, node.then, node.else].map((n) => find(n, scope)) as [Found, Found, Found];
      mustBe(c, 'boolean', 'true or false');
      beside(a, b);
      const called = a.called || b.called || c.called;
      if (a.kind?.is === 'number' && b.kind?.is === 'number') return { kind: { ...a.kind, level: Math.max(a.kind.level, b.kind.level) }, called };
      return { kind: a.kind ?? b.kind, called };
    }
    case 'binary': {
      const [a, b] = [find(node.left, scope), find(node.right, scope)];
      const called = a.called || b.called;
      if (LOGIC.has(node.op)) {
        for (const f of [a, b]) mustBe(f, 'boolean', 'true or false');
        return { kind: { is: 'boolean' }, called };
      }
      if (EQUAL.has(node.op) || ORDER.has(node.op)) {
        if (ORDER.has(node.op)) for (const f of [a, b]) mustBe(f, 'number', 'a number');
        beside(a, b);
        return { kind: { is: 'boolean' }, called };
      }
      for (const f of [a, b]) mustBe(f, 'number', 'a number');
      if (node.op === '+' || node.op === '-' || node.op === '%') beside(a, b);
      if ((node.op === '/' || node.op === '%') && node.right.kind === 'num' && node.right.value === 0 && all) throw new NotRead('it divides by zero');
      if (a.kind?.is !== 'number' || b.kind?.is !== 'number') return { called };
      return { kind: combined(node, a.kind, b.kind), called };
    }
    default:
      throw new NotRead('it holds something this tool does not read');
  }
}

/** The kind of a sum, a difference, a product, a quotient, a remainder or a power of two numbers. */
function combined(node: Extract<ExprNode, { kind: 'binary' }>, a: NumberKind, b: NumberKind): NumberKind {
  const level = Math.max(a.level, b.level);
  const none = (k: NumberKind): boolean => dimEqual(k.dimension, DIMENSIONLESS);
  switch (node.op) {
    case '+':
      return { ...a, level };
    case '-':
    case '%':
      return { ...a, level: Math.max(level, INTEGER) };
    case '*': {
      const dimension = multiplyDim(a.dimension, b.dimension);
      return { is: 'number', dimension, of: dimEqual(dimension, DIMENSIONLESS) && none(a) ? (a.of === '' ? b.of : b.of === '' ? a.of : 'product') : '', level };
    }
    case '/': {
      const dimension = divideDim(a.dimension, b.dimension);
      const of = dimEqual(dimension, DIMENSIONLESS) && none(a) && a.of !== b.of ? (b.of === '' ? a.of : 'quotient') : '';
      return { is: 'number', dimension, of, level: Math.max(level, RATIONAL) };
    }
    default: {
      const n = literalExponent(node.right);
      if (isPlain(a) && isPlain(b)) return plain(n !== undefined && Number.isInteger(n) && n >= 0 ? a.level : REAL);
      if (n === undefined) throw new NotRead('it raises a quantity to a power that is no literal');
      return { is: 'number', dimension: powDim(a.dimension, n), of: none(a) ? a.of : '', level: REAL };
    }
  }
}

/** Why a value of `kind` cannot stand where the type `declared` is asked for, as the end of a sentence; `undefined` where it can. */
export function unfit(declared: { type: string; kind: ValueKind }, kind: ValueKind): string | undefined {
  const { kind: want } = declared;
  if (!sameKind(want, kind)) return want.is === 'number' && isQuantity(want) && isQuantity(kind) ? 'is a quantity of another kind' : `is ${describe(kind)}`;
  if (want.is !== 'number' || kind.is !== 'number') return undefined;
  return kind.level > want.level ? 'need not be one' : undefined;
}
