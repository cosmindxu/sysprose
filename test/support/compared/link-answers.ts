/**
 * `links --budget` against the worlds of ../independent/link-loads: what is proved is over in no world, what is refuted in
 * every one, and a link with no exchange at all is neither.
 */
import { linkBudgetReport } from '../../../src/semantics/link-budgets';
import { drawLinks, loadsOf } from '../independent/link-loads';
import { Tally, loaded, seedOf, type Compared, type Seeds } from './compared';

export async function compareLinks(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('links');
  for await (const { model, drawn } of loaded(seeds, 20, drawLinks, tally)) {
    for (const row of (await linkBudgetReport(model)).rows) {
      const seed = seedOf(row.link);
      const name = row.link.split('::').pop()!;
      const m = drawn.get(seed)!;
      if (m.capacity[name] === undefined) continue;
      const truth = loadsOf(m, name);
      const said = `${row.link} is said ${row.verdict}, sum ${row.sum ?? '?'} (${row.detail}); it is over ${truth.over}: ${truth.example}${m.note === '' ? '' : ` [${m.note}]`}`;
      if (row.verdict !== 'proved' && row.verdict !== 'refuted') { tally.open(`no verdict, and over ${truth.empty ? 'nothing' : truth.over}`); continue; }
      tally.definite(row.verdict);
      if (truth.empty) tally.wrong(seed, 'A VERDICT ON NOTHING', said, m.text);
      else if (row.verdict === 'proved' && truth.over !== 'never') tally.wrong(seed, 'FALSE PROOF', said, m.text);
      else if (row.verdict === 'refuted' && truth.over !== 'always') tally.wrong(seed, 'FALSE REFUTATION', said, m.text);
    }
  }
  return tally.result;
}
