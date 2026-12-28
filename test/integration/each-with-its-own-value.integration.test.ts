/**
 * What an asserted equation gives a feature is asked of each part that puts another value into it: of several such parts only the
 * first was asked, and what is false of the second passed for all of them.
 */
import { describe, expect, it } from 'vitest';
import { validate } from '../../src/validation';
import { verifyModel } from '../../src/api/verification';
import { load } from '../support/asked-of-systems';

const BOAT = 'part def Boat { attribute a : Real default 12.0; attribute b : Real; assert constraint { b == a } constraint lit { b >= 12.0 } }';

const forms: [string, string][] = [
  ['two parts', `${BOAT} part fine : Boat { attribute :>> a = 13.0; } part slow : Boat { attribute :>> a = 10.0; }`],
  ['the other one first', `${BOAT} part slow : Boat { attribute :>> a = 10.0; } part fine : Boat { attribute :>> a = 13.0; }`],
  ['two special definitions', `${BOAT} part def Fine :> Boat { attribute :>> a = 13.0; } part def Slow :> Boat { attribute :>> a = 10.0; }`],
  ['one part down', `${BOAT} part def H { part e : Boat; } part fine : H { part :>> e { attribute :>> a = 13.0; } } part slow : H { part :>> e { attribute :>> a = 10.0; } }`],
  [
    'an equation of two steps',
    `part def Boat { attribute a : Real default 12.0; attribute b : Real; attribute c : Real; assert constraint { b == a } assert constraint { c == b + 1.0 } constraint lit { c >= 13.0 } }
     part fine : Boat { attribute :>> a = 13.0; } part slow : Boat { attribute :>> a = 10.0; }`,
  ],
  [
    'an asserted sum',
    `part def W { attribute m : Real default 4.0; } part def Boat { part w1 : W; part w2 : W; attribute b : Real; assert constraint { b == w1.m + w2.m } constraint lit { b <= 10.0 } }
     part fine : Boat { part :>> w1 { attribute :>> m = 5.0; } } part slow : Boat { part :>> w1 { attribute :>> m = 7.0; } }`,
  ],
];

describe('an equation that gives each part a value of its own', () => {
  it.each(forms)('%s', async (_, body) => {
    const model = await load(body);
    const violated = validate(model).filter((d) => ['constraint-violation', 'constraint-by-instance', 'target-by-specialisation'].includes(d.ruleId) && d.severity === 'warning');
    expect(violated).toHaveLength(1);
    const proofs = (await verifyModel(model, { engine: 'smt' })).results;
    const of = (part: RegExp) => proofs.filter((r) => part.test(r.clause.qualifiedName)).map((r) => r.discharged);
    expect(of(/slow/i)).toEqual([false]);
    expect(of(/fine/i)).toEqual([true]);
  });
});
