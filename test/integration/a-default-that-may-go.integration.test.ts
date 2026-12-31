/**
 * A default that something may replace is no number to rest on: where a binding is told and not read, in what need not be there, in one of
 * several variants or by another name of the part, there is no proof by the default, no refutation and no contradiction. A number that is
 * stated stays, and so does a default that nothing can make another. What every command says for certain of each model is worked out by hand;
 * what is left out of a list is undecided.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { consistencyReport } from '../../src/api/verification';
import { variabilityReport } from '../../src/semantics/variability';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };
/** Whatever is said is so; it need not be all that is so. */
const onlyRight = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect((await certain(body, ask)).filter((word) => !right.includes(word))).toEqual([]); }, 60_000); };

const TYPES = 'part def A { attribute o : Real; } part def B { attribute k : Real default = 2.0; }';
const HARNESS = 'part def Harness { ref part x : A; ref part y : B; bind y.k = x.o; }';
const EQUAL = 'interface def Equal { end part x : A; end part y : B; assert constraint { x.o == y.k } }';
const k = { bounds: ['P::s.b.k'], solve: true };
/** At most 3 is asked of the k of s: it is 2 by default, and 5, the o of a, by the binding. */
const wired = (wiring: string, inS = '', before = ''): string => `${TYPES} ${before} part def S { part a : A; part b : B; ${wiring} } part s : S { part :>> a { attribute :>> o = 5.0; } ${inS} }
  requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`;

describe('a default is open where a binding that is not read may replace it', () => {
  onlyRight([
    ['in a part there may be none of', wired('part h [0..1] { bind b.k = a.o; }'), [], k],
    ['in one of two variants', wired('variation part h { variant part h1 { bind b.k = a.o; } variant part h2; }'), [], k],
    ['asserted as an equality in such a part', wired('part h [0..1] { assert constraint { b.k == a.o } }'), [], k],
    ['by the references of such a part', wired('part h : Harness [0..1] { ref part :>> x = a; ref part :>> y = b; }', '', HARNESS), [], k],
    ['by an interface there may be none of, whose definition asserts it', wired('interface i : Equal [0..1] connect a to b;', '', EQUAL), [], k],
    ['by an interface in a part there may be none of', wired('part h [0..1] { interface i : Equal connect a to b; }', '', EQUAL), [], k],
    ['in the body of a reference', wired('ref part r : B = b { attribute :>> k = 5.0; }'), [], k],
    ['where the special has a default of its own', wired('part h [0..1] { bind b.k = a.o; }', 'part :>> b { attribute :>> k default = 2.5; }'), [], k],
    // The other number is one of the type that the part has in a special, or has another name there.
    ['where a special gives the part another type', `${TYPES} part def A5 :> A { attribute :>> o = 5.0; } part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } part def S2 :> S { part :>> a : A5; } part s : S2; requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, [], k],
    ['where the part itself does', `${TYPES} part def A5 :> A { attribute :>> o = 5.0; } part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } part s : S { part :>> a : A5; } requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, [], k],
    ['and the binding is one of a variant', `${TYPES} part def A5 :> A { attribute :>> o = 5.0; } part def S { part a : A; part b : B; variation part h { variant part h1 { bind b.k = a.o; } variant part h2; } } part def S2 :> S { part :>> a : A5; } part s : S2; requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, [], k],
    ['where a special gives the number another name', `${TYPES} part def A5 :> A { attribute :>> o = 5.0; } part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } part s : S { part :>> a { attribute q :>> o; } part c { attribute z : Real = 5.0; } bind a.q = c.z; } requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, [], k],
    ['and where both have the same default', `part def A { attribute o : Real default = 2.0; } part def B { attribute k : Real default = 2.0; } part def A5 :> A { attribute :>> o = 5.0; } part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } part def S2 :> S { part :>> a : A5; } part s : S2; requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, [], k],
    ['in a package', `${TYPES} part a : A { attribute :>> o = 5.0; } part b : B; part h [0..1] { bind b.k = a.o; } requirement r { subject b1 : B; require constraint { b1.k <= 3.0 } } satisfy r by b;`, ['check: satisfied r'], { bounds: ['P::b.k'], solve: true }],
    // It is there always: k is 5, and never 2.
    ['by the references of a part that is there', wired('part h : Harness { ref part :>> x = a; ref part :>> y = b; }', '', HARNESS),
      ['check: violated r in s', 'smt: refuted r in s', 'literal: refuted r in s', 'consistency: consistent S', 'at values: inconsistent S', 'bounds s.b.k: optimum min 5', 'bounds s.b.k: optimum max 5', 'bounds asked s.b.k: vacuous min', 'bounds asked s.b.k: vacuous max', 'solve: not feasible'], k],
  ]);
  // Every variant gives it another number, 1 or 2: it is never 5.
  const EVERY = 'part def A { attribute o : Real = 1.0; attribute o2 : Real = 2.0; } part def B { attribute k : Real default = 5.0; } part def S { part a : A; part b : B; variation part h { variant part h1 { bind b.k = a.o; } variant part h2 { bind b.k = a.o2; } } } part s : S;';
  onlyRight([
    ['and there is no refutation by it', `${EVERY} requirement r { subject s : S; require constraint { s.b.k <= 3.0 } } satisfy r by s;`, ['consistency: consistent S', 'at values: consistent S', 'smt: proved r in s'], k],
    ['nor is an assumption false by it', `${EVERY} requirement r { subject s : S; assume constraint { s.b.k <= 3.0 } require constraint { s.a.o >= 5.0 } } satisfy r by s;`, ['check: violated r', 'smt: refuted r in s', 'literal: refuted r in s', 'check: violated r in s']],
  ]);
  it('and no configuration is judged by it', async () => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part def Battery { attribute mass : Real; } part def Frame { attribute load : Real default = 10.0; } part car { part battery : Battery { attribute :>> mass = 50.0; } part frame : Frame;
      variation part mount { variant part heavy { bind frame.load = battery.mass; } variant part light; } assert constraint { frame.load <= 20.0 } } }`);
    expect(variabilityReport(model!).owners.flatMap((o) => o.evaluations.map((e) => e.verdict)).filter((verdict) => verdict === 'holds')).toEqual([]);
  });
});

describe('what nothing can make another stays', () => {
  each([
    ['a number that is stated', wired('part h [0..1] { bind b.k = a.o; }', 'part :>> b { attribute :>> k = 2.5; }'), ['check: satisfied r in s', 'literal: holds-at-values r in s']],
    ['a binding that a special says is there', wired('part h [0..1] { bind b.k = a.o; }', 'part :>> h [1];'), ['check: violated r in s', 'smt: refuted r in s', 'literal: refuted r in s', 'at values: inconsistent S']],
    ['a default, where the other has the same number', wired('part h [0..1] { bind b.k = a.o; }', '').replace('o = 5.0', 'o = 2.0'), ['check: satisfied r', 'smt: proved r in s', 'literal: holds-at-values r in s']],
  ]);
});

describe('two parts that a binding makes one have one number', () => {
  // k is 5 in s, and 2 is what the type has: what is said of s reads the 5, by whichever of the two names.
  const right = ['check: satisfied r', 'check: violated r in s', 'smt: refuted r in s', 'literal: refuted r in s', 'consistency: consistent S', 'at values: inconsistent S', 'bounds s.b.k: optimum min 5', 'bounds s.b.k: optimum max 5', 'bounds asked s.b.k: vacuous min', 'bounds asked s.b.k: vacuous max'];
  const ask = { bounds: ['P::s.b.k'] };
  each([
    ['given by the reference', wired('ref part r : B; bind r = b; bind r.k = a.o;'), right, ask],
    ['the other way round', wired('ref part r : B; bind b = r; bind r.k = a.o;'), right, ask],
    ['given by another part', wired('part c : B; bind c = b; bind c.k = a.o;'), right, ask],
    ['given by the part that is asked', wired('ref part r : B; bind r = b; bind b.k = a.o;'), right, ask],
  ]);
});

describe('what a definition asserts is no fact where the usage of it need not be there', () => {
  const PORTS = 'part def A { attribute o : Real; } part def B { attribute k : Real; } interface def Equal { end part x : A; end part y : B; assert constraint { x.o == y.k } } interface def Near { end part x : A; end part y : B; attribute gap : Real = y.k - x.o; assert constraint { gap <= 1.0 } }';
  const linked = (wiring: string, right: string): string => `${PORTS} part def S { part a : A; part b : B; ${wiring} } part s : S { part :>> a { attribute :>> o = 5.0; } } requirement r { subject s : S; require constraint { s.b.k ${right} } } satisfy r by s;`;
  const open = ['consistency: consistent S', 'at values: consistent S', 'bounds asked s.b.k: optimum min 8', 'bounds asked s.b.k: unbounded max', 'bounds s.b.k: unbounded min', 'bounds s.b.k: unbounded max', 'solve: feasible'];
  onlyRight([
    ['an interface there may be none of', linked('interface i : Equal [0..1] connect a to b;', '>= 8.0'), open, k],
    ['an interface in a part there may be none of', linked('part h [0..1] { interface i : Equal connect a to b; }', '>= 8.0'), open, k],
    ['an interface without a name, in parts there may be none of', linked('part h [0..*] { interface : Equal connect x ::> a to y ::> b; }', '>= 8.0'), open, k],
    ['what it asserts of a number that it works out from its ends', linked('interface i : Near [0..1] connect a to b;', '>= 8.0'), open, k],
    ['and what a part asserts of such a number', linked('part h [0..1] { attribute gap : Real = b.k - a.o; assert constraint { gap <= 1.0 } }', '>= 8.0'), open, k],
  ]);
  each([
    ['and it is one where the interface is there', linked('interface i : Near connect a to b;', '<= 7.0'), ['smt: proved r in s', 'consistency: consistent S', 'at values: consistent S', 'bounds s.b.k: unbounded min', 'bounds s.b.k: optimum max 6', 'bounds asked s.b.k: unbounded min', 'bounds asked s.b.k: optimum max 6'], { bounds: ['P::s.b.k'] }],
    ['a default, where nobody says anything of the other', wired('part h [0..1] { bind b.k = a.o; }', '').replace('attribute :>> o = 5.0;', ''), ['check: satisfied r', 'literal: holds-at-values r']],
  ]);
});

it.each(['port', 'item'])('a flow of a whole %s, with a default where it goes, is asked at the values without a fault', async (kind) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${kind} def W { attribute v : Real; } part def A { ${kind} o : W { attribute :>> v = 9.0; } } part def B { ${kind} k : W { attribute :>> v default = 5.0; } }
    part def S { part a : A; part b : B; flow from a.o to b.k; } part s : S; requirement r { subject s : S; require constraint { s.b.k.v <= 6.0 } } satisfy r by s; }`);
  expect((await consistencyReport(model!, { withValues: true })).groups.map((g) => g.outcome)).toEqual(['inconclusive']);
}, 60_000);
