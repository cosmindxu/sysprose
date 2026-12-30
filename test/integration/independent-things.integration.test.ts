/** The ends of one value of one thing among others of its kind, over random models, against what the text says of that thing. */
import { expect, it } from 'vitest';
import { compareAsked } from '../support/compared/asked-model-answers';
import { compareAskedThings, comparePartsInDoubt, compareSaidFromElsewhere } from '../support/compared/asked-thing-answers';
import { holdTo } from '../support/compared/held-to';

it('an end is that of the thing asked, and none is given where there can be none', async () => {
  await holdTo('ends of one thing', 20, compareAskedThings, { comparisons: 160, definite: 100 });
}, 300_000);

it('an end is that of the thing asked, whoever says what holds of it', async () => {
  await holdTo('ends said from elsewhere', 20, compareSaidFromElsewhere, { comparisons: 220, definite: 130 });
}, 300_000);

// `bind u = E::x;` in a D, of which the model has none: it names no E, and says nothing of any.
it('a binding written in a type that nothing is of joins nothing', async () => {
  const { wrong, definite } = await compareSaidFromElsewhere({ from: 20005, count: 1 });
  expect(wrong).toEqual([]);
  expect(definite).toBeGreaterThan(0);
}, 60_000);

it('an end is that of what may be, where a part need not be there or is one of several', async () => {
  await holdTo('ends of parts in doubt', 20, comparePartsInDoubt, { comparisons: 180, definite: 90 });
}, 300_000);

it('a requirement is asked of the same parts, with the same limits and what its `satisfy` adds, by every command', async () => {
  await holdTo('requirements asked', 12, compareAsked, { comparisons: 100, definite: 70 });
}, 600_000);
