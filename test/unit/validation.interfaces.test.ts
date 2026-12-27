/**
 * Interface conformance (SysML v2 §7.12.1, §7.12.2, §7.12.3, §7.16; KerML
 * §7.4.6), on parsed and library-bound models — the state a real check sees.
 *
 * Before this branch every fault below passed `check` with no finding: the
 * compatibility rule read only a port USAGE's own direction and whether the two
 * ports shared a port definition, while the spec (and v9) put directions on the
 * features of a port definition and flip them with `~`.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { parseModel, resolveConnectorFeatureChains, serializeModel } from '@text/index';
import { loadModelText } from '@text/load';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import {
  connectionCompatibility,
  connectorTypingKind,
  flowDefinitionConformance,
  flowDefinitionUnread,
  flowEndCompatibility,
  interfaceEndConformance,
  interfaceEndNotPort,
  portTyping,
  successionNonOccurrence,
} from '../../src/validation/rules-connection';
import { RULES_BY_ID } from '@validation/index';
import { effectiveDirection, endPairs } from '@semantics/port-conformance';
import type { Model } from '@core/index';

async function bound(src: string): Promise<Model> {
  const { model } = parseModel(src);
  await preloadFullLibrary();
  loadFullStandardLibrary(model);
  resolveTypeReferences(model);
  resolveConnectorFeatureChains(model);
  return model;
}

const DEFS = `
    item def Msg; item def Report;
    port def MeshPort { out item update : Msg; }
    port def GroundPort { out item report : Report; }
    interface def MeshInterface { end sender : MeshPort; end receiver : ~MeshPort; }
    part def Drone { port meshOut : MeshPort; port meshIn : ~MeshPort; port ground : GroundPort; port groundIn : ~GroundPort; }`;

const on = (m: Model, rule: { run(m: Model): { message: string }[] }, name: string) =>
  rule.run(m).filter((d) => d.message.includes(`"${name}"`)).map((d) => d.message);

describe('interface conformance', () => {
  beforeAll(async () => {
    await preloadFullLibrary();
  });

  it('G1: an interface whose related ports are of another port definition', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; interface g1 : MeshInterface connect a.ground to b.groundIn; }
}`);
    const f = on(m, interfaceEndConformance, 'P::sys::g1');
    expect(f).toHaveLength(2);
    expect(f[0]).toMatch(/end `sender : MeshPort`, which GroundPort does not specialise/);
    expect(f[1]).toMatch(/end `receiver : ~MeshPort`/);
  });

  it('G2: an interface connected the wrong way round (conjugation disagrees with the end)', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; interface g2 : MeshInterface connect a.meshIn to b.meshOut; }
}`);
    const f = on(m, interfaceEndConformance, 'P::sys::g2');
    expect(f).toHaveLength(2);
    for (const msg of f) expect(msg).toMatch(/conjugated differently/);
  });

  it('G3: two unconjugated ports whose directed features are both out do not conform (§7.12.1)', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; connection g3 connect a.meshOut to b.meshOut; }
}`);
    const f = on(m, connectionCompatibility, 'P::sys::g3');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/do not conform \(SysML v2 §7\.12\.1\): `out update : Msg`.*meets `out update`/);
  });

  describe('nested ports that go the same way: by the letter they fit, and it is said (§8.4.8.1)', () => {
    const NEST = `package P { item def Fluid; port def Tap { out item f : Fluid; out item g : Fluid; } port def Panel { port tap : Tap; }
      part def A { port a : Panel; } part def B { port b : Panel; } part def C { port c : ~Panel; }`;
    const said = async (more: string) => on(await bound(`${NEST} ${more} }`), connectionCompatibility, 'P::sys::n');

    it('names the feature at the end it is of, and what it meets at the other', async () => {
      expect(await said('part sys { part x : A; part y : B; connection n connect x.a to y.b; }')).toEqual([
        'Connection "P::sys::n" joins ports with nested ports that are not opposite in direction: `out tap.f : Fluid` of P::sys::x::a meets `out tap.f` on P::sys::y::b (3 more features). ' +
          'By the letter of the standard they fit, because a nested port has no direction (SysML v2 §8.4.8.1); usually it is a mistake all the same.',
      ]);
    });

    it('says nothing where one of the two is conjugated', async () => {
      expect(await said('part sys { part x : A; part y : C; connection n connect x.a to y.c; }')).toEqual([]);
    });

    it('says what the standard does ask first, where that is missing too', async () => {
      const both = await said(`port def Q { port tap : Tap; out item h : Fluid; } part def D { port d : Q; } part sys { part x : D; part y : D; connection n connect x.d to y.d; }`);
      expect(both).toHaveLength(1);
      expect(both[0]).toMatch(/do not conform \(SysML v2 §7\.12\.1\): `out h : Fluid` of P::sys::x::d meets `out h` on P::sys::y::d/);
      expect(both[0]).not.toContain('By the letter');
    });

    it('names the right ends for a nested feature that has no counterpart', async () => {
      const [f] = await said(`port def Tap2 { attribute k : ScalarValues::Real; out item f : Fluid; } port def Panel2 { port tap : Tap2; } part def E { port e : Panel2; }
        port def Tap3 { in item f : Fluid; } port def Panel3 { port tap : Tap3; } part def F { port e : Panel3; } part sys { part x : F; part y : E; connection n connect x.e to y.e; }`);
      expect(f).toMatch(/`undirected tap\.k : [\w:]*Real` of P::sys::y::e has no same-named feature of a conforming definition on P::sys::x::e/);
    });
  });

  it('G4: a flow whose payload conforms to neither end feature', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; flow g4 of Report from a.meshOut.update to b.meshIn.update; }
}`);
    const f = on(m, flowEndCompatibility, 'P::sys::g4');
    expect(f).toHaveLength(2);
    expect(f[0]).toMatch(/carries Report but its source .*update is Msg/);
    expect(f[1]).toMatch(/its target .*update is Msg/);
  });

  it('the canonical pair is silent under every rule', async () => {
    const m = await bound(`package P {${DEFS}
    part sys {
        part a : Drone; part b : Drone;
        interface ok : MeshInterface connect a.meshOut to b.meshIn;
        flow okFlow of Msg from a.meshOut.update to b.meshIn.update;
    }
}`);
    for (const rule of [connectionCompatibility, interfaceEndConformance, flowEndCompatibility, portTyping]) {
      expect(rule.run(m).map((d) => d.message)).toEqual([]);
    }
  });

  it('reads a feature reached through a conjugated port with its direction flipped (§7.12.3)', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; flow f of Msg from a.meshOut.update to b.meshIn.update; }
}`);
    const flow = m.all().find((e) => e.declaredName === 'f')!;
    // The implicit copy under b.meshIn stores `out` as written on MeshPort; seen through `~MeshPort` it is `in`.
    expect(effectiveDirection(m, flow.source![0])).toBe('out');
    expect(effectiveDirection(m, flow.target![0])).toBe('in');
  });

  it('a flow from an in feature into an out feature is reported on both ends', async () => {
    const m = await bound(`package P {${DEFS}
    part sys { part a : Drone; part b : Drone; flow back of Msg from b.meshIn.update to a.meshOut.update; }
}`);
    const f = on(m, flowEndCompatibility, 'P::sys::back');
    expect(f).toHaveLength(2);
    expect(f[0]).toMatch(/takes its payload from .*an `in` feature/);
    expect(f[1]).toMatch(/delivers its payload to .*an `out` feature/);
  });

  it('conformance is structural: two port definitions with matching features conform', async () => {
    const m = await bound(`package P {
    item def Msg;
    port def TxPort { out item m : Msg; }
    port def RxPort { in item m : Msg; }
    part def A { port tx : TxPort; } part def B { port rx : RxPort; }
    part sys { part a : A; part b : B; connection c connect a.tx to b.rx; }
}`);
    expect(on(m, connectionCompatibility, 'P::sys::c')).toEqual([]);
  });

  it('ports with no directed feature keep the nominal check (a port definition in common)', async () => {
    const m = await bound(`package P {
    port def PowerPort; port def DataPort;
    part def A { out port p : PowerPort; } part def B { in port q : DataPort; }
    part sys { part a : A; part b : B; connection c connect a.p to b.q; }
}`);
    expect(on(m, connectionCompatibility, 'P::sys::c')[0]).toMatch(/share no port definition/);
  });

  it('port-typing: a port typed by an item definition (§7.12.2)', async () => {
    const m = await bound(`package P {
    item def TaskingOrder;
    part def S { in port taskingIn : TaskingOrder; }
}`);
    const f = portTyping.run(m).map((d) => d.message);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/"P::S::taskingIn" is typed by TaskingOrder \(ItemDefinition\)/);
  });

  it('port-typing leaves keyword-less directed features alone: action parameters are not ports', async () => {
    const m = await bound(`package P {
    item def Order;
    action def Decide; action decide : Decide { in risk : Order; out order : Order; }
}`);
    expect(portTyping.run(m)).toEqual([]);
  });

  it('a keyword-less `out x : T;` in a port definition is one of its directed features (§7.12.1)', async () => {
    const m = await bound(`package P {
    item def Msg;
    port def TxPort { out m : Msg; }
    part def A { port tx : TxPort; port tx2 : TxPort; }
    part sys { part a : A; part b : A; connection c connect a.tx to b.tx2; }
}`);
    expect(on(m, connectionCompatibility, 'P::sys::c')[0]).toMatch(/do not conform \(SysML v2 §7\.12\.1\)/);
  });

  it('a conjugation mismatch on a port definition with no directed feature is worded as classification', async () => {
    const m = await bound(`package P {
    port def DataPort { attribute rate : ScalarValues::Real; }
    interface def Svc { end provider : DataPort; end consumer : ~DataPort; }
    part def A { out port o : DataPort; } part def B { in port i : DataPort; }
    part sys { part a : A; part b : B; interface s : Svc connect a.o to b.i; }
}`);
    const f = on(m, interfaceEndConformance, 'P::sys::s');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/not classified by its conjugate/);
  });

  it('port-direction no longer asks for a direction on a port whose features are directed', async () => {
    const m = await bound(`package P {${DEFS}
    port def Bare;
    part def X { port bare : Bare; }
}`);
    const f = RULES_BY_ID.get('port-direction')!.run(m).map((d) => d.message);
    expect(f).toEqual(['Port "P::X::bare" declares no direction, on itself or any feature (legal, SysML v2 §7.12.1), so a connection over it has no direction for the connection checks to compare.']);
  });
});

describe('named connector ends (SysML v2 §8.2.2.13 ConnectorEnd)', () => {
  beforeAll(async () => {
    await preloadFullLibrary();
  });

  const SRC = `package P {${DEFS}
    part sys {
        part a : Drone; part b : Drone;
        interface n1 : MeshInterface connect receiver ::> b.meshIn to sender ::> a.meshOut;
        interface n2 : MeshInterface connect receiver references a.meshOut to sender references b.meshIn;
    }
}`;

  it('parse, and pair each related feature with the end it names, whatever the order', async () => {
    const m = await bound(SRC);
    const n1 = m.all().find((e) => e.declaredName === 'n1')!;
    expect(endPairs(m, n1.id).map((p) => [p.end.declaredName, p.written])).toEqual([
      ['receiver', 'name'],
      ['sender', 'name'],
    ]);
    expect(on(m, interfaceEndConformance, 'P::sys::n1')).toEqual([]);
    expect(on(m, interfaceEndConformance, 'P::sys::n2')).toHaveLength(2);
  });

  it('Save writes the end names back, and the saved text reads the same', async () => {
    const m = await bound(SRC);
    const text = serializeModel(m);
    expect(text).toContain('connect receiver ::> b.meshIn to sender ::> a.meshOut');
    expect(text).toContain('connect receiver ::> a.meshOut to sender ::> b.meshIn');
    const again = await bound(text);
    expect(on(again, interfaceEndConformance, 'P::sys::n1')).toEqual([]);
    expect(on(again, interfaceEndConformance, 'P::sys::n2')).toHaveLength(2);
  });
});

describe('wave 31 if-wf: connector typing kind, interface ends, n-ary ends, succession ends', () => {
  it('connector-typing-kind: interface typed by a connection def, connection by a part def, flow by an item def', async () => {
    const m = await bound(`package P {
    item def Water; part def Tank; part def Pump;
    port def PO { out item w : Water; } port def PI { in item w : Water; }
    connection def Link { end a : Tank; end b : Pump; }
    part def Src { port o : PO; } part def Dst { port i : PI; }
    part def Sys { part s : Src; part d : Dst;
        interface i1 : Link connect s.o to d.i;
        connection c1 : Tank connect s.o to d.i;
        flow f1 : Water from s.o.w to d.i.w; }
}`);
    const f = connectorTypingKind.run(m).map((d) => d.message);
    expect(f).toHaveLength(3);
    expect(f.join('\n')).toMatch(/interface usage "P::Sys::i1" is typed by Link \(ConnectionDefinition\)/);
    expect(f.join('\n')).toMatch(/connection usage "P::Sys::c1" is typed by Tank \(PartDefinition\)/);
    expect(f.join('\n')).toMatch(/flow usage "P::Sys::f1" is typed by Water \(ItemDefinition\)/);
  });

  it('connector-typing-kind is silent on the right kinds (a connection typed by an interface, allocation or flow def too)', async () => {
    const m = await bound(`package P {
    item def Water; part def Tank; part def Pump;
    port def PO { out item w : Water; } port def PI { in item w : Water; }
    interface def If { end a : PO; end b : ~PO; }
    flow def FD;
    connection def Link { end a : Tank; end b : Pump; }
    part def Src { port o : PO; } part def Dst { port i : ~PO; }
    part def Sys { part s : Src; part d : Dst; part t : Tank; part p : Pump;
        interface i1 : If connect s.o to d.i;
        connection c1 : Link connect t to p;
        connection c2 : If connect s.o to d.i;
        flow f1 : FD from s.o.w to d.i.w; }
}`);
    expect(connectorTypingKind.run(m)).toEqual([]);
  });

  it('interface-end-not-port: part-typed definition ends and an interface joining parts; ports stay silent', async () => {
    const m = await bound(`package P {
    port def Pt { out item x; }
    part def A; part def B;
    interface def Bad { end a : A; end b : B; }
    interface def Good { end a : Pt; end b : ~Pt; end port c : Pt; }
    part def Sys { part a : A; part b : B; interface i : Bad connect a to b; }
}`);
    const f = interfaceEndNotPort.run(m);
    expect(f.map((d) => d.message).join('\n')).toMatch(/end "P::Bad::a" of the interface definition is typed by A/);
    expect(f).toHaveLength(4); // two ends of Bad, two parts joined by i
    expect(f.some((d) => /Good/.test(d.message))).toBe(false);
  });

  it('interface-end-not-port is silent on an interface between ports', async () => {
    const m = await bound(`package P {
    item def M; port def Pt { out item x : M; }
    interface def I { end a : Pt; end b : ~Pt; }
    part def X { port o : Pt; } part def Y { port i : ~Pt; }
    part def Sys { part x : X; part y : Y; interface l : I connect x.o to y.i; }
}`);
    expect(interfaceEndNotPort.run(m)).toEqual([]);
  });

  it('n-ary connection: the third end is checked against the definition end of its position', async () => {
    const bad = await bound(`package P {
    part def A; part def B; part def C; part def Other;
    connection def Tri { end a : A; end b : B; end c : C; }
    part def Sys { part pa : A; part pb : B; part po : Other;
        connection t : Tri connect (pa, pb, po); }
}`);
    const f = interfaceEndConformance.run(bad).map((d) => d.message);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatch(/end `c : C`/);
    const good = await bound(`package P {
    part def A; part def B; part def C;
    connection def Tri { end a : A; end b : B; end c : C; }
    part def Sys { part pa : A; part pb : B; part pc : C;
        connection t : Tri connect (pa, pb, pc); }
}`);
    expect(interfaceEndConformance.run(good)).toEqual([]);
  });

  it('succession-non-occurrence: first x then y over attributes; actions stay silent', async () => {
    const bad = await bound(`package P { part def Q { attribute x : Real; attribute y : Real; succession first x then y; } }`);
    expect(successionNonOccurrence.run(bad)).toHaveLength(2);
    const good = await bound(`package P { action def Q { action a; action b; succession first a then b; } }`);
    expect(successionNonOccurrence.run(good)).toEqual([]);
  });

  it('a flow keeps the definition that types it through a save', async () => {
    const m = await bound(`package P { item def W; flow def FD; part def A { out item w : W; } part def B { in item w : W; }
    part def S { part a : A; part b : B; flow f : FD from a.w to b.w; } }`);
    expect(serializeModel(m)).toMatch(/flow f : FD from a\.w to b\.w;/);
  });

  it('flow-definition-conformance: end count, usage ends against definition ends, and the payload (§7.16.2)', async () => {
    const m = await bound(`package P {
      item def Water; item def Oil;
      part def Tank { out item w : Water; } part def Pump { in item o : Oil; in item w : Water; }
      flow def NoEnds;
      abstract flow def AbstractNoEnds;
      flow def OneEnd { end a : Tank; }
      flow def ThreeEnds { end a : Tank; end b : Pump; end c : Tank; }
      flow def Base { end src : Tank; }
      flow def Derived :> Base { end dst : Pump; }
      flow def WaterFlow { ref item :>> payload : Water; end src : Tank; end dst : Pump; }
      part def Sys { part t : Tank; part p : Pump;
        flow ok : WaterFlow from t.w to p.w;
        flow backwards : WaterFlow from p.w to t.w;
        flow oily : WaterFlow from t.w to p.o;
        flow wrongOf : WaterFlow of Oil from t.w to p.w; }
    }`);
    const msgs = flowDefinitionConformance.run(m).map((d) => d.message);
    expect(msgs.filter((x) => x.includes('"P::NoEnds" has 0 end'))).toHaveLength(1);
    expect(msgs.filter((x) => x.includes('"P::OneEnd" has 1 end'))).toHaveLength(1);
    expect(msgs.filter((x) => x.includes('"P::ThreeEnds" has 3 end features; a flow definition may not have more than two'))).toHaveLength(1);
    // abstract with fewer than two ends is legal; ends inherited from a flow definition count
    expect(msgs.some((x) => x.includes('AbstractNoEnds') || x.includes('"P::Derived"') || x.includes('"P::WaterFlow" has'))).toBe(false);
    expect(msgs.filter((x) => x.includes('"P::Sys::ok"'))).toEqual([]);
    expect(msgs.filter((x) => x.includes('"P::Sys::backwards" relates'))).toHaveLength(2);
    expect(msgs.filter((x) => x.includes('"P::Sys::oily" delivers its payload to P::Sys::p::o : Oil'))).toHaveLength(1);
    expect(msgs.filter((x) => x.includes('"P::Sys::wrongOf" carries Oil'))).toHaveLength(1);
    // the spec's own payload form binds to the library's payload: no unresolved-reference warning
    expect(flowDefinitionUnread.run(m)).toEqual([]);
    expect(serializeModel(m)).toMatch(/flow def ThreeEnds/);
  });

  it('connection-definition-ends: a non-abstract connection or interface definition has two ends, inherited counted; abstract is exempt (§7.13.2)', async () => {
    const m = await bound(`package P { part def A; connection def None; connection def One { end a : A; } abstract connection def Open;
      connection def Two { end a : A; end b : A; } connection def Sub :> One { end b : A; } interface def I0;
      part def S { part x : A; abstract connection c; } }`);
    const msgs = RULES_BY_ID.get('connection-definition-ends')!.run(m).map((d) => d.message);
    expect(msgs).toHaveLength(3);
    expect(msgs.some((x) => x.includes('"P::None" has 0'))).toBe(true);
    expect(msgs.some((x) => x.includes('"P::One" has 1'))).toBe(true);
    expect(msgs.some((x) => x.includes('Interface definition "P::I0"'))).toBe(true);
    // an abstract connection usage carries no ends of its own: no connector-endpoints error (§7.13.2)
    expect(RULES_BY_ID.get('connector-endpoints')!.run(m).filter((d) => d.message.includes('P::S::c'))).toEqual([]);
  });

  describe('a special definition whose bindings name the ends it inherits', () => {
    const said = async (body: string, rule: string): Promise<string[]> => {
      const m = await bound(`package P { part def A { attribute m : Real; out item f : Fuel; } part def B { attribute m : Real; in item f : Fuel; } item def Fuel;
        connection def C { end part a : A; end part b : B; } flow def F { end part a : A; end part b : B; } ${body} }`);
      return RULES_BY_ID.get(rule)!.run(m).map((d) => d.message);
    };

    it('has them', async () => {
      const body = `connection def C1 :> C { bind a.m = b.m; } connection def C2 :> C { attribute k : Real; bind k = b.m; }
        interface def I { end a : A; end b : B; } interface def I1 :> I { bind b.m = a.m; } flow def F1 :> F { bind b.m = a.m; }`;
      expect(await said(body, 'connection-definition-ends')).toEqual([]);
      expect(await said(body, 'flow-definition-conformance')).toEqual([]);
      expect(await said('connection def One { end part a : A; } connection def One1 :> One { attribute k : Real; bind k = a.m; }', 'connection-definition-ends')).toEqual([
        expect.stringContaining('"P::One" has 1'), expect.stringContaining('"P::One1" has 1'),
      ]);
    });

    it.each([['b.m = a.m'], ['a.m = b.m'], ['k = b.m']])('in the order its general has them: bind %s', async (binding) => {
      const defs = `connection def C1 :> C { attribute k : Real; bind ${binding}; } flow def F1 :> F { attribute k : Real; bind ${binding}; }`;
      const use = (x: string, y: string): string => `${defs} part x : A; part y : B; connection c : C1 connect ${x} to ${y};`;
      expect(await said(use('x', 'y'), 'interface-end-conformance')).toEqual([]);
      expect(await said(use('y', 'x'), 'interface-end-conformance')).toHaveLength(2);
      const flow = (from: string, to: string): string => `${defs} part def S { part x : A; part y : B; flow z : F1 from ${from}.f to ${to}.f; }`;
      expect(await said(flow('x', 'y'), 'flow-definition-conformance')).toEqual([]);
      expect(await said(flow('y', 'x'), 'flow-definition-conformance')).toHaveLength(2);
    });

    it('has one it redefines under the name of that', async () => {
      const defs = 'connection def C1 :> C { end part :>> a; end part :>> b; } part x : A; part y : B;';
      expect(await said(`${defs} connection c : C1 connect a ::> x to b ::> y;`, 'interface-end-conformance')).toEqual([]);
      expect(await said(`${defs} connection c : C1 connect a ::> y to b ::> x;`, 'interface-end-conformance')).toHaveLength(2);
    });
  });

  it('flow-definition-unread: an end not reached through the flow\'s own scope is said, not judged', async () => {
    const m = await bound(`package P {
      item def Water;
      part def Tank { out item w : Water; } part def Pump { in item w : Water; }
      flow def WaterFlow { end src : Tank; end dst : Pump; }
      part def Base { part t : Tank; part p : Pump; }
      part def Sys :> Base { flow f : WaterFlow from t.w to p.w; }
    }`);
    const unread = flowDefinitionUnread.run(m);
    const judged = flowDefinitionConformance.run(m);
    // either the inherited ends are located and judged clean, or each unlocated end is said
    expect(judged).toEqual([]);
    expect(unread.every((d) => d.severity === 'info' && /is not judged/.test(d.message))).toBe(true);
  });
});

describe('the ends a connection has from the library', () => {
  const say = async (body: string, rule: string) => {
    const r = await loadModelText(`package P { private import CauseAndEffect::*; private import Connections::*; ${body} }`);
    return r.report.diagnostics.filter((d) => d.code === `validation/${rule}` && d.severity !== 'info').map((d) => d.message.replace(/ has .*/, ''));
  };
  it('a usage of a library connection definition that is not abstract, or of a binary one, has two', async () => {
    expect(await say('occurrence def S { connection cs : Causation [*]; connection b : BinaryConnection; }', 'connector-endpoints')).toEqual([]);
    expect(await say('connection def K :> Causation; interface def I :> Interfaces::BinaryInterface;', 'connection-definition-ends')).toEqual([]);
  });
  it('`Connection` itself has none, and neither has a definition that writes none', async () => {
    expect(await say('connection def N; connection c : Connection; connection n : N; connection u;', 'connector-endpoints')).toEqual(['Connector "P::c"', 'Connector "P::n"', 'Connector "P::u"']);
    expect(await say('connection def K :> Connection; interface def I;', 'connection-definition-ends')).toEqual(['Connection definition "P::K"', 'Interface definition "P::I"']);
  });
});
