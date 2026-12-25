/**
 * `connection-compatibility`, run directly (independent of the registry) on
 * parsed and library-bound models — the state a real check sees.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseModel, resolveConnectorFeatureChains } from '@text/index';
import { preloadFullLibrary, loadFullStandardLibrary } from '../../src/library/full-library';
import { resolveTypeReferences } from '../../src/library/resolve';
import { connectionCompatibility } from '../../src/validation/rules-connection';
import type { Model } from '@core/index';
import { loadModelText } from '@text/load';

async function bound(src: string): Promise<Model> {
  const { model } = parseModel(src);
  await preloadFullLibrary();
  loadFullStandardLibrary(model);
  resolveTypeReferences(model);
  resolveConnectorFeatureChains(model);
  return model;
}
const findings = (m: Model) => connectionCompatibility.run(m).map((d) => d.message);

describe('connection-compatibility', () => {
  beforeAll(async () => {
    await preloadFullLibrary();
  });

  it('flags out→out and a type mismatch, on the connector', async () => {
    const m = await bound(`package G {
    port def PowerPort; port def DataPort;
    part def Battery { out port powerOut : PowerPort; }
    part def FC { out port motorOut : DataPort; in port powerIn : PowerPort; }
    part def Sys {
        part battery : Battery; part flightComputer : FC;
        connection badDir connect battery.powerOut to flightComputer.motorOut;
        connection badType connect flightComputer.motorOut to flightComputer.powerIn;
    }
    part s : Sys;
}
`);
    const f = connectionCompatibility.run(m);
    const byConnector = (name: string) => f.filter((d) => d.message.includes(`"${name}"`));
    // badDir: out→out AND PowerPort→DataPort ⇒ both sub-checks fire.
    expect(byConnector('G::Sys::badDir')).toHaveLength(2);
    expect(byConnector('G::Sys::badDir').some((d) => /joins two `out` ports/.test(d.message))).toBe(true);
    expect(byConnector('G::Sys::badDir').some((d) => /share no port definition/.test(d.message))).toBe(true);
    // badType: DataPort→PowerPort, directions out→in are fine ⇒ only the type check.
    expect(byConnector('G::Sys::badType')).toHaveLength(1);
    expect(byConnector('G::Sys::badType')[0].message).toMatch(/share no port definition/);
    expect(f).toHaveLength(3);
    // Anchored on the CONNECTOR — validate() would drop an implicit-end anchor.
    for (const d of f) expect(m.get(d.elementId!)?.eClass).toBe('ConnectionUsage');
  });

  it('accepts the canonical conjugate pair T ↔ ~T, out → in', async () => {
    const m = await bound(`package C {
    port def PowerPort;
    part def A { out port p : PowerPort; }
    part def B { in port q : ~PowerPort; }
    part def Sys { part a : A; part b : B; connection ok connect a.p to b.q; }
    part s : Sys;
}
`);
    expect(findings(m)).toEqual([]);
  });

  it('accepts a specialised port definition against its ancestor', async () => {
    const m = await bound(`package S {
    port def Base; port def Special :> Base;
    part def A { out port p : Special; }
    part def B { in port q : Base; }
    part def Sys { part a : A; part b : B; connection ok connect a.p to b.q; }
    part s : Sys;
}
`);
    expect(findings(m)).toEqual([]);
  });

  it('stays silent when a direction is not declared — that is port-direction\'s finding', async () => {
    const m = await bound(`package U {
    port def Pt;
    part def A { port p : Pt; }
    part def Sys { part a : A; part b : A; connection c connect a.p to b.p; }
    part s : Sys;
}
`);
    expect(findings(m)).toEqual([]);
  });

  it.each(['examples/vehicle.sysml', 'examples/uav-isr.sysml'])('%s is clean', async (f) => {
    expect(findings(await bound(readFileSync(f, 'utf8')))).toEqual([]);
  });

  describe('nested ports, undirected features and conjugated copies (§7.12.1, §7.12.3)', () => {
    const wrap = (defs: string, conn: string) => `package N {
    ${defs}
    part def A { port p : P; }
    part def B { port q : ${conn}; }
    part def Sys { part a : A; part b : B; connection c connect a.p to b.q; }
}`;

    it('flags a nested port missing on the other end, naming the path', async () => {
      const m = await bound(
        wrap(`port def Inner { out item x; } port def P { out item top; port sub : Inner; } port def Q { in item top; }`, 'Q'),
      );
      const f = findings(m);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatch(/§7\.12\.1/);
      expect(f[0]).toMatch(/nested/);
      expect(f[0]).toMatch(/sub/);
    });

    it('flags a direction mismatch inside nested ports, with conjugation composed along the path', async () => {
      const m = await bound(
        wrap(
          `port def Inner { out item x; } port def P { port sub : Inner; } port def Q { port sub : Inner; }`,
          'Q', // not conjugated: sub.x is out on both sides
        ),
      );
      const f = findings(m);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatch(/sub\.x/);
    });

    it('stays silent for a conjugated pair with nested ports that conform', async () => {
      const m = await bound(
        wrap(`port def Inner { out item x; } port def P { out item top; port sub : Inner; }`, '~P'),
      );
      expect(findings(m)).toEqual([]);
    });

    it('stays silent when a port def has no nested ports (as before)', async () => {
      const m = await bound(wrap(`port def P { out item top; }`, '~P'));
      expect(findings(m)).toEqual([]);
    });

    it('stays silent for an empty nested port the other end omits', async () => {
      const m = await bound(wrap(`port def E; port def P { out item top; port sub : E; } port def Q { in item top; }`, 'Q'));
      expect(findings(m)).toEqual([]);
    });

    it('terminates on a nested port typed by its own definition', async () => {
      const m = await bound(wrap(`port def P { out item top; port sub : P; }`, '~P'));
      expect(() => findings(m)).not.toThrow();
      expect(findings(m)).toEqual([]);
    });

    it('flags an undirected attribute with no same-named counterpart', async () => {
      const m = await bound(
        wrap(`port def P { out item top; attribute id : ScalarValues::String; } port def Q { in item top; }`, 'Q'),
      );
      const f = findings(m);
      expect(f).toHaveLength(1);
      expect(f[0]).toMatch(/id/);
    });

    it('stays silent when the undirected attribute exists on both ends', async () => {
      const m = await bound(
        wrap(`port def P { out item top; attribute id : ScalarValues::String; } port def Q { in item top; attribute id : ScalarValues::String; }`, 'Q'),
      );
      expect(findings(m)).toEqual([]);
    });

    it('flags an undirected part or reference feature with no counterpart, and compares its definition', async () => {
      for (const kw of ['part', 'ref']) {
        const m = await bound(wrap(`part def Unit; port def P { out item top; ${kw} u : Unit; } port def Q { in item top; }`, 'Q'));
        const f = findings(m);
        expect(f).toHaveLength(1);
        expect(f[0]).toMatch(/\bu\b/);
      }
      const other = await bound(wrap(`part def Unit; part def Other; port def P { out item top; part u : Unit; } port def Q { in item top; part u : Other; }`, 'Q'));
      expect(findings(other).length).toBeGreaterThan(0);
    });

    it('stays silent when the undirected part or reference exists on both ends with a conforming definition', async () => {
      const m = await bound(
        wrap(`part def Unit; part def Sub :> Unit; port def P { out item top; part u : Unit; ref r : Unit; } port def Q { in item top; part u : Sub; ref r : Unit; }`, 'Q'),
      );
      expect(findings(m)).toEqual([]);
    });

    it('flags an undirected occurrence, action, state, calculation, constraint, connection feature with no counterpart', async () => {
      for (const decl of ['occurrence u', 'action u', 'state u', 'calc u', 'constraint u', 'requirement u', 'connection u', 'view u']) {
        const m = await bound(wrap(`port def P { out item top; ${decl}; } port def Q { in item top; }`, 'Q'));
        const f = findings(m);
        expect(f, decl).toHaveLength(1);
        expect(f[0]).toMatch(/\bu\b/);
      }
    });

    it('stays silent when the other kind of undirected feature exists on both ends', async () => {
      for (const decl of ['occurrence u', 'action u', 'state u', 'calc u', 'constraint u']) {
        const m = await bound(wrap(`port def P { out item top; ${decl}; } port def Q { in item top; ${decl}; }`, 'Q'));
        expect(findings(m), decl).toEqual([]);
      }
    });

    it('does not compare a metadata annotation or an unnamed feature', async () => {
      const m = await bound(wrap(`metadata def Tag; port def P { out item top; @Tag; } port def Q { in item top; }`, 'Q'));
      expect(findings(m)).toEqual([]);
    });

    it('reads a feature copy through a conjugated port as reversed (effectiveDirection)', async () => {
      const m = await bound(`package R {
    port def P { out item update; }
    part def B { port meshIn : ~P; }
}`);
      const port = m.all().find((e) => e.declaredName === 'meshIn')!;
      const { effectiveDirection } = await import('../../src/semantics/port-conformance');
      const copies = m.all().filter((e) => e.declaredName === 'update' && e.ownerId === port.id);
      const proto = m.all().find((e) => e.declaredName === 'update' && e.ownerId !== port.id && e.attrs.isLibrary !== true)!;
      expect(effectiveDirection(m, proto.id)).toBe('out');
      for (const c of copies) expect(effectiveDirection(m, c.id)).toBe('in');
    });
  });

  describe('n-ary connections (pairwise)', () => {
    const defs = 'item def X; item def Y; port def A { out item x : X; } port def B { in item x : X; } port def C { in item y : Y; } port def D { in item x : X; }';
    const wrap = (body: string) =>
      bound(
        `package N { ${defs} part def PA { port p : A; } part def PB { port p : B; } part def PC { port p : C; } part def PD { port p : D; } part def PCA { port p : ~A; }
         part def S { part a : PA; part b : PB; part c : PC; part d : PD; part ca : PCA; ${body} } }`,
      );

    it('is silent on a compatible 3-end interface (a source and two sinks)', async () => {
      expect(findings(await wrap('interface i connect (a.p, b.p, d.p);'))).toEqual([]);
      expect(findings(await wrap('interface i { end e1 ::> a.p; end e2 ::> b.p; end e3 ::> d.p; }'))).toEqual([]);
    });
    it('reports each incompatible pair once, naming both ends', async () => {
      const f = findings(await wrap('interface i connect (a.p, b.p, c.p);'));
      expect(f).toHaveLength(1); // a-c; a-b conforms; b-c are two sinks (same side), not judged against each other
      expect(f.filter((m) => m.includes('S::a::p') && m.includes('S::c::p'))).toHaveLength(1);
    });
    it('reads a conjugated end, and keeps fan-in and fan-out silent', async () => {
      // ~A against B: in x with in x is the legal fan-out shape, not a finding in an n-ary connection.
      expect(findings(await wrap('interface i connect (ca.p, b.p, d.p);'))).toEqual([]);
      expect(findings(await wrap('interface i connect (a.p, ca.p, b.p);'))).toEqual([]);
      // ~A, B and C are all sinks (in): no pair is on opposite sides, nothing is judged.
      expect(findings(await wrap('interface i connect (ca.p, b.p, c.p);'))).toEqual([]);
      // a source of a type both sinks' types generalise conforms to each; the sinks are not judged against each other.
      expect(findings(await wrap('interface i connect (a.p, b.p, d.p);'))).toEqual([]);
    });
    it('leaves a pair with an unresolved end unchecked, and the others checked', async () => {
      const f = findings(await wrap('interface i connect (a.p, nope.p, c.p);'));
      expect(f).toHaveLength(1);
      expect(f[0]).toContain('S::a::p');
      expect(f[0]).toContain('S::c::p');
    });
    it('keeps the binary case as it was', async () => {
      expect(findings(await wrap('connection i connect a.p to c.p;'))).toHaveLength(1);
      expect(findings(await wrap('interface i connect a.p to b.p;'))).toEqual([]);
    });
  });
});

describe('a feature of a port that writes no name has the one it redefines (§7.12.1, §7.6.3)', () => {
  const say = async (b: string) => (await loadModelText(`package P { item def W; port def Pw { attribute mc; out item w : W; port n { out item z : W; } }
    part def A { port o : Pw; port o2 : Pw { :>> mc = 3; } } part def B { ${b} } part def S { part a : A; part b : B; connect a.o to b.i; connect a.o2 to b.i; } }`)).report.diagnostics.filter((d) => d.code === 'validation/connection-compatibility').map((d) => d.message);
  it('`port i : ~Pw { :>> mc = 1; }` still has `mc`, a redefined item and a redefined nested port', async () => {
    expect(await say('port i : ~Pw { :>> mc = 1; }')).toEqual([]);
    expect(await say('port i : ~Pw { attribute :>> mc = 1; in item :>> w; :>> n { } }')).toEqual([]);
  });
  it('a port that lacks one is still reported', async () => {
    const f = await say('port i { attribute other; in item w : W; port n { in item z : W; } }');
    expect(f).toHaveLength(2);
    expect(f[0]).toMatch(/`undirected mc` of P::S::a::o has no same-named feature/);
  });
});

describe('connection-compatibility through a chain: only a port\'s own `~` conjugates it (§7.12.3, §8.4.8.1)', () => {
  const PD = 'attribute def Fuel; port def PD { out item x : Fuel; }';
  const codes = async (body: string) =>
    (await loadModelText(`package P { ${PD} ${body} }`)).report.diagnostics
      .filter((d) => d.code === 'validation/connection-compatibility' || d.code === 'validation/port-direction')
      .map((d) => d.code);
  const S = (pt: string, qt: string, inner = 'PD', conn = 'connect a.p.inner to b.q.inner;') =>
    `port def Outer { port inner : ${inner}; } part def A { port p : ${pt}; } part def B { port q : ${qt}; } part s { part a : A; part b : B; ${conn} }`;

  it('a nested port keeps its type under a conjugated outer port: `~Outer` reverses only Outer\'s directed features', async () => {
    // `inner` is undirected, so `b.q.inner` with `q : ~Outer` is still `inner : PD`: two `out x` meet.
    expect(await codes(S('Outer', '~Outer'))).toEqual(['validation/connection-compatibility']);
    // At the outer level `Outer` and `~Outer` are conjugates by type, which is what the rule judges there.
    expect(await codes(S('Outer', '~Outer', 'PD', 'connect a.p to b.q;'))).toEqual([]);
    expect(await codes(S('Outer', '~Outer', 'PD', 'interface connect a.p.inner to b.q.inner;'))).toEqual(['validation/connection-compatibility']);
  });

  it('nested ports that are conjugates of each other by their own `~` conform', async () => {
    const body = `port def Outer { port inner : PD; } port def Outer2 { port inner : ~PD; }
      part def A { port p : Outer; } part def B { port q : Outer2; } part s { part a : A; part b : B; connect a.p.inner to b.q.inner; connect a.p to b.q; }`;
    expect(await codes(body)).toEqual([]);
  });

  it('still reports two nested ends on the same side', async () => {
    expect(await codes(S('Outer', 'Outer'))).toEqual(['validation/connection-compatibility']);
    expect(await codes(S('~Outer', '~Outer'))).toEqual(['validation/connection-compatibility']);
  });
});

describe('a port passed on to a part inside (delegation)', () => {
  const DEFS = `item def W; item def X; port def D { in item w : W; out item x : X; } port def E { in item w : W; in item x : X; } port def G { in item w : W; }
    part def A { port d : D; port e : E; port g : G; port cd : ~D; in port q : G; port n : N; } port def N { port d : D; }
    part def Base { port d : D; in port q : G; port n : N; }`;
  const say = async (body: string) => (await loadModelText(`package P { ${DEFS} ${body} }`)).report.diagnostics.filter((d) => d.code === 'validation/connection-compatibility' && d.severity === 'warning').map((d) => d.message);

  it('is the same way round as the port of the part: no finding, an inherited port and a nested one too', async () => {
    expect(await say('part def S { port d : D; in port q : G; part a : A; connect d to a.d; connect a.d to d; connect q to a.q; interface connect d to a.d; }')).toEqual([]);
    expect(await say('part def S :> Base { part a : A; connect d to a.d; connect n.d to a.n.d; part mid { part a2 : A; } connect d to mid.a2.d; }')).toEqual([]);
    expect(await say('part s : Base { part a : A; connect d to a.d; } connect s.d to s.a.d;')).toEqual([]);
    // the part inside has no name of its own here: it redefines the one of the general
    expect(await say('part def S0 { port d : D; part a; } part def S :> S0 { part :>> a : A; connect d to a.d; }')).toEqual([]);
  });

  it('still reports the same two ports between parts side by side, in a part or a package', async () => {
    expect(await say('part def S { part a : A; part b : A; connect a.d to b.d; connect a.q to b.q; }')).toHaveLength(3);
    expect(await say('port d : D; part a : A; connect d to a.d;')).toHaveLength(1);
    expect(await say('part s : Base { part a : A; } part t : Base; connect t.d to s.a.d;')).toHaveLength(1);
  });

  it('still reports a port passed on to one that does not fit, with the directions as written', async () => {
    const [mixed, missing] = [await say('part def S { port d : D; part a : A; connect d to a.e; }'), await say('part def S { port d : D; part a : A; connect d to a.g; }')];
    expect(mixed).toHaveLength(1);
    expect(mixed[0]).toMatch(/`x` of P::S::d and `x` on P::S::a::e go opposite ways/);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatch(/`out x : X` of P::S::d has no feature of a conforming definition on P::S::a::g/);
  });

  it('leaves two conjugates alone, as the letter of §7.12.1 does', async () => {
    expect(await say('part def S { port d : D; part a : A; connect d to a.cd; }')).toEqual([]);
  });
});
