// ask: refine
// right: exit 1, because the promise is about c1, and nothing bounds the y of c2
package P {
  private import ScalarValues::*;
  part def C { attribute y : Real; }
  part def S { part c1 : C; part c2 : C; }
  requirement a { subject c : C; require constraint { c.y >= 3.0 } }
  requirement top { subject s : S; require constraint { s.c2.y >= 3.0 } }
  satisfy a by S::c1;
  satisfy top by S;
}
