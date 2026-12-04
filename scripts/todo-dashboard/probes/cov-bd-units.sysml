// BD: quantities: unit not of the quantity's dimension, and an unknown unit.
package ProbeBdUnits {
    import ISQ::*; import SI::*;
    part def Car { attribute m : MassValue = 3 [s]; attribute l : LengthValue = 2 [kilograms]; attribute z : MassValue = 4 [nosuchunit]; }
}
