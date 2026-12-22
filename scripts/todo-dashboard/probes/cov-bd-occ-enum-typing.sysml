// BD: an occurrence usage typed by an attribute definition (§7.9.2), and enumeration usages typed by a part definition
// or by two enumeration definitions (§7.8.1: a single definition that is an enumeration definition).
package ProbeBdOccEnum {
    enum def Color { enum red; enum green; } enum def Size { enum small; }
    part def Box; attribute def Weight; occurrence def Trip;
    part def Car {
        occurrence wrongOcc : Weight;
        occurrence trip : Trip;
        enum wrongEnum : Box;
        enum twoEnums : Color, Size;
        enum paint : Color;
    }
}
