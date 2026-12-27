/**
 * One feature under two names has one value. "Redefinition is a kind of subsetting that requires the values of the redefining
 * feature and the redefined feature to be the same on each instance" (KerML §7.3.4.5); so `attribute y :>> x;` in h makes x and y
 * one value of h, `h.x` is the x of the h the machine is of, and a feature that subsets one of a single value has that value
 * (KerML §7.3.4.4). A run and a walk keep values by name: what was set under one name was read under the other at what the text
 * gives it, and a state was called unreachable that the machine reaches.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runActionFlow, runStateMachine } from '../../src/semantics/execute';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { reachReport } from '../../src/semantics/mc/explore';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; private import ISQ::*; private import SI::*; item def e; ${body} }`, { fileName: 'two.sysml' })).model;
const named = (m: any, n: string): any => m.all().find((x: any) => x.declaredName === n && x.attrs.isLibrary !== true);

/** `one` is reached where the value read is what was set, `zero` where it is what it starts from. */
const guards = (from: string, read: string): string =>
  `state one; state zero; transition t1 first ${from} accept e if ${read} == 1 then one; transition t0 first ${from} accept e if ${read} == 0 then zero;`;
/** The value is set by one step and read by the next. */
const inTurn = (set: string, read: string): string => `exhibit state st { entry; then a1; state a1; state a2; transition ta first a1 accept e do assign ${set} := 1 then a2; ${guards('a2', read)} }`;
/** One region sets it and another reads it, on the same event. */
const atOnce = (set: string, read: string): string =>
  `exhibit state st parallel { state B { entry; then b1; state b1; ${guards('b1', read)} } state A { entry; then a1; state a1; state a2; transition ta first a1 accept e do assign ${set} := 1 then a2; } }`;

const never = (m: any, state: string): string => behaviourReport(m, { machineId: named(m, 'st').id, pattern: `pattern=absence, scope=globally, p=state ${state}` }).properties[0]!.claim;
const unreachable = (m: any): string[] => reachReport(m, {}).machines.find((r: any) => r.machine.id === named(m, 'st').id)!.states.unreachable.map((s: any) => s.name);
const reached = (m: any): string[] => runStateMachine(m, named(m, 'st').id, ['e', 'e']).activeStates.map((id: string) => m.get(id).declaredName);

const H = 'part def H { attribute x : Integer := 0; }';

describe('a value set under one name and read under another', () => {
  const known: [string, (machine: string) => string, string, string][] = [
    ['y redefines x, y is set', (s) => `${H} part h : H { attribute y : Integer :>> x := 0; ${s} }`, 'y', 'x'],
    ['y redefines x, x is set', (s) => `${H} part h : H { attribute y : Integer :>> x := 0; ${s} }`, 'x', 'y'],
    ['y redefines x and gives no value, y is set', (s) => `${H} part h : H { attribute y : Integer :>> x; ${s} }`, 'y', 'x'],
    ['y redefines x and gives no value, x is set', (s) => `${H} part h : H { attribute y : Integer :>> x; ${s} }`, 'x', 'y'],
    ['z redefines y, which redefines x', (s) => `${H} part def H2 :> H { attribute y : Integer :>> x; } part h : H2 { attribute z : Integer :>> y; ${s} }`, 'z', 'x'],
    ['an inherited x, read as h.x', (s) => `${H} part h : H { ${s} }`, 'x', 'h.x'],
    ['an x of h itself, read as h.x', (s) => `part h { attribute x : Integer := 0; ${s} }`, 'x', 'h.x'],
    ['y redefines x, read as h.y', (s) => `${H} part h : H { attribute y : Integer :>> x := 0; ${s} }`, 'x', 'h.y'],
  ];
  for (const [what, part, set, read] of known) {
    it(`${what}: the next step reads what was set`, async () => {
      const m = await load(part(inTurn(set, read)));
      expect(never(m, 'one')).toBe('fail');
      expect(unreachable(m)).toEqual(['zero']);
      expect(reached(m)).toEqual(['one']);
    });
    it(`${what}: another region may read either`, async () => {
      const m = await load(part(atOnce(set, read)));
      expect(unreachable(m)).toEqual([]);
      expect(never(m, 'one')).not.toBe('pass');
      expect(never(m, 'zero')).not.toBe('pass');
    });
  }

  const untold: [string, (machine: string) => string, string, string][] = [
    ['a binding, the bound end of its own is set', (s) => `${H} part h : H { attribute y : Integer; bind y = x; ${s} }`, 'y', 'x'],
    ['a binding, the inherited end is set', (s) => `${H} part h : H { attribute y : Integer; bind y = x; ${s} }`, 'x', 'y'],
    ['y subsets x', (s) => `part h { attribute x : Integer := 0; attribute y : Integer :> x := 0; ${s} }`, 'x', 'y'],
    ['y subsets x, y is set', (s) => `part h { attribute x : Integer := 0; attribute y : Integer :> x := 0; ${s} }`, 'y', 'x'],
    ['a ref that subsets x by ::>', (s) => `part h { attribute x : Integer := 0; ref attribute y : Integer ::> x := 0; ${s} }`, 'x', 'y'],
    ['two that subset one value', (s) => `part h { attribute x : Integer; attribute y : Integer :> x := 0; attribute z : Integer :> x := 0; ${s} }`, 'y', 'z'],
    ['a ref to h itself', (s) => `${H} part h : H { ref part me : H = h; ${s} }`, 'x', 'me.x'],
    ['a ref to some H', (s) => `${H} part h : H { ref part other : H; ${s} }`, 'x', 'other.x'],
    ['h.x in a machine of the definition', (s) => `part def H { attribute x : Integer := 0; ${s} } part h : H;`, 'x', 'h.x'],
  ];
  for (const [what, part, set, read] of untold) {
    it(`${what}: nothing is claimed of a state that hangs on it`, async () => {
      for (const machine of [inTurn, atOnce]) {
        const m = await load(part(machine(set, read)));
        expect(unreachable(m), machine.name).toEqual([]);
        expect(never(m, 'one'), machine.name).not.toBe('pass');
        expect(never(m, 'zero'), machine.name).not.toBe('pass');
      }
      expect(reached(await load(part(inTurn(set, read))))).toEqual(['a2']);
    });
  }

  it('values that are not one stay apart', async () => {
    const own = await load(`${H} part h : H { part c : H; ${inTurn('x', 'c.x')} }`);
    expect(unreachable(own)).toEqual(['one']);
    const many = await load(`part h { attribute m : Integer [*]; attribute y : Integer :> m := 0; attribute z : Integer :> m := 0; ${inTurn('y', 'z')} }`);
    expect(unreachable(many)).toEqual(['one']);
    const mass = await load(`part h { attribute y :> ISQ::mass := 0 [kg]; attribute z :> ISQ::mass := 0 [kg]; ${inTurn('y', 'z').replaceAll('== 1', '== 1 [kg]').replaceAll('== 0', '== 0 [kg]').replace(':= 1', ':= 1 [kg]')} }`);
    expect(unreachable(mass)).toEqual(['one']);
  });

  it('a machine that names a general value anew starts from what it says, and reads one value', async () => {
    const m = await load(`state def M { attribute a : Integer := 0; entry; then a1; state a1; state a2; transition ta first a1 accept e do assign a := 1 then a2; } state def st :> M { attribute b : Integer :>> a; ${guards('a2', 'b')} }`);
    expect(unreachable(m)).toEqual(['zero']);
    expect(reached(m)).toEqual(['one']);
  });

  it('an action reads what it set, in the unit of the feature', async () => {
    const m = await load(`part def H { attribute x : MassValue := 1 [kg]; attribute r : MassValue; } part h : H { attribute y : MassValue :>> x; action act { first start; then assign y := 2000 [g]; then assign r := x + 1 [kg]; then done; } }`);
    const run = runActionFlow(m, named(m, 'act').id);
    expect(run.valueStore.get('y')).toBe(2);
    expect(run.valueStore.get('r')).toBe(3);
    expect(run.valueStore.has('x')).toBe(false);
  });

  it('a value two steps in no order leave open is given again under either name', async () => {
    for (const [set, read] of [['x', 'x'], ['x', 'y'], ['y', 'x'], ['y', 'y']]) {
      const open = `part def B { attribute x : Integer := 0; } part h : B { attribute y :>> x; attribute seen : Integer; action act { first start; then fork f; action p assign y := 1; action q assign x := 2; join j; first f then p; first f then q; first p then j; first q then j; `;
      const before = await load(`${open} then assign seen := ${read}; } }`);
      expect(runActionFlow(before, named(before, 'act').id).valueStore.get('seen'), read).toBeUndefined();
      const again = await load(`${open} then assign ${set} := 5; then assign seen := ${read}; } }`);
      expect(runActionFlow(again, named(again, 'act').id).valueStore.get('seen'), `${set} ${read}`).toBe(5);
    }
  });
});
