// BD: a feature value of the wrong type, and a value on a multi-valued feature.
package ProbeBdValue {
    attribute def Mass :> Real;
    part def Car { attribute n : Integer = "abc"; attribute m : Boolean = 3; attribute many : Real [3] = 1.0; }
}
