/**
 * What a check at the values comes to for the CONSTRAINT it reads: whether a relation that is false is one the model asks for,
 * and how many of a model's constraints are violated, not judged, not asked for, or hold.
 *
 * `checkConstraints` evaluates every relation as it is written, and a relation can be false where nothing is broken:
 *
 *  - an `assume` that does not hold is a condition that is not met, and no fault;
 *  - a `require` beside it is not asked for there (SysML v2 `RequirementCheck`: the assumptions imply the constraints), and
 *    where an assumption could not be evaluated it is not known whether it is;
 *  - a constraint of an ABSTRACT definition is read at a default there. Nothing is an instance of that definition alone, so
 *    where each of its specials gives another value the default is the value of nothing, and each special is judged by itself.
 *
 * {@link asAsked} says so on the check, as an `unknown` with the reason. `verify` reads the assumptions the same way.
 */
import { isUsage, type ElementId, type Model } from '@core/index';
import { answerCounts, answerOfConstraint, type AnswerCounts, type Answered } from './answer';
import { askedChecks, askedRows } from './asked-of';
import { sharedDefinitions } from './defining-equation';
import { readPremise } from './engines/literal';
import { checkConstraints, checkRowId, checksByRow, type ConstraintCheck, type SpecialisationInstance } from './evaluate-model';
import { generalizationsOf } from './inheritance';
import { checksOfRows, obligationsOf, premisesOf, type Obligation } from './obligations';

const roleOf = (model: Model, check: Pick<ConstraintCheck, 'id'>): unknown => model.get(check.id)?.attrs.requirementRole;

/** Of a definition that is abstract, the specials that are read there by themselves, if each one that can have instances is. */
function specialsReadApart(model: Model, check: ConstraintCheck): string[] | undefined {
  const owner = check.ownerId === null ? undefined : model.get(check.ownerId);
  if (owner === undefined || owner.attrs.isAbstract !== true || isUsage(owner.eClass)) return undefined;
  const read = new Map((check.instances ?? []).filter((i) => i.instance === undefined && i.generic !== true).map((i) => [i.contextId, i.context]));
  if (read.size === 0) return undefined;
  const concrete = sharedDefinitions(model).specialisersOf(owner.id).filter((s) => s.attrs.isAbstract !== true && s.attrs.isLibrary !== true && s.attrs.implicit !== true);
  const apart = (id: ElementId): boolean => read.has(id) || generalizationsOf(model, id).some((g) => g.id !== owner.id && read.has(g.id));
  return concrete.length > 0 && concrete.every((s) => apart(s.id)) ? [...read.values()] : undefined;
}

const someOf = (names: readonly string[]): string => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`;

/** Why a constraint that is false where an abstract definition writes it is false of nothing: `check` and `verify` say the same. */
export function falseAtAbstractDefault(model: Model, check: ConstraintCheck): string | undefined {
  const specials = specialsReadApart(model, check);
  if (specials === undefined) return undefined;
  return `it is false at the default of \`${model.get(check.ownerId!)?.declaredName ?? 'its owner'}\`, which is abstract: each special gives another value and is judged by itself (${someOf(specials)})`;
}

/** The checks, with each relation that is false and not asked for `unknown`, and why ({@link ConstraintCheck.notAsked}). */
export function asAsked(model: Model, made: ConstraintCheck[]): ConstraintCheck[] {
  const checks = askedChecks(model, made);
  const violated = (c: ConstraintCheck): boolean => c.result === 'violated' || (c.instances ?? []).some((i) => i.result === 'violated');
  if (!checks.some(violated)) return checks;
  // The assumptions a clause stands under are those of the worklist `verify` judges; it is built only where there are some.
  const assumes = model.ofKind('ConstraintUsage', 'RequirementUsage').some((c) => c.attrs.requirementRole === 'assume' && c.attrs.isLibrary !== true);
  let read: { why: (rowId: string) => string | undefined } | undefined;
  const premises = (): NonNullable<typeof read> => {
    if (read !== undefined) return read;
    const rows = askedRows(model, obligationsOf(model));
    const byRow = checksOfRows(checksByRow(checks), rows);
    // One check may be the word on several rows, one for each part it is asked of that reads it alike.
    const at = new Map<string, Obligation[]>();
    for (const r of rows) if (r.role === 'obligation') for (const id of new Set([r.element.id, r.instance?.sameAs ?? r.element.id])) at.set(id, [...(at.get(id) ?? []), r]);
    const whyOf = (row: Obligation): string | undefined => {
      const readings = premisesOf(row, rows).map((p) => readPremise(p, byRow));
      const failed = readings.find((p) => p.holds === 'fails');
      if (failed !== undefined) return `it is false here and not asked for: the assumption \`${failed.expression}\` does not hold`;
      const open = readings.find((p) => p.holds === 'unknown');
      return open === undefined ? undefined : `it is false here, and it is not known whether it is asked for: the assumption \`${open.expression}\` could not be evaluated`;
    };
    read = {
      why: (rowId) => {
        const whys = (at.get(rowId) ?? []).map(whyOf);
        return whys.some((why) => why === undefined) ? undefined : whys[0];
      },
    };
    return read;
  };
  return checks.map((c) => {
    if (!violated(c) || c.conflict !== undefined) return c;
    const role = roleOf(model, c);
    const why = (rowId: string): string | undefined =>
      role === 'assume' ? 'this assumption does not hold here, so what stands under it is not asked for' : assumes ? premises().why(rowId) : undefined;
    const instances = c.instances?.map((i): SpecialisationInstance => {
      const reason = i.result === 'violated' ? why(checkRowId(c, i)) : undefined;
      return reason === undefined ? i : { ...i, result: 'unknown', message: `\`${c.written ?? c.expression}\` in ${i.instance ?? i.context}: ${reason}`, detail: reason, notAsked: true };
    });
    let own = c.result === 'violated' ? why(c.id) : undefined;
    if (own === undefined && c.result === 'violated') {
      own = falseAtAbstractDefault(model, c);
    }
    return { ...c, ...(own !== undefined ? { result: 'unknown' as const, message: own, notAsked: true as const } : {}), ...(instances !== undefined ? { instances } : {}) };
  });
}

/** Why a relation that is false is not asked for, by the id of its row, where `some` relation of the model is false. */
export function notAskedRows(model: Model, some: boolean): Map<string, string> {
  const out = new Map<string, string>();
  if (!some) return out;
  for (const c of asAsked(model, checkConstraints(model))) {
    if (c.notAsked === true) out.set(c.id, c.message);
    for (const i of c.instances ?? []) if (i.notAsked === true) out.set(checkRowId(c, i), i.detail ?? i.message);
  }
  return out;
}

/** What the constraints of a model came to, each counted once, by the worst of its readings. */
export interface ConstraintsSaid {
  violated: number;
  /** One reading of it could not be evaluated, or it is a statement that is not read at all. */
  notJudged: number;
  /** False where an assumption does not hold: nothing is violated, and nothing was shown. */
  notAsked: number;
  /** Written where nothing states a value; it holds wherever one is given. */
  onlyWhereGiven: number;
  holds: number;
}

export const NOTHING_SAID: ConstraintsSaid = { violated: 0, notJudged: 0, notAsked: 0, onlyWhereGiven: 0, holds: 0 };

/** The kinds, worst first. */
const KINDS = ['violated', 'notJudged', 'notAsked', 'onlyWhereGiven', 'holds'] as const satisfies readonly (keyof ConstraintsSaid)[];
type Kind = (typeof KINDS)[number];

/** What `variability` decides of a selection constraint, read from the sentence it is told in ({@link decidedSelectionConstraints}). */
function ofSelection(verdict: string): Kind {
  if (/ VIOLATED\b/.test(verdict)) return 'violated';
  return / (PARTIAL|NOT EVALUATED|INVALID selection|HOLDS over the constraints read)\b|no configuration is written/.test(verdict) ? 'notJudged' : 'holds';
}

const RESULT: Record<ConstraintCheck['result'], Kind> = { satisfied: 'holds', violated: 'violated', unknown: 'notJudged' };

/** The kind of a check, of all its readings; `undefined` for an assumption that does not hold, which is no constraint on anything. */
export function kindOfCheck(model: Model, check: ConstraintCheck, selection: string | undefined): Kind | undefined {
  if (selection !== undefined) return ofSelection(selection);
  const assume = roleOf(model, check) === 'assume';
  const instances = check.instances ?? [];
  const kinds: Kind[] = instances.flatMap((i) => (i.notAsked === true ? (assume ? [] : (['notAsked'] as const)) : [RESULT[i.result]]));
  if (check.notAsked === true) {
    if (!assume) kinds.push(instances.length > 0 && kinds.every((k) => k === 'holds') ? 'onlyWhereGiven' : 'notAsked');
  } else if (check.result === 'unknown' && / evaluated per specialisation: /.test(` ${check.message}`)) kinds.push('onlyWhereGiven');
  else kinds.push(RESULT[check.result]);
  return kinds.length === 0 ? undefined : KINDS[Math.min(...kinds.map((k) => KINDS.indexOf(k)))];
}

/** The count of the kinds, one per constraint. */
export function countKinds(kinds: ReadonlyMap<string, readonly Kind[]>): ConstraintsSaid {
  const out = { ...NOTHING_SAID };
  for (const of of kinds.values()) out[KINDS[Math.min(...of.map((k) => KINDS.indexOf(k)))]!]++;
  return out;
}

/** The answers of the constraints: one that holds wherever a value is given holds at the values the model gives. */
export function answersOf(said: ConstraintsSaid): AnswerCounts {
  return { ...answerCounts('check', []), yes: said.holds + said.onlyWhereGiven, no: said.violated, undecided: said.notJudged + said.notAsked };
}

/** The answer of one finding or row. */
export const answerOfCheck = (c: Pick<ConstraintCheck, 'result' | 'message'>): Answered => answerOfConstraint(c.result, c.message);
/** The answer a selection constraint has, by the configurations. */
export function answerOfSelection(verdict: string): Answered {
  const kind = ofSelection(verdict);
  return kind === 'notJudged' ? answerOfConstraint('unknown', verdict) : { answer: kind === 'violated' ? 'no' : 'yes', by: 'walk' };
}
