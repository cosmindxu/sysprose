/**
 * What a part is asked that satisfies a requirement: all that the requirement says, be it written there, in a definition of it or in a
 * requirement in it (SysML 7.21.2). `verify` has a row at the part for each clause of it, under all that it assumes, wherever each is
 * written; `check` reads the same clauses there. What is not read is a row that is undecided and says why, and never one left out.
 */
import { describe, expect, it, vi } from 'vitest';
import { attachEvidence } from '../../src/api/evidence';
import { faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { pathValuesNested } from '../../src/semantics/path-values';
import { loadModelText } from '../../src/text/load';

// Each test loads several models with the library: seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const load = async (body: string) => {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return model!;
};
const rowsOf = async (body: string) => (await verifyModel(await load(body))).results.map((r) => ({ of: r.requirement?.qualifiedName ?? '', clause: r.clause.qualifiedName, text: r.expression, claim: r.claim, detail: r.detail }));
/** What is said of the clauses at `place`, each once. */
const at = async (body: string, place = 'P::c1') => (await rowsOf(body)).filter((r) => r.clause.endsWith(` in ${place}`));
const claims = async (body: string, place?: string): Promise<string[]> => (await at(body, place)).map((r) => r.claim).sort();
/** Those `check` finds at `place`, by what it reads. */
const checked = async (body: string, place = 'c1'): Promise<string[]> => checkConstraints(pathValuesNested(await load(body))).flatMap((c) => (c.instances ?? []).filter((i) => i.context === place).map((i) => i.result)).sort();

const A = 'assume constraint { c.t >= 5.0 }';
const G = 'require constraint { c.m <= 5.0 }';
const S = 'subject c : C;';
/** One requirement R, of an assumption A and a guarantee G, by where each is written. */
const WRITTEN: [string, string][] = [
  ['the guarantee in the requirement, the assumption in its definition', `requirement def D { ${S} ${A} } requirement R : D { ${G} }`],
  ['the assumption in the requirement, the guarantee in its definition', `requirement def D { ${S} ${G} } requirement R : D { ${A} }`],
  ['both in its definition', `requirement def D { ${S} ${A} ${G} } requirement R : D;`],
  ['each in a definition of its own', `requirement def D0 { ${S} ${A} } requirement def D1 :> D0 { ${G} } requirement R : D1;`],
  ['two levels up and in the requirement', `requirement def D0 { ${S} ${G} } requirement def D1 :> D0; requirement R : D1 { ${A} }`],
  ['two levels up and one', `requirement def D0 { ${S} ${G} } requirement def D1 :> D0 { ${A} } requirement R : D1;`],
  ['under another name of the subject', `requirement def D { ${S} ${G} } requirement R : D { subject d : C :>> c; assume constraint { d.t >= 5.0 } }`],
  ['in what it specialises, with its subject written again', `requirement def D { ${S} ${A} ${G} } requirement def R :> D { subject :>> c : C; }`],
  ['in its definition, with its subject written again and no type', `requirement def D { ${S} ${A} ${G} } requirement R : D { subject :>> c; }`],
];
const ONE = `requirement R { ${S} ${A} ${G} }`;
const C = 'part def C { attribute m : Real default = 9.0; attribute t : Real default = 1.0; }';
const FREE = 'part def C { attribute m : Real; attribute t : Real; }';
const PARTS: [string, string, string][] = [
  ['only what is assumed has another value there, and the guarantee is broken', `${C} part c1 : C { attribute :>> t = 7.0; }`, 'refuted'],
  ['both have, and the guarantee is met', `${C} part c1 : C { attribute :>> t = 7.0; attribute :>> m = 2.0; }`, 'proved'],
  ['only what is required has, and what is assumed is false', `${C} part c1 : C { attribute :>> m = 2.0; }`, 'vacuous'],
  // With no value, nothing is refuted; the row says so.
  ['it asserts both, and breaks the guarantee', `${FREE} part c1 : C { assert constraint { m >= 9.0 } assert constraint { t >= 6.0 } }`, 'inconclusive'],
  ['it asserts what is assumed', `${FREE} part c1 : C { assert constraint { t >= 6.0 } }`, 'inconclusive'],
  ['it asserts what is required', `${FREE} part c1 : C { assert constraint { m <= 4.0 } }`, 'proved'],
];

describe('the clauses of a requirement, wherever they are written', () => {
  describe.each(PARTS)('where %s', (_part, parts, claim) => {
    it('written in one place', async () => {
      expect(await claims(`${parts} ${ONE} satisfy R by c1;`)).toEqual([claim]);
    });
    it.each(WRITTEN)('%s', async (_where, written) => {
      expect(await claims(`${parts} ${written} satisfy R by c1;`)).toEqual([claim]);
    });
  });
  it('in a requirement usage it specialises, which is one with it: undecided, and said', async () => {
    const rows = await at(`${C} part c1 : C { attribute :>> t = 7.0; } requirement Q { ${S} ${G} } requirement R :> Q { ${A} } satisfy R by c1;`);
    expect(rows.map((r) => r.claim)).toEqual(['inconclusive']);
    expect(rows[0]!.detail).toContain('`Q` in P is one usage with `R`');
  });
  it('where the requirement binds its subject itself', async () => {
    for (const [, parts, claim] of PARTS) {
      expect(await claims(`${parts} requirement def D { ${S} ${G} } requirement R : D { subject :>> c = c1; ${A} }`, 'P::R')).toEqual([claim]);
      const own = (await rowsOf(`${parts} requirement def D { ${S} ${A} } requirement R : D { subject :>> c = c1; ${G} }`)).filter((r) => r.of === 'P::R');
      expect(own.map((r) => r.claim)).toEqual([claim]);
    }
  });
  it.each([
    ['ref part r : C = c1;', 'P::S::c1'],
    ['ref part r : C; bind r = c1;', 'P::S::c1'],
    ['ref part r :> c1;', 'P::S::r'],
  ])('of a part by another name: %s', async (name, place) => {
    const s = `${C} part def S { part c1 : C { attribute :>> t = 7.0; } ${name} }`;
    for (const [, written] of WRITTEN) expect(await claims(`${s} ${written} satisfy R by S::r;`, place)).toEqual(['refuted']);
  });
  it('of two requirements that share what they assume, each at its part', async () => {
    const two = `${C} part c1 : C { attribute :>> t = 7.0; } requirement def D { ${S} ${A} } requirement R1 : D { ${G} } requirement R2 : D { require constraint { c.m <= 10.0 } } satisfy R1 by c1; satisfy R2 by c1;`;
    expect(await claims(two)).toEqual(['proved', 'refuted']);
  });
  it('of a part that is two others, each read otherwise in one of the clauses', async () => {
    const parts = `${C} part def C1 :> C { attribute :>> t = 7.0; } part def C2 :> C { attribute :>> m = 2.0; } part c1 : C1; part c2 : C2; part c3 : C1, C2;`;
    for (const [, written] of WRITTEN) {
      const body = `${parts} ${written} satisfy R by c1; satisfy R by c2; satisfy R by c3;`;
      expect([await claims(body, 'P::c1'), await claims(body, 'P::c2'), await claims(body, 'P::c3')]).toEqual([['refuted'], ['vacuous'], ['proved']]);
    }
  });
  it('under an assumption that is not read, which is said', async () => {
    const rows = await at(`${C} part c1 : C { attribute :>> m = 9.5; } requirement warm { subject k : C = c1; require constraint { k.t >= 5.0 } } requirement def D { ${S} ${G} } requirement R : D { assume warm; } satisfy R by c1;`);
    expect(rows.map((r) => r.claim)).toEqual(['inconclusive']);
    expect(rows[0]!.detail).toContain('the assumption `warm` reads `unknown`');
    expect(rows[0]!.detail).toContain('what `warm` assumes is written elsewhere, and is not read here');
  });
  it('and one that no part differs in has one row under all that is assumed, and none where the definition writes it', async () => {
    const body = `${FREE} part c1 : C; requirement def D { ${S} require constraint { c.t >= 3.0 } } requirement R : D { ${A} } satisfy R by c1;`;
    expect((await rowsOf(body)).map((r) => [r.clause.replace('::«ConstraintUsage»', ''), r.claim])).toEqual([['P::D in P::R', 'proved']]);
  });
  it('but not one the requirement writes anew', async () => {
    const body = (l1: string): string => `${C} part c1 : C { attribute :>> m = 8.0; } requirement def D { ${S} require constraint l0 { c.m <= 5.0 } } requirement R : D { ${l1} } satisfy R by c1;`;
    expect((await at(body('require constraint l1 :>> l0 { c.m <= 50.0 }'))).map((r) => [r.text, r.claim])).toEqual([['c.m <= 50.0', 'proved']]);
    expect(await checked(body('require constraint l1 :>> l0 { c.m <= 50.0 }'))).toEqual(['satisfied']);
    expect(await claims(body('require constraint l1 { c.m <= 50.0 }'))).toEqual(['proved', 'refuted']);
  });
});

describe('a clause of a definition is the requirement\'s too, unless that writes it anew', () => {
  const parts = 'part def C { attribute y : Real; } part def S { part c1 : C; } requirement P { subject c : C; require constraint { c.y >= 3.0 } } satisfy P by S::c1; satisfy Top by S;';
  const outcome = async (l: string): Promise<string[]> => (await refinementReport(await load(`${parts} requirement def D { subject s : S; require constraint l { s.c1.y >= 5.0 } } requirement Top : D { ${l} }`))).groups.map((g) => g.outcome);
  it('and no name of its own takes that one away', async () => {
    expect(await outcome('require constraint l { s.c1.y >= 1.0 }')).toEqual(['not-refined']);
    expect(await outcome('require constraint l :>> l { s.c1.y >= 1.0 }')).toEqual(['refined']);
  });
});

describe('a requirement in the requirement is asked of the part too', () => {
  const parts = 'part def C { attribute m : Real default = 1.0; attribute n : Real default = 20.0; attribute t : Real default = 1.0; } part c1 : C { attribute :>> m = 9.0; attribute :>> n = 5.0; }';
  const D = 'requirement def D { subject k : C; attribute lim : Real default = 5.0; require constraint { k.m <= lim } }';
  /** Of R and what is in it: a definition no requirement is of is asked of every one, and of c1 with its values. */
  const at = async (body: string, place = 'P::c1') => (await rowsOf(body)).filter((r) => r.clause.endsWith(` in ${place}`) && !/^P::[DE] in /.test(r.of));
  const claims = async (body: string, place?: string): Promise<string[]> => (await at(body, place)).map((r) => r.claim).sort();
  const model = (inner: string, more = ''): string => `${parts} ${D} ${more} requirement R { ${S} require constraint { c.m <= 50.0 } ${inner} } satisfy R by c1;`;
  it.each([
    ['with no subject of its own', 'requirement b { require constraint { c.m <= 5.0 } }'],
    ['of a definition with a subject by another name', 'requirement b : D;'],
    ['with its subject given', 'requirement b : D { subject k = c; }'],
    ['with a limit of its own', 'attribute lim : Real = 50.0; requirement b { attribute lim : Real = 5.0; require constraint { c.m <= lim } }'],
    ['with a limit given anew', 'requirement b : D { attribute :>> lim = 6.0; }'],
    ['with a limit that is worked out', 'requirement b { attribute half : Real = 2.0; attribute lim : Real = half * 2.0; require constraint { c.m <= lim } }'],
    ['with a limit worked out from the part', 'requirement b { subject k : C = c; attribute lim : Real = k.n; require constraint { k.m <= lim } }'],
    ['with a limit worked out from the part by the name it has around', 'requirement b { attribute lim : Real = c.n; require constraint { c.m <= lim } }'],
    ['where it assumes what holds', 'requirement b { assume constraint { c.n <= 6.0 } require constraint { c.m <= 5.0 } }'],
    ['in a requirement in it', 'requirement a { requirement b : D; }'],
    ['with no name', 'requirement : D;'],
    ['with a limit of the package, of whose name the requirement has another', 'attribute lim2 : Real = 50.0; requirement b : E;'],
  ])('%s', async (_name, inner) => {
    const body = model(inner, 'attribute lim2 : Real = 5.0; requirement def E { subject k : C; require constraint { k.m <= lim2 } }');
    const rows = await at(body);
    expect(rows.map((r) => r.claim).sort()).toEqual(['proved', 'refuted']);
    expect(rows.find((r) => r.claim === 'refuted')!.of).toMatch(/^P::R::.* in P::c1$/);
    expect(await checked(body)).toEqual(['satisfied', 'violated']);
  });
  // SysML 7.21.2: the subject is that of the one around it "if a subject parameter is not explicitly declared".
  it.each([
    ['by the same name', 'requirement b { subject c : C; require constraint { c.m <= 5.0 } }'],
    ['by another', 'requirement b { subject k : C; require constraint { k.m <= 5.0 } }'],
  ])('and is left open where it declares a subject %s and does not say what it is', async (_name, inner) => {
    const rows = await rowsOf(model(inner));
    expect(rows.filter((r) => r.of === 'P::R::b in P::c1')).toEqual([]);
    const [open, ...more] = rows.filter((r) => r.of === 'P::R::b in P::R');
    expect([open!.claim, more.length]).toEqual(['inconclusive', 0]);
    expect(open!.detail).toContain('the requirement `b` in it declares a subject of its own and does not say what it is');
  });
  it('and is met where the part meets it', async () => {
    expect(await claims(model('requirement b : D { attribute :>> lim = 10.0; }'))).toEqual(['proved', 'proved']);
    expect(await claims(model('requirement b { assume constraint { c.n >= 6.0 } require constraint { c.m <= 5.0 } }'))).toEqual(['proved', 'proved']);
    expect(await claims(model('requirement b { subject k : C = c; attribute lim : Real = 2.0 * k.n; require constraint { k.m <= lim } }'))).toEqual(['proved', 'proved']);
  });
  it('and a name in it is that of the package, though the part has one of that name', async () => {
    const asked = (clause: string): Promise<string[]> => claims(model(`requirement b { require constraint { ${clause} } }`, 'attribute t : Real = 20.0; attribute u : Real = 1.0;').replace('c.m <= 50.0', 'c.m <= 50.0 * u'));
    expect(await asked('c.m <= t * u')).toEqual(['proved', 'proved']);
    expect(await asked('c.t == t * u')).toEqual(['proved', 'refuted']);
  });
  it('each time it is asked', async () => {
    const rows = await at(model('requirement b1 : D { attribute :>> lim = 10.0; } requirement b2 : D;'));
    expect(rows.map((r) => [r.of, r.claim])).toEqual(expect.arrayContaining([['P::R::b1 in P::c1', 'proved'], ['P::R::b2 in P::c1', 'refuted']]));
    expect(rows).toHaveLength(3);
  });
  it('by what the part asserts', async () => {
    const free = `${FREE} part c1 : C { assert constraint { m >= 9.0 } } ${D} requirement R { ${S} requirement b : D; } satisfy R by c1;`;
    expect(await claims(free)).toEqual(['inconclusive']);
    expect(await claims(free.replace('m >= 9.0', 'm <= 4.0'))).toEqual(['proved']);
  });
  it('of a definition of the requirement, and where the requirement binds its subject itself', async () => {
    expect(await claims(`${parts} ${D} requirement def T { ${S} requirement b : D; } requirement R : T; satisfy R by c1;`)).toEqual(['refuted']);
    expect(await claims(`${parts} ${D} requirement def T { ${S} requirement b : D; } requirement R : T { subject :>> c = c1; }`, 'P::R')).toEqual(['refuted']);
  });
  it('under what the requirement around it assumes', async () => {
    expect(await claims(`${parts} ${D} requirement R { ${S} assume constraint { c.t >= 5.0 } requirement b : D; } satisfy R by c1;`)).toEqual(['vacuous']);
    expect(await claims(`${parts} ${D} requirement def T { ${S} assume constraint { c.t >= 0.0 } } requirement R : T { requirement b : D; } satisfy R by c1;`)).toEqual(['refuted']);
  });
  it.each([
    ['one of another subject', 'requirement b { subject k : Q = c.q; require constraint { k.w <= 5.0 } }', 'is of another subject'],
    ['one that is only referred to', 'ref requirement b : D;', 'is only referred to'],
    ['one that may be absent', 'requirement b [0..1] : D;', 'is there [0..1] times'],
    ['one named by `require`', 'require other;', 'is written elsewhere'],
    ['one with a name that means another thing around it', 'attribute lim2 : Real = 50.0; requirement b : H::E;', '`lim2` does not name the same in `R`'],
  ])('and %s is undecided, and named', async (_name, inner, why) => {
    const body = model(inner, 'part def H { attribute lim2 : Real = 5.0; requirement def E { subject k : C; require constraint { k.m <= lim2 } } } requirement other : D;').replace('part def C {', 'part def Q { attribute w : Real = 9.0; } part def C { part q : Q;');
    const open = (await rowsOf(body)).filter((r) => r.claim === 'inconclusive');
    expect(open.map((r) => r.detail).join(' ')).toContain(why);
  });
  it('and where the requirement around it names no subject, that is said', async () => {
    const rows = await rowsOf(`${parts} ${D} requirement R { require constraint { c1.n >= 0.0 } requirement b : D; } satisfy R by c1;`);
    expect(rows.filter((r) => r.claim === 'inconclusive').map((r) => r.detail).join(' ')).toContain('no subject');
  });
});

describe('a verification case of a requirement counts what one in it comes to', () => {
  const C1 = 'part def C { attribute m : Real default = 1.0; } part c1 : C { attribute :>> m = 9.0; } part c2 : C { attribute :>> m = 2.0; }';
  const R = 'requirement def R { subject c : C; require constraint { c.m <= 50.0 } requirement b { require constraint { c.m <= 5.0 } } }';
  const of = (r: string, name = 'VC'): string => `verification def ${name} { subject c : C; objective { verify requirement ${r}; } }`;
  const verdicts = async (body: string): Promise<Record<string, string>> => Object.fromEntries((await verifyModel(await load(`${C1} ${body}`))).cases.cases.map((c) => [c.case.qualifiedName, c.verdict]));
  it.each([
    ['of the definition', `${R} satisfy R by c1; ${of('R')}`, 'fail'],
    ['of a usage of it', `${R} requirement r : R; satisfy r by c1; ${of('r')}`, 'fail'],
    ['where nothing else is required', `requirement def R { subject c : C; requirement b { require constraint { c.m <= 5.0 } } } requirement r : R; satisfy r by c1; ${of('r')}`, 'fail'],
    ['where that is met', `${R} requirement r : R; satisfy r by c2; ${of('r')}`, 'pass'],
    ['two deep', `requirement def R { subject c : C; require constraint { c.m <= 50.0 } requirement a { requirement b { require constraint { c.m <= 5.0 } } } } satisfy R by c1; ${of('R')}`, 'fail'],
    ['with a subject of its own, which is that around it, and satisfied by nothing', `requirement def R { subject c : C; require constraint { c.m <= 50.0 } requirement b { subject k : C = c; require constraint { k.m <= 0.5 } } } ${of('R')}`, 'fail'],
    ['which is one it inherits', `requirement def Q { subject c : C; require constraint { c.m <= 5.0 } } requirement def R :> Q { require constraint { c.m <= 50.0 } } satisfy R by c1; ${of('R')}`, 'fail'],
    ['which is one it inherits, and satisfied by nothing', `requirement def Q { subject c : C; require constraint { c.m <= 0.5 } } requirement r : Q { require constraint { c.m <= 50.0 } } ${of('r')}`, 'fail'],
    ['which is not read', `requirement def D { subject k : C; require constraint { k.m <= 5.0 } } requirement other : D; requirement def R { subject c : C; require constraint { c.m <= 50.0 } ref requirement b :> other; } satisfy R by c2; ${of('R')}`, 'inconclusive'],
  ])('%s', async (_name, body, want) => {
    expect(await verdicts(body)).toEqual({ 'P::VC': want });
  });
  it('and only of the part that satisfies the one it verifies', async () => {
    expect(await verdicts(`${R} requirement r1 : R; requirement r2 : R; satisfy r1 by c1; satisfy r2 by c2; ${of('r1', 'V1')} ${of('r2', 'V2')}`)).toEqual({ 'P::V1': 'fail', 'P::V2': 'pass' });
  });
  it('and so does the verdict its records give it in the file', async () => {
    const model = await load(`${C1} ${R} requirement def R2 :> R { require constraint { c.m <= 60.0 } } satisfy R2 by c1;`);
    const { records } = await verifyModel(model);
    const verdicts = (r: ReturnType<typeof attachEvidence>): Record<string, string> => Object.fromEntries(r.verdicts.map((v) => [v.element, v.verdict]));
    const want = { 'P::R': 'fail', 'P::R::b': 'fail', 'P::R2': 'fail' };
    expect(verdicts(attachEvidence(model, records))).toEqual(want);
    expect(verdicts(attachEvidence(model, records))).toEqual(want);
  });
});

describe('what a requirement gives itself is part of what it says', () => {
  const s = 'part def C { attribute y : Real; } part def S { part c1 : C; } satisfy P by S::c1; satisfy Top by S;';
  const P3 = 'requirement P { subject c : C; require constraint { c.y >= 3.0 } }';
  const outcome = async (body: string): Promise<string> => (await refinementReport(await load(`${s} ${body}`))).groups.find((g) => g.system.qualifiedName === 'P::Top')!.outcome;
  it.each([
    ['a limit that is owed', `${P3} requirement Top { subject s : S; attribute lim : Real = 2.0; require constraint { s.c1.y >= lim } }`, 'refined'],
    ['one that is too high', `${P3} requirement Top { subject s : S; attribute lim : Real = 5.0; require constraint { s.c1.y >= lim } }`, 'not-refined'],
    ['one that is promised', 'requirement P { subject c : C; attribute lim : Real = 3.0; require constraint { c.y >= lim } } requirement Top { subject s : S; require constraint { s.c1.y >= 2.0 } }', 'refined'],
    ['one that is given anew', `${P3} requirement def D { subject s : S; attribute lim : Real default = 9.0; require constraint { s.c1.y >= lim } } requirement Top : D { attribute :>> lim = 2.5; }`, 'refined'],
    ['one of a requirement in it', `${P3} requirement Top { subject s : S; attribute lim : Real = 1.0; requirement b { attribute lim : Real = 5.0; require constraint { s.c1.y >= lim } } }`, 'not-refined'],
    ['one of a requirement in it that is low enough', `${P3} requirement Top { subject s : S; attribute lim : Real = 9.0; requirement b { attribute lim : Real = 2.0; require constraint { s.c1.y >= lim } } }`, 'refined'],
    ['one that is worked out', `${P3} requirement Top { subject s : S; attribute half : Real = 1.0; attribute lim : Real = 2.0 * half; require constraint { s.c1.y >= lim } }`, 'refined'],
  ])('%s', async (_name, body, want) => {
    expect(await outcome(body)).toBe(want);
  });
  it.each([
    ['with a value', '= 9.0', ''],
    ['with none', '', ''],
    ['where the one of the part is read too', '= 9.0', 'require constraint { s.lim >= 1.0 }'],
  ])('and is not the feature of that name the part has, %s', async (_name, value, more) => {
    const part = 'part def C { attribute y : Real; } part def S { part c1 : C; attribute lim : Real; bind lim = c1.y; } satisfy P by S::c1; satisfy Top by S;';
    const model = await load(`${part} ${P3} requirement Top { subject s : S; attribute lim : Real ${value}; require constraint { s.c1.y >= lim } ${more} }`);
    expect((await refinementReport(model)).groups.map((g) => g.outcome)).toEqual(['not-refined']);
    expect((await faultTreeReport(model)).groups.map((g) => g.outcome)).toEqual(['top-event-open']);
  });
  it('and one that is a `default` is had as well: no part has another', async () => {
    expect(await outcome(`${P3} requirement Top { subject s : S; attribute lim : Real default = 2.0; require constraint { s.c1.y >= lim } }`)).toBe('refined');
  });
});
