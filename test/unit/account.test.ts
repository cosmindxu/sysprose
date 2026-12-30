/**
 * The account of a worklist: which statements may bear on what is asked, and whether the rows carry each of them. Every model here is
 * worked out by hand; what is flagged is a statement a definite answer would be wrong without. Where the worklist itself reads a
 * shape right, the row is taken out of it first: the account must then miss it.
 */
import { describe, expect, it } from 'vitest';
import { accountOf, leftOutOfSets, misreadRows, statementsOf, type Flag } from '../../src/semantics/account';
import { contractsOf } from '../../src/semantics/contracts';
import { obligationsOf, type Obligation } from '../../src/semantics/obligations';
import { pathValuesNested } from '../../src/semantics/path-values';
import { requirementReadings } from '../../src/semantics/requirement-readings';
import { loadModelText } from '../../src/text/load';

const read = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; private import NumericalFunctions::*; ${body} }`);
  expect((report?.diagnostics ?? []).filter((d) => d.severity === 'error')).toEqual([]);
  const reading = pathValuesNested(model!);
  // As the rows are before what the account flags is withheld.
  return { reading, rows: obligationsOf(reading, {}, true) };
};
type Without = (r: Obligation) => boolean;
/** The flags of `body`, short: the rule, what is asked, the place and what the statement says. `without`: rows to leave out. */
async function flagged(body: string, without: Without = () => false): Promise<string[]> {
  const { reading, rows } = await read(body);
  const say = (f: Flag): string => {
    const x = reading.get(f.statement)!;
    const says = x.attrs.value ?? x.attrs.expression ?? x.eClass;
    return `${f.rule} ${reading.qualifiedName(f.goal).replace('P::', '')} in ${f.place.replace('P::', '')}: ${says}`;
  };
  return accountOf(reading, rows.filter((r) => !without(r))).flags.map(say).sort();
}
const isIn = (place: string): Without => (r) => r.role === 'obligation' && r.element.qualifiedName.endsWith(` in P::${place}`);

describe('a place that says its own, and is not asked (A2)', () => {
  // b is never less than a, 12 in a Boat: lit holds of it. In slow a is 5, and b may be 6.
  const boat = 'part def Boat { attribute a : Real default = 12.0; attribute b : Real; assert constraint { b >= a } constraint lit { b >= 12.0 } }';
  const slow = 'part slow : Boat { attribute :>> a = 5.0; }';
  it('by a value that what is asked does not name', async () => {
    expect(await flagged(`${boat} ${slow}`)).toEqual([]);
    expect(await flagged(`${boat} ${slow}`, isIn('slow'))).toEqual(['A2 Boat::lit in slow: 5']);
  }, 60_000);
  it('through a relation that no row reads: what its words name is looked at', async () => {
    const car = 'part def Car { attribute x : Real default = 6.0; attribute y : Real default = 6.0; attribute z : Real; assert constraint { z >= sum((x, y)) } constraint light { z >= 12.0 } }';
    const low = 'part low : Car { attribute :>> x = 1.0; attribute :>> y = 1.0; }';
    const { reading, rows } = await read(`${car} ${low}`);
    const bare = rows.filter((r) => !isIn('low')(r)).map((r) => (r.source === 'assert' ? { ...r, vars: [], encodable: { reason: 'unread-definition', detail: 'not read' } as const } : r));
    expect(accountOf(reading, bare).flags.filter((f) => f.rule === 'A2').map((f) => f.place)).toEqual(['P::low', 'P::low']);
  }, 60_000);
  it('but not a second one that says the same number, nor one whose value nothing reads', async () => {
    expect(await flagged(`${boat} ${slow} part other : Boat { attribute :>> a = 5.0; }`, isIn('other'))).toEqual([]);
    expect(await flagged(`${boat} ${slow} part other : Boat { attribute :>> a = 6.0; }`, isIn('other'))).toEqual(['A2 Boat::lit in other: 6']);
    expect(await flagged(`${boat} part plain : Boat { attribute c : Real = b + 1.0; }`)).toEqual([]);
  }, 60_000);
  it('a part of it, by an interface, with the port of the special', async () => {
    const wired = `port def S { attribute v : Real; } interface def W { end a : S; end b : S; assert constraint { a.v == b.v } }
      part def Hull { port o : S { attribute :>> v default = 9.0; } port i : S; interface w : W connect o to i; constraint lit { i.v >= 9.0 } }
      part def Fast :> Hull { port :>> o { attribute :>> v = 4.0; } }`;
    expect(await flagged(wired)).toEqual([]);
    expect(await flagged(wired, isIn('Fast'))).toEqual(['A2 Hull::lit in Fast: 4']);
  }, 60_000);
});

describe('a row that reads something else (A3)', () => {
  it('the limit of the requirement, where the satisfy gives another: it is asked there with that one', async () => {
    const body = 'part def V { attribute m : Real default = 5.0; } requirement def R { subject v : V; attribute lim : Real default = 10.0; require constraint { v.m <= lim } } requirement r : R; part p : V { attribute :>> m = 7.0; }';
    expect(await flagged(`${body} satisfy r by p;`)).toEqual([]);
    expect(await flagged(`${body} satisfy r by p { attribute :>> lim = 3.0; }`)).toEqual([]);
    expect((await flagged(`${body} satisfy r by p { attribute :>> lim = 3.0; }`, (r) => r.element.qualifiedName.includes('(satisfy ')))[0]).toMatch(/^A2 R::«ConstraintUsage» in .*: 3$/);
  }, 60_000);
  it('the type of a reference that is given as no plain name', async () => {
    const pump = 'part def Pump { attribute flow : Real default = 1.0; } part left : Pump { attribute :>> flow = 3.0; }';
    expect(await flagged(`${pump} ref part r : Pump = left; constraint k { r.flow == 3.0 }`)).toEqual([]);
    // The assertion is said of the thing itself: its own name for it is no other way to it.
    const inIt = 'attribute top : Real = 6.0; part def E { attribute a : Real default = 1.5; part e : Pump; ref part r : Pump = e; assert constraint { e.flow + top == 5.0 } } part k : E { attribute :>> a = 4.0; part :>> e { attribute :>> flow = 0.5; } }';
    expect(await flagged(`${pump} ${inIt} requirement q { subject x : E = k; require constraint { x.a + top > 8.0 } }`)).toEqual([]);
    // Read as what the brackets hold, it has the number of that; and one whose value is no name at all is read by none.
    expect((await flagged(`${pump} ref part r : Pump = (left); constraint k { r.flow == 3.0 }`)).filter((f) => f.startsWith('A3'))).toEqual([]);
    expect((await flagged(`${pump} part right : Pump; ref part r : Pump = if true ? left else right; constraint k { r.flow == 3.0 }`)).filter((f) => f.startsWith('A3'))).toEqual([]);
  }, 60_000);
  it('a reference that a condition chooses, or that is written in full: what is said of the chosen part is asked for, and of the condition', async () => {
    const boat = (ref: string, inB: string): string => `part def L { attribute v : Real default = 1.0; } part far : L { attribute :>> v = 5.0; }
      part def Boat { attribute amp : Real default = 1.0; part lamp : L { attribute :>> v = 7.0; } part two : L { attribute :>> v = 9.0; } ref part r : L = ${ref}; }
      part b : Boat { attribute g : Real; ${inB} } part asks { constraint k { b.r.v >= 8.0 } }`;
    const says = (text: string): Without => (r) => r.expression === text;
    for (const ref of ['if amp > 2.0 ? lamp else two', 'two as L', 'two ?? lamp', '(two)', 'if amp > 2.0 ? two else two']) {
      // In b it is two, 9: with its row the assertion about two is accounted for, without it is missed. No answer hangs on one about lamp.
      const [two, lamp] = ['two.v <= g', 'lamp.v <= g'];
      expect([ref, await flagged(boat(ref, `assert constraint { ${two} }`)), await flagged(boat(ref, `assert constraint { ${two} }`), says(two))]).toEqual([ref, [], [`A1 asks::k in asks: ${two}`]]);
      expect([ref, await flagged(boat(ref, `assert constraint { ${lamp} }`)), await flagged(boat(ref, `assert constraint { ${lamp} }`), says(lamp))]).toEqual([ref, [], []]);
    }
    // With an amp of 3 it is the other one.
    const three = (text: string): string => boat('if amp > 2.0 ? lamp else two', `attribute :>> amp = 3.0; assert constraint { ${text} }`);
    expect(await flagged(three('lamp.v <= g'), says('lamp.v <= g'))).toEqual(['A1 asks::k in asks: lamp.v <= g']);
    expect(await flagged(three('two.v <= g'), says('two.v <= g'))).toEqual([]);
    // And what else is said of the amp may be what makes it another: no row that the question reaches says it.
    expect(await flagged(three('amp <= 9.0'))).toEqual(['A1 asks::k in asks: amp <= 9.0']);
    expect(await flagged(boat('P::far as L', 'assert constraint { lamp.v <= g }'), says('lamp.v <= g'))).toEqual([]);
  }, 120_000);
  it('one that is not followed has what its own body and its type fix, whichever thing it is', async () => {
    const pump = 'part def Pump { attribute flow : Real default = 1.0; attribute rate : Real = 6.0; } part left : Pump { attribute :>> flow = 3.0; } part right : Pump { attribute :>> flow = 3.0; } attribute n : Real;';
    const asked = (body: string, name: string): string => `${pump} ref part r : Pump = if n > 1.0 ? left else right ${body} constraint k { r.${name} == 3.0 }`;
    // Named here, and asked again: a proof holds whichever thing it is ({@link ../../src/semantics/asked-back}).
    for (const text of [asked('{ attribute :>> flow = 3.0; }', 'flow'), asked(';', 'rate')]) {
      const { reading, rows } = await read(text);
      const { why, apart } = misreadRows(reading, rows);
      expect([...why.values()]).toEqual([expect.stringContaining('is no name this tool follows')]);
      expect([...apart.values()]).toEqual([expect.objectContaining({ isHeld: true, isOpen: true, rows: [] })]);
    }
    // A default of its type is not what it has: no row reads that.
    const { rows } = await read(asked(';', 'flow'));
    expect(rows.filter((r) => r.role === 'obligation').map((r) => r.encodable)).toEqual([expect.objectContaining({ detail: expect.stringContaining('`r`') })]);
  }, 60_000);
  it('but not a list that is given to a parameter: it is each of what stands in it', async () => {
    const pump = 'part def Pump { attribute flow : Real default = 1.0; } part a : Pump { attribute :>> flow = 3.0; } part b : Pump;';
    const all = 'constraint def Under { in ps : Pump[*]; in top : Real; sum(ps.flow) <= top }';
    expect(await flagged(`${pump} ${all} constraint k : Under { in ps = (a, b); in top = 5.0; }`)).toEqual([]);
  }, 60_000);
  it('what is said of one part alone, by a symbol of every thing of its type', async () => {
    // c of an S has x = y >= 5. Another C may have any z, and so any x.
    const c = 'part def C { attribute y : Real; attribute z : Real; attribute x : Real = z + 1.0; } part def S { part c : C { bind x = y; assert constraint { y >= 5.0 } } }';
    const { reading, rows } = await read(`${c} requirement r { subject o : C; require constraint { o.x >= 4.0 } }`);
    const flags = (of: readonly Obligation[]): string[] => accountOf(reading, of).flags.map((f) => `${f.rule}: ${f.why}`);
    expect(flags(rows)).toEqual([]);
    // The binding as if it were one of every C.
    const ofAll = rows.find((r) => r.role === 'obligation')!.vars[0]!.symbol;
    const ofEvery = rows.map((r) => (r.source === 'bind' ? { ...r, vars: r.vars.map((v) => (v.path === 'x' ? { ...v, ...(ofAll === undefined ? { symbol: 'P::C::x' } : { symbol: ofAll }) } : v)) } : r));
    expect(flags(ofEvery)).toEqual([expect.stringMatching(/^A3: it rests on .* is said of P::S::c alone$/)]);
    expect(await flagged(`${c} requirement r { subject o : C; require constraint { o.y >= 4.0 } }`)).toEqual([]);
  }, 60_000);
  it('a feature that a special gives another name and another default, where a part gives the first its number', async () => {
    const q = 'part def Q { attribute m : Real default = 1.0; } part def R :> Q { attribute n redefines m default = 2.0; } part v : R { attribute :>> Q::m = 5.0; }';
    expect(await flagged(`${q} constraint k { v.n == 5.0 }`)).toEqual(['A3 k in k: 5']);
  }, 60_000);
  it('two references that are bound, and a part that another one is as well: the reading leaves them out by itself', async () => {
    const w = 'part def W { attribute dia : Real default = 1.0; } part def S { part w : W; ref part r : W = w; } part a : S; part b : S { part :>> w { attribute :>> dia = 5.0; } }';
    expect(await flagged(`${w} bind a.r.dia = b.r.dia; constraint k { a.w.dia == 5.0 }`)).toEqual([]);
    const boat = 'part def Ba { attribute v : Real default = 12.0; } part def Boat { part ba : Ba; part b1 :> ba { attribute :>> v = 10.0; } attribute z : Real; assert constraint { z == ba.v } constraint ten { z == 10.0 } }';
    expect(await flagged(boat)).toEqual([]);
  }, 60_000);
  it('and a part that has one of its own kind in it is followed to an end', async () => {
    const g = 'part def G { attribute m : Real; constraint k { m >= 5.0 } } part def G2 :> G { assert constraint :>> k { m >= 1.0 } }';
    const car = 'part def Car { variation part g : G { variant part a : G2 { attribute :>> m = 2.0; } variant part b : G { attribute :>> m = 7.0; } } } part ca : Car { part :>> g = g::a; } part cb : Car { part :>> g = g::b; }';
    const { reading, rows } = await read(`${g} ${car}`);
    expect(accountOf(reading, rows).unfollowed.length).toBeLessThan(5);
  }, 60_000);
});

describe('a statement no row says, or whose row says nothing of this (A1)', () => {
  const pump = 'part def Pump { attribute flow : Real; assert constraint { flow <= 4.0 } } requirement q { subject p : Pump; require constraint { p.flow >= 6.0 } }';
  it('an assertion with no row, or one with none of its values', async () => {
    const isLimit: Without = (r) => r.source === 'assert';
    expect(await flagged(pump)).toEqual([]);
    expect(await flagged(pump, isLimit)).toEqual(['A1 q::«ConstraintUsage» in q: flow <= 4.0']);
    const { reading, rows } = await read(pump);
    const mute = accountOf(reading, rows.map((r) => (isLimit(r) ? { ...r, vars: [] } : r)));
    expect(mute.flags.map((f) => f.rule)).toEqual(['A1']);
  }, 60_000);
  it('but not one that says it is not read', async () => {
    const { reading, rows } = await read(pump);
    const refused = rows.map((r) => (r.source === 'assert' ? { ...r, encodable: { reason: 'unread-definition', detail: 'not read' } as const } : r));
    expect(accountOf(reading, refused).flags).toEqual([]);
  }, 60_000);
});

describe('a number that is said twice', () => {
  // y.v is one thing: x is 2 by its type and by A1. A row that reads either has read both.
  const v = `part def V { attribute x : Real default = 2.0; } part def A { part v : V; } part def A1 :> A { part :>> v { attribute :>> x = 2.0; } } part def A2 :> A { part :>> v { attribute :>> x = 2.0; } } part def Y :> A2, A1; part y : Y; constraint c { y.v.x <= 2.5 }`;
  const lims = (x: string): string => `part def E { attribute a : Real = 1.0; } attribute def Lims { attribute top : Real default = 5.0; } requirement r { subject e : E; attribute l : Lims { attribute :>> top = ${x}; } require constraint { e.a <= l.top } }`;
  it('is read by a row that reads it once', async () => {
    expect(await flagged(v)).toEqual([]);
    expect(await flagged(lims('5.0'))).toEqual([]);
  }, 60_000);
  it('and another number in its place is not', async () => {
    const isOf = (n: string): Without => (r) => r.source === 'feature-value' && r.expression.includes(n);
    expect(await flagged(lims('6.0'))).toEqual([]);
    expect(await flagged(lims('6.0'), isOf('6'))).not.toEqual([]);
    expect(await flagged(lims('5.0'), isOf('5'))).not.toEqual([]);
  }, 60_000);
  it('asks no second time in a place that gives the number of the default', async () => {
    const boat = 'part def Boat { attribute a : Real default = 12.0; attribute b : Real; assert constraint { b >= a } constraint lit { b >= 12.0 } }';
    expect(await flagged(`${boat} part same : Boat { attribute :>> a = 12.0; }`, isIn('same'))).toEqual([]);
  }, 60_000);
});

describe('a requirement taken out of a set (A4)', () => {
  const tank = 'part def Tank { attribute level : Real; } requirement def G { subject t : Tank; require constraint { t.level <= 4.0 } } requirement r { subject t : Tank; require constraint { t.level >= 6.0 } }';
  const left = async (body: string, out: string): Promise<string[]> => {
    const { reading, rows } = await read(body);
    const contracts = contractsOf(reading);
    const { members, rowsOf } = requirementReadings(reading, contracts, rows);
    return leftOutOfSets(reading, contracts, members.filter((m) => reading.qualifiedName(m.id) !== out), rowsOf).map((f) => `${f.rule} ${reading.qualifiedName(f.goal)}: ${f.place}`);
  };
  it('is said by another one of the set, or missed', async () => {
    expect(await left(`${tank} requirement g : G;`, '')).toEqual([]);
    expect(await left(tank, 'P::G')).toEqual(['A4 P::G: the set of P::Tank']);
    expect(await left(`${tank} part it : Tank; requirement g : G { subject t = it; }`, 'P::G')).toEqual(['A4 P::G: the set of P::Tank']);
  }, 60_000);
});

describe('the statements of a model', () => {
  it('are each of a kind, one for each thing that is said', async () => {
    const { reading } = await read('part def A { attribute x : Real [1] = 5.0; attribute y : Real default = 1.0; assert constraint { x >= y } } part a : A { attribute :>> y = 2.0; bind x = y; } requirement r { subject s : A; require constraint { s.x >= 1.0 } } satisfy r by a { }');
    const count = new Map<string, number>();
    for (const s of statementsOf(reading)) count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
    expect(count.get('unknown')).toBeUndefined();
    expect([count.get('relation'), count.get('value'), count.get('default'), count.get('link'), count.get('multiplicity')]).toEqual([2, 2, 1, 1, 1]);
  }, 60_000);
  it('are not changed by the account', async () => {
    const { reading, rows } = await read('part def A { attribute x : Real default = 5.0; constraint c { x >= 1.0 } } part a : A { attribute :>> x = 0.0; }');
    const before = JSON.stringify([reading.all(), rows.map((r) => r.element.id)]);
    accountOf(reading, rows);
    expect(JSON.stringify([reading.all(), rows.map((r) => r.element.id)])).toBe(before);
  }, 60_000);
});
