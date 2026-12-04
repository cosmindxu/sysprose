// VAR: a variation point whose multiplicity allows several variants (spec leaves the choice open).
package ProbeVarMult {
    part def Engine;
    part def Unit {
        variation part e : Engine [2] {
            variant part a : Engine;
            variant part b : Engine;
        }
    }
    part u : Unit { :>> e = e::a; }
}
