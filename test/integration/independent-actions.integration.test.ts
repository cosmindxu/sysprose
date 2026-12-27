/** Runs of random actions, and values over a run, against readers written from the standard alone. */
import { it } from 'vitest';
import { compareActions, compareInheritedActions, compareRunValues } from '../support/compared/behaviour-answers';
import { holdTo } from '../support/compared/held-to';

it('an action that is run to its end ends with the values its text gives', async () => {
  await holdTo('actions', 100, compareActions, { comparisons: 130, definite: 110 });
}, 180_000);

it('a value follows what it is worked out from through a run, and one given with := does not', async () => {
  await holdTo('values over a run', 60, compareRunValues, { comparisons: 240, definite: 120 });
}, 180_000);

it('an action that states a step it inherits anew runs that one, and shows no value from before where it cannot', async () => {
  await holdTo('actions', 200, compareInheritedActions, { comparisons: 550, definite: 310 });
}, 180_000);
