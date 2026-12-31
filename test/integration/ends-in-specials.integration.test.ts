/**
 * An end of a connection that a definition holds, where a usage or a special of that definition gives what the end is connected to
 * another value.
 *
 * With `part def Boat { part lamp : Lamp; interface w : Plug connect battery.out1 to lamp.in1; }` the end `w.load` of a Boat is the port of
 * the lamp that this Boat has (KerML 7.4.6, SysML v2 7.13.2): 24 V in one whose lamp has 24 V, whatever a lamp has by default. This tool
 * reads the end where it is written, with the values of Boat, and `check` says that it does not read it. No reader may then give the 9 V
 * of Boat for that Boat: each gives no number. What nothing changes is read as before, and so is what a binding of the whole port gives.
 * The answers are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { obligationsReport, verifyModel } from '../../src/api/verification';
import { ModelApi } from '../../src/api/sdk';
import { sysmlBlockInstance } from '../../src/interop/fmi/cosim';
import { exportFmu } from '../../src/interop/fmi/export';
import { reachReport } from '../../src/semantics/mc/explore';
import { runStateMachine } from '../../src/semantics/execute';
import { loadModelText } from '../../src/text/load';
import type { ElementRecord, Model } from '../../src/core';
import { askAllEverywhere, askAllReports, budgetReportOf, valuesOfX, type Truth, type Way } from '../support/one-reading';
import { inTexts } from '../support/together';

const PLUG = 'interface def Plug { end supply : Socket; end load : Socket; }';
const LAMP = 'part def Lamp { port in1 : Socket { attribute :>> voltage default 9 [V]; } }';
const DEFS = `port def Socket { attribute voltage : ElectricPotentialValue; } ${PLUG} part def Battery { port out1 : Socket { attribute :>> voltage default 12 [V]; } } ${LAMP}`;
const JOIN = 'interface w : Plug connect battery.out1 to lamp.in1;';
const AGAIN = JOIN.replace('w :', ':>> w :');
const BOAT = `part def Boat { part battery : Battery; part lamp : Lamp; ${JOIN} attribute val : ElectricPotentialValue = w.load.voltage; }`;
const IN_HARNESS = BOAT.replace(JOIN, `part harness { ${JOIN} }`).replace('= w.', '= harness.w.');
const SHIP = `${BOAT} part def Ship { part boat : Boat; attribute sv : ElectricPotentialValue = boat.w.load.voltage; }`;
/** What gives the lamp of a Boat 24 V in place of the 9 V every lamp has by default. */
const IN24 = 'port :>> in1 { attribute :>> voltage = 24 [V]; }';
const LAMP24 = `part :>> lamp { ${IN24} }`;
const HOT = `part hot : Boat { ${LAMP24} }`;
const OUT = (n: number): string => `part :>> battery { port :>> out1 { attribute :>> voltage = ${n} [V]; } }`;
const BRIGHT_AND_STRONG = `${BOAT} part def Bright :> Boat { ${LAMP24} } part def Strong :> Boat { ${OUT(14)} }`;
/** Two attributes of a Boat connected to one another, in place of two ports. */
const ROD = 'part def Boat { attribute e1 : ElectricPotentialValue default 12 [V]; attribute e2 : ElectricPotentialValue default 9 [V]; interface w : Rod connect e1 to e2; }';
const RIG = 'interface def Rig { end a : Battery; end b : Lamp; interface inner : Plug connect a.out1 to b.in1; }';

/** A port of the boat that is bound to a port of its lamp, or to the lamp: which of the two values holds is not told by either. */
const STRONG = 'port strong : Socket { attribute :>> voltage = 24 [V]; }';
/** A lamp with a second port, and a boat that passes that one on. */
const TWO_PORTS = DEFS.replace(LAMP, LAMP.replace(/ }$/, ' port in2 : Socket { attribute :>> voltage default 5 [V]; } }'));
const CMD = 'port cmd : Socket { attribute :>> voltage = 5 [V]; }';
const inBoat = (more: string): string => BOAT.replace(JOIN, `${more} ${JOIN}`);

interface Shape {
  name: string;
  /** Definitions beside the part that holds the thing, and what that part holds. */
  beside: string;
  holds: string;
  /** What is read, what it is in volts by the text, and what the definition alone has there. */
  path: string;
  is: number;
  not: number;
  /** What the definitions are in place of {@link DEFS}. */
  defs?: string;
}

const VOID = 'a default over a fixed value, which stands';

/** Ways for a thing to have another value where an end of its definition is connected. No reader gives a number for the end. */
const CHANGED: Shape[] = [
  { name: 'a usage', beside: BOAT, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a special definition', beside: `${BOAT} part def Fast :> Boat { ${LAMP24} }`, holds: 'part f : Fast;', path: 'f.w.load.voltage', is: 24, not: 9 },
  { name: 'a special of a special', beside: `${BOAT} part def Fast :> Boat { ${LAMP24} } part def Racer :> Fast { attribute n : Integer = 1; }`, holds: 'part r : Racer;', path: 'r.w.load.voltage', is: 24, not: 9 },
  { name: 'given again further down', beside: `${BOAT} part def Fast :> Boat { ${LAMP24.replace('=', 'default')} } part def Racer :> Fast { ${LAMP24.replace('24', '30')} }`, holds: 'part r : Racer;', path: 'r.w.load.voltage', is: 30, not: 9 },
  { name: 'two levels deep', beside: SHIP, holds: `part s : Ship { part :>> boat { ${LAMP24} } }`, path: 's.boat.w.load.voltage', is: 24, not: 9 },
  { name: 'two levels deep, in the upper definition', beside: `${BOAT} part def Ship { part boat : Boat { ${LAMP24} } }`, holds: 'part s : Ship;', path: 's.boat.w.load.voltage', is: 24, not: 9 },
  { name: 'a list of parts', beside: BOAT, holds: `part hots : Boat[2] { ${LAMP24} }`, path: 'hots.w.load.voltage', is: 24, not: 9 },
  { name: 'a list of what is connected, all alike', beside: BOAT.replace('lamp : Lamp', 'lamp : Lamp[2]'), holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'an interface in a part of the definition', beside: IN_HARNESS, holds: HOT, path: 'hot.harness.w.load.voltage', is: 24, not: 9 },
  { name: 'an interface in a part that is stated anew', beside: IN_HARNESS, holds: `part hot : Boat { ${LAMP24} part :>> harness { attribute k : Integer = 1; } }`, path: 'hot.harness.w.load.voltage', is: 24, not: 9 },
  { name: 'ports of the part itself', beside: `part def Boat { port o : Socket { attribute :>> voltage default 12 [V]; } port i : Socket { attribute :>> voltage default 9 [V]; } interface w : Plug connect o to i; }`, holds: `part hot : Boat { ${IN24.replace('in1', 'i')} }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the other end', beside: BOAT, holds: `part hot : Boat { ${OUT(24)} }`, path: 'hot.w.supply.voltage', is: 24, not: 12 },
  { name: 'a part of another type', beside: `${BOAT} part def Big :> Lamp { ${IN24} }`, holds: 'part hot : Boat { part :>> lamp : Big; }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a part with a name of its own', beside: BOAT, holds: `part hot : Boat { part big :>> lamp { ${IN24} } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a port with a name of its own', beside: BOAT, holds: `part hot : Boat { part :>> lamp { ${IN24.replace(':>>', 'plug :>>')} } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a value given by a path', beside: BOAT, holds: 'part hot : Boat { attribute :>> lamp.in1.voltage = 24 [V]; }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a value further up', beside: BOAT, defs: DEFS.replace(LAMP, 'part def Lamp { attribute u : ElectricPotentialValue default 9 [V]; port in1 : Socket { attribute :>> voltage = u; } }'), holds: 'part hot : Boat { part :>> lamp { attribute :>> u = 24 [V]; } }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a value a binding gives', beside: BOAT, holds: 'part hot : Boat { attribute su : ElectricPotentialValue = 24 [V]; bind lamp.in1.voltage = su; }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a variation in its place', beside: BOAT, holds: `part hot : Boat { variation part :>> lamp { variant part one : Lamp { ${IN24} } } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a part that another one is one of', beside: `part boat { part battery : Battery; part lamp : Lamp; ${JOIN} }`, holds: `part hot :> boat { ${LAMP24} }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a connection', beside: `${BOAT.replace('interface w : Plug', 'connection w : Rod')} connection def Rod { end supply : Socket; end load : Socket; }`, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'a flow', beside: `${BOAT.replace(JOIN, 'flow w : Pour from battery.out1 to lamp.in1;')} flow def Pour { end supply : Socket; end load : Socket; }`, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'an allocation', beside: `${BOAT.replace(JOIN, 'allocation w : Lay allocate battery.out1 to lamp.in1;')} allocation def Lay { end supply : Socket; end load : Socket; }`, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'an interface the usage says more of', beside: BOAT, holds: `part hot : Boat { ${LAMP24} interface :>> w { attribute k : Integer = 1; } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'an interface that is one of the one that connects', beside: BOAT.replace(JOIN, `${JOIN} interface w2 :> w;`), holds: HOT, path: 'hot.w2.load.voltage', is: 24, not: 9 },
  { name: 'an interface in an interface', beside: `${RIG} part def Boat { part battery : Battery; part lamp : Lamp; interface w : Rig connect battery to lamp; }`, holds: HOT, path: 'hot.w.inner.load.voltage', is: 24, not: 9 },
  { name: 'an interface at the end of another', beside: `${RIG} part def Boat { part battery : Battery; part lamp : Lamp; interface rig : Rig connect battery to lamp; interface w : Plug connect battery.out1 to rig.b.in1; }`, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'parts connected, and the port below', beside: `connection def Rod { end supply : Battery; end load : Lamp; } part def Boat { part battery : Battery; part lamp : Lamp; connection w : Rod connect battery to lamp; }`, holds: HOT, path: 'hot.w.load.in1.voltage', is: 24, not: 9 },
  { name: 'attributes connected', defs: 'interface def Rod { end a : ElectricPotentialValue; end b : ElectricPotentialValue; }', beside: ROD, holds: 'part hot : Boat { attribute :>> e2 = 24 [V]; }', path: 'hot.w.b', is: 24, not: 9 },
  { name: 'attributes connected, over a default of the end', defs: 'interface def Rod { end a : ElectricPotentialValue; end b : ElectricPotentialValue default 2 [V]; }', beside: ROD, holds: 'part hot : Boat { attribute :>> e2 = 24 [V]; }', path: 'hot.w.b', is: 24, not: 2 },
  { name: 'a default of the port in the interface definition', defs: DEFS.replace('end load : Socket;', 'end load : Socket { attribute :>> voltage default 2 [V]; }'), beside: BOAT, holds: HOT, path: 'hot.w.load.voltage', is: 24, not: 2 },
  { name: 'what the interface works out of its ends', defs: DEFS.replace(PLUG, PLUG.replace(' }', ' attribute drop : ElectricPotentialValue = supply.voltage - load.voltage; }')), beside: BOAT, holds: HOT, path: 'hot.w.drop', is: -12, not: 3 },
  { name: 'what the usage of the interface works out of them', beside: BOAT.replace(JOIN, JOIN.replace(/;$/, ' { attribute twice : ElectricPotentialValue = load.voltage * 2; }')), holds: HOT, path: 'hot.w.twice', is: 48, not: 18 },
  { name: 'what the definition works out of them', beside: BOAT, holds: HOT, path: 'hot.val', is: 24, not: 9 },
  { name: 'what a definition further out works out of them', beside: SHIP, holds: `part s : Ship { part :>> boat { ${LAMP24} } }`, path: 's.sv', is: 24, not: 9 },
  { name: 'what a calculation works out of them', beside: `calc def Twice { in x : ElectricPotentialValue; return : ElectricPotentialValue = 2 * x; } ${BOAT}`, holds: HOT, path: 'Twice(hot.w.load.voltage)', is: 48, not: 18 },
  { name: 'one of two specials that differ, the first', beside: BRIGHT_AND_STRONG, holds: 'part x1 : Bright, Strong;', path: 'x1.w.load.voltage', is: 24, not: 9 },
  { name: 'one of two specials that differ, the second', beside: BRIGHT_AND_STRONG, holds: 'part x1 : Bright, Strong;', path: 'x1.w.supply.voltage', is: 14, not: 12 },
  { name: 'one of a part that has it, of a special that connects it again', beside: `${BOAT} part def Special :> Boat { ${AGAIN} } part def Fleet { part lead : Boat; part tail : Special :> lead; }`, holds: `part f : Fleet { part :>> lead { ${LAMP24} } }`, path: 'f.tail.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp, by another lamp that is this one', beside: BOAT.replace('part lamp : Lamp;', `part lamp : Lamp; part spare :> lamp { ${IN24} }`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp of the usage, by another part that is this one', beside: BOAT, holds: `part hot : Boat { part :>> lamp; part spare :> lamp { ${IN24} } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp of a special, by another part that is this one', beside: `${BOAT} part def Fast :> Boat { part :>> lamp; part spare :> lamp { ${IN24} } }`, holds: 'part f : Fast;', path: 'f.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp of the usage, by a part beside it that is this one', beside: BOAT, holds: `part hot : Boat { part :>> lamp; } part spare :> hot.lamp { ${IN24} }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp of the usage, by a part of another type that is this one', beside: `${BOAT} part def Big :> Lamp { ${IN24} }`, holds: 'part hot : Boat { part :>> lamp; part spare : Big :> lamp; }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp of a usage that connects it again, by another part that is this one', beside: BOAT, holds: `part hot : Boat { part spare :> lamp { ${IN24} } ${AGAIN} }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the port of the usage, by another port that is this one', beside: BOAT, holds: `part hot : Boat { part :>> lamp { ${IN24.replace(':>> in1', 'plug :> in1')} } }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the port of a lamp of another type, by another port that is this one', beside: `${BOAT} part def Big :> Lamp { ${IN24.replace(':>> in1', 'plug :> in1')} }`, holds: 'part hot : Boat { part :>> lamp : Big; }', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp that a reference names, by another part that is this one', beside: inBoat(`ref part near : Lamp = lamp; part spare :> lamp { ${IN24} }`).replace('to lamp.in1;', 'to near.in1;'), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'what the voltage is worked out of, by another one that is this one', beside: BOAT, defs: DEFS.replace(LAMP, 'part def Lamp { attribute u : ElectricPotentialValue default 3 [V]; attribute spare :> u = 8 [V]; port in1 : Socket { attribute :>> voltage = u * 3; } }'), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'the voltage of the usage, by another one beside it that is this one', beside: BOAT, holds: 'part hot : Boat; attribute spare :> hot.lamp.in1.voltage = 24 [V];', path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'attributes connected, and another one that is this one', defs: 'interface def Rod { end a : ElectricPotentialValue; end b : ElectricPotentialValue; }', beside: ROD, holds: 'part hot : Boat { attribute spare :> e2 = 24 [V]; }', path: 'hot.w.b', is: 24, not: 9 },
  { name: 'the port, bound to one with another value', beside: inBoat(`${STRONG} bind lamp.in1 = strong;`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'the port, bound to one with another value from outside', beside: BOAT, holds: `part b : Boat; ${STRONG} bind b.lamp.in1 = strong;`, path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'the port of a usage that connects it again, bound in the definition', beside: inBoat(`${STRONG} bind lamp.in1 = strong;`), holds: `part b : Boat { ${AGAIN} }`, path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp, bound to one with another value', beside: inBoat(`part spare : Lamp { ${IN24} } bind lamp = spare;`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'a lamp that stands for the one whose port is bound', beside: inBoat(`${STRONG} bind lamp.in1 = strong; part second : Lamp; bind second = lamp;`).replace('to lamp.in1;', 'to second.in1;'), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 },
  { name: 'parts connected, and the port below bound', beside: `connection def Rod { end supply : Battery; end load : Lamp; } part def Boat { part battery : Battery; part lamp : Lamp; ${STRONG} bind lamp.in1 = strong; connection w : Rod connect battery to lamp; }`, holds: 'part b : Boat;', path: 'b.w.load.in1.voltage', is: 24, not: 9 },
  { name: 'parts connected, and the port below bound in their definition', defs: DEFS.replace(LAMP, LAMP.replace(/ }$/, ` ${STRONG} bind in1 = strong; }`)), beside: 'connection def Rod { end supply : Battery; end load : Lamp; } part def Boat { part battery : Battery; part lamp : Lamp; connection w : Rod connect battery to lamp; }', holds: 'part b : Boat;', path: 'b.w.load.in1.voltage', is: 24, not: 9 },
  { name: 'the part that has the interface, bound to one with another value', beside: `part def Ship { part boat { part battery : Battery; part lamp : Lamp; ${JOIN} } part other { part battery : Battery; ${LAMP24.replace(':>> lamp', 'lamp : Lamp')} } bind boat = other; }`, holds: 'part s : Ship;', path: 's.boat.w.load.voltage', is: 24, not: 9 },
  { name: VOID, beside: BOAT, defs: DEFS.replace('voltage default 9', 'voltage = 9'), holds: `part soft : Boat { ${LAMP24.replace('=', 'default')} }`, path: 'soft.w.load.voltage', is: 9, not: 24 },
  { name: 'the value the interface asserts of its ends', defs: DEFS.replace(PLUG, PLUG.replace(' }', ' assert constraint same { load.voltage == supply.voltage } }')).replace(LAMP, 'part def Lamp { port in1 : Socket; }'), beside: BOAT, holds: `part slow : Boat { ${OUT(10)} }`, path: 'slow.w.load.voltage', is: 10, not: 12 },
];

/** What is read as before: no usage and no special changes what the end is connected to, or the thing connects it itself, or it is no end. */
const READ: Shape[] = [
  { name: 'a usage that changes nothing', beside: BOAT, holds: 'part cold : Boat;', path: 'cold.w.load.voltage', is: 9, not: 24 },
  { name: 'what the definition works out, with nothing changed', beside: SHIP, holds: 'part s : Ship;', path: 's.sv', is: 9, not: 24 },
  { name: 'the interface written again', beside: BOAT, holds: `part hot : Boat { ${LAMP24} ${AGAIN} }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'the interface written again in a special', beside: `${BOAT} part def Fast :> Boat { ${LAMP24} ${AGAIN} }`, holds: 'part f : Fast;', path: 'f.w.load.voltage', is: 24, not: 9 },
  { name: 'the port itself, beside an interface that is read', beside: BOAT, holds: HOT, path: 'hot.lamp.in1.voltage', is: 24, not: 9 },
  { name: 'attributes connected, with nothing changed', defs: 'interface def Rod { end a : ElectricPotentialValue; end b : ElectricPotentialValue; }', beside: ROD, holds: 'part cold : Boat;', path: 'cold.w.b', is: 9, not: 24 },
  { name: 'the end nothing changes', beside: BOAT, holds: HOT, path: 'hot.w.supply.voltage', is: 12, not: 24 },
  { name: 'something else of the lamp changed', beside: BOAT, defs: DEFS.replace('part def Lamp {', 'part def Lamp { attribute colour : Integer default 1;'), holds: 'part quiet : Boat { part :>> lamp { attribute :>> colour = 3; } }', path: 'quiet.w.load.voltage', is: 9, not: 24 },
  { name: 'another port of the lamp changed', beside: BOAT, defs: DEFS.replace('part def Lamp {', 'part def Lamp { port in2 : Socket { attribute :>> voltage default 5 [V]; }'), holds: `part quiet : Boat { part :>> lamp { ${IN24.replace('in1', 'in2')} } }`, path: 'quiet.w.load.voltage', is: 9, not: 24 },
  { name: 'something more in the lamp and in the boat', beside: BOAT, holds: 'part quiet : Boat { attribute n : Integer = 1; part :>> lamp { attribute size : Integer = 3; } }', path: 'quiet.w.load.voltage', is: 9, not: 24 },
  { name: 'a reference the author writes, in a usage that changes its port', beside: 'part def Boat { part lamp : Lamp; ref port z : Socket = lamp.in1; }', holds: HOT, path: 'hot.z.voltage', is: 24, not: 9 },
  { name: 'a reference the author writes, in one that does not', beside: 'part def Boat { part lamp : Lamp; ref port z : Socket = lamp.in1; }', holds: `${HOT} part cold : Boat;`, path: 'cold.z.voltage', is: 9, not: 24 },
];

const ENOUGH = 'assert constraint enough { supply.voltage >= load.voltage }';
const withIn = (more: string): string => DEFS.replace('end load : Socket;', `end load : Socket; ${more}`);

/** The end nothing changes, tied to the changed one by a relation. `check` reads neither then; the value of this one is what it is. */
const TIED: Shape[] = [
  { name: 'a relation the interface asserts of both ends', defs: withIn(ENOUGH), beside: BOAT, holds: HOT, path: 'hot.w.supply.voltage', is: 12, not: 24 },
  { name: 'the same, in a usage that changes nothing', defs: withIn(ENOUGH), beside: BOAT, holds: `${HOT} part cold : Boat;`, path: 'cold.w.supply.voltage', is: 12, not: 24 },
  { name: 'an equation the interface asserts of both ends', defs: withIn('attribute drop : ElectricPotentialValue; assert constraint { drop == supply.voltage - load.voltage }'), beside: BOAT, holds: HOT, path: 'hot.w.supply.voltage', is: 12, not: 24 },
  { name: 'a relation the definition asserts of both ends', beside: BOAT.replace(JOIN, `${JOIN} assert constraint { w.supply.voltage >= w.load.voltage }`), holds: HOT, path: 'hot.w.supply.voltage', is: 12, not: 24 },
  { name: 'a relation the definition asserts of a part and an end', beside: BOAT.replace(JOIN, `${JOIN} assert constraint { battery.out1.voltage >= w.load.voltage }`), holds: HOT, path: 'hot.w.supply.voltage', is: 12, not: 24 },
];

/** A part that is one of another part, and says something else of its own. `check` reads no relation in either then; what they have is as it is. */
const ONE_OF: Shape[] = [
  { name: 'a part that is one of the one that connects', beside: `part boat { part battery : Battery; part lamp : Lamp; ${JOIN} }`, holds: 'part more :> boat { attribute n : Integer = 1; }', path: 'more.w.load.voltage', is: 9, not: 24 },
  { name: 'a part that is one of a Boat', beside: BOAT, holds: 'part boat : Boat; part more :> boat { attribute n : Integer = 1; }', path: 'more.w.load.voltage', is: 9, not: 24 },
  { name: 'the Boat that it is one of', beside: BOAT, holds: 'part boat : Boat; part more :> boat { attribute n : Integer = 1; }', path: 'boat.w.load.voltage', is: 9, not: 24 },
  { name: 'a part that connects it again, with another one that is one of it', beside: BOAT, holds: `part hot : Boat { ${LAMP24} ${AGAIN} } part more :> hot { attribute n : Integer = 1; }`, path: 'hot.w.load.voltage', is: 24, not: 9 },
  { name: 'that other one', beside: BOAT, holds: `part hot : Boat { ${LAMP24} ${AGAIN} } part more :> hot { attribute n : Integer = 1; }`, path: 'more.w.load.voltage', is: 24, not: 9 },
  { name: 'the lamp that another part is, which says something else of it', beside: BOAT.replace('part lamp : Lamp;', 'part lamp : Lamp; part spare :> lamp { attribute n : Integer = 1; }'), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'the lamp that another part is, of a usage', beside: BOAT, holds: 'part b : Boat { part :>> lamp; part spare :> lamp { attribute n : Integer = 1; } }', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'the lamp of a usage that connects it again, where another part is the lamp of a second usage', beside: BOAT, holds: `part other : Boat { part spare :> lamp { ${IN24} } } part b : Boat { ${AGAIN} }`, path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'the lamp that another part is, with another value at another port', defs: TWO_PORTS, beside: BOAT.replace('part lamp : Lamp;', `part lamp : Lamp; part spare :> lamp { ${IN24.replace('in1', 'in2')} }`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'the end that a part which is one of a Boat leaves as it is', beside: BOAT, holds: `part boat : Boat; part hot :> boat { ${LAMP24} }`, path: 'hot.w.supply.voltage', is: 12, not: 24 },
];

/** Another port is bound, of the lamp or of what has the interface, and with a value on both sides. `check` reads no relation over any port of such a part. */
const BOUND_BESIDE: Shape[] = [
  { name: 'another port of the lamp is bound', defs: TWO_PORTS, beside: inBoat(`${CMD} bind lamp.in2 = cmd;`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'another port of the lamp is bound, and the usage gives its value', defs: TWO_PORTS, beside: inBoat('port cmd : Socket; bind lamp.in2 = cmd;'), holds: 'part b : Boat { port :>> cmd { attribute :>> voltage = 5 [V]; } }', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'another port of the lamp is bound, and the definition compares it with this one', defs: TWO_PORTS, beside: inBoat(`${CMD} bind lamp.in2 = cmd; assert constraint { lamp.in2.voltage <= lamp.in1.voltage }`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'the port of a part in the lamp is bound', defs: DEFS.replace(LAMP, `part def Bulb { port foot : Socket { attribute :>> voltage default 5 [V]; } } ${LAMP.replace(/ }$/, ' part bulb : Bulb; }')}`), beside: inBoat(`${CMD} bind lamp.bulb.foot = cmd;`), holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 9, not: 24 },
  { name: 'a port of the part that has the interface is bound', beside: `part def Ship { part boat { ${CMD} part battery : Battery; part lamp : Lamp; ${JOIN} } ${CMD.replace('cmd', 'outer')} bind boat.cmd = outer; }`, holds: 'part s : Ship;', path: 's.boat.w.load.voltage', is: 9, not: 24 },
];

/** Of {@link CHANGED}, those where a binding of the whole port or part gives the other value: that is read, and each who says something says 24 V. */
const BOUND = [
  'the port, bound to one with another value', 'the port of a usage that connects it again, bound in the definition', 'the lamp, bound to one with another value',
  'a lamp that stands for the one whose port is bound', 'parts connected, and the port below bound', 'parts connected, and the port below bound in their definition',
];

const waysOf = (s: Shape): Way[] => [
  { name: s.name, beside: `${s.defs ?? DEFS} ${s.beside}`, holds: s.holds, relation: `${s.path} == ${s.is} [V]`, truth: 'T' },
  { name: s.name, beside: `${s.defs ?? DEFS} ${s.beside}`, holds: s.holds, relation: `${s.path} == ${s.not} [V]`, truth: 'F' },
];
/** A default over a fixed value contradicts it for the solver, which then proves nothing of the whole text: that row has one of its own. */
const GROUPS = [CHANGED.filter((s) => s.name !== VOID), CHANGED.filter((s) => s.name === VOID), READ].map((shapes) => shapes.flatMap(waysOf));
const WAYS = GROUPS.flat();
const inGroups = (ask: Parameters<typeof inTexts<Way, Record<string, Truth>>>[1]): ((way: Way) => Promise<Record<string, Truth>>) => {
  const asked = GROUPS.map((ways) => inTexts(ways, ask, 12));
  return (way) => asked[GROUPS.findIndex((ways) => ways.includes(way))]!(way);
};
const everywhere = inGroups(askAllEverywhere);
const reports = inGroups(askAllReports);
const waysNamed = (name: string): Way[] => WAYS.filter((w) => w.name === name);
const numbersOf = (s: Shape): Promise<Record<string, unknown>> => valuesOfX({ beside: `${s.defs ?? DEFS} ${s.beside}`, holds: `${s.holds} attribute x : ElectricPotentialValue = ${s.path};` });
/** Those that say something, by where. */
const said = (got: Record<string, Truth>): string[] => Object.entries(got).filter(([, t]) => t !== '-').map(([where, t]) => `${where} says ${t}`);

describe('an end of a definition, where a thing has another value at what it is connected to', () => {
  it.each(CHANGED.filter((s) => !BOUND.includes(s.name)))('no reader and no report decides over it: $name', async (shape) => {
    for (const way of waysNamed(shape.name)) expect({ asked: way.relation, said: [...said(await everywhere(way)), ...said(await reports(way))] }).toEqual({ asked: way.relation, said: [] });
  }, 240_000);

  it.each(BOUND)('each says what is so, or nothing: %s', async (name) => {
    for (const way of waysNamed(name)) {
      const got = [...said(await everywhere(way)), ...said(await reports(way))];
      expect({ asked: way.relation, said: got.filter((x) => !x.endsWith(` says ${way.truth}`)) }).toEqual({ asked: way.relation, said: [] });
      expect(got).toEqual(expect.arrayContaining(['check', 'smt', 'literal'].map((where) => `${where} says ${way.truth}`)));
    }
  }, 240_000);

  it.each(CHANGED)('and none gives a number of it: $name', async (shape) => {
    const got = await numbersOf(shape);
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, undefined])));
  }, 60_000);

  // `near` is a boat below `far` and `far` one below `near`, so neither names any: the path of the one put into the other only gets longer.
  it('two references that lead to each other are followed no further than once, and give no number', async () => {
    const circle = inBoat('ref part one : Boat; ref part two : Boat; ref part near : Boat = far.one; ref part far : Boat = near.two;').replace('to lamp.in1;', 'to near.lamp.in1;');
    const got = await numbersOf({ name: 'circle', beside: circle, holds: 'part b : Boat;', path: 'b.w.load.voltage', is: 24, not: 9 });
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, undefined])));
  }, 60_000);
});

describe('what no usage and no special changes', () => {
  it.each(READ)('is read as before: $name', async (shape) => {
    for (const way of waysNamed(shape.name)) {
      const { check, value, table, solver, smt, literal, run, reach, action } = await everywhere(way);
      const { execution, simulation, rest } = await reports(way);
      const got = { check, value, table, solver, smt, literal, run, reach, action, execution, simulation, rest };
      expect({ asked: way.relation, got }).toEqual({ asked: way.relation, got: Object.fromEntries(Object.keys(got).map((where) => [where, way.truth])) });
    }
  }, 240_000);

  it.each(READ)('and has its number: $name', async (shape) => {
    const got = await numbersOf(shape);
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, shape.is])));
  }, 60_000);
});

const load = async (body: string, defs = DEFS): Promise<{ model: Model; named: (name: string) => ElementRecord }> => {
  const { model } = await loadModelText(`package P { private import SI::*; private import ISQ::*; private import ScalarValues::*; ${defs} ${body} }`);
  return { model: model!, named: (name) => model!.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true)! };
};
const whyOf = (thing: string): string => `\`load = lamp.in1\` in P::Boat::w names a feature of P::Boat, which is read at P::Boat's own values only, never in each instance of it, and ${thing} reads it otherwise`;

describe('an end that nothing changes, where `check` reads no relation through it', () => {
  it.each([...TIED, ...ONE_OF, ...BOUND_BESIDE])('has its number: $name', async (shape) => {
    const got = await numbersOf(shape);
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, shape.is])));
  }, 60_000);

  it.each(TIED)('and the changed one beside it has none: $name', async (shape) => {
    const got = await numbersOf({ ...shape, path: shape.path.replace('supply', 'load') });
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, undefined])));
  }, 60_000);
});

describe('one of a list of lamps has another value', () => {
  const FLEET = BOAT.replace('lamp : Lamp', 'lamps : Lamp[3]').replace('lamp.in1', 'lamps.in1');
  const holds = `part hot : Boat { part bright :> lamps { ${IN24} } }`;
  const numberAt = (path: string): Promise<Record<string, unknown>> => valuesOfX({ beside: `${DEFS} ${FLEET}`, holds: `${holds} attribute x : ElectricPotentialValue = ${path};` });

  it('the end is three ports of two values, so no reader gives one', async () => {
    const got = await numberAt('hot.w.load.voltage');
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((where) => [where, undefined])));
  }, 60_000);
  it('the lamp by its own name, and the other end, keep theirs', async () => {
    for (const [path, is] of [['hot.bright.in1.voltage', 24], ['hot.w.supply.voltage', 12]] as const) {
      const got = await numberAt(path);
      expect({ path, got }).toEqual({ path, got: Object.fromEntries(Object.keys(got).map((where) => [where, is])) });
    }
  }, 60_000);
  it('`check` says which lamp it is', async () => {
    const { model, named } = await load(`${FLEET} part h { ${holds} constraint k { hot.w.load.voltage > 20 [V] } }`);
    const row = new ModelApi(model).checkConstraints().find((c) => c.id === named('k').id)!;
    expect(row).toMatchObject({ result: 'unknown', message: expect.stringContaining('`lamps` in P::h::hot is subsetted by `bright`, which P::h::hot reads otherwise') });
  });
});

describe('what the readers say in place of a number', () => {
  it('`check` and `verify` give the same reason, which names the usage that differs', async () => {
    const { model, named } = await load(`${BOAT} part h { ${HOT} constraint k { hot.w.load.voltage > 20 [V] } }`);
    const row = new ModelApi(model).checkConstraints().find((c) => c.id === named('k').id)!;
    expect(row.message).toBe(`Could not evaluate: the end \`load\` of P::Boat::w is not read: ${whyOf('P::h::hot')}, so no relation that reads through \`load\` is read`);
    const goal = obligationsReport(model).obligations.find((o) => o.element.id === named('k').id)!;
    expect(goal.encodable).toMatchObject({ reason: 'unread-binding', detail: expect.stringContaining(whyOf('P::h::hot')) });
    const run = await verifyModel(model, { engine: 'smt' });
    expect(run.diagnostics.map((x) => x.message).join('\n')).toContain(whyOf('P::h::hot'));
  }, 60_000);

  it('`reach` calls no state unreachable, and a run says that it could not decide', async () => {
    const { model, named } = await load(`${BOAT} part h { ${HOT} exhibit state st { entry; then off; state off; state yes; state no;
      transition first off accept go if hot.w.load.voltage > 20 [V] then yes; transition first off accept go if not (hot.w.load.voltage > 20 [V]) then no; } }`);
    expect(reachReport(model).machines[0]!.states.unreachable).toEqual([]);
    const run = runStateMachine(model, named('st').id, ['go']);
    expect(run.visited.map((id) => model.get(id)?.declaredName)).toEqual(['off']);
    expect(run.undecided).toEqual(expect.arrayContaining([expect.stringContaining('hot.w.load.voltage > 20 [V]')]));
  });

  it('a link budget over it is neither proved nor refuted', async () => {
    const { report } = await budgetReportOf(`${DEFS} ${BOAT} port def PP; part pa { port p1 : PP; } part pb { port p2 : PP; }
      connection lk connect pa.p1 to pb.p2 { ${HOT} attribute val : ElectricPotentialValue = hot.w.load.voltage; @SysproseVerification::LinkBudget { attribute capacity = 10; attribute unit = "V"; } }
      flow flk from pa.p1 to pb.p2 { @SysproseVerification::LinkBudget { attribute demand = 1; } } allocate flk to lk;
      connection l2 connect pa.p1 to pb.p2 { part hot2 : Boat { ${LAMP24} } attribute cap : ElectricPotentialValue = hot2.w.load.voltage; @SysproseVerification::LinkBudget { attribute capacity = cap; attribute unit = "V"; } }
      flow f2 from pa.p1 to pb.p2 { @SysproseVerification::LinkBudget { attribute demand = 8; } } allocate f2 to l2;`);
    expect(report.rows.map((r) => [r.link, r.verdict])).toEqual(expect.arrayContaining([['P::lk', 'proved'], ['P::l2', 'undecided']]));
  }, 60_000);

  it('an FMU gives no start and says so, and a block of it starts at none', async () => {
    const { model, named } = await load(`${BOAT} part h { ${HOT} attribute x : ElectricPotentialValue = hot.w.load.voltage; attribute y : ElectricPotentialValue = hot.lamp.in1.voltage; }`);
    const lines = exportFmu(model, named('h').id).description.xml.split('\n');
    // It is worked out from the lamp's: nothing to set, so no start is made up for it.
    expect(lines.find((l) => l.includes('name="x"'))).toMatch(/causality="calculatedParameter".*no start: /);
    expect(lines.find((l) => l.includes('name="x"'))).not.toContain(' start="');
    expect(lines.find((l) => l.includes('name="y"'))).toMatch(/start="24"/);
    const block = sysmlBlockInstance(model, named('h').id);
    block.initialize();
    const at = (name: string): number => block.getReal(block.variables.find((v) => v.name === name)!.valueReference);
    expect([at('x'), at('y')]).toEqual([NaN, 24]);
  });
});

/**
 * A value the author has yet to write is the first thing to say, whatever else is said of the end: only they can add it. It is said only
 * where nobody gives it: not the definition, not a usage that has this connection, not another part that is the lamp as well.
 */
describe('a value that nobody gives is named before what is said of its end', () => {
  const FREE = `port def Socket { attribute voltage : ElectricPotentialValue; attribute colour : Integer default = 1; } ${PLUG.replace('end load : Socket;', 'end load : Socket; constraint same { supply.voltage == load.voltage }')} part def Battery { port out1 : Socket; } part def Lamp { port in1 : Socket; }`;
  const boat = (more = ''): string => `${inBoat(more).replace(/attribute val .*?;/, 'constraint k { w.load.voltage > 20 [V] }')}`;
  const DULL = 'part dull : Boat { part :>> lamp { port :>> in1 { attribute :>> colour = 2; } } }';
  const over = (thing: string): string => `constraint asked { ${thing}.w.load.voltage > 20 [V] }`;
  // Two ports of a port, joined in the definition of a joint, as a wheel and a hub are by their bolts.
  const NUTS = `port def Nut { attribute dia : LengthValue; } port def Bolt { attribute dia : LengthValue; } port def Nuts { port nut : Nut [*]; } port def Bolts { port bolt : Bolt [*]; }
    interface def Plug { end nut : Nut; end bolt : Bolt; constraint same { nut.dia == bolt.dia } } interface def Joint { end nuts : Nuts; end bolts : Bolts; interface w : Plug connect nuts.nut to bolts.bolt; } part def Wheel { port nuts : Nuts; } part def Hub { port bolts : Bolts; }`;
  const joint = (name: string, own = '', dia = ''): string => `part ${name} { part wheel : Wheel { port :>> nuts { port nut :>> nut [5]${dia === '' ? '' : ` { attribute :>> dia = ${dia}; }`}; } } part hub : Hub { port :>> bolts { port bolt :>> bolt [5]${dia === '' ? '' : ` { attribute :>> dia = ${dia}; }`}; } } interface joint : Joint connect wheel.nuts to hub.bolts { ${own} } }`.replace(/\};/g, '}');
  const OWN = 'interface one :> w connect nut ::> nuts.nut to bolt ::> bolts.bolt;';

  /** The values each row names first, by the row: of the connection in the definition, and of `k` and `asked`, as `verify` and `check` have them. */
  const missing = async (body: string, defs: string): Promise<Record<string, string>> => {
    const { model } = await load(body, defs);
    const first = (text: string): string => /^(?:Could not evaluate: |.*\(unread-binding\): )(?:(.*?)(?: ha(?:s|ve) no value here; besides, |; (?=the end)))?the end `\w+` of P::\w+::w is not read: /.exec(text)?.[1] ?? (/ is not read: /.test(text) ? '-' : text);
    const rows = [...(await verifyModel(model, {})).results.map((r) => [`verify ${r.clause.qualifiedName.replace(/^.*? in |P::/g, '')}`, String(r.detail)] as const), ...new ModelApi(model).checkConstraints().flatMap((c) => [[`check ${model.qualifiedName(c.id).replace(/P::/g, '')}`, c.message] as const, ...(c.instances ?? []).map((i) => [`check ${i.context}`, String(i.detail)] as const)])];
    return Object.fromEntries(rows.filter(([row]) => /\bw$|::k$|\basked$/.test(row)).map(([row, text]) => [row, first(text)]));
  };
  const BOTH = { 'verify Boat::w': '`supply.voltage` and `load.voltage`', 'check w': '`supply.voltage` and `load.voltage`', 'verify Boat::k': '`w.load.voltage`', 'check Boat::k': '`w.load.voltage`' };
  const SUPPLY = { 'verify Boat::w': '`supply.voltage`', 'check w': '`supply.voltage`', 'verify Boat::k': '-', 'check Boat::k': '-' };
  const ofIt = (said: string, at = ''): Record<string, string> => ({ [`verify ${at}asked`]: said, [`check ${at}asked`]: said });
  const LIMIT = 'limit has no value anywhere and nothing specialises it';
  const ASSERTED = FREE.replace('constraint same', 'assert constraint same');
  const NET = ['v1', 'v2', 'v3', 'v4'];
  const inLamp = (more: string): string => FREE.replace('part def Lamp { port in1 : Socket;', `part def Lamp { port in1 : Socket; ${more}`);

  it.each<[string, string, string, Record<string, string>]>([
    ['ports of a port, in a joint', joint('car'), NUTS, { 'verify Joint::w': '`nut.dia` and `bolt.dia`', 'check w': '`nut.dia` and `bolt.dia`' }],
    ['the same, where another joint has values in connections of its own', `${joint('car')} ${joint('van', OWN, '14 [mm]')}`, NUTS, { 'verify Joint::w': '`nut.dia` and `bolt.dia`', 'check w': '`nut.dia` and `bolt.dia`' }],
    ['a usage changes something else of the port', `${boat()} ${DULL} ${over('dull')}`, FREE, { ...BOTH, ...ofIt('`dull.w.load.voltage`') }],
    ['another part is the lamp, with something else of its port', `${boat('part spare :> lamp { port :>> in1 { attribute :>> colour = 2; } }')} part b : Boat; ${over('b')}`, FREE, { ...BOTH, ...ofIt('`b.w.load.voltage`') }],
    ['a raft has another port that is its lamp\'s port, with a value', `${boat()} ${DULL} ${over('dull')} part def Raft { part lamp : Lamp; port plug : Socket :> lamp.in1 { attribute :>> voltage = 24 [V]; } }`, FREE, { ...BOTH, ...ofIt('`dull.w.load.voltage`') }],
    ['a relation over both ends', `${boat('constraint asked { w.supply.voltage > w.load.voltage }')} ${DULL}`, FREE, { ...BOTH, ...ofIt('`w.supply.voltage` and `w.load.voltage`', 'Boat::') }],
    // `verify` reads no name that is declared around the relation, whatever it is.
    ['a relation in a part beside the connection', `${boat('part hull { constraint asked { w.load.voltage > 20 [V] } }')} ${DULL}`, FREE, { ...BOTH, ...ofIt('`w.load.voltage`', 'Boat::hull::'), 'verify Boat::hull::asked': expect.stringContaining('(unresolved-name)') as string }],
    ['the interface asserts that the two are equal, and nobody gives either', `${boat()} ${DULL} ${over('dull')}`, ASSERTED, { 'check w': '`supply.voltage` and `load.voltage`', 'verify Boat::k': '`w.load.voltage`', 'check Boat::k': '`w.load.voltage`', ...ofIt('`dull.w.load.voltage`') }],
    ['the port is reached through a reference', `${boat('ref part near : Lamp = lamp;').replace('to lamp.in1', 'to near.in1')} ${DULL} ${over('dull')}`, FREE, { ...BOTH, ...ofIt('`dull.w.load.voltage`') }],
    ['a value that a parameter is given', `constraint def Above { in v : ElectricPotentialValue; in least : ElectricPotentialValue; v > least } ${boat('constraint asked : Above { in v = w.load.voltage; in least = 20 [V]; }')} ${DULL}`, FREE, { ...BOTH, ...ofIt('`w.load.voltage`', 'Boat::') }],
    ['a value that a formula reads', `${boat('attribute val : ElectricPotentialValue = w.load.voltage; attribute twice : ElectricPotentialValue = 2 * val; constraint asked { twice > 20 [V] }')} ${DULL}`, FREE, { ...BOTH, ...ofIt('`w.load.voltage`', 'Boat::') }],
    ['the same, of a usage', `${boat('attribute val : ElectricPotentialValue = w.load.voltage;')} ${DULL} ${over('dull').replace('w.load.voltage', 'val')}`, FREE, { ...BOTH, ...ofIt('`dull.w.load.voltage`') }],
    ['a value beside the connection too', `${boat('attribute limit : ElectricPotentialValue; constraint asked { w.load.voltage > limit }')} ${DULL}`, FREE, { ...BOTH, 'verify Boat::asked': '`w.load.voltage`', 'check Boat::asked': `${LIMIT}; \`w.load.voltage\`` }],
    ['only the one beside it, where a usage gives the one at the end', `${boat('attribute limit : ElectricPotentialValue; constraint asked { w.load.voltage > limit }')} ${HOT}`, FREE, { ...SUPPLY, 'verify Boat::asked': '-', 'check Boat::asked': LIMIT }],
    ['not the one beside it, where a usage gives that', `${boat('attribute limit : ElectricPotentialValue; constraint asked { w.load.voltage > limit }')} ${DULL.replace('Boat {', 'Boat { attribute :>> limit = 20 [V];')}`, FREE, { ...BOTH, ...ofIt('`w.load.voltage`', 'Boat::') }],
    ['only one of them, where an assertion gives the other', `${boat('assert constraint { battery.out1.voltage == 24 [V] }')} ${DULL} ${over('dull')}`, FREE, { ...BOTH, 'verify Boat::w': '`load.voltage`', 'check w': '`load.voltage`', ...ofIt('`dull.w.load.voltage`') }],
  ])('%s', async (_name, body, defs, want) => {
    expect(await missing(body, defs)).toEqual(want);
  }, 60_000);

  it.each<[string, string, string, Record<string, string>]>([
    ['a usage with that connection', `${joint('car')} ${joint('van', '', '14 [mm]')}`, NUTS, { 'verify Joint::w': '-', 'check w': '-' }],
    ['the usage', `${boat()} ${HOT} ${over('hot')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['one of two usages, and the other is named', `${boat()} ${DULL} ${HOT} ${over('hot')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a usage, at a port with another name', `${boat()} part hot : Boat { part :>> lamp { port plug :>> in1 { attribute :>> voltage = 24 [V]; } } } ${over('hot')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['another part that is the lamp', `${boat(`part spare :> lamp { ${IN24} }`)} part b : Boat; ${over('b')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['another port that is the port', `${boat('port plug : Socket :> lamp.in1 { attribute :>> voltage = 24 [V]; }')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a port it is bound to', `${boat(`${CMD} bind lamp.in1 = cmd;`)} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a reference to the port, which says so of it', `${boat('ref port plug : Socket = lamp.in1 { attribute :>> voltage = 24 [V]; }')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a usage, where the port is reached through a reference', `${boat('ref part near : Lamp = lamp;').replace('to lamp.in1', 'to near.in1')} ${DULL} ${HOT} ${over('hot')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['an assertion, where the port is reached through a reference', `${boat('ref part near : Lamp = lamp; assert constraint { lamp.in1.voltage == 24 [V] }').replace('to lamp.in1', 'to near.in1')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['the other port, where the interface asserts that the two are equal', `${boat().replace('part battery : Battery;', 'part battery : Battery { port :>> out1 { attribute :>> voltage = 12 [V]; } }')} ${DULL} ${over('dull')}`, ASSERTED, { 'check w': '-', 'verify Boat::k': '-', 'check Boat::k': '-', ...ofIt('-') }],
    ['the other port of a usage, where the interface asserts that the two are equal', `${boat()} ${DULL} ${over('dull')} part hot : Boat { part :>> battery { port :>> out1 { attribute :>> voltage = 12 [V]; } } }`, ASSERTED, { 'check w': '-', 'verify Boat::k': '-', 'check Boat::k': '-', ...ofIt('-') }],
    ['an assertion over another port that is the port', `${boat('port plug : Socket :> lamp.in1; assert constraint { plug.voltage == 24 [V] }')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a value it is bound to', `${boat('attribute u : ElectricPotentialValue = 24 [V]; bind lamp.in1.voltage = u;')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a value it is bound to, read at the port beside the end', `${boat('attribute u : ElectricPotentialValue = 24 [V]; bind lamp.in1.voltage = u;')} ${DULL} ${over('dull').replace('> 20 [V]', '> dull.lamp.in1.voltage')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['an assertion', `${boat('assert constraint { lamp.in1.voltage == 24 [V] }')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['an assertion over the end', `${boat('assert constraint { w.load.voltage == 24 [V] }')} ${DULL} ${over('dull')}`, FREE, { ...SUPPLY, ...ofIt('-') }],
    ['a value it is bound to in the lamp', `${boat()} ${DULL} ${over('dull')}`, inLamp('attribute u : ElectricPotentialValue = 24 [V]; bind in1.voltage = u;'), { ...SUPPLY, ...ofIt('-') }],
    ['an assertion in the lamp', `${boat()} ${DULL} ${over('dull')}`, inLamp('assert constraint { in1.voltage == 24 [V] }'), { ...SUPPLY, ...ofIt('-') }],
    // Five values, each asserted to be equal to every other: whether one of them is given is not followed to its end.
    ['who knows which of many equations', `${boat()} ${DULL} ${over('dull')}`, FREE.replace('attribute colour', `${NET.map((n) => `attribute ${n} : ElectricPotentialValue;`).join(' ')} ${NET.flatMap((n, i) => ['voltage', ...NET.slice(0, i)].map((o) => `assert constraint { ${n} == ${o} }`)).join(' ')} attribute colour`), { ...SUPPLY, 'verify Boat::w': '-', 'check w': '-', ...ofIt('-') }],
  ])('and not where it is given by %s', async (_name, body, defs, want) => {
    expect(await missing(body, defs)).toEqual(want);
  }, 60_000);
});
