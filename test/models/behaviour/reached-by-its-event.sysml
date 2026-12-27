// ask: check-behaviour --element P::m --pattern "pattern=absence, scope=globally, p=state B"
// right: exit 1, because E1 leads from A to B
// ask: check-behaviour --element P::m --pattern "pattern=absence, scope=globally, p=state C"
// right: exit 0, because nothing leads to C
package P {
  attribute def E1;
  state m {
    entry; then A;
    state A; state B; state C;
    transition t first A accept E1 then B;
  }
}
