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
];
