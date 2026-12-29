/**
 * Refinement, fault trees and the composition of contracts over ../independent/system-statements: systems that say things of their
 * parts wherever a text can.
 *
 * "Refined" is wrong where a system that keeps every promise breaks what is owed, by all that is stated or by what may be made use
 * of: how values are computed, what the system asserts, what requirements and packages give. It is wrong too where no system keeps
 * the promises and what is asserted. "Not refined" is wrong where none that keeps the promises and all that is stated breaks it, and
 * "vacuous" where one keeps them all. An answer withheld is counted, by what the model has that this tool does not read.
 */
import { composeReport, faultTreeReport, refinementReport } from '../../../src/api/verification';
import { namesIn, not, pointWith, type Formula, type Point } from '../independent/system-formulas';
import { drawSystem, type Part, type Statement, type System, type Use } from '../independent/system-statements';
import { Tally, loaded, seedOf, type Compared, type Seeds } from './compared';

/** What follows, of one system. */
interface Truth {
  /** A proof by what may be made use of, of a system that can be. */
  proved: boolean;
  /** A system that keeps the promises and all that is stated and breaks what is owed. */
  broken?: Point;
  /** One that breaks it but for what is only asserted or given. */
  weak?: Point;
  /** No system can be. */
  nothing: boolean;
}

const SURE: readonly Use[] = ['sure'];
const FIRM: readonly Use[] = ['sure', 'asserted'];
const FIXED: readonly Use[] = ['sure', 'asserted', 'plain'];
const COMPUTED: readonly Use[] = ['sure', 'asserted', 'start, computed'];
const STATED: readonly Use[] = ['sure', 'asserted', 'plain', 'start, computed'];
const ALL: readonly Use[] = [...STATED, 'start'];

/**
 * `kept`: the promises still kept; `failed`: the parts that broke one, and so have not the values they start from. What they assert and
 * compute they keep to: they are of their type all the same.
 */
export function truthOf(s: System, kept: (p: System['promises'][number]) => boolean = () => true, failed: ReadonlySet<Part> = new Set(), assumes = true): Truth {
  const promised = s.promises.filter(kept).map((p) => p.holds);
  const says = (x: Statement): boolean => !x.use.startsWith('start') || x.of === undefined || !failed.has(x.of);
  // A number that a value computed beside it reads, or one of the system that anything it states reads, is a parameter of that where no
  // promise speaks of it: `u` in `q = v.m / u`.
  const spoken = new Set(s.promises.flatMap((p) => namesIn(p.holds)));
  const beside = (name: string): string => (name.includes('.') ? name.split('.')[0]! : '');
  const read = [
    ...s.stated.filter((y) => y.use === 'sure').map((y) => ({ y: y as Statement | undefined, at: y.gives === undefined ? '' : beside(y.gives), names: namesIn(y.holds) })),
    ...s.quotients.map((q) => ({ y: undefined, at: beside(q.q), names: [...Object.keys(q.over.by), ...Object.keys(q.by.by)] })),
  ];
  const isParameter = (x: Statement): boolean => x.use === 'plain' && x.gives !== undefined && !spoken.has(x.gives) && read.some((r) => r.y !== x && r.names.includes(x.gives!) && (x.gives === 't' || r.at === beside(x.gives!)));
  // A number a part states for a feature of its own is this design's, and a refinement is about every part that keeps its promises: it
  // proves nothing and stands against no counterexample. Only one that is a parameter of what is stated beside it, and that no promise,
  // binding or owed condition speaks of, is held.
  const named = new Set([...spoken, ...namesIn(s.owes), ...(s.assumes === undefined ? [] : namesIn(s.assumes)), ...s.stated.filter((x) => x.form.startsWith('a binding')).flatMap((x) => namesIn(x.holds))]);
  const readBeside = (x: Statement): boolean => [
    ...s.stated.filter((y) => y !== x && y.gives !== x.gives && (y.gives !== undefined ? beside(y.gives) : (y.of ?? '')) === beside(x.gives!)).map((y) => namesIn(y.holds)),
    ...s.quotients.filter((q) => beside(q.q) === beside(x.gives!)).map((q) => [...Object.keys(q.over.by), ...Object.keys(q.by.by)]),
  ].some((names) => names.includes(x.gives!));
  const isDesign = (x: Statement): boolean => (x.use === 'plain' || x.use === 'start') && x.gives !== undefined && beside(x.gives) !== '' && namesIn(x.holds).length === 1 && (named.has(x.gives) || !readBeside(x));
  const by = (uses: readonly Use[], designs = false): Formula[] => s.stated.filter((x) => (uses.includes(x.use) || (uses.includes('sure') && isParameter(x))) && says(x) && (designs || !isDesign(x))).map((x) => x.holds);
  const given = assumes && s.assumes !== undefined ? [s.assumes] : [];
  const denied = [...given, not(s.owes)];
  const can = (facts: readonly Formula[], loosely: boolean): Point | undefined => pointWith(facts, s.quotients, loosely);
  const nothing = can([...promised, ...given, ...by(COMPUTED)], true) === undefined || can(by(FIXED, true), true) === undefined;
  // A `default` that cannot stand is there to be given anew.
  const all = can([...promised, ...given, ...by(ALL)], true) === undefined ? STATED : ALL;
  const broken = can([...promised, ...by(all), ...denied], false);
  const weak = can([...promised, ...by(SURE), ...denied], true);
  const proved = weak === undefined && can([...promised, ...given, ...by(FIRM)], false) !== undefined && can(by(FIXED, true), false) !== undefined;
  return { proved, nothing, ...(broken === undefined ? {} : { broken }), ...(weak === undefined ? {} : { weak }) };
}

/**
 * The same without what is stated of values the question does not meet, by itself or by way of others. A contradiction there means that
 * no system can be, and the tool looks for it; but where one of those statements is not read, an answer about other values stands.
 */
function inQuestion(s: System): System {
  const asked = new Set([...s.promises.map((p) => p.holds), s.owes, ...(s.assumes === undefined ? [] : [s.assumes])].flatMap(namesIn));
  let said = [...s.stated.map((x) => ({ x: x as Statement | undefined, gives: x.gives, names: namesIn(x.holds) })), ...s.quotients.map((q) => ({ x: undefined, gives: q.q as string | undefined, names: [q.q, ...Object.keys(q.over.by), ...Object.keys(q.by.by)] }))];
  // How a value is had that nothing else speaks of says nothing of what it is had from.
  for (let was = -1; was !== said.length; ) {
    was = said.length;
    said = said.filter((x) => x.gives === undefined || asked.has(x.gives) || said.some((y) => y !== x && y.names.includes(x.gives!)));
  }
  const met = new Set(asked);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { names } of said) if (names.some((n) => met.has(n))) for (const n of names) if (!met.has(n)) { met.add(n); grew = true; }
  }
  const left = new Set(said.flatMap((x) => (x.x !== undefined && x.names.some((n) => met.has(n)) ? [x.x] : [])));
  return { ...s, stated: s.stated.filter((x) => left.has(x)) };
}

const TRUE = new Set(['refined', 'cut-sets', 'no-cut-set', 'discharged']);
const FALSE = new Set(['not-refined', 'top-event-open', 'refuted']);
/** What the tool says it does not read, and an answer beside it may be withheld. */
const UNREAD = /max|sqrt|as Real|an item of a list|a subset|beside$|two parts down|from the part beside it|inside one with parts|whole|two with parts|to start from|default/;

/** Is something not read that is about no value in question? */
const isApart = (s: System): boolean => { const near = new Set(inQuestion(s).stated); return s.stated.some((x) => UNREAD.test(x.form) && !near.has(x)); };

export async function compareSystems(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('refinement');
  const judge = (seed: number, text: string, s: System, forms: readonly string[], name: string, outcome: string, assumes = true): Truth => {
    const truth = truthOf(s, undefined, undefined, assumes);
    const word = truth.proved ? 'proved' : truth.broken !== undefined ? 'broken' : truth.nothing ? 'nothing' : 'neither';
    const wrong = (kind: string, detail: string): void => {
      const there = isApart(s) && outcome !== 'vacuous' ? truthOf(inQuestion(s), undefined, undefined, assumes) : undefined;
      if (there !== undefined && (TRUE.has(outcome) ? there.proved : there.broken !== undefined)) { tally.bump(`${name}: ${outcome}, beside a contradiction about other values`); return; }
      tally.wrong(seed, kind, `${name} says ${outcome}, ${detail} [${[...new Set([...s.stated.map((x) => x.form), ...forms])].join('; ')}]`, text);
    };
    if (!TRUE.has(outcome) && !FALSE.has(outcome) && outcome !== 'vacuous') {
      tally.open(`${name}: ${outcome}`);
      const why = [...new Set([...s.stated.map((x) => x.form), ...forms])].filter((f) => UNREAD.test(f));
      tally.bump(`${name}: withheld, and it is ${word}`);
      if (word !== 'neither' && outcome !== 'open' && s.promises.length > 0 && why.length === 0) { tally.bump(`${name}: lost`); tally.bump(`${name}: lost, seed ${seed}, ${word}`); }
      return truth;
    }
    tally.definite(`${name}: ${outcome}`);
    if (outcome === 'vacuous') { if (!truth.nothing) wrong('NOT VACUOUS', 'and a system can be'); }
    else if (TRUE.has(outcome)) {
      if (truth.broken !== undefined) wrong('FALSE PROOF', `and a system that keeps every promise and all that is stated breaks what is owed: ${JSON.stringify(truth.broken)}`);
      else if (truth.weak !== undefined) wrong('PROOF BY NO PROMISE', `by what is only asserted or given: ${JSON.stringify(truth.weak)} is excluded by nothing else`);
      else if (!truth.proved) wrong('PROOF OF NOTHING', 'and no system can be');
    } else if (truth.broken === undefined) wrong('FALSE REFUTATION', 'and no system that keeps the promises and all that is stated breaks what is owed');
    return truth;
  };
  const of = (part: { qualifiedName: string } | null): string => part?.qualifiedName.replace(/^P\d+::/, '') ?? '';
  for await (const { model, drawn } of loaded(seeds, 12, drawSystem, tally)) {
    for (const g of (await refinementReport(model)).groups) {
      const seed = seedOf(g.system.qualifiedName);
      const c = drawn.get(seed)!;
      judge(seed, `of ${of(g.part)}: ${c.text}`, c.asked.get(of(g.part))!, c.forms, 'refine', g.outcome);
    }
    for (const g of (await faultTreeReport(model)).groups) {
      const seed = seedOf(g.top.qualifiedName);
      const c = drawn.get(seed)!;
      const s = c.asked.get(of(g.part))!;
      const text = `of ${of(g.part)}: ${c.text}`;
      judge(seed, text, s, c.forms, 'fault tree', g.outcome);
      if (g.outcome !== 'cut-sets' && g.outcome !== 'no-cut-set') continue;
      // Every set of promises within the bound: is what is owed lost with it?
      const last = (name: string): string => name.split('::').at(-1)!;
      const [said, open] = [g.cutSets, g.undecided].map((sets) => sets.map((x) => x.events.map(last)));
      const within = (sets: readonly string[][], x: readonly string[]): boolean => sets.some((y) => y.every((e) => x.includes(e)));
      for (let bits = 1; bits < 1 << s.promises.length; bits += 1) {
        const broken = s.promises.filter((_, i) => (bits >> i) & 1);
        const names = broken.map((p) => p.name);
        if (names.length > g.maxOrder) continue;
        const listed = said!.some((x) => x.length === names.length && x.every((e) => names.includes(e)));
        if (!listed && (within(said!, names) || within(open!, names))) {
          const isOpen = open!.some((x) => x.length === names.length && x.every((e) => names.includes(e)));
          if (isOpen && !s.stated.some((x) => UNREAD.test(x.form)) && truthOf(s, (p) => !broken.includes(p), new Set(broken.map((p) => p.of))).broken !== undefined) tally.bump(`fault tree: a set that cuts left open, seed ${seed}`);
          continue;
        }
        const without = (of: System): Truth => truthOf(of, (p) => !broken.includes(p), new Set(broken.map((p) => p.of)));
        const lost = without(isApart(s) && without(s).nothing ? inQuestion(s) : s);
        const kind = listed && lost.broken === undefined ? 'FALSE CUT SET' : !listed && !lost.proved ? 'CUT SET MISSED' : undefined;
        tally.bump(`fault tree: ${listed ? 'a set cuts' : 'a set cuts not'}`);
        if (kind !== undefined) tally.wrong(seed, kind, `{${names.join(', ')}}: ${JSON.stringify(lost.broken ?? lost.weak ?? {})} [${s.stated.map((x) => x.form).join('; ')}]`, text);
      }
    }
  }
  for await (const { model, drawn } of loaded(seeds, 12, (seed) => { const c = drawSystem(seed); return { ...c, text: c.need }; }, tally)) {
    for (const row of (await composeReport(model)).result?.rows ?? []) {
      if (!row.contract.qualifiedName.endsWith('::Need')) continue;
      const seed = seedOf(row.contract.qualifiedName);
      const c = drawn.get(seed)!;
      // Of which system the part is: `S::n` is S0's where S says nothing of it.
      judge(seed, `${of(row.part)}: ${c.text}`, c.consumer.get(of(row.part).split('::')[0]!)!, c.forms, 'compose', row.outcome, false);
    }
  }
  return tally.result;
}
