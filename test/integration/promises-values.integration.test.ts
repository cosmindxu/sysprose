/**
 * Three ways a value stated beside the promises gave a wrong definite answer: a proof that stood on a divisor being other than zero,
 * the limit of a requirement taken for a value of the design, and a value this tool does not read left out without a word.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

// Each loads several models, and the first the library too.
vi.setConfig({ testTimeout: 60_000 });

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; private import NumericalFunctions::*; private import RealFunctions::*;
    part def C { attribute y : Real; attribute u : Real; } requirement A { subject c : C; require constraint { c.y >= 3.0 } } ${body} }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return model!;
};
const refine = async (body: string, via: 'composition' | 'derive' = 'composition') => {
  const [g] = (await refinementReport(await load(body), { via })).groups;
  return { outcome: g!.outcome, said: [g!.detail, ...g!.obligations.map((o) => o.detail)].join(' ') };
};
const tree = async (body: string) => {
  const [g] = (await faultTreeReport(await load(body))).groups;
  return { outcome: g!.outcome, sets: g!.cutSets.map((s) => s.shortIds) };
};
const owed = (what: string): string => `requirement Top { subject s : S; require constraint { ${what} } } satisfy Top by S;`;

describe('a proof does not stand on a divisor being other than zero', () => {
  const LOW = 'requirement Low { subject c : C; require constraint { c.y >= 0.0 } } satisfy Low by S::d;';
  const Q = 'part def S { part d : C; attribute q : Real = 1.0 / d.y; }';
  it('where a promise admits that it is zero', async () => {
    const body = `${Q} ${LOW} ${owed('s.q >= 0.0 and s.d.y > 0.0')}`;
    const { outcome, said } = await refine(body);
    expect(outcome).toBe('inconclusive');
    expect(said).toContain('divides by what may be zero');
    expect((await tree(body)).outcome).toBe('inconclusive');
  });
  it('nor by two values that divide by the same', async () => {
    expect((await refine(`part def S { part d : C; attribute q : Real = 1.0 / d.y; attribute r : Real = 2.0 / d.y; } ${LOW} ${owed('s.q + s.r > 0.0')}`)).outcome).toBe('inconclusive');
  });
  it('nor in an assert', async () => {
    expect((await refine(`part def S { part d : C; attribute q : Real; assert constraint { q == 1.0 / d.y } } ${LOW} ${owed('s.q > 0.0')}`)).outcome).toBe('inconclusive');
  });
  it('and stands where a promise, what is assumed, or another value keeps it from zero', async () => {
    const some = 'satisfy A by S::d;';
    expect((await refine(`${Q} ${some} ${owed('s.q > 0.0')}`)).outcome).toBe('refined');
    expect((await tree(`${Q} ${some} ${owed('s.q > 0.0')}`)).sets).toEqual([['A']]);
    expect((await refine(`${Q} ${LOW} requirement Top { subject s : S; assume constraint { s.d.y >= 1.0 } require constraint { s.q > 0.0 } } satisfy Top by S;`)).outcome).toBe('refined');
    expect((await refine(`part def S { part d : C; attribute q : Real = 1.0 / d.y; attribute r : Real = 1.0 / q; } ${some} ${owed('s.r > 0.0')}`)).outcome).toBe('refined');
  });
  it('and one that needs no such value is not touched', async () => {
    expect((await refine(`${Q} ${LOW} ${owed('s.d.y >= 0.0 or s.q > 0.0')}`)).outcome).toBe('refined');
  });
});

describe('the limit of a requirement is what it says, and no value of the design', () => {
  const S = 'part def S { part c : C; }';
  const MIN = 'requirement def Min { subject c : C; attribute lim : Real; require constraint { c.y >= lim } }';
  const TOP = owed('s.c.y >= 3.0');
  it.each([
    ['given by the usage', `${MIN} requirement p : Min { attribute :>> lim = 3.0; }`],
    ['given by the definition', 'requirement def L { subject c : C; attribute lim : Real = 3.0; require constraint { c.y >= lim } } requirement p : L;'],
    ['by default', 'requirement def L { subject c : C; attribute lim : Real default = 3.0; require constraint { c.y >= lim } } requirement p : L;'],
    ['written in it', 'requirement p { subject c : C; attribute lim : Real = 3.0; require constraint { c.y >= lim } }'],
    ['worked out from another', 'requirement p { subject c : C; attribute k : Real = 1.5; attribute lim : Real = 2.0 * k; require constraint { c.y >= lim } }'],
    ['of the package', 'attribute lim : Real = 3.0; requirement p { subject c : C; require constraint { c.y >= lim } }'],
  ])('of a promise, %s', async (_name, p) => {
    expect((await refine(`${S} ${p} satisfy p by S::c; ${TOP}`)).outcome).toBe('refined');
    expect((await refine(`${S} ${p.replace('3.0', '1.0').replace('1.5', '0.5')} satisfy p by S::c; ${TOP}`)).outcome).toBe('not-refined');
  });
  it('of what is owed', async () => {
    const top = (lim: string): string => `${S} requirement def T { subject s : S; attribute lim : Real; require constraint { s.c.y >= lim } } requirement Top : T { attribute :>> lim = ${lim}; } satisfy A by S::c; satisfy Top by S;`;
    expect((await refine(top('2.0'))).outcome).toBe('refined');
    expect((await refine(top('5.0'))).outcome).toBe('not-refined');
  });
  it('of two usages of one definition, each its own', async () => {
    const two = (c: string, d: string): string => `part def S { part c : C; part d : C; } ${MIN} requirement p1 : Min { attribute :>> lim = 1.0; } requirement p3 : Min { attribute :>> lim = 3.0; } satisfy ${c} by S::c; satisfy ${d} by S::d; ${TOP}`;
    expect((await refine(two('p3', 'p1'))).outcome).toBe('refined');
    expect((await refine(two('p1', 'p3'))).outcome).toBe('not-refined');
  });
  it.each([
    ['of its own', 'requirement q { subject c : C; attribute lim : Real = 1.0; require constraint { c.y <= lim } }'],
    ['of its definition', 'requirement def Max { subject c : C; attribute lim : Real; require constraint { c.y <= lim } } requirement q : Max { attribute :>> lim = 1.0; }'],
    ['of the package', 'attribute lim : Real = 1.0; requirement q { subject c : C; require constraint { c.y <= lim } }'],
  ])('and promises that contradict each other by a limit %s prove nothing', async (_name, q) => {
    const body = `${S} ${q} satisfy A by S::c; satisfy q by S::c; ${TOP}`;
    expect((await refine(body)).outcome).toBe('vacuous');
    expect((await tree(body)).outcome).toBe('vacuous');
  });
  it('and two promises that each do are no single point of failure', async () => {
    expect((await tree(`${S} ${MIN} requirement p : Min { attribute :>> lim = 3.0; } satisfy A by S::c; satisfy p by S::c; ${TOP}`)).sets).toEqual([['A', 'p']]);
  });
  it('in a derivation and in a composition', async () => {
    expect((await refine(`${S} ${MIN} requirement p3 : Min { attribute :>> lim = 3.0; } requirement p5 : Min { attribute :>> lim = 5.0; } derive requirement p5 from p3;`, 'derive')).outcome).toBe('refined');
    const { result } = await composeReport(await load(`${MIN} requirement p : Min { attribute :>> lim = 3.0; } part def N { attribute q : Real; } part def S { part c : C; part n : N; bind n.q = c.y; }
      requirement Need { subject n : N; attribute lim : Real = 3.0; assume constraint { n.q >= lim } require constraint { n.q == n.q } } satisfy p by S::c; satisfy Need by S::n;`));
    expect(result!.rows.find((r) => r.contract.qualifiedName === 'P::Need')!.outcome).toBe('discharged');
  });
  it('and one worked out from the subject is another for each part, and is not read', async () => {
    const own = 'requirement p { subject c : C; attribute lim : Real = 2.0 * c.u; require constraint { c.y >= lim } }';
    const { outcome, said } = await refine(`${S} ${own} requirement U { subject c : C; require constraint { c.u >= 2.0 } } satisfy p by S::c; satisfy U by S::c; ${TOP}`);
    expect(outcome).toBe('inconclusive');
    expect(said).toContain('no constant');
    const both = 'requirement p { subject c : C; attribute lim : Real = 2.0 * c.u; require constraint { c.y == lim } }';
    expect((await refine(`part def S { part c : C; part d : C; } ${both} satisfy p by S::c; satisfy p by S::d; ${owed('s.c.y == s.d.y')}`)).outcome).toBe('inconclusive');
  });
  it('nor is one limit nobody gives the same for two parts', async () => {
    expect((await refine(`part def S { part c : C; part d : C; } requirement p { subject c : C; attribute lim : Real; require constraint { c.y == lim } } satisfy p by S::c; satisfy p by S::d; ${owed('s.c.y == s.d.y')}`)).outcome).toBe('not-refined');
  });
  it('and one that two contracts name joins nothing', async () => {
    const compose = async (lim: string, constant: string) => {
      const { result } = await composeReport(await load(`${constant} part def N { attribute q : Real; } part def S { part c : C; part d : C; part n : N; bind n.q = c.u; }
        requirement Other { subject c : C; require constraint { c.y >= ${lim} } } requirement Need { subject n : N; assume constraint { n.q >= ${lim} } require constraint { n.q == n.q } } satisfy Other by S::d; satisfy Need by S::n;`));
      const row = result!.rows.find((r) => r.contract.qualifiedName === 'P::Need')!;
      return [row.outcome, row.reason];
    };
    expect(await compose('3.0', '')).toEqual(['open', 'unpromised']);
    expect(await compose('LIM', 'attribute LIM : Real = 3.0;')).toEqual(['open', 'unpromised']);
  });
  it('while a limit nobody gives is any', async () => {
    expect((await refine(`${S} ${MIN} requirement p : Min; satisfy p by S::c; ${TOP}`)).outcome).toBe('not-refined');
  });
});

describe('a value this tool does not read is named, and not left out', () => {
  it.each(['max((c.y, d.y))', 'c.y as Real', 'sqrt(c.y * c.y)', '(c.y, d.y)#(1)'])('%s', async (value) => {
    const body = `part def S { part c : C; part d : C; attribute t : Real = ${value}; } satisfy A by S::c; satisfy A by S::d; ${owed('s.t >= 3.0')}`;
    const { outcome, said } = await refine(body);
    expect(outcome).toBe('inconclusive');
    expect(said).toContain('not read here');
    expect((await tree(body)).outcome).toBe('inconclusive');
  });
  it('of a part, from beside it', async () => {
    expect((await refine(`part def S { part c : C; part d : C { attribute :>> y = c.y; } } satisfy A by S::c; ${owed('s.d.y >= 3.0')}`)).outcome).toBe('inconclusive');
  });
  it('but one that reads nothing is one design of many still', async () => {
    expect((await refine(`part def S { part c : C { attribute :>> y = sqrt(16.0); } } satisfy A by S::c; ${owed('s.c.y >= 4.0')}`)).outcome).toBe('not-refined');
  });
});
