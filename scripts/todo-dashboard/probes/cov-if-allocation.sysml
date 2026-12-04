// IF: allocation usages joining elements of unrelated kinds (an attribute to an action), and an allocation of an element to itself.
package ProbeIfAlloc {
    part def Node;
    part n : Node;
    attribute k : Real;
    action f;
    allocate k to f;
    allocate n to n;
}
