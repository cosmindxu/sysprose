/**
 * What is read through the ends of an interface, a connection, a flow, an allocation or a binding.
 *
 * An end is the feature it is connected to (KerML 7.4.6, SysML v2 7.13.2), so `a` of `interface i : F connect n to s;` has
 * the values of n. The answers are worked out by hand from the text, and all four readers are asked: the check, the numeric
 * one and both proof engines.
 */
import { describe, expect, it, vi } from 'vitest';
import { connectedAtPlaces } from '../../src/semantics/connected-ends';
import { effectiveNameOf } from '../../src/semantics/inheritance';
import { loadModelText } from '../../src/text/load';
import { parseModel, serializeModel } from '../../src/text/index';
import { verifyModel } from '../../src/api/verification';
import { EVERY, read, type Truth } from '../support/four-readers';

// A question to the solver takes some seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const DEF = (kind: string, more = ''): string => `${kind} def F { end a : NP; end b : NP; ${more}constraint low { a.dia <= 5.0 } }`;
const PORTS = 'port n : NP { attribute :>> dia = 14.0; } port s : NP { attribute :>> dia = 12.0; } port t : NP;';

describe('an end no reader follows is no value', () => {
  // The definition's own default is 1.0, and each usage here connects a port of 14.0: `low` was proved.
  const MODELS: [string, string][] = [
    ['ends redefined by a special definition', `${DEF('interface')} interface def G :> F { end :>> a; end :>> b; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['ends renamed by a special definition', `${DEF('interface')} interface def G :> F { end p :>> a; end q :>> b; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['ends of a special definition that says of none which it is', `${DEF('interface')} interface def G :> F { end p : NP; end q : NP; } part assy { ${PORTS} interface i : G connect n to s; }`],
    ['three ends', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (n, s, t); }`],
    ['three ends by name', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (a ::> n, b ::> s, c ::> t); }`],
    ['an allocation', `${DEF('allocation')} part assy { ${PORTS} allocation x : F allocate n to s; }`],
    ['an allocation with its ends in its body', `${DEF('allocation')} part assy { ${PORTS} allocation x : F { end a ::> n; end b ::> s; } }`],
    ['a flow', `${DEF('flow')} part assy { ${PORTS} flow x : F from n to s; }`],
    ['a binding', `${DEF('connection')} part assy { ${PORTS} port n2 : NP { attribute :>> dia = 14.0; } binding x : F bind n = n2; }`],
    ['a succession', `${DEF('connection')} part assy { ${PORTS} succession x : F first n then s; }`],
    ['an end subsetted in the body', `${DEF('connection')} part assy { ${PORTS} connection x : F { end a subsets n; end b references s; } }`],
    ['an end of what the usage redefines', `${DEF('interface')} part def A { ${PORTS} interface i : F connect n to s; } part b : A { interface :>> i; }`],
    ['a usage that connects nothing', `${DEF('interface')} part assy { ${PORTS} interface i : F; }`],
  ];
  it.each(MODELS)('%s', async (_name, body) => {
    const { rows } = await read(body);
    expect(rows.has('F::low')).toBe(true);
    // Read in the usage it is false or undecided; nowhere is it true but where the definition is read by itself.
    const inUse = [...rows].filter(([row]) => row !== 'F::low');
    for (const [row, said] of inUse) expect(`${row}: ${said}`).not.toMatch(/T/);
    // The definition's own row says so where no row of the usage does.
    if (inUse.length === 0) expect(rows.get('F::low')).toBe('----');
  });

  it.each(['connect i.a to i.b', 'connect i.a to s', 'connect n to i.b'])('an end connected to one of the interface itself: %s', async (ends) => {
    // A slip of the pen; the file was not loaded at all.
    const { rows } = await read(`${DEF('interface')} part assy { ${PORTS} interface i : F ${ends}; }`);
    for (const [row, said] of [...rows].filter(([r]) => r !== 'F::low')) expect(said, row).not.toMatch(ends.startsWith('connect n') ? /T/ : /[TF]/);
    expect(rows.has('F::low')).toBe(true);
  });

  it('a definition nothing uses is read with what its ends have by their types', async () => {
    expect((await read(DEF('interface'))).rows.get('F::low')).toBe('TTTT');
  });

  it('a subject, or another parameter, stands for what is given for it, and is read as its definition is', async () => {
    const { rows } = await read(`${DEF('interface')}
      requirement def R { subject x : F; require constraint c { x.a.dia <= 5.0 } }
      constraint def C { in x : F; x.a.dia <= 5.0 }
      part assy { ${N('n', '2.0')} ${N('o', '9.0')} port s : NP; interface i : F connect n to s; interface j : F connect o to s; }
      requirement r : R; satisfy r by assy.i; requirement q : R; satisfy q by assy.j;`);
    // 1.0 in F, R and C, which their ends have by their type, and by the numeric check and the provers R is asked of i and j alone; 2.0 in i and 9.0 in j. The check names the `satisfy`, the provers what it names.
    expect(Object.fromEntries(rows)).toEqual({
      'F::low': 'TTTT', 'F::low in assy::i': 'TTTT', 'F::low in assy::j': 'FFFF',
      'R::c': 'T---', 'R::c in assy::i': '--TT', 'R::c in assy::j': '--FF', 'R::c in «Satisfy»': 'FF--',
    });
  });
});

const N = (n: string, v: string): string => `port ${n} : NP { attribute :>> dia = ${v}; }`;
const F = DEF('interface');

/** What a row says: a truth every reader gives, or that none gives one. */

describe('an end is the feature it is connected to', () => {
  // a.dia <= 5.0 where nothing else is said: n is 14.0, s is 12.0, t has the 1.0 of its type.
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['in the order written', `${F} part assy { ${PORTS} interface i : F connect n to s; interface j : F connect t to n; }`, { 'F::low': 'T', 'F::low in assy::i': 'F', 'F::low in assy::j': 'T' }],
    ['by name', `${F} part assy { ${PORTS} interface i : F connect a ::> n to b ::> s; }`, { 'F::low in assy::i': 'F' }],
    ['written in the body', `${F} part assy { ${PORTS} interface i : F { end a ::> n; end b ::> s; } }`, { 'F::low in assy::i': 'F' }],
    ['three of them', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (n, s, t); connection y : F connect (t, n, s); }`, { 'F::low in assy::x': 'F', 'F::low in assy::y': 'T' }],
    ['three of them by name', `${DEF('connection', 'end c : NP; ')} part assy { ${PORTS} connection x : F connect (a ::> n, b ::> s, c ::> t); }`, { 'F::low in assy::x': 'F' }],
    ['of an allocation', `${DEF('allocation')} part assy { ${PORTS} allocation x : F allocate n to s; }`, { 'F::low in assy::x': 'F' }],
    // What a flow is from keeps its 14.0. What it goes to has 12.0 and is brought 14.0, and is open.
    ['of a flow', `${DEF('flow')} part assy { ${PORTS} flow x : F from n to s; }`, { 'F::low in assy::x': 'F' }],
    ['of a succession', `${DEF('connection')} part assy { ${PORTS} succession x : F first n then s; }`, { 'F::low in assy::x': 'F' }],
    ['redefined by a special definition', `${F} interface def G :> F { end :>> a; end :>> b; constraint big { a.dia >= 5.0 } } part assy { ${PORTS} interface i : G connect n to s; }`, { 'F::low in assy::i': 'F', 'G::big': 'F', 'G::big in assy::i': 'T' }],
    ['renamed by a special definition', `${F} interface def G :> F { end p :>> a; end q :>> b; constraint big { p.dia >= 5.0 } } part assy { ${PORTS} interface i : G connect n to s; }`, { 'F::low in assy::i': 'F', 'G::big in assy::i': 'T' }],
    ['that a special definition only counts out', `${F} interface def G :> F { end p : NP; end q : NP; constraint big { q.dia >= 13.0 } } part assy { ${PORTS} interface i : G connect n to s; }`, { 'F::low in assy::i': 'F', 'G::big in assy::i': 'F' }],
    ['at the end of a path', `${F} part def W { port w : NP; } part assy { ${N('s', '12.0')} part p : W { port :>> w { attribute :>> dia = 14.0; } } part q : W; interface i : F connect p.w to s; interface j : F connect q.w to s; }`, { 'F::low in assy::i': 'F', 'F::low in assy::j': 'T' }],
    ['as the instance has it', `${F} part def A { port n : NP; port s : NP; interface i : F connect n to s; } part one : A { port :>> n { attribute :>> dia = 14.0; } } part two : A;`, { 'F::low in A::i': '-' }],
    ['with a value of the port itself', `interface def F { end a : NP; end b : NP; constraint low { a.dia <= b.dia } } part assy { ${PORTS} interface i : F connect n to s; interface j : F connect s to n; }`, { 'F::low': 'T', 'F::low in assy::i': 'F', 'F::low in assy::j': 'T' }],
    ['of the name of what it is connected to', `${F} part assy { ${N('b', '14.0')} ${N('a', '2.0')} interface i : F connect b to a; }`, { 'F::low in assy::i': 'F' }],
    ['connected from outside', `${F} part def W { port w : NP { attribute :>> dia = 14.0; } } part x : W; part y : W; interface i : F connect x.w to y.w;`, { 'F::low in i': 'F' }],
    ['of a definition nothing states a value for', `interface def F { end a : OP; end b : OP; constraint low { a.dia <= 5.0 } } part assy { port n : OP { attribute :>> dia = 14.0; } port s : OP; interface i : F connect n to s; interface j : F connect s to n; }`, { 'F::low': '-', 'F::low in assy::i': 'F', 'F::low in assy::j': '-' }],
    ['connected to an attribute', `connection def F { end a : Real; end b : Real; constraint low { a <= 5.0 } } part assy { attribute n : Real = 14.0; attribute s : Real = 1.0; connection x : F connect n to s; connection y : F connect s to n; }`, { 'F::low in assy::x': 'F', 'F::low in assy::y': 'T' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => {
    const { rows, why } = await read(body);
    for (const [row, truth] of Object.entries(want)) expect(`${row}: ${rows.get(row)}\n${why.get(row) ?? ''}`).toMatch(new RegExp(`: ${EVERY[truth]}\n`));
  });
});

describe('a value read through an end', () => {
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['by an attribute of the definition', `interface def F { end a : NP; end b : NP; attribute gap : Real = a.dia - b.dia; constraint tight { gap <= 1.0 } } part assy { ${PORTS} interface i : F connect n to s; interface j : F connect s to n; }`, { 'F::tight': 'T', 'F::tight in assy::i': 'F', 'F::tight in assy::j': 'T' }],
    ['by that attribute from outside', `interface def F { end a : NP; end b : NP; attribute gap : Real = a.dia - b.dia; } part assy { ${PORTS} interface i : F connect n to s; constraint c { i.gap <= 1.0 } }`, { 'assy::c': 'F' }],
    ['from outside', `interface def F { end a : NP; end b : NP; } part assy { ${PORTS} interface i : F connect n to s; constraint c { i.a.dia <= 5.0 } constraint d { i.b.dia == 12.0 } }`, { 'assy::c': 'F', 'assy::d': 'T' }],
    ['connected to a port of another interface\'s end', `port def CP { port p : NP; port q : NP; } ${F} interface def H { end x : CP; end y : CP; interface h : F connect x.p to y.q; } part assy { port u : CP { port :>> p { attribute :>> dia = 14.0; } } port v : CP; interface k : H connect u to v; interface l : H connect v to u; }`, { 'F::low in H::h': '-' }],
    ['connected to a port of the end of the interface around it', `port def CP { port p : NP; port q : NP; } ${F} interface def H { end x : CP; end y : CP; constraint big { x.p.dia >= 5.0 } } part assy { port u : CP { port :>> p { attribute :>> dia = 14.0; } } port v : CP; interface k : H connect u to v { interface h : F connect x.p to y.p; interface g : F connect y.q to x.q; } constraint c { k.h.a.dia <= 5.0 } }`, { 'F::low in assy::k::h': 'F', 'F::low in assy::k::g': 'T', 'H::big': 'F', 'H::big in assy::k': 'T', 'assy::c': 'F' }],
    ['connected by the usage it is one of', `${F} part def A { ${PORTS} interface i : F connect n to s; interface j :> i; }`, { 'F::low in A::i': 'F' }],
    ['connected by what it redefines', `${F} part def A { ${PORTS} interface i : F connect n to s; } part b : A { interface :>> i; }`, { 'F::low in A::i': 'F' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => {
    const { rows, why } = await read(body);
    for (const [row, truth] of Object.entries(want)) expect(`${row}: ${rows.get(row)}\n${[...rows].join(' ')}${why.get(row) ?? ''}`).toMatch(new RegExp(`: ${EVERY[truth]}\n`));
  });
});

describe('a binding between the ends of a definition', () => {
  const DEF2 = 'interface def F { end a : NP; end b : NP; bind a.dia = b.dia; }';
  const SAID = 'constraint c { s.dia <= 5.0 } constraint d { i.b.dia <= 5.0 }';

  // s.dia is n.dia, 14.0, and not the default 1.0: c was satisfied, and proved.
  it('gives a connected port a value in place of its default, and the default is not read for it', async () => {
    const { rows, why } = await read(`${DEF2} part assy { ${N('n', '14.0')} port s : NP; interface i : F connect n to s; ${SAID} }`);
    expect([rows.get('assy::c'), rows.get('assy::d')]).toEqual(['----', '----']);
    expect(why.get('assy::c')).toContain('`i` connects `s`, and a binding of M::F gives its `dia` a value in place of the default it has');
  });

  it('changes nothing of a value that is stated', async () => {
    const { rows } = await read(`${DEF2} part assy { ${N('n', '14.0')} ${N('s', '14.0')} interface i : F connect n to s; ${SAID} }`);
    expect([rows.get('assy::c'), rows.get('assy::d')]).toEqual(['FFFF', 'FFFF']);
  });
});

describe('an end whose feature is not known is not read, and the reason is said', () => {
  const MODELS: [string, string, string, RegExp][] = [
    ['connected to nothing', `${F} part assy { ${PORTS} interface i : F; }`, 'F::low in assy::i', /nothing is connected/],
    ['connected twice', `${F} part assy { ${PORTS} interface i : F connect n to s; interface j :> i connect t to s; }`, 'F::low in assy::j', /connected to `t`, and i connects it to `n`/],
    ['of a connection there may be none of', `${F} part assy { ${PORTS} interface i : F [0..1] connect n to s; }`, 'F::low in assy::i', /multiplicity/],
    ['named out of order', `${F} part assy { ${PORTS} interface i : F connect b ::> n to a ::> s; }`, 'F::low in assy::i', /order/],
    ['given a value as well', `${F} part assy { ${PORTS} interface i : F connect n to s { attribute :>> a.dia = 20.0; } }`, 'F::low in assy::i', /redefines `a` twice/],
  ];
  it.each(MODELS)('%s', async (_name, body, row, reason) => {
    const { rows, why } = await read(body);
    expect(`${rows.get(row)} ${[...rows].join(' ')}`).toMatch(/^----/);
    expect(why.get(row)).toMatch(reason);
  });
});

describe('what a connection connects at each end, for a report that lists what it joins', () => {
  /** `a=n b=s` for the connection `x` of the text, or why it is not known. */
  const at = async (body: string): Promise<string> => {
    const { model } = await loadModelText(`package M { port def NP; requirement def R;\n${body}\n}`, { fileName: 'm.sysml' });
    const said = connectedAtPlaces(model!, model!.all().find((e) => e.declaredName === 'x')!);
    return 'why' in said ? said.why : said.places.map(({ end, to }) => `${end.map((e) => effectiveNameOf(model!, e)).find((n) => n !== undefined)}=${to.map((id) => model!.get(id)!.declaredName).join('+')}`).join(' ');
  };
  const DC = '#derivation connection def DC { end #original requirement o : R; end #derive requirement d : R; } requirement r1 : R; requirement r2 : R;';
  const PORT = 'connection def C { end a : NP; end b : NP; } port n : NP; port s : NP; port t : NP;';
  it.each<[string, string, string]>([
    ['in the order written', `${PORT} connection x : C connect n to s;`, 'a=n b=s'],
    ['by name', `${PORT} connection x : C connect a ::> n to b ::> s;`, 'a=n b=s'],
    ['written in the body', `${PORT} connection x : C { end a ::> n; end b ::> s; }`, 'a=n b=s'],
    ['three of them', `${PORT} connection def C3 { end a : NP; end b : NP; end c : NP; } connection x : C3 connect (n, s, t);`, 'a=n b=s c=t'],
    ['nothing', `${PORT} connection x : C;`, 'a= b='],
    ['a derivation', `${DC} connection x : DC connect o ::> r1 to d ::> r2;`, 'o=r1 d=r2'],
    ['a derivation with its ends named in another order', `${DC} connection x : DC connect d ::> r2 to o ::> r1;`, 'the ends are written in another order than its definition has them'],
    ['the same written in the body', `${DC} connection x : DC { end d ::> r2; end o ::> r1; }`, 'the ends are written in another order than DC has them'],
  ])('%s', async (_name, body, want) => {
    expect(await at(body)).toBe(want);
  });
});

describe('an interface written again in a special', () => {
  const SOCKETS = 'private import ScalarValues::*; port def Sock { attribute v : Real; } interface def Plug { end sup : Sock; end load : Sock; } part def Bat { port o : Sock { attribute :>> v default 12.0; } } part def Lamp { port i : Sock { attribute :>> v default 9.0; } }';
  const HOT = '{ port :>> i { attribute :>> v = 24.0; } }';
  const claims = async (text: string): Promise<string[]> => (await verifyModel((await loadModelText(text)).model!, {})).results.map((r) => r.claim);

  // Each names the lamp of 24, so the limit is broken. Read as the nearer lamp's 9 it was proved; not read is allowed.
  it.each([
    ['of its own', `part lamp : Lamp ${HOT} part def Boat { part bat : Bat; part lamp : Lamp; interface wire : Plug connect bat.o to P::lamp.i; } part b : Boat;`],
    ['it inherits', `part lamp : Lamp ${HOT} part def Hull { part lamp : Lamp; } part def Boat :> Hull { part bat : Bat; interface wire : Plug connect bat.o to P::lamp.i; } part b : Boat;`],
    ['with no dot in the path', `part lamp : Lamp ${HOT} part def Boat { part bat : Bat; part lamp : Lamp; interface wire : Plug connect bat.o to P::lamp::i; } part b : Boat;`],
    ['of a package of the same name further out', `part lamp : Lamp; package Q { package P { part lamp : Lamp ${HOT} } part def Boat { part bat : Bat; interface wire : Plug connect bat.o to P::lamp.i; } } part b : Q::Boat;`],
    ['one it imports, and not of the package', `package Other { part lamp : Lamp ${HOT} } part lamp : Lamp; part def Boat { private import Other::lamp; part bat : Bat; interface wire : Plug connect bat.o to lamp.i; } part b : Boat;`],
    ['one it has by an alias, and not of the package', `part hot : Lamp ${HOT} part lamp : Lamp; part def Boat { alias lamp for P::hot; part bat : Bat; interface wire : Plug connect bat.o to lamp.i; } part b : Boat;`],
  ])('a path by the name of the package is not that of a nearer part of the name: %s', async (_name, body) => {
    expect(await claims(`package P { ${SOCKETS} ${body} constraint own { b.wire.load.v <= 10.0 } }`)).toEqual(['inconclusive']);
  });
  it('a path by the name of what is around the connection is read', async () => {
    const hot = (path: string): string => `package P { ${SOCKETS} part def Boat { part bat : Bat; part lamp : Lamp; interface wire : Plug connect bat.o to lamp.i; } part hot : Boat { part :>> lamp ${HOT} interface :>> wire : Plug connect bat.o to ${path}; } constraint own { hot.wire.load.v <= 10.0 } }`;
    for (const path of ['lamp.i', 'P::hot.lamp.i', 'P::hot::lamp.i']) expect(await claims(hot(path)), path).toEqual(['refuted']);
    expect(await claims(serializeModel(parseModel(hot('lamp.i')).model))).toEqual(['refuted']);
  }, 60_000);
  it('is read as before once the model is saved and loaded again', async () => {
    // Save writes `P::Fast::x.p`, and the end was then not followed.
    const text = `package P { private import ScalarValues::*; port def NP { attribute dia : Real; } part def B { port p : NP; } interface def F { end a : NP; end b : NP; } part def Boat { part x : B; part y : B; interface i : F connect x.p to y.p; } part def Fast :> Boat { part :>> x { port :>> p { attribute :>> dia = 6.0; } } interface :>> i : F connect x.p to y.p; } part f : Fast; constraint own { f.i.a.dia <= 5.0 } }`;
    const said = async (t: string): Promise<(string | null)[]> => (await verifyModel((await loadModelText(t)).model!, {})).results.map((r) => r.code);
    // Of the file alone: loaded with the libraries, all of these would be written too.
    const saved = serializeModel(parseModel(text).model);
    expect(saved).toContain('P::Fast::x.p');
    const [before, after] = [await said(text), await said(saved)];
    expect(before).toEqual(['verification/refuted']);
    expect(after).toEqual(before);
  }, 60_000);
});
