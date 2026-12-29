/**
 * Can comparisons of sums of real values, joined by `and` and `or`, all hold? Worked out, and not searched for on a grid: one value
 * after another is taken out, an equality by putting in what it is equal to and the others by laying each lower bound beside each
 * upper one (the elimination of Fourier and Motzkin). Factors are halves and small whole numbers and nothing is divided on the way,
 * so every number stays exact.
 *
 * A quotient is no sum: {@link Quotient} is taken by the sign of what it divides by, and has no value where that is 0.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */

/** `k` and so many times each value. */
export interface Sum { k: number; by: Readonly<Record<string, number>> }
type Comparison = { t: 'is'; op: '<' | '<=' | '='; s: Sum };
/** `s` below 0, at most 0, or 0; or all of some, or one of them. */
export type Formula = Comparison | { t: 'all' | 'any'; of: readonly Formula[] };
/** `q` is `over` divided by `by`; whatever else reads `q` compares it with a number. */
export interface Quotient { q: string; over: Sum; by: Sum }
export type Point = Record<string, number>;

export const num = (k: number): Sum => ({ k, by: {} });
export const val = (x: string, times = 1): Sum => ({ k: 0, by: { [x]: times } });
/** `a` and `times` times `b`. */
export function plus(a: Sum, b: Sum, times = 1): Sum {
  const by: Record<string, number> = { ...a.by };
  for (const [x, n] of Object.entries(b.by)) by[x] = (by[x] ?? 0) + times * n;
  return { k: a.k + times * b.k, by: Object.fromEntries(Object.entries(by).filter(([, n]) => n !== 0)) };
}
const times = (s: Sum, n: number): Sum => plus(num(0), s, n);
export const all = (...of: readonly Formula[]): Formula => ({ t: 'all', of });
export const any = (...of: readonly Formula[]): Formula => ({ t: 'any', of });
export type Op = '<' | '<=' | '>' | '>=' | '==';
export const is = (a: Sum, op: Op, b: Sum): Formula =>
  op === '==' ? { t: 'is', op: '=', s: plus(a, b, -1) } : op.startsWith('<') ? { t: 'is', op: op as '<' | '<=', s: plus(a, b, -1) } : { t: 'is', op: op === '>' ? '<' : '<=', s: plus(b, a, -1) };
export function not(f: Formula): Formula {
  if (f.t !== 'is') return { t: f.t === 'all' ? 'any' : 'all', of: f.of.map(not) };
  if (f.op === '=') return any({ ...f, op: '<' }, { t: 'is', op: '<', s: times(f.s, -1) });
  return { t: 'is', op: f.op === '<' ? '<=' : '<', s: times(f.s, -1) };
}

/** The values `f` reads. */
export const namesIn = (f: Formula): string[] => [...new Set(f.t === 'is' ? Object.keys(f.s.by) : f.of.flatMap(namesIn))];

const reads = (s: Sum, x: string): number => s.by[x] ?? 0;
const without = (s: Sum, x: string): Sum => ({ k: s.k, by: Object.fromEntries(Object.entries(s.by).filter(([y]) => y !== x)) });

/** Of those that bound the same sum, the closest alone. */
function closest(cs: readonly Comparison[]): Comparison[] {
  const out = new Map<string, Comparison>();
  for (const c of cs) {
    const most = Math.max(0, ...Object.values(c.s.by).map(Math.abs));
    // By a power of two, so that no digit is lost.
    const s = most === 0 ? c.s : times(c.s, 2 ** -Math.floor(Math.log2(most)));
    const key = `${c.op === '='} ${Object.entries(s.by).sort(([a], [b]) => (a < b ? -1 : 1)).map(([x, n]) => `${x} ${n}`).join(' ')}`;
    const had = c.op === '=' ? undefined : out.get(key);
    if (c.op === '=') out.set(`${key} ${s.k}`, { ...c, s });
    else if (had === undefined || s.k > had.s.k || (s.k === had.s.k && c.op === '<')) out.set(key, { ...c, s });
  }
  return [...out.values()];
}

function solve(given: readonly Comparison[]): Point | undefined {
  const cs = closest(given);
  const left = cs.filter((c) => Object.keys(c.s.by).length > 0);
  for (const { op, s: { k } } of cs.filter((c) => !left.includes(c))) if (!(op === '<' ? k < 0 : op === '<=' ? k <= 0 : k === 0)) return undefined;
  if (left.length === 0) return {};
  const at = (s: Sum, p: Point): number => Object.entries(s.by).reduce((sum, [x, n]) => sum + n * (p[x] ??= 0), s.k);
  const same = left.find((c) => c.op === '=');
  if (same !== undefined) {
    const [x, a] = Object.entries(same.s.by).reduce((best, e) => (Math.abs(e[1]) < Math.abs(best[1]) ? e : best));
    const rest = without(same.s, x);
    const p = solve(left.filter((c) => c !== same).map((c) => (reads(c.s, x) === 0 ? c : { ...c, s: plus(times(without(c.s, x), Math.abs(a)), rest, -reads(c.s, x) * Math.sign(a)) })));
    if (p !== undefined) p[x] = -at(rest, p) / a;
    return p;
  }
  const pairs = (x: string): number => left.filter((c) => reads(c.s, x) < 0).length * left.filter((c) => reads(c.s, x) > 0).length;
  const x = [...new Set(left.flatMap((c) => Object.keys(c.s.by)))].reduce((best, y) => (pairs(y) < pairs(best) ? y : best));
  const [lows, highs] = [left.filter((c) => reads(c.s, x) < 0), left.filter((c) => reads(c.s, x) > 0)];
  const p = solve([
    ...left.filter((c) => reads(c.s, x) === 0),
    ...lows.flatMap((l) => highs.map((h): Comparison => ({ t: 'is', op: l.op === '<' || h.op === '<' ? '<' : '<=', s: plus(times(without(h.s, x), -reads(l.s, x)), without(l.s, x), reads(h.s, x)) }))),
  ]);
  if (p === undefined) return undefined;
  const ends = (of: readonly Comparison[]): number[] => of.map((c) => -at(without(c.s, x), p) / reads(c.s, x));
  const [low, high] = [Math.max(...ends(lows)), Math.min(...ends(highs))];
  p[x] = Number.isFinite(low) && Number.isFinite(high) ? (low + high) / 2 : Number.isFinite(low) ? low + 1 : Number.isFinite(high) ? high - 1 : 0;
  return p;
}

/** A point at which all of `facts` hold; `undefined` where there is none. */
export function pointAt(facts: readonly Formula[]): Point | undefined {
  const held: Comparison[] = [];
  const either: (readonly Formula[])[] = [];
  const todo = [...facts];
  for (let f = todo.pop(); f !== undefined; f = todo.pop()) {
    if (f.t === 'is') held.push(f);
    else if (f.t === 'all') todo.push(...f.of);
    else either.push(f.of);
  }
  const [first, ...rest] = either.sort((a, b) => a.length - b.length);
  if (first === undefined) return solve(held);
  for (const one of first) {
    if (rest.length > 0 && pointAt([...held, one]) === undefined) continue;
    const p = pointAt([...held, one, ...rest.map((of) => any(...of))]);
    if (p !== undefined) return p;
  }
  return undefined;
}

/**
 * The same with quotients among the values. Where one divides by 0 it has no value: `loosely`, it is then taken for any, and else
 * nothing that reads it holds.
 */
export function pointWith(facts: readonly Formula[], quotients: readonly Quotient[], loosely: boolean): Point | undefined {
  const [first, ...others] = quotients;
  if (first === undefined) return pointAt(facts);
  const { q, over, by } = first;
  const put = (f: Formula, how: (c: Comparison) => Formula): Formula => (f.t !== 'is' ? { t: f.t, of: f.of.map((g) => put(g, how)) } : q in f.s.by ? how(f) : f);
  for (const sign of [1, -1, 0]) {
    const facing = facts.map((f) =>
      put(f, (c) => {
        if (Object.keys(c.s.by).length > 1) throw new Error(`${q} is read beside another value`);
        if (sign === 0) return loosely ? c : any();
        const s = plus(times(over, reads(c.s, q)), by, c.s.k);
        return { ...c, s: sign < 0 && c.op !== '=' ? times(s, -1) : s };
      }),
    );
    const p = pointWith([...facing, is(by, sign > 0 ? '>' : sign < 0 ? '<' : '==', num(0))], others, loosely);
    if (p !== undefined) return p;
  }
  return undefined;
}
