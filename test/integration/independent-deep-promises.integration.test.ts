/** Promises at two levels, of several parts and of those with a name of their own, against every system of the kind tried one by one. */
import { expect, it } from 'vitest';
import { compareDeep } from '../support/compared/deep-answers';
import { holdTo } from '../support/compared/held-to';

it('a system is refined, or cannot be built, where every reading of the text says so, and its cut sets are the minimal ones', async () => {
  const { tally } = await holdTo('promises further down', 60, compareDeep, { comparisons: 170, definite: 150 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'refine: vacuous', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  // Two systems, asked twice each: where a type computes a value that the body of a part binds as well, a condition on it is not read.
  expect((tally['refine: lost'] ?? 0) + (tally['fault tree: lost'] ?? 0), 'answers withheld that every reading gives').toBeLessThanOrEqual(4);
}, 180_000);
