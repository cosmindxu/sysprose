// VAR: a variant outside a variation, and a non-variant member inside one.
package ProbeVarMisplaced {
    part def Engine;
    part def Unit {
        variant part orphan : Engine;
        variation part e : Engine {
            variant part a : Engine;
            part notAVariant : Engine;
        }
    }
}
