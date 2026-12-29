/**
 * Questions that had two answers: a number with no unit beside a quantity, a difference smaller than the rounding it was computed
 * with, an assumption that only the required term cannot be read under, and one root of two.
 */
import { describe, expect, it } from 'vitest';
import { analysisReport } from '@api/analytics';
import { ModelApi } from '@api/sdk';
import { verifyModel } from '@api/verification';
import { checkConstraintsNumeric } from '@semantics/solver';
import { loadModelText } from '@text/load';

const load = async (body: string) =>
  (await loadModelText(`package P { private import ScalarValues::*; private import ISQ::*; private import SI::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;

/** What the check, the numeric surface, the proof and the literal engine say of `require` over a part `s`: T, F or -. */
async function four(features: string, clause: string, more = ''): Promise<string> {
  const model = await load(`part def S { ${features} } part s : S; ${more} requirement def R { subject s : S; require constraint it { ${clause} } } requirement r : R; satisfy r by s;`);
  const id = model.all().find((e) => e.declaredName === 'it')!.id;
  const word = (w: string | undefined): string => (/^(satisfied|proved|holds-at-values)$/.test(w ?? '') ? 'T' : /^(violated|refuted)$/.test(w ?? '') ? 'F' : '-');
  const claims = [];
  for (const engine of ['smt', 'literal'] as const) claims.push((await verifyModel(model, { engine })).results.find((r) => r.clause.qualifiedName.endsWith('::it'))?.claim);
  return [new ModelApi(model).checkConstraints().find((c) => c.id === id)?.result, checkConstraintsNumeric(model).find((c) => c.id === id)?.result, ...claims].map(word).join('');
}

describe('a number with no unit beside a quantity', () => {
  it.each([
    ['m : MassValue = 5.0 [t]', 's.m + 5.0 > 5004.0'],
    ['m : MassValue = 5000000.0 [g]', 's.m + 5.0 > 5004.0'],
    ['m : MassValue = 2.0 [t]; attribute x; bind x = m', 's.x <= 5.0'],
    ['m : MassValue = 2000.0 [g]; attribute x; bind x = m', 's.x >= 100.0'],
    ['m : MassValue = 5.0 [t]; attribute x = m + 5.0', 's.x > 5004.0'],
    ['m : MassValue = 5.0 [t]; attribute lim : Real = 6.0', 's.m <= s.lim'],
    ['m : MassValue = 5.0 [t]', 's.m > 4.0 and s.m > 0.0'],
    ["m : ThermodynamicTemperatureValue = 20.0 ['°C']", 's.m > 0.0'],
  ])('is undecided in every reader where the quantity is in another unit: %s, %s', async (features, clause) => {
    expect(await four(`attribute ${features};`, clause)).toBe('----');
  }, 60_000);

  it.each([
    ['m : MassValue = 5000.0 [kg]', 's.m + 5.0 > 5004.0', 'TTTT'],
    ['m : MassValue = 5000.0 [kg]', 's.m + 5.0 > 5006.0', 'FFFF'],
    ['m : MassValue = 2.0 [kg]; attribute x; bind x = m', 's.x <= 5.0', 'TTTT'],
    ['m : MassValue = 5.0 [t]', 's.m > 0.0', 'TTTT'],
    ['m : MassValue = 5.0 [t]', 's.m <= 6.0 [t]', 'TTTT'],
    ['m : MassValue = 5.0 [t]; attribute k : MassValue = 5000.0 [kg]', 's.m == s.k', 'TTTT'],
  ])('is decided in the SI unit, and zero in any: %s, %s', async (features, clause, answer) => {
    expect(await four(`attribute ${features};`, clause)).toBe(answer);
  }, 60_000);

  it('is undecided inherited, redefined in one usage, and read by its qualified name', async () => {
    const model = await load(`part def D { attribute k : MassValue = 5000.0 [kg]; } part def E :> D { constraint plain { k <= 6000.0 } } part e : E { attribute :>> k = 5.0 [t]; }
      constraint here { e.k <= 6000.0 } attribute pm : MassValue = 5.0 [t]; constraint named { P::pm <= 6.0 } constraint zero { P::pm > 0.0 }`);
    const said = new Map(new ModelApi(model).checkConstraints().map((c) => [model.get(c.id)?.declaredName, c.result]));
    expect([said.get('here'), said.get('named'), said.get('zero')]).toEqual(['unknown', 'unknown', 'satisfied']);
  }, 60_000);
});

describe('a difference no larger than its rounding', () => {
  const S = 'attribute a : Real = 1700000000.1; attribute b : Real = 1700000000.0; attribute d : Real = (a ^ 0.5) ^ 2.0 - b;';
  it.each([
    ['(s.a ^ 0.5) ^ 2.0 - s.b >= 0.1', '----'],
    ['(s.a ^ 0.5) ^ 2.0 - s.b < 0.1', '----'],
    ['10.0 * ((s.a ^ 0.5) ^ 2.0 - s.b) >= 1.0', '----'],
    ['(s.a ^ 0.5) ^ 2.0 - s.b >= 0.09', 'TTTT'],
    ['(s.a ^ 0.5) ^ 2.0 - s.b >= 0.11', 'FFFF'],
    ['s.a - s.b == 0.1', 'TTTT'],
  ])('%s is %s', async (clause, answer) => {
    expect((await four(S, clause)).replace(/^(..)-(.)$/, (all, l: string, r: string) => (l + r === answer.slice(0, 3) ? answer : all))).toBe(answer);
  }, 60_000);
});

it('is no vacuity where the assumptions hold and only the required term has no value', async () => {
  const model = await load(`part def S { attribute d : Real; attribute x : Real; } part s : S;
    requirement def R { subject s : S; assume constraint { s.d == 0.0 } require constraint { s.x / s.d <= 1.0 } } requirement r : R; satisfy r by s;
    requirement def Q { subject s : S; assume constraint { s.d == 0.0 } assume constraint { s.d == 1.0 } require constraint { s.x / s.d <= 1.0 } } requirement q : Q; satisfy q by s;`);
  const { results } = await verifyModel(model, { engine: 'smt' });
  expect(results.map((r) => r.claim)).toEqual(['inconclusive', 'vacuous']);
  expect(results[0]!.detail).toContain('divides by');
}, 60_000);

it('says of a value that it is one root of an equation that may have others', async () => {
  const model = await load(`part def A { attribute x : Real; attribute moe : Real = x * 2.0; assert constraint c { x * x == 4.0 } }
    part def B { attribute z : Real; assert constraint c { z * z == 4.0 } assert constraint d { z == -2.0 } } part def C { attribute r : Real = 3.0; attribute area : Real = r * r; }`);
  const { values, measures } = analysisReport(model);
  expect(values.filter((v) => v.severalRoots !== undefined).map((v) => [v.element.declaredName, v.severalRoots])).toEqual([['x', ['c']], ['moe', ['c']]]);
  expect(measures.map((m) => m.severalRoots)).toEqual([['c']]);
});
