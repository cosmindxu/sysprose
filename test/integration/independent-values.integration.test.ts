/** The clauses of random requirement models, read by the tool and by a reader written from the standard alone (test/support/independent). */
import { expect, it } from 'vitest';
import { compareValues } from '../support/compared/requirement-answers';
import { holdTo } from '../support/compared/held-to';

it('the checks and both proof engines answer what the text of a requirement model gives', async () => {
  const { tally } = await holdTo('values', 80, compareValues, { comparisons: 930, definite: 500 });
  // each reader on its own: one that went silent would hide behind the others
  for (const reader of ['check', 'numeric', 'smt', 'literal']) expect(tally[`${reader}: definite`] ?? 0, reader).toBeGreaterThan(50);
}, 180_000);
