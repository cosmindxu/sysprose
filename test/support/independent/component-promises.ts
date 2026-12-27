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

/** An implementation that keeps every promise (and, with `facts`, what the component asserts and its bound values) and breaks what is owed. */
export function counterexample(c: Promises, facts: boolean, assume = true): Record<string, number> | undefined {
  const grid: number[] = []; for (let q = -16; q <= 40; q++) grid.push(q / 4);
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
  const grid: number[] = []; for (let q = -16; q <= 40; q++) grid.push(q / 4);
  const ys = facts && c.values.y !== undefined ? [c.values.y] : grid;
  const us = !c.vars.includes('u') ? [0] : facts && c.values.u !== undefined ? [c.values.u] : grid;
  for (const y of ys) for (const u of us) { const p = { y, u }; if (c.promises.every((x) => ev(x, p) === true) && (!facts || c.asserts.every((x) => ev(x, p) === true))) return true; }
  return false;
}
