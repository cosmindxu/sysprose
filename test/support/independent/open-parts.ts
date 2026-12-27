/**
 * Two or three parts of one kind, each with an amount of its own, under limits on each and on their sum: what follows of them
 * where the value the model states of the kind is left open, or a design may give another.
 *
 * Written from the standard alone. A `default` is the value of a feature that is given no other (KerML 7.4.11), and `W[3]` says
 * how many parts there are, not that they are alike (KerML 7.3.2). So with that value left open there are n amounts, each from
 * `low` to `high` and together from `least` to `most`:
 *  - the greatest of them is at most `high`, and at most what `most` leaves it beside the least the others can be;
 *  - the least of them is at least `low`, and at least what `least` asks of it beside the most the others can be;
 *  - their sum is from `n * low` or `least` to `n * high` or `most`.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';

interface Limits { low: number; high: number; least: number; most: number }
interface Limit { of: 'each' | 'sum'; op: '<=' | '>='; at: number }
export interface Range { min: number; max: number }

/** What is asked of the parts, and the answer. */
export interface OpenParts {
  text: string;
  /** Loaded with others of its group: the parts of one name, or each of a name of its own. */
  group: 'one name' | 'names';
  /** Does every design within the facts keep the claim? */
  follows: boolean;
  /** Does some design keep both? */
  together: boolean;
  /** The amount of a part, by the name it has, and the attribute that is their sum, each with its ends within the facts. */
  ends: { of: string; range: Range }[];
}

const NONE: Limits = { low: -Infinity, high: Infinity, least: -Infinity, most: Infinity };
const within = (l: Limits, { of, op, at }: Limit): Limits =>
  of === 'each' ? (op === '<=' ? { ...l, high: Math.min(l.high, at) } : { ...l, low: Math.max(l.low, at) }) : op === '<=' ? { ...l, most: Math.min(l.most, at) } : { ...l, least: Math.max(l.least, at) };
const canBe = (n: number, l: Limits): boolean => l.low <= l.high && l.least <= l.most && n * l.low <= l.most && n * l.high >= l.least;
const rangeOf = (n: number, l: Limits, of: Limit['of']): Range =>
  of === 'sum' ? { min: Math.max(l.least, n * l.low), max: Math.min(l.most, n * l.high) } : { min: Math.max(l.low, l.least - (n - 1) * l.high), max: Math.min(l.high, l.most - (n - 1) * l.low) };

const real = (v: number): string => (v < 0 ? `(${v.toFixed(1)})` : v.toFixed(1));

/** The model of `seed`. */
export function drawOpenParts(seed: number): OpenParts {
  const d = new Draw(seed);
  const half = (from: number, to: number): number => from + d.upTo(2 * (to - from) + 1) / 2;
  const n = 2 + d.upTo(2);
  // The facts lie around one design, so that there is one.
  const design = Array.from({ length: n }, () => half(0, 6));
  const sum = design.reduce((a, b) => a + b, 0);
  const facts = ([
    { of: 'each', op: '>=', at: Math.min(...design) - half(0, 2) },
    { of: 'each', op: '<=', at: Math.max(...design) + half(0, 2) },
    { of: 'sum', op: '<=', at: sum + half(0, 2) },
    { of: 'sum', op: '>=', at: sum - half(0, 2) },
  ] as const satisfies readonly Limit[]).filter(() => d.chance(0.6));
  const limits = facts.reduce(within, NONE);
  const asked = { of: d.of(['each', 'sum'] as const), op: d.of(['<=', '>='] as const) };
  const range = rangeOf(n, limits, asked.of);
  const end = asked.op === '<=' ? range.max : range.min;
  // At the end of what the facts leave, or a little beside it; what all of them would be if they were alike is a good guess that is wrong.
  const alike = asked.of === 'each' ? (asked.op === '<=' ? limits.most / n : limits.least / n) : NaN;
  const claim: Limit = { ...asked, at: Number.isFinite(alike) && Number.isInteger(alike * 2) && d.chance(0.5) ? alike : Number.isFinite(end) ? end + d.of([0, 0.5, -0.5]) : half(0, 12) };

  const oneName = d.chance(0.5);
  const names = Array.from({ length: n }, (_, i) => `w${i + 1}`);
  /** `limit` of the parts as they are named from `at`. */
  const says = ({ of, op, at }: Limit, from: string): string => {
    if (of === 'sum') return oneName ? `sum(${from}ws.m) ${op} ${real(at)}` : `sum((${names.map((w) => `${from}${w}.m`).join(', ')})) ${op} ${real(at)}`;
    return `${oneName ? `${from}ws` : `(${names.map((w) => from + w).join(', ')})`}->forAll {in w : W; w.m ${op} ${real(at)}}`;
  };
  /** The limits on the sum may be on the attribute that has it. */
  const ofTotal = d.chance(0.5);
  const list = (from: string, how: string): string => facts.map((f) => `${how} constraint { ${from === '' && f.of === 'sum' && ofTotal ? `t ${f.op} ${real(f.at)}` : says(f, from)} }`).join(' ');
  const parts = oneName ? `part ws : W[${n}];` : names.map((w) => `part ${w} : W;`).join(' ');
  const total = oneName ? 'sum(ws.m)' : `sum((${names.map((w) => `${w}.m`).join(', ')}))`;
  const text = [
    'private import NumericalFunctions::sum; private import ControlFunctions::forAll;',
    `part def W { attribute m : Real default = ${real(half(0, 6))}; }`,
    `part def Car { ${parts} attribute t : Real = ${total}; ${list('', 'assert')} constraint claim { ${says(claim, '')} } }`,
    // the same facts and the same claim, as what is required
    `part def Ax { ${parts} }`, 'part def Bus { part ax : Ax; }',
    `requirement def Facts { subject a : Ax; ${facts.length === 0 ? 'require constraint { 1.0 <= 2.0 }' : list('a.', 'require')} }`,
    `requirement def Claim { subject a : Ax; require constraint { ${says(claim, 'a.')} } }`,
    `requirement top { subject b : Bus; require constraint { ${says(claim, 'b.ax.')} } }`, 'requirement low : Facts;',
    'part bus : Bus { part :>> ax { satisfy low; } satisfy top; }',
  ].join('\n');
  return {
    text, group: oneName ? 'one name' : 'names',
    follows: claim.op === '<=' ? range.max <= claim.at : range.min >= claim.at,
    together: canBe(n, within(limits, claim)),
    ends: [...(oneName ? ['ws'] : names).map((w) => ({ of: `Car::${w}::m`, range: rangeOf(n, limits, 'each') })), { of: 'Car::t', range: rangeOf(n, limits, 'sum') }],
  };
}
