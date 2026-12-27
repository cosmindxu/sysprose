/**
 * Links of parts and the exchanges allocated to them, drawn from a seed, with every way the text leaves open worked through.
 *
 * A model has a definition `Net` with a link `l`, definitions that hold a `Net`, usages of each, and names that stand for a
 * part there is already: a value or a binding (SysML 7.13.3), a subset of a part that is one (KerML 7.3.4.4), a redefinition
 * under another name (KerML 7.3.4.5), a link that subsets the link. Exchanges are allocated by paths (KerML 7.3.4.6), written in
 * the package, in a definition or in a usage.
 *
 * An exchange is one of the part it is in: a `Ctl` has a flow `h`, so `c0.h` and `c1.h` are two, and `c0.h` and `q.h` with `q = c0`
 * are one. A part of a multiplicity has as many: `part c [3] { flow g; allocate g to l; }` puts three on the link, while the path `cs.h`
 * through `cs [2]` says one of them at least, and not which.
 *
 * What the text leaves open is a {@link Choice}: which part a reference with no value is, which of several parts a path takes.
 * {@link loadsOf} works out the load of every link for each combination: over in all of them, it is over; in none, it is not.
 * A part beside the ones written, which an open reference may be too, is one more of the parts it may be.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** Which of `of` things is meant, for the text does not say. */
interface Choice { id: number; of: number }
type World = readonly number[];

/** A part that is there: a `Net`, or what holds one. */
interface Thing { kind: 'Net' | 'Sys'; id: number; net?: Thing; second?: Thing }
/** What a name stands for, in a world. */
type Meant = (w: World) => Thing;
interface Name { path: string; meant: Meant; kind: Thing['kind'] }
/** An exchange on a link of a part, `flow` says which one: `slot` says which of the values of `l`, where there are several. */
interface Load { flow: (w: World) => string; demand: (w: World) => number; on: Meant; slot: (w: World) => number }

export interface LinkModel {
  text: string;
  note: string;
  /** The capacity of each budget, by the name of its link. */
  capacity: Record<string, number>;
  worlds: World[];
  loads: Load[];
  things: Thing[];
  /** The value of `l` that `k` is, in each part. */
  subset: ((t: Thing, w: World) => number) | undefined;
  several: number;
}

const C = '@SysproseVerification::LinkBudget';
const budget = (capacity: number): string => `{ ${C} { attribute capacity = ${capacity}; attribute unit = "kbit/s"; } }`;
/** More combinations than this and the model is drawn again with less left open. */
const MOST = 3000;

export function drawLinks(seed: number): LinkModel | undefined {
  const d = new Draw(seed);
  const choices: Choice[] = [];
  const choose = (of: number): Choice => { const c = { id: choices.length, of }; choices.push(c); return c; };
  const things: Thing[] = [];
  const thing = (kind: Thing['kind']): Thing => { const t: Thing = { kind, id: things.length }; things.push(t); return t; };
  const loads: Load[] = [];
  const note: string[] = [];
  const flows: string[] = [];
  let count = 0;

  /* The link, what it is a value of, and what the type puts on it. */
  const several = d.chance(0.12) ? 2 : 1;
  const capacity: Record<string, number> = { l: 20 };
  const k = d.chance(0.35);
  const own = k && d.chance(0.6);
  if (own) capacity.k = d.of([15, 20, 30]);
  const link = `connection l ${several > 1 ? '[2] ' : ''}connect a.p1 to b.p2 ${budget(20)}${k ? ` connection k :> l${own ? ` ${budget(capacity.k!)}` : ';'}` : ''}`;
  const subsetOf = new Map<number, Choice>();

  /** An exchange: its text, and what it asks in each world. One with a multiplicity asks that much once, or for each. */
  const exchange = (): { name: string; text: string; demand: (w: World) => number } => {
    const name = `f${count++}`;
    const demand = d.of([1, 2, 3, 4, 5, 6, 8, 10, 12, 12, 12, 15, 19, 21]);
    const odd = d.chance(0.06) ? d.of(['[2]', '[0..1]', 'negative'] as const) : undefined;
    const text = (n: number, m = ''): string => `flow ${name}${m} from a.p1 to b.p2 { ${C} { attribute demand = ${n}; } }`;
    if (odd === undefined) return { name, text: text(demand), demand: () => demand };
    note.push(`${name} ${odd}`);
    const c = choose(2);
    if (odd === 'negative') return { name, text: text(-demand), demand: (w) => (w[c.id] === 0 ? -demand : 0) };
    return { name, text: text(demand, ` ${odd}`), demand: (w) => (odd === '[2]' ? demand * (w[c.id]! + 1) : demand * w[c.id]!) };
  };
  /** `allocate f to <path>.l`, and the load it is. `at` gives the part for each instance of where it is written. */
  const allocate = (path: string, at: readonly Meant[], chance = 1): string => {
    if (!d.chance(chance)) return '';
    const e = exchange();
    const onK = k && d.chance(0.4);
    for (const on of at) {
      const which = several > 1 && !onK ? choose(several) : undefined;
      loads.push({ flow: () => e.name, demand: e.demand, on, slot: (w) => (onK ? slotOfK(on(w), w) : which === undefined ? 0 : w[which.id]!) });
    }
    return `${e.text} allocate ${e.name} to ${path === '' ? '' : `${path}.`}${onK ? 'k' : 'l'};`;
  };
  const slotOfK = (t: Thing, w: World): number => { const c = subsetOf.get(t.id); return c === undefined ? 0 : w[c.id]!; };

  /* Parts with an exchange in them. */
  const controls = d.chance(0.5);
  const asked = d.of([3, 5, 7, 8, 9, 10, 11, 12, 12, 21]);
  const ctl = controls ? `part def Ctl { part a : A; part b : B; flow h from a.p1 to b.p2 { ${C} { attribute demand = ${asked}; } } }` : '';
  /** One that may not be there asks nothing then. */
  const put = (flow: (w: World) => string, demand: (w: World) => number, on: Meant): void => {
    const which = several > 1 ? choose(several) : undefined;
    loads.push({ flow, demand, on, slot: (w) => (which === undefined ? 0 : w[which.id]!) });
  };
  /** What a `Net` or a usage of one holds, for each of the parts it is written in: its own parts with exchanges in them, all on its link. */
  const held = (tag: string, on: readonly Thing[], chance: number): string => {
    if (!controls || !d.chance(chance)) return '';
    const how = d.of(['two', 'one', 'same', 'three', 'range', 'path'] as const);
    const c = `c${tag}`;
    const each = (names: string[], open: (t: Thing) => ((w: World) => number)[] = () => []): void => {
      for (const t of on) { const there = open(t); names.forEach((x, i) => put(() => `${x} of ${t.id}`, there[i] ?? ((): number => asked), () => t)); }
    };
    if (how === 'two') { each([`${c}1.h`, `${c}2.h`]); return `part ${c}1 : Ctl; part ${c}2 : Ctl; allocate ${c}1.h to l; allocate ${c}2${d.of(['.', '::'])}h to l;`; }
    if (how === 'one') { each([`${c}1.h`]); return `part ${c}1 : Ctl; allocate ${c}1.h to l;`; }
    if (how === 'same') { each([`${c}1.h`]); return `part ${c}1 : Ctl; ref part ${c}2 : Ctl${d.of([` = ${c}1`, ` :> ${c}1`])}; allocate ${c}1.h to l; allocate ${c}2.h to l;`; }
    const m = how === 'three' ? '[3]' : how === 'range' ? '[1..2]' : '[2]';
    if (how === 'three') each([0, 1, 2].map((i) => `${c}#${i}.h`));
    // One of them is there; the second is, or is not (`[1..2]`), or is not the one meant (a path through `[2]`).
    else each([0, 1].map((i) => `${c}#${i}.h`), () => { const more = choose(2); return [(): number => asked, (w): number => asked * w[more.id]!]; });
    if (how === 'path') return `part ${c} ${m} : Ctl; allocate ${c}.h to l;`;
    return `part ${c} ${m} { part a : A; part b : B; flow h from a.p1 to b.p2 { ${C} { attribute demand = ${asked}; } } allocate h to l; }`;
  };

  /* What is there: the usages of each definition, then what the package calls them. */
  const nets = Array.from({ length: 1 + d.upTo(2) }, (_, i) => ({ name: `n${i}`, thing: thing('Net') }));
  const second = d.chance(0.3); // a second Net in Sys, or another name for the first
  const alias = second && d.chance(0.5) ? d.of(['= n', ':> n', 'bind']) : undefined;
  const renamed = d.chance(0.4); // Sub calls Sys's n by another name
  const systems = Array.from({ length: d.upTo(3) }, (_, i) => ({ name: `s${i}`, sub: d.chance(0.4), thing: thing('Sys') }));
  // A definition no usage is of is read as one of it would be.
  const lone = systems.length === 0 ? { sub: true, thing: thing('Sys') } : systems.some((s) => s.sub) ? undefined : { sub: true, thing: thing('Sys') };
  const all = [...systems, ...(lone === undefined ? [] : [lone])];
  for (const s of all) {
    s.thing.net = thing('Net');
    s.thing.second = !second ? undefined : alias !== undefined ? s.thing.net : thing('Net');
  }
  const array = d.chance(0.2) ? [thing('Net'), thing('Net')] : undefined;

  const out: string[] = [];
  const body = (what: string[]): string => { const t = what.filter((x) => x !== '').join(' '); return t === '' ? ';' : ` { ${t} }`; };
  const fixed = (t: Thing): Meant => () => t;
  out.push(`part def Net { part a : A; part b : B; ${link} @IN_NET@ }`);
  const inSys = allocate('n', all.map((s) => fixed(s.thing.net!)), 0.3);
  const inSysSecond = second ? allocate('m', all.map((s) => fixed(s.thing.second!)), 0.3) : '';
  const secondText = !second ? '' : alias === undefined ? 'part m : Net;' : alias === 'bind' ? 'ref part m : Net; bind m = n;' : alias === '= n' ? 'ref part m : Net = n;' : 'ref part m :> n;';
  out.push(`part def Sys { part a : A; part b : B; part n : Net; ${secondText} ${inSys} ${inSysSecond} }`);
  const subs = all.filter((s) => s.sub);
  const n = (sub: boolean): string => (sub && renamed ? 'nn' : 'n');
  out.push(`part def Sub :> Sys { ${renamed ? 'part nn :>> n;' : ''} ${allocate(n(true), subs.map((s) => fixed(s.thing.net!)), 0.3)} }`);
  for (const x of nets) out.push(`part ${x.name} : Net${body([allocate('', [fixed(x.thing)], 0.25), held(x.name, [x.thing], 0.25)])}`);
  for (const s of systems) out.push(`part ${s.name} : ${s.sub ? 'Sub' : 'Sys'}${body([allocate(n(s.sub), [fixed(s.thing.net!)], 0.3)])}`);
  if (array !== undefined) out.push('part ns : Net [2];');

  const names: Name[] = nets.map((x) => ({ path: x.name, meant: fixed(x.thing), kind: 'Net' as const }));
  const within = (path: string, meant: Meant, sub: boolean): Name[] => [
    { path: `${path}.${n(sub)}`, meant: (w) => meant(w).net!, kind: 'Net' },
    ...(second ? [{ path: `${path}.m`, meant: (w: World) => meant(w).second!, kind: 'Net' as const }] : []),
  ];
  for (const s of systems) names.push({ path: s.name, meant: fixed(s.thing), kind: 'Sys' }, ...within(s.name, fixed(s.thing), s.sub));
  /** Each path through the several takes one of them, whichever: a new choice for each. */
  const ofArray = (): Name => { const c = choose(2); return { path: 'ns', meant: (w) => array![w[c.id]!]!, kind: 'Net' }; };

  /* Other names for what is there, and names for what may be. */
  for (let i = d.upTo(4); i > 0; i--) {
    const name = `r${i}`;
    const how = d.of(['=', '=', 'bind', ':>', '::>', 'default', 'open', 'among'] as const);
    if (how === 'open') {
      // Any part of the kind, or one nobody wrote.
      const others = things.filter((t) => t.kind === 'Net');
      const beside = thing('Net');
      const c = choose(others.length + 1);
      out.push(`ref part ${name} : Net;`);
      names.push({ path: name, meant: (w) => others[w[c.id]!] ?? beside, kind: 'Net' });
    } else if (how === 'among') {
      if (array === undefined) continue;
      const one = ofArray();
      out.push(`${d.chance(0.5) ? 'ref ' : ''}part ${name} : Net :> ns;`);
      names.push({ ...one, path: name });
    } else {
      const of = d.of(names);
      const sub = of.kind === 'Sys' && systems.find((s) => s.name === of.path)?.sub === true;
      const type = of.kind === 'Net' ? 'Net' : sub ? 'Sub' : 'Sys';
      if (of.kind === 'Sys' && !systems.some((s) => s.name === of.path)) continue;
      out.push(how === 'bind' ? `ref part ${name} : ${type}; bind ${name} = ${of.path};` : how === 'default' ? `ref part ${name} : ${type} default ${of.path};` : how === '=' ? `ref part ${name} : ${type} = ${of.path};` : `ref part ${name} : ${type} ${how} ${of.path};`);
      names.push({ path: name, meant: of.meant, kind: of.kind });
      if (of.kind === 'Sys') names.push(...within(name, of.meant, sub));
    }
  }
  const places = names.filter((x) => x.kind === 'Net');

  /* Parts of the package with an exchange in them, other names for them, and what is allocated by each. */
  if (controls) {
    out.push(ctl);
    const parts: { path: string; which: (w: World) => string }[] = Array.from({ length: 1 + d.upTo(2) }, (_, i) => ({ path: `c${i}`, which: () => `c${i}` }));
    for (const c of parts) out.push(`part ${c.path} : Ctl;`);
    if (d.chance(0.5)) {
      const how = d.of(['=', 'bind', ':>', '::>', 'default', 'open'] as const);
      const of = d.of(parts);
      const c = how === 'open' ? choose(parts.length + 1) : undefined;
      const real = [...parts];
      out.push(how === 'open' ? 'ref part q : Ctl;' : how === 'bind' ? `ref part q : Ctl; bind q = ${of.path};` : `ref part q : Ctl ${how} ${of.path};`);
      parts.push({ path: 'q', which: (w) => (c === undefined ? of.which(w) : (real[w[c.id]!]?.which(w) ?? 'q')) });
    }
    if (d.chance(0.25)) { const c = choose(2); out.push('part cs [2] : Ctl; part one : Ctl :> cs;'); parts.push({ path: 'cs', which: () => 'cs#0' }, { path: 'one', which: (w) => `cs#${w[c.id]}` }); }
    for (let i = d.upTo(3); i > 0; i--) {
      const [from, at] = [d.of(parts), d.of(places)];
      flows.push(`allocate ${from.path}.h to ${at.path}.l;`);
      put(from.which, () => asked, at.meant);
      if (from.path === 'cs') { const more = choose(2); put(() => 'cs#1', (w) => asked * w[more.id]!, at.meant); }
    }
  }
  for (let i = 1 + d.upTo(4); i > 0; i--) {
    const at = array !== undefined && d.chance(0.25) ? ofArray() : d.of(places);
    flows.push(allocate(`${d.chance(0.2) ? `P${seed}::` : ''}${at.path}`, [at.meant]));
  }

  // What the type itself allocates is on every part of it, those only a choice can mean included.
  const everyNet = things.filter((t) => t.kind === 'Net');
  if (k) for (const t of everyNet) if (several > 1) subsetOf.set(t.id, choose(several));
  const inNet = allocate('', everyNet.map(fixed), 0.15);
  out[0] = out[0]!.replace('@IN_NET@', `${inNet} ${held('', everyNet, 0.3)}`);
  // The declarations in another order say the same.
  const shuffled = [...out, ...flows].map((x) => ({ x, at: d.next() })).sort((a, b) => a.at - b.at).map((e) => e.x);

  if (choices.reduce((p, c) => p * c.of, 1) > MOST) return undefined;
  let worlds: World[] = [[]];
  for (const c of choices) worlds = worlds.flatMap((w) => Array.from({ length: c.of }, (_, i) => [...w, i]));
  return {
    text: ['part def A { port p1; } part def B { port p2; } part a : A; part b : B;', ...shuffled].join('\n'),
    note: note.join(', '), capacity, worlds, loads, things: everyNet, several,
    subset: k ? slotOfK : undefined,
  };
}

export interface Loads {
  /** Over the capacity in every world, in none, or in some. */
  over: 'always' | 'never' | 'sometimes';
  /** No exchange on it anywhere, in every world. */
  empty: boolean;
  /** One world where it is over, or the fullest: the exchanges on the link and what they ask. */
  example: string;
}

/** The load of the link `name` (`l`, or `k`, which is one of the values of `l`) against its capacity. */
export function loadsOf(m: LinkModel, name: string): Loads {
  let over = 0;
  let empty = true;
  let most = -Infinity;
  let example = '';
  for (const w of m.worlds) {
    let worst = false;
    for (const t of m.things) {
      const on = m.loads.filter((x) => x.on(w) === t);
      if (on.length > 0) empty = false;
      for (const slot of name === 'k' ? [m.subset!(t, w)] : Array.from({ length: m.several }, (_, i) => i)) {
        const here = new Map(on.filter((x) => x.slot(w) === slot).map((x) => [x.flow(w), x.demand(w)]));
        const sum = [...here.values()].reduce((a, b) => a + b, 0);
        if (sum > m.capacity[name]!) worst = true;
        if (here.size > 0 && sum > most) { most = sum; example = `${[...here].map(([f, x]) => `${f} ${x}`).join(' + ')} = ${sum} of ${m.capacity[name]}`; }
      }
    }
    if (worst) over++;
  }
  return { over: over === 0 ? 'never' : over === m.worlds.length ? 'always' : 'sometimes', empty, example };
}
