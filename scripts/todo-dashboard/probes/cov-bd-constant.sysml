// BD: a constant or readonly feature assigned by an action, an entry action, and a transition effect (§8.3.17.5).
package ProbeBdConst {
    item def Go;
    action def Act { readonly attribute w : Integer = 0; assign w := 1; }
    state def M {
        readonly attribute x : Integer = 0;
        constant attribute k : Integer = 1;
        attribute free : Integer = 0;
        entry; then s1;
        state s1 { entry assign x := 5; }
        state s2 { entry assign free := 2; }
        transition first s1 accept Go do assign k := 2 then s2;
    }
}
