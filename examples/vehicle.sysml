package VehicleModel {

    part def Vehicle {
        attribute mass : ScalarValues::Real = 1500.0;
        attribute maxSpeed : ScalarValues::Real = 220.0;
        in port fuelIn : FuelPort;
        part engine : Engine;
        part transmission : Transmission;
    }

    part def Engine {
        attribute power : ScalarValues::Real = 150.0;
        out port fuelOut : FuelPort;
        out port driveOut : TorquePort;
    }

    part def Transmission {
        in port driveIn : TorquePort;
        attribute gears : ScalarValues::Integer = 6;
    }

    port def FuelPort {
        attribute flowRate : ScalarValues::Real;
    }

    port def TorquePort {
        attribute torque : ScalarValues::Real;
    }

    part vehicle : Vehicle {
        connection fuelLine connect engine.fuelOut to fuelIn;
        connection driveline connect engine.driveOut to transmission.driveIn;
    }

    action def Drive {
        action start;
        action accelerate;
        action cruise;
        action stop;
        first start then accelerate;
        first accelerate then cruise;
        first cruise then stop;
    }

    state def VehicleStates {
        state off;
        state idling;
        state moving;
        transition first off then idling;
        transition first idling then moving;
        transition first moving then idling;
        transition first idling then off;
    }

    requirement def MassRequirement {
        attribute id = "R-001";
        doc /* The vehicle total mass shall not exceed 2000 kg. */
        subject vehicle : Vehicle;
        require constraint { vehicle.mass <= 2000.0 }
    }

    satisfy MassRequirement by vehicle;
}
