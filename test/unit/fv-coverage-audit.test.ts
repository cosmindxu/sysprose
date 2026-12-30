/**
 * The silent passes and false findings a four-auditor sweep found in Variability, Interfaces, Block diagrams and
 * State machines (fv-coverage, 2026-12-21). Each case is a model that is wrong per the cited clause (or legal, for a
 * false finding) and pins what the tool now says about it: a coded finding, a refused walk with its reason, or silence
 * on the legal model.
 */
import { serializeUserModelSignals } from '../../src/text/health';
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll } from 'vitest';
import { parseModel, resolveConnectorFeatureChains, serializeModel } from '@text/index';
import { loadModelText } from '@text/load';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import { RULES_BY_ID } from '@validation/index';
import { reachReport, stateMachinesIn } from '@semantics/mc/explore';
import { interfacesReport } from '@semantics/mc/interfaces';
import { behaviourReport } from '@semantics/mc/patterns';
import { runActionFlow } from '../../src/semantics/execute';
import { saveRoundTripLosses } from '../../src/text/save-roundtrip';
import { checkText } from '../../src/text/check';
import { variabilityReport } from '@semantics/variability';
import { connectivityReport, executionReport } from '../../src/api/analytics';
import { computeFaultTree } from '@semantics/fault-tree';
import { checkCompose, checkRefinement } from '@semantics/refinement';
import { verifyModel } from '../../src/api/verification';
import { backTranslate } from '../../src/api/property';
import { requirementStatement } from '../../src/semantics/requirements';
import { parseExpr, type ExprNode } from '../../src/semantics/expr';
import { loadZ3 } from '@semantics/smt/z3-bridge';
import type { Model } from '@core/index';

async function bound(src: string): Promise<Model> {
  const { model } = parseModel(src);
  loadFullStandardLibrary(model);
  resolveTypeReferences(model);
  resolveConnectorFeatureChains(model);
  return model;
}

const said = (m: Model, rule: string): string[] => RULES_BY_ID.get(rule)!.run(m).map((d) => d.message);

beforeAll(async () => {
  await preloadFullLibrary();
});

describe('state machines: a walk that would read a different machine is refused, with the reason (§7.5, §7.6, §8.3.18.9)', () => {
  const refusal = async (src: string): Promise<string> => {
    const m = await bound(src);
    const machine = reachReport(m).machines.find((x) => x.machine.qualifiedName.endsWith('::M'))!;
    return machine.unsupported.map((u) => u.detail).join(' | ');
  };

  it('a substate typed by a state definition with states of its own (it inherits them)', async () => {
    const why = await refusal(`package P { item def Go;
      state def Sub { entry; then i1; state i1; state i2; transition first i1 accept Go then i2; }
      state def M { entry; then outer; state outer : Sub; state fin; transition first outer then fin; } }`);
    expect(why).toMatch(/is typed by `P::Sub`, whose transitions it inherits/);
  });

  it('two attributes of one name in one machine (the store keeps one value per name)', async () => {
    const why = await refusal(`package P { item def Go; state def M { attribute y : Integer = 0; entry; then a;
      state a { attribute y : Integer = 0; entry assign y := 5; } state b; transition t first a accept Go if y == 0 then b; } }`);
    expect(why).toMatch(/two attributes named `y` in one machine/);
  });

  it('a transition whose target is an attribute', async () => {
    const why = await refusal(`package P { item def Go; state def M { attribute z : Integer = 0; entry; then a; state a;
      transition t first a accept Go then z; } }`);
    expect(why).toMatch(/targets `P::M::z`, a AttributeUsage .* validateTransitionUsageSuccession/);
  });

  it('guard-not-boolean reads a qualified name (an enumeration literal, a package constant) as declared', async () => {
    const m = await bound(`package P { item def Go; enum def Mode { enum on; enum off; } attribute limit : Integer = 3;
      state def M { attribute mode : Mode = Mode::on; attribute n : Integer = 5; entry; then a; state a; state b;
        transition t first a accept Go if mode == Mode::on then b; transition u first a accept Go if n > P::limit then b;
        transition w first a accept Go if Mode::nosuch == mode then b; } }`);
    const msgs = said(m, 'guard-not-boolean');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('"Mode::nosuch"');
  });
});

describe('actions: `start` and `done` are the features every action inherits (§7.17.2)', () => {
  it('bind, run from start to done, and are written back as the words', async () => {
    const src = `package X { action def Run; action def A { first start then go1; action go1 : Run; succession go1 then done; } }`;
    const r = await loadModelText(src);
    expect(r.report.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    const m = r.model!;
    const a = m.all().find((e) => e.declaredName === 'A')!;
    const trace = runActionFlow(m, a.id);
    expect(trace.complete).toBe(true);
    expect(trace.steps.map((s) => s.kind)).toEqual(['InitialNode', 'ActionUsage', 'DoneNode']);
    const out = serializeModel(m);
    expect(out).toContain('succession first start then go1;');
    expect(out).toContain('succession first go1 then done;');
    expect(out).not.toMatch(/^\s*(initial|done);\s*$/m);
    expect(out).not.toMatch(/\n\s*\n\s*\n/);
  });
});

describe('feature modifiers: decided or said (2026-12-21 inventory)', () => {
  it('an assignment to a constant or readonly feature is warned, from an action, an entry action and an effect (§8.3.17.5)', async () => {
    const src = `package G { item def Go; action def Act { readonly attribute w : Integer = 0; assign w := 1; }
      state def M { readonly attribute x : Integer = 0; constant attribute k : Integer = 1; attribute free : Integer = 0;
        entry; then s1; state s1 { entry assign x := 5; } state s2 { entry assign free := 2; }
        transition first s1 accept Go do assign k := 2 then s2; } }`;
    const r = await loadModelText(src);
    const ds = r.report.diagnostics;
    expect(ds.filter((d) => d.code === 'validation/assignment-to-constant').map((d) => /assigns (\S+),/.exec(d.message)?.[1])).toEqual(['G::Act::w', 'G::M::x', 'G::M::k']);
    expect(ds.filter((d) => d.code === 'validation/duplicate-name')).toEqual([]);
  });
  it('portion, derived, var, event, member and all are said as unread, and all survives Save', async () => {
    const src = `package H { part def W; part def P { portion part a : W; derived attribute d : Real; var attribute v : Real; event occurrence e; member part m; } part def all S; }`;
    const r = await loadModelText(src);
    const words = r.report.diagnostics.filter((d) => d.code === 'validation/modifier-not-read').map((d) => /written `(\w+)`/.exec(d.message)?.[1]);
    expect(words.sort()).toEqual(['all', 'derived', 'event', 'member', 'portion', 'var']);
    expect(serializeModel(r.model!)).toContain('part def all S;');
  });
});

describe('grammar sweep: every parsed property is read or said (2026-12-21)', () => {
  it('a succession keeps its name through Save; its end multiplicities and `all` are said, not dropped silently', async () => {
    const r = await loadModelText(`package S { action def A { action x; action y; succession all s1 [1] first [1] x then [1] y; } }`);
    const un = r.report.diagnostics.filter((d) => d.code === 'mapper/end-detail-unread');
    expect(un).toHaveLength(1);
    expect(un[0]!.message).toContain('`all`');
    const s = r.model!.all().find((e) => e.eClass === 'Succession')!;
    expect(s.declaredName).toBe('s1');
    // The ends keep theirs; the succession's own `[1]` is the one said to be left out.
    expect(un[0]!.message).toContain('end multiplicity `[1]`');
    expect(serializeModel(r.model!)).toContain('succession s1 first [1] x then [1] y;');
  });
  it('binding multiplicities and flow end multiplicities and specializations are said', async () => {
    const r = await loadModelText(`package F { item def W; part def P { part a { out item o : W; } part b { in item i : W; }
      binding [1] bind [0..*] a.o = [0..*] b.i;
      flow of W [1] from [1] a.o :> a.o to b.i; } }`);
    const msgs = r.report.diagnostics.filter((d) => d.code === 'mapper/end-detail-unread').map((d) => d.message);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toContain('on this binding');
    expect(msgs[1]).toContain('end specialization `:> a.o`');
  });
});

describe('parsed-detail-unread: a clean parse that the mapping does not carry in full is said (by construction)', () => {
  it('names the dropped text; an empty body, a refused statement and its members are not reported', async () => {
    const r = await loadModelText(`package U { part a; part b; public allocate a to b; flow via a of U from a to b; succession first a then b { }
      namespace H { part src : U; } }`);
    const un = r.report.diagnostics.filter((d) => d.code === 'mapper/parsed-detail-unread').map((d) => d.message);
    expect(un).toHaveLength(2);
    expect(un[0]).toContain('`public`');
    expect(un[1]).toContain('`a`');
    expect(r.report.diagnostics.some((d) => d.code === 'mapper/unsupported-keyword')).toBe(true);
  });
  it('a file with parse errors is not asked (already loud)', async () => {
    const r = await loadModelText(`package U { part a; public allocate a to ; }`);
    expect(r.report.diagnostics.filter((d) => d.code === 'mapper/parsed-detail-unread')).toEqual([]);
  });
});

describe('save round trip: text read and not kept is said (import/save-roundtrip-loss)', () => {
  it('a clean model comes back whole; an attribute Save cannot write is named as lost', async () => {
    const src = `package T { part def W; part def P { end x : W; timeslice t; attribute a : Real :>> mass; } }`;
    const r = await loadModelText(src);
    expect(await saveRoundTripLosses(r.model!)).toEqual([]);
    const p = r.model!.all().find((e) => e.declaredName === 'P')!;
    r.model!.setAttrs(p.id, { unwrittenDetail: 'kept nowhere' });
    const lost = await saveRoundTripLosses(r.model!);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toContain('unwrittenDetail');
  });
  it('checkText reports a loss only when asked, and never on a loud file', async () => {
    const ok = await checkText(`package T { part def W; part w : W; }`, { roundTrip: true });
    expect(ok.diagnostics.filter((d) => d.code === 'import/save-roundtrip-loss')).toEqual([]);
    const loud = await checkText(`package T { part w : Nope; part w; }`, { roundTrip: true });
    expect(loud.diagnostics.filter((d) => d.code === 'import/save-roundtrip-loss')).toEqual([]);
  });
});

describe('action control forms: kept, run as written, or said (2026-12-21)', () => {
  it('if/else keeps its branches through Save and runs the branch the condition picks', async () => {
    const src = `package I { action def A { attribute v : Integer = 1; attribute w : Integer = 0;
      if v > 0 { assign w := 10; } else { assign w := 20; } } }`;
    const r = await loadModelText(src);
    const out = serializeModel(r.model!);
    expect(out).toMatch(/if v > 0 \{\s*assign w := 10;\s*\} else \{\s*assign w := 20;\s*\}/);
    const a = r.model!.all().find((e) => e.declaredName === 'A')!;
    const t = runActionFlow(r.model!, a.id);
    expect(t.valueStore.get('w')).toBe(10);
    expect(t.complete).toBe(true);
    expect(await saveRoundTripLosses(r.model!)).toEqual([]);
  });
  it('for … in runs once per element; until stops once its condition holds; a bare loop is said, not run', async () => {
    const run = async (body: string) => {
      const r = await loadModelText(`package L { action def A { attribute n : Integer = 0; ${body} } }`);
      const a = r.model!.all().find((e) => e.declaredName === 'A')!;
      return runActionFlow(r.model!, a.id);
    };
    const f = await run(`for i in (1, 2, 3) { assign n := n + i; }`);
    expect(f.valueStore.get('n')).toBe(6);
    expect(f.complete).toBe(true);
    const u = await run(`loop { assign n := n + 1; } until n >= 3;`);
    expect(u.valueStore.get('n')).toBe(3);
    const saved = await loadModelText(`package L { action def A { attribute n : Integer = 0; loop { assign n := n + 1; } until n >= 3; } }`);
    expect(serializeModel(saved.model!)).toMatch(/loop \{\s*assign n := n \+ 1;\s*\} until n >= 3;/);
    expect(await saveRoundTripLosses(saved.model!)).toEqual([]);
    const b = await run(`loop { assign n := n + 1; }`);
    expect(b.complete).toBe(false);
    expect(b.unread?.[0]).toContain('no condition');
  });
});

describe('then prefixes and kept-but-unread settings (2026-12-21)', () => {
  it('`then action b;` is the succession from the action before it, and Save writes the prefix, not a second line', async () => {
    const r = await loadModelText(`package Q { action def A { attribute n : Integer = 0; action a; then assign n := 1; } }`);
    const m = r.model!;
    const edge = m.all().find((e) => e.eClass === 'Succession' && e.attrs.thenPrefix === true)!;
    expect(m.get(edge.source![0])?.declaredName).toBe('a');
    const out = serializeModel(m);
    expect(out).not.toContain('succession first a');
    expect(await saveRoundTripLosses(m)).toEqual([]);
  });
  it('a perform target, an import filter, a first prefix and a then with nothing before it are said', async () => {
    const r = await loadModelText(`package Z { private import ScalarValues::*[true]; action def A { action t; perform action pf to t; first action c; }
      state def S { entry; then s1; state s1; then state s2; } }`);
    const said = r.report.diagnostics.filter((d) => d.code === 'validation/setting-not-read').map((d) => d.message);
    expect(said).toHaveLength(4);
    expect(said.join(' ')).toContain('import filter');
    expect(said.join(' ')).toContain('`to t`');
  });
});

describe('interfaces', () => {
  it('the short form `interface a.p to b.q;` loads with its two ends (§8.2.2.14); a dotted name elsewhere is refused', async () => {
    const ok = await loadModelText(`package P { item def F; port def Q { out item f : F; }
      part def V { part t { port p : Q; } part e { port p : ~Q; } interface t.p to e.p; } }`);
    expect(ok.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(serializeModel(ok.model!)).toContain('interface connect t.p to e.p;');
    const bad = await loadModelText(`package P { part def A { port p; } part def S { part a : A; part b : A; connection a.p to b.p; } }`);
    expect(bad.report.diagnostics.map((d) => d.code)).toContain('mapper/dotted-declaration-name');
    const sf = await loadModelText(`package P { item def R; action def T { action p { out item r : R; } action c { in item g : R; } succession flow sf of R from p.r to c.g; } }`);
    expect(sf.report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(serializeModel(sf.model!)).toContain('succession flow sf of R from p.r to c.g;');
    const noEnds = await loadModelText('package P { flow def F; action def T { succession flow sf : F; } }');
    expect(noEnds.report.diagnostics.find((d) => d.code === 'mapper/unsupported-keyword')?.message).toBe("Unsupported keyword 'succession flow'");
  });

  it('a port with no direction anywhere is legal: an info, never a warning (§7.12.1)', async () => {
    const m = await bound(`package P { part def S { part client { port clientPort; } } }`);
    const d = RULES_BY_ID.get('port-direction')!.run(m);
    expect(d.map((x) => x.severity)).toEqual(['info']);
  });

  it('a connection with more ends than its binary definition (validateConnectorBinarySpecialization)', async () => {
    const m = await bound(`package P { part def A; connection def L { end part a : A; end part b : A; }
      part def S { part x : A; part y : A; part z : A; connection c : L connect (x, y, z); } }`);
    expect(said(m, 'connection-definition-ends').some((x) => x.includes('connects 3 ends but is defined by the binary L'))).toBe(true);
  });

  it('a message: its ends must be occurrences, its definition must have no ends, and Save keeps the keyword (§7.16.3, §8.4.9)', async () => {
    const m = await bound(`package P { attribute def V; item def M; flow def F { end a : A; end b : A; } part def A { attribute x : V; }
      part def S { part a : A; part b : A; message of V from a.x to b.x; message m : F of M; } }`);
    expect(said(m, 'message-non-occurrence')).toHaveLength(2);
    expect(said(m, 'flow-definition-conformance').some((x) => x.includes('Message "P::S::m" is defined by the flow definition F'))).toBe(true);
    expect(serializeModel(m)).toContain('message of V from a.x to b.x;');
  });

  it('a flow from an `in` feature of a sibling part runs the wrong way; a delegation from the owner\'s parameter does not (§7.16)', async () => {
    const m = await bound(`package P { item def W; part def A { in item w : W; } part def B { in item w : W; }
      part def S { part a : A; part b : B; flow of W from a.w to b.w; }
      action def T { in item x : W; action n { in item y : W; } flow from x to n.y; } }`);
    const msgs = said(m, 'flow-end-compatibility');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/takes its payload from P::S::a::w, an `in` feature/);
  });

  it('a binding between a conjugated and a plain port of one definition (§7.12.3, §7.13.3)', async () => {
    const m = await bound(`package P { item def W; port def Q { out item w : W; } part def Inner { port p : Q; }
      part def Outer { port q : ~Q; part inner : Inner; bind q = inner.p; } part def Ok { port q : Q; part inner : Inner; bind q = inner.p; } }`);
    const msgs = said(m, 'binding-conformance');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/relates the conjugated port P::Outer::q/);
  });

  it('connectivity says it does not read a connection of three or more ends', async () => {
    const m = await bound(`package P { port def Q; part def A { port p : Q; } part def S { part a : A; part b : A; part c : A; interface connect (a.p, b.p, c.p); } }`);
    expect(connectivityReport(m).naryUnread).toHaveLength(1);
  });
});

describe('block diagrams', () => {
  it('usage-only keywords and a multiplicity on a definition (§8.2.2.6.1)', async () => {
    const m = await bound(`package P { ref part def X; in item def Y; derived attribute def Z; part def W [2]; abstract part def Ok; }`);
    expect(said(m, 'definition-usage-prefix')).toHaveLength(4);
  });

  it('enumeration bodies: keywords on a value, a typed value, a non-enumeration member (§7.8.2)', async () => {
    const m = await bound(`package P { enum def C { r; } enum def E1 { derived q; } enum def E3 { in s; } enum def D { enum x : C; }
      enum def F { r2; attribute a : Real; } enum def Ok { enum a; b; } }`);
    expect(said(m, 'enumeration-members')).toHaveLength(4);
  });

  it('a definition specialising a usage, a usage subsetting a definition (§7.6.2, §7.6.3)', async () => {
    const m = await bound(`package P { part def W; part w1 : W; part def D :> w1; part def A { part w :> W; } }`);
    expect(said(m, 'specialization-target-kind')).toHaveLength(2);
  });

  it('inherited name conflicts; a redefinition and a behaviour parameter resolve them (§7.6.2)', async () => {
    const m = await bound(`package P { part def A { attribute x : Real; } part def B { attribute x : Real; } part def C :> A, B;
      part def W; part def A2 { part y : W; } part def B2 :> A2 { attribute y : Real; }
      part def Ok :> A, B { attribute :>> A::x, B::x; }
      constraint def R { in cap : Real; } constraint ok : R { in cap : Real = 3; } }`);
    const msgs = said(m, 'inherited-name-conflict');
    expect(msgs).toHaveLength(2);
    expect(msgs.some((x) => x.includes('"P::C" inherits two features named `x`'))).toBe(true);
    expect(msgs.some((x) => x.includes('"P::B2" owns P::B2::y'))).toBe(true);
  });

  it('a redefined value is judged against the redefined feature\'s type and unit (§7.6.3)', async () => {
    const m = await bound(`package P { private import ISQ::*; private import SI::*; enum def Color { red; green; } enum def Size { big; }
      part def Car { attribute c : Color; attribute n : Integer; attribute mass : MassValue; }
      part car : Car { attribute :>> c = Size::big; attribute :>> n = "str"; attribute :>> mass = 5 [m]; } }`);
    expect(said(m, 'enum-value-not-member')).toHaveLength(1);
    expect(said(m, 'value-type-mismatch')[0]).toContain('"Integer"');
    expect(said(m, 'dimensional-consistency')).toHaveLength(1);
  });
});

describe('variability: every configuration is judged, however it is written (§7.6.1)', () => {
  const verdicts = async (src: string): Promise<Record<string, string>> => {
    const r = variabilityReport(await bound(src));
    return Object.fromEntries(r.owners.flatMap((o) => o.configurations.map((c) => [c.name, c.status])));
  };
  const V = `part def E; part def V { variation part engine : E { variant part e4 : E; variant part e6 : E; }
    variation part trans : E { variant part a : E; variant part m : E; }
    assert constraint sel { not (engine == engine::e4 and trans == trans::a) } }`;

  it('a usage typed by a subtype of the owner, and a configuration written as a definition', async () => {
    const v = await verdicts(`package P { ${V} part def V2 :> V;
      part car : V2 { part :>> engine = engine::e4; part :>> trans = trans::a; }
      part def Car4 :> V { part :>> engine = engine::e4; part :>> trans = trans::a; } }`);
    expect(v['P::car']).toBe('violated');
    expect(v['P::Car4']).toBe('violated');
  });

  it('a configuration subsetting a configuration', async () => {
    const v = await verdicts(`package P { part def E; part def PT { variation part engine : E { variant part e4 : E; variant part e6 : E; }
      assert constraint no4 { not (engine == engine::e4) } } part pt0 : PT; part pt1 :> pt0 { part :>> engine = engine::e4; } }`);
    expect(v['P::pt1']).toBe('violated');
  });

  it('a literal bound to a point names no variant', async () => {
    const v = await verdicts(`package P { part def V { variation attribute n : ScalarValues::Integer { variant attribute two : ScalarValues::Integer = 2; } }
      part c : V { :>> n = 5; } }`);
    expect(v['P::c']).toBe('invalid');
  });

  it('an alias inside a variation is not a variant membership (§8.3.6.3)', async () => {
    const m = await bound(`package P { part def E; part def V { variation part e : E { variant part a : E; alias A for a; } } }`);
    expect(said(m, 'variation-member-not-variant').some((x) => x.includes('The alias A'))).toBe(true);
  });

  it('subsetting a variant from a redefinition of a more general type is not a type conflict', async () => {
    const m = await bound(`package P { part def E; part def E4 :> E; part def V { variation part engine : E { variant part e4 : E4; } }
      part c1 : V { part :>> engine :> engine::e4; } }`);
    expect(said(m, 'subset-type-conformance')).toEqual([]);
  });
});

describe('semantic review (2026-12-21): readings the four reviewers found wrong on clean loads', () => {
  const refused = async (src: string): Promise<string> => {
    const m = await bound(src);
    const machine = reachReport(m).machines.find((x) => x.machine.qualifiedName.endsWith('::M'))!;
    return machine.unsupported.map((u) => u.detail).join(' | ');
  };
  const verdicts = async (src: string): Promise<Record<string, string>> => {
    const r = variabilityReport(await bound(src));
    return Object.fromEntries(r.owners.flatMap((o) => o.configurations.map((c) => [c.name, c.status])));
  };
  const owners = async (src: string): Promise<Record<string, string>> => {
    const r = variabilityReport(await bound(src));
    return Object.fromEntries(r.owners.map((o) => [o.name, o.status]));
  };
  const codes = async (src: string): Promise<string[]> => (await loadModelText(src)).report.diagnostics.map((d) => d.code ?? "");

  it('state machines: an accept in a do action body blocks completion, so the walk is refused (§7.17.8, §7.18.1)', async () => {
    expect(await refused(`package P { item def Go; state def M { entry; then a; state a { do action w { accept Go; } } transition first a then b; state b; } }`)).toMatch(/holds an accept/);
  });

  it('state machines: successions inside an entry action give its order, not the order of the text', async () => {
    // n = 1, then s2 (n + 1 = 2), then s1 (n * 10 = 20).
    const { runStateMachine } = await import('../../src/semantics/execute');
    const m = (await loadModelText(`package P { item def Go; state def M { attribute n : ScalarValues::Integer = 1; entry; then a;
      state a { entry action e { action s1 assign n := n * 10; action s2 assign n := n + 1; first s2 then s1; } } accept Go then b; state b; } }`)).model!;
    const run = runStateMachine(m, m.all().find((e) => m.qualifiedName(e.id) === 'P::M')!.id, ['Go']);
    expect([run.unopened, run.valueStore.get('n')]).toEqual([undefined, 20]);
  });

  it('state machines: one item through two ports, and a subtype trigger, are refused', async () => {
    expect(await refused(`package P { item def Go; port def GP { in item g : Go; } part def C { port p1 : GP; port p2 : GP;
      exhibit state M { entry; then a; state a; accept Go via p1 then b; accept Go via p2 then c; state b; state c; } } }`)).toMatch(/different events/);
    expect(await refused(`package P { item def Go; item def Fast :> Go; state def M { entry; then i; state i; accept Fast then a; state a; accept Go then b; state b; } }`)).toMatch(/specialises/);
  });

  it('guards: two near-equal reals are not compared by floating point (§9.8.9.1)', async () => {
    const { parseExpr, evaluate } = await import('../../src/semantics/expr');
    const r = evaluate(parseExpr('0.1 + 0.2 == 0.3')!, () => undefined);
    expect('value' in r ? r.value : 'unknown').not.toBe(false);
    const i = evaluate(parseExpr('2 + 2 == 4')!, () => undefined);
    expect('value' in i ? i.value : undefined).toBe(true);
  });

  it('interfaces: `~` on a keywordless end conjugates its features; a nested port keeps its own type (§7.12.3)', async () => {
    const base = 'item def Fuel; port def FP3 { out item f1 : Fuel; in item f2 : Fuel; }';
    expect(await codes(`package P { ${base} interface def FI { end a : ~FP3; end b : FP3; flow of Fuel from a.f1 to b.f2; } }`)).toContain('validation/flow-end-compatibility');
    // `a.f2` is `out` under `~FP3`, so it is a sound source; `b.f1` is `out` on the plain end, which is still reported.
    const msgs = (await loadModelText(`package P { ${base} interface def FI { end a : ~FP3; end b : FP3; flow of Fuel from a.f2 to b.f1; } }`)).report.diagnostics.map((d) => d.message);
    expect(msgs.some((x) => x.includes('takes its payload from P::FI::a::f2'))).toBe(false);
    expect(await codes(`package P { port def In { in attribute v : ScalarValues::Real; } port def Out { port inner : In; }
      part def A { port po : Out; } part def B { port po : ~Out; } part s { part a : A; part b : B; connect a.po.inner to b.po.inner; } }`)).toContain('validation/connection-compatibility');
  });

  it('variability: selections are inherited from a general configuration, and re-redefinitions reach the point (§7.6.2)', async () => {
    const V = `part def E; part def V { variation part engine : E { variant part e4 : E; variant part e6 : E; }
      variation part trans : E { variant part a : E; variant part m : E; } assert constraint only6 { engine == engine::e6 } }`;
    const v = await verdicts(`package P { ${V} part c1 : V { part :>> engine = engine::e4; } part c2 :> c1 { part :>> trans = trans::m; }
      part def V3 :> V { part :>> engine; } part c3 : V3 { part :>> engine = engine::e6; part :>> trans = trans::a; }
      part c4 :> c1 { part :>> engine = engine::e6; part :>> trans = trans::a; } }`);
    expect(v['P::c2']).toBe('violated');
    expect(v['P::c3']).toBe('holds');
    // c1 fixed e4 with `=`: "such a binding cannot be overridden in a redefinition of the usage".
    expect(v['P::c4']).toBe('invalid');
  });

  it('variability: a nested configuration selects in its own context (§7.6.2)', async () => {
    const v = await verdicts(`package P { part def E; part def V { variation part engine : E { variant part e4 : E; variant part e6 : E; } }
      part fleet : V { part :>> engine = engine::e4; part spare : V { part :>> engine = engine::e6; } } }`);
    expect(v['P::fleet']).toBe('holds');
    expect(v['P::fleet::spare']).toBe('holds');
  });

  it('variability: a same-named variant of another variation definition is not this point\'s (§8.3.6.2)', async () => {
    const v = await verdicts(`package P { part def T; package A { variation part def TC :> T { variant part man : T; variant part auto : T; } }
      package B { variation part def TC :> T { variant part man : T; } } part def V { part trans : A::TC; } part c1 : V { part :>> trans = B::TC::man; } }`);
    expect(v['P::c1']).not.toBe('holds');
  });

  it('variability: `[1]` with no variant, a redefining variation, an enum point and a variant\'s inherited point are refused', async () => {
    const v = await verdicts(`package P { part def R; part def V { variation part s : R [0..1] { variant part g : R; variant part m : R; } } part c : V { part :>> s [1]; } }`);
    expect(v['P::c']).toBe('not-evaluated');
    expect((await owners(`package P { part def E; part def V { part engine : E; }
      part def V2 :> V { variation part :>> engine { variant part e4 : E; } } }`))['P::V2']).toBe('not-read');
    expect((await owners(`package P { enum def C { enum red; enum green; } part def V { attribute c : C; assert constraint k { c == C::red } } }`))['P::V']).toBe('not-read');
    expect((await owners(`package P { part def E; part def Six :> E { variation attribute d : ScalarValues::Real { variant attribute s : ScalarValues::Real; } }
      part def V { variation part engine : E { variant part e4 : E; variant part e6 : Six; } } }`))['P::V']).toBe('not-read');
  });

  it('block diagrams: a bare name reaches the library package the writer imported; an imported alias exposes its own name', async () => {
    const m = await bound(`package P { private import ISQElectromagnetism::*; part def Coil { attribute mu :> magneticDipoleMoment; } }`);
    const mu = m.all().find((e) => m.qualifiedName(e.id) === 'P::Coil::mu')!;
    const sub = m.relationshipsFrom(mu.id).find((r) => r.eClass === 'Subsetting')!;
    expect(m.qualifiedName(sub.target![0]!)).toBe('ISQElectromagnetism::magneticDipoleMoment');
    const m2 = await bound(`package P1 { part def A; alias C for A; } package P2 { private import P1::C; part c : C; }`);
    const c = m2.all().find((e) => m2.qualifiedName(e.id) === 'P2::c')!;
    const t = m2.relationshipsFrom(c.id).find((r) => r.eClass === 'FeatureTyping')!;
    expect(m2.qualifiedName(t.target![0]!)).toBe('P1::A');
  });
});

describe('semantic review, second part (2026-12-21): names, enumerations, ends, messages and named statements', () => {
  const el = (m: Model, qn: string) => m.all().find((e) => m.qualifiedName(e.id) === qn && !e.eClass.includes('Relationship'))!;
  const load = async (src: string) => {
    const l = await loadModelText(src);
    return { m: l.model!, codes: l.report.diagnostics.map((d) => d.code ?? ''), losses: await saveRoundTripLosses(l.model!) };
  };
  /** The one target of `from`'s relationships of a kind. */
  const to = (m: Model, qn: string, kind: string) => m.get(m.relationshipsFrom(el(m, qn).id).find((r) => r.eClass === kind)!.target![0]!)!;

  it('`:>`, a chain and a qualified name bind the feature that redefines the inherited one, and Save keeps it (§7.6.2)', async () => {
    const { m, codes, losses } = await load(`package P { part def Cyl; part def E { part cyl : Cyl[2..*]; }
      part def F :> E { part redefines cyl[4]; part first1 :> cyl[1]; } part e : F; part c1 :> e.cyl[1]; part c2 :> F::cyl[1]; }`); // c2 says F::cyl where nothing is an F
    for (const q of ['P::F::first1', 'P::c1', 'P::c2']) expect(m.qualifiedName(to(m, q, 'Subsetting').ownerId!)).toBe('P::F');
    expect(codes).toEqual(['validation/feature-not-accessible']);
    expect(losses).toEqual([]);
  });

  it('a chain through a re-typed feature reaches what only the new type has', async () => {
    const { codes } = await load(`package P { part def E; part def E2 :> E { attribute boost : ScalarValues::Real; } part def V { part eng : E; }
      part def V2 :> V { part redefines eng : E2; } part car : V2; part def S { attribute b :> car.eng.boost; } }`);
    expect(codes).toEqual([]);
  });

  it('a feature the scope declares itself keeps its name beside one that redefines it', async () => {
    const { m } = await load('package P { part def C { part w; part r :>> w; part s :> w; } }');
    expect(m.qualifiedName(to(m, 'P::C::s', 'Subsetting').id)).toBe('P::C::w');
  });

  it('a value written without `enum` is an enumeration usage defined by its enumeration (§7.8, §8.2.2.8)', async () => {
    const { m, codes, losses } = await load(`package P { enum def Color { red; green; } attribute def L { attribute color : Color; }
      enum def Risk :> L { enum low { :>> color = Color::green; } enum high { :>> color = Color::red; } } }`);
    expect(el(m, 'P::Color::red').eClass).toBe('EnumerationUsage');
    expect(codes).toEqual([]);
    expect(losses).toEqual([]);
  });

  it('Save keeps a subsetting of a variant written as a reference', async () => {
    const { losses } = await load(`package P { part def E; part small : E; variation part def EC :> E { variant small; }
      part def V { part engine : EC; } part c : V { part :>> engine :> EC::small; } }`);
    expect(losses).toEqual([]);
  });

  it('`:>> w` under two generals that each own a `w` is reported for the one it leaves', async () => {
    const m = await bound('package P { part def A { part w; } part def B { part w; } part def C :> A, B { part :>> w; } }');
    expect(said(m, 'inherited-name-conflict').join()).toMatch(/redefines P::A::w and still inherits P::B::w/);
    const ok = await bound('package P { part def A { part w; } part def B { part w; } part def C :> A, B { part :>> A::w, B::w; } }');
    expect(said(ok, 'inherited-name-conflict')).toEqual([]);
  });

  const FI = `item def Fuel; port def FP { out item fuel : Fuel; } interface def FI { end supplier : FP; end consumer : ~FP; }
    part def Tank { port fp : FP; } part def Eng { port fp : ~FP; }`;
  it('ends given in the body connect, are judged by the end they redefine, and are saved in the body (§7.13.2)', async () => {
    const body = (a: string, b: string) => `package P { ${FI} part s { part t : Tank; part e : Eng; interface i : FI { ${a} ${b} } } }`;
    const good = await load(body('end :>> supplier ::> t.fp;', 'end :>> consumer ::> e.fp;'));
    expect(good.codes).toEqual([]);
    expect(good.losses).toEqual([]);
    expect(connectivityReport(good.m).unconnectedPorts).toEqual([]);
    const swapped = await load(body('end :>> supplier ::> e.fp;', 'end :>> consumer ::> t.fp;'));
    expect(swapped.codes.filter((c) => c === 'validation/interface-end-conformance')).toHaveLength(2);
    expect((await load(body('end supplier ::> t.fp;', 'end consumer ::> e.fp;'))).codes).toEqual([]);
  });

  it('three body ends are matched by the end they redefine, else by position', async () => {
    const D = 'part def A; part def B; part def C; connection def T { end ea : A; end eb : B; end ec : C; }';
    const c = (ends: string) => load(`package P { ${D} part s { part a : A; part b : B; part c : C; connection k : T { ${ends} } } }`);
    expect((await c('end :>> eb ::> b; end :>> ea ::> a; end :>> ec ::> c;')).codes).toEqual([]);
    expect((await c('end :>> eb ::> a; end :>> ea ::> b; end ::> c;')).codes).toEqual(['validation/interface-end-conformance', 'validation/interface-end-conformance']);
  });

  it('`of x : T` is one payload, and a message between parts is not compared with it (§7.16)', async () => {
    const { m, codes, losses } = await load(`package P { item def Fuel; part def A { out item f : Fuel; } part def B { in item g : Fuel; }
      part s { part a : A; part b : B; flow ff of f : Fuel from a.f to b.g; message mm of x : Fuel from a to b; } }`);
    expect(el(m, 'P::s::mm').attrs).toMatchObject({ payload: 'Fuel', payloadName: 'x', isMessage: true });
    expect(codes).toEqual([]);
    expect(losses).toEqual([]);
  });

  it('`action s1 assign …` and `action acc accept …` are one named action each (§7.17.8, §7.17.9)', async () => {
    const { m, codes, losses } = await load(`package P { item def Go; action def A { attribute n : ScalarValues::Integer = 1;
      action s1 assign n := n * 10; action s2 assign n := n + 1; first start then s2; first s2 then s1; first s1 then acc; action acc accept h : Go; first acc then done; } }`);
    expect(el(m, 'P::A::s1').eClass).toBe('AssignmentActionUsage');
    expect(el(m, 'P::A::acc').eClass).toBe('AcceptActionUsage');
    expect(codes).toEqual([]);
    expect(losses).toEqual([]);
    expect(runActionFlow(m, el(m, 'P::A').id).valueStore.get('n')).toBe(20);
  });

  it('an unnamed accept declares no name: its payload type resolves past it, and two are no duplicates', async () => {
    const { m, codes } = await load('package P { item def Go; action def A { accept Go; accept g : Go; accept Go; } }');
    expect(m.qualifiedName(to(m, 'P::A::g', 'FeatureTyping').id)).toBe('P::Go');
    expect(codes).toEqual([]);
  });
});

describe('found by comparing with OpenSysML (2026-12-22)', () => {
  const load = async (src: string) => {
    const { model, report } = await loadModelText(src);
    return { m: model!, said: report.diagnostics.map((d) => `${d.severity} ${d.code}`), text: report.diagnostics.map((d) => d.message).join(' | ') };
  };

  it('a library name no import brings in is read, and said; an import or a qualified name is silent', async () => {
    const bare = await load('package P { part def A { attribute m : Real; attribute n : Real; } }');
    expect(bare.said).toEqual(['info validation/library-name-not-imported']);
    expect(bare.text).toContain('`Real` as ScalarValues::Real');
    expect((await load('package P { private import ScalarValues::*; part def A { attribute m : Real; } }')).said).toEqual([]);
    expect((await load('package P { part def A { attribute m : ScalarValues::Real; } }')).said).toEqual([]);
  });

  it('a part typed by a name nothing in scope has is unresolved, never a unit of that symbol', async () => {
    const { m, said } = await load('package P1 { part def A; alias C for A; } package P2 { private import P1::C; part a : A; }');
    const a = m.all().find((e) => m.qualifiedName(e.id) === 'P2::a')!;
    expect(m.relationshipsFrom(a.id).filter((r) => r.eClass === 'FeatureTyping')).toEqual([]);
    expect(said.some((c) => c.includes('unresolved'))).toBe(true);
  });

  it('an attribute typed by a name nothing loaded has is said, not passed over', async () => {
    expect((await load('package P { attribute r : Gone; attribute s : Gone::X; }')).said).toEqual(['info validation/value-type-not-found', 'info validation/value-type-not-found']);
    expect((await load('package P { attribute def T; attribute r : T; attribute m : ISQ::MassValue; attribute n : ScalarValues::Real; }')).said).toEqual([]);
  });

  it('an import with no visibility is read as private, and said (§7.5.3)', async () => {
    const src = (v: string) => `package A { part def T; } package B { ${v}import A::*; part t : T; }`;
    expect((await load(src(''))).said).toEqual(['info validation/import-visibility']);
    expect((await load(src('private '))).said).toEqual([]);
  });

  it('a nonunique feature over a unique one is reported', async () => {
    const src = (up: string) => `package P { part def T; part def A { part q : T[*]${up}; } part def B :> A { part :>> q[*] nonunique; } }`;
    const beside = async (up: string) => (await load(src(up))).said.filter((x) => x !== 'info validation/modifier-not-read'); // what `nonunique` is read for
    expect(await beside('')).toEqual(['warning validation/nonunique-over-unique']);
    expect(await beside(' nonunique')).toEqual([]);
  });

  it('an accept of a name nothing has is said, in a state and in an action (§7.17.8)', async () => {
    const sm = (d: string) => `package P { ${d} state def M { entry; then a; state a; accept Go then b; state b; } action def A { accept Go; } }`;
    expect((await load(sm(''))).said).toEqual(['info validation/trigger-not-declared', 'info validation/trigger-not-declared']);
    expect((await load(sm('item def Go;'))).said).toEqual([]);
  });

  it('a value reading an unknown name is reported; a unit, a library function and an inherited name are not', async () => {
    const v = (x: string) => load(`package P { private import SI::*; part def B { attribute k : ScalarValues::Real = 1.0; } part def V :> B { attribute e : ScalarValues::Real = ${x}; } }`);
    expect((await v('nosuch + 1')).said).toEqual(['warning validation/value-name-unresolved']);
    expect((await v('k + 1')).said).toEqual([]);
    for (const x of ['min(nosuch, 2.0)', '(k, nosuch)', 'k->collect {in y; y + nosuch}', 'nosuch#(1)', 'nosuch.a.b', 'if k > 1 ? nosuch else k']) {
      expect((await v(x)).said, x).toContain('warning validation/value-name-unresolved');
    }
    for (const x of ['min(k, 2.0)', '(k, 1.0e3)', 'k->collect {in y; y + k}', '2.0 [kg]', '1e3 + k', 'k as ScalarValues::Real']) {
      expect((await v(x)).said, x).not.toContain('warning validation/value-name-unresolved');
    }
  });

  it('a feature named by a definition nothing around is, is said; through a usage or inside a subtype it is not', async () => {
    const w = (x: string) => load(`package P { part def E; part def V { part a : E; } part def W { part v : V; part b : E; ${x} } part def V2 :> V { part b : E; connect a to b; part c :> V::a; } }`);
    expect((await w('connect V::a to b;')).said).toEqual(['info validation/feature-not-accessible']);
    expect((await w('part c :> V::a;')).said).toEqual(['info validation/feature-not-accessible']);
    expect((await w('connect v.a to b; part c :> v.a;')).said).toEqual([]);
  });

  it('the `->` transition is said to be this tool\'s notation, once a file, and Save writes the standard form', async () => {
    const src = (a: string, b: string) => `package P { state def M { entry; then x; state x; state y; ${a} ${b} } }`;
    const arrow = await load(src('transition x -> y;', 'transition y -> x;'));
    expect(arrow.said).toEqual(['info mapper/transition-arrow']);
    expect(serializeModel(arrow.m)).toContain('transition first x then y;');
    expect((await load(src('transition first x then y;', 'transition first y then x;'))).said).toEqual([]);
  });

  it('a done node, and an entry that nothing ends, are said to be beyond the grammar', async () => {
    const beyond = await load('package P { state def M { entry state off; } action def A { action q; first start then q; then z; done z; } }');
    expect(beyond.said).toEqual(['info mapper/notation-beyond-grammar', 'info mapper/notation-beyond-grammar']);
    expect((await load('package P { state def M { entry; state off; } action def A { action q; first start then q; then done; } }')).said).toEqual([]);
  });

  it('an end through a usage by `::` is said to be the chain, and binds the same feature', async () => {
    const src = (e: string) => `package P { action def F { action supply; } part def S { part t; } part sys { action fn : F { action supply2; } part s { part t; } allocate ${e}; } }`;
    const q = await load(src('fn::supply2 to s::t'));
    expect(q.said).toEqual(['info mapper/usage-path-spelling']);
    const c = await load(src('fn.supply2 to s.t'));
    expect(c.said).toEqual([]);
    const ends = (m: Model) => m.all().filter((e) => e.eClass === 'Allocation').map((a) => [...a.source!, ...a.target!].map((i) => m.qualifiedName(i)));
    expect(ends(q.m)).toEqual(ends(c.m));
  });

  it('a send of a definition is said (§7.17.7)', async () => {
    const src = (x: string) => `package P { item def Go; action def A { item g : Go; send ${x}; } }`;
    expect((await load(src('Go'))).said).toEqual(['info validation/send-payload-is-type']);
    expect((await load(src('g'))).said).toEqual([]);
  });

  it('a re-selected fixed variant is said by the general check too', async () => {
    const { text } = await load(`package P { part def E; part def V { variation part x : E { variant part a : E; variant part b : E; } }
      part c1 : V { part :>> x = x::a; } part c2 :> c1 { part :>> x = x::b; } }`);
    expect(text).toContain('a binding every c1 holds');
  });
});

describe('the standard send forms (§7.17.7)', () => {
  const load = async (src: string) => {
    const { model, report } = await loadModelText(src);
    return { m: model!, said: report.diagnostics.map((d) => `${d.severity} ${d.code}`), losses: await saveRoundTripLosses(model!) };
  };
  const sends = (m: Model) => m.all().filter((e) => e.eClass === 'SendActionUsage' && e.attrs.isLibrary !== true);

  it('`send new T(…)`, plain, named, and in place of an entry body, is one send of a T, and Save keeps it', async () => {
    const { m, said, losses } = await load(`package P { item def Go; part def C { port p; action a { send new Go() via p; action s1 send new Go() via p; }
      state def M { entry; then x; state x { entry send new Go() via p; } } } }`);
    expect(sends(m)).toHaveLength(3);
    expect(sends(m).every((e) => e.attrs.payloadNew === true)).toBe(true);
    expect(said.filter((c) => c !== 'info validation/port-direction')).toEqual([]);
    expect(losses).toEqual([]);
    expect(serializeModel(m)).toContain('action s1 send new Go() via p;');
  });

  it('a payload may be a path, what a constructor gives is said to be unread, and an unknown type is said', async () => {
    const path = await load('package P { item def R; action g { out item reading : R; } action s { part d; send g.reading; } }');
    expect(path.said).toEqual([]);
    expect(path.losses).toEqual([]);
    expect((await load('package P { item def R { attribute n : ScalarValues::Real; } action s { send new R(n = 1.0); } }')).said).toEqual(['info validation/setting-not-read']);
    expect((await load('package P { action s { send new Nope(); } }')).said).toEqual(['info validation/trigger-not-declared']);
  });

  it('as the effect of a transition it is the transition\'s own send, with nothing left to say of it', async () => {
    expect((await load('package P { item def Go; state def M { entry; then a; state a; state b; transition first a accept Go do send new Go() then b; } }'))).toMatchObject({ said: [], losses: [] });
  });
});

describe('refine over parts named as SysML names them (§7.6.6)', () => {
  const outcome = async (satisfy: string, wire: string, goal = 'z.k1.o >= 1.0 and z.k2.o >= 1.0') => {
    const m = await bound(`package T { part def Src { attribute v : ScalarValues::Real; } part def Snk { attribute s : ScalarValues::Real; attribute o : ScalarValues::Real; }
      requirement def SrcC { subject x : Src; require constraint { x.v >= 10.0 } }
      requirement def SnkC { subject y : Snk; assume constraint { y.s >= 10.0 } require constraint { y.o >= 1.0 } }
      requirement def SysC { subject z : Sys; require constraint { ${goal} } }
      part def Sys { part a : Src; part k1 : Snk; part k2 : Snk; ${wire} } ${satisfy} satisfy SysC by Sys; }`);
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('z3 is not installed');
    const r = await checkRefinement(m, { backend: z3 });
    const g = r.groups.find((x) => x.system.qualifiedName === 'T::SysC')!;
    const f = (await computeFaultTree(m, { backend: z3 })).groups.find((x) => x.top.qualifiedName === 'T::SysC')!;
    const compose = (await checkCompose(m, { backend: z3 })).rows.map((x) => x.outcome).sort();
    return { outcome: g.outcome, detail: g.detail, faults: f.outcome, sets: f.cutSets.map((c) => c.order).sort(), faultDetail: f.detail, compose };
  };
  const PARTS = 'satisfy SrcC by Sys::a; satisfy SnkC by Sys::k1; satisfy SnkC by Sys::k2;';
  const TYPES = 'satisfy SrcC by Src; satisfy SnkC by Snk;';

  it('a bind and a flow between parts are the equality the contracts read; a part left unwired is not refined', async () => {
    const wired = await outcome(PARTS, 'bind a.v = k1.s; bind a.v = k2.s;');
    expect(wired.outcome).toBe('refined');
    // Each contract is needed: the source's for both assumptions, each sink's for its own output.
    expect([wired.faults, wired.sets, wired.compose]).toEqual(['cut-sets', [1, 1, 1], ['discharged', 'discharged']]);
    expect((await outcome(PARTS, 'flow from a.v to k1.s; flow from a.v to k2.s;')).outcome).toBe('refined');
    const unwired = await outcome(PARTS, 'flow from a.v to k1.s;');
    expect([unwired.outcome, unwired.compose]).toEqual(['not-refined', ['discharged', 'open']]);
  }, 60_000);

  it('a contract stated of the type holds of each part of that type, with the wiring part by part', async () => {
    const WIRED = 'bind a.v = k1.s; bind a.v = k2.s;';
    const r = await outcome(TYPES, WIRED);
    expect([r.outcome, r.faults, r.sets]).toEqual(['refined', 'cut-sets', [1, 1, 1]]);
    // Each fault is named by the part it is of.
    expect(r.faultDetail).toContain('{SrcC}, {SnkC on k1}, {SnkC on k2}');
    // Of k1 and of k2 as if promised of each; of Snk itself, which nothing is wired to, nothing is said.
    expect(r.compose).toEqual(['discharged', 'discharged', 'undecided']);
    expect((await outcome('satisfy SrcC by Src; satisfy SnkC by Sys::k1; satisfy SnkC by Sys::k2;', WIRED)).compose).toEqual(['discharged', 'discharged']);
    // The k2 left unwired breaks it here too.
    const unwired = await outcome(TYPES, 'flow from a.v to k1.s;');
    expect([unwired.outcome, unwired.compose]).toEqual(['not-refined', ['discharged', 'open', 'undecided']]);
  }, 60_000);
});

describe('refine and fault-tree against answers computed without them', () => {
  // `scripts/gen-refinement-oracle.py`: each system's obligations put to z3 from the definition of refinement.
  const cases = JSON.parse(readFileSync('test/fixtures/verification/refinement-oracle.json', 'utf8')) as { text: string; verdict: string; cuts: 'top-open' | [number, number] }[];

  it('agree with the oracle on every case, refined and not, with cut sets of one and of two', async () => {
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('z3 is not installed');
    expect(new Set(cases.map((c) => c.verdict))).toEqual(new Set(['refined', 'not-refined']));
    for (const c of cases) {
      const m = await bound(c.text);
      const r = (await checkRefinement(m, { backend: z3 })).groups.find((x) => x.system.qualifiedName === 'G::Top')!;
      expect(r.outcome, c.text).toBe(c.verdict);
      const f = (await computeFaultTree(m, { backend: z3 })).groups.find((x) => x.top.qualifiedName === 'G::Top')!;
      const sets = f.outcome === 'top-event-open' ? 'top-open' : [1, 2].map((n) => f.cutSets.filter((x) => x.order === n).length);
      expect(sets, c.text).toEqual(c.cuts);
    }
  }, 300_000);
});

describe('refine over mixed units and nested parts, against answers computed without it', () => {
  it('has the oracle\'s answer for every case (scripts/gen-refinement-oracle-units.py)', async () => {
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('z3 is not installed');
    const cases = JSON.parse(readFileSync('test/fixtures/verification/refinement-oracle-units.json', 'utf8')) as { text: string; verdict: string; cuts: 'top-open' | [number, number] }[];
    let decided = 0;
    for (const c of cases) {
      const m = await bound(c.text);
      const r = (await checkRefinement(m, { backend: z3 })).groups.find((x) => x.system.qualifiedName === 'G::Top')!;
      // One stated of a part inside a part (`part def Box`) is decided as any other.
      decided++;
      expect(r.outcome, c.text).toBe(c.verdict);
      const f = (await computeFaultTree(m, { backend: z3 })).groups.find((x) => x.top.qualifiedName === 'G::Top')!;
      expect(f.outcome === 'top-event-open' ? 'top-open' : [1, 2].map((n) => f.cutSets.filter((x) => x.order === n).length), c.text).toEqual(c.cuts);
    }
    expect(decided).toBe(cases.length);
  }, 300_000);

  it('a flow or a connection between parts leaves their features the unit they declare', async () => {
    // The copy of `o` a flow names was a plain number, and every relation over it that writes a unit was refused.
    const { model } = await loadModelText(`package T { private import SI::*; part def A { attribute i : ISQ::LengthValue; attribute o : ISQ::LengthValue = 2000.0 [mm]; }
      part def Sys { part p : A; part q : A; flow from p.o to q.i; assert constraint c { p.o >= 1.0 [m] } assert constraint d { p.o >= 3.0 [m] } } }`);
    const said = RULES_BY_ID.get('constraint-violation')!.run(model!).map((x) => x.message);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('p.o >= 3.0 [m]');
  });

  it('a promise a gate refused is no ground for a refutation, and a refused system clause is not "no guarantee"', async () => {
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('z3 is not installed');
    const run = async (promise: string, goal: string) => {
      const m = await bound(`package T { private import SI::*; part def A { attribute i : ISQ::LengthValue; attribute o : ISQ::LengthValue; }
        requirement def C { subject x : A; require constraint { ${promise} } } requirement def D { subject y : A; require constraint { y.o <= 100.0 [m] } } requirement def Top { subject s : Sys; assume constraint { s.p.i >= 1.0 [m] } require constraint { ${goal} } }
        part def Sys { part p : A; part q : A; flow from p.o to q.i; } satisfy C by Sys::p; satisfy D by Sys::q; satisfy Top by Sys; }`);
      return (await checkRefinement(m, { backend: z3 })).groups[0]!;
    };
    // The promise that carries the design is refused, and D alone does not: the counterexample breaks what was dropped.
    const partial = await run('x.o >= max(x.i, 3.0 [m])', 's.p.o >= 2.0 [m]');
    expect(partial.outcome).toBe('inconclusive');
    expect(partial.obligations.some((o) => /a clause a gate refused/.test(o.detail))).toBe(true);
    const goal = await run('x.o >= 3.0 [m]', 's.q.o >= max(s.q.i, 1.0 [mm])');
    expect(goal.outcome).toBe('inconclusive');
    expect(goal.detail).toMatch(/a gate refused 1 clause/);
  });
});

describe('refine over a part the system may do without (§7.6.3)', () => {
  const run = async (mult: string, goal = 'z.b.o >= 1.0') => {
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('z3 is not installed');
    const m = await bound(`package T { part def N { attribute s : ScalarValues::Real; attribute o : ScalarValues::Real; }
      requirement def First { subject x : N; require constraint { x.o >= 10.0 } }
      requirement def Mid { subject y : N; assume constraint { y.s >= 10.0 } require constraint { y.o >= 5.0 } }
      requirement def End { subject w : N; assume constraint { w.s >= 5.0 } require constraint { w.o >= 1.0 } }
      requirement def SysC { subject z : Sys; require constraint { ${goal} } }
      part def Sys { part a : N; part k : N ${mult}; part b : N; flow from a.o to k.s; flow from k.o to b.s; }
      satisfy First by Sys::a; satisfy Mid by Sys::k; satisfy End by Sys::b; satisfy SysC by Sys; }`);
    const g = (await checkRefinement(m, { backend: z3 })).groups.find((x) => x.system.qualifiedName === 'T::SysC')!;
    const f = (await computeFaultTree(m, { backend: z3 })).groups.find((x) => x.top.qualifiedName === 'T::SysC')!;
    const compose = (await checkCompose(m, { backend: z3 })).rows.map((x) => `${x.contract.qualifiedName} ${x.outcome}`).sort();
    return { outcome: g.outcome, detail: g.detail, faults: f.outcome, compose };
  };

  it('a proof that stands on an optional part is withheld, and names it', async () => {
    // Without k nothing drives b, and b promises nothing: the design was called refined.
    for (const mult of ['[0..1]', '[*]', '[0..3]']) {
      const r = await run(mult);
      expect([r.outcome, r.faults], mult).toEqual(['inconclusive', 'inconclusive']);
      expect(r.detail).toContain('T::Sys::k');
      expect(r.compose, mult).toEqual(['T::End undecided', 'T::Mid discharged']); // k's own assumption is asked only of a k
    }
  }, 60_000);

  it('one the system always has decides as before, and a counterexample stands whatever the multiplicity', async () => {
    for (const mult of ['', '[1]', '[2]', '[1..3]']) expect((await run(mult)).outcome, mult).toBe('refined');
    expect((await run('[0..1]', 'z.b.o >= 9.0')).outcome).toBe('not-refined');
  }, 60_000);
});

describe('well-formedness rules against findings worked out from the declarations (scripts/gen-rules-oracle.py)', () => {
  it.each(['rules-oracle', 'rules-oracle-ports', 'rules-oracle-features', 'rules-oracle-kinds', 'rules-oracle-links', 'rules-oracle-basics', 'rules-oracle-ends'])('each rule of %s finds what it should, where it should, and nothing else', async (set) => {
    const { rules, cases } = JSON.parse(readFileSync(`test/fixtures/verification/${set}.json`, 'utf8')) as { rules: string[]; cases: { text: string; want: string[] }[] };
    const met = new Set<string>();
    for (const c of cases) {
      const model = (await loadModelText(c.text)).model!;
      const found = rules.flatMap((r) => RULES_BY_ID.get(r)!.run(model).filter((d) => d.severity !== 'info' || r === 'trigger-not-declared' || r === 'modifier-not-read' || r === 'feature-not-accessible').map((d) => `${r} ${model.qualifiedName(d.elementId!)}`.replace(/^(disjoint-sum-exceeds G::Z|specialization-cycle G)::.*/, '$1')));
      expect([...new Set(found)].sort(), c.text).toEqual(c.want);
      for (const w of c.want) met.add(w.split(' ')[0]!);
    }
    expect([...met].sort()).toEqual([...rules].sort());
  }, 120_000);

  it('a part that writes no multiplicity is one (§7.6.3), and is held to it', async () => {
    const said = async (body: string, rule: string) => RULES_BY_ID.get(rule)!.run((await loadModelText(`package G { part def D; ${body} }`)).model!).map((d) => d.message);
    expect((await said('part def H { part f : D; } part def L :> H { part g : D [0] :>> f; }', 'multiplicity-conformance'))[0]).toContain('by default (§7.6.3)');
    expect(await said('part def H { part f : D [0..*]; } part def L :> H { part g : D [0] :>> f; }', 'multiplicity-conformance')).toEqual([]);
    // Owned by a package, a usage has no such default.
    expect(await said('part f : D; part g : D [2] :> f;', 'multiplicity-conformance')).toEqual([]);
    expect(await said('part def H { part u : D; part v : D [3..4]; bind u = v; }', 'binding-conformance')).toHaveLength(1);
  });

  it('a value list, an enumerated value and a guard are held to what the declarations say', async () => {
    const said = async (body: string, rule: string) => RULES_BY_ID.get(rule)!.run((await loadModelText(`package G { ${body} }`)).model!).map((d) => d.message);
    expect(await said('part def H { attribute v : ScalarValues::Real = (1.0, 2.0); }', 'value-multiplicity-mismatch')).toHaveLength(1);
    // One vector quantity, and a metadata body's feature, which is its definition's.
    expect(await said('part def H { attribute v : ISQ::CartesianPosition3dVector = (1.0, 2.0, 3.0) [SI::m]; }', 'value-multiplicity-mismatch')).toEqual([]);
    expect(await said('metadata def K { attribute k : ScalarValues::Real [1..*]; } part def H { @K { k = (1.0, 2.0); } }', 'value-multiplicity-mismatch')).toEqual([]);
    // A literal of another enumeration is not one of this one's because the two share a name.
    expect(await said('enum def E { enum g; } enum def F { enum g; } part def H { attribute e : E = F::g; }', 'enum-value-not-member')).toHaveLength(1);
    const guard = (g: string) => said(`state def S { attribute n : ScalarValues::Integer = 1; attribute b : ScalarValues::Boolean = true; attribute u; entry; then p; state p; state q; transition first p if ${g} then q; }`, 'guard-not-boolean');
    for (const g of ['n', 'n + 1', 'b and n', 'not n']) expect(await guard(g), g).toHaveLength(1);
    for (const g of ['b', 'n > 0', 'not b', 'u']) expect(await guard(g), g).toEqual([]); // u is untyped: not known
  });

  it('an alias of a library type types what it is written on, as the type itself does', async () => {
    const { model, report } = await loadModelText('package G { alias Torque for ISQ::TorqueValue; action def A { in t : Torque; } package U { public import G::*; action def B { out u : Torque; } } }');
    expect(report.diagnostics.filter((d) => d.severity === 'error' || String(d.code).startsWith('ref/'))).toEqual([]);
    for (const name of ['t', 'u']) {
      const f = model!.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true)!;
      const types = model!.relationshipsFrom(f.id).filter((r) => r.eClass === 'FeatureTyping').map((r) => model!.get(r.target![0]!)!.declaredName);
      expect(types, name).toEqual(['TorqueValue']);
    }
    expect(serializeUserModelSignals(model!).text).toContain('alias Torque for');
  });

  it('a flow without `from`, a named allocation, and the bodies of successions and control nodes are read and kept (§8.2.2.15-17)', async () => {
    const said = async (body: string) => {
      const { model, report } = await loadModelText(`package P { item def T; action def A { in i : T; out o : T; } action def M { action a : A; action b : A; ${body} } }`);
      expect(report.diagnostics.filter((d) => d.severity !== 'info'), body).toEqual([]);
      expect(await saveRoundTripLosses(model!), body).toEqual([]);
      return serializeUserModelSignals(model!).text.replace(/\s+/g, ' ');
    };
    expect(await said('flow a.o to b.i { doc /* n */ }')).toContain('flow from a.o to b.i { doc /* n */ }');
    expect(await said('message a to b;')).toContain('message from a to b;');
    expect(await said('allocation z allocate a to b { doc /* n */ }')).toContain('allocation z allocate a to b { doc /* n */ }');
    expect(await said('first start then c { /* n */ } merge c { /* m */ } first c then a;')).toMatch(/first start then c \{ \/\* n \*\/ \} merge c \{ \/\* m \*\/ \}/);
  });

  /** The successions of the action `M`: `source>target[guard]`, an unnamed step as `#n`. */
  const successionsOf = (m: Model): string[] => {
    const M = m.all().find((e) => e.declaredName === 'M' && e.attrs.isLibrary !== true)!;
    const steps = m.children(M.id).filter((c) => typeof c.attrs.actionEnd !== 'string' && (c.eClass.endsWith('Node') || c.eClass.endsWith('ActionUsage')));
    const nm = (id: string | undefined): string => { const e = m.get(id ?? ''); return String(e?.attrs.actionEnd ?? e?.declaredName ?? `#${steps.findIndex((x) => x.id === id)}`); };
    return m.children(M.id).filter((c) => c.eClass === 'Succession' || c.eClass === 'TransitionUsage').map((e) => `${nm(e.source?.[0])}>${nm(e.target?.[0])}${e.attrs.guard ? `[${String(e.attrs.guard)}]` : ''}`).sort();
  };

  it('a `then` leads from the nearest action before it: random bodies against §7.17.4 worked out apart (scripts/gen-then-oracle.py)', async () => {
    const { cases } = JSON.parse(readFileSync('test/fixtures/verification/then-oracle.json', 'utf8')) as { cases: { text: string; none: boolean; edges: string[] }[] };
    let read = 0;
    for (const c of cases) {
      const { model, report } = await loadModelText(c.text, { library: 'none' });
      const refused = report.diagnostics.some((d) => d.severity === 'error');
      expect(refused, c.text).toBe(c.none);
      if (refused) continue;
      read++;
      expect(successionsOf(model!), c.text).toEqual(c.edges);
      const back = await loadModelText(serializeUserModelSignals(model!).text, { library: 'none' });
      expect(successionsOf(back.model!), c.text).toEqual(c.edges);
    }
    expect(read).toBeGreaterThan(40);
  }, 60_000);

  it('a run takes the guarded steps of an action, and one it cannot decide is not complete (scripts/gen-action-run-oracle.py)', async () => {
    const { cases } = JSON.parse(readFileSync('test/fixtures/verification/action-run-oracle.json', 'utf8')) as { cases: { text: string; stuck: boolean; steps: string[] }[] };
    for (const c of cases) {
      const m = (await loadModelText(c.text, { library: 'none' })).model!;
      const r = runActionFlow(m, m.all().find((e) => e.declaredName === 'M')!.id);
      expect(r.complete, c.text).toBe(!c.stuck);
      if (c.stuck) expect(r.unread?.length, c.text).toBeGreaterThan(0);
      else expect(r.steps.filter((s) => s.kind === 'ActionUsage').map((s) => s.name).sort(), c.text).toEqual(c.steps);
    }
  }, 60_000);

  it('a `succession flow` is a flow and an order (§7.16.1): a run follows it, a state machine refuses it, and elsewhere the order is said unread', async () => {
    const lib = 'item def I; action def A { in item i : I; out item o : I; }';
    // Chains over every declaration order: the run is the chain's order, whatever stands first in the text.
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const { model, report } = await loadModelText(`package P { ${lib} action M { ${order.map((i) => `action s${i} : A;`).join(' ')} succession flow s0.o to s1.i; succession flow f of I from s1.o to s2.i; } }`);
      expect(report.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
      expect(await saveRoundTripLosses(model!)).toEqual([]);
      const r = executionReport(model!).actionFlows[0]!;
      expect(r.steps.filter((s) => s.kind === 'ActionUsage').map((s) => s.name)).toEqual(['s0', 's1', 's2']);
      expect(r.complete).toBe(true);
    }
    const codes = async (w: string) => (await loadModelText(`package P { ${lib} ${w} }`)).report.diagnostics.map((d) => d.code ?? d.ruleId);
    expect(await codes('state M { state s; state t; first start then s; transition first s then t; succession flow s.o to t.i; }')).toContain('mapper/state-form-unread');
    expect(await codes('part def Q { out item o : I; in item i : I; } part q1 : Q; part q2 : Q; succession flow q1.o to q2.i;')).toContain('validation/setting-not-read');
    // It is checked as the flow it is.
    expect(await codes('part def Q { out item o : I; } part q1 : Q; part q2 : Q; succession flow q1.o to q2.o;')).toContain('validation/flow-end-compatibility');
  });

  it('a feature written by a path keeps the path: which `b` its `f` is taken from (§7.13.2)', async () => {
    const saved = async (w: string) => {
      const { model } = await loadModelText(`package P { part def F { port q; } part def B { part f : F; port r; } part def C { part b : B; part b2 : B; ${w} } }`);
      expect(await saveRoundTripLosses(model!), w).toEqual([]);
      return serializeUserModelSignals(model!).text;
    };
    expect(await saved('part c ::> b2.f;')).toContain('part c ::> b2.f;');
    // A connection leaves a copy of `f` on `b`; the path still says the same.
    expect(await saved('connect b.f.q to b2.r; part c :> b.f;')).toContain('part c :> b.f;');
  });

  it('the list form of `connect` takes tags, named ends and multiplicities (§8.2.2.13)', async () => {
    for (const w of ['#m connect (a, b, c);', '#m connect (x ::> a, y ::> b, z ::> c);', 'connect ([1] a, [0..1] b, c);', 'connect (a, b);', 'connection def D { end #derive x : B; end y : B; }']) {
      const { model, report } = await loadModelText(`package P { metadata def m; metadata def derive; part def B; part a : B; part b : B; part c : B; ${w} }`);
      expect(report.diagnostics.filter((d) => d.severity === 'error'), w).toEqual([]);
      expect(await saveRoundTripLosses(model!), w).toEqual([]);
      if (w.startsWith('#m')) expect(serializeUserModelSignals(model!).text, w).toMatch(/#m .*connect \(/);
    }
  });

  it('`--require-clauses` keeps a requirement of prose alone from being forgiven, and forgives what the flag forgave otherwise', async () => {
    const run = async (req: string, o: object) => {
      const m = (await loadModelText(`package P { part def D { attribute m : ScalarValues::Real = 1.0; } ${req} }`)).model!;
      return (await verifyModel(m, { engine: 'literal', ...o })).exitCode;
    };
    const prose = 'requirement r { doc /* The drone shall be light. */ subject d : D; }';
    const outside = 'requirement r { subject d : D; require constraint { d.m % 2.0 == 1.0 } }';
    const broken = 'requirement r { subject d : D; require constraint { d.m > 2.0 } }';
    expect(await run(prose, {})).toBe(2);
    expect(await run(prose, { requireClauses: true })).toBe(2);
    expect(await run(prose, { allowInconclusive: true })).toBe(0); // the documented contract, unchanged
    expect(await run(prose, { allowInconclusive: true, requireClauses: true })).toBe(2);
    expect(await run(outside, { allowInconclusive: true, requireClauses: true })).toBe(await run(outside, { allowInconclusive: true }));
    expect(await run(broken, { allowInconclusive: true, requireClauses: true })).toBe(1);
  });

  it('connections, multiplicities, ports and sends are judged as worked out apart, each with its severity (scripts/gen-rules-oracle.py shape)', async () => {
    const { rules, cases } = JSON.parse(readFileSync('test/fixtures/verification/rules-oracle-shape.json', 'utf8')) as { rules: string[]; cases: { text: string; want: string[] }[] };
    for (const c of cases) {
      const m = (await loadModelText(c.text)).model!;
      const got = new Set(rules.flatMap((r) => RULES_BY_ID.get(r)!.run(m).map((d) => `${r} ${d.severity} ${m.qualifiedName(d.elementId!)}`)));
      expect([...got].sort(), c.text).toEqual(c.want);
    }
  }, 60_000);

  it('a clause read back in words says one thing: no two that differ read alike', () => {
    let seed = 11;
    const rnd = (n: number): number => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
    const draw = (d: number): string => {
      const k = d === 0 ? 0 : rnd(6);
      if (k === 0) return ['a', 'b', 'c', 'x < 1', 'x > 2'][rnd(5)]!;
      return k === 1 ? `not (${draw(d - 1)})` : `(${draw(d - 1)}) ${['and', 'or', 'implies', 'xor'][k - 2]} (${draw(d - 1)})`;
    };
    type V = Record<string, boolean | number>;
    const at = (n: ExprNode, v: V): boolean | number => {
      if (n.kind === 'num') return n.value;
      if (n.kind === 'ref') return v[n.path.join('.')]!;
      if (n.kind === 'unary') return !at(n.operand, v);
      if (n.kind !== 'binary') throw new Error(n.kind);
      const [l, r] = [at(n.left, v), at(n.right, v)];
      return { and: l && r, or: l || r, xor: l !== r, implies: !l || r, '<': l < r, '>': l > r }[n.op as 'and']!;
    };
    const points: V[] = [true, false].flatMap((a) => [true, false].flatMap((b) => [true, false].flatMap((c) => [0, 1.5, 3].map((x) => ({ a, b, c, x })))));
    const said = new Map<string, string>();
    for (let i = 0; i < 5000; i++) {
      const node = parseExpr(draw(3));
      const words = backTranslate(node, new Map());
      const truth = points.map((v) => (at(node, v) ? 1 : 0)).join('');
      expect(said.get(words) ?? truth, words).toBe(truth);
      said.set(words, truth);
    }
    expect(said.size).toBeGreaterThan(1000);
    expect(backTranslate(parseExpr('(a or b) and c'), new Map())).not.toBe(backTranslate(parseExpr('a or (b and c)'), new Map()));
  });

  it('a requirement keeps every `doc` it has, and its first is what it says', async () => {
    const { model: m } = await loadModelText('package P { requirement r { doc /* one */ doc /* two */ doc n /* three */ comment /* four */ } }');
    const out = serializeUserModelSignals(m!).text;
    for (const t of ['one', 'two', 'n /* three', 'four']) expect(out).toContain(t);
    expect(requirementStatement(m!, m!.all().find((e) => e.declaredName === 'r')!.id).trim()).toBe('one');
    expect(await saveRoundTripLosses(m!)).toEqual([]);
  });

  it('a text over inherited clauses alone is named as not judged, and fails under `--require-clauses`', async () => {
    const m = (await loadModelText(`package P { part def D { attribute m : ScalarValues::Real = 19.5; }
      requirement def Base { doc /* no more than 30 */ subject d : D; require constraint { d.m <= 30.0 } }
      requirement def Tight :> Base { doc /* no more than 15 */ } requirement plain : Base; }`)).model!;
    const lax = await verifyModel(m, { engine: 'literal' });
    expect(lax.exitCode).toBe(0);
    expect(lax.ownTextOnly?.map((o) => [o.requirement.qualifiedName, o.clausesFrom.map((c) => c.qualifiedName)])).toEqual([['P::Tight', ['P::Base']]]);
    expect((await verifyModel(m, { engine: 'literal', requireClauses: true })).exitCode).toBe(2);
  });

  it('exchanges, functional ports, crossed ends and typed flows are judged as worked out apart (scripts/gen-exchange-oracle.py)', async () => {
    const { cases } = JSON.parse(readFileSync('test/fixtures/verification/exchange-oracle.json', 'utf8')) as { cases: { text: string; want: string[]; wrong: string[]; right: string[] }[] };
    const at = (m: Model, r: string) => RULES_BY_ID.get(r)!.run(m).map((d) => m.qualifiedName(d.elementId!).replace(/^G::/, ''));
    for (const c of cases) {
      const m = (await loadModelText(c.text)).model!;
      const got = ['exchange-allocation', 'exchange-unallocated', 'function-port-allocation', 'cross-subsetting-crossed-feature']
        .flatMap((r) => at(m, r).map((q) => `${r} ${q.replace(/^z(\d)_\d$/, 'w$1')}`));
      expect([...new Set(got)].sort(), c.text).toEqual(c.want);
      const judged = at(m, 'flow-definition-conformance');
      for (const f of c.right) expect(judged, c.text).not.toContain(f);
      for (const f of c.wrong) expect([...judged, ...at(m, 'flow-definition-unread')], c.text).toContain(f);
    }
  }, 60_000);

  it('a relation written by a path keeps which usage it names: the feature is its definition\'s, shared by all', async () => {
    const G = 'item def E; part def F { attribute m : ScalarValues::Real = 1.0; } part def B { part f : F; action act; state sm; } part b1 : B; part b2 : B; action def AA { action k; } state def SS { state k; } requirement def Q { requirement q; } requirement s : Q; requirement r { subject z : F; }';
    for (const w of [
      'dependency from b1.f to b2.f;', 'verify r by b2.f;', 'refine r by b2.f;', 'satisfy r by b2.f;', 'trace r to b2.f;', 'derive r from s.q;', 'allocate b1.f to b2.f;', 'alias z for b2.f;',
      'action M { action x : AA; action y : AA; first x.k then y.k; }', 'state S { state p : SS; state q : SS; transition first p.k accept E then q.k; }',
      'part u { perform b2.act; }', 'part u { exhibit b2.sm; }',
    ]) {
      const { model, report } = await loadModelText(`package G { ${G} ${w} }`);
      expect(report.diagnostics.filter((d) => d.severity === 'error'), w).toEqual([]);
      const out = serializeUserModelSignals(model!).text;
      for (const path of w.match(/\b(?:b\d\.\w+|s\.q|[xypq]\.k)\b/g)!) expect(out, w).toContain(path);
      expect(await saveRoundTripLosses(model!), w).toEqual([]);
    }
  });

  it('a state typed by, or subsetting, one with transitions or effects is not walked as an empty one (§7.18.1)', async () => {
    const claim = async (b: string, beside: string) => {
      const m = (await loadModelText(`package G { item def E; item def F; part def H { attribute n : ScalarValues::Integer = 0; state M { first start then a; state a; ${b} state c; transition first a accept E then b; transition first b accept F if n > 3 then c; } ${beside} } }`)).model!;
      const p = behaviourReport(m, { machineId: m.all().find((e) => e.declaredName === 'M')!.id, pattern: 'pattern=absence, scope=globally, p=state c' }).properties[0]!;
      return p.claim;
    };
    const inner = 'first start then x; state x; state y; transition first x accept E do assign n := 5 then y;';
    expect(await claim(`state b { ${inner} }`, '')).toBe('fail'); // written in place: c is reached
    expect(await claim('state b : BD;', `state def BD { ${inner} }`)).toBe('inconclusive'); // was `pass`, "exhaustive"
    expect(await claim('state b : BD;', `state def BB { ${inner} } state def BD :> BB;`)).toBe('inconclusive');
    expect(await claim('state b : BD;', 'state def BD { entry assign n := 5; }')).toBe('inconclusive');
    expect(await claim('state b :> bb;', 'state bb { entry assign n := 5; }')).toBe('inconclusive');
    expect(await claim('state b : BD;', 'state def BD { state x; state y; }')).toBe('pass'); // nothing inherited moves it
    // Nothing leaves `k`, and its states move: it was called stuck at once.
    expect(await claim('state b; state k : BD;', 'state def BD { state x; state y; transition first x accept E then y; }')).toBe('inconclusive');
  });

  it('a run performs what a step is of, a body where its step stands, and names what nothing leads to', async () => {
    const run = async (w: string) => {
      const f = executionReport((await loadModelText(`package G { ${w} }`)).model!).actionFlows.find((x) => x.action.declaredName === 'M')!;
      return { steps: f.steps.filter((s) => s.event === undefined).map((s) => s.name || s.kind), complete: f.complete, unread: f.unread ?? [], store: f.valueStore };
    };
    expect((await run('action def G2 { action x; action y; first y then x; } action M { action a : G2; first start then a; }')).steps).toEqual(['InitialNode', 'a', 'y', 'x']);
    expect((await run('action M { attribute n : ScalarValues::Integer = 0; action a { assign n := 5; } action b { assign n := 7; } first b then a; }')).store.n).toBe(5);
    const taken = await run('action M { attribute n : ScalarValues::Integer = 0; first start; then action a { assign n := 5; } then decide d; if n > 3 then x; else y; action x; action y; }');
    expect(taken.steps).toContain('x');
    const loose = await run('action M { action a; action loose; first start then a; }');
    expect([loose.complete, loose.unread[0]]).toEqual([false, expect.stringContaining('loose: nothing in the text leads to it')]);
    const free = await run('action M { attribute n : ScalarValues::Integer = 0; assign n := 1; assign n := 2; }');
    expect([free.complete, free.unread[0]]).toEqual([false, expect.stringContaining('nothing in the text puts one before the other')]);
    // One value per name: the called one's `n` is not the caller's.
    expect((await run('action def G3 { attribute n : ScalarValues::Integer = 1; assign n := 9; } action M { attribute n : ScalarValues::Integer = 0; action a : G3; first start then a; }')).complete).toBe(false);
  });

  it('a run that cannot follow an order the action states is not complete', async () => {
    const run = async (w: string) => executionReport((await loadModelText(`package G { ${w} }`)).model!).actionFlows.find((f) => f.action.declaredName === 'M')!;
    const apart = await run('action def AA { action k; } action M { action y : AA; action x : AA; first x.k then y.k; }');
    expect(apart.complete).toBe(false);
    expect(apart.unread?.[0]).toContain('from x.k to y.k');
    expect((await run('action M { action y; action x; first x then y; }')).complete).toBe(true);
  });

  it('a send as the effect of a transition is walked past, saved, and read by the interface checks (§7.18.3)', async () => {
    const sys = (sends: string) => `package G { item def Go; item def Halt; port def Q { out item go : Go; out item halt : Halt; } part def A { port p : Q; exhibit state S { first start then a; state a; state b; transition first a do send new ${sends}() via p then b; } } part def B { port q : ~Q; exhibit state R { first start then x; state x; state y; transition first x accept Go via q then y; } } part a : A; part b : B; interface l connect a.p to b.q; }`;
    const pair = async (sends: string) => {
      const { model, report } = await loadModelText(sys(sends));
      expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(await saveRoundTripLosses(model!)).toEqual([]);
      return interfacesReport(model!, {}).pairs[0]!.kind;
    };
    expect(await pair('Go')).toBe('compatible');
    expect(await pair('Halt')).toBe('incompatible'); // nothing accepts it
    for (const effect of ['do send new T(3) via p to q', 'do send v via p']) for (const form of [`transition first a accept E ${effect} then b;`, `accept E ${effect} then b;`]) {
      const { model } = await loadModelText(`package G { item def E; item def T { attribute n : ScalarValues::Integer; } port def Q { out item t : T; } part q; part def H { item v : T; port p : Q; state M { first start then a; state a; ${form} state b; } } }`);
      expect(await saveRoundTripLosses(model!), form).toEqual([]);
      const machineId = model!.all().find((e) => e.declaredName === 'M')!.id;
      expect(behaviourReport(model!, { machineId, pattern: 'pattern=absence, scope=globally, p=state b' }).properties[0]!.claim, form).toBe('fail');
    }
  });

  it('an end takes a user-defined keyword (§7.27.4) and is judged as any end', async () => {
    for (const w of ['connection def C { end #cause x : B; end #cause y : B; }', 'connection c { end #cause ::> a; end ::> b; }', 'connection def C { end part x : B; end [0..1] #cause part y : B; }']) {
      const { model, report } = await loadModelText(`package P { metadata def cause; part def B; part a : B; part b : B; ${w} }`);
      expect(report.diagnostics.filter((d) => d.severity !== 'info'), w).toEqual([]);
      expect(await saveRoundTripLosses(model!), w).toEqual([]);
    }
    const bad = (await loadModelText('package P { metadata def cause; part def B; part a : B; connection c { end #cause ::> a; end #cause ::> B; } }')).model!;
    expect(RULES_BY_ID.get('connector-end-not-feature')!.run(bad)).toHaveLength(1);
  });

  it('the longer form of a guarded succession runs too, and the report of a run says why it stopped', async () => {
    const run = async (c: string) => {
      const m = (await loadModelText(`package P { action M { attribute c : ScalarValues::Boolean${c}; decide d; action a; action b; first start then d; transition first d if c then a; transition first d if not c then b; } }`)).model!;
      const report = executionReport(m);
      expect(report.stateMachines).toEqual([]); // an action, not a machine of no states
      return report.actionFlows[0]!;
    };
    expect((await run(' = true')).steps.map((s) => s.name)).toContain('a');
    expect((await run(' = false')).steps.map((s) => s.name)).toContain('b');
    const unknown = await run('');
    expect(unknown.complete).toBe(false);
    expect(unknown.unread?.[0]).toContain('did not evaluate to true or false');
  });

  it('the example of §7.17.4 reads as the standard says, and a changed order is named at each place', async () => {
    const load = async (body: string) => loadModelText(`package P { action def M { ${body} } }`, { library: 'none' });
    const spec = (await load("first start; then merge 'loop'; then action initialize; then action monitor; then action finalize; then 'loop';")).model!;
    expect(successionsOf(spec)).toEqual(['finalize>loop', 'initialize>monitor', 'loop>initialize', 'monitor>finalize', 'start>loop'].sort());
    expect(await saveRoundTripLosses(spec)).toEqual([]);
    const forked = await load('action z; action a; action b; fork f; first z then f; then a; then b;');
    expect(successionsOf(forked.model!)).toEqual(['f>a', 'f>b', 'z>f']);
    expect(forked.report.diagnostics.filter((d) => d.code === 'mapper/then-source').map((d) => /Earlier versions of this tool read it from `(\w+)`/.exec(d.message)?.[1])).toEqual(['a']);
    // Straight after its own declaration, the source is the step itself: valid, and said.
    const itself = await load('action takeoff; action survey; then survey;');
    expect(successionsOf(itself.model!)).toEqual(['survey>survey']);
    expect(itself.report.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code)).toEqual(['mapper/then-itself']);
    // Nothing written above: the source is not guessed.
    const none = await load('first start then a; then b; action a; action b;');
    expect(none.report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code)).toEqual(['parse/dangling-then']);
  });

  it('`connect` takes multiplicities, named ends, a prefix and a body, as `connection … connect` does (§8.2.2.13)', async () => {
    for (const w of ['connect [0..1] a to [1] b;', 'connect x ::> a to y ::> b;', '#m connect a to b;', 'connect a to b { doc /* n */ }', 'connect a to b;']) {
      const { model, report } = await loadModelText(`package P { part def A; metadata def m; part def M { part a : A; part b : A; ${w} } }`);
      expect(report.diagnostics.filter((d) => d.severity !== 'info'), w).toEqual([]);
      const c = model!.all().find((e) => e.eClass === 'ConnectionUsage' && e.attrs.isLibrary !== true)!;
      expect([...(c.source ?? []), ...(c.target ?? [])].map((id) => model!.get(id)!.declaredName), w).toEqual(['a', 'b']);
      expect(await saveRoundTripLosses(model!), w).toEqual([]);
    }
  });

  it('a variant that names a part declared elsewhere redefines that part\'s features (§7.6.7)', async () => {
    const said = async (q: string) => (await loadModelText(`package P { part def V; part engine : V { port q; } part six :> engine; variation part def W :> V { variant six { port :>> ${q}; } } }`)).model!;
    const of = (m: Awaited<ReturnType<typeof said>>) => [...RULES_BY_ID.get('redefinition-not-inherited')!.run(m), ...RULES_BY_ID.get('unresolved-type-ref')!.run(m)].map((d) => d.ruleId);
    expect(of(await said('q'))).toEqual([]);
    expect(of(await said('nosuch'))).toEqual(['unresolved-type-ref']);
  });

  it('a notation this tool does not read is refused by its name and a reason, not by the token the parser met', async () => {
    const said = async (body: string) => (await loadModelText(`package P { part def B; metadata def m; ${body} }`, { library: 'none' })).report.diagnostics.filter((d) => d.code === 'mapper/notation-not-read').map((d) => [d.severity, d.found]);
    expect(await said('action M { action a; first start; }')).toEqual([]); // orders nothing: legal, and said (kept-as-written)
    expect(await said('action M { action a; first start; then a; then merge x; then fork; }')).toEqual([]);
    expect(await said('connection def C { end #m x : B; end y : B; }')).toEqual([]); // read
    expect(await said('requirement r { subject s : B [1..*] = all c; }')).toEqual([]); // kept, and said
    const kept = async (body: string) => (await loadModelText(`package P { part def B; ${body} }`, { library: 'none' })).report.diagnostics.filter((d) => d.code === 'mapper/kept-as-written').map((d) => [d.severity, d.found]);
    expect(await kept('action M { action a; first start; }')).toEqual([['info', 'first start;']]);
    expect(await kept('requirement r { subject s : B [1..*] = all c; }')).toEqual([['info', '= all']]);
    expect(await kept('allocation def L { end part a : B; end part b : B; }')).toEqual([['info', 'allocation def']]);
    expect(await kept('part x; view v { expose x::**; } package Q { filter @m; private import P::*[@m]; }')).toEqual([['info', 'expose'], ['info', 'filter'], ['info', 'import filter']]);
    // Not in a comment, a note or a string, and not a succession that names both ends.
    expect(await said('// first start; then merge x;\n doc /* end #m x */ action M { action a; action b; first a then b; attribute s = "then fork"; }')).toEqual([]);
  });

  it('a plain transition out of the entry action says where a state opens, as the succession does (§7.18.2)', async () => {
    const claim = async (start: string) => {
      const { model, report } = await loadModelText(`package P { item def E; state def M { attribute c : ScalarValues::Boolean; ${start} state on; state off; transition first on accept E then off; } }`);
      expect(report.diagnostics.filter((d) => d.severity === 'error'), start).toEqual([]);
      expect(await saveRoundTripLosses(model!), start).toEqual([]);
      return behaviourReport(model!, { machineId: model!.all().find((e) => e.declaredName === 'M')!.id, pattern: 'pattern=absence, scope=globally, p=state on' }).properties[0].claim;
    };
    for (const n of ['ini', 'initial']) for (const s of [`transition ${n} then off;`, `transition first ${n} then off;`, `first ${n} then off;`, 'then off;'])
      expect(await claim(`entry action ${n}; ${s}`), s).toBe('pass');
    // The state it opens in decides: the other one is not off.
    expect(await claim('entry action initial; transition initial then on;')).toBe('fail');
    // With a trigger, a guard or an effect it may not be taken, or does more: no start is guessed.
    for (const s of ['accept E', 'if c', 'do action z']) expect(await claim(`entry action ini; transition first ini ${s} then off;`), s).toBe('inconclusive');
  });

  it('an action with guarded successions is not walked as a state machine of no states', async () => {
    const machines = async (t: string) => stateMachinesIn((await loadModelText(`package P { ${t} }`)).model!).map((e) => e.declaredName);
    expect(await machines('action A { attribute c : ScalarValues::Boolean; decide d; action a; transition first d if c then a; }')).toEqual([]);
    expect(await machines('item def E; state def S { state a; state b; transition first a accept E then b; }')).toEqual(['S']);
    expect(await machines('item def E; action A { state s { state a; state b; transition first a accept E then b; } }')).toEqual(['s']);
  });

  it('where the parser stops inside a notation it does not know, the notation is named; a text that is read never is', async () => {
    const said = async (body: string) => (await loadModelText(`package P { part def B; metadata def m; attribute def Sig; ${body} }`)).report.diagnostics.filter((d) => d.code === 'mapper/notation-not-read').map((d) => /\((?:SysML v2 )?(§[\d.]+)\)/.exec(d.message)?.[1]);
    for (const read of ['individual def x;', 'filter @m;', 'enum def E :> ScalarValues::Real { = 60.0; }']) expect(await said(read), read).toEqual([]);
    expect(await said('action M { action a; public then a; }')).toEqual(['§7.17.4']);
    expect(await said('action M { action a; action b; decide d; if true then a; else b; }')).toEqual([]); // read
    expect(await said('part p : B; state def S { state a; state b; transition T first a accept s : Sig do send s to p then b; }')).toEqual([]); // read
    // The forms the messages recommend are read, and name nothing.
    for (const ok of ['individual part def x;', 'enum def E :> ScalarValues::Real { enum small = 60.0; }', 'comment locale "en_US" /* n */', 'action M { attribute c : ScalarValues::Boolean; decide d; action a; transition first d if c then a; }', 'part a; part b; allocate a to b;', 'private import ScalarValues::*;', 'action M { action a; action b; merge m; first a then m; }'])  {
      expect(await said(ok), ok).toEqual([]);
      expect((await loadModelText(`package P { ${ok} }`)).report.diagnostics.filter((d) => d.severity === 'error'), ok).toEqual([]);
    }
  });

  it('every end of a connection is judged, not the first two, and so is a path that starts at a definition', async () => {
    const said = async (w: string) => { const m = (await loadModelText(`package G { item def It; part def T { out item o : It; in item i : It; } part def V { part a : T; } part x : T; part y : T; part v : V; ${w} }`)).model!; return ['connector-end-not-feature', 'feature-not-accessible'].flatMap((r) => RULES_BY_ID.get(r)!.run(m).map((d) => d.ruleId)); };
    expect(await said('connect (x, y, T);')).toEqual(['connector-end-not-feature']);
    expect(await said('connect (x, y, V::a);')).toEqual(['feature-not-accessible']);
    expect(await said('flow from V::a.o to y.i;')).toEqual(['feature-not-accessible']);
    expect(await said('connect (x, y, v.a); flow from v.a.o to y.i;')).toEqual([]);
    expect(await said('part w : V { connect (V::a, x, y); }')).toEqual([]);
  });

  it('a path that ends in an alias reaches what it stands for, in each usage of its own', async () => {
    const ends = async (w: string) => {
      const { model: m, report } = await loadModelText(`package G { port def PD { out attribute z : ScalarValues::Real; } part def P1 { port q : ~PD; part n { port d : PD; } alias pq for q; alias nd for n::d; } part p1 : P1; part p2 : P1; ${w} }`);
      expect(report.diagnostics.filter((d) => d.severity === 'error'), w).toEqual([]);
      expect(await saveRoundTripLosses(m!), w).toEqual([]);
      const c = m!.all().find((e) => e.eClass === 'ConnectionUsage' && e.attrs.isLibrary !== true)!;
      return [...(c.source ?? []), ...(c.target ?? [])].map((id) => m!.qualifiedName(id));
    };
    expect(await ends('connect p1.pq to p2.nd;')).toEqual(['G::p1::q', 'G::p2::n::d']);
    expect(await ends('connect p2.pq to p1.nd;')).toEqual(['G::p2::q', 'G::p1::n::d']);
    // Aliases of each other stand for nothing.
    expect((await loadModelText('package G { part p { alias a for b; alias b for a; } part r; connect p.a to r; }')).report.diagnostics.some((d) => d.severity === 'error')).toBe(true);
  });

  it('`individual x : I;` is an individual occurrence (§7.9.4), and a type under an individual is one instance too', async () => {
    const said = async (w: string) => RULES_BY_ID.get('individual-conformance')!.run((await loadModelText(`package G { part def T; individual part def I; part def J :> I; ${w} }`)).model!).length;
    expect(await said('individual x : I;')).toBe(0);
    expect(await said('individual x : T;')).toBe(1);
    expect(await said('part x [2] : J;')).toBe(1);
    expect(await said('part x [0..1] : J;')).toBe(0);
  });

  it('a binding and a succession take a declaration before their ends, and keep it (§8.2.2.13)', async () => {
    const { model, report } = await loadModelText('package G { part def D; connection def B { end part a; end part b; } occurrence def S; part def H { part u : D; part v : D; binding w : B bind u = v; succession s : S first u then v; } }');
    expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeUserModelSignals(model!).text;
    expect(text).toContain('binding w : B bind u = v;');
    expect(text).toContain('succession s : S first u then v;');
  });
});

describe('check-behaviour against answers computed without it', () => {
  const read = <T>(name: string): T => JSON.parse(readFileSync(`test/fixtures/verification/${name}.json`, 'utf8')) as T;

  it('every pattern and scope it decides has the answer of an LTL model checker (scripts/gen-behaviour-oracle.py)', async () => {
    type Prop = { spec: string; pattern: string; truth: boolean; opens: boolean };
    const decided = new Map<string, number>();
    for (const c of read<{ text: string; props: Prop[] }[]>('behaviour-oracle')) {
      const m = await bound(c.text);
      const machineId = m.all().find((e) => m.qualifiedName(e.id) === 'G::M')!.id;
      for (const p of c.props) {
        const claim = behaviourReport(m, { machineId, pattern: p.spec }).properties[0]!.claim;
        if (claim === 'inconclusive') continue; // refused, with its reason
        const word = p.pattern === 'cover' ? (p.truth ? 'covered' : 'not-covered') : p.truth ? 'pass' : 'fail';
        // A property nothing puts to the test is true, and said to be vacuous.
        const vacuous = claim === 'vacuous' && p.truth && (!p.opens || p.pattern === 'precedence' || p.pattern === 'response');
        if (!vacuous) expect(claim, `${p.spec}\n${c.text}`).toBe(word);
        decided.set(p.pattern, (decided.get(p.pattern) ?? 0) + 1);
      }
    }
    expect([...decided.keys()].sort()).toEqual(['absence', 'bounded-existence', 'cover', 'existence', 'precedence', 'recovery', 'response', 'universality']);
  }, 300_000);

  it('a state opens where `first start then` leads, and a nested start is its own state\'s (§7.18.2)', async () => {
    // The start written inside `c` was taken for the machine's own, which then opened at the first state declared.
    const run = async (start: string) => {
      const m = await bound(`package G { item def E; state def M { ${start} state a; state b; state c { first start then y; state x; state y; } transition first b accept E then c; } }`);
      const machineId = m.all().find((e) => m.qualifiedName(e.id) === 'G::M')!.id;
      const claim = (p: string) => behaviourReport(m, { machineId, pattern: `pattern=cover, scope=globally, p=state ${p}` }).properties[0]!.claim;
      return [claim('a'), claim('b'), claim('x'), claim('y')];
    };
    const opensAtB = ['not-covered', 'covered', 'not-covered', 'covered'];
    expect(await run('first start then b;')).toEqual(opensAtB);
    expect(await run('entry; then b;')).toEqual(opensAtB);
    expect(new Set(await run('first start then b; first start then a;'))).toEqual(new Set(['inconclusive'])); // two starts: none is guessed
  });

  it('two dwells of one length in a composite and its substate are two dwells (§7.18.3)', async () => {
    // `c`'s own 3 comes due while `y` waits out its 3: read as one event, the substate always took it, and `d` was
    // not covered, its absence a pass.
    const m = await bound(`package G { item def E; state def M { entry; then c; state d; state c { entry; then x; state x; state y; transition first x accept E then y; transition first y accept after 3 then x; }
      transition first c accept after 3 then d; } state def P { entry; then c; state d; state c parallel { state r { entry; then x; state x; state y; transition first x accept after 3 then y; } state q { entry; then u; state u; } }
      transition first c accept after 3 then d; } }`);
    const claim = (name: string, pattern: string) => behaviourReport(m, { machineId: m.all().find((e) => m.qualifiedName(e.id) === name)!.id, pattern }).properties[0]!;
    expect(claim('G::M', 'pattern=cover, scope=globally, p=state d').claim).toBe('covered');
    expect(claim('G::M', 'pattern=absence, scope=globally, p=state d').claim).toBe('fail');
    expect(claim('G::P', 'pattern=absence, scope=globally, p=state d').claim).not.toBe('pass');
    // x, E, y, 3, x, … for ever is no run: c's own 3 comes due.
    const forever = claim('G::M', 'pattern=existence, scope=globally, p=state d');
    expect(forever.claim).toBe('inconclusive');
    expect(forever.detail).toContain('`G::M::c`');
  });

  it('precedence asks an S of every Q in `after Q until R`, one that stays active or comes again included', async () => {
    // Q is composite `c`, S its first substate: from `y`, still in `c`, the run goes to `b` with no S since.
    const m = await bound(`package G { item def E; state def M { entry; then a; state a; state b; state c { entry; then x; state x; state y; transition first x accept E then y; }
      transition first a accept E then c; transition first c accept E then b; } }`);
    const machineId = m.all().find((e) => m.qualifiedName(e.id) === 'G::M')!.id;
    const claim = (s: string) => behaviourReport(m, { machineId, pattern: `pattern=precedence, scope=after-until, p=state b, s=state ${s}, q=state c, r=state a` }).properties[0]!.claim;
    expect(claim('x')).toBe('fail');
    expect(claim('y')).toBe('pass');
  });

  it('three connected machines, synchronous or over queues, have the findings of a walk written apart (scripts/gen-interface-system-oracle.py)', async () => {
    type Case = { text: string; queue: number; compatible: boolean; found: string[]; overflow: string[]; dead: boolean };
    let between = 0;
    for (const c of read<Case[]>('interface-system-oracle')) {
      const { model } = await loadModelText(c.text, { library: 'none' });
      const o = interfacesReport(model!, c.queue > 0 ? { queue: c.queue } : {}).systems[0]!;
      if ('reason' in o) {
        // An item that is missed only between two steps of its receiver that need no event may not come there (KerML 9.2.11.1).
        if (!o.reason.includes('missed only if it comes between two steps of its receiver') || c.found.length === 0) throw new Error(`${o.reason}\n${c.text}`);
        between++;
        continue;
      }
      const items = (kind: string): string[] => [...new Set(o.findings.filter((f) => f.kind === kind).map((f) => f.item!))].sort();
      const said = { compatible: o.kind === 'compatible', found: items('unspecified-reception'), overflow: items('queue-overflow'), dead: o.findings.some((f) => f.kind === 'deadlock') };
      expect(said, c.text).toEqual({ compatible: c.compatible, found: c.found, overflow: c.overflow, dead: c.dead });
    }
    expect(between).toBe(1);
  }, 120_000);

  it('two connected machines have the compatibility and the unspecified receptions of interface automata (scripts/gen-interface-oracle.py)', async () => {
    let decided = 0;
    for (const c of read<{ text: string; compatible: boolean; found: string[]; dead: boolean }[]>('interface-oracle')) {
      const { model } = await loadModelText(c.text, { library: 'none' });
      const o = interfacesReport(model!).pairs[0]!;
      if (o.kind !== 'compatible' && o.kind !== 'incompatible') continue; // no verdict, with its reason
      decided++;
      expect(o.kind, c.text).toBe(c.compatible ? 'compatible' : 'incompatible');
      expect([...new Set(o.findings.filter((f) => f.kind === 'unspecified-reception').map((f) => f.item))].sort(), c.text).toEqual(c.found);
      expect(o.findings.some((f) => f.kind === 'deadlock'), c.text).toBe(c.dead);
    }
    expect(decided).toBeGreaterThan(100);
  }, 120_000);
});

describe('found by comparing verdicts with OpenSysML (2026-12-22)', () => {
  const start = async (body: string): Promise<string | undefined> =>
    reachReport(await bound(`package P { item def Go; state def M { ${body} } }`)).machines[0]!.startNote;
  const T = 'transition first a accept Go then b;';

  it('a composite state that names no initial substate is entered at the first, and reach says so (§7.18.2)', async () => {
    expect(await start(`entry; then a; state a; state b { state c; state d; } ${T}`)).toMatch(/composite state names no initial substate.*b \("c"\)/);
    expect(await start(`entry; then a; state a; state b { entry; then c; state c; state d; } ${T}`)).toBeUndefined();
    expect(await start(`entry; then a; state a; state b parallel { state c; state d; } ${T}`)).toBeUndefined();
  });

  it('an `entry;` that leads nowhere names no start either', async () => {
    expect(await start(`entry; state a; state b; ${T}`)).toMatch(/no initial state is named.*\("a"\)/);
    expect(await start(`entry; then a; state a; state b; ${T}`)).toBeUndefined();
  });

  it('a check-behaviour verdict states the start it rests on', async () => {
    const m = await bound(`package P { item def Go; state def M { state a; state b; ${T} } }`);
    const id = m.all().find((e) => m.qualifiedName(e.id) === 'P::M')!.id;
    const r = behaviourReport(m, { machineId: id, pattern: 'pattern=absence, scope=globally, p=state b' });
    expect(r.startNote).toMatch(/starts at the first state declared \("a"\)/);
    expect(r.profile[0]!.field).toBe('start');
  });
});
