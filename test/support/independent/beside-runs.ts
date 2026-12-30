/**
 * A state machine of a part with something beside it that changes the values it reads: a second machine of the part, or an action the
 * part performs, a machine of a part inside it whose value it reads by a path, the same machine in another instance, or the machine one
 * of whose states holds the part it is in. Printer, and a reader that gives every run of the two together.
 *
 * Reads: machines of simple states with entry, do and exit actions, transitions on an event or on none, a guard and an effect.
 * Written from SysML 7.17.6 and 7.18:
 *  - the part exhibits both machines and performs the action at once, and nothing puts a step of one before a step of another;
 *  - an event reaches both, for each is a whole of its own (`dispatchScope`, KerML 9.2.11.1), and one it does not accept is dropped. Each
 *    takes it when it is at rest; with `anytime` also before that, for the text does not say that it waits;
 *  - a do action goes on while its state is active: an event may come before it has given its value, and then it never does, or
 *    after that and before the action is over;
 *  - a part written in a state is there, and its machine runs, from when that state is entered until it is left, and anew each time;
 *  - a value given with `:=` is worked out once, when what has it begins (KerML 7.4.11): a part or a machine that a state holds takes it
 *    from what the values are each time that state is entered. Whether that is before the entry action of the state or after it is left
 *    open, so both are followed; a value of the part that is there from the start is taken before anything is performed;
 *  - a state that is of the definition of a machine has the states of that one: it opens in the first as it is entered, an event is taken by
 *    a transition inside it or by one out of it, and to leave it is to leave the state inside first (7.18.2, 7.18.3);
 *  - a transition with no trigger waits for the do action of its source, and comes before the next event.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
export type BVar = 'g' | 'y';
/** `q` is the value that starts from one of the others ({@link Beside.starts}). */
export type BName = BVar | 'q';
export type BAct = { v: BName; k: 'set'; d: number } | { v: BName; k: 'add'; d: number } | { v: BName; k: 'copy'; w: BName };
export interface BGuard { v: BName; op: '==' | '!=' | '<'; k: number }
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
  /** The machine asked about reads a value `q` of its part, or of its own, that starts from this one and so much more. */
  starts?: { from: BVar; plus: number; in: 'part' | 'machine' };
}

const MOD = 4;
type Named = (v: BName) => string;
const rhs = (a: BAct, as: Named): string => (a.k === 'set' ? `${a.d}` : a.k === 'add' ? `(${as(a.v)} + ${a.d}) % ${MOD}` : as(a.w));
const actText = (a: BAct, as: Named = (v) => v): string => `assign ${as(a.v)} := ${rhs(a, as)}`;

const stepText = (m: BMachine, t: BTransition, as: Named = (v) => v): string =>
  `transition ${t.name} first ${m.states[t.src]!.name}${t.trig === undefined ? '' : ` accept ${t.trig}`}${t.guard === undefined ? '' : ` if ${as(t.guard.v)} ${t.guard.op} ${t.guard.k}`}${t.effect === undefined ? '' : ` do ${actText(t.effect, as)}`} then ${m.states[t.tgt]!.name};`;

export function machineText(m: BMachine, as: Named = (v) => v, head = `exhibit state ${m.name}`, held: { in?: number; text: string; is?: number } = { text: '' }, has = ''): string {
  const state = (s: BState, i: number): string => `state ${s.name}${held.is === i ? ' : st' : ''} { ${(['entry', 'do', 'exit'] as const).map((p) => (s[p] === undefined ? '' : `${p} ${actText(s[p], as)}; `)).join('')}${held.in === i ? held.text : ''}}`;
  return `${head} { ${has}entry; then ${m.states[m.start]!.name}; ${m.states.map(state).join(' ')} ${m.trs.map((t) => stepText(m, t, as)).join(' ')} }`;
}
export function emitBeside(b: Beside): string {
  const act = b.action;
  const inside = act?.from === 'part' ? `perform action act { ${actText(act.act)}; }` : '';
  const G = 'attribute g : Integer := 0;', Y = 'attribute y : Integer := 0;';
  const q = b.starts === undefined ? '' : `attribute q : Integer := ${b.starts.plus === 0 ? b.starts.from : `(${b.starts.from} + ${b.starts.plus}) % ${MOD}`}; `;
  const [ofPart, ofMachine] = b.starts?.in === 'part' ? [q, ''] : ['', q];
  const asked = (head?: string): string => machineText(b.st, undefined, head, undefined, ofMachine);
  if (b.inner === true) return `part h { ${Y} part i { ${G} ${machineText(b.other!)} } ${machineText(b.st, (v) => (v === 'g' ? 'i.g' : v))} }`;
  if (b.by !== undefined) {
    const used = b.by === 'exhibit' ? { in: b.within!, text: 'part p { exhibit state u : st; } ' } : { text: '', is: b.within! };
    const other = b.other!, own = other.trs.length - (b.added ?? 0);
    const beside = b.added === undefined ? machineText(other, undefined, undefined, used)
      : `${machineText({ ...other, trs: other.trs.slice(0, own) }, undefined, 'state def K', used)} state def L :> K { ${other.trs.slice(own).map((t) => stepText(other, t)).join(' ')} } exhibit state k : L;`;
    return `part h { ${G} ${Y} ${asked('state def st')} ${beside} ${b.also === true ? 'part q { exhibit state w : st; }' : ''} }`;
  }
  if (b.within !== undefined) return `part h { ${G} ${Y} ${machineText(b.other!, undefined, undefined, { in: b.within, text: `part p { ${ofPart}${asked()} } ` })} }`;
  if (b.twice === 'parts') return `part h { ${G} ${Y} part p[2] { ${ofPart}${asked()} } }`;
  if (b.twice === 'definition') return `part h { ${G} ${Y} ${asked('state def st')} part p { exhibit state u : st; } part q { exhibit state w : st; } }`;
  const part = `part h { ${G} ${Y} ${ofPart}${b.other === undefined ? '' : machineText(b.other)} ${inside} ${asked()} }`;
  if (act?.from !== 'around') return part;
  // From the part around, `h.` stands before every name.
  return `part o { ${part} perform action far { assign h.${act.act.v} := ${act.act.k === 'copy' ? `h.${act.act.w}` : act.act.k === 'add' ? `(h.${act.act.v} + ${act.act.d}) % ${MOD}` : act.act.d}; } }`;
}

/** Where a machine stands; `NOT_THERE` while the part it is in is not. */
const NOT_THERE = -1;
interface At { s: number; /** How far its do action is: to come, its value given, or over. */ does: 'to come' | 'given' | 'over'; event: string | null }
interface Now { vars: Record<BVar, number>; /** The `q` of each machine. */ q: number[]; at: At[]; acting: boolean }

const valueOf = (n: Now, v: BName, i: number): number => (v === 'q' ? n.q[i]! : n.vars[v]);
const holds = (n: Now, g: BGuard | undefined, i: number): boolean => g === undefined || (g.op === '==' ? valueOf(n, g.v, i) === g.k : g.op === '!=' ? valueOf(n, g.v, i) !== g.k : valueOf(n, g.v, i) < g.k);
/** The machine `i` does `a`. */
function give(n: Now, a: BAct | undefined, i: number): void {
  if (a === undefined) return;
  const to = a.k === 'set' ? a.d : a.k === 'add' ? (valueOf(n, a.v, i) + a.d) % MOD : valueOf(n, a.w, i);
  if (a.v === 'q') n.q[i] = to; else n.vars[a.v] = to;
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
 * With `anytime` an event may come between two transitions that need none.
 */
export function everyRun(b: Beside, events: readonly string[], stays = false, anytime = false): { states: Set<string>; fired: Set<string>; values: Record<BName, Set<number>> } {
  const machines = b.twice !== undefined ? [b.st, b.st] : b.other === undefined ? [b.st] : b.also === true ? [b.st, b.other, b.st] : [b.st, b.other];
  /** The machines asked about: the first, and where the definition is used beside it the one of that use. */
  const asked = b.also === true ? [0, 2] : [0];
  const states = new Set<string>(); const fired = new Set<string>(); const values = { g: new Set<number>(), y: new Set<number>(), q: new Set<number>() };
  const seen = new Set<string>(); const todo: Now[] = [];
  const meet = (n: Now): void => {
    const k = JSON.stringify(n);
    if (seen.has(k)) return;
    seen.add(k); todo.push(n);
    for (const i of asked) {
      if (n.at[i]!.s === NOT_THERE) continue;
      states.add(b.st.states[n.at[i]!.s]!.name); values.g.add(n.vars.g); values.y.add(n.vars.y); values.q.add(n.q[i]!);
    }
  };
  const begin = (n: Now, i: number): void => { if (b.starts !== undefined) n.q[i] = (n.vars[b.starts.from] + b.starts.plus) % MOD; };
  /** With `first`, what a state holds takes its start value before the entry action of that state, else after it. */
  const enter = (n: Now, i: number, s: number, first: boolean): void => { const to = machines[i]!.states[s]!; const holder = i === 1 && b.within !== undefined;
    if (holder && s === b.within && first) begin(n, 0);
    give(n, to.entry, i); n.at[i] = { s, does: to.do !== undefined ? 'to come' : 'over', event: n.at[i]?.event ?? null };
    if (!holder) return;
    n.at[0] = { s: NOT_THERE, does: 'over', event: null };
    if (s !== b.within) return;
    if (!first) begin(n, 0);
    enter(n, 0, b.st.start, first);
  };
  const orders = b.starts === undefined ? [true] : [true, false];
  // All open before the first event, in any order; a machine begins as it opens, and the action beside it may have been performed by then.
  for (const order of machines.length === 1 ? [[0]] : b.also === true ? [[1, 2], [2, 1]] : b.within !== undefined ? [[1]] : [[0, 1], [1, 0]]) for (const first of orders) for (const acted of b.starts?.in === 'machine' && b.action !== undefined ? [false, true] : [false]) {
    const n: Now = { vars: { g: 0, y: 0, ...b.start }, q: machines.map(() => 0), at: machines.map((m) => ({ s: m.start, does: 'over', event: null })), acting: b.action !== undefined && !acted };
    machines.forEach((_, i) => begin(n, i));
    if (acted) give(n, b.action!.act, 0);
    for (const i of order) {
      if (b.starts?.in === 'machine' && machines[i] === b.st) begin(n, i);
      enter(n, i, machines[i]!.start, first);
    }
    meet(n);
  }
  const copy = (n: Now): Now => ({ vars: { ...n.vars }, q: [...n.q], at: n.at.map((a) => ({ ...a })), acting: n.acting });
  while (todo.length > 0) {
    const n = todo.pop()!;
    const take = (i: number, t: BTransition, ate: boolean): void => { for (const first of orders) {
      const x = copy(n);
      if (asked.includes(i)) fired.add(t.name);
      if (ate) x.at[i]!.event = null;
      // One event is taken once by a state and the states inside it.
      if (ate && b.by === 'state' && i < 2) x.at[1 - i]!.event = null;
      // Those inside are left first.
      if (b.by === 'state' && i === 1 && x.at[0]!.s !== NOT_THERE) { give(x, b.st.states[x.at[0]!.s]!.exit, 0); x.at[0] = { s: NOT_THERE, does: 'over', event: null }; }
      give(x, machines[i]!.states[t.src]!.exit, i); give(x, t.effect, i); enter(x, i, t.tgt, first);
      meet(x);
    } };
    if (n.acting) { const x = copy(n); give(x, b.action!.act, 0); x.acting = false; meet(x); }
    machines.forEach((m, i) => {
      const at = n.at[i]!;
      if (at.s === NOT_THERE) return;
      if (at.does === 'to come') { const x = copy(n); give(x, m.states[at.s]!.do, i); x.at[i]!.does = 'given'; meet(x); }
      if (at.does === 'given') { const x = copy(n); x.at[i]!.does = 'over'; meet(x); }
      const from = m.trs.filter((t) => t.src === at.s && holds(n, t.guard, i));
      const free = at.does !== 'over' ? [] : from.filter((t) => t.trig === undefined);
      for (const t of free) take(i, t, false);
      if (stays && i === 1 && at.s === b.within && at.event !== null) { const x = copy(n); x.at[i]!.event = null; meet(x); }
      if (at.event === null || (free.length > 0 && !anytime)) return;
      const on = from.filter((t) => t.trig === at.event);
      for (const t of on) take(i, t, true);
      if (on.length === 0 && (free.length === 0 || anytime)) { const x = copy(n); x.at[i]!.event = null; meet(x); }
    });
    if (n.at.every((a) => a.event === null)) for (const e of events) { const x = copy(n); for (const a of x.at) if (a.s !== NOT_THERE) a.event = e; meet(x); }
  }
  return { states, fired, values };
}
