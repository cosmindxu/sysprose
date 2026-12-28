/** The ends of one value of one thing among others of its kind, over random models, against what the text says of that thing. */
import { it } from 'vitest';
import { compareAskedThings } from '../support/compared/asked-thing-answers';
import { holdTo } from '../support/compared/held-to';

it('an end is that of the thing asked, and none is given where there can be none', async () => {
  await holdTo('ends of one thing', 20, compareAskedThings, { comparisons: 160, definite: 100 });
}, 300_000);
