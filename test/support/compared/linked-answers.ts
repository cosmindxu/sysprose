/**
 * What every command says of parts that are linked with each other, against ../independent/linked-models: `check`, `verify` by both
 * engines, `consistency` with the numbers released and at them, `bounds` with the requirements and without, and Solve.
 *
 * Each model is asked by itself: one that contradicts itself, or that asserts what is not read, leaves whatever is beside it open.
 */
import { ModelApi } from '../../../src/api/sdk';
import { boundsReport, consistencyReport, verifyModel } from '../../../src/api/verification';
import { type Answer, linkedModel } from '../independent/linked-models';
import { Tally, loaded, packageOf, type Compared, type Seeds } from './compared';

const OPEN = new Set(['unknown', 'inconclusive']);

export async function compareLinkedParts(seeds: Seeds): Promise<Compared> {
  const tally = new Tally('linked parts');
  for await (const { model, drawn } of loaded(seeds, 1, (seed) => ({ ...linkedModel(seed), group: 'alone' }), tally)) {
    for (const [seed, m] of drawn) {
      const pack = `${packageOf(seed)}::`;
      const short = (name: string): string => name.replaceAll(pack, '');
      const split = (name: string): { row: string; place?: string } => {
        const [row, place] = short(name).split(' in ');
        return { row: row!.replace(/::«ConstraintUsage».*$/, ''), ...(place === undefined ? {} : { place: place.replace(/ \(.*/, '').replaceAll('::', '.') }) };
      };
      const answers: Answer[] = [];
      const api = new ModelApi(model);
      for (const c of api.checkConstraints()) {
        const { row } = split(model.qualifiedName(c.id));
        answers.push({ command: 'check', word: c.result, row }, ...(c.instances ?? []).map((i): Answer => ({ command: 'check', word: i.result, row, place: short(i.context).replaceAll('::', '.') })));
      }
      for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) answers.push({ command: engine, word: r.claim, ...split(r.clause.qualifiedName) });
      for (const withValues of [false, true]) for (const g of (await consistencyReport(model, { withValues })).groups) {
        answers.push({ command: 'consistency', word: g.outcome, type: short(g.subject?.typeQualifiedName ?? ''), asked: g.requirements.map((r) => short(r.qualifiedName)), withValues });
      }
      for (const measure of m.measures) for (const asked of [false, true]) for (const b of (await boundsReport(model, { measure: `${pack}${measure}`, sense: 'both', withRequirements: asked })).bounds) {
        answers.push({ command: 'bounds', word: b.outcome, measure, sense: b.sense, asked, ...(b.value === undefined ? {} : { value: Number(b.value) }) });
      }
      const solved = api.solveFeasible();
      if (solved.decided && solved.feasible) answers.push({ command: 'solve', word: 'feasible' });
      for (const a of answers) {
        const how = `${a.command}${'withValues' in a && a.withValues ? ', at values' : ''}${'measure' in a && a.asked ? ', with requirements' : ''}`;
        const isRight = OPEN.has(a.word) ? undefined : m.right(a);
        if (OPEN.has(a.word)) tally.open(`open, ${how}`);
        else if (isRight === undefined) tally.bump(`not judged, ${how}`);
        else tally.definite(`definite, ${how}`);
        if (isRight === false) tally.wrong(seed, `NOT SO: ${how}`, JSON.stringify(a), m.text);
      }
    }
  }
  return tally.result;
}
