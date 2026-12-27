/**
 * State machines drawn from a seed, with the events and the time they are given.
 *
 * Nested and parallel states, guards over a counter that entries, exits and effects move, `after`, and transitions to `done`.
 * Follows no clause but the notation of SysML 7.18; what each does is worked out by ./machine-runs.
 *
 * It must NEVER import from `src/semantics`, nor from anywhere in `src/` (`test/unit/independent-imports.test.ts` checks it).
 */
import { Draw } from './draw';
import type { Act, Guard, Machine, St, Step, Tr } from './machine-runs';

export interface MachineOptions { noParCompletion?: boolean; unit?: boolean; parStart?: boolean; logless?: boolean; par?: number; timers?: number; completion?: number; doProb?: number; deep?: number; done?: number }
export function drawMachine(seed: number, o: MachineOptions = {}): { m: Machine; steps: Step[] } {
  const d = new Draw(seed); const r = (): number => d.next(); const pick = <A,>(xs: readonly A[]): A => d.of(xs); const chance = (p: number): boolean => d.chance(p);
  let n = 0; let digit = 0;
  const states = new Map<string, St>();
  const mkAct = (): Act => (o.logless || chance(0.25) ? (chance(0.5) ? { v: 'g', k: 'add', d: 1 + Math.floor(r() * 3) } : { v: 'g', k: 'set', d: Math.floor(r() * 4) }) : { v: 'x', k: 'log', d: 1 + (digit++ % 6) });
  const logAct = (): Act => ({ v: 'x', k: 'log', d: 1 + (digit++ % 6) });
  const mk = (parent: St | undefined, depth: number, forceKind?: St['kind']): St => {
    const kind: St['kind'] = forceKind ?? (depth < 2 && chance(o.deep ?? 0.3) ? 'comp' : depth === 0 && chance(o.par ?? 0.12) ? 'par' : 'simple');
    const s: St = { name: `s${++n}`, kind, kids: [], parent };
    states.set(s.name, s);
    if (chance(0.5)) s.entry = mkAct();
    if (chance(0.5)) s.exit = mkAct();
    if (kind === 'simple' && !o.logless && chance(o.doProb ?? 0.15)) s.do = logAct();
    if (kind === 'comp') { const k = 1 + Math.floor(r() * 3); for (let i = 0; i < k; i++) s.kids.push(mk(s, depth + 1)); s.start = pick(s.kids).name; }
    if (kind === 'par') { const k = 2; for (let i = 0; i < k; i++) { const reg = mk(s, 5, 'comp'); s.kids.push(reg); } }
    return s;
  };
  const root: St = { name: 'st', kind: 'comp', kids: [] };
  states.set('st', root);
  if (chance(0.5)) root.entry = mkAct();
  if (chance(0.4)) root.exit = mkAct();
  const top = 2 + Math.floor(r() * 3);
  for (let i = 0; i < top; i++) root.kids.push(mk(root, 0));
  root.start = (o.parStart ? root.kids.find((k) => k.kind === 'par') : undefined)?.name ?? pick(root.kids).name;
  const all = [...states.values()].filter((s) => s !== root);
  const isRegion = (s: St): boolean => s.parent?.kind === 'par';
  const regionOf = (s: St): St | undefined => { for (let x: St | undefined = s; x; x = x.parent) if (isRegion(x)) return x; return undefined; };
  const anc = (s: St): St[] => { const out: St[] = []; for (let x = s.parent; x; x = x.parent) out.push(x); return out; };
  const trs: Tr[] = [];
  const count = Math.max(1, Math.round(all.length * (0.8 + r())));
  for (let i = 0; i < count; i++) {
    const src = pick(all.filter((s) => !isRegion(s)));
    const reg = regionOf(src);
    let tgt: string; let container: string;
    if (chance(o.done ?? 0.12) && src.parent!.kind !== 'par') { tgt = 'done'; container = src.parent!.name; }
    else {
      const cands = all.filter((s) => !isRegion(s) && regionOf(s) === reg && !(o.parStart && s.kind === 'par'));
      if (cands.length === 0) continue;
      const t = pick(cands);
      const as = anc(src); const at = new Set(anc(t));
      container = as.find((a) => at.has(a))!.name; tgt = t.name;
      if (states.get(container)!.kind === 'par') continue;
    }
    const tr: Tr = { src: src.name, tgt, container, idx: trs.length };
    const kind = r();
    const pc = o.completion ?? 0.22, pt = o.timers ?? 0.12;
    if (kind < pc && !(o.noParCompletion && reg)) { /* completion */ } else if (kind < pc + pt) tr.after = 1 + Math.floor(r() * 3); else tr.trig = pick(['e1', 'e2']);
    if (tr.after === undefined && chance(0.35)) tr.guard = { op: pick(['==', '!=', '<', '>='] as Guard['op'][]), k: Math.floor(r() * 4) };
    if (chance(0.4)) tr.effect = mkAct();
    trs.push(tr);
  }
  const hasTimers = trs.some((t) => t.after !== undefined);
  const len = Math.floor(r() * 6);
  const steps: Step[] = [];
  for (let i = 0; i < len; i++) steps.push(hasTimers && chance(0.35) ? { advance: 1 + (!o.unit && chance(0.25) ? Math.floor(r() * 4) : 0) } : pick(['e1', 'e2']));
  return { m: { root, trs, states, logless: !!o.logless }, steps };
}
