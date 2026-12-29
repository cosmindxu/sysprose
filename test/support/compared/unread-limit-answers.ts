/** What `bounds` and `consistency` say where a limit is not read, against ../independent/unread-limits: the answer or none, and of what the limit does not concern the answer. */
import { boundsReport, consistencyReport } from '../../../src/api/verification';
import { drawUnreadLimit } from '../independent/unread-limits';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

export async function compareUnreadLimits(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('forms');
  for await (const { model, drawn } of loaded(seeds, 20, drawUnreadLimit, tally)) {
    for (const g of (await consistencyReport(model, {})).groups) {
      const name = g.requirements.map((q) => q.qualifiedName).find((q) => q.endsWith('::high'));
      if (name === undefined) continue;
      const d = drawn.get(seedOf(name))!;
      if (g.outcome === 'inconclusive') { tally.open(`together, by ${d.route}: open`); continue; }
      tally.definite(`together, by ${d.route}`);
      if ((g.outcome === 'consistent') !== d.together) tally.wrong(seedOf(name), 'TOGETHER: WRONG', `${g.outcome}, by ${d.route}`, d.text);
    }
    for (const [seed, d] of drawn) for (const [i, { of, ...range }] of d.ends.entries()) {
      const { bounds } = await boundsReport(model, { measure: `${packageOf(seed)}::${of}`, sense: 'both', freeAll: true });
      const kind = [`an end, by ${d.route}`, 'an end of another level', 'an end of another thing'][i]!;
      for (const b of bounds) {
        if (b.outcome === 'inconclusive') { tally.open(`${kind}: open`); continue; }
        tally.definite(kind);
        if (b.outcome !== 'optimum' || b.value !== range[b.sense]) tally.wrong(seed, 'AN END: WRONG', `${b.sense} of ${of} is ${b.outcome} ${b.value}, and it is ${range[b.sense]}, by ${d.route}`, d.text);
      }
    }
  }
  return tally.result;
}
