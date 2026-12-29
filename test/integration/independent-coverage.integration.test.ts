/** What satisfies, verifies and derives each requirement of random models, by every way the text can say it. */
import { expect, it } from 'vitest';
import { compareCoverage } from '../support/compared/coverage-answers';
import { holdTo } from '../support/compared/held-to';

it('a requirement has the links the text states, and no other', async () => {
  const { tally } = await holdTo('coverage', 60, compareCoverage, { comparisons: 1650, definite: 1650 });
  for (const reader of ['requirements', 'trace']) for (const relation of ['satisfied', 'verified', 'derived']) for (const said of ['a link', 'none']) {
    expect(tally[`${reader}, ${relation}: ${said}`] ?? 0, `${reader}, ${relation}: ${said}`).toBeGreaterThan(0);
  }
}, 180_000);
