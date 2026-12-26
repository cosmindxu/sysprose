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
  return /^(satisfied|holds|proved|holds-at-values|true|pass)$/.test(w) ? 'T' : /^(violated|refuted|false|fail)$/.test(w) ? 'F' : '-';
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

function reached(model: Model): (string | undefined)[] {
  return reachReport(model, {}).machines[0]!.states.reachable.map((s) => s.name);
}

/** The relation as a constraint, a value, a proof goal, a guard and an `if`. */
export async function askEverywhere({ beside = '', holds, relation }: Way): Promise<Record<string, Truth>> {
  const got: Record<string, Truth> = {};
  const m = await load(`${beside} part h { ${holds} attribute probe : Boolean = ${relation}; constraint k { ${relation} } }`);
  const [k, probe] = [named(m, 'k').id, named(m, 'probe').id];
  got.check = truthOf(new ModelApi(m).checkConstraints().find((c) => c.id === k)?.result);
  const value = evaluateFeatureValue(m, probe);
  got.value = truthOf('value' in value ? value.value : undefined);
  got.table = truthOf(evaluateModel(m).values.get(probe));
  got.solver = truthOf(checkConstraintsNumeric(m).find((c) => c.id === k)?.result);
  got.constraints = truthOf(constraintReport(m).constraints.find((c) => c.id === k)?.result);
  const analysis = analysisReport(m);
  if (analysis.violations.some((v) => v.element.id === k)) got.analysis = 'F';
  const design = solveFeasible(m);
  // `feasible` with a value left open says a design exists, which is no answer to the relation.
  if (design.decided && design.violations.some((v) => v.id === k)) got.feasible = 'F';
  const bounded = await load(`${beside} part h { ${holds} attribute asked : Real; assert constraint { asked == if ${relation} ? 1.0 else 2.0 } }`);
  const at = (await boundsReport(bounded, { measure: 'P::h::asked', sense: 'both' })).bounds.map((b) => Number(b.value));
  got.bounds = at.length === 2 && at[0] === at[1] ? either(at[0] === 1, at[0] === 2) : '-';
  const goal = await load(`${beside} requirement k { ${holds} require constraint { ${relation} } }`);
  for (const engine of ['smt', 'literal'] as const) got[engine] = truthOf((await verifyModel(goal, { engine })).results[0]?.claim);
  const machine = await load(`${beside} part h { ${holds} exhibit state st { entry; then off; state off; state yes; state no;
    transition first off accept go if ${relation} then yes; transition first off accept stop if not (${relation}) then no; } }`);
  const st = named(machine, 'st').id;
  const after = (trigger: string): (string | undefined)[] => namesOf(machine, runStateMachine(machine, st, [trigger]).visited);
  got.run = either(after('go').includes('yes'), after('stop').includes('no'));
  got.reach = either(reached(machine).includes('yes'), reached(machine).includes('no'));
  const action = await load(`${beside} part h { ${holds} action ac { attribute got : Integer := 0; first start;
    then if ${relation} { assign got := 1; } else { assign got := 2; } then done; } }`);
  got.action = branchTaken(action);
  return got;
}

function branchTaken(model: Model): Truth {
  const got = runActionFlow(model, named(model, 'ac').id).valueStore.get('got');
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
export async function askMachine({ beside = '', holds = '', inside = '', does = '', root = 'entry; then a;', state = '', relation }: RunCase): Promise<Record<string, Truth>> {
  const general = /\bpart def A\b/.test(beside) ? ' : A' : '';
  const m = await load(`${beside} part h${general} { ${holds} exhibit state st { ${inside} constraint k { ${relation} }
    ${root} state a; state b { ${state} } state yes; state no; transition first a accept go ${does} then b;
    transition first b accept ask if ${relation} then yes; transition first b accept ask if not (${relation}) then no; } }`);
  const st = named(m, 'st').id;
  const script = ['go', 'ask'];
  const end = (names: readonly (string | undefined)[]): Truth => either(names.includes('yes'), names.includes('no'));
  const trace = simulateStateMachine(m, st, script.map((event) => ({ event })));
  const session = new SimulationSession(m, st);
  for (const e of script) session.inject(e);
  return {
    run: end(namesOf(m, runStateMachine(m, st, script).visited)),
    behaviour: end(executeBehavior(m, st, { triggers: script }).steps.map((s) => s.name)),
    simulation: end(namesOf(m, trace.finalStates)),
    constraint: truthOf(trace.samples.at(-1)!.constraints.find((c) => c.name === 'k')?.status),
    session: end(namesOf(m, session.toTrace().finalStates)),
    // The report offers each event once, in the order written: `go`, then `ask`.
    report: end(namesOf(m, simulationReport(m, 'st').trace?.finalStates ?? [])),
    reach: end(reached(m)),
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
export async function askReports({ beside = '', holds, relation }: Way): Promise<Record<string, Truth>> {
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
  const runs = await load(`${beside} part h { ${holds} constraint k { ${relation} } action ac { attribute got : Integer := 0; first start; then if ${relation} { assign got := 1; } else { assign got := 2; } then done; }
    exhibit state st { constraint c { ${relation} } entry; then off; state off; state on; transition first off accept go then on; } }
    part def Q { attribute q : Real = 1.0; } part def Fam { ${holds} variation part pt : Q { variant part va; variant part vb; } assert constraint kf { (${relation}) and pt.q > 0.0 } }`);
  got.family = truthOf(variabilityReport(runs).owners[0]?.evaluations[0]?.verdict);
  const store = executionReport(runs).actionFlows.find((a) => a.action.id === named(runs, 'ac').id)?.valueStore.got;
  got.execution = either(store === 1, store === 2);
  got.simulation = truthOf(simulationReport(runs, named(runs, 'st').id).trace?.samples.at(-1)?.constraints.find((c) => c.name === 'c')?.status);
  const rest = new SysmlApiServer(runs).apiFetch('GET', '/analytics/constraints').body as ReturnType<typeof constraintReport>;
  got.rest = truthOf(rest.constraints.find((c) => c.id === named(runs, 'k').id)?.result);
  return got;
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

/** Requirements read in each instance: the claim of each reading, what is written of it, and what an edit leaves standing. */
export async function askInstances(body: string, edited: string): Promise<{ claims: string[]; readings: string[]; carried: string[]; status: string[]; after: boolean[]; same: boolean[] }> {
  const m = await load(body);
  const run = await verifyModel(m, { engine: 'smt' });
  const readings = modelReadings(m);
  const carried = perInstanceReadings(m, run.records, readings).map((r) => (r === undefined ? '-' : `${m.qualifiedName(r.requirement.id)} in ${r.facet.reading}`));
  const later = await load(edited);
  const again = await load(body);
  const carrying = m.clone();
  attachEvidence(carrying, run.records);
  return {
    claims: run.results.map((r) => `${r.requirement?.qualifiedName} ${r.claim}`),
    readings: [...readings()].flatMap(([id, all]) => [...all].map((r) => `${m.qualifiedName(id)} in ${r}`)).sort(),
    carried,
    status: evidenceStatus(carrying).rows.map((r) => `${r.qualifiedName} ${r.verdict}`),
    after: run.records.map((r) => scopedStaleness(r, later).stale),
    same: run.records.map((r) => scopedStaleness(r, again).stale),
  };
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
export async function askApplied(body: string): Promise<Record<string, Truth[]>> {
  const m = await load(body);
  const required = (r: { id: string }): boolean => m.get(r.id.split('@')[0]!)?.attrs.requirementRole !== 'assume';
  const smt = await verifyModel(m, { engine: 'smt' });
  const carrying = m.clone();
  attachEvidence(carrying, smt.records);
  const claim = (c: string): Truth => either(c === 'proved' || c === 'holds-at-values', c === 'refuted');
  return {
    check: new ModelApi(m).checkConstraints().filter(required).flatMap((c) => [c.result, ...(c.instances ?? []).map((i) => i.result)]).map(truthOf),
    solver: checkConstraintsNumeric(m).filter(required).map((c) => truthOf(c.result)),
    smt: smt.results.map((r) => claim(r.claim)),
    literal: (await verifyModel(m, { engine: 'literal' })).results.map((r) => claim(r.claim)),
    evidence: evidenceStatus(carrying).rows.map((r) => truthOf(r.verdict)),
    // That the set can hold is an answer where the clause is false: it cannot.
    consistency: (await consistencyReport(m, { withValues: true })).groups.map((g) => either(g.outcome === 'consistent', g.outcome === 'inconsistent')),
  };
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
