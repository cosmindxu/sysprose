/** What is read through an end of a connection of a definition, in the things that have it: the value each has at the port, or none. */
import { expect, it } from 'vitest';
import { compareEnds } from '../support/compared/end-answers';
import { holdTo } from '../support/compared/held-to';

it('a value read through an end is the one the thing has where the end is connected, or is not read', async () => {
  const { tally } = await holdTo('ends of a definition', 60, compareEnds, { comparisons: 5700, definite: 2100 });
  for (const claim of ['an end: a number', 'an end: no number', 'the port itself: a number', 'check, an end: decided', 'check, an end: open', 'action: a way taken', 'run: a way taken']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 240_000);
