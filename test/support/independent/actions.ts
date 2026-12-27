/**
 * Structured actions drawn from a seed, each with the end its text gives it.
 *
 * Reads: assignments in the order of their successions, `if`, `while`, `loop ... until`, `for` over a range or a list, nested
 * actions, `decide` with `merge`, `fork` with `join`. Written from SysML 7.17 and `ControlPerformances.kerml`: the condition
 * of a `while` is tested before each pass and that of an `until` after each. The branches of a fork are drawn so that their
 * order makes no difference: one writes `x` alone, the other `g` alone.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

type S =
  | { k: 'log'; d: number } | { k: 'gadd'; d: number } | { k: 'gset'; d: number } | { k: 'logi' } | { k: 'logg' }
  | { k: 'if'; arms: { c: C; b: S[] }[]; els?: S[]; name?: string }
  | { k: 'while'; c: C; b: S[]; until?: C; name?: string }
  | { k: 'loop'; b: S[]; until: C; name?: string }
  | { k: 'for'; from: number; to: number | 'g'; list?: number[]; b: S[]; name?: string; v: string }
  | { k: 'act'; b: S[]; name: string }
  | { k: 'decide'; c: C; p: S[]; q: S[]; id: number }
  | { k: 'fork'; p: S[]; q: S[]; id: number };
type C = { k: 'g'; op: string; n: number } | { k: 'x'; r: number } | { k: 'and' | 'or'; a: C; b: C } | { k: 'not'; a: C };
interface Env { x: number; g: number; vars: Map<string, number>; steps: number }

const cText = (c: C): string => (c.k === 'g' ? `g ${c.op} ${c.n}` : c.k === 'x' ? `x % 2 == ${c.r}` : c.k === 'not' ? `not (${cText(c.a)})` : `(${cText(c.a)}) ${c.k} (${cText(c.b)})`);
const cEval = (c: C, e: Env): boolean => (c.k === 'g' ? (c.op === '==' ? e.g === c.n : c.op === '!=' ? e.g !== c.n : c.op === '<' ? e.g < c.n : c.op === '>=' ? e.g >= c.n : e.g > c.n) : c.k === 'x' ? e.x % 2 === c.r : c.k === 'not' ? !cEval(c.a, e) : c.k === 'and' ? cEval(c.a, e) && cEval(c.b, e) : cEval(c.a, e) || cEval(c.b, e));

function seqText(b: S[], top: boolean): string { return b.map((s, i) => `${i === 0 && !top ? '' : 'then '}${sText(s)}`).join(' '); }
function sText(s: S): string {
  switch (s.k) {
    case 'log': return `assign x := (x * 7 + ${s.d}) % 9973;`;
    case 'logi': return `assign x := (x * 7 + i) % 9973;`;
    case 'logg': return `assign x := (x * 7 + g) % 9973;`;
    case 'gadd': return `assign g := g + ${s.d};`;
    case 'gset': return `assign g := ${s.d};`;
    case 'if': return `${s.name ? `action ${s.name} ` : ''}if ${s.arms.map((a) => `${cText(a.c)} { ${seqText(a.b, false)} }`).join(' else if ')}${s.els ? ` else { ${seqText(s.els, false)} }` : ''}`;
    case 'while': return `${s.name ? `action ${s.name} ` : ''}while ${cText(s.c)} { ${seqText(s.b, false)} }${s.until ? ` until ${cText(s.until)};` : ''}`;
    case 'loop': return `${s.name ? `action ${s.name} ` : ''}loop { ${seqText(s.b, false)} } until ${cText(s.until)};`;
    case 'for': return `${s.name ? `action ${s.name} ` : ''}for ${s.v} in ${s.list ? `(${s.list.join(', ')})` : `${s.from}..${s.to}`} { ${seqText(s.b, false)} }`;
    case 'act': return `action ${s.name} { first start; ${seqText(s.b, true)} then done; }`;
    case 'decide': return `decide d${s.id}; if ${cText(s.c)} then p${s.id}; else q${s.id}; action p${s.id} { first start; ${seqText(s.p, true)} then done; } action q${s.id} { first start; ${seqText(s.q, true)} then done; } first p${s.id} then m${s.id}; first q${s.id} then m${s.id}; merge m${s.id};`;
    case 'fork': return `fork f${s.id}; then p${s.id}; then q${s.id}; action p${s.id} { first start; ${seqText(s.p, true)} then done; } action q${s.id} { first start; ${seqText(s.q, true)} then done; } first p${s.id} then j${s.id}; first q${s.id} then j${s.id}; join j${s.id};`;
  }
}
class Diverge extends Error {}
function run(b: S[], e: Env): void { for (const s of b) exec(s, e); }
function exec(s: S, e: Env): void {
  if (++e.steps > 5000) throw new Diverge();
  switch (s.k) {
    case 'log': e.x = (e.x * 7 + s.d) % 9973; return;
    case 'logi': e.x = (e.x * 7 + e.vars.get('i')!) % 9973; return;
    case 'logg': e.x = (e.x * 7 + e.g) % 9973; return;
    case 'gadd': e.g += s.d; return;
    case 'gset': e.g = s.d; return;
    case 'if': { for (const a of s.arms) if (cEval(a.c, e)) { run(a.b, e); return; } if (s.els) run(s.els, e); return; }
    // §7.17: the while condition is tested before each pass, the until condition after each.
    case 'while': while (cEval(s.c, e)) { run(s.b, e); if (s.until && cEval(s.until, e)) break; if (++e.steps > 5000) throw new Diverge(); } return;
    case 'loop': for (;;) { run(s.b, e); if (cEval(s.until, e)) break; if (++e.steps > 5000) throw new Diverge(); } return;
    case 'for': { const items = s.list ?? Array.from({ length: Math.max(0, (s.to === 'g' ? e.g : s.to) - s.from + 1) }, (_, i) => s.from + i); for (const it of items) { e.vars.set(s.v, it); run(s.b, e); } e.vars.delete(s.v); return; }
    case 'act': run(s.b, e); return;
    case 'decide': run(cEval(s.c, e) ? s.p : s.q, e); return;
    case 'fork': run(s.p, e); run(s.q, e); return; // the branches are drawn to commute: p writes x alone, q writes g alone
  }
}
export function drawAction(seed: number): { text: string; ref: { x: number; g: number } | 'diverges'; kinds: string[] } {
  const d = new Draw(seed); const r = (): number => d.next(); const chance = (p: number): boolean => d.chance(p);
  let id = 0; const kinds = new Set<string>();
  const cond = (depth = 0): C => { const t = r(); return t < 0.55 || depth > 1 ? { k: 'g', op: d.of(['==', '!=', '<', '>=', '>']), n: Math.floor(r() * 5) } : t < 0.7 ? { k: 'x', r: Math.floor(r() * 2) } : t < 0.8 ? { k: 'not', a: cond(depth + 1) } : { k: d.of(['and', 'or'] as const), a: cond(depth + 1), b: cond(depth + 1) }; };
  const simple = (inFor: boolean, only?: 'x' | 'g'): S => { const t = r(); if (only === 'x') return { k: 'log', d: 1 + Math.floor(r() * 6) }; if (only === 'g') return chance(0.5) ? { k: 'gadd', d: 1 } : { k: 'gset', d: Math.floor(r() * 4) }; return t < 0.5 ? { k: 'log', d: 1 + Math.floor(r() * 6) } : t < 0.65 ? { k: 'gadd', d: 1 + Math.floor(r() * 2) } : t < 0.75 ? { k: 'gset', d: Math.floor(r() * 4) } : t < 0.87 || !inFor ? { k: 'logg' } : { k: 'logi' }; };
  const block = (depth: number, inFor: boolean, top: boolean, only?: 'x' | 'g'): S[] => { const n = 1 + Math.floor(r() * 3); const out: S[] = []; for (let i = 0; i < n; i++) out.push(stmt(depth, inFor, top, only)); return out; };
  const stmt = (depth: number, inFor: boolean, top: boolean, only?: 'x' | 'g'): S => {
    const t = r();
    if (depth >= 3 || t < 0.4 || only) return simple(inFor, only);
    const name = chance(0.3) ? `n${++id}` : undefined;
    if (t < 0.55) { kinds.add(name ? 'named-if' : 'if'); const arms = [{ c: cond(), b: block(depth + 1, inFor, false) }]; if (chance(0.3)) arms.push({ c: cond(), b: block(depth + 1, inFor, false) }); return { k: 'if', arms, els: chance(0.5) ? block(depth + 1, inFor, false) : undefined, name }; }
    if (t < 0.67) { kinds.add(name ? 'named-while' : 'while'); const lim = 1 + Math.floor(r() * 4); const u = chance(0.35) ? cond() : undefined; if (u) kinds.add('until'); return { k: 'while', c: { k: 'g', op: '<', n: lim }, b: [...block(depth + 1, inFor, false), { k: 'gadd', d: 1 }], until: u, name }; }
    if (t < 0.75) { kinds.add(name ? 'named-loop' : 'loop'); const lim = 1 + Math.floor(r() * 4); return { k: 'loop', b: [...block(depth + 1, inFor, false), { k: 'gadd', d: 1 }], until: { k: 'g', op: '>=', n: lim }, name }; }
    if (t < 0.85 && !inFor) { kinds.add(name ? 'named-for' : 'for'); const list = chance(0.3) ? [1 + Math.floor(r() * 5), 1 + Math.floor(r() * 5), 1 + Math.floor(r() * 5)] : undefined; return { k: 'for', from: 1 + Math.floor(r() * 2), to: chance(0.25) ? 'g' : 1 + Math.floor(r() * 4), list, b: block(depth + 1, true, false), name, v: 'i' }; }
    if (t < 0.9) { kinds.add('nested'); return { k: 'act', b: block(depth + 1, false, true), name: `a${++id}` }; }
    if (top && t < 0.95) { kinds.add('decide'); return { k: 'decide', c: cond(), p: block(depth + 1, false, true), q: block(depth + 1, false, true), id: ++id }; }
    if (top) { kinds.add('fork'); return { k: 'fork', p: block(3, false, true, 'x'), q: block(3, false, true, 'g'), id: ++id }; }
    return simple(inFor);
  };
  const body = block(0, false, true);
  const text = `part h { attribute x : Integer := 0; attribute g : Integer := 0; action ac { first start; ${seqText(body, true)} then done; } }`;
  const e: Env = { x: 0, g: 0, vars: new Map(), steps: 0 };
  let ref: { x: number; g: number } | 'diverges';
  try { run(body, e); ref = { x: e.x, g: e.g }; } catch (err) { if (!(err instanceof Diverge)) throw err; ref = 'diverges'; }
  return { text, ref, kinds: [...kinds] };
}
