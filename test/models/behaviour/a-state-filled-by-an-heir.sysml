// ask: check-behaviour --element P::Heir --pattern "pattern=absence, scope=globally, p=state X"
// right: exit 1, because the heir's B starts in X, and the inherited step leads to B
// ask: check-behaviour --element P::Heir --pattern "pattern=absence, scope=globally, p=state Z"
// right: exit 0, because nothing inside B leads to Z
package P {
  attribute def E1; attribute def E2;
  state def D {
    entry; then A;
    state A; state B;
    transition t first A accept E1 then B;
  }
  state def Heir :> D {
    state :>> B {
      entry; then X;
      state X; state Y; state Z;
      transition u first X accept E2 then Y;
    }
  }
}
