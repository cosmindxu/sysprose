/** Constraints over sums, parameters, each of several parts and the ends of an interface, against answers worked out from the standard alone. */
import { expect, it } from 'vitest';
import { compareForms } from '../support/compared/form-answers';
import { holdTo } from '../support/compared/held-to';

it('every definite answer is the one the text gives, and few that it gives are lost', async () => {
  const { tally } = await holdTo('forms', 60, compareForms, { comparisons: 600, definite: 400 });
  const lost = (reader: string): number => Object.entries(tally).filter(([k]) => k.endsWith(`${reader}: lost`)).reduce((n, [, v]) => n + v, 0);
  const answered = (reader: string): number => Object.entries(tally).filter(([k]) => k.endsWith(`${reader}: answered`)).reduce((n, [, v]) => n + v, 0);
  for (const reader of ['check', 'numeric', 'smt', 'literal']) expect(lost(reader) / (lost(reader) + answered(reader)), `${reader}: part lost`).toBeLessThan(0.05);
}, 180_000);
