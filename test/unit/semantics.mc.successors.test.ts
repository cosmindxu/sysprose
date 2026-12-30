/**
 * The successor relation `exploreMachine` computes, retained instead of
 * discarded (plan `docs/06-model-checking-implementation-plan.md` §3.P).
 *
 * WHAT THE RETAINING COMMIT ADDED WAS DATA, AND THE TRAP LIST NOW READS IT. Six
 * fields on `ExploreResult` — the relation, the two per-configuration arrays,
 * the open frontier flag and the two dwell sets — every one of them a value the
 * walk already had in hand and threw away; at first no diagnostic, no verdict,
 * no report row read them, and the gate for that commit was the last half of
 * this file: what `reach` publishes on the six shipped examples is deep-equal to
 * what it published before, and the relation retained is the one reachability
 * was computed from. The component census and then the trap list (plan §3.2a)
 * each re-recorded the table by exactly the named movements in
 * {@link MOVED_BY_THE_CENSUS}, and the shipped rows are otherwise unmoved.
 *
 * THE ONE LINE THE FEATURE'S HONESTY TURNS ON is where the edge is recorded.
 * An edge is written down at BOTH sites — at the revisit prune and at the
 * admission point — and the relation is their union. The prune is the half that
 * keeps the cycle-closing edges; recording ONLY at the admission point keeps the
 * BFS spanning tree, which has `nodes - 1` edges and is acyclic by construction
 * on every machine in this repository — so a later component pass over it would
 * name a bottom component on `examples/uav-isr.sysml` that does not exist. That regression has a named
 * test here rather than a comment in the source, and so does the second one:
 * `openFrontier` is `!exhaustive`, never `boundHit !== 'none'`, because the
 * unsupported-construct early return sets `exhaustive: false` with no bound.
 *
 * THE FIXTURES THIS FILE DRIVES, and why two of them are not files.
 * `latch.sysml`, `trapguard.sysml` and its three variants arrive with this
 * commit as corpus models. The two timed machines do NOT: `accept after(n)` is
 * a parse error, so a dwell transition arrives through the API or not at all,
 * and that parse fact is asserted here so it cannot rot back in as an
 * assumption.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Model, ModelFactory, type ElementId } from '@core/index';
import { loadModelText } from '@text/load';
import {
  exploreMachine,
  machineAlphabet,
  machineHolding,
  machinesHolding,
  reachReport,
  stateMachinesIn,
  type ExploreResult,
} from '../../src/semantics/mc/explore';
import {
  afterDuration,
  directStates,
  hashConfig,
  hierarchyPath,
  initialConfig,
  initialState,
  initialStateOf,
  initialSubstate,
  isCompletion,
  isRegionNode,
  leafOf,
  machineRegion,
  regionDescendants,
  regionTransitions,
  resumesHistory,
  seedStore,
  stepCandidates,
  stepConfig,
  STEP_EDGE_KINDS,
  type MachineConfig,
  type StepInput,
} from '../../src/semantics/mc/config';
import { payloadOf } from '../../src/semantics/connectors';
import { walkIsExact } from '../../src/semantics/mc/publishable';
import { atomHolds, readAtom } from '../../src/semantics/mc/atoms';
import { SEMANTIC_PROFILE } from '../../src/semantics/mc/profile';
// Every export, for the guard that reads the API's sentences against the
// corpus alphabet — enumerated rather than listed, so a sentence added later
// is read too.
import * as API from '../../src/api/index';

const root = (p: string) => resolve(process.cwd(), p);
const read = (p: string) => readFileSync(root(p), 'utf8');

/** One machine of one file, walked. */
interface Walked {
  file: string;
  name: string;
  model: Model;
  machineId: ElementId;
  walk: ExploreResult;
}

/** The leaf name of a node number, for an edge a person can read. */
function edgeNames(model: Model, walk: ExploreResult): string[] {
  const at = (i: number) => {
    const leaf = walk.configLeaves[i];
    return leaf === null || leaf === undefined ? '<none>' : (model.get(leaf)?.declaredName ?? '?');
  };
  return walk.successors.flatMap((targets, from) => targets.map((to) => `${at(from)} -> ${at(to)}`));
}

/**
 * Every `.sysml` file in the tree, textually pre-filtered to the ones that could
 * carry a machine.
 *
 * A directory walk rather than a hand-kept list, because half the assertions
 * below are of the form *"and this is `0` on every machine in the tree"* — a
 * sentence a list quietly stops being true of. The pre-filter is a strict
 * superset: a state machine is an element owning a `TransitionUsage` or a
 * `Succession`, and neither is writable without one of these two words.
 *
 * The coverage matrix's `cov-*.sysml` probes are not the tree either: each is a
 * model wrong on purpose, to see what a command says about it, and several are
 * refused by the walk by design.
 *
 * Build and test outputs are not the tree: a model copied next to a build to
 * preview it (`dist/model/`, as the README's tutorial recipe does) would
 * otherwise count as a source.
 */
const NOT_SOURCES = new Set(['node_modules', 'dist', 'release', 'test-results', 'playwright-report']);
function sysmlFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(root(dir), { withFileTypes: true })) {
    if (NOT_SOURCES.has(entry.name) || entry.name.startsWith('.')) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) sysmlFiles(p, out);
    else if (entry.name.endsWith('.sysml') && !/^cov-/.test(entry.name) && /\btransition\b|\bfirst\b/.test(read(p))) out.push(p);
  }
  return out;
}

/**
 * A SECOND DRIVER for the two per-configuration arrays.
 *
 * The point of checking `configStates` against anything is that two independent
 * walks agree about which configuration got which node number; a test that read
 * the arrays off the same call it is checking would be comparing a function with
 * itself. So this is the breadth-first walk written out again — same inputs,
 * same innermost-level rule, same hash — returning the configurations themselves
 * in discovery order. It runs without bounds, which is why it is only ever
 * pointed at fixtures of a handful of configurations.
 */
function bfsConfigs(model: Model, machineId: ElementId): MachineConfig[] {
  const inputs: StepInput[] = [
    { kind: 'completion' },
    ...machineAlphabet(model, machineId).map((trigger): StepInput => ({ kind: 'trigger', trigger })),
  ];
  const seeded = new Map<string, unknown>();
  const machineEl = model.get(machineId);
  if (machineEl) seedStore(model, machineEl, seeded);
  const opening = initialConfig(model, machineId, { store: seeded });
  const history = resumesHistory(model, machineId);
  const seen = new Set<string>([hashConfig(opening.config, history)]);
  const order: MachineConfig[] = [opening.config];
  const queue: MachineConfig[] = [opening.config];
  while (queue.length > 0) {
    const here = queue.shift()!;
    for (const input of inputs) {
      const { enabled } = stepCandidates(model, here, input, true);
      if (enabled.length === 0) continue;
      const innermost = enabled[0].level;
      for (const choice of enabled) {
        if (choice.level !== innermost) continue;
        const next = stepConfig(model, here, choice);
        const key = hashConfig(next.config, history);
        if (seen.has(key)) continue;
        seen.add(key);
        order.push(next.config);
        queue.push(next.config);
      }
    }
  }
  return order;
}

/* ═════════════════════ the relation, on the shipped machines ═════════════════ */

describe('the relation `exploreMachine` retained is the one it walked', () => {
  const files = [
    'examples/uav-isr.sysml',
    'examples/vehicle.sysml',
    'examples/views-tour.sysml',
  ];
  const walks = new Map<string, Walked>();

  beforeAll(async () => {
    for (const file of files) {
      const loaded = await loadModelText(read(file), { fileName: file });
      const model = loaded.model!;
      const [machine] = stateMachinesIn(model);
      walks.set(file, {
        file,
        name: machine.declaredName ?? '?',
        model,
        machineId: machine.id,
        walk: exploreMachine(model, machine.id),
      });
    }
  }, 120_000);

  it('is the 5-edge relation over 4 configurations on `FlightModes`', () => {
    const { model, walk } = walks.get('examples/uav-isr.sysml')!;
    expect(walk.configs).toBe(4);
    expect(walk.successors).toHaveLength(4);
    expect(edgeNames(model, walk).sort()).toEqual([
      'autonomous -> failsafe',
      'autonomous -> manual',
      'failsafe -> standby',
      'manual -> autonomous',
      'standby -> manual',
    ]);
  });

  it('records the edge at the REVISIT PRUNE as well as at the admission point, so the two cycle-closing edges survive — recording ONLY at the admission point would leave the 3-edge BFS spanning tree', () => {
    const { model, walk } = walks.get('examples/uav-isr.sysml')!;
    const edges = edgeNames(model, walk);
    // The named regression, in the shape it would take: a spanning tree over 4
    // nodes has 3 edges, one per node but the root, and every one of them points
    // at a configuration discovered by that very step. The two edges below are
    // precisely the ones a spanning tree drops, and Tarjan over what was left
    // would name `{failsafe}` a bottom component of a machine that leaves it.
    expect(edges).toContain('autonomous -> manual');
    expect(edges).toContain('failsafe -> standby');
    expect(edges.length, 'the relation collapsed to its BFS spanning tree').toBe(5);
    expect(edges.length).not.toBe(walk.configs - 1);
    // AND THE OTHER HALF, so neither push site can be dropped unnoticed: the
    // relation is the UNION of the two, the admission point supplying the three
    // tree edges below and the prune the two above. Recording at only ONE site
    // is the regression, whichever site it is.
    expect(edges).toContain('standby -> manual');
    expect(edges).toContain('manual -> autonomous');
    expect(edges).toContain('autonomous -> failsafe');
  });

  it('is 3 configurations / 4 edges on `examples/vehicle.sysml` and 2 / 2 on `views-tour`', () => {
    const vehicle = walks.get('examples/vehicle.sysml')!;
    expect(vehicle.walk.configs).toBe(3);
    expect(vehicle.walk.successors.flat()).toHaveLength(4);
    expect(edgeNames(vehicle.model, vehicle.walk).sort()).toEqual([
      'idling -> moving',
      'idling -> off',
      'moving -> idling',
      'off -> idling',
    ]);
    const tour = walks.get('examples/views-tour.sysml')!;
    expect(tour.walk.configs).toBe(2);
    expect(edgeNames(tour.model, tour.walk).sort()).toEqual([
      'flying -> standby',
      'standby -> flying',
    ]);
  });

  it('names no node a bound refused, and says so through `openFrontier`', () => {
    const { model, machineId } = walks.get('examples/uav-isr.sysml')!;
    const bounded = exploreMachine(model, machineId, { maxConfigs: 2 });
    expect(bounded.boundHit).toBe('configs');
    expect(bounded.configs).toBe(2);
    expect(bounded.successors).toHaveLength(bounded.configs);
    // THE INVARIANT A BOUND COULD BREAK: a target dropped at a bound is not a
    // node, so nothing in the relation may name it.
    expect(bounded.successors.flat().every((i) => i < bounded.configs)).toBe(true);
    expect(bounded.openFrontier).toBe(true);
    expect(bounded.openFrontier).toBe(!bounded.exhaustive);
  });
});

/* ═══════════════════ the open frontier, and the wrong spelling ═══════════════ */

describe('`openFrontier` is the negation of `exhaustive`, not a test on `boundHit`', () => {
  const DANGLE = 'test/fixtures/agent-authoring/L3-unresolved-transition-end/input.sysml';
  let walk: ExploreResult;

  beforeAll(async () => {
    const loaded = await loadModelText(read(DANGLE), { fileName: DANGLE });
    const model = loaded.model!;
    const [machine] = stateMachinesIn(model);
    walk = exploreMachine(model, machine.id);
  }, 120_000);

  it('reads `true` on the unsupported-construct walk, which explored nothing and named no bound', () => {
    expect(walk.configs).toBe(0);
    expect(walk.exhaustive).toBe(false);
    expect(walk.boundHit).toBe('none');
    expect(walk.successors).toEqual([]);
    // THE ASSERTION. The wrong spelling is `openFrontier === (boundHit !==
    // 'none')`, which reads `false` here and would let a later pass publish an
    // absence over an EMPTY relation on the one machine class this engine
    // refuses to walk.
    expect(walk.openFrontier).toBe(!walk.exhaustive);
    expect(walk.openFrontier).toBe(true);
    expect(walk.openFrontier).not.toBe(walk.boundHit !== 'none');
  });
});

/* ═══════════════════════ the published surface, pinned ══════════════════════ */

/**
 * What `reach` publishes on each shipped example, entire.
 *
 * MEASURED, NOT REMEMBERED: captured off `sysprose reach --json` and pasted
 * here with the ids dropped. It was written for the commit that retained the
 * successor relation, whose promise was that not one published row moved, and
 * it was put in this file rather than in a golden so that the commit which DOES
 * move a published sentence has to move it here, in sight of the reason.
 *
 * THAT COMMIT IS THE COMPONENT ONE, AND EXACTLY THREE THINGS MOVED WITH IT, each
 * named in {@link MOVED_BY_THE_CENSUS} and asserted there rather than left to be
 * read out of a diff:
 *
 *  1. every `qualification` gained the STORE CLAUSE, appended after the alphabet
 *     clause — a disclosure of what `exhaustive under {…}` has always meant, and
 *     a re-record that moves every qualification string in every lane at once;
 *  2. every machine row gained `exactness`, the census the plan retires the
 *     features reading this gate on. It is a payload field and no report row
 *     prints it;
 *  3. every machine row gained `deadlocksWithheld` — the deadlock rows the
 *     per-configuration guard conjunct (register row A0) withheld, carried out
 *     beside the published ones rather than dropped. It is EMPTY on every
 *     machine below: no shipped example carries a guard, so nothing here was
 *     withheld and no published row moved.
 *
 * Nothing else in this table moved, and that is the whole gate for the census
 * going live: no finding, no verdict, no list and no count.
 *
 * THE TRAP COMMIT RE-RECORDED IT ONCE MORE, by exactly two fields and one total
 * — `traps`, `trapCensus` and `totals.traps` — and the differential's meaning
 * is that `traps` is `[]` on all three shipped machines: each is one component
 * holding its opening, exempted as the machine's core. The first claim gated on
 * the increasing side landed with no shipped row, count or finding moving.
 *
 * O1 `behaviour-sound` S4 (2026-10-15, review B's M1) RE-RECORDED ONE SENTENCE:
 * the reason on every `walked` row of the edge census, eleven of them below. It
 * said *so every configuration standing there offers it*, which stopped being
 * true when the walk began to obey run-to-completion — no trigger is offered
 * where a completion transition is due, so it is false at livelock-two's `ac`
 * and at v9's `admissionFails` — and it now says *so the walk tries it wherever
 * a configuration standing there is offered its input*. Both spellings are
 * quoted in {@link MOVED_BY_THE_CENSUS} (`walkedReason`), the case beside it
 * asserts the movement on every machine, and no other field, row, count or
 * finding moved with it.
 *
 * `behaviour-rest` S2 (2026-10-21, `docs/06` §8.13) RE-RECORDED ONE FIELD:
 * `transitions.enabledNeverFired`, the transitions enabled where a run reaches
 * and fired by none, which is `[]` on all three shipped machines — every one of
 * their transitions fires, as `fired` equal to `total` already said. No other
 * field, row, count or finding moved with it.
 */
const REACH_BEFORE: Record<string, unknown> = {
  "examples/contract-authoring-prompts.sysml": {
    "machines": [],
    "totals": {
      "machines": 0,
      "exhaustive": 0,
      "configs": 0,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 0,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": []
  },
  "examples/uav-isr-verification.sysml": {
    "machines": [],
    "totals": {
      "machines": 0,
      "exhaustive": 0,
      "configs": 0,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 0,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": []
  },
  "examples/uav-isr.sysml": {
    "machines": [
      {
        "machine": {
          "name": "FlightModes",
          "qualifiedName": "UAVSurveillanceSystem::FlightModes",
          "eClass": "StateDefinition"
        },
        "bounds": {
          "maxConfigs": 10000,
          "maxDepth": 200,
          "maxCompletion": 64,
          "alphabet": []
        },
        "configs": 4,
        "depth": 3,
        "exhaustive": true,
        "boundHit": "none",
        "qualification": "exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}",
        "states": {
          "total": 4,
          "reachable": [
            {
              "name": "standby",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::standby"
            },
            {
              "name": "manual",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::manual"
            },
            {
              "name": "autonomous",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
            },
            {
              "name": "failsafe",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::failsafe"
            }
          ],
          "unreachable": []
        },
        "transitions": {
          "total": 5,
          "fired": 5,
          "dead": [],
          "enabledNeverFired": []
        },
        "census": {
          "total": 5,
          "rows": [
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `UAVSurveillanceSystem::FlightModes::standby`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `UAVSurveillanceSystem::FlightModes::manual`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `UAVSurveillanceSystem::FlightModes::autonomous`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `UAVSurveillanceSystem::FlightModes::autonomous`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `UAVSurveillanceSystem::FlightModes::failsafe`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            }
          ],
          "counts": {
            "walked": 5,
            "opening": 0,
            "refused": 0,
            "off-stack": 0,
            "not-a-step": 0,
            "unaccounted": 0
          },
          "unaccounted": []
        },
        "exactness": {
          "acyclic": false,
          "openFrontier": false,
          "edges": 5,
          "timedTransitions": 0,
          "timedLabels": 0,
          "alphabet": 0,
          "undeterminedGuards": 0,
          "walkIsExact": true,
          "failedClause": null
        },
        "nondeterminism": [
          {
            "state": {
              "name": "autonomous",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
            },
            "event": "",
            "enabled": [
              {
                "name": "",
                "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
                "from": {
                  "name": "autonomous",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
                },
                "to": {
                  "name": "manual",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::manual"
                },
                "label": ""
              },
              {
                "name": "",
                "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
                "from": {
                  "name": "autonomous",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
                },
                "to": {
                  "name": "failsafe",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::failsafe"
                },
                "label": ""
              }
            ],
            "taken": {
              "name": "",
              "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
              "from": {
                "name": "autonomous",
                "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
              },
              "to": {
                "name": "manual",
                "qualifiedName": "UAVSurveillanceSystem::FlightModes::manual"
              },
              "label": ""
            },
            "notTaken": [
              {
                "name": "",
                "qualifiedName": "UAVSurveillanceSystem::FlightModes::«TransitionUsage»",
                "from": {
                  "name": "autonomous",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::autonomous"
                },
                "to": {
                  "name": "failsafe",
                  "qualifiedName": "UAVSurveillanceSystem::FlightModes::failsafe"
                },
                "label": ""
              }
            ]
          }
        ],
        "deadlocks": [],
        "deadlocksWithheld": [],
        "traps": [],
        "trapCensus": {
          "sccs": 1,
          "bottomSccs": 1,
          "trapsAfterExemptions": 0,
          "exemptedAsEnding": 0,
          "exemptedAsDeadlock": 0,
          "exemptedAsCore": 1,
          "refusedByGate": null,
          "sentence": "no component of this walk is inescapable beyond its endings — 0 ending, 0 deadlocked configuration(s) and 1 whole-graph component were exempted, exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}"
        },
        "unsupported": [],
        "undeterminedGuards": [],
        "suppressed": false
      }
    ],
    "totals": {
      "machines": 1,
      "exhaustive": 1,
      "configs": 4,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 1,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": [
      {
        "ruleId": "verification",
        "source": "verification",
        "severity": "warning",
        "message": "`UAVSurveillanceSystem::FlightModes::autonomous`: 2 transitions are enabled at once as completion transitions (no trigger) — the simulator takes `autonomous -> manual` (declaration order) and never `autonomous -> failsafe`.",
        "elementName": "UAVSurveillanceSystem::FlightModes::autonomous",
        "code": "verification/nondeterministic-choice",
        "hint": "Declaration order is not a semantics: give the transitions guards that cannot both hold, or different triggers. Until then one of them is unreachable in simulation while the model admits both."
      }
    ]
  },
  "examples/uav-power-budget.sysml": {
    "machines": [],
    "totals": {
      "machines": 0,
      "exhaustive": 0,
      "configs": 0,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 0,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": []
  },
  "examples/vehicle.sysml": {
    "machines": [
      {
        "machine": {
          "name": "VehicleStates",
          "qualifiedName": "VehicleModel::VehicleStates",
          "eClass": "StateDefinition"
        },
        "bounds": {
          "maxConfigs": 10000,
          "maxDepth": 200,
          "maxCompletion": 64,
          "alphabet": []
        },
        "configs": 3,
        "depth": 2,
        "exhaustive": true,
        "boundHit": "none",
        "qualification": "exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}",
        "states": {
          "total": 3,
          "reachable": [
            {
              "name": "off",
              "qualifiedName": "VehicleModel::VehicleStates::off"
            },
            {
              "name": "idling",
              "qualifiedName": "VehicleModel::VehicleStates::idling"
            },
            {
              "name": "moving",
              "qualifiedName": "VehicleModel::VehicleStates::moving"
            }
          ],
          "unreachable": []
        },
        "transitions": {
          "total": 4,
          "fired": 4,
          "dead": [],
          "enabledNeverFired": []
        },
        "census": {
          "total": 4,
          "rows": [
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `VehicleModel::VehicleStates::off`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `VehicleModel::VehicleStates::idling`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `VehicleModel::VehicleStates::moving`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `VehicleModel::VehicleStates::idling`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            }
          ],
          "counts": {
            "walked": 4,
            "opening": 0,
            "refused": 0,
            "off-stack": 0,
            "not-a-step": 0,
            "unaccounted": 0
          },
          "unaccounted": []
        },
        "exactness": {
          "acyclic": false,
          "openFrontier": false,
          "edges": 4,
          "timedTransitions": 0,
          "timedLabels": 0,
          "alphabet": 0,
          "undeterminedGuards": 0,
          "walkIsExact": true,
          "failedClause": null
        },
        "nondeterminism": [
          {
            "state": {
              "name": "idling",
              "qualifiedName": "VehicleModel::VehicleStates::idling"
            },
            "event": "",
            "enabled": [
              {
                "name": "",
                "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
                "from": {
                  "name": "idling",
                  "qualifiedName": "VehicleModel::VehicleStates::idling"
                },
                "to": {
                  "name": "moving",
                  "qualifiedName": "VehicleModel::VehicleStates::moving"
                },
                "label": ""
              },
              {
                "name": "",
                "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
                "from": {
                  "name": "idling",
                  "qualifiedName": "VehicleModel::VehicleStates::idling"
                },
                "to": {
                  "name": "off",
                  "qualifiedName": "VehicleModel::VehicleStates::off"
                },
                "label": ""
              }
            ],
            "taken": {
              "name": "",
              "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
              "from": {
                "name": "idling",
                "qualifiedName": "VehicleModel::VehicleStates::idling"
              },
              "to": {
                "name": "moving",
                "qualifiedName": "VehicleModel::VehicleStates::moving"
              },
              "label": ""
            },
            "notTaken": [
              {
                "name": "",
                "qualifiedName": "VehicleModel::VehicleStates::«TransitionUsage»",
                "from": {
                  "name": "idling",
                  "qualifiedName": "VehicleModel::VehicleStates::idling"
                },
                "to": {
                  "name": "off",
                  "qualifiedName": "VehicleModel::VehicleStates::off"
                },
                "label": ""
              }
            ]
          }
        ],
        "deadlocks": [],
        "deadlocksWithheld": [],
        "traps": [],
        "trapCensus": {
          "sccs": 1,
          "bottomSccs": 1,
          "trapsAfterExemptions": 0,
          "exemptedAsEnding": 0,
          "exemptedAsDeadlock": 0,
          "exemptedAsCore": 1,
          "refusedByGate": null,
          "sentence": "no component of this walk is inescapable beyond its endings — 0 ending, 0 deadlocked configuration(s) and 1 whole-graph component were exempted, exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}"
        },
        "unsupported": [],
        "undeterminedGuards": [],
        "suppressed": false
      }
    ],
    "totals": {
      "machines": 1,
      "exhaustive": 1,
      "configs": 3,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 1,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": [
      {
        "ruleId": "verification",
        "source": "verification",
        "severity": "warning",
        "message": "`VehicleModel::VehicleStates::idling`: 2 transitions are enabled at once as completion transitions (no trigger) — the simulator takes `idling -> moving` (declaration order) and never `idling -> off`.",
        "elementName": "VehicleModel::VehicleStates::idling",
        "code": "verification/nondeterministic-choice",
        "hint": "Declaration order is not a semantics: give the transitions guards that cannot both hold, or different triggers. Until then one of them is unreachable in simulation while the model admits both."
      }
    ]
  },
  "examples/views-tour.sysml": {
    "machines": [
      {
        "machine": {
          "name": "FlightModes",
          "qualifiedName": "DroneDemo::FlightModes",
          "eClass": "StateDefinition"
        },
        "bounds": {
          "maxConfigs": 10000,
          "maxDepth": 200,
          "maxCompletion": 64,
          "alphabet": []
        },
        "configs": 2,
        "depth": 1,
        "exhaustive": true,
        "boundHit": "none",
        "qualification": "exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}",
        "states": {
          "total": 2,
          "reachable": [
            {
              "name": "standby",
              "qualifiedName": "DroneDemo::FlightModes::standby"
            },
            {
              "name": "flying",
              "qualifiedName": "DroneDemo::FlightModes::flying"
            }
          ],
          "unreachable": []
        },
        "transitions": {
          "total": 2,
          "fired": 2,
          "dead": [],
          "enabledNeverFired": []
        },
        "census": {
          "total": 2,
          "rows": [
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "DroneDemo::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `DroneDemo::FlightModes::standby`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            },
            {
              "eClass": "TransitionUsage",
              "qualifiedName": "DroneDemo::FlightModes::«TransitionUsage»",
              "account": "walked",
              "reason": "it is in the step relation and leaves `DroneDemo::FlightModes::flying`, which a configuration's stack can hold, so the walk tries it wherever a configuration standing there is offered its input"
            }
          ],
          "counts": {
            "walked": 2,
            "opening": 0,
            "refused": 0,
            "off-stack": 0,
            "not-a-step": 0,
            "unaccounted": 0
          },
          "unaccounted": []
        },
        "exactness": {
          "acyclic": false,
          "openFrontier": false,
          "edges": 2,
          "timedTransitions": 0,
          "timedLabels": 0,
          "alphabet": 0,
          "undeterminedGuards": 0,
          "walkIsExact": true,
          "failedClause": null
        },
        "nondeterminism": [],
        "deadlocks": [],
        "deadlocksWithheld": [],
        "traps": [],
        "trapCensus": {
          "sccs": 1,
          "bottomSccs": 1,
          "trapsAfterExemptions": 0,
          "exemptedAsEnding": 0,
          "exemptedAsDeadlock": 0,
          "exemptedAsCore": 1,
          "refusedByGate": null,
          "sentence": "no component of this walk is inescapable beyond its endings — 0 ending, 0 deadlocked configuration(s) and 1 whole-graph component were exempted, exhaustive under {maxConfigs 10000, maxDepth 200 events, maxCompletion 64, alphabet no named trigger, store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge}"
        },
        "unsupported": [],
        "undeterminedGuards": [],
        "suppressed": false
      }
    ],
    "totals": {
      "machines": 1,
      "exhaustive": 1,
      "configs": 2,
      "unreachable": 0,
      "dead": 0,
      "nondeterministic": 0,
      "deadlocks": 0,
      "traps": 0
    },
    "diagnostics": []
  }
};


/* ═════════════════════ dwells: the transition set, not the labels ════════════ */

/** `failsafe` and `failsafeHold` on dwells, plus an escape nothing takes. */
function twoDwellMachine(): { model: Model; machineId: ElementId } {
  const model = new Model();
  const f = new ModelFactory(model);
  const sm = f.stateDef('Dwells');
  const failsafe = f.state('failsafe', sm.id);
  const failsafeHold = f.state('failsafeHold', sm.id);
  const standby = f.state('standby', sm.id);
  const orphan = f.state('orphan', sm.id);
  f.transition(failsafe.id, failsafeHold.id, { ownerId: sm.id, trigger: 'after(5)' });
  f.transition(failsafe.id, standby.id, { ownerId: sm.id, trigger: 'after(10)' });
  f.transition(failsafeHold.id, failsafe.id, { ownerId: sm.id, trigger: 'after(5)' });
  // Nothing enters `orphan`, so the absence lists are non-empty and the
  // differential below has something to be about.
  f.transition(orphan.id, failsafe.id, { ownerId: sm.id, trigger: 'after(5)' });
  return { model, machineId: sm.id };
}

/**
 * The same shape with the dwell in `attrs.after` and NO trigger at all.
 *
 * Written with `model.create` rather than the factory, which takes only
 * `{ownerId, trigger, guard, effect}` and drops anything else. Every edge here
 * is a completion transition that contributes no label, which is exactly the
 * machine an alphabet-scoped dwell field reads empty on.
 */
function numericAfterMachine(): { model: Model; machineId: ElementId; edges: ElementId[] } {
  const model = new Model();
  const f = new ModelFactory(model);
  const sm = f.stateDef('NumericDwells');
  const failsafe = f.state('failsafe', sm.id);
  const failsafeHold = f.state('failsafeHold', sm.id);
  const out = model.create('TransitionUsage', {
    ownerId: sm.id,
    attrs: { after: 5 },
    source: [failsafe.id],
    target: [failsafeHold.id],
  });
  const back = model.create('TransitionUsage', {
    ownerId: sm.id,
    attrs: { after: 5 },
    source: [failsafeHold.id],
    target: [failsafe.id],
  });
  return { model, machineId: sm.id, edges: [out.id, back.id] };
}

/**
 * Every trigger a dwell, and ONE of the dwells leaving the machine ROOT.
 *
 * The root edge is in `regionTransitions` — so `machineAlphabet` takes its label
 * — and out of `walkableTransitions`, because `initialConfig` never pushes the
 * root onto a stack. The census accounts for it as `off-stack`, which is NOT
 * `unaccounted`, so the machine is walked rather than refused. That is the whole
 * fixture: it is the one shape on which the two domains differ.
 */
function offStackDwellMachine(): { model: Model; machineId: ElementId } {
  const model = new Model();
  const f = new ModelFactory(model);
  const sm = f.stateDef('OffStackDwell');
  const a = f.state('a', sm.id);
  const b = f.state('b', sm.id);
  f.transition(a.id, b.id, { ownerId: sm.id, trigger: 'after(5)' });
  f.transition(b.id, a.id, { ownerId: sm.id, trigger: 'after(5)' });
  f.transition(sm.id, a.id, { ownerId: sm.id, trigger: 'after(99)' });
  return { model, machineId: sm.id };
}

describe('`timedTransitions` is the transition set and `timedLabels` only what reached the alphabet', () => {
  it('holds both dwell labels on the two-dwell machine, built through the factory because no `.sysml` file can carry it', () => {
    const { model, machineId } = twoDwellMachine();
    const walk = exploreMachine(model, machineId);
    expect(walk.timedTransitions.size).toBe(4);
    expect([...walk.timedLabels].sort()).toEqual(['after(10)', 'after(5)']);
    expect([...walk.bounds.alphabet].sort()).toEqual(['after(10)', 'after(5)']);
    expect(walk.census.counts.unaccounted).toBe(0);
  });

  it('holds the transitions and NO labels on the numeric-`attrs.after` machine — the fixture an alphabet-scoped clause reads empty on', () => {
    const { model, machineId, edges } = numericAfterMachine();
    for (const id of edges) {
      const tr = model.get(id)!;
      expect(afterDuration(tr)).toBe(5);
      // A dwell with no trigger is a COMPLETION transition, which is why it
      // contributes nothing to the alphabet.
      expect(isCompletion(tr)).toBe(true);
    }
    const walk = exploreMachine(model, machineId);
    expect(walk.bounds.alphabet).toEqual([]);
    expect(walk.timedLabels.size).toBe(0);
    // THE ASSERTION THE DRAFT'S ALPHABET-SCOPED VERSION OF THIS FIELD FAILS.
    expect(walk.timedTransitions.size).toBe(2);
    expect([...walk.timedTransitions].sort()).toEqual([...edges].sort());
    expect(walk.census.counts.unaccounted).toBe(0);

    // And the consequence, read through the gate that already ships: a machine
    // made entirely of dwells is one no increasing claim may be published over,
    // and the clause named is the time one. The wrong answer is
    // `walkIsExact === true`, which is what an alphabet-scoped dwell set yields
    // here and what would let a later pass call `{failsafe, failsafeHold}`
    // inescapable on a walk whose every edge is a wait nothing grants.
    const gate = walkIsExact(walk, walk.bounds);
    expect(gate.seenWhole).toBe(true);
    expect(gate.walkIsExact).toBe(false);
    expect(gate.failedClause).toBe('time');
  });

  it('`timedLabels` ranges over the SAME relation as `bounds.alphabet`, so an off-stack dwell is not read as an environment trigger', () => {
    const { model, machineId } = offStackDwellMachine();
    const walk = exploreMachine(model, machineId);
    expect(walk.census.counts['off-stack']).toBe(1);
    expect(walk.census.counts.unaccounted).toBe(0);
    expect(walk.unsupported).toEqual([]);
    expect(walk.exhaustive).toBe(true);

    // THE TWO DOMAINS, measured apart. The gate's producer is scoped to the
    // edges a configuration can stand on and holds TWO; the subtrahend is scoped
    // to the relation `machineAlphabet` reads and holds THREE labels' worth of
    // coverage — here all three edges carry a label, so it holds both spellings.
    expect(walk.timedTransitions.size).toBe(2);
    expect([...walk.bounds.alphabet].sort()).toEqual(['after(5)', 'after(99)']);
    expect([...walk.timedLabels].sort()).toEqual(['after(5)', 'after(99)']);
    expect(walk.bounds.alphabet.every((t) => walk.timedLabels.has(t))).toBe(true);

    // THE ASSERTION. `after(99)` is a dwell, not a trigger an environment
    // supplies, so the clause named here is the time one. A `timedLabels`
    // scoped to `walkableTransitions` leaves `after(99)` in
    // `alphabet ∖ timedLabels` and names `'environment'` — measured, and it is
    // the wrong answer: it would send an author to `FairnessAssumption` over a
    // machine that names no environment trigger at all.
    const gate = walkIsExact(walk, walk.bounds);
    expect(gate.seenWhole).toBe(true);
    expect(gate.walkIsExact).toBe(false);
    expect(gate.failedClause).toBe('time');
    expect(gate.failedClause).not.toBe('environment');
  });

  it('`accept after(n)` does not parse, so a dwell reaches a model through the API or not at all', async () => {
    const timed = [
      'package Timed {',
      '    state def M {',
      '        state idle;',
      '        state done;',
      '        transition idle accept after(5) then done;',
      '    }',
      '}',
      '',
    ].join('\n');
    const refused = await loadModelText(timed, { fileName: 'timed.sysml' });
    const noViable = refused.report.diagnostics.find((d) => d.code === 'parse/no-viable-alt');
    expect(noViable, '`accept after(5)` now parses — re-price the time clause').toBeDefined();
    expect(noViable!.message).toContain("but found: '('");

    // The escaped spelling parses, and is a DIFFERENT trigger string: the quotes
    // are part of it, so the dwell reader does not recognise it.
    const escaped = await loadModelText(timed.replace('after(5)', "'after(5)'"), {
      fileName: 'timed.sysml',
    });
    expect(escaped.report.summary.errors).toBe(0);
    const tr = escaped
      .model!.ofKind('TransitionUsage')
      .find((t) => typeof t.attrs.trigger === 'string');
    expect(tr!.attrs.trigger).toBe("'after(5)'");
    expect(afterDuration(tr!)).toBeUndefined();
  });
});

/* ══════════════ the stack and the leaf, and the two atom readings ════════════ */

const COMPOSITE = [
  'package Composite {',
  '    part def Ctrl {',
  '        state def Modes {',
  '            state nominal;',
  '            state degraded {',
  '                state sub1;',
  '                state sub2;',
  '                transition sub1 -> sub2;',
  '            }',
  '            transition nominal -> degraded;',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

describe('`configStates` is the stack and `configLeaves` is the leaf, and a composite tells them apart', () => {
  let model: Model;
  let machineId: ElementId;
  let walk: ExploreResult;

  beforeAll(async () => {
    const loaded = await loadModelText(COMPOSITE, { fileName: 'composite.sysml' });
    model = loaded.model!;
    machineId = stateMachinesIn(model)[0].id;
    walk = exploreMachine(model, machineId);
  }, 120_000);

  it('agrees with a second walk of the same relation, configuration by configuration', () => {
    const order = bfsConfigs(model, machineId);
    expect(order).toHaveLength(walk.configs);
    expect(walk.configStates).toHaveLength(walk.configs);
    expect(walk.configLeaves).toHaveLength(walk.configs);
    for (let i = 0; i < order.length; i++) {
      expect([...walk.configStates[i]]).toEqual([...order[i].stack]);
      expect(walk.configLeaves[i]).toBe(leafOf(order[i]));
    }
    const names = walk.configStates.map((s) => s.map((id) => model.get(id)?.declaredName));
    expect(names).toEqual([['nominal'], ['degraded', 'sub1'], ['degraded', 'sub2']]);
    expect(walk.configLeaves.map((id) => (id === null ? null : model.get(id)?.declaredName))).toEqual(
      ['nominal', 'sub1', 'sub2'],
    );
  });

  it('reads `state degraded` off the stack and `node degraded` off the leaf, and the two DIVERGE', () => {
    const order = bfsConfigs(model, machineId);
    const stateAtom = readAtom(model, machineId, 'state degraded');
    const nodeAtom = readAtom(model, machineId, 'node degraded');
    expect(stateAtom.ok && nodeAtom.ok).toBe(true);
    if (!stateAtom.ok || !nodeAtom.ok) return;

    const byStack: boolean[] = [];
    const byLeaf: boolean[] = [];
    for (let i = 0; i < order.length; i++) {
      const obs = { config: order[i], input: null, transition: null };
      // The two arrays, read as the two atom kinds read them …
      expect(walk.configStates[i].includes(stateAtom.atom.elementId!)).toBe(
        atomHolds(model, stateAtom.atom, obs),
      );
      expect(walk.configLeaves[i] === nodeAtom.atom.elementId).toBe(
        atomHolds(model, nodeAtom.atom, obs),
      );
      byStack.push(atomHolds(model, stateAtom.atom, obs) === true);
      byLeaf.push(atomHolds(model, nodeAtom.atom, obs) === true);
    }
    // … and the measurement that makes retaining both arrays worth anything:
    // one atom, two spellings, two different answers on the same walk.
    expect(byStack).toEqual([false, true, true]);
    expect(byLeaf).toEqual([false, false, false]);
  });
});

/* ═══════════════ the whole tree: the three clauses' baselines ════════════════ */

/**
 * The machines this commit ADDS, by the file that carries them.
 *
 * Everything else in the list below is the tree as it stood before this commit —
 * eleven machines, and the assertions about them are what say the new fields
 * cost nothing on any model a command can already load.
 */
const ADDED_FILES = [
  'test/fixtures/verification/models/latch.sysml',
  'test/fixtures/verification/models/trapguard.sysml',
  'test/fixtures/verification/models/trapguard-true.sysml',
  'test/fixtures/verification/models/trapguard-false.sysml',
  'test/fixtures/verification/models/trapguard-typed.sysml',
];

/**
 * The machines the COMPONENT commit adds, listed apart from the five above.
 *
 * Kept separate rather than merged into one list, because the sentence this
 * file's count assertion makes is *"the tree that was here, plus what each
 * commit put in it"* — and a merged list makes the next commit's fixture
 * indistinguishable from the last one's on the day a count moves unexpectedly.
 * `trap-probe.sysml` is the shape the component pass exists for;
 * `deadlock-guarded.sysml` carries the only two machines in the tree with an
 * undecided guard in one region and a sink in another — one flat, where the
 * sink's row survives, and one nested, where the guard is on the composite the
 * sink stands inside and the row is withheld.
 */
const COMPONENT_FILES = [
  'test/fixtures/verification/models/trap-probe.sysml',
  'test/fixtures/verification/models/deadlock-guarded.sysml',
];

/**
 * The machines the TRAP commit adds, for the same reason the list above is
 * kept apart. `mission-dag.sysml` is a chain into a `done` node — the ending
 * exemption's fixture, and the one on which an exemption order that tested
 * "no successor" before "an ending" would count the ending as a deadlock;
 * `sink.sysml` is two states and one edge — the deadlock exemption's fixture,
 * where a deadlock row and the no-trap accounting must agree in one output;
 * `composite-trap.sysml` is a cycle inside a composite state — the one fixture
 * on which a trap named by its leaves and one named by the active stacks differ.
 */
const TRAP_FILES = [
  'test/fixtures/verification/models/mission-dag.sysml',
  'test/fixtures/verification/models/sink.sysml',
  'test/fixtures/verification/models/composite-trap.sysml',
];

/**
 * The machines the MODALITY commit adds (§3.R), listed apart for the same
 * reason: four completion-driven machines whose guaranteed / potential answer
 * is known by construction — a straight line, a self-loop the violating state
 * never leaves, a way around that ends, and a cycle reached only through the
 * violation.
 */
const MODALITY_FILES = [
  'test/fixtures/verification/models/modality-line.sysml',
  'test/fixtures/verification/models/modality-self-loop.sysml',
  'test/fixtures/verification/models/avoiding-sink.sysml',
  'test/fixtures/verification/models/cycle-behind-violation.sysml',
];

/** The polarity pair `cover` (§3.1) added: one machine each, the reachable half naming `abort`. */
const COVER_FILES = [
  'test/fixtures/verification/models/cover-reachable.sysml',
  'test/fixtures/verification/models/cover-sealed.sysml',
];

/**
 * The machine `recovery` (§3.2b) added: a composite state, on which `state
 * degraded` is on every stack inside it and `node degraded` is the leaf of
 * none — the one fixture on which the two atom readings part.
 */
const RECOVERY_FILES = ['test/fixtures/verification/models/recovery-composite.sysml'];

/**
 * The machine CU-2 added: the states-and-transitions coverage probe under
 * `scripts/todo-dashboard/probes/`. Named apart for the same reason as the
 * lists above — it is a probe, not a fixture the model-checking lane owns,
 * and the census counts every `.sysml` file in the tree.
 */
const PROBE_FILES = ['scripts/todo-dashboard/probes/states-transitions.sysml'];

describe('every machine in the tree, walked', () => {
  const walked: Walked[] = [];

  beforeAll(async () => {
    for (const file of sysmlFiles('.').sort()) {
      const loaded = await loadModelText(read(file), { fileName: file });
      if (!loaded.model) continue;
      for (const machine of stateMachinesIn(loaded.model)) {
        walked.push({
          file,
          name: machine.declaredName ?? '?',
          model: loaded.model,
          machineId: machine.id,
          walk: exploreMachine(loaded.model, machine.id),
        });
      }
    }
  }, 300_000);

  it('finds the eleven machines that were here, plus eight from one commit, three from the next, three from the trap commit, four from the modality, two from `cover`, one from `recovery` and one from the coverage probe', () => {
    const added = walked.filter((w) => ADDED_FILES.includes(w.file));
    expect(added).toHaveLength(8);
    const components = walked.filter((w) => COMPONENT_FILES.includes(w.file));
    expect(components).toHaveLength(3);
    const traps = walked.filter((w) => TRAP_FILES.includes(w.file));
    expect(traps).toHaveLength(3);
    const modality = walked.filter((w) => MODALITY_FILES.includes(w.file));
    expect(modality).toHaveLength(4);
    const covers = walked.filter((w) => COVER_FILES.includes(w.file));
    expect(covers).toHaveLength(2);
    const recoveries = walked.filter((w) => RECOVERY_FILES.includes(w.file));
    expect(recoveries).toHaveLength(1);
    const probes = walked.filter((w) => PROBE_FILES.includes(w.file));
    expect(probes).toHaveLength(1);
    expect(
      walked.length - added.length - components.length - traps.length - modality.length - covers.length - recoveries.length - probes.length,
      'the tree gained or lost a machine',
    ).toBe(11);
  });

  it('accounts for every edge: `census.counts.unaccounted` is 0 on all of them', () => {
    // §2.3 leans on this: an edge under the machine that the relation does not
    // follow and nothing refused lands in `unaccounted`, which refuses the
    // machine. A fixture that quietly refused would make every other assertion
    // in this file vacuous.
    for (const { file, name, walk } of walked) {
      expect(walk.census.counts.unaccounted, `${file} :: ${name}`).toBe(0);
      expect(walk.census.unaccounted, `${file} :: ${name}`).toEqual([]);
    }
    // And on the two machines no file can carry.
    const dwells = twoDwellMachine();
    expect(exploreMachine(dwells.model, dwells.machineId).census.counts.unaccounted).toBe(0);
    const numeric = numericAfterMachine();
    expect(exploreMachine(numeric.model, numeric.machineId).census.counts.unaccounted).toBe(0);
  });

  it('no exported sentence constant carries a trigger any corpus machine names', () => {
    // THE DEFECT CLASS, GUARDED. `ENVIRONMENT_SENTENCE` was §2.4(a) verbatim
    // with the plan's example trigger inside it — `` `abort` `` — and three
    // lanes pinned it that way, so `reach` on the latch machine said *consumes
    // `abort`* about a file naming only `unlatch`. The sentence is a function
    // of the triggers now; this keeps the next constant from being written the
    // same way. Every string-valued export of the API — bare, or the values
    // of a string record — is read against the union of every corpus
    // machine's alphabet, so a trigger a fixture names can sit in no standing
    // sentence. `DWELL_SENTENCE` legitimately names `` `after(n)` `` and
    // `` `attrs.after` ``, which is why the rule is "no corpus trigger" and
    // not "no backticked token".
    const alphabet = new Set(walked.flatMap((w) => w.walk.bounds.alphabet));
    expect(alphabet.size, 'the corpus names no trigger at all — the guard is vacuous').toBeGreaterThan(0);
    const sentences: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(API as Record<string, unknown>)) {
      if (typeof value === 'string') sentences.push([name, value]);
      else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
          if (typeof inner === 'string') sentences.push([`${name}.${key}`, inner]);
        }
      }
    }
    expect(sentences.length, 'the API exports no sentence at all').toBeGreaterThan(5);
    const offending = sentences
      .filter(([, text]) => [...alphabet].some((t) => text.includes(`\`${t}\``)))
      .map(([name]) => name);
    expect(offending, `a standing sentence names a corpus trigger: ${offending.join(', ')}`).toEqual([]);
  });

  it('names a trigger on `latch.sysml` and `cover-reachable.sysml` alone: `bounds.alphabet` is `[]` everywhere else', () => {
    // `cover-reachable.sysml` joined `latch.sysml` with the `cover` commit: its
    // witness consumes `abort`, which is what the environment sentence beside
    // a `covered` row is about (§2.4a). Everything else in the tree is
    // completion-driven.
    const named = walked.filter((w) => w.walk.bounds.alphabet.length > 0);
    expect(named.map((w) => `${w.file} :: ${w.name} :: ${w.walk.bounds.alphabet.join(',')}`)).toEqual([
      'test/fixtures/verification/models/cover-reachable.sysml :: Modes :: abort',
      'test/fixtures/verification/models/latch.sysml :: Modes :: unlatch',
    ]);
  });

  it('carries no dwell at all: `timedTransitions` and `timedLabels` are empty on every one of them', () => {
    // Clause (b) costs nothing on any model a CLI command can load, because
    // correction 22 makes a dwell unwritable in the notation.
    for (const { file, name, walk } of walked) {
      expect(walk.timedTransitions.size, `${file} :: ${name}`).toBe(0);
      expect(walk.timedLabels.size, `${file} :: ${name}`).toBe(0);
    }
  });

  it('leaves a guard undecided on exactly five of them (the composite exit in the Nested machine of deadlock-guarded is no longer consulted, sm-compcomp), and `undeterminedGuards` is the shipped field that says so', () => {
    const undecided = walked
      .filter((w) => w.walk.undeterminedGuards.length > 0)
      .map((w) => `${w.file} :: ${w.name}`);
    expect(undecided.sort()).toEqual([
      'test/fixtures/verification/models/deadlock-guarded.sysml :: Modes',
      'test/fixtures/verification/models/guard-undetermined.sysml :: Modes',
      'test/fixtures/verification/models/trapguard-typed.sysml :: Modes',
      'test/fixtures/verification/models/trapguard.sysml :: Modes',
      'test/fixtures/verification/models/trapguard.sysml :: Modes',
    ]);
    expect(walked.length - undecided.length, 'a guard that used to decide stopped deciding').toBe(
      walked.length - 5,
    );
  });
});

/* ══════════════ the guard trio, and the reading that separates them ══════════ */

describe('`undeterminedGuards` tracks DECIDEDNESS, not the presence of a guard', () => {
  const FILES = [
    'test/fixtures/verification/models/trapguard.sysml',
    'test/fixtures/verification/models/trapguard-true.sysml',
    'test/fixtures/verification/models/trapguard-false.sysml',
    'test/fixtures/verification/models/trapguard-typed.sysml',
    'test/fixtures/verification/models/guard-undetermined.sysml',
  ];
  const byFile = new Map<string, Walked[]>();

  beforeAll(async () => {
    for (const file of FILES) {
      const loaded = await loadModelText(read(file), { fileName: file });
      const model = loaded.model!;
      byFile.set(
        file,
        stateMachinesIn(model).map((machine) => ({
          file,
          name:
            model.get(model.get(machine.id)?.ownerId ?? '')?.declaredName ??
            machine.declaredName ??
            '?',
          model,
          machineId: machine.id,
          walk: exploreMachine(model, machine.id),
        })),
      );
    }
  }, 300_000);

  it('holds exactly the `if resetOk` transition on `trapguard.sysml`, on each of its machines', () => {
    const machines = byFile.get('test/fixtures/verification/models/trapguard.sysml')!;
    expect(machines).toHaveLength(2);
    for (const { walk } of machines) {
      expect(walk.undeterminedGuards).toHaveLength(1);
      expect(walk.undeterminedGuards[0].guard).toBe('resetOk');
      expect(walk.undeterminedGuards[0].unresolved).toEqual(['resetOk']);
      expect(walk.undeterminedGuards[0].transition.to!.name).toBe('nominal');
    }
  });

  it('is EMPTY on both literal variants — one with the escape edge present, one with it absent-but-decided', () => {
    const yes = byFile.get('test/fixtures/verification/models/trapguard-true.sysml')!;
    const no = byFile.get('test/fixtures/verification/models/trapguard-false.sysml')!;
    for (const { walk } of [...yes, ...no]) {
      expect(walk.undeterminedGuards).toEqual([]);
      expect(walk.exhaustive).toBe(true);
    }
    // `= true` keeps the escape edge; `= false` drops it, and the walk knows
    // which of the two it is looking at.
    const trap = yes.find((w) => w.walk.configs === 3)!;
    expect(edgeNames(trap.model, trap.walk)).toContain('degradedA -> nominal');
    const shut = no.find((w) => w.walk.configs === 3)!;
    expect(edgeNames(shut.model, shut.walk)).not.toContain('degradedA -> nominal');
  });

  it('is NON-EMPTY on `trapguard-typed.sysml`, where the feature is fully valued and `unresolved` is empty', () => {
    const [{ walk }] = byFile.get('test/fixtures/verification/models/trapguard-typed.sysml')!;
    expect(walk.undeterminedGuards).toHaveLength(1);
    // THE ROW THAT SEPARATES THE SHIPPED PREDICATE FROM THE NARROWER READING.
    // `mode` has a declared value, so *"no declared value for a feature the
    // guard reads"* is satisfied here and would read the walk as exact; the
    // shipped predicate does not, because `not mode` applies a boolean operator
    // to a number and decides nothing.
    expect(walk.undeterminedGuards[0].guard).toBe('not mode');
    expect(walk.undeterminedGuards[0].unresolved).toEqual([]);
    expect(walk.exhaustive).toBe(true);
    const gate = walkIsExact(walk, walk.bounds);
    expect(gate.seenWhole).toBe(true);
    expect(gate.walkIsExact).toBe(false);
    expect(gate.failedClause).toBe('store');
  });

  it('is NON-EMPTY on `GuardProbe::Ctrl`, the corpus witness the clause gained earlier', () => {
    const machines = byFile.get('test/fixtures/verification/models/guard-undetermined.sysml')!;
    const undecided = machines.filter((w) => w.walk.undeterminedGuards.length > 0);
    expect(undecided).toHaveLength(1);
    expect(undecided[0].name).toBe('Ctrl');
    expect(undecided[0].walk.undeterminedGuards[0].guard).toBe('mode == 3');
  });

  it('names a trigger nowhere in the trio, so the store clause is the only one these fixtures exercise', () => {
    for (const machines of byFile.values()) {
      for (const { walk } of machines) {
        expect(walk.bounds.alphabet).toEqual([]);
        expect(walk.timedTransitions.size).toBe(0);
      }
    }
  });
});

/* ═══════════════════════════ the differential ════════════════════════════════ */

/**
 * Strip the ids out of a published report.
 *
 * Element ids are fresh UUIDs on every load, so a structural comparison against
 * a value measured in another process has to drop them — and dropping them costs
 * nothing, because every ref that carries an id carries its qualified name
 * beside it.
 */
function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => k !== 'id' && k !== 'elementId')
        .map(([k, v]) => [k, withoutIds(v)]),
    );
  }
  return value;
}

/**
 * The three movements the census commit made, as data.
 *
 * A re-record is only honest if the thing re-recorded is stated: the sentence
 * that moved is quoted here and the two fields that arrived are named, so a
 * fourth movement — a finding, a count, a list — cannot ride in with them.
 */
const MOVED_BY_THE_CENSUS = {
  storeClause:
    ', store seeded from declared literal values — a guard over an attribute with no declared value is undecided and takes no edge',
  censusField: 'exactness',
  withheldField: 'deadlocksWithheld',
  /**
   * The trap commit's two fields (plan §3.2a), re-recorded here deliberately:
   * `traps` is `[]` on every shipped machine — each is one whole-graph
   * component and exemption 3 keeps it silent — and `trapCensus` records that
   * as `exemptedAsCore: 1` with the no-trap sentence. The differential's
   * meaning is exactly that emptiness: the first published claim gated on the
   * increasing side moved no row, no count and no finding on the shipped
   * examples, and `totals` gained `traps: 0`.
   */
  trapsField: 'traps',
  /** The answer of a machine in the words every command has, beside its own: `test/campaign/answers.test.ts` holds it to them. */
  answerFields: ['answer', 'by', 'whyUndecided'],
  /**
   * The event-completeness reading (sm-par S4): one new machine field, `eventCompleteness`, `null` on all three shipped
   * machines (each names no trigger, so there is no alphabet to read) — no row, count or finding moves.
   */
  eventsField: 'eventCompleteness',
  /**
   * sm-wf: a machine with substates joined by transitions and no entry succession carries `startNote` (SysML v2
   * §7.18.2 names no default initial state, so the reach result says the walk starts at the first state declared).
   * A note on the result: no row, count, list or finding moves; the field is absent on a machine with an entry.
   */
  startNoteField: 'startNote',
  trapCensusField: 'trapCensus',
  /** What only an event taken in a chase without an end leads to, in `states` and `transitions`: empty where no trigger is named. */
  undecidedField: 'undecided',
  /**
   * O1 S4's one re-recorded sentence (review B's M1), the reason on every
   * `walked` census row: the clause that ends it, before and after.
   */
  walkedReason: {
    before: 'so every configuration standing there offers it',
    after: 'so the walk tries it wherever a configuration standing there is offered its input',
  },
  /**
   * O1 S5's movement (U1): the completion livelock — two machine fields, one
   * total and one finding per cycle. Read OUT of the table above rather than
   * re-pasted into it, and pinned here whole instead: the three shipped
   * machines whose trigger-less transitions cycle each gain exactly the row
   * naming the cycle the interpreter's chase goes round, and nothing else on
   * any of the six files moves.
   */
  livelock: {
    machineFields: ['livelocks', 'livelocksWithheld'],
    totalsField: 'livelocks',
    code: 'verification/completion-livelock',
    rows: {
      'examples/uav-isr.sysml': [['manual', 'autonomous']],
      'examples/vehicle.sysml': [['idling', 'moving']],
      'examples/views-tour.sysml': [['standby', 'flying']],
    } as Record<string, string[][]>,
  },
} as const;

/** The report with S5's livelock movement taken out, as `MOVED_BY_THE_CENSUS.livelock` names it. */
function withoutLivelocks(report: { machines: unknown; totals: unknown; diagnostics: unknown }): {
  machines: unknown;
  totals: unknown;
  diagnostics: unknown;
} {
  const { machineFields, totalsField, code } = MOVED_BY_THE_CENSUS.livelock;
  const machines = (report.machines as Record<string, unknown>[]).map((m) =>
    Object.fromEntries(
      Object.entries(m).filter(
        ([k]) => !(machineFields as readonly string[]).includes(k) && !(MOVED_BY_THE_CENSUS.answerFields as readonly string[]).includes(k) && k !== MOVED_BY_THE_CENSUS.eventsField &&
          k !== MOVED_BY_THE_CENSUS.startNoteField,
      ).map(([k, v]) => {
        if (k !== 'states' && k !== 'transitions') return [k, v];
        const { [MOVED_BY_THE_CENSUS.undecidedField]: undecided, ...rest } = v as Record<string, unknown>;
        expect(undecided, k).toEqual([]);
        return [k, rest];
      }),
    ),
  );
  const totals = Object.fromEntries(
    Object.entries(report.totals as Record<string, unknown>).filter(([k]) => k !== totalsField),
  );
  const diagnostics = (report.diagnostics as { code?: string }[]).filter((d) => d.code !== code);
  return { machines, totals, diagnostics };
}

describe("the differential: `reach`'s published output moved only in the ways `MOVED_BY_THE_CENSUS` names", () => {
  const files = Object.keys(REACH_BEFORE);

  for (const file of files) {
    it(`${file} — every published row is deep-equal to what it was before the relation was retained`, async () => {
      const loaded = await loadModelText(read(file), { fileName: file });
      const report = JSON.parse(JSON.stringify(reachReport(loaded.model!))) as {
        machines: unknown;
        totals: unknown;
        diagnostics: unknown;
        profile: unknown;
      };
      // The profile is a module constant and is compared to the constant itself
      // rather than to 2 kB of it repeated six times.
      expect(report.profile).toEqual(JSON.parse(JSON.stringify(SEMANTIC_PROFILE)));
      expect(withoutIds(withoutLivelocks(report))).toEqual(REACH_BEFORE[file]);
    }, 120_000);
  }

  it('the completion livelock moved exactly the rows `MOVED_BY_THE_CENSUS.livelock` names, and one finding per row', async () => {
    const { machineFields, totalsField, code, rows } = MOVED_BY_THE_CENSUS.livelock;
    for (const file of files) {
      const loaded = await loadModelText(read(file), { fileName: file });
      const report = reachReport(loaded.model!);
      const want = rows[file] ?? [];
      for (const m of report.machines) for (const f of machineFields) expect(m, file).toHaveProperty(f);
      expect(report.machines.flatMap((m) => m.livelocks.map((l) => l.states.map((s) => s.name))), file).toEqual(want);
      expect(report.machines.flatMap((m) => m.livelocksWithheld), file).toEqual([]);
      expect(report.totals[totalsField], file).toBe(want.length);
      expect(report.diagnostics.filter((d) => d.code === code), file).toHaveLength(want.length);
    }
  }, 120_000);

  it('the four fields that arrived are the only keys a machine row did not have', async () => {
    // The table above pins every row whole; this reads the same rows for the
    // shape of the movement so that a field arriving under a new name is red
    // here and not merely a diff in a 1,000-line table.
    for (const file of files) {
      const loaded = await loadModelText(read(file), { fileName: file });
      for (const m of reachReport(loaded.model!).machines) {
        expect(m, file).toHaveProperty(MOVED_BY_THE_CENSUS.censusField);
        expect(m, file).toHaveProperty(MOVED_BY_THE_CENSUS.withheldField);
        expect(m, file).toHaveProperty(MOVED_BY_THE_CENSUS.trapsField);
        expect(m, file).toHaveProperty(MOVED_BY_THE_CENSUS.trapCensusField);
        // Empty on every shipped machine: none carries a guard, so the
        // per-configuration conjunct withheld nothing and no row moved.
        expect(m.deadlocksWithheld, file).toEqual([]);
        // And empty here too: every shipped machine is one component holding
        // its opening, so the trap list is silent by exemption 3 and the
        // census says so rather than the list merely being short.
        expect(m.traps, file).toEqual([]);
        expect(m.trapCensus.exemptedAsCore, file).toBe(1);
        expect(m.trapCensus.refusedByGate, file).toBeNull();
      }
    }
  }, 120_000);

  it('every `walked` census row gives the S4 reason, and none the one it replaced', async () => {
    // The movement as data, so a later commit that moves the reason again does
    // so here and in sight of the reason, and so the table above cannot be read
    // as unmoved where it was re-recorded.
    let rows = 0;
    for (const file of files) {
      const loaded = await loadModelText(read(file), { fileName: file });
      for (const m of reachReport(loaded.model!).machines) {
        for (const row of exploreMachine(loaded.model!, m.machine.id).census.rows) {
          expect(row.reason, file).not.toContain(MOVED_BY_THE_CENSUS.walkedReason.before);
          if (row.account !== 'walked') continue;
          rows += 1;
          expect(row.reason.endsWith(MOVED_BY_THE_CENSUS.walkedReason.after), `${file}: ${row.reason}`).toBe(true);
        }
      }
    }
    // As many as the table above holds — eleven, counted off it.
    expect(rows).toBe(JSON.stringify(REACH_BEFORE).split(MOVED_BY_THE_CENSUS.walkedReason.after).length - 1);
    expect(rows).toBeGreaterThan(0);
  }, 120_000);

  it('appends the store clause AFTER the alphabet clause, on every machine and once each', async () => {
    // The position is what keeps the process-level campaign green: it asserts a
    // PREFIX of this sentence that stops before `alphabet`, and the alphabet
    // clause separately as a substring. A clause inserted earlier reddens the
    // first; this one is appended, and the assertion here is the same shape the
    // campaign's is so the two cannot drift apart.
    for (const file of files) {
      const loaded = await loadModelText(read(file), { fileName: file });
      for (const m of reachReport(loaded.model!).machines) {
        if (!m.qualification.includes('under {')) continue;
        expect(m.qualification, file).toContain(
          `alphabet no named trigger${MOVED_BY_THE_CENSUS.storeClause}}`,
        );
        expect(
          m.qualification.split(MOVED_BY_THE_CENSUS.storeClause),
          `${file} states the store twice`,
        ).toHaveLength(2);
        expect(m.qualification.indexOf('alphabet')).toBeLessThan(
          m.qualification.indexOf('store seeded'),
        );
      }
    }
  }, 120_000);

  it('and on the timed machine no file can carry, which keeps both of its absence lists', () => {
    const { model } = twoDwellMachine();
    const row = reachReport(model).machines[0];
    // An over-approximating walk
    // can only SHRINK an absence list, so a dwell costs the decreasing side
    // nothing. `standby` is entered only after 10, and the shorter wait out of the
    // same state has no guard, so it is never entered.
    expect(row.exhaustive).toBe(true);
    expect(row.suppressed).toBe(false);
    expect(row.states.unreachable.map((s) => s.name)).toEqual(['standby', 'orphan']);
    expect(row.transitions.dead.map((t) => t.from!.name)).toEqual(['failsafe', 'orphan']);
    expect(row.qualification).toContain('exhaustive under {maxConfigs 10000');
  });
});

/* ═══════════ the one region view reads what the readers read before it ═══════════ */

/**
 * `machineRegion` replaced six readers' own idea of where a machine stops
 * (`regionDescendants`, `regionTransitions`, `directStates`, `initialSubstate`,
 * `hierarchyPath`, `isRegionNode`). THE ORACLE HERE IS THEIR OLD TEXT, written out
 * again against `model.descendants` / `model.children` / `ownerId`, so a view
 * that drifts from them by one element — a nested `state def` kept in the nodes,
 * an `InitialNode` dropped, a declaration order changed — fails here before it
 * reaches a walk.
 */
const oldRegionDescendants = (model: Model, regionId: ElementId) =>
  model.descendants(regionId).filter((el) => {
    for (let p: ElementId | null = el.ownerId; p != null && p !== regionId; p = model.get(p)?.ownerId ?? null) {
      if (model.get(p)?.eClass === 'StateDefinition') return false;
    }
    return true;
  });
const oldRegionTransitions = (model: Model, regionId: ElementId) =>
  oldRegionDescendants(model, regionId).filter(
    (e) =>
      STEP_EDGE_KINDS.has(e.eClass) &&
      e.source?.[0] !== undefined &&
      e.target?.[0] !== undefined &&
      payloadOf(e) === undefined,
  );
const oldDirectStates = (model: Model, containerId: ElementId) =>
  model.children(containerId).filter((c) => c.eClass === 'StateUsage');
const oldInitialSubstate = (model: Model, containerId: ElementId) => {
  const desc = oldRegionDescendants(model, containerId);
  const declIndex = new Map<ElementId, number>();
  desc.forEach((e, i) => declIndex.set(e.id, i));
  return initialState(model, containerId, oldDirectStates(model, containerId), desc, declIndex);
};
const oldHierarchyPath = (model: Model, regionId: ElementId, id: ElementId): ElementId[] | null => {
  if (id === regionId) return null;
  const path: ElementId[] = [id];
  for (let p = model.get(id)?.ownerId ?? null; p !== regionId; p = model.get(p)?.ownerId ?? null) {
    if (p == null || model.get(p)?.eClass !== 'StateUsage') return null;
    path.push(p);
  }
  return path.reverse();
};
const oldIsRegionNode = (model: Model, machineId: ElementId, id: ElementId): boolean => {
  if (id === machineId) return true;
  if (model.get(id)?.eClass === 'StateDefinition') return false;
  const seen = new Set<ElementId>([id]);
  for (let p = model.get(id)?.ownerId ?? null; p !== machineId; p = model.get(p)?.ownerId ?? null) {
    if (p == null || seen.has(p) || model.get(p)?.eClass === 'StateDefinition') return false;
    seen.add(p);
  }
  return true;
};

/** A nested `state def` declared first, an `initial` node in the machine and another in a composite, an action holding a state, and a succession edge. */
const REGION_SHAPES = `package RegionShapes {
    state def Outer {
        state def Inner {
            state x;
            state y;
            transition xy first x accept go then y;
        }
        initial start;
        state a;
        transition sa start -> a;
        state c {
            entry action enter;
            initial cs;
            state c0;
            transition cs0 cs -> c0;
            state c1 {
                state c10;
            }
            transition c01 first c0 accept step then c1;
        }
        action act { state hidden; }
        state done;
        transition ac first a accept e then c;
        first c then done;
    }
}
`;

/** Every comparison the view is held to, on one root of one model. */
function viewEqualsOld(model: Model, rootId: ElementId, label: string): void {
  const names = (list: readonly { id: ElementId }[]) => list.map((e) => e.id);
  const region = machineRegion(model, rootId);
  expect(names(region.descendants), `${label} descendants`).toEqual(names(oldRegionDescendants(model, rootId)));
  expect(names(regionDescendants(model, rootId)), `${label} regionDescendants`).toEqual(
    names(oldRegionDescendants(model, rootId)),
  );
  expect(names(region.transitions), `${label} transitions`).toEqual(names(oldRegionTransitions(model, rootId)));
  expect(names(regionTransitions(model, rootId)), `${label} regionTransitions`).toEqual(
    names(oldRegionTransitions(model, rootId)),
  );
  expect(initialSubstate(model, rootId), `${label} initialSubstate`).toBe(oldInitialSubstate(model, rootId));
  // Every container the region holds, and the ones it does not.
  const pool = new Map<ElementId, true>();
  for (const e of model.descendants(rootId)) pool.set(e.id, true);
  for (const e of model.ancestors(rootId)) pool.set(e.id, true);
  for (const e of model.all().slice(0, 30)) pool.set(e.id, true);
  pool.set(rootId, true);
  const held = new Set(region.descendants.map((d) => d.id));
  for (const id of pool.keys()) {
    const at = `${label} @ ${model.qualifiedName(id) || id}`;
    expect(names(directStates(model, id)), `${at} directStates`).toEqual(names(oldDirectStates(model, id)));
    expect(names(region.directStates(id)), `${at} region.directStates`).toEqual(names(oldDirectStates(model, id)));
    expect(isRegionNode(model, rootId, id), `${at} isRegionNode`).toBe(oldIsRegionNode(model, rootId, id));
    expect(region.nodes.has(id), `${at} nodes`).toBe(oldIsRegionNode(model, rootId, id));
    expect(hierarchyPath(model, rootId, id), `${at} hierarchyPath`).toEqual(oldHierarchyPath(model, rootId, id));
    if (id !== rootId && !held.has(id)) {
      expect(region.parentOf(id), `${at} parentOf outside`).toBeNull();
    }
  }
  expect(region.parentOf(rootId), `${label} parentOf root`).toBeNull();
  // Nothing is inherited yet: the seams a later step fills are empty.
  expect(region.bases, `${label} bases`).toEqual([]);
  expect(region.refused, `${label} refused`).toBeUndefined();
  expect(region.inheritedFrom(rootId), `${label} inheritedFrom`).toBeUndefined();
}

describe('`machineRegion` is the lists the readers computed before it', () => {
  it('on every state element of every file in the tree, read as a region of its own', async () => {
    let roots = 0;
    for (const file of sysmlFiles('.').sort()) {
      const loaded = await loadModelText(read(file), { fileName: file });
      const model = loaded.model;
      if (!model) continue;
      const regionRoots = new Map<ElementId, true>();
      for (const e of model.all()) if (e.eClass === 'StateDefinition' || e.eClass === 'StateUsage') regionRoots.set(e.id, true);
      for (const m of stateMachinesIn(model)) regionRoots.set(m.id, true);
      for (const id of regionRoots.keys()) {
        // A usage with nothing of its own is read through what it is typed by, which the lists before the view left out.
        if (machineRegion(model, id).bases.length > 0 && !stateMachinesIn(model).some((m) => m.id === id)) continue;
        viewEqualsOld(model, id, `${file} :: ${model.qualifiedName(id)}`);
        roots++;
      }
    }
    expect(roots, 'the tree names no state element: the comparison is vacuous').toBeGreaterThan(40);
  }, 300_000);

  it('on a nested `state def` declared first, a composite with its own start, an action holding a state and a succession', async () => {
    const model = (await loadModelText(REGION_SHAPES, { fileName: 'region-shapes.sysml', library: 'none' })).model!;
    const idOf = (qn: string): ElementId => model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
    const outer = idOf('RegionShapes::Outer');
    for (const e of model.all()) {
      if (e.eClass === 'StateDefinition' || e.eClass === 'StateUsage' || e.eClass === 'ActionUsage') {
        viewEqualsOld(model, e.id, model.qualifiedName(e.id));
      }
    }
    const region = machineRegion(model, outer);
    const named = (list: readonly { id: ElementId }[]) => list.map((e) => model.qualifiedName(e.id).replace('RegionShapes::Outer::', ''));
    // The boundary (no file in the tree has a state below a nested `state def`, so only this fixture draws it):
    // `Inner` is kept, what is below it is not; `hidden` sits under an action.
    expect(model.descendants(outer).length).toBeGreaterThan(region.descendants.length);
    expect(region.descendants.filter((e) => e.eClass === 'InitialNode')).toHaveLength(2);
    expect(model.get(initialSubstate(model, outer)!)!.declaredName).toBe('a');
    expect(model.get(initialSubstate(model, idOf('RegionShapes::Outer::c'))!)!.declaredName).toBe('c0');
    expect(named(region.descendants)).toContain('Inner');
    expect(named(region.descendants)).not.toContain('Inner::x');
    expect(region.nodes.has(idOf('RegionShapes::Outer::Inner'))).toBe(false);
    expect(region.nodes.has(idOf('RegionShapes::Outer::act::hidden'))).toBe(true);
    expect(hierarchyPath(model, outer, idOf('RegionShapes::Outer::act::hidden'))).toBeNull();
    expect(hierarchyPath(model, outer, idOf('RegionShapes::Outer::c::c1::c10'))).toEqual([
      idOf('RegionShapes::Outer::c'),
      idOf('RegionShapes::Outer::c::c1'),
      idOf('RegionShapes::Outer::c::c1::c10'),
    ]);
    expect(region.parentOf(idOf('RegionShapes::Outer::c::c1'))).toBe(idOf('RegionShapes::Outer::c'));
    expect(region.parentOf(idOf('RegionShapes::Outer::Inner::x'))).toBeNull();
    // Memoised on the revision, rebuilt when the model moves.
    expect(machineRegion(model, outer)).toBe(region);
    model.rename(idOf('RegionShapes::Outer::a'), 'a2');
    expect(machineRegion(model, outer)).not.toBe(region);
  });
});

describe('`machineRegion` read through a general machine (B-inherit)', () => {
  const load = async (body: string) => {
    const model = (await loadModelText(`package P {\n${body}\n}\n`, { fileName: 'inherit.sysml', library: 'none' })).model!;
    const idOf = (qn: string): ElementId => model.all().find((e) => model.qualifiedName(e.id) === `P::${qn}`)!.id;
    const nm = (list: readonly { id: ElementId; eClass: string }[]) =>
      list.filter((e) => !/Subclassification|FeatureTyping/.test(e.eClass)).map((e) => model.qualifiedName(e.id).replace('P::', ''));
    return { model, idOf, nm };
  };
  const BASE = `state def Base {
        attribute n = 1;
        initial s0;
        state a;
        state b;
        transition s0a first s0 then a;
        transition ab first a accept go then b;
    }`;

  it('reads the general first: descendants, steps, direct states, parent, source and the one start', async () => {
    const { model, idOf, nm } = await load(`${BASE}
    state def Derived :> Base {
        state c;
        transition bc first b accept more then c;
    }`);
    const d = idOf('Derived');
    const r = machineRegion(model, d, true);
    expect(r.refused).toBeUndefined();
    expect(r.bases).toEqual([idOf('Base')]);
    expect(nm(r.descendants)).toEqual(['Base::n', 'Base::s0', 'Base::a', 'Base::b', 'Base::s0a', 'Base::ab', 'Derived::c', 'Derived::bc']);
    expect(nm(r.transitions)).toEqual(['Base::s0a', 'Base::ab', 'Derived::bc']);
    expect(nm(r.directStates(d))).toEqual(['Base::a', 'Base::b', 'Derived::c']);
    expect(r.parentOf(idOf('Base'))).toBe(d);
    expect(r.parentOf(idOf('Base::a'))).toBe(idOf('Base'));
    expect(r.parentOf(idOf('Derived::c'))).toBe(d);
    expect(r.parentOf(d)).toBeNull();
    expect(r.inheritedFrom(idOf('Base::a'))).toBe(idOf('Base'));
    expect(r.inheritedFrom(idOf('Derived::c'))).toBeUndefined();
    expect(r.nodes.has(idOf('Base::b'))).toBe(true);
    // A state of Base's is on a path from Derived through the general's root, which is not a state of it.
    expect(hierarchyPath(model, d, idOf('Base::a'), true)).toEqual([idOf('Base::a')]);
    expect(hierarchyPath(model, d, idOf('Base::a'), false)).toBeNull();
    // The one start is Base's `s0`; Derived reads it, and Base read alone is as it was.
    expect(model.get(initialStateOf(model, r, r.directStates(d))!)!.declaredName).toBe('a');
    const store = new Map<string, unknown>();
    seedStore(model, model.get(d)!, store, undefined, r);
    expect([...store]).toEqual([['n', 1]]);
    const alone = machineRegion(model, idOf('Base'), true);
    expect(nm(alone.descendants)).toEqual(['Base::n', 'Base::s0', 'Base::a', 'Base::b', 'Base::s0a', 'Base::ab']);
    expect(alone.bases).toEqual([]);
    // The default view is the one through the general, `false` the machine's own, and both are memoised on the revision.
    expect(nm(machineRegion(model, d, false).descendants)).toEqual(['Derived::c', 'Derived::bc']);
    expect(machineRegion(model, d)).toBe(r);
    expect(machineRegion(model, d, true)).toBe(r);
  });

  it('chains generals nearest last, and reads a typed usage whether it owns a step or none', async () => {
    const { model, idOf, nm } = await load(`${BASE}
    state def Mid :> Base { state c; }
    state def Top :> Mid { state d; }
    part def H {
        exhibit state m : Base { state z; transition bz first b accept q then z; }
        exhibit state e : Base;
    }`);
    const t = machineRegion(model, idOf('Top'), true);
    expect(t.bases).toEqual([idOf('Mid'), idOf('Base')]);
    expect(nm(t.directStates(idOf('Top')))).toEqual(['Base::a', 'Base::b', 'Mid::c', 'Top::d']);
    expect(t.inheritedFrom(idOf('Base::a'))).toBe(idOf('Base'));
    expect(t.inheritedFrom(idOf('Mid::c'))).toBe(idOf('Mid'));
    expect(t.parentOf(idOf('Mid'))).toBe(idOf('Top'));
    expect(t.parentOf(idOf('Base'))).toBe(idOf('Mid'));
    expect(hierarchyPath(model, idOf('Top'), idOf('Base::a'), true)).toEqual([idOf('Base::a')]);
    const m = machineRegion(model, idOf('H::m'), true);
    expect(m.bases).toEqual([idOf('Base')]);
    expect(nm(m.transitions)).toEqual(['Base::s0a', 'Base::ab', 'H::m::bz']);
    expect(m.inheritedFrom(idOf('Base::b'))).toBe(idOf('Base'));
    const e = machineRegion(model, idOf('H::e'), true);
    // It has all its steps from `Base` (SysML v2 §7.6.3), and a run of it runs them.
    expect(e.bases).toEqual([idOf('Base')]);
    expect(nm(e.transitions)).toEqual(['Base::s0a', 'Base::ab']);
    expect(e.refused).toBeUndefined();
  });

  it('refuses two generals, two starts, a redefined member, a cycle and a chain over eight, each with its own sentence', async () => {
    const chain = Array.from({ length: 10 }, (_, i) => `state def K${i + 1} :> K${i} { state k${i + 1}; }`).join('\n    ');
    const { model, idOf } = await load(`${BASE}
    state def Other { state a; }
    state def Two :> Base, Other { state t; }
    state def Start :> Base { initial s1; state e; transition s1e first s1 then e; }
    state def Redef :> Base { state :>> b { entry action e0; } state :>> b { exit action e1; } }
    state def PlainRedef :> Base { state :>> b; }
    state def Clash :> Base { state a; }
    state def Cyc1 :> Cyc2 { state y1; }
    state def Cyc2 :> Cyc1 { state y2; }
    state def K0 { state k0; }
    ${chain}`);
    const why = (qn: string) => machineRegion(model, idOf(qn), true).refused;
    // Asked in this order a cached K8 must not hide that K10 is longer than eight.
    expect(machineRegion(model, idOf('K8'), true).bases).toHaveLength(8);
    expect(why('Two')?.why).toBe('two-generals');
    expect(why('Start')?.why).toBe('two-starts');
    expect(why('Redef')?.why).toBe('redefined');
    // A plain `state :>> b;` is the state it redefines: read, and left out of the view as a node of its own.
    expect(why('PlainRedef')).toBeUndefined();
    expect(machineRegion(model, idOf('PlainRedef'), true).bases).toEqual([idOf('Base')]);
    expect([...machineRegion(model, idOf('PlainRedef'), true).nodes].map((n) => model.get(n)!.eClass).filter((c) => c === 'StateUsage')).toHaveLength(2);
    expect(why('Clash')?.why).toBe('redefined');
    expect(why('Cyc1')?.why).toBe('cycle');
    expect(why('K8')?.why).toBeUndefined();
    expect(why('K10')?.why).toBe('cycle');
    const sentences = ['Two', 'Start', 'Redef', 'Clash', 'Cyc1'].map((q) => why(q)!.sentence);
    expect(new Set(sentences).size).toBe(sentences.length);
    // A refused region is the machine's own, so no reader is handed a half-merged view.
    expect(machineRegion(model, idOf('Two'), true).bases).toEqual([]);
    expect(why('Two')!.at).toBe(idOf('Two'));
  });
});

describe('a finding is keyed (machine, element): which machines hold an element', () => {
  /** `machineHolding` as it was written before the view: the first machine that is, or whose region holds, `id`. */
  const oldMachineHolding = (model: Model, id: ElementId): ElementId | null => {
    for (const m of stateMachinesIn(model)) {
      if (m.id === id) return m.id;
      if (regionDescendants(model, m.id).some((d) => d.id === id && d.eClass !== 'StateDefinition')) return m.id;
    }
    return null;
  };

  it('answers what it always did on every element, and names exactly one machine while no region inherits', async () => {
    const model = (await loadModelText(REGION_SHAPES, { fileName: 'region-shapes.sysml', library: 'none' })).model!;
    for (const e of model.all()) {
      expect(machineHolding(model, e.id), model.qualifiedName(e.id)).toBe(oldMachineHolding(model, e.id));
      expect(machinesHolding(model, e.id), model.qualifiedName(e.id)).toEqual(
        oldMachineHolding(model, e.id) === null ? [] : [oldMachineHolding(model, e.id)],
      );
    }
  });

  it('lists the machine that declares an element before one whose region took it from a general, whatever the model order', async () => {
    const model = (await loadModelText(REGION_SHAPES, { fileName: 'region-shapes.sysml', library: 'none' })).model!;
    const idOf = (qn: string): ElementId => model.all().find((e) => model.qualifiedName(e.id) === qn)!.id;
    const outer = idOf('RegionShapes::Outer');
    const inner = idOf('RegionShapes::Outer::Inner');
    const x = idOf('RegionShapes::Outer::Inner::x');
    // Outer comes first in the model; hand it a region that holds Inner's `x` as an inherited node.
    const regionOf = (id: ElementId) => {
      const own = machineRegion(model, id);
      return id === outer
        ? { nodes: new Set([...own.nodes, x]), inheritedFrom: (e: ElementId) => (e === x ? inner : undefined) }
        : own;
    };
    expect(stateMachinesIn(model).map((m) => m.id).indexOf(outer)).toBeLessThan(
      stateMachinesIn(model).map((m) => m.id).indexOf(inner),
    );
    expect(machinesHolding(model, x)).toEqual([inner]);
    expect(machinesHolding(model, x, regionOf)).toEqual([inner, outer]);
    // The one a reader asks for is the declaring machine, not the first listed.
    expect(machinesHolding(model, x, regionOf)[0]).toBe(inner);
  });
});
