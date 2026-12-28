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

describe('a value is one value, whoever says something of it', () => {
  it('the part, a requirement on its type, and one on its special type', async () => {
    await holds('part def Tank { attribute level : Real; attribute heat : Real; assert constraint { level <= heat } } part tank : Tank { attribute :>> heat = 90.0; } requirement cool { subject t : Tank; require constraint { t.heat <= 60.0 } }', ['tank.heat, tank.level', ['vacuous', 'vacuous'], REQ], ['tank.heat', [90, 90]], ['P::Tank::level', ['none', 60], REQ]);
    await holds('part def Vehicle { attribute mass : Real; } part def Car :> Vehicle { attribute seats : Real; } part car : Car; requirement light { subject c : Car; require constraint { c.mass <= 2000.0 } }', ['car.mass, P::Car::mass', ['none', 2000], REQ], ['P::Vehicle::mass', ['none', 'none'], REQ]);
  }, 60_000);
  it('what a relation of the package names by its type is what the model has of that type', async () => {
    const bus = 'part def Bus { attribute v : Real; assert constraint { v <= 5.0 } } part def Pack { attribute v : Real; }';
    await holds(`${bus} bind Bus::v = Pack::v; part b : Bus; part q : Pack;`, ['P::Pack::v, q.v, b.v', ['none', 5]]);
    await holds(`${bus} part b : Bus; part p { attribute x : Real; } bind p.x = Bus::v;`, ['p.x', ['none', 5]]);
    // Of two it is not said which.
    await holds(`${bus} bind Bus::v = Pack::v; part b : Bus; part q : Pack; part q2 : Pack;`, ['q.v, b.v', ['open', 'open']]);
  }, 60_000);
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
  it('nor one of a part that contradicts itself, where any other of its type has one', () =>
    holds('part def Tank { attribute level : Real; attribute heat : Real default = 2.0; assert constraint { level <= 10.0 } } part broken : Tank { assert constraint { heat >= 5.0 } } part good : Tank;', ['broken.level', ['vacuous', 'vacuous']], ['good.level, P::Tank::level', ['none', 10]]), 60_000);
  it('what a list refers to; which one a condition picks is not read', async () => {
    const O = 'part def O { attribute v : Real default = 3.0; assert constraint { v >= 2.0 } }';
    const f = (value: string): string => `part f { part o2 : O; part o3 : O; ref part r : O[*] = ${value}; attribute b : Real; assert constraint { b <= 10.0 } }`;
    await holds(`${O} part o : O; ${f('(o, o2)')}`, ['f.b', ['none', 10]]);
    await holds(`${O} part o : O { assert constraint { v <= 1.0 } } ${f('(o, o2)')}`, ['f.b', ['vacuous', 'vacuous']]);
    await holds(`${O} ${f('if o2.v > 3.0 ? o2 else o3')}`, ['f.b', ['open', 'open']]);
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
  it('nor what a reference or the end of an interface would have by its type alone', async () => {
    const ports = 'port def O { attribute v : Real default = 1.0; assert constraint { v >= 2.0 } } part def Q { attribute v : Real default = 1.0; assert constraint { v >= 2.0 } } requirement r { subject o : O; require constraint { o.v >= 2.5 } }';
    const between = (says: string): string => `interface def L { end port x : O; end port y : O; ${says} } part f { port o : O { attribute :>> v = 3.0; } port i : O { attribute :>> v = 4.0; } interface l : L connect o to i; attribute b : Real; assert constraint { b <= 10.0 } }`;
    await holds(`${ports} ${between('')}`, ['f.b', ['none', 10]], ['f.b', ['none', 10], REQ], ['P::O::v', ['vacuous', 'vacuous']]);
    await holds(`${ports} ${between('assert constraint { x.v >= y.v }')}`, ['f.b', ['vacuous', 'vacuous']]);
    await holds(`${ports} part f { part o : Q { attribute :>> v = 3.0; } ref part r : Q = o; attribute b : Real; assert constraint { b <= 10.0 } }`, ['f.b', ['none', 10]], ['f.r.v', [3, 3]]);
  }, 60_000);
  it('nor what is not read of another, unless it names this one', async () => {
    const G = 'part def G { attribute a : Real; attribute b : Real; } part p : G { attribute :>> a = 4.0; assert constraint { b <= a } }';
    const most = (name: string): string => `NumericalFunctions::max(${name}, 1.0)`;
    await holds(`${G} part k : G { attribute :>> a = 0.5; assert constraint { ${most('a')} <= 2.0 } }`, ['p.b', ['none', 4]]);
    for (const k of [`part k { ref part r : G = p; assert constraint { ${most('r.b')} <= 2.0 } }`, `part k { assert constraint { ${most('p.b')} <= 2.0 } }`, `part k { attribute c : Real = ${most('p.b')}; assert constraint { c <= 2.0 } }`]) await holds(`${G} ${k}`, ['p.b', ['open', 'open']]);
  }, 60_000);
  it('nor what is not read of another in the package, unless a name in it leads here', async () => {
    const G = 'part def G { attribute a : Real; attribute b : Real; } part p : G { assert constraint { b <= 4.0 } }';
    const most = (name: string): string => `NumericalFunctions::max(${name}, 1.0)`;
    await holds(`${G} part k : G; part j { ref part r : G = p; } assert constraint { ${most('k.a')} <= 2.0 }`, ['p.b', ['none', 4]]);
    for (const says of [
      `part j { ref part r : G = p; } assert constraint { ${most('j.r.b')} <= 2.0 }`,
      `part k { attribute c : Real = ${most('p.b')}; } assert constraint { ${most('k.c')} <= 2.0 }`,
      `attribute t : Real = ${most('p.b')}; assert constraint { ${most('t')} <= 2.0 }`,
      `part k : G; bind k.a = p.b; assert constraint { ${most('k.a')} <= 2.0 }`,
      // Named by its type, in the package or in another part.
      `assert constraint { ${most('G::b')} <= 2.0 }`,
      `part k { assert constraint { ${most('G::b')} <= 2.0 } }`,
      // Beside a value that is read.
      `part k : G { assert constraint { b >= 3.0 } } assert constraint { ${most('p.b')} + k.b == 3.5 }`,
    ]) await holds(`${G} ${says}`, ['p.b', ['open', 'open']]);
    await holds('part def G { attribute a : Real; attribute b : Real; } part def E :> G { ref part q : G = w; assert constraint { a >= 6.0 } } part def S { attribute t : Real; part p : E; assert constraint { NumericalFunctions::max(p.b, t) <= 2.5 } } part s : S { part :>> p { attribute :>> a = 0.5; } } part w : G;', ['P::E::a', [6, 'none']]);
  }, 60_000);
  it('a constant two parts read, unless what is said of it alone cannot be', async () => {
    await holds('attribute top : Real = 4.5; part def D { attribute u : Real; attribute v : Real; assert constraint { u <= 5.5 } } part def G { attribute a : Real default = 5.5; attribute b : Real; assert constraint { b == 5.5 } } part k : G; part w : D { attribute :>> u = 8.0; } assert constraint { w.v + top == 4.0 } assert constraint { k.a + top >= 7.5 }',
      ['k.b', [5.5, 5.5]], ['w.v', ['vacuous', 'vacuous']]);
    await holds('attribute top : Real = 4.5; assert constraint { top <= 1.0 } part k { attribute b : Real; assert constraint { b <= top } } part l { attribute c : Real; assert constraint { c <= 1.0 } }', ['k.b', ['vacuous', 'vacuous']], ['l.c', ['none', 1]]);
  }, 60_000);
  it('nor is a constant unread in a part that is tied to it', () =>
    holds('attribute top : Real = 5.0; part def D { attribute v : Real; assert constraint { v > 4.5 } } part def E { attribute a : Real; attribute b : Real; ref part q : D = w; assert constraint { b + top >= 0.5 } assert constraint { b < 4.0 } } part k : E; part l : E; part w : D; attribute y : Real = k.a + l.a; assert constraint { y <= 1.5 }',
      ['k.q.v', [4.5, 'none']], ['l.b', [-4.5, 4]]), 60_000);
  it('a requirement on another that is not read, though its values are of one type', () =>
    holds('part def G { attribute a : Real default = 8.0; } part def F :> G { attribute c : Real; } part def S { part p : F; } part l : F { attribute :>> a = 5.5; assert constraint { c - a > 6.0 } } part s : S { part :>> p { attribute :>> a = 0.5; } } requirement r { subject x : S; require constraint { NumericalFunctions::max(x.p.a, 1.0) > 5.5 } }',
      ['l.c', [11.5, 'none'], REQ], ['s.p.c', ['open', 'open'], REQ]), 60_000);
  it('a value of another that has the name of a part tied to it', () =>
    // m is tied to k, and S has an m that no s can have: i = 2 (k.b + 7.5) + 4.5 is at most 2.5.
    holds(`attribute top : Real = 2.0; part def D { attribute v : Real; } part def G { attribute a : Real; attribute b : Real; } part def E :> G { attribute c : Real = a + 7.0; part e : D[0..1]; ref part q : D = w; } part def F :> E;
      part def S { attribute m : Real; part p : E; assert constraint { m + top <= 7.5 } } part def M { attribute h : Real = t.b + 7.5; attribute i : Real = 2.0 * h + 4.5; ref part t : E = k; assert constraint { i <= 2.5 } }
      part k : E; part l : F; part s : S; part w : D; part m : M; assert constraint { w.v - k.b >= 2.5 } requirement r { subject x : S; require constraint { x.m >= 7.5 } }`,
      ['l.a', ['none', 'none'], { req: true, all: true }], ['k.b', ['none', -8.5], REQ], ['s.m', ['vacuous', 'vacuous'], REQ]), 60_000);
  it('but a value worked out from this one, once something limits it', async () => {
    const G = 'part def G { attribute a : Real; attribute b : Real; } part p : G { assert constraint { b <= 4.0 } }';
    const made = `${G} attribute c : Real = p.b + 1.0; attribute d : Real = c + 1.0;`;
    await holds(made, ['p.b', ['none', 4]]);
    await holds(`${made} assert constraint { d <= 2.0 }`, ['p.b', ['none', 0]]);
    // Not read on the way there: `p.b` is no name of k's scope, and a call is read nowhere.
    for (const says of [
      'part k { attribute c : Real = p.b + 1.0; } part m { attribute d : Real = k.c + 1.0; assert constraint { d <= 2.0 } }',
      'part k { attribute c : Real = p.b + 1.0; } part m { attribute d : Real = k.c + 1.0; } assert constraint { m.d <= 2.0 }',
      'attribute c : Real = NumericalFunctions::max(p.b, 1.0); attribute d : Real = c + 1.0; assert constraint { d <= 1.5 }',
    ]) await holds(`${G} ${says}`, ['p.b', ['open', 'open']]);
  }, 60_000);
  it('but a relation of the package that ties two parts together makes each stand with the other', () =>
    holds('part p { attribute b : Real; assert constraint { b <= 10.0 } } part q { attribute a : Real; attribute c : Real; assert constraint { c >= 5.0 } assert constraint { c <= 3.0 } } assert constraint { p.b >= q.a }', ['p.b', ['vacuous', 'vacuous']]), 60_000);
});

describe('what is not read leaves open whether there is such a thing', () => {
  it('a requirement on it, on a part of it, on its general, or that names it', async () => {
    await holds(`${E} part def F :> E; part def S { part e : E; attribute c : Real; assert constraint { c <= 7.0 } } part s : S; part p : F; requirement r1 { subject x : E; require constraint { ${UNREAD} } }`, ['p.b, P::E::b, P::F::b, s.e.b, s.c, P::S::c', ['open', 'open'], REQ], ['p.b, P::E::b', ['none', 10]], ['s.c', ['none', 7]]);
    await holds(`part x { attribute a : Real; attribute b : Real; assert constraint { b <= 10.0 } } requirement r1 { require constraint { ${UNREAD} } }`, ['x.b', ['open', 'open'], REQ], ['x.b', ['none', 10]]);
    await holds(`part def C { part def E { attribute a : Real; attribute b : Real; assert constraint { b <= 10.0 } } } requirement r1 { subject x : C::E; require constraint { ${UNREAD} } }`, ['P::C::E::b', ['open', 'open'], REQ], ['P::C::E::b', ['none', 10]]);
  }, 60_000);
  it('a relation of its type', () =>
    holds('part def E { attribute a : Real; attribute b : Real; attribute c : Real = NumericalFunctions::max(a, 5.0); assert constraint { c <= 4.0 } assert constraint { b >= 1.0 } } part q { attribute b : Real; assert constraint { b >= 1.0 } }', ['P::E::b', ['open', 'open']], ['P::E::b', ['open', 'open'], { all: true }], ['q.b', [1, 'none']]), 60_000);
  it('two things said to be equal, whose values are then equal too', async () => {
    const pumps = 'part def Pump { attribute flow : Real; } part plant { part a : Pump; part b : Pump; assert constraint { a.flow <= 100.0 } assert constraint { b.flow <= 4.0 }';
    await holds(`${pumps} assert constraint { a == b } } part other { attribute k : Real; assert constraint { k <= 3.0 } }`, ['plant.a.flow', ['open', 'open']], ['other.k', ['none', 3]]);
    await holds(`${pumps} assert constraint { a != b } }`, ['plant.a.flow', ['none', 100]]);
    await holds(`${pumps} } requirement r { subject p : plant; require constraint { p.a == p.b } }`, ['plant.a.flow', ['open', 'open'], REQ], ['plant.a.flow', ['none', 100]]);
    await holds('attribute def Size { attribute x : Real; } part p { attribute s : Size; assert constraint { s.x <= 100.0 } } part q { attribute s : Size; assert constraint { s.x <= 4.0 } } assert constraint { p.s == q.s }', ['p.s.x', ['open', 'open']]);
  }, 60_000);
  it('how many of an enumeration can differ, while two of them can always be one', async () => {
    const of = (literals: string, says: string): string => `enum def Colour { ${literals} } part p { attribute c : Colour; attribute d : Colour; attribute e : Colour; attribute x : Real; assert constraint { x <= 4.0 } ${says} }`;
    await holds(of('red; blue;', 'assert constraint { c != d } assert constraint { d != e } assert constraint { c != e }'), ['p.x', ['open', 'open']]);
    await holds(of('red;', 'assert constraint { c != d }'), ['p.x', ['open', 'open']]);
    await holds(of('red; blue;', 'assert constraint { c == d }'), ['p.x', ['none', 4]]);
  }, 60_000);
  it('which numbers an enumeration has, unless the one is given', async () => {
    const of = (text: string): string => `enum def Size :> Real { = 1.0; = 2.0; } part def Box { attribute s : Size; attribute x : Real; } part p : Box { ${text} }`;
    await holds(of('assert constraint { s >= 0.0 } assert constraint { x <= s }'), ['p.s, p.x', ['open', 'open']]);
    await holds(of('assert constraint { s >= 5.0 } assert constraint { x <= 3.0 }'), ['p.x', ['open', 'open']]);
    await holds(of('attribute :>> s = 2.0; assert constraint { x <= s }'), ['p.x', ['none', 2]], ['p.x', ['open', 'open'], { all: true }]);
    await holds(of('assert constraint { x <= 4.0 }'), ['p.x', ['none', 4]]);
  }, 60_000);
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

describe('what is said of it by a name that is not followed leaves it open', () => {
  const PUMPS = 'part def Pump { attribute flow : Real; assert constraint { flow <= 9.0 } } part left : Pump; part right : Pump;';
  it('a reference that is given a thing by more than a name', async () => {
    for (const given of ['(left)', 'if a > 5.0 ? left else right', 'left ?? right']) {
      const ref = `attribute a : Real = 6.0; ref part r : Pump = ${given};`;
      await holds(`${PUMPS} part other { attribute k : Real; assert constraint { k <= 3.0 } } part p { ${ref} assert constraint { r.flow <= 4.0 } }`, ['left.flow', ['open', 'open']], ['other.k', ['none', 3]]);
      // Nothing is said by r here: left has its own limit.
      await holds(`${PUMPS} part p { ${ref} }`, ['left.flow', ['none', 9]]);
    }
    await holds('part def Pump { attribute flow : Real default = 1.0; } part left : Pump { attribute :>> flow = 3.0; } part right : Pump; part p { ref part r : Pump = (left); } part q { ref part r : Pump[2] = (left, right); }', ['p.r.flow, q.r.flow', ['open', 'open']], ['left.flow', [3, 3]]);
  }, 60_000);
  it('a requirement by such a reference, where requirements are asked', () =>
    holds(`${PUMPS} part def H { attribute a : Real = 6.0; ref part r : Pump = if a > 5.0 ? left else right; } part h : H; requirement q { subject x : H; require constraint { x.r.flow <= 4.0 } }`, ['left.flow', ['open', 'open'], REQ], ['left.flow', ['none', 9]]), 60_000);
  it('what stands in the body of a reference to it, and the type a reference has it by', async () => {
    await holds(`${PUMPS} part p { ref part r : Pump = left { assert constraint { flow <= 4.0 } } }`, ['left.flow', ['open', 'open']], ['right.flow', ['none', 9]]);
    const T = 'part def T0 { attribute load : Real; } part def Low :> T0 { assert constraint { load <= 4.0 } } part def W { ref part r : T0; }';
    await holds(`${T} part p : T0 { attribute :>> load; assert constraint { load <= 100.0 } } part w : W { ref part :>> r : Low = p; }`, ['p.load', ['open', 'open']]);
    await holds(`${T} part p : T0 { attribute :>> load; assert constraint { load <= 100.0 } } part w : W { ref part :>> r : T0 = p; }`, ['p.load', ['none', 100]]);
    await holds(`${T} part p : Low; part w : W { ref part :>> r : T0 = p; }`, ['p.load', ['none', 4]]);
  }, 60_000);
  it('one that is a subset of the one there is', async () => {
    await holds('part def E { attribute a : Real; assert constraint { a <= 9.0 } attribute f : Real = a; attribute g :> f; assert constraint { g <= 4.0 } } part e1 : E;', ['e1.a', ['open', 'open']]);
    await holds('part def E { attribute f : Real; attribute g :> f; assert constraint { g <= 4.0 } } part e1 : E;', ['e1.g', ['none', 4]]);
    const of = (says: string): string => `part def Pump { attribute flow : Real; assert constraint { flow <= 9.0 } } part def H { part a : Pump; part b :> a; ${says} } part h : H;`;
    await holds(of('assert constraint { b.flow <= 4.0 }'), ['h.a.flow', ['open', 'open']], ['h.b.flow', ['none', 4]]);
    await holds(of(''), ['h.a.flow, h.b.flow', ['none', 9]]);
  }, 60_000);
  it('a default beside a binding of two references, which it gives way to', async () => {
    const W = 'part def W { attribute dia : Real default = 1.0; attribute x : Real; }';
    await holds(`${W} part w : W; part v : W { attribute :>> dia = 5.0; } ref part r : W = w; ref part q : W = v; bind r.dia = q.dia;`, ['w.dia, v.dia', ['open', 'open']]);
    await holds('part a { attribute x : Real default = 1.0; } part b { attribute y : Real; } bind a.x = b.y;', ['a.x, b.y', [1, 1]]);
    // And a fixed number, by the reference of another: no such w.
    await holds(`${W} part w : W { assert constraint { x <= 2.0 } } part p { ref part r : W = w; assert constraint { r.dia >= 3.0 } } part k { attribute y : Real; assert constraint { y <= 1.0 } }`, ['w.x', ['vacuous', 'vacuous']], ['k.y', ['none', 1]]);
  }, 60_000);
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
    expect(vacuityCore).toEqual(['premise:P::r1', 'premise:P::r2']);
  }, 60_000);
});
