/**
 * One random model written in several forms that mean the same (SysML v2 §7.6-7.18), for each of the four areas: every form
 * must be given the same answer, or an undecided one. For variability, interfaces and values the answer is also worked out
 * here from the drawn model, so that forms agreeing on a wrong one are seen too. Printed by `scripts/equivalent-forms.ts`
 * and held by `test/unit/equivalent-forms.test.ts`.
 */
import { loadModelText } from '../../src/text/load';
import { serializeUserModelSignals } from '../../src/text/health';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { variabilityReport } from '../../src/semantics/variability';
import { verifyModel } from '../../src/api/verification';
import { RULES_BY_ID } from '../../src/validation/rules';
import type { Model } from '../../src/core/index';

export type Area = 'states' | 'variability' | 'interfaces' | 'blocks';
export interface Case { readonly truth?: string; readonly forms: readonly (readonly [form: string, text: string])[] }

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

/* ───────────────────────────────── states ───────────────────────────────── */

interface Tr { from: string; to: string; on: string; guard?: string; effect?: string }
interface St { name: string; entry?: string; exit?: string; kids: St[]; trans: Tr[]; start: string; parallel?: boolean }

function drawMachine(d: Draw): St {
  let n = 0;
  // A machine with a timer leaves most questions of liveness undecided, so only some have one.
  const timed = d.chance(0.25);
  const state = (depth: number): St => {
    const s: St = { name: `s${n++}`, kids: [], trans: [], start: '' };
    if (d.chance(0.25)) s.entry = `x := ${d.int(4)}`;
    if (d.chance(0.15)) s.exit = `x := ${d.int(4)}`;
    if (depth > 0 && d.chance(0.2)) { s.parallel = true; s.kids = [region(), region()]; }
    else if (depth > 0 && d.chance(0.4)) fill(s, depth - 1, 2);
    return s;
  };
  const region = (): St => { const r: St = { name: `s${n++}`, kids: [], trans: [], start: '' }; fill(r, 0, 2); return r; };
  const fill = (s: St, depth: number, size: number): void => {
    s.kids = Array.from({ length: size }, () => state(depth));
    s.start = d.pick(s.kids).name;
    for (let i = 0; i < size + d.int(2); i++)
      s.trans.push({
        from: d.pick(s.kids).name, to: d.pick(s.kids).name, on: timed && d.chance(0.2) ? 'after 5 [SI::s]' : d.pick(['E', 'F']),
        ...(d.chance(0.35) ? { guard: d.pick(['x > 1', 'x == 0', 'x < 3']) } : {}),
        ...(d.chance(0.3) ? { effect: `x := ${d.int(4)}` } : {}),
      });
  };
  const m: St = { name: 'M', kids: [], trans: [], start: '' };
  fill(m, 2, 3);
  return m;
}

function writeMachine(m: St, how: { short?: boolean; start?: 'entry' | 'transition'; typed?: boolean; whole?: boolean }): string {
  const defs: string[] = [];
  const trans = (t: Tr, whole: boolean): string =>
    `${whole ? `transition first ${t.from} ` : ''}accept ${t.on}${t.guard ? ` if ${t.guard}` : ''}${t.effect ? ` do assign ${t.effect}` : ''} then ${t.to};`;
  const inner = (s: St): string => {
    const out: string[] = [];
    const entry = s.entry ? `entry action en${s.name} { assign ${s.entry}; }` : '';
    if (s.parallel || s.kids.length === 0) out.push(entry);
    else if (how.start === 'entry') out.push(`${entry || 'entry;'} then ${s.start};`);
    else if (how.start === 'transition') out.push(`${entry || `entry action en${s.name};`} transition en${s.name} then ${s.start};`);
    else out.push(`${entry} first start then ${s.start};`);
    if (s.exit) out.push(`exit action { assign ${s.exit}; }`);
    for (const k of s.kids) {
      const body = inner(k).trim();
      const word = k.parallel ? ' parallel' : '';
      if (how.typed && body) { defs.push(`state def D${k.name}${word} { ${body} }`); out.push(`state ${k.name} : D${k.name};`); }
      else out.push(body ? `state ${k.name}${word} { ${body} }` : `state ${k.name};`);
      if (how.short) for (const t of s.trans.filter((x) => x.from === k.name)) out.push(trans(t, false));
    }
    if (!how.short) for (const t of s.trans) out.push(trans(t, true));
    return out.join(' ');
  };
  const body = inner(m);
  const machine = how.whole ? `state def MD { ${body} } state M : MD;` : `state M { ${body} }`;
  return `package G { item def E; item def F; part def H { attribute x : ScalarValues::Integer = 0; ${machine} ${defs.join(' ')} } }`;
}

function statesCase(d: Draw): Case {
  const m = drawMachine(d);
  return {
    forms: [
      ['plain', writeMachine(m, {})], ['target shorthand', writeMachine(m, { short: true })], ['start by entry', writeMachine(m, { start: 'entry' })],
      ['start by a transition', writeMachine(m, { start: 'transition' })], ['states by definitions', writeMachine(m, { typed: true })], ['machine by a definition', writeMachine(m, { whole: true })],
    ],
  };
}

function statesAnswer(model: Model): string[] {
  // A machine written as a definition is asked about there: its usage declares no state of its own.
  const id = (model.all().find((e) => e.declaredName === 'MD') ?? model.all().find((e) => e.declaredName === 'M' && e.eClass === 'StateUsage'))!.id;
  return ['s0', 's1', 's2'].flatMap((n) =>
    ['absence', 'existence'].map((p) => {
      const { claim } = behaviourReport(model, { machineId: id, pattern: `pattern=${p}, scope=globally, p=state ${n}` }).properties[0]!;
      return claim === 'inconclusive' ? '?' : `${p} ${n}: ${claim}`;
    }),
  );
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
  const write = (how: { other?: boolean; def?: boolean; split?: boolean }): string => {
    const eq = ([i, v]: Lit): string => `${points[i]!.name} == ${how.def ? `V${i}` : points[i]!.name}::${v}`;
    const said = rules.map((r) => {
      const [a, b] = [eq(r.a), eq(r.b)];
      const plain = r.kind === 'excludes' ? `not (${a} and ${b})` : r.kind === 'requires' ? `${a} implies ${b}` : `${a} or ${b}`;
      const other = r.kind === 'excludes' ? `${b} implies not (${a})` : r.kind === 'requires' ? `not (${a}) or ${b}` : `not (${a}) implies ${b}`;
      return `assert constraint { ${how.other ? other : plain} }`;
    }).join(' ');
    const body = (i: number): string => points[i]!.variants.map((v) => `variant part ${v} : E;`).join(' ');
    const defs = how.def ? points.map((_, i) => `variation part def V${i} :> E { ${body(i)} }`).join(' ') : '';
    const uses = points.map((p, i) => (how.def ? `part ${p.name} : V${i};` : `variation part ${p.name} : E { ${body(i)} }`)).join(' ');
    return `package G { part def E; ${defs} ${how.split ? `part def Base { ${uses} } part def Car :> Base { ${said} }` : `part def Car { ${uses} ${said} }`} }`;
  };
  return {
    truth: all.filter(holds).map((c) => [...c].sort().join('+')).sort().join(' ') || 'void',
    forms: [['plain', write({})], ['other form of each constraint', write({ other: true })], ['points by variation definitions', write({ def: true })], ['points inherited', write({ split: true })]],
  };
}

function variabilityAnswer(model: Model): string[] {
  const owners = variabilityReport(model).owners as unknown as { name: string; status: string; constraints: { read: boolean }[]; analysis?: { established: boolean; void: boolean; configurations: string[][] } }[];
  const car = owners.find((o) => o.name === 'G::Car');
  if (car === undefined || car.status !== 'read' || !car.analysis?.established || car.constraints.some((c) => !c.read)) return ['?'];
  if (car.analysis.void) return ['void'];
  return [car.analysis.configurations.map((c) => c.map((s) => s.split('::').pop()!).sort().join('+')).sort().join(' ')];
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
  const write = (how: { conj?: boolean; inherit?: boolean; inline?: boolean; special?: boolean; alias?: boolean; path?: boolean }): string => {
    const defs = how.inline ? '' : how.inherit
      ? `port def P0 { ${feats(p.slice(0, 1))} } port def P :> P0 { ${feats(p.slice(1))} } port def Q0 { ${feats(q.slice(0, 1))} } port def Q :> Q0 { ${feats(q.slice(1))} }`
      : `port def P { ${feats(p)} } port def Q { ${feats(q, how.conj)} }`;
    const [pt, qt] = how.inline ? [` { ${feats(p)} }`, ` { ${feats(q)} }`] : [' : P;', how.conj ? ' : ~Q;' : ' : Q;'];
    const extra = `${how.special ? 'part def A2 :> A; part def B2 :> B; ' : ''}`;
    const [ta, tb] = how.special ? ['A2', 'B2'] : ['A', 'B'];
    const port = how.alias ? ['pp', 'qq'] : ['p', 'q'];
    const al = (n: string, x: string): string => (how.alias ? ` alias ${n} for ${x};` : '');
    const parts = `part a : ${ta}; part b : ${tb};`;
    const link = `interface l connect a.${port[0]} to b.${port[1]};`;
    return `package G { item def I; item def J; item def K :> I; ${defs} part def A { port p${pt}${al('pp', 'p')} } part def B { port q${qt}${al('qq', 'q')} } ${extra}${how.path ? `part def S { ${parts} } part s : S { ${link} }` : `${parts} ${link}`} }`;
  };
  return {
    truth: meets(p, q) && meets(q, p) ? 'conform' : 'do not conform',
    forms: [
      ['plain', write({})], ['conjugated definition', write({ conj: true })], ['features inherited', write({ inherit: true })], ['features in the port', write({ inline: true })],
      ['parts specialised', write({ special: true })], ['ports by an alias', write({ alias: true })], ['inherited parts', write({ path: true })],
    ],
  };
}

function interfacesAnswer(model: Model): string[] {
  const found = RULES_BY_ID.get('connection-compatibility')!.run(model).filter((x) => x.severity !== 'info');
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
      ['values bound', `package G { ${base} part def C { attribute mw : ${V} = ${kg(m)}; part w : P; part v : P { attribute :>> m = ${kg(k)}; } bind w.m = mw; } ${req(kg(bound))} }`],
      ['other unit', `package G { ${base} part def C { part w : P { attribute :>> m = ${m * 1000}.0 [SI::g]; } part v : P { attribute :>> m = ${kg(k)}; } } ${req(`${bound * 1000}.0 [SI::g]`)} }`],
      ['a named bound', `package G { ${base} part def C { attribute top : ${V} = ${kg(bound)}; part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } ${req('c.top')} }`],
      ['terms the other way', `package G { ${base} part def C { part w : P { attribute :>> m = ${kg(m)}; } part v : P { attribute :>> m = ${kg(k)}; } } requirement r { subject c : C; require constraint { not (c.v.m + c.w.m ${{ '<=': '>', '>=': '<', '<': '>=', '>': '<=' }[op]} ${kg(bound)}) } } }`],
    ],
  };
}

async function blocksAnswer(model: Model): Promise<string[]> {
  const { results } = await verifyModel(model, { engine: 'literal' });
  return results.filter((r) => r.requirement?.qualifiedName === 'G::r').map((r) => (r.claim === 'holds-at-values' ? 'holds' : r.claim === 'refuted' ? 'fails' : '?'));
}

/* ─────────────────────────────── the comparison ─────────────────────────────── */

const AREAS: Record<Area, { draw: (d: Draw) => Case; answer: (m: Model) => string[] | Promise<string[]> }> = {
  states: { draw: statesCase, answer: statesAnswer },
  variability: { draw: variabilityCase, answer: variabilityAnswer },
  interfaces: { draw: interfacesCase, answer: interfacesAnswer },
  blocks: { draw: blocksCase, answer: blocksAnswer },
};

export interface Tally { same: Record<string, number>; undecided: Record<string, number>; wrong: string[] }

/** `count` random models of `area` from `seed`, each in every form and once saved and opened again. */
export async function compareForms(area: Area, seed: number, count: number): Promise<Tally> {
  const { draw, answer } = AREAS[area];
  const d = new Draw(seed);
  const tally: Tally = { same: {}, undecided: {}, wrong: [] };
  for (let i = 0; i < count; i++) {
    const c = draw(d);
    let plain: string[] | undefined;
    const judge = async (form: string, text: string): Promise<Model | undefined> => {
      const { model, report } = await loadModelText(text);
      const error = report.diagnostics.find((x) => x.severity === 'error');
      if (error !== undefined || model === undefined || model === null) { tally.wrong.push(`${form}: does not load, ${error?.message}\n${text}`); return undefined; }
      const got = await answer(model);
      const want = c.truth !== undefined ? [c.truth] : plain;
      plain ??= got;
      if (want === undefined) return model;
      if (got.length === 0) tally.wrong.push(`${form}: no answer\n${text}`);
      got.forEach((g, j) => {
        if (g === '?') tally.undecided[form] = (tally.undecided[form] ?? 0) + 1;
        else if (g === want[j] || want[j] === '?') tally.same[form] = (tally.same[form] ?? 0) + 1;
        else tally.wrong.push(`${form}: ${g}, where it is ${want[j]}\n${text}${c.truth === undefined ? `\n${c.forms[0]![1]}` : ''}`);
      });
      return model;
    };
    for (const [form, text] of c.forms) {
      const model = await judge(form, text);
      if (form === 'plain' && model !== undefined) await judge('saved', serializeUserModelSignals(model).text);
    }
  }
  return tally;
}
