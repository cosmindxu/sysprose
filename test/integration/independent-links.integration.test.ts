/** The load of the links of random models, by every name a part has, against every way the text leaves open. */
import { expect, it } from 'vitest';
import { compareLinks } from '../support/compared/link-answers';
import { holdTo } from '../support/compared/held-to';

it('a link called within its capacity is over it in no reading of the text, and one called over it in every one', async () => {
  const { tally } = await holdTo('links', 160, compareLinks, { comparisons: 110, definite: 80 });
  for (const claim of ['proved', 'refuted', 'no verdict, and over sometimes']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);
