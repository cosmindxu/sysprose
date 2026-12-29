/**
 * Things with more than one name, drawn from a seed, and the number each name leads to in each boat that has them.
 *
 * A boat has a lamp, and the package has another one of the same name. The boat's own parts, and a part inside it, name one of the two by
 * references, by a value that is no plain name, by a part that is one of another or is given one, by a binding of two attributes or of
 * two whole ports. A part of the package may be given the lamp of a boat, and one lamp of it have its number by a binding.
 * One boat says more of its lamp than the others. What a name leads to is worked out here from the text alone:
 *
 *  - a name is looked up where it is written, the nearest first (KerML 8.2.3.5), so `lamp` in a boat is the boat's; of a boat b it is b's;
 *  - a reference with a value is the thing it names (KerML 7.4.11), and a part that subsets another one of one is that one (7.3.4.4);
 *  - a binding gives its two sides the same value (KerML 7.4.6);
 *  - what is said in a redefinition stands in place of what is redefined (7.3.4.5), and a default gives way to a value that is stated (7.4.11).
 *
 * Where two of what is left differ there is no one number, and no answer is right. Where it depends on how a default of one name is
 * weighed against a default of another, which the standard leaves to its reader, nothing is asked.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

export interface NameAsk {
  path: string;
  /** The one number the text gives there; absent where it gives none, or several. */
  is?: number;
  through: 'a name of its own' | 'a number that a name gives' | 'a reference' | 'a reference in a part' | 'a part that is another one' | 'a part given another one' | 'a value that is no name';
}
export interface NameModel {
  text: string;
  asks: NameAsk[];
  /** Constraints written in one of the boats or in the package, by their names there: whether each holds, absent where there is no one number. */
  inside: { name: string; holds?: boolean; text: string }[];
}

/** What one place of the text says of a number: by which name it is known here, and which it stands in place of. */
interface Say { n: number; soft: boolean; at: string; over: readonly string[] }
/** The voltage of one lamp or port as one of its names has it. */
type Says = readonly Say[];

const shown = (n: number, soft: boolean): string => `${soft ? 'default ' : ''}= ${n.toFixed(1)}`;
const body = (n: number, soft: boolean, by?: string): string => `{ port :>> in1 { attribute :>> voltage ${by ?? shown(n, soft)}; } }`;
/** `before`, with what `at` says in place of the defaults there. */
const instead = (before: Says, at: string, n: number, soft: boolean): Says => [{ n, soft, at, over: before.flatMap((s) => [s.at, ...s.over]) }, ...before.filter((s) => !s.soft)];

/** What is left of all that is said of one thing: a default that something stands in place of is not. */
const left = (all: Says): Says => {
  const once = [...new Map(all.map((s) => [s.at, s])).values()];
  const standing = once.filter((s) => !s.soft || !once.some((o) => o.over.includes(s.at)));
  return standing.some((s) => !s.soft) ? standing.filter((s) => !s.soft) : standing;
};
const oneOf = (all: Says): number | undefined => (new Set(all.map((s) => s.n)).size === 1 ? all[0]!.n : undefined);

/** The names of the numbers of one boat, put together. */
class Boat {
  private readonly says = new Map<string, Says>();
  /** Names of one thing: what one says stands in place of a default that another does. */
  private readonly things: string[][] = [];
  /** Two things that a binding makes one, and two numbers that one gives the same value. */
  private readonly whole: [string, string][] = [];
  private readonly same: [string, string][] = [];
  have(name: string, says: Says): void { this.says.set(name, says); this.things.push([name]); }
  one(a: string, b: string): void { this.join(this.things, a, b); }
  bind(a: string, b: string, isWhole: boolean): void { (isWhole ? this.whole : this.same).push([a, b]); }
  private join(groups: string[][], a: string, b: string): void {
    const [x, y] = [a, b].map((n) => groups.find((g) => g.includes(n))!) as [string[], string[]];
    if (x === y) return;
    groups.splice(groups.indexOf(y), 1);
    x.push(...y);
  }
  /** The number `name` leads to; `'doubt'` where it hangs on whether one of two bound ports' defaults stands in place of the other's. */
  numberOf(name: string): number | undefined | 'doubt' {
    const together = (isThing: boolean): number | undefined => {
      const things = this.things.map((g) => [...g]);
      if (isThing) for (const [a, b] of this.whole) this.join(things, a, b);
      const all = things.map((g) => [...g]);
      for (const [a, b] of [...this.whole, ...this.same]) this.join(all, a, b);
      const mine = all.find((g) => g.includes(name))!;
      const said = things.filter((t) => mine.includes(t[0]!)).flatMap((t) => left(t.flatMap((n) => this.says.get(n)!)));
      return oneOf(said.some((s) => !s.soft) ? said.filter((s) => !s.soft) : said);
    };
    const [one, two] = [together(true), together(false)];
    return one === two ? one : 'doubt';
  }
}

/** The model of `seed`; none where nothing is asked. */
export function drawNames(seed: number): NameModel | undefined {
  const d = new Draw(seed * 6101 + 17);
  // No two alike: a number read from the wrong statement then never happens to be the right one.
  const drawn = new Set<number>();
  const number = (): number => {
    let n = 1 + d.upTo(60);
    while (drawn.has(n)) n = (n % 60) + 1;
    drawn.add(n);
    return n;
  };
  const out: string[] = [];
  const ofType = number();
  const socket: Says = [{ n: ofType, soft: true, at: 'Socket', over: [] }];
  let base = socket;
  out.push(`port def Socket { attribute voltage : Real ${shown(ofType, true)}; }`);
  if (d.chance(0.3)) { const n = number(); out.push(`part def Lamp { port in1 : Socket { attribute :>> voltage ${shown(n, true)}; } }`); base = instead(base, 'Lamp', n, true); }
  else out.push('part def Lamp { port in1 : Socket; }');
  /** A lamp of two types that each say something of it. */
  const isOfTwo = d.chance(0.15);
  let ofBoth = base;
  if (isOfTwo) {
    const [one, two] = [0, 1].map((i) => ({ at: `L${i}`, n: number(), soft: d.chance(0.3) }));
    for (const { at, n, soft } of [one!, two!]) out.push(`part def ${at} :> Lamp ${body(n, soft)}`);
    ofBoth = [one!, two!].flatMap(({ at, n, soft }) => instead(base, at, n, soft));
  }

  // The lamp of the package, of the same name as the one of a boat.
  const outer = number();
  const isOuterSoft = d.chance(0.5);
  const ofPackage = instead(base, 'package', outer, isOuterSoft);
  out.push(`part lamp : Lamp ${body(outer, isOuterSoft)}`);

  const amp = 1 + d.upTo(6);
  const g = { n: number(), soft: d.chance(0.6) };
  // What is stated by a type is not stated again.
  const lamp = { how: ofBoth.some((s) => !s.soft) ? 'nothing' as const : d.of(['nothing', 'default', 'default', 'fixed', 'by the boat'] as const), n: number() };
  const lines = [`attribute amp : Real ${shown(amp, true)};`, `attribute g : Real ${shown(g.n, g.soft)};`];
  lines.push(`part lamp : ${isOfTwo ? 'L0, L1' : 'Lamp'} ${lamp.how === 'nothing' ? ';' : body(lamp.n, lamp.how === 'default', lamp.how === 'by the boat' ? '= 2.0 * amp' : undefined)}`.replace(' ;', ';'));
  const second = { n: number(), soft: d.chance(0.5) };
  lines.push(`part two : Lamp ${body(second.n, second.soft)}`);

  /** A name of the boat for a lamp or a port, and what it is: one of the names before it, or the package's lamp. */
  interface Name { name: string; is: 'lamp' | 'two' | 'the package'; through: NameAsk['through']; says: Says; isWhole: boolean; above?: number }
  const names: Name[] = [];
  // What came later is drawn apart: the rest of a seed's model stays as it was.
  const later = new Draw(seed * 7919 + 5);
  const target = (): { is: Name['is']; text: string } => d.of([{ is: 'lamp', text: 'lamp' }, { is: 'lamp', text: 'lamp' }, { is: 'two', text: 'two' }, { is: 'the package', text: `P${seed}::lamp` }] as const);
  /** The first is another thing in the one boat. */
  const isTurned = d.chance(0.15);
  for (let i = 0, count = 1 + d.upTo(2); i < count; i++) {
    const to = target();
    const isWhole = d.chance(0.5);
    const written = isWhole ? to.text : `${to.text}.in1`;
    const mayTurn = i === 0 && isTurned;
    const form = mayTurn ? 'plain' : d.of(['plain', 'plain', 'plain', 'in brackets', 'as its type', 'one of two', 'or another'] as const);
    const type = isWhole ? 'Lamp' : 'Socket';
    // The one boat may have an amp above it, and the other not: then it is another thing in each.
    const above = form !== 'one of two' ? undefined : later.chance(0.5) ? 0 : 1 + later.upTo(6);
    const value = form === 'plain' ? written : form === 'in brackets' ? `(${written})` : form === 'as its type' ? `${written} as ${type}` : form === 'one of two' ? `if amp > ${above!.toFixed(1)} ? ${written} else ${isWhole ? 'two' : 'two.in1'}` : `${written} ?? ${isWhole ? 'two' : 'two.in1'}`;
    const says = isWhole ? base : socket;
    const own = !mayTurn && d.chance(0.2) ? { n: number(), soft: false } : undefined;
    const said = own === undefined ? ';' : isWhole ? ` ${body(own.n, false)}` : ` { attribute :>> voltage ${shown(own.n, false)}; }`;
    lines.push(`ref ${isWhole ? 'part' : 'port'} r${i} : ${type} ${mayTurn ? 'default ' : ''}= ${value}${said}`);
    names.push({ name: `r${i}`, is: to.is, through: form === 'plain' ? 'a reference' : 'a value that is no name', says: own === undefined ? says : instead(says, `r${i}`, own.n, false), isWhole, ...(above === undefined ? {} : { above }) });
  }
  // A part inside the boat, which may have a lamp of its own: the nearest of the name is the one that is meant.
  const inner = d.chance(0.7) ? { hasOwn: d.chance(0.3), n: number(), of: d.of(['lamp', 'two'] as const) } : undefined;
  if (inner) lines.push(`part inner { ${inner.hasOwn ? `part lamp : Lamp ${body(inner.n, false)} ` : ''}ref port z : Socket = ${inner.of}.in1; }`);
  const spare = d.chance(0.35) ? { is: d.of(['lamp', 'two'] as const), n: number(), says: d.chance(0.6) } : undefined;
  if (spare) { const said = spare.says ? ` ${body(spare.n, false)}` : ';'; lines.push(`part spare :> ${spare.is}${said}`); }
  const given = later.chance(0.3) ? later.of(['lamp', 'two'] as const) : undefined;
  if (given) lines.push(`part given : Lamp = ${given};`);
  /** What holds in one boat alone, or in each. */
  const binding = d.of(['none', 'none', 'none', 'to g', 'to g, over the reference', 'the two', 'the whole ports'] as const);
  const first = names[0]!;
  const viaFirst = first.isWhole ? 'r0.in1' : 'r0';
  const bound = binding === 'to g' ? 'bind lamp.in1.voltage = g;' : binding === 'to g, over the reference' ? `bind ${viaFirst}.voltage = g;` : binding === 'the two' ? `bind ${viaFirst}.voltage = two.in1.voltage;` : binding === 'the whole ports' ? `bind ${viaFirst} = two.in1;` : '';
  const isEverywhere = d.chance(0.5);
  // A number of the boat that a binding gives what one of the names leads to: with a default of its own that gives way, or with none.
  const gauge = later.chance(0.4) ? { by: later.of([first.name, 'lamp', 'two']), isSoft: later.chance(0.5), n: number() } : undefined;
  if (gauge) lines.push(`attribute h : Real${gauge.isSoft ? ` ${shown(gauge.n, true)}` : ''}; bind h = ${gauge.by === first.name ? viaFirst : `${gauge.by}.in1`}.voltage;`);
  if (isEverywhere && bound) lines.push(bound);

  // The one boat, and what it says more of its lamp, of what it has, or of what a name is.
  const more = { amp: d.chance(0.5) ? 7 + d.upTo(6) : undefined, g: g.soft && d.chance(0.5) ? number() : undefined, lamp: (lamp.how === 'nothing' || lamp.how === 'default') && ofBoth.every((s) => s.soft) && d.chance(0.6) ? number() : undefined };
  const own = [
    ...(more.amp === undefined ? [] : [`attribute :>> amp = ${more.amp.toFixed(1)};`]),
    ...(more.g === undefined ? [] : [`attribute :>> g = ${more.g.toFixed(1)};`]),
    ...(more.lamp === undefined ? [] : [`part :>> lamp ${body(more.lamp, false)}`]),
    ...(isTurned ? [`ref ${first.isWhole ? 'part' : 'port'} :>> r0 = ${first.isWhole ? 'two' : 'two.in1'};`] : []),
    ...(isEverywhere || !bound ? [] : [bound]),
  ];

  const build = (isOne: boolean): Boat => {
    const b = new Boat();
    let mine = isOfTwo ? ofBoth : base;
    const ampHere = isOne && more.amp !== undefined ? more.amp : amp;
    if (lamp.how !== 'nothing') mine = instead(mine, 'the lamp', lamp.how === 'by the boat' ? 2 * ampHere : lamp.n, lamp.how === 'default');
    if (isOne && more.lamp !== undefined) mine = instead(mine, 'the one lamp', more.lamp, false);
    const two = instead(base, 'two', second.n, second.soft);
    b.have('lamp', mine);
    b.have('two', two);
    b.have('the package', ofPackage);
    b.have('g', isOne && more.g !== undefined ? [{ n: more.g, soft: false, at: 'the one g', over: ['g'] }] : [{ ...g, at: 'g', over: [] }]);
    for (const n of names) { b.have(n.name, n.says); b.one(n.name, (isOne && isTurned && n === first) || (n.above !== undefined && ampHere <= n.above) ? 'two' : n.is); }
    if (inner) {
      if (inner.hasOwn) b.have('inner.lamp', instead(base, 'inner', inner.n, false));
      b.have('inner.z', socket);
      b.one('inner.z', inner.hasOwn && inner.of === 'lamp' ? 'inner.lamp' : inner.of);
    }
    if (spare) {
      const it = spare.is === 'lamp' ? mine : two;
      b.have('spare', spare.says ? instead(it, 'spare', spare.n, false) : it);
      b.one('spare', spare.is);
    }
    if (given) { b.have('given', base); b.one('given', given); }
    if (gauge) { b.have('h', gauge.isSoft ? [{ n: gauge.n, soft: true, at: 'h', over: [] }] : []); b.bind('h', gauge.by, false); }
    if (bound && (isEverywhere || isOne)) {
      if (binding === 'to g') b.bind('lamp', 'g', false);
      else if (binding === 'to g, over the reference') b.bind('r0', 'g', false);
      else b.bind('r0', 'two', binding === 'the whole ports');
    }
    return b;
  };
  // What is said in a boat of the lamp of the package is said of the one lamp there is, in every boat, by each as it has it.
  const isOut = (n: Name): boolean => n.is === 'the package';
  const isToldOut = names.some((n) => isOut(n) && (n.says[0]!.at === n.name || (n === first && binding !== 'none' && binding !== 'to g')));
  const [plain, one] = [build(false), build(true)];
  const isInFleet = d.chance(0.25);
  const at = isInFleet ? 'f.' : '';

  const asks: NameAsk[] = [];
  const inside: { name: string; holds?: boolean; text: string }[] = [];
  const checks: string[] = [];
  const ofPackageToo: string[] = [];
  const all: { name: string; path: string; through: NameAsk['through'] }[] = [
    { name: 'lamp', path: 'lamp.in1.voltage', through: 'a name of its own' },
    { name: 'two', path: 'two.in1.voltage', through: 'a name of its own' },
    ...names.map((n) => ({ name: n.name, path: `${n.name}${n.isWhole ? '.in1' : ''}.voltage`, through: n.through })),
    ...(inner ? [{ name: 'inner.z', path: 'inner.z.voltage', through: 'a reference in a part' as const }] : []),
    ...(spare ? [{ name: 'spare', path: 'spare.in1.voltage', through: 'a part that is another one' as const }] : []),
    ...(gauge ? [{ name: 'h', path: 'h', through: 'a number that a name gives' as const }] : []),
    ...(given ? [{ name: 'given', path: 'given.in1.voltage', through: 'a part given another one' as const }] : []),
  ];
  for (const [boat, name] of [[plain, 'b1'], [one, 'b2']] as const) {
    for (const a of all) {
      const mayBeTold = isToldOut && (binding !== 'none' || names.some((n) => n.name === a.name && isOut(n)));
      const is = mayBeTold ? 'doubt' : boat.numberOf(a.name);
      if (is === 'doubt') continue;
      asks.push({ path: `${at}${name}.${a.path}`, through: a.through, ...(is === undefined ? {} : { is }) });
      if (later.chance(0.3)) {
        const [n, op] = [is !== undefined && later.chance(0.6) ? is : 1 + later.upTo(60), later.of(['<=', '>='] as const)];
        const text = `${at}${name}.${a.path} ${op} ${n.toFixed(1)}`;
        ofPackageToo.push(`constraint o${ofPackageToo.length} { ${text} }`);
        inside.push({ name: `o${ofPackageToo.length - 1}`, text, ...(is === undefined ? {} : { holds: op === '<=' ? is <= n : is >= n }) });
      }
      if (boat !== one || !d.chance(0.5)) continue;
      // No equation over a value that nobody gives: the solver would solve the model for it.
      const [n, op] = [is !== undefined && d.chance(0.6) ? is : number(), is === undefined ? d.of(['<=', '>='] as const) : d.of(['==', '<=', '>='] as const)];
      const text = `${a.path} ${op} ${n.toFixed(1)}`;
      checks.push(`constraint q${checks.length} { ${text} }`);
      inside.push({ name: `${isInFleet ? 'f::' : ''}b2::q${checks.length - 1}`, text, ...(is === undefined ? {} : { holds: op === '==' ? is === n : op === '<=' ? is <= n : is >= n }) });
    }
  }
  out.push(`part def Boat { ${lines.join(' ')} }`);
  const boats = ['part b1 : Boat;', `part b2 : Boat { ${[...own, ...checks].join(' ')} }`].join(' ');
  out.push(isInFleet ? `part f { ${boats} }` : boats, ...ofPackageToo);

  // Parts of the package that are given another one: the lamp of a boat, or one that has its number by a binding.
  const outside = later.chance(0.4) ? { boat: later.of(['b1', 'b2'] as const), of: later.of(['lamp', 'two'] as const) } : undefined;
  if (outside) {
    out.push(`part fore : Lamp = ${at}${outside.boat}.${outside.of};`);
    const is = (outside.boat === 'b1' ? plain : one).numberOf(outside.of);
    if (is !== 'doubt') asks.push({ path: 'fore.in1.voltage', through: 'a part given another one', ...(is === undefined ? {} : { is }) });
  }
  if (later.chance(0.3)) {
    const k = number();
    out.push(`attribute k : Real = ${k.toFixed(1)}; part own : Lamp; bind own.in1.voltage = k; part pp : Lamp = own; ref part far : Lamp = pp;`);
    for (const [name, through] of [['own', 'a name of its own'], ['pp', 'a part given another one'], ['far', 'a reference']] as const) asks.push({ path: `${name}.in1.voltage`, through, is: k });
  }
  return asks.length === 0 ? undefined : { text: out.join('\n'), asks, inside };
}
