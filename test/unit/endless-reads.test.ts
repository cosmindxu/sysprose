/**
 * A value that reads the same value of another part, and that of another, where nothing says which part the last one is. It ran the
 * stack full, and the whole file was not loaded.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { pathValuesNested } from '../../src/semantics/path-values';
import { loadModelText } from '../../src/text/load';

const said = async (says: string): Promise<{ check: string[]; verify: string[] }> => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${says} }`);
  expect(report.diagnostics.map((d) => d.code)).not.toContain('import/internal-error');
  for (const withValues of [false, true]) await consistencyReport(model!, { withValues });
  await boundsReport(model!, { sense: 'both', freeAll: true, measure: says.includes('n1') ? 'P::n1::t' : 'P::a1::x' });
  return { check: checkConstraints(pathValuesNested(model!)).map((c) => c.result), verify: (await verifyModel(model!, {})).results.map((r) => r.claim) };
};
const AB = (x: string, w: string, type = 'Real'): string => `part def A { attribute x : ${type} = ${x}; ref part b : B; ref part c : B; } part def B { ref part a : A; ref part d : A; attribute w : ${type} = ${w}; } part a1 : A;`;

describe('a value that reads itself in another part, without end', () => {
  it.each([
    ['by way of another type', `${AB('b.w', 'a.x + 1.0')} constraint e { a1.x <= 5.0 }`],
    // Two ways from each: read again and again it would not end in a lifetime.
    ['by several ways', `${AB('b.w + b.w + c.w', 'a.x + d.x + 1.0')} constraint e { a1.x <= 5.0 }`],
    ['of its own type', 'part def N { ref part next : N; attribute t : Real = next.t + 1.0; } part n1 : N; constraint e { n1.t <= 5.0 }'],
    ['that is true or false', `${AB('b.w', 'not a.x', 'Boolean')} constraint e { a1.x }`],
    ['by asserted equations', `${AB('b.w', 'a.x + 1.0').replace('attribute x : Real = b.w;', 'attribute x : Real; assert constraint { x == b.w }')} requirement e { require constraint { a1.x <= 5.0 } }`],
  ])('is undecided, and the file is loaded: %s', async (_name, says) => {
    const { check, verify } = await said(says);
    expect([...new Set(check)]).toEqual(['unknown']);
    expect([...new Set(verify)]).toEqual(['inconclusive']);
  }, 60_000);

  it('has its value where the parts are said and one of them ends it', async () => {
    const of = (n: number): string => `part def N { ref part next : N; attribute t : Real default = next.t + 1.0; } part n${n} : N { attribute :>> t = 1.0; } ${Array.from({ length: n - 1 }, (_, i) => `part n${i + 1} : N { ref part :>> next = n${i + 2}; }`).join(' ')}`;
    expect((await said(`${of(4)} constraint e { n1.t <= 4.0 } constraint f { n1.t <= 3.0 }`)).check).toEqual(['satisfied', 'violated']);
  }, 60_000);
});
