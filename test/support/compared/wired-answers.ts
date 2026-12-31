/**
 * What every command says of things that something is said of from around them, against ../independent/wired-models: `check`, `verify` by
 * both engines, `consistency` with the numbers released and at them, `bounds` with the requirements and without, `refine`, `fault-tree` and
 * Solve. And in place of a sample of the ways, a count: each statement drawn is in a row of the thing it is said of, or told as not read.
 *
 * Each model is asked by itself: one that contradicts itself, or that asserts what is not read, leaves whatever is beside it open.
 */
import { ModelApi } from '../../../src/api/sdk';
import { boundsReport, consistencyReport, faultTreeReport, refinementReport, verifyModel } from '../../../src/api/verification';
import { satisfiedReading } from '../../../src/semantics/path-values';
import { preparedFor, unreadOf } from '../../../src/semantics/there-is';
import { type Answer, wiredModel } from '../independent/wired-models';
import { Tally, loaded, packageOf, type Compared, type Seeds } from './compared';

const OPEN = new Set(['unknown', 'inconclusive']);

/** `parts`: what is asked, all of it unless told otherwise. */
export async function compareWired(seeds: Seeds, parts: readonly string[] = ['check', 'verify', 'consistency', 'bounds', 'refine', 'solve', 'count']): Promise<Compared> {
  const tally = new Tally('said from around');
  const isAsked = new Set(parts);
  for await (const { model, drawn } of loaded(seeds, 1, (seed) => ({ ...wiredModel(seed), group: 'alone' }), tally)) {
    for (const [seed, m] of drawn) {
      const pack = `${packageOf(seed)}::`;
      const short = (name: string): string => name.replaceAll(pack, '');
      const split = (name: string): { row: string; place?: string } => {
        const [row, place] = short(name).split(' in ');
        return { row: row!.replace(/::«ConstraintUsage».*$/, ''), ...(place === undefined ? {} : { place: place.replace(/ \(.*/, '').replaceAll('::', '.') }) };
      };
      const answers: Answer[] = [];
      const api = new ModelApi(model);
      if (isAsked.has('check')) for (const c of api.checkConstraints()) {
        const { row } = split(model.qualifiedName(c.id));
        answers.push({ command: 'check', word: c.result, row }, ...(c.instances ?? []).map((i): Answer => ({ command: 'check', word: i.result, row, place: short(i.context).replaceAll('::', '.') })));
      }
      if (isAsked.has('verify')) for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) answers.push({ command: engine, word: r.claim, ...split(r.clause.qualifiedName) });
      if (isAsked.has('consistency')) for (const withValues of [false, true]) for (const g of (await consistencyReport(model, { withValues })).groups) {
        answers.push({ command: 'consistency', word: g.outcome, asked: g.requirements.map((r) => short(r.qualifiedName)), withValues });
      }
      if (isAsked.has('bounds')) for (const measure of m.measures) for (const asked of [false, true]) for (const b of (await boundsReport(model, { measure: `${pack}${measure}`, sense: 'both', withRequirements: asked })).bounds) {
        answers.push({ command: 'bounds', word: b.outcome, measure, sense: b.sense, asked, ...(b.value === undefined ? {} : { value: Number(b.value) }) });
      }
      if (isAsked.has('refine')) {
        for (const g of (await refinementReport(model)).groups) answers.push({ command: 'refine', word: g.outcome });
        for (const g of (await faultTreeReport(model)).groups) answers.push({ command: 'fault-tree', word: g.outcome });
      }
      if (isAsked.has('solve')) {
        const solved = api.solveFeasible();
        if (solved.decided) answers.push({ command: 'solve', word: solved.feasible ? 'feasible' : 'not feasible' }); else tally.open('open, solve');
      }
      for (const a of answers) {
        const how = `${a.command}${'withValues' in a && a.withValues ? ', at values' : ''}${'measure' in a && a.asked ? ', with requirements' : ''}`;
        if (OPEN.has(a.word)) { tally.open(`open, ${how}`); continue; }
        const isRight = m.right(a);
        if (isRight === undefined) tally.bump(`not judged, ${how}`); else tally.definite(`definite, ${how}`);
        if (isRight === false) tally.wrong(seed, `NOT SO: ${how}`, JSON.stringify(a), `${m.ways.join('; ')}\n${m.text}`);
      }
      if (isAsked.has('count')) for (const s of m.said) {
        // Of the thing by itself: what a row of it says, by name, and what is told as not read of it.
        const thing = { name: `${pack}${s.of}` };
        const reading = satisfiedReading(model);
        const [prepared] = preparedFor(reading, [{ thing, how: {} }]);
        const { unread, why } = unreadOf(reading, thing, {}, prepared);
        const said = [...(prepared?.assertions ?? []), ...(prepared?.beside.assertions ?? [])].map((x) => x.assertion.name);
        const has = (names: readonly string[]): boolean => names.some((n) => s.names.some((w) => new RegExp(`(?:^|[^A-Za-z0-9_])${w}(?![A-Za-z0-9_])`).test(n)));
        const how = has(said) ? 'in a row of the thing' : has(unread.map((r) => `${r.qualifiedName} ${r.detail}`)) || (why !== undefined && has([why])) ? 'told as not read' : unread.length > 0 || why !== undefined ? 'nothing certain is said, and it is not told' : undefined;
        tally.bump(`count: ${how ?? 'NEITHER'}`);
        if (how === undefined) tally.wrong(seed, `NEITHER READ NOR TOLD: ${s.way}`, `${s.of}: ${s.names.join(', ')}; rows ${said.join(' | ')}`, m.text);
      }
    }
  }
  return tally.result;
}
