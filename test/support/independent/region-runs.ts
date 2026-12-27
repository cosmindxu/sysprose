/**
 * What the regions of a parallel state may come to, one action at a time, by the standard alone.
 *
 * `./machine-runs` takes the transition of a region whole. Here every entry, exit and effect is a step of its own (each is one
 * assignment, whose value is "evaluated at the time of the assignment", SysML 7.17.9), and the steps of regions side by side fall
 * between each other in every way the text leaves open:
 *  - regions "are performed concurrently" (SysML 7.18.1, 7.18.2), and nothing puts a step of one before a step of another;
 *  - a state is entered from the outside in and left from the inside out; the effect comes after the source is left and before the
 *    target is entered (7.18.3);
 *  - no transition is performed during an entry (`isRunToCompletion`, KerML 9.2.11.1). The performance of a transition holds its
 *    guard, what it accepts and its effect (9.2.10.1). The states inside the source end before it begins (`nonDoMiddle then self`,
 *    9.2.11.2.2), and one with neither trigger nor guard holds its effect alone, after the exit of its source;
 *  - a transition that needs no event may be taken as soon as its source stands and its guard is true, whatever other regions are at,
 *    and need not be taken at once;
 *  - an event is accepted by a state that stood when it came ("must end (arrive) during the transitionLinkSource", 9.2.11.1): a
 *    region that goes on first leaves it.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */

export interface RAct { v: string; k: 'set' | 'add' | 'copy'; d: number; w?: string }
export interface RGuard { v: string; op: '==' | '!=' | '<' | '>='; k: number }
export interface RState { name: string; kind: 'simple' | 'comp' | 'par'; entry?: RAct; exit?: RAct; kids: RState[]; start?: string; parent?: RState }
/** From one state of `container` to another. */
export interface RTransition { idx: number; src: string; tgt: string; container: string; trig?: string; guard?: RGuard; effect?: RAct }
/** Every value is kept below `mod`. */
export interface RMachine { root: RState; trs: RTransition[]; states: Map<string, RState>; vars: string[]; mod: number }

export function emitRegions(m: RMachine): string {
  const act = (a: RAct): string => (a.k === 'set' ? `assign ${a.v} := ${a.d}` : `assign ${a.v} := (${a.k === 'add' ? a.v : a.w} + ${a.d}) % ${m.mod}`);
  const body = (s: RState): string => {
    let t = '';
    if (s.kind === 'comp') t += `entry${s.entry ? ` ${act(s.entry)}` : ''}; then ${s.start}; `;
    else if (s.entry) t += `entry ${act(s.entry)}; `;
    if (s.exit) t += `exit ${act(s.exit)}; `;
    for (const k of s.kids) t += `state ${k.name}${k.kind === 'par' ? ' parallel' : ''} { ${body(k)}} `;
    for (const tr of m.trs.filter((x) => x.container === s.name)) {
      t += `transition t${tr.idx} first ${tr.src}${tr.trig ? ` accept ${tr.trig}` : ''}${tr.guard ? ` if ${tr.guard.v} ${tr.guard.op} ${tr.guard.k}` : ''}${tr.effect ? ` do ${act(tr.effect)}` : ''} then ${tr.tgt}; `;
    }
    return t;
  };
  return `part h { ${m.vars.map((v) => `attribute ${v} : Integer := 0; `).join('')}exhibit state ${m.root.name}${m.root.kind === 'par' ? ' parallel' : ''} { ${body(m.root)}} }`;
}

/** There are more orders than are followed. */
export class TooManyOrders extends Error {}

interface Stood { s: string; kids: Stood[] }
type Leaf = { leaf: 'exit' | 'enter'; s: string; /** The state it is entered in. */ in?: string } | { leaf: 'effect'; t: number };
type Work = Leaf | { seq: Work[] } | { par: Work[] };
/** One region under way: what it has still to do, and the transition, until its effect is performed. */
interface Task { region: string; work: Work; during?: number }
interface Moment { tree: Stood | null; store: Record<string, number>; tasks: Task[]; /** The regions that have not yet been asked about the event. */ asked: string[]; event: string | null }

const find = (n: Stood | null, name: string): Stood | undefined => (n === null ? undefined : n.s === name ? n : n.kids.map((k) => find(k, name)).find((x) => x));
const over = (w: Work): boolean => ('leaf' in w ? false : 'seq' in w ? w.seq.every(over) : w.par.every(over));
const leavesOf = (w: Work): Leaf[] => ('leaf' in w ? [w] : ('seq' in w ? w.seq : w.par).flatMap(leavesOf));
/** What may come next of `w`, with what is left of it then. */
function next(w: Work): [Leaf, Work][] {
  if ('leaf' in w) return [[w, { seq: [] }]];
  if ('seq' in w) {
    const [first, ...rest] = w.seq.filter((x) => !over(x));
    return first === undefined ? [] : next(first).map(([l, x]) => [l, { seq: over(x) ? rest : [x, ...rest] }]);
  }
  const xs = w.par.filter((x) => !over(x));
  return xs.flatMap((x, i) => next(x).map(([l, y]): [Leaf, Work] => [l, { par: xs.map((o, k) => (k === i ? y : o)).filter((o) => !over(o)) }]));
}

/**
 * The states some run stands in and the transitions some run takes, over every sequence of the events. More than `cap` moments:
 * {@link TooManyOrders}. An event comes once nothing more happens by itself; with `anytime`, also while a transition that needs none
 * is due, which is the only time there is where such transitions follow each other for ever.
 */
export function everyOrder(m: RMachine, events: readonly string[], cap: number, anytime = false): { states: Set<string>; fired: Set<number> } {
  const states = new Set<string>();
  const fired = new Set<number>();
  const copy = (g: Moment): Moment => JSON.parse(JSON.stringify(g)) as Moment;
  const within = (a: string, b: string): boolean => { for (let x = m.states.get(a); x; x = x.parent) if (x.name === b) return true; return false; };
  const act = (g: Moment, a: RAct | undefined): void => { if (a) g.store[a.v] = a.k === 'set' ? a.d : (g.store[a.k === 'add' ? a.v : a.w!]! + a.d) % m.mod; };
  const holds = (g: Moment, c: RGuard | undefined): boolean => { if (!c) return true; const v = g.store[c.v]!; return c.op === '==' ? v === c.k : c.op === '!=' ? v !== c.k : c.op === '<' ? v < c.k : v >= c.k; };
  const leaving = (n: Stood): Work => ({ seq: [{ par: n.kids.map(leaving) }, { leaf: 'exit', s: n.s }] });
  const entering = (name: string, into?: string): Work => {
    const s = m.states.get(name)!;
    const first: Work = { leaf: 'enter', s: name, in: into };
    return s.kind === 'comp' ? { seq: [first, entering(s.start!, name)] } : s.kind === 'par' ? { seq: [first, { par: s.kids.map((k) => entering(k.name, name)) }] } : first;
  };
  /** The state `region` stands in, where neither it nor anything in it is under way. */
  const standing = (g: Moment, region: string): Stood | undefined => {
    const c = find(g.tree, region)?.kids[0];
    if (!c) return undefined;
    const moving = g.tasks.some((t) => t.region === region || (t.region !== '' && within(t.region, c.s)) || leavesOf(t.work).some((l) => l.leaf !== 'effect' && (l.s === region || within(l.s, c.s) || l.in === region)));
    return moving ? undefined : c;
  };
  const take = (g: Moment, region: string, from: Stood, t: RTransition): Moment => {
    fired.add(t.idx);
    const n = copy(g);
    n.asked = n.asked.filter((x) => x !== region);
    n.tasks.push({ region, during: t.idx, work: { seq: [leaving(from), { leaf: 'effect', t: t.idx }, entering(t.tgt, region)] } });
    return n;
  };
  /** Is the transition of `t` being performed: may no entry come now? */
  const performing = (t: Task): boolean => {
    if (t.during === undefined) return false;
    const tr = m.trs[t.during]!;
    if (tr.effect === undefined || (tr.trig === undefined && tr.guard === undefined)) return false;
    return m.states.get(tr.src)!.kind === 'simple' || !leavesOf(t.work).some((l) => l.leaf === 'exit');
  };
  const after = (g: Moment): Moment[] => {
    const out: Moment[] = [];
    g.tasks.forEach((t, i) => {
      for (const [l, rest] of next(t.work)) {
        if (l.leaf === 'enter' && g.tasks.some((u, k) => k !== i && performing(u))) continue;
        const n = copy(g);
        if (l.leaf === 'exit') {
          act(n, m.states.get(l.s)!.exit);
          const drop = (x: Stood): void => { x.kids = x.kids.filter((k) => k.s !== l.s); x.kids.forEach(drop); };
          drop(n.tree!);
        } else if (l.leaf === 'effect') { act(n, m.trs[l.t]!.effect); delete n.tasks[i]!.during; }
        else {
          act(n, m.states.get(l.s)!.entry);
          states.add(l.s);
          if (l.in === undefined) n.tree = { s: l.s, kids: [] }; else find(n.tree, l.in)!.kids.push({ s: l.s, kids: [] });
        }
        if (over(rest)) n.tasks.splice(i, 1); else n.tasks[i]!.work = rest;
        out.push(n);
      }
    });
    for (const r of g.asked) {
      const passed = { ...copy(g), asked: g.asked.filter((x) => x !== r) };
      if (!find(g.tree, r)) { out.push(passed); continue; }
      const c = standing(g, r);
      if (!c) continue;
      const may = m.trs.filter((t) => t.container === r && t.src === c.s && t.trig === g.event && holds(g, t.guard));
      if (may.length === 0) out.push(passed); else for (const t of may) out.push(take(g, r, c, t));
    }
    let due = false;
    for (const s of m.states.values()) {
      const c = s.kind === 'comp' ? standing(g, s.name) : undefined;
      if (c) for (const t of m.trs) if (t.container === s.name && t.src === c.s && t.trig === undefined && holds(g, t.guard)) { due = true; out.push(take(g, s.name, c, t)); }
    }
    if ((!due || anytime) && g.tasks.length === 0 && g.asked.length === 0) {
      for (const e of events) {
        const asked = [...m.states.values()].filter((s) => s.kind === 'comp' && find(g.tree, s.name) && m.trs.some((t) => t.container === s.name && t.trig === e)).map((s) => s.name);
        if (asked.length > 0) out.push({ ...copy(g), asked, event: e });
      }
    }
    return out;
  };
  const text = (g: Moment): string => JSON.stringify([g.tree, g.store, g.tasks.map((t) => JSON.stringify([t.region, t.work, t.during])).sort(), [...g.asked].sort(), g.asked.length > 0 ? g.event : 0]);
  const start: Moment = { tree: null, store: Object.fromEntries(m.vars.map((v) => [v, 0])), tasks: [{ region: '', work: entering(m.root.name) }], asked: [], event: null };
  const seen = new Set([text(start)]);
  for (const todo = [start]; todo.length > 0; ) {
    for (const n of after(todo.pop()!)) {
      const k = text(n);
      if (seen.has(k)) continue;
      seen.add(k);
      if (seen.size > cap) throw new TooManyOrders();
      todo.push(n);
    }
  }
  return { states, fired };
}
