/**
 * What an interface that a part inherits asserts of the ports of that part.
 *
 * L says that y is x and one more; `interface l : L connect o to i;` in E says it of the ports of every E, and so of every F that
 * specialises E (SysML v2 7.13, KerML 8.4.3: a special has the features of its general). F says `o.v + 2.0 * i.v > 2.0`. By hand,
 * with o.v = i.v - 1.0, that is i.v > 1.0: no F has an i.v of 0.5, and one of 1.5 can be. Read in E alone, the interface left the
 * ports of F free, and `consistency` had an F with 0.5.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, consistencyReport, refinementReport, verifyModel } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

const HEAD = `private import ScalarValues::*; port def O { attribute v : Real; } port def I { attribute v : Real; }
  interface def L { end port x : O; end port y : I; assert constraint { y.v == x.v + 1.0 } }
  interface def Gap { end port x : O; end port y : I; attribute gap : Real = y.v - x.v; assert constraint { gap == 1.0 } }
  part def Pair { ref port x : O; ref port y : I; assert constraint { y.v == x.v + 1.0 } }`;
const E = (l = 'interface l : L connect o to i;'): string => `part def E { port o : O; port i : I; ${l} }`;
const SAYS = 'assert constraint { o.v + 2.0 * i.v > 2.0 }';
const load = async (body: string) => (await loadModelText(`package P { ${HEAD} ${body} }`, { fileName: 'm.sysml' })).model!;
/** Can one of `kind` have an i.v of at most `most`? */
const canBe = async (body: string, kind: string, most: string, i = 'e.i.v'): Promise<string> => {
  const { groups } = await consistencyReport(await load(`${body} requirement r1 { subject e : ${kind}; require constraint { ${i} <= ${most} } }`));
  expect(groups).toHaveLength(1);
  return groups[0]!.outcome;
};

describe('an inherited interface is said of the ports of the special', () => {
  const MODELS: [string, string, string?, string?][] = [
    ['the general itself', `part def E { port o : O; port i : I; interface l : L connect o to i; ${SAYS} }`, 'E'],
    ['a special', `${E()} part def F :> E { ${SAYS} }`],
    ['a special of a special', `${E()} part def F0 :> E; part def F :> F0 { ${SAYS} }`],
    ['an interface with no name', `${E('interface : L connect o to i;')} part def F :> E { ${SAYS} }`],
    ['a special that has a port anew', `${E()} port def O2 :> O { attribute w : Real; } part def F :> E { port :>> o : O2; ${SAYS} }`],
    ['a special that gives a port a default', `${E()} part def F :> E { port :>> o { attribute :>> v default = 3.0; } ${SAYS} }`],
    ['a special that has the interface anew', `${E()} part def F :> E { interface :>> l { attribute q : Real; } ${SAYS} }`],
    ['by an attribute of the interface', `${E('interface l : Gap connect o to i;')} part def F :> E { ${SAYS} }`],
    ['by that, in an interface with another name', `${E('interface l : Gap connect o to i;')} part def F :> E { interface ll :>> l; ${SAYS} }`],
    ['of two generals', `part def E1 { port o : O; port i : I; } part def E2 :> E1 { interface l : L connect o to i; } part def E3 :> E1 { attribute z : Real; } part def F :> E2, E3 { ${SAYS} }`],
    ['by a part that refers to the ports', `${E('part u : Pair { ref port :>> x = o; ref port :>> y = i; }')} part def F :> E { ${SAYS} }`],
    ['between the ports of parts', `part def A { port o : O; } part def B { port i : I; } part def E { part a : A; part b : B; interface l : L connect a.o to b.i; } part def F :> E { assert constraint { a.o.v + 2.0 * b.i.v > 2.0 } }`, 'F', 'e.b.i.v'],
    ['of a part inside', `${E()} part def G { part p : E; } part def F :> G { assert constraint { p.o.v + 2.0 * p.i.v > 2.0 } }`, 'F', 'e.p.i.v'],
  ];
  it.each(MODELS)('%s', async (_name, body, kind = 'F', i = 'e.i.v') => {
    expect(await canBe(body, kind, '0.5', i)).toBe('inconsistent');
    expect(await canBe(body, kind, '1.5', i)).toBe('consistent');
  }, 30_000);

  it('and the end itself, asked through the special, is its port', async () => {
    expect(await canBe(`${E()} part def F :> E { assert constraint { i.v >= 2.0 } }`, 'F', '0.5', 'e.l.y.v')).toBe('inconsistent');
  }, 30_000);
});

/** Gap says that `i.v - o.v` is 1.0. With an i.v of 6.0 in E and of 4.0 in F, the o.v of F is 3.0; by the ports of E it was 5.0. */
describe('what it works out is worked out of the ports of the one that has it', () => {
  const FOUR = 'port :>> i { attribute :>> v = 4.0; }';
  const G = `part def E { port o : O; port i : I { attribute :>> v default = 6.0; } interface l : Gap connect o to i; constraint k { o.v >= 5.0 } }`;
  const MODELS: [string, string, string?][] = [
    ['a special', `${G} part def F :> E { ${FOUR} }`],
    ['a part', `${G} part F : E { ${FOUR} }`],
    ['a special that has the port under another name', `${G} part def F :> E { port j :>> i { attribute :>> v = 4.0; } }`],
    ['a special that has the interface anew', `${G} part def F :> E { ${FOUR} interface :>> l; }`],
    ['a special of a special', `${G} part def F0 :> E { ${FOUR} } part def F :> F0;`],
    ['a part inside', `${G} part def D { part p : E; } part F : D { part :>> p { ${FOUR} } }`, 'F.p.o.v'],
    ['a part inside with the name of its definition', `${G} part F { part E : E { ${FOUR} } }`, 'F.E.o.v'],
    ['by a part that refers to the ports', `part def Of { ref port x : O; ref port y : I; attribute gap : Real = y.v - x.v; assert constraint { gap == 1.0 } }
      part def E { port o : O; port i : I { attribute :>> v default = 6.0; } part l : Of { ref port :>> x = o; ref port :>> y = i; } } part def F :> E { ${FOUR} }`],
    ['between the ports of parts', `part def A { port o : O; } part def B { port i : I { attribute :>> v default = 6.0; } } part def E { part a : A; part b : B; interface l : Gap connect a.o to b.i; } part def F :> E { part :>> b { ${FOUR} } }`, 'F.a.o.v'],
    ['by two values', `interface def Two { end port x : O; end port y : I; attribute gap : Real = y.v - x.v; attribute more : Real = gap + y.v; assert constraint { more == 5.0 } }
      part def E { port o : O; port i : I { attribute :>> v default = 6.0; } interface l : Two connect o to i; } part def F :> E { ${FOUR} }`],
    ['in another unit', `private import ISQ::*; private import SI::*; port def V { attribute v : ElectricPotentialValue; } interface def L2 { end port x : V; end port y : V; attribute gap : ElectricPotentialValue = y.v - x.v; assert constraint { gap == 1000 [mV] } }
      part def E { port o : V; port i : V { attribute :>> v default = 6 [V]; } interface l : L2 connect o to i; } part def F :> E { port :>> i { attribute :>> v = 4000 [mV]; } }`],
  ];
  it.each(MODELS)('%s', async (_name, body, measure = 'F.o.v') => {
    const model = await load(body);
    for (const sense of ['min', 'max'] as const) {
      const { bounds } = await boundsReport(model, { measure, sense });
      expect(bounds.map((b) => [b.outcome, b.value]), sense).toEqual([['optimum', 3]]);
    }
  }, 30_000);

  it('and is proved of no other', async () => {
    const { results } = await verifyModel(await load(`${G} part def F :> E { ${FOUR} constraint n { o.v >= 5.0 } constraint m { o.v >= 3.0 } }`), { engine: 'smt' });
    const of = Object.fromEntries(results.map((r) => [r.clause.qualifiedName.replaceAll('P::', ''), r.claim]));
    expect(of).toEqual({ 'E::k': 'holds-at-default', 'E::k in F': 'inconclusive', 'F::n': 'inconclusive', 'F::m': 'proved' });
    const { groups } = await consistencyReport(await load(`${G} part def F :> E { ${FOUR} } requirement r1 { subject e : F; require constraint { e.o.v <= 3.0 } }`), { withValues: true });
    expect(groups.map((g) => g.outcome)).toEqual(['consistent']);
  }, 60_000);

  it('the whole of what it is worked out by', async () => {
    const body = `interface def Low { end port x : O; end port y : I; attribute high : Boolean = y.v >= 5.0 or x.v >= 3.0; assert constraint { not high } }
      part def E { port o : O; port i : I { attribute :>> v default = 2.0; } interface l : Low connect o to i; } part def F :> E { ${FOUR} constraint k { o.v < 3.0 } }`;
    const { results } = await verifyModel(await load(body), { engine: 'smt' });
    expect(results.map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::F::k', 'proved']]);
  }, 30_000);

  it.each([
    ['it is not told which port it is', `${G} part def F :> E { port j :>> i { attribute :>> v = 4.0; } port k :>> i { attribute :>> v = 3.0; } }`],
    ['a binding says it', `interface def By { end port x : O; end port y : I; attribute top : Real; bind top = y.v; assert constraint { top - x.v == 1.0 } }
      part def E { port o : O; port i : I { attribute :>> v default = 6.0; } interface l : By connect o to i; } part def F :> E { ${FOUR} }`],
  ])('and is left open where %s', async (_why, body) => {
    const { bounds } = await boundsReport(await load(body), { measure: 'F.o.v', sense: 'min' });
    expect(bounds.map((b) => b.outcome)).toEqual(['inconclusive']);
  }, 30_000);
});

/** `part a1 :> a { … }` is one of the `a`: with an o.v of 10.0 there and 12.0 in every other A, L gives b an i.v of 11.0 or 13.0. This tool reads no path as both. */
describe('of a part that another part is, with a value of its own, nothing is said', () => {
  const ONE = 'part a1 :> a { port :>> o { attribute :>> v = 10.0; } }';
  const A = 'part def A { port o : O { attribute :>> v default = 12.0; } } part def B { port i : I; }';
  const J = (a = 'a : A', l = 'interface l : L connect a.o to b.i;', more = ''): string => `${A} part def E { part ${a}; part b : B; ${l} ${more} }`;
  const least = async (body: string, measure: string) => (await boundsReport(await load(body), { measure, sense: 'min' })).bounds[0]!;

  it.each<[string, string, string?, string?]>([
    ['in a special', `${J()} part def F :> E { ${ONE} }`],
    ['in a special, of a list', `${J('a : A[2]')} part def F :> E { ${ONE} }`],
    ['in the definition that has the interface', J('a : A', undefined, ONE), 'E'],
    ['there, of a list', J('a : A[2]', undefined, ONE), 'E'],
    ['there, asked of a special', `${J('a : A[2]', undefined, ONE)} part def F :> E;`],
    ['there, of a part inside', `${J('a : A[2]', undefined, ONE)} part def F { part p : E; }`, 'F', 'p.b.i.v'],
    ['by a part that refers to the ports', J('a : A[2]', 'part u : Pair { ref port :>> x = a.o; ref port :>> y = b.i; }', ONE), 'E'],
    ['by an attribute of the interface', J('a : A[2]', 'interface l : Gap connect a.o to b.i;', ONE), 'E'],
  ])('%s', async (_name, body, kind = 'F', i = 'b.i.v') => {
    expect(await least(body, `${kind}.${i}`)).toMatchObject({ outcome: 'inconclusive', value: null });
    const { groups } = await consistencyReport(await load(`${body} requirement r1 { subject e : ${kind}; require constraint { e.${i} <= 11.5 } }`), { withValues: true });
    expect(groups.map((g) => g.outcome)).toEqual(['inconclusive']);
  }, 30_000);

  it('and where that says nothing of its own, or is another part, all is', async () => {
    expect(await least(J('a : A[2]', undefined, 'part a1 :> a;'), 'E.b.i.v')).toMatchObject({ outcome: 'optimum', value: 13 });
    expect(await least(J('a : A', undefined, 'part c : A[2]; part a1 :> c { port :>> o { attribute :>> v = 10.0; } }'), 'E.b.i.v')).toMatchObject({ outcome: 'optimum', value: 13 });
  }, 30_000);
});

/** Which feature an end is, the text may leave open, or say of one E and not of another: what the interface asserts is then not lost without a word. */
describe('where it is not told which port an end is, no value is called free', () => {
  const A = 'part def A { port o : O { attribute :>> v default = 12.0; } } part def B { port i : I; }';
  const J = `${A} part def E { part a : A; part b : B; part c : B; interface l : L connect a.o to b.i; }`;

  it.each<[string, string, string?]>([
    ['a special that connects another', `${J} part def F :> E { interface :>> l connect a.o to c.i; }`],
    ['the other of the two', `${J} part def F :> E { interface :>> l connect a.o to c.i; }`, 'F.c.i.v'],
    ['a special that connects them the other way round', `${A} interface def L2 { end port x; end port y; assert constraint { y.v == x.v + 1.0 } } part def E { part a : A; part b : B; interface l : L2 connect a.o to b.i; } part def F :> E { interface :>> l connect b.i to a.o; }`],
    ['a part that is chosen', `${A} part def F { variation part a : A { variant part a1 : A; variant part a2 : A { port :>> o { attribute :>> v = 10.0; } } } part b : B; interface l : L connect a.o to b.i; }`],
  ])('%s', async (_name, body, measure = 'F.b.i.v') => {
    const { bounds } = await boundsReport(await load(body), { measure, sense: 'min' });
    expect(bounds.map((b) => b.outcome)).toEqual(['inconclusive']);
  }, 30_000);

  it('and one that connects the same again is read', async () => {
    const { bounds } = await boundsReport(await load(`${J} part def F :> E { part :>> a { port :>> o { attribute :>> v = 4.0; } } interface :>> l connect a.o to b.i; }`), { measure: 'F.b.i.v', sense: 'min' });
    expect(bounds.map((b) => [b.outcome, b.value])).toEqual([['optimum', 5]]);
  }, 30_000);

  it('and where nothing is connected, it says nothing of them and takes no proof away', async () => {
    const { results } = await verifyModel(await load(`${A} part def E { part a : A; part b : B { assert constraint { i.v >= 3.0 } } interface l : L; constraint c { b.i.v >= 2.0 } }`), { engine: 'smt' });
    expect(results.map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::E::c', 'proved']]);
  }, 30_000);
});

/**
 * `connect a.o to b.i` with `part b : B[2]` joins one of the two and leaves open which (KerML 7.4.6: each link joins one value of each
 * end). That one has the 13.0 of the interface, and the other may have any i.v.
 */
describe('what is said of one of several is not said of each', () => {
  const A = 'part def A { port o : O { attribute :>> v default = 12.0; } } part def B { port i : I; }';
  const joins = (parts = 'part a : A; part b : B;', l = 'L'): string => `part def E { ${parts} interface l : ${l} connect a.o to b.i; constraint k { b.i.v >= 13.0 } }`;
  const says = async (body: string, kind: string) => {
    const model = await load(body);
    const { bounds } = await boundsReport(model, { measure: `${kind}.b.i.v`, sense: 'min' });
    const { results } = await verifyModel(model, { engine: 'smt' });
    return [bounds.map((b) => b.value ?? b.outcome), results.filter((r) => r.claim === 'proved').map((r) => r.clause.qualifiedName)];
  };

  it.each([
    ['of two parts', `${A} ${joins('part a : A; part b : B[2];')}`],
    ['of any number of parts', `${A} ${joins('part a : A; part b : B[1..*];')}`],
    ['of two ports', `${A.replace('port i : I;', 'port i : I[2];')} ${joins()}`],
    ['of two parts at both ends', `${A} ${joins('part a : A[2]; part b : B[2];')}`],
    ['of two parts of a general', `${A} part def B2 :> B; part def G { part b : B[2]; } ${joins('part :>> b : B2; part a : A;').replace('part def E', 'part def E :> G')}`],
    ['by what the interface works out', `${A} ${joins('part a : A; part b : B[2];', 'Gap')}`],
    ['of a special', `${A} ${joins('part a : A; part b : B[2];')} part def F :> E { part :>> a { port :>> o { attribute :>> v = 14.0; } } }`, 'F'],
  ])('%s', async (_name, body, kind = 'E') => {
    expect(await says(body, kind)).toEqual([['inconclusive'], []]);
  }, 30_000);

  it('but a number stated for all of them is read, and so is one that may be there', async () => {
    expect(await says(`${A} ${joins('part a : A[2]; part b : B;')}`, 'E')).toEqual([[13], ['P::E::k']]);
    expect(await says(`${A} ${joins('part a : A; part b : B[0..1];')}`, 'E')).toEqual([[13], ['P::E::k']]);
  }, 30_000);
});

/** `loss` is 1.0 in the package. With an o.v of 12.0 in E and of 10.0 in F, the i.v of E is 11.0 and that of F is 9.0. */
describe('a number of a package that it reads is the same for all', () => {
  const less = (says: string): string => `interface def Less { end port x : O; end port y : I; ${says} }`;
  const parts = (l = 'Less', own = ''): string => `part def A { port o : O { attribute :>> v default = 12.0; } } part def B { port i : I; }
    part def E { ${own} part a : A; part b : B; interface l : ${l} connect a.o to b.i; constraint k { b.i.v >= 11.0 } } part def F :> E { part :>> a { port :>> o { attribute :>> v = 10.0; } } }`;
  const LOSS = 'attribute loss : Real = 1.0;';
  const valueIn = async (body: string, kind: string) => {
    const { bounds } = await boundsReport(await load(body), { measure: `${kind}.b.i.v`, sense: 'min' });
    return bounds.map((b) => b.value);
  };

  it.each([
    ['by its name', `${LOSS} ${less('assert constraint { y.v == x.v - loss }')} ${parts()}`],
    ['by its full name', `${LOSS} ${less('assert constraint { y.v == x.v - P::loss }')} ${parts()}`],
    ['by a name in quotes', `attribute 'the loss' : Real = 1.0; ${less("assert constraint { y.v == x.v - 'the loss' }")} ${parts()}`],
    ['of the package that the interface is in', `attribute loss : Real = 5.0; package Q { private import P::*; ${LOSS} ${less('assert constraint { y.v == x.v - loss }')} } ${parts('Q::Less')}`],
    ['by a constraint definition', `${LOSS} constraint def Lost { in p : Real; in q : Real; q == p - loss } ${less('assert constraint : Lost { in p = x.v; in q = y.v; }')} ${parts()}`],
    ['where the part has a value of that name', `${LOSS} ${less('assert constraint { y.v == x.v - loss }')} ${parts('Less', 'attribute loss : Real = 5.0;')}`],
  ])('%s', async (_name, body) => {
    expect([await valueIn(body, 'E'), await valueIn(body, 'F')]).toEqual([[11], [9]]);
    const { results } = await verifyModel(await load(body), { engine: 'smt' });
    // Of E at its 12.0, which F gives otherwise.
    expect(results.filter((r) => r.claim === 'holds-at-default').map((r) => r.clause.qualifiedName)).toEqual(['P::E::k']);
  }, 30_000);

  it('and a parameter of that name is another, that says its own number', async () => {
    const own = `${LOSS} ${less('assert constraint { in loss : Real = 3.0; y.v == x.v - loss }')} ${parts()}`;
    expect([await valueIn(own, 'E'), await valueIn(own, 'F')]).toEqual([[9], [7]]);
    const both = `${LOSS} constraint def Lost { in p : Real; in q : Real; in much : Real; in loss : Real; q == p - much - loss }
      ${less('assert constraint : Lost { in p = x.v; in q = y.v; in much = P::loss; in loss = 3.0; }')} ${parts()}`;
    expect([await valueIn(both, 'E'), await valueIn(both, 'F')]).toEqual([[8], [6]]);
  }, 30_000);
});

describe('and in every command', () => {
  const BODY = `${E()} part def F :> E { ${SAYS} constraint k { i.v > 1.0 } constraint n { i.v >= 1.5 } } part p : F; constraint kp { p.i.v > 1.0 }`;

  it('a proof has it', async () => {
    const { results } = await verifyModel(await load(BODY), { engine: 'smt' });
    const of = Object.fromEntries(results.map((r) => [r.clause.qualifiedName, r.claim]));
    expect([of['P::F::k'], of['P::kp']]).toEqual(['proved', 'proved']);
    expect(of['P::F::n']).not.toBe('proved');
  }, 30_000);

  it('a bound has it, of the special and of a part', async () => {
    const model = await load(BODY);
    for (const measure of ['P::F::i::v', 'P::p::i::v']) {
      const { bounds } = await boundsReport(model, { measure, sense: 'min', freeAll: true });
      expect(bounds.map((b) => [b.outcome, b.value])).toEqual([['infimum', 1]]);
    }
  }, 30_000);

  it('a refinement that rests on it is not called refuted', async () => {
    const model = await load(`${E()} part def F :> E; part def T { part f : F; } part t : T;
      requirement sys { subject s : T; require constraint { s.f.i.v > 1.0 } } requirement comp { subject f : F; require constraint { f.o.v > 0.0 } }
      satisfy sys by t; satisfy comp by t.f;`);
    expect((await refinementReport(model)).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
  }, 30_000);
});
