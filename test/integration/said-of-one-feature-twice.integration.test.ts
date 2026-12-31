/**
 * One feature that two places of the text give a value.
 *
 * A reference with a value is the feature it names (`ref part r : W = w;`), so `bind r.dia = g;` is said of the dia of w: w's
 * default gives way to it, as it does to `bind w.dia = g;`, and of two defaults that differ neither is the value. A part of two
 * types has a feature of both, with all that each says of it (KerML 7.3.2.3): where A1 has 1.0 and A2 has 2.0, `part y : A1, A2;`
 * has no one value. None of the four readers may answer from the one half it has. What nothing contradicts keeps its answer.
 */
import { describe, expect, it } from 'vitest';
import { checkConstraintsNumeric } from '../../src/semantics/solver';
import { loadModelText } from '../../src/text/load';
import { EVERY, read, type Truth } from '../support/four-readers';

const W = 'part def W { attribute dia : Real default = 1.0; }';
const S = 'part def S { attribute g : Real default = 5.0; ref part r : W; bind r.dia = g; constraint k { r.dia == 1.0 } }';
const HERE = (says: string, g = '= 5.0', w = 'part w : W;'): string => `${W} part s { attribute g : Real ${g}; ${w} ${says} constraint k { r.dia == 1.0 } constraint k2 { w.dia == 1.0 } }`;
const R = 'ref part r : W = w;';
const OPEN_HERE: Record<string, Truth> = { 's::k': '-', 's::k2': '-' };
const AFTER = 'constraint k2 { w.dia == 1.0 } constraint k3 { s.r.dia == 1.0 }';
const OPEN_AFTER: Record<string, Truth> = { k2: '-', k3: '-' };

const asSaid = async (body: string, want: Record<string, Truth>): Promise<void> => {
  const { rows } = await read(body);
  const got = Object.fromEntries(Object.keys(want).map((k) => [k, rows.get(k)?.slice(0, 4)]));
  expect(got).toEqual(Object.fromEntries(Object.entries(want).map(([k, v]) => [k, EVERY[v]])));
};

describe('a binding over a reference is said of what the reference names', () => {
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['in one part', HERE(`${R} bind r.dia = g;`), OPEN_HERE],
    ['the other way round', HERE(`${R} bind g = r.dia;`), OPEN_HERE],
    ['by another reference to it', HERE(`${R} ref part t : W = r; bind t.dia = g;`), OPEN_HERE],
    ['with a value that another binding gives', HERE(`${R} attribute h : Real = 5.0; bind g = h; bind r.dia = g;`, ''), OPEN_HERE],
    ['beside a value that is stated', HERE(`${R} bind r.dia = g;`, undefined, 'part w : W { attribute :>> dia = 14.0; }'), OPEN_HERE],
    ['of a port', 'port def Q { attribute dia : Real default = 1.0; } part s { attribute g : Real = 5.0; port w : Q; ref port r : Q = w; bind r.dia = g; constraint k { r.dia == 1.0 } constraint k2 { w.dia == 1.0 } }', OPEN_HERE],
    ['of an attribute', 'part s { attribute g : Real = 5.0; attribute w : Real default = 1.0; ref attribute r : Real = w; bind r = g; constraint k { r == 1.0 } constraint k2 { w == 1.0 } }', OPEN_HERE],
    ['of a part inside a part', `${W} part s { attribute g : Real = 5.0; part q { part w : W; } ref part r : W = q.w; bind r.dia = g; constraint k { r.dia == 1.0 } constraint k2 { q.w.dia == 1.0 } }`, OPEN_HERE],
    ['of a reference inside a part', `${W} part s { attribute g : Real = 5.0; part w : W; part q { ref part r : W = w; } bind q.r.dia = g; constraint k { q.r.dia == 1.0 } constraint k2 { w.dia == 1.0 } }`, OPEN_HERE],
    ['of a part of what it names', `${W} part def H { part i : W; } part s { attribute g : Real = 5.0; part w : H; ref part r : H = w; bind r.i.dia = g; constraint k { r.i.dia == 1.0 } constraint k2 { w.i.dia == 1.0 } }`, OPEN_HERE],
    ['two defaults, where a part says what the reference is', `${W} ${S} part w : W; part s : S { ref part :>> r = w; } ${AFTER}`, { ...OPEN_AFTER, 'S::k in s': '-' }],
    ['the same, the other way round', `${W} ${S.replace('r.dia = g', 'g = r.dia')} part w : W; part s : S { ref part :>> r = w; } ${AFTER}`, OPEN_AFTER],
    ['where a special says it', `${W} ${S} part w : W; part def S3 :> S { ref part :>> r = w; } part s : S3; ${AFTER}`, OPEN_AFTER],
    ['where a part of a special gives the other value', `${W} part def S { attribute g : Real; ref part r : W; bind r.dia = g; } part w : W; part def S1 :> S { ref part :>> r = w; } part s : S1 { attribute :>> g = 5.0; } ${AFTER}`, OPEN_AFTER],
    ['in a part of a part', `${W} ${S} part def T { part w : W; part s : S { ref part :>> r = w; } } part t : T; constraint k2 { t.w.dia == 1.0 } constraint k3 { t.s.r.dia == 1.0 }`, OPEN_AFTER],
    ['where only another part has the other value', `${W} ${S.replace('5.0', '1.0')} part w : W; part s : S { ref part :>> r = w; } part s2 : S { ref part :>> r = w; attribute :>> g = 5.0; } constraint k2 { w.dia == 1.0 }`, { k2: '-' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => asSaid(body, want), 30_000);

  const KEPT: [string, string, Record<string, Truth>][] = [
    ['of the whole part, by which each number of w is that of v', HERE(`${R} part v : W { attribute :>> dia = 5.0; } bind r = v;`), { 's::k': 'F', 's::k2': 'F' }],
    ['one that gives the same number', HERE(`${R} bind r.dia = g;`, '= 1.0'), { 's::k': 'T', 's::k2': 'T' }],
    ['one with a feature that has no value', HERE(`${R} bind g = r.dia; constraint kg { g == 1.0 }`, ''), { 's::k': 'T', 's::k2': 'T', 's::kg': 'T' }],
    ['a stated value, over a default', HERE(`${R} bind r.dia = g;`, 'default = 5.0', 'part w : W { attribute :>> dia = 14.0; }'), { 's::k': 'F', 's::k2': 'F' }],
    ['where the part gives the same number', `${W} ${S} part w : W; part s : S { ref part :>> r = w; attribute :>> g = 1.0; } ${AFTER}`, { k2: 'T', k3: 'T' }],
    ['a binding of the part itself', `${W} part s { attribute g : Real = 5.0; part w : W; bind w.dia = g; constraint k2 { w.dia == 1.0 } }`, { 's::k2': 'F' }],
  ];
  it.each(KEPT)('and is read: %s', async (_name, body, want) => asSaid(body, want), 30_000);

  const T = 'part def S { part w : W; ref part r : W = w; attribute g : Real = 5.0; }';
  const ALONE: [string, string, Record<string, Truth>][] = [
    ['another part of the type', `${W} ${T} part s : S { bind r.dia = g; } part s2 : S; constraint k { s.w.dia == 1.0 } constraint k2 { s2.w.dia == 1.0 } constraint k3 { s2.r.dia == 1.0 }`, { k: '-', k2: 'T', k3: 'T' }],
    ['another part, of a binding by a path', `${W} ${T} part v { part s : S; part q : S; bind s.r.dia = s.g; } constraint k { v.s.w.dia == 1.0 } constraint k2 { v.q.w.dia == 1.0 }`, { k: '-', k2: 'T' }],
    ['the same part of another whole', `${W} ${T} part def H { part s : S; } part t : H { part :>> s { bind r.dia = g; } } part u : H; constraint k { t.s.w.dia == 1.0 } constraint k2 { u.s.w.dia == 1.0 }`, { k: '-', k2: 'T' }],
    ['another part, whose number is the same', `${W} ${S.replace('ref part r : W;', 'part w : W; ref part r : W = w;').replace('5.0', '1.0')} part s : S { attribute :>> g = 5.0; } part s2 : S; constraint k { s.w.dia == 1.0 } constraint k2 { s2.w.dia == 1.0 }`, { k: '-', k2: 'T' }],
  ];
  it.each(ALONE)('and nothing is said of %s', async (_name, body, want) => asSaid(body, want), 30_000);

  it('a part that is one of the bound one has the binding too', async () => {
    await asSaid(`${W} part s { attribute g : Real = 5.0; part w : W; ref part r : W = w; bind r.dia = g; } part s2 :> s; constraint k { s2.w.dia == 1.0 } constraint k2 { s2.r.dia == 1.0 }`, { k: '-', k2: '-' });
  }, 30_000);

  it('and the reason names the reference, the binding and the part', async () => {
    const { why } = await read(HERE(`${R} bind r.dia = g;`));
    expect(why.get('s::k2')).toContain('`r` is `w`, and a binding of M::s gives its `dia` a value in place of the default it has, which this tool does not carry to `w`');
  }, 30_000);
});

describe('a value that a reference states itself is said of what it names', () => {
  const Q = 'constraint k { r.dia == 1.0 } constraint k2 { w.dia == 1.0 }';
  const FIVE = '{ attribute :>> dia = 5.0; }';
  const OUT = 'constraint k { s.r.dia == 1.0 } constraint k2 { w.dia == 1.0 }';
  const OPEN: Record<string, Truth> = { k: '-', k2: '-' };
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['in its body', `${W} part s { part w : W; ref part r : W = w ${FIVE} ${Q} }`, OPEN_HERE],
    ['by its type', `${W} part def W5 :> W ${FIVE} part s { part w : W; ref part r : W5 = w; ${Q} }`, OPEN_HERE],
    ['of a port', `port def P { attribute dia : Real default = 1.0; } part s { port w : P; ref port r : P = w ${FIVE} ${Q} }`, OPEN_HERE],
    ['of an item', `item def P { attribute dia : Real default = 1.0; } part s { item w : P; ref item r : P = w ${FIVE} ${Q} }`, OPEN_HERE],
    ['of a part of it', `${W} part def H { part i : W; } part s { part w : H; ref part r : H = w { part :>> i ${FIVE} } constraint k { r.i.dia == 1.0 } constraint k2 { w.i.dia == 1.0 } }`, OPEN_HERE],
    ['beside a value that is stated', `${W} part s { part w : W { attribute :>> dia = 1.0; } ref part r : W = w ${FIVE} ${Q} }`, OPEN_HERE],
    ['where a part says what it is', `${W} part def S { ref part r : W; } part w : W; part s : S { ref part :>> r = w ${FIVE} } ${OUT}`, OPEN],
    ['in the type, where a part says what it is', `${W} part def S { ref part r : W ${FIVE} } part w : W; part s : S { ref part :>> r = w; } ${OUT}`, OPEN],
    ['as another default', `${W} part def S { ref part r : W { attribute :>> dia default = 5.0; } } part w : W; part s : S { ref part :>> r = w; } ${OUT}`, OPEN],
    ['in one part, and not in another', `${W} part def S { part w : W; ref part r : W = w; } part s : S { ref part :>> r ${FIVE} } part s2 : S; constraint k { s.w.dia == 1.0 } constraint k2 { s2.w.dia == 1.0 } constraint k3 { s2.r.dia == 1.0 }`, { k: '-', k2: 'T', k3: 'T' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => asSaid(body, want), 30_000);

  const KEPT: [string, string, Record<string, Truth>][] = [
    ['the same number', `${W} part s { part w : W; ref part r : W = w { attribute :>> dia = 1.0; } ${Q} }`, { 's::k': 'T', 's::k2': 'T' }],
    ['a default, of a part that states its value', `${W} part s { part w : W { attribute :>> dia = 1.0; } ref part r : W = w { attribute :>> dia default = 5.0; } ${Q} }`, { 's::k': 'T', 's::k2': 'T' }],
    ['no value, of a part of a special type', `${W} part def W5 :> W ${FIVE} part s { part w : W5; ref part r : W = w; ${Q} }`, { 's::k': 'F', 's::k2': 'F' }],
  ];
  it.each(KEPT)('and, as before, %s', async (_name, body, want) => asSaid(body, want), 30_000);
});

describe('a part of two types that each say something of one feature', () => {
  const PO = 'port def Po { attribute dia : Real default = 0.0; attribute e : Real default = 0.0; } part def A { port p : Po; }';
  const A = (n: number, says: string): string => `part def A${n} :> A { port :>> p { ${says} } }`;
  const ONE = A(1, 'attribute :>> dia = 1.0;');
  const TWO = A(2, 'attribute :>> dia = 2.0;');
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['two values', `${PO} ${ONE} ${TWO} part y : A1, A2; constraint c { y.p.dia == 1.0 }`, { c: '-' }],
    ['the types the other way round', `${PO} ${ONE} ${TWO} part y : A2, A1; constraint c { y.p.dia == 1.0 }`, { c: '-' }],
    ['with the feature named again', `${PO} ${ONE} ${TWO} part y : A1, A2 { port :>> p; } constraint c { y.p.dia == 1.0 }`, { c: '-' }],
    ['in a definition, and in a part of a special of it', `${PO} ${ONE} ${TWO} part def Y :> A1, A2 { constraint c { p.dia == 1.0 } } part def Z :> Y; part z : Z; constraint c2 { z.p.dia == 1.0 }`, { 'Y::c': '-', c2: '-' }],
    ['in a part of a part', `${PO} ${ONE} ${TWO} part def G { part y : A1, A2; constraint c { y.p.dia == 1.0 } } part g : G; constraint c2 { g.y.p.dia == 1.0 }`, { 'G::c': '-', c2: '-' }],
    ['by the types of the feature', `${PO} port def Pa :> Po { attribute :>> dia = 1.0; } port def Pb :> Po { attribute :>> dia = 2.0; } part def A1 :> A { port :>> p : Pa; } part def A2 :> A { port :>> p : Pb; } part y : A1, A2; constraint c { y.p.dia == 1.0 }`, { c: '-' }],
    ['further down', `${PO} ${ONE} ${TWO} part def B { part a : A; } part def B1 :> B { part :>> a : A1; } part def B2 :> B { part :>> a : A2; } part y : B1, B2; constraint c { y.a.p.dia == 1.0 }`, { c: '-' }],
    ['a value that only the second states', `${PO} ${ONE} ${A(2, 'attribute :>> e = 2.0;')} part y : A1, A2; constraint c { y.p.e == 2.0 } constraint c1 { y.p.dia == 1.0 }`, { c: '-', c1: 'T' }],
    ['of an attribute with a structure', `attribute def V { attribute x : Real default = 0.0; } part def A { attribute v : V; } part def A1 :> A { attribute :>> v { attribute :>> x = 1.0; } } part def A2 :> A { attribute :>> v { attribute :>> x = 2.0; } } part y : A1, A2; part z : A2, A1; constraint c { y.v.x == 1.0 } constraint c1 { z.v.x == 2.0 }`, { c: '-', c1: '-' }],
    ['of one that a constraint of the type reads', `attribute def V { attribute hi : Real; } part def A { attribute l : V; attribute m : Real; constraint ok { m <= l.hi } } part def A1 :> A { attribute :>> l { attribute :>> hi = 9.0; } } part def A2 :> A { attribute :>> l { attribute :>> hi = 4.0; } } part y : A1, A2 { attribute :>> m = 7.0; constraint c { m <= l.hi } }`, { 'A::ok in y': '-', 'y::c': '-' }],
    ['read by an attribute', `${PO} ${ONE} ${TWO} part s { part y : A1, A2; attribute t : Real = y.p.dia; constraint c { t == 1.0 } }`, { 's::c': '-' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => asSaid(body, want), 30_000);

  const KEPT: [string, string, Record<string, Truth>][] = [
    ['the same number twice', `${PO} ${ONE} ${A(2, 'attribute :>> dia = 1.0;')} part y : A1, A2; constraint c { y.p.dia == 1.0 }`, { c: 'T' }],
    ['a value the part states itself', `${PO} ${ONE} ${TWO} part y : A1, A2 { port :>> p { attribute :>> dia = 3.0; } } constraint c { y.p.dia == 3.0 }`, { c: 'T' }],
    ['a type that says nothing of it', `${PO} part def A1 :> A; ${TWO} part y : A1, A2; constraint c { y.p.dia == 2.0 }`, { c: 'T' }],
    ['another value of the feature', `${PO} ${ONE} ${TWO} part y : A1, A2; constraint c { y.p.e == 0.0 }`, { c: 'T' }],
  ];
  it.each(KEPT)('and, as before, %s', async (_name, body, want) => asSaid(body, want), 30_000);

  // Q's `bind p.load = L` has P's `c` read in each part one by one: the p of Q3 is one of them, and its own `part :>> p` is that p.
  const Q3 = (own: string): string =>
    'part def P { attribute load : Real default = 1.0; attribute e : Real default = 0.0; attribute f : Real default = 0.0; constraint c { load + e + f <= 10.0 } } ' +
    'part def P2 :> P { attribute :>> e = 0.5; } part def P4 :> P { attribute :>> f = 20.0; } ' +
    'part def Q { attribute L : Real default = 1.0; part p : P; bind p.load = L; } part def Q2 :> Q { part :>> p : P2; } part def Q4 :> Q { part :>> p : P4; } ' +
    `part def Q3 :> Q2, Q4 { part :>> p${own} } part q1 : Q { attribute :>> L = 2.0; } part q3 : Q3;`;

  it('has one row for it, not a second one under another name', async () => {
    const { model } = await loadModelText(`package M { private import ScalarValues::*; ${Q3(';')} }`);
    const own = model!.all().find((e) => e.eClass === 'PartUsage' && model!.qualifiedName(e.ownerId!) === 'M::Q3')!;
    const rows = checkConstraintsNumeric(model!).filter((r) => r.context?.contextId === own.id || r.context?.path === 'M::Q3::p');
    expect(rows.map((r) => [r.context?.path, r.result])).toEqual([['M::Q3::p', 'unknown']]);
  });

  it('and keeps the answer of one that states both itself', async () => {
    // The two checks call it by the usage's own name, the two provers by its path.
    const { rows } = await read(Q3(' { attribute :>> e = 0.0; attribute :>> f = 0.0; }'));
    expect([rows.get('P::c in Q3::«PartUsage»'), rows.get('P::c in Q3::p')]).toEqual(['TT--', '--TT']);
  });
});
