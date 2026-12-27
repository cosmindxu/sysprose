// ask: refine
// right: exit 0, because each of the two promises gives one side of the "or"
// ask: fault-tree
// right: exit 0, because with one promise broken the other still gives its side
package P {
  private import ScalarValues::*;
  part def C { attribute y : Real; }
  part def S { part c1 : C; part c2 : C; }
  requirement a { subject c : C; require constraint { c.y >= 3.0 } }
  requirement b { subject c : C; require constraint { c.y >= 3.0 } }
  requirement top { subject s : S; require constraint { s.c1.y >= 2.0 or s.c2.y >= 2.0 } }
  satisfy a by S::c1;
  satisfy b by S::c2;
  satisfy top by S;
}
