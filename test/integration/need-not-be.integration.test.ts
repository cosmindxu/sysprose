/**
 * What is said in a part that need not be there, or in one of several variants, is no fact of what is around it: it is told as not read,
 * and no word leaves that could be another without it. Where a special says that there is one, it holds. What every command says for certain
 * of each model is worked out by hand; what is left out of a list is undecided.
 */
import { describe, expect, it } from 'vitest';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };
/** Whatever is said is so; it need not be all that is so. */
const onlyRight = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect((await certain(body, ask)).filter((word) => !right.includes(word))).toEqual([]); }, 60_000); };

const TYPES = 'part def A { attribute o : Real; } part def B { attribute k : Real; }';
const OF_S = 'part s : S { part :>> a { attribute :>> o = 0.5; } }';
/** At least 2 is asked of the k of s: it is the o of a, 0.5, where there is a harness, and nobody says what it is without one. */
const asked = 'requirement r { subject s : S; require constraint { s.b.k >= 2.0 } } satisfy r by s;';
const k = { bounds: ['P::s.b.k'], solve: true };
const HARNESS = 'part def Harness { ref part x : A; ref part y : B; bind y.k = x.o; }';

describe('a binding in what need not be there says nothing definite of what is around it', () => {
  const wired = (wiring: string, s = OF_S): string => `${TYPES} part def S { part a : A; part b : B; ${wiring} } ${s} ${asked}`;
  onlyRight([
    ['in a part there may be none of', wired('part h [0..1] { bind b.k = a.o; }'), [], k],
    ['in parts there may be none of', wired('part h [0..*] { bind b.k = a.o; }'), [], k],
    ['in a part of one', wired('part box [0..1] { part h { bind b.k = a.o; } }'), [], k],
    ['in one that a special has again, and does not say that it is there', wired('part h [0..1] { bind b.k = a.o; }', 'part s : S { part :>> a { attribute :>> o = 0.5; } part :>> h { attribute note : Real; } }'), [], k],
    ['in one of a type, between its own references', `${HARNESS} ${wired('part h : Harness [0..1] { ref part :>> x = a; ref part :>> y = b; }')}`, [], k],
    ['asserted, and not bound', wired('part h [0..1] { assert constraint { b.k == a.o } }'), [], k],
    ['in one of two variants', wired('variation part w { variant part w1 { bind b.k = a.o; } variant part w2; }'), [], k],
    ['in a part of a package', `${TYPES} part a : A { attribute :>> o = 0.5; } part b : B; part h [0..1] { bind b.k = a.o; } requirement r { subject b : B; require constraint { b.k >= 2.0 } } satisfy r by b;`, [], { bounds: ['P::b.k'], solve: true }],
    ['asked of the type', `${TYPES.replace('attribute o : Real;', 'attribute o : Real; assert constraint { o <= 0.5 }')} part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } ${asked.replace('satisfy r by s;', '')}`, [], { bounds: ['P::S.b.k'], solve: true }],
  ]);
});

describe('and carries no proof', () => {
  const at = (wiring: string): string => `${TYPES.replace('o : Real;', 'o : Real = 0.5;')} part def S { part a : A; part b : B; ${wiring} } part s : S; ${asked.replace('>= 2.0', '<= 1.0')}`;
  onlyRight([
    ['of a part there may be none of', at('part h [0..1] { bind b.k = a.o; }'), [], k],
    ['of one of a type', `${HARNESS} ${at('part h : Harness [0..1] { ref part :>> x = a; ref part :>> y = b; }')}`, [], k],
    ['of a variant', at('variation part w { variant part w1 { bind b.k = a.o; } variant part w2; }'), [], k],
    // Without h the t of s is what nobody says, and c may meet its own promise.
    ['of what a system promises by its parts', `part def C { attribute y : Real; } part def E { attribute i : Real; } part def S { attribute t : Real = e.i; part c : C; part e : E; part h [0..1] { bind e.i = c.y; } } part s : S;
      requirement top { subject s : S; require constraint { s.t <= 3.0 } } requirement sub { subject v : C; require constraint { v.y <= 2.0 } } satisfy top by s; satisfy sub by s.c;`,
      ['consistency: consistent S', 'consistency: consistent C', 'at values: consistent S', 'at values: consistent C'], { refine: true }],
  ]);
});

describe('but what is there says it', () => {
  each([
    ['one that a special says there is', `${TYPES} part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } part s : S { part :>> a { attribute :>> o = 0.5; } part :>> h [1]; } ${asked}`, [
      'consistency: consistent S', 'at values: inconsistent S', 'bounds s.b.k: optimum min 0.5', 'bounds s.b.k: optimum max 0.5', 'bounds asked s.b.k: vacuous min', 'bounds asked s.b.k: vacuous max'], { bounds: ['P::s.b.k'] }],
    ['one of a type that is there', `${TYPES} ${HARNESS} part def S { part a : A; part b : B; part h : Harness { ref part :>> x = a; ref part :>> y = b; } } part s : S { part :>> a { attribute :>> o = 5.0; } } ${asked}`, [
      'smt: proved r in s', 'at values: consistent S', 'bounds s.b.k: optimum min 5', 'bounds s.b.k: optimum max 5', 'bounds asked s.b.k: optimum min 5', 'bounds asked s.b.k: optimum max 5'], { bounds: ['P::s.b.k'] }],
    // A name by a type, `Sink::level`, is that of the part that the type around it has.
    ['one in a type that nothing is said to be of, over the parts it has', 'part def Supply { attribute level : Real = 12.0; } part def Sink { attribute level : Real; } part def Rig { part supply : Supply; part sink : Sink; bind sink.level = supply.level; }', [
      'bounds Rig.sink.level: optimum min 12', 'bounds Rig.sink.level: optimum max 12', 'bounds asked Rig.sink.level: optimum min 12', 'bounds asked Rig.sink.level: optimum max 12'], { bounds: ['P::Rig.sink.level'] }],
  ]);
  it('and the reason names the part', async () => {
    const { loadModelText } = await import('../../src/text/load');
    const { boundsReport, consistencyReport } = await import('../../src/api/verification');
    const { model } = await loadModelText(`package P { private import ScalarValues::*; ${TYPES} part def S { part a : A; part b : B; part h [0..1] { bind b.k = a.o; } } ${OF_S} ${asked} }`, { fileName: 'm.sysml' });
    const { groups } = await consistencyReport(model!, { withValues: true });
    const { bounds } = await boundsReport(model!, { measure: 'P::s.b.k', sense: 'max' });
    expect(groups[0]!.detail).toContain('P::S::h');
    for (const { detail } of [bounds[0]!]) expect(detail).toContain('`h` need not be there, and what is said in it of things around it is said by nobody then');
  }, 60_000);
});

describe('what another name says of a thing is told as not read', () => {
  const LAMP = 'part def Lamp { attribute load : Real; } part lamp : Lamp;';
  const asks = (limit: string): string => `requirement r { subject l : Lamp; require constraint { l.load ${limit} } } satisfy r by lamp;`;
  const load = { bounds: ['P::lamp.load'], solve: true };
  const SMALL = 'part def Small :> Lamp { assert constraint { load <= 5.0 } }';
  const NO_MORE_THAN_5 = ['consistency: inconsistent Lamp', 'at values: inconsistent Lamp', 'bounds lamp.load: unbounded min', 'bounds lamp.load: optimum max 5', 'bounds asked lamp.load: vacuous min', 'bounds asked lamp.load: vacuous max', 'solve: not feasible'];
  onlyRight([
    ['a type denied a number above 5, where 3 is enough', `${LAMP} part def Small :> Lamp { assert not constraint { load > 5.0 } } part def Desk { ref part light : Small = lamp; } part desk : Desk; ${asks('<= 3.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds lamp.load: unbounded min', 'bounds lamp.load: optimum max 5', 'bounds asked lamp.load: unbounded min', 'bounds asked lamp.load: optimum max 3', 'solve: feasible'], load],
    ['the same in a body', `${LAMP} ref part light : Lamp = lamp { assert not constraint { load > 5.0 } } ${asks('<= 3.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds lamp.load: unbounded min', 'bounds lamp.load: optimum max 5', 'bounds asked lamp.load: unbounded min', 'bounds asked lamp.load: optimum max 3', 'solve: feasible'], load],
    // The limit is a number of the design: without the values nothing rules 10 out.
    ['a limit that is a number of the type', `${LAMP} part def Small :> Lamp { attribute limit : Real = 5.0; assert constraint { load <= limit } } part def Desk { ref part light : Small = lamp; } part desk : Desk; ${asks('>= 10.0')}`,
      ['consistency: consistent Lamp', ...NO_MORE_THAN_5.slice(1)], load],
    ['a reference in a desk there may be none of', `${LAMP} ${SMALL} part def Desk { ref part light : Small = lamp; } part desk : Desk [0..1]; ${asks('>= 10.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds lamp.load: unbounded min', 'bounds lamp.load: unbounded max', 'bounds asked lamp.load: optimum min 10', 'bounds asked lamp.load: unbounded max', 'solve: feasible'], load],
    ['a reference in one of two variants', `${LAMP} ${SMALL} variation part w { variant part w1 { ref part light : Small = lamp; } variant part w2; } ${asks('>= 10.0')}`,
      ['consistency: consistent Lamp', 'at values: consistent Lamp', 'bounds lamp.load: unbounded min', 'bounds lamp.load: unbounded max', 'bounds asked lamp.load: optimum min 10', 'bounds asked lamp.load: unbounded max', 'solve: feasible'], load],
  ]);
  each([
    // What is said of the lamp cannot make a Lamp impossible, and is no word on every one.
    ['and leaves what is asked of the type at its default', `part def Lamp { attribute load : Real default = 2.0; constraint low { load <= 3.0 } } part lamp : Lamp; ref part light : Lamp = lamp { attribute :>> load = 9.0; }`,
      ['check: satisfied Lamp::low', 'check: violated Lamp::low in light', 'smt: holds-at-default Lamp::low', 'smt: refuted Lamp::low in light', 'literal: holds-at-default Lamp::low', 'literal: refuted Lamp::low in light']],
  ]);
});
