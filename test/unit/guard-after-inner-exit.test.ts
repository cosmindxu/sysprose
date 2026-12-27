/**
 * When the guard of a state with states inside is asked. "StateTransitionPerformances require their guards to happen after the
 * nonDoMiddle Step of the transitionLinkSource (all the middle Performances except for do) and before the exit Step" (KerML
 * 9.2.11.1): after the states inside are left, and their exit actions done. The tool asks it before. Where an exit action of one
 * of them changes what the guard says, the two readings part, and nothing is claimed that hangs on it.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runStateMachine } from '../../src/semantics/execute';
import { exploreMachine, reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def e; part h { attribute x : Integer := 0; ${body} } }`, { fileName: 'g.sysml' })).model;
const named = (m: any, n: string): any => m.all().find((x: any) => x.declaredName === n && x.attrs.isLibrary !== true);
const claims = (m: any): { unreachable: string[]; dead: number; one: string; run: any; undecided: number; exhaustive: boolean } => {
  const st = named(m, 'st').id;
  const r = reachReport(m, {}).machines[0]!;
  return {
    unreachable: r.states.unreachable.map((s: any) => s.name),
    dead: r.transitions.dead.length,
    one: behaviourReport(m, { machineId: st, pattern: 'pattern=absence, scope=globally, p=state one' }).properties[0]!.claim,
    run: runStateMachine(m, st, ['e']),
    undecided: r.undeterminedGuards.length,
    exhaustive: exploreMachine(m, st).exhaustive,
  };
};
const leave = (guard: string): string => `state one; transition t first C accept e if ${guard} then one;`;
const machine = (exit: string, guard: string, more = ''): string => `exhibit state st { entry; then C; state C { entry; then c; ${more} state c { ${exit} } } ${leave(guard)} }`;

describe('the guard of a state with states inside', () => {
  it('is not decided where leaving one of them changes what it says', async () => {
    for (const guard of ['x == 1', 'x == 0']) {
      const m = await load(machine('exit assign x := 1;', guard));
      const c = claims(m);
      expect(c.unreachable, guard).toEqual([]);
      expect(c.dead, guard).toBe(0);
      expect(c.one, guard).toBe('inconclusive');
      expect(c.undecided, guard).toBe(1);
      // A run goes on by its own reading, and says that it is one.
      expect(c.run.activeStates.map((s: string) => m.get(s).declaredName), guard).toEqual([guard === 'x == 0' ? 'one' : 'c']);
      expect(c.run.undecided.join(' '), guard).toMatch(/one reading of the text.*exit action.*KerML 9\.2\.11\.1/);
      const said = reachReport(m, {}).diagnostics.map((f: any) => f.message).join(' ');
      expect(said, guard).toMatch(/exit action of a state inside .*KerML 9\.2\.11\.1/);
    }
  });

  it('is not decided either where the state is left from regions inside it', async () => {
    const m = await load(`exhibit state st { entry; then C; state C parallel { state r { entry; then r1; state r1 { exit assign x := 1; } } state s { entry; then s1; state s1; } } ${leave('x == 1')} }`);
    const c = claims(m);
    expect([c.unreachable, c.one, c.undecided]).toEqual([[], 'inconclusive', 1]);
    expect(c.run.activeStates.map((s: string) => m.get(s).declaredName)).not.toContain('one');
    expect(c.run.undecided.join(' ')).toMatch(/KerML 9\.2\.11\.1/);
  });

  it('is not decided in a region of a parallel state, whatever another region does between', async () => {
    const m = await load(`exhibit state st parallel { state A { entry; then C; state C { entry; then c; state c { exit assign x := 3; } } ${leave('x == 4')} } state B { entry; then b1; state b1; state b2 { entry assign x := x + 1; } transition first b1 accept e then b2; } }`);
    const c = claims(await load(`exhibit state st parallel { state A { entry; then C; state C { entry; then c; state c { exit assign x := 3; } } ${leave('x == 4')} } state B { entry; then b1; state b1; state b2; transition first b1 accept e do assign x := x + 1 then b2; } }`));
    expect(claims(m).unreachable).toEqual([]);
    expect([c.unreachable, c.one]).toEqual([[], 'inconclusive']);
  });

  it('is decided where both readings say the same', async () => {
    const same = claims(await load(machine('exit assign x := 1;', 'x < 5')));
    expect([same.undecided, same.exhaustive, same.one]).toEqual([0, true, 'fail']);
    const own = claims(await load(machine('', 'x == 1', 'exit assign x := 1;')));
    expect([own.undecided, own.unreachable]).toEqual([0, ['one']]);
    const inner = claims(await load(`exhibit state st { entry; then C; state C { entry; then c; state c; state d { exit assign x := 1; } } ${leave('x == 1')} }`));
    expect([inner.undecided, inner.unreachable]).toEqual([0, ['d', 'one']]);
  });
});
