// IF: a succession between two attributes (not occurrences): the ends of a succession must be occurrences.
package ProbeIfSuccession {
    part def P {
        attribute x : Real;
        attribute y : Real;
        succession first x then y;
    }
}
