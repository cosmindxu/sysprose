/**
 * Systems drawn from a seed whose values divide by what may be zero, or are given by what the tool does not read (`max`, `as`), beside
 * what the parts promise, and what is so of them.
 *
 * The function library of KerML gives a quotient by zero no value, so nothing is known of it: here it may be ANY number, and what is
 * owed is given by the promises where it holds whichever that is. The rest is SysML 7.21.4 (`satisfy`), 7.19.2 (an asserted
 * constraint) and KerML 7.4.11 (a feature value is a binding).
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** What is known of a value: `undefined` for the quotient by zero. */
type Values = Record<string, number | undefined>;
interface Clause { text: string; of: (v: Values) => boolean | undefined }
export interface Divided {
  text: string;
  /** Is a value given by what the tool does not read? */
  unread: boolean;
  /** Does the system whose parts have these values keep every promise, and break what is owed, for some value of what has none? */
  breaks: (c: number, d: number) => boolean;
  /** One that does, and whether each of its values is known. */
  broken: () => { c: number; d: number; known: boolean } | undefined;
}

const OPS: Record<string, (a: number, b: number) => boolean> = { '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b, '!=': (a, b) => a !== b };
const and = (a?: boolean, b?: boolean): boolean | undefined => (a === false || b === false ? false : a === undefined || b === undefined ? undefined : true);
const or = (a?: boolean, b?: boolean): boolean | undefined => (a === true || b === true ? true : a === undefined || b === undefined ? undefined : false);
/** What a quotient by zero is tried with: past every bound here on both sides, and at and beside each. */
const ANY = [-50, -2, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, 50];
const lit = (n: number): string => (n < 0 ? `(-${Math.abs(n)}.0)` : `${n}.0`);

export function drawDivided(seed: number): Divided {
  const d = new Draw(seed * 6151 + 17);
  const named: Record<string, string> = { c: 'c.y', d: 'd.y', q: 'q', r: 'r' };
  const clause = (of: string[], pre: (v: string) => string): Clause => {
    const [v, op, k] = [d.of(of), d.of(['>=', '>=', '<=', '>', '<', '!=']), d.upTo(5) - 1];
    return { text: `${pre(v)} ${op} ${lit(k)}`, of: (x) => (x[v] === undefined ? undefined : OPS[op]!(x[v]!, k)) };
  };
  const value = (of: string[]): { text: string; of: (x: Values) => number | undefined; unread?: true } => {
    const [n, a, b, k] = [d.of([1, 2, 4]), d.of(of), d.of(of), d.of([0, 0, 0, 1, 2])];
    const by = k === 0 ? named[b]! : `(${named[b]} - ${lit(k)})`;
    const over = (x: Values, top: number | undefined): number | undefined => (top === undefined || x[b] === undefined || x[b] === k ? undefined : top / (x[b]! - k));
    switch (d.upTo(8)) {
      case 0: case 1: case 2: return { text: `${lit(n)} / ${by}`, of: (x) => over(x, n) };
      case 3: case 4: return { text: `${named[a]} / ${by}`, of: (x) => over(x, x[a]) };
      case 5: return { text: `${named[a]} + ${lit(n)}`, of: (x) => (x[a] === undefined ? undefined : x[a]! + n) };
      case 6: return { text: `max((${named[a]}, ${named[b]}))`, of: (x) => (x[a] === undefined || x[b] === undefined ? undefined : Math.max(x[a]!, x[b]!)), unread: true };
      default: return { text: `${named[a]} as Real`, of: (x) => x[a], unread: true };
    }
  };
  const values = [{ name: 'q', ...value(['c', 'd']) }, ...(d.chance(0.4) ? [{ name: 'r', ...value(['c', 'd', 'q']) }] : [])];
  const promised = (): Clause => {
    const one = clause(['y'], () => 'c.y');
    if (!d.chance(0.3)) return one;
    const two = clause(['y'], () => 'c.y');
    return { text: `${one.text} and ${two.text}`, of: (x) => and(one.of(x), two.of(x)) };
  };
  const promises = [{ part: 'c', is: promised() }, ...(d.chance(0.8) ? [{ part: 'd', is: promised() }] : [])];
  const inTop = (v: string): string => `s.${named[v]}`;
  const all = ['c', 'd', ...values.map((v) => v.name)];
  const first = clause(d.chance(0.8) ? values.map((v) => v.name) : all, inTop);
  const [join, second] = [d.of(['', 'and', 'or', '']), clause(all, inTop)];
  const owed: Clause = join === '' ? first : { text: `${first.text} ${join} ${second.text}`, of: (x) => (join === 'and' ? and : or)(first.of(x), second.of(x)) };
  const assumed = d.chance(0.3) ? clause(['c', 'd'], inTop) : undefined;
  const byAssert = d.chance(0.35);

  const text = `part def C { attribute y : Real; } part def S { part c : C; part d : C; ${values.map((v) => (byAssert && v.unread !== true ? `attribute ${v.name} : Real; assert constraint { ${v.name} == ${v.text} }` : `attribute ${v.name} : Real = ${v.text};`)).join(' ')} }`
    + ` ${promises.map((p, i) => `requirement Sub${i} { subject c : C; require constraint { ${p.is.text} } } satisfy Sub${i} by S::${p.part};`).join(' ')}`
    + ` requirement Top { subject s : S; ${assumed === undefined ? '' : `assume constraint { ${assumed.text} } `}require constraint { ${owed.text} } } satisfy Top by S;`;

  /** The system with these parts, once for each value a quotient by zero may have. */
  const systems = (c: number, of: number): { x: Values; known: boolean }[] => values.reduce<{ x: Values; known: boolean }[]>((some, v) => some.flatMap((s) => {
    const is = v.of(s.x);
    return is !== undefined ? [{ x: { ...s.x, [v.name]: is }, known: s.known }] : ANY.map((n) => ({ x: { ...s.x, [v.name]: n }, known: false }));
  }), [{ x: { c, d: of }, known: true }]);
  const breaking = (c: number, of: number): { known: boolean } | undefined =>
    promises.every((p) => p.is.of({ y: p.part === 'c' ? c : of }) === true) && (assumed === undefined || assumed.of({ c, d: of }) === true)
      ? systems(c, of).filter((s) => owed.of(s.x) !== true).sort((a, b) => Number(b.known) - Number(a.known))[0]
      : undefined;
  return {
    text,
    unread: values.some((v) => v.unread === true),
    breaks: (c, of) => breaking(c, of) !== undefined,
    broken: () => {
      let zero: { c: number; d: number; known: boolean } | undefined;
      for (let c = -6; c <= 8; c += 0.5) for (let of = -6; of <= 8; of += 0.5) {
        const found = breaking(c, of);
        if (found?.known === true) return { c, d: of, known: true };
        if (found !== undefined) zero ??= { c, d: of, known: false };
      }
      return zero;
    },
  };
}
