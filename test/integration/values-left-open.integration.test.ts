/**
 * What a question leaves open is not read of several items as one value. Four parts are alike by the one value the model states of
 * them; where a command gives that value up, a multiplicity says how many there are and not that they are equal (KerML 7.3.2).
 *
 * Each model is asked twice: with two parts under one name, `ws : W[2]`, and with the same two under names of their own, which
 * says what is right.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { modelOf } from '../support/calc-calls';
import { LISTS } from '../support/forms';

const DEFS = `${LISTS} part def W { attribute m : Real default = 1.0; attribute other : Real default = 1.0; }`;
type Ask = (parts: string, sum: (of: string) => string, every: (of: string, test: string) => string) => string;
const several = (ask: Ask): Promise<Model> => modelOf(`${DEFS} ${ask('part ws : W[2];', (of) => `sum(${of}ws.m)`, (of, test) => `${of}ws->forAll { in w : W; ${test} }`)}`);
const named = (ask: Ask): Promise<Model> =>
  modelOf(`${DEFS} ${ask('part w1 : W; part w2 : W;', (of) => `(${of}w1.m + ${of}w2.m)`, (of, test) => `(${['w1', 'w2'].map((w) => test.replace(/\bw\./g, `${of}${w}.`)).join(') and (')})`)}`);

describe('several parts that are alike by a value a question leaves open', () => {
  it('may hold what is asked together, one with 2 and one with 3', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} } requirement def R1 { subject c : Car; require constraint { ${sum('c.')} == 5.0 } } requirement def R2 { subject c : Car; require constraint { ${every('c.', 'w.m <= 2.0 or w.m >= 3.0')} } }`;
    const outcome = async (m: Model, withValues = false): Promise<string[]> => (await consistencyReport(m, { withValues })).groups.map((g) => g.outcome);
    expect(await outcome(await named(ask))).toEqual(['consistent']);
    const one = await several(ask);
    expect(await outcome(one)).toEqual(['inconclusive']);
    expect(await outcome(one, true), 'at the values the model states').toEqual(['inconsistent']);
  }, 60_000);

  it('are not all below what their sum allows', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} assert constraint p { ${every('', 'w.m >= 0.0')} } assert constraint k { ${sum('')} <= 4.0 } constraint g { ${every('', 'w.m <= 2.0')} } }`;
    const one = await several(ask);
    const claim = async (free: string[]): Promise<(string | undefined)[]> => {
      const { results } = await verifyModel(one, { engine: 'smt', free });
      const row = results.find((r) => r.clause.qualifiedName === 'P::Car::g');
      return [row?.claim, row?.detail];
    };
    expect((await claim([]))[0]).toBe('proved');
    const [says, why] = await claim(['P::W::m']);
    expect(says).toBe('inconclusive');
    expect(why).toContain('`ws.m` is not read: it is the value of several items, which need not be alike where the value the model states is left open');
  }, 60_000);

  it('have no most that all of them share', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} assert constraint p { ${every('', 'w.m >= 0.0')} } assert constraint k { ${sum('')} <= 4.0 } }`;
    const most = async (m: Model, measure: string): Promise<unknown> => (await boundsReport(m, { measure, sense: 'max', freeAll: true })).bounds.map((b) => b.value);
    expect(await most(await named(ask), 'P::Car::w1::m')).toEqual([4]);
    expect(await most(await several(ask), 'P::Car::ws::m')).not.toEqual([2]);
  }, 60_000);

  // Wheels of 4 and 0 keep what is promised of the axle, and one of them is above 2.
  const REFINED: Ask = (parts, sum, every) => `part def Ax { ${parts} } part def Car { part ax : Ax; } requirement Top { subject c : Car; require constraint { ${every('c.ax.', 'w.m <= 2.0')} } } requirement Low { subject a : Ax; require constraint { ${every('a.', 'w.m >= 0.0')} } require constraint { ${sum('a.')} <= 4.0 } }`;
  it('break a design whose parts keep their promises', async () => {
    const parts: Ask = (...of) => `${REFINED(...of)} part car : Car { part :>> ax { satisfy Low; } satisfy Top; }`;
    const said = async (m: Model): Promise<string[]> => [(await refinementReport(m)).groups[0]!.outcome, (await faultTreeReport(m)).groups[0]!.outcome];
    expect(await said(await named(parts))).toEqual(['not-refined', 'top-event-open']);
    expect(await said(await several(parts))).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('break a requirement derived from another', async () => {
    const derived: Ask = (parts, sum, every) => `part def Car { ${parts} } requirement Top { subject c : Car; require constraint { ${every('c.', 'w.m <= 2.0')} } } requirement Low { subject c : Car; require constraint { ${every('c.', 'w.m >= 0.0')} } require constraint { ${sum('c.')} <= 4.0 } } derive requirement Low from Top;`;
    expect((await refinementReport(await several(derived), { via: 'derive' })).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
  }, 60_000);

  // Not all are at most 1, as with 4 and 0, and then nothing is promised of t.
  it('do not keep what another part assumes', async () => {
    const ask: Ask = (parts, _, every) => `part def Ax { ${parts} attribute t : Real; } part def Road { attribute x : Real; } part ax : Ax; part road : Road; bind road.x = ax.t; requirement Low { subject a : Ax; require constraint { not (${every('a.', 'w.m <= 1.0')}) } require constraint { (${every('a.', 'w.m > 1.0')}) implies a.t <= 2.0 } } requirement Need { subject r : Road; assume constraint { r.x <= 2.0 } require constraint { r.x == r.x } } satisfy Low by ax; satisfy Need by road;`;
    const said = async (m: Model): Promise<string[] | undefined> => (await composeReport(m)).result?.rows.map((r) => r.outcome);
    expect(await said(await named(ask))).toEqual(['refuted']);
    expect(await said(await several(ask)), 'what is promised is not read').toEqual(['open']);
  }, 60_000);

  it('are read as before where another value is left open', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} constraint k { ${sum('')} <= 4.0 } constraint l { ${every('', 'w.other <= 2.0')} } }`;
    const { results } = await verifyModel(await several(ask), { engine: 'smt', free: ['P::W::other'] });
    expect(results.map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::Car::k', 'proved'], ['P::Car::l', 'inconclusive']]);
  }, 60_000);
});
