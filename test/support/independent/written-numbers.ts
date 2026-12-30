/**
 * Pairs of numbers with 1 to 25 digits, and what one is beside the other, by the digits written.
 *
 * SysML's Real is the real number and a literal is the number its digits say (KerML §8.2.2.4), whatever a machine holds of it. The order of
 * two is worked out here in whole numbers: both times one power of ten.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool
 * (`test/unit/independent-imports.test.ts` checks it).
 */
import type { Draw } from './draw';

const DIGITS = /^(\d+)(?:\.(\d+))?(?:e(-?\d+))?$/;

/** -1, 0 or 1: is `a` less than, the same as or more than `b`, each no less than zero? */
export function order(a: string, b: string): number {
  const read = (t: string): [bigint, number] => {
    const [, whole, part = '', power = '0'] = DIGITS.exec(t)!;
    return [BigInt(whole! + part), Number(power) - part.length];
  };
  const [[x, p], [y, q]] = [read(a), read(b)];
  const least = Math.min(p, q);
  const d = x * 10n ** BigInt(p - least) - y * 10n ** BigInt(q - least);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}

export const RELATIONS = ['<', '<=', '>', '>=', '==', '!='] as const;
export type Relation = (typeof RELATIONS)[number];
export function holds(a: string, op: Relation, b: string): boolean {
  const o = order(a, b);
  return { '<': o < 0, '<=': o <= 0, '>': o > 0, '>=': o >= 0, '==': o === 0, '!=': o !== 0 }[op];
}

/** A number of `n` digits with none of them a zero at an end, with a point somewhere and now and then a power of ten. */
function number(d: Draw, n: number): string {
  const digits = Array.from({ length: n }, (_x, i) => (i === 0 || i === n - 1 ? 1 + d.upTo(9) : d.upTo(10))).join('');
  return shown(d, digits, d.upTo(n + 3) - 2);
}

/** `digits` with the point after `point` of them (before the first, with zeros, where it is not positive). */
function shown(d: Draw, digits: string, point: number): string {
  const plain = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? `${digits}.0` : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return d.chance(0.25) ? `${plain}e${d.upTo(13) - 6}` : plain;
}

/** `text` with its last digit one more or one less, so that the two differ by as little as they can at that length. */
function neighbour(d: Draw, text: string): string {
  const [mantissa, power] = text.replace(/\.0(?=e|$)/, '').split('e') as [string, string?];
  const whole = mantissa.replace('.', '');
  const next = String(BigInt(whole) + (d.chance(0.5) || whole.endsWith('1') ? 1n : -1n)).padStart(whole.length, '0');
  const point = mantissa.includes('.') ? next.length - (mantissa.length - mantissa.indexOf('.') - 1) : next.length;
  const out = point === next.length ? `${next}.0` : `${next.slice(0, point)}.${next.slice(point)}`;
  return power === undefined ? out : `${out}e${power}`;
}

/** The same number with other digits: with a power of ten, or with zeros behind. */
function otherwise(text: string): string {
  const [mantissa, power = '0'] = text.split('e') as [string, string?];
  const [whole, part] = mantissa.split('.') as [string, string];
  return `${whole}${part.slice(0, 1)}.${part.slice(1) || '0'}00e${Number(power) - 1}`;
}

export interface Pair { a: string; b: string }

/** Half of them have 16 or 17 digits, where a double prints a number as it is written and is another. */
export function drawPair(d: Draw): Pair {
  const a = number(d, d.chance(0.5) ? 16 + d.upTo(2) : 1 + d.upTo(25));
  switch (d.upTo(5)) {
    case 0:
    case 1: return { a, b: a };
    case 2: return { a, b: otherwise(a) };
    case 3: return { a, b: neighbour(d, a) };
    default: {
      // The same double, or nearly: written with the digits it has at 17.
      const near = Number(a).toPrecision(d.of([15, 16, 17])).replace('e+', 'e');
      return { a, b: DIGITS.test(near) ? (near.includes('.') ? near : near.replace(/^(\d+)/, '$1.0')) : a };
    }
  }
}
