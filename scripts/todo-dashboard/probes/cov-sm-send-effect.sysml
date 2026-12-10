// SM: a transition effect that sends a signal, and an entry action that does.
package ProbeSmSend {
    item def Go; item def Sig;
    port def P { out item s : Sig; }
    part def Dev {
        port p : P;
        state m {
            entry; then a;
            state a; state b;
            transition t first a accept Go do send new Sig() via p then b;
        }
    }
}
