// VAR: a variation state definition.
package ProbeVarState {
    state def Mode;
    part def Unit {
        variation state m : Mode { variant state a : Mode; variant state b : Mode; }
    }
}
