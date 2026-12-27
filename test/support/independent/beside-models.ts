/**
 * Machines drawn from a seed that read values something beside them changes: a second machine of the same part, or an action performed
 * by the part or by the one around it, a machine of a part inside it whose value they read by a path, themselves in another
 * instance, or the machine one of whose states holds their part or is of them; in some nothing does, and only their own do actions leave a value
 * open. In some they read a value that starts from one of these when what has it begins. What they do is worked out by ./beside-runs.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import type { BAct, BGuard, BMachine, Beside, BState, BTransition, BVar } from './beside-runs';

export const BESIDE_EVENTS = ['e1', 'e2', 'e3'];

/** The models of {@link drawWithout}, some with a value `q` that starts from another: with dice of its own, so that the rest stays as it was. */
export function drawBeside(seed: number): Beside {
  const b = drawWithout(seed);
  const d = new Draw(seed * 9001 + 7);
  if (b.inner === true || !d.chance(b.within === undefined ? 0.2 : 0.45)) return b;
  // The guard that asks for what the machine around it sets, where there is one, is the last.
  const asks = b.st.trs.filter((t) => t.guard !== undefined);
  const last = asks.at(-1);
  if (last === undefined) return b;
  const from = last.guard!.v as BVar;
  const plus = d.chance(0.7) ? 0 : 1 + d.upTo(3);
  last.guard = { ...last.guard!, v: 'q', k: (last.guard!.k + plus) % 4 };
  for (const t of asks) if (t !== last && d.chance(0.3)) t.guard = { ...t.guard!, v: 'q' };
  for (const t of b.st.trs) if (t.effect !== undefined && d.chance(0.25)) t.effect = d.chance(0.5) ? { v: 'q', k: 'set', d: d.upTo(4) } : { v: from, k: 'copy', w: 'q' };
  return { ...b, starts: { from, plus, in: b.by !== undefined || b.twice === 'definition' || d.chance(0.5) ? 'machine' : 'part' } };
}

function drawWithout(seed: number): Beside {
  const d = new Draw(seed * 6007 + 5);
  const vars: BVar[] = ['g', 'y'];
  const mkAct = (): BAct => {
    const x = d.next(); const v = d.of(vars);
    return x < 0.6 ? { v, k: 'set', d: d.upTo(4) } : x < 0.8 ? { v, k: 'add', d: 1 + d.upTo(3) } : { v, k: 'copy', w: v === 'g' ? 'y' : 'g' };
  };
  const machine = (name: string, letter: string, size: number, acts: number, events: readonly string[]): BMachine => {
    const states: BState[] = [];
    for (let i = 0; i < size; i++) {
      const s: BState = { name: `${letter}${i}` };
      for (const p of ['entry', 'do', 'exit'] as const) if (d.chance(acts)) s[p] = mkAct();
      states.push(s);
    }
    const trs: BTransition[] = [];
    for (let i = size + d.upTo(size); i > 0; i--) {
      const t: BTransition = { name: `${letter}t${trs.length}`, src: d.upTo(size), tgt: d.upTo(size) };
      if (d.chance(0.75) || t.src === t.tgt) t.trig = d.of(events);
      if (d.chance(0.55)) t.guard = { v: d.of(vars), op: d.of(['==', '!=', '<'] as BGuard['op'][]), k: d.upTo(4) };
      if (d.chance(0.3)) t.effect = mkAct();
      trs.push(t);
    }
    return { name, states, start: 0, trs };
  };
  const st = machine('st', 's', 3 + d.upTo(3), 0.15, BESIDE_EVENTS);
  // (From fifty thousand on, the machine is a definition that a part in a state exhibits, or that a state is of.)
  if (seed >= 50_000) {
    const by = d.of(['exhibit', 'state'] as const);
    const other = machine('k', 'k', 2 + d.upTo(2), 0.12, BESIDE_EVENTS);
    const within = d.chance(0.25) ? 0 : 1 + d.upTo(other.states.length - 1);
    // When a state with states inside has completed is left open by the text: none is left for that.
    if (by === 'state') for (const t of other.trs) if (t.src === within) t.trig ??= d.of(BESIDE_EVENTS);
    const v = d.of(vars);
    other.trs.push({ name: `kt${other.trs.length}`, src: 0, tgt: within === 0 ? 1 : within, trig: d.of(BESIDE_EVENTS), effect: { v, k: 'set', d: 1 + d.upTo(3) } });
    if (d.chance(0.7)) other.trs.push({ name: `kt${other.trs.length}`, src: within === 0 ? 1 : within, tgt: 0, trig: d.of(BESIDE_EVENTS) });
    st.trs.push({ name: `st${st.trs.length}`, src: 0, tgt: 1 + d.upTo(st.states.length - 1), trig: d.of(BESIDE_EVENTS), guard: { v, op: d.of(['==', '!='] as const), k: d.upTo(2) } });
    const also = d.chance(0.25) ? { also: true } : {};
    const added = d.chance(0.35) ? { added: 1 + d.upTo(other.trs.length) } : {};
    // In some, the machine alone changes what it reads: it finds what it left itself where it is entered again.
    if (d.chance(0.4)) { for (const s of other.states) { delete s.entry; delete s.do; delete s.exit; } for (const t of other.trs) delete t.effect; }
    return { st, other, within, by, ...also, ...added };
  }
  // (From a thousand on, a seed is of one of the three kinds that came later: those below keep the models they had.)
  if (seed >= 1000) {
    const kind = d.of(['twice', 'within', 'inner'] as const);
    if (kind === 'within') {
      const other = machine('k', 'k', 2 + d.upTo(2), 0.12, BESIDE_EVENTS);
      const within = d.upTo(other.states.length);
      if (within === 0) return { st, other, within };
      // One way at least leads there and changes a value first, which a way of the machine there asks for.
      const v = d.of(vars);
      other.trs.push({ name: `kt${other.trs.length}`, src: 0, tgt: within, trig: d.of(BESIDE_EVENTS), effect: { v, k: 'set', d: 1 + d.upTo(3) } });
      st.trs.push({ name: `st${st.trs.length}`, src: 0, tgt: 1 + d.upTo(st.states.length - 1), trig: d.of(BESIDE_EVENTS), guard: { v, op: '==', k: d.upTo(4) } });
      return { st, other, within };
    }
    if (kind === 'twice') return { st, twice: d.of(['parts', 'definition'] as const) };
    // What is read by a path is not assigned by one: the tool does not perform that.
    const reads = (a: BAct | undefined): BAct | undefined => (a === undefined || a.v === 'y' ? a : a.k === 'copy' ? { v: 'y', k: 'copy', w: 'g' } : { ...a, v: 'y' });
    for (const s of st.states) for (const p of ['entry', 'do', 'exit'] as const) if (s[p] !== undefined) s[p] = reads(s[p]);
    for (const t of st.trs) if (t.effect !== undefined) t.effect = reads(t.effect);
    return { st, inner: true, other: machine('k', 'k', 2 + d.upTo(2), 0.12, BESIDE_EVENTS.slice(d.upTo(2))) };
  }
  const how = d.next();
  if (how < 0.5) return { st, other: machine('k', 'k', 2 + d.upTo(2), 0.12, BESIDE_EVENTS.slice(d.upTo(2))) };
  if (how < 0.75) return { st, action: { act: mkAct(), from: d.of(['part', 'around'] as const) } };
  return { st };
}
