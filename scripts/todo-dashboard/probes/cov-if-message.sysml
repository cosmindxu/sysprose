// IF: a message whose payload type matches neither end.
package ProbeIfMessage {
    item def Req; item def Other;
    part def Cli { out item req : Req; }
    part def Srv { in item got : Other; }
    part def Sys {
        part c : Cli; part s : Srv;
        message of Req from c.req to s.got;
    }
}
