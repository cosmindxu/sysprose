/**
 * `refine` and `fault-tree` against the search of ../independent/deep-promises: promises at more than one level, and of parts that
 * stand for several.
 *
 * A definite answer is wrong where a reading of the text says otherwise: "refined" where a system that keeps the nearest promises
 * breaks what is owed, one of these promises rests on what the others do not give, or none can be built; "not refined" where none of
 * this is so, or none can be built; "vacuous" where one can be built, unless the numbers of the text contradict each other; and a cut set where it is none, is not minimal, or one within the
 * bound is left out; the failure of one of several may be told by its own name or by that of the several. An answer that is withheld is counted
 * with what the search says, and as lost where every reading says the same and every part is there for certain.
 */
import { faultTreeReport, refinementReport } from '../../../src/api/verification';
import { drawDeep, type Truth } from '../independent/deep-promises';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

const shown = (sets: readonly (readonly string[])[]): string => sets.map((s) => `{${s.join(', ')}}`).join(' ') || 'none';
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
const worded = (t: Truth): string => (!t.can ? 'none can be built' : t.holds && t.met ? 'refined' : 'not refined');

export async function compareDeep(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('promises further down');
  for await (const { model, drawn } of loaded(seeds, 10, drawDeep, tally)) {
    const trees = (await faultTreeReport(model)).groups;
    for (const g of (await refinementReport(model)).groups) {
      const seed = seedOf(g.system.qualifiedName);
      const m = drawn.get(seed)!;
      const short = (name: string): string => name.replace(`${packageOf(seed)}::`, '');
      const [contract, part] = [short(g.system.qualifiedName), short(g.part!.qualifiedName)];
      const [root, ...rest] = part.split('::');
      const wrong = (kind: string, detail: string): void => tally.wrong(seed, kind, `${contract} of ${part}: ${detail}\n  [${m.ways.join('; ')}]`, m.text);
      const truths = m.ask(contract, part);
      if (truths === undefined) { tally.definite('a system nobody asked about'); wrong('A SYSTEM THE TEXT HAS NOT', g.outcome); continue; }
      const words = [...new Set(truths.map(worded))];
      const sure = words.length === 1 && !m.loose && !m.asserted;
      const beside = m.divided ? ', beside a quotient without a value' : m.numbered ? ', beside a number of the package' : '';
      /** Where an answer is withheld: what is so, and whether that is an answer lost. */
      const open = (name: string): void => tally.open(`${name}: open, ${words.length > 1 ? 'and it is as one reads it' : `and ${words[0]}`}${m.loose ? ', with a part that may not be there' : ''}`);

      if (g.outcome === 'inconclusive') { open('refine'); if (sure) tally.bump(`refine: lost${beside}`); }
      else {
        tally.definite(`refine: ${g.outcome}`);
        const as = { refined: 'refined', 'not-refined': 'not refined', vacuous: 'none can be built' }[g.outcome];
        if (g.outcome === 'vacuous' && truths.every((x) => x.clash)) tally.bump('vacuous by the numbers of the text');
        else if (words.some((w) => w !== as)) wrong(`REFINE SAYS ${g.outcome.toUpperCase()}`, `it is ${words.join(' or ')}; ${g.detail.slice(0, 500)}`);
      }

      const t = trees.find((x) => x.top.id === g.system.id && x.part.qualifiedName === g.part!.qualifiedName);
      if (t === undefined) { wrong('NO TREE', 'refine has the system'); continue; }
      /** An event as the search names it: the contract, and where the part is in the root. */
      const events = t.events.map((e) => ({ name: e.contract.qualifiedName, on: `${e.contract.qualifiedName} on ${e.part!.qualifiedName}`, as: `${short(e.contract.qualifiedName)} on ${short(e.part!.qualifiedName).split('::').slice(1).join('.')}` }));
      const said = t.cutSets.map((s) => ({ minimal: s.minimal, events: s.events.map((n) => (events.find((e) => e.on === n) ?? events.find((e) => e.name === n)!).as).sort() }));
      for (const s of said) for (const truth of truths) {
        if (!truth.can) wrong('A CUT SET OF WHAT CANNOT BE BUILT', shown([s.events]));
        else if (![...truth.cutSets, ...truth.named].some((c) => c.every((x) => s.events.includes(x)))) wrong('NO CUT SET', `said {${s.events.join(', ')}}; they are ${shown(truth.cutSets)}`);
        else if (s.minimal && ![...truth.cutSets, ...truth.named].some((c) => same(c, s.events))) wrong('NOT MINIMAL', `said {${s.events.join(', ')}}; they are ${shown(truth.cutSets)}`);
      }
      if (t.outcome === 'inconclusive') { open('fault tree'); if (sure) tally.bump(`fault tree: lost${beside}`); continue; }
      tally.definite(`fault tree: ${t.outcome}`);
      for (const truth of truths) {
        if (t.outcome === 'vacuous' && truth.clash) continue;
        const as = !truth.can ? 'vacuous' : !truth.holds ? 'top-event-open' : truth.cutSets.some((s) => s.length <= t.maxOrder) ? 'cut-sets' : 'no-cut-set';
        if (as !== t.outcome) { wrong(`FAULT TREE SAYS ${t.outcome.toUpperCase()}`, `it is ${as}: ${shown(truth.cutSets)}; ${t.detail.slice(0, 400)}`); continue; }
        const missed = as === 'cut-sets' ? truth.cutSets.filter((s) => s.length <= t.maxOrder && !said.some((x) => same(x.events, s)) && !t.undecided.some((u) => u.events.length <= s.length)) : [];
        if (missed.length > 0) wrong('A CUT SET LEFT OUT', `${shown(missed)}; said ${shown(said.map((x) => x.events))}`);
        if (t.singlePointOfFailure !== null && t.singlePointOfFailure !== truth.cutSets.some((s) => s.length === 1)) wrong('A SINGLE POINT OF FAILURE', `said ${t.singlePointOfFailure}; the sets are ${shown(truth.cutSets)}`);
      }
      tally.bump(`asked of ${root}${rest.length > 0 ? ', a part' : ''}`);
    }
  }
  return tally.result;
}
