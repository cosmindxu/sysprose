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
