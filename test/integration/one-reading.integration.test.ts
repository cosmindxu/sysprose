/**
 * Every surface that reads a value answers alike, or says it cannot.
 *
 * One relation is asked as a constraint, as the value of a Boolean, of the numeric solver, of both proof engines, as a guard
 * run and explored, and as an `if` run. An answer that is not the text's fails; one that is undecided does not, but for the
 * check itself, which decides every one the text does.
 */
import { describe, expect, it } from 'vitest';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import {
  askAction,
  askAfterRun,
  askBudget,
  askClause,
  askDesign,
  askEverywhere,
  askFamily,
  askGoals,
  askInstances,
  askMachine,
  askReports,
  budgetReportOf,
  commandLine,
  draftOf,
  reportedX,
  valuesOfX,
  type Run,
  type Truth,
  type Way,
} from '../support/one-reading';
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
  // A bare number is read beside the coherent SI unit alone: beside grams it says no one mass.
  { name: 'bare bounds, one beside grams', holds: 'attribute m : MassValue = 5000 [g]; attribute c : MassValue = 10 [kg];', relation: 'm < 6000 and c < 12', truth: '-' },
  { name: 'bare bounds beside kilograms', holds: 'attribute m : MassValue = 5 [kg]; attribute c : MassValue = 10 [kg];', relation: 'm < 6 and c < 12', truth: 'T' },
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

/** Ways to give `x` 5 kg, or no value: more than 4000 [g], less than 6000 [g]. */
const BUDGETS: { name: string; beside?: string; holds: string; x: boolean }[] = [
  { name: 'stated', holds: 'attribute x : MassValue = 5 [kg];', x: true },
  { name: 'in the unit of the budget', holds: 'attribute x : MassValue = 5000 [g];', x: true },
  { name: 'with no unit, so in SI', holds: 'attribute x : MassValue = 5;', x: true },
  { name: 'a sum of two units', holds: 'attribute y : MassValue = 2500 [g]; attribute z : MassValue = 2.5 [kg]; attribute x : MassValue = y + z;', x: true },
  { name: 'a default a binding replaces', holds: 'attribute y : MassValue = 5000 [g]; attribute x : MassValue default = 50 [kg]; bind x = y;', x: true },
  { name: 'an equation', holds: 'attribute x : MassValue; assert constraint { x == 5 [kg] }', x: true },
  { name: 'by a path', beside: 'part def Q1 { attribute m : MassValue; } part def R1 { part q : Q1; }', holds: 'part r : R1 { attribute :>> q.m = 5 [kg]; } attribute x : MassValue = r.q.m;', x: true },
  { name: 'by a path over a default', beside: 'part def Q1 { attribute m : MassValue default = 50 [kg]; } part def R1 { part q : Q1; }', holds: 'part r : R1 { attribute :>> q.m = 5 [kg]; } attribute x : MassValue = r.q.m;', x: false },
  { name: 'bound to two values', holds: 'attribute y : MassValue = 5000 [g]; attribute z : MassValue = 50 [kg]; attribute x : MassValue; bind x = y; bind x = z;', x: false },
  { name: 'stated, and bound to another', holds: 'attribute y : MassValue = 50 [kg]; attribute x : MassValue = 5 [kg]; bind x = y;', x: false },
  { name: 'units that do not agree', holds: 'attribute y : LengthValue = 5 [m]; attribute x : MassValue = y;', x: false },
];

/** A family's constraint `k`, and the configurations of the model that break it by the values they give. */
const POINT = 'variation part eng : Q { variant part va; variant part vb; } assert constraint k { eng.q <= lim }';
const FAMILIES: { name: string; body: string; family: Truth; broken: string[]; whole?: string[] }[] = [
  { name: 'a configuration lifts the limit', body: `part def F { attribute lim : Real default = 0.5; ${POINT} } part c : F { part :>> eng = eng::va; attribute :>> lim = 9.0; }`, family: 'F', broken: [], whole: ['c'] },
  { name: 'a configuration lowers the limit', body: `part def F { attribute lim : Real default = 9.0; ${POINT} } part c : F { part :>> eng = eng::va; attribute :>> lim = 0.5; } part d : F { part :>> eng = eng::vb; }`, family: 'T', broken: ['c'], whole: ['d'] },
  { name: 'a configuration gives its variant a value', body: `part def F { attribute lim : Real = 2.0; ${POINT} } part c : F { part :>> eng :> eng::va { attribute :>> q = 5.0; } } part c2 :> c;`, family: 'T', broken: ['c', 'c2'] },
  { name: 'a value a configuration gives beside the variant it names', body: `part def F { attribute lim : Real = 0.5; ${POINT} } part c : F { part :>> eng = eng::va { attribute :>> q = 0.1; } }`, family: 'F', broken: [], whole: ['c'] },
  { name: 'a configuration gives the limit by a path', body: `part def L { attribute lim : Real; } part def F { part l : L; ${POINT.replace('<= lim', '<= l.lim')} } part c : F { part :>> eng = eng::va; attribute :>> l.lim = 0.5; }`, family: '-', broken: ['c'] },
  { name: 'by a path over a default', body: `part def L { attribute lim : Real default = 9.0; } part def F { part l : L; ${POINT.replace('<= lim', '<= l.lim')} } part c : F { part :>> eng = eng::va; attribute :>> l.lim = 0.5; }`, family: 'T', broken: [] },
  { name: 'in another unit', body: 'part def F { attribute lim : MassValue default = 9 [kg]; variation part eng : Q { variant part va { attribute m : MassValue = 5000 [g]; } variant part vb { attribute m : MassValue = 5 [kg]; } } assert constraint k { eng.m <= lim } } part c : F { part :>> eng = eng::va; attribute :>> lim = 900 [g]; }', family: 'T', broken: ['c'] },
  { name: 'a bare number over one stated in a unit', body: 'part def M { attribute m : MassValue default = 1 [g]; } part def F { variation part eng : M { variant part va { attribute :>> m = 5; } } assert constraint k { eng.m < 1 [kg] } }', family: '-', broken: [] },
];

/** What a component promises and a system owes, in units that differ: does the one give the other? */
const DESIGNS: { name: string; system: string; component: string; owes: string; promises: string; truth: Truth; composed?: Truth }[] = [
  { name: 'under, in another unit', system: 'attribute t : MassValue;', component: 'attribute y : MassValue;', owes: 's.t <= 5 [kg]', promises: 'c.y <= 4000 [g]', truth: 'T' },
  { name: 'over, in another unit', system: 'attribute t : MassValue;', component: 'attribute y : MassValue;', owes: 's.t <= 5 [kg]', promises: 'c.y <= 6000 [g]', truth: 'F' },
  { name: 'a bare bound beside grams', system: 'attribute t : MassValue;', component: 'attribute y : MassValue = 4500 [g];', owes: 's.t <= 5 [kg]', promises: 'c.y <= 4999', truth: '-' },
  { name: 'a bound in the unit of the value', system: 'attribute t : MassValue;', component: 'attribute y : MassValue = 4500 [g];', owes: 's.t <= 5 [kg]', promises: 'c.y <= 4999 [g]', truth: 'T' },
  // The component's own 4500 [g] would do; what it promises would not, and that is what is asked.
  { name: 'a value that would do under a promise that does not', system: 'attribute t : MassValue;', component: 'attribute y : MassValue = 4500 [g];', owes: 's.t <= 5 [kg]', promises: 'c.y <= 5001 [g]', truth: 'F' },
  // The 20 is the system's own where it is asked of the system, and nothing is refuted beside it. In a composition it is a part's.
  { name: 'temperatures, over', system: "attribute t : ThermodynamicTemperatureValue = 20 ['°C'];", component: 'attribute y : ThermodynamicTemperatureValue = 293.15 [K];', owes: 's.t <= 303.15 [K]', promises: 'c.y <= 304 [K]', truth: '-', composed: 'F' },
  { name: 'temperatures, under', system: "attribute t : ThermodynamicTemperatureValue = 20 ['°C'];", component: 'attribute y : ThermodynamicTemperatureValue = 293.15 [K];', owes: 's.t <= 304.15 [K]', promises: 'c.y <= 304 [K]', truth: 'T' },
  // The two are bound to one another, so the model states two values for one feature: nothing follows from it.
  { name: 'temperatures that contradict each other', system: "attribute t : ThermodynamicTemperatureValue = 20 ['°C'];", component: 'attribute y : ThermodynamicTemperatureValue = 293 [K];', owes: 's.t <= 304.15 [K]', promises: 'c.y <= 304 [K]', truth: '-' },
  { name: 'masses that contradict each other', system: 'attribute t : MassValue = 5 [kg];', component: 'attribute y : MassValue = 6000 [g];', owes: 's.t <= 7 [kg]', promises: 'c.y <= 6500 [g]', truth: '-' },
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
    const got = await askMachine(c);
    expect(wrong(got, c.truth)).toEqual([]);
    if (c.decided) expect(got, 'every surface answers').toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, c.truth])));
  }, 60_000);

  it.each(ACTIONS)('an action: $name', async (c) => {
    const got = await askAction(c);
    expect(wrong(got, c.truth)).toEqual([]);
    if (c.decided) expect(got, 'every surface answers').toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, c.truth])));
  }, 60_000);

  it.each(NUMBERS)('the number of a feature: $name', async ({ beside, holds, x }) => {
    const got = await valuesOfX({ beside, holds });
    const other = Object.entries(got).filter(([, v]) => v !== undefined && !(typeof v === 'number' && x !== undefined && Math.abs(v - x) <= 1e-9 * Math.abs(x)));
    expect(other).toEqual([]);
    if (x !== undefined) expect(got.table).toBeCloseTo(x, 9);
  });

  it.each(WAYS)('the reports on a value given so: $name', async (way) => {
    const got = await askReports(way);
    expect(wrong(got, way.truth)).toEqual([]);
    // Each decides something of what the text does: a report that never answers is no agreement.
    if (way.name === 'literal' || way.name === 'literal false' || way.name === 'path') expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, way.truth])));
  }, 60_000);

  it.each(NUMBERS)('the number the reports print: $name', async ({ beside, holds, x }) => {
    const got = await reportedX({ beside, holds });
    expect(Object.entries(got).filter(([, v]) => v !== undefined && !(typeof v === 'number' && x !== undefined && Math.abs(v - x) <= 1e-9 * Math.abs(x)))).toEqual([]);
    if (x !== undefined) expect(got.witness).toBeCloseTo(x, 9);
  });

  it.each(BUDGETS)('a budget over a value given so: $name', async ({ beside = '', holds, x }) => {
    const got = await askBudget(beside, holds, ['4000', '6000']);
    expect(got).toEqual(x ? { cap4000: 'T', dem4000: 'T', cap6000: 'F', dem6000: 'F' } : { cap4000: '-', dem4000: '-', cap6000: '-', dem6000: '-' });
  }, 60_000);

  it('a budget converts exactly, and prints a demand in the unit its number is in', async () => {
    const PORTS = 'port def PP; part a { port p1 : PP; } part b { port p2 : PP; }';
    const { report, lines } = await budgetReportOf(`${PORTS} connection l connect a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute capacity = 0.7; attribute unit = "kg"; } }
      flow f from a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute demand = 700; attribute unit = "g"; } } allocate f to l;`);
    expect(report.rows[0]).toMatchObject({ verdict: 'proved', sum: 0.7, demands: [{ value: 0.7, unit: 'kg' }] });
    expect(lines).toMatch(/demand \S+ 0\.7 kg$/m);
  });

  it.each(FAMILIES)('a family and its configurations: $name', async ({ body, family, broken, whole = [] }) => {
    const got = await askFamily(body);
    expect(got.family).toBe(family);
    expect(Object.keys(got.configurations).filter((c) => got.configurations[c] === 'F')).toEqual(broken);
    for (const c of whole) expect(got.configurations[c]).toBe('-');
    if (broken.length > 0) expect(got.exitCode).toBe(1);
  });

  it.each(DESIGNS)('what a component promises: $name', async ({ system, component, owes, promises, truth, composed }) => {
    expect(await askDesign(system, component, owes, promises)).toEqual({ refine: truth, 'fault tree': truth, compose: composed ?? truth });
  }, 60_000);

  it('the evidence of each instance is the same for a value given nested and by a path', async () => {
    const body = (one: string, two: string): string => `part def Engine { attribute mass : MassValue; attribute cap : MassValue default = 200 [kg]; } part def Vehicle { part engine : Engine; }
      part car : Vehicle { ${one} } part van : Vehicle { ${two} }
      requirement def R { subject v : Vehicle; require constraint { v.engine.mass <= v.engine.cap } } requirement r : R; satisfy r by car; satisfy R by van;`;
    const path = (v: string): string => `attribute :>> engine.mass = ${v};`;
    const nested = (v: string): string => `part :>> engine { attribute :>> mass = ${v}; }`;
    const [a, b] = await Promise.all([path, nested].map((f) => askInstances(body(f('100 [kg]'), f('300000 [g]')), body(f('101 [kg]'), f('300000 [g]')))));
    expect(a).toEqual(b);
    // Of the two that are said to satisfy it, and of no Vehicle by itself.
    expect(a!.claims).toEqual(['P::R in P::car proved', 'P::R in P::van refuted']);
    expect(a!.readings).toEqual(['P::R in P::van', 'P::r in P::car']);
    expect(a!.carried).toEqual(['P::r in P::car', 'P::R in P::van']);
    expect(a!.status).toEqual(['P::R fail', 'P::r pass']);
    expect(a!.same).toEqual([false, false]);
    expect(a!.after[0]).toBe(true);
  }, 60_000);

  it.each(WAYS.filter((w) => /^x [<>=]/.test(w.relation)))('a clause may name a feature given its value so: $name', async (way) => {
    expect(await askClause({ ...way, relation: way.relation.replace(/^x/, 'h.x') })).toEqual({ outcome: 'accepted', at: null, reads: ['P::H::x'] });
  }, 60_000);

  it('a clause that names nothing of the subject is refused, and a draft prints no value the file does not write', async () => {
    expect(await askClause({ name: '', holds: 'attribute y : Real = 1.0;', relation: 'h.x > 1.0', truth: '-' })).toMatchObject({ outcome: 'refused', at: 2 });
    const draft = await draftOf(`${DEFAULT} part def H { part car : Vehicle { attribute :>> engine.mass = 100.0; } } requirement k { subject h : H; }`, 'k');
    expect(draft.dictionary.find((d) => d.name === 'h.car.engine.mass')?.value).toBeNull();
    expect(draft.dictionary.find((d) => d.name === 'h.car.dry')?.value).toBe('900.0');
  });

  it('what a step assigns is no value of the model: no fact of a proof, and no second feature of its name', async () => {
    // Read as facts, `got == 0` and `got == 1` made every proof of the file void; and s was 9 in the action, 1 beside it. What the
    // action changes keeps no proof over the value it starts with (KerML 7.4.11: `:=` is that value at the start alone).
    const steps = 'action ac { attribute got : Integer := 0; constraint c1 { got < 0.5 } constraint c2 { s < 5.0 } constraint c3 { t < 5.0 } first start; then assign got := 1; then assign s := 9.0; then assign got := 2; then done; }';
    const got = await askGoals(`part def H { attribute s : Real := 1.0; attribute t : Real := 1.0; ${steps} } requirement k { subject h : H; require constraint { h.s < 5.0 } }`);
    const [no, met] = ['inconclusive', 'satisfied'];
    expect(got).toEqual({ check: [met, met, met, met], smt: [no, no, 'proved', no], literal: [no, no, 'holds-at-values', no], consistency: ['consistent'] });
  });

  it('the command line prints the numbers and verdicts of the reports', () => {
    const [verify, draft, links, family] = commandLine(
      `part def Engine { attribute mass : MassValue; } part def Vehicle { part engine : Engine; attribute dry : MassValue = 900 [kg]; }
       part def V :> Vehicle { attribute :>> engine.mass = 100000 [g]; attribute w : MassValue default = 7 [kg]; attribute y : MassValue = 500 [g]; bind w = y; }
       requirement r1 { subject v : V; require constraint { v.engine.mass + v.dry <= 1.1 [t] } }
       requirement r2 { subject v : V; require constraint { v.w > 5 [kg] } }
       part def Q { attribute q : Real = 1.0; } part def F { attribute lim : Real default = 9.0; ${POINT} } part c : F { part :>> eng = eng::va; attribute :>> lim = 0.5; }
       port def PP; part a { port p1 : PP; } part b { port p2 : PP; } connection l connect a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute capacity = 0.7; attribute unit = "kg"; } }
       flow f from a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute demand = 700; attribute unit = "g"; } } allocate f to l;`,
      [['verify', '--engine', 'literal'], ['property-draft', '--element', 'P::r1'], ['links', '--budget'], ['variability']],
    );
    expect(verify!.text).toMatch(/P::r1 .*\n\s+holds-at-values: /);
    expect(verify!.text).toMatch(/compared as 1000 vs 1100 in M/);
    expect(verify!.text).toMatch(/P::r2 .*\n\s+refuted: .*\(0\.5 vs 5 in M/);
    expect(verify!.code).toBe(1);
    expect(draft!.text).toMatch(/v\.engine\.mass\s+.*\[g\].*= 100000$/m);
    expect(links!.text).toMatch(/PROVED\s+P::l\s+capacity 0\.7 kg, sum 0\.7 kg/);
    expect(links!.text).toMatch(/demand P::f 0\.7 kg$/m);
    expect(family!.text).toMatch(/P::c.*VIOLATED/);
    expect(family!.code).toBe(1);
  }, 120_000);

  it('the command line simulates a machine a part exhibits, by its name', () => {
    const body = `part h { attribute x : Real := 0.0; exhibit state st { constraint k { x == 15.0 } entry; then a; state a; state b;
      transition first a accept go do action { for i in 1..5 { assign x := x + i; } } then b; } }`;
    const [named, first, wrongName] = commandLine(body, [['simulate', '--element', 'st'], ['simulate'], ['simulate', '--element', 'h']]);
    expect(named!.text).toMatch(/P::h::st \[ExhibitStateUsage\]/);
    expect(named!.text).toMatch(/1 {2}t=0 {2}go -> b {2}x = 15\n\s+k: satisfied/);
    expect(first!.text).toBe(named!.text);
    expect([named!.code, wrongName!.code]).toEqual([0, 2]);
    const [cut, json] = commandLine(`part h { attribute x : Real := 0.0; attribute y : Real := 0.0; exhibit state st { entry; then a; state a; state b;
      transition first a do assign x := x + 1.0 then b; transition first b do assign y := 1e400 then a; } }`, [['simulate'], ['simulate', '--json']]);
    expect(cut!.text).toMatch(/y = infinite, or past the largest number this tool holds.* {2}\(cut off\)\n {2}cut off: the machine still had/);
    const sample = (JSON.parse(json!.text) as { simulation: { trace: { samples: { values: unknown; cutOff: string }[] } } }).simulation.trace.samples[0]!;
    expect(sample.values).toMatchObject({ y: 'infinite, or past the largest number this tool holds' });
    expect(sample.cutOff).toContain('cut off');
  }, 120_000);
});
