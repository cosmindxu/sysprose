/**
 * Texts in which every name is said once, by one declaration, and is used in as many places of the notation as there are.
 * As no name has two bearers, a rename is right exactly when the text reads as if the word were replaced everywhere.
 */
export const EVERY_PLACE: Readonly<Record<string, string>> = {
  ends: `package Ends {
  port def Plug { attribute amps; item juice; }
  part def Engine { port outlet : Plug; }
  interface def Joint { end port first1 : Plug; end port second1 : Plug; }
  connection def Bond { end part left1 : Engine; end part right1 : Engine; }
  flow def Stream { end item origin1; end item goal1; }
  allocation def Mapping { end part logical1; end part physical1; }
  part front : Engine; part rear : Engine;
  part car { part inner : Engine; }
  connect front.outlet to rear.outlet;
  connect car.inner.outlet to rear.outlet;
  connection tie : Bond connect left1 ::> front to right1 ::> rear;
  interface seam : Joint connect first1 ::> front.outlet to second1 ::> rear.outlet;
  bind front.outlet.amps = rear.outlet.amps;
  flow front.outlet.juice to rear.outlet.juice;
  flow pour of Plug from front.outlet to rear.outlet;
  flow stream1 : Stream from front.outlet.juice to rear.outlet.juice;
  message note1 of Plug from front to rear;
  connect (front.outlet, rear.outlet, car.inner.outlet);
  allocate front.outlet to rear.outlet;
  allocation map1 : Mapping allocate logical1 ::> front to physical1 ::> rear;
  connection loose1 connect one1 ::> front to one2 ::> rear { flow one1.outlet.juice to one2.outlet.juice; }
  message bare1 of Plug to rear; flow more1 :>> pour from front.outlet to rear.outlet; allocation map2 [2] : Mapping :> map1 allocate front to rear;
  requirement cool1; satisfy cool1 by front::outlet;
  dependency rests from front, rear to car;
  alias Motor for Engine;
}`,
  paths: `package Paths {
  part def Wheel { attribute width : ScalarValues::Real default = 1.0; part hub1; }
  part def Chassis { part wheel1 : Wheel; ref part spare; }
  part def Sports :> Chassis { attribute :>> wheel1.width = 5.0; assert constraint narrow { wheel1.width <= 3 } }
  part def Longer specializes Chassis { part :>> wheel1; }
  part cart : Chassis { attribute :>> wheel1.width = 4.0; }
  part twin : Chassis; part some :> twin; part again ::> twin.wheel1;
  part several [*] :> twin.wheel1.hub1;
  attribute def Colour; attribute tint : Colour; part both : Wheel, Chassis;
  part named :>> twin; ref other references twin;
}`,
  metadata: `package Marks {
  metadata def Safety { attribute level1; ref text1; }
  metadata def <crit> Critical;
  part valve { @Safety { level1 = 3; } }
  part pipe { @Safety { :>> level1 = 3; } }
  #Safety part pump;
  #crit part boiler;
  metadata mark1 : Safety about valve, pipe;
  @Safety about pump { level1 = 4; }
  package Seen { public import Marks::**[@Safety]; }
  package Chosen { public import Marks::*; filter @Safety; }
  package Deeper { public import Marks::*; filter @Safety and Safety::level1 > 2; }
}`,
  views: `package Views {
  part plant;
  rendering asTable1; rendering def Drawn;
  view def Overview { render asTable1; }
  view shown : Overview { expose plant; render asTable1; }
  view drawn1 { render rendering own1 : Drawn; }
  concern cost1; 
  viewpoint owner1 { frame cost1; } viewpoint owner2 { frame concern cost2 : Costs1; } concern def Costs1;
  requirement keeps { frame cost1; }
  part def Person; 
  requirement wants { actor who1 : Person; stakeholder holder1 : Person; }
}`,
  requirements: `package Needs {
  part def Boat { attribute mass1; port hatch; constraint light { mass1 < 5 } }
  constraint def Limit { in most1; most1 < 9 }
  part ship : Boat;
  requirement def Floats { subject vessel : Boat; assume constraint calm { vessel.mass1 > 0 } require constraint small { vessel.mass1 < 3 } }
  requirement floats1 : Floats;
  requirement whole { require floats1; }
  satisfy floats1 by ship;
  satisfy requirement kept : Floats by ship;
  satisfy whole by ship.hatch;
  part yard { satisfy floats1 by ship; }
  assert constraint bound : Limit { in most1 = ship.mass1; }
  assert ship.light;
  assert not ship.light;
  verification def Test1 { subject vessel2 : Boat; objective goal2 { verify floats1; } }
  use case sail1 { subject vessel3 : Boat; include moor1; }
  use case moor1;
  analysis study1 { subject vessel4 : Boat; objective aim1 : Floats; return result1; }
}`,
  actions: `package Acts {
  item def Signal1 { attribute strength; } port def Gate { } attribute def Amount;
  action def Drive { in speed1; out range1; action start1; action stop1; first start1 then stop1; }
  part robot { port mouth : Gate; perform action drive1 : Drive; perform drive1.start1; attribute battery1 = 3; }
  action early : Drive; action late : Drive;
  action whole1 {
    in load1; attribute count1 = 0;
    action one : Drive { in speed1 = load1; } action two : Drive;
    first one.start1 then two.start1;
    then fork split1; then join meet1;
    succession order1 first one then two;
    if count1 > 1 { assign count1 := count1 + 1; } else { assign robot.battery1 := 2; }
    while count1 < 3 { action step1; } until count1 > 9;
    for each1 : Amount in load1 { action use1 { in x1 = each1; } }
    send new Signal1(strength = count1) via robot.mouth to late;
    action sender1 send new Signal1() to robot;
    accept got1 : Signal1 via robot.mouth;
    accept when count1 > 2; accept after count1;
    flow one.range1 to two.speed1;
    perform early; terminate one;
    first split1 if count1 > 2 then meet1;
  }
}`,
  states: `package Modes {
  item def Go1; action def Ring; attribute limit1 = 3; port def Way1;
  part lamp { port way1 : Way1; attribute heat1; exhibit modes1; }
  action ring1 : Ring; state def Phases { state cold; state hot; }
  state modes1 : Phases {
    entry ring1; do ring1; exit action quiet1; transition first start then idle1;
    state idle1 { entry; do ring1; } state busy1; state warm1 : Phases;
    transition begin1 first idle1 accept Go1 via lamp.way1 if lamp.heat1 < limit1 do ring1 then busy1;
    transition first busy1 accept sig1 : Go1 do send new Go1() to lamp then idle1;
    transition first busy1 accept when lamp.heat1 > limit1 then idle1;
    transition first busy1 accept after limit1 then warm1;
    transition first warm1.hot then idle1;
  }
}`,
  values: `package Sums {
  attribute def Size1 { attribute part1; } enum def Hue { enum red1; enum blue1; }
  calc def Twice { in given1; attribute half1 = given1 / 2; return doubled1 = given1 * 2; }
  part def Box { attribute side1 = 2; attribute area1 = side1 * side1; attribute hue1 : Hue = Hue::red1; part lids [side1]; }
  part crate : Box; part stack [3] : Box;
  attribute twice1 = Twice(crate.side1); attribute named1 = Twice(given1 = crate.side1);
  attribute total1 = sum(stack.side1); attribute picked = stack->select { in lid1 : Box; lid1.side1 > 1 };
  attribute sort1 = crate istype Box; attribute made1 = new Box(); attribute cond1 = if crate.side1 > 1 ? crate.area1 else 3;
  variation part def Choice1 { variant part small1; variant part big1; } part chosen1 : Choice1 = Choice1::small1;
  variation part kind1 : Box { variant crate; }
  attribute <mu> myUnit; attribute long1 = 3 [myUnit]; attribute long2 = 3 [mu];
  constraint def Fits { in left2; in right2; left2 <= right2 } assert constraint fits1 : Fits { in left2 = crate.side1; in right2 = 4; }
  individual part def Item1 :> Box; occurrence def Time1; part def Life { timeslice early1; snapshot now1; event Time1x; } occurrence Time1x : Time1;
}`,
  imports: `package Reach {
  package Store1 { part def Shelf { part board1; } package Inner1 { part def Peg; } }
  package Uses1 { private import Store1::*; part shelf1 : Shelf; private import Store1::Inner1::Peg; part peg1 : Peg; }
  package Far1 { part far1 : Store1::Shelf; part board2 :> far1.board1; part far2 : Store1::Inner1::Peg; }
  part <sn> longname1; part byshort :> sn; part bylong :> longname1; comment about longname1 /* x */ comment rem1 about sn, bylong /* y */
}`,
  counted: `package Counts {
  attribute many1 = 3; attribute few1 = 2; item def Load1; attribute def Cargo; attribute sent1 : Cargo;
  part def Rope { part strand1; } part knot1 : Rope; part knot2 : Rope;
  connection def Splice { end [0..many1] part tail1 : Rope; end [few1] part nose1 : Rope; }
  connect [many1] knot1 to [few1] knot2;
  message told1 of got2 : Load1[many1] from knot1 to knot2;
  flow heap1 of Load1[few1] from knot1 to knot2; message valued1 of Cargo = sent1 from knot1 to knot2;
  connection spliced1 : Splice connect tail1 ::> knot1 to nose1 ::> knot2 { flow tail1.strand1 to nose1.strand1; }
  action order2 { action early1; action later1; first [many1] early1 then [few1] later1; succession flow carry1 from early1 to later1; first early1; }
  flow again1 :>> heap1;
}`,
  unfound: `package Unfound {
  package Shop1 { part def Item1; part thing1; } part here1;
  part gone1 : Shop1::Nothing; part gone2 :> Shop1::nothing; part gone3 :>> Shop1::nothing; part gone4 ::> Shop1::nothing; part gone5 => Shop1::nothing;
  part gone6 : Shop1::Item1, Shop1::Nothing; alias gone7 for Shop1::nothing; satisfy Shop1::nothing by here1; satisfy Shop1::nothing by Shop1::none;
  connect Shop1::nothing to here1; connect here1 to Shop1::nothing; dependency from here1 to Shop1::thing1, gone1;
  item def Odd1 :> Shop1::Nothing; attribute gone8 : Shop1::Nothing;
}`,
  statements: `package Stated {
  part def Upper; part def Lower; part big2 : Upper; part small2 : Upper; requirement need1; requirement need2;
  subtype Lower specializes Upper; subset small2 subsets big2;
  refine need1 by big2; trace need1 to big2; derive need2 from need1; verify need1 by big2;
  connection def Pair { end part lead1 : Upper crosses follow1.mate1; end part follow1 : Holder1; } 
  part def Holder1 { part mate1; }
}`,
  conditions: `package Conds {
  attribute gauge1 = 1; action def Beep { in loud1; } item def Msg1 { attribute urgent1; }
  action choose1 { action left3; action right3; if gauge1 > 1 { action in1; } else { action in2; } if gauge1 > 2 left3; else right3; decide pick1; if gauge1 > 3 then right3; }
  state swap1 { state from1; state to1; transition first from1 accept msg1 : Msg1 if msg1.urgent1 > gauge1 do action beep1 : Beep { in loud1 = msg1.urgent1; } then to1;
    transition first to1 do action beep2 : Beep then from1; }
  action wait1 { accept msg2 : Msg1; assign gauge1 := msg2.urgent1; accept Msg1; action wait2 accept msg3 : Msg1; assign gauge1 := wait2.msg3.urgent1; action wait3 accept Msg1; action put1 assign gauge1 := 3; action put2 send new Msg1(urgent1 = 2) to wait1; } state def Halted { state rest1; } 
}`,
};
