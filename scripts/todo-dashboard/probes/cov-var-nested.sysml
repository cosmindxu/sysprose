// VAR: nested points; a selection under an unselected variant.
package ProbeVarNested {
    part def Engine; part def E4 :> Engine; part def E6 :> Engine; part def Cyl;
    part def Unit {
        variation part engine : Engine {
            variant part e4 : E4;
            variant part e6 : E6 {
                variation part cyl : Cyl { variant part small : Cyl; variant part large : Cyl; }
            }
        }
    }
    part ok : Unit { :>> engine = engine::e6; :>> cyl = cyl::small; }
    part bad : Unit { :>> engine = engine::e4; :>> cyl = cyl::small; }
}
