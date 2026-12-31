/**
 * What is said over the end of a connection, over a reference, and over a feature that a path ends at.
 *
 * A definition says of its features what they are by one another (`attribute g : Real = a.dia;`), and an element that has
 * them from there reads that over its own. So what is said over an end or a reference is as open as that end or reference is:
 * where an instance connects a port of 14.0, no reading of g gives the 1.0 that the definition has. The answers are worked
 * out by hand from the text, and all four readers are asked.
 */
import { describe, expect, it, vi } from 'vitest';
import { boundsReport } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';
import { EVERY, read, type Truth } from '../support/four-readers';

// A question to the solver takes some seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const expectRows = async (body: string, want: Record<string, Truth>): Promise<void> => {
  const { rows, why } = await read(body);
  for (const [row, truth] of Object.entries(want)) expect(`${row}: ${rows.get(row)}\n${[...rows].join(' ')}\n${why.get(row) ?? ''}`).toMatch(new RegExp(`: ${EVERY[truth]}\n`));
};

const F = (says: string, kind = 'interface'): string => `${kind} def F { end a : NP; end b : NP; ${says} constraint fc { g <= 5.0 } }`;
/** A connects its n, of 1.0, and `one`, an A, has an n of 14.0. */
const A = (more = ''): string => `part def A { port n : NP; port s : NP; interface i : F connect n to s; ${more} } part one : A { port :>> n { attribute :>> dia = 14.0; } }`;

describe('what a definition says over an end is as open as the end', () => {
  // Each of these was proved of `one`, at the 1.0 of A's own n.
  const OPEN: [string, string, Record<string, Truth>][] = [
    ['an attribute', `${F('attribute g : Real = a.dia;')} ${A('constraint k { i.g <= 5.0 }')} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'A::k': '-', 'F::fc in A::i': '-' }],
    ['an attribute that reads another', `interface def F0 { end a : NP; end b : NP; attribute f : Real = a.dia; } interface def F :> F0 { attribute h : Real = f * 2.0; attribute g : Real = h - 1.0; constraint fc { g <= 5.0 } } ${A()} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['an attribute of the instance over that', `${F('attribute g : Real = a.dia;')} ${A('attribute h : Real = i.g;')} constraint k1 { one.h <= 5.0 }`, { k1: '-' }],
    ['a calculation', `${F('calc g : Real { a.dia + 1.0 }')} ${A()} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['an attribute that the interface has under another name', `${F('attribute g : Real = a.dia;')} part def A { port n : NP; port s : NP; interface i : F connect n to s { attribute gg :>> g; } } part one : A { port :>> n { attribute :>> dia = 14.0; } } constraint k1 { one.i.gg <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['a binding', `${F('attribute g : Real; bind g = a.dia;')} ${A()} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['an assertion', `${F('attribute g : Real; assert constraint { g == a.dia }')} ${A()} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['an attribute over an assertion', `${F('attribute f : Real; attribute g : Real = f + 1.0; assert constraint { f == a.dia }')} ${A()} constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['a binding of a part of it', `part def P { attribute z : Real; attribute q : Real = z + 1.0; } ${F('part inner : P; bind inner.z = a.dia; attribute g : Real = inner.q;')} ${A()} constraint k1 { one.i.inner.q <= 5.0 } constraint k2 { one.i.g <= 5.0 }`, { k1: '-', k2: '-', 'F::fc in A::i': '-' }],
    ['a flow', `${F('attribute g : Real = a.dia;', 'flow')} part def A { port n : NP; port s : NP; flow i : F from n to s; } part one : A { port :>> n { attribute :>> dia = 14.0; } } constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'F::fc in A::i': '-' }],
    ['a part end', `part def P { attribute dia : Real default = 1.0; } connection def F { end part a : P; end part b : P; attribute g : Real = a.dia; } part def A { part n : P; part s : P; connection i : F connect n to s; } part one : A { part :>> n { attribute :>> dia = 14.0; } } constraint k1 { one.i.g <= 5.0 }`, { k1: '-' }],
    ['an interface in an interface definition', `port def CP { port p : NP; } ${F('attribute g : Real = a.dia;')} interface def H { end x : CP; end y : CP; interface h : F connect x.p to y.p; attribute hg : Real = h.g; } part assy { port u : CP { port :>> p { attribute :>> dia = 14.0; } } port v : CP; interface k : H connect u to v; constraint c1 { k.h.g <= 5.0 } constraint c2 { k.hg <= 5.0 } }`, { 'assy::c1': '-', 'assy::c2': '-' }],
    ['of a retyped part', `${F('attribute g : Real = a.dia;')} ${A()} part def A2 :> A { port :>> n { attribute :>> dia = 14.0; } } part def B { part q : A2; constraint kq { q.i.g <= 5.0 } } part b : B; constraint kb { b.q.i.g <= 5.0 }`, { 'B::kq': '-', kb: '-' }],
    ['where a binding gives the instance its value', `${F('attribute g : Real = a.dia;')} part def A { port n : NP; port s : NP; interface i : F connect n to s; } part top { attribute w : Real = 14.0; part one : A; bind one.n.dia = w; constraint k1 { one.i.g <= 5.0 } }`, { 'top::k1': '-', 'F::fc in A::i': '-' }],
    ['a reference in place of an end', `part def T { ref port a : NP; attribute g : Real = a.dia; } part def A { port n : NP; part i : T { ref port :>> a = n; } constraint k { i.g <= 5.0 } } part one : A { port :>> n { attribute :>> dia = 14.0; } } constraint k1 { one.i.g <= 5.0 }`, { k1: '-', 'A::k': '-' }],
  ];
  it.each(OPEN)('%s', async (_name, body, want) => expectRows(body, want));

  it.each([
    ['by one of its interfaces', 'requirement def R { subject y : F; require constraint { y.g <= 5.0 } } requirement r : R; satisfy r by one.i;'],
    ['by the instance', 'requirement def R { subject x : A; require constraint { x.i.g <= 5.0 } } requirement r : R; satisfy r by one;'],
  ])('a requirement over it, satisfied %s, is not proved of it', async (_name, body) => {
    const { rows } = await read(`${F('attribute g : Real = a.dia;')} ${A()} ${body}`);
    // F and R by themselves are read with what the ends have by their type, 1.0.
    const itself = ['F::fc', ...(body.includes('subject y : F') ? ['R::«ConstraintUsage»'] : [])];
    expect([...rows.keys()].filter((row) => !itself.includes(row)).length).toBeGreaterThan(0);
    for (const [row, said] of rows) if (!itself.includes(row)) expect(`${row}: ${said}`).not.toMatch(/: .*T/);
  });

  it('no bound is claimed of it, and one is of the interface that has its own', async () => {
    const { model } = await loadModelText(`package M { private import ScalarValues::*; port def NP { attribute dia : Real default = 1.0; } ${F('attribute g : Real = a.dia;')} ${A()} part two { port n : NP { attribute :>> dia = 14.0; } port s : NP; interface i : F connect n to s; } }`, { fileName: 'm.sysml' });
    const of = async (measure: string): Promise<unknown[]> => (await boundsReport(model!, { measure, sense: 'both' })).bounds.map((b) => b.value ?? '-');
    expect(await of('M::one::i::g')).toEqual(['-', '-']);
    expect(await of('M::two::i::g')).toEqual([14, 14]);
  });

  // An end that a binding makes one with a port of 14.0 was read at the 1.0 of the one it is written with.
  it('and as what a binding gives it', async () =>
    expectRows(`port def NQ :> NP { attribute z : Real default = 1.0; } ${F('attribute g : Real = a.dia;')} part w { port n : NP { attribute q : Real = 1.0; } port m : NQ { attribute :>> dia = 14.0; } port s : NP; bind n = m; interface i : F connect n to s; constraint k { i.g <= 5.0 } }`, { 'w::k': '-', 'F::fc in w::i': '-' }));

  const KEPT: [string, string, Record<string, Truth>][] = [
    ['where every instance has the values of the general', `${F('attribute g : Real = a.dia;')} part def A { port n : NP; port s : NP; interface i : F connect n to s; constraint k { i.g <= 5.0 } } part one : A; constraint k1 { one.i.g <= 5.0 }`, { k1: 'T', 'A::k': 'T', 'F::fc': 'T' }],
    ['in an interface that is no other\'s general', `${F('attribute g : Real = a.dia;')} ${A()} part two { port n : NP { attribute :>> dia = 14.0; } port s : NP; interface i : F connect n to s; interface j : F connect s to n; }`, { 'F::fc': 'T', 'F::fc in two::i': 'F', 'F::fc in two::j': 'T' }],
    ['and what is not said over the port that differs', `interface def F { end a : NP; end b : NP; attribute v : Real; attribute g : Real = v; } part def A { port n : NP; port s : NP; interface i : F connect n to s; interface j : F connect s to n; attribute w : Real = 3.0; bind i.v = n.dia; bind j.v = w; } part one : A { port :>> n { attribute :>> dia = 14.0; } } constraint k1 { one.i.g <= 5.0 } constraint k2 { one.j.g <= 5.0 }`, { k1: 'F', k2: 'T' }],
  ];
  it.each(KEPT)('it is read %s', async (_name, body, want) => expectRows(body, want));
});

describe('the feature a path makes for itself hides no other', () => {
  // `connect x.n to s` in Z gives Z's x an n of its own, which says nothing: A2's n, of 14.0, is the n of an x that is an A2.
  const PARTS = `part def A { port n : NP { attribute h : Real default = 1.0; } } part def A2 :> A { port :>> n { attribute :>> h = 14.0; } }`;
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['a connection in what a definition specialises', `${PARTS} part def Z { part x : A; port s : NP; connect x.n to s; } part def Y :> Z { part :>> x : A2; } part w : Y; constraint k { w.x.n.h <= 5.0 }`, { k: 'F' }],
    ['an interface whose ends are read', `${PARTS} interface def I { end a : NP; end b : NP; attribute ab : Boolean = a.dia > b.dia; } part def Z { part x : A; port s : NP; interface i : I connect x.n to s; } part z : Z { part :>> x : A2; } constraint k { z.x.n.h <= 5.0 }`, { k: 'F' }],
    ['a connection of both', `${PARTS} part def Z { part x : A; port s : NP; connect x.n to s; } part def Y :> Z { part :>> x : A2; port t : NP; connect x.n to t; } part w : Y; constraint k { w.x.n.h <= 5.0 }`, { k: 'F' }],
    ['a binding below it, which gives one of its values', `${PARTS} part def Z { part x : A; attribute v : Real = 3.0; bind x.n.dia = v; } part def Y :> Z { part :>> x : A2; } part w : Y; constraint k { w.x.n.h <= 5.0 } constraint kd { w.x.n.dia <= 2.0 } constraint kd3 { w.x.n.dia <= 3.0 }`, { k: 'F', kd: 'F', kd3: 'T' }],
    ['two steps down', `${PARTS} part def B { part p : A; } part def B2 :> B { part :>> p : A2; } part def Z { part x : B; port s : NP; connect x.p.n to s; } part def Y :> Z { part :>> x : B2; } part w : Y; constraint k { w.x.p.n.h <= 5.0 }`, { k: 'F' }],
    ['an attribute', `part def A { attribute v : Real default = 1.0; } part def A2 :> A { attribute :>> v = 14.0; } part def Z { part x : A; attribute s : Real; connect x.v to s; } part def Y :> Z { part :>> x : A2; } part w : Y; constraint k { w.x.v <= 5.0 }`, { k: 'F' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => expectRows(body, want));

  it('and a value it is bound to beside another that is stated is no value', async () =>
    expectRows(`part def A { attribute v : Real; } part def A2 :> A { attribute :>> v = 14.0; } part def Z { part x : A; attribute w : Real = 3.0; bind x.v = w; } part def Y :> Z { part :>> x : A2; } part w : Y; constraint k { w.x.v <= 5.0 }`, { k: '-' }));
});
