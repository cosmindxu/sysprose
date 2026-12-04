// VAR: a variation point on an action usage (non-part kind), one configuration selects a variant whose
// constraint is violated. Expected: a reading per configuration, or a stated refusal. Wrong on purpose:
// the selection constraint cannot hold for the only selection.
package ProbeVarAction {
    action def Run;
    action def FastRun :> Run;
    action def SlowRun :> Run;
    part def Unit {
        variation action run : Run {
            variant action fast : FastRun;
            variant action slow : SlowRun;
        }
        assert constraint noFast { run != run::fast }
    }
    part u : Unit { :>> run = run::fast; }
}
