/**
 * Ends for a thing that can be, and none for one that cannot: a value its type forbids, two values in two forms, what it reads of
 * another that cannot be; and what a type says that nothing is of is said by nobody.
 *
 * Every end is worked out by hand. Each model that has none stands beside a twin that has them, so that a tool that says nothing at all
 * does not pass.
 */
import { describe, expect, it, vi } from 'vitest';
import { boundsReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

vi.setConfig({ testTimeout: 60_000 });

type End = number | 'none' | 'vacuous' | 'open';
type Asked = readonly [measure: string, ends: readonly [End, End], free?: string];

async function holds(body: string, ...asked: readonly Asked[]): Promise<void> {
  const model = (await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!;
  const found: Asked[] = [];
  for (const [measure, , free] of asked) {
    const { bounds } = await boundsReport(model, { measure, sense: 'both', timeoutMs: 5_000, ...(free === undefined ? {} : { free: free.split(',') }) });
    const ends = bounds.map((b): End => (b.outcome === 'unbounded' ? 'none' : b.outcome === 'vacuous' ? 'vacuous' : b.outcome === 'inconclusive' ? 'open' : b.value!));
    found.push([measure, [ends[0]!, ends[1]!], ...(free === undefined ? [] : [free])] as unknown as Asked);
  }
  expect(found).toEqual(asked);
}
const NEVER = ['vacuous', 'vacuous'] as const;
const OPEN = ['open', 'open'] as const;
const FREE = ['none', 'none'] as const;
const to = (n: number): readonly [End, End] => ['none', n];
const LIMIT = 'attribute b : Real; assert constraint { b <= 10.0 }';
const BAD = 'part def Bad { attribute q : Real; assert constraint { q <= 1.0 } assert constraint { q >= 2.0 } }';

describe('a value that nothing can have', () => {
  const withValue = (value: string): string => `part def E { attribute k : ${value}; ${LIMIT} } part p : E;`;
  it.each([['Natural = -3'], ['Natural default -3'], ['Positive = 0'], ['Integer = 2.5'], ['Natural = 1 - 4'], ['Real = "abc"'], ['Boolean = 3'], ['String = 5']])('%s', (value) => holds(withValue(value), ['p.b', NEVER], ['P::E::b', NEVER]));
  it.each([['Natural = 3'], ['Integer = -3'], ['Positive = 1'], ['Real = 4'], ['Integer = 5 - 9'], ['Boolean = true'], ['String = "a"']])('and one it can have: %s', (value) => holds(withValue(value), ['p.b', to(10)]));

  it('a default that gives way, and a value that is released', async () => {
    await holds(`part def E { attribute k : Natural default -3; ${LIMIT} } part p : E { attribute :>> k = 3; } part q : E;`, ['p.b', to(10)], ['q.b', NEVER]);
    await holds(withValue('Natural = -3'), ['p.b', to(10), 'P::E::k']);
  });
  it('by a type of the model, and not by its name', async () => {
    await holds(`attribute def Count :> Natural; ${withValue('Count = -3')}`, ['p.b', NEVER]);
    await holds(`attribute def Positive :> Real; ${withValue('Positive = -3.0')}`, ['p.b', to(10)]);
  });
  it('by a type a special narrows', () => holds(`part def E { attribute k : Real = 2.5; ${LIMIT} } part def F :> E { attribute :>> k : Integer; } part p : F; part q : E;`, ['p.b', NEVER], ['q.b', to(10)]));
  it('worked out from a name', () => holds(`part def E { attribute n : Real default 1.0; attribute k : Natural = n - 5.0; ${LIMIT} } part p : E; part q : E { attribute :>> n = 9.0; }`, ['p.b', NEVER], ['q.b', to(10)]));
  it('in what it has or refers to, and not beside it or where it need not be', async () => {
    const E = 'part def E { attribute k : Natural = -3; }';
    await holds(`${E} part p : E; part h { ref part r : E = p; ${LIMIT} }`, ['h.b', NEVER]);
    await holds(`${E} part h { part r : E; ${LIMIT} }`, ['h.b', NEVER]);
    await holds(`${E} part h { part r : E [0..1]; ${LIMIT} } part p : E;`, ['h.b', to(10)]);
  });
});

describe('a value that is stated twice', () => {
  const TWO = 'part def A { attribute x : Real = y + 1.0; attribute y : Real; } part def B { attribute x2 : Real = z + 2.0; attribute z : Real; }';
  it('by one that redefines two', async () => {
    await holds(`${TWO} part def E :> A, B { attribute w : Real :>> x, x2 = 3.0; } part p : E;`, ['p.z', OPEN]);
    await holds(`${TWO.replace('= z + 2.0', 'default 5.0')} part def E :> A, B { attribute w : Real :>> x, x2 = 3.0; } part p : E;`, ['p.y', [2, 2]]);
    const both = (x: string, x2: string): string => `part def A { attribute x : Real = ${x}; } part def B { attribute x2 : Real = ${x2}; ${LIMIT} } part def E :> A, B { attribute w : Real :>> x, x2; } part p : E;`;
    await holds(both('1.0', '2.0'), ['p.b', NEVER]);
    await holds(both('2.0', '2.0'), ['p.b', to(10)]);
  });
  it('as two texts', async () => {
    const texts = (first: string, second: string): string => `part def G { attribute s : String ${first}; ${LIMIT} } part def H :> G { attribute :>> s = ${second}; } part p : H;`;
    await holds(texts('= "a"', '"b"'), ['p.b', NEVER]);
    await holds(texts('= "a"', '"a"'), ['p.b', to(10)]);
    await holds(texts('default "a"', '"b"'), ['p.b', to(10)]);
  });
});

describe('a part that reads what cannot be', () => {
  const G = (z: string): string => `part g { attribute w : Real = 3.0; } attribute z : Real = ${z}; bind g.w = z;`;
  it('by a value that is not read itself', async () => {
    const h = `part h { ${LIMIT} attribute y : Real = NumericalFunctions::max(g.w, 1.0); }`;
    // There is no such g, and so no h: that it says no end is enough.
    await holds(`${G('5.0')} ${h}`, ['h.b', OPEN]);
    await holds(`${G('3.0')} ${h}`, ['h.b', to(10)]);
    await holds(`${BAD} part g { attribute w : Real = 3.0; part bad : Bad; } ${h}`, ['h.b', OPEN]);
    await holds(`part g { attribute w : Real; assert constraint { w <= 2.0 } } ${h}`, ['h.b', to(10)]);
  });
  it('of one that has a part that cannot be', async () => {
    const h = 'part h { attribute x : Real; assert constraint { x <= g.w } }';
    await holds(`${BAD} part g { attribute w : Real = 3.0; part bad : Bad; } ${h}`, ['h.x', OPEN]);
    await holds(`part def Good { attribute q : Real; assert constraint { q <= 1.0 } } part g { attribute w : Real = 3.0; part good : Good; } ${h}`, ['h.x', to(3)]);
  });
});

describe('what a type says that nothing is of', () => {
  const M = 'attribute m : Real; part def Used { assert constraint { m <= 5.0 } }';
  it('is said by nobody', async () => {
    await holds(M, ['P::m', FREE]);
    await holds(`${M} part def W { part u : Used; }`, ['P::m', FREE]);
    await holds(`${M} part p { attribute x : Real; assert constraint { x <= m } }`, ['p.x', FREE]);
  });
  it('and where there is one, by that one', async () => {
    await holds(`${M} part u : Used;`, ['P::m', to(5)]);
    await holds(`${M} part def W { part u : Used; } part w : W;`, ['P::m', to(5)]);
    await holds(`${M} part def Special :> Used; part u : Special;`, ['P::m', to(5)]);
    await holds(`${M} part def Unused { assert constraint { m <= 2.0 } } part u : Used;`, ['P::m', to(5)]);
  });
  it('and where there need not be one, that is not told', async () => {
    await holds(`${M} part u : Used [0..1];`, ['P::m', OPEN]);
    await holds('attribute m : Real; part u [0..1] { assert constraint { m <= 5.0 } }', ['P::m', ['none', 'open']]);
  });
});

describe('one sentence that says something of two', () => {
  const TWO = 'attribute top : Real = 1.0; part k { attribute a : Real = 1.0; } part s { attribute n : Real; attribute b : Real = 2.0; }';
  it('says of each what the half about it says: that another cannot be is no matter of this one', async () => {
    await holds(`${TWO} assert constraint { s.n <= top and k.a + 5.0 + top < 1.0 }`, ['s.n', to(1)]);
    await holds(`${TWO} assert constraint { s.n <= top } assert constraint { k.a + 5.0 + top < 1.0 }`, ['s.n', to(1)]);
  });
  it('and is a contradiction where both halves are about this one', async () => {
    await holds(`${TWO} assert constraint { s.n <= top and s.b + 5.0 + top < 1.0 }`, ['s.n', NEVER]);
    await holds('part def D { attribute n : Real; attribute z : Real; assert constraint { n <= 3.0 and (z >= 1.0 and n >= z) } } part s : D;', ['s.n', [1, 3]], ['P::D::z', [1, 3]]);
  });
});

describe('a part of which there is none', () => {
  it('that cannot be is no matter of what has none of it', async () => {
    const C = (many: string): string => `${BAD} part def C { part no : Bad${many}; attribute x : Real; assert constraint { x <= 6.0 } } part c : C;`;
    await holds(C(' [0]'), ['c.x', to(6)], ['P::C::x', to(6)]);
    await holds(C(''), ['c.x', NEVER], ['P::C::x', NEVER]);
  });
  it('and it is not told where the number is left open', () => holds(`attribute n : Positive; ${BAD} part def C { part g : Bad [n]; attribute x : Real; assert constraint { x <= 6.0 } } part c : C;`, ['c.x', OPEN]));
});

describe('what an interface reads is of what holds the interface', () => {
  const JOINED = `port def O { attribute v : Real; } port def I { attribute v : Real; } interface def L { end port x : O; end port y : I; assert constraint { y.v == x.v + 6.0 } }
    part def E { port o : O; port k : I; interface l : L connect o to k; } part def F :> E { port :>> o { attribute :>> v = 3.5; } } part p : F;`;
  // Looked up from where the interface is defined, o is another of that name: a unit, or a part that cannot be.
  it.each([
    ['and no unit of that name', 'private import SI::*;'],
    ['and no part of the package of that name', 'part def X { attribute v : Real; assert constraint { v >= 2.0 } } part o : X { attribute :>> v = 1.0; }'],
  ])('%s', (_name, beside) => holds(`${beside} ${JOINED}`, ['p.k.v', [9.5, 9.5]], ['p.o.v', [3.5, 3.5]], ['P::F::k::v', [9.5, 9.5]]));
  it('while one that cannot be itself has no ends', () => holds(`${JOINED} part q : F { port :>> k { attribute :>> v = 1.0; } }`, ['q.o.v', NEVER], ['p.o.v', [3.5, 3.5]]));
});

describe('that another cannot be is no matter of this one, and that this one cannot be is', () => {
  const both = (ofBoth: string, ofL: string): string => `part def E { attribute a : Real; attribute b : Real; assert constraint { b <= 1.5 } ${ofBoth} } part k : E; part l : E { ${ofL} } attribute y : Real = k.a + l.a + 4.0; assert constraint { y < 7.5 }`;
  const HIGH = 'assert constraint { b >= 7.5 }';
  // A value of the package reads both: k cannot be by what is said of k, whatever l is.
  it('where neither can be', () => holds(both(HIGH, ''), ['k.a', NEVER], ['l.a', NEVER]));
  it('and where the other alone cannot, that is not told', () => holds(both('', HIGH), ['k.a', OPEN], ['k.b', OPEN], ['l.b', NEVER]));
  it('and where both can be there are ends', () => holds(both('', ''), ['k.b', to(1.5)]));
});

describe('two defaults that a binding joins', () => {
  const boat = (g: string, v: string, more = ''): string => `part def Boat { attribute g : Real${g}; attribute v : Real${v}; bind v = g; attribute w : Real = 2.0 * v; attribute z : Real; assert constraint { z <= 5.0 } ${more} } part b : Boat;`;
  // One of them holds, and the text does not say which: "no limit" was claimed with neither of them read.
  it('and that differ give no end, by themselves or in what is worked out', async () => {
    await holds(boat(' default = 24.0', ' default = 12.0'), ['b.v', OPEN], ['b.g', OPEN], ['b.w', OPEN], ['b.z', to(5)]);
    await holds(boat(' default = 24.0', ' default = 12.0', 'assert constraint { v <= 30.0 }'), ['b.v', OPEN]);
  });
  it('and where one is given, is a value, or they agree, there are ends', async () => {
    await holds(`${boat(' default = 24.0', ' default = 12.0')} part c : Boat { attribute :>> v = 26.0; }`, ['c.v', [26, 26]], ['c.g', [26, 26]]);
    await holds(boat(' = 24.0', ' default = 12.0'), ['b.v', [24, 24]]);
    await holds(boat(' default = 12.0', ' default = 12.0'), ['b.v', [12, 12]]);
    await holds(boat(' default = 24.0', ''), ['b.v', [24, 24]]);
  });
  it('and where one is released the other holds, and with both there is no limit', () =>
    holds(boat(' default = 24.0', ' default = 12.0'), ['b.v', [12, 12], 'P::Boat::g'], ['b.v', [24, 24], 'P::Boat::v'], ['b.v', FREE, 'P::Boat::g,P::Boat::v'], ['b.v', OPEN, 'P::Boat::w']));
  it('and two values that differ leave no such part', () => holds(boat(' = 24.0', ' = 12.0'), ['b.v', NEVER], ['b.g', NEVER]));
});
