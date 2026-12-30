/**
 * How time passes in a run nobody drives: from the end of one wait to the end of the next, always the first that is open in the
 * states the run is in, each counted from when its state was entered. The times are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { verifyModel } from '../../src/api/verification';
import { executeBehavior } from '../../src/semantics/execute';
import { SimulationSession } from '../../src/semantics/simulate';
import { analyticFmu, CoSimMaster } from '../../src/interop/index';

const load = async (body: string) => {
  const { model } = await loadModelText(`package P { private import SI::*; private import ScalarValues::*; item def E; item def F; ${body} }`, { fileName: 'm.sysml' });
  return model!;
};
type Loaded = Awaited<ReturnType<typeof load>>;
const machineOf = (model: Loaded): string => model.all().find((e) => e.eClass === 'ExhibitStateUsage' && e.declaredName === 'M')!.id;
/** The samples as `time:states`, in the seconds of a machine whose step is one. */
const steps = (samples: readonly { clock: number; activeStateNames: string[] }[]): string => samples.map((s) => `${s.clock}:${s.activeStateNames.join('+')}`).join(' ');
const chain = (first: string, second: string): string =>
  `part h { exhibit state M { entry; then a; state a; state b; state c; transition first a accept after ${first} then b; transition first b accept after ${second} then c; } }`;
const NESTED = 'part h { exhibit state M { entry; then o; state o { entry; then i; state i; state j; transition first i accept after 2 [s] then j; } state x; transition first o accept after 3 [s] then x; } }';
const PARALLEL = `part h { exhibit state M parallel { state A { entry; then a; state a; state a2; transition first a accept after 3 [s] then a2; }
  state B { entry; then b; state b; state b2; state b3; transition first b accept after 5 [s] then b2; transition first b2 accept after 1 [s] then b3; } } }`;
const CIRCLE = 'part h { exhibit state M { entry; then a; state a; state b; transition first a accept after 1 [s] then b; transition first b accept after 1 [s] then a; } }';

describe('time goes on to the first wait that is over', () => {
  it.each([
    ['10 s, then 1 min', chain('10 [s]', '1 [min]'), '0:a 1:b 7:c', '10 [s]'],
    ['10 s, then 20 s', chain('10 [s]', '20 [s]'), '0:a 10:b 30:c', '1 [s]'],
    ['5 s, then 6 s', chain('5 [s]', '6 [s]'), '0:a 5:b 11:c', '1 [s]'],
    ['1 min, then 10 s', chain('1 [min]', '10 [s]'), '0:a 6:b 7:c', '10 [s]'],
    ['a wait inside a state that waits', NESTED, '0:i 2:j 3:x', '1 [s]'],
    ['two parts side by side', PARALLEL, '0:a+b 3:a2+b 5:a2+b2 6:a2+b3', '1 [s]'],
    ['a machine it has by its type', chain('5 [s]', '6 [s]').replace('part h { exhibit state M', 'state def D').replace(/\} \}$/, '} part h { exhibit state M : D; }'), '0:a 5:b 11:c', '1 [s]'],
  ])('%s', async (_name, body, expected, clockStep) => {
    const model = await load(body);
    const { trace, message } = simulationReport(model, machineOf(model));
    expect(steps(trace!.samples)).toBe(expected);
    expect([trace!.nextWait, trace!.truncated, trace!.clockStep]).toEqual([undefined, false, clockStep]);
    expect(message).not.toContain('goes on');
    // Every other report of a run ends where this one does. The execution report lists a machine where its states are written.
    const end = trace!.samples.at(-1)!;
    const run = executionReport(model).stateMachines[0]!;
    expect([run.clock, run.activeStates, run.clockStep]).toEqual([end.clock, end.activeStates, clockStep]);
    const done = executeBehavior(model, machineOf(model));
    expect([done.clock, done.activeStates]).toEqual([end.clock, end.activeStates]);
  });

  it('an endless run is stopped, and says that it goes on', async () => {
    const model = await load(CIRCLE);
    const { trace, message } = simulationReport(model, machineOf(model));
    expect([trace!.samples.length, trace!.samples.at(-1)!.clock, trace!.nextWait, trace!.truncated]).toEqual([51, 50, 51, true]);
    expect(message).toContain('The run was stopped after 50 ends of waits, and goes on: the next wait is over at t=51.');
    expect(executionReport(model).stateMachines[0]).toMatchObject({ clock: 50, nextWait: 51 });
    expect(executeBehavior(model, machineOf(model)).unfinished!.join()).toContain('goes on');
  });

  it('events are offered before any time passes, those of the states inside too', async () => {
    const model = await load(`part h { exhibit state M { entry; then o; state o { entry; then i; state i; state j; transition first i accept E then j; } state x; state y;
      transition first o.j accept after 1 [s] then x; transition first o accept after 2 [s] then y; transition first x accept F then y; } }`);
    const { trace } = simulationReport(model, machineOf(model));
    expect(trace!.samples.map((s) => `${s.clock}:${s.event ?? ''}:${s.activeStateNames.join()}`)).toEqual(['0::i', '0:E:j', '0:F:j', '1::x']);
    expect(executionReport(model).stateMachines[0]).toMatchObject({ triggers: ['E', 'F'], clock: 1, activeStates: trace!.samples.at(-1)!.activeStates });
  });
});

describe('a run that is driven', () => {
  it('has a sample at the end of each wait a step goes past, and the event before them', async () => {
    const model = await load(chain('10 [s]', '20 [s]'));
    const s = new SimulationSession(model, machineOf(model));
    expect([s.nextWait, s.clockStep]).toEqual([10, '1 [s]']);
    s.step({ event: 'E', advance: 40 });
    expect(steps(s.trace)).toBe('0:a 0:a 10:b 30:c 40:c');
    expect(s.trace.map((x) => x.event)).toEqual([null, 'E', null, null, null]);
    expect([s.nextWait, s.toNextWait()]).toEqual([undefined, undefined]);
  });
  it('goes on to the end of the next wait', async () => {
    const model = await load(chain('10 [s]', '20 [s]'));
    const s = new SimulationSession(model, machineOf(model));
    s.advance(4);
    expect([s.toNextWait()!.clock, s.nextWait, s.toNextWait()!.clock, s.toNextWait()]).toEqual([10, 30, 30, undefined]);
  });
  it('says when it is full before its time is over', async () => {
    const model = await load(CIRCLE);
    const s = new SimulationSession(model, machineOf(model), { maxSamples: 4 });
    expect([s.run([{ advance: 20 }]).truncated, s.trace.length, s.clock]).toEqual([true, 4, 3]);
  });
});

it('a number a co-simulation has no value for is said in words, where JSON writes null', () => {
  const master = new CoSimMaster();
  master.add(analyticFmu('n', { outputs: ['u', 'v'], initial: { u: NaN, v: 1 }, doStep: () => {} }));
  const sample = JSON.parse(JSON.stringify(master.reset()));
  expect(sample.values.n).toEqual({ u: null, v: 1 });
  expect(Object.keys(sample.notFinite.n)).toEqual(['u']);
  expect(sample.notFinite.n.u).toBe('not a number');
});

it('a refutation shows two numbers that differ as two', async () => {
  const model = await load('part s { attribute n : Integer = 9007199254740993; } requirement r { subject s1 = s; require constraint { s.n == 9007199254740992 } }');
  for (const engine of ['literal', 'smt'] as const) {
    const row = JSON.stringify(await verifyModel(model, { engine } as never));
    expect(row, engine).toContain('9007199254740993 vs 9007199254740992');
    expect(row, engine).not.toContain('9007199254740992 vs 9007199254740992');
  }
}, 60_000);
