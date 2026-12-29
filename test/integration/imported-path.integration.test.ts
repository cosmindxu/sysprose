/**
 * A path in a constraint or a value begins at what the loader takes its first name for. Where an import or an alias gives the name, it is
 * not the feature of that name in a package further out: read so, `lamp.w <= 10` was proved of a lamp of 9, and the text means one of 24.
 */
import { describe, expect, it } from 'vitest';
import type { Model } from '../../src/core/index';
import { ModelApi } from '../../src/api/sdk';
import { runActionFlow, runStateMachine, solveFeasible } from '../../src/semantics/index';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { verifyModel } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const LAMPS = 'private import ScalarValues::*; part def Lamp { attribute w : Real default 9.0; } package Other { part lamp : Lamp { attribute :>> w = 24.0; } }';

async function said(body: string): Promise<{ check: string[]; verify: string[] }> {
  const { model } = await loadModelText(`package P { ${LAMPS} ${body} }`);
  return { check: new ModelApi(model!).checkConstraints().map((c) => c.result), verify: (await verifyModel(model!, {})).results.map((r) => r.claim) };
}

describe('a path whose first name an import or an alias gives', () => {
  it.each([
    ['one name imported, in a package', 'part lamp : Lamp; package Q { private import Other::lamp; constraint k { lamp.w <= 10.0 } }'],
    ['all of a package imported', 'part lamp : Lamp; package Q { private import Other::*; constraint k { lamp.w <= 10.0 } }'],
    ['imported in a part definition', 'part lamp : Lamp; part def Boat { private import Other::lamp; constraint k { lamp.w <= 10.0 } } part b : Boat;'],
    ['by an alias', 'part lamp : Lamp; part def Boat { alias lamp for Other::lamp; constraint k { lamp.w <= 10.0 } } part b : Boat;'],
    ['in a value', 'part lamp : Lamp; package Q { private import Other::*; attribute s : Real = lamp.w; constraint k { s <= 10.0 } }'],
    ['in a part of the package that imports', 'part lamp : Lamp; package Q { private import Other::*; part def Boat { constraint k { lamp.w <= 10.0 } } part b : Boat; }'],
  ])('is not of the package further out: %s', async (_title, body) => {
    const { check, verify } = await said(body);
    expect(check).not.toContain('satisfied');
    expect(verify).toEqual(['inconclusive']);
  });

  it.each([
    ['no import in between', 'part lamp : Lamp; package Q { constraint k { lamp.w <= 10.0 } }', 'satisfied', 'proved'],
    ['an import of another name', 'part lamp : Lamp; package Else { part fan : Lamp; } package Q { private import Else::*; constraint k { lamp.w <= 8.0 } }', 'violated', 'refuted'],
    ['an import of the same lamp', 'part lamp : Lamp; package Q { private import P::lamp; constraint k { lamp.w <= 8.0 } }', 'violated', 'refuted'],
  ])('is read as before: %s', async (_title, body, check, verify) => {
    expect(await said(body)).toEqual({ check: [check], verify: [verify] });
  });
});

describe('a guard and an assignment whose first name an import gives', () => {
  const load = async (body: string): Promise<Model> => (await loadModelText(`package P { ${LAMPS} ${body} }`)).model!;
  const machine = async (body: string, name = 'M'): Promise<string | undefined> => {
    const model = await load(body);
    const { visited } = runStateMachine(model, model.all().find((e) => e.declaredName === name && e.eClass.startsWith('State'))!.id);
    return model.get(visited[visited.length - 1] ?? '')?.declaredName;
  };
  const M = (guard: string): string => `state def M { entry; then a; state a; state b; transition first a if ${guard} then b; } state m : M;`;

  it.each<[title: string, body: string, name?: string]>([
    ['a path', `part lamp : Lamp; package Q { private import Other::*; ${M('lamp.w <= 10.0')} }`],
    ['one name', `attribute x : Real = 9.0; package Far { attribute x : Real = 24.0; } package Q { private import Far::x; ${M('x <= 10.0')} }`],
    ['in a state def that is used where nothing is imported', `part lamp : Lamp; package Q { private import Other::*; ${M('lamp.w <= 10.0')} } state m2 : Q::M;`, 'm2'],
    ['in a state usage', `part lamp : Lamp; package Q { private import Other::*; state n { entry; then a; state a; state b; transition first a if lamp.w <= 10.0 then b; } }`, 'n'],
    ['in a state within a state', `part lamp : Lamp; package Q { private import Other::*; state n { entry; then o; state o { entry; then a; state a; state b; transition first a if lamp.w <= 10.0 then b; } } }`, 'n'],
  ])('the machine does not go on by the value further out: %s', async (_title, body, name) => {
    expect(await machine(body, name)).toBe('a');
  });
  it('the machine goes on where nothing nearer has the name', async () => {
    expect(await machine(`part lamp : Lamp; package Q { ${M('lamp.w <= 10.0')} }`)).toBe('b');
  });
  it('an action does not take the value further out', async () => {
    const model = await load('part lamp : Lamp; package Q { private import Other::*; action def A { out r : Real; first start; then assign r := lamp.w; then done; } }');
    const { valueStore } = runActionFlow(model, model.all().find((e) => e.eClass === 'ActionDefinition' && e.declaredName === 'A')!.id);
    expect(valueStore.get('r')).not.toBe(9);
  });
});

describe('what stands for a thing that an import gives is that thing', () => {
  const of = async (text: string): Promise<string[]> => (await verifyModel((await loadModelText(text)).model!, {})).results.map((r) => r.claim);
  it.each([
    ['the subject of a requirement', 'requirement r { subject s : Lamp = lamp; require constraint { s.w <= 10.0 } }'],
    ['a reference', 'ref part t : Lamp = lamp; constraint k { t.w <= 10.0 }'],
  ])('%s', async (_title, body) => {
    for (const nearer of ['', 'part lamp : Lamp;']) expect(await of(`package P { ${LAMPS} ${nearer} package Q { private import Other::*; ${body} } }`)).toEqual(['refuted']);
  });
  it('a reference at the end of a connection', async () => {
    const claims = await of(`package P { private import ScalarValues::*; port def Plug { attribute v : Real default 5.0; } part def Dev { port p : Plug; } interface def Cable { end a : Plug; end z : Plug; constraint k { a.v <= 10.0 } }
      package Other { part dev : Dev { port :>> p { attribute :>> v = 24.0; } } } package Q { private import Other::*; part load : Dev { port :>> p { attribute :>> v = 1.0; } } ref part s : Dev = dev; interface c : Cable connect s.p to load.p; } }`);
    expect(claims).toContain('refuted');
  });
});

it('the numeric solver reads a value a definition gives where the definition is written', async () => {
  const { model } = await loadModelText(`package P { ${LAMPS} part lamp : Lamp; part def Boat { private import Other::*; attribute v : Real = lamp.w; } part b : Boat; constraint k { b.v >= 20.0 } }`);
  expect(solveFeasible(model!).feasible).not.toBe(false);
});

describe('a machine written elsewhere, in a part that has a feature of the name its guard reads', () => {
  it('says that it did not decide', async () => {
    const { model } = await loadModelText(`package P { attribute lim : ScalarValues::Real = 5.0; state def M { entry; then a; state a; state b; transition first a if lim <= 10.0 then b; }
      part def Base { attribute lim : ScalarValues::Real = 50.0; } part def Spec :> Base { state m : M; } part s : Spec; }`);
    const run = runStateMachine(model!, model!.all().find((e) => e.declaredName === 'm')!.id);
    expect(JSON.stringify(run)).toContain('neither true nor false');
  });
});

it('a start value a special gives by a name of its own is read, though a library has the name too', async () => {
  // `kg` is a feature of K; where H is written it would be the unit.
  const { model } = await loadModelText(`package P { private import ScalarValues::*; private import SI::*; attribute def e1;
    part def H { attribute g : Integer default := 0; attribute y : Integer default := 0; exhibit state st { entry; then s0; state s0 { entry assign y := 1; } state s1; transition t first s1 accept e1 then s0; } }
    part def K :> H { attribute kg : Integer default = 0; attribute :>> g := kg; } part h1 : K; part h2 : K { attribute :>> kg = 3; } attribute c0 : Integer := 3; bind h2.y = c0; }`);
  const { properties } = behaviourReport(model!, { machineId: model!.all().find((e) => e.declaredName === 'st')!.id, pattern: 'pattern=absence, scope=globally, p=g == 3' });
  expect(properties.map((r) => r.claim)).toEqual(['pass', 'fail']); // Of H itself, and of the special.
});

describe('a name in a text that is used elsewhere is what it is where it is written', () => {
  const LAMP = 'private import ScalarValues::*; part def Lamp { attribute w : Real default 5.0; }';
  const claimsOf = async (body: string): Promise<string[]> => (await verifyModel((await loadModelText(`package P { ${LAMP} ${body} }`)).model!, {})).results.map((r) => r.claim);
  it('in a requirement of a definition of another package', async () => {
    const of = (w: string): string => `part lamp : Lamp { attribute :>> w = 9.0; } package Q { part lamp : Lamp { attribute :>> w = 24.0; } requirement def R { subject s : Lamp; require constraint { s.w <= lamp.w } } }
      part big : Lamp { attribute :>> w = ${w}; } requirement r4 : Q::R { subject s = big; }`;
    // Of R by itself, whose lamp has 5 by default, and of r4.
    expect(await claimsOf(of('12.0'))).toEqual(['holds-at-default', 'proved']);
    expect(await claimsOf(of('30.0'))).toEqual(['holds-at-default', 'refuted']);
  });
  const last = async (text: string, name: string): Promise<{ at: string | undefined; run: string }> => {
    const { model } = await loadModelText(text);
    const run = runStateMachine(model!, model!.all().find((e) => e.declaredName === name)!.id);
    return { at: model!.get(run.visited.at(-1)!)?.declaredName, run: JSON.stringify(run) };
  };
  const M = (guard: string): string => `state def M { entry; then a; state a; state b; transition first a if ${guard} then b; }`;
  it('in the guard of a machine, which does not go on by a value further out', async () =>
    expect((await last(`package P { private import ScalarValues::*; attribute x : Real = 9.0; package Q { attribute x : Real = 24.0; ${M('x <= 10.0')} } state st1 : Q::M; }`, 'st1')).at).toBe('a'));
  // `state def Modes` says nothing of it, so that what the name is beside Modes is no matter.
  it.each([
    ['speed', 'private import ISQ::*;'],
    ['m', 'private import SI::*;'],
    ['limit', 'attribute limit : ScalarValues::Real = 5.0;'],
  ])('%s, said by a machine itself, is what its part has: beside its definition `%s`', async (name, beside) => {
    const text = `package P { private import ScalarValues::*; package D { ${beside} state def Modes; }
      part def Drone { attribute ${name} : Real = 30.0; state st1 : D::Modes { entry; then a; state a; state b; transition first a if ${name} > 10.0 then b; } } }`;
    expect((await last(text, 'st1')).at).toBe('b');
  });
  it.each(['private import Other::lamp2; ref part r2 : Lamp = lamp2', 'alias l2 for Other::lamp2; ref part r2 : Lamp = l2'])('what a reference says of the thing an import or an alias gives it: %s', async (ref) => {
    const claims = await claimsOf(`package Other { part lamp2 : Lamp { attribute :>> w default 24.0; } constraint k2 { lamp2.w <= 10.0 } } package Q { ${ref} { attribute :>> w = 7.0; } }`);
    expect(claims.length).toBeGreaterThan(0);
    expect(claims).not.toContain('refuted');
  });
});
