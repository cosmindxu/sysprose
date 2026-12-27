/**
 * State machines drawn from a seed whose regions touch the same few values.
 *
 * Entries, exits, effects and guards all read and change them, many transitions have no trigger, so a guard may read what another
 * region holds only between two of its actions, and the outermost state often owns no transition itself. In the odd seeds the machine
 * is small and nothing is done as it opens, so what comes of it is what its regions do between each other on the events alone. Transitions stay within one
 * state, and one out of a state with states inside it has an event of its own, for what comes first of an outer and an inner
 * transition is another question. Follows no clause but the notation of SysML 7.18; what each does is worked out by ./region-runs.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import type { RAct, RGuard, RMachine, RState, RTransition } from './region-runs';

export function drawRegions(seed: number): RMachine {
  const d = new Draw(seed * 7919 + 13);
  const small = seed % 2 === 1;
  const vars = ['g', 'k'].slice(0, small ? 1 : 1 + d.upTo(2));
  const mod = 4;
  const states = new Map<string, RState>();
  const mkAct = (): RAct => {
    const x = d.next(); const v = d.of(vars);
    if (x < 0.5) return { v, k: 'set', d: d.upTo(mod) };
    const others = vars.filter((y) => y !== v);
    return x < 0.85 || others.length === 0 ? { v, k: 'add', d: 1 + d.upTo(mod - 1) } : { v, k: 'copy', w: d.of(others), d: d.upTo(mod) };
  };
  const mk = (parent: RState | undefined, name: string, kind: RState['kind'], depth: number): RState => {
    const s: RState = { name, kind, kids: [], parent };
    states.set(name, s);
    if (d.chance(0.45)) s.entry = mkAct();
    if (d.chance(small ? 0.6 : 0.4)) s.exit = mkAct();
    const kid = (k: RState['kind']): void => void s.kids.push(mk(s, `s${states.size}`, k, depth + 1));
    if (kind === 'par') for (let i = !small && d.chance(0.12) ? 3 : 2; i > 0; i--) kid('comp');
    if (kind === 'comp') {
      for (let i = !small && d.chance(0.3) ? 3 : 2; i > 0; i--) { const x = d.next(); kid(depth > 2 || x > 0.2 ? 'simple' : x < 0.1 ? 'par' : 'comp'); }
      s.start = d.of(s.kids).name;
    }
    return s;
  };
  // The outermost state is parallel, or holds a parallel state beside one or two plain ones.
  const parallel = small || d.chance(0.4);
  const root = parallel ? mk(undefined, 'st', 'par', 0) : mk(undefined, 'st', 'simple', 0);
  if (!parallel) {
    root.kind = 'comp';
    root.kids.push(mk(root, `s${states.size}`, 'par', 1));
    for (let i = 1 + d.upTo(2); i > 0; i--) root.kids.push(mk(root, `s${states.size}`, 'simple', 1));
    root.start = d.chance(0.7) ? root.kids[0]!.name : d.of(root.kids).name;
  }
  if (small) {
    const opens = (s: RState): void => { delete s.entry; for (const k of s.kids) if (s.kind === 'par' || k.name === s.start) opens(k); };
    opens(root);
  }
  const trs: RTransition[] = [];
  const depthOf = (s: RState): number => { let n = 0; for (let x = s.parent; x; x = x.parent) n++; return n; };
  for (const s of states.values()) {
    if (s.kind !== 'comp' || (s === root && root.start === root.kids[0]!.name && d.chance(0.3))) continue;
    for (let i = Math.max(1, Math.round(s.kids.length * (0.6 + d.next()))); i > 0; i--) {
      const src = d.of(s.kids); const tgt = d.of(s.kids);
      const tr: RTransition = { idx: trs.length, src: src.name, tgt: tgt.name, container: s.name };
      if (src.kind !== 'simple') tr.trig = `x${depthOf(src)}`;
      else if (!d.chance(small ? 0.45 : 0.35)) tr.trig = d.of(['e1', 'e2']);
      else if (tgt === src) continue;
      if (d.chance(tr.trig !== undefined ? 0.35 : small ? 0.9 : 0.6)) tr.guard = { v: d.of(vars), op: small ? '==' : d.of(['==', '!=', '<', '>='] as RGuard['op'][]), k: d.upTo(mod) };
      if (d.chance(small && tr.trig !== undefined ? 0.7 : 0.45)) tr.effect = mkAct();
      trs.push(tr);
    }
  }
  return { root, trs, states, vars, mod };
}
export const eventsOf = (m: RMachine): string[] => [...new Set(m.trs.flatMap((t) => t.trig ?? []))].sort();
