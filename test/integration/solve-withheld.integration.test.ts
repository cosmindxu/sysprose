/**
 * The functions that solve for values say of a relation what `check` says of it: where what it reads has another value than the one
 * it is read with, or a flow brings one, there is no word.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { evaluateModel, executeModel } from '../../src/semantics/execute';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { checkConstraintsNumeric, solveFeasible } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';

const said = async (text: string): Promise<Record<string, unknown>> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${text} }`, { fileName: 'p.sysml' });
  const words = (rows: readonly { id: string; result: string }[]): Record<string, string> => Object.fromEntries(rows.map((r) => [model!.get(r.id)?.declaredName ?? r.id, r.result]));
  const found = solveFeasible(model!);
  return { check: words(new ModelApi(model!).checkConstraints()), numeric: words(checkConstraintsNumeric(model!)), evaluated: words(evaluateModel(model!).constraints), executed: words(executeModel(model!).constraints), feasible: found.decided ? found.feasible : undefined };
};
const alike = (words: Record<string, string>, feasible: boolean | undefined) => ({ check: words, numeric: words, evaluated: words, executed: words, feasible });

describe('Solve says of a relation what the check says of it', () => {
  // v.m is 5, and n is another name of it, so 5 as well.
  const TWO_NAMES = 'part def Q { attribute m : Real default = 1.0; } part def R :> Q { attribute n redefines m default = 2.0; } part v : R { attribute :>> Q::m = 5.0; }';
  it('none, where what is read has another value than the one it is read with', async () => {
    expect(await said(`${TWO_NAMES} constraint k { v.n == 5.0 }`)).toEqual(alike({ k: 'unknown' }, undefined));
    expect(await said(`${TWO_NAMES} constraint k { v.n <= 3.0 }`)).toEqual(alike({ k: 'unknown' }, undefined));
  }, 60_000);

  // u begins at 1 and is 3 once the flow has carried.
  const FLOW = 'part def A { out attribute y : Real = 3.0; } part def B { in attribute u : Real default = 1.0; } part def S { part a : A; part b : B; flow from a.y to b.u; } part s : S;';
  // What runs the model says it of the number it begins with.
  const atStart = (name: string, word: string) => ({ evaluated: { [name]: word }, executed: { [name]: word } });
  it('none, where a flow brings another value, whatever is asked of it', async () => {
    expect(await said(`${FLOW} constraint low { s.b.u <= 2.0 }`)).toEqual(alike({ low: 'unknown' }, undefined));
    expect(await said(`${FLOW} constraint high { s.b.u >= 2.0 }`)).toEqual(alike({ high: 'unknown' }, undefined));
    expect(await said(`${FLOW} constraint any { s.b.u <= 9.0 }`)).toEqual({ ...alike({ any: 'unknown' }, undefined), ...atStart('any', 'satisfied') });
    expect(await said(`${FLOW} constraint none { s.b.u >= 9.0 }`)).toEqual({ ...alike({ none: 'unknown' }, undefined), ...atStart('none', 'violated') });
  }, 60_000);

  const budget = (cap: string, demand: string): string => `attribute cap : Real = ${cap}; connection l connect a to b { @SysproseVerification::LinkBudget { attribute capacity = "cap"; attribute unit = "kB/s"; } } flow f from a to b { @SysproseVerification::LinkBudget { attribute demand = "${demand}"; attribute unit = "kB/s"; } } allocate f to l;`;
  const budgetOf = async (text: string): Promise<string[]> => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; ${text} }`);
    return (await linkBudgetReport(model!)).rows.map((r) => `${r.verdict}: ${r.detail}`);
  };
  it('and the budget of a link whose demand has another value than the one it is read with', async () => {
    const of = (demand: string): Promise<string[]> => budgetOf(`${TWO_NAMES} part a; part b; ${budget('3.0', demand)}`);
    expect(await of('v.n')).toEqual([expect.stringMatching(/^undecided: it is read with /)]);
    expect(await of('v.m')).toEqual(['refuted: demand exceeds capacity']);
  }, 60_000);
  it('and the budget of a link whose demand a flow changes', async () => {
    const verdict = (cap: string): Promise<string[]> => budgetOf(FLOW.replace(' part s : S;', '').replace('flow from', `${budget(cap, 'b.u')} flow from`));
    expect(await verdict('2.0')).toEqual([expect.stringMatching(/^undecided: .*`flow from P::S::a::y to P::S::b::u` carries a value here/)]);
    expect(await verdict('9.0')).toEqual([expect.stringMatching(/^undecided: /)]);
    expect(await verdict('0.5')).toEqual([expect.stringMatching(/^undecided: /)]);
  }, 60_000);
});
