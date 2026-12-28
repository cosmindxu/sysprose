/**
 * Designs left open under linear relations, drawn from a seed, with requirements on them: what some design meets, what every
 * design meets, and between which ends a value lies. ./linear decides each of them exactly.
 *
 * Written from the standard alone. A requirement holds where its required constraints hold or one of its assumptions does not
 * (SysML 7.21.2); it has the constraints of its definition and of what it specialises, of its own subject and with the values
 * it gives itself (7.21.2, KerML 7.3.4); a requirement in it is a required constraint of it, of the same subject (7.21.2). A
 * constraint typed by a definition states its body of the values its parameters are given (SysML 7.20). What a definition
 * asserts holds of each of its instances, of each of `[3]` parts by itself (7.20, KerML 7.3.4); `NumericalFunctions::sum` adds
 * what is in its collection, `ControlFunctions::forAll` asks its test of each (KerML 9.4); an end of an interface is the port
 * it is connected to (SysML 7.13).
 *
 * Nothing in this folder may import from `src/`: what is held to the tool must not be worked out by the tool.
 */
import { Draw } from './draw';
import { mayHold, not, plus, rangeOf, times, type Claim, type Op, type Relation, type Sum } from './linear';

/** One thing the requirements are asked of: an instance of a definition, or a part. Its unknowns are named by their path in it. */
export interface Place {
  name: string;
  /** The definitions it is one of, itself first. */
  kinds: readonly string[];
  /** What it asserts and works out. */
  facts: readonly Relation[];
  /** The values it is given as numbers. */
  given: readonly Relation[];
}
export interface Asked {
  name: string;
  /** The definition its subject is typed by. */
  of: string;
  /** A definition it is of whose subject is any `E`, where its own is a special of it. */
  wider?: string;
  assumes: readonly Claim[];
  requires: readonly Claim[];
  /** The numbers it gives itself, as limits. */
  limits: readonly Relation[];
  /** The part that is said to satisfy it. */
  by?: string;
  /** The requirements in it, each by itself. */
  within: readonly Asked[];
  /** Each of its own required constraints, as it is written with the values its parameters are given. */
  written: readonly { text: string; is: Claim }[];
}
export interface DrawnDesigns {
  text: string;
  places: readonly Place[];
  asked: readonly Asked[];
  /** Constraints written in `E`, that nothing asserts: each is asked of every thing that is one. */
  goals: readonly { name: string; is: Relation }[];
  /** Values to ask the ends of: a feature of the place `of`, by its unknown. */
  measures: readonly { of: string; path: string }[];
  /** The forms drawn, to count them. */
  forms: readonly string[];
}

/** Something a relation can be about: as written from inside the part, and the unknowns in it. */
interface Term { text: string; is: Sum; form?: string }

type Written = { text: string; is: Claim }[];
const OPS: readonly Op[] = ['<=', '<', '>=', '>', '<=', '>=', '=='];
const real = (n: number): string => (n < 0 ? `(${n.toFixed(1)})` : n.toFixed(1));
const rel = (left: Sum, op: Op, right: Sum | number): Relation => ({ left, op, right: typeof right === 'number' ? { '': right } : right });
/** `text` with the subject before every name of the part. */
const of = (subject: string, t: Term): string => (subject === '' ? t.text : t.text.replace(/\b(?!sum\b)[a-z]\w*(\.\w+)*/g, (path) => `${subject}.${path}`));

/** A drawing whose types no design meets is drawn again: what follows from a contradiction is asked elsewhere. */
export function drawDesigns(seed: number, more?: More): DrawnDesigns {
  for (let k = 0; ; k++) {
    const drawn = new Designs(new Draw(seed * 1009 + k), more).drawn();
    if (drawn.places.every((p) => mayHold({ all: [...p.facts, ...p.given] })) && drawn.asked.every((r) => mayHold({ all: [...r.limits, ...r.assumes, ...r.requires] }))) return drawn;
  }
}

/** Designs with an interface each, and specials that say something of the ports they inherit. */
export const drawInherited = (seed: number): DrawnDesigns => drawDesigns(seed, 'inherited');
/** Designs with a constraint each that is to be shown, and specials and a part that give other values than it rests on. */
export const drawSpecials = (seed: number): DrawnDesigns => drawDesigns(seed, 'specials');
type More = 'inherited' | 'specials';

class Designs {
  private readonly out: string[] = [];
  private readonly forms: string[] = [];
  private readonly terms: Term[] = [];
  private readonly body: string[] = [];
  private readonly facts: Relation[] = [];
  private readonly given: Relation[] = [];
  private readonly asked: Asked[] = [];
  private readonly goals: { name: string; is: Relation }[] = [];
  /** What `F` and `p` may give anew. */
  private readonly defaults: string[] = [];
  /** What has no value in `E`, or one by default, by how a special gives it one. */
  private readonly open = new Map<string, (value: string) => string>();
  /** The parts of `E` that a special may give another type. */
  private readonly retyped = new Set<string>();
  private count = 0;
  private readonly inherited: boolean;
  private readonly specials: boolean;
  constructor(private readonly d: Draw, more?: More) {
    this.inherited = more === 'inherited';
    this.specials = more === 'specials';
  }

  private limit(): number { return this.d.upTo(13) / 2; }
  /** A relation about what the part has, and the text of it with `subject` before each name. */
  private relation(subject: string): { text: string; is: Relation } {
    const { d } = this;
    // What a sum gives is worked out by no value of the part's own.
    const total = this.specials && d.chance(0.4) ? this.terms.find((x) => x.text === 't') : undefined;
    const [s, t] = [total ?? d.of(this.terms), d.of(this.terms)];
    const [op, k] = [d.of(OPS), this.limit()];
    if (s === t || d.chance(this.specials && subject === '' ? 0.25 : 0.55)) return { text: `${of(subject, s)} ${op} ${real(k)}`, is: rel(s.is, op, k) };
    if (d.chance(0.5)) return { text: `${of(subject, s)} ${op} ${of(subject, t)} + ${real(k)}`, is: rel(s.is, op, plus(t.is, { '': k })) };
    const twice = d.chance(0.4);
    return { text: `${of(subject, s)} + ${twice ? '2.0 * ' : ''}${of(subject, t)} ${op} ${real(k)}`, is: rel(plus(s.is, times(twice ? 2 : 1, t.is)), op, k) };
  }

  drawn(): DrawnDesigns {
    const { d } = this;
    this.attributes();
    if (d.chance(0.5)) this.parts();
    if (this.inherited || d.chance(this.specials ? 0.6 : 0.35)) this.interface();
    for (let n = d.upTo(3); n > 0; n--) this.fact(this.body, this.facts);
    if (this.specials) for (let n = 1 + d.upTo(2); n > 0; n--) this.goal();
    this.out.push(`part def E { ${this.body.join(' ')} }`);
    const e: Place = { name: 'E', kinds: ['E'], facts: this.facts, given: this.given };
    const places = [e];
    if (this.inherited || d.chance(this.specials ? 0.6 : 0.35)) places.push(this.special('part def F :> E', 'F', e, ['F', 'E']));
    if (this.inherited && d.chance(0.4)) places.push(this.special('part def G :> F', 'G', places.at(-1)!, ['G', 'F', 'E']));
    const typed = places.at(-1)!;
    const satisfied = d.chance(this.specials ? 0.7 : 0.35) ? this.special(`part p : ${typed.name}`, 'p', typed, typed.kinds) : undefined;
    for (let n = 2 + d.upTo(3); n > 0; n--) this.requirement(d.of(places).name);
    if (satisfied !== undefined) {
      places.push(satisfied);
      this.asked.forEach((r, i) => { if (satisfied.kinds.includes(r.of) && d.chance(0.5)) { this.asked[i] = { ...r, by: 'p' }; this.out.push(`satisfy ${r.name} by p;`); } });
    }
    const own = [...new Set(this.terms.flatMap((t) => (/^\w+$/.test(t.text) ? [t.text] : [])))].map((path) => ({ of: 'E', path }));
    const measures = this.specials ? this.ends(places) : own;
    return { text: this.out.join('\n'), places, asked: this.asked, goals: this.goals, measures, forms: this.forms };
  }

  /** One of the attributes and one of what is in a part or a port, of each thing that has them; but none in a part that a special gives another type, whose ends are open work. */
  private ends(places: readonly Place[]): { of: string; path: string }[] {
    const own = this.terms.flatMap((t) => (t.is[t.text] === 1 ? [t.text] : []));
    const some = [own.filter((n) => !n.includes('.')), own.filter((n) => n.includes('.'))].flatMap((names) => (names.length === 0 ? [] : [this.d.of(names)]));
    return places.flatMap((p) => some.filter((path) => p === places[0] || !this.retyped.has(path.split('.')[0]!)).map((path) => ({ of: p.name, path })));
  }

  /** Real features: open, given a number, or worked out from those before. */
  private attributes(): void {
    const { d } = this;
    for (const name of ['a', 'b', 'c'].slice(0, 2 + d.upTo(2))) {
      const kind = d.upTo(5);
      if (kind <= 1 || this.terms.length === 0) {
        this.body.push(`attribute ${name} : Real;`);
        this.open.set(name, (v) => `attribute :>> ${name} = ${v};`);
      } else if (kind <= 3) {
        const v = this.limit();
        const may = d.chance(this.specials ? 0.8 : 0.5);
        if (may) this.defaults.push(name);
        this.body.push(`attribute ${name} : Real ${may ? 'default = ' : '= '}${real(v)};`);
        this.given.push(rel({ [name]: 1 }, '==', v));
      } else {
        const t = d.of(this.terms);
        const k = this.limit();
        const twice = d.chance(0.4);
        this.body.push(`attribute ${name} : Real = ${twice ? '2.0 * ' : ''}${t.text} + ${real(k)};`);
        this.facts.push(rel({ [name]: 1 }, '==', plus(times(twice ? 2 : 1, t.is), { '': k })));
      }
      this.terms.push({ text: name, is: { [name]: 1 } });
    }
  }

  /** The end of what declares the owner of `value`, which a special may give another: in a drawing of specials maybe with one by default. */
  private start(value: string, given: (value: string) => string): string {
    this.open.set(value, given);
    if (!this.specials || !this.d.chance(0.5)) return ';';
    const v = this.limit();
    this.given.push(rel({ [value]: 1 }, '==', v));
    return ` { attribute :>> ${value.split('.').at(-1)} default = ${real(v)}; }`;
  }

  /** Parts with an amount each: two with a name, or several nothing tells apart; what their definition asserts holds of each. */
  private parts(): void {
    const { d } = this;
    const several = d.chance(0.5) ? 2 + d.upTo(2) : undefined;
    const each = several === undefined ? ['w1.m', 'w2.m'] : Array.from({ length: several }, (_, i) => `w#${i}.m`);
    const [least, k] = [d.chance(0.5), this.limit()];
    if (least) for (const m of each) this.facts.push(rel({ [m]: 1 }, '>=', k));
    this.out.push(`part def W { attribute m : Real;${least ? ` assert constraint { m >= ${real(k)} }` : ''} }`);
    this.body.push(...(several === undefined ? ['w1', 'w2'].map((w) => `part ${w} : W${this.start(`${w}.m`, (v) => `part :>> ${w} { attribute :>> m = ${v}; }`)}`) : [`part w : W[${several}];`]));
    const all = Object.fromEntries(each.map((m) => [m, 1]));
    const sum: Term = { text: several === undefined ? 'sum((w1.m, w2.m))' : 'sum(w.m)', is: all };
    if (several === undefined) this.terms.push({ text: 'w1.m', is: { 'w1.m': 1 } }, { text: 'w2.m', is: { 'w2.m': 1 } });
    if (d.chance(0.6)) {
      this.body.push(`attribute t : Real = ${sum.text};`);
      this.facts.push(rel({ t: 1 }, '==', all));
      this.terms.push({ text: 't', is: { t: 1 } });
    } else this.terms.push(sum);
    this.forms.push(several === undefined ? 'a sum of two parts' : 'a sum of several parts');
    if (d.chance(0.4)) {
      const most = this.limit() + 1;
      this.body.push(`assert constraint { ${several === undefined ? '(w1, w2)' : 'w'}->forAll {in x : W; x.m <= ${real(most)}} }`);
      for (const m of each) this.facts.push(rel({ [m]: 1 }, '<=', most));
      this.forms.push('each of several parts');
    }
  }

  /** A port of `E`, or in a drawing of specials maybe one of a part of it, or of a part of that: what declares it, and the path to it. */
  private port(p: 'o' | 'i'): { text: string; path: string } {
    const { d } = this;
    const [type, says] = [p.toUpperCase(), (v: string) => `port :>> ${p} { attribute :>> v = ${v}; }`];
    const deep = this.specials ? d.of([0, 1, 1, 2]) : 0;
    if (deep === 0) return { text: `port ${p} : ${type}${this.start(`${p}.v`, says)}`, path: p };
    // `part ho : HO;` with the port in HO, or `part ko : KO;` with a `part h : HO;` in KO
    const [in1, in2] = [`h${p}`, `k${p}`];
    const path = deep === 1 ? `${in1}.${p}` : `${in2}.h.${p}`;
    const given = (v: string): string => (deep === 1 ? this.inside(in1, `H${type}`, says(v)) : this.inside(in2, `K${type}`, this.inside(`${in2}.h`, `H${type}`, says(v))));
    this.out.push(`part def H${type} { port ${p} : ${type}${this.start(`${path}.v`, given)} }`);
    if (deep === 2) this.out.push(`part def K${type} { part h : H${type}; }`);
    this.forms.push('a port in a part');
    return { text: `part ${deep === 1 ? `${in1} : H${type}` : `${in2} : K${type}`};`, path };
  }

  /** What a special writes to say `says` of the part it inherits at `path`: there, by a type of its own, or by another part that is that one. */
  private inside(path: string, type: string, says: string): string {
    const [name, n] = [path.split('.').at(-1)!, ++this.count];
    const how = this.d.upTo(5);
    if (how >= 3) return `part :>> ${name} { ${says} }`;
    if (how === 2) { this.forms.push('a part that another part is'); return `part j${n} [1] :> ${name} { ${says} }`; }
    this.out.push(`part def T${n} :> ${type} { ${says} }`);
    this.forms.push('a part of another type');
    this.retyped.add(path.split('.')[0]!);
    return `part :>> ${name} : T${n};`;
  }

  /** Two ports and an interface between them that says how the one has its value from the other. */
  private interface(): void {
    const { d } = this;
    const loss = this.limit();
    const op = d.of(['==', '<=', '=='] as const);
    const own = d.chance(0.5);
    const [o, i] = [this.port('o'), this.port('i')];
    const [x, y] = [`${o.path}.v`, `${i.path}.v`];
    this.terms.push({ text: x, is: { [x]: 1 } }, { text: y, is: { [y]: 1 } });
    this.forms.push('the ends of an interface');
    if ((this.inherited || this.specials) && d.chance(0.5)) return this.byGap(o, i, loss, op, d.chance(0.5));
    this.out.push(
      'port def O { attribute v : Real; } port def I { attribute v : Real; }',
      `interface def L { end port x : O; end port y : I;${own ? ` attribute loss : Real = ${real(loss)};` : ''} assert constraint { y.v ${op} x.v + ${own ? 'loss' : real(loss)} } }`,
    );
    this.body.push(`${o.text} ${i.text} interface l : L connect ${o.path} to ${i.path};`);
    this.facts.push(rel({ [y]: 1 }, op, own ? { [x]: 1, 'l.loss': 1 } : { [x]: 1, '': loss }));
    if (own) this.given.push(rel({ 'l.loss': 1 }, '==', loss));
  }

  /** The same by an attribute of the interface, or of a part that refers to the two ports. */
  private byGap(o: { text: string; path: string }, i: { text: string; path: string }, loss: number, op: '==' | '<=', part: boolean): void {
    this.out.push(
      'port def O { attribute v : Real; } port def I { attribute v : Real; }',
      `${part ? 'part def L { ref port x : O; ref port y : I;' : 'interface def L { end port x : O; end port y : I;'} attribute gap : Real = y.v - x.v; assert constraint { gap ${op} ${real(loss)} } }`,
    );
    this.body.push(`${o.text} ${i.text} ${part ? `part l : L { ref port :>> x = ${o.path}; ref port :>> y = ${i.path}; }` : `interface l : L connect ${o.path} to ${i.path};`}`);
    const gap = { [`${i.path}.v`]: 1, [`${o.path}.v`]: -1 };
    this.facts.push(rel(gap, op, loss));
    this.terms.push({ text: 'l.gap', is: gap });
    this.again = [part ? 'part :>> l;' : 'interface :>> l;'];
  }

  /** What a special may write of the interface it inherits, which changes nothing of what that says. */
  private again: readonly string[] = ['interface :>> l;', 'interface ll :>> l;'];

  /** What is to be shown of an `E`: mostly what is just so there by what it asserts, which another value may break. */
  private goal(): void {
    const { d } = this;
    const name = `g${++this.count}`;
    const its = { all: [...this.facts, ...this.given] };
    const ends = this.terms.flatMap(({ text, is }) => {
      const [unknown, ...more] = Object.keys(is);
      if (more.length > 0 || is[unknown!] !== 1 || this.given.some((r) => r.left[unknown!] !== undefined)) return [];
      const { low, high } = rangeOf(unknown!, its) ?? {};
      return [...(high ? [{ text, is, op: '<=' as const, k: Math.ceil(high.at * 2) / 2 }] : []), ...(low ? [{ text, is, op: '>=' as const, k: Math.floor(low.at * 2) / 2 }] : [])];
    });
    const just = ends.length > 0 && d.chance(0.85) ? d.of(ends) : undefined;
    const { text, is } = just === undefined ? this.relation('') : { text: `${just.text} ${just.op} ${real(just.k)}`, is: rel(just.is, just.op, just.k) };
    const typed = this.typed(text, is);
    this.body.push(typed === undefined ? `constraint ${name} { ${text} }` : `constraint ${name} : ${typed}`);
    this.goals.push({ name, is });
  }

  /** What a part asserts, in place or by a definition. */
  private fact(body: string[], facts: Relation[]): void {
    const { text, is } = this.relation('');
    const typed = this.typed(text, is);
    body.push(typed === undefined ? `assert constraint { ${text} }` : `assert constraint k${++this.count} : ${typed}`);
    facts.push(is);
  }

  /** The same relation by a constraint definition with a parameter for each side: `K1 { in u = a; in v = 4.0; }`. */
  private typed(text: string, is: Relation): string | undefined {
    if (!this.d.chance(0.35)) return undefined;
    const name = `K${++this.count}`;
    const [left, right] = text.split(` ${is.op} `) as [string, string];
    this.out.push(`constraint def ${name} { in u : Real; in v : Real; u ${is.op} v }`);
    this.forms.push('a constraint definition');
    return `${name} { in u = ${left}; in v = ${right}; }`;
  }

  /** `F` or `p`: another value for what has a default, and maybe an assertion of its own. */
  private special(head: string, name: string, general: Place, kinds: readonly string[]): Place {
    const { d } = this;
    const body: string[] = [];
    const [facts, its] = [[...general.facts], [...general.given]];
    for (const a of [...this.defaults]) {
      if (!d.chance(0.5)) continue;
      const v = this.limit();
      body.push(`attribute :>> ${a} = ${real(v)};`);
      its.splice(its.findIndex((r) => r.left[a] === 1), 1, rel({ [a]: 1 }, '==', v));
      if (name === 'F') this.defaults.splice(this.defaults.indexOf(a), 1);
    }
    for (const [a, given] of this.specials ? [...this.open] : []) {
      const start = its.findIndex((r) => r.left[a] === 1);
      if (!d.chance(a.split('.').length > 2 ? 0.6 : start < 0 ? 0.25 : 0.5)) continue;
      const v = this.limit();
      body.push(given(real(v)));
      its.splice(start < 0 ? its.length : start, 1, rel({ [a]: 1 }, '==', v));
      if (name === 'F') this.open.delete(a);
    }
    if (this.inherited && d.chance(0.3)) body.push(d.of([...this.again, 'port :>> o;']));
    if (d.chance(this.inherited ? 0.85 : 0.5)) this.fact(body, facts);
    this.out.push(`${head} { ${body.join(' ')} }`);
    return { name, kinds, facts, given: its };
  }

  /* ───────── requirements ───────── */
  private clause(word: 'require' | 'assume', claims: Claim[], written?: Written): string {
    const { text, is } = this.relation('e');
    claims.push(is);
    written?.push({ text, is });
    const typed = this.typed(text, is);
    return typed === undefined ? `${word} constraint { ${text} }` : `${word} constraint c${++this.count} : ${typed}`;
  }

  private requirement(about: string): void {
    const { d } = this;
    const n = ++this.count;
    let wider: string | undefined;
    const [assumes, requires, limits]: [Claim[], Claim[], Relation[]] = [[], [], []];
    const [within, written]: [Asked[], Written] = [[], []];
    const body: string[] = [];
    let head = `requirement r${n}`;
    const shape = d.upTo(9);
    const subject = `subject e : ${about};`;
    if (shape <= 1) {
      body.push(subject);
      if (d.chance(0.35)) body.push(this.clause('assume', assumes));
      body.push(this.clause('require', requires, written));
    } else if (shape <= 3) {
      // a definition that says nothing of a subject; the requirement says what is limited
      const { use, claim, text } = this.capped(n, limits, assumes);
      head += ` : Cap${n}`;
      body.push(subject, use);
      requires.push(claim);
      written.push({ text, is: claim });
      if (d.chance(0.25)) body.push(this.clause('require', requires, written));
      this.forms.push('a definition with no subject');
    } else if (shape === 4) {
      // a definition of the subject, and a special of it that asks more
      const [first, second]: [string, string] = [this.clause('require', requires, written), this.clause('require', requires, written)];
      // of any `E`, and the special of an `F` alone, whose subject takes the place of the other
      const anew = this.specials && about === 'F' ? `${d.of(['subject e : F;', 'subject :>> e : F;', 'subject e : F :>> e;'])} ` : '';
      if (anew !== '') { wider = `A${n}`; this.forms.push('a subject given anew'); }
      this.out.push(`requirement def A${n} { ${anew === '' ? subject : 'subject e : E;'} ${first} }`, `requirement def B${n} :> A${n} { ${anew}${second} }`);
      head += ` : B${n}`;
      this.forms.push('a special of a definition');
    } else if (shape === 7) {
      // a definition with a limit by default, that the requirement or a special of the definition may give another
      const s = d.of(this.terms);
      const [op, first, last] = [d.of(OPS), this.limit(), this.limit()];
      const text = `${of('e', s)} ${op} top`;
      const [bySpecial, byUsage] = [d.chance(0.4), d.chance(0.6)];
      this.out.push(`${d.chance(0.3) ? 'abstract ' : ''}requirement def A${n} { ${subject} attribute top : Real default = ${real(first)}; ${d.chance(0.3) ? this.clause('assume', assumes) : ''} require constraint { ${text} } }`);
      if (bySpecial) this.out.push(`requirement def B${n} :> A${n} { attribute :>> top default = ${real(byUsage ? this.limit() : last)}; }`);
      head += ` : ${bySpecial ? 'B' : 'A'}${n}`;
      if (byUsage) body.push(`attribute :>> top = ${real(last)};`);
      const claim = rel(s.is, op, { [`r${n}.top`]: 1 });
      limits.push(rel({ [`r${n}.top`]: 1 }, '==', bySpecial || byUsage ? last : first));
      requires.push(claim);
      if (byUsage) written.push({ text, is: claim });
      this.forms.push('a definition with a limit by default');
    } else if (shape === 8) {
      // a limit with a structure, whose number its definition states or the requirement does
      const s = d.of(this.terms);
      const [op, k] = [d.of(OPS), this.limit()];
      const [byDefault, restated] = [d.chance(0.5), d.chance(0.3)];
      const other = byDefault && restated ? this.limit() : k;
      this.out.push(`attribute def Lims${n} { attribute top : Real ${byDefault ? 'default ' : ''}= ${real(k)}; }`);
      body.push(subject, `attribute l : Lims${n}${restated ? ` { attribute :>> top = ${real(other)}; }` : ''};`.replace('};', '}'), `require constraint { ${of('e', s)} ${op} l.top }`);
      const claim = rel(s.is, op, { '': other });
      requires.push(claim);
      written.push({ text: `${of('e', s)} ${op} l.top`, is: claim });
      this.forms.push('a limit with a structure');
    } else {
      // a requirement in it
      body.push(subject);
      if (d.chance(0.35)) body.push(this.clause('assume', assumes));
      const [inA, inR, inW]: [Claim[], Claim[], Written] = [[], [], []];
      if (d.chance(0.5)) {
        const { use, claim, text } = this.capped(n, limits, inA);
        body.push(`requirement q${n} : Cap${n} { ${use} }`);
        inR.push(claim);
        inW.push({ text, is: claim });
      } else body.push(`requirement q${n} { ${d.chance(0.3) ? `${this.clause('assume', inA)} ` : ''}${this.clause('require', inR, inW)} }`);
      requires.push(inA.length === 0 ? inR[0]! : { any: [{ all: inR }, not({ all: inA })] });
      within.push({ name: `r${n}::q${n}`, of: about, assumes: inA, requires: inR, limits, within: [], written: inW });
      if (d.chance(0.3)) body.push(this.clause('require', requires, written));
      this.forms.push('a requirement in a requirement');
    }
    this.out.push(`${head} { ${body.join(' ')} }`);
    this.asked.push({ name: `r${n}`, of: about, ...(wider && { wider }), assumes, requires, limits, within, written });
  }

  /** `requirement def Cap { attribute x; attribute top; require constraint { x <= top } }`, and what a requirement of it gives them. */
  private capped(n: number, limits: Relation[], assumes: Claim[]): { use: string; claim: Relation; text: string } {
    const { d } = this;
    const [s, t] = [d.of(this.terms), d.of(this.terms)];
    const op = d.of(OPS);
    const k = this.limit();
    const only = d.chance(0.3) ? this.limit() : undefined;
    this.out.push(`requirement def Cap${n} { attribute x : Real; attribute top : Real;${only === undefined ? '' : ` assume constraint { x >= ${real(only)} }`} require constraint { x ${op} top } }`);
    if (only !== undefined) assumes.push(rel(s.is, '>=', only));
    const number = d.chance(0.65);
    if (number) limits.push(rel({ [`r${n}.top`]: 1 }, '==', k));
    return {
      text: `x ${op} top`,
      use: `attribute :>> x = ${of('e', s)}; attribute :>> top = ${number ? real(k) : `${of('e', t)} + ${real(k)}`};`,
      claim: rel(s.is, op, number ? { [`r${n}.top`]: 1 } : plus(t.is, { '': k })),
    };
  }
}
