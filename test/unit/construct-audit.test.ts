/**
 * No construct of the four areas is read without a word: `scripts/construct-audit.ts` over `scripts/lib/constructs.ts`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { auditConstruct } from '../../scripts/lib/construct-audit';
import { CONSTRUCTS } from '../../scripts/lib/constructs';

/**
 * The words of the productions of SysML v2 §8.2.2.6 to §8.2.2.18 (scripts/lib/grammar-productions.json): each is what differs
 * between the two sides of some pair, so that the list is measured against the grammar and not against its author.
 */
describe('the list covers the grammar of the four areas', () => {
  it('every word of every production is what some pair turns on', () => {
    const count = (text: string): Map<string, number> => {
      const m = new Map<string, number>();
      for (const w of text.match(/[a-z]+|:=|::>|:>>|:>|~|=>/g) ?? []) m.set(w, (m.get(w) ?? 0) + 1);
      return m;
    };
    const turnedOn = new Set<string>();
    for (const c of CONSTRUCTS) {
      const [a, b] = [count(c.with), count(c.without)];
      for (const w of new Set([...a.keys(), ...b.keys()])) if ((a.get(w) ?? 0) !== (b.get(w) ?? 0)) turnedOn.add(w);
    }
    const { productions } = JSON.parse(readFileSync('scripts/lib/grammar-productions.json', 'utf8')) as { productions: [string, string, string[]][] };
    expect(productions.length).toBeGreaterThan(200);
    expect(productions.flatMap(([clause, name, words]) => words.filter((w) => !turnedOn.has(w)).map((w) => `${clause} ${name}: ${w}`))).toEqual([]);
  });
});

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
    }, 300_000);
  }
});
