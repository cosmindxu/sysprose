// VAR: a variation on an item usage with a selection constraint that kills the only configuration chosen.
package ProbeVarItem {
    item def Cargo;
    part def Unit {
        variation item load : Cargo {
            variant item small : Cargo;
            variant item large : Cargo;
        }
        assert constraint onlySmall { load == load::small }
    }
    part u : Unit { :>> load = load::large; }
}
