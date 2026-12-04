// IF: a binding connector joining features of unrelated types (spec 7.13.3: bound features must be type-compatible).
package ProbeIfBinding {
    attribute def Mass; attribute def Colour;
    part def A { attribute m : Mass; }
    part def B { attribute c : Colour; }
    part def Sys {
        part a : A; part b : B;
        bind a.m = b.c;
    }
}
