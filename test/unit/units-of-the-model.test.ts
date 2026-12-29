/**
 * Units are what the library and the model say they are: every name of a unit in the library's own files against its definition
 * there, and a unit the model declares itself under a name this tool has another unit by.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ModelApi } from '@api/index';
import { verifyModel } from '@api/verification';
import { checkConstraintsNumeric } from '@semantics/solver';
import { resolveUnit } from '@semantics/units';
import { loadModelText } from '@text/load';
import { validate } from '@validation/index';
import { libraryUnits } from '../support/independent/library-units';

/** Where the library's own text is, as the test of the corpus has it. */
const LIBRARY_UNITS = resolve(process.env.SYSML_CORPUS_ROOT ?? resolve(homedir(), '.stdlib-src/sysml.library'), 'Domain Libraries/Quantities and Units');

const powers = (name: string): number[] | undefined => {
  const d = resolveUnit(name)?.dimension;
  return d && [d.L, d.M, d.T, d.I, d.Th, d.N, d.J];
};

/** What the four readers say of each constraint of `T`: check, numeric, both engines. */
async function readers(body: string): Promise<{ said: Record<string, string>; findings: string[] }> {
  const text = `package P { private import ScalarValues::*; private import ISQ::*; private import SI::*; private import MeasurementReferences::*;\n${body}\n}`;
  const { model } = await loadModelText(text, { fileName: 'm.sysml' });
  const said: Record<string, string> = {};
  const put = (name: string, word: string): void => void (said[name] = (said[name] ?? '') + (/^(satisfied|proved|holds-at-values)$/.test(word) ? 'T' : /^(violated|refuted)$/.test(word) ? 'F' : '-'));
  const nameOf = (id: string): string => model!.get(id.split('@')[0]!)!.declaredName!;
  for (const c of new ModelApi(model!).checkConstraints()) put(nameOf(c.id), c.result);
  for (const c of checkConstraintsNumeric(model!)) put(nameOf(c.id), c.result);
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model!, { engine })).results) put(r.clause.qualifiedName.split('::').at(-1)!, r.claim);
  return { said, findings: validate(model!).map((d) => d.message) };
}
const gallon = 'VolumeUnit { :>> unitConversion : ConversionByConvention { :>> referenceUnit = L; :>> conversionFactor = 4.54609; } }';

describe('the names of units in the library', () => {
  it('each name read has the dimension its definition gives', { skip: !existsSync(LIBRARY_UNITS) }, () => {
    const units = libraryUnits(Object.fromEntries(['SI', 'USCustomaryUnits'].map((pkg) => [pkg, readFileSync(resolve(LIBRARY_UNITS, `${pkg}.sysml`), 'utf8')])));
    const names = units.flatMap((u) => [u.name, u.short].filter((n): n is string => n !== undefined).map((n) => ({ n, said: u.said.powers })));
    const read = names.filter(({ n }) => powers(n) !== undefined);
    expect(read.length).toBeGreaterThan(350);
    expect(read.filter(({ n, said }) => powers(n)!.join() !== said.join()).map(({ n }) => n)).toEqual([]);
  });

  it('everything after `per` is divided by', () => {
    for (const [words, signs] of [
      ['joule per kilogram kelvin', 'J/(kg*K)'],
      ['joule per kilogram per kelvin', 'J/(kg*K)'],
      ['coulomb per kilogram second', 'C/(kg*s)'],
      ['joule per mole kelvin', 'J/(mol*K)'],
      ['metre squared per volt second', 'm^2/(V*s)'],
      ['watt per metre kelvin', 'W/(m*K)'],
      ['metre per second squared', 'm/s^2'],
      ['watt hour per kilogram', 'W*h/kg'],
    ]) {
      expect(powers(words!), words).toEqual(powers(signs!));
      expect(resolveUnit(words!)!.factorToSI, words).toBeCloseTo(resolveUnit(signs!)!.factorToSI, 9);
    }
    expect(resolveUnit('joule per kilogram*kelvin')).toBeUndefined();
  });
});

describe('a unit the model declares itself under a name this tool has', () => {
  const relations = 'constraint t { v == 4.54609 [L] } constraint f { v == 3.785411784 [L] } constraint same { v <= 2.0 [gal] }';
  it.each([
    ['in the part itself', `attribute <gal> imperial : ${gallon} part def T { attribute v : VolumeValue = 1.0 [gal]; ${relations} }`],
    ['inherited', `attribute <gal> imperial : ${gallon} part def G { attribute v : VolumeValue = 1.0 [gal]; } part def T :> G { ${relations} }`],
    ['by its long name', `attribute gal : ${gallon} part def T { attribute v : VolumeValue = 1.0 [gal]; ${relations} }`],
    ['by an import and a path', `package Q { public import MeasurementReferences::*; public import ISQ::*; public import SI::*; attribute <gal> imperial : ${gallon} } part def T { attribute v : VolumeValue = 1.0 [Q::gal]; ${relations.replace('[gal]', '[Q::gal]')} }`],
    ['in a formula', `attribute <gal> imperial : ${gallon} part def T { attribute v : VolumeValue = 0.5 * 2.0 [gal]; ${relations} }`],
  ])('is not read as the tool’s: %s', async (_, body) => {
    const { said, findings } = await readers(body);
    expect([said.t, said.f]).toEqual(['----', '----']);
    expect(said.same).not.toContain('F');
    expect(findings.some((m) => /names a unit this model declares itself/.test(m))).toBe(true);
  });

  it('an alias of another unit of the library', async () => {
    const { said } = await readers('alias t for SI::g; part def T { attribute v : MassValue = 3.0 [t]; constraint c { v == 3.0 [g] } constraint d { v == 3000.0 [kg] } }');
    expect([said.c, said.d]).toEqual(['----', '----']);
  });

  it('one that says what the tool says is read as before', async () => {
    const { said } = await readers(`attribute <Wh> 'watt hour' : EnergyUnit = W*h; attribute <mi> mile : LengthUnit { :>> unitConversion : ConversionByConvention { :>> referenceUnit = m; :>> conversionFactor = 1609.344; } }
      part def T { attribute e : EnergyValue = 1.0 [Wh]; attribute d : LengthValue = 1.0 [mi]; attribute t : Real = 2.0; attribute s : DurationValue = 5 [s];
        constraint a { e == 3600.0 [J] } constraint b { d == 1609.344 [m] } constraint c { s == 5000.0 [ms] } }`);
    expect(said).toEqual({ a: 'TTTT', b: 'TTTT', c: 'TTTT' });
  });

  it('one of another package that no import brings in changes nothing', async () => {
    const { said } = await readers(`package Q { private import MeasurementReferences::*; attribute <nm> nauticalMile : LengthUnit { :>> unitConversion : ConversionByConvention { :>> referenceUnit = m; :>> conversionFactor = 1852.0; } } }
      part def T { attribute d : LengthValue = 1.0 [nm]; constraint c { d < 1.0 [mm] } }`);
    expect(said.c).toBe('TTTT');
  });
});

describe('two numbers in units that are not converted', () => {
  it('are not compared', async () => {
    const { said } = await readers(`part def T { constraint a { 2.0 [bar] == 2.0 [Btu] } constraint b { 180.0 ['°'] == 180.0 } constraint c { 2.0 [bar] == 2.0 } constraint d { 2.0 [bar] <= 2.0 [Btu] } constraint e { 2.0 [m] == 2.0 [m] } }`);
    expect(said).toEqual({ a: '----', b: '----', c: '----', d: '----', e: 'TTTT' });
  });
});
