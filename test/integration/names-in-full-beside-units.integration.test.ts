/**
 * A name written in full, `Limits::Cell::m`, beside a number with a unit is read as `cell.m` is, by every surface that answers the
 * relation, in each way such a name can be written. It is read only where its feature states an `=` number.
 */
import { describe, expect, it } from 'vitest';
import { propertyCheck } from '../../src/api/property';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import { runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { modelOf, named } from '../support/calc-calls';
import { askAllEverywhere, askApplied, askInstances, type Truth, type Way } from '../support/one-reading';

const truthOf = (word: unknown): Truth => (/^(satisfied|proved|holds-at-values)$/.test(String(word)) ? 'T' : /^(violated|refuted)$/.test(String(word)) ? 'F' : '-');

describe('a name in full beside a number with a unit, in every way to write it', () => {
  const CELL = `package Limits { part def Cell { attribute m = 60 [min]; attribute n = 60; attribute s = 3600 [s]; attribute t : DurationValue = 60 [min]; attribute c : CelsiusTemperatureValue = 20 ['°C'];
    attribute below = -5 [min]; attribute light : MassValue = 5000 [g]; attribute heavy : MassValue = 10 [kg]; attribute d default = 60 [min]; attribute e = 2 * 30 [min]; } part cell : Cell; part def Kept :> Cell; part def Again :> Cell { attribute :>> m; attribute :>> below; attribute :>> light; } }`;
  // Each by hand: 60 min is 3600 s and 1 h; 5000 g is 5 kg. `undefined`: a bare number beside a value in minutes says no one thing.
  const RELATIONS: readonly (readonly [string, Truth])[] = [
    ['N.m <= 60 [min]', 'T'], ['N.m <= 59 [min]', 'F'], ['N.m >= 1 [h]', 'T'], ['3600 [s] > N.m', 'F'], ['N.m + 30 [min] <= 2 [h]', 'T'], ['2 * N.m == 120 [min]', 'T'], ['N.m / (30 [min]) == 2.0', 'T'],
    ['N.t < 60 [min]', 'F'], ['N.s <= 1 [h]', 'T'], ['N.s <= 3600', 'T'], ['N.n < 60', 'F'], ['N.c < 293.15 [K]', 'F'],
    ['N.m == own.m', 'T'], ['N.m < own.s', 'F'], ['N.light > own.heavy', 'F'], ['N.light / N.heavy == 0.5', 'T'], ['N.light + own.heavy == 15 [kg]', 'T'],
    ['N.below < -4 [min]', 'T'], ['N.m + N.below == 55 [min]', 'T'], ['own.m - N.below <= 64 [min]', 'F'], ['-N.below == 5 [min]', 'T'],
    ['N.n == 60 and N.m <= 60 [min]', 'T'], ['not (N.m > 60 [min])', 'T'], ['if N.m > 1 [min] ? N.n == 60 else N.n == 1', 'T'], ['N.m >= own.m and own.m <= 60 [min]', 'T'],
    ['N.m <= 60', '-'], ['N.light == 5000', '-'], ['N.n <= 60 [min]', '-'], ['N.m <= 1 [kg]', '-'], ['N.m >= own.m and own.m <= 60', '-'], ['N.d <= 60 [min]', '-'], ['N.e <= 60 [min]', '-'],
  ];
  it.each([
    ['by its type', 'Limits::Cell::'],
    ['from the package around', 'P::Limits::Cell::'],
    ['from the root', '$::P::Limits::Cell::'],
    ['in quotes', "'Limits'::'Cell'::"],
    ['by an import', 'Cell::'],
    ['by a part', 'Limits::cell::'],
    ['by a path from a part', 'Limits::cell.'],
    ['in a special of the type', 'Limits::Kept::'],
    ['where the type names it again', 'Limits::Again::'],
  ])('%s', async (_, name) => {
    const m = await modelOf(`${CELL} part probe { ${name === 'Cell::' ? 'private import Limits::*;' : ''} part own : Limits::Cell; ${RELATIONS.map(([r], i) => `constraint k${i} { ${r.replaceAll('N.', name)} }`).join(' ')} }`);
    const at = new Map(RELATIONS.map((_r, i) => [named(m, `k${i}`).id, i]));
    const rows = RELATIONS.map(([r]) => ({ r, check: '', numbers: '', smt: '', literal: '' }));
    const put = (id: string, by: 'check' | 'numbers' | 'smt' | 'literal', word: unknown): void => { const i = at.get(id); if (i !== undefined) rows[i]![by] = truthOf(word); };
    for (const c of new ModelApi(m).checkConstraints()) put(c.id, 'check', c.result);
    for (const c of checkConstraintsNumeric(m)) put(c.id, 'numbers', c.result);
    for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(m, { engine })).results) put(r.clause.id, engine, r.claim);
    expect(rows).toEqual(RELATIONS.map(([r, is]) => ({ r, check: is, numbers: is, smt: is, literal: is })));
  }, 60_000);

  it('by the checks, the solver, the bounds, the proofs, a guard and an `if`', async () => {
    const asked: readonly (readonly [string, Truth])[] = [['N.m <= 60 [min]', 'T'], ['N.m < 3600 [s]', 'F'], ['N.m <= t', 'T'], ['N.m == own.m', 'T'], ['N.s <= 3600', 'T'], ['N.n < 60', 'F'], ['N.m <= 60', '-'], ['N.d <= 60 [min]', '-']];
    const ways = ['Limits::Cell::', 'Limits::cell.'].flatMap((n) => asked.map(([r, truth]): Way => ({ name: n, beside: CELL, holds: 'part own : Limits::Cell; attribute t : DurationValue = 1 [h];', relation: r.replaceAll('N.', n), truth })));
    const got = await askAllEverywhere(ways);
    for (const [i, { relation, truth }] of ways.entries()) {
      // The value of a feature that is written as such a relation is not read; that it is one is said.
      const { value, table, ...rest } = got[i]!;
      expect([relation, value, table]).toEqual([relation, '-', '-']);
      expect([relation, ...new Set(Object.values(rest))]).toEqual([relation, truth]);
      expect(Object.keys(rest)).toEqual(expect.arrayContaining(['check', 'solver', 'constraints', 'bounds', 'smt', 'literal', 'run', 'reach', 'action']));
    }
  }, 120_000);
});

describe('a limit written in full, 5 kg stated as 5000 g', () => {
  const LIMIT = 'package Limits { part def Cell { attribute most : MassValue = 5000 [g]; attribute plain : MassValue = 5; } part cell : Cell; }';
  const IN_FULL = ['Limits::Cell::most', 'P::Limits::Cell::most', 'Limits::cell::most', 'Limits::cell.most'];
  /** What `ask` says for the limit named in each way, held to be what it says of `like`: the limit written out, if nothing else is given. */
  async function same<T>(ask: (limit: string) => Promise<T>, like = '5000 [g]'): Promise<T> {
    const is = await ask(like);
    for (const name of IN_FULL) expect(await ask(name), name).toEqual(is);
    return is;
  }

  it('is a number of the design to a refinement, a fault tree and a composition, as one in kilograms is: no promise, and nothing is claimed', async () => {
    const got = await same(async (limit) => {
      const system = await modelOf(`${LIMIT} part def C { attribute y : MassValue; } part def S { attribute t : MassValue; part c : C; bind t = c.y; } part s : S;
        requirement Top { subject s : S; require constraint { s.t <= ${limit} } } requirement Sub { subject c : C; require constraint { c.y <= 3900 [g] } } satisfy Top by S; satisfy Sub by S::c;`);
      const beside = await modelOf(`${LIMIT} part def C { attribute y : MassValue; } part def D { attribute t : MassValue; } part cc : C; part s : D; bind s.t = cc.y;
        requirement Sub { subject c : C; require constraint { c.y <= 3900 [g] } } requirement Need { subject s : D; assume constraint { s.t <= ${limit} } require constraint { s.t == s.t } } satisfy Sub by cc; satisfy Need by s;`);
      return [(await refinementReport(system)).groups[0]!.outcome, (await faultTreeReport(system)).groups[0]!.outcome, (await composeReport(beside)).result!.rows[0]!.outcome];
    }, 'Limits::Cell::plain');
    expect(got).toEqual(['inconclusive', 'inconclusive', 'undecided']);
  }, 120_000);

  it('but a promise that breaks the limit is told: 5.1 kg is more', async () => {
    const m = await modelOf(`${LIMIT} part def C { attribute y : MassValue; } part def D { attribute t : MassValue; } part cc : C; part s : D; bind s.t = cc.y;
      requirement Sub { subject c : C; require constraint { c.y == 5100 [g] and Limits::Cell::most == 5 [kg] } } requirement Need { subject s : D; assume constraint { s.t <= Limits::Cell::most } require constraint { s.t == s.t } } satisfy Sub by cc; satisfy Need by s;`);
    expect((await composeReport(m)).result!.rows[0]!.outcome).toBe('refuted');
  }, 60_000);

  it('finds the sets that cannot hold together at the numbers of the model', async () => {
    for (const [least, outcome] of [['6 [kg]', 'inconsistent'], ['4 [kg]', 'consistent']] as const) {
      const got = await same(async (limit) => (await consistencyReport(await modelOf(`${LIMIT} requirement r { attribute x : MassValue; require constraint { x >= ${least} } require constraint { x <= ${limit} } }`), { withValues: true })).groups.map((g) => g.outcome));
      expect(got).toEqual([outcome]);
    }
  }, 60_000);

  it('bounds a measure', async () => {
    const got = await same(async (limit) => (await boundsReport(await modelOf(`${LIMIT} part def V { attribute w : MassValue; assert constraint { w >= 1 [kg] } assert constraint { w <= ${limit} } } part v : V;`), { measure: 'P::V::w', sense: 'both' })).bounds.map((b) => b.value));
    expect(got).toEqual([1, 5]);
  }, 60_000);

  it('judges what a requirement asks of each part, and in each instance', async () => {
    const of = await same((limit) => askApplied(`${LIMIT} part def V { attribute m : MassValue; } part a : V { attribute :>> m = 4000 [g]; } part b : V { attribute :>> m = 6000 [g]; } requirement r { subject v : V; require constraint { v.m <= ${limit} } } satisfy r by a; satisfy r by b;`));
    expect(Object.values(of).flat()).toEqual(expect.arrayContaining(['T', 'F']));
    const body = (limit: string, one: string): string => `${LIMIT} part def V { attribute m : MassValue; } part a : V { attribute :>> m = ${one}; } part b : V { attribute :>> m = 6000 [g]; } requirement def R { subject v : V; require constraint { v.m <= ${limit} } } requirement r : R; satisfy r by a; satisfy R by b;`;
    const each = await same((limit) => askInstances(body(limit, '4 [kg]'), body(limit, '4.5 [kg]')));
    expect(each.claims).toEqual(['P::R in P::a proved', 'P::R in P::b refuted']);
  }, 120_000);

  it('stands beside a new clause of the requirement', async () => {
    const got = await same(async (limit) => {
      const m = await modelOf(`${LIMIT} part def H { attribute w : MassValue; } requirement r { subject h : H; require constraint { h.w <= ${limit} } }`);
      return (await propertyCheck(m, named(m, 'r').id, 'h.w >= 1 [kg]')).outcome;
    });
    expect(got).toBe('accepted');
  }, 60_000);

  it('is a variable where it is released', async () => {
    const m = await modelOf(`${LIMIT} part h { assert constraint { Limits::Cell::most >= 1 [kg] and Limits::Cell::most <= 7 [kg] } constraint k { Limits::Cell::most <= 5 [kg] } constraint n { Limits::Cell::most <= 7000 [g] } }`);
    const of = async (free: string[]): Promise<string[]> => (await verifyModel(m, { free })).results.filter((r) => ['P::h::k', 'P::h::n'].includes(r.clause.qualifiedName)).map((r) => r.claim);
    expect(await of([])).toEqual(['proved', 'proved']);
    expect(await of(['P::Limits::Cell::most'])).toEqual(['design-admitted', 'proved']);
  }, 60_000);
});

describe('a number named in full while a machine runs', () => {
  const CELL = 'package Limits { part def Cell { attribute m = 60 [min]; attribute n = 60; attribute start : Real := 60.0; } part cell : Cell; }';
  it.each([
    ['beside an amount the run holds', 'attribute t : DurationValue := 1 [h];', 'do assign t := 30 [min]', 'Limits::Cell::m <= t', 'no'],
    ['given to one the run holds', 'attribute t : DurationValue := 1 [min];', 'do assign t := Limits::Cell::m', 't >= 1 [h]', 'yes'],
    ['a start value, which a run may change: not read', '', '', 'Limits::Cell::start <= 60.0', ''],
    ['one the run gives another number: not read', '', 'do assign Limits::cell.n := 5', 'Limits::cell.n >= 60', ''],
  ])('%s', async (_, holds, does, guard, goes) => {
    const m = await modelOf(`${CELL} part h { ${holds} exhibit state st { entry; then a; state a; state b; state yes; state no; transition first a accept go ${does} then b; transition first b accept ask if ${guard} then yes; transition first b accept ask if not (${guard}) then no; } }`);
    const st = named(m, 'st').id;
    const of = (names: readonly (string | undefined)[]): string => names.filter((n) => n === 'yes' || n === 'no').join(' ');
    expect(of(runStateMachine(m, st, ['go', 'ask']).visited.map((id) => m.get(id)?.declaredName))).toBe(goes);
    expect(of(reachReport(m, { scopeId: st }).machines[0]!.states.reachable.map((s) => s.name))).toBe(goes);
  }, 60_000);
});
