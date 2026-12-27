/** `sum` and `forAll` over a list the model writes out, or over a fixed count of parts, read as what they say of each ({@link ../../src/semantics/written-lists}). */
import { describe, expect, it } from 'vitest';
import { readingOf } from '../support/calc-calls';
import { answers, LISTS } from '../support/forms';

const WHEEL = 'part def Wheel { attribute mass : MassValue default = 10 [kg]; }';
const read = (body: string): ReturnType<typeof readingOf> => readingOf(`${LISTS} ${body}`);
/** The answers of `k` and of `twin`, the same thing written out. */
const both = async (body: string, at = 'v'): Promise<string[]> => {
  const got = await answers(body);
  return [got[`${at}::k`]!, got[`${at}::twin`]!];
};

describe('the sum of a list', () => {
  it.each([
    ['of names', 'attribute a : Real = 3.0; attribute b : Real = 4.0;', 'sum((a, b)) <= 8.0', '(a + b) <= 8.0'],
    ['of one item', 'attribute a : Real = 3.0;', 'sum(a) <= 8.0', 'a <= 8.0'],
    ['of one feature twice', 'attribute a : Real = 3.0;', 'sum((a, a)) <= 8.0', '(a + a) <= 8.0'],
    ['of expressions', 'attribute a : Real = 3.0;', 'sum((a + 1.0, 2.0 * a)) <= 8.0', '((a + 1.0) + (2.0 * a)) <= 8.0'],
    ['of a list in a list', 'attribute a : Real = 3.0;', 'sum((a, (1.0, 2.0))) <= 8.0', '(a + 1.0 + 2.0) <= 8.0'],
    ['of a named list', 'attribute a : Real = 3.0; attribute b : Real = 4.0; attribute xs : Real[0..*] = (a, b);', 'sum(xs) <= 8.0', '(a + b) <= 8.0'],
    ['with a comment in it', 'attribute a : Real = 3.0; attribute b : Real = 4.0;', 'sum((a, // the other,\n b)) <= 8.0', undefined],
    ['of paths', 'part w : Wheel; part x : Wheel;', 'sum((w.mass, x.mass)) <= 20 [kg]', '(w.mass + x.mass) <= 20 [kg]'],
    ['of four that are alike', 'part w : Wheel[4];', 'sum(w.mass) <= 40 [kg]', '(4 * w.mass) <= 40 [kg]'],
    ['of four beside one', 'part w : Wheel[4]; part x : Wheel;', 'sum((w.mass, x.mass)) <= 50 [kg]', '(4 * w.mass + x.mass) <= 50 [kg]'],
  ])('%s', async (_, features, test, text) => {
    const got = await read(`${WHEEL} part v { ${features} constraint k { ${test} } }`);
    expect(got.why).toEqual([]);
    if (text === undefined) expect(got.text).not.toContain('sum');
    else expect(got.text).toBe(text);
  });

  it('counts two equal amounts twice', async () => {
    expect(await both(`${WHEEL} part v { part w : Wheel; part x : Wheel; constraint k { sum((w.mass, x.mass)) <= 15 [kg] } constraint twin { w.mass + x.mass <= 15 [kg] } }`)).toEqual(['FFFF', 'FFFF']);
  });

  it('is `n` times the amount of a fixed count', async () => {
    const got = await answers(`${WHEEL} part v { part w : Wheel[4]; constraint k { sum(w.mass) <= 40 [kg] } constraint l { sum(w.mass) < 40 [kg] } }`);
    expect([got['v::k'], got['v::l']]).toEqual(['TTTT', 'FFFF']);
  });

  it('adds up what is a sum itself', async () => {
    const got = await answers(`${WHEEL} part def Car { part w : Wheel[4]; attribute total : MassValue = sum(w.mass) + 10 [kg]; } part v { part cars : Car[2]; constraint k { sum(cars.total) <= 100 [kg] } constraint l { sum(cars.total) < 100 [kg] } }`);
    expect([got['v::k'], got['v::l']]).toEqual(['TTTT', 'FFFF']);
  });

  it('is put into the body of a constraint typed by a definition', async () => {
    const got = await read('constraint def Total { in xs : MassValue[0..*]; in most : MassValue; sum(xs) <= most } part v { attribute a : MassValue = 2 [kg]; attribute b : MassValue = 2000 [g]; constraint k : Total { in xs = (a, b); in most = 4 [kg]; } }');
    expect(got).toEqual({ text: '(a + b) <= (4 [kg])', why: [] });
  });

  it('is a value like any other', async () => {
    expect(await both('part v { attribute a : Real = 3.0; attribute b : Real = 4.0; attribute total : Real = sum((a, b)); constraint k { total <= 6.0 } constraint twin { a + b <= 6.0 } }')).toEqual(['FFFF', 'FFFF']);
  });

  it.each([
    ['any count', 'part w : Wheel[*];', 'sum(w.mass) <= 1 [kg]', 'does not say how many `w` there are'],
    ['a range', 'part w : Wheel[2..4];', 'sum(w.mass) <= 1 [kg]', 'does not say how many `w` there are'],
    ['maybe none', 'part w : Wheel[0..1]; part x : Wheel;', 'sum((w.mass, x.mass)) <= 1 [kg]', 'there may be no `w`'],
    ['four, one of them another', 'part w : Wheel[4]; part x :> w { attribute :>> mass = 99 [kg]; }', 'sum(w.mass) <= 1 [kg]', '`x` is one of `w` and says something of its own'],
    ['four with no amount', 'part w : Bare[4];', 'sum(w.mass) <= 1 [kg]', '`w.mass` has no value'],
    ['a sum over itself', 'part w : Round[4];', 'sum(w.n) <= 1.0', '`w.n` is given a value this tool does not read, so the values need not be alike'],
    ['a list with no value', 'attribute xs : Real[0..*];', 'sum(xs) <= 1.0', '`xs` has no value'],
    ['nothing', '', 'sum(()) <= 1.0', ''],
    ['temperatures and lengths', 'attribute a : MassValue = 1 [kg]; attribute b : LengthValue = 1 [m];', 'sum((a, b)) <= 1 [kg]', ''],
    ['a plain number and a mass', 'attribute a : MassValue = 1 [kg];', 'sum((a, 1.0)) <= 1 [kg]', ''],
    ['words', 'attribute a : String = "x";', 'sum((a, a)) == a', 'it needs a number where it has a string'],
  ])('is not read over %s', async (_, features, test, why) => {
    const got = await read(`${WHEEL} part def Bare { attribute mass : MassValue; } part def Round { attribute n : Real = sum((n, 1.0)); } part v { ${features} constraint k { ${test} } }`);
    expect(got.why).toHaveLength(1);
    expect(got.why[0]).toMatch(/^`sum` is not read: /);
    expect(got.why[0]).toContain(why);
  });

  it('is not read by a list a special replaces', async () => {
    const got = await read('part def V { attribute a : Real = 1.0; attribute xs : Real[0..*] default = (a, 2.0); constraint k { sum(xs) <= 4.0 } } part v : V { attribute :>> xs = (a, 9.0); }');
    expect(got.why[0]).toContain('`xs` is given another value in `P::v`');
  });

  it('is not read by a count a special changes', async () => {
    const got = await read(`${WHEEL} part def V { part w : Wheel[4]; constraint k { sum(w.mass) <= 50 [kg] } } part v : V { part :>> w[6]; }`);
    expect(got.why[0]).toContain('need not be alike');
  });

  it('says which name is not imported', async () => {
    const got = await readingOf('part v { attribute a : Real = 1.0; constraint k { sum((a, a)) <= 4.0 } }');
    expect(got.why[0]).toBe('`sum` is not read: the name is not imported here');
  });

  it('leaves a function of the model named `sum` to what the model says of it', async () => {
    const got = await readingOf('calc def sum { in x : Real; return : Real = x * 10.0; } constraint def L { in y : Real; sum(y) <= 4.0 } part v { attribute a : Real = 1.0; constraint k : L { in y = a; } }');
    expect(got).toEqual({ text: '(a * 10.0) <= 4.0', why: [] });
  });
});

describe('what `forAll` asks', () => {
  it.each([
    ['of each part of a list', 'part w : Wheel; part x : Wheel;', '(w, x)->forAll { in i : Wheel; i.mass <= 9 [kg] }', '(w.mass <= 9 [kg]) and (x.mass <= 9 [kg])'],
    ['of each number', '', '(1.0, 2.0)->forAll { in i; i <= 1.5 }', '(1.0 <= 1.5) and (2.0 <= 1.5)'],
    ['of four that are alike', 'part w : Wheel[4];', 'w->forAll { in ref i : Wheel; i.mass <= 9 [kg] }', 'w.mass <= 9 [kg]'],
  ])('%s', async (_, features, test, text) => {
    expect(await read(`${WHEEL} part v { ${features} constraint k { ${test} } }`)).toEqual({ text, why: [] });
  });

  it('is asked of the list a parameter is given', async () => {
    const got = await answers(`${WHEEL} constraint def All { in ws : Wheel[0..*]; in most : MassValue; ws->forAll { in i : Wheel; i.mass <= most } } part v { part w : Wheel; part x : Wheel { attribute :>> mass = 12 [kg]; } constraint k : All { in ws = (w, x); in most = 11 [kg]; } constraint l : All { in ws = (w, x); in most = 12 [kg]; } }`);
    expect([got['v::k'], got['v::l']]).toEqual(['FFFF', 'TTTT']);
  });

  it('keeps its own name from what a parameter is given', async () => {
    const got = await read(`${WHEEL} constraint def All { in ws : Wheel[0..*]; in most : MassValue; ws->forAll { in i : Wheel; i.mass <= most } } part v { part i : Wheel; part x : Wheel; constraint k : All { in ws = (i, x); in most = i.mass; } }`);
    expect(got.why[0]).toContain('is another thing in the body');
  });

  it.each([
    ['a range of numbers', '(1..3)->forAll { in i; i <= 2 }', 'it goes over a range of numbers'],
    ['any count', 'any->forAll { in i : Wheel; i.mass <= 9 [kg] }', 'does not say how many `any` there are'],
    ['one inside another', '(w, x)->forAll { in i : Wheel; (w, x)->forAll { in j : Wheel; j.mass <= i.mass } }', 'one `forAll` inside another'],
    ['items of another type', '(w, x)->forAll { in i : Other; i.mass <= 9 [kg] }', '`i` is a Other and `w` need not be one'],
  ])('is not read over %s', async (_, test, why) => {
    const got = await read(`${WHEEL} part def Other { attribute mass : MassValue; } part v { part w : Wheel; part x : Wheel; part any : Wheel[*]; constraint k { ${test} } }`);
    expect(got.why[0]).toMatch(/^`forAll` is not read: /);
    expect(got.why[0]).toContain(why);
  });
});
