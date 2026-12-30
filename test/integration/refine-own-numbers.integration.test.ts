/**
 * A number a part states for itself, and one the system has. A refinement is asked of every part that keeps its promises: a part's
 * own number proves nothing and stands against no counterexample, however it is written, and a counterexample that leaves it aside
 * says so. The system is the one asked about: where its own numbers and the promises cannot hold together there is none.
 */
import { describe, expect, it, vi } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';
import { faultTreeReport, refinementReport } from '../../src/api/verification';

// Each loads a model, and a loaded machine needs more than 5 s for some.
vi.setConfig({ testTimeout: 60_000 });

const load = async (text: string) => (await loadText(`package P { private import ScalarValues::*; ${text} }`)).model!;
const design = (ofC: string, ofS: string, promised: string, owed: string): string =>
  `part def C { attribute u : Real; ${ofC} } part def S { part c : C; part d : C; ${ofS} } part s0 : S;
   requirement rc { subject c : C; require constraint { ${promised} } } satisfy rc by S::c;
   requirement rs { subject x : S; require constraint { ${owed} } } satisfy rs by s0;`;
const asked = async (text: string) => {
  const model = await load(text);
  const [g] = (await refinementReport(model)).groups;
  const [t] = (await faultTreeReport(model)).groups;
  return { refine: g!.outcome, tree: t!.outcome, aside: g!.obligations.map((o) => o.aside ?? '').join(''), detail: g!.detail };
};

describe('a number a part states for itself', { timeout: 60_000 }, () => {
  it.each([
    ['written out', 'attribute y : Real = 3.0;', '`y == 3` of `P::s0::d`'],
    ['worked out from a number', 'attribute k : Real = 3.0; attribute y : Real = k * 1.0;', '`y == k * 1.0` of `P::s0::d`'],
    ['worked out in two steps', 'attribute k : Real = 3.0; attribute j : Real = k + 0.0; attribute y : Real = j * 1.0;', '`y == j * 1.0` of `P::s0::d`'],
  ])('is no promise, %s, and a counterexample that has another says so', async (_name, ofC, said) => {
    const r = await asked(design(ofC, '', 'c.y <= 4.0', 'x.d.y <= 4.0'));
    expect([r.refine, r.tree]).toEqual(['not-refined', 'top-event-open']);
    expect(r.aside).toContain(said);
  });
  it('keeps the formula it is worked out by where a promise speaks of it', async () => {
    // y is 2 * k and k is 2.0: no such c promises y <= 1.0, and a y of 0 beside a k of 2.0 is no counterexample.
    const text = (y: string): string => design(`attribute k : Real = 2.0; attribute y : Real = ${y};`, '', 'c.y <= 1.0', 'x.d.u <= 4.0');
    expect((await asked(text('2.0 * k'))).refine).toBe('inconclusive');
    expect((await asked(text('0.5 * k'))).refine).toBe('not-refined');
  });
  it('is not said to be left aside where the counterexample keeps it, or where it is a default', async () => {
    for (const ofC of ['attribute y : Real = 5.0;', 'attribute y : Real default = 3.0;']) {
      const r = await asked(design(ofC, '', 'c.y <= 9.0', 'x.c.y <= 4.0'));
      expect([r.refine, r.aside]).toEqual(['not-refined', '']);
    }
  });
  it('is a number of the formula that reads it beside something else', async () => {
    expect((await asked(design('attribute k : Real = 2.0; attribute y : Real = u * k;', '', 'c.u <= 2.0', 'x.c.y <= 4.0'))).refine).toBe('refined');
  });
});

describe('a number of the system that a promise cannot stand beside', { timeout: 60_000 }, () => {
  const Y = 'attribute y : Real;';
  it.each([
    ['bound to the part', 'attribute t : Real = 9.0; bind t = c.y;'],
    ['worked out', 'attribute n : Real = 4.5; attribute t : Real = n * 2.0; bind t = c.y;'],
    ['asserted', 'attribute t : Real; bind t = c.y; assert constraint { t == 9.0 }'],
  ])('leaves no such system: %s', async (_name, ofS) => {
    const r = await asked(design(Y, ofS, 'c.y <= 4.0', 'x.t <= 4.0'));
    expect([r.refine, r.tree]).toEqual(['vacuous', 'vacuous']);
    expect(r.detail).toMatch(/t == /);
  });
  it('and one it can stand beside is no matter', async () => {
    expect((await asked(design(Y, 'attribute t : Real = 3.0; bind t = c.y;', 'c.y <= 4.0', 'x.t <= 4.0'))).refine).toBe('refined');
    expect((await asked(design(Y, 'attribute t : Real default = 9.0; bind t = c.y;', 'c.y <= 4.0', 'x.t <= 4.0'))).refine).toBe('refined');
  });
});

describe('a feature named as one that another beside it redefines', { timeout: 60_000 }, () => {
  // KerML 7.3.4.5: what is redefined is not inherited, so `y` of a B is B's own y, and not the `yy` that took the place of C's.
  it.each([
    ['the redefinition first', 'attribute yy : Real :>> y = 1.0; attribute y : Real = 5.0;'],
    ['the feature first', 'attribute y : Real = 5.0; attribute yy : Real :>> C::y = 1.0;'],
  ])('is itself: %s', async (_name, body) => {
    const { model, report } = await loadText(`package P { private import ScalarValues::*; part def C { attribute y : Real; } part def B :> C { ${body} }
      part b : B; part def S { part c : B; attribute t : Real = c.y; assert constraint inS { t == 5.0 } }
      assert constraint own { b.y == 5.0 } assert constraint other { b.yy == 1.0 } part def Sub :> B { assert constraint inSub { y == 5.0 } } }`);
    expect(model).toBeDefined();
    expect(report.diagnostics.filter((d) => d.code === 'validation/constraint-violation').map((d) => d.message)).toEqual([]);
  });
  it('and where nothing else has the name, the redefinition answers to it', async () => {
    const { report } = await loadText('package P { private import ScalarValues::*; part def C { attribute y : Real; } part def B :> C { attribute yy : Real :>> y = 1.0; } part b : B; assert constraint k { b.y == 2.0 } }');
    expect(report.diagnostics.filter((d) => d.code === 'validation/constraint-violation').map((d) => d.message).join()).toContain('b.y == 2.0');
  });
});

describe('what the body of a `satisfy` says is not read, wherever it stands', () => {
  const model = (inC: string, inP: string) =>
    `package P { private import ScalarValues::*; part def C { attribute y : Real; ${inC} } part def S { part c : C; attribute t : Real; bind t = c.y; satisfy top; }
     requirement top { subject s : S; require constraint { s.t <= 5.0 } } requirement low { subject c : C; require constraint { c.y <= 4.0 } } part sys : S; ${inP} }`;
  const outcomes = async (text: string) => [...new Set((await refinementReport((await loadText(text)).model!)).groups.map((g) => g.outcome))];
  // The promise is one for `y <= -100.0` only, so it does not bound y.
  const BODY = '{ assume constraint { c.y <= -100.0 } }';
  it('in the part definition itself', async () => {
    expect(await outcomes(model('satisfy low;', ''))).toEqual(['refined']);
    expect(await outcomes(model(`satisfy low ${BODY}`, ''))).toEqual(['inconclusive']);
  });
  it('and beside it', async () => expect(await outcomes(model('', `satisfy low by C ${BODY}`))).toEqual(['inconclusive']));
});

it('a requirement in a requirement that is text alone is named beside "refined"', async () => {
  const text = (inner: string) => `part def C { attribute y : Real; } part def S { part c : C; } part s0 : S; requirement rc { subject c : C; require constraint { c.y <= 4.0 } } satisfy rc by S::c;
    requirement rs { subject x : S; require constraint { x.c.y <= 5.0 } ${inner} } satisfy rs by s0;`;
  const said = async (inner: string) => (await refinementReport(await load(text(inner)))).groups.map((g) => [g.outcome, /Not read, .*/.exec(g.detail)?.[0]]);
  expect(await said('requirement inner { doc /* shall be blue */ }')).toEqual([['refined', 'Not read, as no constraint says it: P::rs::inner']]);
  expect(await said('requirement inner { require constraint { x.c.y <= 6.0 } }')).toEqual([['refined', undefined]]);
});

it('a part written `part :>> boat { … }` has the name of what it redefines', async () => {
  const m = await load('part def B { attribute y : Real; } part def F { part boat : B; } part f : F { part :>> boat { attribute :>> y = 3.0; } } requirement low { subject b : B; require constraint { b.y <= 4.0 } } satisfy low by f.boat; requirement top { subject x : F; require constraint { x.boat.y <= 5.0 } } satisfy top by f;');
  expect((await refinementReport(m)).groups.flatMap((g) => g.components.map((c) => c.part?.qualifiedName))).toEqual(['P::f::boat']);
});
