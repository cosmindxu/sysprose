// IF: flow definitions — end count (§7.16.2: a non-abstract flow definition has exactly two ends, none has more than
// two), a usage relating occurrences of the wrong end types, and a payload the definition constrains.
package ProbeIfFlowDef {
    item def Water; item def Oil;
    part def Tank { out item w : Water; }
    part def Pump { in item o : Oil; in item w : Water; }
    flow def NoEnds;
    flow def OneEnd { end a : Tank; }
    flow def ThreeEnds { end a : Tank; end b : Pump; end c : Tank; }
    abstract flow def Open;
    flow def WaterFlow { ref item :>> payload : Water; end src : Tank; end dst : Pump; }
    part def Sys {
        part t : Tank; part p : Pump;
        flow ok : WaterFlow from t.w to p.w;
        flow backwards : WaterFlow from p.w to t.w;
        flow oily : WaterFlow from t.w to p.o;
    }
}
