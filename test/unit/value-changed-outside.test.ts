/**
 * A value the machine reads that something beside it may change while it runs is not known to a walk of the machine alone. `st` waits
 * for `g == 1`, and `k` of the same part sets it: the state behind that guard was called unreachable, over the whole graph. What rests
 * on such a value is withheld, with the value and who changes it; the rest stays, and so does what holds as long as the other cannot
 * have moved.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { executionReport, simulationReport } from '../../src/api/analytics';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def E; item def F; ${body} }`, { fileName: 'm.sysml' })).model;
const id = (m: any, n: string): string => m.all().find((x: any) => x.declaredName === n && x.attrs.isLibrary !== true).id;

const K = 'exhibit state k { entry; then k1; state k1; state k2; transition first k1 accept E do assign g := 1 then k2; }';
const st = (guard: string, then = ''): string => `exhibit state st { entry; then a; state a; state b; state c; transition t first a accept E ${guard} then b; ${then} }`;
const part = (...body: string[]): string => `part def H { attribute g : Integer := 0; ${body.join(' ')} }`;

/** What the walk of `st` says: exhaustive, reached, unreachable, dead, and why a guard is not decided. */
const walk = async (body: string): Promise<{ whole: boolean; reached: string[]; unreachable: string[]; dead: number; why: string }> => {
  const m = await load(body);
  const r = reachReport(m, { scopeId: id(m, 'st') }).machines[0]!;
  return {
    whole: r.exhaustive,
    reached: r.states.reachable.map((s) => s.name),
    unreachable: r.states.unreachable.map((s) => s.name),
    dead: r.transitions.dead.length,
    why: r.undeterminedGuards.map((g) => g.why ?? '').join(' '),
  };
};
const ask = async (body: string, ...claims: string[]): Promise<string[]> => {
  const m = await load(body);
  return claims.map((c) => {
    const [pattern, p] = c.split(/ (.*)/);
    return behaviourReport(m, { machineId: id(m, 'st'), pattern: `pattern=${pattern}, scope=globally, p=${p}` }).properties[0]!.claim;
  });
};

describe('a value changed beside the machine', () => {
  it('leaves nothing unreachable or dead behind a guard that reads it, and names it and who changes it', async () => {
    const r = await walk(part(K, st('if g == 1')));
    expect(r).toMatchObject({ whole: false, reached: ['a'], unreachable: [], dead: 0 });
    expect(r.why).toContain('`P::H::k` changes `g`');
  });

  it('is what the machine has it for as long as the other cannot have moved', async () => {
    // Both may take the first event, `st` before `k`; `c` needs a value of `g` that the run cannot tell by then.
    expect(await walk(part(K, st('if g == 0', 'transition u first b accept F if g == 0 then c;')))).toMatchObject({ whole: false, reached: ['a', 'b'], unreachable: [] });
  });

  it('takes nothing from what does not read it', async () => {
    expect(await walk(part(K, st('', 'transition u first b accept F then c;')))).toMatchObject({ whole: true, reached: ['a', 'b', 'c'], unreachable: [] });
    expect(await walk(part('attribute h : Integer := 0;', K, st('if h == 1')))).toMatchObject({ whole: true, unreachable: ['b', 'c'] });
    expect(await walk(part(K, st('if g == 1', 'transition u first a accept F then c;')))).toMatchObject({ whole: false, reached: ['a', 'c'], unreachable: [] });
  });

  const G1 = st('if g == 1');
  const others: Record<string, string> = {
    'an action the part performs': part('perform action act { assign g := 1; }', G1),
    'an action by its definition, over a parameter': part('action def A { inout x : Integer; assign x := 1; } perform action act : A { inout x = g; }', G1),
    'a machine by its definition': part('state def K { entry; then k1; state k1 { do assign g := 1; } } exhibit state k : K;', G1),
    'the part around, by a path': `${part(G1)} part o { part h : H; perform action far { assign h.g := 1; } }`,
    'a machine of the part around, by a path': `part o { part h { attribute g : Integer := 0; ${G1} } exhibit state k { entry; then k1; state k1 { entry assign h.g := 1; } } }`,
    'a part inside': part(G1, 'part i { perform action far { assign g := 1; } }'),
    'another part, by a reference': `${part(G1)} part h : H; part q { ref part r : H; perform action far { assign r.g := 1; } }`,
    'another name for it': `${part(G1)} part h : H { attribute r :>> g; perform action act { assign r := 1; } }`,
    'a binding': part('attribute z : Integer := 0; bind g = z; perform action act { assign z := 1; }', G1),
    'a flow': part('attribute o : Integer := 1; flow from o to g;', G1),
  };
  for (const [what, body] of Object.entries(others)) {
    it(`is found where it is changed by ${what}`, async () => {
      const r = await walk(body);
      expect([r.whole, r.unreachable, r.dead]).toEqual([false, [], 0]);
      expect(r.why).toContain('changes `g` beside this machine');
    });
  }

  const B = 'state a; state b; transition t first a accept E';
  const inner = 'part i { attribute n : Integer := 0; exhibit state k { entry; then k1; state k1; state k2; transition first k1 accept E do assign n := 1 then k2; } }';
  const byPath: Record<string, string> = {
    'in a guard': `${inner} exhibit state st { entry; then a; ${B} if i.n == 1 then b; }`,
    'in the guard of a machine that has it under another name': `part def I { attribute n : Integer := 0; perform action act { assign n := 1; } } part i : I { attribute r :>> n; } exhibit state st { entry; then a; ${B} if i.r == 1 then b; }`,
    'two parts further in': `part j { ${inner} } exhibit state st { entry; then a; ${B} if j.i.n == 1 then b; }`,
    'in an effect': `${inner} exhibit state st { entry; then a; state c; ${B} do assign g := i.n then c; transition u first c accept F if g == 1 then b; }`,
    'in an entry': `${inner} exhibit state st { entry; then a; state c { entry assign g := i.n; } ${B} then c; transition u first c accept F if g == 1 then b; }`,
    'in a wait': `${inner} exhibit state st { entry; then a; state a; state b; transition t first a accept when i.n == 1 then b; }`,
  };
  for (const [where, body] of Object.entries(byPath)) {
    it(`is found where the machine reads it by a path ${where}`, async () => {
      const r = await walk(part(body));
      expect([r.whole, r.unreachable, r.dead]).toEqual([false, [], 0]);
    });
  }
  it('is found by a path in a property', async () => {
    expect(await ask(part(`${inner} exhibit state st { entry; then a; ${B} then b; }`), 'absence i.n == 1')).toEqual(['inconclusive']);
  });

  const TWICE = 'entry; then a; state a; state b; state c; transition t first a accept E do assign g := g + 1 then b; transition u first b accept E if g == 2 then c;';
  const instances: Record<string, [string, boolean]> = {
    'two parts by a multiplicity': [part(`part p[2] { exhibit state st { ${TWICE} } }`), true],
    'a definition used in two parts of one owner': [part(`state def st { ${TWICE} } part p { exhibit state u : st; } part q { exhibit state v : st; }`), true],
    'a part definition used twice in the owner': [part(`part def I { exhibit state st { ${TWICE} } } part p : I; part q : I;`), true],
    'two parts that bind it to one value': [`part def I { attribute g : Integer; exhibit state st { ${TWICE.replace('g + 1', '1')} } } part o { attribute v : Integer := 0; part p : I { attribute :>> g = v; } part q : I { attribute :>> g = v; } }`, true],
    'one part': [part(`part p { exhibit state st { ${TWICE} } }`), false],
    'two parts with a value each': [`${part(`exhibit state st { ${TWICE} }`)} part p : H; part q[3] : H;`, false],
  };
  for (const [what, [body, shared]] of Object.entries(instances)) {
    it(`is ${shared ? '' : 'not '}found where the machine itself is that of ${what}`, async () => {
      const r = await walk(body);
      expect([r.whole, r.reached, r.unreachable]).toEqual(shared ? [false, ['a', 'b'], []] : [true, ['a', 'b'], ['c']]);
      if (shared) expect(r.why).toContain('another instance of `');
    });
  }

  // The part is there from when its state is entered on, and what came before that is not in a walk of its machine.
  const late: Record<string, string> = {
    'a part written in a state': 'state s9 { part p { exhibit state st { entry; then a; state a; state b; transition t first a accept E if g == 0 then b; } } }',
    'the definition of a part in a state': 'state s9 { part p : Q; }',
    'a part that one in a state is a kind of': 'state s9 { part p :> q0; }',
  };
  for (const [what, s9] of Object.entries(late)) {
    it(`is not known from the start on to the machine of ${what}`, async () => {
      const q = 'exhibit state st { entry; then a; state a; state b; transition t first a accept E if g == 0 then b; }';
      const text = part(`${s9.includes(': Q') ? `part def Q { ${q} }` : s9.includes('q0') ? `abstract part q0 { ${q} }` : ''} exhibit state o { entry; then s1; state s1; ${s9} transition first s1 accept F do assign g := 2 then s9; }`);
      const r = await walk(text);
      expect([r.whole, r.reached, r.unreachable]).toEqual([false, ['a'], []]);
      expect(await ask(text, 'absence g == 0')).toEqual(['inconclusive']);
    });
  }
  it('is not known to the machine of a part in a state that changed it when it ran before', async () => {
    const r = await walk(part(`exhibit state o { entry; then s1; state s1; state s9 { part p { exhibit state st { ${TWICE} } } } transition first s1 accept F then s9; transition first s9 accept F then s1; }`));
    expect([r.whole, r.reached, r.unreachable]).toEqual([false, ['a', 'b'], []]);
  });
  it('is known to the machine of a part in a state where it is of that part, or nothing changes it', async () => {
    const inState = (own: string, guard: string): string => part(`exhibit state o { entry; then s1; state s1; state s9 { part p { ${own} exhibit state st { entry; then a; state a; state b; transition t first a accept E if ${guard} then b; } } } transition first s1 accept F do assign y := 2 then s9; } attribute y : Integer := 0;`);
    for (const text of [inState('attribute n : Integer := 0;', 'n == 1'), inState('', 'g == 1')]) {
      const r = await walk(text);
      expect([r.whole, r.unreachable]).toEqual([true, ['b']]);
    }
  });

  it('says of the machine of a part in a state that it runs only while that state is active', async () => {
    const m = await load('part h { exhibit state st { entry; then a; state a { part p { exhibit state q { entry; then c; state c; state d; transition u first c accept E then d; } } } state b; transition t first a accept E then b; } }');
    const [outer, q] = reachReport(m, {}).machines;
    expect(q!.qualification).toContain('it runs only while `P::h::st::a` is active');
    expect(outer!.qualification).not.toContain('only while');
    expect(behaviourReport(m, { machineId: id(m, 'q'), pattern: 'pattern=cover, scope=globally, p=state d' }).properties[0]!.qualification).toContain('it runs only while `P::h::st::a` is active');
  });

  it('is not one of another part that has the same name, nor what the machine itself performs', async () => {
    const other = 'part q { attribute g : Integer := 0; perform action act { assign g := 1; } }';
    expect(await walk(`${part(st('if g == 1'))} ${other}`)).toMatchObject({ whole: true, unreachable: ['b', 'c'] });
    const own = 'action act { assign g := 1; } exhibit state st { entry; then a; state a { entry act; } state b; transition t first a accept E if g == 1 then b; }';
    expect(await walk(part(own))).toMatchObject({ whole: true, reached: ['a', 'b'] });
    expect((await walk(part(own.replace('action act', 'perform action act').replace('g == 1', 'g == 0')))).unreachable).toEqual([]);
  });

  it('is not one that each of two machines of one definition has for itself', async () => {
    const body = (inner: string, outer: string): string => `state def K { ${inner} entry; then k1; state k1; state k2; transition first k1 accept E do assign g := 1 then k2; } part h { ${outer} exhibit state o : K; exhibit state st : K { state b; transition first k1 accept F if g == 1 then b; } }`;
    expect(await walk(body('attribute g : Integer := 0;', ''))).toMatchObject({ whole: true, unreachable: ['b'] });
    const shared = await walk(`part h { attribute g : Integer := 0; ${body('', '').replace('part h { ', '')}`);
    expect([shared.whole, shared.unreachable]).toEqual([false, []]);
  });

  it('reaches what the machine works out from it, and a wait for a change', async () => {
    expect(await walk(part('attribute y : Integer := 0;', K, st('do assign y := g', 'transition u first b accept F if y == 1 then c;')))).toMatchObject({ whole: false, reached: ['a', 'b'], unreachable: [] });
    expect(await walk(part(K, 'exhibit state st { entry; then a; state a; state b; transition t first a accept when g == 1 then b; }'))).toMatchObject({ whole: false, reached: ['a'], unreachable: [] });
  });

  it('is not known to a region of a parallel state, and the other region goes on', async () => {
    const r = await walk(part(K, 'exhibit state st parallel { state r1 { entry; then a; state a; state b; transition t first a accept E if g == 1 then b; } state r2 { entry; then c; state c; state d; transition u first c accept F then d; } }'));
    expect([r.whole, r.unreachable]).toEqual([false, []]);
    expect(r.reached).toContain('d');
  });

  it('decides no property that reads it, but one broken before the other can have moved', async () => {
    const body = part(K, st('', 'transition u first b accept F then c;'));
    expect(await ask(body, 'absence g == 1', 'absence g == 0', 'absence state c', 'universality g == 0', 'existence g == 1', 'cover g == 1', 'cover g == 0')).toEqual([
      'inconclusive', 'fail', 'fail', 'inconclusive', 'inconclusive', 'inconclusive', 'covered',
    ]);
  });

  it('is said by a run, which is of the machine alone', async () => {
    const m = await load(part(K, st('if g == 1')));
    const alone = 'the run is of this machine alone: `P::H::k` changes `g`, which it reads';
    const [k, s] = executionReport(m).stateMachines;
    expect(k!.undecided).toBeUndefined();
    expect(s!.undecided!.join()).toContain(alone);
    expect(s!.complete).toBe(false);
    expect(simulationReport(m, 'st').trace!.samples.at(-1)!.undecided!.join()).toContain(alone);
  });
});

describe('a value the do action of a state changes', () => {
  const C = 'entry; then c; state c { do assign g := 1; } state d; state D;';
  const m = (body: string): string => part(`exhibit state st { ${body} }`);

  it('may not have been given when an event comes, also after the state is left', async () => {
    const r = await walk(m(`${C} transition first c accept E if g == 0 then D; transition first c accept E if g == 1 then d;`));
    expect(r).toMatchObject({ whole: false, reached: ['c', 'd'], unreachable: [], dead: 0 });
    expect(r.why).toContain('the do action of `P::H::st::c` changes `g`');
    expect(await walk(m(`${C} transition first c accept E then d; transition first d accept F if g == 0 then D;`))).toMatchObject({ whole: false, reached: ['c', 'd'], unreachable: [] });
    expect(await walk(m('entry; then c; state c { do assign g := 1; entry; then i; state i; state j; transition first i if g == 0 then j; }'))).toMatchObject({ whole: false, unreachable: [] });
  });

  it('is there where the state is left because it is done, or the value is given anew', async () => {
    expect(await walk(m(`${C} transition first c if g == 0 then D; transition first c if g == 1 then d;`))).toMatchObject({ whole: true, reached: ['c', 'd'], unreachable: ['D'] });
    expect(await walk(m(`${C} transition first c accept E do assign g := 2 then d; transition first d accept F if g == 0 then D;`))).toMatchObject({ whole: true, reached: ['c', 'd'], unreachable: ['D'] });
  });

  // Without an action an event may come first too, but only between two steps that need none: neither reached nor unreachable.
  it('leaves time for an event before a transition that waits for the action to be done', async () => {
    const both = 'transition first c accept E then D; transition first c then d;';
    expect(await walk(m(`${C} ${both}`))).toMatchObject({ whole: true, reached: ['c', 'd', 'D'], unreachable: [], dead: 0 });
    expect(await walk(m(`${C.replace('do assign g := 1;', '')} ${both}`))).toMatchObject({ whole: true, reached: ['c', 'd'], unreachable: [], dead: 0 });
  });

  it('passes no property that reads it, and still breaks one', async () => {
    expect(await ask(m(`${C} transition first c accept E then d;`), 'universality g <= 1', 'absence g == 1', 'absence state D')).toEqual(['inconclusive', 'fail', 'pass']);
  });
});
