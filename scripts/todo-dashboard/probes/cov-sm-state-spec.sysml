// SM: a state definition that specialises another and adds a transition; conformance and reach.
package ProbeSmSpec {
    item def Go;
    state def Base { entry; then a; state a; state b; transition t first a accept Go then b; }
    state def Der :> Base { state c; transition u first b accept Go then c; }
}
