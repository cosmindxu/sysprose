/**
 * A system is made of all its parts, those further down too. Where what is promised of them cannot be kept together, no such system
 * can be built: `refine` calls nothing refined that is a part of it, and `fault-tree` lists no failure of it.
 */
import { describe, expect, it, vi } from 'vitest';
import { checkRefinement } from '../../src/semantics/refinement';
import { computeFaultTree } from '../../src/semantics/fault-tree';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import { asked, assume, lines, load, need, requirement } from '../support/asked-of-systems';

// Each test asks a solver many questions; a loaded machine takes longer than the usual 5 s.
vi.setConfig({ testTimeout: 60_000 });

const C = 'part def C { attribute y : Real; attribute u : Real; }';
const M = 'part def M { part k : C; }';
const S = 'part def S { part c : C; part m : M; bind c.y = m.k.y; }';
const APART = 'part def S { part c : C; part m : M; }';
const OF_M = requirement('mr', 'M', need('x.k.u >= 0.0'));
const TOP = requirement('Top', 'S', need('x.c.y >= 2.0'));
const BY = 'satisfy a by S::c; satisfy b by M::k; satisfy mr by S::m; satisfy Top by S;';
const a = requirement('a', 'C', need('x.y >= 3.0'));
/** Of the part two levels down: against a, or beside it. */
const AGAINST = requirement('b', 'C', need('x.y <= 1.0 and x.u >= 0.0'));
const BESIDE = requirement('b', 'C', need('x.y <= 7.0 and x.u >= 0.0'));
const NONE = 'vacuous | vacuous';

describe('promises two levels down', () => {
  it('that contradict what is promised beside leave no system, of which nothing is said', async () => {
    const said = await asked(`${C} ${M} ${S} ${a} ${AGAINST} ${OF_M} ${TOP} ${BY}`);
    expect(Object.keys(said).sort()).toEqual(['Top on S', 'mr on S::m']);
    for (const g of Object.values(said)) {
      expect(g.line).toBe(NONE);
      expect(g.core).toEqual(['S::«BindingConnectorAsUsage»', 'a', 'b']);
      expect(g.treeCore).toEqual(g.core);
      for (const text of [g.detail, g.treeDetail]) {
        expect(text).toContain('the promises of all parts of `P::S`, those further down too');
        expect(text).toContain('there is no such system');
      }
    }
  });
  it('and where they can be kept together change nothing', async () => {
    expect(await lines(`${C} ${M} ${S} ${a} ${BESIDE} ${OF_M} ${TOP} ${BY}`)).toEqual({ 'Top on S': 'refined | {a}', 'mr on S::m': 'refined | {b}' });
  });

  const N = 'part def N { part m : M; }';
  const deep = 'part def S { part c : C; part n : N; bind c.y = n.m.k.y; }';
  const ofN = requirement('nr', 'N', need('x.m.k.u >= 0.0'));
  const deepBy = 'satisfy a by S::c; satisfy b by M::k; satisfy mr by N::m; satisfy nr by S::n; satisfy Top by S;';
  const value = 'part def S { part c : C; part m : M; attribute t : Real = c.y + m.k.y; assert constraint { t >= 10.0 } }';
  const most = requirement('a', 'C', need('x.y <= 3.0 and x.y >= 2.0'));
  const forms: [string, string, Record<string, string>][] = [
    ['three levels down: a part that is in none of it can be built by itself', `${C} ${M} ${N} ${deep} ${a} ${AGAINST} ${OF_M} ${ofN} ${TOP} ${deepBy}`, { 'Top on S': NONE, 'nr on S::n': NONE, 'mr on N::m': 'refined | {b}' }],
    ['three levels down, beside it', `${C} ${M} ${N} ${deep} ${a} ${BESIDE} ${OF_M} ${ofN} ${TOP} ${deepBy}`, { 'Top on S': 'refined | {a}', 'nr on S::n': 'refined | {mr}', 'mr on N::m': 'refined | {b}' }],
    ['by a value and an assert of the system', `${C} ${M} ${value} ${most} ${AGAINST} ${OF_M} ${TOP} ${BY}`, { 'Top on S': NONE, 'mr on S::m': NONE }],
    ['by a value and an assert that can be kept', `${C} ${M} ${value.replace('10.0', '4.0')} ${most} ${AGAINST} ${OF_M} ${TOP} ${BY}`, { 'Top on S': 'refined | {a}', 'mr on S::m': 'refined | {b}' }],
    [
      'by what the part asserts of itself',
      `part def C { attribute y : Real; attribute u : Real; assert constraint { u == y } } ${M} ${S} ${a} ${requirement('b', 'C', need('x.u <= 1.0'))} ${requirement('mr', 'M', need('x.k.u <= 5.0'))} ${TOP} ${BY}`,
      { 'Top on S': NONE, 'mr on S::m': NONE },
    ],
    ['of the deeper part alone, with nothing joined to it', `${C} ${M} ${APART} ${a} ${AGAINST} ${requirement('b2', 'C', need('x.y >= 2.0'))} ${OF_M} ${TOP} ${BY} satisfy b2 by M::k;`, { 'Top on S': NONE, 'mr on S::m': NONE }],
    ['against the promise of the part they are in: that one is not kept, and with it there is no whole', `${C} ${M} ${S} ${a} ${BESIDE} ${requirement('mr', 'M', need('x.k.y >= 9.0'))} ${TOP} ${BY}`, { 'Top on S': NONE, 'mr on S::m': 'not-refined | top-event-open' }],
    ['against what the system owes: that is what is asked, and it is not kept', `${C} ${M} ${S} ${a} ${BESIDE} ${OF_M} ${requirement('Top', 'S', need('x.c.y <= 1.0'))} ${BY}`, { 'Top on S': 'not-refined | top-event-open', 'mr on S::m': 'refined | {b}' }],
    ['against what the system assumes', `${C} ${M} ${S} ${requirement('a', 'C', need('x.u >= 3.0'))} ${AGAINST} ${OF_M} ${requirement('Top', 'S', assume('x.c.y >= 2.0'), need('x.c.u >= 1.0'))} ${BY}`, { 'Top on S': NONE, 'mr on S::m': 'refined | {b}' }],
    [
      'under a condition nothing promises',
      `${C} ${M} ${S} ${a} ${requirement('b', 'C', assume('x.u >= 5.0'), need('x.y <= 1.0'))} ${requirement('mr', 'M', need('x.k.y >= 0.0 or x.k.y <= 0.0'))} ${TOP} ${BY}`,
      { 'Top on S': 'refined | {a}', 'mr on S::m': 'not-refined | no-cut-set' },
    ],
    ['in an heir that joins them', `${C} ${M} ${APART} part def H :> S { bind c.y = m.k.y; } part h : H; ${a} ${AGAINST} ${OF_M} ${TOP} ${BY} satisfy Top by H; satisfy Top by h;`, { 'Top on S': 'refined | {a}', 'Top on H': NONE, 'Top on h': NONE, 'mr on S::m': 'refined | {b}' }],
    ['of the part under another name', `${C} part def M { part k : C; ref part r : C = k; } ${S} ${a} ${AGAINST} ${OF_M} ${TOP} ${BY.replace('M::k', 'M::r')}`, { 'Top on S': NONE, 'mr on S::m': NONE }],
    ['of one usage alone', `${C} ${M} ${S} part s : S; part t : S; ${a} ${AGAINST} ${TOP} satisfy a by S::c; satisfy b by s.m.k; satisfy Top by S; satisfy Top by s; satisfy Top by t;`, { 'Top on S': 'refined | {a}', 'Top on s': NONE, 'Top on t': 'refined | {a}' }],
    ['that are denied are none', `${C} ${M} ${S} ${a} ${AGAINST} ${TOP} satisfy a by S::c; assert not satisfy b by M::k; satisfy Top by S;`, { 'Top on S': 'refined | {a}' }],
  ];
  it.each(forms)('%s', async (_, body, expected) => {
    expect(await lines(body)).toEqual(expected);
  });

  it('are named by the part they are of, where a whole has two of one type', async () => {
    const two = 'part def T { part s1 : S; part s2 : S; bind s1.c.y = s2.m.k.y; }';
    const whole = requirement('Whole', 'T', need('x.s1.c.y >= 1.0'));
    const said = await asked(`${C} ${M} ${APART} ${two} ${a} ${AGAINST} ${OF_M} ${TOP} ${whole} ${BY} satisfy Top by T::s1; satisfy Whole by T;`);
    expect(Object.fromEntries(Object.entries(said).map(([k, g]) => [k, g.line]))).toEqual({ 'Top on S': 'refined | {a}', 'mr on S::m': 'refined | {b}', 'Top on T::s1': NONE, 'Whole on T': NONE });
    for (const g of [said['Top on T::s1']!, said['Whole on T']!]) expect(g.core).toEqual(['T::«BindingConnectorAsUsage»', 'a on T::s1::c', 'b on T::s2::m::k']);
  });

  it('that hold by one of two readings of a name only are said, and nothing is claimed', async () => {
    const said = await asked(`${C} ${M} ${S} part s : S; ${a} ${AGAINST} ${TOP} satisfy a by S::c; satisfy b by s.m::k; satisfy Top by S; satisfy Top by s;`);
    expect(said['Top on s']!.line).toBe(NONE);
    expect(said['Top on S']!.line).toBe('inconclusive | inconclusive');
    for (const text of [said['Top on S']!.detail, said['Top on S']!.treeDetail]) expect(text).toContain('`satisfy b by s.m::k`');
  });
});

describe('a clause further down that is not read', () => {
  const most = requirement('a', 'C', need('x.y >= 3.0 and x.y <= 3.5'));
  const unread = (least: string): string => requirement('b', 'C', need(`x.y % 4.0 >= ${least}`), need('x.u >= 0.0'));
  it('changes nothing where the system found keeps it', async () => {
    expect((await lines(`${C} ${M} ${S} ${a} ${unread('1.0')} ${OF_M} ${TOP} ${BY}`))['Top on S']).toBe('refined | {a}');
  });
  it('and leaves the answer open where it does not', async () => {
    const said = (await asked(`${C} ${M} ${S} ${most} ${unread('3.8')} ${OF_M} ${TOP} ${BY}`))['Top on S']!;
    expect(said.line).toBe('inconclusive | inconclusive');
    for (const text of [said.detail, said.treeDetail]) expect(text).toContain('whether `P::S` can be built with all that is promised of its parts is not told');
  });
});

describe('a part a system may do without', () => {
  const top = 'satisfy Top by S;';
  const forms: [string, string, string][] = [
    ['contradicts what it is joined to: it is left out', `part def S { part c : C; part m : M [0..1]; bind c.y = m.k.y; } ${a} ${AGAINST} satisfy a by S::c; satisfy b by M::k;`, 'refined | inconclusive'],
    ['contradicts what it is joined to, at the first step', `part def S { part c : C; part k : C [0..1]; bind c.y = k.y; } ${a} ${AGAINST} satisfy a by S::c; satisfy b by S::k;`, 'refined | inconclusive'],
    ['is not where the contradiction is', `part def S { part c : C; part k : C [0..1]; } ${a} ${AGAINST} ${requirement('b2', 'C', need('x.u >= 0.0'))} satisfy a by S::c; satisfy b by S::c; satisfy b2 by S::k;`, 'vacuous | inconclusive'],
    ['is all a proof stands on', `part def S { part c : C; part m : M [0..1]; bind c.y = m.k.y; } ${requirement('b', 'C', need('x.y >= 3.0'))} satisfy b by M::k;`, 'inconclusive | inconclusive'],
    ['is all a proof stands on, in an heir', `part def S0 { part c : C; part m : M [0..*]; bind c.y = m.k.y; } part def S :> S0 { part :>> m [0..1]; } ${requirement('b', 'C', need('x.y >= 3.0'))} satisfy b by M::k;`, 'inconclusive | inconclusive'],
    ['is certain in an heir', `part def S0 { part c : C; part m : M [0..1]; bind c.y = m.k.y; } part def S :> S0 { part :>> m [1]; } ${requirement('b', 'C', need('x.y >= 3.0'))} satisfy b by M::k;`, 'refined | {b}'],
  ];
  it.each(forms)('%s', async (_, body, expected) => {
    expect((await lines(`${C} ${M} ${body} ${TOP} ${top}`))['Top on S']).toBe(expected);
  });
});

describe('a system that has to be one variant of several', () => {
  const V = 'part def S { variation part k : C { variant part k1 : C; variant part k2 : C; } }';
  const top = `${requirement('Top', 'S', need('x.k.y >= 2.0'))} satisfy a by S::k; satisfy Top by S;`;
  it('can be built with the one that keeps what is promised', async () => {
    expect(await lines(`${C} ${V} ${a} ${AGAINST} ${top} satisfy b by S::k::k1;`)).toMatchObject({ 'Top on S': 'refined | {a}' });
  });
  it('and not at all where none does', async () => {
    const said = (await asked(`${C} ${V} ${a} ${AGAINST} ${top} satisfy b by S::k::k1; satisfy b by S::k::k2;`))['Top on S']!;
    expect(said.line).toBe(NONE);
    for (const text of [said.detail, said.treeDetail]) expect(text).toContain('whichever variant `P::S::k` is');
  });
});

describe('where the solver does not answer whether the whole can be built', () => {
  it('nothing is claimed of a part of it', async () => {
    const z3 = await loadZ3();
    if (z3.absent) throw new Error('no solver');
    // The first question is about the nearest parts, the second about the whole.
    const silent = () => {
      let n = 0;
      return { ...z3, check: async (...args: Parameters<typeof z3.check>) => ((n += 1) === 2 ? { ...(await z3.check(...args)), status: 'unknown' as const, reason: 'timeout' } : z3.check(...args)) };
    };
    const model = await load(`${C} ${M} ${S} ${a} ${BESIDE} ${OF_M} ${TOP} ${BY}`);
    const top = model.ofKind('RequirementUsage').find((r) => r.declaredName === 'Top')!.id;
    const [refine, tree] = [await checkRefinement(model, { backend: silent(), elementId: top }), await computeFaultTree(model, { backend: silent(), elementId: top })];
    expect(refine.groups.map((g) => [g.outcome, g.code])).toEqual([['inconclusive', 'verification/timeout']]);
    expect(tree.groups.map((g) => [g.outcome, g.code, g.cutSets.length])).toEqual([['inconclusive', 'verification/timeout', 0]]);
    for (const text of [refine.groups[0]!.detail, tree.groups[0]!.detail]) expect(text).toContain('whether the promises of all parts of `P::S`');
  });
});
