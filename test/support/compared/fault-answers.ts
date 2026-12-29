/**
 * `fault-tree` against the search of ../independent/fault-models: the cut sets it lists are cut sets and minimal, none within its
 * bound is left out, and what it calls broken from the start, or a set of promises nobody can keep, is.
 *
 * A model it does not decide is counted by what the search says of it.
 */
import { faultTreeReport } from '../../../src/api/verification';
import { drawFaults } from '../independent/fault-models';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

const last = (name: string): string => name.split('::').at(-1)!;
const shown = (sets: readonly (readonly string[])[]): string => sets.map((s) => `{${s.join(', ')}}`).join(' ') || 'none';

export async function compareFaults(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('fault trees');
  for await (const { model, drawn } of loaded(seeds, 10, drawFaults, tally)) {
    for (const g of (await faultTreeReport(model)).groups) {
      const seed = seedOf(g.top.qualifiedName);
      const m = drawn.get(seed)!;
      const of = g.part.qualifiedName.replace(`${packageOf(seed)}::`, '');
      const truth = m.asked[of];
      const wrong = (kind: string, detail: string): void => tally.wrong(seed, kind, `of ${of}, ${g.outcome}, order ${g.maxOrder}: ${detail} [${m.ways.join('; ')}]`, m.text);
      if (truth === undefined) { tally.definite('a system nobody asked about'); wrong('A TREE THE TEXT HAS NOT', of); continue; }
      const word = truth.vacuous ? 'vacuous' : truth.cutSets[0]?.length === 0 ? 'top-event-open' : truth.cutSets.some((s) => s.length <= m.order) ? 'cut-sets' : 'no-cut-set';
      // It names no more than there are events.
      if (g.maxOrder !== Math.min(m.order, Math.max(1, g.events.length + (g.linkEvents?.length ?? 0)))) wrong('ANOTHER BOUND', `the text says ${m.order}`);
      if (g.outcome === 'inconclusive') { tally.open(`open, and it is ${word}${m.ways.some((w) => /its type|inherited|owed|of it/.test(w)) ? ', a clause written elsewhere' : ''}`); continue; }
      tally.definite(g.outcome);
      const said = g.cutSets.map((s) => s.events.map(last).sort());
      const true_ = truth.cutSets.filter((s) => s.length <= g.maxOrder);
      if (g.outcome === 'vacuous' || word === 'vacuous') { if (g.outcome !== word) wrong('VACUOUS OR NOT', `it is ${word}`); continue; }
      if (g.outcome === 'top-event-open') { if (word !== g.outcome) wrong('BROKEN WITH NOTHING FAILED', `the cut sets are ${shown(truth.cutSets)}; ${g.detail.slice(g.detail.indexOf('witness'), g.detail.indexOf('witness') + 250)}`); continue; }
      if (word === 'top-event-open') { wrong('NOT BROKEN WITH NOTHING FAILED', `said ${shown(said)}, and it is broken with every promise kept`); continue; }
      const holds = (s: readonly string[], sets: readonly (readonly string[])[]): boolean => sets.some((t) => t.length === s.length && t.every((x) => s.includes(x)));
      const extra = said.filter((s) => !holds(s, true_));
      const missed = true_.filter((s) => !holds(s, said) && !g.undecided.some((u) => u.events.map(last).every((x) => s.includes(x))));
      const single = g.singlePointOfFailure !== null && g.singlePointOfFailure !== true_.some((s) => s.length === 1);
      if (extra.length > 0 || missed.length > 0 || single) wrong('OTHER CUT SETS', `said ${shown(said)}${g.singlePointOfFailure ? ', a single point of failure' : ''}; the minimal ones are ${shown(true_)}`);
    }
  }
  return tally.result;
}
