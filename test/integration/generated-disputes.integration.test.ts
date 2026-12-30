/**
 * Drawn models that often contradict themselves (test/support/generated-disputes.ts), asked of the check and of the numeric reader.
 * What is decided is what the text says; and where the text gives a feature two values, only what holds for each of them.
 *
 * The seeds are those that once had a wrong answer, or one for which the text gives no reason. To look further:
 * `EACH=300 FROM=8000 npx vitest run test/integration/generated-disputes.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { checkConstraints, checkConstraintsNumeric } from '@semantics/index';
import { loadModelText } from '@text/load';
import { drawDispute } from '../support/generated-disputes';

const SEEDS = process.env.FROM === undefined
  ? [5003, 5010, 6012, 6129, 6157, 6169, 6260, 6267, 7005, 7062, 7167, 7265]
  : Array.from({ length: Number(process.env.EACH ?? 10) }, (_, k) => Number(process.env.FROM) + k);

const LETTER = { satisfied: 'T', violated: 'F', unknown: '-' } as const;

describe('models drawn to contradict themselves', () => {
  it.each(SEEDS)('are answered as the text has it, or not at all: seed %i', async (seed) => {
    const wrong: string[] = [];
    let decided = 0;
    for (const how of ['=', 'default ='] as const) {
      const drawn = drawDispute(seed, how);
      if (drawn === undefined) continue;
      const m = (await loadModelText(drawn.text, { fileName: 'm.sysml' })).model!;
      const nameOf = (id: string): string | undefined => m.get(id)?.declaredName;
      const partOf = (instance: string): string => instance.replace(/^P::h::/, '').replaceAll('::', '.');
      const got: [string, string, string][] = [];
      for (const r of checkConstraints(m)) {
        got.push(['check', nameOf(r.id) ?? '', LETTER[r.result]]);
        if (nameOf(r.id) === 'e') for (const i of r.instances ?? []) got.push(['check', partOf(i.instance ?? m.qualifiedName(i.contextId)), LETTER[i.result]]);
      }
      for (const r of checkConstraintsNumeric(m)) {
        const name = nameOf(r.context?.baseId ?? r.id) ?? '';
        if (r.imposed !== true) got.push(['numeric', name === 'e' && r.context !== undefined ? partOf(r.context.path ?? m.qualifiedName(r.context.contextId)) : name, LETTER[r.result]]);
      }
      const right = new Map(drawn.questions.map((q) => [q.of, q.right]));
      for (const [reader, of, said] of got) {
        const may = right.get(of);
        if (may === undefined || said === '-') continue;
        decided++;
        if (may.size !== 1 || !may.has(said as 'T' | 'F')) wrong.push(`${reader} says ${of} is ${said}, where the text has ${[...may].join(' or ')}: ${drawn.text}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(decided).toBeGreaterThan(0);
  }, 60_000);
});
