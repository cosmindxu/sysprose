/** What the reports say of an element that is named in a text, or reached through a reference: no edge of the model says it. */
import { describe, expect, it } from 'vitest';
import { coveragePercent, impactClosure, orphanReport, whereUsed } from '@api/analytics';
import { resolveFullName } from '@semantics/bind';
import { linkBudgetLines, linkBudgetReport } from '@semantics/link-budgets';
import { loadModelText } from '@text/load';

const load = async (body: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*;\n${body}\n}`, { fileName: 'm.sysml' });
  return model!;
};
const unused = async (body: string): Promise<string[]> => orphanReport(await load(body)).orphans.map((o) => o.declaredName!).sort();

describe('orphans', () => {
  it.each([
    ['accepted by a transition', 'attribute def Go; part m { exhibit state st { entry; then a; state a; transition first a accept Go then b; state b; } }'],
    ['accepted and sent by an action', 'attribute def Go; item def Went; part m { action ac { accept Go; send Went(); } }'],
    ['applied as metadata', 'metadata def Tag; metadata def Mark; #Mark part m { @Tag; }'],
    ['called in a formula', 'calc def Sq { in x : Real; return : Real = x * x; } part m { attribute s : Real = Sq(2.0); }'],
    ['named as a type in a formula', 'item def Cast; part m { attribute s = 1; constraint { s istype Cast } }'],
    ['named by a path in a guard', 'enum def Col { enum red; } part m { attribute c; exhibit state st { entry; then a; state a; transition first a if c == Col::red then b; state b; } }'],
    ['named by its alias', 'calc def Sq { in x : Real; return : Real = x * x; } alias Q for Sq; part m { attribute s : Real = Q(2.0); }'],
  ])('does not list a definition %s', async (_, body) => {
    expect(await unused(body)).toEqual([]);
  });

  it('lists what nothing names, one that names itself, and one whose name another hides', async () => {
    expect(await unused('attribute def Never; part m;')).toEqual(['Never']);
    expect(await unused('calc def Fac { in x : Real; return : Real = x * Fac(x - 1.0); } part m;')).toEqual(['Fac']);
    expect(await unused('item def Cast; part m { item Cast; attribute s = 1; constraint { s istype Cast } }')).toEqual(['Cast']);
  });
});

describe('where-used and impact', () => {
  const model = 'part def W { attribute m : Real = 2.0; attribute total : Real = m * 2.0; } part w : W; requirement R { require constraint { w.m <= 3.0 } } part x { satisfy R; } attribute m : Real = 1.0; attribute other : Real = m;';
  const used = async (body: string, name: string) => {
    const m = await load(body);
    const id = resolveFullName(m, name, null)!.id;
    return { direct: whereUsed(m, id), all: impactClosure(m, id, 9), name: (i: string) => m.qualifiedName(i) };
  };

  it('follow the names in formulas, each to what it means where it stands', async () => {
    const { direct, all } = await used(model, 'P::W::m');
    expect(direct.usedBy.map((u) => u.qualifiedName).filter((n) => n.startsWith('P::')).sort()).toEqual(['P::R', 'P::W::total']);
    expect(all.impacted.map((i) => i.element.qualifiedName).sort()).toEqual(['P::R', 'P::W::total', 'P::x']);
    expect([all.truncated, all.unresolvedNames]).toEqual([false, 0]);
  });

  it('say that a name was not found', async () => {
    const { all } = await used('part def W { attribute m : Real = 2.0; } part w : W; constraint { v.m <= 3.0 }', 'P::W::m');
    expect(all.unresolvedNames).toBe(1);
  });

  it.each([
    ['in the definition that has the parts', 'part def H { part a : W; part b : W; connect a.p to b.p; } part h : H;', 'P::H', 'ConnectionUsage'],
    ['in the package', 'part a : W; part b : W; interface a.p to b.p;', 'P', 'InterfaceUsage'],
    ['in a part, through a reference (::>)', 'part h { part a : W; part b : W; ref part r ::> a; connect r.p to b.p; }', 'P::h', 'ConnectionUsage'],
    ['through a reference (=)', 'part h { part a : W; part b : W; ref part r : W = a; connect r.p to b.p; }', 'P::h', 'ConnectionUsage'],
    ['through a special of the type', 'part def V :> W; part h { part a : V; part b : V; bind a.p = b.p; }', 'P::h', 'BindingConnectorAsUsage'],
    ['one step further in', 'part def C { part w : W; } part h { part c : C; part b : W; flow c.w.p to b.p; }', 'P::h', 'Flow'],
  ])('find a connection to a port that comes from the type, %s', async (_, body, by, via) => {
    const { direct, all, name } = await used(`port def Pt; part def W { port p : Pt; } ${body}`, 'P::W::p');
    const row = direct.references.find((r) => r.via === via);
    expect(row?.relatedElements.map((e) => e.qualifiedName)).toEqual([by]);
    expect(direct.usedBy.map((u) => u.qualifiedName)).toEqual(['P::Pt', by]);
    expect(all.impacted.slice(0, 2).map((i) => `${i.depth} ${i.via} ${name(i.element.id)}`)).toEqual(['1 FeatureTyping P::Pt', `1 ${via} ${by}`]);
  });

  it('give the port at the other end, and the connection to who asks for the part in its path', async () => {
    const body = 'part def W { port p; } part def V { port q; } part h { part a : W; part b : V; connect a.p to b.q; }';
    expect((await used(body, 'P::W::p')).direct.usedBy.map((u) => u.qualifiedName)).toEqual(['P::V::q', 'P::h']);
    expect((await used(body, 'P::h::a')).direct.references.map((r) => r.via)).toEqual(['FeatureTyping', 'ConnectionUsage']);
  });

  it('say where a name is that was not found, also in what is kept as it stands', async () => {
    const { direct } = await used('part def W { attribute m : Real = 2.0; } part w : W; part x { constraint c { v.m <= 3.0 } }', 'P::W::m');
    expect(direct.notFollowed.map((n) => [n.name, n.in.qualifiedName])).toEqual([['v.m', 'P::x::c']]);
  });

  it.each([
    ['::>', 'ref part r : A ::> a;', 'connect r.p to b.p;'],
    ['=', 'ref part r : A = a;', 'interface r.p to b.p;'],
    ['the other way round', 'ref part r : A ::> a;', 'connect b.p to r.p;'],
    ['a reference to a reference', 'ref part q : A ::> a; ref part r : A = q;', 'connect r.p to b.p;'],
  ])('find a connection written through a reference (%s)', async (_, ref, link) => {
    const m = await load(`port def PD; part def A { port p : PD; } part s { part a : A { port :>> p; } part c : A { port :>> p; } part b : A { port :>> p; } ${ref} ${link} }`);
    const port = (part: string) => m.children(resolveFullName(m, `P::s::${part}`, null)!.id).find((c) => c.eClass === 'PortUsage')!.id;
    expect(whereUsed(m, port('a')).usedBy.map((u) => u.id)).toContain(port('b'));
    expect(whereUsed(m, port('c')).usedBy.map((u) => u.id)).not.toContain(port('b'));
  });
});

it('says 100 % of all requirements only, and 0 % of none', () => {
  expect([[199, 200], [200, 200], [1, 300], [0, 300], [0, 0], [2, 3]].map(([satisfied, total]) => coveragePercent({ satisfied: satisfied!, total: total! }))).toEqual([99, 100, 1, 0, 0, 66]);
});

describe('link budgets', () => {
  const NET = `part def A { out port p1; } part def B { in port p2; }
    part def Net { part a : A; part b : B; connection l connect a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute capacity = 100; attribute unit = "kB/s"; } } }
    part sys { part a : A; part b : B; flow h from a.p1 to b.p2 { @SysproseVerification::LinkBudget { attribute demand = 50; attribute unit = "kB/s"; } }`;

  it('gives one row to a link and the redefinition that carries its budget on', async () => {
    const m = await load(`${NET} part n : Net { connection :>> l { doc /* here */ } } allocate h to Net::l; }`);
    const r = await linkBudgetReport(m);
    expect(r.rows.map((l) => l.verdict)).toEqual(['proved']);
  }, 60_000);

  it('says of a part which links it has by its type', async () => {
    const m = await load(`${NET} part n1 : Net; allocate h to n1.l; }`);
    const r = await linkBudgetReport(m, { element: resolveFullName(m, 'P::sys::n1', null)!.id });
    expect(r.rows).toEqual([]);
    expect(r.inherited).toEqual(['P::Net::l']);
    expect(linkBudgetLines(r, 'm').join('\n')).toMatch(/not judged here: .*P::Net::l by its type/);
  }, 60_000);
});
