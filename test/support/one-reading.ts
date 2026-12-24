/**
 * One relation asked of every surface that answers it: true, false or undecided. Two surfaces may differ only in that one
 * says it cannot tell. `test/integration/one-reading.integration.test.ts` runs it over ways to give a value.
 */
import { loadModelText } from '../../src/text/load';
import type { ElementId, ElementRecord, Model } from '../../src/core';
import { boundsReport, verifyModel } from '../../src/api/verification';
import { analysisReport, constraintReport, unitReport } from '../../src/api/analytics';
import { fmiVariablesOf } from '../../src/interop/fmi/model-description';
import { propagateValues } from '../../src/semantics/connectors';
import { ModelApi } from '../../src/api/sdk';
import { evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { evaluateModel, executeBehavior, runActionFlow, runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';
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
  return /^(satisfied|holds|proved|holds-at-values|true)$/.test(w) ? 'T' : /^(violated|refuted|false)$/.test(w) ? 'F' : '-';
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
export async function askMachine({ beside = '', holds = '', inside = '', does = '', state = '', relation }: RunCase): Promise<Record<string, Truth>> {
  const general = /\bpart def A\b/.test(beside) ? ' : A' : '';
  const m = await load(`${beside} part h${general} { ${holds} exhibit state st { ${inside} constraint k { ${relation} }
    entry; then a; state a; state b { ${state} } state yes; state no; transition first a accept go ${does} then b;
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
    reach: end(reached(m)),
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
