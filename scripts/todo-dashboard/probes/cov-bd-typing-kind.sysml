// BD: usages typed by a definition of the wrong kind (a part typed by an attribute definition and the reverse).
package ProbeBdTypingKind {
    attribute def Mass; part def Eng; item def Fuel; action def Run;
    part def Car {
        part m : Mass;
        attribute e : Eng;
        part f : Fuel;
        item r : Run;
        attribute q : Run;
    }
}
