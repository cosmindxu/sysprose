/**
 * W reads the x of its reference r, and an A0 has x = 1 where nothing says otherwise. By each way below the r of w, a W, is one whose x
 * is 5, or has an x of 5 itself. So "r.x is at most 2" is false of w, and holds of W at that default and no more, whether or not this
 * tool reads the way: where it does not, it says of w that it cannot tell, and takes that for no sign that W is right.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { consistencyReport, verifyModel } from '../../src/api/verification';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import { loadModelText } from '../../src/text/load';

const A = 'part def A0 { attribute x : Real default = 1.0; } part a : A0 { attribute :>> x = 5.0; } part c : A0;';
const W = `${A} part def W { ref part r : A0; constraint ok { r.x <= 2.0 } }`;
const NARROW = `${W} part def A2 :> A0 { attribute :>> x = 5.0; }`;
const D = 'attribute def D { attribute x : Real default = 1.0; } attribute k : D { attribute :>> x = 5.0; } part def W { attribute r : D; constraint ok { r.x <= 2.0 } }';
const O = `${D} part def O { attribute r : D; } part o : O { attribute :>> r { attribute :>> x = 5.0; } }`;
const P = 'port def A0 { attribute x : Real default = 1.0; } part def W { port r : A0; constraint ok { r.x <= 2.0 } }';
const DO = `${A} action def W { in ref part r : A0; constraint ok { r.x <= 2.0 } }`;
const A1 = `${W} part def A1 { ref part y : A0; } part a1 : A1 { ref part :>> y = a; }`;

const WAYS: Record<string, string> = {
  value: `${W} part w : W { ref part :>> r = a; }`,
  binding: `${W} part w : W { bind r = a; }`,
  bindingBeside: `${W} part w : W; bind w.r = a;`,
  references: `${W} part w : W { ref part :>> r ::> a; }`,
  subsets: `${W} part w : W { ref part :>> r :> a; }`,
  asserted: `${W} part w : W { assert constraint { r == a } }`,
  assertedBeside: `${W} part w : W; assert constraint { w.r == a }`,
  condition: `${W} part w : W { attribute n : Real = 3.0; ref part :>> r = if n > 2.0 ? a else c; }`,
  valueOfAReference: `${W} part def V { ref part aa : A0 = a; part w : W { ref part :>> r = aa; } } part v : V;`,
  bindingToAReference: `${W} part def V { ref part aa : A0; part w : W { bind r = aa; } } part v : V { ref part :>> aa = a; }`,
  bindingToAPart: `${W} part def V { part aa : A0; part w : W { bind r = aa; } } part v : V { part :>> aa { attribute :>> x = 5.0; } }`,
  valueOfAPart: `${W} part def V { part aa : A0; part w : W { ref part :>> r = aa; } } part v : V { part :>> aa { attribute :>> x = 5.0; } }`,
  narrower: `${NARROW} part w : W { ref part :>> r : A2; }`,
  narrowerInAType: `${NARROW} part def W2 :> W { ref part :>> r : A2; } part w : W2;`,
  narrowerInATypeAlone: `${NARROW} part def W2 :> W { ref part :>> r : A2; }`,
  body: `${W} part w : W { ref part :>> r { attribute :>> x = 5.0; } }`,
  bodyByName: `${W} part w : W { ref part :>> r { attribute :>> x = q; } } attribute q : Real = 5.0;`,
  bindingOfTheNumberBeside: `${W} part w : W; bind w.r.x = q; attribute q : Real = 5.0;`,
  bindingOfTheNumber: `${W} part w : W { bind r.x = q; } attribute q : Real = 5.0;`,
  assertedNumber: `${W} part w : W { assert constraint { r.x == 5.0 } }`,
  connection: `${W} connection def Cn { end part p : W; end part q : A0; bind p.r = q; } part w : W; connection cn : Cn connect w to a;`,
  attribute: `${D} part w : W { attribute :>> r = k; }`,
  attributeBound: `${D} part w : W { bind r = k; }`,
  attributeBoundBeside: `${D} part w : W; bind w.r = k;`,
  attributeBody: `${D} part w : W { attribute :>> r { attribute :>> x = 5.0; } }`,
  attributeOfAnother: `${O} part w : W { attribute :>> r = o.r; }`,
  attributeBoundToAnother: `${O} part w : W { bind r = o.r; }`,
  item: 'item def A0 { attribute x : Real default = 1.0; } item a : A0 { attribute :>> x = 5.0; } part def W { ref item r : A0; constraint ok { r.x <= 2.0 } } part w : W { bind r = a; }',
  port: `${P} part h { port a : A0 { attribute :>> x = 5.0; } } part w : W; bind w.r = h.a;`,
  portBody: `${P} part w : W { port :>> r { attribute :>> x = 5.0; } }`,
  action: `${DO} action w : W { in ref part :>> r = a; }`,
  actionBound: `${DO} action w : W { bind r = a; }`,
  requirement: `${W} requirement def Rq { subject v : W; require constraint { v.r.x <= 2.0 } } part w : W { bind r = a; } requirement rq : Rq;`,
  partOfItsOwn: `${A} part def W { part r : A0; constraint ok { r.x <= 2.0 } } part w : W { bind r = a; }`,
  anotherName: `${W} part w : W { ref part rr :>> r = a; }`,
  anotherPart: `${W} part a5 : A0 { attribute :>> x = 5.0; } part w : W { ref part :>> r = a5; }`,
  further: `${A1} part w : W { ref part :>> r = a1.y; }`,
  furtherBound: `${A1} part w : W { bind r = a1.y; }`,
};
/** Nobody has another: every W of the model has the 1. */
const SAME: Record<string, string> = {
  nothing: `${W} part w : W;`,
  itsLike: `${W} part w : W { ref part :>> r = c; }`,
  another: `${W} part w : W; part w0 { ref part r : A0 = a; }`,
};
const packs = (of: Record<string, string>, more = ''): string => Object.entries(of).map(([name, body]) => `package by_${name} { private import ScalarValues::*; ${body} ${more} }`).join('\n');

describe('a way to give a part of a type another part', () => {
  beforeAll(async () => { const z3 = await loadZ3(); if (z3.absent) throw new Error('z3 is a devDependency'); }, 60_000);
  const loaded = async (text: string) => { const { model } = await loadModelText(text, { fileName: 'm.sysml' }); if (model === undefined) throw new Error('not loaded'); return model; };

  it.each(['smt', 'literal'] as const)('is none by which a word of the whole type stands (%s)', async (engine) => {
    // One that asserts what a default denies, or that is not read at all, is asked by itself: nothing beside it is said.
    const apart = Object.keys(WAYS).filter((way) => way.startsWith('asserted'));
    const beside = Object.fromEntries(Object.entries({ ...WAYS, ...SAME }).filter(([way]) => !apart.includes(way)));
    const results: Awaited<ReturnType<typeof verifyModel>>['results'] = [];
    for (const some of [beside, ...apart.map((way) => ({ [way]: WAYS[way]! }))]) results.push(...(await verifyModel(await loaded(packs(some)), { engine })).results);
    const of = (way: string) => results.filter((r) => r.clause.qualifiedName.startsWith(`by_${way}::`));
    const wrong = Object.keys(WAYS).flatMap((way) => of(way).filter((r) => ['proved', 'holds-at-values'].includes(r.claim) || (r.claim === 'holds-at-default' && / in /.test(r.clause.qualifiedName))).map((r) => `${r.clause.qualifiedName}: ${r.claim}`));
    expect(wrong).toEqual([]);
    expect(Object.keys(WAYS).filter((way) => of(way).length === 0)).toEqual([]);
    expect(Object.keys(SAME).flatMap((way) => of(way).filter((r) => r.clause.qualifiedName === `by_${way}::W::ok`).map((r) => r.claim))).toEqual(Array(3).fill(engine === 'smt' ? 'proved' : 'holds-at-values'));
  }, 240_000);

  it('is none by which no W is said to meet what w meets', async () => {
    const asked = 'requirement most { subject v : W; require constraint { v.r.x >= 5.0 } }';
    const types = Object.fromEntries(Object.entries(WAYS).filter(([way]) => !way.startsWith('action')));
    const { groups } = await consistencyReport(await loaded(packs(types, asked)), { withValues: true });
    expect(groups.filter((g) => g.outcome === 'inconsistent').map((g) => g.subject?.typeQualifiedName)).toEqual([]);
    expect(groups.length).toBeGreaterThanOrEqual(Object.keys(types).length);
  }, 240_000);
});
