/**
 * WHAT A CHECK OF THE VALUES DOES NOT SAY. A relation is worked out at the values the names in it have. Where such a name stands for
 * something that has another value there, a part that is another one as well or a port of a special, the word would be of the wrong
 * number. The account of the worklist finds these ({@link ./account}, rule A3); `verify` leaves them undecided, and so does a check.
 * And where a flow carries a value to one that is read, a word may be right before it does and wrong after ({@link ./value-flows}).
 */
import { drain, type Model, type Steps } from '@core/index';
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
    const why = `what may stand in the place of what this reads was not looked at (${e instanceof Error ? e.name : 'an error'}): a failure of this tool, reported, not dropped`;
    const holds = (c: Pick<ConstraintCheck, 'result'>): string | undefined => (c.result === 'satisfied' ? why : undefined);
    return left(model, checks, holds, (_, i) => holds(i));
  }
}

function* withheld(model: Model, checks: ConstraintCheck[]): Steps<ConstraintCheck[]> {
  yield;
  const rows = yield* obligationsSteps(model, {}, true);
  yield;
  const why = yield* misreadSteps(model, rows, true);
  yield;
  const its = why.size === 0 ? checks : left(model, checks, (c) => why.get(c.id), (c, i) => why.get(checkRowId(c, i)) ?? (i.elementId === undefined ? undefined : why.get(`${c.id}@${i.elementId}`)));
  const equal = flowsAsEqualities(model);
  if (equal === undefined) return its;
  const others = checksByRow(yield* checkConstraintsSteps(equal));
  let all: readonly Obligation[] | undefined;
  const differs = (id: string, c: Pick<ConstraintCheck, 'result'>): string | undefined => {
    if (others.get(id)?.result === c.result) return undefined;
    all ??= obligationsOf(equal);
    return flowSentence(model, { all, rows: all.filter((r) => r.element.id === id) });
  };
  return left(model, its, (c) => (c.conflict === undefined ? differs(c.id, c) : undefined), (c, i) => differs(checkRowId(c, i), i));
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
