import { describe, it, expect } from 'vitest';
import { Model, ModelFactory } from '@core/index';
import {
  SimulationSession,
  simulateStateMachine,
  isSimulatable,
  discoverTriggers,
  refusalStopsRun,
  refusedStepSentence,
  runStateMachine,
  setStatementKind,
  simulationAtRest,
  valueText,
  reportedValue,
  NOT_A_NUMBER,
  PAST_LARGEST,
  PAST_LOWEST,
} from '../../src/semantics/index';
import { answerCounts } from '../../src/semantics/answer';
import { loadModelText } from '../../src/text/load';
import { executeBehavior, executeModel } from '../../src/semantics/execute';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { reachReport, stateMachinesIn } from '../../src/semantics/mc/explore';

/** off --start--> running --stop--> off ; running --pause--> idle --resume--> running */
function vehicleSM(): { model: Model; smId: string; ids: Record<string, string> } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('VehicleStates');
  const off = f.state('off', sm.id);
  const running = f.state('running', sm.id);
  const idle = f.state('idle', sm.id);
  f.transition(off.id, running.id, { ownerId: sm.id, trigger: 'start' });
  f.transition(running.id, off.id, { ownerId: sm.id, trigger: 'stop' });
  f.transition(running.id, idle.id, { ownerId: sm.id, trigger: 'pause' });
  f.transition(idle.id, running.id, { ownerId: sm.id, trigger: 'resume' });
  return { model: m, smId: sm.id, ids: { off: off.id, running: running.id, idle: idle.id } };
}

describe('SimulationSession — interactive stepping', () => {
  it('captures an initial sample at the initial state, clock 0', () => {
    const { model, smId, ids } = vehicleSM();
    const s = new SimulationSession(model, smId);
    expect(s.trace.length).toBe(1);
    expect(s.trace[0].index).toBe(0);
    expect(s.trace[0].clock).toBe(0);
    expect(s.trace[0].activeStates).toEqual([ids.off]);
    expect(s.trace[0].activeStateNames).toEqual(['off']);
    expect(s.trace[0].event).toBeNull();
  });

  it('injects events, firing enabled transitions with per-step firing deltas', () => {
    const { model, smId, ids } = vehicleSM();
    const s = new SimulationSession(model, smId);
    const a = s.inject('start');
    expect(a.activeStates).toEqual([ids.running]);
    expect(a.event).toBe('start');
    expect(a.fired.map((f) => f.trigger)).toEqual(['start']);
    expect(a.fired[0].from).toBe(ids.off);
    expect(a.fired[0].to).toBe(ids.running);

    const b = s.inject('pause');
    expect(b.activeStates).toEqual([ids.idle]);
    expect(b.fired.length).toBe(1); // only the pause transition this step
  });

  it('stays consistent when a time advance is added AFTER named events', () => {
    // runStateMachine routes to the hierarchical interpreter once ANY step is
    // timed; adding advance() after events re-runs the whole script through it.
    // The event samples must stay consistent and the advance must not spuriously
    // re-fire earlier transitions (prefix-stable firing delta).
    const { model, smId, ids } = vehicleSM();
    const s = new SimulationSession(model, smId);
    s.inject('start');
    const pauseSample = s.inject('pause');
    expect(pauseSample.activeStates).toEqual([ids.idle]);
    const adv = s.advance(1);
    expect(adv.clock).toBe(1);
    expect(adv.activeStates).toEqual([ids.idle]); // unchanged (no timed transition)
    expect(adv.fired).toEqual([]); // the advance fires nothing new
  });

  it('a disabled trigger fires nothing and stays put', () => {
    const { model, smId, ids } = vehicleSM();
    const s = new SimulationSession(model, smId);
    s.inject('start'); // → running
    s.inject('pause'); // → idle
    const c = s.inject('start'); // not enabled from idle
    expect(c.fired.length).toBe(0);
    expect(c.activeStates).toEqual([ids.idle]);
  });

  it('discovers the injectable trigger alphabet and is simulatable', () => {
    const { model, smId } = vehicleSM();
    expect([...discoverTriggers(model, smId)].sort()).toEqual(['pause', 'resume', 'start', 'stop']);
    expect(isSimulatable(model, smId)).toBe(true);
    const attr = new Model();
    expect(isSimulatable(attr, 'nope')).toBe(false);
  });

  it('reset re-captures the initial sample and clears history', () => {
    const { model, smId, ids } = vehicleSM();
    const s = new SimulationSession(model, smId);
    s.inject('start');
    expect(s.trace.length).toBe(2);
    const init = s.reset();
    expect(s.trace.length).toBe(1);
    expect(init.activeStates).toEqual([ids.off]);
    expect(s.clock).toBe(0);
  });
});

describe('SimulationSession — orthogonal (parallel) machines', () => {
  /**
   * Two concurrent regions: Drive (declared first: d1 --on--> d2) and Lights
   * (declared second: l1 --go--> l2). the regions are performed together, one event
   * at a time, so injecting 'go' then 'on' reports each fire once — the per-step
   * delta stays an exact multiset diff, not a length slice.
   */
  function parallelSM() {
    const m = new Model();
    const f = new ModelFactory(m);
    const top = f.stateDef('Top');
    m.setAttrs(top.id, { parallel: true });
    const drive = f.state('Drive', top.id);
    const d1 = f.state('d1', drive.id);
    const d2 = f.state('d2', drive.id);
    f.transition(d1.id, d2.id, { ownerId: drive.id, trigger: 'on' });
    const lights = f.state('Lights', top.id);
    const l1 = f.state('l1', lights.id);
    const l2 = f.state('l2', lights.id);
    f.transition(l1.id, l2.id, { ownerId: lights.id, trigger: 'go' });
    return { m, topId: top.id, ids: { d2: d2.id, l2: l2.id } };
  }

  it('reports each region fire exactly once, in the right step (multiset delta)', () => {
    const { m, topId, ids } = parallelSM();
    const s = new SimulationSession(m, topId);
    const goStep = s.inject('go');
    expect(goStep.fired.map((f) => f.trigger)).toEqual(['go']);
    const onStep = s.inject('on');
    // The Drive 'on' fire is new THIS step (and not the stale 'go' duplicated).
    expect(onStep.fired.map((f) => f.trigger)).toEqual(['on']);
    // Both regions actually advanced.
    expect(onStep.activeStates).toContain(ids.d2);
    expect(onStep.activeStates).toContain(ids.l2);
    // Across the whole run each trigger fired exactly once.
    const allFires = s.trace.flatMap((sm) => sm.fired.map((f) => f.trigger));
    expect(allFires.sort()).toEqual(['go', 'on']);
  });
});

describe('SimulationSession — effects, guards, values', () => {
  it('seeds the initial value snapshot from the model literals, and initialStore overrides', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Seed');
    f.attribute('count', sm.id, { type: 'Integer', value: 0 });
    f.state('s0', sm.id);
    // Initial sample reflects the declared literal (count = 0), before any event.
    const s = new SimulationSession(m, sm.id);
    expect(s.trace[0].values.count).toBe(0);
    // initialStore overrides the literal on every re-run.
    const s2 = new SimulationSession(m, sm.id, { initialStore: { count: 42 } });
    expect(s2.trace[0].values.count).toBe(42);
  });

  it('transition effects mutate the value snapshot', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Counter');
    f.attribute('count', sm.id, { type: 'Integer', value: 0 });
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'inc', effect: 'count = count + 1' });
    f.transition(s1.id, s0.id, { ownerId: sm.id, trigger: 'inc2', effect: 'count = count + 10' });
    const s = new SimulationSession(m, sm.id);
    expect(s.inject('inc').values.count).toBe(1);
    expect(s.inject('inc2').values.count).toBe(11);
  });

  it('a guard becomes enabled once a prior effect sets its variable', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Gate');
    f.attribute('open', sm.id, { type: 'Boolean', value: false });
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    const s2 = f.state('s2', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'arm', effect: 'open = true' });
    f.transition(s1.id, s2.id, { ownerId: sm.id, trigger: 'go', guard: 'open' });
    const s = new SimulationSession(m, sm.id);
    s.inject('arm'); // open = true, now at s1
    const g = s.inject('go'); // guard open holds → fire
    expect(g.activeStates).toEqual([s2.id]);
    expect(g.values.open).toBe(true);
  });

  it('tracks live constraint status against the running values', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Speed');
    f.attribute('speed', sm.id, { type: 'Real', value: 0 });
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'floor', effect: 'speed = 120' });
    const limit = m.create('ConstraintUsage', {
      ownerId: sm.id,
      declaredName: 'limit',
      attrs: { expression: 'speed <= 100' },
    });
    const s = new SimulationSession(m, sm.id);
    const before = s.trace[0].constraints.find((c) => c.id === limit.id);
    expect(before?.status).toBe('satisfied'); // speed 0 ≤ 100
    const after = s.inject('floor').constraints.find((c) => c.id === limit.id);
    expect(after?.status).toBe('violated'); // speed 120 ≤ 100 → violated
  });

  /**
   * A `#prose` / `#prompt` statement binds nothing, so this panel has no status
   * to report for it — and the Problems panel is already silent about it. Two
   * surfaces calling the same statement `violated` and `not a constraint at all`
   * is a disagreement no author could explain.
   */
  it('leaves out a statement the author tagged as binding nothing', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Speed');
    f.attribute('speed', sm.id, { type: 'Real', value: 120 });
    f.state('s0', sm.id);
    const rule = m.create('ConstraintUsage', {
      ownerId: sm.id,
      declaredName: 'limit',
      attrs: { expression: 'speed <= 100' },
    });
    const note = m.create('RequirementUsage', {
      ownerId: sm.id,
      declaredName: 'aNote',
      attrs: { expression: 'speed <= 100' },
    });
    setStatementKind(m, note.id, 'prose');
    const rows = new SimulationSession(m, sm.id).trace[0].constraints;
    expect(rows.map((c) => c.id)).toEqual([rule.id]);
    expect(rows.find((c) => c.id === note.id)).toBeUndefined();
  });
});

describe('SimulationSession — parametrics in the loop (Phase 3)', () => {
  function engineSM() {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Engine');
    f.attribute('throttle', sm.id, { type: 'Real', value: 0 });
    f.attribute('power', sm.id, { type: 'Real' }); // DERIVED (no literal) so solve determines it
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'rev', effect: 'throttle = 5' });
    // Parametric law: power is DERIVED from the machine-driven throttle.
    m.create('ConstraintUsage', {
      ownerId: sm.id,
      declaredName: 'law',
      attrs: { expression: 'power = throttle * 10' },
    });
    return { m, smId: sm.id };
  }

  it('solves derived parametric values each step with the machine values fixed', () => {
    const { m, smId } = engineSM();
    const s = new SimulationSession(m, smId, { solve: true });
    // Initial: throttle 0 → power 0.
    expect(s.trace[0].solved.power).toBe(0);
    // After the effect sets throttle=5, the solve derives power = 50.
    const after = s.inject('rev');
    expect(after.solved.throttle).toBe(5);
    expect(after.solved.power).toBe(50);
  });

  it('leaves `solved` empty when the solve option is off (default)', () => {
    const { m, smId } = engineSM();
    const s = new SimulationSession(m, smId);
    expect(s.trace[0].solved).toEqual({});
    expect(s.inject('rev').solved).toEqual({});
  });

  it('constraint status reflects the parametric-solved (derived) values', () => {
    const { m, smId } = engineSM();
    m.create('ConstraintUsage', {
      ownerId: smId,
      declaredName: 'limit',
      attrs: { expression: 'power <= 40' },
    });
    const s = new SimulationSession(m, smId, { solve: true });
    const limit0 = s.trace[0].constraints.find((c) => c.name === 'limit');
    expect(limit0?.status).toBe('satisfied'); // power 0 ≤ 40
    const after = s.inject('rev'); // throttle 5 → power 50 (derived) → exceeds limit
    expect(after.constraints.find((c) => c.name === 'limit')?.status).toBe('violated');
    expect(after.solvedOk).toBe(true);
  });

  it('solves derived values on the OWNER part when the machine is nested inside it', () => {
    // A state machine nested in a part, mutating and constrained through the
    // part's OWN attributes (owner-chain, not the machine's descendants).
    const m = new Model();
    const vehicle = m.create('PartUsage', { declaredName: 'vehicle' });
    m.create('AttributeUsage', { ownerId: vehicle.id, declaredName: 'mass', attrs: { value: 1500 } });
    m.create('AttributeUsage', { ownerId: vehicle.id, declaredName: 'half' }); // derived
    m.create('ConstraintUsage', {
      ownerId: vehicle.id,
      declaredName: 'law',
      attrs: { expression: 'half = mass / 2' },
    });
    const sm = m.create('StateUsage', { ownerId: vehicle.id, declaredName: 'ctl' });
    const idle = m.create('StateUsage', { ownerId: sm.id, declaredName: 'idle' });
    const moving = m.create('StateUsage', { ownerId: sm.id, declaredName: 'moving' });
    m.create('TransitionUsage', {
      ownerId: sm.id,
      source: [idle.id],
      target: [moving.id],
      attrs: { trigger: 'go', effect: 'mass = mass - 100' },
    });
    const s = new SimulationSession(m, sm.id, { solve: true });
    const after = s.inject('go'); // mass 1500 → 1400 ⇒ half 700
    expect(after.values.mass).toBe(1400);
    expect(after.solved.mass).toBe(1400); // the LIVE owner value, not the stale literal
    expect(after.solved.half).toBe(700);
  });
});

describe('SimulationSession — timed transitions', () => {
  it('an after(n) transition fires once the clock passes its dwell', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Timed');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'after(3)' });
    const s = new SimulationSession(m, sm.id);
    expect(s.trace[0].activeStates).toEqual([s0.id]);
    const early = s.advance(2); // clock 2 < 3 → not yet
    expect(early.clock).toBe(2);
    expect(early.activeStates).toEqual([s0.id]);
    const late = s.advance(5); // clock 7 ≥ 3 → fired
    expect(late.clock).toBe(7);
    expect(late.activeStates).toEqual([s1.id]);
    // after(n) is a timed trigger, NOT part of the injectable alphabet.
    expect(discoverTriggers(m, sm.id)).toEqual([]);
  });

  it('fires exactly AT the dwell boundary (clock === n), not one tick late', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Timed');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'after(3)' });
    const s = new SimulationSession(m, sm.id);
    const atDwell = s.advance(3); // clock exactly 3 → must fire (>= boundary)
    expect(atDwell.clock).toBe(3);
    expect(atDwell.activeStates).toEqual([s1.id]);
  });
});

describe('SimulationSession — completeness', () => {
  it('reports complete when a final state is reached on the flat/event-driven path', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Job');
    const running = f.state('running', sm.id);
    const done = f.state('done', sm.id);
    m.setAttrs(done.id, { kind: 'final' });
    f.transition(running.id, done.id, { ownerId: sm.id, trigger: 'finish' });
    const s = new SimulationSession(m, sm.id);
    expect(s.trace[0].complete).toBe(false); // at 'running'
    const end = s.inject('finish');
    expect(end.activeStates).toEqual([done.id]);
    expect(end.complete).toBe(true); // derived from the final active state
  });
});

describe('SimulationSession — a step out of a composite exits it (docs/06 §8.10)', () => {
  /** `Idle -go-> C0`, `C0 { a -x-> b; b -back-> Idle }`, and `C0 -abort-> Fault` on the composite itself. */
  function leaving(): { model: Model; smId: string; ids: Record<string, string> } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Leaving');
    const idle = f.state('Idle', sm.id);
    const c0 = f.state('C0', sm.id);
    const a = f.state('a', c0.id);
    const b = f.state('b', c0.id);
    const fault = f.state('Fault', sm.id);
    f.transition(idle.id, c0.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, b.id, { ownerId: c0.id, trigger: 'x' });
    f.transition(b.id, idle.id, { ownerId: c0.id, trigger: 'back' });
    f.transition(c0.id, fault.id, { ownerId: sm.id, trigger: 'abort' });
    return { model: m, smId: sm.id, ids: { idle: idle.id, fault: fault.id } };
  }

  it('fires the composite’s own transition while the run is inside it', () => {
    const { model, smId, ids } = leaving();
    const s = new SimulationSession(model, smId);
    s.inject('go');
    const abort = s.inject('abort');
    expect(abort.fired.map((x) => x.trigger)).toEqual(['abort']);
    expect(abort.activeStates).toEqual([ids.fault]);
  });

  it('fires it no more once `back` has left the composite from a substate', () => {
    // The step used to exit `b` alone and enter `Idle` under `C0`, so `C0`
    // stayed active and `abort` took the run from `Idle` to `Fault`.
    const { model, smId, ids } = leaving();
    const s = new SimulationSession(model, smId);
    s.inject('go');
    s.inject('x');
    expect(s.inject('back').activeStates).toEqual([ids.idle]);
    const abort = s.inject('abort');
    expect(abort.fired).toEqual([]);
    expect(abort.activeStates).toEqual([ids.idle]);
    // The batched run reads the same.
    const t = simulateStateMachine(model, smId, ['go', 'x', 'back', 'abort'].map((event) => ({ event })));
    expect(t.samples[t.samples.length - 1].activeStates).toEqual([ids.idle]);
  });
});

describe('SimulationSession — a step into the machine itself is not taken (docs/06 §8.12)', () => {
  /** `a -go-> b`, `b -back-> Root` (the machine itself), `b -on-> a`. */
  function rooted(): { model: Model; smId: string; ids: Record<string, string> } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Root');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const back = f.transition(b.id, sm.id, { ownerId: sm.id, trigger: 'back' });
    f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'on' });
    return { model: m, smId: sm.id, ids: { a: a.id, b: b.id, back: back.id } };
  }

  it('stops at the step, says which, and takes no step after it', () => {
    // The run used to take `back` into the machine itself and stand there, a
    // state of no region with nothing more offered.
    const { model, smId, ids } = rooted();
    const s = new SimulationSession(model, smId);
    const moving = s.inject('go');
    expect(moving.refused).toBeUndefined();
    expect(simulationAtRest(moving)).toBe(false);
    const stopped = s.inject('back');
    const sentence = refusedStepSentence(model, smId, ids.back);
    expect(stopped.refused).toEqual({ id: ids.back, from: ids.b, to: smId, trigger: 'back', sentence, stopsRun: true });
    expect(stopped.fired).toEqual([]);
    expect(stopped.activeStates).toEqual([ids.b]);
    expect(stopped.complete).toBe(false);
    // No clock advance moves a stopped run on, so Play stops there.
    expect(simulationAtRest(stopped)).toBe(true);
    // `on` would take the run back to `a`; a stopped run takes nothing.
    const after = s.inject('on');
    expect(after.fired).toEqual([]);
    expect(after.activeStates).toEqual([ids.b]);
    expect(after.refused?.id).toBe(ids.back);
    // The sentence the surfaces print names the step and where it leads.
    expect(sentence).toContain('into `Root`, the machine itself');
    expect(sentence).toContain('the run stops where it stands without taking it');
    // The sample is a snapshot, and so are its words: an edit in place after
    // it (which does not stop the session) does not reword a stop that happened.
    // Composed at render time, the line read the deleted edge's raw id.
    model.remove(ids.back);
    expect(refusedStepSentence(model, smId, ids.back)).not.toBe(sentence);
    expect(stopped.refused?.sentence).toBe(sentence);
  });

  it('on a parallel machine the step stops the whole run: the regions are performed together', () => {
    // Region R1 `a -go-> Par` (the machine itself); region R2 `x -go-> y -go2-> z`. R1 meets `go` first, the run
    // stops there, and R2 is offered nothing after it.
    const m = new Model();
    const f = new ModelFactory(m);
    const par = f.stateDef('Par');
    m.setAttrs(par.id, { parallel: true });
    const r1 = f.state('R1', par.id);
    const a = f.state('a', r1.id);
    const r2 = f.state('R2', par.id);
    const x = f.state('x', r2.id);
    const y = f.state('y', r2.id);
    const z = f.state('z', r2.id);
    const into = f.transition(a.id, par.id, { ownerId: r1.id, trigger: 'go' });
    f.transition(x.id, y.id, { ownerId: r2.id, trigger: 'go' });
    f.transition(y.id, z.id, { ownerId: r2.id, trigger: 'go2' });

    const run = runStateMachine(m, par.id, ['go', 'go2']);
    expect(run.refused).toEqual({ transitionId: into.id, from: a.id, to: par.id, trigger: 'go' });
    expect(run.refusals).toEqual([run.refused]);
    expect(run.regionCount).toBe(1);
    expect(run.fired).toEqual([]);
    expect(run.activeStates).toEqual([a.id, x.id]);
    expect(run.complete).toBe(false);
    expect(refusalStopsRun(m, par.id, run)).toBe(true);

    const sentence = refusedStepSentence(m, par.id, into.id);
    expect(sentence).toContain('the run stops where it stands without taking it, and takes no step after it');
    expect(sentence).toContain('every region stops');
    expect(sentence).not.toContain('run on');
    const s = new SimulationSession(m, par.id);
    expect(s.inject('go').refused).toEqual({ id: into.id, from: a.id, to: par.id, trigger: 'go', sentence, stopsRun: true });
    // Play stops at the refusal: the run is at rest, and no later event moves it (rollup 'Abstentions left', item 1).
    const second = s.inject('go2');
    expect(second.refused?.stopsRun).toBe(true);
    expect(second.fired).toEqual([]);
    expect(simulationAtRest(second)).toBe(true);
  });

  it('on a parallel machine one region refusing stops the others,, with and without a nested composite', () => {
    // Three regions, each `p -go-> Par` (the machine itself) except where noted.
    const build = (refusing: number, regions: number, hier = false) => {
      const m = new Model();
      const f = new ModelFactory(m);
      const par = f.stateDef('Par');
      m.setAttrs(par.id, { parallel: true });
      const into: string[] = [];
      for (let i = 0; i < regions; i++) {
        const r = f.state(`R${i}`, par.id);
        const p = f.state(`p${i}`, r.id);
        const q = f.state(`q${i}`, r.id);
        // A nested composite under `q` sends the run down the hierarchical path.
        if (hier) f.state(`c${i}`, f.state(`C${i}`, q.id).id);
        if (i < refusing) into.push(f.transition(p.id, par.id, { ownerId: r.id, trigger: 'go' }).id);
        else f.transition(p.id, q.id, { ownerId: r.id, trigger: 'go' });
      }
      return { m, par, into };
    };
    for (const hier of [false, true]) {
      // Region 1 refuses, regions 0 and 2 would take `go`: region 0 (declared first) takes the first one, the run stops at
      // region 1 on the second, region 2 is never offered it, and Play stops (it used to run on to the sample cap).
      const m = new Model();
      const f = new ModelFactory(m);
      const par = f.stateDef('Par');
      m.setAttrs(par.id, { parallel: true });
      const ids: { p: string; q: string; r: string }[] = [];
      let into = '';
      for (let i = 0; i < 3; i++) {
        const r = f.state(`R${i}`, par.id);
        const p = f.state(`p${i}`, r.id);
        const q = f.state(`q${i}`, r.id);
        if (hier) f.state(`c${i}`, f.state(`C${i}`, q.id).id);
        if (i === 1) into = f.transition(p.id, par.id, { ownerId: r.id, trigger: 'go' }).id;
        else f.transition(p.id, q.id, { ownerId: r.id, trigger: 'go' });
        ids.push({ p: p.id, q: q.id, r: r.id });
      }
      expect(runStateMachine(m, par.id, ['go']).refused).toBeUndefined();
      const run = runStateMachine(m, par.id, ['go', 'go']);
      expect(run.refused?.transitionId).toBe(into);
      expect(run.refusals).toHaveLength(1);
      expect(run.regionCount).toBe(1);
      expect(run.fired.map((q) => q.from)).toEqual([ids[0].p]);
      expect(run.activeStates.slice(1)).toEqual([ids[1].p, ids[2].p]);
      expect(run.activeStates[0]).not.toBe(ids[0].p);
      expect(refusalStopsRun(m, par.id, run)).toBe(true);
      const session = new SimulationSession(m, par.id);
      session.inject('go');
      const sample = session.inject('go');
      expect(sample.refused?.stopsRun).toBe(true);
      expect(sample.refused?.others).toBeUndefined();
      expect(simulationAtRest(sample)).toBe(true);
    }

    // A parallel machine with one region is the whole run: it stops there.
    {
      const { m, par, into } = build(1, 1);
      const sample = new SimulationSession(m, par.id).inject('go');
      expect(sample.refused?.id).toBe(into[0]);
      expect(sample.refused?.stopsRun).toBe(true);
      expect(sample.refused?.others).toBeUndefined();
    }
  });

  it('a composite run on its own that steps into itself is worded as one, not as the machine itself', () => {
    // `executionReport` runs the machine and never the composite `C` alone
    // (one-list-of-machines.test.ts); a direct call still can. Inside `M`, `back` (`c2 -re-> C`, written in
    // `C`) exits `C` and enters it again (docs/06 §8.10); run alone, `C` has
    // nothing above it to exit to.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('M');
    const a = f.state('a', sm.id);
    const c = f.state('C', sm.id);
    const c1 = f.state('c1', c.id);
    const c2 = f.state('c2', c.id);
    f.transition(c1.id, c2.id, { ownerId: c.id, trigger: 'go' });
    const back = f.transition(c2.id, c.id, { ownerId: c.id, trigger: 're' });
    f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'enter' });
    const runs = executionReport(m).stateMachines;
    expect(runs.find((r) => r.stateMachine.id === sm.id)).not.toHaveProperty('refused');
    expect(runs.map((r) => r.stateMachine.id)).toEqual([sm.id]);
    const alone = runStateMachine(m, c.id, ['go', 're']);
    expect(alone.refused?.transitionId).toBe(back.id);
    expect(alone.finalState).toBe(c2.id);
    const sentence = refusedStepSentence(m, c.id, back.id);
    expect(sentence).toContain('into `M::C`, a composite state of `M` run on its own');
    expect(sentence).toContain('In `M` a step to an ancestor exits it and enters it again');
    expect(sentence).toContain('the run stops where it stands without taking it');
    expect(sentence).not.toContain('the machine itself');
  });

  it('a composite run on its own that steps out of itself, to its holding machine, stops there like the walk’s refusal (docs/06 §8.14)', () => {
    // `C`'s `out` leads to `M`'s root and `leave` to `a`, a sibling of `C`. In `M`
    // the second is an ordinary step (exit `C`, enter `a`) and the first is a
    // step into the machine's root, which both sides refuse. Run alone, `C` has
    // no `a` and no `M` in its region: the step used to be taken the old way,
    // entering the far state on top of `C`; it stops now, with the boundary
    // sentence.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('M');
    const a = f.state('a', sm.id);
    const c = f.state('C', sm.id);
    const c1 = f.state('c1', c.id);
    const c2 = f.state('c2', c.id);
    f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'enter' });
    f.transition(c1.id, c2.id, { ownerId: c.id, trigger: 'go' });
    const leave = f.transition(c2.id, a.id, { ownerId: c.id, trigger: 'leave' });
    const out = f.transition(c2.id, sm.id, { ownerId: c.id, trigger: 'out' });
    expect(reachReport(m).machines.map((x) => x.unsupported.map((u) => u.construct))).toEqual([['step-outside-states']]);
    // The machine itself takes the step to `a`, and stops at the one into its root.
    const whole = runStateMachine(m, sm.id, ['enter', 'go', 'leave', 'enter', 'go', 'out']);
    expect(whole.fired.map((q) => q.transitionId)).toContain(leave.id);
    expect(whole.refused?.transitionId).toBe(out.id);
    expect(executionReport(m).stateMachines.map((r) => r.stateMachine.id)).toEqual([sm.id]);
    for (const [trigger, edge, far] of [
      ['leave', leave, ', a state of `M`, a machine of its own'],
      ['out', out, ', a machine of its own'],
    ] as const) {
      const run = runStateMachine(m, c.id, ['go', trigger]);
      expect(run.refused?.transitionId, trigger).toBe(edge.id);
      expect(run.finalState, trigger).toBe(c2.id);
      expect(run.complete, trigger).toBe(false);
      const sentence = refusedStepSentence(m, c.id, edge.id);
      expect(sentence, trigger).toContain(`lies outside this machine’s region${far}.`);
      expect(sentence, trigger).toContain('the run stops where it stands without taking it');
    }
    // The session reads it the same way.
    const s = new SimulationSession(m, c.id);
    s.inject('go');
    expect(s.inject('leave').refused?.sentence).toBe(refusedStepSentence(m, c.id, leave.id));
  });

  it('a composite is one of the machine above it, whether or not that owns a transition itself', () => {
    // `S` (or `D`) enters `C` (SysML v2 §7.18.2), so it is the machine (`stateMachinesIn`): there a step from `b` to `C` exits `C`
    // and enters it again. Run on its own, `C` has nothing above it to exit to, and the sentence names the machine that has.
    for (const lone of [false, true]) {
      const m = new Model();
      const f = new ModelFactory(m);
      const above = lone ? f.stateDef('D') : m.create('StateUsage', { declaredName: 'S', ownerId: null });
      const c = f.state('C', above.id);
      const a = f.state('a', c.id);
      const b = f.state('b', c.id);
      f.transition(a.id, b.id, { ownerId: c.id, trigger: 'go' });
      const back = f.transition(b.id, c.id, { ownerId: c.id, trigger: 'up' });
      expect(stateMachinesIn(m).map((x) => x.id)).toEqual([above.id]);
      const name = lone ? 'D' : 'S';
      const walked = reachReport(m).machines[0];
      expect([walked.unsupported, walked.exhaustive, walked.transitions.dead]).toEqual([[], true, []]);
      expect(executionReport(m).stateMachines.map((r) => r.stateMachine.id)).toEqual([above.id]);
      expect(runStateMachine(m, c.id, ['go', 'up']).refused?.transitionId).toBe(back.id);
      const sentence = refusedStepSentence(m, c.id, back.id);
      expect(sentence).toContain(`into \`${name}::C\`, a composite state of \`${name}\` run on its own`);
      const s = new SimulationSession(m, c.id);
      s.inject('go');
      expect(s.inject('up').refused?.sentence).toBe(sentence);
    }
  });

  it('the batched run and the Simulate report read the same', () => {
    const { model, smId, ids } = rooted();
    const t = simulateStateMachine(model, smId, ['go', 'back', 'on'].map((event) => ({ event })));
    expect(t.samples.map((x) => x.refused?.id ?? null)).toEqual([null, null, ids.back, ids.back]);
    expect(t.complete).toBe(false);
    const run = executionReport(model).stateMachines.find((x) => x.stateMachine.id === smId)!;
    expect(run.refused).toEqual({
      transitionId: ids.back,
      from: ids.b,
      to: smId,
      trigger: 'back',
      sentence: refusedStepSentence(model, smId, ids.back),
    });
    expect(run.complete).toBe(false);
    expect(run.finalState).toBe(ids.b);
    // A machine that takes every step it comes to carries no such field.
    const { model: plain, smId: plainId } = vehicleSM();
    expect(executionReport(plain).stateMachines[0]).not.toHaveProperty('refused');
    expect(new SimulationSession(plain, plainId).inject('start')).not.toHaveProperty('refused');
  });
});

describe('simulateStateMachine — batched runs', () => {
  it('produces one sample per step plus the initial, deterministically', () => {
    const { model, smId, ids } = vehicleSM();
    const script = [{ event: 'start' }, { event: 'pause' }, { event: 'resume' }, { event: 'stop' }];
    const t1 = simulateStateMachine(model, smId, script);
    expect(t1.samples.length).toBe(5); // initial + 4
    expect(t1.samples[t1.samples.length - 1].activeStates).toEqual([ids.off]);
    expect(t1.behaviorName).toBe('VehicleStates');
    // Deterministic: a fresh run yields an identical timeline.
    const t2 = simulateStateMachine(model, smId, script);
    expect(t2.samples.map((s) => s.activeStates)).toEqual(t1.samples.map((s) => s.activeStates));
    expect(t1.truncated).toBe(false);
  });

  it('caps the trace at maxSamples and flags truncation', () => {
    const { model, smId } = vehicleSM();
    const script = Array.from({ length: 10 }, () => ({ advance: 1 }));
    const t = simulateStateMachine(model, smId, script, { maxSamples: 3 });
    expect(t.truncated).toBe(true);
    expect(t.samples.length).toBeLessThanOrEqual(3);
  });
});

describe('simulationReport (analytics)', () => {
  it('auto-simulates the first state machine over its trigger alphabet', () => {
    const { model } = vehicleSM();
    const rep = simulationReport(model);
    expect(rep.ran).toBe(true);
    expect(rep.trace?.behaviorName).toBe('VehicleStates');
    expect(rep.trace!.samples.length).toBeGreaterThan(1);
    expect([...rep.trace!.triggers].sort()).toEqual(['pause', 'resume', 'start', 'stop']);
  });

  it('reports nothing to simulate when there is no state machine', () => {
    expect(simulationReport(new Model()).ran).toBe(false);
  });
});

describe('a simulation of an `exhibit state`', () => {
  const STEPS = '{ entry; then a; state a; state b; transition first a accept go do assign n := n + 1.0 then b; transition first b accept after 7 [s] then a; }';
  const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; private import SI::*; ${body} }`)).model!;
  const names = (m: Model, ref?: string): unknown[] => {
    const r = simulationReport(m, ref);
    return [r.ran, r.trace?.behaviorName, r.trace?.samples.map((s) => [s.clock, ...s.activeStateNames, s.values.n])];
  };

  it('is that of the same `state`, found alone, by id and by name', async () => {
    const [exhibited, plain] = await Promise.all(['exhibit state', 'state'].map((k) => load(`part h { attribute n : Real := 0.0; ${k} st ${STEPS} }`)));
    const want = [true, 'st', [[0, 'a', undefined], [0, 'b', 1], [7, 'a', 1]]];
    for (const m of [exhibited!, plain!]) {
      const st = m.all().find((e) => e.declaredName === 'st')!.id;
      for (const ref of [undefined, st, 'st', 'h::st', 'P::h::st']) expect(names(m, ref), String(ref)).toEqual(want);
      expect(isSimulatable(m, st)).toBe(true);
      expect(executeModel(m).traces.filter((t) => t.kind === 'state').map((t) => [t.name, t.kind])).toEqual([['st', 'state']]);
    }
  });

  it('runs what it has from the machine it is typed by, waits included', async () => {
    const m = await load(`part def H { attribute n : Real := 0.0; } state def SM ${STEPS.replace(' do assign n := n + 1.0', '')} part h : H { exhibit state st : SM { state c; transition first a accept on then c; } }`);
    expect(simulationReport(m, 'st').trace?.samples.at(-1)).toMatchObject({ clock: 7, activeStateNames: ['a'] });
  });

  it('says what it cannot name or run', async () => {
    const m = await load(`state def SM ${STEPS.replace(' do assign n := n + 1.0', '')} part h { exhibit state st : SM; } part g { exhibit state two ${STEPS.replace(' do assign n := n + 1.0', '')} } part k { exhibit state two ${STEPS.replace(' do assign n := n + 1.0', '')} }`);
    expect(simulationReport(m, 'nothing')).toEqual({ ran: false, message: 'Nothing in the model is named nothing.', answers: answerCounts('simulate', []) });
    expect(simulationReport(m, 'two')).toEqual({ ran: false, message: '2 state machines are named two: P::g::two, P::k::two.', answers: answerCounts('simulate', []) });
    // `exhibit state st : SM;` writes no transition and has SM's (SysML v2 §7.6.3): it is run with them.
    expect(simulationReport(m, 'st')).toMatchObject({ ran: true, trace: { behaviorName: 'st' } });
    expect(names(m, 'st')[2]).toEqual(names(m, 'SM')[2]);
    expect(simulationReport(m, 'h').ran).toBe(false);
  });

  it('is no simulation where the machine does not start, and says so', async () => {
    const m = await load('part h { attribute n : Real := 0.0; exhibit state st { entry; then a; state a; state b; transition first a accept go do assign n := 1/0 then b; } }');
    const r = simulationReport(m, 'st');
    expect(r.ran).toBe(false);
    expect(r.message).toContain('"st" was not simulated: P::h::st is not run:');
    expect(r.trace?.samples.at(-1)?.unopened).toBeDefined();
  });
});

describe('a value that is no finite number', () => {
  const load = async (value: string): Promise<Model> =>
    (await loadModelText(`package P { private import ScalarValues::*; part h { attribute n : Real := 2.0; attribute twice : Real; assert constraint { twice == n * 2.0 }
      action f { out o : Real; first start; then assign o := ${value}; then done; }
      action ac { first start; then assign n := ${value}; then action g :> f; then done; }
      exhibit state st { entry; then a; state a; state b; transition first a accept go do assign n := ${value} then b; } } }`)).model!;
  /** Every place of `v` that JSON writes as `null` though it is no `null`. */
  const lost = (v: unknown, at = ''): string[] =>
    typeof v === 'number' ? (Number.isFinite(v) ? [] : [at]) : v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => lost(x, `${at}.${k}`)) : [];

  it.each([['1e400', PAST_LARGEST], ['-1e400', PAST_LOWEST]])('is said in words by every report of a run: %s', async (value, words) => {
    const m = await load(value);
    const runs = executionReport(m);
    const sim = simulationReport(m, 'st');
    expect(lost(runs)).toEqual([]);
    expect(lost(sim)).toEqual([]);
    const ac = runs.actionFlows.find((a) => a.action.declaredName === 'ac')!;
    expect(ac.valueStore.n).toBe(words);
    expect(ac.steps.find((s) => s.note?.startsWith('n ='))!.note).toBe(`n = ${words}`);
    expect(ac.steps.find((s) => s.produced !== undefined)!.produced).toEqual({ o: words });
    expect(runs.stateMachines[0]!.valueStore.n).toBe(words);
    expect(sim.trace!.samples.at(-1)!.values.n).toBe(words);
  });

  it('is not replaced by the value the text states where the parametrics are solved', async () => {
    const m = await load('1e400');
    const s = new SimulationSession(m, m.all().find((e) => e.declaredName === 'st')!.id, { solve: true, initialStore: { n: 3 } });
    expect(s.trace[0]).toMatchObject({ solvedOk: true, solved: { twice: 6 } });
    expect(s.inject('go')).toMatchObject({ solvedOk: false, solved: {}, values: { n: PAST_LARGEST } });
  });

  it('is told from a string that has the same words, in every report and in a line of text', async () => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part h { attribute s : String := "on"; attribute n : Real := 1.0;
      action f { out o : String; first start; then assign o := "${NOT_A_NUMBER}"; then done; }
      action ac { first start; then assign s := "${PAST_LARGEST}"; then assign n := 1e400; then action g :> f; then done; }
      exhibit state st { entry; then a; state a; state b; transition first a accept go do action { assign s := "${PAST_LARGEST}"; assign n := 1e400; } then b; } } }`);
    const runs = executionReport(model!);
    const ac = runs.actionFlows.find((a) => a.action.declaredName === 'ac')!;
    expect([ac.valueStore.s, ac.valueStore.n, ac.notFinite]).toEqual([PAST_LARGEST, PAST_LARGEST, ['n']]);
    expect(ac.steps.filter((s) => /^[sn] = /.test(s.note ?? '')).map((s) => s.note)).toEqual([`s = "${PAST_LARGEST}"`, `n = ${PAST_LARGEST}`]);
    expect(ac.steps.find((s) => s.produced !== undefined)).not.toHaveProperty('notFinite');
    expect(runs.stateMachines[0]!.notFinite).toEqual(['n']);
    expect(simulationReport(model!, 'st').trace!.samples.at(-1)).toMatchObject({ values: { s: PAST_LARGEST, n: PAST_LARGEST }, notFinite: ['n'] });
    expect([valueText(reportedValue(NaN), true), valueText(NOT_A_NUMBER, false), valueText('on', false), valueText(undefined, false), valueText(1.5, false)]).toEqual([NOT_A_NUMBER, `"${NOT_A_NUMBER}"`, '"on"', 'no value', '1.5']);
  });
});

describe('a run that does not come to its end', () => {
  const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; part h { attribute n : Real := 0.0; ${body} } }`)).model!;
  const at = (m: Model, name: string): string => m.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true)!.id;
  const ROUND = 'exhibit state st { entry; then a; state a; state b; transition first a do assign n := n + 1.0 then b; transition first b then a; transition first b accept go then a; }';

  it('says so in every report of a machine that is cut off', async () => {
    const m = await load(ROUND);
    const sample = new SimulationSession(m, at(m, 'st')).trace[0]!;
    expect(sample.values.n).toBeGreaterThan(1);
    expect(sample).toMatchObject({ complete: false, cutOff: expect.stringContaining('after 64 of them') });
    expect(new SimulationSession(m, at(m, 'st'), { maxCompletion: 6 }).trace[0]!.cutOff).toContain('after 6 of them');
    expect(simulationReport(m).message).toMatch(/The run was cut off before it came to rest\.$/);
    expect(executionReport(m).stateMachines[0]).toMatchObject({ complete: false, completionBudgetHit: true, cutOff: sample.cutOff });
    expect(executeBehavior(m, at(m, 'st'))).toMatchObject({ complete: false, unfinished: [sample.cutOff] });
  });

  it('says nothing of the kind of one that comes to rest', async () => {
    const m = await load(ROUND.replace('transition first b then a; ', ''));
    expect(new SimulationSession(m, at(m, 'st')).trace[0]!.cutOff).toBeUndefined();
    expect(executionReport(m).stateMachines[0]).not.toHaveProperty('cutOff');
    expect(executeBehavior(m, at(m, 'st'))).not.toHaveProperty('unfinished');
  });

  it('says so in every report of an action whose loop never ends, and of a machine that performs one', async () => {
    const LOOP = 'loop { assign n := n + 1.0; } until n < 0.0;';
    const m = await load(`action ac { first start; then ${LOOP} then done; } exhibit state st { entry; then a; state a; state b; transition first a accept go do action { ${LOOP} } then b; }`);
    const why = [expect.stringContaining('still running at the step budget')];
    expect(executionReport(m).actionFlows[0]).toMatchObject({ complete: false, unread: why });
    expect(executeBehavior(m, at(m, 'ac'))).toMatchObject({ complete: false, unfinished: why });
    expect(executeModel(m).traces.find((t) => t.behaviorId === at(m, 'ac'))!.action).toMatchObject({ complete: false, unread: why });
    // The machine shows no number at all: it is refused whole.
    expect(executionReport(m).stateMachines[0]).toMatchObject({ valueStore: {}, unopened: expect.stringContaining('was still running after') });
    expect(simulationReport(m, 'st')).toMatchObject({ ran: false, message: expect.stringContaining('was still running after') });
  });
});

describe('a machine is complete where it has ended, in every report', () => {
  const at = async (body: string): Promise<unknown[]> => {
    const { model } = await loadModelText(`package P { state def M { ${body} } }`);
    const id = model!.all().find((e) => model!.qualifiedName(e.id) === 'P::M')!.id;
    const run = runStateMachine(model!, id, ['go']);
    return [run.complete, executionReport(model!).stateMachines.find((r) => r.stateMachine.id === id)!.complete, simulationReport(model!, id).trace!.complete, executeBehavior(model!, id).complete];
  };
  const all = (v: boolean): boolean[] => [v, v, v, v];

  it('at `done` or a final state of its own, and nowhere else', async () => {
    expect(await at('entry; then a; state a; state b; transition first a accept go then b;')).toEqual(all(false));
    expect(await at('entry; then a; state a; transition first a accept go then done;')).toEqual(all(true));
    expect(await at('entry; then a; state a; transition first a accept go then done;')).toEqual(all(true));
    // The end of a composite state is not the machine's.
    expect(await at('entry; then a; state a { entry; then x; state x; transition first x accept go then done; } state z; transition first a accept later then z;')).toEqual(all(false));
    expect(await at('entry; then a; state a { entry; then x; state x; transition first x then done; } transition first a then done;')).toEqual(all(true));
  });
});
