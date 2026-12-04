// SM: accept of a payload type that does not exist (as an event) and `accept via` a port that does not exist.
package ProbeSmAccept {
    state def M {
        entry; then a;
        state a; state b;
        transition t first a accept g : Ghost then b;
        transition u first b accept Ghost via noPort then a;
    }
}
