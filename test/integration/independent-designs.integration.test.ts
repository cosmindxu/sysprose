/** Designs left open: can the requirements on a part all hold, between which ends does a value lie, and what is proved. */
import { expect, it } from 'vitest';
import { holdTo } from '../support/compared/held-to';
import { compareDesigns } from '../support/compared/linear-answers';
import { drawInherited, drawSpecials } from '../support/independent/linear-designs';

it('sets of requirements, ends of a value and proofs are what elimination says, over sums, definitions, nested requirements and ends', async () => {
  const { tally } = await holdTo('open designs', 32, compareDesigns, { comparisons: 500, definite: 250 });
  for (const claim of [
    'together: consistent', 'together: inconsistent', 'together, at the values: consistent', 'together, at the values: inconsistent',
    'ends: optimum', 'ends, released: optimum', 'ends, released: unbounded', 'ends, released, with the requirements: optimum', 'a clause: proved',
    'drawn: a requirement in a requirement', 'drawn: a definition with no subject', 'drawn: a special of a definition', 'drawn: a constraint definition',
    'drawn: a sum of two parts', 'drawn: a sum of several parts', 'drawn: each of several parts', 'drawn: the ends of an interface',
  ]) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 300_000);

it('and so they are of a part that inherits an interface and says something of its ports', async () => {
  await holdTo('open designs', 24, (seeds) => compareDesigns({ ...seeds, from: seeds.from + 60_000 }, 8, drawInherited), { comparisons: 300, definite: 170 });
}, 300_000);

it('and what is proved of a definition is so of every special and part that gives another value to something the proof rests on', async () => {
  const { tally } = await holdTo('open designs', 24, (seeds) => compareDesigns({ ...seeds, from: seeds.from + 90_000 }, 8, drawSpecials), { comparisons: 400, definite: 200 });
  for (const claim of [
    'drawn: a subject given anew', 'drawn: a port in a part', 'drawn: a part of another type', 'drawn: a part that another part is',
    'a constraint, smt: met', 'a constraint, smt, with no row: met', 'a constraint, smt: broken',
  ]) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 300_000);
