/**
 * WHICH THING `bounds` is asked of: the part the name begins with, or any one of a type, with all that holds of it.
 *
 * Every end is worked out by hand from the text of the model. `none` is no end on that side, `vacuous` that there can be no such thing,
 * `open` that it is not told.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, type BoundsReport } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { checkBounds } from '../../src/semantics/bounds';
import { loadZ3, type CheckStatus, type Z3Backend } from '../../src/semantics/smt/z3-bridge';
import { loadModelText } from '../../src/text/load';

type End = number | 'none' | 'vacuous' | 'open';
type Asked = { req?: true; all?: true; free?: string[] };
const REQ: Asked = { req: true };

const loadText = async (text: string): Promise<Model> => (await loadModelText(text)).model!;
const load = (body: string): Promise<Model> => loadText(`package P { private import ScalarValues::*; ${body} }`);
const report = (model: Model, measure: string, { req, all, free }: Asked = {}): Promise<BoundsReport> =>
  boundsReport(model, { measure, sense: 'both', ...(req === undefined ? {} : { withRequirements: true }), ...(all === undefined ? {} : { freeAll: true }), ...(free === undefined ? {} : { free }), timeoutMs: 5_000 });
const endsOf = (r: BoundsReport): End[] => r.bounds.map((b) => (b.outcome === 'unbounded' ? 'none' : b.outcome === 'vacuous' ? 'vacuous' : b.outcome === 'inconclusive' ? 'open' : b.value!));

type Question = [measures: string, ends: [End, End], how?: Asked];

/** The least and the greatest value of each measure, over one model. */
const holds = async (body: string, ...asked: Question[]): Promise<void> => holdsOf(await load(body), asked);
async function holdsOf(model: Model, asked: readonly Question[]): Promise<void> {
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
    holds('part def Vehicle { attribute mass : Real default = 1000.0; attribute load : Real; attribute total : Real = mass + load; } requirement light { subject v : Vehicle; require constraint { v.total <= 2000.0 } } part car : Vehicle { attribute :>> mass = 1500.0; } part van : Vehicle { attribute :>> mass = 1200.0; } satisfy light by van;', ['car.load', ['none', 'none'], REQ], ['van.load', ['none', 800], REQ], ['P::Vehicle::load', ['none', 'none'], REQ]), 60_000);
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
    holds('part def D { attribute d : Real; } part def E { attribute b : Real; assert constraint { b <= 10.0 } part e : D[0..1]; } requirement r1 { subject x : D; require constraint { x.d >= 5.0 } } requirement r2 { subject x : D; require constraint { x.d <= 3.0 } }', ['P::E::b', ['none', 10], REQ], ['P::E::e::d', ['vacuous', 'vacuous'], REQ]), 60_000);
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
  it('two values of two generals this tool does not compare', async () => {
    const two = (one: string, other: string): string => `part def A { attribute v : Real; attribute k : Real = 3.0; attribute c : Real; assert constraint { c <= 1.0 } } part def A1 :> A { attribute :>> v ${one}; } part def A2 :> A { attribute :>> v ${other}; } part y : A1, A2;`;
    await holds(two('= k', '= k * 2.0'), ['y.v, y.c', ['open', 'open']], ['y.v', ['open', 'open'], { all: true }]);
    await holds(two('default = 1.0', 'default = 2.0'), ['y.v', ['open', 'open']], ['y.c', ['none', 1]]);
  }, 60_000);
  it('but not a sum that one value nothing else reads can meet', () =>
    holds('part def W { attribute w : Real; } part def G { attribute m : Real; attribute n : Real; part ws : W[3]; assert constraint { m <= 4.0 } assert constraint { NumericalFunctions::sum(ws.w) + n <= 5.5 } } part g : G; part h : G { assert constraint { n >= 1.0 } }', ['P::G::m, g.m', ['none', 4]], ['h.m', ['open', 'open']]), 60_000);
  it('but not where the value it could be met by is an Integer, or another that is not read has it too', async () => {
    const G = (w: string, n: string, more: string): string => `part def W { ${w} } part def G { attribute m : Real; ${n} part ws : W[3]; assert constraint { m <= 4.0 } ${more} } part g : G;`;
    const REAL = 'attribute w : Real;';
    await holds(G(REAL, 'attribute n : Integer;', 'assert constraint { NumericalFunctions::sum(ws.w) + n == 5.5 }'), ['g.m', ['open', 'open']]);
    await holds(G(REAL, 'attribute n : Real;', 'assert constraint { NumericalFunctions::sum(ws.w) + n <= 5.5 } assert constraint { NumericalFunctions::max(ws.w) + n >= 9.5 }'), ['g.m', ['open', 'open']]);
    // Nor by what is not its own to choose: a constant, a value of a requirement, and a number of another part, which that one limits.
    const K = 'attribute k : Real = 1.0; part def E { attribute x : Real; attribute y : Real; assert constraint { x >= 2.0 } } part p : E;';
    await holds(`${K} assert constraint { NumericalFunctions::max(p.y, 1.0) + k <= 1.0 }`, ['p.x', ['open', 'open']], ['p.x', ['open', 'open'], { all: true }]);
    await holds(`${K} requirement def A { subject q : E; assert constraint { NumericalFunctions::max(q.y, 1.0) + k <= 1.0 } }`, ['p.x, P::E::x', ['open', 'open']]);
    await holds(`${K} requirement def A { subject q : E; attribute c : Real = 1.0; assert constraint { NumericalFunctions::max(q.y, 1.0) + c <= 1.0 } }`, ['p.x', ['open', 'open']]);
    await holds('part def W { attribute w : Real; assert constraint { w >= 0.0 } } part def E { attribute x : Real; part ws : W[3]; assert constraint { x >= 2.0 } } part p : E; part o { attribute n : Real; assert constraint { n >= 100.0 } } assert constraint { NumericalFunctions::sum(p.ws.w) + o.n <= 5.5 }', ['p.x', ['open', 'open']]);
    const ALL = 'assert constraint { ws->forAll { in x : W; x.w <= 2.5 } }';
    await holds(G(REAL, '', ALL), ['g.m', ['none', 4]]);
    await holds(G(`${REAL} assert constraint { w >= 3.0 }`, '', ALL), ['g.m', ['open', 'open']]);
    await holds(G('attribute w : Integer;', '', ALL.replace('<=', '==')), ['g.m', ['open', 'open']]);
  }, 60_000);
  it('nor where the solver does not say whether what else holds of it can', async () => {
    const model = await load(`${E} part p : E { assert constraint { a >= 1.0 } }`);
    const z3 = await loadZ3();
    if (z3.absent) throw new Error(z3.reason);
    const backend: Z3Backend = { ...z3, optimize: (...of) => z3.optimize(...of), check: async (script, how) => ({ ...(await z3.check(script, how)), ...(script.includes('::a|') ? { status: 'unknown' as const } : {}) }) };
    const b = model.all().find((el) => model.qualifiedName(el.id) === 'P::E::b')!;
    const [row] = (await checkBounds(model, { backend, measureId: b.id, measureSpelling: 'p.b', sense: 'max' })).bounds;
    expect([row!.outcome, row!.code]).toEqual(['inconclusive', 'verification/timeout']);
    expect(row!.detail).toContain('whether there can be such a thing at all is not known');
  }, 60_000);
});

describe('what the solver does not say is never taken for a yes or a no', () => {
  const FAULTS = [
    { status: 'unknown', reason: 'timeout', timedOut: true },
    { status: 'unknown', reason: 'incomplete', timedOut: false },
    { status: 'error', reason: 'out of memory', timedOut: false },
  ] as const;
  /** The greatest `x` of p, the `at`-th call to the solver answered by `fault`; and the calls there were, `c`heck and `o`ptimize. */
  async function most(body: string, at?: number, fault?: { status: CheckStatus; reason: string }): Promise<{ end: string; code: string | null; detail: string; calls: string }> {
    const model = await load(body);
    const z3 = await loadZ3();
    if (z3.absent) throw new Error(z3.reason);
    let calls = '';
    const failed = <T extends object>(answer: T): T => (fault !== undefined && calls.length - 1 === at ? { ...answer, ...fault, witness: [], completion: [], core: [], ...('bound' in answer ? { bound: null } : {}) } : answer);
    const backend: Z3Backend = {
      ...z3,
      check: async (...of) => ((calls += 'c'), failed(await z3.check(...of))),
      optimize: async (...of) => ((calls += 'o'), failed(await z3.optimize(...of))),
    };
    const x = model.all().find((el) => model.qualifiedName(el.id) === 'P::E::x')!;
    const [row] = (await checkBounds(model, { backend, measureId: x.id, measureSpelling: 'p.x', sense: 'max' })).bounds;
    return { end: `${row!.outcome} ${row!.value}`, code: row!.code, detail: row!.detail, calls };
  }
  /** `needs`: the calls no answer can do without. */
  const each: [what: string, body: string, clean: string, calls: string, needs: number[]][] = [
    ['an optimum', 'part def E { attribute x : Real; assert constraint { x <= 10.0 } } part p : E;', 'optimum 10', 'cocc', [1, 2, 3]],
    ['no end', 'part def E { attribute x : Real; assert constraint { x >= 1.0 } } part p : E;', 'unbounded null', 'co', [0, 1]],
    ['an end that is not taken', 'part def E { attribute x : Real; assert constraint { x < 10.0 } } part p : E;', 'supremum 10', 'co', [0, 1]],
    ['what holds beside it', 'part def E { attribute x : Real; attribute a : Real; assert constraint { x <= 10.0 } assert constraint { a >= 1.0 } } part p : E;', 'optimum 10', 'ccocc', [1, 2, 3, 4]],
    ['what cannot hold beside it', 'part def E { attribute x : Real; attribute a : Real; assert constraint { x <= 10.0 } assert constraint { a >= 1.0 } assert constraint { a <= 0.0 } } part p : E;', 'vacuous null', 'cc', [1]],
    ['what cannot hold', 'part def E { attribute x : Real; assert constraint { x <= 1.0 } assert constraint { x >= 2.0 } } part p : E;', 'vacuous null', 'c', [0]],
    ['an Integer beside a Real', 'part def E { attribute x : Real; attribute n : Integer; assert constraint { x <= n * 2.0 } assert constraint { n <= 3 } } part p : E;', 'optimum 6', 'cocc', [1]],
  ];
  it.each(each)('%s', async (_what, body, clean, calls, needs) => {
    const right = await most(body);
    expect([right.end, right.calls]).toEqual([clean, calls]);
    for (const fault of FAULTS)
      for (let at = 0; at < calls.length; at++) {
        const row = await most(body, at, fault);
        const how = `call ${at} ${fault.status} (${fault.reason})`;
        expect([how, 'inconclusive null', ...(needs.includes(at) ? [] : [clean])], row.detail).toContain(row.end);
        if (row.end !== clean) expect([how, row.code], row.detail).not.toEqual([how, null]);
        // No defect of this tool or of the model is told where the solver only did not answer.
        if (fault.status === 'unknown') expect(row.detail, how).not.toContain('That is a defect in this tool');
      }
  }, 120_000);
  it('two answers that contradict each other', async () => {
    const row = await most(each[0]![1], 1, { status: 'unsat', reason: '' });
    expect([row.end, row.code]).toEqual(['inconclusive null', 'verification/not-evaluable']);
    expect(row.detail).toContain('of two answers that contradict each other neither is used');
  }, 60_000);
});

it('what a general binds a value to holds too where a special states another', async () => {
  // x is y + 1 of every G, and 3 of every E: y is 2.
  const G = 'part def G { attribute x : Real = y + 1.0; attribute y : Real; assert constraint { y <= 4.0 } }';
  const VALUE = 'attribute :>> x = 3.0;';
  await holds(`${G} part def E :> G { ${VALUE} } part p : E; part q : G { ${VALUE} } part o : G; part def S { part e : E; } part s : S;`, ['p.y, P::E::y, q.y, s.e.y, P::S::e::y', [2, 2]], ['o.y, P::G::y', ['none', 4]], ['o.x', ['none', 5]]);
  // In a part of a type, of a part, and by its name alone.
  await holds(`${G} part def S { part g : G { ${VALUE} } } part s : S; part def T :> S; part t : T; part def R { part g : G; } part r : R { part :>> g { ${VALUE} } }`, ['s.g.y, t.g.y, P::S::g::y, P::T::g::y, r.g.y', [2, 2]], ['P::R::g::y', ['none', 4]]);
  await holds(`${G} part def E :> G { attribute x : Real = 3.0; } part p : E;`, ['p.y, P::E::y', [2, 2]]);
  await holds(`${G} part def E :> G { attribute z : Real; attribute :>> x = 2.0 * z; assert constraint { z <= 1.0 } } part p : E;`, ['p.y, P::E::y, p.z', ['none', 1]]);
  // Released, the 3 is no limit any more, and the binding is. Kept, a relation over a value stated twice is not read.
  await holds(`${G} part def E :> G { ${VALUE} assert constraint { x <= 2.0 } } part p : E;`, ['p.y', ['none', 1], { all: true }], ['p.y', ['open', 'open']]);
  await holds(`${G} part def F :> G { ${VALUE} } part def E :> F { attribute :>> x; } part p : E; part q : F { attribute :>> x; }`, ['p.y, P::E::y, q.y', [2, 2]]);
  await holds('part def G { attribute x : Real = y + 1.0; attribute y : Real; } part def F :> G { attribute :>> x = z * 2.0; attribute z : Real; } part def E :> F { attribute :>> x = 3.0; } part p : E; part q : F { attribute :>> x = 3.0; }', ['p.y, P::E::y, q.y', [2, 2]], ['p.z, q.z', [1.5, 1.5]]);
  // Two numbers for one value, and a default, which gives way.
  await holds('part def G { attribute x : Real = 2.0; attribute y : Real; assert constraint { y <= x } } part def E :> G { attribute :>> x = 3.0; } part p : E; part o : G;', ['p.y, P::E::y', ['vacuous', 'vacuous']], ['o.y', ['none', 2]]);
  await holds(`${G.replace('= y', 'default = y')} part def E :> G { ${VALUE} } part p : E;`, ['p.y, P::E::y', ['none', 4]], ['p.x', [3, 3]]);
}, 120_000);

it('a part of the package that is given another has what that one has', async () => {
  const T0 = 'part def T0 { attribute load : Real default = 1.0; attribute free : Real; assert constraint { free <= load } }';
  await holds(`${T0} part def T1 { attribute L : Real default = 1.0; part a : T0; bind a.load = L; } part top : T1 { attribute :>> L = 50.0; } part pp : T0 = top.a; part o : T0;`, ['pp.load, P::pp::load, top.a.load', [50, 50]], ['pp.free', ['none', 50]], ['o.free', ['none', 1]]);
  await holds(`${T0} part top : T0 { attribute :>> load = 50.0; } part pp : T0; bind pp = top;`, ['pp.load, top.load', [50, 50]], ['pp.free', ['none', 50]]);
  // Where both say something of their own each number is one, and what is said of it by either name holds.
  await holds(`${T0} part own : T0 { attribute :>> load = 50.0; } part rest : T0 { assert constraint { free <= 0.5 } } bind own = rest;`, ['own.load, rest.load', [50, 50]], ['own.free, rest.free', ['none', 0.5]]);
  await holds(`${T0} part 'p 1' : T0 { attribute :>> load = 50.0; } ref part r1 : T0 = 'p 1'; ref part r2 : T0 = r1; assert constraint { r1.free <= 40.0 }`, ['r2.load', [50, 50]], ['r2.free, r1.free', ['none', 40]]);
  await holds(`${T0} part p1 : T0; part p2 : T0; ref part r : T0[2] = (p1, p2); ref part own : T0 = p1 { assert constraint { free <= 0.5 } }`, ['r.free', ['open', 'open']], ['own.free, p1.free', ['none', 0.5]], ['p2.free', ['open', 'open']]);
  // The body of `own` is about p1. Of p2 nothing is told where the two are in a list.
  await holds(`${T0} part p1 : T0; part p2 : T0; ref part own : T0 = p1 { assert constraint { free <= 0.5 } }`, ['own.free, p1.free', ['none', 0.5]], ['p2.free', ['none', 1]]);
}, 60_000);

describe('a binding that names a value by its type', () => {
  const TWO = 'part def Supply { attribute level : Real; assert constraint { level <= 9.0 } } part def Sink { attribute level : Real; attribute x : Real; assert constraint { x <= 3.0 } bind level = Supply::level; }';
  it('is of the one there is, or of any, where it is written in the type of the thing', async () => {
    await holds(`${TWO} part s : Sink;`, ['s.level, P::Sink::level', ['none', 9]]);
    await holds(`${TWO} part s : Sink; part u : Supply { attribute :>> level = 7.0; }`, ['s.level', [7, 7]]);
    await holds('part def Supply { attribute level : Real = 5.0; } part def Sink { attribute level : Real; bind level = Supply::level; } part s : Sink;', ['s.level, P::Sink::level', [5, 5]]);
    await holds('part def Supply { attribute level : Real; assert constraint { level <= 9.0 } } part def K { attribute level : Real; } part def Sink { part k : K; bind k.level = Supply::level; } part def Rig { part sink : Sink; } part rig : Rig;', ['rig.sink.k.level', ['none', 9]]);
  }, 60_000);
  it('holds the other way as well, and of two it is not said which', async () => {
    await holds('part def Supply { attribute level : Real; } part def Sink { attribute level : Real; bind level = Supply::level; assert constraint { level <= 4.0 } } part s : Sink; part u : Supply;', ['u.level', ['none', 4]]);
    await holds(`${TWO} part s : Sink; part u : Supply; part u2 : Supply;`, ['s.level', ['open', 'open']]);
    await holds(`${TWO} part s : Sink; part u : Supply { assert constraint { level >= 10.0 } } part o { attribute y : Real; assert constraint { y <= 2.0 } }`, ['s.x', ['vacuous', 'vacuous']], ['o.y', ['none', 2]]);
  }, 60_000);
  it('brings in what each that has the binding says of its own', async () => {
    const SINK = 'part def Supply { attribute level : Real; } part u : Supply; part def Sink { attribute level : Real; bind level = Supply::level; assert constraint { level <= 4.0 } }';
    await holds(`${SINK} part s : Sink { assert constraint { level <= 3.0 } }`, ['u.level, P::Supply::level', ['none', 3]]);
    await holds(`${SINK} part def Rig { part k : Sink { assert constraint { level <= 3.0 } } } part rig : Rig;`, ['u.level', ['none', 3]]);
    await holds(`${SINK} part s : Sink; requirement r { subject x : Sink = s; require constraint { x.level <= 3.0 } }`, ['u.level', ['none', 3], REQ], ['u.level', ['none', 4]]);
  }, 60_000);
  it('says nothing where there is none of the type that has it', () =>
    holds('part def D { attribute u : Real; assert constraint { u <= 0.0 } bind u = E::x; } part def E { attribute x : Real; assert constraint { x >= 2.5 } } part p : E;', ['p.x, P::E::x', [2.5, 'none']], ['P::D::u', ['vacuous', 'vacuous']]), 60_000);
  it('leaves what is asked of one of a type as it is, where it joins the parts of a rig', async () => {
    const RIG = 'part def Supply { attribute level : Real = 12.0; } part def Sink { attribute level : Real = 12.0; } part def Rig { part supply : Supply; part sink : Sink; bind Supply::level = Sink::level; } requirement def Top { subject sys : Rig; require constraint { sys.sink.level >= 1.0 } }';
    await holds(`${RIG} requirement def Good { subject k : Sink; require constraint { k.level >= 2.0 } } satisfy Top by Rig; satisfy Good by Rig::sink;`, ['P::Sink::level', [12, 12], REQ]);
    await holds(`${RIG} requirement def Bad { subject k : Sink; require constraint { k.level <= 5.0 } } satisfy Top by Rig; satisfy Bad by Rig::sink;`, ['P::Rig::sink::level', ['vacuous', 'vacuous'], REQ], ['P::Sink::level', [12, 12], REQ], ['P::Rig::sink::level', [12, 12]]);
  }, 60_000);
});

describe('what a requirement asserts of its subject', () => {
  const R = 'requirement def R { subject x : A; assert constraint { x.m <= 20.0 } require constraint { x.m <= 25.0 } }';
  it('is a fact of each it is asked of, whether requirements are asked or not', async () => {
    await holds(`part def A { attribute m : Real; } part a : A; part b : A; ${R} satisfy R by a;`, ['a.m', ['none', 20]], ['b.m, P::A::m', ['none', 'none']], ['a.m', ['none', 20], REQ], ['b.m, P::A::m', ['none', 'none'], REQ]);
    await holds(`part def A { attribute m : Real; attribute k : Real; assert constraint { k <= 1.0 } } part a : A { assert constraint { m >= 21.0 } } part b : A; ${R}`, ['a.k', ['vacuous', 'vacuous']], ['b.k', ['none', 1]]);
    await holds('part def A { attribute m : Real; } part def S { part a : A; attribute c : Real; assert constraint { c == a.m + 1.0 } } part s : S; requirement def G { subject x : A; assert constraint { x.m <= 20.0 } } requirement def R :> G { subject x : A; require constraint { x.m <= 25.0 } }', ['s.c', ['none', 21]]);
  }, 60_000);
  it('of the one it is bound to alone, and not where it is not read', async () => {
    await holds('part def A { attribute m : Real; } part a : A; part b : A; requirement r { subject x : A = a; assert constraint { x.m <= 20.0 } }', ['a.m', ['none', 20]], ['b.m', ['none', 'none']]);
    await holds('part def A { attribute m : Real; } part def B { attribute k : Real; assert constraint { k <= 1.0 } } part b : B; part a : A { assert constraint { m <= 30.0 } } requirement def R { subject x : A; assert constraint { x.m % 2.0 == 0.0 } }', ['a.m', ['open', 'open']], ['b.k', ['none', 1]]);
    // Whether what an analysis asserts of its subject is so of every A is not told.
    await holds('part def A { attribute m : Real; } part a : A; analysis def R { subject x : A; assert constraint { x.m <= 20.0 } }', ['a.m', ['open', 'open']]);
  }, 60_000);
});

describe('what is refused before it is read', () => {
  const E100 = 'part def E { attribute x : Real; assert constraint { x <= 100.0 } } part p : E; part def B { attribute y : Real; assert constraint { y <= 7.0 } } part other : B;';
  it('leaves open what it names by a type, wherever it is written', async () => {
    for (const said of ['assert constraint { E::x <= 4.0 }', 'part watcher { assert constraint { E::x <= 4.0 } }', 'part def F { assert constraint { E::x <= 4.0 } } part f : F;', 'attribute c : Real = E::x + 1.0; assert constraint { c <= 5.0 }']) {
      await holds(`${E100} ${said}`, ['p.x, P::E::x', ['open', 'open']], ['other.y', ['none', 7]]);
    }
    await holds(`${E100} requirement r { require constraint { E::x <= 4.0 } }`, ['p.x, P::E::x', ['open', 'open'], REQ], ['p.x', ['none', 100]], ['other.y', ['none', 7], REQ]);
    // A value that nothing limits says nothing of what it is worked out from.
    await holds(`${E100} attribute c : Real = E::x + 1.0;`, ['p.x', ['none', 100]]);
  }, 120_000);
  it('leaves open what a requirement without a subject reads by a value of its own', async () => {
    const CAR = 'part def Vehicle { attribute dry : Real; attribute fuel : Real; assert constraint { fuel >= 0.0 and fuel <= 5000.0 } assert constraint { dry >= 100.0 } } part car : Vehicle; part van : Vehicle;';
    await holds(`${CAR} requirement mass { attribute actual : Real = car.dry + car.fuel; require constraint { actual <= 2000.0 } }`, ['car.fuel', ['open', 'open'], REQ], ['car.fuel', [0, 5000]], ['van.fuel', [0, 5000], REQ]);
    const TANK = 'part def Tank { attribute level : Real; assert constraint { level >= 0.0 and level <= 100.0 } }';
    for (const [tank, clause] of [['part tank : Tank;', 'v <= 4.0'], ['part tank : Tank { attribute :>> level; }', 'NumericalFunctions::max(v, 1.0) <= 4.0']] as const) {
      const LOW = `requirement def Limited { in attribute v : Real; require constraint { ${clause} } } requirement low : Limited { in attribute :>> v = tank.level; }`;
      await holds(`${TANK} ${tank} part spare : Tank; ${LOW} requirement high { subject t : Tank = tank; require constraint { t.level >= 50.0 } }`, ['tank.level', ['open', 'open'], REQ], ['tank.level', [0, 100]], ['spare.level', [0, 100], REQ]);
    }
  }, 120_000);
  it('leaves open what reads a constant of which it is said', async () => {
    const K = 'attribute k : Real = 3.0; attribute j : Real = 2.0; part def E { attribute x : Real; assert constraint { x <= k } } part p : E; part q { attribute y : Real; assert constraint { y <= j } }';
    await holds(`${K} assert constraint { NumericalFunctions::max(k, 1.0) >= 5.0 }`, ['p.x, P::E::x', ['open', 'open']], ['q.y', ['none', 2]]);
    await holds(`${K} assert constraint { k >= 5.0 }`, ['p.x, P::E::x', ['vacuous', 'vacuous']], ['q.y', ['none', 2]]);
    // Of another part it is said of that one, whoever reads the constant.
    await holds(`${K} assert constraint { NumericalFunctions::max(k, q.y) <= 5.0 }`, ['p.x', ['none', 3]], ['q.y', ['open', 'open']]);
  }, 60_000);
  it('what limits a value worked out from a number of the thing is said of the thing', async () => {
    const E4 = 'part def E { attribute x : Real = 4.0; attribute y : Real; assert constraint { y <= 1.0 } } part p : E; part q : E;';
    // 4 + 1 = 5 and 5 * 2 = 10, which is no 9: there is no such p, as where it is written in one.
    for (const said of ['attribute c : Real = p.x + 1.0; attribute d : Real = c * 2.0; assert constraint { d <= 9.0 }', 'assert constraint { (p.x + 1.0) * 2.0 <= 9.0 }']) {
      await holds(`${E4} ${said}`, ['p.y', ['vacuous', 'vacuous']], ['q.y, P::E::y', ['none', 1]]);
    }
    await holds(`${E4} requirement r { attribute c : Real = p.x; require constraint { c == 9.5 } }`, ['p.y', ['vacuous', 'vacuous'], REQ], ['q.y', ['none', 1], REQ], ['p.y', ['none', 1]]);
    await holds(`${E4} requirement r { attribute c : Real = p.x; require constraint { NumericalFunctions::max(c, 1.0) == 9.5 } }`, ['p.x, p.y', ['open', 'open'], REQ], ['q.y', ['none', 1], REQ]);
    await holds('part def Q { attribute x : Real; attribute y : Real; assert constraint { y <= 1.0 } } part a : Q { attribute :>> x = 3.0; } part b : Q { attribute :>> x = 4.0; } part c : Q; attribute z : Real = a.x + b.x; assert constraint { z <= 5.0 }', ['a.y, b.y', ['vacuous', 'vacuous']], ['c.y', ['none', 1]]);
    const TOP = 'attribute top : Real = 4.0; part def E { attribute y : Real; assert constraint { y <= top } } part p : E; part q { attribute x : Real = 1.0; attribute y : Real; assert constraint { y <= 1.0 } }';
    await holds(`${TOP} attribute z : Real = top * 2.0; assert constraint { z <= 3.0 }`, ['p.y', ['vacuous', 'vacuous']], ['q.y', ['none', 1]]);
    // A constant ties nobody to another who reads it.
    await holds(`${TOP} attribute z : Real = top + q.x; assert constraint { z <= 3.0 }`, ['p.y', ['none', 4]], ['q.y', ['vacuous', 'vacuous']]);
  }, 120_000);
  it('and a value the reading leaves out has no end', () =>
    holds('part def A { attribute a : Real default = 11.0; } part def A2 :> A { attribute :>> a default = 13.0; } part def H { part p : A; } part def H1 :> H { part :>> p { attribute q :>> a = 16.0; } } part def U { part w : H1 { part :>> p : A2; } attribute k : Real = 5.0; bind k = w.p.a; }', ['P::U::k', ['open', 'open']]), 60_000);
});

it('what its type says of a value counts where no relation reads it', async () => {
  const read = (names: string): string => `requirement q { subject x : E; require constraint { ${names} <= 5 } }`;
  await holds(`part def E { attribute n : Natural; attribute m : Positive; } part p : E; ${read('x.n + x.m')}`, ['p.n, P::E::n', [0, 'none']], ['p.m', [1, 'none']], ['p.n', [0, 4], REQ]);
  // One of several numbers, which are not read, and one that is said.
  await holds(`enum def Size :> Real { enum small = 1.0; enum big = 2.0; } part def E { attribute s : Size; } part p : E; part def F { attribute t : Size = Size::big; } part f : F; ${read('x.s')}`, ['p.s, P::E::s', ['open', 'open']], ['f.t', [2, 2]]);
}, 60_000);

it('a part of which there are as many as a number says has to be there where that is one or more', async () => {
  const of = (n: string): string => `${n} part def G { attribute a : Real; assert constraint { a >= 2.0 } assert constraint { a <= 1.0 } } part def T { part g : G [n]; attribute c : Real; assert constraint { c >= 2.0 } } part t : T;`;
  await holds(of('attribute n : Integer = 2;'), ['t.c', ['vacuous', 'vacuous']]);
  await holds(of('attribute n : Integer = 0;'), ['t.c', [2, 'none']]);
  await holds(of('attribute n : Integer;'), ['t.c', ['open', 'open']]);
}, 60_000);

describe('what is said of it by a name that is not followed leaves it open', () => {
  const PUMPS = 'part def Pump { attribute flow : Real; assert constraint { flow <= 9.0 } } part left : Pump; part right : Pump;';
  it('a reference that is given a thing by more than a name', async () => {
    // `(left)` is left, and `left ?? right` is left where there always is one; which of two a condition gives is not told.
    for (const [given, end] of [['(left)', ['none', 4]], ['if a > 5.0 ? left else right', ['open', 'open']], ['left ?? right', ['none', 4]]] as const) {
      const ref = `attribute a : Real = 6.0; ref part r : Pump = ${given};`;
      await holds(`${PUMPS} part other { attribute k : Real; assert constraint { k <= 3.0 } } part p { ${ref} assert constraint { r.flow <= 4.0 } }`, ['left.flow', [...end]], ['other.k', ['none', 3]]);
      // Nothing is said by r here: left has its own limit.
      await holds(`${PUMPS} part p { ${ref} }`, ['left.flow', ['none', 9]]);
    }
    await holds('part def Pump { attribute flow : Real default = 1.0; } part left : Pump { attribute :>> flow = 3.0; } part right : Pump; part p { ref part r : Pump = (left); } part q { ref part r : Pump[2] = (left, right); }', ['q.r.flow', ['open', 'open']], ['p.r.flow, left.flow', [3, 3]]);
  }, 60_000);
  it('a requirement by such a reference, where requirements are asked', () =>
    holds(`${PUMPS} part def H { attribute a : Real = 6.0; ref part r : Pump = if a > 5.0 ? left else right; } part h : H; requirement q { subject x : H; require constraint { x.r.flow <= 4.0 } }`, ['left.flow', ['open', 'open'], REQ], ['left.flow', ['none', 9]]), 60_000);
  it('what stands in the body of a reference to it, and the type a reference has it by', async () => {
    await holds(`${PUMPS} part p { ref part r : Pump = left { assert constraint { flow <= 4.0 } } }`, ['left.flow', ['open', 'open']], ['right.flow', ['none', 9]]);
    const T = 'part def T0 { attribute load : Real; } part def Low :> T0 { assert constraint { load <= 4.0 } } part def W { ref part r : T0; }';
    // What a reference of a narrower type names is of that type.
    await holds(`${T} part p : T0 { attribute :>> load; assert constraint { load <= 100.0 } } part w : W { ref part :>> r : Low = p; }`, ['p.load', ['none', 4]]);
    await holds(`${T} part p : T0 { attribute :>> load; assert constraint { load <= 100.0 } } part w : W { ref part :>> r : T0 = p; }`, ['p.load', ['none', 100]]);
    await holds(`${T} part p : Low; part w : W { ref part :>> r : T0 = p; }`, ['p.load', ['none', 4]]);
  }, 60_000);
  it('one that is a subset of the one there is', async () => {
    // Of numbers the one that is a subset of one number is that number.
    await holds('part def E { attribute a : Real; assert constraint { a <= 9.0 } attribute f : Real = a; attribute g :> f; assert constraint { g <= 4.0 } } part e1 : E;', ['e1.a', ['none', 4]]);
    await holds('part def E { attribute f : Real; attribute g :> f; assert constraint { g <= 4.0 } } part e1 : E;', ['e1.g', ['none', 4]]);
    const of = (says: string): string => `part def Pump { attribute flow : Real; assert constraint { flow <= 9.0 } } part def H { part a : Pump; part b :> a; ${says} } part h : H;`;
    await holds(of('assert constraint { b.flow <= 4.0 }'), ['h.a.flow', ['open', 'open']], ['h.b.flow', ['none', 4]]);
    await holds(of(''), ['h.a.flow, h.b.flow', ['none', 9]]);
  }, 60_000);
  it('a default beside a binding of two references, which it gives way to', async () => {
    const W = 'part def W { attribute dia : Real default = 1.0; attribute x : Real; }';
    await holds(`${W} part w : W; part v : W { attribute :>> dia = 5.0; } ref part r : W = w; ref part q : W = v; bind r.dia = q.dia;`, ['w.dia', ['open', 'open']], ['v.dia', [5, 5]]);
    await holds('part a { attribute x : Real default = 1.0; } part b { attribute y : Real; } bind a.x = b.y;', ['a.x, b.y', [1, 1]]);
    // And a fixed number, by the reference of another: no such w.
    await holds(`${W} part w : W { assert constraint { x <= 2.0 } } part p { ref part r : W = w; assert constraint { r.dia >= 3.0 } } part k { attribute y : Real; assert constraint { y <= 1.0 } }`, ['w.x', ['vacuous', 'vacuous']], ['k.y', ['none', 1]]);
  }, 60_000);
});

describe('a number it reads of another is what that one has, or nothing', () => {
  const D = 'part def D { attribute w : Real; }';
  const G = `${D} part g : D { attribute :>> w = 3.0; }`;
  const H = 'part h { attribute x : Real; assert constraint { x <= g.w } }';
  /** What h may be where the number it reads cannot be. */
  const NO: [measures: string, ends: [End, End]] = ['h.x', ['vacuous', 'vacuous']];
  const THREE: [measures: string, ends: [End, End]] = ['h.x', ['none', 3]];
  it('two numbers a binding joins, whatever h does with one of them', async () => {
    const two = (z: string): string => `${G} attribute z : Real = ${z}; bind g.w = z;`;
    const type = 'part def H { attribute asked : Real = if g.w < 4.0 ? 1.0 else 0.0; } part h : H;';
    await holds(`${two('5.0')} ${type}`, ['h.asked, P::H::asked, g.w', ['vacuous', 'vacuous']]);
    await holds(`${two('3.0')} ${type}`, ['h.asked, P::H::asked', [1, 1]], ['g.w', [3, 3]]);
    await holds(`${two('5.0')} ${H}`, NO);
    await holds(`${two('10.0 / 2.0')} ${H}`, NO);
    await holds(`${two('6.0 / 2.0')} ${H}`, THREE);
    // Through what is worked out from it, and in what is required.
    await holds(`${two('5.0')} attribute y : Real = g.w * 2.0; part h { attribute x : Real; attribute b : Real = y + 1.0; assert constraint { x <= b } }`, ['h.x, h.b', ['vacuous', 'vacuous']]);
    await holds(`${two('5.0')} part def H { attribute x : Real; } part h : H; requirement r { subject s : H; require constraint { s.x <= g.w } }`, ['h.x', ['vacuous', 'vacuous'], REQ], ['h.x', ['none', 'none']]);
    await holds(`${D} part def S { part g : D { attribute :>> w = 3.0; } attribute z : Real = 5.0; bind g.w = z; } part s : S; part h { attribute x : Real; assert constraint { x <= s.g.w } }`, NO);
  }, 120_000);
  it('a second number by an equation, a limit, its type or a general of that', async () => {
    for (const says of ['w == 5.0', 'w <= 2.0', 'w >= 10.0 / 2.0']) {
      await holds(`part def D { attribute w : Real; assert constraint { ${says} } } part g : D { attribute :>> w = 3.0; } ${H}`, NO);
      await holds(`part def D { attribute w : Real = 3.0; assert constraint { ${says} } } part g : D; ${H}`, NO);
      await holds(`${G} assert constraint { g.${says} } ${H}`, NO);
    }
    await holds(`part def D { attribute w : Real; attribute y : Real = 5.0; bind w = y; } part g : D { attribute :>> w = 3.0; } ${H}`, NO);
    await holds(`part def A { attribute w : Real = 3.0; } part def B { attribute w : Real = 5.0; } part g : A, B; ${H}`, NO);
    // Which of two that are redefined is not read.
    await holds(`part def D { attribute w : Real = 5.0; } part g : D { attribute :>> w = 3.0; } ${H}`, ['h.x', ['open', 'open']]);
    await holds(`${G} requirement q { subject d : D; require constraint { d.w >= 5.0 } } ${H}`, ['h.x', ['vacuous', 'vacuous'], REQ], THREE);
  }, 120_000);
  it('a number an equation in its type gives it is that of the part named', async () => {
    const N = 'part def N { attribute w : Real; attribute m : Real; assert constraint { w == m * 2.0 } assert constraint { m == 7.5 } } part q : N;';
    const h = (max: string): string => `part h { attribute x : Real; assert constraint { x <= ${max} } }`;
    await holds(`${N} ${h('q.w')}`, ['h.x', ['none', 15]]);
    await holds(`${N} part q2 : N { assert constraint { w <= 3.0 } } ${h('q.w')}`, ['h.x', ['none', 15]]);
    await holds(`${N} part q2 : N { assert constraint { w <= 3.0 } } ${h('q2.w')}`, NO);
    // Where a package says it of a constant, the constant is that or nothing.
    await holds(`${N} attribute c : Real = 15.0; assert constraint { c == q.w } ${h('c')}`, ['h.x', ['none', 15]]);
    await holds(`${N} attribute c : Real = 0.5; assert constraint { c == q.w } ${h('c')}`, NO);
    await holds(`${N} attribute c : Real = 15.0; assert constraint { c == q.w } requirement r { subject s : N; require constraint { s.w <= 5.5 } } ${h('c')}`, ['h.x', ['vacuous', 'vacuous'], REQ], ['h.x', ['none', 15]]);
  }, 120_000);
  it('by a chain of values, open or not', async () => {
    const chain = (z: string): string => `${G} part q : D; attribute z : Real = ${z}; bind g.w = q.w; bind q.w = z; ${H}`;
    await holds(chain('5.0'), NO);
    await holds(chain('3.0'), THREE);
    await holds(`${G} part q : D { attribute :>> w = 5.0; } bind g.w = q.w; ${H}`, NO);
    await holds(`${D} part q : D { attribute :>> w = 3.0; assert constraint { w >= 4.0 } } part g : D { attribute :>> w = q.w; } ${H}`, NO);
    await holds(`part def D { attribute w : Real; attribute m : Real; assert constraint { w == m * 2.0 } assert constraint { m >= 4.0 } } part g : D { attribute :>> w = 3.0; } ${H}`, NO);
    await holds(`${G} part k { attribute x : Real; bind x = g.w; assert constraint { x >= 9.0 } } ${H}`, NO);
    await holds(`${G} part q : D; attribute z : Real = 5.0; assert constraint { g.w == q.w * 2.0 } bind q.w = z; ${H}`, NO, ['g.w', ['vacuous', 'vacuous']]);
    await holds(`${G} part q : D; attribute z : Real = 1.0; assert constraint { g.w <= q.w } bind q.w = z; ${H}`, NO, ['g.w', ['vacuous', 'vacuous']]);
    await holds(`part cfg { attribute top : Real = 5.0; } part def D { attribute w : Real; bind w = cfg.top; } part g : D { attribute :>> w = 3.0; } ${H}`, NO);
    // A default gives way.
    await holds(`part def D { attribute w : Real default = 3.0; } part g : D; attribute z : Real = 5.0; bind g.w = z; ${H}`, ['h.x', ['none', 5]]);
  }, 120_000);
  it('a constant that is one value with another', async () => {
    const h = 'part h { attribute x : Real; assert constraint { x <= c } }';
    const C = 'attribute c : Real = 3.0; attribute z : Real = 5.0;';
    await holds(`${C} bind c = z; ${h}`, NO);
    await holds(`${C} part g : D { attribute :>> w = 5.0; } ${D} bind c = g.w; ${h}`, NO);
    await holds(`${C} part g : D { attribute :>> w = 5.0; } ${D} assert constraint { c == g.w } ${h}`, NO);
    await holds(`${C} ${D} part g : D; bind c = g.w; bind g.w = z; ${h}`, NO);
    await holds(`${C} requirement r { attribute k : Real = 3.0; } bind r.k = z; part h { attribute x : Real; assert constraint { x <= r.k } }`, NO);
    await holds(`${C} ${D} part g : D { attribute :>> w = 5.0; } assert constraint { c == g.w * 2.0 } ${h}`, NO);
    await holds(`${C} ${D} part g : D; bind g.w = z; assert constraint { g.w / 2.0 == c } ${h}`, NO);
    await holds(`${C} ${D} part g : D; attribute z6 : Real = 6.0; bind g.w = z6; assert constraint { g.w / 2.0 == c } ${h}`, THREE);
    // Of what is bound to it, what has nothing to do with that value is no matter of h.
    await holds(`${C} part def E { attribute w : Real; attribute a : Real; assert constraint { a >= 2.0 } assert constraint { a <= 1.0 } } part g : E; bind g.w = c; ${h}`, THREE);
  }, 120_000);
  it('at the ends of an interface', async () => {
    const between = (n: string): string => `port def O { attribute v : Real; } interface def L { end port a : O; end port b : O; assert constraint { a.v == b.v } } part g { port o : O { attribute :>> v = 3.0; } } part q { port i : O { attribute :>> v = ${n}; } } interface l : L connect g.o to q.i; part h { attribute x : Real; assert constraint { x <= g.o.v } }`;
    await holds(between('5.0'), NO);
    await holds(between('3.0'), THREE);
  }, 60_000);
  it('and what is not read of it leaves h open', async () => {
    const most = (name: string): string => `assert constraint { NumericalFunctions::max(${name}, 1.0) <= 2.0 }`;
    const OPEN: [measures: string, ends: [End, End]] = ['h.x', ['open', 'open']];
    await holds(`part def D { attribute w : Real; ${most('w')} } part g : D { attribute :>> w = 3.0; } ${H}`, OPEN);
    await holds(`${G} ${most('g.w')} ${H}`, OPEN);
    await holds(`${G} attribute z : Real = NumericalFunctions::max(4.0, 5.0); bind g.w = z; ${H}`, OPEN);
    // By a value that is limited itself, no sum can be met.
    await holds(`part def D { attribute w : Real; attribute u : Real; assert constraint { u >= 100.0 } assert constraint { NumericalFunctions::max(w, 1.0) + u <= 5.0 } } part g : D { attribute :>> w = 3.0; } ${H}`, OPEN);
  }, 120_000);
  it('and a type is found by its name with its package and without', () =>
    holds('part def D { attribute w : Real; assert constraint { w <= 3.0 } } part def G { part d : D; } part g : G;', ['P::D.w, P::D::w, D.w, D::w, G.d.w, G::d::w, P::G::d.w, g.d.w', ['none', 3]]), 60_000);
  it('and by a path with its package it is what it is by the path alone, also where the name says less', () =>
    holds('part def T { attribute load : Real default = 1.0; } part def W { part p1 : T; part p2 :> p1; } part w : W { part :>> p1 { attribute :>> load = 50.0; } }', ['w.p2.load, P::w.p2.load', [50, 50]]), 60_000);
  it('and by a path it is the same as by a name: what a redefined reference refers to is not read', async () => {
    const ALL = 'w2.r.y, P::w2.r.y, P::w2::r.y, P::w2::r::y';
    // `= a` is so of every W, and `= b` beside it says otherwise: only a default gives way.
    for (const says of ['default = a', '= a']) for (const it of ['ref part :>> r ::> b;', 'ref part :>> r : A;', 'ref part :>> r = b;'])
      await holds(`part def A { attribute y : Real default = 7.0; } part def W { ref part r : A ${says}; } part a : A; part b : A { attribute :>> y = 4.0; } part w2 : W { ${it} }`, [ALL, it.includes('=') && says.startsWith('default') ? [4, 4] : ['open', 'open']]);
  }, 120_000);
  it('or it is open, where there can be no such g, or that is not known; and who else reads it is no matter', async () => {
    for (const says of ['a >= 2.0 } assert constraint { a <= 1.0', 'NumericalFunctions::max(a, 1.0) <= 0.5']) {
      await holds(`part def D { attribute w : Real; attribute a : Real; assert constraint { ${says} } } part g : D { attribute :>> w = 3.0; } part g2 : D { attribute :>> w = 4.0; } attribute total : Real = g.w + g2.w; ${H} part h2 { attribute x : Real; assert constraint { x <= total } }`, ['h.x, h2.x', ['open', 'open']], ['g.w', says.startsWith('a') ? ['vacuous', 'vacuous'] : ['open', 'open']]);
    }
    await holds(`part def D { attribute w : Real = 3.0; attribute u : Real; assert constraint { w == u } } part g : D; part g2 : D { attribute :>> u = 9.0; } ${H} part h2 { attribute x : Real; assert constraint { x <= g2.w } }`, THREE, ['h2.x', ['vacuous', 'vacuous']]);
    const E1 = 'part def D { attribute w : Real; attribute b : Real; assert constraint { b <= 10.0 } } part g : D { attribute :>> w = 3.0; }';
    await holds(`${E1} part k { attribute x : Real; assert constraint { x <= g.w } assert constraint { x >= 9.0 } } ${H}`, THREE, ['g.b', ['none', 10]], ['g.w', [3, 3]], ['k.x', ['vacuous', 'vacuous']]);
    // By a requirement of its own as well.
    await holds(`${E1} part def K { attribute x : Real; } part k : K { assert constraint { x >= 9.0 } } requirement r { subject s : K = k; require constraint { s.x <= g.w } } ${H}`, ['h.x', ['none', 3], REQ], ['g.b', ['none', 10], REQ], ['k.x', ['vacuous', 'vacuous'], REQ]);
    for (const says of ['x >= 5.0', 'NumericalFunctions::max(x, 1.0) <= 0.5', 'NumericalFunctions::max(a, 1.0) <= 0.5']) {
      const most = says.includes('(x') || says.startsWith('x') ? 'x' : 'a';
      await holds(`part cfg { attribute top : Real = 3.0; } part def E { attribute x : Real; attribute a : Real; assert constraint { x <= cfg.top } } part p : E; part q : E { assert constraint { ${says} } }`, ['p.x', ['none', 3]], ['cfg.top', [3, 3]], [`q.${most}`, most === 'x' && says.startsWith('x') ? ['vacuous', 'vacuous'] : ['open', 'open']]);
    }
  }, 120_000);
});

describe('one value, however its name is spelled', () => {
  it('through a reference', () =>
    holds('part def W { attribute v : Real default = 1.0; } part def E { part w : W; ref part r : W = w; } part f : E { part :>> w { attribute :>> v = 3.0; } }', ['P::f::r::v, f.r.v, P::f.r.v, f.w.v, P::f::w::v', [3, 3]], ['P::E::r::v, P::E::w::v', [1, 1]]), 60_000);
  it('a name that holds a dot, quoted or in the qualified name of the model', async () => {
    const DOT = "part def E { attribute 'a.b' : Real = 25.0; attribute c : Real; attribute 'd.e' : Real; assert constraint { c <= 'a.b' } } part p : E;";
    await holds(DOT, ["P::E::a.b, P::E::'a.b', p.'a.b', P::p::'a.b'", [25, 25]], ['P::E::c, p.c', ['none', 25]]);
    await holds(`${DOT} attribute top : Real = 4.0; part s { part 'q.r' : E; assert constraint { 'q.r'.'d.e' <= top } } requirement r { subject x : E; require constraint { x.'d.e' >= 1.0 } }`, ["s.'q.r'.'d.e', P::s::'q.r'::'d.e'", [1, 4], REQ], ["p.'d.e'", [1, 'none'], REQ]);
    // One that is a subset of another is that one, where there is one.
    await holds("part def E { attribute 'a.a' : Real; assert constraint { 'a.a' <= 9.0 } attribute 'g.g' :> 'a.a'; assert constraint { 'g.g' <= 4.0 } } part e1 : E;", ["e1.'a.a'", ['none', 4]]);
  }, 60_000);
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

describe('the reason a row gives is about the thing asked', () => {
  const detail = async (body: string, measure: string, how?: Asked): Promise<string> => {
    const r = await report(await load(body), measure, how);
    return `${r.asked ?? r.measure?.qualifiedName}: ${r.bounds[1]!.detail}`;
  };
  it('a relation that reads it and was refused is no relation too few', async () => {
    const TWO = 'part def E { attribute a : Real; attribute b : Real; assert constraint { a <= 10.0 } } part p : E; requirement r { require constraint { p.b <= p.a } }';
    expect(await detail(TWO, 'p.b', REQ)).toMatch(/^P::p::b: no relation this lane encodes reads `P::p::b`.*: 1 relation\(s\) that read it, or may, were refused \(P::r::/);
    expect(await detail(TWO, 'p.b')).toMatch(/^P::p::b: no relation this lane encodes reads `P::p::b`.*: a measure is bounded by the relations that mention it\. /);
  }, 60_000);
  it('where what cannot hold is about another value of it, there can be no such thing', async () => {
    expect(await detail(`${E} part p : E; ${APART}`, 'p.b', REQ)).toMatch(/^P::p::b: there can be no such `P::p`, and without one `P::p::b` has no max: .* \(core premise:P::r1 in P::p, premise:P::r2 in P::p\)\. /);
    expect(await detail(`${E} ${APART}`, 'P::E::b', REQ)).toMatch(/^P::E::b: there can be no such `P::E`, /);
    expect(await detail(`${E} part p : E { assert constraint { b >= 11.0 } }`, 'p.b')).toContain('the assertions this bound would stand on cannot hold together (core ');
  }, 60_000);
  it('an end of any one of a type says that nothing more is said of it', async () => {
    const G = 'part def G { attribute m : Real default = 5.0; attribute n : Real; assert constraint { n <= m } } part def H :> G { attribute :>> m = 8.0; } part h : H;';
    expect(await detail(G, 'P::G::n')).toContain('over 2 assertion(s) of a `P::G` of which nothing more is said — ');
    expect(await detail(G, 'h.n')).toContain('over 2 assertion(s) — ');
    await holds(G, ['P::G::n', ['none', 5]], ['h.n, P::H::n', ['none', 8]]);
  }, 60_000);
  it('a value left unread is one all the same, and not that of its type', async () => {
    const S = 'part def W { attribute dia : Real default = 1.0; } part def S { part w : W; ref part r : W = w; attribute g : Real = 5.0; } part s : S { bind r.dia = g; } part s2 : S;';
    expect(await detail(S, 's.w.dia')).toContain('`r` is `w`, and a binding of P::s gives its `dia` a value');
    await holds(S, ['s.w.dia', ['open', 'open']], ['s2.w.dia, P::W::dia', [1, 1]]);
  }, 60_000);
});

describe('a part that is in no package', () => {
  const NONE = 'private import ScalarValues::*; part def E { attribute x : Real; assert constraint { x <= 10.0 } } part sys { part p : E { assert constraint { x >= 1.0 } } } part q : E { assert constraint { x <= 4.0 } }';
  it('is asked what it says itself, however its name is written', async () => {
    await holdsOf(await loadText(NONE), [['q.x, q::x', ['none', 4]], ['sys.p.x, sys::p::x, sys::p.x', [1, 10]], ['E::x', ['none', 10]]]);
    await holdsOf(await loadText(`${NONE} attribute top : Real = 7.0; assert constraint { sys.p.x <= top } requirement r { subject e : E; require constraint { e.x >= 2.0 } } part 'my car' : E { assert constraint { x <= 3.0 } }`), [['sys.p.x', [2, 7], REQ], ['q.x', [2, 4], REQ], ["'my car'.x", [2, 3], REQ], ['top', [7, 7]], ['E::x', [2, 10], REQ]]);
  }, 60_000);
  it('with all that is said of it by a name at the root of the file', async () => {
    const E1 = 'private import ScalarValues::*; part def E { attribute x : Real; attribute y : Real; assert constraint { y <= x } } part def S { part e : E; } part s : S; part q : E; part k : E; attribute z : Real = 4.0;';
    await holdsOf(await loadText(`${E1} bind s.e.x = z; requirement r { subject e : E = q; require constraint { e.x <= 3.0 } } satisfy r by s.e; ref part seen : E = k; assert constraint { seen.x <= 2.0 }`), [['s.e.y', ['none', 4]], ['s.e.y', ['vacuous', 'vacuous'], REQ], ['q.y', ['none', 3], REQ], ['k.y, seen.y', ['none', 2]]]);
    const { bounds, measure, vacuityCore, requirements } = await report(await loadText(`${E1} requirement r1 { subject e : E; require constraint { e.x >= 5.0 } } requirement r2 { subject e : E; require constraint { e.x <= 3.0 } }`), 's.e.y', REQ);
    expect([measure?.qualifiedName, vacuityCore, requirements]).toEqual(['s::e::y', ['premise:r1 in s::e', 'premise:r2 in s::e'], ['r1', 'r2']]);
    expect(JSON.stringify(bounds)).not.toContain('the_file');
  }, 60_000);
  it('beside those that are in one', async () =>
    holdsOf(await loadText(`package P { ${NONE} } private import P::*; part q : E { assert constraint { x <= 2.0 } }`), [['P::q.x', ['none', 4]], ['q.x', ['none', 2]]]), 60_000);
  it('and a name that names a part is never answered with what its type says', async () => {
    const model = await load('part def E { attribute x : Real; assert constraint { x <= 10.0 } } part p : E;');
    const x = [...model.all()].find((e) => e.declaredName === 'x')!;
    const z3 = await loadZ3();
    if (z3.absent) throw new Error(z3.reason);
    const asked = (measureSpelling: string) => checkBounds(model, { backend: z3, measureId: x.id, measureSpelling, sense: 'max' });
    expect((await asked('P::E::x')).bounds[0]).toMatchObject({ outcome: 'optimum', value: 10 });
    expect((await asked('x')).bounds[0]).toMatchObject({ outcome: 'optimum', value: 10 });
    expect((await asked('p.nowhere.x')).bounds[0]).toMatchObject({ outcome: 'inconclusive', value: null });
  }, 60_000);
});

describe('a part that is one of several variants', () => {
  const ENG = 'part def Eng { attribute pw : Real; assert constraint { pw >= 0.0 } }';
  const VARIATION = `${ENG} part def Car { variation part eng : Eng { variant part small { assert constraint { pw <= 3.0 } } variant part big { assert constraint { pw <= 5.0 } } } attribute z : Real; assert constraint { z <= 1.0 } } part car : Car;`;
  it('is open where they say something of their own, and the variation is named', async () => {
    await holds(VARIATION, ['car.eng.pw, P::Car::eng::pw', ['open', 'open']], ['car.eng.small.pw', [0, 3]], ['car.eng.big.pw', [0, 5]], ['P::Eng::pw', [0, 'none']]);
    expect((await report(await load(VARIATION), 'car.eng.pw')).bounds[1]!.detail).toContain('P::car::eng');
    await holds(`${ENG} variation part eng : Eng { variant part small { assert constraint { pw <= 3.0 } } variant part big; } part one :> eng;`, ['eng.pw, one.pw', ['open', 'open']]);
  }, 60_000);
  it('so where their types say it, or what is asked of these', async () => {
    const CHOICE = 'variation part def Choice :> Eng { variant part small : Small; variant part big : Big; } part car { part eng : Choice; } part van { part eng : Choice; attribute z : Real; assert constraint { z <= eng.pw } }';
    await holds(`${ENG} part def Small :> Eng { assert constraint { pw <= 3.0 } } part def Big :> Eng { assert constraint { pw <= 5.0 } } ${CHOICE}`, ['car.eng.pw, P::Choice::pw, van.z', ['open', 'open']]);
    await holds(`${ENG} part def Small :> Eng; part def Big :> Eng; ${CHOICE} requirement r { subject s : Small; require constraint { s.pw <= 3.0 } }`, ['car.eng.pw, P::Choice::pw', ['open', 'open'], REQ], ['car.eng.pw, P::Choice::pw', [0, 'none']]);
    await holds(`${ENG} part def Core { attribute t : Real; assert constraint { t <= 1.0 } } part def Small :> Eng { part core : Core; bind core.t = pw; } part def Big :> Eng; ${CHOICE}`, ['car.eng.pw', ['open', 'open']]);
  }, 60_000);
  it('and not where they say nothing', () =>
    holds(`${ENG} part car { variation part eng : Eng { variant part small; variant part big : Eng; } attribute z : Real; assert constraint { z <= 1.0 } }`, ['car.eng.pw', [0, 'none']], ['car.z', ['none', 1]]), 60_000);
  it('one that cannot be leaves the others', () =>
    holds('part def Eng { attribute cap : Real; assert constraint { cap >= 5.0 } } part car { variation part eng : Eng { variant part small : Eng { attribute :>> cap = 3.0; } variant part big : Eng { attribute :>> cap = 6.0; } } attribute z : Real; assert constraint { z <= 1.0 } }', ['car.eng.cap, car.z', ['open', 'open']], ['car.eng.small.cap', ['vacuous', 'vacuous']], ['car.eng.big.cap', [6, 6]]), 60_000);
  it('what is said of the variation is said of the variant it is', async () => {
    const SAID = (outside: string): string => `${ENG} part def Car { variation part eng : Eng { variant part small { assert constraint { pw <= 3.0 } } variant part big { assert constraint { pw <= 5.0 } } } ${outside} } part car : Car;`;
    await holds(SAID('assert constraint { eng.pw >= 4.0 }'), ['car.eng.big.pw, car.eng.small.pw', ['open', 'open']]);
    await holds(`${SAID('')} requirement r { subject e : Eng; require constraint { e.pw >= 4.0 } } requirement q { subject c : Car; require constraint { c.eng.pw >= 4.0 } }`, ['car.eng.big.pw', ['open', 'open'], REQ]);
    await holds(`${SAID('')} requirement r { subject e : Eng; require constraint { e.pw >= 4.0 } }`, ['car.eng.big.pw', [4, 5], REQ]);
  }, 60_000);
});

describe('a part that need not be there', () => {
  const C = (z: string, more = ''): string => `part def O { attribute z : Real; ${z} } part def C { part opt : O [0..1]; attribute x : Real; attribute y : Real; assert constraint { x <= opt.z } assert constraint { y <= 2.0 } ${more} } part c : C;`;
  const NOT = 'assert constraint { z <= 4.0 } assert constraint { z >= 5.0 }';
  it('and is read by a relation of what it is in: an end is one with it and without it, or none is given', async () => {
    await holds(C(NOT), ['c.x, c.y, P::C::x, P::C::y', ['open', 'open']], ['c.opt.z', ['vacuous', 'vacuous']]);
    // What x is without it has no end.
    await holds(C('assert constraint { z <= 4.0 }'), ['c.x, P::C::x', ['none', 'open']], ['c.y, P::C::y', ['none', 2]], ['c.opt.z', ['none', 4]]);
    await holds(C('assert constraint { z <= 4.0 } assert constraint { z >= 2.0 }', 'assert constraint { x <= 1.0 }'), ['c.x', ['none', 1]]);
    await holds(C(NOT, 'assert constraint { y >= 3.0 }'), ['c.x, c.y', ['vacuous', 'vacuous']]);
    expect((await report(await load(C(NOT)), 'c.x')).bounds[1]!.detail).toContain('`P::c::opt`');
  }, 120_000);
  it('whoever says it: a requirement on what it is in, a relation of the package, one that is not read', async () => {
    const D = (more: string): string => `part def O { attribute z : Real; ${NOT} } part def C { part opt : O [0..1]; attribute y : Real; assert constraint { y <= 2.0 } } part c : C; ${more}`;
    await holds(D(''), ['c.y', ['none', 2]]);
    await holds(D('requirement r { subject s : C; require constraint { s.opt.z >= 1.0 } }'), ['c.y', ['open', 'open'], REQ], ['c.y', ['none', 2]]);
    // What is asked of E itself cannot be met by one that has such a part, and whether one without it meets it is not told.
    await holds('part def D { attribute d : Real; } part def E { attribute b : Real; assert constraint { b <= 10.0 } part e : D[0..1]; } requirement r1 { subject x : E; require constraint { x.e.d >= 5.0 } } requirement r2 { subject x : E; require constraint { x.e.d <= 3.0 } }', ['P::E::b', ['open', 'open'], REQ], ['P::E::e::d', ['vacuous', 'vacuous'], REQ]);
    await holds(D('requirement r { subject o : O; require constraint { o.z >= 1.0 } }'), ['c.y', ['none', 2], REQ]);
    await holds(D('assert constraint { c.opt.z >= 1.0 }'), ['c.y', ['open', 'open']]);
    await holds(D('assert constraint { NumericalFunctions::max(c.opt.z, 1.0) <= 0.5 }'), ['c.y', ['open', 'open']]);
  }, 120_000);
  it('one asked for in it is there, with all that holds of it', () =>
    holds('part def O { attribute z : Real; attribute w : Real; assert constraint { z <= 3.0 } assert constraint { w >= 5.0 } assert constraint { w <= 4.0 } } part def C { part opt : O [0..1]; attribute y : Real; assert constraint { y <= 2.0 } } part c : C;', ['c.opt.z, P::C::opt::z', ['vacuous', 'vacuous']], ['c.y', ['none', 2]]), 60_000);
});

describe('what is asked of one and said of others', () => {
  const PLANES = 'part def Plane { attribute m : Real; assert constraint { m <= 1000.0 } } part plane : Plane; part other : Plane;';
  const HEAVY = 'requirement def Heavy { subject p : Plane; require constraint { p.m <= 90.0 } }';
  it('a requirement definition is asked of those its requirements name, where each names one', async () => {
    await holds(`${PLANES} ${HEAVY} requirement heavy : Heavy { subject p = other; }`, ['plane.m, P::Plane::m', ['none', 1000], REQ], ['other.m', ['none', 90], REQ]);
    // One that names none asks it of each, and one that a part is said to satisfy, of that part.
    await holds(`${PLANES} ${HEAVY} requirement heavy : Heavy { subject p = other; } requirement each : Heavy;`, ['plane.m, other.m', ['none', 90], REQ]);
    await holds(`${PLANES} ${HEAVY} requirement heavy : Heavy { subject p = other; } satisfy Heavy by plane;`, ['plane.m, other.m', ['none', 90], REQ]);
    await holds(`${PLANES} ${HEAVY} satisfy Heavy by other;`, ['plane.m, P::Plane::m', ['none', 1000], REQ], ['other.m', ['none', 90], REQ]);
  }, 60_000);
  it('a binding that names a type, asked of one more of it: whether it holds of the others too is not told', async () => {
    const D = 'part def D { attribute u : Real; assert constraint { u == 0.0 } } part def E { attribute x : Real; } part p : E; bind D::u = E::x;';
    await holds(`${D} part w : D;`, ['P::D::u, P::E::x, p.x, w.u', [0, 0]]);
    await holds(`${D} part w : D { assert constraint { u >= 4.0 } }`, ['P::D::u', ['open', 'open']], ['p.x, w.u, P::E::x', ['vacuous', 'vacuous']]);
    expect((await report(await load(`${D} part w : D { assert constraint { u >= 4.0 } }`), 'P::D::u')).bounds[1]!.detail).toContain('`P::w`');
    // And so it is asked of the other type it names.
    await holds(`${D.replace('part p : E;', 'part p : E { assert constraint { x >= 4.0 } }')} part w : D;`, ['P::E::x', ['open', 'open']], ['p.x, w.u, P::D::u', ['vacuous', 'vacuous']]);
  }, 60_000);
  it('and where the model has two of it, both with one number', async () => {
    const D = 'part def D { attribute u : Real = 3.0; } part def E { attribute x : Real; attribute y : Real; assert constraint { y <= x } } part p : E; part w1 : D; bind D::u = p.x;';
    await holds(`${D} part w2 : D;`, ['p.x, w1.u, P::D::u', [3, 3]], ['p.y', ['none', 3]]);
    await holds(`${D} part w2 : D { assert constraint { u >= 4.0 } }`, ['p.y, w1.u', ['open', 'open']], ['w2.u', ['vacuous', 'vacuous']]);
  }, 60_000);
  it('a usage of a usage has the values it has by it, though they are not read', async () => {
    const model = await load('part def E { attribute x : Real; } part base : E { assert constraint { x <= 3.0 } } part one :> base { assert constraint { x >= 1.0 } }');
    for (const measure of ['P::one::x', 'one.x']) expect([measure, ...endsOf(await report(model, measure))]).toEqual([measure, 'open', 'open']);
  }, 60_000);
  it('an initial value is one the value may leave', () =>
    holds('part def E { attribute x : Real := 4.0; attribute y : Real; assert constraint { x <= 10.0 } assert constraint { y <= x } } part p : E;', ['p.x, p.y, P::E::x', ['open', 'open']]), 60_000);
});

describe('a value whose place is not found', () => {
  // The number is that of a thing, and that thing was asked for in each round and never taken in: the search had no end.
  it.each([
    ['of a link with no name', 'part def Bat { port o; } part def Lamp { port i; } part bat : Bat; part lamp : Lamp; connect bat.o to lamp.i { attribute loss : Real = 0.5; }', 'loss'],
    ['of a part given another type further down', 'part def P { attribute a default = 11.0; } part def P2 :> P { attribute :>> a default = 13.0; } part def H { part p : P; } part def H1 :> H { part :>> p { attribute q :>> a = 16.0; } } part def U { part w : H1 { part :>> p : P2; } attribute k = 5.0; bind k = w.p.a; } part u : U { attribute :>> k = 7.0; }', 'u.k'],
  ])('is open, and the search ends: %s', async (_, body, measure) => {
    const { bounds } = await report(await load(body), measure);
    expect(bounds.map((b) => b.outcome)).toEqual(['inconclusive', 'inconclusive']);
  }, 20_000);
  it('while that of a part with a short name alone is found', () => holds('part <engine> { attribute mass : Real = 5.0; }', ['mass', [5, 5]]), 20_000);
});

describe('a requirement that says which thing it is about', () => {
  const PLANE = 'part def Plane { attribute m : Real; assert constraint { m <= 1000.0 } }';
  const HEAVY = 'requirement def Heavy { subject p : Plane; require constraint { p.m <= 90.0 } }';
  const [LIGHT_ENDS, FREE_ENDS, OPEN]: [End, End][] = [['none', 90], ['none', 1000], ['open', 'open']];
  it('in a type, by a part of it: it is asked of that part of each, and of nothing else', async () => {
    const YARD = `${PLANE} part def Yard { part pl : Plane; requirement local { subject p : Plane = pl; require constraint { p.m <= 90.0 } } } part yard : Yard; part plane : Plane; part def Shed { part pl : Plane; } part shed : Shed;`;
    await holds(YARD, ['yard.pl.m, P::Yard::pl::m', LIGHT_ENDS, REQ], ['plane.m, shed.pl.m', FREE_ENDS, REQ], ['yard.pl.m', FREE_ENDS]);
    await holds(`${PLANE} ${HEAVY} part def Yard { part pl : Plane; requirement local : Heavy { subject p = pl; } } part yard : Yard; part plane : Plane;`, ['yard.pl.m', LIGHT_ENDS, REQ], ['plane.m', FREE_ENDS, REQ]);
  }, 60_000);
  it('in a type, with no type written: it is of the type of what it names', async () => {
    const YARD = (named: string): string => `${PLANE} part def Hall { part pl : Plane; } part def Yard { part pl : Plane; part hall : Hall; attribute n : Real; assert constraint { n <= 5.0 } requirement local { subject p = ${named}; require constraint { p.m <= 90.0 } } } part yard : Yard; part plane : Plane;`;
    await holds(YARD('pl'), ['yard.pl.m, P::Yard::pl::m', LIGHT_ENDS, REQ], ['yard.n', ['none', 5], REQ], ['yard.hall.pl.m', FREE_ENDS, REQ], ['plane.m', FREE_ENDS, REQ]);
    await holds(YARD('hall.pl'), ['yard.hall.pl.m', LIGHT_ENDS, REQ], ['yard.pl.m, plane.m', FREE_ENDS, REQ]);
  }, 60_000);
  it('in a type, by a part that is given: that one is open', () =>
    holds(`${PLANE} part def Yard { ref part pl : Plane; requirement local { subject p : Plane = pl; require constraint { p.m <= 90.0 } } } part plane : Plane; part yard : Yard { ref part :>> pl = plane; }`, ['plane.m', OPEN, REQ]), 60_000);
  it('in a type, and it asserts: it is a fact whether requirements are asked or not', () =>
    holds(`${PLANE} part def Yard { part pl : Plane; requirement local { subject p : Plane = pl; assert constraint { p.m <= 90.0 } } } part yard : Yard;`, ['yard.pl.m', LIGHT_ENDS]), 60_000);
  it('in a part, it is read', () =>
    holds(`${PLANE} ${HEAVY} part yard { part pl : Plane; part spare : Plane; requirement local : Heavy { subject p = pl; } }`, ['yard.pl.m', LIGHT_ENDS, REQ], ['yard.spare.m', FREE_ENDS, REQ]), 60_000);
  it('and another is said to satisfy it: that one is open', async () => {
    const TWO = (by: string): string => `${PLANE} part plane : Plane; part other : Plane; part third : Plane; ${HEAVY} requirement h : Heavy { subject p = other; } satisfy h by ${by};`;
    await holds(TWO('plane'), ['plane.m', OPEN, REQ], ['other.m', LIGHT_ENDS, REQ], ['third.m', FREE_ENDS, REQ], ['plane.m', FREE_ENDS]);
    await holds(TWO('other'), ['other.m', LIGHT_ENDS, REQ], ['plane.m', FREE_ENDS, REQ]);
  }, 60_000);
});

describe('one thing beside another that cannot be', () => {
  it('a rule of its type, read again by the name another has for it, brings that other in no more than the rule does', () =>
    holds(`attribute top : Real = 3.0; part def D { attribute u : Real; attribute v : Real; assert constraint { v + top <= 5.0 } } part def E { attribute b : Real; ref part q : D = w; } part def S { part p : E; } part s : S; part w : D;
      requirement r4 { subject x : E; require constraint { x.b >= 3.0 } } requirement r2 { subject x : D; require constraint { x.v - x.u <= 4.0 } } requirement r1 { subject x : S; require constraint { x.p.b < 0.0 } }`,
    ['w.u', ['none', 'none'], REQ], ['w.v', ['none', 2], REQ], ['s.p.b', ['vacuous', 'vacuous'], REQ]), 60_000);
  // And where it is not known whether there can be such an l, neither is it known whether w can read it.
  it('a number of what cannot be is no number', () => {
    const LENDS = (also: string): string => `part def D { attribute v : Real; } part def F { attribute a : Real; attribute b : Real; assert constraint { a <= 1.5 } ${also} } part l : F { attribute :>> b = 1.5; } part w : D; part z : D; assert constraint { l.b + w.v <= 1.5 } assert constraint { z.v <= 7.0 }`;
    return Promise.all([holds(LENDS('assert constraint { a >= 5.0 }'), ['w.v', ['open', 'open']], ['z.v', ['none', 7]]), holds(LENDS(''), ['w.v', ['none', 0]]), holds(LENDS('assert constraint { a % 2.0 == 0.0 }'), ['w.v', ['open', 'open']], ['z.v', ['none', 7]])]);
  }, 60_000);
  // What the package says of k cannot hold. An S reads `top`, which it says too, and nothing of k: S was then said to be impossible.
  it('what cannot hold of another says nothing of this one, though both read one constant', () =>
    holds(`part k { attribute a : Real = 3.0; attribute c : Real; } attribute top : Real = 3.0; attribute y : Real = k.a + 5.0; assert constraint { y + top < 1.0 }
      part def S { attribute m : Real; attribute n : Real; assert constraint { m <= 7.5 } assert constraint { n <= top } } part s : S;`,
    ['P::S::m, s.m, s.n', ['open', 'open']], ['k.a', ['vacuous', 'vacuous']]), 60_000);
  it.each([
    ['said by the package', 'part k { attribute a : Real; assert constraint { a >= 0.0 } } assert constraint { k.a + 5.0 + top < 1.0 }'],
    ['said by the use of a constraint def', 'part k { attribute a : Real; assert constraint { a >= 0.0 } } constraint def Under { in u : Real; u + top < 1.0 } assert constraint under : Under { in u = k.a + 5.0; }'],
    ['said by the other itself', 'part k { attribute a : Real; assert constraint { a >= 0.0 and a <= -1.0 } } assert constraint { k.a + top < 100.0 }'],
  ])('nor where the constant has no value: %s', (_title, k) =>
    holds(`${k} attribute top : Real; assert constraint { top >= 0.0 and top <= 2.0 } part s { attribute n : Real; assert constraint { n >= 0.0 and n <= top } }`, ['s.n', ['open', 'open']]), 60_000);
  it('nor where it reads a number of a third', () =>
    holds('attribute top : Real; assert constraint { top <= 3.0 } part k { attribute a : Real; assert constraint { a >= 0.0 } } assert constraint { k.a + 105.0 + top < 100.0 } assert constraint { top >= 0.0 } part g { attribute w : Real = 2.0; } part s { attribute n : Real; assert constraint { n <= top } assert constraint { n >= g.w } }', ['s.n', ['open', 'open']]), 60_000);
});

describe('a value of several things, named by their type', () => {
  const D = 'part def D { attribute u : Real; }';
  const E = (x: string): string => `part def E { attribute y : Real; attribute x : Real${x} } part p : E;`;
  const TWO = 'part p2 : E; bind D::u = E::x;';
  // The equation was left out, and u had no end. Which of the two is meant is not told, and no end is given.
  it.each(['; assert constraint { x == 3.5 }', '; assert constraint { x == y * 2.0 } assert constraint { y == 1.0 }', '; assert constraint { x == 3.5 } assert constraint { x >= 5.0 }'])('is not read where an equation makes it one number: attribute x : Real%s', (x) =>
    holds(`${D} part w : D; ${E(x)} ${TWO}`, ['w.u, P::D::u', ['open', 'open']]), 60_000);
  it('is read where it is given with `=`', () => holds(`${D} part w : D; ${E(' = 3.5;')} ${TWO}`, ['w.u, P::D::u', [3.5, 3.5]]), 60_000);
  // The u of w2 is the same x: where w2 cannot be, or it is not known, p cannot be as it is, which every D is bound to.
  it.each([
    ['a requirement', 'requirement low { require constraint { NumericalFunctions::max(w2.u, 1.0) == 3.5 } }'],
    ['the package', 'assert constraint { NumericalFunctions::max(w2.u, 1.0) == 3.5 }'],
  ])('and what is not read of one of a type counts for all that the type binds to one value: said by %s', (_title, says) =>
    holds(`part def E { attribute x : Real; assert constraint { x >= 7.0 } } part p : E; part def D { attribute u : Real; bind u = E::x; } part w2 : D; ${says}`, ['P::D::u, w2.u, p.x', ['open', 'open'], REQ]), 60_000);
  // Every way of giving x here, in the type and in each of the things: with the x that each has, or none where no one number is told.
  it('has no end that is not that of each, however it is given', async () => {
    const types: [string, number | undefined][] = [
      ['attribute x : Real;', undefined], ['attribute x : Real = 3.0;', 3], ['attribute x : Real default = 3.0;', 3], ['attribute x : Real; assert constraint { x == 3.0 }', 3],
      ['attribute y : Real = 1.5; attribute x : Real = y * 2.0;', 3], ['attribute y : Real; assert constraint { y == 1.5 } attribute x : Real = y * 2.0;', 3], ['attribute y : Real; attribute x : Real = y * 2.0;', undefined],
    ];
    const own: [string, number | undefined][] = [['', undefined], ['attribute :>> x = 3.0;', 3], ['attribute :>> x = 7.0;', 7], ['assert constraint { x == 7.0 }', 7]];
    const wrong: string[] = [];
    for (const [type, t] of types) {
      for (const [i, [one, a]] of own.entries()) {
        for (const [two, b] of [[undefined, undefined] as const, ...own.slice(i)]) {
          for (const by of ['E', 'F']) {
            const isDefault = type.includes('default');
            // Two numbers are none, and nothing is held to be there then.
            const of = (mine: number | undefined): number | undefined | 'none' => (mine === undefined ? t : t === undefined || t === mine || (isDefault && !one.includes('assert') && !(two ?? '').includes('assert')) ? mine : 'none');
            const each = [of(a), ...(two === undefined ? [] : [of(b)])];
            if (each.includes('none')) continue;
            const text = `${D} part w : D; part def E { ${type} } part def F :> E; part p : ${by} { ${one} } ${two === undefined ? '' : `part p2 : ${by} { ${two} }`} bind D::u = ${by}::x;`;
            for (const end of endsOf(await report(await load(text), 'w.u'))) if (end !== 'open' && (end === 'none' ? !each.includes(undefined) : each.some((x) => x !== end))) wrong.push(`${String(end)} where each has ${each.join(', ')}: ${text}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 300_000);
  it('and where there is only one of them', () => holds(`${D} part w : D; ${E('; assert constraint { x == y * 2.0 } assert constraint { y == 1.0 }')} bind D::u = E::x;`, ['w.u, P::D::u', [2, 2]]), 60_000);
});
it('what a package works out from a number of one is nothing that one needs', async () => {
  const of = (n: string): string => `part def N { attribute w : Real; } part g : N { assert constraint { w >= 1.0 and w <= 4.0 } } part q : N { assert constraint { w >= ${n} } } attribute c : Real = 3.0; attribute y : Real = g.w * 2.0 + c;
    assert constraint { c == q.w * 2.0 } part def H { attribute v : Real; assert constraint { v <= y } } part h : H;`;
  await holds(of('5.0'), ['g.w', ['open', 'open']]); // q cannot be, and g has nothing to do with it.
}, 60_000);

describe('a requirement that names the one it is about, and has what it asks from a definition', () => {
  const W = (u = ''): string => `part def D { attribute u : Real${u} } part w : D; part w2 : D;`;
  const R = (says: string): string => `requirement def R { subject q : D; ${says} constraint { q.u <= 3.5 } }`;
  // What R says was asked of nobody, and w.u had no end.
  it.each(['subject q : D = w;', 'subject q = w;', 'subject :>> q = w;', 'subject other : D = w;'])('asks it of that one, and of no other: %s', (subject) =>
    holds(`${W(';')} ${R('require')} requirement a : R { ${subject} }`, ['w.u', ['none', 3.5], REQ], ['w2.u', ['none', 'none'], REQ], ['w.u', ['none', 'none']]), 60_000);
  it('with the limit each gives', () => holds(`${W(';')} requirement def R { subject q : D; attribute top : Real; require constraint { q.u <= top } }
    requirement a : R { subject q : D = w; attribute :>> top = 2.0; } requirement b : R { subject q : D = w2; attribute :>> top = 6.0; }`, ['w.u', ['none', 2], REQ], ['w2.u', ['none', 6], REQ]), 60_000);
  it('and what it asserts holds, asked or not', () => holds(`${W(';')} ${R('assert')} requirement a : R { subject q : D = w; }`, ['w.u', ['none', 3.5]], ['w2.u', ['none', 'none']]), 60_000);
  it.each([
    ['a part has', 'part sys { ref part r : D = w; } requirement a : R { subject q : D = sys.r; }'],
    ['the part around it has', 'part sys { ref part r : D = w; requirement a : R { subject q : D = r; } }'],
    ['a type has, and one of it gives', 'part def Sys { ref part r : D; } part s1 : Sys { ref part :>> r = w; } requirement a : R { subject q : D = s1.r; }'],
    ['is given as another', 'part sys { ref part r : D = w; ref part t : D = r; } requirement a : R { subject q : D = sys.t; }'],
  ])('named by a reference that %s', (_title, says) => holds(`${W(';')} ${R('require')} ${says}`, ['w.u', ['none', 3.5], REQ], ['w2.u', ['none', 'none'], REQ]), 60_000);
  it('and that is bound to it: that one is open', () => holds(`${W(';')} ${R('require')} part sys { ref part r : D; bind r = w; } requirement a : R { subject q : D = sys.r; }`, ['w.u', ['open', 'open'], REQ]), 60_000);
  it('and so where the subject has no name', () => holds(`${W(';')} ${R('require')} requirement a : R { subject = w; }`, ['w.u', ['none', 3.5], REQ], ['w2.u', ['none', 'none'], REQ]), 60_000);
  // An equation in the type makes u one number, read by a name of the type; whose it is tells the reference it is read by.
  it.each([
    ['a requirement', 'requirement a { subject q : D = w; assert constraint { q.u <= 3.5 } }'],
    ['one with a definition', `${R('assert')} requirement a : R { subject q : D = w; }`],
    ['a part with a reference', 'part z { ref part b : D = w; assert constraint { b.u <= 3.5 } }'],
  ])('and so where an equation gives the value: %s', (_title, says) => holds(`${W('; assert constraint { u == 5.0 }')} ${says}`, ['w.u', ['vacuous', 'vacuous']], ['w2.u', [5, 5]]), 60_000);
});
it('two values of a constant are no matter of a thing from which the package works out something with it', () =>
  holds('part g { attribute w : Real = 3.5; } attribute c : Real = 5.5; attribute z : Real = 3.5; bind c = z; attribute y : Real = g.w * 2.0 + c; part h { attribute v : Real; assert constraint { v <= y } }', ['g.w', ['open', 'open']]), 60_000);
