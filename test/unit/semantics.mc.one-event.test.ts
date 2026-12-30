/**
 * Who takes an event, and whether one may come between two steps that need none: the rule of `src/semantics/mc/dispatch.ts`, worked
 * out by hand from KerML 9.2.11.1 and `StatePerformances.kerml` for each machine here.
 */
import { describe, expect, it } from 'vitest';
import type { Model } from '../../src/core';
import { runStateMachine, type StateStep } from '../../src/semantics/execute';
import { checkConformance } from '../../src/semantics/mc/conformance';
import { reachReport } from '../../src/semantics/mc/explore';
import { checkProperty } from '../../src/semantics/mc/patterns';
import { checkInterfacePair } from '../../src/semantics/mc/interfaces';
import { reachLines } from '../../src/semantics/mc/report-lines';
import { simulateStateMachine } from '../../src/semantics/simulate';
import { loadModelText } from '../../src/text/load';

const load = async (body: string): Promise<Model> => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual([]);
  return model!;
};
const idOf = (model: Model, name: string): string => model.all().find((e) => e.attrs.isLibrary !== true && e.declaredName === name)!.id;
const names = (some: readonly { name: string }[]): string[] => some.map((s) => s.name).sort();
const walk = (model: Model, name = 'st') => reachReport(model, { scopeId: idOf(model, name) }).machines[0]!;
const ends = (model: Model, steps: StateStep[], name = 'st'): string[] => runStateMachine(model, idOf(model, name), steps).activeStates.map((s) => model.get(s)!.declaredName!).sort();
const ask = (model: Model, pattern: 'absence' | 'existence' | 'recovery' | 'cover' | 'response', p: string, then?: string) =>
  checkProperty(model, idOf(model, 'st'), { pattern, scope: 'globally', p, ...(then === undefined ? {} : { s: then }), source: 'flag', carrier: null } as never);

const TWO = `state r1 { entry; then a; state a; state b; transition t1 first a accept e then b; }
             state r2 { entry; then c; state c; state d; transition t2 first c accept e then d; }`;

describe('one event moves one region of a machine', () => {
  const forms: [string, string][] = [
    ['directly', `part h { exhibit state st parallel { ${TWO} } }`],
    ['inherited', `state def B parallel { ${TWO} } state def C :> B parallel { } part h { exhibit state st : C; }`],
    ['by its type', `state def B parallel { ${TWO} } part h { exhibit state st : B; }`],
    ['in a state of the machine', `part h { exhibit state st { entry; then p; state p parallel { ${TWO} } } }`],
  ];
  it.each(forms)('%s: after one, either has moved and not both; after two, both', async (_, body) => {
    const model = await load(body);
    // {a c}, {b c}, {a d}, {b d}
    expect(walk(model).configs).toBe(4);
    expect(ends(model, ['e'])).toEqual(['b', 'c']);
    expect(ends(model, ['e', 'e'])).toEqual(['b', 'd']);
    expect(ask(model, 'cover', 'state b and state c').claim).toBe('covered');
    // The way a run does not take by itself: the second region first.
    expect(ask(model, 'cover', 'state a and state d').claim).toBe('covered');
    expect(ask(model, 'absence', 'state a and state d').claim).toBe('fail');
  });

  it('a run says which regions missed it, once for each event', async () => {
    const model = await load(forms[0]![1]);
    const run = runStateMachine(model, idOf(model, 'st'), ['e']);
    expect(run.undecided).toHaveLength(1);
    expect(run.undecided![0]).toContain('`e`');
    expect(run.undecided![0]).toContain('r2');
    expect(run.undecided![0]).toContain('only one');
    const simulated = simulateStateMachine(model, idOf(model, 'st'), [{ event: 'e' }]);
    expect(simulated.finalStates.map((s) => model.get(s)!.declaredName).sort()).toEqual(['b', 'c']);
    // Where one region alone waits for it there is nothing to say.
    expect(runStateMachine(model, idOf(model, 'st'), []).undecided).toBeUndefined();
  });

  it('the walk names the event and the regions, on one line', async () => {
    const model = await load(forms[0]![1]);
    const lines = reachLines(reachReport(model), { name: 'm.sysml' }).map((l) => l.text).filter((t) => /only one/.test(t));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/`e`.*r1.*r2/);
  });

  it('regions in regions are of the same whole: three wait, one takes it', async () => {
    const model = await load(`part h { exhibit state st parallel {
      state r1 { entry; then p; state p parallel {
        state r11 { entry; then a; state a; state b; transition first a accept e then b; }
        state r12 { entry; then c; state c; state d; transition first c accept e then d; } } }
      state r2 { entry; then f; state f; state g; transition first f accept e then g; } } }`);
    expect(walk(model).configs).toBe(8);
    expect(ends(model, ['e'])).toEqual(['b', 'c', 'f']);
    expect(ask(model, 'cover', 'state a and state c and state g').claim).toBe('covered');
    expect(ask(model, 'cover', 'state a and state d and state f').claim).toBe('covered');
  });

  it('where a guard keeps one region out, the other takes it, and nothing is open', async () => {
    const model = await load(`part h { attribute n : Integer := 0; exhibit state st parallel {
      state r1 { entry; then a; state a; state b; transition t1 first a accept e if n == 1 then b; }
      state r2 { entry; then c; state c; state d; transition t2 first c accept e then d; } } }`);
    expect(ends(model, ['e'])).toEqual(['a', 'd']);
    expect(runStateMachine(model, idOf(model, 'st'), ['e']).undecided).toBeUndefined();
    expect(names(walk(model).states.unreachable)).toEqual(['b']);
  });

  it('a transition is dead only where no region order gives it the event', async () => {
    // Taken together `t1` was dead: the region beside it had always moved on, and `n` with it, by the time `b` was there.
    const model = await load(`part h { attribute n : Integer := 0; exhibit state st parallel {
      state r1 { entry; then a; state a; state b; state x; transition t0 first a accept e then b; transition t1 first b accept f if n == 0 then x; }
      state r2 { entry; then c; state c; state d; transition t2 first c accept e do assign n := 1 then d; } } }`);
    const w = walk(model);
    expect(w.transitions.dead).toEqual([]);
    expect(names(w.states.reachable)).toContain('x');
  });

  it('one that nothing accepts is dropped, and the state an event leads to does not take it again', async () => {
    const model = await load(`part h { exhibit state st { entry; then a; state a; state b; state c; transition first a accept e then b; transition first b accept e then c; } }`);
    expect(ends(model, ['x', 'e'])).toEqual(['b']);
  });

  it('two regions that end on it need two of them before the parallel state is left', async () => {
    const model = await load(`part h { exhibit state st { entry; then p; state q; transition t first p then q;
      state p parallel { state r1 { entry; then a; state a; transition first a accept e then done; } state r2 { entry; then c; state c; transition first c accept e then done; } } } }`);
    expect(ends(model, ['e'])).not.toEqual(['q']);
    expect(ends(model, ['e', 'e'])).toEqual(['q']);
    expect(names(walk(model).states.reachable)).toContain('q');
  });

  it('a wait is not shared: each region takes the end of its own', async () => {
    const model = await load(`part h { exhibit state st parallel {
      state r1 { entry; then a; state a; state b; transition first a accept after 5 then b; }
      state r2 { entry; then c; state c; state d; transition first c accept after 5 then d; } } }`);
    const run = runStateMachine(model, idOf(model, 'st'), [{ advance: 5 }]);
    expect(run.activeStates.map((s) => model.get(s)!.declaredName).sort()).toEqual(['b', 'd']);
    expect(run.undecided).toBeUndefined();
  });

  it('the machines of two parts take one each', async () => {
    const model = await load(`state def B { entry; then a; state a; state b; transition first a accept e then b; } part h { part p { exhibit state s1 : B; } part q { exhibit state s2 : B; } }`);
    expect(ends(model, ['e'], 's1')).toEqual(['b']);
    expect(ends(model, ['e'], 's2')).toEqual(['b']);
  });
});

describe('a model that says itself who takes an event', () => {
  const sets: [string, string][] = [
    ['on the machine', `part h { exhibit state st parallel { attribute :>> isDispatch = false; ${TWO} } }`],
    ['on a state', `part h { exhibit state st parallel { ${TWO.replace('state a;', 'state a { :>> isDispatch = false; }')} } }`],
    ['in the definition of the machine', `state def B parallel { :>> isDispatch = false; ${TWO} } part h { exhibit state st : B; }`],
    ['in the definition of a state', `state def A { :>> isDispatch = false; } part h { exhibit state st parallel { ${TWO.replace('state a;', 'state a : A;')} } }`],
    ['by another feature of the rule', `part h { exhibit state st { :>> isRunToCompletion = false; entry; then a; state a; state b; transition first a accept e then b; } }`],
    ['on the part that has the machine', `part h { :>> isRunToCompletion = false; exhibit state st { entry; then a; state a; state b; transition first a accept e then b; } }`],
  ];
  it.each(sets)('%s: nothing is told, with the feature named', async (_, body) => {
    const model = await load(body);
    const w = walk(model);
    expect(w.exhaustive).toBe(false);
    expect(w.unsupported.map((u) => u.detail).join()).toMatch(/isDispatch|isRunToCompletion/);
    expect(w.states.unreachable).toEqual([]);
    expect(runStateMachine(model, idOf(model, 'st'), ['e']).unopened).toMatch(/isDispatch|isRunToCompletion/);
  });
  it('the usual value changes nothing', async () => {
    const model = await load(`part h { exhibit state st parallel { attribute :>> isDispatch = true; ${TWO} } }`);
    expect(walk(model).configs).toBe(4);
  });
});

describe('an event between two steps that need none', () => {
  /** On `e` to `b` and on to `c`; only an event `f` that comes in `b` leads to `x`. */
  const CHAIN = `part h { exhibit state st { entry; then a; state a; state b; state c; state x; state y;
    transition t0 first a accept e then b; transition t1 first b then c; transition t2 first b accept f then x; } }`;

  it('what only it leads to is undecided, and says why; the rest is told', async () => {
    const w = walk(await load(CHAIN));
    expect(w.exhaustive).toBe(true);
    expect(names(w.states.undecided)).toEqual(['x']);
    expect(names(w.states.unreachable)).toEqual(['y']);
    expect(names(w.states.reachable)).toEqual(['a', 'b', 'c']);
    expect(names(w.transitions.undecided)).toEqual(['t2']);
    expect(w.transitions.dead).toEqual([]);
    const said = reachLines(reachReport(await load(CHAIN)), { name: 'm.sysml' }).map((l) => l.text).find((t) => /undecided.*::x/.test(t));
    expect(said).toMatch(/between two steps/);
    expect(said).not.toMatch(/for ever/);
  });

  it('a run takes the steps first', async () => {
    expect(ends(await load(CHAIN), ['e', 'f'])).toEqual(['c']);
  });

  it('a property that depends on it is not told, one that does not is', async () => {
    const model = await load(CHAIN);
    expect(ask(model, 'absence', 'state x').claim).toBe('inconclusive');
    expect(ask(model, 'absence', 'state x').detail).toMatch(/between two steps/);
    expect(ask(model, 'absence', 'state y').claim).toBe('pass');
    expect(ask(model, 'absence', 'state c').claim).toBe('fail');
    expect(ask(model, 'cover', 'state x').claim).toBe('inconclusive');
    // From `x` nothing leads back to `c`; with the steps first there is no `x`.
    expect(ask(model, 'recovery', 'state c').claim).toBe('inconclusive');
    expect(ask(model, 'response', 'state b', 'state c').claim).toBe('inconclusive');
  });

  it('nor is a property told where the guard of such an event is not known', async () => {
    const machine = (guard: string): string => `part h { attribute x : Integer; attribute k : Integer := 0; exhibit state st { entry; then a; state a; state b; state c;
      transition t1 first a then b; transition t2 first a accept e if ${guard} then c; transition t3 first b accept stop then a; } }`;
    const open = await load(machine('x > 0'));
    expect(names(walk(open).states.undecided)).toEqual(['c']);
    expect([ask(open, 'absence', 'state c'), ask(open, 'cover', 'state c'), ask(open, 'existence', 'state b'), ask(open, 'response', 'state a', 'state b')].map((v) => v.claim)).toEqual(Array(4).fill('inconclusive'));
    const shut = await load(machine('k > 0'));
    expect([ask(shut, 'absence', 'state c'), ask(shut, 'cover', 'state c'), ask(shut, 'existence', 'state b'), ask(shut, 'response', 'state a', 'state b')].map((v) => v.claim)).toEqual(['pass', 'not-covered', 'pass', 'pass']);
  });

  // An event for A may come while B is between two actions: c is left (x is 3), B makes 4 of it, and then the guard is asked.
  it('nor where the runs that take one there are more than are followed; what no arrow leads to is', async () => {
    const model = await load(`part h { attribute x : Integer := 0; exhibit state st parallel {
      state A { entry; then C; state C { entry; then c; state c { exit assign x := 3; } } state one; state never; transition t1 first C accept e if x == 4 then one; }
      state B { entry; then b1; state b1; state b2; transition t2 first b1 accept stop do assign x := x + 1 then b2; } } }`);
    expect([names(walk(model).states.undecided), names(walk(model).states.unreachable)]).toEqual([['one'], ['never']]);
    expect([ask(model, 'absence', 'state one'), ask(model, 'cover', 'state one'), ask(model, 'absence', 'state never')].map((v) => v.claim)).toEqual(['inconclusive', 'inconclusive', 'pass']);
  });

  it('where the event leads to the same place both ways, all is told', async () => {
    const model = await load(CHAIN.replace('accept f then x', 'accept f then c'));
    expect(ask(model, 'existence', 'state c').claim).toBe('pass');
    expect(ask(model, 'response', 'state b', 'state c').claim).toBe('pass');
    expect(names(walk(model).states.unreachable)).toEqual(['x', 'y']);
  });

  it('a conformance that depends on it is not told, one that does not is', async () => {
    // On `e` to `b` and on to `c`. An `f` that comes in `b` leads Y back to `a`, where it takes `e` again, and X to `x`, where nothing does.
    const Y = `state def Y { entry; then a; state a; state b; state c; state d;
      transition t0 first a accept e then b; transition t1 first b then c; transition t2 first c accept f then d; transition t4 first b accept f then a; }`;
    const of = async (more: string) => {
      const model = await load(`${Y} state def X :> Y { state x; ${more} }`);
      reachReport(model); // (what is asked first is not the answer to what is asked next)
      return checkConformance(model, idOf(model, 'X'));
    };
    const parts = await of('transition :>> t4 first b accept f then x;');
    expect(parts.kind).toBe('inconclusive');
    expect((parts as { reason: string }).reason).toMatch(/between two steps/);
    expect((await of('transition t5 first a accept f then x;')).kind).toBe('pass');
  });

  it('nor is one between two actions of another region, however the walk came there', async () => {
    // First `e`: s6 to s5 with g = 1 on the way, on which s2 goes to s3; then g is 2. The next `e` takes s3 to itself, with g = 1 between
    // its exit and its entry: one more `e` that comes just there takes s5 to s6. At rest g is 2 and it does not.
    const w = walk(await load(`part h { attribute g : Integer := 0; exhibit state st parallel {
      state r1 { entry; then s2; state s2 { exit assign g := 2; } state s3 { entry assign g := 2; exit assign g := 1; }
        transition t0 first s2 if g == 1 then s3; transition t1 first s3 accept e do assign g := 1 then s3; }
      state r2 { entry; then s6; state s5 { entry assign g := 2; exit assign g := 3; } state s6 { exit assign g := (g + 3) % 4; }
        transition t2 first s6 accept e if g == 0 do assign g := (g + 2) % 4 then s5; transition t3 first s5 accept e if g == 1 then s6;
        transition t4 first s5 if g == 0 then s6; } } }`));
    expect(w.exhaustive).toBe(true);
    expect(names(w.transitions.undecided)).toEqual(['t3']);
    expect(names(w.transitions.dead)).toEqual(['t4']);
    expect(w.states.unreachable).toEqual([]);
  });

  /** The client sends `Req` at once. The server accepts it in `ready`; `idle` it leaves by itself or, with `at rest`, not at all. */
  const PAIR = (server: string): string => `item def Req;
    port def CP { out item rq : Req; } port def SP { in item rq : Req; }
    part def Client { port c : CP; exhibit state m { entry; then i; state i; state w; transition first i do send new Req() via c then w; } }
    part def Server { port s : SP; exhibit state m { entry; then idle; state idle; state ready; state busy; ${server}
      transition first ready accept Req via s then busy; } }
    part sys { part cl : Client; part se : Server; connection k connect cl.c to se.s; }`;
  const judged = async (server: string) => {
    const model = await load(PAIR(server));
    return checkInterfacePair(model, model.all().find((e) => e.eClass === 'ConnectionUsage' && e.attrs.isLibrary !== true)!.id);
  };

  it('two parts are not called incompatible over a message that comes where the receiver has a step due', async () => {
    const got = await judged('transition first idle then ready;');
    expect(got.kind).toBe('undecided');
    expect((got as { reason: string }).reason).toMatch(/between two steps/);
    // Where the receiver rests, nothing is open.
    expect((await judged('transition first idle accept wake then ready;')).kind).toBe('incompatible');
  });
});
