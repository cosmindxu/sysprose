/**
 * What is proved of a part definition is said of every part of it, so it is asked of each that gives otherwise something the proof may
 * rest on, and not only something the relation reads itself.
 *
 * `part def Boat { attribute a default 12.0; attribute b; assert constraint { b >= a } constraint lit { b >= 12.0 } }`: lit reads b
 * alone, and holds of a Boat by its a. `part slow : Boat { attribute :>> a = 10.0; }` has a b of its own that is at least 10, by hand
 * 11 as well: lit is not proved of slow. It was proved of Boat, and nothing said that slow was not asked.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, verifyModel } from '../../src/api/verification';
import { modelOf } from '../support/calc-calls';

const S = 'port def S { attribute v : Real; }';
const wire = (says: string): string => `${S} interface def W { end x : S; end y : S; assert constraint same { ${says} } }`;
const ports = (more = '', of = 'connect o to i'): string => `part def Boat { port o : S { attribute :>> v default 12.0; } port i : S; ${more} interface w : W ${of}; constraint lit { i.v >= 12.0 } }`;
const SLOW = 'part slow : Boat { port :>> o { attribute :>> v = 10.0; } }';
const numbers = (says: string, more = ''): string => `part def Boat { attribute a : Real default 12.0; attribute b : Real; ${more} assert constraint { ${says} } constraint lit { b >= 12.0 } }`;

/** What the proof, or the literal engine, says of each relation, by its name in P. */
async function claims(body: string, engine: 'literal' | 'smt' = 'smt'): Promise<Record<string, string>> {
  const { results } = await verifyModel(await modelOf(body), { engine });
  return Object.fromEntries(results.map((r) => [r.clause.qualifiedName.replaceAll('P::', '').replace('«ConstraintUsage»', 'k'), r.claim]));
}

describe('a relation is asked of each part that gives otherwise what its proof may rest on', () => {
  const MODELS: [string, string, Record<string, string>][] = [
    ['by an interface, in a part', `${wire('y.v == x.v')} ${ports()} ${SLOW} part fine : Boat { port :>> o { attribute :>> v = 13.0; } }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive', 'Boat::lit in fine': 'proved' }],
    ['by an interface, in a special', `${wire('y.v == x.v')} ${ports()} part def Slow :> Boat { port :>> o { attribute :>> v = 10.0; } }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in Slow': 'inconclusive' }],
    ['by an interface that says at least', `${wire('y.v >= x.v')} ${ports()} ${SLOW}`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    // Two ports are at one end of the interface of slow. What it says of them is not read, and nothing is proved over them, of a Boat neither.
    ['by an interface between others', `${wire('y.v == x.v')} ${ports('port k : S;')} part slow : Boat { interface :>> w : W connect o to k; }`, { 'Boat::lit': 'inconclusive', 'Boat::lit in slow': 'inconclusive' }],
    ['by the definition itself', `${numbers('b >= a')} part slow : Boat { attribute :>> a = 10.0; }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    ['by two assertions', `${numbers('c >= a', 'attribute c : Real; assert constraint { b >= c }')} part slow : Boat { attribute :>> a = 10.0; }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    ['between its parts', `part def E { attribute v : Real; } part def Boat { part o : E { attribute :>> v default 12.0; } part i : E; assert constraint { i.v >= o.v } constraint lit { i.v >= 12.0 } } part slow : Boat { part :>> o { attribute :>> v = 10.0; } }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    ['by a part of it', `part def W { attribute q : Real default 12.0; attribute r : Real; assert constraint { r >= q } } part def Boat { part w : W; constraint lit { w.r >= 12.0 } } part slow : Boat { part :>> w { attribute :>> q = 10.0; } }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    ['by a part of another type', `part def W { attribute q : Real default 12.0; attribute r : Real; assert constraint { r >= q } } part def W2 :> W { attribute :>> q = 10.0; } part def Boat { part w : W; constraint lit { w.r >= 12.0 } } part slow : Boat { part :>> w : W2; }`, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }],
    ['by what it is a part of', 'part def Boat { attribute b : Real; } part def Sys { attribute k : Real default 12.0; part b : Boat { constraint lit { b >= 12.0 } } assert constraint { b.b >= k } } part s : Sys { attribute :>> k = 5.0; }', { 'Sys::b::lit': 'holds-at-default', 'Sys::b::lit in s::b': 'inconclusive' }],
    ['of a requirement whose special has another subject', 'part def Boat { attribute a : Real default 12.0; attribute b : Real; assert constraint { b >= a } } part def Slow :> Boat { attribute :>> a = 10.0; } requirement def L { subject s : Boat; require constraint { s.b >= 12.0 } } requirement def L2 :> L { subject s : Slow :>> s; }', { 'L::k': 'holds-at-default', 'L::k in L2': 'inconclusive' }],
    ['of a requirement in a part', 'part def Boat { attribute b : Real; } part def Sys { attribute k : Real default 12.0; part b : Boat; assert constraint { b.b >= k } requirement r { subject s : Boat = b; require constraint { s.b >= 12.0 } } } part s : Sys { attribute :>> k = 5.0; }', { 'Sys::r::k': 'holds-at-default', 'Sys::r::k in s': 'inconclusive' }],
  ];
  it.each(MODELS)('%s', async (_name, body, says) => {
    expect(await claims(body)).toEqual(says);
  }, 30_000);

  // One may be asked for another only where it is one of it: X1 has an assertion that A1 has not.
  it('and of each of several that read it alike, where one says more', async () => {
    const X1 = 'part def X1 :> A1 { assert constraint { b >= 14.0 } }';
    const A1 = 'part def A1 :> Boat { attribute :>> a = 13.0; }';
    const BOAT = 'part def Boat { attribute a : Real default 12.0; attribute b : Real; assert constraint { b >= 12.0 } constraint lit { b >= a } }';
    for (const body of [`${X1} ${A1} ${BOAT}`, `${BOAT} ${A1} ${X1}`]) expect((await claims(body))['Boat::lit in A1']).toBe('inconclusive');
    const both = `part def Boat { attribute a : Real default 12.0; attribute d : Real default 8.0; attribute b : Real; assert constraint { b >= a } constraint lit { b >= d } }
      part def X1 :> Boat { attribute :>> a = 10.0; } part def X2 :> Boat { attribute :>> d = 11.0; } part x : X1, X2 { assert constraint { b >= 20.0 } } part y : X1, X2;`;
    expect(await claims(both)).toMatchObject({ 'Boat::lit': 'holds-at-default', 'Boat::lit in x': 'proved', 'Boat::lit in y': 'inconclusive' });
  }, 60_000);

  // Both read lit by a b that is worked out from their a: what it is in one says nothing of the other.
  it('and what is worked out in one is no answer for another, whichever is written first', async () => {
    const [fine, slow] = ['part fine : Boat { attribute :>> a = 13.0; }', 'part slow : Boat { attribute :>> a = 10.0; }'];
    for (const parts of [`${fine} ${slow}`, `${slow} ${fine}`]) {
      expect(await claims(`${numbers('b == a')} ${parts}`, 'literal')).toEqual({ 'Boat::lit': 'holds-at-default', 'Boat::lit in fine': 'holds-at-values', 'Boat::lit in slow': 'refuted' });
      expect(await claims(`${numbers('b == a')} ${parts}`, 'smt')).toEqual({ 'Boat::lit': 'holds-at-default', 'Boat::lit in fine': 'proved', 'Boat::lit in slow': 'refuted' });
    }
  }, 60_000);

  it('and not of one that gives nothing of it otherwise', async () => {
    expect(await claims(`${numbers('b >= a', 'attribute z : Real default 1.0;')} part same : Boat; part other : Boat { attribute :>> z = 2.0; }`)).toEqual({ 'Boat::lit': 'proved' });
    expect(await claims(`${numbers('b == a')} part slow : Boat { attribute :>> a = 10.0; }`), 'b is worked out from a').toEqual({ 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'refuted' });
  }, 60_000);
});

/**
 * The port an interface connects may be one of a part, or of a part of that: what gives it another value is then as far down. While
 * every Ba has the same, a relation reads it as Ba's own.
 */
describe('and however far down that is given', () => {
  const LINK = `${S} interface def W { end x : S; end y : S; assert constraint same { y.v == x.v } } part def La { port i : S; }`;
  const BA = `${LINK} part def Ba { port o : S { attribute :>> v default 12.0; } }`;
  const WEAK = 'part def Weak :> Ba { port :>> o { attribute :>> v = 10.0; } }';
  const boat = (from = 'ba.o', says = 'constraint lit { la.i.v >= 12.0 }', more = ''): string => `part def Boat { part ba : Ba; part la : La; ${more} interface w : W connect ${from} to la.i; ${says} }`;
  const DOWN = 'part :>> ba { port :>> o { attribute :>> v = 10.0; } }';
  const [MET, OPEN] = [{ 'Boat::lit': 'holds-at-default' }, { 'Boat::lit': 'holds-at-default', 'Boat::lit in slow': 'inconclusive' }];
  const CE = `${LINK} part def Ce { port o : S { attribute :>> v default 12.0; } } part def Ba { part ce : Ce; }`;

  it.each<[string, string, Record<string, string>]>([
    ['in a part', `${BA} ${boat()} part slow : Boat { ${DOWN} } part fine : Boat { part :>> ba { port :>> o { attribute :>> v = 13.0; } } }`, { ...OPEN, 'Boat::lit in fine': 'proved' }],
    ['in a part of a part', `${CE} ${boat('ba.ce.o')} part slow : Boat { part :>> ba { part :>> ce { port :>> o { attribute :>> v = 10.0; } } } }`, OPEN],
    ['by the type a part is given', `${BA} ${WEAK} ${boat()} part slow : Boat { part :>> ba : Weak; }`, OPEN],
    ['by the type a special gives it', `${BA} ${WEAK} ${boat()} part def Slow :> Boat { part :>> ba : Weak; } part s : Slow;`, { ...MET, 'Boat::lit in Slow': 'inconclusive' }],
    ['by a type that changes a part of it', `${CE} part def Weak :> Ba { part :>> ce { port :>> o { attribute :>> v = 10.0; } } } ${boat('ba.ce.o')} part slow : Boat { part :>> ba : Weak; }`, OPEN],
    ['in each of a list', `${BA} ${boat().replace('ba : Ba;', 'ba : Ba[2];')} part slow : Boat { ${DOWN} }`, OPEN],
    ['by a port of another name', `${BA} ${boat()} part slow : Boat { part :>> ba { port out :>> o { attribute :>> v = 10.0; } } }`, OPEN],
    ['by way of another part', `${BA} part def Fu { port p : S; } ${boat('fu.p', 'constraint lit { la.i.v >= 12.0 }', 'part fu : Fu; interface u : W connect ba.o to fu.p;')} part slow : Boat { ${DOWN} }`, OPEN],
    ['in a part of a system', `${BA} ${boat()} part def Sys { part b : Boat; } part slow : Sys { part :>> b { ${DOWN} } }`, { ...MET, 'Boat::lit in slow::b': 'inconclusive' }],
    ['by a part that refers to the ports', `${BA} part def R { ref port x : S; ref port y : S; assert constraint { y.v == x.v } } part def Boat { part ba : Ba; part la : La; part w : R { ref port :>> x = ba.o; ref port :>> y = la.i; } constraint lit { la.i.v >= 12.0 } } part slow : Boat { ${DOWN} }`, OPEN],
    ['of a relation in the part it is joined to', `${BA} part def Boat { part ba : Ba; part la : La { constraint lit { i.v >= 12.0 } } interface w : W connect ba.o to la.i; } part slow : Boat { ${DOWN} }`, { 'Boat::la::lit': 'holds-at-default', 'Boat::la::lit in slow::la': 'inconclusive' }],
    ['of what slow is said to satisfy', `${BA} ${boat('ba.o', '')} requirement lit { subject b : Boat; require constraint { b.la.i.v >= 12.0 } } part slow : Boat { ${DOWN} } satisfy lit by slow;`, { 'lit::k in slow': 'inconclusive' }],
  ])('%s', async (_name, body, says) => {
    expect(await claims(body)).toEqual(says);
  }, 30_000);

  it('of the one of two that is changed', async () => {
    const two = `${BA} part def Boat { part b1 : Ba; part b2 : Ba; part la : La; part lb : La; interface w1 : W connect b1.o to la.i; interface w2 : W connect b2.o to lb.i; constraint one { la.i.v >= 12.0 } constraint two { lb.i.v >= 12.0 } }`;
    expect(await claims(`${two} part slow : Boat { ${DOWN.replace('ba', 'b1')} }`)).toEqual({ 'Boat::one': 'holds-at-default', 'Boat::one in slow': 'inconclusive', 'Boat::two': 'proved' });
  }, 30_000);

  it('and of none that changes nothing on the way', async () => {
    expect(await claims(`${BA} ${boat()} part red : Boat { attribute colour : Real = 1.0; } part def Tug :> Boat { part :>> la { attribute lumen : Real = 2.0; } } part t : Tug;`)).toEqual({ 'Boat::lit': 'proved' });
  }, 30_000);
});

/** A variant is one of what its variation may be, and no part of it: each is asked, and not once more in each of the others. */
describe('and of each variant once', () => {
  const OF_BOAT = numbers('b == a');
  const KINDS = 'variant part slow : Boat { attribute :>> a = 10.0; } variant part fine : Boat;';
  it.each<[string, string, Record<string, string>]>([
    ['of a part that varies', `part def Fleet { variation part one : Boat { ${KINDS} } } part fleet : Fleet;`, { 'Boat::lit in Fleet::one': 'inconclusive', 'Boat::lit in Fleet::one::slow': 'refuted', 'Boat::lit in Fleet::one::fine': 'proved' }],
    ['of a definition that varies', `variation part def Kind :> Boat { ${KINDS} } part def Fleet { part one : Kind; } part fleet : Fleet;`, { 'Boat::lit in Kind': 'inconclusive', 'Boat::lit in Fleet::one': 'inconclusive', 'Boat::lit in Kind::slow': 'refuted', 'Boat::lit in Kind::fine': 'proved' }],
    ['of a part in a variant', 'part def Hull; part def Fleet { variation part one : Hull { variant part slow : Hull { part b : Boat { attribute :>> a = 10.0; } } variant part fine : Hull { part b : Boat; } } } part fleet : Fleet;', { 'Boat::lit in Fleet::one::slow::b': 'refuted' }],
  ])('%s', async (_name, body, says) => {
    expect(await claims(`${OF_BOAT} ${body}`)).toEqual({ 'Boat::lit': 'holds-at-default', ...says });
  }, 30_000);
});

/**
 * `part w : W { ref part :>> x = o; }` in Boat: the x of the w of a Boat is the o of that Boat. What W asserts of x is said of slow's
 * own o, which is 10, in slow, and was said of the 12 of Boat's.
 */
describe('what an inherited part asserts of its references is said of the parts of the one that has it', () => {
  const W = 'part def S { attribute v : Real; } part def W { ref part x : S; ref part y : S; assert constraint { y.v >= x.v } }';
  const boat = (w = 'ref part :>> x = o; ref part :>> y = i;', more = ''): string => `${W} part def Boat { part o : S { attribute :>> v default 12.0; } part i : S; ${more} part w : W { ${w} } }`;
  const TEN = 'part :>> o { attribute :>> v = 10.0; }';
  const ASKS = 'constraint lit { i.v >= 12.0 } constraint lat { i.v >= 10.0 }';

  it('in the one that gives a part otherwise', async () => {
    expect(await claims(`${boat()} part slow : Boat { ${TEN} ${ASKS} }`)).toEqual({ 'slow::lit': 'inconclusive', 'slow::lat': 'proved' });
    const { bounds } = await boundsReport(await modelOf(`${boat()} part slow : Boat { ${TEN} }`), { measure: 'slow.i.v', sense: 'min' });
    expect(bounds.map((b) => [b.outcome, b.value])).toEqual([['optimum', 10]]);
  }, 60_000);

  // What is in slow is read before slow itself, and the interface by slow's ports all the same.
  it.each<[string, string, number]>([
    ['of the ports', wire('y.v == x.v'), 10],
    ['of what it works out of them', wire('gap == 1.0').replace('assert', 'attribute gap : Real = y.v - x.v; assert'), 11],
  ])('and so is what an inherited interface asserts %s, where slow is asked', async (_name, interfaces, end) => {
    const model = await modelOf(`${interfaces} ${ports()} ${SLOW}`);
    for (const sense of ['min', 'max'] as const) {
      const { bounds } = await boundsReport(model, { measure: 'slow.i.v', sense });
      expect(bounds.map((b) => [b.outcome, b.value]), sense).toEqual([['optimum', end]]);
    }
  }, 30_000);

  it('in a part of another', async () => {
    const of = await claims(`${boat()} part def Sys { part b : Boat; constraint lit { b.i.v >= 12.0 } constraint lat { b.i.v >= 10.0 } } part sys : Sys { part :>> b { ${TEN} } }`);
    expect(of).toEqual({ 'Sys::lit': 'holds-at-default', 'Sys::lit in sys': 'inconclusive', 'Sys::lat': 'holds-at-default', 'Sys::lat in sys': 'proved' });
  }, 30_000);

  it('through a reference of a reference, and of a part', async () => {
    const far = 'part def S { attribute v : Real; } part def R { ref part x : S; } part def W { ref part r : R; ref part y : S; assert constraint { y.v >= r.x.v } }';
    const body = (r: string): string => `${far} part def Boat { part o : S { attribute :>> v default 12.0; } part i : S; ${r} } part slow : Boat { ${TEN} ${ASKS} }`;
    for (const r of ['part rr : R { ref part :>> x = o; } part w : W { ref part :>> r = rr; ref part :>> y = i; }', 'part w : W { part :>> r { ref part :>> x = o; } ref part :>> y = i; }']) {
      expect(await claims(body(r)), r).toEqual({ 'slow::lit': 'inconclusive', 'slow::lat': 'proved' });
    }
  }, 60_000);

  it.each([
    ['a value that is no name', 'ref part :>> x = (o); ref part :>> y = i;'],
    ['one of o', 'ref part :>> x :> o; ref part :>> y = i;'],
    ['each the other', 'ref part :>> x = y; ref part :>> y = x;'],
  ])('and is no proof where it is not told which part it is: %s', async (_name, w) => {
    expect((await claims(`${boat(w)} part slow : Boat { ${TEN} ${ASKS} }`))['slow::lit']).toBe('inconclusive');
  }, 30_000);
});

/** a is 13.0 in fine and 10.0 in slow: lit holds in fine and not in slow, however b has its value from a. */
describe('each part is asked once, by the value it has itself', () => {
  it.each([
    ['by an equation', 'assert constraint { b == a } constraint lit { b >= 12.0 and a >= 1.0 }'],
    ['by an equation that calls a calculation', 'calc def F { in x : Real; return : Real = x; } assert constraint { b == F(a) } constraint lit { b >= 12.0 }'],
    ['by an equation the other way round', 'assert constraint { a == b - 1.0 } constraint lit { b >= 13.0 }'],
    ['by one equation after another', 'attribute c : Real; assert constraint { b == a } assert constraint { c == b + 1.0 } constraint lit { c >= 13.0 }'],
    ['by a value worked out of what an equation gives', 'attribute c : Real = b * 2.0; assert constraint { b == a } constraint lit { c >= 24.0 }'],
    ['by an inequality', 'assert constraint { b >= a } constraint lit { b >= 12.0 }'],
    ['by a condition', 'assert constraint { if a > 11.0 ? b == 20.0 else b == 1.0 } constraint lit { b >= 12.0 }'],
  ])('%s', async (_name, says) => {
    const model = await modelOf(`part def Boat { attribute a : Real default 12.0; attribute b : Real; ${says} } part fine : Boat { attribute :>> a = 13.0; } part slow : Boat { attribute :>> a = 10.0; }`);
    const { results } = await verifyModel(model, { engine: 'smt' });
    expect(results.map((r) => r.clause.qualifiedName).sort()).toEqual(['P::Boat::lit', 'P::Boat::lit in P::fine', 'P::Boat::lit in P::slow']);
    const of = Object.fromEntries(results.map((r) => [r.clause.qualifiedName, r.claim]));
    expect(of['P::Boat::lit in P::fine']).toBe('proved');
    expect(['refuted', 'inconclusive']).toContain(of['P::Boat::lit in P::slow']);
  }, 30_000);
});

describe('a promise made of a part of a definition is asked of each that has that part otherwise', () => {
  const C = 'part def C { attribute y : Real; } requirement rc { subject x : C; require constraint { x.y <= 4.0 } }';
  const S = `${C} part def S { attribute a : Real default 3.0; part c : C; assert constraint { c.y == a } } satisfy rc by S::c;`;
  const wired = `port def Pt { attribute v : Real; } interface def W { end p : Pt; end q : Pt; assert constraint { q.v == p.v } } part def Src { port out1 : Pt { attribute :>> v default 3.0; } }
    part def C { port in1 : Pt; attribute y : Real; assert constraint { y == in1.v } } requirement rc { subject x : C; require constraint { x.y <= 4.0 } }
    part def S { part src : Src; part c : C; interface w : W connect src.out1 to c.in1; } satisfy rc by S::c;`;

  /** What is said of the clause wherever it is promised, by the place. */
  const promised = async (body: string): Promise<[string, string][]> => {
    const { results } = await verifyModel(await modelOf(body), { engine: 'smt' });
    return results.filter((r) => r.requirement !== null && /\b(?:S|s\d)::c\b/.test(r.clause.qualifiedName)).map((r) => [r.clause.qualifiedName.replaceAll('P::', ''), r.claim]);
  };

  it.each([
    ['a usage', `${S} part s0 : S { attribute :>> a = 9.0; }`],
    ['a special', `${S} part def S9 :> S { attribute :>> a = 9.0; }`],
    ['a part of another', `${S} part def Yard { part s : S { attribute :>> a = 9.0; } }`],
    ['a usage, promised in the definition', `${C} part def S { attribute a : Real default 3.0; part c : C; assert constraint { c.y == a } satisfy rc by c; } part s0 : S { attribute :>> a = 9.0; }`],
    ['a usage, over an interface', `${wired} part s0 : S { part :>> src { port :>> out1 { attribute :>> v = 9.0; } } }`],
  ])('%s', async (_, body) => {
    const said = await promised(body);
    expect(said.some(([, claim]) => claim !== 'proved')).toBe(true);
    // Of a usage of the package it is asked there alone; what no such usage has is asked in the definition, and a row says where else.
    expect(said.map(([clause]) => clause).filter((c) => /\bs0::c\b/.test(c))).toHaveLength(body.includes('part s0') ? 1 : 0);
    expect(said.length).toBeGreaterThan(body.includes('part s0') ? 0 : 1);
  }, 60_000);

  it('and stays proved where nothing has it otherwise', async () => {
    expect((await promised(S)).map(([, claim]) => claim)).toEqual(['proved']);
    expect((await promised(`${S} part s1 : S; part s2 : S { attribute :>> a = 3.0; }`)).filter(([, claim]) => claim === 'refuted')).toEqual([]);
  }, 60_000);
});
