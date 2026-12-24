/**
 * Every surface that reads a value answers alike, or says it cannot.
 *
 * One relation is asked as a constraint, as the value of a Boolean, of the numeric solver, of both proof engines, as a guard
 * run and explored, and as an `if` run. An answer that is not the text's fails; one that is undecided does not, but for the
 * check itself, which decides every one the text does.
 */
import { describe, expect, it } from 'vitest';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import { askAction, askAfterRun, askEverywhere, askMachine, valuesOfX, type Run, type Truth, type Way } from '../support/one-reading';
import { ACTIONS, MACHINES } from '../support/run-cases';

const VEHICLE =
  'part def Engine { attribute mass : Real; } part def Vehicle { part engine : Engine; attribute dry : Real = 900.0; }';
const DEFAULT = VEHICLE.replace('mass : Real', 'mass : Real default = 300.0');

/** Ways to give a value. */
const WAYS: Way[] = [
  { name: 'literal', holds: 'attribute x : Real = 5.0;', relation: 'x > 3.0', truth: 'T' },
  { name: 'literal false', holds: 'attribute x : Real = 5.0;', relation: 'x > 7.0', truth: 'F' },
  { name: 'derived', holds: 'attribute y : Real = 2.0; attribute x : Real = y * 3.0;', relation: 'x > 5.0', truth: 'T' },
  { name: 'derived twice', holds: 'attribute z : Real = 1.0; attribute y : Real = z + 1.0; attribute x : Real = y * 3.0;', relation: 'x > 7.0', truth: 'F' },
  { name: 'unit', holds: 'attribute m : MassValue = 5000 [g];', relation: 'm < 10 [kg]', truth: 'T' },
  { name: 'unit two features', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm < c', truth: 'T' },
  { name: 'unit derived', holds: 'attribute e : EnergyValue = 640 [W*h]; attribute p : PowerValue = 650 [W]; attribute t : DurationValue = e / p;', relation: 't > 45 [min]', truth: 'T' },
  { name: 'unit derived false', holds: 'attribute e : EnergyValue = 640 [W*h]; attribute p : PowerValue = 650 [W]; attribute t : DurationValue = e / p;', relation: 't > 2 [h]', truth: 'F' },
  { name: 'units that do not agree', holds: 'attribute m : MassValue = 5 [kg]; attribute d : LengthValue = 3 [m];', relation: 'm > d', truth: '-' },
  { name: 'bound', holds: 'attribute b : Real = 9.0; attribute x : Real; bind x = b;', relation: 'x > 5.0', truth: 'T' },
  { name: 'bound unit', holds: 'attribute b : LengthValue = 5 [km]; attribute x : LengthValue; bind x = b;', relation: 'x > 4000 [m]', truth: 'T' },
  { name: 'equation', holds: 'attribute x : Real; assert constraint { x == 4.0 * 2.0 }', relation: 'x > 5.0', truth: 'T' },
  { name: 'no value', holds: 'attribute x : Real;', relation: 'x > 5.0', truth: '-' },
  { name: 'two equations', holds: 'attribute x : Real; assert constraint { x == 4.0 } assert constraint { x == 9.0 }', relation: 'x > 5.0', truth: '-' },
  { name: 'nested', beside: VEHICLE, holds: 'part car : Vehicle { part :>> engine { attribute :>> mass = 100.0; } }', relation: 'car.engine.mass > 50.0', truth: 'T' },
  { name: 'path', beside: VEHICLE, holds: 'part car : Vehicle { attribute :>> engine.mass = 100.0; }', relation: 'car.engine.mass > 50.0', truth: 'T' },
  { name: 'path over a default', beside: DEFAULT, holds: 'part car : Vehicle { attribute :>> engine.mass = 100.0; }', relation: 'car.engine.mass > 200.0', truth: '-' },
  { name: 'path twice', beside: VEHICLE, holds: 'part car : Vehicle { attribute :>> engine.mass = 100.0; attribute :>> engine.mass = 300.0; }', relation: 'car.engine.mass > 200.0', truth: '-' },
  { name: 'path with a name', beside: DEFAULT, holds: 'part car : Vehicle { attribute :>> engine.mass = dry; }', relation: 'car.engine.mass > 200.0', truth: '-' },
  { name: 'a path through an action', beside: 'action def A { attribute n : Real default = 5.0; }', holds: 'part o { action v : A; attribute :>> v.n = 12.0; }', relation: 'o.v.n < 10.0', truth: '-' },
  { name: 'a path through an inherited requirement', beside: 'requirement def A { attribute n : Real default = 5.0; } part def O { requirement v : A; }', holds: 'part o : O { attribute :>> v.n = 12.0; }', relation: 'o.v.n < 10.0', truth: '-' },
  { name: 'a default a binding replaces', holds: 'attribute v : Real = 2.0; attribute x : Real default = 7.0; bind x = v;', relation: 'x < 3.0', truth: 'T' },
  { name: 'a difference of two units', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm - c > 0.0', truth: '-' },
  { name: 'a bare number added to one of two units', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm + 5.0 < c', truth: '-' },
  { name: 'bare bounds, each beside one unit', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm < 6000 and c < 12', truth: 'T' },
  { name: 'a ratio of two units', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm / c > 0.4', truth: 'T' },
  { name: 'a sum of two units', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm + c < 16 [kg]', truth: 'T' },
  { name: 'products of units', holds: 'attribute p : PowerValue = 2 [kW]; attribute t : DurationValue = 3 [h]; attribute e : EnergyValue = 5 [kW*h];', relation: 'p * t - e > 0 [J]', truth: 'T' },
  { name: 'bound to two values', holds: 'attribute b : Real = 5.0; attribute c : Real = 7.0; attribute x : Real; bind x = b; bind x = c;', relation: 'x > 6.0', truth: '-' },
  { name: 'a condition', holds: 'attribute c : Boolean = false; attribute x : Real = if c ? 1.0 else 2.0;', relation: 'x > 1.5', truth: 'T' },
  { name: 'past every number', holds: 'attribute x : Real = 1e300 * 1e300;', relation: 'x > 5.0', truth: 'T' },
  { name: 'decimals that are not binary', holds: 'attribute x : Real = 0.1 + 0.2;', relation: 'x == 0.3', truth: 'T' },
  { name: 'a temperature', holds: 'attribute t : ThermodynamicTemperatureValue = 20 [°C];', relation: 't > 290 [K]', truth: 'T' },
  { name: 'a quotient of integers', holds: 'attribute n : Integer = 7; attribute x : Real = n / 2;', relation: 'x > 3.2', truth: 'T' },
  { name: 'the opposite of a boolean', holds: 'attribute ok : Boolean = true;', relation: 'not ok', truth: 'F' },
  { name: 'default', beside: DEFAULT, holds: 'part car : Vehicle;', relation: 'car.engine.mass > 200.0', truth: 'T' },
  { name: 'default replaced', beside: DEFAULT, holds: 'part car : Vehicle { part :>> engine { attribute :>> mass = 100.0; } }', relation: 'car.engine.mass > 200.0', truth: 'F' },
  { name: 'a part of the same name', beside: VEHICLE, holds: 'attribute mass : Real = 1.0; part car : Vehicle { part :>> engine { attribute :>> mass = 100.0; } }', relation: 'mass > 50.0', truth: 'F' },
  { name: 'only a part has the name', beside: VEHICLE, holds: 'part car : Vehicle { part :>> engine { attribute :>> mass = 100.0; } }', relation: 'car.dry > 50.0', truth: 'T' },
  { name: 'boolean', holds: 'attribute a : MassValue = 5000 [g]; attribute ok : Boolean = a < 10 [kg];', relation: 'ok', truth: 'T' },
  { name: 'itself', beside: 'part def Node { attribute w : Real = 2.0; ref part next : Node; }', holds: 'part n : Node;', relation: 'n.next.next.w > 1.0', truth: 'T' },
];

/** Ways to give `x` a number, with the number in the unit x declares (coherent SI where it declares none). */
const NUMBERS: { name: string; beside?: string; holds: string; x: number | undefined }[] = [
  { name: 'stated', holds: 'attribute x : Real = 5.0;', x: 5 },
  { name: 'derived in units', holds: 'attribute e : EnergyValue = 640 [W*h]; attribute p : PowerValue = 650 [W]; attribute x : DurationValue = e / p;', x: (640 * 3600) / 650 },
  { name: 'a sum of two units', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg]; attribute x : MassValue = m + c;', x: 15 },
  { name: 'a bare number added', holds: 'attribute m : MassValue = 5000 [g]; attribute x : MassValue = m + 5.0;', x: undefined },
  { name: 'bound in another unit', holds: 'attribute b : LengthValue = 5 [km]; attribute x : LengthValue; bind x = b;', x: 5000 },
  { name: 'a default a binding replaces', holds: 'attribute b : MassValue = 500 [g]; attribute x : MassValue default = 7 [kg]; bind x = b;', x: 0.5 },
  { name: 'bound to two values', holds: 'attribute b : Real = 5.0; attribute c : Real = 7.0; attribute x : Real; bind x = b; bind x = c;', x: undefined },
  { name: 'two equations', holds: 'attribute x : Real; assert constraint { x == 4.0 } assert constraint { x == 9.0 }', x: undefined },
  { name: 'units that do not agree', holds: 'attribute m : MassValue = 5 [kg]; attribute d : LengthValue = 3 [m]; attribute x : MassValue = m + d;', x: undefined },
  { name: 'past every number', holds: 'attribute x : Real = 1e300 * 1e300;', x: undefined },
];

/** What a run changes. */
const RUNS: Run[] = [
  { name: 'set', holds: 'attribute x : Real := 1.0;', does: 'assign x := 5.0;', relation: 'x > 3.0', truth: 'T' },
  { name: 'set from itself', holds: 'attribute x : Real := 1.0;', does: 'assign x := x + 5.0;', relation: 'x > 3.0', truth: 'T' },
  { name: 'held to a changing value', holds: 'attribute n : Real := 1.0; attribute x : Real = n * 2.0;', does: 'assign n := 5.0;', relation: 'x > 3.0', truth: 'T' },
  { name: 'started from a changing value', holds: 'attribute n : Real := 1.0; attribute x : Real := n * 2.0;', does: 'assign n := 5.0;', relation: 'x > 3.0', truth: 'F' },
  { name: 'set in another unit', holds: 'attribute m : MassValue := 1 [g];', does: 'assign m := 2 [kg];', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'set from another unit', holds: 'attribute m : MassValue := 1 [g]; attribute c : MassValue = 3 [kg];', does: 'assign m := c;', relation: 'm > 2500 [g]', truth: 'T' },
  { name: 'a sum of two units', holds: 'attribute m : MassValue := 100 [g]; attribute c : MassValue = 3 [kg];', does: 'assign m := m + c;', relation: 'm > 3 [kg]', truth: 'T' },
  { name: 'a bare number beside a unit', holds: 'attribute m : MassValue := 100 [g];', does: 'assign m := m + 50.0;', relation: 'm > 120 [g]', truth: 'T' },
  { name: 'a step has the name', holds: 'attribute x : Real := 1.0;', does: 'action s { attribute x : Real := 9.0; }', relation: 'x > 3.0', truth: 'F' },
  { name: 'a step sets its own', holds: 'attribute x : Real := 1.0;', does: 'action s { attribute x : Real := 9.0; first start; then assign x := 20.0; }', relation: 'x > 3.0', truth: 'F' },
  { name: 'units that do not agree', holds: 'attribute m : MassValue := 100 [g]; attribute d : LengthValue = 3 [m];', does: 'assign m := d;', relation: 'm > 120 [g]', truth: '-' },
];

/** The surfaces that answer, and otherwise than the text. */
const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, t]) => t !== '-' && t !== truth).map(([s, t]) => `${s} ${t}`);

describe('one relation, every surface', () => {
  it('has a solver to ask', async () => {
    expect((await loadZ3()).absent).toBe(false);
  });

  it.each(WAYS)('a value given so: $name', async (way) => {
    const got = await askEverywhere(way);
    expect(wrong(got, way.truth)).toEqual([]);
    if (way.name !== 'itself') expect(got.check, 'the check decides what the text does').toBe(way.truth);
  }, 60_000);

  it.each(RUNS)('after a run has done so: $name', async (run) => {
    const got = await askAfterRun(run);
    expect(wrong(got, run.truth)).toEqual([]);
  }, 60_000);

  it.each(MACHINES)('a machine: $name', async (c) => {
    expect(wrong(await askMachine(c), c.truth)).toEqual([]);
  }, 60_000);

  it.each(ACTIONS)('an action: $name', async (c) => {
    expect(wrong(await askAction(c), c.truth)).toEqual([]);
  }, 60_000);

  it.each(NUMBERS)('the number of a feature: $name', async ({ beside, holds, x }) => {
    const got = await valuesOfX({ beside, holds });
    const other = Object.entries(got).filter(([, v]) => v !== undefined && !(typeof v === 'number' && x !== undefined && Math.abs(v - x) <= 1e-9 * Math.abs(x)));
    expect(other).toEqual([]);
    if (x !== undefined) expect(got.table).toBeCloseTo(x, 9);
  });
});
