/**
 * WHO A REQUIREMENT IS ASKED OF, in one table over `bounds`, `verify` and `consistency`: the part a `satisfy` names, what is of that
 * part, and nobody else; with no `satisfy`, every one of the subject's type.
 *
 * Every answer is worked out by hand from the text of the model. `bounds` is asked with the requirements: an end, `none` where there is
 * no end on that side, `vacuous` where there can be no such thing, `open` where it is not told. `verify` is what it says of each
 * goal, by the part it is asked of. `sets` is the answer for the requirements on a type together, with the values released and at them.
 */
import { describe, expect, it } from 'vitest';
import { attachEvidence, evidenceStatus } from '../../src/api/evidence';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation/validate';

type End = number | 'none' | 'vacuous' | 'open';
type Set = 'consistent' | 'inconsistent' | 'inconclusive';
interface Case {
  says: string;
  model: string;
  bounds: Record<string, [End, End]>;
  /** What is said of each part, `P::r in P::w`, or of any one of the type, `P::r`. */
  verify: Record<string, string>;
  /** By the type of the subject: released, and at the values of the model. */
  sets: Record<string, [Set, Set]>;
}

const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!;
const LIGHT = 'requirement r { subject d : D; require constraint { d.m <= 5.0 } }';
const D = 'part def D { attribute m : Real; }';
const D3 = 'part def D { attribute m : Real default 3.0; }';
const D9 = 'part def D { attribute m : Real default 9.0; }';
const LOW = 'requirement r1 { subject d : D; require constraint { d.m <= 3.0 } }';
const HIGH = 'requirement r2 { subject d : D; require constraint { d.m >= 5.0 } }';
const OPEN: [Set, Set] = ['inconclusive', 'inconclusive'];
const CAN: [Set, Set] = ['consistent', 'consistent'];
const CANNOT: [Set, Set] = ['inconsistent', 'inconsistent'];
const FREE: [End, End] = ['none', 'none'];
const UPTO5: [End, End] = ['none', 5];
const NEVER: [End, End] = ['vacuous', 'vacuous'];

const CASES: readonly Case[] = [
  {
    says: 'the part named, by a requirement of a definition: another of its type is free',
    model: `${D} part w : D; part w2 : D; requirement def R { subject d : D; require constraint { d.m <= 5.0 } } satisfy requirement a0 : R by w;`,
    bounds: { 'w.m': UPTO5, 'w2.m': FREE, 'P::D::m': FREE },
    verify: { 'P::R': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'the part named has a value of its own, and the default of its type and another part break the requirement',
    model: `${D9} part w : D { attribute :>> m = 3.0; } part w2 : D { attribute :>> m = 7.0; } ${LIGHT} satisfy r by w;`,
    bounds: { 'w.m': [3, 3], 'w2.m': [7, 7], 'P::D::m': [9, 9] },
    verify: { 'P::r in P::w': 'proved' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'what is named breaks it, and the default of its type does not',
    model: `${D3} part w : D { attribute :>> m = 9.0; } part w2 : D; ${LIGHT} satisfy r by w;`,
    bounds: { 'w.m': NEVER, 'w2.m': [3, 3] },
    verify: { 'P::r in P::w': 'refuted' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'a special of the part named, and none of another',
    model: `${D} part w : D; part w3 :> w; part w2 : D; ${LIGHT} satisfy r by w;`,
    bounds: { 'w.m, w3.m': UPTO5, 'w2.m': FREE },
    verify: { 'P::r': 'inconclusive', 'P::r in P::w3': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'a part by its path: not its neighbour, nor the same part of another whole, nor that of any',
    model: `${D} part def S { part d : D; part e : D; } part s : S; part t : S; ${LIGHT} satisfy r by s.d;`,
    bounds: { 's.d.m': UPTO5, 's.e.m, t.d.m, P::S::d::m, P::D::m': FREE },
    verify: { 'P::r in P::s::d': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'a definition: each of it, at its own value',
    model: `${D3} part def D2 :> D; part w : D { attribute :>> m = 8.0; } part w2 : D2 { attribute :>> m = 7.0; } ${LIGHT} satisfy r by D2;`,
    bounds: { 'w.m': [8, 8], 'w2.m': NEVER, 'P::D2::m': [3, 3] },
    verify: { 'P::r': 'holds-at-default', 'P::r in P::w2': 'refuted' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'a part of a definition: that part in each',
    model: `${D} part def S { part d : D; part e : D; } part s : S; part w : D; ${LIGHT} satisfy r by S::d;`,
    bounds: { 's.d.m, P::S::d::m': UPTO5, 's.e.m, w.m': FREE },
    verify: { 'P::r in P::s::d': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'said inside a type of its own part',
    model: `${D} ${LIGHT} part def S { part d : D; part e : D; satisfy r by d; } part s : S; part w : D;`,
    bounds: { 's.d.m, P::S::d::m': UPTO5, 's.e.m, w.m': FREE },
    verify: { 'P::r in P::s::d': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'by the part that holds it',
    model: `${D} ${LIGHT} part w : D { satisfy r; } part w2 : D;`,
    bounds: { 'w.m': UPTO5, 'w2.m': FREE },
    verify: { 'P::r': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'by a reference: the part that is given',
    model: `${D3} part w : D { attribute :>> m = 9.0; } part w2 : D { attribute :>> m = 8.0; } part h { ref part x : D = w; } ${LIGHT} satisfy r by h.x;`,
    bounds: { 'w.m': NEVER, 'w2.m': [8, 8] },
    verify: { 'P::r in P::w': 'refuted' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'by a reference of a type, which a usage gives: the part given there',
    model: `${D3} part w : D { attribute :>> m = 9.0; } part w2 : D { attribute :>> m = 8.0; } part def H { ref part x : D; satisfy r by x; } part h : H { ref part :>> x = w; } ${LIGHT}`,
    bounds: { 'w.m': NEVER, 'w2.m': [8, 8] },
    verify: { 'P::r in P::w': 'refuted' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'several: each of them',
    model: `${D9} part w : D { attribute :>> m = 3.0; } part w2 : D { attribute :>> m = 4.0; } part w4 : D; ${LIGHT} satisfy r by w; satisfy r by w2;`,
    bounds: { 'w.m': [3, 3], 'w2.m': [4, 4], 'w4.m': [9, 9] },
    verify: { 'P::r in P::w': 'proved', 'P::r in P::w2': 'proved' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'two that contradict each other, each asked of a part of its own',
    model: `${D} part w : D; part w2 : D; ${LOW} ${HIGH} satisfy r1 by w; satisfy r2 by w2;`,
    bounds: { 'w.m': ['none', 3], 'w2.m': [5, 'none'], 'P::D::m': FREE },
    verify: { 'P::r1': 'inconclusive', 'P::r2': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'the same two, of one part',
    model: `${D} part w : D; part w2 : D; ${LOW} ${HIGH} satisfy r1 by w; satisfy r2 by w;`,
    bounds: { 'w.m': NEVER, 'w2.m': FREE },
    verify: { 'P::r1': 'inconclusive', 'P::r2': 'inconclusive' },
    sets: { 'P::D': CANNOT },
  },
  {
    says: 'one of a part and one of every one: that part has to meet both',
    model: `${D} part w : D; part w2 : D; ${LOW} ${HIGH} satisfy r1 by w;`,
    bounds: { 'w.m': NEVER, 'w2.m, P::D::m': [5, 'none'] },
    verify: { 'P::r1': 'inconclusive', 'P::r2': 'inconclusive' },
    sets: { 'P::D': CANNOT },
  },
  {
    says: 'none said to satisfy it: every one, at its own value',
    model: `${D3} part w : D { attribute :>> m = 7.0; } ${LIGHT}`,
    bounds: { 'w.m': NEVER, 'P::D::m': [3, 3] },
    verify: { 'P::r': 'holds-at-default', 'P::r in P::w': 'refuted' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'a definition that has no requirement of it is asked itself, of every one',
    model: `${D3} part w : D { attribute :>> m = 7.0; } part w2 : D { attribute :>> m = 2.0; } requirement def R { subject d : D; require constraint { d.m <= 5.0 } }`,
    bounds: { 'w.m': NEVER, 'w2.m': [2, 2], 'P::D::m': [3, 3] },
    verify: { 'P::R': 'holds-at-default', 'P::R in P::w': 'refuted', 'P::R in P::w2': 'proved' },
    sets: { 'P::D': ['consistent', 'inconsistent'] },
  },
  {
    says: 'a subject that is given by name, beside one of every one',
    model: `${D9} part w : D { attribute :>> m = 3.0; } requirement def R { subject d : D; require constraint { d.m <= 5.0 } } requirement r : R { subject d = w; } requirement s { subject d : D; require constraint { d.m >= 2.0 } }`,
    bounds: { 'w.m': [3, 3], 'P::D::m': [9, 9] },
    verify: { 'P::R in P::r': 'proved', 'P::s': 'holds-at-default', 'P::s in P::w': 'proved' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'one inside another is asked with it',
    model: `${D9} part w : D { attribute :>> m = 3.0; } requirement q { subject d : D; requirement inner { require constraint { d.m <= 5.0 } } } satisfy q by w;`,
    bounds: { 'w.m': [3, 3], 'P::D::m': [9, 9] },
    verify: { 'P::q::inner in P::w': 'proved', 'P::q': 'inconclusive' },
    sets: { 'P::D': CAN },
  },
  {
    says: 'what is named is not of the type of the subject: not told, and not what the type has',
    model: 'part def Tank { attribute level : Real = 1.0; } part def Pump { attribute level : Real = 9.0; } part pump : Pump; requirement def R { subject t : Tank; require constraint { t.level <= 5.0 } } requirement r : R; satisfy r by pump;',
    bounds: { 'pump.level': ['open', 'open'] },
    verify: { 'P::R in P::pump': 'inconclusive' },
    sets: { 'P::Tank': OPEN },
  },
  {
    says: 'what is named is not there',
    model: `${D3} part w : D; ${LIGHT} satisfy r by nobody;`,
    bounds: { 'w.m': ['open', 'open'] },
    verify: { 'P::r in nobody': 'inconclusive' },
    sets: { 'P::D': OPEN },
  },
];

const endOf = (b: { outcome: string; value: number | null }): End => (b.outcome === 'unbounded' ? 'none' : b.outcome === 'vacuous' ? 'vacuous' : b.outcome === 'inconclusive' ? 'open' : b.value!);
/** One word for what `verify` says: a goal that is not decided is that, whatever the reason. */
const claimOf = (claim: string): string => (['proved', 'refuted', 'holds-at-default'].includes(claim) ? claim : 'inconclusive');

describe('a requirement is asked of the part that is said to satisfy it, by every command alike', () => {
  for (const { says, model: body, bounds, verify, sets } of CASES) {
    it(says, async () => {
      const model = await load(body);
      const ends: Record<string, End[]> = {};
      for (const names of Object.keys(bounds)) for (const measure of names.split(', ')) ends[measure] = (await boundsReport(model, { measure, sense: 'both', withRequirements: true, timeoutMs: 5_000 })).bounds.map(endOf);
      expect(ends).toEqual(Object.fromEntries(Object.entries(bounds).flatMap(([names, e]) => names.split(', ').map((n) => [n, e]))));

      const claims = (await verifyModel(model, { engine: 'smt' })).results.map((r) => [r.requirement!.qualifiedName, claimOf(r.claim)] as const);
      expect(Object.fromEntries(claims)).toEqual(verify);

      const found: Record<string, [string, string]> = {};
      const [released, atValues] = [await consistencyReport(model, {}), await consistencyReport(model, { withValues: true })];
      for (const [i, g] of released.groups.entries()) found[g.subject!.typeQualifiedName!] = [g.outcome, atValues.groups[i]!.outcome];
      expect(found).toEqual(sets);

      // No two of them contradict each other: what is refuted of a part cannot be met, by it or by the set.
      const isRefuted = claims.some(([, claim]) => claim === 'refuted');
      if (isRefuted) expect(Object.values(found).some(([, at]) => at === 'consistent')).toBe(false);
      if (Object.values(ends).some((e) => e.includes('vacuous'))) expect(Object.values(found).every(([, at]) => at === 'consistent')).toBe(false);
      if (Object.values(found).every(([, at]) => at === 'consistent')) expect(Object.values(ends).some((e) => e.includes('vacuous'))).toBe(false);
    }, 60_000);
  }
});

describe('a requirement that says which its subject is, however it says it', () => {
  const D = 'part def D { attribute m : Real; } part w : D; part w2 : D; requirement def R { subject d : D; require constraint { d.m <= 5.0 } }';
  const ends = async (body: string, ...measures: string[]): Promise<End[][]> => {
    const model = await load(body);
    const out: End[][] = [];
    for (const measure of measures) out.push((await boundsReport(model, { measure, sense: 'both', withRequirements: true, timeoutMs: 5_000 })).bounds.map(endOf));
    return out;
  };
  it.each([
    ['with no name', 'requirement a : R { subject = w; }'],
    ['with a name and a type', 'requirement a : R { subject q : D = w; }'],
    ['by an alias', 'alias ww for w; requirement a : R { subject q = ww; }'],
    ['in brackets', 'requirement a : R { subject q = (w); }'],
    ['inside another requirement', 'requirement g { requirement a : R { subject q = w; } }'],
  ])('%s', async (_, text) => {
    expect(await ends(`${D} ${text}`, 'w.m', 'w2.m')).toEqual([UPTO5, FREE]);
  }, 60_000);
  it('with a limit of its own and no type', async () => {
    expect(await ends('part def D { attribute m : Real; } part w : D; part w2 : D; requirement a { subject q = w; require constraint { q.m <= 5.0 } }', 'w.m', 'w2.m')).toEqual([UPTO5, FREE]);
  }, 60_000);
  it('in a type, of a part of it: that part of each', async () => {
    const S = (text: string, given = D): string => `${given} part def H { part d : D; } part def S { part d1 : D; part d2 : D; part h : H; ${text} } part s : S;`;
    expect(await ends(S('requirement a : R { subject q = d1; }'), 's.d1.m', 's.d2.m', 'P::S::d1::m', 'w.m')).toEqual([UPTO5, FREE, UPTO5, FREE]);
    expect(await ends(S('requirement a { subject q = d1; require constraint { q.m <= 5.0 } }', 'part def D { attribute m : Real; }'), 's.d1.m', 's.d2.m')).toEqual([UPTO5, FREE]);
    expect(await ends(S('requirement a : R { subject q = h.d; }'), 's.h.d.m', 's.d2.m')).toEqual([UPTO5, FREE]);
    // Nothing is of the type, so nobody asks it.
    expect(await ends(`${D} part def Y { ref part r : D = w; requirement a : R { subject q = r; } }`, 'w.m')).toEqual([FREE]);
  }, 60_000);
  it('and where an equation gives the value', async () => {
    expect(await ends('part def D { attribute m : Real; attribute n : Real; assert constraint { m == n + 1.0 } } part w : D; requirement a { subject q = w; require constraint { q.m <= 5.0 } }', 'w.m', 'w.n')).toEqual([UPTO5, ['none', 4]]);
  }, 60_000);
});

describe('`check` tells of a `satisfy` by something the requirement is not about', () => {
  const TANK = 'part def Tank { attribute level : Real = 1.0; } part def Pump { attribute level : Real = 9.0; } part pump : Pump; part tank : Tank; requirement r { subject t : Tank; require constraint { t.level <= 5.0 } }';
  const found = async (body: string): Promise<string[]> => validate(await load(body)).filter((d) => d.ruleId === 'satisfy-subject-type').map((d) => `${d.severity}: ${d.message}`);
  it('of another type, by a reference too', async () => {
    expect(await found(`${TANK} satisfy r by pump;`)).toEqual(['warning: `r` is about a `Tank`, and `pump`, which is said to satisfy it, is not declared as one: what it asks of `pump` is not told.']);
    expect(await found(`${TANK} part h { ref part x = pump; } satisfy r by h.x;`)).toHaveLength(1);
    expect(await found(`${TANK} satisfy r by Pump;`)).toHaveLength(1);
  });
  it.each([['tank'], ['Tank'], ['h.x'], ['special'], ['Special'], ['h.own']])('and not by %s', async (by) => {
    expect(await found(`${TANK} part def Special :> Tank; part special : Special; part h { ref part x = tank; part own : Tank; } satisfy r by ${by};`)).toEqual([]);
  });
  // A hazard in words, satisfied by the function that meets it: no command judges it, so nothing is left undecided.
  it('where the requirement asks something that can be judged, by itself, by its definition or by one in it', async () => {
    const WORDS = 'part def Tank; part def Pump; part pump : Pump; requirement def W { doc /* It shall not leak. */ subject t : Tank; }';
    const ASKS = 'require constraint { 1.0 <= 5.0 }';
    expect(await found(`${WORDS} requirement r : W; satisfy r by pump;`)).toEqual([]);
    expect(await found(`${WORDS} requirement r : W { requirement in1 { doc /* Nor drip. */ } } satisfy r by pump;`)).toEqual([]);
    expect(await found(`${WORDS} requirement r : W { ${ASKS} } satisfy r by pump;`)).toHaveLength(1);
    expect(await found(`${WORDS} requirement def V :> W { ${ASKS} } requirement r : V; satisfy r by pump;`)).toHaveLength(1);
    expect(await found(`${WORDS} requirement r : W { requirement in1 { ${ASKS} } } satisfy r by pump;`)).toHaveLength(1);
  });
});

describe('what is asserted is a fact of those that say it', () => {
  const claims = async (body: string): Promise<string[]> => (await verifyModel(await load(body), { engine: 'smt' })).results.filter((r) => r.requirement?.qualifiedName.startsWith('P::q') === true).map((r) => claimOf(r.claim));
  const SETS = async (body: string): Promise<string[]> => (await consistencyReport(await load(body), {})).groups.map((g) => g.outcome);
  const SAYS = 'requirement r { subject d : D; assert constraint { d.m <= 5.0 } }';
  const ASKS = 'requirement q { subject d : D; require constraint { d.m <= 6.0 } }';
  it('by a requirement, of what that is asked of', async () => {
    expect(await claims(`${D} part w : D; ${SAYS} satisfy r by w; ${ASKS} satisfy q by w;`)).toEqual(['proved']);
    expect(await claims(`${D} ${SAYS} ${ASKS}`)).toEqual(['proved']);
    for (const by of ['satisfy q by w2;', 'satisfy q by w; satisfy q by w2;', '']) expect([by, await claims(`${D} part w : D; part w2 : D; ${SAYS} satisfy r by w; ${ASKS} ${by}`)]).toEqual([by, ['inconclusive']]);
  }, 60_000);
  it('so that two parts, each with its own, contradict each other in nothing', async () => {
    const BOTH = (by: string): string => `${D} part w : D; part w2 : D; requirement r { subject d : D; assert constraint { d.m <= 5.0 } require constraint { d.m >= 1.0 } } satisfy r by w; requirement q { subject d : D; require constraint { d.m >= 6.0 } } satisfy q by ${by};`;
    expect(await SETS(BOTH('w2'))).toEqual(['consistent']);
    expect(await SETS(BOTH('w'))).toEqual(['inconsistent']);
  }, 60_000);
  it('by a type, where the model has one of it', async () => {
    const M = (used: string): string => `attribute m : Real; part def Used { assert constraint { m <= 5.0 } } ${used} requirement q { require constraint { m <= 6.0 } }`;
    expect(await claims(M('part u : Used;'))).toEqual(['proved']);
    expect(await claims(M('part def A { part u : Used; } part a : A;'))).toEqual(['proved']);
    expect(await claims(M(''))).toEqual(['inconclusive']);
    expect(await claims(M('part u : Used [0..1];'))).toEqual(['inconclusive']);
    const HIGH = `part def D; requirement q { subject d : D; require constraint { m >= 6.0 } }`;
    expect(await SETS(`attribute m : Real; part def Used { assert constraint { m <= 5.0 } } ${HIGH}`)).toEqual(['consistent']);
    expect(await SETS(`attribute m : Real; part def Used { assert constraint { m <= 5.0 } } part u : Used; ${HIGH}`)).toEqual(['inconsistent']);
  }, 60_000);
});

describe('a set of requirements that is asked of several', () => {
  // b is no A, so it is not told who r is asked of. The set was "consistent" by q alone, and r was not named at all.
  it('names a requirement that is said to be satisfied by something it is not about, and is open where that states a relation', async () => {
    const said = async (r: string, q: string) => {
      const m = await load(`part def A { attribute x : Real; } part def B; part a : A; part b : B; requirement r { subject s : A; ${r} } requirement q { subject s : A; ${q} } satisfy r by b;`);
      const both = [];
      for (const withValues of [false, true]) both.push((await consistencyReport(m, { withValues })).groups.map((g) => [g.outcome, g.requirements.map((x) => x.declaredName), g.noFormalClause]));
      expect(both[1]).toEqual(both[0]);
      return both[0];
    };
    expect(await said('require constraint { s.x <= 5.0 }', 'require constraint { s.x >= 7.0 }')).toEqual([['inconclusive', ['r', 'q'], 0]]);
    expect(await said('doc /* words */', 'require constraint { s.x >= 7.0 }')).toEqual([['consistent', ['r', 'q'], 1]]);
    // What nobody could meet is so whatever r asks.
    expect(await said('require constraint { s.x <= 5.0 }', 'require constraint { s.x >= 7.0 } require constraint { s.x <= 6.0 }')).toEqual([['inconsistent', ['r', 'q'], 0]]);
  }, 60_000);

  // It gave the numbers of what is asked of any D, with a v of p's that p's own requirement forbids.
  it('is met by a design in which each has its own numbers', async () => {
    const m = await load(`${D} part p : D; part q : D; requirement r1 { subject d : D; require constraint { d.m <= 4.5 } } requirement r2 { subject d : D; require constraint { d.m >= 1.0 } } requirement r3 { subject d : D; require constraint { d.m >= 2.0 } } satisfy r2 by p; satisfy r3 by q;`);
    for (const withValues of [false, true]) {
      const [group] = (await consistencyReport(m, { withValues })).groups;
      expect(group!.outcome).toBe('consistent');
      const of = (name: string): number[] => group!.witness.filter((w) => w.symbol === `${name}::m`).map((w) => Number(w.value));
      expect(of('P::p').map((v) => v >= 1 && v <= 4.5)).toEqual([true]);
      expect(of('P::q').map((v) => v >= 2 && v <= 4.5)).toEqual([true]);
    }
  }, 60_000);

  // It was undecided as soon as one of them says what it asks in words alone, since that one is asked of others than the rest.
  const WORDS = 'requirement tell { doc /* It is light. */ subject d : D; }';
  it.each([
    ['of any D', `${LIGHT} satisfy r by p; ${WORDS}`, 'consistent', 1],
    ['of another part', `${LIGHT} satisfy r by p; ${WORDS} satisfy tell by q;`, 'consistent', 1],
    ['beside one that cannot be met', `requirement r { subject d : D; require constraint { d.m < d.m } } satisfy r by p; ${WORDS}`, 'inconsistent', 1],
    ['and no other asks anything else', `${WORDS} satisfy tell by p; requirement say { doc /* So is this. */ subject d : D; }`, 'inconclusive', 2],
    ['beside one that is not read', `${LIGHT} satisfy r by p; requirement tell { subject d : D; require constraint { d.nowhere <= 1.0 } }`, 'inconclusive', 0],
  ])('leaves out one that is in words alone: %s', async (_name, says, outcome, inWords) => {
    const m = await load(`${D} part p : D; part q : D; ${says}`);
    for (const withValues of [false, true]) {
      const [group] = (await consistencyReport(m, { withValues })).groups;
      expect([group!.outcome, group!.noFormalClause, group!.requirements.length]).toEqual([outcome, inWords, 2]);
      if (outcome === 'consistent') expect(group!.detail).toContain('1 requirement(s) state no relation at all and were not part of the question');
    }
  }, 60_000);
});

describe('what is asked of two parts that a relation joins', () => {
  const C = (says: string): string => `part def C { attribute y : Real; } requirement p1 { subject x : C; require constraint { x.y > 2.0 } } requirement p2 { subject x : C; require constraint { x.y <= 2.0 } } ${says}`;
  const S = (joins: string): string => `part def S { part c : C; part d : C; ${joins} }`;
  const SAME = 'assert constraint { c.y == d.y }';
  it.each([
    // Each can be met by itself, and no S has both: it was "consistent", with a c of 3 beside a d of 0.
    ['parts of a type', C(`${S(SAME)} part s : S; satisfy p1 by S::c; satisfy p2 by S::d;`), 'inconsistent'],
    ['parts of a package', C(`part c : C; part d : C; ${SAME} satisfy p1 by c; satisfy p2 by d;`), 'inconsistent'],
    ['parts of a part', C(`${S('bind c.y = d.y;')} part s : S; satisfy p1 by s.c; satisfy p2 by s.d;`), 'inconsistent'],
    ['one of each S, and one of a certain S', C(`${S(SAME)} part s : S; satisfy p1 by S::c; satisfy p2 by s.d;`), 'inconsistent'],
    ['by a requirement on every C as well', C(`${S(SAME)} part s : S; requirement p0 { subject x : C; require constraint { x.y >= 0.0 } } satisfy p1 by s.c; satisfy p2 by s.d;`), 'inconsistent'],
    ['one that leaves room', C(`${S('assert constraint { c.y == d.y + 1.0 }')} part s : S; satisfy p1 by s.c; satisfy p2 by s.d;`), 'consistent'],
    ['none, as they are of two S', C(`${S(SAME)} part s : S; part t : S; satisfy p1 by s.c; satisfy p2 by t.d;`), 'consistent'],
    // Of a d of more than 2, as c has it by p1, p3 asks nothing.
    ['one by which one of them never applies', C(`${S(SAME)} part s : S; requirement p3 { subject x : C; assume constraint { x.y <= 1.0 } require constraint { x.y >= 0.0 } } satisfy p1 by s.c; satisfy p2 by t; part t : C; satisfy p3 by s.d;`), 'inconclusive'],
  ])('%s', async (_name, says, outcome) => {
    for (const withValues of [false, true]) {
      const [group] = (await consistencyReport(await load(says), { withValues })).groups;
      expect(group!.outcome).toBe(outcome);
      if (outcome !== 'consistent') continue;
      const y = (name: string): number => Number(group!.witness.find((w) => w.symbol === `P::${name}::y`)!.value);
      const [c, d] = says.includes('t.d') ? [y('s::c'), y('t::d')] : [y('s::c'), y('s::d')];
      expect([c > 2, d <= 2, says.includes('t.d') || c === d + 1]).toEqual([true, true, true]);
    }
  }, 60_000);
});

describe('what is asked of every one of a type, where more is said of its parts', () => {
  // With the values released it was asked of any one C alone, and so it was "consistent" where no S can be built.
  const C = (says: string): string => `part def C { attribute y : Real; } ${says} requirement p0 { subject x : C; require constraint { (x.y >= 0.5) and (x.y <= 1.0) } }`;
  const S = (joins: string, d = 'part d : C;'): string => `part def S { part c : C; ${d} ${joins} } part s : S;`;
  const ONE = 'assert constraint { c.y == d.y + 1.0 }';
  it.each([
    ['an assertion joins two', C(S(ONE)), 'inconsistent', 'inconsistent'],
    ['in a type nothing is of', C(`part def S { part c : C; part d : C; ${ONE} }`), 'inconsistent', 'inconsistent'],
    ['in a package', C(`part c : C; part d : C; ${ONE}`), 'inconsistent', 'inconsistent'],
    ['one is of a special', C(`part def D :> C; ${S(ONE, 'part d : D;')}`), 'inconsistent', 'inconsistent'],
    ['one is named by a reference', C(`part b : C; ${S('ref part r : C = b; assert constraint { r.y == d.y + 1.0 }')}`), 'inconsistent', 'inconsistent'],
    ['one has its value by another name', C(S('assert constraint { e.z == d.y + 1.0 } part e : C { attribute z :>> y; }')), 'inconsistent', 'inconsistent'],
    ['two assertions join them', C(S('attribute m : Real; assert constraint { c.y == m + 0.5 } assert constraint { m == d.y + 0.5 }')), 'inconsistent', 'inconsistent'],
    ['one says more of itself', C(S('', 'part d : C { assert constraint { y >= 3.0 } }')), 'inconsistent', 'inconsistent'],
    ['the assertion leaves room', C(S('assert constraint { c.y == d.y + 0.2 }')), 'consistent', 'consistent'],
    ['a binding joins two', C(S('bind c.y = d.y;')), 'consistent', 'consistent'],
    // A number is a value of the design, and released with the others.
    ['by a number of the design', C(S('attribute k : Real = 1.0; assert constraint { c.y == d.y + k }')), 'consistent', 'inconsistent'],
    ['one has a number', C(S('', 'part d : C { attribute :>> y = 5.0; }')), 'consistent', 'inconsistent'],
    // There need be no d, and then there is no fault.
    ['one that there need not be', C(S(ONE, 'part d : C [0..1];')), 'inconclusive', 'inconclusive'],
    ['what joins them is not read', C(S('assert constraint { c.y == d.y.foo(3) }')), 'inconclusive', 'inconclusive'],
  ])('%s', async (_name, says, released, atValues) => {
    const model = await load(says);
    for (const [withValues, outcome] of [[false, released], [true, atValues]] as const) {
      const [group] = (await consistencyReport(model, { withValues })).groups;
      expect(group!.outcome, `with values: ${withValues}`).toBe(outcome);
      if (says.includes('[0..1]')) expect(group!.detail).toContain('`P::S::d` does not meet what is asked of it, and there need not be one');
    }
  }, 60_000);
});

describe('what is so of every one of a type is so of a part of it that is not read', () => {
  // `satisfy … by s.c` is about the c of s, which something in S0 is a kind of: it is not read what s says of it.
  const S0 = (c: string, inC = ''): string => `part def C { attribute y : Real; ${c} } part def S0 { part c : C; ref part r : C :> c; } part s : S0 { part :>> c { attribute n : Real = 1.0; ${inC} } }`;
  const LOW = 'requirement low { subject o : C; require constraint { o.y <= 1.0 } } satisfy low by s.c;';
  const FAR = 'requirement far { subject o : C; require constraint { o.y == 2.5 } } satisfy far by s.c;';
  // And which one `(a, b)#(1)` is, neither.
  const ONE_OF = (c: string, inC = ''): string => `part def C { attribute y : Real; ${c} } part a : C { ${inC} } part b : C { ${inC} } part def S0 { ref part c : C = (a, b)#(1); } part s : S0;`;
  const words = async (says: string): Promise<string[]> => [...new Set((await verifyModel(await load(says), { engine: 'smt' })).results.map((r) => r.claim))];
  it('a proof, and that none can meet what is asked', async () => {
    const zero = S0('assert constraint { y == 0.0 }');
    expect(await words(`${ONE_OF('assert constraint { y == 0.0 }')} ${LOW}`)).toEqual(['proved']);
    expect(await words(`${ONE_OF('assert constraint { y == 0.0 }')} ${FAR}`)).toEqual(['inconclusive']);
    for (const withValues of [false, true]) {
      const [group] = (await consistencyReport(await load(`${zero} ${LOW} ${FAR}`), { withValues })).groups;
      expect(group!.outcome).toBe('inconsistent');
      if (withValues) expect(group!.detail).toContain('no `C` at all meets it');
    }
  }, 60_000);
  it.each([
    ['its default, which the part replaces', ['', 'attribute :>> y = 5.0;']],
    ['an assertion that the part replaces', ['assert constraint lim { y == 0.0 }', 'assert constraint :>> lim { y <= 9.0 }']],
    // An X is no C, and what is asked of it is not told.
    ['what a C is, where the part is none', ['assert constraint { y == 0.0 }', '', 'part def X { attribute y : Real; } part x : X;']],
  ] as const)('but not by %s', async (_name, [ofC, inC, x]) => {
    const all = (says: string): string => (_name.startsWith('its default') ? says.replace('y : Real;', 'y : Real default = 0.0;') : says);
    const [low, far] = [LOW, FAR].map((q) => (x === undefined ? q : q.replace(/by s\.c/, 'by x')));
    for (const of of [S0, ONE_OF]) {
      const says = `${all(of(ofC, inC))} ${x ?? ''}`;
      expect(await words(`${says} ${low}`)).not.toContain('proved');
      expect((await consistencyReport(await load(`${says} ${far}`), { withValues: true })).groups.map((g) => g.outcome)).not.toContain('inconsistent');
    }
  }, 60_000);

  // Several types are asked in one run, here T, which is open for `odd`, and U. `far` is on every G and is said of the u alone: asked of a T
  // as well, no T would meet it.
  it('and what is asked of a part of one type is not asked of another type', async () => {
    const says = `part def G { attribute y : Real; } part def T :> G { assert constraint { y <= 1.0 } } part def U :> G { assert constraint { y >= 5.0 } }
      part def S0 { part t : T; part u : U; ref part t2 : T :> t; ref part u2 : U :> u; } part s : S0 { part :>> t { attribute n : Real = 1.0; } part :>> u { attribute n : Real = 1.0; } }
      requirement far { subject o : G; require constraint { o.y >= 3.0 } } satisfy far by s.u;
      requirement two { subject o : T; require constraint { o.y <= 2.0 } } satisfy two by s.t;
      requirement low { subject o : U; require constraint { o.y <= 2.0 } } satisfy low by s.u;
      requirement odd { subject o : T; require constraint { o.nowhere <= 1.0 } } satisfy odd by s.t;`;
    // What s says of its u beside `u2` is not read, so whether there is such an s is not known.
    for (const withValues of [false, true]) {
      const { groups } = await consistencyReport(await load(says), { withValues });
      expect(Object.fromEntries(groups.map((g) => [g.subject!.typeQualifiedName, g.outcome]))).toEqual({ 'P::G': 'inconclusive', 'P::T': 'inconclusive', 'P::U': 'inconsistent' });
    }
  }, 60_000);

  // Each undecided set was asked again in a run of its own over the whole model: of so many types, that many runs.
  it('in as many runs however many types there are', async () => {
    const more = async (n: number): Promise<number> => {
      const one = (i: number): string => `part def C${i} { attribute y : Real; assert constraint { y >= 0.0 } } part def A${i} { part c : C${i}; ref part r : C${i} :> c; } part a${i} : A${i} { part :>> c { attribute n : Real = 1.0; } }
        requirement q${i} { subject o : C${i}; require constraint { o.y <= 1.0 } } satisfy q${i} by a${i}.c;`;
      const { groups, checks } = await consistencyReport(await load(Array.from({ length: n }, (_, i) => one(i)).join(' ')), { withValues: true });
      expect(groups.map((g) => g.outcome)).toEqual(Array.from({ length: n }, () => 'inconclusive'));
      return checks;
    };
    const [two, six] = [await more(2), await more(6)];
    // One check of each type, and no run more.
    expect(six - two).toBe(4);
  }, 60_000);
});

describe('what is not read of a requirement is not left out where it is asked of a part', () => {
  const F = 'part def F { attribute a : Real; attribute b : Real; } part p : F; part q : F;';
  const UNREAD = 'constraint { e.a.foo(3) == e.b }';
  const TWO = `require constraint { e.a >= 5.5 } require ${UNREAD}`;
  it.each([
    ['beside one asked of every one', `requirement r { subject e : F; ${TWO} } satisfy r by p; requirement s { subject e : F; require constraint { e.b <= 9.0 } }`],
    // Without what it assumes it would be asked where the text does not ask it, and contradict what every one is asked.
    ['as what is assumed', `requirement r { subject e : F; assume ${UNREAD} require constraint { e.a >= 5.5 } } satisfy r by p; requirement s { subject e : F; require constraint { e.a <= 1.0 } }`],
    ['by its definition', `requirement def R { subject e : F; ${TWO} } requirement r : R; satisfy r by p; requirement s { subject e : F; require constraint { e.b <= 9.0 } } satisfy s by q;`],
    ['by the definition of one about a named part', `requirement def R { subject e : F; ${TWO} } requirement r : R { subject e = p; } requirement s { subject e : F; require constraint { e.b <= 9.0 } } satisfy s by q;`],
  ])('%s', async (_name, says) => {
    for (const withValues of [false, true]) {
      const [group] = (await consistencyReport(await load(`${F} ${says}`), { withValues })).groups;
      expect(group!.outcome).toBe('inconclusive');
      expect(group!.refused.map((r) => r.expression)).toContain('e.a.foo(3) == e.b');
    }
  }, 60_000);
});

describe('at the values of the model, a part there may be none of', () => {
  const O = (says: string): string => `part def O { attribute z : Real; } ${says} requirement r { subject o : O; require constraint { o.z <= 4.0 } }`;
  const NINE = '{ attribute :>> z = 9.0; }';
  it.each([
    // A design without it, or with the other variant, meets r. It was "no design point satisfies" them.
    ['is optional', O(`part def C { part opt : O [0..1] ${NINE} } part c : C;`), 'inconclusive', 'P::C::opt'],
    ['is in one that is optional', O(`part def C { part box [0..1] { part in1 : O ${NINE} } } part c : C;`), 'inconclusive', 'P::C::box::in1'],
    ['is of a type of which there is only one that is optional', O(`part def C { part in1 : O ${NINE} } part def T { part c : C [0..1]; } part t : T;`), 'inconclusive', 'P::C::in1'],
    ['is a variant', O(`variation part def V :> O { variant part a : O ${NINE} variant part b : O { attribute :>> z = 1.0; } } part def C { part v : V; } part c : C;`), 'inconclusive', 'P::V::a'],
    ['has to be there', O(`part def C { part opt : O ${NINE} } part c : C;`), 'inconsistent', 'P::c::opt'],
    ['is optional, beside one that has to be there and breaks it too', O(`part def C { part opt : O [0..1] ${NINE} part p : O { attribute :>> z = 8.0; } } part c : C;`), 'inconsistent', 'P::c::p'],
    ['is of a type of which one has to be there', O(`part def C { part in1 : O ${NINE} } part def T { part c : C [0..1]; part d : C; } part t : T;`), 'inconsistent', 'P::t::d::in1'],
    ['is optional and meets it', O('part def C { part opt : O [0..1] { attribute :>> z = 3.0; } } part c : C;'), 'consistent', undefined],
  ])('%s', async (_name, says, outcome, named) => {
    const [group] = (await consistencyReport(await load(says), { withValues: true })).groups;
    expect(group!.outcome).toBe(outcome);
    if (outcome === 'inconclusive') expect(group!.detail).toContain(`\`${named}\` does not meet what is asked of it, and there need not be one`);
    if (outcome === 'inconsistent') expect(group!.core.map((c) => c.qualifiedName)).toContain(`P::r::«ConstraintUsage» in ${named}`);
  }, 60_000);
});

describe('a requirement that never applies to one of those it is asked of', () => {
  const E = (ofP: string, says: string): string => `part def E { attribute a : Real; attribute b : Real; } part p : E { ${ofP} } ${says}`;
  const LOW = 'assert constraint { b <= 4.5 }';
  const r2 = (what = 'e.a <= 2.5'): string => `requirement r2 { subject e : E; require constraint { ${what} } } satisfy r2 by p;`;
  const R7 = 'requirement r7 { subject e : E; assume constraint { e.b >= 6.0 } require constraint { e.a <= 9.0 } }';
  it.each([
    // It applies to another E, and p meets what is asked of it: p5 said so, and it was undecided.
    ['applies, where it does to another', E(LOW, `${r2()} ${R7}`), 'consistent', 'P::p'],
    ['applies, where of two each has one that does', E(LOW, `part q : E { assert constraint { b >= 7.0 } } requirement r1 { subject e : E; assume constraint { e.b <= 5.0 } require constraint { e.a <= 9.0 } } ${R7} satisfy r1 by p; satisfy r1 by q; satisfy r7 by p; satisfy r7 by q;`), 'consistent'],
    ['does not apply, where that is all it is asked of', E(LOW, `${R7} satisfy r7 by p;`), 'inconclusive'],
    // The set is asked again and not only told otherwise: a clause of p's that is not read may exclude the design.
    ['applies, and what is not read of p is still in doubt', E(LOW, `${r2('e.a.foo(3) == e.b')} ${R7}`), 'inconclusive'],
    ['applies, and p cannot meet another', E(`${LOW} assert constraint { a >= 3.0 }`, `${r2()} ${R7}`), 'inconsistent'],
  ])('%s', async (_name, body, outcome, who?: string) => {
    const { groups } = await consistencyReport(await load(body));
    expect(groups.map((g) => g.outcome)).toEqual([outcome]);
    if (who !== undefined) expect(groups[0]!.detail).toMatch(new RegExp(`[^.]\\. P::r7 \\(assume \`e\\.b >= 6\\.0\`\\) never applies to \`${who}\`, and to another it is asked of it does\\.$`));
  }, 60_000);
});

describe('the evidence a run writes', () => {
  // The record of the part that is of another type was refused: it was "produced against a different file", and the requirement was `pass`.
  it('is taken back by the model it was written of, and what is not told of one part is not told', async () => {
    const m = await load('part def Tank { attribute level : Real = 1.0; } part def Pump { attribute level : Real = 9.0; } part pump : Pump; part tank : Tank; requirement r { subject t : Tank; require constraint { t.level <= 5.0 } } satisfy r by pump; satisfy r by tank;');
    const { records } = await verifyModel(m, { engine: 'smt' });
    expect(attachEvidence(m, records)).toMatchObject({ attached: 2, skipped: [] });
    expect(attachEvidence(m, records)).toMatchObject({ attached: 0, unchanged: 2 });
    expect(evidenceStatus(m).rows.map((r) => [r.qualifiedName, r.verdict])).toEqual([['P::r', 'inconclusive']]);
  });
});
