/**
 * Systems that say things of their parts in every place where a text can: what two components promise, what is owed of the system,
 * and beside that values and assertions in the type of the parts, in the parts, in the system, in what the system is one of, in a
 * usage of it, in a part beside them, in the interface or connection between them, in a requirement and in the package. {@link drawSystem}
 * gives the text and, for each system asked about, what holds of it as sums of values, so that what follows is worked out
 * ({@link ./linear}) and not searched for.
 *
 * Clauses: SysML 7.21.4 (`satisfy`), SysML 7.19.2 (an asserted constraint holds of every instance), KerML 7.4.11 (a value is a
 * binding, and a `default` one stands till another is given), KerML 7.3.4.5 (a redefinition), SysML 7.14.2 (an interface joins its
 * ends), KerML 7.3.4.4 (a subset of one value is that value), and the operators of the KerML function library.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import { all, any, is, namesIn, num, plus, val, type Formula, type Op, type Quotient } from './system-formulas';

/**
 * What may be made of a statement. `sure`: how the model computes a value, what the system itself asserts, and what a requirement
 * or a package gives. `asserted`: by a part or an interface. `plain`: a number given to a part or to the system. `start`: a
 * `default`; `start, computed`: one that is computed from others.
 */
export type Use = 'sure' | 'asserted' | 'plain' | 'start' | 'start, computed';
export type Part = 'c' | 'd';
export interface Statement { holds: Formula; use: Use; /** The value it gives, where it is one. */ gives?: string; /** The part that says it of itself. */ of?: Part; /** Where it stands. */ form: string }
export interface System {
  promises: { name: string; of: Part; holds: Formula }[];
  /** What the requirement of the system assumes. */
  assumes?: Formula;
  owes: Formula;
  stated: Statement[];
  quotients: Quotient[];
}
export interface Drawn {
  text: string;
  /** The same with a part of S that assumes what is owed, in place of the requirement. */
  need: string;
  asked: Map<string, System>;
  /** The system that has the part of `need`, by name. */
  consumer: Map<string, System>;
  /** Every form it has, for the tally. */
  forms: string[];
}

type Name = (x: string) => string;
/** A relation or a value over names, as a formula and as a text. */
interface Said { holds: (of: Name) => Formula; text: (of: Name) => string }
interface Literal { k: number; text: string }

const LEVELS = ['S0', 'S', 's1'] as const;
type Level = (typeof LEVELS)[number];
const same: Name = (x) => x;
const say = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

export function drawSystem(seed: number): Drawn {
  const d = new Draw(seed * 49979687 + 5);
  const forms = new Set<string>();
  const shape = d.of(['plain', 'plain', 'port', 'whole'] as const);
  const Y = { plain: 'y', port: 'p.d', whole: 'v.m' }[shape];
  const pkg: string[] = [];
  const inC: string[] = [];
  const body: Record<Level, string[]> = { S0: [], S: [], s1: [] };
  const ofPart: Record<Level, Record<Part, string[]>> = { S0: { c: [], d: [] }, S: { c: [], d: [] }, s1: { c: [], d: [] } };
  let made = 0;
  const fresh = (name: string): string => `${name}${(made += 1)}`;
  const level = (): Level => d.of(['S0', 'S0', 'S', 'S', 's1']);
  /** The systems a statement at `l` holds of. */
  const from = (l: Level): readonly Level[] => LEVELS.slice(LEVELS.indexOf(l));
  const renamed = d.of(['c', 'c', 'c2']);
  const nameOf = (l: Level, p: Part): string => (p === 'c' && l !== 'S0' ? renamed : p);
  const inPart: Name = (x) => (x === 'y' ? Y : x);
  const at = (l: Level): Name => (x) => { const [p, y] = x.split('.'); return p === 'c' || p === 'd' ? `${nameOf(l, p)}.${inPart(y!)}` : x; };
  const of = (p: Part): Name => (x) => `${p}.${x}`;

  const stated: (Statement & { systems: readonly Level[] })[] = [];
  const state = (l: Level, use: Use, form: string, holds: Formula, gives?: string, part?: Part): void => {
    forms.add(form);
    stated.push({ use, form, holds, systems: from(l), ...(gives === undefined ? {} : { gives }), ...(part === undefined ? {} : { of: part }) });
  };
  const quotients: (Quotient & { systems: readonly Level[] })[] = [];
  /** Values a quotient gives: compared with numbers and nothing else. */
  const alone = new Set<string>();

  // In most models what is said bounds from one side and what is owed less than what is promised, so that some of it is so.
  const [along, against] = d.of<[Op, Op]>([['>=', '<='], ['<=', '>=']]);
  const sides: readonly Op[] = d.chance(0.75) ? [along, along, along, along, along === '>=' ? '>' : '<', against, '=='] : ['>=', '<=', '>=', '<=', '>', '<', '=='];
  let numbers: readonly number[] = [0, 1, 2, 3, 4, 5, 2.5];
  const number = (): Literal => {
    const k = d.of(numbers);
    if (!d.chance(0.1)) return { k, text: say(k) };
    const name = fresh('LIM');
    pkg.push(`attribute ${name} : Real = ${say(k)};`);
    forms.add('a package constant');
    return { k, text: name };
  };
  const relation = (pool: readonly string[], lit: () => Literal, isAlone: (x: string) => boolean = (x) => alone.has(x)): Said => {
    const one = (): Said => {
      const x = d.of(pool);
      const op = d.of(sides);
      const others = isAlone(x) ? [] : pool.filter((y) => y !== x && !isAlone(y));
      const kind = others.length === 0 ? 'number' : d.of(['number', 'number', 'number', 'other', 'sum']);
      if (kind === 'other') { const y = d.of(others); return { holds: (n) => is(val(n(x)), op, val(n(y))), text: (n) => `${n(x)} ${op} ${n(y)}` }; }
      const k = lit();
      if (kind === 'number') return { holds: (n) => is(val(n(x)), op, num(k.k)), text: (n) => `${n(x)} ${op} ${k.text}` };
      const y = d.of(others);
      return { holds: (n) => is(plus(val(n(x)), val(n(y))), op, num(k.k)), text: (n) => `${n(x)} + ${n(y)} ${op} ${k.text}` };
    };
    const a = one();
    if (!d.chance(0.15)) return a;
    const [b, word] = [one(), d.of(['and', 'or'] as const)];
    return { holds: (n) => (word === 'and' ? all : any)(a.holds(n), b.holds(n)), text: (n) => `(${a.text(n)}) ${word} (${b.text(n)})` };
  };

  /** A value computed from `pool`: how it is written, what it is, and what has to be declared beside it. */
  const compute = (x: string, pool: readonly string[], quotient = true): { text: (n: Name) => string; holds: (n: Name) => Formula; form: string; beside?: string; over?: (n: Name) => Quotient } => {
    const [a, b] = [d.of(pool), d.of(pool)];
    const eq = (n: Name, s: (n: Name) => Parameters<typeof plus>[0]): Formula => is(val(n(x)), '==', s(n));
    const kind = d.of(['copy', 'copy', 'sum', 'sum', 'twice', 'more', 'less', 'by a parameter', 'max', 'sqrt', 'cast', 'item', ...(quotient ? ['quotient', 'quotient'] as const : [])] as const);
    switch (kind) {
      case 'copy': return { form: 'a copy', text: (n) => n(a), holds: (n) => eq(n, (m) => val(m(a))) };
      case 'sum': return { form: 'a sum', text: (n) => `${n(a)} + ${n(b)}`, holds: (n) => eq(n, (m) => plus(val(m(a)), val(m(b)))) };
      case 'twice': return { form: 'a multiple', text: (n) => `2.0 * ${n(a)}`, holds: (n) => eq(n, (m) => val(m(a), 2)) };
      case 'more': return { form: 'one more', text: (n) => `${n(a)} + 1.0`, holds: (n) => eq(n, (m) => plus(val(m(a)), num(1))) };
      case 'less': return { form: 'a difference', text: (n) => `${n(a)} - ${n(b)}`, holds: (n) => eq(n, (m) => plus(val(m(a)), val(m(b)), -1)) };
      case 'by a parameter': { const k = fresh('k'); return { form: 'by a parameter', beside: `attribute ${k} : Real = 2.0;`, text: (n) => `${k} * ${n(a)}`, holds: (n) => eq(n, (m) => val(m(a), 2)) }; }
      case 'max': return { form: 'max', text: (n) => `max(${n(a)}, ${n(b)})`, holds: (n) => any(all(is(val(n(a)), '>=', val(n(b))), eq(n, (m) => val(m(a)))), all(is(val(n(b)), '>=', val(n(a))), eq(n, (m) => val(m(b))))) };
      case 'sqrt': return { form: 'sqrt', text: (n) => `sqrt(${n(a)} * ${n(a)})`, holds: (n) => any(all(is(val(n(a)), '>=', num(0)), eq(n, (m) => val(m(a)))), all(is(val(n(a)), '<=', num(0)), eq(n, (m) => val(m(a), -1)))) };
      case 'cast': return { form: 'as Real', text: (n) => `${n(a)} as Real`, holds: (n) => eq(n, (m) => val(m(a))) };
      case 'item': return { form: 'an item of a list', text: (n) => `(${n(a)}, 1.0)#(1)`, holds: (n) => eq(n, (m) => val(m(a))) };
      case 'quotient': {
        const whole = d.chance(0.5);
        return { form: 'a quotient', text: (n) => `${whole ? '1.0' : n(a)} / ${n(b)}`, holds: () => all(), over: (n) => ({ q: n(x), over: whole ? num(1) : val(n(a)), by: val(n(b)) }) };
      }
    }
  };

  /* ── what gives a value ── */
  // A value of the type, computed: c and d each have it.
  const hasQ = d.chance(0.35);
  if (hasQ) {
    const q = compute('q', ['y', 'u']);
    inC.push(q.beside ?? '', `attribute q : Real = ${q.text(inPart)};`);
    for (const p of ['c', 'd'] as const) {
      if (q.over !== undefined) { quotients.push({ ...q.over(of(p)), systems: LEVELS }); alone.add(`${p}.q`); }
      state('S0', 'sure', `a value of a part, ${q.form}`, q.holds(of(p)), `${p}.q`);
    }
  }
  // u or y of the type: a number, or one to start from.
  const uOfType = d.chance(0.15) ? d.of(['=', 'default ='] as const) : undefined;
  const u0 = d.of([1, 2, 3]);
  if (uOfType !== undefined) for (const p of ['c', 'd'] as const) state('S0', uOfType === '=' ? 'plain' : 'start', 'a number given in the type', is(val(`${p}.u`), '==', num(u0)), `${p}.u`, p);
  /** The text that gives the y of a part the value `v`. */
  const giveY = (how: string): string => ({ plain: `attribute :>> y ${how};`, port: `port :>> p { attribute :>> d ${how}; }`, whole: `attribute :>> v { attribute :>> m ${how}; }` })[shape];
  const given = new Set<Part>();
  for (const p of ['c', 'd'] as const) {
    if (!d.chance(0.22)) continue;
    const l = level();
    given.add(p);
    const other: Part = p === 'c' ? 'd' : 'c';
    if (!given.has(other) && d.chance(0.35)) {
      ofPart[l][p].push(giveY(`= ${at(l)(`${other}.y`)}`));
      state(l, 'sure', 'a value of a part, from the part beside it', is(val(`${p}.y`), '==', val(`${other}.y`)), `${p}.y`);
      continue;
    }
    const [k, start] = [d.of([1, 2, 3, 4]), d.chance(0.35)];
    ofPart[l][p].push(giveY(`${start ? 'default ' : ''}= ${say(k)}`));
    state(l, start ? 'start' : 'plain', start ? 'a default given to a part' : 'a number given to a part', is(val(`${p}.y`), '==', num(k)), `${p}.y`, p);
  }
  // The system's t, and its w with all it has.
  const ofParts = ['c.y', 'd.y', 'c.u', 'd.u', 'c.y', 'd.y'];
  let t = 'attribute t : Real;';
  if (d.chance(0.75)) {
    const l = level();
    const kind = d.of(['value', 'value', 'value', 'value', 'default', 'number', 'number to start from', 'subset', 'binding'] as const);
    const give = (how: string): void => { if (l === 'S0') t = `attribute t : Real ${how};`; else body[l].push(`attribute :>> t ${how};`); };
    if (kind === 'value' || kind === 'default') {
      const v = compute('t', ofParts, kind === 'value');
      if (v.beside !== undefined) body[l].push(v.beside);
      if (v.over !== undefined) { quotients.push({ ...v.over(same), systems: from(l) }); alone.add('t'); }
      give(`${kind === 'default' ? 'default ' : ''}= ${v.text(at(l))}`);
      state(l, kind === 'default' ? 'start, computed' : 'sure', `a value of the system, ${v.form}${kind === 'default' ? ', to start from' : ''}`, v.holds(same), 't');
    } else if (kind === 'subset') {
      const x = d.of(['c.y', 'd.y']);
      if (l === 'S0') t = `attribute t : Real :> ${at(l)(x)};`; else body[l].push(`attribute :>> t :> ${at(l)(x)};`);
      state(l, 'sure', 'a subset', is(val('t'), '==', val(x)), 't');
    } else if (kind === 'binding') {
      const x = d.of(['c.y', 'd.y']);
      body[l].push(`bind t = ${at(l)(x)};`);
      state(l, 'sure', 'a binding', is(val('t'), '==', val(x)), 't');
    } else {
      const k = d.of([1, 2, 3, 4]);
      give(`${kind === 'number' ? '' : 'default '}= ${say(k)}`);
      state(l, kind === 'number' ? 'plain' : 'start', `${kind === 'number' ? 'a number' : 'a default'} given to the system`, is(val('t'), '==', num(k)), 't');
    }
  }
  const hasW = shape === 'whole' ? d.chance(0.8) : d.chance(0.2);
  let w = hasW ? 'attribute w : V;' : '';
  if (hasW && d.chance(0.85)) {
    const l = level();
    const p = d.of(['c', 'd'] as const);
    const kind = shape === 'whole' ? d.of(['whole', 'whole', 'default whole', 'bound whole', 'subset', 'inside'] as const) : 'inside';
    const give = (how: string): void => { if (l === 'S0') w = `attribute w : V ${how}`; else body[l].push(`attribute :>> w ${how}`); };
    const v = `${nameOf(l, p)}.v`;
    if (kind === 'inside') give(`{ attribute :>> m = ${at(l)(`${p}.y`)}; }`);
    else if (kind === 'subset') give(`:> ${v};`);
    else if (kind === 'bound whole') body[l].push(`bind w = ${v};`);
    else give(`${kind === 'whole' ? '' : 'default '}= ${v};`);
    state(l, kind === 'default whole' ? 'start, computed' : 'sure', { inside: 'a value inside one with parts', subset: 'a subset with parts', whole: 'a value given whole', 'default whole': 'a default given whole', 'bound whole': 'a binding of two with parts' }[kind], is(val('w.m'), '==', val(`${p}.y`)), 'w.m');
  }

  /* ── what is asserted ── */
  const ofSystem = ['c.y', 'd.y', 'c.y', 'd.y', 't', ...(hasW ? ['w.m'] : []), 'c.u'];
  const ofType = ['y', 'y', 'u', ...(hasQ ? ['q'] : [])];
  const aloneInType = (x: string): boolean => alone.has(`c.${x}`);
  for (let n = d.of([0, 1, 1, 2, 3]); n > 0; n -= 1) {
    const l = level();
    const kind = d.of(['system', 'part', 'type', 'beside', 'beside', 'by references', 'by references of a type', 'two down', 'interface', 'interface', 'interface usage', 'connection', 'connection of parts'] as const);
    const joined = (x: string, y: string): Said => { const op = d.of<Op>(['==', '==', '==', '<=', '>=']); return { holds: () => is(val(x), op, val(y)), text: (m) => `${m('a')} ${op} ${m('b')}` }; };
    const [p, q] = d.of<[Part, Part]>([['c', 'd'], ['d', 'c']]);
    if (kind === 'system') {
      const r = relation(ofSystem, number);
      body[l].push(`assert constraint { ${r.text(at(l))} }`);
      state(l, 'sure', 'asserted by the system', r.holds(same));
    } else if (kind === 'part') {
      const r = relation(ofType, number, aloneInType);
      ofPart[l][p].push(`assert constraint { ${r.text(inPart)} }`);
      state(l, 'asserted', 'asserted by a part', r.holds(of(p)), undefined, p);
    } else if (kind === 'type') {
      const r = relation(ofType, number, aloneInType);
      inC.push(`assert constraint { ${r.text(inPart)} }`);
      for (const x of ['c', 'd'] as const) state('S0', 'asserted', 'asserted by the type of the parts', r.holds(of(x)), undefined, x);
    } else if (kind === 'beside' || kind === 'two down') {
      const r = relation(ofSystem, number);
      const it = `part ${fresh('chk')} { assert constraint { ${r.text(at(l))} } }`;
      body[l].push(kind === 'beside' ? it : `part ${fresh('m')} { ${it} }`);
      state(l, 'asserted', kind === 'beside' ? 'asserted by a part beside' : 'asserted two parts down', r.holds(same));
    } else if (kind.startsWith('by references')) {
      const r = joined(`${p}.y`, `${q}.y`);
      const it = `assert constraint { ${r.text((x) => `${x}.${Y}`)} }`;
      const [a, b] = [nameOf(l, p), nameOf(l, q)];
      if (kind === 'by references') body[l].push(`part ${fresh('chk')} { ref part a : C = ${a}; ref part b : C = ${b}; ${it} }`);
      else { const K = fresh('K'); pkg.push(`part def ${K} { ref part a : C; ref part b : C; ${it} }`); body[l].push(`part ${fresh('chk')} : ${K} { ref part :>> a = ${a}; ref part :>> b = ${b}; }`); }
      state(l, 'asserted', `asserted beside, ${kind}`, r.holds(same));
    } else {
      const parts = kind === 'connection of parts' || shape !== 'port';
      const [end, dot] = parts ? ['part', Y] : ['port', 'd'];
      const type = parts ? 'C' : 'Pt';
      const r = joined(`${p}.y`, `${q}.y`);
      const [F, i] = [fresh('F'), fresh('i')];
      const inside = `assert constraint { ${r.text((x) => `${x}.${dot}`)} }`;
      const word = parts || kind === 'connection' ? 'connection' : 'interface';
      const ends = `end ${end} a : ${type}; end ${end} b : ${type};`;
      const to = (x: Part): string => `${nameOf(l, x)}${parts ? '' : '.p'}`;
      if (kind === 'connection' && !parts) {
        const Lim = fresh('Lim');
        pkg.push(`constraint def ${Lim} { in p : Real; in r : Real; ${r.text((x) => (x === 'a' ? 'p' : 'r'))} }`, `connection def ${F} { ${ends} assert constraint e : ${Lim} { in p = a.${dot}; in r = b.${dot}; } }`);
      } else pkg.push(`${word} def ${F} { ${ends} ${kind === 'interface usage' ? '' : inside} }`);
      body[l].push(`${word} ${i} : ${F} connect ${to(p)} to ${to(q)}${kind === 'interface usage' ? ` { ${inside} }` : ';'}`);
      state(l, 'asserted', `asserted by ${word === 'interface' ? 'an interface' : 'a connection'}${kind === 'interface usage' ? ', in the usage' : kind === 'connection' && !parts ? ', by a constraint definition' : ''}`, r.holds(same));
    }
  }

  // Within the type itself, by a draw of its own, so that the rest of a seed is what it was: y and u joined, or asserted to be alike.
  const within = new Draw(seed * 86028121 + 17);
  if (within.chance(0.3)) {
    const how = within.of(['bind', 'bind back', 'flow', 'assert', 'assert', 'assert, a step apart'] as const);
    const step = how === 'assert, a step apart' ? 1 : 0;
    inC.push({ bind: `bind u = ${Y};`, 'bind back': `bind ${Y} = u;`, flow: `flow from ${Y} to u;`, assert: `assert constraint { u == ${Y} }`, 'assert, a step apart': `assert constraint { u == ${Y} + 1.0 }` }[how]);
    for (const x of ['c', 'd'] as const) {
      const holds = is(val(`${x}.u`), '==', plus(val(`${x}.y`), num(step)));
      if (how.startsWith('assert')) state('S0', 'asserted', 'asserted by the type of the parts, of two of its values', holds, undefined, x);
      else state('S0', 'sure', `a binding within the type of the parts${how === 'flow' ? ', by a flow' : ''}`, holds);
    }
  }

  // Of one part alone, in its own body, and of two parts; over values the type gives a number or none. By a draw of its own too.
  const bodies = new Draw(seed * 49979687 + 23);
  const yOfType = shape !== 'whole' && given.size === 0 && bodies.chance(0.35) ? bodies.of(['=', 'default =', 'default ='] as const) : undefined;
  const y0 = bodies.of([1, 2, 3]);
  if (yOfType !== undefined) for (const p of ['c', 'd'] as const) state('S0', yOfType === '=' ? 'plain' : 'start', 'a number given in the type', is(val(`${p}.y`), '==', num(y0)), `${p}.y`, p);
  if (bodies.chance(0.4)) for (const p of bodies.of<readonly Part[]>([['c'], ['d'], ['c', 'd'], ['c', 'd']])) {
    const l = bodies.of<Level>(['S0', 'S', 's1']);
    ofPart[l][p].push(bodies.of([`bind u = ${Y};`, `bind ${Y} = u;`, `flow from ${Y} to u;`, `flow from u to ${Y};`]));
    state(l, 'sure', 'a binding in the body of a part', is(val(`${p}.u`), '==', val(`${p}.y`)), undefined, p);
  }
  if (bodies.chance(0.35)) {
    const l = bodies.of<Level>(['S0', 'S', 's1']);
    const [p, q] = bodies.of<[Part, Part]>([['c', 'd'], ['d', 'c']]);
    const [x, y] = bodies.of<[string, string]>([['y', 'y'], ['y', 'y'], ['u', 'u'], ['y', 'u']]);
    const [a, b] = [at(l)(`${p}.${x}`), at(l)(`${q}.${y}`)];
    body[l].push(bodies.chance(0.7) ? `flow from ${a} to ${b};` : `bind ${b} = ${a};`);
    state(l, 'sure', 'a binding of two parts', is(val(`${q}.${y}`), '==', val(`${p}.${x}`)));
  }

  // A quotient whose divisor may be 0, or is, in the body of a part, and what is asserted of it. By a draw of its own too.
  const divided = new Draw(seed * 67867967 + 31);
  if (divided.chance(0.35)) {
    const l = divided.of<Level>(['S0', 'S', 's1']);
    const p = divided.of(['c', 'd', 'd'] as const);
    const [over, by] = divided.of<[string, string]>([['', 'y'], ['', 'u'], ['u', 'y'], ['u', 'y'], ['y', 'u']]);
    const how = divided.of(['named', 'named', 'within', 'after the condition', 'unread'] as const);
    const op = divided.of<Op>(['<', '<', '>', '<=', '>=']);
    const k = divided.of([0, 0, 1]);
    const ratio = `${over === '' ? '1.0' : inPart(over)} / ${inPart(by)}`;
    const [z, none] = [val(`${p}.z`), is(val(`${p}.${by}`), '==', num(0))];
    quotients.push({ q: `${p}.z`, over: over === '' ? num(1) : val(`${p}.${over}`), by: val(`${p}.${by}`), systems: from(l) });
    if (how === 'named' || how === 'unread') ofPart[l][p].push(`attribute z : Real = ${ratio};`);
    if (how !== 'unread') {
      const said = `${how === 'named' ? 'z' : ratio} ${op} ${say(k)}`;
      ofPart[l][p].push(`assert constraint { ${how === 'after the condition' ? `${inPart(by)} == 0.0 or ${said}` : said} }`);
      state(l, 'asserted', `asserted of a quotient, ${how}`, how === 'after the condition' ? any(none, is(z, op, num(k))) : is(z, op, num(k)), undefined, p);
    }
    if (divided.chance(0.3)) {
      ofPart[l][p].push(`assert constraint { ${inPart(by)} == 0.0 }`);
      state(l, 'asserted', 'asserted that a divisor is 0', none, undefined, p);
    }
  }

  /* ── what is promised and owed ── */
  const limits = new Map<string, string>();
  /** A requirement `name` of a subject `x` of the type `type`; some of its numbers are attributes of its own. */
  const requirement = (name: string, type: string, clauses: (lit: () => Literal) => string): string => {
    const how = d.of(['here', 'here', 'def', 'default', 'given anew'] as const);
    const own: { name: string; k: number }[] = [];
    const lit = (): Literal => {
      if (!d.chance(0.22)) return number();
      own.push({ name: fresh('lim'), k: d.of(numbers) });
      limits.set(own[own.length - 1]!.name, say(own[own.length - 1]!.k));
      return { k: own[own.length - 1]!.k, text: own[own.length - 1]!.name };
    };
    const said = clauses(lit);
    const declared = own.map((o) => `attribute ${o.name} : Real${{ here: ` = ${say(o.k)}`, def: '', default: ` default = ${say(o.k)}`, 'given anew': ` default = ${say(o.k + 2)}` }[how]};`).join(' ');
    if (own.length > 0) forms.add(`a requirement's own value, ${how}`);
    if (how === 'here') return `requirement ${name} { subject x : ${type}; ${declared} ${said} }`;
    return `requirement def ${name}D { subject x : ${type}; ${declared} ${said} } requirement ${name} : ${name}D${how === 'default' ? ';' : ` { ${own.map((o) => `attribute :>> ${o.name} = ${say(o.k)};`).join(' ')} }`}`;
  };
  const [much, little] = along === '>=' ? [[2, 3, 4, 5, 2.5], [0, 1, 2, 3, 2.5]] : [[0, 1, 2, 3, 2.5], [2, 3, 4, 5, 2.5]];
  numbers = much;
  const promises: { name: string; of: Part; holds: Formula; level: Level }[] = [];
  const texts: string[] = [];
  for (let n = d.of([1, 2, 2, 3]); n > 0; n -= 1) {
    const [name, p, asked] = [fresh('Sub'), d.of(['c', 'c', 'd'] as const), level()];
    // `S::c` is the c of S0 where S says nothing of its own of it (KerML 8.2.3.5: the name leads to what is inherited).
    const l = asked === 'S' && ofPart.S[p].length === 0 && nameOf('S', p) === p ? 'S0' : asked;
    let r: Said | undefined;
    texts.push(requirement(name, 'C', (lit) => { r = relation(ofType, lit, aloneInType); return `require constraint { ${r.text((x) => `x.${inPart(x)}`)} }`; }));
    texts.push(`satisfy ${name} by ${asked === 's1' ? `s1.${nameOf(l, p)}` : `${asked}::${nameOf(asked, p)}`};`);
    promises.push({ name, of: p, holds: r!.holds(of(p)), level: l });
  }
  const systems: Level[] = ['S', 's1', ...(d.chance(0.35) ? ['S0' as const] : [])];
  // Of S0's subject, and so by the names S0 gives.
  const owedOf: Name = (x) => `x.${at('S0')(x)}`;
  const pool = [...ofSystem, 't', 't', ...(hasW ? ['w.m', 'w.m'] : [])];
  numbers = little;
  let owes: Said | undefined;
  let assumes: Said | undefined;
  const top = requirement('Top', 'S0', (lit) => {
    if (d.chance(0.12)) { assumes = relation(ofSystem, lit); forms.add('an assumption of the system'); }
    owes = relation(pool, lit);
    return `${assumes ? `assume constraint { ${assumes.text(owedOf)} }` : ''} require constraint { ${owes.text(owedOf)} }`;
  });

  /* ── the text ── */
  const partIn = (l: Level, p: Part): string => {
    const inside = ofPart[l][p].join(' ');
    if (l === 'S0') return `part ${p} : C${inside === '' ? ';' : ` { ${inside} }`}`;
    if (inside === '' && !(l === 'S' && p === 'c' && renamed === 'c2')) return '';
    const decl = l === 'S' && p === 'c' && renamed === 'c2' ? 'part c2 :>> c' : `part :>> ${nameOf(l, p)}`;
    return `${decl}${inside === '' ? ';' : ` { ${inside} }`}`;
  };
  const bodyOf = (l: Level, more = ''): string => `${partIn(l, 'c')} ${partIn(l, 'd')} ${l === 'S0' ? `${t} ${w}` : ''} ${more} ${body[l].join(' ')}`;
  const ofY = yOfType === undefined ? '' : ` ${yOfType} ${say(y0)}`;
  const types = `${shape === 'port' ? `port def Pt { attribute d : Real${ofY}; }` : ''} ${shape === 'whole' || hasW ? 'attribute def V { attribute m : Real; }' : ''} ${pkg.join(' ')}
    part def C { ${{ plain: `attribute y : Real${ofY};`, port: 'port p : Pt;', whole: 'attribute v : V;' }[shape]} attribute u : Real${uOfType === undefined ? '' : ` ${uOfType} ${say(u0)}`}; ${inC.join(' ')} }`;
  const text = (more = ''): string => `private import NumericalFunctions::*; private import RealFunctions::*; ${types}
    part def S0 { ${bodyOf('S0', more)} }
    part def S :> S0 { ${bodyOf('S')} }
    part s1 : S { ${bodyOf('s1')} }
    ${texts.join('\n    ')}`.replace(/ {2,}(?=\S)/g, ' ').replace(/\n /g, '\n  ');
  // A part of S that assumes what is owed of its own values, each bound to what it is of.
  const bound = namesIn(owes!.holds(same));
  const own: Name = (x) => `x.g${bound.indexOf(x)}`;
  const need = `${text(`part n : N; ${bound.map((x, i) => `bind n.g${i} = ${at('S0')(x)};`).join(' ')}`)}
  part def N { ${bound.map((_, i) => `attribute g${i} : Real;`).join(' ')} }
  requirement Need { subject x : N; assume constraint { ${owes!.text(own).replace(/\blim\d+\b/g, (name) => limits.get(name) ?? name)} } require constraint { x.g0 == x.g0 } } satisfy Need by S::n;`;
  const systemOf = (x: Level): System => ({
    promises: promises.filter((p) => from(p.level).includes(x)).map(({ name, of: part, holds }) => ({ name, of: part, holds })),
    ...(assumes === undefined ? {} : { assumes: assumes.holds(same) }),
    owes: owes!.holds(same),
    stated: stated.filter((s) => s.systems.includes(x)),
    quotients: quotients.filter((q) => q.systems.includes(x)),
  });
  const asked = new Map<string, System>(systems.map((x) => [x, systemOf(x)]));
  return { text: `${text()}\n  ${top} ${systems.map((x) => `satisfy Top by ${x};`).join(' ')}`, need, asked, consumer: new Map(LEVELS.map((x) => [x, systemOf(x)])), forms: [...forms] };
}
