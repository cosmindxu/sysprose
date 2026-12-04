// BD: readonly and derived features: a readonly attribute re-valued by a redefinition; a derived attribute without a value.
package ProbeBdRo {
    part def Base { readonly attribute k : Real = 3.0; derived attribute d : Real; }
    part def Der :> Base { attribute :>> k = 4.0; }
}
