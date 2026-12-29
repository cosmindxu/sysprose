/** `connectivity`: a port joined under another name of it, or of the part that has it, is joined, and no other port is. */
import { describe, expect, it } from 'vitest';
import { connectivityReport } from '../../src/api/analytics';
import { loadModelText } from '../../src/text/load';

/** The ports found loose in parts, and those joined nowhere. */
async function loose(body: string): Promise<{ usages: string[]; ports: string[] }> {
  const model = (await loadModelText(`package M { port def P; part def B { port q : P; } part b : B; part def D { port p : P; } ${body} }`)).model!;
  const r = connectivityReport(model);
  expect(r.unreconciledPorts).toEqual([]);
  const short = (x: string): string => x.replaceAll('M::', '');
  return { usages: r.unconnectedPortUsages.map((o) => `${short(o.part.qualifiedName)} ${short(o.port.qualifiedName)}`).sort(), ports: r.unconnectedPorts.map((x) => short(x.qualifiedName)).sort() };
}
const NONE = { usages: [], ports: [] };

describe('another name of the port', () => {
  it.each([
    ['a redefinition of the same name', 'part def E :> D { port :>> p; } part a : E; connect a.p to b.q;'],
    ['a redefinition under a new name', 'part def E :> D { port s :>> p; } part a : E; connect a.s to b.q;'],
    ['a redefinition in the part', 'part a : D { port s :>> p; } connect a.s to b.q;'],
    ['a subset', 'part def E { port p : P; port s :> p; } part a : E; part d : D; connect a.s to b.q; connect d.p to b.q;'],
    ['what it subsets', 'part def E { port p : P; port s :> p; } part a : E; part d : D; connect a.p to b.q; connect d.p to b.q;'],
    ['a connection of the general, over a part redefined', 'part def S { part a : D; part c : B; connect a.p to c.q; } part def T :> S { part :>> a { port :>> p; } } part t : T; connect t.a.p to b.q;'],
  ])('%s', async (_, body) => expect(await loose(body)).toEqual(NONE));
  it('says nothing of the port in another part', async () => {
    expect(await loose('part def E :> D { port :>> p; } part a : E; part d : D; connect a.p to b.q;')).toEqual({ usages: ['d D::p'], ports: [] });
    expect(await loose('part def E :> D { port :>> p; } part a : E; part d : D; connect d.p to b.q;')).toEqual({ usages: ['a D::p', 'a E::«PortUsage»'], ports: ['E::«PortUsage»'] });
  });
  it('leaves another value of a port of several loose', async () => {
    const at = await loose('part def E { port r : P [2]; port s :> r; port t :> r; } part a : E; part d : D; connect a.s to b.q; connect d.p to b.q;');
    expect(at).toEqual({ usages: ['a E::t'], ports: ['E::t'] });
  });
});

describe('another name of the part', () => {
  it.each([
    ['a subset', 'part a : D; ref part r :> a; connect r.p to b.q;'],
    ['a reference', 'part a : D; ref part r : D ::> a; connect r.p to b.q;'],
    ['a value', 'part a : D; ref part r : D = a; connect r.p to b.q;'],
    ['a binding', 'part a : D; ref part r : D; bind r = a; connect r.p to b.q;'],
    ['the part, for its other name', 'part a : D; ref part r : D = a; connect a.p to b.q;'],
  ])('%s', async (_, body) => expect(await loose(body)).toEqual(NONE));
  it('says nothing of a part that is another one', async () => {
    expect(await loose('part a : D; part c : D; ref part r :> a; connect r.p to b.q;')).toEqual({ usages: ['c D::p'], ports: [] });
    // A part of a package may have many values, one in a definition has one (SysML §7.6.3).
    expect((await loose('part a : D; ref part r :> a; ref part s :> a; connect r.p to b.q;')).usages).toEqual(['s D::p']);
    expect((await loose('part def S { part a : D; ref part r :> a; ref part s :> a; part c : B; connect r.p to c.q; } part x : S; connect x.a.p to b.q;')).usages).toEqual([]);
    expect((await loose('part a : D [2]; ref part r :> a; ref part s :> a; connect r.p to b.q;')).usages).toEqual(['s D::p']);
  });
});
