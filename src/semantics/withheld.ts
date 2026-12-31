/**
 * WHAT A CHECK OF THE VALUES DOES NOT SAY. A relation is worked out at the values the names in it have. Where such a name stands for
 * something that has another value there, a part that is another one as well or a port of a special, the word would be of the wrong
 * number. The account of the worklist finds these ({@link ./account}, rule A3); `verify` leaves them undecided, and so does a check.
 * And where a flow carries a value to one that is read, a word may be right before it does and wrong after ({@link ./value-flows}).
 * Where a relation is asked in a place for what is said there alone (rule A2), and no value of it is worked out there, one line says so.
 */
import { drain, type ElementId, type Model, type Steps } from '@core/index';
import { misreadRowsSteps, type Misread } from './account';
import { checkConstraintsSteps, checkRowId, checksByRow, type ConstraintCheck } from './evaluate-model';
import { effectiveQualifiedName } from './inheritance';
import { obligationsOf, obligationsSteps, type Obligation } from './obligations';
import { readingFrom } from './path-values';
import { flowSentence, flowsAsEqualities, flowsCarried } from './value-flows';

type Reading = NonNullable<ConstraintCheck['instances']>[number];
const isDecided = (c: Pick<ConstraintCheck, 'result'>): boolean => c.result !== 'unknown';

/** The checks of a sweep over the reading `model`, each undecided that rests on something another statement takes the place of, or on when a flow carries its value. */
export function withheldChecks(model: Model, checks: ConstraintCheck[]): ConstraintCheck[] {
  return drain(withheldChecksSteps(model, checks));
}
/** The same in steps, for a page that goes on meanwhile. */
export function* withheldChecksSteps(model: Model, all: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  return atTheirNames(model, yield* decidedAlikeSteps(model, all));
}

/** What a name says of a thing by its type or in its body (./said-beside) is one more place of the relation that is written there. */
function atTheirNames(model: Model, checks: ConstraintCheck[]): ConstraintCheck[] {
  const has = new Set(checks.map((c) => c.id));
  const more = new Map<ElementId, Reading[]>();
  const rest = checks.filter((c) => {
    const { saidBy, saidOf } = model.get(c.id)?.attrs ?? {};
    if (typeof saidBy !== 'string' || typeof saidOf !== 'string' || !has.has(saidBy)) return true;
    const at = { featureId: saidOf, bindings: [], expression: c.expression };
    const place = effectiveQualifiedName(model, saidOf);
    const name = `.${place.slice(place.lastIndexOf('::') + 2)}`;
    more.set(saidBy, [...(more.get(saidBy) ?? []), { ...at, contextId: saidOf, context: place, qualifiedName: place, result: c.result, message: c.message }, ...(c.instances ?? []).map((i): Reading => ({ ...i, ...at, context: i.context + name, qualifiedName: i.context + name }))]);
    return false;
  });
  return more.size === 0 ? checks : rest.map((c) => (more.has(c.id) ? { ...c, instances: [...(c.instances ?? []), ...more.get(c.id)!] } : c));
}

function* decidedAlikeSteps(model: Model, all: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  // The number that a reference says a thing has (./said-beside) is a value, and nobody wrote a relation: it is told of where it is not so.
  const checks = all.filter((c) => c.result === 'violated' || model.get(c.id)?.attrs.saidNumber !== true);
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
    const found = yield* misreadRowsSteps(model, yield* obligationsSteps(model, { places: true }, true), true);
    yield;
    const { why } = yield* withoutOthers(model, found, new Map(rows.map((r) => [r.id, r])), function* (reading) { return new Map((yield* again(reading)).map((r) => [r.id, r])); });
    const its = why.size === 0 ? rows : rows.map((r) => (isDecided(r) && why.has(r.id) ? undecided(r, why.get(r.id)!) : r));
    const equal = flowsAsEqualities(model);
    if (equal === undefined || !its.some(isDecided)) return its;
    const others = new Map((yield* again(equal)).map((r) => [r.id, r.result]));
    const isOther = (r: R): boolean => isDecided(r) && others.get(r.id) !== r.result;
    const carried: Map<string, R['result']>[] = [];
    if (its.some(isOther)) for (const m of flowsCarried(model)) carried.push(new Map((yield* again(m)).map((r) => [r.id, r.result])));
    let all: readonly Obligation[] | undefined;
    return its.map((r) => {
      if (!isOther(r) || (carried.length > 0 && carried.every((c) => c.get(r.id) === r.result))) return r;
      all ??= obligationsOf(equal);
      return undecided(r, flowSentence(model, { all, rows: all.filter((o) => o.element.id === r.id) }));
    });
  } catch (e) {
    return rows.map((r) => (r.result === 'satisfied' ? undecided(r, notLookedAt(e)) : r));
  }
}

/**
 * `found`, without the rows that have the same word when what they read of another part alone is not said ({@link ./asked-back}): what is
 * said of that one gives them no value.
 */
function* withoutOthers(model: Model, found: Misread, words: ReadonlyMap<string, Pick<ConstraintCheck, 'result'>>, again: (reading: Model) => Steps<ReadonlyMap<string, Pick<ConstraintCheck, 'result'>>>): Steps<Pick<Misread, 'why'>> {
  const held = [...found.apart].filter(([id, a]) => a.isHeld && words.get(id) !== undefined && isDecided(words.get(id)!));
  if (held.length === 0) return found;
  const said = new Set(held.flatMap(([, a]) => a.statements));
  const others = yield* again(readingFrom(model, (m) => { for (const id of said) if (m.has(id)) m.remove(id); }));
  const same = new Set(held.flatMap(([id]) => (others.get(id)?.result === words.get(id)!.result ? [id] : [])));
  return { why: new Map([...found.why].filter(([id]) => !same.has(id))) };
}

const notLookedAt = (e: unknown): string => `what may stand in the place of what this reads was not looked at (${e instanceof Error ? e.name : 'an error'}): a failure of this tool, reported, not dropped`;

function* withheld(model: Model, checks: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  yield;
  const rows = yield* obligationsSteps(model, { places: true }, true);
  yield;
  const found = yield* misreadRowsSteps(model, rows, true);
  yield;
  const { why } = yield* withoutOthers(model, found, checksByRow(checks), function* (reading) { return checksByRow(yield* checkConstraintsSteps(reading)); });
  const its = why.size === 0 ? checks : left(model, checks, (c) => why.get(c.id), (c, i) => why.get(checkRowId(c, i)) ?? (i.elementId === undefined ? undefined : why.get(`${c.id}@${i.elementId}`)));
  const equal = flowsAsEqualities(model);
  if (equal === undefined) return withPlaces(its, rows);
  const bound = checksByRow(yield* checkConstraintsSteps(equal));
  const carried: Map<string, Pick<ConstraintCheck, 'result'>>[] = [];
  const has = checksByRow(its);
  // One that has no row of its own there reads as the relation does where it is written; and a place that has one there alone reads so here.
  const isSame = (others: ReadonlyMap<string, Pick<ConstraintCheck, 'result'>>, id: string, c: Pick<ConstraintCheck, 'result'>, of: string): boolean =>
    (others.get(id) ?? others.get(of))?.result === c.result && (id !== of || [...others].every(([x, o]) => !x.startsWith(`${id}@`) || has.has(x) || o.result === c.result));
  if ([...has].some(([id, c]) => isDecided(c) && !isSame(bound, id, c, id.replace(/@.*$/, '')))) for (const m of flowsCarried(model)) carried.push(checksByRow(yield* checkConstraintsSteps(m)));
  let all: readonly Obligation[] | undefined;
  const differs = (id: string, c: Pick<ConstraintCheck, 'result'>, of = id): string | undefined => {
    if (isSame(bound, id, c, of) || (carried.length > 0 && carried.every((others) => isSame(others, id, c, of)))) return undefined;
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
