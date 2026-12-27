/**
 * A model whose constraints have their bodies from elsewhere, beside the same model with each written by hand: designs, sets of
 * requirements, bounds, budgets, families, runs, instances and the evidence of them say the same of the two.
 */
import { describe, expect, it } from 'vitest';
import { simulationReport } from '../../src/api/analytics';
import { propertyCheck } from '../../src/api/property';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { icdLines, icdReport } from '../../src/semantics/icd';
import { reachReport } from '../../src/semantics/mc/explore';
import { modelOf, named } from '../support/calc-calls';
import { LISTS } from '../support/forms';
import { askApplied, askFamily, askGoals, askInstances } from '../support/one-reading';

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

  it.each([['4 [kg]', 'inconsistent'], ['6 [kg]', 'consistent']])('finds the sets that cannot hold together: at most %s', async (most, outcome) => {
    const got = await same(ways('require', 'x', most), async (clause) => (await consistencyReport(await modelOf(`${DEFS} requirement r { attribute x : MassValue; require constraint { x >= 5 [kg] } ${clause} }`))).groups.map((g) => g.outcome));
    expect(got).toEqual([outcome]);
  }, 60_000);

  it('bounds a measure by what is asserted', async () => {
    const got = await same(ways('assert', 'w', '7000 [g]'), async (clause) => {
      const m = await modelOf(`${DEFS} part def V { attribute w : MassValue; assert constraint { w >= 1 [kg] } ${clause} } part v : V;`);
      return (await boundsReport(m, { measure: 'P::V::w', sense: 'both' })).bounds.map((b) => b.value);
    });
    expect(got).toEqual([1, 7]);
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

  it('lists the same interfaces', async () => {
    const forms = [['typed', 'constraint k : Most { in m = a::w; in most = 1 [kg]; }'], ['by hand', 'constraint k { w <= (1 [kg]) }']] as const;
    await same(forms, async (clause) => icdLines(icdReport(await modelOf(`${DEFS} item def I; port def PP { out item i : I; } part a { attribute w : MassValue = 2 [kg]; port p1 : PP; ${clause} } part b { port p2 : ~PP; } connection l connect a.p1 to b.p2; flow f of I from a.p1.i to b.p2.i; allocate f to l;`)), 'm'));
  });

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
