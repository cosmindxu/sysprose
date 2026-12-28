/**
 * WHICH THING `bounds` is asked of: the part the name begins with, or any one of a type, with all that holds of it.
 *
 * Every end is worked out by hand from the text of the model. `none` is no end on that side, `vacuous` that there can be no such thing,
 * `open` that it is not told.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, type BoundsReport } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';

type End = number | 'none' | 'vacuous' | 'open';
type Asked = { req?: true; all?: true; free?: string[] };
const REQ: Asked = { req: true };

const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!;
const report = (model: Model, measure: string, { req, all, free }: Asked = {}): Promise<BoundsReport> =>
  boundsReport(model, { measure, sense: 'both', ...(req === undefined ? {} : { withRequirements: true }), ...(all === undefined ? {} : { freeAll: true }), ...(free === undefined ? {} : { free }), timeoutMs: 5_000 });
const endsOf = (r: BoundsReport): End[] => r.bounds.map((b) => (b.outcome === 'unbounded' ? 'none' : b.outcome === 'vacuous' ? 'vacuous' : b.outcome === 'inconclusive' ? 'open' : b.value!));

/** The least and the greatest value of each measure, over one model. */
async function holds(body: string, ...asked: [measures: string, ends: [End, End], how?: Asked][]): Promise<void> {
  const model = await load(body);
  for (const [measures, ends, how] of asked) for (const measure of measures.split(', ')) expect([measure, ...endsOf(await report(model, measure, how))], JSON.stringify(how)).toEqual([measure, ...ends]);
}

const VEHICLE = 'part def Vehicle { attribute mass : Real default = 1000.0; attribute load : Real; }';
const LIGHT = 'requirement light { subject v : Vehicle; require constraint { v.mass + v.load <= 2000.0 } }';
const E = 'part def E { attribute a : Real; attribute b : Real; assert constraint { b <= 10.0 } }';
const APART = 'requirement r1 { subject x : E; require constraint { x.a >= 5.0 } } requirement r2 { subject x : E; require constraint { x.a <= 3.0 } }';
/** Not read, and met by no value. */
const UNREAD = 'NumericalFunctions::max(x.a, 1.0) <= 0.5';

describe('a part has its own values, and its type those of any one', () => {
  it('a requirement on the type is asked at the value the part gives', () =>
    holds(`${VEHICLE} ${LIGHT} part car : Vehicle { attribute :>> mass = 1500.0; }`, ['car.load, P::car::load, P::car.load', ['none', 500], REQ], ['P::Vehicle::load', ['none', 1000], REQ], ['car.load', ['none', 'none'], { req: true, all: true }]), 60_000);
  it('so where the part is said to satisfy it, and through what the type works out', () =>
    holds('part def Vehicle { attribute mass : Real default = 1000.0; attribute load : Real; attribute total : Real = mass + load; } requirement light { subject v : Vehicle; require constraint { v.total <= 2000.0 } } part car : Vehicle { attribute :>> mass = 1500.0; } part van : Vehicle { attribute :>> mass = 1200.0; } satisfy light by van;', ['car.load', ['none', 500], REQ], ['van.load', ['none', 800], REQ], ['P::Vehicle::load', ['none', 1000], REQ]), 60_000);
  it('a special that replaces the default of its general has its own', () =>
    holds('part def Truck { attribute mass : Real; attribute capacity : Real default = 3000.0; } part def HeavyTruck :> Truck { attribute :>> capacity = 8000.0; } requirement loaded { subject t : Truck; require constraint { t.mass <= t.capacity } } requirement ballast { subject t : HeavyTruck; require constraint { t.mass >= 5000.0 } } part big : HeavyTruck;', ['P::HeavyTruck::mass, big.mass', [5000, 8000], REQ], ['P::Truck::mass', ['none', 3000], REQ]), 60_000);
  it('a requirement on a general reaches what the special says of the same value', () =>
    holds('part def Vehicle { attribute mass : Real; } part def Car :> Vehicle { attribute load : Real; assert constraint { load <= mass } } part car : Car; requirement light { subject v : Vehicle; require constraint { v.mass <= 2000.0 } }', ['P::Car::load, car.load', ['none', 2000], REQ], ['P::Car::load, P::Car::mass', ['none', 'none']]), 60_000);
  it('and the value the part states, once released, has the end the requirement gives it', () =>
    holds('part def Vehicle { attribute mass : Real; } part car : Vehicle { attribute :>> mass = 1500.0; } requirement light { subject v : Vehicle; require constraint { v.mass <= 2000.0 } }', ['car.mass, P::car::mass', ['none', 2000], { req: true, all: true }], ['car.mass', [1500, 1500], REQ]), 60_000);
});

describe('of what cannot be made no value has an end', () => {
  it('requirements that contradict each other, on the type or on a general of it', async () => {
    await holds(`${E} ${APART} part p : E;`, ['p.b, P::p::b, P::E::b, p.a', ['vacuous', 'vacuous'], REQ], ['p.b, P::E::b', ['none', 10]]);
    await holds('part def G { attribute a : Real; } part def E :> G { attribute b : Real; assert constraint { b <= 10.0 } } requirement r1 { subject x : G; require constraint { x.a >= 5.0 } } requirement r2 { subject x : E; require constraint { x.a <= 3.0 } }', ['P::E::a, P::E::b', ['vacuous', 'vacuous'], REQ], ['P::G::a', [5, 'none'], REQ]);
  }, 60_000);
  it('those on a special, and not those of its general', () =>
    holds(`${E} part def F :> E; requirement r1 { subject x : F; require constraint { x.a >= 5.0 } } requirement r2 { subject x : F; require constraint { x.a <= 3.0 } } part f : F; part p : E;`, ['P::F::b, f.b', ['vacuous', 'vacuous'], REQ], ['P::E::b, p.b', ['none', 10], REQ]), 60_000);
  it('a part of it that cannot be, and what that part stands in', async () => {
    await holds(`${E} ${APART} part def S { part e : E; attribute c : Real; assert constraint { c <= 7.0 } } part s : S;`, ['s.c, P::S::c, s.e.b, P::S::e::b', ['vacuous', 'vacuous'], REQ], ['s.c, P::S::c', ['none', 7]]);
    await holds('part def G { attribute a : Real; assert constraint { a >= 2.0 } assert constraint { a <= 1.0 } } part def T { part g : G; attribute c : Real; assert constraint { c >= 2.0 } } part t : T;', ['P::t::c, P::T::c', ['vacuous', 'vacuous']]);
    await holds(`${E} part def S { part e : E; } requirement r1 { subject s : S; require constraint { s.e.a >= 5.0 } } requirement r2 { subject x : E; require constraint { x.a <= 3.0 } } part s : S;`, ['P::S::e::b, s.e.b, s.e.a', ['vacuous', 'vacuous'], REQ], ['P::E::a', ['none', 3], REQ]);
  }, 60_000);
  it('a value that breaks what is asserted, and two numbers of two generals', async () => {
    await holds('part def E { attribute a : Real = 3.0; attribute b : Real; assert constraint { b >= 1.0 } assert constraint { a <= 2.0 } } part f : E;', ['P::f::b, P::E::b', ['vacuous', 'vacuous']], ['P::f::b, P::E::b', [1, 'none'], { all: true }]);
    await holds('part def A { attribute v : Real; attribute c : Real; assert constraint { c >= 1.0 } } part def A1 :> A { attribute :>> v = 1.0; } part def A2 :> A { attribute :>> v = 2.0; } part y : A1, A2; part z : A1; part w { part y : A1, A2; attribute d : Real; assert constraint { d >= 1.0 } }', ['y.v, y.c, w.d', ['vacuous', 'vacuous']], ['z.c, P::A1::c', [1, 'none']]);
  }, 60_000);
  it('what it refers to', () =>
    holds('part def W { attribute v : Real = 1.0; assert constraint { v >= 2.0 } } part w : W; part f { ref part r : W = w; attribute b : Real; assert constraint { b >= 1.0 } } part g { attribute b : Real; assert constraint { b >= 1.0 } }', ['f.b', ['vacuous', 'vacuous']], ['g.b', [1, 'none']]), 60_000);
});

describe('what has nothing to do with it takes no answer away', () => {
  it('another part of the same type, and one it shares a constant with', async () => {
    await holds('part def E { attribute a : Real; attribute b : Real; assert constraint { b <= 10.0 } } part p : E; part q : E { assert constraint { a >= 5.0 } assert constraint { a <= 3.0 } }', ['p.b, P::E::b', ['none', 10]], ['q.b', ['vacuous', 'vacuous']]);
    await holds('attribute top : Real = 4.0; part p { attribute b : Real; assert constraint { b <= top } } part q { attribute a : Real; assert constraint { a >= top + 1.0 } assert constraint { a <= top } }', ['p.b', ['none', 4]], ['q.a', ['vacuous', 'vacuous']]);
  }, 60_000);
  it('a value whose name begins alike', () =>
    holds('attribute x : Real; attribute xy : Real; assert constraint { x <= 10.0 } requirement r1 { require constraint { xy <= 3.0 } } requirement r2 { require constraint { xy >= 5.0 } }', ['P::x', ['none', 10], REQ], ['P::xy', ['vacuous', 'vacuous'], REQ]), 60_000);
  it('a definition written in it, and the one it is written in', async () => {
    await holds('part def E { attribute b : Real; assert constraint { b <= 10.0 } part def D { attribute d : Real; } } requirement r1 { subject x : E::D; require constraint { x.d >= 5.0 } } requirement r2 { subject x : E::D; require constraint { x.d <= 3.0 } }', ['P::E::b', ['none', 10], REQ], ['P::E::D::d', ['vacuous', 'vacuous'], REQ]);
    await holds(`part def E { attribute a : Real; part def D { attribute d : Real; assert constraint { d <= 10.0 } } } ${APART}`, ['P::E::D::d', ['none', 10], REQ]);
  }, 60_000);
  it('a part it need not have', () =>
    holds('part def D { attribute d : Real; } part def E { attribute b : Real; assert constraint { b <= 10.0 } part e : D[0..1]; } requirement r1 { subject x : E; require constraint { x.e.d >= 5.0 } } requirement r2 { subject x : E; require constraint { x.e.d <= 3.0 } }', ['P::E::b', ['none', 10], REQ], ['P::E::e::d', ['vacuous', 'vacuous'], REQ]), 60_000);
  it('a requirement whose subject is a part, for any other', () =>
    holds(`${E} part p : E; part q : E; requirement r1 { subject x : E = p; require constraint { x.a <= 4.0 } } requirement r2 { subject x : E = p; require constraint { x.a >= 5.0 } }`, ['p.b', ['vacuous', 'vacuous'], REQ], ['P::E::b, q.b', ['none', 10], REQ]), 60_000);
  it('but a relation of the package that ties two parts together makes each stand with the other', () =>
    holds('part p { attribute b : Real; assert constraint { b <= 10.0 } } part q { attribute a : Real; attribute c : Real; assert constraint { c >= 5.0 } assert constraint { c <= 3.0 } } assert constraint { p.b >= q.a }', ['p.b', ['vacuous', 'vacuous']]), 60_000);
});

describe('what is not read leaves open whether there is such a thing', () => {
  it('a requirement on it, on a part of it, on its general, or that names it', async () => {
    await holds(`${E} part def F :> E; part def S { part e : E; attribute c : Real; assert constraint { c <= 7.0 } } part s : S; part p : F; requirement r1 { subject x : E; require constraint { ${UNREAD} } }`, ['p.b, P::E::b, P::F::b, s.e.b, s.c, P::S::c', ['open', 'open'], REQ], ['p.b, P::E::b', ['none', 10]], ['s.c', ['none', 7]]);
    await holds(`part x { attribute a : Real; attribute b : Real; assert constraint { b <= 10.0 } } requirement r1 { require constraint { ${UNREAD} } }`, ['x.b', ['open', 'open'], REQ], ['x.b', ['none', 10]]);
  }, 60_000);
  it('a relation of its type', () =>
    holds('part def E { attribute a : Real; attribute b : Real; attribute c : Real = NumericalFunctions::max(a, 5.0); assert constraint { c <= 4.0 } assert constraint { b >= 1.0 } } part q { attribute b : Real; assert constraint { b >= 1.0 } }', ['P::E::b', ['open', 'open']], ['P::E::b', ['open', 'open'], { all: true }], ['q.b', [1, 'none']]), 60_000);
  it('one the solver does not decide', async () => {
    const hard = (n: number): string => Array.from({ length: n }, (_, i) => `attribute v${i} : Real;`).join(' ');
    const model = await load(`part def E { attribute b : Real; assert constraint { b <= 10.0 } ${hard(3)} assert constraint { v0 ^ 3.0 + v1 ^ 3.0 + v2 ^ 3.0 == 42.0 and v0 * v1 * v2 == 7.0 and v0 ^ 5.0 == v1 ^ 4.0 + v2 ^ 2.0 + 1.0 and v0 > 0.0 } }`);
    const { bounds } = await boundsReport(model, { measure: 'P::E::b', sense: 'max', timeoutMs: 1 });
    expect(bounds[0]!.outcome).toBe('inconclusive');
  }, 60_000);
  it('two values of two generals this tool does not compare', async () => {
    const two = (one: string, other: string): string => `part def A { attribute v : Real; attribute k : Real = 3.0; attribute c : Real; assert constraint { c <= 1.0 } } part def A1 :> A { attribute :>> v ${one}; } part def A2 :> A { attribute :>> v ${other}; } part y : A1, A2;`;
    await holds(two('= k', '= k * 2.0'), ['y.v, y.c', ['open', 'open']], ['y.v', ['open', 'open'], { all: true }]);
    await holds(two('default = 1.0', 'default = 2.0'), ['y.v', ['open', 'open']], ['y.c', ['none', 1]]);
  }, 60_000);
  it('but not a sum that one value nothing else reads can meet', () =>
    holds('part def W { attribute w : Real; } part def G { attribute m : Real; attribute n : Real; part ws : W[3]; assert constraint { m <= 4.0 } assert constraint { NumericalFunctions::sum(ws.w) + n <= 5.5 } } part g : G; part h : G { assert constraint { n >= 1.0 } }', ['P::G::m, g.m', ['none', 4]], ['h.m', ['open', 'open']]), 60_000);
});

describe('one value, however its name is spelled', () => {
  it('through a reference', () =>
    holds('part def W { attribute v : Real default = 1.0; } part def E { part w : W; ref part r : W = w; } part f : E { part :>> w { attribute :>> v = 3.0; } }', ['P::f::r::v, f.r.v, P::f.r.v, f.w.v, P::f::w::v', [3, 3]], ['P::E::r::v, P::E::w::v', [1, 1]]), 60_000);
  it('where a binding gives a part the value', async () => {
    const model = await load('part def W { attribute dia : Real default = 1.0; } part w : W; attribute g : Real = 5.0; bind w.dia = g;');
    for (const measure of ['w.dia', 'P::w::dia', 'P::w.dia']) expect([measure, ...endsOf(await report(model, measure))]).toEqual([measure, 5, 5]);
    // Through a reference it is not carried: open, and not the 1 of the type.
    const by = await load('part def W { attribute dia : Real default = 1.0; } part w : W; ref part r : W = w; attribute g : Real = 5.0; bind r.dia = g;');
    for (const measure of ['w.dia', 'P::w::dia', 'r.dia', 'P::r::dia']) for (const end of endsOf(await report(by, measure))) expect(['open', 5], measure).toContain(end);
  }, 60_000);
  it('at the end of an interface', async () => {
    const model = await load('port def O { attribute v : Real default = 1.0; } interface def L { end port x : O; end port y : O; } part f { port o : O { attribute :>> v = 3.0; } port i : O; interface l : L connect o to i; }');
    for (const measure of ['P::f::l::x::v', 'f.l.x.v']) for (const end of endsOf(await report(model, measure))) expect(['open', 3], measure).toContain(end);
  }, 60_000);
  it('and the answer says which it is of', async () => {
    const model = await load(`${E} part p : E; part s { part e : E; } part w : E { attribute :>> a = 2.0; } ${APART}`);
    for (const [measure, name] of [['p.b', 'P::p::b'], ['P::E::b', 'P::E::b'], ['s.e.b', 'P::s::e::b'], ['w.a', 'P::w::a']]) expect((await report(model, measure!)).measure?.qualifiedName).toBe(name);
    const { bounds, measure, vacuityCore } = await report(model, 'P::E::b', REQ);
    expect(JSON.stringify([bounds, measure, vacuityCore])).not.toContain('one_of');
    expect(vacuityCore).toEqual(['P::r1', 'P::r2']);
  }, 60_000);
});
