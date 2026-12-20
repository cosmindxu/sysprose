// IF: a flow definition and a flow usage typed by it, whose payload is not the definition's.
package ProbeIfFlowDef {
    item def Water; item def Oil;
    part def Tank { out item w : Water; }
    part def Pump { in item o : Oil; }
    flow def Pipe { item f : Water; }
    flow def NoEnds;
    flow def OneEnd { end a : Tank; }
    flow def ThreeEnds { end a : Tank; end b : Pump; end c : Tank; }
    part def Sys {
        part t : Tank; part p : Pump;
        flow pipe : Pipe from t.w to p.o;
        flow noEnds : NoEnds from t.w to p.o;
        flow oneEnd : OneEnd from t.w to p.o;
        flow threeEnds : ThreeEnds from t.w to p.o;
    }
}
