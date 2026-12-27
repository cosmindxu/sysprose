/**
 * A state machine of a part with something beside it that changes the values it reads: a second machine of the part, or an action the
 * part performs, a machine of a part inside it whose value it reads by a path, the same machine in another instance, or the machine one
 * of whose states holds the part it is in. Printer, and a reader that gives every run of the two together.
 *
 * Reads: machines of simple states with entry, do and exit actions, transitions on an event or on none, a guard and an effect.
 * Written from SysML 7.17.6 and 7.18:
 *  - the part exhibits both machines and performs the action at once, and nothing puts a step of one before a step of another;
 *  - an event reaches both, each when it is at rest, and one it does not accept is dropped;
 *  - a do action goes on while its state is active: an event may come before it has given its value, and then it never does, or
 *    after that and before the action is over;
 *  - a part written in a state is there, and its machine runs, from when that state is entered until it is left, and anew each time;
 *  - a state that is of the definition of a machine has the states of that one: it opens in the first as it is entered, an event is taken by
 *    a transition inside it or by one out of it, and to leave it is to leave the state inside first (7.18.2, 7.18.3);
 *  - a transition with no trigger waits for the do action of its source, and comes before the next event.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
export type BVar = 'g' | 'y';
export type BAct = { v: BVar; k: 'set'; d: number } | { v: BVar; k: 'add'; d: number } | { v: BVar; k: 'copy'; w: BVar };
export interface BGuard { v: BVar; op: '==' | '!=' | '<'; k: number }
export interface BState { name: string; entry?: BAct; do?: BAct; exit?: BAct }
export interface BTransition { name: string; src: number; tgt: number; trig?: string; guard?: BGuard; effect?: BAct }
export interface BMachine { name: string; states: BState[]; start: number; trs: BTransition[] }
/** The machine asked about, what runs beside it, and how the action writes what it changes. */
export interface Beside {
  st: BMachine;
  other?: BMachine;
  /** `g` and the other machine are in a part inside, and the machine asked about reads `i.g`. */
  inner?: boolean;
  action?: { act: BAct; from: 'part' | 'around' };
  /** The machine is there twice: in a part that is there twice, or as a definition used in two parts. */
  twice?: 'parts' | 'definition';
  /** The state of the other machine that holds the part the machine asked about is in. */
  within?: number;
  /** The machine is a definition there: a usage in that part is of it, or the state itself is (SysML 7.18.2: it is then a state with states of its own). */
  by?: 'exhibit' | 'state';
  /** Another part, there from the start, exhibits the definition as well. */
  also?: boolean;
  /** So many of the other machine's transitions, its last, are written in a kind of the definition that has the rest, and it is of that kind (SysML 7.6.3: it has them all). */
  added?: number;
  /** What the values start from, where that is not 0. */
  start?: Record<BVar, number>;
}

const MOD = 4;
type Named = (v: BVar) => string;
const rhs = (a: BAct, as: Named): string => (a.k === 'set' ? `${a.d}` : a.k === 'add' ? `(${as(a.v)} + ${a.d}) % ${MOD}` : as(a.w));
const actText = (a: BAct, as: Named = (v) => v): string => `assign ${as(a.v)} := ${rhs(a, as)}`;

const stepText = (m: BMachine, t: BTransition, as: Named = (v) => v): string =>
  `transition ${t.name} first ${m.states[t.src]!.name}${t.trig === undefined ? '' : ` accept ${t.trig}`}${t.guard === undefined ? '' : ` if ${as(t.guard.v)} ${t.guard.op} ${t.guard.k}`}${t.effect === undefined ? '' : ` do ${actText(t.effect, as)}`} then ${m.states[t.tgt]!.name};`;

export function machineText(m: BMachine, as: Named = (v) => v, head = `exhibit state ${m.name}`, held: { in?: number; text: string; is?: number } = { text: '' }): string {
  const state = (s: BState, i: number): string => `state ${s.name}${held.is === i ? ' : st' : ''} { ${(['entry', 'do', 'exit'] as const).map((p) => (s[p] === undefined ? '' : `${p} ${actText(s[p], as)}; `)).join('')}${held.in === i ? held.text : ''}}`;
  return `${head} { entry; then ${m.states[m.start]!.name}; ${m.states.map(state).join(' ')} ${m.trs.map((t) => stepText(m, t, as)).join(' ')} }`;
}
export function emitBeside(b: Beside): string {
  const act = b.action;
  const inside = act?.from === 'part' ? `perform action act { ${actText(act.act)}; }` : '';
  const G = 'attribute g : Integer := 0;', Y = 'attribute y : Integer := 0;';
  if (b.inner === true) return `part h { ${Y} part i { ${G} ${machineText(b.other!)} } ${machineText(b.st, (v) => (v === 'g' ? 'i.g' : v))} }`;
  if (b.by !== undefined) {
    const used = b.by === 'exhibit' ? { in: b.within!, text: 'part p { exhibit state u : st; } ' } : { text: '', is: b.within! };
    const other = b.other!, own = other.trs.length - (b.added ?? 0);
    const beside = b.added === undefined ? machineText(other, undefined, undefined, used)
      : `${machineText({ ...other, trs: other.trs.slice(0, own) }, undefined, 'state def K', used)} state def L :> K { ${other.trs.slice(own).map((t) => stepText(other, t)).join(' ')} } exhibit state k : L;`;
    return `part h { ${G} ${Y} ${machineText(b.st, undefined, 'state def st')} ${beside} ${b.also === true ? 'part q { exhibit state w : st; }' : ''} }`;
  }
  if (b.within !== undefined) return `part h { ${G} ${Y} ${machineText(b.other!, undefined, undefined, { in: b.within, text: `part p { ${machineText(b.st)} } ` })} }`;
  if (b.twice === 'parts') return `part h { ${G} ${Y} part p[2] { ${machineText(b.st)} } }`;
  if (b.twice === 'definition') return `part h { ${G} ${Y} ${machineText(b.st, undefined, 'state def st')} part p { exhibit state u : st; } part q { exhibit state w : st; } }`;
  const part = `part h { ${G} ${Y} ${b.other === undefined ? '' : machineText(b.other)} ${inside} ${machineText(b.st)} }`;
  if (act?.from !== 'around') return part;
  // From the part around, `h.` stands before every name.
  return `part o { ${part} perform action far { assign h.${act.act.v} := ${act.act.k === 'copy' ? `h.${act.act.w}` : act.act.k === 'add' ? `(h.${act.act.v} + ${act.act.d}) % ${MOD}` : act.act.d}; } }`;
}

/** Where a machine stands; `NOT_THERE` while the part it is in is not. */
const NOT_THERE = -1;
interface At { s: number; /** How far its do action is: to come, its value given, or over. */ does: 'to come' | 'given' | 'over'; event: string | null }
interface Now { vars: Record<BVar, number>; at: At[]; acting: boolean }

const holds = (n: Now, g: BGuard | undefined): boolean => g === undefined || (g.op === '==' ? n.vars[g.v] === g.k : g.op === '!=' ? n.vars[g.v] !== g.k : n.vars[g.v] < g.k);
function give(n: Now, a: BAct | undefined): void {
  if (a === undefined) return;
  n.vars[a.v] = a.k === 'set' ? a.d : a.k === 'add' ? (n.vars[a.v] + a.d) % MOD : n.vars[a.w];
}

/**
 * May the machine go round without end on transitions that need no event? A run then never comes to the next one, and the tool gives
 * up after a number of them, which the standard does not know.
 */
export function goesRound(m: BMachine): boolean {
  const free = m.trs.filter((t) => t.trig === undefined);
  const from = (s: number, path: readonly number[]): boolean => path.includes(s) || free.some((t) => t.src === s && from(t.tgt, [...path, s]));
  return m.states.some((_, i) => from(i, []));
}

/**
 * Every state the first machine stands in on some run, every transition it takes, and every pair of values met while it is there. With
 * `stays`, the state that holds its part may also stay active where an event would leave it: what is reached "while that state is active".
 */
export function everyRun(b: Beside, events: readonly string[], stays = false): { states: Set<string>; fired: Set<string>; values: Record<BVar, Set<number>> } {
  const machines = b.twice !== undefined ? [b.st, b.st] : b.other === undefined ? [b.st] : b.also === true ? [b.st, b.other, b.st] : [b.st, b.other];
  /** The machines asked about: the first, and where the definition is used beside it the one of that use. */
  const asked = b.also === true ? [0, 2] : [0];
  const states = new Set<string>(); const fired = new Set<string>(); const values = { g: new Set<number>(), y: new Set<number>() };
  const seen = new Set<string>(); const todo: Now[] = [];
  const meet = (n: Now): void => {
    const k = JSON.stringify(n);
    if (seen.has(k)) return;
    seen.add(k); todo.push(n);
    for (const i of asked) {
      if (n.at[i]!.s === NOT_THERE) continue;
      states.add(b.st.states[n.at[i]!.s]!.name); values.g.add(n.vars.g); values.y.add(n.vars.y);
    }
  };
  const enter = (n: Now, i: number, s: number): void => { const to = machines[i]!.states[s]!; give(n, to.entry); n.at[i] = { s, does: to.do !== undefined ? 'to come' : 'over', event: n.at[i]?.event ?? null };
    if (i !== 1 || b.within === undefined) return;
    n.at[0] = { s: NOT_THERE, does: 'over', event: null };
    if (s === b.within) enter(n, 0, b.st.start);
  };
  // All open before the first event, in any order.
  for (const order of machines.length === 1 ? [[0]] : b.also === true ? [[1, 2], [2, 1]] : b.within !== undefined ? [[1]] : [[0, 1], [1, 0]]) {
    const n: Now = { vars: { g: 0, y: 0, ...b.start }, at: machines.map((m) => ({ s: m.start, does: 'over', event: null })), acting: b.action !== undefined };
    for (const i of order) enter(n, i, machines[i]!.start);
    meet(n);
  }
  const copy = (n: Now): Now => ({ vars: { ...n.vars }, at: n.at.map((a) => ({ ...a })), acting: n.acting });
  while (todo.length > 0) {
    const n = todo.pop()!;
    const take = (i: number, t: BTransition, ate: boolean): void => {
      const x = copy(n);
      if (asked.includes(i)) fired.add(t.name);
      if (ate) x.at[i]!.event = null;
      // One event is taken once by a state and the states inside it.
      if (ate && b.by === 'state' && i < 2) x.at[1 - i]!.event = null;
      // Those inside are left first.
      if (b.by === 'state' && i === 1 && x.at[0]!.s !== NOT_THERE) { give(x, b.st.states[x.at[0]!.s]!.exit); x.at[0] = { s: NOT_THERE, does: 'over', event: null }; }
      give(x, machines[i]!.states[t.src]!.exit); give(x, t.effect); enter(x, i, t.tgt);
      meet(x);
    };
    if (n.acting) { const x = copy(n); give(x, b.action!.act); x.acting = false; meet(x); }
    machines.forEach((m, i) => {
      const at = n.at[i]!;
      if (at.s === NOT_THERE) return;
      if (at.does === 'to come') { const x = copy(n); give(x, m.states[at.s]!.do); x.at[i]!.does = 'given'; meet(x); }
      if (at.does === 'given') { const x = copy(n); x.at[i]!.does = 'over'; meet(x); }
      const from = m.trs.filter((t) => t.src === at.s && holds(n, t.guard));
      const free = at.does !== 'over' ? [] : from.filter((t) => t.trig === undefined);
      for (const t of free) take(i, t, false);
      if (stays && i === 1 && at.s === b.within && at.event !== null) { const x = copy(n); x.at[i]!.event = null; meet(x); }
      if (at.event === null || free.length > 0) return;
      const on = from.filter((t) => t.trig === at.event);
      for (const t of on) take(i, t, true);
      if (on.length === 0) { const x = copy(n); x.at[i]!.event = null; meet(x); }
    });
    if (n.at.every((a) => a.event === null)) for (const e of events) { const x = copy(n); for (const a of x.at) if (a.s !== NOT_THERE) a.event = e; meet(x); }
  }
  return { states, fired, values };
}
