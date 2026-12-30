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
export interface WaitMachine { text: string; states: string[]; steps: string[]; /** Those some run stands in, or takes. */ reached: Set<string> }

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
  return { text, states: all.map((s) => s.name), steps: steps.map((t) => t.name), reached };
}
