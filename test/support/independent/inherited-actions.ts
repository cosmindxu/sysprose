/**
 * Actions that have their steps from a definition and state some of them anew, drawn from a seed, with every end the text allows.
 *
 * Reads: steps with an `out` of their own, an `if`, a `while` and assignments, in the order of their successions; a step of the usage that
 * redefines one of the definition, under its name, under another, or through a definition between; paths (`s1.o`) and flows to what a
 * step gives. Written from:
 *  - SysML 7.6.3 and KerML 7.3.4.5: what redefines a step stands in its place, and has all that one has: its parameters and its steps;
 *  - KerML 7.3.4.5: a path that names the redefined step names the one in its place;
 *  - SysML 7.17.2: steps that no succession orders are performed in any order, or overlap: those a step has from the one it redefines and
 *    those it adds. So there may be several ends, and every one is worked out;
 *  - KerML 7.4.11: only a value given as a default may be given anew by a redefinition;
 *  - SysML 7.13.4 and 7.17.9: `:=` gives a feature its value as the step begins, and an assignment a new one.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

/** A value: a number, a variable of the part or what an earlier step gave (`#k` for the k-th), with something added. */
interface Val { of?: string; plus: number }
interface Cond { of: string; op: '==' | '!='; n: number }
type Stmt =
  | { k: 'set'; v: string; e: Val }
  | { k: 'if'; c: Cond; then: Stmt[]; els?: Stmt[] }
  | { k: 'while'; v: string; n: number; then: Stmt[] };
interface Out { start?: number }
/** What one action written for a step holds: the statement it is, or statements in a body. */
interface Body { is?: Stmt; out?: Out; does: Stmt[] }
interface Step { name: string; bodies: Body[]; /** The name each body is written under, where it is another. */ as: (string | undefined)[]; /** It takes what the step of this number gives, by a flow, and puts it in `z`. */ takes?: number }

export interface InheritedAction {
  text: string;
  /** What each feature may stand at in the end, the ends together: `x`, `y`, `z`, `g` and `s1.o`. */
  ends: Record<string, (number | undefined)[]>;
  /** Do the ends differ in none? */
  one: boolean;
  /** Does a step add to an `if` or a loop, so that nothing says when the two are performed? */
  mixed: boolean;
}

const VARS = ['x', 'y', 'z', 'g'] as const;

export function drawInheritedAction(seed: number): InheritedAction {
  const d = new Draw(seed * 7919 + 3);
  const n = 2 + d.upTo(3);
  const steps: Step[] = [];
  const levels = d.chance(0.25) ? 2 : 1;
  const val = (at: number, own?: boolean): Val => {
    const x = d.next();
    if (x < 0.35) return { plus: 1 + d.upTo(6) };
    if (x < 0.6 || at === 0) return { of: d.of(VARS), plus: d.upTo(3) };
    const from = steps.map((s, i) => ({ s, i })).filter(({ s, i }) => i < at && s.bodies.some((b) => b.out !== undefined));
    if (from.length === 0) return { of: own === true ? '#me' : 'x', plus: 1 };
    return { of: `#${d.of(from).i}`, plus: d.chance(0.6) ? 0 : 1 };
  };
  const cond = (): Cond => ({ of: d.of(VARS), op: d.of(['==', '!='] as const), n: d.upTo(3) });
  const set = (at: number, own: boolean): Stmt => ({ k: 'set', v: own && d.chance(0.6) ? '#me' : d.of(VARS), e: val(at) });
  const some = (at: number, own: boolean, most: number): Stmt[] => Array.from({ length: 1 + d.upTo(most) }, () => set(at, own));
  const branching = (at: number, own: boolean): Stmt => (d.chance(0.8) ? { k: 'if', c: cond(), then: some(at, own, 2), ...(d.chance(0.3) ? { els: some(at, own, 1) } : {}) } : { k: 'while', v: 'g', n: 1 + d.upTo(3), then: some(at, own, 1).filter((s) => s.k === 'set' && s.v !== 'g') });
  for (let i = 0; i < n; i++) {
    const s: Step = { name: `s${i + 1}`, bodies: [], as: [undefined] };
    steps.push(s);
    const r = d.next();
    if (r < 0.2) s.bodies.push({ is: { k: 'set', v: d.of(VARS), e: val(i) }, does: [] });
    else if (r < 0.4) s.bodies.push({ is: branching(i, false), does: [] });
    else if (r < 0.5 && steps.slice(0, i).some((q) => q.bodies[0]!.out !== undefined)) {
      s.takes = d.of(steps.slice(0, i).flatMap((q, k) => (q.bodies[0]!.out === undefined ? [] : [k])));
      s.bodies.push({ does: [] });
    } else {
      const out: Out | undefined = d.chance(0.8) ? (d.chance(0.8) ? { start: d.upTo(4) } : {}) : undefined;
      s.bodies.push({ ...(out === undefined ? {} : { out }), does: d.chance(0.5) ? some(i, out !== undefined, 2) : [] });
    }
  }
  // Those stated anew: one at least, at each level.
  for (let level = 1; level <= levels; level++) {
    const forced = d.upTo(n);
    steps.forEach((s, i) => {
      if ((i !== forced && !d.chance(0.25)) || s.takes !== undefined) { s.bodies.push({ does: [] }); s.as.push(undefined); return; }
      const has = s.bodies.some((b) => b.out !== undefined);
      const statement = s.bodies.some((b) => b.is?.k === 'set');
      const r = d.next();
      const out = has && d.chance(0.3) ? { start: 4 + d.upTo(3) } : undefined;
      const body: Body = { ...(out === undefined ? {} : { out }), does: [] };
      if (r < 0.2 || (statement && r < 0.8)) { /* it adds nothing */ }
      else if (r < 0.35 && !s.bodies.some((b) => b.is !== undefined) && out === undefined) body.is = branching(i, has);
      else body.does = some(i, has, 2);
      s.bodies.push(body);
      s.as.push(d.chance(0.3) ? `r${level}${i + 1}` : '');
    });
  }

  // The text.
  const inner = (v: string): string => (v === '#me' ? 'o' : v.startsWith('#') ? `${steps[Number(v.slice(1))]!.name}.o` : v);
  const valText = (e: Val): string => (e.of === undefined ? `${e.plus}` : e.plus === 0 ? inner(e.of) : `${inner(e.of)} + ${e.plus}`);
  const stText = (s: Stmt): string => {
    if (s.k === 'set') return `assign ${inner(s.v)} := ${valText(s.e)};`;
    if (s.k === 'if') return `if ${inner(s.c.of)} ${s.c.op} ${s.c.n} { ${seq(s.then)} }${s.els === undefined ? '' : ` else { ${seq(s.els)} }`}`;
    return `while ${s.v} < ${s.n} { ${seq([...s.then, { k: 'set', v: s.v, e: { of: s.v, plus: 1 } }])} }`;
  };
  const seq = (b: readonly Stmt[]): string => b.map(stText).join(' then ');
  const bodyText = (head: string, b: Body, first: boolean, s: Step): string => {
    if (b.is !== undefined) return `action ${head} ${stText(b.is)}`;
    const out = b.out === undefined ? '' : `out ${first ? 'o' : ':>> o'} : Integer${b.out.start === undefined ? '' : ` ${s.bodies.slice(s.bodies.indexOf(b) + 1).some((c) => c.out !== undefined) ? 'default := ' : ':= '}${b.out.start}`}; `;
    const takes = first && s.takes !== undefined ? 'in i : Integer; assign z := i; ' : '';
    return out === '' && takes === '' && b.does.length === 0 ? `action ${head};` : `action ${head} { ${out}${takes}${seq(b.does)} }`;
  };
  const flows = steps.flatMap((s) => (s.takes === undefined ? [] : [`flow ${steps[s.takes]!.name}.o to ${s.name}.i;`]));
  const nameAt = (s: Step, level: number): string => s.as.slice(0, level).reduce<string>((was, a) => (a ? a : was), s.name);
  const level = (k: number): string => steps.flatMap((s) => (s.as[k] === undefined ? [] : [bodyText(`${s.as[k]}${s.as[k] === '' ? '' : ' '}:>> ${nameAt(s, k)}`, s.bodies[k]!, false, s)])).join(' ');
  const text = `part h { ${VARS.map((v) => `attribute ${v} : Integer := 0;`).join(' ')}
    action def D0 { ${steps.map((s) => bodyText(s.name, s.bodies[0]!, true, s)).join(' then ')} ${flows.join(' ')} }
    ${levels === 2 ? `action def D1 :> D0 { ${level(1)} }` : ''}
    action ac : D${levels - 1} { ${level(levels)} } }`;

  // Every order.
  type Todo = Stmt | { k: 'again'; of: Stmt & { k: 'while' } };
  interface Now { at: number; vars: Record<string, number | undefined>; threads: Todo[][] }
  const ends = new Map<string, Record<string, number | undefined>>();
  const seen = new Set<string>();
  const begin = (now: Now): void => {
    const s = steps[now.at];
    if (s === undefined) return;
    const last = [...s.bodies].reverse().find((b) => b.out?.start !== undefined);
    if (s.bodies.some((b) => b.out !== undefined)) now.vars[`#${now.at}`] = last?.out?.start;
    now.threads = s.bodies.flatMap((b) => [...(b.is === undefined ? [] : [[b.is]]), ...(b.does.length === 0 ? [] : [[...b.does]])]);
    if (s.takes !== undefined) now.threads.push([{ k: 'set', v: 'z', e: { of: `#${s.takes}`, plus: 0 } }]);
  };
  const first: Now = { at: 0, vars: { x: 0, y: 0, z: 0, g: 0 }, threads: [] };
  begin(first);
  const todo = [first];
  while (todo.length > 0) {
    const now = todo.pop()!;
    const key = JSON.stringify([now.at, Object.entries(now.vars).sort(), now.threads]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (now.at >= n) { ends.set(JSON.stringify(Object.entries(now.vars).sort()), now.vars); continue; }
    if (now.threads.length === 0) { const x = { ...now, vars: { ...now.vars }, at: now.at + 1 }; begin(x); todo.push(x); continue; }
    const read = (v: string): number | undefined => now.vars[v === '#me' ? `#${now.at}` : v];
    now.threads.forEach((t, i) => {
      const x: Now = { at: now.at, vars: { ...now.vars }, threads: now.threads.map((o) => [...o]) };
      const [s] = t;
      let rest: Todo[] = t.slice(1);
      if (s!.k === 'set') {
        const from = s!.e.of === undefined ? 0 : read(s!.e.of);
        x.vars[s!.v === '#me' ? `#${now.at}` : s!.v] = from === undefined ? undefined : from + s!.e.plus;
      } else if (s!.k === 'if') rest = [...((s!.c.op === '==') === (read(s!.c.of) === s!.c.n) ? s!.then : (s!.els ?? [])), ...rest];
      else { const w = s!.k === 'again' ? s!.of : s!; if (read(w.v)! < w.n) rest = [...w.then, { k: 'set', v: w.v, e: { of: w.v, plus: 1 } }, { k: 'again', of: w }, ...rest]; }
      if (rest.length === 0) x.threads.splice(i, 1); else x.threads[i] = rest;
      todo.push(x);
    });
  }
  const all = [...ends.values()];
  const out: InheritedAction['ends'] = {};
  for (const v of [...VARS, ...steps.map((_, i) => `#${i}`)]) {
    if (v.startsWith('#') && !steps[Number(v.slice(1))]!.bodies.some((b) => b.out !== undefined)) continue;
    out[v.startsWith('#') ? `${steps[Number(v.slice(1))]!.name}.o` : v] = [...new Set(all.map((e) => e[v]))];
  }
  const mixed = steps.some((s) => s.bodies.some((b) => b.is !== undefined && b.is.k !== 'set') && s.bodies.some((b) => b.does.length > 0));
  return { text, ends: out, one: Object.values(out).every((v) => v.length === 1), mixed };
}
