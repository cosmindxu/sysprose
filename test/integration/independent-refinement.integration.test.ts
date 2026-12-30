/** Refinement, fault trees and composed contracts of random components, against a search for one that keeps its promises and breaks what is owed. */
import { expect, it } from 'vitest';
import { compareRefinement, compareStated } from '../support/compared/promise-answers';
import { compareSystems } from '../support/compared/system-answers';
import { holdTo } from '../support/compared/held-to';

it('a component that keeps its promises breaks nothing called refined, and some breaks what is called not refined', async () => {
  const { tally } = await holdTo('refinement', 60, compareRefinement, { comparisons: 125, definite: 105 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'compose: discharged', 'compose: refuted', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 180_000);

it('and the same where the component is a part of a general type of the system, redefined or under another name there, and the usages of both are asked', async () => {
  const { tally } = await holdTo('refinement', 60, (seeds) => compareRefinement(seeds, true), { comparisons: 170, definite: 115 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 180_000);

it('and where the model computes values and asserts, of the system and of the parts, or names a part its type has redefined away; and no answer there is one is withheld', async () => {
  const { tally } = await holdTo('refinement', 60, compareStated, { comparisons: 300, definite: 180 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'compose: discharged', 'compose: refuted', 'fault tree: one promise cuts', 'fault tree: one promise cuts not', 'refine: left open, for a name that is gone']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 240_000);

it('and where a special of the system, or one part that is such a one, says more of itself, a contradiction too: nothing of that is said of the system', async () => {
  const { tally } = await holdTo('refinement', 40, (seeds) => compareStated(seeds, false, true), { comparisons: 200, definite: 100 });
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 240_000);

it('and where one more thing is asserted that is not read, or in a way easily overlooked: no counterexample is made of it, and a proof stands', async () => {
  const { tally } = await holdTo('refinement', 40, (seeds) => compareStated(seeds, true), { comparisons: 150, definite: 10 });
  const beside = (word: string): number => Object.entries(tally).reduce((n, [k, of]) => (k.includes(`beside an unread assertion ${word}`) ? n + of : n), 0);
  expect([beside('proved') > 0, beside('refuted'), beside('open') > 0]).toEqual([true, 0, true]);
}, 240_000);

it('and where anything in the system says something of its values: a part beside, an interface, a division, a number of a requirement or a package, and what is not read', async () => {
  const { tally } = await holdTo('refinement', 48, compareSystems, { comparisons: 200, definite: 95 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'refine: vacuous', 'fault tree: a set cuts', 'fault tree: a set cuts not', 'compose: refuted']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 300_000);
