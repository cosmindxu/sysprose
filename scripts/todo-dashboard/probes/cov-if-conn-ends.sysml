// IF: a binary connection usage typed by a connection definition, joining parts whose types are not the definition's end types.
package ProbeIfConnEnds {
    part def A; part def B; part def Other;
    connection def Link { end x : A; end y : B; }
    part def Sys {
        part a : A; part o : Other;
        connection l : Link connect a to o;
    }
}
