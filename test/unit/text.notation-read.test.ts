/**
 * Notation the standard's own example models use and this tool once stopped at (2026-12-24): each form is read without an error,
 * means what the clause says, and is written back so that it reads the same. The models here are this project's own.
 */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { serializeElement } from '@text/serializer';
import { saveRoundTripLosses } from '@text/save-roundtrip';
import { holdsBackVerdicts } from '@text/langium/diagnostic-codes';
import { reachReport } from '@semantics/mc/explore';
import { runActionFlow } from '@semantics/execute';
import { checkConstraints } from '@semantics/evaluate-model';
import { checkConstraintsNumeric } from '@semantics/solver';
import { loadZ3 } from '@semantics/smt/z3-bridge';
import { verifyModel } from '@api/index';
import type { ElementRecord } from '@core/index';

const load = async (body: string) => {
  const l = await loadModelText(`package P { ${body} }`, { fileName: 'n.sysml' });
  const m = l.model!;
  const own = m.all().filter((e) => e.attrs.isLibrary !== true);
  return { m, own, d: l.report.diagnostics, saved: () => serializeElement(m, m.roots().find((r) => r.attrs.isLibrary !== true)!.id) };
};
const named = (own: ElementRecord[], n: string) => own.find((e) => e.declaredName === n)!;

/** Read with no error, and nothing lost on a save; the text the save must hold. */
const FORMS: readonly [name: string, body: string, written: string][] = [
  ['an individual definition (§7.9.4)', 'part def Car; individual def Car1 :> Car;', 'individual def Car1 :> Car;'],
  ['a definition led by a keyword of the user (§7.27.4)', 'metadata def hazard; #hazard def Fire { attribute heat = 3; }', '#hazard def Fire {'],
  ['an event given by a path (§7.9.5)', 'part def D { event occurrence sent; } part d : D; part q { event d.sent; }', 'event d.sent;'],
  ['a filter and what a view exposes (§7.5.4, §7.26)', 'metadata def Safe; package Q { part x; filter @Safe; } view v { expose Q::**[@Safe]; }', 'expose Q::**[@Safe];'],
  ['an import with a condition and a body', 'metadata def Safe; package Q { part x; } package R { private import Q::*[@Safe] { doc /* why */ } }', 'private import Q::*[@Safe] {'],
  ['a comment with a language and no word (§8.2.2.4.2)', 'part a { locale "fr" /* une note */ }', 'locale "fr" /* une note */'],
  ['an enumerated value with no name (§7.8.2)', 'enum def Bore :> ScalarValues::Real { = 60.0; = 80.0; }', '= 60.0;'],
  ['a requirement declared where it is satisfied (§7.21.4)', 'requirement def R { subject s; } part car { } satisfy requirement r1 : R by car;', 'satisfy r1 by car;'],
  ['a satisfaction asserted in words (§7.21.4)', 'requirement r; part car; assert satisfy r by car;', 'assert satisfy r by car;'],
  ['a clause that names a requirement by a path (§7.21.2)', 'requirement spec { requirement mass; } requirement all { require spec.mass; }', 'require spec.mass;'],
  ['a clause with a keyword of its own (§7.27.4)', 'metadata def goal; requirement r { require #goal constraint c { 1 > 0 } }', 'require #goal constraint c {'],
  ['a succession typed and not named (§7.13.5)', 'occurrence def Soon; part v { event occurrence a; event occurrence b; succession : Soon first a then b; }', 'succession : Soon first a then b;'],
  ['a payload with a value (§7.16.3)', 'item def C; part a { out item o : C; } part b { in item i : C; } message m of c : C = a.o from a to b;', 'of c : C = a.o from a to b;'],
  ['an import of everything (KerML §7.2.5.4)', 'package Q { private part def H; } package R { private import all Q::*; part h : H; }', 'private import all Q::*;'],
  ['an end with its multiplicity before `ref` (§8.2.2.7)', 'occurrence def Ev; connection def Leads { end [*] ref cause : Ev; end [1] ref effect : Ev; }', 'end [*] ref cause : Ev;'],
  ['a flow that redefines another', 'part a { out item o; } part b { in item i; } part def V { flow f from a.o to b.i; } part v : V { flow :>> f from a.o to b.i; }', 'flow :>> f from'],
  ['a payload with a count (§7.16.3)', 'item def C; part a { event occurrence s; } part b { event occurrence t; } part v { message m of C[1] from a.s to b.t; message k of C[2]; }', 'of C[2];'],
  ['a succession with a visibility', 'action M { action a; action b; private succession s first a then b; }', 'private succession s first a then b;'],
  ['a dependency with a keyword (§7.27.4)', 'metadata def refinement; part a; part b; #refinement dependency a to b;', '#refinement dependency a to b;'],
  ['a satisfaction with a body (§7.21.4)', 'requirement def R { attribute lim; } requirement r : R; part car; satisfy r by car { attribute :>> lim = 3; }', 'satisfy r by car {'],
  ['a transition with a note in its body', 'item def E; state def S { state a; state b; transition t first a accept E then b { /* why */ } }', '/* why */'],
];

describe('notation of the standard, read and written back', () => {
  it.each(FORMS)('%s', async (_name, body, written) => {
    const { m, d, saved } = await load(body);
    expect(d.filter((x) => x.severity === 'error').map((x) => x.message)).toEqual([]);
    // The save is compared with what was read, so what was not read has to be none.
    expect(d.filter((x) => x.code === 'mapper/parsed-detail-unread').map((x) => x.message)).toEqual([]);
    expect(saved().replace(/\s+/g, ' ')).toContain(written);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('guarded successions in every spelling are taken only where the guard holds (§7.17.5)', async () => {
    for (const s of ['first a if n > 1 then b;', 'succession first a if n > 1 then b;', 'public succession s first a if n > 1 then b;']) {
      for (const [n, steps] of [[2, ['a', 'b']], [1, ['a']]] as const) {
        const { m, own, d } = await load(`action M { attribute n = ${n}; action a; action b; ${s} }`);
        expect(d.filter((x) => x.severity === 'error'), s).toEqual([]);
        const r = runActionFlow(m, named(own, 'M').id);
        expect(r.steps.filter((x) => x.kind === 'ActionUsage').map((x) => x.name), `${s} n = ${n}`).toEqual(steps);
      }
    }
  });

  it('`else if` runs the branch its conditions pick (§7.17.7)', async () => {
    for (const [i, out] of [[-1, 10], [0, 20], [5, 30]] as const) {
      const { m, own } = await load(`action M { attribute i = ${i}; attribute o = 0; if i < 0 { assign o := 10; } else if i == 0 { assign o := 20; } else { assign o := 30; } }`);
      expect(runActionFlow(m, named(own, 'M').id).valueStore.get('o'), String(i)).toBe(out);
    }
  });

  it('every statement in a branch or a loop is run, or the run says which was not (§7.17.6, §7.17.7)', async () => {
    const run = async (body: string) => {
      const { m, own } = await load(`action M { attribute i = 0; attribute o = 0; ${body} }`);
      const r = runActionFlow(m, named(own, 'M').id);
      return [r.valueStore.get('o'), r.complete];
    };
    // Worked out by hand. Each was once skipped, in a run that said it was complete.
    expect(await run('if i < 0 { assign o := 1; } else { if i == 0 { assign o := 2; } }')).toEqual([2, true]);
    expect(await run('while i < 4 { if i > 1 { assign o := o + 10; } assign i := i + 1; }')).toEqual([20, true]);
    expect(await run('while i < 2 { attribute k = 0; for k in (1, 2, 3) { assign o := o + k; } assign i := i + 1; }')).toEqual([12, true]);
    // What a body holds and is not performed there ends the run, said to be incomplete.
    for (const step of ['accept after 5 [SI::s];', 'decide; if i == 0 then x; action x;', 'action deep { action p; action q; first p then q; }']) {
      expect((await run(`if i == 0 { ${step} assign o := 1; }`))[1], step).toBe(false);
    }
  });

  it('a machine or a run that would need a value of another element says so', async () => {
    const { m, own } = await load('item def E; part c { attribute n = 0; } state def S { entry; then a; state a { entry assign c.n := 1; } state b; transition first a accept E then b; } action M { assign c.n := 2; }');
    expect(JSON.stringify(reachReport(m).machines[0].unsupported)).toMatch(/assign c\.n := .*feature of another element/);
    const r = runActionFlow(m, named(own, 'M').id);
    expect([r.complete, r.unread?.[0]]).toEqual([false, expect.stringContaining('assign c.n')]);
  });

  it('an effect written out as an action is kept, and the machine is not walked as if it did nothing (§7.18.3)', async () => {
    const { m, d, saved } = await load('item def E; state def S { attribute n = 0; entry; then a; state a; accept E do action { assign n := 1; } then b; state b; }');
    expect(d.filter((x) => x.severity === 'error')).toEqual([]);
    expect(saved().replace(/\s+/g, ' ')).toContain('do action { assign n := 1; } then b;');
    expect(JSON.stringify(reachReport(m).machines[0].unsupported)).toMatch(/action written out/);
  });

  it('a negated satisfaction is no error, and no verdict is given over a model that holds one (§7.21.4)', async () => {
    for (const s of ['not satisfy r by car;', 'assert not satisfy r by car;']) {
      const { own, d, saved } = await load(`requirement r; part car; ${s}`);
      expect(d.filter((x) => x.severity === 'error'), s).toEqual([]);
      expect(d.some(holdsBackVerdicts), s).toBe(true);
      expect(own.filter((e) => e.eClass === 'Satisfy'), s).toEqual([]);
      expect(saved(), s).toContain(s);
    }
  });
});

describe('names a general has are found through every way of being one', () => {
  const unresolved = async (body: string) => (await load(body)).d.filter((x) => /unresolved|connector-endpoints/.test(x.code ?? '')).map((x) => x.message);
  it.each([
    ['what a usage refers to', 'action take { action focus; } part cam { perform action shot references take; part f { perform shot.focus; } }'],
    ['a requirement a clause names', 'requirement def R { attribute actual; } requirement r : R; requirement all { require r { :>> actual = 3; } }'],
    ['the feature a keyword gives', 'occurrence causes[*] { attribute odds; } metadata def cause :> Metaobjects::SemanticMetadata { :>> baseType = causes meta SysML::Usage; } #cause leak { :>> odds = 0.1; }'],
    ['the whole a snapshot is of', 'part def V { part axle; } part v : V { snapshot s0 { part :>> axle; } }'],
    ['a flow with its ends', 'part a { out item o; } part b { in item i; } part v { flow f from a.o to b.i; occurrence x; succession first f.start then x; }'],
    ['the standard library', 'item car { item :>> shape : ShapeItems::Box { :>> length = 4 [SI::m]; } }'],
    ['a feature redefined with no name of its own', 'part def X; part c1 { part axle { part hub : X; } } part c2 :> c1 { part :>> axle { part :>> hub { port drive; } } part t { port d; } connect t.d to axle.hub.drive; }'],
  ])('%s', async (_name, body) => {
    expect(await unresolved(body)).toEqual([]);
  });

  it('and a name nothing has is still reported', async () => {
    expect(await unresolved('action take { action focus; } part cam { perform action shot references take; perform shot.nosuch; }')).not.toEqual([]);
    expect(await unresolved('requirement def R { attribute actual; } requirement r : R; requirement all { require r { :>> nosuch = 3; } }')).not.toEqual([]);
    expect(await unresolved('item car { item :>> shape : ShapeItems::Box { :>> nosuch = 4; } }')).not.toEqual([]);
    expect(await unresolved('part a; part b; dependency d from a, Missing to b;')).not.toEqual([]);
  });

  it('features that subset one another in a ring are a warning, definitions that specialise one another an error', async () => {
    const cycle = async (body: string) => [...new Set((await load(body)).d.filter((x) => x.code === 'validation/specialization-cycle').map((x) => x.severity))];
    expect(await cycle('part p1 :> p2; part p2 :> p1;')).toEqual(['warning']);
    expect(await cycle('part def A :> B; part def B :> A;')).toEqual(['error']);
  });
});

describe('what the standard allows is no warning, and what is wrong still is one', () => {
  const warned = async (body: string) => (await load(body)).d.filter((x) => x.severity !== 'info' && x.code !== 'validation/requirement-subject').map((x) => x.code);
  it.each([
    ['a type redefines a usage of its package', 'part wheel; part def Car { part :>> wheel; }', ''],
    ['a parameter with no name', 'action def A { in item; }', ''],
    ['a frame in a bracket', 'attribute frame; attribute def At { attribute p; } attribute at : At { :>> p = (0, 1, 2) [frame]; }', ''],
    ['a vector whose numbers repeat', 'attribute frame; attribute p = (0, 0, 0) [frame];', ''],
    ['a guard over what the transition accepts', 'attribute def Msg { attribute n : ScalarValues::Integer; } state def S { entry; then a; state a; state b; transition t first a accept msg : Msg if msg.n == 1 then b; }', ''],
    ['an actor typed by a part', 'part def Person; use case u { actor driver : Person; }', ''],
    ['an actor of a use case under its name again', 'action def A { return x; } action a : A { return x; }', ''],
    // The same rules, over what they are for.
    ['a type redefines a feature of another type', 'part def Van { part wheel; } part def Car { part :>> Van::wheel; }', 'validation/redefinition-not-inherited'],
    ['a unit nobody declares', 'attribute m = 3 [nosuchunit];', 'validation/unknown-unit'],
    ['a list whose numbers repeat', 'attribute p [3] = (0, 0, 1);', 'validation/unique-value-repeated'],
    ['a guard over nothing', 'item def Msg; state def S { entry; then a; state a; state b; transition t first a accept msg : Msg if other.n == 1 then b; }', 'validation/guard-not-boolean'],
    ['a constraint typed by a part', 'part def Person; constraint c : Person;', 'validation/usage-typing-kind'],
  ])('%s', async (_name, body, code) => {
    const got = await warned(body);
    if (code === '') expect(got).toEqual([]);
    else expect(got).toContain(code);
  });
});

describe('`**` is the power operator, on every surface (KerML §8.2.5.8.1)', () => {
  // The standard writes `**`; `^` is the same operator. Every answer worked out by hand.
  const CASES: readonly [expr: string, holds: boolean][] = [
    ['x.s ** 2 == 9.0', true], ['x.s ** 2 > 9.5', false], ['2.0 * x.s ** 2 == 18.0', true], ['2.0 ** (-1) < 0.6', true],
    ['x.s ** 2 ** 1 == 9.0', true], ['x.a >= 1.5 [m/s**2]', true], ['x.a >= 2.5 [m/s**2]', false], ['x.s**3 - 27.0 <= 0.0', true],
  ];
  it.each(CASES)('%s', async (expr, holds) => {
    for (const e of [expr, expr.replaceAll('**', '^')]) {
      const text = `package P { part def A { attribute s : ScalarValues::Real = 3.0; attribute a = 2.0 [m/s**2]; } requirement r { subject x : A; require constraint c { ${e} } } }`;
      const l = await loadModelText(text, { fileName: 'pow.sysml' });
      expect(l.report.diagnostics.filter((d) => d.code === 'validation/unknown-unit' || d.severity === 'error'), e).toEqual([]);
      const named = <T extends { id: string }>(rows: readonly T[]) => rows.filter((r) => l.model!.get(r.id)?.declaredName === 'c');
      expect(named(checkConstraints(l.model!)).map((r) => r.result), e).toEqual([holds ? 'satisfied' : 'violated']);
      expect(named(checkConstraintsNumeric(l.model!)).map((r) => r.result), e).toEqual([holds ? 'satisfied' : 'violated']);
      const lit = await verifyModel(l.model!, { engine: 'literal', sourceText: text });
      expect(lit.results.map((r) => r.claim), e).toEqual([holds ? 'holds-at-values' : 'refuted']);
      if ((await loadZ3()).absent !== undefined) continue;
      const smt = await verifyModel(l.model!, { engine: 'smt', sourceText: text });
      expect(smt.results.map((r) => r.claim), e).toEqual([holds ? 'proved' : 'refuted']);
    }
  }, 60_000);
});
