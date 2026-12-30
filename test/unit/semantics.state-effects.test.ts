/**
 * State effects written in the text (SysML v2 §7.18.2-7.18.3): `entry|do|exit assign x := e;` and a transition's
 * `do assign x := e`. They read to the model the long form reads to, the interpreter applies them (exit, then the
 * transition's effect, then entry), the explorer agrees with the interpreter configuration by configuration, and an
 * effect this evaluator cannot apply refuses the run and the walk with a stated reason.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadModelText } from '@text/load';
import { serializeElement } from '@text/serializer';
import { executeBehavior, runStateMachine } from '../../src/semantics/execute';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { exploreMachine, reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { MAX_COMPLETION, activeLeavesOf, seedStore, type MachineConfig, type StepInput } from '../../src/semantics/mc/config';
import { advanceConfig, candidatesOf, openConfig } from '../../src/semantics/mc/parallel';

const find = (m: any, n: string): any => m.all().find((e: any) => m.qualifiedName(e.id) === n);
const load = async (src: string): Promise<any> => loadModelText(src, { fileName: 'se.sysml' });
const errors = (r: any): any[] => r.diagnostics.filter((d: any) => d.severity === 'error');

const MACHINE =
  'package P { attribute x : Integer = 0; item def E; item def F; state def M { entry; then s; ' +
  'state s { entry assign x := 1; exit assign x := x * 2; } ' +
  'state t { entry assign x := x * 3; do assign x := x + 1; } ' +
  'transition tr first s accept E do assign x := x + 5 then t; ' +
  'transition back first t accept F then s; } }';

/** The second driver (the explorer's own relation), first enabled choice, as the interpreter takes it. */
function drive(model: any, machineId: string, events: string[]): { leaves: string[]; store: Record<string, unknown> } {
  const COMPLETION: StepInput = { kind: 'completion' };
  const seeded = new Map<string, unknown>();
  seedStore(model, model.get(machineId), seeded);
  let cfg: MachineConfig = openConfig(model, machineId, { store: seeded }).config;
  const chase = (): void => {
    for (let k = 0; k < MAX_COMPLETION; k++) {
      const en = candidatesOf(model, cfg, COMPLETION).enabled;
      if (en.length === 0) return;
      cfg = advanceConfig(model, cfg, en[0]).config;
    }
  };
  chase();
  for (const ev of events) {
    const en = candidatesOf(model, cfg, { kind: 'trigger', trigger: ev }).enabled;
    if (en.length > 0) {
      cfg = advanceConfig(model, cfg, en[0]).config;
      chase();
    }
  }
  return { leaves: activeLeavesOf(cfg).map((s) => model.qualifiedName(s)), store: Object.fromEntries(cfg.store) };
}

describe('reading', () => {
  it('`entry assign` and `exit assign` read as the long form reads, and a transition `do assign` as the effect text', async () => {
    const l = await load(MACHINE);
    expect(errors(l.report)).toEqual([]);
    const entry = l.model.children(find(l.model, 'P::M::s').id).find((e: any) => e.attrs.stateSubaction === 'entry');
    expect(entry.declaredName).toBeUndefined();
    const kids = l.model.children(entry.id);
    expect(kids.map((k: any) => [k.eClass, k.declaredName, k.attrs.value])).toEqual([['AssignmentActionUsage', 'x', 1]]);
    expect(find(l.model, 'P::M::tr').attrs.effect).toBe('x = x + 5');
  });
  it('round-trips to an equal model', async () => {
    const l = await load(MACHINE);
    const out = serializeElement(l.model, find(l.model, 'P').id);
    expect(out).toContain('entry assign x := 1;');
    expect(out).toContain('exit assign x := x * 2;');
    expect(out).toContain('do assign x := x + 5 then t;');
    const again = await load(out);
    expect(errors(again.report)).toEqual([]);
    expect(serializeElement(again.model, find(again.model, 'P').id)).toBe(out);
    const shape = (m: any): unknown[] => m.all().filter((e: any) => !e.attrs.isLibrary).map((e: any) => [m.qualifiedName(e.id), e.eClass, e.attrs]);
    expect(shape(again.model)).toEqual(shape(l.model));
  });
  it('`do action eff`, guards, delays and `state off; accept E then on;` still read', async () => {
    const src =
      'package P { attribute n : Integer = 0; item def E; state def M { entry; then s; state s; state t; ' +
      'transition a first s accept E if n < 0 do action eff then t; transition b first t accept after 5[min] then s; ' +
      'state off; accept E then on; state on; calc c { if n then 1 else 2 } } }';
    const l = await load(src);
    expect(errors(l.report)).toEqual([]);
    expect(find(l.model, 'P::M::a').attrs).toMatchObject({ trigger: 'E', guard: 'n < 0', effect: 'eff' });
    expect(find(l.model, 'P::M::b').attrs.timeTrigger).toBe('5[min]');
  });
  it('the target-transition shorthand takes `do assign` too', async () => {
    const src = 'package P { attribute n : Integer = 0; item def E; state def M { entry; then off; state off; accept E do assign n := 2 then on; state on; } }';
    const l = await load(src);
    expect(errors(l.report)).toEqual([]);
    expect(l.model.all().find((e: any) => e.eClass === 'TransitionUsage' && !e.attrs.isLibrary).attrs.effect).toBe('n = 2');
  });
  it('`entry send E to p` stays refused; a send as a transition effect is read (user decision 2026-12-23)', async () => {
    const l = await load('package P { state def M { entry send E to p; state s; } }');
    expect(l.report.diagnostics.map((d: any) => d.code)).toContain('mapper/state-form-unread');
    // The committed probe: the transition is there, owns its send, and the machine is walked whole.
    const probe = await load(readFileSync(resolve(process.cwd(), 'scripts/todo-dashboard/probes/cov-sm-send-effect.sysml'), 'utf8'));
    expect(probe.report.diagnostics.map((d: any) => d.code)).toEqual([]);
    const [t] = probe.model.all().filter((e: any) => e.eClass === 'TransitionUsage' && !e.attrs.isLibrary);
    expect(probe.model.children(t.id).map((c: any) => [c.eClass, c.declaredName, c.attrs.via])).toEqual([['SendActionUsage', 'Sig', 'p']]);
    const { machines } = reachReport(probe.model);
    expect(machines.map((x: any) => x.unsupported)).toEqual([[]]);

    // A MIXED machine — one readable edge and one transition the mapper refused — is refused WHOLE by the marker the
    // mapper sets on the element that owned the refused statement: the graph is missing that edge, so an absence claim
    // over the rest can be false. Measured before the gate: `1 walked to exhaustion`, `2 of 3 state(s) reachable`,
    // `unreachable P::Dev::m::c`, a deadlock on `b` — the reading this pins away.
    const mixed = await load(
      'package P { item def Go; item def Sig; port def Pt { out item s : Sig; } part def Dev { port p : Pt; ' +
        'state m { entry; then a; state a; state b; state c; transition t1 first a accept Go then b; ' +
        'transition t2 first b accept when a.x > 5 via p then c; } } }',
    );
    const walked = reachReport(mixed.model);
    expect(walked.machines.length).toBe(1);
    expect(walked.machines[0].exhaustive).toBe(false);
    expect(walked.machines[0].states.unreachable).toEqual([]);
    expect(walked.machines[0].transitions.dead).toEqual([]);
    const notExplored = walked.diagnostics.filter((d) => d.code === 'verification/behaviour-unsupported-construct');
    expect(notExplored).toHaveLength(1);
    expect(notExplored[0].message).toMatch(/refused at load/);
    expect(runStateMachine(mixed.model, walked.machines[0].machine.id, []).unopened).toMatch(/refused at load/);
  });
});

describe('the interpreter applies the effects, exit then transition effect then entry', () => {
  it('entry of the opening state', async () => {
    const l = await load(MACHINE);
    const r = runStateMachine(l.model, find(l.model, 'P::M').id, []);
    expect(r.unopened).toBeUndefined();
    expect(Object.fromEntries(r.valueStore).x).toBe(1);
  });
  it('a step: exit s (x*2), the effect (+5), entry t (x*3), do t (+1)', async () => {
    const l = await load(MACHINE);
    const r = runStateMachine(l.model, find(l.model, 'P::M').id, ['E']);
    expect(Object.fromEntries(r.valueStore).x).toBe(((1 * 2) + 5) * 3 + 1);
  });
  it('a nested parallel state applies each region\'s entry in order', async () => {
    const src =
      'package P { attribute n : Integer = 0; state def M { entry; then p; state p parallel { ' +
      'state r1 { entry assign n := n + 1; } state r2 { entry assign n := n * 10; } } } }';
    const l = await load(src);
    const r = runStateMachine(l.model, find(l.model, 'P::M').id, []);
    expect(r.unopened).toBeUndefined();
    expect(Object.fromEntries(r.valueStore).n).toBe(10);
  });
});

describe('the explorer agrees with the interpreter', () => {
  const machines: Record<string, string> = {
    'entry, exit, do and a transition effect': MACHINE,
    'a loop of two states': MACHINE.replace('transition back', 'transition back0 first t accept F then s; transition back'),
    'a nested parallel state with region entries': MACHINE.replace(
      'state t {',
      'state t { state u { entry assign x := x + 2; } ',
    ),
  };
  const events = ['E', 'F'];
  const seqs = (n: number): string[][] => {
    let layer: string[][] = [[]];
    let all: string[][] = [[]];
    for (let i = 0; i < n; i++) {
      layer = layer.flatMap((s) => events.map((e) => [...s, e]));
      all = all.concat(layer);
    }
    return all;
  };
  for (const [name, src] of Object.entries(machines)) {
    it(`${name}: the walk's store after every event sequence is the interpreter's`, async () => {
      const l = await load(src);
      expect(errors(l.report)).toEqual([]);
      const id = find(l.model, 'P::M').id;
      expect(exploreMachine(l.model, id).unsupported).toEqual([]);
      for (const seq of seqs(4)) {
        const run = runStateMachine(l.model, id, seq);
        expect(run.unopened, seq.join(',')).toBeUndefined();
        const got = drive(l.model, id, seq);
        expect(got.store, `${name} after ${seq.join(',')}`).toEqual(Object.fromEntries(run.valueStore));
        expect([...got.leaves].sort()).toEqual(run.activeStates.map((s: string) => l.model.qualifiedName(s)).sort());
      }
    });
  }
  it('parallel regions with entry assignments: the same stores', async () => {
    const src =
      'package P { item def f; state def M { attribute n : Integer = 0; attribute m : Integer = 0; entry; then p; state p parallel { ' +
      'state r1 { entry; then a1; state a1; state a2 { entry assign n := n + 1; } transition t first a1 accept f then a2; } ' +
      'state r2 { entry; then b1; state b1; state b2 { entry assign m := m + 2; } transition u first b1 accept f then b2; } } } }';
    const l = await load(src);
    const id = find(l.model, 'P::M').id;
    expect(exploreMachine(l.model, id).unsupported).toEqual([]);
    for (const seq of [[], ['f'], ['f', 'f']]) {
      const run = runStateMachine(l.model, id, seq);
      expect(drive(l.model, id, seq).store).toEqual(Object.fromEntries(run.valueStore));
    }
    // One `f` moves one region (KerML 9.2.11.1).
    expect(Object.fromEntries(runStateMachine(l.model, id, ['f']).valueStore)).toMatchObject({ n: 1, m: 0 });
    expect(Object.fromEntries(runStateMachine(l.model, id, ['f', 'f']).valueStore)).toMatchObject({ n: 1, m: 2 });
  });
});

describe('an effect this evaluator cannot apply refuses the run and the walk', () => {
  const cases: Record<string, string> = {
    'an entry assignment': 'package P { attribute x : Integer = 0; state def M { entry; then s; state s { entry assign x := nothing + 1; } } }',
    'a transition effect': 'package P { attribute x : Integer = 0; item def E; state def M { entry; then s; state s; state t; transition tr first s accept E do assign x := nothing + 1 then t; } }',
  };
  for (const [name, src] of Object.entries(cases)) {
    it(`${name}: both refuse, naming it`, async () => {
      const l = await load(src);
      const id = find(l.model, 'P::M').id;
      const run = runStateMachine(l.model, id, ['E']);
      expect(run.unopened).toMatch(/cannot evaluate/);
      expect(run.activeStates).toEqual([]);
      const walk = exploreMachine(l.model, id);
      expect(walk.exhaustive).toBe(false);
      expect(walk.unsupported.map((u) => u.construct)).toEqual(['state-effect']);
      expect(walk.unsupported[0].detail).toMatch(/cannot evaluate/);
    });
  }
});

describe('a region assigning an attribute of the package that holds the machine', () => {
  // The region's scope is lexical (it sees the states, the machine and the package around it), as a flat machine's
  // already was, so the assignment is applied, by the run and the walk alike.
  it('is applied by the run and the walk alike', async () => {
    const src =
      'package P { attribute n : Integer = 0; item def f; state def M { entry; then p; state p parallel { ' +
      'state r1 { entry; then a1; state a1; state a2 { entry assign n := n + 1; } transition t first a1 accept f then a2; } state r2; } } }';
    const l = await load(src);
    const id = find(l.model, 'P::M').id;
    const run = runStateMachine(l.model, id, ['f']);
    expect(run.unopened).toBeUndefined();
    expect(run.valueStore.get('n')).toBe(1);
    expect(exploreMachine(l.model, id).unsupported).toEqual([]);
  });
});

describe('coupled regions, written in the text', () => {
  const r1 = 'state r1 { entry; then a1; state a1; state a2 { entry assign n := 1; } transition t first a1 accept f then a2; }';
  const r2 = 'state r2 { entry; then b1; state b1; state b2; transition u first b1 accept f if n == 1 then b2; }';
  const mk = (body: string): string =>
    `package P { item def f; state def M { attribute n : Integer = 0; entry; then p; state p parallel { ${body} } } }`;
  it('the explorer explores the coupling in every order', async () => {
    const l = await load(mk(r1 + r2));
    const walk = exploreMachine(l.model, find(l.model, 'P::M').id);
    expect(walk.exhaustive).toBe(true);
    expect(walk.unsupported).toEqual([]);
  });
  it('the interpreter gives an event to the first region written that can take it, and the next region sees what that one wrote', async () => {
    const a = await load(mk(r1 + r2));
    const x = runStateMachine(a.model, find(a.model, 'P::M').id, ['f', 'f']);
    expect(x.unopened).toBeUndefined();
    expect(x.activeStates.map((s: string) => a.model.qualifiedName(s).replace('P::M::', ''))).toEqual(['p::r1::a2', 'p::r2::b2']);
    expect(Object.fromEntries(x.valueStore).n).toBe(1);
    const b = await load(mk(r2 + r1));
    const y = runStateMachine(b.model, find(b.model, 'P::M').id, ['f']);
    expect(y.activeStates.map((s: string) => b.model.qualifiedName(s).replace('P::M::', ''))).toEqual(['p::r2::b1', 'p::r1::a2']);
    expect(Object.fromEntries(y.valueStore).n).toBe(1);
  });
});

/**
 * The entry, do and exit behaviour of the machine itself (SysML v2 §7.18.2). The library orders them for every state, the
 * outermost one too: StatePerformances::StatePerformance has `entry[1]`, `do[1]`, `exit[1]`, with `succession entry then middle`,
 * `do.startShot then nonDoMiddle.startShot` and `middle then exit`; States::StateAction names them entryAction, doAction, exitAction.
 */
describe("the machine's own entry, do and exit", () => {
  const PRE = 'private import ScalarValues::*; item def E; item def F;';
  const AB = 'state a; state b; state c;';
  /** The interpreter, the second driver and the walk, over one machine; `at` its name. */
  const all = async (body: string, events: string[], at = 'P::M'): Promise<any> => {
    const { model } = await load(`package P { ${PRE} ${body} }`);
    const id = find(model, at).id;
    // A final state one can leave: the text has no word for it, a model of the API has.
    for (const x of model.all()) if (x.declaredName === 'ending') x.attrs.kind = 'final';
    const run = runStateMachine(model, id, events);
    const walk = exploreMachine(model, id);
    return {
      model, id, run, walk,
      refused: [run.unopened, walk.unsupported.map((u) => u.detail).join(' ')],
      store: Object.fromEntries(run.valueStore),
      driven: run.unopened === undefined ? drive(model, id, events) : undefined,
      performed: run.performed.map((p) => `${p.phase} ${model.qualifiedName(p.stateId)} ${p.name}`),
    };
  };

  it('the entry is performed once, before the first state is entered, and again for no later step', async () => {
    const r = await all(`state def M { attribute n : Integer := 1; entry action up { assign n := n * 10; } then a; state a { entry assign n := n + 1; } state b;
      transition first a accept E then b; transition first b accept F then a; }`, ['E', 'F']);
    expect([r.store.n, r.driven.store.n]).toEqual([12, 12]);
    expect(r.performed[0]).toBe('entry P::M up');
    expect(r.performed.filter((p: string) => p === 'entry P::M up')).toHaveLength(1);
  });

  it('the exit is performed once, when the machine ends, after the last state, and not before', async () => {
    const src = (last: string): string => `state def M { attribute n : Integer := 1; entry; then a; state a { exit assign n := n + 1; } state b; ${last} exit action down { assign n := n * 10; } }`;
    for (const [events, n, done] of [[[], 1, false], [['E'], 20, true], [['E', 'E', 'F'], 20, true]] as const) {
      const r = await all(src('transition first a accept E then done;'), [...events]);
      expect([r.store.n, r.driven.store.n], events.join()).toEqual([n, n]);
      expect(r.performed.filter((p: string) => p === 'exit P::M down')).toHaveLength(done ? 1 : 0);
    }
    const goesOn = await all(src('transition first a accept E then b;'), ['E']);
    expect([goesOn.store.n, goesOn.driven.store.n]).toEqual([2, 2]);
  });

  it('a composite state at its last state is no end of the machine', async () => {
    const r = await all('state def M { attribute n : Integer := 1; entry; then a; state a { entry; then x; state x; transition first x accept E then done; } exit action { assign n := 5; } }', ['E']);
    expect([r.store.n, r.driven.store.n, r.run.complete]).toEqual([1, 1, false]);
  });

  it('the interpreter with a clock takes the same path', async () => {
    const { model } = await load(`package P { ${PRE} state def M { attribute n : Integer := 1; entry assign n := 3; then a; state a { entry; then x; state x; } state b; transition first a accept after 2 then b; transition first b accept E then done; exit assign n := n + 1; } }`);
    const run = runStateMachine(model, find(model, 'P::M').id, [{ advance: 2 }, 'E']);
    expect([Object.fromEntries(run.valueStore).n, run.complete]).toEqual([4, true]);
  });

  it('a parallel machine: its entry before every region, its exit once every region is at its end', async () => {
    for (const [events, n] of [[[], 6], [['E'], 6], [['E', 'F'], 600], [['F', 'E', 'E'], 600]] as const) {
      const got = await all(`state def M parallel { attribute n : Integer := 1; entry action { assign n := n + 1; } exit action { assign n := n * 100; }
        state r1 { entry assign n := n * 3; then a; state a; transition first a accept E then done; } state r2 { entry; then b; state b; transition first b accept F then done; } }`, [...events]);
      expect(got.refused, events.join()).toEqual([undefined, '']);
      expect([got.store.n, got.driven.store.n], events.join()).toEqual([n, n]);
    }
  });

  it('a `do` that changes a value, or an exit no end is fixed for, refuses the run and the walk in one sentence', async () => {
    const T = 'transition first a accept E then b; transition first b accept F then done;';
    for (const [body, why] of [
      [`entry; then a; do assign n := 5; ${AB} ${T}`, 'nothing says when'],
      ['entry; then a; exit assign n := 5; state a; state ending; transition first a accept E then ending; transition first ending accept F then a;', 'goes on after'],
    ] as const) {
      const r = await all(`state def M { attribute n : Integer := 1; ${body} }`, ['E']);
      expect(r.refused[0], body).toContain(why);
      expect(r.refused[1], body).toContain(why);
      expect(r.store).toEqual({});
    }
    const sends = await all(`port def Q { out item e : E; } part def H { port q : Q; state M { attribute n : Integer := 1; entry; then a; do action { send new E() via q; } ${AB} ${T} } }`, ['E'], 'P::H::M');
    expect(sends.refused).toEqual([undefined, '']);
    expect(sends.performed).toHaveLength(1);
  });

  it('a change is seen as the feature it names, whatever a step inside calls its own', async () => {
    const G = 'state a; state b; state c; transition first a accept E if n > 3 then b; transition first a accept E if n <= 3 then c;';
    const END = 'state ending; state a; transition first a accept E then ending; transition first ending accept F then a;';
    for (const [body, why] of [
      [`entry; then a; do action w { action s1 { out n : Integer; } assign n := 9; } ${G}`, 'nothing says when'],
      [`action s1 { out n : Integer; } entry; then a; do action w { perform s1; assign n := 9; } ${G}`, 'nothing says when'],
      [`entry; then a; exit action w { action s1 { out n : Integer; } assign n := 9; } ${END}`, 'goes on after'],
    ] as const) {
      const r = await all(`state def M { attribute n : Integer := 1; ${body} }`, ['E']);
      for (const said of r.refused) expect(said, body).toContain(why);
    }
    // One of its own, around a step that sets it, or in the action it is typed by, is no change of the machine.
    for (const own of ['do action w { attribute n : Integer := 0; action s1 { assign n := 9; } }', 'do action w : W;']) {
      const r = await all(`action def W { attribute n : Integer := 0; assign n := 9; } state def M { attribute n : Integer := 1; entry; then a; ${own} ${G} }`, ['E']);
      expect([r.refused, r.store.n], own).toEqual([[undefined, ''], 1]);
    }
  });

  it('an output held to a feature of the machine, and set by the action, is refused and not left out', async () => {
    const up = (o: string): string => `action def Up { out o : Integer; assign o := 5; } state def M { attribute n : Integer := 1; entry action u : Up { ${o} } then a; ${AB} transition first a accept E then b; }`;
    const held = await all(up('out o = n;'), ['E']);
    for (const said of held.refused) expect(said).toContain('`n`');
    expect((await all(up(''), ['E'])).refused).toEqual([undefined, '']);
  });

  it('a run says which guard it could not decide, and is not complete', async () => {
    const B = 'attribute n : Integer := 1; attribute z : Integer; bind z = n;';
    for (const [body, steps] of [
      [`state def M { ${B} entry assign n := 9; then a; ${AB} transition t first a accept E if z > 3 then b; }`, ['E']],
      [`state def M { ${B} entry assign n := 9; then a; ${AB} transition t first a if z > 3 then b; }`, []],
      [`state def M { ${B} entry assign n := 9; then a; state a { entry; then x; state x; } state b; transition t first a accept E if z > 3 then b; }`, ['E']],
    ] as const) {
      const r = await all(body, [...steps]);
      expect(r.run.undecided, body).toEqual([expect.stringContaining('`P::M::t`')]);
      expect(r.run.undecided![0]).toContain('`z > 3`');
      expect(r.walk.undeterminedGuards).toHaveLength(1);
      const row = executionReport(r.model).stateMachines[0]!;
      expect([row.undecided, row.complete]).toEqual([r.run.undecided, false]);
      expect(simulationReport(r.model, r.id).trace!.samples.at(-1)).toMatchObject({ undecided: r.run.undecided, complete: false });
      expect(executeBehavior(r.model, r.id)).toMatchObject({ unfinished: r.run.undecided, complete: false });
    }
    // One beaten by a transition written before it, or never offered, is no doubt of the run.
    const beaten = await all(`state def M { ${B} entry assign n := 9; then a; ${AB} transition first a accept E then b; transition first a accept E if z > 3 then c; transition first a accept F if z > 3 then c; }`, ['E']);
    expect(beaten.run.undecided).toBeUndefined();
  });

  it('a machine performs the entry of the machine it specialises or is typed by; two that act are not guessed between', async () => {
    const G = `state def G { attribute n : Integer := 1; entry action up { assign n := 7; } then a; ${AB} transition first a accept E then b; }`;
    for (const [m, at] of [
      ['state def M :> G { transition first b accept F then c; }', 'P::M'],
      ['part h { exhibit state M : G { transition first b accept F then c; } }', 'P::h::M'],
      ['part def K { state S { attribute n : Integer := 1; entry assign n := 7; then a; state a; state b; transition first a accept E then b; } } part def L :> K { state M :>> S; }', 'P::L::M'],
    ] as const) {
      const r = await all(`${G} ${m}`, ['E'], at);
      expect(r.refused, m).toEqual([undefined, '']);
      expect([r.store.n, r.driven.store.n], m).toEqual([7, 7]);
    }
    const own = await all(`${G} state def M :> G { entry action mine { assign n := 9; } transition first b accept F then c; }`, ['E']);
    for (const why of own.refused) expect(why).toContain('P::G::up');
    expect(own.run.valueStore.size).toBe(0);
  });

  it('the walk decides what the entry decides, and a property is read after it', async () => {
    const { model } = await load(`package P { ${PRE} state def M { attribute n : Integer; entry action { assign n := 5; } then a; ${AB} transition first a accept E if n > 1 then b; transition first a accept E if n < 1 then c; } }`);
    const r = reachReport(model, {}).machines[0]!;
    expect(r.states.reachable.map((s: any) => s.name)).toEqual(['a', 'b']);
    expect([r.exhaustive, r.undeterminedGuards]).toEqual([true, []]);
    const claim = (p: string): string => behaviourReport(model, { machineId: find(model, 'P::M').id, pattern: `pattern=absence, scope=globally, p=${p}` }).properties[0]!.claim;
    expect([claim('n == 5'), claim('n < 5'), claim('state c')]).toEqual(['fail', 'pass', 'pass']);
  });

  it('a composite state run on its own performs its own entry', async () => {
    const r = await all('state def M { attribute n : Integer := 1; entry; then s; state s { entry assign n := 4; then x; state x; state y; transition first x accept E then y; } state b; transition first s accept F then b; }', ['E'], 'P::M::s');
    expect(r.store.n).toBe(4);
  });
});
