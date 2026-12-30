/**
 * A thing with more than one name has one value, and every reader says it by every name, or says that it cannot tell.
 *
 * `ref part r : Pump = (left);` is left; a part that subsets the one `ba` there is, is ba (KerML 7.3.4.4); a binding gives its two sides one
 * value (7.4.6); and a name means the thing that the part it is asked in has (7.3.4.5), not the one of the definition. The number beside
 * each path was worked out by hand. `open` marks what the tool does not work out: there no reader may give any number.
 */
import { describe, expect, it } from 'vitest';
import { analysisReport, constraintReport } from '../../src/api/analytics';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { propagateValues } from '../../src/semantics/connectors';
import { evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { evaluateModel, executeModel, runStateMachine } from '../../src/semantics/execute';
import { checkConstraintsNumeric, solve } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';
import { compareNames } from '../support/compared/name-answers';
import { holdTo } from '../support/compared/held-to';
import { EVERY, read } from '../support/four-readers';

const load = async (text: string): Promise<Model> => {
  const { model } = await loadModelText(text, { fileName: 'm.sysml' });
  if (!model) throw new Error('no model');
  return model;
};
const open = Symbol('no reader says a number');
type Said = Record<string, number | typeof open>;

/** What the value, the table, the solver and the check (is it this number?) say of each path of `want`, held to it. */
async function holds(body: string, want: Said): Promise<void> {
  const paths = Object.keys(want);
  const number = (p: string): number => (want[p] === open ? 1 : (want[p] as number));
  const model = await load(`package M { private import ScalarValues::*; ${body} part asks { ${paths.map((p, i) => `attribute a${i} : Real = ${p}; constraint k${i} { ${p} == ${number(p).toFixed(1)} }`).join(' ')} } }`);
  const idOf = (name: string): string => model.all().find((e) => model.qualifiedName(e.id) === `M::asks::${name}`)!.id;
  const [table, solved] = [propagateValues(model), solve(model).values];
  const checks = new Map(new ModelApi(model).checkConstraints().map((c) => [c.id, c.result]));
  const got = Object.fromEntries(paths.map((p, i) => {
    const [a, k] = [idOf(`a${i}`), idOf(`k${i}`)];
    const own = evaluateFeatureValue(model, a);
    return [p, ['value' in own ? own.value : undefined, table.get(a), solved.get(a), checks.get(k)]];
  }));
  expect(got).toEqual(Object.fromEntries(paths.map((p) => [p, want[p] === open ? [undefined, undefined, undefined, 'unknown'] : [want[p], want[p], want[p], expect.stringMatching(/^(satisfied|unknown)$/)]])));
}

const each = (models: [string, string, Said][]): void => void it.each(models)('%s', async (_name, body, want) => holds(body, want), 60_000);

describe('a reference whose value is no plain name', () => {
  const PUMPS = 'part def Pump { attribute flow : Real default = 1.0; } part left : Pump { attribute :>> flow = 3.0; } part right : Pump { attribute :>> flow = 2.0; }';
  const PORTS = 'port def Sock { attribute v : Real default = 1.0; } part lamp { port in1 : Sock { attribute :>> v = 3.0; } }';
  each([
    ['in parentheses', `${PUMPS} ref part r : Pump = (left);`, { 'r.flow': 3 }],
    ['as the type it has', `${PUMPS} ref part r : Pump = left as Pump;`, { 'r.flow': 3 }],
    ['one there always is, or another', `${PUMPS} ref part r : Pump = left ?? right;`, { 'r.flow': 3 }],
    // It is 3 in each. Read at the type, it was 1.
    ['one of two by a condition', `${PUMPS} ref part r : Pump = if true ? left else right;`, { 'r.flow': open, 'left.flow': 3 }],
    ['the first of one', `${PUMPS} ref part r : Pump = left#(1);`, { 'r.flow': open }],
    ['what a calculation gives', `${PUMPS} calc def Pick { in part a : Pump; return part p : Pump = a; } ref part r : Pump = Pick(left);`, { 'r.flow': open }],
    ['a number, which no part is', `part def W { attribute dia : Real default = 1.0; } part w : W; ref part six : W = w.dia;`, { 'six.dia': open, 'w.dia': 1 }],
    ['of a port', `${PORTS} ref port z : Sock = (lamp.in1); ref port y : Sock = if true ? lamp.in1 else lamp.in1;`, { 'z.v': 3, 'y.v': open }],
    ['in the parts of a definition', `${PUMPS} part def Plant { ref part r : Pump = (left); ref part q : Pump = if true ? left else right; attribute t : Real = q.flow; } part a : Plant; part def P2 :> Plant; part b : P2;`, { 'a.r.flow': 3, 'b.r.flow': 3, 'b.q.flow': open, 'b.t': open }],
    ['whose value a binding or its own body gives', `${PUMPS} attribute g : Real = 4.0; part def W { part w : Pump; part u : Pump; } part a : W { ref part r : Pump = if true ? w else u; bind r.flow = g; } part b : W { ref part r : Pump = if true ? w else u { attribute :>> flow = 5.0; } }`,
      { 'a.w.flow': open, 'b.w.flow': open, 'b.u.flow': open, 'b.r.flow': 5 }],
  ]);

  it('and a run goes by no number of a part that is given one', async () => {
    const model = await load(`package M { private import ScalarValues::*; part def W { attribute dia : Real default = 1.0; } part def Boat { part w : W; ref part six : W = w.dia; } part b : Boat;
      part asks { state st { entry; then s; state s; state yes; state no; transition first s accept go if b.six.dia == 1.0 then yes; transition first s accept go if b.six.dia != 1.0 then no; } } }`);
    const st = model.all().find((e) => model.qualifiedName(e.id) === 'M::asks::st')!.id;
    expect(runStateMachine(model, st, ['go']).visited.map((id) => model.get(id)?.declaredName)).toEqual(['s']);
  }, 60_000);

  it('says of which reference it does not know what it is', async () => {
    const { rows, why } = await read(`${PUMPS} part s { ref part r : Pump = if true ? left else right; constraint k { r.flow == 1.0 } }`);
    expect([rows.get('s::k')?.slice(0, 4), why.get('s::k')]).toEqual([EVERY['-'], expect.stringContaining('`r` is what `if true ? left else right` gives, and this tool does not read which one that is')]);
  }, 30_000);
});

describe('an attribute that has features of its own', () => {
  const V = 'attribute def V { attribute x : Real default = 1.0; attribute y : Real default = 2.0; }';
  each([
    ['is what its value names', `${V} part def A { attribute v1 : V { attribute :>> x = 3.0; } attribute v2 : V = v1; attribute v3 : V { attribute :>> x = 4.0; } } part a : A; part b : A { attribute :>> v1 { attribute :>> y = 5.0; } }`,
      { 'a.v2.x': 3, 'a.v2.y': 2, 'a.v3.x': 4, 'b.v2.x': 3, 'b.v2.y': 5, 'b.v3.y': 2 }],
    ['in parentheses, or by a condition', `${V} attribute v1 : V { attribute :>> x = 3.0; } attribute v3 : V = (v1); attribute v4 : V = if true ? v1 else v1;`, { 'v3.x': open, 'v4.x': open }],
  ]);

  it('is bounded by no number where it is not known which one it is', async () => {
    // It is 3. It was said to be between 1 and 1, the number of the definition.
    const model = await load(`package M { private import ScalarValues::*; ${V} attribute v1 : V { attribute :>> x = 3.0; } attribute v4 : V = if true ? v1 else v1; }`);
    for (const sense of ['min', 'max'] as const) {
      const { bounds } = await boundsReport(model, { measure: 'M::v4.x', sense });
      expect(bounds.map((b) => b.outcome).filter((o) => ['optimum', 'infimum', 'supremum'].includes(o)), sense).toEqual([]);
    }
  }, 60_000);
});

describe('a binding between two references', () => {
  const W = 'part def H { attribute dia : Real default = 1.0; } part def W { part h : H; attribute dia : Real default = 1.0; } part def S { part w : W; ref part r : W = w; }';
  const FIVE = 'part b : S { part :>> w { attribute :>> dia = 5.0; part :>> h { attribute :>> dia = 5.0; } } }';
  each([
    ['of an attribute', `${W} part a : S; ${FIVE} part c : S; bind a.r.dia = b.r.dia;`, { 'a.w.dia': open, 'a.r.dia': open, 'b.w.dia': 5, 'b.r.dia': 5, 'c.w.dia': 1, 'c.r.dia': 1 }],
    ['of a part of each', `${W} part a : S; ${FIVE} part c : S; bind a.r.h = b.r.h;`, { 'a.w.h.dia': open, 'b.w.h.dia': 5, 'c.w.h.dia': 1 }],
    ['of the wholes', `${W} part w1 : W; part w2 : W { attribute :>> dia = 5.0; } part w3 : W; ref part r : W = w1; ref part q : W = w2; bind r = q;`, { 'w1.dia': open, 'w2.dia': 5, 'w3.dia': 1 }],
    ['with a reference on one side', `${W} part w1 : W; part w2 : W { attribute :>> dia = 5.0; } ref part r : W = w1; bind r.dia = w2.dia;`, { 'w1.dia': open, 'w2.dia': 5 }],
    ['between two that state different numbers', `${W} part a : S { part :>> w { attribute :>> dia = 7.0; } } ${FIVE} bind a.r.dia = b.r.dia;`, { 'a.w.dia': open, 'b.w.dia': open }],
  ]);
});

describe('a part that another one is as well', () => {
  const BA = 'part def Ba { attribute v : Real default = 12.0; attribute m : Real default = 3.0; }';
  const TEN = 'part b1 :> ba { attribute :>> v = 10.0; }';
  each([
    ['in a definition', `${BA} part def Boat { part ba : Ba; ${TEN} attribute y : Real = ba.v; attribute z : Real; assert constraint { z == ba.v } } part a : Boat;`, { 'a.ba.v': open, 'a.b1.v': 10, 'a.y': open, 'a.z': open, 'a.ba.m': 3 }],
    ['in a special, and not in the others', `${BA} part def Boat { part ba : Ba; attribute y : Real = ba.v; } part def Fast :> Boat { ${TEN} } part a : Boat; part f : Fast; part h : Boat { ${TEN} }`, { 'a.ba.v': 12, 'a.y': 12, 'f.ba.v': open, 'f.y': open, 'h.ba.v': open, 'h.b1.v': 10 }],
    ['in the package, where the text says that there is one', `${BA} part ba : Ba [1]; ${TEN} part other : Ba; attribute y : Real = ba.v;`, { 'ba.v': open, 'b1.v': 10, y: open, 'other.v': 12 }],
    // SysML v2 7.6.3: any number of them, so the two are two parts.
    ['in the package, where it does not', `${BA} part ba : Ba; ${TEN} part b2 :> ba { attribute :>> v = 11.0; }`, { 'ba.v': 12, 'b1.v': 10, 'b2.v': 11 }],
    ['one of several is not the others', `${BA} part def Boat { part ba : Ba [2]; ${TEN} } part a : Boat;`, { 'a.b1.v': 10 }],
    ['an attribute', 'part def Boat { attribute x : Real default = 1.0; attribute c :> x = 5.0; attribute y : Real = x + 1.0; } part a : Boat;', { 'a.x': open, 'a.c': 5, 'a.y': open }],
    ['with another number that is stated', `${BA} part def Boat { part ba : Ba { attribute :>> v = 11.0; } ${TEN} } part a : Boat;`, { 'a.ba.v': open, 'a.b1.v': open }],
  ]);

  it('and two numbers that are stated of it are still said to contradict each other', async () => {
    const model = await load(`package M { private import ScalarValues::*; ${BA} part def Boat { part ba : Ba { attribute :>> v = 11.0; } ${TEN} } part a : Boat; }`);
    expect(new ModelApi(model).checkConstraints().filter((c) => c.result === 'violated').map((c) => c.message)).toEqual([expect.stringContaining('b1::v = 10.0 contradicts ba::v = 11.0')]);
  }, 30_000);
});

describe('a port, where something else than its type says what it has', () => {
  const LAMP = 'port def Socket { attribute voltage : Real; } part def Lamp { port in1 : Socket { attribute :>> voltage default = 9.0; } }';
  const HOT = '{ port :>> in1 { attribute :>> voltage = 24.0; } }';
  const BOAT = 'part def Boat { part lamp : Lamp; part inner { ref port z : Socket = lamp.in1; attribute t : Real = z.voltage; } ref port y : Socket = inner.z; } part cold : Boat;';
  each([
    ['a part that is the lamp', `${LAMP} part b { part lamp : Lamp; part spare :> lamp ${HOT} ref port z : Socket = lamp.in1; attribute t : Real = lamp.in1.voltage; }`, { 'b.lamp.in1.voltage': open, 'b.z.voltage': open, 'b.t': open, 'b.spare.in1.voltage': 24 }],
    ['a binding of the port', `${LAMP} part b { part lamp : Lamp; part spare : Lamp ${HOT} bind lamp.in1 = spare.in1; ref port z : Socket = lamp.in1; }`, { 'b.lamp.in1.voltage': open, 'b.z.voltage': open, 'b.spare.in1.voltage': 24 }],
    // `b.inner.t`, which reads the reference where it is written, is 24 as well: it was 9.
    ['one boat alone, by a reference in a part of the definition', `${LAMP} ${BOAT} part b : Boat { part :>> lamp ${HOT} }`, { 'b.lamp.in1.voltage': 24, 'b.inner.z.voltage': 24, 'b.inner.t': open, 'b.y.voltage': 24, 'cold.inner.z.voltage': 9, 'cold.inner.t': 9 }],
    ['the same in a boat of a fleet', `${LAMP} ${BOAT} part def Fleet { part b1 : Boat; part b2 : Boat { part :>> lamp ${HOT} } ref part flag : Boat = b2; } part f : Fleet;`, { 'f.b1.inner.z.voltage': 9, 'f.b2.inner.z.voltage': 24, 'f.flag.inner.z.voltage': 24 }],
    ['two types that say different things of it', `${LAMP} part def L0 :> Lamp ${HOT} part def L1 :> Lamp { port :>> in1 { attribute :>> voltage = 10.0; } } part b { part lamp : L0, L1; ref port z : Socket = lamp.in1; }`, { 'b.lamp.in1.voltage': open, 'b.z.voltage': open }],
  ]);
});

describe('a connection written again in one boat', () => {
  each([
    ['has the values of that boat, where it is another boat that has a second name for its lamp', `port def Socket { attribute v : Real; } interface def Plug { end supply : Socket; end load : Socket; }
      part def Battery { port out1 : Socket { attribute :>> v default = 12.0; } } part def Lamp { port in1 : Socket { attribute :>> v default = 9.0; } }
      part def Boat { part battery : Battery; part lamp : Lamp; interface w : Plug connect battery.out1 to lamp.in1; } part other : Boat { part spare :> lamp { port :>> in1 { attribute :>> v = 24.0; } } }
      part b : Boat { interface :>> w : Plug connect battery.out1 to lamp.in1; }`, { 'b.w.load.v': 9, 'b.lamp.in1.v': 9, 'other.w.load.v': open }],
  ]);
});

describe('two things of one name', () => {
  each([
    ['the nearest is meant, or the one of the path', `part def Lamp { attribute v : Real default = 9.0; } part lamp : Lamp { attribute :>> v = 24.0; }
      part def Boat { part lamp : Lamp; ref part r : Lamp = lamp; ref part s : Lamp = M::lamp; part inner { ref part z : Lamp = lamp; } } part def Raft { ref part r : Lamp = lamp; }
      part b : Boat { part :>> lamp { attribute :>> v = 7.0; } } part raft : Raft { part lamp : Lamp { attribute :>> v = 5.0; } }`,
      { 'lamp.v': 24, 'b.r.v': 7, 'b.inner.z.v': 7, 'raft.r.v': 24, 'b.s.v': open }],
  ]);
});

describe('what is known of one name, where another is not', () => {
  const LAMP = 'part def Lamp { attribute v : Real default = 23.0; }';
  const T = 'part def T0 { attribute load : Real default = 1.0; } part def T1 { attribute L : Real default = 1.0; part a : T0; bind a.load = L; } part t50 : T1 { attribute :>> L = 50.0; }';
  each([
    // The 5 of the lamp is stated; only what g has in place of its default is not worked out.
    ['the lamp is 5 where a binding gives g its number', `${LAMP} part def Boat { attribute g : Real default = 9.0; part lamp : Lamp { attribute :>> v = 5.0; } ref part r0 : Lamp = lamp; bind r0.v = g; } part b1 : Boat;`,
      { 'b1.lamp.v': 5, 'b1.r0.v': 5, 'b1.g': open }],
    // It was said that the model states two values for the two sides.
    ['two references that a binding joins, one of them to a default', `${LAMP} part w : Lamp; part u : Lamp { attribute :>> v = 5.0; } ref part r : Lamp = w; ref part q : Lamp = u; bind r.v = q.v;`,
      { 'w.v': open, 'r.v': open, 'u.v': 5, 'q.v': 5 }],
    ['a reference written again with no value', `${LAMP} part def W { part x : Lamp { attribute :>> v = 50.0; } ref part r : Lamp = x; } part w : W { ref part :>> r; }`, { 'w.r.v': open, 'w.x.v': 50 }],
    ['a part of the package that is given another one', `${LAMP} part one : Lamp { attribute :>> v = 50.0; } part pp : Lamp = one;`, { 'pp.v': 50, 'one.v': 50 }],
    ['a part that is one of another, in a special', `${LAMP} part def W { part p1 : Lamp; part p2 :> p1; } part def W2 :> W { part :>> p1 { attribute :>> v = 50.0; } } part w : W2; part u : W;`, { 'w.p2.v': 50, 'w.p1.v': 50, 'u.p2.v': 23 }],
    // Both may be the lamp: then two numbers are stated of it.
    ['two references that may be one lamp', `${LAMP} part def Boat { attribute a : Real default = 1.0; part lamp : Lamp; part two : Lamp; ref part r0 : Lamp = if a > 0.0 ? lamp else two { attribute :>> v = 43.0; } ref part r1 : Lamp = if a > 0.0 ? lamp else two { attribute :>> v = 44.0; } } part b : Boat;`,
      { 'b.r0.v': open, 'b.r1.v': open, 'b.lamp.v': open }],
    ['one that may be the lamp, which another special joins to a second', `${LAMP} part def Boat { attribute a : Real default = 2.0; part lamp : Lamp { attribute :>> v = 2.0 * a; } part two : Lamp { attribute :>> v = 14.0; } ref part r0 : Lamp = lamp; ref part r1 : Lamp = (lamp) { attribute :>> v = 40.0; } } part b1 : Boat; part b2 : Boat { bind r0 = two; }`,
      { 'b1.r1.v': open, 'b1.lamp.v': open }],
  ]);

  // Which of the two it is, is known where the number asked about is: the other one is what its type says.
  const TWO = 'part lamp : Lamp; part two : Lamp; ref part r : Lamp = if a > 0.0 ? lamp else two { attribute :>> v = 7.0; }';
  each([
    ['one of two by a number that is stated', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} } part b : Boat;`, { 'b.two.v': 23, 'b.lamp.v': open }],
    ['by one of the package', `${LAMP} attribute a : Real = -1.0; part def Boat { ${TWO} } part b : Boat;`, { 'b.lamp.v': 23, 'b.two.v': open }],
    ['by one that the part gives otherwise', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} } part b : Boat { attribute :>> a = -1.0; } part c : Boat;`, { 'b.two.v': open, 'c.two.v': 23 }],
    ['by one that a feature which subsets it gives', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} } part b : Boat { attribute c :> a = -1.0; }`, { 'b.two.v': open }],
    ['by one that a binding gives', `${LAMP} part def Boat { attribute a : Real default = 1.0; attribute g : Real = -1.0; ${TWO} bind a = g; } part b : Boat;`, { 'b.two.v': open }],
    ['by one that an asserted equation gives', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} assert constraint { a == -1.0 } } part b : Boat;`, { 'b.two.v': open }],
    ['by one that a constraint gives which is asserted elsewhere', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} constraint k0 { a == -1.0 } assert k0; } part b : Boat;`, { 'b.two.v': open }],
    ['by one that a constraint of a definition gives', `${LAMP} constraint def K { in x : Real; x == -1.0 } part def Boat { attribute a : Real default = 1.0; ${TWO} assert constraint k1 : K { in x = a; } } part b : Boat;`, { 'b.two.v': open }],
    ['by one that is asserted of what subsets it', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} attribute c :> a; assert constraint { c == -1.0 } } part b : Boat;`, { 'b.two.v': open }],
    ['by one that a requirement gives', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} } part b : Boat; requirement q { subject s : Boat = b; require constraint { s.a == -1.0 } } satisfy q by b;`, { 'b.two.v': open }],
    ['by one that is assigned', `${LAMP} part def Boat { attribute a : Real default = 1.0; ${TWO} action x { assign a := -1.0; } } part b : Boat;`, { 'b.two.v': open }],
    ['by one that only starts there', `${LAMP} part def Boat { attribute a : Real := 1.0; ${TWO} action x { assign a := -1.0; } } part b : Boat;`, { 'b.two.v': open }],
  ]);

  // Read as the load of any a, it was 1.
  it.each([
    ['through a reference of a reference', `${T} part w { ref part top : T1 = t50; ref part pp : T0 = top.a; attribute m : Real; bind m = pp.load; constraint k { m >= 40.0 } }`],
    ['through one that a special gives', `${T} part def W { ref part top : T1; ref part pp : T0 = top.a; attribute m : Real; } part w : W { ref part :>> top = t50; bind m = pp.load; constraint k { m >= 40.0 } }`],
  ])('a binding has the number of the one thing it is given %s', async (_name, body) => {
    const model = await load(`package M { private import ScalarValues::*; ${body} }`);
    expect(checkConstraintsNumeric(model).filter((r) => model.qualifiedName(r.id) === 'M::w::k').map((r) => r.result)).toEqual(['satisfied']);
  }, 60_000);
});

/** What the check, the solver and both engines say of the constraint `k` of `body`, as holds, does not hold or open. */
async function surfaces(body: string): Promise<string[]> {
  const model = await load(`package M { private import ScalarValues::*; ${body} }`);
  const isK = (id: string): boolean => model.qualifiedName(id) === 'M::k';
  const engines = await Promise.all((['smt', 'literal'] as const).map(async (engine) => (await verifyModel(model, { engine })).results.find((r) => r.clause.qualifiedName === 'M::k')?.claim));
  const said = [new ModelApi(model).checkConstraints().find((c) => isK(c.id))?.result, checkConstraintsNumeric(model).find((c) => isK(c.id))?.result, ...engines];
  return said.map((x) => (/^(satisfied|proved|holds-at-values)$/.test(x ?? '') ? 'holds' : /^(violated|refuted)$/.test(x ?? '') ? 'does not hold' : 'open'));
}

describe('a name that is followed is not held back', () => {
  const Q = 'part def P { attribute load : Real default = 1.0; } part def R { attribute K : Real default = 0.5; attribute L : Real = 2.0 * K; } part r1 : R { attribute :>> K = 25.0; }';
  const T = 'part def T0 { attribute load : Real default = 1.0; } part def T1 { attribute L : Real default = 1.0; part a : T0; bind a.load = L; } part t50 : T1 { attribute :>> L = 50.0; }';
  it.each([
    ['a default that a binding gives the number of a reference', `${Q} part def Q { ref part r : R; part p : P; bind p.load = r.L; } part q : Q { ref part :>> r = r1; } constraint k { q.p.load == 50.0 }`],
    ['the same in one part of the package', `${Q} part q { ref part r : R = r1; part p : P; bind p.load = r.L; } constraint k { q.p.load == 50.0 }`],
    ['the thing that a calculation is given, beside what it gives', 'attribute def V { attribute x : Real default = 1.0; } part def T { attribute L : Real default = 1.0; attribute pos : V; bind pos.x = L; } part top : T { attribute :>> L = 50.0; } calc def Same { in v : V; return r : V = v; } attribute q : V = Same(top.pos); constraint k { top.L >= 40.0 }'],
    ['a part below one that is given another part', `${T} part def W { part top : T1; part pp : T0 = top.a; } part w : W { part :>> top = t50; } constraint k { w.pp.load == 50.0 }`],
  ])('%s', async (_name, body) => {
    expect(await surfaces(body)).toEqual(['holds', 'holds', 'holds', 'holds']);
  }, 60_000);
  // The other way round the reference is what gets the number: that is not carried to what it names.
  it('but the thing that a binding gives a number by a reference is', async () => {
    expect(await surfaces(`${Q} part def Q { part w : P; ref part r : P = w; attribute g : Real = 50.0; bind r.load = g; } part q : Q; constraint k { q.w.load == 1.0 }`)).toEqual(['open', 'open', 'open', 'open']);
  }, 60_000);
});

describe('a part that is written again for the reading alone', () => {
  it('is never the context of a row: that is an element of the model', async () => {
    const model = await load(`package M { private import ScalarValues::*; part def T0 { attribute load : Real default = 1.0; } part def W { part p1 : T0; part sub { ref part r : T0 = p1; constraint c { r.load <= 5.0 } } } part w : W { part :>> p1 { attribute :>> load = 50.0; } } }`);
    const w = model.all().find((e) => model.qualifiedName(e.id) === 'M::w')!.id;
    const checked = new ModelApi(model).checkConstraints().flatMap((c) => c.instances ?? []);
    const solved = checkConstraintsNumeric(model).flatMap((c) => (c.context === undefined ? [] : [c.context]));
    expect(checked.map((i) => [i.contextId, i.result])).toEqual([[w, 'unknown']]);
    const reported = constraintReport(model).constraints.flatMap((c) => c.instances ?? []);
    expect(reported.map((i) => [i.contextId, model.has(i.featureId)])).toEqual([[w, true]]);
    expect(solved.map((c) => [c.contextId, c.path])).toEqual([[w, 'M::w::sub']]);
  }, 60_000);

  it('and no report has an id that the model does not: the place of a row is given by its path', async () => {
    const text = `package M { private import ScalarValues::*; part def T0 { attribute load : Real default = 1.0; } part def W { part p1 : T0; part sub { ref part r : T0 = p1; constraint c { r.load <= 5.0 } } } part w : W { part :>> p1 { attribute :>> load = 50.0; } } }`;
    const model = await load(text);
    const c = model.all().find((e) => model.qualifiedName(e.id) === 'M::W::sub::c')!.id;
    const row = `${c}@M::w::sub`;
    const verified = await verifyModel(model, { engine: 'literal', sourceText: text });
    expect(verified.results.map((r) => r.clause.id)).toContain(row);
    expect(checkConstraintsNumeric(model).map((r) => r.id)).toContain(row);
    const reports = [verified, analysisReport(model), constraintReport(model), evaluateModel(model).constraints, executeModel(model).constraints, await consistencyReport(model)];
    expect(reports.map((r) => JSON.stringify(r).includes('::again::'))).toEqual(reports.map(() => false));
  }, 60_000);
});

describe('a sound model', () => {
  it('does not contradict itself where a special reads its own value through a reference', async () => {
    const O = 'part def O { attribute v : Real; } part def W { ref part x : O; } part def Boat { part o : O { attribute :>> v default = 12.0; } part w : W { ref part :>> x = o; } }';
    const model = await load(`package M { private import ScalarValues::*; ${O} part def Fast :> Boat { part :>> o { attribute :>> v = 10.0; } assert constraint { w.x.v <= 11.0 } } part f : Fast; part other { attribute q : Real = 3.0; constraint k { q <= 4.0 } } }`);
    const rows = (await verifyModel(model, { engine: 'smt' })).results;
    expect(rows.filter((r) => String(r.code).includes('inconsistent-axioms'))).toEqual([]);
    expect(rows.find((r) => r.clause.qualifiedName === 'M::other::k')?.claim).toBe('proved');
  }, 60_000);
});

describe('a relation over two defaults that a binding joins and that differ', () => {
  const S = (r: string): string => `part def W { attribute dia : Real default = 1.0; } part def S { attribute g : Real default = 5.0; ${r} r : W; bind r.dia = g; constraint k { r.dia == 1.0 } }`;
  it.each([
    ['by a reference, which one part has otherwise', `${S('ref part')} part s : S { part :>> r { attribute colour : Real = 2.0; } }`],
    ['by a reference', S('ref part')],
    ['of a part', `${S('part')} part s : S;`],
    ['where another relation, which the solve makes hold, moved it', `part def W { attribute dia : Real default = 1.0; } part def S { part u : W { attribute :>> dia = 6.0; } part w : W { attribute :>> dia default = 4.0; } ref part r : W default = u; bind r.dia = w.dia; } part s : S { ref part :>> r = w; constraint c { w.dia == 2.0 } constraint k { w.dia >= 4.0 } }`],
  ])('is not judged: %s', async (_name, body) => {
    const model = await load(`package M { private import ScalarValues::*; ${body} }`);
    const row = checkConstraintsNumeric(model).find((c) => /::k$/.test(model.qualifiedName(c.id)))!;
    expect([row.result, row.reason, row.imposed]).toEqual(['unknown', expect.stringContaining('joins defaults that differ'), undefined]);
  }, 30_000);
});

it.each(['6.0', '2.0 * amp'])('a relation over a value that a binding joins to another one is not judged at either: %s', async (value) => {
  const model = await load(`package M { private import ScalarValues::*; part def Lamp { attribute v : Real default = 12.0; } part def Boat { attribute amp : Real default = 3.0; attribute g : Real = 1.0; part lamp : Lamp { attribute :>> v = ${value}; } }
    part b : Boat { bind lamp.v = g; constraint k { lamp.v <= 10.0 } } }`);
  expect(checkConstraintsNumeric(model).map((c) => [c.conflict, c.result])).toEqual([[undefined, 'unknown'], ['bind', 'violated']]);
}, 30_000);

describe('a binding that another package writes', () => {
  const P = 'package P { private import ScalarValues::*; part def T { attribute L : Real = 1.0; } part top : T; assert constraint c { top.L < 5.0 } }';
  it('is said to contradict what the model states, and neither value is read', async () => {
    const model = await load(`${P} package Q { private import ScalarValues::*; attribute x : Real = 50.0; bind P::top.L = x; }`);
    const rows = new ModelApi(model).checkConstraints();
    expect(rows.find((c) => model.qualifiedName(c.id) === 'P::c')?.result).toBe('unknown');
    expect(rows.filter((c) => c.result === 'violated').map((c) => c.message)).toEqual([expect.stringContaining('Q binds P::top.L to x (`bind P::top.L = x`), and the model states different values for the two')]);
  }, 30_000);
  it('and one of the same number is no contradiction', async () => {
    const model = await load(`${P} package Q { private import ScalarValues::*; attribute x : Real = 1.0; bind P::top.L = x; }`);
    expect(new ModelApi(model).checkConstraints().map((c) => c.result)).toEqual(['satisfied']);
  }, 30_000);
});

it('one part among more than a thousand that say something is read as what it is', async () => {
  const many = Array.from({ length: 1100 }, (_, i) => `part s${i} : S { attribute :>> no = ${i}; }`).join('\n');
  const model = await load(`package M { private import ScalarValues::*; part def W { attribute dia : Real default = 1.0; } part def S { part w : W; ref part r : W; attribute g : Real = 5.0; attribute no : Integer default = 0; bind r.dia = g; }
    ${many} part last : S { ref part :>> r = w; } constraint k { last.w.dia == 1.0 } constraint k1 { s1.w.dia == 1.0 } }`);
  const said = new Map(new ModelApi(model).checkConstraints().map((c) => [model.qualifiedName(c.id), c.result]));
  expect([said.get('M::k'), said.get('M::k1')]).toEqual(['unknown', 'satisfied']);
}, 120_000);

it('no name of a thing leads to a number that another one of its names does not', async () => {
  const { tally } = await holdTo('names of one thing', 60, compareNames, { comparisons: 3500, definite: 1700 });
  for (const claim of ['a reference: a number', 'a reference in a part: a number', 'a part that is another one: a number', 'a value that is no name: a number', 'inside, smt: answered', 'inside, numeric: answered']) expect(tally[claim] ?? 0, claim).toBeGreaterThan(0);
}, 300_000);
