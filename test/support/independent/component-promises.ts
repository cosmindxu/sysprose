/**
 * What components promise against what a system owes, drawn from a seed, and whether there is an implementation that keeps every
 * promise and breaks what is owed: worked out by ./system-formulas over all real values, and not looked for on a grid.
 *
 * {@link bodies} writes the same question twice: with the component a part of the system, and with the two side by side.
 * Clauses: SysML 7.21.4 (`satisfy`), SysML 7.13.2 (a binding: the two ends are one value), and the operators of the KerML
 * function library.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import { all, any, is, not, num, plus, pointAt, val, type Formula, type Op, type Sum } from './system-formulas';

type E = { t: 'num'; v: number } | { t: 'var'; n: string } | { t: 'bin'; op: string; l: E; r: E } | { t: 'not'; e: E };
const txt = (e: E, pre: Record<string, string>): string => e.t === 'num' ? (Number.isInteger(e.v) ? `${e.v}.0` : String(e.v)) : e.t === 'var' ? pre[e.n]! : e.t === 'not' ? `(not (${txt(e.e, pre)}))` : `(${txt(e.l, pre)} ${e.op} ${txt(e.r, pre)})`;
const top = (e: E, pre: Record<string, string>): string => { const s = txt(e, pre); return s.startsWith('(') && s.endsWith(')') && e.t === 'bin' ? s.slice(1, -1) : s; };
/** A side of a comparison: a value, a number, their sum, or a value so many times. */
function sumOf(e: E): Sum {
  if (e.t === 'num') return num(e.v);
  if (e.t === 'var') return val(e.n);
  if (e.t === 'bin' && (e.op === '+' || e.op === '-')) return plus(sumOf(e.l), sumOf(e.r), e.op === '+' ? 1 : -1);
  if (e.t === 'bin' && e.op === '*' && e.r.t === 'num') return plus(num(0), sumOf(e.l), e.r.v);
  throw new Error('no sum');
}
const formulaOf = (e: E): Formula => {
  if (e.t === 'not') return not(formulaOf(e.e));
  if (e.t !== 'bin') throw new Error('no formula');
  if (e.op === 'and') return all(formulaOf(e.l), formulaOf(e.r));
  if (e.op === 'or') return any(formulaOf(e.l), formulaOf(e.r));
  if (e.op === 'implies') return any(not(formulaOf(e.l)), formulaOf(e.r));
  return is(sumOf(e.l), e.op as Op, sumOf(e.r));
};

export interface Promises { vars: string[]; owes: E; promises: E[]; /** The requirement each promise is of. */ names: string[]; asserts: E[]; /** A binding or a flow between the features of the component itself, which are one value then, and how it is written. */ joined?: string; values: Record<string, number>; assumeSys?: E }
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
  const assumeSys = d.chance(0.15) ? rel(0) : undefined;
  // Drawn last, so that the rest of a seed is what it was: joined, or asserted to be alike or apart by a step.
  const joined = vars.length > 1 && d.chance(0.35) ? d.of(['bind u = y;', 'bind y = u;', 'flow from y to u;', undefined]) : undefined;
  if (vars.length > 1 && joined === undefined && d.chance(0.12)) asserts.push({ t: 'bin', op: '==', l: { t: 'var', n: 'u' }, r: d.chance(0.6) ? { t: 'var', n: 'y' } : { t: 'bin', op: '+', l: { t: 'var', n: 'y' }, r: { t: 'num', v: 1 } } });
  return { vars, owes, promises, names: promises.map((_, i) => `Sub${i}`), asserts, ...(joined === undefined ? {} : { joined }), values, assumeSys };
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
  const isOf = (made: string[], i: number): boolean => by[i]!.some((x) => made.includes(x));
  const of = (...made: string[]): Promises => ({ ...c, promises: c.promises.filter((_, i) => isOf(made, i)), names: c.names.filter((_, i) => isOf(made, i)) });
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
    .replace(/^part def C \{.*?(?= part def S)/s, (component) => component.replace(/attribute (\w) : Real;/g, (all, y: string) => (valued ? `attribute ${y} : Real${d.of([' = 0.5', ' default = 4.0'])};` : all)));
  return { text, asked };
}
export function bodies(c: Promises): { one: string; two: string } {
  const comp = c.vars.map((v) => `attribute ${v} : Real${c.values[v] !== undefined ? ` = ${c.values[v]}.0` : ''};`).join(' ') + ' ' + c.asserts.map((a) => `assert constraint { ${top(a, { y: 'y', u: 'u' })} }`).join(' ') + (c.joined === undefined ? '' : ` ${c.joined}`);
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

/** What holds of every implementation that keeps the promises, and with `facts` what the component asserts and its bound values. */
const keptBy = (c: Promises, facts: boolean): Formula[] => [
  ...c.promises.map(formulaOf),
  ...(c.joined === undefined ? [] : [is(val('y'), '==', val('u'))]),
  ...(facts ? [...c.asserts.map(formulaOf), ...Object.entries(c.values).map(([x, v]) => is(val(x), '==', num(v)))] : []),
];
/** An implementation that keeps every promise (and, with `facts`, what the component asserts and its bound values) and breaks what is owed. */
export function counterexample(c: Promises, facts: boolean, assume = true): Record<string, number> | undefined {
  const p = pointAt([...keptBy(c, facts), ...(assume && c.assumeSys ? [formulaOf(c.assumeSys)] : []), not(formulaOf(c.owes))]);
  return p && { y: 0, u: 0, ...p };
}
/** Does something the component asserts read two of its features? A number it states for one of them is a parameter of that then. */
export const relatesTwo = (c: Promises): boolean => c.asserts.some((a) => ['y', 'u'].every((v) => JSON.stringify(a).includes(`"n":"${v}"`)));
/** Can the promises be kept at all? */
export const admissible = (c: Promises, facts: boolean): boolean => pointAt(keptBy(c, facts)) !== undefined;

/* What a system states beside: how a value is computed, what is asserted, and a part named by what its type redefines away. */

/** The a and y of c, the y of d, and the t and v of the system. */
type Name = 'y' | 'a' | 'dy' | 't' | 'v';
type Point = Record<Name, number>;
interface Relation { text: (of: Record<Name, string>) => string; of: Name; op: Op; than: number }
const said = (r: Relation, of: Name = r.of): Formula => is(val(of), r.op, num(r.than));

/** What holds of one thing asked, and what of it may be used. */
export interface Stated {
  promises: { of: 'c' | 'd'; holds: Formula; name: string }[];
  /** What c and d assert of themselves (SysML 7.19.2: an asserted constraint holds of every instance). */
  asserts: { of: 'c' | 'd'; holds: Formula }[];
  /** What the system asserts. The values are {@link computed}: a feature value is a binding (KerML 7.4.11). */
  system: Formula[];
  /** Is t given by a `default` alone? An heir may give it another value (KerML 7.4.11), and then nothing is said of it. */
  loose: boolean;
  /** How the y of c is had from its a, by a value (or by an assert, which is among these); and t from the parts. */
  computed: { y?: Formula; t: Sum };
  owes: Formula;
  /** What is asserted by a function the tool is not to know, `abs(y) <= 1.0`. It holds all the same. */
  unread: Formula[];
}
const HALVES = [0, 1, 2, 3, 4, 5, 2.5, 1.5];
/**
 * One component question with derived values, asserts and names that are gone, and what is so of each system asked. `asked` is by
 * name; `gone` says that a promise is made of a part by a name its type does not have (KerML 7.3.4.5: a redefined feature is not
 * inherited), so that what it is of cannot be told, and `need` is the text with a consumer beside c, in place of what is owed.
 *
 * With `more`, one thing is asserted in a way that is easily overlooked: by a function, by the name of a constraint of a part
 * (`assert c.ok;`), or by a plain constraint in the place of an asserted one, which is that one (KerML 7.3.4.5) and so asserted.
 *
 * With `specials`, a type or a single part that is an S says more of its own things, and may contradict itself. That says nothing of S,
 * of S0 or of w: not every S is one of these.
 */
export function drawStated(seed: number, more = false, specials = false): { text: string; need: string; asked: Map<string, Stated>; needOf: (name: string) => Stated; gone: boolean } {
  const d = new Draw(seed * 32452843 + 11);
  const lit = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));
  const rel = (of: Name, ops: Op[] = ['>=', '<=', '>', '<', '>=', '>=']): Relation => {
    const [op, n] = [d.of(ops), d.of(HALVES)];
    return { text: (names) => `${names[of]} ${op} ${lit(n)}`, of, op, than: n };
  };
  const inC = { y: 'y', a: 'a', dy: 'y', t: '', v: '' };
  const byC = { y: 'c.y', a: 'c.a', dy: 'c.y', t: '', v: '' };
  // The component, and what its y is computed from. d has it too, and what d says of its own a is not asked.
  const how = d.of(['', '', '= a + 1.0', '= 2.0 * a', 'assert']);
  const hasA = how !== '';
  const ofA = is(val('y'), '==', how === '= 2.0 * a' ? val('a', 2) : plus(val('a'), num(1)));
  const own = d.chance(0.35) ? rel('y') : undefined;
  // Drawn apart, so that the rest of a seed is what it was.
  const e = new Draw(seed * 15485863 + 29);
  const way = more ? e.of(['function', 'function', 'named', 'in its place']) : '';
  const [far, at0] = [e.of([0, 1, 2, 3, 5]), e.of<Name>(['y', 'y', hasA ? 'a' : 'y', 't'])];
  const abs = (x: string): string => `assert constraint { NumericalFunctions::abs(${x}) <= ${lit(far)} }`;
  const within = (x: Name): Formula[] => [is(val(x), '<=', num(far)), is(val(x), '>=', num(-far))];
  const low = is(val('y'), '<=', num(far));
  const inType = way === 'function' && at0 !== 't' ? abs(at0) : way === 'named' ? `constraint ok { y <= ${lit(far)} }` : way === 'in its place' ? 'assert constraint lim { y <= 9.0 }' : '';
  const ofC = way === 'in its place' ? ` { constraint :>> lim { y <= ${lit(far)} } }` : ';';
  const inS0 = way === 'function' && at0 === 't' ? abs('t') : way === 'named' ? 'assert c.ok;' : '';
  const component = `part def C { ${specials ? 'attribute m9 : Real; attribute u9 : Real = 3.0; ' : ''}${hasA ? 'attribute a : Real; ' : ''}attribute y : Real${how.startsWith('=') ? ` ${how}` : ''};${how === 'assert' ? ' assert constraint { y == a + 1.0 }' : ''}${own ? ` assert constraint { ${own.text(inC)} }` : ''} ${inType} }`;
  // The system: S0 has the parts, and S is one, with c as it is, restated or under another name.
  const redefined = d.of(['', '', 'part :>> c;', 'part c2 :>> c;', 'part c2 :>> c;']);
  const c = redefined.includes('c2') ? 'c2' : 'c';
  const inS = d.chance(0.4);
  const at = inS ? c : 'c';
  const k = d.of([1.5, 2]);
  const [sum, total] = d.of<[string, Sum]>([
    [`${at}.y + d.y`, plus(val('y'), val('dy'))], [`${at}.y + d.y`, plus(val('y'), val('dy'))], [`2.0 * ${at}.y`, val('y', 2)], [`${at}.y + k`, plus(val('y'), num(k))], [`${at}.y - d.y`, plus(val('y'), val('dy'), -1)], [`${at}.y`, val('y')],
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
  const s0 = `part def S0 { part c : C${ofC} part d : C; ${inS0} attribute k : Real = ${lit(k)}; ${t0} ${twice ? 'attribute v : Real = 2.0 * t;' : ''} ${mine ? `assert constraint { ${mine.text(inSystem)} }` : ''}`;
  // With specials c has features of its own in S, a number nothing asks for and y again: what binds them names what is written in S.
  const again = specials ? redefined.replace(';', ` { attribute :>> m9 = 4.0; ${how.startsWith('=') ? '' : 'attribute :>> y;'} }`) : redefined;
  const s = `part def S :> S0 { ${again} ${inS ? feature : ''}`;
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
  const subs = promises.map((p, i) => `requirement Sub${i} { subject c : C; require constraint { ${p.r.text(byC)} } } satisfy Sub${i} by ${p.by};`).join(' ')
    // Kept by every c, and owed: so the question reads the number a special may contradict.
    + (specials ? ' requirement Sub9 { subject c : C; require constraint { c.m9 <= 90.0 } } satisfy Sub9 by S0::c;' : '');
  const statedOf = (name: string): Stated => {
    const general = name === 'S0';
    return {
      promises: promises.map((p, i) => ({ ...p, i })).filter((p) => !p.lost && (!general || p.by.startsWith('S0'))).map((p) => ({ of: p.of, holds: said(p.r), name: `Sub${p.i}` })),
      asserts: [...(how === 'assert' ? [{ of: 'c' as const, holds: ofA }] : []), ...(own ? [{ of: 'c' as const, holds: said(own) }, { of: 'd' as const, holds: said(own, 'dy') }] : []), ...(way === 'named' || way === 'in its place' ? [{ of: 'c' as const, holds: low }] : []), ...(way === 'in its place' ? [{ of: 'd' as const, holds: is(val('dy'), '<=', num(9)) }] : [])],
      system: mine ? [said(mine)] : [],
      loose: as === 'default',
      computed: { ...(how.startsWith('=') ? { y: ofA } : {}), t: total },
      owes: said(owed),
      unread: way !== 'function' ? [] : at0 === 'y' ? [...within('y'), ...within('dy')] : within(at0),
    };
  };
  const both = !inS && d.chance(0.4);
  const own9 = new Draw(seed * 49979687 + 7);
  const says = (x: string): string => [...new Set(Array.from({ length: 1 + own9.upTo(3) }, () => own9.of([
    `bind d.y = ${x}.y;`, `bind d.u9 = ${x}.m9;`, `bind d.y = ${x}.m9;`, `bind d.u9 = ${x}.m9;`, `assert constraint { ${x}.y >= 40.0 }`, `assert constraint { d.y <= -40.0 }`, 'assert constraint { t <= -50.0 }', `assert constraint { ${x}.y == d.y + 1.0 }`,
  ])))].join(' ');
  const others = !specials ? '' : Array.from({ length: 1 + own9.upTo(2) }, (_, i) => own9.of([
    `part def T${i} :> S { ${says(c)} }`, `part def T${i} :> S { ${says(c)} } part x${i} : T${i};`, `part x${i} : S { ${says(c)} }`, `part def T${i} :> S0 { ${says('c')} }`, `part def T${i} { part p : S { ${says(c)} } }`,
  ])).join(' ');
  const names = ['S', 'w', ...(both ? ['S0'] : [])];
  const text = `${component} ${s0} } ${s} } ${others} part w : S; requirement ${specials ? 'def TopD' : 'Top'} { subject s : S0; require constraint { ${owed.text(ofS)} } ${specials ? 'require constraint { s.c.m9 <= 100.0 }' : ''} } ${specials ? 'requirement Top : TopD; ' : ''}${names.map((x) => `satisfy Top by ${x};`).join(' ')} ${subs}`;
  const need = `${component} part def N { attribute p : Real; attribute q : Real; } ${s0} part n : N; bind n.p = t; ${twice ? 'bind n.q = v;' : ''} } ${s} } ${others} requirement Need { subject n : N; assume constraint { ${owed.text({ ...ofS, t: 'n.p', v: 'n.q' })} } require constraint { n.p == n.p } } satisfy Need by S::n; ${subs}`;
  return { text, need: need.replace('satisfy Need by S::n;', inS ? 'satisfy Need by S::n;' : `satisfy Need by ${both ? 'S0::n' : 'S::n'};`), asked: new Map(names.map((x) => [x, statedOf(x)])), needOf: statedOf, gone };
}

/** A point that keeps what `held` picks and, with `broken`, breaks what is owed. */
export function pointOf(c: Stated, held: { promises?: (p: Stated['promises'][number]) => boolean; asserts?: (of: 'c' | 'd') => boolean; byDefault?: boolean; broken: boolean; withoutUnread?: boolean }): Point | undefined {
  const p = pointAt([
    ...c.promises.filter((x) => held.promises?.(x) ?? true).map((x) => x.holds),
    ...c.asserts.filter((x) => held.asserts?.(x.of) ?? true).map((x) => x.holds),
    ...(c.computed.y === undefined ? [] : [c.computed.y]),
    ...c.system,
    ...(held.withoutUnread === true ? [] : c.unread),
    is(val('v'), '==', val('t', 2)),
    // A default may be given anew, and then nothing is said of it.
    ...(c.loose && held.byDefault !== true ? [] : [is(val('t'), '==', c.computed.t)]),
    ...(held.broken ? [not(c.owes)] : []),
  ]);
  return p && { a: 0, y: 0, dy: 0, t: 0, v: 0, ...p };
}
