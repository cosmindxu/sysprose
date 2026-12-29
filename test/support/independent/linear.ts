/**
 * Linear relations between unknown real numbers, decided exactly: can they all hold, and between which ends does one of the
 * unknowns lie where they do.
 *
 * One unknown after another is taken out, as Fourier and Motzkin do it: what is at least one sum and at most another leaves the
 * first at most the second, and what equals a sum is that sum. No solver, no search and no rounding: whole numbers throughout.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */

export type Op = '<' | '<=' | '==' | '>=' | '>';
/** How often each unknown is in it, and under '' the number beside them; all of them multiples of a half. */
export type Sum = Readonly<Record<string, number>>;
export interface Relation { left: Sum; op: Op; right: Sum }

/** Each unknown so often, and `plus`: below nought, at most nought, or nought. */
interface Row { by: ReadonlyMap<string, bigint>; plus: bigint; is: '<' | '<=' | '==' }

export const plus = (...sums: readonly Sum[]): Sum => {
  const out: Record<string, number> = {};
  for (const s of sums) for (const [k, n] of Object.entries(s)) out[k] = (out[k] ?? 0) + n;
  return out;
};
export const times = (f: number, s: Sum): Sum => Object.fromEntries(Object.entries(s).map(([k, n]) => [k, n * f]));

function rowOf({ left, op, right }: Relation): Row {
  const turned = op === '>' || op === '>=';
  const by = new Map<string, bigint>();
  let rest = 0n;
  for (const [k, n] of Object.entries(plus(times(turned ? -1 : 1, left), times(turned ? 1 : -1, right)))) {
    if (!Number.isInteger(n * 4)) throw new Error(`${n} is no quarter`);
    if (k === '') rest = BigInt(n * 4); else if (n !== 0) by.set(k, BigInt(n * 4));
  }
  return { by, plus: rest, is: op === '==' ? '==' : op === '<' || op === '>' ? '<' : '<=' };
}

/** `a` so many times and `b` so many times. */
function both(a: Row, m: bigint, b: Row, n: bigint, is: Row['is']): Row {
  const by = new Map<string, bigint>();
  for (const [k, v] of a.by) by.set(k, v * m);
  for (const [k, v] of b.by) { const s = (by.get(k) ?? 0n) + v * n; if (s === 0n) by.delete(k); else by.set(k, s); }
  return { by, plus: a.plus * m + b.plus * n, is };
}

const size = (n: bigint): bigint => (n < 0n ? -n : n);
/** The same relation once, however often it is there. */
function once(rows: readonly Row[]): Row[] {
  const seen = new Map<string, Row>();
  for (const r of rows) {
    let g = size(r.plus);
    for (const v of r.by.values()) { let [a, b] = [g, size(v)]; while (b !== 0n) [a, b] = [b, a % b]; g = a; }
    if (g === 0n) g = 1n;
    const row: Row = { by: new Map([...r.by].map(([k, v]) => [k, v / g])), plus: r.plus / g, is: r.is };
    seen.set(`${[...row.by].map(([k, v]) => `${k}*${v}`).sort().join(' ')} ${row.plus} ${row.is}`, row);
  }
  return [...seen.values()];
}

/** What the rows say of the others where nothing is said of `x`. */
function without(x: string, rows: readonly Row[]): Row[] {
  const its = rows.filter((r) => r.by.has(x));
  const rest = rows.filter((r) => !r.by.has(x));
  const equal = its.find((r) => r.is === '==');
  if (equal !== undefined) {
    const c = equal.by.get(x)!;
    return once([...rest, ...its.filter((r) => r !== equal).map((r) => both(r, size(c), equal, c > 0n ? -r.by.get(x)! : r.by.get(x)!, r.is))]);
  }
  const [low, high] = [its.filter((r) => r.by.get(x)! < 0n), its.filter((r) => r.by.get(x)! > 0n)];
  return once([...rest, ...low.flatMap((l) => high.map((h) => both(l, h.by.get(x)!, h, -l.by.get(x)!, l.is === '<' || h.is === '<' ? '<' : '<=')))]);
}

function only(kept: string | undefined, all: readonly Relation[]): Row[] {
  let rows = once(all.map(rowOf));
  for (;;) {
    const left = [...new Set(rows.flatMap((r) => [...r.by.keys()]))].filter((k) => k !== kept);
    if (left.length === 0) return rows;
    // the one that leaves the fewest behind
    const cost = (x: string): number => { const n = rows.filter((r) => r.by.has(x)); return n.some((r) => r.is === '==') ? 0 : n.filter((r) => r.by.get(x)! < 0n).length * n.filter((r) => r.by.get(x)! > 0n).length; };
    rows = without(left.reduce((a, b) => (cost(b) < cost(a) ? b : a)), rows);
  }
}

/** Is there a point where all of them hold? */
export const possible = (all: readonly Relation[]): boolean => only(undefined, all).every((r) => (r.is === '==' ? r.plus === 0n : r.is === '<' ? r.plus < 0n : r.plus <= 0n));

/** An end of what a number may be, and whether it may be that itself. */
export interface End { at: number; taken: boolean }
/** Where `of` lies wherever all of them hold, with no end on a side that has none; `undefined` where they cannot all hold. */
export function range(of: string, all: readonly Relation[]): { low?: End; high?: End } | undefined {
  if (!possible(all)) return undefined;
  const out: { low?: End; high?: End } = {};
  for (const r of only(of, all)) {
    const c = r.by.get(of);
    if (c === undefined) continue;
    const end: End = { at: Number(-r.plus) / Number(c), taken: r.is !== '<' };
    if ((c > 0n || r.is === '==') && (out.high === undefined || end.at < out.high.at || (end.at === out.high.at && !end.taken))) out.high = end;
    if ((c < 0n || r.is === '==') && (out.low === undefined || end.at > out.low.at || (end.at === out.low.at && !end.taken))) out.low = end;
  }
  return out;
}

const TURNED: Record<Op, readonly Op[]> = { '<': ['>='], '<=': ['>'], '==': ['<', '>'], '>=': ['<'], '>': ['<='] };
/** What holds where it does not: one of these. */
export const otherwise = (r: Relation): Relation[] => TURNED[r.op].map((op) => ({ ...r, op }));

/** All of its relations, or one of its ways, each such a thing again. */
export type Claim = Relation | { all: readonly Claim[] } | { any: readonly Claim[] };
export const not = (c: Claim): Claim => ('op' in c ? { any: otherwise(c) } : 'all' in c ? { any: c.all.map(not) } : { all: c.any.map(not) });

/** Each way a claim can hold, as the relations that hold then; one that cannot is left out. */
export function ways(c: Claim, beside: readonly Relation[] = []): Relation[][] {
  if ('op' in c) return possible([...beside, c]) ? [[...beside, c]] : [];
  if ('any' in c) return c.any.flatMap((one) => ways(one, beside));
  return c.all.reduce<Relation[][]>((some, one) => some.flatMap((w) => ways(one, w)), possible(beside) ? [[...beside]] : []);
}
export const mayHold = (c: Claim): boolean => ways(c).length > 0;

/** Where `of` lies wherever the claim holds. */
export function rangeOf(of: string, c: Claim): { low?: End; high?: End } | undefined {
  const all = ways(c).map((w) => range(of, w)!);
  if (all.length === 0) return undefined;
  const far = (ends: readonly (End | undefined)[], sign: 1 | -1): End | undefined =>
    ends.reduce((a, b) => (a === undefined || b === undefined ? undefined : b.at * sign > a.at * sign || (b.at === a.at && b.taken) ? b : a));
  const [low, high] = [far(all.map((r) => r.low), -1), far(all.map((r) => r.high), 1)];
  return { ...(low && { low }), ...(high && { high }) };
}
