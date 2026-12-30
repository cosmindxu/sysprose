/**
 * What a name in a text means where it is written: a private feature is not inherited (KerML 8.3.3.1.10), a feature a
 * redefinition has renamed or replaced is not either (KerML 7.3.4.5), and a quoted name is one name, whatever is in it.
 *
 * A constraint called `x_T` is true by the text, `x_F` false, and `x_U` says nothing a reader could tell; each was worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { verifyModel } from '../../src/api/verification';
import { runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation';
import { held } from '../support/held';
import { drawOneFeature } from '../support/independent/one-feature-models';

const load = async (body: string): Promise<any> => {
  const r = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  if (!r.model) throw new Error('no model');
  return r;
};
const codes = (model: any): string[] => validate(model).filter((d) => d.severity !== 'info').map((d) => d.ruleId);

describe('a private feature of a general', () => {
  it('is its own, and the name in a special is the one around it', async () => {
    const r = await held(`attribute k : Real = 10.0;
      part def A { private attribute k : Real = 1.0; attribute own : Real = k + 1.0; assert constraint inA_T { k == 1.0 } }
      part def B :> A { attribute d : Real = k + 1.0; assert constraint inB_T { k == 10.0 } assert constraint inB_F { k == 1.0 } }
      part b : B; part b2 : A { attribute e : Real = k; assert constraint u_T { k == 10.0 } }
      assert constraint d_T { b.d == 11.0 } assert constraint d_F { b.d == 2.0 } assert constraint own_T { b.own == 2.0 } assert constraint own_F { b.own == 11.0 }
      assert constraint e_T { b2.e == 10.0 } assert constraint e_F { b2.e == 1.0 } assert constraint out_U { b.k == 1.0 }`);
    expect(r.wrong).toEqual([]);
    expect(r.undecided).toEqual([]);
    expect(r.rows).toBeGreaterThanOrEqual(11);
  });

  it('a special may have a feature of the name, which is another one and redefines nothing', async () => {
    const body = `part def A { private attribute k : Real = 1.0; attribute own : Real = k; } part def B :> A { attribute k : Real = 5.0; attribute d : Real = k; } part b : B;`;
    const r = await held(`${body} assert constraint own_T { b.own == 1.0 } assert constraint k_T { b.k == 5.0 } assert constraint d_T { b.d == 5.0 }`);
    expect([r.wrong, r.undecided]).toEqual([[], []]);
    expect(codes((await load(body)).model)).toEqual([]);
  });

  it('a private part and a private definition are read the same way', async () => {
    const r = await held(`part def W { attribute m : Real default = 1.0; } part def W2 :> W { attribute :>> m = 7.0; } part w : W2;
      part def A { private part w : W; attribute own : Real = w.m; } part def B :> A { attribute d : Real = w.m; } part b : B;
      assert constraint d_T { b.d == 7.0 } assert constraint d_F { b.d == 1.0 } assert constraint own_T { b.own == 1.0 }
      part def A3 { private part def W9 { attribute m : Real = 3.0; } part q : W9; } part def W9 { attribute m : Real = 4.0; } part def B3 :> A3 { part r : W9; } part b3 : B3;
      assert constraint r_T { b3.r.m == 4.0 } assert constraint q_T { b3.q.m == 3.0 }`);
    expect([r.wrong, r.undecided]).toEqual([[], []]);
  });

  it('of a requirement, where a special of it is satisfied', async () => {
    const r = await held(`attribute lim : Real = 100.0; part def S { attribute v : Real; } part s1 : S { attribute :>> v = 50.0; }
      requirement def G { private attribute lim : Real = 5.0; } requirement def H :> G { subject s : S; require constraint h_T { s.v <= lim } }
      requirement r_T : H; satisfy r_T by s1;`);
    expect(r.wrong).toEqual([]);
  });

  it('a protected one is inherited', async () => {
    const r = await held(`attribute k : Real = 10.0; part def A { protected attribute k : Real = 1.0; } part def B :> A { attribute d : Real = k; } part b : B; assert constraint d_T { b.d == 1.0 }`);
    expect([r.wrong, r.undecided]).toEqual([[], []]);
  });

  it('a redefinition of it in a special gets a warning', async () => {
    const { model } = await load('part def A { private attribute k : Real default = 1.0; } part def B :> A { attribute :>> k = 2.0; } part def C { protected attribute k : Real; } part def D :> C { attribute :>> k = 2.0; }');
    const said = validate(model).filter((d) => d.ruleId === 'redefinition-not-inherited');
    expect(said.map((d) => model.qualifiedName(model.get(d.elementId!)!.ownerId!))).toEqual(['P::B']);
    expect(said[0]!.message).toContain('a private feature of A, which B does not inherit');
  });

  it('a guard is asked in the names of the text', async () => {
    const { model } = await load(`attribute mode : Integer = 1; part def A { private attribute mode : Integer = 0; exhibit state st { entry; then s0; state s0; state s1; transition first s0 if mode == 0 then s1; } }
      part def B :> A { exhibit state sn { entry; then t0; state t0; state t1; transition first t0 if mode == 1 then t1; } } part b : B;`);
    expect(codes(model).filter((c) => c === 'guard-not-boolean')).toEqual([]);
  });
});

describe('the name a redefinition has replaced', () => {
  const body = `attribute c : Real = 10.0; part def S0 { attribute c : Real default = 1.0; attribute own : Real = c + 1.0; }
    part def S :> S0 { attribute c2 :>> c = 5.0; attribute d : Real = c; assert constraint in_F { c == 5.0 } } part s : S; part s9 : S0 { attribute c9 :>> c = 6.0; attribute d : Real = c; }`;
  it('is another feature where one around has it, and never the renamed one', async () => {
    const r = await held(`${body} assert constraint d_F { s.d == 5.0 } assert constraint d1_F { s.d == 1.0 } assert constraint e_F { s9.d == 6.0 } assert constraint e1_F { s9.d == 1.0 }`);
    expect(r.wrong).toEqual([]);
  });
  it('and the new name and the text of the general are read as before', async () => {
    const r = await held(`${body} assert constraint c2_T { s.c2 == 5.0 } assert constraint own_T { s.own == 6.0 }`);
    expect([r.wrong, r.undecided]).toEqual([[], ['in_F'].map((n) => `S::${n}`)]);
  });
  it.each([['part c2 :>> c;', false], ['private part :>> c;', false], ['part :>> c :>> d;', true]])('a path to it through a type with `%s` is no path to the feature of the general', async (own, inherited) => {
    const { model, report } = await load(`part def C { attribute y : Real; } part def S0 { part c : C; part d : C; } part def S :> S0 { ${own} }
      requirement def R { subject x : C; } requirement r : R; satisfy r by S::${inherited ? 'd' : 'c'};`);
    const at = model.ofKind('Satisfy')[0];
    const met = at.source[0] === undefined ? undefined : model.qualifiedName(at.source[0]);
    expect(met === undefined || !met.startsWith('P::S0'), String(met)).toBe(true);
    const text = serializeUserModelSignals(model).text;
    expect(text).toContain(`satisfy r by S::${inherited ? 'd' : 'c'};`);
    if (met === undefined) expect(report.diagnostics.map((d: any) => d.message).join()).toContain("Unresolved satisfier 'S::");
  });
});

describe('a quoted name', () => {
  it('that holds `::` or a dot is one name', async () => {
    const r = await held(`package L { part def 'x::y' { attribute w : Real = 1.0; } package x { part def y { attribute w : Real = 2.0; } } part def 'a.b' { attribute w : Real = 3.0; }
        part def Q { attribute 'a.b' : Real = 4.0; attribute 'c::d' : Real default = 6.0; attribute a { attribute b : Real = 5.0; } } }
      private import L::*; part s : 'x::y'; part s2 : L::'x::y'; part s3 : L::x::y; part s4 : 'a.b'; part q : Q; part q2 : Q { attribute :>> 'c::d' = 66.0; } alias Z for 'x::y'; part s6 : Z;
      assert constraint c1_F { s.w == 2.0 } assert constraint c2_T { s2.w == 1.0 } assert constraint c3_T { s3.w == 2.0 } assert constraint c4_T { s4.w == 3.0 } assert constraint c6_T { s6.w == 1.0 }
      assert constraint c7_T { q.'a.b' == 4.0 } assert constraint c8_T { q.a.b == 5.0 } assert constraint c9_T { q2.'c::d' == 66.0 }`);
    expect([r.wrong, r.undecided]).toEqual([[], []]);
  });
  it('is told apart from the path by its qualified name', async () => {
    const { model } = await load(`package 'k::m' { part a; } package k { package m { part a; } }`);
    expect(model.ofKind('PartUsage').filter((e: any) => e.attrs.isLibrary !== true).map((e: any) => model.qualifiedName(e.id))).toEqual(["P::'k::m'::a", 'P::k::m::a']);
    expect(model.resolveQualifiedName("P::'k::m'::a")?.id).not.toBe(model.resolveQualifiedName('P::k::m::a')?.id);
  });
  it('comes back from Save as it was', async () => {
    const { model } = await load(`package 'k::m' { part def 'a.b'; } package k { package m { part def 'a.b'; } } part x : 'k::m'::'a.b'; part y : k::m::'a.b';`);
    const text = serializeUserModelSignals(model).text;
    expect(text).toContain("part x : 'k::m'::'a.b';");
    expect(text).toContain("part y : k::m::'a.b';");
  });
});

it('a name with a dot in it that a redefinition renames is not taken for the one outside', async () => {
  const r = await held(`attribute 'c.q' : Real = 10.0; part def A { attribute 'c.q' : Real default = 1.0; attribute own : Real = 'c.q' + 1.0; }
    part def B :> A { attribute n :>> 'c.q' = 5.0; } part b : B; assert constraint own_T { b.own == 6.0 } assert constraint own_F { b.own == 11.0 }`);
  expect(r.wrong).toEqual([]);
});

describe('a name with a dot, a colon or a space in it', () => {
  it('is one name in a run: read, changed, and told as it is written', async () => {
    for (const name of ['n.q', 'n::q', 'n q']) {
      const { model } = await load(`state def M { attribute '${name}' : Real := 0.0; entry; then 's.1'; state 's.1'; state 's.2';
        transition 't.1' first 's.1' accept 'go.q' do assign '${name}' := '${name}' + 1.0 then 's.2'; transition 't.2' first 's.2' accept 'go.q' do assign '${name}' := '${name}' + 1.0 then 's.1'; }`);
      const machine = [...model.all()].find((el: any) => el.declaredName === 'M' && el.attrs.isLibrary !== true);
      const run = runStateMachine(model, machine.id, ["'go.q'", "'go.q'"]);
      expect(run.valueStore.get(name), name).toBe(2);
      expect(JSON.stringify([run, [...run.valueStore]])).not.toMatch(/[\u2024\ua789]/);
    }
  });

  it('decides as the same model does with plain names, or not at all', async () => {
    const NAMED = /\b(?:part|port|item|attribute|def)\s+([a-zA-Z_]\w*)/g;
    let definite = 0;
    for (const [seed, mark] of [[2, '.'], [6, '.'], [10, '.'], [13, '.'], [23, '.'], [6, '::'], [10, '::'], [23, '::']] as const) {
      const drawn = drawOneFeature(seed);
      const names = new Set([...drawn.text.matchAll(NAMED)].map((m) => m[1]!).filter((n) => !/^(def|part|port|item|attribute)$/.test(n)));
      const text = drawn.text.replace(/(?<!['\w])[A-Za-z_]\w*(?!['\w])/g, (w) => (names.has(w) ? `'${w}${mark}q'` : w));
      const { model } = await loadModelText(text, { fileName: 'm.sysml' });
      const rows = new ModelApi(model!).checkConstraints();
      for (const asked of drawn.asked) {
        const said = rows.find((r) => model!.get(r.id)?.declaredName === asked.name)?.result;
        if (said !== 'satisfied' && said !== 'violated') continue;
        definite++;
        expect(said === 'satisfied', `${seed} ${mark} ${asked.text}`).toBe(asked.holds);
      }
    }
    expect(definite).toBeGreaterThan(5);
  });

  it('stands in quotes in a qualified name where it holds two colons', async () => {
    const { model } = await load(`requirement def 'R::1' { attribute k : Real = 1.0; require constraint c { k < 2.0 } }`);
    expect(new ModelApi(model).checkConstraints().map((r) => r.result)).toEqual(['satisfied']);
    const rows = JSON.stringify(await verifyModel(model));
    expect(rows).toContain("P::'R::1'::c");
    expect(rows).not.toMatch(/[\u2024\ua789]/);
  });
});

it('what an action changes by a path is that feature, however its names and the new value are written', async () => {
  for (const [part, feature, value] of [['h', 'g', 'Q::one'], ['h 1', 'g 1', '1'], ['h.1', 'g.1', '1'], ['h::1', 'g::1', '1']]) {
    const { model } = await load(`item def E; package Q { attribute one : Integer = 1; } part def H { attribute '${feature}' : Integer := 0;
      exhibit state st { entry; then a; state a; state b; transition t first a accept E if '${feature}' == 1 then b; } }
      part o { part '${part}' : H; perform action far { assign '${part}'.'${feature}' := ${value}; } }`);
    const { machines } = reachReport(model);
    // Something beside the machine may change what the guard reads, so nothing is out of reach.
    expect([machines.length, ...machines.flatMap((m) => m.states.unreachable)], part).toEqual([1]);
    expect(serializeUserModelSignals(model).text).toMatch(/assign '?h[ .:1]*'?\.'?g/);
  }
});
