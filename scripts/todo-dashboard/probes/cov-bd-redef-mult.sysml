// BD: a redefinition that widens the redefined feature's multiplicity, and a subset that exceeds the subsetted one.
package ProbeBdRedefMult {
    part def W;
    part def Base { part w : W [2]; part whole : W [1]; }
    part def Der :> Base { part :>> w : W [5]; part extra :> whole [3]; }
}
