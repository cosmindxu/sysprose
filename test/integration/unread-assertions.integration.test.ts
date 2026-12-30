/**
 * An assertion that is not read makes a counterexample unusable, in `refine`, `contracts --compose` and `fault-tree`; a proof stands.
 *
 * Worked out by hand: D asserts |q| <= 1 in one way or another, c.p is d's q, and rc assumes p <= 3 and promises y <= 1; t is c's y and has
 * to be at most 3. So every such system meets what is owed. By the promises alone it does not, as rd says only q >= 0: the tool may say
 * that it does not know, and never that it is refuted. With nothing asserted of q it is.
 */
import { describe, expect, it, vi } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

// Each loads a model, and a loaded machine needs more than 5 s for some.
vi.setConfig({ testTimeout: 60_000 });

interface Form { ofG?: string; ofD?: string; inS?: string; d?: string; beside?: string; rd?: string }
const text = ({ ofD = '', ofG = '', inS = '', d = ';', beside = '', rd = 'v.q >= 0.0' }: Form): string => `package P { private import ScalarValues::*;
  part def G { attribute q : Real; ${ofG} } part def D :> G { ${ofD} } part def C { attribute p : Real; attribute y : Real; }
  part def S { part c : C; part d : D${d} bind c.p = d.q; attribute t : Real = c.y; ${inS} } part s1 : S; ${beside}
  requirement top { subject s : S; require constraint { s.t <= 3.0 } }
  requirement rc { subject v : C; assume constraint { v.p <= 3.0 } require constraint { v.y <= 1.0 } }
  requirement rd { subject v : D; require constraint { ${rd} } }
  satisfy top by s1; satisfy rc by s1.c; satisfy rd by s1.d; }`;

const answers = async (form: Form) => {
  const model = (await loadModelText(text(form), { fileName: 'p.sysml' })).model!;
  const [refine, tree, compose] = [await refinementReport(model), await faultTreeReport(model), await composeReport(model)];
  const [group] = refine.groups;
  const row = compose.result!.rows.find((r) => r.contract.qualifiedName === 'P::rc')!;
  return { words: [group!.outcome, tree.groups[0]!.outcome, row.outcome], said: [group!.obligations.map((o) => o.detail).join(' '), tree.groups[0]!.detail, row.detail], exits: [refine.exitCode, tree.exitCode] };
};
const OPEN = ['inconclusive', 'inconclusive', 'undecided'];
const REFUTED = ['not-refined', 'top-event-open', 'refuted'];
const abs = (x: string, than = 1): string => `assert constraint { NumericalFunctions::abs(${x}) <= ${than}.0 }`;

describe('an assertion that calls a function nobody reads', () => {
  it.each<[string, Form]>([
    ['of the part', { ofD: abs('q') }],
    ['of a general of the part', { ofG: abs('q') }],
    ['of the part, beside a number', { ofD: 'attribute u : Real; assert constraint { NumericalFunctions::abs(q) <= u + 1.0 - u }' }],
    ['by another function', { ofD: 'assert constraint { RealFunctions::sqrt(q) <= 1.0 }' }],
    ['in the system', { inS: abs('d.q') }],
    ['in the package', { beside: abs('s1.d.q') }],
    ['in another part of the package', { beside: `part w { ${abs('s1.d.q')} }` }],
    ['in the package, beside a name that is nowhere', { beside: 'assert constraint { NumericalFunctions::abs(s1.d.q) <= 1.0 + foo.bar }' }],
    ['in another part, beside a name that is nowhere', { beside: 'part w { assert constraint { NumericalFunctions::abs(s1.d.q) <= 1.0 + foo.bar } }' }],
    ['by a constraint definition', { inS: 'assert constraint : Lim { in v = d.q; }', beside: 'constraint def Lim { in v : Real; NumericalFunctions::abs(v) <= 1.0 }' }],
    ['by the name of a constraint', { ofD: 'constraint ok { NumericalFunctions::abs(q) <= 1.0 }', inS: 'assert d.ok;' }],
    ['in the place of another one', { ofD: 'assert constraint lim { q <= 9.0 }', d: ' { constraint :>> lim { NumericalFunctions::abs(q) <= 1.0 } }' }],
  ])('%s leaves the question open in all three commands, and is named', async (_name, form) => {
    const { words, said, exits } = await answers(form);
    expect(words).toEqual(OPEN);
    for (const s of said) expect(s).toMatch(/abs\(|sqrt\(|Lim/);
    expect(exits).toEqual([2, 2]);
  });
  it('and is not needed for a proof, which stands and names it', async () => {
    const { words, said } = await answers({ ofD: abs('q'), rd: 'v.q <= 2.0' });
    expect([words[0], words[2]]).toEqual(['refined', 'discharged']);
    expect(said[0]).toContain('Not read here: `NumericalFunctions::abs(q) <= 1.0`');
  });
  it('of a value nothing else speaks of changes nothing', async () => {
    expect((await answers({ ofD: `attribute u : Real; ${abs('u')}` })).words).toEqual(REFUTED);
  });
  it('of a part of no such system changes nothing', async () => {
    expect((await answers({ beside: 'part w { attribute k : Real; assert constraint { NumericalFunctions::abs(k) <= 1.0 + foo.bar } }' })).words).toEqual(REFUTED);
    expect((await answers({ beside: `part def E { attribute u : Real; ${abs('u')} } part e : E;` })).words).toEqual(REFUTED);
  });
  it('of a value something else limits may leave no such part, and so no counterexample', async () => {
    // |u| <= 1 and u >= 5: there is no D.
    const { words, said } = await answers({ ofD: `attribute u : Real; ${abs('u')} assert constraint { u >= 5.0 }` });
    expect(words).toEqual(OPEN);
    expect(said[0]).toContain('whether such a system can be is not known');
  });
});

describe('two assertions of a value nothing asks about', () => {
  it.each(['4.0', 'L'])('leave no such system where they cannot both be: u < 4.0 and u >= %s, with L = 4.0', async (low) => {
    const { words } = await answers({ rd: 'v.q <= 2.0', ofD: `attribute u : Real; assert constraint { u < 4.0 } assert constraint { u >= ${low} }`, beside: 'attribute L : Real = 4.0;' });
    expect(words[2]).toBe('undecided');
    expect(words[0]).toBe('vacuous');
  });
});

describe('an assertion that is written in another place', () => {
  it.each<[string, Form]>([
    ['by the name of a constraint, in the system', { ofD: 'constraint ok { q <= 1.0 }', inS: 'assert d.ok;' }],
    ['by the name of a constraint, in the package', { ofD: 'constraint ok { q <= 1.0 }', beside: 'assert s1.d.ok;' }],
    ['by a plain constraint in the place of an asserted one', { ofD: 'assert constraint lim { q <= 9.0 }', d: ' { constraint :>> lim { q <= 1.0 } }' }],
    ['by a plain constraint in the place of one of a general', { ofG: 'assert constraint lim { q <= 9.0 }', ofD: 'constraint :>> lim { q <= 1.0 }' }],
    ['by one that is an asserted one', { ofG: 'assert constraint lim { q <= 9.0 } constraint low :> lim { q <= 1.0 }' }],
    ['in another part of the package', { beside: 'part w { assert constraint { s1.d.q <= 1.0 } }' }],
    ['in another part, by the name of a constraint', { ofD: 'constraint ok { q <= 1.0 }', beside: 'part w { assert s1.d.ok; }' }],
    ['in another part, of a reference that is this one', { beside: 'part def W { ref part x : D; assert constraint { x.q <= 1.0 } } part w : W { ref part :>> x = s1.d; }' }],
  ])('%s: it excludes every counterexample, and is no promise', async (_name, form) => {
    expect((await answers(form)).words).toEqual(OPEN);
  });
  it.each<[string, Form]>([
    ['nothing is asserted', {}],
    ['a constraint is not asserted', { ofD: 'constraint ok { q <= 1.0 }' }],
    ['a plain constraint takes the place of a plain one', { ofD: 'constraint lim { q <= 9.0 }', d: ' { constraint :>> lim { q <= 1.0 } }' }],
    ['the constraint that is named leaves room for a counterexample', { ofD: 'constraint ok { q <= 8.0 }', inS: 'assert d.ok;' }],
    ['the one in its place leaves room for a counterexample', { ofD: 'assert constraint lim { q <= 9.0 }', d: ' { constraint :>> lim { q <= 8.0 } }' }],
    ['what is asserted elsewhere is of another system', { beside: 'part s2 : S; part w { assert constraint { s2.d.q <= 1.0 } }' }],
  ])('and it is refuted where %s', async (_name, form) => {
    const { words, exits } = await answers(form);
    expect(words).toEqual(REFUTED);
    expect(exits).toEqual([1, 1]);
  });
});

describe('a number of a part nobody promises anything of', () => {
  // t = c.y + r.v, and c promises y <= 1; r has 1.0 by its type. A part with another v is no L, or one the model does not have.
  const outcome = async (L: string, S = 'ref part r : L; attribute t : Real = c.y + r.v;', more = '') => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part def L { ${L} } part def C { attribute y : Real; } part def S { ${S} part c : C; }
      requirement top { subject s : S; require constraint { s.t <= 3.0 } } requirement sub { subject v : C; require constraint { v.y <= 1.0 } } satisfy top by S; satisfy sub by S::c; ${more} }`, { fileName: 'p.sysml' });
    const [refine, tree] = [await refinementReport(model!), await faultTreeReport(model!)];
    const top = refine.groups.find((g) => g.system.qualifiedName === 'P::top')!;
    return { words: [top.outcome, tree.groups.find((g) => g.top.qualifiedName === 'P::top')!.outcome], said: top.obligations.map((o) => o.detail).join(' ') };
  };
  it.each([
    ['a default', 'attribute v : Real default = 1.0;', undefined],
    ['a default, of a part of its own', 'attribute v : Real default = 1.0;', 'part r : L; attribute t : Real = c.y + r.v;'],
  ])('is not left aside: %s', async (_name, L, S) => {
    const { words, said } = await outcome(L, S);
    expect(words).toEqual(['inconclusive', 'inconclusive']);
    expect(said).toContain('`v == 1`');
  });
  it.each([
    ['by its type', 'attribute v : Real = 1.0;', undefined],
    ['where the part is', 'attribute v : Real;', 'part r : L { attribute :>> v = 1.0; } attribute t : Real = c.y + r.v;'],
  ])('proves, where it is fixed %s and a formula of the system reads it', async (_name, L, S) => {
    expect((await outcome(L, S)).words).toEqual(['refined', 'cut-sets']);
  });
  it('and refutes where it breaks what is owed', async () => {
    const { words, said } = await outcome('attribute v : Real = 9.0;');
    expect(words).toEqual(['not-refined', 'top-event-open']);
    expect(said).toContain('P::S::r::v = 9');
  });
  it.each([
    ['something is promised of the part, as another that keeps the promise may be in its place', undefined, 'requirement ofr { subject l : L; require constraint { l.v <= 9.0 } } satisfy ofr by S::r;'],
    ['no formula reads it, but a binding', 'ref part r : L; attribute k : Real; bind k = r.v; attribute t : Real = c.y + k;', undefined],
  ])('and is left aside, and named, where %s', async (_name, S, more) => {
    const { words, said } = await outcome('attribute v : Real = 1.0;', S, more);
    expect(words).toEqual(['not-refined', 'top-event-open']);
    expect(said).toContain('it leaves `v == 1');
  });
});

describe('what a special of the system, or one part that is such a one, says of itself', () => {
  // c's m has to be 2 and may be anything below 9: not refined. What binds m == 4 to u == 3 cannot be, and is no S but one of its own.
  const of = async (more: string, asked = 'S') => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part def C { attribute m : Real; attribute u : Real = 3.0; } part def S0 { part c : C; part d : C; }
      part def S :> S0 { part :>> c { attribute :>> m = 4.0; } } ${more}
      requirement Sub { subject x : C; require constraint { x.m < 9.0 } } satisfy Sub by S0::c; requirement Top { subject x : S0; require constraint { x.c.m == 2.0 } } satisfy Top by ${asked}; }`, { fileName: 'p.sysml' });
    return [(await refinementReport(model!)).groups[0]!.outcome, (await faultTreeReport(model!)).groups[0]!.outcome];
  };
  it.each([
    ['a type', 'part def S2 :> S { bind d.u = c.m; }'],
    ['one part', 'part s1 : S { bind d.u = c.m; }'],
    ['a part of another', 'part def X { part p : S { bind d.u = c.m; } }'],
  ])('is not said of the system: %s', async (_name, more) => {
    expect(await of(more)).toEqual(['not-refined', 'top-event-open']);
  });
  it('and is said of that one', async () => {
    expect(await of('part def S2 :> S { bind d.u = c.m; }', 'S2')).toEqual(['vacuous', 'vacuous']);
  });
  it.each([
    ['nothing', ''],
    ['a type and a part of it', 'part def S2 :> S { bind d.y = c.m; } part s1 : S2;'],
    ['one part', 'part s1 : S { bind d.y = c.m; }'],
  ])('nor in a composition, where a promise speaks of the value: %s', async (_name, more) => {
    // d's y is 5 or more, and c's m is 4: there is no such s1. In S, t is at least 10.
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part def C { attribute m : Real; attribute y : Real; assert constraint { y >= 5.0 } } part def N { attribute p : Real; }
      part def S0 { part c : C; part d : C; attribute t : Real; part n : N; bind n.p = t; } part def S :> S0 { part :>> c { attribute :>> m = 4.0; } assert constraint { t == c.y + d.y } } ${more}
      requirement Need { subject x : N; assume constraint { x.p >= 2.5 } require constraint { x.p == x.p } } satisfy Need by S::n; requirement A { subject x : C; require constraint { x.y >= 3.0 } } satisfy A by S::c;
      requirement B { subject x : C; require constraint { x.y >= 0.0 } } satisfy B by S0::d; requirement M { subject x : C; require constraint { x.m <= 90.0 } } satisfy M by S0::c; }`, { fileName: 'p.sysml' });
    const rows = (await composeReport(model!)).result!.rows.filter((r) => r.part?.qualifiedName === 'P::S::n');
    expect(rows.map((r) => r.outcome)).toEqual(['discharged']);
  });
  it('and in a derived requirement too', async () => {
    const derived = async (on: string): Promise<string> => {
      const { model } = await loadModelText(`package P { private import ScalarValues::*; part def C { attribute y : Real; } part def S0 { part c : C; part d : C; } part def S :> S0 { part :>> c { attribute z : Real; } } part def S2 :> S { bind d.y = c.y; }
        requirement Top { subject x : ${on}; require constraint { x.c.y <= 1.0 } } requirement Low { subject x : ${on}; require constraint { x.d.y <= 1.0 } } derive requirement Low from Top; }`, { fileName: 'p.sysml' });
      return (await refinementReport(model!, { via: 'derive' })).groups[0]!.outcome;
    };
    expect([await derived('S'), await derived('S2')]).toEqual(['not-refined', 'refined']);
  });
});

describe('what is asserted of a value divided by 0', () => {
  // u is 0, so 1.0 / u has no value: whether a part can be of which it is asserted is not told. c.y may be 3.0, which breaks what is owed.
  const of = async (more: string): Promise<string[]> => {
    const parts = `part def C { attribute y : Real; attribute u : Real; assert constraint { u <= y } assert constraint { u == 0.0 } ${more} } part def N { attribute g : Real; }
      part def S { part c : C; part n : N; bind n.g = c.y; } requirement R { subject x : C; require constraint { x.y <= 3.0 } } satisfy R by S::c;`;
    const load = async (top: string) => (await loadModelText(`package P { private import ScalarValues::*; ${parts} ${top} }`, { fileName: 'p.sysml' })).model!;
    const whole = await load('requirement T { subject x : S; require constraint { x.c.y <= 2.0 } } satisfy T by S;');
    const linked = await load('requirement T { subject x : N; assume constraint { x.g <= 2.0 } require constraint { x.g == x.g } } satisfy T by S::n;');
    return [(await refinementReport(whole)).groups[0]!.outcome, (await faultTreeReport(whole)).groups[0]!.outcome, (await composeReport(linked)).result!.rows[0]!.outcome];
  };
  it.each([
    ['by its name', 'attribute z : Real = 1.0 / u; assert constraint { z >= 1.0 }', ['inconclusive', 'inconclusive', 'undecided']],
    ['written out', 'assert constraint { 1.0 / u >= 1.0 }', ['inconclusive', 'inconclusive', 'undecided']],
    ['where nothing is said of it', 'attribute z : Real = 1.0 / u;', ['not-refined', 'top-event-open', 'refuted']],
    ['where it is said beside `u == 0.0 or`', 'assert constraint { u == 0.0 or 1.0 / u >= 1.0 }', ['not-refined', 'top-event-open', 'refuted']],
  ])('%s', async (_name, more, outcomes) => {
    expect(await of(more)).toEqual(outcomes);
  });
});
