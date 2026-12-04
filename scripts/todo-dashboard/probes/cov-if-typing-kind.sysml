// IF: usages typed by a definition of the wrong kind: an interface usage typed by a connection definition, a connection
// usage typed by a part definition, a flow usage typed by an item definition (7.14.2, 7.13.2, 7.16.2: "must only be defined by ...").
package ProbeIfTypingKind {
    item def Water; part def Tank; part def Pump;
    port def PO { out item w : Water; } port def PI { in item w : Water; }
    connection def Link { end a : Tank; end b : Pump; }
    part def Src { port o : PO; } part def Dst { port i : PI; }
    part def Sys {
        part s : Src; part d : Dst;
        interface i1 : Link connect s.o to d.i;
        connection c1 : Tank connect s.o to d.i;
        flow f1 : Water from s.o.w to d.i.w;
    }
}
