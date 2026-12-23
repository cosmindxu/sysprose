/**
 * No construct of the four areas is read without a word: `scripts/construct-audit.ts` over `scripts/lib/constructs.ts`.
 */
import { describe, expect, it } from 'vitest';
import { auditConstruct } from '../../scripts/lib/construct-audit';
import { CONSTRUCTS } from '../../scripts/lib/constructs';

describe('each construct of the four areas is decided, said or refused', () => {
  for (const area of ['states', 'interfaces', 'blocks', 'variability'] as const) {
    it(`${area}: no construct changes nothing and is said nothing of`, async () => {
      const silent: string[] = [];
      for (const c of CONSTRUCTS.filter((x) => x.area === area)) {
        const { outcome, shown } = await auditConstruct(c);
        if (outcome === 'SILENT' || outcome === 'BAD ROW') silent.push(`${outcome}: ${c.name} ${shown}`);
        // A row that claims its construct may change nothing is wrong if it does.
        if (c.why !== undefined && outcome !== 'neutral') silent.push(`${c.name} is said to change nothing, and is ${outcome}: ${shown}`);
      }
      expect(silent).toEqual([]);
    }, 180_000);
  }
});
