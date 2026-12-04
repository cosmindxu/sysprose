// SM: two transitions on one trigger with overlapping guards (nondeterminism), plus a state nothing reaches.
package ProbeSmNondet {
    item def Go;
    state def M {
        entry; then a;
        state a; state b; state c; state orphan;
        transition t1 first a accept Go then b;
        transition t2 first a accept Go then c;
    }
}
