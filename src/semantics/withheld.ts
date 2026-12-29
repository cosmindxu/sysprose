/**
 * WHAT A CHECK OF THE VALUES DOES NOT SAY. A relation is worked out at the values the names in it have. Where such a name stands for
 * something that has another value there, a part that is another one as well or a port of a special, the word would be of the wrong
 * number. The account of the worklist finds these ({@link ./account}, rule A3); `verify` leaves them undecided, and so does a check.
 */
import type { Model } from '@core/index';
import { misread } from './account';
import { checkRowId, type ConstraintCheck } from './evaluate-model';
import { obligationsOf } from './obligations';

/** The checks of a sweep over the reading `model`, each undecided that rests on something another statement takes the place of. */
export function withheldChecks(model: Model, checks: ConstraintCheck[]): ConstraintCheck[] {
  const isDecided = (c: Pick<ConstraintCheck, 'result'>): boolean => c.result !== 'unknown';
  if (!checks.some((c) => c.conflict === undefined && (isDecided(c) || (c.instances ?? []).some(isDecided)))) return checks;
  const why = misread(model, obligationsOf(model, {}, true), true);
  if (why.size === 0) return checks;
  return checks.map((c) => {
    const own = isDecided(c) ? why.get(c.id) : undefined;
    const instances = c.instances?.map((i) => {
      const its = isDecided(i) ? (why.get(checkRowId(c, i)) ?? (i.elementId === undefined ? undefined : why.get(`${c.id}@${i.elementId}`))) : undefined;
      if (its === undefined) return i;
      const detail = `Could not evaluate: ${its}`;
      return { ...i, result: 'unknown' as const, message: `${model.qualifiedName(c.id)} (${i.expression ?? c.expression}) could not be evaluated for ${i.context}: ${its}`, detail };
    });
    if (own === undefined && instances?.every((i, n) => i === c.instances![n]) !== false) return c;
    return { ...c, ...(own === undefined ? {} : { result: 'unknown' as const, message: `Could not evaluate: ${own}` }), ...(instances === undefined ? {} : { instances }) };
  });
}
