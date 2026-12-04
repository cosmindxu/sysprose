// SM: two entry successions in one state definition (two initial states).
package ProbeSmEntry {
    item def Go;
    state def Two {
        entry; then a;
        entry; then b;
        state a; state b;
        transition t first a accept Go then b;
    }
}
