// SM: the absolute-time trigger `at` and the change trigger `when`.
package ProbeSmAtWhen {
    state def M {
        attribute flag : ScalarValues::Boolean = false;
        entry; then a;
        state a; state b; state c;
        transition t1 first a accept at 10[s] then b;
        transition t2 first b accept when flag then c;
    }
}
