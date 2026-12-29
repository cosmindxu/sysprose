/**
 * What satisfies, verifies and derives a requirement, in the forms of the standard that write no edge with two ends: one reading
 * (src/semantics/requirement-links.ts), the same in every report.
 */
import { describe, expect, it } from 'vitest';
import type { Model } from '../../src/core';
import { requirementSatisfaction, traceabilityMatrix } from '../../src/api/analytics';
import { buildTraceabilityMatrix } from '../../src/diagram/matrix';
import { buildRequirementsTable } from '../../src/diagram/requirements-table';
import { contractsOf } from '../../src/semantics/contracts';
import { derivationsUnread, requirementLinks } from '../../src/semantics/requirement-links';
import { loadModelText } from '../../src/text/load';

const load = async (body: string): Promise<Model> => (await loadModelText(`package M { ${body} }`)).model!;
const links = (m: Model, kind: string): string[] => requirementLinks(m, kind).map((l) => `${m.qualifiedName(l.by)} ${m.qualifiedName(l.requirement)}`.replaceAll('M::', '')).sort();

describe('`satisfy r;` with no `by` (SysML §7.21.4)', () => {
  it('is said by the part it is in', async () => {
    const m = await load('requirement r; requirement other; part v { satisfy r; }');
    expect(links(m, 'Satisfy')).toEqual(['v r']);
    expect(requirementSatisfaction(m).requirements.map((r) => r.satisfiers.map((s) => s.qualifiedName))).toEqual([['M::v'], []]);
    expect(traceabilityMatrix(m, 'PartUsage', 'RequirementUsage', 'Satisfy').links).toHaveLength(1);
    expect(buildTraceabilityMatrix(m, 'PartUsage', 'RequirementUsage', 'Satisfy').cells).toHaveLength(1);
    expect(buildRequirementsTable(m).rows[0]!.refs.satisfiedBy!.map((x) => x.label)).toEqual(['v']);
  });
  it('is said by a definition, what specialises it, and their usages', async () => {
    const m = await load('requirement r; part def V { satisfy r; } part def V2 :> V; part v : V2; part def Other; part x : Other;');
    expect(links(m, 'Satisfy')).toEqual(['V r', 'V2 r', 'v r']);
  });
  it('is said by nobody where it is in a package, is negated, or names nothing', async () => {
    const m = await load('requirement r; satisfy r; part v { not satisfy r; } part w { satisfy nothing_here; }');
    expect(links(m, 'Satisfy')).toEqual([]);
  });
  it('is one link where a `by` says it too', async () => {
    const m = await load('requirement r; part def V { satisfy r; } part v : V; satisfy r by v;');
    expect(requirementSatisfaction(m).requirements[0]!.satisfiers.map((s) => s.qualifiedName).sort()).toEqual(['M::V', 'M::v']);
  });
});

describe('`satisfy r by S::c;` where the type S has redefined c away (KerML §7.3.4.5)', () => {
  const body = (heir: string): string => `requirement r; part def C; part def S0 { part c : C; } part def S :> S0 { ${heir} } satisfy r by S::c;`;
  it('is a link in no report', async () => {
    const m = await load(body('part c2 :>> c;'));
    expect(links(m, 'Satisfy')).toEqual([]);
    expect(requirementSatisfaction(m).satisfied).toBe(0);
    expect(traceabilityMatrix(m, 'PartUsage', 'RequirementUsage', 'Satisfy').links).toEqual([]);
    expect(buildTraceabilityMatrix(m, 'PartUsage', 'RequirementUsage', 'Satisfy').cells).toEqual([]);
    expect(buildRequirementsTable(m).rows[0]!.refs.satisfiedBy).toEqual([]);
    expect(contractsOf(m)[0]!.satisfiedBy).toEqual([]);
  });
  it('and is one where S has it from its general, or gives it under its own name', async () => {
    expect(links(await load(body('part e : C;')), 'Satisfy')).toEqual(['S0::c r']);
    expect(links(await load(body('part c :>> c;')), 'Satisfy')).toEqual(['S::c r']);
  });
});

describe('`verify r;` in an objective (SysML §7.24.2)', () => {
  it('is said by the case, and by each case that has the objective from it', async () => {
    const m = await load('requirement r; requirement q; verification def C { objective { verify r; } } verification a : C; verification b :> a; verification c { objective { verify q; } } verification d;');
    expect(links(m, 'Verify')).toEqual(['C r', 'a r', 'b r', 'c q']);
    expect(buildRequirementsTable(m).rows.map((r) => r.refs.verifiedBy!.length)).toEqual([3, 1]);
  });
  it('is read beside `verify r by v;`', async () => {
    expect(links(await load('requirement r; verification v; verify r by v;'), 'Verify')).toEqual(['v r']);
  });
});

describe('a derivation connection (SysML §9.6)', () => {
  const reqs = 'private import RequirementDerivation::*; requirement a; requirement b; requirement c;';
  it('derives each `#derive` end from the `#original` one', async () => {
    const m = await load(`${reqs} #derivation connection { end #original ::> a; end #derive ::> b; end #derive ::> c; }`);
    expect(links(m, 'Derive')).toEqual(['a b', 'a c']);
    expect(buildRequirementsTable(m).rows.map((r) => r.refs.derivedFrom!.map((x) => x.label))).toEqual([[], ['a'], ['a']]);
  });
  it('is one by its definition too', async () => {
    expect(links(await load(`${reqs} connection d : Derivation { end #original ::> a; end #derive ::> b; }`), 'Derive')).toEqual(['a b']);
  });
  it('is none without the keyword or the definition, nor where an end has no role', async () => {
    expect(links(await load(`${reqs} connection { end ::> a; end ::> b; }`), 'Derive')).toEqual([]);
    expect(links(await load(`${reqs} #derivation connection { end ::> a; end #derive ::> b; }`), 'Derive')).toEqual([]);
    expect(links(await load(`${reqs} metadata def <mine> Mine; #mine connection { end #original ::> a; end #derive ::> b; }`), 'Derive')).toEqual([]);
  });
  it('has its ends by their names, where it names them in another order: no link then, and why', async () => {
    const def = `${reqs} #derivation connection def D { end #original requirement o; end #derive requirement d; }`;
    const why = async (text: string) => { const m = await load(`${def} ${text}`); return [links(m, 'Derive'), derivationsUnread(m).map((u) => u.why)]; };
    for (const text of ['connection k : D connect o ::> a to d ::> b;', 'connection k : D connect a to b;', 'connection k : D { end o ::> a; end d ::> b; }']) expect(await why(text), text).toEqual([['a b'], []]);
    for (const text of ['connection k : D connect d ::> b to o ::> a;', 'connection k : D { end d ::> b; end o ::> a; }']) {
      const [found, unread] = await why(text);
      expect(found, text).toEqual([]);
      expect(unread![0], text).toContain('another order');
    }
    // The other way round in the definition is not the other order.
    const m = await load(`${reqs} #derivation connection def D { end #derive requirement d; end #original requirement o; } connection k : D connect d ::> b to o ::> a;`);
    expect(links(m, 'Derive')).toEqual(['a b']);
  });
  it('is read beside `derive requirement b from a;`', async () => {
    expect(links(await load(`${reqs} derive requirement b from a;`), 'Derive')).toEqual(['a b']);
  });
});

it('a contract has the same links', async () => {
  const m = await load('requirement def R { subject s; attribute x = 1; require constraint { x > 0 } } requirement r : R { require constraint { x > 0 } } part v { satisfy r; } verification c { objective { verify r; } }');
  const c = contractsOf(m).find((x) => x.qualifiedName === 'M::r')!;
  expect([c.satisfiedBy, c.verifiedBy].map((xs) => xs.map((x) => x.qualifiedName))).toEqual([['M::v'], ['M::c']]);
});
