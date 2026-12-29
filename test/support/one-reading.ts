/**
 * One relation asked of every surface that answers it: true, false or undecided. Two surfaces may differ only in that one
 * says it cannot tell. `test/integration/one-reading.integration.test.ts` runs it over ways to give a value.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadModelText } from '../../src/text/load';
import type { ElementId, ElementRecord, Model } from '../../src/core';
import {
  boundsReport,
  composeReport,
  consistencyReport,
  contractReport,
  faultTreeReport,
  obligationsReport,
  refinementReport,
  verifyModel,
} from '../../src/api/verification';
import { analysisReport, constraintReport, executionReport, simulationReport, unitReport } from '../../src/api/analytics';
import { attachEvidence, evidenceStatus, modelReadings, perInstanceReadings, scopedStaleness } from '../../src/api/evidence';
import { propertyCheck, propertyDraft } from '../../src/api/property';
import { SysmlApiServer } from '../../src/api/rest';
import { linkBudgetLines, linkBudgetReport, type LinkBudgetReport } from '../../src/semantics/link-budgets';
import { variabilityReport } from '../../src/semantics/variability';
import { fmiVariablesOf } from '../../src/interop/fmi/model-description';
import { propagateValues } from '../../src/semantics/connectors';
import { ModelApi } from '../../src/api/sdk';
import { evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { evaluateModel, executeBehavior, runActionFlow, runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { SimulationSession, simulateStateMachine } from '../../src/semantics/simulate';
import type { RunCase } from './run-cases';
import { apart, type Apart } from './together';
import { checkConstraintsNumeric, evaluateMoEs, solve, solveFeasible } from '../../src/semantics/solver';

export type Truth = 'T' | 'F' | '-';
export interface Way {
  name: string;
  /** Declarations beside the part that holds the relation. */
  beside?: string;
  /** What the part holds. */
  holds: string;
  relation: string;
  /** What the text says of the relation. */
  truth: Truth;
}

const NAMES = 'private import SI::*; private import ISQ::*; private import ScalarValues::*;';

/** The verdict words of the surfaces, as one. */
function truthOf(word: unknown): Truth {
  const w = String(word);
  return /^(satisfied|holds|proved|holds-at-values|holds-at-default|true|pass)$/.test(w) ? 'T' : /^(violated|refuted|false|fail)$/.test(w) ? 'F' : '-';
}

/** Of two outcomes that exclude one another, the one reached. */
const either = (yes: boolean, no: boolean): Truth => (yes === no ? '-' : yes ? 'T' : 'F');

async function load(body: string): Promise<Model> {
  const { model } = await loadModelText(`package P { ${NAMES} ${body} }`);
  if (!model) throw new Error(`does not load: ${body}`);
  return model;
}

function named(model: Model, name: string): ElementRecord {
  const hit = model.all().find((e) => e.declaredName === name && e.attrs.isLibrary !== true);
  if (hit === undefined) throw new Error(`no ${name}`);
  return hit;
}

const namesOf = (model: Model, ids: readonly ElementId[]): (string | undefined)[] => ids.map((id) => model.get(id)?.declaredName);

function reached(model: Model, of?: ElementId): (string | undefined)[] {
  return reachReport(model, of === undefined ? {} : { scopeId: of }).machines[0]!.states.reachable.map((s) => s.name);
}

/** The relation as a constraint, a value, a proof goal, a guard and an `if`. */
export const askEverywhere = async (way: Way): Promise<Record<string, Truth>> => (await askAllEverywhere([way]))[0]!;

/** {@link askEverywhere} of each of `ways`, which share the texts they are asked in. */
export async function askAllEverywhere(ways: readonly Way[]): Promise<Record<string, Truth>[]> {
  const texts = (body: (way: Way) => string): Promise<Apart[]> => apart(ways.map((w) => `${w.beside ?? ''} ${body(w)}`));
  const plain = await texts(({ holds, relation }) => `part h { ${holds} attribute probe : Boolean = ${relation}; constraint k { ${relation} } }`);
  const bounded = await texts(({ holds, relation }) => `part h { ${holds} attribute asked : Real; assert constraint { asked == if ${relation} ? 1.0 else 2.0 } }`);
  const goals = await texts(({ holds, relation }) => `requirement k { ${holds} require constraint { ${relation} } }`);
  const machines = await texts(({ holds, relation }) => `part h { ${holds} exhibit state st { entry; then off; state off; state yes; state no;
    transition first off accept go if ${relation} then yes; transition first off accept stop if not (${relation}) then no; } }`);
  const actions = await texts(({ holds, relation }) => `part h { ${holds} action ac { attribute got : Integer := 0; first start;
    then if ${relation} { assign got := 1; } else { assign got := 2; } then done; } }`);
  const m = plain[0]!.model;
  const checks = new ModelApi(m).checkConstraints();
  const table = evaluateModel(m).values;
  const solver = checkConstraintsNumeric(m);
  const constraints = constraintReport(m).constraints;
  const { violations } = analysisReport(m);
  const design = solveFeasible(m);
  const proofs = { smt: (await verifyModel(goals[0]!.model, { engine: 'smt' })).results, literal: (await verifyModel(goals[0]!.model, { engine: 'literal' })).results };
  const all: Record<string, Truth>[] = [];
  for (const i of ways.keys()) {
    const got: Record<string, Truth> = {};
    const [k, probe] = [plain[i]!.idOf('k'), plain[i]!.idOf('probe')];
    got.check = truthOf(checks.find((c) => c.id === k)?.result);
    const value = evaluateFeatureValue(m, probe);
    got.value = truthOf('value' in value ? value.value : undefined);
    got.table = truthOf(table.get(probe));
    got.solver = truthOf(solver.find((c) => c.id === k)?.result);
    got.constraints = truthOf(constraints.find((c) => c.id === k)?.result);
    if (violations.some((v) => v.element.id === k)) got.analysis = 'F';
    // `feasible` with a value left open says a design exists, which is no answer to the relation.
    if (design.decided && design.violations.some((v) => v.id === k)) got.feasible = 'F';
    const at = (await boundsReport(bounded[i]!.model, { measure: bounded[i]!.here('P::h::asked'), sense: 'both' })).bounds.map((b) => Number(b.value));
    got.bounds = at.length === 2 && at[0] === at[1] ? either(at[0] === 1, at[0] === 2) : '-';
    for (const engine of ['smt', 'literal'] as const) got[engine] = truthOf(proofs[engine].find((r) => goals[i]!.owns(r.requirement?.qualifiedName))?.claim);
    const [machine, st] = [machines[i]!.model, machines[i]!.idOf('st')];
    const after = (trigger: string): (string | undefined)[] => namesOf(machine, runStateMachine(machine, st, [trigger]).visited);
    got.run = either(after('go').includes('yes'), after('stop').includes('no'));
    got.reach = either(reached(machine, st).includes('yes'), reached(machine, st).includes('no'));
    got.action = branchTaken(actions[i]!.model, actions[i]!.idOf('ac'));
    all.push(got);
  }
  return all;
}

function branchTaken(model: Model, action = named(model, 'ac').id): Truth {
  const got = runActionFlow(model, action).valueStore.get('got');
  return got === 1 ? 'T' : got === 2 ? 'F' : '-';
}

/** A relation asked after a step has changed what it reads, by an action and by a state machine. */
export interface Run {
  name: string;
  holds: string;
  does: string;
  relation: string;
  truth: Truth;
}

export async function askAfterRun({ holds, does, relation }: Run): Promise<Record<string, Truth>> {
  const action = await load(`part h { ${holds} action ac { attribute got : Integer := 0; first start; then ${does}
    then if ${relation} { assign got := 1; } else { assign got := 2; } then done; } }`);
  const machine = await load(`part h { ${holds} exhibit state ac { entry; then a; state a; state b; state yes; state no;
    transition first a accept go do ${does.replace(/;$/, '')} then b;
    transition first b accept ask if ${relation} then yes; transition first b accept ask if not (${relation}) then no; } }`);
  const visited = namesOf(machine, runStateMachine(machine, named(machine, 'ac').id, ['go', 'ask']).visited);
  return {
    action: branchTaken(action),
    run: either(visited.includes('yes'), visited.includes('no')),
    reach: either(reached(machine).includes('yes'), reached(machine).includes('no')),
  };
}

/** A machine that took a step, asked by the run, the simulation, its constraints, a session and the walk of every state. */
export async function askMachine({ beside = '', holds = '', inside = '', does = '', root = 'entry; then a;', state = '', relation, whole, script = ['go', 'ask'] }: RunCase): Promise<Record<string, Truth>> {
  const general = /\bpart def A\b/.test(beside) ? ' : A' : '';
  const m = await load(`${beside} part h${general} { ${holds} ${whole ?? `exhibit state st { ${inside} constraint k { ${relation} }
    ${root} state a; state b { ${state} } state yes; state no; transition first a accept go ${does} then b;
    transition first b accept ask if ${relation} then yes; transition first b accept ask if not (${relation}) then no; }`} }`);
  const st = named(m, 'st').id;
  const end = (names: readonly (string | undefined)[]): Truth => either(names.includes('yes'), names.includes('no'));
  const driven = script.map((s) => (typeof s === 'string' ? s : { advance: s }));
  const steps = driven.map((s) => (typeof s === 'string' ? { event: s } : s));
  const trace = simulateStateMachine(m, st, steps);
  const session = new SimulationSession(m, st);
  for (const s of steps) session.step(s);
  // A run that came to a guard it could not decide answers nothing.
  const told = (undecided: unknown, t: Truth): Truth => (undecided === undefined ? t : '-');
  const run = runStateMachine(m, st, driven);
  const behaviour = executeBehavior(m, st, { triggers: driven });
  const last = trace.samples.at(-1)!;
  const report = simulationReport(m, 'st').trace;
  return {
    run: told(run.undecided, end(namesOf(m, run.visited))),
    behaviour: told(behaviour.unfinished, end(behaviour.steps.map((s) => s.name))),
    simulation: told(last.undecided, end(namesOf(m, trace.finalStates))),
    ...(whole === undefined ? { constraint: truthOf(last.constraints.find((c) => c.name === 'k')?.status) } : {}),
    session: told(session.trace.at(-1)!.undecided, end(namesOf(m, session.toTrace().finalStates))),
    // The report offers each event once, in the order written: `go`, then `ask`.
    ...(driven.join() === 'go,ask' ? { report: told(report?.samples.at(-1)?.undecided, end(namesOf(m, report?.finalStates ?? []))) } : {}),
    reach: end(reached(m, st)),
    check: end(['yes', 'no'].filter((x) => behaviourReport(m, { machineId: st, pattern: `pattern=cover, scope=globally, p=state ${x}` }).properties.some((r) => r.claim === 'covered'))),
  };
}

/** An action asked by an `if` after its steps, and by the `if` of the opposite. A run that says it left something out answers nothing. */
export async function askAction({ beside = '', holds = '', inside = '', does = '', relation }: RunCase): Promise<Record<string, Truth>> {
  const ask = async (asked: string): Promise<Truth> => {
    const m = await load(`${beside} part h { ${holds} action ac { attribute got : Integer := 0; ${inside} first start; then ${does}
      if ${asked} { assign got := 1; } else { assign got := 2; } then done; } }`);
    return runActionFlow(m, named(m, 'ac').id).unread === undefined ? branchTaken(m) : '-';
  };
  const no = await ask(`not (${relation})`);
  return { action: await ask(relation), opposite: no === '-' ? '-' : no === 'T' ? 'F' : 'T' };
}

/** The numbers each surface gives the feature `x` of a part, in the unit it declares; `undefined` where it gives none. */
export async function valuesOfX({ beside = '', holds = '' }: Pick<Way, 'beside' | 'holds'>): Promise<Record<string, unknown>> {
  const m = await load(`${beside} part h { ${holds} }`);
  const x = named(m, 'x').id;
  const measured = m.clone();
  measured.setAttrs(x, { isMoe: true });
  const own = evaluateFeatureValue(m, x);
  const start = fmiVariablesOf(m, named(m, 'h').id).find((v) => v.featureId === x);
  return {
    value: 'value' in own ? own.value : undefined,
    table: propagateValues(m).get(x),
    solver: solve(m).values.get(x),
    measure: evaluateMoEs(measured).find((r) => r.id === x)?.value ?? undefined,
    panel: new ModelApi(m).evaluateQuantity(x)?.magnitude,
    units: unitReport(m).features.find((f) => f.element.id === x)?.value ?? undefined,
    fmi: start === undefined || start.startDefaulted || start.startWithheld || start.start === undefined ? undefined : Number(start.start),
  };
}

const PORTS = 'port def PP; part pa { port p1 : PP; } part pb { port p2 : PP; }';

/** The link `name`, whose capacity is `capacity`, beside a flow of `demand` allocated to it; each holds what is before its cell. */
const linkOf = (name: string, unit: string, [ofLink, capacity]: [string, string], [ofFlow, demand]: [string, string]): string =>
  `connection ${name} connect pa.p1 to pb.p2 { ${ofLink} @SysproseVerification::LinkBudget { attribute capacity = ${capacity}; attribute unit = "${unit}"; } }
   flow f${name} from pa.p1 to pb.p2 { ${ofFlow} @SysproseVerification::LinkBudget { attribute demand = ${demand}; } } allocate f${name} to ${name};`;

/** Is `x` over each of `limits` (in g), asked with x as the capacity of a link and as the demand on one? */
export async function askBudget(beside: string, holds: string, limits: readonly string[]): Promise<Record<string, Truth>> {
  const links = limits.flatMap((l) => [linkOf(`cap${l}`, 'g', [holds, 'x'], ['', l]), linkOf(`dem${l}`, 'g', ['', l], [holds, 'x'])]);
  const { rows } = await linkBudgetReport(await load(`${beside} ${PORTS} ${links.join(' ')}`));
  const opposite = (t: Truth): Truth => (t === '-' ? '-' : t === 'T' ? 'F' : 'T');
  return Object.fromEntries(rows.map((r) => r.link.replace('P::', '')).map((n, i) => [n, n.startsWith('cap') ? truthOf(rows[i]!.verdict) : opposite(truthOf(rows[i]!.verdict))]));
}

export async function budgetReportOf(body: string): Promise<{ report: LinkBudgetReport; lines: string }> {
  const report = await linkBudgetReport(await load(body));
  return { report, lines: linkBudgetLines(report, 'm').join('\n') };
}

/** The relation in the reports: requirements that hold together, a case, the evidence written of it, a family, a budget, a run, REST. */
export const askReports = async (way: Way): Promise<Record<string, Truth>> => ({ ...(await askAlone(way)), ...(await askAllReports([way]))[0]! });

/** The reports of {@link askReports} on a requirement: one with no subject is in one set with every other of the text. */
export async function askAlone({ beside = '', holds, relation }: Way): Promise<Record<string, Truth>> {
  const got: Record<string, Truth> = {};
  const room = `${holds} attribute room : Real = if ${relation} ? 2.0 else 1.0;`;
  const goal = (asked: string): Promise<Model> =>
    load(`${beside} requirement k { ${holds} require constraint { ${asked} } } verification vc { objective { verify k; } } ${PORTS} ${linkOf('lk', 'bit', [room, 'room'], ['', '1.5'])}`);
  // That a set can hold says a design exists: it is an answer to the relation where its opposite cannot.
  const cannot = async (model: Model): Promise<boolean> => (await consistencyReport(model, { withValues: true })).groups.some((g) => g.outcome === 'inconsistent');
  const m = await goal(relation);
  got.consistency = either(await cannot(await goal(`not (${relation})`)), await cannot(m));
  got.budget = truthOf((await linkBudgetReport(m)).rows[0]!.verdict);
  for (const engine of ['smt', 'literal'] as const) {
    const run = await verifyModel(m, { engine });
    got[`case ${engine}`] = truthOf(run.cases.cases[0]?.verdict);
    if (engine === 'literal') continue;
    const carrying = m.clone();
    attachEvidence(carrying, run.records);
    got.evidence = truthOf(evidenceStatus(carrying).rows.find((r) => r.id === named(m, 'k').id)?.verdict);
  }
  return got;
}

/** The reports of {@link askReports} on a part and on a family, of each of `ways`, which share a text. */
export async function askAllReports(ways: readonly Way[]): Promise<Record<string, Truth>[]> {
  const texts = await apart(ways.map(({ beside = '', holds, relation }) => `${beside} part h { ${holds} constraint k { ${relation} } action ac { attribute got : Integer := 0; first start; then if ${relation} { assign got := 1; } else { assign got := 2; } then done; }
    exhibit state st { constraint c { ${relation} } entry; then off; state off; state on; transition first off accept go then on; } }
    part def Q { attribute q : Real = 1.0; } part def Fam { ${holds} variation part pt : Q { variant part va; variant part vb; } assert constraint kf { (${relation}) and pt.q > 0.0 } }`));
  const runs = texts[0]!.model;
  const { owners } = variabilityReport(runs);
  const { actionFlows } = executionReport(runs);
  const rest = new SysmlApiServer(runs).apiFetch('GET', '/analytics/constraints').body as ReturnType<typeof constraintReport>;
  return texts.map((t) => {
    const store = actionFlows.find((a) => a.action.id === t.idOf('ac'))?.valueStore.got;
    return {
      family: truthOf(owners.find((o) => t.has(o.id))?.evaluations[0]?.verdict),
      execution: either(store === 1, store === 2),
      simulation: truthOf(simulationReport(runs, t.idOf('st')).trace?.samples.at(-1)?.constraints.find((c) => c.name === 'c')?.status),
      rest: truthOf(rest.constraints.find((c) => c.id === t.idOf('k'))?.result),
    };
  });
}

/** What the reports print as the number of `x`: the axiom of it, the witness of a run, the dictionary of a draft. */
export async function reportedX({ beside = '', holds = '' }: Pick<Way, 'beside' | 'holds'>): Promise<Record<string, unknown>> {
  const number = (text: string | null | undefined): number | undefined => (text != null && text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : undefined);
  const m = await load(`${beside} part def H { ${holds} } requirement k { subject h : H; require constraint { h.x == h.x } }`);
  const x = named(m, 'x').id;
  const axiom = obligationsReport(m).obligations.find((o) => o.role === 'axiom' && o.element.id === x);
  const run = await verifyModel(m, { engine: 'literal' });
  const held = run.results[0]?.bindings.find((b) => b.qualifiedName === 'P::H::x')?.value;
  const variable = contractReport(m).contracts[0]?.variables.find((v) => v.path === 'h.x');
  return {
    axiom: number(axiom?.expression.replace(/^x == /, '')),
    witness: held ?? undefined,
    draft: number(propertyDraft(m, named(m, 'k').id).dictionary.find((d) => d.name === 'h.x')?.value),
    ...(variable?.unit != null && typeof m.get(x)!.attrs.unit === 'string' && variable.unit !== m.get(x)!.attrs.unit ? { 'unit of the contract': variable.unit } : {}),
  };
}

/** Whether a clause may name `x`, and whether `verify` reads that clause. */
export async function askClause({ beside = '', holds = '', relation }: Way): Promise<{ outcome: string; at: number | null; reads: string[] }> {
  const m = await load(`${beside} part def H { ${holds} } requirement k { subject h : H; }`);
  const r = await propertyCheck(m, named(m, 'k').id, relation);
  return { outcome: r.outcome, at: r.refusedAt, reads: r.reads.map((n) => n.qualifiedName) };
}

export async function draftOf(body: string, requirement: string): Promise<ReturnType<typeof propertyDraft>> {
  const m = await load(body);
  return propertyDraft(m, named(m, requirement).id);
}

/** What a family says of its constraint `k` in general, and of each configuration the model holds. */
export async function askFamily(body: string): Promise<{ family: Truth; configurations: Record<string, Truth>; exitCode: number }> {
  const r = variabilityReport(await load(`part def Q { attribute q : Real default = 1.0; } ${body}`));
  const owner = r.owners[0]!;
  return {
    family: truthOf(owner.evaluations[0]?.verdict),
    configurations: Object.fromEntries(
      owner.configurations.map((c) => {
        const said = r.diagnostics.some((d) => d.severity === 'error' && d.elementId === c.id && /VIOLATED/.test(d.message));
        return [c.name.replace('P::', ''), either(false, said || c.status === 'violated')];
      }),
    ),
    exitCode: r.exitCode,
  };
}

/** Does what a component promises (`c.y …`) give what the system owes (`s.t …`, t bound to y): every implementation, not the values. */
export async function askDesign(system: string, component: string, owes: string, promises: string): Promise<Record<string, Truth>> {
  const one = await load(`part def C { ${component} } part def S { ${system} part c : C; bind t = c.y; } part s : S;
    requirement Top { subject s : S; require constraint { ${owes} } } requirement Sub { subject c : C; require constraint { ${promises} } } satisfy Top by S; satisfy Sub by S::c;`);
  const two = await load(`part def C { ${component} } part def D { ${system} } part cc : C; part s : D; bind s.t = cc.y;
    requirement Sub { subject c : C; require constraint { ${promises} } } requirement Need { subject s : D; assume constraint { ${owes} } require constraint { s.t == s.t } } satisfy Sub by cc; satisfy Need by s;`);
  const refined = (await refinementReport(one)).groups[0]?.outcome;
  const tree = (await faultTreeReport(one)).groups[0]?.outcome;
  const composed = (await composeReport(two)).result?.rows[0]?.outcome;
  return {
    refine: either(refined === 'refined', refined === 'not-refined'),
    'fault tree': either(tree === 'cut-sets' || tree === 'no-cut-set', tree === 'top-event-open'),
    compose: either(composed === 'discharged', composed === 'refuted'),
  };
}

export interface Instances { claims: string[]; readings: string[]; carried: string[]; status: string[]; after: boolean[]; same: boolean[] }
/** Requirements read in each instance: the claim of each reading, what is written of it, and what an edit leaves standing. */
export const askInstances = async (body: string, edited: string): Promise<Instances> => (await askAllInstances([[body, edited]]))[0]!;

/** {@link askInstances} of each `[body, edited]`, which share their texts. */
export async function askAllInstances(cases: readonly (readonly [body: string, edited: string])[]): Promise<Instances[]> {
  const texts = await apart(cases.map(([body]) => body));
  const m = texts[0]!.model;
  const run = await verifyModel(m, { engine: 'smt' });
  const readings = modelReadings(m);
  const carried = perInstanceReadings(m, run.records, readings);
  const later = (await apart(cases.map(([, edited]) => edited)))[0]!.model;
  const again = (await apart(cases.map(([body]) => body)))[0]!.model;
  const carrying = m.clone();
  attachEvidence(carrying, run.records);
  const { rows } = evidenceStatus(carrying);
  return texts.map((t) => {
    // a record is of the row it was written from
    const mine = [...run.records.keys()].filter((i) => t.owns(run.records[i]!.obligation.requirement));
    return {
      claims: run.results.filter((r) => t.owns(r.requirement?.qualifiedName)).map((r) => t.asP(`${r.requirement?.qualifiedName} ${r.claim}`)),
      readings: [...readings()].filter(([id]) => t.has(id)).flatMap(([id, all]) => [...all].map((r) => t.asP(`${m.qualifiedName(id)} in ${r}`))).sort(),
      carried: mine.map((i) => carried[i]).map((r) => (r === undefined ? '-' : t.asP(`${m.qualifiedName(r.requirement.id)} in ${r.facet.reading}`))),
      status: rows.filter((r) => t.owns(r.qualifiedName)).map((r) => t.asP(`${r.qualifiedName} ${r.verdict}`)),
      after: mine.map((i) => scopedStaleness(run.records[i]!, later).stale),
      same: mine.map((i) => scopedStaleness(run.records[i]!, again).stale),
    };
  });
}

/** Every constraint and requirement of a model, by the check, both engines and the requirements together at their values. */
export async function askGoals(body: string): Promise<Record<'check' | 'smt' | 'literal' | 'consistency', string[]>> {
  const m = await load(body);
  return {
    check: new ModelApi(m).checkConstraints().map((c) => c.result),
    smt: (await verifyModel(m, { engine: 'smt' })).results.map((r) => r.claim),
    literal: (await verifyModel(m, { engine: 'literal' })).results.map((r) => r.claim),
    consistency: (await consistencyReport(m, { withValues: true })).groups.map((g) => g.outcome),
  };
}

/** Every answer to the required clauses of a model, in each instance they are read in: the check, the solver, both engines, their evidence, the set. */
export const askApplied = async (body: string): Promise<Record<string, Truth[]>> => (await askAllApplied([body]))[0]!;

/** {@link askApplied} of each of `bodies`, which share a text. */
export async function askAllApplied(bodies: readonly string[]): Promise<Record<string, Truth[]>[]> {
  const texts = await apart(bodies);
  const m = texts[0]!.model;
  const idOf = (r: { id: string }): string => r.id.split('@')[0]!;
  const required = (r: { id: string }): boolean => m.get(idOf(r))?.attrs.requirementRole !== 'assume';
  const smt = await verifyModel(m, { engine: 'smt' });
  const literal = await verifyModel(m, { engine: 'literal' });
  const carrying = m.clone();
  attachEvidence(carrying, smt.records);
  const claim = (c: string): Truth => either(c === 'proved' || c.startsWith('holds-at-'), c === 'refuted');
  const checks = new ModelApi(m).checkConstraints().filter(required);
  const solver = checkConstraintsNumeric(m).filter(required);
  const { rows } = evidenceStatus(carrying);
  const { groups } = await consistencyReport(m, { withValues: true });
  return texts.map((t) => {
    // What a reading adds has an id of its own and no element of the text: it is of the one text there is.
    const mine = (r: { id: string }): boolean => texts.length === 1 || t.has(idOf(r));
    const read = (r: { requirement: { qualifiedName: string } | null }): boolean => texts.length === 1 || t.owns(r.requirement?.qualifiedName);
    return {
      check: checks.filter(mine).flatMap((c) => [c.result, ...(c.instances ?? []).map((i) => i.result)]).map(truthOf),
      solver: solver.filter(mine).map((c) => truthOf(c.result)),
      smt: smt.results.filter(read).map((r) => claim(r.claim)),
      literal: literal.results.filter(read).map((r) => claim(r.claim)),
      evidence: rows.filter(mine).map((r) => truthOf(r.verdict)),
      // That the set can hold is an answer where the clause is false: it cannot.
      consistency: groups.filter((g) => texts.length === 1 || t.owns(g.requirements[0]?.qualifiedName)).map((g) => either(g.outcome === 'consistent', g.outcome === 'inconsistent')),
    };
  });
}

/** What the proof says of each requirement with `free` released, and whether an edit leaves its evidence standing. */
export async function askReleased(body: string, free: string, edited: string): Promise<{ codes: string[]; claims: string[]; stale: boolean[] }> {
  const m = await load(body);
  const run = await verifyModel(m, { engine: 'smt', free: [free] });
  const kept = (await verifyModel(m, { engine: 'smt' })).records;
  const later = await load(edited);
  return { codes: run.results.map((r) => String(r.code)), claims: run.results.map((r) => r.claim), stale: kept.map((r) => scopedStaleness(r, later).stale) };
}

/** What `sysprose` prints of a model, each command in a process of its own. */
export function commandLine(body: string, commands: readonly string[][]): { code: number | null; text: string }[] {
  const dir = mkdtempSync(join(tmpdir(), 'one-reading-'));
  try {
    const file = join(dir, 'm.sysml');
    writeFileSync(file, `package P { ${NAMES} ${body} }`);
    return commands.map(([name, ...flags]) => {
      const r = spawnSync('npx', ['tsx', resolve('scripts/sysprose.ts'), name!, file, ...flags], { encoding: 'utf8', maxBuffer: 1 << 25 });
      return { code: r.status, text: r.stdout };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
