import { describe, expect, it } from 'vitest';
import type { ElementRecord, Model } from '@core/index';
import { refinementReport } from '@api/verification';
import { effectiveQualifiedName } from '@semantics/inheritance';
import { serializeUserModelSignals } from '@text/health';
import { loadModelText } from '@text/load';

/**
 * `part :>> c;` in S declares no name and has that of what it redefines (KerML 7.3.4.5, `effectiveName`): `S::c` is S's own
 * feature, as it is with `part c :>> c;`, and never the c of S's general, which S does not inherit.
 */
const GENERAL = `part def C { attribute y : ScalarValues::Real; } port def Po;
  part def S0 { part <cc> c : C; port o : Po; requirement rq; action a; }`;
const special = (named: boolean): string => {
  const own = (n: string): string => (named ? `${n} ` : '');
  return `part def S :> S0 { part ${named ? '<cc> c ' : ''}:>> c; port ${own('o')}:>> o; requirement ${own('rq')}:>> rq; action ${own('a')}:>> a; } part s : S; part k : C; port w : Po;`;
};
const USES: [string, string, string, string, 'source' | 'target'][] = [
  ['satisfy', 'requirement r { subject c : C; } satisfy r by S::c;', 'Satisfy', 'P::S::c', 'source'],
  ['satisfy by a path of usages', 'requirement r { subject c : C; } satisfy r by s.c;', 'Satisfy', 'P::S::c', 'source'],
  ['satisfy, by the short name', 'requirement r { subject c : C; } satisfy r by S::cc;', 'Satisfy', 'P::S::c', 'source'],
  ['satisfy, of what S has', 'satisfy S::rq by k;', 'Satisfy', 'P::S::rq', 'target'],
  ['verify', 'verification def V { objective { verify S::rq; } }', 'Verify', 'P::S::rq', 'target'],
  ['allocate', 'allocate S::c to k;', 'Allocation', 'P::S::c', 'source'],
  ['dependency', 'dependency from S::c to k;', 'Dependency', 'P::S::c', 'source'],
  ['alias', 'alias Z for S::c;', 'Membership', 'P::S::c', 'target'],
  ['import', 'package I { public import S::c; }', 'MembershipImport', 'P::S::c', 'target'],
  ['import of what is in it', 'package I { public import S::c::*; }', 'NamespaceImport', 'P::S::c', 'target'],
  ['a name imported', 'package I { public import S::*; allocate c to k; }', 'Allocation', 'P::S::c', 'source'],
  ['expose', 'view v { expose S::c; }', 'MembershipImport', 'P::S::c', 'target'],
  ['connect', 'connect S::o to w;', 'ConnectionUsage', 'P::S::o', 'source'],
  ['bind', 'bind S::c = k;', 'BindingConnectorAsUsage', 'P::S::c', 'source'],
  ['flow', 'flow from S::c.y to k.y;', 'Flow', 'P::S::c::y', 'source'],
  ['subsetting', 'part z :> S::c;', 'Subsetting', 'P::S::c', 'target'],
  ['reference', 'part z ::> S::c;', 'ReferenceSubsetting', 'P::S::c', 'target'],
  ['redefinition by a path', 'part def T :> S { part z :>> S::c; }', 'Redefinition', 'P::S::c', 'target'],
  ['from a special of S', 'part def T :> S; allocate T::c to k;', 'Allocation', 'P::S::c', 'source'],
  ['beside it', 'part def T :> S0 { part :>> c; allocate c to k; part k : C; }', 'Allocation', 'P::T::c', 'source'],
];

/** The end `at` of each `kind` of the text of `body` that names something of S or T, by effective names. */
const endsOf = (m: Model, kind: string, at: 'source' | 'target'): string[] =>
  [...m.all()]
    .filter((e: ElementRecord) => e.attrs.isLibrary !== true && e.eClass === kind)
    .filter((e) => kind !== 'Redefinition' || m.get(e.source![0]!)?.declaredName === 'z')
    .map((e) => effectiveQualifiedName(m, e[at]![0]!));

describe('a path to a feature redefined without a name', () => {
  describe.each([['unnamed', false], ['named', true]] as const)('%s', (_how, named) => {
    it.each(USES)('%s', async (_name, use, kind, target, at) => {
      const m = (await loadModelText(`package P { ${GENERAL} ${special(named)} ${use} }`)).model!;
      expect(endsOf(m, kind, at)).toEqual([target]);
      // Save writes the same feature back, not that of the general.
      const again = (await loadModelText(serializeUserModelSignals(m).text)).model!;
      expect(endsOf(again, kind, at)).toEqual([target]);
      expect(serializeUserModelSignals(again).text).toBe(serializeUserModelSignals(m).text);
    }, 60_000);
  });

  it('a named member of the name goes before it, and what S does not redefine is inherited', async () => {
    const m = (await loadModelText(`package P { ${GENERAL} part def S :> S0 { part :>> c; part c : C; } part k : C; allocate S::c to k; allocate S::o to k; }`)).model!;
    expect([...m.all()].filter((e) => e.eClass === 'Allocation').map((e) => [m.get(e.source![0]!)?.declaredName, effectiveQualifiedName(m, e.source![0]!)])).toEqual([['c', 'P::S::c'], ['o', 'P::S0::o']]);
  }, 60_000);

  it('a private one is not read from outside', async () => {
    const m = (await loadModelText(`package P { ${GENERAL} part def S :> S0 { private part :>> c; } part k : C; allocate S::c to k; }`)).model!;
    expect([...m.all()].filter((e) => e.eClass === 'Allocation').map((e) => (e.source ?? []).map((id) => effectiveQualifiedName(m, id)))).not.toContainEqual(['P::S::c']);
  }, 60_000);

  it('is not what its own declaration refers to: `perform x :>> V::x` performs the inherited one', async () => {
    const m = (await loadModelText('package P { action def A; part def V { perform action x : A; } part v : V { perform x :>> V::x { action b; } } }')).model!;
    const refs = [...m.all()].filter((e) => e.attrs.isLibrary !== true && e.eClass === 'ReferenceSubsetting').map((e) => effectiveQualifiedName(m, e.target![0]!));
    expect(refs).toEqual(['P::V::x']);
    expect([...m.all()].some((e) => e.attrs.performByName === true)).toBe(false);
  });

  it('is saved by its short name where what is in it subsets it', async () => {
    const m = (await loadModelText('package P { part def V { part x { part y; } } part v : V { part :>> x { part :>> y :> x; } } }')).model!;
    const text = serializeUserModelSignals(m).text;
    expect(text).toContain('part :>> y :> x;');
    const again = (await loadModelText(text)).model!;
    const ends = (n: Model): string[] => [...n.all()].filter((e) => e.attrs.isLibrary !== true && e.eClass === 'Subsetting').map((e) => effectiveQualifiedName(n, e.target![0]!));
    expect(ends(m)).toEqual(['P::v::x']);
    expect(ends(again)).toEqual(ends(m));
  });

  it.each([['part :>> c;'], ['part c :>> c;']])('a promise of what S makes of it, %s, is none of every S0', async (own) => {
    const refine = async (top: string): Promise<unknown[]> => {
      const m = (await loadModelText(`package P { private import ScalarValues::*; part def C { attribute y : Real; } part def S0 { attribute t : Real; part c : C; bind t = c.y; } part def S :> S0 { ${own} }
        requirement Top { subject s : S0; require constraint { s.t <= 1.0 } } requirement Sub { subject c : C; require constraint { c.y <= -1.0 } } satisfy Top by ${top}; satisfy Sub by S::c; }`)).model!;
      const r = await refinementReport(m, {});
      return [r.refined, r.exitCode];
    };
    expect(await refine('S0')).toEqual([0, 2]);
    expect(await refine('S')).toEqual([1, 0]);
  }, 60_000);
});
