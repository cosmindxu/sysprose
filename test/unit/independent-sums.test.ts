/** ../support/independent/system-formulas decides what random components and systems are held to: here it is held to a plain search over a grid. */
import { expect, it } from 'vitest';
import { admissible, counterexample, drawPromises } from '../support/independent/component-promises';
import { drawDeep } from '../support/independent/deep-promises';
import { Draw } from '../support/independent/draw';
import { all, any, is, not, num, plus, pointAt, val, type Formula, type Op, type Point } from '../support/independent/system-formulas';

/** `off`: how far a point may be out by rounding, for one may be at a third. */
const holds = (f: Formula, p: Point, off = 0): boolean => {
  if (f.t !== 'is') return f.t === 'all' ? f.of.every((x) => holds(x, p, off)) : f.of.some((x) => holds(x, p, off));
  const s = Object.entries(f.s.by).reduce((sum, [x, n]) => sum + n * (p[x] ?? 0), f.s.k);
  return f.op === '<' ? s < off : f.op === '<=' ? s <= off : Math.abs(s) <= off;
};

it('finds a value between two bounds that lie closer than a quarter', () => {
  // y < 0 is promised, and 2y + 1 <= 0.5 is owed: only between -0.25 and 0 is one kept and the other broken.
  const p = pointAt([is(val('y'), '<', num(0)), not(is(plus(val('y', 2), num(1)), '<=', num(0.5)))]);
  expect(p!.y).toBeGreaterThan(-0.25);
  expect(p!.y).toBeLessThan(0);
  expect(pointAt([is(val('y'), '<', num(-0.25)), not(is(plus(val('y', 2), num(1)), '<=', num(0.5)))])).toBeUndefined();
  // And the component of seed 24163, without what Sub0 promises.
  const c = drawPromises(24163);
  expect(counterexample({ ...c, values: {}, promises: c.promises.slice(1) }, true)).toBeDefined();
  expect(admissible(c, true)).toBe(true);
});

it('works out by hand-checked systems which promises, broken together, break what is owed', () => {
  // c.y > 2 and c.y >= 3, j.y = c.y, 2 * e1.y >= 2, and j.y + e1.y >= 4 is owed: 2.5 + 1 is too little, so the second alone breaks it.
  expect(drawDeep(27029).ask('Top', 'S')!.map((t) => t.cutSets.map((s) => s.join()).sort())).toEqual(Array.from({ length: 2 }, () => ['mr on m', 'p2 on c']));
  // k.y = c.y = j.y, with c outside of m: what k may not be, j may not be either.
  expect(drawDeep(27085).ask('mr', 'S::m')!.map((t) => t.cutSets)).toEqual([[['p4 on m.j', 'p4 on m.k']]]);
});

it('gives a point where all holds, and none only where a grid has none either', () => {
  const d = new Draw(20261228);
  const one = (): Formula => is(plus(val('y', d.of([1, 1, 2, -1, 0.5])), val('u', d.of([0, 0, 1, -1]))), d.of<Op>(['<', '<=', '>', '>=', '==']), num(d.of([-1, 0, 0.5, 1, 2, 2.5])));
  const formula = (): Formula => (d.chance(0.4) ? (d.chance(0.5) ? all : any)(one(), d.chance(0.5) ? not(one()) : one()) : one());
  const grid = Array.from({ length: 81 }, (_, i) => (i - 40) / 8);
  const seen = { some: 0, none: 0 };
  for (let i = 0; i < 400; i += 1) {
    const facts = [formula(), formula(), formula()];
    const p = pointAt(facts);
    if (p === undefined) {
      expect(grid.some((y) => grid.some((u) => facts.every((f) => holds(f, { y, u })))), JSON.stringify(facts)).toBe(false);
      seen.none += 1;
    } else {
      expect(facts.every((f) => holds(f, p, 1e-9)), JSON.stringify([facts, p])).toBe(true);
      seen.some += 1;
    }
  }
  expect(seen.none).toBeGreaterThan(50);
  expect(seen.some).toBeGreaterThan(50);
});
