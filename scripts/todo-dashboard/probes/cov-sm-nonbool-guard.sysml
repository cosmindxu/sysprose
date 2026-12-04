// SM: a transition guard that is not a Boolean expression, and one naming a feature that does not exist.
package ProbeSmGuard {
    item def Go;
    state def M {
        attribute n : Integer = 3;
        entry; then a;
        state a; state b; state c;
        transition t1 first a accept Go if 3 then b;
        transition t2 first b accept Go if nosuch > 1 then c;
    }
}
