/**
 * All that any command says for certain of one small model: what is undecided is left out, so that a list of these words is the whole of
 * what the tool claims of it.
 */
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, composeReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../src/api/verification';
import { loadModelText } from '../../src/text/load';

export interface Ask {
  /** `bounds` of these values, with the requirements and without. */
  bounds?: string[];
  /** `verify` with these numbers free. */
  free?: string[];
  solve?: boolean;
  /** `refine`, `contracts --compose` and `fault-tree`. */
  refine?: boolean;
}

const OPEN = new Set(['unknown', 'inconclusive', 'open', 'undecided']);
const short = (name: string): string => name.replace(/::«ConstraintUsage»/g, '').replace(/P::/g, '');

export async function certain(body: string, { bounds = [], free = [], solve = false, refine = false }: Ask = {}): Promise<string[]> {
  const { model, report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  if (model === undefined || report.diagnostics.some((d) => d.severity === 'error' && d.ruleId === 'parse')) throw new Error('not loaded');
  const out: string[] = [];
  const say = (command: string, word: string, of: string): void => { if (!OPEN.has(word)) out.push(`${command}: ${word} ${short(of)}`.trim()); };
  const api = new ModelApi(model);
  for (const c of api.checkConstraints()) {
    say('check', c.result, model.qualifiedName(c.id));
    for (const i of c.instances ?? []) say('check', i.result, `${model.qualifiedName(c.id)} in ${i.context ?? ''}`);
  }
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) say(engine, r.claim, r.clause.qualifiedName);
  if (free.length > 0) for (const r of (await verifyModel(model, { engine: 'smt', free })).results) say('free', r.claim, r.clause.qualifiedName);
  for (const withValues of [false, true]) for (const g of (await consistencyReport(model, { withValues })).groups) say(withValues ? 'at values' : 'consistency', g.outcome, g.subject?.typeQualifiedName ?? '');
  for (const measure of bounds) for (const withRequirements of [false, true]) {
    for (const b of (await boundsReport(model, { measure, sense: 'both', withRequirements })).bounds) say(`${withRequirements ? 'bounds asked' : 'bounds'} ${measure.replace(/P::/g, '')}`, b.outcome, `${b.sense} ${b.value ?? ''}`);
  }
  if (refine) {
    for (const g of (await refinementReport(model)).groups) say('refine', g.outcome, g.system?.qualifiedName ?? '');
    for (const r of (await composeReport(model)).result?.rows ?? []) say('compose', r.outcome, `${r.assumption.qualifiedName}${r.part === null ? '' : ` in ${r.part.qualifiedName}`}`);
    for (const g of (await faultTreeReport(model)).groups) say('fault-tree', g.outcome, `${g.top.qualifiedName} ${g.cutSets.map((c) => c.events.map(short).join('+')).join(', ')}`);
  }
  if (solve) { const s = api.solveFeasible(); if (s.decided) out.push(`solve: ${s.feasible ? '' : 'not '}feasible`); }
  return out;
}
