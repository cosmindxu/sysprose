/**
 * A model whose constraints have their bodies from elsewhere, beside the same model with each written by hand: designs, sets of
 * requirements, bounds, budgets, families, runs, instances and the evidence of them say the same of the two.
 */
import { describe, expect, it } from 'vitest';
import { simulationReport } from '../../src/api/analytics';
import { propertyCheck } from '../../src/api/property';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, obligationsReport, refinementReport, verifyModel } from '../../src/api/verification';
import { reachReport } from '../../src/semantics/mc/explore';
import { variabilityReport } from '../../src/semantics/variability';
import { modelOf, named } from '../support/calc-calls';
import { LISTS } from '../support/forms';
import { askApplied, askBudget, askFamily, askGoals, askInstances } from '../support/one-reading';

const DEFS = `${LISTS} constraint def Most { in m : MassValue; in most : MassValue default = 5 [kg]; m <= most } constraint def Total { in ms : MassValue[0..*]; in most : MassValue; sum(ms) <= most }
  constraint def Same { in a : MassValue; in b : MassValue; a == b } constraint named { in m : MassValue; in most : MassValue; m <= most }`;
/** The clause as it is typed, as it names a constraint, and written by hand. */
const ways = (word: string, m: string, most: string): [string, string][] => [
  ['typed', `${word} constraint : Most { in m = ${m}; in most = ${most}; }`],
  ['named', `${word} named { in m = ${m}; in most = ${most}; }`],
  ['by hand', `${word} constraint { ${m} <= ${most} }`],
];
/** What `ask` says of each way, held to be one answer. */
async function same<T>(forms: readonly (readonly [string, string])[], ask: (clause: string) => Promise<T>): Promise<T> {
  const said: T[] = [];
  for (const [, clause] of forms) said.push(await ask(clause));
  for (const [i, s] of said.entries()) expect(s, forms[i]![0]).toEqual(said.at(-1));
  return said.at(-1)!;
}

describe('the same model with its constraints written by hand', () => {
  it.each([['3900 [g]', true], ['5100 [g]', false]] as const)('refines, fails and composes: a promise of %s', async (limit, holds) => {
    const system = (top: string, sub: string): string => `${DEFS} part def C { attribute y : MassValue; } part def S { attribute t : MassValue; part c : C; bind t = c.y; } part s : S;
      requirement Top { subject s : S; ${top} } requirement Sub { subject c : C; ${sub} } satisfy Top by S; satisfy Sub by S::c;`;
    const beside = (assumed: string, sub: string): string => `${DEFS} part def C { attribute y : MassValue; } part def D { attribute t : MassValue; } part cc : C; part s : D; bind s.t = cc.y;
      requirement Sub { subject c : C; ${sub} } requirement Need { subject s : D; ${assumed} require constraint { s.t == s.t } } satisfy Sub by cc; satisfy Need by s;`;
    const subs = ways('require', 'c.y', limit);
    const tops = ways('require', 's.t', '5 [kg]');
    const assumed = ways('assume', 's.t', '5 [kg]');
    const got = await same(tops.map(([n], i) => [n, String(i)] as const), async (i) => {
      const [m, n] = await Promise.all([modelOf(system(tops[+i]![1], subs[+i]![1])), modelOf(beside(assumed[+i]![1], subs[+i]![1]))]);
      return [(await refinementReport(m)).groups[0]!.outcome, (await faultTreeReport(m)).groups[0]!.outcome, (await composeReport(n)).result!.rows[0]!.outcome];
    });
    expect(got).toEqual(holds ? ['refined', 'cut-sets', 'discharged'] : ['not-refined', 'top-event-open', 'refuted']);
  }, 60_000);

  it('finds the sets that cannot hold together', async () => {
    for (const [most, outcome] of [['4 [kg]', 'inconsistent'], ['6 [kg]', 'consistent']] as const) expect(await same(ways('require', 'x', most), async (clause) => (await consistencyReport(await modelOf(`${DEFS} requirement r { attribute x : MassValue; require constraint { x >= 5 [kg] } ${clause} }`))).groups.map((g) => g.outcome)), most).toEqual([outcome]);
  }, 60_000);

  it('bounds a measure by what is asserted', async () => {
    const got = await same(ways('assert', 'w', '7000 [g]'), async (clause) => {
      const m = await modelOf(`${DEFS} part def V { attribute w : MassValue; assert constraint { w >= 1 [kg] } ${clause} } part v : V;`);
      return (await boundsReport(m, { measure: 'P::V::w', sense: 'both' })).bounds.map((b) => b.value);
    });
    expect(got).toEqual([1, 7]);
  }, 60_000);

  it('lists what is to be shown, and is refused no more of it', async () => {
    const got = await same(ways('assert', 'w', '7000 [g]').filter(([n]) => n !== 'named'), async (clause) => {
      const m = await modelOf(`${DEFS} part def V { attribute w : MassValue = 2 [kg]; ${clause} constraint k { w >= 1 [kg] } } part v : V;`);
      const { obligations, refusedByReason } = obligationsReport(m);
      const { bounds, refused } = await boundsReport(m, { measure: 'P::V::w', sense: 'max' });
      return { rows: obligations.map((o) => o.source), refusedByReason, bound: [bounds[0]!.value, refused] };
    });
    // The first is the constraint the package has.
    expect(got).toEqual({ rows: ['constraint', 'assert', 'constraint', 'feature-value'], refusedByReason: {}, bound: [2, 0] });
  }, 60_000);

  it('judges what a requirement asks of each part', async () => {
    const got = await same(ways('require', 'v.m', '5 [kg]'), (clause) => askApplied(`${DEFS} part def V { attribute m : MassValue; } part a : V { attribute :>> m = 4000 [g]; } part b : V { attribute :>> m = 6000 [g]; } requirement r { subject v : V; ${clause} } satisfy r by a; satisfy r by b;`));
    expect(Object.values(got).flat()).toEqual(expect.arrayContaining(['T', 'F']));
  }, 60_000);

  it('has the same evidence in each instance', async () => {
    const body = (clause: string, one: string): string => `${DEFS} part def V { attribute m : MassValue; } part a : V { attribute :>> m = ${one}; } part b : V { attribute :>> m = 6000 [g]; } requirement def R { subject v : V; ${clause} } requirement r : R; satisfy r by a; satisfy R by b;`;
    const got = await same(ways('require', 'v.m', '(5 [kg])'), (clause) => askInstances(body(clause, '4 [kg]'), body(clause, '4.5 [kg]')));
    expect(got.claims).toEqual(['P::R inconclusive', 'P::R in P::a proved', 'P::R in P::b refuted']);
  }, 60_000);

  it('adds up a list as the sum written out', async () => {
    const forms = [['typed', 'constraint k : Total { in ms = (v::a, v::b); in most = v::most; }'], ['by hand', 'constraint k { (a + b) <= most }']] as const;
    for (const [most, says] of [['5 [kg]', 'proved'], ['4.9 [kg]', 'refuted']]) {
      const got = await same(forms, (clause) => askGoals(`${DEFS} part v { attribute a : MassValue = 2 [kg]; attribute b : MassValue = 3000 [g]; attribute most : MassValue = ${most}; ${clause} }`));
      expect(got.smt.at(-1)).toBe(says);
    }
  }, 60_000);

  it('gives a family and its configurations one answer', async () => {
    const forms = [['typed', 'assert constraint k : Low { in x = eng.q; in most = lim; }'], ['by hand', 'assert constraint k { eng.q <= lim }']] as const;
    const got = await same(forms, (clause) => askFamily(`constraint def Low { in x : Real; in most : Real; x <= most } part def F { attribute lim : Real default = 9.0; variation part eng : Q { variant part va; variant part vb { attribute :>> q = 5.0; } } ${clause} } part c : F { part :>> eng = eng::va; attribute :>> lim = 0.5; }`));
    expect(got.configurations.c).toBe('F');
  }, 60_000);

  it('holds a run and every state it reaches to the same limit', async () => {
    const forms = [['typed', 'constraint c : Low { in x = n; in most = 3.0; }'], ['by hand', 'constraint c { n <= 3.0 }']] as const;
    const body = (clause: string): string => `constraint def Low { in x : Real; in most : Real; x <= most } part h { attribute n : Real := 1.0; exhibit state st { ${clause} entry; then a; state a; state b { entry assign n := 5.0; } transition first a accept go then b; } }`;
    const got = await same(forms, async (clause) => {
      const m = await modelOf(body(clause));
      const run = simulationReport(m, 'st').trace!.samples.map((s) => s.constraints.map((c) => c.status));
      return { run, reach: reachReport(m, {}).machines[0]!.states.reachable.map((s) => s.name) };
    });
    expect(got.run.flat()).toContain('satisfied');
  }, 60_000);

  it('gives a link the amount an assertion defines', async () => {
    const forms = [['typed', 'assert constraint : Same { in a = x; in b = 4000 [g]; }'], ['by hand', 'assert constraint { x == 4000 [g] }']] as const;
    expect(await same(forms, (clause) => askBudget(DEFS, `attribute x : MassValue; ${clause}`, ['3000', '5000']))).toEqual({ cap3000: 'T', dem3000: 'T', cap5000: 'F', dem5000: 'F' });
  }, 60_000);

  it('judges a new clause beside those the requirement has', async () => {
    const ask = async (clause: string, asked: string): Promise<unknown> => {
      const m = await modelOf(`${DEFS} part def H { attribute w : MassValue; attribute u : MassValue; part p : H2[3]; } part def H2 { attribute w : MassValue = 1 [kg]; } requirement r { subject h : H; ${clause} }`);
      const r = await propertyCheck(m, named(m, 'r').id, asked);
      return { outcome: r.outcome, at: r.refusedAt, detail: r.detail };
    };
    expect(await same(ways('require', 'h.w', '(5 [kg])'), (c) => ask(c, 'h.w >= 1 [kg]'))).toMatchObject({ outcome: 'accepted' });
    expect(await ask('', 'sum((h.w, h.u)) <= 6 [kg]')).toMatchObject({ outcome: 'accepted' });
    expect(await ask('', '(h.w, h.u)->forAll { in x; x <= 6 [kg] }')).toMatchObject({ outcome: 'accepted' });
    expect(await ask('', 'sum(h.w#(1)) <= 6 [kg]')).toMatchObject({ outcome: 'refused' });
  }, 60_000);
});

describe('what is not read, as its author wrote it and once', () => {
  const PARTS = `${LISTS} constraint def Lim { in y : Real = 100.0; y <= 10.0 } constraint def Two { in a : Real; in b : Real; a <= b } part def W { attribute n : Real; } part def E { attribute y : Real = 4.0; constraint c { y <= 1.0 } } calc def Twice { in x : Real; return : Real = 2 * x; }`;
  it.each([
    ['two bodies', 'constraint k : Lim { y <= 10.0 }', 'y <= 10.0'],
    ['a value of another kind', 'constraint k : Two { in a = y; in b = "x"; }', 'Two { in a = y; in b = "x"; }'],
    ['a value given twice', 'constraint k : Lim { in y = 3.0; }', 'Lim { in y = 3.0; }'],
    ['a constraint of another part', 'constraint k :> e.c;', 'e.c'],
    ['a sum of what is not stated', 'constraint k { sum(w.n) <= 40.0 }', 'sum(w.n) <= 40.0'],
    ['a list that is read beside a call that is not', 'constraint k { sum((y, 1.0)) <= Twice(y, 3) }', 'sum((y, 1.0)) <= Twice(y, 3)'],
  ])('%s', async (_, use, words) => {
    const m = await modelOf(`${PARTS} part v { attribute y : Real = 4.0; part w : W[4]; part e : E; ${use} }`);
    const { id } = named(m, 'k');
    const [checked] = new ModelApi(m).checkConstraints().filter((c) => c.id === id);
    expect([checked!.result, checked!.expression]).toEqual(['unknown', words]);
    for (const engine of ['smt', 'literal'] as const) {
      const row = (await verifyModel(m, { engine })).results.find((r) => r.clause.id === id)!;
      expect([row.claim, row.expression, row.written], engine).toEqual(['inconclusive', words, undefined]);
      expect(JSON.stringify(row), engine).not.toMatch(/read as|\{ y <= 10\.0 \}/);
    }
    const listed = obligationsReport(m).obligations.find((r) => r.element.id === id)!;
    expect([listed.expression, listed.written]).toEqual([words, undefined]);
    // A row that says it can be handed to a solver is counted among what a question was asked over.
    expect(listed.encodable, 'with the reason, where it is listed').toMatchObject({ reason: 'unread-definition', detail: expect.stringMatching(/ (?:is|has|does|names|says|holds) .*/) });
  }, 60_000);

  it('in a family, with the reason', async () => {
    const m = await modelOf(`constraint def Imp { in a : Boolean; in b : Boolean; a implies b } part def E; part def F { variation part eng : E { variant part va; variant part vb; } attribute big : Boolean = true; assert constraint k : Imp { in a = (eng == eng::va); in b = big; } assert constraint l : Imp { in a = big; in b = big; } }`);
    const { constraints, evaluations } = variabilityReport(m).owners[0]!;
    const why = /^`k` is typed by the constraint definition `Imp`, whose body this tool does not read/;
    expect(constraints[0]).toMatchObject({ name: 'k', read: false, text: 'Imp { in a = (eng == eng::va); in b = big; }' });
    expect(constraints[0]!.reason!.replace('says what this tool does not read: ', '')).toMatch(why);
    for (const at of evaluations[0]!.items) expect(at.reason).toMatch(why);
    expect(constraints[1]).toMatchObject({ name: 'l', text: 'big implies big', written: 'Imp { in a = big; in b = big; }' });
  }, 60_000);

  it('puts no text inside another that has the same words', async () => {
    const [low, high] = ['w->forAll { in i : W; i.n <= 5.0 }', 'w->forAll { in i : W; i.n > 5.0 }'];
    const m = await modelOf(`${LISTS} part def W { attribute n : Real = 9.0; } part v { part w : W[4]; constraint k { ${low} or ${high} } constraint c { ${high} } }`);
    const said = (await verifyModel(m, { engine: 'smt' })).diagnostics.map((d) => d.message).filter((t) => t.includes(' or '));
    expect(said.length).toBeGreaterThan(0);
    for (const text of said) expect(text).toContain(`\`${low} or ${high}\`, read as \`(w.n <= 5.0) or (w.n > 5.0)\``);
  }, 60_000);
});
