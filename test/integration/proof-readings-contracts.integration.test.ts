/**
 * What a proof reads of a requirement: by whom it is satisfied, what it assumes, whose its subject is. And what a refinement, a
 * fault tree and a composition read of a promise: the part it is of, the type it is written in, and the promises beside it.
 */
import { describe, expect, it } from 'vitest';
import { scopedStaleness } from '../../src/api/evidence';
import { composeReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import { askAllApplied, askAllInstances, askInstances, commandLine } from '../support/one-reading';
import { apart, inTexts, modelOf } from '../support/together';

const H = 'part def H { attribute x : Real default = 3.0; }';
const R = 'requirement r { subject s : H; require constraint { s.x <= 4.0 } }';

/** `satisfy r;` with no `by`: "the satisfying feature is considered to be given by the containing definition or usage" (§7.21.4). */
describe('a satisfy without `by`', () => {
  // Each beside the text it stands for.
  const HELD: [string, string, string][] = [
    ['in a part that breaks it', `part h : H { attribute :>> x = 7.0; satisfy r; }`, `part h : H { attribute :>> x = 7.0; satisfy r by h; }`],
    ['in a part that keeps it', `part h : H { attribute :>> x = 2.0; satisfy r; }`, `part h : H { attribute :>> x = 2.0; satisfy r by h; }`],
    ['in a part of a part', `part w { part h : H { attribute :>> x = 7.0; satisfy r; } }`, `part w { part h : H { attribute :>> x = 7.0; } satisfy r by h; }`],
    ['beside a part of its own name', `part h : H { attribute :>> x = 7.0; satisfy r; part h : H; }`, `part h : H { attribute :>> x = 7.0; part h : H; } satisfy r by h;`],
    ['of a requirement declared there', `part h : H { attribute :>> x = 7.0; satisfy requirement q : D; }`, `part h : H { attribute :>> x = 7.0; satisfy requirement q : D by h; }`],
    ['in a definition, by each of its parts', `part def K :> H { satisfy r; } part a : K; part b : K { attribute :>> x = 9.0; }`, `part def K :> H; part a : K; part b : K { attribute :>> x = 9.0; } satisfy r by K;`],
    ['in a definition and in its part', `part def K :> H { satisfy r; } part b : K { attribute :>> x = 9.0; satisfy r; }`, `part def K :> H; part b : K { attribute :>> x = 9.0; } satisfy r by b; satisfy r by K;`],
    ['in a part one subsets', `part h : H { satisfy r; } part h2 :> h { attribute :>> x = 9.0; }`, `part h : H; part h2 :> h { attribute :>> x = 9.0; } satisfy r by h; satisfy r by h2;`],
    ['in a part one subsets, which has its value', `part h : H { attribute :>> x = 9.0; satisfy r; } part h2 :> h;`, `part h : H { attribute :>> x = 9.0; } part h2 :> h; satisfy r by h; satisfy r by h2;`],
    ['in a part that is none the requirement is of', `part def Z { part h : H; satisfy r; }`, `part def Z { part h : H; } satisfy r by Z;`],
    ['in a package', `satisfy r; part h : H { attribute :>> x = 7.0; }`, `part h : H { attribute :>> x = 7.0; }`],
  ];
  const beside = `${H} ${R} requirement def D { subject s : H; require constraint { s.x <= 4.0 } }`;
  // The value of a part that is one of another's leaves every proof of its text open: a text of its own, or none of the others says anything.
  const OPEN = 'in a part one subsets';
  const bodies = HELD.filter(([name]) => name !== OPEN).flatMap(([, without, by]) => [`${beside} ${without}`, `${beside} ${by}`]);
  const shared = inTexts(bodies, (some) => askAllInstances(some.map((body) => [body, body])));
  const applied = inTexts(bodies, askAllApplied);
  const instances = async (body: string) => (bodies.includes(body) ? shared(body) : askInstances(body, body));
  const checks = async (body: string) => (bodies.includes(body) ? applied(body) : (await askAllApplied([body]))[0]!);
  it.each(HELD)('is by what holds it: %s', async (name, without, by) => {
    const sorted = async (body: string) => Object.fromEntries(Object.entries(await instances(`${beside} ${body}`)).map(([k, v]) => [k, [...v].map(String).sort()]));
    const got = await sorted(without);
    expect(got).toEqual(await sorted(by));
    expect(got.claims!.some((c) => / (proved|holds-at-default|refuted)$/.test(c)), 'a definite claim').toBe(name !== OPEN);
    expect([...(await checks(`${beside} ${without}`)).check!].sort()).toEqual([...(await checks(`${beside} ${by}`)).check!].sort());
  }, 60_000);

  it('is no proof at the type’s own value', async () => {
    const got = await askInstances(`${H} ${R} part h : H { attribute :>> x = 7.0; satisfy r; }`, `${H} ${R} part h : H { attribute :>> x = 2.0; satisfy r; }`);
    expect(got.claims).toEqual(['P::r in P::h refuted']);
    expect(got.after[0], 'an edit of the part leaves no evidence of it standing').toBe(true);
  }, 60_000);
});

/** The claims of the engines on each requirement read, by its name: `vacuous`, `proved`, `refuted`, or none. */
const claimsIn = async (bodies: readonly string[]): Promise<Record<string, string[]>[]> => {
  const texts = await apart(bodies);
  const all = texts.map((): Record<string, string[]> => ({}));
  for (const engine of ['smt', 'literal'] as const) {
    for (const r of (await verifyModel(texts[0]!.model, { engine })).results) {
      const claim = r.claim.startsWith('holds-at-') ? 'proved' : r.claim;
      const i = texts.length === 1 ? 0 : texts.findIndex((t) => t.owns(r.requirement?.qualifiedName));
      if (i < 0) throw new Error(`of no package: ${r.expression}`);
      (all[i]![`${texts[i]!.asP(r.requirement?.qualifiedName ?? '').replaceAll('P::', '')}: ${r.expression}`] ??= []).push(claim);
    }
  }
  return all;
};
const claimsOf = async (body: string): Promise<Record<string, string[]>> => (await claimsIn([body]))[0]!;
const claiming = (bodies: readonly string[]): ((body: string) => Promise<Record<string, string[]>>) => inTexts(bodies, claimsIn);

/** What a requirement asks, it asks where every assumption of it holds: its own, and those it inherits (SysML v2 §7.21.2). */
describe('an assumption a requirement inherits', () => {
  const H3 = 'part def H { attribute x : Real default = 3.0; } part def H7 :> H { attribute :>> x default = 7.0; }';
  const ONE = 'part def H { attribute x : Real default = 3.0; }';
  const A = 'requirement def A { subject s : H; assume constraint { s.x > 5.0 } }';
  const both = (claim: string): string[] => [claim, claim];
  const INHERITED: [string, string, Record<string, string[]>][] = [
    ['by a definition', `${ONE} ${A} requirement def B :> A { require constraint { s.x > 4.0 } }`, { 'B: s.x > 4.0': both('vacuous') }],
    ['by a usage', `${ONE} ${A} requirement b : A { require constraint { s.x > 4.0 } }`, { 'b: s.x > 4.0': both('vacuous') }],
    ['from further up', `${ONE} ${A} requirement def Z :> A; requirement def B :> Z { require constraint { s.x > 4.0 } }`, { 'B: s.x > 4.0': both('vacuous') }],
    // An H7 is an H, and meets it.
    ['that is false at a default another type of the kind replaces', `${H3} ${A} requirement def B :> A { require constraint { s.x > 4.0 } }`, { 'B: s.x > 4.0': both('inconclusive') }],
    ['that holds', `${H3.replace('3.0', '6.0')} ${A} requirement def B :> A { require constraint { s.x > 6.5 } }`, { 'B: s.x > 6.5': both('refuted') }],
    ['that it redefines', `${H3} ${A.replace('constraint', 'constraint c')} requirement def B :> A { assume constraint :>> c { s.x > 1.0 } require constraint { s.x > 4.0 } }`, { 'B: s.x > 4.0': both('refuted') }],
    ['of another subject, that holds of its own', `${H3} ${A} requirement def B :> A { subject s : H7; require constraint { s.x > 8.0 } }`, { 'B: s.x > 8.0': both('refuted') }],
    ['of a subject under another name', `${H3} ${A} requirement def B :> A { subject t : H7; require constraint { t.x > 8.0 } }`, { 'B: t.x > 8.0': both('refuted') }],
    [
      'at each part that satisfies it',
      `${H3} ${A} requirement def B :> A { require constraint { s.x > 8.0 } } part lo : H; part mid : H7; part hi : H { attribute :>> x = 9.0; } part low : H { attribute :>> x = 2.0; } satisfy B by mid; satisfy B by hi; satisfy B by low;`,
      { 'B in mid: s.x > 8.0': both('refuted'), 'B in hi: s.x > 8.0': both('proved'), 'B in low: s.x > 8.0': both('vacuous') },
    ],
    [
      'and one it adds, for what it inherits',
      `${H3} requirement def A { subject s : H; require constraint { s.x > 8.0 } } requirement def B :> A { assume constraint { s.x > 6.5 } } part low : H { attribute :>> x = 6.0; } part mid : H7; satisfy B by low; satisfy B by mid;`,
      { 'A in low: s.x > 8.0': both('vacuous'), 'A in mid: s.x > 8.0': both('refuted') },
    ],
  ];
  const claims = claiming(INHERITED.map(([, body]) => body));
  it.each(INHERITED)('is one it stands on: %s', async (_, body, want) => {
    expect(await claims(body)).toMatchObject(want);
  }, 60_000);

  it('is one the set is read under', async () => {
    const m = await modelOf(`${H3} requirement def A { subject s : H; assume constraint { s.x > 5.0 } require constraint { s.x > 9.0 } } requirement def B :> A { require constraint { s.x > 4.0 } }`);
    const r = await consistencyReport(m, { withValues: true });
    expect(r.groups.map((g) => g.outcome)).toEqual(['inconclusive']);
    expect(r.groups[0]!.detail).toContain('P::B (assume `s.x > 5.0`)');
  }, 60_000);

  it('and an edit of it leaves no proof of the requirement standing', async () => {
    const text = (limit: string) => `${H3.replace('3.0', '6.0')} ${A.replace('5.0', limit)} requirement def B :> A { require constraint { s.x > 4.0 } }`;
    const run = await verifyModel(await modelOf(text('5.0')), { engine: 'smt' });
    expect(run.results.map((r) => r.claim)).toEqual(['proved']);
    expect(scopedStaleness(run.records[0]!, await modelOf(text('5.5'))).stale).toBe(true);
    expect(scopedStaleness(run.records[0]!, await modelOf(text('5.0'))).stale).toBe(false);
  }, 60_000);
});

/** A relation no gate encodes (`%`, an offset unit) is read at the values, under the assumptions read there. */
describe('a relation the solver is not given', () => {
  const H = 'part def H { attribute i : Integer = 7; attribute j : Integer; attribute x : Real = 3.0; attribute tt : TemperatureValue = 298.15 [K]; }';
  const bodyOf = (assume: string, require: string, more = ''): string => `${H.replace('attribute x', `${more} attribute x`)} requirement r { subject s : H; ${assume === '' ? '' : `assume constraint { ${assume} }`} require constraint { ${require} } }`;
  const ask = (assume: string, require: string, more = '') => claimsOf(bodyOf(assume, require, more));
  const NOT_GIVEN: [string, string, string, string[]][] = [
    ['false under a false assumption', 's.i > 9', 's.i % 7 > 2', ['vacuous', 'vacuous']],
    ['of an offset unit, under a false assumption', 's.x > 5.0', "s.tt < 68 ['°F']", ['vacuous', 'vacuous']],
    ['false under a true assumption', 's.i > 5', 's.i % 7 > 2', ['refuted', 'refuted']],
    ['false with no assumption', '', 's.i % 7 > 2', ['refuted', 'refuted']],
    ['false under an assumption with no value', 's.j > 5', 's.i % 7 > 2', ['inconclusive', 'inconclusive']],
    ['false under an assumption not given either', 's.i % 5 > 2', 's.i % 7 > 2', ['vacuous', 'vacuous']],
    ['under a false assumption not given', 's.i % 7 > 2', 's.i > 9', ['inconclusive', 'vacuous']],
    ['under a true assumption not given', 's.i % 7 < 2', 's.i > 9', ['refuted', 'refuted']],
  ];
  const claims = claiming(NOT_GIVEN.map(([, assume, require]) => bodyOf(assume, require)));
  it.each(NOT_GIVEN)('%s', async (_, assume, require, want) => {
    expect(Object.values(await claims(bodyOf(assume, require)))).toEqual([want]);
  }, 60_000);

  it('refutes under a true assumption not given that the requirement inherits', async () => {
    const r = 'requirement def A { subject s : H; assume constraint { s.i % 7 < 2 } }';
    expect(await claimsOf(`${H} ${r} requirement b : A { require constraint { s.i > 9 } }`)).toEqual({ 'b: s.i > 9': ['refuted', 'refuted'] });
    expect(await claimsOf(`${H} ${r.replace('< 2', '> 2')} requirement b : A { require constraint { s.i > 9 } }`)).toEqual({ 'b: s.i > 9': ['inconclusive', 'vacuous'] });
  }, 60_000);

  it('is refuted by neither engine where the model contradicts itself', async () => {
    expect(Object.values(await ask('', 's.i % 7 > 2', 'assert constraint { i > 8 }'))).toEqual([['inconclusive', 'inconclusive']]);
    expect(Object.values(await ask('', 's.i % 7 > 2', 'assert constraint { i % 2 == 0 }'))).toEqual([['inconclusive', 'inconclusive']]);
  }, 60_000);
});

/** A subject redefines that of the general, by its place and whatever its name. */
describe('a subject under another name', () => {
  const defs = 'part def H { attribute x : Real default = 3.0; } part def H2 :> H { attribute :>> x default = 7.0; } requirement def A { subject s : H; require constraint { s.x <= 4.0 } }';
  const RENAMED: [string, string, Record<string, string>][] = [
    ['of a definition', 'requirement def B :> A { subject t : H2; }', { 'A: s.x <= 4.0': 'proved', 'A in B: t.x <= 4.0': 'refuted' }],
    ['under the same name', 'requirement def B :> A { subject s : H2; }', { 'A: s.x <= 4.0': 'proved', 'A in B: s.x <= 4.0': 'refuted' }],
    // What the definition says is asked through its requirement.
    ['of a usage', 'requirement b : A { subject t : H2; }', { 'A in b: t.x <= 4.0': 'refuted' }],
    ['further down', 'requirement def B :> A { subject t : H2; } requirement def D :> B { subject u : H2 { attribute :>> x = 1.0; } }', { 'A in B: t.x <= 4.0': 'refuted', 'A in D: u.x <= 4.0': 'proved' }],
    ['of what a part satisfies', 'requirement def B :> A { subject t : H2; } part h : H2 { attribute :>> x = 1.0; } satisfy B by h;', { 'A in h: t.x <= 4.0': 'proved' }],
  ];
  const claims = claiming(RENAMED.map(([, body]) => `${defs} ${body}`));
  it.each(RENAMED)('is asked what the general asks: %s', async (_, body, want) => {
    expect(await claims(`${defs} ${body}`)).toMatchObject(Object.fromEntries(Object.entries(want).map(([k, v]) => [k, [v, v]])));
  }, 60_000);
});

/** One set is asked of one subject: what a V must meet a W must, of the one value a W has, and no V must meet what is said of a W. */
describe('the set of a subject', () => {
  const V = 'part def V { attribute y : Real; } part def W :> V;';
  const Q1 = 'requirement def Q1 { subject s : W; require constraint { s.y <= 2.5 } }';
  const R1 = 'requirement def R1 { subject s : V; require constraint { s.y >= 9.5 } }';
  const E = 'part def E { attribute p : Real default 4.0; } part def V { part e1 : E; part e2 : E; }';
  const SETS: [string, string, Record<string, string>][] = [
    ['one inherited value, with none stated', `${V} ${Q1} ${R1}`, { W: 'inconsistent', V: 'consistent' }],
    ['one inherited value, with one stated', `${V.replace('Real', 'Real default 3.0')} ${Q1} ${R1}`, { W: 'inconsistent', V: 'consistent' }],
    ['two steps up', `${V} part def X :> W; ${Q1.replace(': W', ': X')} ${R1}`, { X: 'inconsistent', V: 'consistent' }],
    ['of a part both have', `part def N { attribute y : Real; } part def V { part n : N; } part def W :> V; ${Q1.replace('s.y', 's.n.y')} ${R1.replace('s.y', 's.n.y')}`, { W: 'inconsistent', V: 'consistent' }],
    ['under two names for the subject', `${V} ${Q1} ${R1.replace('subject s', 'subject v').replace('s.y', 'v.y')}`, { W: 'inconsistent', V: 'consistent' }],
    ['of one the special redefines', `${V.replace('W :> V;', 'W :> V { attribute z :>> y; }')} ${Q1.replace('s.y', 's.z')} ${R1}`, { W: 'inconsistent', V: 'consistent' }],
    ['what the type asserts', `${V.replace('Real;', 'Real; assert constraint { y >= 9.5 }')} ${Q1}`, { W: 'inconsistent' }],
    ['what the special asserts', `${V.replace('W :> V;', 'W :> V { assert constraint { y <= 2.5 } }')} ${R1} requirement def Q2 { subject s : W; require constraint { s.y <= 5.0 } }`, { W: 'inconsistent', V: 'consistent' }],
    ['a value the special redefines, and an assert over it', `part def V { attribute x : Real default 6.0; attribute y : Real default 3.0; assert constraint { y < x } } part def W :> V { attribute :>> x = 4.0; } requirement def A { subject v : V; require constraint { v.x > 8.5 } } requirement def B { subject w : W; require constraint { w.y >= 9.5 } }`, { V: 'consistent', W: 'consistent' }],
    ['two parts of one type', `${E} requirement def A { subject s : V; require constraint { s.e1.p <= 3.0 } } requirement def B { subject s : V; require constraint { s.e2.p >= 5.0 } }`, { V: 'consistent' }],
    ['one of two parts, twice', `${E} requirement def A { subject s : V; require constraint { s.e1.p <= 3.0 } } requirement def B { subject s : V; require constraint { s.e1.p >= 5.0 } }`, { V: 'inconsistent' }],
    ['what one special asserts of a released value', `part def H { attribute x : Real default = 2.0; } part def H2 :> H { assert constraint { x >= 1.0 } } requirement r { subject s : H; require constraint { s.x < 1.0 } }`, { H: 'consistent' }],
  ];
  const asking = (bodies: readonly string[], withValues: boolean) => inTexts(bodies, async (some) => {
    const texts = await apart(some);
    const { groups } = await consistencyReport(texts[0]!.model, { withValues });
    return texts.map((t) => Object.fromEntries(groups.filter((g) => t.owns(g.subject?.typeQualifiedName)).map((g) => [g.subject?.typeQualifiedName?.split('::').pop() ?? '', g.outcome])));
  });
  const ask = asking(SETS.map(([, body]) => body), false);
  it.each(SETS)('%s', async (_, body, want) => {
    expect(await ask(body)).toEqual(want);
  }, 60_000);

  const AT_VALUES: [string, string, Record<string, string>][] = [
    // None that has its default does, and W, which has another value, does.
    ['a value the special redefines', `part def V { attribute x : Real default 9.0; } part def W :> V { attribute :>> x = 0.0; } requirement def A { subject s : V; require constraint { s.x <= 8.5 } } requirement def B { subject t : W; require constraint { t.x >= 0.0 } }`, { V: 'inconclusive', W: 'consistent' }],
    // A is asked by B, of a W; of a V nothing is.
    ['a requirement a special of it asks of a special', `part def V { attribute x : Real default = 3.0; } part def W :> V { attribute :>> x default = 7.0; } requirement def A { subject s : V; require constraint { s.x <= 4.0 } } requirement def B :> A { subject t : W; }`, { W: 'inconsistent' }],
  ];
  const askAtValues = asking(AT_VALUES.map(([, body]) => body), true);
  it.each(AT_VALUES)('at the values: %s', async (_, body, want) => {
    expect(await askAtValues(body)).toEqual(want);
  }, 60_000);
});

interface Judged { outcomes: string[]; rows: string[]; tree: string[]; /** Of the contract `Top` alone. */ exit(): Promise<number> }
const judge = async (bodies: readonly string[]): Promise<Judged[]> => {
  const texts = await apart(bodies);
  const { model } = texts[0]!;
  const refined = (await refinementReport(model)).groups;
  const trees = (await faultTreeReport(model)).groups;
  return texts.map((t) => {
    const mine = refined.filter((g) => t.owns(g.system.qualifiedName));
    return {
      outcomes: mine.map((g) => g.outcome),
      rows: mine.map((g) => `${t.asP(g.part?.qualifiedName ?? '').slice(3)} ${g.outcome}`),
      tree: trees.filter((g) => t.owns(g.top.qualifiedName)).map((g) => g.outcome),
      exit: async () => (await refinementReport(model, { elementId: t.idOf('Top') })).exitCode,
    };
  });
};
/** What is refined, and what breaks it, in each of `bodies`. */
const judging = (bodies: readonly string[]): ((body: string) => Promise<Judged>) => inTexts(bodies, judge, 12);
const alone = async (body: string): Promise<Judged> => (await judge([body]))[0]!;
/** The rows of `compose` in each of `bodies`. */
const composing = (bodies: readonly string[]) => inTexts(bodies, async (some) => {
  const texts = await apart(some);
  const rows = (await composeReport(texts[0]!.model)).result?.rows ?? [];
  return texts.map((t) => rows.filter((r) => t.owns(r.contract.qualifiedName)));
}, 12);

/** Does a promise of one part give what the system owes of a value joined to it, and one of the other part of its type not? */
describe('a promise is of the part that makes it', () => {
  const JOINS: [string, string, string?][] = [
    ['bound to it', 'part c : C; part d : C; bind t = c.y;'],
    ['it bound to the system', 'part c : C; part d : C; bind c.y = t;'],
    ['bound through a value between', 'attribute v : Real; part c : C; part d : C; bind v = c.y; bind t = v;'],
    ['carried by a flow', 'part c : C; part d : C; flow from c.y to t;'],
    ['the parts restated', 'part c : C { attribute k : Real = 1.0; } part d : C { attribute k : Real = 2.0; } bind t = c.y;'],
  ];
  const COMPONENTS: [string, string][] = [
    ['a component that asserts an equation of it', 'attribute y : Real; attribute u : Real; assert constraint { y == u * 2.0 }'],
    ['a component that asserts a bound of it', 'attribute y : Real; assert constraint { y >= -9.0 }'],
    ['one that says nothing of it', 'attribute y : Real;'],
    ['one with a value of its own', 'attribute y : Real default = 0.5;'],
  ];
  const body = (system: string, holds: string, part: string): string => `part def C { ${holds} } part def S { attribute t : Real; ${system} } part s : S;
        requirement Top { subject s : S; require constraint { s.t <= 1.0 } } requirement Sub { subject c : C; require constraint { c.y <= -1.0 } } satisfy Top by S; satisfy Sub by S::${part};`;
  const judged = judging(JOINS.flatMap(([, system]) => COMPONENTS.flatMap(([, holds]) => ['c', 'd'].map((part) => body(system, holds, part)))));
  it.each(JOINS.flatMap(([join, system]) => COMPONENTS.map(([component, holds]) => ({ join, system, component, holds }))))('$join, $component', async ({ system, holds }) => {
    const outcome = async (part: string) => {
      const got = await judged(body(system, holds, part));
      return [got.outcomes[0], got.tree[0]];
    };
    expect(await outcome('c')).toEqual(['refined', 'cut-sets']);
    expect(await outcome('d')).toEqual(['not-refined', 'top-event-open']);
  }, 60_000);
});

/** One promise each, `c.y <= -1.0`, of a y with or without a number of its own, which this command asserts nowhere. */
describe('two parts of a type are two', () => {
  const TWO = 'part def S { attribute t : Real; attribute k : Real; part c : C; part d : C; bind t = c.y; bind k = d.y; }';
  const NEST = 'part def B { part c : C; part e : C; } part def S { attribute t : Real; part b : B; bind t = b.c.y; }';
  const CASES: [string, string, string, string, string[], 'refined' | 'not-refined'][] = [
    ['a sum of both, by both', TWO, 's.t + s.k <= -2.0', 'S', ['S::c', 'S::d'], 'refined'],
    ['a sum of both, by one', TWO, 's.t + s.k <= -2.0', 'S', ['S::c'], 'not-refined'],
    ['one no more than the other', TWO, 's.c.y <= s.d.y', 'S', ['S::c', 'S::d'], 'not-refined'],
    ['one no more than the other, promised of the type', TWO, 's.c.y <= s.d.y', 'S', ['C'], 'not-refined'],
    ['read directly', TWO, 's.c.y <= 1.0', 'S', ['S::c'], 'refined'],
    ['read directly, by the other', TWO, 's.c.y <= 1.0', 'S', ['S::d'], 'not-refined'],
    ['further in', NEST, 's.t <= 1.0', 'S', ['B::c'], 'refined'],
    ['further in, by the other', NEST, 's.t <= 1.0', 'S', ['B::e'], 'not-refined'],
    ['of one system and its part', TWO, 's.t <= 1.0', 's', ['s.c'], 'refined'],
    ['of one system and its other part', TWO, 's.t <= 1.0', 's', ['s.d'], 'not-refined'],
    ['of any system, by a part of one', TWO, 's.t <= 1.0', 'S', ['s.c'], 'not-refined'],
  ];
  const VALUES = ['', ' default = 0.5', ' = 0.5'];
  const body = (value: string, [, system, owes, by, parts]: (typeof CASES)[number]): string =>
    `part def C { attribute y : Real${value}; } ${system} part s : S; requirement Top { subject s : S; require constraint { ${owes} } }
        requirement Sub { subject c : C; require constraint { c.y <= -1.0 } } satisfy Top by ${by}; ${parts.map((p) => `satisfy Sub by ${p};`).join(' ')}`;
  const judged = judging(CASES.flatMap((c) => VALUES.map((value) => body(value, c))));
  it.each(CASES)('%s', async (...one) => {
    const right = one[5];
    for (const value of VALUES) {
      const { outcomes: [refined], tree: [tree] } = await judged(body(value, one));
      expect(['inconclusive', right], `y${value}`).toContain(refined);
      expect(['inconclusive', ...(right === 'refined' ? ['cut-sets', 'no-cut-set'] : ['top-event-open'])], `y${value}`).toContain(tree);
    }
  }, 60_000);

  it('and an assumption of a part is met by a promise of the part joined to it', async () => {
    const VALUES = ['', ' default = 0.5'];
    const body = (value: string, part: string): string => `part def C { attribute y : Real${value}; } part def D { attribute t : Real; } part cc : C; part dd : C; part s : D; bind s.t = cc.y;
      requirement Sub { subject c : C; require constraint { c.y <= -1.0 } } requirement Need { subject s : D; assume constraint { s.t <= 1.0 } require constraint { s.t == s.t } } satisfy Sub by ${part}; satisfy Need by s;`;
    const composed = composing(VALUES.flatMap((value) => ['cc', 'dd'].map((part) => body(value, part))));
    for (const value of VALUES) {
      const outcome = async (part: string) => (await composed(body(value, part)))[0]?.outcome;
      expect(await outcome('cc'), `y${value}`).toBe('discharged');
      expect(await outcome('dd'), `y${value}`).not.toBe('discharged');
    }
  }, 60_000);
});

const C = 'part def C { attribute y : Real; }';
const S0 = 'part def S0 { attribute t : Real; part c : C; part d : C; bind t = c.y; }';
const top = (subject: string) => `requirement Top { subject s : ${subject}; require constraint { s.t <= 1.0 } }`;
const SUB = 'requirement Sub { subject c : C; require constraint { c.y <= -1.0 } }';

/** What a type of the system joins and promises is joined and promised in the system. */
describe('a decomposition written in a type of the system', () => {
  const WRITTEN: [string, string, string, string, string, string?][] = [
    ['the bind and the part', `${S0} part def S :> S0;`, 'S', 'S::c', 'S::d'],
    ['the part, named in the type', `${S0} part def S :> S0;`, 'S', 'S0::c', 'S0::d'],
    ['of a part that is the system', `${S0} part def S :> S0; part s : S;`, 'S', 's.c', 's.d', 's'],
    ['two steps up', `${S0} part def M :> S0; part def S :> M;`, 'S', 'S::c', 'S::d'],
    ['the part alone', `${S0.replace('bind t = c.y;', '')} part def S :> S0 { bind t = c.y; }`, 'S', 'S::c', 'S::d'],
    ['the part, restated', `${S0} part def S :> S0 { part :>> c; }`, 'S', 'S::c', 'S::d'],
    ['the part, under another name', `${S0} part def S :> S0 { part c2 :>> c; }`, 'S', 'S::c2', 'S::d'],
    ['a flow', `${S0.replace('bind t = c.y;', 'flow from c.y to t;')} part def S :> S0;`, 'S', 'S::c', 'S::d'],
  ];
  const body = (system: string, subject: string, by: string, part: string): string => `${C} ${system} ${top(subject)} ${SUB} satisfy Top by ${by}; satisfy Sub by ${part};`;
  const judged = judging(WRITTEN.flatMap(([, system, subject, bound, other, by = 'S']) => [bound, other].map((part) => body(system, subject, by, part))));
  it.each(WRITTEN)('%s', async (_, system, subject, bound, other, by = 'S') => {
    const of = async (part: string) => {
      const got = await judged(body(system, subject, by, part));
      return { exit: await got.exit(), rows: got.rows, tree: got.tree };
    };
    expect(await of(bound)).toEqual({ exit: 0, rows: [`${by} refined`], tree: ['cut-sets'] });
    expect(await of(other)).toEqual({ exit: 1, rows: [`${by} not-refined`], tree: ['top-event-open'] });
  }, 60_000);

  it('holds where the parts have a value of their own', async () => {
    const of = (part: string) => alone(`${C.replace('Real', 'Real default = 0.5')} ${S0} part def S :> S0; ${top('S')} ${SUB} satisfy Top by S; satisfy Sub by ${part};`);
    expect([(await of('S::c')).rows, (await of('S::d')).rows]).toEqual([['S refined'], ['S not-refined']]);
  }, 60_000);

  it('counts the promise of each part, one written in the special with it', async () => {
    const got = await alone(`${C} ${S0} part def S :> S0 { attribute u : Real; bind u = d.y; } ${top('S').replace('s.t', 's.t + s.u')} ${SUB} satisfy Top by S; satisfy Sub by S::c; satisfy Sub by S::d;`);
    expect(got.rows).toEqual(['S refined']);
  }, 60_000);
});

/** A contract two parts satisfy is a promise of each. */
describe('every part that satisfies the system contract', () => {
  const parts = 'part s1 : S0; part s2 : S0;';
  const orders = (tops: readonly string[]): string[][] => [[...tops], [...tops].reverse()];
  const body = (order: readonly string[], rest: string): string => `${C} ${S0} ${top('S0')} ${SUB} ${rest} ${order.map((t) => `satisfy Top by ${t};`).join(' ')}`;
  const EACH: [string, [string, string], string, Record<string, string>, number][] = [
    ['one holds, one does not', ['s1', 's2'], `${parts} satisfy Sub by s1.c; satisfy Sub by s2.d;`, { s1: 's1 refined', s2: 's2 not-refined' }, 1],
    ['both hold', ['s1', 's2'], `${parts} satisfy Sub by s1.c; satisfy Sub by s2.c;`, { s1: 's1 refined', s2: 's2 refined' }, 0],
    ['by a promise of their type', ['s1', 's2'], `${parts} satisfy Sub by S0::c;`, { s1: 's1 refined', s2: 's2 refined' }, 0],
    ['one has no part that promises', ['s1', 's2'], `${parts} satisfy Sub by s1.c;`, { s1: 's1 refined', s2: 's2 inconclusive' }, 2],
    ['two instances of one part', ['w1.s', 'w2.s'], 'part def W { part s : S0; } part w1 : W; part w2 : W; satisfy Sub by w1.s.c; satisfy Sub by w2.s.d;', { 'w1.s': 'w1::s refined', 'w2.s': 'w2::s not-refined' }, 1],
    ['two types', ['X', 'Y'], 'part def X :> S0; part def Y :> S0; satisfy Sub by X::c;', { X: 'X refined', Y: 'Y refined' }, 0],
  ];
  const judged = judging(EACH.flatMap(([, tops, rest]) => orders(tops).map((order) => body(order, rest))));
  const both = async (tops: [string, string], rest: string, want: Record<string, string>, exit: number) => {
    for (const order of orders(tops)) {
      const got = await judged(body(order, rest));
      expect({ exit: await got.exit(), rows: got.rows }).toEqual({ exit, rows: order.map((t) => `${want[t]}`) });
    }
  };
  it.each(EACH)('is judged in a row of its own: %s', async (_, tops, rest, want, exit) => {
    await both(tops, rest, want, exit);
  }, 60_000);

  it('is said on the command line, with the exit code of the worst', () => {
    const [refine] = commandLine(`${C} ${S0} ${top('S0')} ${SUB} ${parts} satisfy Top by s1; satisfy Top by s2; satisfy Sub by s1.c; satisfy Sub by s2.d;`, [['refine']]);
    expect(refine!.code).toBe(1);
    expect(refine!.text).toContain('s1');
    expect(refine!.text).toContain('s2');
  }, 60_000);
});

/** What the parts across the wiring promise together: each promise that says something of what is read, and all of a part's. */
describe('an assumption against all that is promised', () => {
  const B = 'part def C { attribute y : Real; attribute u : Real; attribute z : Real; } part def D { attribute v : Real; } part cc : C; part s : D; bind s.v = cc.u;';
  const promises = (...of: string[]) => of.map((g, i) => `requirement R${i} { subject c : C; require constraint { ${g} } } satisfy R${i} by cc;`).join(' ');
  const need = (a: string) => `requirement Need { subject s : D; assume constraint { ${a} } require constraint { s.v == s.v } } satisfy Need by s;`;
  const THROUGH = 'part def E { attribute w : Real; attribute x : Real; } part e : E; part t : D; bind e.x = cc.y; bind t.v = e.w; requirement Re { subject e : E; require constraint { e.w > e.x } } satisfy Re by e;';
  const AGAINST: [string, string, string, string | null][] = [
    ['through what another promise reads', `${B} ${promises('c.y > 3.0', 'c.u > c.y')} ${need('s.v > 2.5')}`, 'discharged', null],
    ['through two others', `${B} ${promises('c.z > 3.0', 'c.y > c.z', 'c.u > c.y')} ${need('s.v > 2.5')}`, 'discharged', null],
    ['through the binding of a third part', `${B} ${THROUGH} ${promises('c.y > 3.0')} ${need('s.v > 2.5').replace('Need by s', 'Need by t')}`, 'discharged', null],
    ['broken by all of them', `${B} ${promises('c.y > 3.0', 'c.u > c.y')} ${need('s.v > 10.0')}`, 'refuted', null],
    ['that cannot be kept together', `${B} ${promises('(c.y <= -1.0) and ((c.y + 1.0) < c.u)', 'c.y > -1.0')} ${need('s.v >= 5.0')}`, 'undecided', 'vacuous'],
    ['of which others cannot, and it would hold', `${B} ${promises('c.u > 3.0', 'c.z > 1.0', 'c.z < 0.0')} ${need('s.v > 2.5')}`, 'undecided', 'vacuous'],
    ['of which others cannot, and it would not', `${B} ${promises('c.u > 3.0', 'c.z > 1.0', 'c.z < 0.0')} ${need('s.v > 5.0')}`, 'undecided', 'vacuous'],
    ['of which one is not read', `${B} ${promises('c.u > c.y', 'c.y % 2.0 == 0.0 and c.y > 3.0')} ${need('s.v > 2.5')}`, 'undecided', 'withheld-provider'],
  ];
  const composed = composing(AGAINST.map(([, body]) => body));
  it.each(AGAINST)('%s', async (_, body, outcome, reason) => {
    const rows = (await composed(body)).filter((r) => r.contract.qualifiedName.endsWith('::Need'));
    expect(rows.map((r) => [r.outcome, r.reason])).toEqual([[outcome, reason]]);
  }, 60_000);
});
