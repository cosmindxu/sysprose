/**
 * What a state machine does, by the standard alone: its printer and a reader that gives every outcome the text allows.
 *
 * Reads: simple, composite and parallel states, entry, do and exit actions, transitions with a named event, `after`, a guard,
 * an effect, or none of them, and `done`. Written from SysML 7.18 and 8.4.14 and `StatePerformances.kerml`:
 *  - a state is entered from the outside in: entry, then do, then the states within (an entry comes before what is in the middle);
 *  - it is left from the inside out, then the effect is performed, then the target entered;
 *  - a transition with no trigger is taken when its source is finished: a simple state at once, a composite one at its `done`,
 *    a parallel one when all its regions are;
 *  - `after` counts from when its state was entered;
 *  - an event is one transfer, and "the same Transfer" is not "accepted more than once by StatePerformances composed under
 *    dispatchScope", the machine as a whole (`isDispatch`, KerML 9.2.11.1): one transition takes it, in whichever region, and one that
 *    nothing accepts is dropped. A wait sends a signal of its own for each `after` (`TriggerAfter`), so there each region takes its own;
 *  - whether a transition that needs no event comes before the next event is not said: `isRunToCompletion` keeps transitions out of an
 *    entry and no more. {@link run} takes them first; {@link reachable} tells what is so only where one comes between as `perhaps`.
 * Where the text gives no order (two transitions that may both be taken, regions side by side) every order is followed, so
 * the outcome is a set. SysML gives no priority between a transition of a state and one of a state within it; with
 * `Machine.innerFirst` the inner one wins, which is the order the tool declares for its walk.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */

export type Act = { v: 'x' | 'g'; k: 'log' | 'add' | 'set'; d: number };
export type Guard = { op: '==' | '!=' | '<' | '>='; k: number };
export interface St { name: string; kind: 'simple' | 'comp' | 'par'; entry?: Act; do?: Act; exit?: Act; kids: St[]; start?: string; parent?: St }
export interface Tr { src: string; tgt: string; /* 'done' = done of container */ container: string; trig?: string; after?: number; guard?: Guard; effect?: Act; idx: number }
export interface Machine { root: St; trs: Tr[]; states: Map<string, St>; logless: boolean; /** The inner of two nested transitions wins. */ innerFirst?: boolean }
export type Step = string | { advance: number };

export const actText = (a: Act): string =>
  a.k === 'log' ? `assign x := (x * 7 + ${a.d}) % 9973` : a.k === 'add' ? `assign g := (g + ${a.d}) % 4` : `assign g := ${a.d}`;
const guardText = (g: Guard): string => `g ${g.op} ${g.k}`;

function pathFrom(m: Machine, container: string, name: string): string {
  const out: string[] = [];
  for (let s: St | undefined = m.states.get(name); s && s.name !== container; s = s.parent) out.unshift(s.name);
  return out.join('.');
}
export function emit(m: Machine): string {
  const body = (s: St): string => {
    let t = '';
    if (s.kind === 'comp') t += s.entry ? `entry ${actText(s.entry)}; then ${s.start}; ` : `entry; then ${s.start}; `;
    else if (s.entry) t += `entry ${actText(s.entry)}; `;
    if (s.do) t += `do ${actText(s.do)}; `;
    if (s.exit) t += `exit ${actText(s.exit)}; `;
    for (const k of s.kids) t += `state ${k.name}${k.kind === 'par' ? ' parallel' : ''} { ${body(k)}} `;
    for (const tr of m.trs.filter((x) => x.container === s.name)) {
      t += `transition t${tr.idx} first ${pathFrom(m, s.name, tr.src)}`;
      if (tr.trig) t += ` accept ${tr.trig}`;
      if (tr.after !== undefined) t += ` accept after ${tr.after}`;
      if (tr.guard) t += ` if ${guardText(tr.guard)}`;
      if (tr.effect) t += ` do ${actText(tr.effect)}`;
      t += ` then ${tr.tgt === 'done' ? 'done' : pathFrom(m, s.name, tr.tgt)}; `;
    }
    return t;
  };
  return `part h { attribute x : Integer := 0; attribute g : Integer := 0; exhibit state st { ${body(m.root)}} }`;
}

interface Node { s: string; done: boolean; t: number; kids: Node[] }
/** What {@link reachable} notes on its way: the states entered and the transitions taken. */
const ENTERED: { set: Set<string> | null; fired: Set<number> | null } = { set: null, fired: null };
export interface Cfg { root: Node; x: number; g: number; clock: number; complete: boolean; perf: string[]; cut: boolean }
const clone = (c: Cfg): Cfg => ({ ...c, root: JSON.parse(JSON.stringify(c.root)), perf: [...c.perf] });
const find = (n: Node, name: string): Node | undefined => (n.s === name ? n : n.kids.map((k) => find(k, name)).find((x) => x));
const parentOf = (n: Node, name: string): Node | undefined => (n.kids.some((k) => k.s === name) ? n : n.kids.map((k) => parentOf(k, name)).find((x) => x));
const perms = <A,>(xs: A[]): A[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
const key = (c: Cfg, withPerf = false): string => JSON.stringify([c.root, c.x, c.g, c.clock, c.complete, c.cut, withPerf ? c.perf : 0]);
function dedupe(cs: Cfg[], withPerf = true): Cfg[] { const seen = new Map<string, Cfg>(); for (const c of cs) seen.set(key(c, withPerf), c); return [...seen.values()]; }

function act(c: Cfg, a: Act | undefined, label: string): void {
  if (!a) return;
  if (a.k === 'log') c.x = (c.x * 7 + a.d) % 9973; else if (a.k === 'add') c.g = (c.g + a.d) % 4; else c.g = a.d;
  c.perf.push(label);
}
const holds = (c: Cfg, g?: Guard): boolean => !g || (g.op === '==' ? c.g === g.k : g.op === '!=' ? c.g !== g.k : g.op === '<' ? c.g < g.k : c.g >= g.k);

/** Enter `name` under the active node `parent`, then on down `path` (names below it) or by the starts. */
function enter(m: Machine, c0: Cfg, parent: string, name: string, path: string[]): Cfg[] {
  const c = clone(c0); const s = m.states.get(name)!;
  find(c.root, parent)!.kids.push({ s: name, done: false, t: c.clock, kids: [] });
  ENTERED.set?.add(name);
  act(c, s.entry, `${name}.entry`); act(c, s.do, `${name}.do`);
  if (s.kind === 'comp') { const next = path[0] ?? s.start!; return enter(m, c, name, next, path.slice(1)); }
  if (s.kind === 'par') {
    const out: Cfg[] = [];
    for (const order of perms(s.kids.map((k) => k.name))) {
      let cs = [c];
      for (const r of order) cs = cs.flatMap((x) => enter(m, x, name, r, path[0] === r ? path.slice(1) : []));
      out.push(...cs);
    }
    return dedupe(out);
  }
  return [c];
}
function exit(m: Machine, c0: Cfg, name: string): Cfg[] {
  const node = find(c0.root, name)!;
  const cs: Cfg[] = [];
  for (const order of perms(node.kids.map((k) => k.s))) { let xs = [c0]; for (const k of order) xs = xs.flatMap((x) => exit(m, x, k)); cs.push(...xs); }
  return dedupe(cs).map((x) => { const c = clone(x); act(c, m.states.get(name)!.exit, `${name}.exit`); const p = parentOf(c.root, name)!; p.kids = p.kids.filter((k) => k.s !== name); return c; });
}
function topOf(m: Machine, t: Tr): string { let s = m.states.get(t.src)!; while (s.parent && s.parent.name !== t.container) s = s.parent; return s.name; }
function fire(m: Machine, c0: Cfg, t: Tr): Cfg[] {
  ENTERED.fired?.add(t.idx);
  if (++LIMIT.fires > LIMIT.max) throw new TooMany();
  return exit(m, c0, topOf(m, t)).flatMap((x) => {
    const c = clone(x); act(c, t.effect, `effect${t.idx}`);
    if (t.tgt === 'done') {
      find(c.root, t.container)!.done = true;
      if (t.container === m.root.name) { act(c, m.root.exit, `${m.root.name}.exit`); c.complete = true; }
      return [c];
    }
    const path: string[] = [];
    for (let s: St | undefined = m.states.get(t.tgt); s && s.name !== t.container; s = s.parent) path.unshift(s.name);
    return enter(m, c, t.container, path[0]!, path.slice(1));
  });
}
const active = (n: Node): Node[] => [n, ...n.kids.flatMap(active)];
const allDone = (m: Machine, n: Node): boolean => { const s = m.states.get(n.s)!; return s.kind === 'simple' ? false : s.kind === 'comp' ? n.done : n.kids.length > 0 && n.kids.every((k) => allDone(m, k)); };

function enabled(m: Machine, c: Cfg, what: { trig: string } | 'time' | 'completion'): Tr[] {
  if (c.complete) return [];
  const out: Tr[] = [];
  for (const n of active(c.root)) for (const t of m.trs) {
    if (t.src !== n.s || !holds(c, t.guard)) continue;
    if (what === 'completion') { if (t.trig === undefined && t.after === undefined && (m.states.get(n.s)!.kind === 'simple' || allDone(m, n))) out.push(t); }
    else if (what === 'time') { if (t.after !== undefined && c.clock - n.t >= t.after) out.push(t); }
    else if (t.trig === what.trig) out.push(t);
  }
  if (!m.innerFirst) return out;
  // a transition out of a state is beaten by one out of a state inside it
  const inside = (a: string, b: string): boolean => { for (let x = m.states.get(a)?.parent; x; x = x.parent) if (x.name === b) return true; return false; };
  return out.filter((t) => !out.some((u) => inside(u.src, t.src)));
}
const conflict = (m: Machine, a: Tr, b: Tr): boolean => {
  // Two transitions may both be taken on one event only where their sources stand in different regions of a parallel state.
  const up = (n: string): string[] => { const out: string[] = []; for (let x: St | undefined = m.states.get(n); x; x = x.parent) out.push(x.name); return out; };
  const ua = up(a.src), ub = new Set(up(b.src));
  const lca = ua.find((x) => ub.has(x))!;
  return !(m.states.get(lca)!.kind === 'par' && lca !== a.src && lca !== b.src);
};
/** Every maximal set of transitions whose wait is over, no two of which leave a common state, fired in every order. */
function fireSets(m: Machine, c: Cfg, ts: Tr[], what: 'time'): Cfg[] {
  const sets: Tr[][] = [];
  const grow = (chosen: Tr[], rest: Tr[]): void => {
    const can = rest.filter((t) => chosen.every((u) => !conflict(m, t, u)));
    if (can.length === 0) { sets.push(chosen); return; }
    // branch on the first candidate: in, or out (then something conflicting with it must come in for maximality)
    const [t, ...more] = can;
    grow([...chosen, t!], more);
    if (more.some((u) => conflict(m, u, t!))) for (const u of more.filter((v) => conflict(m, v, t!))) grow([...chosen, u], more.filter((v) => v !== u));
  };
  grow([], ts);
  const out: Cfg[] = [];
  for (const set of sets) for (const order of perms(set)) {
    // guards read before any of the set fires, or each when its turn comes
    for (const late of [false, true]) {
      let cs = [c];
      for (const t of order) cs = cs.flatMap((x) => (find(x.root, t.src) && (!late || holds(x, t.guard)) ? fire(m, x, t) : [x]));
      out.push(...cs);
    }
  }
  // each state offered the event in turn, its guards read then
  const seq = (x: Cfg, fired: Tr[], depth: number): void => {
    const cands = enabled(m, x, what).filter((t) => fired.every((f) => !conflict(m, t, f)));
    if (cands.length === 0 || depth > 6) { out.push(x); return; }
    for (const t of cands) for (const y of fire(m, x, t)) seq(y, [...fired, t], depth + 1);
  };
  seq(c, [], 0);
  return dedupe(out);
}
/** Takes the transitions that need no event until none is left; one that comes back to where it was never comes to rest, and is cut. */
function chase(m: Machine, c: Cfg, depth = 0, seen = new Set<string>(), path: readonly string[] = []): Cfg[] {
  const ts = enabled(m, c, 'completion');
  if (ts.length === 0) return [c];
  if (depth >= 40) return [{ ...c, cut: true }];
  const out: Cfg[] = [];
  for (const t of ts) for (const n of fire(m, c, t)) { 
    const k = key(n, true);
    // Regions side by side do not wait for one another (SysML 7.18.2), so what another region does while one goes round is not
    // followed here: the outcome is marked as cut, and what no run was seen to reach is not called out of reach.
    if (path.includes(k)) { out.push({ ...n, cut: true }); continue; }
    if (seen.has(k)) continue;
    seen.add(k);
    if (seen.size > 3000) throw new TooMany();
    out.push(...chase(m, n, depth + 1, seen, [...path, k]));
  }
  return dedupe(out);
}
/** There are more orders than are followed. */
export class TooMany extends Error {}
/** How far one question is followed, counted in transitions so that it is the same on every machine. */
const LIMIT = { fires: 0, max: 100_000 };
export function open(m: Machine): Cfg[] {
  const c: Cfg = { root: { s: m.root.name, done: false, t: 0, kids: [] }, x: 0, g: 0, clock: 0, complete: false, perf: [], cut: false };
  act(c, m.root.entry, `${m.root.name}.entry`);
  return dedupe(enter(m, c, m.root.name, m.root.start!, []).flatMap((x) => chase(m, x)));
}
export function step(m: Machine, c: Cfg, s: Step): Cfg[] {
  if (c.cut) return [c];
  if (typeof s === 'string') { const ts = enabled(m, c, { trig: s }); return ts.length === 0 ? [c] : dedupe(ts.flatMap((t) => fire(m, c, t)).flatMap((x) => chase(m, x))); }
  let cs = [c];
  for (let i = 0; i < s.advance; i++) {
    cs = cs.map((x) => ({ ...clone(x), clock: x.clock + 1 }));
    for (let round = 0; round < 20; round++) {
      let any = false;
      cs = dedupe(cs.flatMap((x) => { if (x.cut) return [x]; const ts = enabled(m, x, 'time'); if (ts.length === 0) return [x]; any = true; return fireSets(m, x, ts, 'time').flatMap((y) => chase(m, y)); }));
      if (!any) break;
      if (round === 19) cs = cs.map((x) => ({ ...x, cut: true }));
    }
  }
  return cs;
}
export function run(m: Machine, steps: Step[], cap = 400): Cfg[] | null {
  LIMIT.fires = 0;
  try {
    let cs = open(m);
    for (const s of steps) { cs = dedupe(cs.flatMap((c) => step(m, c, s))); if (cs.length > cap) return null; }
    return cs;
  } catch (e) { if (e instanceof TooMany) return null; throw e; }
}
/** Leaves of the active tree: a composite that came to its `done` stands as `done`. */
export function leaves(m: Machine, c: Cfg): string[] {
  const go = (n: Node): string[] => (n.kids.length === 0 ? [n.done ? `${n.s}/done` : n.s] : n.kids.flatMap(go));
  return go(c.root).sort();
}
/**
 * Is there a transition with no trigger out of a composite state, and a state further in that comes to its own `done`? SysML 7.18.3
 * takes such a transition when its source has completed, and 9.2.11.2.1 has that wait for the states within; neither says whether
 * a state within that is at its `done`, with nothing after it, has the one around it completed. {@link run} waits for the
 * `done` of the source itself; another reader may not.
 */
export function completionLeftOpen(m: Machine): boolean {
  const further = (within: St, source: St): boolean => {
    for (let x = within.parent; x; x = x.parent) {
      if (x === source) return !(source.kind === 'par' && within.parent === source);
      if (x.kind === 'par') return false;
    }
    return false;
  };
  const ends = m.trs.filter((t) => t.tgt === 'done').map((t) => m.states.get(t.container)!);
  return m.trs.some((t) => t.trig === undefined && t.after === undefined && ends.some((e) => further(e, m.states.get(t.src)!)));
}
/**
 * Every state some run of events (and ticks) stands in: breadth first over the configurations, the log left out. `perhaps` is the same
 * with every event also between two transitions that need none, or `null` where that is more than is followed.
 */
export function reachable(m: Machine, alphabet: Step[], cap = 3000): { states: Set<string>; fired: Set<number>; exact: boolean; perhaps: { states: Set<string>; fired: Set<number> } | null } {
  return { ...restingFirst(m, alphabet, cap), perhaps: anyTime(m, alphabet, cap * 4) };
}
function anyTime(m: Machine, alphabet: Step[], cap: number): { states: Set<string>; fired: Set<number> } | null {
  const states = new Set<string>(); const fired = new Set<number>(); const seen = new Set<string>();
  ENTERED.set = states; ENTERED.fired = fired; LIMIT.fires = 0;
  try {
    const c: Cfg = { root: { s: m.root.name, done: false, t: 0, kids: [] }, x: 0, g: 0, clock: 0, complete: false, perf: [], cut: false };
    act(c, m.root.entry, `${m.root.name}.entry`);
    for (const todo = enter(m, c, m.root.name, m.root.start!, []); todo.length > 0; ) {
      const at = { ...todo.pop()!, perf: [], ...(m.logless ? { x: 0 } : {}) };
      const k = key(at);
      if (seen.has(k)) continue;
      seen.add(k);
      if (seen.size > cap) return null;
      for (const t of enabled(m, at, 'completion')) todo.push(...fire(m, at, t));
      for (const e of alphabet) if (typeof e === 'string') for (const t of enabled(m, at, { trig: e })) todo.push(...fire(m, at, t));
    }
    return { states, fired };
  } catch (e) { if (e instanceof TooMany) return null; throw e; } finally { ENTERED.set = null; ENTERED.fired = null; }
}
function restingFirst(m: Machine, alphabet: Step[], cap: number): { states: Set<string>; fired: Set<number>; exact: boolean } {
  const states = new Set<string>(); const seen = new Set<string>(); const fired = new Set<number>();
  ENTERED.set = states; ENTERED.fired = fired; LIMIT.fires = 0;
  let frontier = open(m); let exact = true;
  const k2 = (c: Cfg): string => JSON.stringify([c.root, m.logless ? 0 : c.x, c.g, c.complete, c.cut]);
  const note = (c: Cfg): void => { if (c.cut) exact = false; };
  frontier.forEach((c) => { seen.add(k2(c)); note(c); });
  while (frontier.length > 0) {
    const next: Cfg[] = [];
    for (const c of frontier) for (const a of alphabet) for (const n of step(m, c, a)) { const k = k2(n); if (seen.has(k)) continue; seen.add(k); note(n); next.push(n); if (seen.size > cap) { ENTERED.set = null; ENTERED.fired = null; return { states, fired, exact: false }; } }
    frontier = next;
  }
  ENTERED.set = null; ENTERED.fired = null;
  return { states, fired, exact };
}
