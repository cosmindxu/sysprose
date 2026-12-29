/**
 * `part cs : C[2]; part c1 : C :> cs;`: c1 is one of the cs (KerML 7.3.4.4: the values of a subset are values of what it subsets), so
 * it keeps what is promised of each of them. What is promised of c1 alone says nothing of the others. A variant is one of its
 * variation so (SysML 7.6.7), and a variation is one of its variants.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport } from '../../src/api/verification';
import { asked, assume, lines, load, need, requirement } from '../support/asked-of-systems';

// Each test asks a solver many questions; a loaded machine takes longer than the usual 5 s.
vi.setConfig({ testTimeout: 60_000 });

const C = 'part def C { attribute y : Real; attribute u : Real; }';
const a = requirement('a', 'C', need('x.y >= 3.0'));
const more = requirement('b', 'C', need('x.y >= 5.0'));
const less = requirement('b', 'C', need('x.y <= 1.0'));
const ONE = 'part def S { part cs : C[2]; part c1 : C :> cs; }';
const TWO = 'part def S { part cs : C[2]; part c1 : C :> cs; part c2 : C :> cs; attribute t : Real = c1.y + c2.y; }';
const number = (of: number, ...names: string[]): string => `part def S { part cs : C[${of}]; ${names.map((n) => `part ${n} : C[1] :> cs;`).join(' ')} }`;
const BY_ALL = 'satisfy a by S::cs;';
const BY_ONE = 'satisfy a by S::c1;';
const OPEN = 'not-refined | top-event-open';
const NONE = 'vacuous | vacuous';
const UNDECIDED = 'inconclusive | inconclusive';

const answer = async (parts: string, owed: string, promises: string): Promise<string> =>
  (await lines(`${C} ${parts} ${requirement('Top', 'S', need(owed))} ${promises} satisfy Top by S;`))['Top on S']!;

describe('what is promised of several', () => {
  const forms: [string, string, string, string, string][] = [
    ['holds of one of them with a name of its own', ONE, 'x.c1.y >= 2.0', `${a} ${BY_ALL}`, 'refined | {a on c1}'],
    ['no more of it than of each', ONE, 'x.c1.y >= 4.0', `${a} ${BY_ALL}`, OPEN],
    ['of every one that has a name', TWO.replace(/ : C :>/g, ' : C[1] :>'), 'x.t >= 6.0', `${a} ${BY_ALL}`, 'refined | {a on c1} {a on c2}'],
    // With no number each may be both (SysML 7.6.3): whether one can fail alone is left open.
    ['and of both at once, where neither states a number', TWO, 'x.t >= 6.0', `${a} ${BY_ALL}`, 'refined | {a on c1, a on c2}'],
    ['so that one of two is enough where either is', TWO, 'x.c1.y >= 2.0 or x.c2.y >= 2.0', `${a} ${BY_ALL}`, 'refined | {a on c1, a on c2}'],
    ['beside what is promised of that one', TWO.replace(/ : C :>/g, ' : C[1] :>'), 'x.t >= 8.0', `${a} ${more} ${BY_ALL} satisfy b by S::c1;`, 'refined | {a on c2} {b}'],
    ['and where that is against it there is no such system', ONE, 'x.c1.y >= 2.0', `${a} ${less} ${BY_ALL} satisfy b by S::c1;`, NONE],
    ['of a part of each', 'part def M { part k : C; } part def S { part ms : M[2]; part m1 :> ms; }', 'x.m1.k.y >= 2.0', `${a} satisfy a by S::ms.k;`, 'refined | {a on S::m1::k}'],
    ['beside what is promised of a part of the one', 'part def M { part k : C; } part def S { part ms : M[2]; part m1 : M :> ms; }', 'x.m1.k.y >= 2.0', `${a} ${requirement('mr', 'M', need('x.k.u >= 0.0'))} satisfy mr by S::ms; satisfy a by S::m1.k;`, 'refined | {a}'],
    ['of one of some of them', 'part def S { part cs : C[4]; part ds : C[2] :> cs; part c1 :> ds; }', 'x.c1.y >= 2.0', `${a} ${BY_ALL}`, 'refined | {a on c1}'],
    ['of one of two such', 'part def S { part cs : C[2]; part ds : C[2]; part c1 : C :> cs, ds; }', 'x.c1.y >= 2.0 and x.c1.y <= 9.0', `${a} ${requirement('b', 'C', need('x.y <= 9.0'))} ${BY_ALL} satisfy b by S::ds;`, 'refined | {a on c1} {b on c1}'],
    ['of one an heir adds', 'part def S0 { part cs : C[2]; } part def S :> S0 { part c1 :> cs; }', 'x.c1.y >= 2.0', `${a} satisfy a by S0::cs;`, 'refined | {a on c1}'],
    ['of one an heir gives another name', 'part def S0 { part cs : C[2]; part c1 : C :> cs; } part def S :> S0 { part c2 :>> c1; }', 'x.c2.y >= 2.0', `${a} satisfy a by S0::cs;`, 'refined | {a on c2}'],
    ['where an heir gives the several another name', 'part def S0 { part cs : C[2]; } part def S :> S0 { part ds : C[2] :>> cs; part c1 :> ds; }', 'x.c1.y >= 2.0', `${a} satisfy a by S0::cs;`, 'refined | {a on c1}'],
    ['of one that is only referred to', 'part def S { part cs : C[2]; ref part r : C :> cs; }', 'x.r.y >= 2.0', `${a} ${BY_ALL}`, 'refined | {a on r}'],
    ['of one of those of a part', 'part def N { part cs : C[2]; } part def S { part n1 : N; part n2 : N; part c1 : C[1] :> n1.cs; }', 'x.c1.y >= 2.0', `${a} satisfy a by S::n1.cs;`, 'refined | {a on c1}'],
    ['but not of one of those of another', 'part def N { part cs : C[2]; } part def S { part n1 : N; part n2 : N; part c1 : C[1] :> n1.cs; }', 'x.c1.y >= 2.0', `${a} satisfy a by S::n2.cs;`, OPEN],
    ['of one there may be none of, as long as there is one', 'part def S { part cs : C[2]; part c1 : C[0..1] :> cs; }', 'x.c1.y >= 2.0', `${a} ${BY_ALL}`, UNDECIDED],
    ['and is one failure where nothing speaks of the one', ONE, 'x.cs.y >= 2.0', `${a} ${BY_ALL}`, 'refined | {a}'],
  ];
  it.each(forms)('%s', async (_, parts, owed, promises, expected) => {
    expect(await answer(parts, owed, promises)).toBe(expected);
  });

  it('is said to be so, once', async () => {
    const said = (await asked(`${C} ${TWO} ${a} ${requirement('Top', 'S', need('x.t >= 6.0'))} ${BY_ALL} satisfy Top by S;`))['Top on S']!;
    for (const text of [said.detail, said.treeDetail]) expect(text.split('`P::S::c1`, `P::S::c2` are some of `P::S::cs` and so keep what is promised of these')).toHaveLength(2);
    expect((await asked(`${C} ${ONE} ${a} ${requirement('Top', 'S', need('x.cs.y >= 2.0'))} ${BY_ALL} satisfy Top by S;`))['Top on S']!.treeDetail).not.toContain('stands for the others');
  });

  it('is promised of a system that is one of them', async () => {
    const M = 'part def M { part k : C; } part def S { part ms : M[2]; part m1 : M :> ms; }';
    expect(await lines(`${C} ${M} ${a} ${requirement('Top', 'M', need('x.k.y >= 2.0'))} satisfy a by S::ms.k; satisfy Top by S::m1;`)).toEqual({ 'Top on S::m1': 'refined | {a}' });
  });

  it('is against a promise two levels up by the name of the one', async () => {
    const M = 'part def M { part ks : C[2]; part k1 : C :> ks; } part def S { part c : C; part m : M; assert constraint { c.y == m.k1.y } }';
    const said = (await asked(`${C} ${M} ${a} ${less} ${requirement('Top', 'S', need('x.c.y >= 2.0'))} satisfy a by S::c; satisfy b by M::ks; satisfy Top by S;`))['Top on S']!;
    expect(said.line).toBe(NONE);
    expect(said.core).toEqual(['c.y == m.k1.y in S', 'a', 'b on S::m::k1']);
  });

  it('is assumed of each of them, by its name', async () => {
    const parts = 'part def S { part cs : C[2]; part c1 : C :> cs; part d : C; }';
    const owed = requirement('a', 'C', assume('x.u >= 1.0'), need('x.y >= 3.0'));
    const rows = (await composeReport(await load(`${C} ${parts} ${owed} ${BY_ALL}`))).result!.rows;
    expect(rows.map((r) => `${r.part?.qualifiedName} ${r.outcome}`).sort()).toEqual(['P::S::c1 open', 'P::S::cs open']);
  });
});

describe('what is promised of one of several', () => {
  const forms: [string, string, string, string, string][] = [
    ['is not promised of another', number(2, 'c1', 'c2'), 'x.c2.y >= 2.0', `${a} ${BY_ONE}`, OPEN],
    ['nor said to be, where that one states no number and may be all', TWO, 'x.c2.y >= 2.0', `${a} ${BY_ONE}`, UNDECIDED],
    ['nor of all', number(2, 'c1'), 'x.cs.y >= 2.0', `${a} ${BY_ONE}`, OPEN],
    ['nor of all where a second has a name and no promise', number(2, 'c1', 'c2'), 'x.cs.y >= 2.0', `${a} ${BY_ONE}`, OPEN],
    ['nor of all where there is a third', number(3, 'c1', 'c2'), 'x.cs.y >= 2.0', `${a} ${BY_ONE} satisfy a by S::c2;`, OPEN],
    ['nor of a third part', `part def S { part cs : C[2]; part c1 : C[1] :> cs; part c2 : C[1] :> cs; part d : C; }`, 'x.d.y >= 2.0', `${a} ${BY_ONE} satisfy a by S::c2;`, OPEN],
    ['nor of any by a reference to one of them', 'part def S { part cs : C[3]; part c1 : C[1] :> cs; part c2 : C[1] :> cs; ref part r : C[1] :> cs; }', 'x.c1.y >= 2.0 or x.c2.y >= 2.0', `${a} satisfy a by S::r;`, OPEN],
  ];
  it.each(forms)('%s', async (_, parts, owed, promises, expected) => {
    expect(await answer(parts, owed, promises)).toBe(expected);
  });

  it.each([
    ['as many have a name as there are', number(2, 'c1', 'c2'), `${a} ${BY_ONE} satisfy a by S::c2;`],
    ['as many have a name, each with a promise of its own', number(2, 'c1', 'c2'), `${a} ${more} ${BY_ONE} satisfy b by S::c2;`],
    ['the one states no number, and may be all (SysML 7.6.3)', ONE, `${a} ${BY_ONE}`],
  ])('is left open of all where %s', async (_, parts, promises) => {
    const said = (await asked(`${C} ${parts} ${requirement('Top', 'S', need('x.cs.y >= 2.0'))} ${promises} satisfy Top by S;`))['Top on S']!;
    expect(said.line).toBe(UNDECIDED);
    for (const text of [said.detail, said.treeDetail]) expect(text).toMatch(/it gives a value to one of `P::S::cs`, and `c1`(?:, `c2`)? may be all of them/);
  });
});

describe('what is said of several beside promises of them', () => {
  const S = (more = ''): string => `part def M { part ks : C[2]; part k1 : C[1] :> ks; } part def S { part m : M; ${more} }`;
  const mr = requirement('mr', 'M', need('x.ks.y >= 2.0'));
  it('is said of each, in the clause of another promise', async () => {
    expect(await answer(S(), 'x.m.k1.y >= 1.0', `${mr} satisfy mr by S::m;`)).toBe('refined | {mr}');
    expect(await answer(S(), 'x.m.k1.y >= 3.0', `${mr} satisfy mr by S::m;`)).toBe(OPEN);
    expect(await answer(S(), 'x.m.k1.y >= 1.0', `${mr} ${less} satisfy mr by S::m; satisfy b by M::k1;`)).toBe(NONE);
  });
  it('is said of each, where the system asserts it or assumes it', async () => {
    const d = 'part cs : C[2]; part c1 : C[1] :> cs; part d : C;';
    const by = `${requirement('b', 'C', need('x.y >= 0.0'))} satisfy b by S::d;`;
    expect(await answer(`part def S { ${d} assert constraint { cs.y >= 2.0 } }`, 'x.c1.y >= 1.0', by)).toBe('refined | no-cut-set');
    expect((await lines(`${C} part def S { ${d} } ${requirement('Top', 'S', assume('x.cs.y >= 2.0'), need('x.c1.y >= 1.0'))} ${by} satisfy Top by S;`))['Top on S']).toBe('refined | no-cut-set');
  });
  it('is no cut set where the one that fails keeps another promise that is enough', async () => {
    const enough = requirement('b', 'C', need('x.y >= 2.0'));
    expect(await answer(number(2, 'c1'), 'x.cs.y >= 2.0', `${a} ${enough} ${BY_ALL} satisfy b by S::c1;`)).toBe('refined | {a on c1, b} {a on cs}');
    expect(await answer(number(2, 'c1'), 'x.cs.y >= 2.0', `${a} ${requirement('b', 'C', need('x.u >= 2.0'))} ${BY_ALL} satisfy b by S::c1;`)).toBe('refined | {a on c1} {a on cs}');
  });
  it('stands where a system can be that breaks it', async () => {
    const low = requirement('b', 'C', need('x.y >= 1.0'));
    expect(await answer(number(2, 'c1', 'c2'), 'x.cs.y >= 2.0', `${a} ${low} satisfy b by S::c1; satisfy a by S::c2;`)).toBe(OPEN);
    expect(await answer(ONE, 'x.cs.y >= 2.0', `${low} satisfy b by S::c1;`)).toBe(OPEN);
  });
  it('reaches one that only an assert names', async () => {
    const M = 'part def M { part k : C; part ks : C[2]; part e : C[1] :> ks; } part def S { part m : M; assert constraint { m.k.y == m.e.y } }';
    const said = await lines(`${C} ${M} ${requirement('mr', 'M', need('x.ks.y <= 3.0'))} ${requirement('Top', 'S', need('x.m.k.y <= 3.0'))} satisfy mr by S::m; satisfy Top by S;`);
    expect(said['Top on S']).toBe('refined | {mr}');
  });
  it('has regard to one that may be all of them', async () => {
    const M = 'part def M { part ks : C[2]; part e : C :> ks; } part def S { part c : C; part m : M; }';
    const p = requirement('p', 'C', need('x.y >= 2.0'));
    // What the part around it promises of it.
    const by = await lines(`${C} ${M} ${p} ${requirement('mr', 'M', need('x.e.y >= 3.0'))} ${requirement('Top', 'S', need('x.c.y >= 2.0 or x.m.ks.y >= 3.0'))} satisfy p by S::c; satisfy mr by S::m; satisfy Top by S;`);
    expect(by['Top on S']).toBe('refined | {p, mr}');
    // What it keeps as one of them itself.
    const own = await lines(`${C} ${ONE} ${requirement('p', 'C', need('x.y > 2.0'))} ${requirement('Top', 'S', need('x.cs.y >= 2.0 or x.c1.y >= 3.0'))} satisfy p by S::cs; satisfy Top by S;`);
    expect(own['Top on S']).toBe('refined | {p on c1}');
    // Not of d1 alone, where d2 may be both.
    const d = 'part def S { part cs : C[2]; part d1 : C[1] :> cs; part d2 : C :> cs; }';
    const lower = requirement('low', 'C', need('x.y < 1.0'));
    const if_ = requirement('p', 'C', assume('x.y < 1.0'), need('x.y <= 2.0'));
    const third = await lines(`${C} ${d} ${if_} ${lower} ${requirement('q', 'C', need('x.y <= 2.0'))} ${requirement('Top', 'S', need('x.d2.y <= 5.0'))} satisfy p by S::cs; satisfy q by S::d1; satisfy low by S::d2; satisfy Top by S;`);
    expect(third['Top on S']).toMatch(/^inconclusive/);
    // What asserts alone say of it.
    const both = 'part def S { part c : C; part k : C; part cs : C[2]; part d1 : C :> cs; part d2 : C[1] :> cs; assert constraint { d2.y == k.y } assert constraint { d1.y == c.y } }';
    const joined = await lines(`${C} ${both} ${a} ${requirement('p', 'C', need('x.y > 2.0'))} ${requirement('Top', 'S', need('x.k.y >= 1.0'))} satisfy a by S::c; satisfy p by S::k; satisfy Top by S;`);
    expect(joined['Top on S']).toBe('refined | {a, p}');
  });
  it('proves nothing of a system there is only where one of them is not all', async () => {
    // e1 states no number. As both of the ks it is e2 too, and at most 2, where c and so e2 is at least 3.
    const M = (e1: string): string => `part def M { part k : C; part ks : C[2]; part e1 : C${e1} :> ks; part e2 : C[1] :> ks; } part def S { part c : C; part m : M; assert constraint { m.e2.y == c.y } assert constraint { m.e2.y == m.k.y } }`;
    const told = (e1: string) => lines(`${C} ${M(e1)} ${requirement('p', 'C', need('x.y >= 3.0'))} ${requirement('q', 'C', need('x.y >= 2.0'))} ${requirement('r', 'C', need('x.y <= 2.0'))} ${requirement('mr', 'M', need('x.ks.y >= 2.0'))} ${requirement('Top', 'S', need('x.m.ks.y >= 1.0 and x.m.e2.y >= 2.0'))} satisfy p by S::c; satisfy q by S::m.ks; satisfy r by S::m.e1; satisfy mr by S::m; satisfy Top by S;`);
    expect((await told(''))['Top on S']).toMatch(/^inconclusive/);
    expect((await told('[1]'))['Top on S']).toMatch(/^refined/);
  });
  it('may be of one that is all of them, in a part that may not be there', async () => {
    // e1 states no number and may be both of the ks: then none is below 1 without breaking what is promised of e1.
    const M = 'part def M { part ks : C[2]; part e1 : C :> ks; } part def S { part m : M[0..1]; }';
    const low = requirement('b', 'C', need('x.y >= 2.0'));
    const said = (await asked(`${C} ${M} ${requirement('a', 'C', need('x.y >= 1.0'))} ${low} ${requirement('mr', 'M', need('x.ks.y >= 0.0'))} satisfy a by C; satisfy b by M::e1; satisfy mr by S::m;`))['mr on S::m']!;
    expect(said.line).toBe('refined | {a on e1, b}');
  });
  it('is the one a condition reads beside the variation', async () => {
    const of = (more: string): string => `${C} part def S { variation part k : C { variant part k1 : C; variant part k2 : C; } } ${a} ${more} satisfy a by S::k; satisfy Top by S;`;
    // The k of a system that has k1 is k1, so nothing breaks this one.
    expect((await asked(of(requirement('Top', 'S', need('x.k.y <= x.k.k1.y')))))['Top on S']!.line).not.toContain('not-refined');
    // Where k2 breaks its promise, k is k2 and there is no k1 to speak of.
    const { line } = (await asked(of(`${requirement('c', 'C', need('x.y >= 3.0'))} satisfy c by S::k::k1; ${requirement('Top', 'S', need('x.k.y + x.k.k1.y >= 4.0'))}`)))['Top on S']!;
    expect(line).not.toContain('k2');
  });
  it('is left open where one condition reads two variants', async () => {
    const said = (await asked(`${C} part def S { variation part k : C { variant part k1 : C; variant part k2 : C; } part d : C; } ${a} ${requirement('Top', 'S', need('x.k.k1.y + x.k.k2.y >= 2.0'))} satisfy a by S::d; satisfy Top by S;`))['Top on S']!;
    expect(said.line).toBe(UNDECIDED);
    expect(said.detail).toContain('no system has both');
  });
});

describe('what is promised of a part that varies', () => {
  const vary = (one = '', other = ''): string => `part def S { variation part k : C { variant part k1 : C { ${one} } variant part k2 : C { ${other} } } }`;
  const top = `${requirement('Top', 'S', need('x.k.y >= 2.0'))} satisfy Top by S;`;
  const said = async (parts: string, promises: string) => (await asked(`${C} ${parts} ${a} ${more} ${top} ${promises}`))['Top on S']!;
  it('is one failure, whatever variants there are', async () => {
    expect((await said(vary(), 'satisfy a by S::k;')).line).toBe('refined | {a}');
    expect((await said('part def G :> C { attribute fuel : Real; } part def E :> C { attribute volts : Real; } part def S { variation part k : C { variant part k1 : G; variant part k2 : E; } }', 'satisfy a by S::k;')).line).toBe('refined | {a}');
  });
  it('holds of a variant', async () => {
    const line = (await lines(`${C} ${vary()} ${a} ${requirement('Top', 'S', need('x.k.k1.y >= 2.0'))} satisfy a by S::k; satisfy Top by S;`))['Top on S'];
    expect(line).toBe('inconclusive | {a on k1}');
  });
  it('of one variant says nothing of a system with the other', async () => {
    expect((await said(vary(), 'satisfy a by S::k::k1;')).line).toBe(OPEN);
  });
  it.each([
    ['the same is promised', vary(), 'satisfy a by S::k::k1; satisfy a by S::k::k2;'],
    ['something is promised', vary(), 'satisfy a by S::k::k1; satisfy b by S::k::k2;'],
    ['something is promised or asserted', vary('', 'assert constraint { y >= 4.0 }'), 'satisfy a by S::k::k1;'],
    ['the same is promised, of a definition that varies', 'variation part def K :> C { variant part k1 : C; variant part k2 : C; } part def S { part k : K; }', 'satisfy a by K::k1; satisfy a by K::k2;'],
  ])('is left open where of each variant %s', async (_, parts, promises) => {
    const g = await said(parts, promises);
    expect(g.line).toBe(UNDECIDED);
    for (const text of [g.detail, g.treeDetail]) expect(text).toContain('it gives a value to `P::S::k`, which is one of its variants `k::k1`, `k::k2`');
  });
  it('and once the part does not keep it, what its variants assert still holds: where that keeps what is owed, its failure is left open', async () => {
    expect((await said(vary('assert constraint { y >= 3.0 }', 'assert constraint { y >= 4.0 }'), 'satisfy a by S::k;')).line).toBe('refined | inconclusive');
    expect((await said(vary('assert constraint { y <= 9.0 }', 'assert constraint { y <= 9.0 }'), 'satisfy a by S::k;')).line).toBe('refined | {a}');
  });
});
