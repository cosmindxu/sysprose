/** Ports with ports in them: whether two conform, which way their items go, what crosses, and which are joined to nothing. */
import { expect, it } from 'vitest';
import { holdTo } from '../support/compared/held-to';
import { comparePorts } from '../support/compared/port-answers';

it('ports in ports conform, carry and are joined as the text says, wherever its readings agree', async () => {
  const { tally } = await holdTo('nested ports', 60, comparePorts, { comparisons: 650, definite: 620 });
  for (const claim of [
    'check: a clash', 'check: no clash', 'check: ends that fit', 'check: ends that do not fit', 'icd: CONSISTENT', 'icd: UNCARRIED',
    'links: proved', 'links: refuted', 'connectivity: a joined port', 'connectivity: an idle port',
  ]) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 180_000);
