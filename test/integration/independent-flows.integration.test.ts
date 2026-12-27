/** Runs of random actions with flows and redefined steps against every order the text allows (`test/support/independent/flow-models.ts`). */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { runActionFlow } from '../../src/semantics/execute';
import { flowModel } from '../support/independent/flow-models';

describe('random actions with flows and redefined steps', () => {
  it('a run tells a value only where every order gives it, tells every one where nothing keeps it from it, and is complete only where no step is two kinds of step at once', async () => {
    const models = Array.from({ length: 240 }, (_, seed) => ({ seed, ...flowModel(seed) }));
    const { model, report } = await loadModelText(models.map((m) => `package P${m.seed} { private import ScalarValues::*; ${m.text} }`).join('\n'));
    expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    let told = 0;
    let complete = 0;
    let settled = 0;
    for (const m of models.filter((x) => !x.capped)) {
      const ac = model!.all().find((e) => e.declaredName === 'ac' && model!.qualifiedName(e.id).startsWith(`P${m.seed}::`))!;
      const r = runActionFlow(model!, ac.id);
      complete += r.complete ? 1 : 0;
      settled += m.settled ? 1 : 0;
      if (m.whole) expect([r.complete, r.unread], m.text).toEqual([true, undefined]);
      if (m.mixed) expect(r.complete, m.text).toBe(false);
      for (const [name, ends] of Object.entries(m.ends)) {
        const v = r.valueStore.has(name) ? r.valueStore.get(name) : m.init[name];
        // Withheld, though every statement is performed and nothing leaves the order open: a right answer lost.
        if (m.settled) expect([name, v], m.text).toEqual([name, ...ends]);
        if (v === undefined) continue;
        told++;
        expect([name, ...ends], m.text).toEqual([name, v]);
      }
    }
    // Not by telling nothing.
    expect(told).toBeGreaterThan(200);
    expect(complete).toBeGreaterThan(45);
    expect(settled).toBeGreaterThan(45);
  });
});
