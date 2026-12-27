/**
 * `reach` — what the walk may claim, and what a bound takes away from it
 * (plan §3.8).
 *
 * Two halves. The first is the demonstration on the shipped example, and it is
 * deliberately NOT a reachability count: `FlightModes` has four states and five
 * trigger-less transitions, every one of them a completion transition, and the
 * finding that matters is that `autonomous` has two of them enabled at once so
 * the simulator's declaration-order tie-break means `failsafe` is never entered
 * in simulation. A report on this machine that showed trigger labels would be
 * fabricating them, so that is asserted too.
 *
 * The second half is the bound rules, which are the reason this command can be
 * trusted at all: a configuration bound must produce `exhaustive: false` and
 * EMPTY absence lists, because a bound hit that could masquerade as a finding
 * is the failure this whole lane is written against. The interpreter's
 * completion-chase budget is NOT one of them any more: it is part of the
 * semantics the walk follows (plan O1, C1/H2), and its describe pins what a run
 * that spends it does next.
 *
 * The third half was added by a defect the first two did not catch, and it is
 * the same failure through a door the bounds do not cover: a walk that finished
 * inside every bound, over a guard nothing in the model decides. Its half of
 * this file is the last two describes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Model, ModelFactory, type ElementId } from '@core/index';
import { refusedStepSentence, runStateMachine } from '@semantics/index';
import { loadModelText } from '@text/load';
import { parseModel, resolveConnectorFeatureChains } from '@text/index';
import { isKnownCode } from '@text/langium/diagnostic-codes';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import { main as sysproseMain } from '../../scripts/sysprose';
import {
  behaviourMachineFor,
  noMachineRefusal,
  reachLines,
  reachMachineLines,
  rowKeyOf,
  textOf,
  type ReportLine,
} from '../../src/semantics/mc/report-lines';
import {
  behaviourReport,
  isLoneDefinition,
  loneCarriersIn,
  propertiesOf,
  replayWitness,
  type TraceStep,
} from '../../src/semantics/mc/patterns';
import {
  BEHAVIOUR_CODES,
  BOUND_EXHAUSTED_CODE,
  BEHAVIOUR_UNSUPPORTED_CODE,
  COMPLETION_LIVELOCK_CODE,
  DEAD_TRANSITION_CODE,
  DEADLOCK_CODE,
  GUARD_UNDETERMINED_CODE,
  NONDETERMINISTIC_CHOICE_CODE,
  TRAP_REFUSAL_SENTENCE,
  UNREACHABLE_STATE_CODE,
  UNRECOVERABLE_MODE_CODE,
  edgeCensus,
  exploreMachine,
  livelockWithheldSentence,
  reachReport,
  stateMachinesIn,
  walkableTransitions,
} from '../../src/semantics/mc/explore';
import { ALL_METACLASSES } from '../../src/core/metamodel';
import { SEMANTIC_PROFILE } from '../../src/semantics/mc/profile';
import { DWELL_SENTENCE, walkIsExact } from '../../src/semantics/mc/publishable';
import {
  CONTROL_EDGE_KINDS,
  MAX_COMPLETION,
  STEP_EDGE_KINDS,
  SUCCESSION_KINDS,
  hashConfig,
  hierarchyPath,
  initialConfig,
  initialSubstate,
  isRegionNode,
  machineRegion,
  regionDescendants,
  regionTransitions,
  resumesHistory,
  stepCandidates,
} from '../../src/semantics/mc/config';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

/** A chain of `n` states joined by completion transitions: s0 → s1 → … → sn. */
function completionChain(n: number): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Chain');
  const states = Array.from({ length: n + 1 }, (_, i) => f.state(`s${i}`, sm.id));
  for (let i = 0; i < n; i++) f.transition(states[i].id, states[i + 1].id, { ownerId: sm.id });
  return { model: m, machineId: sm.id };
}

describe('reach on FlightModes — the finding is the hidden choice', () => {
  let model: Model;
  beforeAll(async () => {
    const loaded = await loadModelText(read('examples/uav-isr.sysml'), {
      fileName: 'examples/uav-isr.sysml',
    });
    model = loaded.model!;
  }, 90_000);

  it('walks the machine to exhaustion: 4 of 4 states reachable, 0 dead transitions', () => {
    const r = reachReport(model);
    const fm = r.machines.find((m) => m.machine.name === 'FlightModes');
    expect(fm, 'examples/uav-isr.sysml no longer declares FlightModes').toBeDefined();
    expect(fm!.exhaustive).toBe(true);
    expect(fm!.boundHit).toBe('none');
    expect(fm!.states.total).toBe(4);
    expect(fm!.states.reachable.map((s) => s.name).sort()).toEqual([
      'autonomous',
      'failsafe',
      'manual',
      'standby',
    ]);
    expect(fm!.states.unreachable).toEqual([]);
    expect(fm!.transitions.total).toBe(5);
    expect(fm!.transitions.fired).toBe(5);
    expect(fm!.transitions.dead).toEqual([]);
    expect(fm!.qualification).toContain('exhaustive under {maxConfigs 10000');
  });

  it('reports the nondeterministic choice at `autonomous`, with no invented trigger label', () => {
    const r = reachReport(model);
    const fm = r.machines.find((m) => m.machine.name === 'FlightModes')!;
    expect(fm.nondeterminism).toHaveLength(1);
    const nd = fm.nondeterminism[0];
    expect(nd.state.name).toBe('autonomous');
    expect(nd.enabled).toHaveLength(2);
    // Trigger-less: the event is empty and so is every label on the row. The
    // machine names no trigger at all, and a report that printed one would be
    // making it up.
    expect(nd.event).toBe('');
    expect(nd.enabled.map((t) => t.label)).toEqual(['', '']);
    expect(fm.bounds.alphabet).toEqual([]);
    expect(nd.taken.to!.name).toBe('manual');
    expect(nd.notTaken.map((t) => t.to!.name)).toEqual(['failsafe']);

    const finding = r.diagnostics.find((d) => d.code === NONDETERMINISTIC_CHOICE_CODE);
    expect(finding, 'the choice is not reported as a finding').toBeDefined();
    expect(finding!.severity).toBe('warning');
    expect(finding!.message).toContain('the simulator takes');
    expect(finding!.message).toContain('completion transitions (no trigger)');
  });

  it('finds no deadlock and no unsupported construct on it', () => {
    const r = reachReport(model);
    const fm = r.machines.find((m) => m.machine.name === 'FlightModes')!;
    expect(fm.deadlocks).toEqual([]);
    expect(fm.unsupported).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === BOUND_EXHAUSTED_CODE)).toEqual([]);
  });

  it('carries the semantic profile on the report', () => {
    const r = reachReport(model);
    expect(r.profile.map((f) => f.field)).toEqual([
      'start',
      'run-to-completion',
      'priority',
      'exits',
      'history',
      'regions',
      'deferred events',
      'time',
    ]);
  });
});

describe('a bound hit can never masquerade as a finding', () => {
  it('a configuration bound empties the unreachable list and says so', async () => {
    const loaded = await loadModelText(read('examples/uav-isr.sysml'), {
      fileName: 'examples/uav-isr.sysml',
    });
    const model = loaded.model!;
    const r = reachReport(model, { maxConfigs: 2 });
    const fm = r.machines.find((m) => m.machine.name === 'FlightModes')!;
    expect(fm.boundHit).toBe('configs');
    expect(fm.exhaustive).toBe(false);
    expect(fm.suppressed).toBe(true);
    expect(fm.states.unreachable).toEqual([]);
    expect(fm.transitions.dead).toEqual([]);
    expect(fm.qualification).toContain('lower bounds');
    const bound = r.diagnostics.find((d) => d.code === BOUND_EXHAUSTED_CODE);
    expect(bound, 'a partial walk did not say it was partial').toBeDefined();
    expect(bound!.message).toContain('NOT reported as findings');
    expect(r.diagnostics.filter((d) => d.code === UNREACHABLE_STATE_CODE)).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === DEAD_TRANSITION_CODE)).toEqual([]);
  }, 90_000);

  it('a 70-step completion chain is not a bound: the chase stops at the budget, as the interpreter’s does', () => {
    // It used to be cut off as `boundHit: 'completion'` with both lists
    // emptied. The interpreter's chase fires 64 transitions and stops at `s64`,
    // every run, so `s65` … `s70` are states no run enters — decided, under
    // the `maxCompletion 64` the bounds line prints — and `s64 -> s65` is
    // ENABLED at `s64`, which is not dead though nothing fires it.
    const { model, machineId } = completionChain(70);
    const walk = exploreMachine(model, machineId);
    expect(walk.boundHit).toBe('none');
    expect(walk.exhaustive).toBe(true);
    expect(walk.chaseKeyed).toBe(true);
    expect(walk.chaseStops).toBe(1);

    const r = reachReport(model);
    const chain = r.machines[0];
    expect(chain.exhaustive).toBe(true);
    expect(chain.states.total).toBe(71);
    expect(chain.states.unreachable.map((s) => s.name)).toEqual(['s65', 's66', 's67', 's68', 's69', 's70']);
    expect(chain.transitions.dead.map((t) => `${t.from!.name}->${t.to!.name}`)).toEqual([
      's65->s66',
      's66->s67',
      's67->s68',
      's68->s69',
      's69->s70',
    ]);
    expect(chain.qualification).toContain('maxCompletion 64');
    expect(r.diagnostics.filter((d) => d.code === BOUND_EXHAUSTED_CODE)).toEqual([]);
    // And the interpreter agrees, state for state.
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    const visited = new Set(run.visited);
    for (const s of chain.states.reachable) expect(visited.has(s.id), s.name).toBe(true);
    for (const s of chain.states.unreachable) expect(visited.has(s.id), s.name).toBe(false);
  });

  it('the interpreter now says when its own chase ran out of budget', () => {
    const long = completionChain(70);
    const cut = runStateMachine(long.model, long.machineId, []);
    expect(cut.completionBudgetHit, 'a chase cut off at 64 steps reported as quiescence').toBe(true);
    expect(cut.fired).toHaveLength(MAX_COMPLETION);

    const short = completionChain(3);
    const settled = runStateMachine(short.model, short.machineId, []);
    expect(settled.completionBudgetHit).toBe(false);
    expect(settled.fired).toHaveLength(3);
  });

  it('a shorter chain than the budget is walked to exhaustion', () => {
    const { model, machineId } = completionChain(10);
    const walk = exploreMachine(model, machineId);
    expect(walk.boundHit).toBe('none');
    expect(walk.exhaustive).toBe(true);
    expect(walk.reachable.size).toBe(11);
  });
});

describe('what the walk refuses to explore', () => {
  it('a parallel machine root is explored over its regions, not refused (coupled regions are, below)', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const par = m.create('StateDefinition', { declaredName: 'Par', attrs: { parallel: true } });
    const r1 = f.state('r1', par.id);
    const a1 = f.state('a1', r1.id);
    const a2 = f.state('a2', r1.id);
    f.transition(a1.id, a2.id, { ownerId: r1.id, trigger: 't' });
    const r2 = f.state('r2', par.id);
    const b1 = f.state('b1', r2.id);
    const b2 = f.state('b2', r2.id);
    f.transition(b1.id, b2.id, { ownerId: r2.id, trigger: 't' });

    const r = reachReport(m, { scopeId: par.id });
    expect(r.machines).toHaveLength(1);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
    expect(only.unsupported).toEqual([]);
    expect(r.diagnostics.find((d) => d.code === BEHAVIOUR_UNSUPPORTED_CODE)).toBeUndefined();
  });

  it('more than four coupled regions of a parallel machine root are unsupported, never exhaustively explored', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const par = m.create('StateDefinition', { declaredName: 'Par', attrs: { parallel: true } });
    f.attribute('n', par.id, { type: 'Integer', value: 0 });
    const r1 = f.state('r1', par.id);
    const a1 = f.state('a1', r1.id);
    const a2 = f.state('a2', r1.id);
    f.transition(a1.id, a2.id, { ownerId: r1.id, trigger: 't', effect: 'n = 1' });
    for (const r of ['r2', 'r3', 'r4', 'r5']) {
      const reg = f.state(r, par.id);
      const b1 = f.state(`${r}a`, reg.id);
      const b2 = f.state(`${r}b`, reg.id);
      f.transition(b1.id, b2.id, { ownerId: reg.id, trigger: 't', guard: 'n == 1' });
    }
    const only = reachReport(m, { scopeId: par.id }).machines[0];
    expect(only.exhaustive).toBe(false);
    expect(only.unsupported.map((u) => u.construct)).toContain('parallel-regions');
    const finding = reachReport(m, { scopeId: par.id }).diagnostics.find((d) => d.code === BEHAVIOUR_UNSUPPORTED_CODE);
    expect(finding!.severity).toBe('info');
    expect(finding!.message).toContain('is not explored');
  });

  it('explores a parallel machine written in the notation (the keyword is kept)', () => {
    // PS1: the keyword is parsed from text now (SysML v2 §7.18.2), so the
    // refusal the API-only path had must fire from a file an author writes.
    const { model, diagnostics } = parseModel(`package P {
      state def Machine parallel {
        state nav { state off; state on; transition off accept go then on; }
        state comms { state idle; state busy; transition idle accept send then busy; }
      }
    }`);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    expect(machine.declaredName).toBe('Machine');
    expect(machine.attrs.isParallel).toBe(true);
    const r = reachReport(model, { scopeId: machine.id });
    expect(r.machines).toHaveLength(1);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
    expect(only.unsupported).toEqual([]);
  });

  it('explores a machine with a parallel state nested in it, and refuses the nested shapes it does not perform', () => {
    // The parallel usage is not the machine root here: the outer definition owns a transition of its own, so the
    // usage is a REGION of it. Since stage 2 (SysML v2 §7.18.2) it is explored — it is simply never entered here
    // (the machine opens in `s1`), which is the true answer — while a transition between two regions is refused.
    const nested = (inner: string): ReturnType<typeof parseModel> => parseModel(`package P {
      part def Ctl {
        state def Top {
          state s1;
          state s2;
          transition s1 accept go then s2;
          state sub parallel {
            ${inner}
          }
        }
      }
    }`);
    const ok = nested(`state r1 { state a1; state a2; transition a1 accept p then a2; }
            state r2 { state b1; state b2; transition b1 accept q then b2; }`);
    expect(ok.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const top = ok.model.all().find((el) => el.eClass === 'StateDefinition' && el.declaredName === 'Top')!;
    const sub = ok.model.all().find((el) => el.eClass === 'StateUsage' && el.declaredName === 'sub')!;
    expect(sub.attrs.isParallel).toBe(true);
    const r = reachReport(ok.model, { scopeId: top.id });
    expect(r.machines).toHaveLength(1);
    expect(r.machines[0].unsupported).toEqual([]);
    expect(r.machines[0].exhaustive).toBe(true);

    const bad = nested(`state r1 { state a1; state a2; } state r2 { entry; then b1; state b1; } transition r1::a1 accept z then r2::b1;`);
    const top2 = bad.model.all().find((el) => el.eClass === 'StateDefinition' && el.declaredName === 'Top')!;
    const sub2 = bad.model.all().find((el) => el.eClass === 'StateUsage' && el.declaredName === 'sub')!;
    const r2 = reachReport(bad.model, { scopeId: top2.id });
    const only = r2.machines[0];
    expect(only.exhaustive).toBe(false);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
    expect(only.unsupported.map((u) => u.construct)).toEqual(['parallel-regions']);
    expect(only.unsupported[0].elementId).toBe(sub2.id);
    const finding = r2.diagnostics.find((d) => d.code === BEHAVIOUR_UNSUPPORTED_CODE);
    expect(finding!.message).toContain('is not explored');
    expect(finding!.message).toContain('sub');
  });

  it('explores a parallel exhibit state written in the notation (SysML v2 §7.18.4)', () => {
    // PS2: `exhibit state es parallel { … }` used to lose its body to a keyword-less
    // member named `parallel`, which this walk then published exhaustive.
    const { model, diagnostics } = parseModel(`package P {
      part def Vehicle {
        exhibit state es parallel {
          state nav { state off; state on; transition off accept go then on; }
          state comms { state idle; state busy; transition idle accept send then busy; }
        }
      }
    }`);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const es = model.all().find((el) => el.eClass === 'ExhibitStateUsage')!;
    expect(es.declaredName).toBe('es');
    expect(es.attrs.isParallel).toBe(true);
    expect(model.all().some((el) => el.declaredName === 'parallel')).toBe(false);
    const r = reachReport(model, { scopeId: es.id });
    expect(r.machines).toHaveLength(1);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.transitions.dead).toEqual([]);
    expect(only.unsupported).toEqual([]);
  });

  it('explores a parallel state spelled with only a short name, `state <M> parallel { … }`', () => {
    const { model, diagnostics } = parseModel(`package P {
      state <M> parallel {
        state nav { state off; state on; transition off accept go then on; }
        state comms { state idle; state busy; transition idle accept send then busy; }
      }
    }`);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const m = model.all().find((el) => el.declaredShortName === 'M')!;
    expect(m.declaredName).toBeUndefined();
    expect(m.attrs.isParallel).toBe(true);
    const r = reachReport(model, { scopeId: m.id });
    expect(r.machines).toHaveLength(1);
    expect(r.machines[0].exhaustive).toBe(true);
    expect(r.machines[0].unsupported).toEqual([]);
  });

  it('a history state is unsupported for the same reason', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('H');
    const active = m.create('StateUsage', {
      declaredName: 'Active',
      ownerId: sm.id,
      attrs: { history: true },
    });
    const s1 = f.state('s1', active.id);
    const s2 = f.state('s2', active.id);
    f.transition(s1.id, s2.id, { ownerId: active.id, trigger: 'go' });
    const idle = f.state('Idle', sm.id);
    f.transition(active.id, idle.id, { ownerId: sm.id, trigger: 'out' });
    f.transition(idle.id, active.id, { ownerId: sm.id, trigger: 'back' });

    const walk = exploreMachine(m, sm.id);
    expect(walk.unsupported.map((u) => u.construct)).toEqual(['history-state']);
    expect(walk.exhaustive).toBe(false);
    expect(walk.configs).toBe(0);
  });
});

describe('what an exhaustive walk may say', () => {
  it('names an unreachable state and the transition that never fires', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Reachability');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const island = f.state('island', sm.id);
    const beyond = f.state('beyond', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'back' });
    const dead = f.transition(island.id, beyond.id, { ownerId: sm.id, trigger: 'never' });

    const r = reachReport(m);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name).sort()).toEqual(['beyond', 'island']);
    expect(only.transitions.dead.map((t) => t.id)).toEqual([dead.id]);
    const unreachable = r.diagnostics.filter((d) => d.code === UNREACHABLE_STATE_CODE);
    expect(unreachable).toHaveLength(2);
    expect(unreachable[0].severity).toBe('warning');
    expect(unreachable[0].message).toContain('exhaustive under');
    const deadRow = r.diagnostics.find((d) => d.code === DEAD_TRANSITION_CODE);
    expect(deadRow!.message).toContain('never enabled');
  });

  it('names a state nothing leaves, and not one marked final', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Stuck');
    const a = f.state('a', sm.id);
    const trap = f.state('trap', sm.id);
    f.transition(a.id, trap.id, { ownerId: sm.id, trigger: 'go' });
    const r = reachReport(m);
    expect(r.machines[0].deadlocks.map((d) => d.leaf.name)).toEqual(['trap']);
    const finding = r.diagnostics.find((d) => d.code === DEADLOCK_CODE);
    expect(finding!.message).toContain('not marked final');
    expect(finding!.message).toContain('reached in 1 step(s)');

    const m2 = new Model();
    const f2 = new ModelFactory(m2);
    const sm2 = f2.stateDef('Ends');
    const a2 = f2.state('a', sm2.id);
    const done = m2.create('StateUsage', {
      declaredName: 'done',
      ownerId: sm2.id,
      attrs: { kind: 'final' },
    });
    f2.transition(a2.id, done.id, { ownerId: sm2.id, trigger: 'go' });
    expect(reachReport(m2).machines[0].deadlocks).toEqual([]);
  });

  it('reads a guard, so a state behind a false guard is unreachable', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Guarded');
    f.attribute('ready', sm.id, { type: 'Boolean', value: false });
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go', guard: 'ready' });
    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name)).toEqual(['s1']);
    expect(only.transitions.dead).toHaveLength(1);
  });
});

describe('which elements are machines at all', () => {
  it('reports the machine, not each composite region inside it', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('M');
    const active = f.state('Active', sm.id);
    const s1 = f.state('s1', active.id);
    const s2 = f.state('s2', active.id);
    f.transition(s1.id, s2.id, { ownerId: active.id, trigger: 'go' });
    const done = f.state('Done', sm.id);
    f.transition(active.id, done.id, { ownerId: sm.id, trigger: 'finish' });

    expect(stateMachinesIn(m).map((e) => e.declaredName)).toEqual(['M']);
    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(true);
    // `Active` and both its substates are entered by the cascade; `Done` by the
    // outer transition. Nothing is unreachable and nothing is dead.
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
  });

  it('walks a state def nested inside a machine as a machine of its own (R1 should 9)', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const outer = f.stateDef('Outer');
    const a = f.state('a', outer.id);
    const b = f.state('b', outer.id);
    f.transition(a.id, b.id, { ownerId: outer.id });
    const inner = f.stateDef('Inner', outer.id);
    const p = f.state('p', inner.id);
    const q = f.state('q', inner.id);
    f.transition(p.id, q.id, { ownerId: inner.id });

    // Both definitions are machines: the nested one is not folded into the outer.
    expect(stateMachinesIn(m).map((e) => e.declaredName)).toEqual(['Outer', 'Inner']);
    const machines = reachReport(m).machines;
    const outerR = machines.find((x) => x.machine.name === 'Outer')!;
    const innerR = machines.find((x) => x.machine.name === 'Inner')!;
    // The nested definition's states and transition belong to IT, so the outer
    // machine neither reports them unreachable nor counts them dead.
    expect(outerR.states.total).toBe(2);
    expect(outerR.states.unreachable).toEqual([]);
    expect(outerR.transitions.total).toBe(1);
    expect(outerR.transitions.dead).toEqual([]);
    expect(innerR.states.total).toBe(2);
    expect(innerR.states.reachable.map((s) => s.name)).toEqual(['p', 'q']);
    expect(innerR.states.unreachable).toEqual([]);
  });
});

/* ═══════════ a nested `state def`: the machine that holds it, and a transition across it ═══════════ */

/** Review B's three nested-definition probes (O1: H1, C3), as written there. */
const NEST2_INTO = `package Nest2 {
    state def Outer {
        state a;
        state b;
        transition ax first a accept e then Inner::x;
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
            transition yb first y accept back then Outer::b;
        }
    }
}
`;
const NEST3_FIRST = `package Nest3 {
    state def Outer {
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
        }
        state a;
        state b;
        transition ab first a accept e then b;
    }
}
`;
const NEST6_PROP = `package Nest6 {
    state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state a;
        state b;
        transition ab first a accept e then b;
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
        }
    }
}
`;

/** Review S3's one-way crossings and its foreign carrier: each names what the first fix left open. */
const INTO_ONLY = `package IntoOnly {
    state def Outer {
        state a;
        transition az first a accept e then Inner::z;
        state def Inner {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state z"; }
            state x;
            state y;
            state z;
            transition xy first x accept go then y;
        }
    }
}
`;
const OUT_ONLY = `package OutOnly {
    state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state a;
        state b;
        transition aa first a accept e then a;
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
            transition yb first y accept back then Outer::b;
        }
    }
}
`;
const INNER_EDGE = `package InnerEdge {
    state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state a;
        state b;
        transition aa first a accept e then a;
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
            transition ab2 first Outer::a accept f then Outer::b;
        }
    }
}
`;
const INTO_DEF = `package ToDef {
    state def Outer {
        state a;
        state b;
        transition ai first a accept e then Inner;
        transition ab first a accept f then b;
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
        }
    }
}
`;
const TOP_CROSS = `package TopCross {
    state def A {
        state a0;
        transition ab first a0 accept e then B::z;
    }
    state def B {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state z"; }
        state b0;
        state z;
        transition bb first b0 accept go then b0;
    }
}
`;
const INTO_PLAIN = `package Nm {
    state def Outer {
        state a;
        state b;
        transition ax first a accept e then Inner::x;
        transition ab first a accept f then b;
        state def Inner {
            state x;
            state y;
        }
    }
}
`;
const LEAK = `package Leak {
    state def Outer {
        state a;
        state b;
        transition ab first a accept e then b;
        state def Inner {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state y"; }
            state x;
            state y;
            transition xy first x accept go then y;
        }
    }
}
`;
// `Inner` owns no transition, so it is no machine; `Deep`, inside it, owns one
// and is. `Outer`'s own property holds.
const STRANDED = `package Q4 {
    state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state c"; }
        state a;
        state b;
        state c;
        transition ab first a accept e then b;
        state def Inner {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state a"; }
            state x {
                @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }
            }
            state def Deep {
                @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state q"; }
                state q;
                state r;
                transition qr first q accept go then r;
            }
        }
    }
}
`;

/**
 * The same carriers on a TOP-LEVEL `state def` that owns no transition: `Lone`
 * steps by a succession alone, so it is no machine, and it is written inside
 * none, so no machine's text holds its carriers either. `Deep` inside it is a
 * machine with its own carrier; `Plain` carries nothing; `M` is a machine
 * beside them.
 */
const TOP_STRANDED = `package T1 {
    state def Lone {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state a;
        state b {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state a"; }
        }
        first a then b;
        state def Deep {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state q"; }
            state q;
            state r;
            transition qr first q accept go then r;
        }
    }
    state def Plain {
        state p1;
        state p2;
    }
    state def M {
        state m1;
        state m2;
        transition t first m1 accept go then m2;
    }
}
`;

describe('a nested state def: the machine that holds it, and a transition across its boundary', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sysprose-nested-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const fileOf = (name: string, text: string): string => {
    const f = join(dir, name);
    writeFileSync(f, text);
    return f;
  };
  const modelOf = async (text: string): Promise<Model> =>
    (await loadModelText(text, { fileName: 'nested.sysml', library: 'none' })).model!;
  const idOf = (m: Model, qn: string): ElementId => m.all().find((e) => m.qualifiedName(e.id) === qn)!.id;
  const ref2 = (m: Model, id: ElementId) => ({ id, name: m.get(id)?.declaredName ?? '', qualifiedName: m.qualifiedName(id) || id });

  /*
   * THE SELF-CONTRADICTION (H1). `ax` is written in `Outer` and leads into the
   * nested definition; `yb` is written in `Inner` and leads out of it. The step
   * relation stops at the boundary from both sides, so `Outer`'s walk entered
   * `Inner::x` and found no way out, and `Inner`'s walk followed `yb` out to
   * `b` — one report printed `unreachable b` and `no way out b … reached in 2
   * step(s)`. Each machine is now refused on the edge its own relation holds.
   */
  it('refuses both machines of nest2-into by name, so the report no longer contradicts itself', async () => {
    const model = await modelOf(NEST2_INTO);
    const r = reachReport(model);
    const named = (qn: string) => r.machines.find((m) => m.machine.qualifiedName === qn)!;
    const refusals = (qn: string) =>
      named(qn).unsupported.map((u) => [u.construct, u.elementId ? model.qualifiedName(u.elementId) : null]);
    // Each machine on BOTH edges: the one its own relation holds, and the one
    // written on the other side that names one of its states.
    expect(refusals('Nest2::Outer')).toEqual([
      ['machine-boundary', 'Nest2::Outer::ax'],
      ['machine-boundary', 'Nest2::Outer::Inner::yb'],
    ]);
    expect(refusals('Nest2::Outer::Inner')).toEqual([
      ['machine-boundary', 'Nest2::Outer::Inner::yb'],
      ['machine-boundary', 'Nest2::Outer::ax'],
    ]);
    expect(named('Nest2::Outer').unsupported[0].detail).toContain(
      'into the nested `state def` `Nest2::Outer::Inner`, a machine of its own',
    );
    expect(named('Nest2::Outer').unsupported[1].detail).toContain(
      'is written outside this machine, in `Nest2::Outer::Inner`',
    );
    expect(named('Nest2::Outer::Inner').unsupported[0].detail).toContain(
      'out of this nested `state def`, into `Nest2::Outer`, the machine it is written in',
    );
    for (const m of r.machines) {
      expect(m.exhaustive, m.machine.qualifiedName).toBe(false);
      expect(m.suppressed, m.machine.qualifiedName).toBe(true);
      expect(m.states.unreachable, m.machine.qualifiedName).toEqual([]);
      expect(m.transitions.dead, m.machine.qualifiedName).toEqual([]);
      expect(m.deadlocks, m.machine.qualifiedName).toEqual([]);
    }
    // Refusals and no finding: neither `b unreachable` nor `b … reached`.
    expect(new Set(r.diagnostics.map((d) => d.code))).toEqual(new Set([BEHAVIOUR_UNSUPPORTED_CODE]));
    const kinds = reachLines(r, { name: 'nest2-into.sysml' }).map((l) => l.kind);
    expect(kinds).not.toContain('unreachable');
    expect(kinds).not.toContain('no-way-out');
    expect(kinds.filter((k) => k === 'not-explored')).toHaveLength(4);
    // The census counts both crossing edges `refused` on each side — the one
    // written outside the region as well, which its domain used to miss — and
    // leaves nothing over.
    for (const machine of ['Nest2::Outer', 'Nest2::Outer::Inner']) {
      const census = edgeCensus(model, idOf(model, machine));
      expect(census.unaccounted, machine).toEqual([]);
      for (const edge of ['Nest2::Outer::ax', 'Nest2::Outer::Inner::yb']) {
        expect(census.rows.find((row) => row.qualifiedName === edge)?.account, `${machine}: ${edge}`).toBe('refused');
      }
    }
  });

  /*
   * A ONE-WAY CROSSING REFUSES THE FAR SIDE TOO. Refusing only the machine whose
   * relation holds the edge left the other walked as though the edge were not
   * there: `Inner` published `unreachable z` and a PASS for `absence z` while a
   * run of `Outer` ends in `Inner::z`, and `Outer` published `unreachable b`
   * while a run of `Inner` ends in `Outer::b`. The edge written in `Inner`
   * between two of `Outer`'s states is the same hole with both ends on one side.
   */
  it('refuses both machines of a one-way crossing, from either side, and decides no property over them', async () => {
    for (const [text, edge, far, run] of [
      [INTO_ONLY, 'IntoOnly::Outer::az', 'IntoOnly::Outer::Inner', { machine: 'IntoOnly::Outer', events: ['e'], stands: 'IntoOnly::Outer::a' }],
      [OUT_ONLY, 'OutOnly::Outer::Inner::yb', 'OutOnly::Outer', { machine: 'OutOnly::Outer::Inner', events: ['go', 'back'], stands: 'OutOnly::Outer::Inner::y' }],
      [INNER_EDGE, 'InnerEdge::Outer::Inner::ab2', 'InnerEdge::Outer', null],
    ] as const) {
      const model = await modelOf(text);
      const r = reachReport(model);
      expect(r.machines, edge).toHaveLength(2);
      for (const m of r.machines) {
        const qn = m.machine.qualifiedName;
        expect(m.unsupported.map((u) => [u.construct, model.qualifiedName(u.elementId!)]), qn).toEqual([
          ['machine-boundary', edge],
        ]);
        expect(m.exhaustive, qn).toBe(false);
        expect(m.states.unreachable, qn).toEqual([]);
        expect(m.transitions.dead, qn).toEqual([]);
        const census = edgeCensus(model, m.machine.id);
        expect(census.unaccounted, qn).toEqual([]);
        expect(census.rows.find((row) => row.qualifiedName === edge)?.account, qn).toBe('refused');
        // Every carrier is decided over nothing: each machine is refused.
        for (const p of behaviourReport(model, { machineId: m.machine.id }).properties) {
          expect(p.claim, qn).toBe('inconclusive');
          expect(p.code, qn).toBe(BEHAVIOUR_UNSUPPORTED_CODE);
        }
      }
      // The far machine has the carrier: it is refused rather than passed.
      expect(behaviourReport(model, { machineId: idOf(model, far) }).exitCode, far).toBe(2);
      // The run the reviewer's oracle found, which the far side's walk had ignored:
      // the simulator refuses the step the walk refuses (docs/06 §8.14), so it
      // stops where it stands and never stands in the far state.
      if (run !== null) {
        const res = runStateMachine(model, idOf(model, run.machine), [...run.events]);
        expect(res.refused && model.qualifiedName(res.refused.transitionId), edge).toBe(edge);
        expect(model.qualifiedName(res.finalState!), edge).toBe(run.stands);
        expect(res.complete, edge).toBe(false);
      }
    }
  });

  /*
   * TWO TOP-LEVEL MACHINES ARE NO DIFFERENT. `A`'s transition into `B::z` was
   * walked by `A` and ignored by `B`, which published `unreachable z` and a PASS
   * for `absence z` beside a run of `A` that ends in `B::z`.
   */
  it('refuses both top-level machines a transition between them joins', async () => {
    const model = await modelOf(TOP_CROSS);
    const r = reachReport(model);
    expect(r.machines.map((m) => [m.machine.qualifiedName, m.unsupported.map((u) => u.construct), m.exhaustive])).toEqual([
      ['TopCross::A', ['machine-boundary'], false],
      ['TopCross::B', ['machine-boundary'], false],
    ]);
    expect(r.machines[0].unsupported[0].detail).toContain('out of this machine, into `TopCross::B`, a machine of its own');
    expect(r.machines[1].unsupported[0].detail).toContain('is written outside this machine, in `TopCross::A`');
    expect(behaviourReport(model, { machineId: idOf(model, 'TopCross::B') }).properties[0].claim).toBe('inconclusive');
    const run = runStateMachine(model, idOf(model, 'TopCross::A'), ['e']);
    expect(run.refused && model.qualifiedName(run.refused.transitionId)).toBe('TopCross::A::ab');
    expect(model.qualifiedName(run.finalState!)).toBe('TopCross::A::a0');
    expect(refusedStepSentence(model, idOf(model, 'TopCross::A'), run.refused!.transitionId)).toBe(
      '`TopCross::A::ab` leads from `TopCross::A::a0` to `TopCross::B::z`, and `TopCross::B::z` lies outside this ' +
        'machine’s region, a state of `TopCross::B`, a machine of its own. Each machine steps only by its own ' +
        'transitions, so what a step across that boundary exits and enters is not defined here: the run stops where ' +
        'it stands without taking it, and takes no step after it.',
    );
  });

  /*
   * A SPECIALISATION OR A TYPED USAGE that adds a step over the states it
   * inherits is read through its general machine (`machineRegion`, one view for
   * the walk and the interpreter): the general's states and steps first, then its
   * own. The general is walked alone and never takes the added step, so `c` is
   * unreachable there and reached in the specialisation, where it is a deadlock.
   */
  it('walks a specialisation or a typed usage with a step of its own over its general machine, and the general alone', async () => {
    const cases: Array<[string, string, string]> = [
      [
        `package W2 {
          state def Base { state a; state b; state c; transition ab first a accept go then b; }
          state def Derived :> Base { transition bc first b accept more then c; }
        }`,
        'W2::Base',
        'W2::Derived',
      ],
      [
        `package W2t {
          state def Modes { state a; state b; state c; transition ab first a accept go then b; }
          part def Drone { exhibit state m : Modes { transition bc first b accept more then c; } }
        }`,
        'W2t::Modes',
        'W2t::Drone::m',
      ],
    ];
    for (const [text, base, sub] of cases) {
      const model = await modelOf(text);
      const r = reachReport(model);
      expect(r.machines.map((m) => [m.machine.qualifiedName, m.unsupported.map((u) => u.construct), m.exhaustive])).toEqual([
        [base, [], true],
        [sub, [], true],
      ]);
      const [onBase, onSub] = r.machines;
      expect(onBase.states.unreachable.map((s) => s.qualifiedName)).toEqual([`${base}::c`]);
      expect(onSub.states.unreachable).toEqual([]);
      expect(onSub.deadlocks.map((d) => [d.leaf.qualifiedName, d.steps])).toEqual([[`${base}::c`, 2]]);
      const dead = r.diagnostics.filter((d) => d.code === DEADLOCK_CODE);
      expect(dead.map((d) => d.message)).toEqual([
        expect.stringContaining(`state \`${base}::b\` has no enabled`),
        expect.stringContaining(`state \`${base}::c\` (inherited) in \`${sub}\` has no enabled`),
      ]);
      // The interpreter reads the same view: the general never takes the added step, the specialisation does.
      const onBaseRun = runStateMachine(model, idOf(model, base), ['go', 'more']);
      expect(onBaseRun.fired.map((q) => model.qualifiedName(q.transitionId))).toEqual([`${base}::ab`]);
      expect(model.qualifiedName(onBaseRun.finalState!)).toBe(`${base}::b`);
      const onSubRun = runStateMachine(model, idOf(model, sub), ['go', 'more']);
      expect(onSubRun.fired.map((q) => model.qualifiedName(q.transitionId))).toEqual([`${base}::ab`, `${sub}::bc`]);
      expect(model.qualifiedName(onSubRun.finalState!)).toBe(`${base}::c`);
    }
  });

  /*
   * A TYPED USAGE WITH NO BODY is no machine of its own (decision 22): it is
   * reported through its definition, which keeps its findings once.
   */
  it('counts one machine for a typed usage with no step of its own', async () => {
    const model = await modelOf(`package Ty {
      state def Modes { state a; state y; state z; transition ay first a accept go then y; }
      part def Drone { exhibit state m : Modes; }
    }`);
    const r = reachReport(model);
    expect(r.machines.map((m) => m.machine.qualifiedName)).toEqual(['Ty::Modes']);
    expect(r.machines[0].states.unreachable.map((s) => s.qualifiedName)).toEqual(['Ty::Modes::z']);
    expect(r.machines[0].deadlocks.map((d) => d.leaf.qualifiedName)).toEqual(['Ty::Modes::y']);
  });

  /*
   * WHAT IS STILL REFUSED, each in its own sentence: two general machines, two
   * starts, a redefined member, a cycle. The machine is not walked and its
   * general still is, since the step it adds is covered by no view.
   */
  it('refuses a specialisation this walk does not read, with the reason, and keeps what it cannot read unexplored', async () => {
    const model = await modelOf(`package Rf {
      state def Base { state a; state b { exit action x0; } transition ab first a accept go then b; }
      state def Other { state a; transition oo first a accept x then a; }
      state def Two :> Base, Other { state t; transition bt first b accept y then t; }
      state def Redef :> Base { state :>> b { entry action e0; } transition ba first b accept back then a; }
    }`);
    const r = reachReport(model);
    const row = (qn: string) => r.machines.find((m) => m.machine.qualifiedName === qn)!;
    for (const qn of ['Rf::Two', 'Rf::Redef']) {
      expect(row(qn).unsupported.map((u) => u.construct), qn).toContain('machine-boundary');
      expect(row(qn).exhaustive, qn).toBe(false);
    }
    expect(row('Rf::Two').unsupported[0].detail).toContain('has two general machines');
    expect(row('Rf::Two').unsupported[0].detail).toContain('both declare `a`');
    expect(row('Rf::Redef').unsupported[0].detail).toContain('redefines a member of a general machine');
    // The general of a refused specialisation is refused too: its step `bt` is written where no view takes it.
    expect(row('Rf::Base').unsupported.map((u) => u.construct)).toContain('machine-boundary');
  });

  /*
   * A TRANSITION TO THE NESTED DEFINITION ITSELF crosses too. `Inner` is in the
   * outer region — the boundary stops below it — so `then Inner` was walked as
   * an ordinary step: the walk cascaded into `Inner::x` and published `no way
   * out Inner::x` as an exhaustive deadlock of `Outer`, while a run of `Outer`
   * stays at `Inner` itself. Entering a machine at its root is starting it, so
   * `Inner` is still walked whole.
   */
  it('refuses the outer machine of a transition to the nested definition itself, and walks the definition whole', async () => {
    const model = await modelOf(INTO_DEF);
    const r = reachReport(model);
    expect(r.machines.map((m) => [m.machine.qualifiedName, m.unsupported.map((u) => model.qualifiedName(u.elementId!)), m.exhaustive])).toEqual([
      ['ToDef::Outer', ['ToDef::Outer::ai'], false],
      ['ToDef::Outer::Inner', [], true],
    ]);
    expect(r.machines[0].deadlocks).toEqual([]);
    expect(r.machines[0].unsupported[0].detail).toContain(
      'leads from `ToDef::Outer::a` to `ToDef::Outer::Inner`, into the nested `state def` `ToDef::Outer::Inner`',
    );
    const outerId = idOf(model, 'ToDef::Outer');
    // The simulator refuses the step too, where it used to enter `Inner` and stay.
    const crossed = runStateMachine(model, outerId, ['e']);
    expect(crossed.visited.map((id) => model.qualifiedName(id))).toEqual(['ToDef::Outer::a']);
    expect(crossed.refused && model.qualifiedName(crossed.refused.transitionId)).toBe('ToDef::Outer::ai');
    expect(refusedStepSentence(model, outerId, crossed.refused!.transitionId)).toContain(
      '`ToDef::Outer::Inner` lies outside this machine’s region, a machine of its own.',
    );
    const row = behaviourReport(model, { machineId: outerId, pattern: 'pattern=absence, scope=globally, p=state b' });
    expect(row.properties[0].claim).toBe('inconclusive');
    expect(row.exitCode).toBe(2);
  });

  /*
   * THE REPLAY READS WHERE THE RUN RESTS. The walk's witness for `then Inner`
   * stood on `Inner::x`; the run fires the same transition and stays at
   * `Inner`. The replay accepted it because `Inner` was on the witness's stack.
   * It now compares the state the interpreter comes to rest in, step by step.
   */
  it('does not replay a witness whose step cascades where the interpreter does not', async () => {
    const model = await modelOf(INTO_DEF);
    const outerId = idOf(model, 'ToDef::Outer');
    const ref = (qn: string) => ({ id: idOf(model, qn), name: qn.split('::').pop()!, qualifiedName: qn });
    const ai = model.get(idOf(model, 'ToDef::Outer::ai'))!;
    const witness: TraceStep[] = [
      { index: 0, event: '-', transition: null, leaf: ref('ToDef::Outer::a'), stack: [ref('ToDef::Outer::a')], holds: [] },
      {
        index: 1,
        event: 'e',
        transition: {
          id: ai.id,
          name: 'ai',
          qualifiedName: 'ToDef::Outer::ai',
          from: ref('ToDef::Outer::a'),
          to: ref('ToDef::Outer::Inner'),
          label: 'e',
        },
        leaf: ref('ToDef::Outer::Inner::x'),
        stack: [ref('ToDef::Outer::Inner'), ref('ToDef::Outer::Inner::x')],
        holds: ['p'],
      },
    ];
    const replay = replayWitness(model, outerId, witness, MAX_COMPLETION);
    expect(replay.replays).toBe(false);
    expect(replay.step).toBe(1);
    // The interpreter no longer takes the step at all (docs/06 §8.14), so the
    // witness departs at the transition.
    expect(replay.reason).toBe(
      'at step 1 the witness fires `ai (a -> Inner)` on `e` and the interpreter fires nothing more',
    );
    // A departure at the trigger names the transition by its endpoints, without
    // its trigger, so the message carries no nested backticks.
    const wrongEvent = replayWitness(model, outerId, [witness[0], { ...witness[1], event: 'zz' }], MAX_COMPLETION);
    expect(wrongEvent.replays).toBe(false);
    expect(wrongEvent.reason).toBe(
      'at step 1 the witness fires `ai (a -> Inner)` on `zz` and the interpreter fires nothing more',
    );
    // ANONYMOUS transitions share one qualified name, so the two sides of a departure
    // are told apart by their endpoints.
    const anon = await modelOf(`package Anon { state def M {
      entry; then a;
      state a; state b; state c;
      transition first a accept e then b;
      transition first a accept f then c;
      transition first b accept e then c;
    } }`);
    const anonId = idOf(anon, 'Anon::M');
    const trs = anon.all().filter((x) => x.eClass === 'TransitionUsage');
    const endpoints = (t: (typeof trs)[number]) => ({
      id: t.id,
      name: '',
      qualifiedName: anon.qualifiedName(t.id) || t.id,
      from: ref2(anon, t.source![0]),
      to: ref2(anon, t.target![0]),
      label: 'e',
    });
    const bc = trs.find((t) => anon.get(t.source![0])!.declaredName === 'b')!;
    const forged = replayWitness(
      anon,
      anonId,
      [
        { index: 0, event: '-', transition: null, leaf: ref2(anon, idOf(anon, 'Anon::M::a')), stack: [], holds: [] },
        { index: 1, event: 'e', transition: endpoints(bc), leaf: ref2(anon, idOf(anon, 'Anon::M::c')), stack: [], holds: [] },
      ],
      MAX_COMPLETION,
    );
    expect(forged.replays).toBe(false);
    expect(forged.reason).toBe(
      'at step 1 the witness fires `b -> c` on `e` and the interpreter fires `a -> b` on `e`',
    );
    // Nor does one ending where the run used to rest: the interpreter takes no
    // step across the boundary now, so no witness of it replays.
    const resting: TraceStep[] = [
      witness[0],
      { ...witness[1], leaf: ref('ToDef::Outer::Inner'), stack: [ref('ToDef::Outer::Inner')] },
    ];
    expect(replayWitness(model, outerId, resting, MAX_COMPLETION).replays).toBe(false);
  });

  /*
   * A NESTED DEFINITION THAT OWNS NO TRANSITION is not a machine, and the
   * refusal no longer calls it one under a header that counts one machine.
   */
  it('names a nested definition that owns no transition as one no walk enters', async () => {
    const model = await modelOf(INTO_PLAIN);
    const r = reachReport(model);
    expect(r.machines.map((m) => m.machine.qualifiedName)).toEqual(['Nm::Outer']);
    expect(r.machines[0].unsupported[0].detail).toContain(
      'into the nested `state def` `Nm::Outer::Inner`, a definition this walk stops at and no walk enters',
    );
    expect(r.machines[0].unsupported[0].detail).not.toContain('a machine of its own');
    // The simulator's sentence for a step into a state written in it says so; for a step into the
    // definition itself it names the definition and does not call it a thing written in one.
    const outerId = idOf(model, 'Nm::Outer');
    const ax = runStateMachine(model, outerId, ['e']).refused!.transitionId;
    expect(refusedStepSentence(model, outerId, ax)).toContain('lies outside this machine’s region, written in a nested `state def`.');
    const toDef = await modelOf(
      'package Nd { state def Outer { state a; state def Inner { state x; } transition ai first a accept e then Inner; } }',
    );
    const toDefOuter = idOf(toDef, 'Nd::Outer');
    const ai = runStateMachine(toDef, toDefOuter, ['e']).refused!.transitionId;
    const sentence = refusedStepSentence(toDef, toDefOuter, ai);
    expect(sentence).toContain('`Nd::Outer::Inner` lies outside this machine’s region, a nested `state def` that owns no transition.');
    expect(sentence).not.toContain('written in a nested');
  });

  /*
   * WHAT THE OUTER MACHINE IS CHECKED AGAINST STOPS WHERE ITS WALK STOPS. Once
   * `--element Outer` named `Outer`, its property list and its atoms still read
   * every descendant: `Inner`'s carrier was checked against `Outer`'s walk too,
   * which never stands on `Inner::y`, and printed PASS (exit 0) beside the FAIL
   * the same claim gets on `Inner`.
   */
  it('gives the outer machine only the properties and atoms of its own region', async () => {
    const model = await modelOf(LEAK);
    const outerId = idOf(model, 'Leak::Outer');
    const innerId = idOf(model, 'Leak::Outer::Inner');
    expect(behaviourReport(model, { machineId: outerId }).properties).toEqual([]);
    expect(behaviourReport(model, { machineId: innerId }).properties.map((p) => p.claim)).toEqual(['fail']);
    for (const p of ['state y', 'fires xy', 'node x', 'trigger go']) {
      const row = behaviourReport(model, { machineId: outerId, pattern: `pattern=absence, scope=globally, p=${p}` });
      expect(row.properties[0].claim, p).toBe('inconclusive');
      expect(row.properties[0].code, p).toBe('verification/unknown-atom');
      expect(row.exitCode, p).toBe(2);
    }
    // The outer machine's own atoms still resolve.
    expect(
      behaviourReport(model, { machineId: outerId, pattern: 'pattern=absence, scope=globally, p=state b' }).properties[0].claim,
    ).toBe('fail');

    const file = fileOf('leak.sysml', LEAK);
    const outer = await reachCli(['check-behaviour', file, '--no-library', '--element', 'Leak::Outer']);
    expect(outer.code).toBe(2);
    expect(outer.stdout).not.toContain('PASS');
    const inner = await reachCli(['check-behaviour', file, '--no-library', '--element', 'Leak::Outer::Inner']);
    expect(inner.code).toBe(1);
    expect(inner.stdout).toContain('FAIL         `state y` never holds, over the whole run');
    const atom = await reachCli([
      'check-behaviour',
      file,
      '--no-library',
      '--element',
      'Leak::Outer',
      '--pattern',
      'pattern=absence, scope=globally, p=state y',
    ]);
    expect(atom.code).toBe(2);
    expect(atom.stdout + atom.stderr).toContain('verification/unknown-atom');
  }, 60_000);

  /*
   * A PROPERTY NO WALK STANDS ON IS REPORTED, NOT DROPPED (the S4 review's `q4`
   * probe). The region reading above gave `Inner`'s carriers to `Inner` — but
   * an `Inner` that owns no transition is no machine, so they were checked by
   * nothing: `--element Outer` printed its own PASS and exited 0, and
   * `--element Outer::Inner` sent the reader back to `Outer`. They are now
   * `Outer`'s rows, refused as inconclusive and naming the definition; a
   * nested definition that IS a machine keeps its own.
   */
  it('reports the carriers of a nested definition that owns no transition on the machine that holds it', async () => {
    const model = await modelOf(STRANDED);
    const outerId = idOf(model, 'Q4::Outer');
    expect(propertiesOf(model, outerId).map((p) => [p.p, p.carrier, p.stranded ?? null])).toEqual([
      ['state c', 'Q4::Outer', null],
      ['state a', 'Q4::Outer::Inner', 'Q4::Outer::Inner'],
      ['state x', 'Q4::Outer::Inner::x', 'Q4::Outer::Inner'],
    ]);
    const report = behaviourReport(model, { machineId: outerId });
    expect(report.properties.map((p) => [p.claim, p.code])).toEqual([
      ['pass', null],
      ['inconclusive', 'verification/behaviour-unsupported-construct'],
      ['inconclusive', 'verification/behaviour-unsupported-construct'],
    ]);
    // Refused before it is read: `state a` names a state of `Outer` and would
    // resolve there, and `state x` would not — neither is asked.
    for (const row of report.properties.slice(1)) {
      expect(row.sentence).toBe('absence — not checked');
      expect(row.detail).toContain('carried by `Q4::Outer::Inner`, a `state def` written inside this machine that owns no transition');
      expect(row.configs).toBe(0);
    }
    expect(report.exitCode).toBe(2);
    // `Deep` owns a transition: a machine, whose carrier is its own.
    expect(propertiesOf(model, idOf(model, 'Q4::Outer::Inner::Deep')).map((p) => [p.p, p.stranded ?? null])).toEqual([
      ['state q', null],
    ]);
    const file = fileOf('stranded.sysml', STRANDED);
    const outer = await reachCli(['check-behaviour', file, '--no-library', '--element', 'Q4::Outer']);
    expect(outer.code).toBe(2);
    expect(outer.stdout).toContain('Q4::Outer — 3 properties: 1 pass, 0 fail, 0 vacuous, 2 inconclusive');
    expect(outer.stdout).toContain('INCONCLUSIVE absence — not checked');
    expect(outer.stdout).toContain('info verification/behaviour-unsupported-construct');
  }, 60_000);

  /*
   * AND ON A TOP-LEVEL DEFINITION THAT OWNS NO TRANSITION. There is no machine
   * whose text holds `Lone`'s carriers, so `--element T1::Lone` was refused as
   * holding no state machine (or checked `Deep` alone, the one machine inside
   * it) and the carriers were reported by nothing. A reference that IS such a
   * definition and carries a property now names it, as a reference that is a
   * machine names that machine: every property is `inconclusive`, `… — not
   * checked`, exit 2, as the nested definition's are on `Outer`.
   */
  it('reports the carriers of a top-level definition that owns no transition, named by itself', async () => {
    const model = await modelOf(TOP_STRANDED);
    const loneId = idOf(model, 'T1::Lone');
    expect(stateMachinesIn(model).map((m) => model.qualifiedName(m.id))).toEqual(['T1::Lone::Deep', 'T1::M']);
    const found = behaviourMachineFor(model, loneId);
    expect(found.ok && found.machine.id).toBe(loneId);
    // Its own carriers, down to the machine inside it, whose carrier is its own.
    expect(propertiesOf(model, loneId).map((p) => [p.p, p.carrier, p.stranded ?? null])).toEqual([
      ['state b', 'T1::Lone', 'T1::Lone'],
      ['state a', 'T1::Lone::b', 'T1::Lone'],
    ]);
    const report = behaviourReport(model, { machineId: loneId });
    expect(report.properties.map((p) => [p.claim, p.code, p.sentence])).toEqual([
      ['inconclusive', 'verification/behaviour-unsupported-construct', 'absence — not checked'],
      ['inconclusive', 'verification/behaviour-unsupported-construct', 'absence — not checked'],
    ]);
    for (const row of report.properties) {
      expect(row.detail).toContain('`T1::Lone` is a `state def` that owns no transition and is written inside no machine');
      // `Deep`'s own FAIL is not on this run, so every row names it: the
      // reference that decides it (the S2 review's `top3` probe).
      expect(row.detail).toContain('The machine written inside it, `T1::Lone::Deep`, is checked when it is named itself.');
      expect(row.configs).toBe(0);
    }
    expect(report.exitCode).toBe(2);
    // A `--pattern` against it is refused the same way, never walked.
    const flag = behaviourReport(model, { machineId: loneId, pattern: 'pattern=absence, scope=globally, p=state b' });
    expect(flag.properties.map((p) => [p.property.source, p.claim, p.code])).toEqual([
      ['model', 'inconclusive', 'verification/behaviour-unsupported-construct'],
      ['model', 'inconclusive', 'verification/behaviour-unsupported-construct'],
      ['flag', 'inconclusive', 'verification/behaviour-unsupported-construct'],
    ]);
    // `Deep` and `M` are checked as they were, and a definition that carries
    // nothing is still no machine to name.
    expect(behaviourReport(model, { machineId: idOf(model, 'T1::Lone::Deep') }).properties.map((p) => p.claim)).toEqual([
      'fail',
    ]);
    expect(behaviourMachineFor(model, idOf(model, 'T1::Plain')).ok).toBe(false);

    // Two of them inside it are both named.
    const two = await modelOf(`package L2 {
      state def Lone {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state def A { state x; state y; transition xy first x accept go then y; }
        state b;
        state def Deep { state q; state r; transition qr first q accept go then r; }
      }
    }`);
    const twoLone = idOf(two, 'L2::Lone');
    expect(behaviourMachineFor(two, twoLone)).toMatchObject({ ok: true, machine: { id: twoLone } });
    expect(behaviourMachineFor(two, idOf(two, 'L2::Lone::A'))).toMatchObject({ ok: true, machine: { id: idOf(two, 'L2::Lone::A') } });
    const twoRows = behaviourReport(two, { machineId: twoLone }).properties;
    expect(twoRows.map((p) => [p.claim, p.code])).toEqual([['inconclusive', 'verification/behaviour-unsupported-construct']]);
    expect(twoRows[0].detail).toContain(
      'The machines written inside it — `L2::Lone::A`, `L2::Lone::Deep` — are each checked when named themselves.',
    );
    // A transition in a composite state is one of the machine around it, whose own property is then checked.
    const held = await modelOf(`package L3 {
      state def Holds {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        entry; then a;
        state a { entry; then x; state x; state y; transition xy first x accept go then y; }
        state b;
      }
    }`);
    const holds = idOf(held, 'L3::Holds');
    expect(behaviourMachineFor(held, idOf(held, 'L3::Holds::a'))).toMatchObject({ ok: false, holder: holds });
    expect(behaviourReport(held, { machineId: holds }).properties.map((p) => p.claim)).toEqual(['pass']);

    const file = fileOf('top-stranded.sysml', TOP_STRANDED);
    const lone = await reachCli(['check-behaviour', file, '--no-library', '--element', 'T1::Lone']);
    expect(lone.code).toBe(2);
    expect(lone.stdout).toContain('T1::Lone — 2 properties: 0 pass, 0 fail, 0 vacuous, 2 inconclusive');
    expect(lone.stdout).toContain('INCONCLUSIVE absence — not checked');
    expect(lone.stdout).toContain('The machine written inside it, `T1::Lone::Deep`, is checked when it is named itself.');
    expect(lone.stdout).toContain('info verification/behaviour-unsupported-construct');
    const plain = await reachCli(['check-behaviour', file, '--no-library', '--element', 'T1::Plain']);
    expect(plain.code).toBe(2);
    expect(plain.stderr).toContain('`T1::Plain` holds no state machine');
  }, 60_000);

  /*
   * AND WHERE NOTHING NAMES IT (behaviour-rest S2). Only a reference that is the
   * definition itself reported its carriers. The package holding it listed the
   * two machines and left it out; a package holding it beside ONE machine
   * checked that machine and passed the definition's properties over (exit 0
   * when the machine's own held); and a state in it was refused as holding no
   * state machine, with no word of the definition.
   */
  it('counts a lone definition beside the machines a reference holds, and names it for a state written in it', async () => {
    const model = await modelOf(TOP_STRANDED);
    const [pkgId, loneId, deepId, mId] = ['T1', 'T1::Lone', 'T1::Lone::Deep', 'T1::M'].map((q) => idOf(model, q));
    expect(loneCarriersIn(model).map((d) => d.id)).toEqual([loneId]);
    const pkg = behaviourMachineFor(model, pkgId);
    expect(pkg.ok).toBe(false);
    expect(!pkg.ok && pkg.candidates).toEqual([deepId, mId, loneId]);
    expect(!pkg.ok && pkg.message).toBe(
      [
        '`T1` holds 2 state machines and 1 `state def` that is no machine and carries a property:',
        '    T1::Lone::Deep [StateDefinition]',
        '    T1::M [StateDefinition]',
        '    T1::Lone [StateDefinition] — owns no transition and sits in no machine: named, its 2 properties are reported as not checked',
        '  name one of them — a property is a claim about one machine.',
      ].join('\n'),
    );
    const inLone = behaviourMachineFor(model, idOf(model, 'T1::Lone::a'));
    expect(!inLone.ok && [inLone.holder, inLone.message]).toEqual([
      loneId,
      '`T1::Lone::a` holds no state machine — it is inside `T1::Lone`, a `state def` that owns no transition and is ' +
        'written inside no machine, so no walk stands on its states; named itself, its 2 properties are reported as not ' +
        'checked. The machine written inside it, `T1::Lone::Deep`, is checked when it is named itself.',
    ]);
    // One that carries nothing is named too, and is no pick: naming it reports nothing.
    const inPlain = behaviourMachineFor(model, idOf(model, 'T1::Plain::p1'));
    expect(!inPlain.ok && [inPlain.holder, inPlain.message]).toEqual([
      null,
      '`T1::Plain::p1` holds no state machine — it is inside `T1::Plain`, a `state def` that owns no transition and ' +
        'is written inside no machine, so no walk stands on its states, and it carries no property',
    ]);
    // `reach` names the definition too, without what only `check-behaviour` reports
    // (the properties), and with no pick: naming the definition reports nothing to `reach`.
    const reachInLone = noMachineRefusal(model, idOf(model, 'T1::Lone::a'));
    expect(reachInLone).toEqual({
      message:
        '`T1::Lone::a` holds no state machine — it is inside `T1::Lone`, a `state def` that owns no transition and is ' +
        'written inside no machine, so no walk stands on its states. The machine written inside it, `T1::Lone::Deep`, ' +
        'is walked when it is named itself.',
      holder: null,
    });
    expect(noMachineRefusal(model, idOf(model, 'T1::Plain::p1'))).toEqual({
      message:
        '`T1::Plain::p1` holds no state machine — it is inside `T1::Plain`, a `state def` that owns no transition and ' +
        'is written inside no machine, so no walk stands on its states',
      holder: null,
    });

    // Nested lone definitions: a state in an inner one that carries nothing,
    // inside an outer one that carries a property, names the OUTER one — the
    // carrier `loneCarriersIn` lists — and offers it as the pick. The first cut
    // named the inner one and said it carried no property, and never named the
    // carrier (the step review's `D` probe).
    const nested = await modelOf(`package D {
      state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }
        state x;
        state def Inner { state a; state b; }
      }
    }`);
    const outerId = idOf(nested, 'D::Outer');
    expect(loneCarriersIn(nested).map((d) => d.id)).toEqual([outerId]);
    for (const q of ['D::Outer::Inner::a', 'D::Outer::Inner']) {
      const r = behaviourMachineFor(nested, idOf(nested, q));
      expect(!r.ok && [r.holder, r.candidates, r.message], q).toEqual([
        outerId,
        [],
        `\`${q}\` holds no state machine — it is inside \`D::Outer\`, a \`state def\` that owns no transition and is ` +
          'written inside no machine, so no walk stands on its states; named itself, its property is reported as not checked',
      ]);
    }
    // Where none of them carries one, the innermost is named, with the machines inside it as the candidates.
    const plainNest = await modelOf(`package R {
      state def Plain {
        state p;
        state def Mid { state a; state b; }
        state def Deep { state q; state r; transition qr first q accept go then r; }
      }
    }`);
    const inMid = behaviourMachineFor(plainNest, idOf(plainNest, 'R::Plain::Mid::a'));
    expect(!inMid.ok && [inMid.holder, inMid.candidates]).toEqual([null, []]);
    expect(!inMid.ok && inMid.message).toContain('it is inside `R::Plain::Mid`, a `state def`');
    const inPlain2 = behaviourMachineFor(plainNest, idOf(plainNest, 'R::Plain::p'));
    expect(!inPlain2.ok && [inPlain2.holder, inPlain2.candidates]).toEqual([null, [idOf(plainNest, 'R::Plain::Deep')]]);
    expect(!inPlain2.ok && inPlain2.message).toBe(
      '`R::Plain::p` holds no state machine — it is inside `R::Plain`, a `state def` that owns no transition and is ' +
        'written inside no machine, so no walk stands on its states, and it carries no property. The machine written ' +
        'inside it, `R::Plain::Deep`, is checked when it is named itself.',
    );
    // The climb stops at a machine (the whole-branch review's climb probe): a
    // state of a definition that owns no transition, inside machine `Mach`,
    // inside a lone `Outer` that carries a property. `Mach` reports `Inner2`'s
    // carrier (as not checked), and `Outer` its own; the refusal named
    // `Outer` and its pick row selected it.
    const climb = await modelOf(`package P {
      state def Outer {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state a"; }
        state a;
        state def Mach {
          state m1; state m2;
          transition t first m1 accept go then m2;
          state def Inner2 {
            @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }
            state x; state y;
          }
        }
      }
    }`);
    const machId = idOf(climb, 'P::Outer::Mach');
    for (const q of ['P::Outer::Mach::Inner2::x', 'P::Outer::Mach::Inner2']) {
      const r = behaviourMachineFor(climb, idOf(climb, q));
      expect(!r.ok && [r.holder, r.candidates, r.message], q).toEqual([
        machId,
        [],
        `\`${q}\` holds no state machine — it is inside \`P::Outer::Mach\`, which is one`,
      ]);
    }
    // `reach` names the machine too, as it always has for a state the machine's region holds.
    for (const q of ['P::Outer::Mach::Inner2::x', 'P::Outer::Mach::Inner2']) {
      expect(noMachineRefusal(climb, idOf(climb, q)), q).toEqual({
        message: `\`${q}\` holds no state machine — it is inside \`P::Outer::Mach\`, which is one`,
        holder: machId,
      });
    }
    const onMach = behaviourReport(climb, { machineId: machId }).properties;
    expect(onMach.map((p) => p.claim)).toEqual(['inconclusive']);
    expect(onMach[0].detail).toContain('this property is carried by `P::Outer::Mach::Inner2`');
    // A state of `Outer` itself still names `Outer`.
    const inOuter = behaviourMachineFor(climb, idOf(climb, 'P::Outer::a'));
    expect(!inOuter.ok && inOuter.holder).toBe(idOf(climb, 'P::Outer'));

    // Beside ONE machine whose own property holds: refused, where it was answered with the machine.
    const besideOne = `package T5 {
      state def Lone {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state b"; }
        state a;
        state b;
        first a then b;
      }
      state def M {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state m3"; }
        state m1; state m2; state m3;
        transition t first m1 accept go then m2;
      }
    }`;
    const file = fileOf('lone-beside-one.sysml', besideOne);
    const pkgCli = await reachCli(['check-behaviour', file, '--no-library', '--element', 'T5']);
    expect(pkgCli.code).toBe(2);
    expect(pkgCli.stderr).toContain('`T5` holds 1 state machine and 1 `state def` that is no machine and carries a property:');
    const stateCli = await reachCli(['check-behaviour', file, '--no-library', '--element', 'T5::Lone::b']);
    expect(stateCli.code).toBe(2);
    expect(stateCli.stderr).toContain('it is inside `T5::Lone`, a `state def` that owns no transition');
    // And `reach` says the same of that state (it used to print only "holds no state machine").
    const reachState = await reachCli(['reach', file, '--no-library', '--element', 'T5::Lone::b']);
    expect(reachState.code).toBe(2);
    expect(reachState.stderr).toContain(
      '`T5::Lone::b` holds no state machine — it is inside `T5::Lone`, a `state def` that owns no transition and is written inside no machine, so no walk stands on its states',
    );
    expect(reachState.stderr).not.toContain('reported as not checked');
    // The machine, named, is checked as before.
    const mCli = await reachCli(['check-behaviour', file, '--no-library', '--element', 'T5::M']);
    expect(mCli.code).toBe(0);
    // Holding the definition and no machine, a package names it.
    const aloneFile = fileOf('lone-alone.sysml', besideOne.replace(/state def M \{[\s\S]*?\n {6}\}\n/, ''));
    const aloneCli = await reachCli(['check-behaviour', aloneFile, '--no-library', '--element', 'T5']);
    expect(aloneCli.code).toBe(2);
    expect(aloneCli.stdout).toContain('T5::Lone — 1 property: 0 pass, 0 fail, 0 vacuous, 1 inconclusive');
  }, 60_000);

  /*
   * A `state def` USED AS A STATE'S TYPE STAYS LONE (behaviour-small S2, decided).
   * `state m2 : Modes` inside machine `M` does not place `Modes`' states in `M`:
   * the walk and the interpreter read only what a machine owns (`regionDescendants`,
   * `docs/06` §8.14), so no run of `M` enters `Modes::x`, and a property read
   * over `x` from `M` would hold of a state nothing visits. The definition
   * therefore stays a lone carrier and its properties are `not checked`
   * (`inconclusive`, exit 2): a refusal, never a pass.
   */
  it('keeps a state def used as a state’s type a lone definition: its properties are not checked', async () => {
    const model = await modelOf(`package T {
      state def Modes {
        @SysproseVerification::PropertyPattern { attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }
        state x; state y;
      }
      state def M {
        state m1; state m2 : Modes; state m3;
        transition t first m1 accept go then m2;
        transition t2 first m2 accept go2 then m3;
      }
    }`);
    const modesId = idOf(model, 'T::Modes');
    const mId = idOf(model, 'T::M');
    expect(isLoneDefinition(model, model.get(modesId)!)).toBe(true);
    expect(loneCarriersIn(model).map((d) => d.id)).toEqual([modesId]);
    // The walk of M and the interpreter both leave Modes' states out.
    const m = reachReport(model).machines.find((r) => r.machine.id === mId)!;
    expect(m.states.reachable.map((st) => st.name)).toEqual(['m1', 'm2', 'm3']);
    const names = (ids: readonly ElementId[]): (string | undefined)[] => ids.map((id) => model.get(id)?.declaredName);
    expect(names(runStateMachine(model, mId, ['go', 'go2']).visited)).toEqual(['m1', 'm2', 'm3']);
    // Named, the definition is a carrier whose property is not checked.
    const rows = behaviourReport(model, { machineId: modesId }).properties;
    expect(rows.map((r) => r.claim)).toEqual(['inconclusive']);
    expect(rows[0].detail).toContain('`T::Modes` is a `state def` that owns no transition and is written inside no machine');
    // A state written in it names it, as for any lone definition.
    const inModes = behaviourMachineFor(model, idOf(model, 'T::Modes::x'));
    expect(!inModes.ok && inModes.holder).toBe(modesId);
  }, 60_000);

  /*
   * THE STACK, NOT ONLY THE LEAF (behaviour-small S2). The interpreter records
   * the active stack each fire leaves (`StateFire.stack`, hierarchical path) and
   * the replay compares it with the witness's own: a witness that stands in the
   * same leaf under other states than the run does is not that run. The leaf
   * test alone passes such a forgery.
   */
  it('compares the stack in the witness replay, not only the leaf', async () => {
    const model = await modelOf(`package K {
      state def M {
        state a;
        state c { state x; state y; transition xy first x accept next then y; }
        transition ac first a accept go then c;
      }
    }`);
    const mId = idOf(model, 'K::M');
    const found = behaviourReport(model, { machineId: mId, pattern: 'pattern=cover, scope=globally, p=state y' });
    const witness = found.properties[0].witness;
    expect(found.properties[0].claim).toBe('covered');
    expect(witness.at(-1)?.leaf?.name).toBe('y');
    expect(witness.at(-1)?.stack.length).toBeGreaterThan(1);
    expect(replayWitness(model, mId, witness, MAX_COMPLETION).replays).toBe(true);
    // The run's own stack on the last fire is the witness's.
    const run = runStateMachine(model, mId, witness.slice(1).map((st) => st.event));
    expect(run.fired.at(-1)?.stack).toEqual(witness.at(-1)?.stack.map((st) => st.id));
    // The same leaf, one state fewer under it: the leaf test passes, the stack test does not.
    const last = witness.length - 1;
    const forged = witness.map((st, i) => (i === last ? { ...st, stack: st.stack.slice(1) } : st));
    expect(forged[last].leaf).toEqual(witness[last].leaf);
    const parted = replayWitness(model, mId, forged, MAX_COMPLETION);
    expect(parted.replays).toBe(false);
    expect(parted.step).toBe(witness[last].index);
    expect(parted.reason).toMatch(/^at step \d+ the witness stands in `K::M::c::y` and the interpreter in `K::M::c` > `K::M::c::y`$/);
    // A flat machine keeps no stack in the interpreter: nothing to compare, and it still replays.
    const flat = await modelOf(`package F { state def M { state a; state b; transition t first a accept go then b; } }`);
    const flatId = idOf(flat, 'F::M');
    const flatWitness = behaviourReport(flat, { machineId: flatId, pattern: 'pattern=cover, scope=globally, p=state b' }).properties[0].witness;
    expect(replayWitness(flat, flatId, flatWitness, MAX_COMPLETION).replays).toBe(true);
  }, 60_000);

  /*
   * THE NEGATIVE CONTROL. A nested definition no transition crosses is not
   * refused: the outer machine opens at its own `a` although `Inner` is written
   * first, each machine decides its own states, and the outer witness replays
   * through the interpreter from that same start.
   */
  it('walks nest3-first whole, from the outer machine’s own start, and its witness replays', async () => {
    const model = await modelOf(NEST3_FIRST);
    const r = reachReport(model);
    expect(r.machines.map((m) => [m.machine.qualifiedName, m.unsupported.length, m.exhaustive])).toEqual([
      ['Nest3::Outer', 0, true],
      ['Nest3::Outer::Inner', 0, true],
    ]);
    const outer = r.machines[0];
    expect(outer.states.reachable.map((s) => s.name)).toEqual(['a', 'b']);
    expect(outer.deadlocks.map((d) => [d.leaf.name, d.steps])).toEqual([['b', 1]]);
    const outerId = idOf(model, 'Nest3::Outer');
    const b = behaviourReport(model, { machineId: outerId, pattern: 'pattern=cover, scope=globally, p=state b' });
    expect(b.properties[0].claim).toBe('covered');
    expect(b.properties[0].witness.map((s) => s.leaf?.name)).toEqual(['a', 'b']);
    expect(replayWitness(model, outerId, b.properties[0].witness, MAX_COMPLETION).replays).toBe(true);
    expect(runStateMachine(model, outerId, ['e']).visited.map((id) => model.get(id)?.declaredName)).toEqual(['a', 'b']);
    // A state of the nested definition belongs to IT: naming one is refused
    // with that definition as the machine to pick, not the outer one.
    const x = behaviourMachineFor(model, idOf(model, 'Nest3::Outer::Inner::x'));
    expect(x.ok).toBe(false);
    if (!x.ok) {
      expect(x.holder).toBe(idOf(model, 'Nest3::Outer::Inner'));
      expect(x.message).toBe(
        '`Nest3::Outer::Inner::x` holds no state machine — it is inside `Nest3::Outer::Inner`, which is one',
      );
    }
  });

  /*
   * THE MACHINE NO REFERENCE COULD NAME (C3). `Inner` is a second machine under
   * `Outer`, so `--element Nest6::Outer` was refused as holding two, every way
   * of naming `Outer` was refused the same way, and the app's pick row for it
   * named it again.
   */
  it('checks nest6-prop’s outer machine when it is named, and still refuses the package that holds both', async () => {
    const model = await modelOf(NEST6_PROP);
    const outer = behaviourMachineFor(model, idOf(model, 'Nest6::Outer'));
    expect(outer.ok && model.qualifiedName(outer.machine.id)).toBe('Nest6::Outer');
    const pkg = behaviourMachineFor(model, idOf(model, 'Nest6'));
    expect(pkg.ok).toBe(false);
    if (!pkg.ok) expect(pkg.candidates).toEqual([idOf(model, 'Nest6::Outer'), idOf(model, 'Nest6::Outer::Inner')]);

    const file = fileOf('nest6-prop.sysml', NEST6_PROP);
    const named = await reachCli(['check-behaviour', file, '--no-library', '--element', 'Nest6::Outer']);
    expect(named.stderr).not.toContain('holds 2 state machines');
    expect(named.code).toBe(1);
    expect(named.stdout).toContain('Nest6::Outer — 1 property: 0 pass, 1 fail');
    expect(named.stdout).toContain('FAIL         `state b` never holds, over the whole run');
    const both = await reachCli(['check-behaviour', file, '--no-library', '--element', 'Nest6']);
    expect(both.code).toBe(2);
    expect(both.stderr).toContain('`Nest6` holds 2 state machines:');
  }, 60_000);
});

describe('the semantic profile is data, and its provenance is real', () => {
  it('every field names a symbol that exists in the file it cites', () => {
    for (const field of SEMANTIC_PROFILE) {
      expect(field.reading.length, `${field.field} has no reading`).toBeGreaterThan(20);
      for (const cite of field.provenance.split(';')) {
        const [path, symbols] = cite.split('—').map((s) => s.trim());
        expect(path, `${field.field} cites no file`).toMatch(/^src\/.*\.ts$/);
        const src = read(path);
        for (const symbol of symbols.split(',').map((s) => s.trim())) {
          const bare = symbol.replace(/^[A-Za-z]+\./, '');
          expect(
            src.includes(bare),
            `${field.field} cites \`${symbol}\`, which ${path} no longer declares`,
          ).toBe(true);
        }
      }
    }
  });

  it('names the ten codes this engine can raise', () => {
    // Eight since the trap row: `verification/unrecoverable-mode` is a set of
    // configurations nothing leaves, and it is the one code of them that is
    // gated on the exactness gate rather than on the decreasing conjunction.
    // Nine since U1 (plan O1 S4): `verification/completion-livelock`, a cycle
    // the interpreter's chase goes round, gated on neither. Ten since
    // `reporting-residuals` S3: `verification/completion-livelock-withheld`,
    // the same cycle where a clause withholds it, filed by `check-behaviour`.
    expect([...BEHAVIOUR_CODES].sort()).toEqual([
      'verification/behaviour-unsupported-construct',
      'verification/bound-exhausted',
      'verification/completion-livelock',
      'verification/completion-livelock-withheld',
      'verification/dead-transition',
      'verification/deadlock',
      'verification/guard-undetermined',
      'verification/nondeterministic-choice',
      'verification/unreachable-state',
      'verification/unrecoverable-mode',
    ]);
  });
});

/* ────────────── a guard nothing decided is not a guard that is false ─────── */

/**
 * The defect this gate closes, and the two controls that stop it over-firing.
 *
 * `GuardProbe::Ctrl` gives `mode` no value at all, so `if mode == 3` evaluates
 * to NOTHING. The step relation reads that as "does not fire" because it has to
 * pick something — and before the gate, the report read the same silence as
 * "the transition is never enabled" and published three absence findings under
 * the word `exhaustive`, on a ten-line model with no diagnostics of its own.
 *
 * The two controls are the same machine with a value. `= 4` makes the guard
 * genuinely FALSE: the absence findings are correct there and must still be
 * printed, or the fix has traded a false claim for a missing one. `= 3` makes it
 * hold, and nothing about that machine may change at all.
 */
describe('a guard the walk could not evaluate is not a guard that is false', () => {
  const PROBE = 'test/fixtures/verification/models/guard-undetermined.sysml';
  let report: ReturnType<typeof reachReport>;
  beforeAll(async () => {
    const loaded = await loadModelText(read(PROBE), { fileName: PROBE });
    report = reachReport(loaded.model!);
  }, 90_000);

  const machine = (owner: string) =>
    report.machines.find((m) => m.machine.qualifiedName === `GuardProbe::${owner}::Modes`)!;

  it('carries the guard, and the name nothing gave a value to, to the surface', () => {
    const ctrl = machine('Ctrl');
    expect(ctrl, `${PROBE} no longer declares GuardProbe::Ctrl::Modes`).toBeDefined();
    expect(ctrl.undeterminedGuards).toHaveLength(1);
    const row = ctrl.undeterminedGuards[0];
    expect(row.guard).toBe('mode == 3');
    expect(row.unresolved).toEqual(['mode']);
    expect(row.transition.from!.name).toBe('idle');
    expect(row.transition.to!.name).toBe('hazard');
  });

  it('withholds all three absence lists and never says `exhaustive`', () => {
    const ctrl = machine('Ctrl');
    // The walk FINISHED — no bound was hit — which is exactly why the four
    // older conditions all held and the report published anyway.
    expect(ctrl.boundHit).toBe('none');
    expect(ctrl.exhaustive).toBe(false);
    expect(ctrl.suppressed).toBe(true);
    expect(ctrl.states.unreachable).toEqual([]);
    expect(ctrl.transitions.dead).toEqual([]);
    // The deadlock row is an absence claim too — "this configuration has no way
    // out" — over the very edge the walk could not decide.
    expect(ctrl.deadlocks).toEqual([]);
    expect(ctrl.qualification).toContain('undetermined under');
    expect(ctrl.qualification).toContain('WITHHELD');
    expect(ctrl.qualification, 'the report called an undecided walk exhaustive').not.toContain(
      'exhaustive',
    );
  });

  it('warns, and the warning is the reason the lists are short', () => {
    const forCtrl = report.diagnostics.filter((d) =>
      d.elementName?.startsWith('GuardProbe::Ctrl::'),
    );
    const warned = forCtrl.filter((d) => d.code === GUARD_UNDETERMINED_CODE);
    expect(warned).toHaveLength(1);
    expect(warned[0].severity).toBe('warning');
    expect(warned[0].message).toContain('mode == 3');
    expect(warned[0].message).toContain('could not be evaluated');
    expect(warned[0].message).toContain('withheld');
    // Never the two sentences that would say the tool decided it.
    expect(warned[0].message).not.toContain('never enabled');
    expect(warned[0].hint).toContain('attribute mode : Integer = 3;');
    // And NOTHING else is filed about that machine: the three findings the
    // defect published are gone, and the reason is in their place.
    expect(forCtrl.map((d) => d.code)).toEqual([GUARD_UNDETERMINED_CODE]);
  });

  it('a guard that is genuinely false keeps every finding it had', () => {
    // The over-firing control. `mode = 4` makes `mode == 3` FALSE, decided, and
    // a fix that withheld here would have replaced a wrong claim with silence.
    const decided = machine('Decided');
    expect(decided.undeterminedGuards).toEqual([]);
    expect(decided.exhaustive).toBe(true);
    expect(decided.suppressed).toBe(false);
    expect(decided.qualification).toContain('exhaustive under');
    expect(decided.states.unreachable.map((s) => s.name)).toEqual(['hazard']);
    expect(decided.transitions.dead).toHaveLength(1);
    expect(decided.deadlocks.map((d) => d.leaf.name)).toEqual(['idle']);
    const codes = report.diagnostics
      .filter((d) => d.elementName?.startsWith('GuardProbe::Decided::'))
      .map((d) => d.code)
      .sort();
    expect(codes).toEqual([
      DEAD_TRANSITION_CODE,
      DEADLOCK_CODE,
      UNREACHABLE_STATE_CODE,
    ].sort());
  });

  it('a guard that holds fires, and is untouched', () => {
    const fires = machine('Fires');
    expect(fires.undeterminedGuards).toEqual([]);
    expect(fires.exhaustive).toBe(true);
    expect(fires.states.reachable.map((s) => s.name).sort()).toEqual(['hazard', 'idle']);
    expect(fires.states.unreachable).toEqual([]);
    expect(fires.transitions).toMatchObject({ total: 1, fired: 1 });
    expect(fires.transitions.dead).toEqual([]);
    expect(
      report.diagnostics.some(
        (d) => d.elementName?.startsWith('GuardProbe::Fires::') && d.code === GUARD_UNDETERMINED_CODE,
      ),
    ).toBe(false);
  });

  it('counts the undecided machine out of the exhaustive total', () => {
    expect(report.totals.machines).toBe(3);
    expect(report.totals.exhaustive).toBe(2);
  });

  it('a hidden choice survives an undetermined guard beside it', () => {
    // The asymmetry, stated as a test. `a -> b` and `a -> c` are enabled at once
    // on `go`; `a -> d` carries a guard nothing decides. The absence lists go,
    // because a withheld edge could have been enabled — but the CHOICE is an
    // existential claim about a configuration the walk reached, and withholding
    // an edge can only ever remove a candidate from it, never invent one.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Both');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const c = f.state('c', sm.id);
    const d = f.state('d', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, d.id, { ownerId: sm.id, trigger: 'go', guard: 'armed' });

    const only = reachReport(m).machines[0];
    expect(only.undeterminedGuards.map((g) => g.guard)).toEqual(['armed']);
    expect(only.undeterminedGuards[0].unresolved).toEqual(['armed']);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
    expect(only.nondeterminism, 'a hidden choice was withheld by an unrelated guard').toHaveLength(
      1,
    );
    expect(only.nondeterminism[0].state.name).toBe('a');
    expect(only.nondeterminism[0].taken.to!.name).toBe('b');
  });

  it('reports one row per transition, not one per configuration it was consulted at', () => {
    // `s0 -> s1` on `go`, and a guarded self-loop the walk offers at both
    // configurations. One transition, one row, whatever the store did in
    // between.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Twice');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(s1.id, s0.id, { ownerId: sm.id, trigger: 'back', guard: 'armed' });
    const only = reachReport(m).machines[0];
    expect(only.configs).toBeGreaterThan(1);
    expect(only.undeterminedGuards).toHaveLength(1);
    expect(reachReport(m).diagnostics.filter((d) => d.code === GUARD_UNDETERMINED_CODE)).toHaveLength(
      1,
    );
  });

  it('withholds a hidden choice a WITHHELD INNER EDGE would have manufactured', () => {
    // The other half of the asymmetry, and the half that was stated wrongly
    // first. `innermost` is read off the ENABLED list, so an undetermined guard
    // strictly inside it lowers the level the choice is read at and lets outer
    // transitions the priority rule would have beaten into the row. Measured on
    // this machine: with `armed` unvalued the report carried
    // `Outer: takes O1, never O2`; with `armed = 1` — the same guard, DECIDED,
    // and true — it carries no such row at all. A row that appears only because
    // an edge was withheld is one the withholding invented.
    const build = (armed?: number) => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('Hier');
      if (armed !== undefined) f.attribute('armed', sm.id, { type: 'Integer', value: armed });
      const outer = f.state('Outer', sm.id);
      const inner = f.state('inner', outer.id);
      const o1 = f.state('O1', sm.id);
      const o2 = f.state('O2', sm.id);
      f.transition(inner.id, inner.id, { ownerId: outer.id, trigger: 'go', guard: 'armed == 1' });
      f.transition(outer.id, o1.id, { ownerId: sm.id, trigger: 'go' });
      f.transition(outer.id, o2.id, { ownerId: sm.id, trigger: 'go' });
      return reachReport(m).machines[0];
    };
    const undecided = build();
    expect(undecided.undeterminedGuards.map((g) => g.guard)).toEqual(['armed == 1']);
    expect(
      undecided.nondeterminism,
      'a choice was reported at a level a withheld edge sits strictly inside',
    ).toEqual([]);
    // Decided TRUE: the inner self-loop wins the priority rule at every
    // configuration, so `Outer`'s two transitions are never the innermost
    // level and there is no choice. This is the reading the row above claimed.
    expect(build(1).nondeterminism).toEqual([]);
    // Decided FALSE: the inner edge really is not enabled, `Outer` really is
    // innermost, and the choice really is there. Still reported — the gate
    // reads "could not decide", never "did not fire".
    expect(build(2).nondeterminism.map((n) => n.state.name)).toEqual(['Outer']);
  });

  it('keeps a choice a withheld OUTER edge sits above', () => {
    // The other side of the level test, and the one that decides `>` rather
    // than `!==`. The choice is between `inner -> A` and `inner -> B`, at the
    // innermost level; the undetermined guard is on `Outer -> X`, OUTSIDE it. A
    // transition an inner state's priority beats fires in no run while the
    // inner one is enabled, so whether it would have been enabled changes
    // nothing about the two that were — the choice stands, and withholding it
    // would withdraw a finding the walk really made. (The same-level case is
    // the `a hidden choice survives an undetermined guard beside it` control
    // above.)
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Above');
    const outer = f.state('Outer', sm.id);
    const inner = f.state('inner', outer.id);
    const a = f.state('A', sm.id);
    const b = f.state('B', sm.id);
    const x = f.state('X', sm.id);
    f.transition(inner.id, a.id, { ownerId: outer.id, trigger: 'go' });
    f.transition(inner.id, b.id, { ownerId: outer.id, trigger: 'go' });
    f.transition(outer.id, x.id, { ownerId: sm.id, trigger: 'go', guard: 'armed' });
    const only = reachReport(m).machines[0];
    expect(only.undeterminedGuards.map((g) => g.guard)).toEqual(['armed']);
    expect(
      only.nondeterminism,
      'a choice at the innermost level was withheld by a guard OUTSIDE it',
    ).toHaveLength(1);
    expect(only.nondeterminism[0].state.name).toBe('inner');
  });

  it('a deadlock survives a BOUND and never an undetermined guard', () => {
    // The asymmetry the `deadlocks` gate is written on, and it is NOT the
    // `publishable` flag. A bound stops the walk ENQUEUEING successors; every
    // configuration it dequeues is still offered every input a run could take
    // there, so a configuration it found nothing enabled at is one it really
    // found nothing enabled at. An undetermined guard is different in kind: it is an edge out
    // that may have been enabled and nothing here decided whether it was.
    // Gating the row on `publishable` instead would withdraw a sound finding on
    // every partial walk, and nothing else in this file would notice.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Bnd');
    const s0 = f.state('s0', sm.id);
    const deadEnd = f.state('deadEnd', sm.id);
    f.transition(s0.id, deadEnd.id, { ownerId: sm.id, trigger: 'go' });
    let prev = s0;
    for (let i = 1; i <= 6; i++) {
      const s = f.state(`c${i}`, sm.id);
      f.transition(prev.id, s.id, { ownerId: sm.id, trigger: 'n' });
      prev = s;
    }
    const bounded = reachReport(m, { maxConfigs: 2 }).machines[0];
    expect(bounded.boundHit).toBe('configs');
    expect(bounded.suppressed).toBe(true);
    expect(bounded.states.unreachable).toEqual([]);
    expect(bounded.transitions.dead).toEqual([]);
    expect(
      bounded.deadlocks.map((d) => d.leaf.name),
      'a bound withdrew a deadlock it could not have made wrong',
    ).toContain('deadEnd');

    // And the same machine with one undetermined guard on the way out of the
    // dead end publishes none.
    const m2 = new Model();
    const f2 = new ModelFactory(m2);
    const sm2 = f2.stateDef('Undec');
    const a = f2.state('a', sm2.id);
    const stuck = f2.state('stuck', sm2.id);
    f2.transition(a.id, stuck.id, { ownerId: sm2.id, trigger: 'go' });
    f2.transition(stuck.id, a.id, { ownerId: sm2.id, trigger: 'back', guard: 'armed' });
    const undecided = reachReport(m2).machines[0];
    expect(undecided.boundHit).toBe('none');
    expect(undecided.undeterminedGuards).toHaveLength(1);
    expect(undecided.deadlocks).toEqual([]);
  });

  it('names BOTH causes when a bound stopped the walk as well', () => {
    // Two different repairs — value the feature, raise `--max-configs` — and a
    // reader shown only the first raises nothing and wonders why the lists are
    // still short.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('BothCauses');
    const s0 = f.state('s0', sm.id);
    // Consulted at the OPENING configuration, so the bound cannot stop the walk
    // reaching it, and a chain long enough that `--max-configs 3` does stop the
    // walk somewhere else.
    f.transition(s0.id, s0.id, { ownerId: sm.id, trigger: 'probe', guard: 'armed' });
    let prev = s0;
    for (let i = 1; i <= 6; i++) {
      const s = f.state(`s${i}`, sm.id);
      f.transition(prev.id, s.id, { ownerId: sm.id, trigger: 'n' });
      prev = s;
    }
    const r = reachReport(m, { maxConfigs: 3 }).machines[0];
    expect(r.boundHit).not.toBe('none');
    expect(r.undeterminedGuards.length).toBeGreaterThan(0);
    expect(r.qualification).toContain('undetermined under');
    expect(r.qualification, 'the bound the walk also hit went unnamed').toContain('bound');
  });

  it('names no missing feature when every name in the guard resolves', () => {
    // The boundary is `evalStr` answering nothing, and that is WIDER than an
    // unresolved name: `evaluate` yields no value for a non-boolean operand
    // under `not`, for a mixed-type comparison, and for non-finite arithmetic.
    // `mode` HAS a value in all four rows below. The direction is the
    // conservative one and stays — a guard the walk could not read is not a
    // guard that is false, whichever way it failed to read — but the hint must
    // not tell an author to give a value to a feature that already has one.
    const check = (guard: string) => {
      const m = new Model();
      const f = new ModelFactory(m);
      const sm = f.stateDef('TypeErr');
      f.attribute('mode', sm.id, { type: 'Integer', value: 3 });
      const s0 = f.state('s0', sm.id);
      const s1 = f.state('s1', sm.id);
      f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go', guard });
      const r = reachReport(m);
      return { machine: r.machines[0], diags: r.diagnostics };
    };
    for (const guard of ['not mode', 'mode and true', 'mode > "x"', 'mode / 0 == 1']) {
      const { machine, diags } = check(guard);
      expect(machine.undeterminedGuards, `\`${guard}\` was decided`).toHaveLength(1);
      expect(machine.undeterminedGuards[0].unresolved).toEqual([]);
      const row = diags.find((d) => d.code === GUARD_UNDETERMINED_CODE)!;
      expect(row.message).toContain('could not read it as a value at all');
      expect(row.hint, `\`${guard}\` was blamed on a value \`mode\` already has`).not.toContain(
        'attribute mode : Integer = 3;',
      );
      expect(row.hint).toContain('not a predicate');
    }
  });

  it('`resolveNames` is a cost switch, not a second reading of the step relation', () => {
    // The interpreter's and the property search's hot path calls
    // `enabledTransitions`, which throws the undetermined rows away — so it must
    // not pay to parse each undetermined guard and walk its AST at every
    // configuration and every input. What it must NOT change is WHICH
    // transitions are undetermined: that is the step relation, and this module
    // exists because a second reading of it drifts from the first.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Cost');
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go', guard: 'armed' });
    const cfg = initialConfig(m, sm.id).config;
    const input = { kind: 'trigger', trigger: 'go' } as const;
    const cheap = stepCandidates(m, cfg, input);
    const full = stepCandidates(m, cfg, input, true);
    expect(cheap.enabled).toEqual(full.enabled);
    expect(cheap.undetermined.map((u) => [u.transition.id, u.guard, u.level])).toEqual(
      full.undetermined.map((u) => [u.transition.id, u.guard, u.level]),
    );
    // Only the names differ, and only the caller that keeps them pays for them.
    expect(cheap.undetermined[0].unresolved).toEqual([]);
    expect(full.undetermined[0].unresolved).toEqual(['armed']);
    // And the walk is the caller that keeps them, so the report is unaffected.
    expect(reachReport(m).machines[0].undeterminedGuards[0].unresolved).toEqual(['armed']);
  });

  it('names every name that was ever missing, not only the first configuration’s', () => {
    // The union branch, and it needs TWO ROUTES to one state rather than a
    // prefix: a store only ever gains values along a run, so a guard consulted
    // at the opening configuration is already missing every name it will ever
    // miss and nothing later adds to it. Here `T` is reached two ways — one
    // assigns `a`, the other assigns `b` — so the SAME self-loop is
    // undetermined over `b` at one configuration and over `a` at the other, and
    // one row has to carry both. Dropping the later names would send an author
    // to fix half the guard.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Union');
    const s0 = f.state('s0', sm.id);
    const t = f.state('T', sm.id);
    f.transition(s0.id, t.id, { ownerId: sm.id, trigger: 'pa', effect: 'a = true' });
    f.transition(s0.id, t.id, { ownerId: sm.id, trigger: 'pb', effect: 'b = true' });
    const loop = f.transition(t.id, t.id, { ownerId: sm.id, trigger: 'probe', guard: 'a and b' });
    const only = reachReport(m).machines[0];
    const rows = only.undeterminedGuards.filter((g) => g.transition.id === loop.id);
    // ONE row for the transition, whatever the store did on the way in.
    expect(rows).toHaveLength(1);
    expect([...rows[0].unresolved].sort(), 'the row named only one route’s missing name').toEqual([
      'a',
      'b',
    ]);
  });

  it('a guard that yields a value which is not a boolean is UNDETERMINED (a malformed guard, not a false one)', () => {
    // Superseded reading (wave 31): `mode` has the value 3, which is not a
    // Boolean; the guard of a transition is a Boolean expression (SysML v2
    // Part 1 §7.18.2), so no absence claim may rest on it.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('NotAPredicate');
    f.attribute('mode', sm.id, { type: 'Integer', value: 3 });
    const s0 = f.state('s0', sm.id);
    const s1 = f.state('s1', sm.id);
    f.transition(s0.id, s1.id, { ownerId: sm.id, trigger: 'go', guard: 'mode' });
    const only = reachReport(m).machines[0];
    expect(only.undeterminedGuards.map((g) => g.guard)).toEqual(['mode']);
    expect(only.exhaustive).toBe(false);
    expect(only.states.unreachable).toEqual([]);
  });
});

describe('the shipped examples carry no undetermined guard, so this fix moves nothing', () => {
  // MEASURED before the gate landed: no `.sysml` in this repository carries a
  // single transition guard, so every figure `reach` prints over the corpus has
  // to be identical afterwards. If one of these moves, the gate is over-firing
  // and the fix is wrong.
  for (const path of ['examples/uav-isr.sysml', 'examples/vehicle.sysml', 'examples/views-tour.sysml']) {
    it(`${path} — every machine still walks to exhaustion`, async () => {
      const loaded = await loadModelText(read(path), { fileName: path });
      const r = reachReport(loaded.model!);
      expect(r.machines.length).toBeGreaterThan(0);
      for (const m of r.machines) {
        expect(m.undeterminedGuards, `${m.machine.qualifiedName} gained an undetermined guard`).toEqual(
          [],
        );
        expect(m.exhaustive).toBe(true);
        expect(m.suppressed).toBe(false);
        expect(m.qualification).toContain('exhaustive under');
      }
      expect(r.diagnostics.filter((d) => d.code === GUARD_UNDETERMINED_CODE)).toEqual([]);
    }, 90_000);
  }
});

/* ─────────────────── what the walk must not invent ──────────────────────── */

/**
 * `Outer` contains `inner`, whose self-loop on `go` always wins the priority
 * rule, so `Outer -> Sink` is enabled at every configuration and fires in no
 * run. Everything past `Sink` is therefore unreachable in this semantics.
 */
function buildBeatenByPriority(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('M');
  const outer = f.state('Outer', sm.id);
  const inner = f.state('inner', outer.id);
  const sink = f.state('Sink', sm.id);
  const p = f.state('P', sm.id);
  const q = f.state('Q', sm.id);
  f.transition(inner.id, inner.id, { ownerId: outer.id, trigger: 'go' });
  f.transition(outer.id, sink.id, { ownerId: sm.id, trigger: 'go' });
  f.transition(sink.id, p.id, { ownerId: sm.id });
  f.transition(sink.id, q.id, { ownerId: sm.id });
  return { model: m, machineId: sm.id };
}

/** One trigger offered at two levels of the stack: the profile's priority rule. */
function buildTwoLevelTrigger(): { model: Model; machineId: ElementId } {
  const m = new Model();
  const f = new ModelFactory(m);
  const sm = f.stateDef('Priority');
  const outer = f.state('Outer', sm.id);
  const inner = f.state('inner', outer.id);
  f.state('innerTarget', outer.id);
  f.state('OuterTarget', sm.id);
  const it = m.all().find((e) => e.declaredName === 'innerTarget')!;
  const ot = m.all().find((e) => e.declaredName === 'OuterTarget')!;
  f.transition(inner.id, it.id, { ownerId: outer.id, trigger: 'go' });
  f.transition(outer.id, ot.id, { ownerId: sm.id, trigger: 'go' });
  return { model: m, machineId: sm.id };
}

describe('the walk branches on the tie-break, and on nothing else', () => {
  it('never enters a configuration the priority rule forbids, and invents no finding there', () => {
    const { model, machineId } = buildBeatenByPriority();

    // GROUND TRUTH from the interpreter itself: drive every `go` sequence up to
    // length 8 and collect what it visits. Nothing but `Outer` and `inner`.
    const simulated = new Set<string>();
    for (let n = 0; n <= 8; n++) {
      const run = runStateMachine(model, machineId, Array.from({ length: n }, () => 'go'));
      for (const v of run.visited) simulated.add(model.get(v)?.declaredName ?? v);
    }
    expect([...simulated].sort()).toEqual(['Outer', 'inner']);

    const r = reachReport(model);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.reachable.map((st) => st.name).sort()).toEqual(['Outer', 'inner']);
    // The three states behind the beaten transition, reported as what they are.
    expect(only.states.unreachable.map((st) => st.name).sort()).toEqual(['P', 'Q', 'Sink']);
    // And NOT reported: a state nothing leaves, or a choice the simulator hides,
    // in a configuration no run of this semantics ever enters. An
    // over-approximation may only shrink an absence claim; these two are claims
    // that a configuration WAS reached, so exploring extra ones invents them.
    expect(only.deadlocks).toEqual([]);
    expect(only.nondeterminism).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === DEADLOCK_CODE)).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === NONDETERMINISTIC_CHOICE_CODE)).toEqual([]);
  });

  it('counts a transition the priority rule always beats as enabled, not dead', () => {
    const { model, machineId } = buildBeatenByPriority();
    const only = reachReport(model).machines[0];
    // `Outer -> Sink` is ENABLED at every configuration and fires in none: the
    // hint on `verification/dead-transition` says dead means never enabled
    // anywhere reachable, and this is the case that distinguishes the two
    // readings. Only the two transitions out of the unreachable `Sink` are dead.
    expect(only.transitions.dead.map((t) => t.from?.name).sort()).toEqual(['Sink', 'Sink']);
    expect(only.transitions.total).toBe(walkableTransitions(model, machineId).length);
  });

  it('does not report the priority rule itself as a hidden choice', () => {
    // One trigger, two transitions, two levels. The profile STATES that the
    // innermost wins, so this is not an ambiguity — and a report that filed it
    // as one would bury the real finding (two transitions leaving ONE state)
    // under a row for every nested machine in the corpus.
    const { model } = buildTwoLevelTrigger();
    const r = reachReport(model);
    expect(r.machines[0].nondeterminism).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === NONDETERMINISTIC_CHOICE_CODE)).toEqual([]);

    // The positive control, same shape but ONE state: that IS a hidden choice.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Ambiguous');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const c = f.state('c', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'go' });
    const only = reachReport(m).machines[0];
    expect(only.nondeterminism).toHaveLength(1);
    expect(only.nondeterminism[0].state.name).toBe('a');
    expect(only.nondeterminism[0].event).toBe('go');
    expect(only.nondeterminism[0].taken.to!.name).toBe('b');
  });

  it('does not report a choice in a state the priority rule never lets decide', () => {
    // TWO transitions leaving `Outer` on `go` — a choice by declaration order,
    // in the abstract. But `inner`'s self-loop is enabled on `go` at every
    // configuration `Outer` is active in, so the inner level always wins and
    // neither of the two ever decides anything. Grouping by state alone would
    // still file the row; the level the priority rule leaves standing is what
    // decides whether there is a choice to report.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('NeverDecides');
    const outer = f.state('Outer', sm.id);
    const inner = f.state('inner', outer.id);
    const one = f.state('One', sm.id);
    const two = f.state('Two', sm.id);
    f.transition(inner.id, inner.id, { ownerId: outer.id, trigger: 'go' });
    f.transition(outer.id, one.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(outer.id, two.id, { ownerId: sm.id, trigger: 'go' });

    const r = reachReport(m);
    expect(r.machines[0].nondeterminism).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === NONDETERMINISTIC_CHOICE_CODE)).toEqual([]);
    // And what IS reported about them: neither target is ever entered.
    expect(r.machines[0].states.unreachable.map((st) => st.name).sort()).toEqual(['One', 'Two']);
  });
});

describe('the census is what the walk could offer, not every edge in the file', () => {
  it('does not call the `initial` node’s edge dead — it is consumed, not fired', async () => {
    // Built from SOURCE TEXT, deliberately: `initial` is a keyword the mapper
    // turns into an `InitialNode`, and every machine the rest of this file
    // builds with `ModelFactory` has no control node at all, so nothing here
    // exercised the shape every hand-written machine actually has.
    const loaded = await loadModelText(
      'package P {\n' +
        '    state def Modes {\n' +
        '        initial start;\n' +
        '        state idle;\n' +
        '        state busy;\n' +
        '        transition start -> idle;\n' +
        '        transition idle -> busy accept go;\n' +
        '        transition busy -> idle accept stop;\n' +
        '    }\n' +
        '}\n',
      { fileName: 'initial.sysml' },
    );
    const model = loaded.model!;
    const r = reachReport(model);
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.reachable.map((s) => s.name).sort()).toEqual(['busy', 'idle']);
    expect(only.states.unreachable).toEqual([]);
    // `initialState` READS the `start -> idle` edge to decide where the machine
    // opens; no run fires it, and `enabledTransitions` can never offer it
    // because its source is not a state the stack can hold. Counting it would
    // put a dead row on every hand-written machine in the world.
    expect(only.transitions.total).toBe(2);
    expect(only.transitions.dead).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === DEAD_TRANSITION_CODE)).toEqual([]);
  }, 90_000);

  it('ends at a `done` node without calling it a deadlock', async () => {
    const loaded = await loadModelText(
      'package P {\n' +
        '    state def Job {\n' +
        '        state working;\n' +
        '        done finished;\n' +
        '        transition working -> finished accept complete;\n' +
        '    }\n' +
        '}\n',
      { fileName: 'done.sysml' },
    );
    const model = loaded.model!;
    const r = reachReport(model);
    expect(r.machines[0].deadlocks).toEqual([]);
    expect(r.diagnostics.filter((d) => d.code === DEADLOCK_CODE)).toEqual([]);

    // The control it is a control for: the same machine ending at an ordinary
    // state IS a deadlock, so the exemption is the `done` node and not a hole.
    const loose = await loadModelText(
      'package P {\n' +
        '    state def Job {\n' +
        '        state working;\n' +
        '        state finished;\n' +
        '        transition working -> finished accept complete;\n' +
        '    }\n' +
        '}\n',
      { fileName: 'loose.sysml' },
    );
    expect(reachReport(loose.model!).machines[0].deadlocks.map((d) => d.leaf.name)).toEqual([
      'finished',
    ]);
  }, 90_000);
});

describe('the configuration key is what the next step depends on', () => {
  it('separates two configurations that differ only in the store', () => {
    // A latch: `c` is reachable only after `arm`’s effect has written `ready`.
    // Drop the store from `hashConfig` and `a`-before-arm merges with
    // `a`-after-arm, `fire` is never explored, and the report invents an
    // unreachable state and a dead transition on an ordinary machine.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Latch');
    f.attribute('ready', sm.id, { type: 'Boolean', value: false });
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const c = f.state('c', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'arm', effect: 'ready = true' });
    f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'back' });
    f.transition(a.id, c.id, { ownerId: sm.id, trigger: 'fire', guard: 'ready' });

    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.reachable.map((s) => s.name).sort()).toEqual(['a', 'b', 'c']);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);

    // Stated directly as well, so the reason survives a refactor of the walk.
    const open = initialConfig(m, sm.id, { store: new Map([['ready', false]]) }).config;
    const armed = { ...open, store: new Map([['ready', true]]) };
    expect(hashConfig(open)).not.toBe(hashConfig(armed));
  });

  it('merges two configurations that differ only in when the run started', () => {
    // Dwell is what an `after(n)` transition reads; the absolute clock is
    // readable by nothing. Keeping it in the key would make the visited set
    // over-fine — and the walk non-terminating on a timed cycle — for the first
    // caller that advances it.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Timed');
    f.state('a', sm.id);
    const at0 = initialConfig(m, sm.id, { clock: 0 }).config;
    const at9 = initialConfig(m, sm.id, { clock: 9 }).config;
    expect(at0.clock).not.toBe(at9.clock);
    expect(hashConfig(at0)).toBe(hashConfig(at9));
  });

  it('leaves out where each composite was left, unless a composite in the machine resumes it', async () => {
    // Five composites of four substates, entered and left on events: the
    // shape of a flight controller's modes. With the history map in the key,
    // every composite a run had left split each configuration by its
    // last-active child, and the walk stopped at the 10,000-configuration
    // bound with nothing published. Nothing reads the map here, so the walk is
    // one configuration per state stack.
    const L = ['package Modes5 { state def Modes {', '  state Idle;'];
    for (let c = 0; c < 5; c++) {
      L.push(`  state C${c} { ${[0, 1, 2, 3].map((k) => `state C${c}_${k};`).join(' ')}`);
      for (let k = 0; k < 3; k++) L.push(`    transition c${c}_${k} first C${c}_${k} accept step${c}_${k} then C${c}_${k + 1};`);
      L.push('  }', `  transition in${c} first Idle accept enter${c} then C${c};`, `  transition out${c} first C${c} accept leave${c} then Idle;`);
    }
    L.push('} }');
    const five = (await loadModelText(L.join('\n'), { fileName: 'modes5.sysml' })).model!;
    const [machine] = stateMachinesIn(five);
    expect(resumesHistory(five, machine.id)).toBe(false);
    const m = reachReport(five).machines[0];
    expect(m).toMatchObject({ configs: 21, boundHit: 'none', exhaustive: true });
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);

    // The two keys, stated directly: one configuration remembering `C0_3`
    // and one remembering nothing are one where nothing resumes, two where
    // something does.
    const open = initialConfig(five, machine.id).config;
    const c0 = five.children(machine.id).find((e) => e.declaredName === 'C0')!;
    const left = { ...open, history: new Map([[c0.id, five.children(c0.id).find((e) => e.declaredName === 'C0_3')!.id]]) };
    expect(hashConfig(open, false)).toBe(hashConfig(left, false));
    expect(hashConfig(open)).not.toBe(hashConfig(left));

    // A composite that resumes is what puts the map back in the key — and is
    // refused by the walk (`history-state`), so no walk reads the merged key.
    const h = new Model();
    const f = new ModelFactory(h);
    const sm = f.stateDef('H');
    const active = h.create('StateUsage', { declaredName: 'Active', ownerId: sm.id, attrs: { history: true } });
    f.state('s1', active.id);
    expect(resumesHistory(h, sm.id)).toBe(true);
  });

  it('a cycle of substates is a cycle from the first entry: `{comp, i1, i2}` is entered in 1 step', async () => {
    // docs/06 §8.8: while the history map was in the key, the cycle closed
    // only once `comp` had recorded a last-active child, so the way in read
    // `{comp, i2, i1}` entered in 2 step(s) from `s0`.
    const loaded = await loadModelText(
      'package LL { state def M { state s0;\n' +
        '  state comp { state i1; state i2; transition i12 first i1 then i2; transition i21 first i2 then i1; }\n' +
        '  transition go first s0 accept go then comp; } }',
      { fileName: 'll.sysml' },
    );
    const [l] = reachReport(loaded.model!).machines[0].livelocks;
    expect(l.states.map((x) => x.name)).toEqual(['comp', 'i1', 'i2']);
    expect(l.entry.map((x) => x.name)).toEqual(['s0', 'i1']);
    expect(l.steps).toBe(1);
  });
});

describe('a step exits to the least common ancestor of its source and its target (docs/06 §8.10)', () => {
  /**
   * Five composites of four substates, entered from `Idle` and left on events —
   * the T80 shape above — with `exits` making every substate also leave for
   * `Idle`, and `extra` lines added to the machine's body.
   */
  function modes5(pkg: string, exits: boolean, extra: string[] = []): string {
    const L = [`package ${pkg} { state def Modes {`, '  state Idle;'];
    for (let c = 0; c < 5; c++) {
      L.push(`  state C${c} { ${[0, 1, 2, 3].map((k) => `state C${c}_${k};`).join(' ')}`);
      for (let k = 0; k < 3; k++) L.push(`    transition c${c}_${k} first C${c}_${k} accept step${c}_${k} then C${c}_${k + 1};`);
      if (exits) for (let k = 0; k < 4; k++) L.push(`    transition lv${c}_${k} first C${c}_${k} accept back${c}_${k} then Idle;`);
      L.push('  }', `  transition in${c} first Idle accept enter${c} then C${c};`, `  transition out${c} first C${c} accept leave${c} then Idle;`);
    }
    L.push(...extra, '} }');
    return L.join('\n');
  }

  it('one composite of two substates, left from a substate, walks to the end', async () => {
    // The step used to exit `b` alone and enter `Idle` under `C0`, so `go`
    // stacked `C0` again on every round trip: the walk reached the depth bound
    // (201 configurations) and withheld every list.
    const loaded = await loadModelText(
      'package Lca1 { state def M { state Idle;\n' +
        '  state C0 { state a; state b; transition ab first a accept x then b; transition bk first b accept back then Idle; }\n' +
        '  transition go first Idle accept go then C0; } }',
      { fileName: 'lca1.sysml' },
    );
    const m = reachReport(loaded.model!).machines[0];
    expect(m).toMatchObject({ configs: 3, boundHit: 'none', exhaustive: true });
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
    expect(m.deadlocks).toEqual([]);
  });

  it('five composites of four substates, every one of which also leaves for `Idle`, walk to the end', async () => {
    // At `aac38fd` these reached the 10,000-configuration bound: every `back`
    // left its composite on the stack under `Idle`.
    const five = (await loadModelText(modes5('Exits5', true), { fileName: 'exits5.sysml' })).model!;
    const m = reachReport(five).machines[0];
    expect(m).toMatchObject({ configs: 21, boundHit: 'none', exhaustive: true });
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
  });

  it('a state reached by leaving a composite from a substate is one nothing leaves when nothing leaves it', async () => {
    // `first C0_3 then Done` used to leave `[C0, Done]`, and `C0`'s own `leave0`
    // still left that: the walk printed no `no way out` row. Under the step that
    // exits `C0`, `Done` is a state nothing leaves (docs/06 §8.9).
    const done = (await loadModelText(modes5('Done5', false, ['  state Done;', '  transition dn first C0::C0_3 then Done;']), { fileName: 'done5.sysml' })).model!;
    const m = reachReport(done).machines[0];
    expect(m).toMatchObject({ configs: 22, boundHit: 'none', exhaustive: true });
    expect(m.deadlocks.map((d) => [d.stack.map((s) => s.name), d.steps])).toEqual([[['Done'], 5]]);
  });

  it('a machine with no composite whose step targets a node inside a state: the walk and the interpreter agree', async () => {
    // `then b::inner` into `state b { action inner; }` enters `b`, then `inner`.
    // The interpreter's flat path entered `inner` alone and never offered `b`'s
    // own `x`, while the walk stood at `[b, inner]` and took it: an exhaustive
    // walk called `c` reached in 2 steps, and no run of the interpreter got
    // there. Such a machine now runs on the path that drives the step relation.
    const nd1 = (await loadModelText(
      'package Nd1 { state def M { state a; state b { action inner; } state c;\n' +
        '  transition t1 first a accept go then b::inner; transition t3 first b accept x then c; } }',
      { fileName: 'nd1.sysml' },
    )).model!;
    const m = reachReport(nd1).machines[0];
    expect(m).toMatchObject({ configs: 3, boundHit: 'none', exhaustive: true });
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
    expect(m.deadlocks.map((d) => [d.stack.map((s) => s.name), d.steps])).toEqual([[['c'], 2]]);
    const run = runStateMachine(nd1, m.machine.id, ['go', 'x']);
    expect(run.fired.map((f) => nd1.get(f.to)?.declaredName)).toEqual(['inner', 'c']);
    // Timed or not, and beside an unrelated composite or not, the same run.
    expect(nd1.get(runStateMachine(nd1, m.machine.id, ['go', { advance: 0 }, 'x']).finalState!)?.declaredName).toBe('c');

    // With a trigger-less `first S then Idle`, the step into `S::work` settles
    // back at `Idle`: `Z` is unreachable and `ez` dead, and no run of the
    // interpreter enters `Z` (the flat path stayed at `work` and took `e`).
    const flat = (await loadModelText(
      'package FlatAct { state def M { state Idle; state S { action work; } state Z;\n' +
        '  transition go first Idle accept go then S::work; transition settle first S then Idle;\n' +
        '  transition ez first S::work accept e then Z; } }',
      { fileName: 'flat-act.sysml' },
    )).model!;
    const f = reachReport(flat).machines[0];
    expect(f).toMatchObject({ boundHit: 'none', exhaustive: true });
    expect(f.states.unreachable.map((s) => s.name)).toEqual(['Z']);
    expect(f.transitions.dead.map((t) => t.name)).toEqual(['ez']);
    for (const events of [['go', 'e'], ['e', 'go', 'e'], ['go', 'go', 'e']]) {
      expect(runStateMachine(flat, f.machine.id, events).visited.map((id) => flat.get(id)?.declaredName), events.join()).not.toContain('Z');
    }
  });

  it('refuses a step whose target sits in no chain of the machine’s states, by name', async () => {
    // A step into the machine's own root, and a step into a node under an
    // action: neither has a least common ancestor to exit to, so the step
    // relation reads them as every step was read before, and the walk refuses
    // the machine rather than publish a walk over that reading.
    const root = (await loadModelText(
      'package Root1 { state def M { state a; state b;\n' +
        '  transition t1 first a accept go then b; transition t2 first b accept back then M; } }',
      { fileName: 'root1.sysml' },
    )).model!;
    const act = (await loadModelText(
      'package Act1 { state def M { state a; state b; action act { action inner; }\n' +
        '  transition t1 first a accept go then act::inner; transition t2 first a accept x then b; } }',
      { fileName: 'act1.sysml' },
    )).model!;
    for (const [model, edge, where] of [
      [root, 'Root1::M::t2', 'into `Root1::M`, the machine itself'],
      [act, 'Act1::M::t1', 'to `Act1::M::act::inner`, which is written in `Act1::M::act` (`ActionUsage`), not in a state'],
    ] as const) {
      const r = reachReport(model);
      const m = r.machines[0];
      expect(m.exhaustive, edge).toBe(false);
      expect(m.unsupported.map((u) => [u.construct, model.qualifiedName(u.elementId!)])).toEqual([['step-outside-states', edge]]);
      expect(m.unsupported[0].detail).toContain(where);
      expect(m.unsupported[0].detail).toContain('least common ancestor');
      expect(m.deadlocks).toEqual([]);
      const census = edgeCensus(model, stateMachinesIn(model)[0].id);
      expect(census.unaccounted).toEqual([]);
      expect(census.rows.find((row) => row.qualifiedName === edge)).toMatchObject({ account: 'refused' });
      expect(r.diagnostics.filter((d) => d.code === BEHAVIOUR_UNSUPPORTED_CODE)).toHaveLength(1);
    }
  });

  it('the interpreter refuses the same step the walk refuses, and takes nothing after it (docs/06 §8.12)', async () => {
    // Each shape the walk refuses as `step-outside-states`, on the flat path
    // and the hierarchical one, on an event and as a completion. The run stops
    // where it stands, says which step it did not take, and takes no step
    // after it. It used to stand at the root or at the node under the action,
    // or restart at the initial state under the source's composite (`[C, M, a]`).
    const name = (model: Model, id: ElementId | null | undefined): string | undefined =>
      id == null ? undefined : model.get(id)?.declaredName;
    const cases: { text: string; events: string[]; stands: string; edge: string; trigger: string }[] = [
      {
        text: 'package Root1 { state def M { state a; state b;\n  transition t1 first a accept go then b; transition t2 first b accept back then M; } }',
        events: ['go', 'back', 'go'],
        stands: 'b',
        edge: 'Root1::M::t2',
        trigger: 'back',
      },
      {
        text:
          'package Root2 { state def M { state a; state C { state c1; state c2; transition c12 first c1 accept go then c2; }\n' +
          '  transition t0 first a accept enter then C; transition t2 first C::c2 accept back then M; } }',
        events: ['enter', 'go', 'back', 'enter'],
        stands: 'c2',
        edge: 'Root2::M::t2',
        trigger: 'back',
      },
      {
        text: 'package Root3 { state def M { state a; state b;\n  transition t1 first a accept go then b; transition t2 first b then M; } }',
        events: ['go', 'go'],
        stands: 'b',
        edge: 'Root3::M::t2',
        trigger: '',
      },
      {
        text:
          'package Act1 { state def M { state a; state b; action act { action inner; }\n' +
          '  transition t1 first a accept go then act::inner; transition t2 first a accept x then b; } }',
        events: ['go', 'x'],
        stands: 'a',
        edge: 'Act1::M::t1',
        trigger: 'go',
      },
    ];
    for (const c of cases) {
      const model = (await loadModelText(c.text, { fileName: 'outside.sysml' })).model!;
      const m = reachReport(model).machines[0];
      expect(m.unsupported.map((u) => [u.construct, model.qualifiedName(u.elementId!)]), c.edge).toEqual([['step-outside-states', c.edge]]);
      expect(m.unsupported[0].detail).toContain('The simulator does not take it either');
      for (const events of [c.events, [...c.events, { advance: 5 }]]) {
        const run = runStateMachine(model, m.machine.id, events);
        expect(run.refused && model.qualifiedName(run.refused.transitionId), c.edge).toBe(c.edge);
        expect(run.refused?.trigger).toBe(c.trigger);
        expect(run.fired.map((f) => f.transitionId)).not.toContain(run.refused!.transitionId);
        expect(name(model, run.finalState), c.edge).toBe(c.stands);
        expect(run.complete).toBe(false);
      }
    }
    // A step across a machine's boundary is refused by the same interpreter
    // (`stepAcrossBoundary`, docs/06 §8.14), on a different predicate: it stops
    // where it stands, as for the steps above, and does not enter `Inner::x`.
    const nest = (await loadModelText(
      'package Nest2 { state def Outer { state a; state b;\n' +
        '  state def Inner { state x; state y; transition xy first x accept go then y; }\n' +
        '  transition ax first a accept e then Inner::x; } }',
      { fileName: 'nest2.sysml' },
    )).model!;
    const outer = stateMachinesIn(nest).find((s) => s.declaredName === 'Outer')!;
    expect(reachReport(nest).machines.find((x) => x.machine.id === outer.id)!.unsupported.map((u) => u.construct)).toContain('machine-boundary');
    const crossed = runStateMachine(nest, outer.id, ['e']);
    expect(crossed.refused && nest.qualifiedName(crossed.refused.transitionId)).toBe('Nest2::Outer::ax');
    expect(name(nest, crossed.finalState)).toBe('a');
    expect(crossed.complete).toBe(false);
  });
});

describe('a completion CYCLE, and the budget the interpreter spends on it', () => {
  /** `a` ⇄ `b` on completion transitions, plus an island nothing reaches. */
  function cycleWithIsland(): { model: Model; machineId: ElementId } {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Cyc');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const island = f.state('island', sm.id);
    const beyond = f.state('beyond', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id });
    f.transition(b.id, a.id, { ownerId: sm.id });
    f.transition(island.id, beyond.id, { ownerId: sm.id, trigger: 'never' });
    return { model: m, machineId: sm.id };
  }

  it('offers the named trigger where the chase stops, so the island is decided unreachable', () => {
    // Every run is cut off mid-chase on `a ⇄ b` — the interpreter says so —
    // and then takes the next event where the chase stopped. The walk follows
    // it there: at the stop it offers `never`, which nothing at `a` or `b`
    // accepts. It used to offer nothing inside the cycle, withhold both lists
    // because `never` was never offered, and — on a cycle with an exit on an
    // event — publish that exit dead (`LiveTwo`, below).
    const { model, machineId } = cycleWithIsland();
    const run = runStateMachine(model, machineId, ['never']);
    expect(run.completionBudgetHit, 'the interpreter no longer says its chase was cut off').toBe(
      true,
    );
    expect(run.fired.every((f) => f.trigger === '')).toBe(true);

    const walk = exploreMachine(model, machineId);
    expect(walk.boundHit).toBe('none');
    expect(walk.exhaustive).toBe(true);
    expect(walk.offered.has('never')).toBe(true);
    const only = reachReport(model).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name)).toEqual(['island', 'beyond']);
    expect(only.transitions.dead.map((t) => t.label)).toEqual(['never']);
  });

  it('the boundary of the chase budget, on both sides and on both surfaces', () => {
    // The interpreter fires `maxCompletion` transitions and only THEN asks
    // whether anything is still enabled, so a chain of exactly 64 is one it
    // completes cleanly. The walk has to agree: no position is carried and
    // nothing stops.
    const at = completionChain(MAX_COMPLETION);
    expect(runStateMachine(at.model, at.machineId, []).completionBudgetHit).toBe(false);
    expect(exploreMachine(at.model, at.machineId).boundHit).toBe('none');
    expect(exploreMachine(at.model, at.machineId).exhaustive).toBe(true);
    expect(exploreMachine(at.model, at.machineId).chaseKeyed).toBe(false);
    expect(reachReport(at.model).machines[0].states.unreachable).toEqual([]);

    // One more, and the chase stops one short of the end — on both surfaces.
    const over = completionChain(MAX_COMPLETION + 1);
    expect(runStateMachine(over.model, over.machineId, []).completionBudgetHit).toBe(true);
    expect(exploreMachine(over.model, over.machineId).boundHit).toBe('none');
    expect(exploreMachine(over.model, over.machineId).exhaustive).toBe(true);
    expect(reachReport(over.model).machines[0].states.unreachable.map((s) => s.name)).toEqual(['s65']);
  });
});

/**
 * THE CHASE BUDGET IS PART OF THE SEMANTICS (plan O1, C1 and H2, review B's
 * probes). The interpreter chases trigger-less transitions for at most 64
 * steps after each event, then takes the next event wherever the chase
 * stopped. A walk that did not model that missed runs the interpreter takes,
 * and published absences over them: `unreachable`, `dead`, a `pass`, a
 * `not-covered` — one of them live on v9 (`admissionFails`). Each case below
 * is checked against the interpreter itself, not against a number.
 */
describe('the chase budget, followed the way the interpreter follows it', () => {
  async function load(text: string): Promise<{ model: Model; machineId: ElementId; id: (n: string) => ElementId }> {
    const model = (await loadModelText(text, { fileName: 'budget.sysml', library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const id = (n: string) => model.all().find((e) => e.declaredName === n)!.id;
    return { model, machineId, id };
  }

  const LIVE_TWO = `package LiveTwo {
    state def M {
      state s0; state a; state b; state c;
      transition go first s0 accept go then a;
      transition ab first a then b;
      transition ba first b then a;
      transition ac first a accept e then c;
    }
  }`;

  /** `s0 -go-> c1 → … → c70` on completion, `s0 -jump-> c30`, and `c65 accept e then z`. */
  function longChain(): string {
    const states = ['s0', ...Array.from({ length: 70 }, (_, i) => `c${i + 1}`), 'z'];
    const lines = states.map((s) => `state ${s};`);
    lines.push('transition go first s0 accept go then c1;');
    lines.push('transition jump first s0 accept jump then c30;');
    for (let i = 1; i < 70; i++) lines.push(`transition t${i} first c${i} then c${i + 1};`);
    lines.push('transition esc first c65 accept e then z;');
    return `package LongChain { state def M { ${lines.join(' ')} } }`;
  }

  /** `s0 -go-> c1 → … → c70` on completion, nothing else. */
  function chain65(): string {
    const states = ['s0', ...Array.from({ length: 70 }, (_, i) => `c${i + 1}`)];
    const lines = states.map((s) => `state ${s};`);
    lines.push('transition go first s0 accept go then c1;');
    for (let i = 1; i < 70; i++) lines.push(`transition t${i} first c${i} then c${i + 1};`);
    return `package Chain65 { state def M { ${lines.join(' ')} } }`;
  }

  /**
   * The shape of v9's `PA::SwarmMember::SwarmMemberModes`: a trigger-less
   * cycle (`Nominal ⇄ NavigationDegraded`) with a guarded way out on an event
   * (`admissionFails`), and the trigger-less ways round it.
   */
  const SWARM_MODES = `package Modes {
    state def SwarmMemberModes {
      initial start;
      state Nominal; state NavigationDegraded; state Isolated; state Quarantined; state Readmitted;
      transition start -> Nominal;
      transition Nominal -> NavigationDegraded;
      transition NavigationDegraded -> Nominal;
      transition Nominal -> Isolated;
      transition Isolated -> Quarantined;
      transition admissionFails first Nominal accept peerVerdict then Quarantined;
      transition readmissionPasses first Quarantined accept readmitVerdict then Readmitted;
      transition Readmitted -> Nominal;
    }
  }`;

  it('livelock-two: the interpreter on [go, e] ends in c, so c is reachable and ac fires', async () => {
    const { model, machineId, id } = await load(LIVE_TWO);
    const run = runStateMachine(model, machineId, ['go', 'e']);
    expect(run.finalState).toBe(id('c'));
    expect(run.completionBudgetHit).toBe(true);

    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
    expect(m.states.reachable.map((s) => s.name)).toContain('c');
  });

  it('longchain: the chase from c1 stops at c65 where `e` leaves, so z is reachable and esc is not dead', async () => {
    // `jump` lands in c30, so the first walk to c65 is a short one — and the
    // chase a run takes from c1 is hidden behind it unless the position is
    // part of the configuration.
    const { model, machineId, id } = await load(longChain());
    expect(runStateMachine(model, machineId, ['go', 'e']).finalState).toBe(id('z'));

    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.states.reachable.map((s) => s.name)).toContain('z');
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead.map((t) => t.name)).not.toContain('esc');
  });

  it('chain65: no run gets past c65, so c66 … c70 are unreachable — and the interpreter agrees', async () => {
    const { model, machineId, id } = await load(chain65());
    for (const events of [[], ['go'], ['go', 'go'], ['go', 'go', 'go']]) {
      const run = runStateMachine(model, machineId, events);
      expect(run.visited.includes(id('c66')), events.join(',')).toBe(false);
    }
    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.states.unreachable.map((s) => s.name)).toEqual(['c66', 'c67', 'c68', 'c69', 'c70']);
    // `t65` (c65 -> c66) is enabled at the stop, so it is not dead; the four after it are.
    expect(m.transitions.dead.map((t) => t.name)).toEqual(['t66', 't67', 't68', 't69']);
    // And no run FIRES `t65`, so the count that says `fired` leaves it out:
    // `go` and `t1` … `t64`, 65 of the 70, beside the 4 dead — the 70th is the
    // one enabled where the budget stops the chase.
    expect(m.transitions.fired).toBe(65);
    // And the 70th is named (behaviour-rest S2): on the count line, on a row of
    // its own with no code, and under `--json`'s `transitions.enabledNeverFired`.
    expect(m.transitions.enabledNeverFired.map((t) => t.name)).toEqual(['t65']);
    const text = textOf(reachMachineLines(m, 1));
    expect(text).toContain('66 of 71 state(s) reachable; 65 of 70 transition(s) fired, 4 dead, 1 enabled and never fired');
    expect(text).toContain('    never fired  t65 (c65 -> c66) — enabled where a run reaches, and taken by no run');
    expect(reachMachineLines(m, 1).find((l) => l.kind === 'never-fired')?.code).toBeNull();
  });

  it('a chain whose last state steps back: the step back is due only where the budget stops the one chase, so it is not fired', async () => {
    // `s0 → … → s64` on completion, and `s64 → s63`. The machine names no
    // trigger, so it keeps the walk without the position, and that walk
    // follows the step back into a configuration it already knows — but the
    // interpreter's chase reaches `s64` on its 64th step and stops there.
    const { model, machineId } = completionChain(MAX_COMPLETION);
    const f = new ModelFactory(model);
    const named = (n: string) => model.all().find((e) => e.declaredName === n)!.id;
    const back = f.transition(named(`s${MAX_COMPLETION}`), named(`s${MAX_COMPLETION - 1}`), { ownerId: machineId });
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    expect(run.fired.map((x) => x.transitionId)).not.toContain(back.id);

    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.transitions.total).toBe(MAX_COMPLETION + 1);
    expect(m.transitions.dead).toEqual([]);
    expect(m.transitions.fired).toBe(MAX_COMPLETION);
    expect(m.transitions.enabledNeverFired.map((t) => t.id)).toEqual([back.id]);
  });

  it('a transition the priority rule beats wherever it is enabled is counted neither fired nor dead', async () => {
    // At `a::x` and at `a::y` the inner `go` wins, so `ab` is enabled at every
    // configuration a run reaches and taken at none of them: `b` is unreachable,
    // `ab` is not dead, and the count says 2 of the 3 fired.
    const { model, machineId, id } = await load(`package Beat {
      state def M {
        state a { state x; state y; transition xy first x accept go then y; transition yx first y accept go then x; }
        state b;
        transition ab first a accept go then b;
      }
    }`);
    const run = runStateMachine(model, machineId, ['go', 'go', 'go']);
    expect(run.fired.map((x) => x.transitionId)).not.toContain(id('ab'));

    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.states.unreachable.map((s) => s.name)).toEqual(['b']);
    expect(m.transitions.dead).toEqual([]);
    expect(m.transitions).toMatchObject({ total: 3, fired: 2 });
    expect(m.transitions.enabledNeverFired.map((t) => t.name)).toEqual(['ab']);
    expect(textOf(reachMachineLines(m, 1))).toContain('2 of 3 transition(s) fired, 0 dead, 1 enabled and never fired');
    // Withheld with `dead`: over a walk the configuration bound cut, nothing is named.
    const cut = reachReport(model, { maxConfigs: 1 }).machines[0];
    expect(cut.suppressed).toBe(true);
    expect(cut.transitions.enabledNeverFired).toEqual([]);
    expect(textOf(reachMachineLines(cut, 1))).not.toContain('never fired');
  });

  it('the v9 SwarmMemberModes shape: admissionFails fires — the run that takes it is the interpreter’s', async () => {
    const { model, machineId, id } = await load(SWARM_MODES);
    const run = runStateMachine(model, machineId, ['peerVerdict']);
    expect(run.fired.map((f) => f.transitionId)).toContain(id('admissionFails'));
    expect(run.finalState).toBe(id('Quarantined'));

    const m = reachReport(model).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.transitions.dead.map((t) => t.name)).not.toContain('admissionFails');
    expect(m.transitions.dead).toEqual([]);
  });

  it('a machine where the budget stops no chase is walked exactly as before, configuration for configuration', async () => {
    // No position is carried where it could not decide anything — the figures
    // every such machine printed before are the figures it prints now.
    const { model, machineId } = await load(`package Plain {
      state def M {
        state idle; state run; state stop;
        transition go first idle accept go then run;
        transition rs first run then stop;
        transition back first stop accept reset then idle;
      }
    }`);
    const walk = exploreMachine(model, machineId);
    expect(walk.chaseKeyed).toBe(false);
    expect(walk.chaseStops).toBe(0);
    expect(walk.configs).toBe(3);
  });

  it('a trigger-less cycle stays the walk it was, and names where the budget stops its one chase', async () => {
    // FlightModes in `examples/uav-isr.sysml` is this shape. With no event to
    // take where a chase stops, the stop reaches nothing the uncut walk did
    // not, so the position is not carried and the figures stand — and the gate
    // does not fail on it. But a run ENDS there: `a → b → c → b …` is stopped
    // after 64 steps in `c` (an odd-numbered step is `b`, an even one `c`), and
    // the walk says so for the two claims read over where a run ends.
    const cyc = await load(`package Cyc {
      state def M {
        state a; state b; state c;
        transition ab first a then b;
        transition bc first b then c;
        transition cb first c then b;
      }
    }`);
    const walk = exploreMachine(cyc.model, cyc.machineId);
    expect(walk.chaseKeyed).toBe(false);
    expect(walk.chaseStops).toBe(0);
    expect(walk.configs).toBe(3);
    expect(walk.exhaustive).toBe(true);
    expect(walk.budgetStops.map((i) => cyc.model.get(walk.configLeaves[i]!)?.declaredName)).toEqual(['c']);
    expect(walkIsExact(walk, walk.bounds).walkIsExact).toBe(true);
    // The interpreter agrees about where it rests.
    expect(cyc.model.get(runStateMachine(cyc.model, cyc.machineId, []).finalState!)?.declaredName).toBe('c');
    // A machine whose chases all settle names none.
    expect(exploreMachine(completionChain(10).model, completionChain(10).machineId).budgetStops).toEqual([]);
  });

  it('a stopped chase is not a deadlock, and the exactness gate names the budget where nothing else fails', () => {
    // A trigger-less chain longer than the budget: the run stops at s64 with
    // `s64 -> s65` due. Not a deadlock — a transition is enabled there — and
    // not an inescapable set either: the walk says why it will not say.
    const { model } = completionChain(70);
    const m = reachReport(model).machines[0];
    expect(m.deadlocks).toEqual([]);
    expect(m.exactness.walkIsExact).toBe(false);
    expect(m.exactness.failedClause).toBe('budget');
    expect(m.trapCensus.refusedByGate).toBe('budget');
    expect(m.traps).toEqual([]);
    const lines = textOf(reachMachineLines(m, 1));
    expect(lines).toContain(TRAP_REFUSAL_SENTENCE.budget);
  });
});

/**
 * THE COMPLETION LIVELOCK (U1; plan O1 S4; `docs/06` §8.8). A reachable cycle
 * the interpreter's completion chase goes round without coming to rest, decided
 * over CONFIGURATIONS and over the chase the interpreter runs — the first
 * enabled trigger-less transition at the innermost level, by declaration order —
 * withheld where a step of it is not decided, and checked on every probe against
 * the interpreter itself: it spends its chase budget there, and an event is what
 * moves it on. Review B's four probes (`livelock-self`, `livelock-two`,
 * `undet-completion`, `nested-completion`) are inline, without their properties.
 */
describe('a completion livelock: a cycle the interpreter’s chase goes round without coming to rest', () => {
  async function load(text: string): Promise<{ model: Model; machineId: ElementId; id: (n: string) => ElementId }> {
    const model = (await loadModelText(text, { fileName: 'livelock.sysml', library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const id = (n: string) => model.all().find((e) => e.declaredName === n)!.id;
    return { model, machineId, id };
  }
  const names = (refs: readonly { name: string }[]) => refs.map((r) => r.name);
  const livelockCodes = (r: ReturnType<typeof reachReport>) =>
    r.diagnostics.filter((d) => d.code === COMPLETION_LIVELOCK_CODE);

  const LIVE_SELF = `package LiveSelf { state def M {
    state a; state b;
    transition spin first a then a;
    transition leave first a accept e then b;
  } }`;
  const LIVE_TWO = `package LiveTwo { state def M {
    state s0; state a; state b; state c;
    transition go first s0 accept go then a;
    transition ab first a then b;
    transition ba first b then a;
    transition ac first a accept e then c;
  } }`;
  const UNDET_COMPLETION = `package UndetCompletion { part def P {
    attribute x : Integer;
    state def M {
      state a; state b; state c;
      transition ab first a if x > 0 then b;
      transition ac first a accept e then c;
    }
  } }`;
  const NESTED_COMPLETION = `package NestedCompletion { state def M {
    state s0;
    state comp { state i1; state i2; transition i12 first i1 then i2; }
    state z;
    transition s0c first s0 accept go then comp;
    transition cz first comp accept e then z;
  } }`;
  /** v9's `PA::SwarmMember::SwarmMemberModes`, transition for transition. */
  const PA_SWARM_MODES = `package Modes { state def SwarmMemberModes {
    initial start;
    state Nominal; state NavigationDegraded; state SensingDegraded; state Isolated; state Quarantined; state Readmitted;
    transition start -> Nominal;
    transition Nominal -> NavigationDegraded;
    transition NavigationDegraded -> Nominal;
    transition Nominal -> SensingDegraded;
    transition SensingDegraded -> Nominal;
    transition Nominal -> Isolated;
    transition NavigationDegraded -> Isolated;
    transition SensingDegraded -> Isolated;
    transition admissionFails first Nominal accept peerVerdict then Quarantined;
    transition readmissionPasses first Quarantined accept readmitVerdict then Readmitted;
    transition Isolated -> Readmitted;
    transition Isolated -> Quarantined;
    transition Readmitted -> Nominal;
  } }`;

  it('livelock-self: the self-loop is the cycle, the interpreter spends its whole budget on it, and the row says so once', async () => {
    const { model, machineId, id } = await load(LIVE_SELF);
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    expect(run.finalState).toBe(id('a'));

    const r = reachReport(model);
    const m = r.machines[0];
    expect(m.livelocks).toHaveLength(1);
    const [l] = m.livelocks;
    expect(names(l.states)).toEqual(['a']);
    expect(l.configs).toBe(1);
    expect(names(l.transitions)).toEqual(['spin']);
    expect(l.choices).toEqual([]);
    expect(names(l.entry)).toEqual(['a']);
    expect(l.steps).toBe(0);
    expect(m.livelocksWithheld).toEqual([]);
    expect(r.totals.livelocks).toBe(1);
    const found = livelockCodes(r);
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('warning');
    expect(found[0].elementId).toBe(id('a'));
    expect(found[0].message).toContain('completion livelock — the interpreter\'s chase goes round {a} without coming to rest');
    expect(found[0].message).toContain('64-step chase budget');
    // The line, with the code and the element the page selects on.
    const lines = reachMachineLines(m, 1).filter((ln) => ln.kind === 'livelock');
    expect(lines.map((ln) => [ln.text, ln.code, ln.elementId, ln.withholds])).toEqual([
      [
        '    livelock     {a} — the chase goes round 1 configuration(s) on trigger-less transitions and moves on only on an event; entered in 0 step(s) from a',
        COMPLETION_LIVELOCK_CODE,
        id('a'),
        false,
      ],
    ]);
    // Only an event moves it on: `e` leaves.
    expect(runStateMachine(model, machineId, ['e']).finalState).toBe(id('b'));
  });

  it('livelock-two: the cycle `a ⇄ b`, entered in one step on `go` — the exit on `e` does not end it, since it takes an event', async () => {
    const { model, machineId, id } = await load(LIVE_TWO);
    const run = runStateMachine(model, machineId, ['go']);
    expect(run.completionBudgetHit).toBe(true);
    expect([id('a'), id('b')]).toContain(run.finalState);
    expect(runStateMachine(model, machineId, ['go', 'e']).finalState).toBe(id('c'));

    const m = reachReport(model).machines[0];
    expect(m.livelocks.map((l) => [names(l.states), names(l.transitions), names(l.entry), l.steps, l.entryBy, l.cycles])).toEqual([
      [['a', 'b'], ['ab', 'ba'], ['s0', 'a'], 1, 'simulator', 1],
    ]);
    expect(m.livelocksWithheld).toEqual([]);
  });

  it('undet-completion: no cycle at all — a guard nothing decided leaves no livelock row and no withheld line', async () => {
    const { model, machineId } = await load(UNDET_COMPLETION);
    expect(runStateMachine(model, machineId, ['e']).completionBudgetHit).toBe(false);
    const r = reachReport(model);
    expect(r.machines[0].undeterminedGuards).toHaveLength(1);
    expect(r.machines[0].livelocks).toEqual([]);
    expect(r.machines[0].livelocksWithheld).toEqual([]);
    expect(livelockCodes(r)).toEqual([]);
  });

  it('nested-completion: a chase that rests inside a composite is no cycle', async () => {
    const { model, machineId } = await load(NESTED_COMPLETION);
    expect(runStateMachine(model, machineId, ['go']).completionBudgetHit).toBe(false);
    const r = reachReport(model);
    expect(r.machines[0].livelocks).toEqual([]);
    expect(r.machines[0].livelocksWithheld).toEqual([]);
    expect(livelockCodes(r)).toEqual([]);
  });

  it('v9’s PA SwarmMemberModes: the chase goes round `Nominal ⇄ NavigationDegraded` though another branch leaves, and the row names where', async () => {
    // The shape a bottom-component reading misses: `Nominal -> Isolated ->
    // Quarantined` is a trigger-less way out to a state that rests, so the
    // relation's component is not inescapable — and the interpreter still
    // goes round on every run, because declaration order keeps it there.
    const { model, machineId, id } = await load(PA_SWARM_MODES);
    const run = runStateMachine(model, machineId, []);
    expect(run.completionBudgetHit).toBe(true);
    expect([id('Nominal'), id('NavigationDegraded')]).toContain(run.finalState);
    // A run that takes the other branch leaves and comes to rest.
    const toIsolated = model.all().find((e) => e.eClass === 'TransitionUsage' && e.source?.[0] === id('Nominal') && e.target?.[0] === id('Isolated'))!;
    const toQuarantined = model.all().find((e) => e.eClass === 'TransitionUsage' && e.source?.[0] === id('Isolated') && e.target?.[0] === id('Quarantined'))!;
    const other = runStateMachine(model, machineId, [], { follow: [toIsolated.id, toQuarantined.id] });
    expect(other.completionBudgetHit).toBe(false);
    expect(other.finalState).toBe(id('Quarantined'));

    const r = reachReport(model);
    const m = r.machines[0];
    expect(m.livelocks.map((l) => [names(l.states), names(l.choices), l.steps])).toEqual([
      [['Nominal', 'NavigationDegraded'], ['Nominal', 'NavigationDegraded'], 0],
    ]);
    const [finding] = livelockCodes(r);
    expect(finding.message).toContain(
      'At `Modes::SwarmMemberModes::Nominal`, `Modes::SwarmMemberModes::NavigationDegraded` another trigger-less transition is enabled beside the one the chase fires, and the simulator never takes it: declaration order decides there, and keeps the chase on the cycle.',
    );
    // The choice rows it refers to are beside it.
    expect(m.nondeterminism.map((n) => n.state.name)).toEqual(expect.arrayContaining(['Nominal', 'NavigationDegraded']));
    // And the way in is the simulator's own run — the opening — so the row is
    // not hedged although the machine has a choice: the hedge is per row, read
    // off this row's way in, never off the machine's choice rows.
    expect(m.livelocks[0].entryBy).toBe('simulator');
    expect(m.livelocks[0].branchAt).toBeNull();
    expect(finding.message).not.toContain('The way in is a run of the walk');
  });

  it('a guard the walk can show leaves the loop: the chase leaves on its own, so the state-level cycle is no livelock', () => {
    // `a -> b` counts, `b -> a` while `n < 3`, `b -> c` once `n >= 3`: the
    // states cycle, the configurations do not, and the interpreter rests in c.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Count');
    f.attribute('n', sm.id, { type: 'Integer', value: 0 });
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    const c = f.state('c', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, effect: 'n = n + 1' });
    f.transition(b.id, a.id, { ownerId: sm.id, guard: 'n < 3' });
    f.transition(b.id, c.id, { ownerId: sm.id, guard: 'n >= 3' });
    const run = runStateMachine(m, sm.id, []);
    expect(run.completionBudgetHit).toBe(false);
    expect(run.finalState).toBe(c.id);
    const r = reachReport(m);
    expect(r.machines[0].undeterminedGuards).toEqual([]);
    expect(r.machines[0].livelocks).toEqual([]);
    expect(r.machines[0].livelocksWithheld).toEqual([]);
    // The same states without the counter do go round, and are reported.
    const g = new Model();
    const h = new ModelFactory(g);
    const sm2 = h.stateDef('Loop');
    const a2 = h.state('a', sm2.id);
    const b2 = h.state('b', sm2.id);
    h.transition(a2.id, b2.id, { ownerId: sm2.id });
    h.transition(b2.id, a2.id, { ownerId: sm2.id });
    expect(reachReport(g).machines[0].livelocks.map((l) => names(l.states))).toEqual([['a', 'b']]);
  });

  it('a guard nothing decided on a trigger-less way out of the cycle withholds the row, with a withheld line in its place', async () => {
    const { model } = await load(`package UndetLoop { part def P {
      attribute x : Integer;
      state def M {
        state a; state b; state c;
        transition ab first a then b;
        transition bc first b if x > 0 then c;
        transition ba first b then a;
      }
    } }`);
    const r = reachReport(model);
    const m = r.machines[0];
    expect(m.livelocks).toEqual([]);
    expect(m.livelocksWithheld.map((l) => [names(l.states), l.clause])).toEqual([[['a', 'b'], 'store']]);
    expect(livelockCodes(r)).toEqual([]);
    expect(r.diagnostics.map((d) => d.code)).toContain(GUARD_UNDETERMINED_CODE);
    const withheld = reachMachineLines(m, 1).filter((ln) => ln.kind === 'withheld');
    expect(withheld.map((ln) => [ln.text, ln.withholds, ln.code])).toEqual([
      [`    withheld     {a, b} — ${livelockWithheldSentence('store')}`, true, null],
    ]);
  });

  it('a dwell as the chase’s step withholds it on the time clause — the interpreter may wait there', () => {
    // A numeric `attrs.after` arrives through the API only (`accept after(n)`
    // does not parse), and the walk takes it as a completion step.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Dwell');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id });
    m.create('TransitionUsage', { ownerId: sm.id, attrs: { after: 5 }, source: [b.id], target: [a.id] });
    const row = reachReport(m).machines[0];
    expect(row.livelocks).toEqual([]);
    expect(row.livelocksWithheld.map((l) => [names(l.states), l.clause])).toEqual([[['a', 'b'], 'time']]);
  });

  it('a bound elsewhere takes nothing from it, and a cycle a bound cut through is not found at all', async () => {
    // Every step the row stands on is one the walk took: livelock-self under a
    // configuration bound of 2 still holds `a`'s step, and publishes the row
    // the whole walk does — on a walk that says it is partial.
    const self = await load(LIVE_SELF);
    const whole = reachReport(self.model).machines[0];
    const cut = reachReport(self.model, { maxConfigs: 2 }).machines[0];
    expect(cut.boundHit).toBe('configs');
    expect(cut.livelocks.map((l) => names(l.states))).toEqual(whole.livelocks.map((l) => names(l.states)));
    // livelock-two under the same bound never takes `a -> b`, so no cycle is
    // seen whole, and nothing — not even a withheld line — is said about one.
    const two = await load(LIVE_TWO);
    const short = reachReport(two.model, { maxConfigs: 2 }).machines[0];
    expect(short.boundHit).toBe('configs');
    expect(short.livelocks).toEqual([]);
    expect(short.livelocksWithheld).toEqual([]);
  });

  it('a cycle the chase cannot go all the way round inside its budget is no reachable cycle, and is not reported', async () => {
    // `go` starts a 60-step chain into a ten-state cycle: the chase stops at
    // the cycle's fifth state, the interpreter never enters the other five,
    // and `reach` says they are unreachable — so the reachable part is a path.
    const states = ['s0', ...Array.from({ length: 60 }, (_, i) => `c${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `m${i}`)];
    const lines = states.map((s) => `state ${s};`);
    lines.push('transition go first s0 accept go then c1;');
    for (let i = 1; i < 60; i++) lines.push(`transition t${i} first c${i} then c${i + 1};`);
    lines.push('transition c60 -> m0;');
    for (let i = 0; i < 10; i++) lines.push(`transition m${i} -> m${(i + 1) % 10};`);
    const { model, machineId, id } = await load(`package Late { state def M { ${lines.join(' ')} } }`);
    const run = runStateMachine(model, machineId, ['go']);
    expect(run.completionBudgetHit).toBe(true);
    expect(run.finalState).toBe(id('m4'));
    const m = reachReport(model).machines[0];
    expect(names(m.states.unreachable)).toEqual(['m5', 'm6', 'm7', 'm8', 'm9']);
    expect(m.livelocks).toEqual([]);
    expect(m.livelocksWithheld).toEqual([]);
  });

  it('a way in through a branch the simulator never takes is hedged on the row, though the walk withheld the choice row', async () => {
    // Review S5's must-fix probe. `comp` holds `i1`, whose self-loop is guarded
    // over an unvalued `x`; out of `comp`, `c1` to `good` is declared before
    // `c2` into `a ⇄ b`. The undecided guard sits strictly inside the level the
    // choice is at, so the walk withholds the choice row — and still takes
    // both branches. The interpreter on its own store takes `c1` every time.
    const { model, machineId, id } = await load(`package WI { part def P {
      attribute x : Integer;
      state def M {
        state s0;
        state comp { state i1; transition i1self first i1 if x > 0 then i1; }
        state good; state a; state b;
        transition go first s0 accept go then comp;
        transition c1 first comp then good;
        transition c2 first comp then a;
        transition ab first a then b;
        transition ba first b then a;
        transition gs first good accept e then s0;
      }
    } }`);
    // `i1` is final: `comp` completes only at a final substate (sm-compcomp, SysML v2 Part 1 §9.2.11.2.1).
    model.get(id('i1'))!.attrs.kind = 'final';
    for (const events of [['go'], ['go', 'e', 'go']]) {
      const run = runStateMachine(model, machineId, events);
      expect(run.finalState, events.join(',')).toBe(id('good'));
      expect(run.visited).not.toContain(id('a'));
    }
    const r = reachReport(model);
    const m = r.machines[0];
    expect(m.nondeterminism).toEqual([]);
    expect(m.livelocks.map((l) => [names(l.states), names(l.entry), l.entryBy, l.branchAt?.name ?? null])).toEqual([
      [['a', 'b'], ['s0', 'i1', 'a'], 'walk', 'i1'],
    ]);
    const [finding] = livelockCodes(r);
    expect(finding.message).toContain(
      'The way in is a run of the walk, not one `simulate` makes: at `WI::P::M::comp::i1` it takes a step the simulator does not take there, and the walk holds no run the simulator makes that goes round the cycle, so `simulate` may never enter it.',
    );
    expect(reachMachineLines(m, 1).filter((ln) => ln.kind === 'livelock').map((ln) => ln.text)).toEqual([
      '    livelock     {a, b} — the chase goes round 2 configuration(s) on trigger-less transitions and moves on only on an event; entered in 2 step(s) from s0, on a run of the walk, not of the simulator',
    ]);
  });

  it('one row for one cycle of states, however many stores the walk met it under — and its finding says how many', () => {
    // Review S5's duplicate probe: `tick` counts `n` up to 5 before `go`
    // starts the `a ⇄ b` chase, so the walk meets the same cycle of states
    // under six stores — six cycles of configurations, one row, one warning.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Retry');
    f.attribute('n', sm.id, { type: 'Integer', value: 0 });
    const idle = f.state('idle', sm.id);
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(idle.id, idle.id, { ownerId: sm.id, trigger: 'tick', guard: 'n < 5', effect: 'n = n + 1' });
    f.transition(idle.id, a.id, { ownerId: sm.id, trigger: 'go' });
    f.transition(a.id, b.id, { ownerId: sm.id });
    f.transition(b.id, a.id, { ownerId: sm.id });
    f.transition(a.id, idle.id, { ownerId: sm.id, trigger: 'stop' });
    for (let k = 0; k <= 5; k++) {
      expect(runStateMachine(m, sm.id, [...Array<string>(k).fill('tick'), 'go']).completionBudgetHit).toBe(true);
    }
    const r = reachReport(m);
    const row = r.machines[0];
    expect(row.livelocks.map((l) => [names(l.states), l.cycles, l.steps, l.entryBy])).toEqual([[['a', 'b'], 6, 1, 'simulator']]);
    expect(r.totals.livelocks).toBe(1);
    const found = livelockCodes(r);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain(
      'The same states are gone round in 6 cycles of configurations, which differ only in the store or history they carry; this one row stands for all of them.',
    );
    expect(reachMachineLines(row, 1).filter((ln) => ln.kind === 'livelock').map((ln) => ln.text)).toEqual([
      '    livelock     {a, b} — the chase goes round 2 configuration(s) on trigger-less transitions and moves on only on an event; entered in 1 step(s) from idle; one row for 6 cycles of configurations over these states',
    ]);
    // And `check-behaviour` files the one row too.
    expect(behaviourReport(m, { machineId: sm.id }).diagnostics.filter((d) => d.code === COMPLETION_LIVELOCK_CODE)).toHaveLength(1);
  });

  it('a chain that reaches a back-edge on the budget’s last step is no livelock — one state shorter, it is', async () => {
    // Review S5's edge chains, no trigger anywhere: `c0 → … → c(n+1)` and a
    // back-edge `c(n+1) → cn`. At n = 62 the chase fires its 64th step into
    // c63 ⇄ c62's second state and comes back once, so it goes round; at n = 63
    // its 64th step lands on c64 and the back-edge out of it is a step the
    // interpreter never fires — the walk without the chase position used to
    // record it and close a cycle no run goes round.
    const chain = async (n: number) => {
      const lines: string[] = [];
      for (let i = 0; i <= n + 1; i++) lines.push(`state c${i};`);
      for (let i = 0; i <= n; i++) lines.push(`transition t${i} first c${i} then c${i + 1};`);
      lines.push(`transition back first c${n + 1} then c${n};`);
      return load(`package Edge${n} { state def M { ${lines.join(' ')} } }`);
    };
    const short = await chain(62);
    const goesRound = runStateMachine(short.model, short.machineId, []);
    expect(goesRound.fired.map((f) => f.transitionId)).toContain(short.id('back'));
    expect(reachReport(short.model).machines[0].livelocks.map((l) => [names(l.states), l.steps, l.entryBy])).toEqual([
      [['c62', 'c63'], 62, 'simulator'],
    ]);
    for (const n of [63, 64]) {
      const long = await chain(n);
      const run = runStateMachine(long.model, long.machineId, []);
      expect(run.completionBudgetHit, `${n}`).toBe(true);
      expect(run.fired.map((f) => f.transitionId), `${n}`).not.toContain(long.id('back'));
      const m = reachReport(long.model).machines[0];
      expect(m.livelocks, `${n}`).toEqual([]);
      expect(m.livelocksWithheld, `${n}`).toEqual([]);
    }
  }, 60_000);

  it('the hedge is per row: on the trap probe one cycle is the simulator’s and the other is entered only by a branch it never takes', async () => {
    // No trigger is named, so the one run is the chase from `standby`, which
    // takes `beta -> alpha` every time: it goes round `alpha ⇄ beta` and never
    // enters `failsafe`. The second row says so, and names where its way in
    // parts from the simulator's; the first says nothing of the kind.
    const file = 'test/fixtures/verification/models/trap-probe.sysml';
    const model = (await loadModelText(read(file), { fileName: file, library: 'none' })).model!;
    const machineId = stateMachinesIn(model)[0].id;
    const run = runStateMachine(model, machineId, []);
    expect(run.visited.map((v) => model.get(v)!.declaredName)).not.toContain('failsafe');
    const r = reachReport(model);
    expect(r.machines[0].livelocks.map((l) => [names(l.states), l.entryBy, l.branchAt?.name ?? null])).toEqual([
      [['alpha', 'beta'], 'simulator', null],
      [['failsafe', 'failsafeHold'], 'walk', 'beta'],
    ]);
    const [first, second] = livelockCodes(r).map((d) => d.message);
    expect(first).not.toContain('The way in is a run of the walk');
    expect(second).toContain('at `TrapProbe::Probe::Modes::beta` it takes a step the simulator does not take there');
    // A machine that names no trigger: the run ENDS where the budget stops it,
    // and neither the finding nor the line says an event moves it on.
    for (const message of [first, second]) {
      expect(message).toContain('is spent and ends there: the machine names no trigger, so no event moves it on.');
      expect(message).not.toContain('moves on only on an event');
    }
    expect(reachMachineLines(r.machines[0], 1).filter((ln) => ln.kind === 'livelock').map((ln) => ln.text)).toEqual([
      '    livelock     {alpha, beta} — the chase goes round 2 configuration(s) on trigger-less transitions and the run ends where the budget stops it (no trigger is named); entered in 1 step(s) from standby',
      '    livelock     {failsafe, failsafeHold} — the chase goes round 2 configuration(s) on trigger-less transitions and the run ends where the budget stops it (no trigger is named); entered in 3 step(s) from standby, on a run of the walk, not of the simulator',
    ]);
  }, 60_000);

  it('a choice whose other branch comes back round is named without saying it leaves', async () => {
    // Review S5's h3: `a -> b` is declared before `a -> c`, and `c -> a` comes
    // back — so taking the other branch leaves `{a, b}` only to come round
    // again. The row names `a` as where declaration order decides, and says
    // nothing about leaving.
    const { model } = await load(`package H3 { state def M {
      state s0; state a; state b; state c;
      transition go first s0 accept go then a;
      transition ab first a then b;
      transition ac first a then c;
      transition ba first b then a;
      transition ca first c then a;
      transition stop first a accept e then s0;
    } }`);
    const r = reachReport(model);
    expect(r.machines[0].livelocks.map((l) => [names(l.states), names(l.choices), l.entryBy])).toEqual([
      [['a', 'b'], ['a'], 'simulator'],
    ]);
    const [finding] = livelockCodes(r);
    expect(finding.message).toContain('At `H3::M::a` another trigger-less transition is enabled beside the one the chase fires');
    expect(finding.message).not.toMatch(/could leave|leave by/);
  });

  it('two cycles are two rows, once each and in discovery order — the chase is a function, so they share no configuration', async () => {
    const file = 'test/fixtures/verification/models/trap-probe.sysml';
    const model = (await loadModelText(read(file), { fileName: file, library: 'none' })).model!;
    const r = reachReport(model);
    expect(r.machines[0].livelocks.map((l) => [names(l.states), l.steps])).toEqual([
      [['alpha', 'beta'], 1],
      [['failsafe', 'failsafeHold'], 3],
    ]);
    expect(livelockCodes(r)).toHaveLength(2);
    expect(r.totals.livelocks).toBe(2);
    // And through the command, text and `--json`, in the same words.
    const text = await reachCli(['reach', file, '--no-library']);
    expect(text.stdout).toContain('    livelock     {alpha, beta} — the chase goes round 2 configuration(s)');
    expect(text.stdout).toContain('  verification/completion-livelock  `TrapProbe::Probe::Modes`: completion livelock');
    const json = JSON.parse((await reachCli(['reach', file, '--no-library', '--json'])).stdout) as {
      reach: { machines: Array<{ livelocks: Array<{ states: { name: string }[] }> }>; totals: { livelocks: number } };
    };
    expect(json.reach.machines[0].livelocks.map((l) => names(l.states))).toEqual([
      ['alpha', 'beta'],
      ['failsafe', 'failsafeHold'],
    ]);
    expect(json.reach.totals.livelocks).toBe(2);
  }, 60_000);
});

/* ─────────── an edge kind the walk skips is not an edge it may ignore ────── */

/**
 * The defect this gate closes, and the durable half beside it.
 *
 * `SuccMix::Ctrl::Modes` mixes the two edge kinds the notation offers between
 * states — `transition idle then active;` and `first active then done;`. The
 * step relation used to filter `TransitionUsage` alone, so the succession was
 * in no configuration, in no census and in no report — and the walk still
 * called itself `exhaustive` while publishing `done` unreachable and `active` a
 * state with no way out. Two absence claims about an edge nothing followed.
 *
 * `Loop` is the positive control: its succession closes a cycle, so a walk that
 * merely COUNTED the edge without following it would still deadlock at
 * `active`. And `Ctrl` keeps a no-way-out row at `done` afterwards, because
 * `done` really has no outgoing edge of either kind — the row that survives is
 * the one the whole graph supports.
 */
describe('a succession between two states is an edge of the machine', () => {
  const MIXED = 'test/fixtures/verification/models/succession-mixed.sysml';
  let report: ReturnType<typeof reachReport>;
  beforeAll(async () => {
    const loaded = await loadModelText(read(MIXED), { fileName: MIXED });
    report = reachReport(loaded.model!);
  }, 90_000);

  const machine = (owner: string) =>
    report.machines.find((m) => m.machine.qualifiedName === `SuccMix::${owner}::Modes`)!;

  it('counts the succession in the transition census', () => {
    const ctrl = machine('Ctrl');
    expect(ctrl, `${MIXED} no longer declares SuccMix::Ctrl::Modes`).toBeDefined();
    expect(ctrl.transitions.total, 'the succession is not in the census the walk reports').toBe(2);
    expect(ctrl.transitions.fired).toBe(2);
    expect(ctrl.transitions.dead).toEqual([]);
  });

  it('walks it, so nothing behind it is called unreachable', () => {
    const ctrl = machine('Ctrl');
    expect(ctrl.exhaustive).toBe(true);
    expect(ctrl.states.reachable.map((s) => s.name).sort()).toEqual(['active', 'done', 'idle']);
    expect(ctrl.states.unreachable, '`done` is behind a succession, not absent').toEqual([]);
    expect(report.diagnostics.filter((d) => d.code === UNREACHABLE_STATE_CODE)).toEqual([]);
    expect(report.diagnostics.filter((d) => d.code === DEAD_TRANSITION_CODE)).toEqual([]);
  });

  it('keeps the no-way-out row the whole graph does support, and only that one', () => {
    // `active` had one because the walk could not see the edge leaving it;
    // `done` has one because it genuinely has none. Naming both would be as
    // wrong as naming neither.
    const ctrl = machine('Ctrl');
    expect(ctrl.deadlocks.map((d) => d.leaf.name)).toEqual(['done']);
    const rows = report.diagnostics.filter((d) => d.code === DEADLOCK_CODE);
    expect(rows.map((d) => d.elementName)).toEqual(['SuccMix::Ctrl::Modes::done']);
  });

  it('the control: a succession that closes a cycle leaves nothing absent at all', () => {
    const loop = machine('Loop');
    expect(loop.exhaustive).toBe(true);
    expect(loop.states.reachable.map((s) => s.name).sort()).toEqual(['active', 'idle']);
    expect(loop.states.unreachable).toEqual([]);
    expect(loop.transitions).toMatchObject({ total: 2, fired: 2 });
    expect(loop.deadlocks, 'the succession was counted but not followed').toEqual([]);
  });

  it('a machine that owns no transition at all is still answered the same way', async () => {
    // The honest message this fix must not quietly replace: `stateMachinesIn`
    // reads "owns a TransitionUsage", so a purely succession-wired state
    // definition is not one of this tool's machines and nothing is walked or
    // claimed about it.
    const ONLY = 'test/fixtures/verification/models/succession-only.sysml';
    const loaded = await loadModelText(read(ONLY), { fileName: ONLY });
    const r = reachReport(loaded.model!);
    expect(r.machines).toEqual([]);
    expect(r.diagnostics).toEqual([]);
  }, 90_000);
});

/* ─────────────────────────── the producer census ────────────────────────── */

/**
 * EVERY EDGE UNDER THE MACHINE IS ACCOUNTED FOR, or a test fails.
 *
 * Four readers have now found four different ways the relation the walk retains
 * differs from the machine an author wrote — dwell labels over-approximating,
 * the cooperative environment over-approximating, an undetermined guard
 * under-approximating, and an edge kind simply absent. Enumerating the
 * mechanisms has failed four times, so this is the census in the same spirit as
 * the verification lane's relation census (`test/integration/verification.
 * differential.test.ts`): the edges are counted WITHOUT asking the walk, and
 * each one has to land in a bucket that says what became of it. An edge kind
 * nobody thought about lands in `unaccounted`, which fails here AND refuses the
 * machine at run time — it can no longer shrink an absence list in silence.
 */
describe('the producer census: every edge is walked, or refused with a code', () => {
  it('accounts for every edge of every machine in the shipped examples', async () => {
    for (const path of ['examples/uav-isr.sysml', 'examples/vehicle.sysml', 'examples/views-tour.sysml']) {
      const loaded = await loadModelText(read(path), { fileName: path });
      const model = loaded.model!;
      const machines = stateMachinesIn(model);
      expect(machines.length, `${path} declares no machine`).toBeGreaterThan(0);
      for (const m of machines) {
        const census = edgeCensus(model, m.id);
        expect(census.unaccounted, `${path}: ${m.declaredName}`).toEqual([]);
        expect(census.rows).toHaveLength(census.total);
        // The published transition census IS the walked bucket, read two ways.
        expect(census.counts.walked).toBe(walkableTransitions(model, m.id).length);
      }
    }
  }, 90_000);

  it('puts a succession under a machine in the walked bucket', async () => {
    const MIXED = 'test/fixtures/verification/models/succession-mixed.sysml';
    const loaded = await loadModelText(read(MIXED), { fileName: MIXED });
    const model = loaded.model!;
    const ctrl = stateMachinesIn(model).find(
      (m) => model.qualifiedName(m.id) === 'SuccMix::Ctrl::Modes',
    )!;
    const census = edgeCensus(model, ctrl.id);
    expect(census.total).toBe(2);
    expect(census.counts.walked).toBe(2);
    expect(census.rows.map((r) => r.eClass).sort()).toEqual(['Succession', 'TransitionUsage']);
    expect(census.unaccounted).toEqual([]);
  }, 90_000);

  it('an edge kind neither walked nor refused fails the census AND refuses the machine', () => {
    // Constructed through the API because no surface syntax produces one: a
    // `SuccessionFlow` between two states carries a payload the step relation
    // does not model, and it is exactly the shape this gate is for.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Payload');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const flow = m.create('SuccessionFlow', {
      ownerId: sm.id,
      source: [b.id],
      target: [a.id],
    });

    const census = edgeCensus(m, sm.id);
    expect(census.total).toBe(2);
    expect(census.unaccounted.map((r) => r.id)).toEqual([flow.id]);
    expect(census.unaccounted[0].reason).toMatch(/the step relation does not hold this edge/i);

    // And the walk refuses the machine rather than publishing an absence over a
    // graph it knows is missing an edge.
    const walk = exploreMachine(m, sm.id);
    expect(walk.exhaustive).toBe(false);
    expect(walk.unsupported.map((u) => u.construct)).toEqual(['edge-not-walked']);
    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(false);
    expect(only.states.unreachable).toEqual([]);
    expect(only.transitions.dead).toEqual([]);
    expect(only.deadlocks).toEqual([]);
    expect(only.qualification).not.toContain('exhaustive');
    const finding = reachReport(m).diagnostics.find((d) => d.code === BEHAVIOUR_UNSUPPORTED_CODE);
    expect(finding!.severity).toBe('info');
    expect(finding!.message).toContain('is not explored');
  });

  it('the initial node’s edge is accounted for as read, never as walkable', () => {
    // The one edge a walk cannot reach and must not count: `initialState` reads
    // it to decide where the machine opens and no step ever fires it. It is in
    // the census with a reason, and out of the walkable total — undoing that
    // would report it dead on every exhaustive walk.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Opens');
    const start = m.create('InitialNode', { declaredName: 'start', ownerId: sm.id });
    const idle = f.state('idle', sm.id);
    const busy = f.state('busy', sm.id);
    const open = f.transition(start.id, idle.id, { ownerId: sm.id });
    f.transition(idle.id, busy.id, { ownerId: sm.id, trigger: 'go' });

    const census = edgeCensus(m, sm.id);
    expect(census.total).toBe(2);
    expect(census.unaccounted).toEqual([]);
    expect(census.rows.find((r) => r.id === open.id)!.account).toBe('opening');
    expect(walkableTransitions(m, sm.id).map((t) => t.id)).not.toContain(open.id);
    expect(reachReport(m).machines[0].transitions.total).toBe(1);
  });

  /*
   * THE DOMAIN, and the four ways the first reading of it was wrong.
   *
   * A census that counted "every descendant carrying an endpoint" counted a
   * `FeatureTyping`, a `Subsetting`, a `Disjoining` and a `ConnectionUsage` —
   * and, finding none of them in the step relation, refused the machine and
   * withheld the whole report. `state idle : Base;` is mainstream notation that
   * parses with no diagnostic at all, and the machine walked correctly before
   * the census existed, so the census was inventing a refusal rather than
   * catching a blind spot. None of those four ever carries the control token:
   * the relation is COMPLETE without them, which is what `not-a-step` says.
   */
  it('a typed, subsetted, connected or disjoint state is not an edge the walk is missing', async () => {
    const src =
      'package NotAStep {\n' +
      '    state def Base;\n' +
      '    part def C {\n' +
      '        state def M {\n' +
      '            state idle : Base;\n' +
      '            state active :> Base;\n' +
      '            state other;\n' +
      '            connect idle to active;\n' +
      '            disjoint active from other;\n' +
      '            transition idle then active;\n' +
      '            transition active then other;\n' +
      '        }\n' +
      '    }\n' +
      '}\n';
    const loaded = await loadModelText(src, { fileName: 'not-a-step.sysml' });
    expect(loaded.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const model = loaded.model!;
    const machine = stateMachinesIn(model)[0];

    const census = edgeCensus(model, machine.id);
    expect(
      census.rows.filter((r) => r.account === 'not-a-step').map((r) => r.eClass).sort(),
    ).toEqual(['ConnectionUsage', 'Disjoining', 'FeatureTyping', 'Subsetting']);
    expect(census.unaccounted).toEqual([]);
    expect(census.counts.walked).toBe(2);

    // And the report is a report, not a refusal.
    const only = reachReport(model).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.unsupported).toEqual([]);
    expect(only.transitions.total).toBe(2);
    expect(only.states.reachable.map((r) => r.name).sort()).toEqual(['active', 'idle', 'other']);
  }, 90_000);

  /*
   * A REDEFINITION reaches the same bucket, and is built through the API
   * because `:>>` needs an inherited feature to redefine. The four above are
   * what the notation produces; this is the one a program produces.
   */
  it('a redefinition between two states is accounted for without refusing the machine', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Redef');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const redef = m.create('Redefinition', { ownerId: a.id, source: [a.id], target: [b.id] });

    const census = edgeCensus(m, sm.id);
    expect(census.rows.find((r) => r.id === redef.id)!.account).toBe('not-a-step');
    expect(census.unaccounted).toEqual([]);
    expect(reachReport(m).machines[0].exhaustive).toBe(true);
  });

  /*
   * THE STACK IS NOT A METACLASS. `stepConfig` pushes whatever the transition it
   * fired TARGETS, so a `decide` node between two states goes on the stack and
   * `stepCandidates` offers the edges leaving it — the walk demonstrably
   * traverses them. A census that read "leaves a `StateUsage`" called those
   * edges unaccounted and refused a machine the walk handles perfectly, while
   * the report it withheld had been correct at the commit before.
   */
  it('a step edge leaving a control node between two states is walked, not refused', async () => {
    const src =
      'package Fork {\n' +
      '    part def Ctrl {\n' +
      '        state def Modes {\n' +
      '            state idle;\n' +
      '            state active;\n' +
      '            state done;\n' +
      '            decide pick;\n' +
      '            transition idle then pick;\n' +
      '            transition pick then active;\n' +
      '            transition pick then done;\n' +
      '        }\n' +
      '    }\n' +
      '}\n';
    const loaded = await loadModelText(src, { fileName: 'fork.sysml' });
    expect(loaded.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const model = loaded.model!;
    const machine = stateMachinesIn(model)[0];

    const census = edgeCensus(model, machine.id);
    expect(census.counts.unaccounted).toBe(0);
    expect(census.counts.walked).toBe(3);
    expect(census.counts.walked).toBe(walkableTransitions(model, machine.id).length);

    const only = reachReport(model).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.reachable.map((r) => r.name).sort()).toEqual(['active', 'done', 'idle']);
    expect(only.transitions.total).toBe(3);
    expect(only.transitions.fired).toBe(3);
    expect(only.transitions.dead).toEqual([]);
  }, 90_000);

  /*
   * THE OTHER DIRECTION OF THE SAME ERROR. `initialConfig` opens the machine at
   * the ROOT'S initial substate, so nothing the walk stands on is the root
   * itself — and an edge leaving it was counted walkable because its source was
   * a `StateUsage`, then reported `dead` on an exhaustive walk. That is a
   * finding the census invented rather than the walk finding it, which is the
   * exact hazard the walkable census exists to avoid.
   */
  it('an edge leaving the machine root is accounted for and never reported dead', async () => {
    const src =
      'package Root {\n' +
      '    part def C {\n' +
      '        state outer {\n' +
      '            state a;\n' +
      '            state b;\n' +
      '            transition a then b;\n' +
      '            transition outer then b;\n' +
      '        }\n' +
      '    }\n' +
      '}\n';
    const loaded = await loadModelText(src, { fileName: 'root.sysml' });
    expect(loaded.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const model = loaded.model!;
    const machine = stateMachinesIn(model)[0];
    expect(model.qualifiedName(machine.id)).toBe('Root::C::outer');

    const census = edgeCensus(model, machine.id);
    const rootEdge = census.rows.find((r) => r.account === 'off-stack')!;
    expect(rootEdge.reason).toContain('leaves the machine root');
    expect(census.unaccounted).toEqual([]);

    const only = reachReport(model).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.transitions.total).toBe(1);
    expect(only.transitions.dead).toEqual([]);
    expect(
      reachReport(model).diagnostics.filter((d) => d.code === DEAD_TRANSITION_CODE),
    ).toEqual([]);
  }, 90_000);

  /*
   * THE TEETH, PLACED WHERE THEY CAN ACTUALLY BITE.
   *
   * The `SuccessionFlow` case above puts the un-followed edge between two
   * STATES, and a census that bucketed by metaclass passed it while leaving a
   * hole one step to the left: the same edge between two ACTIONS the walk
   * enters from a state was filed `off-stack` — "neither end is a state of this
   * machine" — and the machine was published `exhaustive` with a deadlock row,
   * over an edge nothing had followed. Which is the first MUST-NEVER, inside
   * the mechanism written to close it. `off-stack` now means neither end is a
   * node the walk can STAND ON, which is computed from the relation.
   */
  it('an unfollowed edge between two non-state ends is caught, not filed off-stack', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Hole');
    const idle = f.state('idle', sm.id);
    const a = f.action('a', sm.id);
    const b = f.action('b', sm.id);
    // The walk enters `a` from a state, so `a` is on the stack — and an edge
    // leaving it is an edge of this machine however its ends are spelled.
    f.transition(idle.id, a.id, { ownerId: sm.id, trigger: 'go' });
    const flow = m.create('SuccessionFlow', { ownerId: sm.id, source: [a.id], target: [b.id] });

    const census = edgeCensus(m, sm.id);
    expect(census.unaccounted.map((r) => r.id)).toEqual([flow.id]);
    expect(census.counts['off-stack']).toBe(0);

    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(false);
    expect(only.unsupported.map((u) => u.construct)).toEqual(['edge-not-walked']);
    expect(only.deadlocks).toEqual([]);
    expect(only.qualification).not.toContain('exhaustive');
  });

  /*
   * TWO SPELLINGS OF ONE MISTAKE GET ONE ANSWER. `first busy then nowhere;` and
   * `transition busy then nowhere;` are the same missing endpoint, and while the
   * dangling filter still said `TransitionUsage` the succession was refused with
   * a sentence telling its author to write it as a succession — which is what
   * they had written.
   */
  it('a succession missing an endpoint is refused like a transition missing one', async () => {
    const body = (edge: string): string =>
      'package Dangle {\n' +
      '    part def C {\n' +
      '        state def M {\n' +
      '            state idle;\n' +
      '            state busy;\n' +
      '            transition idle then busy;\n' +
      `            ${edge}\n` +
      '        }\n' +
      '    }\n' +
      '}\n';
    for (const edge of ['first busy then nowhere;', 'transition busy then nowhere;']) {
      const loaded = await loadModelText(body(edge), { fileName: 'dangle.sysml' });
      const only = reachReport(loaded.model!).machines[0];
      expect(only.unsupported.map((u) => u.construct), edge).toEqual([
        'transition-without-endpoints',
      ]);
      expect(only.unsupported[0].detail, edge).toContain('Give it both endpoints.');
      expect(only.exhaustive, edge).toBe(false);
      expect(only.states.unreachable, edge).toEqual([]);
    }
  }, 90_000);

  /*
   * A PAYLOAD, NOT A METACLASS, IS WHAT THE RELATION CANNOT MODEL. This codebase
   * already reads a `Succession` carrying an item as a succession flow
   * (`itemFlowsOf`), so a metaclass test walked one of the two spellings of the
   * same object and published `exhaustive` over it, while two shipped documents
   * said a payload-carrying edge is refused.
   */
  it('a payload turns a succession into an edge the relation refuses', () => {
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('Payload');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const carrying = m.create('Succession', {
      ownerId: sm.id,
      source: [b.id],
      target: [a.id],
      attrs: { payload: 'Cargo' },
    });

    const census = edgeCensus(m, sm.id);
    expect(census.unaccounted.map((r) => r.id)).toEqual([carrying.id]);
    expect(census.unaccounted[0].reason).toContain('models no payload');
    const only = reachReport(m).machines[0];
    expect(only.exhaustive).toBe(false);
    expect(only.transitions.dead).toEqual([]);
    expect(only.deadlocks).toEqual([]);

    // The control: the SAME edge without the payload is walked, so what is
    // refused is the payload and not the spelling.
    const plain = new Model();
    const pf = new ModelFactory(plain);
    const psm = pf.stateDef('Plain');
    const pa = pf.state('a', psm.id);
    const pb = pf.state('b', psm.id);
    pf.transition(pa.id, pb.id, { ownerId: psm.id, trigger: 'go' });
    plain.create('Succession', { ownerId: psm.id, source: [pb.id], target: [pa.id] });
    expect(edgeCensus(plain, psm.id).counts).toMatchObject({ walked: 2, unaccounted: 0 });
    expect(reachReport(plain).machines[0].exhaustive).toBe(true);
  });

  /*
   * THE DOMAIN IS PINNED TO THE METAMODEL, not to a list somebody remembered to
   * update. `Succession` went missing from the step relation in the first place
   * because a metaclass that sequences behaviour was never classified as one, so
   * a metaclass ADDED to this build cannot arrive without someone deciding which
   * side of the line it falls on: this goes red until they do.
   */
  it('every metaclass this build knows that sequences behaviour is in the census domain', () => {
    const sequencing = ALL_METACLASSES.filter((k) => /Transition|Succession/.test(k));
    expect([...CONTROL_EDGE_KINDS].sort()).toEqual([...sequencing].sort());
    // And the relation can never follow an edge the census does not classify:
    // that gap is exactly how an edge escapes both the walk and the refusal.
    for (const k of [...STEP_EDGE_KINDS, ...SUCCESSION_KINDS]) {
      expect(CONTROL_EDGE_KINDS.has(k), k).toBe(true);
    }
  });

  it('an edge with no end in the machine’s states is accounted for, not counted against it', () => {
    // A `do` action's own flow lives under the machine and is not an edge of
    // it: no configuration's stack ever holds an action node, so no step of
    // this relation could traverse it. Accounted for by name rather than
    // filtered away silently.
    const m = new Model();
    const f = new ModelFactory(m);
    const sm = f.stateDef('WithAction');
    const a = f.state('a', sm.id);
    const b = f.state('b', sm.id);
    f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'go' });
    const body = f.action('body', a.id);
    const step1 = f.action('step1', body.id);
    const step2 = f.action('step2', body.id);
    const inner = f.succession(step1.id, step2.id, body.id);

    const census = edgeCensus(m, sm.id);
    expect(census.unaccounted).toEqual([]);
    expect(census.rows.find((r) => r.id === inner.id)!.account).toBe('off-stack');
    expect(reachReport(m).machines[0].exhaustive).toBe(true);
  });
});

/* ═════════ the text of `reach` is composed beside the engine, and the terminal prints it ═════════ */

/**
 * The command in-process with stdout and stderr kept apart (the traps suite's
 * `cli` merges them, and what is asserted here is stdout alone).
 */
async function reachCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  process.stdout.write = ((c: unknown) => (out.push(String(c)), true)) as typeof process.stdout.write;
  process.stderr.write = ((c: unknown) => (err.push(String(c)), true)) as typeof process.stderr.write;
  let code: number;
  try {
    code = await sysproseMain(args);
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
  return { code, stdout: out.join(''), stderr: err.join('') };
}

describe('`reach` prints the lines the composer returns, byte for byte', () => {
  const FIX = 'test/fixtures/verification/models';
  const FIXTURES = [
    'trap-probe',
    'cover-reachable',
    'deadlock-guarded',
    'guard-undetermined',
    'composite-trap',
    'latch',
    'sink',
    'avoiding-sink',
    'trapguard',
    'trapguard-typed',
    'recovery-composite',
    'cycle-behind-violation',
    'modality-line',
    'succession-only',
  ].map((n) => `${FIX}/${n}.sysml`);

  it('prints through main exactly the lines reachLines composes', async () => {
    for (const file of FIXTURES) {
      const loaded = await loadModelText(read(file), { fileName: file, library: 'none' });
      const want = `${textOf(reachLines(reachReport(loaded.model!), { name: file }))}\n`;
      const got = await reachCli(['reach', file, '--no-library']);
      expect(got.stdout, file).toBe(want);
    }
  }, 120_000);

  it('prints the shipped example, whole and scoped, exactly as composed', async () => {
    const file = 'examples/uav-isr.sysml';
    const loaded = await loadModelText(read(file), { fileName: file });
    const whole = await reachCli(['reach', file]);
    expect(whole.stdout).toBe(`${textOf(reachLines(reachReport(loaded.model!), { name: file }))}\n`);
    // Scoped: the `scoped to` line is the one the composer takes from its caller.
    const machine = stateMachinesIn(loaded.model!).find((m) => m.declaredName === 'FlightModes')!;
    const qn = loaded.model!.qualifiedName(machine.id);
    const scoped = await reachCli(['reach', file, '--element', qn]);
    const lines = reachLines(reachReport(loaded.model!, { scopeId: machine.id }), {
      name: file,
      scopeName: qn,
    });
    expect(scoped.stdout).toBe(`${textOf(lines)}\n`);
    expect(lines.filter((l) => l.kind === 'scope').map((l) => l.text)).toEqual([`  scoped to ${qn}`]);
  }, 120_000);

  it('the app’s parse and the terminal’s load give the same lines', async () => {
    // The page parses text and merges the library itself (`applyText`, then the
    // library merge); the terminal goes through `loadModelText`. A report of
    // either must read the same, or "the terminal says" is not what the page
    // shows. Element ids are fresh per load, so lines are compared by what
    // they say and by whether they name an element, not by which.
    const shape = (ls: readonly ReportLine[]) =>
      ls.map((l) => ({ ...l, elementId: l.elementId === null ? null : 'id', rowKey: l.rowKey === null ? null : 'key' }));
    for (const file of [
      'examples/uav-isr.sysml',
      'examples/uav-isr-verification.sysml',
      'examples/vehicle.sysml',
      'examples/views-tour.sysml',
    ]) {
      const text = read(file);
      const terminal = (await loadModelText(text, { fileName: file })).model!;
      const app = parseModel(text).model;
      await preloadFullLibrary();
      loadFullStandardLibrary(app);
      resolveTypeReferences(app);
      resolveConnectorFeatureChains(app);
      const a = reachLines(reachReport(app), { name: file });
      const t = reachLines(reachReport(terminal), { name: file });
      expect(textOf(a), file).toBe(textOf(t));
      expect(shape(a), file).toEqual(shape(t));
    }
  }, 180_000);
});

describe('what a line says about itself', () => {
  const FIX = 'test/fixtures/verification/models';
  /** Every model the suite ships that `reach` has something to say about, with its report. */
  const reports: Array<{ file: string; model: Model; report: ReturnType<typeof reachReport> }> = [];
  beforeAll(async () => {
    const files = [
      ...readdirSync(resolve(process.cwd(), FIX))
        .filter((n) => n.endsWith('.sysml'))
        .map((n) => `${FIX}/${n}`),
      'examples/uav-isr.sysml',
      'examples/vehicle.sysml',
    ];
    for (const file of files) {
      const loaded = await loadModelText(read(file), {
        fileName: file,
        library: file.startsWith('examples/') ? 'full' : 'none',
      });
      if (loaded.model) reports.push({ file, model: loaded.model, report: reachReport(loaded.model) });
    }
  }, 240_000);

  it('covers every fixture with a machine, so the cases below are not vacuous', () => {
    const withMachines = reports.filter((r) => r.report.machines.length > 0);
    expect(withMachines.length).toBeGreaterThanOrEqual(15);
    expect(reports.some((r) => r.report.machines.some((m) => m.suppressed))).toBe(true);
    expect(reports.some((r) => r.report.machines.some((m) => m.trapCensus.refusedByGate !== null))).toBe(true);
  });

  it('tags withholding lines by kind: a machine block withholds exactly when its walk was not whole and exact', () => {
    for (const { file, report } of reports) {
      report.machines.forEach((m, i) => {
        const lines = reachMachineLines(m, i + 1);
        const withholds = lines.some((l) => l.withholds);
        const gate = !(m.exhaustive && m.exactness.walkIsExact);
        expect(withholds, `${file} :: ${m.machine.qualifiedName}`).toBe(gate);
      });
    }
  });

  it('each kind carries its own withholding flag, element and code', () => {
    // The page reads `withholds`, `elementId` and `code` off the line and not off
    // the wording, so each is pinned per kind against the report's own data. A
    // machine-level check cannot do it: one withholding line hides another.
    const ALWAYS = new Set(['not-explored', 'undecided', 'withheld', 'trap-refused', 'suppressed']);
    const seen = new Set<string>();
    for (const { file, report } of reports) {
      for (const m of report.machines) {
        const at = `${file} :: ${m.machine.qualifiedName}`;
        const id = m.machine.id;
        const lines = reachMachineLines(m, 1);
        for (const l of lines) {
          seen.add(l.kind);
          expect(l.withholds, `${at}: ${l.kind}`).toBe(
            ALWAYS.has(l.kind) || (l.kind === 'counts' && m.suppressed),
          );
        }
        const of = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => [l.elementId, l.code]);
        const gate = m.trapCensus.refusedByGate !== null;
        const expected: Record<string, Array<[string, string | null]>> = {
          machine: [[id, null]],
          figures: [[id, null]],
          counts: [[id, null]],
          'not-explored': m.unsupported.map((): [string, null] => [id, null]),
          'start-note': m.startNote === undefined ? [] : [[id, null]],
          'send-note': m.sendNote === undefined ? [] : [[id, null]],
          undecided: m.undeterminedGuards.map((g): [string, string] => [g.transition.id, GUARD_UNDETERMINED_CODE]),
          unreachable: m.states.unreachable.map((s): [string, string] => [s.id, UNREACHABLE_STATE_CODE]),
          dead: m.transitions.dead.map((t): [string, string] => [t.id, DEAD_TRANSITION_CODE]),
          'no-way-out': m.deadlocks.map((d): [string, string] => [d.leaf.id, DEADLOCK_CODE]),
          // A withheld no-way-out row names its leaf; a withheld livelock, the
          // first state of its cycle — in the order the block prints them.
          withheld: [
            ...m.deadlocksWithheld.map((d): [string, null] => [d.leaf.id, null]),
            ...m.livelocksWithheld.map((l): [string, null] => [l.states[0].id, null]),
          ],
          trap: m.traps.map((t): [string, string] => [t.entry[0].id, UNRECOVERABLE_MODE_CODE]),
          'trap-refused': gate ? [[id, null]] : [],
          livelock: m.livelocks.map((l): [string, string] => [l.states[0].id, COMPLETION_LIVELOCK_CODE]),
          // The event-completeness reading: one line per machine that names a trigger, no code, never withheld.
          events: m.eventCompleteness === null ? [] : [[id, null]],
          choice: m.nondeterminism.map((n): [string, string] => [n.state.id, NONDETERMINISTIC_CHOICE_CODE]),
          suppressed: m.suppressed ? [[id, null]] : [],
        };
        for (const [kind, rows] of Object.entries(expected)) {
          expect(of(kind), `${at}: ${kind}`).toEqual(rows);
        }
        // No kind outside the table: a new one has to be given its row here.
        expect(lines.every((l) => l.kind in expected), at).toBe(true);
      }
      // The head and the tail say nothing is withheld, whatever the machines did,
      // and a diagnostic names the code and element of the diagnostic.
      const ds = reachLines(report, { name: file }).filter((l) => l.block === 0);
      expect(ds.some((l) => l.withholds), file).toBe(false);
      expect(
        ds.filter((l) => l.kind === 'diagnostic').map((l) => [l.code, l.elementId]),
        file,
      ).toEqual(report.diagnostics.map((d) => [d.code, d.elementId ?? null]));
    }
    // The corpus reaches every machine-block kind but the unsupported-construct
    // one (no shipped fixture parses to it; the test after this one builds it),
    // so none of the rows above is vacuous.
    expect(
      [...seen].filter((k) => k !== 'not-explored' && k !== 'send-note').sort(),
      'a kind has no case in the corpus',
    ).toEqual(
      [
        'choice',
        'counts',
        'dead',
        'events',
        'figures',
        'livelock',
        'machine',
        'no-way-out',
        'start-note',
        'suppressed',
        'trap',
        'trap-refused',
        'unreachable',
        'undecided',
        'withheld',
      ].sort(),
    );
  });

  it('prints a construct the walk does not explore as a withheld line naming the machine', () => {
    // No corpus model parses to an unsupported construct, so the one kind the
    // table above cannot reach is pinned here, on a parallel machine.
    const model = new Model();
    const f = new ModelFactory(model);
    const par = model.create('StateDefinition', { declaredName: 'Par', attrs: { parallel: true } });
    f.attribute('n', par.id, { type: 'Integer', value: 0 });
    // two regions coupled through `n` (one writes it, the other reads it): more than four coupled regions: the one parallel shape still refused here
    ['r1', 'r2', 'r3', 'r4', 'r5'].forEach((r, i) => {
      const region = f.state(r, par.id);
      const a = f.state(`${r}a`, region.id);
      const b = f.state(`${r}b`, region.id);
      f.transition(a.id, b.id, { ownerId: region.id, trigger: 't', ...(i === 0 ? { effect: 'n = 1' } : { guard: 'n == 1' }) });
    });
    const m = reachReport(model, { scopeId: par.id }).machines[0];
    const lines = reachMachineLines(m, 1).filter((l) => l.kind === 'not-explored');
    expect(m.unsupported.length).toBeGreaterThan(0);
    expect(lines.map((l) => l.text)).toEqual(
      m.unsupported.map((u) => `    not explored: ${u.construct} — ${u.detail}`),
    );
    for (const l of lines) {
      expect(l.withholds).toBe(true);
      expect(l.elementId).toBe(m.machine.id);
      expect(l.code).toBeNull();
    }
  });

  it('prints the dwell refusal for a machine only a factory can build', () => {
    // `accept after(n)` is a parse error, so no `.sysml` file reaches this
    // branch and neither the CLI tests nor the before/after run did. The
    // sentence is pinned here through the line that prints it.
    const model = new Model();
    const f = new ModelFactory(model);
    const sm = f.stateDef('Dwells');
    const standby = f.state('standby', sm.id);
    const failsafe = f.state('failsafe', sm.id);
    const hold = f.state('failsafeHold', sm.id);
    f.transition(standby.id, failsafe.id, { ownerId: sm.id });
    f.transition(failsafe.id, hold.id, { ownerId: sm.id, trigger: 'after(5)' });
    f.transition(failsafe.id, standby.id, { ownerId: sm.id, trigger: 'after(60)' });
    f.transition(hold.id, failsafe.id, { ownerId: sm.id, trigger: 'after(5)' });
    const m = reachReport(model).machines[0];
    expect(m.trapCensus.refusedByGate).toBe('time');
    const refused = reachMachineLines(m, 1).filter((l) => l.kind === 'trap-refused');
    expect(refused).toHaveLength(1);
    expect(refused[0].text).toBe(`    ${TRAP_REFUSAL_SENTENCE.time}; ${DWELL_SENTENCE}`);
    expect(refused[0].withholds).toBe(true);
    expect(refused[0].elementId).toBe(sm.id);
    expect(refused[0].code).toBeNull();
  });

  it('names only catalogued codes', () => {
    for (const { file, model, report } of reports) {
      for (const l of reachLines(report, { name: file })) {
        if (l.code !== null) expect(isKnownCode(l.code), `${file}: ${l.kind} names ${l.code}`).toBe(true);
        // A line that names an element names one this model has.
        if (l.elementId !== null) expect(model.get(l.elementId), `${file}: ${l.text}`).toBeDefined();
      }
    }
  });

  it('a suppressed machine never prints 0 dead', () => {
    let seen = 0;
    for (const { file, report } of reports) {
      for (const m of report.machines.filter((x) => x.suppressed)) {
        seen++;
        const lines = reachMachineLines(m, 1);
        const counts = lines.find((l) => l.kind === 'counts')!;
        expect(counts.text, `${file} :: ${m.machine.qualifiedName}`).toContain('dead withheld');
        expect(counts.text).not.toMatch(/\b\d+ dead\b/);
        expect(counts.withholds).toBe(true);
        expect(lines.some((l) => l.kind === 'dead')).toBe(false);
      }
    }
    expect(seen, 'no suppressed machine in the corpus').toBeGreaterThan(0);
  });

  it('row keys sit on exactly the no-way-out, choice and undecided lines', () => {
    const keyed = new Set(['no-way-out', 'choice', 'undecided']);
    const seen = new Set<string>();
    for (const { file, report } of reports) {
      for (const l of reachLines(report, { name: file })) {
        expect(l.rowKey !== null, `${file}: ${l.kind} \`${l.text.trim()}\``).toBe(keyed.has(l.kind));
        if (l.rowKey !== null) seen.add(l.kind);
      }
      for (const m of report.machines) {
        for (const d of m.deadlocks) {
          expect(reachMachineLines(m, 1).filter((l) => l.rowKey === rowKeyOf('deadlock', d.leaf.id))).toHaveLength(1);
        }
        for (const n of m.nondeterminism) {
          expect(
            reachMachineLines(m, 1).filter((l) => l.rowKey === rowKeyOf('choice', n.state.id, n.event)),
          ).toHaveLength(1);
        }
        for (const g of m.undeterminedGuards) {
          expect(reachMachineLines(m, 1).filter((l) => l.rowKey === rowKeyOf('guard', g.transition.id))).toHaveLength(1);
        }
      }
    }
    // The corpus holds all three, so none of the equivalences above is vacuous.
    expect([...seen].sort()).toEqual(['choice', 'no-way-out', 'undecided']);
    expect(rowKeyOf('deadlock', 'x')).toBe('dl:x');
    expect(rowKeyOf('choice', 'x', 'e')).toBe('nd:x|e');
    expect(rowKeyOf('choice', 'x', '')).toBe('nd:x|');
    expect(rowKeyOf('guard', 'x')).toBe('ug:x');
  });

  it('numbers its blocks: 0 for the head and the tail, one per machine in order between them', () => {
    for (const { file, report } of reports) {
      const lines = reachLines(report, { name: file });
      // The runs of equal block numbers, in order: head, machine 1..M, tail.
      const runs = lines.map((l) => l.block).filter((b, i, all) => i === 0 || b !== all[i - 1]);
      const M = report.machines.length;
      expect(runs, file).toEqual(M === 0 ? [0] : [0, ...report.machines.map((_, i) => i + 1), 0]);
      expect(lines[0].kind).toBe('head');
    }
  });
});

/* ═══════════ the region view, on the nested `state def` the walk and the interpreter stop at ═══════════ */

describe('`machineRegion` draws the nested-definition boundary where the old readers did', () => {
  const load = async (text: string): Promise<Model> =>
    (await loadModelText(text, { fileName: 'region.sysml', library: 'none' })).model!;
  const at = (m: Model, qn: string): ElementId => m.all().find((e) => m.qualifiedName(e.id) === qn)!.id;
  const names = (m: Model, list: readonly { id: ElementId }[]) => list.map((e) => m.get(e.id)!.declaredName);

  it('keeps the nested definition in the list, stops below it, and starts the walk at the outer machine\'s own first state', async () => {
    // `Inner` is declared BEFORE `a`: the start of `Outer` is `a`, not `Inner::x`.
    const m = await load(NEST3_FIRST);
    const outer = at(m, 'Nest3::Outer');
    const region = machineRegion(m, outer);
    expect(names(m, region.descendants)).toEqual(['Inner', 'a', 'b', 'ab']);
    expect(names(m, regionDescendants(m, outer))).toEqual(['Inner', 'a', 'b', 'ab']);
    expect(names(m, region.transitions)).toEqual(['ab']);
    expect(names(m, regionTransitions(m, outer))).toEqual(['ab']);
    expect([...region.nodes].map((id) => m.get(id)!.declaredName).sort()).toEqual(['Outer', 'a', 'ab', 'b']);
    expect(m.get(initialSubstate(m, outer)!)!.declaredName).toBe('a');
    // The nested definition is no node of Outer's region and its states are held by no one in it.
    expect(isRegionNode(m, outer, at(m, 'Nest3::Outer::Inner'))).toBe(false);
    expect(isRegionNode(m, outer, at(m, 'Nest3::Outer::Inner::x'))).toBe(false);
    expect(hierarchyPath(m, outer, at(m, 'Nest3::Outer::Inner::x'))).toBeNull();
    expect(hierarchyPath(m, outer, at(m, 'Nest3::Outer::b'))).toEqual([at(m, 'Nest3::Outer::b')]);
    // And it is a region of its own.
    const inner = machineRegion(m, at(m, 'Nest3::Outer::Inner'));
    expect(names(m, inner.descendants)).toEqual(['x', 'y', 'xy']);
    expect(m.get(initialSubstate(m, inner.root)!)!.declaredName).toBe('x');
    expect(isRegionNode(m, inner.root, at(m, 'Nest3::Outer::a'))).toBe(false);
  });

  it('reads a step into the nested definition as a step across the boundary, in the same lists', async () => {
    const m = await load(NEST2_INTO);
    const outer = at(m, 'Nest2::Outer');
    const edge = m.all().find((e) => e.declaredName === 'ax')!;
    expect(names(m, machineRegion(m, outer).transitions)).toEqual(['ax']);
    expect(isRegionNode(m, outer, edge.source![0])).toBe(true);
    expect(isRegionNode(m, outer, edge.target![0])).toBe(false);
  });
});

describe('the initial state named by the entry succession (SysML v2 §7.18.2)', () => {
  // `entry; then off;` — the spec indicates the initial state "by a succession from the entry action
  // to that state usage". Before PS2 the `then` was a parse error (`parse/dangling-then`) and the
  // walk opened at the first state written.
  const ON_OFF1 = `package P {
    state def OnOff1 {
        entry;
        then off;

        state off;
        state on;

        transition off_on first off then on;
        transition on_off first on then off;
    }
  }`;

  it('walks the §7.18.3 example OnOff1 clean, the entry succession accounted as its opening', () => {
    const { model, diagnostics } = parseModel(ON_OFF1);
    expect(diagnostics).toEqual([]);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    const r = reachReport(model, { scopeId: machine.id });
    expect(r.machines).toHaveLength(1);
    expect(r.machines[0].exhaustive).toBe(true);
    expect(r.machines[0].unsupported).toEqual([]);
    const census = edgeCensus(model, machine.id);
    expect(census.unaccounted).toEqual([]);
    const opening = census.rows.filter((row) => row.account === 'opening');
    expect(opening.map((row) => row.eClass)).toEqual(['Succession']);
    expect(walkableTransitions(model, machine.id).map((t) => t.declaredName)).toEqual(['off_on', 'on_off']);
  });

  it('opens where the entry succession says, not at the first state written', () => {
    const { model, diagnostics } = parseModel(`package P {
      state def M {
        entry; then b;
        state a;
        state b;
        transition first a accept go then b;
      }
    }`);
    expect(diagnostics).toEqual([]);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    const r = reachReport(model, { scopeId: machine.id });
    const only = r.machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name)).toEqual(['a']);
    // The simulator reads the same start.
    const run = runStateMachine(model, machine.id, []);
    expect(model.get(run.visited[0])!.declaredName).toBe('b');
  });

  it('reads a named entry action and the long `first` spelling the same way', () => {
    const { model, diagnostics } = parseModel(`package P {
      state def M {
        entry action init;
        first init then b;
        state a;
        state b;
        transition first a accept go then b;
      }
    }`);
    expect(diagnostics).toEqual([]);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    const only = reachReport(model, { scopeId: machine.id }).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name)).toEqual(['a']);
  });

  it('opens a composite substate where its own entry succession says', () => {
    const { model, diagnostics } = parseModel(`package P {
      state def M {
        state idle;
        state busy {
          entry; then y;
          state x;
          state y;
          transition first x accept tick then y;
        }
        transition first idle accept go then busy;
      }
    }`);
    expect(diagnostics).toEqual([]);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    const only = reachReport(model, { scopeId: machine.id }).machines[0];
    expect(only.exhaustive).toBe(true);
    expect(only.states.unreachable.map((s) => s.name)).toEqual(['x']);
    expect(edgeCensus(model, machine.id).unaccounted).toEqual([]);
  });

  it('refuses a machine whose entry action names two successors — no start is guessed', () => {
    const { model } = parseModel(`package P {
      state def M {
        entry; then a; then b;
        state a;
        state b;
        transition first a accept go then b;
      }
    }`);
    const machine = model.all().find((el) => el.eClass === 'StateDefinition')!;
    const only = reachReport(model, { scopeId: machine.id }).machines[0];
    expect(only.exhaustive).toBe(false);
    // One refusal per entry successor: neither is read as the start.
    expect(only.unsupported.map((u) => u.construct)).toEqual(['edge-not-walked', 'edge-not-walked']);
    expect(only.states.unreachable).toEqual([]);
  });

  /** The machine `P::M` of `src`: its reach row and a simulator run with no events. */
  function machineM(src: string) {
    const { model } = parseModel(src);
    const m = model.all().find((el) => model.qualifiedName(el.id) === 'P::M')!;
    return { model, row: reachReport(model, { scopeId: m.id }).machines[0], run: runStateMachine(model, m.id, []) };
  }

  it('refuses, and does not start, a machine whose entry succession leads into something that is not a state', () => {
    // Review finding 1: the edge was filed `off-stack`, the walk opened at `a` and published `c` unreachable
    // (an absence pattern over `c` then PASSED); the simulator opened at `a` as well.
    const { row, run } = machineM(`package P { state def M {
      entry; then q; action q; state a; transition tz first a accept zz then a; state c; } }`);
    expect(row.exhaustive).toBe(false);
    expect(row.unsupported.map((u) => u.construct)).toEqual(['edge-not-walked']);
    expect(row.states.unreachable).toEqual([]);
    expect(run.visited).toEqual([]);
    expect(run.complete).toBe(false);
    expect(run.unopened).toContain('does not start');
  });

  it('refuses the same edge when the machine reads it through its general', () => {
    const { row, run } = machineM(`package P {
      state def G { entry; then q; action q; state a; state c; }
      state def M :> G { transition t2 first a accept yy then c; } }`);
    expect(row.exhaustive).toBe(false);
    expect(row.unsupported.map((u) => u.construct)).toEqual(['edge-not-walked']);
    expect(run.visited).toEqual([]);
  });

  it('does not start the simulator at the first state when the entry succession is not read', () => {
    // Review finding 2: nested target, two entry actions — the explorer refused, the simulator opened at `a`.
    for (const body of [
      'entry; then b::b2; state a; transition tz first a accept zz then a; state b { state b1; state b2; }',
      'entry; then c; entry; then b; state a; transition tz first a accept zz then a; state b; state c;',
    ]) {
      const { row, run } = machineM(`package P { state def M { ${body} } }`);
      expect(row.exhaustive, body).toBe(false);
      expect(run.visited, body).toEqual([]);
      expect(run.unopened, body).toBeDefined();
    }
  });

  it('keeps what a do action holds out of the machine: no state of it is reported or started in', () => {
    // Review finding 3: `z` was published unreachable and the flat simulator path opened at `P::M::d::z`.
    const { model, row, run } = machineM(`package P { state def M {
      do action d { state z; } state a; state b; transition t first a accept g then b; } }`);
    expect(row.exhaustive).toBe(true);
    expect(row.states.unreachable).toEqual([]);
    expect(row.states.reachable.map((s) => s.name)).toEqual(['a', 'b']);
    expect(model.qualifiedName(run.visited[0])).toBe('P::M::a');
  });
});

describe('event completeness is a reading: one info line, never a finding', () => {
  const run = async (src: string, name: string): Promise<any> => {
    const { model } = await loadModelText(src, { fileName: 'ec.sysml' });
    const r = reachReport(model!);
    return r.machines.find((m: any) => m.machine.name === name)!;
  };
  const src = `package P { item def go; item def stop; item def ping;
    state def M { entry; then idle; state idle; state busy;
      transition t1 first idle accept go then busy;
      transition t2 first busy accept stop then idle; } }`;

  it('names the states that ignore an alphabet event, on one line, with no code and no withholding', async () => {
    const m = await run(src, 'M');
    expect(m.eventCompleteness.alphabet).toEqual(['go', 'stop']);
    expect(m.eventCompleteness.states.map((s: any) => [s.state.name, s.ignored])).toEqual([
      ['idle', ['stop']],
      ['busy', ['go']],
    ]);
    const lines = reachMachineLines(m, 1).filter((l) => l.kind === 'events');
    expect(lines).toHaveLength(1);
    expect(lines[0].code).toBeNull();
    expect(lines[0].withholds).toBe(false);
    expect(lines[0].text).toContain('2 of 2 reachable state(s) ignore');
    expect(lines[0].text).toContain('a reading, not a defect');
    // No verdict moves: the machine is as exhaustive and as clean as it was.
    expect(m.exhaustive).toBe(true);
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
  });

  it('an enclosing state accepting the event counts for its substates', async () => {
    const m = await run(
      `package P { item def go; item def stop; state def M { entry; then top;
        state top { entry; then a; state a; state b; transition x first a accept go then b; }
        state off; transition off1 first top accept stop then off; transition off2 first off accept go then top; } }`,
      'M',
    );
    const ig = Object.fromEntries(m.eventCompleteness.states.map((s: any) => [s.state.name, s.ignored]));
    expect(ig.a).toBeUndefined(); // go by x, stop by the enclosing top
    expect(ig.b).toEqual(['go']);
    expect(ig.off).toEqual(['stop']);
  });

  it('a machine that names no trigger has no reading; a complete machine says so', async () => {
    const none = await run(`package P { state def M { entry; then a; state a; state b; transition t first a then b; } }`, 'M');
    expect(none.eventCompleteness).toBeNull();
    const complete = await run(`package P { item def go; state def M { entry; then a; state a; transition t first a accept go then a; } }`, 'M');
    expect(complete.eventCompleteness.states).toEqual([]);
    expect(reachMachineLines(complete, 1).find((l) => l.kind === 'events')!.text).toContain('every one of the 1 event(s) is accepted');
  });

  it('states inside parallel regions are not read (a sibling region may take the event)', async () => {
    const m = await run(
      `package P { item def e1; item def e2; state def M { entry; then run; state run parallel {
        state r1 { entry; then a1; state a1; state a2; transition x first a1 accept e1 then a2; }
        state r2 { entry; then b1; state b1; state b2; transition y first b1 accept e2 then b2; } } } }`,
      'M',
    );
    expect(m.eventCompleteness === null || m.eventCompleteness.states.length === 0).toBe(true);
  });

  it('parallel regions: an event is unhandled where no active state of any region accepts it', async () => {
    // Each region loops on its own event, so each event is always accepted by some region: complete.
    const complete = await run(
      `package P { item def e1; item def e2; state def M { entry; then run; state run parallel {
        state r1 { entry; then a1; state a1; transition x first a1 accept e1 then a1; }
        state r2 { entry; then b1; state b1; transition y first b1 accept e2 then b1; } } } }`,
      'M',
    );
    expect(complete.eventCompleteness.parallel.configs).toEqual([]);
    expect(complete.eventCompleteness.parallel.configsRead).toBeGreaterThan(0);
    expect(reachMachineLines(complete, 1).find((l: any) => l.kind === 'events')!.text).toContain('every event is accepted by some active state');
    // e3 is declared (by a transition in a third region state that is never active together) and handled by neither region.
    const gap = await run(
      `package P { item def e1; item def e2; item def e3; state def M { entry; then run; state run parallel {
        state r1 { entry; then a1; state a1; state a2; transition x first a1 accept e1 then a2; transition z first a2 accept e3 then a1; }
        state r2 { entry; then b1; state b1; transition y first b1 accept e2 then b1; } } } }`,
      'M',
    );
    const rows = gap.eventCompleteness.parallel.configs.map((c: any) => [c.leaves.map((l: any) => l.name).sort(), c.ignored]);
    expect(rows).toContainEqual([['a1', 'b1'], ['e3']]);
    expect(rows).toContainEqual([['a2', 'b1'], ['e1']]);
    expect(rows.some((r: any) => r[0].includes('a2') && r[1].includes('e3'))).toBe(false);
    const text = reachMachineLines(gap, 1).find((l: any) => l.kind === 'events')!.text;
    expect(text).toContain('unhandled by every active state');
    expect(text).toContain('a reading, not a defect');
  });
});

describe('reach and check-behaviour read a machine in each instance that redefines what its guards read', () => {
  const text = (inst: string, bound = 'default') => `package P {
    part def D { attribute speed ${bound} 5; state def M { entry; then a; state a; state b; transition a accept go if speed > 3 then b; } }
    ${inst}
  }`;
  const loadP = async (t: string) => (await loadModelText(t, { fileName: 'inst.sysml', library: 'none' })).model!;
  const rows = (r: ReturnType<typeof reachReport>) => r.diagnostics.map((d) => `${d.code}|${d.message}`);

  it('an instance whose value disables the guard gets its own unreachable, dead and no-way-out rows, named for it', async () => {
    const model = await loadP(text('part d1 : D { attribute :>> speed = 1; }'));
    const r = reachReport(model);
    expect(r.machines.map((m) => m.instance?.qualifiedName ?? '-')).toEqual(['-', 'P::d1']);
    expect(rows(r).filter((x) => x.includes('in `P::d1`'))).toEqual([
      expect.stringMatching(/^verification\/unreachable-state\|in `P::d1`: state `P::D::M::b`/),
      expect.stringMatching(/^verification\/dead-transition\|in `P::d1`: /),
      expect.stringMatching(/^verification\/deadlock\|in `P::d1`: state `P::D::M::a`/),
    ]);
    // The definition's own walk stands as before: b is entered over its default.
    expect(r.machines[0]!.states.unreachable).toEqual([]);
  });

  it('an instance whose walk publishes the same rows adds no walk', async () => {
    const r = reachReport(await loadP(text('part d1 : D { attribute :>> speed = 9; }')));
    expect(r.machines.length).toBe(1);
  });

  it('a specialising definition and a nested instance are read in their own context too', async () => {
    const r = reachReport(await loadP(text('part def D2 :> D { attribute :>> speed default 1; } part sys { part d1 : D { attribute :>> speed = 2; } }')));
    expect(r.machines.map((m) => m.instance?.qualifiedName ?? '-')).toEqual(['-', 'P::D2', 'P::sys::d1']);
  });

  it('a redefinition of a value bound with `=` is not walked, and says so', async () => {
    const r = reachReport(await loadP(text('part d1 : D { attribute :>> speed = 1; }', '=')));
    expect(r.machines.length).toBe(1);
    expect(rows(r)).toContainEqual(expect.stringMatching(/^verification\/behaviour-unsupported-construct\|`P::D::M` is not explored in `P::d1`: /));
  });

  it('check-behaviour adds a row for the instance where its verdict differs', async () => {
    const model = await loadP(text('part d1 : D { attribute :>> speed = 1; }'));
    const m = model.all().find((e) => e.declaredName === 'M')!;
    const r = behaviourReport(model, { machineId: m.id, pattern: 'pattern=absence, scope=globally, p=state b' });
    expect(r.properties.map((p) => `${p.machine.qualifiedName}:${p.claim}`)).toEqual(['P::D::M:fail', 'P::D::M in P::d1:pass']);
  });
});

describe('a guard that is not a Boolean is undetermined, never false (SysML v2 Part 1 §7.18.2)', () => {
  const PROBE = 'scripts/todo-dashboard/probes/cov-sm-nonbool-guard.sysml';
  it('`if 3` withholds the dead and unreachable claims and names the guard', async () => {
    const loaded = await loadModelText(read(PROBE), { fileName: PROBE });
    const m = reachReport(loaded.model!).machines.find((x) => x.machine.qualifiedName === 'ProbeSmGuard::M')!;
    expect(m.undeterminedGuards.map((g) => g.guard)).toContain('3');
    expect(m.states.unreachable).toEqual([]);
    expect(m.transitions.dead).toEqual([]);
  }, 90_000);
});

describe('reach says when a machine names no initial state (SysML v2 §7.18.2)', () => {
  const noteOf = async (body: string) => {
    const { model } = await loadModelText(`package P {\nitem def Go;\n${body}\n}`);
    return reachReport(model!).machines.find((m) => m.machine.name === 'M')!;
  };
  it('no entry succession: a start note on the machine, in the text lines, and no validation finding', async () => {
    const src = 'state def M { state a; state b; transition t first a accept Go then b; }';
    const m = await noteOf(src);
    expect(m.startNote).toContain('no entry succession');
    expect(m.startNote).toContain('first state declared ("a")');
    const { report } = await loadModelText(`package P {\nitem def Go;\n${src}\n}`);
    expect(report.diagnostics.filter((d) => d.code?.includes('no-entry'))).toEqual([]);
  }, 90_000);
  it('an entry succession: no note', async () => {
    const m = await noteOf('state def M { entry; then a; state a; state b; transition t first a accept Go then b; }');
    expect(m.startNote).toBeUndefined();
  }, 90_000);
});

describe('reach says that a send in a state action is not delivered by the walk (SysML v2 §7.17.7, §7.18.2)', () => {
  const reportOf = async (body: string) => {
    const { model } = await loadModelText(`package P {\nitem def Go;\nport def GP { inout item g : Go; }\n${body}\n}`);
    return reachReport(model!);
  };
  it('an entry send: a sends note on the machine and a `send-note` line, and the absence rows stand', async () => {
    const r = await reportOf(
      'part def M { port p : GP; exhibit state s { entry; then idle; state idle { entry action { send Go via p; } } ' +
        'transition idle accept Go via p then busy; state busy; } }',
    );
    const m = r.machines.find((x) => x.machine.name === 's')!;
    expect(m.sendNote).toContain('1 send action(s) in state behaviour (entry of "idle")');
    expect(m.sendNote).toContain('open environment');
    expect(reachLines(r, { name: 'send.sysml' }).filter((l) => l.kind === 'send-note')).toHaveLength(1);
    expect(m.states.unreachable).toEqual([]);
  }, 90_000);
  it('no send in a state action: no note', async () => {
    const r = await reportOf('part def M { port p : GP; exhibit state s { entry; then idle; state idle; transition idle accept Go via p then busy; state busy; } }');
    expect(r.machines.find((x) => x.machine.name === 's')!.sendNote).toBeUndefined();
  }, 90_000);
});
