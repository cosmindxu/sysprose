/**
 * `variability` against the numbers of ../independent/family-models: a configuration that HOLDS breaks nothing said of it, and
 * one VIOLATED breaks something.
 */
import { variabilityReport } from '../../../src/semantics/variability';
import { familyModel } from '../independent/family-models';
import { Tally, loaded, packageOf, type Compared, type Seeds } from './compared';

export async function compareFamilies(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('families');
  for await (const { model, drawn } of loaded(seeds, 10, familyModel, tally)) {
    const said = new Map(variabilityReport(model).owners.flatMap((o) => o.configurations.map((c) => [c.name, c.status] as const)));
    for (const [seed, m] of drawn) {
      for (const c of m.configurations) {
        const status = said.get(`${packageOf(seed)}::${c.name}`) ?? 'not listed';
        const truth = c.broken.length === 0 ? 'nothing is broken' : 'something is broken';
        if (status !== 'holds' && status !== 'violated') { tally.open(`${status}, and ${truth}`); continue; }
        tally.definite(status);
        if ((status === 'holds') !== (c.broken.length === 0)) tally.wrong(seed, status === 'holds' ? 'FALSE PASS' : 'FALSE REFUTATION', `${c.name} ${status}; broken: ${c.broken.join(', ') || 'nothing'}`, m.text);
      }
    }
  }
  return tally.result;
}
