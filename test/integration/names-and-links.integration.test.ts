/**
 * Small things the readers of names, of links and of ports in ports said nothing of, or said wrongly.
 *
 * What is right is worked out here by the standard: SysML v2 §7.21.2 (`require c;` takes in a constraint), §7.21.4 (`satisfy r;` is
 * said by the part it is in), §7.24.2 (`verify r;` in an objective is said by the case), §7.12.3 and §8.4.8.1 (`~` turns the directed
 * features of the port definition it stands before, and a port in it has no direction).
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { serializeModel } from '@text/serializer';
import { validate } from '@validation/index';
import { buildDiagram } from '@diagram/build';
import { requirementLinks } from '@semantics/requirement-links';
import { variabilityReport } from '../../src/semantics/variability';
import { refinementReport, verifyModel } from '../../src/api/verification';

const load = async (body: string) => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!;

describe('a name after require or assume that names nothing', () => {
  const T = 'part def T { attribute m : Real = 1.0; } part t : T;';
  it.each(['require', 'assume'])('is said by check, after `%s`', async (word) => {
    const m = await load(`${T} requirement r { subject s : T; ${word} nowhere; require constraint { s.m <= 5.0 } } satisfy r by t;`);
    expect(validate(m).map((i) => i.message).filter((x) => x.includes('nowhere')).join()).toContain('`nowhere` names nothing here');
  });
  it('is no promise written elsewhere', async () => {
    const m = await load(`${T} requirement r { subject s : T; require nowhere; } satisfy r by t;`);
    const [row] = (await verifyModel(m, { engine: 'smt' })).results;
    expect(row!.verdict).toBe('inconclusive');
    expect(row!.detail).toContain('`nowhere` names nothing here');
  });
  it('one that names a constraint is taken in as before', async () => {
    const m = await load(`${T} constraint c { t.m <= 5.0 } requirement r { subject s : T; require c; } satisfy r by t;`);
    expect(validate(m).filter((i) => i.message.includes('names nothing'))).toEqual([]);
  });
});

describe('variability: a flow at a port in a port', () => {
  const family = (typed: string, from: string) =>
    `item def I; port def QO { out item x : I; } port def QI { in item x : I; } port def PD { out item y : I; in item z : I; port q : QO; port r : QI; }
     part def A { port p : ${typed}; } part def B { port p : PD; } part def F { variation part eng : A { variant part e1 : A; variant part e2 : A; } part b : B; flow of I from eng.${from} to b.p.r.x; }`;
  const said = async (typed: string, from: string) => {
    const r = variabilityReport(await load(family(typed, from)));
    return { broken: r.diagnostics.filter((d) => d.code.endsWith('connection-broken')).length > 0, open: r.diagnostics.some((d) => d.code.endsWith('flow-not-read') && d.message.includes('is not decided')) };
  };
  it.each([
    ['PD', 'p.q.x', false, false],
    ['PD', 'p.r.x', false, false], // broken in the family itself: `check` says so
    // The `~` of p does not turn q (§8.4.8.1), and another reading of §7.12.1 has it that it does.
    ['~PD', 'p.q.x', false, true],
    ['~PD', 'p.r.x', false, true],
    ['PD, ~PD', 'p.q.x', false, true],
    ['PD, ~PD', 'p.y', true, false],
  ])('port p : %s, from %s', async (typed, from, broken, open) => expect(await said(typed, from)).toEqual({ broken, open }));
});

describe('diagrams draw the links the checks read', () => {
  const drawn = async (body: string, view: 'requirement' | 'general' | 'case') => {
    const m = await load(body);
    return buildDiagram(m, view).edges.filter((e) => /^(?:satisfy|verify|derive)$/.test(e.kind)).map((e) => `${m.qualifiedName(e.source)} ${e.kind} ${m.qualifiedName(e.target)}`).sort();
  };
  const R = 'requirement def R; requirement r : R; requirement r2 : R;';
  it('`satisfy r;` in a part', async () => {
    for (const view of ['requirement', 'general'] as const) {
      expect(await drawn(`${R} part p { satisfy r; }`, view)).toEqual(['P::p satisfy P::r']);
      expect(await drawn(`${R} part p; satisfy r by p;`, view)).toEqual(['P::p satisfy P::r']);
    }
  });
  it('`verify r;` in an objective', async () => {
    expect(await drawn(`${R} verification v { objective { verify r; } }`, 'case')).toEqual(['P::v verify P::r']);
  });
  it('none to a part its type has redefined away', async () => {
    const m = `${R} part def C; part def S0 { part c : C; } part def S :> S0 { part d :>> c; } satisfy r by S::c;`;
    const model = await load(m);
    expect(await drawn(m, 'requirement')).toEqual(requirementLinks(model, 'Satisfy').map((l) => `${model.qualifiedName(l.by)} satisfy ${model.qualifiedName(l.requirement)}`));
  });
  it('each edge has an id of its own', async () => {
    const m = await load(`${R} part def D { satisfy r; } part d1 : D; part d2 : D;`);
    const ids = buildDiagram(m, 'requirement').edges.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(1);
  });
});

describe('`satisfy r by s.c` is of the c that s has', () => {
  it.each([
    'part def S :> S0 { part :>> c { attribute :>> y = 9.0; } } part s : S;',
    'part def S :> S0 { part :>> c { attribute :>> y = 9.0; } } part def S9 :> S; part s : S9;',
    'part s : S0 { part :>> c { attribute :>> y = 9.0; } }',
  ])('%s', async (written) => {
    const m = await load(`part def C { attribute y : Real; } part def S0 { part c : C; } ${written} requirement r; satisfy r by s.c;`);
    const [link] = requirementLinks(m, 'Satisfy');
    expect(m.children(link!.by).some((a) => a.attrs.value === 9)).toBe(true);
  });
});

describe('`#refinement dependency from p to a;` (§9.3.2.2.3: p is the more precise of the two)', () => {
  const model = (from: string) =>
    `private import ModelingMetadata::*; part def C { attribute y : Real; } requirement a { subject c : C; require constraint { c.y <= 5.0 } }
     requirement p { subject c : C; require constraint { c.y <= 4.0 } } requirement q { subject c : C; require constraint { c.y <= 6.0 } } ${from}`;
  it('is a link', async () => {
    const m = await load(model('#refinement dependency from p to a;'));
    expect(requirementLinks(m, 'Refine').map((l) => [m.qualifiedName(l.by), m.qualifiedName(l.requirement)])).toEqual([['P::p', 'P::a']]);
    expect(requirementLinks(await load(model('dependency from p to a;')), 'Refine')).toEqual([]);
  });
  it.each([['p', 'refined'], ['q', 'not-refined']])('from %s it is %s', async (from, outcome) => {
    const report = await refinementReport(await load(model(`#refinement dependency from ${from} to a;`)), { via: 'refine' });
    expect(report.groups.map((g) => g.outcome)).toEqual([outcome]);
  });
});

describe('save keeps which part a `satisfy` names', () => {
  // S has redefined c away, so `S::c` names none; `S0::c` is every S0's. And `s::d` is of s alone.
  const T = 'part def C; part def S0 { part c : C; part d : C; } part def S :> S0 { part c2 :>> c; } part s : S; requirement r;';
  it.each(['S::c', 'S0::c', 's::d', 's.d'])('%s', async (by) => {
    // Without the library, which the text of a save would have in it.
    const own = async (text: string) => (await loadModelText(text, { library: 'none' })).model!;
    const saved = serializeModel(await own(`package P { ${T} satisfy r by ${by}; }`));
    expect(saved).toContain(`satisfy r by ${by};`);
    expect(requirementLinks(await own(saved), 'Satisfy').length).toBe(by === 'S::c' ? 0 : 1);
  });
});

describe('a requirement declared in the `verify` of an objective (§7.24.2)', () => {
  // c1 has 5.0: it keeps q0 and breaks Bad.
  const judged = async (objective: string) => {
    const m = await load(`part def C { attribute m : Real = 5.0; } requirement def Bad { subject c : C; require constraint { c.m <= 1.0 } } part c1 : C;
      requirement q0 { subject c = c1; require constraint { c.m <= 10.0 } } requirement q1 { subject c = c1; require constraint { c.m <= 2.0 } }
      verification w { subject v = c1; objective { ${objective} } }`);
    return (await verifyModel(m, { engine: 'smt' })).cases.cases[0]!;
  };
  it('is a requirement, and is said not to be read', async () => {
    const w = await judged('verify requirement q2 : Bad;');
    expect(w.verdict).toBe('inconclusive');
    expect(w.detail).toContain('`q2` is declared in the `verify` itself');
    expect(w.detail).not.toContain('is not a requirement');
  });
  it('keeps the case from passing by the others', async () => {
    const w = await judged('verify q0; verify requirement q2 : Bad;');
    expect([w.verdict, w.facet, w.code]).toEqual(['inconclusive', 'inconclusive', 'verification/no-property']);
    expect(w.detail).toContain('1 obligation(s) discharged, and 1 `verify` statement(s) on it not checked');
  });
  it('and not from failing by them', async () => {
    expect((await judged('verify q1; verify requirement q2 : Bad;')).verdict).toBe('fail');
  });
  it('and a case all of whose requirements are read passes', async () => {
    expect((await judged('verify q0;')).verdict).toBe('pass');
  });
});
