// BD: an abstract part definition instantiated by a concrete top-level part, and an abstract usage with a value.
package ProbeBdAbstract {
    abstract part def Shape;
    part s : Shape;
    part def Car { abstract part w; attribute n : Integer = 3; }
}
