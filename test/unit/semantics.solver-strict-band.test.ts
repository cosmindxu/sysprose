/**
 * `solveFeasible`: a point at which a STRICT limit holds by the tolerance alone is no witness of a design, for a limit that is not
 * linear as much as for a linear one. The search moves a freedom toward the bound and stops within the solve's tolerance of it;
 * whether the points just inside exist is another question, answered for linear limits by whether the limits can hold at all
 * (`holdsAtPlaces`), and here for any other by a second search for a point at which every strict limit holds by more than the band.
 */
import { describe, expect, it } from 'vitest';
import { resolveFullName } from '@semantics/bind';
import { checkConstraintsNumeric, solveFeasible } from '@semantics/index';
import { loadModelText } from '@text/load';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;

/** `part def D` with `x`, `y` and the asserted constraints given, beside one part of it: the search moves x and y. */
const model = (...constraints: string[]): string =>
  `part def D { attribute x : Real; attribute y : Real; ${constraints.map((c) => `assert constraint { ${c} }`).join(' ')} } part d : D;`;

/** The answer of `solveFeasible`, with the numbers it stopped at. */
const read = async (constraints: string[]) => {
  const m = await load(model(...constraints));
  const r = solveFeasible(m);
  const x = resolveFullName(m, 'P::d::x', null)!;
  const y = resolveFullName(m, 'P::d::y', null)!;
  return { m, r, x: r.values.get(x.id)!, y: r.values.get(y.id)!, rows: checkConstraintsNumeric(m) };
};

describe('solveFeasible — a strict limit that holds by the tolerance alone', () => {
  it('is undecided where two limits on a square exclude each other', async () => {
    const { r, x, rows } = await read(['x * x > 25.0', 'x * x <= 25.0']);
    // No x meets both. The search stops at −5 to within 2e-11: the first holds there by 2e-9 and the second fails by as much.
    expect([r.feasible, r.decided]).toEqual([true, false]);
    expect(r.violations).toEqual([]);
    expect(r.unresolved).toEqual([]);
    expect(Math.abs(x * x - 25)).toBeLessThan(1e-6);
    // The numeric surface reads neither row either way, as it did before.
    expect(rows.map((row) => [row.raw, row.result])).toEqual([
      ['x * x > 25.0', 'unknown'],
      ['x * x <= 25.0', 'unknown'],
    ]);
  }, 60_000);

  // Each pair excludes every point. Linear ones are the reference: undecided there before this file was written.
  it.each([
    ['two strict limits on a square', ['x * x > 25.0', 'x * x < 25.0']],
    ['the strict one written second', ['x * x >= 25.0', 'x * x < 25.0']],
    ['a cube', ['x ** 3 > 27.0', 'x ** 3 <= 27.0']],
    ['the standard’s other power operator', ['x ^ 2 > 25.0', 'x ^ 2 <= 25.0']],
    ['a product of two freedoms', ['x * y > 25.0', 'x * y <= 25.0']],
    ['a quotient of two freedoms', ['x / y > 2.0', 'x / y <= 2.0']],
    ['a square and a sum', ['x * x + x > 30.0', 'x * x + x <= 30.0']],
    ['a square of a difference beside a point', ['(x - 5.0) * (x - 5.0) > 0.0', 'x >= 5.0', 'x <= 5.0']],
    ['a curved limit beside a linear one, strict and curved', ['x * x > 25.0', 'x >= 5.0', 'x <= 5.0']],
    ['a curved limit beside a linear one, strict and linear', ['x * x <= 25.0', 'x > 5.0']],
    ['a curved limit beside a linear one, the other way', ['x * x >= 25.0', 'x < 5.0', 'x >= 0.0']],
    ['an equation beside a strict limit', ['x * x == 25.0', 'x > 5.0']],
    ['a product bounded above on both factors', ['x * y > 25.0', 'x <= 5.0', 'y <= 5.0', 'x >= 0.0']],
    ['numbers at the scale of 1e-6', ['x * x > 1.0e-6', 'x * x <= 1.0e-6']],
    ['numbers at the scale of 1e12', ['x * x > 25.0e12', 'x * x <= 25.0e12']],
    ['a linear strict limit beside a curved one', ['x > 5.0', 'x * x <= 25.0']],
    ['a linear pair, the reference', ['x > 5.0', 'x <= 5.0']],
  ])('is undecided for %s', async (_name, constraints) => {
    const { r } = await read(constraints);
    expect(r.feasible && r.decided, JSON.stringify({ feasible: r.feasible, decided: r.decided })).toBe(false);
  }, 60_000);

  // A region narrower than the band is not told from none: the model has a design, and the answer stays open. Written down so the
  // cost of the rule is seen, not found later as a fault.
  it('finds a design that exists only within the band, where the point meets each limit as it is written', async () => {
    const { r, x } = await read(['x * x > 25.0', 'x * x <= 25.0000001']);
    expect([r.feasible, r.decided]).toEqual([true, true]);
    expect(x * x > 25 && x * x <= 25.0000001).toBe(true);
  }, 60_000);
});

describe('solveFeasible — a design that exists is found', () => {
  // The search stops within the tolerance of whichever strict limit bounds the region; the second search moves the point clear of
  // the band, and the answer stays a decided one. `holds` is what the model asks at the point found.
  const within = 1e-6;
  it.each([
    ['a square above a bound', ['x * x > 25.0', 'x > 0.0'], ({ x }: { x: number; y: number }) => x * x > 25 && x > 0],
    ['a square below a bound', ['x * x < 26.0', 'x >= 5.0'], ({ x }: { x: number; y: number }) => x * x < 26 && x >= 5 - within],
    ['a square between a strict and a non-strict limit', ['x * x > 25.0', 'x <= 6.0'], ({ x }: { x: number; y: number }) => x * x > 25 && x <= 6 + within],
    ['a cube at most a number, beside its root', ['x ** 3 <= 27.0', 'x >= 3.0'], ({ x }: { x: number; y: number }) => x ** 3 <= 27 + within && x >= 3 - within],
    ['a product of two freedoms', ['x * y > 25.0', 'x >= 10.0', 'y >= 10.0'], ({ x, y }: { x: number; y: number }) => x * y > 25 && x >= 10 - within && y >= 10 - within],
    ['a product on the limit', ['x * y <= 25.0', 'x >= 5.0', 'y >= 5.0'], ({ x, y }: { x: number; y: number }) => x * y <= 25 + within && x >= 5 - within && y >= 5 - within],
    ['an equation with two roots beside a limit that picks one', ['x * y == 25.0', 'x > 0.0', 'y > 0.0'], ({ x, y }: { x: number; y: number }) => Math.abs(x * y - 25) < within && x > 0 && y > 0],
    ['a square equal to a number, beside its root', ['x * x == 25.0', 'x >= 5.0'], ({ x }: { x: number; y: number }) => Math.abs(x * x - 25) < within && x >= 5 - within],
    ['a square equal to a number, above zero', ['x * x == 25.0', 'x > 0.0'], ({ x }: { x: number; y: number }) => Math.abs(x * x - 25) < within && x > 0],
    ['a linear strict limit beside a curved non-strict one', ['x * x <= 25.0', 'x > 4.0'], ({ x }: { x: number; y: number }) => x * x <= 25 + within && x > 4],
    ['a circle on the limit', ['x * x + y * y <= 25.0', 'x >= 3.0', 'y >= 4.0'], ({ x, y }: { x: number; y: number }) => x * x + y * y <= 25 + within && x >= 3 - within && y >= 4 - within],
    ['a circle beside a diameter', ['x * x + y * y <= 25.0', 'x >= 5.0'], ({ x, y }: { x: number; y: number }) => x * x + y * y <= 25 + within && x >= 5 - within],
    ['a sum strict beside a product', ['x + y > 10.0', 'x * y >= 0.0'], ({ x, y }: { x: number; y: number }) => x + y > 10 && x * y >= -within],
    ['two non-strict limits on a square, the one point', ['x * x >= 25.0', 'x * x <= 25.0'], ({ x }: { x: number; y: number }) => Math.abs(x * x - 25) < within],
    ['numbers at the scale of 1e12', ['x * x >= 25.0e12', 'x * x <= 25.0e12'], ({ x }: { x: number; y: number }) => Math.abs(x * x - 25.0e12) < 1e-3],
    ['a linear pair on one point, the reference', ['x >= 5.0', 'x <= 5.0'], ({ x }: { x: number; y: number }) => Math.abs(x - 5) < within],
  ])('finds a point of %s', async (_name, constraints, holds) => {
    const { r, x, y } = await read(constraints);
    expect([r.feasible, r.decided, r.violations, r.unresolved], JSON.stringify({ x, y })).toEqual([true, true, [], []]);
    expect(holds({ x, y }), `x = ${x}, y = ${y}`).toBe(true);
  }, 60_000);
});

describe('solveFeasible — a design that is there is found, however small its numbers or far the first point', () => {
  const answer = async (body: string) => {
    const r = solveFeasible(await load(body));
    return [r.feasible, r.decided];
  };
  it.each([
    ['a square below a millionth', ['x * x < 0.000001', 'x > 0.0001']],
    ['one below a tenth of that', ['x * x < 0.0000001', 'x > 0.0']],
    ['a product of a small factor', ['x * y * y > 0.0000002', 'y <= 5.0', 'x > 0.0', 'x <= 0.0000001']],
    ['a product with a lower limit and a positive factor', ['x * y >= 20.0', 'y > 0.0']],
    ['with limits on both', ['x * y > 100.0', 'x <= 12.0', 'y <= 10.0', 'y > 0.0']],
    ['the same, met at its limit', ['x * y >= 100.0', 'x <= 12.0', 'y <= 10.0', 'y > 0.0']],
  ])('%s', async (_, constraints) => {
    expect(await answer(model(...constraints))).toEqual([true, true]);
  }, 60_000);

  it('in a unit', async () => {
    const body = 'private import ISQ::*; private import SI::*; part p { attribute d : LengthValue; assert constraint { d * d < 0.000001 [m^2] } assert constraint { d > 0.0001 [m] } }';
    expect(await answer(body)).toEqual([true, true]);
  }, 60_000);

  it.each([
    ['small squares that exclude each other', ['x * x > 0.000001', 'x * x <= 0.000001']],
    ['small factors whose product is too small', ['x * y > 0.0001', 'x > 0.0', 'x < 0.001', 'y > 0.0', 'y < 0.001']],
    ['a product too large for its factors', ['x * y > 121.0', 'x <= 12.0', 'y <= 10.0', 'y > 0.0', 'x > 0.0']],
  ])('and none is made up: %s', async (_, constraints) => {
    const r = await answer(model(...constraints));
    expect(r[0] && r[1]).toBe(false);
  }, 60_000);
});
