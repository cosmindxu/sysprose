/**
 * Every definite answer the checks give of one model, by what it is about, so that two texts that mean the same can be
 * compared: verdicts of requirements and constraints, values, families, links, walks, runs and properties.
 *
 * A key is the qualified name of what is asked about, without the suffixes the rewrites of `rewrites.ts` add. `?` stands
 * for an answer the tool leaves undecided.
 */
import { verifyModel, consistencyReport, refinementReport, faultTreeReport } from '../../src/api/verification';
import { checkConstraints, evaluateFeatureValue } from '../../src/semantics/evaluate-model';
import { variabilityReport } from '../../src/semantics/variability';
import { icdReport } from '../../src/semantics/icd';
import { linkBudgetReport } from '../../src/semantics/link-budgets';
import { reachReport } from '../../src/semantics/mc/explore';
import { behaviourReport } from '../../src/semantics/mc/patterns';
import { runActionFlow } from '../../src/semantics/execute';
import { RULES_BY_ID } from '../../src/validation/rules';
import type { ElementRecord, Model } from '../../src/core/index';

export type Answers = Map<string, Set<string>>;
export type Asked = 'values' | 'constraints' | 'requirements' | 'families' | 'exchanges' | 'behaviour' | 'proofs';
export const CHEAP: readonly Asked[] = ['values', 'constraints', 'requirements', 'families', 'exchanges', 'behaviour'];

/** A name as it is in the text before a rewrite. */
export const plainName = (name: string): string => name.replace(/(?:_gen|_typ)+(?!\w)/g, '');
const squash = (s: string): string => s.replace(/\s+/g, '');
/** The formula without the two `not` of `assert not constraint { not (…) }`. */
const bare = (s: string): string => squash(s).replace(/^not\(not\((.*)\)\)$/, '$1');

export async function answersOf(model: Model, asked: readonly Asked[] = CHEAP): Promise<Answers> {
  const out: Answers = new Map();
  const say = (about: string, answer: string): void => {
    const key = plainName(about);
    out.set(key, (out.get(key) ?? new Set()).add(answer));
  };
  const own = model.all().filter((e) => e.attrs.isLibrary !== true);
  const named = (e: ElementRecord): boolean => {
    for (let x: ElementRecord | undefined = e; x !== undefined; x = x.ownerId == null ? undefined : model.get(x.ownerId)) if (x.declaredName === undefined && x.ownerId != null) return false;
    return true;
  };
  const q = (id: string): string => model.qualifiedName(id);
  if (asked.includes('values'))
    for (const e of own) {
      if (e.eClass !== 'AttributeUsage' || !named(e)) continue;
      const { value } = evaluateFeatureValue(model, e.id) as { value?: unknown };
      say(`value of ${q(e.id)}`, typeof value === 'number' ? value.toPrecision(9) : typeof value === 'boolean' || typeof value === 'string' ? String(value) : '?');
    }
  if (asked.includes('constraints'))
    for (const c of checkConstraints(model)) {
      const about = `constraint ${bare(c.expression)} in ${c.ownerId === null ? '-' : q(c.ownerId)}`;
      const word = (r: string): string => (r === 'unknown' ? '?' : r);
      say(about, word(c.result));
      for (const i of c.instances ?? []) say(`${about} at ${i.context}`, word(i.result));
    }
  if (asked.includes('requirements'))
    for (const r of (await verifyModel(model, { engine: 'literal' })).results)
      say(`requirement ${r.requirement?.qualifiedName ?? '-'}: ${squash(r.expression)}`, r.claim === 'refuted' ? 'fails' : r.claim === 'proved' || r.claim.startsWith('holds') ? 'holds' : '?');
  if (asked.includes('families'))
    for (const o of variabilityReport(model).owners) {
      const a = o.status === 'read' && o.analysis?.established === true && o.constraints.every((c) => c.read) ? o.analysis : undefined;
      say(`family ${o.name}`, a === undefined ? '?' : a.void ? 'void' : a.configurations.map((c) => c.map((v) => plainName(v).split('::').pop()!).sort().join('+')).sort().join(' '));
      for (const c of o.configurations) say(`configuration ${c.name} of ${o.name}`, ['holds', 'violated', 'invalid'].includes(c.status) ? c.status : '?');
    }
  if (asked.includes('exchanges')) {
    for (const r of icdReport(model).rows) say(`exchange ${r.connection}`, r.status === 'UNJUDGED' ? '?' : `${r.status} ${[...r.carries].sort().join(',')}`);
    for (const r of (await linkBudgetReport(model)).rows) say(`link ${r.link}`, r.verdict === 'proved' || r.verdict === 'refuted' ? r.verdict : '?');
    for (const f of RULES_BY_ID.get('connection-compatibility')!.run(model)) if (f.severity !== 'info' && f.elementId !== undefined) say(`ends of ${q(f.elementId)}`, 'do not conform');
  }
  if (asked.includes('behaviour')) {
    for (const w of reachReport(model).machines) {
      const names = (some: readonly { name: string }[]): string => some.map((s) => plainName(s.name)).sort().join(' ');
      const about = `machine ${w.machine.qualifiedName}`;
      say(`${about}: reachable`, w.exhaustive ? names(w.states.reachable.filter((s) => s.name !== w.machine.name)) : '?');
      say(`${about}: never`, w.exhaustive ? names(w.states.unreachable) : '?');
      say(`${about}: deadlocks`, w.exhaustive && w.deadlocksWithheld.length === 0 ? String(w.deadlocks.length) : '?');
      for (const p of behaviourReport(model, { machineId: w.machine.id }).properties) say(`${about}: ${squash(p.sentence)}`, p.claim === 'inconclusive' ? '?' : p.claim);
    }
    for (const e of own) {
      if (e.eClass !== 'ActionUsage' && e.eClass !== 'ActionDefinition') continue;
      const owner = e.ownerId == null ? undefined : model.get(e.ownerId);
      if (!named(e) || owner === undefined || /Action|State|Transition/.test(owner.eClass)) continue;
      const run = runActionFlow(model, e.id);
      say(`run of ${q(e.id)}`, !run.complete || (run.unread?.length ?? 0) > 0 ? '?' : JSON.stringify([...run.valueStore].filter(([, v]) => typeof v === 'number' || typeof v === 'boolean').sort()));
    }
  }
  if (asked.includes('proofs')) {
    for (const r of (await verifyModel(model, { engine: 'smt' })).results) say(`proof ${r.requirement?.qualifiedName ?? '-'}: ${squash(r.expression)}`, r.claim === 'refuted' ? 'fails' : r.claim === 'proved' || r.claim === 'holds-at-default' ? 'proved' : '?');
    for (const g of (await consistencyReport(model)).groups) say(`together ${[...new Set(g.requirements.map((r) => plainName(r.qualifiedName)))].sort().join(' ')}`, g.outcome === 'inconclusive' ? '?' : g.outcome);
    for (const g of (await refinementReport(model)).groups) say(`refinement of ${g.system.qualifiedName} at ${g.part?.qualifiedName ?? '-'}`, g.outcome === 'inconclusive' ? '?' : g.outcome);
    for (const g of (await faultTreeReport(model)).groups) say(`fault tree of ${g.top.qualifiedName} at ${g.part?.qualifiedName ?? '-'}`, ['cut-sets', 'no-cut-set', 'top-event-open'].includes(g.outcome) ? g.outcome : '?');
  }
  return out;
}

export interface Compared { same: number; undecided: number; silent: string[]; wrong: string[] }

/** Two texts of one meaning: wrong where both are definite of one thing and differ; silent where one says nothing of it at all. */
export function compareAnswers(plain: Answers, other: Answers): Compared {
  const out: Compared = { same: 0, undecided: 0, silent: [], wrong: [] };
  for (const key of new Set([...plain.keys(), ...other.keys()])) {
    const [a, b] = [plain.get(key), other.get(key)];
    if (a === undefined || b === undefined) { if ([...(a ?? b)!].some((x) => x !== '?')) out.silent.push(`${key}: ${[...(a ?? b)!].join(' | ')} ${a === undefined ? 'only in the rewritten text' : 'only in the plain text'}`); continue; }
    const [da, db] = [[...a].filter((x) => x !== '?'), [...b].filter((x) => x !== '?')];
    if (da.length === 0 || db.length === 0) { out.undecided++; continue; }
    const agree = a.size === da.length && b.size === db.length ? da.length === db.length && da.every((x) => b.has(x)) : da.some((x) => b.has(x));
    if (agree) out.same++;
    else out.wrong.push(`${key}: ${[...a].join(' | ')} against ${[...b].join(' | ')} in the rewritten text`);
  }
  return out;
}
