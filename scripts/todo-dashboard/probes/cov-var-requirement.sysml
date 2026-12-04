// VAR: a variation on a requirement usage.
package ProbeVarReq {
    requirement def R;
    part def Unit {
        variation requirement rq : R {
            variant requirement strict : R;
            variant requirement lax : R;
        }
    }
    part u : Unit { :>> rq = rq::strict; }
}
