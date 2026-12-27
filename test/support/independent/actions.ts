/**
 * Structured actions drawn from a seed, each with the end its text gives it.
 *
 * Reads: assignments in the order of their successions, `if`, `while`, `loop ... until`, `for` over a range or a list, nested
 * actions, `decide` with `merge`, `fork` with `join`. Written from SysML 7.17 and `ControlPerformances.kerml`: the condition
 * of a `while` is tested before each pass and that of an `until` after each. The branches of a fork are drawn so that their
 * order makes no difference: one writes `x` alone, the other `g` alone.
 *
 * {@link drawActionWithOwn} draws the same actions with values of their own in the bodies: the branches of an `if`, what a loop goes
 * round, nested actions and definitions that are performed. Written from:
 *  - SysML 7.17.11, 7.17.12: a branch is an action, and so is each pass of a loop; what it has begins with it and is no more after it;
 *  - KerML 7.4.11: `:=` gives a feature the value it starts with, worked out as what has it begins; `=` holds all the time;
 *  - KerML 8.2.3.5: a name is the feature of the nearest body around it that has one of that name. The condition of a loop or an `if`
 *    stands outside its body, and what a definition names is what is around the definition, not around the step that performs it;
 *  - SysML 7.6.3, 7.17.3: a step gives a parameter of what it performs a value, worked out where the step stands.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** The innermost of the bodies around that has one of this name. */
const nearest = (at: readonly Frame[], n: string): Frame => [...at].reverse().find((f) => f.has(n))!;

type S =
  | { k: 'log'; d: number } | { k: 'gadd'; d: number } | { k: 'gset'; d: number } | { k: 'logi' } | { k: 'logg' }
  | { k: 'if'; arms: { c: C; b: S[] }[]; els?: S[]; name?: string }
  | { k: 'while'; c: C; b: S[]; until?: C; name?: string }
  | { k: 'loop'; b: S[]; until: C; name?: string }
  | { k: 'for'; from: number; to: number | 'g'; list?: number[]; b: S[]; name?: string; v: string }
  | { k: 'act'; b: S[]; name: string; /** It is of a definition that holds the body, and may give its `q` a value. */ def?: { gives?: Own } }
  | Own | { k: 'qadd'; d: number } | { k: 'logq' } | { k: 'logr' }
  | { k: 'decide'; c: C; p: S[]; q: S[]; id: number }
  | { k: 'fork'; p: S[]; q: S[]; id: number };
type C = { k: 'g'; op: string; n: number } | { k: 'x'; r: number } | { k: 'and' | 'or'; a: C; b: C } | { k: 'not'; a: C };
/** What a value is worked out from, with something added. */
interface Val { of?: 'x' | 'g' | 'q' | 'i'; plus: number }
interface Own { k: 'own'; v: 'q' | 'r' | 'g'; how: ':=' | 'default :=' | '='; e: Val }
/** What a body has of its own; one held to an expression is read where that is written. */
type Frame = Map<string, number | { held: Val; at: readonly Frame[] }>;
class Env {
  vars = new Map<string, number>();
  steps = 0;
  /** The bodies around, the outermost first. */
  frames: readonly Frame[];
  constructor(outermost: readonly Own[] = []) {
    const all: Frame = new Map([['x', 0], ['g', 0]]);
    this.frames = [all];
    this.begin(outermost, all);
  }
  /** One that starts from another of the same body starts after it. */
  begin(own: readonly Own[], into: Frame): void {
    for (const o of [...own].sort((a, b) => Number(a.v === 'r') - Number(b.v === 'r'))) into.set(o.v, o.how === '=' ? { held: o.e, at: this.frames } : this.value(o.e));
  }
  value(e: Val, at: readonly Frame[] = this.frames): number { return (e.of === undefined ? 0 : e.of === 'i' ? this.vars.get('i')! : this.read(e.of, at)) + e.plus; }
  read(n: string, at: readonly Frame[] = this.frames): number {
    const v = nearest(at, n).get(n)!;
    return typeof v === 'number' ? v : this.value(v.held, v.at);
  }
  set(n: string, v: number): void { nearest(this.frames, n).set(n, v); }
  get x(): number { return this.read('x'); }
  set x(v: number) { this.set('x', v); }
  get g(): number { return this.read('g'); }
  set g(v: number) { this.set('g', v); }
}

const cText = (c: C): string => (c.k === 'g' ? `g ${c.op} ${c.n}` : c.k === 'x' ? `x % 2 == ${c.r}` : c.k === 'not' ? `not (${cText(c.a)})` : `(${cText(c.a)}) ${c.k} (${cText(c.b)})`);
const cEval = (c: C, e: Env): boolean => (c.k === 'g' ? (c.op === '==' ? e.g === c.n : c.op === '!=' ? e.g !== c.n : c.op === '<' ? e.g < c.n : c.op === '>=' ? e.g >= c.n : e.g > c.n) : c.k === 'x' ? e.x % 2 === c.r : c.k === 'not' ? !cEval(c.a, e) : c.k === 'and' ? cEval(c.a, e) && cEval(c.b, e) : cEval(c.a, e) || cEval(c.b, e));

const vText = (e: Val): string => (e.of === undefined ? `${e.plus}` : e.plus === 0 ? e.of : `${e.of} + ${e.plus}`);
const oText = (o: Own): string => `attribute ${o.v} : Integer ${o.how} ${vText(o.e)};`;
const ownOf = (b: readonly S[]): Own[] => b.filter((s): s is Own => s.k === 'own');
const ownText = (b: readonly S[]): string => ownOf(b).map((o) => `${oText(o)} `).join('');
function seqText(b: S[], top: boolean): string { return b.filter((s) => s.k !== 'own').map((s, i) => `${i === 0 ? (top ? 'then ' : ownText(b)) : 'then '}${sText(s)}`).join(' '); }
/** The body of an action with a start and an end. */
const wholeText = (b: S[]): string => `${ownText(b)}first start; ${seqText(b, true)} then done;`;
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
    case 'act': return s.def === undefined ? `action ${s.name} { ${wholeText(s.b)} }` : `action ${s.name} : D${s.name}${s.def.gives === undefined ? ';' : ` { in q ${s.def.gives.how} ${vText(s.def.gives.e)}; }`}`;
    case 'own': return oText(s);
    case 'qadd': return `assign q := q + ${s.d};`;
    case 'logq': return 'assign x := (x * 7 + q) % 9973;';
    case 'logr': return 'assign x := (x * 7 + r) % 9973;';
    case 'decide': return `decide d${s.id}; if ${cText(s.c)} then p${s.id}; else q${s.id}; action p${s.id} { ${wholeText(s.p)} } action q${s.id} { ${wholeText(s.q)} } first p${s.id} then m${s.id}; first q${s.id} then m${s.id}; merge m${s.id};`;
    case 'fork': return `fork f${s.id}; then p${s.id}; then q${s.id}; action p${s.id} { first start; ${seqText(s.p, true)} then done; } action q${s.id} { first start; ${seqText(s.q, true)} then done; } first p${s.id} then j${s.id}; first q${s.id} then j${s.id}; join j${s.id};`;
  }
}
class Diverge extends Error {}
function run(b: S[], e: Env, given?: Own, at: readonly Frame[] = e.frames): void {
  const around = e.frames;
  const mine: Frame = new Map();
  if (given !== undefined) e.begin([given], mine);
  e.frames = [...at, mine];
  e.begin(ownOf(b).filter((o) => !mine.has(o.v)), mine);
  for (const s of b) exec(s, e);
  e.frames = around;
}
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
    // What a definition names is around the definition.
    case 'act': run(s.b, e, s.def?.gives, s.def === undefined ? e.frames : e.frames.slice(0, 1)); return;
    case 'own': return;
    case 'qadd': e.set('q', e.read('q') + s.d); return;
    case 'logq': e.x = (e.x * 7 + e.read('q')) % 9973; return;
    case 'logr': e.x = (e.x * 7 + e.read('r')) % 9973; return;
    case 'decide': run(cEval(s.c, e) ? s.p : s.q, e); return;
    case 'fork': run(s.p, e); run(s.q, e); return; // the branches are drawn to commute: p writes x alone, q writes g alone
  }
}
export interface DrawnAction { text: string; ref: { x: number; g: number } | 'diverges'; kinds: string[] }
export const drawAction = (seed: number): DrawnAction => drawn(seed, false);
/** The action of the seed with values of their own in some of its bodies, and a `q` and an `r` around it. */
export const drawActionWithOwn = (seed: number): DrawnAction => drawn(seed, true);

/** Gives some of the bodies values of their own, and has the steps read and change them. */
function withOwn(body: S[], d: Draw): { outermost: Own[]; defs: string[] } {
  const defs: string[] = [];
  const val = (inFor: boolean, own: boolean): Val => (inFor && d.chance(0.3) ? { of: 'i', plus: d.upTo(3) } : d.chance(0.35) ? { plus: d.upTo(5) } : { of: d.of(own ? (['x', 'g'] as const) : (['g', 'q'] as const)), plus: d.upTo(3) });
  const uses = (b: S[], inFor: boolean): void => {
    for (let n = d.upTo(3); n > 0; n--) b.splice(d.upTo(b.length + 1), 0, d.of<S>([{ k: 'logq' }, { k: 'logq' }, { k: 'qadd', d: 1 + d.upTo(3) }, { k: 'logr' }]));
    if (d.chance(0.55)) {
      const how = d.of([':=', ':=', 'default :='] as const);
      const own: Own[] = d.chance(0.12) ? [{ k: 'own', v: 'g', how: ':=', e: { plus: d.upTo(4) } }] : [{ k: 'own', v: 'q', how, e: val(inFor, true) }];
      if (d.chance(0.3)) own.push({ k: 'own', v: 'r', how: d.of([':=', '='] as const), e: val(inFor, false) });
      if (d.chance(0.5)) own.reverse();
      b.unshift(...own);
    }
  };
  const go = (b: S[], inFor: boolean): void => {
    for (const s of [...b]) {
      switch (s.k) {
        case 'if': for (const a of s.arms) go(a.b, false), uses(a.b, false); if (s.els) go(s.els, false), uses(s.els, false); break;
        case 'while': case 'loop': go(s.b, false); uses(s.b, false); break;
        case 'for': go(s.b, true); uses(s.b, true); break;
        case 'decide': for (const p of [s.p, s.q]) go(p, false), uses(p, false); break;
        case 'act': {
          go(s.b, false); uses(s.b, false);
          if (!d.chance(0.4)) break;
          s.def = {};
          const own = ownOf(s.b).find((o) => o.v === 'q');
          if (own !== undefined && d.chance(0.6)) { own.how = 'default :='; s.def.gives = { k: 'own', v: 'q', how: d.of([':=', ':=', '='] as const), e: val(false, true) }; }
          defs.push(`action def D${s.name} { ${ownText(s.b).replace('attribute q', s.def.gives === undefined ? 'attribute q' : 'in q')}first start; ${seqText(s.b, true)} then done; }`);
          break;
        }
        default: break;
      }
    }
    void inFor;
  };
  go(body, false);
  for (let n = 1 + d.upTo(2); n > 0; n--) body.splice(d.upTo(body.length + 1), 0, d.of<S>([{ k: 'logq' }, { k: 'qadd', d: 1 + d.upTo(3) }, { k: 'logr' }]));
  return { outermost: [{ k: 'own', v: 'q', how: ':=', e: { plus: d.upTo(5) } }, { k: 'own', v: 'r', how: d.of(['=', ':='] as const), e: { of: d.of(['q', 'q', 'g'] as const), plus: d.upTo(3) } }], defs };
}

function drawn(seed: number, own: boolean): DrawnAction {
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
  const { outermost, defs } = own ? withOwn(body, new Draw(seed * 6007 + 11)) : { outermost: [], defs: [] };
  const text = `part h { attribute x : Integer := 0; attribute g : Integer := 0; ${[...outermost.map(oText), ...defs].map((t) => `${t} `).join('')}action ac { first start; ${seqText(body, true)} then done; } }`;
  const e = new Env(outermost);
  let ref: { x: number; g: number } | 'diverges';
  try { run(body, e); ref = { x: e.x, g: e.g }; } catch (err) { if (!(err instanceof Diverge)) throw err; ref = 'diverges'; }
  return { text, ref, kinds: [...kinds] };
}
