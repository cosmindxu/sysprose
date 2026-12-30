/**
 * Refinement, fault trees and the composition of contracts, against the search of ../independent/component-promises.
 *
 * A number the component states for its own feature is of this design, and the question is about every one that keeps its promises: it
 * counts for nothing. A definite "refined" is wrong where an implementation that keeps every promise breaks what is owed. "Not refined" is
 * wrong where none that keeps every promise and what the component asserts breaks it. An answer withheld is lost where there is one. And
 * "vacuous" is wrong where a component with the numbers as they are written keeps all of it, and what the system assumes; not
 * asked where something is promised of the part beside it, which the search does not have.
 */
import { composeReport, faultTreeReport, refinementReport } from '../../../src/api/verification';
import { admissible, bodies, counterexample, relatesTwo, drawPromises, drawStated, inherited, pointOf, type Promises, type Stated } from '../independent/component-promises';
import { Tally, loaded, seedOf, type Compared, type Seeds } from './compared';

type Name = 'refine' | 'fault tree' | 'compose';
const TRUE = new Set(['refined', 'cut-sets', 'no-cut-set', 'discharged']);
const FALSE = new Set(['not-refined', 'top-event-open', 'refuted']);

/** `general`: with the component in a general type of the system, and `refine` and `fault-tree` alone. */
export async function compareRefinement(seeds: Seeds, general = false): Promise<Compared> {
  const tally = new Tally('refinement');
  const judge = (seed: number, c: Promises & { text: string }, name: Name, outcome: string): void => {
    // `compose` reads what is owed as an assumption of the system, with none above it
    const assumed = name !== 'compose';
    // A number beside an assertion of two features is one of what that says of the other, which the search leaves free.
    const held = relatesTwo(c) && /attribute \w : Real (?:default )?=/.test(c.text);
    const broken = counterexample({ ...c, values: {} }, true, assumed);
    const against = counterexample(c, false, assumed);
    if (!TRUE.has(outcome) && !FALSE.has(outcome)) {
      tally.open(`${name}: ${outcome}`);
      const written = Object.fromEntries([...c.text.matchAll(/attribute ([yu]) : Real = (-?[\d.]+);/g)].map((m) => [m[1]!, Number(m[2])]));
      if (outcome === 'vacuous' && !c.text.includes(' by S0::e;') && admissible({ ...c, values: written, promises: [...c.promises, ...(c.assumeSys ? [c.assumeSys] : [])] }, true)) tally.wrong(seed, 'NOT VACUOUS', `${name} says vacuous, and a component as written keeps every promise and what is asserted and assumed`, c.text);
      if (outcome !== 'vacuous' && outcome !== 'open' && !held && !(name === 'fault tree' && against === undefined && counterexample({ ...c, values: {}, promises: [] }, true, assumed) === undefined) && c.promises.length > 0 && admissible({ ...c, values: {} }, true) && admissible({ ...c, promises: [] }, true) && (broken !== undefined || against === undefined)) tally.bump(`${name}: lost`), tally.bump(`${name}: lost, seed ${seed}, ${broken === undefined ? 'proved' : 'broken'}`);
      return;
    }
    tally.definite(`${name}: ${outcome}`);
    if (TRUE.has(outcome)) {
      if (against) tally.wrong(seed, 'FALSE PROOF', `${name} says ${outcome}; y=${against.y} u=${against.u} keeps every promise and breaks what is owed`, c.text);
      else if (!admissible(c, true)) tally.bump(`${name}: ${outcome}, where no component keeps its promises and its facts`);
    } else if (!broken) tally.wrong(seed, 'FALSE REFUTATION', `${name} says ${outcome}; no value of the grid keeps the promises and what is asserted and breaks what is owed`, c.text);
  };
  // the same question twice: the component within the system, and the two side by side
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawPromises(seed); return { ...c, ...(general ? inherited(c, seed) : { text: bodies(c).one, asked: undefined }) }; }, tally)) {
    const asked = (seed: number, part: { qualifiedName: string } | null): Promises & { text: string } => {
      const c = drawn.get(seed)!;
      const name = part?.qualifiedName.replace(/^.*?M?\d+::/, '') ?? '';
      return c.asked === undefined ? c : { ...c.asked.get(name)!, text: `of ${name}: ${c.text}` };
    };
    for (const g of (await refinementReport(model)).groups) { const seed = seedOf(g.system.qualifiedName); judge(seed, asked(seed, g.part), 'refine', g.outcome); }
    for (const g of (await faultTreeReport(model)).groups) { 
      const seed = seedOf(g.top.qualifiedName);
      const c = asked(seed, g.part);
      judge(seed, c, 'fault tree', g.outcome);
      if (g.outcome !== 'cut-sets' && g.outcome !== 'no-cut-set' && g.undecided.length === 0) continue;
      // Each promise by itself: is what is owed lost with it, by a component that keeps to what it asserts and joins all the same?
      for (const [i, name] of c.names.entries()) {
        const without = { ...c, values: {}, promises: c.promises.filter((_, j) => j !== i) };
        const [breaks, may] = [counterexample(without, true), counterexample(without, false)];
        const isIn = (s: { order: number; events: string[] }): boolean => s.order === 1 && s.events[0]!.includes(`::${name}`);
        const [single, open] = [g.cutSets.some(isIn), g.undecided.some(isIn)];
        tally.bump(`fault tree: one promise ${single ? 'cuts' : open ? 'left open' : 'cuts not'}`);
        if (single && breaks === undefined) tally.wrong(seed, 'FALSE CUT SET', `${name} alone is called a cut set, and nothing breaks what is owed without it`, c.text);
        if (!single && !open && may !== undefined) tally.wrong(seed, 'CUT SET MISSED', `${name} alone is called none, and what is owed is broken without it: y=${may.y} u=${may.u}`, c.text);
        if (open && (breaks !== undefined || may === undefined) && !(relatesTwo(c) && /attribute \w : Real (?:default )?=/.test(c.text))) tally.bump(`fault tree: lost set, seed ${seed}`);
      }
    }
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
 * fact breaks it. With `more`, one thing more is asserted in a way that is easily overlooked. A proof does not rest on what is asserted by a
 * function nobody reads, and stands beside it whatever that says. And an answer withheld is counted as lost where there is one by the promises, the values and the system's asserts.
 */
export async function compareStated(seeds: Seeds, more = false, specials = false): Promise<Compared> {
  const tally = new Tally('refinement');
  /** What is so: by all that is stated, and by what may be used. */
  const truth = (c: Stated, kept: (p: Stated['promises'][number]) => boolean = () => true): 'yes' | 'no' | 'neither' => {
    if (pointOf(c, { promises: kept, byDefault: true, broken: true })) return 'no';
    return pointOf(c, { promises: kept, asserts: () => false, broken: true, withoutUnread: true }) ? 'neither' : 'yes';
  };
  const judge = (seed: number, text: string, c: Stated, gone: boolean, name: Name, outcome: string): void => {
    const can = pointOf(c, { broken: false, byDefault: true, withoutUnread: true }) !== undefined;
    const right = truth(c);
    if (c.unread.length > 0) tally.bump(`${name}: beside an unread assertion ${TRUE.has(outcome) ? 'proved' : FALSE.has(outcome) ? 'refuted' : 'open'}, ${right === 'no' ? 'and there is a counterexample' : 'and there is none'}`);
    if (!TRUE.has(outcome) && !FALSE.has(outcome)) {
      tally.open(`${name}: ${outcome}`);
      if (outcome === 'vacuous' && pointOf(c, { broken: false, byDefault: true })) tally.wrong(seed, 'NOT VACUOUS', `${name} says vacuous, and a system can be`, text);
      // A contradiction, a name that is gone, and what only a part's own assert or a default gives are rightly left open.
      if (gone) tally.bump(`${name}: left open, for a name that is gone`);
      // So is a tree of what nothing breaks, whatever promise fails, by what the parts assert alone.
      else if (can && right !== 'neither' && c.promises.length > 0 && outcome !== 'open' && !(name === 'fault tree' && right === 'yes' && truth(c, () => false) === 'neither')) tally.bump(`${name}: lost`), tally.bump(`${name}: lost, seed ${seed}`);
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
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => drawStated(seed, more, specials), tally)) {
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
      // Each promise by itself: is what is owed lost with it, by a part that keeps to what it asserts all the same?
      for (const p of stated.promises) {
        const lost = truth(stated, (x) => x !== p);
        const single = g.cutSets.some((s) => s.order === 1 && s.events[0]!.includes(`::${p.name}`));
        const open = g.undecided.some((u) => u.order === 1 && u.events[0]!.includes(`::${p.name}`));
        tally.bump(`fault tree: one promise ${single ? 'cuts' : open ? 'left open' : 'cuts not'}`);
        if (single && lost !== 'no') tally.wrong(seed, 'FALSE CUT SET', `${p.name} alone is called a cut set, and nothing breaks what is owed without it`, text);
        if (!single && !open && lost !== 'yes') tally.wrong(seed, 'CUT SET MISSED', `${p.name} alone is called none, and what is owed is broken without it`, text);
        if (open && lost !== 'neither') tally.bump(`fault tree: lost set, seed ${seed}`);
      }
    }
  }
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawStated(seed, more, specials); return { ...c, text: c.need }; }, tally)) {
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
