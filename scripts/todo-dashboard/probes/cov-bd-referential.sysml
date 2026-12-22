// BD: composite features inside an attribute (§8.3.7: all features of an attribute are non-composite) and inside a
// port (§7.12.2: every feature of a port other than a nested port is referential); the ref, directed and port forms are legal.
package ProbeBdReferential {
    part def Engine; item def Fuel; port def Plug;
    attribute def Spec { part engine : Engine; ref part engineRef : Engine; attribute rating : Real; }
    port def FuelPort { item fuel : Fuel; out item fuelOut : Fuel; port plug : Plug; }
}
