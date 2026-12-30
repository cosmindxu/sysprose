/**
 * What runs and the walk say of drawn behaviours, against the readers in ../independent: actions, values over a run, state
 * machines with the events and the time they are given, and which states and transitions are ever reached.
 *
 * Where the text leaves an order open the reference has a set of ends, and a run is held to be one of them.
 */
import { runActionFlow, executeBehavior, runStateMachine, type BehaviorExecution, type StateRunResult } from '../../../src/semantics/execute';
import { SimulationSession, simulateStateMachine, type SimSample } from '../../../src/semantics/simulate';
import { reachReport } from '../../../src/semantics/mc/explore';
import { behaviourReport, checkProperty } from '../../../src/semantics/mc/patterns';
import { drawAction, drawActionWithOwn } from '../independent/actions';
import { drawInheritedAction } from '../independent/inherited-actions';
import { drawMachine } from '../independent/machine-models';
import { TooMany, completionLeftOpen, emit, leaves, reachable, run as outcomesOf, type Machine, type Step } from '../independent/machine-runs';
import { BESIDE_EVENTS, drawBeside } from '../independent/beside-models';
import { drawGivenAnew } from '../independent/given-anew';
import { drawLongRun } from '../independent/long-runs';
import { emitBeside, everyRun, goesRound, type Beside } from '../independent/beside-runs';
import { drawRegions, eventsOf } from '../independent/region-models';
import { TooManyOrders, emitRegions, everyOrder, type RMachine } from '../independent/region-runs';
import { Draw } from '../independent/draw';
import { drawSideBySide, drawWaits, type Seen } from '../independent/wait-runs';
import { executionReport, simulationReport } from '../../../src/api/analytics';
import { drawRunOfValues } from '../independent/run-values';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

export async function compareActions(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('actions');
  for await (const { model, drawn, idOf } of loaded(seeds, 20, drawAction, tally)) {
    for (const [seed, { text, ref }] of drawn) {
      const id = idOf(`${packageOf(seed)}::h::ac`);
      const flow = runActionFlow(model, id);
      const whole = executeBehavior(model, id, {});
      for (const [reader, complete, left, store] of [['flow', flow.complete, flow.unread, flow.valueStore], ['behaviour', whole.complete, whole.unfinished, whole.valueStore]] as const) {
        if (!complete || (left !== undefined && left.length > 0)) { tally.open(`${reader}: not run to its end`); continue; }
        tally.definite(`${reader}: complete`);
        const x = store.get('x') ?? 0, g = store.get('g') ?? 0;
        if (ref === 'diverges' || x !== ref.x || g !== ref.g) tally.wrong(seed, 'ANOTHER END', `${reader} ends with x=${String(x)} g=${String(g)}; the text gives ${ref === 'diverges' ? 'no end' : `x=${ref.x} g=${ref.g}`}`, text);
      }
    }
  }
  return tally.result;
}

/**
 * The same with values of their own in the bodies of a loop, an `if`, a step and what a step performs. A run that is not complete shows
 * no value that is not the one of the end: what it cannot tell it leaves out.
 */
export async function compareOwnValues(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('actions');
  for await (const { model, drawn, idOf } of loaded(seeds, 20, drawActionWithOwn, tally)) {
    for (const [seed, { text, ref }] of drawn) {
      const run = runActionFlow(model, idOf(`${packageOf(seed)}::h::ac`));
      if (run.complete) tally.definite('complete'); else tally.open(ref === 'diverges' ? 'not run to its end, and it has none' : 'not run to its end');
      if (ref === 'diverges') { if (run.complete) tally.wrong(seed, 'AN END', 'the text gives none', text); continue; }
      for (const v of ['x', 'g'] as const) {
        // One that a run not complete does not name is no value it shows.
        if (!run.valueStore.has(v) && !run.complete) { tally.open('a value left out'); continue; }
        const got = run.valueStore.has(v) ? run.valueStore.get(v) : 0;
        if (got === undefined) { tally.open('a value left out'); continue; }
        tally.definite(run.complete ? 'a value at the end' : 'a value of a run not complete');
        if (got !== ref[v]) tally.wrong(seed, run.complete ? 'ANOTHER VALUE' : 'A VALUE SHOWN THAT IS NOT TOLD', `${v} is ${String(got)}; the text gives ${ref[v]}${run.complete ? '' : `; ${run.unread?.join('; ')}`}`, text);
      }
    }
  }
  return tally.result;
}

export async function compareRunValues(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('values over a run');
  for await (const { model, drawn, idOf } of loaded(seeds, 20, drawRunOfValues, tally)) {
    for (const [seed, { text, want }] of drawn) {
      const run = runActionFlow(model, idOf(`${packageOf(seed)}::h::ac`));
      for (const [probe, value] of Object.entries(want)) {
        if (!run.complete || run.unread !== undefined) { tally.open('not run to its end'); continue; }
        tally.definite('a value at the end');
        const got = run.valueStore.get(probe);
        if (got !== value) tally.wrong(seed, 'ANOTHER VALUE', `${probe} is ${String(got)}; the text gives ${value}`, text);
      }
    }
  }
  return tally.result;
}

/**
 * An action that has its steps from a definition and states some anew. A run that says it is complete ends as the text allows, with no
 * other end beside it; and one that is not shows no value that is not the one of every end: what it cannot tell it leaves out.
 */
export async function compareInheritedActions(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('actions');
  for await (const { model, drawn, idOf } of loaded(seeds, 20, drawInheritedAction, tally)) {
    for (const [seed, { text, ends, one }] of drawn) {
      const run = runActionFlow(model, idOf(`${packageOf(seed)}::h::ac`));
      if (run.complete) tally.definite('complete'); else tally.open(one ? 'not run to its end, though it has one' : 'not run to its end, and it has several');
      if (run.complete && !one) tally.wrong(seed, 'COMPLETE BUT ANOTHER ORDER ENDS OTHERWISE', JSON.stringify(ends), text);
      for (const [name, may] of Object.entries(ends)) {
        const shown = run.valueStore.has(name);
        // What a run does not name it has not changed: it is what the text gives it, 0 for all of these.
        if (!shown && (name.includes('.') || !run.complete)) continue;
        const got = shown ? run.valueStore.get(name) : 0;
        if (got === undefined) { tally.open(may.length === 1 && may[0] !== undefined ? 'a value left out that every end has' : 'a value left out that is not told'); continue; }
        tally.definite(run.complete ? 'a value at the end' : 'a value of a run not complete');
        if (may.length !== 1 || got !== may[0]) tally.wrong(seed, run.complete ? 'ANOTHER VALUE' : 'A VALUE SHOWN THAT IS NOT TOLD', `${name} is ${String(got)}; the text gives ${may.map(String).join(' or ')}${run.complete ? '' : `; ${run.unread?.join('; ')}`}`, text);
      }
    }
  }
  return tally.result;
}

/** Where a run stands: the active states with `done` for one at its end, the two values, and whether the machine ended. */
const standing = (active: readonly string[], x: unknown, g: unknown, complete: unknown): string =>
  JSON.stringify([active.map((s) => (s.endsWith('/done') ? 'done' : s)).sort(), x ?? 0, g ?? 0, complete === true]);

const OPEN_COMPLETION = 'when a composite state has completed is left open by the text';

export async function compareMachines(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('state machines');
  const draw = (seed: number): { m: Machine; steps: Step[]; text: string } => { const d = drawMachine(seed); return { ...d, text: emit(d.m) }; };
  for await (const { model, drawn, idOf } of loaded(seeds, 15, draw, tally)) {
    const nameOf = (id: string): string => model.get(id)?.declaredName ?? 'done';
    for (const [seed, { m, steps, text }] of drawn) {
      if (completionLeftOpen(m)) { tally.bump(OPEN_COMPLETION); continue; }
      const ends = outcomesOf(m, steps);
      if (ends === null) { tally.bump('more orders than the reference follows'); continue; }
      const allowed = new Set(ends.map((c) => (c.cut ? 'CUT' : standing(leaves(m, c), c.x, c.g, c.complete))));
      const id = idOf(`${packageOf(seed)}::h::st`);
      const run: StateRunResult = runStateMachine(model, id, steps);
      const definite = run.unopened === undefined && run.refused === undefined && run.undecided === undefined && run.completionBudgetHit !== true;
      const judge = (reader: string, told: boolean, active: readonly string[], get: (name: string) => unknown, complete: unknown): void => {
        if (!told) { tally.open(`${reader}: not run`); return; }
        tally.definite(`${reader}: ${allowed.size === 1 ? 'one end' : 'one of several ends'}`);
        const at = standing(active.map(nameOf), get('x'), get('g'), complete);
        if (!allowed.has(at)) tally.wrong(seed, 'ANOTHER END', `${reader} after ${JSON.stringify(steps)}: ${at}; the text gives ${[...allowed].join(' or ')}`, text);
      };
      judge('run', definite, run.activeStates, (n) => run.valueStore.get(n), run.complete);
      if (definite && ends.length === 1 && !ends[0]!.cut) {
        const kinds = (state: string): object => m.states.get(state) ?? {};
        const did = run.performed.filter((p) => p.phase in kinds(nameOf(p.stateId)) && (kinds(nameOf(p.stateId)) as Record<string, unknown>)[p.phase] !== undefined).map((p) => `${nameOf(p.stateId)}.${p.phase}`).join(' ');
        const due = ends[0]!.perf.filter((p) => !p.startsWith('effect')).join(' ');
        tally.definite('run: what was performed, in order');
        if (did !== due) tally.wrong(seed, 'PERFORMED OTHERWISE', `after ${JSON.stringify(steps)}: ${did}; the text gives ${due}`, text);
      }
      const simulated = simulateStateMachine(model, id, steps.map((s) => (typeof s === 'string' ? { event: s } : s)));
      const last = simulated.samples.at(-1)!;
      judge('simulation', definite && !last.unopened, simulated.finalStates, (n) => last.values[n], last.complete);
      const session = new SimulationSession(model, id);
      for (const s of steps) if (typeof s === 'string') session.inject(s); else session.advance(s.advance);
      const trace = session.toTrace();
      const end = trace.samples.at(-1)!;
      judge('session', definite && !end.unopened, trace.finalStates, (n) => end.values[n], end.complete);
      const whole: BehaviorExecution = executeBehavior(model, id, { triggers: steps });
      judge('behaviour', definite && !whole.unfinished?.length, whole.activeStates ?? [], (n) => whole.valueStore.get(n), whole.complete);
    }
  }
  return tally.result;
}

/** The walk: every state it calls unreachable and every transition it calls dead is looked for among all runs of the reference. */
export async function compareWalk(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('walk');
  const draw = (seed: number): { m: Machine; text: string } => {
    // in the odd seeds every state of the machine that can be is parallel: regions side by side are where walks go wrong
    // (from a million on, a seed is the one less a million with every kind of state as likely as elsewhere)
    const { m } = seed >= 1_000_000 ? drawMachine(seed - 1_000_000, { logless: true, timers: 0 }) : drawMachine(seed, { logless: true, timers: 0, ...(seed % 2 === 1 ? { par: 1 } : {}) });
    // a walk names the priority it was made under, and is held to that one
    return { m: { ...m, innerFirst: true }, text: emit(m) };
  };
  for await (const { model, drawn } of loaded(seeds, 15, draw, tally)) {
    for (const walked of reachReport(model).machines) {
      const seed = seedOf(walked.machine.qualifiedName);
      const { m, text } = drawn.get(seed)!;
      // the machine is the outermost state: it is what enters the states inside (SysML v2 7.18.2)
      tally.definite('machine');
      if (walked.machine.name !== m.root.name) { tally.wrong(seed, 'A STATE WALKED AS A MACHINE OF ITS OWN', walked.machine.name, text); continue; }
      if (completionLeftOpen(m)) { tally.bump(OPEN_COMPLETION); continue; }
      if (!walked.exhaustive) { tally.open('not walked to the end'); continue; }
      let all: ReturnType<typeof reachable>;
      try { all = reachable(m, ['e1', 'e2']); } catch (e) { if (!(e instanceof TooMany)) throw e; tally.bump('more orders than the reference follows'); continue; }
      const states = (some: readonly { name: string }[]): string[] => some.map((s) => s.name).filter((n) => m.states.has(n));
      const check = (what: string, fault: string, names: readonly string[], isWrong: (name: string) => boolean): void => {
        for (const n of names) {
          tally.definite(what);
          if (isWrong(n)) tally.wrong(seed, fault, n, text);
        }
      };
      // An event may come between two transitions that need none, or may not: the text says neither, and no absence stands on it.
      const may = all.perhaps;
      if (may === null) { tally.bump('more configurations than the reference follows'); continue; }
      check('unreachable', 'UNREACHABLE BUT A RUN STANDS IN IT', states(walked.states.unreachable), (n) => all.states.has(n) || may.states.has(n));
      check('dead', 'DEAD BUT A RUN TAKES IT', walked.transitions.dead.map((t) => t.name).filter((n) => /^t\d+$/.test(n)), (n) => all.fired.has(Number(n.slice(1))) || may.fired.has(Number(n.slice(1))));
      for (const n of states(walked.states.undecided)) tally.open(!all.exact ? 'state not told' : all.states.has(n) ? 'state not told, and a run stands in it' : may.states.has(n) ? 'state not told, and the text does not tell it' : 'state not told, and none stands in it');
      if (all.exact) check('reachable', 'REACHABLE BUT NO RUN STANDS IN IT', states(walked.states.reachable).filter((n) => n !== m.root.name), (n) => !all.states.has(n));
      else tally.bump('more configurations than the reference follows');
    }
  }
  return tally.result;
}

/**
 * Which states the walk says are entered and which not, where a way to one is longer than any budget or a guard asks for the very value
 * a counter comes to. What only an event in a round without end leads to has no answer: the walk is held to say neither of it.
 */
export async function compareLongRuns(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('walk');
  for await (const { model, drawn, idOf } of loaded(seeds, 10, drawLongRun, tally)) {
    for (const [seed, { text, entered, perhaps, longest }] of drawn) {
      const [walk] = reachReport(model, { scopeId: idOf(`${packageOf(seed)}::h::st`) }).machines;
      const far = longest > 64 ? 'over 64 steps' : 'short';
      const [reached, not] = [walk!.states.reachable.map((s) => s.name), walk!.states.unreachable.map((s) => s.name)];
      for (const s of new Set([...text.matchAll(/state (s\d+);/g)].map((m) => m[1]!))) {
        const want = entered.has(s) ? 'entered' : perhaps.has(s) ? 'not told' : 'never entered';
        const said = reached.includes(s) ? 'entered' : not.includes(s) ? 'never entered' : 'not told';
        if (said === 'not told') { tally.open(`${far}: ${want}, and not told`); continue; }
        tally.definite(`${far}: ${said}`);
        if (said !== want) tally.wrong(seed, 'ANOTHER ANSWER', `${s} is ${said}; the text gives ${want} (chase of ${longest})`, text);
      }
      // The same asked as a property, of the states that the drawn transitions name first.
      for (const s of ['s1', 's2', 's3']) {
        const { claim } = checkProperty(model, idOf(`${packageOf(seed)}::h::st`), { pattern: 'absence', scope: 'globally', p: `state ${s}`, source: 'flag', carrier: null });
        const want = entered.has(s) ? 'fail' : perhaps.has(s) ? 'inconclusive' : 'pass';
        if (claim === 'inconclusive') { tally.open(`property: ${want}, and not decided`); continue; }
        tally.definite(`property: ${claim}`);
        if (claim !== want) tally.wrong(seed, 'ANOTHER VERDICT', `absence of ${s} is ${claim}; the text gives ${want} (chase of ${longest})`, text);
      }
    }
  }
  return tally.result;
}

/** The walk of machines whose regions touch the same values, against every order of their actions, one at a time. */
export const compareRegions = (seeds: Seeds): Promise<Compared> => regionsAgainstRuns(seeds, false);

/** The same with the guard of one transition over a value nobody gives: what is told holds whether it is true or not. */
/** What `reach` answers of machines that wait: `yes` only where some run in time stands in every state and takes every transition. */
export async function compareWaits(seeds: Seeds, draw: typeof drawSideBySide = drawWaits): Promise<Compared> {
  const tally = new Tally('walk');
  for await (const { model, drawn } of loaded(seeds, 15, draw, tally)) {
    for (const walked of reachReport(model).machines) {
      const seed = seedOf(walked.machine.qualifiedName);
      const { text, states, steps, reached } = drawn.get(seed)!;
      const missed = [...states, ...steps].filter((n) => !reached.has(n));
      if (walked.answer === 'undecided') tally.open(missed.length > 0 ? 'not told, and something is never reached' : 'not told, and all is reached');
      else {
        tally.definite(`answer: ${walked.answer}`);
        if ((walked.answer === 'yes') !== (missed.length === 0)) tally.wrong(seed, `ANSWERS ${walked.answer.toUpperCase()}`, `never reached: ${missed.join(' ') || 'nothing'}`, text);
      }
      for (const n of [...walked.states.unreachable, ...walked.transitions.dead, ...walked.transitions.enabledNeverFired].map((x) => x.name)) {
        tally.definite('never reached');
        if (reached.has(n)) tally.wrong(seed, 'SAID TO BE NEVER REACHED', n, text);
      }
      for (const { name } of walked.states.reachable) {
        tally.definite('state reached');
        if (!reached.has(name)) tally.wrong(seed, 'SAID TO BE REACHED', name, text);
      }
      for (const { name } of walked.states.undecided) tally.open(reached.has(name) ? 'state not told, and it is reached' : 'state not told, and it is not reached');
      // What leads nowhere on is told of a state some run comes to.
      for (const { leaf } of walked.deadlocks) if (!reached.has(leaf.name)) tally.wrong(seed, 'SAID TO HAVE NO WAY OUT, AND IS NEVER REACHED', leaf.name, text);
      const taken = steps.filter((n) => reached.has(n)).length;
      tally.definite('transitions taken');
      if (walked.transitions.fired > taken) tally.wrong(seed, 'MORE TRANSITIONS TAKEN THAN ARE', `${walked.transitions.fired} of ${taken}`, text);
    }
  }
  return tally.result;
}

/** The same of machines with two rows of states side by side. */
export const compareWaitsBeside = (seeds: Seeds): Promise<Compared> => compareWaits(seeds, drawSideBySide);

/** The time and the order of every step of a machine that waits: the run a report shows, one that is driven, and what they end in. */
export async function compareWaitRuns(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('walk');
  for await (const { model, drawn, idOf } of loaded(seeds, 15, drawWaits, tally)) {
    const reported = new Map(executionReport(model).stateMachines.map((r) => [r.stateMachine.id, r]));
    for (const [seed, { text, follow }] of drawn) {
      const id = idOf(`${packageOf(seed)}::h::m`);
      const hold = (what: string, samples: readonly SimSample[], next: number | undefined): void => {
        const seen = samples.map((s): Seen => ({ clock: s.clock, event: s.event, state: s.activeStateNames[0]!, q: Number(s.values.q ?? 0), taken: s.fired.map((f) => model.get(f.id)!.declaredName!) }));
        tally.definite(what);
        const fault = follow(seen, next);
        if (fault !== undefined) tally.wrong(seed, `ANOTHER RUN: ${what}`, fault, text);
      };
      const { trace } = simulationReport(model, id);
      hold('the run of a report', trace!.samples as unknown as SimSample[], trace!.nextWait);
      const waits = trace!.samples.filter((s) => s.event === null).length - 1;
      tally.bump(trace!.nextWait === undefined ? 'no wait is open at its end' : 'it goes on');
      if (trace!.nextWait !== undefined && waits < 50) tally.wrong(seed, 'STOPPED TOO SOON', `after ${waits} waits`, text);
      const end = trace!.samples.at(-1)!;
      const r = reported.get(id)!;
      tally.definite('what the execution report ends in');
      if (r.clock !== end.clock || r.nextWait !== trace!.nextWait || r.activeStates.join() !== end.activeStates.join()) tally.wrong(seed, 'THE EXECUTION REPORT ENDS OTHERWISE', `clock ${r.clock}, next ${r.nextWait}`, text);
      const d = new Draw(seed * 31 + 5);
      const driven = new SimulationSession(model, id);
      for (let i = 0; i < 12; i++) driven.step(d.chance(0.4) ? { event: d.of(['E', 'F']) } : { advance: 1 + d.upTo(12) });
      // A step of a given length may end where no wait does.
      hold('a run that is driven', driven.trace, driven.nextWait);
    }
  }
  return tally.result;
}

export const compareUnknownGuards = (seeds: Seeds): Promise<Compared> => regionsAgainstRuns(seeds, true);

async function regionsAgainstRuns(seeds: Seeds, unknown: boolean): Promise<Compared> {
  const tally = new Tally('walk');
  /** The machine with the guard of its `seed`-th transition over u, which is 0: true or not. */
  const over = (seed: number, holds: boolean): RMachine => {
    const m = drawRegions(seed);
    const nth = seed % m.trs.length;
    return { ...m, vars: [...m.vars, 'u'], trs: m.trs.map((t, i) => (i === nth ? { ...t, guard: { v: 'u', op: holds ? '>=' as const : '<' as const, k: 0 } } : t)) };
  };
  const draw = (seed: number): { m: RMachine; text: string } => {
    if (!unknown) { const m = drawRegions(seed); return { m, text: emitRegions(m) }; }
    const m = over(seed, true);
    return { m, text: emitRegions(m).replace('attribute u : Integer := 0;', 'attribute u : Integer;') };
  };
  for await (const { model, drawn } of loaded(seeds, 15, draw, tally)) {
    for (const walked of reachReport(model).machines) {
      const seed = seedOf(walked.machine.qualifiedName);
      const { m, text } = drawn.get(seed)!;
      tally.definite('machine');
      if (walked.machine.name !== m.root.name) { tally.wrong(seed, 'A STATE WALKED AS A MACHINE OF ITS OWN', walked.machine.name, text); continue; }
      if (!walked.exhaustive) { tally.open(walked.unsupported.length > 0 ? 'not walked' : 'not walked to the end'); continue; }
      let all: ReturnType<typeof everyOrder>;
      let may: ReturnType<typeof everyOrder>;
      try {
        all = everyOrder(m, eventsOf(m), 20_000);
        may = everyOrder(m, eventsOf(m), 60_000, true);
        if (unknown) {
          const not = over(seed, false);
          const [allNot, mayNot] = [everyOrder(not, eventsOf(not), 20_000), everyOrder(not, eventsOf(not), 60_000, true)];
          all = { states: new Set([...all.states].filter((s) => allNot.states.has(s))), fired: new Set([...all.fired].filter((t) => allNot.fired.has(t))) };
          may = { states: new Set([...may.states, ...mayNot.states]), fired: new Set([...may.fired, ...mayNot.fired]) };
        }
      } catch (e) { if (!(e instanceof TooManyOrders)) throw e; tally.bump('more orders than the reference follows'); continue; }
      const check = (what: string, fault: string, names: readonly string[], isWrong: (name: string) => boolean): void => {
        for (const n of names) {
          tally.definite(what);
          if (isWrong(n)) tally.wrong(seed, fault, n, text);
        }
      };
      const states = (some: readonly { name: string }[]): string[] => some.map((s) => s.name).filter((n) => m.states.has(n) && n !== m.root.name);
      check('unreachable', 'UNREACHABLE BUT A RUN STANDS IN IT', states(walked.states.unreachable), (n) => may.states.has(n));
      check('dead', 'DEAD BUT A RUN TAKES IT', walked.transitions.dead.map((t) => t.name).filter((n) => /^t\d+$/.test(n)), (n) => may.fired.has(Number(n.slice(1))));
      check('reachable', 'REACHABLE BUT NO RUN STANDS IN IT', states(walked.states.reachable), (n) => !all.states.has(n));
      // A property asked of a state says what the walk says of it.
      const some = [...m.states.keys()].filter((n) => n !== m.root.name);
      for (const n of new Set([some[seed % some.length]!, some.at(-1)!])) {
        const claim = behaviourReport(model, { machineId: walked.machine.id, pattern: `pattern=absence, scope=globally, p=state ${n}` }).properties[0]!.claim;
        if (claim !== 'pass' && claim !== 'fail') { tally.open('property not decided'); continue; }
        tally.definite(`property: ${claim}`);
        if (claim === 'pass' ? may.states.has(n) : !all.states.has(n)) tally.wrong(seed, claim === 'pass' ? 'PASS BUT A RUN BREAKS IT' : 'FAIL BUT NO RUN BREAKS IT', `absence state ${n}`, text);
      }
      for (const n of states(walked.states.undecided)) tally.open(all.states.has(n) ? 'state not told, and a run stands in it' : may.states.has(n) ? 'state not told, and the text does not tell it' : 'state not told, and none stands in it');
    }
  }
  return tally.result;
}

/** The walk of a machine with another machine or an action beside it, and what is said of the values it reads, against every run of the two. */
export async function compareBeside(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('walk');
  const draw = (seed: number): { b: Beside; text: string } => { const b = drawBeside(seed); return { b, text: emitBeside(b) }; };
  for await (const { model, drawn } of loaded(seeds, 15, draw, tally)) {
    const walks = reachReport(model).machines.filter((w) => w.machine.name === 'st');
    for (const walked of walks) {
      const seed = seedOf(walked.machine.qualifiedName);
      const { b, text } = drawn.get(seed)!;
      // No absence stands on an event that waits until no transition without one is due: the text does not say that it does.
      const all = everyRun(b, BESIDE_EVENTS, false, true);
      // Of a part in a state, the tool says what is reached while that state is active, not that it stays so for long enough.
      const whileThere = everyRun(b, BESIDE_EVENTS, b.within !== undefined);
      const never = whileThere.states.size === 0;
      if (walked.exhaustive) tally.definite('walked to the end'); else tally.open(walked.unsupported.length > 0 ? 'not walked' : 'not walked to the end');
      const check = (what: string, fault: string, names: readonly string[], isWrong: (name: string) => boolean): void => {
        for (const n of names) {
          tally.definite(what);
          if (isWrong(n)) tally.wrong(seed, fault, n, text);
        }
      };
      const named = (some: readonly { name: string }[]): string[] => some.map((s) => s.name);
      check('unreachable', 'UNREACHABLE BUT A RUN STANDS IN IT', named(walked.states.unreachable), (n) => all.states.has(n));
      check('dead', 'DEAD BUT A RUN TAKES IT', named(walked.transitions.dead), (n) => all.fired.has(n));
      for (const n of named(walked.states.undecided)) tally.open(all.states.has(n) ? 'state not told, and the text does not tell it' : 'state not told, and none stands in it');
      for (const n of named(walked.transitions.undecided)) tally.open(all.fired.has(n) ? 'transition not told, and the text does not tell it' : 'transition not told, and none takes it');
      // Nor does an event come where the one beside it never comes to rest.
      const endless = goesRound(b.st) || (b.other !== undefined && b.by !== undefined && goesRound(b.other));
      if (endless) tally.bump('goes round without an event');
      else if (never) tally.bump('its part is never there');
      else check('reachable', 'REACHABLE BUT NO RUN STANDS IN IT', named(walked.states.reachable), (n) => !whileThere.states.has(n));
      for (const v of b.starts === undefined ? (['g', 'y'] as const) : (['g', 'y', 'q'] as const)) {
        const k = seed % 4;
        const claim = behaviourReport(model, { machineId: walked.machine.id, pattern: `pattern=absence, scope=globally, p=${b.inner === true && v === 'g' ? 'i.g' : v} == ${k}` }).properties[0]!.claim;
        if (claim !== 'pass' && claim !== 'fail') { tally.open('property not decided'); continue; }
        tally.definite(`property: ${claim}`);
        if (claim === 'fail' && (endless || never)) continue;
        if (claim === 'fail' ? !whileThere.values[v].has(k) : all.values[v].has(k)) tally.wrong(seed, claim === 'pass' ? 'PASS BUT A RUN BREAKS IT' : 'FAIL BUT NO RUN BREAKS IT', `absence ${v} == ${k}`, text);
      }
    }
  }
  return tally.result;
}

/** What a row says of itself where its values are given anew elsewhere. */
const ITS_VALUES_ONLY = /for the values read where the machine is written/;

/**
 * The rows of a machine that several parts have, some with values of their own. The row of the machine as it is written is held to
 * the runs from the values written there, and, unless it says that it is of those only, to those of every part; a row in a part, to its own.
 */
export async function compareGivenAnew(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('walk');
  for await (const { model, drawn } of loaded(seeds, 15, drawGivenAnew, tally)) {
    for (const walked of reachReport(model).machines) {
      const seed = seedOf(walked.machine.qualifiedName);
      const { m, text, at, own } = drawn.get(seed)!;
      if (walked.machine.name !== 'st') continue;
      const place = walked.instance?.qualifiedName.replace(/^P\d+::/, '');
      const only = ITS_VALUES_ONLY.test(walked.qualification);
      const runs = (starts: readonly { g: number; y: number }[], anytime = false): ReturnType<typeof everyRun>[] => starts.map((start) => everyRun({ st: m, start }, BESIDE_EVENTS, false, anytime));
      const start = place === undefined ? own : at[place]!;
      const here = runs([start]);
      const negative = runs([start, ...(place === undefined && !only ? Object.values(at) : [])], true);
      const what = place === undefined ? (only ? 'as written, and says so' : 'as written') : 'in a part';
      if (walked.exhaustive) tally.definite(`walked to the end, ${what}`); else tally.open(walked.unsupported.length > 0 ? 'not walked' : 'not walked to the end');
      const check = (kind: string, fault: string, names: readonly string[], isWrong: (name: string) => boolean): void => {
        for (const n of names) {
          tally.definite(`${kind}, ${what}`);
          if (isWrong(n)) tally.wrong(seed, fault, `${n}, ${what} ${place ?? ''}`, text);
        }
      };
      const named = (some: readonly { name: string }[]): string[] => some.map((s) => s.name);
      check('unreachable', 'UNREACHABLE BUT A RUN STANDS IN IT', named(walked.states.unreachable), (n) => negative.some((r) => r.states.has(n)));
      check('dead', 'DEAD BUT A RUN TAKES IT', named(walked.transitions.dead), (n) => negative.some((r) => r.fired.has(n)));
      if (!goesRound(m)) check('reachable', 'REACHABLE BUT NO RUN STANDS IN IT', named(walked.states.reachable), (n) => !here.some((r) => r.states.has(n)));
      if (place !== undefined) continue;
      if (only && Object.values(at).every((v) => v.g === own.g && v.y === own.y)) tally.bump('says so, and no part has another value');
      const k = seed % 4;
      for (const v of ['g', 'y'] as const) {
        const rows = behaviourReport(model, { machineId: walked.machine.id, pattern: `pattern=absence, scope=globally, p=${v} == ${k}` }).properties;
        for (const row of rows) {
          const part = / in P\d+::(.*)$/.exec(row.machine.qualifiedName)?.[1];
          if (row.claim !== 'pass' && row.claim !== 'fail') { tally.open('property not decided'); continue; }
          const onlyHere = ITS_VALUES_ONLY.test(row.qualification);
          tally.definite(`property ${row.claim}, ${part === undefined ? (onlyHere ? 'as written, and says so' : 'as written') : 'in a part'}`);
          if (row.claim === 'fail' && goesRound(m)) continue;
          const its = part === undefined ? own : at[part]!;
          const all = row.claim === 'pass' ? runs([its, ...(part === undefined && !onlyHere ? Object.values(at) : [])], true) : runs([its]);
          const met = all.some((r) => r.values[v].has(k));
          if (met !== (row.claim === 'fail')) tally.wrong(seed, row.claim === 'pass' ? 'PASS BUT A RUN BREAKS IT' : 'FAIL BUT NO RUN BREAKS IT', `absence ${v} == ${k} ${part ?? ''}`, text);
        }
      }
    }
  }
  return tally.result;
}
