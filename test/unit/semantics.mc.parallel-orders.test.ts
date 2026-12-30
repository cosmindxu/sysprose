/**
 * Coupled regions of a parallel state (SysML v2 §7.18.2: concurrent, no order fixed). The interpreter applies the
 * regions in declaration order; the explorer explores EVERY order, so its reachable leaf sets include each
 * interpreter run, in either declaration order, and equal the union over every declaration-order permutation.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { runComplete, runStateMachine } from '../../src/semantics/execute';
import { exploreMachine, reachReport } from '../../src/semantics/mc/explore';
import { parallelRefusal } from '../../src/semantics/mc/parallel';
import { WITNESS_NOT_REPLAYED_CODE, checkProperty, type PropertyText } from '../../src/semantics/mc/patterns';
import { SEMANTIC_PROFILE } from '../../src/semantics/mc/profile';

const find = (m: any, n: string): any => m.all().find((e: any) => m.qualifiedName(e.id) === n);
const load = async (src: string): Promise<any> => (await loadModelText(src, { fileName: 'po.sysml' })).model;

const R: Record<string, string> = {
  r1: 'state r1 { entry; then a1; state a1; state a2 { entry assign n := 1; } transition t1 first a1 accept f then a2; }',
  r2: 'state r2 { entry; then b1; state b1; state b2 { entry assign n := 2; } transition t2 first b1 accept f if n == 1 then b2; }',
  r3: 'state r3 { entry; then c1; state c1; state c2; transition t3 first c1 accept f if n == 2 then c2; }',
  r4: 'state r4 { entry; then d1; state d1; state d2 { entry assign n := 0; } transition t4 first d1 accept g then d2; }',
  r5: 'state r5 { entry; then e1; state e1; state e2; transition t5 first e1 accept f if n == 0 then e2; }',
};
const text = (order: string[]): string =>
  `package P { item def f; item def g; state def M { attribute n : Integer = 0; entry; then p; state p parallel { ${order.map((k) => R[k]).join(' ')} } } }`;
const perms = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
const EV = ['f', 'g'];
const seqs = (len: number): string[][] => {
  let layer: string[][] = [[]];
  let out: string[][] = [[]];
  for (let i = 0; i < len; i++) {
    layer = layer.flatMap((s) => EV.map((x) => [...s, x]));
    out = out.concat(layer);
  }
  return out;
};
async function interpLeaves(order: string[], len: number): Promise<Set<string>> {
  const model = await load(text(order));
  const id = find(model, 'P::M').id;
  const out = new Set<string>();
  for (const s of seqs(len)) {
    const r = runStateMachine(model, id, s);
    expect(r.unopened, s.join(',')).toBeUndefined();
    out.add(r.activeStates.map((x: string) => model.qualifiedName(x)).sort().join(' | '));
  }
  return out;
}
async function walkLeaves(order: string[]): Promise<{ set: Set<string>; walk: any }> {
  const model = await load(text(order));
  const walk = exploreMachine(model, find(model, 'P::M').id);
  return { set: new Set(walk.configRegionLeaves.map((ls: readonly string[]) => ls.map((s) => model.qualifiedName(s)).sort().join(' | '))), walk };
}

describe('coupled regions are explored in every order', () => {
  for (const keys of [['r1', 'r2'], ['r1', 'r2', 'r3'], ['r1', 'r2', 'r4', 'r5']]) {
    it(`${keys.join('+')}: the walk includes both declaration orders' runs and the union over all orders`, async () => {
      const { set: walked, walk } = await walkLeaves(keys);
      expect(walk.unsupported).toEqual([]);
      expect(walk.exhaustive).toBe(true);
      const len = keys.length > 3 ? 4 : 5;
      const union = new Set<string>();
      for (const o of perms(keys)) for (const k of await interpLeaves(o, len)) union.add(k);
      for (const k of union) expect(walked.has(k), `the walk lacks ${k}`).toBe(true);
      for (const k of await interpLeaves(keys, len)) expect(walked.has(k)).toBe(true);
      for (const k of await interpLeaves([...keys].reverse(), len)) expect(walked.has(k)).toBe(true);
      // Every order is a run of the machine, so nothing the walk holds is outside the union for these small machines.
      expect([...walked].sort()).toEqual([...union].sort());
      // The walk of the permuted text is the same set: the walk does not depend on the declaration order.
      expect([...(await walkLeaves([...keys].reverse())).set].sort()).toEqual([...walked].sort());
    });
  }

  it('the non-declaration order is reached: r2 before r1 leaves r2 behind', async () => {
    const { set } = await walkLeaves(['r1', 'r2']);
    expect([...set].some((k) => k.includes('::r1::a2') && k.includes('::r2::b1'))).toBe(true);
    expect([...set].some((k) => k.includes('::r1::a2') && k.includes('::r2::b2'))).toBe(true);
  });

  it('uncoupled regions keep one order (same result in every order)', async () => {
    const model = await load(
      `package P { item def f; state def M { entry; then p; state p parallel { state r1 { entry; then a; state a; state b; transition t first a accept f then b; } state r2 { entry; then c; state c; state d; transition u first c accept f then d; } } } }`,
    );
    const w = exploreMachine(model, find(model, 'P::M').id);
    expect(w.exhaustive).toBe(true);
    // One `f` moves one of them: {a c}, {b c}, {a d}, {b d}.
    expect(w.configRegionLeaves.length).toBe(4);
  });

  it('more than 4 coupled regions are refused with a stated reason', async () => {
    const model = await load(text(['r1', 'r2', 'r3', 'r4', 'r5']));
    const id = find(model, 'P::M').id;
    expect(parallelRefusal(model, id)?.reason).toMatch(/coupled through the attribute store.*at most 4 regions/);
    const w = exploreMachine(model, id);
    expect(w.exhaustive).toBe(false);
    expect(w.unsupported[0].construct).toBe('parallel-regions');
  });

  it('the profile states every order, and a witness is replayed, withheld only where it needs another order', () => {
    const f = SEMANTIC_PROFILE.find((x) => x.field === 'regions')!;
    expect(f.reading).toContain('EVERY order');
    expect(f.reading).toContain('a witness whose path applies coupled regions in another order is withheld');
  });
});

describe('a guard in a region reads the attributes of the machine that holds it', () => {
  it('is decided, as the interpreter decides it (lexical scope through the parallel state)', async () => {
    const t = `package P { state def M { attribute n : Integer = 0; entry; then p;
      state p parallel { state r1 { entry; then b1; state b1; state b2; transition t2 first b1 accept f if n == 0 then b2; } } } }`;
    const { model } = await loadModelText(t, { fileName: 'scope.sysml' });
    const m: any = reachReport(model!).machines[0];
    expect(m.exhaustive).toBe(true);
    expect(m.undeterminedGuards ?? []).toEqual([]);
  });
});

// What the regions of a parallel state do on entering, leaving and stepping, in every order.
//
// SysML v2 §7.18.1 and §7.18.2: the substates of a parallel state "are performed concurrently", and States::StateAction puts no
// succession between them. So where two regions touch one value, a state only another order reaches is reached, and no answer that
// says "never" may rest on the order they are written in. Every expected answer here is derived by hand from the orders of the
// assignments, each of which is one step (§7.17.1 "atomically", §7.17.9 "at the time of the assignment").
describe('what the regions do on being entered and left, and in one step', () => {
  const load = async (body: string): Promise<any> =>
    (await loadModelText(`package P { part x { attribute g : Integer := 0; attribute h : Integer := 0; exhibit state st { ${body} } } }`, { fileName: 'ro.sysml' })).model;
  const machine = (model: any): string => model.all().find((e: any) => e.declaredName === 'st').id;

  async function walk(body: string): Promise<{ whole: boolean; configs: number; unreachable: string[]; dead: string[]; open: string[]; reached: string[]; why: string; refused: string[]; report: any }> {
    const report = reachReport(await load(body));
    const m = report.machines[0]!;
    return {
      whole: m.exhaustive,
      configs: m.configs,
      unreachable: m.states.unreachable.map((s) => s.name).sort(),
      dead: m.transitions.dead.map((t) => t.name ?? '').sort(),
      open: m.states.undecided.map((s) => s.name).sort(),
      reached: m.states.reachable.map((s) => s.name),
      why: m.ordersUnread ?? '',
      refused: m.unsupported.map((u) => u.detail),
      report,
    };
  }
  async function run(body: string, events: string[]): Promise<{ in: string[]; g: unknown; notes: string[]; whole: boolean }> {
    const model = await load(body);
    const r = runStateMachine(model, machine(model), events);
    return { in: r.activeStates.map((s) => model.get(s).declaredName).sort(), g: r.valueStore.get('g'), notes: r.undecided ?? [], whole: runComplete(r) };
  }

  /** Into the parallel state `p` on `e`. */
  const into = (regions: string, after = ''): string => `entry; then i; state i; transition go first i accept e then p; state p parallel { ${regions} } ${after}`;
  /** A region that only asks: at its start it leaves for `name` on `f` where `guard` holds. */
  const asks = (r: string, guard: string, name = 'c'): string => `state ${r} { entry; then ${r}s; state ${r}s; state ${name}; transition t${name} first ${r}s accept f if ${guard} then ${name}; }`;

  describe('the two seeds, reduced', () => {
    // Seed 81. g := 2 and g := 3 in either order: g is 3 or 2, and with 2 the transition is taken.
    const STEP = into(
      'state r1 { entry; then a; state a { entry assign g := 2; } state s9; transition t first a accept f if g == 2 then s9; } state r2 { entry assign g := 3; }',
    );
    it('entries on a step into the parallel state: the state only the other order reaches is reached', async () => {
      const w = await walk(STEP);
      expect([w.whole, w.unreachable, w.dead]).toEqual([true, [], []]);
      expect(w.reached).toContain('s9');
    });
    // Seed 32. From g = 1: 0 then + 2 is 2; + 2 then 0 is 0, and with 0 the transition is taken.
    const OPEN =
      'entry assign g := 1; then p; state p parallel { state r1 { entry; then a; state a { entry assign g := 0; } } state r2 { entry assign g := g + 2; then b; state b; state c; transition t first b accept e if g != 2 then c; } }';
    it('entries as the machine opens: the walk starts from what every order comes to', async () => {
      const w = await walk(OPEN);
      expect([w.whole, w.unreachable, w.dead]).toEqual([true, [], []]);
      expect(w.reached).toContain('c');
      const never = await walk(OPEN.replace('g != 2', 'g == 1'));
      expect([never.whole, never.unreachable, never.dead]).toEqual([true, ['c'], ['t']]);
    });
  });

  describe('every order of what the regions do is followed', () => {
    it('entry against entry, a change that reads: + 1 and * 3 from 0', async () => {
      // (0 + 1) * 3 = 3, 0 * 3 + 1 = 1. Never 4.
      const m = (k: number): string => into(`state r1 { entry assign g := g + 1; } state r2 { entry assign g := g * 3; } ${asks('r3', `g == ${k}`)}`);
      for (const k of [3, 1]) expect((await walk(m(k))).unreachable, String(k)).toEqual([]);
      const never = await walk(m(4));
      expect([never.whole, never.unreachable, never.dead]).toEqual([true, ['c'], ['tc']]);
    });

    it('exit against exit', async () => {
      const m = (k: number): string =>
        `entry; then p; state p parallel { state r1 { exit assign g := 1; } state r2 { exit assign g := 2; } } transition leave first p accept e then q; state q; state z; transition t first q accept f if g == ${k} then z;`;
      for (const k of [1, 2]) expect((await walk(m(k))).unreachable, String(k)).toEqual([]);
      const never = await walk(m(3));
      expect([never.whole, never.unreachable]).toEqual([true, ['z']]);
    });

    it('the exit, effect and entry of one region against those of another, on one event', async () => {
      // r1: g := g + 1 (exit), g := g * 2 (effect), g := g + 3 (entry). r2 on the same event: g := 0 (effect), nothing else.
      // The 0 comes before all three (5), after the exit (3), after the effect (3) or after the entry (0).
      const m = (k: number): string =>
        `entry; then p; state p parallel {
          state r1 { entry; then a; state a { exit assign g := g + 1; } state b { entry assign g := g + 3; } transition t1 first a accept e do assign g := g * 2 then b; }
          state r2 { entry; then d; state d; state d2; transition t2 first d accept e do assign g := 0 then d2; }
          ${asks('r3', `g == ${k}`)} }`;
      for (const k of [5, 3, 0]) expect((await walk(m(k))).unreachable, String(k)).toEqual([]);
      const never = await walk(m(8));
      expect([never.whole, never.unreachable]).toEqual([true, ['c']]);
    });

    it('no entry falls between the guard and the effect of a transition (KerML 9.2.11.1, isRunToCompletion)', async () => {
      // r1 goes with g == 0 and adds 1; the entry of r2 sets 5. 5 then no step, or 0 -> 1 -> 5. Never 6.
      const m = (k: number): string =>
        `entry; then p; state p parallel {
          state r1 { entry; then a; state a; state b; transition t1 first a accept e if g == 0 do assign g := g + 1 then b; }
          state r2 { entry; then d; state d; state d2 { entry assign g := 5; } transition t2 first d accept e then d2; }
          ${asks('r3', `g == ${k}`)} }`;
      expect((await walk(m(5))).unreachable).toEqual([]);
      const never = await walk(m(6));
      expect([never.whole, never.unreachable]).toEqual([true, ['c']]);
    });

    it('nested parallel states', async () => {
      // Three writers at two depths: any of them may be the last.
      const m = (k: number): string =>
        into(`state r1 { entry; then n; state n parallel { state n1 { entry assign g := 1; } state n2 { entry assign g := 2; } } } state r2 { entry assign g := 3; } ${asks('r3', `g == ${k}`)}`);
      for (const k of [1, 2, 3]) expect((await walk(m(k))).reached, String(k)).toContain('c');
      // Still 0 only before the others are entered, where an `f` may come or not (KerML 9.2.11.1).
      const early = await walk(m(0));
      expect([early.whole, early.unreachable, early.open]).toEqual([true, [], ['c']]);
      const never = await walk(m(5));
      expect([never.whole, never.unreachable]).toEqual([true, ['c']]);
    });

    it('three regions', async () => {
      // From 0: + 1, * 2, := 3. 3 first: 3 + 1 = 4, * 2 = 8; 3 * 2 = 6, + 1 = 7. 3 between or last: 6, 4, 3. Never 5.
      const m = (k: number): string =>
        into(`state r1 { entry assign g := g + 1; } state r2 { entry assign g := g * 2; } state r3 { entry assign g := 3; } ${asks('r4', `g == ${k}`)}`);
      for (const k of [8, 7, 6, 4, 3]) expect((await walk(m(k))).unreachable, String(k)).toEqual([]);
      const never = await walk(m(5));
      expect([never.whole, never.unreachable]).toEqual([true, ['c']]);
    });

    it('a property only another order breaks is not passed, and one that some order meets is not called not covered', async () => {
      const model = await load(into(`state r1 { entry assign g := 2; } state r2 { entry assign g := 3; } ${asks('r3', 'g == 2')}`));
      const ask = (pattern: string): { claim: string; code: string | null } => checkProperty(model, machine(model), { source: 'flag', carrier: null, scope: 'globally', pattern, p: 'state c' } as PropertyText);
      // The run that breaks it takes the regions in another order than the interpreter, which cannot replay it.
      expect([ask('absence').claim, ask('absence').code]).toEqual(['inconclusive', WITNESS_NOT_REPLAYED_CODE]);
      expect(ask('cover').claim).toBe('inconclusive');
    });
    it('a property is not passed where an order is not followed', async () => {
      const model = await load('entry; then p; state p parallel { state r1 { entry action { assign g := 1; then assign g := 2; } } state r2 { entry assign h := g; } ' + asks('r3', 'h == 1') + ' }');
      const v = checkProperty(model, machine(model), { source: 'flag', carrier: null, scope: 'globally', pattern: 'absence', p: 'state c' } as PropertyText);
      expect(v.claim).toBe('inconclusive');
      expect(v.detail).toMatch(/performed in no order.*`g`/);
    });
  });

  describe('what is not followed is withheld, with the regions and the value', () => {
    it('is told as a finding, and no state is called unreachable', async () => {
      const w = await walk('entry; then p; state p parallel { state r1 { entry action { assign g := 1; then assign g := 2; } } state r2 { entry assign h := g; } ' + asks('r3', 'h == 1') + ' }');
      expect([w.whole, w.unreachable, w.dead]).toEqual([false, [], []]);
      const f = w.report.diagnostics.map((x: any) => `${x.code} ${x.message}`).join('\n');
      expect(f).toMatch(/behaviour-unsupported-construct .*performed in no order \(SysML v2 §7\.18\.1\).*`g`/);
      expect(f).not.toMatch(/unreachable-state|dead-transition/);
    });

    it('an entry of several steps, between which the other region may read', async () => {
      // r2 may read g at 0, 1 or 2; whole actions alone give 0 and 2, so h == 1 must not be called never.
      const w = await walk(into('state r1 { entry action { assign g := 1; then assign g := 2; } } state r2 { entry assign h := g; then b; state b; state c; transition t first b accept f if h == 1 then c; }'));
      expect([w.whole, w.unreachable, w.dead]).toEqual([false, [], []]);
      expect(w.why).toMatch(/r1.* and .*r2.* both touch `g`.*takes several steps/);
    });

    it('a region that may go on while the state around it is being left', async () => {
      // r2 is left first and sets 1: r1 may still go to c before it is left.
      const w = await walk('entry; then p; state p parallel { state r1 { entry; then a; state a; state c; transition t first a if g == 1 then c; } state r2 { exit assign g := 1; } } transition leave first p accept e then q; state q;');
      expect([w.whole, w.unreachable, w.dead]).toEqual([false, [], []]);
      expect(w.why).toMatch(/may go on with no event before the state around it is left/);
    });
  });

  // Nothing in KerML 9.2.11.1 holds a region back while another is between two of its actions: a transition that needs no event may
  // be taken as soon as its source is active and its guard is true, and a guard may be true for that moment only. A region may wait
  // as well.
  describe('a region does not wait for another to come to rest', () => {
    const B = (guard = 'g == 1', more = ''): string => `state B { entry; then b1; state b1; state b2; transition tb first b1 if ${guard} then b2; ${more} }`;
    const both = (a: string, b = B()): string => `entry; then p; state p parallel { ${a} ${b} }`;
    const EXIT_EFFECT = 'state A { entry; then a1; state a1 { exit assign g := 1; } state a2; transition ta first a1 accept e do assign g := 0 then a2; }';
    const EFFECT_ENTRY = 'state A { entry; then a1; state a1; state a2 { entry assign g := 0; } transition ta first a1 accept e do assign g := 1 then a2; }';
    const TWO_ENTRIES = 'state A { entry assign g := 1; then a1; state a1 { entry assign g := 0; } }';
    const TWO_STEPS = 'state A { entry; then a0; state a0; state a1 { entry assign g := 1; } state a2 { entry assign g := 0; } transition t0 first a0 accept e then a1; transition t1 first a1 then a2; }';
    const cases: [string, (b: string) => string][] = [
      ['between an exit and an effect', (b) => both(EXIT_EFFECT, b)],
      ['between an effect and an entry', (b) => both(EFFECT_ENTRY, b)],
      ['between two entries, on a step into the parallel state', (b) => into(`${TWO_ENTRIES} ${b}`)],
      ['between two entries, as the machine opens', (b) => both(TWO_ENTRIES, b)],
      ['between two transitions with no event', (b) => both(TWO_STEPS, b)],
    ];
    for (const [name, m] of cases) {
      it(`a guard reads a value held ${name}`, async () => {
        const w = await walk(m(B()));
        expect([w.whole, w.unreachable, w.dead]).toEqual([true, [], []]);
        const never = await walk(m(B('g == 2')));
        expect([never.whole, never.unreachable, never.dead]).toEqual([true, ['b2'], ['tb']]);
        // It may wait too: B still stands in b1 when A is done.
        const model = await load(m(B()));
        const all = exploreMachine(model, machine(model)).configRegionLeaves.map((l) => l.map((x) => model.get(x).declaredName).join(' '));
        expect(all.filter((l) => l.startsWith('a')).map((l) => l.split(' ')[1])).toEqual(expect.arrayContaining(['b1', 'b2']));
      });
    }

    it('an event is accepted only by a state that was active when it came', async () => {
      // b2 is entered after e has come, and g is 1 within that step only: another e would have to come in it, which the text leaves open.
      const w = await walk(both(EXIT_EFFECT, B('g == 1', 'state b3; transition tc first b2 accept e if g == 1 then b3;')));
      expect([w.whole, w.unreachable, w.open]).toEqual([true, [], ['b3']]);
    });

    it('a state passed within one step is reached, and no order of states is answered over it', async () => {
      const model = await load(both(EXIT_EFFECT, B('g == 1', 'state b3; transition tc first b2 if g == 1 then b3;')));
      const w = exploreMachine(model, machine(model));
      expect([w.exhaustive, model.get(w.passed!).declaredName]).toEqual([true, 'b2']);
      const ask = (text: Partial<PropertyText>): string => checkProperty(model, machine(model), { source: 'flag', carrier: null, scope: 'globally', ...text } as PropertyText).claim;
      // b3 is always after b2, but one configuration follows another without it.
      expect(ask({ pattern: 'precedence', p: 'state b3', s: 'state b2' })).toBe('inconclusive');
      expect(ask({ pattern: 'precedence', p: 'state a2', s: 'state a1' })).toBe('inconclusive');
      expect(ask({ pattern: 'absence', p: 'g == 3' })).toBe('pass');
    });
  });

  describe('where an entry of another region may fall in a transition (KerML 9.2.10.1, 9.2.11.1, 9.2.11.2.2)', () => {
    const b = 'state B { entry; then b1; state b1; state b2 { entry assign g := (g * 2) % 4; } transition tb first b1 accept e then b2; }';
    // `open`: only where an event comes between two actions of the other region, which the text leaves open. Each event moves one region.
    const told = async (m: (k: number) => string, can: number[], open: number[], never: number[]): Promise<void> => {
      for (const k of can) expect((await walk(m(k))).reached, `g == ${k}`).toContain('c');
      for (const k of open) {
        const w = await walk(m(k));
        expect([w.whole, w.unreachable, w.open], `g == ${k}`).toEqual([true, [], ['c']]);
      }
      for (const k of never) {
        const w = await walk(m(k));
        expect([w.whole, w.unreachable], `g == ${k}`).toEqual([true, ['c']]);
      }
    };
    // The states inside the source end before the performance of the transition begins. From 0: := 1 on leaving c1, + 1 on leaving C.
    // * 2 before both 2, after both 0. Between them 3, where the second e comes there; 1 is so only between the two.
    for (const [name, effect] of [['with an effect', ' do assign g := g'], ['without one', '']] as const) {
      it(`between the exit of a state inside the source and that of the source, ${name}`, async () => {
        await told(
          (k) => `entry; then p; state p parallel { state A { entry; then C; state C { entry; then c1; exit assign g := (g + 1) % 4; state c1 { exit assign g := 1; } } state a2; transition ta first C accept e${effect} then a2; } ${b} ${asks('r3', `g == ${k}`)} }`,
          [2, 0],
          [3, 1],
          [],
        );
      });
    }
    it('between the exits of the regions of a parallel source and its own', async () => {
      await told(
        (k) =>
          `entry; then p; state p parallel { state A { entry; then P; state P parallel { exit assign g := (g + 1) % 4; state r { entry; then r1; state r1 { exit assign g := 1; } } state s { entry; then s1; state s1; } } state a2; transition ta first P accept e do assign g := g then a2; } ${b} ${asks('r3', `g == ${k}`)} }`,
        [2, 0],
        [3, 1],
        [],
      );
    });
    const two = (guard: string) => (k: number): string =>
      `entry; then i; state i; transition go first i accept e then p; state p parallel {
        state A { entry; then a1; state a1; state a2 { entry assign g := (g * 2) % 4; } transition ta first a1 then a2; }
        state B { entry; then b1; state b1 { exit assign g := 1; } state b2; transition tb first b1${guard} do assign g := (g + 1) % 4 then b2; }
        ${asks('r3', `g == ${k}`)} }`;
    it('between the exit of the source and the effect, where the transition has no trigger and no guard', async () => {
      // It holds the effect alone. := 1, * 2, + 1 is 3; * 2 last is 0; * 2 first is 2.
      await told(two(''), [3, 0, 2], [1], []);
    });
    it('not there where it has a guard, which begins it', async () => {
      await told(two(' if h == 0'), [0, 2], [1], [3]);
    });
  });

  describe('a machine that opens in several ways', () => {
    const open = (more: string): string => `entry; then p; state p parallel { state r1 { entry assign g := 2; } state r2 { entry assign g := 3; } ${more} }`;
    const ask = async (body: string, text: Partial<PropertyText>): Promise<any> => {
      const model = await load(body);
      return checkProperty(model, machine(model), { source: 'flag', carrier: null, scope: 'globally', ...text } as PropertyText);
    };
    it('is walked from each, and what holds in all of them passes', async () => {
      const model = await load(open(asks('r3', 'g == 2')));
      const w = exploreMachine(model, machine(model));
      expect([w.exhaustive, w.openings]).toEqual([true, 2]);
      expect((await ask(open(asks('r3', 'g == 1')), { pattern: 'absence', p: 'state c' })).claim).toBe('pass');
      expect((await ask(open(asks('r3', 'g == 1')), { pattern: 'cover', p: 'state c' })).claim).toBe('not-covered');
    });
    it('a property broken only where it opens in another order is not passed, and not failed either', async () => {
      for (const p of ['state c', 'g == 2']) {
        const v = await ask(open(asks('r3', 'g == 2')), { pattern: 'absence', p });
        expect([v.claim, v.code], p).toEqual(['inconclusive', WITNESS_NOT_REPLAYED_CODE]);
      }
    });
    it('a property a run of the interpreter breaks fails, whatever the other orders do', async () => {
      for (const p of ['state c', 'g != 0']) expect((await ask(open(asks('r3', 'g >= 2')), { pattern: 'absence', p })).claim, p).toBe('fail');
    });
    it('recovery is asked of every configuration, from whichever opening', async () => {
      // Opened with g = 2 it comes to c and stays there; with 3, which is the interpreter's, it never does.
      const m = (k: number): string => open(`state r3 { entry; then d; state d; state c; transition t first d if g == ${k} then c; }`);
      expect((await ask(m(2), { pattern: 'recovery', p: 'state d' })).claim).toBe('fail');
      expect((await ask(m(1), { pattern: 'recovery', p: 'state d' })).claim).toBe('pass');
    });
  });

  describe('regions that touch no common value are as they were', () => {
    it('one order, the same configurations, and every answer', async () => {
      const w = await walk(into(`state r1 { entry assign g := 2; exit assign g := 4; } state r2 { entry assign h := 3; exit assign h := 5; } state r3 { entry; then d; state d; }`, 'transition leave first p accept f then q; state q;'));
      // i, p, q: three configurations, as before.
      expect([w.whole, w.configs, w.unreachable, w.why]).toEqual([true, 3, [], '']);
    });
    it('regions that write one value alike come to one configuration', async () => {
      const w = await walk(into(`state r1 { entry assign g := 2; } state r2 { entry assign g := 2; } ${asks('r3', 'g == 1')}`));
      expect([w.whole, w.configs, w.unreachable, w.dead]).toEqual([true, 2, ['c'], ['tc']]);
    });
    it('a run of them says nothing', async () => {
      const r = await run(into('state r1 { entry assign g := 2; } state r2 { entry assign h := 3; }'), ['e']);
      expect([r.g, r.notes]).toEqual([2, []]);
    });
  });

  describe('a run says where its values are those of one order of the regions', () => {
    const NOTE = /r1` and .*r2` both touch `g`.*nothing puts one region of a parallel state before another \(SysML v2 §7\.18\.1\).*order they are written in/;
    it('entered', async () => {
      const r = await run(into('state r1 { entry assign g := 2; } state r2 { entry assign g := 3; }'), ['e']);
      expect([r.g, r.whole]).toEqual([3, false]);
      expect(r.notes).toHaveLength(1);
      expect(r.notes[0]).toMatch(NOTE);
    });
    it('as the machine opens', async () => {
      const r = await run('entry; then p; state p parallel { state r1 { entry assign g := 2; } state r2 { entry assign g := 3; } }', []);
      expect(r.notes[0]).toMatch(NOTE);
    });
    it('left', async () => {
      const r = await run('entry; then p; state p parallel { state r1 { exit assign g := 1; } state r2 { exit assign g := 2; } } transition leave first p accept e then q; state q;', ['e']);
      expect([r.in, r.g]).toEqual([['q'], 2]);
      expect(r.notes[0]).toMatch(NOTE);
    });
    it('not on an event, which moves one region alone', async () => {
      const r = await run(
        'entry; then p; state p parallel { state r1 { entry; then a; state a; state a2; transition t1 first a accept e do assign g := 1 then a2; } state r2 { entry; then b; state b; state b2; transition t2 first b accept e if g == 1 then b2; } }',
        ['e'],
      );
      // Only r1 can take it, as g is 0 when it comes, and it is spent: nothing is one of several here.
      expect([r.in, r.notes]).toEqual([['a2', 'b'], []]);
    });
    it('with no event, one after the other', async () => {
      const r = await run(
        into('state r1 { entry; then a1; state a1; state a2; transition t1 first a1 do assign g := 1 then a2; } state r2 { entry; then b1; state b1; state b2; transition t2 first b1 do assign g := 2 then b2; }'),
        ['e'],
      );
      expect(r.in).toEqual(['a2', 'b2']);
      expect(r.notes[0]).toMatch(NOTE);
    });
    it('not where every order gives the same', async () => {
      const r = await run(into('state r1 { entry assign g := g + 2; } state r2 { entry assign g := g + 3; }'), ['e']);
      expect([r.g, r.notes]).toEqual([5, []]);
    });
  });
});
