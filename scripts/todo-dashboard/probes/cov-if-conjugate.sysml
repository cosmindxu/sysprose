// IF: conjugated ports: ~P at both ends of one connection (both ends would send).
package ProbeIfConj {
    item def X;
    port def P { out item x : X; }
    part def S { port o : P; }
    part def D { port i : ~P; }
    part def Bad { port i : P; }
    part def Sys {
        part s : S; part d : D; part b : Bad;
        connect s.o to d.i;
        connect s.o to b.i;
    }
}
