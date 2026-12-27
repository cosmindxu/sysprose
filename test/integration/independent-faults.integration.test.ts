/** The failures that break what a system owes, against every subset of its promises tried one by one. */
import { expect, it } from 'vitest';
import { compareFaults } from '../support/compared/fault-answers';
import { holdTo } from '../support/compared/held-to';

it('the cut sets listed are the minimal ones of the text, and none within the bound is left out', async () => {
  const { tally } = await holdTo('fault trees', 60, compareFaults, { comparisons: 70, definite: 60 });
  for (const claim of ['cut-sets', 'no-cut-set', 'top-event-open']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);
