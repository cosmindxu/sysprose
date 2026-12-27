// ask: refine
// right: exit 0, because 3 and 3 add up to 6
// ask: fault-tree
// right: exit 1, because without either promise the sum may be below 6
package P {
  private import ScalarValues::*;
  part def C { attribute y : Real; }
  part def S { part c1 : C; part c2 : C; }
  requirement a { subject c : C; require constraint { c.y >= 3.0 } }
  requirement b { subject c : C; require constraint { c.y >= 3.0 } }
  requirement top { subject s : S; require constraint { s.c1.y + s.c2.y >= 6.0 } }
  satisfy a by S::c1;
  satisfy b by S::c2;
  satisfy top by S;
}
