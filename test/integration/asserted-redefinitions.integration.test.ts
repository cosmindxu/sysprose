/**
 * An assertion that redefines a constraint nobody asserts.
 *
 * `constraint k { m >= 5.0 }` in G says when k is true, and `assert constraint :>> k { m >= 1.0 }` in a special says that it is.
 * The redefining constraint is the one it redefines as well (KerML 7.3.4.5), so its result is that of both bodies: m is at least 5.0.
 */
import { describe, expect, it } from 'vitest';
import { consistencyReport, refinementReport } from '../../src/api/verification';
import { checkConstraints } from '../../src/semantics/evaluate-model';
import { variabilityReport } from '../../src/semantics/variability';
import { loadModelText } from '../../src/text/load';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'p.sysml' })).model!;
const G = 'part def G { attribute m : Real; constraint k { m >= 5.0 } }';
const S = 'part def S :> G { assert constraint :>> k { m >= 1.0 } }';
const FAMILY = `part def F { variation part x : S { variant part lo { attribute :>> m = 2.0; } variant part hi { attribute :>> m = 7.0; } } }
  part flo : F { part :>> x = x::lo; } part fhi : F { part :>> x = x::hi; }`;
/** What a design of S has to meet beside it: an m of at most 4.0, which no S has, or of at most 6.0. */
const AT_MOST = (most: string): string => `requirement r { subject s : S; require constraint { s.m <= ${most} } }`;

const WAYS: [string, string][] = [
  ['in a special', `${G} ${S}`],
  ['two specials further down', `${G} part def H :> G { constraint :>> k { m >= 0.0 } } part def S :> H { assert constraint :>> k { m >= 1.0 } }`],
  ['with no body of its own, over one that redefines another', `${G} part def H :> G { constraint :>> k { m >= 0.0 } } part def S :> H { assert constraint :>> k; }`],
  ['under another name', `${G} part def S :> G { assert constraint own :>> k { m >= 1.0 } }`],
  ['of a limit that the special states', `part def G { attribute m : Real; attribute low : Real; constraint k { m >= low } } part def S :> G { attribute :>> low = 5.0; assert constraint :>> k { m >= 1.0 } }`],
  ['asserted there as well', `part def G { attribute m : Real; assert constraint k { m >= 5.0 } } ${S}`],
];

describe('an assertion that redefines a constraint says the body of that one too', () => {
  it.each(WAYS)('%s: in each configuration', async (_name, types) => {
    const report = variabilityReport(await load(`${types} ${FAMILY}`));
    expect(report.owners[0]!.configurations.map((c) => c.status === 'violated')).toEqual([true, false]);
    expect(report.exitCode).toBe(1);
  });

  // A limit that a design states is released there: the last but one is no question for it.
  it.each(WAYS.filter(([name]) => !name.startsWith('of a limit')))('%s: of a set of requirements', async (_name, types) => {
    const outcome = async (most: string) => (await consistencyReport(await load(`${types} ${AT_MOST(most)}`))).groups.map((g) => g.outcome);
    expect(await outcome('4.0')).toEqual(['inconsistent']);
    expect(await outcome('6.0')).toEqual(['consistent']);
  });

  it('a check finds what is broken, and a value it gives by an equation is still read', async () => {
    const model = await load(`${G} part def S :> G { attribute n : Real; assert constraint :>> k { m == 6.0 } constraint c { m <= 6.0 } constraint d { m <= 5.5 } }`);
    const said = checkConstraints(model).filter((c) => /^m <=/.test(c.expression)).map((c) => c.result);
    expect(said).toEqual(['satisfied', 'violated']);
  });

  it('a refinement has it as a fact of the part', async () => {
    const model = await load(`${G} ${S} part def Sys { part s : S; } part sys : Sys;
      requirement top { subject y : Sys; require constraint { y.s.m >= 4.0 } } satisfy top by sys;
      requirement of { subject s : S; require constraint { s.m <= 9.0 } } satisfy of by Sys::s;`);
    expect((await refinementReport(model)).groups.map((g) => g.outcome)).not.toContain('not-refined');
  });
});

describe('and nothing more', () => {
  it('a constraint that nobody asserts says nothing of a design', async () => {
    const model = await load(`${G} part def S :> G { constraint :>> k { m >= 1.0 } } ${AT_MOST('4.0')}`);
    expect((await consistencyReport(model)).groups.map((g) => g.outcome)).toEqual(['consistent']);
  });

  it('what a requirement requires anew stands in the place of what it redefines', async () => {
    const model = await load(`part def S { attribute m : Real; } requirement def R { subject s : S; require constraint k { s.m >= 5.0 } } requirement r : R { require constraint :>> k { s.m >= 1.0 } }
      part s : S { attribute :>> m = 2.0; } satisfy r by s;`);
    expect(checkConstraints(model).some((c) => c.expression.includes(' and '))).toBe(false);
  });
});
