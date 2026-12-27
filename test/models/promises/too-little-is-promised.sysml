// ask: refine
// right: exit 1, because y = 2 keeps the promise and breaks what is owed
package P {
  private import ScalarValues::*;
  part def C { attribute y : Real; }
  part def S { part c : C; }
  requirement a { subject c : C; require constraint { c.y >= 1.0 } }
  requirement top { subject s : S; require constraint { s.c.y >= 3.0 } }
  satisfy a by S::c;
  satisfy top by S;
}
