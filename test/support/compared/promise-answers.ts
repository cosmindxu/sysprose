/**
 * Refinement, fault trees and the composition of contracts, against the search of ../independent/component-promises.
 *
 * A definite "refined" is wrong where an implementation keeps every promise and every fact of the component and breaks what is
 * owed. "Not refined" is wrong where none keeps the promises alone and breaks it: the three reports read contracts and not
 * the component, so what only its facts rule out is counted and is no fault.
 */
import { composeReport, faultTreeReport, refinementReport } from '../../../src/api/verification';
import { admissible, bodies, counterexample, drawPromises, drawStated, inherited, pointOf, type Promises, type Stated } from '../independent/component-promises';
import { drawDivided } from '../independent/divided-values';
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

/**
 * The same three reports where the model states more than promises and bindings: derived values, asserts, defaults, and a promise
 * made by a name that is gone ({@link drawStated}).
 *
 * "Refined" is wrong where a system that keeps every promise and fact breaks what is owed, where none keeps them all, and where it
 * holds by what a part asserts of itself alone, which is no promise. "Not refined" is wrong where no system that keeps every promise and
 * fact breaks it. And an answer withheld is counted as lost where there is one by the promises, the values and the system's asserts.
 */
export async function compareStated(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('refinement');
  /** What is so: by all that is stated, and by what may be used. */
  const truth = (c: Stated, kept: (p: Stated['promises'][number]) => boolean = () => true, failed: ReadonlySet<'c' | 'd'> = new Set()): 'yes' | 'no' | 'neither' => {
    if (pointOf(c, { promises: kept, asserts: (of) => !failed.has(of), byDefault: true, broken: true })) return 'no';
    return pointOf(c, { promises: kept, asserts: () => false, broken: true }) ? 'neither' : 'yes';
  };
  const judge = (seed: number, text: string, c: Stated, gone: boolean, name: Name, outcome: string): void => {
    const can = pointOf(c, { broken: false, byDefault: true }) !== undefined;
    const right = truth(c);
    if (!TRUE.has(outcome) && !FALSE.has(outcome)) {
      tally.open(`${name}: ${outcome}`);
      // A contradiction, a name that is gone, and what only a part's own assert or a default gives are rightly left open.
      if (gone) tally.bump(`${name}: left open, for a name that is gone`);
      else if (can && right !== 'neither' && c.promises.length > 0 && outcome !== 'open') tally.bump(`${name}: lost`), tally.bump(`${name}: lost, seed ${seed}`);
      return;
    }
    tally.definite(`${name}: ${outcome}`);
    if (TRUE.has(outcome)) {
      if (right === 'no') tally.wrong(seed, 'FALSE PROOF', `${name} says ${outcome}, and a system that keeps every promise and fact breaks what is owed: ${JSON.stringify(pointOf(c, { byDefault: true, broken: true }))}`, text);
      else if (!can) tally.wrong(seed, 'PROOF OF NOTHING', `${name} says ${outcome}, and no system keeps every promise and fact`, text);
      else if (right === 'neither') tally.wrong(seed, 'PROOF BY NO PROMISE', `${name} says ${outcome}, by what a part asserts of itself or by a default alone`, text);
    } else if (right !== 'no') tally.wrong(seed, 'FALSE REFUTATION', `${name} says ${outcome}, and no system that keeps every promise and fact breaks what is owed`, text);
  };
  const of = (part: { qualifiedName: string } | null): string => part?.qualifiedName.replace(/^P\d+::/, '') ?? '';
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => drawStated(seed), tally)) {
    for (const g of (await refinementReport(model)).groups) {
      const seed = seedOf(g.system.qualifiedName);
      const c = drawn.get(seed)!;
      judge(seed, `of ${of(g.part)}: ${c.text}`, c.asked.get(of(g.part))!, c.gone, 'refine', g.outcome);
    }
    for (const g of (await faultTreeReport(model)).groups) {
      const seed = seedOf(g.top.qualifiedName);
      const c = drawn.get(seed)!;
      const stated = c.asked.get(of(g.part))!;
      const text = `of ${of(g.part)}: ${c.text}`;
      judge(seed, text, stated, c.gone, 'fault tree', g.outcome);
      if (g.outcome !== 'cut-sets' && g.outcome !== 'no-cut-set') continue;
      // Each promise by itself: is what is owed lost with it, where the part that breaks it is held to nothing it asserts?
      for (const p of stated.promises) {
        const lost = truth(stated, (x) => x !== p, new Set([p.of]));
        const single = g.cutSets.some((s) => s.order === 1 && s.events[0]!.includes(`::${p.name}`));
        const open = g.undecided.some((u) => u.order === 1 && u.events[0]!.includes(`::${p.name}`));
        tally.bump(`fault tree: one promise ${single ? 'cuts' : open ? 'left open' : 'cuts not'}`);
        if (single && lost !== 'no') tally.wrong(seed, 'FALSE CUT SET', `${p.name} alone is called a cut set, and nothing breaks what is owed without it`, text);
        if (!single && !open && lost !== 'yes') tally.wrong(seed, 'CUT SET MISSED', `${p.name} alone is called none, and what is owed is broken without it`, text);
      }
    }
  }
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawStated(seed); return { ...c, text: c.need }; }, tally)) {
    for (const row of (await composeReport(model)).result?.rows ?? []) {
      if (!row.contract.qualifiedName.endsWith('::Need')) continue;
      const seed = seedOf(row.contract.qualifiedName);
      const c = drawn.get(seed)!;
      // Of which system the n is: S0's for a promise of S0's n, that of S for the S that has it.
      const holder = of(row.part).split('::')[0]!;
      judge(seed, `of ${holder}: ${c.text}`, c.needOf(holder), c.gone, 'compose', row.outcome);
    }
  }
  return tally.result;
}

/**
 * `refine` and `fault-tree` where a value divides by what may be zero, or is given by what this tool does not read ({@link drawDivided}).
 *
 * "Refined" is wrong where a system that keeps every promise breaks what is owed, by a quotient by zero too. "Not refined" is held to
 * the point it shows, worked out from the parts alone. What is withheld is counted as lost where every value is read and nothing breaks it.
 */
export async function compareDivided(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('refinement');
  for await (const { model, drawn } of loaded(seeds, 20, drawDivided, tally)) {
    const refined = new Map<number, string>();
    for (const g of (await refinementReport(model)).groups) {
      const seed = seedOf(g.system.qualifiedName);
      const c = drawn.get(seed)!;
      refined.set(seed, g.outcome);
      if (g.outcome === 'refined') {
        tally.definite('refine: refined');
        const broken = c.broken();
        if (broken) tally.wrong(seed, 'FALSE PROOF', `refine says refined, and ${JSON.stringify(broken)} keeps every promise and breaks what is owed`, c.text);
      } else if (g.outcome === 'not-refined') {
        tally.definite('refine: not-refined');
        const shown = g.obligations.find((o) => o.outcome === 'refuted')!.witness;
        const of = (part: string): number => shown.find((w) => w.symbol.endsWith(`::${part}::y`))?.value as number | undefined ?? 0;
        if (!c.breaks(of('c'), of('d'))) tally.wrong(seed, 'FALSE REFUTATION', `refine says not refined, and the point it shows breaks nothing: ${JSON.stringify(shown)}`, c.text);
      } else {
        tally.open(`refine: ${g.outcome}`);
        if (g.outcome !== 'inconclusive') continue;
        const broken = c.broken();
        if (broken?.known === false) tally.bump('refine: left open, for a zero divisor');
        else if (c.unread) tally.bump('refine: left open, for a value not read');
        else if (broken === undefined) tally.bump(`refine: lost, seed ${seed}`);
      }
    }
    for (const g of (await faultTreeReport(model)).groups) {
      const seed = seedOf(g.top.qualifiedName);
      const other = refined.get(seed);
      if (!TRUE.has(g.outcome) && !FALSE.has(g.outcome)) { tally.open(`fault tree: ${g.outcome}`); continue; }
      tally.definite(`fault tree: ${g.outcome}`);
      if (TRUE.has(g.outcome) !== (other === 'refined') || FALSE.has(g.outcome) !== (other === 'not-refined')) tally.wrong(seed, 'TWO ANSWERS', `fault-tree says ${g.outcome}, and refine ${other}`, drawn.get(seed)!.text);
    }
  }
  return tally.result;
}
