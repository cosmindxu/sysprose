// IF: port delegation by binding an outer port to an inner port of a different definition.
package ProbeIfDelegation {
    item def A; item def B;
    port def PA { out item a : A; } port def PB { out item b : B; }
    part def Inner { port p : PB; }
    part def Outer {
        port q : PA;
        part inner : Inner;
        bind q = inner.p;
    }
}
