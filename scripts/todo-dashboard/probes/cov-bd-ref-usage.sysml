// BD: reference usage: ref part pointing at a feature of an unrelated type; and a `ref` usage with containment of its own parts.
package ProbeBdRef {
    part def A; part def B;
    part def Sys { part a : A; ref part r : B :> a; }
}
