// BD: containment and specialisation cycles.
package ProbeBdCycles {
    part def A :> B; part def B :> A;
    part def C { part c : C; }
}
