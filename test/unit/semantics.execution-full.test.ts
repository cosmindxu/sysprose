/**
 * Fuller behavioral-execution semantics (deepened {@link runActionFlow} /
 * {@link runStateMachine} + the unified {@link executeBehavior}):
 *
 *  1. COMPOSITE / CALL actions — a nested/invoked sub-flow executes recursively,
 *     recording enter/exit markers and exposing its result parameters.
 *  2. OBJECT / ITEM-FLOW data passing — values flow along ItemFlows between
 *     output and input pins (A → B → C computes downstream).
 *  3. HIERARCHICAL state machines — composite entry cascades outer→inner and
 *     exit inner→outer; a history pseudostate resumes the last-active substate.
 *  4. ORTHOGONAL regions — a join fires only when every region is complete.
 *  5. TIMED transitions — an after(n) edge fires once the discrete clock passes n.
 *  6. Unified executeBehavior dispatch.
 *  7. What every reader of a run makes of steps it inherits, of steps in no order, of time and of changes: the answer the text
 *     gives, or that it cannot tell and why (the relations asked of every surface are in `test/support/run-cases.ts`).
 */

import { describe, it, expect, vi } from 'vitest';
import { Model, ModelFactory, type ElementRecord } from '@core/index';
import { runActionFlow, runStateMachine, executeBehavior } from '../../src/semantics/index';
import { loadModelText } from '../../src/text/load';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { SysmlApiServer } from '../../src/api/rest';
import { executeModel, type StateStep } from '../../src/semantics/execute';
import { Performed } from '../../src/semantics/performed';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { isSimulatable, simulateStateMachine, SimulationSession } from '../../src/semantics/simulate';

/* ─────────────────── 1. composite / call sub-behavior ─────────────────── */

describe('runActionFlow — composite action executes its sub-flow', () => {
  function build(): { model: Model; outerId: string; subId: string } {
    const m = new Model();
    const f = new ModelFactory(m);
    const outer = f.actionDef('Outer');
    const start = m.create('InitialNode', { ownerId: outer.id });
    // `sub` is a COMPOSITE action owning its own initial → compute → done flow.
    const sub = f.action('sub', outer.id);
    m.create('AttributeUsage', { ownerId: sub.id, declaredName: 'o', attrs: { direction: 'out' } });
    const subStart = m.create('InitialNode', { ownerId: sub.id });
    const compute = m.create('AssignmentActionUsage', {
      ownerId: sub.id,
      declaredName: 'compute',
      attrs: { target: 'o', value: '6 * 7' },
    });
    const subDone = m.create('DoneNode', { ownerId: sub.id });
    f.succession(subStart.id, compute.id, sub.id);
    f.succession(compute.id, subDone.id, sub.id);
    const done = m.create('DoneNode', { ownerId: outer.id });
    f.succession(start.id, sub.id, outer.id);
    f.succession(sub.id, done.id, outer.id);
    return { model: m, outerId: outer.id, subId: sub.id };
  }

  const { model, outerId, subId } = build();
  const trace = runActionFlow(model, outerId);
  const ids = trace.steps.map((s) => s.id);

  it('records an enter marker for the sub-behavior', () => {
    const enter = trace.steps.find((s) => s.event === 'enter' && s.subBehaviorId === subId);
    expect(enter).toBeDefined();
    expect(enter!.depth).toBe(1);
  });

  it('records an exit marker carrying the produced result parameter', () => {
    const exit = trace.steps.find((s) => s.event === 'exit' && s.subBehaviorId === subId);
    expect(exit).toBeDefined();
    expect(exit!.produced).toEqual({ o: 42 });
  });

  it('executes the nested sub-flow (its assignment step appears)', () => {
    const assign = trace.steps.find((s) => s.note === 'o = 42');
    expect(assign).toBeDefined();
    expect(assign!.depth).toBe(1);
  });

  it('orders enter → sub-steps → exit', () => {
    const enterIdx = trace.steps.findIndex((s) => s.event === 'enter');
    const exitIdx = trace.steps.findIndex((s) => s.event === 'exit');
    const assignIdx = trace.steps.findIndex((s) => s.note === 'o = 42');
    expect(enterIdx).toBeLessThan(assignIdx);
    expect(assignIdx).toBeLessThan(exitIdx);
  });

  it('makes the sub result available to the caller and reports recursion depth', () => {
    expect(trace.valueStore.get('o')).toBe(42);
    expect(trace.depth).toBe(1);
    expect(trace.complete).toBe(true);
    // The nested nodes are not flattened onto the parent flow before the marker.
    expect(ids[0]).toBeDefined();
  });
});

describe('runActionFlow — `perform x;` runs the performed action (SysML v2 §7.17.6)', () => {
  function build(referenced: boolean) {
    const m = new Model();
    const f = new ModelFactory(m);
    const holder = f.actionDef('Holder');
    const inner = f.action('inner', holder.id);
    m.create('AttributeUsage', { ownerId: inner.id, declaredName: 'o', attrs: { direction: 'out' } });
    const s0 = m.create('InitialNode', { ownerId: inner.id });
    const c = m.create('AssignmentActionUsage', { ownerId: inner.id, declaredName: 'compute', attrs: { target: 'o', value: '6 * 7' } });
    const d0 = m.create('DoneNode', { ownerId: inner.id });
    f.succession(s0.id, c.id, inner.id);
    f.succession(c.id, d0.id, inner.id);
    const outer = f.actionDef('Outer');
    const start = m.create('InitialNode', { ownerId: outer.id });
    const call = m.create('PerformActionUsage', { ownerId: outer.id, attrs: { actionKind: 'perform' } });
    if (referenced) m.create('ReferenceSubsetting', { ownerId: call.id, source: [call.id], target: [inner.id] });
    const done = m.create('DoneNode', { ownerId: outer.id });
    f.succession(start.id, call.id, outer.id);
    f.succession(call.id, done.id, outer.id);
    return { m, outer: outer.id, inner: inner.id };
  }
  it('opens the referenced action as a sub-behavior', () => {
    const { m, outer, inner } = build(true);
    const trace = runActionFlow(m, outer);
    expect(trace.steps.find((st) => st.event === 'enter' && st.subBehaviorId === inner)).toBeDefined();
  });
  it('a perform with no reference stays a leaf', () => {
    const { m, outer } = build(false);
    expect(runActionFlow(m, outer).steps.some((st) => st.event === 'enter')).toBe(false);
  });
});

/* ─────────────────── 2. object / item-flow data passing ───────────────── */

describe('runActionFlow — item-flow data passing between pins', () => {
  function build() {
    const m = new Model();
    const f = new ModelFactory(m);
    const pipe = f.actionDef('Pipe');
    const start = m.create('InitialNode', { ownerId: pipe.id });
    // A: produces output pin oA = 5.
    const A = f.action('A', pipe.id);
    const oA = m.create('AttributeUsage', { ownerId: A.id, declaredName: 'oA', attrs: { direction: 'out', value: 5 } });
    // B: reads input pin iB, writes output pin oB = iB.
    const B = m.create('AssignmentActionUsage', { ownerId: pipe.id, declaredName: 'B', attrs: { target: 'oB', value: 'iB' } });
    const iB = m.create('AttributeUsage', { ownerId: B.id, declaredName: 'iB', attrs: { direction: 'in' } });
    const oB = m.create('AttributeUsage', { ownerId: B.id, declaredName: 'oB', attrs: { direction: 'out' } });
    // C: reads input pin iC, computes result = iC * 2.
    const C = m.create('AssignmentActionUsage', { ownerId: pipe.id, declaredName: 'C', attrs: { target: 'result', value: 'iC * 2' } });
    const iC = m.create('AttributeUsage', { ownerId: C.id, declaredName: 'iC', attrs: { direction: 'in' } });
    const done = m.create('DoneNode', { ownerId: pipe.id });
    f.succession(start.id, A.id, pipe.id);
    f.succession(A.id, B.id, pipe.id);
    f.succession(B.id, C.id, pipe.id);
    f.succession(C.id, done.id, pipe.id);
    // Item flows: A.oA → B.iB and B.oB → C.iC.
    m.create('ItemFlow', { ownerId: pipe.id, source: [oA.id], target: [iB.id] });
    m.create('ItemFlow', { ownerId: pipe.id, source: [oB.id], target: [iC.id] });
    return { model: m, pipeId: pipe.id, ids: { oA: oA.id, iB: iB.id, oB: oB.id, iC: iC.id } };
  }

  const { model, pipeId, ids } = build();
  const trace = runActionFlow(model, pipeId);

  it('delivers A output 5 to B input pin (by name and by id)', () => {
    expect(trace.valueStore.get('iB')).toBe(5);
    expect(trace.valueById.get(ids.iB)).toBe(5);
  });

  it('passes B output downstream to C input pin', () => {
    expect(trace.valueStore.get('oB')).toBe(5);
    expect(trace.valueStore.get('iC')).toBe(5);
    expect(trace.valueById.get(ids.iC)).toBe(5);
  });

  it('computes the downstream result 5 * 2 = 10', () => {
    expect(trace.valueStore.get('result')).toBe(10);
    expect(trace.complete).toBe(true);
  });
});

/* ─────────────────── 3. hierarchical state machine ────────────────────── */

describe('runStateMachine — composite state cascades entry/exit actions', () => {
  function build() {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('M');
    const active = f.state('Active', sm.id); // composite
    m.create('ActionUsage', { ownerId: active.id, declaredName: 'enterActive', attrs: { stateSubaction: 'entry' } });
    m.create('ActionUsage', { ownerId: active.id, declaredName: 'exitActive', attrs: { stateSubaction: 'exit' } });
    const s1 = f.state('s1', active.id);
    m.create('ActionUsage', { ownerId: s1.id, declaredName: 'enterS1', attrs: { stateSubaction: 'entry' } });
    m.create('ActionUsage', { ownerId: s1.id, declaredName: 'exitS1', attrs: { stateSubaction: 'exit' } });
    const s2 = f.state('s2', active.id);
    m.create('ActionUsage', { ownerId: s2.id, declaredName: 'enterS2', attrs: { stateSubaction: 'entry' } });
    f.transition(s1.id, s2.id, { ownerId: active.id, trigger: 'go' });
    const done = f.state('Done', sm.id);
    f.transition(active.id, done.id, { ownerId: sm.id, trigger: 'finish' });
    return { model: m, smId: sm.id, ids: { active: active.id, s1: s1.id, s2: s2.id, done: done.id } };
  }

  const { model, smId, ids } = build();
  const res = runStateMachine(model, smId, ['finish']);
  const perf = res.performed.map((p) => p.name);
  const at = (n: string) => perf.indexOf(n);

  it('cascades entry actions outer → inner on entry', () => {
    expect(at('enterActive')).toBeGreaterThanOrEqual(0);
    expect(at('enterS1')).toBeGreaterThan(at('enterActive'));
    // s2 was never entered.
    expect(perf).not.toContain('enterS2');
  });

  it('cascades exit actions inner → outer when leaving the composite', () => {
    expect(at('exitS1')).toBeGreaterThanOrEqual(0);
    expect(at('exitActive')).toBeGreaterThan(at('exitS1'));
  });

  it('enters the composite via its initial substate and leaves to the outer target', () => {
    expect(res.visited).toContain(ids.active);
    expect(res.visited).toContain(ids.s1);
    expect(res.finalState).toBe(ids.done);
  });
});

/* ─────────────────── 3b. history pseudostate ──────────────────────────── */

describe('runStateMachine — history pseudostate resumes the last substate', () => {
  function build(history: boolean) {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef(history ? 'H' : 'NoH');
    const active = m.create('StateUsage', {
      declaredName: 'Active',
      ownerId: sm.id,
      attrs: history ? { history: true } : {},
    });
    const s1 = f.state('s1', active.id);
    const s2 = f.state('s2', active.id);
    f.transition(s1.id, s2.id, { ownerId: active.id, trigger: 'go' });
    const idle = f.state('Idle', sm.id);
    f.transition(active.id, idle.id, { ownerId: sm.id, trigger: 'out' });
    f.transition(idle.id, active.id, { ownerId: sm.id, trigger: 'back' });
    return { model: m, smId: sm.id, ids: { s1: s1.id, s2: s2.id } };
  }

  it('resumes s2 (the last-active substate) on re-entry with history', () => {
    const { model, smId, ids } = build(true);
    const res = runStateMachine(model, smId, ['go', 'out', 'back']);
    expect(res.finalState).toBe(ids.s2);
    expect(res.activeStates).toContain(ids.s2);
    expect(res.visited[res.visited.length - 1]).toBe(ids.s2);
  });

  it('restarts at the initial substate s1 without history', () => {
    const { model, smId, ids } = build(false);
    const res = runStateMachine(model, smId, ['go', 'out', 'back']);
    expect(res.finalState).toBe(ids.s1);
  });
});

/* ─────────────────── 4. orthogonal regions: completion per region ─────── */

describe('runStateMachine — orthogonal regions complete when every region is final', () => {
  function build(withJoin: boolean) {
    const m = new Model();
    const f = new ModelFactory(m);
    const par = m.create('StateDefinition', { declaredName: 'Par', attrs: { parallel: true } });
    const r1 = f.state('r1', par.id);
    const a1 = f.state('a1', r1.id);
    const a1f = m.create('StateUsage', { declaredName: 'a1f', ownerId: r1.id, attrs: { kind: 'final' } });
    f.transition(a1.id, a1f.id, { ownerId: r1.id, trigger: 't1' });
    const r2 = f.state('r2', par.id);
    const b1 = f.state('b1', r2.id);
    const b2f = m.create('StateUsage', { declaredName: 'b2f', ownerId: r2.id, attrs: { kind: 'final' } });
    f.transition(b1.id, b2f.id, { ownerId: r2.id, trigger: 't2' });
    if (withJoin) {
      const allDone = f.state('AllDone', par.id);
      m.create('TransitionUsage', { ownerId: par.id, source: [par.id], target: [allDone.id], attrs: { kind: 'join' } });
    }
    return { model: m, parId: par.id, ids: { a1f: a1f.id, b1: b1.id, b2f: b2f.id } };
  }

  it('is not complete until every region is at a final state', () => {
    const { model, parId, ids } = build(false);
    const res = runStateMachine(model, parId, ['t1']);
    expect(res.complete).toBe(false);
    expect(res.activeStates).toContain(ids.a1f);
    expect(res.activeStates).toContain(ids.b1);
  });

  it('is complete once both regions reach a final state', () => {
    const { model, parId, ids } = build(false);
    const res = runStateMachine(model, parId, ['t1', 't2']);
    expect(res.complete).toBe(true);
    expect(res.activeStates).toEqual([ids.a1f, ids.b2f]);
  });

  it('a join transition out of the parallel machine fires once every region is final (SysML v2 §7.18.2)', () => {
    const { model, parId, ids } = build(true);
    const before = runStateMachine(model, parId, ['t1']);
    expect(before.unopened).toBeUndefined();
    expect(before.activeStates).toEqual([ids.a1f, ids.b1]); // one region final: the join waits
    const res = runStateMachine(model, parId, ['t1', 't2']);
    expect(res.unopened).toBeUndefined();
    expect(res.fired[res.fired.length - 1].trigger).toBe('');
    expect(res.activeStates.map((x: string) => model.get(x)!.declaredName)).toEqual(['AllDone']);
  });
});

/* ─────────────────── 5. timed transitions ─────────────────────────────── */

describe('runStateMachine — after(n) timed transition fires when the clock passes n', () => {
  function build() {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Timer');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'after(5)' });
    return { model: m, smId: sm.id, ids: { s0: s0.id, s1: s1.id } };
  }

  it('does not fire before the clock reaches n', () => {
    const { model, smId, ids } = build();
    const res = runStateMachine(model, smId, [{ advance: 3 }]);
    expect(res.clock).toBe(3);
    expect(res.finalState).toBe(ids.s0);
    expect(res.fired).toHaveLength(0);
  });

  it('fires once the clock advances past n', () => {
    const { model, smId, ids } = build();
    const res = runStateMachine(model, smId, [{ advance: 3 }, { advance: 3 }]);
    expect(res.clock).toBe(6);
    expect(res.finalState).toBe(ids.s1);
    expect(res.fired).toHaveLength(1);
    expect(res.fired[0].trigger).toBe('after(5)');
  });
});

/* ─────────────────── 6. unified executeBehavior ───────────────────────── */

describe('executeBehavior — unified dispatch', () => {
  it('dispatches an action flow and returns action steps + value store', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const act = f.actionDef('Calc');
    const start = m.create('InitialNode', { ownerId: act.id });
    const assign = m.create('AssignmentActionUsage', { ownerId: act.id, attrs: { target: 'x', value: '3 + 4' } });
    const done = m.create('DoneNode', { ownerId: act.id });
    f.succession(start.id, assign.id, act.id);
    f.succession(assign.id, done.id, act.id);

    const exec = executeBehavior(m, act.id);
    expect(exec.kind).toBe('action');
    expect(exec.complete).toBe(true);
    expect(exec.valueStore.get('x')).toBe(7);
    expect(exec.steps.length).toBeGreaterThan(0);
  });

  it('dispatches a state machine and returns active/final states', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('SM');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go' });

    const exec = executeBehavior(m, sm.id, { triggers: ['go'] });
    expect(exec.kind).toBe('state');
    expect(exec.finalState).toBe(s1.id);
    expect(exec.activeStates).toContain(s1.id);
    expect(exec.steps.some((s) => s.id === s1.id)).toBe(true);
  });
});

/* ─────────────────── 7. every reader of a run ─────────────────── */

{
const load = async (body: string): Promise<Model> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; private import SI::*; ${body} }`);
  if (!model) throw new Error(`does not load: ${body}`);
  return model;
};
const named = (m: Model, name: string): ElementRecord => m.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true)!;
const XG = 'attribute x : Integer := 0; attribute g : Integer := 0;';

/** What each reader of a run of `st` says of it: the names of the states it stands in at the end, or `-` and the reason. */
function everyRun(m: Model, steps: readonly StateStep[]): Record<string, string> {
  const st = named(m, 'st').id;
  const names = (ids: readonly string[]): string => ids.map((id) => m.get(id)?.declaredName ?? '?').join();
  const run = runStateMachine(m, st, [...steps]);
  const script = steps.map((s) => (typeof s === 'string' ? { event: s } : s));
  const sim = simulateStateMachine(m, st, script).samples.at(-1)!;
  const session = new SimulationSession(m, st);
  for (const s of script) session.step(s);
  const last = session.trace.at(-1)!;
  const told = (why: string | undefined, ids: readonly string[]): string => (why === undefined ? names(ids) : `- ${why}`);
  const b = executeBehavior(m, st, { triggers: [...steps] });
  return {
    run: told(run.unopened ?? run.undecided?.[0], run.activeStates),
    simulation: told(sim.unopened ?? sim.undecided?.[0], sim.activeStates),
    session: told(last.unopened ?? last.undecided?.[0], last.activeStates),
    behaviour: told(b.unfinished?.[0], b.activeStates ?? []),
  };
}
const all = (m: Model, steps: readonly StateStep[], want: string): void => {
  const got = everyRun(m, steps);
  expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, want])));
};

describe('a machine and what it inherits (SysML v2 §7.6.3, §7.18.2)', () => {
  const D = 'state def D { entry; then a; state a; state b; transition t first a accept go then b; }';

  it('has no transition written in it and is run with those of what it is of, subsets or exhibits', async () => {
    const m0 = 'state m0 { entry; then a; state a; state b; transition first a accept go then b; }';
    for (const text of [`${D} part h { exhibit state st : D; }`, `${D} part h { exhibit state st : D {} }`, `part h { ${m0} exhibit state st :> m0; }`, `part h { ${m0} exhibit state st ::> m0; }`, `${D} state def E :> D; part h { state st : E; }`]) {
      const m = await load(text);
      all(m, [], 'a');
      all(m, ['go'], 'b');
      expect(isSimulatable(m, named(m, 'st').id), text).toBe(true);
      expect(simulationReport(m, 'st').trace?.samples.at(-1)?.activeStateNames).toEqual(['b']);
      // Asked for by itself it is walked; of the whole model, what it is of is reported once.
      expect(reachReport(m, { scopeId: named(m, 'st').id }).machines.map((r) => [r.machine.name, r.exhaustive, r.states.reachable.map((s) => s.name)])).toEqual([['st', true, ['a', 'b']]]);
      expect(reachReport(m, {}).machines.map((r) => r.machine.name)).not.toContain('st');
    }
    const m = await load(`part h { ${m0} exhibit m0; }`);
    const exhibited = m.all().find((e) => e.eClass === 'ExhibitStateUsage')!;
    expect(runStateMachine(m, exhibited.id, ['go']).activeStates).toEqual([named(m, 'b').id]);
  });

  it('is performed as a parallel one where all it holds is of a parallel one, and refused where the two are mixed', async () => {
    const Q = 'state def Q parallel { state r1 { entry; then a; state a; state b; transition first a accept go then b; } state r2 { entry; then c; state c; } }';
    all(await load(`${Q} part h { exhibit state st : Q; }`), ['go'], 'b,c');
    const got = everyRun(await load(`${Q} part h { exhibit state st : Q { state z; } }`), ['go']);
    for (const [reader, said] of Object.entries(got)) expect(said, reader).toContain('are not both `parallel`');
  });

  it('is not run where it states anew what it cannot be read together with, whichever reader is asked', async () => {
    const m = await load(`state def E { entry; then a; state a { entry action e0; } state b; transition t first a accept go do action { } then b; }
      part h { ${XG} exhibit state st : E { state c; transition :>> t first a accept go then c; } }`);
    const got = everyRun(m, ['go']);
    for (const [reader, said] of Object.entries(got)) {
      expect(said, reader).toMatch(/^- P::h::st is not run: .*redefines a member of a general machine/);
      expect(said, reader).toContain('does not read such a machine together with what it inherits');
    }
    expect(executeModel(m).traces.find((t) => t.name === 'st')?.state?.unopened).toContain('is not run');
    expect(executionReport(m).stateMachines.find((s) => s.stateMachine.id === named(m, 'st').id)?.unopened).toContain('is not run');
    const rest = new SysmlApiServer(m).apiFetch('GET', '/analytics/execution');
    expect(JSON.stringify(rest.body)).toContain('does not read such a machine together');
    expect(simulationReport(m, 'st')).toMatchObject({ ran: false });
    expect(reachReport(m, { scopeId: named(m, 'st').id }).machines[0]!.unsupported.map((u) => u.construct)).toContain('machine-boundary');
  });

  it('states a parameter of its definition again, and is `parallel` beside a definition that holds no state', async () => {
    all(await load(`item def V; state def S { in v : V; } part h { state st : S { in v : V; entry; then a; state a; state b; transition first a accept go then b; } }`), ['go'], 'b');
    all(await load(`state def S; part h { state st : S parallel { state r1 { entry; then a; state a; state b; transition first a accept go then b; } state r2 { entry; then c; state c; } } }`), ['go'], 'b,c');
  });

  it('has what two generals share once, where one has it from the other', async () => {
    all(await load(`${D} part h { state m0 : D; exhibit state st : D :> m0; }`), ['go'], 'b');
  });

  it('has a step its definition states anew, in place of the one that has it from another', async () => {
    const T = 'state def T { entry; then a; state a; state b; transition t first a accept go then b; }';
    const T2 = `${T} state def T2 :> T { state c; transition :>> t first a accept go then c; }`;
    const E = 'state e; transition first c accept go then e;';
    for (const [text, events, at, walked] of [
      [`${T2} part h { exhibit state st : T2; }`, ['go'], 'c', 'a,c'],
      [`${T2} part h { exhibit state st : T2 { ${E} } }`, ['go', 'go'], 'e', 'a,c,e'],
      [`${T2} state def T3 :> T2 { ${E} } part h { exhibit state st : T3; }`, ['go', 'go'], 'e', 'a,c,e'],
      [`${T2} state def T3 :> T2 { state e; transition :>> t first a accept go then e; } part h { exhibit state st : T3; }`, ['go'], 'e', 'a,e'],
    ] as const) {
      const m = await load(text);
      all(m, events, at);
      const walk = reachReport(m, { scopeId: named(m, 'st').id }).machines[0]!;
      expect([walk.exhaustive, walk.unsupported], text).toEqual([true, []]);
      expect([...walk.states.reachable.map((x) => x.name)].sort().join(), text).toBe(walked);
      expect(walk.states.unreachable.map((x) => x.name), text).toEqual(walked.includes('c') ? ['b'] : ['b', 'c']);
    }
  });

  it('says so where there is no state to open in', async () => {
    const m = await load('part h { exhibit state st; }');
    expect(executeBehavior(m, named(m, 'st').id)).toMatchObject({ kind: 'state', complete: false, unfinished: [expect.stringContaining('holds no state')] });
  });
});

describe('an action and the steps it inherits (SysML v2 §7.6.3, §7.17.2)', () => {
  const F = `action def F { first start; then assign x := x * 10 + 1; then assign x := x * 10 + 2; then done; }`;

  it('has no step written in it and is run with those of what it is of', async () => {
    const m = await load(`part h { ${XG} ${F} action ac : F; action def K { in k : Integer; out o : Integer; assign o := k * 2; } action other : K { in k = 5; } }`);
    const r = runActionFlow(m, named(m, 'ac').id);
    expect([r.valueStore.get('x'), r.complete, r.steps.length]).toEqual([12, true, 4]);
    expect(executeBehavior(m, named(m, 'ac').id)).toMatchObject({ kind: 'action', complete: true });
    expect(runActionFlow(m, named(m, 'other').id).valueStore.get('o')).toBe(10);
  });

  it('has steps of its own beside them: all are performed, and the values are told where no order changes them', async () => {
    const run = async (own: string): Promise<ReturnType<typeof runActionFlow>> => {
      const m = await load(`part h { ${XG} ${F} action ac { first start; then action f : F { ${own} } then done; } }`);
      return runActionFlow(m, named(m, 'ac').id);
    };
    const apart = await run('assign g := 5;');
    expect([apart.valueStore.get('x'), apart.valueStore.get('g'), apart.complete]).toEqual([12, 5, true]);
    const met = await run('assign x := x * 10 + 9;');
    expect(met.complete).toBe(false);
    expect(met.unread).toEqual([expect.stringMatching(/`assign x := .*` and `assign x := .*`: one changes a value the other reads or changes, and nothing in the text puts one before the other/), expect.anything()]);
  });

  it('does not perform what the states in it do', async () => {
    const m = await load(`part h { ${XG} state st { first start then a; state a { entry assign x := 7; } state b; transition first a accept go then b; } }`);
    const r = runActionFlow(m, named(m, 'st').id);
    expect([r.valueStore.get('x'), r.complete]).toEqual([undefined, false]);
    expect(r.unread?.[0]).toContain('it holds states');
  });

  it('gives a parameter it states again to the steps it inherits, at any depth', async () => {
    const m = await load(`part h { ${XG} action def K { in k : Integer default = 1; out o : Integer; assign o := k * 2; }
      action def N { in k : Integer default = 1; first start; then action s1 { assign x := k * 3; } then done; }
      action ac { first start; then action f : K { in k = 5; assign g := 1; } then assign x := f.o; then done; }
      action deep { first start; then action f : N { in k = 5; assign g := 1; } then done; } }`);
    for (const [name, x] of [['ac', 10], ['deep', 15]] as const) {
      const r = runActionFlow(m, named(m, name).id);
      expect([r.valueStore.get('x'), r.valueStore.get('g'), r.complete, r.unread], name).toEqual([x, 1, true, undefined]);
    }
  });

  it('is not put together with a loop it would also go round', async () => {
    const m = await load(`part h { ${XG} action lp loop { assign x := x + 1; } until x == 3; action ac :> lp { assign g := 5; } }`);
    const r = runActionFlow(m, named(m, 'ac').id);
    expect(r.complete).toBe(false);
    expect(r.unread?.join()).toContain('which is a loop or an `if`');
  });
});

describe('where an action ends (SysML v2 §7.17.3, §7.17.4)', () => {
  const run = async (steps: string): Promise<ReturnType<typeof runActionFlow>> => {
    const m = await load(`part h { ${XG} action ac { first start; ${steps} } }`);
    const r = runActionFlow(m, named(m, 'ac').id);
    const b = executeBehavior(m, named(m, 'ac').id);
    expect([b.complete, b.unfinished]).toEqual([r.complete, r.unread]);
    return r;
  };

  it('says which join was left waiting, and is not complete', async () => {
    const r = await run('then decide d; if g == 0 then a; if g != 0 then b; action a { assign x := 1; } action b { assign x := 2; } first a then j; first b then j; join j; then action c { assign x := 3; } then done;');
    expect([r.complete, r.valueStore.get('x')]).toEqual([false, 1]);
    expect(r.unread).toEqual([expect.stringContaining('`j`: 1 of the 2 successions into it was taken, and a join waits for every one of them')]);
  });

  it('says where it stopped before its `done`', async () => {
    const r = await run('then action a { assign x := 1; } if x == 2 then b; action b { assign x := 5; } then done;');
    expect(r.complete).toBe(false);
    expect(r.unread).toEqual(['ac: no way on was taken after `a`, so it stopped there and did not come to its `done`']);
  });

  it('is complete where a merge follows either way, and where every branch comes to its end', async () => {
    expect(await run('then decide d; if g == 0 then a; if g != 0 then b; action a { assign x := 1; } action b { assign x := 2; } first a then m; first b then m; merge m; then done;')).toMatchObject({ complete: true });
    const r = await run('then fork f; then a; then b; action a { assign x := 1; } then done; action b { assign g := 2; } then c; action c { assign g := g + 3; }');
    expect([r.complete, r.valueStore.get('g')]).toEqual([true, 5]);
  });
});

describe('a parallel state entered while the machine runs (SysML v2 §7.18.2)', () => {
  const P = 'state p parallel { state r1 { entry; then a; state a; state a2; transition first a then a2; } state r2 { entry; then c; state c; } }';

  it('takes the transitions of its regions that need no event at once, as where the machine opens in it', async () => {
    all(await load(`part h { exhibit state st { entry; then p; ${P} } }`), [], 'a2,c');
    all(await load(`part h { exhibit state st { entry; then q; state q; transition first q accept go then p; ${P} } }`), ['go'], 'a2,c');
    // Entered by a transition that needs no event itself, and by one that a wait sets off.
    all(await load(`part h { exhibit state st { entry; then q; state q; state q2; transition first q accept go then q2; transition first q2 then p; ${P} } }`), ['go'], 'a2,c');
    all(await load(`part h { exhibit state st { entry; then q; state q; transition first q accept after 2 then p; ${P} } }`), [{ advance: 2 }], 'a2,c');
  });

  it('goes on from there where that ends every region', async () => {
    const ends = 'state p parallel { state r1 { entry; then a; state a; transition first a then done; } state r2 { entry; then c; state c; transition first c then done; } }';
    all(await load(`part h { exhibit state st { entry; then q; state q; state z; transition first q accept go then p; ${ends} transition first p then z; } }`), ['go'], 'z');
  });
});

describe('two regions that take one event in either order', () => {
  it('counts a transition as taken where only the other order takes it, though both orders end alike', async () => {
    // e2 first in r1: its exit sets g, and the loop of r2 is not taken. First in r2: it is, and s7 is where it was.
    const m = await load(`part h { ${XG} state st parallel { state r1 { entry; then s5; state s4; state s5 { exit assign g := 1; } transition t3 first s5 accept e2 then s4; }
      state r2 { entry; then s7; state s7; transition t8 first s7 accept e2 if g == 0 then s7; } } }`);
    const r = reachReport(m).machines[0]!;
    expect([r.exhaustive, r.transitions.dead.map((t) => t.name)]).toEqual([true, []]);
    // Where neither order takes it, it is dead.
    const none = await load(`part h { ${XG} state st parallel { state r1 { entry; then s5; state s4; state s5 { exit assign g := 1; } transition t3 first s5 accept e2 then s4; }
      state r2 { entry; then s7; state s7; transition t8 first s7 accept e2 if g == 2 then s7; } } }`);
    expect(reachReport(none).machines[0]!.transitions.dead.map((t) => t.name)).toEqual(['t8']);
  });
});

describe('time passes from one wait to the next (SysML v2 §7.17.8: the delay is added to the time the trigger is evaluated)', () => {
  const st = (body: string): string => `part h { ${XG} exhibit state st { ${body} } }`;

  it('gives one advance of the clock what two of the same length together give', async () => {
    const m = await load(st('entry; then a; state a { entry assign x := x * 10 + 1; } state b { entry assign x := x * 10 + 2; } transition first a accept after 3 then b; transition first b accept after 2 then a;'));
    const id = named(m, 'st').id;
    for (const steps of [[7], [3, 4], [1, 1, 1, 1, 1, 1, 1], [6, 1]]) {
      all(m, steps.map((advance) => ({ advance })), 'a');
      const r = runStateMachine(m, id, steps.map((advance) => ({ advance })));
      expect([r.valueStore.get('x'), r.clock], steps.join()).toEqual([121, 7]);
    }
    all(m, [{ advance: 8 }], 'b');
  });

  it('takes the wait that is over first, of a state and of one inside it, and counts anew from there', async () => {
    const m = await load(st('entry; then c; state c { entry; then i; state i; } state o1; state o2; state o3; transition first c accept after 1 then o1; transition first c.i accept after 2 then o2; transition first o1 accept after 3 then o3;'));
    all(m, [{ advance: 3 }], 'o1');
    all(m, [{ advance: 4 }], 'o3');
  });

  it('counts in the regions of a parallel state one by one', async () => {
    const m = await load(st('entry; then p; state p parallel { state r1 { entry; then a; state a; state b; transition first a accept after 2 then b; transition first b accept after 2 then a; } state r2 { entry; then c; state c; state d; transition first c accept after 5 if g == 0 then d; } }'));
    all(m, [{ advance: 5 }], 'a,d');
    all(m, [{ advance: 7 }], 'b,d');
  });

  it('counts a second wait from the time of the first, with a step that needs no event between them', async () => {
    all(await load(st('entry; then a; state a; state b; state c; state d; transition first a accept after 2 then b; transition first b then c; transition first c accept after 2 then d;')), [{ advance: 4 }], 'd');
  });

  it('does not say whether a wait that was over while its guard was false is taken once it is true', async () => {
    const m = await load(st('entry; then a; state a { entry; then i; state i; state j; transition first i accept go do assign g := 1 then j; } state b; transition first a accept after 2 if g == 1 then b;'));
    all(m, ['go', { advance: 2 }], 'b');
    all(m, [{ advance: 2 }], 'i');
    for (const steps of [[{ advance: 2 }, 'go'], [{ advance: 2 }, 'go', { advance: 1 }]] as StateStep[][]) {
      for (const [reader, said] of Object.entries(everyRun(m, steps))) expect(said, reader).toMatch(/^- .*its wait was over while its guard `g == 1` was false/);
    }
  });

  it('stops, and says so, where the clock is to go through more waits than it counts', async () => {
    const m = await load(st('entry; then a; state a; state b; transition first a accept after 1 then b; transition first b accept after 1 then a;'));
    const r = runStateMachine(m, named(m, 'st').id, [{ advance: 100000 }]);
    expect(r.undecided?.join()).toContain('the run was stopped');
  });
});

describe('a change that has come (SysML v2 §7.17.8: sent when the condition turns true, or at once if it is true when first evaluated)', () => {
  const st = (body: string, attrs = XG): string => `part h { ${attrs} exhibit state st { ${body} } }`;

  it('is taken by every run on entry, with no event for it, and named as what set the step off', async () => {
    const m = await load(st('entry; then a; state a { entry assign g := 5; } state b { entry assign x := 2; } transition first a accept when g > 3 then b;'));
    all(m, [], 'b');
    all(m, ['when g > 3'], 'b');
    expect(runStateMachine(m, named(m, 'st').id, []).fired.map((f) => f.trigger)).toEqual(['when g > 3']);
    expect(simulateStateMachine(m, named(m, 'st').id, []).samples[0]!.fired.map((f) => f.trigger)).toEqual(['when g > 3']);
  });

  it('is waited for where the condition is false, and taken in the state the condition is true in', async () => {
    const m = await load(st('entry; then a; state a; state b; state c; transition first a accept when g > 3 then c; transition first a accept go do assign g := 5 then b; transition first b accept when g > 3 then c;'));
    all(m, [], 'a');
    all(m, ['when g > 3'], 'a');
    all(m, ['go'], 'c');
  });

  it('is taken beside states of states, after what needs no event', async () => {
    const m = await load(st('entry; then a; state a { entry; then i; state i; } state b { entry assign g := 5; } state c; state d; transition first a accept go then b; transition first b accept when g > 3 then c; transition first c then d;'));
    all(m, ['go'], 'd');
  });

  it('is not told where the condition has no value: whether the machine leaves at once is open', async () => {
    const m = await load(st('entry; then a; state a; state b; transition first a accept when t > 3.0 then b;', 'attribute t : Real;'));
    for (const [reader, said] of Object.entries(everyRun(m, []))) expect(said, reader).toMatch(/^- .*its guard `t > 3.0` is neither true nor false/);
  });

  it('leaves the walk every order with the other events, and a witness that has one first replays', async () => {
    const m = await load(st('entry; then a; state a; state b; state c; transition first a accept when g == 0 then b; transition first a accept go then c;'));
    all(m, ['go'], 'b');
    const claim = (p: string): string[] => behaviourReport(m, { machineId: named(m, 'st').id, pattern: `pattern=cover, scope=globally, p=${p}` }).properties.map((r) => r.claim);
    for (const p of ['state b', 'state c', 'trigger when g == 0']) expect(claim(p), p).toEqual(['covered']);
  });
});

describe('what an action leaves undone (SysML v2 §7.17.3, §7.17.10)', () => {
  const HOLDS = 'attribute x : Integer := 0; attribute y : Integer := 0; attribute g : Integer := 0; action known { }';
  /** The run of `steps`: how often each named step was performed, the values (`undefined` where it does not tell one), and what it says of itself. */
  const run = async (steps: string, start = 'first start;'): Promise<{ at: (n: string) => unknown; ran: (n: string) => number; complete: boolean; said: string }> => {
    const m = await load(`part h { ${HOLDS} action ac { ${start} ${steps} } }`);
    const r = runActionFlow(m, named(m, 'ac').id);
    const b = executeBehavior(m, named(m, 'ac').id);
    expect([b.complete, b.unfinished]).toEqual([r.complete, r.unread]);
    expect(r.complete).toBe(r.unread === undefined);
    return { at: (n) => (r.valueStore.has(n) ? r.valueStore.get(n) : 0), ran: (n) => r.steps.filter((s) => s.name === n && s.event === undefined).length, complete: r.complete, said: (r.unread ?? []).join('; ') };
  };

  describe('an action performed that is not found', () => {
    it.each([
      ['if g == 0 { perform nothing; }'],
      ['if g == 1 { assign x := 1; } else { perform nothing; }'],
      ['if g == 1 { assign x := 1; } else if g == 0 { perform nothing; }'],
      ['while g < 2 { perform nothing; then assign g := g + 1; }'],
      ['loop { perform nothing; } until g == 0;'],
      ['for i in 1..2 { perform nothing; }'],
      ['if g == 0 { for i in 1..2 { perform nothing; } }'],
      ['perform nothing;'],
    ])('is said, and the run is not complete: %s', async (step) => {
      const r = await run(`then ${step} then done;`);
      expect([r.complete, r.said]).toEqual([false, expect.stringContaining('`nothing` performs an action that is not found')]);
    });

    it('is no matter in a branch that is not taken, nor is one that is found', async () => {
      expect((await run('then if g == 1 { perform nothing; } then done;')).complete).toBe(true);
      expect((await run('then if g == 0 { perform known; } then done;')).complete).toBe(true);
    });
  });

  describe('a `terminate` with nothing after it: it ends the action it is written in, and no action around that one', () => {
    const END = 'assign g := g + 1; then terminate; then assign x := 7;';
    it.each([
      ['a branch', `then if g == 0 { ${END} } then assign y := 4; then done;`, 1, 4],
      ['an `else` branch', `then if g == 5 { assign x := 9; } else { ${END} } then assign y := 4; then done;`, 1, 4],
      ['each pass of a loop', `then while g < 3 { ${END} } then assign y := 4; then done;`, 3, 4],
      ['each pass of a loop with `until`', `then loop { ${END} } until g > 2; then assign y := 4; then done;`, 3, 4],
      ['each pass over a list', `then for i in 1..2 { ${END} } then assign y := 4; then done;`, 2, 4],
      ['a branch in a branch', `then if g == 0 { if x == 0 { ${END} } then assign y := 4; } then done;`, 1, 4],
      ['an action in the action', `then action s { first start; then ${END} } then assign y := 4; then done;`, 1, 4],
      ['an action with no start', `then action s { ${END} } then assign y := 4; then done;`, 1, 4],
      ['an action of a definition', `then action s : T; action def T { ${END} } first s then e; action e { assign y := 4; } then done;`, 1, 4],
      ['the action that is run', `then ${END} then assign y := 4; then done;`, 1, 0],
    ])('in %s: the steps after it there are not performed, and that is said', async (_where, steps, g, y) => {
      const r = await run(steps);
      expect([r.at('x'), r.at('g'), r.at('y'), r.complete]).toEqual([0, g, y, false]);
      expect(r.said).toMatch(/^`terminate` ends .*§7\.17\.10.*`assign x := 7`.* not performed$/);
    });

    it.each([
      ['a branch', 'then if g == 0 { assign g := 1; then terminate; } then assign y := 4; then done;', 1],
      ['a loop', 'then while g < 3 { assign g := g + 1; then terminate; } then assign y := 4; then done;', 3],
      ['an action in the action', 'then action s { assign g := 1; then terminate; } then assign y := 4; then done;', 1],
      ['the action that is run, on one way of a decision', 'then assign y := 4; then merge m; then assign g := g + 1; then decide; if g < 3 then m; else stop; action stop terminate;', 3],
    ])('as the last step of %s leaves nothing out', async (_where, steps, g) => {
      const r = await run(steps);
      expect([r.at('g'), r.at('y'), r.complete, r.said]).toEqual([g, 4, true, '']);
    });

    it.each([
      ['a fork', 'then fork f; then a; then b; action a { assign x := 1; } action b { assign g := 2; } then terminate;'],
      ['a fork, the other branch first', 'then fork f; then b; then a; action b { assign g := 2; } then terminate; action a { assign x := 1; }'],
      ['steps with no start', 'then action s { action a { assign x := 1; } action b { assign g := 2; } then terminate; } then done;'],
      ['a branch', 'then if g == 0 { assign x := 1; assign g := 2; then terminate; } then done;'],
    ])('does not say what a step beside it came to, in %s', async (_where, steps) => {
      const r = await run(steps);
      expect([r.at('x'), r.at('g'), r.complete]).toEqual([undefined, 2, false]);
      expect(r.said).toContain('nothing in the text puts');
    });

    const LATE = 'action a1 assign y := x; action t1 terminate; action l1 assign x := 5; first a1 then t1;';
    it.each<[string, string, string, Record<string, unknown>]>([
      ['a step beside it not performed yet', '', LATE, { x: undefined, y: undefined, g: 0 }],
      ['what was worked out from that further on', '', 'action a1 assign y := x; action a2 assign g := y; action t1 terminate; action l1 assign x := 5; first a1 then a2; first a2 then t1;', { x: undefined, y: undefined, g: undefined }],
      ['one in an action of the action', 'first start;', `then action s { ${LATE} } then assign g := 3; then done;`, { x: undefined, y: undefined, g: 3 }],
      ['one behind a decision', '', 'action a1 assign y := x; action t1 terminate; first a1 then t1; action l0 assign g := 1; decide d; first l0 then d; if g == 1 then l1; else l2; action l1 assign x := 5; action l2 assign g := 2;', { x: undefined, y: undefined, g: undefined }],
      ['a second `terminate` in no order with it', '', 'action a1 assign y := 4; action t1 terminate; first a1 then t1; action t2 terminate;', { x: 0, y: undefined, g: 0 }],
      ['a second one, in a branch', 'first start;', 'then if g == 0 { action a1 assign y := 4; then terminate; action t2 terminate; } then assign x := 3; then done;', { x: 3, y: undefined, g: 0 }],
      ['a decision that went by it', '', 'action l0 assign g := 1; decide d; first l0 then d; if x == 0 then p; else q; action p assign y := 1; action q assign y := 2; action t1 terminate; first p then t1; action l1 assign x := 5;', { x: undefined, y: undefined, g: 1 }],
      ['a step performed before it either way', '', 'action a1 assign y := 4; action t1 terminate; first a1 then t1; action l1 assign x := 5;', { x: undefined, y: 4, g: 0 }],
    ])('does not say what went by a step that may come before it: %s', async (_what, start, steps, values) => {
      const r = await run(steps, start);
      expect(Object.fromEntries(Object.keys(values).map((n) => [n, r.at(n)]))).toEqual(values);
      expect(r.complete).toBe(false);
    });

    it.each([
      ['in the action', 'then assign g := 1; then terminate known; then assign x := 7; then done;'],
      ['in a branch', 'then if g == 0 { assign g := 1; then terminate known; then assign x := 7; } then assign y := 4; then done;'],
      ['in an action in the action', 'then action s { assign g := 1; then terminate known; then assign x := 7; } then assign y := 4; then done;'],
      ['in a loop', 'then while g < 5 { assign g := g + 1; then terminate known; } then assign y := 4; then done;'],
    ])('that names what it ends stops the run, %s', async (_where, steps) => {
      const r = await run(steps);
      expect([r.at('x'), r.at('g'), r.at('y'), r.complete]).toEqual([0, 1, 0, false]);
      expect(r.said).toMatch(/^`terminate known` .*nothing after it was run$/);
    });
  });

  describe('a step that more than one succession leads to: it comes once, after every step they come from (§7.17.3: only a merge takes either)', () => {
    const AB = 'action a { assign x := 1; } action b { assign y := 2; }';
    it.each([
      ['with no start', `${AB} action c { assign g := g + 5; } first a then c; first b then c;`, '', [1, 5]],
      ['reading what both change', `${AB} action c { assign g := x + y; } first a then c; first b then c;`, '', [1, 3]],
      ['after a fork', `then fork f; then a; then b; ${AB} first a then c; first b then c; action c { assign g := x + y; } then done;`, 'first start;', [1, 3]],
      ['a chain of them', `${AB} action c { assign g := x + y; } action e { assign g := g + x; } first a then c; first b then c; first c then e; first a then e;`, '', [1, 4]],
      ['one written before them', `action c { assign g := x + y; } ${AB} first a then c; first b then c;`, '', [1, 3]],
      ['two successions from one step', 'action a { assign x := 1; } action c { assign g := g + x; } first a then c; first a then c;', '', [1, 1]],
      ['the start and a step after it', `first start then a; first start then c; first a then c; action a { assign x := 1; } action c { assign g := g + x; }`, '', [1, 1]],
      ['a statement', 'then fork f; then a; then b; action a { assign x := 1; } action b { assign y := 2; } action c assign g := g + x + y; first a then c; first b then c;', 'first start;', [1, 3]],
      ['a step with a guard, which holds', `${AB} action c { assign g := x + y; } first a if x == 1 then c; first b then c;`, '', [1, 3]],
      ['a merge, twice', `${AB} merge m; first a then m; first b then m; first m then c; action c { assign g := g + 1; }`, '', [2, undefined]],
    ])('%s', async (_what, steps, start, [times, g]) => {
      const r = await run(steps, start);
      expect([r.ran('c'), r.complete]).toEqual([times, g !== undefined]);
      if (g !== undefined) expect(r.at('g')).toBe(g);
    });

    it('has what it gives read by the steps after it, once', async () => {
      const r = await run(`${AB} action c { assign g := g + x + y; } first a then c; first b then c; first c then e; action e { assign y := g * 10; } then done;`, '');
      expect([r.at('g'), r.at('y'), r.ran('e'), r.complete]).toEqual([3, 30, 1, true]);
    });

    const WAITS = /`c`: 1 of the 2 successions into it was taken, and a step waits for every one of them: only a merge takes one of several \(SysML v2 §7\.17\.3\), so neither it nor what comes after it was performed/;
    it.each([
      ['two ways of a decision', `then decide d; if g == 0 then a; if g != 0 then b; ${AB} first a then c; first b then c; action c { assign g := 5; } then done;`],
      ['a decision and one of its ways', 'then decide d; if g == 0 then c; else a; action a { assign x := 1; } then c; action c { assign g := 5; } then done;'],
      ['a guard that does not hold', `then fork f; then a; then b; ${AB} first a if x == 7 then c; first b then c; action c { assign g := 5; }`],
    ])('waits where one of them does not come, and the run says so: %s', async (_what, steps) => {
      const r = await run(steps);
      expect([r.ran('c'), r.at('g'), r.complete]).toEqual([0, 0, false]);
      expect(r.said).toMatch(WAITS);
    });

    it('is not performed again by a step after it, without a merge', async () => {
      const r = await run('then action c { assign g := g + 1; } then decide d; if g < 3 then c; else e; action e { assign x := 1; } then done;');
      expect([r.ran('c'), r.complete, r.at('x')]).toEqual([0, false, 0]);
      expect(r.said).toMatch(WAITS);
      const merged = await run('then merge m; then action c { assign g := g + 1; } then decide d; if g < 3 then m; else e; action e { assign x := 1; } then done;');
      expect([merged.ran('c'), merged.at('g'), merged.at('x'), merged.complete]).toEqual([3, 3, 1, true]);
    });

    it('is led to by a decision once, whichever of two guards holds', async () => {
      const r = await run('then decide d; if g == 0 then c; if g == 1 then c; else b; action b { assign y := 1; } action c { assign g := g + 5; } then done;');
      expect([r.ran('c'), r.at('g'), r.complete]).toEqual([1, 5, true]);
    });

    it('is the end of the action where every branch comes to it', async () => {
      const r = await run(`then fork f; then a; then b; ${AB} first a then done; first b then done;`);
      expect([r.at('x'), r.at('y'), r.complete]).toEqual([1, 2, true]);
    });

    it('goes on from a named `if` along every succession out of it', async () => {
      const r = await run(`then action i if g == 0 { assign g := 1; } first i then a; first i then b; ${AB} first a then c; first b then c; action c { assign g := x + y; }`);
      expect([r.ran('a'), r.ran('b'), r.ran('c'), r.at('g'), r.complete]).toEqual([1, 1, 1, 3, true]);
    });

    it('says which steps nothing leads to because they only lead to each other', async () => {
      const r = await run('action a { assign x := 1; } action b { assign y := 2; } first a then b; first b then a;', '');
      expect([r.ran('a'), r.complete, r.said]).toEqual([0, false, '`a` and `b`: nothing in the text leads to them from a first step, so they were not run']);
    });

    it('waits the same in an action of the action, and in what it performs', async () => {
      const r = await run(`then action s { ${AB} action c { assign g := x + y; } first a then c; first b then c; } then action q : P; then done; action def P { action c2 { assign g := g + 1; } action u { } action w { } first u then c2; first w then c2; }`);
      expect([r.ran('c'), r.ran('c2'), r.complete]).toEqual([1, 1, true]);
      expect(r.at('g')).toBe(4);
    });
  });

  describe('a step that is two kinds of step at once: a redefinition specialises what it redefines (§7.6.3)', () => {
    const D0 = (s1: string): string => `action def D0 { action s0 assign g := 1; then ${s1} then action s2 assign y := 9; }`;
    it.each([
      ['an assignment, a `terminate`', 'action s1 terminate;', 'action :>> s1 assign x := 1;'],
      ['an assignment, a send', 'action s1 send known to q;', 'action :>> s1 assign x := 1;'],
      ['an assignment, an accept', 'action s1 accept known;', 'action :>> s1 assign x := 1;'],
      ['an assignment, an `if`', 'action s1 if g == 1 { assign x := 3; }', 'action :>> s1 assign x := 1;'],
      ['an assignment, a loop', 'action s1 while x < 2 { assign x := x + 1; }', 'action :>> s1 assign x := 1;'],
      ['an `if`, a `terminate`', 'action s1 terminate;', 'action :>> s1 if g == 1 { assign x := 1; }'],
      ['an `if`, an assignment', 'action s1 assign x := 5;', 'action :>> s1 if g == 1 { assign x := 1; }'],
      ['an action, a `terminate`', 'action s1 terminate;', 'action :>> s1 { assign x := 1; }'],
      ['an action with nothing in it, a `terminate`', 'action s1 terminate;', 'action :>> s1;'],
      ['an action, an assignment', 'action s1 assign x := 5;', 'action :>> s1 { assign x := 1; }'],
      ['a `perform`, a `terminate`', 'action s1 terminate;', 'perform action p :>> s1 { assign x := 1; }'],
      ['an assignment, one of a type that ends', 'action s1 : L;', 'action :>> s1 assign x := 1;'],
    ])('is not performed, and no value that rests on it is told: %s', async (_what, base, own) => {
      const m = await load(`part h { ${HOLDS} part q; action def L { terminate; } ${D0(base)} action ac : D0 { ${own} } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.get('g'), r.valueStore.get('x'), r.valueStore.get('y'), r.valueStore.has('y'), r.complete]).toEqual([1, undefined, undefined, true, false]);
      expect(r.unread!.join('; ')).toContain('nothing in the text says how the two are one step');
    });

    it('is not told either for an `if` that redefines one with steps, though what comes after both is', async () => {
      const m = await load(`part h { ${HOLDS} ${D0('action s1 { assign x := 5; }')} action ac : D0 { action :>> s1 if g == 1 { assign x := 1; } } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.has('x'), r.valueStore.get('x'), r.valueStore.get('y'), r.complete]).toEqual([true, undefined, 9, false]);
    });

    it.each([
      ['', 'first start; then perform lib.s1; then assign y := x + 1; then done;'],
      [' in a branch', 'first start; then if g == 0 { perform lib.s1; } then assign y := x + 1; then done;'],
    ])('is no matter for one that performs an assignment written elsewhere: it does what that does%s', async (_where, steps) => {
      const m = await load(`part h { ${HOLDS} action lib { action s1 assign x := 5; } action ac { ${steps} } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.get('x'), r.valueStore.get('y'), r.complete]).toEqual([5, 6, true]);
    });

    it('over two redefinitions, in a nested action and by an action of its own', async () => {
      const m = await load(`part h { ${HOLDS} action def D0 { first start; then action s1 terminate; then action s2 assign y := 9; } action def D1 :> D0 { action s1b :>> s1; } action ac : D1 { action :>> s1b assign x := 1; } action a2 { first start; then action n : D1 { action :>> s1b assign x := 1; } then assign g := 2; } }`);
      const a = runActionFlow(m, named(m, 'ac').id);
      expect([a.valueStore.has('y'), a.valueStore.get('y'), a.complete]).toEqual([true, undefined, false]);
      const b = runActionFlow(m, named(m, 'a2').id);
      expect([b.valueStore.has('y'), b.valueStore.get('y'), b.valueStore.get('g'), b.complete]).toEqual([true, undefined, 2, false]);
    });

    it.each([
      ['a plain step', 'action s1;', 'action :>> s1 assign x := 1;'],
      ['a plain step, by an action', 'action s1;', 'action :>> s1 { assign x := 1; }'],
      ['one of its kind', 'action s1 assign x := 5;', 'action :>> s1 assign x := 1;'],
      ['a plain step, by an `if`', 'action s1;', 'action :>> s1 if g == 1 { assign x := 1; }'],
    ])('is no matter where the text settles it: %s', async (_what, base, own) => {
      const m = await load(`part h { ${HOLDS} ${D0(base)} action ac : D0 { ${own} } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.get('g'), r.valueStore.get('x'), r.valueStore.get('y'), r.complete]).toEqual([1, 1, 9, true]);
    });
  });

  describe('a performed assignment that is written elsewhere changes the feature it names there (§7.17.6)', () => {
    const LIB = 'part lib { attribute x : Integer := 0; action s1 assign x := 5; }';
    const AC = (p: string): string => `action ac { first start; then ${p} then action s3 assign z := x; }`;
    // The last is the x of the action, which nothing changes where it is another one and that is told from the one changed.
    it.each<[string, string, number | undefined]>([
      ['of a part', `part h { attribute x : Integer := 1; attribute z : Integer := 0; ${LIB} ${AC('perform lib.s1;')} }`, 1],
      ['of a part, in a branch', `part h { attribute x : Integer := 1; attribute z : Integer := 0; ${LIB} ${AC('if z == 0 { perform lib.s1; }')} }`, 1],
      ['of a part of a type', `part def L { attribute x : Integer := 0; action s1 assign x := 5; } part h { attribute x : Integer := 1; attribute z : Integer := 0; part lib : L; ${AC('perform lib.s1;')} }`, 1],
      ['of another part of its own type', `part def L { attribute x : Integer := 1; action s1 assign x := 5; } part def H :> L { attribute z : Integer := 0; part lib : L; ${AC('perform lib.s1;')} }`, undefined],
      ['of a package', `package Q { attribute x : Integer := 0; action s1 assign x := 5; } part h { attribute x : Integer := 1; attribute z : Integer := 0; ${AC('perform Q::s1;')} }`, undefined],
      ['that only reads one', `part h { attribute x : Integer := 1; attribute k : Integer := 100; attribute z : Integer := 0; action lib { attribute k : Integer := 7; action s1 assign x := k; } ${AC('perform lib.s1;')} }`, undefined],
      ['beside one of the action', `part h { attribute x : Integer := 1; attribute z : Integer := 0; action lib { action s1 assign x := 5; } ${AC('perform lib.s1;').replace('{', '{ attribute x : Integer := 0;')} }`, 0],
    ])('and where that is another feature the run is not complete, and takes neither for the other: %s', async (_where, text, x) => {
      const m = await load(text);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.has('z'), r.valueStore.get('z'), r.valueStore.has('x') ? r.valueStore.get('x') : x, r.complete]).toEqual([true, x, x, false]);
    });

    it.each([
      ['in an action beside it', 'part h { attribute x : Integer := 1; attribute z : Integer := 0; action lib { action s1 assign x := 5; }', '}'],
      ['in what the part is of', 'part def H { attribute x : Integer := 1; attribute z : Integer := 0; action lib { action s1 assign x := 5; } } part h : H {', '}'],
    ])('and is run where it is the same: %s', async (_where, before, after) => {
      const m = await load(`${before} ${AC('perform lib.s1;')} ${after}`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.get('x'), r.valueStore.get('z'), r.complete]).toEqual([5, 5, true]);
    });

    it.each([
      ['written in the part', LIB, ''],
      ['of its type', 'part lib : L;', 'part def L { attribute x : Integer := 0; action s1 assign x := 5; }'],
    ])('nor what is read from it by its path: %s', async (_where, lib, def) => {
      const m = await load(`${def} part h { attribute x : Integer := 1; attribute z : Integer := 0; ${lib} ${AC('perform lib.s1;').replace('z := x', 'z := lib.x')} }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.has('z'), r.valueStore.get('z'), r.complete]).toEqual([true, undefined, false]);
    });

    it('nor is a machine whose effect names it by a path', async () => {
      const m = await load(`part h { attribute x : Integer := 1; ${LIB} exhibit state st { entry; then a; state a; state b; transition first a accept go do lib.s1 then b; } }`);
      const r = simulationReport(m, named(m, 'st').id);
      expect([r.ran, r.message]).toEqual([false, expect.stringContaining('names an action by a path')]);
    });

    it.each<[string, string, string]>([
      ['entry', 'state b { entry lib.s1; }', ''],
      ['do', 'state b { do lib.s1; }', ''],
      ['exit', 'state b { exit lib.s1; }', ''],
      ['a step of an entry', 'state b { entry action e { perform lib.s1; } }', ''],
      ['effect', 'state b;', 'do action { perform lib.s1; }'],
    ])('nor is a machine that performs it run: %s', async (_how, b, effect) => {
      const of = async (lib: string) => {
        const m = await load(`part h { attribute x : Integer := 1; ${lib} exhibit state st { entry; then a; state a; ${b} state c; transition first a accept go ${effect} then b; transition first b accept on if x == 5 then c; } }`);
        return simulationReport(m, named(m, 'st').id);
      };
      const r = await of(LIB);
      expect([r.ran, r.message]).toEqual([false, expect.stringContaining('values are kept by name')]);
      if (_how !== 'do') expect((await of('action lib { action s1 assign x := 5; }')).ran).toBe(true);
    });
  });

  describe('what a step that was not run changes is not told under any name that leads to it', () => {
    const X = 'attribute x : Integer := 0;';
    const IN_A = `part a { ${X} part lib { action s1 assign x := 5; action s2 { assign x := 5; } } }`;
    const LIB = `part lib { ${X} action s1 assign x := 5; }`;
    const h = (held: string, steps: string): string => `part h { attribute y : Integer := 0; ${held} action ac { first start; then ${steps} } }`;
    const Y = 'then action s4 assign y :=';
    const run = async (text: string): Promise<[boolean, unknown, boolean]> => {
      const m = await load(text);
      const r = runActionFlow(m, named(m, 'ac').id);
      return [r.valueStore.has('y'), r.valueStore.get('y'), r.complete];
    };

    it.each([
      ['of a part further out', h(IN_A, `perform a.lib.s1; ${Y} a.x;`)],
      ['of a part further out, beside one of the same name', h(`attribute x : Integer := 1; ${IN_A}`, `perform a.lib.s1; ${Y} a.x;`)],
      ['of the type of that part', `part def L { ${X} part lib { action s1 assign x := 5; } } ${h('part a : L;', `perform a.lib.s1; ${Y} a.x;`)}`],
      ['of another part than the one that runs', `part g { ${X} action lib { action s1 assign x := 5; } } ${h('', `perform g.lib.s1; ${Y} g.x;`)}`],
      ['by a longer path', h(IN_A, `perform a.lib.s1; ${Y} h.a.x;`)],
      ['by a parameter', h(LIB, 'perform lib.s1; then action b { in i : Integer = lib.x; assign y := i; }')],
      ['by a parameter a binding holds to it', h(LIB, 'perform lib.s1; then action b { in i : Integer; bind i = lib.x; assign y := i; }')],
      ['by a binding from outside the step', h(LIB, 'perform lib.s1; then action b { in i : Integer; assign y := i; } bind lib.x = b.i;')],
      ['by a flow', h(LIB, 'perform lib.s1; then action b { in i : Integer; assign y := i; } flow lib.x to b.i;')],
      ['by the name of one that redefines it', `part def L { ${X} action s1 assign x := 5; } ${h('part lib : L { attribute w :>> x; }', `perform lib.s1; ${Y} lib.w;`)}`],
      ['by an alias of the part', h(`${LIB} alias l2 for lib;`, `perform lib.s1; ${Y} l2.x;`)],
      ['in a branch that is not decided', h(`attribute g : Boolean; ${IN_A}`, `if g { perform a.lib.s1; } ${Y} a.x;`)],
      ['by a step with steps', h(IN_A, `perform a.lib.s2; ${Y} a.x;`)],
      ['by a step with steps, beside one of the same name', h(`attribute x : Integer := 1; ${IN_A}`, `perform a.lib.s2; ${Y} a.x;`)],
      ['by an assignment to a path', h(LIB, `assign lib.x := 5; ${Y} lib.x;`)],
      ['of one of several parts of a type, which is not told', `part def L { ${X} part lib { action s1 assign x := 5; } action s2 { perform lib.s1; } } ${h('part a : L;', `perform a.s2; ${Y} a.x;`)}`],
      ['by an assignment to a path, in a step', h(LIB, `action n { assign lib.x := 5; } ${Y} lib.x;`)],
      ['by an assignment to a path, in a branch', h(`attribute g : Boolean; ${LIB}`, `if g { assign lib.x := 5; } ${Y} lib.x;`)],
      ['by an assignment to a path, through a binding', h(`attribute w : Integer; ${LIB} bind w = lib.x;`, `assign lib.x := 5; ${Y} w;`)],
      ['by an assignment to a path that leads back here', h(X, `assign h.x := 5; ${Y} x;`)],
    ])('%s', async (_how, text) => {
      expect(await run(text)).toEqual([true, undefined, false]);
    });

    it.each([
      ['of another part', h(`${LIB} part l2 { attribute x : Integer := 7; }`, `perform lib.s1; ${Y} l2.x;`)],
      ['of another part of the same type', `part def L { attribute x : Integer := 7; action s1 assign x := 5; } ${h('part lib : L; part l2 : L;', `perform lib.s1; ${Y} l2.x;`)}`],
      ['of another part, past an assignment to a path', h(`${LIB} part l2 { attribute x : Integer := 7; }`, `assign lib.x := 5; ${Y} l2.x;`)],
    ])('and one that nothing joins to it keeps its value: %s', async (_how, text) => {
      expect(await run(text)).toEqual([true, 7, false]);
    });

    it.each([
      ['an `out` read after it, in a step', h('', 'action n { action a { out o : Integer := 0; assign o := 5; } then assign y := a.o; }')],
      ['an `out` that flows on, in a step', h('', 'action n { action a { out o : Integer := 0; assign o := 5; } then action b { in i : Integer; assign y := i; } flow a.o to b.i; }')],
      ['an `out` bound to a parameter, in a step', h('', 'action n { action a { out o : Integer := 0; assign o := 5; } then action b { in i : Integer; assign y := i; } bind a.o = b.i; }')],
      ['an `out` bound to two parameters', h('attribute z : Integer := 0;', 'action a { out o : Integer := 0; assign o := 5; } then action b { in i : Integer; assign z := i; } then action c { in i : Integer; assign y := i; } bind a.o = b.i; bind a.o = c.i;')],
      ['an attribute of its own, two steps down', h('', 'action n { action a { attribute t : Integer := 0; assign t := 5; then assign y := t; } }')],
      ['an `out` of the name of the one around it', h('', 'action n { out o : Integer := 0; action a { out o : Integer := 0; assign o := 2; } then assign o := a.o + 3; } then assign y := n.o;')],
      ['two steps that hold steps of one name', h('attribute z : Integer := 0;', 'action n { action a { out o : Integer := 0; assign o := 2; } then action b { in i : Integer; assign z := i; } bind a.o = b.i; } then action k { action a { out o : Integer := 0; assign o := 3; } then action b { in i : Integer; assign y := i + 2; } bind a.o = b.i; }')],
      ['a performed action that holds such a step', h('action lib { action a { out o : Integer := 0; assign o := 5; } then assign y := a.o; }', 'perform lib;')],
      ['a call of one', h('action def F { in k : Integer; out o : Integer := 0; action a { out q : Integer := 0; assign q := k + 1; } then assign o := a.q; }', 'action p : F { in k = 4; } then assign y := p.o;')],
      ['a value a second performance starts anew', h('attribute x : Integer := 1; attribute c : Integer := 0;', 'merge m; then action a { out o : Integer := 5; if x != 3 { assign o := 4; } then assign x := 3; } then action u assign c := c + 1; then decide d; if c < 2 then m; else s; action s assign y := a.o;')],
    ])('and what is performed is told, and the run is complete: %s', async (_how, text) => {
      expect(await run(text)).toEqual([true, 5, true]);
    });

    it.each([
      ['an assignment to an alias', h(`${X} alias xa for x;`, `assign xa := 5; ${Y} x;`)],
      ['an assignment to an alias, in a step', h(`${X} alias xa for x;`, `action n { assign xa := 5; } ${Y} x;`)],
      ['what is read by an alias', h(`${X} alias xa for x;`, `assign x := 5; ${Y} xa;`)],
      ['an assignment to an alias, performed from elsewhere', h(`${X} alias xa for x; action lib { action s1 assign xa := 5; }`, `perform lib.s1; ${Y} x;`)],
    ])('an alias is another name of the one feature (§7.5.1): %s', async (_how, text) => {
      expect(await run(text)).toEqual([true, 5, true]);
    });

    it('and in a machine too', async () => {
      const m = await load(`part h { ${X} alias xa for x; exhibit state st { entry; then a; state a; state b; state c; transition first a accept go do assign xa := 5 then b; transition first b accept on if x == 5 then c; } }`);
      expect(m.get(runStateMachine(m, named(m, 'st').id, ['go', 'on']).finalState!)?.declaredName).toBe('c');
    });
  });

  describe('what flows from a value that is not told is not told (§7.16)', () => {
    const A = 'action a { out o : Integer := 0; assign o := 5; assign o := 6; }';
    const B = 'action b { in i : Integer; assign y := i; }';
    it.each<[string, string, Record<string, unknown>]>([
      ['a flow', `${A} then ${B} flow a.o to b.i;`, { y: undefined }],
      ['a flow to one with a value of its own', `${A} then action b { in i : Integer := 3; assign y := i; } flow a.o to b.i;`, { y: undefined }],
      ['and what is worked out from it', `${A} then ${B} then assign x := y + 1; then assign g := 4; flow a.o to b.i;`, { y: undefined, x: undefined, g: 4 }],
      ['a succession flow', `${A} ${B} succession flow a.o to b.i;`, { y: undefined }],
      ['a binding', `${A} then ${B} bind a.o = b.i;`, { y: undefined }],
      ['a value given in the step', `${A} then action b { in i : Integer = a.o; assign y := i; }`, { y: undefined }],
      ['a parameter of what is performed', `${A} then perform action p : F { in k = a.o; }`, { y: undefined }],
      ['a flow to a parameter of what is performed', `${A} then action p : F; flow a.o to p.k;`, { y: undefined }],
      ['one read after the step', `${A} then assign y := a.o;`, { y: undefined }],
      ['one of what is performed, read after it', 'action p : G; then assign y := p.o;', { y: undefined }],
      ['one of what is performed, by a flow', `action p : G; then ${B} flow p.o to b.i;`, { y: undefined }],
      ['several flows, one after the other', `${A} then action c { in i : Integer; out o : Integer := 0; assign o := i + 1; } then ${B} flow a.o to c.i; flow c.o to b.i;`, { y: undefined }],
      ['two flows out of one', `${A} then action c { in i : Integer; assign x := i; } then ${B} flow a.o to c.i; flow a.o to b.i;`, { x: undefined, y: undefined }],
      ['a step that a `terminate` may have cut', `action a { out o : Integer := 0; assign o := 5; then terminate; assign o := 6; } then ${B} flow a.o to b.i;`, { y: undefined }],
      ['a value lost on the way in', `action c { assign x := 1; assign x := 2; } then action a { out o : Integer := 0; assign o := x; } then ${B} flow a.o to b.i;`, { y: undefined }],
    ])('by %s', async (_what, steps, values) => {
      const m = await load(`part h { ${HOLDS} action def F { in k : Integer; assign y := k; } action def G { out o : Integer := 0; assign o := 5; assign o := 6; } action ac { first start; then ${steps} } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect(Object.fromEntries(Object.keys(values).map((n) => [n, r.valueStore.has(n) ? r.valueStore.get(n) : 0]))).toEqual(values);
      expect(r.complete).toBe(false);
    });

    it.each<[string, string, number]>([
      ['given anew after them', 'action a { out o : Integer := 0; action n { assign o := 5; assign o := 6; } then assign o := 7; }', 7],
      ['told all along', 'action a { out o : Integer := 0; assign o := 7; }', 7],
    ])('and one that is told is brought: %s', async (_what, a, y) => {
      const m = await load(`part h { ${HOLDS} action ac { first start; then ${a} then ${B} flow a.o to b.i; } }`);
      expect(runActionFlow(m, named(m, 'ac').id).valueStore.get('y')).toBe(y);
    });

    it('from a feature of the action itself, as its steps left it', async () => {
      const m = await load(`part h { ${HOLDS} action ac { attribute k : Integer := 0; first start; then assign k := 5; then ${B} flow k to b.i; } }`);
      const r = runActionFlow(m, named(m, 'ac').id);
      expect([r.valueStore.get('y'), r.complete]).toEqual([5, true]);
    });
  });

  describe('a machine that performs an action with a statement refused when it was read', () => {
    const LIB = 'action lib { action s1 assign y := 77; action s9 [1] assign x := 1; } action def L { action s9 [1] assign x := 1; }';
    it.each([
      ['by its effect', 'state b; transition first a accept go do lib then b;'],
      ['written in its effect', 'state b; transition first a accept go do action { action s1 assign y := 77; action s9 [1] assign x := 1; } then b;'],
      ['on entry', 'state b { entry lib; } transition first a accept go then b;'],
      ['by a type', 'state b { entry action e : L; } transition first a accept go then b;'],
      ['in a branch', 'state b { entry action e { if y == 0 { action s9 [1] assign x := 1; } } } transition first a accept go then b;'],
      ['one that is two kinds of step', 'state b { entry action e { action :>> t0 assign x := 1; } } action def T { action t0 { assign y := 4; } } transition first a accept go then b;'.replace(':>> t0', ':>> T::t0')],
    ])('says so and is not run: %s', async (_how, states) => {
      const m = await load(`part h { ${HOLDS} ${LIB} exhibit state st { entry; then a; state a; ${states} } }`);
      const r = simulationReport(m, named(m, 'st').id);
      expect([r.ran, r.message]).toEqual([false, expect.stringMatching(/refused (when the text was read|at load)|how the two are one step/)]);
    });
  });

  describe('steps in no order that touch one value (§7.17.2): the run tells no value of one order, and keeps every other', () => {
    const FORK = 'then fork f; then a; then b; first a then j; first b then j; join j;';
    it.each<[string, string, Record<string, unknown>, string]>([
      ['both change it', `${FORK} then assign y := 5; then done; action a { assign x := x * 10 + 1; } action b { assign x := x * 10 + 2; }`, { x: undefined, y: 5, g: 0 }, 'what `x` is'],
      ['one reads what the other changes', `${FORK} then assign y := 5; then done; action a { assign x := 5; } action b { assign g := x; }`, { x: undefined, g: undefined, y: 5 }, 'what `g` and `x` are'],
      ['a step after one of them, performed first, went by it', 'then fork f; then a; then b; action a { assign g := x; } then assign y := g; action b { assign x := 5; }', { x: undefined, g: undefined, y: undefined }, 'what `g`, `x` and `y` are'],
      ['a step after one of them did not', 'then fork f; then a; then b; action a { assign g := x; } then assign y := 4; action b { assign x := 5; }', { x: undefined, g: undefined, y: 4 }, 'what `g` and `x` are'],
      ['a decision after one of them went by it', 'then fork f; then a; then b; action a { assign g := x; } then decide d; if g == 0 then p; else q; action p { assign y := 1; } action q { assign y := 2; } action b { assign x := 5; }', { x: undefined, g: undefined, y: undefined }, 'are after them is not told'],
      ['a decision after one of them did, and its way is performed later', 'then fork f; then a; then b; action a { assign x := x + 1; } then decide d; if x == 1 then p; else q; action b { assign x := 5; } action p { assign y := 1; } action q { assign g := 2; }', { x: undefined, g: undefined, y: undefined }, 'are after them is not told'],
      ['what is worked out from it after them', `${FORK} then assign y := x + 1; then assign g := 3; then done; action a { assign x := 1; } action b { assign x := 2; }`, { x: undefined, y: undefined, g: 3 }, 'what `x` is'],
      ['it is given a value after them, the same in every order', `${FORK} then assign x := 9; then assign y := x + 1; then done; action a { assign x := 1; } action b { assign x := 2; }`, { x: 9, y: 10, g: 0 }, 'what `x` is'],
      ['a decision goes by a value given after them', `${FORK} then assign x := 9; then decide d; if x == 9 then p; else q; action a { assign x := 1; } action b { assign x := 2; } action p assign y := 1; action q assign y := 2;`, { x: 9, y: 1, g: 0 }, 'what `x` is'],
      ['it is given one after them in a branch, a loop or an action', `${FORK} then if g == 0 { assign x := 9; } then for i in 1..2 { assign y := i; } then action s { assign g := x; } then done; action a { assign x := 1; assign y := 1; } action b { assign x := 2; assign y := 5; }`, { x: 9, y: 2, g: 9 }, 'are after them'],
      ['it is changed after them by what it was', `${FORK} then assign x := x + 1; then assign y := 3; then done; action a { assign x := 1; } action b { assign x := 2; }`, { x: undefined, y: 3, g: 0 }, 'what `x` is'],
      ['it is given a value after them, in no order with a third', `${FORK} then assign x := 9; then done; action a { assign x := 1; } action b { assign x := 2; } first f then c; action c { assign y := x; }`, { x: undefined, y: undefined, g: 0 }, 'are after them'],
      ['it is given a value after one of them only', 'then fork f; then a; then b; action a { assign x := 1; } then assign x := 9; action b { assign x := 2; }', { x: undefined, y: 0, g: 0 }, 'what `x` is'],
      ['in a branch', 'then if g == 0 { assign x := x * 10 + 1; assign x := x * 10 + 2; assign y := 3; } then assign g := 4; then done;', { x: undefined, y: undefined, g: 4 }, 'was not run'],
      ['in a loop', 'then while g < 1 { assign x := x * 10 + 1; assign x := x * 10 + 2; then assign g := 1; } then assign y := 4; then done;', { x: undefined, g: undefined, y: 4 }, 'was not run'],
      ['in an action of the action', 'then action s { assign x := x * 10 + 1; assign x := x * 10 + 2; } then assign y := 4; then done;', { x: undefined, y: 4, g: 0 }, 'what `x` is'],
      ['a value one gives out', `${FORK} action a { out o : Integer := 0; assign o := 5; } action b { assign x := a.o; }`, { 'a.o': undefined, x: undefined, y: 0 }, 'are after them is not told'],
      ['a value a flow brings', 'then fork f; then a; then b; flow a.o to b.i; action a { out o : Integer := 0; assign o := 5; } action b { in i : Integer; assign x := i; }', { 'a.o': undefined, o: undefined, i: undefined, 'b.i': undefined, x: undefined, y: 0 }, 'are after them is not told'],
    ])('%s', async (_what, steps, values, said) => {
      const r = await run(steps);
      expect(Object.fromEntries(Object.keys(values).map((n) => [n, r.at(n)]))).toEqual(values);
      expect([r.complete, r.said]).toEqual([false, expect.stringContaining(said)]);
    });

    it.each<[string, string, Record<string, unknown>]>([
      ['changes what a step after the start does', 'then assign x := 4; assign x := x + 4; then assign y := 1;', { x: undefined, y: undefined, g: 0 }],
      ['changes what one reads', 'then assign y := x; then assign g := y; assign x := 4;', { x: undefined, y: undefined, g: undefined }],
      ['changes what a decision goes by', 'then decide d; if x == 0 then p; else q; action p assign y := 1; action q assign g := 2; assign x := 4;', { x: undefined, y: undefined, g: undefined }],
      ['touches nothing of theirs', 'then assign x := 4; then done; assign y := 4;', { x: 4, y: undefined, g: 0 }],
      ['ends the action', 'then assign x := 4; then done; terminate;', { x: undefined, y: 0, g: 0 }],
    ])('is not run where nothing leads to it from the start, and tells no value that it may change: one that %s', async (_what, steps, values) => {
      const r = await run(steps);
      expect(Object.fromEntries(Object.keys(values).map((n) => [n, r.at(n)]))).toEqual(values);
      expect([r.complete, r.said]).toEqual([false, expect.stringMatching(/nothing in the text leads to (it|them) from the start, so (it was|they were) not run/)]);
    });

    it.each([
      ['a step beside the loop reads what each round changes', 'action b assign y := x; action s0 assign x := 0; first s0 then m; merge m; then action a1 assign x := x + 1; then m;'],
      ['one beside it changes what each round gives', 'action b assign x := 7; action s0 assign y := 0; first s0 then m; merge m; then action a1 assign x := 1; then action a2 assign y := x; then m;'],
      ['two steps of each round change one value', 'merge m; then fork f; then a1; then a2; action s0; first s0 then m; action a1 assign x := x + 1; action a2 assign x := x * 2; join j; first a1 then j; first a2 then j; first j then m;'],
    ])('looks at each step performed a few times, however long the run: %s', async (_what, steps) => {
      const m = await load(`part h { ${HOLDS} action ac { ${steps} } }`);
      const looks = vi.spyOn(Performed.prototype, 'look');
      try {
        const of = (maxSteps: number): number => {
          looks.mockClear();
          const r = runActionFlow(m, named(m, 'ac').id, { maxSteps });
          expect([r.steps.length, r.valueStore.get('x'), new Set(r.unread).size]).toEqual([maxSteps, undefined, r.unread!.length]);
          return looks.mock.calls.length;
        };
        expect(of(500)).toBeLessThan(5 * 500);
        expect(of(2000)).toBeLessThan(5 * 2000);
      } finally {
        looks.mockRestore();
      }
    });

    it('does not go on by what a loop left that did not come to its end', async () => {
      const r = await run('then while x >= 0 { assign x := x + 1; } then assign y := x; then done;');
      expect([r.at('y'), r.ran('y'), r.complete]).toEqual([0, 0, false]);
      const open = await run('then while x < q { assign x := x + 1; } then assign y := x; then assign g := 2; then done;');
      expect([r.complete, open.at('x'), open.at('y'), open.at('g')]).toEqual([false, undefined, undefined, 2]);
      expect(open.said).toContain('did not evaluate to true or false, and what `x` is from there on is not told');
    });

    it('keeps them all where every order gives the same', async () => {
      const r = await run(`${FORK} then done; action a { assign x := x + 1; } action b { assign y := y + 2; }`);
      expect([r.at('x'), r.at('y'), r.complete]).toEqual([1, 2, true]);
    });
  });

  describe('an `if` with a declaration of its own (§7.17.11)', () => {
    it('is one step with what it is of, and its way is taken by its condition', async () => {
      const T = 'action def T { attribute k : Integer = 5; }';
      for (const decl of ['action w : T', 'action : T', 'action w [1]', 'action w']) {
        const r = await run(`then ${decl} if g == 0 { assign x := 1; } else { assign x := 2; } then assign y := x + 3; then done; ${T}`);
        expect([r.at('x'), r.at('y'), r.complete], decl).toEqual([1, 4, true]);
      }
      // What it has from its definition is not under a name of the run, as for a loop: not told.
      const reads = await run(`then action w : T if g == 0 { assign x := k; } then done; ${T}`);
      expect([reads.at('x'), reads.complete]).toEqual([undefined, false]);
    });

    it('is not told where it also has the steps of what it is of: the text does not say when they are performed', async () => {
      const r = await run('then action w : F if g == 0 { assign x := 1; } then assign y := 4; then done; action def F { assign g := 5; }');
      expect([r.complete, r.at('x'), r.at('g'), r.at('y')]).toEqual([false, undefined, undefined, 4]);
      expect(r.said).toContain('an `if` that also has the steps of');
      const nested = await run('then if x == 0 { action w : F if g == 0 { assign x := 1; } } then done; action def F { assign g := 5; }');
      expect([nested.complete, nested.said]).toEqual([false, expect.stringContaining('an `if` that also has the steps of')]);
    });

    it('is not performed as the effect of a transition where it has them', async () => {
      const m = await load(`action def F { assign g := 5; } part h { ${XG} exhibit state st { entry; then a; state a; state b; transition first a accept go do action { action w : F if g == 0 { assign x := 1; } } then b; } }`);
      for (const [reader, said] of Object.entries(everyRun(m, ['go']))) expect(said, reader).toMatch(/^- /);
    });
  });
});
}
