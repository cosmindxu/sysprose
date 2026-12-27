/**
 * A call of a calculation, asked of every part of the tool that reads a value: each gives the answer the formula gives where the
 * call stands, or says it cannot ({@link ../support/one-reading}).
 */
import { ModelApi } from '../../src/api/sdk';
import { loadModelText } from '../../src/text/load';
import { describe, expect, it } from 'vitest';
import { askEverywhere, askReports, reportedX, valuesOfX, type Truth, type Way } from '../support/one-reading';

/** The surfaces that answer, and otherwise than the text. */
const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, t]) => t !== '-' && t !== truth).map(([s, t]) => `${s} ${t}`);

const AREA = 'calc def Area { in w : LengthValue; in h : LengthValue; return a : AreaValue = w * h; }';
const DBL = 'calc def Dbl { in v : Real; return : Real = v * 2.0; }';
const LOAD = 'attribute c : Boolean = false; attribute m : MassValue = 5000 [g];';

const CALLS: Way[] = [
  { name: 'true', beside: AREA, holds: '', relation: 'Area(2 [m], 3 [m]) > 5 [m**2]', truth: 'T' },
  { name: 'false', beside: AREA, holds: '', relation: 'Area(2 [m], 3 [m]) > 7 [m**2]', truth: 'F' },
  { name: 'in two units', beside: AREA, holds: 'attribute a : LengthValue = 200 [cm]; attribute b : LengthValue = 3 [m];', relation: 'Area(a, b) > 5 [m**2]', truth: 'T' },
  { name: 'in two units, false', beside: AREA, holds: 'attribute a : LengthValue = 200 [cm]; attribute b : LengthValue = 3 [m];', relation: 'Area(a, b) > 7 [m**2]', truth: 'F' },
  { name: 'a feature with no value', beside: AREA, holds: 'attribute a : LengthValue;', relation: 'Area(a, 3 [m]) > 5 [m**2]', truth: '-' },
  { name: 'a bare result', beside: 'calc def F { in a : Real; in b : Real; a - b }', holds: '', relation: 'F(5.0, 2.0) == 3.0', truth: 'T' },
  { name: 'parameters named as features of the caller', beside: 'calc def F { in a : Real; in b : Real; return : Real = a - 2.0 * b; }', holds: 'attribute a : Real = 1.0; attribute b : Real = 5.0;', relation: 'F(b, a) == 3.0', truth: 'T' },
  { name: 'a power of a negative', beside: 'calc def Sq { in x : Real; return : Real = x ** 2; }', holds: '', relation: 'Sq(-3.0) == 9.0', truth: 'T' },
  { name: 'a sum doubled', beside: DBL, holds: 'attribute x : Real = 3.0;', relation: 'Dbl(x + 1.0) == 8.0', truth: 'T' },
  { name: 'a difference beside a minus', beside: 'calc def F { in a : Real; return : Real = a - 1.0; }', holds: 'attribute x : Real = 3.0;', relation: '5.0 - F(x) == 3.0', truth: 'T' },
  { name: 'a Boolean result', beside: 'calc def Fits { in m : MassValue; in top : MassValue; return : Boolean = m < top; }', holds: LOAD, relation: 'Fits(m, 10 [kg])', truth: 'T' },
  { name: 'not a Boolean result', beside: 'calc def Fits { in m : MassValue; in top : MassValue; return : Boolean = m < top; }', holds: LOAD, relation: 'not Fits(m, 10 [kg])', truth: 'F' },
  { name: 'a condition', beside: 'calc def Pick { in c : Boolean; in x : Real; return : Real = if c ? x else 1.0; }', holds: 'attribute x : Real = 5.0;', relation: 'Pick(x > 3.0, x) == 5.0', truth: 'T' },
  { name: 'a ratio', beside: 'calc def Ratio { in a : MassValue; in b : MassValue; return : Real = a / b; }', holds: `${LOAD} attribute t : MassValue = 10 [kg];`, relation: 'Ratio(m, t) > 0.4', truth: 'T' },
  { name: 'a string', beside: 'calc def IsA { in s : String; return : Boolean = s == "a"; }', holds: 'attribute s : String = "a";', relation: 'IsA(s)', truth: 'T' },
  { name: 'a temperature', beside: 'calc def Warm { in t : ThermodynamicTemperatureValue; return : Boolean = t > 290 [K]; }', holds: 'attribute t : ThermodynamicTemperatureValue = 20 [°C];', relation: 'Warm(t)', truth: 'T' },
  { name: 'a remainder', beside: 'calc def Rem { in n : Integer; return : Integer = n % 3; }', holds: 'attribute n : Integer = -7;', relation: 'Rem(n) == -1', truth: 'T' },
  { name: 'by name', beside: AREA, holds: 'attribute w : LengthValue = 300 [cm]; attribute h : LengthValue = 2 [m];', relation: 'Area(w = h, h = w) > 7 [m**2]', truth: 'F' },
  { name: 'by name in another order', beside: 'calc def F { in a : Real; in b : Real; return : Real = a - b; }', holds: '', relation: 'F(b = 2.0, a = 5.0) == 3.0', truth: 'T' },
  { name: 'a default', beside: 'calc def F { in x : Real; in kk : Real default = 2.0; return : Real = x * kk; }', holds: 'attribute kk : Real = 9.0;', relation: 'F(3.0) == 6.0', truth: 'T' },
  { name: 'a default in another unit', beside: 'calc def F { in m : MassValue; in e : MassValue default = 5 [kg]; return : MassValue = m + e; }', holds: LOAD, relation: 'F(m) > 9500 [g]', truth: 'T' },
  { name: 'a default that reads another parameter', beside: 'calc def F { in x : Real; in y : Real default = x + 1.0; return : Real = x * y; }', holds: 'attribute x : Real = 9.0;', relation: 'F(3.0) == 12.0', truth: 'T' },
  { name: 'one calling another', beside: `${AREA} calc def Vol { in w : LengthValue; in h : LengthValue; in d : LengthValue; return v : VolumeValue = Area(h, w) * d; }`, holds: 'attribute w : LengthValue = 400 [cm];', relation: 'Vol(2 [m], 3 [m], w) > 23 [m**3]', truth: 'T' },
  { name: 'a call in an argument', beside: DBL, holds: 'attribute x : Real = 3.0;', relation: 'Dbl(Dbl(x) - 1.0) > 10.0', truth: 'F' },
  { name: 'a feature of the package the caller names otherwise', beside: 'attribute g : Real = 3.0; calc def F { in x : Real; return : Real = x + g; }', holds: 'attribute g : Real = 9.0;', relation: 'F(1.0) == 4.0', truth: 'T' },
  { name: 'in a definition read through an instance', beside: 'part def B { attribute w : Real default = 1.0; calc def F { in x : Real; return : Real = x * w; } attribute y : Real = F(3.0); }', holds: 'part b : B { attribute :>> w = 5.0; }', relation: 'b.y > 10.0', truth: 'T' },
  { name: 'by a usage with its values', beside: `${AREA} part def B { attribute width : LengthValue default = 2 [m]; calc area : Area { in w = width; in h = 3 [m]; } }`, holds: 'part b : B { attribute :>> width = 400 [cm]; attribute y : AreaValue = area(); }', relation: 'b.y > 11 [m**2]', truth: 'T' },
  { name: 'inherited, over a feature the part redefines', beside: 'part def B { attribute w : Real default = 2.0; calc f { in x : Real; return : Real = x * w; } }', holds: 'part b : B { attribute :>> w = 5.0; attribute y : Real = f(3.0); }', relation: 'b.y == 15.0', truth: 'T' },
  { name: 'by a usage', beside: 'calc f : Dbl; calc def Dbl { in v : Real; return : Real = v * 2.0; }', holds: '', relation: 'f(4.0) == 8.0', truth: 'T' },
  { name: 'through a feature', beside: AREA, holds: 'attribute s : AreaValue = Area(2 [m], 3 [m]);', relation: 's > 5 [m**2]', truth: 'T' },
];

/** Calls that must be decided by none, though most would be if the formula were only written in place of the call. */
const REFUSED: Way[] = [
  { name: 'a bare number beside the result', beside: 'calc def F { in m : MassValue; return : MassValue = m; }', holds: LOAD, relation: 'F(m) < 10.0', truth: '-' },
  { name: 'a bare number compared in the body', beside: 'calc def F { in m : MassValue; return : Boolean = m < 10; }', holds: LOAD, relation: 'F(m)', truth: '-' },
  { name: 'a bare number in a branch', beside: 'calc def F { in c : Boolean; in m : MassValue; return : MassValue = if c ? m else 5; }', holds: LOAD, relation: 'F(c, m) > 4000 [g]', truth: '-' },
  { name: 'a bare result for a mass', beside: 'calc def F { in z : Real; return : MassValue = z * 5; }', holds: '', relation: 'F(1.0) > 4000 [g]', truth: '-' },
  { name: 'a parameter that is not read', beside: 'calc def F { in x : Real; return : Real = 5.0; }', holds: '', relation: 'F(1.0 / 0.0) > 1.0', truth: '-' },
  { name: 'a parameter that is not read, given nothing there is', beside: 'calc def F { in x : Real; return : Real = 5.0; }', holds: '', relation: 'F(nope) > 1.0', truth: '-' },
  { name: 'a result of another dimension', beside: 'calc def F { in z : LengthValue; return : AreaValue = z; }', holds: '', relation: 'F(3 [m]) > 2 [m]', truth: '-' },
  { name: 'half an Integer', beside: 'calc def F { in n : Integer; return : Integer = n / 2; }', holds: 'attribute n : Integer = 7;', relation: 'F(n) > 3.2', truth: '-' },
  { name: 'an untyped number', beside: AREA, holds: 'attribute v = 4;', relation: 'Area(v, v) > 5 [m**2]', truth: '-' },
  { name: 'a calculation an instance has another of, by another name', beside: 'part def B { calc f { in x : Real; return : Real = x * 2.0; } attribute y : Real = f(3.0); } part def C :> B { calc g :>> f { in x : Real; return : Real = x * 100.0; } }', holds: 'part cc : C;', relation: 'cc.y == 6.0', truth: '-' },
  { name: 'a missing argument', beside: DBL, holds: '', relation: 'Dbl() > 5.0', truth: '-' },
  { name: 'a step of its own', beside: 'calc def F { in x : Real; attribute t : Real = x; return : Real = t; }', holds: '', relation: 'F(5.0) > 1.0', truth: '-' },
  { name: 'a bare default for a mass', beside: 'calc def F { in m : MassValue; in e : MassValue default = 5; return : MassValue = m + e; }', holds: LOAD, relation: 'F(m) > 5500 [g]', truth: '-' },
  { name: 'each calling the other', beside: 'calc def F { in v : Real; return : Real = G(v); } calc def G { in v : Real; return : Real = F(v); }', holds: '', relation: 'F(1.0) > 0.0', truth: '-' },
  { name: 'beside something decided', beside: 'calc def F { in x : Real; attribute t : Real = x; return : Real = t; }', holds: '', relation: 'F(5.0) > F(5.0)', truth: '-' },
];

/** Calls whose formula the check itself does not decide: it reads no literal of an enumeration, and a full name only of a stated number. */
const PARTLY: Way[] = [
  { name: 'a literal of an enumeration', beside: 'enum def Mode { enum hi; enum lo; } calc def F { in m : Mode; return : Real = if m == Mode::hi ? 5.0 else 1.0; }', holds: 'attribute m : Mode = Mode::lo;', relation: 'F(m) > 3.0', truth: 'F' },
  { name: 'a derived feature of the package the caller names otherwise', beside: 'attribute k0 : Real = 1.0; attribute g : Real = k0 * 3.0; calc def F { in x : Real; return : Real = x + g; }', holds: 'attribute g : Real = 9.0;', relation: 'F(1.0) > 5.0', truth: 'F' },
];

const NUMBERS: { name: string; beside: string; holds: string; x: number | undefined }[] = [
  { name: 'a product', beside: AREA, holds: 'attribute x : AreaValue = Area(200 [cm], 3 [m]);', x: 6 },
  { name: 'a literal', beside: 'calc def K { return r : Real = 5.0; }', holds: 'attribute x : Real = K();', x: 5 },
  { name: 'a literal in a unit', beside: 'calc def K { return r : MassValue = 5000 [g]; }', holds: 'attribute x : MassValue = K();', x: 5000 },
  { name: 'twice another', beside: DBL, holds: 'attribute y : Real = 2.0; attribute x : Real = Dbl(y);', x: 4 },
  { name: 'of another dimension', beside: AREA, holds: 'attribute x : MassValue = Area(2 [m], 3 [m]);', x: undefined },
  { name: 'of a bare number', beside: 'calc def K { in z : Real; return r = z; }', holds: 'attribute x : MassValue = K(5.0);', x: undefined },
  { name: 'given by itself', beside: DBL, holds: 'attribute x : Real = Dbl(x);', x: undefined },
];

describe('a call of a calculation, every surface', () => {
  it.each(CALLS)('$name', async (way) => {
    const got = await askEverywhere(way);
    expect(wrong(got, way.truth)).toEqual([]);
    expect(got.check, 'the check decides what the text does').toBe(way.truth);
  }, 120_000);

  it.each(CALLS)('the reports: $name', async (way) => {
    const got = await askReports(way);
    expect(wrong(got, way.truth)).toEqual([]);
    expect(got.rest, 'the list of constraints decides what the text does').toBe(way.truth);
    if (way.name === 'false') expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, way.truth])));
  }, 120_000);

  it.each(REFUSED)('decided by none: $name', async (way) => {
    expect(wrong(await askEverywhere(way), '-')).toEqual([]);
    expect(wrong(await askReports(way), '-')).toEqual([]);
  }, 120_000);

  it.each(PARTLY)('never otherwise than the text does: $name', async (way) => {
    expect(wrong(await askEverywhere(way), way.truth)).toEqual([]);
    expect(wrong(await askReports(way), way.truth)).toEqual([]);
  }, 120_000);

  it.each(NUMBERS)('the number of a feature: $name', async ({ beside, holds, x }) => {
    const got = { ...(await valuesOfX({ beside, holds })), ...(await reportedX({ beside, holds })) };
    expect(Object.entries(got).filter(([, v]) => v !== undefined && !(typeof v === 'number' && x !== undefined && Math.abs(v - x) <= 1e-9 * Math.abs(x)))).toEqual([]);
    if (x !== undefined) expect(got.table).toBeCloseTo(x, 9);
  }, 120_000);
});

describe('a call where a value is a variant’s, a part’s own, or of nothing', () => {
  const HEAD = 'private import ScalarValues::*; calc def Dbl { in x : Real; return r : Real = 2.0 * x; } calc def Un { in x : Real; in z : Real; return r : Real = x; } attribute w : Real;';
  const CAR =
    'part def Q { attribute q : Real default = 1.0; attribute k : Real = Dbl(2.0); } part def Car { variation part pt : Q { variant part va : Q { :>> q = 5.0; } variant part vb : Q { :>> q = 6.0; } } } part car : Car;';
  const HELD = 'part def H { attribute m : Real; } requirement def R { subject s : H; require constraint { CALL <= 10.0 } } requirement r : R; part h : H { :>> m = 9.0; satisfy r; }';
  const checksOf = async (body: string) => {
    const { model } = await loadModelText(`package P { ${HEAD} ${body} }`);
    return new ModelApi(model!).checkConstraints();
  };

  it('is undecided through a variation whose variants give the argument, as the formula by hand is', async () => {
    for (const f of ['Dbl(car.pt.q)', '2.0 * car.pt.q']) {
      const [c] = await checksOf(`${CAR} constraint c { ${f} <= 4.0 }`);
      expect([f, c!.result]).toEqual([f, 'unknown']);
      expect(c!.message).toContain('the variation pt');
    }
  });

  it('is decided there where no variant changes what it reads', async () => {
    expect((await checksOf(`${CAR} constraint c { car.pt.k <= 4.0 }`)).map((c) => c.result)).toEqual(['satisfied']);
  });

  it('says why it is not read, and in the author’s words what was, in a model with a variation', async () => {
    const [un, dbl] = await checksOf(`${CAR} constraint c { Un(1.0, w) <= 4.0 } constraint d { Dbl(3.0) <= 4.0 }`);
    expect(un!.message).toContain('`Un` is not read: its body does not read `z`');
    expect([dbl!.result, (dbl as { written?: string }).written]).toEqual(['violated', 'Dbl(3.0) <= 4.0']);
  });

  it('is judged at the part that holds a satisfy with no `by`, as the formula by hand is', async () => {
    for (const f of ['Dbl(s.m)', '2.0 * s.m']) {
      const [c] = await checksOf(HELD.replace('CALL', f));
      expect([f, c!.instances?.map((i) => i.result)]).toEqual([f, ['violated']]);
    }
  });
});
