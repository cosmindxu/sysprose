/**
 * The unit of a name is that of the statement its number is read from, for this place and this instance. With `stop` at 5 [km], a
 * bare `car.stop <= 100` says no one thing, and it was kept wherever it stood outside the scope that owns the path.
 */
import { describe, expect, it } from 'vitest';
import { evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { modelOf, named } from '../support/calc-calls';
import { drawUnitModel } from '../support/independent/unit-models';
import { askAction, askAllEverywhere, askApplied, askMachine, askReports, type Truth } from '../support/one-reading';
import { answersOf } from '../support/unit-answers';

const CARS = `part def Car { attribute stop : LengthValue; attribute arm : LengthValue default 3 [m]; attribute twice : LengthValue = 2 * stop; attribute held : LengthValue; bind held = stop; }
  part car : Car { attribute :>> stop = 5 [km]; } part near : Car { attribute :>> stop = 50 [m]; }
  part def Pill { attribute a : MassValue; } part p : Pill { attribute :>> a = 5 [g]; }`;
// Each by hand: 5 km is 5000 m, 5 g is 0.005 kg. A bare number beside either says no one thing, and one beside 50 m is in metres.
const RELATIONS: readonly (readonly [string, Truth])[] = [
  ['car.stop <= 100', '-'], ['100 >= car.stop', '-'], ['p.a < 1', '-'], ['2 * car.stop <= 100', '-'], ['car.stop + car.arm <= 100', '-'], ['car.twice <= 100', '-'], ['car.held <= 100', '-'],
  ['car.arm < 100 and car.stop <= 100', '-'], ['car.stop <= 100 [m]', 'F'], ['p.a < 1 [kg]', 'T'], ['car.held <= 6 [km]', 'T'], ['car.stop > 0', 'T'], ['car.stop / near.stop > 99', 'T'], ['car.stop > near.stop', 'T'],
  ['near.stop <= 100', 'T'], ['near.stop <= 10', 'F'], ['near.held <= 100', 'T'], ['car.arm > 100', 'F'],
];
const PLACES: readonly (readonly [string, (c: string, i: number) => string])[] = [
  ['in the package', (c) => c],
  ['in a requirement', (c, i) => `requirement r${i} { require ${c} }`],
  ['in an assumption', (c, i) => `requirement r${i} { assume ${c} require constraint { car.arm > 0 [m] } }`],
  ['in a part', (c, i) => `part x${i} { ${c} }`],
  ['in a package in it', (c, i) => `package Q${i} { ${c} }`],
  ['in a part of a part of a package in it', (c, i) => `package Q${i} { part y { part z { ${c} } } }`],
  ['in a use case', (c, i) => `use case u${i} { ${c} }`],
];

describe('a bare number beside a path that starts further out', () => {
  it.each(PLACES)('%s', async (at, place) => {
    const m = await modelOf(`${CARS} ${RELATIONS.map(([r], i) => place(`constraint k${i} { ${r} }`, i)).join(' ')}`);
    const answers = await answersOf(m);
    for (const [i, [r, truth]] of RELATIONS.entries()) {
      const said = answers.filter((a) => a.name === `k${i}`);
      expect(said.length, r).toBeGreaterThanOrEqual(2);
      // What a binding of a part gives it is read in the package of the part alone: from elsewhere such a name has no value yet.
      const is = r.includes('.held') && at !== 'in the package' ? '-' : truth;
      for (const a of said) expect([r, a.reader, a.said]).toEqual([r, a.reader, is]);
    }
  }, 60_000);

  it('by every reader: the bounds, the reports, a guard, an `if` and a set of requirements', async () => {
    const ways = (['car.stop <= 100', 'car.held <= 100', 'p.a < 1', 'near.stop <= 100', 'car.stop <= 100 [m]'] as const).map((relation) => ({ name: relation, beside: CARS, holds: 'attribute own : Real = 1.0;', relation, truth: RELATIONS.find(([r]) => r === relation)![1] }));
    const every = await askAllEverywhere(ways);
    for (const [i, way] of ways.entries()) {
      for (const [reader, said] of Object.entries({ ...every[i], ...(await askReports(way)) })) expect(['-', way.truth], `${way.relation} by ${reader}`).toContain(said);
      if (way.truth !== '-') expect(every[i]).toMatchObject({ check: way.truth, solver: way.truth, literal: way.truth, smt: way.truth });
    }
  }, 120_000);
});

describe('a value a binding brings from a part that one instance gives in another unit', () => {
  const RIGS = `part def Rail { attribute len : LengthValue default 10 [m]; } part def Rig { part rail : Rail; attribute reach : LengthValue; bind reach = rail.len; attribute further : LengthValue; bind further = reach; CELL }
    part big : Rig { part :>> rail { attribute :>> len = 5 [km]; } } part two : Rig;`;
  const asked = (relation: string): string => `${RIGS.replace('CELL', `constraint inside { ${relation.replaceAll('s.', '')} }`)} constraint far { ${relation.replaceAll('s.', 'big.')} } requirement near { subject s : Rig; require constraint through { ${relation} } } satisfy near by big; satisfy near by two;`;
  // By hand, of the 5 km of `big` and of the 10 m of any other.
  it.each<[string, Truth, Truth]>([
    ['s.reach < 100', '-', 'T'], ['s.further < 100', '-', 'T'], ['s.reach < 100 [m]', 'F', 'T'], ['s.further < 100 [m]', 'F', 'T'], ['s.reach > 1 [km]', 'T', 'F'], ['2 * s.reach < 100', '-', 'T'], ['s.reach > 0', 'T', 'T'], ['s.reach + s.rail.len < 100', '-', 'T'], ['s.reach == s.rail.len', 'T', 'T'],
  ])('%s', async (relation, big, other) => {
    const answers = await answersOf(await modelOf(asked(relation)));
    const of = (name: string, where: string): Record<string, Truth> => Object.fromEntries(answers.filter((a) => a.name === name && a.where === where).map((a) => [a.reader, a.said]));
    expect(of('far', '')).toEqual({ check: big, solver: big, smt: big, literal: big });
    expect(of('through', '')).toEqual({ check: other, solver: other, smt: other, literal: other });
    // A reader with no row for `big` says of it what it says where the relation is written: only where the two are one.
    for (const [name, readers] of [['through', ['check', 'solver', 'smt', 'literal']], ['inside', ['check', 'solver']]] as const) {
      const [here, there] = [of(name, 'big'), of(name, '')];
      for (const r of readers) expect([name, r, here[r] ?? there[r]]).toEqual([name, r, big]);
    }
    const applied = await askApplied(asked(relation));
    for (const said of applied.consistency!) if (big === '-') expect(said).not.toBe('F');
  }, 60_000);
});

describe('a stopping distance of 5 km, however the model gives it', () => {
  const CAR = 'part def Car { attribute stop : LengthValue; attribute u : LengthValue = 5 [km]; attribute v : LengthValue = 3 [m]; attribute b : Boolean = true; }';
  it.each([
    ['by a name', `${CAR} part car : Car { attribute :>> stop = u; }`],
    ['by a condition', `${CAR} part car : Car { attribute :>> stop = if b ? u else v; }`],
    ['by a sum', `${CAR} part car : Car { attribute :>> stop = u + v; }`],
    ['by a product', `${CAR} part car : Car { attribute :>> stop = 2 * 2.5 [km]; }`],
    ['by a binding outside it', `${CAR} part car : Car; attribute w : LengthValue = 5 [km]; bind car.stop = w;`],
    ['by a more general part', 'part def Car { attribute stop : LengthValue = 5 [km]; } part cars : Car; part car :> cars;'],
    ['by a part it refers to', `${CAR} part one : Car { attribute :>> stop = 5 [km]; } ref part car : Car = one;`],
    ['with no type', 'part def Car { attribute stop = 5 [km]; } part car : Car;'],
    ['by an equation in it', `${CAR} part car : Car { assert constraint { stop == 5 [km] } }`],
    ['by an equation outside it', `${CAR} part car : Car; assert constraint { car.stop == 5 [km] }`],
    ['by an equation to solve', `${CAR} part car : Car; assert constraint { 2 * car.stop == 10 [km] }`],
    ['by two equations to solve', `${CAR} part car : Car; attribute w : LengthValue; assert constraint { w == 10 [km] } assert constraint { 2 * car.stop == w }`],
  ])('%s: a bare number beside it is left open in both directions', async (_, given) => {
    const asked = ['<=', '>='].flatMap((op, i) => [`constraint a${i} { car.stop ${op} 100 }`, `requirement q${i} { require constraint b${i} { car.stop ${op} 100 } }`, `part x${i} { constraint c${i} { 2 * car.stop ${op} 300 } }`]);
    const answers = (await answersOf(await modelOf(`${given} ${asked.join(' ')}`))).filter((a) => /^[abc]\d$/.test(a.name));
    expect(answers.length).toBeGreaterThanOrEqual(12);
    expect(answers.filter((a) => a.said !== '-')).toEqual([]);
    // A machine that comes to a guard on it, and an action to an `if`.
    for (const op of ['<=', '>=']) {
      const way = { name: op, beside: given, relation: `car.stop ${op} 100`, truth: '-' as const };
      for (const [reader, said] of Object.entries({ ...(await askMachine(way)), ...(await askAction(way)) })) expect(`${op} ${reader} ${said}`).toBe(`${op} ${reader} -`);
    }
  }, 60_000);

  // The number a solver finds is 50 kg, of 2 times 25000 [g], in a feature that says no unit.
  it.each(['', 'assert constraint { p.load >= 1000 }', 'assert constraint { p.load >= 10 [kg] }'])('a load of no unit that a binding gives it, beside `%s`', async (asserted) => {
    const m = await modelOf(`part def P { attribute load default = 1.0; } part def Q { attribute k : MassValue default = 500 [g]; attribute l : MassValue = 2 * k; part p : P; bind p.load = l; }
      part q : Q { attribute :>> k = 25000 [g]; ${asserted} } constraint a { q.p.load >= 40 } constraint b { q.p.load >= 1000 } part y { constraint c { q.p.load < 40 } }`);
    const answers = (await answersOf(m)).filter((a) => /^[abc]$/.test(a.name));
    expect(answers.length).toBeGreaterThanOrEqual(12);
    expect(answers.filter((a) => a.said !== '-')).toEqual([]);
  }, 60_000);

  it('one worked out from metres alone is read in metres', async () => {
    const answers = await answersOf(await modelOf(`${CAR} part car : Car; assert constraint { 2 * car.stop == 10 [m] } constraint a { car.stop <= 100 }`));
    expect(answers.find((a) => a.name === 'a' && a.reader === 'solver')?.said).toBe('T');
  });
});

describe('drawn models that give one amount in several units', () => {
  const GENERAL: Record<string, string> = { sp: 'Special', 'wag::rig': 'Wagon::rig' };
  it.each([9500000, 9500001, 9500007, 9500010, 9500012, 9500022, 9500026, 9500069, 9500086])('seed %i: no reader says other than what was drawn', async (seed) => {
    const drawn = drawUnitModel(seed);
    const m = await modelOf(drawn.text);
    const answers = await answersOf(m);
    const wrong: unknown[] = [];
    let right = 0;
    for (const { name, said, text } of drawn.asks) {
      const of = answers.filter((a) => a.name === name);
      for (const reader of ['check', 'solver', 'smt', 'literal'] as const) {
        const at = new Map(of.filter((a) => a.reader === reader).map((a) => [a.where, a]));
        for (const [where, truth] of Object.entries(said)) {
          if (where === 'assumed') continue;
          // What has no row of its own reads it as its type does, or as where it is written.
          const a = at.get(where) ?? at.get(GENERAL[where] ?? '') ?? at.get('');
          const want = said.assumed !== undefined && (reader === 'smt' || reader === 'literal') ? said.assumed : truth;
          if (a === undefined || a.said === '-' || (want === '?' && reader === 'smt')) continue;
          if (a.said === want) right++;
          else wrong.push([reader, where, text, `${want}, said ${a.said}`]);
        }
      }
    }
    for (const n of drawn.numbers) {
      const v = evaluateFeatureValue(m, named(m, n.name).id);
      if (!('value' in v) || typeof v.value !== 'number') continue;
      if (n.si !== undefined && Math.abs(v.value - n.si) <= 1e-9 * Math.abs(n.si)) right++;
      else wrong.push([n.name, n.path, n.si, v.value]);
    }
    expect(wrong).toEqual([]);
    // The numeric check asks a requirement of who is said to satisfy it, as the proof does, and of no other of the type: two rows less in seed 9500007.
    expect(right).toBeGreaterThanOrEqual(28);
  }, 60_000);
});
