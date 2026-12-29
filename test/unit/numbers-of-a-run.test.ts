/**
 * The numbers of a run are those the decimals of the text say, as they are in the checks: doubles round, and a guard that turns on what
 * rounding made of a value answers for another model. Where no exact reading is left (a root), what rounding may have changed is undecided.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { SimulationSession } from '../../src/semantics/simulate';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*; item def go; part def H { ${body} } }`, { fileName: 'm.sysml' })).model!;

async function machine(values: string, states: string) {
  const model = await load(`${values} exhibit state st { entry; then a; state a; state b; state c; ${states} }`);
  const id = model.all().find((x) => x.declaredName === 'st')!.id;
  const m = reachReport(model, { machineId: id } as any).machines[0]!;
  const run = runStateMachine(model, id, ['go']);
  return { model, id, unreached: m.states.unreachable.map((s) => s.name), open: m.undeterminedGuards.map((g) => g.transition.name), at: model.get(run.finalState!)?.declaredName, values: Object.fromEntries(run.valueStore) };
}
const BOTH = (yes: string, no: string): string => `transition t1 first a accept go if ${yes} then b; transition t2 first a accept go if ${no} then c;`;

describe('a guard is computed with the numbers written', () => {
  it.each([
    ['attribute now : Real = 1700000000.1; attribute started : Real = 1700000000.0;', 'now - started >= 0.1', 'now - started < 0.1'],
    ['attribute x : Real := 0.1; attribute y : Real := 0.2;', 'x + y == 0.3', 'x + y != 0.3'],
    ['attribute x : Real := 1.0;', 'x / 3.0 * 3.0 == x', 'x / 3.0 * 3.0 != x'],
    ['attribute x : Real := 1.0e17;', 'x + 1.0 > x', 'x + 1.0 <= x'],
    ['attribute x : Real := 0.3; attribute big : Real := 1.0e300;', '(x + big) - big == x', '(x + big) - big != x'],
  ])('%s if %s', async (values, yes, no) => {
    expect(await machine(values, BOTH(yes, no))).toMatchObject({ at: 'b', unreached: ['c'], open: [] });
    expect(await machine(values, BOTH(no, yes))).toMatchObject({ at: 'c', unreached: ['b'], open: [] });
  });

  it('and so is what a step assigns, however many there are', async () => {
    const tenth = 'transition t0 first a if x < 1.0 do assign x := x + 0.1 then a; transition t1 first a if x == 1.0 then b; transition t2 first a if x > 1.0 then c;';
    expect(await machine('attribute x : Real := 0.0;', tenth)).toMatchObject({ at: 'b', unreached: ['c'], open: [], values: { x: 1 } });
    // A third is kept as one, and not as the decimal its double prints as.
    const third = 'transition t0 first a accept go do assign y := x / 3.0 then b; transition t1 first b if y * 3.0 == 1.0 then c; transition t2 first b if y * 3.0 != 1.0 then a;';
    expect(await machine('attribute x : Real := 1.0; attribute y : Real := 0.0;', third)).toMatchObject({ at: 'c', open: [], values: { y: 1 / 3 } });
  });

  it('a constraint of the machine too, in a simulation', async () => {
    const model = await load('attribute x : Real := 1.0; exhibit state st { assert constraint c { x * 3.0 == 1.0 } entry; then a; state a; state b; transition t first a accept go do assign x := x / 3.0 then b; }');
    const s = new SimulationSession(model, model.all().find((x) => x.declaredName === 'st')!.id);
    expect(s.inject('go').constraints?.map((c) => c.status)).toEqual(['satisfied']);
  });
});

describe('a root beside a number of another size', () => {
  const ROOT = 'attribute two : Real := 2.0; attribute big : Real := 1.0e17;';
  it('is not decided by what rounding left of it', async () => {
    const open = await machine(ROOT, BOTH('two ^ 0.5 + big - big > 1.0', 'two ^ 0.5 + big - big <= 1.0'));
    expect(open).toMatchObject({ at: 'a', unreached: [], open: ['t1', 't2'] });
    expect(await machine(ROOT, BOTH('two ^ 0.5 > 1.4', 'two ^ 0.5 <= 1.4'))).toMatchObject({ at: 'b', unreached: ['c'], open: [] });
  });

  it('nor once a step has kept it', async () => {
    const got = await machine(`${ROOT} attribute r : Real := 0.0;`, 'transition t0 first a accept go do assign r := two ^ 0.5 + big - big then b; transition t1 first b if r > 1.0 then c; transition t2 first b if r <= 1.0 then a;');
    expect(got).toMatchObject({ at: 'b', open: ['t1', 't2'] });
  });

  it('nor in a check', async () => {
    const model = await load(`attribute two : Real = 2.0; attribute big : Real = 1.0e17; attribute k : Real = two ^ 0.5 + big - big;
      assert constraint c1 { two ^ 0.5 + big - big > 1.0 } assert constraint c2 { two ^ 0.5 + big - big <= 1.0 } assert constraint c3 { k <= 1.0 }
      assert constraint c4 { two ^ 0.5 > 1.4 } assert constraint c5 { two ^ 0.5 * 1000.0 - 1000.0 < 415.0 }`);
    const got = checkConstraints(model);
    expect(got.map((c) => c.result)).toEqual(['unknown', 'unknown', 'unknown', 'satisfied', 'satisfied']);
    expect(got[0]!.message).toContain('nearer to one another than the rounding of their calculation');
  });
});
