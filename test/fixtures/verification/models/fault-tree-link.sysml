package FaultTreeLink {

    doc /* A FLOW THAT A PHYSICAL LINK CARRIES, so that a cut-set enumeration
         * can be asked what the link's failure does.
         *
         * The controller's input is fed by the sensor's reading over `link1`
         * (`allocate dataFlow to link1`). The top requirement needs the input
         * at 20 V or more; the only contract that guarantees it is the
         * sensor's, which reaches the input THROUGH the flow equality. With
         * `@SysproseVerification::LinkFailure` on `link1`, the link not
         * carrying withholds that equality, which is a cut set of order 1. A
         * second link `link2` may carry the same flow (see the variants the
         * tests build): the equality is then withheld only when both failed.
         *
         * NOTHING HERE STATES A PROBABILITY, A MODE OR A RATE. The event is
         * binary: the link carries its traffic or it does not. */

    part def Sensor {
        attribute reading : ISQ::ElectricPotentialValue = 24.0 [V];
    }

    part def Controller {
        attribute input : ISQ::ElectricPotentialValue = 24.0 [V];
    }

    part def Station {
        part sensor : Sensor;
        part ctrl : Controller;
        flow dataFlow of ISQ::ElectricPotentialValue from Sensor::reading to Controller::input;
        connection link1 connect sensor to ctrl;
        allocate dataFlow to link1;
    }

    requirement def Powered {
        attribute id = "R-LK-000";
        subject sys : Station;
        require constraint { sys.ctrl.input >= 20.0 [V] }
    }

    requirement def SensorOut {
        attribute id = "R-LK-001";
        subject s : Sensor;
        require constraint { s.reading >= 24.0 [V] }
    }

    requirement def ControllerOk {
        attribute id = "R-LK-002";
        subject c : Controller;
        require constraint { c.input >= 0.0 [V] }
    }

    satisfy Powered by Station;
    satisfy SensorOut by Station::sensor;
    satisfy ControllerOk by Station::ctrl;
}
