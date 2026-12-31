/**
 * No definite word leaves a command while something else in the model could change it. Each model is put through every command that
 * answers the same question, and what is expected is all that may be said for certain, worked out by hand.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import { loadModelText } from '../../src/text/load';

/** What one of these small models may be asked of the solver by all commands together: one that is asked without end fails, and does not hang. */
const MOST = 400;
let asked = 0;
beforeAll(async () => {
  const z3 = await loadZ3();
  if (z3.absent) throw new Error('z3 is a devDependency');
  const check = z3.check.bind(z3);
  vi.spyOn(z3, 'check').mockImplementation((...of) => { if (++asked > MOST) throw new Error(`more than ${MOST} questions to the solver`); return check(...of); });
}, 60_000);
afterAll(() => { vi.restoreAllMocks(); });

const short = (name: string): string => name.replace(/::«ConstraintUsage»/g, '').replace(/P::/g, '');

/** All that any command says for certain of the model `body`: `bounds` of these values, and with these numbers `free`. */
async function certain(body: string, { bounds = [], free = [], solve = false }: { bounds?: string[]; free?: string[]; solve?: boolean } = {}): Promise<string[]> {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  if (model === undefined) throw new Error('not loaded');
  asked = 0;
  const out: string[] = [];
  const say = (command: string, word: string, of: string): void => { if (!['unknown', 'inconclusive'].includes(word)) out.push(`${command}: ${word} ${short(of)}`.trim()); };
  const api = new ModelApi(model);
  for (const c of api.checkConstraints()) {
    say('check', c.result, model.qualifiedName(c.id));
    for (const i of c.instances ?? []) say('check', i.result, `${model.qualifiedName(c.id)} in ${i.context ?? ''}`);
  }
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) say(engine, r.claim, r.clause.qualifiedName);
  if (free.length > 0) for (const r of (await verifyModel(model, { engine: 'smt', free })).results) say('free', r.claim, r.clause.qualifiedName);
  for (const withValues of [false, true]) for (const g of (await consistencyReport(model, { withValues })).groups) say(withValues ? 'at values' : 'consistency', g.outcome, g.subject?.typeQualifiedName ?? '');
  for (const measure of bounds) for (const withRequirements of [false, true]) {
    for (const b of (await boundsReport(model, { measure, sense: 'both', withRequirements })).bounds) say(withRequirements ? 'bounds asked' : 'bounds', b.outcome, `${b.sense} ${b.value ?? ''}`);
  }
  if (solve) { const s = api.solveFeasible(); if (s.decided && s.feasible) out.push('solve: feasible'); }
  return out;
}

type Case = [name: string, body: string, right: string[], ask?: Parameters<typeof certain>[1]];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };

describe('a flow gives what it goes to another value, whatever the ends are', () => {
  each([
    ['between parameters of actions', `action def Sense { out temp : Real = 80.0; } action def Control { in temp : Real default = 20.0; }
      part def Heater { action sense : Sense; action control : Control; flow sense.temp to control.temp; constraint cool { control.temp <= 50.0 } }`, [], { bounds: ['P::Heater::control::temp'] }],
    ['in a connection between its ends', `part def A { out attribute y : Real = 3.0; } part def B { in attribute u : Real default = 1.0; }
      connection def C { end part x : A; end part z : B; flow x.y to z.u; } part def S { part a : A; part b : B; connection c : C connect a to b; constraint d { b.u <= 2.0 } }`, [], { bounds: ['P::S::b::u'] }],
    ['of attributes with attributes in them', `attribute def V { attribute x : Real; } part def A { out attribute v : V { attribute :>> x = 3.0; } } part def B { in attribute v : V { attribute :>> x default = 1.0; } }
      part def S { part a : A; part b : B; flow a.v to b.v; constraint d { b.v.x <= 2.0 } }`, [], { bounds: ['P::S::b::v::x'] }],
    ['of items', `item def V { attribute x : Real; } part def A { out item v : V { attribute :>> x = 3.0; } } part def B { in item v : V { attribute :>> x default = 1.0; } }
      part def S { part a : A; part b : B; flow a.v to b.v; constraint d { b.v.x <= 2.0 } }`, [], { bounds: ['P::S::b::v::x'] }],
    ['from an attribute that is redefined without the word', `part def Tank { attribute y : Real default = 3.0; } part def Pump { attribute z : Real; } part a : Tank; part b : Pump { :>> z = 9.0; } flow from b.z to a.y;
      requirement r { subject s : Tank; require constraint { s.y <= 5.0 } } satisfy r by a;`, ['consistency: consistent Tank'], { bounds: ['P::a::y'] }],
    // It is 1 by its own value and any number by the flow: some meet the requirement either way.
    ['of the whole of a value there is no number of', `attribute def V { attribute x : Real; } part def A { attribute v : V; } part def B { attribute v : V { attribute :>> x default = 1.0; } } part def S { part a : A; part b : B; flow a.v to b.v; } part s : S;
      requirement r { subject y : S; require constraint { y.b.v.x <= 2.0 } }`, ['consistency: consistent S', 'at values: consistent S'], { bounds: ['P::s.b.v.x'] }],
  ]);
  // Both are 9: the flow, and the binding, say no more than the type.
  const same = (joined: string): string => `part def C { attribute x : Real = 9.0; attribute y : Real default = 3.0; } part p0 : C; part p1 : C { attribute :>> y = 9.0; } ${joined}
    requirement r1 { subject s : C; require constraint { s.y >= s.x } } satisfy r1 by p1;`;
  const ALL = ['check: violated r1', 'check: satisfied r1 in p1', 'smt: proved r1 in p1', 'literal: holds-at-values r1 in p1', 'consistency: consistent C', 'at values: consistent C',
    'bounds: optimum min 9', 'bounds: optimum max 9', 'bounds asked: optimum min 9', 'bounds asked: optimum max 9'];
  each([
    ['and says nothing of another of the type', same('flow from p0.x to p1.x;'), ALL, { bounds: ['P::p1::x'] }],
    ['nor does a binding', same('bind p1.x = p0.x;'), ALL, { bounds: ['P::p1::x'] }],
  ]);
});

describe('an assertion that is not read is about the thing whose type, or whose value, it is written in', () => {
  const asks = { bounds: ['P::b2.load'] };
  each([
    ['in the body of the attribute', 'part def Boat { attribute load : Real { assert constraint { load <= 10.0 } } assert constraint { load >= 1.0 } } part b2 : Boat;', [], asks],
    ['in the body of an attribute with a value it breaks', 'part def Boat { attribute load : Real = 20.0 { assert constraint { load <= 10.0 } } } part b2 : Boat;', ['check: violated Boat::load'], asks],
    ['in the body of another attribute', 'part def Boat { attribute load : Real; attribute h { assert constraint { load <= 10.0 } } } part b2 : Boat;', [], asks],
    ['by a chain from the package', 'part def Boat { attribute load : Real; constraint ok { load <= 10.0 } } part b2 : Boat; assert b2.ok;', [], asks],
  ]);
  // Read, it gives the end.
  each([['by a body that is read', 'part def Boat { attribute load : Real; assert constraint { load <= 10.0 } } part b2 : Boat;', ['bounds: unbounded min', 'bounds: optimum max 10', 'bounds asked: unbounded min', 'bounds asked: optimum max 10'], asks]]);
});

describe('an assertion that nothing gives a body limits nothing', () => {
  const asks = { bounds: ['P::d.m'] };
  const asked = (rule: string, holds = 'Rule', given = 'in cap = d.m;'): string => `${rule} part def D { attribute m : Real; } part d : D; assert constraint k : ${holds} { ${given} } requirement r { subject s : D; require constraint { s.m <= 5.0 } } satisfy r by d;`;
  const FREE = ['consistency: consistent D', 'at values: consistent D', 'bounds: unbounded min', 'bounds: unbounded max', 'bounds asked: unbounded min', 'bounds asked: optimum max 5'];
  each([
    ['where its definition has none', asked('constraint def Rule { in cap : Real; }'), FREE, asks],
    ['and says something in words', asked('constraint def Rule { in cap : Real; doc /* It has to be enough. */ }'), FREE, asks],
    ['but in another language it has one', asked('constraint def Rule { in cap : Real; rep inOcl language "ocl" /* cap >= 9.0 */ }'), [], asks],
    ['and so has one that returns what it says', asked('constraint def Rule { in cap : Real; return : Boolean = cap >= 9.0; }'), [], asks],
    ['or that has another number for what it is given', asked('constraint def Rule { in cap : Real = 9.0; }', 'Rule', 'in :>> cap = d.m;'), [], asks],
    ['or takes no number but a natural one', asked('constraint def Rule { in cap : Natural; }'), [], asks],
    ['a definition that is not there may have one', asked('', 'Missing'), [], asks],
    ['and so may what the definition is of', asked('constraint def Rule :> Gone { in cap : Real; }'), [], asks],
  ]);
});

/** What else D has, beside the m that is asked about, may be such that there is no D. */
describe('a value that nobody reads limits nothing, and one that may be read does', () => {
  const asks = { bounds: ['P::d.m'] };
  const asked = (more: string, before = ''): string => `private import ShapeItems::*; private import SI::*; ${before} part def D { attribute m : Real; ${more} } part d : D; requirement r { subject s : D; require constraint { s.m <= 5.0 } } satisfy r by d;`;
  const FREE = ['consistency: consistent D', 'at values: consistent D', 'bounds: unbounded min', 'bounds: unbounded max', 'bounds asked: unbounded min', 'bounds asked: optimum max 5'];
  const BOX = 'item b : Box { :>> length = 5.0 [mm]; }';
  const E = 'part def E { attribute w : Real; } part e1 : E { :>> w = 5.0; }';
  const SMALL = `${E} part def Small :> E { assert constraint { w <= 1.0 } }`;
  // The one that is there is 5 wide, and is said to be a small one.
  const NONE = ['check: violated Small in D::e', 'consistency: consistent D', 'bounds: vacuous min', 'bounds: vacuous max', 'bounds asked: vacuous min', 'bounds asked: vacuous max'];
  each([
    ['of a feature of the library', asked(BOX), FREE, asks],
    ['one that another such one reads', asked('item b : Box { :>> length = 5.0 [mm]; :>> width = length * 2.0; }'), FREE, asks],
    ['in the metadata of the part', asked('metadata Risk { p = 0.3; }', 'metadata def Risk { attribute p : Real; }'), FREE, asks],
    ['a text that another text is', asked('attribute n : String = "a"; attribute k : String = n;'), FREE, asks],
    ['but where an assertion reads it', asked(`${BOX} assert constraint { b.length <= 3.0 [mm] }`), [], asks],
    ['or a value that an assertion reads', asked(`${BOX} attribute l : ISQ::LengthValue = b.length; assert constraint { l <= 3.0 [mm] }`), [], asks],
    ['or a binding gives it another', asked(`${BOX} attribute q : ISQ::LengthValue = 3.0 [mm]; bind q = b.length;`), [], asks],
    ['or a requirement asks for it', asked(BOX).replace('require', 'require constraint { s.b.length <= 3.0 [mm] } require'), [], asks],
    ['where the library has no such feature', asked('item b : Box { :>> lenght = 5.0 [mm]; }'), [], asks],
    ['where the type is not there', asked('item b : Crate { :>> length = 5.0 [mm]; }'), [], asks],
    ['where its name is not there', asked('item b : Box { :>> length = nowhere; }'), [], asks],
    ['where it is no length', asked('item b : Box { :>> length = 5.0 [kg]; }'), [], asks],
    ['where a flow gives it another', asked(`${BOX} out attribute q : ISQ::LengthValue = 3.0 [mm]; flow q to b.length;`), [], asks],
    ['where it may have none', asked('attribute z : Real; item b : Box { :>> length = 5.0 [mm] / z; }'), [], asks],
  ]);
  each([
    ['a part that is another', asked('ref part e : E = e1;', E), FREE, asks],
    ['and is of a narrower type then', asked('ref part e : Small = e1;', SMALL), ['check: violated Small in D::e'], asks],
    ['said without the word `part`', asked('ref e : Small = e1;', SMALL), ['check: violated Small in D::e'], asks],
    ['of one that is in the same part', asked('part e2 : E { :>> w = 5.0; } ref part e : Small = e2;', SMALL), NONE, asks],
    ['and without the word `part`', asked('part e2 : E { :>> w = 5.0; } ref e : Small = e2;', SMALL), NONE, asks],
    ['one of no narrower type', asked('ref e : E = e1;', SMALL), FREE, asks],
  ]);
});

/** What is without an engine is given as what has one: of a thing and its parts alone, no two statements are at odds. */
describe('a model that states no number has nothing that a search could meet', () => {
  const line = (more = '', type = 'Vehicle'): string => `item def Assembly { ${more} } part def Engine; part def Vehicle :> Assembly;
    part shop { item bare : Assembly; part motor : Engine; item whole : Assembly = bare { part engine : Engine = motor; } bind whole = vehicle; part vehicle : ${type} { part engine : Engine; } }`;
  each([
    ['whatever is said to be which', line(), ['solve: feasible'], { solve: true }],
    ['but where a number is stated', line('attribute mass : Real = 5.0;'), [], { solve: true }],
    ['or a type is not there', line('', 'Gone'), [], { solve: true }],
  ]);
});

/** Read by one that asserts nothing itself, a value limits nothing either; and it does as soon as one asks for what that one says. */
describe('who reads a value and asserts nothing leaves the word', () => {
  const CAR = (more = '', mount = '', end = 'Hub'): string => `port def Hub { attribute at : Real; } port def Low :> Hub { assert constraint { at <= 1.0 } } part def Wheel { attribute size : Real; port hub : Hub; } part def Axle { port mount : Hub; } interface def Mount { end a : Hub; end b : ${end}; ${mount} }
    part wide : Wheel; part car { attribute n : Real = 1.0; part axle : Axle; part wheel [2] :> wide; part left :> wheel = wheel#(2); interface m : Mount connect axle.mount to left.hub; ${more} }`;
  const MASS = (objective = '', more = ''): string => `private import ISQ::*; private import NumericalFunctions::sum; part def V { attribute mass : MassValue; }
    part v { :>> mass : MassValue = sum((v.e.mass, v.g.mass)); part e { attribute mass : MassValue; } part g { attribute mass : MassValue; } }
    requirement def Goal { subject s : MassValue; ${objective} } analysis def A { subject w : V; objective : Goal { subject = A::result; } w.mass } part study { analysis plan : A { subject w = v; } } ${more}`;
  const asks = { solve: true };
  each([
    ['a joint of the second of two wheels', CAR(), ['solve: feasible'], asks],
    ['but where the joint asserts something', CAR('', 'assert constraint { a != b }'), [], asks],
    ['but where what flows there cannot be what the wheel has', CAR('assert constraint { axle.mount.at >= 2.0 } assert constraint { left.hub.at <= 1.0 }', 'flow a.at to b.at;'), [], asks],
    ['or a binding makes them one', CAR('', 'bind a.at = b.at;'), [], asks],
    ['or its end is of what has a limit', CAR('', '', 'Low'), [], asks],
    ['or something is asserted of the wheel', CAR('assert constraint { left.size <= 3.0 }'), [], asks],
    ['an analysis that works out what it is', MASS(), ['solve: feasible'], asks],
    ['but where its objective asks for that', MASS('require constraint { s <= 5.0 [SI::kg] }'), ['consistency: consistent ISQBase::MassValue', 'at values: consistent ISQBase::MassValue'], asks],
    ['or somebody else does', MASS('', 'assert constraint { study.plan.result <= 5.0 [SI::kg] }'), [], asks],
  ]);
});

/** `consistency` asks of all the types at once, each of one more of it: what is said of the one of M is nothing the one of S needs. */
describe('two types are asked about that read one number of the package', () => {
  const M = 'attribute g : Real = 3.0; part def M { attribute y : Real; assert constraint { y == g } } requirement mr { subject x : M; require constraint { x.y >= 2.0 } }';
  each([
    ['one in the other, with a requirement of its own', `${M} part def S { part m : M; attribute z : Real; } requirement sr { subject x : S; require constraint { x.z >= 2.0 } }`,
      ['check: satisfied M', 'check: satisfied mr', 'smt: proved mr', 'smt: proved mr in S::m', 'literal: holds-at-values mr', 'literal: holds-at-values mr in S::m',
        'consistency: consistent M', 'consistency: consistent S', 'at values: consistent M', 'at values: consistent S']],
    ['one that has the other in it', `${M} part def S { part m : M; } satisfy mr by M;`,
      ['check: satisfied M', 'check: satisfied mr', 'smt: proved mr in M', 'smt: proved mr in S::m', 'literal: holds-at-values mr in M', 'literal: holds-at-values mr in S::m', 'consistency: consistent M', 'at values: consistent M']],
    ['and each limits it', `${M} part def S { attribute z : Real; assert constraint { z == g * 2.0 } } requirement sr { subject x : S; require constraint { x.z >= 7.0 } }`,
      ['check: satisfied M', 'check: satisfied mr', 'check: satisfied S', 'check: violated sr', 'smt: proved mr', 'smt: refuted sr', 'literal: holds-at-values mr', 'literal: refuted sr',
        'consistency: consistent M', 'consistency: inconsistent S', 'at values: consistent M', 'at values: inconsistent S']],
  ]);
});

/** K says what it reads by what its parameters are given, and by its own body. The A of the question is any A, so b too. */
describe('an assertion whose body is that of its definition is about what is given to it, and what the definition reads', () => {
  const W = 'private import NumericalFunctions::sum; part def W { attribute m : Real; } constraint def K { in u : Real; in v : Real; u >= v } part def A { attribute y : Real; }';
  const r = 'requirement r { subject s : A; require constraint { s.y <= 4.0 } }';
  const ask = { bounds: ['P::A::y'] };
  each([
    ['of another type, it is of that one', `${W} ${r} part def E { part w : W[3]; assert constraint k : K { in u = sum(w.m); in v = 5.5; } } part def F :> E; part f : F;`,
      ['consistency: consistent A', 'at values: consistent A', 'bounds: unbounded min', 'bounds: unbounded max', 'bounds asked: unbounded min', 'bounds asked: optimum max 4'], ask],
    ['given a value of one of them', `${W} ${r} part b : A; part def E { part w : W[3]; assert constraint k : K { in u = sum(w.m); in v = b.y; } } part e : E;`, []],
    ['given one through a reference', `${W} ${r} part b : A; part def E { ref part g : A = b; part w : W[3]; assert constraint k : K { in u = sum(w.m); in v = g.y; } } part e : E;`, []],
    ['which reads one itself', `${W} ${r} part b : A; constraint def L { in u : Real; u >= b.y } part def E { part w : W[3]; assert constraint k : L { in u = sum(w.m); } } part e : E;`, []],
  ]);
});

describe('what redefines or subsets an asserted constraint is asserted', () => {
  const model = (own: string): string => `part def Boat { attribute load : Real; assert constraint c { load <= 100.0 } } part b2 : Boat { ${own} } requirement r { subject b : Boat; require constraint { b.load >= 20.0 } } satisfy r by b2;`;
  const AT_MOST_10 = ['consistency: inconsistent Boat', 'at values: inconsistent Boat', 'bounds: unbounded min', 'bounds: optimum max 10', 'bounds asked: vacuous min', 'bounds asked: vacuous max'];
  each([
    ['by its own name', model('constraint :>> c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
    ['by another', model('constraint tight redefines c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
    ['as an assertion itself', model('assert constraint :>> c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
  ]);
});

describe('that there is such a thing is said only where all that is said of it is read', () => {
  const LAMP = 'part def Lamp { attribute load : Real; assert constraint { load >= 0.0 and load <= 100.0 } } part def SmallLamp :> Lamp { assert constraint { load <= 5.0 } } part lamp : Lamp;';
  const BRIGHT = (limit: string): string => `requirement bright { subject l : Lamp; require constraint { l.load ${limit} } } satisfy bright by lamp;`;
  const Q = 'part def Q { port a : Pt; port b : Pt; interface i : I connect a to b; }';
  const [ENDS, OF_A] = ['port def Pt { attribute m : Real; attribute v : Real; }', (limit: string): string => `requirement r { subject q : Q; require constraint { ${limit} } } satisfy r by q2;`];
  each([
    ['by a reference of a narrower type', `${LAMP} part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk; ${BRIGHT('>= 10.0')}`,
      ['free: design-admitted bright in lamp', 'consistency: inconsistent Lamp', 'at values: inconsistent Lamp', 'bounds: optimum min 0', 'bounds: optimum max 5', 'bounds asked: vacuous min', 'bounds asked: vacuous max'], { bounds: ['P::lamp::load'], free: ['P::Lamp::load'] }],
    ['by one with a body', `${LAMP} part def Desk { ref part light : Lamp = lamp { assert constraint { load <= 5.0 } } } part desk : Desk; ${BRIGHT('>= 10.0')}`, ['bounds asked: vacuous min', 'bounds asked: vacuous max'], { bounds: ['P::lamp::load'] }],
    ['by one at a point the solver finds', `${LAMP.replace('part lamp : Lamp;', 'part lamp : Lamp { constraint need { load >= 10.0 } }')} part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk;`, [], { solve: true }],
    ['two names of one part that are said to differ', `part def Lamp { attribute load : Real; } part lampA : Lamp { attribute :>> load = 3.0; }
      part def Desk { ref part left : Lamp; ref part right : Lamp; attribute y : Real; assert constraint differ { left != right } assert constraint { y <= 4.0 } }
      part desk : Desk { ref part :>> left = lampA; ref part :>> right = lampA; } requirement r { subject d : Desk; require constraint { d.y >= 1.0 } } satisfy r by desk;`, [], { bounds: ['P::desk::y'], solve: true }],
    ['a value of an enumeration that is not the one stated', `enum def Color { enum red; enum blue; } part def Lamp { attribute c : Color = Color::red; attribute y : Real; assert constraint { c == Color::blue } } part lamp : Lamp;
      requirement r { subject q : Lamp; require constraint { q.y >= 1.0 } } satisfy r by lamp;`, [], { bounds: ['P::lamp::y'] }],
    ['what is said of each of several that have a value', `private import ControlFunctions::*; part def W { attribute m : Real = 7.0; }
      part def S { part ws : W[1..*]; attribute y : Real; assert constraint { ws->forAll { in w : W; w.m <= 5.0 } } assert constraint { y <= 4.0 } } part s : S;`, [], { bounds: ['P::s::y'] }],
    ['what an interface binds of its ends', `${ENDS} interface def I { end p1 : Pt; end p2 : Pt; bind p1.v = p2.v; } ${Q}
      part q2 : Q { port :>> a { attribute :>> v = m * 2.0; } port :>> b { attribute :>> v = 7.0; } } ${OF_A('q.a.m >= 10.0')}`, [], { bounds: ['P::q2.a.m'] }],
    ['two values of one attribute, one worked out', `part def A { attribute load : Real = 5.0; } part def B { attribute load : Real = x * 2.0; attribute x : Real; } part def C :> A, B { attribute load :>> A::load, B::load; } part c : C;
      requirement r { subject q : C; require constraint { q.x >= 10.0 } } satisfy r by c;`, ['consistency: consistent C'], { bounds: ['P::c::x'] }],
    ['what a connection asserts of what it connects', `part def A { attribute v : Real; } part a : A; part b : A { attribute :>> v = 8.0; } connection n connect a to b { assert constraint { a.v == b.v } }
      requirement r { subject q : A; require constraint { q.v <= 5.0 } } satisfy r by a;`, ['bounds asked: vacuous min', 'bounds asked: vacuous max'], { bounds: ['P::a::v'] }],
  ]);
  // Another name of b, by which more is said of it.
  const NAMED = (more: string): string => `part def A { attribute x : Real; } part def S :> A { assert constraint { x <= 5.0 } } part def W { ref part r : A; } part b : A; ${more}`;
  const [UP_TO_5, OF_B] = ['{ assert constraint { x <= 5.0 } }', { bounds: ['P::b.x'] }];
  each([
    ['a reference that subsets it', NAMED(`part w1 : W { ref part :>> r :> b ${UP_TO_5} }`), [], OF_B],
    ['a reference that is it', NAMED(`part w1 : W { ref part :>> r ::> b ${UP_TO_5} }`), [], OF_B],
    ['one in a type there is one of', NAMED(`part def H { ref part one :> b ${UP_TO_5} } part h : H;`), [], OF_B],
    ['a part of a narrower type', NAMED('part one : S :> b;'), [], OF_B],
    ['and nothing by one in a type there is none of', NAMED(`part def H { ref part one :> b ${UP_TO_5} }`), ['bounds: unbounded min', 'bounds: unbounded max', 'bounds asked: unbounded min', 'bounds asked: unbounded max'], OF_B],
  ]);
  // Read, or about something else, it leaves the word.
  each([
    ['and leaves the word where a reference says no more', `${LAMP} part def Desk { ref part light : Lamp = lamp; } part desk : Desk; ${BRIGHT('>= 10.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds: optimum min 0', 'bounds: optimum max 100', 'bounds asked: optimum min 10', 'bounds asked: optimum max 100', 'solve: feasible'], { bounds: ['P::lamp::load'], solve: true }],
    ['and where what is not read is of another part', `${LAMP} part other : Lamp; part def Desk { ref part light : SmallLamp = other; } part desk : Desk; ${BRIGHT('>= 10.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds: optimum min 0', 'bounds: optimum max 100', 'bounds asked: optimum min 10', 'bounds asked: optimum max 100'], { bounds: ['P::lamp::load'] }],
    ['and a design that a released number admits', `part def Boat { attribute load : Real; assert constraint { load <= 100.0 and load >= 0.0 } } part b : Boat { attribute :>> load = 20.0; }
      requirement r { subject q : Boat; require constraint { q.load <= 50.0 } } satisfy r by b;`,
      ['check: satisfied Boat in b', 'check: satisfied r in b', 'smt: proved r in b', 'literal: holds-at-values r in b', 'free: design-admitted r in b', 'consistency: consistent Boat', 'at values: consistent Boat'], { free: ['P::b::load'] }],
  ]);
});

describe('a proof of a type stands on no value that one of the type has otherwise', () => {
  const [AT, BOAT] = ['holds-at-default', (own: string): string => `part b1 : Boat; part b2 : Boat { ${own} }`];
  /** The words of the two engines for the type and for b2, whose own value breaks it. */
  const both = (type: string, of: string, there: string): string[] => ['smt', 'literal'].flatMap((e) => [`${e}: ${AT} ${type}`, `${e}: refuted ${of} in ${there}`]);
  const words = async (body: string): Promise<string[]> => (await certain(body)).filter((w) => /^(?:smt|literal):/.test(w));
  it.each([
    ['a part by default', `part def L { attribute v : Real; } part lampA : L { attribute :>> v = 12.0; } part lampB : L { attribute :>> v = 3.0; }
      part def Boat { ref part r : L default = lampA; constraint low { r.v >= 10.0 } } ${BOAT('ref part :>> r = lampB;')}`, both('Boat::low', 'Boat::low', 'b2')],
    ['through a redefinition that states none', `part def Base { attribute load : Real default = 20.0; } part def Boat :> Base { attribute :>> load; constraint ok { load <= 50.0 } } ${BOAT('attribute :>> load = 90.0;')}`, both('Boat::ok', 'Boat::ok', 'b2')],
    ['through a binding', `part def Engine { attribute t : Real default = 20.0; } part def Boat { part e : Engine; attribute load : Real; bind load = e.t; constraint ok { load <= 50.0 } } ${BOAT('part :>> e { attribute :>> t = 90.0; }')}`, both('Boat::ok', 'Boat::ok', 'b2')],
    ['by a requirement written in the type', `part def Boat { attribute load : Real default = 20.0; requirement r { subject me : Boat; require constraint { me.load <= 50.0 } } } ${BOAT('attribute :>> load = 90.0;')}`, both('Boat::r', 'Boat::r', 'b2')],
    ['of a requirement that a satisfy gives another', `part def Boat { attribute load : Real = 20.0; satisfy r { attribute :>> lim = 10.0; } } requirement def R { subject b : Boat; attribute lim : Real default = 50.0; require constraint { b.load <= lim } }
      requirement r : R; part b2 : Boat;`, both('R', 'R', 'b2 (satisfy r by b2)')],
    ['that no solver reads', `part def Boat { attribute name : String default = "a"; constraint ok { name == "a" } } ${BOAT('attribute :>> name = "b";')}`, both('Boat::ok', 'Boat::ok', 'b2').slice(1)],
    // Of two parts of one type it is about the one it reads.
    ['but on that of another part it does', 'part def E { attribute t : Real default = 20.0; } part def Boat { part e1 : E; part e2 : E; constraint ok { e1.t <= 50.0 } } part b1 : Boat; part b2 : Boat { part :>> e2 { attribute :>> t = 90.0; } }',
      ['smt: proved Boat::ok', 'literal: holds-at-values Boat::ok']],
  ] satisfies [string, string, string[]][])('%s', async (_name, body, right) => { expect(await words(body)).toEqual(right); }, 60_000);

  it('nor beside an assertion that is not read, in either engine', async () => {
    const A = 'part def A0 { attribute x : Real default = 1.0; } part a : A0 { attribute :>> x = 5.0; } part def W { ref part r : A0; constraint ok { r.x <= 2.0 } }';
    expect(await words(`${A} part w : W; assert constraint { w.r == a }`)).toEqual([]);
    expect(await words('private import RealFunctions::*; part def Boat { attribute load : Real; assert constraint { sqrt(load) <= 3.0 } } part b2 : Boat { attribute :>> load = 20.0; } requirement r { subject b : Boat; require constraint { b.load >= 12.0 } } satisfy r by b2;')).toEqual([]);
    // What is not read says nothing of c.
    expect(await words(`${A} part w : W; part w2 : W; assert constraint { w.r == a } part c { attribute y : Real = 1.0; constraint low { y <= 2.0 } }`)).toEqual(['smt: proved c::low', 'literal: holds-at-values c::low']);
  }, 60_000);
});

describe('a value that is only the one it starts with proves nothing of those it is given later', () => {
  const TANK = (own: string): string => `part def Tank { attribute level : Real := 3.0; constraint c { level <= 5.0 } ${own} } part tank : Tank;`;
  const WHOLE = (own: string): string => `attribute def V { attribute x : Real; } part def Tank { attribute v : V { attribute :>> x := 3.0; } attribute w : V { attribute :>> x := 9.0; } ${own} } part tank : Tank;`;
  // At the values as they stand it is met, which is all a check of them says.
  const [NOW, STILL] = [['check: satisfied Tank::c'], ['check: satisfied Tank::c', 'smt: proved Tank::c', 'literal: holds-at-values Tank::c']];
  each([
    ['by the name of the type and its own', TANK('action fill { assign Tank::level := 9.0; }'), NOW],
    ['by the whole name', TANK('action fill { assign P::Tank::level := 9.0; }'), NOW],
    ['by that of a part', `${TANK('')} action fill { assign tank::level := 9.0; }`, NOW],
    ['with the whole it is in', WHOLE('constraint c { v.x <= 5.0 } action fill { assign v := w; }'), NOW],
    ['with it, where the relation reads what is worked out from it', WHOLE('attribute d : Real = v.x + 1.0; constraint c { d <= 5.0 } action fill { assign v := w; }'), NOW],
    ['by a reference that is given another part', `part def L { attribute load : Real; } part l1 : L { attribute :>> load = 3.0; } part l2 : L { attribute :>> load = 9.0; }
      part def Tank { ref part r : L := l1; constraint c { r.load <= 5.0 } action fill { assign r := l2; } } part tank : Tank;`, NOW],
    ['by a flow of the whole', `attribute def V { attribute x : Real; } part def Pump { out attribute v : V { attribute :>> x = 9.0; } } part def Tank { in attribute v : V { attribute :>> x := 3.0; } constraint c { v.x <= 5.0 } }
      part def Plant { part pump : Pump; part tank : Tank; flow pump.v to tank.v; } part plant : Plant;`, NOW],
    ['but not where another whole is given', WHOLE('constraint c { v.x <= 5.0 } action fill { assign w := v; }'), STILL],
  ]);
});

describe('what a name leads to is the thing whose value is read by it', () => {
  each([
    ['a reference that is another part', `part def A0 { attribute x : Real default = 1.0; } part a : A0 { attribute :>> x = 5.0; } part def W { ref part r : A0; } part w : W { ref part :>> r ::> a; constraint ok { r.x <= 2.0 } }`,
      ['check: violated w::ok', 'smt: refuted w::ok', 'literal: refuted w::ok', ...['bounds', 'bounds asked'].flatMap((b) => ['min', 'max'].map((s) => `${b}: optimum ${s} 5`))], { bounds: ['P::w.r.x'] }],
  ]);
});

/**
 * A word that is weighed is weighed by further questions, and each of those has an exit too. `t` of an S is `a * 2.0` by default, and of s2
 * it is 5: no S that has its default meets both, and s2 does.
 */
describe('a question that an exit asks comes to an end', () => {
  const S = 'part def S { attribute a : Real; attribute t : Real default = a * 2.0; }';
  const BOTH = 'requirement r1 { subject s : S; require constraint { s.a >= 10.0 } } requirement r2 { subject s : S; require constraint { s.t <= 5.0 } }';
  const ALONE = 'part def S { attribute t : Real default = 20.0; } part s2 : S { attribute :>> t = 5.0; } requirement r { subject s : S; require constraint { s.t <= 5.0 } }';
  const OF_S2 = ['check: satisfied', 'smt: proved', 'literal: holds-at-values'].flatMap((w) => ['r1', 'r2'].map((r) => `${w} ${r} in s2`));
  const EXACTLY = (n: number): string[] => ['bounds', 'bounds asked'].flatMap((b) => [`${b}: optimum min ${n}`, `${b}: optimum max ${n}`]);
  each([
    ['where no one that has the default meets the set', `${S} part s2 : S { attribute :>> a = 10.0; attribute :>> t = 5.0; } ${BOTH}`,
      [...OF_S2, 'free: proved r1 in s2', 'free: proved r2 in s2', ...EXACTLY(5)], { bounds: ['P::s2.t'], free: ['P::S::a'], solve: true }],
    ['and where a flow comes beside it', `${S} part s2 : S { attribute :>> a = 10.0; attribute :>> t = 5.0; } part from : S; flow from from.a to s2.a; ${BOTH}`, [...OF_S2, ...EXACTLY(10)], { bounds: ['P::s2.a'] }],
    ['where the numbers released leave it open', ALONE, ['check: violated r', 'check: satisfied r in s2', 'smt: refuted r', 'smt: proved r in s2', 'literal: refuted r', 'literal: holds-at-values r in s2', 'consistency: consistent S']],
  ]);
});

/** No solver reads a text; the check does. And the one a requirement is about may have more than its type says. The words are by hand. */
describe('whether requirements can hold together, with the numbers released and at the values', () => {
  const P = (says: string): string => `part def P { attribute mode : String = "auto"; attribute x : Real; ${says} }`;
  const r = 'requirement r { subject s : P; require constraint { s.x <= 3.0 } } satisfy r by p;';
  const Q = 'part def Q { attribute load : Real default = 1.0; attribute rest : Real = 10.0 - load;';
  const q = (says: string): string => `requirement r { subject s : Q { attribute :>> load = 50.0; } require constraint { ${says} } }`;
  it.each([
    ['beside a text the check finds true', `${P('assert constraint { x == 2.0 } assert constraint { mode == "auto" }')} part p : P; ${r}`, ['consistent', 'consistent']],
    ['and in one condition with a number', `${P('assert constraint { x == 2.0 and mode == "auto" }')} part p : P; ${r}`, ['consistent', 'consistent']],
    ['a text of the part itself, which is another', `${P('assert constraint { mode == "auto" }')} part p : P { attribute :>> mode = "manual"; } ${r}`, ['inconclusive', 'inconclusive']],
    ['a text that is not the one asserted', `${P('assert constraint { mode == "manual" }')} part p : P; ${r}`, ['inconclusive', 'inconclusive']],
    ['of a subject with a value of its own', `${Q} } ${q('s.rest <= 0.0')}`, ['consistent', 'consistent']],
    ['which does not meet them', `${Q} } ${q('s.rest >= 0.0')}`, ['consistent', 'inconsistent']],
    ['which its type forbids', `${Q} assert constraint { load <= 40.0 } } ${q('s.rest <= 0.0')}`, ['consistent', 'inconclusive']],
  ])('%s', async (_name, body, words) => {
    const { model } = await loadModelText(`package P0 { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
    asked = 0;
    const said = [];
    for (const withValues of [false, true]) said.push(...(await consistencyReport(model!, { withValues })).groups.map((g) => g.outcome));
    expect(said).toEqual(words);
  }, 60_000);
});

/** An E has 5.0 by default, which does not meet r. What a special has in its place is asked too, and that of a special of it. */
describe('that no one of a type meets a set, where a special has another number', () => {
  const E = 'part def E { attribute b : Real default = 5.0; } requirement r { subject e : E; require constraint { e.b >= 5.5 } }';
  const G = 'part def G :> E { attribute :>> b default = 1.0; }';
  it.each([
    ['stands where that does not meet it either', 'part def G :> E { attribute :>> b = 1.0; }', 'inconsistent'],
    ['nor one of it with another again', `${G} part def H :> G { attribute :>> b = 2.0; }`, 'inconsistent'],
    ['beside what is asked of the special alone', 'part def G :> E { attribute :>> b = 1.0; } requirement r2 { subject g : G; require constraint { g.b >= 0.5 } }', 'inconsistent'],
    ['is not said where it does', 'part def G :> E { attribute :>> b = 9.0; }', 'inconclusive'],
    ['nor where a special of it does', `${G} part def H :> G { attribute :>> b = 9.0; }`, 'inconclusive'],
    ['nor where a part does', `${G} part g : G { attribute :>> b = 9.0; }`, 'inconclusive'],
    ['nor where one does by what its number is worked out from', 'part def G :> E { attribute c : Real default = 1.0; attribute :>> b = c; } part def H :> G { attribute :>> c = 9.0; }', 'inconclusive'],
    ['nor where a flow gives it one that does', `part def G :> E { attribute :>> b default = 1.0; attribute a : Real = 9.0; flow from a to b; }`, 'inconclusive'],
  ])('%s', async (_name, more, word) => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; ${E} ${more} }`, { fileName: 'm.sysml' });
    asked = 0;
    const { groups } = await consistencyReport(model!, { withValues: true });
    expect(groups.find((g) => g.subject?.typeQualifiedName === 'P::E')?.outcome).toBe(word);
  }, 60_000);
});

describe('what is asserted inside an asserted condition, or in a requirement a part has, is not left out in silence', () => {
  each([
    ['in a condition', 'part def Boat { attribute load : Real; assert constraint q { assert constraint { load <= 10.0 } load >= 0.0 } } part b2 : Boat;', [], { bounds: ['P::b2.load'] }],
    ['in a requirement', 'part def Boat { attribute load : Real; assert constraint { load >= 1.0 } requirement q [1] { assert constraint { load <= 10.0 } } } part b2 : Boat;', [], { bounds: ['P::b2.load'] }],
  ]);
});

describe('a number that is found is one its type has', () => {
  const says = async (typed: string, asserts: string): Promise<boolean | undefined> => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part def S { attribute n : ${typed}; ${asserts.split(',').map((a) => `assert constraint { ${a} }`).join(' ')} } part s : S; }`, { fileName: 'm.sysml' });
    const { feasible, decided, values } = new ModelApi(model!).solveFeasible();
    expect(decided && feasible && typed !== 'Real' && [...values.values()].some((v) => !Number.isInteger(v))).toBe(false);
    return decided ? feasible : undefined;
  };
  it.each([['Integer', 'n > 1, n < 2'], ['Natural', 'n < 0'], ['Positive', 'n <= 0'], ['Integer', '2 * n == 3']])('no %s with %s', async (typed, asserts) => {
    expect(await says(typed, asserts)).not.toBe(true);
  }, 30_000);
  it.each([['Integer', 'n > 1, n < 3'], ['Natural', 'n < 1'], ['Integer', '2 * n == 4'], ['Real', 'n > 1, n < 2']])('one %s with %s', async (typed, asserts) => {
    expect(await says(typed, asserts)).toBe(true);
  }, 30_000);
});

/** `ref part r : A = a { … }`: r is a, so a name in its body is a's. Read by its type, a proof stood on the default of A where a has 5. */
describe('what is written in the body of a reference is said of the thing it is', () => {
  const A = 'part def A { attribute x : Real default = 1.0; attribute y : Real = x + 1.0; attribute z : Real; } part a : A { attribute :>> x = 5.0; }';
  const three = (words: [string, string, string], of: string): string[] => ['check', 'smt', 'literal'].map((c, k) => `${c}: ${words[k]} ${of}`);
  const [NO, YES] = [['violated', 'refuted', 'refuted'], ['satisfied', 'proved', 'holds-at-values']] as [string, string, string][];
  each([
    ['a value, broken', `${A} ref part r : A = a { constraint ok { x <= 2.0 } }`, three(NO!, 'r::ok')],
    ['a value, kept', `${A} ref part r : A = a { constraint ok { x >= 4.0 } }`, three(YES!, 'r::ok')],
    ['a value worked out from it, which is not read there', `${A} ref part r : A = a { constraint ok { y == 2.0 } }`, []],
    ['what it refers to', `${A} ref part r : A ::> a { constraint ok { x <= 2.0 } }`, three(NO!, 'r::ok')],
    ['by a parameter of the constraint', `${A} ref part r : A = a { constraint ok { in m : Real = 2.0; x <= m } }`, three(NO!, 'r::ok')],
    ['by one of a constraint definition', `constraint def C { in v : Real; v <= 2.0 } ${A} ref part r : A = a { constraint ok : C { in v = x; } }`, three(NO!, 'r::ok')],
    ['through a binding in the body', `${A} ref part r : A = a { attribute k : Real; bind k = x; constraint ok { k <= 2.0 } }`, three(NO!, 'r::ok')],
    ['through one of a value around it', `${A} attribute k : Real; ref part r : A = a { bind k = x; } constraint ok { k <= 2.0 }`, three(NO!, 'ok')],
    ['of a part of it, and through a binding', `part def B { part p : A; } ${A} part b : B { part :>> p { attribute :>> x = 5.0; } } ref part r : B = b { attribute k : Real; bind k = p.x; constraint ok { k <= 2.0 } constraint has { p.x >= 4.0 } }
      ref part s : B = b { part :>> p { constraint ok { x <= 2.0 } } }`,
      [...['check: violated r::ok', 'check: satisfied r::has', 'check: violated s::«PartUsage»::ok'], ...['smt: refuted r::ok', 'smt: proved r::has', 'smt: refuted s::p::ok'], ...['literal: refuted r::ok', 'literal: holds-at-values r::has', 'literal: refuted s::p::ok']]],
    ['no less where the body gives the name another value', `${A} ref part r : A = a { attribute :>> x = 2.0; constraint ok { x <= 2.0 } }`, ['check: violated r::ok', 'check: violated r::«AttributeUsage»']],
    ['but not of a feature the body adds', `${A} ref part r : A = a { attribute k : Real = 1.0; constraint ok { k <= 2.0 } }`, three(YES!, 'r::ok')],
    ['nor of one around it', `${A} attribute k : Real = 1.0; ref part r : A = a { constraint ok { k <= 2.0 } }`, three(YES!, 'r::ok')],
    ['and by nothing where it is given none', `${A} ref part r : A { constraint ok { x <= 2.0 } }`, three(YES!, 'r::ok')],
  ]);

  // With what a says itself there is no such thing.
  const L = 'part def L { attribute x : Real; }';
  const LEFT = 'part left : L { assert constraint { x <= 1.0 } }';
  const MEETS = 'requirement q { subject d : D; require constraint { d.z >= 1.0 } }';
  const NONE = ['bounds', 'bounds asked'].flatMap((b) => ['min', 'max'].map((s) => `${b}: vacuous ${s}`));
  each([
    ['an assertion, in a type', `${L} part def D { ${LEFT} ref part r : L = left { assert constraint { x >= 2.0 } } attribute z : Real; } part d : D; ${MEETS}`, NONE, { bounds: ['P::d.z'] }],
    ['an assertion, about a part of another', `${L} part def D { ${LEFT} attribute z : Real; } part d : D; ref part r : L = d.left { assert constraint { x >= 2.0 } } ${MEETS} satisfy q by d;`, NONE, { bounds: ['P::d.z'] }],
    ['one that a binding makes the other', `${L} part def D { ${LEFT} ref part r : L { assert constraint { x >= 2.0 } } bind r = left; attribute z : Real; } ${MEETS}`, []],
    // `consistency` releases the two numbers, and then there is one.
    ['a value', `part def D { attribute x : Real; attribute z : Real; } part d : D { attribute :>> x = 5.0; } ref part r : D = d { attribute :>> x = 2.0; } ${MEETS} satisfy q by d;`,
      ['check: violated r::«AttributeUsage»', 'consistency: consistent D', 'bounds: vacuous min', 'bounds: vacuous max', 'bounds asked: vacuous min', 'bounds asked: vacuous max'], { bounds: ['P::d.z'] }],
  ]);
});
