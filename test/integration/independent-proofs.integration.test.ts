/** Proofs, refutations and vacuity over random designs left open, against a search for a design by a reader written from the standard alone. */
import { expect, it } from 'vitest';
import { compareProofs, redefined } from '../support/compared/design-answers';
import { holdTo } from '../support/compared/held-to';

it('no design breaks a proof, meets a refuted clause, or meets assumptions called empty', async () => {
  const { tally } = await holdTo('proofs', 45, compareProofs, { comparisons: 230, definite: 90 });
  for (const claim of ['smt: proved', 'smt: refuted', 'smt: vacuous', 'literal: holds-at-values', 'literal: refuted']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);

/** Designs whose H2 lost what H asserts of the feature it redefines, once released: requirements against it were called consistent. */
const LOST = [79, 116, 144, 146, 199, 280];
it('nor where a special redefines features, its values released with those of its general', async () => {
  const { tally } = await holdTo('proofs', 45, (seeds) => compareProofs({ ...seeds, also: [...(seeds.also ?? []), ...LOST] }, redefined), { comparisons: 185, definite: 84 });
  for (const claim of ['released: proved', 'released: refuted', 'requirements together: inconsistent']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);
