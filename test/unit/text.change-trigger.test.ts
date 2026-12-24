/**
 * The change trigger `accept when c` (SysML v2 §7.17.8, on a transition by §7.18.3): fires when `c` goes from false to true, and
 * at once where `c` is true already: the library's `Observation::ObserveChange` waits only `if not signalCondition()`. The expected
 * sets are worked out from the declarations.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { serializeElement } from '@text/serializer';
import { buildDiagram } from '@diagram/build';
import { reachReport } from '@semantics/mc/explore';
import { behaviourReport } from '@semantics/mc/patterns';
import { runStateMachine } from '@semantics/execute';

const load = async (body: string) => {
  const l = await loadModelText(`package P { item def Go; item def Back; port def IP { in item go : Go; } ${body} }`, { fileName: 'when.sysml' });
  return { m: l.model!, codes: l.report.diagnostics.map((d) => d.code) };
};
const machine = (body: string) => `state def M { attribute hot : ScalarValues::Boolean = false; attribute n : ScalarValues::Integer = 0; entry; then a; ${body} }`;
const walk = async (body: string) => {
  const { m, codes } = await load(machine(body));
  const [x] = reachReport(m).machines;
  const names = (l: readonly { name: string }[]) => l.map((s) => s.name.replace('P::M::', '')).sort();
  return { m, codes, x, exhaustive: x.exhaustive, unreachable: names(x.states.unreachable), dead: x.transitions.dead.length };
};
const STATES = 'state a; state b; state c;';

describe('accept when (SysML v2 §7.17.8)', () => {
  it('fires where the condition has become true, and where it is true on entry; never where it stays false', async () => {
    const set = await walk(`${STATES} transition first a accept Go do assign hot := true then b; transition first b accept when hot then c;`);
    expect(set).toMatchObject({ codes: [], exhaustive: true, unreachable: [], dead: 0 });
    const never = await walk(`${STATES} transition first a accept Go then b; transition first b accept when hot then c;`);
    expect(never).toMatchObject({ codes: [], exhaustive: true, unreachable: ['c'], dead: 1 });
    // True on entry: ObserveChange sends the signal at once.
    const already = await walk(`${STATES} transition first a accept when n == 0 then b; transition first b accept Go then c;`);
    expect(already).toMatchObject({ codes: [], exhaustive: true, unreachable: [], dead: 0 });
  });

  it('counts to a compound condition, in the shorthand as in the long form', async () => {
    // Two rounds of a -> b make n = 2, then b leaves; a third is never taken, since `Go` is accepted while n < 2 only.
    const round = 'transition first a accept Go if n < 2 do assign n := n + 1 then b; transition first b accept Back then a;';
    for (const last of ['transition first b accept when n >= 2 and not hot then c;', '']) {
      const states = last === '' ? 'state a; state c; state b; accept when n >= 2 and not hot then c;' : STATES;
      const r = await walk(`${states} ${round} ${last}`);
      expect(r).toMatchObject({ codes: [], exhaustive: true, unreachable: [], dead: 0 });
    }
  });

  it('does not come before the other events of the state: each can be the first', async () => {
    // Read as an untriggered transition, `when` would always be taken first, and `Go` would be dead.
    const r = await walk(`${STATES} transition first a accept when n == 0 then b; transition first a accept Go then c;`);
    expect(r).toMatchObject({ exhaustive: true, unreachable: [], dead: 0 });
  });

  it('is an event of the state that waits for it: no other state is said to ignore it', async () => {
    const r = await walk(`${STATES} transition first a accept Go then b; transition first b accept when hot then c;`);
    expect(r.x.eventCompleteness?.alphabet).toEqual(['Go']);
  });

  it('is run by the interpreter only where the condition holds', async () => {
    const { m } = await load(machine(`${STATES} transition first a accept Go do assign hot := true then b; transition first b accept when hot then c; transition first a accept when hot then c;`));
    const id = m.all().find((e) => e.declaredName === 'M')!.id;
    const ends = (events: string[]) => m.get(runStateMachine(m, id, events).finalState!)?.declaredName;
    expect(ends(['when hot'])).toBe('a');
    expect(ends(['Go', 'when hot'])).toBe('c');
  });

  it('a property over it is decided, and can name it', async () => {
    const { m } = await load(machine(`${STATES} transition first a accept Go do assign hot := true then b; transition first b accept when hot then c;`));
    const id = m.all().find((e) => e.declaredName === 'M')!.id;
    const verdict = (pattern: string) => behaviourReport(m, { machineId: id, pattern }).properties.map((r) => r.claim);
    expect(verdict('pattern=cover, scope=globally, p=trigger when hot')).toEqual(['covered']);
    expect(verdict('pattern=absence, scope=globally, p=state c')).toEqual(['fail']);
    // Every maximal run ends in c: `Go`, then the change.
    expect(verdict('pattern=existence, scope=globally, p=state c')).toEqual(['pass']);
  });

  it('is saved as written, and shown once in the diagram', async () => {
    const { m } = await load(machine(`${STATES} transition t first a accept when n > 2 do assign hot := true then b;`));
    const text = serializeElement(m, m.roots().find((r) => r.attrs.isLibrary !== true)!.id);
    expect(text).toContain('transition t first a accept when n > 2 do assign hot := true then b;');
    const graph = JSON.stringify(buildDiagram(m, 'state'));
    expect(graph).toContain('when n > 2');
    expect(graph).not.toContain('[n > 2]');
  });

  it('is refused with a guard or a port beside it, and in an action; a bare `accept when` is an event of that name', async () => {
    for (const acc of ['accept when hot if n > 0', 'accept when hot via p']) {
      const r = await load(`part def H { port p : IP; ${machine(`${STATES} transition first a ${acc} then b;`)} }`);
      expect(r.codes, acc).toContain('mapper/state-form-unread');
      expect(r.m.all().filter((e) => e.eClass === 'TransitionUsage' && e.attrs.isLibrary !== true), acc).toEqual([]);
    }
    expect((await load('action def A { attribute hot : ScalarValues::Boolean; accept when hot if hot; }')).codes).toContain('mapper/accept-trigger-kind-unread');
    const bare = await load(machine(`${STATES} transition first a accept when then b;`));
    expect(bare.m.all().find((e) => e.eClass === 'TransitionUsage' && e.attrs.isLibrary !== true)!.attrs).toMatchObject({ trigger: 'when' });
    // The words stay names.
    expect((await load('part def at { attribute at : ScalarValues::Integer = 1; assert constraint { at > 0 } }')).codes).toEqual([]);
    expect((await load('part def when { attribute when : ScalarValues::Integer = 1; assert constraint { when > 0 } }')).codes).toEqual([]);
  });

  it('is not walked where the condition can change during the wait, with the reason', async () => {
    const inside = await walk(`state a { entry; then a1; state a1; state a2; transition first a1 accept Go do assign hot := true then a2; transition first a2 accept Go do assign hot := false then a1; } state b; transition first a accept when hot then b;`);
    expect(inside.exhaustive).toBe(false);
    expect(JSON.stringify(inside.x.unsupported)).toMatch(/states of its own.*sent all the same/);
    const beside = await walk(`state a; transition first a accept Go then q; state q parallel { state r1 { entry; then x; state x; state y; transition first x accept when hot then y; } state r2 { entry; then u; state u; state v; transition first u accept Back do assign hot := true then v; } }`);
    expect(beside.exhaustive).toBe(false);
    expect(JSON.stringify(beside.x.unsupported)).toMatch(/beside another region.*sent all the same/);
  });
});

describe('accept at (SysML v2 §7.17.8)', () => {
  // Triggers::TimeSignal is sent when the clock's time equals the instant: at a time this tool does not know, or never, where it has
  // passed before the state is entered. So every event order is walked, and nothing that needs the instant to come is claimed.
  const AT = `${STATES} state d; transition first a accept at due then b; transition first a accept Go then c;`;
  const V = 'attribute due : ScalarValues::Integer;';
  const at = async () => {
    const { m, codes } = await load(`${V} ${machine(AT)}`);
    return { m, codes, id: m.all().find((e) => e.declaredName === 'M')!.id };
  };

  it('is read on a transition, long form and shorthand, and saved as written', async () => {
    const long = await at();
    expect(long.codes).toEqual([]);
    expect(serializeElement(long.m, long.m.roots().find((r) => r.attrs.isLibrary !== true)!.id)).toContain('first a accept at due then b;');
    const short = await load(`${V} ${machine('state a; accept at due + 5 then b; state b;')}`);
    expect(short.codes).toEqual([]);
    expect(short.m.all().find((e) => e.eClass === 'TransitionUsage' && e.attrs.isLibrary !== true)!.attrs).toMatchObject({ timeTrigger: 'due + 5', timeTriggerAt: true });
    expect(JSON.stringify(buildDiagram(short.m, 'state'))).toContain('at due + 5');
  });

  it('what no run reaches is decided; what needs the instant to come is not', async () => {
    const { m, id } = await at();
    const [x] = reachReport(m).machines;
    expect([x.exhaustive, x.states.unreachable.map((s) => s.name)]).toEqual([true, ['d']]);
    const claim = (pattern: string) => behaviourReport(m, { machineId: id, pattern }).properties[0].claim;
    expect(claim('pattern=absence, scope=globally, p=state d')).toBe('pass');
    expect(claim('pattern=absence, scope=globally, p=state b')).toBe('inconclusive');
    expect(claim('pattern=cover, scope=globally, p=state b')).toBe('inconclusive');
    expect(claim('pattern=recovery, scope=globally, p=state a')).not.toBe('pass');
    expect(claim('pattern=existence, scope=globally, p=state b')).toBe('inconclusive');
  });

  it('is not run by the interpreter, and says why', async () => {
    const { m, id } = await at();
    expect(runStateMachine(m, id, ['Go']).unopened).toMatch(/`accept at due`.*an instant of a clock/);
  });
});
