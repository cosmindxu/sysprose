/**
 * The `~` of a port, read once: a conjugated typing is of the port's type (SysML v2 §7.12.3, `port p : ~P;` is
 * `port p : P::'~P';`), so a port that redefines or subsets another has the types of both, and saying `~P` twice is
 * `~P`. Types that give a feature both directions are said, never chosen between.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';
import { serializeElement } from '../../src/text/serializer';
import { icdLines, icdReport } from '../../src/semantics/icd';
import { conjugationConflict, directedFeaturesOf, portConjugated } from '../../src/semantics/port-conformance';
import { buildDiagram } from '../../src/diagram/build';
import type { Model } from '@core/index';

/** Without the library, which takes most of a load's time and which nothing here names. */
const loadModelText = (text: string) => loadText(text, { library: 'none' });
const DEFS = `item def Cmd; item def Ack;
  port def D0 { out item x : Cmd; } port def D1 :> D0 { in item back : Ack; } port def E0 { out item e : Cmd; }
  part def K0 { port p : ~D0; } part def K1 { port q : ~D0; } part def K2 { port q : D0; }`;

interface Read { model: Model; codes: (name: string) => string[]; messages: string[] }
async function read(text: string): Promise<Read> {
  const { model, report } = await loadModelText(`package P { ${DEFS} ${text} }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual([]);
  const said = report.diagnostics.filter((d) => d.severity === 'warning');
  return { model: model!, messages: said.map((d) => d.message), codes: (name) => said.filter((d) => d.message.includes(name)).map((d) => d.code!.split('/').pop()!) };
}
const port = (m: Model, owner: string, name = 'p') => {
  const o = m.all().find((e) => e.declaredName === owner)!;
  return m.children(o.id).find((e) => e.eClass === 'PortUsage' && (e.declaredName === name || e.declaredName === undefined))!.id;
};
const text = (m: Model): string => m.roots().filter((r) => r.attrs.isLibrary !== true).map((r) => serializeElement(m, r.id, 0)).join('\n');
const dirs = (m: Model, id: string) => directedFeaturesOf(m, id).map((f) => `${f.contradicts ? 'both' : f.direction} ${f.name}`).sort();

describe('the `~` of a port that redefines or subsets another (§7.12.3)', () => {
  const FLOW = `action def F0 { out o : Cmd; } action def F1 { in i : Cmd; }`;
  const sys = (def: string, end = 'K1') => `${def} ${FLOW} part sys { part c0 : K; part c1 : ${end};
    action fn0 : F0; allocate fn0 to c0; action fn1 : F1; allocate fn1 to c1; flow fl of Cmd from fn0.o to fn1.i;
    connection ln connect c0.p to c1.q; allocate fl to ln; }`;
  const REDEFINITIONS: [string, string][] = [
    ['`:>>` by the same conjugated definition', 'part def K :> K0 { port :>> p : ~D0; }'],
    ['`:>` by the same conjugated definition', 'part def K :> K0 { port p :> K0::p : ~D0; }'],
    ['a named redefinition', 'part def K :> K0 { port p :>> K0::p : ~D0; }'],
    ['no type of its own', 'part def K :> K0 { port :>> p; }'],
    ['two levels', 'part def M :> K0 { port :>> p : ~D0; } part def K :> M { port :>> p : ~D0; }'],
    ['two levels, one with no type', 'part def M :> K0 { port :>> p; } part def K :> M { port :>> p : ~D0; }'],
    ['three levels', 'part def M :> K0 { port :>> p : ~D0; } part def N :> M { port :>> p : ~D0; } part def K :> N { port :>> p : ~D0; }'],
    ['the inherited port alone', 'part def K :> K0;'],
  ];
  for (const [what, def] of REDEFINITIONS) {
    it(`${what}: it is ~D0, an \`in\` meets an \`in\`, and check and icd say so`, async () => {
      const r = await read(sys(def));
      const end = r.model.all().find((e) => e.declaredName === 'ln')!.source![0]!;
      expect(portConjugated(r.model, end)).toBe(true);
      expect(dirs(r.model, end)).toEqual(['in x']);
      expect(r.codes('P::sys::ln')).toContain('connection-compatibility');
      const icd = icdReport(r.model);
      expect(icd.rows.find((x) => x.connection.endsWith('::ln'))).toMatchObject({ status: 'UNCARRIED', ends: [{ portDefinition: 'D0', conjugated: true }, { conjugated: true }] });
      expect(icd.verdict.exitCode).toBe(1);
    });
    it(`${what}: joined to a D0 it conforms, and nothing is said`, async () => {
      const r = await read(sys(def, 'K2').replace('fn0.o to fn1.i', 'fn1.o to fn0.i').replace('fn0 : F0', 'fn0 : F1').replace('fn1 : F1', 'fn1 : F0'));
      expect(r.messages.filter((m) => /ln|Port/.test(m))).toEqual([]);
      expect(icdReport(r.model).rows.find((x) => x.connection.endsWith('::ln'))!.status).toBe('CONSISTENT');
    });
  }

  it('a conjugated definition reverses what it inherits too, over the conjugate of its general', async () => {
    const r = await read('part def K :> K0 { port :>> p : ~D1; }');
    expect(dirs(r.model, port(r.model, 'K'))).toEqual(['in x', 'out back']);
    expect(r.messages).toEqual([]);
  });

  it('what is written in the port keeps its direction, and so does what a port redefining it inherits', async () => {
    const r = await read('part def L { port p : ~D0 { out item own : Cmd; } } part def K :> L { port :>> p : ~D0; }');
    expect(dirs(r.model, port(r.model, 'K'))).toEqual(['in x', 'out own']);
  });

  const CONTRADICTIONS: [string, string][] = [
    ['`:>> p : D0` over `~D0`', 'part def K :> K0 { port :>> p : D0; }'],
    ['`:>> p : D1` over `~D0`', 'part def K :> K0 { port :>> p : D1; }'],
    ['`:>> p : ~D0` over `D0`', 'part def J { port p : D0; } part def K :> J { port :>> p : ~D0; }'],
    ['typed by both, `~` second', 'part def K { port p : D0, ~D0; }'],
    ['typed by both, `~` first', 'part def K { port p : ~D0, D0; }'],
    ['typed by both, two clauses', 'part def K { port p : D0 : ~D0; }'],
    ['typed by one and by the conjugate of what specialises it', 'part def K { port p : D0, // no ~ here\n ~D1; }'],
    ['through an untyped port between', 'part def M :> K0 { port :>> p; } part def K :> M { port :>> p : D0; }'],
  ];
  for (const [what, def] of CONTRADICTIONS) {
    it(`${what}: the types contradict, which is said and not settled`, async () => {
      for (const end of ['K1', 'K2']) {
        const r = await read(sys(def, end));
        const p = port(r.model, 'K');
        expect(conjugationConflict(r.model, p)?.feature).toBe('x');
        expect(conjugationConflict(r.model, p)?.types[0]).toMatch(/^D[01]$/);
        expect(conjugationConflict(r.model, p)?.types[1]).toMatch(/^~D[01]$/);
        expect(r.messages.filter((m) => /^Port "K::p|^Port "K|«PortUsage»/.test(m) || /is typed by D/.test(m)).length).toBeGreaterThan(0);
        expect(r.codes('Port "')).toEqual(['port-direction']); // once, not at each port that inherits it
        expect(r.codes('P::sys::ln')).toContain('connection-compatibility');
        const icd = icdReport(r.model);
        expect(icd.rows.find((x) => x.connection.endsWith('::ln'))!.status).toBe('UNCARRIED');
        expect(icdLines(icd, 'm').join('\n')).toMatch(/ : D[01] and ~D[01], which contradict/);
      }
    });
    it(`${what}: saved and loaded as written`, async () => {
      const r = await read(def);
      const again = await loadModelText(text(r.model));
      expect(text(again.model!)).toBe(text(r.model));
      expect(dirs(again.model!, port(again.model!, 'K'))).toEqual(dirs(r.model, port(r.model, 'K')));
      expect(conjugationConflict(again.model!, port(again.model!, 'K'))?.feature).toBe('x');
    });
  }

  it('two unrelated types, one conjugated, contradict nothing: each reverses its own', async () => {
    for (const [def, want] of [['D0, ~E0', ['in e', 'out x']], ['~D0, E0', ['in x', 'out e']], ['~D0, ~E0', ['in e', 'in x']]] as const) {
      const r = await read(`part def K { port p : ${def}; }`);
      expect(r.messages).toEqual([]);
      expect(dirs(r.model, port(r.model, 'K'))).toEqual(want);
      const again = await loadModelText(text(r.model));
      expect(dirs(again.model!, port(again.model!, 'K'))).toEqual(want);
    }
  });

  it('nothing with an opposite direction, nothing contradicted: `inout` is its own conjugate', async () => {
    const r = await read('port def B { inout item b : Cmd; } part def K { port p : B, ~B; }');
    expect(r.messages).toEqual([]);
    expect(dirs(r.model, port(r.model, 'K'))).toEqual(['inout b']);
  });

  it('the end of an interface definition redefined by the same conjugate asks for the conjugate', async () => {
    const r = await read(`interface def I { end port a : ~D0; end port b : D0; } interface def J :> I { end port :>> a : ~D0; end port :>> b : D0; }
      part def K :> K0 { port :>> p : ~D0; } part k : K; part s : K2; interface ok : J connect k.p to s.q; interface turned : J connect s.q to k.p;`);
    expect(r.codes('P::ok')).toEqual([]);
    expect(r.codes('P::turned')).toContain('interface-end-conformance');
  });

  it('a binding of the redefining port to a plain one is reported, to a conjugated one not', async () => {
    const r = await read('part def K :> K0 { port :>> p : ~D0; part in1 : K1; part in2 : K2; bind p = in1.q; bind p = in2.q; }');
    expect(r.messages.filter((m) => /relates the conjugated port/.test(m))).toHaveLength(1);
  });

  it('the diagram draws `~` on it, written or inherited', async () => {
    const r = await read('part def K :> K0 { port :>> p : ~D0; } part def L :> K0 { port :>> p; } part def N { port p : D0; }');
    const nodes = buildDiagram(r.model, 'general').nodes;
    const of = (name: string) => (nodes.find((n) => n.label === name)!.data as { ports: { conjugated: boolean }[] }).ports.map((p) => p.conjugated);
    expect([of('K0'), of('K'), of('L'), of('N')]).toEqual([[true], [true], [true], [false]]);
  });

  it('types that turn a nested port both ways contradict each other in its features', async () => {
    const NEST = 'port def DN { port inner : D0; } part def N0 { port p : ~DN; } part def N2 { port q : DN; } part def N3 { port q : ~DN; }';
    const con = (def: string) => read(`${NEST} ${def} part sys { part c0 : K; part c1 : N2; part c2 : N3; connection ln connect c0.p to c1.q; connection ln2 connect c0.p to c2.q; }`);
    for (const def of ['part def K :> N0 { port :>> p : DN; }', 'part def K { port p : DN, ~DN; }', 'port def DM :> DN; part def K :> N0 { port :>> p : DM; }']) {
      const r = await con(def);
      expect(r.messages.filter((m) => m.startsWith('Port "') && /is typed by .*(DN|DM)/.test(m) && m.includes('`inner.x`')), def).toHaveLength(1);
      expect(icdLines(icdReport(r.model), 'm').join('\n')).toMatch(/c0::p : .* and ~?D[NM], which contradict/);
      // Neither connection is found good or bad by a direction the port has both ways.
      for (const ln of ['P::sys::ln"', 'P::sys::ln2"']) expect(r.messages.filter((m) => m.includes(ln)).map((m) => /c0::p is typed by .*, so `inner\.x` is `in` by one and `out` by the other/.test(m)), ln).toEqual([true]);
    }
    const same = await con('part def K :> N0 { port :>> p : ~DN; }');
    expect(same.messages.filter((m) => m.includes('inner.x`') && m.includes('is typed by'))).toEqual([]);
    expect(same.messages.filter((m) => m.includes('P::sys::ln"'))).toEqual([]);
  });
});
