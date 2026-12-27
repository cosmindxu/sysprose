/** Behaviours, each with a relation asked after it ran and what the text says of it ({@link askMachine}, {@link askAction}). */
import type { Truth } from './one-reading';

export interface RunCase {
  name: string;
  /** Declarations beside the part that holds the behaviour. */
  beside?: string;
  /** What the part holds. */
  holds?: string;
  /** What the behaviour declares itself. */
  inside?: string;
  /** The effect of the machine's first transition, or the steps of the action before the question. */
  does?: string;
  /** What the machine opens with, instead of `entry; then a;`. */
  root?: string;
  /** The body of the state the machine is asked in. */
  state?: string;
  /** The machine `st`, written whole: it says itself what sends it to `yes` and what to `no`, and `relation` only names that. */
  whole?: string;
  /** What the machine is driven with, instead of `go` and `ask`. */
  script?: readonly (string | number)[];
  relation: string;
  truth: Truth;
  /** Every surface that runs it must answer with `truth`: one that says it cannot is a fault here, and with `-` every one must say so. */
  decided?: true;
}

/** Loops over a range, each with what `x`, the sum of the passes, is after it; `does` puts one where a machine or an action has it. */
function ranges(does: (loop: string) => string): RunCase[] {
  const N = 'attribute x : Real := 0.0; attribute n : Integer := 4;';
  const sum = (bounds: string): string => does(`for i in ${bounds} { assign x := x + i; }`);
  return [
    { name: 'range', holds: N, does: sum('1..5'), relation: 'x == 15.0', truth: 'T', decided: true },
    { name: 'range to a feature', holds: N, does: sum('1..n'), relation: 'x == 10.0', truth: 'T', decided: true },
    { name: 'range between expressions', holds: N, does: sum('(n - 2)..(n + 1)'), relation: 'x == 14.0', truth: 'T', decided: true },
    { name: 'range in parentheses', holds: N, does: sum('(1..n)'), relation: 'x == 10.0', truth: 'T', decided: true },
    { name: 'range between a choice in parentheses and a number', holds: N, does: sum('(if n > 3 ? 1 else 2)..3'), relation: 'x == 6.0', truth: 'T', decided: true },
    // `..` binds closer than `else` and `??`: these are `else (2..3)` and `n ?? (1..3)`.
    { name: 'range in the last branch of a choice', holds: N, does: sum('if n > 3 ? 1 else 2..3'), relation: 'x == 1.0', truth: 'T' },
    { name: 'range in the last branch of a choice, in parentheses', holds: N, does: sum('(if n > 3 ? 1 else 2..3)'), relation: 'x == 1.0', truth: 'T' },
    { name: 'range after a null test', holds: N, does: sum('n ?? 1..5'), relation: 'x == 4.0', truth: 'T' },
    { name: 'range from below zero', holds: N, does: sum('-2..1'), relation: 'x == -2.0', truth: 'T', decided: true },
    { name: 'range of one', holds: N, does: sum('n..n'), relation: 'x == 4.0', truth: 'T', decided: true },
    { name: 'empty range', holds: N, does: sum('5..n'), relation: 'x == 0.0', truth: 'T', decided: true },
    { name: 'range whose bound the body changes', holds: N, does: does('for i in 1..n { assign n := n - 1; assign x := x + 1.0; }'), relation: 'x == 4.0', truth: 'T', decided: true },
    { name: 'range within a range', holds: N, does: does('for i in 1..3 { for j in 1..i { assign x := x + 1.0; } }'), relation: 'x == 6.0', truth: 'T', decided: true },
    { name: 'range to a bound with no value', holds: `${N} attribute m : Integer;`, does: sum('1..m'), relation: 'x > 0.0', truth: '-' },
    { name: 'range to a bound that is not whole', holds: `${N} attribute m : Real = 2.5;`, does: sum('1..m'), relation: 'x > 0.0', truth: '-' },
    { name: 'range to a bound with a unit', holds: `${N} attribute m : MassValue = 3 [kg];`, does: sum('1..m'), relation: 'x > 0.0', truth: '-' },
    { name: 'range past the step budget', holds: N, does: sum('1..200000'), relation: 'x > 0.0', truth: '-' },
    { name: 'ranges past the step budget together', holds: N, does: does('for i in 1..200 { for j in 1..200 { assign x := x + 1.0; } }'), relation: 'x > 0.0', truth: '-' },
  ];
}

/** A definition that opens at `a` and goes on to `b`, whatever is written beside it. */
const D = 'state def D { entry; then a; state a; state b; transition t first a accept go then b; }';
const ASKS = (holds: string): string => `state yes; state no; transition first b accept ask if ${holds} then yes; transition first b accept ask if not (${holds}) then no;`;

/** Machines that have their states and steps, or some, from what they are of, subset or refer to (SysML v2 §7.6.3, §7.18.2). */
const INHERITED: RunCase[] = [
  { name: 'steps of its definition, and its own', beside: D, whole: `exhibit state st : D { ${ASKS('true')} }`, relation: 'opens at a', truth: 'T', decided: true },
  { name: 'a state of its definition stated anew', beside: D, holds: 'attribute x : Integer := 0;', whole: `exhibit state st : D { state :>> a { entry assign x := 7; } ${ASKS('x == 7')} }`, relation: 'x == 7', truth: 'T', decided: true },
  { name: 'a state of its definition stated anew, by another name', beside: D, holds: 'attribute x : Integer := 0;', whole: `exhibit state st : D { state a2 :>> a { entry assign x := 7; } ${ASKS('x < 7')} }`, relation: 'x < 7', truth: 'F', decided: true },
  { name: 'steps of the machine it subsets', holds: 'state m0 { entry; then a; state a; state b; transition t first a accept go then b; }', whole: `exhibit state st :> m0 { ${ASKS('true')} }`, relation: 'opens at a', truth: 'T', decided: true },
  { name: 'an attribute of its definition given another value', beside: 'state def L { attribute lim : Integer default = 5; entry; then a; state a; state c; transition first a accept go if lim > 3 then c; }', whole: 'exhibit state st : L { attribute :>> lim = 1; state yes; state no; transition first a accept ask then yes; transition first c accept ask then no; }', relation: 'lim < 3', truth: 'T', decided: true },
  { name: 'all of its definition, and nothing of its own', beside: `state def Y { entry; then a; state a; state b; transition first a accept go then b; ${ASKS('true')} }`, whole: 'exhibit state st : Y;', relation: 'opens at a', truth: 'T', decided: true },
  { name: 'a machine it exhibits by name', holds: `state m0 { entry; then a; state a; state b; transition first a accept go then b; ${ASKS('true')} }`, whole: 'exhibit state st ::> m0;', relation: 'opens at a', truth: 'T', decided: true },
  { name: 'an attribute of its definition whose value is no default given another', beside: 'state def L { attribute lim : Integer = 5; entry; then a; state a; state c; transition first a accept go if lim > 3 then c; }', whole: 'exhibit state st : L { attribute :>> lim = 1; state yes; state no; transition first a accept ask then yes; transition first c accept ask then no; }', relation: 'contradicts itself', truth: '-', decided: true },
  // What the step it redefines does is not said again, and its own first state is no start.
  { name: 'a step of its definition with an effect stated anew', beside: 'state def E { entry; then a; state a; state b; transition t first a accept go do action { } then b; }', whole: 'exhibit state st : E { state yes; state no; transition :>> t first a accept go then no; }', relation: 'not read', truth: '-', decided: true },
];

/** What a run does of itself, with no event for it: what every surface says of a change, of time and of a parallel state entered late. */
const UNASKED: RunCase[] = [
  { name: 'a change that is true on entry', holds: 'attribute g : Integer := 0;', whole: 'exhibit state st { entry; then a; state a { entry assign g := 5; } state yes; state no; transition first a accept when g > 3 then yes; transition first a accept when g < 3 then no; }', relation: 'g > 3', truth: 'T', decided: true },
  { name: 'a change that comes with a step', holds: 'attribute g : Integer := 0;', whole: 'exhibit state st { entry; then a; state a; state b; state yes; state no; transition first a accept go do assign g := 5 then b; transition first b accept when g < 3 then no; transition first b accept when g > 3 then yes; }', relation: 'g > 3', truth: 'T', decided: true },
  { name: 'a change of what has no value', holds: 'attribute t : Real;', whole: 'exhibit state st { entry; then a; state a; state yes; state no; transition first a accept when t > 3.0 then yes; }', relation: 't > 3', truth: '-', decided: true },
  { name: 'an advance over two waits', whole: 'exhibit state st { entry; then a; state a; state b; state yes; transition first a accept after 3 then b; transition first b accept after 2 then yes; }', script: [7], relation: 'both are over', truth: 'T', decided: true },
  { name: 'a wait of a state over before one inside it', whole: 'exhibit state st { entry; then c; state c { entry; then i; state i; } state yes; state no; transition first c accept after 1 then yes; transition first c.i accept after 2 then no; }', script: [4], relation: 'the first', truth: 'T' },
  { name: 'a region that goes on once it is entered', whole: 'exhibit state st { entry; then q; state q; state yes; state no; transition first q accept go then p; state p parallel { state r1 { entry; then a; state a; transition first a then done; } state r2 { entry; then c; state c; transition first c then done; } } transition first p then yes; transition first p accept ask then no; }', relation: 'at once', truth: 'T' },
];

/** The same of what a machine does on entry, while in a state, on exit and on a step. */
const UNORDERED_EFFECTS: RunCase[] = [
  { name: 'an effect of two steps in no order on one value', holds: 'attribute x : Integer := 0;', does: 'do action { assign x := x * 10 + 1; assign x := x * 10 + 2; }', relation: 'x == 12', truth: '-', decided: true },
  { name: 'an effect of two steps in no order, one reading the other', holds: 'attribute x : Integer := 0; attribute g : Integer := 0;', does: 'do action { assign x := 5; assign g := x; }', relation: 'g == 5', truth: '-', decided: true },
  { name: 'an entry of two steps in no order on two values', holds: 'attribute x : Integer := 0; attribute g : Integer := 0;', state: 'entry action { assign x := 5; assign g := 3; }', relation: 'x == 5 and g == 3', truth: 'T', decided: true },
  { name: 'an effect with an `else` branch of two steps in order', holds: 'attribute x : Integer := 0;', does: 'do action { if x == 1 { assign x := 9; } else { assign x := x * 10 + 1; then assign x := x * 10 + 2; } }', relation: 'x == 12', truth: 'T', decided: true },
  { name: 'an entry of two steps in order', holds: 'attribute x : Integer := 0;', state: 'entry action { assign x := x * 10 + 1; then assign x := x * 10 + 2; }', relation: 'x == 12', truth: 'T', decided: true },
];

export const MACHINES: RunCase[] = [
  ...UNORDERED_EFFECTS,
  ...INHERITED,
  ...UNASKED,
  // The behaviours of the machine itself (StatePerformances: `entry then middle`, `do.startShot then nonDoMiddle.startShot`, `middle then exit`).
  { name: "the machine's entry", holds: 'attribute x : Real := 0.0;', root: 'entry action { assign x := 5.0; } then a;', relation: 'x > 1.0', truth: 'T', decided: true },
  { name: "the machine's entry, false", holds: 'attribute x : Real := 5.0;', root: 'entry action { assign x := 0.0; } then a;', relation: 'x > 1.0', truth: 'F', decided: true },
  { name: "the machine's entry, one assignment", holds: 'attribute x : Real := 0.0;', root: 'entry assign x := 5.0; then a;', relation: 'x > 1.0', truth: 'T', decided: true },
  { name: "the machine's entry gives the only value", holds: 'attribute m : MassValue;', root: 'entry action { assign m := 2 [kg]; } then a;', relation: 'm > 1500 [g]', truth: 'T', decided: true },
  { name: "the machine's entry performs an action", holds: 'attribute x : Real := 0.0; action up { assign x := 5.0; }', root: 'entry up; then a;', relation: 'x > 1.0', truth: 'T', decided: true },
  { name: "the machine's entry goes round", holds: 'attribute x : Real := 0.0;', root: 'entry action { for i in 1..3 { assign x := x + i; } } then a;', relation: 'x == 6.0', truth: 'T', decided: true },
  { name: "the machine's entry, once, before an effect", holds: 'attribute x : Real := 1.0;', root: 'entry action { assign x := x * 2.0; } then a;', does: 'do assign x := x + 1.0', relation: 'x == 3.0', truth: 'T', decided: true },
  { name: "the machine's entry has no value", holds: 'attribute x : Real := 0.0; attribute v : Real;', root: 'entry action { assign x := v; } then a;', relation: 'x > 1.0', truth: '-', decided: true },
  { name: "the machine's do changes a value", holds: 'attribute x : Real := 0.0;', root: 'entry; then a; do action { assign x := 5.0; }', relation: 'x > 1.0', truth: '-', decided: true },
  { name: "the machine's do changes none", holds: 'attribute x : Real := 5.0;', root: 'entry; then a; do action watch { attribute k : Real := 1.0; assign k := 2.0; }', relation: 'x > 1.0', truth: 'T', decided: true },
  { name: "the machine's exit waits for its end", holds: 'attribute x : Real := 5.0;', root: 'entry; then a; exit action { assign x := 0.0; }', relation: 'x > 1.0', truth: 'T', decided: true },
  { name: 'own literal unit', inside: 'attribute m : MassValue = 5000 [g];', relation: 'm < 10 [kg]', truth: 'T' },
  { name: 'own derived from owner', holds: 'attribute y : Real = 2.0;', inside: 'attribute x : Real = y * 3.0;', relation: 'x > 5.0', truth: 'T' },
  { name: 'own derived, owner set', holds: 'attribute y : Real := 2.0;', inside: 'attribute x : Real = y * 3.0;', does: 'do assign y := 1.0', relation: 'x > 5.0', truth: 'F' },
  { name: 'own hides owner', holds: 'attribute x : Real = 9.0;', inside: 'attribute x : Real = 1.0;', relation: 'x > 5.0', truth: 'F' },
  { name: 'own no value hides owner', holds: 'attribute x : Real = 9.0;', inside: 'attribute x : Real;', relation: 'x > 5.0', truth: '-' },
  { name: 'two derived', holds: 'attribute a1 : Real := 1.0; attribute b1 : Real := 1.0; attribute x : Real = a1 * b1;', does: 'do action { first start; then assign a1 := 3.0; then assign b1 := 4.0; }', relation: 'x > 11.0', truth: 'T' },
  { name: 'unit derived two set', holds: 'attribute e : EnergyValue := 640 [W*h]; attribute p : PowerValue := 650 [W]; attribute t : DurationValue = e / p;', does: 'do assign e := 1280 [W*h]', relation: 't > 90 [min]', truth: 'T' },
  { name: 'entry sets unit', holds: 'attribute m : MassValue := 1 [g];', state: 'entry action { assign m := 2 [kg]; }', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'entry then', holds: 'attribute m : Real := 1.0;', state: 'entry assign m := m + 1.0;', relation: 'm > 1.5', truth: 'T' },
  { name: 'do', holds: 'attribute m : MassValue := 1 [g];', state: 'do action { assign m := 2 [kg]; }', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'string', holds: 'attribute s : String = "on";', relation: 's == "on"', truth: 'T' },
  { name: 'string set', holds: 'attribute s : String := "on";', does: 'do assign s := "off"', relation: 's == "on"', truth: 'F' },
  { name: 'string and unit', holds: 'attribute s : String = "on"; attribute m : MassValue = 5000 [g];', relation: 's == "on" and m < 10 [kg]', truth: 'T' },
  { name: 'bool and unit', holds: 'attribute s : Boolean = true; attribute m : MassValue = 5000 [g];', relation: 's and m < 10 [kg]', truth: 'T' },
  { name: 'bool set and unit', holds: 'attribute s : Boolean := true; attribute m : MassValue = 5000 [g];', does: 'do assign s := false', relation: 's and m < 10 [kg]', truth: 'F' },
  { name: 'string set and unit', holds: 'attribute s : String := "on"; attribute m : MassValue = 5000 [g];', does: 'do assign s := "off"', relation: 's == "on" and m < 10 [kg]', truth: 'F' },
  { name: 'string set or unit', holds: 'attribute s : String := "off"; attribute m : MassValue = 50000 [g];', does: 'do assign s := "on"', relation: 's == "on" or m < 10 [kg]', truth: 'T' },
  { name: 'enum', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode = Mode::on;', relation: 's == Mode::on', truth: 'T' },
  { name: 'enum differs', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode = Mode::on;', relation: 's == Mode::off', truth: 'F' },
  { name: 'enum set', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode := Mode::off;', does: 'do assign s := Mode::on', relation: 's == Mode::on', truth: 'T' },
  { name: 'enum and unit', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode = Mode::on; attribute m : MassValue = 5000 [g];', relation: 's == Mode::on and m < 10 [kg]', truth: 'T' },
  { name: 'enum set and unit', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode := Mode::off; attribute m : MassValue = 5000 [g];', does: 'do assign s := Mode::on', relation: 's == Mode::on and m < 10 [kg]', truth: 'T' },
  { name: 'quoted', holds: "attribute 'my x' : MassValue = 5000 [g];", relation: "'my x' < 10 [kg]", truth: 'T' },
  { name: 'quoted set', holds: "attribute 'my x' : MassValue := 5000 [g];", does: "do assign 'my x' := 20 [kg]", relation: "'my x' < 10 [kg]", truth: 'F' },
  { name: 'quoted derived', holds: "attribute 'my x' : Real := 1.0; attribute y : Real = 'my x' * 2.0;", does: "do assign 'my x' := 20.0", relation: 'y > 10.0', truth: 'T' },
  { name: 'integer division', holds: 'attribute a1 : Integer = 7; attribute x : Real = a1 / 2;', relation: 'x > 3.2', truth: 'T' },
  { name: 'int set division', holds: 'attribute a1 : Integer := 1; attribute x : Real = a1 / 2;', does: 'do assign a1 := 7', relation: 'x > 3.2', truth: 'T' },
  { name: 'dotted', beside: 'part def E { attribute w : MassValue = 5000 [g]; }', holds: 'part e : E;', relation: 'e.w < 10 [kg]', truth: 'T' },
  { name: 'dotted redefined', beside: 'part def E { attribute w : Real default = 5.0; }', holds: 'part e : E { :>> w = 50.0; }', relation: 'e.w < 10.0', truth: 'F' },
  { name: 'dotted by path', beside: 'part def E { attribute w : Real default = 5.0; } part def V { part e : E; }', holds: 'part v : V { :>> e.w = 50.0; }', relation: 'v.e.w < 10.0', truth: 'F' },
  { name: 'derived from dotted', beside: 'part def E { attribute w : MassValue = 5000 [g]; }', holds: 'part e : E; attribute x : MassValue = e.w * 2.0;', relation: 'x < 9 [kg]', truth: 'F' },
  { name: 'dotted derived inside', beside: 'part def E { attribute v : Real default = 1.0; attribute w : Real = v * 2.0; }', holds: 'part e : E { :>> v = 50.0; }', relation: 'e.w > 10.0', truth: 'T' },
  { name: 'dotted derived hides', beside: 'part def E { attribute v : Real = 50.0; attribute w : Real = v * 2.0; }', holds: 'attribute v : Real := 1.0; part e : E;', does: 'do assign v := 2.0', relation: 'e.w > 10.0', truth: 'T' },
  { name: 'derived beside dotted and set', beside: 'part def E { attribute v : Real = 50.0; }', holds: 'attribute v : Real := 1.0; part e : E; attribute w : Real = e.v + v;', does: 'do assign v := 2.0', relation: 'w > 51.5', truth: 'T' },
  { name: 'one named as the inner', beside: 'part def E { attribute v : Real = 50.0; attribute w : Real = v * 2.0; }', holds: 'attribute v : Real := 1.0; part e : E; attribute q : Real = e.w;', does: 'do assign v := 2.0', relation: 'q > 10.0', truth: 'T' },
  { name: 'bound other end set', holds: 'attribute b1 : Real := 1.0; attribute x : Real; bind x = b1;', does: 'do assign b1 := 9.0', relation: 'x > 5.0', truth: 'T' },
  { name: 'bound self set', holds: 'attribute b1 : Real; attribute x : Real := 1.0; bind x = b1;', does: 'do assign x := 9.0', relation: 'b1 > 5.0', truth: 'T' },
  { name: 'equation other end set', holds: 'attribute b1 : Real := 1.0; attribute x : Real; assert constraint { x == b1 * 2.0 }', does: 'do assign b1 := 9.0', relation: 'x > 5.0', truth: 'T' },
  { name: 'dotted bound set', beside: 'part def E { attribute w : Real; }', holds: 'attribute b1 : Real := 1.0; part e : E; bind e.w = b1;', does: 'do assign b1 := 9.0', relation: 'e.w > 5.0', truth: 'T' },
  { name: 'dotted held set', beside: 'part def E { attribute w : Real; }', holds: 'attribute b1 : Real := 1.0; part e : E { :>> w = b1; }', does: 'do assign b1 := 9.0', relation: 'e.w > 5.0', truth: 'T' },
  { name: 'dotted derived of dotted held', beside: 'part def E { attribute w : Real; attribute z : Real = w * 2.0; }', holds: 'attribute b1 : Real := 1.0; part e : E { :>> w = b1; }', does: 'do assign b1 := 9.0', relation: 'e.z > 5.0', truth: 'T' },
  { name: 'contradiction own', holds: 'attribute x : Real; assert constraint { x == 4.0 } assert constraint { x == 9.0 }', relation: 'x > 5.0', truth: '-' },
  { name: 'derived of contradiction', holds: 'attribute x : Real; attribute y : Real = x * 2.0; assert constraint { x == 4.0 } assert constraint { x == 9.0 }', relation: 'y > 10.0', truth: '-' },
  { name: 'bound to disagreeing', holds: 'attribute x : Real = 1.0; attribute y : Real = 9.0; bind x = y;', relation: 'x > 5.0', truth: '-' },
  { name: 'bound to disagreeing derived', holds: 'attribute x : Real = 1.0; attribute y : Real = 9.0; bind x = y; attribute z : Real = x * 2.0;', relation: 'z > 5.0', truth: '-' },
  { name: 'literal and equation', holds: 'attribute x : Real = 1.0; assert constraint { x == 9.0 }', relation: 'x > 5.0', truth: 'F' },
  { name: 'inherited', beside: 'part def A { attribute x : Real = 7.0; }', relation: 'x > 5.0', truth: 'T' },
  { name: 'temperature', holds: 'attribute t : ThermodynamicTemperatureValue = 20 [°C];', relation: 't > 290 [K]', truth: 'T' },
  { name: 'temperature set', holds: 'attribute t : ThermodynamicTemperatureValue := 20 [K];', does: 'do assign t := 300 [K]', relation: 't > 290 [K]', truth: 'T' },
  { name: 'if expr', holds: 'attribute n : Real := 1.0; attribute x : Real = if n > 3.0 ? 10.0 else 0.0;', does: 'do assign n := 5.0', relation: 'x > 5.0', truth: 'T' },
  { name: 'unit untyped', holds: 'attribute m := 1 [g];', does: 'do assign m := 2 [kg]', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'unit untyped eq', holds: 'attribute m = 2 [kg];', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'typed without unit set', holds: 'attribute m : MassValue;', does: 'do assign m := 2 [g]', relation: 'm > 1500 [g]', truth: 'F' },
  { name: 'typed no unit set big', holds: 'attribute m : MassValue;', does: 'do assign m := 2000 [g]', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'typed no unit bare', holds: 'attribute m : MassValue;', does: 'do assign m := 2000.0', relation: 'm > 1500 [g]', truth: 'T' },
  { name: 'ratio of units', holds: 'attribute m : MassValue := 100 [g]; attribute c : MassValue = 1 [kg]; attribute q : Real = m / c;', does: 'do assign m := 500 [g]', relation: 'q > 0.4', truth: 'T' },
  { name: 'ratio big', holds: 'attribute m : MassValue := 100 [g]; attribute c : MassValue = 1 [kg]; attribute q : Real = m / c;', does: 'do assign m := 500 [g]', relation: 'q > 1.0', truth: 'F' },
  { name: 'assign ratio', holds: 'attribute m : MassValue := 100 [g]; attribute c : MassValue = 1 [kg]; attribute q : Real := 0.0;', does: 'do assign q := m / c', relation: 'q > 1.0', truth: 'F' },
  { name: 'count set from unit', holds: 'attribute m : MassValue := 100 [g]; attribute q : Real := 0.0;', does: 'do assign q := m', relation: 'q > 1.0', truth: '-' },
  { name: 'unit from count', holds: 'attribute m : MassValue := 100 [g]; attribute q : Real = 3.0;', does: 'do assign m := q', relation: 'm > 1 [g]', truth: 'T' },
  { name: 'shared name in a part', beside: 'part def E { attribute x : Real = 50.0; }', holds: 'part e : E; attribute x : Real := 1.0;', does: 'do assign x := 2.0', relation: 'x > 5.0', truth: 'F' },
  { name: 'effect param', beside: 'action def Bump { in k : Real; }', holds: 'attribute x : Real := 1.0;', does: 'do action { in k : Real = 7.0; assign x := k; }', relation: 'x > 5.0', truth: 'T' },
  { name: 'effect param unit', holds: 'attribute x : MassValue := 1 [g];', does: 'do action { in k : MassValue = 7 [kg]; assign x := k; }', relation: 'x > 5000 [g]', truth: 'T' },
  { name: 'effect param other unit var', holds: 'attribute x : MassValue := 1 [g]; attribute c : MassValue = 7 [kg];', does: 'do action { in k : MassValue = c; assign x := k; }', relation: 'x > 5000 [g]', truth: 'T' },
  { name: 'effect loop', holds: 'attribute x : MassValue := 1 [g];', does: 'do action { while x < 1 [kg] { assign x := x + 300 [g]; } }', relation: 'x > 1000 [g]', truth: 'T' },
  { name: 'effect if', holds: 'attribute x : MassValue := 1 [g]; attribute c : MassValue = 1 [kg];', does: 'do action { if x < c { assign x := 3 [kg]; } }', relation: 'x > 1000 [g]', truth: 'T' },
  { name: 'effect for', holds: 'attribute x : MassValue := 1 [g];', does: 'do action { for i in (1, 2, 3) { assign x := x + i * 1 [kg]; } }', relation: 'x > 5 [kg]', truth: 'T' },
  { name: 'effect named loop', holds: 'attribute x : Real := 0.0;', does: 'do action { action a1 loop { assign x := x + 1.0; } until x == 5.0; }', relation: 'x > 4.0', truth: 'T' },
  { name: 'effect named loop, false', holds: 'attribute x : Real := 0.0;', does: 'do action { action a1 loop { assign x := x + 1.0; } until x == 5.0; }', relation: 'x > 6.0', truth: 'F' },
  { name: 'entry named while', holds: 'attribute x : Real := 0.0;', state: 'entry action { action a1 while x < 5.0 { assign x := x + 1.0; } }', relation: 'x > 4.0', truth: 'T' },
  { name: 'do named for', holds: 'attribute x : Real := 0.0;', state: 'do action { action a1 for i in (1.0, 2.0, 5.0) { assign x := i; } }', relation: 'x > 4.0', truth: 'T' },
  { name: 'entry performs a loop', holds: 'attribute x : Real := 0.0; action lp loop { assign x := x + 1.0; } until x == 5.0;', state: 'entry lp;', relation: 'x > 4.0', truth: 'T' },
  { name: 'effect performs a loop', holds: 'attribute x : Real := 0.0; action lp loop { assign x := x + 1.0; } until x == 5.0;', does: 'do lp', relation: 'x > 4.0', truth: 'T' },
  { name: 'effect loop of a named body', holds: 'attribute x : Real := 0.0;', does: 'do action { loop action b { assign x := x + 1.0; } until x == 5.0; }', relation: 'x > 4.0', truth: 'T' },
  { name: 'effect while and until', holds: 'attribute x : Real := 0.0;', does: 'do action { while x < 9.0 { assign x := x + 1.0; } until x == 5.0; }', relation: 'x < 6.0', truth: 'T' },
  ...ranges((loop) => `do action { ${loop} }`),
  { name: 'effect loop that does not end', holds: 'attribute x : Real := 0.0;', does: 'do action { action a1 loop { assign x := x + 1.0; } until x < 0.0; }', relation: 'x > 4.0', truth: '-' },
];

const TWO = `action def F { first start; then assign x := x * 10 + 1; then assign x := x * 10 + 2; then done; }`;
const NAMED = `action def F { first start; then action s1 { assign x := x * 10 + 1; } then done; }`;
const XG = 'attribute x : Integer := 0; attribute g : Integer := 0;';

/** Actions that have steps from what they are of or subset, and steps of their own: all of them are performed (§7.17.2). */
const INHERITING: RunCase[] = [
  { name: 'steps of its type and one beside them on the same value', holds: XG + TWO, does: 'action f : F { assign x := x * 10 + 9; } then', relation: 'x == 9', truth: '-', decided: true },
  { name: 'steps of its type and one beside them on another value', holds: XG + TWO, does: 'action f : F { assign g := 5; } then', relation: 'x == 12 and g == 5', truth: 'T', decided: true },
  { name: 'steps of what it subsets and one beside them', holds: XG, inside: 'action base { first start; then assign x := x * 10 + 1; then done; }', does: 'action f :> base { assign x := x * 10 + 9; } then', relation: 'x == 9', truth: '-', decided: true },
  { name: 'a step of its own after one of its type', holds: XG + NAMED, does: 'action f : F { first s1 then s2; action s2 { assign x := x * 10 + 2; } } then', relation: 'x == 12', truth: 'T', decided: true },
  { name: 'a step of its type stated anew', holds: XG + NAMED, does: 'action f : F { action :>> s1 { assign g := 5; } } then', relation: 'x == 1 and g == 5', truth: 'T', decided: true },
  { name: 'steps of two types', holds: `${XG} ${NAMED} action def G { assign g := 5; }`, does: 'action f : F, G; then', relation: 'x == 1 and g == 5', truth: 'T', decided: true },
  { name: 'steps of a type and of the type it specialises', holds: `${XG} ${NAMED} action def G :> F { assign g := 5; }`, does: 'action f : G; then', relation: 'x == 1 and g == 5', truth: 'T', decided: true },
  { name: 'a step of its type whose name means another feature here', beside: `package Q { attribute w : Integer = 7; action def F { out o : Integer; assign o := w; } }`, holds: 'attribute w : Integer := 1; attribute g : Integer := 0;', does: 'action f : Q::F { assign g := 5; } then', relation: 'f.o == 1', truth: '-', decided: true },
];

/** Actions that stop before their end, and joins that wait for every succession into them each time (§7.17.3). */
const ENDS: RunCase[] = [
  { name: 'a join that one of two ways comes to', holds: XG, does: 'action s { first start; then decide d; if g == 0 then p; if g != 0 then q; action p { assign x := 1; } action q { assign x := 2; } first p then k; first q then k; join k; then assign x := 3; then done; } then', relation: 'x == 1', truth: '-', decided: true },
  { name: 'a join in a loop, waiting anew each time', holds: `${XG} attribute n : Integer := 0;`, does: 'action s { first start; then merge m; then fork f; then a; then b; action a { assign x := x + 1; } first a then j; action b { assign g := g + 1; } first b then j; join j; then assign n := n + 1; then decide d; if n < 3 then m; else e; action e; then done; } then', relation: 'x == 3 and g == 3 and n == 3', truth: 'T', decided: true },
  { name: 'a step whose only way on is not taken', holds: XG, does: 'action s { first start; then action a { assign x := 1; } if x == 2 then b; action b { assign x := 5; } then done; } then', relation: 'x == 1', truth: '-', decided: true },
  { name: 'a branch that ends while another goes on', holds: XG, does: 'action s { first start; then fork f; then a; then b; action a { assign x := 1; } then done; action b { assign g := 2; } then c; action c { assign g := g + 3; } } then', relation: 'x == 1 and g == 5', truth: 'T', decided: true },
  { name: 'a step that ends what holds it', holds: XG, does: 'action s { first start; then action t terminate; then assign x := 1; then done; } then', relation: 'x == 1', truth: '-', decided: true },
];

/**
 * Steps the text puts in no order (§7.17.2, §7.17.3): they may be performed either way round, or overlap. A relation is told where
 * no order changes it; where one step changes what another reads or changes, none is.
 */
const forms = (body: (steps: [string, string]) => string, holds = XG): RunCase[] => {
  const set = (a: string, b: string): string => body([a, b]);
  return [
    { name: 'changing one value', holds, does: set('assign x := x * 10 + 1;', 'assign x := x * 10 + 2;'), relation: 'x == 12', truth: '-', decided: true },
    { name: 'one reading what the other changes', holds, does: set('assign x := 5;', 'assign g := x;'), relation: 'g == 5', truth: '-', decided: true },
    { name: 'one reading a value that rests on what the other changes', holds: `${holds} attribute y : Integer = x * 2;`, does: set('assign x := 5;', 'assign g := y;'), relation: 'g == 10', truth: '-', decided: true },
    { name: 'one asking about what the other changes', holds, does: set('assign x := 5;', 'if x > 3 { assign g := 1; }'), relation: 'g == 1', truth: '-', decided: true },
    { name: 'one going round over what the other changes', holds, does: set('assign x := 5;', 'for i in 1..x { assign g := g + 1; }'), relation: 'g == 5', truth: '-', decided: true },
    { name: 'on two values', holds, does: set('assign x := x + 1;', 'assign g := g + 2;'), relation: 'x == 1 and g == 2', truth: 'T', decided: true },
    { name: 'reading one value neither changes', holds: `${holds} attribute c : Integer := 4;`, does: set('assign x := c;', 'assign g := c + 1;'), relation: 'x == 4 and g == 5', truth: 'T', decided: true },
  ];
};
const UNORDERED: RunCase[] = [
  ...forms(([a, b]) => `action s { ${a} ${b} } then`).map((c) => ({ ...c, name: `steps of an action, ${c.name}` })),
  ...forms(([a, b]) => `action s { action s1 { ${a} } action s2 { ${b} } } then`).map((c) => ({ ...c, name: `actions of an action, ${c.name}` })),
  ...forms(([a, b]) => `action s { first start; then fork f; then s1; then s2; action s1 { ${a} } action s2 { ${b} } first s1 then j; first s2 then j; join j; then done; } then`).map((c) => ({ ...c, name: `branches of a fork, ${c.name}` })),
  ...forms(([a, b]) => `if x == 0 { ${a} ${b} } then`).map((c) => ({ ...c, name: `steps of a branch, ${c.name}` })),
  ...forms(([a, b]) => `for k in 1..1 { ${a} ${b} } then`).map((c) => ({ ...c, name: `steps of a loop, ${c.name}` })),
  { name: 'steps of a branch in the order `then` gives', holds: XG, does: 'if x == 0 { assign x := x * 10 + 1; then assign x := x * 10 + 2; } then', relation: 'x == 12', truth: 'T', decided: true },
  { name: 'steps of an `else` branch in the order `then` gives', holds: XG, does: 'if x == 1 { assign g := 1; } else { assign x := x * 10 + 1; then assign x := x * 10 + 2; } then', relation: 'x == 12', truth: 'T', decided: true },
  { name: 'steps of an `else` branch in no order', holds: XG, does: 'if x == 1 { assign g := 1; } else { assign x := x * 10 + 1; assign x := x * 10 + 2; } then', relation: 'x == 12', truth: '-', decided: true },
  { name: 'branches of a fork that keep values of one name each', holds: XG, does: 'action s { first start; then fork f; then s1; then s2; action s1 { attribute k : Integer := 0; assign k := 3; then assign x := k; } action s2 { attribute k : Integer := 0; assign k := 4; then assign g := k; } first s1 then j; first s2 then j; join j; then done; } then', relation: 'x == 3 and g == 4', truth: 'T', decided: true },
  { name: 'a named `if` in its place among the steps', holds: XG, does: 'assign g := 5; then action n1 if g > 4 { assign x := 1; } then assign x := x * 10 + 2; then', relation: 'x == 12', truth: 'T', decided: true },
  { name: 'a named `if` in its place in a loop', holds: XG, does: 'loop { assign g := g + 1; then action n1 if g > 1 { assign x := x * 10 + g; } then assign x := x + 1; } until g >= 2; then', relation: 'x == 13', truth: 'T', decided: true },
  { name: 'a step after a fork is joined', holds: XG, does: 'action s { first start; then fork f; then s1; then s2; action s1 { assign x := 3; } action s2 { assign g := 4; } first s1 then j; first s2 then j; join j; then assign x := x + g; then done; } then', relation: 'x == 7', truth: 'T', decided: true },
  { name: 'two ways of a decision on one value', holds: XG, does: 'action s { first start; then decide d; if x == 0 then s1; if x != 0 then s2; action s1 { assign x := 3; } action s2 { assign x := 4; } first s1 then m; first s2 then m; merge m; then done; } then', relation: 'x == 3', truth: 'T', decided: true },
  { name: 'a branch that reads what another gives out', holds: XG, does: 'action s { first start; then fork f; then s1; then s2; action s1 { out o : Integer := 0; assign o := 5; } action s2 { assign x := s1.o; } } then', relation: 'x == 5', truth: '-', decided: true },
];

export const ACTIONS: RunCase[] = [
  ...UNORDERED,
  ...ENDS,
  ...INHERITING,
  { name: 'own literal unit', inside: 'attribute m : MassValue = 5000 [g];', relation: 'm < 10 [kg]', truth: 'T' },
  { name: 'own hides owner', holds: 'attribute x : Real = 9.0;', inside: 'attribute x : Real = 1.0;', relation: 'x > 5.0', truth: 'F' },
  { name: 'own no value hides', holds: 'attribute x : Real = 9.0;', inside: 'attribute x : Real;', relation: 'x > 5.0', truth: '-' },
  { name: 'while unit', holds: 'attribute x : MassValue := 1 [g];', does: 'while x < 1 [kg] { assign x := x + 300 [g]; } then', relation: 'x > 1000 [g]', truth: 'T' },
  { name: 'until unit', holds: 'attribute x : MassValue := 1 [g];', does: 'loop { assign x := x + 300 [g]; } until x > 1 [kg]; then', relation: 'x > 1000 [g]', truth: 'T' },
  { name: 'for', holds: 'attribute x : Real := 0.0;', does: 'for i in (1, 2, 3) { assign x := x + i; } then', relation: 'x > 5.0', truth: 'T' },
  { name: 'for unit', holds: 'attribute x : MassValue := 0 [g];', does: 'for i in (1 [kg], 2 [kg]) { assign x := x + i; } then', relation: 'x > 2500 [g]', truth: 'T' },
  { name: 'for unit names', holds: 'attribute x : MassValue := 0 [g]; attribute c : MassValue = 1 [kg]; attribute d1 : MassValue = 2000 [g];', does: 'for i in (c, d1) { assign x := x + i; } then', relation: 'x > 2500 [g]', truth: 'T' },
  { name: 'for unit names small', holds: 'attribute x : MassValue := 0 [g]; attribute c : MassValue = 1 [kg]; attribute d1 : MassValue = 2000 [g];', does: 'for i in (c, d1) { assign x := i; } then', relation: 'x > 2500 [g]', truth: 'F' },
  { name: 'for range', holds: 'attribute x : Real := 0.0;', does: 'for i in 1..3 { assign x := x + i; } then', relation: 'x > 5.0', truth: 'T' },
  ...ranges((loop) => `${loop} then`),
  { name: 'for range, its item after it', holds: 'attribute x : Real := 0.0;', does: 'for i in 1..3 { assign x := x + i; } then', relation: 'i > 0', truth: '-' },
  { name: 'for range hides', holds: 'attribute x : Real := 0.0; attribute i : Real = 100.0;', does: 'for i in 1..2 { assign x := x + i; } then', relation: 'x < 4.0 and i > 50.0', truth: 'T', decided: true },
  { name: 'for hides', holds: 'attribute x : Real := 0.0; attribute i : Real = 100.0;', does: 'for i in (1, 2) { assign x := x + i; } then', relation: 'i > 50.0', truth: 'T' },
  { name: 'call in given', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute x : Real := 0.0;', does: 'action f : F { in k = 5.0; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'call in given unit', beside: 'action def F { in k : MassValue; out o : MassValue; assign o := k * 2.0; }', holds: 'attribute x : MassValue := 0 [g];', does: 'action f : F { in k = 5 [kg]; } then assign x := f.o; then', relation: 'x > 9000 [g]', truth: 'T' },
  { name: 'call in name', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute x : Real := 0.0; attribute c : Real = 5.0;', does: 'action f : F { in k = c; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'call in same name', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute x : Real := 0.0; attribute k : Real = 1.0;', does: 'action f : F { in k = 5.0; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'call same name after', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute k : Real = 1.0;', does: 'action f : F { in k = 5.0; } then', relation: 'k > 3.0', truth: 'F' },
  { name: 'call default', beside: 'action def F { in k : Real default = 1.0; out o : Real; assign o := k * 2.0; }', inside: 'attribute x : Real := 0.0;', does: 'action f : F { in k = 5.0; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'call twice', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', inside: 'attribute x : Real := 0.0;', does: 'action f : F { in k = 5.0; } then action g : F { in k = 1.0; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'call twice second', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', inside: 'attribute x : Real := 0.0;', does: 'action f : F { in k = 5.0; } then action g : F { in k = 1.0; } then assign x := g.o; then', relation: 'x > 5.0', truth: 'F' },
  { name: 'call bare out', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute o : Real = 1.0;', does: 'action f : F { in k = 5.0; } then', relation: 'o > 5.0', truth: 'F' },
  { name: 'call own attribute', beside: 'action def F { attribute t : Real = 9.0; attribute z : Real := 0.0; assign z := t; }', holds: 'attribute t : Real = 1.0;', does: 'action f : F; then', relation: 't > 5.0', truth: 'F' },
  { name: 'call sets own no value', beside: 'action def F { attribute t : Real; assign t := 9.0; }', holds: 'attribute t : Real = 1.0;', does: 'action f : F; then', relation: 't > 5.0', truth: 'F' },
  { name: 'call out initial', beside: 'action def F { out o : Real := 0.0; first start; then assign o := 9.0; }', does: 'action f : F; then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'call out initial, read by a value', beside: 'action def F { out o : Real := 0.0; first start; then assign o := 9.0; }', inside: 'attribute y : Real = f.o;', does: 'action f : F; then', relation: 'y > 5.0', truth: 'T' },
  { name: 'call reads its package', beside: 'attribute w : Real = 100.0; action def F { out o : Real; assign o := w; }', inside: 'attribute w : Real := 1.0;', does: 'action f : F; then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'call in gram', beside: 'action def F { in k : MassValue; out o : MassValue; assign o := k; }', does: 'action f : F { in k = 5000 [g]; } then', relation: 'f.o > 6 [kg]', truth: 'F' },
  { name: 'call in given changed', beside: 'action def F { in k : Real; out o : Real; assign o := k; }', holds: 'attribute c : Real := 1.0;', does: 'assign c := 9.0; then action f : F { in k = c; } then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'call in bound changed', beside: 'action def F { in k : Real default = 1.0; out o : Real; assign o := k; }', holds: 'attribute c : Real := 1.0;', inside: 'bind f.k = c;', does: 'assign c := 9.0; then action f : F; then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'call itself', beside: 'action def F { attribute n : Real := 1.0; assign n := 2.0; action again : F; }', holds: 'attribute x : Real := 1.0;', does: 'action f : F; then', relation: 'x > 5.0', truth: 'F' },
  { name: 'flow set in a step', inside: 'action p1 { out o : Real := 0.0; assign o := 9.0; } action p2 { in i : Real; out r1 : Real; assign r1 := i; } flow p1.o to p2.i;', does: 'p1; then p2; then', relation: 'p2.r1 > 5.0', truth: 'T' },
  { name: 'flow in two units', inside: 'action p1 { out o = 9000 [g]; } action p2 { in i : MassValue; out r1 : MassValue; assign r1 := i; } flow p1.o to p2.i;', does: 'p1; then p2; then', relation: 'p2.r1 > 10 [kg]', truth: 'F' },
  { name: 'flow into a hidden name', holds: 'attribute i : Real = 1.0;', inside: 'action p1 { out o : Real = 9.0; } action p2 { in i : Real; out r1 : Real; assign r1 := i; } flow p1.o to p2.i;', does: 'p1; then p2; then', relation: 'p2.r1 > 5.0', truth: 'T' },
  { name: 'for within for', holds: 'attribute x : Real := 0.0;', does: 'for i in (1, 2) { for i in (10, 20) { assign x := x; } assign x := x + i; } then', relation: 'x > 5.0', truth: 'F' },
  { name: 'for hides what a value reads', holds: 'attribute x : Real := 0.0; attribute i : Real = 100.0; attribute y : Real = i * 2.0;', does: 'for i in (1, 2) { assign x := y; } then', relation: 'x > 50.0', truth: 'T' },
  { name: 'a loop sets what a value reads', holds: 'attribute x : Real := 0.0; attribute y : Real = x * 2.0;', does: 'while y < 7.0 { assign x := x + 1.0; } then', relation: 'x > 3.5', truth: 'T' },
  { name: 'step with a derived of its own', holds: 'attribute t : Real = 1.0;', does: 'action s { attribute t : Real := 5.0; attribute u : Real = t * 2.0; out o : Real; first start; then assign t := 9.0; then assign o := u; } then', relation: 's.o > 15.0', truth: 'T' },
  { name: "step sets the holder's", holds: 'attribute t : Real := 1.0; attribute u : Real = t * 2.0;', does: 'action s { out o : Real; first start; then assign t := 9.0; then assign o := u; } then', relation: 'u > 15.0', truth: 'T' },
  { name: 'perform', beside: 'action def F { in k : Real; out o : Real; assign o := k * 2.0; }', holds: 'attribute x : Real := 0.0;', does: 'perform action f : F { in k = 5.0; } then assign x := f.o; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'inherited action', beside: 'action def G { attribute t : Real := 1.0; } action def F :> G { out o : Real; first start; then assign t := 9.0; then assign o := t; }', does: 'action f : F; then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'call out literal', beside: 'action def F { out o : Real = 9.0; }', does: 'action f : F; then', relation: 'f.o > 5.0', truth: 'T' },
  { name: 'step own no value set', holds: 'attribute t : Real = 1.0;', does: 'action s { attribute t : Real; assign t := 9.0; } then', relation: 't > 5.0', truth: 'F' },
  { name: 'step own derived', holds: 'attribute t : Real = 1.0; attribute u : Real = 9.0;', does: 'action s { attribute t : Real = u; } then', relation: 't > 5.0', truth: 'F' },
  { name: 'accept payload', beside: 'item def Msg { attribute v : Real = 9.0; }', holds: 'attribute v : Real = 1.0;', does: 'accept msg : Msg; then', relation: 'v > 5.0', truth: 'F' },
  { name: 'accept payload dot', beside: 'item def Msg { attribute v : Real = 9.0; }', does: 'accept msg : Msg; then', relation: 'msg.v > 5.0', truth: 'T' },
  { name: 'accept payload dot default', beside: 'item def Msg { attribute v : Real default = 9.0; }', does: 'accept msg : Msg; then', relation: 'msg.v > 5.0', truth: '-' },
  { name: 'accept a value', does: 'accept v : Real; then', relation: 'v > 5.0', truth: '-' },
  { name: 'accept a value named', holds: 'attribute v : Real = 9.0;', does: 'accept v : Real; then', relation: 'v > 5.0', truth: '-' },
  { name: 'bound other end set', holds: 'attribute b1 : Real := 1.0; attribute x : Real; bind x = b1;', does: 'assign b1 := 9.0; then', relation: 'x > 5.0', truth: 'T' },
  { name: 'set in a step', holds: 'attribute x : Real := 1.0;', does: 'action s { assign x := 9.0; } then', relation: 'x > 5.0', truth: 'T' },
  { name: 'set in a step derived', holds: 'attribute x : Real := 1.0; attribute y : Real = x * 2.0;', does: 'action s { assign x := 9.0; } then', relation: 'y > 5.0', truth: 'T' },
  { name: 'fork order', holds: 'attribute x : Real := 1.0;', does: 'fork f1; then a1; then a2; assign x := 9.0;', relation: 'x > 5.0', truth: '-' },
  { name: 'enum set and unit', beside: 'enum def Mode { enum off; enum on; }', holds: 'attribute s : Mode := Mode::off; attribute m : MassValue = 5000 [g];', does: 'assign s := Mode::on; then', relation: 's == Mode::on and m < 10 [kg]', truth: 'T' },
  { name: 'string set and unit', holds: 'attribute s : String := "off"; attribute m : MassValue = 5000 [g];', does: 'assign s := "on"; then', relation: 's == "on" and m < 10 [kg]', truth: 'T' },
  { name: 'path assign', beside: 'part def E { attribute w : Real := 1.0; }', holds: 'part e : E;', does: 'assign e.w := 9.0; then', relation: 'e.w > 5.0', truth: 'T' },
  { name: 'path assign bare', beside: 'part def E { attribute w : Real := 1.0; }', holds: 'part e : E; attribute w : Real = 1.0;', does: 'assign e.w := 9.0; then', relation: 'w > 5.0', truth: 'F' },
  { name: 'path assign derived', beside: 'part def E { attribute w : Real := 1.0; attribute z : Real = w * 2.0; }', holds: 'part e : E; attribute y : Real = e.w;', does: 'assign e.w := 9.0; then', relation: 'y > 5.0', truth: 'T' },
  { name: 'flow', inside: 'action p1 { out o : Real = 9.0; } action p2 { in i : Real; } flow p1.o to p2.i;', relation: 'p2.i > 5.0', truth: 'T' },
  { name: 'flow units', inside: 'action p1 { out o : MassValue = 9 [kg]; } action p2 { in i : MassValue; } flow p1.o to p2.i;', relation: 'p2.i > 5000 [g]', truth: 'T' },
  { name: 'flow same name', holds: 'attribute i : Real = 1.0;', inside: 'action p1 { out o : Real = 9.0; } action p2 { in i : Real; } flow p1.o to p2.i;', relation: 'i > 5.0', truth: 'F' },
  { name: 'contradiction', holds: 'attribute x : Real; assert constraint { x == 4.0 } assert constraint { x == 9.0 }', relation: 'x > 5.0', truth: '-' },
  { name: 'literal and bind disagree', holds: 'attribute x : Real = 1.0; attribute y : Real = 9.0; bind x = y;', relation: 'x > 5.0', truth: '-' },
  { name: 'own literal and bind disagree', inside: 'attribute x : Real = 1.0; attribute y : Real = 9.0; bind x = y;', relation: 'x > 5.0', truth: '-' },
  { name: 'own contradiction', inside: 'attribute x : Real = 1.0; assert constraint { x == 9.0 }', relation: 'x > 5.0', truth: 'F' },
  { name: 'named loop', holds: 'attribute x : Real := 0.0;', does: 'action a1 loop { assign x := x + 1.0; } until x == 5.0; then', relation: 'x > 4.0', truth: 'T' },
  { name: 'named while', holds: 'attribute x : Real := 0.0;', does: 'action a1 while x < 5.0 { assign x := x + 1.0; } then', relation: 'x > 4.0', truth: 'T' },
  { name: 'named for', holds: 'attribute x : Real := 0.0;', does: 'action a1 for i in (1, 2, 3) { assign x := x + i; } then', relation: 'x > 5.0', truth: 'T' },
  { name: 'named loop in a branch', holds: 'attribute x : Real := 0.0;', does: 'if x < 1.0 { action a1 loop { assign x := x + 1.0; } until x == 5.0; } then', relation: 'x > 4.0', truth: 'T' },
  { name: 'loop of a named body', holds: 'attribute x : Real := 0.0;', does: 'loop action b { assign x := x + 1.0; } until x == 5.0; then', relation: 'x > 4.0', truth: 'T' },
  { name: 'while and until', holds: 'attribute x : Real := 0.0;', does: 'while x < 9.0 { assign x := x + 1.0; } until x == 5.0; then', relation: 'x > 6.0', truth: 'F' },
  { name: 'while ends before until', holds: 'attribute x : Real := 0.0;', does: 'while x < 5.0 { assign x := x + 1.0; } until x == 9.0; then', relation: 'x > 4.0', truth: 'T' },
  { name: 'branch of a named body', holds: 'attribute x : Real := 0.0;', does: 'if x < 1.0 action b { assign x := 5.0; } else action c { assign x := 1.0; } then', relation: 'x > 4.0', truth: 'T' },
  { name: 'performed loop', beside: 'action def L { out o : Real := 0.0; action lp loop { assign o := o + 1.0; } until o == 5.0; }', does: 'action f : L; then', relation: 'f.o > 4.0', truth: 'T' },
  { name: 'loop read by its path', holds: 'attribute x : Real := 0.0;', does: 'action a1 loop { attribute k : Real := 0.0; assign k := 5.0; assign x := x + 1.0; } until a1.k > 4.0; then', relation: 'x > 0.5', truth: '-' },
  { name: 'loop with steps of its type', beside: 'action def L { attribute q : Real := 0.0; assign q := 1.0; }', holds: 'attribute x : Real := 0.0;', does: 'action a1 : L loop { assign x := x + 1.0; } until x == 5.0; then', relation: 'x > 4.0', truth: '-' },
  { name: 'loop that does not end', holds: 'attribute x : Real := 0.0;', does: 'action a1 loop { assign x := x + 1.0; } until x < 0.0; then', relation: 'x > 4.0', truth: '-' },
];
