/** The endpoint indices are kept through edits: after any of them they answer as an index built anew does. */
import { describe, expect, it } from 'vitest';
import { Model } from '../../src/core';

describe('the index of edges', () => {
  it('answers after creates, updates, removals, moves and undos as one built anew, in the same order', () => {
    let seed = 7;
    const pick = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const m = new Model();
    const ids: string[] = [];
    let kept = m.toJSON();
    for (let i = 0; i < 40; i++) ids.push(m.create('PartUsage', { declaredName: `p${i}` }).id);
    const some = (): string => ids[pick(ids.length)]!;
    const check = (step: string): void => {
      const fresh = Model.fromJSON(m.toJSON());
      // The copy lists the elements in the order of a save: the model's own order is what its lists follow.
      const order = new Map(m.all().map((e, i) => [e.id, i]));
      const byOrder = (a: { id: string }, b: { id: string }): number => order.get(a.id)! - order.get(b.id)!;
      for (const id of ids) {
        expect(m.edgesFrom(id).map((e) => e.id), step).toEqual(fresh.edgesFrom(id).sort(byOrder).map((e) => e.id));
        expect(m.edgesTo(id).map((e) => e.id), step).toEqual(fresh.edgesTo(id).sort(byOrder).map((e) => e.id));
      }
    };
    for (let i = 0; i < 400; i++) {
      const edges = m.all().filter((e) => e.eClass === 'Dependency');
      const edge = edges[pick(Math.max(1, edges.length))];
      const step = pick(9);
      if (step < 4 || edge === undefined) m.create('Dependency', { ownerId: some(), source: pick(4) === 0 ? [] : [some()], target: pick(3) === 0 ? [some(), some()] : [some()] });
      else if (step === 4) m.update(edge.id, { source: [some()] });
      else if (step === 5) m.update(edge.id, { target: [some(), some()] });
      else if (step === 6) m.remove(edge.id);
      else if (step === 7) m.rename(some(), `q${i}`);
      else if (pick(6) === 0) m.reset(kept);
      else {
        m.setAttrs(some(), { n: i });
        kept = m.toJSON();
      }
      for (const id of ids) if (!m.has(id)) m.create('PartUsage', { id, declaredName: id.slice(0, 4) });
      if (i % 5 === 0) check(`step ${i}`);
    }
    check('the end');
  });
});
