// VAR: a variation interface — the point carries no ends of its own; each variant is a connector judged on its own.
package ProbeVarInterface {
    item def Data; item def Other;
    port def Q { out item d : Data; } port def R { out item e : Other; }
    part def A { port q : Q; port r : R; } part def B { port q : ~Q; }
    interface def Wire { end a : Q; end b : ~Q; }
    part def Sys {
        part a : A; part b : B;
        variation interface link : Wire {
            variant interface direct : Wire connect a.q to b.q;
            variant interface wrong : Wire connect a.r to b.q;
        }
    }
}
