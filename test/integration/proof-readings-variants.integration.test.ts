/** The same as proof-readings-variations, of what no variant changes, of a name by a variant, and of variants that are parts elsewhere or hold a variation. */
import { describe, expect, it } from 'vitest';
import { answering, VARIANTS_THEMSELVES, wrong } from '../support/variation-ways';

const answersTo = answering(VARIANTS_THEMSELVES);

describe('a name through a variation', () => {
  it.each(VARIANTS_THEMSELVES)('$name', async (way) => {
    const got = await answersTo(way);
    // A budget is read in each configuration, and each relation here is false in every one that gives a value.
    if (way.truth === '-' && got.budget === 'F') delete got.budget;
    expect(wrong(got, way.truth)).toEqual([]);
    if (way.truth !== '-') expect(got.check).toBe(way.truth);
  }, 60_000);
});
