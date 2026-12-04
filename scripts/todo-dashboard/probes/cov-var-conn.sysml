// VAR: a connection under a variation; the variant retypes the port so the connector breaks in one configuration.
package ProbeVarConn {
    port def Pw; port def Sg;
    part def Eng { port p : Pw; }
    part def Ecu { port q : Pw; }
    part def Car {
        variation part eng : Eng { variant part small : Eng; variant part big : Eng { port :>> p : Sg; } }
        part ecu : Ecu;
        connect eng.p to ecu.q;
    }
    part c1 : Car { part :>> eng = eng::big; }
    part c2 : Car { part :>> eng = eng::small; }
}
