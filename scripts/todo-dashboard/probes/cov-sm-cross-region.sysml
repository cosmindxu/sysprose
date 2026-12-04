// SM: a transition between two concurrent regions of a parallel state.
package ProbeSmCross {
    item def Go;
    state def M {
        entry; then P;
        state P parallel {
            state r1 { entry; then x; state x; state y; }
            state r2 { entry; then u; state u; state v; }
            transition first r1.x accept Go then r2.v;
        }
    }
}
