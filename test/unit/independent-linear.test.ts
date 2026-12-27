/** ../support/independent/linear decides what random models are held to: here it is held to a plain search over a grid. */
import { describe, expect, it } from 'vitest';
import { Draw } from '../support/independent/draw';
import { mayHold, not, possible, range, rangeOf, type Claim, type Op, type Relation, type Sum } from '../support/independent/linear';

const OPS: readonly Op[] = ['<', '<=', '==', '>=', '>'];
const rel = (left: Sum, op: Op, right: Sum | number): Relation => ({ left, op, right: typeof right === 'number' ? { '': right } : right });
const at = (s: Sum, p: Readonly<Record<string, number>>): number => Object.entries(s).reduce((t, [k, n]) => t + n * (k === '' ? 1 : p[k]!), 0);
function holds(c: Claim, p: Readonly<Record<string, number>>): boolean {
  if ('all' in c) return c.all.every((x) => holds(x, p));
  if ('any' in c) return c.any.some((x) => holds(x, p));
  const [l, r] = [at(c.left, p), at(c.right, p)];
  return c.op === '<' ? l < r : c.op === '<=' ? l <= r : c.op === '==' ? l === r : c.op === '>=' ? l >= r : l > r;
}

describe('linear relations, one unknown taken out after another', () => {
  it('says whether all can hold, strictly or not', () => {
    expect(possible([rel({ a: 1 }, '<=', 4), rel({ a: 1 }, '>=', 4)])).toBe(true);
    expect(possible([rel({ a: 1 }, '<=', 4), rel({ a: 1 }, '>', 4)])).toBe(false);
    expect(possible([rel({ a: 1, b: 1 }, '<=', 4), rel({ a: 1 }, '>=', 3), rel({ b: 2 }, '>=', 2.5)])).toBe(false);
    expect(possible([rel({ a: 1 }, '==', { b: 2, '': 1 }), rel({ a: 1 }, '<', { b: 1 }), rel({ b: 1 }, '>=', -1)])).toBe(false);
    expect(possible([rel({ '': 1 }, '==', 1)])).toBe(true);
    expect(possible([rel({ '': 1 }, '<', 1)])).toBe(false);
  });

  it('says between which ends an unknown lies, and whether it may be the end itself', () => {
    expect(range('a', [rel({ a: 1, b: 1 }, '<=', 4), rel({ b: 2 }, '>', 1)])).toEqual({ high: { at: 3.5, taken: false } });
    expect(range('a', [rel({ a: 1 }, '==', { b: 2 }), rel({ b: 1 }, '>=', 1), rel({ b: 1 }, '<=', 2.5)])).toEqual({ low: { at: 2, taken: true }, high: { at: 5, taken: true } });
    expect(range('a', [rel({ a: 1 }, '==', 3)])).toEqual({ low: { at: 3, taken: true }, high: { at: 3, taken: true } });
    expect(range('a', [rel({ a: 1 }, '<', 3), rel({ a: 1 }, '>', 3)])).toBeUndefined();
    expect(rangeOf('a', { any: [rel({ a: 1 }, '<', 3), { all: [rel({ a: 1 }, '<=', 3), rel({ b: 1 }, '>', 0)] }] })).toEqual({ high: { at: 3, taken: true } });
  });

  it('agrees with a search over a grid, on drawn relations', () => {
    const d = new Draw(20261227);
    const drawn = (): Relation => {
      const some = ['a', 'b', 'c'].filter(() => d.chance(0.6));
      return rel(Object.fromEntries((some.length > 0 ? some : ['a']).map((k) => [k, d.of([-2, -1, 1, 1, 2])])), d.of(OPS), d.upTo(9) - 2);
    };
    const seen = { possible: 0, impossible: 0, ends: 0 };
    for (let n = 0; n < 250; n++) {
      const one = (): Claim => (d.chance(0.25) ? { any: [drawn(), { all: [drawn(), drawn()] }] } : drawn());
      const claim: Claim = { all: Array.from({ length: 2 + d.upTo(4) }, one) };
      const lies = rangeOf('a', claim);
      expect(lies !== undefined).toBe(mayHold(claim));
      const otherwise = not(claim);
      let [met, low, high] = [false, Infinity, -Infinity];
      for (let a = -6; a <= 12; a += 0.5) for (let b = -6; b <= 12; b++) for (let c = -6; c <= 12; c++) {
        const p = { a, b, c };
        const is = holds(claim, p);
        if (holds(otherwise, p) === is) expect.fail(`both or neither at ${JSON.stringify(p)}: ${JSON.stringify(claim)}`);
        if (is) { met = true; low = Math.min(low, a); high = Math.max(high, a); }
      }
      // a point of the grid shows that they can hold; none of it shows nothing by itself
      if (met) {
        seen.possible++;
        expect(lies, JSON.stringify(claim)).toBeDefined();
        for (const [end, found, sign] of [[lies!.low, low, -1], [lies!.high, high, 1]] as const) {
          if (end === undefined) continue;
          seen.ends++;
          const [most, inside, outside] = [end.at * sign, Math.floor(end.at * sign * 4) / 4, Math.ceil(end.at * sign * 4) / 4];
          expect(found * sign, JSON.stringify(claim)).toBeLessThanOrEqual(most);
          // it is an end: what is beyond it is not met, and what is as near to it as a quarter is
          expect(mayHold({ all: [claim, rel({ a: sign }, outside === most && !end.taken ? '>=' : '>', outside)] }), JSON.stringify(claim)).toBe(false);
          expect(mayHold({ all: [claim, rel({ a: sign }, '>=', inside === most && !end.taken ? inside - 0.25 : inside)] }), JSON.stringify(claim)).toBe(true);
        }
      } else if (lies === undefined) seen.impossible++;
    }
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(25);
  }, 60_000);
});
