// BD: enumeration usage with a value that is not a literal of the enumeration.
package ProbeBdEnum {
    enum def Colour { enum red; enum green; }
    enum def Size { enum big; }
    part def Car { attribute c : Colour = Size::big; attribute d : Colour = Colour::blue; }
}
