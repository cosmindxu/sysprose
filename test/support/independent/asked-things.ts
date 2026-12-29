/**
 * Models with several things in them, drawn from a seed, and the ends of a value of one of them: of a part, of a part in it, or of
 * any one of a type. ./linear decides each exactly.
 *
 * Written from the standard alone. What a definition asserts holds of each of its instances, and of those of its specials (SysML
 * 7.6.3, KerML 7.3.2.3); a `default` stands until a special or a usage gives the feature another value, and what a definition gives
 * with `=` holds of each of its instances, beside another value a special or a usage gives (KerML 7.4.11); what a part
 * has is what its type has, with the parts in it, each by itself (7.6.3); a reference is the thing it is given (7.6.4). A
 * requirement holds where what it requires does or what it assumes does not (7.21.2), and one on a definition is asked of every one
 * of it, or of its special; one that names a part, or that a `satisfy` names one for, of that part alone, to which its subject is bound
 * (7.21.4). `NumericalFunctions::max` is the greater of two (KerML 9.4).
 *
 * A VALUE OF ONE THING has an end where that thing can be: with all that holds of it and of the parts in it, of what it refers to, and
 * of each other that a relation of the package ties to it. What can be said of another thing alone is no matter of this one.
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';
import { mayHold, not, plus, rangeOf, times, type Claim, type End, type Op, type Relation, type Sum } from './linear';

/** A value to ask for, the ends it has, and with what it is asked. */
export interface AskedEnd {
  measure: string;
  requirements: boolean;
  free: boolean;
  /** The ends it may have, or `none` where there can be no such thing. One, or two where the text ties it to another only by a number. */
  is: readonly ({ low?: End; high?: End } | 'none')[];
  /** The ends of these that the text does not tell. */
  untold?: readonly ('min' | 'max')[];
  /** Something this tool does not read is among what holds. */
  unread: boolean;
}
export interface DrawnThings {
  text: string;
  asked: readonly AskedEnd[];
  /** It stands in no package, and so in a text of its own (`group`). */
  isBare?: true;
  group?: string;
}

/** `2.0 * e.a + b <= 4.5`; `unread`: the greater of the first of them and 1. */
interface Said { of: readonly (readonly [number, string])[]; op: Op; k: number; unread?: true }
/** A number, or what is worked out from others: `unread` as in {@link Said}. */
interface Value { n?: number; is?: readonly (readonly [number, string])[]; plus?: number; default?: true; unread?: true }
interface Kind { name: string; general?: string; values: Map<string, Value | undefined>; said: Said[]; parts: Map<string, Part>; refs: Map<string, string> }
/** A usage: of a kind, with values it gives itself and those it gives a part in it. */
interface Part { of: string; optional?: true; values: Map<string, number>; below: Map<string, Map<string, number>>; said: Said[] }
/** `by`: the one it is asked of, named by its subject, `subject x : E = k;`, or by a `satisfy r by k;` of its own. */
interface Demand { name: string; on?: string; by?: string; isSatisfied?: true; assumes?: Said; requires: Said }

const OPS: readonly Op[] = ['<=', '>=', '<=', '>=', '<', '>', '=='];
const real = (n: number): string => (n < 0 ? `(${n.toFixed(1)})` : n.toFixed(1));
const sumText = (of: Said['of'], before: string): string => of.map(([c, name]) => `${c === 1 ? '' : `${real(c)} * `}${name === 'top' ? '' : before}${name}`).join(' + ');
const leftText = (of: Said['of'], unread: true | undefined, before = ''): string => {
  const [head, ...rest] = of;
  return unread ? `NumericalFunctions::max(${sumText([head!], before)}, 1.0)${rest.length > 0 ? ` + ${sumText(rest, before)}` : ''}` : sumText(of, before);
};
const textOf = (s: Said, before = ''): string => `${leftText(s.of, s.unread, before)} ${s.op} ${real(s.k)}`;

/** The facts gathered of some things: what holds, and which other things that ties in. */
class Gathered {
  readonly claims: Claim[] = [];
  unread = false;
  readonly things = new Set<string>();
}

class World {
  readonly kinds = new Map<string, Kind>();
  readonly parts = new Map<string, Part>();
  readonly across: Said[] = [];
  /** Values of the package itself, `attribute t : Real = k.b + 1.0;`: each worked out from those of parts, or from one before it. */
  readonly made = new Map<string, Value>();
  readonly demands: Demand[] = [];
  top = 4;

  line(name: string | undefined): Kind[] {
    const out: Kind[] = [];
    for (let k = name === undefined ? undefined : this.kinds.get(name); k !== undefined; k = k.general === undefined ? undefined : this.kinds.get(k.general)) out.push(k);
    return out;
  }
  /** What `name` read from `inside` (`e.a`, `r.a`, `top`) is, by one name for each value. */
  private meant(inside: string, of: string | undefined, name: string): string {
    if (name === 'top') return 'top';
    const [head, ...rest] = name.split('.');
    if (inside === '') return name;
    const to = this.line(of).flatMap((k) => (k.refs.has(head!) ? [k.refs.get(head!)!] : []))[0];
    if (to === undefined) return `${inside}.${name}`;
    return this.parts.has(to) ? [to, ...rest].join('.') : [inside, to, ...rest].join('.');
  }
  private claim(s: Said, meant: (name: string) => string): Claim {
    return this.compared(s.of, s.unread, s.op, { '': s.k }, meant);
  }
  private compared(of: Said['of'], unread: true | undefined, op: Op, right: Sum, meant: (name: string) => string): Claim {
    const sum = (some: Said['of']): Sum => plus(...some.map(([c, n]) => times(c, { [meant(n)]: 1 })));
    const rel = (left: Sum): Relation => ({ left, op, right });
    if (!unread) return rel(sum(of));
    const [head, ...rest] = of;
    const [x, others] = [sum([head!]), sum(rest)];
    // It is the one that is at least the other.
    const above = (a: Sum, b: Sum): Relation => ({ left: a, op: '>=', right: b });
    return { any: [{ all: [above(x, { '': 1 }), rel(plus(x, others))] }, { all: [above({ '': 1 }, x), rel(plus({ '': 1 }, others))] }] };
  }

  /** The values that hold of `name` in one of `line`: its own or the nearest, and each further one that is no default. */
  private given(line: readonly Kind[], name: string, mine: number | undefined): Value[] {
    const all = [...(mine === undefined ? [] : [{ n: mine } as Value]), ...line.flatMap((k) => k.values.get(name) ?? [])];
    return all.filter((v, i) => i === 0 || !v.default);
  }

  /** `name` is what `v` works out: said of it wherever it is read. */
  private worked(g: Gathered, name: string, v: Value, meant: (name: string) => string): void {
    g.claims.push(this.compared(v.is!, v.unread, '==', plus({ [name]: 1 }, { '': -(v.plus ?? 0) }), meant));
    if (v.unread) g.unread = true;
    for (const [, n] of v.is!) this.tie(g, meant(n));
  }

  /** All that holds of the one at `inside`, which is of `of`: `own` first, then each kind on its line. */
  private one(g: Gathered, inside: string, of: string | undefined, own: { values: Map<string, number>; below: Map<string, Map<string, number>>; said: readonly Said[] }, how: { free: boolean; requirements: boolean }, left?: { path: readonly string[] }): void {
    const line = this.line(of);
    const meant = (name: string): string => this.meant(inside, of, name);
    const say = (s: Said): void => { g.claims.push(this.claim(s, meant)); if (s.unread) g.unread = true; for (const [, n] of s.of) this.tie(g, meant(n)); };
    for (const s of [...own.said, ...line.flatMap((k) => k.said)]) say(s);
    for (const name of new Set(line.flatMap((k) => [...k.values.keys()]))) {
      const mine = own.values.get(name);
      for (const v of this.given(line, name, mine)) {
        if (v.n !== undefined && !how.free) g.claims.push({ left: { [`${inside}.${name}`]: 1 }, op: '==', right: { '': v.n } });
        if (v.is !== undefined) this.worked(g, `${inside}.${name}`, v, meant);
      }
    }
    for (const [name, part] of new Map([...line].reverse().flatMap((k) => [...k.parts]))) {
      // One it need not have is there where the value asked for is in it.
      if (part.optional && left?.path[0] !== name) continue;
      const values = new Map([...part.values, ...(own.below.get(name) ?? [])]);
      this.one(g, `${inside}.${name}`, part.of, { values, below: new Map(), said: part.said }, how, left && { path: left.path.slice(1) });
    }
    for (const k of line) for (const to of k.refs.values()) if (this.parts.has(to)) g.things.add(to);
    if (!how.requirements) return;
    for (const d of this.demands) if (d.on !== undefined && d.by === undefined && line.some((k) => k.name === d.on)) this.demand(g, d, meant);
  }
  private demand(g: Gathered, d: Demand, meant: (name: string) => string): void {
    // One that names a part and has no subject is not read once that part is another's than its own.
    if (d.on === undefined || d.assumes?.unread || d.requires.unread) g.unread = true;
    const requires = this.claim(d.requires, meant);
    g.claims.push(d.assumes === undefined ? requires : { any: [not(this.claim(d.assumes, meant)), requires] });
    for (const [, n] of [...d.requires.of, ...(d.assumes?.of ?? [])]) this.tie(g, meant(n));
  }
  private tie(g: Gathered, name: string): void {
    const head = name.split('.')[0]!;
    const v = this.made.get(head);
    if (this.parts.has(head) || v !== undefined) g.things.add(head);
  }
  /** The values of parts that `name` is worked out from, itself where it is none. */
  private from(name: string): string[] {
    const [head, ...rest] = name.split('.');
    const v = this.made.get(name);
    if (v !== undefined) return v.is!.flatMap(([, n]) => this.from(n));
    const part = this.parts.get(head!);
    if (part === undefined || rest.length !== 1) return [name];
    return [name, ...this.given(this.line(part.of), rest[0]!, part.values.get(rest[0]!)).flatMap((v) => v.is ?? []).flatMap(([, n]) => this.from(this.meant(head!, part.of, n)))];
  }

  /** Has the value `p.a` one number, whatever else is? */
  private isNumber(name: string, free: boolean): boolean {
    const [head, ...rest] = name.split('.');
    if (name === 'top') return true;
    if (this.made.has(name)) return this.made.get(name)!.is!.every(([, n]) => this.isNumber(n, free));
    const part = this.parts.get(head!);
    if (part === undefined || rest.length !== 1) return false;
    // `a == 7.5` says the one number `a = 7.5` gives, and is asserted whatever is released.
    if ([...part.said, ...this.line(part.of).flatMap((k) => k.said)].some((s) => s.op === '==' && !s.unread && s.of.length === 1 && s.of[0]![1] === rest[0])) return true;
    return this.given(this.line(part.of), rest[0]!, part.values.get(rest[0]!)).some((v) => (v.n !== undefined ? !free : v.is!.every(([, n]) => this.isNumber(this.meant(head!, part.of, n), free))));
  }

  /** The ends of `path` in a part of the package, or in any one of a kind. `loose`: what is tied by a number alone is tied. */
  ends(thing: string, path: readonly string[], how: { free: boolean; requirements: boolean }, loose: boolean): { is: { low?: End; high?: End } | 'none'; unread: boolean } {
    const g = new Gathered();
    const isPart = this.parts.has(thing);
    const inside = isPart ? thing : `any ${thing}`;
    const part = this.parts.get(thing);
    g.claims.push({ left: { top: 1 }, op: '==', right: { '': this.top } });
    if (this.made.has(thing)) this.worked(g, thing, this.made.get(thing)!, (n) => n);
    else this.one(g, inside, part?.of ?? thing, part ?? { values: new Map(), below: new Map(), said: [] }, how, { path });
    const done = new Set<string>(isPart || this.made.has(thing) ? [thing] : []);
    // What a part says of what it refers to is said of that one, and of what that part has by it.
    const elsewhere = [...this.parts].flatMap(([name, p]) => [...p.said, ...this.line(p.of).flatMap((k) => k.said)].map((s) => ({ s: { in: name }, names: s.of.flatMap(([, n]) => (n === 'top' ? [n] : this.from(this.meant(name, p.of, n)))) })));
    const waiting: { s: Said | Demand | { in: string }; names: string[] }[] = [
      ...elsewhere,
      ...this.across.map((s) => ({ s, names: s.of.flatMap(([, n]) => [n, ...this.from(n)]) })),
      ...(how.requirements ? this.demands.filter((d) => d.on === undefined || d.by !== undefined).map((d) => ({ s: d, names: [...d.requires.of, ...(d.assumes?.of ?? [])].map(([, n]) => (n === 'top' ? n : d.by === undefined ? n : `${d.by}.${n}`)).flatMap((n) => [n, ...this.from(n)]) })) : []),
    ];
    const taken = new Set<unknown>();
    for (let grew = true; grew; ) {
      grew = false;
      for (const name of [...g.things]) {
        if (done.has(name)) continue;
        done.add(name);
        if (this.made.has(name)) this.worked(g, name, this.made.get(name)!, (n) => n);
        else this.one(g, name, this.parts.get(name)!.of, this.parts.get(name)!, how);
        grew = true;
      }
      for (const w of waiting) {
        if (taken.has(w)) continue;
        const here = w.names.filter((n) => n !== 'top' && done.has(n.split('.')[0]!));
        const others = w.names.filter((n) => n !== 'top' && !done.has(n.split('.')[0]!));
        if (here.length === 0) continue;
        const firm = here.some((n) => !this.isNumber(n, how.free)) && others.every((n) => !this.isNumber(n, how.free));
        if (!loose && !firm && others.length > 0) continue;
        taken.add(w);
        grew = true;
        if ('in' in w.s) g.things.add(w.s.in);
        else if ('requires' in w.s) this.demand(g, w.s, (n) => (n === 'top' ? n : 'by' in w.s && w.s.by !== undefined ? `${w.s.by}.${n}` : n));
        else { g.claims.push(this.claim(w.s, (n) => n)); if (w.s.unread) g.unread = true; for (const n of w.names) this.tie(g, n); }
      }
    }
    const all: Claim = { all: g.claims };
    const kind = part?.of ?? thing;
    return { is: mayHold(all) ? rangeOf(this.made.has(thing) ? thing : this.meantBelow(inside, kind, path), all)! : 'none', unread: g.unread };
  }
  private meantBelow(inside: string, of: string, path: readonly string[]): string { return this.meant(inside, of, path.join('.')); }

  text(): string {
    const value = (v: Value | undefined): string => (v === undefined ? '' : v.n !== undefined ? ` ${v.default ? 'default ' : ''}= ${real(v.n)}` : ` = ${leftText(v.is!, v.unread)} + ${real(v.plus ?? 0)}`);
    const said = (of: readonly Said[]): string => of.map((s) => ` assert constraint { ${textOf(s)} }`).join('');
    // What a part in a type has by default a part of that type may have otherwise.
    const given = (values: ReadonlyMap<string, number>, how = '='): string => [...values].map(([n, v]) => ` attribute :>> ${n} ${how} ${real(v)};`).join('');
    const out = [`attribute top : Real = ${real(this.top)};`];
    for (const k of this.kinds.values()) {
      const inherited = new Set(this.line(k.general).flatMap((g) => [...g.values.keys()]));
      const attributes = [...k.values].map(([n, v]) => (inherited.has(n) ? ` attribute :>> ${n}${value(v)};` : ` attribute ${n} : Real${value(v)};`)).join('');
      const parts = [...k.parts].map(([n, p]) => ` part ${n} : ${p.of}${p.optional ? '[0..1]' : ''} {${given(p.values, 'default =')}${said(p.said)} }`).join('');
      out.push(`part def ${k.name}${k.general === undefined ? '' : ` :> ${k.general}`} {${attributes}${parts}${[...k.refs].map(([n, to]) => ` ref part ${n} : ${this.parts.get(to)?.of ?? 'D'} = ${to};`).join('')}${said(k.said)} }`);
    }
    for (const [name, p] of this.parts) out.push(`part ${name} : ${p.of} {${given(p.values)}${[...p.below].map(([n, values]) => ` part :>> ${n} {${given(values)} }`).join('')}${said(p.said)} }`);
    for (const [name, v] of this.made) out.push(`attribute ${name} : Real${value(v)};`);
    for (const s of this.across) out.push(`assert constraint { ${textOf(s)} }`);
    for (const d of this.demands) {
      const before = d.on === undefined ? '' : 'x.';
      out.push(`requirement ${d.name} {${d.on === undefined ? '' : ` subject x : ${d.on}${d.by === undefined || d.isSatisfied ? '' : ` = ${d.by}`};`}${d.assumes === undefined ? '' : ` assume constraint { ${textOf(d.assumes, before)} }`} require constraint { ${textOf(d.requires, before)} } }${d.isSatisfied ? ` satisfy ${d.name} by ${d.by!};` : ''}`);
    }
    return out.join('\n');
  }
}

export function drawThings(seed: number): DrawnThings {
  const d = new Draw(seed * 6007 + 11);
  const w = new World();
  w.top = d.upTo(9) / 2 + 2;
  const limit = (): number => d.upTo(17) / 2;
  const said = (names: readonly string[]): Said => {
    const of: [number, string][] = [[1, d.of(names)]];
    if (d.chance(0.35)) { const other = d.of([...names, 'top']); if (other !== of[0]![1]) of.push([d.of([1, -1, 2]), other]); }
    return { of, op: d.of(OPS), k: limit(), ...(d.chance(0.07) ? { unread: true as const } : {}) };
  };
  const kind = (name: string, general?: string): Kind => { const k: Kind = { name, ...(general === undefined ? {} : { general }), values: new Map(), said: [], parts: new Map(), refs: new Map() }; w.kinds.set(name, k); return k; };
  const usage = (of: string, p: Partial<Part> = {}): Part => ({ of, values: new Map(), below: new Map(), said: [], ...p });
  const some = (p: number): Value | undefined => (d.chance(p) ? { n: limit(), default: true } : undefined);

  const D = kind('D');
  D.values.set('u', some(0.4)).set('v', undefined);
  if (d.chance(0.5)) D.said.push(said(['u', 'v']));
  const G = kind('G');
  G.values.set('a', some(0.4)).set('b', undefined);
  if (d.chance(0.4)) G.said.push(said(['a', 'b']));
  const E = kind('E', 'G');
  E.values.set('c', d.chance(0.35) ? { is: [[1, 'a']], plus: limit() } : some(0.2));
  if (d.chance(0.3) && G.values.get('a') !== undefined) E.values.set('a', { n: limit(), default: true });
  if (d.chance(0.6)) E.said.push(said(['a', 'b', 'c']));
  if (d.chance(0.5)) {
    E.parts.set('e', usage('D', { ...(d.chance(0.2) ? { optional: true as const } : {}), values: d.chance(0.3) ? new Map([['u', limit()]]) : new Map() }));
    if (!E.parts.get('e')!.optional && d.chance(0.5)) E.said.push(said(['e.v', 'e.u', 'b']));
    if (!E.parts.get('e')!.optional && d.chance(0.35)) E.refs.set('r', 'e');
  }
  const F = kind('F', 'E');
  if (d.chance(0.4)) F.said.push(said(['a', 'b', 'c']));
  if (d.chance(0.3) && w.line('E').some((k) => k.values.get('a') !== undefined)) F.values.set('a', { n: limit(), default: true });
  const S = kind('S');
  S.values.set('m', undefined);
  S.parts.set('p', usage(d.of(['E', 'F']), { values: d.chance(0.3) ? new Map([['b', limit()]]) : new Map() }));
  if (d.chance(0.5)) S.said.push(said(['m', 'p.b', 'p.a']));

  const own = (of: string): Part => {
    const p = usage(of);
    for (const n of ['a', 'b']) if (d.chance(0.25)) p.values.set(n, limit());
    if (d.chance(0.3)) p.said.push(said(['a', 'b', 'c']));
    if (E.parts.has('e') && !E.parts.get('e')!.optional && d.chance(0.25)) p.below.set('e', new Map([['u', limit()]]));
    return p;
  };
  w.parts.set('k', own('E'));
  w.parts.set('l', own('F'));
  if (d.chance(0.6)) w.parts.set('s', usage('S', { below: d.chance(0.5) ? new Map([['p', new Map([['a', limit()]])]]) : new Map() }));
  w.parts.set('w', usage('D', { values: d.chance(0.4) ? new Map([['u', limit()]]) : new Map() }));
  if (d.chance(0.25)) E.refs.set('q', 'w');
  if (d.chance(0.35)) w.across.push(said(['k.a', 'k.b', 'l.b', 'w.v', 'w.u']));
  if (d.chance(0.35)) {
    // One that refers to another, and works out a value from what that one has.
    const to = d.of(['k', 'k', 'l']);
    const M = kind('M');
    M.refs.set('t', to);
    M.values.set('h', { is: [[1, `t.${d.of(['a', 'b'])}`]], plus: limit(), ...(d.chance(0.2) ? { unread: true as const } : {}) }).set('i', d.chance(0.3) ? { is: [[2, 'h']], plus: limit() } : undefined);
    if (d.chance(0.7)) M.said.push(said(['h', 'i']));
    w.parts.set('m', usage('M'));
  }
  if (d.chance(0.35)) {
    w.made.set('y', { is: [[1, d.of(['k.a', 'k.b', 'l.b', ...(w.parts.has('m') ? ['m.h'] : [])])], ...(d.chance(0.3) ? [[1, 'l.a'] as const] : [])], plus: limit(), ...(d.chance(0.15) ? { unread: true as const } : {}) });
    if (d.chance(0.4)) w.made.set('z', { is: [[2, 'y']], plus: limit() });
    if (d.chance(0.7)) w.across.push(said([...w.made.keys()]));
  }
  if (E.values.get('c')?.is !== undefined) {
    // Another value beside the one that is worked out. Drawn apart: the models of the seeds are otherwise what they were.
    const more = new Draw(seed * 4999 + 3);
    const n = more.upTo(17) / 2;
    if (more.chance(0.6)) [
      () => F.values.set('c', { n }),
      () => F.values.set('c', { is: [[more.of([1, 2]), 'b']], plus: n }),
      () => w.parts.get(more.of(['k', 'l']))!.values.set('c', n),
      () => S.parts.get('p')!.values.set('c', n),
    ][more.upTo(4)]!();
  }
  const inside = (on: string): string[] => ({ D: ['u', 'v'], G: ['a', 'b'], E: ['a', 'b', 'c', ...(E.parts.has('e') && !E.parts.get('e')!.optional ? ['e.v'] : [])], F: ['a', 'b', 'c'], S: ['m', 'p.a', 'p.b'] })[on]!;
  for (let n = 1 + d.upTo(4); n > 0; n--) {
    const name = `r${n}`;
    if (d.chance(0.15)) { w.demands.push({ name, requires: said(['k.a', 'k.b', 'l.a', 'w.v', ...w.made.keys()]) }); continue; }
    const on = d.of(['D', 'G', 'E', 'E', 'F', 'S']);
    const by = d.chance(0.15) ? { D: 'w', G: 'k', E: d.of(['k', 'l']), F: 'l', S: undefined }[on] : undefined;
    w.demands.push({ name, on, ...(by === undefined ? {} : { by }), ...(d.chance(0.2) ? { assumes: { ...said(inside(on)) } } : {}), requires: said(inside(on)) });
  }

  // Some that name their subject are said to be satisfied by it instead, and some that name none by one. Drawn apart, as above.
  const by = new Draw(seed * 7919 + 5);
  const OF: Readonly<Record<string, readonly string[]>> = { D: ['w'], G: ['k', 'l'], E: ['k', 'l'], F: ['l'], S: [] };
  for (const [i, r] of w.demands.entries()) {
    const of = r.on === undefined ? [] : [...OF[r.on]!, ...(w.parts.has('s') ? (r.on === 'S' ? ['s'] : r.on === 'D' ? [] : r.on === 'F' && w.kinds.get('S')!.parts.get('p')!.of !== 'F' ? [] : ['s.p']) : [])];
    if (of.length > 0 && by.chance(r.by === undefined ? 0.35 : 0.5)) w.demands[i] = { ...r, by: r.by ?? by.of(of), isSatisfied: true };
  }

  const measures: [string, string, string[]][] = [];
  const at = (thing: string, path: string): void => { measures.push([thing, path, path.split('.')]); };
  for (const thing of ['k', 'l', 'E', 'F', 'G']) for (const n of thing === 'G' ? ['a', 'b'] : ['a', 'b', 'c']) at(thing, n);
  for (const n of ['u', 'v']) { at('w', n); at('D', n); }
  for (const thing of ['S', ...(w.parts.has('s') ? ['s', 's'] : [])]) for (const n of ['m', 'p.a', 'p.b']) at(thing, n);
  if (E.parts.has('e')) for (const thing of ['k', 'l', 'E']) for (const n of ['e.u', 'e.v', ...(E.refs.has('r') ? ['r.v'] : [])]) at(thing, n);
  if (E.refs.has('q')) at('k', 'q.v');
  if (w.parts.has('m')) for (const n of ['h', 'i', 'h']) at('m', n);
  const asked: AskedEnd[] = [];
  for (let n = 0; n < 6; n++) {
    // What others work out from it is said of it too, and so more often asked for.
    const [thing, path, steps] = d.of(d.chance(0.5) ? measures.filter(([t]) => !w.made.size && !w.parts.has('m') ? true : ['k', 'l', 'm'].includes(t)) : measures);
    const how = { requirements: d.chance(0.65), free: d.chance(0.4) };
    const [firm, loose] = [w.ends(thing, steps, how, false), w.ends(thing, steps, how, true)];
    const measure = w.parts.has(thing) && d.chance(0.5) ? `${thing}.${path}` : `${thing}::${steps.join('::')}`;
    asked.push({ measure, ...how, is: JSON.stringify(firm.is) === JSON.stringify(loose.is) ? [firm.is] : [firm.is, loose.is], unread: firm.unread || loose.unread });
  }
  return { text: w.text(), asked };
}
