// IF: a connector end whose multiplicity cannot be met (more connections than the port admits).
package ProbeIfPortMult {
    port def P { out item x; }
    port def Q { in item x; }
    part def Src { port o : P [1]; }
    part def Dst { port i : Q [1]; }
    part def Sys {
        part s : Src; part d1 : Dst; part d2 : Dst;
        connect s.o to d1.i;
        connect s.o to d2.i;
    }
}
