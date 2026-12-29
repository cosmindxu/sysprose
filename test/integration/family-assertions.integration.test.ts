/**
 * What the definitions used in a family assert of its features, in each configuration.
 *
 * `interface i : F connect eng.o to q;` says of `eng.o` and `q` what F asserts of its ends (KerML 7.4.6, SysML v2 7.13.2), and
 * what a part's own type asserts is said of that part. Where `eng` is a variation, that is true with one variant and false with
 * another. The values are in the text: o.d is 1.0 with `small` and 5.0 with `big`, q.d is 1.0 by the type of q.
 */
import { describe, expect, it } from 'vitest';
import { variabilityLines, variabilityReport } from '../../src/semantics/variability';
import { loadModelText } from '../../src/text/load';

const TYPES = `port def Pt { attribute d : Real default = 1.0; } part def Eng { port o : Pt; port o2 : Pt; }
  interface def F { end a : Pt; end b : Pt; assert constraint same { a.d == b.d } }`;
const D = (v: string): string => `port :>> o { attribute :>> d = ${v}; }`;
const ENG = `variation part eng : Eng { variant part small : Eng { ${D('1.0')} } variant part big : Eng { ${D('5.0')} } }`;
const PICKED = (own = ''): string => `part carB : Car { part :>> eng = eng::big; ${own} } part carS : Car { part :>> eng = eng::small; ${own} }`;
const CAR = (body: string, types = '', picked = PICKED()): string => `${TYPES} ${types} part def Car { ${ENG} port q : Pt; ${body} } ${picked}`;
const I = 'interface i : F connect eng.o to q;';
/** Eng has a p of its own, asserted to be at most 3.0; it is 1.0 with `small` and 5.0 with `big`. */
const P = (small: string, big: string, inEng = ''): string =>
  `part def Eng { attribute p : Real; ${inEng} } part def Big :> Eng { assert constraint low { p <= 3.0 } }
   part def Car { variation part eng : Eng { variant part small : ${small} variant part big : ${big} } } ${PICKED()}`;

const read = async (body: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'p.sysml' });
  const report = variabilityReport(model!);
  const car = report.owners.find((o) => o.name === 'P::Car')!;
  const status = (name: string) => car.configurations.find((c) => c.name === `P::${name}`)?.status;
  return { report, car, big: status('carB'), small: status('carS'), text: variabilityLines(report, 'p.sysml').join('\n') };
};

describe('what a definition asserts of the features of a family is read in each configuration', () => {
  // Each was "configuration P::carB: HOLDS", with exit 0 and no word of the assertion.
  const VIOLATED: [string, string][] = [
    ['an interface', CAR(I)],
    ['a flow', CAR('flow i : G from eng.o to q;', 'flow def G { end a : Pt; end b : Pt; assert constraint same { a.d == b.d } }')],
    ['an interface, its ends by name', CAR('interface i : F connect a ::> eng.o to b ::> q;')],
    ['an interface of a special definition', CAR('interface i : G connect eng.o to q;', 'interface def G :> F { end :>> a; end :>> b; }')],
    ['an interface that each configuration adds', CAR('', '', PICKED(I))],
    ['an interface in each variant', `${TYPES} part def Car { variation part eng : Eng { variant part small : Eng { ${D('1.0')} interface i : F connect o to o2; } variant part big : Eng { ${D('5.0')} interface i : F connect o to o2; } } } ${PICKED()}`],
    ['a limit that is an attribute of the interface', CAR('interface i : L connect eng.o to q;', 'interface def L { end a : Pt; end b : Pt; attribute cap : Real = 3.0; assert constraint low { a.d <= cap } }')],
    ['the type of a variation', P('Eng { attribute :>> p = 1.0; }', 'Eng { attribute :>> p = 5.0; }', 'assert constraint low { p <= 3.0 }')],
    ['the type of one variant', P('Eng { attribute :>> p = 1.0; }', 'Big { attribute :>> p = 5.0; }')],
    ['one variant itself', P('Eng { attribute :>> p = 1.0; }', 'Eng { attribute :>> p = 5.0; assert constraint low { p <= 3.0 } }')],
    ['the type of a variation, of a variant whose type redefines the assertion', `part def Soft :> Eng { assert constraint :>> low { p <= 9.0 } } ${P('Eng { attribute :>> p = 1.0; }', 'Soft { attribute :>> p = 5.0; }', 'assert constraint low { p <= 3.0 }')}`],
    ['the type of a variation given by its definition', `part def Eng { attribute p : Real; assert constraint low { p <= 3.0 } }
      variation part def EngV :> Eng { variant part small : Eng { attribute :>> p = 1.0; } variant part big : Eng { attribute :>> p = 5.0; } }
      part def Car { part eng : EngV; } part carB : Car { part :>> eng = EngV::big; } part carS : Car { part :>> eng = EngV::small; }`],
  ];
  it.each(VIOLATED)('%s', async (_name, body) => {
    const { report, big, small } = await read(body);
    expect([big, small]).toEqual(['violated', expect.stringMatching(/^holds/)]);
    expect(report.exitCode).toBe(1);
  });

  // A value of the family that is worked out from what is selected is read for the family, and in each configuration.
  it.each([
    ['a part, of an attribute around it', CAR('attribute g : Real = eng.o.d; part w { assert constraint low { g <= 3.0 } }')],
    ['the general of the family', `${TYPES} part def Base { attribute g : Real; assert constraint low { g <= 3.0 } } part def Car :> Base { ${ENG} attribute :>> g = eng.o.d; } ${PICKED()}`],
  ])('%s', async (_name, body) => {
    const { report, car, text } = await read(body);
    expect(car.evaluations.map((e) => [e.verdict, e.holds, e.violated])).toEqual([['violated', 1, 1]]);
    expect(text).toMatch(/VIOLATED {2}eng = eng::big — g = 5/);
    expect(text).toMatch(/configuration P::carB: VIOLATED\n +VIOLATES constraint low/);
    expect(report.exitCode).toBe(1);
  });
});

describe('what is not read of it is said, and no configuration holds without a word of it', () => {
  // Each was "configuration P::carB: HOLDS", with exit 0. The reason is what the text leaves open, or what this tool does not follow.
  it.each([
    ['ends in another order', CAR('interface i : F connect b ::> eng.o to a ::> q;'), 'the ends are written in another order than its definition has them'],
    ['a port there are two of', CAR(I).replace('port q : Pt;', 'port q : Pt[2];'), '`q` has the multiplicity [2]'],
    ['an interface there may be none of', CAR('interface i : F [0..1] connect eng.o to q;'), '`i` has the multiplicity [0..1]'],
    ['an attribute of the interface over its end', CAR('interface i : L connect eng.o to q;', 'interface def L { end a : Pt; end b : Pt; attribute x : Real = a.d; assert constraint low { x <= 3.0 } }'), 'i.x'],
    ['a value of a part from what is selected', CAR('part w : W { attribute :>> m = eng.o.d; }', 'part def W { attribute m : Real; assert constraint low { m <= 3.0 } }'), 'w.m'],
    ['a connection outside the family', `${CAR('')} part top { part c : Car; port q : Pt; interface i : F connect c.eng.o to q; }`, "stands outside the superset owner's body"],
  ])('%s', async (_name, body, why) => {
    const { report, big, small, text } = await read(body);
    expect([big, small]).toEqual(['holds-over-read-constraints', 'holds-over-read-constraints']);
    expect(text).toMatch(/constraint \w+ in [\w:.]+: NOT READ/);
    expect(text).toContain(why);
    expect(report.exitCode).toBe(2);
  });
});

describe('what a configuration has of its own is read there', () => {
  const OWN = PICKED('port :>> q { attribute :>> d = 5.0; }');
  // The family's q.d is 1.0 by default, and each configuration's is 5.0: carB satisfies it (5 == 5), and carS does not (1 == 5).
  it.each([
    ['of an interface', CAR(I, '', OWN)],
    ['of the family itself', CAR('assert constraint same { eng.o.d == q.d }', '', OWN)],
  ])('a value in place of a default: %s', async (_name, body) => {
    const { big, small, text } = await read(body);
    // carB has d = 5 on both sides, by its own value.
    expect([big, small]).toEqual(['holds', 'violated']);
    // It said "VIOLATES constraint same — eng.o.d = 5, q.d = 1 (its selection is valid; the configuration does not satisfy it)" of carB.
    expect(text.slice(text.indexOf('configuration P::carB'), text.indexOf('configuration P::carS'))).not.toMatch(/violate/i);
  });

  it('an assertion that redefines that of the type, in one variant, beside the one it redefines', async () => {
    // A redefinition is a subsetting (KerML 7.3.4.5): what big's `low` says holds beside `p <= 3.0`, as `check` and `verify` ask it, and p is 5.0.
    const of = (p: string) => read(P('Eng { attribute :>> p = 1.0; }', `Eng { attribute :>> p = ${p}; assert constraint :>> low { p <= 10.0 } }`, 'assert constraint low { p <= 3.0 }'));
    const { report, big, small } = await of('5.0');
    expect([big, small, report.exitCode]).toEqual(['violated', expect.stringMatching(/^holds/), 1]);
    expect((await of('2.0')).report.exitCode).toBe(0);
  });
});

it('what no selection has a part in, or is not asserted, is no matter of the family', async () => {
  const said = await read(CAR('part w : W; interface i : H connect eng.o to q;', 'part def W { attribute k : Real = 5.0; assert constraint { k <= 3.0 } } interface def H { end a : Pt; end b : Pt; constraint same { a.d == b.d } }'));
  expect([said.big, said.small, said.report.exitCode, said.car.constraints, said.car.displaced]).toEqual(['holds', 'holds', 0, [], []]);
});
