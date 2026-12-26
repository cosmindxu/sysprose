/**
 * Models no one thought of: drawn from a seed, asked of every surface that reads a value, and held to a reference that
 * reads the text on its own (test/support/generated-models.ts, generated-reference.ts).
 *
 * The seeds here are a fixed few that take less than a minute: of those from 0 on, the first three that tell each way of
 * reading a model wrongly (units as written, a default over a binding, ...) from the text. A fault is reported with its
 * seed and the smallest model that still shows it; what the tool then got wrong is kept below as a named case, with what
 * the text says of it. To look further: `EACH=200 FROM=5000 npx vitest run test/integration/generated-models.integration.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { ask, drawCase, shrink, show, tellingSeeds } from '../support/generated-models';
import { appliedRequirements } from '../support/applied-requirements';
import { askAction, askApplied, askEverywhere, askGoals, askMachine, askReleased, askReports, valuesOfX, type Truth, type Way } from '../support/one-reading';
import type { RunCase } from '../support/run-cases';

const FROM = Number(process.env.FROM ?? 0);
const EACH = Number(process.env.EACH ?? 3);
const PER_TEST = 10;

/** What the models drawn from generated seeds once showed, as the shrinker left them, with the answer the text gives. */
const RELATIONS: Way[] = [
  {
    name: 'a bare redefinition of what an equation fixes, in another unit',
    beside: 'part def D { attribute u : MassValue; assert constraint { u == 1000 [kg] } }',
    holds: 'attribute m : MassValue = 5000 [g]; part e : D { attribute :>> u; }', relation: 'e.u <= m', truth: 'F',
  },
  {
    name: 'two values a binding joins, of a part of the package', beside: 'part def D { attribute w : Real; } part g : D { attribute :>> w = 3.0; } attribute z : Real = 5.0; bind g.w = z;',
    holds: '', relation: 'g.w < 4.0', truth: '-',
  },
  {
    name: 'two values a binding joins, read from within', beside: 'part def D { attribute w : Real; }',
    holds: 'attribute q : Real = 300.0; part e : D { attribute :>> w = 3.0; } bind e.w = q;', relation: 'e.w < 100.0', truth: '-',
  },
  {
    name: 'a computed value in SI, bound to a feature in another unit', beside: 'part def D { attribute q : LengthValue default = 5 [km]; }',
    holds: 'part e : D { attribute :>> q = k.q * 3.0; part k : D; part f : D; bind f.q = q; }', relation: 'e.f.q < 20 [km]', truth: 'T',
  },
  {
    name: 'an equation and a binding that disagree, of a part of the package', beside: 'part def D { attribute u : Real = 0.0; attribute q : Real; assert constraint { q == 5 [kg] / 1 [g] } } part g : D { attribute :>> q default = 7.0; } bind g.q = g.u;',
    holds: '', relation: 'g.q == 0.0', truth: '-',
  },
  {
    name: 'a default, an equation and a path of another value', beside: 'part def D0 { attribute w : MassValue; assert constraint { w == 1000 [g] } } part def D1 { attribute q : MassValue; part e : D0; }',
    holds: 'part e : D1 { part :>> e { attribute :>> w default = 7 [g]; } bind q = e.w; } attribute :>> e.q = 500 [g];', relation: 'e.e.w > 0.5 [kg]', truth: '-',
  },
  {
    name: 'a value of an instance, bound to a part inside it',
    beside: 'part def D0 { attribute w : MassValue; } part def D1 :> D0 { attribute :>> w default = 5000 [kg]; part e : D0; bind e.w = w; } part g : D1 { attribute :>> w default = 5 [g] / 300.0; }',
    holds: '', relation: 'g.e.w > 1 [kg]', truth: 'F',
  },
  {
    // A proof said "assumptions satisfiable" of an equation at 5000 and a value of 1000 it had left out, being in a form it does not encode.
    name: 'an equation against a value the proof leaves out', beside: 'part def D { attribute q : MassValue; assert constraint { 5000 [kg] == q } }',
    holds: 'part e : D; bind q = e.q; attribute q : MassValue = if v >= 3 [°C] ? 500 [kg] else 1000 [kg]; attribute v : ThermodynamicTemperatureValue = 0.5 [°C];', relation: 'e.q > 2000.0 [kg]', truth: '-',
  },
  {
    name: 'a path into a part only a binding goes through', beside: 'part def D0 { attribute w : Real; } part def D2 :> D0 { part e : D0; }',
    holds: 'part e : D2 { assert constraint { w == 5.0 } } attribute :>> e.e.w = 2.0; bind e.w = e.e.w;', relation: 'e.e.w <= 2.0', truth: 'T',
  },
  {
    name: 'a bound value against an equation, moved by the solve', beside: 'part def D0 { attribute w : MassValue; assert constraint { w == 3 [kg] } } part def D1 :> D0 { attribute :>> w = 5000 [g]; part f : D0; bind f.w = w; } part def D2 { part e : D1; attribute :>> e.f.w = 2.5e-3; }',
    holds: 'part e : D1;', relation: 'e.f.w == 5.0 [kg]', truth: '-',
  },
  {
    name: 'a value computed from one end of a binding, under an equation of the other', beside: 'part g : D; attribute :>> g.q = 0.0; part def D { attribute q : Real; attribute r : MassValue = 7 [g]; attribute w : Real = q; assert constraint { q == r / r } }',
    holds: 'attribute u : Real = g.w; part e : D; bind e.q = u;', relation: 'e.w != 0.0', truth: '-',
  },
  {
    name: 'an equation, and a path to the other end of a binding', beside: 'part def D { attribute u : MassValue; assert constraint { u == 0.5 [kg] } }',
    holds: 'part e : D; part f : D { attribute :>> u default = 5 [g]; } attribute :>> e.u = 2 [kg]; bind e.u = f.u;', relation: 'f.u > 1800.0 [g]', truth: '-',
  },
  {
    name: 'an equation, and a path that is worked out to the other end of a binding', beside: 'part def D { attribute r : Real; assert constraint { r == 12.0 } }',
    holds: 'part e : D; part f : D { attribute :>> r default = 1.0; } attribute :>> e.r = 3 [km] / 500 [m]; bind e.r = f.r;', relation: 'f.r == 6.0', truth: '-',
  },
  {
    name: 'a path past a definition with a path to a feature of the same name',
    beside: 'part def D0 { attribute w : Real; } part def D1 { attribute w : MassValue = 500 [kg]; attribute r : MassValue; assert constraint { r == w } } part def D2 :> D1 { part f : D0; attribute :>> f.w = 2.0; }',
    holds: 'part e : D2; attribute :>> e.w = 20 [kg];', relation: 'e.r > 22.0 [kg]', truth: '-',
  },
  {
    name: 'a true or false of a part inside one, computed there from a bound value', beside: 'part def D { attribute v : Real default = 7.0; attribute q : Boolean = v >= 0.0; }',
    holds: 'part e : D { part e : D; bind e.v = v; } attribute :>> e.e.v = -3.0;', relation: 'e.q', truth: '-',
  },
  {
    name: 'a binding beside a path to another feature of the name, inherited', beside: 'part def D0 { attribute u : ThermodynamicTemperatureValue; } part def D2 { attribute u : Real = 1.0; part e : D0; }',
    holds: 'part f : D2 { attribute r : Real; attribute :>> e.u = 2 [K]; bind r = u; } attribute :>> f.r = 0.0;', relation: 'f.u > 1.5', truth: 'F',
  },
  {
    name: 'a binding beside a path to another feature of the name', beside: 'part def D { attribute q : MassValue; attribute u : Real default = 1000.0; }',
    holds: 'bind q = e.u; attribute :>> e.q = 500 [kg]; part e : D; attribute q : Real;', relation: 'e.u == 1000.0', truth: 'T',
  },
  { name: 'a remainder by zero', holds: 'attribute q : Real = 300.0 % 0.0;', relation: 'q != 5.0', truth: '-' },
  { name: 'a root of a negative number', holds: 'attribute p : Real = -2.0; attribute q : Real = p ** 0.5;', relation: 'q != 5.0', truth: '-' },
  { name: 'a remainder that is even but for rounding', holds: 'attribute u : Real = 7.0 % 2.5e-3;', relation: 'u > 0.001', truth: 'F' },
  {
    name: 'an equation beside a value, and a binding that reads it', beside: 'part def D { attribute u : Real = 5.0; }',
    holds: 'part e : D { assert constraint { u == 9.0 } } attribute z : Real; bind z = e.u;', relation: 'e.u > 7.0', truth: 'F',
  },
  {
    // `u` declared again without `:>>` is no model KerML allows: D's own reads 5 and v is 10, by name it would be 18.
    name: 'a name declared again, read by an inherited value', beside: 'part def D { attribute u : Real default = 5.0; attribute v : Real = u * 2.0; }',
    holds: 'part e : D { attribute u : Real = 9.0; }', relation: 'e.v > 15.0', truth: 'F',
  },
  {
    name: 'a binding beside a path into a part of its own type', beside: 'part def D { attribute w : Real; }',
    holds: 'part e : D { part f : D; attribute :>> f.w = 2.5; attribute z : Real; bind w = z; }', relation: 'e.z > 1.25', truth: '-',
  },
  {
    name: 'a binding and an equation that disagree', beside: 'part def D { attribute r : Real = 6.0; attribute u : Real; assert constraint { u == -r } }',
    holds: 'part e : D; bind e.u = e.r;', relation: 'e.u > 0.0', truth: '-',
  },
];
const NUMBERS: { name: string; beside?: string; holds: string; x: number | undefined }[] = [
  { name: 'a default bound to what is computed from it', holds: 'attribute w : Real default = 5.0; attribute u : Real = w; bind w = u; attribute x : Real = w;', x: undefined },
  {
    name: 'an equation over an instance a binding reaches', x: 5,
    beside: 'part def D0 { attribute r : Real; assert constraint { 3.0 == r } } part def D1 :> D0 { part e : D0 { attribute :>> r default = 5.0; } bind r = e.r; }',
    holds: 'attribute x : Real = 5.0;',
  },
  { name: 'a path to an end of a binding', beside: 'part def D { attribute w : Real; }', holds: 'part e : D; attribute :>> e.w = 5.0; attribute x : Real; bind x = e.w;', x: 5 },
  {
    name: 'a path against the other end of a binding', x: undefined,
    beside: 'part def D { attribute w : PowerValue; attribute r : PowerValue = 1 [kW*h] / 20 [min]; }',
    holds: 'part e : D; attribute :>> e.w = 100 [W]; bind e.w = e.r; attribute x : PowerValue = e.r;',
  },
  {
    name: 'a path in a definition, read by a binding in a usage of it', x: 2,
    beside: 'part def D { attribute w : Real; assert constraint { w == 10.0 } } part def V { part f : D; attribute :>> f.w = 2.0; }',
    holds: 'attribute x : Real; part e : V; bind x = e.f.w;',
  },
  {
    name: 'a binding to what is computed from it and from itself', x: undefined,
    beside: 'part def D { attribute v : Real; attribute u : Real = v / q; attribute q : Real = q - v; bind v = u; }',
    holds: 'part e : D { attribute :>> v = 1.0; } attribute x : Real = e.q;',
  },
  { name: 'a path to a feature the part declares and leaves open', beside: 'part def D;', holds: 'part e : D { attribute z : Real; } attribute :>> e.z = 100.0; attribute x : Real = e.z;', x: 100 },
  { name: 'a path to a feature the part declares', beside: 'part def D;', holds: 'part e : D { attribute z : Real = 3.0; } attribute :>> e.z = 100.0; attribute x : Real = e.z;', x: undefined },
  {
    name: 'a path to a feature the part renames', beside: 'part def D { attribute q : Real; }',
    holds: 'part e : D { attribute q2 :>> q = 7.0; } attribute :>> e.q2 = 100.0; attribute x : Real = e.q2;', x: undefined,
  },
  {
    name: 'a value computed from a binding and an equation that disagree', x: undefined,
    beside: 'part def D { attribute r : MassValue = 6000 [kg]; attribute u : MassValue; assert constraint { u == -r } }',
    holds: 'attribute x : Real = e.r / e.u; part e : D; bind e.u = e.r;',
  },
  {
    name: 'a feature two equations define', x: undefined,
    beside: 'part def D0 { attribute u : DurationValue; assert constraint { u == 5000 [s] } } part def D1 { part f : D0 { assert constraint { u == f.u } } }',
    holds: 'attribute x : DurationValue; part e : D0 { attribute :>> u = 1000 [s]; } part f : D0; bind e.u = f.u; bind x = f.u;',
  },
  {
    name: 'a value beside an equation the solve could meet at 0', x: 7,
    beside: 'part def D0 { attribute q : Integer; } part def D1 :> D0 { attribute :>> q = 7; part e : D0; }',
    holds: 'attribute x : Integer = e.q; part e : D1 { assert constraint { e.q == q } } bind e.e.q = e.q; assert constraint { e.e.q == e.q + e.q }',
  },
  {
    name: 'a value a binding contradicts, under an equation that reads it', x: undefined, beside: 'part def D { attribute v : Real; attribute r : Real; }',
    holds: 'attribute v : Real = 5000.0; attribute x : Real = v * 2.0; part e : D { attribute :>> v = 20.0; } bind e.v = v; assert constraint { v == e.r }',
  },
  {
    name: 'a feature of a part beside a path into a part of its own type', x: undefined, beside: 'part def D { attribute u : Real; }',
    holds: 'attribute x : Real = e.u; part e : D { part f : D; attribute :>> f.u = 1.0 / 4.0; }',
  },
  {
    name: 'an equation beside a value read in degrees', x: 0.5,
    holds: 'attribute v : Real; attribute q : ThermodynamicTemperatureValue = 1 [K]; attribute u : Real = if q < 2 [°C] ? 0.5 else v; attribute x : Real = u; assert constraint { u == 100.0 }',
  },
  {
    name: 'an equation beside a binding to a path over a default', x: undefined, beside: 'part def D { attribute q : Real default = 7.0; }',
    holds: 'attribute w : Real; attribute x : Real; part e : D; attribute :>> e.q = 300.0; bind w = e.q; bind x = w; assert constraint { 7.0 == w }',
  },
  {
    name: 'an equation beside a binding to a path that is worked out', x: undefined, beside: 'part def D;',
    holds: 'attribute q : Real; attribute x : Real; part e : D { attribute u : Real; } attribute :>> e.u = 1 / 100; bind e.u = q; bind x = q; assert constraint { q == 7 }',
  },
  {
    name: 'an end of two values under a condition that does not compare', x: undefined,
    beside: 'attribute q : DurationValue = 12.0; part def D { attribute u : Real = 2.5e-3; attribute r : Real; assert constraint { r == 0.0 } }',
    holds: 'attribute x : Real = if q - q < 2.5e-3 ? e.r else e.u; part e : D; bind e.r = e.u;',
  },
  {
    name: 'a sum over two parts, one bound and one at its default', x: undefined,
    beside: 'part def D0 { attribute w : DurationValue default = 5 [h]; } part def D1 { part e : D0; part f : D0; assert constraint { e.w == f.w } }',
    holds: 'attribute v : DurationValue = 3 [min]; attribute x : DurationValue = f.e.w + f.f.w; part f : D1; bind f.e.w = v;',
  },
  { name: 'a remainder of decimals', holds: 'attribute u : Real = 7.0; attribute x : Real = u % 0.1;', x: 0 },
];

/** What a run sets, asked of a machine and of an action. */
const SET: (RunCase & { step: string })[] = [
  {
    name: 'a feature of the package, and the one of its name in a part read', beside: 'attribute v : Real; part def D { attribute q : Real = 5.0; attribute v : Real default = 1.0; }',
    holds: 'part e : D; bind e.v = e.q;', step: 'assign v := 2000.0;', relation: 'e.v == 5.0', truth: 'T',
  },
  { name: 'one end of a binding, and the other read', inside: 'attribute r : Real := 2.0; attribute w : Real; bind w = r;', step: 'assign w := 9.0;', relation: 'r > 5.0', truth: 'T' },
  {
    name: 'one end of a binding, and a feature of a part read', beside: 'part def D { attribute q : Real := 7.0; }',
    holds: 'attribute r : Real; attribute z : Real = e.q * 2.0; part e : D; bind e.q = r;', step: 'assign r := 0.5;', relation: 'e.q > 1.0 or z > 2.0', truth: 'F',
  },
  {
    name: 'one end of a binding, and the other with a default that is worked out', holds: 'attribute r : Real default = 5 [km] / 5000 [m]; attribute w : Real; bind r = w;',
    step: 'assign w := 3600.0;', relation: 'r >= 900.0', truth: 'T',
  },
  {
    name: 'values that read one another round in a ring', holds: 'attribute r : Real := 0.5;',
    inside: 'attribute q : Real = if v > v + v ? 0.2 else (if q >= 5.0 ? r else v); attribute v : Real = if q > 100.0 ? r else q;',
    step: 'assign r := r + 1.0;', relation: 'r > 1.0 or v > 5.0', truth: 'T',
  },
];

/**
 * `v` in a part that has none, in a package that has one: that is the one it means, and not the v of a part further in
 * (KerML §8.2.3.5). A requirement read the one further in, and so did a run where the part inherits it.
 */
const V = 'attribute v : Real = 500.0; part def D { attribute v : Real default = 1.0; }';
const E = 'part e : D { attribute :>> v = 3.0; }';
const AROUND: Way[] = [
  { name: 'redefined in a part', beside: V, holds: E, relation: 'v > 100.0', truth: 'T' },
  { name: 'declared in a part', beside: V, holds: 'part e { attribute v : Real = 3.0; }', relation: 'v > 100.0', truth: 'T' },
  { name: 'inherited by a part', beside: V, holds: 'part e : D;', relation: 'v > 100.0', truth: 'T' },
  { name: 'in two parts', beside: V, holds: `${E} part f : D;`, relation: 'v > 100.0', truth: 'T' },
  { name: 'without a value around', beside: 'attribute v : Real;', holds: 'part e { attribute v : Real = 3.0; }', relation: 'v > 1.0', truth: '-' },
  { name: 'the name of a part around', beside: 'part v;', holds: 'part e { attribute v : Real = 3.0; }', relation: 'v > 1.0', truth: '-' },
  { name: 'read by a value', beside: V, holds: `${E} attribute x : Real = v * 2.0;`, relation: 'x > 100.0', truth: 'T' },
  { name: 'read by a value, inherited', beside: V, holds: 'part e : D; attribute x : Real = v * 2.0;', relation: 'x > 100.0', truth: 'T' },
  { name: 'read by a binding', beside: V, holds: `${E} attribute x : Real; bind x = v;`, relation: 'x > 100.0', truth: 'T' },
  { name: 'read by an equation', beside: V, holds: `${E} attribute x : Real; assert constraint { x == v * 2.0 }`, relation: 'x > 100.0', truth: 'T' },
  { name: 'read in a definition', beside: `${V} part def K { ${E} attribute x : Real = v; }`, holds: 'part g : K;', relation: 'g.x > 100.0', truth: 'T' },
  { name: 'with units', beside: 'attribute v : MassValue = 500 [kg]; part def D { attribute v : MassValue default = 1 [g]; }', holds: 'part e : D;', relation: 'v > 100 [kg]', truth: 'T' },
  { name: 'alone', beside: 'attribute v : Real = 500.0;', holds: '', relation: 'v > 100.0', truth: 'T' },
  { name: 'alone, and false', beside: 'attribute v : Real = 50.0;', holds: '', relation: 'v > 100.0', truth: 'F' },
  { name: 'a default', beside: 'attribute v : Real default = 50.0;', holds: 'part e { attribute v : Real = 500.0; }', relation: 'v > 100.0', truth: 'F' },
  { name: 'worked out from another', beside: 'attribute w : Real = 250.0; attribute v : Real = w * 2.0;', holds: 'part e { attribute w : Real = 1.0; }', relation: 'v > 100.0', truth: 'T' },
  { name: 'worked out, with units', beside: 'attribute w : LengthValue = 5 [km]; attribute v : LengthValue = w * 2.0;', holds: '', relation: 'v > 11000 [m]', truth: 'F' },
  { name: 'given by a binding', beside: 'attribute v : Real; attribute w : Real = 500.0; bind v = w;', holds: '', relation: 'v > 100.0', truth: 'T' },
  { name: 'of two values', beside: 'attribute v : Real = 3.0; attribute w : Real = 500.0; bind v = w;', holds: '', relation: 'v > 100.0', truth: '-' },
  { name: 'of two values, bound in another package', beside: 'attribute v : Real = 500.0; package B { attribute w : Real = 3.0; bind v = w; }', holds: '', relation: 'v > 100.0', truth: '-' },
  { name: 'nearer', beside: 'attribute v : Real = 500.0;', holds: 'attribute v : Real = 3.0;', relation: 'v > 100.0', truth: 'F' },
];
/** The readers that prove: they answer a name of the package as the check does. */
const PROOFS = ['smt', 'literal', 'consistency', 'case smt', 'case literal', 'evidence'];

/** `v` in requirements written elsewhere than beside it: what the text says of `v > 100.0`, and whether the tool says so. */
const R = 'requirement r { require constraint { v > 100.0 } }';
const AWAY: { name: string; body: string; truth: Truth; open?: true }[] = [
  { name: 'a requirement in one', body: `attribute v : Real = 500.0; requirement q { require constraint { v > 10.0 } ${R} }`, truth: 'T' },
  { name: 'typed in another package', body: 'package A { attribute v : Real = 500.0; requirement def D { require constraint { v > 100.0 } } } package B { attribute v : Real = 5.0; requirement r : A::D; }', truth: 'T' },
  // A proof read the v of e for r, and that of the package for D.
  { name: 'typed by one with a part that has one', body: 'attribute v : Real = 1.0; requirement def D { part e { attribute v : Real = 50.0; } require constraint { v > 20.0 } } package Z { requirement r : D; }', truth: 'F' },
  { name: 'inherited in another package', body: `package A { attribute v : Real = 500.0; ${R} } package B { attribute v : Real = 5.0; requirement s :> A::r; }`, truth: 'T' },
  { name: 'a nearer package', body: `attribute v : Real = 500.0; package Q { attribute v : Real = 3.0; ${R} }`, truth: 'F' },
  { name: 'the part around', body: `attribute v : Real = 500.0; part h { attribute v : Real = 3.0; ${R} }`, truth: 'F' },
  { name: 'the definition around, the same in every part', body: `attribute v : Real = 500.0; part def H { attribute v : Real = 3.0; ${R} } part h : H;`, truth: 'F' },
  { name: 'the definition around, another in a part', body: `part def H { attribute v : Real default = 500.0; ${R} } part h : H { attribute :>> v = 5.0; }`, truth: '-' },
  { name: 'the definition around, bound in a part', body: `part def H { attribute v : Real default = 500.0; ${R} } part h : H; attribute w : Real = 3.0; bind h.v = w;`, truth: '-' },
  { name: 'the definition around, worked out from what a part changes', body: `part def H { attribute w : Real default = 500.0; attribute v : Real = w; ${R} } part h : H { attribute :>> w = 5.0; }`, truth: '-' },
  { name: 'declared by what specialises it', body: `package A { attribute v : Real = 500.0; ${R} } requirement s :> A::r { attribute v : Real = 5.0; }`, truth: '-' },
  { name: 'the subject has one', body: 'attribute v : Real = 500.0; part def H { attribute v : Real = 3.0; } requirement r { subject h : H; require constraint { v > 100.0 } }', truth: 'T' },
  { name: 'the satisfying part has one', body: `attribute v : Real = 3.0; part h { attribute v : Real = 500.0; } ${R} satisfy r by h;`, truth: 'F' },
  { name: 'a parameter of the constraint', body: 'attribute v : Real = 500.0; requirement r { require constraint { in v : Real = 3.0; v > 100.0 } }', truth: 'F' },
  { name: 'a value inside a constraint', body: 'attribute v : Real = 500.0; part h { constraint c { attribute x : Real = v; x > 100.0 } }', truth: 'T' },
  { name: 'imported', body: `package A { attribute v : Real = 500.0; } attribute v : Real = 5.0; package B { private import A::*; ${R} }`, truth: 'T', open: true },
  { name: 'an alias', body: 'attribute w : Real = 500.0; attribute v : Real = 3.0; requirement r { alias v for w; require constraint { v > 100.0 } }', truth: 'T', open: true },
];

/** A value of the package by its global name, `$::P::v`: read as `P::v` is, by every reader. */
const GLOBAL: Way[] = [
  { name: 'alone', beside: 'attribute v : Real = 500.0;', holds: '', relation: '$::P::v > 100.0', truth: 'T' },
  { name: 'alone, and false', beside: 'attribute v : Real = 50.0;', holds: '', relation: '$::P::v > 100.0', truth: 'F' },
  { name: 'beside a nearer v', beside: 'attribute v : Real = 500.0;', holds: 'attribute v : Real = 3.0;', relation: '$::P::v > 100.0', truth: 'T' },
  { name: 'of two values', beside: 'attribute v : Real = 3.0; attribute w : Real = 500.0; bind v = w;', holds: '', relation: '$::P::v > 100.0', truth: '-' },
  { name: 'that nothing has', beside: 'attribute v : Real = 500.0;', holds: '', relation: '$::Q::v > 100.0', truth: '-' },
  { name: 'against a value in another unit', beside: 'attribute v : MassValue = 500 [g];', holds: 'attribute m : MassValue = 5 [kg];', relation: '$::P::v > m', truth: '-' },
];
/** `$::P::v` in a package P that has a P, or a package named `$`, inside it. */
const FROM_THE_ROOT: { name: string; body: string; truth: Truth }[] = [
  { name: 'past a nearer P', body: 'attribute v : Real = 500.0; package P { attribute v : Real = 5.0; part h { constraint c { $::P::v > 100.0 } } }', truth: 'T' },
  { name: 'P::v is the nearer one', body: 'attribute v : Real = 500.0; package P { attribute v : Real = 5.0; part h { constraint c { P::v > 100.0 } } }', truth: 'F' },
  { name: 'the nearer one from the root', body: 'attribute v : Real = 500.0; package P { attribute v : Real = 5.0; part h { constraint c { $::P::P::v > 100.0 } } }', truth: 'F' },
  { name: 'a name only a nearer place has', body: 'package Q { attribute v : Real = 5.0; part h { constraint c { $::Q::v > 100.0 } } }', truth: '-' },
  { name: 'beside a package named $', body: "attribute v : Real = 500.0; package '$' { package P { attribute v : Real = 5.0; } } part h { constraint c { $::P::v > 100.0 } }", truth: 'T' },
  { name: 'the package named $', body: "attribute v : Real = 500.0; package '$' { package P { attribute v : Real = 5.0; } } part h { constraint c { '$'::P::v > 100.0 } }", truth: 'F' },
];

/** A v of 500 in the package P, joined to a w of 3 by a binding written `where`: two values, so no answer of `v > 100.0`. */
const W = 'attribute w : ScalarValues::Real = 3.0;';
const FAR: { name: string; body?: string; beside?: string; truth: '-' | 'T' }[] = [
  { name: 'a nested package', body: `package B { ${W} bind v = w; }`, truth: '-' },
  { name: 'a nested package, the other way round', body: `package B { ${W} bind w = P::v; }`, truth: '-' },
  { name: 'another root package', beside: `package B { ${W} bind P::v = w; }`, truth: '-' },
  { name: 'by its global name', beside: `package B { ${W} package P { attribute v : ScalarValues::Real = 3.0; } bind $::P::v = w; }`, truth: '-' },
  { name: 'by an alias', beside: `package B { ${W} alias a for P::v; bind a = w; }`, truth: '-' },
  { name: 'by an import', beside: `package B { ${W} private import P::*; bind v = w; }`, truth: '-' },
  { name: 'a part of another package', body: `package B { part e { ${W} bind P::v = w; } }`, truth: '-' },
  { name: 'to a part of another package', body: `package B { part e { ${W} } bind P::v = e.w; }`, truth: '-' },
  { name: 'a definition a part is of', body: `package B { part def E { ${W} bind P::v = w; } part e : E; }`, truth: '-' },
  { name: 'a definition a part in a used definition is of', body: `package B { part def E { ${W} bind P::v = w; } part def F { part e : E; } part f : F; }`, truth: '-' },
  { name: 'a part of the same package', body: `part e { ${W} bind v = w; }`, truth: '-' },
  { name: 'through a third', body: `package B { ${W} attribute u : Real; bind P::v = u; bind u = w; }`, truth: '-' },
  { name: 'the same value', body: 'package B { attribute w : Real = 1000.0 / 2.0; bind P::v = w; }', truth: 'T' },
  { name: 'a default that gives way', body: 'package B { attribute w : Real default = 3.0; bind P::v = w; }', truth: 'T' },
];

describe('models the generator found a fault with', () => {
  const wrong = (got: Record<string, Truth>, truth: Truth): string[] => Object.entries(got).filter(([, t]) => t !== '-' && t !== truth).map(([s, t]) => `${s} ${t}`);

  /** The different answers the check and both engines give of the constraints and requirements of a model. */
  const saidOf = async (body: string): Promise<Truth[]> => {
    const { check, smt, literal } = await askGoals(body);
    expect([check.length > 0, smt.length > 0, literal.length > 0]).toEqual([true, true, true]);
    return [...new Set([...check, ...smt, ...literal].map((r): Truth => (r === 'satisfied' || r === 'proved' || r === 'holds-at-values' ? 'T' : r === 'violated' || r === 'refuted' ? 'F' : '-')))];
  };

  it.each(RELATIONS)('$name', async (way) => {
    expect(wrong(await askEverywhere(way), way.truth)).toEqual([]);
  }, 60_000);

  it.each(AROUND)('a name of the package and of a part: $name', async (way) => {
    const got = { ...(await askEverywhere(way)), ...(await askReports(way)) };
    expect(wrong(got, way.truth)).toEqual([]);
    expect(got.check).toBe(way.truth);
    expect(PROOFS.filter((p) => got[p] !== way.truth)).toEqual([]);
  }, 60_000);

  it.each(AWAY)('a name around a requirement: $name', async ({ body, truth, open }) => {
    expect(await saidOf(body)).toEqual([open ? '-' : truth]);
  }, 60_000);

  it.each(GLOBAL)('a value by its global name: $name', async (way) => {
    const [got, qualified] = await Promise.all([way, { ...way, relation: way.relation.replace('$::', '') }].map(async (w) => ({ ...(await askEverywhere(w)), ...(await askReports(w)) })));
    expect(wrong(got!, way.truth)).toEqual([]);
    expect(got!.check).toBe(way.truth);
    expect(got).toEqual(qualified);
  }, 120_000);

  it.each(['v', 'P::v', '$::P::v'])('a value released is not read, written %s', async (v) => {
    const body = (n: string): string => `attribute v : Real = ${n}; requirement r { require constraint { ${v} > 100.0 } } requirement q { attribute x : Real = ${v}; require constraint { x > 100.0 } }`;
    expect(await askReleased(body('500.0'), 'P::v', body('400.0'))).toEqual({
      codes: ['verification/free-variable-unbounded', 'verification/free-variable-unbounded'], claims: ['inconclusive', 'inconclusive'], stale: [true, true],
    });
  }, 60_000);

  it.each(FAR)('a value and a binding written elsewhere: $name', async ({ body = '', beside, truth }) => {
    // `beside` is a root package of its own: P is closed before it, and the brace that closes P closes it.
    const rest = beside === undefined ? body : `} ${beside.slice(0, -1)}`;
    for (const v of ['v', 'P::v']) {
      const got = await askApplied(`attribute v : Real = 500.0; requirement r { require constraint { ${v} > 100.0 } } ${rest}`);
      expect([got.literal, got.smt, got.evidence], v).toEqual([[truth], [truth], [truth]]);
      // The check has a row for the binding too, which may say that the values differ.
      expect(got.check!.includes('T'), v).toBe(truth === 'T');
      expect(got.solver!.includes('T'), v).toBe(truth === 'T' && v === 'v');
    }
  }, 60_000);

  it('a binding in a definition nothing is of gives no second value', async () => {
    // No instance has it, so v is 500. The solver, a proof and `P::v` take it for the binding of an instance, and give no answer.
    const asked = (v: string) => askApplied(`attribute v : Real = 500.0; requirement r { require constraint { ${v} > 100.0 } } package B { part def E { ${W} bind P::v = w; } }`);
    expect(await asked('v')).toMatchObject({ check: ['T'], literal: ['T'], solver: ['-'], smt: ['-'] });
    expect(Object.values(await asked('P::v')).flat()).not.toContain('F');
  }, 60_000);

  it.each(FROM_THE_ROOT)('a global name starts at the root: $name', async ({ body, truth }) => {
    expect(await saidOf(body)).toEqual([truth]);
  }, 60_000);

  it.each(SET)('set in a run: $name', async ({ step, ...run }) => {
    expect(wrong(await askMachine({ ...run, does: `do action { first start; then ${step} }` }), run.truth)).toEqual([]);
    expect(wrong(await askAction({ ...run, does: `${step} then` }), run.truth)).toEqual([]);
  }, 60_000);

  it.each(NUMBERS)('the number of $name', async ({ beside, holds, x }) => {
    const got = await valuesOfX({ beside, holds });
    expect(Object.entries(got).filter(([, v]) => v !== undefined && (x === undefined || Math.abs(Number(v) - x) > 1e-9))).toEqual([]);
    if (x !== undefined) expect(got.table).toBeCloseTo(x, 9);
  }, 60_000);
});

/** One in thirteen of them, which meets every way, place and form; `APPLIED=1` asks all. */
describe('a requirement reads its names where it is written, however it is applied', () => {
  const all = appliedRequirements();
  const asked = all.filter((_, i) => process.env.APPLIED !== undefined || i % 13 === 0);

  it.each(asked)('$name', async ({ body, truth, open }) => {
    const got = await askApplied(body);
    expect(Object.entries(got).filter(([, said]) => said.length === 0 || said.some((t) => t !== truth)).map(([who, said]) => `${who} ${said.join('')}`)).toEqual(
      Object.keys(got).filter((who) => open.includes(who)).map((who) => expect.stringMatching(new RegExp(`^${who} -+$`)) as string),
    );
  }, 60_000);
});

describe('models drawn from a seed', () => {
  let definite = 0;
  const seeds = tellingSeeds(FROM, EACH);
  const batches = Array.from({ length: Math.ceil(seeds.length / PER_TEST) }, (_, i) => seeds.slice(i * PER_TEST, (i + 1) * PER_TEST));

  it.each(batches)('seeds from %i', async (...batch) => {
    const faults: string[] = [];
    for (const seed of batch) {
      const c = drawCase(seed);
      const { got, wrong } = await ask(c);
      definite += Object.values(got).filter((v) => v !== undefined && v !== '-').length;
      if (wrong.length === 0) continue;
      const small = await shrink(c, async (x) => (await ask(x)).wrong.some((s) => wrong.includes(s)));
      const { told, got: now } = await ask(small);
      faults.push(`seed ${seed}: the text says ${told}, ${JSON.stringify(now)}\n${show(small)}`);
    }
    expect(faults.join('\n\n')).toBe('');
  }, 600_000);

  it('is asked nothing in vain: a tool that never answers is never wrong', () => {
    expect(definite).toBeGreaterThan(seeds.length * 2);
  });
});
