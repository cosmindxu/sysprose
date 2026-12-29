/**
 * What the model states beside its promises and its wiring, as `refine`, `fault-tree` and `compose` read it: how a value is
 * computed and what the system asserts is a premise; what a part asserts of itself, a `default` and a value of another part is none,
 * and leaves the answer open where it alone would give one. And a promise by a name its type has redefined away, which is of nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { requirementSatisfaction } from '../../src/api';
import type { Model } from '../../src/core/index';
import { loadModelText } from '../../src/text/load';

// Each test loads several models with the library: seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const load = async (body: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
  return model!;
};
const C = 'part def C { attribute y : Real; }';
const AT_LEAST = (n: number): string => `requirement Sub { subject c : C; require constraint { c.y >= ${n}.0 } }`;
const OWED = (n: number, of = 't'): string => `requirement Top { subject s : S; require constraint { s.${of} >= ${n}.0 } }`;
const BOTH = 'satisfy Sub by S::c; satisfy Sub by S::d; satisfy Top by S;';
const refine = async (body: string) => (await refinementReport(await load(body))).groups;

describe('what the system computes and asserts is a premise', () => {
  const S = 'part def S { part c : C; part d : C; attribute t : Real = c.y + d.y; }';
  it('a sum of what two parts promise', async () => {
    const [g] = await refine(`${C} ${S} ${AT_LEAST(2)} ${OWED(4)} ${BOTH}`);
    expect(g!.outcome).toBe('refined');
    expect(g!.facts!.map((f) => `${f.expression} at ${f.place}`)).toEqual(['t == c.y + d.y at P::S']);
    expect((await refine(`${C} ${S} ${AT_LEAST(2)} ${OWED(5)} ${BOTH}`))[0]!.outcome).toBe('not-refined');
  });
  it.each([
    ['an heir that gives the part another name', 'part def H :> S { part c2 :>> c; }', 'H', 'refined'],
    ['a usage of it', 'part h : S;', 'h', 'refined'],
    ['a part of another type', 'part def A { part p : S; }', 'A::p', 'refined'],
    ['an heir whose part is of a type that names the value anew', 'part def C2 :> C { attribute z :>> y; } part def H :> S { part c2 : C2 :>> c; }', 'H', 'refined'],
  ])('and as much in %s', async (_name, more, by, outcome) => {
    const groups = await refine(`${C} ${S} ${more} ${AT_LEAST(2)} ${OWED(4)} ${BOTH} satisfy Top by ${by};`);
    expect(groups.map((g) => [g.part!.qualifiedName, g.outcome])).toContainEqual([`P::${by}`, outcome]);
  });
  it('an assert of the system, over a constant of it', async () => {
    const body = (k: string): string => `${C} part def S { part c : C; attribute k : Real ${k}; attribute v : Real; assert constraint { v == k * c.y } } ${AT_LEAST(2)} ${OWED(4, 'v')} satisfy Sub by S::c; satisfy Top by S;`;
    expect((await refine(body('= 2.0')))[0]!.outcome).toBe('refined');
    const [g] = await refine(body('default = 2.0'));
    expect(g!.outcome).toBe('inconclusive');
    expect(g!.obligations[0]!.detail).toContain('`k == 2`, which is only a value `P::S` starts from');
  });
  it('a value a part computes from what it promises', async () => {
    expect((await refine(`part def C { attribute a : Real; attribute y : Real = 2.0 * a; } part def S { part c : C; attribute t : Real = c.y; } requirement Sub { subject c : C; require constraint { c.a >= 2.0 } } ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`))[0]!.outcome).toBe('refined');
  });
  it('in a requirement derived from another', async () => {
    const { groups } = await refinementReport(await load(`${C} ${S} ${OWED(4)} requirement Low { subject s : S; require constraint { s.c.y >= 2.0 and s.d.y >= 2.0 } } derive requirement Low from Top;`), { via: 'derive' });
    for (const g of groups) expect(g.outcome).toBe('refined');
  });
});

describe('what is no promise is not taken for one, and is named', () => {
  it('what a part asserts of itself, where its promise is missing', async () => {
    const [g] = await refine(`part def C { attribute y : Real; assert constraint { y >= 2.0 } } part def S { part c : C; part d : C; attribute t : Real = c.y + d.y; } ${AT_LEAST(2)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`);
    expect(g!.outcome).toBe('inconclusive');
    expect(g!.obligations[0]!.detail).toContain('`y >= 2.0`, which `P::S::d` asserts, excludes every counterexample');
  });
  it('a sum that is only a default', async () => {
    const [g] = await refine(`${C} part def S { part c : C; part d : C; attribute t : Real default = c.y + d.y; } ${AT_LEAST(2)} ${OWED(4)} ${BOTH}`);
    expect(g!.outcome).toBe('inconclusive');
    expect(g!.obligations[0]!.detail).toContain('`t == c.y + d.y`');
  });
  it('what this tool does not read', async () => {
    const [g] = await refine(`${C} part def S { part c : C; attribute t : Real; bind t = c.y; assert constraint { t % 8.0 == 0.0 } } ${AT_LEAST(2)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`);
    expect(g!.outcome).toBe('inconclusive');
    expect(g!.obligations[0]!.detail).toContain('`t % 8.0 == 0.0`, which `P::S` asserts');
  });
  it('but a plain value of what is promised is one design of many, and does not make up for a weak promise', async () => {
    expect((await refine(`part def C { attribute y : Real = 9.0; } part def S { part c : C; attribute t : Real = c.y; } ${AT_LEAST(2)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`))[0]!.outcome).toBe('not-refined');
  });
  it('nor is a plain value of what is owed, where no promise bounds it', async () => {
    const S = 'part def C { attribute y : Real = 9.0; } part def S { part c : C; part d : C; }';
    const owed = 'requirement Top { subject s : S; require constraint { s.c.y + s.d.y >= 4.0 } }';
    expect((await refine(`${S} ${AT_LEAST(2)} ${owed} satisfy Sub by S::c; satisfy Top by S;`))[0]!.outcome).toBe('not-refined');
  });
  it.each([['a default', ' default = 0.5'], ['a value', ' = 0.5'], ['no value', '']])('so with %s of the part, the promises are asked and nothing else', async (_name, value) => {
    const model = (promised: string): Promise<Model> => load(`part def C { attribute y : Real${value}; } part def S { part c : C; } requirement Top { subject s : S; require constraint { s.c.y <= 1.0 } } requirement Sub { subject c : C; require constraint { c.y <= ${promised} } } satisfy Top by S; satisfy Sub by S::c;`);
    const answers = async (promised: string): Promise<string[]> => { const m = await model(promised); return [(await refinementReport(m)).groups[0]!.outcome, (await faultTreeReport(m)).groups[0]!.outcome]; };
    expect(await answers('3.0')).toEqual(['not-refined', 'top-event-open']);
    expect(await answers('0.9')).toEqual(['refined', 'cut-sets']);
  });
  it('nor is a value of the system beside, that nothing asked reads', async () => {
    const [g] = await refine(`part def C { attribute y : Real; attribute u : Real = 0.5; } part def S { part c : C; attribute t : Real; attribute v : Real = 0.5; bind t = c.y; bind v = c.u; } ${AT_LEAST(1)} ${OWED(5)} satisfy Sub by S::c; satisfy Top by S;`);
    expect(g!.outcome).toBe('not-refined');
  });
  it('but one that a computed value reads is read with it', async () => {
    expect((await refine(`${C} part def S { part c : C; attribute k : Real = 2.0; attribute t : Real = c.y * k; } ${AT_LEAST(2)} requirement Top { subject s : S; require constraint { s.t >= 2.0 * s.k } } satisfy Sub by S::c; satisfy Top by S;`))[0]!.outcome).toBe('refined');
  });
  it('and two values the wiring makes one are no design', async () => {
    const [g] = await refine(`part def C { attribute y : Real = 9.0; } part def S { part c : C; attribute t : Real = 5.0; bind t = c.y; } ${AT_LEAST(4)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`);
    expect(['vacuous', 'inconclusive']).toContain(g!.outcome);
  });
  it('and values to start from that cannot stand with an assert exclude nothing', async () => {
    const S = 'part def S { part c : C; part e : E; attribute t : Real = c.y; }';
    expect((await refine(`${C} part def E { attribute u : Real default = 4.0; assert constraint { u < 2.0 } } ${S} ${AT_LEAST(2)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`))[0]!.outcome).toBe('not-refined');
  });
  it('a sum over a part that may be absent', async () => {
    const [g] = await refine(`${C} part def B { part c : C; attribute m : Real = c.y; } part def S { part b : B [0..1]; attribute t : Real = b.m; } ${AT_LEAST(4)} ${OWED(4)} satisfy Sub by S::b.c; satisfy Top by S;`);
    expect(g!.outcome).toBe('inconclusive');
  });
});

describe('a contradiction is never a proof', () => {
  it.each([
    ['of a part with its promise', 'assert constraint { y <= 1.0 }', ''],
    ['of the system with itself, of what nothing asked reads', '', 'attribute z : Real; assert constraint { z > 1.0 } assert constraint { z < 0.0 }'],
    ['of a fixed value of a part with what the part asserts', 'attribute m : Real = 1.0; assert constraint { m >= 2.0 }', ''],
    ['of a default sum with the promise', '', 'assert constraint { t <= 1.0 }', 'default '],
  ])('%s', async (_name, ofC, ofS, by = '') => {
    const model = await load(`part def C { attribute y : Real; ${ofC} } part def S { part c : C; attribute t : Real ${by}= c.y; ${ofS} } ${AT_LEAST(4)} ${OWED(4)} satisfy Sub by S::c; satisfy Top by S;`);
    expect((await refinementReport(model)).groups[0]!.outcome).toBe('vacuous');
    expect((await faultTreeReport(model)).groups[0]!.outcome).toBe('vacuous');
  });
});

it('a part that breaks its promise still is one of its type: what it asserts holds, and where that alone keeps what is owed nothing is said of its failure', async () => {
  const model = await load(`part def C { attribute y : Real; assert constraint { y >= 2.0 } } part def S { part c : C; part d : C; attribute t : Real = c.y + d.y; } ${AT_LEAST(2)} ${OWED(4)} ${BOTH}`);
  const [g] = (await faultTreeReport(model)).groups;
  expect([g!.outcome, g!.cutSets, g!.singlePointOfFailure]).toEqual(['inconclusive', [], null]);
  expect(g!.undecided.filter((u) => u.order === 1)).toHaveLength(2);
  for (const u of g!.undecided) expect(u.detail).toContain('`y >= 2.0`');
});

it('and a composition reads the same', async () => {
  const need = 'part def N { attribute p : Real; } requirement Need { subject n : N; assume constraint { n.p >= 4.0 } require constraint { n.p == n.p } }';
  const row = async (ofC: string, t: string, promises = 'satisfy Sub by S::c; satisfy Sub by S::d;') =>
    (await composeReport(await load(`part def C { attribute y : Real; ${ofC} } part def S { part c : C; part d : C; attribute t : Real ${t}; part n : N; bind n.p = t; } ${need} ${AT_LEAST(2)} ${promises} satisfy Need by S::n;`))).result!.rows.find((r) => r.contract.qualifiedName === 'P::Need')!;
  expect((await row('', '= c.y + d.y')).outcome).toBe('discharged');
  expect((await row('', '= c.y')).outcome).toBe('refuted');
  // c promises its a, and only what it asserts of itself leads from there to its y.
  const byA = await composeReport(await load(`part def C { attribute a : Real; attribute y : Real; assert constraint { y == a + 1.0 } } part def S { part c : C; part d : C; attribute t : Real = c.y + d.y; part n : N; bind n.p = t; } ${need} ${AT_LEAST(2)} requirement OfA { subject c : C; require constraint { c.a >= 1.0 } } satisfy OfA by S::c; satisfy Sub by S::d; satisfy Need by S::n;`));
  expect(byA.result!.rows.find((r) => r.contract.qualifiedName === 'P::Need')).toMatchObject({ outcome: 'undecided', reason: 'model-facts' });
  expect(await row('assert constraint { y >= 2.0 }', '= c.y + d.y', 'satisfy Sub by S::c;')).toMatchObject({ outcome: 'undecided', reason: 'model-facts' });
  expect(await row('assert constraint { y <= 1.0 }', '= c.y + d.y')).toMatchObject({ outcome: 'undecided', reason: 'vacuous' });
}, 60_000);

describe('a name its type has redefined away is of no part', () => {
  const body = (heir: string, by: string): string => `${C} part def S0 { part c : C; part d : C; attribute t : Real; bind t = c.y; } part def S :> S0 { ${heir} } requirement Top { subject s : S0; require constraint { s.t >= 4.0 } } ${AT_LEAST(5)} satisfy Sub by ${by}; satisfy Top by S0;`;
  it.each([
    ['part c2 :>> c;', 'S::c'], ['private part :>> c;', 'S::c'], ['part :>> c :>> d;', 'S::d'], ['part c2 :>> c;', 'P::S::c'],
  ])('%s and %s', async (heir, by) => {
    for (const text of [body(heir, by), body(heir, by).replace(/^(.*)(satisfy Sub by [^;]*;)(.*)$/, '$2 $1 $3')]) {
      const model = await load(text);
      const [g] = (await refinementReport(model)).groups;
      expect(g!.outcome).toBe('inconclusive');
      expect(g!.detail).toContain(`\`satisfy Sub by ${by}\` names no part: \`P::S\` has redefined \`${by.at(-1)}\``);
      expect((await faultTreeReport(model)).groups[0]!.outcome).toBe('inconclusive');
      const covered = requirementSatisfaction(model).requirements.find((r) => r.requirement.declaredName === 'Sub')!;
      expect([covered.satisfied, covered.namesNothing]).toEqual([false, [by]]);
    }
  });
  it('nor is its bare name in the body of that type', async () => {
    const model = await load(body('part c2 :>> c; satisfy Sub by c;', 'S0::d').replace('satisfy Top by S0;', 'satisfy Top by S0; satisfy Top by S;'));
    expect((await refinementReport(model)).groups.map((g) => g.outcome)).toEqual(['inconclusive', 'inconclusive']);
  });
  it('while one it inherits is that of the general', async () => {
    const model = await load(body('part e : C;', 'S::c'));
    expect((await refinementReport(model)).groups[0]!.outcome).toBe('refined');
    expect(requirementSatisfaction(model).satisfied).toBe(2);
  });
});
