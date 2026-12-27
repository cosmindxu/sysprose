/**
 * What a connection says of the features it connects.
 *
 * An end is the feature it is connected to (KerML 7.4.6, SysML v2 7.13.2). So what a definition says of its end is said of that
 * feature: by a binding over the ends, and by a value that the end states itself. A `default` of the feature gives way to it,
 * and is no answer where the feature is read by its own name. The answers are worked out by hand from the text, and all four
 * readers are asked.
 */
import { describe, expect, it } from 'vitest';
import { EVERY, read, type Truth } from '../support/four-readers';

const N = 'port n : NP { attribute :>> dia = 14.0; }';
/** k reads the s that `i` connects to the end b by its own name. */
const ASSY = (i: string, ports = `${N} port s : NP;`): string => `part assy { ${ports} ${i} constraint k { s.dia <= 5.0 } }`;
const I = 'interface i : F connect n to s;';
const F = (says: string, b = 'NP;', kind = 'interface'): string => `${kind} def F { end a : NP; end b : ${b} ${says} }`;
/** b of F has a dia of its own, 7.0, in place of the default of 1.0. */
const OWN = 'NP { attribute :>> dia = 7.0; }';
const AT_ONE = (s = ''): string => `part def A { port n : NP; port s : NP; ${I} constraint k { s.dia <= 5.0 } } part one : A { port :>> n { attribute :>> dia = 14.0; } ${s} } constraint k1 { one.s.dia <= 5.0 }`;
const CP = 'port def CP { port p : NP; port q : NP; }';

describe('a default gives way to what a connection says of the feature it connects', () => {
  // By the text each row is what stands beside it; `-` where the text gives the feature two values. A reader says that, or nothing.
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['a binding of whole ends', `${F('bind a = b;')} ${ASSY(I)}`, { 'assy::k': 'F' }],
    ['a binding of a part of the ends', `${CP} interface def F { end a : CP; end b : CP; bind a.p = b.p; } part assy { port n : CP { port :>> p { attribute :>> dia = 14.0; } } port s : CP; ${I} constraint k { s.p.dia <= 5.0 } }`, { 'assy::k': 'F' }],
    ['a binding in a part of the interface', `${F('part inner { bind a.dia = b.dia; }')} ${ASSY(I)}`, { 'assy::k': 'F' }],
    ['a binding, its ends named in another order', `${F('bind a.dia = b.dia;')} ${ASSY('interface i : F connect b ::> n to a ::> s;')}`, { 'assy::k': 'F' }],
    ['a binding of two stated values', `${F('bind a = b;')} ${ASSY(I, `${N} port s : NP { attribute :>> dia = 3.0; }`)}`, { 'assy::k': '-' }],
    ['a binding of a connection there may be none of', `${F('bind a = b;')} ${ASSY('interface i : F [0..1] connect n to s;')}`, { 'assy::k': '-' }],
    ['a binding, in an instance', `${F('bind a = b;')} ${AT_ONE()}`, { 'A::k in one': 'F', k1: 'F' }],
    ['a binding in an interface of an interface', `${CP} ${F('bind a.dia = b.dia;')} interface def H { end x : CP; end y : CP; interface h : F connect x.p to y.q; } part assy { port u : CP { port :>> p { attribute :>> dia = 14.0; } } port v : CP; interface j : H connect u to v; constraint k { v.q.dia <= 5.0 } }`, { 'assy::k': 'F' }],
    ['a binding in the definition an instance gives it', `${F('')} interface def G :> F { end :>> a; end :>> b; bind a.dia = b.dia; } part def A { ${N} port s : NP; ${I} } part b : A { interface :>> i : G; constraint k { s.dia <= 5.0 } } constraint k1 { b.s.dia <= 5.0 }`, { 'b::k': 'F', k1: 'F' }],
    ['a value of the end', `${F('', OWN)} ${ASSY(I, 'port n : NP; port s : NP;')}`, { 'assy::k': 'F' }],
    ['a value of the end, over another one', `${F('', OWN)} ${ASSY(I, 'port n : NP; port s : NP { attribute :>> dia = 3.0; }')}`, { 'assy::k': '-' }],
    ['a value the end has by its type', `port def NQ :> NP { attribute :>> dia = 7.0; } ${F('', 'NQ;')} ${ASSY(I, 'port n : NP; port s : NP;')}`, { 'assy::k': 'F' }],
    ['a value of the end, in an instance', `${F('', OWN)} ${AT_ONE('port :>> s { attribute :>> dia default = 3.0; }')}`, { 'A::k in one': 'F', k1: 'F' }],
    ['a value the usage gives its end', `${F('')} ${ASSY('interface i : F connect n to s { attribute :>> b.dia = 7.0; }')}`, { 'assy::k': 'F' }],
    ['a value of the end of a flow', `${F('', OWN, 'flow')} ${ASSY('flow i : F from n to s;')}`, { 'assy::k': 'F' }],
    ['a value of the end of an allocation', `${F('', OWN, 'allocation')} ${ASSY('allocation i : F allocate n to s;')}`, { 'assy::k': 'F' }],
    ['a value of the end of an allocation kept as written', `${F('', OWN, 'allocation')} ${ASSY('allocation i : F { end a ::> n; end b ::> s; }')}`, { 'assy::k': 'F' }],
    ['a value of the end of a binding', `${F('', OWN, 'connection')} ${ASSY('binding i : F bind n = s;', 'port n : NP; port s : NP;')}`, { 'assy::k': 'F' }],
    ['a value of the end of an interface in an interface', `${CP} ${F('', OWN)} interface def H { end x : CP; end y : CP; interface h : F connect x.p to y.q; } part assy { port u : CP; port v : CP; interface j : H connect u to v; constraint k { v.q.dia <= 5.0 } }`, { 'assy::k': 'F' }],
  ];
  const asSaid = async (body: string, want: Record<string, Truth>): Promise<void> => {
    const { rows, why } = await read(body);
    for (const [row, truth] of Object.entries(want)) {
      expect(rows.has(row), `${row} of ${[...rows].join(' ')}`).toBe(true);
      expect(`${row}: ${rows.get(row)}\n${why.get(row) ?? ''}`).toMatch(new RegExp(`: [-${truth}]{4}\n`));
    }
  };
  it.each(MODELS)('%s', async (_name, body, want) => asSaid(body, want));

  // These never gave a wrong answer: what gives the value is one attribute, or is said in the usage itself.
  const BEFORE: [string, string, Record<string, Truth>][] = [
    ['a binding of a value of the ends', `${F('bind a.dia = b.dia;')} ${ASSY(I)}`, { 'assy::k': 'F' }],
    ['a binding to an attribute of the interface', `${F('attribute w : Real = 9.0; bind b.dia = w;')} ${ASSY(I, 'port n : NP; port s : NP;')}`, { 'assy::k': 'F' }],
    ['a binding to an attribute over the other end', `${F('attribute w : Real = a.dia; bind b.dia = w;')} ${ASSY(`${I} attribute g : Real = s.dia; constraint kg { g <= 5.0 }`)}`, { 'assy::k': 'F', 'assy::kg': 'F' }],
    ['a binding in the usage', `${F('')} ${ASSY('interface i : F connect n to s { bind a = b; }')}`, { 'assy::k': 'F' }],
    ['a binding beside the usage', `${F('')} ${ASSY(`${I} bind i.a = i.b;`)}`, { 'assy::k': 'F' }],
    ['a binding beside a default of the instance', `${F('bind a.dia = b.dia;')} ${AT_ONE('port :>> s { attribute :>> dia default = 3.0; }')}`, { 'A::k in one': 'F', k1: 'F' }],
    ['a value the usage gives its end in place', `${F('')} ${ASSY('interface i : F { end :>> a ::> n; end :>> b ::> s { attribute :>> dia = 7.0; } }')}`, { 'assy::k': 'F' }],
    ['parts and their masses', `part def P { attribute m : Real default = 1.0; } connection def F { end part a : P; end part b : P; bind a.m = b.m; } part assy { part n : P { attribute :>> m = 14.0; } part s : P; connection i : F connect n to s; constraint k { s.m <= 5.0 } }`, { 'assy::k': 'F' }],
    ['attributes', 'connection def F { end attribute a : Real; end attribute b : Real; bind a = b; } part assy { attribute n : Real = 14.0; attribute s : Real default = 1.0; connection i : F connect n to s; constraint k { s <= 5.0 } }', { 'assy::k': 'F' }],
  ];
  it.each(BEFORE)('and, as before, %s', async (_name, body, want) => asSaid(body, want));

  const KEPT: [string, string, Record<string, Truth>][] = [
    ['another value of that feature', `${F('bind a.dia = b.dia;')} part assy { ${N} port s : NP { attribute h : Real = 2.0; } ${I} constraint k { s.h <= 5.0 } }`, { 'assy::k': 'T' }],
    ['a value beside a default of the end', `${F('', 'NP { attribute :>> dia default = 7.0; }')} ${ASSY(I, 'port n : NP; port s : NP { attribute :>> dia = 3.0; }')}`, { 'assy::k': 'T' }],
    ['a value the end has as well', `port def NQ :> NP { attribute :>> dia = 7.0; } ${F('', 'NQ;')} ${ASSY(I, 'port n : NP; port s : NQ;')}`, { 'assy::k': 'F' }],
    ['a value that a binding gives again', `${F('bind a = b;')} ${ASSY(I, `${N} port s : NP { attribute :>> dia = 14.0; }`)}`, { 'assy::k': 'F' }],
    ['the feature at the other end', `${F('', OWN)} part assy { port n : NP; port s : NP; ${I} constraint k { n.dia <= 5.0 } }`, { 'assy::k': 'T' }],
    ['another port of the one that is connected', `${CP} ${F('bind a.dia = b.dia;')} interface def H { end x : CP; end y : CP; interface h : F connect x.p to y.q; } part assy { port u : CP { port :>> p { attribute :>> dia = 14.0; } } port v : CP; interface j : H connect u to v; constraint k { v.p.dia <= 5.0 } }`, { 'assy::k': 'T' }],
  ];
  it.each(KEPT)('%s is still read', async (_name, body, want) => {
    const { rows, why } = await read(body);
    for (const [row, truth] of Object.entries(want)) expect(`${row}: ${rows.get(row)}\n${why.get(row) ?? ''}`).toMatch(new RegExp(`: ${EVERY[truth]}\n`));
  });

  it('and the reason names the connection and what says it', async () => {
    const bound = await read(`${F('bind a.dia = b.dia;')} ${ASSY(I)}`);
    expect(bound.why.get('assy::k')).toContain('`i` connects `s`, and a binding of M::F gives its `dia` a value in place of the default it has, which this tool does not carry to `s`, so no relation that reads it is read');
    const stated = await read(`${F('', OWN)} ${ASSY(I)}`);
    expect(stated.why.get('assy::k')).toContain('`i` connects `s` to the end `b` of M::F, which gives its `dia` a value of its own in place of the default it has, and this tool does not read which one holds');
  });
});

describe('a special definition with a binding over the ends it inherits', () => {
  // a is n, of 14.0, and b is s, of 12.0. A binding in J made J's own copy of the end, and what J and F say was not read in `i`.
  const DEF = 'interface def F { end a : NP; end b : NP; constraint low { a.dia <= 5.0 } }';
  const USE = (i = 'interface i : J connect n to s;', s = '12.0'): string => `part assy { ${N} port s : NP { attribute :>> dia = ${s}; } ${i} }`;
  const H = 'attribute h : Real; bind h = a.dia; constraint top { h <= 5.0 }';
  const MODELS: [string, string, Record<string, Truth>][] = [
    ['to an attribute', `${DEF} interface def J :> F { ${H} } ${USE()}`, { 'F::low in assy::i': 'F', 'J::top in assy::i': 'F' }],
    ['to an attribute with a default', `${DEF} interface def J :> F { attribute h : Real default = 9.0; bind h = a.dia; constraint top { b.dia <= 5.0 } constraint gap { a.dia - b.dia == 2.0 } } ${USE()}`, { 'F::low in assy::i': 'F', 'J::top in assy::i': 'F', 'J::gap in assy::i': 'T' }],
    ['between its ends', `${DEF} interface def J :> F { bind b.dia = a.dia; constraint top { b.dia <= 5.0 } } ${USE(undefined, '14.0')}`, { 'F::low in assy::i': 'F', 'J::top in assy::i': 'F' }],
    ['in two steps', `${DEF} interface def J1 :> F { ${H} } interface def J :> J1 { attribute w : Real; bind w = b.dia; constraint sum { h + w == 26.0 } } ${USE()}`, { 'F::low in assy::i': 'F', 'J1::top in assy::i': 'F', 'J::sum in assy::i': 'T' }],
    ['with the ends in the body', `${DEF} interface def J :> F { ${H} } ${USE('interface i : J { end a ::> n; end b ::> s; }')}`, { 'F::low in assy::i': 'F', 'J::top in assy::i': 'F' }],
    ['with the ends by name', `${DEF} interface def J :> F { ${H} } ${USE('interface i : J connect a ::> n to b ::> s;')}`, { 'F::low in assy::i': 'F', 'J::top in assy::i': 'F' }],
    // It has two diameters at a: J's 3.0 and that of n.
    ['beside a value of the end', `${DEF} interface def J :> F { attribute :>> a.dia = 3.0; constraint top { a.dia <= 5.0 } } ${USE()}`, { 'F::low in assy::i': '-', 'J::top in assy::i': '-' }],
  ];
  it.each(MODELS)('%s', async (_name, body, want) => {
    const { rows, why } = await read(body);
    for (const [row, truth] of Object.entries(want)) expect(`${row}: ${rows.get(row)}\n${[...rows].join(' ')}\n${why.get(row) ?? ''}`).toMatch(new RegExp(`: ${EVERY[truth]}\n`));
  });
});
