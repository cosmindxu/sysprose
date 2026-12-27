/**
 * The machine is the outermost state, also where only the states inside it own transitions.
 *
 * SysML v2 §7.18.2: the state a state holds is entered "on completion of the entry action", so a run of the outer state performs its
 * entry first and stands in the state its entry leads to. Walked by itself, a state inside starts from values no run gives it.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { executionReport } from '../../src/api/analytics';
import { runStateMachine } from '../../src/semantics/execute';
import { behaviouralLaneCensus, machineRootOf } from '../../src/semantics/fault-tree';
import { reachReport, stateMachinesIn } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def E; ${body} }`, { fileName: 'om.sysml' })).model;
const machines = (model: any): string[] => stateMachinesIn(model).map((m) => model.qualifiedName(m.id));
const walked = (model: any): { name: string; whole: boolean; unreachable: string[]; dead: string[] }[] =>
  reachReport(model).machines.map((m) => ({ name: m.machine.name, whole: m.exhaustive, unreachable: m.states.unreachable.map((s) => s.name), dead: m.transitions.dead.map((t) => t.name ?? '') }));

const INNER = 'state s1 { entry; then a; state a; state b; transition t first a accept e : E if g == 2 then b; }';
const OUTER = `part def D { attribute g : Integer := 0; exhibit state st { entry assign g := 2; then s1; ${INNER} } }`;

describe('a machine that owns no transition itself', () => {
  it('is the machine, and its entry is performed before its states are entered', async () => {
    const model = await load(OUTER);
    expect(machines(model)).toEqual(['P::D::st']);
    expect(walked(model)).toEqual([{ name: 'st', whole: true, unreachable: [], dead: [] }]);
    // the run agrees
    expect(runStateMachine(model, stateMachinesIn(model)[0]!.id, ['E']).activeStates.map((s) => model.get(s).declaredName)).toEqual(['b']);
  });

  it('as a definition, and two levels down', async () => {
    const model = await load(`state def M { attribute g : Integer := 0; entry assign g := 1; then m; state m { entry assign g := g + 1; then s1; ${INNER} } }`);
    expect(machines(model)).toEqual(['P::M']);
    expect(walked(model)).toEqual([{ name: 'M', whole: true, unreachable: [], dead: [] }]);
  });

  it('a parallel state that no run enters is unreachable with all it holds', async () => {
    const model = await load(
      'part def D { attribute g : Integer := 0; exhibit state st { entry assign g := 2; then s1; state s1; state s10 parallel { state r { entry; then c; state c; state d; transition t first c accept e : E then d; } } } }',
    );
    expect(machines(model)).toEqual(['P::D::st']);
    expect(walked(model)).toEqual([{ name: 'st', whole: true, unreachable: ['s10', 'r', 'c', 'd'], dead: ['t'] }]);
  });

  it('a parallel state it starts in has the values its entry gives', async () => {
    const model = await load(
      'part def D { attribute g : Integer := 0; exhibit state st { entry assign g := 2; then p; state p parallel { state r { entry; then c; state c; state d; transition t first c accept e : E if g == 2 then d; } } } }',
    );
    expect(walked(model)).toEqual([{ name: 'st', whole: true, unreachable: [], dead: [] }]);
  });

  it('a state def written inside is a machine of its own, and one that holds nothing else is none', async () => {
    const def = 'state def Inner { entry; then a; state a; state b; transition t first a accept e : E then b; }';
    expect(machines(await load(`state def Outer { ${def} }`))).toEqual(['P::Outer::Inner']);
    expect(machines(await load(`state def Outer { entry; then s1; ${INNER.replace(' if g == 2', '')} ${def} }`))).toEqual(['P::Outer', 'P::Outer::Inner']);
  });

  it('every reader of the machines asks the outer one', async () => {
    const model = await load(OUTER);
    const st = stateMachinesIn(model)[0]!.id;
    const inner = model.all().find((e: any) => e.declaredName === 's1').id;
    const asked = behaviourReport(model, { machineId: st, pattern: 'pattern=cover, scope=globally, p=state b' });
    expect(asked.properties.map((p) => p.claim)).toEqual(['covered']);
    const run = executionReport(model).stateMachines.find((r) => r.stateMachine.id === st)!;
    expect([run.triggers.length, run.transitionCount, run.finalState]).toEqual([1, 1, model.all().find((e: any) => e.declaredName === 'b').id]);
    expect(behaviouralLaneCensus(model).machines).toBe(1);
    expect(machineRootOf(model, inner)?.id).toBe(st);
  });
});
