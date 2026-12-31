/**
 * What is said of a part from elsewhere is read of that part, or named as not read, and then no definite word that it could change leaves: by a binding in a part that
 * only wires others, by a binding of two wholes, by a reference or an end of a narrower type or with a body, from a package, and for a
 * part that no `satisfy` names. What every command says for certain of each model is worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };
/** What another name says of a thing is told as not read: whatever is said is so, and need not be all that is so. */
const onlyRight = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect((await certain(body, ask)).filter((word) => !right.includes(word))).toEqual([]); }, 60_000); };

/** A B gives its k to nobody and takes it from the A beside it, which has 5 unless told otherwise; the A of `s` has 0.5. */
const TYPES = 'part def A { attribute o : Real default = 5.0; } part def B { attribute k : Real; }';
const S = 'part s : S { part :>> a { attribute :>> o = 0.5; } }';
/** At least 2 is asked of the k of s, which is 0.5. */
const asked = (k = 's.b.k', by = 's'): string => `requirement r { subject s : S; require constraint { ${k} >= 2.0 } } satisfy r by ${by};`;
const NOT_MET = (measure: string, by = 's'): string[] => [
  'check: satisfied r', 'check: violated r in s', `smt: refuted r in ${by}`, `literal: refuted r in ${by}`, 'consistency: consistent S', 'at values: inconsistent S',
  ...['min', 'max'].map((sense) => `bounds ${measure}: optimum ${sense} 0.5`), ...['min', 'max'].map((sense) => `bounds asked ${measure}: vacuous ${sense}`)];

describe('a binding in a part that only wires others is read in each thing that has the part', () => {
  const wired = (wiring: string): string => `${TYPES} part def S { part a : A; part b : B; ${wiring} } ${S} ${asked()}`;
  each([
    ['in a part', wired('part h { bind b.k = a.o; }'), NOT_MET('s.b.k'), { bounds: ['P::s.b.k'] }],
    ['in a part of that', wired('part h { part g { bind b.k = a.o; } }'), NOT_MET('s.b.k'), { bounds: ['P::s.b.k'] }],
    ['in an action', wired('action go { bind b.k = a.o; }'), NOT_MET('s.b.k'), { bounds: ['P::s.b.k'] }],
    ['in a state', wired('state st { bind b.k = a.o; }'), NOT_MET('s.b.k'), { bounds: ['P::s.b.k'] }],
    ['with one end in what has the binding', `${TYPES} part def S { part a : A; part h { attribute m : Real; part g { bind m = a.o; } } } ${S} ${asked('s.h.m')}`, NOT_MET('s.h.m'), { bounds: ['P::s.h.m'] }],
    ['with both ends in what has it', `part def S { attribute n : Real default = 7.0; attribute k : Real; part h { bind k = n; } } part s : S { attribute :>> n = 0.5; } ${asked('s.k')}`, NOT_MET('s.k'), { bounds: ['P::s.k'] }],
    ['in a part of another', `${wired('part h { bind b.k = a.o; }').replace(S, 'part def T { part s : S { part :>> a { attribute :>> o = 0.5; } } } part t : T;').replace('by s;', 'by t.s;')}`, NOT_MET('t.s.b.k', 't::s'), { bounds: ['P::t.s.b.k'] }],
    ['with parts that are given a new name', wired('part h { bind b.k = a.o; }').replace(S, 'part s : S { part aa :>> a { attribute :>> o = 0.5; } part bb :>> b; }'), NOT_MET('s.bb.k'), { bounds: ['P::s.bb.k'] }],
  ]);
  const TWO = `${TYPES} part def S { part a : A; part b : B; part h { bind b.k = a.o; } } part s1 : S { part :>> a { attribute :>> o = 0.5; } } part s2 : S;`;
  each([
    ['of each of two by its own values', TWO, [
      ...['min', 'max'].map((sense) => `bounds s1.b.k: optimum ${sense} 0.5`), ...['min', 'max'].map((sense) => `bounds asked s1.b.k: optimum ${sense} 0.5`),
      ...['min', 'max'].map((sense) => `bounds s2.b.k: optimum ${sense} 5`), ...['min', 'max'].map((sense) => `bounds asked s2.b.k: optimum ${sense} 5`)], { bounds: ['P::s1.b.k', 'P::s2.b.k'] }],
    ['with one end that is a part of the package', `part def Lamp { attribute load : Real; } part lamp : Lamp { assert constraint { load <= 5.0 } } part def B { attribute k : Real; }
      part def S { part b : B; part h { bind b.k = lamp.load; } } part s : S; ${asked().replace('2.0', '10.0')}`,
      ['consistency: inconsistent S', 'at values: inconsistent S', 'bounds s.b.k: unbounded min', 'bounds s.b.k: optimum max 5'], { bounds: ['P::s.b.k'] }],
    ['with limits alone, where nothing has a number', `part def A { attribute o : Real; assert constraint { o <= 1.0 } } part def B { attribute i : Real; assert constraint { i >= 2.0 } }
      part def S { part a : A; part b : B; part h { bind a.o = b.i; } attribute y : Real; assert constraint { y <= 4.0 } } part s : S;`,
      ['bounds s.y: vacuous min', 'bounds s.y: vacuous max', 'bounds asked s.y: vacuous min', 'bounds asked s.y: vacuous max'], { bounds: ['P::s.y'] }],
  ]);
});

/** Both ends of what `measure` can be, without what is asked and with it. */
const ends = (measure: string, min: string, max: string, askedMin = min, askedMax = max): string[] => [`bounds ${measure}: ${min}`, `bounds ${measure}: ${max}`, `bounds asked ${measure}: ${askedMin}`, `bounds asked ${measure}: ${askedMax}`];
const NONE = (measure: string): string[] => ends(measure, 'vacuous min', 'vacuous max');

describe('a binding of two wholes makes each number that both have one', () => {
  /** The q of H is to have 2 at least, and is the a of `s`, which has 0.5: there is no such s. */
  const isOne = (kind: 'part' | 'port', holder: string): string => `${kind} def A { attribute o : Real; } part def H { ${kind === 'part' ? 'ref part' : 'port'} q : A; assert constraint low { q.o >= 2.0 } }
    part def S { ${kind} a : A; ${holder} attribute y : Real; assert constraint { y <= 4.0 } } part s : S { ${kind} :>> a { attribute :>> o = 0.5; } }
    requirement r { subject s : S; require constraint { s.y >= 1.0 } } satisfy r by s;`;
  const NOTHING = ['consistency: consistent S', ...NONE('s.y'), ...NONE('s.h.q.o')];
  const two = { bounds: ['P::s.y', 'P::s.h.q.o'] };
  const MET = (measure: string): string[] => ['check: satisfied r in s', 'consistency: consistent S', ...ends(measure, 'optimum min 3', 'optimum max 3')];
  onlyRight([
    ['in the part', isOne('part', 'part h : H { bind q = a; }'), NOTHING, two],
    ['beside it', isOne('part', 'part h : H; bind h.q = a;'), NOTHING, two],
    ['of two ports', isOne('port', 'part h : H { bind q = a; }'), NOTHING, two],
    ['of a number with a default', `part def A { attribute o : Real default = 5.0; } part def H { ref part q : A; constraint low { q.o >= 2.0 } } part def S { part a : A; part h : H; bind h.q = a; }
      part s : S { part :>> a { attribute :>> o = 0.5; } }`, ['check: satisfied H::low', 'smt: holds-at-default H::low', 'literal: holds-at-default H::low', ...ends('s.h.q.o', 'optimum min 0.5', 'optimum max 0.5')], { bounds: ['P::s.h.q.o'] }],
    ['of a number that is enough', `part def A { attribute o : Real; } part def H { ref part q : A; assert constraint low { q.o >= 2.0 } } part def S { part a : A; part h : H; bind h.q = a; }
      part s : S { part :>> a { attribute :>> o = 3.0; } } requirement r { subject s : S; require constraint { s.h.q.o <= 4.0 } } satisfy r by s;`, MET('s.h.q.o'), { bounds: ['P::s.h.q.o'] }],
    ['of a number of a part in it', `part def I { attribute o : Real; } part def A { part i : I; } part def H { ref part q : A; assert constraint low { q.i.o >= 2.0 } } part def S { part a : A; part h : H; bind h.q = a; }
      part s : S { part :>> a { part :>> i { attribute :>> o = 3.0; } } } requirement r { subject s : S; require constraint { s.h.q.i.o <= 4.0 } } satisfy r by s;`, MET('s.h.q.i.o'), { bounds: ['P::s.h.q.i.o'] }],
    ['in the package', `part def A { attribute o : Real; } part def H { ref part q : A; assert constraint low { q.o >= 2.0 } } part a : A { attribute :>> o = 3.0; } part h : H; bind h.q = a;
      requirement r { subject s : H; require constraint { s.q.o <= 4.0 } } satisfy r by h;`,
      ['check: satisfied H::low in h', 'smt: proved r in h', 'consistency: consistent H', 'at values: consistent H', ...ends('h.q.o', 'optimum min 3', 'optimum max 3')], { bounds: ['P::h.q.o'] }],
    ['where each says something of it', `part def A { attribute o : Real; } part def S { ref part a : A { assert constraint { o >= 2.0 } } part b : A { assert constraint { o <= 3.0 } } bind a = b; }
      part s : S; requirement r { subject s : S; require constraint { s.a.o <= 3.5 } } satisfy r by s;`,
      ['smt: proved r', 'consistency: consistent S', 'at values: consistent S', ...ends('s.a.o', 'optimum min 2', 'optimum max 3'), ...ends('s.b.o', 'optimum min 2', 'optimum max 3')], { bounds: ['P::s.a.o', 'P::s.b.o'] }],
  ]);
});

describe('what a narrower type or a body says of a reference or an end is said of the part it is', () => {
  const NOT = (type: string, measure: string, most: number): string[] => [`consistency: inconsistent ${type}`, `at values: inconsistent ${type}`, ...ends(measure, 'unbounded min', `optimum max ${most}`, 'vacuous min', 'vacuous max')];
  const sys = (kinds: string, link: string): string => `part def C { attribute y : Real; } part def Small :> C { assert constraint { y <= 1.0 } } part def Q; ${kinds} part def Sys { part s1 : C; part e : Q; ${link} } part sys : Sys;
    requirement r { subject p : Sys; require constraint { p.s1.y >= 2.0 } } satisfy r by sys;`;
  const inSys = { bounds: ['P::sys.s1.y'] };
  const LAMP = 'part def Lamp { attribute load : Real; } part lamp : Lamp; part def SmallLamp :> Lamp { assert constraint { load <= 5.0 } }';
  const BRIGHT = 'requirement r { subject l : Lamp; require constraint { l.load >= 10.0 } }';
  const load = { bounds: ['P::lamp.load'] };
  onlyRight([
    ['the end of an interface', `port def C { attribute y : Real; } port def Small :> C { assert constraint { y <= 1.0 } } port def Q; interface def I { end port a : Small; end port b : Q; } part def S { port c : C; } part s1 : S; part e { port q : Q; }
      interface i : I connect s1.c to e.q; requirement r { subject p : C; require constraint { p.y >= 2.0 } } satisfy r by s1.c;`, NOT('C', 's1.c.y', 1), { bounds: ['P::s1.c.y'] }],
    ['an end that is narrower in the usage', sys('connection def I { end part a : C; end part b : Q; }', 'connection i : I { end part a : Small ::> s1; end part b ::> e; }'), NOT('Sys', 'sys.s1.y', 1), inSys],
    ['an end with a body', sys('connection def I { end part a : C { assert constraint { y <= 1.0 } } end part b : Q; }', 'connection i : I connect s1 to e;'), NOT('Sys', 'sys.s1.y', 1), inSys],
    ['the end of an allocation', sys('allocation def I { end part a : Small; end part b : Q; }', 'allocation i : I allocate s1 to e;'), NOT('Sys', 'sys.s1.y', 1), inSys],
    ['a reference in another part', `${LAMP} part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk; ${BRIGHT} satisfy r by lamp;`, NOT('Lamp', 'lamp.load', 5), load],
    ['a reference with a body', `${LAMP} ref part light : Lamp = lamp { assert constraint { load <= 5.0 } } ${BRIGHT} satisfy r by lamp;`, NOT('Lamp', 'lamp.load', 5), load],
    ['a reference that is written with ::>', `${LAMP} ref part light : Lamp ::> lamp { assert constraint { load <= 5.0 } } ${BRIGHT} satisfy r by lamp;`, NOT('Lamp', 'lamp.load', 5), load],
    ['and what that is enough for is proved', `${LAMP} part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk; ${BRIGHT.replace('>= 10.0', '<= 6.0')} satisfy r by lamp;`,
      ['smt: proved r in lamp', 'consistency: consistent Lamp', 'at values: consistent Lamp', ...ends('lamp.load', 'unbounded min', 'optimum max 5')], load],
    // A default of the narrower type is no number of every one: what it is of this one is not told.
    ['but for a default', `part def Lamp { attribute load : Real; } part lamp : Lamp; part def SmallLamp :> Lamp { attribute :>> load default = 5.0; } part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk; ${BRIGHT} satisfy r by lamp;`,
      ['consistency: consistent Lamp'], load],
    ['where no part is said to satisfy the requirement', `${LAMP} part def Desk { ref part light : SmallLamp = lamp; } part desk : Desk; ${BRIGHT}`, NOT('Lamp', 'lamp.load', 5), { ...load, solve: true }],
  ]);
});

describe('no design is found, and none ruled out, by what is not true of each part', () => {
  const C = `part def C { attribute y : Real; attribute z : Real; } part def S { attribute t : Real = c.y; part c : C; } part s1 : S;
    requirement top { subject s : S; require constraint { s.t <= 3.0 } } requirement sub { subject v : C; require constraint { v.z <= 1.0 } } satisfy top by s1; satisfy sub by s1.c;`;
  const HOLDS = ['smt: proved top in s1', 'consistency: consistent S', 'consistency: consistent C', 'at values: consistent S', 'at values: consistent C'];
  const L = 'part def L { attribute v : Real; } part lampA : L { assert constraint { v >= 10.0 } }';
  onlyRight([
    // The c of s1 has 1 at most by what a reference of the package says of it: no counterexample has 4.
    ['by a reference of the package that has a body', `${C} ref part held : C = s1.c { assert constraint { y <= 1.0 } }`, HOLDS, { refine: true }],
    ['by a part of the package that is bound to it', `${C} part held : C { assert constraint { y <= 1.0 } } bind held = s1.c;`, HOLDS, { refine: true }],
    // The lamp of s2 has 3, that of any other S has 10 at least unless it is told otherwise.
    ['by a default on the way', `${L} part lampB : L { attribute :>> v = 3.0; } part def S { ref part r : L default = lampA; attribute t : Real = r.v; } part s2 : S { ref part :>> r = lampB; }
      requirement q { subject s : S; require constraint { s.t <= 5.0 } }`, ['check: satisfied q in s2', 'smt: proved q in s2', 'literal: holds-at-values q in s2']],
    ['by a default on the way of a reference to it', `${L} part lampB : L { attribute :>> v = 3.0; } part def S { ref part r : L default = lampA; ref part r2 : L = r; } part s2 : S { ref part :>> r = lampB; }
      requirement q { subject s : S; require constraint { s.r2.v <= 5.0 } }`, ['check: satisfied q in s2', 'literal: holds-at-values q in s2']],
    ['but by one that nobody has otherwise', `${L} part def S { ref part r : L default = lampA; attribute t : Real = r.v; } part s2 : S;
      requirement q { subject s : S; require constraint { s.t <= 5.0 } }`, ['consistency: inconsistent S', 'at values: inconsistent S']],
    // `attribute b : Real :> a = 7.0;` is one of the values of a, which is 5.
    ['by a number that is one of another', `part def S { attribute a : Real = 5.0; attribute b : Real :> a = 7.0; attribute y : Real; assert constraint { y <= 4.0 } } part s : S;
      requirement r { subject d : S; require constraint { d.y >= 1.0 } } satisfy r by s;`, ['check: violated S::b::«Subsetting»', 'consistency: consistent S', ...NONE('s.y')], { bounds: ['P::s.y'] }],
    // One of a lamp there is one of is that lamp, wherever the subset is written.
    ...([['in another part', 'part z {'], ['in a state', 'state z {'], ['in an action of a part', 'part s { action z {']] as const).map(([where, holder]): Case => [`by a subset of the whole with a number of its own, ${where}`,
      `part def B { attribute i : Real; assert constraint { i >= 6.0 } } part lamp : B; ${holder} ref part q :> lamp { attribute :>> i = 7.0; } ${'}'.repeat(holder.split('{').length - 1)}`, [], { bounds: ['P::lamp.i'] }]),
    ['by Solve, where a constraint of the type is over what it works out', `part def B { attribute i : Real; } part def S { part b : B; attribute t : Real = b.i; constraint ok { t <= 4.0 } } part s1 : S;
      part z { ref part q : B = s1.b; assert constraint { q.i >= 9.0 } }`, [], { solve: true }],
    ['by Solve, where the type can and the part cannot', `${L.replace('>= 10.0', '<= 5.0')} requirement q { subject l : L; require constraint { l.v >= 10.0 } } satisfy q by lampA;`, ['consistency: inconsistent L', 'at values: inconsistent L'], { solve: true }],
    ['by Solve, of a constraint of the type', `part def L { attribute v : Real; constraint need { v >= 10.0 } } part lampA : L { assert constraint { v <= 5.0 } }`, [], { solve: true }],
    ['by Solve, where each part can', `${L} part lampB : L { assert constraint { v <= 5.0 } } requirement q { subject l : L; require constraint { l.v <= 12.0 } } satisfy q by lampA; satisfy q by lampB;`,
      ['smt: proved q in lampB', 'consistency: consistent L', 'at values: consistent L', 'solve: feasible'], { solve: true }],
  ]);
});

describe('a number that a reference says is a number of the design', () => {
  const LAMP = 'part def Lamp { attribute load : Real; } part lamp : Lamp;';
  const BRIGHT = 'requirement r { subject l : Lamp; require constraint { l.load >= 10.0 } } satisfy r by lamp;';
  const load = { bounds: ['P::lamp.load'] };
  // It is released like any other where a set is asked without the values.
  const FIVE = ['consistency: consistent Lamp', 'at values: inconsistent Lamp', ...ends('lamp.load', 'optimum min 5', 'optimum max 5', 'vacuous min', 'vacuous max')];
  onlyRight([
    ['in its body', `${LAMP} ref part light : Lamp = lamp { attribute :>> load = 5.0; } ${BRIGHT}`, FIVE, load],
    ['in its body in a part', `${LAMP} part desk { ref part light : Lamp = lamp { attribute :>> load = 5.0; } } ${BRIGHT}`, FIVE, load],
    ['by its type', `${LAMP} part def Five :> Lamp { attribute :>> load = 5.0; } ref part light : Five = lamp; ${BRIGHT}`, FIVE, load],
    ['and is not what the part itself says', `${LAMP.replace('lamp : Lamp;', 'lamp : Lamp { attribute :>> load = 6.0; }')} ref part light : Lamp = lamp { attribute :>> load = 5.0; } ${BRIGHT}`,
      ['check: violated r in lamp', 'check: violated light::«AttributeUsage»', 'consistency: consistent Lamp', ...NONE('lamp.load')], load],
    ['of what is given to a reference in it', `part def Lamp { attribute load : Real; } part lamp : Lamp { assert constraint { load >= 6.0 } } part def Desk { ref part h : Lamp; ref part light : Lamp = h { attribute :>> load = 5.0; } }
      part def Room { part desk : Desk { ref part :>> h = lamp; } } part room : Room;`, NONE('lamp.load'), load],
  ]);
});

describe('a binding of two wholes makes no number one that is not known to be of both', () => {
  /** The r of w is the y of a1, and that is a: x is 5 there, and 1 only where nothing gives it another. */
  const behind = (x: string, wiring: string, y = 'part def A1 { ref part y : A0; } part a1 : A1 { ref part :>> y = a; }'): string => `part def A0 { attribute x : Real${x}; } part a : A0 { attribute :>> x = 5.0; } ${y}
    part def W { ref part r : A0; constraint ok { r.x <= 2.0 } } ${wiring} part other { attribute k : Real = 3.0; } requirement q { subject o = other; require constraint { o.k <= 4.0 } } satisfy q by other;`;
  const OF_W = ['check: violated W::ok in w', 'check: satisfied q', 'smt: proved q', 'literal: refuted W::ok in w', 'literal: holds-at-values q', 'consistency: consistent', 'at values: consistent'];
  const AT_DEFAULT = ['check: satisfied W::ok', ...OF_W.slice(0, 3), 'literal: holds-at-default W::ok', ...OF_W.slice(3)];
  const w = { bounds: ['P::w.r.x'] };
  onlyRight([
    ['through a reference that another part gives', behind(' default = 1.0', 'part w : W { bind r = a1.y; }'), AT_DEFAULT, w],
    ['beside the part', behind(' default = 1.0', 'part w : W; bind w.r = a1.y;'), AT_DEFAULT, w],
    ['with a reference that has its part where it is written', behind(' default = 1.0', 'part w : W { bind r = a1.y; }', 'part a1 { ref part y : A0 = a; }'), AT_DEFAULT, w],
    ['of a number without a default', behind('', 'part w : W { bind r = a1.y; }'), OF_W, w],
    ['of ends, which each connection has of its own', `part def A0 { attribute x : Real default = 1.0; } part def W { ref part r : A0; } part a : A0 { attribute :>> x = 5.0; } part w : W; connection def Cn { end part p : W; end part q : A0; bind p.r = q; } connection cn : Cn connect w to a;`, [], w],
    ['of two parts with a part each by one name', `part def Lamp { attribute v : Real default = 9.0; } part def Ship { part boat { part lamp : Lamp; } part other { part lamp : Lamp { attribute :>> v = 24.0; } } bind boat = other; } part s : Ship;`, [], { bounds: ['P::s.boat.lamp.v'] }],
    ['written as an equality that is asserted', `part def A0 { attribute x : Real default = 1.0; } part a : A0 { attribute :>> x = 5.0; } part def W { ref part r : A0; } part w : W { assert constraint { r == a } } requirement q { subject s : W; require constraint { s.r.x >= 5.0 } } satisfy q by w;`, [], w],
  ]);
});
