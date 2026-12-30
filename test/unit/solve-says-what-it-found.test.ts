/** `solveFeasible` and `optimize`: a constraint that holds is not called violated, and a point that is only the best found says so. */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '@api/sdk';
import { resolveFullName } from '@semantics/bind';
import { checkConstraintsNumeric, solveFeasible } from '@semantics/index';
import { loadModelText } from '@text/load';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;

describe('solveFeasible', () => {
  const W = 'part def W { attribute r : Real default 4.0; attribute g : Real = 5.0; } part car { part left : W; bind left.r = left.g; }';
  // In v no binding reaches w: r is 4 there, whatever another W is given.
  it.each([
    ['part v { part w : W; attribute z : Real; assert constraint k7 { z == w.r + 1.0 } constraint k5 { w.r <= 4.5 } constraint k8 { z <= 5.5 } }', true, 5],
    ['part v { part w : W; constraint k5 { w.r <= 4.5 } constraint k8 { w.r >= 4.5 } }', false, undefined],
  ])('reads a default in one part where a binding replaces it in another: %s', async (v, feasible, z) => {
    const m = await load(`${W} ${v}`);
    const r = solveFeasible(m);
    expect([r.feasible, r.decided]).toEqual([feasible, true]);
    expect(r.violations.map((x) => m.get(x.id)?.declaredName)).toEqual(feasible ? [] : ['k8']);
    expect(r.free).toEqual([]);
    const at = resolveFullName(m, 'P::v::z', null);
    expect(at && r.values.get(at.id)).toBe(z);
  }, 60_000);

  it('checks an assert against the default that stands in its part, and never puts the assert in its place', async () => {
    const m = await load(`part def E { attribute r : Real default 4.0; attribute g : Real default 6.0; }
      part def Car { part left : E; } part a : Car { bind left.r = left.g; }
      part w : E { assert constraint k { r == 6.0 } } part b : Car { assert constraint kb { left.r == 6.0 } }
      constraint c1 { w.r == 4.0 } constraint c2 { b.left.r == 4.0 }`);
    const said = Object.fromEntries(checkConstraintsNumeric(m).map((r) => [m.get(r.id)?.declaredName, r.result]));
    expect(said).toMatchObject({ k: 'violated', kb: 'violated', c1: 'satisfied', c2: 'satisfied' });
  }, 60_000);

  // The feature is spelled by its own name where a binding, or a redefinition without a value, stands beside its part.
  const E = 'part def E { attribute r : Real; attribute g : Real = 50.0; bind r = g; }';
  const says = async (text: string): Promise<Record<string, string>> => {
    const m = await load(text);
    return Object.fromEntries(checkConstraintsNumeric(m).flatMap((r) => { const n = m.get(r.id)?.declaredName; return n ? [[n, r.result]] : []; }));
  };
  it.each([
    ['part h { part a : E; part b : E; bind a.r = b.r; assert constraint { a.r == 5.0 } constraint c { a.r >= 50.0 } }'],
    ['part h { part a : E { attribute :>> r; } assert constraint { a.r == 5.0 } constraint c { a.r >= 50.0 } }'],
    ['part def Car { part left : E; attribute L : Real; bind left.r = L; } part h { part a : Car; attribute M : Real; bind a.left.r = M; assert constraint { M == 5.0 } constraint c { a.L >= 50.0 } }'],
  ])('takes no assert in the place of a value that the definition of a part binds: %s', async (h) => {
    expect((await says(`${E} ${h}`)).c).not.toBe('violated');
  }, 60_000);

  it('reads what the definition of a part binds of a feature that is bound from outside too', async () => {
    const h = 'part h { part a : E; part b : E; bind a.r = b.r; constraint c1 { a.r >= 50.0 } constraint c2 { b.r <= 10.0 } }';
    expect(await says(`${E} ${h}`)).toEqual({ c1: 'satisfied', c2: 'violated' });
  }, 60_000);

  it('does not call a constraint violated that the check says holds, beside one that cannot', async () => {
    const m = await load(`${W} part v { part w : W; assert constraint k4 { w.r == 6.0 } constraint k5 { w.r <= 4.5 } }`);
    const r = solveFeasible(m);
    expect(r.feasible).toBe(false);
    expect(r.violations.map((x) => m.get(x.id)?.declaredName)).not.toContain('k5');
  }, 60_000);
});

describe('optimize', () => {
  const run = async (body: string, of: string, free: string[], bounds?: [number, number], constraints = false, sense: 'min' | 'max' = 'min') => {
    const m = await load(`part def D { ${body} }`);
    const id = (n: string) => resolveFullName(m, `P::D::${n}`, null)!.id;
    const r = new ModelApi(m).optimize(id(of), free.map(id), { sense, constraints, ...(bounds ? { bounds: Object.fromEntries(free.map((f) => [id(f), bounds])) } : {}) });
    return { ...r, at: free.map((f) => r.best.get(id(f))!) };
  };

  it.each([
    ['x <= 3.0', 3, 21],
    ['x >= 8.0', 8, 16],
  ])('gives a point that meets the limit it stops at: %s', async (limit, x, value) => {
    const r = await run(`attribute x : Real; attribute f : Real = 10.0 * x - x * x; assert constraint cap { ${limit} }`, 'f', ['x'], [0, 10], true, 'max');
    expect(r.feasible).toBe(true);
    expect(r.at[0]).toBeCloseTo(x, 5);
    expect(r.value).toBeCloseTo(value, 4);
    // Not better than any point within the limit can be.
    expect(limit.includes('<=') ? r.at[0]! <= x : r.at[0]! >= x).toBe(true);
  }, 60_000);

  it('says that its point is the best it found, and of one search along each variable what that can miss', async () => {
    const r = await run('attribute x : Real; attribute y : Real; attribute cost : Real = 2.0 * x + 3.0 * y; assert constraint need { x + y >= 10.0 }', 'cost', ['x', 'y'], [0, 10], true);
    expect(r.isProved).toBe(false);
    expect(r.notes.join(' ')).toMatch(/one (variable|at a time)|local/);
  }, 60_000);

  it('says that it searched 0 to 1 where no range is given', async () => {
    const body = 'attribute x : Real; attribute f : Real = (x - 3.0) * (x - 3.0) + 1.0;';
    expect((await run(body, 'f', ['x'])).notes.join(' ')).toMatch(/0 (and|to) 1/);
    expect((await run(body, 'f', ['x'], [0, 10])).notes.join(' ')).not.toMatch(/0 (and|to) 1/);
  }, 60_000);
});
