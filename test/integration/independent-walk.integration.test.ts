/** What the walk of a random state machine calls unreachable or dead, against every run of the machine. */
import { it } from 'vitest';
import { compareBeside, compareGivenAnew, compareRegions, compareUnknownGuards, compareWaitRuns, compareWaits, compareWaitsBeside, compareWalk } from '../support/compared/behaviour-answers';
import { holdTo } from '../support/compared/held-to';

it('no run stands in a state called unreachable or takes a transition called dead', async () => {
  await holdTo('walk', 100, compareWalk, { comparisons: 520, definite: 490 });
}, 180_000);

it('nor where regions that touch the same values fall between each other’s actions', async () => {
  await holdTo('walk', 150, compareRegions, { comparisons: 1540, definite: 1530 });
}, 600_000);

it('a walk where nobody gives the value one guard asks for says only what holds whether it is true or not', async () => {
  await holdTo('walk', 150, compareUnknownGuards, { comparisons: 960, definite: 890 });
}, 600_000);

it('nor where something beside the machine changes the values it reads', async () => {
  // Seed 9150080: an event between two steps changes a value that starts from another one.
  await holdTo('walk', 150, (seeds) => compareBeside({ ...seeds, also: [...(seeds.also ?? []), 9_150_080] }), { comparisons: 870, definite: 730 });
}, 180_000);

it('nor where it reads them by a path, is there twice itself, or is in a part that a state holds', async () => {
  await holdTo('walk', 225, (seeds) => compareBeside({ ...seeds, from: seeds.from + 1000 }), { comparisons: 1000, definite: 680 });
}, 180_000);

it('nor where it is a definition that a part in a state exhibits, or that a state is of', async () => {
  // Seed 60018: only a kind of the machine around it leads back into the state that is of it.
  await holdTo('walk', 200, (seeds) => compareBeside({ ...seeds, from: seeds.from + 50_000, also: [...(seeds.also ?? []), 60_018] }), { comparisons: 680, definite: 320 });
}, 180_000);

it('and what a row says where other parts give its values anew holds for all of them, or it says that it does not', async () => {
  await holdTo('walk', 150, compareGivenAnew, { comparisons: 950, definite: 950 });
}, 180_000);

it('and it says yes of a machine that waits only where some run in time comes to every state and takes every transition', async () => {
  await holdTo('walk', 300, compareWaits, { comparisons: 2150, definite: 2130 });
  await holdTo('walk', 300, compareWaitsBeside, { comparisons: 2700, definite: 2500 });
}, 180_000);

it('and every run shows each step at the time the text gives it, and says when it goes on', async () => {
  await holdTo('walk', 300, compareWaitRuns, { comparisons: 900, definite: 900 });
}, 180_000);
