/**
 * What the model says and the axioms leave out: a usage that subsets another, states a value of its own, and stands where an
 * instance reads the other one otherwise; or an asserted relation read through such a usage. Whether the axioms hold together
 * with it is unknown, so nothing is proved about what it is about. A question that reads nothing of it is answered.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { verifyModel } from '@api/index';
import { twoValues } from '../support/independent/two-values';

const PROVED = 'proved';
const REFUTED = 'refuted';
const OPEN = 'inconclusive';

/** Each row `verify` lists, by the name the report gives it: what is claimed of it. */
async function claimsOf(text: string): Promise<Record<string, string>> {
  const { model } = await loadModelText(text);
  const { results } = await verifyModel(model!, { engine: 'smt' });
  return Object.fromEntries(results.map((r) => [r.clause.qualifiedName, [PROVED, REFUTED].find((w) => w === r.claim) ?? OPEN]));
}

/** {@link claimsOf} a package P that holds `body`, its rows named from the package on. */
async function claims(body: string): Promise<Record<string, string>> {
  const all = await claimsOf(`package P { private import ScalarValues::*; ${body} }`);
  return Object.fromEntries(Object.entries(all).map(([name, claim]) => [name.replaceAll('P::', ''), claim]));
}

describe('a proof beside something the axioms leave out', () => {
  it('is given for a part that has nothing to do with a value of a package said twice', async () => {
    expect(await claims(`attribute base : Real; attribute top : Real; attribute bottom : Real;
      attribute ratio :> base = top / bottom;
      requirement def Economy { attribute required :> ratio; attribute actual :> ratio; require constraint { actual >= required } }
      requirement city : Economy { attribute :>> required = 10.0; }
      part bolt { attribute d1 : Real = 14.0; attribute d2 : Real = 14.0; constraint same { d1 == d2 } constraint less { d1 < d2 } }
      constraint reads { ratio <= 5.0 } constraint readsBase { base <= 5.0 } constraint readsCity { city.required >= 10.0 }`)).toMatchObject({
      'bolt::same': PROVED, 'bolt::less': REFUTED, reads: OPEN, readsBase: OPEN, readsCity: OPEN,
    });
  });

  it('is not given in the part the statement stands in, nor in an instance of it', async () => {
    const got = await claims(`part def T0 { attribute load : Real default = 1.0; }
      part def W { attribute x : Real = 3.0; part p1 : T0; part p2 :> p1 { attribute :>> load = 2.0; } constraint cx { x <= 5.0 } }
      part w : W { part :>> p1 { attribute :>> load = 50.0; } }
      part def V :> W { constraint cv { x <= 5.0 } }
      part sys { part inner : W; attribute n : Real = 1.0; constraint cs { inner.x <= 5.0 } constraint cn { n <= 5.0 } }
      part def Z { attribute y : Real = 3.0; constraint cy { y <= 5.0 } constraint no { y > 5.0 } }
      part z : Z; part t : T0 { attribute :>> load = 3.0; constraint ct { load <= 5.0 } }
      constraint wx { w.x <= 5.0 } constraint wp { w.p2.load <= 5.0 } constraint zy { z.y <= 5.0 }`);
    expect(got).toMatchObject({ 'W::cx': OPEN, 'V::cv': OPEN, 'sys::cs': OPEN, wx: OPEN, wp: OPEN });
    expect(got).toMatchObject({ 'sys::cn': PROVED, 'Z::cy': PROVED, 'Z::no': REFUTED, zy: PROVED });
  });

  it('is given over the ends of an interface that says something else of its own', async () => {
    const got = await claims(`port def N { attribute dia : Real; } port def C { port p : N [2]; }
      interface def F { end a : N; end b : N; attribute torque : Real; constraint same { a.dia == b.dia } }
      interface def H { end n : C; end s : C; interface f : F [2] connect a ::> n.p to b ::> s.p; }
      part assy {
        part w { port c : C { port :>> p { attribute :>> dia = 14.0; } port p1 [1] :> p; } }
        part u { port c : C { port :>> p { attribute :>> dia = 14.0; } port p1 [1] :> p; } }
        interface h : H connect n ::> w.c to s ::> u.c {
          interface f1 :> f connect a ::> n.p1 to b ::> s.p1 { attribute :>> torque = 5.0; constraint low { torque <= 6.0 } } } }`);
    expect(got).toMatchObject({ 'F::same in assy::h::f1': PROVED, 'assy::h::f1::low': OPEN });
  });

  it('is not given of a part an assertion that is left out reads through a reference', async () => {
    const got = await claims(`part def T0 { attribute load : Real default = 1.0; } part def O { attribute x : Real; attribute twice : Real = 2.0 * x; }
      part def W { part p1 : T0; part p2 :> p1 { attribute extra : Real = 3.0; } ref part o : O; assert constraint a { p2.load + p2.extra <= o.twice } }
      part o1 : O { attribute :>> x = 5.0; } part w : W { part :>> p1 { attribute :>> load = 50.0; } ref part :>> o = o1; }
      part free { attribute y : Real = 5.0; constraint far { y <= 7.0 } }
      constraint near { o1.x <= 7.0 } constraint through { o1.twice <= 11.0 }`);
    expect(got).toMatchObject({ near: OPEN, through: OPEN, 'free::far': PROVED });
  });

  it('is right in random models that may state a value twice, and not given where that makes a contradiction', async () => {
    const wrong: string[] = [];
    const seen = { definite: 0, contradicted: 0 };
    for (let seed = 1; seed <= 40; seed += 1) {
      const { text, asked } = twoValues(seed);
      const got = await claimsOf(text);
      for (const { row, truth, contradicted } of asked) {
        const said = got[row];
        if (contradicted) seen.contradicted += 1;
        if (said === OPEN) continue;
        seen.definite += 1;
        if (contradicted || said !== { T: PROVED, F: REFUTED, '-': OPEN }[truth]) wrong.push(`seed ${seed}: ${row} is ${said}, ${contradicted ? 'beside a contradiction' : `not ${truth}`}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(seen.definite).toBeGreaterThan(80);
    expect(seen.contradicted).toBeGreaterThan(30);
  }, 300_000);
});
