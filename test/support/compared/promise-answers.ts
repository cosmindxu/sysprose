/**
 * Refinement, fault trees and the composition of contracts, against the search of ../independent/component-promises.
 *
 * A definite "refined" is wrong where an implementation keeps every promise and every fact of the component and breaks what is
 * owed. "Not refined" is wrong where none keeps the promises alone and breaks it: the three reports read contracts and not
 * the component, so what only its facts rule out is counted and is no fault.
 */
import { composeReport, faultTreeReport, refinementReport } from '../../../src/api/verification';
import { admissible, bodies, counterexample, drawPromises, inherited, type Promises } from '../independent/component-promises';
import { Tally, loaded, seedOf, type Compared, type Seeds } from './compared';

type Name = 'refine' | 'fault tree' | 'compose';
const TRUE = new Set(['refined', 'cut-sets', 'no-cut-set', 'discharged']);
const FALSE = new Set(['not-refined', 'top-event-open', 'refuted']);

/** `general`: with the component in a general type of the system, and `refine` and `fault-tree` alone. */
export async function compareRefinement(seeds: Seeds, general = false): Promise<Compared> {
  const tally = new Tally('refinement');
  const judge = (seed: number, c: Promises & { text: string }, name: Name, outcome: string): void => {
    if (!TRUE.has(outcome) && !FALSE.has(outcome)) { tally.open(`${name}: ${outcome}`); return; }
    tally.definite(`${name}: ${outcome}`);
    // `compose` reads what is owed as an assumption of the system, with none above it
    const assumed = name !== 'compose';
    const against = counterexample(c, true, assumed);
    if (TRUE.has(outcome)) {
      if (against) tally.wrong(seed, 'FALSE PROOF', `${name} says ${outcome}; y=${against.y} u=${against.u} keeps every promise and fact and breaks what is owed`, c.text);
      else if (!admissible(c, true)) tally.bump(`${name}: ${outcome}, where no component keeps its promises and its facts`);
    } else if (!counterexample(c, false, assumed)) tally.wrong(seed, 'FALSE REFUTATION', `${name} says ${outcome}; no value of the grid keeps the promises and breaks what is owed`, c.text);
    else if (!against) tally.bump(`${name}: ${outcome}, only by what the facts of the component rule out`);
  };
  // the same question twice: the component within the system, and the two side by side
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawPromises(seed); return { ...c, ...(general ? inherited(c, seed) : { text: bodies(c).one, asked: undefined }) }; }, tally)) {
    const asked = (seed: number, part: { qualifiedName: string } | null): Promises & { text: string } => {
      const c = drawn.get(seed)!;
      const name = part?.qualifiedName.replace(/^.*?M?\d+::/, '') ?? '';
      return c.asked === undefined ? c : { ...c.asked.get(name)!, text: `of ${name}: ${c.text}` };
    };
    for (const g of (await refinementReport(model)).groups) { const seed = seedOf(g.system.qualifiedName); judge(seed, asked(seed, g.part), 'refine', g.outcome); }
    for (const g of (await faultTreeReport(model)).groups) { const seed = seedOf(g.top.qualifiedName); judge(seed, asked(seed, g.part), 'fault tree', g.outcome); }
  }
  if (general) return tally.result;
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawPromises(seed); return { ...c, text: bodies(c).two }; }, tally)) {
    for (const row of (await composeReport(model)).result?.rows ?? []) {
      if (!row.contract.qualifiedName.endsWith('::Need')) continue;
      const seed = seedOf(row.contract.qualifiedName);
      judge(seed, drawn.get(seed)!, 'compose', row.outcome);
    }
  }
  return tally.result;
}
