/**
 * What each independent comparison is held to in the tests: no disagreement that is not in ./known-faults, none of those
 * gone, every model loaded, and as many answers compared as there were when the floors were set.
 *
 * The seeds are fixed, so a failure repeats. To look at others: `INDEPENDENT_FROM=5000 npx vitest run test/integration/independent`
 * and `INDEPENDENT_COUNT=2` for twice as many of them.
 */
import { expect } from 'vitest';
import { newsOf, withKnown } from './known-faults';
import type { Area, Compared, Seeds } from './compared';

/** Lower than what the seeds here give by about a third: other seeds differ by less, and a comparison that stops comparing by more. */
export interface Floors { comparisons: number; definite: number }

const FROM = Number(process.env.INDEPENDENT_FROM ?? 1);
const TIMES = Number(process.env.INDEPENDENT_COUNT ?? 1);

export async function holdTo(area: Area, count: number, compare: (seeds: Seeds) => Promise<Compared>, floors: Floors): Promise<Compared> {
  const got = await compare(withKnown(area, FROM, count * TIMES));
  const { unknown, gone } = newsOf(got);
  expect(unknown.join('\n\n'), 'answers the text does not give').toBe('');
  expect(gone.join('\n'), 'faults of the table that are gone').toBe('');
  expect(got.leftOut, 'models that did not load').toEqual([]);
  expect(got.comparisons, 'answers compared').toBeGreaterThanOrEqual(floors.comparisons * TIMES);
  expect(got.definite, 'definite answers compared').toBeGreaterThanOrEqual(floors.definite * TIMES);
  if (process.env.INDEPENDENT_SHOW) console.log(`${area}: ${got.models} models, ${got.comparisons} compared, ${got.definite} definite\n${JSON.stringify(got.tally, null, 1)}`);
  return got;
}
