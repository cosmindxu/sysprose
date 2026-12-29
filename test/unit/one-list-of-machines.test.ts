/**
 * One rule for what a state machine is, in the walks, the runs, the execution report and the Simulation tab: the outermost state
 * is the machine, and a state inside it is no machine of its own (SysML v2 §7.18.2: it is performed as its machine comes to it).
 * Run by itself such a state started from values no run gives it. A machine that a part inside a state exhibits is the part's.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { isSimulatable, machinesToRun } from '../../src/semantics/simulate';
import { reachReport, stateMachinesIn } from '../../src/semantics/mc/explore';
import { useAppStore } from '../../src/ui/store';
import { machinesInsideSentence } from '../../src/semantics/mc/patterns';
import { noMachineRefusal } from '../../src/semantics/mc/report-lines';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def e; item def f; ${body} }`, { fileName: 'm.sysml' })).model;
const named = (m: any, n: string): any => m.all().find((x: any) => x.declaredName === n && x.attrs.isLibrary !== true);
const names = (m: any, ids: readonly string[]): string[] => ids.map((id) => m.get(id).declaredName);

const INNER = 'part h { attribute g : Integer := 0; exhibit state st { entry assign g := 2; then s1; state s1 { entry; then a; state a; state b; transition t first a accept e if g == 2 then b; } } }';
const machineOf = (name: string, to = ''): string => `exhibit state ${name} { entry; then c; state c; state d; transition u first c accept e ${to} then d; }`;

describe('one list of machines', () => {
  it('a state inside a machine is run by nothing on its own, and refused by its name in the words of reach', async () => {
    const m = await load(INNER);
    const s1 = named(m, 's1');
    expect(executionReport(m).stateMachines.map((r) => m.get(r.stateMachine.id).declaredName)).toEqual(['st']);
    expect(names(m, machinesToRun(m).map((x) => x.id))).toEqual(['st']);
    expect(isSimulatable(m, s1.id)).toBe(false);
    for (const asked of [s1.id, 'P::h::st::s1', 's1']) {
      const r = simulationReport(m, asked);
      expect([r.ran, r.trace]).toEqual([false, undefined]);
      expect(r.message).toBe(noMachineRefusal(m, s1.id)!.message);
    }
    expect(simulationReport(m).trace!.behaviorId).toBe(named(m, 'st').id);
  });

  it('a state def written inside a machine is one of its own everywhere', async () => {
    const m = await load('state def M { entry; then a; state a; state b; transition t first a accept e then b; state def N { entry; then c; state c; state d; transition u first c accept e then d; } }');
    const all = ['M', 'N'];
    expect(names(m, stateMachinesIn(m).map((x) => x.id))).toEqual(all);
    expect(names(m, machinesToRun(m).map((x) => x.id))).toEqual(all);
    expect(executionReport(m).stateMachines.map((r) => m.get(r.stateMachine.id).declaredName)).toEqual(all);
    expect(simulationReport(m, 'N').ran).toBe(true);
  });

  it('a usage of a machine can be run beside it', async () => {
    const m = await load('state def D { entry; then a; state a; state b; transition t first a accept e then b; } part h { exhibit state u1 : D; }');
    expect(names(m, machinesToRun(m).map((x) => x.id))).toEqual(['D', 'u1']);
    expect(simulationReport(m, 'u1').ran).toBe(true);
  });

  it('a machine of a part inside a state is a machine beside the one around it, and both are walked', async () => {
    for (const body of [
      `state s1 { entry; then a; state a; state b; transition t first a accept e then b; } part p { ${machineOf('q')} }`,
      `state s1 { entry; then a; state a { part p { ${machineOf('q')} } } state b; transition t first a accept e then b; }`,
    ]) {
      const m = await load(`part h { attribute g : Integer := 0; exhibit state st { entry; then s1; ${body} } }`);
      const r = reachReport(m, {});
      expect(r.machines.map((x) => x.machine.name)).toEqual(['st', 'q']);
      expect(r.machines.map((x) => [x.exhaustive, x.unsupported.length, x.states.reachable.map((s) => s.name).sort(), x.states.unreachable.length])).toEqual([
        [true, 0, ['a', 'b', 's1'], 0],
        [true, 0, ['c', 'd'], 0],
      ]);
      expect(executionReport(m).stateMachines.map((x) => m.get(x.stateMachine.id).declaredName)).toEqual(['st', 'q']);
      expect(names(m, machinesToRun(m).map((x) => x.id))).toEqual(['st', 'q']);
    }
  });

  it('where one of the two changes what the other reads, the other says nothing that rests on it, and a run says it is of one alone', async () => {
    const m = await load(`part h { attribute g : Integer := 0; exhibit state st { entry; then a; state a; state b; transition t first a accept f if g == 1 then b; part p { ${machineOf('q', 'do assign g := 1')} } } }`);
    const r = reachReport(m, {});
    expect(r.machines.map((x) => [x.machine.name, x.exhaustive, x.states.unreachable.length, x.transitions.dead.length])).toEqual([['st', false, 0, 0], ['q', true, 0, 0]]);
    expect(r.machines[0]!.undeterminedGuards[0]!.why).toMatch(/P::h::st::p::q.*changes `g`/);
    expect(simulationReport(m, 'st').trace!.samples.at(-1)!.undecided!.join()).toMatch(/of this machine alone: .*P::h::st::p::q.*changes `g`/);
    expect(simulationReport(m, 'q').trace!.samples.at(-1)!.undecided).toBeUndefined();
  });

  it('a machine that has all its steps from others is named, with why it is not walked', async () => {
    const D = 'state def D { entry; then a; state a; state b; transition t first a accept e then b; }';
    const of = async (body: string, scope?: string): Promise<[string[], [string, string][], string[]]> => {
      const m = await load(body);
      const r = reachReport(m, scope === undefined ? {} : { scopeId: named(m, scope).id });
      return [r.machines.map((x) => x.machine.name), r.notWalked.map((x) => [x.machine.name, x.why]), r.diagnostics.map((d) => d.message).filter((t) => t.includes('is not walked here'))];
    };
    const general = await of(`${D} state def MD :> D;`);
    expect(general.slice(0, 2)).toEqual([['D'], [['MD', 'all its transitions are those of `P::D`; asked for by its name, it is walked with them']]]);
    expect(general[2]).toHaveLength(1);
    expect(await of(`${D} state def MD :> D;`, 'MD')).toEqual([['MD'], [], []]);
    for (const [body, name] of [[`${D} state def MD { entry; then p; state p : D; }`, 'MD'], [`${D} part h { exhibit state st { entry; then p; state p { state q : D; } } }`, 'st']] as const) {
      const [machines, left] = await of(body);
      expect([machines, left.map((x) => x[0])], body).toEqual([['D'], [name]]);
      expect(left[0]![1]).toMatch(/^no transition is written in it, and its state `P::.*` has those of `P::D`/);
      const m = await load(body);
      expect(noMachineRefusal(m, named(m, name).id)!.message).toMatch(/is a state machine that is not walked: no transition/);
    }
    // what it says of the machines written inside such a definition does not name the definition
    const lone = await load(`${D} state def MD :> D { ${machineOf('q').replace('exhibit state', 'state def')} }`);
    expect(machinesInsideSentence(lone, named(lone, 'MD').id)).toBe('The machine written inside it, `P::MD::q`, is checked when it is named itself.');
    const plain = await load(`${D} state def MD :> D;`);
    expect(machinesInsideSentence(plain, named(plain, 'MD').id)).toBe('');
    // a usage of a machine is reported through that, one with states and no transition anywhere is none, and one of the list is not named twice
    for (const body of [`${D} part h { exhibit state u1 : D; }`, 'state def N { entry; then a; state a; } state M : N;', `${D} state def MD :> D { state c; transition first b accept e then c; }`]) expect((await of(body))[1], body).toEqual([]);
  });

  it('the Simulate button runs the machine that holds the selected state, and the tab starts one of the list', async () => {
    const m = await load(`part h { ${machineOf('other')} exhibit state st { entry; then s1; state s1 { entry; then a; state a; state b; transition t first a accept e then b; } } }`);
    const s1 = named(m, 's1').id;
    useAppStore.setState({ model: m, selectionId: s1, selectionIds: [s1], activeView: 'state' });
    useAppStore.getState().simulate();
    expect(useAppStore.getState().diagnostics[0]!.message).toContain('st');
    // The rows of the run: those about the model stay below them.
    expect(useAppStore.getState().diagnostics.filter((d) => d.ruleId === 'simulate').map((d) => d.message).join(' ')).not.toContain('other');
    useAppStore.getState().simStart(s1);
    expect(machinesToRun(m).map((x) => x.id)).toContain(useAppStore.getState().simTargetId);
  });
});
