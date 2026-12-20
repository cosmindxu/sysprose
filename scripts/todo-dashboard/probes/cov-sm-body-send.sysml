// SM: a body `send` in an entry action (§7.17.7 in a §7.18.2 state action): mapped, and reach says the walk does not
// deliver it (open environment), with the `sends:` line.
package ProbeSmBodySend {
    item def Go;
    port def GP { inout item g : Go; }
    part def M {
        port p : GP;
        exhibit state s {
            entry; then idle;
            state idle { entry action { send Go via p; } }
            transition idle accept Go via p then busy;
            state busy;
        }
    }
}
