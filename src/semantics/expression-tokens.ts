/**
 * The text of an expression as its tokens, for the parts that put one text into another: the calls of a calculation
 * ({@link ./calculation-calls}), and the bodies of constraints, sums and `forAll` ({@link ./constraint-bodies}).
 */
import type { ElementRecord } from '@core/index';
import { unquoteName } from '@core/index';
import type { ExprNode } from './expr';

export const NAME = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
const TOKEN = new RegExp(
  String.raw`(?<string>"(?:\\.|[^"\\])*")|(?<unit>\[[^\]]*\])|(?<name>\$?${NAME}(?:\s*(?:::|\.)\s*\$?${NAME})*)|(?<number>(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|(?<space>(?:\s|//[^\n]*|/\*[^]*?\*/)+)|(?<sign>==|!=|<=|>=|\*\*|->|::|\.\.|[^])`,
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

/** `text` as an operand: in parentheses, but for a name, a string or a number with no sign and no unit. */
export const operand = (text: string): string => {
  const tokens = tokensOf(text.trim());
  return tokens.length === 1 && tokens[0]!.is !== 'sign' ? text.trim() : `(${text.trim()})`;
};

/** A value or a result as an expression: `(e) [kg]` is e times one kilogram. */
export function resultText(el: ElementRecord): string {
  const { value, valueText, unit } = el.attrs;
  const text = typeof valueText === 'string' && Number(valueText) === value ? valueText : String(value);
  if (typeof unit !== 'string' || unit === '') return text;
  return typeof value === 'number' ? `${text} [${unit}]` : `(${text}) * 1.0 [${unit}]`;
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
