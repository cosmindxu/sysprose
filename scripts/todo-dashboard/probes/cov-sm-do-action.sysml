// SM: entry/do/exit actions; a do action performing an action definition whose parameter is never given.
package ProbeSmDo {
    action def Act { in x : Integer; }
    state def M {
        entry action e : Act;
        do action d : Act;
        exit action x : Act;
        state s;
    }
}
