/** Long ways without an event, and numbers that are no double, against a walk of ratios of its own. */
import { it } from 'vitest';
import { compareLongRuns } from '../support/compared/behaviour-answers';
import { holdTo } from '../support/compared/held-to';

it('a state at the end of a long way is entered, and a guard asks for the number the text gives', async () => {
  await holdTo('walk', 60, compareLongRuns, { comparisons: 1000, definite: 900 });
}, 180_000);
