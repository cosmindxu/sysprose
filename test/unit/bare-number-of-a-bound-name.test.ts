/**
 * A bare number beside a quantity is read where the value of that is written in the SI unit of its kind. What a binding makes one with
 * such a value, and what is computed from it, is no other value: `a > 50` says as little as `d > 50` where a is bound to d at 70 [cm].
 * A name that declares a unit itself is read in that.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '@api/sdk';
import { verifyModel } from '@api/verification';
import { checkConstraintsNumeric } from '@semantics/index';
import { loadModelText } from '@text/load';

const word = (r: string): string => (/^(satisfied|holds|proved|holds-at-values|holds-at-default)$/.test(r) ? 'T' : /^(violated|refuted)$/.test(r) ? 'F' : '-');

async function says(text: string, relation: string): Promise<Record<string, string | undefined>> {
  const m = (await loadModelText(`package P { private import SI::*; private import ISQ::*; ${text} constraint k { ${relation} } }`)).model!;
  const isK = (id: string): boolean => m.get(id)?.declaredName === 'k';
  const proved = async (engine: 'literal' | 'smt') => word((await verifyModel(m, { engine })).results.find((r) => r.clause.qualifiedName === 'P::k')!.claim);
  return {
    check: word(new ModelApi(m).checkConstraints().find((r) => isK(r.id))!.result),
    numeric: word(checkConstraintsNumeric(m).find((r) => isK(r.id))!.result),
    literal: await proved('literal'),
    smt: await proved('smt'),
  };
}
const all = (v: string) => ({ check: v, numeric: v, literal: v, smt: v });
const D = 'attribute d : LengthValue = 70 [cm]; attribute a : LengthValue;';

describe('a bare number beside a name that a binding gives its value', () => {
  it.each([
    ['bound to it', `${D} bind a = d;`, 'a > 50'],
    ['bound from it', `${D} bind d = a;`, 'a > 50'],
    ['by two bindings', `${D} attribute b : LengthValue; bind a = b; bind b = d;`, 'a > 50'],
    ['a value of the bound one', `${D} bind a = d; attribute x : LengthValue = a;`, 'x > 50'],
    ['computed from the bound one', `${D} bind a = d; attribute x : LengthValue = a * 2;`, 'x > 50'],
    ['in a part', 'attribute d : LengthValue = 70 [cm]; part def B { attribute a : LengthValue; } part p : B; bind p.a = d;', 'p.a > 50'],
    ['in a definition', `part def B { ${D} bind a = d; } part p : B;`, 'p.a > 50'],
    ['in a definition, with the value of a part', 'part def B { attribute a : LengthValue; attribute d : LengthValue; bind a = d; } part p : B { attribute :>> d = 70 [cm]; }', 'p.a > 50'],
    ['by a reference to the part', 'attribute d : LengthValue = 70 [cm]; part def B { attribute a : LengthValue; } part p : B; ref part r : B = p; bind r.a = d;', 'p.a > 50'],
  ])('is not judged: %s', async (_, text, relation) => {
    expect(await says(text, relation)).toEqual(all('-'));
  }, 60_000);

  it.each([
    ['a number with its unit', `${D} bind a = d;`, 'a > 50 [cm]'],
    ['no number', `${D} bind a = d;`, 'a == d'],
    ['zero', `${D} bind a = d;`, 'a > 0'],
    ['the value in metres', 'attribute d : LengthValue = 70 [m]; attribute a : LengthValue; bind a = d;', 'a > 50'],
    ['another part bound to centimetres', 'attribute d : LengthValue = 70 [cm]; part def B { attribute a : LengthValue; } part q : B; bind q.a = d; part p : B { attribute :>> a = 60 [m]; }', 'p.a > 50'],
  ])('is judged as before: %s', async (_, text, relation) => {
    expect(await says(text, relation)).toEqual(all('T'));
  }, 60_000);

  // Its own declaration says metres, and what the binding carries is converted to them: 0.7 there.
  it.each([
    ['a default that gives way', 'attribute d : LengthValue = 70 [cm]; attribute a : LengthValue default = 1 [m]; bind a = d;'],
    ['a value of the same length', 'attribute d : LengthValue = 70 [cm]; attribute a : LengthValue = 0.7 [m]; bind a = d;'],
  ])('is read in the unit the name declares itself: %s', async (_, text) => {
    expect([await says(text, 'a > 50'), await says(text, 'a > 0.5')]).toEqual([all('F'), all('T')]);
  }, 60_000);
});
