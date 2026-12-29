/** Findings are sorted by what they are about: the language, a method, the design, or this tool (`src/validation/concerns.ts`). */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { concernOf, concernsOf, CONCERNS } from '../../src/validation/concerns';
import { RULES } from '../../src/validation/rules';

const of = async (text: string): Promise<string[]> => {
  const ds = (await loadModelText(text)).report.diagnostics;
  const cs = concernsOf(ds);
  return ds.map((d, i) => `${cs[i]} ${d.code}`);
};

describe('what a finding is about', () => {
  it('each rule is of one kind, and the ones that are not of the language are listed here', () => {
    const by = Object.fromEntries(CONCERNS.map((c) => [c, RULES.filter((r) => concernOf({ ruleId: r.id, severity: r.severity }) === c).map((r) => r.id).sort()]));
    expect(by.method).toEqual(['connection-compatibility', 'exchange-allocation', 'exchange-unallocated', 'function-port-allocation', 'name-looks-alike', 'requirement-subject', 'split-declaration', 'subset-type-conformance', 'variation-variant-not-specializing']);
    expect(by.design).toEqual(['constraint-by-instance', 'constraint-violation', 'requirement-reworded', 'stale-evidence', 'target-by-specialisation']);
    expect(by.tool).toEqual(['constraint-value-not-read', 'flow-definition-unread', 'modifier-not-read', 'port-direction', 'setting-not-read', 'unwritable-note-body']);
    expect(by.language).toHaveLength(RULES.length - 20);
  });

  it('a well-written model of a design that fails has no finding about the language', async () => {
    const found = await of('package G { part def A { attribute m : ScalarValues::Real = 30.0; } requirement r { subject x : A; require constraint { x.m <= 25.0 } } }');
    expect(found).toEqual(['design validation/constraint-violation']);
    // A sink state is legal, and is no finding of the check at all: `reach` reports it.
    expect(await of('package G { item def E; state def M { first start then a; state a; state trap; transition first a accept E then trap; } }')).toEqual([]);
    expect(concernOf({ ruleId: 'x', severity: 'warning', code: 'verification/deadlock' })).toBe('design');
  });

  it('a legal notation this tool does not read is about the tool, with what the parser says after it', async () => {
    const found = await of('package G { namespace X { part p; } action M { action a; public then a; } }');
    expect(found.length).toBeGreaterThan(1);
    expect(new Set(found.map((f) => f.split(' ')[0]))).toEqual(new Set(['tool']));
    expect(await of('package G { part def A; part a : A [n]; attribute n : ScalarValues::Integer = 2; }')).toEqual(['tool validation/malformed-multiplicity']);
    expect(await of('package G { part def A; part a : A [1.5]; }')).toEqual(['language validation/malformed-multiplicity']);
  });

  it('what Check, Solve and Simulate write in the Problems tab is about the design, and a run that fails is about the tool', () => {
    expect(concernOf({ ruleId: 'constraint-check', severity: 'warning' })).toBe('design');
    for (const ruleId of ['solve', 'simulate']) {
      expect(concernOf({ ruleId, severity: 'info' })).toBe('design');
      expect(concernOf({ ruleId, severity: 'error' })).toBe('tool');
    }
    expect(concernOf({ ruleId: 'fmi-import', severity: 'error' })).toBe('tool');
  });

  it('a syntax error and an unknown name are about the language', async () => {
    expect((await of('package G { part def ; ; }')).every((f) => f.startsWith('language') || f.startsWith('method'))).toBe(true);
    expect(await of('package G { part a : Missing; }')).toEqual(expect.arrayContaining([expect.stringMatching(/^language validation\/unresolved-type-ref/)]));
  });
});
