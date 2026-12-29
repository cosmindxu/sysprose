/**
 * Flat state machines with long ways and exact numbers, drawn from a seed, and which of their states are ever entered.
 *
 * Chains and loops without an event of up to some hundred steps, counters in decimals and thirds and beside a value of another size,
 * guards at the very value a counter comes to. Numbers are ratios of whole numbers here (KerML 9.3.2: a Rational is exact), and a step
 * without an event comes before the next event (run to completion). Where such steps go round for ever nothing says whether an event is
 * ever taken: what only that leads to is in `perhaps`.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** A ratio, its second part above 0. */
type Q = readonly [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => { let [x, y] = [a < 0n ? -a : a, b]; while (y !== 0n) [x, y] = [y, x % y]; return x === 0n ? 1n : x; };
const q = (n: bigint, d: bigint): Q => { const g = gcd(n, d); return [n / g, d / g]; };
const plus = (a: Q, b: Q): Q => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const cmp = (a: Q, b: Q): number => { const x = a[0] * b[1] - b[0] * a[1]; return x < 0n ? -1 : x > 0n ? 1 : 0; };

/** A step of a counter as it is written, and what it is. */
const STEPS: readonly { text: string; by: Q }[] = [
  { text: '1', by: [1n, 1n] }, { text: '0.1', by: [1n, 10n] }, { text: '0.25', by: [1n, 4n] }, { text: '0.7', by: [7n, 10n] }, { text: '1 / 3', by: [1n, 3n] }, { text: '0.001', by: [1n, 1000n] },
];
const BIG: readonly { text: string; is: Q }[] = [{ text: '0', is: [0n, 1n] }, { text: '100000000000000000.0', is: [10n ** 17n, 1n] }, { text: '1000000.0', is: [10n ** 6n, 1n] }];
type Op = '==' | '<' | '>=' | '>';
const holds = (op: Op, c: number): boolean => (op === '==' ? c === 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : c >= 0);

interface Way { from: number; to: number; event?: string; guard?: { op: Op; text: string; is: Q }; add?: { text: string; by: Q }; reset?: boolean }
export interface LongRun { text: string; /** Entered on some run. */ entered: Set<string>; /** Entered on some run, or on one that takes an event in a round without end. */ perhaps: Set<string>; /** The most steps without an event one after the other. */ longest: number }

export function drawLongRun(seed: number): LongRun | undefined {
  const d = new Draw(seed);
  const n = 4 + Math.floor(d.next() * 4);
  const chain = d.chance(0.35) ? 40 + Math.floor(d.next() * 120) : 0;
  const inc = d.of(STEPS);
  const start = d.chance(0.25) ? d.of(BIG) : BIG[0]!;
  const rounds = d.chance(0.5) ? 1 + Math.floor(d.next() * 12) : 50 + Math.floor(d.next() * 200);
  const at = (k: number): Q => plus(start.is, q(inc.by[0] * BigInt(k), inc.by[1]));
  const written = (k: number): string => (start.text === '0' ? '' : `${start.text} + `) + `${k} * (${inc.text})`;
  const ways: Way[] = [];
  // The counter goes round one state, without an event or with one.
  const loop = Math.floor(d.next() * n);
  ways.push({ from: loop, to: loop, ...(d.chance(0.25) ? { event: 'e1' } : {}), guard: { op: '<', text: written(rounds), is: at(rounds) }, add: { text: inc.text, by: inc.by } });
  for (let i = 0; i < n + 2; i++) {
    const [from, to] = [Math.floor(d.next() * n), Math.floor(d.next() * n)];
    const w: Way = { from, to };
    if (d.chance(0.6)) w.event = d.of(['e1', 'e2']);
    if (d.chance(0.55)) { const k = d.of([rounds, rounds, rounds - 1, rounds + 1, 0]); w.guard = { op: d.of(['==', '>=', '>', '<'] as const), text: written(k), is: at(k) }; }
    if (d.chance(0.1)) w.reset = true;
    ways.push(w);
  }
  const name = (s: number): string => `s${s}`;
  const names = Array.from({ length: n + chain }, (_, i) => name(i));
  // A chain that leads from one of the states to another, a step after the other.
  if (chain > 0) {
    const [a, b] = [Math.floor(d.next() * n), Math.floor(d.next() * n)];
    const via = Array.from({ length: chain }, (_, i) => n + i);
    [a, ...via].forEach((s, i) => ways.push({ from: s, to: via[i] ?? b, ...(i === 0 ? { event: 'e2' } : {}) }));
  }
  const lines = ways.map((w, i) => `transition t${i} first ${name(w.from)}${w.event === undefined ? '' : ` accept ${w.event}`}${w.guard === undefined ? '' : ` if x ${w.guard.op} ${w.guard.text}`}${w.reset ? ` do assign x := ${start.text}` : w.add === undefined ? '' : ` do assign x := x + ${w.add.text}`} then ${name(w.to)};`);
  const text = `item def e1; item def e2;\npart h { attribute x : Rational := ${start.text}; exhibit state st { entry; then s0; ${names.map((s) => `state ${s};`).join(' ')}\n${lines.join('\n')} } }`;

  interface At { s: number; x: Q }
  const key = (c: At): string => `${c.s}|${c.x[0]}/${c.x[1]}`;
  const next = (c: At, event: string | undefined): At[] => ways.filter((w) => w.from === c.s && w.event === event && (w.guard === undefined || holds(w.guard.op, cmp(c.x, w.guard.is)))).map((w) => ({ s: w.to, x: w.reset ? start.is : w.add === undefined ? c.x : plus(c.x, w.add.by) }));
  const CAP = 6000;
  const walk = (inARound: ReadonlySet<string>): Map<string, At> | undefined => {
    const seen = new Map<string, At>();
    for (const queue: At[] = [{ s: 0, x: start.is }]; queue.length > 0; ) {
      const c = queue.pop()!;
      if (seen.has(key(c))) continue;
      if (seen.size > CAP) return undefined;
      seen.set(key(c), c);
      const due = next(c, undefined);
      queue.push(...due, ...(due.length === 0 || inARound.has(key(c)) ? [...next(c, 'e1'), ...next(c, 'e2')] : []));
    }
    return seen;
  };
  const plain = walk(new Set());
  if (plain === undefined) return undefined;
  /** Those that steps without an event lead back to, or into such a round, and the longest way to where they rest. */
  const rounding = (of: ReadonlyMap<string, At>): { round: Set<string>; longest: number } => {
    const left = new Map([...of].map(([k, c]) => [k, next(c, undefined).map(key)]));
    const far = new Map<string, number>();
    for (let more = true; more; ) {
      more = false;
      for (const [k, to] of left) if (to.every((t) => far.has(t))) far.set(k, to.length === 0 ? 0 : 1 + Math.max(...to.map((t) => far.get(t)!))), left.delete(k), (more = true);
    }
    return { round: new Set(left.keys()), longest: Math.max(0, ...far.values()) };
  };
  const { round: first, longest } = rounding(plain);
  let round = first;
  let all = plain;
  for (let size = -1; size !== all.size; ) {
    size = all.size;
    const wider = walk(round);
    if (wider === undefined) return undefined;
    all = wider;
    round = rounding(all).round;
  }
  const of = (m: ReadonlyMap<string, At>): Set<string> => new Set([...m.values()].map((c) => name(c.s)));
  return { text, entered: of(plain), perhaps: of(all), longest };
}
