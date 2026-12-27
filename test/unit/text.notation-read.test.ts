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
import { runActionFlow, runStateMachine } from '@semantics/execute';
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
  ['a transition whose effect is written out, before its target (§7.18.3)', 'part v { attribute n := 0; state s { entry; then a; state a; state b; transition t first a accept go do action u { assign n := 1; } then b; } }', 'transition t first a accept go do action u { assign n := 1; } then b;'],
  ['the same, typed and in the short form', 'action def U { in c; } part v { port p; state s { entry; then a; state a; accept go via p do action u : U { in c = 1; } then b; state b; } }', 'accept go via p do action u : U { in c = 1; } then b;'],
  ['a text that is sent (§7.17.7)', 'action def A { ref c; first start; then send "Command" via c; }', 'send "Command" via c;'],
  ['a succession whose ends take a multiplicity (§7.13.2)', 'action def A { action x; action y; first [0..1] x then [0..1] y; }', 'first [0..1] x then [0..1] y;'],
  ['a machine that opens in a state named initial', 'state def S { entry; then initial; state initial; }', "then 'initial'; state 'initial';"],
  ['a rendering named by a path (§7.26)', 'view v { render Views::asElementTable; }', 'render Views::asElementTable;'],
  ['names that are words of KerML', 'part def C; part def P { in ref type : C; classifier : ScalarValues::String; } metadata def F { attribute step : ScalarValues::Real; } part p { @F { step = 1.0; } }', ''],
  ['a keyword of the user, with a short name', 'metadata def goal; #goal <\'O-1\'> \'Market Leader\' { doc /* x */ }', "#goal <'O-1'> 'Market Leader'"],
  ['a keyword of the user before satisfy (§7.21.4)', 'metadata def ag; requirement r; part p; #ag satisfy r by p;', '#ag satisfy r by p;'],
  ['else behind a source given by its name (§7.17.5)', 'action def A { attribute n = 1; decide d; action x; action y; first d; if n > 0 then x; else y; }', 'first d if not (n > 0) then y;'],
  ['an allocation with a multiplicity (§7.15)', 'part a; part b; part p { allocation f2l [0..1] allocate a to b { doc /* why */ } abstract ref allocation g[0..1] { doc /* x */ } }', 'allocation f2l [0..1] allocate a to b {'],
  ['an allocation that redefines another', 'part a; part b; allocation :>> f allocate x ::> a to y ::> b;', 'allocation :>> f allocate x ::> a to y ::> b;'],
  ['a state declared, then exhibited by its name (§7.18.4)', 'state def M { entry; then i; state i; } part p { state m : M; exhibit m; }', 'state m : M; exhibit m;'],
  ['an enumerated value named initial', 'enum def L { initial { doc /* x */ } managed; }', "'initial' { doc /* x */ } managed;"],
  ['a text over two lines (KerML §8.2.2.4)', 'part p { attribute s : ScalarValues::String = "one\ntwo"; attribute t = 1; }', '"one two"'],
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
  ['an end with a name for what crosses it, before a kind keyword (§8.2.2.7)', 'item def Cart; item def Good; connection def Sel { end inCart [0..1] item cart : Cart [1]; end picked [0..*] item good : Good [1]; }', 'end inCart [0..1] item cart : Cart [1];'],
  ['an individual with no kind keyword (§8.2.2.9)', 'part def T; individual def T1 :> T; part x : T; part s { individual z : T1; ref individual y : T1 :> x; }', 'individual z : T1; ref individual y : T1 :> x;'],
  ['a snapshot with no kind keyword (§8.2.2.9)', 'part def T; part s : T { snapshot s0; }', 'snapshot s0;'],
  ['an interface end with no `ref` (§8.2.2.14)', 'port def Q; interface def I { end a : Q; end b : ~Q; }', 'end a : Q; end b : ~Q;'],
  ['a state exhibited where it is declared (§8.2.2.18)', 'state def S; part p { exhibit state x : S; }', 'exhibit state x : S;'],
  ['a state exhibited by its name (§8.2.2.18)', 'state s; part p { exhibit s; }', 'exhibit s;'],
  ['a use case included where it is declared (§8.2.2.24)', 'use case def V; use case u { include use case v : V; }', 'include use case v : V;'],
  ['a use case included by its name (§8.2.2.24)', 'use case v; use case u { include v; }', 'include v;'],
  ['a requirement verified where it is declared (§8.2.2.23)', 'requirement def R; verification def V { objective { verify requirement q : R; } }', 'verify requirement q : R;'],
  ['an action performed with no name (§8.2.2.17)', 'part p { perform action { action z; } }', 'perform action {'],
  ['a rendering a view refers to (§8.2.2.26)', 'rendering asTree; view v { render asTree; }', 'view v { render asTree; }'],
  ['a rendering a view declares (§8.2.2.26)', 'rendering def T; view v { render rendering r2 : T; }', 'render rendering r2 : T;'],
  ['a definition of two others: one list (§8.2.2.6)', 'part def A; part def B; part def C :> A, B;', 'part def C :> A, B;'],
  ['a `~` on the type and not on what is referred to', 'port def Q; part p { port a : ~Q; } part q { port b : ~Q :> p.a; }', 'port b : ~Q :> p.a;'],
  ['a redefinition by a path through a type', 'item def C { attribute lv; } part def T { item cmd : C; } part x : T { :>> cmd.lv = 4; }', ':>> cmd.lv = 4;'],
  ['an accept after a bare `action` (§8.2.2.17.4)', 'item def E; action a { action b; then action accept x : E; }', 'accept x : E;'],
  ['a state behaviour that performs an action, with a note', 'action act; state def M { state a { entry act { /* why */ } } }', 'entry P::act { /* why */ }'],
  ['a state behaviour that performs an action, with a parameter', 'action act { in v; } state def M { state a { entry act { in v = 3; } } }', 'entry act { in v = 3; }'],
  ['a send as a state behaviour (§8.2.2.18)', 'item def S; state def M { port q; entry send new S() to q; }', 'entry send new S() to q;'],
  ["a flow between a connection's ends, by the names it gives them", "port def Q { out item t; } part p { port a : Q; port b : ~Q; interface i connect x ::> a to 'the end' ::> b { flow x.t to 'the end'.t; } }", "to 'the end' ::> b { flow from x.t to 'the end'.t; }"],
  ['a private `first` before a guarded step (§8.2.2.17.5)', 'action M { attribute n = 1; action a; action b; private first a; if n == 1 then b; }', 'private first a; if n == 1 then b;'],
  ['a usage of two types, one of the library (§7.6.3)', 'private import SpatialItems::*; part def V; part v : V, SpatialItem;', 'part v : V : SpatialItem;'],
  ['the library type first', 'private import SpatialItems::*; part def V; part w : SpatialItem, V;', ': SpatialItem;'],
  ['an attribute of two types', 'attribute a : ScalarValues::Real, ISQ::MassValue;', 'attribute a : ScalarValues::Real : ISQ::MassValue;'],
  ['the language of a documentation (§8.2.2.4.2)', 'part p { doc D locale "fr" /* Bon */ } requirement r { doc locale "en" /* Text */ }', 'doc D locale "fr" /* Bon */ } requirement r { doc locale "en" /* Text */ }'],
  ['a unit with a power, which is no name (KerML §8.2.5.8)', 'attribute a = 1.96 [m/s**2]; attribute b = 3 [m**(-2)*s];', 'attribute a = 1.96 [m/s**2]; attribute b = 3 [m**(-2)*s];'],
  ['a redefinition of a feature that redefines another, by its own name', 'item def U { ref pc; } item def US :> U { ref pus :>> pc; } item def J; item t : US { ref :>> pus : J; }', 'ref :>> pus : J;'],
  ['a `first` that no `then` follows', 'action M { first start; action a; }', 'action M { action a; first start; }'],
  ['a private `first` before a `then`', 'action M { private first start; then action b; }', 'private first start; then action b;'],
  ['a guarded succession with a name (§8.2.2.17.5)', 'action M { attribute n = 1; action a; action b; public succession s first a if n == 1 then b; }', 'public succession s first a if n == 1 then b;'],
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

  it('an effect written out with a name is performed, in both forms of a transition (§7.18.3)', async () => {
    for (const t of ['transition first a accept go do action u { assign n := 1; } then b;', 'accept go do action u { assign n := 1; } then b;', 'accept go do action u : U { } then b;']) {
      const { m, own, d } = await load(`action def U { } part v { attribute n := 0; exhibit state s { entry; then a; state a; ${t} state b; } }`);
      expect(d.filter((x) => x.severity === 'error'), t).toEqual([]);
      const r = runStateMachine(m, named(own, 's').id, ['go']);
      expect(r.visited.map((id) => m.get(id)?.declaredName), t).toContain('b');
      expect(r.valueStore.get('n'), t).toBe(t.includes('assign') ? 1 : undefined);
    }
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
    expect(await run('while i < 4 { if i > 1 { assign o := o + 10; } then assign i := i + 1; }')).toEqual([20, true]);
    // With no `then`, the step may come before the `if` that reads what it changes (§7.17.2): 20 is one of two values.
    expect((await run('while i < 4 { if i > 1 { assign o := o + 10; } assign i := i + 1; }'))[1]).toBe(false);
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

  it('an effect written out as an action is kept, and performed (§7.18.3)', async () => {
    const { m, d, saved } = await load('item def E; state def S { attribute n = 0; entry; then a; state a; accept E do action { assign n := 1; } then b; state b; transition t first b if n == 1 then c; state c; }');
    expect(d.filter((x) => x.severity === 'error')).toEqual([]);
    expect(saved().replace(/\s+/g, ' ')).toContain('do action { assign n := 1; } then b;');
    const r = reachReport(m).machines[0]!;
    expect([r.exhaustive, r.states.unreachable.map((s) => s.name)]).toEqual([true, []]);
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

describe('what a finding says is so', () => {
  it('a negated clause is kept word for word, and no part of it is called lost', async () => {
    const { d, own, saved } = await load('constraint def Lim { attribute m; attribute k; m <= k } part p { constraint lim : Lim; assert not lim { :>> m = 3; :>> k = 2; } }');
    // It refers to `lim`; read as a second one, it made p a scope with two features of one name, and nothing in it was read.
    expect(own.filter((e) => e.declaredName === 'lim')).toHaveLength(1);
    expect(d.map((x) => x.code)).toContain('mapper/negated-assert-unread');
    expect(d.map((x) => x.code)).not.toContain('mapper/parsed-detail-unread');
    expect(saved()).toContain('assert not lim { :>> m = 3; :>> k = 2; }');
  });
  it('a requirement with no formula is said to group others, to be text, or to hold neither', async () => {
    const text = `package P { requirement mass { doc /* light */ } requirement cost { doc /* cheap */ } requirement both { doc /* two */ require mass; require cost; } requirement bare; requirement spec { requirement a1 { doc /* x */ } requirement a2; } requirement same = mass; requirement lib1 : Requirements::FunctionalRequirementCheck { requirement sub; } variation requirement pick { variant requirement one; } requirement kyoto { language "en" /* clean */ } constraint def C; requirement def R { assume constraint c1 : C; } requirement r : R; }`;
    const rows = (await verifyModel((await loadModelText(text, { fileName: 'g.sysml' })).model!, { engine: 'literal', sourceText: text })).results;
    const of = (n: string) => rows.filter((r) => r.requirement?.qualifiedName === `P::${n}`).map((r) => r.detail).join(' ');
    expect(of('both')).toContain('writes no formula of its own: it takes in `mass`, `cost`, and what those state is judged where it is written');
    for (const n of ['R', 'r']) expect(of(n), n).toContain('it takes in `c1`, and what that states is judged where it is written');
    expect(of('mass')).toContain('carries prose and no constraint body');
    expect(of('bare')).toContain('no constraint body and no text');
    expect(of('spec')).toContain('no text of its own: it holds `a1`, `a2`, each judged by itself');
    // Neither the library's own features nor the requirement itself are what it holds.
    expect(of('lib1')).toContain('it holds `sub`, which is judged by itself');
    expect(of('pick')).toContain('it holds `one`, which is judged by itself');
    expect(of('pick::one')).toContain('no constraint body and no text');
    expect(of('same')).toContain('is given as `mass`, which is judged where it is written');
    expect(of('kyoto')).toContain('carries prose and no constraint body');
  });
  it('a name declared further out is said to be there, and one that is nowhere to be nowhere', async () => {
    const say = async (body: string) => {
      const text = `package P { ${body} }`;
      return (await verifyModel((await loadModelText(text, { fileName: 's.sysml' })).model!, { engine: 'literal', sourceText: text })).results.map((r) => r.detail).join(' ');
    };
    const far = await say('part def D { attribute lim : ScalarValues::Real; state s { state on { requirement r { require constraint { lim <= 5.0 } } } } }');
    expect(far).toMatch(/`lim` is P::D::lim, declared around where the relation is written.*This is a limit of this tool/);
    expect(await say('requirement r { require constraint { nosuch <= 5.0 } }')).toMatch(/`nosuch` names nothing this tool can resolve/);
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
    ['a name that ends in a digit, before a dot', 'part def C { port pb; } part b { part c1 : C; port pe = c1.pb; }', ''],
    ['what a transition accepts, in its effect', 'attribute def Msg { attribute n; } state def S { entry; then a; state a; accept msg : Msg do action { action g { in k = msg.n; } } then a; }', ''],
    ['a feature given where a port is redefined', 'port def Sp; part def D { port sp : Sp; } part base { part ds : D; } part v :> base { part :>> ds { port :>> sp { in attribute t; } action a { in t = sp.t; } } }', ''],
    ['two redefinitions of the one feature, one inherited (KerML Type::removeRedefinedFeatures)', 'part w; part def A { part :>> w [0..1]; } part a : A { part :>> w [1]; }', ''],
    ['a direction written beside a `~`, which reverses only what is inherited', 'item def I; port def Q { in ref x : I; } part a { port q : ~Q { out ref :>> x; } } part b { port q : Q { in ref :>> x; } } connect a.q to b.q;', ''],
    ["a flow from the owner's own port inwards", 'item def F; port def Q { in item f : F; } part tank { item g : F; } part car { port q : Q; part t { item g : F; } flow q.f to t.g; }', ''],
    ['two ports of unlike types that an interface definition puts together', 'port def Q; port def R; interface def I { end a : Q; end b : R; } part p { port x : Q; } part q { port y : R; } interface i : I connect p.x to q.y;', ''],
    ['a value one of the literals stands for', 'enum def Bore :> ScalarValues::Natural { small = 60; large = 80; } attribute b : Bore = 80;', ''],
    ['a feature of an attribute with no `ref` (§7.6.1)', 'item def Pic; attribute def Show { item pic : Pic; }', ''],
    ["a connection inside another, by the names of the other's ends", 'port def L { port n [*]; } port def K { port s [*]; } interface def W { end l : L; end k : K; } part p { port a : L { port n1 :> n; } port b : K { port s1 :> s; } interface w : W connect l ::> a to k ::> b { interface connect l.n1 to k.s1; } }', ''],
    ['the subject of a requirement a satisfied one holds', 'action def G; requirement def R { subject g : G; } part def E { action g : G; } requirement spec { subject e : E; requirement tq : R; } part v { part en : E { satisfy spec by v.en { requirement tq :>> tq { subject g redefines g = v.en.g; } } } }', ''],
    // The same rules, over what they are for.
    ['a name after a digit and a dot that is not there', 'part def C { port pb; } part b { part c1 : C; port pe = c1.nosuch; }', 'validation/unresolved-value-chain'],
    ['two features of one name, not one redefined', 'part def A { part w; } part def B { part w; } part def C :> A, B { part :>> A::w; }', 'validation/inherited-name-conflict'],
    ['two `out` ports', 'item def I; port def Q { in ref x : I; } part a { port q : ~Q { out ref :>> x; } } part b { port q : ~Q { out ref :>> x; } } connect a.q to b.q;', 'validation/connection-compatibility'],
    ["a flow out of another part's input", 'item def F; port def Q { in item f : F; } part a { port q : Q; } part b { port q : Q; } flow a.q.f to b.q.f;', 'validation/flow-end-compatibility'],
    ['a port that offers what the other side does not take', 'item def I; port def Q { out ref x : I; } port def R; part p { port x : Q; } part q { port y : R; } connect p.x to q.y;', 'validation/connection-compatibility'],
    ['a value no literal stands for', 'enum def Bore :> ScalarValues::Natural { small = 60; large = 80; } attribute b : Bore = 70;', 'validation/enum-value-not-member'],
    // Legal, and warned about as rarely meant.
    ['two ports of unlike types that nothing puts together', 'port def Q; port def R; part p { port x : Q; } part q { port y : R; } connect p.x to q.y;', 'validation/connection-compatibility'],
    ['an occurrence that is of two definitions', 'occurrence def S; occurrence def C; occurrence ss : S; occurrence cs : C :> ss;', 'validation/subset-type-conformance'],
    ['a composite feature of a port', 'item def Pic; port def Show { item pic : Pic; }', 'validation/referential-features'],
    ['a type redefines a feature of another type', 'part def Van { part wheel; } part def Car { part :>> Van::wheel; }', 'validation/redefinition-not-inherited'],
    ['a unit nobody declares', 'attribute m = 3 [nosuchunit];', 'validation/unknown-unit'],
    ['a list whose numbers repeat', 'attribute p [3] = (0, 0, 1);', 'validation/unique-value-repeated'],
    ['a guard over a global name nothing has', 'item def Msg; state def S { entry; then a; state a; state b; transition t first a accept msg : Msg if $::P::nothing == 1 then b; }', 'validation/guard-not-boolean'],
    ['a guard over nothing', 'item def Msg; state def S { entry; then a; state a; state b; transition t first a accept msg : Msg if other.n == 1 then b; }', 'validation/guard-not-boolean'],
    ['a constraint typed by a part', 'part def Person; constraint c : Person;', 'validation/usage-typing-kind'],
  ])('%s', async (_name, body, code) => {
    const got = await warned(body);
    if (code === '') expect(got).toEqual([]);
    else expect(got).toContain(code);
  });
});

it('a guard that names one thing nobody declares, beside a global name that is declared, says which', async () => {
  const text = 'package P { attribute n : ScalarValues::Integer = 1; item def Msg; state def S { entry; then a; state a; state b; transition t first a accept msg : Msg if $::P::n == 1 and nothing == 1 then b; } }';
  const said = (await loadModelText(text)).report.diagnostics.filter((d) => d.code === 'validation/guard-not-boolean').map((d) => d.message);
  expect(said).toHaveLength(1);
  expect(said[0]).toContain('names "nothing", which');
});

describe('`**` is the power operator, on every surface (KerML §8.2.5.8.1)', () => {
  // The standard writes `**`; `^` is the same operator. Every answer worked out by hand.
  const CASES: readonly [expr: string, holds: boolean][] = [
    ['x.s ** 2 == 9.0', true], ['x.s ** 2 > 9.5', false], ['2.0 * x.s ** 2 == 18.0', true], ['2.0 ** (-1) < 0.6', true],
    ['x.s ** (-1) >= 0.3', true], ['x.s ** -2 >= 0.2', false], ['x.a ** (-2) == 0.25 [m**(-2) * s**4]', true], ['x.a ** (-2) >= 0.3 [s**4/m**2]', false], ['x.a >= 1.5 [m/s**2]', true], ['x.a >= 2.5 [m/s**2]', false], ['x.s**3 - 27.0 <= 0.0', true],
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
      if ((await loadZ3()).absent) throw new Error('z3 is not installed');
      const smt = await verifyModel(l.model!, { engine: 'smt', sourceText: text });
      expect(smt.results.map((r) => r.claim), e).toEqual([holds ? 'proved' : 'refuted']);
    }
  }, 60_000);
});

describe('a state behaviour, and the effect of a transition, perform all their action holds (§7.17, §7.18.2)', () => {
  // `act` sets n to 5, so once it has run state b is reached and c is not; with n at 0, c is reached and b is not. Each answer is
  // worked out by hand. These forms were walked as if they changed nothing, and b was called unreachable.
  const INT = 'ScalarValues::Integer';
  const MACHINE = `attribute n : ${INT} = 0; action act { assign n := 5; } action idle; action give { in v : ${INT}; assign n := v; } action def ActD { assign n := 5; } action nest { action y { perform act; } }`;
  const walked = async (inside: string, outside = '', machine = MACHINE, z = '') => {
    const { m, d } = await load(`${outside} state def M { ${machine} entry; then ${z === '' ? 'a' : 'z'}; ${z === '' ? '' : `state z; transition t0 first z ${z} then a;`} state a { ${inside} } state b; state c;
      transition t1 first a if n == 5 then b; transition t2 first a if n != 5 then c; } state m : M; item def S;`);
    expect(d.filter((x) => x.severity === 'error').map((x) => x.message)).toEqual([]);
    const r = reachReport(m).machines[0]!;
    return { full: r.exhaustive, missed: r.states.unreachable.map((s) => s.name), why: r.unsupported.map((u) => u.detail).join(' ') };
  };
  const BODIES = [
    'assign n := 5;', 'perform act;', 'perform nest;', 'action x :> act;', 'action x : ActD;', 'perform action y : ActD;', 'action x { assign n := 5; }', 'action x { action y { assign n := 5; } }',
    'if n == 0 { assign n := 5; }', 'if n == 1 { assign n := 4; } else { assign n := 5; }', 'if n == 1 { assign n := 4; } else if n == 0 { perform act; } else { assign n := 3; }',
    'while n < 5 { assign n := n + 1; }', 'loop { assign n := n + 1; } until n == 5;', 'for i in 1..5 { assign n := i; }', 'for i in (1, 2, 5) { assign n := i; }', 'for i in 1..5 { if i > 0 { assign n := n + 1; } }',
    'first start; then assign n := 4; then assign n := n + 1; then done;', 'assign n := 4; then perform act;', 'action x { assign n := 4; } action y { perform act; } first x then y;', 'action y { perform act; } action x { assign n := 4; } first x then y;',
    'perform give { in v = 5; }', 'action g :> give { in v = 5; }', 'attribute k = 2; assign n := k + 3;',
  ];
  it.each(BODIES)('n becomes 5: %s', async (b) => {
    for (const kind of ['entry', 'do']) expect(await walked(`${kind} action e { ${b} }`), kind).toEqual({ full: true, missed: ['c'], why: '' });
    expect(await walked('', '', MACHINE, `do action { ${b} }`), 'the effect of a transition').toEqual({ full: true, missed: ['c'], why: '' });
  });
  it.each(['entry act;', 'entry act { }', 'entry act { /* why */ }', 'entry act { doc /* why */ }', 'entry give { in v = 5; }', 'entry action e :> act;', 'entry action e : ActD;', 'entry action e ::> act;', 'entry nest;'])('n becomes 5: %s', async (e) => {
    expect(await walked(e)).toEqual({ full: true, missed: ['c'], why: '' });
  });
  it.each(['do act', 'do nest', 'do action e : ActD'])('n becomes 5, on a transition: %s', async (z) => {
    expect(await walked('', '', MACHINE, z)).toEqual({ full: true, missed: ['c'], why: '' });
  });
  it.each(['entry idle;', 'entry idle { in v = 3; }', 'entry action e { perform idle; }', 'entry action e { action x; }', 'entry action e;', 'entry action e { if n == 1 { perform act; } }', 'entry action e { while n > 0 { assign n := 5; } }',
    'entry give { in v = 4; }', 'entry action e { attribute n = 1; assign n := 5; }', 'entry action e { for n in 1..5 { } }', 'entry action e { send new S(); }'])('n does not become 5: %s', async (e) => {
    expect(await walked(e)).toEqual({ full: true, missed: ['b'], why: '' });
  });

  it.each([
    ['two steps that touch one value, in no order', 'entry action e { assign n := 4; perform act; }', /no succession orders them/],
    ['a parameter with no value', 'entry give;', /parameter `v`, which is given no value/],
    ['a loop that does not end', 'entry action e { while n < 5 { assign n := n; } }', /still running after/],
    ['an action that performs itself', 'entry action e { action x { perform x; assign n := 5; } }', /performs itself|steps of its own|not found|touch/],
    ['steps of what it performs and steps of its own', 'entry act { assign n := 4; }', /nothing says in what order/],
    ['a condition that is not one', 'entry action e { if n { assign n := 5; } }', /neither true nor false/],
    ['a decision', 'entry action e { decide; if n == 0 then g; action g { assign n := 5; } }', /decision|condition/],
    ['a send further in', 'entry action e { action x { send new S(); } }', /holds a send/],
    ['an accept further in', 'entry action e { action x { accept S; } }', /accept/],
    ['a step nothing leads to from the start', 'entry action e { first start; then action x; action y { assign n := 5; } }', /leads from its start/],
  ])('refused, with the reason: %s', async (_name, e, why) => {
    const r = await walked(e);
    expect([r.full, r.missed]).toEqual([false, []]);
    expect(r.why).toMatch(why);
  });

  it('a change further in is seen by a region beside it, in either order (§7.18.2)', async () => {
    // Both regions take E. If r goes first n is 5 and s enters s2; if s goes first n is 0 and s enters s1. Neither order is given.
    for (const w of ['do action { assign n := 5; }', 'do action { perform act; }', 'do action { if true { assign n := 5; } }', 'do act', 'do action e : ActD', 'do assign n := 5']) {
      const { m } = await load(`item def E; state def M { ${MACHINE} entry; then p; state p parallel { state r { entry; then r0; state r0; state r1; transition tr first r0 accept E ${w} then r1; }
        state s { entry; then s0; state s0; state s1; state s2; transition ts1 first s0 accept E if n == 0 then s1; transition ts2 first s0 accept E if n == 5 then s2; } } } state m : M;`);
      const r = reachReport(m).machines[0]!;
      expect([r.exhaustive, r.states.unreachable.map((s) => s.name)], w).toEqual([true, []]);
    }
  });

  it('an assignment gives no starting value', async () => {
    const { m, own } = await load(`action M { action a { assign n := n + 1; } attribute n : ${INT} = 0; } action N { assign k := 5; attribute k : ${INT} = 1; }`);
    expect(runActionFlow(m, named(own, 'M').id).valueStore.get('n')).toBe(1);
    expect(runActionFlow(m, named(own, 'N').id).valueStore.get('k')).toBe(5);
  });

  it("an action's own feature of a name is not the machine's", async () => {
    // Values are kept by name: `act` of the package assigns P::n, and it was read as the machine's n.
    const outer = `attribute n : ${INT} = 0; action act { assign n := 5; } part q { attribute n : ${INT} = 0; action act { assign n := 5; } }`;
    const own = `attribute n : ${INT} = 0;`;
    for (const [inside, z] of [['entry act;', ''], ['entry q::act;', ''], ['entry action e { perform act; }', ''], ['', 'do act']] as const) {
      const r = await walked(inside, outer, own, z);
      expect([r.full, r.missed], `${inside}${z}`).toEqual([false, []]);
      expect(r.why).toMatch(/assigns `n`, which is `P::(?:q::)?n` there and `P::M::n` in the machine/);
    }
    // A feature of the action itself hides the machine's.
    expect(await walked('entry act;', '', `${own} action act { attribute n : ${INT} = 1; assign n := 5; }`)).toEqual({ full: true, missed: ['b'], why: '' });
    expect(await walked('entry act;', '', `${own} action act { out n : ${INT}; assign n := 5; }`)).toEqual({ full: true, missed: ['b'], why: '' });
    // What it reads outside is read there: the machine's k is another.
    expect((await walked('entry act;', `attribute k : ${INT} = 5;`, `${own} attribute k2 : ${INT} = 1; action act { assign n := k; }`))).toEqual({ full: true, missed: ['c'], why: '' });
  });
});

describe('a value in a unit nobody knows is not its bare number (`5.0 [nosuch] >= 2.0 [m]` was proved)', () => {
  const D = `attribute a = 2.0 [m]; attribute n = 2.0; attribute kk : ISQ::MassValue = 4.0 [kg]; attribute u = 5.0 [nosuch]; attribute u2 = 9.0 [nosuch]; attribute w = 5.0 [other];
    attribute mm : ISQ::MassValue = 5.0 [nosuch]; attribute d = 5.0 [mine]; attribute t = u + n; attribute bb; bind bb = u; attribute cc; bind cc = bb;`;
  const judged = async (e: string) => {
    const text = `package P { private import SI::*; attribute mine; part def A { ${D} } requirement r { subject x : A; require constraint c { ${e.replace(/\b(a|n|kk|u|u2|w|mm|d|t|bb|cc)\b/g, 'x.$1')} } } }`;
    const m = (await loadModelText(text, { fileName: 'u.sysml' })).model!;
    const own = <T extends { id: string; result?: unknown }>(rows: readonly T[]) => rows.filter((r) => m.get(r.id)?.declaredName === 'c').map((r) => r.result);
    const out: unknown[] = [...own(checkConstraints(m)), ...own(checkConstraintsNumeric(m)), ...(await verifyModel(m, { engine: 'literal', sourceText: text })).results.map((r) => r.claim)];
    if ((await loadZ3()).absent) throw new Error('z3 is not installed');
    out.push(...(await verifyModel(m, { engine: 'smt', sourceText: text })).results.map((r) => r.claim));
    return out;
  };
  it.each(['u >= a', 'u <= w', 'mm >= kk', 'd >= a', 'u * a >= 10.0', 't >= a', 'bb >= a', 'cc >= a', 'u >= a or n >= 1.0', 'if n > 1.0 ? u >= a else true', 'u + a >= 1.0', 'u ** 2 >= a'])('undecided: %s', async (e) => {
    const r = await judged(e);
    expect(new Set(r), String(r)).toEqual(new Set(['unknown', 'inconclusive']));
  });
  // The one unit cancels, or a bare number is in it, as beside a unit the registry knows.
  it.each([
    ['u <= u2', true], ['u >= u2', false], ['u + u <= u2 + 1.0', true], ['u >= 1.0', true], ['u >= 6.0', false], ['t <= u2', true], ['2.0 * u >= u2', true], ['u / u2 <= 1.0', true],
    ['kk >= 3000.0 [g]', true], ['a <= 1.0 [km]', true],
  ])('decided: %s', async (e, holds) => {
    const r = await judged(e);
    expect(new Set(r), String(r)).toEqual(new Set(holds ? ['satisfied', 'holds-at-values', 'proved'] : ['violated', 'refuted']));
  });
});
