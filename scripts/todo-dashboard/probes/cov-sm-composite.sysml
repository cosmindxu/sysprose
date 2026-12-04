// SM: a composite state; a transition out of a nested state to a state outside, and one into the nested state.
package ProbeSmComposite {
    item def Go; item def Back;
    state def M {
        entry; then outer;
        state outer {
            entry; then inner1;
            state inner1; state inner2;
            transition i first inner1 accept Go then inner2;
        }
        state done;
        transition leave first outer.inner2 accept Back then done;
        transition re first done accept Go then outer.inner2;
    }
}
