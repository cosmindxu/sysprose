/** Refinement, fault trees and composed contracts of random components, against a search for one that keeps its promises and breaks what is owed. */
import { expect, it } from 'vitest';
import { compareDivided, compareRefinement, compareStated } from '../support/compared/promise-answers';
import { holdTo } from '../support/compared/held-to';

it('a component that keeps its promises breaks nothing called refined, and some breaks what is called not refined', async () => {
  const { tally } = await holdTo('refinement', 60, compareRefinement, { comparisons: 125, definite: 105 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'compose: discharged', 'compose: refuted', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);

it('and the same where the component is a part of a general type of the system, redefined or under another name there, and the usages of both are asked', async () => {
  const { tally } = await holdTo('refinement', 60, (seeds) => compareRefinement(seeds, true), { comparisons: 170, definite: 115 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);

it('and where the model computes values and asserts, of the system and of the parts, or names a part its type has redefined away; and no answer there is one is withheld', async () => {
  const { tally } = await holdTo('refinement', 60, compareStated, { comparisons: 300, definite: 180 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'compose: discharged', 'compose: refuted', 'fault tree: one promise cuts', 'fault tree: one promise cuts not', 'refine: left open, for a name that is gone']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 240_000);

it('and where a value divides by what may be zero, or is not read; and what is not refined is broken by the point shown', async () => {
  const { tally } = await holdTo('refinement', 80, compareDivided, { comparisons: 100, definite: 60 });
  for (const claim of ['refine: refined', 'refine: not-refined', 'refine: left open, for a zero divisor', 'refine: left open, for a value not read', 'fault tree: cut-sets']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
  expect(Object.keys(tally).filter((k) => k.includes('lost'))).toEqual([]);
}, 120_000);
