/**
 * What the Simulation tab asks about the orders of regions that share a value: each question once.
 *
 * A session runs its machine from the start for every sample, on the main thread of the page, so a search made again for every step
 * already taken makes each click slower than the one before.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadModelText } from '@text/load';
import { SimulationSession } from '../../src/semantics/simulate';

const asked = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/semantics/mc/region-orders', async (original) => {
  const real = await original<Record<string, unknown>>();
  const counted = (f: unknown) => (...a: unknown[]): unknown => {
    asked.n++;
    return (f as (...a: unknown[]) => unknown)(...a);
  };
  return { ...real, inputOrders: counted(real.inputOrders), stepOrders: counted(real.stepOrders), entryOrders: counted(real.entryOrders) };
});

// One event moves one region (KerML 9.2.11.1), so what both do in one step here is what they do on being entered.
const session = async (r1: string, r2: string): Promise<SimulationSession> => {
  const text = `package P { part x { attribute g : Integer := 0; exhibit state st { entry; then p; state p parallel {
    state r1 { entry; then a; state a { entry assign g := ${r1}; } }
    state r2 { entry; then b; state b { entry assign g := ${r2}; } } } transition t first p accept e then p; } } }`;
  const model = (await loadModelText(text, { fileName: 'so.sysml' })).model!;
  return new SimulationSession(model, model.all().find((e) => e.declaredName === 'st')!.id);
};

describe('the orders of the regions in a simulation session', () => {
  beforeEach(() => void (asked.n = 0));

  it('where the regions agree, a step asks about itself alone', async () => {
    const s = await session('g + 2', 'g + 3');
    const each: number[] = [];
    for (let i = 0; i < 8; i++) {
      asked.n = 0;
      const now = s.inject('e');
      each.push(asked.n);
      expect([now.values?.g, now.undecided]).toEqual([5 * (i + 2), undefined]);
    }
    expect(Math.max(...each.slice(1))).toBeLessThanOrEqual(2);
  });

  it('where they part, the first step that says so is the last that asks', async () => {
    const s = await session('g + 1', 'g * 2');
    expect(s.inject('e').undecided?.join()).toMatch(/both touch `g`/);
    asked.n = 0;
    for (let i = 0; i < 5; i++) expect(s.inject('e').undecided?.join()).toMatch(/both touch `g`/);
    expect(asked.n).toBe(0);
  });
});
