/**
 * What is said of a part from elsewhere is read of that part, or no definite word that it could change leaves: by a binding in a part that
 * only wires others, by a binding of two wholes, by a reference or an end of a narrower type or with a body, from a package, and for a
 * part that no `satisfy` names. What every command says for certain of each model is worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };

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
