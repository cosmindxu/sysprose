/** Bounds of a measure over random designs left open, against a search for a design outside them. */
import { it } from 'vitest';
import { compareBounds, redefined } from '../support/compared/design-answers';
import { holdTo } from '../support/compared/held-to';

it('no design the facts admit lies outside a bound', async () => {
  await holdTo('bounds', 60, compareBounds, { comparisons: 100, definite: 16 });
}, 180_000);

it('nor outside one of a feature redefined, or of a part of the special', async () => {
  await holdTo('bounds', 60, (seeds) => compareBounds(seeds, redefined), { comparisons: 110, definite: 20 });
}, 180_000);
