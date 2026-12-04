// VAR: a variation on a port usage.
package ProbeVarPort {
    port def PA; port def PB;
    part def Unit {
        variation port p : PA {
            variant port a : PA;
            variant port b : PB;
        }
        assert constraint onlyA { p == p::a }
    }
    part u : Unit { :>> p = p::b; }
}
