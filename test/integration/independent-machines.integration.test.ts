/** Runs of random state machines by four readers, against every outcome the text allows. */
import { it } from 'vitest';
import { compareMachines } from '../support/compared/behaviour-answers';
import { holdTo } from '../support/compared/held-to';

it('a state machine ends where one of the orders its text allows ends', async () => {
  await holdTo('state machines', 90, compareMachines, { comparisons: 270, definite: 245 });
}, 180_000);
