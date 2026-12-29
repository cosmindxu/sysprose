/**
 * What a question leaves open is not read of several items as one value. Four parts are alike by the one value the model states of
 * them; where a command gives that value up, a multiplicity says how many there are and not that they are equal (KerML 7.3.2).
 *
 * Each model is asked twice: with two parts under one name, `ws : W[2]`, and with the same two under names of their own, which
 * says what is right.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { modelOf } from '../support/calc-calls';
import { LISTS } from '../support/forms';

const DEFS = `${LISTS} part def W { attribute m : Real default = 1.0; attribute other : Real default = 1.0; }`;
type Ask = (parts: string, sum: (of: string) => string, every: (of: string, test: string) => string) => string;
const several = (ask: Ask): Promise<Model> => modelOf(`${DEFS} ${ask('part ws : W[2];', (of) => `sum(${of}ws.m)`, (of, test) => `${of}ws->forAll { in w : W; ${test} }`)}`);
const named = (ask: Ask): Promise<Model> =>
  modelOf(`${DEFS} ${ask('part w1 : W; part w2 : W;', (of) => `(${of}w1.m + ${of}w2.m)`, (of, test) => `(${['w1', 'w2'].map((w) => test.replace(/\bw\./g, `${of}${w}.`)).join(') and (')})`)}`);

describe('several parts that are alike by a value a question leaves open', () => {
  it('may hold what is asked together, one with 2 and one with 3', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} } requirement def R1 { subject c : Car; require constraint { ${sum('c.')} == 5.0 } } requirement def R2 { subject c : Car; require constraint { ${every('c.', 'w.m <= 2.0 or w.m >= 3.0')} } }`;
    const outcome = async (m: Model, withValues = false): Promise<string[]> => (await consistencyReport(m, { withValues })).groups.map((g) => g.outcome);
    expect(await outcome(await named(ask))).toEqual(['consistent']);
    const one = await several(ask);
    expect(await outcome(one)).toEqual(['inconclusive']);
    expect(await outcome(one, true), 'at the values the model states').toEqual(['inconsistent']);
  }, 60_000);

  it('are not all below what their sum allows', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} assert constraint p { ${every('', 'w.m >= 0.0')} } assert constraint k { ${sum('')} <= 4.0 } constraint g { ${every('', 'w.m <= 2.0')} } }`;
    const one = await several(ask);
    const claim = async (free: string[]): Promise<(string | undefined)[]> => {
      const { results } = await verifyModel(one, { engine: 'smt', free });
      const row = results.find((r) => r.clause.qualifiedName === 'P::Car::g');
      return [row?.claim, row?.detail];
    };
    expect((await claim([]))[0]).toBe('proved');
    const [says, why] = await claim(['P::W::m']);
    expect(says).toBe('inconclusive');
    expect(why).toContain('`ws.m` is not read: it is the value of several items, which need not be alike where the value the model states is left open');
  }, 60_000);

  it('have no most that all of them share', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} assert constraint p { ${every('', 'w.m >= 0.0')} } assert constraint k { ${sum('')} <= 4.0 } }`;
    const most = async (m: Model, measure: string): Promise<unknown> => (await boundsReport(m, { measure, sense: 'max', freeAll: true })).bounds.map((b) => b.value);
    expect(await most(await named(ask), 'P::Car::w1::m')).toEqual([4]);
    expect(await most(await several(ask), 'P::Car::ws::m')).not.toEqual([2]);
  }, 60_000);

  // Wheels of 4 and 0 keep what is promised of the axle, and one of them is above 2.
  const REFINED: Ask = (parts, sum, every) => `part def Ax { ${parts} } part def Car { part ax : Ax; } requirement Top { subject c : Car; require constraint { ${every('c.ax.', 'w.m <= 2.0')} } } requirement Low { subject a : Ax; require constraint { ${every('a.', 'w.m >= 0.0')} } require constraint { ${sum('a.')} <= 4.0 } }`;
  it('break a design whose parts keep their promises', async () => {
    const parts: Ask = (...of) => `${REFINED(...of)} part car : Car { part :>> ax { satisfy Low; } satisfy Top; }`;
    const said = async (m: Model): Promise<string[]> => [(await refinementReport(m)).groups[0]!.outcome, (await faultTreeReport(m)).groups[0]!.outcome];
    expect(await said(await named(parts))).toEqual(['not-refined', 'top-event-open']);
    expect(await said(await several(parts))).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('break a requirement derived from another', async () => {
    const derived: Ask = (parts, sum, every) => `part def Car { ${parts} } requirement Top { subject c : Car; require constraint { ${every('c.', 'w.m <= 2.0')} } } requirement Low { subject c : Car; require constraint { ${every('c.', 'w.m >= 0.0')} } require constraint { ${sum('c.')} <= 4.0 } } derive requirement Low from Top;`;
    expect((await refinementReport(await several(derived), { via: 'derive' })).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
  }, 60_000);

  // Not all are at most 1, as with 4 and 0, and then nothing is promised of t.
  it('do not keep what another part assumes', async () => {
    const ask: Ask = (parts, _, every) => `part def Ax { ${parts} attribute t : Real; } part def Road { attribute x : Real; } part ax : Ax; part road : Road; bind road.x = ax.t; requirement Low { subject a : Ax; require constraint { not (${every('a.', 'w.m <= 1.0')}) } require constraint { (${every('a.', 'w.m > 1.0')}) implies a.t <= 2.0 } } requirement Need { subject r : Road; assume constraint { r.x <= 2.0 } require constraint { r.x == r.x } } satisfy Low by ax; satisfy Need by road;`;
    const said = async (m: Model): Promise<string[] | undefined> => (await composeReport(m)).result?.rows.map((r) => r.outcome);
    expect(await said(await named(ask))).toEqual(['refuted']);
    expect(await said(await several(ask)), 'what is promised is not read').toEqual(['open']);
  }, 60_000);

  it('are read as before where another value is left open', async () => {
    const ask: Ask = (parts, sum, every) => `part def Car { ${parts} constraint k { ${sum('')} <= 4.0 } constraint l { ${every('', 'w.other <= 2.0')} } }`;
    const { results } = await verifyModel(await several(ask), { engine: 'smt', free: ['P::W::other'] });
    expect(results.map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::Car::k', 'proved'], ['P::Car::l', 'inconclusive']]);
  }, 60_000);
});

/**
 * A value whose formula is not read says how the model computes it, not what it is: a question that leaves every stated value open
 * leaves it where it is, and is undecided on what it reaches.
 */
describe('a value whose formula is not read', () => {
  const FACT = 'assert constraint { m >= 1.5 }';
  const wheels = (parts: string, sum: string): Promise<Model> => modelOf(`${LISTS} part def W { attribute m : Real; ${FACT} } part def E { ${parts} attribute t : Real = ${sum}; } requirement less { subject e : E; require constraint { e.t <= 2.5 } }`);
  const SEVERAL = ['part w : W[2];', 'sum(w.m)'] as const;
  const NAMED = ['part w1 : W; part w2 : W;', 'sum((w1.m, w2.m))'] as const;

  it.each(['min', 'max'] as const)('has no %s that the facts of each part do not allow', async (sense) => {
    const end = async (m: Model): Promise<unknown[]> => (await boundsReport(m, { measure: 'P::E::t', sense, freeAll: true })).bounds.map((b) => [b.outcome, b.value]);
    expect(await end(await wheels(...NAMED))).toEqual([sense === 'min' ? ['optimum', 3] : ['unbounded', null]]);
    expect(await end(await wheels(...SEVERAL))).toEqual([['inconclusive', null]]);
  }, 60_000);

  it('is not left out where requirements are to hold together', async () => {
    const outcome = async (m: Model): Promise<string[]> => (await consistencyReport(m, {})).groups.map((g) => g.outcome);
    expect(await outcome(await wheels(...NAMED))).toEqual(['inconsistent']);
    expect(await outcome(await wheels(...SEVERAL))).toEqual(['inconclusive']);
  }, 60_000);

  // At least 2 whatever y is; the others are plain numbers, a unit or a function of numbers beside them or not.
  it.each([['max(y, 2.0)', 'inconclusive'], ['max(3.0, 2.0)', 'unbounded'], ['5.0', 'unbounded'], ['2.0 * (1.0 + 3.0)', 'unbounded']])('is told from one that is stated: %s', async (value, says) => {
    const m = await modelOf(`${LISTS} part def E { attribute y : Real; ${FACT.replace('m', 'y')} attribute t : Real = ${value}; }`);
    expect((await boundsReport(m, { measure: 'P::E::t', sense: 'min', freeAll: true })).bounds.map((b) => b.outcome)).toEqual([says]);
  }, 60_000);
});

/** One E has a t of its own, and another has another: what is asserted of the t of one says nothing of the rest. */
describe('a value whose formula is not read is one for each part that has it', () => {
  const W = 'part def W { attribute m : Real; }';
  const E = `${W} part def E { part w : W[3]; attribute t : Real = sum(w.m); }`;
  const R = 'requirement r { subject e : E; require constraint { e.t == 3.5 } }';
  const sets = async (body: string): Promise<Record<string, string>> => Object.fromEntries((await consistencyReport(await modelOf(`${LISTS} ${body}`), {})).groups.map((g) => [g.subject!.typeQualifiedName!.replace('P::', ''), g.outcome]));
  it.each([
    ['a sum', `${E} part p : E { assert constraint { t > 4.5 } } ${R}`],
    ['a function', `part def E { attribute a : Real; attribute t : Real = max(a, 1.0); } part p : E { assert constraint { t > 4.5 } } ${R}`],
    ['how many there are', `${W} part def E { part w : W[0..*]; attribute t : Integer = size(w); } part p : E { assert constraint { t > 4 } } ${R.replace('3.5', '3')}`],
    ['computed from one', `${E.replace(' }', ' } ').replace('sum(w.m); }', 'sum(w.m); attribute u : Real = t + 1.0; }')} part p : E { assert constraint { u > 4.5 } } ${R.replace('e.t', 'e.u')}`],
    ['of a part of it', `${E.replace('def E', 'def I')} part def E { part i : I; } part p : E { assert constraint { i.t > 4.5 } } ${R.replace('e.t', 'e.i.t')}`],
    ['that a package shows no other value of', `${E} part p : E { attribute :>> t; assert constraint { t > 4.5 } } ${R}`],
  ])('%s', async (_, body) => {
    expect(await sets(body)).toEqual({ E: 'inconclusive' });
  }, 60_000);

  it('and what a special says of its own is said of each of them', async () => {
    expect(await sets(`${E} part def F :> E { assert constraint { t > 4.5 } } ${R} ${R.replace('r {', 'q {').replace('e : E', 'e : F')}`)).toEqual({ E: 'inconclusive', F: 'inconsistent' });
  }, 60_000);

  it('where a part inside reads it as well', async () => {
    const Q = 'part def I { attribute load : Real; } part def Q { attribute a : Real; attribute t : Real = max(a, 1.0); part i : I { attribute :>> load = t; } }';
    const two = `${Q} part q1 : Q { assert constraint { i.load > 4.5 } } part q2 : Q { assert constraint { i.load < 3.0 } } requirement r { subject q : Q; require constraint { q.i.load == 3.5 } }`;
    expect(await sets(two)).toEqual({ Q: 'inconclusive' });
  }, 60_000);
});

describe('a statement that is not read leaves open what it is about, and nothing else', () => {
  const bounds = async (m: Model, measure: string): Promise<unknown[]> => (await boundsReport(m, { measure, sense: 'both', freeAll: true })).bounds.map((b) => [b.outcome, b.value ?? null]);
  const about = async (m: Model, at: string): Promise<unknown> => ({
    a: await bounds(m, `${at}::E::a`),
    b: await bounds(m, `${at}::E::b`),
    together: (await consistencyReport(m)).groups.filter((g) => g.subject?.typeQualifiedName === `${at}::E`).map((g) => g.outcome),
    claims: (await verifyModel(m, { engine: 'smt' })).results.filter((r) => r.clause.qualifiedName.startsWith(`${at}::`)).map((r) => [r.clause.qualifiedName, r.claim]),
  });
  const SECOND = `package Two { part def E { attribute a : Real; attribute b : Real; assert constraint { a >= 1.5 } assert constraint { b == a + 1.0 } constraint c { b >= 2.5 } }
    requirement r { subject e : E; require constraint { e.b <= 6.0 } } }`;

  it.each([
    ['a forAll', 'assert constraint { w->forAll { in x : W; x.m <= 2.5 } }'],
    ['a sum', 'assert constraint { sum(w.m) <= 2.5 }'],
  ])('%s of another package', async (_, unread) => {
    const alone = await about(await modelOf(`${LISTS} ${SECOND}`), 'P::Two');
    expect(alone).toEqual({ a: [['optimum', 1.5], ['unbounded', null]], b: [['optimum', 2.5], ['unbounded', null]], together: ['consistent'], claims: expect.arrayContaining([['P::Two::E::c', 'proved']]) as unknown });
    expect(await about(await modelOf(`${LISTS} package One { part def W { attribute m : Real; } part def E { part w : W[3]; ${unread} } } ${SECOND}`), 'P::Two')).toEqual(alone);
  }, 60_000);

  it('the item of a forAll is not the feature around it that has its name', async () => {
    const m = await modelOf(`${LISTS} part def W { attribute m : Real; } part def E { part w : W[3]; attribute x : Real; assert constraint { w->forAll { in x : W; x.m <= 2.5 } } assert constraint { x >= 4.0 } }`);
    expect(await bounds(m, 'P::E::x')).toEqual([['optimum', 4], ['unbounded', null]]);
    expect((await bounds(m, 'P::W::m')).map((b) => (b as unknown[])[0])).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('a value that is not read and is limited by another statement limits what it is computed from', async () => {
    const m = await modelOf('part def E { attribute a : Real; attribute t : Real = max(a, 1.0); assert constraint { t <= 4.0 } } requirement r { subject e : E; require constraint { e.a >= 5.0 } }');
    expect((await consistencyReport(m)).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
    expect((await bounds(m, 'P::E::a')).map((b) => (b as unknown[])[0])).toEqual(['inconclusive', 'inconclusive']);
  }, 60_000);

  it('also what each of the parts has', async () => {
    const m = await modelOf(`${LISTS} part def W { attribute m : Real; assert constraint { m >= 0.0 } } part def E { part w : W[2]; attribute t : Real = sum(w.m); assert constraint { t <= 4.0 } }`);
    expect((await bounds(m, 'P::E::w::m'))[1]).not.toEqual(['unbounded', null]);
    // One in no E has no such limit.
    expect(await bounds(m, 'P::W::m')).toEqual([['optimum', 0], ['unbounded', null]]);
  }, 60_000);

  it('a value that only a requirement limits limits nothing where no requirement is asked', async () => {
    const m = await modelOf(`part def E { attribute a : Real; } part def F :> E { } requirement def Cap { attribute x : Real; attribute top : Real; require constraint { x < top } }
      requirement r { subject e : F; requirement q : Cap { attribute :>> x = e.a; attribute :>> top = 2.5; } }`);
    expect(await bounds(m, 'P::E::a')).toEqual([['unbounded', null], ['unbounded', null]]);
    // Asked, the requirement is on an F: it ends the a of one, and no other.
    const most = async (measure: string): Promise<unknown[]> => (await boundsReport(m, { measure, sense: 'max', withRequirements: true })).bounds.map((b) => [b.outcome, b.value]);
    expect(await most('P::F::a')).toEqual([['supremum', 2.5]]);
    expect(await most('P::E::a')).toEqual([['unbounded', null]]);
  }, 60_000);

  // `max` is not read, and rules out each level above 4: 100 is no end.
  const TANK = 'part def Tank { attribute level : Real; assert constraint { level >= 0.0 and level <= 100.0 } }';
  const TWO = `part def Pump { attribute flow : Real; } part plant { part pump : Pump { attribute :>> flow; } assert constraint { pump.flow >= 0.0 and pump.flow <= 100.0 } } part cooling { part pump : Pump { attribute :>> flow; } assert constraint { pump.flow <= 4.0 } }`;
  const LIMIT = `constraint def Limit { in m : Real; NumericalFunctions::max(m, 1.0) <= 4.0 }`;
  it.each([
    ['a directed feature of a port', 'port def Power { out attribute volts : Real; } part def B { port o : Power; assert constraint { o.volts >= 0.0 and o.volts <= 100.0 } assert constraint { NumericalFunctions::max(o.volts, 1.0) <= 4.0 } } part b : B { port :>> o { out attribute :>> volts = 2.0; } }', 'P::b::o::volts', 'P::b::o::volts'],
    ['one of the ports an interface connects', 'port def Pipe { out attribute p : Real; } interface def J { end a : Pipe; end b : ~Pipe; assert constraint { NumericalFunctions::max(a.p, 1.0) <= 4.0 } } part pump { port o : Pipe { out attribute :>> p; } assert constraint { o.p >= 0.0 and o.p <= 100.0 } } part tank { port i : ~Pipe; } interface j : J connect pump.o to tank.i;', 'P::pump::o::p', ''],
    ['a parameter given by a binding', `${LIMIT} ${TANK} part tank : Tank { attribute :>> level; } assert constraint limit : Limit; bind limit.m = tank.level;`, 'P::tank::level', ''],
    ['a parameter of a requirement', `${TANK} part tank : Tank { attribute :>> level; } requirement def Low { in attribute v : Real; require constraint { NumericalFunctions::max(v, 1.0) <= 4.0 } } requirement low : Low { in attribute :>> v = tank.level; }`, 'P::tank::level', ''],
    ['a parameter given in a special of the constraint', `${LIMIT} part def Tank { attribute level : Real; assert constraint { level >= 0.0 and level <= 100.0 } constraint def L2 :> Limit { in :>> m = level; } assert constraint limit : L2; }`, 'P::Tank::level', ''],
    ['the parts of a part whose type is asked', `part def Engine { attribute power : Real; assert constraint { power >= 0.0 and power <= 100.0 } } part def Diesel :> Engine { assert constraint { power <= 50.0 } } part car { part engine : Engine { attribute :>> power; } assert constraint { engine istype Diesel } constraint claim { engine.power <= 80.0 } }`, 'P::car::engine::power', ''],
    ['the parts of a part said to be another', `${TWO} assert constraint { plant.pump === cooling.pump }`, 'P::plant::pump::flow', ''],
    ['the parts of a part said to equal another', `${TWO} assert constraint { plant.pump == cooling.pump }`, 'P::plant::pump::flow', ''],
    ['the parts of what a function without a body is given', `attribute def V { attribute x : Real; } calc def Length { in v : V; return : Real; } part ship { attribute v : V; assert constraint { v.x >= 0.0 and v.x <= 100.0 } assert constraint { Length(v) <= 4.0 } }`, 'P::ship::v::x', ''],
    ['what a constraint asserted through its name says', `part def Tank { attribute level : Real; assert constraint { level >= 0.0 and level <= 100.0 } constraint ok { level <= 4.0 } constraint fine { level <= 50.0 } assert constraint { ok and fine } }`, 'P::Tank::level', ''],
    ['a value of whole numbers', `part def E { attribute k : Integer; assert constraint { k >= 0.0 and k <= 100.0 } attribute m : Natural = NumericalFunctions::max(k - 5, k - 5); }`, 'P::E::k', ''],
    ['a parameter of a calculation given by a binding', `part def Tank { attribute level : Real; assert constraint { level >= 0.0 and level <= 100.0 } calc def T { in m : Real; return r : Real = NumericalFunctions::max(m, 1.0); } calc t : T; bind t.m = level; assert constraint { t.r <= 4.0 } }`, 'P::Tank::level', ''],
  ])('and it is about %s', async (_, text, measure, free) => {
    const { bounds: [most] } = await boundsReport(await modelOf(text), { measure, sense: 'max', withRequirements: true, ...(free === '' ? { freeAll: true } : { free: [free] }) });
    expect(most!.outcome).toBe('inconclusive');
  }, 60_000);
  it('and a value that is not read is about what it reads where the same has a second value', async () => {
    const model = await modelOf(`part def E { attribute a : Real; assert constraint { a >= 0.0 and a <= 100.0 } attribute f : Real = NumericalFunctions::max(a, 1.0); } part def F :> E { attribute :>> f = 4.0; }`);
    const most = async (freeAll: boolean): Promise<string> => (await boundsReport(model, { measure: 'P::F::a', sense: 'max', freeAll })).bounds[0]!.outcome;
    // f is 4.0, so a is; a design with another f may have an a of 100.
    expect([await most(false), await most(true)]).toEqual(['inconclusive', 'optimum']);
  }, 60_000);
  describe('a reference said to be a part, in one usage', () => {
    const PART = 'part def T0 { attribute load : Real; } part p : T0 { attribute :>> load; assert constraint { load >= 0.0 and load <= 100.0 } }';
    const most = async (text: string, measure: string): Promise<unknown> => (await boundsReport(await modelOf(text), { measure, sense: 'max' })).bounds.map((b) => b.value ?? b.outcome);
    it('leaves what is said of every such part as it is', async () => {
      const of = async (r: string): Promise<string[]> => (await verifyModel(await modelOf(`part def T0 { attribute load : Real default = 1.0; } part p50 : T0 { attribute :>> load = 50.0; } requirement def RF { subject s : T0; require constraint { s.load <= 5.0 } } part def W { ref part r : T0${r}; requirement rr : RF { subject s = r; } } part w : W { ref part :>> r = p50; }`), { engine: 'smt' })).results.map((x) => x.claim);
      // What rr asks of a r, which another W may give another part. Of no other T0 is it asked.
      expect([await of(''), await of(' default = p50')]).toEqual([['inconclusive'], ['inconclusive']]);
    }, 60_000);
    it('is read where something reads the part through it', async () => {
      const w = 'part def W { ref part r : T0; } part w : W { ref part :>> r = p; assert constraint { r.load <= 4.0 } }';
      expect([await most(`${PART} ${w}`, 'P::p::load')]).toEqual([[4]]);
    }, 60_000);
    it('leaves both parts open where it is said to be two', async () => {
      expect(await most(`${PART} part q : T0 { attribute :>> load; assert constraint { load <= 4.0 } } part def W { ref part r : T0 = p; } part w : W { ref part :>> r = q; }`, 'P::p::load')).toEqual(['inconclusive']);
    }, 60_000);
  });
  it('and not about what another usage of the constraint is given', async () => {
    const two = `${LIMIT} part def Tank { attribute level : Real; attribute other : Real; assert constraint { level <= 100.0 } assert constraint { other <= 100.0 } assert constraint a : Limit { in m = other; } constraint b : Limit { in m = level; } }`;
    // It moves no end of level. Whether some other meets it, and there is such a Tank, is not known.
    const most = async (measure: string): Promise<string> => (await boundsReport(await modelOf(two), { measure, sense: 'max' })).bounds[0]!.detail;
    expect(await most('P::Tank::level')).toContain('whether there can be such a thing at all is not known');
    expect(await most('P::Tank::other')).toContain('was computed over a PARTIAL axiom set');
  }, 60_000);
});

describe('a requirement with an assumption the solver does not read', () => {
  // n is 3, so R asks nothing of p, and 10 is right; 5 would be an answer to another question.
  it('gives no limit to a bound, and the bound says so', async () => {
    const m = await modelOf(`part def V { attribute n : Integer = 3; attribute x : Real; assert constraint { x <= 10.0 } } requirement def R { subject v : V; assume constraint { v.n % 2 == 0 } require constraint { v.x <= 5.0 } } part p : V; satisfy R by p;`);
    const most = async (withRequirements: boolean, measure = 'P::p::x') => (await boundsReport(m, { measure, sense: 'max', freeAll: false, withRequirements })).bounds.map((b) => [b.outcome, b.value]);
    expect(await most(false)).toEqual([['optimum', 10]]);
    expect(await most(true)).toEqual([['inconclusive', null]]);
    // It is asked of p alone, and not of every V.
    expect(await most(true, 'P::V::x')).toEqual([['optimum', 10]]);
  }, 60_000);
});
