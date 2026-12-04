// SM: a transition to a state that does not exist; an entry action naming no action.
package ProbeSmUnres {
    item def Go;
    state def M {
        entry; then a;
        state a;
        entry nothingHere;
        transition t first a accept Go then ghost;
    }
}
