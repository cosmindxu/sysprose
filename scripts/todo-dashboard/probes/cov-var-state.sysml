// VAR: a variation state definition.
package ProbeVarState {
    state def Mode;
    part def Unit {
        variation state m : Mode { variant state a : Mode; variant state b : Mode; }
    }
}

// VAR: a variation state inside a state machine — one variant reaches fin, the other does not.
package ProbeVarStateMachine {
    state def Mode2;
    part def Car {
        state mode {
            entry state off;
            state fin;
            variation state drive : Mode2 { variant state eco : Mode2; variant state sport : Mode2; }
            transition t1 first off accept On then drive::eco;
            transition t2 first off accept Fast then drive::sport;
            transition t4 first drive::eco accept Done then fin;
        }
    }
}
