/**
 * `exhibit state u : D { :>> g := 1; }` runs `D` with another value of `g`. Written without the word `attribute`, it was reported
 * through `D` alone, and a state `u` comes to was unreachable.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { reachReport } from '../../src/semantics/mc/explore';

const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def E; ${body} }`, { fileName: 'm.sysml' })).model;

describe('a usage of a machine that states a value of it anew', () => {
  it('is walked with its own value, and the definition with that it states', async () => {
    const m = await load('state def D { attribute g : Integer default := 0; entry; then a; state a; state b; transition t first a accept E if g == 1 then b; } part h { exhibit state u : D { :>> g := 1; } }');
    expect(reachReport(m, {}).machines.map((x) => [x.machine.name, x.exhaustive, x.states.unreachable.map((s) => s.name)])).toEqual([['D', true, ['b']], ['u', true, []]]);
  });
});
