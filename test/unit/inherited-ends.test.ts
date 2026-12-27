/**
 * A connection that redefines or subsets another and writes no ends has the other's ("at least two end features (which may
 * be owned or inherited)", SysML v2 §7.13.2), as its owner has them: for the check and for every reader of the ends.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';
import { serializeElement } from '../../src/text/serializer';
import { connectorEndsOf } from '../../src/semantics/connectors';
import { icdReport } from '../../src/semantics/icd';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { buildDiagram } from '../../src/diagram/build';
import type { ElementRecord, Model } from '@core/index';

/** Without the library, which takes most of a load's time and which nothing here names. */
const loadModelText = (text: string) => loadText(text, { library: 'none' });
const DEFS = `item def Msg; port def PO { out item m : Msg; } port def PI { in item m : Msg; } port def Wide :> PI { attribute w; }
  part def A { port p1 : PO; } part def A2 :> A; part def B { port p2 : PI; }`;
const NET = `part def Net { part a1 : A; part b1 : B; attribute cap; connection l connect a1.p1 to b1.p2 { attribute cap = 9; } }`;

const load = async (text: string): Promise<{ model: Model; said: { code: string; severity: string; message: string }[] }> => {
  const { model, report } = await loadModelText(`package P { ${DEFS} ${text} }`);
  return { model: model!, said: report.diagnostics.map((d) => ({ code: d.code!, severity: d.severity, message: d.message })) };
};
const text = (m: Model): string => m.roots().filter((r) => r.attrs.isLibrary !== true).map((r) => serializeElement(m, r.id, 0)).join('\n');
/** The connection owned by `owner`, and its ends by qualified name. */
const linkIn = (m: Model, owner: string): ElementRecord => m.children(m.all().find((e) => e.declaredName === owner)!.id).find((e) => ['ConnectionUsage', 'InterfaceUsage'].includes(e.eClass))!;
const ends = (m: Model, owner: string): string[] => connectorEndsOf(m, linkIn(m, owner).id).map((id) => m.qualifiedName(id));

describe('a connection with no ends of its own has those it inherits (§7.13.2)', () => {
  const CASES: [string, string, string[]][] = [
    ['`:>>` in a specialisation', `${NET} part def Small :> Net { connection :>> l { attribute c = 5; } }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['a named redefinition', `${NET} part def Small :> Net { connection k :>> l; }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['`:>`, a subset of it', `${NET} part def Small :> Net { connection k :> l; }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['in a usage', `${NET} part Small : Net { connection :>> l { attribute c = 5; } }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['two levels, neither with ends', `${NET} part def Mid :> Net { connection :>> l; } part def Small :> Mid { connection :>> l { attribute c = 5; } }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['declared before what it redefines', `part def Small :> Net { connection :>> l; } ${NET}`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['the owner redefines a part it joins', `${NET} part def Small :> Net { part a1 :>> Net::a1 : A2; connection :>> l; }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['an interface', `interface def I { end port x : PO; end port y : PI; } part def Net { part a1 : A; part b1 : B; interface l : I connect x ::> a1.p1 to y ::> b1.p2; } part def Small :> Net { interface :>> l; }`, ['P::Small::a1::p1', 'P::Small::b1::p2']],
    ['ends that are parts', `part def Net { part a1 : A; part b1 : B; connection l connect a1 to b1; } part def Small :> Net { connection :>> l; }`, ['P::Small::a1', 'P::Small::b1']],
    ['quoted names', `part def Net { part 'a 1' : A; part 'b.1' : B; connection l connect 'a 1'.p1 to 'b.1'.p2; } part def Small :> Net { connection :>> l; }`, ['P::Small::a 1::p1', 'P::Small::b.1::p2']],
  ];
  for (const [what, src, want] of CASES) {
    it(`${what}`, async () => {
      const { model, said } = await load(src);
      expect(said.filter((d) => d.severity !== 'info')).toEqual([]);
      expect(said.filter((d) => d.code === 'validation/connector-endpoints')).toEqual([]);
      expect(ends(model, 'Small')).toEqual(want);
    });
    it(`${what}: saved as written, and read again the same`, async () => {
      const { model } = await load(src);
      const saved = text(model);
      expect((saved.match(/connect /g) ?? []).length).toBe((src.match(/connect /g) ?? []).length);
      const reopened = (await loadModelText(saved)).model!;
      expect(ends(reopened, 'Small')).toEqual(want);
      expect(text(reopened)).toBe(saved);
    });
  }

  it('ends of its own count: two, whatever it redefines; one alone is an error still', async () => {
    const { model, said } = await load(`${NET} part def Small :> Net { part a9 : A; connection :>> l connect a9.p1 to b1.p2; }`);
    expect(ends(model, 'Small')).toEqual(['P::Small::a9::p1', 'P::Small::b1::p2']);
    expect(said.filter((d) => d.severity === 'error')).toEqual([]);
    const one = await load(`${NET} part def Small :> Net { part a9 : A; connection :>> l { end ::> a9; } }`);
    expect(connectorEndsOf(one.model, linkIn(one.model, 'Small').id).map((id) => one.model.qualifiedName(id))).toEqual(['P::Small::a9']);
  });

  it('a connection that inherits none is the error it was', async () => {
    for (const src of ['part def N { connection l; }', 'part def N { connection l; } part def S :> N { connection :>> l; }']) {
      expect((await load(src)).said.filter((d) => d.code === 'validation/connector-endpoints').every((d) => d.severity === 'error')).toBe(true);
      expect((await load(src)).said.filter((d) => d.code === 'validation/connector-endpoints').length).toBeGreaterThan(0);
    }
  });

  it('ends written in the body, and three of them', async () => {
    const body = await load(`part def Net { part a1 : A; part b1 : B; connection l { end ::> a1; end ::> b1; } } part def Small :> Net { connection :>> l; }`);
    expect(body.said.filter((d) => d.severity === 'error')).toEqual([]);
    expect(ends(body.model, 'Small')).toHaveLength(2);
    const three = await load(`part def Net { part a1 : A; part b1 : B; part b2 : B; connection l connect (a1, b1, b2); } part def Small :> Net { connection :>> l; }`);
    expect(three.said.filter((d) => d.severity === 'error')).toEqual([]);
    expect(ends(three.model, 'Small')).toHaveLength(3);
  });

  it('the check of the ports reads them, as it reads ends written out', async () => {
    const said = async (tail: string) =>
      (await load(`part def Net { part a1 : A; part a2 : A; connection l connect a1.p1 to a2.p1; } part def Small :> Net { connection k :>> l${tail}; }`)).said
        .filter((d) => d.code === 'validation/connection-compatibility').map((d) => d.message);
    expect(await said('')).toHaveLength(2);
    expect(await said('')).toEqual(await said(' connect a1.p1 to a2.p1'));
  });

  it('icd, links and the diagram read them, and what is allocated to the one it redefines is on it', async () => {
    const C = '@SysproseVerification::LinkBudget';
    const { model } = await load(`part def Net { part a1 : A; part b1 : B; connection l connect a1.p1 to b1.p2 { ${C} { attribute capacity = 5; attribute unit = "kbit/s"; } }
      flow f of Msg from a1.p1.m to b1.p2.m { ${C} { attribute demand = 4; } } allocate f to l; }
      part def Small :> Net { connection :>> l { attribute c = 5; } }`);
    const rows = icdReport(model).rows;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ ends: [{ part: 'P::Small::a1', portDefinition: 'PO' }, { part: 'P::Small::b1', portDefinition: 'PI' }], flows: [{ flow: 'P::Net::f' }], status: rows[0]!.status });
    expect((await linkBudgetReport(model)).rows[0]!.verdict).toBe('proved');
    const small = model.all().find((e) => e.declaredName === 'Small')!;
    expect(buildDiagram(model, 'interconnection', small.id).edges.filter((e) => e.elementId === linkIn(model, 'Small').id)).toHaveLength(1);
  });

  it('an end moved in the editor is written', async () => {
    const { model } = await load(`${NET} part def Small :> Net { part a9 : A; connection k :>> l; }`);
    const a9 = model.all().find((e) => e.declaredName === 'a9')!;
    model.update(linkIn(model, 'Small').id, { source: [a9.id] });
    expect(text(model)).toMatch(/connection k :>> l connect a9 to b1\.p2;/);
  });

  it('icd: a flow allocated to a link further up is not on one that joins other parts', async () => {
    const FLOWS = 'flow f of Msg from a1.p1.m to b1.p2.m; allocate f to l;';
    const net = `part def Net { part a1 : A; part b1 : B; connection l connect a1.p1 to b1.p2; ${FLOWS} }`;
    const of = async (tail: string, name: string) => {
      const { model } = await load(`${net} ${tail}`);
      return icdReport(model).rows.find((r) => r.connection.startsWith(`P::${name}::`))!;
    };
    const moved = 'part def Small :> Net { part a9 : A; connection :>> l connect a9.p1 to b1.p2; }';
    expect((await of(`${moved} part def Smaller :> Small { connection :>> l; }`, 'Smaller')).flows).toEqual([]);
    expect((await of(`${moved} part def Smaller :> Small { connection :>> l; }`, 'Smaller')).status).not.toBe('CONSISTENT');
    expect((await of(`${moved} part def Mid :> Small { connection :>> l; } part def Smaller :> Mid { connection :>> l; }`, 'Smaller')).flows).toEqual([]);
    // What is allocated to the link whose ends it has is on it.
    const own = 'part def Small :> Net { part a9 : A; connection l :>> Net::l connect a9.p1 to b1.p2; flow g of Msg from a9.p1.m to b1.p2.m; allocate g to l; }';
    expect((await of(`${own} part def Smaller :> Small { connection :>> l; }`, 'Smaller')).flows.map((f) => f.flow)).toEqual(['P::Small::g']);
    expect((await of('part def Small :> Net { connection :>> l; } part def Smaller :> Small { connection :>> l; }', 'Smaller')).flows.map((f) => f.flow)).toEqual(['P::Net::f']);
  });

  it('its ends have the `[m]` the connection it redefines writes, and it saves none', async () => {
    const src = 'part def C { part hub; part axle [1..2] { part wheel [2]; } connection c connect [4] axle.wheel to [1] hub; } part def D :> C { part :>> axle [1]; connection :>> c; }';
    const { model, said } = await load(src);
    expect(said.filter((d) => d.code === 'validation/connector-end-multiplicity').map((d) => d.message)).toEqual([expect.stringMatching(/Connection P::D::.*written \[4\]/)]);
    expect(text(model).match(/\[4\]/g)).toHaveLength(1);
    const again = await load('part def C { part hub; part axle [2] { part wheel [2]; } connection c connect [4] axle.wheel to [1] hub; } part def D :> C { connection :>> c; }');
    expect(again.said.filter((d) => d.code === 'validation/connector-end-multiplicity')).toEqual([]);
  });
});
