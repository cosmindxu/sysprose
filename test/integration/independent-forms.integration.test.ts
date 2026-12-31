/** Constraints over sums, parameters, each of several parts and the ends of an interface, against answers worked out from the standard alone. */
import { expect, it } from 'vitest';
import { compareForms } from '../support/compared/form-answers';
import { holdTo } from '../support/compared/held-to';
import { compareOneFeature } from '../support/compared/one-feature-answers';
import { compareUnreadLimits } from '../support/compared/unread-limit-answers';
import { compareOpenParts } from '../support/compared/open-part-answers';
import { drawEnds, drawGenerals } from '../support/independent/form-models';

const READERS = ['check', 'numeric', 'smt', 'literal'];
/** The part of the answers the text gives that `reader` does not, over the forms `of`. */
function lostOf(tally: Record<string, number>, reader: string, of: (form: string) => boolean): number {
  const count = (end: string): number => Object.entries(tally).filter(([k]) => of(k) && k.endsWith(`${reader}: ${end}`)).reduce((n, [, v]) => n + v, 0);
  return count('lost') / (count('lost') + count('answered'));
}
const isEnds = (form: string): boolean => form.startsWith('ends,');
const isSaid = (form: string): boolean => form.startsWith('said in a definition,');

// Lost: 5.4 % by the solver, since what is said of a thing under another name is told as not read.
it('every definite answer is the one the text gives, and few that it gives are lost', async () => {
  const { tally } = await holdTo('forms', 60, compareForms, { comparisons: 600, definite: 400 });
  for (const reader of READERS) expect(lostOf(tally, reader, (form) => !isEnds(form) && !isSaid(form)), `${reader}: part lost`).toBeLessThan(0.06);
}, 180_000);

// Lost: what an allocation kept as written connects, an attribute over ends a special definition names otherwise, and a
// connection of a definition whose parts do not all have the same port. Each says so.
// Where a flow brings an end another amount, an answer may be left open, and says so.
it('every definite answer read through the ends of a connection is the one the text gives', async () => {
  const { tally } = await holdTo('forms', 60, (seeds) => compareForms(seeds, drawEnds), { comparisons: 1200, definite: 700 });
  for (const reader of READERS) expect(lostOf(tally, reader, isEnds), `${reader}: part lost`).toBeLessThan(0.25);
  // What a definition says over an end is left open in all its parts where one of them gives the feature another value.
  for (const reader of READERS) expect(lostOf(tally, reader, isSaid), `${reader}: part lost of what a definition says`).toBeLessThan(0.85);
}, 300_000);

it('every definite answer of a constraint with more than one general is the one the text gives', async () => {
  await holdTo('forms', 40, (seeds) => compareForms(seeds, drawGenerals), { comparisons: 150, definite: 60 });
}, 180_000);

// Lost: what is asked of several parts under one name, and of an amount whose limit is on the sum, where the value the kind states is left open.
it('every definite answer on parts whose stated value is left open is the one the text gives', async () => {
  await holdTo('forms', 40, compareOpenParts, { comparisons: 300, definite: 150 });
}, 300_000);

// Lost, and each says so: a value that another place takes the place of, and, in proofs, what stands in one text with it.
it('every definite answer is the one the text gives where two places say something of one feature', async () => {
  const { tally } = await holdTo('forms', 60, compareOneFeature, { comparisons: 500, definite: 300 });
  for (const kind of ['a binding in one part', 'a value in the reference', 'two types, an attribute']) for (const reader of READERS) expect(tally[`${kind}, ${reader}: answered`] ?? 0, `${kind}, ${reader}`).toBeGreaterThan(0);
}, 180_000);

// The limit itself is not read, so only what it does not concern has to have an answer. Another level of the same tank it may
// concern: a tank that cannot meet the limit is none, and has no levels.
it('no end and no design is given past a limit that is not read, whichever way it takes to the value', async () => {
  const { tally } = await holdTo('forms', 40, compareUnreadLimits, { comparisons: 230, definite: 80 });
  expect(tally['an end of another thing'] ?? 0).toBeGreaterThan(0);
  expect(tally['an end of another thing: open'] ?? 0).toBe(0);
}, 180_000);
