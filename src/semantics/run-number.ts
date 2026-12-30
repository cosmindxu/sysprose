/**
 * The numbers a run holds. SysML's `Real` and `Rational` are the numbers of mathematics, and a run computes with doubles: `now - started
 * >= 0.1` over 1700000000.1 and 1700000000.0 was false, for the difference of the two doubles is 0.0999999046, and ten steps of `x := x +
 * 0.1` came to 0.9999999999999999.
 *
 * So a run computes as the checks do (./exact): each number with the exact value its decimals give it. ONE RULE FOR WHAT IT KEEPS: a plain
 * number of a store is the decimal it prints as, exactly. One that is not (a third; a root, known only to within its rounding) is held as a
 * {@link RunNumber}, which says what it stands for. A comparison neither reading decides has no value, and what asks it is told so.
 */
import { REL_TOL, compareRationals, rationalValue, writtenRational, type Rational } from './exact';

/** A number that is not the decimal it prints as. */
export class RunNumber {
  constructor(
    /** The nearest double, or as good as. */
    readonly value: number,
    /** What it is, where that is known; else it lies within {@link err} of {@link value}. */
    readonly exact: Rational | undefined,
    readonly err: number,
  ) {}
  /** Two that differ are told apart wherever a store is made a key. */
  toJSON(): unknown {
    return this.exact === undefined ? { about: this.value, err: this.err } : { is: `${this.exact.num}/${this.exact.den}` };
  }
  toString(): string {
    return String(this.value);
  }
}

/** The double nearest to `r`: a decimal is parsed, which rounds once. */
function nearest(r: Rational): number {
  let den = r.den;
  let [twos, fives] = [0, 0];
  while (den % 2n === 0n) [den, twos] = [den / 2n, twos + 1];
  while (den % 5n === 0n) [den, fives] = [den / 5n, fives + 1];
  if (den !== 1n) return rationalValue(r);
  const places = Math.max(twos, fives);
  return Number(`${(r.num * 10n ** BigInt(places)) / r.den}e-${places}`);
}

/** A number as a run keeps it: `value`, which is `exact` where that is known and may else be off by `err`. */
export function kept(value: number, exact: Rational | undefined, err?: number): number | RunNumber {
  if (!Number.isFinite(value)) return value;
  if (exact === undefined) return new RunNumber(value, undefined, err ?? REL_TOL * Math.abs(value));
  const near = nearest(exact);
  const v = Number.isFinite(near) ? near : value;
  const plain = writtenRational(v);
  return plain !== undefined && compareRationals(plain, exact) === 0 ? v : new RunNumber(v, exact, 0);
}

/** What a run holds, as a plain value: a number by its double. */
export const plainOf = (v: unknown): unknown => (v instanceof RunNumber ? v.value : Array.isArray(v) && v.some((x) => plainOf(x) !== x) ? v.map(plainOf) : v);

/** The exact value of a number a run holds, where it is known. */
export const exactOf = (v: unknown): Rational | undefined => (v instanceof RunNumber ? v.exact : typeof v === 'number' ? writtenRational(v) : undefined);

/** The digits of a number a run holds that is known and is not the decimal it prints as: `9007199254740993`, or `1/3`; else `undefined`. */
export function exactDigits(v: unknown): string | undefined {
  return v instanceof RunNumber && v.exact !== undefined ? digitsOf(v.exact) : undefined;
}

/** Every digit of `r` where it has an end of them, else the fraction. */
export function digitsOf({ num, den }: Rational): string {
  let places = 0;
  for (let d = den; d !== 1n; places++) {
    const by = d % 10n === 0n ? 10n : d % 5n === 0n ? 5n : d % 2n === 0n ? 2n : 0n;
    if (by === 0n) return `${num}/${den}`;
    d /= by;
  }
  if (places === 0) return String(num);
  const digits = String(((num < 0n ? -num : num) * 10n ** BigInt(places)) / den).padStart(places + 1, '0');
  return `${num < 0n ? '-' : ''}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

/** How far it may be off, where that is not known. */
export const errOf = (v: unknown): number | undefined => (v instanceof RunNumber && v.exact === undefined ? v.err : undefined);

/** Do two values a run holds say one thing? Two roots are not told to. */
export function sameHeldValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  const [x, y] = [exactOf(a), exactOf(b)];
  return x !== undefined && y !== undefined && compareRationals(x, y) === 0;
}

const HELD = new WeakMap<ReadonlyMap<string, unknown>, ReadonlyMap<string, unknown>>();

/** Makes `store` plain, for a report; {@link heldIn} still gives what the run held. */
export function showPlain(store: Map<string, unknown>): Map<string, unknown> {
  if (![...store.values()].some((v) => plainOf(v) !== v)) return store;
  HELD.set(store, new Map(store));
  for (const [k, v] of store) store.set(k, plainOf(v));
  return store;
}

export const heldIn = (store: ReadonlyMap<string, unknown>): ReadonlyMap<string, unknown> => HELD.get(store) ?? store;
