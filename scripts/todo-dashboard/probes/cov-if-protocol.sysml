// IF: interface protocols — a forced unspecified reception, and a send in the machine root's own do action.
package ProbeIfProtocol {
    item def Req; item def Resp;
    port def ClientP { out item rq : Req; in item rs : Resp; }
    port def ServerP { in item rq : Req; out item rs : Resp; }
    part def Client { port c : ClientP;
        action ask { send Req via c; }
        exhibit state m { entry; then idle; state idle; state wait;
            transition t1 first idle accept go do ask then wait; } }
    part def Server { port s : ServerP;
        exhibit state m { entry; then idle; state idle; state busy;
            transition t1 first idle accept ping then busy; } }
    part sys { part cl : Client; part sv : Server; connect cl.c to sv.s; }
}

package ProbeIfRootSubaction {
    item def Req; item def Resp;
    port def ClientP { out item rq : Req; in item rs : Resp; }
    port def ServerP { in item rq : Req; out item rs : Resp; }
    part def Client { port c : ClientP;
        exhibit state m { entry; then idle; do action r { send Req via c; } state idle; state wait;
            transition t1 first idle accept go then wait;
            transition t2 first wait accept Resp via c then idle; } }
    part def Server { port s : ServerP;
        exhibit state m { entry; then idle; state idle; state busy;
            transition t1 first idle accept ping then busy; } }
    part sys { part cl : Client; part sv : Server; connect cl.c to sv.s; }
}
