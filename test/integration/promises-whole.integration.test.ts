/**
 * What a promise says and of which part: a requirement with all that it inherits and all that the requirements in it say (SysML
 * 7.21.2), of a part by whatever name it goes. By `refine` and `fault-tree`; what is not read leaves the answer open, and is named.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

// Each test loads several models with the library: seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; part def C { attribute y : Real; attribute u : Real; } ${body} }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return model!;
};
const refine = async (body: string) => {
  const g = (await refinementReport(await load(body))).groups.find((x) => x.system.qualifiedName === 'P::Top')!;
  return { outcome: g.outcome, said: [g.detail, ...g.obligations.map((o) => o.detail)].join(' ') };
};
const tree = async (body: string, part = 'P::S') => {
  const g = (await faultTreeReport(await load(body))).groups.find((x) => x.top.qualifiedName === 'P::Top' && x.part.qualifiedName === part)!;
  return { outcome: g.outcome, single: g.singlePointOfFailure, sets: g.cutSets.map((s) => s.shortIds), events: g.events.map((e) => e.contract.qualifiedName) };
};
const D = 'requirement def D { subject c : C; require constraint { c.y >= 3.0 } }';
const ONE = 'part def S { part c1 : C; attribute z : Real; } satisfy P by S::c1; satisfy Top by S;';
const OWED = 'requirement Top { subject s : S; require constraint { s.c1.y >= 2.0 } }';

describe('a requirement in a requirement is part of it', () => {
  const P = 'requirement P { subject c : C; require constraint { c.y >= 3.0 } }';
  const top = (inner: string): string => `${P} ${ONE} requirement Top { subject s : S; require constraint { s.c1.y >= 2.0 } ${inner} }`;
  it('of what is owed', async () => {
    expect((await refine(top('requirement b { require constraint { s.z >= 1.0 } }'))).outcome).toBe('not-refined');
    expect((await refine(top('requirement b { require constraint { s.c1.y >= 1.0 } }'))).outcome).toBe('refined');
    expect((await refine(top('requirement b { requirement d { require constraint { s.z >= 1.0 } } }'))).outcome).toBe('not-refined');
    expect((await tree(top('requirement b { require constraint { s.z >= 1.0 } }'))).outcome).toBe('top-event-open');
  });
  it('of what is owed, where it assumes something', async () => {
    expect((await refine(top('requirement b { assume constraint { s.z >= 1.0 } require constraint { s.z >= 0.0 } }'))).outcome).toBe('refined');
    expect((await refine(top('requirement b { assume constraint { s.z >= 1.0 } require constraint { s.z >= 2.0 } }'))).outcome).toBe('not-refined');
  });
  it('of what is promised', async () => {
    expect((await refine(`${D} requirement P { subject c : C; requirement q : D; } ${ONE} ${OWED}`)).outcome).toBe('refined');
    expect((await refine(`${D} requirement P { subject c : C; requirement q { require constraint { c.y >= 1.0 } } } ${ONE} ${OWED}`)).outcome).toBe('not-refined');
    expect((await refine(`requirement def D { subject c : C; assume constraint { c.u >= 1.0 } require constraint { c.y >= 3.0 } } requirement P { subject c : C; requirement q : D; } ${ONE} ${OWED}`)).outcome).toBe('not-refined');
  });
  it('of a definition of it', async () => {
    expect((await refine(`${P} ${ONE} requirement def T { subject s : S; requirement b { require constraint { s.z >= 1.0 } } } requirement Top : T;`)).outcome).toBe('not-refined');
  });
  it.each([
    ['one only referred to', 'ref requirement b : E;', 'is only referred to'],
    ['one that may be absent', 'requirement b [0..1] : E;', 'is there [0..1] times'],
    ['one of another subject', 'requirement b : D { subject c = s.c2; }', 'is of another subject'],
    ['one named by `require`', 'require other;', 'is written elsewhere'],
  ])('and %s is not read, and named', async (_name, inner, why) => {
    const { outcome, said } = await refine(`${D} requirement def E { subject s : S; require constraint { s.z >= 1.0 } } requirement other : E; ${top(inner).replace('attribute z : Real;', 'attribute z : Real; part c2 : C;')}`);
    expect(outcome).toBe('inconclusive');
    expect(said).toContain(why);
  });
  it.each([['of its own', (l: string) => l], ['of one in it', (l: string) => `requirement b { ${l} }`]])('and so is a constraint of a definition, %s, by the value its parameter is given', async (_name, inner) => {
    const lim = (v: string): string => `constraint def Lim { in v : Real; v >= 1.0 } ${top(inner(`require constraint l : Lim { in v = ${v}; }`))}`;
    expect((await refine(lim('s.z'))).outcome).toBe('not-refined');
    expect((await refine(lim('s.c1.y'))).outcome).toBe('refined');
  });
  it('and so in a promise, where what it lacks could change the answer', async () => {
    const { outcome, said } = await refine(`${D} requirement P { subject c : C; ref requirement q : D; } ${ONE} ${OWED}`);
    expect(outcome).toBe('inconclusive');
    expect(said).toContain('is only referred to');
  });
});

describe('a promise says what it inherits', () => {
  const S = 'part def S { part c1 : C; part c2 : C; } requirement P2 { subject c : C; require constraint { c.y >= 3.0 } } requirement Top { subject s : S; require constraint { s.c1.y >= 2.0 or s.c2.y >= 2.0 } } satisfy P1 by S::c1; satisfy P2 by S::c2; satisfy Top by S;';
  it.each([
    ['by its type', `${D} requirement P1 : D;`],
    ['from what it specialises', 'requirement G { subject c : C; require constraint { c.y >= 3.0 } } requirement P1 :> G;'],
    ['through two', `${D} requirement def E :> D; requirement P1 : E;`],
    ['beside what it says', `${D} requirement P1 : D { require constraint { c.y <= 9.0 } }`],
    ['under another name of the subject', `${D} requirement P1 : D { subject d : C :>> c; require constraint { d.y <= 9.0 } }`],
  ])('%s', async (name, p1) => {
    const got = await tree(`${p1} ${S}`);
    if (name === 'under another name of the subject') expect(['cut-sets', 'inconclusive']).toContain(got.outcome);
    if (got.outcome !== 'inconclusive') expect([got.single, got.sets]).toEqual([false, [['P1', 'P2']]]);
    else expect(name).toBe('under another name of the subject');
  });
  it('and one of a kind of it made elsewhere is no event here', async () => {
    const got = await tree(`requirement P3 { subject c : C; require constraint { c.y >= 3.0 } } requirement sub : P3; part def S { part c1 : C; } part s1 : S; part s2 : S; ${OWED} satisfy P3 by s2.c1; satisfy sub by S::c1; satisfy Top by s1;`, 'P::s1');
    expect(got).toMatchObject({ outcome: 'cut-sets', sets: [['sub']], events: ['P::sub'] });
  });
  it('in a composition too', async () => {
    const { result } = await composeReport(await load(`${D} requirement P : D; part def S { part c1 : C; part n : C; bind n.u = c1.y; } requirement Need { subject n : C; assume constraint { n.u >= 2.0 } require constraint { n.y == n.y } } satisfy P by S::c1; satisfy Need by S::n;`));
    expect(result!.rows.find((r) => r.contract.qualifiedName === 'P::Need')!.outcome).toBe('discharged');
  });
});

describe('a part by another name is that part', () => {
  const P = 'requirement P { subject c : C; require constraint { c.y >= 3.0 } }';
  const by = (names: string, of = 'S::r', owed = 's.c1.y'): string => `${P} part def M { part k : C; } part def S { part c1 : C; part m : M; ${names} } requirement Top { subject s : S; require constraint { ${owed} >= 2.0 } } satisfy P by ${of}; satisfy Top by S;`;
  it.each([
    ['ref part r : C = c1;'], ['ref part r : C; bind r = c1;'], ['ref part r : C; bind c1 = r;'], ['ref part r :> c1;'], ['ref part q : C = c1; ref part r : C = q;'],
  ])('%s', async (names) => {
    expect((await refine(by(names))).outcome).toBe('refined');
    expect((await refine(by(names, 'S::c1', 's.r.y'))).outcome).toBe('refined');
  });
  it.each([['ref part r : C = m.k;'], ['ref part r : C; bind r = m.k;'], ['ref part r :> m.k;']])('%s', async (names) => {
    expect((await refine(by(names, 'S::r', 's.m.k.y'))).outcome).toBe('refined');
    expect((await refine(by(names))).outcome).toBe('not-refined');
  });
  it('and promised by both names is promised once', async () => {
    expect((await tree(by('ref part r : C = c1; satisfy P by c1;'))).events).toEqual(['P::P']);
  });
  it.each([['ref part r : C default = c1;'], ['part c2 : C; attribute k : Real; ref part r : C = if k > 1.0 ? c1 else c2;'], ['part c2 : C; ref part r : C = c1; bind r = c2;']])('which part %s is, is not told', async (names) => {
    const { outcome, said } = await refine(by(names));
    expect(outcome).toBe('inconclusive');
    expect(said).toContain('satisfy P by');
  });
  it('and one that is the same either way is that part', async () => {
    expect((await refine(by('ref part r : C = if true ? c1 else c1;'))).outcome).toBe('refined');
  });
  it('and as much in an heir that gives the part another name', async () => {
    expect((await refine(`${P} part def S0 { part c1 : C; ref part r : C = c1; } part def S :> S0 { part c2 :>> c1; } requirement Top { subject s : S; require constraint { s.c2.y >= 2.0 } } satisfy P by S0::r; satisfy Top by S;`)).outcome).toBe('refined');
  });
  it('and a reference that says no more is one of its own', async () => {
    expect((await refine(by('ref part r : C;'))).outcome).toBe('not-refined');
  });
});
