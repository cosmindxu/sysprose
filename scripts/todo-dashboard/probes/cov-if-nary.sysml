// IF: an n-ary connection definition with three ends; a usage connecting an end to a part of an unrelated type.
package ProbeIfNary {
    part def A; part def B; part def C; part def Other;
    connection def Tri { end a : A; end b : B; end c : C; }
    part def Sys {
        part pa : A; part pb : B; part po : Other;
        connection t : Tri connect (pa, pb, po);
    }
}
