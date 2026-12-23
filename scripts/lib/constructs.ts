/**
 * The constructs of the four areas, each as a minimal pair for `scripts/construct-audit.ts`: the same small model with the
 * construct and without it, or with it and written plainly. `why` is on a row whose construct may change nothing: it says
 * the same as the plain form, or states what this tool holds already.
 */
export interface Construct {
  readonly area: 'variability' | 'interfaces' | 'blocks' | 'states';
  readonly name: string;
  readonly with: string;
  readonly without: string;
  readonly why?: string;
}

type Row = readonly [name: string, withIt: string, without: string, why?: string];
const rows = (area: Construct['area'], base: (body: string) => string, list: readonly Row[]): Construct[] =>
  list.map(([name, w, o, why]) => ({ area, name, with: base(w), without: base(o), ...(why === undefined ? {} : { why }) }));

/** A machine `M` over two events, with states a, b and c. */
const machine = (body: string): string =>
  `item def E; item def F; port def EP { in item e : E; } attribute def V; action def Act; part def Host { attribute n : ScalarValues::Integer = 0; attribute on : ScalarValues::Boolean = true; port p : EP; action act { assign n := 5; } state M { ${body} } }`;
const PLAIN = 'first start then a; state a; state b; state c; transition t first a accept E then b;';

const STATES: readonly Row[] = [
  ['start by `first start then`', 'first start then b; state a; state b; state c; transition t first a accept E then b;', PLAIN],
  ['start by `entry; then`', 'entry; then b; state a; state b; state c; transition t first a accept E then b;', PLAIN],
  ['start by a transition from the entry action', 'entry action initial; transition initial then b; state a; state b; state c; transition t first a accept E then b;', PLAIN],
  ['conditional start', 'entry; if n > 0 then b; state a; state b; state c; transition t first a accept E then b;', PLAIN],
  ['trigger', PLAIN, PLAIN.replace('accept E ', '')],
  ['trigger with a payload name', PLAIN.replace('accept E', 'accept e : E'), PLAIN, 'names what is received; the event is the same'],
  ['trigger through a port', PLAIN.replace('accept E', 'accept E via p'), PLAIN, 'a machine walked alone is offered every event at every port; the interface checks read which port'],
  ['guard', PLAIN.replace('accept E', 'accept E if n > 0'), PLAIN],
  ['effect by reference', PLAIN.replace('accept E', 'accept E do act') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['effect that assigns', PLAIN.replace('accept E', 'accept E do assign n := 5') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['effect that sends', PLAIN.replace('accept E', 'accept E do send new F() via p'), PLAIN],
  ['time trigger', PLAIN.replace('accept E', 'accept after 5 [SI::s]'), PLAIN],
  ['absolute time trigger', PLAIN.replace('accept E', 'accept at 5 [SI::s]'), PLAIN],
  ['change trigger', PLAIN.replace('accept E', 'accept when on'), PLAIN],
  ['target transition shorthand', 'first start then a; state a; accept E then b; state b; state c;', 'first start then a; state a; state b; state c;'],
  ['transition to `done`', PLAIN + ' transition u first b accept F then done;', PLAIN],
  ['self transition', PLAIN + ' transition u first b accept F then b;', PLAIN],
  ['composite state', PLAIN.replace('state b;', 'state b { first start then x; state x; state y; transition first x accept F then y; }'), PLAIN],
  ['parallel state', PLAIN.replace('state b;', 'state b parallel { state x; state y; }'), PLAIN.replace('state b;', 'state b { state x; state y; }')],
  ['transition into a nested state', PLAIN.replace('state b;', 'state b { first start then x; state x; state y; }').replace('then b;', 'then b.y;'), PLAIN.replace('state b;', 'state b { first start then x; state x; state y; }')],
  ['entry action', PLAIN.replace('state b;', 'state b { entry action { assign n := 5; } }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['do action', PLAIN.replace('state b;', 'state b { do action { assign n := 5; } }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['exit action', PLAIN.replace('state a;', 'state a { exit action { assign n := 5; } }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['entry by reference', PLAIN.replace('state b;', 'state b { entry act; }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['state definition and usage', PLAIN.replace('state b;', 'state b : BD;') + ' state def BD { first start then x; state x; }', PLAIN + ' state def BD { first start then x; state x; }'],
  ['redefined transition', PLAIN + ' transition :>> t first a accept F then c;', PLAIN],
  ['two transitions on one event', PLAIN + ' transition u first a accept E then c;', PLAIN],
  ['bare `then` after a state', PLAIN.replace('state c;', 'state c; then a;'), PLAIN],
  ['`succession flow` in a state', PLAIN + ' succession flow a.x to b.y;', PLAIN],
  ['constraint in a state', PLAIN.replace('state b;', 'state b { assert constraint { n > 3 } }'), PLAIN],
  ['multiplicity on a state', PLAIN.replace('state b;', 'state b [2];'), PLAIN],
  ['`abstract state`', PLAIN.replace('state b;', 'abstract state b;'), PLAIN],
  ['`individual state`', PLAIN.replace('state b;', 'individual state b;'), PLAIN],
  ['`ref state`', PLAIN.replace('state b;', 'ref state b;'), PLAIN],
  ['user-defined keyword on a state', PLAIN.replace('state b;', '#V state b;'), PLAIN, 'a tag for readers and other tools (§7.27.4); it constrains nothing'],
  ['subsetting state', PLAIN.replace('state c;', 'state c :> b;'), PLAIN],
  ['transition body', PLAIN.replace('then b;', 'then b { assert constraint { n > 3 } }'), PLAIN],
  ['`else` in a state', PLAIN + ' else c;', PLAIN],
];

/** Two parts joined by an interface over ports. */
const ports = (body: string): string => `item def I; item def J; ${body}`;
const PO = 'port def P { out item i : I; } part def A { port p : P; } part def B { port q : ~P; } part a : A; part b : B; interface l connect a.p to b.q;';
const INTERFACES: readonly Row[] = [
  ['conjugation `~`', PO, PO.replace('~P', 'P')],
  ['direction of a feature', PO.replace('~P', 'P'), PO.replace('~P', 'P').replace('out item', 'inout item')],
  ['direction of a port', PO.replace('port p : P', 'in port p : P'), PO],
  ['item type', PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : J; } part def B { port q : P2; }'), PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : I; } part def B { port q : P2; }')],
  ['feature multiplicity', PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : I [3]; } part def B { port q : P2; }'), PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : I; } part def B { port q : P2; }')],
  ['nested port', PO.replace('out item i : I;', 'out item i : I; port sub { out item j : J; }'), PO],
  ['port feature that is not directed', PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : I; attribute v : ScalarValues::Real; } part def B { port q : P2; }'), PO.replace('part def B { port q : ~P; }', 'port def P2 { in item i : I; } part def B { port q : P2; }')],
  ['interface definition', PO.replace('interface l connect', 'interface def L { end x : P; end y : P; } interface l : L connect'), PO.replace('interface l connect', 'interface def L { end x : P; end y : ~P; } interface l : L connect')],
  ['interface by its named ends', PO.replace('interface l connect a.p to b.q', 'interface def L { end x : P; end y : ~P; } interface l : L connect x ::> a.p to y ::> b.q'), PO.replace('interface l connect a.p to b.q', 'interface def L { end x : P; end y : ~P; } interface l : L connect y ::> a.p to x ::> b.q')],
  ['end multiplicity', PO.replace('connect a.p', 'connect [2..5] a.p'), PO],
  ['flow in an interface definition', PO.replace('interface l connect', 'interface def L { end x : P; end y : ~P; flow x.i to y.i; } interface l : L connect'), PO.replace('interface l connect', 'interface def L { end x : P; end y : ~P; flow y.i to x.i; } interface l : L connect')],
  ['flow', PO + ' flow of I from a.p.i to b.q.i;', PO],
  ['flow the wrong way', PO + ' flow from b.q.i to a.p.i;', PO + ' flow from a.p.i to b.q.i;'],
  ['flow payload', PO + ' flow of J from a.p.i to b.q.i;', PO + ' flow of I from a.p.i to b.q.i;'],
  ['flow definition', PO + ' flow def FD { end s : B; end t : A; } flow g : FD from a.p.i to b.q.i;', PO + ' flow def FD { end s : A; end t : B; } flow g : FD from a.p.i to b.q.i;'],
  ['succession flow between parts', PO + ' succession flow from a.p.i to b.q.i;', PO + ' flow from a.p.i to b.q.i;'],
  ['message', PO + ' message of I from a.p to b.q;', PO],
  ['message without ends', PO + ' message m of I;', PO],
  ['binding of ports', PO + ' part def C { port r : P; part inner : A; bind r = inner.p; }', PO + ' part def C { port r : P; part inner : A; }'],
  ['port left unconnected', PO.replace('interface l connect a.p to b.q;', ''), PO],
  ['port specialisation', PO.replace('part def A { port p : P; }', 'port def PS :> P { out item extra : J; } part def A { port p : PS; }'), PO],
  ['port redefinition', PO + ' part def A2 :> A { port :>> p { out item k : J; } } part a2 : A2; interface connect a2.p to b.q;', PO + ' part def A2 :> A; part a2 : A2; interface connect a2.p to b.q;'],
  ['allocation of a flow', PO + ' action f { out item o : I; } action g { in item o : I; } allocate f to b; allocate g to a; flow w from f.o to g.o; allocate w to l;', PO + ' action f { out item o : I; } action g { in item o : I; } allocate f to a; allocate g to b; flow w from f.o to g.o; allocate w to l;'],
  ['`ref port`', PO.replace('port p : P', 'ref port p : P'), PO, 'a port of a part is referential already (validatePortUsageIsReference)'],
  ['`abstract interface`', PO.replace('interface l', 'abstract interface l'), PO],
  ['event occurrence', PO + ' part c { event occurrence ev; }', PO + ' part c { occurrence ev; }'],
];

const BLOCKS: readonly Row[] = [
  ['specialisation', 'part def S { attribute m : ScalarValues::Real = 5.0; } part def A :> S; requirement r { subject a : A; require constraint { a.m > 3.0 } }', 'part def S { attribute m : ScalarValues::Real = 5.0; } part def A; requirement r { subject a : A; require constraint { a.m > 3.0 } }'],
  ['disjointness', 'part def S; part def T; part def D :> S, T; disjoint S from T;', 'part def S; part def T; part def D :> S, T;'],
  ['abstract definition', 'abstract part def A; part a : A;', 'part def A; part a : A;', 'its instances are those of its specialisations; a usage of it is legal (§7.6.2), and no check here makes an instance'],
  ['abstract usage', 'part def A; abstract part a : A;', 'part def A; part a : A;'],
  ['redefinition of a value', 'part def A { attribute m : ScalarValues::Real = 1.0; } part a : A { attribute :>> m = 5.0; } requirement r { subject x = a; require constraint { x.m > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 1.0; } part a : A; requirement r { subject x = a; require constraint { x.m > 3.0 } }'],
  ['default value', 'part def A { attribute m : ScalarValues::Real default 1.0; } part a : A { attribute :>> m = 5.0; }', 'part def A { attribute m : ScalarValues::Real = 1.0; } part a : A { attribute :>> m = 5.0; }'],
  ['initial value', 'part def A { attribute m : ScalarValues::Real := 1.0; } requirement r { subject a : A; require constraint { a.m > 0.0 } }', 'part def A { attribute m : ScalarValues::Real = 1.0; } requirement r { subject a : A; require constraint { a.m > 0.0 } }'],
  ['subsetting', 'part def A; part v { part xs : A [2]; part y : A [5] :> xs; }', 'part def A; part v { part xs : A [2]; part y : A [5]; }'],
  ['reference subsetting', 'part def A; part a : A [1]; part v { part y : A [3] ::> a; }', 'part def A; part a : A [1]; part v { part y : A [3]; }'],
  ['multiplicity', 'part def A; part def B { part a : A [0..1]; } part b : B { part :>> a [3]; }', 'part def A; part def B { part a : A [0..5]; } part b : B { part :>> a [3]; }'],
  ['multiplicity by a name', 'part def A; attribute n : ScalarValues::Integer = 2; part a : A [n];', 'part def A; attribute n : ScalarValues::Integer = 2; part a : A;'],
  ['`ordered`', 'part def A; part a : A [2] ordered;', 'part def A; part a : A [2];'],
  ['`nonunique`', 'part def A; part a : A [2] nonunique;', 'part def A; part a : A [2];'],
  ['`ref part`', 'part def A; part def P { ref part a : A; }', 'part def A; part def P { part a : A; }', 'read where composition matters: in an attribute or a port (`referential-features`); no check follows a part to the end of its whole'],
  ['composite in an attribute definition', 'part def A; attribute def D { part a : A; }', 'part def A; attribute def D { ref part a : A; }'],
  ['`derived`', 'part def A { derived attribute m : ScalarValues::Real; }', 'part def A { attribute m : ScalarValues::Real; }'],
  ['`constant`', 'part def A { constant attribute m : ScalarValues::Real = 1.0; }', 'part def A { attribute m : ScalarValues::Real = 1.0; }'],
  ['`readonly`-like `var`', 'part def A { var attribute m : ScalarValues::Real; }', 'part def A { attribute m : ScalarValues::Real; }'],
  ['directed feature of a part', 'part def A { in attribute m : ScalarValues::Real; } part a : A; part b : A; flow from a.m to b.m;', 'part def A { attribute m : ScalarValues::Real; } part a : A; part b : A; flow from a.m to b.m;'],
  ['connection', 'part def A; part a : A; part b : A; connect a to b;', 'part def A; part a : A; part b : A;'],
  ['connection definition', 'part def A; part def B; connection def L { end x : B; end y : A; } part a : A; part b : B; connection : L connect a to b;', 'part def A; part def B; connection def L { end x : A; end y : B; } part a : A; part b : B; connection : L connect a to b;'],
  ['connection of three ends', 'part def A; connection def L { end x : A; end y : A; } part a : A; part b : A; part c : A; connection l : L connect (a, b, c);', 'part def A; connection def L { end x : A; end y : A; } part a : A; part b : A; part c : A; connection l : L connect (a, b);'],
  ['cross multiplicity of an end', 'part def A; connection def L { end [2..3] part x : A; end [1] part y : A; } part def S { part a : A; part b : A; connection : L connect a to b; }', 'part def A; connection def L { end [0..1] part x : A; end [1] part y : A; } part def S { part a : A; part b : A; connection : L connect a to b; }'],
  ['`crosses`', 'part def H { part d : D; } part def D { part h : H; } connection def L { end part x : H crosses x.d; end part y : D crosses x.d; }', 'part def H { part d : D; } part def D { part h : H; } connection def L { end part x : H crosses y.h; end part y : D crosses x.d; }'],
  ['binding', 'part def A { attribute m : ScalarValues::Real = 5.0; attribute k : ScalarValues::Real; bind k = m; } requirement r { subject a : A; require constraint { a.k > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 5.0; attribute k : ScalarValues::Real; } requirement r { subject a : A; require constraint { a.k > 3.0 } }'],
  ['item in a part', 'item def I; part def A { item i : I [0..1] ; } part a : A { item :>> i [2]; }', 'item def I; part def A { item i : I [0..3] ; } part a : A { item :>> i [2]; }'],
  ['individual definition', 'individual part def I; part a : I [2];', 'part def I; part a : I [2];'],
  ['time slice', 'part def A; part def O { timeslice part s : A; } timeslice part t : A;', 'part def A; part def O { timeslice part s : A; } part t : A;'],
  ['snapshot', 'part def A; snapshot part t : A;', 'part def A; part t : A;'],
  ['enumeration', 'enum def E { enum x; enum y; } part def A { attribute e : E = E::x; } requirement r { subject a : A; require constraint { a.e == E::y } }', 'enum def E { enum x; enum y; } part def A { attribute e : E = E::y; } requirement r { subject a : A; require constraint { a.e == E::y } }', 'a comparison with an enumerated value is undecided, with its reason, whatever the value'],
  ['unit', 'part def A { attribute m : ISQ::MassValue = 5.0 [SI::kg]; } requirement r { subject a : A; require constraint { a.m > 3.0 [SI::kg] } }', 'part def A { attribute m : ISQ::MassValue = 5.0 [SI::g]; } requirement r { subject a : A; require constraint { a.m > 3.0 [SI::kg] } }'],
  ['asserted constraint', 'part def A { attribute m : ScalarValues::Real = 1.0; assert constraint { m > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 1.0; }'],
  ['`assert not`', 'part def A { attribute m : ScalarValues::Real = 5.0; assert not constraint { m > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 5.0; assert constraint { m > 3.0 } }'],
  ['plain constraint', 'part def A { attribute m : ScalarValues::Real = 1.0; constraint { m > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 1.0; }'],
  ['dependency', 'part def A; part def B; dependency from A to B;', 'part def A; part def B;', 'it says that a change of one may matter to the other (§7.3), for `where-used`; it constrains nothing'],
  ['allocation', 'part def A; part a : A; part b : A; allocate a to b;', 'part def A; part a : A; part b : A;'],
  ['private member', 'package Q { private part def A; } part a : Q::A;', 'package Q { part def A; } part a : Q::A;'],
  ['extent as a value', 'part def A; part a : A; ref part v : A [0..*] = all a;', 'part def A; part a : A; ref part v : A [0..*];'],
  ['user-defined keyword', 'metadata def k; part def A; #k part a : A;', 'metadata def k; part def A; part a : A;', 'a tag for readers and other tools (§7.27.4); it constrains nothing'],
  ['`perform` in a part', 'action def F { out item o; in item i; } item def I; part p { perform f; } part q { perform g; } part r; connect p to q; connection l connect p to r; action f : F; action g : F; flow w from f.o to g.i; allocate w to l;', 'action def F { out item o; in item i; } item def I; part p; part q; part r; connect p to q; connection l connect p to r; action f : F; action g : F; flow w from f.o to g.i; allocate w to l;'],
  ['action order in a part', 'part p { action f { action x; action y; first x then y; } }', 'part p { action f { action x; action y; first y then x; } }'],
];

const VB = 'part def E { attribute m : ScalarValues::Real; } part def E4 :> E { attribute :>> m = 4.0; } part def E6 :> E { attribute :>> m = 6.0; } ';
const FAM = VB + 'part def Car { variation part eng : E { variant part four : E4; variant part six : E6; } } ';
const VARIABILITY: readonly Row[] = [
  ['variation usage', FAM, VB + 'part def Car { part eng : E; }'],
  ['a third variant', FAM.replace('variant part six : E6;', 'variant part six : E6; variant part none : E;'), FAM],
  ['variation definition', VB + 'variation part def EC :> E { variant part four : E4; variant part six : E6; } part def Car { part eng : EC; }', VB + 'part def EC :> E { part four : E4; part six : E6; } part def Car { part eng : EC; }'],
  ['variant outside a variation', VB + 'part def Car { variant part four : E4; }', VB + 'part def Car { part four : E4; }'],
  ['variant by reference', VB + 'part four : E4; part six : E6; part def Car { variation part eng : E { variant four; variant six; } }', VB + 'part four : E4; part six : E6; part def Car { variation part eng : E { variant four; } }'],
  ['choice of a variant', FAM + 'part c : Car { part :>> eng = eng::six; }', FAM + 'part c : Car;'],
  ['constraint between choices', FAM.replace('part def Car {', 'part def Car { variation part gear : E { variant part manual : E4; variant part auto : E6; } assert constraint { not (eng == eng::four and gear == gear::auto) }'), FAM.replace('part def Car {', 'part def Car { variation part gear : E { variant part manual : E4; variant part auto : E6; }')],
  ['nested variation', FAM.replace('variant part six : E6;', 'variant part six : E6 { variation part turbo : E { variant part big : E4; variant part small : E6; } }'), FAM],
  ['optional variation', FAM.replace('variation part eng : E {', 'variation part eng : E [0..1] {'), FAM],
  ['several of a variation', FAM.replace('variation part eng : E {', 'variation part eng : E [2] {'), FAM],
  ['variation attribute', 'part def Car { variation attribute seats : ScalarValues::Integer { variant attribute two = 2; variant attribute five = 5; } }', 'part def Car { attribute seats : ScalarValues::Integer; }'],
  ['variation port', 'port def P; part def Car { variation port p : P { variant port x : P; variant port y : P; } }', 'port def P; part def Car { port p : P; }'],
  ['variation interface', 'port def P; part def A { port p : P; } part s { part a : A; part b : A; part c : A; variation interface l { variant interface x connect a.p to b.p; variant interface y connect a.p to c.p; } }', 'port def P; part def A { port p : P; } part s { part a : A; part b : A; part c : A; interface l connect a.p to b.p; }'],
  ['variation action', 'action def F; part def Car { variation action drive : F { variant action eco : F; variant action sport : F; } }', 'action def F; part def Car { action drive : F; }'],
  ['variation state', 'state def S; part def Car { variation state mode : S { variant state eco : S; variant state sport : S; } }', 'state def S; part def Car { state mode : S; }'],
  ['variation requirement', 'requirement def R; variation requirement range : R { variant requirement short : R; variant requirement long : R; }', 'requirement def R; requirement range : R;'],
  ['variant with a value that breaks a requirement', FAM + 'requirement r { subject c : Car; require constraint { c.eng.m < 5.0 } } part c : Car; satisfy r by c;', FAM + 'requirement r { subject c : Car; require constraint { c.eng.m < 9.0 } } part c : Car; satisfy r by c;'],
  ['`abstract variation`', FAM.replace('variation part eng', 'abstract variation part eng'), FAM],
  ['member of a variation that is not a variant', FAM.replace('variant part six : E6;', 'variant part six : E6; part spare : E;'), FAM],
  ['specialised variation', FAM + 'part def Sport :> Car { variation part :>> eng { variant part eight : E6; } }', FAM + 'part def Sport :> Car;'],
];


/** An action `M` over steps a and b, run by the action runner. */
const action = (body: string): string =>
  `item def I; port def P { in item i : I; } action def F; part def Host { port p : P; action M { attribute n : ScalarValues::Integer = 0; attribute on : ScalarValues::Boolean = true; ${body} } }`;
const AB = 'action a; action b; first start then a; first a then b;';
const ACTIONS: readonly Row[] = [
  ['succession `first then`', 'action a; action b; first b then a;', 'action a; action b; first a then b;'],
  ['`succession` with its word and a name', 'action a; action b; succession s first b then a;', 'action a; action b; succession s first a then b;'],
  ['`first` alone', 'action a; action b; first b; then a;', 'action a; action b; first a then b;'],
  ['`then` before an action', 'action a; then action b;', 'action a; action b;'],
  ['`merge`', 'action a; merge m; action b; first a then m; first m then b;', 'action a; action b; first a then b;'],
  ['`fork` and `join`', 'action a; fork f; action b; action c; join j; first a then f; first f then b; first f then c; first b then j; first c then j;', 'action a; action b; action c; first a then b; first b then c;'],
  ['`decide` with `if` and `else`', 'action a; decide d; if n > 3 then b; else c; action b; action c; first a then d;', 'action a; decide d; if n > 3 then c; else b; action b; action c; first a then d;'],
  ['`if` action', 'if on { assign n := 5; }', 'if not on { assign n := 5; }'],
  ['`if` action with `else`', 'if not on { assign n := 5; } else { assign n := 7; }', 'if not on { assign n := 5; }'],
  ['`while` and `until`', 'while n < 3 { assign n := n + 1; } until n > 1;', 'while n < 3 { assign n := n + 1; }'],
  ['`loop`', 'loop { assign n := n + 1; } until n > 4;', 'action a;'],
  ['`for`', 'for i : ScalarValues::Integer in (1, 2, 3) { assign n := n + i; }', 'for i : ScalarValues::Integer in (1, 2) { assign n := n + i; }'],
  ['`assign`', 'assign n := 5;', 'assign n := 6;'],
  ['`send` with `via` and `to`', 'item v : I; send v via p to b; action b;', 'item v : I; action b;'],
  ['`accept` with `via`', 'accept v : I via p; action b;', 'action b;'],
  ['`decide`', 'action a; decide d; action b; action c; first a then d; first d then b; first d then c;', 'action a; fork d; action b; action c; first a then d; first d then b; first d then c;'],
  ['`while`', 'while n < 3 { assign n := n + 1; }', 'assign n := 1;'],
  ['`for` alone', 'for i : ScalarValues::Integer in (1, 2, 3) { assign n := n + i; }', 'assign n := 1;'],
  ['`accept after`', 'accept after 5 [SI::s]; action b;', 'action b;'],
  ['`accept when`', 'accept when on; action b;', 'action b;'],
  ['`terminate`', AB + ' terminate a;', AB],
  ['`perform`', 'action a; perform Host2::go; first a then b; action b;', 'action a; first a then b; action b;'],
  ['`perform action` declared', 'perform action q : F; action b; first b then q;', 'action b; action q; first b then q;'],
  ['`in` and `out` parameters', 'action a { out item x : I; } action b { in item y : I; } flow a.x to b.y;', 'action a { out item x : I; } action b { out item y : I; } flow a.x to b.y;'],
  ['`inout` parameter', 'action a { inout item x : I; } action b { in item y : I; } flow a.x to b.y;', 'action a { in item x : I; } action b { in item y : I; } flow a.x to b.y;'],
  ['`succession flow`', 'action b { in item y : I; } action a { out item x : I; } succession flow a.x to b.y;', 'action b { in item y : I; } action a { out item x : I; } flow a.x to b.y;'],
  ['action definition by its body', 'action a : G2; first start then a; action def G2 { action x; action y; first x then y; }', 'action a; first start then a; action def G2 { action x; action y; first x then y; }'],
];

/** The words the standard gives beside a sign, and the forms of occurrences, allocations and references. */
const WORDS: readonly Row[] = [
  ['`specializes`', 'part def S { port p; } part def A specializes S { port :>> p [0..1]; } part a : A;', 'part def S { port p; } part def A { port p [0..1]; } part a : A;'],
  ['`defined by`', 'part def A; part a defined by A; part b : A; part v { part x : A [1]; part y [3] :> x; }', 'part def A; part a defined by A; part b : A; part v { part x : A [1]; part y [1] :> x; }'],
  ['`subsets`', 'part def A; part v { part xs : A [2]; part y : A [5] subsets xs; }', 'part def A; part v { part xs : A [2]; part y : A [5]; }'],
  ['`redefines`', 'part def A; part def B { part a : A [0..1]; } part b : B { part redefines a [3]; }', 'part def A; part def B { part a : A [0..1]; } part b : B;'],
  ['`references`', 'part def A; part a : A [1]; part v { part y : A [3] references a; }', 'part def A; part a : A [1]; part v { part y : A [3]; }'],
  ['`crosses` by its sign', 'part def H { part d : D; } part def D { part h : H; } connection def L { end part x : H => x.d; end part y : D => x.d; }', 'part def H { part d : D; } part def D { part h : H; } connection def L { end part x : H => y.h; end part y : D => x.d; }'],
  ['a feature with no kind', 'part def A; part def P { a : A [0..1]; } part p : P { :>> a [3]; }', 'part def A; part def P { a : A [0..5]; } part p : P { :>> a [3]; }'],
  ['`ref`', 'part def A; attribute def D { part a : A; }', 'part def A; attribute def D { ref a : A; }'],
  ['occurrence definition and usage', 'occurrence def O; part def A; occurrence o : A [2..1];', 'occurrence def O; part def A; occurrence o : A;'],
  ['individual usage', 'individual part def I; part def A; individual x : A;', 'individual part def I; part def A; individual x : I;'],
  ['`event`', 'part def A; part a : A { event occurrence e; }', 'part def A; part a : A { occurrence e; }'],
  ['`occurrence`', 'part def A; attribute def D { occurrence o; }', 'part def A; attribute def D { ref o; }'],
  ['`connection`', 'part def A; part a : A; part b : A; part c : A; connection k connect a to b;', 'part def A; part a : A; part b : A; part c : A;'],
  ['`end`', 'part def A; connection def L { end part x : A; end part y : A; }', 'part def A; connection def L { end part x : A; part y : A; }'],
  ['`enum`', 'enum def E { enum a; enum b; }', 'enum def E { enum a; attribute b; }'],
  ['`event` of an occurrence', 'part def A; part a : A { occurrence o; event o; }', 'part def A; part a : A { occurrence o; }'],
  ['item definition', 'item def I; item def J; part def A { out item x : I; } part def B { in item y : J; } part a : A; part b : B; flow of J from a.x to b.y;', 'item def I; item def J; part def A { out item x : J; } part def B { in item y : J; } part a : A; part b : B; flow of J from a.x to b.y;'],
  ['`binding` with its word', 'part def A { attribute m : ScalarValues::Real = 5.0; attribute k : ScalarValues::Real; binding k = m; } requirement r { subject a : A; require constraint { a.k > 3.0 } }', 'part def A { attribute m : ScalarValues::Real = 5.0; attribute k : ScalarValues::Real; } requirement r { subject a : A; require constraint { a.k > 3.0 } }'],
  ['allocation definition', 'allocation def L; part def A; part a : A; part b : A;', 'part def A; part a : A; part b : A;'],
  ['`allocation … allocate`', 'part def A; part a : A; part b : A; allocation l allocate a to b;', 'part def A; part a : A; part b : A;'],
  ['`default =`', 'part def A { attribute m : ScalarValues::Real default = 1.0; } part a : A { attribute :>> m = 5.0; }', 'part def A { attribute m : ScalarValues::Real = 1.0; } part a : A { attribute :>> m = 5.0; }'],
  ['`enum` value with a value', 'attribute def L :> ScalarValues::Real; enum def E :> L { enum a = 1.0; enum b = "x"; }', 'attribute def L :> ScalarValues::Real; enum def E :> L { enum a = 1.0; enum b = 2.0; }'],
  ['interface end with no kind', 'port def P { out item i; } interface def L { end x : P; end y : P; } part def A { port p : P; } part a : A; part b : A; interface : L connect a.p to b.p;', 'port def P { out item i; } interface def L { end x : P; end y : ~P; } part def A { port p : P; } part a : A; part b : A; interface : L connect a.p to b.p;'],
  ['interface of three ends', 'port def P; part def A { port p : P; } part a : A; part b : A; part c : A; interface connect (a.p, b.p, c);', 'port def P; part def A { port p : P; } part a : A; part b : A; part c : A; interface connect (a.p, b.p, c.p);'],
  ['message between events', 'item def I; part a { event occurrence s; } part b { event occurrence t; } message of I from a.s to b.t;', 'item def I; part a { event occurrence s; } part b { event occurrence t; }'],
];

const STATE_FORMS: readonly Row[] = [
  ['effect with a body', PLAIN.replace('accept E', 'accept E do action { assign n := 5; }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['effect that accepts', PLAIN.replace('accept E', 'accept E do accept F'), PLAIN],
  ['entry that sends', PLAIN.replace('state b;', 'state b { entry send new F() via p; }'), PLAIN],
  ['entry that accepts', PLAIN.replace('state b;', 'state b { entry accept F; }'), PLAIN],
  ['entry that assigns', PLAIN.replace('state b;', 'state b { entry assign n := 5; }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['do by reference', PLAIN.replace('state b;', 'state b { do act; }') + ' transition u first b if n > 3 then c;', PLAIN + ' transition u first b if n > 3 then c;'],
  ['`transition` with no source', 'first start then a; state a; transition accept E then b; state b; state c;', 'first start then a; state a; state b; state c;'],
  ['transition without its word `first`', PLAIN.replace('transition t first a', 'transition a'), PLAIN.replace('transition t first a', 'transition b')],
  ['guarded target transition', 'first start then a; state a; if n < 3 then b; state b; state c;', 'first start then a; state a; state b; state c;'],
  ['parallel state definition', PLAIN + ' } state def PD parallel { state x { first start then x1; state x1; state x2; transition first x1 accept E then x2; } state y; } part z {', PLAIN + ' } state def PD { state x { first start then x1; state x1; state x2; transition first x1 accept E then x2; } state y; } part z {'],
  ['state of a definition with transitions', PLAIN.replace('state b;', 'state b : TD;') + ' state def TD { first start then x; state x; state y; transition first x accept E then y; }', PLAIN + ' state def TD { first start then x; state x; state y; transition first x accept E then y; }'],
  ['state of a definition with an entry action', PLAIN.replace('state b;', 'state b : ED;') + ' state def ED { entry assign n := 5; }', PLAIN + ' state def ED { entry assign n := 5; }'],
  ['state of a definition with states alone', PLAIN.replace('state b;', 'state b : SD;') + ' state def SD { state x; state y; }', PLAIN + ' state def SD { state x; state y; }'],
  ['exhibited state', PLAIN + ' } state def XD { state x; } part q { exhibit state xs : XD;', PLAIN + ' } state def XD { state x; } part q {', 'it says which part performs a machine; the machine is walked as itself, and the interface checks read the part'],
  ['exhibited state by reference', PLAIN + ' } state def XD { state x; } state xs : XD; part q { exhibit xs;', PLAIN + ' } state def XD { state x; } state xs : XD; part q {', 'as an exhibited state by its definition'],
];

export const CONSTRUCTS: readonly Construct[] = [
  ...rows('states', machine, STATES),
  ...rows('states', machine, STATE_FORMS),
  ...rows('interfaces', ports, INTERFACES),
  ...rows('blocks', (b) => b, BLOCKS),
  ...rows('blocks', (b) => b, WORDS),
  ...rows('blocks', action, ACTIONS),
  ...rows('variability', (b) => b, VARIABILITY),
];
