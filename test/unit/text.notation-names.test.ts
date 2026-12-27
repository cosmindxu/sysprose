/** Names, ends and bodies of statements that were read and then lost. Each fault stands beside the correct form next to it. */
import { describe, it, expect } from 'vitest';
import { loadModelText } from '@text/load';
import { serializeElement } from '@text/serializer';
import { saveRoundTripLosses } from '@text/save-roundtrip';
import { runActionFlow } from '@semantics/execute';
import type { ElementRecord } from '@core/index';

const load = async (body: string) => {
  const l = await loadModelText(`package P { ${body} }`, { fileName: 'n.sysml' });
  const m = l.model!;
  const own = m.all().filter((e) => e.attrs.isLibrary !== true);
  const codes = l.report.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code);
  const saved = () => serializeElement(m, m.roots().find((r) => r.attrs.isLibrary !== true)!.id).replace(/\s+/g, ' ');
  return { m, own, codes, saved };
};
const named = (own: ElementRecord[], n: string) => own.find((e) => e.declaredName === n)!;

describe('a named accept that waits for a time or a change (SysML v2 §7.17.8)', () => {
  it.each(['accept after 5[SI::s]', 'accept when n > 0', 'accept at n', 'accept sig after 5[SI::s]', 'accept R'])('`action w %s` keeps its name and is a step', async (what) => {
    const { m, own, codes, saved } = await load(`action def A { item def R; attribute n = 1; action x; private action <q> w ${what} { doc /* why */ } first x then w; }`);
    expect(codes).toEqual([]);
    const step = own.find((e) => e.eClass === 'Succession')!;
    expect([m.get(step.source![0]!)?.declaredName, m.get(step.target![0]!)?.declaredName]).toEqual(['x', 'w']);
    expect(saved()).toContain(`private action <q> w ${what} { doc /* why */ }`);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('keeps the `then` before it, and the wait in a state', async () => {
    const a = await load('action def A { action x; then action w accept after 5[SI::s]; then action z; }');
    expect(a.codes).toEqual([]);
    expect(a.saved()).toContain('action x; then action w accept after 5[SI::s]; then action z;');
    // It was read as an accept of an event named `after`.
    const s = await load('state def S { entry; then a; state a; action w accept after 5[SI::s]; }');
    expect(s.saved()).toContain('action w accept after 5[SI::s];');
  });

  it('is no step a run takes, and a wrong name is still an error', async () => {
    const { m, own } = await load('action def A { action x; action w accept after 5[SI::s]; first x then w; }');
    expect(runActionFlow(m, named(own, 'A').id).complete).toBe(false);
    expect((await load('action def A { action x; action w accept after 5[SI::s]; first x then v; }')).codes).toContain('ref/unresolved-reference');
    expect((await load('action def A { action w accept after 5[SI::s] if true; }')).codes).toContain('mapper/state-form-unread');
  });
});

describe('a named `if` (SysML v2 §7.17.11)', () => {
  it.each(['{ assign n := 1; }', '{ assign n := 1; } else { assign n := 2; }'])('`action w if n > 0 %s` is one step, ordered by its name', async (what) => {
    const { m, own, codes, saved } = await load(`action def A { attribute n = 1; action x; then private action <q> w if n > 0 ${what} then action z; first x then z; }`);
    expect(codes).toEqual([]);
    expect(own.filter((e) => e.eClass === 'ActionUsage').map((e) => e.declaredName)).toEqual(['x', 'z']);
    const w = named(own, 'w');
    expect([w.eClass, w.attrs.condition, w.attrs.visibility]).toEqual(['IfActionUsage', 'n > 0', 'private']);
    expect(own.filter((e) => e.eClass === 'Succession').map((e) => `${m.get(e.source![0]!)?.declaredName} ${m.get(e.target![0]!)?.declaredName}`).sort()).toEqual(['w z', 'x w', 'x z']);
    expect(saved()).toContain('then private action <q> w if n > 0 {');
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });
});

describe('an `if` with a declaration of its own (SysML v2 §7.17.11: "an if action usage can have a typical action declaration")', () => {
  it.each([
    ['a type', 'w : T'], ['what it subsets', 'w :> x'], ['what it redefines', ':>> x2'], ['a type and no name', ': T'], ['a multiplicity', 'w [2]'],
    ['a type and a multiplicity', 'w : T [0..1]'], ['a short name and a type', '<q> w : T'], ['two of them', 'w : T :> x'],
  ])('keeps %s: `action %s if n > 0 { … }` is one step', async (_what, decl) => {
    for (const body of ['{ assign n := 1; }', '{ assign n := 1; } else { assign n := 2; }', '{ assign n := 1; } else if n < 0 { assign n := 2; }', 'action b1 { assign n := 1; } else action b2 { assign n := 2; }']) {
      const { m, own, codes, saved } = await load(`action def T; action def B { action x2; } action def A :> B { attribute n = 1; action x; then action ${decl} if n > 0 ${body} then action z; }`);
      expect(codes, body).toEqual([]);
      const ifs = own.filter((e) => e.eClass === 'IfActionUsage' && e.attrs.condition === 'n > 0');
      expect(ifs.length, body).toBe(1);
      expect(own.filter((e) => e.eClass === 'ActionUsage' && e.attrs.asBody !== true).map((e) => e.declaredName), body).toEqual(['x2', 'x', 'z']);
      expect(own.filter((e) => e.eClass === 'Succession').map((e) => `${m.get(e.source![0]!)?.declaredName ?? ''} ${m.get(e.target![0]!)?.declaredName ?? ''}`).sort(), body).toEqual([`${ifs[0]!.declaredName ?? ''} z`, `x ${ifs[0]!.declaredName ?? ''}`].sort());
      expect(saved(), body).toContain(`then action ${decl} if n > 0 {`.replace(/ \{$/, body.startsWith('action') ? ' action b1 {' : ' {'));
      expect(await saveRoundTripLosses(m), body).toEqual([]);
    }
  });

  it('keeps what stands before the word `action`', async () => {
    const { own, codes, saved, m } = await load('action def A { attribute n = 1; metadata def K; #K private abstract action w if n > 0 { assign n := 1; } }');
    expect(codes).toEqual([]);
    expect(own.filter((e) => e.eClass === 'ActionUsage')).toEqual([]);
    expect(saved()).toMatch(/#K private abstract action w if n > 0 \{/);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });
});

describe('an assignment that redefines a step (SysML v2 §7.17.9: "between the usual action declaration part and the action body")', () => {
  const OF = 'attribute x := 0; attribute y := 0; action def B { action s1; action s2; first s1 then s2; } action def C { action s1 { assign y := 5; } }';
  const run = async (steps: string) => {
    const l = await load(`${OF} ${steps}`);
    const r = runActionFlow(l.m, named(l.own, 'ac').id);
    return { ...l, r, at: (n: string) => (r.valueStore.has(n) ? r.valueStore.get(n) : 0) };
  };

  it.each([
    ['with no name', 'action :>> s1 assign x := 1;'],
    ['with a name', 'action t :>> s1 assign x := 1;'],
    ['with a body', 'action <q> t :>> s1 assign x := 1 { doc /* why */ }'],
  ])('is performed in its place, %s, and is saved as written', async (_what, step) => {
    const { m, codes, saved, r, at } = await run(`action ac : B { ${step} action :>> s2 assign y := x + 1; }`);
    expect(codes).toEqual([]);
    expect([at('x'), at('y'), r.complete]).toEqual([1, 2, true]);
    expect(saved()).toContain(step);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('beside the steps of what it redefines tells no value either changes', async () => {
    const { codes, r, at } = await run('action ac : C { action :>> s1 assign x := 1; }');
    expect(codes).toEqual([]);
    expect([at('x'), at('y'), r.complete]).toEqual([undefined, undefined, false]);
  });

  it.each([
    ['in the action', 'action ac { action q : B assign x := 1; }'],
    ['a multiplicity', 'action ac { action q [1] assign x := 1; }'],
    ['sent', 'action ac { action q : B send B to h; }'],
    ['in what it is of', 'action def D { action q : B assign x := 1; } action ac : D { assign y := 1; }'],
    ['in an action of the action', 'action ac { first start; then action n { action q : B assign x := 1; } then done; }'],
    ['deeper', 'action ac { first start; then action n { action p { action q : B assign x := 1; } } then done; }'],
    ['in a branch', 'action ac { first start; then if x == 0 { action q : B assign x := 1; } then done; }'],
    ['in the other branch', 'action ac { first start; then if x == 1 { assign y := 1; } else { action q : B assign x := 1; } then done; }'],
    ['in a loop', 'action ac { first start; then for i in 1..2 { action q : B assign x := 1; } then done; }'],
  ])('that cannot be read makes the run say it is not complete: %s', async (_where, steps) => {
    const { codes, r } = await run(steps);
    expect(codes).toContain('mapper/state-form-unread');
    expect([r.complete, (r.unread ?? []).join('; ')]).toEqual([false, expect.stringContaining('refused when the text was read')]);
  });
});

describe('`satisfy requirement r` declares r, `satisfy r` refers to one (SysML v2 §7.21.4)', () => {
  const satisfied = (m: Awaited<ReturnType<typeof load>>['m'], own: ElementRecord[]) => m.get(own.find((e) => e.eClass === 'Satisfy')!.target![0] ?? '');

  it('declares it with its body, with no type', async () => {
    const { m, own, codes, saved } = await load('part c; satisfy requirement test by c { subject s; attribute a; require constraint { 1 == 2 } }');
    // The body is the requirement's: its constraint is checked.
    expect(codes).toEqual(['validation/constraint-violation']);
    expect(satisfied(m, own)?.id).toBe(named(own, 'test').id);
    expect(m.get(named(own, 'a').ownerId!)?.declaredName).toBe('test');
    expect(saved()).toContain('satisfy test by c;');
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('`satisfy test;` stays a reference, and an unknown name is reported', async () => {
    const { m, own, codes } = await load('requirement test { subject s; } part c { satisfy test; }');
    expect(codes).toEqual([]);
    expect(own.filter((e) => e.eClass === 'RequirementUsage').length).toBe(1);
    expect(satisfied(m, own)?.declaredName).toBe('test');
    expect((await load('part c; satisfy tset by c;')).codes).toContain('ref/unresolved-requirement');
  });

  it.each([
    ['one of the name stands beside it, which it is read as', 'requirement test { subject s; } part c; satisfy requirement test by c;', 1],
    ['so does one written below', 'part c; satisfy requirement test by c; requirement test { subject s; }', 1],
    ['one of the name stands around it', 'requirement test { subject s; } part c { satisfy requirement test { subject s; } }', 2],
    ['it states nothing', 'part c; satisfy requirement tset by c;', 1],
    ['a path is no name to declare', 'package Q { requirement r { subject s; } } part c; satisfy requirement Q::r by c;', 1],
  ])('says where a reference was likely meant: %s', async (_, body, requirements) => {
    const { m, own, codes } = await load(body);
    expect(codes).toContain('mapper/satisfy-declares');
    expect(own.filter((e) => e.eClass === 'RequirementUsage').length).toBe(requirements);
    expect(satisfied(m, own)?.eClass).toBe('RequirementUsage');
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });
});

describe('an allocation in the body of one that names its ends (SysML v2 §7.15, §8.2.2.13 ConnectorEnd)', () => {
  const model = (body: string) => load(`part def F { part x { part z; } } part f : F; part l : F; ${body}`);
  const inner = (own: ElementRecord[]) => own.filter((e) => e.eClass === 'Allocation').at(-1)!;

  it.each([
    ['named ends', 'allocation al allocate a ::> f to b ::> l { allocate a.x to b.x; }', 'f.x', 'l.x'],
    ['quoted names', "allocate 'a a' ::> f to b ::> l { allocate 'a a'.x to b.x; }", 'f.x', 'l.x'],
    ['the other way round', 'allocate a ::> f to b ::> l { allocation i allocate b.x to a.x; }', 'l.x', 'f.x'],
    ['two deep', 'allocate a ::> f to b ::> l { allocate c ::> a.x to d ::> b.x { allocate c.z to d.z; } }', 'f.x.z', 'l.x.z'],
    ['in a connection', 'connection c connect a ::> f to b ::> l { allocate a.x to b.x; }', 'f.x', 'l.x'],
    ['the features themselves', 'allocate f to l { allocate f.x to l.x; }', 'f.x', 'l.x'],
  ])('binds %s', async (_, body, from, to) => {
    const { m, own, codes, saved } = await model(body);
    expect(codes).toEqual([]);
    const e = inner(own);
    expect([m.get(e.source![0]!)?.declaredName, m.get(e.target![0]!)?.declaredName]).toEqual([from.split('.').at(-1), to.split('.').at(-1)]);
    expect([e.attrs.sourceChain, e.attrs.targetChain]).toEqual([from, to]);
    expect(saved()).toContain(body);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('a wrong feature or a wrong end is still reported', async () => {
    for (const wrong of ['a.nope', 'c.x']) {
      const { codes, saved } = await model(`allocate a ::> f to b ::> l { allocate ${wrong} to b.x; }`);
      expect(codes, wrong).toEqual(['ref/unresolved-allocation-end']);
      expect(saved()).toContain(`allocate ${wrong} to b.x;`);
    }
  });
});

describe('the body of a dependency (SysML v2 §7.3)', () => {
  it.each([
    'dependency d from a to b { doc /* why */ }',
    '#M dependency a, c to b { doc N /* why */ comment /* more */ @M; metadata M; }',
    'dependency a to b;',
  ])('`%s` is kept on a save', async (text) => {
    const { m, codes, saved } = await load(`metadata def M; part a; part b; part c; ${text}`);
    expect(codes).toEqual([]);
    expect(saved()).toContain(text);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it('what no such body may hold is still reported, and so is a wrong end', async () => {
    expect((await load('part a; part b; dependency a to b { part x; doc /* why */ }')).codes).toEqual(['mapper/parsed-detail-unread']);
    expect((await load('part a; dependency a to gone { doc /* why */ }')).codes).toEqual(['ref/unresolved-dependency-end']);
  });
});

describe('a type that shares its name with a package (KerML §8.2.3.5)', () => {
  const typeOf = (m: Awaited<ReturnType<typeof load>>['m'], own: ElementRecord[], n: string) => m.get(own.find((e) => (e.eClass === 'FeatureTyping' || e.eClass === 'Subclassification') && e.source![0] === named(own, n).id)!.target![0]!)!;
  const SUP = 'package Sup { package Drone { part def Drone; } }';

  it.each([
    ['a typing', `${SUP} private import Sup::**; part d : Drone;`],
    ['a specialization', `${SUP} private import Sup::**; part def d :> Drone;`],
    ['an import further out', `${SUP} package U { private import Sup::**; package V { part d : Drone; } }`],
    ['two imports', 'package A { package Drone; } package B { part def Drone; } private import A::*; private import B::*; part d : Drone;'],
    ['the path', `${SUP} part d : Sup::Drone::Drone;`],
  ])('takes the definition: %s', async (_, body) => {
    const { m, own, codes, saved } = await load(body);
    expect(codes).toEqual([]);
    expect(typeOf(m, own, 'd').eClass).toBe('PartDefinition');
    expect(saved()).toContain(body);
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });

  it.each([
    ['no definition is exposed', 'package Sup { package Drone { part def Other; } } private import Sup::**; part d : Drone;'],
    ['it is private', 'package Sup { package Drone { private part def Drone; } } private import Sup::**; part d : Drone;'],
    ['two are exposed', 'package Sup { package Drone { part def Drone; } package X { part def Drone; } } private import Sup::**; part d : Drone;'],
    ['the package is named by its path', `${SUP} private import Sup::**; part d : Sup::Drone;`],
    ['the import does not reach it', `${SUP} private import Sup::*; part d : Drone;`],
  ])('is still an error where %s', async (_, body) => {
    const { m, own, codes, saved } = await load(body);
    expect(codes).toEqual(['validation/feature-typing-non-type']);
    expect(typeOf(m, own, 'd').eClass).toBe('Package');
    expect(saved()).toContain(body);
  });
});
