/**
 * The models and hand-worked answers of {@link ../integration/one-question.integration.test}. `goals` is what each clause comes to at each
 * part it is asked of; `broken` is how many relations `check` and the numeric check find false; `sets` is the answer for the requirements
 * on a type together, with the values released and at them; `bounds` are the ends with the requirements, at the values and with all of
 * them released.
 */
export type End = number | 'none' | 'vacuous' | 'open';
export type Word = 'holds' | 'fails' | 'open' | 'vacuous';
export type SetWord = 'consistent' | 'inconsistent' | 'inconclusive';
export interface Case {
  says: string;
  model: string;
  goals: Record<string, Word>;
  broken: number;
  /** Where the numeric check, which knows no assumptions, finds another number. */
  brokenNumeric?: number;
  sets: [SetWord, SetWord];
  bounds?: Record<string, { at: [End, End]; released: [End, End] }>;
}

const NEVER: [End, End] = ['vacuous', 'vacuous'];

const C = 'part def C { attribute y : Real; }';
const C2 = 'part def C { attribute y : Real = 2.0; }';
const C3 = 'part def C { attribute y : Real default = 3.0; }';
const LIMITED = 'requirement def R { subject s : C; attribute lim : Real default = 1.0; require constraint { s.y <= lim } }';
const MOST5 = 'requirement r { subject s : C; require constraint { s.y <= 5.0 } }';
/** w1 refers to b, with 7 + 9, and w2 to a, with 2 + 9; the q of each whole wants no more than 9 of what it refers to. */
const LINKED = `part def A { attribute x : Real default = 2.0; attribute y : Real = x + 9.0; } part def W { part p : A; ref part r : A default = a; }
      part a : A; part b : A { attribute :>> x = 7.0; } part w1 : W { ref part :>> r = b; } part w2 : W; part a2 : A;
      requirement q { subject v : W; require constraint { v.r.y <= 9.0 } }`;
const LEAST5 = 'requirement r { subject s : C; require constraint { s.y >= 5.0 } }';

export const CASES: readonly Case[] = [
  {
    says: 'a limit that is redefined without a keyword is a stated limit',
    model: `${C} part a : C;
      requirement def Most { subject s : C; attribute lim : Real; require constraint { s.y <= lim } }
      requirement def Least { subject s : C; attribute lim : Real; require constraint { s.y >= lim } }
      requirement r1 : Most { :>> lim = 5.0; } requirement r2 : Least { :>> lim = 6.0; } satisfy r1 by a; satisfy r2 by a;`,
    goals: { 'P::Most in P::r1 | s.y <= lim': 'open', 'P::Least in P::r2 | s.y >= lim': 'open' },
    broken: 0,
    sets: ['inconsistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: NEVER, released: NEVER } },
  },
  {
    says: 'a limit in the body of a `satisfy` takes the place of the default',
    model: `${C2} part p0 : C; ${LIMITED} requirement r : R; satisfy r by p0 { attribute :>> lim = 9.0; }`,
    goals: { 'P::R in P::p0 (satisfy r by p0) | s.y <= lim': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::p0::y': { at: [2, 2], released: ['none', 9] } },
  },
  {
    says: 'a part that two `satisfy` name, one with a body, is asked at its own values by both',
    model: `part def C { attribute z : Real default = 3.0; } part def W { part b : C; } part w : W { part :>> b { attribute :>> z = 0.0; } }
      requirement def R { subject s : C; require constraint { s.z <= 1.0 } } requirement q : R; satisfy q by w.b; satisfy q by W::b { require constraint { s.z <= 9.0 } }`,
    goals: { 'P::R in P::w::b | s.z <= 1.0': 'holds', 'P::R in P::w::b (satisfy q by w.b) | s.z <= 1.0': 'holds', 'P::q in P::w::b (satisfy q by w.b) | s.z <= 9.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::w::b::z': { at: [0, 0], released: ['none', 1] } },
  },
  {
    says: 'and it is that limit beside another requirement on the same type',
    model: `${C} part p : C; requirement r0 { subject s : C; require constraint { s.y >= 4.0 } }
      requirement r1 { subject s : C; attribute lim : Real default = 2.0; require constraint { s.y <= lim } } satisfy r1 by p { attribute :>> lim = 8.0; }`,
    goals: { 'P::r0 | s.y >= 4.0': 'open', 'P::r1 in P::p (satisfy r1 by p) | s.y <= lim': 'open' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::p::y': { at: [4, 8], released: [4, 8] } },
  },
  {
    says: 'two with a body each: neither has the limit or the clause of the other',
    model: `${C} part a : C; part b : C { attribute :>> y = 20.0; }
      requirement def R { subject s : C; attribute lim : Real default = 5.0; require constraint { s.y <= lim } } requirement r : R;
      satisfy r by a { attribute :>> lim = 9.0; require constraint { s.y >= 2.0 } }
      satisfy r by b { attribute :>> lim = 30.0; require constraint { s.y >= 21.0 } }`,
    goals: {
      'P::R in P::a (satisfy r by a) | s.y <= lim': 'open',
      'P::r in P::a (satisfy r by a) | s.y >= 2.0': 'open',
      'P::R in P::b (satisfy r by b) | s.y <= lim': 'holds',
      'P::r in P::b (satisfy r by b) | s.y >= 21.0': 'fails',
    },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: [2, 9], released: [2, 9] }, 'P::b::y': { at: NEVER, released: [21, 30] } },
  },
  {
    says: 'a clause in the body that contradicts the requirement',
    model: `${C} part a : C; ${MOST5} satisfy r by a { require constraint { s.y >= 6.0 } }`,
    goals: { 'P::r in P::a (satisfy r by a) | s.y <= 5.0': 'open', 'P::r in P::a (satisfy r by a) | s.y >= 6.0': 'open' },
    broken: 0,
    sets: ['inconsistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: NEVER, released: NEVER } },
  },
  {
    says: 'an assumption in the body that does not hold: nothing is asked',
    model: `part def C { attribute y : Real = 20.0; attribute on : Boolean = false; } part a : C; ${MOST5} satisfy r by a { assume constraint { s.on } }`,
    goals: { 'P::r in P::a (satisfy r by a) | s.y <= 5.0': 'vacuous' },
    broken: 0,
    brokenNumeric: 2,
    sets: ['consistent', 'inconclusive'],
    bounds: { 'P::a::y': { at: [20, 20], released: ['none', 'none'] } },
  },
  {
    says: 'an assumption in the body that holds: it is asked',
    model: `part def C { attribute y : Real = 20.0; attribute on : Boolean = true; } part a : C; ${MOST5} satisfy r by a { assume constraint { s.on } }`,
    goals: { 'P::r in P::a (satisfy r by a) | s.y <= 5.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: NEVER, released: ['none', 'none'] } },
  },
  {
    says: 'a clause is judged at the part named, and not at the default of its type',
    model: `part def C { attribute y : Real default = 9.0; } part p0 : C { attribute :>> y = 3.0; } ${MOST5} satisfy r by p0;`,
    goals: { 'P::r in P::p0 | s.y <= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::p0::y': { at: [3, 3], released: ['none', 5] } },
  },
  {
    says: 'a definition is asked through its requirement, with the limit of that one',
    model: `${C2} part p0 : C; ${LIMITED} requirement r : R { attribute :>> lim = 9.0; } satisfy r by p0;`,
    goals: { 'P::R in P::r | s.y <= lim': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::p0::y': { at: [2, 2], released: ['none', 9] } },
  },
  {
    says: 'what is asserted of a part by its path is a fact of the one that is asked',
    model: `${C} part def W { part a : C; } part w : W; assert constraint { w.a.y <= 1.0 } requirement r { subject s : C; require constraint { s.y >= 7.0 } }`,
    goals: { 'P::r | s.y >= 7.0': 'open' },
    broken: 0,
    sets: ['inconsistent', 'inconsistent'],
    bounds: { 'P::w::a::y': { at: NEVER, released: NEVER } },
  },
  {
    says: 'a reference that refers to a part is that part, whatever its type says',
    model: `${C3} part b : C { attribute :>> y = 8.0; } ref part q : C ::> b; ${LEAST5} satisfy r by q;`,
    goals: { 'P::r in P::b | s.y >= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::q::y': { at: [8, 8], released: [5, 'none'] }, 'P::b::y': { at: [8, 8], released: [5, 'none'] } },
  },
  {
    says: 'and so in each part that has the reference',
    model: `${C3} part def S { part c : C; ref part q : C ::> c; } part s : S { part :>> c { attribute :>> y = 8.0; } } ${LEAST5} satisfy r by s.q;`,
    goals: { 'P::r in P::s::c | s.y >= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::s::q::y': { at: [8, 8], released: [5, 'none'] } },
  },
  {
    says: 'a `satisfy` that names a part by a reference with a value',
    model: `${C3} part def S { part c : C; ref part q : C = c; } part s : S { part :>> c { attribute :>> y = 8.0; } } ${LEAST5} satisfy r by s.q;`,
    goals: { 'P::r in P::s::c | s.y >= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::s::q::y': { at: [8, 8], released: [5, 'none'] } },
  },
  {
    says: 'the value of a part that a binding gives it, and not the default beside it',
    model: `part def E { attribute t : Real; } part def C { part e : E; attribute y : Real default = 3.0; }
      part b : C { part :>> e { attribute :>> t = 90.0; } bind y = e.t; } ${MOST5}`,
    goals: { 'P::r | s.y <= 5.0': 'holds', 'P::r in P::b | s.y <= 5.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
  },
  {
    says: 'a value by a path that this tool does not read there is no value, and the default is not taken for it',
    model: `${C3} part def M { part c : C; } part m : M { :>> c.y = 9.0; } ${MOST5}`,
    goals: { 'P::r | s.y <= 5.0': 'holds', 'P::r in P::m::c | s.y <= 5.0': 'open' },
    broken: 0,
    sets: ['inconclusive', 'inconclusive'],
  },
  {
    says: 'a part of a type is asked in each part of that type, and in the type itself only where there is none',
    model: `${C3} part def S { part c : C; } part s : S { part :>> c { attribute :>> y = 4.0; } } ${MOST5}`,
    goals: { 'P::r | s.y <= 5.0': 'holds', 'P::r in P::s::c | s.y <= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::s::c::y': { at: [4, 4], released: ['none', 5] } },
  },
  {
    says: 'a `satisfy` in a definition is asked in each part of it, at the values there',
    model: `${C3} part def S { part c : C; satisfy r by c; } part s : S { part :>> c { attribute :>> y = 8.0; } } part t : S { part :>> c { attribute :>> y = 2.0; } } ${LEAST5}`,
    goals: { 'P::r in P::s::c | s.y >= 5.0': 'holds', 'P::r in P::t::c | s.y >= 5.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::s::c::y': { at: [8, 8], released: [5, 'none'] }, 'P::t::c::y': { at: NEVER, released: [5, 'none'] } },
  },
  {
    says: 'and with its body, by a reference, in a part of a part',
    model: `${C3} part def S { part c : C; ref part q : C = c; satisfy r by q { attribute :>> lim = 7.0; require constraint { s.y <= 9.0 } } }
      part s : S { part :>> c { attribute :>> y = 8.0; } } part def T { part u : S { part :>> c { attribute :>> y = 9.5; } } } part t : T;
      requirement def R { subject s : C; attribute lim : Real default = 20.0; require constraint { s.y >= lim } } requirement r : R;`,
    goals: {
      'P::R in P::s::c (satisfy r by s.c) | s.y >= lim': 'holds',
      'P::r in P::s::c (satisfy r by s.c) | s.y <= 9.0': 'holds',
      'P::R in P::t::u::c (satisfy r by t.u.c) | s.y >= lim': 'holds',
      'P::r in P::t::u::c (satisfy r by t.u.c) | s.y <= 9.0': 'fails',
    },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::s::c::y': { at: [8, 8], released: [7, 9] }, 'P::t::u::c::y': { at: NEVER, released: [7, 9] } },
  },
  ...([
    ['what a part of a definition is limited to where it is, beside the `satisfy` it has from there', 'part def Fleet { part b : Boat; satisfy r by b; } part f2 : Fleet { part :>> b { assert constraint { load <= 10.0 } } }', 'P::r in P::f2::b'],
    ['and that by its path, where nobody satisfies the requirement', 'part def Fleet { part b : Boat; } part f2 : Fleet { assert constraint { b.load <= 10.0 } }', 'P::r'],
    ['and in a special of the definition', 'part def Fleet { part b : Boat; satisfy r by b; } part def Fleet2 :> Fleet { assert constraint { b.load <= 10.0 } } part f2 : Fleet2;', 'P::r in P::f2::b'],
  ] as const).map(([says, fleet, goal]): Case => ({
    says,
    model: `part def Boat { attribute load : Real; } requirement r { subject b : Boat; require constraint { b.load >= 20.0 } } ${fleet}`,
    goals: { [`${goal} | b.load >= 20.0`]: 'open' },
    broken: 0,
    sets: ['inconsistent', 'inconsistent'],
    bounds: { 'P::f2::b::load': { at: NEVER, released: NEVER } },
  })),
  {
    // One of the boats is a small one: it has 10 at most, and needs 20.
    says: 'and what one of several is limited to by its type',
    model: `part def Boat { attribute load : Real; } part def Small :> Boat { assert constraint { load <= 10.0 } } part def Fleet { part boats : Boat[*]; part b1 : Small :> boats; } part f : Fleet;
      requirement r { subject b : Boat; require constraint { b.load >= 20.0 } } satisfy r by f.boats;`,
    goals: { 'P::r in P::f::boats | b.load >= 20.0': 'open', 'P::r in P::f::b1 | b.load >= 20.0': 'open' },
    broken: 0,
    sets: ['inconsistent', 'inconsistent'],
  },
  {
    says: 'a name in the body of a `satisfy` is the requirement\'s before it is one of the package',
    model: `${C3} part def S { part c : C; satisfy r by c { attribute :>> lim = 9.0; require constraint { s.y >= 8.0 } } } part s : S { part :>> c { attribute :>> y = 8.0; } } ${LIMITED} requirement r : R;`,
    goals: { 'P::R in P::s::c (satisfy r by s.c) | s.y <= lim': 'holds', 'P::r in P::s::c (satisfy r by s.c) | s.y >= 8.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::s::c::y': { at: [8, 8], released: [8, 9] } },
  },
  {
    says: 'a body with a limit, an assumption and a clause is asked in each of the parts, also where they are alike',
    model: `${C} part def W { part a : C { attribute :>> y default = 1.0; } satisfy r by a { :>> lim = 7.0; assume constraint { s.y <= 8.5 } require constraint { s.y >= 1.5 } } } part w : W; part w2 : W; ${LIMITED} requirement r : R;`,
    goals: {
      'P::R in P::w::a (satisfy r by w.a) | s.y <= lim': 'holds', 'P::r in P::w::a (satisfy r by w.a) | s.y >= 1.5': 'fails',
      'P::R in P::w2::a (satisfy r by w2.a) | s.y <= lim': 'holds', 'P::r in P::w2::a (satisfy r by w2.a) | s.y >= 1.5': 'fails',
    },
    broken: 2,
    sets: ['consistent', 'inconsistent'],
    // Above 8.5 nothing is asked.
    bounds: { 'P::w2::a::y': { at: NEVER, released: [1.5, 'none'] } },
  },
  {
    // As the first says 7 at least, and as the second does 6.
    says: 'two `satisfy` of one requirement by one part, one of them with a limit of its own, are two questions',
    model: `part def C { attribute y : Real default = 6.5; } part def W { part a : C; } part w : W; part b : C { attribute :>> y = 6.6; }
      requirement r { subject s : C; attribute lim : Real default = 7.0; require constraint { s.y >= lim } }
      satisfy r by w.a; satisfy r by W::a { attribute :>> lim = 6.0; } satisfy r by b; satisfy r by b { attribute :>> lim = 6.0; }`,
    goals: { 'P::r | s.y >= lim': 'fails', 'P::r in P::w::a (satisfy r by w.a) | s.y >= lim': 'holds', 'P::r in P::b | s.y >= lim': 'fails', 'P::r in P::b (satisfy r by b) | s.y >= lim': 'holds' },
    broken: 2,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::w::a::y': { at: NEVER, released: [7, 'none'] }, 'P::b::y': { at: NEVER, released: [7, 'none'] } },
  },
  {
    says: 'what is asked of a whole is said of the part that whole refers to, and of no other',
    model: `${LINKED} satisfy q by w1;`,
    goals: { 'P::q in P::w1 | v.r.y <= 9.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: [11, 11], released: ['none', 'none'] }, 'P::b::y': { at: NEVER, released: ['none', 9] }, 'P::w2::p::x': { at: [2, 2], released: ['none', 'none'] } },
  },
  {
    says: 'nor of another that has what it has from its type alone',
    model: `${LINKED} satisfy q by w2;`,
    goals: { 'P::q | v.r.y <= 9.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: NEVER, released: ['none', 9] }, 'P::b::y': { at: [16, 16], released: ['none', 'none'] }, 'P::a2::y': { at: [11, 11], released: ['none', 'none'] } },
  },
  {
    says: 'and where every whole is asked, of each part that one of them refers to',
    model: LINKED,
    goals: { 'P::q | v.r.y <= 9.0': 'fails', 'P::q in P::w1 | v.r.y <= 9.0': 'fails' },
    broken: 2,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: NEVER, released: ['none', 9] }, 'P::b::y': { at: NEVER, released: ['none', 9] }, 'P::a2::y': { at: [11, 11], released: ['none', 'none'] } },
  },
  {
    says: 'and of none that no whole refers to',
    model: LINKED.replace('part w2 : W;', ''),
    goals: { 'P::q | v.r.y <= 9.0': 'fails', 'P::q in P::w1 | v.r.y <= 9.0': 'fails' },
    broken: 2,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::a::y': { at: [11, 11], released: ['none', 'none'] }, 'P::b::y': { at: NEVER, released: ['none', 9] } },
  },
  {
    says: 'a part that refers to another than the default cannot meet it, though one with the default can',
    model: LINKED.replace('default = 2.0', 'default = 0.0'),
    goals: { 'P::q | v.r.y <= 9.0': 'holds', 'P::q in P::w1 | v.r.y <= 9.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
  },
  {
    says: 'and what is asked of a part of a whole is not said of another part that the whole refers to',
    model: `${C} part def W { part a : C { attribute :>> y = 2.0; } ref part u : C = p; } part p : C { attribute :>> y = 7.0; } part w : W;
      requirement q { subject s : C; require constraint { s.y >= 5.0 } } satisfy q by w.a;`,
    goals: { 'P::q in P::w::a | s.y >= 5.0': 'fails' },
    broken: 1,
    sets: ['consistent', 'inconsistent'],
    bounds: { 'P::p::y': { at: [7, 7], released: ['none', 'none'] }, 'P::w::a::y': { at: NEVER, released: [5, 'none'] } },
  },
  ...[':> a', '= a'].map((is): Case => ({
    says: `what is said of a part by two names of it, \`r\` being \`${is}\`, is said of the part there is, once`,
    model: `part def C { attribute z : Real; } part def W { part a : C; ref part r : C ${is}; satisfy q by r; satisfy q by a; } part w : W;
      requirement q { subject s : C; attribute m : Real = s.z; require constraint { m <= 6.0 } }`,
    goals: { 'P::q in P::w::a | m <= 6.0': 'open' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::w::a::z': { at: ['none', 6], released: ['none', 6] } },
  })),
  ...([['p : T0 { attribute :>> load = 50.0; }', '<=', 'fails', ['inconclusive', 'inconsistent']], ['p : T0;', '>=', 'fails', ['consistent', 'inconsistent']], ['p : T0;', '<=', 'holds', ['consistent', 'consistent']]] as const).map(([part, op, word, sets]): Case => ({
    // `bind m = s.load;` is of the part it is asked of: 50, and 1 by the default.
    says: `what the requirement binds to a value of its subject is that of the part: ${part} ${op}`,
    model: `part def T0 { attribute load : Real default = 1.0; } part ${part} requirement def RF { subject s : T0; attribute m : Real; bind m = s.load; require constraint { m ${op} 5.0 } } satisfy RF by p;`,
    goals: { [`P::RF in P::p | m ${op} 5.0`]: word },
    broken: word === 'fails' ? 1 : 0,
    sets: [...sets],
  })),
  // The part has what its type has, and the limit is another: the `m` is that of the part it is asked of, 6, and not any number.
  ...([
    ['the body of the `satisfy`', 'part p : C6;', 'requirement q1 : R1; satisfy q1 by p { :>> lim = 5.0; }', { 'P::R1 in P::p (satisfy q1 by p)': 'fails' }, 1, ['consistent', 'inconsistent']],
    ['the requirement', 'part p : C6;', 'requirement q1 : R1 { :>> lim = 5.0; } satisfy q1 by p;', { 'P::R1 in P::p': 'fails' }, 1, ['consistent', 'inconsistent']],
    ['the body, of a part of a type', 'part def W { part a : C6; } part w : W { part :>> a { attribute :>> y = 3.5; } } part w2 : W;', 'requirement q1 : R1; satisfy q1 by W::a { :>> lim = 5.0; }', { 'P::R1 in P::w::a (satisfy q1 by w.a)': 'holds', 'P::R1 in P::w2::a (satisfy q1 by w2.a)': 'fails' }, 1, ['inconclusive', 'inconsistent']],
    ['the requirement, of a part of a type', 'part def W { part a : C6; } part w2 : W;', 'requirement q1 : R1 { :>> lim = 5.0; } satisfy q1 by W::a;', { 'P::R1 in P::w2::a': 'fails' }, 1, ['consistent', 'inconsistent']],
  ] as const).map(([who, parts, asks, goals, broken, sets]): Case => ({
    says: `what the requirement binds to a value of its subject is that of the part, where ${who} says the limit`,
    model: `part def C6 { attribute y : Real default = 6.0; } ${parts} requirement def R1 { subject s : C6; attribute lim : Real default = 1.0; attribute m : Real; bind m = s.y; require constraint { m <= lim } } ${asks}`,
    goals: Object.fromEntries(Object.entries(goals).map(([g, w]) => [`${g} | m <= lim`, w])),
    broken,
    sets: [...sets],
  })),
  // Any one rig has what its type has: what is bound there by the names of the types is read of it as well.
  ...([['of the whole', 'subject a : Rig; require constraint { a.bus.v >= 20.0 }', 'Rig', 'a.bus.v >= 20.0', 'holds', ['consistent', 'consistent'], { at: [24, 24], released: [20, 'none'] }], ['of a part of it', 'subject b : Bus; require constraint { b.v <= 20.0 }', 'Rig::bus', 'b.v <= 20.0', 'fails', ['consistent', 'inconsistent'], { at: ['vacuous', 'vacuous'], released: ['none', 20] }]] as const).map(([who, says, by, clause, word, sets, ends]): Case => ({
    says: `what a type binds by the names of its parts' types is so of any one of it, asked ${who}`,
    model: `part def Supply { attribute volt : Real = 24.0; } part def Bus { attribute v : Real = 24.0; } part def Rig { part supply : Supply; part bus : Bus; bind Bus::v = Supply::volt; } requirement def R { ${says} } satisfy R by ${by};`,
    goals: { [`P::R | ${clause}`]: word },
    broken: word === 'fails' ? 1 : 0,
    sets: [...sets],
    bounds: { 'P::Rig::bus::v': { at: [...ends.at], released: [...ends.released] } },
  })),
  {
    // What r is one of is not read where a part says more of it.
    says: 'a place that is not read has a row that says so, each of them',
    model: `part def C { attribute y : Real default = 7.5; } part def W { part a : C; ref part r : C :> a; satisfy r1 by a; } part w : W { part :>> a { attribute :>> y = 2.5; } } part w2 : W { part :>> a { attribute :>> y = 0.0; } }
      requirement r1 { subject s : C; require constraint { s.y >= 7.0 } }`,
    goals: { 'P::r1 in P::w::a | s.y >= 7.0': 'open', 'P::r1 in P::w2::a | s.y >= 7.0': 'open' },
    broken: 0,
    sets: ['inconclusive', 'inconclusive'],
  },
  {
    // Nothing gives q a type, so what it is said to refer to is not read: b, and what else is not told.
    says: 'but a reference that has no type of its own is not read',
    model: `${C3} part b : C { attribute :>> y = 8.0; } ref part q ::> b; ${LEAST5} satisfy r by q;`,
    goals: { 'P::r in P::q | s.y >= 5.0': 'open' },
    broken: 0,
    sets: ['inconclusive', 'inconclusive'],
  },
  {
    // No S there is: what is asked of its c is asked of the c of any S.
    says: 'a part of a definition nobody has is asked in the definition',
    model: `${C3} part def S { part c : C { attribute :>> y = 8.0; } satisfy r by c; } ${LEAST5}`,
    goals: { 'P::r in P::S::c | s.y >= 5.0': 'holds' },
    broken: 0,
    sets: ['consistent', 'consistent'],
    bounds: { 'P::S::c::y': { at: [8, 8], released: [5, 'none'] } },
  },
];
