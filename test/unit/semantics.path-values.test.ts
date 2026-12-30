/** A value given by a path (`:>> engine.mass = 100`) is read as its nested form, and only where the two say alike. */
import { describe, expect, it } from 'vitest';
import { modelVersionOf } from '../../src/api/evidence';
import { verifyModel } from '../../src/api/verification';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { pathValuesNested, writtenModel } from '../../src/semantics/path-values';
import { parseModel, serializeModel } from '../../src/text';
import { validate } from '../../src/validation/validate';

const DEFS = `part def Cylinder { attribute bore; } part def Engine { attribute mass; part cylinder : Cylinder; }
  part def Vehicle { part engine : Engine; part spare : Engine; attribute dry = 900.0; attribute total = dry + engine.mass; }`;
const model = (body: string, defs = DEFS) => parseModel(`package P { ${defs} ${body} }`).model;
/** The verdict of each named constraint, on the reading the commands use. */
const verdicts = (body: string, defs = DEFS): Record<string, string> => {
  const m = pathValuesNested(model(body, defs));
  return Object.fromEntries(checkConstraints(m).filter((c) => m.get(c.id)?.declaredName).map((c) => [m.get(c.id)!.declaredName!, c.result]));
};

describe('a value given by a path', () => {
  const asserts = 'assert constraint t { total <= 1200.0 } assert constraint e { engine.mass >= 200.0 } assert constraint s { spare.mass <= 1.0 }';
  it.each([
    ['one step', 'attribute :>> engine.mass = 100.0;', 'part :>> engine { attribute :>> mass = 100.0; }'],
    ['a sibling step beside it', 'attribute :>> engine.mass = 100.0; attribute :>> engine.cylinder.bore = 3.0;', 'part :>> engine { attribute :>> mass = 100.0; part :>> cylinder { attribute :>> bore = 3.0; } }'],
    ['into a step the owner redefines itself', 'part :>> engine { part :>> cylinder { attribute :>> bore = 3.0; } } attribute :>> engine.mass = 100.0;', 'part :>> engine { part :>> cylinder { attribute :>> bore = 3.0; } attribute :>> mass = 100.0; }'],
  ])('answers as its nested form does: %s', (_, path, nested) => {
    const b = `${asserts} assert constraint b { engine.cylinder.bore == 3.0 }`;
    const read = verdicts(`part car : Vehicle { ${path} ${b} }`);
    expect(read).toEqual(verdicts(`part car : Vehicle { ${nested} ${b} }`));
    expect(read).toMatchObject({ t: 'satisfied', e: 'violated', s: 'unknown' });
  });

  it('is read through a type, and in a part the owner declares itself', () => {
    expect(verdicts('part def Sport :> Vehicle { attribute :>> engine.mass = 100.0; } part car : Sport { assert constraint e { engine.mass >= 200.0 } }').e).toBe('violated');
    expect(verdicts('part car { part engine : Engine; attribute :>> engine.mass = 100.0; assert constraint e { engine.mass >= 200.0 } }').e).toBe('violated');
  });

  it('and `:>> m` is no path where the type that has m is declared in the owner itself', () => {
    const own = 'attribute :>> m = 9.0; assert constraint nine { m == 9 } assert constraint five { m == 5 }';
    const base = 'part def Base { attribute m : ScalarValues::Real default = 5.0; }';
    const right = { nine: 'satisfied', five: 'violated', outside: 'satisfied' };
    expect(verdicts('part b : B; assert constraint outside { b.m == 9 }', `part def B :> B::Base { ${base} ${own} }`)).toEqual(right);
    expect(verdicts(`part b : b::Base { ${base} ${own} } assert constraint outside { b.m == 9 }`, '')).toEqual(right);
    const root = pathValuesNested(parseModel(`part b : b::Base { ${base} ${own} } assert constraint outside { b.m == 9 }`).model);
    expect(Object.fromEntries(checkConstraints(root).map((c) => [root.get(c.id)!.declaredName, c.result]))).toEqual(right);
  });

  // Where the nested form would say something else, or a name in the value would be looked up elsewhere, nothing is decided.
  const e = 'assert constraint e { engine.mass >= 200.0 }';
  it.each([
    ['the type states a value, which a path does not override', `part car : Vehicle { attribute :>> engine.mass = 100.0; ${e} }`, DEFS.replace('attribute mass;', 'attribute mass default = 300.0;')],
    ['two paths, of the general and the special', `part def Sport :> Vehicle { attribute :>> engine.mass = 120.0; } part car : Sport { attribute :>> engine.mass = 100.0; ${e} }`, DEFS],
    ['the nested form beside it', `part car : Vehicle { part :>> engine { attribute :>> mass = 300.0; } attribute :>> engine.mass = 100.0; ${e} }`, DEFS],
    ['two paths in one place', `part car : Vehicle { attribute :>> engine.mass = 100.0; attribute :>> engine.mass = 300.0; ${e} }`, DEFS],
    ['a value below it', `part def Sport :> Vehicle { attribute :>> engine.mass = 120.0; } part car : Sport { part :>> engine { attribute :>> mass = 100.0; } ${e} }`, DEFS],
    ['a name of its own', `part car : Vehicle { attribute m2 :>> engine.mass = 100.0; ${e} }`, DEFS.replace('attribute mass;', 'attribute mass = 300.0;')],
    ['two engines', `part car : Vehicle { attribute :>> engine.mass = 100.0; ${e} }`, DEFS.replace('part engine : Engine;', 'part engine : Engine [2];')],
    ['a value with a name in it', `part car : Vehicle { attribute :>> engine.mass = dry; ${e} }`, DEFS],
  ])('is not read where the two differ, nor read past: %s', (_, body, defs) => {
    expect(verdicts(body, defs).e).toBe('unknown');
  });

  it('leaves the model, its save and its digest as written; without a path the model is its own reading', () => {
    const m = model(`part car : Vehicle { attribute :>> engine.mass = 100.0; ${e} }`);
    const [text, digest, size] = [serializeModel(m), modelVersionOf(m).graph, m.all().length];
    const reading = pathValuesNested(m);
    expect(reading).not.toBe(m);
    expect(pathValuesNested(m), 'made once for a revision').toBe(reading);
    expect(pathValuesNested(reading)).toBe(reading);
    expect(writtenModel(reading)).toBe(m);
    expect([serializeModel(m), modelVersionOf(m).graph, m.all().length, modelVersionOf(reading).graph]).toEqual([text, digest, size, digest]);
    expect(text).toContain(':>> engine.mass = 100.0');
    m.rename(m.all().find((x) => x.declaredName === 'car')!.id, 'van');
    expect(pathValuesNested(m), 'an edit makes a new one').not.toBe(reading);
    const plain = model('part car : Vehicle;');
    expect(pathValuesNested(plain)).toBe(plain);
  });

  it('reaches the page’s findings and `verify`, each at an element the model has', async () => {
    const m = model(`requirement def Tiny { subject v : Vehicle; require constraint { v.engine.mass <= 50.0 } } part car : Vehicle { attribute :>> engine.mass = 100.0; ${e} } part ok : Vehicle { attribute :>> engine.mass = 40.0; } satisfy requirement a : Tiny by car;`);
    const found = validate(m).filter((d) => ['constraint-violation', 'target-by-specialisation'].includes(d.ruleId));
    expect(found.some((d) => d.severity === 'warning' && d.message.includes('Constraint violated'))).toBe(true);
    expect(found.every((d) => d.elementId === undefined || m.has(d.elementId))).toBe(true);
    const report = await verifyModel(m, { engine: 'literal' });
    expect(JSON.stringify(report)).toContain(modelVersionOf(m).graph);
  });
});
