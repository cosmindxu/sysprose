/**
 * What the commands that leave a value open say of several parts, against ../independent/open-parts: `verify --free`, both ends of
 * `bounds --free all`, `consistency`, `refine` and `fault-tree`.
 *
 * An answer withheld of parts that have a name of their own each is counted as lost: those the tool reads.
 */
import { boundsReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../../src/api/verification';
import { drawOpenParts, type OpenParts } from '../independent/open-parts';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';

export async function compareOpenParts(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('forms');
  /** `said` is what the answer says, `undefined` where it says it cannot tell. */
  const judge = (seed: number, d: OpenParts, by: string, said: string | undefined, right: string): void => {
    const kind = `${by}, ${d.group}`;
    if (said === undefined) { tally.open(`${kind}: open`); return; }
    tally.definite(`${kind}: ${right}`);
    if (said !== right) tally.wrong(seed, `${by.toUpperCase()}: WRONG`, `${by} says ${said}, and it is ${right}`, d.text);
  };
  const yes = (outcome: string, itIs: readonly string[], itIsNot: readonly string[]): string | undefined => (itIs.includes(outcome) ? 'so' : itIsNot.includes(outcome) ? 'not so' : undefined);
  const so = (is: boolean): string => (is ? 'so' : 'not so');

  for await (const { model, drawn } of loaded(seeds, 20, drawOpenParts, tally)) {
    const of = (name: string): [number, OpenParts] => { const seed = seedOf(name); return [seed, drawn.get(seed)!]; };
    const { results } = await verifyModel(model, { engine: 'smt', free: [...drawn.keys()].map((s) => `${packageOf(s)}::W::m`) });
    for (const r of results.filter((x) => x.clause.qualifiedName.endsWith('::Car::claim'))) {
      const [seed, d] = of(r.clause.qualifiedName);
      judge(seed, d, 'verify', yes(r.claim, ['proved', 'holds-at-default'], ['refuted']), so(d.follows));
    }
    for (const g of (await consistencyReport(model, {})).groups) {
      const asked = g.requirements.map((q) => q.qualifiedName);
      // `low` is of `Facts` and asks what that says.
      if (!asked.some((q) => q.endsWith('::Claim')) || !asked.some((q) => /::(?:Facts|low)$/.test(q))) continue;
      const [seed, d] = of(asked[0]!);
      judge(seed, d, 'consistency', yes(g.outcome, ['consistent'], ['inconsistent']), so(d.together));
    }
    for (const g of (await refinementReport(model)).groups) { const [seed, d] = of(g.system.qualifiedName); judge(seed, d, 'refine', yes(g.outcome, ['refined'], ['not-refined']), so(d.follows)); }
    for (const g of (await faultTreeReport(model)).groups) { const [seed, d] = of(g.top.qualifiedName); judge(seed, d, 'fault tree', yes(g.outcome, ['cut-sets', 'no-cut-set'], ['top-event-open']), so(d.follows)); }
    for (const [seed, d] of drawn) {
      for (const { of: name, range } of d.ends) {
        const { bounds } = await boundsReport(model, { measure: `${packageOf(seed)}::${name}`, sense: 'both', freeAll: true });
        for (const b of bounds) judge(seed, d, `${b.sense} of ${name.endsWith('::t') ? 'a sum' : 'a part'}`, b.outcome === 'unbounded' ? 'none' : ['optimum', 'infimum', 'supremum'].includes(b.outcome) ? `${b.outcome} ${b.value}` : undefined, Number.isFinite(range[b.sense]) ? `optimum ${range[b.sense]}` : 'none');
      }
    }
  }
  return tally.result;
}
