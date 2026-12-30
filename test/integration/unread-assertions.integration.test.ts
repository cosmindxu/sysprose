/**
 * An assertion that is not read makes a counterexample unusable, in `refine`, `contracts --compose` and `fault-tree`; a proof stands.
 *
 * Worked out by hand: D asserts |q| <= 1 in one way or another, c.p is d's q, and rc assumes p <= 3 and promises y <= 1; t is c's y and has
 * to be at most 3. So every such system meets what is owed. By the promises alone it does not, as rd says only q >= 0: the tool may say
 * that it does not know, and never that it is refuted. With nothing asserted of q it is.
 */
import { describe, expect, it } from 'vitest';
import { composeReport, faultTreeReport, refinementReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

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
  it('of a value nothing else speaks of may be one no part meets, and so leaves the question open too', async () => {
    const { words, said } = await answers({ ofD: `attribute u : Real; ${abs('u')}` });
    expect(words).toEqual(OPEN);
    for (const s of said) expect(s).toContain('whether there can be such a `P::s1` is not known: 1 statement(s) about it is not read: P::D::');
  });
  it('of a part of no such system changes nothing', async () => {
    expect((await answers({ beside: `part def E { attribute u : Real; ${abs('u')} } part e : E;` })).words).toEqual(REFUTED);
  });
  it('of a value something else limits may leave no such part, and so no counterexample', async () => {
    // |u| <= 1 and u >= 5: there is no D.
    const { words, said } = await answers({ ofD: `attribute u : Real; ${abs('u')} assert constraint { u >= 5.0 }` });
    expect(words).toEqual(OPEN);
    expect(said[0]).toContain('whether there can be such a `P::s1` is not known');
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
    ['fixed, and bound to one of the system', 'attribute v : Real = 1.0;', 'ref part r : L; attribute k : Real; bind k = r.v; attribute t : Real = c.y + k;'],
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
  it('and is left aside where something is promised of the part, as another that keeps the promise may be in its place', async () => {
    const { words, said } = await outcome('attribute v : Real = 1.0;', undefined, 'requirement ofr { subject l : L; require constraint { l.v <= 9.0 } } satisfy ofr by S::r;');
    expect(words).toEqual(['not-refined', 'top-event-open']);
    expect(said).toContain('it leaves `v == 1');
  });
});
