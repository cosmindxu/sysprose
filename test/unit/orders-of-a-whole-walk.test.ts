/**
 * The orders of coupled regions are bounded over a whole walk as well as within one step: a walk of many steps, each below the bound
 * of a step, went on for as long as they took together. Past the bound the walk says so and claims no absence.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { exploreMachine, reachReport } from '../../src/semantics/mc/explore';
import { MAX_ORDER_STATES, MAX_WALK_ORDER_STATES, withinOrders } from '../../src/semantics/mc/region-orders';

// One event moves one region (KerML 9.2.11.1), so what the regions do in one step is what they do on being entered.
const MODEL = `package P { private import ScalarValues::*; item def e; part h { attribute x : Integer := 0; exhibit state st { entry; then W;
  state W parallel { state r1 { entry; then a; state a { entry assign x := x + 1; } } state r2 { entry; then c; state c { entry assign x := x * 2; } } }
  state V parallel { state s1 { entry; then b; state b { entry assign x := 3; } } state s2 { entry; then d; state d { entry assign x := 4; } } }
  state never; transition t first W accept e then V; transition u first V accept e then W; } } }`;

// (A model keeps the walks made of it, so each bound is tried on a model of its own.)
const walked = async (most?: number): Promise<{ lists: unknown[]; why: string; configs: number }> => {
  const m: any = (await loadModelText(MODEL, { fileName: 'o.sysml' })).model;
  const of = (): { lists: unknown[]; why: string; configs: number } => {
    const r = reachReport(m, {}).machines[0]!;
    const st = m.all().find((x: any) => x.declaredName === 'st').id;
    return { configs: r.configs, lists: [r.exhaustive, r.states.unreachable.length, r.transitions.dead.length], why: JSON.stringify(exploreMachine(m, st).ordersUnread ?? '') };
  };
  return most === undefined ? of() : withinOrders(of, most);
};

describe('the orders of a whole walk', () => {
  it('are followed to the end where they are few, and withheld past the bound', async () => {
    const whole = await walked();
    expect(whole.lists).toEqual([true, 1, 0]);
    // Enough for the first step, and not for all of them.
    const cut = await walked(8);
    expect(cut.lists).toEqual([false, 0, 0]);
    expect(cut.why).toContain(`${MAX_WALK_ORDER_STATES} states over all the steps of one walk`);
    // It ends there: going on would cost as much at every step, and nothing could be denied by it.
    const soon = await walked(1);
    expect(soon.lists).toEqual([false, 0, 0]);
    expect(soon.configs).toBeLessThan(whole.configs);
    // The bound of one walk is none for the next.
    expect((await walked()).lists).toEqual([true, 1, 0]);
    expect(MAX_WALK_ORDER_STATES).toBeGreaterThan(MAX_ORDER_STATES);
  });
});
