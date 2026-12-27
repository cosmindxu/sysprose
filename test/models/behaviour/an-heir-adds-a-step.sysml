// ask: check-behaviour --element P::D --pattern "pattern=absence, scope=globally, p=state C"
// right: exit 0, because in D nothing leads to C
// ask: check-behaviour --element P::Heir --pattern "pattern=absence, scope=globally, p=state C"
// right: exit 1, because the heir has the inherited step to B and its own from B to C
package P {
  attribute def E1; attribute def E2;
  state def D {
    entry; then A;
    state A; state B; state C;
    transition t first A accept E1 then B;
  }
  state def Heir :> D { transition u first B accept E2 then C; }
}
