/** The FMI description of a block that inherits, that computes, and that has ports with something in them. */
import { describe, expect, it } from 'vitest';
import { exportFmu, fmiModelDescription, readModelDescriptionFromFmu, sysmlBlockInstance } from '@interop/index';
import { resolveFullName } from '@semantics/bind';
import { propagateValues } from '@semantics/connectors';
import { loadModelText } from '@text/load';
import { drawBlock } from '../support/fmi-blocks';
import { Draw } from '../support/independent/draw';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*; private import ISQ::*; private import SI::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;
const PUMP = `part def Pump { attribute m1 : MassValue default = 5 [kg]; attribute flow : Real default = 2.0; in attribute x : Real; out attribute o : Real; attribute twice : Real = flow * 2.0; attribute seen : Real = x * 2.0; }
  part def Big :> Pump { attribute :>> m1 = 7 [kg]; attribute :>> flow = 3.0; attribute extra : Real = 1.0; } part p3 : Pump { attribute :>> m1 = 9 [kg]; } part p4 : Pump;`;
const described = async (body: string, name: string) => {
  const m = await load(body);
  return fmiModelDescription(m, resolveFullName(m, `P::${name}`, null)!.id);
};

describe('the FMI description', () => {
  it.each([
    ['Pump', { m1: '5', flow: '2', x: '0', o: undefined, twice: '4', seen: undefined }],
    ['p4', { m1: '5', flow: '2', x: '0', o: undefined, twice: '4', seen: undefined }],
    ['p3', { m1: '9', flow: '2', x: '0', o: undefined, twice: '4', seen: undefined }],
    ['Big', { m1: '7', flow: '3', x: '0', o: undefined, twice: '6', seen: undefined, extra: '1' }],
  ])('of %s has what it inherits, at the value of the nearest redefinition', async (name, starts) => {
    const md = await described(PUMP, name);
    expect(Object.fromEntries(md.variables.map((v) => [v.name, v.start]))).toEqual(starts);
  }, 60_000);

  it('calls a private feature as the model does', async () => {
    const md = await described('part def A { private attribute k : Real = 2.0; attribute j : Real = k + 1.0; } part def B :> A { attribute k : Real = 5.0; }', 'B');
    expect(md.variables.map((v) => v.name).sort()).toEqual(['j', 'k', 'k_2']);
    expect(md.variables.find((v) => v.name === 'k')!.start).toBe('5');
    expect(md.xml).not.toContain('private_in');
  });

  it('makes no parameter of a value worked out from others', async () => {
    const md = await described(PUMP, 'Pump');
    const by = Object.fromEntries(md.variables.map((v) => [v.name, `${v.causality} ${v.variability} ${v.initial}`]));
    expect([by.flow, by.twice, by.seen]).toEqual(['parameter fixed undefined', 'calculatedParameter fixed approx', 'local continuous undefined']);
    expect(md.xml.match(/<InitialUnknown /g)).toHaveLength(2);
  }, 60_000);

  it('leaves out a port with features of its own, and says so in the file', async () => {
    const m = await load('port def SigIn { in attribute u : Real; } part def Ctl { port i : SigIn; port c : ~SigIn; in port k : Real; attribute gain : Real = 2.0; attribute label : String = "a<b"; }');
    const id = resolveFullName(m, 'P::Ctl', null)!.id;
    const md = fmiModelDescription(m, id);
    expect(md.variables.map((v) => v.name)).toEqual(['k', 'gain', 'label']);
    expect(md.notes).toEqual([expect.stringMatching(/i, c/)]);
    expect(md.xml).toContain(md.notes[0]!);
    expect(md.xml).toContain('<Start value="a&lt;b"/></String>');
    expect(readModelDescriptionFromFmu(exportFmu(m, id).data)).toBe(md.xml);
  }, 60_000);

  it('leaves the co-simulation of a block its own variables, and lets a computed one be set', async () => {
    const m = await load('part def B { attribute b : Real = 1.0; attribute x : Real = b * 2.0; } part def C :> B { attribute own : Real = 1.0; }');
    const names = (n: string) => sysmlBlockInstance(m, resolveFullName(m, `P::${n}`, null)!.id).variables.map((v) => `${v.name} ${v.causality}`);
    expect(names('B')).toEqual(['b parameter', 'x parameter']);
    expect(names('C')).toEqual(['own parameter']);
  }, 60_000);
});

describe('the FMI description says of a variable what the model says of the feature', () => {
  const variables = async (body: string, name = 'B') => {
    const md = await described(body, name);
    return { notes: md.notes, by: Object.fromEntries(md.variables.map((v) => [v.name, `${v.causality} ${v.type} ${v.start}${v.startDefaulted ? ' by default' : ''}`])) };
  };

  it.each<[string, string, string, Record<string, string>]>([
    ['its own', 'B', 'part def B { attribute k : Integer = 9007199254740993; attribute n : Integer = -9007199254740993; }', { k: 'parameter Int64 9007199254740993', n: 'parameter Int64 -9007199254740993' }],
    ['inherited', 'B', 'part def A { attribute k : Integer = 9007199254740993; } part def B :> A;', { k: 'parameter Int64 9007199254740993' }],
    ['of a redefinition without a keyword', 'B', 'part def A { attribute k : Integer default = 1; } part def B :> A { :>> k = 9007199254740993; }', { k: 'parameter Int64 9007199254740993' }],
    ['of one part', 'b', 'part def A { attribute k : Integer; } part b : A { attribute :>> k = 9223372036854775807; }', { k: 'parameter Int64 9223372036854775807' }],
    ['bound', 'B', 'part def B { attribute k : Integer = 9007199254740993; attribute m : Integer; bind m = k; }', { k: 'parameter Int64 9007199254740993', m: 'calculatedParameter Int64 9007199254740993' }],
    ['worked out', 'B', 'part def B { attribute k : Integer = 9007199254740991; attribute m : Integer = k + 2; }', { k: 'parameter Int64 9007199254740991', m: 'calculatedParameter Int64 9007199254740993' }],
    ['past 64 bits', 'B', 'part def B { attribute k : Integer = 9223372036854775808; }', { k: 'parameter Int64 0 by default' }],
  ])('a whole number past 2^53, %s: its digits, or none', async (_, name, body, by) => {
    expect((await variables(body, name)).by).toEqual(by);
  }, 60_000);

  it('a private feature under the name it has in the model', async () => {
    const two = await variables('part def A { private attribute k : Real = 1.0; } part def B :> A { attribute k : Real = 7.0; attribute m : Real = k; }');
    expect(two.by).toEqual({ k: 'parameter Float64 7', m: 'calculatedParameter Float64 7', k_2: 'parameter Float64 1' });
    // One worked out in it is, too, at what it is here.
    expect((await variables('part def A { attribute q : Real default = 2.0; private attribute j : Real = q * 2.0; } part def B :> A { attribute j : Real = 3.0; attribute :>> q = 5.0; }')).by).toEqual({ q: 'parameter Float64 5', j: 'parameter Float64 3', j_2: 'calculatedParameter Float64 10' });
    expect(two.notes).toEqual(['The variable k_2 is the k of A: no two variables may have one name.']);
    const port = await variables('port def Q { attribute f; } part def A { private port k : Q; } part def B :> A { attribute k : Real = 7.0; }');
    expect(port.notes.join()).toContain('the ports k carry');
  }, 60_000);

  const A = 'part def A { attribute k : Real default = 3.0; attribute j : Real default = k * 2.0; in attribute u : Real; attribute s : Real = u * 2.0; }';
  it.each<[string, string, string, Record<string, string>]>([
    ['through a redefinition', 'B', `${A} part def B :> A { attribute :>> k = 5.0; attribute z :>> j; }`, { k: 'parameter Float64 5', z: 'calculatedParameter Float64 10' }],
    ['through two', 'C', `${A} part def B :> A { attribute z :>> j; } part def C :> B { attribute y :>> z; }`, { y: 'calculatedParameter Float64 6' }],
    ['through one of a part', 'b', `${A} part b : A { attribute z :>> j; }`, { z: 'calculatedParameter Float64 6' }],
    ['from an input', 'B', `${A} part def B :> A { attribute z :>> s; }`, { z: 'local Float64 undefined' }],
    ['through a binding', 'B', 'part def B { attribute k : Real = 3.0; attribute z : Real; bind z = k; }', { k: 'parameter Float64 3', z: 'calculatedParameter Float64 3' }],
    ['through an asserted equation', 'B', 'part def B { attribute k : Real = 3.0; attribute z : Real; assert constraint { z == k * 2.0 } }', { k: 'parameter Float64 3', z: 'calculatedParameter Float64 6' }],
  ])('a value worked out from others is none to set: %s', async (_, name, body, by) => {
    expect((await variables(body, name)).by).toMatchObject(by);
  }, 60_000);

  it('a value of its own is one to set, and one of something in a part of the block is not', async () => {
    expect((await variables(`${A} part def B :> A { attribute :>> j = 5.0; }`)).by.j).toBe('parameter Float64 5');
    expect((await variables('part def E { attribute p : Real = 9.0; } part def B { part e : E; attribute z : Real; bind z = e.p; }')).by).toEqual({ z: 'calculatedParameter Float64 9' });
    // Neither has a value: one may be given one, and the other has it from there.
    expect((await variables('part def B { attribute k : Real; attribute z : Real; bind z = k; }')).by).toEqual({ k: 'parameter Float64 0 by default', z: 'calculatedParameter Float64 undefined' });
    expect((await variables(`${A} part def B :> A { attribute :>> u; }`)).by.u).toBe('input Float64 0 by default');
  }, 60_000);
});

describe('a start of the FMI description is the value the feature has in the exported block', () => {
  const lines = async (body: string, name: string) => {
    const md = await described(body, name);
    return { md, by: Object.fromEntries(md.variables.map((v) => [v.name, `${v.causality} ${v.start}`])) };
  };

  it('where a nested part has another value there', async () => {
    const S6 = `part def I { attribute v : Real default 1.0; }
      part def A { part i : I; attribute z : Real = i.v; attribute y : Real; bind y = i.v; attribute x : Real; assert constraint { x == i.v * 2 }
        attribute q : Real default 4.0; attribute w : Real; assert constraint { w == q * 2.0 } attribute t : Real; bind t = w; }
      part def B :> A { part :>> i { attribute :>> v = 9.0; } attribute :>> q = 5.0; }
      part b : A { part :>> i { attribute :>> v = 9.0; } attribute :>> q = 5.0; }`;
    const worked = (n: number) => `calculatedParameter ${n}`;
    const there = { z: worked(9), y: worked(9), x: worked(18), q: 'parameter 5', w: worked(10), t: worked(10) };
    expect((await lines(S6, 'B')).by).toEqual(there);
    expect((await lines(S6, 'b')).by).toEqual(there);
    expect((await lines(S6, 'A')).by).toEqual({ z: worked(1), y: worked(1), x: worked(2), q: 'parameter 4', w: worked(8), t: worked(8) });
  }, 60_000);

  it('and none, with a note, where an equation hangs on an input without a value', async () => {
    const { md, by } = await lines('part def B { in attribute w : Real; attribute q : Real = 2.0; attribute v3 : Real; assert constraint { v3 == w + q } attribute n : Real; assert constraint { n == q + 1.0 } }', 'B');
    expect(by).toEqual({ w: 'input 0', q: 'parameter 2', v3: 'local undefined', n: 'calculatedParameter 3' });
    expect(md.variables.find((v) => v.name === 'v3')!.description).toContain('no start');
    // None of the three has one: the equation says what v3 is, and the others are the ones to set.
    expect((await lines('part def B { attribute v3 : Real; attribute w : Real; attribute q : Real; assert constraint { v3 == w + q } }', 'B')).by).toEqual({ v3: 'calculatedParameter undefined', w: 'parameter 0', q: 'parameter 0' });
  }, 60_000);

  it('and none where it rests on one the model gives two values', async () => {
    const H = 'part def D { attribute q : Real default = 7.0; } part def H { attribute w : Real; attribute x : Real; attribute j : Real = x * 2.0; part e : D; attribute :>> e.q = 300.0; bind w = e.q; bind x = w; assert constraint { 7.0 == w } } part b : H;';
    for (const name of ['H', 'b']) {
      const { by } = await lines(H, name);
      expect([by.x, by.j], name).toEqual(['calculatedParameter undefined', 'calculatedParameter undefined']);
    }
    // Where equations give one feature two values anywhere, the tool withholds it everywhere: also the -40 that m2 is in p.
    const P = 'part def P { attribute load : Real; attribute m2 : Real = 10.0 - load; assert constraint { load == 1.0 } } part p : P { attribute :>> load; assert constraint { load == 50.0 } }';
    for (const name of ['P', 'p']) expect((await lines(P, name)).by.m2, name).toBe('calculatedParameter undefined');
  }, 60_000);

  it('and names the second of two features of one name', async () => {
    const { md, by } = await lines('part def A1 { attribute k : Real = 1.0; } part def A2 { attribute k : Real = 2.0; } part def B :> A1, A2;', 'B');
    expect(by).toEqual({ k: 'parameter 1' });
    expect(md.notes).toEqual(['Not in this description: the k of A2. The block inherits two, and the variable is the one of A1.']);
    expect(md.xml).toContain(md.notes[0]!);
  }, 60_000);

  it('in the unit of the feature', async () => {
    const { by } = await lines('part def A { attribute m : MassValue default = 5 [g]; attribute j : MassValue = m * 2; attribute h : MassValue; bind h = m; } part def B :> A { attribute :>> m = 7000 [g]; }', 'B');
    expect(by).toEqual({ m: 'parameter 7000', j: 'calculatedParameter 14', h: 'calculatedParameter 7' });
    const times = await lines('part def A { attribute d : DurationValue default = 2 [min]; attribute e : DurationValue = d; } part def B :> A { attribute :>> d = 3 [min]; }', 'B');
    expect(times.by).toEqual({ d: 'parameter 3', e: 'calculatedParameter 180' });
    expect(times.md.variables.map((v) => v.unit)).toEqual(['min', 's']);
  }, 60_000);

  it('for drawn blocks: what the drawing says, and what the table says of the same block with nothing inherited', async () => {
    const drawing = new Draw(20261230);
    const wrong: string[] = [];
    let compared = 0;
    for (let n = 0; n < 40; n++) {
      const d = drawBlock(() => drawing.next());
      const m = (await loadModelText(d.text, { fileName: 'm.sysml' })).model!;
      const block = resolveFullName(m, `P::${d.block}`, null)!.id;
      const md = fmiModelDescription(m, block);
      const table = propagateValues(m);
      for (const [name, { value, causality }] of d.right) {
        const v = md.variables.find((x) => x.name === name)!;
        const start = v.start === undefined || v.startDefaulted === true ? undefined : Number(v.start);
        const listed = table.get(resolveFullName(m, `P::${d.flat}::${name}`, null)!.id);
        // The tool reads no value for some; the description has one wherever the table has for a feature written in the block itself.
        const own = m.get(v.featureId)!.ownerId === block ? table.get(v.featureId) : undefined;
        if (v.causality !== causality || (start !== undefined && (value === undefined || Math.abs(start - value) > 1e-9)) || (start === undefined && own !== undefined)) wrong.push(`${name}: ${v.causality} ${start}, not ${causality} ${value} in\n${d.text}`);
        if (start !== undefined && typeof listed === 'number') compared++;
        if (start !== undefined && typeof listed === 'number' && Math.abs(start - listed) > 1e-9) wrong.push(`${name}: ${start}, in the table ${listed} in\n${d.text}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(200);
  }, 240_000);
});
