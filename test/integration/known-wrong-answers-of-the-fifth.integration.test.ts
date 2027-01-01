/**
 * The wrong answers that the release of 31 December 2026 listed in docs/CHANGES.md, each with the answers beside it that have to stay.
 * Solve's answer on two limits of a square is held by test/unit/semantics.solver-strict-band.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { checkConstraintsNumeric, solveFeasible } from '@semantics/index';
import { loadModelText } from '@text/load';
import { certain } from '../support/certain';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' })).model!;

describe('Solve, where a part that need not be there contradicts itself', () => {
  const S = (many: string, more = ''): string => `part def S { attribute k : Real; part h ${many} { attribute m : Real = 7.0; assert constraint { m <= 5.0 } } } ${more}`;
  const s = 'part s : S { attribute :>> k = 1.0; }';
  const OWN = 'part def H { attribute m : Real = 7.0; assert constraint { m <= 5.0 } }';
  const UNDECIDED = [false, false];
  const NONE = [false, true];
  it.each<[string, string, boolean[]]>([
    ['a part [0..1]', S('[0..1]', s), UNDECIDED],
    ['one of a type that says it', `${OWN} part def S { part h : H [0..1]; } part s : S;`, UNDECIDED],
    ['a part that has to be there', S('[1]', s), NONE],
    ['a special that says that there is one', S('[0..1]', 'part def S1 :> S { part :>> h [1]; } part s : S1;'), NONE],
    ['a type that another part is of too', `${OWN} part def S { part h : H [0..1]; } part s : S; part one : H;`, NONE],
    ['a type that no part is of', OWN, NONE],
    ['a contradiction beside it', S('[0..1]', `${s} part t { attribute n : Real = 3.0; assert constraint { n <= 2.0 } }`), NONE],
  ])('%s', async (_, body, answer) => {
    const r = solveFeasible(await load(body));
    expect([r.feasible, r.decided]).toEqual(answer);
  }, 60_000);

  it('is asked of the part itself as of one that is there', async () => {
    const m = await load(S('[0..1]', s));
    const h = m.ofKind('PartUsage').find((e) => e.declaredName === 'h' && e.attrs.isLibrary !== true)!;
    const r = solveFeasible(m, { scopeId: h.id });
    expect([r.feasible, r.decided]).toEqual(NONE);
  }, 60_000);
});

describe('verify, with a binding of two parts of a package written in a type', () => {
  const PARTS = `part def A { attribute o : Real = 5.0; } part def B { attribute k : Real; } part a : A; part b : B;
    requirement r { subject x : B; require constraint { x.k <= 6.0 } } satisfy r by b;`;
  const PROVED = ['smt: proved r in b'];
  it.each<[string, string, string[]]>([
    ['that nothing is of', 'part def H { bind b.k = a.o; }', []],
    ['that only a part [0..1] is of', 'part def H { bind b.k = a.o; } part h : H [0..1];', []],
    ['that a part is of', 'part def H { bind b.k = a.o; } part h : H;', PROVED],
    ['and in the package itself', 'bind b.k = a.o;', PROVED],
  ])('%s', async (_, body, answer) => {
    expect((await certain(`${PARTS} ${body}`)).filter((word) => word.startsWith('smt'))).toEqual(answer);
  }, 60_000);
});

describe('two references that may be one thing through a part of it', () => {
  const box = (chosen: string): string => `port def Socket { attribute voltage : Real default = 50.0; } part def Lamp { port in1 : Socket; }
    part def Box { attribute amp : Real default = 4.0; part lamp : Lamp; part two : Lamp;
      ref part r1 : Lamp = if amp > 0.0 ? ${chosen} { port :>> in1 { attribute :>> voltage = 3.0; } }
      ref port r0 : Socket = lamp.in1 as Socket { attribute :>> voltage = 38.0; } }
    part b : Box; requirement r { subject s : Box; require constraint { s.r0.voltage >= 20.0 } } satisfy r by b;`;
  it('have no number where each states another', async () => {
    expect((await certain(box('lamp else two'))).filter((word) => /\br\b/.test(word))).toEqual([]);
  }, 60_000);
  it('have each its own where they are two', async () => {
    expect(await certain(box('two else lamp'))).toContain('smt: proved r in b');
  }, 60_000);
});

describe('check, of a type with a default that a binding of the type gives another number', () => {
  const sys = (o: string, asked = 'b.k <= 3.0'): string => `part def O { attribute o : Real${o}; } part def B { attribute k : Real default 2.0; }
    part def Sys { part a : O; part b : B; bind b.k = a.o; assert constraint { ${asked} } }`;
  it.each<[string, string, string]>([
    ['that is not known', sys(''), 'unknown'],
    ['that is not known, where the default breaks the limit', sys('', 'b.k <= 1.0'), 'unknown'],
    ['that one part states', `${sys('')} part s : Sys { part :>> a { attribute :>> o = 5.0; } }`, 'unknown'],
    ['that is stated in the type', sys(' = 2.5'), 'satisfied'],
    ['and without the binding', sys('').replace('bind b.k = a.o;', ''), 'satisfied'],
  ])('%s', async (_, body, result) => {
    expect(checkConstraintsNumeric(await load(body))[0]!.result).toBe(result);
  }, 60_000);
});
