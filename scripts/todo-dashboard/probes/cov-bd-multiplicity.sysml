// BD: malformed multiplicity bounds (lower above upper), and a lower bound above upper.
package ProbeBdMult {
    part def W;
    part def Car { part w : W [4..2]; part x : W [2..*]; }
}
