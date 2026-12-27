// ask: refine
// right: exit 2 "vacuous", because no y is both 3 or more and 1 or less, so the promises prove anything
package P {
  private import ScalarValues::*;
  part def C { attribute y : Real; }
  part def S { part c : C; }
  requirement a { subject c : C; require constraint { c.y >= 3.0 } }
  requirement b { subject c : C; require constraint { c.y <= 1.0 } }
  requirement top { subject s : S; require constraint { s.c.y >= 5.0 } }
  satisfy a by S::c;
  satisfy b by S::c;
  satisfy top by S;
}
