// ask: check-behaviour --element P::low --pattern "pattern=absence, scope=globally, p=state B"
// right: exit 0, because x keeps its default 0, and B asks for more than 3
// ask: check-behaviour --element P::high --pattern "pattern=absence, scope=globally, p=state B"
// right: exit 1, because this one gives x the value 5
package P {
  private import ScalarValues::*;
  attribute def E1;
  state def D {
    attribute x : Integer default = 0;
    entry; then A;
    state A; state B;
    transition t first A accept E1 if x > 3 then B;
  }
  state low : D;
  state high : D { attribute :>> x = 5; }
}
