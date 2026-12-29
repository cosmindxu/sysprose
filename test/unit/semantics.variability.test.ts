import { describe, it, expect } from 'vitest';
import { parseModel } from '@text/index';
import { RULES_BY_ID } from '@validation/index';
import { variabilityReport, variabilityLines, VARIABILITY_CODES, type OwnerReport } from '@semantics/variability';

const BASE = (configs: string, extraConstraint = '') => `package A12 {
  part def Vehicle; part vehicle_a : Vehicle;
  part def Engine; part def Engine4Cyl :> Engine; part def Engine6Cyl :> Engine; part def Cylinder;
  part def Transmission; part def TransmissionAutomatic :> Transmission; part def TransmissionManual :> Transmission; part def Sunroof;
  attribute def LengthValue;
  variation part def TransmissionChoices:>Transmission {
      variant part transmissionAutomatic:TransmissionAutomatic;
      variant part transmissionManual:TransmissionManual;
  }
  abstract part vehicleFamily:>vehicle_a{
      variation part engine:Engine{
          variant part engine4Cyl:Engine4Cyl;
          variant part engine6Cyl:Engine6Cyl{
              part cylinder:Cylinder [6]{
                  variation attribute diameter:LengthValue{
                      variant attribute smallDiameter:LengthValue;
                      variant attribute largeDiagmeter:LengthValue;
                  }
              }
          }
       }
       variation part transmission:TransmissionChoices;
       variation part sunroof:Sunroof;
       assert constraint selectionConstraint {
           (engine==engine::engine4Cyl and
               transmission==TransmissionChoices::transmissionManual) xor
           (engine==engine::engine6Cyl and
               transmission==TransmissionChoices::transmissionAutomatic)
       }
       ${extraConstraint}
  }
  ${configs}
}`;

const owner = (src: string): OwnerReport => variabilityReport(parseModel(src).model).owners[0];
const cfg = (o: OwnerReport, n: string) => o.configurations.find((c) => c.name.endsWith(n))!;

const CONFIGS = `
  part myCar :> vehicleFamily { part :>> engine = engine::engine4Cyl; part :>> transmission = TransmissionChoices::transmissionAutomatic; }
  part okCar :> vehicleFamily { part :>> engine = engine::engine4Cyl; part :>> transmission = TransmissionChoices::transmissionManual; }
  part halfCar :> vehicleFamily { part :>> engine = engine::engine4Cyl; }
  part sixCar :> vehicleFamily { part :>> engine = engine::engine6Cyl; part :>> transmission = TransmissionChoices::transmissionAutomatic; }
  part badCar :> vehicleFamily { part :>> engine = engine::engine5Cyl; }
  part crossCar :> vehicleFamily { part :>> engine = TransmissionChoices::transmissionManual; }
  part subCar :> vehicleFamily { part :>> engine :> engine::engine4Cyl; part :>> transmission :> TransmissionChoices::transmissionManual; }
  part typedCar :> vehicleFamily { part :>> engine : Engine4Cyl; }
  part defCar :> vehicleFamily { part :>> engine default engine::engine4Cyl; }
  part bareCar :> vehicleFamily { part :>> engine = engine4Cyl; }
  part inactiveCar :> vehicleFamily { part :>> engine = engine::engine4Cyl; part :>> diameter = diameter::smallDiameter; }
`;

describe('variability — Annex A.12', () => {
  const o = owner(BASE(CONFIGS));

  it('extracts points, nesting and the variation-definition variants', () => {
    expect(o.status).toBe('read');
    const by = Object.fromEntries(o.points.map((p) => [p.name, p]));
    expect(by.engine.variants.map((v) => v.name)).toEqual(['engine4Cyl', 'engine6Cyl']);
    expect(by.transmission.variants.map((v) => v.name)).toEqual(['transmissionAutomatic', 'transmissionManual']);
    expect(by.transmission.viaDefinition).toBe('TransmissionChoices');
    expect(by.diameter.activatedBy).toBe(by.engine.variants[1].key);
    expect(by.diameter.sharedAcrossInstances).toBe(true);
    expect(by.sunroof.configurable).toBe(false);
    expect(o.constraints[0].read).toBe(true);
  });

  it('family: 3 valid of 6 structural, nothing core or dead, sunroof left out', () => {
    const a = o.analysis!;
    expect(a.structural).toBe(6); // engine {4Cyl | 6Cyl x diameter 2} = 3, times transmission 2
    expect(a.valid).toBe(3); // 4Cyl+manual, 6Cyl+{small,large}+automatic
    expect(a.exact).toBe(true);
    expect(a.void).toBe(false);
    expect(a.core).toEqual([]);
    expect(a.dead).toEqual([]);
    expect(a.falseOptional).toEqual([]);
    expect(a.excludedPoints).toEqual(['sunroof']);
  });

  it('4Cyl + automatic is VIOLATED', () => {
    const c = cfg(o, 'myCar');
    expect(c.status).toBe('violated');
    expect(c.violated).toEqual(['selectionConstraint']);
  });
  it('4Cyl + manual HOLDS', () => expect(cfg(o, 'okCar').status).toBe('holds'));
  it('`:>` of a variant is a selection too', () => expect(cfg(o, 'subCar').status).toBe('holds'));

  it('4Cyl alone is PARTIAL, completes, forced manual', () => {
    const c = cfg(o, 'halfCar');
    expect(c.status).toBe('partial');
    expect(c.missing).toEqual(['transmission']);
    expect(c.completes).toBe(true);
    expect(c.forced).toEqual(['transmission::transmissionManual']);
  });

  it('6Cyl + automatic with diameter unselected is partial (nested point active); either diameter completes', () => {
    const c = cfg(o, 'sixCar');
    expect(c.status).toBe('partial');
    expect(c.missing).toEqual(['diameter']);
    expect(c.completes).toBe(true);
    expect(c.forced).toEqual([]); // small and large both complete it
  });

  it('a name that is no variant, or a variant of another point, is invalid', () => {
    expect(cfg(o, 'badCar').status).toBe('invalid');
    expect(cfg(o, 'badCar').selections[0].reason).toContain('engine5Cyl');
    expect(cfg(o, 'crossCar').status).toBe('invalid');
    expect(cfg(o, 'crossCar').selections[0].reason).toContain('another point'.replace('another point', 'transmission'));
  });

  it('a selection under an unselected variant is invalid (P3)', () => {
    const c = cfg(o, 'inactiveCar');
    expect(c.status).toBe('invalid');
    expect(c.selections.find((s) => s.status === 'invalid')!.reason).toContain('inactive');
  });

  it('typing, a default and an unqualified name are refused, and withhold the verdict', () => {
    for (const n of ['typedCar', 'defCar', 'bareCar']) {
      const c = cfg(o, n);
      expect(c.status, n).toBe('not-evaluated');
      expect(c.selections[0].status).toBe('not-read');
    }
    expect(cfg(o, 'typedCar').selections[0].reason).toContain('type');
  });

  it('diagnostic severities', () => {
    const r = variabilityReport(parseModel(BASE(CONFIGS)).model);
    const sev = (code: string) => [...new Set(r.diagnostics.filter((d) => d.code === code).map((d) => d.severity))];
    expect(sev(VARIABILITY_CODES.constraintViolated)).toEqual(['error']);
    expect(sev(VARIABILITY_CODES.invalidSelection)).toEqual(['error']);
    expect(sev(VARIABILITY_CODES.noVariants)).toEqual(['warning']);
    expect(sev(VARIABILITY_CODES.family)).toEqual(['info']);
    expect(variabilityLines(r, 'x').join('\n')).toContain('3 valid of 6 structural');
  });

  it('a contradictory constraint makes the family void', () => {
    const v = owner(BASE('', 'assert constraint nope { engine == engine::engine4Cyl and not (engine == engine::engine4Cyl) }'));
    expect(v.analysis!.void).toBe(true);
    expect(v.analysis!.valid).toBe(0);
  });

  it('a constraint that kills a variant makes it dead; one that forces it makes it core', () => {
    const d = owner(BASE('', 'assert constraint noSix { not (engine == engine::engine6Cyl) }'));
    expect(d.analysis!.valid).toBe(1);
    expect(d.analysis!.dead).toContain('engine::engine6Cyl');
    expect(d.analysis!.dead).toContain('diameter::smallDiameter');
    expect(d.analysis!.core).toContain('engine::engine4Cyl');
  });

  it('an unread constraint is reported, the count becomes an upper bound, HOLDS is qualified', () => {
    const u = owner(BASE('part okCar :> vehicleFamily { part :>> engine = engine::engine4Cyl; part :>> transmission = TransmissionChoices::transmissionManual; }', 'assert constraint odd { engine == engine::engine4Cyl or transmission == transmission::transmissionManual and sunroof == sunroof::x }'));
    expect(u.constraints.find((c) => c.name === 'odd')!.read).toBe(false);
    expect(u.constraints.find((c) => c.name === 'odd')!.reason).toContain('without parentheses');
    expect(u.analysis!.exact).toBe(false);
    expect(u.configurations[0].status).toBe('holds-over-read-constraints');
  });
});

describe('variability — other shapes', () => {
  const R = (s: string) => variabilityReport(parseModel(s).model);

  it('an optional point, nesting under it, false-optional', () => {
    const o = R(`package P { part def E; abstract part fam {
      variation part a [0..1] { variant part a1 : E; variant part a2 : E; }
      variation part b [0..1] { variant part b1 : E; }
      assert constraint c { not (b == b::b1) implies a == a::a1 }
    } }`).owners[0];
    // structural: a in {a1,a2,none} x b in {b1,none} = 6; valid: not(b1) -> a1: (a1,none)... b=none => a=a1; b=b1 => any a (3) => 4
    expect(o.analysis!.structural).toBe(6);
    expect(o.analysis!.valid).toBe(4);
    expect(o.analysis!.falseOptional).toEqual([]);
    const f = R(`package P { part def E; abstract part fam {
      variation part a [0..1] { variant part a1 : E; }
      assert constraint c { a == a::a1 }
    } }`).owners[0];
    expect(f.analysis!.falseOptional).toEqual(['a']);
    expect(f.analysis!.core).toEqual(['a::a1']);
  });

  it('a variant reference form takes the referenced name', () => {
    const o = R(`package P { part def E; part small : E; part big : E;
      abstract part fam { variation part e : E { variant small; variant big; } } }`).owners[0];
    expect(o.points[0].variants.map((v) => v.name)).toEqual(['small', 'big']);
  });

  it('refuses a point with a multiplicity that allows several variants', () => {
    const o = R(`package P { part def E; abstract part fam { variation part e [1..*] : E { variant part x : E; } } }`).owners[0];
    expect(o.status).toBe('not-read');
    expect(o.reasons[0]).toContain('[1..*]');
    // `[2]` with exactly two variants is not read as "both": the variants are alternatives of one point.
    const two = R(`package P { part def E; abstract part fam { variation part e : E [2] { variant part a : E; variant part b : E; } } }`).owners[0];
    expect(two.status).toBe('not-read');
    expect(two.reasons[0]).toContain('[2]');
    expect(two.reasons[0]).toContain('several variants at once');
    expect(two.reasons[0]).toContain('[1..1]');
  });

  // A point's EFFECTIVE multiplicity: its own written spelling, else the intersection of the ranges declared
  // by the features it subsets or redefines (SysML v2 §7.6.3). Exactly one (none, `[1]`, `[1..1]`) and at
  // most one (`[0..1]`) are read; an upper bound above one, a bound of 0, an empty intersection and a
  // non-literal bound are refused with their reason (§7.6.1: a configuration selects a variant for each
  // variation, so several choices or per-instance choices at one point are not modelled).
  it('reads [1..1] as exactly one, refuses an effective multiplicity that admits none or several, and reads an inherited [0..1] as optional', () => {
    const oneOne = R(`package P { part def E; abstract part fam {
      variation part e : E [1..1] { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(oneOne.status).toBe('read');
    expect(oneOne.points[0].optional).toBe(false);
    expect(oneOne.analysis!.valid).toBe(2);

    const zero = R(`package P { part def E; abstract part fam {
      variation part e : E [0] { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(zero.status).toBe('not-read');
    expect(zero.reasons[0]).toContain('admits no variant');

    const two = R(`package P { part def E; abstract part fam {
      variation part e : E [2] { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(two.status).toBe('not-read');
    expect(two.reasons[0]).toContain('several variants at once');

    const inheritedTwo = R(`package P { part def E; abstract part fam {
      part engines : E [2];
      variation part e :> engines { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(inheritedTwo.status).toBe('not-read');
    expect(inheritedTwo.reasons[0]).toContain('[2]');
    expect(inheritedTwo.reasons[0]).toContain('engines');

    const inheritedOpt = R(`package P { part def E; abstract part fam {
      part engines : E [0..1];
      variation part e :> engines { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(inheritedOpt.status).toBe('read');
    expect(inheritedOpt.points[0].optional).toBe(true);
    expect(inheritedOpt.analysis!.structural).toBe(3);

    const ownWins = R(`package P { part def E; abstract part fam {
      part engines : E [2];
      variation part e : E [1] :> engines { variant part a : E; variant part b : E; }
    } }`).owners[0];
    expect(ownWins.status).toBe('read');
    expect(ownWins.analysis!.valid).toBe(2);

    const empty = R(`package P { part def E; abstract part fam {
      part a : E [0..1]; part b : E [2] :> a;
      variation part e :> b { variant part x : E; variant part y : E; }
    } }`).owners[0];
    expect(empty.status).toBe('not-read');
    expect(empty.reasons[0]).toContain('intersect');

    const shared = R(`package P { part def C; attribute def L; abstract part fam {
      variation part e : C { variant part v : C {
        part many : C [6] { variation attribute d : L { variant attribute s : L; variant attribute t : L; } }
        part many2 :> many { variation attribute d2 : L { variant attribute s2 : L; variant attribute t2 : L; } }
      } variant part w : C; } }`).owners[0];
    expect(shared.points.find((p) => p.name === 'd2')!.sharedAcrossInstances).toBe(true);
  });

  it('a model with no variation reports nothing to configure', () => {
    expect(R('package P { part def E; }').owners).toEqual([]);
  });

  it('refuses constraint shapes it does not read, with the reason', () => {
    const o = R(`package P { part def E; abstract part fam {
      variation part a : E { variant part a1 : E; variant part a2 : E; }
      assert constraint c1 { a != a::a1 }
      assert constraint c2 { a == a::zz }
      assert constraint c3 { a == a::a1 implies a == a::a2 implies a == a::a1 }
    } }`).owners[0];
    expect(o.constraints.map((c) => c.read)).toEqual([false, false, false]);
    expect(o.constraints[1].reason).toContain('not a variant');
    expect(o.analysis!.valid).toBe(2);
    expect(o.analysis!.exact).toBe(false);
  });

  it('an uncompletable partial names the constraint that blocks it', () => {
    const o = R(`package P { part def E; abstract part fam {
      variation part a : E { variant part a1 : E; variant part a2 : E; }
      variation part b : E { variant part b1 : E; variant part b2 : E; }
      assert constraint ban { not (a == a::a1 and b == b::b1) }
      assert constraint other { a == a::a1 or a == a::a2 }
    }
    part c :> fam { part :>> a = a::a1; } part d :> fam { part :>> a = a::a1; part :>> b = b::b1; } }`).owners[0];
    expect(cfg(o, 'c').completes).toBe(true);
    expect(cfg(o, 'c').forced).toEqual(['b::b2']);
    expect(cfg(o, 'd').status).toBe('violated');
  });

  // SysML v2 Usage::namingFeature(): a variant is named by the feature its ownedReferenceSubsetting references.
  const REF_FORM = (configs: string) => `package P { part def E; part small : E; part big : E;
    part def Car { variation part engine : E { variant small; variant big; } }
    ${configs} }`;

  it('reads `:>` of a reference-form variant by the name it takes from what it references', () => {
    const o = R(REF_FORM(`part c1 : Car { part :>> engine :> engine::small; }
      part c2 : Car { part :>> engine :> Car::engine::big; }
      part c3 : Car { part :>> engine = engine::small; }`)).owners[0];
    for (const n of ['c1', 'c2', 'c3']) expect(cfg(o, n).status).toBe('holds');
    expect(cfg(o, 'c1').selections[0].text).toBe(':>> engine :> engine::small');
  });

  it('a reference-form variant name resolves without an error, and the model loads clean', () => {
    const { model } = parseModel(REF_FORM('part c1 : Car { part :>> engine :> engine::small; }'));
    expect(RULES_BY_ID.get('unresolved-type-ref')!.run(model)).toEqual([]);
    expect(variabilityReport(model).owners[0].configurations[0].status).toBe('holds');
  });

  it('does not read `:>` of the referenced feature itself, and names the spelling that is read', () => {
    const c = cfg(R(REF_FORM('part c4 : Car { part :>> engine :> small; }')).owners[0], 'c4');
    expect(c.status).toBe('not-evaluated');
    expect(c.selections[0].status).toBe('not-read');
    expect(c.selections[0].reason).toContain('write `:> engine::small`');
  });

  it('an unnamed variant that only subsets takes no name (the reference form alone names a variant)', () => {
    const o = R(`package P { part def E; part x : E; part def Car { variation part engine : E { variant part :> x; } } }`).owners[0];
    expect(o.status).toBe('not-read');
    expect(o.reasons[0]).toContain('a variant has no name');
  });

  // The point's KIND is not a gate: isPointUsage (src/semantics/variability.ts)
  // tests that a usage is a variation, never its eClass, so every usage kind is
  // enumerated, its selection constraint is read, and a violated selection is
  // answered identically. A kind enters only a reading that is kind-specific
  // (port conformance, a state machine); variation-variant-kind is the one kind
  // rule (§7.6.7).
  it('the point kind does not gate the reading: ten kinds answer a violated selection', () => {
    for (const kind of ['part', 'attribute', 'item', 'port', 'action', 'state', 'requirement', 'calc', 'constraint', 'use case']) {
      const r = R(`package K {
        ${kind} def T;
        part def Unit {
          variation ${kind} p : T { variant ${kind} a : T; variant ${kind} b : T; }
          assert constraint onlyB { p == p::b }
        }
        part u : Unit { :>> p = p::a; }
      }`);
      const o = r.owners[0];
      expect(o.points[0].variants.length, kind).toBe(2);
      expect(o.constraints[0].read, kind).toBe(true);
      expect(o.analysis!.valid, kind).toBe(1);
      expect(o.analysis!.dead, kind).toContain('p::a');
      expect(o.analysis!.core, kind).toContain('p::b');
      expect(r.diagnostics.filter((d) => d.code === VARIABILITY_CODES.constraintViolated).map((d) => d.severity), kind).toEqual(['error']);
      expect(r.exitCode, kind).toBe(1);
    }
  });
});

describe('catalogue agreement', () => {
  it('every VARIABILITY_CODES value is in the diagnostic catalogue, and nothing else is', async () => {
    const { isKnownCode, DIAGNOSTIC_CODES } = await import('@text/index');
    for (const code of Object.values(VARIABILITY_CODES)) expect(isKnownCode(code), code).toBe(true);
    const catalogued = DIAGNOSTIC_CODES.filter((c) => c.code.startsWith('verification/variability-')).map((c) => c.code).sort();
    expect(catalogued).toEqual(Object.values(VARIABILITY_CODES).sort());
    // The retained state fallback is user-visible: where a state point's per-configuration walk is not built, the
    // reason `the variant is itself a state of a variation state` renders on both surfaces, so the catalogue must
    // name it (`npm run codes` renders that field into docs/DIAGNOSTIC-CODES.md; S3 review, finding 2).
    expect(
      DIAGNOSTIC_CODES.find((c) => c.code === VARIABILITY_CODES.behaviour)!.when,
      'the retained fallback reason is not in the catalogue: document it, then run `npm run codes`',
    ).toContain('itself a state of a variation state');
  });

  it('every emitted diagnostic carries the severity the catalogue states', async () => {
    const { DIAGNOSTIC_CODES } = await import('@text/index');
    const r = variabilityReport(parseModel(BASE(CONFIGS)).model);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    for (const d of r.diagnostics) {
      expect(DIAGNOSTIC_CODES.find((c) => c.code === d.code)?.severity, d.code).toBe(d.severity);
    }
  });
});

describe('variability — per-configuration connection typing (p12)', () => {
  const CAR = (bigPort: string) => `package P {
    port def Pw; port def Sg;
    part def Eng { port p : Pw; }
    part def Ecu { port q : Pw; }
    part def Car {
      variation part eng : Eng { variant part small : Eng; variant part big : Eng { port :>> p : ${bigPort}; } }
      part ecu : Ecu;
      connect eng.p to ecu.q;
    }
    part c1 : Car { part :>> eng = eng::big; }
    part c2 : Car { part :>> eng = eng::small; }
  }`;

  it('a variant retyping a port to an incompatible type breaks the connection in that configuration only', () => {
    const r = variabilityReport(parseModel(CAR('Sg')).model);
    const o = r.owners[0];
    expect(o.analysis!.valid).toBe(2);
    expect(o.analysis!.connectionBroken).toHaveLength(1);
    expect(o.analysis!.connectionBroken[0].configuration).toContain('big');
    const c1 = o.configurations.find((c) => c.name.endsWith('c1'))!;
    const c2 = o.configurations.find((c) => c.name.endsWith('c2'))!;
    expect(c1.connectionBroken).toHaveLength(1);
    expect(c2.connectionBroken).toBeUndefined();
    expect(r.verdict.connectionBroken).toBe(2);
    expect(r.exitCode).toBe(1);
    expect(r.diagnostics.filter((d) => d.code === VARIABILITY_CODES.connectionBroken)).toHaveLength(2);
    expect(variabilityLines(r, 'p12').join('\n')).toContain('CONNECTION BROKEN');
  });

  it('a variant keeping a conforming port type leaves every configuration clean', () => {
    const r = variabilityReport(parseModel(CAR('Pw')).model);
    expect(r.owners[0].analysis!.connectionBroken).toEqual([]);
    expect(r.verdict.connectionBroken).toBe(0);
    expect(r.exitCode).toBe(0);
  });

  it('a connector already ill-typed in the superset is not repeated (connection-compatibility owns it)', () => {
    const src = CAR('Pw').replace('port q : Pw', 'port q : Sg');
    const r = variabilityReport(parseModel(src).model);
    expect(r.owners[0].analysis!.connectionBroken).toEqual([]);
  });
});

describe('variability — per-configuration flows (var-flows)', () => {
  const FLOWCAR = (bItem: string, flow = 'flow of Fuel from eng.p.f to ecu.q.f;') => `package P {
    port def Pw { out item f : Fuel; } port def Qw { in item f : Fuel; }
    item def Fuel; item def Heat; item def Petrol :> Fuel;
    part def Eng { port p : Pw; }
    part def Ecu { port q : Qw; }
    part def Car {
      variation part eng : Eng { variant part a : Eng; variant part b : Eng { port :>> p { out item :>> f : ${bItem}; } } }
      part ecu : Ecu;
      ${flow}
    }
    part c1 : Car { part :>> eng = eng::a; }
    part c2 : Car { part :>> eng = eng::b; }
  }`;

  it('a variant retyping the flow end to an unrelated item breaks the flow in that configuration only', () => {
    const r = variabilityReport(parseModel(FLOWCAR('Heat')).model);
    const o = r.owners[0];
    expect(o.analysis!.connectionBroken).toHaveLength(1);
    expect(o.analysis!.connectionBroken[0].kind).toBe('flow');
    expect(o.analysis!.connectionBroken[0].configuration).toContain('b');
    expect(o.configurations.find((c) => c.name.endsWith('c2'))!.connectionBroken).toHaveLength(1);
    expect(o.configurations.find((c) => c.name.endsWith('c1'))!.connectionBroken).toBeUndefined();
    expect(r.exitCode).toBe(1);
    expect(variabilityLines(r, 'x').join('\n')).toContain('FLOW BROKEN');
  });

  it('a variant narrowing the end to a specialisation of the payload leaves every configuration clean', () => {
    const r = variabilityReport(parseModel(FLOWCAR('Petrol')).model);
    expect(r.owners[0].analysis!.connectionBroken).toEqual([]);
    expect(r.exitCode).toBe(0);
  });

  it('a flow whose ends never pass a variation point is not re-read', () => {
    const r = variabilityReport(parseModel(FLOWCAR('Heat', 'flow of Fuel from ecu.q.f to ecu.q.f;')).model);
    expect(r.owners[0].analysis!.connectionBroken).toEqual([]);
  });
});

describe('variability — flow residuals per configuration (var-flows2)', () => {
  const HEAD = `item def Fuel; item def Heat; port def Pw { out item f : Fuel; } port def Qw { in item f : Fuel; }`;
  const cars = `part c1 : Car { part :>> x = x::a; } part c2 : Car { part :>> x = x::b; }`;
  const broken = (src: string) => variabilityReport(parseModel(src).model).owners[0].analysis!.connectionBroken;

  it('a flow owned by a variant is read in the configurations that select it (payload)', () => {
    const mk = (item: string) => `package P { ${HEAD} part def B { port p : Pw; port q : Qw; }
      part def Car { variation part x : B { variant part a : B; variant part b : B { port :>> p { out item :>> f : ${item}; } flow of Fuel from p.f to q.f; } } } ${cars} }`;
    const b = broken(mk('Heat'));
    expect(b).toHaveLength(1);
    expect(b[0].configuration).toContain('b');
    expect(b[0].kind).toBe('flow');
    expect(broken(mk('Fuel'))).toEqual([]);
  });

  it('a variant-owned flow whose other end lies outside the variant is not misread as a missing end', () => {
    const src = `package P { ${HEAD} part def B { port p : Pw; }
      part def Car { part ecu { port q : Qw; } variation part x : B { variant part a : B; variant part b : B { flow of Fuel from p.f to ecu.q.f; } } } ${cars} }`;
    expect(broken(src)).toEqual([]);
  });

  it('a flow whose end is nested deeper under the point is broken where the variant redefines the nested part', () => {
    const mk = (item: string) => `package P { ${HEAD} part def Sub { port p : Pw; } part def Sub2 { port p : Pw { out item :>> f : ${item}; } }
      part def Eng { part sub : Sub; }
      part def Car { variation part x : Eng { variant part a : Eng; variant part b : Eng { part :>> sub : Sub2; } }
        part ecu { port q : Qw; } flow of Fuel from x.sub.p.f to ecu.q.f; } ${cars} }`;
    expect(broken(mk('Heat'))).toHaveLength(1);
    expect(broken(mk('Fuel'))).toEqual([]);
  });

  it('an end naming a feature only one variant has is broken in the other configurations, never silent', () => {
    const mk = (extra: string) => `package P { ${HEAD} part def Eng { port p : Pw; }
      part def Car { variation part x : Eng { variant part a : Eng { ${extra} } variant part b : Eng { port extra : Pw; } }
        part ecu { port q : Qw; } flow of Fuel from x.extra.f to ecu.q.f; } ${cars} }`;
    const b = broken(mk(''));
    expect(b).toHaveLength(1);
    expect(b[0].configuration).toContain('a');
    expect(b[0].why).toContain('no feature `extra`');
    expect(broken(mk('port extra : Pw;'))).toEqual([]);
  });

  it('a flow end that does not start at a member of the owner is reported as not read', () => {
    const src = `package P { ${HEAD} part def Eng { port p : Pw; }
      part def Car { variation part x : Eng { variant part a : Eng; variant part b : Eng; } part ecu { port q : Qw; } flow of Fuel from nothing.p.f to ecu.q.f; } ${cars} }`;
    const r = variabilityReport(parseModel(src).model);
    expect(r.diagnostics.some((d) => d.code === VARIABILITY_CODES.flowNotRead)).toBe(true);
  });

  it('a variant conjugating the port flips the flow end direction in that configuration only', () => {
    const mk = (typing: string) => `package P { ${HEAD} port def PD { out item f : Fuel; } part def Eng { port p : PD; }
      part def Car { variation part x : Eng { variant part a : Eng; variant part b : Eng { port :>> p : ${typing}; } }
        part ecu { port q : Qw; } flow of Fuel from x.p.f to ecu.q.f; } ${cars} }`;
    const b = broken(mk('~PD'));
    expect(b).toHaveLength(1);
    expect(b[0].configuration).toContain('b');
    expect(b[0].why).toContain('`in`');
    expect(broken(mk('PD'))).toEqual([]);
  });

  it('a direction written in a conjugated port is as written, in the port and in a variant of it', () => {
    const mk = (eng: string, variant: string) => `package P { ${HEAD} port def PD { in item f : Fuel; } port def PO { out item f : Fuel; } part def Eng { port p : ${eng} }
      part def Car { variation part x : Eng { variant part a : Eng; variant part b : ${variant} }
        part ecu { port q : Qw; } flow of Fuel from x.p.f to ecu.q.f; } ${cars} }`;
    const OUT: [string, string][] = [
      ['~PD;', 'Eng { port :>> p : ~PD { out item :>> f; } }'],
      ['~PD;', 'Eng { port :>> p { out item :>> f; } }'],
      ['~PD { out item :>> f; }', 'Eng;'],
      ['~PD { out item :>> f; }', 'Eng { port :>> p; }'],
      ['PO;', 'Eng { port :>> p : PO, ~PD; }'],
    ];
    for (const [eng, variant] of OUT) expect(broken(mk(eng, variant)), `${eng} / ${variant}`).toEqual([]);
    for (const [eng, variant] of [['~PD;', 'Eng { port :>> p : ~PD { in item :>> f; } }'], ['PO;', 'Eng { port :>> p : PO { in item :>> f; } }'], ['~PD;', 'Eng { port :>> p : PD; }']] as const) {
      const b = broken(mk(eng, variant));
      expect(b.map((x) => x.why), `${eng} / ${variant}`).toEqual([expect.stringContaining('`in`')]);
      expect(b[0]!.configuration).toContain('b');
    }
  });
});

describe('variability — deeper value chains per configuration (var-flows)', () => {
  const chain = (mult: string, expr: string) => `package P {
    part def Cyl { attribute d : Real; }
    part def Engine { attribute mass : Real; part cyl : Cyl${mult}; }
    part def Car {
      variation part eng : Engine {
        variant part small : Engine { part :>> cyl { attribute :>> d = 5; } }
        variant part big : Engine { part :>> cyl { attribute :>> d = 9; } }
      }
      attribute limit : Real = 6;
      assert constraint ok { ${expr} }
    }
    part c1 : Car { part :>> eng = eng::big; } part c2 : Car { part :>> eng = eng::small; }
  }`;
  const items = (src: string) => variabilityReport(parseModel(src).model).owners[0].evaluations[0].items;

  it('a two-level chain through single-valued segments is decided per configuration', () => {
    const ev = variabilityReport(parseModel(chain('', 'eng.cyl.d <= limit')).model).owners[0].evaluations[0];
    expect(ev.verdict).toBe('violated');
    expect(ev.holds).toBe(1);
    expect(ev.violated).toBe(1);
    expect(ev.items[0].values).toContain('eng.cyl.d = 9');
  });

  it('a segment with multiplicity other than 1 stays undecided in every configuration', () => {
    const it2 = items(chain(' [2]', 'eng.cyl.d <= limit'));
    expect(it2).toHaveLength(2);
    for (const i of it2) {
      expect(i.word).toBe('UNDECIDED');
      expect(i.reason).toContain('multiplicity [2]');
    }
  });

  it('an explicit [1] is the same as none', () => {
    expect(items(chain(' [1]', 'eng.cyl.d <= limit'))[0].word).toBe('VIOLATED');
  });
});

describe('variability: per-configuration evaluation (V4) and void explanation (V3)', () => {
  const car = (body: string, tail = '') => `package P {
  part def Engine { attribute mass : Real; }
  part def Car {
    variation part eng : Engine {
      variant part small : Engine { attribute :>> mass = 100; }
      variant part big : Engine { attribute :>> mass = 400; }
    }
    attribute limit : Real = 200;
    ${body}
  }
  ${tail}
}`;
  const run = (src: string) => variabilityReport(parseModel(src).model);

  it('constraint over the chosen variant: one configuration holds, one violates, the family is VIOLATED', () => {
    const r = run(car('assert constraint ok { eng.mass <= limit }', 'part c1 : Car { part :>> eng = eng::big; } part c2 : Car { part :>> eng = eng::small; }'));
    const ev = r.owners[0].evaluations[0];
    expect(ev.verdict).toBe('violated');
    expect(ev.holds).toBe(1);
    expect(ev.violated).toBe(1);
    expect(ev.coverage).toBe('exact: all 2 enumerated');
    expect(ev.items[0].values).toEqual(['eng.mass = 400', 'limit = 200']);
    const d = r.diagnostics.filter((x) => x.code === VARIABILITY_CODES.configurationViolates);
    expect(d.map((x) => x.severity)).toEqual(['error', 'error']);
    expect(d.some((x) => x.message.includes('c1'))).toBe(true);
    expect(d.some((x) => x.message.includes('c2'))).toBe(false);
    expect(r.exitCode).toBe(1);
    expect(variabilityLines(r, 'x').join('\n')).toContain('NOT satisfied');
  });

  it('a family where every configuration holds is HOLDS, exact', () => {
    const r = run(car('assert constraint ok { eng.mass <= 500 }'));
    expect(r.owners[0].evaluations[0].verdict).toBe('holds');
    expect(r.owners[0].evaluations[0].coverage).toBe('exact: all 2 enumerated');
    expect(r.diagnostics.some((x) => x.code === VARIABILITY_CODES.configurationViolates)).toBe(false);
  });

  it('an unreadable value makes the configuration and the family undecided, never a pass', () => {
    const src = car('assert constraint ok { eng.mass <= 500 }').replace('attribute :>> mass = 400;', '');
    const ev = run(src).owners[0].evaluations[0];
    expect(ev.verdict).toBe('undecided');
    expect(ev.undecided).toBe(1);
    expect(ev.coverage).toBe('undecided: 1 of 2 enumerated');
    expect(ev.items[0].reason).toContain('eng.mass');
  });

  it('a default stands as the configuration\'s value (decision 2026-10-22), and a value bound with `=` is never redefined', () => {
    const src = car('assert constraint ok { eng.mass <= 500 }').replace('attribute :>> mass = 400;', 'attribute :>> mass default 400;');
    expect(run(src).owners[0].evaluations[0].verdict).toBe('holds');
    const over = car('assert constraint ok { eng.mass <= 500 }').replace('attribute :>> mass = 400;', 'attribute :>> mass default 600;');
    expect(run(over).owners[0].evaluations[0].verdict).toBe('violated');
  });

  it('a requirement satisfied through the point is decided per configuration', () => {
    const req = 'requirement def MassReq { subject s : Engine; require constraint { s.mass <= 200 } }';
    const r = run(car('', `${req} part c1 : Car { part :>> eng = eng::big; satisfy MassReq by c1.eng; } part c2 : Car { part :>> eng = eng::small; satisfy MassReq by c2.eng; }`));
    const evs = r.owners[0].evaluations.filter((e) => e.kind === 'requirement');
    expect(evs.map((e) => e.verdict).sort()).toEqual(['holds', 'violated']);
    expect(r.exitCode).toBe(1);
  });

  it('family-level satisfy is evaluated over every enumerated configuration', () => {
    const req = 'requirement def MassReq { subject s : Engine; require constraint { s.mass <= 200 } }';
    const r = run(car('satisfy MassReq by eng;', req));
    const ev = r.owners[0].evaluations[0];
    expect(ev.kind).toBe('requirement');
    expect(ev.verdict).toBe('violated');
    expect(ev.coverage).toBe('exact: all 2 enumerated');
  });

  it('p7: a void family names a minimal conflicting set; dead variants name their killers', () => {
    const src = `package P { part def Engine; part def Gear;
      part def Car {
        variation part eng : Engine { variant part small : Engine; variant part big : Engine; }
        variation part gb : Gear { variant part man : Gear; variant part aut : Gear; }
        assert constraint c1 { eng == eng::big implies gb == gb::aut }
        assert constraint c2 { eng == eng::big implies gb == gb::man }
        assert constraint c3 { eng == eng::big }
      } }`;
    const a = run(src).owners[0].analysis!;
    expect(a.void).toBe(true);
    expect(a.voidCore!.slice().sort()).toEqual(['c1', 'c2', 'c3']);
    const d = run(src).diagnostics.find((x) => x.code === VARIABILITY_CODES.void)!;
    expect(d.message).toContain('conflicting constraints');
    // not void: a dead variant names the constraint that kills it
    const dead = run(src.replace('assert constraint c1', 'assert constraint c1x { eng == eng::big }  assert constraint c1').replace(/assert constraint c[123] \{[^}]*\}/g, (m) => (m.includes('c1x') ? m : ''))).owners[0].analysis!;
    expect(dead.void).toBe(false);
    expect(dead.deadWhy.some((x) => x.variant.endsWith('small') && x.killedBy.includes('c1x'))).toBe(true);
  });

  it('a non-void, constraint-free family has no explanation and no evaluation', () => {
    const o = run(car('')).owners[0];
    expect(o.evaluations).toEqual([]);
    expect(o.analysis!.voidCore).toBeNull();
  });
});

describe('a named configuration whose selection violates a constraint says so beside its selection status', () => {
  it('c1 (big) is marked VIOLATES, c2 (small) is not', () => {
    const src = `package P {
  part def Engine { attribute mass : Real; }
  part def Car {
    variation part eng : Engine {
      variant part small : Engine { attribute :>> mass = 100; }
      variant part big : Engine { attribute :>> mass = 400; }
    }
    attribute limit : Real = 200;
    assert constraint ok { eng.mass <= limit }
  }
  part c1 : Car { part :>> eng = eng::big; }
  part c2 : Car { part :>> eng = eng::small; }
}`;
    const text = variabilityLines(variabilityReport(parseModel(src).model), 'x').join('\n');
    const c1 = text.split('configuration P::c1')[1].split('configuration P::c2')[0];
    const c2 = text.split('configuration P::c2')[1] ?? '';
    expect(c1).toContain('VIOLATES constraint ok');
    expect(c2).not.toContain('VIOLATES');
  });
});

describe('state machines per configuration (V6)', () => {
  const rep = (src: string) => variabilityReport(parseModel(src).model);
  const beh = (src: string) => rep(src).diagnostics.filter((d) => d.code === VARIABILITY_CODES.behaviour || d.code === VARIABILITY_CODES.behaviourDead);

  it('p10: a variant that adds a state to the machine says "superset only", never silence', () => {
    const d = beh(`package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state s2 { entry state z; } } } }
}`);
    const sup = d.filter((x) => x.message.includes('analysed on the superset only'));
    expect(sup.some((x) => x.message.includes('big'))).toBe(true);
    expect(sup.every((x) => x.severity === 'info')).toBe(true);
    // the point's machine is on the superset: no per-configuration claim
    expect(d.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
  });

  it('a variant-free machine is walked once and reported in one line', () => {
    const d = beh(`package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng; } }
}`);
    expect(d).toHaveLength(1);
    expect(d[0].message).toContain('the same in every configuration');
    expect(d[0].message).toContain('every state reachable');
  });

  it('a variant that owns a machine: dead there, the machine does not exist in the other configuration', () => {
    const o = rep(`package P {
  part def Eng;
  part def Car {
    variation part eng : Eng {
      variant part small : Eng;
      variant part big : Eng { state m { entry state a; state b; state c; transition t first a accept Go then b; } }
    }
  }
}`);
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.severity).toBe('warning');
    expect(d.message).toContain('present only in the configurations selecting eng::big (1 of 2)');
    expect(d.message).toContain('unreachable state(s) c');
    expect(d.message).toContain('in the others the machine does not exist');
    expect(o.owners[0].behaviour.machines[0].variants).toEqual(['eng::big']);
  });

  it('a correct variant machine stays silent about dead things', () => {
    const o = rep(`package P {
  part def Eng;
  part def Car {
    variation part eng : Eng {
      variant part small : Eng;
      variant part big : Eng { state m { entry state a; state b; transition t first a accept Go then b; } }
    }
  }
}`);
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviour && x.message.includes('every state reachable'))).toBe(true);
  });

  it('a cut walk is inconclusive: no reachability claim', () => {
    const states = Array.from({ length: 30 }, (_, i) => `state s${i}; transition first ${i === 0 ? 'a' : `s${i - 1}`} accept Go then s${i};`).join(' ');
    const o = rep(`package P {
  part def Eng;
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state m { entry state a; ${states} } } } }
}`);
    const ms = o.owners[0].behaviour.machines;
    for (const m of ms.filter((x) => !x.conclusive)) {
      expect(m.unreachable).toEqual([]);
      expect(m.dead).toEqual([]);
    }
    expect(variabilityLines(o, 'x').join('\n')).toContain('machine');
  });

  it('a variation state no machine holds claims nothing, and a variant state machine is reported only where selected', () => {
    // (a) A variation state inside a state that owns no transition is held by no machine: nothing is claimed about
    // its reachability, in ONE line per point (deduped over its variants), and the old false superset lines are gone.
    const a = rep(`package P {
  part def Car { state mode { variation state m { variant state a; variant state b; } } }
}`);
    const ad = a.diagnostics.filter((x) => x.code === VARIABILITY_CODES.behaviour || x.code === VARIABILITY_CODES.behaviourDead);
    expect(a.owners[0].behaviour.machines).toEqual([]);
    expect(ad.every((x) => x.severity === 'info')).toBe(true);
    expect(ad.some((x) => x.message.includes('is in no state machine'))).toBe(true);
    expect(ad.some((x) => x.message.includes('changes behaviour') || x.message.includes('analysed on the superset only'))).toBe(false);
    const alines = variabilityLines(a, 'x');
    expect(alines.some((l) => l.includes('no state machine holds'))).toBe(true);
    expect(alines.filter((l) => l.includes('no state machine holds the variation state m'))).toHaveLength(1);
    expect(alines.join('\n')).not.toContain('superset only');
    expect(a.exitCode).toBe(0);
    // The same for a point typed by a variation definition, with its own caveat: the root check comes first, so a
    // via-definition point held by no machine is stated as the no-machine case, never as a superset reason.
    const v = rep(`package P {
  state def Mode;
  variation state def Choices :> Mode { variant state eco : Mode; variant state sport : Mode; }
  part def Car { variation state drive : Choices; }
}`);
    const vd = v.diagnostics.filter((x) => x.code === VARIABILITY_CODES.behaviour || x.code === VARIABILITY_CODES.behaviourDead);
    expect(v.owners[0].behaviour.machines).toEqual([]);
    expect(vd.some((x) => x.message.includes('is in no state machine'))).toBe(true);
    expect(vd.some((x) => x.message.includes('its variants come from a variation definition'))).toBe(true);
    expect(vd.some((x) => x.message.includes('changes behaviour') || x.message.includes('analysed on the superset only'))).toBe(false);
    expect(variabilityLines(v, 'x').some((l) => l.includes('no state machine holds'))).toBe(true);
    expect(variabilityLines(v, 'x').filter((l) => l.includes('no state machine holds the variation state drive'))).toHaveLength(1);
    expect(v.exitCode).toBe(0);

    // (b) A machine root that is itself a variant belongs to it: the variant state's own machine is reported only
    // for the configurations that select it, never as the same in every configuration, and the point still says
    // that no machine holds it.
    const b = rep(`package P {
  state def Mode;
  part def Unit {
    variation state m : Mode [1] {
      variant state a : Mode { state a0; transition ta first a0 accept Go then a1; state a1; }
      variant state b : Mode { state b0; }
    }
  }
}`);
    expect(b.owners[0].behaviour.machines[0].variants).toEqual(['m::a']);
    expect(variabilityLines(b, 'x').join('\n')).toContain('only with m::a (1 of 2)');
    expect(variabilityLines(b, 'x').join('\n')).not.toContain('same in every configuration');
    expect(b.diagnostics.some((x) => x.message.includes('present only in the configurations selecting m::a (1 of 2)'))).toBe(true);
    expect(variabilityLines(b, 'x').filter((l) => l.includes('no state machine holds the variation state m'))).toHaveLength(1);
    expect(b.exitCode).toBe(0);

    // (c) One field drives both phrases. Where a fixed machine really is beside a variant that changes behaviour it
    // reads "analysed on the superset only" on the CLI AND in the diagnostic (it used to say "same in every
    // configuration" on the CLI); where the only superset reason was the removed no-machine one, both say it is
    // the same in every configuration.
    const c = rep(`package P {
  part def Car { state mode { entry state off; state fin; state other; variation state drive { variant state eco { state hum :>> mode::other; } variant state sport; }
    transition t1 first off accept On then drive::eco; transition t2 first off accept Fast then drive::sport; } }
}`);
    const clines = variabilityLines(c, 'x');
    for (const m of c.owners[0].behaviour.machines) {
      const line = clines.find((l) => l.trimStart().startsWith(`machine ${m.machine}:`))!;
      expect(line.includes('analysed on the superset only')).toBe(m.supersetOnly);
    }
    expect(c.owners[0].behaviour.machines.some((m) => m.supersetOnly)).toBe(true);
    expect(clines.join('\n')).not.toContain('same in every configuration');
    expect(c.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(true);
    const q = rep(`package P {
  state def Mode;
  part def Car {
    variation state drive : Mode { variant state eco : Mode; variant state sport : Mode; }
    state other { entry state a; state b; transition t first a accept Go then b; }
  }
}`);
    const qlines = variabilityLines(q, 'x').join('\n');
    expect(qlines).toContain('machine P::Car::other: same in every configuration');
    expect(q.diagnostics.some((x) => x.message.includes('the same in every configuration (no variant adds or redefines it), walked once'))).toBe(true);
    expect(qlines).not.toContain('analysed on the superset only');
    expect(q.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
    expect(qlines).toContain('no state machine holds the variation state drive');
    expect(q.exitCode).toBe(0);

    // (d) A state variant of a point that is no state is not "itself a state of a variation state" (that shape is
    // `variation-variant-kind`'s): the phrase is keyed on the POINT's kind, not on the variant's own eClass.
    const k = rep(`package P {
  state def Mode;
  part def Unit {
    variation part p : Mode {
      variant state a : Mode { transition ta first s0 accept Go then s1; state s0; state s1; }
      variant part b : Mode { transition tb first t0 accept Go then t1; state t0; state t1; }
    }
  }
}`);
    expect(k.diagnostics.concat([]).some((x) => x.message.includes('itself a state of a variation state'))).toBe(false);
    expect(variabilityLines(k, 'x').join('\n')).not.toContain('itself a state of a variation state');

    // (e) A variant state typed by the point's own machine definition, with its own transition: the superset
    // reason used to say the variant's TYPE brings the machine `a`, which named the variant itself — false on both
    // surfaces. The variant's own machine is attributed to it (`only with m::a (1 of 2)`), while the point's typed
    // machine keeps its superset refusal with the truthful reason; the walk is `reach`'s, so the variant's own
    // unreachable states are its `-behaviour-dead` warning.
    const typed = rep(`package P {
  state def Behav { state s0; transition t first s0 accept Go then s1; state s1; }
  part def Unit {
    variation state m : Behav {
      variant state a : Behav { state a0; transition ta first a0 accept Go then a1; state a1; }
      variant state b : Behav;
    }
  }
}`);
    const tl = variabilityLines(typed, 'x').join('\n');
    expect(tl).not.toContain('its type brings');
    expect(typed.diagnostics.some((x) => x.message.includes('its type brings'))).toBe(false);
    expect(tl).toContain('machine P::Unit::m::a: only with m::a (1 of 2)');
    expect(typed.diagnostics.some((x) => x.message.includes('present only in the configurations selecting m::a (1 of 2)'))).toBe(true);
    expect(tl).toContain('variant m::a — its own machine a specialises the machine Behav the point has');
    expect(typed.diagnostics.some((x) => x.message.includes('its own machine a specialises the machine Behav the point has'))).toBe(true);
    expect(typed.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead && x.message.includes('present only in the configurations selecting m::a (1 of 2)'))).toBe(true);
    expect(tl).toContain('no state machine holds the variation state m');
    expect(typed.exitCode).toBe(0);
  });

  const REDEF = (bigBody: string, baseBody = 'entry state a; state b; state c; transition t first a accept Go then b;') => `package P {
  part def Eng { state s { ${baseBody} } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state s :>> Eng::s { ${bigBody} } } } }
}`;

  it('a variant that redefines the machine (it keeps the members it redefines, sm-inherit): c is unreachable only where the redefinition is not selected', () => {
    const o = rep(REDEF('transition t2 first b accept Go then c;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.severity).toBe('warning');
    expect(d.message).toContain('walked per configuration');
    expect(d.message).toContain('the configurations selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(d.message).toContain('the configurations selecting eng::big (1 of 2): every state reachable and no transition dead');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('a correct redefinition stays silent about dead things', () => {
    const o = rep(REDEF('state d; transition t2 first b accept Go then d;', 'entry state a; state b; transition t first a accept Go then b;'));
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  const INM = (bigBody: string, baseBody = 'entry state a; state b; state c; transition t first a accept Go then b;', extra = '') => `package P {
  part def Eng { state s { ${baseBody} } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state s :>> Eng::s { ${bigBody} } } ${extra} } }
}`;

  it('a variant adding a transition inside the owner machine: c is reachable only where it is selected', () => {
    const o = rep(INM('transition t2 first b accept Go then c;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.severity).toBe('warning');
    expect(d.message).toContain('the configurations selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(d.message).toContain('the configurations selecting eng::big (1 of 2): every state reachable and no transition dead');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('a variant adding a state and its transition inside the owner machine stays silent when all is reachable', () => {
    const o = rep(INM('state d; transition t2 first b accept Go then d;', 'entry state a; state b; transition t first a accept Go then b;'));
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  it('a variant redefining a transition target leaves a state dead only in its configuration', () => {
    const o = rep(INM('transition t :>> Eng::s::t first a accept Go then c;', 'entry state a; state b; state c; transition t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) b');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('a whole-machine variant and an in-machine variant of the same point are both read', () => {
    const o = rep(INM('transition t2 first b accept Go then c;', undefined, 'variant part other : Eng { state s :>> Eng::s { entry state a9; state b9; transition t9 first a9 accept Go then b9; } }'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d).toBeDefined();
    expect(d.message).toContain('eng::other');
    expect(d.message).toContain('every state reachable and no transition dead');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  const NEST = 'entry state a; state b { entry state x; state y; transition tx first x accept Go then y; } transition t first a accept Go then b;';

  it('V6a: a variant redefining a state of the machine adds its members to it: reachability per configuration', () => {
    const o = rep(INM('state b :>> Eng::s::b { entry state i1; state i2; state i3; transition ti first i1 accept Go then i2; }', 'entry state a; state b; transition t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('walked per configuration');
    expect(d.message).toContain('selecting none of eng::big (1 of 2): every state reachable and no transition dead');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) i3');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('V6a: a correct state redefinition stays silent about dead things', () => {
    const o = rep(INM('state b :>> Eng::s::b { entry state i1; state i2; transition ti first i1 accept Go then i2; }', 'entry state a; state b; transition t first a accept Go then b;'));
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  it('R1: a state redefinition bringing an entry without redefining the one the state has is a conflict reading, nothing claimed', () => {
    const o = rep(INM('state b :>> Eng::s::b { entry state i1; state i2; }', 'entry state a; state b { entry state x; state y; } transition t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('selecting eng::big (1 of 2): conflict (eng::big: it brings an entry action to b, which has one, without redefining it)');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only') && x.message.includes('big'))).toBe(false);
  });

  const ENT = (bigEntry: string) => INM(`state b :>> Eng::s::b { ${bigEntry} }`, 'entry state a; state b { entry action en; then x; state x; state y; } transition t first a accept Go then b;');

  it('R1: an entry action the variant redefines replaces the inherited one: x is unreachable only where it is selected', () => {
    const o = rep(ENT('entry action en2 :>> Eng::s::b::en; then y;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): unreachable state(s) y');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) x');
    expect(d.message).not.toContain('conflict');
  });

  it('R1: a replaced entry that opens the same states stays silent about dead things', () => {
    const o = rep(INM('state b :>> Eng::s::b { entry action en2 :>> Eng::s::b::en; then x; }', 'entry state a; state b { entry action en; then x; state x; } transition t first a accept Go then b;'));
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  it('R1: an exit action added without redefining the inherited one is a conflict, never a pick', () => {
    const o = rep(INM('state b :>> Eng::s::b { exit action out2; }', 'entry state a; state b { exit action out1; } transition t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('conflict (eng::big: it brings an exit action to b, which has one, without redefining it)');
  });

  it('R1: an entry action the state does not have yet is just added', () => {
    const o = rep(INM('state b :>> Eng::s::b { entry action en2; }', 'entry state a; state b; transition t first a accept Go then b;'));
    expect(o.diagnostics.some((x) => x.message.includes('conflict'))).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration'))).toBe(true);
  });

  it('R2: a transition naming a state the variant redefines is resolved to the redefined state: c reachable only where selected', () => {
    const o = rep(INM('state b :>> Eng::s::b { state i; } transition t2 first b accept Go then c;', 'entry state a; state b; state c; transition t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(d.message).toContain('selecting eng::big (1 of 2): every state reachable and no transition dead');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('R2: a correct transition from a redefined state stays silent about dead things', () => {
    const o = rep(INM('state b :>> Eng::s::b { state i; } transition t2 first b accept Go then c;', 'entry state a; state b; state c; transition t first a accept Go then b; transition t3 first a accept Go2 then c;'));
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration'))).toBe(true);
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('V6b: a redefinition nested two states deep: y is unreachable only where the transition is redefined', () => {
    const o = rep(INM('state b :>> Eng::s::b { transition tx :>> Eng::s::b::tx first x accept Go then x; }', NEST));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): every state reachable and no transition dead');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) y');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  const TWO = (big: string, g2: string) => `package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state s :>> Eng::s { ${big} } } }
    variation part gear : Eng { variant part g1 : Eng; variant part g2 : Eng { state s :>> Eng::s { ${g2} } } } }
}`;

  it('V6c: variants of two variation points redefining the same machine are overlaid per configuration', () => {
    const o = rep(TWO('transition t2 first b accept Go then a;', 'state c; transition t3 first b accept Go then c;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('selecting eng::big and gear::g2 (1 of 4): every state reachable and no transition dead');
    expect(d.message).not.toContain('conflict');
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
  });

  it('V6c: two selected variants redefining the same transition differently are a conflict for that configuration, never a pick', () => {
    const o = rep(TWO('transition t4 :>> Eng::s::t first a accept Go then a;', 'transition t5 :>> Eng::s::t first a accept Go then b;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('selecting eng::big and gear::g2 (1 of 4): conflict (eng::big and gear::g2 both redefine or fill the same member');
    expect(d.message).toContain('selecting eng::big (1 of 4): unreachable state(s) b');
    expect(o.owners[0].behaviour.machines[0].readings!!.some((r) => r.why?.includes('both redefine'))).toBe(true);
  });

  const TWOB = (big: string, g2: string) => `package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { variant part small : Eng; variant part big : Eng { state s :>> Eng::s { state b :>> Eng::s::b { ${big} } } } }
    variation part gear : Eng { variant part g1 : Eng; variant part g2 : Eng { state s :>> Eng::s { state b :>> Eng::s::b { ${g2} } } } } }
}`;

  it('R5: two variants redefining the same state with disjoint members are merged, not a conflict', () => {
    const o = rep(TWOB('state i1; state i2; transition ti first i1 accept Go then i2;', 'state j1; state j2; transition tj first j1 accept Go then j2;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('selecting eng::big and gear::g2 (1 of 4)');
    expect(d.message).not.toContain('conflict');
  });

  it('R5: two variants redefining the same state and both adding a member of one name are a conflict, never a pick', () => {
    const o = rep(TWOB('state i1;', 'state i1;'));
    const d = o.diagnostics.find((x) => x.message.includes('walked per configuration'))!;
    expect(d.message).toContain('selecting eng::big and gear::g2 (1 of 4): conflict (eng::big and gear::g2 both redefine or fill the same member');
  });

  it('R3: a variant redefining the machine the point types only inherits is walked per configuration', () => {
    const o = rep(`package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Eng2 :> Eng;
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng::s { state c; transition t2 first b accept Go then c; } } } }
}`);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration'))).toBe(true);
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('var-sm6 R1: a variant redefining a machine that itself redefines an inherited one and owns no step is walked per configuration', () => {
    const o = rep(`package P {
  part def Eng { exhibit state s { entry state a; state b; state c; transition t first a accept Go then b; } }
  part def Eng2 :> Eng { exhibit state s :>> Eng::s; }
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng2::s { state e; transition t2 first b accept Go then e; } } } }
}`);
    const d = perConfig(o, 'P::Eng2::s')!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('var-sm6 R1: a state the variant adds is reachable only in its configuration, through the empty redefining usage', () => {
    const o = rep(`package P {
  part def Eng { exhibit state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Eng2 :> Eng { exhibit state s :>> Eng::s; }
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng2::s { state e; transition t2 first b accept Go then e; } } } }
}`);
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('selecting eng::big (1 of 2): every state reachable'))).toBe(true);
  });

  it('var-sm6 R1: a variant leaving an inherited state unreachable shows it only for its configuration', () => {
    const o = rep(`package P {
  part def Eng { exhibit state s { entry state a; state b; state c; transition t first a accept Go then b; transition u first b accept Go then c; } }
  part def Eng2 :> Eng { exhibit state s :>> Eng::s; }
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng2::s { transition u :>> Eng::s::u first b accept Go then b; } } } }
}`);
    const d = perConfig(o, 'P::Eng2::s')!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): every state reachable');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) c');
  });

  // var-sm6 R2: no fixed 16-group cap; a work budget instead.
  const MANY = (n: number, pad = 0) => `package P {
  part def Eng { state s { entry state a; state b; state c; ${Array.from({ length: pad }, (_, i) => `state p${i};`).join(' ')} transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { ${Array.from({ length: n }, (_, i) => `variant part v${i} : Eng { state s :>> Eng::s { transition t${i} first b accept Go then c; } }`).join(' ')} } }
}`;

  it('var-sm6 R2: more than 16 groups are walked per configuration (c unreachable only where no variant is selected)', () => {
    const o = rep(MANY(20));
    const d = o.diagnostics.find((x) => x.message.includes('the state machine P::Eng::s is walked per configuration'))!;
    expect(d).toBeDefined();
    expect(d.message).toContain('selecting eng::v19 (1 of 20): every state reachable');
    expect(o.owners[0].behaviour.machines[0].readings!!.length).toBe(20);
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('var-sm6 R2: past 16 groups a dead state is still found in one configuration only', () => {
    const src = MANY(19).replace('variant part v0 : Eng { state s :>> Eng::s { transition t0 first b accept Go then c; } }', 'variant part v0 : Eng { state s :>> Eng::s { state z; } }');
    const o = rep(src);
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.message).toContain('selecting eng::v0 (1 of 19): unreachable state(s) c, z');
    expect(d.message).toContain('selecting eng::v5 (1 of 19): every state reachable');
  });

  it('var-sm6 R2: a family past the walk budget keeps the superset-only info, no per-configuration claim', () => {
    const o = rep(MANY(20, 200));
    expect(perConfig(o, 'P::Eng::s')).toBeUndefined();
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only') && x.message.includes('v0'))).toBe(true);
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead && x.message.includes('walked per configuration'))).toBe(false);
  });

  // sm-inherit I2: Eng2::s redefines Eng::s and owns a step, so it is walked on the effective machine; a variant redefining
  // a member Eng2::s only inherits from Eng::s is overlaid on that effective machine.
  const I2 = (body: string, extra = '') => `package P {
  part def Eng { exhibit state s { entry state a; state b; state c; transition t first a accept Go then b; } }
  part def Eng2 :> Eng { exhibit state s :>> Eng::s { state d; transition t2 first b accept g2 then d; } }
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng2::s { ${body} } } ${extra} } }
}`;
  const perConfig = (o: ReturnType<typeof rep>, machine: string) => o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead && x.message.includes(`the state machine ${machine} is walked per configuration`));

  it('I2: a variant redefining a transition inherited through the redefining machine is walked per configuration', () => {
    const o = rep(I2('transition t :>> Eng::s::t first a accept Go then c;'));
    const d = perConfig(o, 'P::Eng2::s')!;
    expect(d.message).toContain('selecting none of eng::big (1 of 2): unreachable state(s) c');
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) b, d; dead transition(s) t2');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('I2: a variant redefining an inherited state with a body adds its members to the effective machine', () => {
    const o = rep(I2('state b :>> Eng::s::b { entry state i1; state i2; transition ti first i1 accept Go then i2; }'));
    const d = perConfig(o, 'P::Eng2::s')!;
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) c');
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(false);
  });

  it('I2: a variant redefining an own member of the redefining machine is walked per configuration', () => {
    const o = rep(I2('transition t2 :>> Eng2::s::t2 first b accept g2 then c;'));
    const d = perConfig(o, 'P::Eng2::s')!;
    expect(d.message).toContain('selecting eng::big (1 of 2): unreachable state(s) d');
  });

  it('I2: a correct variant over the effective machine stays silent about dead things', () => {
    const o = rep(`package P {
  part def Eng { exhibit state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Eng2 :> Eng { exhibit state s :>> Eng::s { state d; transition t2 first b accept g2 then d; } }
  part def Car { variation part eng : Eng2 { variant part small : Eng2; variant part big : Eng2 { state s :>> Eng2::s { state e; transition t3 first d accept Go then e; } } } }
}`);
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  const VSH = (inner: string, extra = '') => `package P {
  part def Car { state mode { entry state off; state fin; variation state drive { state hum; ${inner} }
    transition t1 first off accept On then drive::eco; transition t2 first off accept Fast then drive::sport;
    transition t4 first drive::eco accept Done then fin; transition t5 first drive::sport accept Done then fin; ${extra} } }
}`;
  const msgs = (o: ReturnType<typeof rep>) => o.diagnostics.map((x) => x.message).join('\n');

  it('I3 (var-sm7): a variation state own member is inherited by every chosen variant (no variant redefines it)', () => {
    const o = rep(VSH('variant state eco; variant state sport;', 'transition t6 first drive::hum accept Go then fin;'));
    const t = msgs(o);
    expect(t).toContain('walked per configuration');
    expect(o.owners[0].behaviour.machines[0].readings!).toHaveLength(2);
    expect(t).not.toContain('analysed on the superset only');
    expect(t).not.toContain('unreachable state(s) hum');
  });

  it('I3 (var-sm7): a variant with no own members still has the shared members', () => {
    const o = rep(VSH('variant state eco; variant state sport { state own; }'));
    expect(msgs(o)).toContain('walked per configuration');
    expect(o.owners[0].behaviour.machines[0].readings!.every((r) => r.conclusive)).toBe(true);
  });

  it('I3 (var-sm7): a variant redefining the shared member is walked with the redefinition, the original is not', () => {
    const o = rep(VSH('variant state eco { state hum :>> drive::hum { entry state a; state b; transition tx first a accept G then b; } } variant state sport;'));
    const t = msgs(o);
    expect(t).toContain('walked per configuration');
    expect(t).not.toContain('analysed on the superset only');
    expect(o.owners[0].behaviour.machines[0].readings!).toHaveLength(2);
    expect(o.owners[0].behaviour.machines[0].readings!.every((r) => r.conclusive)).toBe(true);
  });

  it('I3 (var-sm7): a variant member with the shared name and no redefinition is a conflict reading', () => {
    const o = rep(VSH('variant state eco { state hum; } variant state sport;'));
    const t = msgs(o);
    expect(t).toContain('conflict');
    expect(t).toContain('does not redefine');
    const rd = o.owners[0].behaviour.machines[0].readings!;
    expect(rd.find((r) => r.label.includes('eco'))!.conclusive).toBe(false);
    expect(rd.find((r) => r.label.includes('sport'))!.conclusive).toBe(true);
  });

  it('I3b (sm-par-dwell): the variation state entry action is inherited by a variant with none, and walked', () => {
    const o = rep(VSH('entry action en; variant state eco; variant state sport;'));
    const t = msgs(o);
    expect(t).toContain('walked per configuration');
    expect(t).not.toContain('conflict');
    expect(o.owners[0].behaviour.machines[0].readings!.every((r) => r.conclusive)).toBe(true);
  });

  it('I3b: a variant entry action that redefines the inherited one replaces it; one that does not is a conflict reading', () => {
    const ok = rep(VSH('entry action en; variant state eco { entry action en2 :>> drive::en; } variant state sport;'));
    expect(msgs(ok)).not.toContain('conflict');
    expect(ok.owners[0].behaviour.machines[0].readings!.every((r) => r.conclusive)).toBe(true);
    const bad = rep(VSH('entry action en; variant state eco { entry action en2; } variant state sport;'));
    expect(msgs(bad)).toContain('conflict');
    expect(msgs(bad)).toContain('does not redefine the entry action');
    const rd = bad.owners[0].behaviour.machines[0].readings!;
    expect(rd.find((r) => r.label.includes('eco'))!.conclusive).toBe(false);
    expect(rd.find((r) => r.label.includes('sport'))!.conclusive).toBe(true);
  });

  it('I3b: an exit action clashes the same way, and a kind the variant does not bring stays inherited', () => {
    const bad = rep(VSH('exit action x1; variant state eco { exit action x2; } variant state sport;'));
    expect(msgs(bad)).toContain('does not redefine the exit action');
    const keep = rep(VSH('exit action x1; variant state eco { entry action e2; } variant state sport;'));
    expect(msgs(keep)).not.toContain('conflict');
  });

  it('I3 (var-sm7): a redefinition outside the variation state stays superset-only', () => {
    const o = rep(`package P {
  part def Car { state mode { entry state off; state fin; state other; variation state drive { variant state eco { state hum :>> mode::other; } variant state sport; }
    transition t1 first off accept On then drive::eco; transition t2 first off accept Fast then drive::sport; } }
}`);
    expect(msgs(o)).not.toContain('walked per configuration');
  });

  const VSTATE = (extra: string) => `package P {
  part def Car { state mode { entry state off; state fin; variation state drive { variant state eco; variant state sport; }
    transition t1 first off accept On then drive::eco; transition t2 first off accept Fast then drive::sport; ${extra} } }
}`;

  it('a variation state: a state reached only through one variant is unreachable where the other is chosen', () => {
    const o = rep(VSTATE('transition t4 first drive::eco accept Done then fin;'));
    const d = o.diagnostics.find((x) => x.code === VARIABILITY_CODES.behaviourDead)!;
    expect(d.severity).toBe('warning');
    expect(d.message).toContain('walked per configuration');
    expect(d.message).toContain('sport (1 of 2): unreachable state(s) fin');
    expect(d.message).toContain('eco (1 of 2): every state reachable and no transition dead');
    expect(o.owners[0].behaviour.machines[0].readings!).toHaveLength(2);
    expect(o.diagnostics.some((x) => x.message.includes('itself a state'))).toBe(false);
  });

  it('a variation state where every variant reaches the same states stays silent about dead things', () => {
    const o = rep(VSTATE('transition t4 first drive::eco accept Done then fin; transition t5 first drive::sport accept Done then fin;'));
    expect(o.diagnostics.some((x) => x.code === VARIABILITY_CODES.behaviourDead)).toBe(false);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration') && x.message.includes('every state reachable'))).toBe(true);
  });

  it('a variant whose redefinition is not a whole machine keeps the superset-only line next to a readable one', () => {
    const o = rep(`package P {
  part def Eng { state s { entry state a; state b; transition t first a accept Go then b; } }
  part def Car { variation part eng : Eng { variant part small : Eng { state x { entry state y; } }
    variant part big : Eng { state s :>> Eng::s { entry state a2; state b2; transition t2 first a2 accept Go then b2; } } } }
}`);
    expect(o.diagnostics.some((x) => x.message.includes('analysed on the superset only'))).toBe(true);
    expect(o.diagnostics.some((x) => x.message.includes('walked per configuration'))).toBe(false);
    expect(o.diagnostics.every((x) => x.code !== VARIABILITY_CODES.behaviourDead)).toBe(true);
  });
});

describe('variability: per-configuration values read through the instances a path names', () => {
  const ev = (src: string) => {
    const r = variabilityReport(parseModel(src).model);
    return Object.fromEntries(r.owners.flatMap((o) => o.evaluations.flatMap((e) => e.items.map((i) => [i.configuration, i.word]))));
  };
  const NET = 'part def Net { attribute bw default 10; }';

  it('reads a value derived from one the variant redefines, and a variant typed by a specialised definition', () => {
    expect(ev(`package P { part def Net { attribute base default 10; attribute bw = base; } part sys { variation part net : Net { variant part fast : Net { attribute :>> base = 20; } variant part slow : Net { attribute :>> base = 5; } } assert constraint { net.bw >= 8 } } }`)).toEqual({ 'net = net::slow': 'VIOLATED' });
    expect(ev(`package P { ${NET} part def Slow :> Net { attribute :>> bw = 5; } part def Fast :> Net { attribute :>> bw = 20; } part sys { variation part net : Net { variant part fast : Fast; variant part slow : Slow; } assert constraint { net.bw >= 8 } } }`)).toEqual({ 'net = net::slow': 'VIOLATED' });
  });

  it('reads a variation attribute named alone as its selected variant', () => {
    expect(ev('package P { part sys { variation attribute bw : Real { variant attribute hi = 20.0; variant attribute lo = 5.0; } assert constraint { bw >= 8 } } }')).toEqual({ 'bw = bw::lo': 'VIOLATED' });
  });

  it('reads a body with unit literals in SI, converting each variant\'s unit, and gives no verdict when dimensions disagree', () => {
    const body = (lit: string) => `package P { part def Net { attribute bw default 10 [kB/s]; } part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = 0.02 [MB/s]; } variant part slow : Net { attribute :>> bw = 5 [kB/s]; } } assert constraint { net.bw >= ${lit} } } }`;
    expect(ev(body('8 [kB/s]'))).toEqual({ 'net = net::slow': 'VIOLATED' });
    expect(Object.values(ev(body('8 [kg]')))).toEqual(['UNDECIDED', 'UNDECIDED']);
  });

  it('compares equal amounts in two units as equal, and never two units by their bare numbers', () => {
    const word = (m: string, c: string, relation: string) =>
      [...new Set(Object.values(ev(`package P { part def Q { attribute q = 1.0; } part def Fam { attribute m : ISQ::MassValue = ${m}; attribute c : ISQ::MassValue = ${c}; attribute k : ISQ::MassValue = m * 1.0;
        variation part pt : Q { variant part va; variant part vb; } assert constraint { (${relation}) and pt.q > 0.0 } } }`)))];
    const holds: string[][] = [];
    for (const [m, c] of [['5000 [g]', '5 [kg]'], ['700 [g]', '0.7 [kg]'], ['0.1 [kg]', '100 [g]']] as const) {
      for (const r of ['m == c', 'm >= c', 'm <= c', 'm / c == 1.0', `m == ${c}`]) expect(word(m, c, `not (${r})`), `not ${r}: ${m}, ${c}`).toEqual(['VIOLATED']);
      for (const r of ['m != c', 'm > c', 'm < c']) expect(word(m, c, r), `${r}: ${m}, ${c}`).toEqual(['VIOLATED']);
      holds.push(word(m, c, 'm == c'));
      // k is computed, and has no exact reading here: no verdict where the two meet, and none by 5000 against 5.
      expect(['UNDECIDED', undefined]).toContain(word(m, c, 'k == c')[0]);
    }
    expect(holds).toEqual([[], [], []]); // what holds in every configuration names none
  });

  it('keeps a verdict where two units are in the body and never meet, and reads a value by all its digits', () => {
    const word = (m: string, c: string, relation: string) =>
      variabilityReport(parseModel(`package P { part def Q { attribute q = 1.0; } part def Fam { attribute m : ISQ::MassValue = ${m}; attribute c : ISQ::MassValue = ${c};
        variation part pt : Q { variant part va; variant part vb; } assert constraint { (${relation}) and pt.q > 0.0 } } }`).model).owners[0]!.evaluations[0]!.verdict;
    expect(word('5000 [g]', '5 [kg]', 'm < 6000.0 [g] and c < 12.0 [kg]')).toBe('holds');
    expect(word('5000 [g]', '5 [kg]', 'm < 4000.0 [g] or c > 12.0 [kg]')).toBe('violated');
    // A bare number beside grams says no one mass.
    expect(word('5000 [g]', '5 [kg]', 'm < 6000.0 and c < 12.0')).toBe('undecided');
    // Here they meet, beside a bare number: no one unit to read the body in.
    expect(word('5000 [g]', '5 [kg]', 'm > 1.0 and m < c')).toBe('undecided');
    // The double of 0.30000000000000001 is 0.3; the number is not.
    // It is read as a sum of two masses, which has no exact reading beside another unit here: no verdict, and none by the double.
    expect(word('0.30000000000000001 [kg]', '300 [g]', 'm == c')).toBe('undecided');
    expect(word('0.3 [kg]', '300 [g]', 'm == c')).toBe('holds');
    expect(word('300 [g]', '300 [g]', '0.30000000000000001 == 0.3')).toBe('violated');
    const plain = (v: string) => variabilityReport(parseModel(`package P { part def Q { attribute q = 1.0; } part def Fam { attribute a = ${v}; variation part pt : Q { variant part va; variant part vb; } assert constraint { a == 0.3 and pt.q > 0.0 } } }`).model).owners[0]!.evaluations[0]!.verdict;
    expect([plain('0.30000000000000001'), plain('0.3')]).toEqual(['violated', 'holds']);
  });

  it('gives no verdict where a variant redefines a value bound with `=` (the model contradicts itself)', () => {
    const r = ev(`package P { part def Net { attribute bw = 10; } part sys { variation part net : Net { variant part fast : Net { attribute :>> bw = 20; } variant part slow : Net { attribute :>> bw = 5; } } assert constraint { net.bw >= 8 } } }`);
    expect(Object.values(r)).toEqual(['UNDECIDED', 'UNDECIDED']);
  });

  it('reads a derived quantity in SI: operands in other units converted, a new dimension carried, a mismatch undecided', () => {
    const fam = (net: string, assert: string) =>
      `package P { part def Net { ${net} } part sys { variation part net : Net { variant part fast : Net { attribute :>> a = 2000 [kB/s]; } variant part slow : Net { attribute :>> a = 3 [kB/s]; } } assert constraint { ${assert} } } }`;
    // 3 kB/s + 1 MB/s is 1003 kB/s, not 4: each operand read in its own unit, the sum in SI.
    expect(ev(fam('attribute a default 1 [kB/s]; attribute c default 1 [MB/s]; attribute bw = a + c;', 'net.bw >= 1500 [kB/s]'))).toEqual({ 'net = net::slow': 'VIOLATED' });
    // kB/s times s is kB, a dimension no operand carries.
    expect(ev(fam('attribute a default 1 [kB/s]; attribute t default 2 [s]; attribute vol = a * t;', 'net.vol >= 10 [kB]'))).toEqual({ 'net = net::slow': 'VIOLATED' });
    // A unit literal inside the derivation.
    expect(ev(fam('attribute a default 1 [kB/s]; attribute bw = a + 5 [kB/s];', 'net.bw >= 10 [kB/s]'))).toEqual({ 'net = net::slow': 'VIOLATED' });
    // kB/s plus s: no verdict.
    expect(Object.values(ev(fam('attribute a default 1 [kB/s]; attribute t default 2 [s]; attribute bw = a + t;', 'net.bw >= 8 [kB/s]')))).toEqual(['UNDECIDED', 'UNDECIDED']);
  });
});

describe('variability — redundant constraints (V3)', () => {
  const fam = (cons: string) => `package P { part def E; abstract part fam {
    variation part a { variant part a1 : E; variant part a2 : E; }
    variation part b { variant part b1 : E; variant part b2 : E; }
    ${cons}
  } }`;
  const red = (src: string) => variabilityReport(parseModel(src).model).owners[0].analysis!.redundant;
  const diag = (src: string) => variabilityReport(parseModel(src).model).diagnostics.filter((d) => d.code === VARIABILITY_CODES.redundantConstraint);

  it('a duplicate: the later one in text order is reported', () => {
    const s = fam('assert constraint c1 { a == a::a1 implies b == b::b1 } assert constraint c2 { a == a::a1 implies b == b::b1 }');
    expect(red(s)).toEqual(['c2']);
    expect(diag(s)).toHaveLength(1);
    expect(variabilityLines(variabilityReport(parseModel(s).model), 'x').join('\n')).toContain('redundant constraints: c2');
  });
  it('a tautology is reported', () => {
    expect(red(fam('assert constraint t { a == a::a1 or not (a == a::a1) }'))).toEqual(['t']);
  });
  it('one implied by the one-of semantics of a point is reported', () => {
    expect(red(fam('assert constraint k { a == a::a1 or a == a::a2 }'))).toEqual(['k']);
    expect(red(fam('assert constraint k { not (a == a::a1 and a == a::a2) } assert constraint m { a == a::a1 implies b == b::b1 }'))).toEqual(['k']);
  });
  it('a constraint that cuts a configuration is silent', () => {
    expect(red(fam('assert constraint c { a == a::a1 implies b == b::b1 }'))).toEqual([]);
    expect(diag(fam('assert constraint c { a == a::a1 implies b == b::b1 }'))).toEqual([]);
  });
  it('a void family is silent', () => {
    const s = fam('assert constraint c1 { a == a::a1 } assert constraint c2 { a == a::a2 }');
    expect(variabilityReport(parseModel(s).model).owners[0].analysis!.void).toBe(true);
    expect(red(s)).toEqual([]);
  });
  it('a family with an unread constraint is silent', () => {
    const s = fam('assert constraint t { a == a::a1 or not (a == a::a1) } assert constraint u { 1 == 1 }');
    expect(red(s)).toEqual([]);
  });
  it('a cut enumeration is silent', () => {
    const pts = Array.from({ length: 21 }, (_, i) => `variation part p${i} { variant part v${i}a : E; variant part v${i}b : E; }`).join(' ');
    const o = variabilityReport(parseModel(`package P { part def E; abstract part fam { ${pts} assert constraint t { p0 == p0::v0a or not (p0 == p0::v0a) } } }`).model).owners[0];
    expect(o.analysis!.established).toBe(false);
    expect(o.analysis!.redundant).toEqual([]);
  });
});

/**
 * A selection constraint used to be read only when written directly in the superset owner's body; anywhere
 * else it was SILENTLY IGNORED, and the family reported HOLDS over a constraint it never applied — the silent
 * pass the exit-2 contract exists to prevent. Every placement is now reported NOT READ with its reason
 * (SysML v2 §7.6.7; informative Annex A.12 give one owner-body form and no placement rule: reading only the
 * owner's direct `assert` members is a stated profile limit, not a model defect). A configuration-body clause
 * withholds that configuration's verdict and keeps the family count exact; the other four make the family
 * count an upper bound; and the withheld verdict runs AFTER the `violated` computation, so a decided VIOLATED
 * is never downgraded. Each owner reports its own placements: a clause a nested superset owner reads can still
 * be displaced for its enclosing owner, never twice for one owner.
 */
describe('variability — constraints outside the superset owner body (S4)', () => {
  const R = (s: string) => variabilityReport(parseModel(s).model);
  const lines = (r: ReturnType<typeof variabilityReport>) => variabilityLines(r, 'x').join('\n');
  /** The owner named `name` (`owners[0]` is the outermost). */
  const own = (r: ReturnType<typeof variabilityReport>, name: string) => r.owners.find((o) => o.name === name)!;

  it('a constraint over a point written outside the superset owner body is reported and never leaves a silent HOLDS', () => {
    // A configuration body: that configuration gets no verdict; the family count stays exact.
    const g = R(`package G { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part c1 :> Unit { part :>> engine = engine::e4; assert constraint k { engine == engine::e6 } } }`);
    const go = g.owners[0]!;
    expect(go.displaced).toHaveLength(1);
    expect(go.displaced[0]!.placement).toBe('configuration-body');
    expect(go.displaced[0]!.scope).toBe('configuration');
    expect(go.displaced[0]!.configurationId).toBe(cfg(go, 'G::c1').id);
    expect(go.analysis!.exact).toBe(true);
    expect(cfg(go, 'G::c1').status).toBe('not-evaluated');
    expect(cfg(go, 'G::c1').note).toContain('no verdict is given over it');
    expect(lines(g)).toContain('constraint k: NOT READ — it is written in the body of the configuration G::c1');
    expect(lines(g)).not.toContain('configuration G::c1: HOLDS');
    expect(g.exitCode).toBe(2);

    // One level inside the configuration: still the configuration body (the scan walks the ancestor chain).
    const deep = R(`package N { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part c1 :> Unit { part :>> engine = engine::e4;
        part inner { assert constraint k { engine == engine::e6 } } } }`);
    const deepo = deep.owners[0]!;
    expect(deepo.displaced).toHaveLength(1);
    expect(deepo.displaced[0]!.placement).toBe('configuration-body');
    expect(deepo.displaced[0]!.configurationId).toBe(cfg(deepo, 'N::c1').id);
    expect(cfg(deepo, 'N::c1').status).toBe('not-evaluated');
    expect(lines(deep)).not.toContain('configuration N::c1: HOLDS');
    expect(deep.exitCode).toBe(2);

    // A PARTIAL configuration carrying the clause: the completion claim is withheld with the verdict. The
    // clause may exclude the very completion the enumeration would offer (`k` reads `engine == engine::e6`,
    // but the offered completion keeps `engine = engine::e4`), so offering one would be a claim the model's
    // own unread clause contradicts — `NOT EVALUATED` + the note, exactly as the guide and catalogue say.
    const partial = R(`package PC { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Fam {
        variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; }
        variation part gear : Engine { variant part auto : E4; variant part man : E6; } }
      part c1 : Fam { part :>> engine = engine::e4; assert constraint k { engine == engine::e6 } } }`);
    const po = partial.owners[0]!;
    expect(po.displaced).toHaveLength(1);
    expect(po.displaced[0]!.placement).toBe('configuration-body');
    expect(po.displaced[0]!.configurationId).toBe(cfg(po, 'PC::c1').id);
    expect(cfg(po, 'PC::c1').status).toBe('not-evaluated');
    expect(cfg(po, 'PC::c1').note).toContain('no verdict is given over it');
    expect(cfg(po, 'PC::c1').completes).toBeUndefined();
    expect(lines(partial)).toContain('configuration PC::c1: NOT EVALUATED');
    expect(lines(partial)).not.toContain('configuration PC::c1: PARTIAL');
    expect(lines(partial)).not.toContain('completes:');
    expect(partial.exitCode).toBe(2);

    // A variant body: the family count becomes an upper bound, the configurations HOLDS over the constraints read.
    const bb = R(`package B { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine {
        variant part e4 : E4 { assert constraint k { engine == engine::e6 } }
        variant part e6 : E6; } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const bbo = bb.owners[0]!;
    expect(bbo.displaced.map((d) => d.placement)).toEqual(['variant-body']);
    expect(bbo.analysis!.exact).toBe(false);
    expect(lines(bb)).toContain('family: at most 2 valid of 2 structural');
    expect(cfg(bbo, 'B::c').status).toBe('holds-over-read-constraints');
    expect(bb.exitCode).toBe(2);

    // On an enclosing element naming a nested owner's point.
    const h = R(`package H { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Outer {
        part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
        part u : Unit { part :>> engine = engine::e4; }
        assert constraint k { engine == engine::e6 } } }`);
    const ho = h.owners[0]!;
    expect(ho.displaced.map((d) => d.placement)).toEqual(['enclosing-element']);
    expect(lines(h)).toContain('family: at most 2 valid of 2 structural');
    expect(h.exitCode).toBe(2);

    // The same clause written directly in the enclosing package: the immediate owner IS an ancestor of the owner,
    // so the reason keeps naming it as the enclosing element (the chain check must not turn this into a sibling
    // report).
    const pkg = R(`package P2 { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      assert constraint s { Unit::engine == Unit::engine::e6 }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const pkgo = pkg.owners[0]!;
    expect(pkgo.displaced.map((d) => d.placement)).toEqual(['enclosing-element']);
    expect(pkgo.displaced[0]!.holder).toBe('P2');
    expect(pkgo.displaced[0]!.reason).toContain('it is written on the enclosing element P2');
    expect(pkg.exitCode).toBe(2);

    // In a SIBLING element of the owner: before this fix the scan tested only the immediate owner against the
    // owner's ancestors, so the clause was skipped entirely — exit 0, `2 valid of 2`, `HOLDS`, no NOT READ row.
    const sib = R(`package S { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part sib { assert constraint s { Unit::engine == Unit::engine::e6 } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const sibo = sib.owners[0]!;
    expect(sibo.displaced).toHaveLength(1);
    expect(sibo.displaced[0]!.placement).toBe('enclosing-element');
    expect(sibo.displaced[0]!.holder).toBe('S::sib');
    expect(lines(sib)).toContain('it is written in the body of S::sib, which is outside the superset owner\'s body and not below it');
    expect(lines(sib)).toContain('family: at most 2 valid of 2 structural');
    expect(cfg(sibo, 'S::c').status).toBe('holds-over-read-constraints');
    expect(lines(sib)).toContain('configuration S::c: HOLDS (over the constraints read)');
    expect(sib.exitCode).toBe(2);

    // Deep in a sibling subtree: a shared ancestor is on the clause's chain but not the immediate owner.
    const sibDeep = R(`package S2 { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit2 { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part outer { part sib { assert constraint s2 { Unit2::engine == Unit2::engine::e6 } } }
      part c2 :> Unit2 { part :>> engine = engine::e4; } }`);
    const sdo = sibDeep.owners[0]!;
    expect(sdo.displaced).toHaveLength(1);
    expect(sdo.displaced[0]!.placement).toBe('enclosing-element');
    expect(sdo.displaced[0]!.holder).toBe('S2::outer::sib');
    expect(lines(sibDeep)).toContain('family: at most 2 valid of 2 structural');
    expect(sibDeep.exitCode).toBe(2);

    // A clause under an element that encloses the owner but does not hold the owner's chain (a sibling of the
    // owner's enclosing element).
    const deepOwner = R(`package S3 { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Outer { part def Unit3 { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } } }
      part sib3 { assert constraint s3 { Outer::Unit3::engine == Outer::Unit3::engine::e6 } }
      part c3 :> Outer::Unit3 { part :>> engine = engine::e4; } }`);
    const doo = deepOwner.owners.find((o) => o.name === 'S3::Outer::Unit3')!;
    expect(doo.displaced).toHaveLength(1);
    expect(doo.displaced[0]!.placement).toBe('enclosing-element');
    expect(doo.displaced[0]!.holder).toBe('S3::sib3');
    expect(lines(deepOwner)).toContain('family: at most 2 valid of 2 structural');
    expect(deepOwner.exitCode).toBe(2);

    // In another root package: no ancestor is shared at all, so the total fallback reports it rather than
    // skipping it (the plan's §B.2 "else skip" class, superseded by the universal claim: a skipped clause that
    // names a point is a silent pass).
    const dis = R(`package Sx { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part c :> Unit { part :>> engine = engine::e4; } }
      package Xx { assert constraint s { Sx::Unit::engine == Sx::Unit::engine::e6 } }`);
    const diso = dis.owners[0]!;
    expect(diso.displaced).toHaveLength(1);
    expect(diso.displaced[0]!.placement).toBe('enclosing-element');
    expect(diso.displaced[0]!.holder).toBe('Xx');
    expect(lines(dis)).toContain('family: at most 2 valid of 2 structural');
    expect(dis.exitCode).toBe(2);

    // At the file's ROOT namespace: `model.ancestors(c.id)` is empty, so the total fallback must name the root
    // namespace rather than print an empty holder (`the body of ,` on both surfaces, `"holder": ""` in `--json`).
    // The owner is in a package, so this is not an all-top-level file.
    const rootClause = R(`package Rt { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; } }
      part c :> Unit { part :>> engine = engine::e4; } }
      assert constraint s { Rt::Unit::engine == Rt::Unit::engine::e6 }`);
    const rco = rootClause.owners[0]!;
    expect(rco.displaced).toHaveLength(1);
    expect(rco.displaced[0]!.placement).toBe('enclosing-element');
    expect(rco.displaced[0]!.holder).toBeUndefined();
    expect(rco.displaced[0]!.reason).not.toContain('body of ,');
    expect(rco.displaced[0]!.reason).toContain("at the file's root namespace");
    expect(lines(rootClause)).toContain("it is written at the file's root namespace");
    expect(rootClause.exitCode).toBe(2);

    // In another nested element of the owner (not a configuration, a variant or the owner).
    const ne = R(`package NE { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; }
        part plain { assert constraint k { engine == engine::e6 } } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const neo = ne.owners[0]!;
    expect(neo.displaced.map((d) => d.placement)).toEqual(['nested-element']);
    expect(lines(ne)).toContain('family: at most 2 valid of 2 structural');
    expect(ne.exitCode).toBe(2);

    // As a `require`/`assume` clause of the owner: inside the displaced candidate set (only the owner's direct
    // `assert` members are read).
    const i = R(`package I { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; }
        require constraint k { engine == engine::e6 } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const io = i.owners[0]!;
    expect(io.displaced.map((d) => d.placement)).toEqual(['require-assume']);
    expect(io.displaced[0]!.reason).toContain('it is a `require` clause of the owner');
    expect(lines(i)).toContain('family: at most 2 valid of 2 structural');
    expect(i.exitCode).toBe(2);

    // A plain `constraint` usage directly in the owner's body: refused for what it is. The reason used to call it
    // a `require` or `assume` clause, which is false (the role is absent, not require/assume).
    const bare = R(`package BC { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; }
        constraint bare { engine == engine::e6 } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const bareo = bare.owners[0]!;
    expect(bareo.displaced.map((d) => d.placement)).toEqual(['require-assume']);
    expect(bareo.displaced[0]!.reason).toContain('it is a plain `constraint` usage in the owner\'s body, not an `assert constraint`');
    expect(bareo.displaced[0]!.reason).not.toContain('`require` or `assume`');
    expect(lines(bare)).toContain('family: at most 2 valid of 2 structural');
    expect(bare.exitCode).toBe(2);

    // A nested superset owner's clause: the outer family becomes an upper bound and gets no bare HOLDS, while the
    // nested owner still reads the clause and decides its dead variant — the per-owner double report.
    const ll = R(`package LL { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part e : Engine {
        variant part e4 : E4;
        variant part e6 : E6 {
          variation part inner : Engine { variant part i1 : E4; variant part i2 : E6; }
          assert constraint onlyI1 { inner == inner::i1 } } } }
      part u : Unit { part :>> e = e::e4; } }`);
    const outer = own(ll, 'LL::Unit');
    const nested = own(ll, 'LL::Unit::e::e6');
    expect(outer.analysis!.exact).toBe(false);
    expect(outer.analysis!.valid).toBe(3);
    expect(lines(ll)).toContain('at most 3 valid of 3 structural');
    expect(cfg(outer, 'LL::u').status).not.toBe('holds');
    expect(nested.constraints.find((c) => c.name === 'onlyI1')!.read).toBe(true);
    expect(nested.analysis!.dead).toContain('inner::i2');
    expect(outer.displaced).toHaveLength(1);
    expect(outer.displaced[0]!.id).toBe(nested.constraints.find((c) => c.name === 'onlyI1')!.id);
    expect(ll.exitCode).toBe(2);

    // A VIOLATED configuration that also carries a configuration-body clause stays VIOLATED: the withheld branch
    // runs after `bad`, so a decided negative is never downgraded.
    const w = R(`package W { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine { variant part e4 : E4; variant part e6 : E6; }
        assert constraint only4 { engine == engine::e4 } }
      part c1 :> Unit { part :>> engine = engine::e6; assert constraint k { engine == engine::e6 } } }`);
    const wo = w.owners[0]!;
    expect(cfg(wo, 'W::c1').status).toBe('violated');
    expect(w.diagnostics.some((d) => d.code === VARIABILITY_CODES.constraintViolated && d.severity === 'error')).toBe(true);
    expect(wo.displaced).toHaveLength(1);
    expect(w.exitCode).toBe(1);

    // Two independent owners that mention no point of each other: nothing is displaced, both configurations hold.
    const neg = R(`package Neg { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def A { variation part a : Engine { variant part a1 : E4; variant part a2 : E6; }
        assert constraint ca { a == a::a1 } }
      part def B { variation part b : Engine { variant part b1 : E4; variant part b2 : E6; }
        assert constraint cb { b == b::b1 } }
      part x : A { part :>> a = a::a1; } part y : B { part :>> b = b::b1; } }`);
    expect(neg.owners).toHaveLength(2);
    for (const o of neg.owners) expect(o.displaced).toEqual([]);
    for (const o of neg.owners) expect(o.configurations[0]!.status).toBe('holds');
    expect(neg.exitCode).toBe(0);

    // Accepted over-approximation (a FALSE REFUSAL, sound direction): two variability owners each name their own
    // point `engine`, and the mention test is name-based, so each owner reports the other's direct `assert` as
    // displaced although neither clause crosses an owner. The candidate set is model-wide, so this applies to ANY
    // two variability owners in the loaded model that share a point name — across packages and files too, and
    // each of three such owners reports the other two. Both families become upper bounds (exit 2); the negative
    // control above (distinct point names) stays clean. Pinned so the false refusal is a known, accepted cost of
    // the total scan and not silently ignored.
    const coll = R(`package Coll { part def Engine; part def E4 :> Engine; part def E6 :> Engine;
      part def A { variation part engine : Engine { variant part a4 : E4; variant part a6 : E6; }
        assert constraint ca { engine == engine::a4 } }
      part def B { variation part engine : Engine { variant part b4 : E4; variant part b6 : E6; }
        assert constraint cb { engine == engine::b4 } }
      part x : A { part :>> engine = engine::a4; } part y : B { part :>> engine = engine::b4; } }`);
    expect(coll.owners).toHaveLength(2);
    for (const o of coll.owners) {
      expect(o.displaced).toHaveLength(1);
      expect(o.displaced[0]!.placement).toBe('enclosing-element');
      expect(o.analysis!.exact).toBe(false);
    }
    expect(coll.exitCode).toBe(2);

    // Asymmetry: `assert not constraint` is a direct `assert` member refused with its own reason, while a
    // displaced value clause (a body past the atom grammar, in a variant body) is reported and never leaks into
    // the lane-2 evaluations.
    const asym = R(`package Asym { part def Engine { attribute mass : Real; } part def E4 :> Engine; part def E6 :> Engine;
      part def Unit { variation part engine : Engine {
        variant part e4 : E4 { assert constraint v { engine.mass <= 5 } }
        variant part e6 : E6; }
        assert not constraint n { engine == engine::e6 } }
      part c :> Unit { part :>> engine = engine::e4; } }`);
    const ao = asym.owners[0]!;
    const notC = ao.constraints.find((c) => c.name === 'n')!;
    expect(notC.read).toBe(false);
    expect(notC.reason).toContain('negated assertion');
    expect(ao.displaced.map((d) => d.name)).toEqual(['v']);
    expect(ao.displaced[0]!.placement).toBe('variant-body');
    expect(ao.evaluations.every((e) => e.name !== 'v')).toBe(true);
    expect(asym.exitCode).toBe(2);
  });
});
