import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSampleModel, isRelationship, Model, ModelFactory, type ChangeEvent, type ElementRecord } from '@core/index';
import {
  measureTextHealth,
  parseModel,
  redefinitionsDirtiedBy,
  redefinitionsToRetarget,
  retargetRedefinitions,
  serializeModel,
  settleRedefinitions,
} from '@text/index';
import { quoteName } from '@text/serializer';
import { validate } from '@validation/index';
import {
  NOTE_BODY_TERMINATOR,
  UnwritableNoteBodyError,
  checkConstraints,
  effectiveNameOf,
  effectiveQualifiedName,
} from '@semantics/index';
import { parseDocument } from '@text/langium/module';
import { loadModelText } from '@text/load';
import { negatedClauseBody } from '@semantics/requirements';

/** Attributes that carry semantic meaning for round-trip comparison. */
const KEY_ATTRS = [
  'type',
  'typeRef',
  'value',
  'valueText',
  'direction',
  'multiplicity',
  'reqId',
  'text',
  'trigger',
  'guard',
  'effect',
  'importedName',
  'body',
  'expression',
  'stateSubaction',
  'requirementRole',
  // Round-trip-fidelity milestone (H17 wave 1): these were captured by the
  // parser but never re-emitted, and were invisible to this signature helper.
  'visibility',
  'metadata',
  'modifiers',
  'filters',
  'language',
  // Round-trip-fidelity milestone (H17 wave 3): dedicated statement attrs.
  'succession',
  'actionKind',
  'actionTarget',
  'via',
  'loopKind',
  'loopVar',
  'loopVarType',
  'condition',
  'collection',
  'thenTarget',
  'elseTarget',
  'hasElse',
  'featureRole',
  'annotation',
  'about',
  'ofPayload',
  'sendTarget',
  'sourceCrossMult',
  'targetCrossMult',
  'endCrossMult',
  'payload',
  'clients',
  'suppliers',
  // Round-trip-fidelity milestone (wave 4): pre-existing gaps.
  'conjugated',
  'aliasFor',
  // The value unit (`= 640.0 [W⋅h]`). It is a separate attribute from
  // `multiplicity` (finding D1/H11) and the serializer re-quotes whatever the
  // grammar cannot read bare, so it belongs in the round-trip signature.
  'unit',
  // The language tag on `comment … locale "en-GB"`. Listed here so the snippet
  // table below fails on a serializer that stops writing it, not only the
  // targeted tests.
  'locale',
  // The `parallel` keyword on a state definition or usage (SysML v2 §7.18.2).
  'isParallel',
] as const;

/** A stable, order-independent signature of an element. */
function signature(model: Model, el: ElementRecord): string {
  const attrs = KEY_ATTRS.filter((k) => el.attrs[k] !== undefined)
    .map((k) => `${k}=${JSON.stringify(el.attrs[k])}`)
    .sort()
    .join(',');
  const src = (el.source ?? []).map((id) => model.qualifiedName(id)).sort().join('|');
  const tgt = (el.target ?? []).map((id) => model.qualifiedName(id)).sort().join('|');
  return `${el.eClass}@@${model.qualifiedName(el.id)}@@{${attrs}}@@${src}=>${tgt}`;
}

/** Multiset of element signatures for a whole model. */
function signatures(model: Model): Map<string, number> {
  const out = new Map<string, number>();
  for (const el of model.all()) {
    const s = signature(model, el);
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

function expectSameElementSet(a: Model, b: Model): void {
  const sa = signatures(a);
  const sb = signatures(b);
  // Compare both directions for a precise diff on failure.
  const missing: string[] = [];
  for (const [k, n] of sa) if (sb.get(k) !== n) missing.push(`A->B ${k} (${n} vs ${sb.get(k) ?? 0})`);
  for (const [k, n] of sb) if (sa.get(k) !== n) missing.push(`B->A ${k} (${n} vs ${sa.get(k) ?? 0})`);
  expect(missing).toEqual([]);
  expect(b.size).toBe(a.size);
}

/** Round-trip a model: serialize → parse → expect equal element set. */
function roundTrip(model: Model): Model {
  const text = serializeModel(model);
  const { model: reparsed, diagnostics } = parseModel(text);
  const errors = diagnostics.filter((d) => d.severity === 'error');
  expect(errors, `serialized text should parse without errors:\n${text}`).toEqual([]);
  expectSameElementSet(model, reparsed);
  return reparsed;
}

describe('round-trip — buildSampleModel()', () => {
  it('serialize → parse reproduces the same element set', () => {
    const m = buildSampleModel();
    roundTrip(m);
  });

  it('serializes the sample to recognizable SysML v2 text', () => {
    const text = serializeModel(buildSampleModel());
    expect(text).toContain('package VehicleModel');
    expect(text).toContain('part def Vehicle');
    expect(text).toContain('part vehicle : Vehicle');
    expect(text).toContain('attribute mass : Real = 1500');
    expect(text).toContain('out port fuelOut');
    expect(text).toContain('connect');
    expect(text).toContain('requirement <R1> maxMass');
    expect(text).toContain('satisfy maxMass by vehicle');
  });
});

describe('round-trip — hand-written snippets', () => {
  const snippets: Array<[string, string]> = [
    [
      'parts, attributes, ports & connection',
      `package Sys {
        part def Engine;
        part vehicle {
          attribute mass : Real = 1200;
          part engine : Engine {
            out port fuelOut;
          }
          in port fuelIn;
          connect engine.fuelOut to fuelIn;
        }
      }`,
    ],
    [
      'specializations & redefinition',
      `package Spec {
        part def Base;
        part def Derived :> Base;
        attribute def MassValue;
        part b : Base {
          attribute m : MassValue [1];
        }
      }`,
    ],
    [
      'requirement, subject & satisfy',
      `package Req {
        part car;
        requirement <R7> safety {
          doc /* the system shall be safe */
        }
        satisfy safety by car;
      }`,
    ],
    [
      'enumerations & import',
      `package En {
        import Lib::Common;
        enum def Gear {
          enum park;
          enum drive;
          enum reverse;
        }
      }`,
    ],
    [
      'action successions',
      `package Act {
        action def Drive {
          action start;
          action stop;
          first start then stop;
        }
      }`,
    ],
    [
      'state machine with transition',
      `package St {
        state def Machine {
          state off;
          state running;
          transition first off accept ignition if ready do crank then running;
        }
      }`,
    ],
    [
      'allocation across features',
      `package Al {
        action behavior;
        part component;
        allocate behavior to component;
      }`,
    ],
    [
      'dependency between parts',
      `package Dep {
        part a;
        part b;
        dependency a to b;
      }`,
    ],
    [
      'visibility keywords (public / private / protected)',
      `package Vis {
        public part def A;
        private part b : A;
        protected attribute x : A;
      }`,
    ],
    [
      'prefix metadata (#) & feature modifiers (ordered / nonunique)',
      `package Meta {
        #Safety part def Critical;
        attribute readings : Real ordered nonunique;
      }`,
    ],
    [
      'import with visibility & filters',
      `package Imp {
        private import Lib::Common;
        import Lib::All::*[x > 0];
      }`,
    ],
    [
      'free-standing block comment (textual representation)',
      `package Cmt {
        /* a free-standing note */
        part p;
      }`,
    ],
    [
      'behavior actions (accept / send / perform)',
      `package Beh {
        action def Proc {
          accept startSignal;
          send readySignal via outPort to controller;
          perform subtask;
        }
      }`,
    ],
    [
      'loops (while / for)',
      `package Loops {
        action def Run {
          while x > 0 {
            action tick;
          }
          for i : Int in items {
            action step;
          }
        }
      }`,
    ],
    [
      'if / then / else (body form)',
      `package Cond {
        action def Decide {
          if ready {
            action go;
          } else {
            action wait;
          }
        }
      }`,
    ],
    [
      'if with target (no body)',
      `package Cond2 {
        action def Route {
          if go finish;
        }
      }`,
    ],
    [
      'return statement',
      `package Ret {
        action def Compute {
          return result;
        }
      }`,
    ],
    [
      'requirement clauses (subject / require)',
      `package Rq {
        part vehicle;
        requirement <R1> massReq {
          subject vehicle;
          require { mass < 1500 }
        }
      }`,
    ],
    [
      'state behaviours (entry / do / exit)',
      `package St2 {
        state def Machine {
          state running {
            entry startup;
            do process;
            exit shutdown;
          }
        }
      }`,
    ],
    [
      'metadata annotation (@)',
      `package Ann {
        part def Component;
        @Safety about Component;
      }`,
    ],
    [
      'metadata annotation (keyword form, SysML 7.27.2 example)',
      `package AnnK {
        part def Design;
        part def Other;
        metadata def ApprovalAnnotation {
          attribute approved : Boolean;
          attribute approver : String;
        }
        metadata ApprovalAnnotation about Design {
          approved = true;
          approver = "John Smith";
        }
        metadata ApprovalAnnotation about Design, Other;
      }`,
    ],
    [
      'dependency with multiple clients & suppliers',
      `package Dm {
        part a;
        part b;
        part c;
        part d;
        dependency a, b to c, d;
      }`,
    ],
    [
      'flow with payload (of … from … to …)',
      `package Fl {
        item def Fuel;
        part a;
        part b;
        flow of Fuel from a to b;
      }`,
    ],
    [
      'generic definition send target (to …)',
      `package Snd {
        part receiver;
        action notify to receiver;
      }`,
    ],
    [
      'constraint body with both a member and a trailing expression',
      `package Cx {
        part def T;
        constraint c {
          part x : T;
          x <= 10
        }
      }`,
    ],
    [
      'metadata definition & usage (keyword form)',
      `package Md {
        metadata def M;
        metadata m;
      }`,
    ],
    [
      'endpoint-less flow & connection usages',
      `package Fu {
        item def T;
        flow f : T;
        connection def C;
        connection c : C;
      }`,
    ],
    [
      'binding connector (bind a = b)',
      `package Bd {
        part a;
        part b;
        bind a = b;
      }`,
    ],
    [
      'alias for a resolved target',
      `package Al2 {
        part a;
        alias b for a;
      }`,
    ],
    [
      'forward disjoint (target declared later) — F4',
      `package Dj {
        part def A;
        disjoint A from B;
        part def B;
      }`,
    ],
    [
      'forward subsetting statement (target declared later) — F4',
      `package Fs {
        part a;
        subset a subsets b;
        part b;
      }`,
    ],
    [
      'names needing quotes (spaces & reserved words)',
      `package Q {
        part 'my part';
        attribute 'true';
      }`,
    ],
    [
      'names with numbers and underscores (finding L10)',
      `package Nu {
        part wheel_01;
        action drive2;
      }`,
    ],
    [
      'empty body (finding L10)',
      `package Eb {
        part def Empty {}
      }`,
    ],
    [
      'deep nesting 4 levels (finding L10)',
      `package Dn {
        part a {
          part b {
            part c {
              part d;
            }
          }
        }
      }`,
    ],
    [
      'quoted name with escaped quote (finding L10)',
      `package Sq {
        part 'Price of X (US\\'O\\'Clock estimate)';
      }`,
    ],
    [
      'doc-commented definition (finding L10)',
      `package Dc {
        part def Motor {
          doc /* A powered rotational actuator */
        }
      }`,
    ],
    [
      'keyword-less enum literals keep no ref keyword (F5 residual)',
      `package En {
        enum def Gear {
          low = 0.25;
          high = 1;
        }
      }`,
    ],
    [
      'explicit ref prefix keeps the ref keyword (F5 residual)',
      `package Rf {
        part def A;
        ref x :>> A;
      }`,
    ],
    [
      'message and rendering keywords map to eClasses (C9-residual follow-up)',
      `package Mr {
        message def M;
        message m;
        rendering def R;
        rendering r;
      }`,
    ],
    [
      'assign := and attribute := keep the initial-value operator (F-follow-up)',
      `package Av {
        action def A {
          assign x := 5;
        }
        part def X {
          attribute a := 3;
        }
      }`,
    ],
    [
      // `default` is a different statement from `=`: overridable by a
      // redefinition, where `=` binds every instance. The mapper used to drop it.
      'default = and default := keep the default keyword',
      `package Dv {
        part def P {
          attribute load default = 1.0;
          attribute rate default := 2.0;
          attribute bound = 3.0;
        }
        part p : P {
          attribute :>> load = 50.0;
        }
      }`,
    ],
    [
      'value units: compound, quoted, qualified and prefixed spellings',
      `package Un {
        attribute energy : ISQ::EnergyValue = 640.0 ['W\u22c5h'];
        attribute cruise : ISQ::SpeedValue = 25.0 [SI::'metre per second'];
        attribute link : ISQ::BinaryDigitRateValue = 100.0 [Mbit/s];
        attribute panel : ISQ::AreaValue = 1.5 ['m\u00b2'];
      }`,
    ],
    [
      'alias/bind bodies and doc names survive (F-follow-up)',
      `package Ab {
        part a;
        alias b for a {
          doc /* the aliased part */
        }
        bind c = a {
          doc /* bound connector */
        }
        doc overview /* the big picture */
      }`,
    ],
    [
      'a comment keeps its name, its about targets and its locale',
      `package Cm {
        part def Engine;
        part def Wheel;
        comment Note about Engine, Wheel locale "en-GB" /* what the reader should know */
      }`,
    ],
    [
      'a quote inside a locale or a language tag survives the save',
      `package Cq {
        comment N locale "en\\"GB" /* an awkward tag */
        rep R language "a\\"b" /* an awkward language */
      }`,
    ],
  ];

describe('allocation definitions and typed allocations (§7.15)', () => {
  it('are read and written back, with their ends and the definition’s ends they redefine', () => {
    const src = `package P { part def A; part def B;
      allocation def Link { end src : A; end dst : B; }
      part a : A; part b : B; allocation edge : Link allocate src ::> a to dst ::> b { allocate a to b; }
    }`;
    const first = parseModel(src);
    expect(first.diagnostics.map((d) => [d.severity, d.code])).toEqual([['info', 'mapper/kept-as-written']]);
    const [edge, inner] = first.model.all().filter((e) => e.eClass === 'Allocation');
    expect([edge.declaredName, edge.attrs.definedBy, inner.ownerId]).toEqual(['edge', 'Link', edge.id]);
    expect([edge.source, edge.target].map((x) => first.model.get(x![0])?.declaredName)).toEqual(['a', 'b']);
    const saved = serializeModel(first.model!);
    expect(saved).toContain('allocation def Link');
    expect(saved).toContain('allocation edge : Link allocate src ::> a to dst ::> b');
    expect(serializeModel(parseModel(saved).model)).toBe(saved);
  });
});

  for (const [label, src] of snippets) {
    it(`round-trips: ${label}`, () => {
      const { model, diagnostics } = parseModel(src);
      expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      roundTrip(model);
    });
  }

  it('is idempotent across two serialize/parse cycles', () => {
    const m = buildSampleModel();
    const once = serializeModel(m);
    const twice = serializeModel(parseModel(once).model);
    expect(twice).toBe(once);
  });
});

describe('round-trip — the parallel state keyword (SysML v2 §7.18.2)', () => {
  it('writes `parallel` back just before the body, for a definition and for a usage', () => {
    const text = `package P {
  part def Ctl {
    state def Modes parallel {
      state nav;
      state comms;
    }
    state ops parallel { state a; state b; }
  }
}`;
    const first = parseModel(text);
    expect(first.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const saved = serializeModel(first.model);
    expect(saved).toContain('state def Modes parallel {');
    expect(saved).toContain('state ops parallel {');
    // The modifier is not a leading flag: `parallel state def` would not parse.
    expect(saved).not.toMatch(/^\s*parallel\s+state/m);
    const back = parseModel(saved);
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expectSameElementSet(first.model, back.model);
    const flags = back.model.all().filter((el) => el.attrs.isParallel === true);
    expect(flags.map((el) => `${el.eClass} ${el.declaredName}`).sort()).toEqual([
      'StateDefinition Modes',
      'StateUsage ops',
    ]);
  });

  it('writes an empty body for a parallel state, because `parallel` cannot stand before `;`', () => {
    // `parallel` is legal only immediately before a body (SysML v2 §7.18.2), so
    // `state def Modes parallel;` does not parse. An empty parallel state must
    // keep its `{ }` or saving it would corrupt the file.
    const text = `package P {
  part def Ctl {
    state def Modes parallel { }
    state ops parallel { }
  }
}`;
    const first = parseModel(text);
    expect(first.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const saved = serializeModel(first.model);
    expect(saved).toContain('state def Modes parallel { }');
    expect(saved).toContain('state ops parallel { }');
    expect(saved).not.toContain('parallel;');
    const back = parseModel(saved);
    expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expectSameElementSet(first.model, back.model);
    const flags = back.model.all().filter((el) => el.attrs.isParallel === true);
    expect(flags.map((el) => `${el.eClass} ${el.declaredName}`).sort()).toEqual([
      'StateDefinition Modes',
      'StateUsage ops',
    ]);
  });
});

describe('round-trip — the entry succession and `parallel` on exhibit and short-named states (SysML v2 §7.18)', () => {
  /** Parse, save, re-parse; both loads error-free and the same element set. Returns the saved text. */
  function roundTrip(text: string): { saved: string; back: Model } {
    const first = parseModel(text);
    expect(first.diagnostics).toEqual([]);
    const saved = serializeModel(first.model);
    const back = parseModel(saved);
    expect(back.diagnostics, saved).toEqual([]);
    expectSameElementSet(first.model, back.model);
    return { saved, back: back.model };
  }

  it('writes §7.18.3 OnOff1 back with `then off;` straight after the nameless entry action', () => {
    const { saved, back } = roundTrip(`package P {
       state def OnOff1 {
           entry;
           then off;

             state off;
             state on;

             transition off_on first off then on;
             transition on_off first on then off;
       }
}`);
    expect(saved).toMatch(/entry;\s*\n\s*then off;/);
    const entry = back.all().find((el) => el.attrs.stateSubaction === 'entry')!;
    const succ = back.all().find((el) => el.eClass === 'Succession')!;
    expect(succ.source).toEqual([entry.id]);
    expect(back.qualifiedName(succ.target![0])).toBe('P::OnOff1::off');
  });

  it('keeps a named, typed entry action and its succession, and spells the declaration with `action`', () => {
    const { saved } = roundTrip(`package P {
      action def Init;
      state def M {
        entry action init : Init;
        then off;
        state off;
      }
    }`);
    expect(saved).toContain('entry action init : Init;');
    expect(saved).toMatch(/entry action init : Init;\s*\n\s*then off;/);
  });

  it('keeps a do action body (§7.18.2 Exercising)', () => {
    const { saved, back } = roundTrip(`package P {
       action def Exercise;
       state def Exercising {
           do action exercise : Exercise {
               action strengthTraining;
               then action cardioTraining;
           }
       }
}`);
    expect(saved).toContain('do action exercise : Exercise {');
    const doAction = back.all().find((el) => el.attrs.stateSubaction === 'do')!;
    expect(back.children(doAction.id).filter((c) => c.eClass === 'ActionUsage').map((c) => c.declaredName)).toEqual([
      'strengthTraining',
      'cardioTraining',
    ]);
  });

  it('writes `exhibit state es parallel { … }` back with the keyword before the body', () => {
    const { saved, back } = roundTrip(`package P { part def V { exhibit state es parallel { state a; state b; } } }`);
    expect(saved).toContain('exhibit state es parallel {');
    const es = back.all().find((el) => el.eClass === 'ExhibitStateUsage')!;
    expect(es.attrs.isParallel).toBe(true);
  });

  it('writes the short-name-only parallel state back, and quotes a short-named state NAMED `parallel`', () => {
    const { saved, back } = roundTrip(`package P {
      state <M> parallel { state a; }
      state <N> 'parallel' { state b; }
      part def V { exhibit state <E> parallel { state c; } }
    }`);
    expect(saved).toContain('state <M> parallel {');
    expect(saved).toContain("state <N> 'parallel' {");
    expect(saved).toContain('exhibit state <E> parallel {');
    const flags = back
      .all()
      .filter((el) => el.declaredShortName !== undefined)
      .map((el) => `<${el.declaredShortName}> ${String(el.declaredName)} ${String(el.attrs.isParallel)}`);
    expect(flags).toEqual(['<M> undefined true', '<N> parallel undefined', '<E> undefined true']);
  });
});

describe('round-trip — specialization relationships built from the model', () => {
  /** Count relationship elements of a given metaclass. */
  function count(model: Model, eClass: string): number {
    return model.all().filter((e) => e.eClass === eClass).length;
  }

  it('emits & reparses FeatureTyping / Subclassification / Subsetting / Redefinition / ReferenceSubsetting', () => {
    // A model wired ENTIRELY from real specialization RELATIONSHIP elements
    // (no `attrs.type` shortcut), mirroring how the standard library is built.
    const model = new Model();
    const f = new ModelFactory(model);
    const pkg = f.pkg('Units');
    const lengthUnit = f.attributeDef('LengthUnit', pkg.id);
    // Attribute typed by a RESOLVABLE type → a FeatureTyping element (as in the
    // library), not an `attrs.type` string.
    const metre = model.create('AttributeUsage', { declaredName: 'metre', ownerId: pkg.id });
    f.featureTyping(metre.id, lengthUnit.id);

    const base = f.partDef('Base', pkg.id);
    const derived = f.partDef('Derived', pkg.id);
    f.subclassification(derived.id, base.id); // `:>` on a definition

    const car = f.partDef('Car', pkg.id);
    const chassis = f.part('chassis', car.id);
    f.featureTyping(chassis.id, base.id); // `part chassis : Base`
    const subChassis = f.part('subChassis', car.id);
    f.subsetting(subChassis.id, chassis.id); // `:>` on a usage → Subsetting
    const redefChassis = f.part('redefChassis', car.id);
    f.redefinition(redefChassis.id, chassis.id); // `:>>`
    const refChassis = f.part('refChassis', car.id);
    model.create('ReferenceSubsetting', {
      ownerId: refChassis.id,
      source: [refChassis.id],
      target: [chassis.id],
    }); // `::>`

    const text = serializeModel(model);
    expect(text).toContain('attribute metre : LengthUnit');
    expect(text).toContain(':>');
    expect(text).toContain(':>>');
    expect(text).toContain('::>');

    const rt = roundTrip(model);

    // The relationship elements are reproduced (not collapsed to attrs).
    for (const cls of [
      'FeatureTyping',
      'Subclassification',
      'Subsetting',
      'Redefinition',
      'ReferenceSubsetting',
    ]) {
      expect(count(rt, cls), `${cls} count`).toBe(count(model, cls));
    }
    // The attribute typing survives as a FeatureTyping element, NOT attrs.type.
    const rtMetre = rt.all().find((e) => e.declaredName === 'metre')!;
    expect(rtMetre.attrs.type).toBeUndefined();
    expect(rt.children(rtMetre.id).some((c) => c.eClass === 'FeatureTyping')).toBe(true);
  });
});

describe('serializer — the reference form the resolver agrees with', () => {
  it('re-emits the SIMPLE name for a binding reached by import or inheritance', () => {
    // `refTo` used to test simple-name sufficiency with an owned-only walk that
    // knew nothing of imports or inheritance, so it fell back to a qualified
    // path for names that resolve perfectly well on their own — text nobody
    // wrote. It asks the resolver now, so "the simple name is enough" means
    // exactly "re-parsing it binds the same element".
    const imported = parseModel(
      `package Lib { part def Widget; }\npackage Use { import Lib::*; part w : Widget; }`,
    ).model;
    expect(serializeModel(imported)).toContain('part w : Widget;');

    const inherited = parseModel(
      `package P { part def D { part a; } part def E :> D { part b :>> a; } }`,
    ).model;
    expect(serializeModel(inherited)).toContain('part b :>> a;');
  });

  it('tests a `:>>` with the rule the RE-PARSE uses, not full resolution', () => {
    // `E` has two direct generals. Full resolution answers `a` with `D3::a`
    // (nearest general first), the §8.2.3.5.1 redefinition rule with `D::a`
    // (the FIRST direct general, through its own supertype). Testing simple-name
    // sufficiency with the wrong one emitted a bare `a` that re-parsed to the
    // OTHER element: a save/reload silently retargeted the Redefinition.
    const src = `package P {
  part def D { part a; }
  part def D2 :> D;
  part def D3 { part a; }
  part def E :> D2, D3 { part b :>> D3::a; }
}`;
    const m1 = parseModel(src).model;
    const bound = (m: Model): string => {
      const b = m.all().find((e) => e.declaredName === 'b')!;
      const red = m.children(b.id).find((c) => c.eClass === 'Redefinition')!;
      return m.qualifiedName((red.target ?? [])[0]);
    };
    expect(bound(m1)).toBe('P::D3::a');
    const t1 = serializeModel(m1);
    const m2 = parseModel(t1).model;
    expect(bound(m2)).toBe('P::D3::a');
    expect(serializeModel(m2)).toBe(t1);
  });

  it('re-emits `part w :>> w;` as the author wrote it', () => {
    // The canonical redefinition: the simple name IS enough, because the
    // redefinition rule excludes the redefining feature that shadows it.
    const model = parseModel(
      `package P { part def Base { part w; } part def Car :> Base { part w :>> w; } }`,
    ).model;
    expect(serializeModel(model)).toContain('part w :>> w;');
  });

  // W5: a `:>` name that writes the declaring element's own name denotes THAT element — the name shadows any
  // outer or library one — so its Subsetting targets itself and the specialization-cycle rule reports it. It was
  // resolved with the declaring element excluded, so it bound a library `p1` and none of the four surfaces saw a
  // cycle.
  it('binds a `:>` that writes the feature’s own name to the feature itself, and re-emits it as written', () => {
    const src = `package P { part def T0 { attribute load default = 1.0; } part def W { part p1 : T0 :> p1 [1]; } }`;
    const m1 = parseModel(src).model;
    const edge = (m: Model): string[][] =>
      m
        .all()
        .filter((e) => e.eClass === 'Subsetting')
        .map((e) => [m.qualifiedName((e.source ?? [])[0]), m.qualifiedName((e.target ?? [])[0])]);
    expect(edge(m1)).toEqual([['P::W::p1', 'P::W::p1']]);
    const t1 = serializeModel(m1);
    expect(t1).toContain('part p1 : T0 :> p1 [1];');
    const m2 = parseModel(t1).model;
    expect(edge(m2)).toEqual([['P::W::p1', 'P::W::p1']]);
    expect(serializeModel(m2)).toBe(t1);
  });

  it('binds an untyped `part p1 :> p1;` to the feature itself too', () => {
    const src = `package P { part def T0 { attribute load default = 1.0; } part def W { part p1 :> p1; } }`;
    const m1 = parseModel(src).model;
    const subsetting = m1.all().find((e) => e.eClass === 'Subsetting')!;
    expect(m1.qualifiedName((subsetting.source ?? [])[0])).toBe('P::W::p1');
    expect(m1.qualifiedName((subsetting.target ?? [])[0])).toBe('P::W::p1');
    const t1 = serializeModel(m1);
    expect(t1).toContain('part p1 :> p1;');
    const m2 = parseModel(t1).model;
    const again = m2.all().find((e) => e.eClass === 'Subsetting')!;
    expect(m2.qualifiedName((again.target ?? [])[0])).toBe('P::W::p1');
    expect(serializeModel(m2)).toBe(t1);
  });

  // W5: the SAVE side of the same rule. A bare `p1` after `:>` now resolves to the inner feature itself, so an
  // inner feature subsetting an OUTER one must be spelled by its path: the shortcut used to keep the bare name
  // (the old resolver excluded the source), and the saved file re-read as a self-specialization. The text was
  // stable either way, so the tests below assert the TARGET identity, not the bytes.
  it('saves an inner `:>` of an outer feature by a path that re-parses to that feature, not to itself', () => {
    const src = `package P { part def E; part def W { part p1 : E :> P::p1; } part p1 : E; }`;
    const edge = (m: Model): string[][] =>
      m
        .all()
        .filter((e) => e.eClass === 'Subsetting')
        .map((e) => [m.qualifiedName((e.source ?? [])[0]), m.qualifiedName((e.target ?? [])[0])]);
    const m1 = parseModel(src).model;
    expect(edge(m1)).toEqual([['P::W::p1', 'P::p1']]);
    const t1 = serializeModel(m1);
    expect(t1).toContain('part p1 : E :> P::p1;');
    const m2 = parseModel(t1).model;
    expect(edge(m2)).toEqual([['P::W::p1', 'P::p1']]);
    expect(serializeModel(m2)).toBe(t1);
  });

  it('saves a definition that subclasses an outer definition by its path too', () => {
    const src = `import O::*;\npackage O { part def A; }\npackage P { part def A :> O::A; }`;
    const sub = (m: Model): string[][] =>
      m
        .all()
        .filter((e) => e.eClass === 'Subclassification')
        .map((e) => [m.qualifiedName((e.source ?? [])[0]), m.qualifiedName((e.target ?? [])[0])]);
    const m1 = parseModel(src).model;
    expect(sub(m1)).toEqual([['P::A', 'O::A']]);
    const t1 = serializeModel(m1);
    expect(t1).toContain('part def A :> O::A;');
    const m2 = parseModel(t1).model;
    expect(sub(m2)).toEqual([['P::A', 'O::A']]);
    expect(serializeModel(m2)).toBe(t1);
  });

  it('saves an inner `:>` of an IMPORTED feature by the path that finds it again', () => {
    const src = `package O { part def E; part p1 : E; }\npackage P { import O::*; part def W { part p1 : E :> O::p1; } }`;
    const edges = (m: Model): string[][] =>
      m
        .all()
        .filter((e) => e.eClass === 'Subsetting')
        .map((e) => [m.qualifiedName((e.source ?? [])[0]), m.qualifiedName((e.target ?? [])[0])]);
    const m1 = parseModel(src).model;
    expect(edges(m1)).toEqual([['P::W::p1', 'O::p1']]);
    const t1 = serializeModel(m1);
    expect(t1).toContain('part p1 : E :> O::p1;');
    const m2 = parseModel(t1).model;
    expect(edges(m2)).toEqual([['P::W::p1', 'O::p1']]);
    expect(serializeModel(m2)).toBe(t1);
  });

  it('the `redefinition …` STATEMENT binds like the inline form', () => {
    // Same construct, two spellings. The statement used to resolve its target
    // with plain full resolution, so it bound to the redefining feature itself
    // and reported `specialization-cycle` — an error that vanished after one
    // save, because the serialized text is the inline form.
    const { model, diagnostics } = parseModel(
      `package P { part def Base { part w; } part def Car :> Base { part w; redefinition w redefines w; } }`,
    );
    expect(diagnostics.map((d) => d.code ?? d.message)).toEqual([]);
    const red = model.all().find((e) => e.eClass === 'Redefinition')!;
    expect(model.qualifiedName((red.target ?? [])[0])).toBe('P::Base::w');
    expect(model.qualifiedName((red.source ?? [])[0])).toBe('P::Car::w');
  });

  it('writes a redefinition of an UNNAMED feature by the name the redefinition rule finds it by', () => {
    // s's `:>> M` redefines Q2's unnamed `:>> M` (the most specific feature s inherits for M), whose only name is
    // its effective one: with no printable form, Save would drop the reference and write `attribute;`.
    const src = `package P {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part s : Q2 { attribute :>> M; }
  part def R :> Q { attribute M2 redefines M default = 2.0; }
  part v : R { attribute :>> M = 5.0; }
}`;
    const target = (m: Model, owner: string): string => {
      const o = m.all().find((e) => e.declaredName === owner)!;
      const f = m.children(o.id).find((c) => c.eClass === 'AttributeUsage')!;
      const red = m.children(f.id).find((c) => c.eClass === 'Redefinition')!;
      const t = m.get((red.target ?? [])[0])!;
      return `${m.qualifiedName(t.ownerId!)}::${t.declaredName ?? `:>> ${effectiveNameOf(m, t)}`}`;
    };
    const m1 = parseModel(src).model;
    expect([target(m1, 's'), target(m1, 'v')]).toEqual(['P::Q2:::>> M', 'P::R::M2']);
    const t1 = serializeModel(m1);
    expect(t1).toMatch(/part s : Q2 \{\s*attribute :>> M;\s*\}/);
    // A target under another name is written by the name of the feature it redefines (the base name `:>> M`, as the
    // author wrote it): the same feature on the next load, which runs the check that two of v's features do not
    // come to bear one name.
    expect(t1).toMatch(/part v : R \{\s*attribute :>> M = 5\.0;\s*\}/);
    const m2 = parseModel(t1).model;
    expect([target(m2, 's'), target(m2, 'v')]).toEqual(['P::Q2:::>> M', 'P::R::M2']);
    expect(serializeModel(m2)).toBe(t1);
  });

  it('keeps a redefinition of an UNNAMED feature after an edit retypes its owner', () => {
    // The Properties panel's type field (`bindType`) replaces s's FeatureTyping and the text is written from the
    // model. s's `:>> M = 5.0` still redefines Q2's unnamed `:>> M`, which the rule no longer answers for `M` in
    // the retyped s, and which has no name to write: Save dropped the `:>> M`, so the page read s5 satisfied and
    // the reopened file violated. `M` is written wherever the rule lands in the same line (Q4's and Q3's `:>> M`
    // redefine Q's M too; Q's M itself), and the next load redefines the feature of the edited context.
    const src = `package P {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part def Q3 :> Q { attribute :>> M default = 3.0; }
  part def Q4 :> Q2 { attribute :>> M default = 4.0; }
  part def Z { attribute M default = 7.0; }
  part s : Q2 { attribute :>> M = 5.0; }
  constraint s5 { s.M == 5.0 }
  part t : Q2 { attribute :>> M; }
  constraint t1 { t.M == 1.0 }
  constraint t2 { t.M == 2.0 }
  constraint t3 { t.M == 3.0 }
  constraint t4 { t.M == 4.0 }
}`;
    const s5 = (m: Model): string | undefined =>
      checkConstraints(m).find((c) => m.qualifiedName(c.id) === 'P::s5')?.result;
    // t has no value of its own: what it reads is the feature its `:>> M` redefines, so the page and the reopened
    // file agree only if the page's redefinition moved to where the saved text puts it (`settleRedefinitions`, which
    // `bindType` runs in the same undo step).
    const reads = (m: Model): Record<string, string | undefined> =>
      Object.fromEntries(
        checkConstraints(m)
          .filter((c) => /^P::t\d$/.test(m.qualifiedName(c.id)))
          .map((c) => [m.qualifiedName(c.id).replace('P::', ''), c.result]),
      );
    const satisfied = (m: Model): string[] =>
      Object.entries(reads(m)).filter(([, r]) => r === 'satisfied').map(([k]) => k);
    for (const [to, written, lands] of [
      ['Q4', ':>> M', 'P::Q4'],
      ['Q3', ':>> M', 'P::Q3'],
      ['Q', ':>> M', 'P::Q'],
      // Z's own M is no feature of that line: the redefined feature is written by its qualified name, from the
      // root (`refTo`'s form for a name the scope does not reach), which the next load takes as written.
      ['Z', ':>> P::Q::M', 'P::Q'],
    ] as const) {
      const m = parseModel(src).model;
      const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
      for (const owner of ['s', 't']) {
        for (const t of m.relationshipsFrom(id(owner)).filter((r) => r.eClass === 'FeatureTyping')) m.remove(t.id);
        m.create('FeatureTyping', { ownerId: id(owner), source: [id(owner)], target: [id(to)] });
        settleRedefinitions(m, id(owner));
      }
      const text = serializeModel(m);
      expect(text, to).toContain(`part s : ${to} {\n        attribute ${written} = 5.0;`);
      const reopened = parseModel(text).model;
      const s = reopened.all().find((e) => e.declaredName === 's')!;
      const f = reopened.children(s.id).find((c) => c.eClass === 'AttributeUsage')!;
      const red = reopened.children(f.id).find((c) => c.eClass === 'Redefinition')!;
      expect(reopened.get((red.target ?? [])[0])!.ownerId, to).toBe(reopened.all().find((e) => reopened.qualifiedName(e.id) === lands)!.id);
      expect([s5(m), s5(reopened)], to).toEqual(['satisfied', 'satisfied']);
      // The page reads what the saved file reads for t: Q4's 4, Q3's 3, Q's 1 (the retyped t redefines Q's M,
      // which no feature of Z's line replaces), where it read Q2's 2 on the page and the file's value beside it.
      expect(reads(m), to).toEqual(reads(reopened));
      if (to !== 'Z') expect(satisfied(m), to).toEqual([{ Q4: 't4', Q3: 't3', Q: 't1' }[to]]);
    }
  });

  // The Explorer's Delete removes the element and every edge that referenced it. s's `:>> M = 5.0` redefines Q2's
  // unnamed `:>> M default = 2.0`; with that deleted the cascade removed s's Redefinition as a dangling edge, and Save
  // wrote `attribute = 5.0;` — the user's `:>> M` gone and s5 violated. It redefines Q's M now, as the text says.
  it('keeps a redefinition when the unnamed feature it redefines is deleted', () => {
    const src = `package P {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part def R :> Q { attribute M2 redefines M default = 2.0; }
  part s : Q2 { attribute :>> M = 5.0; }
  part v : R { attribute :>> M = 5.0; }
  constraint s5 { s.M == 5.0 }
  constraint v5 { v.M == 5.0 }
}`;
    const verdicts = (m: Model): Record<string, string | undefined> =>
      Object.fromEntries(checkConstraints(m).map((c) => [m.qualifiedName(c.id), c.result]));
    const m = parseModel(src).model;
    expect(verdicts(m)).toEqual({ 'P::s5': 'satisfied', 'P::v5': 'satisfied' });
    for (const owner of ['Q2', 'R']) {
      const def = m.all().find((e) => e.declaredName === owner)!;
      const removed = m.remove(m.children(def.id).find((c) => c.eClass === 'AttributeUsage')!.id);
      // The feature and its own Redefinition; the one from s or v moved.
      expect(removed, owner).toHaveLength(2);
    }
    const text = serializeModel(m);
    expect(text).toMatch(/part s : Q2 \{\s*attribute :>> M = 5\.0;\s*\}/);
    expect(text).toMatch(/part v : R \{\s*attribute :>> M = 5\.0;\s*\}/);
    expect(verdicts(m)).toEqual({ 'P::s5': 'satisfied', 'P::v5': 'satisfied' });
    expect(verdicts(parseModel(text).model)).toEqual({ 'P::s5': 'satisfied', 'P::v5': 'satisfied' });
  });

  // The name a redefinition is written by is the BASE name — the name of the named feature the target redefines —
  // wherever the rule lands it on the target, so the load runs the check that keeps two features from one name;
  // the target's own name only where the base name lands elsewhere.
  it('writes a redefinition by the name of the feature it redefines, wherever that lands on the target', () => {
    const src = `package P {
  part def Q { attribute M default = 1.0; }
  part def R :> Q { attribute M2 redefines M default = 2.0; }
  part def R2 :> R { attribute M3 redefines M2 default = 3.0; }
  part def S :> Q { attribute S2 redefines M default = 4.0; }
  part a : R2 { attribute :>> M = 5.0; }
  part b : R2 { attribute :>> M2 = 5.0; }
  part c : R2 { attribute :>> M3 = 5.0; }
  part d : R, S { attribute :>> M2 = 5.0; }
}`;
    const m1 = parseModel(src).model;
    const redefined = (m: Model, owner: string): string => {
      const f = m.children(m.all().find((e) => e.declaredName === owner)!.id).find((c) => c.eClass === 'AttributeUsage')!;
      const red = m.children(f.id).find((c) => c.eClass === 'Redefinition')!;
      return m.qualifiedName((red.target ?? [])[0]!);
    };
    // The most specific M3 for a, b and c alike; d's R and S each redefine M, so M2 is R's own.
    expect(['a', 'b', 'c', 'd'].map((o) => redefined(m1, o))).toEqual(['P::R2::M3', 'P::R2::M3', 'P::R2::M3', 'P::R::M2']);
    const t1 = serializeModel(m1);
    // The farthest base name, where the rule lands it on the target; the own name where it does not (d). A feature
    // that declares its own name keeps the name of what it redefines: R2's `M3 redefines M2`.
    expect(t1).toMatch(/attribute M3 :>> M2 default = 3\.0;/);
    for (const o of ['a', 'b']) expect(t1, o).toMatch(new RegExp(`part ${o} : R2 \\{\\s*attribute :>> M = 5\\.0;\\s*\\}`));
    // The target's own name where the author wrote that: R2 has an M3, and no M that another tool would find.
    expect(t1).toMatch(/part c : R2 \{\s*attribute :>> M3 = 5\.0;\s*\}/);
    expect(t1).toMatch(/part d : R : S \{\s*attribute :>> M2 = 5\.0;\s*\}/);
    const m2 = parseModel(t1).model;
    expect(['a', 'b', 'c', 'd'].map((o) => redefined(m2, o))).toEqual(['P::R2::M3', 'P::R2::M3', 'P::R2::M3', 'P::R::M2']);
    expect(serializeModel(m2)).toBe(t1);
  });

  // A sibling renamed into the name `:>> M` is known by (R's `M2 redefines M` taken by v) leaves two features of that
  // name where the saved file, `:>> M` beside `attribute M2`, keeps Q's M (the CL row of the four-surface table). The
  // edit's own touched features tell it from a collision the text was loaded with, which stays as written.
  it('moves a redefinition back to its base feature when an edit gives a sibling the name it is known by', () => {
    const src = `package P {
  part def Q { attribute M default = 1.0; }
  part def R :> Q { attribute M2 redefines M default = 2.0; }
  part v : R { attribute :>> M = 5.0; attribute Z = 9.0; }
}`;
    const m = parseModel(src).model;
    const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
    const redefinitionOf = (o: string): string => {
      const f = m.children(id(o)).find((c) => c.declaredName === undefined && c.eClass === 'AttributeUsage')!;
      return m.qualifiedName((m.children(f.id).find((c) => c.eClass === 'Redefinition')!.target ?? [])[0]!);
    };
    expect(redefinitionOf('v')).toBe('P::R::M2');
    const z = id('Z');
    m.update(z, { declaredName: 'M2' });
    // Asked of the whole owner, with nothing named as touched, the loaded collision stays as written: M2 twice.
    expect(settleRedefinitions(m, id('v'))).toBe(0);
    expect(redefinitionOf('v')).toBe('P::R::M2');
    // The edit touched Z: the save puts `:>> M` back on Q's M.
    expect(settleRedefinitions(m, id('v'), new Set([z]))).toBe(1);
    expect(redefinitionOf('v')).toBe('P::Q::M');
    const text = serializeModel(m);
    expect(text).toMatch(/part v : R \{\s*attribute :>> M = 5\.0;\s*attribute M2 = 9\.0;\s*\}/);
    const reopened = parseModel(text).model;
    const again = reopened.children(reopened.all().find((e) => e.declaredName === 'v')!.id).find((c) => c.declaredName === undefined)!;
    expect(reopened.qualifiedName((reopened.children(again.id).find((c) => c.eClass === 'Redefinition')!.target ?? [])[0]!)).toBe('P::Q::M');
    expect(serializeModel(reopened)).toBe(text);
    // And a text that LOADS with the collision (`:>> M2` beside `M2`) saves as it was: no edit touched it.
    const loaded = parseModel(`package P {
  part def Q { attribute M default = 1.0; }
  part def R :> Q { attribute M2 redefines M default = 2.0; }
  part v : R { attribute :>> M2 = 5.0; attribute M2 = 9.0; }
}`).model;
    expect(serializeModel(parseModel(serializeModel(loaded)).model)).toBe(serializeModel(loaded));
  });

  // I-A, load is a fixed point: the page starts from the file's redefinitions, end copies and binding marks, so the
  // first edit's settle moves only what the edit asks it to. Over every example and fixture model.
  it('a full settle of every loaded corpus, example and fixture model changes nothing', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true })
        .flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : d.name.endsWith('.sysml') ? [join(dir, d.name)] : []))
        .sort();
    const files = [...walk('examples'), ...walk('test/fixtures')];
    expect(files.length).toBeGreaterThan(200);
    const changed: string[] = [];
    for (const file of files) {
      const m = parseModel(readFileSync(file, 'utf8')).model;
      const user = m.all().filter((e) => e.attrs.isLibrary !== true);
      const before = user.map((e) => JSON.stringify(e)).join('\n');
      const moved = settleRedefinitions(m, user.filter((e) => !isRelationship(e.eClass)).map((e) => e.id));
      // Marks too: a binding the settle would mark (stale or parted) changes its attrs, and the record with it.
      if (moved > 0 || m.all().filter((e) => e.attrs.isLibrary !== true).map((e) => JSON.stringify(e)).join('\n') !== before) changed.push(`${file}: moved ${moved}`);
      // And no orphan (the serializer's dropOrphanCopies rule): something outside each implicit copy's subtree refers into it.
      for (const c of user.filter((e) => e.attrs.implicit === true && !isRelationship(e.eClass))) {
        const own = new Set([c.id, ...m.descendants(c.id).map((d) => d.id)]);
        if (![...own].some((id) => m.edgesOf(id).some((e) => !own.has(e.id)))) changed.push(`${file}: orphan copy ${m.qualifiedName(c.id)}`);
      }
    }
    expect(changed).toEqual([]);
  });

  // The edits `settleRedefinitions` is asked about, as the store's listener names them.
  it('names the types an edit left redefinitions in, and passes over an edit of attrs alone', () => {
    const { model: m } = parseModel(`package P {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part def Q3 :> Q;
  part t : Q2 { attribute :>> M; }
}`);
    const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
    const record = (edit: () => void): ChangeEvent[] => {
      const events: ChangeEvent[] = [];
      const off = m.subscribe((evs) => events.push(...evs));
      edit();
      off();
      return events;
    };
    const names = (ids: Iterable<string>): string[] =>
      [...ids].map((x) => m.get(x)?.declaredName ?? m.get(x)?.eClass ?? '?').sort();
    // A value, a multiplicity, a tag: nothing a name or an owner or a relationship says.
    const quiet = redefinitionsDirtiedBy(m, record(() => m.setAttrs(id('t'), { multiplicity: '1' })));
    expect([quiet.types.size, quiet.named.size, quiet.names.size]).toEqual([0, 0, 0]);
    // A rename: the owner of the feature (who inherits or masks it) is asked of the names it had and has.
    const q2m = m.children(id('Q2')).find((c) => c.eClass === 'AttributeUsage')!;
    const renamed = redefinitionsDirtiedBy(m, record(() => m.update(q2m.id, { declaredName: 'M9' })));
    expect([names(renamed.types), names(renamed.named), [...renamed.names]]).toEqual([[], ['Q2'], ['M9']]);
    // ... and a short name is a name.
    const short = redefinitionsDirtiedBy(m, record(() => m.setShortName(q2m.id, 'S9')));
    expect([names(short.named), [...short.names].sort()]).toEqual([['Q2'], ['M9', 'S9']]);
    // A feature added: its owner, by its name, and the feature itself, whole (it may come with a subtree).
    const added = redefinitionsDirtiedBy(m, record(() => m.create('AttributeUsage', { ownerId: id('Q3'), declaredName: 'Fresh' })));
    expect([names(added.types), names(added.named), [...added.names]]).toEqual([['Fresh'], ['Q3'], ['Fresh']]);
    // A move: the owner it left and the one it went to, and the owner of every feature whose redefinition targets what
    // moved (t's `:>> M`: its path is another now), all asked.
    const moved = redefinitionsDirtiedBy(m, record(() => m.reparent(q2m.id, id('Q3'))));
    expect([names(moved.types), names(moved.named)]).toEqual([['Q2', 'Q3', 't'], []]);
    // A typing moved from one type to another: its source (the usage), whichever end it was.
    const typing = m.relationshipsFrom(id('t')).find((r) => r.eClass === 'FeatureTyping')!;
    const retyped = redefinitionsDirtiedBy(m, record(() => m.update(typing.id, { source: [id('Q3')] })));
    expect([names(retyped.types), names(retyped.named), retyped.names.size]).toEqual([['Q3', 't'], [], 0]);
  });

  // A redefinition drawn or erased changes what the names of both lines it joins or parts find, so those are the names
  // the types around it are asked by.
  it('names the lines a redefinition drawn joins, and those a removal parts', () => {
    const { model: m } = parseModel(`package P {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part def Q4 :> Q2 { attribute M4 redefines Q::M default = 4.0; attribute Other default = 9.0; }
}`);
    const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
    const record = (edit: () => void): ChangeEvent[] => {
      const events: ChangeEvent[] = [];
      const off = m.subscribe((evs) => events.push(...evs));
      edit();
      off();
      return events;
    };
    // A redefinition drawn from Other to M joins two lines: both lines' names are asked.
    const joined = redefinitionsDirtiedBy(m, record(() => m.create('Redefinition', { ownerId: id('Other'), source: [id('Other')], target: [id('M')] })));
    expect([...joined.names].sort()).toEqual(['M', 'Other']);
    // Its source is asked whole (the redefinitions nested in it follow its target); the features around it by name.
    expect([[...joined.types].map((x) => m.get(x)!.declaredName), [...joined.named].map((x) => m.get(x)!.declaredName)]).toEqual([['Other'], ['Q4']]);
    // Q2's unnamed `:>> M` removed from the middle of M's line: the names of the line it parted are asked, though it has none.
    const q2m = m.children(id('Q2')).find((c) => c.eClass === 'AttributeUsage')!;
    const parted = redefinitionsDirtiedBy(m, record(() => m.remove(q2m.id)));
    expect([...parted.names].sort()).toEqual(['M']);
    expect([...parted.named].map((x) => m.get(x)!.declaredName)).toEqual(['Q2']);
  });

  // A redefinition whose target has no name the text can write — the feature it redefined was deleted, and it has none
  // of its own — is written as the feature without it (`attribute = 15.0;`): the page goes the same way.
  it('drops a redefinition the text cannot write after the feature it redefined goes', () => {
    const { model: m } = parseModel(`package P {
  part def T { attribute K default = 13.0; }
  part def D2 :> T { attribute :>> K default = 14.0; }
  part u1 : D2 { attribute :>> K = 15.0; }
}`);
    const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
    const redefinitions = (): number => m.all().filter((e) => e.eClass === 'Redefinition' && e.attrs.isLibrary !== true).length;
    expect(redefinitions()).toBe(2);
    m.remove(m.children(id('T')).find((c) => c.declaredName === 'K')!.id);
    // D2's own redefinition went with K; u1's followed D2's feature, which has no name.
    expect(redefinitions()).toBe(1);
    expect(settleRedefinitions(m, id('u1'))).toBe(1);
    expect(redefinitions()).toBe(0);
    expect(serializeModel(parseModel(serializeModel(m)).model)).toBe(serializeModel(m));
  });

  // `Model.remove` walks UP the removed target's redefinitions, and the rule lands on the MOST SPECIFIC feature its
  // name finds, which can skip a level of the walk. The store lands the redefinition where the name it is written by
  // finds a feature now, and the walk is the fallback.
  it('lands a redefinition on the feature its name finds once the target is removed, past a level the walk skips', () => {
    const { model: m } = parseModel(`package DA {
  part def Q { attribute M default = 1.0; }
  part def Q2 :> Q { attribute :>> M default = 2.0; }
  part def Q4 :> Q2 { attribute M4 redefines Q::M default = 4.0; }
  part s : Q4 { attribute :>> M; }
}`);
    const id = (n: string): string => m.all().find((e) => e.declaredName === n)!.id;
    const target = (): string => {
      const f = m.children(id('s')).find((c) => c.eClass === 'AttributeUsage')!;
      const t = m.get((m.children(f.id).find((c) => c.eClass === 'Redefinition')!.target ?? [])[0]!)!;
      return `${m.qualifiedName(t.ownerId!)}::${t.declaredName ?? `:>> ${effectiveNameOf(m, t)}`}`;
    };
    expect(target()).toBe('DA::Q4::M4');
    const listed = redefinitionsToRetarget(m, new Set([id('M4')]));
    expect(listed.map((l) => l.ref)).toEqual(['M']);
    m.remove(id('M4'));
    // The walk up from M4 reaches Q's M.
    expect(target()).toBe('DA::Q::M');
    expect(retargetRedefinitions(m, listed)).toBe(1);
    expect(target()).toBe('DA::Q2:::>> M');
    const text = serializeModel(m);
    expect(text).toMatch(/part s : Q4 \{\s*attribute :>> M;\s*\}/);
    expect(serializeModel(parseModel(text).model)).toBe(text);
  });

  it('still qualifies a reference the simple name would not reach', () => {
    const model = parseModel(
      `package P { part def A { part def Inner; } part def B { part i : P::A::Inner; } }`,
    ).model;
    const text = serializeModel(model);
    expect(text).toContain('A::Inner');
    // …and the qualified form re-parses to the same element.
    const again = parseModel(text).model;
    const i = again.all().find((e) => e.declaredName === 'i')!;
    expect(again.qualifiedName(again.typesOf(i.id)[0].id)).toBe('P::A::Inner');
  });
});

describe('round-trip — relationship statements (C9-residual sweep)', () => {
  function count(model: Model, eClass: string): number {
    return model.all().filter((e) => e.eClass === eClass).length;
  }

  it('a specialization child with no statement form does not force an empty body', () => {
    // A `Conjugation` is a specialization but has no relationship-statement form,
    // so it serializes to '' as a body member — which must not spuriously emit
    // `{ }`. (Model-built; the parser cannot produce this.)
    const m = new Model();
    const f = new ModelFactory(m);
    const pkg = f.pkg('P');
    const a = f.partDef('A', pkg.id);
    const b = f.partDef('B', pkg.id);
    // A non-inlineable spec relationship (source ≠ its owner) with no text form.
    m.create('Conjugation', { ownerId: pkg.id, source: [a.id], target: [b.id] });
    const out = serializeModel(m);
    expect(out).not.toMatch(/\{\s*\}/); // no empty body
    expect(out).not.toMatch(/\n\n\n/); // no stray blank line
    // And it still round-trips (the Conjugation is simply not textual).
    expect(() => parseModel(out)).not.toThrow();
  });

  it('subtype/subclassifier statements on definitions build & round-trip Subclassification', () => {
    // Before the fix, `subtype A specializes B;` built a Subsetting whose
    // re-parse (inlined as `part def A :> B;`) came back as a
    // Subclassification — the element class flipped across the round-trip.
    const { model, diagnostics } = parseModel(`
      package P {
        part def A;
        part def B;
        subtype A specializes B;
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(model, 'Subclassification')).toBe(1);
    expect(count(model, 'Subsetting')).toBe(0);
    roundTrip(model);
  });

  it('a forward-declared subtype source is upgraded to Subclassification by the deferred pass', () => {
    const { model, diagnostics } = parseModel(`
      package P {
        subtype A specializes B;
        part def A;
        part def B;
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(model, 'Subclassification')).toBe(1);
    expect(count(model, 'Subsetting')).toBe(0);
    roundTrip(model);
  });

  it('a redefinition statement whose target is INHERITED binds and inlines', () => {
    // `a` lives on the supertype D. The parse-time resolver used to know
    // nothing of inherited members, so the target stayed textual and the
    // relationship could not be inlined; it now binds to `D::a` and re-emits as
    // the `:>>` the author could have written.
    const { model } = parseModel(`
      package P {
        part def D { part a; }
        part def E :> D {
          part b;
          redefinition b redefines a;
        }
      }
    `);
    expect(count(model, 'Redefinition')).toBe(1);
    const red = model.all().find((e) => e.eClass === 'Redefinition')!;
    expect(model.qualifiedName((red.target ?? [])[0])).toBe('P::D::a');
    const text = serializeModel(model);
    expect(text).toContain('part b :>> a;');
    const { model: m2, diagnostics } = parseModel(text);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(m2, 'Redefinition')).toBe(1);
    // Fixpoint: a second round-trip reproduces the same text.
    expect(serializeModel(m2)).toBe(text);
  });

  it('a redefinition statement with an ABSENT target survives round-trip', () => {
    // The statement form has to survive when the target genuinely does not
    // exist: the serializer used to DROP the Redefinition (not inlineable,
    // filtered from body members), losing the author's text outright.
    const { model } = parseModel(`
      package P {
        part def D { part a; }
        part def E :> D {
          part b;
          redefinition b redefines Nope;
        }
      }
    `);
    expect(count(model, 'Redefinition')).toBe(1);
    const text = serializeModel(model);
    expect(text).toContain('redefinition');
    expect(text).toContain('Nope');
    const { model: m2, diagnostics } = parseModel(text);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(m2, 'Redefinition')).toBe(1);
    expect(serializeModel(m2)).toBe(text);
  });

  it('an allocation with an ABSENT endpoint keeps the name', () => {
    // `mapAllocate` now records an unresolved end as a NAME instead of dropping
    // it, so the statement survives instead of re-emitting as a half line.
    const { model, diagnostics } = parseModel(`package P {
      part a;
      allocate a to Missing;
    }`);
    expect(diagnostics.map((d) => d.code)).toEqual(['ref/unresolved-allocation-end']);
    const alloc = model.all().find((e) => e.eClass === 'Allocation')!;
    expect(alloc.attrs.targetRef).toBe('Missing');
    const text = serializeModel(model);
    expect(text).toContain('allocate a to Missing;');
    expect(serializeModel(parseModel(text).model)).toBe(text);
  });

  it('a typing statement with an unresolved target survives round-trip', () => {
    const { model } = parseModel(`
      package P {
        part x;
        typing x : Missing;
      }
    `);
    expect(count(model, 'FeatureTyping')).toBe(1);
    const text = serializeModel(model);
    expect(text).toContain('typing');
    const { model: m2 } = parseModel(text);
    expect(count(m2, 'FeatureTyping')).toBe(1);
    expect(serializeModel(m2)).toBe(text);
  });

  it('a fully-dangling root-level subset statement is not emitted as a bare eClass', () => {
    // Before the fix this serialized as `Subsetting;`, which re-parsed as a
    // ReferenceUsage NAMED "Subsetting" — active corruption, not just a drop.
    const { model } = parseModel('subset nope subsets alsoNope;');
    expect(count(model, 'Subsetting')).toBe(1);
    const text = serializeModel(model);
    expect(text).toBe('subset nope :> alsoNope;');
    const { model: m2 } = parseModel(text);
    expect(count(m2, 'Subsetting')).toBe(1);
    expect(count(m2, 'ReferenceUsage')).toBe(0);
    expect(serializeModel(m2)).toBe(text);
  });

  it('rendering def parses and round-trips (was: Unknown keyword / bare eClass)', () => {
    const { model, diagnostics } = parseModel('rendering def R;');
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(model, 'RenderingDefinition')).toBe(1);
    const text = serializeModel(model);
    expect(text).toBe('rendering def R;');
    roundTrip(model);
  });

  it('consolidating sweep: previously-suspect statement kinds keep their element multiset', () => {
    // One snippet per dedicated-statement family flagged by the C9 sweep
    // (behaviour actions, state subactions, loops/if, requirement clauses,
    // relationship statements, endpoint statements, control nodes). The
    // parse → serialize → parse element-eClass multiset must be identical and
    // the serialized text must never contain a bare metaclass token.
    const src = `
      package Sweep {
        item def Sig;
        part a;
        part b;
        requirement req1;
        action def Act {
          accept s : Sig;
          send Sig to a;
          assign x := 5;
          perform subAct;
          terminate;
          while x > 0 { action tick; }
          for i in 1..3 { action step; }
          if ready { action go; } else { action wait; }
          fork f; join j; merge m; decide d;
          return result = 1;
          first tick then step;
        }
        state def Mach {
          entry init;
          do work;
          exit teardown;
          transition first init if ready then work;
        }
        use case def UC { actor user; objective obj; include useCaseX; }
        verification def VC { verify requirement req1; }
        requirement def RD { subject subj; require constraint { 1 > 0 } assume constraint { 2 > 1 } }
        connect a to b;
        bind a = b;
        binding a of Sig = b;
        allocate a to b;
        satisfy req1 by a;
        trace req1 to b;
        subset a subsets b;
        disjoint a from b;
        flow of Sig from a to b;
        dependency a to b;
        alias aa for a;
      }
    `;
    const p1 = parseModel(src);
    expect(p1.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeModel(p1.model);
    const p2 = parseModel(text);
    expect(p2.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
    const multiset = (m: Model): Map<string, number> => {
      const out = new Map<string, number>();
      for (const el of m.all()) {
        if (el.attrs.implicit === true) continue;
        out.set(el.eClass, (out.get(el.eClass) ?? 0) + 1);
      }
      return out;
    };
    const m1 = multiset(p1.model);
    const m2 = multiset(p2.model);
    const diff: string[] = [];
    for (const k of new Set([...m1.keys(), ...m2.keys()])) {
      if ((m1.get(k) ?? 0) !== (m2.get(k) ?? 0)) diff.push(`${k}: ${m1.get(k) ?? 0} -> ${m2.get(k) ?? 0}`);
    }
    expect(diff, text).toEqual([]);
    // No line of the serialized text is a bare metaclass name.
    for (const el of p1.model.all()) {
      expect(text).not.toMatch(new RegExp(`^\\s*${el.eClass}\\b`, 'm'));
    }
  });
});

describe('round-trip — H17 attributes survive serialization (wave 1)', () => {
  /** parse → serialize → parse, asserting a clean parse each way. */
  function reparse(src: string): Model {
    const { model, diagnostics } = parseModel(src);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeModel(model);
    const rt = parseModel(text);
    expect(rt.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
    return rt.model;
  }
  const find = (m: Model, name: string): ElementRecord =>
    m.all().find((e) => e.declaredName === name)!;

  it('preserves visibility keywords', () => {
    const m = reparse(
      `package V { public part def A; private part b : A; protected attribute x : A; }`,
    );
    expect(find(m, 'A').attrs.visibility).toBe('public');
    expect(find(m, 'b').attrs.visibility).toBe('private');
    expect(find(m, 'x').attrs.visibility).toBe('protected');
  });

  it('preserves prefix metadata (#) and feature modifiers (ordered / nonunique)', () => {
    const m = reparse(
      `package M { #Safety part def Critical; attribute readings : Real ordered nonunique; }`,
    );
    expect(find(m, 'Critical').attrs.metadata).toEqual(['Safety']);
    expect(find(m, 'readings').attrs.modifiers).toEqual(['ordered', 'nonunique']);
  });

  it('preserves import visibility (all three words, and the default left unwritten) and filters', () => {
    // SysML v2 §7.5.3 writes all three words before `import`; the SERIALIZER must
    // put back the one that was written, and must not invent `private` for a bare
    // import (whose visibility is the notation default, not a word in the text).
    const m = reparse(`package I {
  private import Lib::Common;
  public import Lib::All::*;
  protected import Lib::Guarded;
  import Lib::Plain::*[x > 0];
}`);
    const imports = m.all().filter((e) => e.eClass === 'NamespaceImport' || e.eClass === 'MembershipImport');
    const byName = (part: string): ElementRecord | undefined =>
      imports.find((e) => typeof e.attrs.importedName === 'string' && e.attrs.importedName.includes(part));
    expect(byName('Common')?.attrs.visibility, 'private').toBe('private');
    expect(byName('All')?.attrs.visibility, 'public').toBe('public');
    expect(byName('Guarded')?.attrs.visibility, 'protected').toBe('protected');
    expect(byName('Plain')?.attrs.visibility, 'a bare import stays bare').toBeUndefined();
    const filtered = imports.find((e) => Array.isArray(e.attrs.filters));
    expect(filtered?.attrs.filters).toEqual(['x > 0']);
    const written = serializeModel(m);
    expect(written).toContain('private import Lib::Common');
    expect(written).toContain('public import Lib::All::*');
    expect(written).toContain('protected import Lib::Guarded');
    expect(written).toMatch(/(^|\s)import Lib::Plain::\*\[x > 0\]/);
  });

  it('preserves a free-standing block comment as a TextualRepresentation', () => {
    const m = reparse(`package C { /* a free-standing note */ part p; }`);
    const rep = m.all().find((e) => e.eClass === 'TextualRepresentation');
    expect(rep, 'TextualRepresentation created').toBeTruthy();
    expect(String(rep?.attrs.body)).toContain('a free-standing note');
  });

  it('preserves behavior action kind, via and target', () => {
    const m = reparse(`package B { action def P { send msg via port to rcv; } }`);
    const send = m.all().find((e) => e.attrs.actionKind === 'send')!;
    expect(send.eClass).toBe('SendActionUsage');
    expect(send.attrs.via).toBe('port');
    expect(send.attrs.actionTarget).toBe('rcv');
  });

  it('preserves loop kind, variable, type and collection', () => {
    const m = reparse(`package L { action def R { for i : Int in items { action s; } } }`);
    const loop = m.all().find((e) => e.attrs.loopKind === 'for')!;
    expect(loop.attrs.loopVar).toBe('i');
    expect(loop.attrs.loopVarType).toBe('Int');
    expect(loop.attrs.collection).toBe('items');
  });

  it('preserves if condition, hasElse, and then/target forms', () => {
    const body = reparse(`package C { action def D { if ready { action go; } else { action stop; } } }`);
    const ifb = body.all().find((e) => e.eClass === 'IfActionUsage')!;
    expect(ifb.attrs.condition).toBe('ready');
    expect(ifb.attrs.hasElse).toBe(true);
    const tgt = reparse(`package C2 { action def R { if go finish; } }`);
    const ift = tgt.all().find((e) => e.eClass === 'IfActionUsage')!;
    expect(ift.attrs.thenTarget).toBe('finish');
  });

  it('preserves requirement clause roles and metadata annotations', () => {
    const m = reparse(`package R { part v; requirement <R1> req { subject v; require { m < 1 } } }`);
    expect(m.all().some((e) => e.attrs.requirementRole === 'subject')).toBe(true);
    expect(m.all().some((e) => e.attrs.requirementRole === 'require')).toBe(true);
    const a = reparse(`package A { part def C; @Safety about C; }`);
    const ann = a.all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
    expect(ann.attrs.type).toBe('Safety');
    expect(ann.attrs.about).toEqual(['C']);
  });

  it('reads `metadata T about A, B` as the annotation `@T about A, B`, and prints the same text', () => {
    // SysML 7.27.2's own example form. The keyword and the symbol are synonyms
    // for a metadata usage; the keyword form parsed as an error before.
    const kw = reparse(
      `package A { part def C; part def D; metadata Safety about C, D { level = 3; } }`,
    );
    const sym = reparse(`package A { part def C; part def D; @Safety about C, D { level = 3; } }`);
    const ann = kw.all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
    expect(ann.attrs.type).toBe('Safety');
    expect(ann.attrs.about).toEqual(['C', 'D']);
    expect(ann.declaredName).toBeUndefined();
    expect(kw.children(ann.id).map((c) => c.declaredName)).toEqual(['level']);
    const text = serializeModel(kw);
    expect(text).toBe(serializeModel(sym));
    expect(text).toContain('@Safety about C, D');
    expect(serializeModel(parseModel(text).model)).toBe(text);
  });

  it('resolves the redefinitions in the body of a metadata annotation against the metadata definition', () => {
    // The standard's own `ref :>> approved = true;` in `@T about X { … }` names a feature of T: the annotation keeps
    // its type as a string, with no typing, so T is added to the types the redefinition rule reads.
    const text = `package A { part def X; metadata def Sec :> Base { attribute level; ref approved; }
      metadata def Base { attribute note; }
      @Sec about X { ref :>> approved = true; attribute :>> level = 3; attribute :>> note = "n"; }
      @Sec { :>> level = 4; } }`;
    const { model, diagnostics } = parseModel(text);
    expect(diagnostics.filter((d) => d.code === 'ref/unresolved-specialization')).toEqual([]);
    const cells = model.all().filter((e) => model.get(e.ownerId ?? '')?.eClass === 'MetadataUsage' && e.attrs.value !== undefined);
    expect(cells.map((c) => [c.attrs.redefines, model.relationshipsFrom(c.id).map((r) => model.get(r.target![0]!)?.declaredName)])).toEqual([
      [undefined, ['approved']],
      [undefined, ['level']],
      [undefined, ['note']],
      [undefined, ['level']],
    ]);
    const out = serializeModel(model);
    expect(out).toContain('ref :>> approved = true;');
    expect(serializeModel(parseModel(out).model)).toBe(out);
    // A type that is no metadata definition of the file leaves the name unresolved, as before.
    const unknown = parseModel('package B { @Missing { attribute :>> k = 1; } }');
    expect(unknown.diagnostics.filter((d) => d.code === 'ref/unresolved-specialization')).toHaveLength(1);
  });

  it('binds a body redefinition of an annotation typed by a LIBRARY metadata definition once the library is merged', async () => {
    // The parse cannot see the library, so `:>> kind` stays a name; the library binder reads it by the same rule, onto
    // a feature of the definition only. A misspelt name keeps its warning; a library-typed usage's `:>> num` is found.
    const text = `package P { verification def V { @VerificationCases::VerificationMethod { attribute :>> kind = test; } }
      @VerificationCases::VerificationMethod { attribute :>> kindd = test; }
      part y : ISQ::MassValue { attribute :>> num = 1; } }`;
    const { model, report } = await loadModelText(text, { fileName: 'md.sysml' });
    expect(report.diagnostics.filter((d) => d.code === 'ref/unresolved-specialization').map((d) => d.message)).toEqual([
      "Unresolved reference 'kindd'",
    ]);
    const cell = model!.all().find((e) => e.attrs.value === 'test' && e.attrs.redefines === undefined)!;
    expect(model!.relationshipsFrom(cell.id).filter((r) => r.eClass === 'Redefinition').map((r) => model!.qualifiedName(r.target![0]!))).toEqual([
      'VerificationCases::VerificationMethod::kind',
    ]);
    const out = serializeModel(model!);
    expect(out).toContain('attribute :>> kind = test;');
    expect(out).toContain('attribute :>> kindd = test;');
  }, 60_000);

  it('keeps the path a subsetting was written with, and saves it as written while it reads the same target', () => {
    // `part p2 :> q.p1;` targets Q's p1 (what the path ends in); the chain is kept on the Subsetting, as a `satisfy`
    // keeps its `sourceChain`, so Save writes `q.p1` and not `SC::Q::p1`. A plain name keeps no chain.
    const text = 'package SC { part def Q { part p1; } part def W { part q : Q; part p2 :> q.p1; part p3 :> Q::p1; part p4 :> p2; } }';
    const m = reparse(text);
    const subsets = (name: string) => m.all().find((e) => e.eClass === 'Subsetting' && m.get(e.source![0]!)?.declaredName === name)!;
    expect([subsets('p2').attrs.chain, subsets('p3').attrs.chain, subsets('p4').attrs.chain]).toEqual(['q.p1', undefined, undefined]);
    const out = serializeModel(m);
    expect(out).toContain('part p2 :> q.p1;');
    expect(out).toContain('part p3 :> SC::Q::p1;');
    expect(serializeModel(parseModel(out).model)).toBe(out);
    // Retargeted to another usage, the stale path is not written: the next load would read the other one.
    const p4 = m.all().find((e) => e.declaredName === 'p4')!;
    m.update(subsets('p2').id, { target: [p4.id] });
    expect(serializeModel(m)).not.toContain('part p2 :> q.p1;');
  });

  it('reads the named, typed and visibility-prefixed `about` forms like their unprefixed twins, and saves them back', () => {
    // SysML 7.27.2 `metadata N : T about A, B;` and BNF MemberPrefix (`public metadata T about A;`, `public @T about A;`).
    // The annotation is the same element as the twin's; the name and the visibility word are kept, so Save writes them back.
    const head = 'package A { part def C; part def D; metadata def Sec { attribute level : Integer; } ';
    const twin = reparse(`${head}@Sec about C, D { level = 3; } }`);
    const twinAnn = twin.all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
    const cases: [string, string, string | undefined, string | undefined][] = [
      ['metadata sa : Sec about C, D { level = 3; }', 'metadata sa : Sec about C, D {', 'sa', undefined],
      ['metadata sa typed by Sec about C, D { level = 3; }', 'metadata sa : Sec about C, D {', 'sa', undefined],
      ['public metadata Sec about C, D { level = 3; }', 'public @Sec about C, D {', undefined, 'public'],
      ['private @Sec about C, D { level = 3; }', 'private @Sec about C, D {', undefined, 'private'],
      ['protected metadata sa : Sec about C, D { level = 3; }', 'protected metadata sa : Sec about C, D {', 'sa', 'protected'],
      ['@sa : Sec about C, D { level = 3; }', 'metadata sa : Sec about C, D {', 'sa', undefined],
      ['metadata <s1> sa : Sec about C, D { level = 3; }', 'metadata <s1> sa : Sec about C, D {', 'sa', undefined],
      ['public @<s1> sa typed by Sec about C, D { level = 3; }', 'public metadata <s1> sa : Sec about C, D {', 'sa', 'public'],
    ];
    for (const [src, printed, name, vis] of cases) {
      const m = reparse(`${head}${src} }`);
      const ann = m.all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
      expect(ann.attrs.type, src).toBe(twinAnn.attrs.type);
      expect(ann.attrs.about, src).toEqual(twinAnn.attrs.about);
      expect(m.children(ann.id).map((c) => [c.declaredName, c.attrs.value]), src).toEqual(
        twin.children(twinAnn.id).map((c) => [c.declaredName, c.attrs.value]),
      );
      expect(ann.declaredName, src).toBe(name);
      expect(ann.attrs.visibility, src).toBe(vis);
      const text = serializeModel(m);
      expect(text, src).toContain(printed);
      expect(serializeModel(parseModel(text).model), src).toBe(text);
    }
    // The unprefixed twin prints as ever.
    expect(serializeModel(twin)).toContain('@Sec about C, D {');
    // A name (and a short name) on an annotation with no `about` prints in the `@` spelling, which reads it back
    // (`metadata n : Sec;` would reparse as a plain usage).
    for (const src of ['@Sec;', '@Sec { level = 3; }']) {
      const m = reparse(`${head}${src} }`);
      const ann = m.all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
      m.update(ann.id, { declaredName: 'nn' });
      m.setShortName(ann.id, 'n1');
      const text = serializeModel(m);
      expect(text, src).toContain(`@<n1> nn : Sec${src.includes('{') ? ' {' : ';'}`);
      expect(text, src).not.toContain('metadata nn');
      const back = reparse(text).all().find((e) => e.eClass === 'MetadataUsage' && e.attrs.annotation === true)!;
      expect([back.declaredName, back.declaredShortName, back.attrs.type]).toEqual(['nn', 'n1', 'Sec']);
      expect(serializeModel(parseModel(text).model), src).toBe(text);
    }
  });

  it('refuses a multiplicity written before the name (§8.2.2.6.2), and only that', () => {
    // `part [0..*] x` parsed and its count was dropped: a reader then took the default.
    const codes = (src: string) =>
      parseModel(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    for (const src of [
      'package A { part def P; part def S { part [0..*] x : P; } }',
      'package A { part def S { attribute [2] a; } }',
      'package A { part def S { port [1] q; } }',
    ]) {
      expect(codes(src), src).toEqual(['mapper/pre-name-multiplicity']);
    }
    // The spec order is read as ever, and the connector end forms keep their multiplicities.
    expect(codes('package A { part def P; part def S { part x : P [0..*]; part y [2] : P; } }')).toEqual([]);
    expect(codes('package A { part def S { part a; part b; connection c connect [2] a to [1] b; } }')).toEqual([]);
    expect(codes('package A { part def S { part a; part b; connect ([1] a, [0..*] b); } }').filter((c) => c === 'mapper/pre-name-multiplicity')).toEqual([]);
    expect(codes('package A { connection def C { end [0..2] part device; end part hub [1]; } }')).toEqual([]);
  });

  it('refuses a SysproseVerification carrier in the named and visibility-prefixed `about` forms too', () => {
    const codes = (src: string) =>
      parseModel(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    const body = '{ attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }';
    for (const form of [
      'metadata pp : SysproseVerification::PropertyPattern about M',
      'public metadata SysproseVerification::PropertyPattern about M',
      'public @SysproseVerification::Evidence about M',
      'metadata ev : VerificationCases::VerificationMethod about M',
      'private @PropertyPattern about M',
    ]) {
      expect(codes(`package A { state def M; ${form} ${body} }`), form).toEqual(['mapper/carrier-about-unread']);
    }
    // Another type keeps its `about` in these forms.
    expect(codes('package A { state def M; metadata s : Safety about M { level = 3; } public @Safety about M; }')).toEqual([]);
  });

  it('keeps `metadata N { … }` without `about` as the named usage it has always been', () => {
    // The keyword annotation REQUIRES `about`: `metadata RequirementMetadata { … }`
    // is read by requirements.ts as the usage NAMED RequirementMetadata.
    const m = reparse(`package A { metadata RequirementMetadata { attribute status = "open"; } }`);
    const usage = m.all().find((e) => e.eClass === 'MetadataUsage')!;
    expect(usage.attrs.annotation).toBeUndefined();
    expect(usage.declaredName).toBe('RequirementMetadata');
  });

  it('refuses a SysproseVerification carrier written with `about`, in either spelling, and only that', () => {
    // No reader looks at `about`: a carrier is read from the element it is
    // WRITTEN IN, so one written beside its target would be dropped or checked
    // on the wrong machine. The load carries an error, so the checks abstain.
    const codes = (src: string) =>
      parseModel(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
    const body = '{ attribute pattern = "absence"; attribute scope = "globally"; attribute p = "state x"; }';
    for (const t of [
      'SysproseVerification::PropertyPattern',
      'PropertyPattern',
      'SysproseVerification::Evidence',
      'SysproseVerification::FaultHypothesis',
    ]) {
      expect(codes(`package A { state def M; metadata ${t} about M ${body} }`)).toEqual([
        'mapper/carrier-about-unread',
      ]);
      expect(codes(`package A { state def M; @${t} about M ${body} }`)).toEqual([
        'mapper/carrier-about-unread',
      ]);
      // Written inside its target, with no `about`, it is read as ever.
      expect(codes(`package A { state def M { @${t} ${body} } }`)).toEqual([]);
    }
    // The standard carriers the method gate and the requirement reader take
    // from their owner are refused too, in every spelling (a VerificationMethod
    // beside its case would read as "no method declared" and be JUDGED), and so
    // is an alias whose `kind` names a method.
    const kind = '{ attribute kind = test; }';
    for (const src of [
      `package A { verification def V; metadata VerificationCases::VerificationMethod about V ${kind} }`,
      `package A { verification def V; metadata VerificationMethod about V ${kind} }`,
      `package A { verification def V; @VerificationCases::VerificationMethod about V ${kind} }`,
      `package A { verification def V; alias VM for VerificationCases::VerificationMethod; metadata VM about V ${kind} }`,
      `package A { requirement def R; metadata RequirementMetadata about R { attribute status = "open"; } }`,
    ]) {
      expect(codes(src)).toEqual(['mapper/carrier-about-unread']);
    }
    // Written inside its owner, with no `about`, the method is read as ever.
    expect(codes(`package A { verification def V { @VerificationCases::VerificationMethod ${kind} } }`)).toEqual([]);
    // Another annotation type keeps its `about`.
    expect(codes('package A { state def M; metadata Safety about M { level = 3; } }')).toEqual([]);
  });

  it('reads `assert not constraint c { … }` as the negation of its body, writes it back as written, and refuses a negated clause with no expression to negate', () => {
    // The negation of an assert (and `require not`, `assume not`, no published form) is the plain clause over `not (body)`,
    // the one `assert constraint c { not (…) }` writes, so every reader judges it as that clause; the element keeps
    // `negated` and the save writes the `not` back. Members the negation leaves standing (a comment, a `doc`, an attribute
    // with a `=` value or none) are mapped as the plain clause maps them, and only the expression is negated. One with no
    // expression to negate (a name, a specialisation, a requirement, a body of members only) or with any other member has
    // nothing the readers could negate as that clause: it is refused with a finding of its own, kept as written.
    const src = (clause: string) => `package A { part def P { attribute load : ScalarValues::Real = 50.0; ${clause} } part p : P; }`;
    const read: Array<[string, string]> = [
      ['assert not constraint c { load > 10.0 }', 'not (load > 10.0)'],
      ['assert not constraint { load > 10.0 }', 'not (load > 10.0)'],
      ['assert not c { load > 10.0 }', 'not (load > 10.0)'],
      ['private assert not constraint c { load > 10.0 }', 'not (load > 10.0)'],
      ['require not constraint c { load > 10.0 }', 'not (load > 10.0)'],
      ['assume not constraint c { load > 10.0 and load < 100.0 }', 'not (load > 10.0 and load < 100.0)'],
      ['assert not constraint c { not (load > 10.0) }', 'not (not (load > 10.0))'],
      ['assert not constraint c { attribute y : ScalarValues::Real = 2.0; load > y }', 'not (load > y)'],
      ['assert not constraint c { /* a note */ load > 10.0 }', 'not (load > 10.0)'],
      ['assert not constraint c { doc /* why */ load > 10.0 }', 'not (load > 10.0)'],
      ['assert not constraint c { comment about load /* x */ load > 10.0 }', 'not (load > 10.0)'],
      ['assert not constraint c { attribute y; doc /* d */ attribute w = 2.0; load > w }', 'not (load > w)'],
    ];
    for (const [form, expression] of read) {
      const { model, diagnostics } = parseModel(src(form));
      expect(diagnostics.filter((d) => d.severity === 'error'), form).toEqual([]);
      const kept = model.all().filter((e) => e.attrs.negated === true);
      expect(kept.length, form).toBe(1);
      expect(kept[0]!.attrs.expression, form).toBe(expression);
      expect(kept[0]!.attrs.unparsedText, form).toBeUndefined();
      // The members are the clause's own, as in the plain clause.
      const members = model.all().filter((e) => e.ownerId === kept[0]!.id);
      expect(members.length > 0, form).toBe(/\b(attribute|doc|comment)\b|\/\*/.test(form));
      if (/\battribute\b/.test(form)) expect(members.some((e) => e.eClass === 'AttributeUsage'), form).toBe(true);
      const saved = serializeModel(model);
      expect(saved.replace(/\s+/g, ' '), form).toContain(form);
      const again = parseModel(saved);
      expect(again.diagnostics.filter((d) => d.severity === 'error'), form).toEqual([]);
      expect(serializeModel(again.model), form).toBe(saved);
      // An expression edited since (the flag is stale) is written plain, never behind a `not` it does not state.
      model.setAttrs(kept[0]!.id, { expression: 'load > 20.0' });
      expect(serializeModel(model), form).toContain('load > 20.0');
      expect(serializeModel(model), form).not.toMatch(/\bnot\b/);
    }
    // A parenthesis in a comment is no parenthesis: only the one `not (…)` closing at the last character reads as a body.
    expect(negatedClauseBody('not (a > 1.0) // (')).toBeUndefined();
    expect(negatedClauseBody('not ( // )\n a > 1.0 /* ) */)')).toBe(' // )\n a > 1.0 /* ) */');
    expect(negatedClauseBody('not ( // (\n a) and (b // )\n)')).toBeUndefined();
    expect(negatedClauseBody('not (a) and (b)')).toBeUndefined();
    const refused = [
      'assert not requirement q { require constraint z { load > 10.0 } }',
      'assert not constraint c :> Base { load > 10.0 }',
      'assert not constraint c;',
      'assert not constraint c { attribute y : ScalarValues::Real default = 2.0; load > y }',
      'assert not constraint c { attribute y := 2.0; load > y }',
      'assert not constraint c { constraint z { load > 1.0 } load > 10.0 }',
      'assert not constraint c { part q; load > 10.0 }',
      'assert not constraint c { in attribute y = 2.0; load > y }',
      'assert not constraint c { attribute y :>> load = 2.0; load > y }',
      'assert not constraint c { rep r language "ocl" /* load > 10 */ load > 10.0 }',
      'assert not constraint c { attribute y = 2.0; }',
    ];
    for (const form of refused) {
      const { model, diagnostics } = parseModel(src(form));
      expect(
        diagnostics.filter((d) => d.severity === 'error' || d.code === 'mapper/negated-assert-unread').map((d) => [d.code, d.range !== undefined]),
        form,
      ).toEqual([['mapper/negated-assert-unread', true]]);
      const kept = model.all().filter((e) => e.attrs.negated === true);
      expect(kept.length, form).toBe(1);
      expect(kept[0]!.attrs.expression, form).toBeUndefined();
      expect(kept[0]!.attrs.unparsedText, form).toBe(form);
      const saved = serializeModel(model);
      expect(saved, form).toContain(form);
      const again = parseModel(saved);
      expect(again.diagnostics.filter((d) => d.severity === 'error' || d.code === 'mapper/negated-assert-unread').map((d) => d.code), form).toEqual(['mapper/negated-assert-unread']);
      expect(serializeModel(again.model), form).toBe(saved);
    }
    // Written without `not`, the same clause is read as ever, and a constraint or a name that merely starts with `not`
    // is not a negation.
    for (const form of ['assert constraint c { load > 10.0 }', 'assert constraint nothing { load > 10.0 }', 'require constraint notable { load > 10.0 }']) {
      const { model, diagnostics } = parseModel(src(form));
      expect(diagnostics.filter((d) => d.severity === 'error'), form).toEqual([]);
      expect(model.all().filter((e) => e.attrs.negated !== undefined), form).toEqual([]);
    }
    // The negation spelled in the body is the plain clause, read as it states: the same expression, and no flag.
    const spelled = parseModel(src('assert constraint c { not (load > 10.0) }'));
    expect(spelled.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(spelled.model.all().find((e) => e.declaredName === 'c')!.attrs.expression).toBe('not (load > 10.0)');
    expect(spelled.model.all().find((e) => e.declaredName === 'c')!.attrs.negated).toBeUndefined();
    // a5 F2: `assert not satisfy R by s0;` parses as a bare `assert not` and a `satisfy` beside it. The `satisfy` is not
    // mapped (read apart it is the plain satisfaction), and the refused clause keeps the whole statement as written.
    const nb = (stmt: string) =>
      `package NB7 {\n  part def S { attribute m : ScalarValues::Real; }\n  requirement def R { subject s : S; require constraint { s.m <= 5.0 } }\n  part s0 : S { attribute :>> m = 7.0; }\n  ${stmt}\n}\n`;
    for (const stmt of ['assert not satisfy R by s0;', 'assert not /* why */ satisfy R by s0;', 'require not satisfy R by s0 { }', 'private assert not satisfy requirement R by s0;']) {
      const { model, diagnostics } = parseModel(nb(stmt));
      expect(diagnostics.filter((d) => d.severity === 'error' || d.code === 'mapper/negated-assert-unread').map((d) => d.code), stmt).toEqual(['mapper/negated-assert-unread']);
      expect(model.all().filter((e) => e.eClass === 'Satisfy' || e.eClass === 'TextualRepresentation'), stmt).toEqual([]);
      const kept = model.all().filter((e) => e.attrs.negated === true);
      expect(kept.map((e) => e.attrs.unparsedText), stmt).toEqual([stmt]);
      const saved = serializeModel(model);
      expect(saved, stmt).toContain(stmt);
      expect(serializeModel(parseModel(saved).model), stmt).toBe(saved);
    }
    // nb7 as the writer lays it out is saved byte for byte, the `satisfy R by s0;` with it.
    const nb7 =
      'package NB7 {\n    part def S {\n        attribute m : ScalarValues::Real;\n    }\n    requirement def R {\n        subject s : S;\n' +
      '        require constraint {\n            s.m <= 5.0\n        }\n    }\n    part s0 : S {\n        attribute :>> m = 7.0;\n    }\n' +
      '    assert not satisfy R by s0;\n}';
    expect(serializeModel(parseModel(nb7).model)).toBe(nb7);
    // With the `;` the clause ends there, and the `satisfy` after it is its own statement, as before.
    expect(parseModel(nb('assert not; satisfy R by s0;')).model.all().filter((e) => e.eClass === 'Satisfy').length).toBe(1);
  });

  it('declares no name for a swallowed `assert not x`, and keeps an annotation and a language-only `rep` standing', () => {
    // W4 (c): `assert not x > 1.0;` parses as the clause `assert not x` (no `;` in its CST) and two tokens the
    // recovery cannot place. `x` is the first token of the expression, not a declaration: keeping it declared made
    // `validation/duplicate-name` fire beside the refusal whenever a sibling held `x`. The finding still names it.
    const swallowed = parseModel('package A { part def P { attribute x = 3.0; assert not x > 1.0; } }');
    expect(swallowed.diagnostics.map((d) => d.code)).toEqual([
      'parse/mismatched-token',
      'parse/mismatched-token',
      'mapper/negated-assert-unread',
    ]);
    const mapper = swallowed.diagnostics.find((d) => d.code === 'mapper/negated-assert-unread')!;
    expect(mapper.message).toContain('the negation of `x`');
    const kept = swallowed.model.all().filter((e) => e.attrs.negated === true);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.declaredName).toBeUndefined();
    expect(kept[0]!.attrs.unparsedText).toBe('assert not x');
    // The save is what base wrote (recorded, not made byte-identical): the clause kept, `> 1.0;` dropped by recovery,
    // a stray `1.0` left after the part def.
    // Nor has it an error left to tell of that, so it says it was not all.
    expect(serializeModel(swallowed.model).split('\n').slice(2).join('\n')).toBe(
      'package A {\n    part def P {\n        attribute x = 3.0;\n        assert not x\n    }\n    1.0\n}',
    );
    // A TERMINATED refused clause wrote its name as a name (`assert not constraint c;`), so that one stays declared.
    const terminated = parseModel('package A { part def P { attribute c = 3.0; assert not constraint c; } }');
    expect(terminated.model.all().filter((e) => e.attrs.negated === true).map((e) => e.declaredName)).toEqual(['c']);

    // W4 (f, optional): an annotation and a `rep language "…"` member say nothing a reader judges, so the negation
    // leaves them standing and the clause is read as the plain clause over `not (…)`. A NAMED `rep r language "…"`
    // declares a name under the negation and stays refused, as every other member kind (262(f)) does.
    const src =
      'package A { metadata def M; part def P { attribute load : ScalarValues::Real = 50.0; ' +
      'assert not constraint c { @M rep language "ocl" /* the load */ load > 10.0 } } part p : P; }';
    const { model, diagnostics } = parseModel(src);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const standing = model.all().filter((e) => e.attrs.negated === true);
    expect(standing).toHaveLength(1);
    expect(standing[0]!.attrs.expression).toBe('not (load > 10.0)');
    expect(model.children(standing[0]!.id).map((c) => c.eClass).sort()).toEqual([
      'MetadataUsage',
      'TextualRepresentation',
    ]);
    const saved = serializeModel(model);
    expect(saved).toContain('@M');
    expect(saved).toContain('language "ocl"');
    expect(saved).not.toMatch(/\brep\b/);
    const again = parseModel(saved);
    expect(again.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(serializeModel(again.model)).toBe(saved);
  });

  it('resolves a forward disjoint / subset target and leaves genuine typos unresolved (F4)', () => {
    // Forward disjoint: the Disjoining's target resolves to the later sibling.
    const dj = reparse(`package D { part def A; disjoint A from B; part def B; }`);
    const disj = dj.all().find((e) => e.eClass === 'Disjoining')!;
    expect((disj.target ?? []).length).toBe(1);
    expect(disj.attrs.targetRef).toBeUndefined();

    // Forward subsetting statement: source + target both resolve, relationship kept.
    const sub = reparse(`package S { part a; subset a subsets b; part b; }`);
    const ss = sub.all().find((e) => e.eClass === 'Subsetting')!;
    expect((ss.source ?? []).length).toBe(1);
    expect((ss.target ?? []).length).toBe(1);
    expect(ss.attrs.targetRef).toBeUndefined();

    // Node-level forward `:>` on a feature declaration → materialized Subsetting.
    const nodeSpec = reparse(`package N { part x :> y; part y; }`);
    const x = nodeSpec.all().find((e) => e.declaredName === 'x')!;
    expect(x.attrs.specializes).toBeUndefined();
    expect(nodeSpec.children(x.id).some((c) => c.eClass === 'Subsetting')).toBe(true);

    // A genuinely-absent target stays a textual ref (no false resolution).
    const miss = parseModel(`package M { part a; subset a subsets Nope; }`).model;
    const missSub = miss.all().find((e) => e.eClass === 'Subsetting')!;
    expect(missSub.attrs.targetRef).toBe('Nope');
    expect((missSub.target ?? []).length).toBe(0);
    // Round-trip (R6): the unresolvable target is re-emitted as textual ref.
    const missText = serializeModel(miss);
    expect(missText).toContain('subset');
    expect(missText).toContain('Nope');
    expect(missText).toContain(':>');
    const { model: miss2 } = parseModel(missText);
    const missSub2 = miss2.all().find((e) => e.eClass === 'Subsetting')!;
    expect(missSub2.attrs.targetRef).toBe('Nope');
    expect(missSub2.target).toEqual([]);

    // A forward typing to something IN THIS FILE is resolved by parseModel:
    // `resolveTypeReferences` is for LIBRARY content, not for declaration
    // order. (It used to be left textual, which is what made the same name mean
    // different things depending on where it was written.)
    const typed = reparse(`package T { part p : Later; part def Later; }`);
    const p = typed.all().find((e) => e.declaredName === 'p')!;
    expect(p.attrs.type ?? p.attrs.typeRef).toBeUndefined();
    expect(typed.qualifiedName(typed.typesOf(p.id)[0].id)).toBe('T::Later');
    // A typing whose target is genuinely absent still keeps its textual ref.
    const missTyped = parseModel(`package T { part p : Nope; }`).model;
    const mp = missTyped.all().find((e) => e.declaredName === 'p')!;
    expect(mp.attrs.typeRef).toBe('Nope');
  });

  it('preserves multi-client/supplier dependencies and flow payload', () => {
    const dep = reparse(`package D { part a; part b; part c; part d; dependency a, b to c, d; }`);
    const d = dep.all().find((e) => e.eClass === 'Dependency')!;
    expect(d.attrs.clients).toEqual(['a', 'b']);
    expect(d.attrs.suppliers).toEqual(['c', 'd']);
    const fl = reparse(`package F { item def Fuel; part a; part b; flow of Fuel from a to b; }`);
    const f = fl.all().find((e) => e.eClass === 'Flow')!;
    expect(f.attrs.payload).toBe('Fuel');
    expect((f.source ?? []).length).toBe(1);
    expect((f.target ?? []).length).toBe(1);
  });

  it('does not attach a resolved target to a dangling-source specialization (F4 D1)', () => {
    const m = parseModel(`package P { subset Nope subsets b; part b; }`).model;
    const text = serializeModel(m);
    // The package must NOT gain a specialization header from the dangling stmt.
    expect(text).not.toMatch(/package P\s*:/);
    // And no false Subclassification (source = the package) appears on reparse.
    expect(parseModel(text).model.all().some((e) => e.eClass === 'Subclassification')).toBe(false);
  });

  it('resolves a forward ref against its original lexical scope, not a re-homed owner (F4 D2)', () => {
    const m = parseModel(`package P { subset a subsets b; part a { part b; } part b; }`).model;
    const sub = m.all().find((e) => e.eClass === 'Subsetting')!;
    const tgt = m.get((sub.target ?? [])[0]!);
    const pkg = m.roots().find((r) => r.declaredName === 'P')!;
    // `b` must be the OUTER P::b (statement's lexical scope), not the inner a::b.
    expect(tgt?.ownerId).toBe(pkg.id);
  });

  it('rebuilds all endpoints of a multi-client/supplier dependency (F4 D3)', () => {
    const m = parseModel(`package D { dependency a, b to c, d; part a; part b; part c; part d; }`).model;
    const dep = m.all().find((e) => e.eClass === 'Dependency')!;
    expect((dep.source ?? []).length).toBe(2);
    expect((dep.target ?? []).length).toBe(2);
  });

  it('does not self-resolve a self-alias (F4 D4)', () => {
    const m = parseModel(`package A { alias x for x; }`).model;
    const alias = m.all().find((e) => e.eClass === 'Membership' && e.declaredName === 'x')!;
    expect((alias.target ?? [])[0]).not.toBe(alias.id);
  });

  it('keeps else-body members when the then-branch is a bare target', () => {
    const m = reparse(`package P { action def D { action finish; if go finish; else { action cleanup; } } }`);
    // The else-body `cleanup` must survive (it is the only body member).
    expect(m.all().some((e) => e.declaredName === 'cleanup')).toBe(true);
    const ifEl = m.all().find((e) => e.eClass === 'IfActionUsage')!;
    expect(ifEl.attrs.thenTarget).toBe('finish');
    expect(ifEl.attrs.hasElse).toBe(true);
  });

  it('preserves a dependency short name', () => {
    const m = reparse(`package P { part a; part b; dependency <D1> from a to b; }`);
    const dep = m.all().find((e) => e.eClass === 'Dependency')!;
    expect(dep.declaredShortName).toBe('D1');
  });

  it('preserves conjugation `~` on an unresolved typing', () => {
    const m = reparse(`package P { port p : ~SomePort; }`);
    const p = m.all().find((e) => e.declaredName === 'p')!;
    expect(p.attrs.conjugated).toBe(true);
  });

  it('quotes declared names with spaces or reserved words', () => {
    const m = reparse(`package Q { part 'my part'; attribute 'true'; }`);
    expect(m.all().some((e) => e.declaredName === 'my part'), 'spaced name survives').toBe(true);
    expect(m.all().some((e) => e.declaredName === 'true'), 'reserved-word name survives').toBe(true);
  });

  it('quotes names equal to grammar keywords', () => {
    const m = reparse(`package K { part 'if'; part 'var'; attribute 'to'; }`);
    for (const n of ['if', 'var', 'to']) {
      expect(m.all().some((e) => e.declaredName === n), `keyword-name ${n} survives`).toBe(true);
    }
  });

  it('round-trips the binding form with a payload (source-less bind)', () => {
    const m = reparse(`package B { part a; item def Pay; binding of Pay = a; }`);
    const bind = m.all().find((e) => e.eClass === 'BindingConnectorAsUsage')!;
    expect(bind.attrs.ofPayload).toBe('Pay');
  });

  it('preserves conjugation on an unresolved subsetting', () => {
    const m = reparse(`package C { part x :> ~Missing; }`);
    const x = m.all().find((e) => e.declaredName === 'x')!;
    expect(x.attrs.conjugated).toBe(true);
  });

  it('preserves conjugation on an unresolved attribute typing (: ~Real)', () => {
    const m = reparse(`package C { attribute a : ~Real; }`);
    const a = m.all().find((e) => e.declaredName === 'a')!;
    expect(a.attrs.conjugated).toBe(true);
    expect(a.attrs.type).toBe('Real');
  });

  it('resolves a reference to a quoted dotted name without shattering it (F7)', () => {
    const m = reparse(`package P { part 'a.b'; part u : 'a.b'; }`);
    const u = m.all().find((e) => e.declaredName === 'u')!;
    // The `: 'a.b'` typing resolved to the 'a.b' part → a FeatureTyping child
    // (not a raw typeRef), proving the `.` inside the quotes was not split.
    expect(m.children(u.id).some((c) => c.eClass === 'FeatureTyping')).toBe(true);
    expect(u.attrs.typeRef).toBeUndefined();
  });

  it('round-trips bind, disjoint and alias elements', () => {
    const b = reparse(`package B { part a; part b; bind a = b; }`);
    expect(b.all().some((e) => e.eClass === 'BindingConnectorAsUsage')).toBe(true);
    const d = reparse(`package D { part def A; part def B; disjoint A from B; }`);
    expect(d.all().some((e) => e.eClass === 'Disjoining')).toBe(true);
    const al = reparse(`package A { part a; alias b for a; }`);
    const alias = al.all().find((e) => e.eClass === 'Membership' && e.declaredName === 'b');
    expect(alias, 'alias Membership present').toBeTruthy();
  });
});

describe('round-trip — requirement cross-relationships (verify / refine / trace / derive)', () => {
  const KINDS = ['Verify', 'Refine', 'Trace', 'Derive'] as const;
  /** Surface syntax per kind: statement keyword + endpoint preposition. */
  const SYNTAX: Record<(typeof KINDS)[number], [keyword: string, prep: string]> = {
    Verify: ['verify', 'by'],
    Refine: ['refine', 'by'],
    Trace: ['trace', 'to'],
    Derive: ['derive', 'from'],
  };

  function count(model: Model, eClass: string): number {
    return model.all().filter((e) => e.eClass === eClass).length;
  }

  it('serializes model-built relationships as proper statements (never a bare eClass)', () => {
    const model = new Model();
    const pkg = model.create('Package', { declaredName: 'P' });
    const req = model.create('RequirementUsage', { declaredName: 'R', ownerId: pkg.id });
    const elem = model.create('PartUsage', { declaredName: 'X', ownerId: pkg.id });
    for (const k of KINDS) {
      // Direction contract (uniform with Satisfy): source = related element,
      // target = requirement.
      model.create(k, { ownerId: pkg.id, source: [elem.id], target: [req.id] });
    }
    const text = serializeModel(model);
    for (const k of KINDS) {
      const [kw, prep] = SYNTAX[k];
      expect(text).toContain(`${kw} R ${prep} X;`);
      expect(text).not.toMatch(new RegExp(`^\\s*${k};?$`, 'm'));
    }
    roundTrip(model);
  });

  it('parses the textual forms with source = element and target = requirement', () => {
    const { model, diagnostics } = parseModel(`
      package Q {
        requirement <'REQ-1'> R1;
        requirement R2;
        part X;
        verification def VC;
        action A;
        verify R1 by VC;
        refine requirement R1 by A;
        trace R1 to X;
        derive R2 from R1;
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const expected: Array<[(typeof KINDS)[number], string, string]> = [
      ['Verify', 'VC', 'R1'],
      ['Refine', 'A', 'R1'],
      ['Trace', 'X', 'R1'],
      ['Derive', 'R1', 'R2'],
    ];
    for (const [k, srcName, tgtName] of expected) {
      const rels = model.all().filter((e) => e.eClass === k);
      expect(rels, `${k} count`).toHaveLength(1);
      const [rel] = rels;
      expect(model.get(rel.source![0])?.declaredName, `${k} source`).toBe(srcName);
      expect(model.get(rel.target![0])?.declaredName, `${k} target`).toBe(tgtName);
    }
    // Full round-trip and serialize fixpoint.
    const rt = roundTrip(model);
    expect(serializeModel(rt)).toBe(serializeModel(model));
  });

  it('resolves forward-referenced endpoints via the deferred pass (like Satisfy)', () => {
    const { model, diagnostics } = parseModel(`
      package F {
        verify R by X;
        derive R from X;
        requirement R;
        part X;
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const k of ['Verify', 'Derive']) {
      const rel = model.all().find((e) => e.eClass === k)!;
      expect(model.get(rel.source![0])?.declaredName, `${k} source`).toBe('X');
      expect(model.get(rel.target![0])?.declaredName, `${k} target`).toBe('R');
      expect(rel.attrs.sourceRef).toBeUndefined();
      expect(rel.attrs.targetRef).toBeUndefined();
    }
    roundTrip(model);
  });

  it('degrades gracefully on a genuinely-unresolvable endpoint (textual ref survives)', () => {
    const { model } = parseModel(`
      package U {
        requirement R;
        verify R by Missing;
        derive Nowhere from R;
      }
    `);
    const v = model.all().find((e) => e.eClass === 'Verify')!;
    expect(v.source ?? []).toHaveLength(0);
    expect(v.attrs.sourceRef).toBe('Missing');
    const d = model.all().find((e) => e.eClass === 'Derive')!;
    expect(d.target ?? []).toHaveLength(0);
    expect(d.attrs.targetRef).toBe('Nowhere');

    const text = serializeModel(model);
    expect(text).toContain('verify R by Missing;');
    expect(text).toContain('derive Nowhere from R;');
    const { model: m2 } = parseModel(text);
    expect(count(m2, 'Verify')).toBe(1);
    expect(count(m2, 'Derive')).toBe(1);
    expect(serializeModel(m2)).toBe(text);
  });

  /**
   * RE-RECORDED with the clause-body fix (`test/unit/text.clause-bodies.test.ts`).
   *
   * The GRAMMAR still parses `verify requirement R;` as a RequirementClause
   * member rather than letting the `verify … by …` statement rule hijack it —
   * that lookahead property is what this test was written for. The MODEL can no
   * longer witness it: the mapper now reads the bare clause as a REFERENCE, and
   * the record it builds (`Verify`, `targetRef = 'R'`, no source) is
   * indistinguishable from the one the statement path would build if `by` were
   * ever made optional. So the property is asserted where it lives, on the AST
   * — the member must be a `RequirementClause` node — and the model assertions
   * below record the mapper's reading instead.
   */
  it('maps the nested bare `verify R;` clause form to a Verify relationship', () => {
    const src = `
      verification def V {
        subject s : System;
        verify requirement R;
      }
    `;
    // The anti-hijack property, on the node the parser actually built.
    const ast = parseDocument(src).ast;
    const body = (ast.members[0] as { body?: { members: { $type: string }[] } }).body!;
    expect(body.members.map((m) => m.$type)).toEqual(['RequirementClause', 'RequirementClause']);

    const { model, diagnostics } = parseModel(src);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(count(model, 'Verify')).toBe(1);
    const verify = model.all().find((e) => e.eClass === 'Verify')!;
    expect(verify.attrs.targetRef).toBe('R');
    expect(verify.source ?? []).toHaveLength(0);
    // No clause element is left behind carrying the requirement's name.
    expect(model.all().find((e) => e.attrs.requirementRole === 'verify')).toBeUndefined();
    // It re-emits in the clause's own place, inside the verification body.
    expect(serializeModel(model)).toContain('verify R;');
  });
});

describe('round-trip — a comment keeps what it points at', () => {
  /** parse → serialize → parse, asserting a clean parse each way. */
  function reparse(src: string): { text: string; model: Model } {
    const { model, diagnostics } = parseModel(src);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeModel(model);
    const rt = parseModel(text);
    expect(rt.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
    return { text, model: rt.model };
  }
  const comment = (m: Model): ElementRecord => m.all().find((e) => e.eClass === 'Comment')!;

  it('keeps the comment name', () => {
    const { text, model } = reparse(`package C { comment Note /* a human explanation */ }`);
    expect(text).toContain('comment Note /* a human explanation */');
    expect(comment(model).declaredName).toBe('Note');
  });

  it('keeps the about targets, in order', () => {
    const { text, model } = reparse(
      `package C { part def Engine; part def Wheel; comment about Engine, Wheel /* both */ }`,
    );
    expect(text).toContain('comment about Engine, Wheel /* both */');
    expect(comment(model).attrs.about).toEqual(['Engine', 'Wheel']);
  });

  it('keeps the locale', () => {
    const { text, model } = reparse(`package C { comment locale "en-GB" /* a lift, not a lorry */ }`);
    expect(text).toContain('comment locale "en-GB" /* a lift, not a lorry */');
    expect(comment(model).attrs.locale).toBe('en-GB');
  });

  it('keeps all three together, and is idempotent', () => {
    const src = `package C {
      part def Engine;
      part def Wheel;
      comment Note about Engine, Wheel locale "en-GB" /* what the reader should know */
    }`;
    const { text, model } = reparse(src);
    expect(text).toContain(
      'comment Note about Engine, Wheel locale "en-GB" /* what the reader should know */',
    );
    const c = comment(model);
    expect(c.declaredName).toBe('Note');
    expect(c.attrs.about).toEqual(['Engine', 'Wheel']);
    expect(c.attrs.locale).toBe('en-GB');
    expect(serializeModel(model)).toBe(text);
  });

  it('quotes a comment name the grammar cannot read bare, so it comes back as a name', () => {
    // The grammar's `Name` is `ID | UNRESTRICTED_NAME | SoftKeyword`, so a HARD
    // keyword and a name with a space in it only survive quoted. Unquoted,
    // `comment part /* … */` is a mismatched token and the name is lost
    // outright — which is the loss this asserts against, not the quote marks.
    for (const name of ['part', 'my note']) {
      const { text, model } = reparse(`package C { comment '${name}' /* a note */ }`);
      expect(text).toContain(`comment '${name}' /* a note */`);
      expect(comment(model).declaredName).toBe(name);
    }
  });

  it('quotes a name exactly where the grammar cannot read it bare (a5 W2 exports the rule)', () => {
    // The serializer's own rule, exported for the words steps (W3): a plain
    // identifier passes through, a name with a space or a dot is quoted, a
    // reserved word is quoted (Langium lexes it as a token that outranks ID),
    // and the notation's own escapes are applied to `\` and `'`.
    expect(quoteName('mass')).toBe('mass');
    expect(quoteName('_x1')).toBe('_x1');
    expect(quoteName('K x')).toBe("'K x'");
    expect(quoteName('a.b')).toBe("'a.b'");
    expect(quoteName('part')).toBe("'part'");
    expect(quoteName("it's")).toBe("'it\\'s'");
    expect(quoteName('a\\b')).toBe("'a\\\\b'");
  });

  it('escapes a locale that contains a quote or a backslash', () => {
    // The value came out of a STRING terminal, so it may contain that
    // terminal's own delimiters. Written bare, `"en"GB"` ends the string early
    // and the re-parse dies on `lexer/unterminated-string`, taking the rest of
    // the file into recovery — reparse() asserts a clean re-parse, and these
    // two assertions say the value itself came back whole.
    for (const tag of ['en"GB', 'en\\GB']) {
      const { model } = reparse(`package C { comment N locale ${JSON.stringify(tag)} /* b */ }`);
      expect(comment(model).attrs.locale).toBe(tag);
    }
  });

  it('keeps an empty locale, and a blank name, rather than laundering them away', () => {
    // Presence, not truth. `locale ""` is a tag the author wrote; `comment ''`
    // is a name the validator reports as blank. A save that quietly deleted
    // either would erase the very evidence a reader needs — for the blank name,
    // its own error.
    const { text, model } = reparse(`package C { comment '' locale "" /* b */ }`);
    expect(text).toContain(`comment '' locale "" /* b */`);
    expect(comment(model).declaredName).toBe('');
    expect(comment(model).attrs.locale).toBe('');
    expect(validate(model).some((d) => d.ruleId === 'blank-name')).toBe(true);
  });

  /**
   * The same claim, across the forms that make it.
   *
   * The blank-name fix landed on the Comment branch alone, and the assertion
   * above could not tell: every other declaration form still collapsed `''`
   * into "anonymous" on save, so an error the checker had just reported came
   * back OK from the saved file. One case per emitting site, so the title above
   * stops promising more than it checks.
   */
  it.each([
    ['definition', `package C { part def '' ; }`, `part def ''`],
    ['usage', `package C { part def A; part '' : A; }`, `part '' : A`],
    ['package', `package '' { part def A; }`, `package ''`],
    ['doc', `package C { doc '' /* x */ }`, `doc '' /* x */`],
    ['rep', `package C { rep '' language "js" /* x */ }`, `rep '' language "js"`],
    ['comment', `package C { comment '' /* x */ }`, `comment '' /* x */`],
  ])('keeps a blank declared name on a %s', (_form, src, expected) => {
    const { text } = reparse(src);
    expect(text, `the blank name was laundered away:\n${text}`).toContain(expected);
  });

  it('keeps a blank SHORT name, which is the requirement id an agent reads', () => {
    const { text, model } = reparse(`package C { requirement <''> r; }`);
    expect(text).toContain(`requirement <''> r`);
    expect(model.all().find((e) => e.declaredName === 'r')?.declaredShortName).toBe('');
  });

  it('puts a named comment in its namespace, exactly as doc and rep already are', () => {
    // Keeping the name is what makes this true: before the fix a Comment was
    // anonymous and could never collide. Pinned so the new error is a recorded
    // consequence rather than a surprise.
    const { model } = parseModel(`package C { comment N /* a */ comment N /* b */ }`);
    const dups = validate(model).filter((d) => d.ruleId === 'duplicate-name');
    expect(dups).toHaveLength(2);
  });

  it('escapes a rep language tag the same way', () => {
    // Same STRING terminal, same helper: `language "a\\"b"` used to save as
    // `language "a"b"` and break the file on re-parse.
    const { model } = reparse(`package C { rep R language "a\\"b" /* x */ }`);
    const rep = model.all().find((e) => e.eClass === 'TextualRepresentation')!;
    expect(rep.attrs.language).toBe('a"b');
  });

  it('leaves a bare comment bare', () => {
    const { text, model } = reparse(`package C { comment /* nothing special */ }`);
    expect(text).toContain('comment /* nothing special */');
    const c = comment(model);
    expect(c.declaredName).toBeUndefined();
    expect(c.attrs.about).toBeUndefined();
    expect(c.attrs.locale).toBeUndefined();
  });
});

/**
 * A note body is written with NO escaping, and the sequence that ends it has no
 * spelling that survives inside it — the notation gives that delimiter no escape
 * sequence at all, unlike a name or a string literal. Written
 * verbatim it closes the note early and the rest of the value is re-read as
 * DECLARATIONS: a requirement statement typed into the Properties panel grew a
 * `Satisfy` nobody wrote, the saved file re-parsed with zero diagnostics, and
 * the second save promoted the mis-parse into the canonical form. Refusing to
 * produce that file is the only honest answer — see `semantics/notes.ts`.
 */
describe('round-trip — a note body cannot inject model structure', () => {
  /** A body whose tail would be read back as two declarations. */
  const INJECTION = `mass <= 25 kg ${NOTE_BODY_TERMINATOR} satisfy R1 by Vehicle; doc /*`;

  const model = (): Model => parseModel('package P { part def Vehicle; }').model;

  /** parse → serialize → parse, asserting a clean parse each way. */
  function reparse(src: string): { text: string; model: Model } {
    const { model: m, diagnostics } = parseModel(src);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeModel(m);
    const rt = parseModel(text);
    expect(rt.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
    return { text, model: rt.model };
  }

  it('refuses to write a Documentation body that would close its own note', () => {
    const m = model();
    const p = m.all().find((e) => e.eClass === 'Package')!;
    const doc = m.create('Documentation', { ownerId: p.id, attrs: { body: INJECTION } });
    expect(() => serializeModel(m)).toThrow(UnwritableNoteBodyError);
    expect(() => serializeModel(m)).toThrow(doc.id);
  });

  it('refuses the same body on a comment and on a textual representation', () => {
    for (const eClass of ['Comment', 'TextualRepresentation'] as const) {
      const m = model();
      const p = m.all().find((e) => e.eClass === 'Package')!;
      m.create(eClass, { ownerId: p.id, attrs: { body: INJECTION, language: 'js' } });
      expect(() => serializeModel(m), eClass).toThrow(UnwritableNoteBodyError);
    }
  });

  it("refuses a requirement statement that would fabricate a Satisfy nobody wrote", () => {
    // The original reproduction, end to end: the grid and the Properties panel
    // both write `attrs.text`, and the serializer emits it as a second,
    // unescaped doc-emitting site.
    const { model: m } = parseModel(
      'package P {\n    requirement <R1> maxMass;\n    part def Vehicle;\n}\n',
    );
    const req = m.all().find((e) => e.declaredName === 'maxMass')!;
    m.setAttrs(req.id, { text: INJECTION });
    expect(() => serializeModel(m)).toThrow(UnwritableNoteBodyError);
  });

  it('writes a body that merely CONTAINS a star or a slash, unchanged', () => {
    // The refusal is about one two-character sequence, not about punctuation:
    // `/*` inside a note is legal (the terminal does not nest) and must still
    // round-trip.
    const { text, model: rt } = reparse(`package C { doc /* a /* b * c / d */ }`);
    expect(text).toContain('doc /* a /* b * c / d */');
    expect(rt.all().find((e) => e.eClass === 'Documentation')?.attrs.body).toBe('a /* b * c / d');
  });

  it('does NOT cover a value expression — the same injection, recorded not fixed', () => {
    // The claim this describe block makes is about note bodies, and it must not
    // be read as a claim about every free-text box in the panel. `attrs.value`
    // is written as the author typed it too (the Properties Value box takes free
    // text), so a value ending in `;` injects declarations exactly the way a
    // note body did. It is notation rather than prose — closing it means
    // checking that the value parses as an expression, which is a different
    // commit — so the campaign ledger records it under Known limitations, and
    // this pins the scope: the day the value box is closed, this test fails and
    // the ledger entry goes.
    const { model: m } = parseModel(
      'package P {\n    part def Vehicle {\n        attribute mass = 10;\n    }\n}\n',
    );
    const mass = m.all().find((e) => e.declaredName === 'mass')!;
    m.setAttrs(mass.id, { value: '1; part def Injected; attribute q = 2', valueText: undefined });

    const out = serializeModel(m);
    const back = parseModel(out);
    expect(back.diagnostics.filter((d) => d.severity === 'error'), out).toEqual([]);
    expect(
      back.model.all().some((e) => e.declaredName === 'Injected'),
      'still open: a value expression is written verbatim',
    ).toBe(true);
  });
});

describe('round-trip — a binding to an unnamed redefinition is saved under a name a terminal reads', () => {
  // `attribute :>> load = 30.0;` has no name; the end `p.load` reads it by what it redefines. Save wrote
  // `bind D4::Q::p::«AttributeUsage» = L;`, which a terminal reads as a connector with ONE end.
  const ends = (m: Model): string[] =>
    m
      .all()
      .filter((e) => e.eClass === 'BindingConnectorAsUsage')
      .flatMap((e) => [...(e.source ?? []), ...(e.target ?? [])].map((id) => effectiveQualifiedName(m, id)))
      .sort();
  const saved = (src: string): { text: string; before: Model; after: Model } => {
    const before = parseModel(src);
    expect(before.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const text = serializeModel(before.model);
    const after = parseModel(text);
    expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
    return { text, before: before.model, after: after.model };
  };

  it('writes the end as p.load, in the owner (d4-usage-redef-default-bound)', () => {
    const { text, before, after } = saved(`package D4 {
      part def P { attribute load : ScalarValues::Real default = 1.0; }
      part def Q { attribute L : ScalarValues::Real = 50.0; part p : P { attribute :>> load default = 30.0; } bind p.load = L; }
    }`);
    expect(text).not.toContain('«');
    expect(text).toContain('bind p.load = L;');
    expect(ends(after)).toEqual(ends(before));
    expect(ends(after)).toHaveLength(2);
  });

  it('writes the end in a package-level bind, either side (r14-bind, k4a-contra-units-same-number)', () => {
    const { text, before, after } = saved(`package R14 {
      part def P { attribute load : ScalarValues::Real = 1.0; }
      part p : P { attribute :>> load = 50.0; }
      attribute w : ScalarValues::Real;
      attribute v : ScalarValues::Real;
      bind w = p.load;
      bind p.load = v;
    }`);
    expect(text).not.toContain('«');
    expect(text).toContain('bind w = p.load;');
    expect(text).toContain('bind p.load = v;');
    expect(ends(after)).toEqual(ends(before));
    expect(ends(after)).toHaveLength(4);
  });

  it('writes the path from a scope that is not the owner, through a nested unnamed redefinition', () => {
    const { text, before, after } = saved(`package N {
      part def P { part a : A; }
      part def A { attribute load : ScalarValues::Real = 1.0; }
      part p : P { part :>> a { attribute :>> load = 5.0; } }
      attribute w : ScalarValues::Real;
    }
    package Elsewhere { attribute z : ScalarValues::Real; bind z = N::p.a.load; }`);
    expect(text).not.toContain('«');
    expect(ends(after)).toEqual(ends(before));
    expect(ends(after)).toHaveLength(2);
  });

  // The ends no name reaches (`save-and-wording` S1's probe; `fence-editor2` S2; `fence-save-name` S1). Save wrote
  // `bind w = T::p::«AttributeUsage»;` for an end through an unnamed redefinition, which a terminal refuses
  // (`unexpected character`) and loses. A chain segment reads the FIRST member of its owner that goes by the name
  // (`childNamed`), so an unnamed redefinition that is that first member is written by its effective name (one
  // beside a named member, or a second unnamed one, that comes after it: `bind w = p.load` is the first), and the file
  // reopens with the same statement. An end that is not the first of its name is written as a note in the
  // statement's place; the file reads clean, to a model without the statement, which the load health reads as
  // another model than the one on screen.
  describe('an end no name reaches is not written as «…»', () => {
    const DEF = 'part def P { attribute load : ScalarValues::Real default = 1.0; part a { attribute load : ScalarValues::Real default = 1.0; } } ';
    const STATEMENTS: Array<[string, string, string]> = [
      ['bind', 'binding', 'attribute w : ScalarValues::Real; bind w = END;'],
      ['bind, the end first', 'binding', 'attribute w : ScalarValues::Real; bind END = w;'],
      ['connect', 'connection', 'part y; connect END to y;'],
      ['flow', 'flow', 'part y; flow from END to y;'],
    ];
    const LINKS = ['BindingConnectorAsUsage', 'ConnectionUsage', 'FlowUsage', 'Flow'];
    const links = (m: Model): ElementRecord[] => m.all().filter((e) => LINKS.includes(e.eClass));
    /** Where an element sits: its owner, its place among the owner's members and its name and value, which two members of one name do not share. */
    const place = (m: Model, id: string): string => {
      const e = m.require(id);
      const at = m.children(e.ownerId!).filter((c) => !isRelationship(c.eClass)).findIndex((c) => c.id === id);
      return `${m.qualifiedName(e.ownerId!)}#${at}:${e.declaredName ?? ''}=${String(e.attrs.value ?? '')}`;
    };
    const endPlaces = (m: Model): string[] =>
      links(m).flatMap((l) => [...(l.source ?? []), ...(l.target ?? [])].map((id) => place(m, id))).sort();
    // The first member of its name is read by the next load, whatever follows it.
    const READ: Array<[string, string, string]> = [
      ['an unnamed redefinition, then a named member', 'attribute :>> load = 50.0; attribute load : ScalarValues::Real;', 'p.load'],
      ['two unnamed redefinitions', 'attribute :>> load = 50.0; attribute :>> load = 60.0;', 'p.load'],
      ['a lone unnamed redefinition', 'attribute :>> load = 50.0;', 'p.load'],
      ['an unnamed head of the path, then a named one', 'part :>> a { attribute :>> load = 3.0; } part a;', 'p.a.load'],
      ['an unnamed head, another beside it', 'part :>> a { attribute :>> load = 3.0; } part :>> a { attribute :>> load = 4.0; }', 'p.a.load'],
    ];
    for (const [shape, members, end] of READ) {
      for (const [stmt, , body] of STATEMENTS) {
        it(`${stmt}: ${shape} is saved and read back as the same statement`, () => {
          const src = `package T { ${DEF}part p : P { ${members} } ${body.replace('END', end)} }`;
          const before = parseModel(src);
          const text = serializeModel(before.model);
          expect(text).not.toContain('«');
          expect(text).not.toContain('Not saved');
          const after = parseModel(text);
          expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
          expect(links(after.model)).toHaveLength(1);
          expect(endPlaces(after.model)).toEqual(endPlaces(before.model));
          // Opened and saved again, the file is the same file.
          expect(serializeModel(after.model)).toBe(text);
        });
      }
    }

    // An end that is the SECOND of two members of one name is no name's first: the page holds it (an edit made it the
    // end), no text names it.
    const UNREACHED: Array<[string, string, string]> = [
      ['the second of two unnamed redefinitions', 'attribute :>> load = 50.0; attribute :>> load = 60.0;', '60'],
      ['an unnamed redefinition after a named member', 'attribute load : ScalarValues::Real; attribute :>> load = 50.0;', '50'],
    ];
    for (const [shape, members, value] of UNREACHED) {
      for (const [stmt, word, body] of STATEMENTS) {
        it(`${stmt}: ${shape} is not saved, and says so`, () => {
          const src = `package T { ${DEF}part p : P { ${members} } ${body.replace('END', 'p.load')} }`;
          const before = parseModel(src);
          const link = links(before.model)[0]!;
          const m = before.model;
          const pId = m.all().find((e) => e.declaredName === 'p')!.id;
          const unnamed = m.children(pId).find((e) => e.declaredName === undefined && String(e.attrs.value) === value)!;
          // The end on `p` moves to the unnamed redefinition that comes after another member of its name.
          const key = m.get((link.source ?? [])[0] ?? '')?.ownerId === pId ? 'source' : 'target';
          m.update(link.id, { [key]: [unnamed.id] });
          const text = serializeModel(before.model);
          expect(text).not.toContain('«');
          expect(text).toMatch(new RegExp(`// Not saved: a ${word} whose end no name reaches \\(`));
          const after = parseModel(text);
          expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
          expect(links(before.model), 'the model on screen has the statement').toHaveLength(1);
          expect(links(after.model), 'the file does not').toHaveLength(0);
          // The page reads the file as another model than the one on screen, so a check says so.
          const measured = measureTextHealth(text, () => {});
          expect(measured.parseErrors).toBe(0);
          expect(measured.rewritten).not.toBe(text);
        });
      }
    }

    // The first-of-its-name rule is the chain resolver's, which serves a binding, connection, flow and interface only.
    // An allocation, succession, dependency or transition reopens its end through `resolveFullName` (the NAMED member
    // first, wherever it stands, then the first unnamed redefinition), so beside a named member, or after an unnamed one,
    // no name reaches the unnamed one: the note, never `allocate p.load to y;` that reopens on another feature.
    const NON_CHAIN: Array<[string, string, string]> = [
      ['allocate', 'allocation', 'part y; allocate END to y;'],
      ['allocate, the end last', 'allocation', 'part y; allocate y to END;'],
      ['succession', 'succession', 'part y; succession first END then y;'],
      ['dependency', 'dependency', 'part y; dependency from END to y;'],
    ];
    const TWO: Array<[string, string]> = [
      ['an unnamed redefinition, then a named member', 'attribute :>> load = 50.0; attribute load : ScalarValues::Real;'],
      ['the second of two unnamed redefinitions', 'attribute :>> load = 60.0; attribute :>> load = 50.0;'],
    ];
    for (const [shape, members] of TWO) {
      for (const [stmt, word, body] of NON_CHAIN) {
        it(`${stmt}: ${shape} is not saved, and says so (not a chain statement)`, () => {
          const src = `package T { ${DEF}part p : P { ${members} } ${body.replace('END', 'p.load')} }`;
          const m = parseModel(src).model;
          const link = m.all().find((e) => /^(Allocation|Succession|Dependency)/.test(e.eClass) && (e.source?.length || e.target?.length))!;
          const pId = m.all().find((e) => e.declaredName === 'p')!.id;
          const unnamed = m.children(pId).find((e) => e.declaredName === undefined && String(e.attrs.value) === '50')!;
          const key = body.includes('END to') || body.includes('first END') || body.includes('from END') ? 'source' : 'target';
          m.update(link.id, { [key]: [unnamed.id] });
          const text = serializeModel(m);
          expect(text).not.toContain('«');
          expect(text).not.toMatch(/p\.load/);
          expect(text).toMatch(new RegExp(`// Not saved: a ${word} whose end no name reaches \\(`));
        });
      }
    }
    it('transition: an unnamed redefinition beside another state of its name is not saved, and says so', () => {
      for (const [states, at] of [['state :>> s1; state s1;', 0], ['state :>> s1; state :>> s1;', 1]] as const) {
        const m = parseModel(`package T { state def S { state s1; state s2; } state m : S { ${states} state z; transition first s2 then z; } }`).model;
        const tr = m.all().find((e) => /Transition/.test(e.eClass))!;
        const mId = m.all().find((e) => e.declaredName === 'm')!.id;
        m.update(tr.id, { source: [m.children(mId).filter((c) => /State/.test(c.eClass) && c.declaredName === undefined)[at]!.id] });
        const text = serializeModel(m);
        expect(text).not.toContain('«');
        expect(text).not.toMatch(/first T::m\.s1|first m\.s1/);
        expect(text).toMatch(/\/\/ Not saved: a transition whose end no name reaches \(/);
      }
    });

    // `fence-text`: the rest of the residuals. (a) A NAMED end behind an earlier member of its name is written by the name
    // too and reopens on the earlier member (a chain reads the first member that goes by the name, an unnamed redefinition
    // of it included; any other statement reads the first one DECLARED by it): the note, never the name. (b) A lone unnamed
    // `:>> load` is what `p.load` names, for every statement.
    const NAMED_BEHIND: Array<[string, string, boolean]> = [
      // [shape, members, a chain statement only]
      ['a named member after an unnamed redefinition', 'attribute :>> load = 50.0; attribute load : ScalarValues::Real = 60.0;', true],
      ['a named member after a named one', 'attribute load : ScalarValues::Real = 50.0; attribute load : ScalarValues::Real = 60.0;', false],
      ['the third of three named members', 'attribute load : ScalarValues::Real = 50.0; attribute load : ScalarValues::Real = 70.0; attribute load : ScalarValues::Real = 60.0;', false],
    ];
    const retargeted = (members: string, body: string, value: string) => {
      const m = parseModel(`package T { ${DEF}part p : P { ${members} } ${body.replace('END', 'p.load')} }`).model;
      const link = m.all().find((e) => /^(Allocation|Succession|Dependency|BindingConnector|Connection|Flow)/.test(e.eClass) && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)!;
      const pId = m.all().find((e) => e.declaredName === 'p')!.id;
      const target = m.children(pId).find((e) => !isRelationship(e.eClass) && String(e.attrs.value) === value)!;
      const key = body.includes('END to') || body.includes('first END') || body.includes('from END') || body.includes('END =') ? 'source' : 'target';
      m.update(link.id, { [key]: [target.id] });
      return { m, link, key, target };
    };
    for (const [shape, members, chainOnly] of NAMED_BEHIND) {
      for (const [stmt, word, body] of [...STATEMENTS, ...(chainOnly ? [] : NON_CHAIN)]) {
        it(`${stmt}: ${shape} is not saved, and says so`, () => {
          const { m } = retargeted(members, body, '60');
          const text = serializeModel(m);
          expect(text).not.toContain('«');
          expect(text).not.toMatch(/p\.load/);
          expect(text).toMatch(new RegExp(`// Not saved: a ${word} whose end no name reaches \\(.*Rename the earlier member of its name`));
          const after = parseModel(text);
          expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
          expect(after.model.all().filter((e) => /^(Allocation|Succession|Dependency|BindingConnector|Connection|Flow)/.test(e.eClass) && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)).toHaveLength(0);
          // The page reads the file as another model than the one on screen, so a check says so.
          expect(measureTextHealth(text, () => {}).rewritten).not.toBe(text);
        });
      }
    }
    // The head of an end is read lexically (the first member DECLARED by the name) in every statement, so a named end that is
    // the second of its name in the statement's own scope is not reached by the bare name either.
    const HEAD_BEHIND: Array<[string, string, RegExp, 'source' | 'target', string, string, number]> = [
      // [shape, source, link, end, owner, name, ordinal]
      ['bind', 'package T { attribute v : ScalarValues::Real = 1.0; attribute v : ScalarValues::Real = 2.0; attribute w : ScalarValues::Real; bind w = v; }', /^Binding/, 'target', 'T', 'v', 1],
      ['allocate', 'package T { part c; part c; part y; allocate y to c; }', /^Allocation/, 'target', 'T', 'c', 1],
      ['connect', 'package T { part c; part c; part y; connect y to c; }', /^(Connection|Connector)/, 'target', 'T', 'c', 1],
      ['dependency', 'package T { part c; part c; part y; dependency from y to c; }', /^Dependency/, 'target', 'T', 'c', 1],
      ['flow', 'package T { part c; part c; part y; flow from y to c; }', /^Flow/, 'target', 'T', 'c', 1],
      ['bind in a usage', 'package T { part q { attribute v : ScalarValues::Real = 1.0; attribute v : ScalarValues::Real = 2.0; attribute w : ScalarValues::Real; bind w = v; } }', /^Binding/, 'target', 'T::q', 'v', 1],
      ['transition target', 'package T { state def S { state a; state b; state b; transition t first a then b; } }', /^Transition/, 'target', 'T::S', 'b', 1],
      ['transition source', 'package T { state def S { state a; state a; state b; transition t first a then b; } }', /^Transition/, 'source', 'T::S', 'a', 1],
      ['succession', 'package T { action def A { action a; action b; action b; first a then b; } }', /^Succession/, 'target', 'T::A', 'b', 1],
    ];
    for (const [shape, src, linkRe, key, owner, name, ordinal] of HEAD_BEHIND) {
      it(`${shape}: an end that is the second member of its name is not saved by the bare name, and says so`, () => {
        const m = parseModel(src).model;
        const link = m.all().find((e) => linkRe.test(e.eClass) && !e.attrs.implicit && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)!;
        const want = m.all().filter((e) => e.declaredName === name && m.qualifiedName(e.ownerId!) === owner)[ordinal]!;
        m.update(link.id, { [key]: [want.id] });
        const text = serializeModel(m);
        expect(text).toMatch(/\/\/ Not saved: a .* whose end no name reaches \(.*Rename the earlier member of its name/);
        const after = parseModel(text);
        expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
        expect(after.model.all().filter((e) => linkRe.test(e.eClass) && !e.attrs.implicit && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)).toHaveLength(0);
      });
    }
    // `fence-order`: the earlier-member case for the statements that passed no `reads`. A requirement relationship (satisfy, verify,
    // refine, trace, derive) reopens its ends through `resolveFullName`, and an inline specialization (`: T`, `:> q.v`, `:>> v`,
    // `::> q.v`) its target by the same rule, so an end that is the second member of its name reopens on the first: the note
    // (a declaration's, above it, with the declaration and its body kept), never the bare name. The first member is written as ever.
    const REQ_FORMS: Array<[string, string, (n: number) => string, 'source' | 'target', string]> = [
      // [keyword, word, source with n members of the name, the end, the name]
      ...(['satisfy R by d1', 'verify R by d1', 'refine R by d1', 'trace R to d1', 'derive R from d1'] as const).flatMap((stmt): Array<[string, string, (n: number) => string, 'source' | 'target', string]> => [
        [stmt.split(' ')[0]!, 'by', (n) => `package T { requirement def R; part def D; ${'part d1 : D; '.repeat(n)}${stmt}; }`, 'source', 'd1'],
        [stmt.split(' ')[0]!, 'req', (n) => `package T { ${'requirement def R; '.repeat(n)}part def D; part d1 : D; ${stmt}; }`, 'target', 'R'],
      ]),
    ];
    for (const [kw, end, mk, side, name] of REQ_FORMS) {
      it(`${kw}: the ${end} end that is the second member of its name is not saved, and says so; the first is`, () => {
        const eClass = kw[0]!.toUpperCase() + kw.slice(1);
        const find = (m: Model) => m.all().find((e) => e.eClass === eClass)!;
        for (const k of [0, 1]) {
          const m = parseModel(mk(2)).model;
          const members = m.all().filter((e) => e.declaredName === name && e.attrs.isLibrary !== true);
          m.update(find(m).id, { [side]: [members[k]!.id] });
          const text = serializeModel(m);
          const after = parseModel(text);
          expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
          if (k === 0) {
            expect(text).not.toContain('Not saved');
            const ends = after.model.all().filter((e) => e.declaredName === name && e.attrs.isLibrary !== true);
            expect(ends.map((e) => e.id).indexOf(find(after.model)[side]![0]!), 'the statement reopens on the first member').toBe(0);
          } else {
            expect(text).toMatch(new RegExp(`// Not saved: a ${kw} whose end no name reaches \\(.*Rename the earlier member of its name`));
            expect(after.model.all().filter((e) => e.eClass === eClass), 'the file has no such statement').toHaveLength(0);
            expect(measureTextHealth(text, () => {}).rewritten).not.toBe(text);
          }
        }
      });
    }

    const INLINE: Array<[string, string, string, (n: number) => string, string]> = [
      // [shape, link, word, source, name]
      ['a typing', 'FeatureTyping', 'typing', (n) => `package T { ${'part def D; '.repeat(n)}part x : D { attribute k = 1; } }`, 'D'],
      ['a specialization of a definition', 'Subclassification', 'specialization', (n) => `package T { ${'part def D; '.repeat(n)}part def S :> D { attribute k = 1; } }`, 'D'],
      ['a subsetting by a path', 'Subsetting', 'specialization', (n) => `package T { part q { ${'attribute v : ScalarValues::Real; '.repeat(n)}} attribute w :> q.v { attribute k = 1; } }`, 'v'],
      ['a reference subsetting by a path', 'ReferenceSubsetting', 'specialization', (n) => `package T { part q { ${'part v; '.repeat(n)}} part r ::> q.v { attribute k = 1; } }`, 'v'],
      ['a redefinition by a path', 'Redefinition', 'redefinition', (n) => `package T { part def Q { ${'attribute v : ScalarValues::Real; '.repeat(n)}} part q : Q { attribute :>> v = 5.0; attribute k = 1; } }`, 'v'],
    ];
    for (const [shape, eClass, word, mk, name] of INLINE) {
      it(`${shape} whose target is the second member of its name is left out of the declaration, with a note above it`, () => {
        for (const k of [0, 1]) {
          const m = parseModel(mk(2)).model;
          const rel = m.all().find((e) => e.eClass === eClass && e.attrs.isLibrary !== true && (e.target ?? []).every((t) => m.get(t)?.attrs.isLibrary !== true) && (e.target ?? []).length > 0)!;
          const members = m.all().filter((e) => e.declaredName === name && e.attrs.isLibrary !== true && (eClass !== 'Redefinition' || e.eClass === 'AttributeUsage'));
          m.update(rel.id, { target: [members[k]!.id] });
          const text = serializeModel(m);
          const after = parseModel(text);
          expect(after.diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
          const again = after.model.all().find((e) => e.eClass === eClass && e.attrs.isLibrary !== true && (e.target ?? []).length > 0 && (e.target ?? []).every((t) => after.model.get(t)?.attrs.isLibrary !== true));
          // The declaration and its body are kept either way.
          expect(after.model.all().some((e) => e.declaredName === 'k')).toBe(true);
          if (k === 0) {
            expect(text).not.toContain('Not saved');
            expect(again).toBeDefined();
          } else {
            expect(text).toMatch(new RegExp(`// Not saved: a ${word} whose end no name reaches \\(.*Rename the earlier member of its name`));
            expect(again, 'the file has no such specialization').toBeUndefined();
            expect(measureTextHealth(text, () => {}).rewritten).not.toBe(text);
          }
        }
      });
    }

    it('a member whose short name is the end\'s name is an earlier member of it too', () => {
      const m = parseModel('package T { part <c> comp1; part c; part y; allocate y to c; }').model;
      const link = m.all().find((e) => e.eClass === 'Allocation')!;
      m.update(link.id, { target: [m.all().find((e) => e.declaredName === 'c')!.id] });
      expect(serializeModel(m)).toMatch(/\/\/ Not saved: a allocation whose end no name reaches/);
    });
    it('an implicit copy a chain made is no earlier member of a name: the member added beside it is written by its name', () => {
      const m = parseModel('package T { part def P { attribute load : ScalarValues::Real default = 1.0; } part p : P; attribute w : ScalarValues::Real; bind w = p.load; part y; }').model;
      const p = m.all().find((e) => e.declaredName === 'p' && e.eClass === 'PartUsage')!;
      expect(m.children(p.id).some((c) => c.attrs.implicit === true && c.declaredName === 'load')).toBe(true);
      const added = m.create('AttributeUsage', { ownerId: p.id, declaredName: 'load', attrs: { value: 60 } });
      m.create('Allocation', { ownerId: m.all().find((e) => e.declaredName === 'T')!.id, source: [m.all().find((e) => e.declaredName === 'y')!.id], target: [added.id] });
      const text = serializeModel(m);
      expect(text).not.toContain('Not saved');
      expect(text).toContain('allocate y to p.load;');
    });
    it('writes a named end behind an unnamed redefinition by its name for a statement that is not a chain', () => {
      for (const [stmt, , body] of NON_CHAIN) {
        const { m, target } = retargeted('attribute :>> load = 50.0; attribute load : ScalarValues::Real = 60.0;', body, '60');
        const text = serializeModel(m);
        expect(text, stmt).not.toContain('Not saved');
        const after = parseModel(text).model;
        const link = after.all().find((e) => /^(Allocation|Succession|Dependency)/.test(e.eClass) && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)!;
        const ends = [...(link.source ?? []), ...(link.target ?? [])].map((id) => place(after, id));
        expect(ends, stmt).toContain(place(m, target.id));
      }
    });
    // A lone unnamed `:>> load` is what `p.load` names in a statement that is not a chain too, and stays as it is written
    // (`text.save-end-names.test.ts` pins every shape; the second of a name keeps the note).
    for (const [stmt, , body] of NON_CHAIN) {
      it(`${stmt}: a lone unnamed redefinition is saved by the name it goes by (not a chain statement)`, () => {
        const { m, target } = retargeted('attribute :>> load = 50.0;', body, '50');
        const text = serializeModel(m);
        expect(text).not.toContain('«');
        expect(text).not.toContain('Not saved');
        expect(text).toContain('attribute :>> load = 50.0;');
        expect(parseModel(text).diagnostics.filter((d) => d.severity === 'error'), text).toEqual([]);
        const after = parseModel(text).model;
        const link = after.all().find((e) => /^(Allocation|Succession|Dependency)/.test(e.eClass) && ((e.source?.length ?? 0) + (e.target?.length ?? 0)) > 0)!;
        expect([...(link.source ?? []), ...(link.target ?? [])].map((id) => place(after, id)), stmt).toContain(place(m, target.id));
      });
    }

    it('writes an end one name reaches as it did, and a statement with an anonymous relationship end as before', () => {
      const { text } = saved(`package T {
        part def P { attribute load : ScalarValues::Real default = 1.0; }
        part p : P { attribute :>> load = 50.0; }
        attribute w : ScalarValues::Real; bind w = p.load;
      }`);
      expect(text).toContain('bind w = p.load;');
      expect(text).not.toContain('Not saved');
    });
  });

  it('leaves a fully named cross-package reference as it was (A::s::inner, not A::s.inner)', () => {
    const { text } = saved(`package A { part def Pt { part sub; } part s : Pt { part inner { part deep; } } }
    package B { part u :> A::s::inner::deep; part def Z { part m : A::s::inner; } }`);
    expect(text).toContain('part u :> A::s::inner::deep;');
    expect(text).toContain('part m : A::s::inner;');
  });
});

describe('a block comment between a declaration header and its body', () => {
  it('survives parse -> serialize -> parse with the body kept', () => {
    const { model } = parseModel('package P { part def Ctl { state def M /* c */ { state a; state b; transition t first a accept go then b; } } }');
    const names = (m: Model) => m.all().map((el) => el.declaredName).filter((n) => n).sort();
    expect(names(model)).toEqual(expect.arrayContaining(['M', 'a', 'b', 't']));
    const again = parseModel(serializeModel(model));
    expect(again.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(names(again.model)).toEqual(names(model));
  });
});

describe('cross subsetting (`crosses` / `=>`, SysML v2 §7.13.2)', () => {
  const SRC = `package P {
    part def Hub { ref part connectedDevices [1..*] : Device; }
    part def Device { ref part connectingHub [0..1] : Hub; }
    connection def DC {
      end [0..1] part hub : Hub crosses device.connectingHub;
      end part device : Device => hub.connectedDevices;
    }
    part h : Hub; part d : Device;
    connection c : DC {
      end part hub :>> DC::hub => d.connectingHub;
      end part device :>> DC::device crosses h.connectedDevices;
    }
  }`;
  const crossRels = (m: Model) => m.all().filter((r) => r.eClass === 'CrossSubsetting');

  it('reads both spellings as a CrossSubsetting, not a Subsetting, and writes the spelling that was read', () => {
    const { model, diagnostics } = parseModel(SRC);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(crossRels(model).length).toBe(4);
    const text = serializeModel(model);
    expect(text).toContain('end [0..1] part hub : Hub crosses device.connectingHub;');
    expect(text).toContain('end part device : Device => hub.connectedDevices;');
    expect(text).toContain('=> d.connectingHub');
    expect(text).toContain('crosses h.connectedDevices');
    const again = parseModel(text);
    expect(crossRels(again.model).length).toBe(4);
    expect(serializeModel(again.model)).toBe(text);
  });

  it('keeps a plain `:>` a Subsetting and does not turn it into a cross subsetting', () => {
    const { model } = parseModel('package P { part def A { part x; } part a : A; part b :> a.x; }');
    expect(crossRels(model)).toEqual([]);
    expect(serializeModel(model)).toContain('part b :> a.x;');
  });

  it('warns once on a cross subsetting written on a feature that is not an end, and still keeps it', () => {
    const { model, diagnostics } = parseModel('package P { part def A { part x; } part a : A; part b crosses a.x; }');
    expect(diagnostics.filter((d) => d.code === 'mapper/cross-subsetting-non-end').length).toBe(1);
    expect(crossRels(model).length).toBe(1);
    expect(serializeModel(model)).toContain('part b crosses a.x;');
  });

  it('is silent on an end', () => {
    const { diagnostics } = parseModel(SRC);
    expect(diagnostics.filter((d) => d.code === 'mapper/cross-subsetting-non-end')).toEqual([]);
  });

  it('writes a cross subsetting owned elsewhere than by its end inline on the end, and it round-trips', () => {
    const { model } = parseModel(SRC);
    const hub = model.all().find((e) => e.declaredName === 'hub' && model.get(e.ownerId ?? '')?.declaredName === 'DC')!;
    const rel = crossRels(model).find((r) => r.source?.[0] === hub.id)!;
    // Move the relationship's ownership to the package: it is no longer a child of its source.
    const pkg = model.all().find((e) => e.eClass === 'Package')!;
    model.reparent(rel.id, pkg.id);
    const text = serializeModel(model);
    expect(text).toContain('end [0..1] part hub : Hub crosses device.connectingHub;');
    const again = parseModel(text);
    expect(crossRels(again.model).length).toBe(4);
    expect(serializeModel(again.model)).toBe(serializeModel(parseModel(SRC).model));
  });
});

describe('owned cross feature of an end (SysML v2 §8.4.9.1)', () => {
  const SRC = `package P {
    item def T1; item def T2; item def A;
    connection def B2 {
      end e1_cross [1..4] nonunique ordered ref e1 : T1;
      end e2_cross [0..1] ref e2 : T2;
    }
    connection def Ternary {
      end a_cross[1] ref a[1] : A;
      end b_cross ref b : A;
    }
  }`;
  it('reads the end e1 owning the cross feature e1_cross, and writes the same form back', () => {
    const { model, diagnostics } = parseModel(SRC);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const e1 = model.all().find((e) => e.declaredName === 'e1')!;
    expect(e1.attrs.isEnd).toBe(true);
    const cross = model.children(e1.id).find((c) => c.declaredName === 'e1_cross')!;
    expect(cross.attrs.multiplicity).toBe('1..4');
    expect(cross.attrs.modifiers).toEqual(['nonunique', 'ordered']);
    expect(model.all().some((e) => e.declaredName === 'e1_cross' && e.attrs.isEnd === true)).toBe(false);
    const text = serializeModel(model);
    expect(text).toContain('end e1_cross [1..4] nonunique ordered ref e1 : T1;');
    expect(text).toContain('end e2_cross [0..1] ref e2 : T2;');
    expect(text).toContain('end b_cross ref b : A;');
    expect(serializeModel(parseModel(text).model)).toBe(text);
  });
  it('keeps an end and a ref written with a terminator as two members', () => {
    const { model } = parseModel('package P { item def T; connection def C { end x [1]; ref r : T; end y : T; } }');
    const x = model.all().find((e) => e.declaredName === 'x')!;
    expect(model.children(x.id)).toEqual([]);
    expect(x.attrs.isEnd).toBe(true);
    expect(model.all().find((e) => e.declaredName === 'r')!.attrs.isEnd).toBeUndefined();
  });
  it('reads a keyword-less directed feature as a ReferenceUsage and writes it back unchanged (SysML v2 8.2.2.6)', () => {
    const src = 'package P { item def T; port def Pd { in a : T; out b : T; } action def A { in x : T; out y : T; } port q : Pd; }';
    const { model } = parseModel(src);
    const byName = (n: string) => model.all().find((e) => e.declaredName === n)!;
    for (const n of ['a', 'b', 'x', 'y']) expect(byName(n).eClass).toBe('ReferenceUsage');
    expect(byName('a').attrs.direction).toBe('in');
    expect(byName('q').eClass).toBe('PortUsage');
    const text = serializeModel(model);
    expect(text).toContain('in a : T;');
    expect(text).toContain('out y : T;');
    expect(text).not.toMatch(/\bport (in|out) /);
    expect(serializeModel(parseModel(text).model)).toBe(text);
  });
});

describe('names with a space in them, and a satisfy with no `by`, survive the save (2026-12-24)', () => {
  it.each([
    ["a send of a new 'Start Signal'", "item def 'Start Signal'; state def M { state a; state b; transition t first a do send new 'Start Signal'() to c then b; }", "send new 'Start Signal'()"],
    ["an action sent a new 'Start Signal'", "item def 'Start Signal'; action def A { send new 'Start Signal'() to c; }", "send new 'Start Signal'()"],
    ["a reference to an action in 'My Package'", "package 'My Package' { action act; state def M { entry 'My Package'::act; state a; } }", "entry P::'My Package'::act;"],
    ["an accept of a 'Start Signal' in the short form", "item def 'Start Signal'; state def M { entry; then a; state a; accept 'Start Signal' then b; state b; }", "accept 'Start Signal' then b;"],
    ['a concern declared where it is framed', 'concern def C; viewpoint v { frame concern c1 : C { doc /* noise */ } } requirement q { frame concern c2; concern c3; }', 'frame concern c2;'],
    ['a satisfier by its part, beside a connection that names the same port', 'part def E { port p; } part a : E; part b : E; connect a.p to b.p; requirement r; satisfy r by a.p; allocate a.p to b.p;', 'satisfy r by a.p;'],
    ['a satisfy that names no `by`', 'requirement r; part p { satisfy r; }', 'satisfy r;'],
  ])('%s', (_what, body, written) => {
    const { model, diagnostics } = parseModel(`package P { ${body} }`);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const saved = serializeModel(model);
    expect(saved).toContain(written);
    const again = parseModel(saved);
    expect(again.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(serializeModel(again.model)).toBe(saved);
  });
});
