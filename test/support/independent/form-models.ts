/**
 * Constraints over sums, over parameters of a constraint definition, over each of several parts and over the ends of an
 * interface, drawn from a seed, each with its answer.
 *
 * Written from the standard alone: a constraint usage typed by a definition states the definition's body of the values its
 * parameters are given (SysML 7.20, KerML 7.4.8); `NumericalFunctions::sum` adds what is in its collection and
 * `ControlFunctions::forAll` asks its test of each (KerML 9.4); an end of a connection is the feature it is connected to
 * (KerML 7.4.6, SysML 7.13). Amounts are kept as whole thousandths, so no answer rests on rounding: 1 kg = 1000 g.
 *
 * A `default` holds where nothing in the text gives another value (KerML 8.3.4.10), a clause that names a constraint asks it
 * with the values it gives itself (SysML 7.20.3, 7.21.2), and a list has each of its items, two that are equal as well.
 *
 * Every constraint has a name of its own, and its answer is given for each place it is read in: where it is declared, and in
 * each part or interface that has it with other values. `open` where a value it reads is given nowhere.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** `none`: the relation compares what has no comparison, so any answer is wrong. */
export type Truth = 'true' | 'false' | 'open' | 'none';
export interface Wanted {
  /** The constraint, by its path in the package of the seed: `H1::c1`. */
  constraint: string;
  /** The parts, special definitions or interfaces it is read in with this answer; none for the place it is declared in. */
  at: readonly string[];
  truth: Truth;
  form: 'sum' | 'parameters' | 'each' | 'ends' | 'bodies' | 'said in a definition';
  /** Every value the constraint reads is the same as where it is declared, so the row there may stand for this place. */
  asDeclared?: boolean;
  /** The readers that may leave it open: a value a special replaces is not read at all, the numeric check reads no `A::b` and the others one that is a mass only in some units, and what is asserted is proved by none. */
  mayBeOpen?: 'all' | 'numeric' | 'proofs';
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
  private want(form: Wanted['form'], h: { def: string; parts: readonly string[]; own: Amounts; given: Amounts }, name: string, truth: (v: Amounts) => Truth, reads: readonly string[], open?: (v: Amounts) => Wanted['mayBeOpen']): void {
    const more = (v: Amounts): Pick<Wanted, 'mayBeOpen'> => { const mayBeOpen = open?.(v); return mayBeOpen === undefined ? {} : { mayBeOpen }; };
    const constraint = `${h.def}::${name}`;
    this.wants.push({ constraint, at: [], truth: truth(h.own), form, ...more(h.own) }, { constraint, at: h.parts, truth: truth(h.given), form, asDeclared: reads.every((k) => h.own[k] === h.given[k]), ...more(h.given) });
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
    this.want('sum', h, name, (v) => this.judge(total(v), op, v.most), [...names, 'most']);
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
    let def: string, use: string, reads: readonly string[] = pick, value: (v: Amounts) => number | undefined;
    if (listed) {
      const chosen = d.chance(0.5) ? features : [...pick];
      def = `constraint def K${n} { ${word} ${p} : ${type}[0..*]; ${word} ${r} : ${type}; sum(${p}) ${op} ${r} }`;
      use = `${give(p, `(${chosen.map(named).join(', ')})`)} ${give(r, last)}`;
      value = (v) => this.add(chosen.map((k) => v[k]));
      reads = chosen;
    } else {
      const minus = d.chance(0.4);
      def = `constraint def K${n} { ${word} ${p} : ${type}; ${word} ${q} : ${type}; ${word} ${r} : ${type}; ${p} ${minus ? '-' : '+'} 2 * ${q} ${op} ${r} }`;
      use = `${give(p, named(pick[0]))} ${give(q, named(pick[1]))} ${give(r, last)}`;
      value = (v) => { const [x, y] = [v[pick[0]], v[pick[1]]]; return x === undefined || y === undefined ? undefined : minus ? x - 2 * y : x + 2 * y; };
    }
    this.out.push(def);
    const h = this.holder(n, [...features, 'most'], mass, `constraint ${name} : K${n} { ${use} }`);
    const most = (v: Amounts): number | undefined => literal ?? v.most;
    this.want('parameters', h, name, (v) => this.judge(value(v), op, most(v)), literal === undefined ? [...reads, 'most'] : reads);
  }

  /** `forAll` over several parts nothing tells apart, over parts written out, and through a parameter. */
  each(n: number): void {
    const { d } = this;
    if (d.chance(0.5)) { this.asked(n); return; }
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

  /**
   * More that `forAll` may ask of each part: a sum of what the part has, the one or the other of all of them, and that not all are
   * so. Two amounts nobody states need not be one: where one is missing, all of them being on one side of a limit is `open`.
   */
  private asked(n: number): void {
    const { d } = this;
    const mass = d.chance(0.5);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const count = 2 + d.upTo(2);
    const several = d.chance(0.6);
    // each part has two amounts, of which one may be missing or stated by its definition alone
    const usual = [this.amount(), this.amount()] as const;
    const none = d.chance(0.25) ? d.upTo(2) : undefined;
    const names = ['m', 'k'] as const;
    const parts = Array.from({ length: several ? 1 : count }, () => names.map((_, i) => (none === i ? undefined : several || d.chance(0.5) ? usual[i]! : this.amount())));
    const what = d.upTo(3);
    const limit = this.near(d.of(what === 1 ? [usual[0], usual[1]] : [usual[0] + usual[1], this.amount() * 2]));
    const test = what === 0 ? `sum((w.m, w.k)) ${op} most` : what === 1 ? `w.m ${op} most` : `w.m + w.k ${op} most`;
    const of = ([m, k]: readonly (number | undefined)[]): Truth => this.judge(what === 1 ? m : this.add([m, k]), op, limit);
    const said = parts.map(of);
    const every: Truth = said.includes('false') ? 'false' : said.includes('open') ? 'open' : 'true';
    const [held, broken] = [said.filter((t) => t === 'true').length, said.filter((t) => t === 'false').length];
    const all = several ? `ws${n}` : `(${parts.map((_, i) => `w${n}x${i}`).join(', ')})`;
    const asks = (body: string): string => `${all}->forAll {in w : W${n}; ${body}}`;
    const shape = d.upTo(3);
    const [text, truth]: [string, Truth] = shape === 0 ? [asks(test), every]
      : shape === 1 ? [`${asks(test)} or ${asks(`not (${test})`)}`, held > 0 && broken > 0 ? 'false' : held === said.length || broken === said.length ? 'true' : 'open']
      : [`not ${asks(test)}`, every === 'open' ? 'open' : every === 'true' ? 'false' : 'true'];
    const own = names.map((k, i) => `attribute ${k} : ${type}${none === i ? '' : ` default = ${this.written(usual[i]!, mass)}`};`).join(' ');
    const given = (p: readonly (number | undefined)[]): string => names.flatMap((k, i) => (p[i] === undefined || p[i] === usual[i] ? [] : [`attribute :>> ${k} = ${this.written(p[i]!, mass)};`])).join(' ');
    this.out.push(
      `part def W${n} { ${own} }`,
      `part h${n} { attribute most : ${type} = ${this.written(limit, mass)}; ${several ? `part ws${n} : W${n}[${count}];` : parts.map((p, i) => `part w${n}x${i} : W${n} { ${given(p)} }`).join(' ')} constraint c${n} { ${text} } }`,
    );
    this.wants.push({ constraint: `h${n}::c${n}`, at: [], truth, form: 'each' });
  }

  /** A body that stands elsewhere: at a usage, under a default, behind a clause; and what is given in one place only. */
  bodies(n: number): void { this[this.d.of(['defaults', 'clause', 'required', 'twice', 'elsewhere', 'plain', 'relisted', 'another', 'nearer', 'kinds'] as const)](n); }

  /** A default at the definition or at the usage, which a part may replace: by a redefinition, by a path or by a binding. */
  private defaults(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [atDef, atUse] = this.amounts(2);
    const where = d.upTo(3);
    const name = `c${n}`;
    this.out.push(`constraint def K${n} { in p : ${type}; in q : ${type}${where === 0 || d.chance(0.3) ? ` default = ${this.written(atDef!, mass)}` : ''}; p ${op} q }`);
    const q = where === 0 ? atDef! : atUse!;
    const use = where === 0 ? '' : ` in q ${where === 1 ? 'default =' : '='} ${this.written(q, mass)};`;
    const h = this.holder(n, ['a', 'most'], mass, `constraint ${name} : K${n} { in p = a;${use} }`);
    // a value written with `=` is given once
    const how = where === 2 ? 0 : d.upTo(5);
    if (how < 2) return this.want('bodies', h, name, (v) => this.judge(v.a, op, q), ['a']);
    this.want('bodies', h, name, (v) => this.judge(v.a, op, q), ['a'], () => 'all');
    const other = this.amount();
    const [x, value] = [`x${n}`, this.written(other, mass)];
    this.out.push(
      how === 2 ? `part ${x} : ${h.def} { constraint :>> ${name} { in :>> p; in :>> q = ${value}; } }`
      : how === 3 ? `part ${x} : ${h.def} { attribute :>> ${name}.q = ${value}; }`
      : `part ${x} : ${h.def} { attribute other : ${type} = ${value}; bind ${name}.q = other; }`,
    );
    const truth = this.judge(h.own.a, op, other);
    this.wants.push({ constraint: `${h.def}::${name}`, at: [x], truth, form: 'bodies', mayBeOpen: 'all' });
    for (const own of [name, '«ConstraintUsage»']) this.wants.push({ constraint: `${x}::${own}`, at: [], truth, form: 'bodies', mayBeOpen: 'all' });
  }

  /** `assert lim { … }`, or a special of it: the body and maybe a default are those of a constraint, not of a definition. */
  private clause(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const typed = d.chance(0.4);
    const most = this.amount();
    const given = d.chance(0.7);
    const body = `p ${op} q`;
    if (typed) this.out.push(`constraint def K${n} { in p : ${type}; in q : ${type}; ${body} }`);
    this.out.push(`constraint lim${n}${typed ? ` : K${n}` : ''} { in p : ${type}; in q : ${type}${given ? '' : ` default = ${this.written(most, mass)}`};${typed ? '' : ` ${body}`} }`);
    this.wants.push({ constraint: `lim${n}`, at: [], truth: 'open', form: 'bodies' });
    // an assertion that is false leaves nothing to prove in the whole text, so only one that holds everywhere is written as one
    const [u, v] = [this.amount(), this.amount()];
    const all = this.judge(u, op, most) === 'true' && this.judge(v, op, most) === 'true';
    const name = all ? `lim${n}` : `c${n}`;
    const use = `${all ? `assert lim${n}` : `constraint c${n} :> lim${n}`} { in p = a;${given ? ` in q = ${this.written(most, mass)};` : ''} }`;
    this.out.push(`part def H${n} { attribute a : ${type} default = ${this.written(u, mass)}; ${use} }`, `part h${n} : H${n} { attribute :>> a = ${this.written(v, mass)}; }`);
    this.want('bodies', { def: `H${n}`, parts: [`h${n}`], own: { a: u }, given: { a: v } }, name, (x) => this.judge(x.a, op, most), ['a'], () => (all ? 'proofs' : undefined));
  }

  /** A requirement that requires, or assumes, a constraint of a definition. */
  private required(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [u, v] = [this.amount(), this.amount()];
    const word = d.chance(0.75) ? 'require' : 'assume';
    this.out.push(
      `constraint def K${n} { in p : ${type}; in q : ${type}; p ${op} q }`,
      `requirement r${n} { attribute a : ${type} = ${this.written(u, mass)}; attribute most : ${type} = ${this.written(v, mass)}; ${word} constraint c${n} : K${n} { in p = a; in q = most; } }`,
    );
    this.wants.push({ constraint: `r${n}::c${n}`, at: [], truth: this.judge(u, op, v), form: 'bodies', ...(word === 'assume' ? { mayBeOpen: 'all' as const } : {}) });
  }

  /** Two equal amounts in a list, and one feature that is in it twice. */
  private twice(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [u, v] = [this.amount(), this.amount()];
    const list = d.of([['a', 'b'], ['a', 'a'], ['a', 'b', 'a'], ['b', 'b', 'c']] as const);
    const amounts: Amounts = { a: u, b: u, c: v };
    const total = this.add(list.map((k) => amounts[k]))!;
    const most = d.chance(0.6) ? total : this.near(total - u);
    const through = d.chance(0.5);
    if (through) this.out.push(`constraint def K${n} { in xs : ${type}[0..*]; in most : ${type}; sum(xs) ${op} most }`);
    const call = through ? `constraint c${n} : K${n} { in xs = (${list.join(', ')}); in most = h${n}.most; }` : `constraint c${n} { sum((${list.join(', ')})) ${op} most }`;
    this.out.push(`part h${n} { ${(['a', 'b', 'c'] as const).map((k) => `attribute ${k} : ${type} = ${this.written(amounts[k]!, mass)};`).join(' ')} attribute most : ${type} = ${this.written(most, mass)}; ${call} }`);
    this.wants.push({ constraint: `h${n}::c${n}`, at: [], truth: this.judge(total, op, most), form: 'bodies' });
  }

  /** A body that reads a value of a package, by a name whose last part is a parameter as well. */
  private elsewhere(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const there = this.amount();
    const beside = d.chance(0.5);
    this.out.push(`package Cfg${n} { attribute q : ${type} = ${this.written(there, mass)}; }`, `constraint def K${n} { in p : ${type}; in q : ${type}; ${beside ? `p + Cfg${n}::q ${op} q` : `p ${op} Cfg${n}::q and q ${op} q + Cfg${n}::q`} }`);
    const h = this.holder(n, ['a', 'most'], mass, `constraint c${n} : K${n} { in p = a; in q = most; }`);
    this.want('bodies', h, `c${n}`, (v) => {
      if (beside) return this.judge(this.add([v.a, there]), op, v.most);
      // The second half is as true of any amount as of none: a proof may say so where the amount is not given.
      const [x, y] = [this.judge(v.a, op, there), this.judge(v.most ?? 0, op, this.add([v.most ?? 0, there]))];
      return x === 'false' || y === 'false' ? 'false' : x === 'open' || y === 'open' ? 'open' : 'true';
    }, ['a', 'most'], (v) => (mass || (!beside && v.most === undefined) ? 'all' : 'numeric'));
  }

  /** The constraint of another part, named by a path: it says what it says of that part, and nothing of the one it is named in. */
  private another(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [own, theirs, most] = [this.amount(), this.amount(), this.amount()];
    const beside = d.chance(0.5);
    const path = beside ? d.of([`o${n}.k`, `o${n}::k`]) : `h${n}.o${n}.k`;
    const named = `constraint c${n} :> ${path};`;
    this.out.push(
      `part def V${n} { attribute a : ${type}; constraint k { a ${op} ${this.written(most, mass)} } }`,
      `part h${n} : V${n} { attribute :>> a = ${this.written(own, mass)}; part o${n} : V${n} { attribute :>> a = ${this.written(theirs, mass)}; } ${beside ? named : `part i${n} { attribute a : ${type} = ${this.written(own, mass)}; ${named} }`} }`,
    );
    this.wants.push(
      { constraint: `h${n}::${beside ? '' : `i${n}::`}c${n}`, at: [], truth: this.judge(theirs, op, most), form: 'bodies', mayBeOpen: 'all' },
      { constraint: `V${n}::k`, at: [], truth: 'open', form: 'bodies' },
      { constraint: `V${n}::k`, at: [`h${n}`], truth: this.judge(own, op, most), form: 'bodies' },
      { constraint: `V${n}::k`, at: [`h${n}::o${n}`], truth: this.judge(theirs, op, most), form: 'bodies' },
    );
  }

  /** A name that is one of the package and one the holder inherits: the inherited one is meant (KerML 8.2.3.5). */
  private nearer(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [u, outer, inner] = [this.amount(), this.amount(), this.amount()];
    const clause = d.of(['require', 'special', 'value'] as const);
    if (clause === 'value') {
      this.out.push(
        `attribute top${n} : ${type} = ${this.written(outer, mass)};`, `constraint def K${n} { in p : ${type}; in q : ${type}; p ${op} q }`, `part def V${n} { attribute top${n} : ${type} = ${this.written(inner, mass)}; }`,
        `part h${n} : V${n} { attribute a : ${type} = ${this.written(u, mass)}; constraint c${n} : K${n} { in p = a; in q = top${n}; } }`,
      );
      this.wants.push({ constraint: `h${n}::c${n}`, at: [], truth: this.judge(u, op, inner), form: 'bodies' });
      return;
    }
    const lim = (most: number): string => `constraint lim${n} { in p : ${type}; in q : ${type} default = ${this.written(most, mass)}; p ${op} q }`;
    const inherits = d.chance(0.7);
    const [kind, use] = clause === 'require' ? ['requirement', `require lim${n} { in p = a; }`] : ['part', `constraint c${n} :> lim${n} { in p = a; }`];
    this.out.push(lim(outer), `${kind} def V${n} { ${inherits ? lim(inner) : ''} }`, `${kind} h${n} : V${n} { attribute a : ${type} = ${this.written(u, mass)}; ${use} }`);
    this.wants.push(
      { constraint: `lim${n}`, at: [], truth: 'open', form: 'bodies' },
      ...(inherits ? [{ constraint: `V${n}::lim${n}`, at: [], truth: 'open' as const, form: 'bodies' as const }] : []),
      // one of the inherited ones that says something of its own beside what they say
      { constraint: `h${n}::${clause === 'require' ? `lim${n}` : `c${n}`}`, at: [], truth: this.judge(u, op, inherits ? inner : outer), form: 'bodies', ...(clause === 'special' && inherits ? { mayBeOpen: 'all' as const } : {}) },
    );
  }

  /** A list or an amount a part has from the kind a special gives it, `part :>> q : R;`, and one of the same kind that is no q. */
  private kinds(n: number): void {
    const { d } = this;
    const op = d.of(OPS);
    const [a, b, c] = this.amounts(3) as [number, number, number];
    const listed = d.chance(0.5);
    const again = d.chance(0.6);
    const real = (v: number): string => this.written(v, false);
    const count = 2 + d.upTo(2);
    const [one, two] = listed ? [a + b, a + b + c] : [count * a, count * b];
    const most = d.of([one, two, this.amount() * 2]);
    this.out.push(
      `part def Q${n} { attribute a : Real = ${real(a)}; attribute b : Real = ${real(b)}; attribute xs : Real[0..*] default = (a, b); attribute m : Real default = a; }`,
      `part def R${n} :> Q${n} { ${listed ? `attribute :>> xs = (a, b, ${real(c)});` : 'attribute :>> m = b;'} }`,
      `part def T${n} { ${listed ? `part q : Q${n} { constraint c${n} { sum(xs) ${op} ${real(most)} } }` : `part q : Q${n}[${count}]; constraint c${n} { sum(q.m) ${op} ${real(most)} }`} }`,
      `part h${n} : T${n} { ${again ? `part :>> q : R${n};` : `part other : R${n};`} }`,
      d.of([`part x${n} : Q${n}[0];`, `part x${n} : Q${n} { attribute :>> m := 1.0; }`, '']),
    );
    const at = listed ? `T${n}::q::c${n}` : `T${n}::c${n}`;
    const more = again && listed ? { mayBeOpen: 'all' as const } : {};
    this.wants.push(
      { constraint: at, at: [], truth: this.judge(one, op, most), form: 'bodies', ...more },
      { constraint: at, at: [listed ? `h${n}::q` : `h${n}`], truth: this.judge(again ? two : one, op, most), form: 'bodies', asDeclared: !again, ...more },
    );
  }

  /** Two definitions of which neither is a special of the other, each with a default: what the parameter then has is said nowhere, unless they agree or something nearer says it. */
  generals(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const [u, least, first, own] = [this.amount(), this.amount(), this.amount(), this.amount()];
    const second = d.chance(0.3) ? first : this.amount();
    const q = (v: number): string => `in q : ${type} default = ${this.written(v, mass)};`;
    // the same words, for one value in two units is a second thing to say
    const one = q(first);
    const two = first === second ? one : q(second);
    const near = d.of(['usage', 'definition', 'none', 'none'] as const);
    const order = d.chance(0.5) ? `A${n}, B${n}` : `B${n}, A${n}`;
    const typed = near === 'definition' || d.chance(0.5);
    this.out.push(
      `constraint def K${n} { in p : ${type}; in q : ${type} default = ${this.written(least, mass)}; p ${op} q }`,
      `constraint def A${n} :> K${n} { in p : ${type}; ${one} }`, `constraint def B${n} :> K${n} { in p : ${type}; ${two} }`,
      ...(typed ? [`constraint def C${n} :> ${order} { in p : ${type};${near === 'definition' ? ` ${q(own)}` : ''} }`] : []),
      `part h${n} { attribute a : ${type} = ${this.written(u, mass)}; constraint c${n} : ${typed ? `C${n}` : order} { in p = a;${near === 'usage' ? ` in q = ${this.written(own, mass)};` : ''} } }`,
    );
    const has = near !== 'none' ? own : first === second ? first : undefined;
    this.wants.push({ constraint: `h${n}::c${n}`, at: [], truth: has === undefined ? 'none' : this.judge(u, op, has), form: 'bodies', mayBeOpen: 'proofs' });
  }

  /** A plain number beside a mass, in the body or as the value of a parameter: which unit it is in is said nowhere. */
  private plain(n: number): void {
    const { d } = this;
    const op = d.of(OPS);
    const [u, v] = [this.amount(), this.amount()];
    const inBody = d.chance(0.5);
    this.out.push(
      `constraint def K${n} { in p : MassValue;${inBody ? '' : ' in q : MassValue;'} p ${op} ${inBody ? (v / 1000).toFixed(1) : 'q'} }`,
      `part h${n} { attribute a : MassValue = ${this.written(u, true)}; constraint c${n} : K${n} { in p = a;${inBody ? '' : ` in q = ${(v / 1000).toFixed(1)};`} } }`,
    );
    this.wants.push({ constraint: `h${n}::c${n}`, at: [], truth: 'none', form: 'bodies' });
  }

  /** A list a part gives anew, longer or shorter. */
  private relisted(n: number): void {
    const { d } = this;
    const mass = d.chance(0.6);
    const type = mass ? 'MassValue' : 'Real';
    const op = d.of(OPS);
    const names = ['a', 'b', 'c'];
    const [one, two] = [['a', 'b'], d.of([['a', 'b', 'c'], ['c'], ['b', 'c']])];
    const values: Amounts = Object.fromEntries(this.amounts(3).map((v, i) => [names[i]!, v]));
    const again = d.chance(0.7);
    const total = (list: readonly string[]): number => this.add(list.map((k) => values[k]))!;
    const most = d.of([total(one), total(two), this.amount()]);
    this.out.push(
      `part def H${n} { ${names.map((k) => `attribute ${k} : ${type} = ${this.written(values[k]!, mass)};`).join(' ')} attribute xs : ${type}[0..*] ${again ? 'default ' : ''}= (${one.join(', ')}); constraint c${n} { sum(xs) ${op} ${this.written(most, mass)} } }`,
      `part h${n} : H${n} {${again ? ` attribute :>> xs = (${two.join(', ')});` : ''} }`,
    );
    const more = again ? { mayBeOpen: 'all' as const } : {};
    this.wants.push(
      { constraint: `H${n}::c${n}`, at: [], truth: this.judge(total(one), op, most), form: 'bodies', ...more },
      { constraint: `H${n}::c${n}`, at: [`h${n}`], truth: this.judge(total(again ? two : one), op, most), form: 'bodies', asDeclared: !again, ...more },
    );
  }

  /**
   * An interface definition with a constraint over its ends, and interfaces that connect ports with amounts of their own. A flow brings
   * the amount of its first end to the other one, and when it does is not said: an answer may be left open there.
   */
  ends(n: number): void {
    const [first, from] = [this.wants.length, this.out.length];
    this.overEnds(n);
    if (this.out.slice(from).some((x) => x.startsWith('flow def '))) for (const w of this.wants.slice(first)) w.mayBeOpen ??= 'all';
  }

  private overEnds(n: number): void {
    const { d } = this;
    const form = d.upTo(20);
    if (form < 11) { this.connected(n); return; }
    if (form < 15) { this.saidInDefinition(n); return; }
    if (form < 17) { this.boundEnds(n); return; }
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
    const outside: { name: string; path: string; op: Op; limit: number; reads: readonly (typeof ports)[number][] }[] = [];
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
          outside.push({ name, path: `i${i}.${both ? 'both' : `${names[e]}.m`}`, op, limit, reads: both ? [to[0]!, to[1]!] : [to[e]!] });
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
    const asks = outside.map((o) => `constraint ${o.name} { ${o.path} ${o.op} ${this.written(o.limit, mass)} }`).join(' ');
    const all = `${lines.join(' ')} ${asks}`.replace(/ {2,}/g, ' ');
    const says = (o: (typeof outside)[number], of: (p: (typeof ports)[number]) => number | undefined = (p) => p.v): Truth => this.judge(this.add(o.reads.map(of)), o.op, o.limit);
    if (d.chance(0.6)) {
      this.out.push(`part ${S} { ${all} }`);
      for (const o of outside) this.wants.push({ constraint: `${S}::${o.name}`, at: [], truth: says(o), form: 'ends' });
      return;
    }
    // in a definition, whose parts have the same connections; one of them may have another amount at a port
    const p = d.of(ports);
    // (a value written with `=` is the only one there is)
    const other = d.chance(0.5) && !p.fixed && !p.path.includes('.') ? this.amount() : undefined;
    this.out.push(`part def D${n} { ${all} }`, `part ${S} : D${n};`);
    if (other !== undefined) this.out.push(`part t${n} : D${n} { port :>> ${p.path} { attribute :>> m = ${this.written(other, mass)}; } }`);
    for (const w of this.wants) if (w.at.some((a) => a.startsWith(`${S}::`))) {
      const at = w.at.map((a) => a.replace(`${S}::`, `D${n}::`));
      this.wants[this.wants.indexOf(w)] = { ...w, at };
    }
    // the same is asked of the definition, in it, and of each of its parts, from beside them
    for (const o of outside) {
      const there = says(o, (x) => (x === p && other !== undefined ? other : x.v));
      this.wants.push({ constraint: `D${n}::${o.name}`, at: [], truth: says(o), form: 'said in a definition' });
      if (other !== undefined) this.wants.push({ constraint: `D${n}::${o.name}`, at: [`t${n}`], truth: there, form: 'said in a definition', ...(o.reads.includes(p) ? {} : { same: true as const }) });
      for (const [part, truth] of [[S, says(o)], ...(other === undefined ? [] : [[`t${n}`, there] as const])] as const) {
        this.out.push(`constraint ${part}${o.name} { ${part}.${o.path} ${o.op} ${this.written(o.limit, mass)} }`);
        this.wants.push({ constraint: `${part}${o.name}`, at: [], truth, form: 'said in a definition' });
      }
    }
  }

  /**
   * What a definition says of a feature a connection in it connects, or that a reference in it is: an attribute has its value, is
   * bound to it or is asserted to equal it, or it is read as it is. Asked in the definition and in a part of it, and from beside
   * them. A part, or a special definition, may give the feature another amount, and what the definition says is then said of that.
   */
  private saidInDefinition(n: number): void {
    const { d } = this;
    const mass = d.chance(0.5);
    const type = mass ? 'MassValue' : 'Real';
    const usual = d.chance(0.5) ? this.amount() : undefined;
    const v = d.chance(0.8) ? this.amount() : undefined;
    const has = (m: number | undefined, how: string): string => (m === undefined ? '' : ` { attribute :>> m ${how} ${this.written(m, mass)}; }`);
    const port = (text: string): string => (text.endsWith('}') ? text : `${text};`);
    this.out.push(`port def P${n} { attribute m : ${type}${usual === undefined ? '' : ` default = ${this.written(usual, mass)}`}; }`);

    // the feature p, by the name it is read by: the first end of a connection, or a reference
    const kind = d.of(['interface', 'connection', 'flow', 'allocation', 'reference'] as const);
    const how = d.of(['value', 'bound', 'asserted', 'as it is'] as const);
    const wire = { interface: 'connect p to q', connection: 'connect p to q', flow: 'from p to q', allocation: 'allocate p to q', reference: '' }[kind];
    const says = (path: string): string =>
      how === 'value' ? `attribute g : ${type} = ${path};` : how === 'bound' ? `attribute g : ${type}; bind g = ${path};` : how === 'asserted' ? `attribute g : ${type}; assert constraint e${n} { g == ${path} }` : '';
    // said in the definition of the connection, of its own end, or beside the connection
    const inKind = kind !== 'reference' && how !== 'as it is' && d.chance(0.4);
    if (kind !== 'reference') this.out.push(`${kind} def I${n} { end one : P${n}; end two : P${n};${inKind ? ` ${says('one.m')}` : ''} }`);
    const through = kind === 'reference' ? 'r.m' : 'i.one.m';
    const read = how === 'as it is' ? through : inKind ? 'i.g' : 'g';
    const op = d.of(OPS), limit = this.amount();
    const asked = (name: string, path: string): string => `constraint ${name} { ${path} ${op} ${this.written(limit, mass)} }`;
    const link = kind === 'reference' ? `ref port r : P${n} = p;` : `${kind} i : I${n} ${wire};`;
    this.out.push(`part def D${n} { ${port(`port p : P${n}${has(v, 'default =')}`)} port q : P${n}; ${link} ${inKind || how === 'as it is' ? '' : says(through)} ${asked(`c${n}`, read)} }`.replace(/ {2,}/g, ' '));
    const plain = v ?? usual;
    const truth = (m: number | undefined): Truth => this.judge(m, op, limit);
    const form = 'said in a definition';
    this.wants.push({ constraint: `D${n}::c${n}`, at: [], truth: truth(plain), form });
    // what is asserted is true in every part, for g has its value from it
    if (how === 'asserted') {
      const constraint = `${inKind ? `I${n}` : `D${n}`}::e${n}`;
      const parts = [`D${n}`, `s${n}`, `t${n}`, `E${n}`, `A${n}::x`, `b${n}::x`, `b${n}::«PartUsage»`];
      for (const at of [[], [...parts, ...parts.map((x) => `${x}::i`)]]) this.wants.push({ constraint, at, truth: 'true', form, mayBeOpen: 'all' });
    }

    const w = this.amount();
    const again = `port :>> p { attribute :>> m = ${this.written(w, mass)}; }`;
    this.out.push(`part s${n} : D${n};`);
    const parts: [string, number | undefined][] = [[`s${n}`, plain]];
    const where: string[] = [];
    const deep = d.upTo(3);
    if (deep === 0) {
      this.out.push(`part t${n} : D${n} { ${again} }`);
      parts.push([`t${n}`, w]);
      where.push(`t${n}`);
    } else if (deep === 1) {
      this.out.push(`part def E${n} :> D${n} { ${again} }`, `part t${n} : E${n};`);
      parts.push([`t${n}`, w]);
      where.push(`E${n}`, `t${n}`);
    } else {
      // a part of a part, retyped or given its amount further down
      const retyped = d.chance(0.5);
      if (retyped) this.out.push(`part def E${n} :> D${n} { ${again} }`);
      this.out.push(`part def A${n} { part x : D${n}; ${asked(`k${n}`, `x.${read}`)} }`, `part b${n} : A${n} { part :>> x${retyped ? ` : E${n};` : ` { ${again} }`} }`);
      this.wants.push({ constraint: `A${n}::k${n}`, at: [], truth: truth(plain), form }, { constraint: `A${n}::k${n}`, at: [`b${n}`], truth: truth(w), form });
      parts.push([`b${n}.x`, w]);
      where.push(...(retyped ? [`E${n}`] : []), `b${n}::x`, `b${n}::«PartUsage»`);
    }
    this.wants.push({ constraint: `D${n}::c${n}`, at: where, truth: truth(w), form }, { constraint: `D${n}::c${n}`, at: [`s${n}`, `A${n}::x`], truth: truth(plain), form, same: true });
    parts.forEach(([part, m], i) => {
      this.out.push(asked(`o${n}x${i}`, `${part}.${read}`));
      this.wants.push({ constraint: `o${n}x${i}`, at: [], truth: truth(m), form });
    });
  }

  /**
   * A connection whose definition binds its ends to one another, or a value of them: the feature that states an amount gives it
   * to the other, whose own is a default or none. Read by the name of that other feature, in a definition and in parts of it.
   */
  private boundEnds(n: number): void {
    const { d } = this;
    const mass = d.chance(0.5);
    const type = mass ? 'MassValue' : 'Real';
    const usual = d.chance(0.5) ? this.amount() : undefined;
    const [v, beside, limit] = [this.amount(), this.amount(), this.amount()];
    const op = d.of(OPS);
    const turned = d.chance(0.5);
    const kind = d.of(['interface', 'connection'] as const);
    const own = d.chance(0.5);
    const form = 'said in a definition';
    const asked = (name: string, path: string): string => `constraint ${name} { ${path} ${op} ${this.written(limit, mass)} }`;
    this.out.push(
      `port def P${n} { attribute m : ${type}${usual === undefined ? '' : ` default = ${this.written(usual, mass)}`}; }`,
      `${kind} def I${n} { end one : P${n}; end two : P${n}; bind ${d.of(['one.m = two.m', 'two.m = one.m', 'one = two'])}; }`,
      `part def D${n} { port p : P${n} { attribute :>> m = ${this.written(v, mass)}; } port q : P${n}${own ? ` { attribute :>> m default = ${this.written(beside, mass)}; }` : ';'} ${kind} i : I${n} connect ${turned ? 'q to p' : 'p to q'}; ${asked(`c${n}`, 'q.m')} }`,
      `part s${n} : D${n};`,
      asked(`o${n}`, `s${n}.q.m`),
    );
    const truth = this.judge(v, op, limit);
    this.wants.push(
      { constraint: `D${n}::c${n}`, at: [], truth, form },
      { constraint: `D${n}::c${n}`, at: [`s${n}`, `t${n}`], truth, form, same: true },
      { constraint: `o${n}`, at: [], truth, form },
    );
    // another default gives way as the first does
    if (d.chance(0.5)) {
      this.out.push(`part t${n} : D${n} { port :>> q { attribute :>> m default = ${this.written(this.amount(), mass)}; } }`, asked(`r${n}`, `t${n}.q.m`));
      this.wants.push({ constraint: `r${n}`, at: [], truth, form });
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

/** The model of `seed` with constraints of two definitions, neither a special of the other: no proof is made over a text with one. */
export function drawGenerals(seed: number): DrawnForms {
  const f = new Forms(seed);
  const n = 1 + new Draw(seed).upTo(3);
  for (let i = 1; i <= n; i++) f.generals(i);
  return { text: f.text(), wants: f.wants };
}

/** The model of `seed`: two to four of the forms, each with features of its own. */
export function drawForms(seed: number): DrawnForms {
  const f = new Forms(seed);
  const d = new Draw(seed);
  const n = 2 + d.upTo(3);
  for (let i = 1; i <= n; i++) f[d.of(['sum', 'parameters', 'each', 'bodies', 'bodies', 'ends'] as const)](i);
  return { text: f.text(), wants: f.wants };
}
