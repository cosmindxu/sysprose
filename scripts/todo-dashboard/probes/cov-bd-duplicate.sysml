// BD: two features of one name in one owner; a redefinition of a feature that is not inherited.
package ProbeBdDup {
    part def W;
    part def Car { part w : W; part w : W; }
    part def Truck :> Car { part :>> nothing : W; }
}
