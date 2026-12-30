/**
 * What `reach` lists as reached where waits run beside each other: a state behind a wait that something else may end first is listed
 * only where some run comes to it in time. The times are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { reachReport } from '../../src/semantics/mc/explore';
import { reachMachineLines } from '../../src/semantics/mc/report-lines';

const reach = async (body: string) => {
  const { model } = await loadModelText(`package P { private import SI::*; private import ScalarValues::*; item def E; ${body} }`, { fileName: 'm.sysml' });
  const m = reachReport(model!).machines[0]!;
  const names = (xs: readonly { name: string }[]): string => xs.map((x) => x.name).join(' ');
  return {
    m, answer: m.answer, reached: names(m.states.reachable), open: names(m.states.undecided), never: names(m.states.unreachable),
    fired: m.transitions.fired, openSteps: names(m.transitions.undecided), noWayOut: names(m.deadlocks.map((d) => d.leaf)),
  };
};
/** `o` is left after 5 s; inside it i1, i2 and i3 one after the other. */
const inside = (first: string, second: string, outer = 'after 5 [s]', more = ''): string =>
  `entry; then o; state o { entry; then i1; state i1; state i2; state i3; transition t1 first i1 accept ${first} then i2; transition t2 first i2 accept ${second} then i3; } state f; transition t3 first o accept ${outer} then f; ${more}`;

describe('a state behind a wait inside a state that is left', () => {
  it.each([
    ['too late: 3 + 3 > 5', inside('after 3 [s]', 'after 3 [s]'), 'undecided', 'o i1 i2 f', 'i3', 't2'],
    ['in time: 2 + 2 < 5', inside('after 2 [s]', 'after 2 [s]'), 'yes', 'o i1 i2 i3 f', '', ''],
    ['in the same second: 2 + 3 = 5', inside('after 2 [s]', 'after 3 [s]'), 'yes', 'o i1 i2 i3 f', '', ''],
    ['an event comes at once: 0 + 3 < 5', inside('E', 'after 3 [s]'), 'yes', 'o i1 i2 i3 f', '', ''],
    ['two units: 3 s + 1 min > 61 s', inside('after 3 [s]', 'after 1 [min]', 'after 61 [s]'), 'undecided', 'o i1 i2 f', 'i3', 't2'],
    ['what comes after it is not told either', inside('after 3 [s]', 'after 3 [s]', 'after 5 [s]', 'state g; transition t4 first o.i3 accept E then g;'), 'undecided', 'o i1 i2 f', 'i3 g', 't2 t4'],
    ['the end of the state is in time', inside('after 2 [s]', 'after 2 [s]').replace('} state f;', 'transition t4 first i3 then done; } state f;').replace('state f;', 'state f; state g; transition t5 first o then g;'), 'yes', 'o i1 i2 i3 f g', '', ''],
    ['another way leads there', inside('after 3 [s]', 'after 3 [s]', 'after 5 [s]', 'transition t4 first f accept E then o.i3;'), 'undecided', 'o i1 i2 i3 f', '', 't2'],
  ])('%s', async (_name, text, answer, reached, open, openSteps) => {
    const total = text.split('transition ').length - 1;
    const found = { answer, reached, open, never: '', openSteps, fired: total - openSteps.split(' ').filter(Boolean).length };
    expect(await reach(`state def M { ${text} }`)).toMatchObject(found);
    expect(await reach(`part h { exhibit state M { ${text} } }`)).toMatchObject(found);
  });

  it('a wait inside it that changes its guard first is no run of it', async () => {
    // q is 1 from 2 s on, so what waits for 4 s with q = 0 is never taken.
    const text = (n: number): string => `part h { attribute q : Integer := 0; exhibit state M { entry; then o; state o { entry; then i1; state i1; state i2; transition t1 first i1 accept after ${n} [s] do assign q := 1 then i2; } state f; transition t2 first o accept after 4 [s] if q == 0 then f; } }`;
    expect(await reach(text(2))).toMatchObject({ answer: 'undecided', reached: 'o i1 i2', open: 'f', openSteps: 't2' });
    expect(await reach(text(4))).toMatchObject({ answer: 'yes', reached: 'o i1 i2 f' });
  });

  it('is not said to have no way out, and every line names it as not told', async () => {
    const r = await reach(`state def M { ${inside('after 3 [s]', 'after 3 [s]', 'after 5 [s]', 'state g; transition t4 first o.i3 accept E then g;')} }`);
    expect(r.noWayOut).toBe('f');
    const text = reachMachineLines(r.m, 0).map((l) => l.text).join('\n');
    expect(text).toContain('4 of 6 state(s) reachable; 2 of 4 transition(s) fired, 0 dead; 2 state(s) and 2 transition(s) undecided');
    expect(text).toMatch(/undecided +P::M::o::i3 — only after a wait/);
    expect(text).toMatch(/undecided +P::M::g — only after a wait/);
  });

  it('with states side by side each wait is counted from its own state', async () => {
    const side = 'state p parallel { state A { entry; then a; state a; state a2; transition t1 first a accept after 3 [s] then a2; } state B { entry; then b; state b; state b2; transition t2 first b accept after 5 [s] then b2; } }';
    expect(await reach(`state def M { entry; then p; ${side} }`)).toMatchObject({ answer: 'yes', open: '', openSteps: '' });
    // The whole is left after 4 s: b2 comes too late.
    expect(await reach(`state def M { entry; then p; ${side} state f; transition t3 first p accept after 4 [s] then f; }`)).toMatchObject({ answer: 'undecided', open: 'b2', openSteps: 't2', noWayOut: 'f' });
  });
});
