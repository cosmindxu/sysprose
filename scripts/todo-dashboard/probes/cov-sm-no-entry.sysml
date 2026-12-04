// SM: a machine with no entry action: which state is initial?
package ProbeSmNoEntry {
    item def Go;
    state def None {
        state a; state b;
        transition t first a accept Go then b;
    }
}
