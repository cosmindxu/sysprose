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
}
export interface DrawnForms { text: string; wants: Wanted[] }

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
}

/** The model of `seed`: two to four of the forms, each with features of its own. */
export function drawForms(seed: number): DrawnForms {
  const f = new Forms(seed);
  const d = new Draw(seed);
  const n = 2 + d.upTo(3);
  for (let i = 1; i <= n; i++) f[d.of(['sum', 'parameters', 'each', 'ends'] as const)](i);
  return { text: f.text(), wants: f.wants };
}
