// IF: an allocation definition whose usage allocates elements of other types than its ends.
package ProbeIfAllocDef {
    part def Node; part def Fn; part def Other;
    allocation def Host { end src : Fn; end dst : Node; }
    part n : Node; part o : Other;
    allocation h : Host allocate o to n;
}
