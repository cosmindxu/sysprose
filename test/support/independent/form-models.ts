/**
 * Constraints over sums, over parameters of a constraint definition, over each of several parts and over the ends of an
 * interface, drawn from a seed, each with its answer.
 *
 * Written from the standard alone: a constraint usage typed by a definition states the definition's body of the values its
 * parameters are given (SysML 7.20, KerML 7.4.8); `NumericalFunctions::sum` adds what is in its collection and
 * `ControlFunctions::forAll` asks its test of each (KerML 9.4); an end of a connection is the feature it is connected to
 * (KerML 7.4.6, SysML 7.13). Amounts are kept as whole thousandths, so no answer rests on rounding: 1 kg = 1000 g.
 *
 * Every constraint has a name of its own, and its answer is given for each place it is read in: where it is declared, and in
 * each part or interface that has it with other values. `open` where a value it reads is given nowhere.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

export type Truth = 'true' | 'false' | 'open';
export interface Wanted {
  /** The constraint, by its path in the package of the seed: `H1::c1`. */
  constraint: string;
  /** The parts, special definitions or interfaces it is read in with this answer; none for the place it is declared in. */
  at: readonly string[];
  truth: Truth;
  form: 'sum' | 'parameters' | 'each' | 'ends';
  /** What it reads here is what it reads where it is declared, so a reader need not say it again. */
  same?: true;
}
export interface DrawnForms { text: string; wants: Wanted[]; /** Loaded only with others of the same group. */ group?: string }

type Op = '<=' | '<' | '>=' | '>' | '==';
const OPS: readonly Op[] = ['<=', '<', '>=', '>', '=='];
const holds = (l: number, op: Op, r: number): boolean => (op === '<=' ? l <= r : op === '<' ? l < r : op === '>=' ? l >= r : op === '>' ? l > r : l === r);

/** Amounts by the name of the feature that has them; `undefined` for one given no value. */
type Amounts = Record<string, number | undefined>;

class Forms {
  private readonly d: Draw;
  private readonly out: string[] = [];
  readonly wants: Wanted[] = [];
  constructor(seed: number) { this.d = new Draw(seed * 7919 + 3); }

  text(): string { return this.out.join('\n'); }

  private amount(): number { return (1 + this.d.upTo(19)) * 500; }
  /** Amounts no two of which are equal: whether a list holds the same amount twice is asked elsewhere. */
  private amounts(n: number): number[] {
    const got = new Set<number>();
    while (got.size < n) got.add(this.amount());
    return [...got];
  }
  private written(v: number, mass: boolean): string {
    if (!mass) return (v / 1000).toFixed(1);
    return this.d.chance(0.5) ? `${v} [g]` : `${v / 1000} [kg]`;
  }
  /** An amount beside `v`, or the same. */
  private near(v: number): number { return Math.max(0, v + this.d.of([-500, 0, 0, 500])); }
  private judge(l: number | undefined, op: Op, r: number | undefined): Truth { return l === undefined || r === undefined ? 'open' : holds(l, op, r) ? 'true' : 'false'; }
  private add(terms: readonly (number | undefined)[]): number | undefined { return terms.some((t) => t === undefined) ? undefined : terms.reduce<number>((s, t) => s + t!, 0); }

  /** A definition with amounts, a part of it with some of them given otherwise, and the amounts each reads. */
  private holder(n: number, names: readonly string[], mass: boolean, body: string): { own: Amounts; given: Amounts; def: string; parts: string[] } {
    const { d } = this;
    const [def, part] = [`H${n}`, `h${n}`];
    const values = this.amounts(names.length * 2);
    const type = mass ? 'MassValue' : 'Real';
    const own: Amounts = {}, given: Amounts = {};
    const lines: string[] = [], redefs: string[] = [];
    names.forEach((name, i) => {
      const has = !d.chance(0.12);
      const redefined = !has ? d.chance(0.7) : d.chance(0.5);
      own[name] = has ? values[i] : undefined;
      given[name] = redefined ? values[names.length + i] : own[name];
      // a value written with `=` is the only one there is, so only a default is given otherwise
      lines.push(`attribute ${name} : ${type}${has ? ` ${redefined ? 'default =' : '='} ${this.written(values[i]!, mass)}` : ''};`);
      if (redefined) redefs.push(`attribute :>> ${name} = ${this.written(given[name]!, mass)};`);
    });
    const special = d.chance(0.3);
    this.out.push(`part def ${def} { ${lines.join(' ')} ${body} }`);
    if (special) this.out.push(`part def ${def}s :> ${def} { ${redefs.join(' ')} }`, `part ${part} : ${def}s;`);
    else this.out.push(`part ${part} : ${def} { ${redefs.join(' ')} }`);
    return { own, given, def, parts: special ? [part, `${def}s`] : [part] };
  }
  private want(form: Wanted['form'], def: string, name: string, parts: readonly string[], own: Truth, given: Truth): void {
    this.wants.push({ constraint: `${def}::${name}`, at: [], truth: own, form }, { constraint: `${def}::${name}`, at: parts, truth: given, form });
  }

  /** `sum((a, b, c)) <= limit`, plainly, times a number, beside another term, or through a feature worked out from it. */
  sum(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const names = ['a', 'b', 'c'].slice(0, 2 + d.upTo(2));
    const op = d.of(OPS);
    const shape = d.upTo(4);
    const list = d.chance(0.3) ? [...names].reverse() : names;
    const call = `sum((${list.join(', ')}))`;
    const total = (v: Amounts): number | undefined => {
      const s = this.add(names.map((k) => v[k]));
      return s === undefined ? undefined : shape === 1 ? s * 2 : shape === 2 ? (v[names[0]!] === undefined ? undefined : s + v[names[0]!]!) : s;
    };
    const left = shape === 1 ? `2 * ${call}` : shape === 2 ? `${call} + ${names[0]}` : call;
    const name = `c${n}`;
    // the limit is a feature too, so the two places may differ in it
    const h = this.holder(n, [...names, 'most'], mass, shape === 3
      ? `attribute total : ${mass ? 'MassValue' : 'Real'} = ${left}; constraint ${name} { total ${op} most }`
      : `constraint ${name} { ${left} ${op} most }`);
    this.want('sum', h.def, name, h.parts, this.judge(total(h.own), op, h.own.most), this.judge(total(h.given), op, h.given.most));
  }

  /** A constraint definition with parameters, and a usage that gives them values, by either way of writing them. */
  parameters(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const listed = d.chance(0.5);
    const directed = d.chance(0.6);
    // the names of the parameters are often names of the holder's features as well, and of other ones than they are given
    const [p, q, r] = d.of([['x', 'y', 'z'], ['b', 'a', 'most'], ['most', 'b', 'a'], ['a', 'b', 'most']] as const);
    const word = directed ? 'in' : 'attribute';
    const features = ['a', 'b', 'c'];
    const pick = d.of([['a', 'b'], ['b', 'a'], ['c', 'a'], ['b', 'c']] as const);
    const give = (param: string, value: string): string => (directed ? `in ${d.chance(0.3) ? ':>> ' : ''}${param} = ${value};` : `attribute ${d.of(['redefines', ':>>'])} ${param} = ${value};`);
    const name = `c${n}`;
    const literal = d.chance(0.3) ? this.amount() * 2 : undefined;
    // inside the usage a name is first one of its own parameters (KerML 8.2.3.5), so the holder's feature is then named in full
    const own = listed ? [p, r] : [p, q, r];
    const named = (f: string): string => ((own as string[]).includes(f) || d.chance(0.1) ? `H${n}::${f}` : f);
    const last = literal === undefined ? named('most') : this.written(literal, mass);
    let def: string, use: string, value: (v: Amounts) => number | undefined;
    if (listed) {
      const chosen = d.chance(0.5) ? features : [...pick];
      def = `constraint def K${n} { ${word} ${p} : ${type}[0..*]; ${word} ${r} : ${type}; sum(${p}) ${op} ${r} }`;
      use = `${give(p, `(${chosen.map(named).join(', ')})`)} ${give(r, last)}`;
      value = (v) => this.add(chosen.map((k) => v[k]));
    } else {
      const minus = d.chance(0.4);
      def = `constraint def K${n} { ${word} ${p} : ${type}; ${word} ${q} : ${type}; ${word} ${r} : ${type}; ${p} ${minus ? '-' : '+'} 2 * ${q} ${op} ${r} }`;
      use = `${give(p, named(pick[0]))} ${give(q, named(pick[1]))} ${give(r, last)}`;
      value = (v) => { const [x, y] = [v[pick[0]], v[pick[1]]]; return x === undefined || y === undefined ? undefined : minus ? x - 2 * y : x + 2 * y; };
    }
    this.out.push(def);
    const h = this.holder(n, [...features, 'most'], mass, `constraint ${name} : K${n} { ${use} }`);
    const most = (v: Amounts): number | undefined => literal ?? v.most;
    this.want('parameters', h.def, name, h.parts, this.judge(value(h.own), op, most(h.own)), this.judge(value(h.given), op, most(h.given)));
  }

  /** `forAll` over several parts nothing tells apart, over parts written out, and through a parameter. */
  each(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [u, v, most] = this.amounts(3);
    const missing = d.chance(0.12);
    const name = `c${n}`;
    const limit = this.d.chance(0.5) ? u! : this.near(most!);
    const test = `{in w : W${n}; w.m ${op} most}`;
    const through = d.chance(0.4);
    this.out.push(`part def W${n} { attribute m : ${type}; }`);
    if (through) this.out.push(`constraint def K${n} { in ws : W${n}[0..*]; in most : ${type}; ws->forAll ${test} }`);
    const several = d.chance(0.5);
    const parts = several
      ? `part ws : W${n}[${2 + d.upTo(3)}] { attribute :>> m${missing ? '' : ` = ${this.written(u!, mass)}`}; }`
      : `part w1 : W${n} { attribute :>> m = ${this.written(u!, mass)}; } part w2 : W${n} { attribute :>> m${missing ? '' : ` = ${this.written(v!, mass)}`}; }`;
    const all = several ? 'ws' : '(w1, w2)';
    const use = through ? `constraint ${name} : K${n} { in ws = ${several ? `h${n}.ws` : all}; in most = h${n}.most; }` : `constraint ${name} { ${all}->forAll ${test} }`;
    this.out.push(`part h${n} { attribute most : ${type} = ${this.written(limit, mass)}; ${parts} ${use} }`);
    const first = missing && several ? 'open' : this.judge(u, op, limit);
    const second = several ? first : missing ? 'open' : this.judge(v, op, limit);
    const truth: Truth = first === 'false' || second === 'false' ? 'false' : first === 'open' || second === 'open' ? 'open' : 'true';
    this.wants.push({ constraint: `h${n}::${name}`, at: [], truth, form: 'each' });
  }

  /** An interface definition with a constraint over its ends, and interfaces that connect ports with amounts of their own. */
  ends(n: number): void {
    const { d } = this;
    if (d.chance(0.65)) { this.connected(n); return; }
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const name = `c${n}`;
    const special = d.chance(0.3);
    // the two ends often have the type of the other's port as well, so a mix of the ends is not caught by their types
    const same = d.chance(0.5);
    const [P, Q] = same ? [`P${n}`, `P${n}`] : [`P${n}`, `Q${n}`];
    this.out.push(`port def P${n} { attribute m : ${type}; }`);
    if (!same) this.out.push(`port def Q${n} { attribute m : ${type}; }`);
    const twice = d.chance(0.3);
    this.out.push(`interface def I${n} { end one : ${P}; end two : ${Q}; constraint ${name} { ${twice ? '2 * ' : ''}one.m ${op} two.m } }`);
    if (special) this.out.push(`interface def J${n} :> I${n};`);
    const lines: string[] = [], links: string[] = [];
    const count = 1 + d.upTo(3);
    for (let i = 1; i <= count; i++) {
      const x = this.amount();
      const y = d.chance(0.4) ? x * (twice ? 2 : 1) : this.amount();
      const missing = d.chance(0.12);
      const redefined = d.chance(0.35);
      const port = (part: string, k: string, t: string, v: number, none: boolean): string => {
        const value = none ? '' : ` ${redefined ? 'default =' : '='} ${this.written(redefined ? this.amount() : v, mass)}`;
        lines.push(`part ${part} { port ${k} : ${t} { attribute :>> m${value}; } }`);
        return `${part}.${k}`;
      };
      const [a, b] = [`u${i}`, `v${i}`];
      // the value of the port may be given further down, in the part of a special of its holder
      let from: string, to: string;
      if (redefined) {
        this.out.push(`part def U${n}x${i} { port k : ${P} { attribute :>> m default = ${this.written(this.amount(), mass)}; } }`);
        lines.push(`part ${a} : U${n}x${i} { port :>> k { attribute :>> m = ${this.written(x, mass)}; } }`);
        from = `${a}.k`;
      } else from = port(a, 'k', P, x, false);
      if (redefined) {
        lines.push(`part ${b} { port l : ${Q} { attribute :>> m${missing ? '' : ` = ${this.written(y, mass)}`}; } }`);
        to = `${b}.l`;
      } else to = port(b, 'l', Q, y, missing);
      const typed = special && d.chance(0.6) ? `J${n}` : `I${n}`;
      const how = d.upTo(3);
      links.push(`interface i${i} : ${typed} connect ${how === 0 ? `${from} to ${to}` : how === 1 ? `one ::> ${from} to two ::> ${to}` : `(one ::> ${from}, two ::> ${to})`};`);
      this.wants.push({ constraint: `I${n}::${name}`, at: [`s${n}::i${i}`], truth: this.judge(twice ? 2 * x : x, op, missing ? undefined : y), form: 'ends' });
    }
    this.out.push(`part s${n} { ${lines.join(' ')} ${links.join(' ')} }`);
    this.wants.push({ constraint: `I${n}::${name}`, at: [], truth: 'open', form: 'ends' });
  }

  /**
   * A definition of an interface, a connection, an allocation or a flow over ports whose type may state a value of its own,
   * with a special definition that says its ends again, and usages of both written in each way there is. What a constraint
   * reads through an end is what the feature connected to it has; read where the definition is, what the end has by its type.
   * An end that nothing, or more than one thing, is connected to is `open`, and so is one of a connection there may be none of.
   */
  private connected(n: number): void {
    const { d } = this;
    const kind = d.of(['interface', 'interface', 'connection', 'connection', 'allocation', 'flow'] as const);
    const three = kind === 'connection' && d.chance(0.5);
    const ends = three ? ['one', 'two', 'three'] : ['one', 'two'];
    const mass = d.chance(0.5);
    const type = mass ? 'MassValue' : 'Real';
    const [P, I, J, S] = [`P${n}`, `I${n}`, `J${n}`, `s${n}`];
    const usual = d.chance(0.6) ? this.amount() : undefined;
    this.out.push(`port def ${P} { attribute m : ${type}${usual === undefined ? '' : ` default = ${this.written(usual, mass)}`}; }`);

    // what is asked of the ends, by the value of each
    type Read = (at: readonly (number | undefined)[]) => Truth;
    /** `ends`: the places it reads. */
    interface Asked { constraint: string; ends: number[]; read: Read }
    const ask = (names: readonly string[], gap?: string): { text: string; ends: number[]; read: Read } => {
      const op = d.of(OPS);
      const [a, b] = d.chance(0.5) ? [0, 1] as const : [names.length - 1, 0] as const;
      const limit = this.amount();
      switch (gap === undefined ? d.upTo(3) : 3) {
        case 0: return { text: `${names[a]}.m ${op} ${names[b]}.m`, ends: [a, b], read: (at) => this.judge(at[a], op, at[b]) };
        case 1: return { text: `${names[a]}.m ${op} ${this.written(limit, mass)}`, ends: [a], read: (at) => this.judge(at[a], op, limit) };
        case 2: return { text: `${names[a]}.m + ${names[b]}.m ${op} ${this.written(limit, mass)}`, ends: [a, b], read: (at) => this.judge(this.add([at[a], at[b]]), op, limit) };
        default: return { text: `${gap} ${op} ${this.written(limit, mass)}`, ends: [0, 1], read: (at) => this.judge(this.add([at[0], at[1]]), op, limit) };
      }
    };
    const through = d.chance(0.35);
    const first = ask(ends, through ? 'both' : undefined);
    const asked: Asked[] = [{ constraint: `${I}::c${n}`, ends: first.ends, read: first.read }];
    this.out.push(`${kind} def ${I} { ${ends.map((e) => `end ${e} : ${P};`).join(' ')} ${through ? `attribute both : ${type} = one.m + two.m; ` : ''}constraint c${n} { ${first.text} } }`);
    this.wants.push({ constraint: asked[0]!.constraint, at: [], truth: first.read(ends.map(() => usual)), form: 'ends' });

    // a special definition: with nothing, or its ends said again, by the same names, by other names, or only counted out
    const again = d.upTo(5);
    const renamed = again === 2 || again === 3 ? ends.map((e) => `${e}x`) : ends;
    if (again > 0) {
      const said = ends.map((e, i) => (again === 1 ? `end :>> ${e};` : again === 2 ? `end ${renamed[i]} :>> ${e};` : again === 3 ? `end ${renamed[i]} : ${P};` : '')).join(' ');
      const more = ask(renamed);
      this.out.push(`${kind} def ${J} :> ${I} { ${said} constraint e${n} { ${more.text} } }`);
      asked.push({ constraint: `${J}::e${n}`, ends: more.ends, read: more.read });
      this.wants.push({ constraint: `${J}::e${n}`, at: [], truth: more.read(ends.map(() => usual)), form: 'ends' });
    }

    // the ports: in the holder itself or in a part of it, and some with a value given again further down
    const lines: string[] = [];
    const ports = Array.from({ length: 4 }, (_, i) => {
      const how = d.upTo(5);
      const v = how <= 1 ? usual : this.amount();
      const value = how <= 1 ? '' : how === 2 ? ` { attribute :>> m default = ${this.written(v!, mass)}; }` : ` { attribute :>> m = ${this.written(v!, mass)}; }`;
      const port = `port p${i} : ${P}${value};`.replace('};', '}');
      const inPart = d.chance(0.35);
      lines.push(inPart ? `part u${i} { ${port} }` : port);
      return { path: inPart ? `u${i}.p${i}` : `p${i}`, v, plain: how <= 1, fixed: how > 2 };
    });

    const given = new Map<string, Wanted>();
    /** What each constraint `of` a usage at `where` says with `at` connected; two that connect the same are one answer. */
    const wants = (of: 1 | 2, where: string, at: readonly { path: string; v: number | undefined; plain: boolean }[] | 'open'): void => {
      asked.slice(0, of).forEach((c) => {
        const key = `${c.constraint} ${at === 'open' ? where : c.ends.map((e) => at[e]!.path).join(' ')}`;
        const had = given.get(key);
        if (had !== undefined) { (had.at as string[]).push(where); return; }
        const want: Wanted = { constraint: c.constraint, at: [where], truth: at === 'open' ? 'open' : c.read(at.map((p) => p.v)), form: 'ends', ...(at !== 'open' && c.ends.every((e) => at[e]!.plain) ? { same: true } : {}) };
        given.set(key, want);
        this.wants.push(want);
      });
    };
    const wire = (names: readonly string[], paths: readonly string[]): string => {
      const pair = (i: number): string => `${names[i]} ::> ${paths[i]}`;
      const all = paths.map((_, i) => i);
      const way = d.upTo(3);
      if (way === 0) return ` { ${all.map((i) => `end ${pair(i)};`).join(' ')} }`;
      if (kind === 'allocation') return ` allocate ${paths[0]} to ${paths[1]};`;
      if (kind === 'flow') return ` from ${paths[0]} to ${paths[1]};`;
      if (three) return way === 1 ? ` connect (${paths.join(', ')});` : ` connect (${all.map(pair).join(', ')});`;
      return way === 1 ? ` connect ${paths[0]} to ${paths[1]};` : ` connect ${pair(0)} to ${pair(1)};`;
    };
    const outside: string[] = [];
    const count = 1 + d.upTo(3);
    for (let i = 1; i <= count; i++) {
      const special = again > 0 && d.chance(0.6);
      const of = special ? 2 : 1;
      const [def, names] = special ? [J, renamed] : [I, ends];
      // two different ports: `m <= m` holds of one that is given no value
      const left = [...ports];
      const to = ends.map(() => left.splice(d.upTo(left.length), 1)[0]!);
      const at = `${S}::i${i}`;
      const odd = d.chance(0.25) ? d.upTo(3) : undefined;
      if (odd === 0 && kind !== 'allocation' && kind !== 'flow') {
        lines.push(`${kind} i${i} : ${def};`);
        wants(of, at, 'open');
      } else if (odd === 1 && kind !== 'allocation' && kind !== 'flow') {
        lines.push(`${kind} i${i} : ${def}[0..1]${wire(names, to.map((p) => p.path))}`);
        wants(of, at, 'open');
      } else {
        lines.push(`${kind} i${i} : ${def}${wire(names, to.map((p) => p.path))}`);
        wants(of, at, to);
        if (kind === 'allocation' || kind === 'flow') continue;
        // read from beside the connection
        if (d.chance(0.4)) {
          const op = d.of(OPS), limit = this.amount(), name = `o${n}x${i}`, e = d.upTo(ends.length);
          const both = through && d.chance(0.5);
          outside.push(`constraint ${name} { i${i}.${both ? 'both' : `${names[e]}.m`} ${op} ${this.written(limit, mass)} }`);
          this.wants.push({ constraint: `${S}::${name}`, at: [], truth: this.judge(both ? this.add([to[0]!.v, to[1]!.v]) : to[e]!.v, op, limit), form: 'ends' });
        }
      }
    }

    // a connection inside another one, from a port of a port one end of it is connected to
    if (kind === 'interface' && d.chance(0.4)) {
      this.out.push(`port def C${n} { port a : ${P}; port b : ${P}; }`, `interface def H${n} { end x : C${n}; end y : C${n}; }`);
      const inner = ['v', 'w'].map((k) => {
        const [a, b] = [d.chance(0.7) ? this.amount() : undefined, d.chance(0.7) ? this.amount() : undefined];
        const says = (q: string, v: number | undefined): string => (v === undefined ? '' : ` port :>> ${q} { attribute :>> m = ${this.written(v, mass)}; }`);
        lines.push(`port ${k} : C${n} {${says('a', a)}${says('b', b)} }`);
        return { a: { v: a ?? usual, plain: a === undefined }, b: { v: b ?? usual, plain: b === undefined } };
      });
      const swap = d.chance(0.5);
      const [x, y] = swap ? [1, 0] : [0, 1];
      const [q, r] = [d.of(['a', 'b'] as const), d.of(['a', 'b'] as const)];
      lines.push(`interface k : H${n} connect ${swap ? 'w to v' : 'v to w'} { interface h : ${I}${wire(ends, [`x.${q}`, `y.${r}`])} }`);
      wants(1, `${S}::k::h`, [{ path: `${x}.${q}`, ...inner[x]![q] }, { path: `${y}.${r}`, ...inner[y]![r] }]);
    }
    const all = `${lines.join(' ')} ${outside.join(' ')}`;
    if (outside.length > 0 || d.chance(0.6)) this.out.push(`part ${S} { ${all} }`);
    else {
      // in a definition, whose parts have the same connections; one of them may have another amount at a port
      const p = d.of(ports);
      const other = d.chance(0.5);
      this.out.push(`part def D${n} { ${all.replace(/ {2,}/g, ' ')} }`, `part ${S} : D${n};`);
      // (a value written with `=` is the only one there is)
      if (other && !p.fixed && !p.path.includes('.')) {
        this.out.push(`part t${n} : D${n} { port :>> ${p.path} { attribute :>> m = ${this.written(this.amount(), mass)}; } }`);
      }
      for (const w of this.wants) if (w.at.some((a) => a.startsWith(`${S}::`))) {
        const at = w.at.map((a) => a.replace(`${S}::`, `D${n}::`));
        this.wants[this.wants.indexOf(w)] = { ...w, at };
      }
    }
  }
}

/** The model of `seed` with ends of connections alone: what `drawForms` draws of them, and nothing else beside it. */
export function drawEnds(seed: number): DrawnForms {
  const f = new Forms(seed);
  const n = 1 + new Draw(seed).upTo(3);
  for (let i = 1; i <= n; i++) f.ends(i);
  return { text: f.text(), wants: f.wants };
}

/** The model of `seed`: two to four of the forms, each with features of its own. */
export function drawForms(seed: number): DrawnForms {
  const f = new Forms(seed);
  const d = new Draw(seed);
  const n = 2 + d.upTo(3);
  for (let i = 1; i <= n; i++) f[d.of(['sum', 'parameters', 'each', 'ends'] as const)](i);
  return { text: f.text(), wants: f.wants };
}
