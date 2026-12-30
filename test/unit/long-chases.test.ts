/**
 * Steps without an event, one after the other: the text sets no limit to them. A state the hundredth comes to is reached; where they
 * go on for ever the walk says that it was cut off, and tells no absence.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { checkProperty } from '../../src/semantics/mc/patterns';

type Asked = [pattern: string, p: string, more?: Record<string, string>];

async function machine(body: string): Promise<any> {
  const text = `package P { private import ScalarValues::*; item def go; item def e2; part def H { attribute n : Integer := 0; exhibit state st { ${body} } } }`;
  const model = (await loadModelText(text, { fileName: 'm.sysml' })).model!;
  const id = model.all().find((x) => x.declaredName === 'st')!.id;
  const m = reachReport(model, { machineId: id } as any).machines[0]!;
  return {
    exhaustive: m.exhaustive,
    reached: m.states.reachable.map((s: any) => s.name),
    undecided: (m.states.undecided ?? []).map((s: any) => s.name),
    unreached: m.states.unreachable.map((s: any) => s.name),
    dead: m.transitions.dead.map((t: any) => t.name),
    ask: ([pattern, p, more]: Asked) => checkProperty(model, id, { pattern, scope: 'globally', p, source: 'flag', ...more } as any),
    run: (...events: string[]) => {
      const r = runStateMachine(model, id, events);
      return { at: model.get(r.finalState!)?.declaredName, n: r.valueStore.get('n'), cut: r.completionBudgetHit === true };
    },
  };
}

const LOOP = `transition t1 first a if n < 100 do assign n := n + 1 then a; transition t2 first a if n == 100 then b;`;
const AT_ONCE = `entry; then a; state a; state b; ${LOOP}`;
const ON_AN_EVENT = `entry; then s; state s; state a; state b; transition t0 first s accept go then a; ${LOOP}`;
const BESIDE_A_CYCLE = `${ON_AN_EVENT} state c; state d; transition t3 first s accept e2 then c; transition t4 first c then d; transition t5 first d then c;`;
const BEFORE_A_CYCLE = `entry; then a; state a; state b; state c; ${LOOP} transition t4 first b then c; transition t5 first c then b;`;
const FOR_EVER = `entry; then a; state a; state b; transition t1 first a if n >= 0 do assign n := n + 1 then a; transition t2 first a if n == -1 then b;`;

describe('a state a long row of steps without an event comes to', () => {
  for (const [name, body] of Object.entries({ AT_ONCE, ON_AN_EVENT, BESIDE_A_CYCLE, BEFORE_A_CYCLE })) {
    it(`is reached: ${name}`, async () => {
      const m = await machine(body);
      expect([m.exhaustive, m.unreached, m.dead]).toEqual([true, [], []]);
      expect(m.ask(['absence', 'state b']).claim).toBe('fail');
      expect(m.ask(['cover', 'n == 100']).claim).toBe('covered');
      expect(m.ask(['universality', 'n < 65']).claim).toBe('fail');
      expect(m.ask(['absence', 'n == 101']).claim).toBe('pass');
      expect(m.ask(['bounded-existence', 'fires t1', { n: '99' }]).claim).toBe('fail');
      expect(m.ask(['bounded-existence', 'fires t1', { n: '100' }]).claim).toBe('pass');
    });
  }

  it('and the run of the machine comes to it', async () => {
    expect((await machine(AT_ONCE)).run()).toEqual({ at: 'b', n: 100, cut: false });
    expect((await machine(ON_AN_EVENT)).run('go')).toEqual({ at: 'b', n: 100, cut: false });
  });

  it('or a state that is never reached is said so, over the whole', async () => {
    const m = await machine(`${ON_AN_EVENT} state e; transition t6 first b if n == 7 then e;`);
    expect([m.exhaustive, m.unreached, m.dead]).toEqual([true, ['e'], ['t6']]);
    expect(m.ask(['absence', 'state e']).claim).toBe('pass');
  });
});

describe('steps without an event that go on for ever', () => {
  it('cut the walk off, and nothing is told of what was not reached', async () => {
    const m = await machine(FOR_EVER);
    expect([m.exhaustive, m.unreached, m.dead]).toEqual([false, [], []]);
    const v = m.ask(['absence', 'state b']);
    expect([v.claim, v.exhaustive]).toEqual(['inconclusive', false]);
    expect(v.detail).toContain('the configuration bound was reached');
    expect(m.ask(['universality', 'n < 65']).claim).toBe('fail');
    expect(m.run().cut).toBe(true);
  });
});

describe('an event that leaves a cycle of steps without one', () => {
  const round = (on: string): string => `entry; then s; state s; state a; state b; state c; state d; state u; transition t0 first s accept go then a;
    transition t1 first a then b; transition t2 first b then a; transition t3 first ${on} accept e2 then c; transition t4 first c accept go then d; transition t5 first s accept e2 if 1 > 2 then u;`;

  // How the length of the cycle divides the budget of the simulator told the two apart: from `b` the states were called unreachable.
  for (const on of ['a', 'b']) {
    it(`leads to what is told neither reached nor unreachable, from either state of the cycle: ${on}`, async () => {
      const m = await machine(round(on));
      expect([m.exhaustive, m.reached, m.undecided, m.unreached, m.dead]).toEqual([true, ['s', 'a', 'b'], ['c', 'd'], ['u'], ['t5']]);
      for (const asked of [['absence', 'state c'], ['cover', 'state d'], ['absence', 'fires t3']] as Asked[]) {
        const v = m.ask(asked);
        expect([v.claim, v.exhaustive], asked.join()).toEqual(['inconclusive', false]);
        expect(v.detail, asked.join()).toContain('the standard does not say that it must');
      }
      expect(m.ask(['absence', 'state u']).claim).toBe('pass');
      expect(m.ask(['absence', 'state b']).claim).toBe('fail');
    });
  }

  // The chain from `a` has no end either.
  for (const [what, ways] of Object.entries({
    'the way into it': 'transition t1 first a then b; transition t2 first b then b;',
    'a longer way into it': 'transition t1 first a then x; transition t2 first x then b; transition t3 first b then d; transition t4 first d then b;',
    'a state from which one way comes to rest and one does not': 'transition t1 first a then x; transition t2 first a then b; transition t3 first b then b;',
  })) {
    it(`and so does one that leaves ${what}`, async () => {
      const m = await machine(`entry; then a; state a; state b; state c; state d; state x; ${ways} transition t first a accept go then c;`);
      expect([m.exhaustive, m.undecided, m.unreached.includes('c'), m.dead]).toEqual([true, ['c'], false, []]);
      for (const asked of [['absence', 'state c'], ['cover', 'state c'], ['existence', 'state c']] as Asked[]) expect(m.ask(asked).claim, asked.join()).toBe('inconclusive');
    });
  }

  // Nothing in the standard has a run take the steps without an event first (KerML 9.2.11.1), be there an end to them or not.
  it('and so does one that leaves a chain that comes to rest', async () => {
    const m = await machine('entry; then a; state a; state c; state x; transition t1 first a then x; transition t first a accept go then c;');
    expect([m.exhaustive, m.undecided, m.unreached, m.dead]).toEqual([true, ['c'], [], []]);
    expect(m.ask(['absence', 'state c']).claim).toBe('inconclusive');
  });
});
