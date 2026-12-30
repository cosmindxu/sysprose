/**
 * A `bind` or a flow between two features of one type makes them one value in each part of the type (SysML 7.13.2), and what a part
 * asserts holds of it whether or not it keeps a promise (SysML 7.19.2). So a counterexample, and a cut set, is one only where it keeps
 * to both. `refine`, `fault-tree` and `compose`, over the places a part and a promise may be written; each answer is worked out by hand.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { assume, load, need, requirement } from '../support/asked-of-systems';

// Each case loads a model and asks a solver several questions; a busy machine takes its time.
vi.setConfig({ testTimeout: 60_000 });

const answers = async (body: string): Promise<{ refine: string; tree: string; open: string; single: boolean | null }> => {
  const model = await load(body);
  const [r] = (await refinementReport(model)).groups;
  const [t] = (await faultTreeReport(model)).groups;
  return {
    refine: r!.outcome,
    tree: `${t!.outcome} ${t!.cutSets.map((c) => `{${c.events.map((e) => e.split('::').at(-1)!.replace(/ .*/, '')).sort().join(', ')}}`).sort().join(' ')}`.trim(),
    single: t!.singlePointOfFailure,
    open: t!.undecided.map((u) => u.detail).join('\n'),
  };
};

/** Where the part and the system are: the types beside C, the system asked, its type, the part as that names it, and who promises. */
interface Place { name: string; types: string; system: string; type: string; part: string; by: string }
const PLACES: readonly Place[] = [
  { name: 'a part of the system', types: 'part def S { part a : C; } part s0 : S;', system: 's0', type: 'S', part: 'a', by: 'S::a' },
  { name: 'a part of the system, promised of the usage', types: 'part def S { part a : C; } part s0 : S;', system: 's0', type: 'S', part: 'a', by: 's0.a' },
  { name: 'a promise of the definition', types: 'part def S { part a : C; } part s0 : S;', system: 's0', type: 'S', part: 'a', by: 'C' },
  { name: 'the type of the system', types: 'part def S { part a : C; }', system: 'S', type: 'S', part: 'a', by: 'S::a' },
  { name: 'a redefined part', types: 'part def S0 { part a : C; } part def S :> S0 { part a2 :>> a; }', system: 'S', type: 'S', part: 'a2', by: 'S::a2' },
  { name: 'a part of a special type', types: 'part def D :> C; part def S { part a : D; } part s0 : S;', system: 's0', type: 'S', part: 'a', by: 'S::a' },
  { name: 'a part one level further down', types: 'part def M { part a : C; } part def S { part m : M; } part s0 : S;', system: 's0', type: 'S', part: 'm.a', by: 'M::a' },
  { name: 'a system one level further down', types: 'part def S { part a : C; } part def T { part s1 : S; }', system: 'T::s1', type: 'S', part: 'a', by: 'S::a' },
  { name: 'two parts of the type', types: 'part def S { part a : C; part b : C; } part s0 : S;', system: 's0', type: 'S', part: 'a', by: 'S::a' },
];
const model = (relation: string, at: Place, promises: readonly string[], owed: string): string =>
  `part def C { attribute x : Real; attribute z : Real; ${relation} } ${at.types} ${promises.map((p, i) => `${requirement(`p${i}`, 'C', need(p))} satisfy p${i} by ${at.by};`).join(' ')} ${requirement('Top', at.type, need(owed.replace(/\b[xz]\b/, (v) => `x.${at.part}.${v}`)))} satisfy Top by ${at.system};`;

describe.each([['bind', 'bind z = x;'], ['bind, the other way about', 'bind x = z;'], ['flow', 'flow from x to z;']])('a %s inside the type of a part', (_, relation) => {
  it.each(PLACES.map((p) => [p.name, p] as const))('is read of %s', async (_name, at) => {
    const ask = async (promises: readonly string[], owed: string): Promise<string[]> => { const a = await answers(model(relation, at, promises, owed)); return [a.refine, a.tree]; };
    expect(await ask(['x.x <= 5.0'], 'z <= 5.0')).toEqual(['refined', 'cut-sets {p0}']);
    expect(await ask(['x.x <= 5.0'], 'z <= 4.0')).toEqual(['not-refined', 'top-event-open']);
    expect(await ask(['x.x >= 3.0', 'x.z <= 1.0'], 'x >= 0.0')).toEqual(['vacuous', 'vacuous']);
    expect(await ask(['x.x <= 5.0', 'x.z <= 5.0'], 'z <= 5.0')).toEqual(['refined', 'cut-sets {p0, p1}']);
  });
  it.each(['S::', 's0.'])('and what another part assumes is met or not by way of it, of %sa', async (of) => {
    const compose = async (most: string): Promise<string[]> => {
      const { result } = await composeReport(await load(`part def C { attribute x : Real; attribute z : Real; ${relation} } part def D { attribute t : Real; } part def S { part a : C; part d : D; bind d.t = a.z; } part s0 : S; ${requirement('p0', 'C', need('x.x <= 5.0'))} satisfy p0 by ${of}a; ${requirement('Of', 'D', assume(`x.t <= ${most}`), need('x.t <= 9.0'))} satisfy Of by ${of}d;`));
      return result!.rows.filter((r) => r.contract.qualifiedName.endsWith('::Of')).map((r) => r.outcome);
    };
    expect([await compose('5.0'), await compose('4.0')]).toEqual([['discharged'], ['refuted']]);
  });
});

describe('what a part asserts, where one of its promises has failed', () => {
  const at = PLACES[0]!;
  it.each(PLACES.map((p) => [p.name, p] as const))('is kept to by a cut set, of %s', async (_name, place) => {
    const a = await answers(model('assert constraint { z == x }', place, ['x.x <= 5.0', 'x.z <= 5.0'], 'z <= 5.0'));
    // {p1} alone is left open, so nothing is claimed about single points of failure.
    expect([a.refine, a.tree, a.single]).toEqual(['refined', 'cut-sets {p0, p1}', null]);
    expect(a.open).toContain('{p1} was not decided');
    expect(a.open).toContain('`z == x`');
  });
  it('and leaves a cut set there is with it', async () => {
    const a = await answers(model('assert constraint { z == x + 1.0 }', at, ['x.x <= 5.0', 'x.z <= 9.0'], 'x <= 5.0'));
    expect([a.refine, a.tree]).toEqual(['refined', 'cut-sets {p0}']);
  });
  it('and leaves the tree open where it is not read, while the proof stands', async () => {
    const a = await answers(model('assert constraint { z % 8.0 == x }', at, ['x.x <= 5.0', 'x.z <= 5.0'], 'z <= 5.0'));
    expect([a.refine, a.tree]).toEqual(['refined', 'inconclusive']);
  });
});

describe('a value read by the name it is written under', () => {
  it.each([['redefined in the heir', 'part :>> c;', 'c'], ['under another name', 'part c2 :>> c;', 'c2']])('a bind of the general type to a value its heir gives anew is of each heir by itself: %s', async (_, again, c) => {
    const { result } = await composeReport(await load(`part def C { attribute y : Real; attribute u : Real; } part def N { attribute g0 : Real; attribute g1 : Real; }
      part def S0 { part c : C; attribute t : Real; part n : N; bind n.g0 = c.y; bind n.g1 = t; } part def S :> S0 { ${again} attribute :>> t = ${c}.y + ${c}.u; } part s1 : S;
      ${requirement('p0', 'C', need('x.y <= x.u'))} satisfy p0 by s1.${c}; ${requirement('p1', 'C', need('x.u == 0.0'))} satisfy p1 by S::${c};
      ${requirement('Of', 'N', assume('x.g0 + x.g1 < 2.0'), need('x.g0 == x.g0'))} satisfy Of by S::n;`));
    // p0 is promised of s1 alone: another S may have y = 1.
    const said = result!.rows.filter((r) => r.contract.qualifiedName.endsWith('::Of')).map((r) => `${r.part!.qualifiedName.replace('P::', '')} ${r.outcome}`);
    expect(said.sort()).toEqual(['S0::n open', 'S::n refuted', 's1::n discharged']);
  });
  it.each([['of the part itself', 'attribute m : Real;', 'm', 'attribute :>> m = 2.0;'], ['of an attribute of the part', 'attribute v : V;', 'v.m', 'attribute :>> v { attribute :>> m = 2.0; }'], ['of a port of the part', 'port v : Pt;', 'v.m', 'port :>> v { attribute :>> m = 2.0; }']])('a number that an assertion of the part reads is held to: %s', async (_, has, m, given) => {
    const a = await answers(`attribute def V { attribute m : Real; } port def Pt { attribute m : Real; } part def C { ${has} assert constraint { ${m} <= 3.0 } } part def S { part a : C; part b : C { ${given} } attribute t : Real = a.${m} / b.${m}; } part s0 : S;
      ${requirement('p0', 'C', need(`x.${m} >= -9.0`))} satisfy p0 by S::a; ${requirement('Top', 'S', need('x.t < 4.0'))} satisfy Top by s0;`);
    // t is 3 / 2 at most, by what the parts assert alone.
    expect([a.refine, a.tree]).toEqual(['inconclusive', 'inconclusive']);
  });
  it('and what is promised in the system asked about counts, though only what is asserted there leads to it', async () => {
    const { result } = await composeReport(await load(`attribute LEAST : Real = 1.0; connection def F { end part a : C; end part b : C; assert constraint { a.y == b.y } } part def C { attribute y : Real; } part def N { attribute g : Real; }
      part def S0 { part c : C; part d : C; part n : N; bind n.g = d.y; assert constraint { d.y >= LEAST } } part def S :> S0 { connection : F connect d to c; } part s1 : S;
      ${requirement('p0', 'C', need('x.y >= 5.0'))} satisfy p0 by S::c; ${requirement('p1', 'C', need('x.y > 4.0'))} satisfy p1 by s1.c; ${requirement('Of', 'N', assume('x.g >= 3.0'), need('x.g == x.g'))} satisfy Of by S::n;`));
    // d.y is c.y there, and that is 5 or more: no counterexample, and no promise that gives it.
    expect(result!.rows.filter((r) => r.part!.qualifiedName === 'P::s1::n').map((r) => r.outcome)).toEqual(['undecided']);
  });
});
