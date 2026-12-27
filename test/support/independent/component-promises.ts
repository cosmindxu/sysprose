/**
 * What components promise against what a system owes, drawn from a seed, with a search for an implementation that keeps every
 * promise and breaks what is owed (quarters from -4 to 10, for each of at most two features).
 *
 * {@link bodies} writes the same question twice: with the component a part of the system, and with the two side by side.
 * Clauses: SysML 7.21.4 (`satisfy`), SysML 7.13.2 (a binding: the two ends are one value), and the operators of the KerML
 * function library.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

type E = { t: 'num'; v: number } | { t: 'var'; n: string } | { t: 'bin'; op: string; l: E; r: E } | { t: 'not'; e: E };
const txt = (e: E, pre: Record<string, string>): string => e.t === 'num' ? (Number.isInteger(e.v) ? `${e.v}.0` : String(e.v)) : e.t === 'var' ? pre[e.n]! : e.t === 'not' ? `(not (${txt(e.e, pre)}))` : `(${txt(e.l, pre)} ${e.op} ${txt(e.r, pre)})`;
const top = (e: E, pre: Record<string, string>): string => { const s = txt(e, pre); return s.startsWith('(') && s.endsWith(')') && e.t === 'bin' ? s.slice(1, -1) : s; };
function ev(e: E, p: Record<string, number>): number | boolean {
  switch (e.t) {
    case 'num': return e.v;
    case 'var': return p[e.n]!;
    case 'not': return !ev(e.e, p);
    case 'bin': {
      const l = ev(e.l, p); const r = ev(e.r, p);
      switch (e.op) {
        case '+': return (l as number) + (r as number); case '-': return (l as number) - (r as number); case '*': return (l as number) * (r as number);
        case '<': return l < r; case '>': return l > r; case '<=': return l <= r; case '>=': return l >= r; case '==': return l === r; case '!=': return l !== r;
        case 'and': return (l as boolean) && (r as boolean); case 'or': return (l as boolean) || (r as boolean); case 'implies': return !(l as boolean) || (r as boolean); case 'xor': return l !== r;
      }
    }
  }
  throw new Error('op');
}

export interface Promises { vars: string[]; owes: E; promises: E[]; asserts: E[]; values: Record<string, number>; assumeSys?: E }
export function drawPromises(seed: number): Promises {
  const d = new Draw(seed);
  const vars = d.chance(0.5) ? ['y'] : ['y', 'u'];
  const lit = (): E => ({ t: 'num', v: d.of([0, 1, 2, 3, 4, 5, 2.5, -1]) });
  const rel = (depth = 1): E => {
    if (depth > 0 && d.chance(0.25)) { const op = d.of(['and', 'or', 'implies', 'not']); return op === 'not' ? { t: 'not', e: rel(depth - 1) } : { t: 'bin', op, l: rel(depth - 1), r: rel(depth - 1) }; }
    const a = d.of(vars); const others = vars.filter((v) => v !== a);
    let l: E = { t: 'var', n: a };
    if (d.chance(0.3)) l = others.length > 0 && d.chance(0.6) ? { t: 'bin', op: d.of(['+', '-']), l, r: { t: 'var', n: others[0]! } } : { t: 'bin', op: d.of(['*', '+']), l, r: { t: 'num', v: d.of([2, 1, 0.5]) } };
    return { t: 'bin', op: d.of(['<', '>', '<=', '>=', '<=', '>=', '==']), l, r: others.length > 0 && d.chance(0.2) ? { t: 'var', n: others[0]! } : lit() };
  };
  const promises = [rel(), ...(d.chance(0.5) ? [rel()] : [])];
  // what is owed: often a weakening or a tightening of a promise by one step, so the answer turns on a boundary
  let owes = rel();
  const p0 = promises[0]!;
  if (d.chance(0.6) && p0.t === 'bin' && p0.r.t === 'num' && ['<', '>', '<=', '>='].includes(p0.op)) owes = { t: 'bin', op: d.of(['<', '>', '<=', '>=', p0.op, p0.op]), l: p0.l, r: { t: 'num', v: p0.r.v + d.of([0, 0, 0.5, -0.5, 1]) } };
  const asserts = d.chance(0.25) ? [rel(0)] : [];
  if (d.chance(0.2)) asserts.push({ t: 'bin', op: '==', l: { t: 'var', n: d.of(vars) }, r: vars.length > 1 && d.chance(0.4) ? { t: 'bin', op: '+', l: { t: 'var', n: vars[0]! }, r: lit() } : lit() });
  const values: Record<string, number> = {};
  if (d.chance(0.15)) values[d.of(vars)] = d.of([1, 2, 3, 4]);
  return { vars, owes, promises, asserts, values, assumeSys: d.chance(0.15) ? rel(0) : undefined };
}

const SYS: Record<string, string> = { y: 't', u: 'v' };
/**
 * The first of {@link bodies} with the component in a general type of the system: the system has it as it is, redefined, or under
 * another name, and each promise is made of the general's part, of the system's own, or of both, which is one promise (7.21.4).
 * Beside it there may be a part e that nothing reads, which promises the same and which the system restates.
 *
 * Half have a usage u of the general and a usage w of the system, and promises made of the part of one (`u.c`), which are of
 * that usage alone, and three in five of those a part within a type and that of a usage of the type: in half of those, every promise is. `asked` is what is held to the contract, by name, each with the promises that are of its part: the system
 * and w, and in two of five the general and u too.
 */
export function inherited(c: Promises, seed: number): { text: string; asked: Map<string, Promises> } {
  const d = new Draw(seed * 15485863 + 3);
  const own = d.of(['', 'part :>> c;', 'part c2 :>> c;']);
  const name = own.includes('c2') ? 'c2' : 'c';
  const [general, system, ofU, ofW] = ['S0::c', `S::${name}`, 'u.c', `w.${name}`];
  const usages = d.chance(0.5);
  // The p of a type A is an S0, and that of a usage k of A is A's: `k.p.c` is of k's alone, and `p.c` in A of both.
  const nested = usages && d.chance(0.6);
  const [ofP, ofK] = ['p.c', 'k.p.c'];
  // All of one usage alone, in half of those: what is said of it is said of nothing else.
  const alone = usages && d.chance(0.5) ? d.of(nested ? [ofU, ofP, ofK] : [ofU, ofU, ofW]) : undefined;
  const by = c.promises.map((): string[] => alone !== undefined ? [alone] : [
    ...(own === '' ? [general] : d.of([[general], [system], [general, system]])),
    ...(usages ? d.of([[], [ofU], [ofW], [ofU, ofW]]) : []),
    ...(nested ? d.of([[], [ofP], [ofK]]) : []),
  ]);
  const both = d.chance(0.4);
  // A value in the component's type is no part of what is promised, and names no other feature.
  const valued = d.chance(0.4);
  const beside = d.chance(0.5) ? ['part e : C;', 'part :>> e;', 'satisfy Sub0 by S0::e;'] : ['', '', ''];
  const of = (...made: string[]): Promises => ({ ...c, promises: c.promises.filter((_, i) => by[i]!.some((x) => made.includes(x))) });
  const asked = new Map<string, Promises>([['S', of(general, system)]]);
  if (usages) asked.set('w', of(general, system, ofW));
  if (both) asked.set('S0', of(general));
  if (both && usages) asked.set('u', of(general, ofU));
  if (both && nested) asked.set('A::p', of(general, ofP)).set('k::p', of(general, ofP, ofK));
  const text = bodies(c).one
    .replace(/part def S \{ (.*?) part c : C; (.*?) \} part s : S;/s, (_, features: string, binds: string) =>
      (both ? `part def S0 { ${features} part c : C; ${beside[0]} ${binds} } part def S :> S0 { ${own} ${beside[1]} }` : `part def S0 { ${features} part c : C; ${beside[0]} } part def S :> S0 { ${own} ${beside[1]} ${binds.replace(/(bind \w+ = )c\./g, `$1${name}.`)} }`)
      + (usages ? ` part u : S0; part w : S;${nested ? ` part def A { part p : S0; ${c.promises.map((_, i) => (by[i]!.includes(ofP) ? `satisfy Sub${i} by ${ofP};` : '')).join(' ')} } part k : A;` : ''}` : ' part s : S;'))
    .replace(/satisfy Sub(\d) by S::c;/g, (_, i: string) => by[Number(i)]!.filter((x) => x !== ofP).map((x) => `satisfy Sub${i} by ${x};`).join(' '))
    .replace('requirement Top { subject s : S;', `requirement Top { subject s : ${both ? 'S0' : 'S'};`)
    .replace('satisfy Top by S;', [...asked.keys()].map((x) => `satisfy Top by ${x === 'k::p' ? 'k.p' : x};`).join(' '))
    .concat(` ${beside[2]}`)
    .replace(/(?<=^part def C \{.*?)attribute (\w) : Real;/g, (all, y: string) => (valued ? `attribute ${y} : Real${d.of([' = 0.5', ' default = 4.0'])};` : all));
  return { text, asked };
}
export function bodies(c: Promises): { one: string; two: string } {
  const comp = c.vars.map((v) => `attribute ${v} : Real${c.values[v] !== undefined ? ` = ${c.values[v]}.0` : ''};`).join(' ') + ' ' + c.asserts.map((a) => `assert constraint { ${top(a, { y: 'y', u: 'u' })} }`).join(' ');
  const sys = c.vars.map((v) => `attribute ${SYS[v]} : Real;`).join(' ');
  const binds = c.vars.map((v) => `bind ${SYS[v]} = c.${v};`).join(' ');
  const sPre = { y: 's.t', u: 's.v' }; const cPre = { y: 'c.y', u: 'c.u' };
  const subs = c.promises.map((p, i) => `requirement Sub${i} { subject c : C; require constraint { ${top(p, cPre)} } }`).join(' ');
  const one = `part def C { ${comp} } part def S { ${sys} part c : C; ${binds} } part s : S;
    requirement Top { subject s : S; ${c.assumeSys ? `assume constraint { ${top(c.assumeSys, sPre)} }` : ''} require constraint { ${top(c.owes, sPre)} } } ${subs} satisfy Top by S; ${c.promises.map((_, i) => `satisfy Sub${i} by S::c;`).join(' ')}`;
  const two = `part def C { ${comp} } part def D { ${sys} } part cc : C; part s : D; ${c.vars.map((v) => `bind s.${SYS[v]} = cc.${v};`).join(' ')}
    ${subs} requirement Need { subject s : D; assume constraint { ${top(c.owes, sPre)} } require constraint { s.t == s.t } } ${c.promises.map((_, i) => `satisfy Sub${i} by cc;`).join(' ')} satisfy Need by s;`;
  return { one, two };
}

/** Far enough out that a value can be past every bound on the other and on their sum and difference. */
const QUARTERS = Array.from({ length: 161 }, (_, i) => (i - 80) / 4);

/** An implementation that keeps every promise (and, with `facts`, what the component asserts and its bound values) and breaks what is owed. */
export function counterexample(c: Promises, facts: boolean, assume = true): Record<string, number> | undefined {
  const grid = QUARTERS;
  const ys = facts && c.values.y !== undefined ? [c.values.y] : grid;
  const us = !c.vars.includes('u') ? [0] : facts && c.values.u !== undefined ? [c.values.u] : grid;
  for (const y of ys) for (const u of us) {
    const p = { y, u };
    if (!c.promises.every((x) => ev(x, p) === true)) continue;
    if (facts && !c.asserts.every((x) => ev(x, p) === true)) continue;
    if (assume && c.assumeSys && ev(c.assumeSys, p) !== true) continue;
    if (ev(c.owes, p) === false) return p;
  }
  return undefined;
}
/** Can the promises be kept at all? */
export function admissible(c: Promises, facts: boolean): boolean {
  const grid = QUARTERS;
  const ys = facts && c.values.y !== undefined ? [c.values.y] : grid;
  const us = !c.vars.includes('u') ? [0] : facts && c.values.u !== undefined ? [c.values.u] : grid;
  for (const y of ys) for (const u of us) { const p = { y, u }; if (c.promises.every((x) => ev(x, p) === true) && (!facts || c.asserts.every((x) => ev(x, p) === true))) return true; }
  return false;
}

/* What a system states beside: how a value is computed, what is asserted, and a part named by what its type redefines away. */

/** A point: the a and y of c, the y of d, and the t and v of the system. */
type Point = { a: number; y: number; dy: number; t: number; v: number };
type Holds = (p: Point) => boolean;
interface Relation { text: (of: { y: string; a: string; dy: string; t: string; v: string }) => string; holds: Holds }

/** What holds of one thing asked, and what of it may be used. */
export interface Stated {
  promises: { of: 'c' | 'd'; holds: Holds; name: string }[];
  /** What c and d assert of themselves (SysML 7.19.2: an asserted constraint holds of every instance). */
  asserts: { of: 'c' | 'd'; holds: Holds }[];
  /** What the system asserts. The values are {@link computed}: a feature value is a binding (KerML 7.4.11). */
  system: Holds[];
  /** Is t given by a `default` alone? An heir may give it another value (KerML 7.4.11), and then nothing is said of it. */
  loose: boolean;
  /** The a of c, from its y, by a value or by an assert of c; and t, from the parts. */
  computed: { a?: (y: number) => number; byAssert: boolean; t: (p: Point) => number };
  owes: Holds;
}
const HALVES = [0, 1, 2, 3, 4, 5, 2.5, 1.5];
/**
 * One component question with derived values, asserts and names that are gone, and what is so of each system asked. `asked` is by
 * name; `gone` says that a promise is made of a part by a name its type does not have (KerML 7.3.4.5: a redefined feature is not
 * inherited), so that what it is of cannot be told, and `need` is the text with a consumer beside c, in place of what is owed.
 */
/**
 * The number of a requirement as a limit of it, in one of the ways to give one: its own, by default, given by the usage of a definition or
 * by the definition, worked out from another, or a constant of the package. Each is a value written with `=` (KerML 7.4.11) of what
 * the requirement or the package has, and so says what the number says: the model is another text and the same question.
 */
export function withLimits(text: string, seed: number): string {
  const d = new Draw(seed * 86028121 + 5);
  if (!d.chance(0.4)) return text;
  return text.replace(/requirement (\w+) \{ (subject \w+ : \w+;) ([^}]*?)(\d+\.\d+)( \} [^}]*\}|\s*\}) \}/g, (all, name: string, subject: string, before: string, n: string, after: string) => {
    const [own, usage] = [(value: string): string => `requirement ${name} { ${subject} ${value} ${before}lim${after} }`, (has: string, gives: string): string => `requirement def ${name}D { ${subject} ${has} ${before}lim${after} } requirement ${name} : ${name}D { ${gives} }`];
    switch (d.upTo(8)) {
      case 0: return own(`attribute lim : Real = ${n};`);
      case 1: return own(`attribute lim : Real default = ${n};`);
      case 2: return own(`attribute half : Real = ${Number(n) / 2}; attribute lim : Real = 2.0 * half;`);
      case 3: return usage('attribute lim : Real;', `attribute :>> lim = ${n};`);
      case 4: return usage(`attribute lim : Real = ${n};`, '');
      case 5: return usage('attribute lim : Real default = 9.0;', `attribute :>> lim = ${n};`);
      case 6: return `attribute lim${name} : Real = ${n}; requirement ${name} { ${subject} ${before}lim${name}${after} }`;
      default: return all;
    }
  });
}
export function drawStated(seed: number): { text: string; need: string; asked: Map<string, Stated>; needOf: (name: string) => Stated; gone: boolean } {
  const d = new Draw(seed * 32452843 + 11);
  const lit = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
  const rel = (of: 'y' | 'a' | 'dy' | 't' | 'v', ops = ['>=', '<=', '>', '<', '>=', '>=']): Relation => {
    const [op, n] = [d.of(ops), d.of(HALVES)];
    return { text: (names) => `${names[of]} ${op} ${lit(n)}`, holds: (p) => (op === '>=' ? p[of] >= n : op === '<=' ? p[of] <= n : op === '>' ? p[of] > n : p[of] < n) };
  };
  const inC = { y: 'y', a: 'a', dy: 'y', t: '', v: '' };
  const byC = { y: 'c.y', a: 'c.a', dy: 'c.y', t: '', v: '' };
  // The component, and what its y is computed from. d has it too, and what d says of its own a is not asked.
  const how = d.of(['', '', '= a + 1.0', '= 2.0 * a', 'assert']);
  const hasA = how !== '';
  const ofA: Holds = (p) => p.y === p.a + 1;
  const own = d.chance(0.35) ? rel('y') : undefined;
  const component = `part def C { ${hasA ? 'attribute a : Real; ' : ''}attribute y : Real${how.startsWith('=') ? ` ${how}` : ''};${how === 'assert' ? ' assert constraint { y == a + 1.0 }' : ''}${own ? ` assert constraint { ${own.text(inC)} }` : ''} }`;
  // The system: S0 has the parts, and S is one, with c as it is, restated or under another name.
  const redefined = d.of(['', '', 'part :>> c;', 'part c2 :>> c;', 'part c2 :>> c;']);
  const c = redefined.includes('c2') ? 'c2' : 'c';
  const inS = d.chance(0.4);
  const at = inS ? c : 'c';
  const k = d.of([1.5, 2]);
  const [sum, sumOf] = d.of<[string, (p: Point) => number]>([
    [`${at}.y + d.y`, (p) => p.y + p.dy], [`${at}.y + d.y`, (p) => p.y + p.dy], [`2.0 * ${at}.y`, (p) => 2 * p.y], [`${at}.y + k`, (p) => p.y + k], [`${at}.y - d.y`, (p) => p.y - p.dy], [`${at}.y`, (p) => p.y],
  ]);
  const given = d.of(['value', 'value', 'value', 'default', 'assert', 'bind']);
  const as = given === 'bind' && sum !== `${at}.y` ? 'assert' : given;
  const feature = inS && as !== 'assert' && as !== 'bind' ? `attribute :>> t ${as === 'default' ? 'default ' : ''}= ${sum};` : as === 'assert' ? `assert constraint { t == ${sum} }` : as === 'bind' ? `bind t = ${sum};` : '';
  const t0 = !inS && (as === 'value' || as === 'default') ? `attribute t : Real ${as === 'default' ? 'default ' : ''}= ${sum};` : `attribute t : Real; ${inS ? '' : feature}`;
  const twice = d.chance(0.4);
  const mine = d.chance(0.25) ? rel(twice && d.chance(0.5) ? 'v' : 't') : undefined;
  const inSystem = { y: '', a: '', dy: '', t: 't', v: 'v' };
  const owed = rel(twice && d.chance(0.6) ? 'v' : 't');
  const ofS = { y: '', a: '', dy: '', t: 's.t', v: 's.v' };
  const s0 = `part def S0 { part c : C; part d : C; attribute k : Real = ${lit(k)}; ${t0} ${twice ? 'attribute v : Real = 2.0 * t;' : ''} ${mine ? `assert constraint { ${mine.text(inSystem)} }` : ''}`;
  const s = `part def S :> S0 { ${redefined} ${inS ? feature : ''}`;
  // The promises, each of a part of S0 or of S; or of one by the name S does not have.
  const promises: { of: 'c' | 'd'; r: Relation; by: string; lost: boolean }[] = [];
  let gone = false;
  const promise = (of: 'c' | 'd'): void => {
    const lost = of === 'c' && c === 'c2' && d.chance(0.2);
    gone ||= lost;
    const r = rel(of === 'd' ? 'dy' : hasA && d.chance(0.5) ? 'a' : 'y');
    promises.push({ of, r, lost, by: lost ? 'S::c' : d.chance(0.4) || (of === 'd' && redefined === '') ? `S0::${of}` : of === 'd' ? 'S0::d' : redefined === '' ? 'S0::c' : `S::${c}` });
  };
  if (d.chance(0.85)) promise('c');
  if (d.chance(0.8)) promise('d');
  if (promises.length === 0 || d.chance(0.2)) promise(d.of(['c', 'd']));
  const subs = promises.map((p, i) => `requirement Sub${i} { subject c : C; require constraint { ${p.r.text(byC)} } } satisfy Sub${i} by ${p.by};`).join(' ');
  const statedOf = (name: string): Stated => {
    const general = name === 'S0';
    return {
      promises: promises.map((p, i) => ({ ...p, i })).filter((p) => !p.lost && (!general || p.by.startsWith('S0'))).map((p) => ({ of: p.of, holds: p.r.holds, name: `Sub${p.i}` })),
      asserts: [...(how === 'assert' ? [{ of: 'c' as const, holds: ofA }] : []), ...(own ? [{ of: 'c' as const, holds: own.holds }, { of: 'd' as const, holds: (p: Point) => own.holds({ ...p, y: p.dy }) }] : [])],
      system: mine ? [mine.holds] : [],
      loose: as === 'default',
      computed: { ...(hasA ? { a: (y: number) => (how === '= 2.0 * a' ? y / 2 : y - 1) } : {}), byAssert: how === 'assert', t: sumOf },
      owes: owed.holds,
    };
  };
  const both = !inS && d.chance(0.4);
  const names = ['S', 'w', ...(both ? ['S0'] : [])];
  const text = `${component} ${s0} } ${s} } part w : S; requirement Top { subject s : S0; require constraint { ${owed.text(ofS)} } } ${names.map((x) => `satisfy Top by ${x};`).join(' ')} ${subs}`;
  const need = `${component} part def N { attribute p : Real; attribute q : Real; } ${s0} part n : N; bind n.p = t; ${twice ? 'bind n.q = v;' : ''} } ${s} } requirement Need { subject n : N; assume constraint { ${owed.text({ ...ofS, t: 'n.p', v: 'n.q' })} } require constraint { n.p == n.p } } satisfy Need by S::n; ${subs}`;
  return { text: withLimits(text, seed), need: withLimits(need.replace('satisfy Need by S::n;', inS ? 'satisfy Need by S::n;' : `satisfy Need by ${both ? 'S0::n' : 'S::n'};`), seed), asked: new Map(names.map((x) => [x, statedOf(x)])), needOf: statedOf, gone };
}

/** A point of the grid that keeps what `held` picks and, with `broken`, breaks what is owed. */
export function pointOf(c: Stated, held: { promises?: (p: Stated['promises'][number]) => boolean; asserts?: (of: 'c' | 'd') => boolean; byDefault?: boolean; broken: boolean }): Point | undefined {
  const asserts = c.asserts.filter((a) => held.asserts?.(a.of) ?? true);
  // What is said of the parts reads nothing of the system's values, and the other way about.
  const ofParts = [...c.promises.filter((p) => held.promises?.(p) ?? true).map((p) => p.holds), ...asserts.map((a) => a.holds)];
  const ofSystem = [...c.system, ...(held.broken ? [(p: Point) => !c.owes(p)] : [])];
  // Eighths, since v is twice t; and wider than any bound on the other part or on the sum asks for.
  const grid = (from: number, to: number, step: number): number[] => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
  const [ys, dys, as, ts] = [grid(-12, 16, 1 / 8), grid(-12, 16, 1 / 4), grid(-4, 10, 1 / 4), grid(-4, 12, 1 / 8)];
  // a from y where something joins the two, and any where nothing does.
  const from = c.computed.a !== undefined && (!c.computed.byAssert || asserts.some((a) => a.of === 'c')) ? c.computed.a : undefined;
  const p: Point = { a: 0, y: 0, dy: 0, t: 0, v: 0 };
  const free = c.loose && held.byDefault !== true;
  const whole = (t: number): boolean => { p.t = t; p.v = 2 * t; return ofSystem.every((h) => h(p)); };
  if (free && !ts.some(whole)) return undefined;
  for (p.y of ys) for (p.dy of dys) {
    if (!free && !whole(c.computed.t(p))) continue;
    for (p.a of from !== undefined ? [from(p.y)] : c.computed.a !== undefined ? as : [0]) if (ofParts.every((h) => h(p))) return { ...p };
  }
  return undefined;
}
