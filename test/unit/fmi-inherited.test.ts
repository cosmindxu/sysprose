/** The FMI description of a block that inherits, that computes, and that has ports with something in them. */
import { describe, expect, it } from 'vitest';
import { exportFmu, fmiModelDescription, readModelDescriptionFromFmu, sysmlBlockInstance } from '@interop/index';
import { resolveFullName } from '@semantics/bind';
import { loadModelText } from '@text/load';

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
    ['p4', { m1: '5', flow: '2', x: '0', o: undefined, twice: undefined, seen: undefined }],
    ['p3', { m1: '9', flow: '2', x: '0', o: undefined, twice: undefined, seen: undefined }],
    ['Big', { m1: '7', flow: '3', x: '0', o: undefined, twice: undefined, seen: undefined, extra: '1' }],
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
    // 9007199254740993 is no number of this program, so it cannot tell what this is.
    ['worked out', 'B', 'part def B { attribute k : Integer = 9007199254740991; attribute m : Integer = k + 2; }', { k: 'parameter Int64 9007199254740991', m: 'calculatedParameter Int64 undefined' }],
    ['past 64 bits', 'B', 'part def B { attribute k : Integer = 9223372036854775808; }', { k: 'parameter Int64 0 by default' }],
  ])('a whole number past 2^53, %s: its digits, or none', async (_, name, body, by) => {
    expect((await variables(body, name)).by).toEqual(by);
  }, 60_000);

  it('a private feature under the name it has in the model', async () => {
    const two = await variables('part def A { private attribute k : Real = 1.0; } part def B :> A { attribute k : Real = 7.0; attribute m : Real = k; }');
    expect(two.by).toEqual({ k: 'parameter Float64 7', m: 'calculatedParameter Float64 7', k_2: 'parameter Float64 1' });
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

  it('a value of its own, or of something outside the block, is one to set', async () => {
    expect((await variables(`${A} part def B :> A { attribute :>> j = 5.0; }`)).by.j).toBe('parameter Float64 5');
    expect((await variables('part def E { attribute p : Real = 9.0; } part def B { part e : E; attribute z : Real; bind z = e.p; }')).by).toEqual({ z: 'parameter Float64 9' });
    // Neither has a value: each may be given one.
    expect((await variables('part def B { attribute k : Real; attribute z : Real; bind z = k; }')).by).toEqual({ k: 'parameter Float64 0 by default', z: 'parameter Float64 0 by default' });
    expect((await variables(`${A} part def B :> A { attribute :>> u; }`)).by.u).toBe('input Float64 0 by default');
  }, 60_000);
});
