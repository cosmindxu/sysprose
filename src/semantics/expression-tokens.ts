/**
 * The text of an expression as its tokens, for the parts that put one text into another: the calls of a calculation
 * ({@link ./calculation-calls}), and the bodies of constraints, sums and `forAll` ({@link ./constraint-bodies}).
 */
import type { ElementRecord } from '@core/index';
import { unquoteName } from '@core/index';
import type { ExprNode } from './expr';
import { parseRelationBody } from './unit-literals';
import { resolveUnit } from './units';

export const NAME = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
/** `$::`, with which a name starts at the root (KerML BNF QualifiedName), or the `$` of a name the tool puts in itself. */
const START = String.raw`(?:\$\s*::\s*|\$)`;
const TOKEN = new RegExp(
  String.raw`(?<string>"(?:\\.|[^"\\])*")|(?<unit>\[[^\]]*\])|(?<name>${START}?${NAME}(?:\s*(?:::|\.)\s*\$?${NAME})*)|(?<number>(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|(?<space>(?:\s|//[^\n]*|/\*[^]*?\*/)+)|(?<sign>==|!=|<=|>=|\*\*|->|::|\.\.|[^])`,
  'g',
);
/** Is `text` a number, with or without a sign and a unit, a Boolean or a string: a value whatever the model says? */
export const isLiteral = (text: string): boolean => /^(?:[-+]?\s*(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?(?:\s*\[[^\]]*\])?|true|false|"(?:\\.|[^"\\])*")$/.test(text.trim());

/** Words of the notation that a parenthesis may follow. */
export const WORDS = new Set(['if', 'then', 'else', 'and', 'or', 'xor', 'implies', 'not', 'true', 'false', 'null', 'new', 'when', 'as', 'istype', 'hastype', 'meta', 'all']);

/** A call, a sum or a `forAll` that is not read, with the whole sentence. */
export class Unread extends Error {
  constructor(
    readonly callee: string,
    why: string,
  ) {
    super(`\`${callee}\` is not read: ${why}`);
  }
}

export interface Token {
  is: 'string' | 'unit' | 'name' | 'number' | 'space' | 'sign';
  text: string;
  /**
   * Of a name that stands for one item of a list: how many steps of its path are one thing in it, though the feature may hold
   * several. `wheels.mass` without it is the mass of every wheel ({@link ./written-lists}).
   */
  one?: number;
  /** Of a function: its name was looked up where the text is written, and is the library's. */
  known?: true;
}

export function tokensOf(text: string): Token[] {
  return [...text.matchAll(TOKEN)].map((m) => {
    const [is, held] = Object.entries(m.groups!).find(([, v]) => v !== undefined) as [Token['is'], string];
    // A comment inside an expression says nothing of its value, and no reader of expressions knows of one.
    return { is, text: is === 'space' && held.includes('/') ? ' ' : held };
  });
}

export const textOf = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join('');
export const isSign = (t: Token | undefined, sign: string): boolean => t?.is === 'sign' && t.text === sign;
/** The next token after `i` that is no space. */
export function after(tokens: readonly Token[], i: number): number {
  let j = i + 1;
  while (tokens[j]?.is === 'space') j++;
  return j;
}

/** The token before `i` that is no space, -1 where there is none. */
export function before(tokens: readonly Token[], i: number): number {
  let j = i - 1;
  while (tokens[j]?.is === 'space') j--;
  return j;
}

/** `text` as an operand: in parentheses, but for a name, a string or a number with no sign and no unit. */
export const operand = (text: string): string => {
  const tokens = tokensOf(text.trim());
  return tokens.length === 1 && tokens[0]!.is !== 'sign' ? text.trim() : `(${text.trim()})`;
};

/** A unit as it is written in brackets, where the model keeps it without quotes: `m/s`, `'°C'`. */
export const unitText = (unit: string): string =>
  unit.split(/\*\*|::|[*/^()]/).every((s) => /^\s*-?\s*[\w.]*\s*$/.test(s)) ? unit : unit.split('::').map((s) => (/^\w+$/.test(s) ? s : `'${s.replace(/[\\']/g, '\\$&')}'`)).join('::');

/** Is a unit, as it stands in brackets, that of a scale with a zero of its own (`'°C'`)? No factor turns a number into it. */
export const isScale = (unit: string): boolean => (resolveUnit(unquoteName(unit.trim()) ?? '')?.offsetSI ?? 0) !== 0;

/** A value or a result as an expression: `(e) [kg]` is e times one kilogram. */
export function resultText(el: { attrs: ElementRecord['attrs'] }): string {
  const { value, valueText, unit } = el.attrs;
  const text = typeof valueText === 'string' && Number(valueText) === value ? valueText : String(value);
  if (typeof unit !== 'string' || unit === '') return text;
  return typeof value === 'number' ? `${text} [${unitText(unit)}]` : isScale(unit) ? `(${text}) [${unitText(unit)}]` : `(${text}) * 1.0 [${unitText(unit)}]`;
}

/** The names a text reads, without quotes. */
export const namesOf = (text: string): ReadonlySet<string> => new Set(tokensOf(text).flatMap((t) => (t.is === 'name' ? [unquoteName(t.text)!] : [])));

/** The names of `A::b.c`, as they are written. */
export const partsOf = (name: string): string[] => name.match(new RegExp(String.raw`\$|${NAME}`, 'g')) ?? [name];

/** `A::b.c` as the feature it starts from, `A::b`, and the path from there, `.c`. */
export function headOf(name: string): [string, string] {
  const at = name.replace(/'(?:\\.|[^'\\])*'/g, (q) => '_'.repeat(q.length)).indexOf('.');
  return at < 0 ? [name, ''] : [name.slice(0, at), name.slice(at)];
}

export const shown = (text: string): string => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/** Where the parenthesis at `open` closes; `undefined` where it does not, as in a text half typed. */
export function closing(tokens: readonly Token[], open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (isSign(tokens[i], '(')) depth++;
    else if (isSign(tokens[i], ')') && --depth === 0) return i;
  }
  return undefined;
}

/** The arguments between the parentheses of a call. */
export function argumentsOf(tokens: readonly Token[]): Token[][] {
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

/** `text` as the one name or path it is. */
export function refOf(text: string): Extract<ExprNode, { kind: 'ref' }> | undefined {
  const node = parseRelationBody(text)?.node;
  return node?.kind === 'ref' ? node : undefined;
}

/** `tokens` without the spaces around them. */
export function trimmed(tokens: readonly Token[]): Token[] {
  const solid = tokens.flatMap((t, i) => (t.is === 'space' ? [] : [i]));
  return solid.length === 0 ? [] : tokens.slice(solid[0], solid.at(-1)! + 1);
}

export const sign = (text: string): Token => ({ is: 'sign', text });

/** {@link operand}, of tokens. */
export function operandOf(tokens: readonly Token[]): Token[] {
  const own = trimmed(tokens);
  const whole = isSign(own[0], '(') ? closing(own, 0) === own.length - 1 : own.length === 1 && own[0]!.is !== 'sign';
  return whole ? own : [sign('('), ...own, sign(')')];
}

/** The value the reading gives what a path gives one no check reads ({@link ./path-values}): a name nothing has. */
export const UNREAD_PATH = (chain: string): string => `'the value given by the path ${chain.replace(/['\\]/g, '')}'`;
/** How that of what is absent ends. */
export const ABSENT = 'of which the multiplicity 0 leaves none';
/** Is `value` the one a feature has of which the multiplicity 0 leaves none, or one below it? */
export const isAbsentValue = (value: unknown): boolean => typeof value === 'string' && value.startsWith("'") && value.endsWith(`, ${ABSENT}'`);

/** Why such a name is not read, as the end of a sentence; `undefined` for a name of the model. */
export function notRead(name: string): string | undefined {
  const path = /^'the value given by the path (.*)'$/.exec(name)?.[1];
  if (path !== undefined) return `the value \`${path}\` is given is not read there`;
  const absent = new RegExp(`^'(?:the value of .* in )?(.*), ${ABSENT}'$`).exec(name)?.[1];
  return absent === undefined ? undefined : `there is no \`${absent}\`: its multiplicity is 0`;
}

/** Is there a call or an arrow in the expression, neither of which any part of the tool reads? */
export function callsSomething(node: ExprNode): boolean {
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

/**
 * `text` as an expression of which this tool reads every part, for the question what kinds of values are in it; `undefined` where
 * it is none. A number on a scale (`25 ['°C']`) is of the kind of one in kelvin, which is all that is asked here.
 */
export function readable(text: string): ReturnType<typeof parseRelationBody> {
  const tokens = tokensOf(text);
  const body = parseRelationBody(textOf(tokens.map((t, i) => (t.is === 'unit' && isScale(t.text.slice(1, -1)) && tokens[before(tokens, i)]?.is === 'number' ? { ...t, text: '[K]' } : t))));
  return body === undefined || (body.hadUnit && !body.resolved) || callsSomething(body.node) ? undefined : body;
}

export function refsIn(node: ExprNode): Extract<ExprNode, { kind: 'ref' }>[] {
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
