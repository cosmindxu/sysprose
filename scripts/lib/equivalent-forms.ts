/**
 * One random model written in several forms that mean the same (SysML v2 §7.6-7.18), for each of the four areas: every form
 * must be given the same answer, or an undecided one. For variability, interfaces and values the answer is also worked out
 * here from the drawn model, so that forms agreeing on a wrong one are seen too. Printed by `scripts/equivalent-forms.ts`
 * and held by `test/unit/equivalent-forms.test.ts`.
 */
import { loadModelText } from '../../src/text/load';
import { serializeUserModelSignals } from '../../src/text/health';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { variabilityReport } from '../../src/semantics/variability';
import { verifyModel } from '../../src/api/verification';
import { RULES_BY_ID } from '../../src/validation/rules';
import { runActionFlow, runStateMachine, type StateStep } from '../../src/semantics/execute';
import { answersOf, compareAnswers, type Asked } from './answers-of';
import { REWRITES } from './rewrites';
import { effectiveNameOf } from '../../src/semantics/inheritance';
import type { ElementId, Model } from '../../src/core/index';

export type Area = 'states' | 'variability' | 'interfaces' | 'blocks' | 'runs' | 'actions' | 'contracts' | 'links';
/** A form is a text and, for a run, what is given to it: a form of a run may be the same text with the time given otherwise. */
export interface Case { readonly truth?: string; readonly forms: readonly (readonly [form: string, text: string, steps?: readonly StateStep[]])[] }

/** A small seeded generator (mulberry32), so that a case is found again by its seed. */
class Draw {
  constructor(private seed: number) {}
  int(n: number): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }
  pick<T>(from: readonly T[]): T { return from[this.int(from.length)]!; }
  chance(p: number): boolean { return this.int(1000) < p * 1000; }
}

/** The package of one text among the many that are loaded together, for a load takes about a second whatever is in it. */
interface Place { readonly model: Model; readonly root: string; id(path: string): ElementId | undefined }
/** A report on the whole model, made once for all the packages in it. */
function once<T>(make: (m: Model) => T): (m: Model) => T {
  const made = new WeakMap<Model, T>();
  return (m) => { if (!made.has(m)) made.set(m, make(m)); return made.get(m)!; };
}
const placesOf = once((model) => {
  const ids = new Map<string, ElementId>();
  for (const e of model.all()) if (e.attrs.isLibrary !== true && e.declaredName !== undefined) { const q = model.qualifiedName(e.id); if (!ids.has(q)) ids.set(q, e.id); }
  return ids;
});

/* ───────────────────────────────── states ───────────────────────────────── */

interface Tr { from: string; to: string; on: string; guard?: string; effect?: string }
interface St { name: string; entry?: string; exit?: string; kids: St[]; trans: Tr[]; start: string; parallel?: boolean }

function drawMachine(d: Draw): St {
  // An event taken in a region and by a transition out of its parallel state leaves the machine undecided, so regions have their own.
  let n = 0;
  // A machine with a timer leaves most questions of liveness undecided, so only some have one.
  const timed = d.chance(0.25);
  // the names of the outermost states are given first: those are the ones asked about
  const state = (depth: number, name: string, inside = false): St => {
    const s: St = { name, kids: [], trans: [], start: '' };
    if (d.chance(0.25)) s.entry = `x := ${d.int(4)}`;
    if (d.chance(0.15)) s.exit = `x := ${d.int(4)}`;
    if (depth > 0 && d.chance(0.2)) { s.parallel = true; s.kids = [region(), region()]; }
    else if (depth > 0 && d.chance(0.4)) fill(s, depth - 1, 2, inside);
    return s;
  };
  const region = (): St => { const r: St = { name: `s${n++}`, kids: [], trans: [], start: '' }; fill(r, 0, 2, true); return r; };
  const fill = (s: St, depth: number, size: number, inside = false): void => {
    const names = Array.from({ length: size }, () => `s${n++}`);
    s.kids = names.map((name) => state(depth, name, inside));
    s.start = d.pick(s.kids).name;
    for (let i = 0; i < size + d.int(2); i++)
      s.trans.push({
        from: d.pick(s.kids).name, to: d.pick(s.kids).name, on: timed && d.chance(0.2) ? 'after 5 [s]' : d.pick(inside ? ['R', 'S'] : ['E', 'F']),
        ...(d.chance(0.35) ? { guard: d.pick(['x > 1', 'x == 0', 'x < 3']) } : {}),
        ...(d.chance(0.3) ? { effect: `x := ${d.int(4)}` } : {}),
      });
  };
  const m: St = { name: 'M', kids: [], trans: [], start: '' };
  fill(m, 2, 3);
  if (d.chance(0.3)) m.entry = `x := ${d.int(4)}`;
  return m;
}

interface MachineForm {
  short?: boolean; start?: 'entry' | 'transition'; typed?: boolean | 'beside' | 'unleft'; whole?: boolean;
  /** The one state written by a definition. */
  one?: string | undefined;
  /** The definition specialises one with everything in it, or with all but every other transition. */
  inherits?: 'all' | 'half';
  /** Each state redefined where it is inherited, with nothing added (KerML 7.3.4.5). */
  again?: boolean;
  /** A guard that is always true where there is none (SysML 7.18.3), and what an entry or exit does within an `if` that is (7.17.11). */
  sure?: boolean;
  /** The part has the machine from a general one, where the first value is another: a default gives way to a value (SysML 7.13.4). */
  below?: boolean;
}
function writeMachine(m: St, how: MachineForm): string {
  const defs: string[] = [];
  const trans = (t: Tr, whole: boolean): string =>
    `${whole ? `transition first ${t.from} ` : ''}accept ${t.on}${t.guard ? ` if ${t.guard}` : how.sure ? ' if true' : ''}${t.effect ? ` do assign ${t.effect}` : ''} then ${t.to};`;
  const inner = (s: St): string => {
    const out: string[] = [];
    const act = (a: string): string => (how.sure ? `if true { assign ${a}; }` : `assign ${a};`);
    const entry = s.entry ? `entry action en${s.name} { ${act(s.entry)} }` : '';
    if (s.parallel || s.kids.length === 0) out.push(entry);
    else if (how.start === 'entry') out.push(`${entry || 'entry;'} then ${s.start};`);
    else if (how.start === 'transition') out.push(`${entry || `entry action en${s.name};`} transition en${s.name} then ${s.start};`);
    else out.push(`${entry} first start then ${s.start};`);
    if (s.exit) out.push(`exit action { ${act(s.exit)} }`);
    for (const k of s.kids) {
      const body = inner(k).trim();
      const word = k.parallel ? ' parallel' : '';
      if (how.one === k.name ? body : how.typed && body && (how.typed !== 'unleft' || !s.trans.some((t) => t.from === k.name))) { (how.typed === 'beside' ? out : defs).push(`state def D${k.name}${word} { ${body} }`); out.push(`state ${k.name} : D${k.name};`); }
      else out.push(body ? `state ${k.name}${word} { ${body} }` : `state ${k.name};`);
      if (how.short) for (const t of s.trans.filter((x) => x.from === k.name)) out.push(trans(t, false));
    }
    if (!how.short) for (const t of s === m && how.inherits === 'half' ? s.trans.filter((_, i) => i % 2 === 0) : s.trans) out.push(trans(t, true));
    return out.join(' ');
  };
  const body = inner(m);
  const again = how.again ? m.kids.filter((k) => !k.parallel).map((k) => `state :>> ${k.name};`).join(' ') : '';
  const rest = how.inherits === 'half' ? m.trans.filter((_, i) => i % 2 === 1).map((t) => trans(t, true)).join(' ') : '';
  const machine = how.inherits ? `state def MD0 { ${body} } state def MD :> MD0 { ${again} ${rest} } state M : MD;` : how.whole ? `state def MD { ${body} } state M : MD;` : `state M { ${body} }`;
  return `package G { private import SI::*; item def E; item def F; item def R; item def S; part def H { attribute x : ScalarValues::Integer ${how.below ? 'default := 3' : ':= 0'}; ${machine} ${defs.join(' ')} } ${how.below ? 'part def H2 :> H { attribute :>> x := 0; }' : ''} }`;
}

function statesCase(d: Draw): Case {
  const m = drawMachine(d);
  // A state nothing leaves, with states inside: a machine is stuck there only where it is stuck in those.
  const last = m.kids.find((k) => k.kids.length > 0 && !k.parallel);
  if (last !== undefined && d.chance(0.6)) m.trans = m.trans.filter((t) => t.from !== last.name);
  return {
    forms: [
      ['plain', writeMachine(m, {})], ['target shorthand', writeMachine(m, { short: true })], ['start by entry', writeMachine(m, { start: 'entry' })],
      ['start by a transition', writeMachine(m, { start: 'transition' })], ['states by definitions', writeMachine(m, { typed: true })], ['machine by a definition', writeMachine(m, { whole: true })],
      ...moreMachines(m), ['first value given by the part that inherits', writeMachine(m, { below: true })],
    ],
  };
}
/** What is inherited, and what is always true: KerML 7.3.2.3 and 7.3.4.5, SysML 7.17.11 and 7.18.3. */
const moreMachines = (m: St): [string, string][] => [
  ['states by definitions beside them', writeMachine(m, { typed: 'beside' })],
  // most of these the tool refuses for one state or another; with one state so written it is seen what is made of that one
  ['one state by a definition', writeMachine(m, { one: (m.kids.find((k) => k.parallel) ?? m.kids.find((k) => k.kids.length > 0) ?? m.kids.find((k) => k.entry ?? k.exit))?.name })],
  ['states that nothing leaves by definitions', writeMachine(m, { typed: 'unleft' })],
  ['machine inherited', writeMachine(m, { inherits: 'all' })], ['half of the transitions inherited', writeMachine(m, { inherits: 'half' })],
  ['states inherited and redeclared', writeMachine(m, { inherits: 'all', again: true })], ['guards and steps that are always so', writeMachine(m, { sure: true })],
];

/**
 * One run of a machine: the same events and the same time, given to each form. Of two transitions from one state on one
 * event the standard leaves open which is taken, and of regions side by side which acts first, so no machine here has either.
 */
function runsCase(d: Draw): Case {
  const m = drawMachine(d);
  const single = (s: St): void => {
    delete s.parallel;
    const seen = new Set<string>();
    // a third of the transitions wait for time, for a run is given it here
    s.trans = s.trans.map((t) => (d.chance(0.3) ? { ...t, on: `after ${1 + d.int(6)} [s]` } : t)).filter((t) => { const k = `${t.from} ${t.on.startsWith('after') ? 'after' : t.on}`; return seen.has(k) ? false : (seen.add(k), true); });
    s.kids.forEach(single);
    if (s.kids.length > 0 && s.start === '') s.start = s.kids[0]!.name;
  };
  single(m);
  const steps: StateStep[] = Array.from({ length: 3 + d.int(4) }, () => (d.chance(0.45) ? { advance: 2 + d.int(9) } : d.pick(['E', 'F'])));
  /** SysML 7.17.8: `after` is counted from when the trigger is evaluated, so it is one whether the time passes at once or in two parts. */
  const parts = steps.flatMap((s): StateStep[] => (typeof s === 'string' || s.advance === undefined ? [s] : [{ advance: 1 }, { advance: s.advance - 1 }]));
  const plain = writeMachine(m, {});
  return {
    forms: [
      ['plain', plain, steps], ['time in two parts', plain, parts], ['target shorthand', writeMachine(m, { short: true }), steps], ['start by entry', writeMachine(m, { start: 'entry' }), steps],
      ['states by definitions', writeMachine(m, { typed: true }), steps], ...moreMachines(m).map(([f, t]): [string, string, StateStep[]] => [f, t, steps]),
    ],
  };
}

function runsAnswer(at: Place, steps: readonly StateStep[] = []): string[] {
  const { model } = at;
  const run = runStateMachine(model, machineOf(at), [...steps]);
  if (run.unopened !== undefined || run.refused !== undefined || run.undecided !== undefined || run.completionBudgetHit === true) return ['?'];
  return [`${run.activeStates.map((s) => (s.endsWith('/done') ? 'done' : effectiveNameOf(model, model.get(s)!))).join('/')} x=${String(run.valueStore.get('x') ?? 0)} at ${run.clock ?? 0}`];
}

/* ───────────────────────────────── actions ───────────────────────────────── */

type Act = { set: string; to: number } | { add: string; of: string; more: number } | { if: string; below: number; then: Act[]; else: Act[] } | { sub: string; does: Act[] };

function actionsCase(d: Draw): Case {
  let n = 0;
  const draw = (depth: number): Act => {
    const k = d.int(depth > 0 ? 6 : 3);
    if (k === 0) return { set: d.pick(['x', 'y']), to: d.int(6) };
    if (k <= 2) return { add: d.pick(['x', 'y']), of: d.pick(['x', 'y']), more: 1 + d.int(3) };
    if (k <= 4) return { if: d.pick(['x', 'y']), below: d.int(8), then: some(depth - 1), else: d.chance(0.6) ? some(depth - 1) : [] };
    return { sub: `a${n++}`, does: some(depth - 1) };
  };
  const some = (depth: number): Act[] => Array.from({ length: 1 + d.int(3) }, () => draw(depth));
  const all = some(2);
  const now: Record<string, number> = { x: 0, y: 0 };
  const run = (as: Act[]): void => {
    for (const a of as)
      if ('set' in a) now[a.set] = a.to;
      else if ('add' in a) now[a.add] = now[a.of]! + a.more;
      else if ('if' in a) run(now[a.if]! < a.below ? a.then : a.else);
      else run(a.does);
  };
  run(all);
  const write = (how: { sure?: boolean; turned?: boolean; defs?: boolean; named?: boolean; inherits?: boolean }): string => {
    const defs: string[] = [];
    let k = 0;
    const body = (as: Act[]): string => {
      const steps = as.map((a): string => {
        const said = 'set' in a ? `assign ${a.set} := ${a.to};` : 'add' in a ? `assign ${a.add} := ${a.of} + ${a.more};`
          : 'if' in a ? (how.turned
            // SysML 7.17.11: with the condition the other way, the two clauses change places
            ? `if ${a.if} >= ${a.below} { ${body(a.else)} } else { ${body(a.then)} }`
            : `if ${a.if} < ${a.below} { ${body(a.then)} }${a.else.length > 0 ? ` else { ${body(a.else)} }` : ''}`)
          : how.defs || how.inherits ? (defs.push(how.inherits ? `action def D${a.sub}0 { ${body(a.does)} } action def D${a.sub} :> D${a.sub}0;` : `action def D${a.sub} { ${body(a.does)} }`), `action ${a.sub} : D${a.sub};`)
          : `action ${a.sub} { ${body(a.does)} }`;
        return how.sure ? `if true { ${said} }` : said;
      });
      // SysML 7.17.4: `then` is the succession from the action before it, written out here by names
      if (how.named) {
        const names = as.map((a) => ('sub' in a ? a.sub : `n${k++}`));
        return `${as.map((a, i) => ('sub' in a ? steps[i] : `action ${names[i]} ${steps[i]}`)).join(' ')} first start then ${names[0]}; ${names.slice(1).map((x, i) => `first ${names[i]} then ${x};`).join(' ')}`;
      }
      return steps.join(' then ');
    };
    const does = body(all);
    const whole = how.inherits ? `action def A0 { ${does} } action def A :> A0; action ac : A;` : how.defs ? `action def A { ${does} } action ac : A;` : `action ac { ${does} }`;
    return `package G { part def H { attribute x : ScalarValues::Integer := 0; attribute y : ScalarValues::Integer := 0; ${defs.join(' ')} ${whole} } part h : H; }`;
  };
  return {
    truth: `x=${now.x} y=${now.y}`,
    forms: [['plain', write({})], ['steps in an if that is true', write({ sure: true })], ['conditions turned', write({ turned: true })], ['actions by definitions', write({ defs: true })],
      ['actions inherited', write({ inherits: true })], ['steps in order by their names', write({ named: true })]],
  };
}

function actionsAnswer({ model, id }: Place): string[] {
  const run = runActionFlow(model, id('H::ac')!);
  return [!run.complete || (run.unread?.length ?? 0) > 0 ? '?' : `x=${String(run.valueStore.get('x') ?? 0)} y=${String(run.valueStore.get('y') ?? 0)}`];
}

/** A machine written as a definition is asked about there: its usage declares no state of its own. */
const machineOf = (at: Place): ElementId => at.id('H::MD') ?? at.id('H::M')!;
const walks = once((model) => reachReport(model).machines);
function statesAnswer(at: Place): string[] {
  const { model } = at;
  const id = machineOf(at);
  // where a part inherits the machine and gives another first value, the walk is the one made for that part
  const part = at.id('H2');
  const claims = ['s0', 's1', 's2'].flatMap((n) =>
    ['absence', 'existence'].map((p) => {
      const { claim } = behaviourReport(model, { machineId: id, pattern: `pattern=${p}, scope=globally, p=state ${n}` }).properties[0]!;
      return claim === 'inconclusive' || part !== undefined ? '?' : `${p} ${n}: ${claim}`;
    }),
  );
  const walked = walks(model).find((w) => w.machine.id === id && w.instance?.id === part);
  const told = walked !== undefined && walked.exhaustive;
  return [...claims, told ? `never entered: ${walked.states.unreachable.map((s) => s.name).filter((n) => ['s0', 's1', 's2'].includes(n)).sort().join(' ')}` : '?',
    told && walked.deadlocksWithheld.length === 0 ? `stuck in ${walked.deadlocks.length > 0 ? 'some' : 'no'} state` : '?'];
}

/* ─────────────────────────────── variability ─────────────────────────────── */

function variabilityCase(d: Draw): Case {
  const points = Array.from({ length: 2 + d.int(2) }, (_, i) => ({ name: `p${i}`, variants: Array.from({ length: 2 + d.int(2) }, (_v, j) => `v${i}${j}`) }));
  type Lit = readonly [point: number, variant: string];
  const lit = (i: number): Lit => [i, d.pick(points[i]!.variants)];
  const rules = Array.from({ length: d.int(4) }, () => {
    const a = d.int(points.length);
    const b = (a + 1 + d.int(points.length - 1)) % points.length;
    return { kind: d.pick(['excludes', 'requires', 'or'] as const), a: lit(a), b: lit(b) };
  });
  const all = points.reduce<string[][]>((acc, p) => acc.flatMap((c) => p.variants.map((v) => [...c, v])), [[]]);
  const holds = (c: string[]): boolean =>
    rules.every((r) => {
      const [a, b] = [c[r.a[0]] === r.a[1], c[r.b[0]] === r.b[1]];
      return r.kind === 'excludes' ? !(a && b) : r.kind === 'requires' ? !a || b : a || b;
    });
  const write = (how: { other?: boolean; def?: boolean; split?: boolean; one?: boolean; apart?: boolean; whole?: boolean; not?: boolean }): string => {
    const eq = ([i, v]: Lit): string => `${points[i]!.name} == ${how.def ? `V${i}` : points[i]!.name}::${v}`;
    const said = rules.map((r) => {
      const [a, b] = [eq(r.a), eq(r.b)];
      const plain = r.kind === 'excludes' ? `not (${a} and ${b})` : r.kind === 'requires' ? `${a} implies ${b}` : `${a} or ${b}`;
      const other = r.kind === 'excludes' ? `${b} implies not (${a})` : r.kind === 'requires' ? `not (${a}) or ${b}` : `not (${a}) implies ${b}`;
      return how.not ? `assert not constraint { not (${plain}) }` : `assert constraint { ${how.other ? other : plain} }`;
    }).join(' ');
    const body = (i: number): string => points[i]!.variants.map((v) => (how.apart ? `variant ${v};` : `variant part ${v} : E;`)).join(' ');
    const defs = how.def ? points.map((_, i) => `variation part def V${i} :> E { ${body(i)} }`).join(' ') : '';
    const uses = points.map((p, i) => (how.def ? `part ${p.name} : V${i};` : `variation part ${p.name} : E { ${body(i)} }`)).join(' ');
    // a point with one variant leaves no choice (SysML 7.6.7: its value is of a variant), so it changes no other
    const one = `${how.one ? 'variation part q : E { variant part only : E; }' : 'part q : E;'}`;
    const apart = how.apart ? points.flatMap((p) => p.variants.map((v) => `part ${v} : E;`)).join(' ') : '';
    return `package G { part def E; ${defs} ${apart} ${how.one !== undefined ? `part def Car { ${uses} ${one} ${said} }` : how.whole ? `part def Base { ${uses} ${said} } part def Car :> Base;` : how.split ? `part def Base { ${uses} } part def Car :> Base { ${said} }` : `part def Car { ${uses} ${said} }`} }`;
  };
  return {
    truth: all.filter(holds).map((c) => [...c].sort().join('+')).sort().join(' ') || 'void',
    forms: [['plain', write({})], ['other form of each constraint', write({ other: true })], ['points by variation definitions', write({ def: true })], ['points inherited', write({ split: true })],
      ['a part beside the points', write({ one: false })], ['a point with one variant beside them', write({ one: true })], ['variants declared apart', write({ apart: true })],
      ['points and constraints inherited', write({ whole: true })], ['the contrary asserted not', write({ not: true })]],
  };
}

const families = once(variabilityReport);
function variabilityAnswer({ model, root }: Place): string[] {
  const car = families(model).owners.find((o) => o.name === `${root}::Car`);
  if (car === undefined || car.status !== 'read' || !car.analysis?.established || car.constraints.some((c) => !c.read)) return ['?'];
  if (car.analysis.void) return ['void'];
  return [car.analysis.configurations.map((c) => c.map((s) => s.split('::').pop()!).filter((v) => v !== 'only').sort().join('+')).sort().join(' ')];
}

/* ──────────────────────────────── interfaces ──────────────────────────────── */

function interfacesCase(d: Draw): Case {
  type F = { name: string; dir: 'in' | 'out' | 'inout'; type: 'I' | 'J' | 'K' };
  const flip = (x: F['dir']): F['dir'] => (x === 'in' ? 'out' : x === 'out' ? 'in' : 'inout');
  const p: F[] = Array.from({ length: 1 + d.int(3) }, (_, i) => ({ name: `f${i}`, dir: d.pick(['in', 'out', 'out', 'inout'] as const), type: d.pick(['I', 'J', 'K'] as const) }));
  // The other port as the first asks for it, with a change now and then.
  const q: F[] = p.map((f) => ({ name: f.name, dir: d.chance(0.15) ? f.dir : flip(f.dir), type: d.chance(0.15) ? d.pick(['I', 'J', 'K'] as const) : f.type }));
  if (d.chance(0.15)) q.push({ name: 'more', dir: 'out', type: 'J' });
  const is = (a: string, b: string): boolean => a === b || (a === 'K' && b === 'I'); // item def K :> I;
  const meets = (a: F[], b: F[]): boolean => a.every((f) => b.some((g) => g.dir === flip(f.dir) && (is(f.type, g.type) || is(g.type, f.type))));
  const feats = (fs: F[], turn = false): string => fs.map((f) => `${turn ? flip(f.dir) : f.dir} item ${f.name} : ${f.type};`).join(' ');
  const write = (how: { conj?: boolean; inherit?: boolean; inline?: boolean; special?: boolean; alias?: boolean; path?: boolean; again?: boolean; short?: boolean; ends?: boolean; above?: boolean }): string => {
    const defs = how.inline ? '' : how.inherit
      ? `port def P0 { ${feats(p.slice(0, 1))} } port def P :> P0 { ${feats(p.slice(1))} } port def Q0 { ${feats(q.slice(0, 1))} } port def Q :> Q0 { ${feats(q.slice(1))} }`
      : `port def P { ${feats(p)} } port def Q { ${feats(q, how.conj)} }`;
    const [pt, qt] = how.inline ? [` { ${feats(p)} }`, ` { ${feats(q)} }`] : [' : P;', how.conj ? ' : ~Q;' : ' : Q;'];
    const extra = `${how.special ? 'part def A2 :> A; part def B2 :> B; ' : how.again ? 'part def A2 :> A { port :>> p; } part def B2 :> B { port :>> q; } ' : how.ends ? 'interface def L { end x : P; end y : Q; } ' : ''}`;
    const [ta, tb] = how.special || how.again ? ['A2', 'B2'] : ['A', 'B'];
    const port = how.alias ? ['pp', 'qq'] : ['p', 'q'];
    const al = (n: string, x: string): string => (how.alias ? ` alias ${n} for ${x};` : '');
    const parts = `part a : ${ta}; part b : ${tb};`;
    const link = `interface ${how.short ? '' : how.ends ? 'l : L connect ' : 'l connect '}a.${port[0]} to b.${port[1]};`;
    return `package G { item def I; item def J; item def K :> I; ${defs} part def A { port p${pt}${al('pp', 'p')} } part def B { port q${qt}${al('qq', 'q')} } ${extra}${how.above ? `part def S0 { ${parts} ${link} } part def S :> S0; part s : S;` : how.path ? `part def S { ${parts} } part s : S { ${link} }` : `${parts} ${link}`} }`;
  };
  return {
    truth: meets(p, q) && meets(q, p) ? 'conform' : 'do not conform',
    forms: [
      ['plain', write({})], ['conjugated definition', write({ conj: true })], ['features inherited', write({ inherit: true })], ['features in the port', write({ inline: true })],
      ['parts specialised', write({ special: true })], ['ports by an alias', write({ alias: true })], ['inherited parts', write({ path: true })],
      ['ports redeclared', write({ again: true })], ['the word connect left out', write({ short: true })], ['ends by an interface definition', write({ ends: true })], ['the link inherited', write({ above: true })],
    ],
  };
}

const compatibility = once((model) => RULES_BY_ID.get('connection-compatibility')!.run(model).filter((x) => x.severity !== 'info').map((x) => model.qualifiedName(x.elementId!)));
function interfacesAnswer({ model, root }: Place): string[] {
  const found = compatibility(model).filter((x) => x.startsWith(`${root}::`));
  return [found.length > 0 ? 'do not conform' : 'conform'];
}

/* ───────────────────────────────── blocks ───────────────────────────────── */

function blocksCase(d: Draw): Case {
  const [m, k, bound] = [1 + d.int(8), 1 + d.int(8), 1 + d.int(16)];
  const op = d.pick(['<=', '>=', '<', '>'] as const);
  const total = m + k;
  const truth = op === '<=' ? total <= bound : op === '>=' ? total >= bound : op === '<' ? total < bound : total > bound;
  const V = 'ISQ::MassValue';
  const req = (b: string): string => `requirement r { subject c : C; require constraint { c.w.m + c.v.m ${op} ${b} } }`;
  const kg = (n: number): string => `${n}.0 [SI::kg]`;
  const base = `part def P { attribute m : ${V}; }`;
  return {
    truth: truth ? 'holds' : 'fails',
    forms: [
      ['plain', `package G { ${base} part def C { part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } ${req(kg(bound))} }`],
      ['values by definitions', `package G { ${base} part def W :> P { attribute :>> m = ${kg(m)}; } part def U :> P { attribute :>> m = ${kg(k)}; } part def C { part w : W; part v : U; } ${req(kg(bound))} }`],
      ['parts inherited', `package G { ${base} part def B { part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } part def C :> B; ${req(kg(bound))} }`],
      ['a value overridden', `package G { ${base} part def W :> P { attribute :>> m default ${kg(m + 3)}; } part def C { part w : W { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } ${req(kg(bound))} }`],
      ['values inherited and redeclared', `package G { ${base} part def W :> P { attribute :>> m = ${kg(m)}; } part def C0 { part w : W { attribute :>> m; } part v : P { attribute :>> m = ${kg(k)}; } } part def C :> C0 { part :>> w; part :>> v; } ${req(kg(bound))} }`],
      ['one part inherited', `package G { ${base} part def B { part w : P { attribute :>> m = ${kg(m)}; } } part def C :> B { part v : P { attribute :>> m = ${kg(k)}; } } ${req(kg(bound))} }`],
      ['a family of one', `package G { ${base} part def C { variation part w : P { variant part only : P { attribute :>> m = ${kg(m)}; } } part v : P { attribute :>> m = ${kg(k)}; } } ${req(kg(bound))} }`],
      ['the requirement inherited', `package G { ${base} part def C { part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } requirement def R { subject c : C; require constraint { c.w.m + c.v.m ${op} ${kg(bound)} } } requirement r : R; }`],
      ['values bound', `package G { ${base} part def C { attribute mw : ${V} = ${kg(m)}; part w : P; part v : P { attribute :>> m = ${kg(k)}; } bind w.m = mw; } ${req(kg(bound))} }`],
      ['a binding inherited', `package G { ${base} part def B { attribute mw : ${V} = ${kg(m)}; part w : P; part v : P { attribute :>> m = ${kg(k)}; } bind w.m = mw; } part def C :> B; ${req(kg(bound))} }`],
      ['a bound value given below', `package G { ${base} part def B { attribute mw : ${V}; part w : P; part v : P { attribute :>> m = ${kg(k)}; } bind w.m = mw; } part def C :> B { attribute :>> mw = ${kg(m)}; } ${req(kg(bound))} }`],
      ['other unit', `package G { ${base} part def C { part w : P { attribute :>> m = ${m * 1000}.0 [SI::g]; } part v : P { attribute :>> m = ${kg(k)}; } } ${req(`${bound * 1000}.0 [SI::g]`)} }`],
      ['a named bound', `package G { ${base} part def C { attribute top : ${V} = ${kg(bound)}; part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } ${req('c.top')} }`],
      ['terms the other way', `package G { ${base} part def C { part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } requirement r { subject c : C; require constraint { not (c.v.m + c.w.m ${{ '<=': '>', '>=': '<', '<': '>=', '>': '<=' }[op]} ${kg(bound)}) } } }`],
    ],
  };
}

const verdicts = once(async (model) => (await verifyModel(model, { engine: 'literal' })).results);
async function blocksAnswer({ model, root }: Place): Promise<string[]> {
  return (await verdicts(model)).filter((r) => [`${root}::r`, `${root}::R`].includes(r.requirement?.qualifiedName ?? '')).map((r) => (r.claim.startsWith('holds-at-') ? 'holds' : r.claim === 'refuted' ? 'fails' : '?'));
}

/* ─────────────────────────────── contracts ─────────────────────────────── */

/** An assumption and a guarantee on a part that satisfies them: SysML 7.21.2 and 7.21.4. */
function contractsCase(d: Draw): Case {
  const [mass, most, load, limit] = [1 + d.int(6), 1 + d.int(6), 1 + d.int(6), 2 + d.int(6)];
  const kg = (n: number): string => `${n}.0 [SI::kg]`;
  const base = 'part def P { attribute m : ISQ::MassValue; }';
  const w = `part w : P { attribute :>> m = ${kg(mass)}; }`;
  const assumed = `assume constraint { c.load <= ${limit}.0 }`;
  const required = `require constraint { c.w.m <= ${kg(most)} }`;
  const def = (more = '', inside = w, value = ''): string => `part def C { attribute load : ScalarValues::Real${value}; ${inside} } ${more}`;
  const p = (more = ''): string => `part p : C { attribute :>> load = ${load}.0; ${more} }`;
  const r = `requirement def R { subject c : C; ${assumed} ${required} }`;
  const by = 'satisfy R by p;';
  const g = (...some: string[]): string => `package G { ${[base, ...some].join(' ')} }`;
  return {
    truth: load > limit ? 'not asked' : mass <= most ? 'holds' : 'fails',
    forms: [
      ['plain', g(def(), r, p(), by)],
      ['satisfied inside the part', g(def(), r, p('satisfy R;'))],
      ['a satisfy with a name', g(def(), r, p(), 'satisfy requirement kept : R by p;')],
      ['requirement inherited', g(def(), r.replace('def R ', 'def R0 '), 'requirement def R :> R0;', p(), by)],
      ['assumption inherited', g(def(), `requirement def R0 { subject c : C; ${assumed} }`, `requirement def R :> R0 { ${required} }`, p(), by)],
      ['guarantee inherited', g(def(), `requirement def R0 { subject c : C; ${required} }`, `requirement def R :> R0 { ${assumed} }`, p(), by)],
      ['subject declared again', g(def(), r.replace('def R ', 'def R0 '), 'requirement def R :> R0 { subject c : C; }', p(), by)],
      ['a usage of the requirement', g(def(), r, 'requirement one : R;', p(), 'satisfy one by p;')],
      ['the part by a definition', g(def(`part def C2 :> C { attribute :>> load = ${load}.0; }`), r, 'part p : C2;', by)],
      ['features redeclared', g(def(), r, p('part :>> w;'), by)],
      ['a default overridden', g(def('', w, ` default = ${load + 3}.0`), r, p(), by)],
      ['a value bound', g(def(), r, `part p : C { attribute l : ScalarValues::Real = ${load}.0; bind load = l; }`, by)],
      ['a family of one', g(def('', `variation part w : P { variant part only : P { attribute :>> m = ${kg(mass)}; } }`), r, p(), by)],
    ],
  };
}

async function contractsAnswer({ model, root }: Place): Promise<string[]> {
  return (await verdicts(model)).filter((x) => x.requirement?.qualifiedName.startsWith(`${root}::`) && x.requirement.qualifiedName.endsWith(` in ${root}::p`))
    .map((x) => (x.claim.startsWith('holds-at-') ? 'holds' : x.claim === 'refuted' ? 'fails' : x.claim === 'vacuous' ? 'not asked' : '?'));
}

/* ───────────────────────────────── links ───────────────────────────────── */

/** What the flows allocated to a link ask of it, against what it carries. */
function linksCase(d: Draw): Case {
  const demands = Array.from({ length: 1 + d.int(3) }, () => 1 + d.int(9));
  const capacity = 4 + d.int(16);
  const says = (what: string, n: number): string => `{ @SysproseVerification::LinkBudget { attribute ${what} = ${n}; attribute unit = "kbit/s"; } }`;
  const flow = (n: number, i: number): string => `flow f${i} from a.p to b.p ${says('demand', n)}`;
  const parts = 'part a : A; part b : B;';
  const link = `connection l connect a.p to b.p ${says('capacity', capacity)}`;
  const flows = demands.map(flow).join(' ');
  const to = demands.map((_, i) => `allocate f${i} to l;`).join(' ');
  const g = (more: string): string => `package G { part def A { port p; } part def B { port p; } ${more} }`;
  return {
    truth: demands.reduce((a, b) => a + b, 0) <= capacity ? 'carries' : 'over',
    forms: [
      ['plain', g(`part def N { ${parts} ${link} ${flows} ${to} }`)],
      ['in a part', g(`part n { ${parts} ${link} ${flows} ${to} }`)],
      ['parts inherited', g(`part def N0 { ${parts} } part def N :> N0 { ${link} ${flows} ${to} }`)],
      ['all inherited', g(`part def N0 { ${parts} ${link} ${flows} ${to} } part def N :> N0;`)],
      ['the link inherited', g(`part def N0 { ${parts} ${link} } part def N :> N0 { ${flows} ${to} }`)],
      ['the flows inherited', g(`part def N0 { ${parts} ${flows} } part def N :> N0 { ${link} ${to} }`)],
      ['allocations declared at length', g(`part def N { ${parts} ${link} ${flows} ${demands.map((_, i) => `allocation t${i} allocate f${i} to l;`).join(' ')} }`)],
      ['parts redeclared', g(`part def N0 { ${parts} } part def N :> N0 { part :>> a; part :>> b; ${link} ${flows} ${to} }`)],
    ],
  };
}

const loads = once(linkBudgetReport);
async function linksAnswer({ model, root }: Place): Promise<string[]> {
  const said = (await loads(model)).rows.filter((r) => r.link.startsWith(`${root}::`)).map((r) => (r.verdict === 'proved' ? 'carries' : r.verdict === 'refuted' ? 'over' : '?'));
  // a link is one row wherever it is inherited: with two, one of them over is over
  return said.length === 0 ? [] : [said.includes('over') ? 'over' : said.includes('?') ? '?' : said[0]!];
}

/* ─────────────────────────────── the comparison ─────────────────────────────── */

const AREAS: Record<Area, { draw: (d: Draw) => Case; answer: (at: Place, steps?: readonly StateStep[]) => string[] | Promise<string[]> }> = {
  states: { draw: statesCase, answer: statesAnswer },
  runs: { draw: runsCase, answer: runsAnswer },
  actions: { draw: actionsCase, answer: actionsAnswer },
  variability: { draw: variabilityCase, answer: variabilityAnswer },
  interfaces: { draw: interfacesCase, answer: interfacesAnswer },
  blocks: { draw: blocksCase, answer: blocksAnswer },
  contracts: { draw: contractsCase, answer: contractsAnswer },
  links: { draw: linksCase, answer: linksAnswer },
};

/** For each form: the answers equal to that of another form or to the one worked out here, those left undecided, and the cases where nothing is said at all. */
export interface Tally { same: Record<string, number>; undecided: Record<string, number>; silent: Record<string, number>; wrong: string[] }

interface One { readonly case: number; readonly form: string; readonly text: string; readonly steps?: readonly StateStep[]; got?: string[] }
/** Packages of one text; more than this and a report on the whole model grows slower than loads are saved. */
const TOGETHER = 48;
/** What the families of one text cost together grows faster than their number. */
const together = (area: Area): number => (area === 'variability' ? 18 : TOGETHER);

/** `count` random models of `area` from `seed`, each in every form and once saved and opened again. */
export async function compareForms(area: Area, seed: number, count: number, look?: (form: string, at: Place) => void): Promise<Tally> {
  const { draw, answer } = AREAS[area];
  const size = together(area);
  const d = new Draw(seed);
  const tally: Tally = { same: {}, undecided: {}, silent: {}, wrong: [] };
  const cases = Array.from({ length: count }, () => draw(d));
  const all: One[] = cases.flatMap((c, i) => c.forms.map(([form, text, steps]) => ({ case: i, form, text, steps })));
  const named = (o: One): string => `G${o.case}${o.form.replace(/\W/g, '')}`;
  const written = (o: One): string => o.text.replace(/^package G\b/, `package ${named(o)}`);
  const ask = async (some: One[], text = some.map(written).join('\n')): Promise<Model | undefined> => {
    const { model, report } = await loadModelText(text);
    const error = report.diagnostics.find((x) => x.severity === 'error');
    if (error !== undefined || !model) {
      if (some.length > 1) for (const o of some) await ask([o]);
      else tally.wrong.push(`${some[0]!.form}: does not load, ${error?.message}\n${some[0]!.text}`);
      return undefined;
    }
    if (look) for (const o of some) look(o.form, { model, root: named(o), id: (path) => placesOf(model).get(`${named(o)}::${path}`) });
    for (const o of some) o.got = await answer({ model, root: named(o), id: (path) => placesOf(model).get(`${named(o)}::${path}`) }, o.steps);
    return model;
  };
  for (let i = 0; i < all.length; i += size) await ask(all.slice(i, i + size));
  // the plain forms once more, as saved
  const saved = all.filter((o) => o.form === 'plain').map((o): One => ({ ...o, got: undefined }));
  for (let i = 0; i < saved.length; i += size) {
    const some = saved.slice(i, i + size);
    const { model } = await loadModelText(some.map(written).join('\n'));
    if (model) await ask(some, serializeUserModelSignals(model).text);
  }
  const asked = [...all, ...saved.map((x) => ({ ...x, form: 'saved' }))];
  for (const [i, { truth }] of cases.entries()) {
    const forms = asked.filter((o) => o.case === i && o.got !== undefined);
    for (let j = 0; j < Math.max(...forms.map((o) => o.got!.length)); j++) {
      // with no answer worked out here, each form is held to the first that has one, whichever that is
      const first = forms.find((o) => o.got![j] !== undefined && o.got![j] !== '?');
      const want = truth ?? first?.got![j];
      for (const o of forms) {
        const got = o.got![j];
        if (got === undefined) tally.silent[o.form] = (tally.silent[o.form] ?? 0) + 1;
        else if (got === '?') tally.undecided[o.form] = (tally.undecided[o.form] ?? 0) + 1;
        else if (got !== want) tally.wrong.push(`${o.form}: ${got}, where it is ${want}${truth === undefined ? ` as ${first!.form}` : ''}${o.steps === undefined ? '' : ` after ${JSON.stringify(o.steps)}`}\n${o.text}${truth === undefined ? `\n${first!.text}` : ''}`);
        // the first is held to itself only where another agrees with it
        else if (truth !== undefined || o !== first || forms.some((x) => x !== o && x.got![j] === got)) tally.same[o.form] = (tally.same[o.form] ?? 0) + 1;
      }
    }
  }
  return tally;
}

export interface RewriteTally { name: string; files: number; same: number; undecided: number; silent: string[]; wrong: string[] }

const quiet = (text: string): string => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s+/g, '');
const loadedWell = async (text: string): Promise<Model | undefined> => {
  const { model, report } = await loadModelText(text);
  return !model || report.diagnostics.some((x) => x.severity === 'error') ? undefined : model;
};

/**
 * Files as they are, and by each rewrite of `rewrites.ts` that changes one of them: all their answers, compared. The files are
 * loaded as one text, so their packages must have names of their own; what does not load as it is is left out.
 */
export async function compareRewrites(files: readonly string[], asked?: readonly Asked[], only?: string): Promise<RewriteTally[]> {
  let texts = [...files];
  let plain = await loadedWell(texts.join('\n'));
  if (plain === undefined) {
    const good: string[] = [];
    for (const t of texts) if ((await loadedWell(t)) !== undefined) good.push(t);
    texts = good;
    plain = await loadedWell(texts.join('\n'));
    if (good.length === 0) return [];
    if (plain === undefined) throw new Error('these files do not load as one text: two of them may have packages of one name');
  }
  const before = await answersOf(plain, asked);
  const out: RewriteTally[] = [];
  for (const r of REWRITES) {
    if (only !== undefined && r.name !== only) continue;
    const changed = texts.map((t) => r.of(t));
    const count = changed.filter((t, i) => quiet(t) !== quiet(texts[i]!)).length;
    if (count === 0) continue;
    const model = await loadedWell(changed.join('\n'));
    if (model === undefined) { out.push({ name: r.name, files: count, same: 0, undecided: 0, silent: [], wrong: ['the rewritten text does not load'] }); continue; }
    out.push({ name: r.name, files: count, ...compareAnswers(before, await answersOf(model, asked)) });
  }
  return out;
}
