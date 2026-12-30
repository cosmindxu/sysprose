/**
 * WHAT A CHECK OF THE VALUES DOES NOT SAY. A relation is worked out at the values the names in it have. Where such a name stands for
 * something that has another value there, a part that is another one as well or a port of a special, the word would be of the wrong
 * number. The account of the worklist finds these ({@link ./account}, rule A3); `verify` leaves them undecided, and so does a check.
 * And where a flow carries a value to one that is read, a word may be right before it does and wrong after ({@link ./value-flows}).
 * Where a relation is asked in a place for what is said there alone (rule A2), and no value of it is worked out there, one line says so.
 */
import { drain, type ElementId, type Model, type Steps } from '@core/index';
import { misreadSteps } from './account';
import { checkConstraintsSteps, checkRowId, checksByRow, type ConstraintCheck } from './evaluate-model';
import { obligationsOf, obligationsSteps, type Obligation } from './obligations';
import { flowSentence, flowsAsEqualities } from './value-flows';

type Reading = NonNullable<ConstraintCheck['instances']>[number];
const isDecided = (c: Pick<ConstraintCheck, 'result'>): boolean => c.result !== 'unknown';

/** The checks of a sweep over the reading `model`, each undecided that rests on something another statement takes the place of, or on when a flow carries its value. */
export function withheldChecks(model: Model, checks: ConstraintCheck[]): ConstraintCheck[] {
  return drain(withheldChecksSteps(model, checks));
}
/** The same in steps, for a page that goes on meanwhile. */
export function* withheldChecksSteps(model: Model, checks: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  if (!checks.some((c) => c.conflict === undefined && (isDecided(c) || (c.instances ?? []).some(isDecided)))) return checks;
  try {
    return yield* withheld(model, checks);
  } catch (e) {
    // What is broken is still said; that something holds is not, where this was not looked at.
    const why = notLookedAt(e);
    const holds = (c: Pick<ConstraintCheck, 'result'>): string | undefined => (c.result === 'satisfied' ? why : undefined);
    return left(model, checks, holds, (_, i) => holds(i));
  }
}

/** `row`, undecided, for the reason given. */
export type Undecided<R> = (row: R, why: string) => R;

/**
 * The rows of a reader that solves for values, by the same rule: undecided where it is misread, and where it reads otherwise with the
 * flows as equalities. `again`: its rows over another reading, by the same ids. A row that is undecided stays as it is.
 */
export function* withheldRowsSteps<R extends { id: string; result: ConstraintCheck['result'] }>(model: Model, rows: R[], again: (equal: Model) => Steps<R[]>, undecided: Undecided<R>): Steps<R[]> {
  if (!rows.some(isDecided)) return rows;
  try {
    const why = yield* misreadSteps(model, yield* obligationsSteps(model, { places: true }, true), true);
    yield;
    const its = why.size === 0 ? rows : rows.map((r) => (isDecided(r) && why.has(r.id) ? undecided(r, why.get(r.id)!) : r));
    const equal = flowsAsEqualities(model);
    if (equal === undefined || !its.some(isDecided)) return its;
    const others = new Map((yield* again(equal)).map((r) => [r.id, r.result]));
    let all: readonly Obligation[] | undefined;
    return its.map((r) => {
      if (!isDecided(r) || others.get(r.id) === r.result) return r;
      all ??= obligationsOf(equal);
      return undecided(r, flowSentence(model, { all, rows: all.filter((o) => o.element.id === r.id) }));
    });
  } catch (e) {
    return rows.map((r) => (r.result === 'satisfied' ? undecided(r, notLookedAt(e)) : r));
  }
}

const notLookedAt = (e: unknown): string => `what may stand in the place of what this reads was not looked at (${e instanceof Error ? e.name : 'an error'}): a failure of this tool, reported, not dropped`;

function* withheld(model: Model, checks: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  yield;
  const rows = yield* obligationsSteps(model, { places: true }, true);
  yield;
  const why = yield* misreadSteps(model, rows, true);
  yield;
  const its = why.size === 0 ? checks : left(model, checks, (c) => why.get(c.id), (c, i) => why.get(checkRowId(c, i)) ?? (i.elementId === undefined ? undefined : why.get(`${c.id}@${i.elementId}`)));
  const equal = flowsAsEqualities(model);
  if (equal === undefined) return withPlaces(its, rows);
  const others = checksByRow(yield* checkConstraintsSteps(equal));
  let all: readonly Obligation[] | undefined;
  // One that has no row of its own there reads as the relation does where it is written.
  const differs = (id: string, c: Pick<ConstraintCheck, 'result'>, of = id): string | undefined => {
    if ((others.get(id) ?? others.get(of))?.result === c.result) return undefined;
    all ??= obligationsOf(equal);
    return flowSentence(model, { all, rows: all.filter((r) => r.element.id === id) });
  };
  return withPlaces(left(model, its, (c) => (c.conflict === undefined ? differs(c.id, c) : undefined), (c, i) => differs(checkRowId(c, i), i, c.id)), rows);
}

/** `checks`, and with each that is decided the places it is asked in and not worked out: in one line, however many. A place that reads as another one does is said there. */
function withPlaces(checks: ConstraintCheck[], rows: readonly Obligation[]): ConstraintCheck[] {
  const has = checksByRow(checks);
  const open = new Map<ElementId, Obligation[]>();
  for (const r of rows) {
    if (r.ofPlace !== true || r.instance === undefined || has.has(r.element.id) || has.has(r.instance.sameAs ?? '')) continue;
    open.set(r.instance.baseId, [...(open.get(r.instance.baseId) ?? []), r]);
  }
  if (open.size === 0) return checks;
  return checks.map((c) => {
    const its = c.conflict === undefined && isDecided(c) ? open.get(c.id) : undefined;
    if (its === undefined) return c;
    const places = [...new Set(its.map((r) => r.element.qualifiedName.slice(r.element.qualifiedName.lastIndexOf(' in ') + 4)))];
    const first = its[0]!;
    const why = first.encodable === true ? 'no value of what it reads is worked out there' : first.encodable.detail;
    const more = places.length === 1 ? '' : `. The same is so in ${places.length - 1} more place${places.length > 2 ? 's' : ''}: ${places.slice(1, 6).join(', ')}${places.length > 6 ? ', …' : ''}`;
    const { contextId } = first.instance!;
    return {
      ...c,
      instances: [...(c.instances ?? []), { contextId, context: places[0]!, featureId: contextId, qualifiedName: places[0]!, bindings: [], result: 'unknown', message: `Could not evaluate: ${why}${more}`, instance: places[0]! }],
    };
  });
}

/** `checks` with no word where `own`, or for one thing it is read in `there`, says why not. */
function left(model: Model, checks: ConstraintCheck[], own: (c: ConstraintCheck) => string | undefined, there: (c: ConstraintCheck, i: Reading) => string | undefined): ConstraintCheck[] {
  return checks.map((c) => {
    const why = isDecided(c) ? own(c) : undefined;
    const instances = c.instances?.map((i): Reading => {
      const its = isDecided(i) ? there(c, i) : undefined;
      if (its === undefined) return i;
      return { ...i, result: 'unknown', message: `${model.qualifiedName(c.id)} (${i.expression ?? c.expression}) could not be evaluated for ${i.context}: ${its}`, detail: `Could not evaluate: ${its}` };
    });
    if (why === undefined && instances?.every((i, n) => i === c.instances![n]) !== false) return c;
    return { ...c, ...(why === undefined ? {} : { result: 'unknown' as const, message: `Could not evaluate: ${why}` }), ...(instances === undefined ? {} : { instances }) };
  });
}
