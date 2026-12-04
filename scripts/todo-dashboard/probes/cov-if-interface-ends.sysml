// IF: an interface usage whose ends are parts, not ports; and a definition whose ends are not port definitions.
package ProbeIfInterfaceEnds {
    port def P { out item x; }
    part def A; part def B;
    interface def I { end a : A; end b : B; }
    part def Sys {
        part a : A; part b : B;
        interface i : I connect a to b;
    }
}
