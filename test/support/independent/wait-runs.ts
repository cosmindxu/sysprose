/**
 * State machines drawn from a seed whose steps are waits (`accept after n [s]`) and events, with every run of each in whole seconds.
 *
 * A wait counts from the entry of the state it leads out of and is over once, at its last second; a transition is then taken before
 * time goes on (SysML v2 7.17.8, 7.18.3). An event may come at any second, and is taken by the innermost state that waits for it. Two
 * waits over in the same second come in either order. A step leaves its source, with all inside it, and enters its target anew.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';

interface State { name: string; kids: State[]; parent?: State }
interface Step { name: string; from: State; to: State; after?: number; on?: string; iff?: number; set?: number }
export interface WaitMachine { text: string; states: string[]; steps: string[]; /** Those some run stands in, or takes. */ reached: Set<string>; follow: (seen: readonly Seen[], next: number | undefined) => string | undefined }

/** What a run shows at one time: the innermost state, `q`, and what was taken there, in order. */
export interface Seen { clock: number; event: string | null; state: string; q: number; taken: string[] }

/**
 * Two rows of states side by side in a state that may be left as a whole, each step a wait or an event: every run in whole seconds.
 * No guard and no value, so the two only share the time.
 */
export function drawSideBySide(seed: number): Pick<WaitMachine, 'text' | 'states' | 'steps' | 'reached'> {
  const d = new Draw(seed * 7793 + 11);
  interface Move { name: string; to: number; after?: number }
  let n = 0;
  const move = (to: number, waits: number): Move => ({ name: `t${n++}`, to, ...(d.chance(waits) ? { after: 1 + d.upTo(6) } : {}) });
  const rows = ['a', 'b'].map((row) => {
    const size = 2 + d.upTo(3);
    const moves: Move[][] = Array.from({ length: size }, () => []);
    for (let i = 1; i < size; i++) moves[d.upTo(i)]!.push(move(i, 0.8));
    if (d.chance(0.5)) moves[d.upTo(size)]!.push(move(d.upTo(size), 0.7));
    return { row, moves };
  });
  const whole = d.chance(0.7) ? move(0, 0.8) : undefined;
  const accept = (m: Move): string => (m.after === undefined ? `accept E${m.name}` : `accept after ${m.after} [s]`);
  const text = `part h { exhibit state m { entry; then p; state p parallel { ${rows.map(({ row, moves }) => `state ${row} { entry; then ${row}0; ${moves.map((_, i) => `state ${row}${i};`).join(' ')} ${moves.map((ms, i) => ms.map((m) => `transition ${m.name} first ${row}${i} ${accept(m)} then ${row}${m.to};`).join(' ')).join(' ')} }`).join(' ')} } state f; ${whole === undefined ? '' : `transition ${whole.name} first p ${accept(whole)} then f;`} } } ${Array.from({ length: n }, (_, i) => `item def Et${i};`).join(' ')}`;
  const reached = new Set(['p', 'a', 'b']);
  const seen = new Set<string>();
  // Where each row stands and for how long, and how long the whole has been entered.
  const open: number[][] = [[0, 0, 0, 0, 0]];
  while (open.length > 0) {
    const [a, aAge, b, bAge, age] = open.pop()! as [number, number, number, number, number];
    const key = [a, aAge, b, bAge, age].join();
    if (seen.has(key)) continue;
    seen.add(key);
    reached.add(`a${a}`).add(`b${b}`);
    let due = false;
    const goes = (m: Move, since: number, then?: number[]): void => {
      if (m.after !== undefined && m.after !== since) return;
      due ||= m.after !== undefined;
      reached.add(m.name);
      if (then === undefined) reached.add('f');
      else open.push(then);
    };
    for (const m of rows[0]!.moves[a]!) goes(m, aAge, [m.to, 0, b, bAge, age]);
    for (const m of rows[1]!.moves[b]!) goes(m, bAge, [a, aAge, m.to, 0, age]);
    if (whole !== undefined) goes(whole, age);
    if (!due) open.push([a, Math.min(aAge + 1, 8), b, Math.min(bAge + 1, 8), Math.min(age + 1, 8)]);
  }
  return { text, states: ['p', 'f', ...rows.flatMap(({ row, moves }) => [row, ...moves.map((_, i) => `${row}${i}`)])], steps: Array.from({ length: n }, (_, i) => `t${i}`), reached };
}

export function drawWaits(seed: number): WaitMachine {
  const d = new Draw(seed * 6301 + 7);
  const all: State[] = [];
  const mk = (name: string, parent?: State): State => {
    const s: State = { name, kids: [], ...(parent === undefined ? {} : { parent }) };
    all.push(s);
    return s;
  };
  const top = Array.from({ length: 2 + d.upTo(3) }, (_, i) => mk(`s${i}`));
  if (seed % 2 === 0) {
    const holder = d.of(top);
    for (let i = 0; i < 2 + d.upTo(2); i++) holder.kids.push(mk(`i${i}`, holder));
  }
  const steps: Step[] = [];
  // Every state that is not entered of itself has a step into it, from one drawn before it: what is missed is missed for its times.
  const entered = all.filter((x) => x !== top[0] && x !== x.parent?.kids[0]);
  const more = d.upTo(3);
  for (let i = 0; i < entered.length + more; i++) {
    const goal = entered[i];
    const from = goal === undefined ? d.of(all) : d.of(goal.parent === undefined ? [...top.slice(0, top.indexOf(goal)), ...all.filter((x) => x.parent !== undefined && top.indexOf(x.parent) < top.indexOf(goal))] : goal.parent.kids.slice(0, goal.parent.kids.indexOf(goal)));
    const to = goal ?? d.of(from.parent === undefined ? top : d.chance(0.6) ? from.parent.kids : top);
    const s: Step = { name: `t${i}`, from, to };
    if (d.chance(0.75)) s.after = 1 + d.upTo(6);
    else s.on = d.of(['E', 'F']);
    if (d.chance(0.25)) s.iff = d.upTo(2);
    if (d.chance(0.2)) s.set = d.upTo(2);
    steps.push(s);
  }
  const write = (s: State): string => (s.kids.length === 0 ? `state ${s.name};` : `state ${s.name} { entry; then ${s.kids[0]!.name}; ${s.kids.map(write).join(' ')} ${out(s)} }`);
  const path = (s: State): string => (s.parent === undefined ? s.name : `${s.parent.name}.${s.name}`);
  const line = (t: Step, inside: boolean): string =>
    `transition ${t.name} first ${inside ? t.from.name : path(t.from)} accept ${t.after === undefined ? t.on : `after ${t.after} [s]`}${t.iff === undefined ? '' : ` if q == ${t.iff}`}${t.set === undefined ? '' : ` do assign q := ${t.set}`} then ${inside ? t.to.name : path(t.to)};`;
  const inner = (t: Step): boolean => t.from.parent !== undefined && t.from.parent === t.to.parent;
  function out(s: State): string {
    return steps.filter((t) => inner(t) && t.from.parent === s).map((t) => line(t, true)).join(' ');
  }
  const text = `part h { attribute q : Integer := 0; exhibit state m { entry; then s0; ${top.map(write).join(' ')} ${steps.filter((t) => !inner(t)).map((t) => line(t, false)).join(' ')} } }`;

  const enter = (s: State): State[] => (s.kids.length === 0 ? [s] : [s, ...enter(s.kids[0]!)]);
  /** The active states, outermost first, how long each has been entered, and what `q` is. */
  interface Now { at: { s: State; age: number }[]; q: number }
  const take = (n: Now, t: Step): Now => {
    const keep = t.to.parent === undefined || t.from.parent !== t.to.parent ? 0 : 1;
    return { at: [...n.at.slice(0, keep), ...enter(t.to).map((s) => ({ s, age: 0 }))], q: t.set ?? n.q };
  };
  const reached = new Set<string>();
  const seen = new Set<string>();
  const open: Now[] = [{ at: enter(top[0]!).map((s) => ({ s, age: 0 })), q: 0 }];
  while (open.length > 0) {
    const n = open.pop()!;
    const key = `${n.q}|${n.at.map((a) => `${a.s.name}:${a.age}`).join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const a of n.at) reached.add(a.s.name);
    const go = (t: Step): void => void (reached.add(t.name), open.push(take(n, t)));
    const holds = (t: Step): boolean => t.iff === undefined || t.iff === n.q;
    for (const e of ['E', 'F']) {
      const waiting = [...n.at].reverse().map((a) => steps.filter((t) => t.from === a.s && t.on === e && holds(t))).find((ts) => ts.length > 0);
      waiting?.forEach(go);
    }
    const due = n.at.flatMap((a) => steps.filter((t) => t.from === a.s && t.after === a.age));
    due.filter(holds).forEach(go);
    // A wait whose guard is false in its last second is over with nothing taken.
    if (!due.some(holds)) open.push({ q: n.q, at: n.at.map((a) => ({ s: a.s, age: Math.min(a.age + 1, 8) })) });
  }
  /**
   * Is `seen` a run of the machine, each step at its time, and is `next` when the first wait still open is over? What it does otherwise,
   * else `undefined`. Of the orders the text leaves open every one is followed.
   */
  const follow = (seen: readonly Seen[], next: number | undefined): string | undefined => {
    const wait = (n: Now): number => Math.min(...n.at.flatMap((a) => steps.filter((t) => t.from === a.s && t.after !== undefined && t.after > a.age).map((t) => t.after! - a.age)));
    let now: Now[] = [{ at: enter(top[0]!).map((s) => ({ s, age: 0 })), q: 0 }];
    let clock = 0;
    for (const [i, s] of seen.entries()) {
      const passed = s.clock - clock;
      if (i > 0 && s.event === null && passed <= 0) return `step ${i}: no time passes`;
      if (now.every((n) => wait(n) < passed)) return `step ${i}: the clock goes to ${s.clock}, past a wait that is over at ${clock + Math.min(...now.map(wait))}`;
      let some: { n: Now; taken: string[] }[] = now.filter((n) => wait(n) >= passed).map((n) => ({ n: { q: n.q, at: n.at.map((a) => ({ s: a.s, age: a.age + passed })) }, taken: [] }));
      if (s.event !== null)
        some = some.flatMap(({ n }) => {
          const by = [...n.at].reverse().map((a) => steps.filter((t) => t.from === a.s && t.on === s.event && (t.iff === undefined || t.iff === n.q))).find((ts) => ts.length > 0);
          return by === undefined ? [{ n, taken: [] }] : by.map((t) => ({ n: take(n, t), taken: [t.name] }));
        });
      else if (i > 0) {
        const rest: typeof some = [];
        for (let one = some.pop(); one !== undefined; one = some.pop()) {
          const due = one.n.at.flatMap((a) => steps.filter((t) => t.from === a.s && t.after === a.age && (t.iff === undefined || t.iff === one!.n.q)));
          if (due.length === 0) rest.push(one);
          for (const t of due) some.push({ n: take(one.n, t), taken: [...one.taken, t.name] });
        }
        some = rest;
      }
      const like = some.filter(({ n, taken }) => n.at.at(-1)!.s.name === s.state && n.q === s.q && taken.join() === s.taken.join());
      if (like.length === 0) return `step ${i} at ${s.clock}: ${s.state} q=${s.q} by [${s.taken.join()}]; the text gives ${some.map(({ n, taken }) => `${n.at.at(-1)!.s.name} q=${n.q} by [${taken.join()}]`).join(' or ')}`;
      now = like.map(({ n }) => n);
      clock = s.clock;
    }
    const open = now.map((n) => clock + wait(n));
    return open.some((t) => (next === undefined ? t === Infinity : t === next)) ? undefined : `ends with the next wait over at ${next}; the text gives ${open.join(' or ')}`;
  };
  return { text, follow, states: all.map((s) => s.name), steps: steps.map((t) => t.name), reached };
}
