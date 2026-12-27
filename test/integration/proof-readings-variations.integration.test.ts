/**
 * What a proof, a check, a refinement and a bound read of a name through a variation, which has no one value. Each form is asked
 * of every surface, which gives the text's answer or says it cannot tell. Those by a variant: proof-readings-variants.
 */
import { describe, expect, it } from 'vitest';
import { askApplied, askFamily, commandLine, type Truth } from '../support/one-reading';
import { answering, PT, Q, VARIANTS, VARIATIONS, wrong, wrongApplied } from '../support/variation-ways';

const answersTo = answering(VARIATIONS);

describe('a name through a variation', () => {
  it.each(VARIATIONS)('$name', async (way) => {
    const got = await answersTo(way);
    // A budget is read in each configuration, and each relation here is false in every one that gives a value.
    if (way.truth === '-' && got.budget === 'F') delete got.budget;
    expect(wrong(got, way.truth)).toEqual([]);
    if (way.truth !== '-') expect(got.check).toBe(way.truth);
  }, 60_000);

  it('is read in the variant a configuration selects, by the report that reads configurations', async () => {
    const got = await askFamily(`part def F { variation part pt : Q { ${VARIANTS} } assert constraint k { pt.q <= 5.5 } } part c : F { part :>> pt = pt::va; } part d : F { part :>> pt = pt::vb; }`);
    expect(got.family).toBe('F');
    expect([got.configurations.c, got.configurations.d]).toEqual(['-', 'F']);
  });

  it('is named by the sentence that says it is not read', () => {
    const [verify] = commandLine(`${Q} part def Fam { ${PT} } requirement r { subject s : Fam; require constraint { s.pt.q <= 2.0 } }`, [['verify', '--engine', 'smt']]);
    expect(verify!.code).toBe(2);
    expect(verify!.text).toContain('the value of q in the variation pt, which its variants give and no configuration selects');
  }, 60_000);

  it.each([
    ['any of the family', '', ['-']],
    ['a configuration that selects by a value', 'part cfg : Fam { part :>> pt = pt::va; } satisfy r by cfg;', ['-', 'F']],
    ['a configuration that selects by subsetting', 'part cfg : Fam { part :>> pt :> pt::va; } satisfy r by cfg;', ['-', 'F']],
    ['a part that selects none', 'part cfg : Fam { part :>> pt { attribute :>> q = 1.5; } } satisfy r by cfg;', ['-']],
  ] as [string, string, Truth[]][])('of a requirement’s subject: %s', async (_, rest, truth) => {
    expect(wrongApplied(await askApplied(`${Q} part def Fam { ${PT} } requirement r { subject s : Fam; require constraint { s.pt.q <= 2.0 } } ${rest}`), truth)).toEqual([]);
  }, 60_000);
});
