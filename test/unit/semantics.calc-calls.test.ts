/** A call of a calculation, read as the calculation's body with the arguments in it ({@link ../../src/semantics/calculation-calls}). */
import { describe, expect, it } from 'vitest';
import { writtenModel, pathValuesNested } from '../../src/semantics/path-values';
import { unreadCalls } from '../../src/semantics/calculation-calls';
import { modelOf, named, readingOf } from '../support/calc-calls';

const AREA = 'calc def Area { in w : LengthValue; in h : LengthValue; return a = w * h; }';
const DBL = 'calc def Dbl { in v : Real; return : Real = v * 2.0; }';
const LOAD = 'attribute c : Boolean = false; attribute m : MassValue = 5000 [g];';

describe('a call by position', () => {
  it.each([
    ['return a = …', 'return a = w * h;'],
    ['return a : T = …', 'return a : AreaValue = w * h;'],
    ['return attribute a = …', 'return attribute a = w * h;'],
    ['return : T = …', 'return : AreaValue = w * h;'],
    ['a bare result', 'w * h'],
    ['a bare result of a stated type', 'return : AreaValue; w * h'],
  ])('is read where the result is written %s', async (_, result) => {
    const r = await readingOf(`calc def Area { in w : LengthValue; in h : LengthValue; ${result} } constraint k { Area(2 [m], 3 [m]) > 5 [m**2] }`);
    expect(r).toEqual({ text: '((2 [m]) * (3 [m])) > 5 [m**2]', why: [] });
  });

  it.each([
    ['a guard', `part h { attribute x : Real = 1.0; state s { state a; state b; transition k first a accept go if Dbl(x) > 1.0 then b; } }`, 'k', '(x * 2.0) > 1.0'],
    ['a value that is the call', 'attribute x : Real = 1.0; attribute k : Real = Dbl(x);', 'k', 'x * 2.0'],
    ['a requirement', 'requirement r { attribute x : Real = 1.0; require constraint k { Dbl(x) > 1.0 } }', 'k', '(x * 2.0) > 1.0'],
    ['an argument that is a sum', 'attribute x : Real = 1.0; constraint k { Dbl(x + 1.0) > 1.0 }', 'k', '((x + 1.0) * 2.0) > 1.0'],
    ['a negative argument', 'constraint k { Dbl(-3.0) < 1.0 }', 'k', '((-3.0) * 2.0) < 1.0'],
    ['a constraint definition, of its own parameter', 'constraint def Big { in v : Real; Dbl(v) > 5.0 } constraint c : Big { in v = 3.0; }', 'Big', '(v * 2.0) > 5.0'],
    ['two calls', 'constraint k { Dbl(1.0) < Dbl(2.0) }', 'k', '(1.0 * 2.0) < (2.0 * 2.0)'],
    ['a qualified name', 'constraint k { P::Dbl(1.0) < 3.0 }', 'k', '(1.0 * 2.0) < 3.0'],
    ['a word that looks like a call in a string', 'attribute s : String = "a"; constraint k { s == "Dbl(1.0)" and Dbl(1.0) > 1.0 }', 'k', 's == "Dbl(1.0)" and (1.0 * 2.0) > 1.0'],
  ])('is read in %s', async (_, body, name, text) => {
    expect(await readingOf(`calc def Dbl { in v : Real; return : Real = v * 2.0; } ${body}`, name)).toEqual({ text, why: [] });
  });

  it('is read where a unit is put on the result in the calculation', async () => {
    expect((await readingOf('calc def Kilos { in z : Real; return : MassValue = z [kg]; } attribute k : MassValue = Kilos(5.0);')).text).toBe('(5.0) * 1.0 [kg]');
  });

  it('is read in the effect of a transition, where it gives what the feature takes', async () => {
    const effectOf = async (type: string): Promise<{ effect: unknown; why: readonly string[] }> => {
      const m = await modelOf(`calc def Dbl { in v : Real; return : Real = v * 2.5; } part h { attribute x : ${type} := 1; state s { state a; state b; transition k first a accept go do assign x := Dbl(2.0) then b; } }`);
      const reading = pathValuesNested(m);
      return { effect: named(reading, 'k').attrs.effect, why: unreadCalls(reading, named(m, 'k').id) };
    };
    expect(await effectOf('Real')).toEqual({ effect: 'x = (2.0 * 2.5)', why: [] });
    expect((await effectOf('Integer')).why[0]).toContain('`x` is an Integer');
  });

  it('puts each argument in once, whatever the arguments are called', async () => {
    const swap = 'calc def Swap { in a : Real; in b : Real; return : Real = a - 2.0 * b; }';
    expect((await readingOf(`${swap} attribute a : Real = 1.0; attribute b : Real = 5.0; constraint k { Swap(b, a) == 3.0 }`)).text).toBe('(b - 2.0 * a) == 3.0');
  });

  it.each(['3.0', '3 [kg]', '-3', 'true', '"a"', '0.12345678901234567890'])('a call whose result is %s gives the feature what the literal gives it', async (literal) => {
    const [called, written] = await Promise.all(['K()', literal].map((v) => modelOf(`calc def K { return r = ${literal}; } attribute k = ${v};`)));
    const { line: _a, ...got } = named(pathValuesNested(called!), 'k').attrs as Record<string, unknown>;
    // A number the author wrote there is kept beside its value, for a budget; a call has none.
    const { line: _b, numberWritten: _n, ...want } = named(pathValuesNested(written!), 'k').attrs as Record<string, unknown>;
    expect(got).toEqual(want);
  });
});

describe('arguments by name, and the values a calculation gives its parameters', () => {
  const DEF = 'calc def F { in x : Real; in kk : Real default = 2.0; return : Real = x - kk; }';
  it.each([
    ['by name, in another order', AREA, 'Area(h = 3 [m], w = 2 [m]) > 5 [m**2]', '((2 [m]) * (3 [m])) > 5 [m**2]'],
    ['by a name in quotes', "calc def F { in 'a b' : Real; return : Real = 'a b' * 2.0; }", "F('a b' = 1.0) > 1.0", '(1.0 * 2.0) > 1.0'],
    ['a comparison is no name', 'calc def F { in b : Boolean; return : Boolean = not b; } attribute b : Real = 1.0;', 'F(b == 1.0)', 'not (b == 1.0)'],
    ['a default', DEF, 'F(5.0) == 3.0', '(5.0 - 2.0) == 3.0'],
    ['a default replaced by place', DEF, 'F(5.0, 1.0) == 4.0', '(5.0 - 1.0) == 4.0'],
    ['a default replaced by name', DEF, 'F(kk = 1.0, x = 5.0) == 4.0', '(5.0 - 1.0) == 4.0'],
    ['a default in a unit', 'calc def F { in m : MassValue; in e : MassValue default = 5 [kg]; return : MassValue = m + e; } attribute m : MassValue = 1000 [g];', 'F(m) > 5500 [g]', '(m + (5 [kg])) > 5500 [g]'],
    ['a default that reads another parameter', 'calc def F { in x : Real; in y : Real default = x + 1.0; return : Real = x * y; }', 'F(3.0) == 12.0', '(3.0 * (3.0 + 1.0)) == 12.0'],
    ['a parameter only a replaced default reads', 'calc def F { in x : Real; in y : Real default = x + 1.0; return : Real = y * 2.0; }', 'F(3.0, 5.0) == 10.0', '(5.0 * 2.0) == 10.0'],
    ['a value the calculation holds a parameter to', 'calc def F { in x : Real; in kk : Real = 2.0; return : Real = x * kk; }', 'F(3.0) == 6.0', '(3.0 * 2.0) == 6.0'],
  ])('%s', async (_, def, relation, text) => {
    expect(await readingOf(`${def} constraint k { ${relation} }`)).toEqual({ text, why: [] });
  });

  it.each([
    ['no such parameter', AREA, 'Area(w = 2 [m], d = 3 [m]) > 5 [m**2]', 'it has no parameter `d`'],
    ['the same twice', AREA, 'Area(w = 2 [m], w = 3 [m]) > 5 [m**2]', '`w` is given twice'],
    ['some by name and some by place', AREA, 'Area(2 [m], h = 3 [m]) > 5 [m**2]', 'some of its arguments are given by name and some by place'],
    ['one left out', AREA, 'Area(h = 3 [m]) > 5 [m**2]', '`w` has no value'],
    ['one the calculation holds to a value', 'calc def F { in x : Real; in kk : Real = 2.0; return : Real = x * kk; }', 'F(3.0, 4.0) == 6.0', '`kk` is given, and the calculation holds it to `2.0`'],
    ['a bare default for a mass', 'calc def F { in m : MassValue; in e : MassValue default = 5; return : MassValue = m + e; } attribute m : MassValue = 1 [kg];', 'F(m) > 5500 [g]', '`e` is a MassValue and `5` is a plain number'],
    ['defaults that read each other', 'calc def F { in x : Real default = y; in y : Real default = x; return : Real = x * y; }', 'F() == 6.0', '`x` is given by itself'],
    ['a value it starts from', 'calc def F { in x : Real := 1.0; return : Real = x; }', 'F(2.0) == 6.0', '`x` can be given another value while it runs'],
  ])('%s is refused', async (_, def, relation, why) => {
    const r = await readingOf(`${def} constraint k { ${relation} }`);
    expect(r.why).toHaveLength(1);
    expect(r.why[0]).toContain(why);
  });
});

describe('one calculation calling another, and names of where it is written', () => {
  const VOL = `${AREA} calc def Vol { in w : LengthValue; in h : LengthValue; in d : LengthValue; return v : VolumeValue = Area(h, w) * d; }`;
  const doubling = (n: number): string => `calc def D0 { in v : Real; return : Real = v + v; } ${Array.from({ length: n }, (_, i) => `calc def D${i + 1} { in v : Real; return : Real = D${i}(v) + D${i}(v); }`).join(' ')}`;
  it.each([
    ['a call in a calculation', VOL, 'Vol(2 [m], 3 [m], 4 [m]) > 5 [m**3]', '(((3 [m]) * (2 [m])) * (4 [m])) > 5 [m**3]'],
    ['a call in an argument', DBL, 'Dbl(Dbl(1.0) + 1.0) > 5.0', '(((1.0 * 2.0) + 1.0) * 2.0) > 5.0'],
    ['a call in an argument by name', DBL, 'Dbl(v = Dbl(v = 1.0)) > 3.0', '((1.0 * 2.0) * 2.0) > 3.0'],
    ['a call in a default', `${DBL} calc def F { in x : Real; in y : Real default = Dbl(x); return : Real = x + y; }`, 'F(1.0) > 2.0', '(1.0 + (1.0 * 2.0)) > 2.0'],
    ['with no parameter', 'calc def K { return : Real = 5.0; }', 'K() > 2.0', '5.0 > 2.0'],
    ['a calculation usage', 'calc f { in v : Real; return : Real = v * 2.0; }', 'f(2.0) > 3.0', '(2.0 * 2.0) > 3.0'],
    ['a usage that is a definition', `${DBL} calc f : Dbl;`, 'f(2.0) > 3.0', '(2.0 * 2.0) > 3.0'],
    ['a name that means the same at the call', 'attribute g : Real = 3.0; calc def F { in x : Real; return : Real = x + g; }', 'F(1.0) > 3.0', '(1.0 + g) > 3.0'],
    ['a literal of an enumeration', 'enum def Mode { enum hi; enum lo; } attribute m : Mode = Mode::hi; calc def F { in m : Mode; return : Real = if m == Mode::hi ? 5.0 else 1.0; }', 'F(m) > 3.0', '(if m == Mode::hi ? 5.0 else 1.0) > 3.0'],
  ])('%s', async (_, def, relation, text) => {
    expect(await readingOf(`${def} constraint k { ${relation} }`)).toEqual({ text, why: [] });
  });

  it('writes a name of a package in full where the call would read another', async () => {
    const body = (g: string): string => `attribute g : Real = 3.0; calc def F { in x : Real; return : Real = x + g; } part h { ${g} constraint k { F(1.0) == 4.0 } }`;
    expect((await readingOf(body(''))).text).toBe('(1.0 + g) == 4.0');
    expect((await readingOf(body('attribute g : Real = 9.0;'))).text).toBe('(1.0 + P::g) == 4.0');
    // The feature that holds the call has the name.
    expect((await readingOf('attribute g : Real = 3.0; calc def F { in x : Real; return : Real = x + g; } part h { attribute g : Real = F(1.0); constraint k { g > 1.0 } } attribute q : Real = 1.0;', 'h')).why).toEqual([]);
  });

  it('reads each name where the calculation is written, through every call between', async () => {
    const inner = 'package G { private import ScalarValues::*; attribute c : Real = 3.0; calc def In { in x : Real; return : Real = x * c; } } calc def Out { in c : Real; return : Real = G::In(c) + c; }';
    expect((await readingOf(`${inner} constraint k { Out(2.0) == 8.0 }`)).text).toBe('((2.0 * P::G::c) + 2.0) == 8.0');
  });

  it.each([
    ['each other', 'calc def F { in v : Real; return : Real = G(v); } calc def G { in v : Real; return : Real = F(v); }', 'F(1.0) > 0.0', '`F` is not read: it calls `G`, which is not read: it calls `F`, which is not read: it calls itself'],
    ['one that has steps', 'calc def G { in v : Real; attribute t : Real = v; return : Real = t; } calc def F { in v : Real; return : Real = G(v); }', 'F(1.0) > 0.0', '`F` is not read: it calls `G`, which is not read: it has steps of its own'],
    ['a value of another kind inside', `${AREA} calc def F { in x : Real; return : AreaValue = Area(x, 1 [m]); }`, 'F(1.0) > 0 [m**2]', '`F` is not read: in its call of `Area`, `w` is a LengthValue and `x` is a plain number'],
    ['a value of another kind in an argument', `${AREA} ${DBL}`, 'Dbl(Area(2, 1 [m])) > 0.0', '`Dbl` is not read: in its call of `Area`, `w` is a LengthValue and `2` is a plain number'],
    ['its own result', 'calc def F { in x : Real; return r : Real = x + r; }', 'F(1.0) > 0.0', 'its body reads `r`, its own result'],
    ['a name that is nowhere', 'calc def F { in x : Real; return : Real = x + nope; }', 'F(1.0) > 0.0', 'its body reads `nope`, which names nothing'],
    ['too much doubling', doubling(18), 'D18(1.0) > 0.0', 'written out it is longer than 10000 characters'],
  ])('%s is refused', async (_, def, relation, why) => {
    const t = performance.now();
    const r = await readingOf(`${def} constraint k { ${relation} }`);
    expect(r.why).toHaveLength(1);
    expect(r.why[0]).toContain(why);
    expect(performance.now() - t).toBeLessThan(20_000);
  });

  it.each([
    ['a feature of a part that the caller redefines', 'part def B { attribute w : Real = 2.0; calc def F { in x : Real; return : Real = x * w; } } part b : B { attribute :>> w = 5.0; constraint k { F(3.0) > 10.0 } }'],
    ['a feature of another definition', 'part def B { attribute w : Real = 2.0; calc def F { in x : Real; return : Real = x * w; } } part h { constraint k { B::F(3.0) > 10.0 } }'],
    ['a name a loop or a transition gives', 'attribute c : Real = 1.0; calc def F { in x : Real; return : Real = x + c; } item def Cmd; part h { state s { state a; state b; transition k first a accept c : Cmd if F(1.0) > 1.0 then b; } }'],
  ])('%s is refused, where the name would mean another thing', async (_, body) => {
    const r = await readingOf(body);
    expect(r.why).toHaveLength(body.includes('Cmd') ? 0 : 1);
    if (body.includes('Cmd')) expect(r.text).toBe('(1.0 + P::c) > 1.0');
    else expect(r.why[0]).toContain('its body reads `w`, which means something else where it is called');
  });

  it('a calculation an instance has another of is not read, for the call means the other one there', async () => {
    const body = (b: string): string => `part def B { calc f { in x : Real; return : Real = x; } constraint k { f(3.0) > 10.0 } } part b : B { ${b} }`;
    expect((await readingOf(body(''))).text).toBe('3.0 > 10.0');
    for (const other of ['calc :>> f { in x : Real; return : Real = x * 9.0; }', 'calc g :>> f { in x : Real; return : Real = x * 9.0; }']) {
      expect((await readingOf(body(other))).why, other).toEqual(['`f` is not read: `P::b` has another calculation in its place']);
    }
    const typed = `${DBL} calc def Ten { in v : Real; return : Real = v * 10.0; } part def B { calc f : Dbl; constraint k { f(3.0) > 10.0 } } part b : B { calc g : Ten :>> f; }`;
    expect((await readingOf(typed)).why).toHaveLength(1);
  });

  it('a calculation a part inherits reads the feature the part has in place of the one it names', async () => {
    const body = (b: string): string => `part def B { attribute w : Real = 2.0; calc f { in x : Real; return : Real = x * w; } } part b : B { ${b} constraint k { f(3.0) > 10.0 } }`;
    expect(await readingOf(body('attribute :>> w = 5.0;'))).toEqual({ text: '(3.0 * w) > 10.0', why: [] });
    expect((await readingOf(body('attribute ww :>> w = 5.0;'))).why).toHaveLength(1);
    expect((await readingOf(body('attribute :>> w = 5.0; part q { attribute w : Real = 9.0; constraint kk { f(3.0) > 10.0 } }'), 'kk')).why).toHaveLength(1);
  });

  it('a usage that gives every parameter of its definition a value is read with no arguments', async () => {
    const body = (inner: string, call: string): string => `${AREA} part def B { attribute width : LengthValue = 2 [m]; calc area : Area { ${inner} } constraint k { ${call} > 5 [m**2] } }`;
    expect(await readingOf(body('in w = width; in h = 3 [m];', 'area()'))).toEqual({ text: '(width * (3 [m])) > 5 [m**2]', why: [] });
    expect((await readingOf(body('in w = width;', 'area()'))).why[0]).toContain('`h` has no value');
    expect((await readingOf(body('in h = 3 [m]; in w = width;', 'area()'))).why).toHaveLength(1);
    expect((await readingOf(body('in w = width; in h = 3 [m];', 'area(1 [m])'))).why).toHaveLength(1);
    expect((await readingOf(body('in w = 1.0; in h = 3 [m];', 'area()'))).why[0]).toContain('`w` is a LengthValue and `1.0` is a plain number');
  });

  it('an argument that no part of the result reads has to be a value, and is one only where it is a literal', async () => {
    const F = 'calc def F { in x : Real; in y : Real default = x + 1.0; return : Real = y * 2.0; } attribute z : Real = 0.0; attribute n : Real;';
    // `1.0 / z` is no value, and the relation without it would hold.
    for (const arg of ['1.0 / z', 'n', 'z', '(1.0 / z)', 'x = n']) {
      const call = arg.startsWith('x =') ? `F(${arg}, y = 2.0)` : `F(${arg}, 2.0)`;
      expect((await readingOf(`${F} constraint k { ${call} == 4.0 }`)).why.join(), arg).toContain('its body does not read `x`');
    }
    expect((await readingOf(`${F} calc fb : F { in x = 1.0 / z; in y = 2.0; } constraint k { fb() == 4.0 }`)).why.join()).toContain('its body does not read `x`');
    expect((await readingOf(`${F} constraint k { F(-3.0, 2.0) == 4.0 }`)).text).toBe('(2.0 * 2.0) == 4.0');
  });

  it('a unit put on a quantity in the value a usage gives a parameter is no value', async () => {
    const half = 'calc def Half { in a : AreaValue; return : AreaValue = a / 2.0; } attribute len : LengthValue = 2 [m]; attribute p : Real = 2.0;';
    expect((await readingOf(`${half} calc hf : Half { in a = len [m]; } constraint k { hf() == 1 [m**2] }`)).why.join()).toMatch(/puts a unit on `len`/);
    expect((await readingOf(`${half} calc hf : Half { in a = p [m**2]; } constraint k { hf() == 1 [m**2] }`)).why).toEqual([]);
  });

  it('a call in a definition is read as it is written there, for each instance to read', async () => {
    expect(await readingOf('part def B { attribute w : Real; calc def F { in x : Real; return : Real = x * w; } constraint k { F(3.0) > 10.0 } } part b : B { attribute :>> w = 5.0; }')).toEqual({ text: '(3.0 * w) > 10.0', why: [] });
  });
});

describe('a call that is not read says why', () => {
  const k = (def: string, relation: string, holds = ''): string => `${def} ${holds} constraint k { ${relation} }`;
  it.each([
    ['a local value', k('calc def F { in v : Real; attribute t : Real = v; return : Real = t; }', 'F(1.0) > 0.0'), 'it has steps of its own'],
    ['no result', k('calc def F { in v : Real; }', 'F(1.0) > 0.0'), 'it states no result'],
    ['two results', k('calc def F { in v : Real; return r : Real = v; v * 2.0 }', 'F(1.0) > 0.0'), 'it states two results'],
    ['a result that is a default', k('calc def F { in v : Real; return r : Real default = v; }', 'F(1.0) > 0.0'), 'its result can be given another value'],
    ['sum', k('calc def F { in v : Real; return : Real = sum(v); }', 'F(1.0) > 0.0'), 'it calls `sum`, which this tool does not read'],
    ['itself', k('calc def F { in v : Real; return : Real = F(v); }', 'F(1.0) > 0.0'), 'it calls itself'],
    ['a missing argument', k(AREA, 'Area(2 [m]) > 5 [m**2]'), '`h` has no value'],
    ['a surplus argument', k(AREA, 'Area(2 [m], 3 [m], 4 [m]) > 5 [m**2]'), 'it has 2 parameters and is given 3 arguments'],
    ['a list', k('calc def F { in v : Real[*]; return : Real = v; }', 'F(1.0) > 0.0'), '`v` holds more than one value'],
    ['an out parameter', k('calc def F { in v : Real; out o : Real; return : Real = v; }', 'F(1.0) > 0.0'), '`o` is not an `in` parameter'],
    ['a specialised calculation', k(`${AREA} calc def B :> Area;`, 'B(2 [m], 3 [m]) > 5 [m**2]'), 'it specialises another calculation'],
    ['a call through a part', k('part def B { calc area { in v : Real; return : Real = v; } } part b : B;', 'b.area(1.0) > 0.0'), 'it is called through a part'],
    ['a feature of the result', k('calc def F { in v : Real; return : Real = v; }', 'F(1.0).x > 0.0'), 'a feature of its result is asked for'],
    ['a parameter its body does not read', k('calc def F { in v : Real; return : Real = 5.0; }', 'F(1.0 / 0.0) > 1.0'), 'its body does not read `v`'],
    ['a part', k('part def E { attribute d : Real = 1.0; } calc def F { in e : E; return : Real = e.d; } part x : E;', 'F(x) > 0.0'), '`e` is of a type this tool does not read as a value'],
    ['nothing by that name', k('calc def F { in v : Real; return : Real = v; }', 'F(nope) > 0.0'), '`nope` names nothing here'],
    ['a division by zero', k('calc def F { in v : Real; return : Real = v; }', 'F(1.0 / 0.0) > 0.0'), 'it divides by zero'],
    ['another notation in the argument', k('calc def F { in v : Real; return : Real = v; } attribute x : Real[3];', 'F(x#(1)) > 0.0'), 'an argument is no expression this tool reads'],
    ['a feature with several values', k('calc def F { in v : Real; return : Real = v; } attribute x : Real[3];', 'F(x) > 0.0'), '`x` holds more than one value'],
  ])('%s', async (_, body, why) => {
    const r = await readingOf(body);
    expect(r.why).toEqual([expect.stringMatching(/^`[^`]+` is not read: /)]);
    expect(r.why[0]).toContain(why);
    expect(r.text).toBe(named(await modelOf(body), 'k').attrs.expression);
  });

  it.each([
    ['a mass for a length', AREA, '', 'Area(2 [kg], 3 [m]) > 5 [m**2]', '`w` is a LengthValue and `2 [kg]` is a quantity of another kind'],
    ['a number for a length', AREA, '', 'Area(2, 3 [m]) > 5 [m**2]', '`w` is a LengthValue and `2` is a plain number'],
    ['an untyped number for a length', AREA, 'attribute v = 4;', 'Area(v, 3 [m]) > 5 [m**2]', '`w` is a LengthValue and `v` is a plain number'],
    ['a feature that says nothing of its type', AREA, 'attribute v;', 'Area(v, 3 [m]) > 5 [m**2]', '`w` is a LengthValue and the type of `v` cannot be told'],
    ['a Real for an Integer', 'calc def F { in n : Integer; return : Real = n / 2; }', 'attribute x : Real = 7.0;', 'F(x) > 1.0', '`n` is an Integer and `x` need not be one'],
    ['2.5 for an Integer', 'calc def F { in n : Integer; return : Real = n / 2; }', '', 'F(2.5) > 1.0', '`n` is an Integer and `2.5` need not be one'],
    ['an Integer for a Natural', 'calc def F { in n : Natural; return : Real = n / 2; }', 'attribute i : Integer = 7;', 'F(i) > 1.0', '`n` is a Natural and `i` need not be one'],
    ['a number for a Boolean', 'calc def F { in b : Boolean; return : Real = if b ? 1.0 else 2.0; }', '', 'F(1.0) > 1.0', '`b` is a Boolean and `1.0` is a plain number'],
    ['a result of another dimension', 'calc def F { in z : LengthValue; return : AreaValue = z; }', '', 'F(3 [m]) > 2 [m**2]', 'its result is an AreaValue and `z` is a quantity of another kind'],
    ['a result that need not be an Integer', 'calc def F { in n : Integer; return : Integer = n / 2; }', '', 'F(7) > 3.2', 'its result is an Integer and `n / 2` need not be one'],
    ['a bare number as a mass', 'calc def F { in z : Real; return : MassValue = z * 5; }', '', 'F(1.0) > 4000 [g]', 'its result is a MassValue and `z * 5` is a plain number'],
    ['a bare number in a branch', 'calc def F { in c : Boolean; in m : MassValue; return : MassValue = if c ? m else 5; }', LOAD, 'F(c, m) > 4000 [g]', 'it puts a plain number beside a quantity'],
    ['a bare number compared in the body', 'calc def F { in m : MassValue; return : Boolean = m > 10; }', LOAD, 'F(m)', 'it puts a plain number beside a quantity'],
    ['zero compared in the body', 'calc def F { in m : MassValue; return : Boolean = m > 0; }', LOAD, 'F(m)', 'it puts a plain number beside a quantity'],
    ['a bare number added in the body', 'calc def F { in m : MassValue; return r = m + 10; }', LOAD, 'F(m) > 1 [kg]', 'it puts a plain number beside a quantity'],
    ['a bare number beside the result', 'calc def F { in m : MassValue; return : MassValue = m * 1.0; }', LOAD, 'F(m) < 10.0', 'a plain number stands beside its result, a quantity'],
    ['a bare number beside a result that is a feature', 'calc def F { in m : MassValue; return : MassValue = m; }', LOAD, 'F(m) < 10.0', 'a plain number stands beside its result, a quantity'],
    ['a bare branch beside the result', 'calc def F { in m : MassValue; return : MassValue = m; }', LOAD, '(if c ? F(m) else 5) > 4000 [g]', 'a plain number stands beside its result, a quantity'],
    ['a number compared with a string', 'calc def F { in s : String; return : Boolean = s == 1.0; }', '', 'F("a")', 'it compares values of two kinds'],
  ])('a value of another kind: %s', async (_, def, holds, relation, why) => {
    const r = await readingOf(k(def, relation, holds));
    expect(r.why).toHaveLength(1);
    expect(r.why[0]).toContain(why);
  });

  it.each([
    ['a mass from a plain number', 'calc def F { in z : Real; return r = z; } attribute k : MassValue = F(5.0);', '`k` is a MassValue and `F(5.0)` is a plain number'],
    ['a unit after a quantity', 'calc def F { in z : MassValue; return r = z; } attribute k : MassValue = F(5 [kg]) [kg];', 'a unit is put on its result, a quantity'],
    ['a Real for an Integer', 'calc def F { in z : Real; return r = z; } attribute k : Integer = F(5.5);', '`k` is an Integer and `F(5.5)` need not be one'],
    ['a unit put on a quantity in the calculation', 'calc def F { in z : MassValue; return r = z [kg]; } attribute k : Real = F(5 [kg]);', 'it puts a unit on `z`, which is a quantity'],
    ['itself', 'calc def F { in z : Real; return : Real = z; } attribute k : Real = F(k);', '`k` is given by itself'],
  ])('a value: %s', async (_, body, why) => {
    const r = await readingOf(body);
    expect(r.why).toHaveLength(1);
    expect(r.why[0]).toContain(why);
  });

  it('past ten thousand characters', async () => {
    const long = Array.from({ length: 1200 }, () => 'v').join(' + ');
    const r = await readingOf(`calc def F { in v : Real; return : Real = ${long}; } attribute a_long_name : Real = 1.0; constraint k { F(a_long_name) > 0.0 }`);
    expect(r.why[0]).toContain('written out it is longer than 10000 characters');
  });
});

describe('the reading', () => {
  it('is the model itself where no call is read, and the written model keeps its text where one is', async () => {
    const none = await modelOf(`${AREA} constraint k { Area(2 [m]) > 5 [m**2] }`);
    expect(pathValuesNested(none)).toBe(none);
    const one = await modelOf(`${AREA} constraint k { Area(2 [m], 3 [m]) > 5 [m**2] }`);
    const reading = pathValuesNested(one);
    expect(writtenModel(reading)).toBe(one);
    expect(named(one, 'k').attrs.expression).toBe('Area(2 [m], 3 [m]) > 5 [m**2]');
    expect(pathValuesNested(reading)).toBe(reading);
  });

  it('holds the elements of the model it does not change, and cannot be changed itself', async () => {
    const model = await modelOf(`${AREA} constraint k { Area(2 [m], 3 [m]) > 5 [m**2] }`);
    const reading = pathValuesNested(model);
    expect(named(reading, 'Area')).toBe(named(model, 'Area'));
    expect(() => reading.setAttrs(named(model, 'Area').id, { value: 1 })).toThrow(/reading/);
    const copy = reading.clone();
    copy.setAttrs(named(model, 'Area').id, { value: 1 });
    expect(named(model, 'Area').attrs.value).toBeUndefined();
  });

  it('has its own record of a transition whose guard it changed, by every way to it', async () => {
    const model = await modelOf('calc def Dbl { in v : Real; return : Real = v * 2.0; } part h { attribute x : Real = 1.0; state s { state a; state b; transition k first a accept go if Dbl(x) > 1.0 then b; } }');
    const reading = pathValuesNested(model);
    const [k, a, b] = ['k', 'a', 'b'].map((n) => named(model, n).id) as [string, string, string];
    const guards = [reading.require(k), ...reading.edgesFrom(a), ...reading.edgesTo(b), ...reading.edgesOf(a)].filter((e) => e.id === k).map((e) => e.attrs.guard);
    expect(guards).toEqual(Array(4).fill('(x * 2.0) > 1.0'));
    expect(model.edgesFrom(a).find((e) => e.id === k)!.attrs.guard).toBe('Dbl(x) > 1.0');
  });

  it('says nothing of a call that an edit took away', async () => {
    const model = await modelOf(`${AREA} part h { constraint k { Area(2 [m]) > 5 [m**2] } }`);
    const { id } = named(model, 'k');
    pathValuesNested(model);
    expect(unreadCalls(model, id)).toHaveLength(1);
    model.setAttrs(id, { expression: 'nope > 5.0' });
    expect(unreadCalls(model, id)).toEqual([]);
    expect(unreadCalls(pathValuesNested(model), id)).toEqual([]);
  });

  it.each(['Dbl(x + 1.0', 'Dbl((x + 1.0)', 'Dbl(', 'Dbl(Dbl(x)'])('leaves `%s`, which does not close, as it is', async (value) => {
    const model = await modelOf(`${DBL} attribute x : Real = 3.0; attribute k : Real = 1.0;`);
    model.setAttrs(named(model, 'k').id, { value, valueText: undefined });
    expect(named(pathValuesNested(model), 'k').attrs.value).toBe(value);
  });

  it('keeps the parentheses of a formula a unit is put on', async () => {
    const r = pathValuesNested(await modelOf('calc def F { in v : Real; return : Real = v + 1.0; } attribute y : Real = 2.0; attribute k : MassValue = F(y) [g];'));
    expect(named(r, 'k').attrs).toMatchObject({ value: '(y + 1.0)', unit: 'g' });
  });

  it('is made again after an edit', async () => {
    const model = await modelOf(`${AREA} constraint k { Area(2 [m], 3 [m]) > 5 [m**2] }`);
    pathValuesNested(model);
    model.setAttrs(named(model, 'a').id, { value: 'w + h' });
    expect(named(pathValuesNested(model), 'k').attrs.expression).toBe(named(model, 'k').attrs.expression);
    model.setAttrs(named(model, 'a').id, { value: 'h * w' });
    expect(named(pathValuesNested(model), 'k').attrs.expression).toBe('((3 [m]) * (2 [m])) > 5 [m**2]');
  });
});
