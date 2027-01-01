/**
 * The worklist: what would have to be SHOWN, over which axioms, and which
 * relations the unit gates refuse.
 *
 * The charter of this module, in one line: **report storage state, never
 * truth.** Nothing here decides whether an obligation holds. `open`,
 * `no-formal-clause` and `not-encodable` are structural readings of the file;
 * `discharged` and `stale` are read back from an attached evidence record and
 * are therefore never produced until that record exists (commit 3 of the
 * verification plan). There is deliberately no `vacuous` row: vacuity is an SMT
 * decision, and a verdict word this module's declared engine cannot decide is
 * exactly the defect the plan exists to prevent.
 *
 * THE ROLE MAP, COMPLETE, because a role with two buckets is how a lane starts
 * answering one model two ways:
 *
 *  - `require`                → **obligation**  (what must be shown)
 *  - `assume`                 → **premise**     (what may be assumed while showing it)
 *  - `assert constraint`      → **axiom**
 *  - a feature value (`=`)    → **axiom**  — a binding in KerML, not a default
 *  - a `bind` / binding edge  → **axiom**
 *  - a plain `constraint c { … }`, with no role at all → **OBLIGATION**
 *  - a third-party `#precondition` / `#postcondition` on a PLAIN `constraint`,
 *    and **only** under `--from-keywords` → **premise** / **obligation**,
 *    filed as `source: 'keyword'` with the spelling on the row
 *
 * That last row is off by default, and is the only way anything outside this
 * map can move a relation: with the flag absent the worklist is exactly what it
 * was before any keyword was read. It can neither produce an axiom nor REMOVE
 * one — a keyword on a calculation leaves the calculation's defining equality
 * exactly where it was — see {@link keywordRole}.
 *
 * The plain-constraint row is the one worth stating twice. A plain constraint is what
 * `checkConstraints` JUDGES, so it must be what an SMT engine judges, or the
 * two surfaces cannot be compared at all. Filing it as an axiom would make one
 * false plain constraint turn the axiom check unsatisfiable and downgrade every
 * genuine violation in the run to inconclusive — exit 2 by default, and exit 0
 * under an unscoped `--allow-inconclusive`. So the axiom set is exactly feature
 * values, `bind` equalities and `assert constraint` bodies, and nothing else.
 *
 * A CALCULATION IS A DEFINITION, NOT A CLAIM. A `CalculationUsage` whose body
 * is a bare expression says what the calculation IS (`self == expr`), which is
 * an axiom; one whose body is a comparison is a claim like any other plain
 * constraint. The split is taken from the PARSED node, exactly where
 * `relationEquation` of {@link ./solver} takes it — a top-level comparison, or
 * else the joining equality — so both surfaces read the same relation out of
 * the same body. A string test would not: `if s.x > 0.0 then s.a else s.b` is a
 * value expression whose `>` belongs to the condition, and the first draft's
 * regex read it as a claim while the solver read it as a definition. Which SIDE
 * of a proof the relation then stands on is this module's role map, and there
 * the plan is explicit that an unroled body is what an engine must judge.
 *
 * WHAT IS DELIBERATELY NOT READ, recorded rather than hidden: a requirement
 * USAGE does not inherit its definition's clauses here. `contractsOf` reads
 * OWNED children, and the definition is itself a user element with a contract
 * of its own, so reading the inherited copy too would file one clause twice.
 * The subject IS followed through `effectiveFeatures` (commit 2b), because a
 * subject is stated once and answers for every usage. What such a usage is NOT
 * is a `no-formal-clause` row: `requirement massOk : MassLimit;` is the
 * idiomatic way to apply a requirement and is what a `satisfy` names, so
 * reporting it as "prose only, nothing to encode" would say something false
 * about the model and inflate the one figure `--missing` exists to measure.
 * `Contract.clausesInheritedFrom` names where the clause actually is.
 *
 * Pure and deterministic: nothing here reads or writes anything but its
 * arguments.
 */

import { drain, type ElementId, type ElementRecord, type Model, type Steps, isDefinition, isRequirement, isUsage } from '@core/index';
import { isStringLiteral } from '@core/strings';
import { isBindingEdge } from './connectors';
import {
  cacheReadings,
  claimedVerdictOf,
  contractsOf,
  gateRelation,
  bareBoundOf,
  isUserModelElement,
  readRelation,
  refusedClausesOf,
  withInstances,
  type Contract,
  type ContractRef,
  type ContractSubject,
  type ContractVariable,
  type Encodable,
  type Refusal,
  type RelationReading,
  type VarSort,
} from './contracts';
import {
  bindingHolder,
  carriedEnd,
  assertConjuncts,
  conjunctRecord,
  mixesUnitRegimes,
  type ClausePart,
  boundAboveSentence,
  boundHereSentence,
  contradictedBindingOf,
  defaultGivesWay,
  defaultGivesWayIn,
  defaultStandsIn,
  standsAgainstAssertsIn,
  enclosedBindingFrame,
  enclosedBindingsOf,
  equatedPartsRefusal,
  refusalOfKind,
  failedReadingSentence,
  readingContextsOf,
  subsettingRereadsOf,
  type SubsettingReread,
  hasUserBindings,
  hasStatedValue,
  isAsserted,
  instanceGroups,
  isParameterisedCalculation,
  MAX_INSTANCE_GOALS,
  MAX_INSTANCE_RELATIONS,
  hiddenReadOf,
  hiddenReadSentence,
  relationNamesOf,
  outsideBindingsOf,
  respelledIn,
  sharedDefinitions,
  spelledIn,
  statedValueOf,
  usageOwnedRefusal,
  type InstanceFrame,
  type InstanceGroup,
  type ReadClause,
  pathBelow,
  isStructuredByType,
  standsForOf,
} from './defining-equation';
import { DOUBLE_DIGITS, exprRef, keySegment, literalExponent, refKey, refText, significantDigitsOf, type ExprNode } from './expr';
import { isConstraint } from './constraint-generals';
import { standInsFor } from './other-values';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { takenForAnother, type TakenForAnother } from './requirement-clauses';
import { linksToRequirement } from './requirement-links';
import { ambiguousKeyword, foreignKeyword, keywordsOnRecord, resolveKeyword } from './keywords';
import type { ConstraintCheck } from './evaluate-model';
import { isEndOfAttribute, isValueForEnds } from './connected-ends';
import { connectedTo, ofOneOfSeveral, overNamesOf } from './family-assertions';
import { assertedByUsages, type InheritedAssertion } from './inherited-assertions';
import { saidOnlyBelow, saidOnlyThere } from './need-not-be';
import { saidByNames } from './said-beside';
import { AGAIN } from './one-thing';
import { STEP_KINDS, unreadHere, writtenModel } from './path-values';
import { askedElsewhere, type AskedElsewhere, type NotAsked } from './proof-contexts';
import { accountOf, misreadRows, type Misread } from './account';
import type { Apart } from './asked-back';
import { NO_MARKERS, idScopeFor, lowerQualifiedBody, parseRelationBody, typedAssertRefusal } from './relations';
import { getRequirementAttr } from './requirements';
import { isNonNormativeStatement, writtenStatementKind } from './statement-kind';
import { callsSomething, isAbsentValue, operand, resultText } from './expression-tokens';
import { expressionValueUnitOf, type DerivationMemo } from './units-eval';
import { aboutOf, type About } from './unread-reach';

/** Which side of a proof a relation stands on. */
export type ObligationRole = 'axiom' | 'premise' | 'obligation';

/** How one relation was filed: the side it stands on, how it was written, and why. */
interface FiledRole {
  role: ObligationRole;
  source: ObligationSource;
  provenance?: { keyword: string; note: string };
}

/**
 * How the relation was written, which is what makes the role map checkable.
 *
 * Two rows share the `axiom` role for entirely different reasons — an author's
 * `assert constraint` and a feature value the notation reads as a binding — and
 * a report that showed only the role could not tell a reader which of them put
 * a fact into the proof context.
 */
export type ObligationSource =
  | 'require'
  | 'assume'
  | 'objective'
  | 'assert'
  | 'constraint'
  | 'calculation'
  | 'feature-value'
  | 'bind'
  | 'keyword'
  | 'none';

/**
 * What the tool HOLDS about this row — never what is true of it.
 *
 * `discharged` means an evidence record exists whose claim is `proved` and
 * whose model digest still matches; `stale` means one exists and it does not.
 * Neither can be produced before the evidence record ships, so this module
 * returns only the other three today, and says so rather than leaving a reader
 * to wonder why nothing is ever discharged.
 */
export type ObligationStatus =
  | 'open'
  | 'discharged'
  | 'stale'
  | 'no-formal-clause'
  | 'not-encodable';

/** A record of evidence attached to an obligation. Always empty until commit 3. */
export interface EvidenceRef {
  claim: string;
  engine: string;
  recordedAt: string;
}

/** One row of the worklist. */
export interface Obligation {
  /** The requirement or case the row belongs to, or `null` for a model-level axiom. */
  requirement: ContractRef | null;
  /** The `<R-UAV-001>` short name of that requirement, or `''`. */
  shortId: string;
  subject: ContractSubject | null;
  role: ObligationRole;
  /** How it was written — the half of the role map a reader can check. */
  source: ObligationSource;
  /** The clause, feature or edge this row IS. */
  element: ContractRef;
  /** The relation as it is read, or `''` when there is no formal clause at all. */
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as ({@link ./written-text}). */
  written?: string;
  /** The relation with every `[unit]` literal lowered to SI, or `null`. */
  node: ExprNode | null;
  vars: ContractVariable[];
  sortPerVar: Record<string, VarSort>;
  /**
   * Did the gates grant this relation a `ScaleMap` — is it judged in coherent
   * SI, or verbatim in the magnitudes the file stores?
   *
   * PUBLISHED BECAUSE IT IS NOT DERIVABLE FROM THE ROW. `ContractVariable`
   * carries `siFactor` whatever the gates decided, so a consumer that scaled a
   * variable because it COULD would read `range = 5.0 [km]` against a bare
   * `<= 10.0` as `5000 <= 10` — a confident wrong verdict on a satisfied
   * constraint, and the exact reading the declared-unit contract exists to
   * forbid (`scaleOfRelation`, gate (c)). The SMT engine is the second consumer
   * of this worklist and it has to encode each relation the way the gates read
   * it; the numeric surface already does, through the same `ScaleMap` this flag
   * reports the presence of.
   *
   * `false` for a row with no relation at all, and for a LITERAL feature
   * value's axiom (`cap == 2.0` for `cap = 2.0 [GiB]`), which states the
   * stored magnitude and is read verbatim whatever the gates would grant it.
   */
  scaled: boolean;
  encodable: Encodable;
  nonlinear: boolean;
  verifiedBy: ContractRef[];
  /** The `verificationMethod` facet, when the requirement declares one. */
  method: string | null;
  evidence: EvidenceRef[];
  status: ObligationStatus;
  /**
   * A `verdict` facet the file CLAIMS, with no evidence record behind it. Read,
   * never believed: the report says "claimed pass, no evidence".
   */
  claimedVerdict?: string;
  /** Set only for a row a foreign keyword contributed (`--from-keywords`, commit 2d). */
  provenance?: { keyword: string; note: string };
  /**
   * The paths the relation reads that the validation surface reads no value
   * for in its context — `RelationReading.unread` of ./contracts. Absent when
   * there are none. An AXIOM that reads one is refused (see
   * {@link unreadAxiom}); a goal or a premise is encoded over a symbol of its
   * own for each.
   */
  unread?: string[];
  /**
   * The features the {@link unread} values depend on, where the relation reads them (`RelationReading.unreadDeps`), and those a
   * text no engine reads whole is about ({@link tellWhatIsUnread}).
   */
  unreadDeps?: ElementId[];
  /** A value that is not read and that something beside the relations limits, its type or a second value ({@link tellWhatIsUnread}). */
  valueIsLimited?: boolean;
  /** Set where such a text may be about any feature: it goes on from something that is no name. */
  readsAnything?: true;
  /**
   * The names a refused body reads that its own element declares while its
   * owner's scope answers them with another feature (`RelationReading.shadowed`).
   * An ASSUMPTION that is one is no premise a proof may stand on.
   */
  shadowed?: string[];
  /**
   * Set on an asserted bare bound over a `default` a binding makes give way and gives no value, while the worklist
   * is built (`RelationReading.givenWay`): {@link refuseMeetingBounds} carries it or refuses it, and drops the field. The
   * pass reads the axiom rows of the WHOLE model, also for a scoped worklist (`opts.scopeId`), so both list the same carry.
   */
  givenWay?: { path: string; why: string };
  /**
   * Set on a goal that is asked where it is because of what the place says of its own ({@link ./account}, rule A2): a report says of
   * those it leaves undecided in one line ({@link ../api/verification}).
   */
  ofPlace?: true;
  /** Set on the row of what another name says of one thing, which is told as not read and is no relation ({@link ./said-beside}). */
  onlyNamed?: true;
  /** Why the relation is left undecided where another statement stands in the place of one it reads (rule A3): no engine decides it, by the values of the model either. */
  withheld?: string;
  /** What it reads that is said of another part alone, where it reads nothing else that is not of its place: it is asked again without ({@link ./asked-back}). */
  apart?: Apart;
  /**
   * Set on a row that reads a relation, or a binding, of a definition IN A
   * CONTEXT that specialises it — not where it is written. `baseId` is the
   * relation (or the feature whose `=` value binds), `contextId` the context
   * it is read in; for a binding, `featureId` is the redefinition the binding
   * holds of. `element.id` is then `<baseId>@<contextId>` (no element of the
   * model), and `element.qualifiedName` `<the relation's> in <the context's>`.
   * For a requirement's clause, `requirementId` is the requirement, and
   * `requirement` the requirement as read in the context. See
   * {@link instanceRows} and {@link bindingRows}.
   *
   * `path` is set on a relation read for an INSTANCE with symbols of its own
   * ({@link instanceRelationRows}): `element.id` is then `<baseId>@<path>`,
   * `element.qualifiedName` `<the relation's> in <path>`, and `contextId` the
   * context the walk reads the instance's names in. On the VALUE an instance's
   * feature has there, `symbol` is the symbol the instance reads it by.
   *
   * `through` is set on a clause of a requirement IN the one asked for there ({@link ./requirement-clauses}): the way
   * to the requirement that says it, outermost first. It is read by the names of the requirement around, `text`, and
   * its `element.id` ends with that way: one definition may be asked twice.
   *
   * `sameAs` is the row whose reading this one is, on a row that stands under more assumptions than that one, or that the check has
   * no row of its own for, since every name is read here as it is there. `readAs` is
   * one that reads the same names, by values of its own.
   */
  instance?: {
    baseId: ElementId;
    contextId: ElementId;
    featureId?: ElementId;
    requirementId?: ElementId;
    path?: string;
    symbol?: string;
    through?: readonly ElementId[];
    text?: string;
    sameAs?: ElementId;
    readAs?: ElementId;
  };
}

/** What is said of requirements taken in for a subject of their own: they are not judged for it, and nobody may read that they are. */
const notForThat = (taken: readonly TakenForAnother[]): string =>
  taken.map((t) => `it takes in \`${t.name}\` for \`${t.subject}\`, and this tool judges \`${t.name}\` where it is written alone, not for \`${t.subject}\``).join('; ');

/** Is `o` the row of a clause that is not read where it stands ({@link unreadClauses})? */
const isUnread = (o: Obligation): boolean => o.node === null && o.encodable !== true && o.encodable.reason === 'unread-definition';

/** One row for each requirement taken in for another subject by one that says something itself: that part of it is not judged. */
function takenForAnotherRows(model: Model, contracts: readonly Contract[], out: readonly Obligation[], inScope: (el: ElementRecord) => boolean): Obligation[] {
  const seen = new Set(out.filter((o) => !isUnread(o)).map((o) => o.instance?.baseId));
  return takenForAnother(model).flatMap((taken): Obligation[] => {
    const contract = contracts.find((c) => c.id === taken.by.id);
    if (taken.own || contract === undefined || seen.has(taken.clause.id) || !inScope(taken.clause)) return [];
    return [{
      requirement: contractRef(contract),
      shortId: contract.shortId,
      subject: contract.subject,
      role: taken.clause.attrs.requirementRole === 'assume' ? 'premise' : 'obligation',
      source: 'none',
      element: ref(model, taken.clause),
      expression: taken.name,
      node: null,
      vars: [],
      sortPerVar: {},
      scaled: false,
      encodable: { reason: 'unread-definition', detail: notForThat([taken]) },
      nonlinear: false,
      verifiedBy: contract.verifiedBy,
      method: methodOf(model, contract.id),
      evidence: [],
      status: statusOf({ reason: 'unread-definition', detail: '' }),
      ...claimed(model, contract),
    }];
  });
}

/**
 * Why a requirement that states no `require` or `assume` clause has nothing to encode.
 *
 * Prose, as a rule. But an `assert constraint` written in the requirement, or in a definition it is typed
 * by (`requirement def R { subject s : P; assert constraint ca { s.L == 50.0 } }`), is a body all the same:
 * a fact of the model, filed as an axiom row (`axioms`, the worklist so far) the SMT engine asserts and the
 * check judges — reported violated where it is false — and no clause of the requirement (SysML §7.20.1).
 * Saying the requirement "carries prose and no constraint body" there denied the body the check had just
 * judged, so the sentence names it. A clause this tool REFUSED (`require not constraint c { … }`) is the
 * other denied body: the file states it, the mapper kept it verbatim, and no surface read it — so that
 * sentence names it too, rather than calling the requirement prose.
 */
function noFormalClauseDetail(model: Model, requirementId: ElementId, axioms: readonly Obligation[]): string {
  // A requirement that wrote a clause this tool refused is not prose: the clause is there, unread. Said first, so the
  // asserted and the prose sentences below stay byte-for-byte for the shapes that have no refused clause.
  const refused = refusedClausesOf(model, requirementId);
  if (refused.length > 0) {
    const clauses = refused.map((c) => `the \`${c.role} not\` clause \`${c.written}\``);
    if (clauses.length === 1) {
      return `the requirement writes ${clauses[0]}, which this tool does not read, so there is nothing to encode`;
    }
    return `the requirement writes ${clauses.slice(0, -1).join(', ')} and ${clauses.at(-1)}; none is read by this tool, so there is nothing to encode`;
  }
  const owners = new Set<ElementId>([requirementId, ...generalizationsOf(model, requirementId).map((t) => t.id)]);
  const asserted = axioms.filter(
    (o) =>
      o.role === 'axiom' &&
      o.source === 'assert' &&
      o.instance === undefined &&
      owners.has(model.get(o.element.id as ElementId)?.ownerId as ElementId),
  );
  if (asserted.length === 0) {
    // `require fullMass;`, `assume constraint c : C;`: clauses, and none with a formula written in it.
    // Of the model: what a requirement has from the library (`self`, `subrequirements`) is not what its author wrote.
    const own = [...owners].filter((id) => model.get(id)?.attrs.isLibrary !== true);
    const named = own.flatMap((id) => model.children(id)).filter((c) => (c.attrs.requirementRole === 'require' || c.attrs.requirementRole === 'assume') && c.attrs.expression === undefined);
    const names = [...new Set(named.map((c) => effectiveNameOf(model, c)).filter((n): n is string => n !== undefined))];
    if (names.length > 0) {
      const others = takenForAnother(model).filter((t) => !t.own && owners.has(t.by.id));
      if (others.length > 0) return `the requirement writes no formula of its own: ${notForThat(others)}, so there is nothing to encode here`;
      return `the requirement writes no formula of its own: it takes in ${names.map((n) => `\`${n}\``).join(', ')}, and what ${names.length === 1 ? 'that states' : 'those state'} is judged where it is written, so there is nothing to encode here`;
    }
    const text = own.some((id) => (typeof model.get(id)?.attrs.text === 'string' && model.get(id)!.attrs.text !== '') || model.children(id).some((c) => c.eClass === 'Documentation' || c.eClass === 'TextualRepresentation'));
    // `in requirement r = cityRequirement;` stands for another, and `requirement spec { requirement a; requirement b; }` holds some.
    const given = model.get(requirementId)?.attrs.value;
    if (!text && typeof given === 'string') return `the requirement is given as \`${given}\`, which is judged where it is written, so there is nothing to encode here`;
    const held = own.flatMap((id) => model.children(id)).filter((c) => c.eClass === 'RequirementUsage' && c.attrs.isLibrary !== true && c.id !== requirementId && !(c.attrs.isVariant === true && c.ownerId !== requirementId)).map((c) => effectiveNameOf(model, c) ?? 'one with no name');
    if (!text && held.length > 0) return `the requirement writes no formula and no text of its own: it holds ${held.map((n) => `\`${n}\``).join(', ')}, ${held.length === 1 ? 'which is judged by itself' : 'each judged by itself'}, so there is nothing to encode here`;
    return text
      ? 'the requirement carries prose and no constraint body, so there is nothing to encode'
      : 'the requirement carries no constraint body and no text, so there is nothing to encode';
  }
  return (
    'the requirement states no `require` or `assume` clause, so there is nothing to encode — ' +
    `${asserted.map((o) => `its asserted \`${o.expression.replace(/\s+/g, ' ')}\` (${o.element.qualifiedName})`).join(', ')} ` +
    `${asserted.length === 1 ? 'is a fact of the model, an axiom' : 'are facts of the model, axioms'} the check ` +
    'judges and the SMT engine asserts, not a clause of the requirement'
  );
}

/**
 * The encodability of an AXIOM row that reads a name the validation surface
 * reads no value for in its context — refused, whatever the gates said.
 *
 * Such a name is encoded as a symbol of its own (`ContractVariable.symbol`),
 * shared by every relation of one context that reads it. An axiom over it
 * pins nothing in the model, but it pins what a goal or premise of the same
 * context reads: `assert constraint big { e >= 10.0 }` in `S :> P`, over P's
 * `e == x * 2.0` (6), made `constraint goal { e >= 9.0 }` PROVED — false at
 * the model's own value — where the model is in fact contradictory. And an
 * axiom that pins the symbol cannot be checked against the definition it
 * stands for: the contradiction vanished. Refused, the axiom is listed with
 * its reason, a proof cannot rest on it, and a refutation over what it reads
 * is not claimed under a partial context.
 */
function unreadAxiom(role: ObligationRole, encodable: Encodable, unread: readonly string[] | undefined): Encodable {
  if (role !== 'axiom' || encodable !== true || !unread || unread.length === 0) return encodable;
  return {
    reason: 'unread-definition',
    detail:
      `the axiom reads ${unread.map((n) => `\`${n}\``).join(', ')}, a value whose definition is written in another ` +
      'context, which this tool does not read here; asserted over a symbol of its own it would constrain ' +
      'nothing in the model and still pin what a goal of the same context reads, so it is not carried',
  };
}

/**
 * The encodability of a calculation's AXIOM when the calculation has a
 * parameter ({@link isParameterisedCalculation}) — refused, whatever the gates
 * said. Its body is the value of a call over arguments, read in the owner's
 * scope: `calc g { in y = 100.0; y }` beside `attribute y = 4.0` asserted `g ==
 * y`, so `g <= 10.0` was PROVED with g 100 — and `calc t : Scale { x * 5.0 }`
 * read the part's `x` for the `in x` Scale declares. The validation surface
 * reads no value for such a calculation, and the verification lane asserts
 * none: a proof cannot rest on it, and a refutation over it is not claimed
 * under a partial context.
 */
function parameterisedCalculation(encodable: Encodable): Encodable {
  if (encodable !== true) return encodable;
  return {
    reason: 'unread-definition',
    detail:
      'the calculation has a parameter, so its body is the value of a call over arguments, which this tool does ' +
      'not read as the calculation’s own value; asserted in its owner’s scope it would read the owner’s features ' +
      'for the parameters, so it is not carried',
  };
}

/**
 * The refusal a command that ASSERTS relations as facts — `consistency`,
 * `bounds`, `refine` — gives a row that reads a name the validation surface
 * reads no value for in its context (`Obligation.unread`), or `undefined`.
 *
 * Only `verify` may encode such a row, over a symbol of its own: it confirms
 * every counterexample at the model's values and blocks a proof that rests on
 * one, so the symbol can decide nothing the model contradicts. A command that
 * asserts the row has no such check, and the symbol is a free value the model
 * does not leave free — `p.e <= 1.0` over P's `e == x * 2.0` (6) was reported
 * CONSISTENT at the model's values. Refused, the row is listed with its reason
 * and the answer is undecided, as the chain it replaced was.
 */
export function unreadRowRefusal(row: Pick<Obligation, 'unread' | 'encodable'>): Refusal | undefined {
  if (row.encodable !== true || !row.unread || row.unread.length === 0) return undefined;
  return {
    reason: 'unread-definition',
    detail:
      `the relation reads ${row.unread.map((n) => `\`${n}\``).join(', ')}, a value whose definition is written in ` +
      'another context, which this tool does not read here; asserted over a symbol of its own it would be a ' +
      'free value the model does not leave free, so it is not asserted',
  };
}

/** How the worklist may be narrowed. */
export interface ObligationOptions {
  /** Restrict to relations at or under this element. */
  scopeId?: ElementId;
  /**
   * Only the rows this lane would NOT decide: `no-formal-clause` and
   * `not-encodable`. It is the "what would this lane not decide on your model?"
   * mode, and it needs no solver.
   */
  missing?: boolean;
  /**
   * Read a third-party `#precondition` / `#postcondition` as a clause role.
   *
   * OFF BY DEFAULT, and that default is the point: a vocabulary this tool did
   * not define may not change what a proof stands on unless somebody asked for
   * it in so many words. With the flag off, {@link obligationsOf} returns
   * exactly the worklist it returned before keywords existed — the keyword is
   * still read, still listed by `contracts --keywords`, and contributes
   * nothing. With it on, every row it moved carries
   * {@link Obligation.provenance} and the spelling that moved it.
   */
  fromKeywords?: boolean;
  /**
   * The per-run budget of instance GOAL rows a group may file (F7,
   * {@link MAX_INSTANCE_GOALS}): a group is filed per instance all-or-nothing,
   * and over the budget it keeps today's single refusal. Tests lower it.
   */
  maxInstanceGoals?: number;
  /**
   * Usages asked about as a whole: all that holds of each and of what is in it is filed for that instance, as for one a relation
   * reads ({@link instanceRelationRows}), whether a relation reads it or not.
   */
  whole?: readonly ElementId[];
  /** A feature asked for, read by no relation it may be: a parameter's value is a row then. */
  measured?: ElementId;
  /**
   * Each relation is asked as well where a place says something of its own that it may rest on ({@link ./account}, rule A2). `verify`,
   * the records of its proofs and `consistency` ask so; who takes a requirement for a fact, or reads one system, does not.
   */
  places?: boolean;
  /** Only the statements that a name makes of a thing ({@link rowsByNames}), at the places that these, the rows of all the rest, read. */
  ofNames?: readonly Obligation[];
}

/** The metaclasses whose `attrs.expression` carries a relation body. */
const RELATION_KINDS = new Set(['ConstraintUsage', 'CalculationUsage']);

/** The metaclasses a requirement is written as. */
const REQUIREMENT_KINDS = new Set(['RequirementDefinition', 'RequirementUsage']);

/** A predicate selecting elements at or under `scopeId` (or everything when none). */
function scopeFilter(model: Model, scopeId?: ElementId): (el: ElementRecord) => boolean {
  if (!scopeId) return () => true;
  const ids = new Set<ElementId>([scopeId]);
  for (const d of model.descendants(scopeId)) ids.add(d.id);
  return (el) => ids.has(el.id) || (el.ownerId != null && ids.has(el.ownerId));
}

function ref(model: Model, el: ElementRecord): ContractRef {
  return {
    id: el.id,
    eClass: el.eClass,
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    qualifiedName: effectiveQualifiedName(model, el.id),
  };
}

/**
 * The reference a row read in `context` carries: `<id>@<context id>`,
 * `<qualified name> in <context's>` — a `satisfy R by x` named by its x.
 */
function instanceRef(model: Model, el: ElementRecord | ContractRef, context: ElementRecord): ContractRef {
  const base: ContractRef = 'attrs' in el ? ref(model, el) : el;
  const name = 'attrs' in el ? effectiveQualifiedName(model, el.id) : el.qualifiedName;
  return {
    ...base,
    id: `${el.id}@${context.id}`,
    qualifiedName: `${name} in ${sharedDefinitions(model).contextName(context.id)}`,
  };
}

/**
 * The role a relation plays, from the role the author gave the clause.
 *
 * `undefined` back means the element is not a relation this lane files at all —
 * an `actor`, `stakeholder` or `frame` clause names a party rather than stating
 * a numeric relation, and the empty `objective` container is a place to hang
 * clauses rather than a clause itself.
 */
function roleOf(
  el: ElementRecord,
  isComparison: boolean,
): FiledRole | undefined {
  const written = el.attrs.requirementRole;
  switch (written) {
    case 'require':
      return { role: 'obligation', source: 'require' };
    case 'assume':
      return { role: 'premise', source: 'assume' };
    case 'assert':
      return { role: 'axiom', source: 'assert' };
    case 'objective':
      // An objective with a body of its own states the check; one with none is
      // only the container its `assume`/`require` children hang on.
      return { role: 'obligation', source: 'objective' };
    case 'actor':
    case 'stakeholder':
    case 'frame':
    case 'subject':
      return undefined;
    default:
      // No role at all: a plain `constraint`, or a calculation. A calculation
      // whose body is a comparison is a claim; one that is a bare expression
      // defines what the calculation IS.
      if (el.eClass === 'CalculationUsage' && !isComparison) {
        return { role: 'axiom', source: 'calculation' };
      }
      return { role: 'obligation', source: 'constraint' };
  }
}

/**
 * The role a THIRD-PARTY keyword asks for, under `--from-keywords` only.
 *
 * Three rules make this safe to have at all, and all three are load-bearing:
 *
 *  1. **Only a plain `constraint` is open to a keyword reading**, which is what
 *     `source === 'constraint'` says: the relation carries no written clause
 *     role AND is not a calculation's defining body. The first half is the rule
 *     SysML v2 forces — a precondition is expressible three ways and a
 *     postcondition two, so a `#precondition require constraint { … }` is a file
 *     that already said what it meant, and a keyword that could overrule it
 *     would let somebody else's vocabulary reclassify the standard's own
 *     construct. The second half is the direction a first draft of this
 *     function missed, and it is the worse one: a `#postcondition calc gain { m
 *     + 1.0 }` has no written role either, so the guard on `requirementRole`
 *     alone let the keyword REPLACE `{axiom, calculation}` — deleting the
 *     joining equality `gain == m + 1.0` from the proof context and re-filing
 *     the bare term `m + 1.0`, a real-valued expression, as something to show.
 *     Every obligation mentioning `gain` was then over a free variable. Rule 3
 *     below forbids a keyword ADDING an axiom; this one forbids it REMOVING
 *     one, and a keyword vocabulary that can silently drop a definition out of
 *     the context is exactly the reading that cannot be undone by reading the
 *     file.
 *  2. **The row says where it came from.** `source` becomes `keyword` — not
 *     `assume`, which would claim the author wrote `assume` — and
 *     {@link Obligation.provenance} carries the spelling and the provenance
 *     sentence, which every renderer prints on the line. A keyword-derived
 *     premise or guarantee without the keyword on it is this lane passing off a
 *     foreign vocabulary as its own. When the spelling also NAMES a definition
 *     the model itself declares, the sentence says so, exactly as the inventory
 *     does: telling an author that their own `metadata def <precondition>` is
 *     "a third-party spelling" and nothing more would report their declaration
 *     as ignored.
 *  3. **Never an axiom.** `assume` is a premise, `require` is something to
 *     show; neither arm can produce an axiom. A keyword that could put a fact
 *     into the proof context without the author writing `assert` would change
 *     what every other obligation in the run is judged against.
 */
function keywordRole(model: Model, el: ElementRecord, written: FiledRole): FiledRole {
  if (written.source !== 'constraint') return written;
  for (const keyword of keywordsOnRecord(el)) {
    const alias = foreignKeyword(keyword);
    if (!alias || alias.reads.as !== 'clause-role') continue;
    // Two imports answering to one bare keyword: it names neither, in either import order (as `keywordUsesOn`).
    const named = ambiguousKeyword(model, keyword) ? undefined : resolveKeyword(model, keyword);
    return {
      role: alias.reads.role === 'assume' ? 'premise' : 'obligation',
      source: 'keyword',
      provenance: {
        keyword: keyword.written,
        note: named
          ? `${alias.note}; it names ${model.qualifiedName(named.id)} here`
          : alias.note,
      },
    };
  }
  return written;
}

/**
 * Does this body's TOP operator make it a claim rather than a definition?
 *
 * Asked of the parsed node, never of the raw string. A string test cannot tell
 * a top-level comparison from one nested inside an expression, and it was
 * measured getting `calc c2 { if s.x > 0.0 ? s.a else s.b }` wrong: the `>`
 * belongs to the condition, so the body is a value expression and the
 * calculation is a definition, exactly as `relationEquation` of {@link
 * ./solver} reads it (`node.kind === 'if'` is not a comparison, so it takes the
 * `self == expr` branch). Two surfaces disagreeing about which relations exist
 * is the divergence this whole layer was lifted to prevent.
 */
function topIsComparison(raw: string): boolean {
  const body = parseRelationBody(raw);
  if (!body) return false;
  const node = body.node;
  return node.kind === 'binary' && COMPARISON_OPS.has(node.op);
}

/** The operators whose top-level presence makes a body a claim. */
const COMPARISON_OPS = new Set(['==', '=', '!=', '<', '<=', '>', '>=']);

/**
 * Is this relation written under something the author said binds nothing?
 *
 * `isNonNormativeStatement` answers about ONE element, and a clause carries no
 * keyword of its own: the `#prose` is written on the requirement that owns it.
 * So the owners are walked. Without this, a `#prose requirement def` would be
 * dropped from the inventory by `contractsOf` and its `require` body would
 * still enter the worklist — as an obligation belonging to no contract in that
 * inventory, which is the two surfaces of one commit disagreeing about one
 * model.
 */
function underNonNormativeStatement(model: Model, el: ElementRecord): boolean {
  for (let cur = el.ownerId; cur != null; ) {
    const owner = model.get(cur);
    if (!owner) return false;
    if (isNonNormativeStatement(model, owner.id)) return true;
    cur = owner.ownerId;
  }
  return false;
}

/** A statement tagged `#prose` or `#prompt` that {@link obligationsOf} leaves out, with what is formal about it. */
export interface TaggedStatement {
  statement: ContractRef;
  kind: 'prose' | 'prompt';
  /** The clauses under this tag, the nearest one to each: written, and read by no engine. */
  clauses: ContractRef[];
  /** What the model says satisfies the statement. */
  satisfiedBy: ContractRef[];
}

const SATISFY_LINKS = new Set(['Satisfy', 'SatisfyRequirementUsage']);

/**
 * The tagged statements a run over the obligations says nothing about: every requirement tagged `#prose` or `#prompt`,
 * and anything else so tagged that has a clause under it (a constraint, or a package of requirements). A tagged part
 * with no clause leaves nothing out and is not listed.
 */
export function taggedStatements(model: Model, scopeId?: ElementId): TaggedStatement[] {
  const inScope = scopeFilter(model, scopeId);
  const clausesUnder = new Map<ElementId, ContractRef[]>();
  for (const el of model.userAll()) {
    if (!RELATION_KINDS.has(el.eClass) || !isUserModelElement(model, el)) continue;
    const { expression, requirementRole } = el.attrs;
    const written = typeof expression === 'string' && expression.trim() !== '';
    if (!written && requirementRole !== 'require' && requirementRole !== 'assume') continue;
    for (let cur: ElementRecord | undefined = el; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
      if (!isNonNormativeStatement(model, cur.id)) continue;
      const list = clausesUnder.get(cur.id);
      if (list) list.push(ref(model, el));
      else clausesUnder.set(cur.id, [ref(model, el)]);
      break;
    }
  }
  const out: TaggedStatement[] = [];
  for (const el of model.userAll()) {
    if (!isUserModelElement(model, el) || !inScope(el)) continue;
    // The WRITTEN tag: a `doc` reads as prose with no tag on it, and leaves nothing out.
    const kind = writtenStatementKind(model, el.id);
    if (kind !== 'prose' && kind !== 'prompt') continue;
    const clauses = clausesUnder.get(el.id) ?? [];
    if (!isRequirement(el.eClass) && clauses.length === 0) continue;
    const satisfiers = new Set<ElementId>();
    for (const link of linksToRequirement(model, el.id, SATISFY_LINKS)) satisfiers.add(link.by);
    out.push({
      statement: ref(model, el),
      kind,
      clauses,
      satisfiedBy: [...satisfiers].flatMap((id) => {
        const by = model.get(id);
        return by ? [ref(model, by)] : [];
      }),
    });
  }
  return out;
}

/** The requirement or case a clause belongs to, walking out through an objective. */
function owningContract(
  model: Model,
  el: ElementRecord,
  byId: ReadonlyMap<ElementId, Contract>,
): Contract | undefined {
  for (let cur = el.ownerId; cur != null; ) {
    const owner = model.get(cur);
    if (!owner) return undefined;
    const contract = byId.get(owner.id);
    if (contract) return contract;
    cur = owner.ownerId;
  }
  return undefined;
}

/** The status a reading earns, before any evidence exists to change it. */
function statusOf(encodable: Encodable): ObligationStatus {
  return encodable === true ? 'open' : 'not-encodable';
}

/**
 * Every obligation, premise and axiom in the user's own model.
 *
 * The order is the model's own: relations first, in declaration order, then the
 * feature values and the binding edges, then one `no-formal-clause` row per
 * requirement that carries no relation at all. That last group is what makes
 * the worklist COMPLETE over the requirement set: a requirement with prose and
 * no constraint body is the commonest thing a real requirement set is full of,
 * and omitting it would let `--missing` under-state exactly what it exists to
 * measure.
 */
export function obligationsOf(model: Model, opts: ObligationOptions = {}, unrefused = false): Obligation[] {
  return drain(obligationsSteps(model, opts, unrefused));
}

/** The same in steps, for a page that goes on meanwhile. */
export function* obligationsSteps(model: Model, opts: ObligationOptions = {}, unrefused = false): Steps<Obligation[]> {
  const isInScope = scopeFilter(model, opts.scopeId);
  const inScope = opts.ofNames === undefined ? isInScope : (el: ElementRecord): boolean => el.attrs.onlyNamed === true && isInScope(el);
  const memo: DerivationMemo = new Map();
  // A relation read for several instances is kept from its second read on, and copied per instance.
  cacheReadings(memo);
  const contracts = contractsOf(model);
  const byId = new Map<ElementId, Contract>(contracts.map((c) => [c.id, c]));
  let out: Obligation[] = [];
  /** Requirements that contributed at least one relation, for the `no-formal-clause` sweep. */
  const withClause = new Set<ElementId>();
  /** Every relation read, as it was filed: what {@link wholeRequirementRows} reads again at a satisfier. */
  const read = new Map<ElementId, FiledRelation>();
  // The shared-usage and usage-owned groups F7 expands into per-instance GOAL
  // rows, keyed by relation, and the all-or-nothing goal budget they draw on.
  const groupsByRelation = new Map<ElementId, InstanceGroup[]>();
  for (const g of instanceGroups(model)) {
    const list = groupsByRelation.get(g.relationId);
    if (list) list.push(g);
    else groupsByRelation.set(g.relationId, [g]);
  }
  const goalBudget = { left: opts.maxInstanceGoals ?? MAX_INSTANCE_GOALS, max: opts.maxInstanceGoals ?? MAX_INSTANCE_GOALS };

  // A step is of so many: each alone is far below what a page notices.
  let done = 0;
  const isDue = (): boolean => (done = (done + 1) % 16) === 0;
  for (const el of model.userAll()) {
    if (!isUserModelElement(model, el) || !inScope(el)) continue;
    if (!RELATION_KINDS.has(el.eClass)) continue;
    // A `#prose` / `#prompt` relation binds nothing — the author said so. The
    // tag may be on the clause or on the requirement that owns it, and both
    // readings have to agree with `contractsOf`, which drops the whole
    // requirement.
    if (isNonNormativeStatement(model, el.id) || underNonNormativeStatement(model, el)) continue;
    if (isDue()) yield;
    const raw = el.attrs.expression;
    if (typeof raw !== 'string' || raw.trim() === '') {
      // Its body is written elsewhere, and this model is no reading that has it put in: an assert is then an axiom this
      // lane does not read (A4), and a plain one an obligation, which holds nothing back.
      const typed = typedAssertRefusal(model, el);
      if (typed === undefined) continue;
      const contract = owningContract(model, el, byId);
      const encodable = { reason: 'unread-definition' as const, detail: typed };
      const asWritten = roleOf(el, false) ?? { role: 'axiom' as const, source: 'assert' as const };
      const filed = opts.fromKeywords ? keywordRole(model, el, asWritten) : asWritten;
      out.push({
        requirement: contract ? contractRef(contract) : null,
        shortId: contract?.shortId ?? '',
        subject: contract?.subject ?? null,
        role: filed.role,
        source: filed.source,
        element: ref(model, el),
        expression: '',
        node: null,
        vars: [],
        sortPerVar: {},
        scaled: false,
        encodable,
        nonlinear: false,
        verifiedBy: contract?.verifiedBy ?? [],
        method: contract ? methodOf(model, contract.id) : null,
        evidence: [],
        status: statusOf(encodable),
        ...claimed(model, contract),
        ...(filed.provenance ? { provenance: filed.provenance } : {}),
      });
      continue;
    }
    const asWritten = roleOf(el, topIsComparison(raw));
    if (!asWritten) continue;
    const filed = opts.fromKeywords ? keywordRole(model, el, asWritten) : asWritten;
    const reading = readRelation(
      model,
      el,
      raw,
      memo,
      // A calculation's bare body defines the calculation itself, so the
      // relation is the joining equality rather than the expression alone.
      filed.source === 'calculation' && el.declaredName ? el.declaredName : undefined,
    );
    // What the body of a `satisfy` requires or assumes is asked of what it names, as a clause of its requirement ({@link wholeRequirementRows}).
    const satisfy = filed.role === 'axiom' ? undefined : model.get(el.ownerId ?? '');
    const asks = satisfy?.eClass !== 'Satisfy' ? undefined : sharedDefinitions(model).satisfaction(satisfy.id);
    if (asks !== undefined || (satisfy?.eClass === 'Satisfy' && satisfy.attrs.isInPlaces === true)) {
      const contract = asks && byId.get(asks.requirement.id);
      if (contract) withClause.add(contract.id);
      read.set(el.id, { el, raw, filed, ...(contract ? { contract } : {}) });
      continue;
    }
    const contract = owningContract(model, el, byId);
    if (contract) withClause.add(contract.id);
    // A relation OWNED by a usage U (R17c/R17): its own row is U's generic
    // reading, and each other instance gets a row of its own (F7).
    const owned = groupsByRelation.get(el.id)?.find((g) => g.usageId === el.ownerId);
    const unread = unreadAxiom(filed.role, reading.encodable, reading.unread);
    // Take the owned group's rows from the run's goal budget BEFORE its own row
    // is filed: over budget, that row is the group's refusal, never a generic
    // row with no instances beside it (A.7, all-or-nothing). `undefined` means
    // the row is not budgeted at all — an asserted relation keeps its axiom.
    const ownedFits =
      owned !== undefined && owned.expanded && filed.role !== 'axiom'
        ? takeGoalBudget(owned, goalBudget, false)
        : undefined;
    const encodable =
      filed.source === 'calculation' && isParameterisedCalculation(model, el)
        ? parameterisedCalculation(reading.encodable)
        : owned !== undefined && owned.expanded
          ? ownedFits === false
            ? goalBudgetRefusal(model, el, owned, goalBudget.max)
            : unread
          : owned !== undefined && filed.role !== 'axiom'
            ? { reason: 'unread-definition' as const, detail: owned.refusal!.sentence }
            : usageOwnedGoal(model, el, filed.role, relationNamesOf(raw), unread);
    const instances = filed.source !== 'calculation'
      ? instanceRows(
          model,
          el,
          raw,
          filed,
          memo,
          contract,
          undefined,
          groupsByRelation.get(el.id),
          goalBudget,
          ownedFits === true ? owned : undefined,
        )
      : undefined;
    if (filed.source !== 'calculation') read.set(el.id, { el, raw, filed, ...(contract ? { contract } : {}) });
    const sharedWith = instances?.shared[0];
    // A refused asserted conjunction is filed as its conjuncts, `<id>#<i>`, each the axiom it would be written alone
    // ({@link conjunctAxioms}).
    const split =
      filed.role === 'axiom' && encodable !== true && sharedWith === undefined && (instances?.rows.length ?? 0) === 0
        ? conjunctAxioms(model, el, filed, memo, contract)
        : undefined;
    if (split !== undefined) {
      out.push(...split);
      continue;
    }
    out.push({
      requirement: contract ? contractRef(contract) : null,
      shortId: contract?.shortId ?? '',
      subject: contract?.subject ?? null,
      role: filed.role,
      source: filed.source,
      element: ref(model, el),
      // The relation as read, which for a calculation is the joining equality
      // (`c1 == s.a + s.b`) rather than the value expression alone.
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable: sharedWith ? sharedAtOwner(model, el, sharedWith, encodable) : encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: contract?.verifiedBy ?? [],
      method: contract ? methodOf(model, contract.id) : null,
      evidence: [],
      status: statusOf(sharedWith ? sharedAtOwner(model, el, sharedWith, encodable) : encodable),
      ...claimed(model, contract),
      ...(filed.provenance ? { provenance: filed.provenance } : {}),
      ...readFields(reading),
    });
    if (instances) out.push(...instances.rows);
    // A usage-owned relation's own row is its generic row; file each other
    // instance beside it (F7), no separate generic row. An asserted relation
    // keeps its axiom and files no per-instance rows (A.7), and a group over the
    // run's goal budget keeps the refusal its own row now carries.
    if (owned !== undefined && owned.expanded && filed.role !== 'axiom' && ownedFits === true) {
      out.push(...groupGoalRows(model, el, raw, filed, memo, contract, owned, false));
    }
  }

  for (const el of model.userAll()) {
    if (!isUserModelElement(model, el) || !inScope(el)) continue;
    if (isDue()) yield;
    const row = featureValueAxiom(model, el, memo);
    if (row) out.push(row);
    out.push(...bindingRows(model, el, memo));
  }
  // A redefinition that states nothing — an implicit connector-end copy
  // included — reads the value it redefines in its own context.
  for (const el of model.userAll()) {
    if (el.attrs.isLibrary === true || !inScope(el)) continue;
    if (isDue()) yield;
    const row = redefinedValueAxiom(model, el, memo);
    if (row) out.push(row);
  }
  yield;
  out.push(...clashRows(model, memo, inScope));
  yield;

  for (const el of model.userAll()) {
    if (!isUserModelElement(model, el) || !inScope(el)) continue;
    if (!isBindingEdge(el)) continue;
    if (isDue()) yield;
    const row = bindAxiom(model, el, memo);
    if (row) out.push(row);
    out.push(...bindingInstanceRows(model, el, memo));
  }
  yield;
  out.push(...wholeRequirementRows(model, out, read, byId, memo, inScope));
  yield;
  // What is asked of an instance may be asked of another in turn, by what holds there.
  yield;
  let held = instanceRelationRows(model, out, memo, opts.whole ?? [], opts.ofNames);
  yield;
  const placeBudget = { left: opts.places === true ? goalBudget.max : -1, max: goalBudget.max };
  for (;;) {
    yield;
    const more = rowsElsewhere(model, out, held, read, byId, memo, placeBudget);
    if (more.length === 0) break;
    out = besideTheirOwn(out, more);
    held = instanceRelationRows(model, out, memo, opts.whole ?? [], opts.ofNames);
  }
  out.push(...held);
  // It says for whom the clause is not judged, which the row of a clause not read does not: one of them stands.
  const forAnother = new Map(takenForAnotherRows(model, contracts.filter((c) => withClause.has(c.id)), out, inScope).map((o) => [o.element.id, o]));
  out = out.filter((o) => !(isUnread(o) && o.instance !== undefined && forAnother.get(o.instance.baseId)?.requirement?.id === o.instance.contextId));
  out.push(...forAnother.values());
  out = withoutUnreadParameters(model, out, opts.measured === undefined ? [] : [opts.measured]);

  for (const contract of contracts) {
    if (isDue()) yield;
    if (withClause.has(contract.id)) continue;
    // A usage whose DEFINITION carries the clauses has a body; it simply does
    // not own it. Filing it as `no-formal-clause` would say something false
    // about the model ("prose only, nothing to encode" about a requirement with
    // a constraint) and would inflate `--missing`, which is the figure §6 calls
    // the deliverable that measures encodability. The clause is filed once, on
    // the definition's own row.
    if (contract.clausesInheritedFrom.length > 0) continue;
    if (opts.scopeId !== undefined && !inScope(model.require(contract.id))) continue;
    out.push({
      requirement: contractRef(contract),
      shortId: contract.shortId,
      subject: contract.subject,
      role: 'obligation',
      source: 'none',
      element: contractRef(contract),
      expression: '',
      node: null,
      vars: [],
      sortPerVar: {},
      scaled: false,
      encodable: {
        reason: 'no-formal-clause',
        detail: noFormalClauseDetail(model, contract.id, out),
      },
      nonlinear: false,
      verifiedBy: contract.verifiedBy,
      method: methodOf(model, contract.id),
      evidence: [],
      status: 'no-formal-clause',
      ...claimed(model, contract),
    });
  }

  // A part-valued binding no end of which stands for the other may carry a
  // value (equatedPartsRefusal): no goal that may read one is encoded, as the
  // validation surface judges none, under a reason of its own — a limit of
  // this tool, not a defect in the relation (`unread-binding`). Axioms stay
  // facts.
  for (const o of out) {
    if (isDue()) yield;
    if (o.role === 'axiom' || o.encodable !== true) continue;
    const equated = equatedPartsRefusal(model, o.instance?.baseId ?? o.element.id, o.expression, o.instance);
    if (equated === undefined) continue;
    o.encodable = { reason: 'unread-binding', detail: equated };
    o.status = statusOf(o.encodable);
  }
  // But for what is asserted over an end or a reference: nothing that reads the other end is refused for the part this one stands for.
  for (const o of out) {
    if (isDue()) yield;
    if (o.role !== 'axiom' || o.encodable !== true || o.instance === undefined || o.instance.text !== undefined) continue;
    const beside = besideRefusal(model, o);
    const usage = beside === undefined ? model.get(o.instance.contextId) : undefined;
    const ofOne = usage === undefined ? undefined : ofOneOfSeveral(model, usage, o.expression);
    if (beside === undefined && ofOne === undefined) continue;
    o.encodable = beside !== undefined ? { reason: 'unread-binding', detail: beside } : { reason: 'unread-definition', detail: ofOne! };
    o.status = statusOf(o.encodable);
  }
  // Two parts said to be equal and constraints asserted by their names are read as symbols nothing else reads: asserted so, they
  // would limit nothing in the parts, nor what the constraints say. So would a value that is a constraint, `ok = levelOk`, and what is
  // required so: a design is found beside it that has none of it.
  for (const o of out) {
    if (isDue()) yield;
    if (o.encodable !== true) continue;
    const isValue = o.source === 'feature-value' || o.source === 'bind';
    if (isValue && !o.vars.some((v) => v.featureId !== o.element.id && isConstraintUsage(model, v.featureId))) continue;
    if (o.role === 'obligation' && o.vars.some((v) => isOneOfEnumeration(model, v.featureId))) continue;
    const refused = refusedByName(model, o);
    if (refused === undefined) continue;
    o.encodable = refused;
    o.status = statusOf(o.encodable);
  }
  // What is asserted in something that need not be there is no fact of what is around it.
  const onlyThere = new Map<ElementId, string | undefined>();
  for (const o of out) {
    if (o.role !== 'axiom' || o.source !== 'assert' || o.encodable !== true) continue;
    const id = o.instance?.baseId ?? o.element.id.replace(/#\d+$/, '');
    const el = model.get(id);
    if (el !== undefined && !onlyThere.has(id)) onlyThere.set(id, saidOnlyThere(model, el));
    const why = onlyThere.get(id);
    if (why === undefined) continue;
    o.encodable = { reason: 'unread-definition', detail: why };
    o.status = statusOf(o.encodable);
  }
  yield;
  tellWhatIsUnread(model, out, opts.scopeId === undefined);
  yield;
  // The meeting facts come from the whole model: a scoped worklist sees only its own axiom rows, and would carry a
  // bound the whole-model verify refuses as meeting a partner outside the scope.
  if (!unrefused) {
    const whole = opts.scopeId === undefined ? out : obligationsOf(model, {}, true);
    refuseMeetingBounds(out, whole);
    withhold(out, misreadRows(model, whole));
  }
  if (opts.missing) return out.filter((o) => o.status === 'no-formal-clause' || o.status === 'not-encodable');
  if (opts.ofNames === undefined) out.push(...rowsByNames(model, opts, out));
  if (opts.scopeId === undefined && !opts.fromKeywords && opts.maxInstanceGoals === undefined && opts.places !== true) {
    DEFAULT_WORKLISTS.set(out, { model, rev: model.rev });
  }
  return out;
}

/**
 * A refused row for each statement that another name of a thing says of it (./said-beside), at each place that has the name: over the numbers
 * it may be about, so that whatever is asked of these knows that it is not read. A binding of what is one number there says nothing,
 * nor does one of two that another binding makes one there.
 */
function rowsByNames(model: Model, opts: ObligationOptions, rows: readonly Obligation[]): Obligation[] {
  const said = saidByNames(model);
  if (said === undefined) return [];
  const numbersOf = (r: Obligation): string[] => [...new Set(r.vars.map((v) => v.symbol ?? v.qualifiedName))].sort();
  const bound = new Set(rows.flatMap((r) => (r.role === 'axiom' && r.source === 'bind' && r.encodable === true ? [numbersOf(r).join('\n')] : [])));
  const joinsWhatIsReadAsOther = (b: ElementRecord | undefined): boolean => [b?.source?.[0], b?.target?.[0]].some((end) => end !== undefined && standsForOf(model).has(end));
  return obligationsOf(said, { ...opts, ofNames: rows }, true).flatMap((r) => {
    const { eClass, attrs: { why, saidBy } = {} } = said.get(r.instance?.baseId ?? r.element.id) ?? {};
    if (r.role !== 'axiom' || typeof why !== 'string') return [];
    // Of two parts of which the one is read as the other, now that a default of it is open, there is nothing left to say.
    if (eClass === 'BindingConnectorAsUsage' && typeof saidBy === 'string' && joinsWhatIsReadAsOther(model.get(saidBy))) return [];
    const numbers = r.source === 'bind' ? numbersOf(r) : [];
    if (numbers.length === 1 || (numbers.length > 1 && bound.has(numbers.join('\n')))) return [];
    const encodable = { reason: 'unread-definition' as const, detail: why };
    return [{ ...r, node: null, encodable, status: statusOf(encodable), onlyNamed: true as const }];
  });
}

/** Leaves each goal undecided that reads something else than what stands in its place: `why`, by the id of its element ({@link misreadRows}). */
function withhold(rows: readonly Obligation[], { why, apart }: Misread): void {
  for (const o of rows) {
    if (o.encodable !== true) continue;
    const other = apart.get(o.element.id);
    if (other !== undefined) o.apart = other;
    const detail = why.get(o.element.id);
    if (detail === undefined) continue;
    o.withheld = detail;
    o.encodable = { reason: 'unread-definition', detail };
    o.status = statusOf(o.encodable);
  }
}

/**
 * Why `o`, asserted in a usage by its type, is no fact of what is beside that usage ({@link equatedPartsRefusal}): over the names of
 * the outermost one that has the usage, it reads a part that another part is, with a value of its own (`part b1 :> ba { … }`).
 */
function besideRefusal(model: Model, o: Obligation): string | undefined {
  if (o.source !== 'assert' || o.instance === undefined) return undefined;
  const { baseId, contextId, path } = o.instance;
  const constraint = equatedPartsRefusal(model, baseId, o.expression, o.instance) === undefined ? undefined : model.get(baseId.split('#')[0]!);
  const way = constraint === undefined ? [] : wayDown(model, path ?? sharedDefinitions(model).instanceNameOf(contextId), contextId);
  if (constraint === undefined || way.length < 2) return undefined;
  const as = overNamesOf(model, way, constraint);
  if (!('text' in as)) return refusalOfKind(model, 'subsetting', baseId, o.expression, o.instance);
  return refusalOfKind(model, 'subsetting', constraint.id, as.text, { contextId: way[0]!.at.id, path: way[0]!.instance });
}

/**
 * What `el` asserts in the usage `context`, the instance `path`, where it reads an end that is connected and that the reading does
 * not say the feature of: over the names of the outermost one that has the usage. Its own names would be about nothing: where the
 * others cannot be told, it is about what is connected, or about anything. `undefined` where it reads no such end.
 */
function overEndsRow(model: Model, el: ElementRecord, context: ElementRecord, path: string, memo: DerivationMemo): Obligation | undefined {
  const unread = refusalOfKind(model, 'end', el.id, (el.attrs.expression as string).trim(), { contextId: context.id, path });
  const joined = unread === undefined ? [] : connectedTo(model, context);
  if (unread === undefined || joined?.length === 0) return undefined;
  const way = wayDown(model, path, context.id);
  const as = way.length < 2 ? { why: unread } : overNamesOf(model, way, el);
  const row = inheritedAssertRow(model, el, way[0]!.at, way[0]!.instance, path, as, memo, way.map((s) => s.at));
  if ('text' in as) return row;
  return joined === undefined ? { ...row, readsAnything: true } : { ...row, unreadDeps: [...new Set(joined.flatMap((f) => [...insideOf(model, f.id)]))] };
}

/** The instance `path` of `reader`, and what has it, the outermost first and without the packages: each with its name in the one before. */
function wayDown(model: Model, path: string, reader: ElementId): { at: ElementRecord; name: string | undefined; instance: string }[] {
  const frames = framesOf(model, path);
  return [...frames, { instance: path, reader }].map((f, k) => ({ at: model.require(f.reader), name: k === 0 ? undefined : f.instance.slice(frames[k - 1]!.instance.length + 2), instance: f.instance }));
}
const framesOf = (model: Model, instance: string): InstanceFrame[] => (sharedDefinitions(model).framesAbove(instance) ?? []).filter((f) => !model.require(f.reader).eClass.endsWith('Package'));

/** The feature whose value the row states, where it states one. */
export const featureOfValue = (r: Pick<Obligation, 'source' | 'element' | 'instance'>): ElementId | undefined => (r.source === 'feature-value' ? (r.instance?.featureId ?? r.element.id) : undefined);

/** `id` and all it redefines: a relation on one of them is on the others. */
export const redefinedLine = (model: Model, id: ElementId): ElementId[] => [id, ...(model.has(id) ? redefinedClosure(model, model.require(id)).map((g) => g.id) : [])];

/**
 * Why `row`, taken for a fact, is not read where it names a constraint, a whole, or one of an enumeration. That two of an enumeration
 * are equal can always be met, by one literal for both, and is read; how many can differ is told by the literals, which are not.
 */
export function refusedByName(model: Model, { vars, node }: Pick<Obligation, 'vars' | 'node'>): Refusal | undefined {
  const v = vars.find((x) => isReadByNameOnly(model, x.featureId));
  if (v === undefined) return undefined;
  if (vars.some((x) => isOneOfEnumeration(model, x.featureId))) {
    if (node?.kind === 'binary' && node.op === '==' && node.left.kind === 'ref' && node.right.kind === 'ref' && vars.every((x) => isOneOfEnumeration(model, x.featureId))) return undefined;
    return { reason: 'unread-definition', detail: `\`${vars.find((x) => isOneOfEnumeration(model, x.featureId))!.path}\` is one of an enumeration, and which ones there are is not read` };
  }
  const constraint = isConstraint(model.require(v.featureId));
  return { reason: 'unread-definition', detail: constraint ? `\`${v.path}\` is a constraint, and what it says is not read through its name` : `\`${v.path}\` has features of its own, and what is said of it as a whole is not read` };
}

const isConstraintUsage = (model: Model, id: ElementId): boolean => { const f = model.get(id); return f !== undefined && f.attrs.isLibrary !== true && isConstraint(f); };

const isInDefinition = (model: Model, id: ElementId): boolean => { for (let e = model.get(id); e !== undefined; e = e.ownerId === null ? undefined : model.get(e.ownerId)) if (isDefinition(e.eClass)) return true; return false; };

/** Is `id` typed by an enumeration whose literals are names alone, with no features of their own? */
function isOneOfEnumeration(model: Model, id: ElementId): boolean {
  return model.has(id) && model.typesOf(id).some((t) => t.eClass === 'EnumerationDefinition' && !effectiveFeatures(model, t.id).some((x) => x.attrs.isLibrary !== true && isUsage(x.eClass) && x.eClass !== 'EnumerationUsage'));
}

/** Is `id` a constraint, or a whole with features of its own, which a relation of values reads no more of than its name? */
export function isReadByNameOnly(model: Model, id: ElementId): boolean {
  const f = model.get(id);
  if (f === undefined || f.attrs.isLibrary === true) return false;
  if (f.eClass === 'AttributeUsage') return isStructuredByType(model, f);
  return isConstraint(f) || (isStructuralUsage(f) && effectiveFeatures(model, id).some((x) => x.attrs.isLibrary !== true && isUsage(x.eClass)));
}
const isStructuralUsage = (f: ElementRecord): boolean => /^(?:Item|Part|Port|Occurrence|Reference)Usage$/.test(f.eClass);

/** `id` and all that is in it, each with what it redefines: what a relation on something in it lists. */
function insideOf(model: Model, id: ElementId, into = new Set<ElementId>()): Set<ElementId> {
  if (into.has(id)) return into;
  for (const g of redefinedLine(model, id)) into.add(g);
  for (const f of effectiveFeatures(model, id)) if (f.attrs.isLibrary !== true && isUsage(f.eClass)) insideOf(model, f.id, into);
  return into;
}

/** `id`, and of the subject of a requirement those of the definitions it is of, whose place it takes with no word of it. */
function subjectsAbove(model: Model, id: ElementId): ElementId[] {
  const f = model.get(id);
  if (f?.attrs.requirementRole !== 'subject' || f.ownerId === null) return [id];
  return [id, ...generalizationsOf(model, f.ownerId).flatMap((g) => model.children(g.id).filter((c) => c.attrs.requirementRole === 'subject').map((c) => c.id))];
}

/** The library's number types that not every number is one of. */
const WHOLE_NUMBERS = new Set(['ScalarValues::Integer', 'ScalarValues::Natural', 'ScalarValues::Positive']);
/** Does the type of `f` leave values out? */
const isOfWholeNumbers = (model: Model, id: ElementId): boolean => model.has(id) && generalizationsOf(model, id).some((g) => g.attrs.isLibrary === true && WHOLE_NUMBERS.has(model.qualifiedName(g.id)));

/**
 * Says of each relation that no engine can assert what it is about beside what it lists: of a text no reader takes whole it lists
 * few of its names, or none ({@link ./unread-reach}).
 *
 * A refused value `f == E` leaves f free to be what E is, whatever that reads: it rules nothing out while no other relation reads f.
 * Where one does, that is one on what E reads as well: `f <= 4.0` beside `f = max(a, 1.0)` leaves no a of 5. So does a type that
 * leaves values out, and a second value for the same f, `:>> f = 4.0` in a special.
 *
 * A reference said to be a part, `ref part :>> r = p`, is followed where something reads `r.load`, and no goal that may take another
 * way through it is read. So what is not read of it limits p only where something is asserted of what r has, as its type may do
 * (`r : Low = p`), or where r is said to be another part as well. TODO: with `r : Low = p` p is not held back where nothing reads r.
 * In a worklist that is not the `whole` one the other may be missing, and is taken to be there.
 */
function tellWhatIsUnread(model: Model, rows: readonly Obligation[], whole: boolean): void {
  const lineOf = (id: ElementId): ElementId[] => redefinedLine(model, id);
  const own = featureOfValue;
  const short = new Map<Obligation, About | undefined>();
  for (const r of rows) {
    if (r.encodable === true && (r.node === null || !callsSomething(r.node))) continue;
    // A feature of which there is none has no value, whatever has one, and a binding that lists its two ends says no more.
    if (r.source === 'feature-value' && isAbsentValue(model.get(r.instance?.baseId ?? r.element.id)?.attrs.value)) continue;
    if (r.source === 'bind' && r.vars.length === 2 && !r.vars.some((v) => isConstraintUsage(model, v.featureId))) continue;
    const about = aboutOf(model, r.instance?.baseId ?? r.element.id, r.expression);
    const listed = new Set(r.vars.flatMap((v) => lineOf(v.featureId)));
    if (about === undefined || about.nothing || about.beyond || about.named.size === 0 || ![...about.named].every((id) => listed.has(id))) short.set(r, about);
  }
  if (short.size === 0) return;
  const read = new Set<ElementId>();
  for (const r of rows) for (const id of [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? []), ...(short.get(r)?.features ?? [])]) if (id !== own(r)) for (const g of lineOf(id)) read.add(g);
  const values = new Map<string, number>();
  const placeOf = (r: Obligation): string => `${own(r)} ${r.instance?.symbol ?? ''}`;
  for (const r of rows) if (own(r) !== undefined) values.set(placeOf(r), (values.get(placeOf(r)) ?? 0) + 1);
  // What is asserted of features, or read by another's value. A value they have by the type of r is not looked at: p mostly has its own.
  const stated = new Set<ElementId>();
  const isReference = (f: ElementId | undefined): f is ElementId => f !== undefined && subjectsAbove(model, f).some((id) => isReadByNameOnly(model, id));
  for (const r of rows) {
    if (r.role === 'obligation' || isReference(own(r))) continue;
    for (const id of [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? []), ...(short.get(r)?.features ?? [])]) if (id !== own(r)) stated.add(id);
  }
  for (const [r, about] of short) {
    const f = own(r);
    // One that a flow gives at some time is that number alone ({@link ./value-flows}).
    if (f !== undefined && model.get(f)?.attrs.leftOpen === true) { r.unreadDeps = [f]; continue; }
    if (isReference(f) && values.get(placeOf(r)) === 1) {
      const inside = [...subjectsAbove(model, f), ...standInsFor(model, [model.require(f)]).map((s) => s.f.id)].flatMap((id) => [...insideOf(model, id)]);
      if (!inside.some((id) => stated.has(id))) continue;
    }
    if (f !== undefined && (isOfWholeNumbers(model, f) || values.get(placeOf(r))! > 1)) r.valueIsLimited = true;
    else if (f !== undefined && whole && !lineOf(f).some((id) => read.has(id))) continue;
    if (about === undefined) {
      if (f !== undefined || r.vars.length > 0) r.readsAnything = true;
      continue;
    }
    // A statement that lists nothing is about anything as it is, and stays so where one of its names is not found.
    if (f === undefined && about.nothing && r.vars.length === 0) continue;
    if (about.features.size > 0) r.unreadDeps = [...new Set([...(r.unreadDeps ?? []), ...about.features])];
  }
}

/**
 * `rows` without the values of the parameters of constraints that no relation reads, nor `asked` names. The body of a constraint
 * has them in it already ({@link ./constraint-bodies}): beside it `in most = 100.0` bounds nothing. A parameter that is given two
 * values keeps both rows, which contradict each other.
 */
function withoutUnreadParameters(model: Model, rows: Obligation[], asked: readonly ElementId[]): Obligation[] {
  const ofParameter = new Map<ElementId, Obligation[]>();
  for (const r of rows) {
    if (r.role !== 'axiom' || r.source !== 'feature-value') continue;
    const id = r.instance?.featureId ?? r.element.id;
    if (/^Constraint/.test(model.get(model.get(id)?.ownerId ?? '')?.eClass ?? '')) ofParameter.set(id, [...(ofParameter.get(id) ?? []), r]);
  }
  if (ofParameter.size === 0) return rows;
  const lineOf = (id: ElementId): ElementId[] => [id, ...redefinedClosure(model, model.require(id)).map((g) => g.id)];
  const byLine = new Map<ElementId, ElementId[]>();
  for (const id of ofParameter.keys()) for (const g of lineOf(id)) byLine.set(g, [...(byLine.get(g) ?? []), id]);
  const unread = new Set([...ofParameter].flatMap(([id, of]) => (of.length === 1 ? [id] : [])));
  const rowsOf = new Set([...unread].flatMap((id) => ofParameter.get(id)!));
  const read = [...asked, ...rows.filter((r) => !rowsOf.has(r)).flatMap((r) => r.vars.map((v) => v.featureId))];
  const seen = new Set<ElementId>();
  for (const f of read) {
    if (seen.has(f)) continue;
    seen.add(f);
    for (const id of (model.has(f) ? lineOf(f) : [f]).flatMap((g) => byLine.get(g) ?? [])) {
      if (!unread.delete(id)) continue;
      for (const r of ofParameter.get(id)!) read.push(...r.vars.map((v) => v.featureId));
    }
  }
  const left = new Set([...unread].flatMap((id) => ofParameter.get(id)!));
  return left.size === 0 ? rows : rows.filter((r) => !left.has(r));
}

/**
 * Carry the asserted bare bounds over a `default` a binding makes give way and gives no value
 * ({@link RelationReading.givenWay}), or refuse them: `x >= 0.0` and `x <= 10.0` (perf9b's N0) constrain the symbol
 * and fix nothing, but a pair that meets (`L >= 5.0` with `L <= 5.0`) fixes it as `L == 5.0` does, and no assertion
 * gives a default a value (decision 14), so those are refused, as every asserted relation over such a default was.
 * The symbols an identity axiom joins (a binding, `a == b`) are one component, and the bounds of a component are
 * every bare bound and every `== number` of an axiom row over one of its symbols. A component holding an integer
 * sort takes integer values only, so its bounds meet where they leave one whole number or none (`N >= 4.5` with
 * `N <= 5.5` fixes N at 5, K3). A component whose members cannot be compared in raw magnitudes (a unit, a Boolean
 * sort, a restricted domain on any of them) is refused whole.
 * Drops the {@link Obligation.givenWay} field, which only this pass reads.
 */
function refuseMeetingBounds(out: Obligation[], facts: readonly Obligation[]): void {
  const flagged = out.filter((o) => o.givenWay !== undefined);
  if (flagged.length === 0) return;
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const symbolOf = (row: Obligation, path: string): string | undefined => {
    const v = row.vars.find((x) => x.path === path);
    return v ? (v.symbol ?? v.qualifiedName) : undefined;
  };
  const axioms = facts.filter((o) => o.role === 'axiom' && o.encodable === true && o.node !== null);
  // What a member can be compared as: false for a unit, a Boolean sort, a restricted domain; an integer sort is
  // compared, and makes its component integral.
  const plain = new Map<string, boolean>();
  const integral = new Set<string>();
  const note = (row: Obligation, v: Obligation['vars'][number]): string => {
    const sym = v.symbol ?? v.qualifiedName;
    const sort = row.sortPerVar[v.path];
    const ok =
      (sort === 'Real' || sort === 'Int') && v.unit === null && v.siFactor === 1 && v.siOffset === 0 && v.restricted === undefined && !row.scaled;
    plain.set(sym, (plain.get(sym) ?? true) && ok);
    if (sort === 'Int') integral.add(sym);
    return sym;
  };
  for (const row of axioms) {
    for (const v of row.vars) note(row, v);
    const n = row.node!;
    if (n.kind === 'binary' && n.op === '==' && n.left.kind === 'ref' && n.right.kind === 'ref') {
      const a = symbolOf(row, refText(n.left));
      const b = symbolOf(row, refText(n.right));
      if (a !== undefined && b !== undefined) parent.set(find(a), find(b));
    }
  }
  interface Component {
    lower?: { value: number; strict: boolean; at: string };
    upper?: { value: number; strict: boolean; at: string };
    comparable: boolean;
    /** A member takes integer values only, and so does every member equal to it. */
    integral?: boolean;
    pinned?: string;
  }
  const components = new Map<string, Component>();
  const componentOf = (sym: string): Component => {
    const root = find(sym);
    let c = components.get(root);
    if (!c) components.set(root, (c = { comparable: true }));
    return c;
  };
  for (const [sym, ok] of plain) if (!ok) componentOf(sym).comparable = false;
  for (const sym of integral) componentOf(sym).integral = true;
  const take = (c: Component, side: 'lower' | 'upper', value: number, strict: boolean, at: string): void => {
    const cur = c[side];
    const tighter = !cur || (side === 'lower' ? value > cur.value : value < cur.value) || (value === cur.value && strict);
    if (tighter) c[side] = { value, strict, at };
  };
  for (const row of axioms) {
    const n = row.node!;
    const b = bareBoundOf(n);
    if (b) {
      const sym = symbolOf(row, b.path);
      if (sym !== undefined) {
        const c = componentOf(sym);
        take(c, b.side, b.value, b.strict, row.expression);
      }
      continue;
    }
    // `x == 5.0`: both bounds at once.
    if (n.kind === 'binary' && n.op === '==' && (n.left.kind === 'ref') !== (n.right.kind === 'ref')) {
      const [r, k] = n.left.kind === 'ref' ? [n.left, n.right] : [n.right, n.left];
      const sym = r.kind === 'ref' ? symbolOf(row, refText(r)) : undefined;
      if (sym !== undefined && k.kind === 'num') {
        const c = componentOf(sym);
        take(c, 'lower', k.value, false, row.expression);
        take(c, 'upper', k.value, false, row.expression);
      }
    }
  }
  // A derived row (`s = load * 2.0`) reads two roots without merging them, so a lower bound on one and an upper bound
  // on another can meet through the row where this pass cannot compare them. Such a group holding both kinds of bare
  // bound was refused whole for it (reads2 (14)); HD2 carries the bounds and leaves the comparison to the encoder,
  // which reads the derived relation (GWD/GWE).
  // Over the integers, the bounds meet where the whole numbers they allow are one or none: `> 4` is `>= 5`, `< 6` is
  // `<= 5`.
  const meets = (c: Component): boolean => {
    if (c.lower === undefined || c.upper === undefined) return false;
    if (!c.integral) return c.lower.value >= c.upper.value;
    const lo = c.lower.strict ? Math.floor(c.lower.value) + 1 : Math.ceil(c.lower.value);
    const hi = c.upper.strict ? Math.ceil(c.upper.value) - 1 : Math.floor(c.upper.value);
    return hi <= lo;
  };
  for (const row of flagged) {
    const { path, why } = row.givenWay!;
    delete row.givenWay;
    if (row.encodable !== true) continue;
    const sym = symbolOf(row, path);
    const c = sym !== undefined ? components.get(find(sym)) : undefined;
    const reason =
      c === undefined || !c.comparable
        ? 'bounds on the features it is joined to cannot be compared (a unit, a Boolean sort or a restricted domain)'
        : meets(c)
          ? c.integral && c.lower!.value < c.upper!.value
            ? `its asserted bounds (\`${c.lower!.at}\` and \`${c.upper!.at}\`) leave an integer one whole number or none, which would give it a value`
            : `its asserted bounds meet (\`${c.lower!.at}\` and \`${c.upper!.at}\`), which would give it a value`
          : undefined;
    if (reason === undefined) continue;
    row.encodable = {
      reason: 'unread-definition',
      detail:
        `the axiom reads \`${path}\`, a \`default\` a binding makes give way and gives no value (${why}); ${reason}, and no ` +
        'assertion gives a default a value, so the axiom is not carried',
    };
    row.status = statusOf(row.encodable);
  }
}

/**
 * The worklists {@link obligationsOf} returned with its DEFAULT options, and
 * the model and revision each was read from. A caller that hands such a list
 * back (`checkBounds`' `rows`) is trusted only if the list is one of these:
 * rows from `obligationsOf(m, { scopeId })`, from another model, or built by
 * hand would otherwise give a bound over the wrong axiom set without a word.
 */
const DEFAULT_WORKLISTS = new WeakMap<readonly Obligation[], { model: Model; rev: number }>();

/** True when `rows` is the default worklist of `model` as it stands now. */
export function isCurrentWorklist(model: Model, rows: readonly Obligation[]): boolean {
  const from = DEFAULT_WORKLISTS.get(rows);
  return from !== undefined && from.model === model && from.rev === model.rev;
}

/** A contract, as the reference every row carries. */
function contractRef(contract: Contract): ContractRef {
  return {
    id: contract.id,
    eClass: contract.eClass,
    ...(contract.declaredName !== undefined ? { declaredName: contract.declaredName } : {}),
    qualifiedName: contract.qualifiedName,
  };
}

/** The `verificationMethod` facet, when the requirement declares one. */
function methodOf(model: Model, id: ElementId): string | null {
  const el = model.get(id);
  if (!el || !REQUIREMENT_KINDS.has(el.eClass)) return null;
  return getRequirementAttr(model, id, 'verificationMethod') ?? null;
}

/** The `verdict` a file claims with nothing behind it, as a spreadable field. */
function claimed(
  model: Model,
  contract: Contract | undefined,
): { claimedVerdict?: string } {
  if (!contract) return {};
  const verdict = claimedVerdictOf(model, contract.id);
  return verdict === undefined ? {} : { claimedVerdict: verdict };
}

/**
 * A feature value read as an axiom.
 *
 * A `=` value is a BINDING in KerML, not a default, so it is a fact the proof
 * context carries. Two shapes reach this function and both are axioms: a
 * literal (`mtow = 18.5 [kg]`), whose axiom is the synthetic equality
 * `mtow == 18.5` in the magnitude the file stores ({@link literalAxiom}); and
 * an expression (`endurance = capacity * f / power`, or `total = (k * 2.0)
 * [GiB]` with its unit), whose axiom is the joining equality the numeric
 * surface already builds.
 *
 * A quoted string value is not a numeric axiom — the requirement-facet carrier
 * writes `attribute status = "open";`, and reading that as a relation would put
 * a requirement's metadata into a proof.
 *
 * NOR IS A METADATA VALUE, for the same reason: a feature of a metadata usage
 * or definition ANNOTATES an element (`@VerificationMethod { kind = (analyze,
 * test); }`, `metadata rk : Risk { :>> level = 3.0; }`) and states nothing
 * about the design. Read as an axiom it was worse than noise: `kind = (analyze,
 * test)` does not parse, so its refusal read nothing and its reach was unknown
 * — a relation that might matter to every requirement set — and `consistency
 * --with-values` stood every set of the file down over an annotation. No
 * relation body can name such a feature either (`p.rk.level` resolves to
 * nothing), so nothing a verdict reads is lost by leaving it out.
 */
function featureValueAxiom(
  model: Model,
  el: ElementRecord,
  memo: DerivationMemo,
): Obligation | undefined {
  const raw = el.attrs.value;
  const name = effectiveNameOf(model, el);
  if (name === undefined || name === '') return undefined;
  if (raw === undefined || raw === null) return undefined;
  if (RELATION_KINDS.has(el.eClass)) return undefined;
  // `assign got := 1;` says what got becomes when the step runs: beside `got := 0` it is no contradiction, and no fact.
  if (el.eClass === 'AssignmentActionUsage') return undefined;
  if (underMetadata(model, el)) return undefined;
  // Which feature an end of a connection is, the reading says and not the text; a relation through one that is not read says why.
  // Where that is an attribute, the end has its value, and what reads the end is about that value.
  if (isValueForEnds(el) && !isEndOfAttribute(model, el)) return undefined;
  // Nor does the text say again, where a part inherits it, which part or port a reference is: that is in what is read by its name.
  if (el.id.includes(AGAIN) && el.eClass !== 'AttributeUsage' && unreadHere(el) === undefined) return undefined;
  // Nor is one the reading leaves unread for its variants to give, which is a fact of each of them all the same: what reads
  // through it is bounded by none of what this lane is given.
  const unread = unreadHere(el);
  // A `default` a binding overrides is no fact: the binding's axiom is. So where the reading holds it back for the binding (./one-thing).
  if ((unread === undefined || el.attrs.heldBack !== undefined) && defaultGivesWay(model, el)) return undefined;
  // One quantity stated twice in different units: the lane pins a symbol to each stored magnitude ({@link literalAxiom}).
  if (sharedDefinitions(model).statedInOtherUnits(el)) return undefined;

  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return literalAxiom(model, el, name, raw, memo);
  }
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  if (isStringLiteral(text)) {
    return undefined;
  }
  // `(k * 2.0) [GiB]` is `k * 2.0` in GiB: the unit beside the expression is
  // part of the value, as the evaluator and the solver lane read it.
  const reading = readRelation(model, el, text, memo, name, el);
  const encodable: Encodable = unread !== undefined ? { reason: 'unread-definition', detail: el.attrs.noOne === true ? unread : `${unread} is not read there` } : unreadAxiom('axiom', reading.encodable, reading.unread);
  // The words of the reading stand in place of the value, and the row says what the text has there: its value, or none.
  const written = unread === undefined ? undefined : writtenModel(model).get(el.id)?.attrs;
  const stated = written?.value === undefined ? '' : ` == ${String(written.valueText ?? written.value)}${typeof written.unit === 'string' && written.unit !== '' ? ` [${written.unit}]` : ''}`;
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'feature-value',
    element: ref(model, el),
    expression: unread === undefined ? reading.expression : `${name}${stated}`,
    node: reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(encodable),
    ...readFields(reading),
  };
}

/** The metaclasses whose features annotate an element rather than describe the design. */
const METADATA_KINDS = new Set(['MetadataUsage', 'MetadataDefinition']);

/** Is `el` owned, at any depth, by a metadata usage or definition? See {@link featureValueAxiom}. */
function underMetadata(model: Model, el: ElementRecord): boolean {
  for (let o = el.ownerId; o != null; ) {
    const owner = model.get(o);
    if (!owner) return false;
    if (METADATA_KINDS.has(owner.eClass)) return true;
    o = owner.ownerId;
  }
  return false;
}

/**
 * The element a row reads: the model's own for an ordinary row, and for one
 * read in a context ({@link Obligation.instance}) the relation it reads, with
 * that context as its owner — the scope every evaluator then reads it in.
 */
export function rowElement(model: Model, row: Pick<Obligation, 'element' | 'instance'>): ElementRecord | undefined {
  const conjunct = conjunctAxiomOf(model, row.element.id);
  if (!row.instance) return conjunct ? conjunctRecord(conjunct.part) : model.get(row.element.id);
  const base = model.get(row.instance.baseId);
  if (!base) return undefined;
  if (row.instance.text !== undefined) return { ...base, ownerId: row.instance.contextId, attrs: { ...base.attrs, expression: row.instance.text } };
  return conjunct ? conjunctRecord(conjunct.part, { ...base, ownerId: row.instance.contextId }) : { ...base, ownerId: row.instance.contextId };
}

/** The fields a row takes from what its reading met: unread names, their inputs, shadowed names. */
function readFields(reading: RelationReading): Pick<Obligation, 'unread' | 'unreadDeps' | 'shadowed' | 'givenWay'> {
  return {
    ...(reading.givenWay ? { givenWay: reading.givenWay } : {}),
    ...(reading.unread ? { unread: reading.unread } : {}),
    ...(reading.unreadDeps && reading.unreadDeps.length > 0 ? { unreadDeps: reading.unreadDeps } : {}),
    ...(reading.shadowed ? { shadowed: reading.shadowed } : {}),
  };
}

/**
 * A definition's assert or plain constraint, read in every context that
 * specialises the definition and reads it DIFFERENTLY
 * ({@link DefiningEquations.changingContexts}): one row per such context,
 * the relation read with its owner's names replaced by the context's — the
 * same role, the same source, and the context's reading.
 *
 * SysML makes a constraint usage of P a feature of every P, so `P::cLoad` is
 * a claim about `p` too: proved at P's own values while `part p : P {
 * attribute :>> load = 50.0; }` (over a `default`) violates it was a false
 * proof, and an assert of P that `p` breaks — `assert constraint lim { load
 * <= 10.0 }` — made the axioms of the model inconsistent where every engine
 * still proved from them. Each instance is an obligation (a plain
 * constraint) or an axiom (an assert) of its own, so a refutation in `p`
 * stands beside P's own verdict, and a broken assert is a contradiction. A
 * model whose specialisations change nothing a relation reads has none.
 */
function instanceRows(
  model: Model,
  el: ElementRecord,
  raw: string,
  filed: FiledRole,
  memo: DerivationMemo,
  contract?: Contract,
  only?: readonly ElementRecord[],
  groups?: readonly InstanceGroup[],
  goalBudget?: { left: number; max: number },
  owned?: InstanceGroup,
): { rows: Obligation[]; shared: Array<{ context: ElementRecord; vars: ContractVariable[] }> } {
  const written = parseRelationBody(raw);
  if (!written) return { rows: [], shared: [] };
  // A qualified name whose feature states an `=` literal is this literal (PA4, decision 10), as the other
  // lanes read it: one value, the same in every instance.
  const body = lowerQualifiedBody(model, written, el.ownerId ?? el.id);
  const names = namesOf(body.node).filter((n) => !body.literals.has(n));
  const out: Obligation[] = [];
  const sharedOut: Array<{ context: ElementRecord; vars: ContractVariable[] }> = [];
  const definitions = sharedDefinitions(model);
  const groupFor = new Map((groups ?? []).map((g) => [g.usageId, g] as const));
  const walked = only ? { contexts: only } : readingContextsOf(model, definitions, el, names);
  // A throw in the relation's own context walk (A.2.9): which other contexts read it is unknown, so one refused
  // row says so, in the sentence the check files its row in — never a throw out of the worklist, and never the
  // other contexts dropped unsaid. An asserted relation's row is refused too: a proof cannot rest on it.
  if ('failed' in walked) {
    const encodable: Encodable = { reason: 'unread-definition', detail: walked.failed };
    return {
      rows: [
        {
          requirement: contract ? contractRef(contract) : null,
          shortId: contract?.shortId ?? '',
          subject: contract?.subject ?? null,
          role: filed.role,
          source: filed.source,
          element: { ...ref(model, el), id: `${el.id}@contexts`, qualifiedName: `${effectiveQualifiedName(model, el.id)} in its other contexts` },
          expression: raw,
          node: null,
          vars: [],
          sortPerVar: {},
          scaled: false,
          encodable,
          nonlinear: false,
          verifiedBy: [],
          method: null,
          evidence: [],
          status: statusOf(encodable),
          instance: { baseId: el.id, contextId: el.ownerId ?? el.id, ...(contract ? { requirementId: contract.id } : {}) },
        },
      ],
      shared: [],
    };
  }
  // An asserted relation read through a usage that subsets a feature an instance reads otherwise is read again in
  // each such instance, the usage read as one of what that feature is there ({@link subsettingRereadsOf}): an axiom
  // of its own. Unread, the axiom read W's own p2 alone, and a model w makes contradict itself was consistent.
  const rereads = only || filed.role !== 'axiom' ? new Map<ElementId, SubsettingReread>() : subsettingRereadsOf(model, el.id);
  const contexts = [...walked.contexts, ...[...rereads.values()].map((r) => r.context).filter((c) => !walked.contexts.some((x) => x.id === c.id))];
  // Each expanded group's share of the run's goal budget, taken in the order
  // its context comes (as the loop below files it): only a group whose rows
  // are filed reads, in its row for an element's own instance, the relation
  // in that element (`standsFor`) — whose context row it then is. `owned` is
  // the relation's own usage's group, when its rows are filed.
  const fits = new Map<InstanceGroup, boolean>();
  const standing = new Set<ElementId>(owned?.standsFor?.values() ?? []);
  for (const context of contexts) {
    const group = groupFor.get(context.id);
    if (group === undefined || !group.expanded || filed.role === 'axiom' || !goalBudget) continue;
    const fit = takeGoalBudget(group, goalBudget, true);
    fits.set(group, fit);
    if (fit) for (const id of group.standsFor?.values() ?? []) standing.add(id);
  }
  for (const context of contexts) {
    // A shared usage (F7): an expanded group files per-instance GOAL rows; an
    // asserted relation and an unexpanded group keep today's refusal, and a
    // group past the run's goal budget keeps its generic row as the refusal.
    const group = groupFor.get(context.id);
    if (group === undefined && standing.has(context.id)) continue;
    if (group !== undefined && fits.has(group)) {
      out.push(
        ...groupGoalRows(
          model,
          el,
          raw,
          filed,
          memo,
          contract,
          group,
          true,
          fits.get(group) === true ? undefined : goalBudgetRefusal(model, el, group, goalBudget!.max),
        ),
      );
      continue;
    }
    // A context listed only because a binding member reads its own value there
    // (M7's q2) has its goal read at its own instance, as the check reads it
    // (E7) — refused in the check's sentence over a member stated twice there —
    // and an assert adds no axiom there.
    const reread = rereads.get(context.id);
    const overEnds = filed.source === 'assert' ? overEndsRow(model, el, context, definitions.instanceNameOf(context.id), memo) : undefined;
    if (overEnds !== undefined) {
      out.push(overEnds);
      continue;
    }
    // A general's body as the context spells it: Q's `p.x` is q's `pp.x` over `part pp :>> p` ({@link respelledIn}).
    const text =
      reread?.expression ??
      (el.ownerId != null && el.ownerId !== context.id ? respelledIn(model, definitions, context.id, el.ownerId, raw) : raw);
    const read = reread ? relationNamesOf(text) : names;
    const boundOnly = !only && definitions.readsBoundOnly(el, read, context.id);
    if (boundOnly && filed.role === 'axiom') continue;
    const here = boundOnly ? definitions.boundStatedTwiceIn(el, read, context.id) : undefined;
    // Read for the context's own instance: a feature the relation owns (a
    // constraint's `attribute k`) is the context's, one per context, and not
    // the symbol the relation's own reading and every other context share.
    const instance = definitions.instanceNameOf(context.id);
    const reading = readRelation(
      model,
      reread ? { ...el, ownerId: context.id, attrs: { ...el.attrs, expression: text } } : { ...el, ownerId: context.id },
      text,
      memo,
      undefined,
      undefined,
      instance,
    );
    const own = unreadAxiom(filed.role, reading.encodable, reading.unread);
    const shared = filed.role === 'axiom' && own === true ? sharedSymbolsOf(model, context, reading) : [];
    if (shared.length > 0) sharedOut.push({ context, vars: shared });
    const readable: Encodable = group?.refusal
      ? { reason: 'unread-definition', detail: group.refusal.sentence }
      : here !== undefined
        ? reading.encodable === true
          ? { reason: 'unread-definition', detail: boundHereSentence(definitions, context.id, here) }
          : reading.encodable
        : boundAbove(
            model,
            context,
            read,
            filed.role === 'axiom' ? sharedSymbolAxiom(model, context, reading, own) : reading.encodable,
          );
    // A name the context declares anew without `:>>` beside the one the relation's writer names (G8A, G8C): refused,
    // with the variables kept, so the goals that read them abstain (G-pair-b).
    const hidden = el.ownerId != null ? hiddenReadSentence(model, raw, el.ownerId, context.id, names) : undefined;
    const encodable: Encodable = hidden !== undefined ? { reason: 'unread-definition', detail: hidden } : readable;
    // Refused whole in this context by its own reading, an asserted conjunction is filed as its conjuncts there,
    // `<id>#<i>@<context>`, as the model-level row is ({@link conjunctAxioms}, K3).
    const split =
      filed.role === 'axiom' && own !== true && hidden === undefined && !reread && !group && here === undefined
        ? contextConjunctRows(model, el, context, instance, contract, filed, memo)
        : undefined;
    if (split !== undefined) {
      out.push(...split);
      continue;
    }
    out.push({
      // A requirement's clauses read in one context are a requirement of their
      // own there: its assumptions are the premises of its goals, never of
      // the requirement's own reading.
      requirement: contract ? instanceRef(model, contractRef(contract), context) : null,
      shortId: contract?.shortId ?? '',
      subject: contract?.subject ?? null,
      role: filed.role,
      source: filed.source,
      element: instanceRef(model, el, context),
      expression: reading.expression,
      node: hidden !== undefined ? null : reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: { baseId: el.id, contextId: context.id, ...(contract ? { requirementId: contract.id } : {}) },
    });
  }
  return { rows: out, shared: sharedOut };
}

/**
 * The conjuncts of the asserted conjunction `el` ({@link assertConjuncts}), each read in `context` as {@link instanceRows}
 * reads the whole there: the axiom rows `<id>#<i>@<context>`. `undefined` — the clause filed whole — where it is no
 * conjunction, one that mixes a `[unit]` literal and a bare number ({@link mixesUnitRegimes}), a conjunct reads a symbol
 * other instances share, a binding above the context states a name it reads, or no conjunct reads.
 */
function contextConjunctRows(
  model: Model,
  el: ElementRecord,
  context: ElementRecord,
  instance: string | undefined,
  contract: Contract | undefined,
  filed: FiledRole,
  memo: DerivationMemo,
): Obligation[] | undefined {
  const parts = assertConjuncts(model, el);
  if (parts.length < 2 || mixesUnitRegimes(parts)) return undefined;
  const base = instanceRef(model, el, context);
  const rows: Obligation[] = [];
  for (const part of parts) {
    const reading = readRelation(model, conjunctRecord(part, { ...el, ownerId: context.id }), part.text, memo, undefined, undefined, instance);
    const own = unreadAxiom(filed.role, reading.encodable, reading.unread);
    if (own === true && sharedSymbolsOf(model, context, reading).length > 0) return undefined;
    const encodable = boundAbove(model, context, relationNamesOf(part.text), sharedSymbolAxiom(model, context, reading, own));
    rows.push({
      requirement: contract ? instanceRef(model, contractRef(contract), context) : null,
      shortId: contract?.shortId ?? '',
      subject: contract?.subject ?? null,
      role: filed.role,
      source: filed.source,
      element: { ...base, id: `${el.id}#${part.index}@${context.id}`, qualifiedName: `${effectiveQualifiedName(model, el.id)}#${part.index} in ${sharedDefinitions(model).contextName(context.id)}` },
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: { baseId: el.id, contextId: context.id, ...(contract ? { requirementId: contract.id } : {}) },
    });
  }
  return rows.some((r) => r.encodable === true) ? rows : undefined;
}

/**
 * Take a group's rows from the run's goal budget, all-or-nothing (A.7): the
 * generic row and the instance rows together, or neither. Returns false (and
 * subtracts nothing) when they would not all fit into what remains.
 */
function takeGoalBudget(group: InstanceGroup, budget: { left: number }, withGeneric: boolean): boolean {
  const needed = withGeneric ? group.instances.length : group.instances.length - 1;
  if (needed > budget.left) return false;
  budget.left -= needed;
  return true;
}

/**
 * The refusal a group's generic row keeps when the run's goal budget cannot
 * carry it (A.7). The point evaluation still reads the instances; this run's
 * solver lane spends too many goal rows on them and files none.
 */
function goalBudgetRefusal(model: Model, el: ElementRecord, group: InstanceGroup, max: number): Encodable {
  const definitions = sharedDefinitions(model);
  return {
    reason: 'unread-definition',
    detail: `${effectiveQualifiedName(model, el.id)} is not read per instance in ${definitions.contextName(group.usageId)}: its ${group.instances.length} instance rows exceed this run's ${max}; the point evaluation reads them (see the check), the solver lane does not`,
  };
}

/**
 * The per-instance GOAL rows of one expanded group (F7, A.7): the relation
 * read in the shared usage `group.usageId` at each instance, filed all-or-
 * nothing against the run's goal budget — the generic row (`{Rel} in {U}
 * ({D}'s own)`, `withGeneric`) and one row per other instance (`{Rel} in
 * {I}`), an instance whose own element reads it otherwise read in that
 * element (`group.readIn`). Each carries the instance's own symbols, so the
 * SMT lane can refute the one instance a binding breaks, and reads the
 * instance's own features where it states them. An asserted relation files no
 * row here.
 *
 * `refuse` is the group's generic row over the run's budget: it files that one
 * row with the refusal and no instance rows. The caller decides all-or-nothing
 * with {@link takeGoalBudget}, so a group is never filed in part. A row whose
 * reading throws is that row's refusal, in the A.9 sentence (A.2.9) — the
 * group's other rows stand.
 */
function groupGoalRows(
  model: Model,
  el: ElementRecord,
  raw: string,
  filed: FiledRole,
  memo: DerivationMemo,
  contract: Contract | undefined,
  group: InstanceGroup,
  withGeneric: boolean,
  refuse?: Encodable,
): Obligation[] {
  if (filed.role === 'axiom') return [];
  const definitions = sharedDefinitions(model);
  const usage = model.get(group.usageId);
  if (!usage) return [];
  const owner = usage.ownerId != null ? model.get(usage.ownerId) : undefined;
  const ownerName = owner ? effectiveQualifiedName(model, owner.id) : '';
  const relationName = effectiveQualifiedName(model, el.id);
  const out: Obligation[] = [];
  const make = (instance: string, generic: boolean): Obligation | undefined => {
    // An instance whose own element reads the relation otherwise than the
    // usage is read in that element, over the instance's own symbols
    // (`group.readIn`); one the coverage guard lists (A.7) is refused, in the
    // sentence the check abstains with.
    const readIn = generic ? undefined : group.readIn?.get(instance);
    const context = readIn ?? usage.id;
    const reading = readRelation(model, { ...el, ownerId: context }, raw, memo, undefined, undefined, instance);
    const otherwise = generic ? undefined : group.otherwise?.get(instance);
    const encodable: Encodable =
      refuse !== undefined && generic
        ? refuse
        : otherwise !== undefined
          ? { reason: 'unread-definition', detail: otherwise.sentence }
          : unreadAxiom(filed.role, reading.encodable, reading.unread);
    const element: ContractRef = generic
      ? {
          ...ref(model, el),
          id: `${el.id}@${usage.id}`,
          qualifiedName: `${relationName} in ${definitions.contextName(usage.id)} (${ownerName}'s own)`,
        }
      : {
          ...ref(model, el),
          id: `${el.id}@${instance}`,
          qualifiedName: `${relationName} in ${instance}`,
        };
    return {
      requirement: contract ? instanceRef(model, contractRef(contract), usage) : null,
      shortId: contract?.shortId ?? '',
      subject: contract?.subject ?? null,
      role: filed.role,
      source: filed.source,
      element,
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: {
        baseId: el.id,
        contextId: context,
        ...(generic ? {} : { path: instance }),
        ...(contract ? { requirementId: contract.id } : {}),
      },
    };
  };
  // A.2.9: a row whose reading throws is that row's refusal, in the sentence
  // the check gives a group row that throws — never a throw out of the
  // worklist, which ended `verify` and every command over it.
  const contained = (instance: string, generic: boolean): Obligation | undefined => {
    try {
      return make(instance, generic);
    } catch (e) {
      const encodable: Encodable = { reason: 'unread-definition', detail: failedReadingSentence(relationName, instance, e) };
      return {
        requirement: contract ? instanceRef(model, contractRef(contract), usage) : null,
        shortId: contract?.shortId ?? '',
        subject: contract?.subject ?? null,
        role: filed.role,
        source: filed.source,
        element: generic
          ? { ...ref(model, el), id: `${el.id}@${usage.id}`, qualifiedName: `${relationName} in ${definitions.contextName(usage.id)} (${ownerName}'s own)` }
          : { ...ref(model, el), id: `${el.id}@${instance}`, qualifiedName: `${relationName} in ${instance}` },
        expression: raw,
        node: null,
        vars: [],
        sortPerVar: {},
        scaled: false,
        encodable,
        nonlinear: false,
        verifiedBy: [],
        method: null,
        evidence: [],
        status: statusOf(encodable),
        instance: {
          baseId: el.id,
          contextId: generic ? usage.id : (group.readIn?.get(instance) ?? usage.id),
          ...(generic ? {} : { path: instance }),
          ...(contract ? { requirementId: contract.id } : {}),
        },
      };
    }
  };
  if (withGeneric) {
    const generic = contained(definitions.instanceNameOf(usage.id), true);
    if (generic) out.push(generic);
  }
  if (refuse === undefined) {
    for (const inst of group.instances.slice(1)) {
      const row = contained(inst, false);
      if (row) out.push(row);
    }
  }
  return out;
}

/**
 * The encodability of a relation read in the usage `context` whose reading
 * there is not the same for every instance of the usage's owner — a binding
 * of the owner joins what it reads to another value in a context that
 * specialises the owner ({@link DefiningEquations.boundAbove}). Read in `Q::p`
 * for Q's own p, P's `load <= 10.0` was PROVED at Q's `L default = 1.0`,
 * which Q's `bind p.load = L` gives p's load — while q's p, whose L is 50,
 * breaks it, and no context names q's p. Refused, whatever the gates said.
 */
function boundAbove(model: Model, context: ElementRecord, names: readonly string[], encodable: Encodable): Encodable {
  if (encodable !== true) return encodable;
  const definitions = sharedDefinitions(model);
  const above = definitions.boundAbove(context.id, names);
  if (!above) return encodable;
  return { reason: 'unread-definition', detail: boundAboveSentence(definitions, context.id, above) };
}

/**
 * The encodability of a GOAL — a constraint, a `require`d clause or an
 * assumption — written in a usage that stands for several instances, one of
 * which a binding above it reads otherwise ({@link usageOwnedRefusal}):
 * refused, whatever the gates said. R17c's `part p : P { constraint c2 {
 * load <= 10.0 } }` in Q was PROVED at Q's own L, which Q's `bind p.load = L`
 * gives p's load, while q's p — L of 50 — breaks it. An asserted relation
 * keeps its axiom: read for the usage's generic instance, it is a weaker
 * assumption than the one every instance holds, and sound.
 */
function usageOwnedGoal(
  model: Model,
  el: ElementRecord,
  role: ObligationRole,
  names: readonly string[],
  encodable: Encodable,
): Encodable {
  if (encodable !== true || role === 'axiom') return encodable;
  const detail = usageOwnedRefusal(model, el, names);
  return detail ? { reason: 'unread-definition', detail } : encodable;
}

/**
 * An asserted conjunction a gate refuses whole, filed as its conjuncts ({@link assertConjuncts}): `assert constraint c
 * { x == 2.0 and mode == "auto" }` states what `assert constraint c1 { x == 2.0 } assert constraint c2 { mode ==
 * "auto" }` does, and refused whole over its String conjunct, it pinned no x, and `p.x <= 3.0` was proved over the
 * split twin and not over it (K2). Each conjunct is the axiom row `<id>#<i>` it would be written alone, read and
 * refused as that one is: a refused conjunct is a refused axiom, which {@link ./engines/smt}'s re-read of a partial
 * antecedent reads as the twin's. `undefined` — the clause filed whole — where it is no conjunction, one that mixes a
 * `[unit]` literal and a bare number ({@link mixesUnitRegimes}), or no conjunct reads where the whole does not.
 */
function conjunctAxioms(
  model: Model,
  el: ElementRecord,
  filed: FiledRole,
  memo: DerivationMemo,
  contract: Contract | undefined,
): Obligation[] | undefined {
  const parts = assertConjuncts(model, el);
  if (parts.length < 2 || mixesUnitRegimes(parts)) return undefined;
  const name = effectiveQualifiedName(model, el.id);
  const rows = parts.map((part): Obligation => {
    const reading = readRelation(model, conjunctRecord(part), part.text, memo);
    const encodable = unreadAxiom('axiom', reading.encodable, reading.unread);
    return {
      requirement: contract ? contractRef(contract) : null,
      shortId: contract?.shortId ?? '',
      subject: contract?.subject ?? null,
      role: filed.role,
      source: filed.source,
      element: { ...ref(model, el), id: `${el.id}#${part.index}`, qualifiedName: `${name}#${part.index}` },
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: contract?.verifiedBy ?? [],
      method: contract ? methodOf(model, contract.id) : null,
      evidence: [],
      status: statusOf(encodable),
      ...claimed(model, contract),
      ...(filed.provenance ? { provenance: filed.provenance } : {}),
      ...readFields(reading),
    };
  });
  return rows.some((r) => r.encodable === true) ? rows : undefined;
}

/**
 * The conjunct a row {@link conjunctAxioms} or {@link instanceConjunctRows} filed reads, by its id `<id>#<i>` or
 * `<id>#<i>@<path>`, with the id of its clause's row there (`<id>`, `<id>@<path>`); `undefined` for any other id.
 */
export function conjunctAxiomOf(model: Model, id: string): { part: ClausePart; clauseRowId: string } | undefined {
  const at = /^([^#@]+)#(\d+)(@.*)?$/.exec(id);
  const el = at ? model.get(at[1]!) : undefined;
  const part = el ? assertConjuncts(model, el)[Number(at![2])] : undefined;
  return part ? { part, clauseRowId: `${at![1]}${at![3] ?? ''}` } : undefined;
}

/** The id of the row whose check holds the axiom `id`: its clause's for a conjunct ({@link conjunctAxiomOf}), else its own. */
export function clauseRowIdOf(model: Model, id: string): string {
  return conjunctAxiomOf(model, id)?.clauseRowId ?? id;
}

/**
 * The check's row of the axiom `id`; for a conjunct ({@link conjunctAxiomOf}), its clause's where it is held — a
 * conjunction held holds every conjunct — and none otherwise: violated or undecided, it may turn on another conjunct.
 */
export function axiomCheckOf<C extends { result: string }>(model: Model, checks: ReadonlyMap<string, C>, id: string): C | undefined {
  const own = checks.get(id);
  if (own !== undefined) return own;
  const conjunct = conjunctAxiomOf(model, id);
  const clause = conjunct ? checks.get(conjunct.clauseRowId) : undefined;
  return clause?.result === 'satisfied' ? clause : undefined;
}

/**
 * The checks of `rows` by the id of each: a row whose reading is another one's, under more assumptions, has that one's. One that reads
 * the same names by values of its own has of it only why it is undecided: what was worked out there may be otherwise here. A row that is
 * withheld has no word.
 */
export function checksOfRows(checks: ReadonlyMap<string, ConstraintCheck>, rows: readonly Obligation[]): ReadonlyMap<string, ConstraintCheck> {
  const names = new Map(rows.map((r) => [r.element.id, r.element.qualifiedName]));
  const more = rows.flatMap((r): [string, ConstraintCheck][] => {
    const own = checks.get(r.element.id);
    if (r.withheld !== undefined && own !== undefined) return [[r.element.id, { id: own.id, ownerId: own.ownerId, expression: own.expression, result: 'unknown', message: `Could not evaluate: ${r.withheld}` }]];
    const { sameAs, readAs } = r.instance ?? {};
    const there = checks.get(sameAs ?? readAs ?? '');
    if (there === undefined || checks.has(r.element.id)) return [];
    if (sameAs !== undefined) return [[r.element.id, there]];
    const why =
      there.result === 'unknown'
        ? { message: there.message, ...(there.cause !== undefined ? { cause: there.cause } : {}) }
        : { message: `Could not evaluate: what it reads is worked out for \`${names.get(readAs!)}\` only, by values that may be given otherwise here` };
    return [[r.element.id, { id: r.element.id, ownerId: there.ownerId, expression: there.expression, result: 'unknown', ...why }]];
  });
  return more.length === 0 ? checks : new Map([...checks, ...more]);
}

/** A relation as {@link obligationsOf} filed it, to be read again elsewhere. */
interface FiledRelation {
  el: ElementRecord;
  raw: string;
  filed: FiledRole;
  contract?: Contract;
  /** Set on a clause of a requirement, where it may be one of a requirement in another. */
  clause?: ReadClause;
}

const wayOf = (c: ReadClause | undefined): string => (c === undefined ? '' : c.id.slice(c.said.clause.id.length));

function relationOfClause(c: ReadClause, read: ReadonlyMap<ElementId, FiledRelation>, contracts: ReadonlyMap<ElementId, Contract>): FiledRelation | undefined {
  if (c.said.refused !== undefined) return undefined;
  const by = c.said.through.at(-1);
  if (by === undefined) return read.has(c.el.id) ? { ...read.get(c.el.id)!, clause: c } : undefined;
  const contract = contracts.get(by.id);
  return { el: c.el, raw: c.said.text, filed: { role: 'obligation', source: 'require' }, clause: c, ...(contract ? { contract } : {}) };
}

/** The relation read in `only`, or, without it, wherever it is read otherwise. */
function rowsOfRelation(model: Model, f: FiledRelation, memo: DerivationMemo, only?: readonly ElementRecord[]): Obligation[] {
  const { rows } = instanceRows(model, f.el, f.raw, f.filed, memo, f.contract, only);
  const through = f.clause?.said.through ?? [];
  if (through.length === 0) return rows;
  return rows.map((r) => ({
    ...r,
    element: { ...r.element, id: `${r.element.id}${wayOf(f.clause)}` },
    instance: { ...r.instance!, through: through.map((q) => q.id), text: r.expression },
  }));
}

/**
 * THE ROWS OF WHOLE REQUIREMENTS. A requirement is all its clauses, wherever they are written: in it, in a definition of it, in what it
 * specialises and in the requirements in it ({@link ./requirement-clauses}, by which `refine` and the check read them too). Each is
 * filed once, where it is written. Here are the rows it needs besides, so that wherever a requirement is asked for each clause of it has
 * a row that says of it there what it says, and no part that satisfies one is left out:
 *
 *  - THE CLAUSES OF A REQUIREMENT IN IT, wherever one of its clauses is read otherwise ({@link DefiningEquations.readingContexts}, which
 *    lists those contexts for its other clauses).
 *  - WHERE ITS SUBJECT IS BOUND — a `satisfy R by x` (KerML's SatisfyRequirementUsage, {@link DefiningEquations.satisfaction}), a
 *    requirement that binds its subject by value (`requirement r1 : R { subject s = q1; }`) — and no value tells the two readings
 *    apart, but what the instance bound holds does. R's `s.x <= 0.0` over `subject s : P` is read at the generic P, whose x nothing
 *    pins; at a satisfier `p1 { assert constraint { x >= 1.0 } }`, at a `q1.p` whose Q asserts `p.x >= 1.0`, or at an x some relation
 *    of the model reads, it is read over p1's own x, which the model constrains: read only at P, `consistency` called a model
 *    consistent whose satisfier cannot meet R. An instance that holds exactly what the generic subject holds reads R as that does under
 *    other names, and adds no row.
 *  - UNDER ITS OWN ASSUMPTIONS: a clause it has from elsewhere, where it assumes more than what that clause is filed under does.
 *  - WHAT IS NOT READ, where something satisfies it: undecided, with the reason.
 *
 * And each goal has the premises it stands on beside its own: `B :> A` inherits A's `assume { s.x > 5.0 }` as it does A's `require`, and
 * what either requires of B is asked only where every assumption of B holds. Filed under A alone, it left B's `s.x > 4.0` refuted where
 * A's assumption is false.
 */
function wholeRequirementRows(
  model: Model,
  filed: readonly Obligation[],
  read: ReadonlyMap<ElementId, FiledRelation>,
  contracts: ReadonlyMap<ElementId, Contract>,
  memo: DerivationMemo,
  inScope: (el: ElementRecord) => boolean,
): Obligation[] {
  const definitions = sharedDefinitions(model);
  const out: Obligation[] = [];
  /** Per clause and way, the contexts it has a row in. */
  const places = new Set<string>();
  const own = new Map<ElementId, Obligation>();
  const place = (id: ElementId, contextId: ElementId): string => `${id} ${contextId}`;
  const add = (rows: readonly Obligation[], c?: ReadClause): void => {
    for (const r of rows) if (r.instance !== undefined && r.instance.path === undefined) places.add(place(c?.id ?? r.instance.baseId, r.instance.contextId));
    if (c !== undefined) out.push(...rows);
  };
  add(filed);
  for (const r of filed) if (r.instance === undefined) own.set(r.element.id, r);

  const requirements = model.all().filter((el) => REQUIREMENT_KINDS.has(el.eClass) && isUserModelElement(model, el) && !isNonNormativeStatement(model, el.id) && !underNonNormativeStatement(model, el));
  const relationOf = (c: ReadClause): FiledRelation | undefined => relationOfClause(c, read, contracts);
  const goals = (c: ReadClause): boolean => c.said.role === 'require';
  /** The clauses a requirement stands under, by the names of the one that writes each. */
  const assumedBy = (id: ElementId): ReadClause[] => definitions.clausesAt(id).filter((c) => !goals(c));

  // What a requirement in another says, where a clause of the one around is read otherwise than where it is written.
  for (const req of requirements) {
    if (!inScope(req)) continue;
    for (const c of definitions.clausesIn(req.id)) {
      if (c.said.through.length === 0) continue;
      const f = relationOf(c);
      if (f === undefined || c.said.within !== req.id) continue;
      add(rowsOfRelation(model, f, memo), c);
      if (definitions.readsAround(c)) add(rowsOfRelation(model, f, memo, [req]), c);
    }
  }

  let reached: Set<string> | undefined;
  // Every symbol a row of the model reads, and every instance it reads through.
  const readThrough = (): Set<string> => {
    if (reached) return reached;
    reached = new Set();
    for (const r of filed) {
      for (const v of r.vars) {
        reached.add(v.qualifiedName);
        if (!v.instance) continue;
        reached.add(v.instance.path);
        for (const e of v.instance.enclosing) reached.add(e.instance);
      }
    }
    return reached;
  };
  const readsUnder = (instance: string): boolean => {
    for (const name of readThrough()) if (name === instance || name.startsWith(`${instance}::`)) return true;
    return false;
  };
  const symbols = (vars: readonly ContractVariable[]): string => vars.map((v) => v.symbol ?? v.qualifiedName).join(' ');
  const seen = new Set<string>();
  const unread = new Set<string>();
  for (const context of model.userAll()) {
    if ((context.eClass !== 'Satisfy' && context.eClass !== 'RequirementUsage') || !isUserModelElement(model, context) || !inScope(context)) continue;
    const subject = definitions.subjectInstance(context.id);
    if (subject === undefined) continue;
    // Asked of that one by who asks about it: all of it has a row there, whatever tells it apart.
    const isAsked = context.attrs.asked === true;
    const saysClauses = definitions.clausesAt(context.id).some((c) => definitions.addsItself(context.id, c));
    const said = definitions.clausesAt(context.id).filter((c) => c.said.through.length > 0 || c.el.ownerId !== context.id || definitions.addsItself(context.id, c));
    const contract = contracts.get(definitions.askedAt(context.id));
    const all = said.map(relationOf).filter((m): m is FiledRelation => m !== undefined && m.clause!.said.within === m.el.ownerId)
      .map((m) => (contract !== undefined && definitions.addsItself(context.id, m.clause!) ? { ...m, contract } : m));
    // Read there already for a value that differs, all but what its own body adds.
    const isFiled = (m: FiledRelation): boolean => places.has(place(m.clause!.id, context.id));
    const members = all.some(isFiled) ? all.filter((m) => !isFiled(m) && definitions.addsItself(context.id, m.clause!)) : all;
    // What it asserts of its subject is a fact of each that it is asked of, and no clause of it.
    if (isAsked) {
      const requirement = definitions.askedAt(context.id);
      for (const by of [model.require(requirement), ...generalizationsOf(model, requirement)]) {
        for (const el of model.descendants(by.id)) if (isAsserted(el) && read.has(el.id)) out.push(...rowsOfRelation(model, read.get(el.id)!, memo, [context]));
      }
    }
    if (members.length === 0) continue;
    const type = definitions.subjectTypeOf(definitions.askedAt(context.id));
    const kinds = new Set([type?.id, ...(type ? generalizationsOf(model, type.id).map((g) => g.id) : [])]);
    const distinguished =
      saysClauses ||
      definitions.saysOwn(subject.bound) ||
      generalizationsOf(model, subject.bound.id).some((g) => g.attrs.isLibrary !== true && !kinds.has(g.id)) ||
      subject.enclosing.some((e) => !/Package$/.test(model.get(e.reader)?.eClass ?? 'Package')) ||
      readsUnder(subject.instance);
    if (!distinguished && !isAsked) continue;
    const instance = definitions.instanceNameOf(context.id);
    const there = members.map((m) => symbols(readRelation(model, { ...m.el, ownerId: context.id }, m.raw, memo, undefined, undefined, instance).variables));
    const generic = (m: FiledRelation): string | undefined => {
      if (m.clause!.said.through.length === 0) return own.has(m.el.id) ? symbols(own.get(m.el.id)!.vars) : undefined;
      return symbols(readRelation(model, m.el, m.raw, memo).variables);
    };
    if (!isAsked && !members.some((m, i) => generic(m) !== there[i])) continue;
    const under = members.flatMap((m, i) => (goals(m.clause!) ? [] : [`${m.clause!.id}=${there[i]}`])).join('\n');
    members.forEach((m, i) => {
      // One part may satisfy two requirements of one definition: what that says is asked of it once. A body is asked of each of its parts.
      const asked = `${m.clause!.id}=${there[i]}\n${under}${definitions.addsItself(context.id, m.clause!) ? `\n${subject.instance}` : ''}`;
      // Where nothing of it is read, what two parts have in common is not told: each has a row that says so.
      if (!isAsked && seen.has(asked) && (!unread.has(asked) || unread.has(`${asked} ${subject.instance}`))) return;
      if (!isAsked) seen.add(asked);
      // Read through the features another part has its row by: what is worked out there is worked out here.
      // Where it is refused and names nothing, that is no name in common with another.
      const alike = m.clause!.said.through.length > 0 || there[i] === '' ? undefined : filed.find((r) => r.role !== 'axiom' && r.instance?.baseId === m.el.id && r.instance.path === undefined && r.instance.through === undefined && symbols(r.vars) === there[i]);
      const rows = rowsOfRelation(model, m, memo, [context]);
      if (!isAsked && rows.some((r) => r.encodable !== true)) unread.add(asked).add(`${asked} ${subject.instance}`);
      // The check has one row for all places that read every name alike: where it is written, or the first of them. It is the word here too.
      const how = m.clause!.said.through.length === 0 ? definitions.readingsApart(m.el.ownerId!, m.clause!.names) : undefined;
      const as = how?.get(context.id);
      const like = how === undefined ? undefined : as === undefined ? own.get(m.el.id) : filed.find((r) => r.role !== 'axiom' && r.instance?.baseId === m.el.id && r.instance.path === undefined && r.instance.through === undefined && how.get(r.instance.contextId) === as);
      // What the body of a `satisfy` says is checked as it is written there.
      const sameAs = m.el.ownerId === context.id ? m.el.id : (alike ?? like)?.element.id;
      add(sameAs === undefined ? rows : rows.map((r) => ({ ...r, instance: { ...r.instance!, sameAs } })), m.clause);
    });
  }

  // A clause from elsewhere, under assumptions it is not filed under. A more general requirement that assumes as much has the row.
  for (const req of requirements) {
    const assumed = assumedBy(req.id);
    if (assumed.length === 0 || !inScope(req)) continue;
    const under = (id: ElementId): boolean => {
      const has = new Set(assumedBy(id).map((c) => c.id));
      return assumed.every((a) => has.has(a.id));
    };
    const generals = generalizationsOf(model, req.id).filter((g) => REQUIREMENT_KINDS.has(g.eClass) && g.attrs.isLibrary !== true && under(g.id));
    for (const c of definitions.clausesAt(req.id)) {
      const f = goals(c) ? relationOf(c) : undefined;
      if (f === undefined || c.said.within !== c.el.ownerId || places.has(place(c.id, req.id))) continue;
      if (c.said.through.length === 0 && c.el.ownerId === req.id) continue;
      if (generals.some((g) => definitions.clausesAt(g.id).some((x) => x.id === c.id))) continue;
      const rows = rowsOfRelation(model, f, memo, [req]);
      const alone = own.get(c.said.clause.id);
      add(rows.map((r) => (alone !== undefined && symbols(alone.vars) === symbols(r.vars) ? { ...r, instance: { ...r.instance!, sameAs: alone.element.id } } : r)), c);
    }
  }
  out.push(...unreadClauses(model, contracts, own, inScope));
  out.push(...inheritedPremises(model, [...filed, ...out], relationOf, memo));
  return out;
}

/**
 * The rows of the relations of `rows` where what a proof of one may rest on is given otherwise ({@link ./proof-contexts}): read there,
 * a requirement whole. Where one cannot be read there, a row says so, undecided. When these are all there, the places the account
 * finds beside them ({@link placesOfTheAccount}).
 */
function rowsElsewhere(
  model: Model,
  rows: readonly Obligation[],
  held: readonly Obligation[],
  read: ReadonlyMap<ElementId, FiledRelation>,
  contracts: ReadonlyMap<ElementId, Contract>,
  memo: DerivationMemo,
  budget: { left: number; max: number },
): Obligation[] {
  let elsewhere = askedElsewhere(model, rows, held);
  const ofPlace = elsewhere.asked.length === 0 && elsewhere.notAsked.length === 0;
  if (ofPlace) elsewhere = placesOfTheAccount(model, [...rows, ...held], budget);
  const { asked, notAsked } = elsewhere;
  if (asked.length === 0 && notAsked.length === 0) return [];
  const definitions = sharedDefinitions(model);
  const out = new Map<string, Obligation>();
  const filed = new Map(rows.map((r) => [r.element.id, r]));
  const symbols = (r: Obligation): string => r.vars.map((v) => v.symbol ?? v.qualifiedName).join(' ');
  const isOfEvery = (r: Obligation | undefined): boolean => r?.instance !== undefined && model.get(r.instance.contextId)?.attrs.ofEvery === true;
  // An assumption stands under each requirement that is asked under it: one inside another is, too.
  const keyOf = (r: Obligation): string => (r.role === 'premise' ? `${r.element.id} under ${r.requirement?.id ?? ''}` : r.element.id);
  const known = new Set(rows.map(keyOf));
  const add = (r: Obligation, as?: string, many = false, from?: Obligation): void => {
    if (known.has(keyOf(r)) || out.has(keyOf(r))) return;
    const alike = as === undefined ? {} : symbols(filed.get(as)!) === symbols(r) ? { sameAs: as } : { readAs: as };
    out.set(keyOf(r), { ...r, ...(as === undefined ? {} : { instance: { ...r.instance!, ...alike } }), ...((ofPlace || isOfEvery(from)) && !many && r.role === 'obligation' ? { ofPlace: true } : {}) });
  };
  /** The row that reads what `f` itself names as `context` does. */
  const asIn = (f: FiledRelation, context: ElementRecord): string | undefined => {
    if (f.el.ownerId === null || (f.clause?.said.through.length ?? 0) > 0) return undefined;
    const readings = definitions.readingsApart(f.el.ownerId, relationNamesOf(f.raw));
    const how = readings.get(context.id);
    if (how === undefined) return filed.has(f.el.id) ? f.el.id : undefined;
    return [...readings].flatMap(([id, x]) => (x === how && filed.has(`${f.el.id}@${id}`) ? [`${f.el.id}@${id}`] : []))[0];
  };
  const relationOf = (c: ReadClause): FiledRelation | undefined => (c.said.within === c.el.ownerId ? relationOfClause(c, read, contracts) : undefined);
  for (const { row, context, path } of asked) {
    if (row.requirement !== null) {
      // What the requirement says itself has its row where it is written.
      const isItsOwn = (f: FiledRelation): boolean => f.el.ownerId === context.id && (f.clause?.said.through.length ?? 0) === 0 && filed.has(f.el.id);
      const clauses = definitions.clausesAt(context.id).flatMap((c) => relationOf(c) ?? []).filter((f) => !isItsOwn(f)).map((f) => ({ f, rows: rowsOfRelation(model, f, memo, [context]) }));
      for (const c of clauses) for (const r of c.rows) add(r, asIn(c.f, context));
      for (const r of inheritedPremises(model, clauses.flatMap((c) => c.rows), relationOf, memo)) add(r);
      continue;
    }
    const f = read.get(row.instance?.baseId ?? row.element.id);
    if (f === undefined) continue;
    if (path === undefined) for (const r of instanceRows(model, f.el, f.raw, f.filed, memo, f.contract, [context]).rows) add(r, asIn(f, context));
    else for (const r of groupGoalRows(model, f.el, f.raw, f.filed, memo, f.contract, { relationId: f.el.id, usageId: context.id, definitionId: context.id, instances: ['', path], expanded: true }, false)) add(r);
  }
  for (const { row, context, name, why } of notAsked) {
    const where = why?.where ?? definitions.contextName(context.id);
    const encodable: Encodable = {
      reason: 'unread-definition',
      detail: why?.detail ?? `${where} gives ${name === undefined ? 'something' : `\`${name}\``} otherwise, which a proof of this relation may rest on, and it is not read there`,
    };
    const element = { ...row.element, id: `${row.element.id}@${context.id}`, qualifiedName: `${row.element.qualifiedName} in ${where}` };
    add({ ...row, element, node: null, vars: [], sortPerVar: {}, encodable, status: statusOf(encodable), instance: { ...row.instance, baseId: row.instance?.baseId ?? row.element.id, contextId: context.id } }, undefined, why?.many, row);
  }
  return [...out.values()];
}

/**
 * Where the account ({@link ./account}, rule A2) finds a relation of `rows` not asked though something is said there that it may rest on:
 * by a refused row, by a part that is one of another, by what a `satisfy` says in its body. A row each, up to the budget; what is past
 * it one row, which says how many.
 */
function placesOfTheAccount(model: Model, rows: readonly Obligation[], budget: { left: number; max: number }): { asked: AskedElsewhere[]; notAsked: NotAsked[] } {
  const definitions = sharedDefinitions(model);
  const asked: AskedElsewhere[] = [];
  const notAsked: NotAsked[] = [];
  // Told once: the places past the budget stay without a row, and would be found again.
  if (budget.left < 0) return { asked, notAsked };
  const past = new Map<ElementId, { row: Obligation; context: ElementRecord; places: string[] }>();
  for (const { goal, unasked } of accountOf(model, rows, false, true).asked) {
    const context = unasked === undefined ? undefined : model.get(unasked.context);
    if (unasked === undefined || context === undefined) continue;
    // A `satisfy` that is asked at the places it names has its rows there ({@link ./asked-of}, `satisfiesPutInPlaces`).
    if (context.attrs.isInPlaces === true) continue;
    const { row, below, says } = unasked;
    // Satisfied by what is not of the type of its subject: who asks says so ({@link ./asked-of}).
    if (below.length === 0 && row.requirement !== null && definitions.clausesAt(context.id).length === 0) continue;
    const place = row.requirement !== null ? spelledSatisfier(model, context) : definitions.contextName(context.id);
    const spelled = below.length === 0 ? place : `${place} (${below.join('.')})`;
    if (budget.left <= 0) {
      past.set(goal, { row, context: past.get(goal)?.context ?? context, places: [...(past.get(goal)?.places ?? []), spelled] });
      continue;
    }
    budget.left--;
    const why: NotAsked['why'] = { where: spelled, detail: `${spelled} says ${says === undefined ? 'something' : `\`${says}\``} of its own, which this relation may rest on, and it is not read there` };
    if (below.length === 0) {
      asked.push({ row, context });
      continue;
    }
    const there = definitions.denote(context.id).get(below.join('.'));
    const name = there === undefined ? undefined : definitions.nameOf(there.feature);
    // A requirement is asked of what satisfies it, and not of what stands in another thing.
    if (row.requirement !== null || there === undefined || name === undefined) {
      notAsked.push({ row, context, name: undefined, why });
      continue;
    }
    const path = `${there.instance}::${name}`;
    asked.push({ row, context: there.feature, ...(path === definitions.instanceNameOf(there.feature.id) ? {} : { path }) });
  }
  for (const { row, context, places } of past.values()) {
    const where = `${places.length} more places`;
    const some = `${places.slice(0, 5).join(', ')}${places.length > 5 ? ', …' : ''}`;
    notAsked.push({ row, context, name: undefined, why: { where, detail: `${places.length} places not asked: ${some}. Each says something of its own that this relation may rest on, and one run asks in ${budget.max} such places`, many: true } });
  }
  if (past.size > 0) budget.left = -1;
  return { asked, notAsked };
}

/** The one that satisfies, by its name, where `el` is a `satisfy`; else `el`. */
const spelledSatisfier = (model: Model, el: ElementRecord): string => effectiveQualifiedName(model, el.eClass === 'Satisfy' && el.source?.[0] !== undefined ? el.source[0] : el.id);

/** `rows` with each of `more` after the last one of the same relation. */
function besideTheirOwn(rows: readonly Obligation[], more: readonly Obligation[]): Obligation[] {
  const relation = (r: Obligation): ElementId => r.instance?.baseId ?? r.element.id;
  const waiting = new Map<ElementId, Obligation[]>();
  for (const r of more) waiting.set(relation(r), [...(waiting.get(relation(r)) ?? []), r]);
  const out: Obligation[] = [];
  for (const r of [...rows].reverse()) {
    const mine = waiting.get(relation(r));
    if (mine !== undefined) out.push(...[...mine].reverse());
    waiting.delete(relation(r));
    out.push(r);
  }
  return [...out.reverse(), ...[...waiting.values()].flat()];
}

/** What a requirement that something satisfies says and this tool does not read: a row for each, undecided, with the reason. */
function unreadClauses(model: Model, contracts: ReadonlyMap<ElementId, Contract>, own: ReadonlyMap<ElementId, Obligation>, inScope: (el: ElementRecord) => boolean): Obligation[] {
  const definitions = sharedDefinitions(model);
  const out = new Map<string, Obligation>();
  const asked = [
    ...model.ofKind('Satisfy').filter((x) => isUserModelElement(model, x) && inScope(x)).map((x) => x.target?.[0]),
    ...model.ofKind('RequirementUsage').filter((x) => isUserModelElement(model, x) && inScope(x) && definitions.bindsSubject(x.id)).map((x) => x.id),
  ];
  for (const id of new Set(asked)) {
    const req = id === undefined ? undefined : model.get(id);
    if (req === undefined || !REQUIREMENT_KINDS.has(req.eClass) || isNonNormativeStatement(model, req.id) || underNonNormativeStatement(model, req)) continue;
    const said = definitions.clausesAt(req.id);
    for (const c of said) {
      const writer = c.said.through[0]?.ownerId ?? c.said.clause.ownerId;
      const by = c.said.through.at(-1);
      const around = writer == null ? undefined : model.get(writer);
      if (around === undefined || (c.said.refused === undefined && c.said.within === around.id)) continue;
      // A requirement that says nothing else has a row that says so.
      if (by === undefined && (own.has(c.said.clause.id) || !said.some((x) => x !== c && x.said.refused === undefined))) continue;
      const contract = contracts.get(by?.id ?? around.id);
      const detail = c.said.refused ?? `${described(around)} names no subject, so of what the requirement ${described(by!)} in it requires something is not told`;
      const encodable: Encodable = { reason: 'unread-definition', detail };
      const row: Obligation = {
        requirement: contract ? instanceRef(model, contractRef(contract), around) : null,
        shortId: contract?.shortId ?? '',
        subject: contract?.subject ?? null,
        role: c.said.role === 'assume' ? 'premise' : 'obligation',
        source: c.said.role,
        element: { ...instanceRef(model, c.said.clause, around), id: `${c.said.clause.id}@${around.id}${wayOf(c)}` },
        expression: c.said.text,
        node: null,
        vars: [],
        sortPerVar: {},
        scaled: false,
        encodable,
        nonlinear: false,
        verifiedBy: [],
        method: null,
        evidence: [],
        status: statusOf(encodable),
        instance: { baseId: c.said.clause.id, contextId: around.id, ...(contract ? { requirementId: contract.id } : {}), ...(by !== undefined ? { through: c.said.through.map((q) => q.id), text: c.said.text } : {}) },
      };
      out.set(row.element.id, row);
    }
  }
  return [...out.values()];
}

const described = (el: ElementRecord): string => `\`${el.declaredName ?? el.declaredShortName ?? 'a requirement with no name'}\``;

/**
 * The assumptions each goal stands on beside those filed with it: every one of the requirement it is asked for in, read where it is read.
 * Where that is a requirement in another, what a definition says of it is required where the assumptions of the other hold too (SysML 7.21.2);
 * the row of what is written there by itself says it of that one alone.
 */
function inheritedPremises(model: Model, rows: readonly Obligation[], relationOf: (c: ReadClause) => FiledRelation | undefined, memo: DerivationMemo): Obligation[] {
  if (!rows.some((r) => r.role === 'premise')) return [];
  const definitions = sharedDefinitions(model);
  const goals = new Map<ElementId, Obligation>();
  const stands = new Map<ElementId, Set<ElementId>>();
  for (const r of rows) {
    if (r.requirement === null || r.source === 'none') continue;
    if (r.role === 'obligation' && !goals.has(r.requirement.id)) goals.set(r.requirement.id, r);
    if (r.role === 'premise') stands.set(r.requirement.id, (stands.get(r.requirement.id) ?? new Set()).add(r.instance?.baseId ?? r.element.id));
  }
  const out: Obligation[] = [];
  let satisfies: readonly ElementRecord[] | undefined;
  for (const [id, goal] of goals) {
    const context = goal.instance === undefined ? undefined : model.get(goal.instance.contextId);
    const asked = context ?? model.get(id);
    if (asked === undefined || (asked.eClass !== 'Satisfy' && !REQUIREMENT_KINDS.has(asked.eClass))) continue;
    const around: ElementRecord[] = [asked];
    if (context !== undefined && asked.eClass !== 'Satisfy') for (let o = model.get(asked.ownerId ?? ''); o !== undefined && REQUIREMENT_KINDS.has(o.eClass); o = model.get(o.ownerId ?? '')) around.push(o);
    // Who is said to satisfy the inner one, by its path, is asked that one alone, though the outer one is asked of each of the type.
    const named = asked.attrs.ofEvery !== true ? undefined : [...(goal.instance?.through ?? [])].reverse().find((q) => (satisfies ??= model.ofKind('Satisfy')).some((x) => x.attrs.ofEvery !== true && x.target?.includes(q) === true && x.source?.[0] === asked.source?.[0]));
    for (const at of around) for (const c of definitions.clausesAt(at.id)) {
      if (c.said.role !== 'assume' || stands.get(id)?.has(c.said.clause.id) === true) continue;
      if (named !== undefined && !model.ancestors(c.said.clause.id).some((o) => o.id === named)) continue;
      const f = relationOf(c);
      const row = f === undefined ? rows.find((r) => r.role === 'premise' && r.instance?.baseId === c.said.clause.id && r.encodable !== true) : premiseIn(model, rows, f, at, memo);
      if (row !== undefined) out.push({ ...row, requirement: goal.requirement, shortId: goal.shortId, subject: goal.subject });
    }
  }
  return out;
}

/** The assumption `f` read in `context`: the row it has there, its own row where that reads the same, or one of its own. */
function premiseIn(model: Model, rows: readonly Obligation[], f: FiledRelation, context: ElementRecord, memo: DerivationMemo): Obligation | undefined {
  const there = rows.find((r) => r.instance?.baseId === f.el.id && r.instance.contextId === context.id && r.instance.path === undefined);
  if (there !== undefined) return there;
  const own = rows.find((r) => r.element.id === f.el.id);
  const [here] = instanceRows(model, f.el, f.raw, f.filed, memo, f.contract, [context]).rows;
  const symbols = (r: Obligation): string => r.vars.map((v) => v.symbol ?? v.qualifiedName).join(' ');
  return own !== undefined && (here === undefined || symbols(own) === symbols(here)) ? own : here;
}

/**
 * The encodability of an AXIOM read in `context` — an assert of a definition
 * read in a context that specialises it, a binding read in a redefinition's
 * context — that reads a SHARED symbol no literal pins: a feature outside the
 * context's own tree (`P::x`, read in `part q : P` that does not redefine
 * `x`), which every instance of its owner reads as one symbol, and whose value
 * no literal states. Refused, whatever the gates said, with its variables kept
 * so every reach guard still meets it.
 *
 * The symbol stands for every P's `x` at once, so q's own fact over it pins
 * every P's: `assert constraint ax { x >= a }` read in q, where `a` is 100,
 * made `p.x >= 99.0` PROVED for a p whose `a` is 5, and two instances each
 * consistent on its own made the model's axioms inconsistent. A literal pins
 * its symbol to one value in every instance, so reading one is safe; a
 * symbol of the context's own is the context's alone. Until the verification
 * lane has a symbol per instance, a fact about one instance over a symbol all
 * of them share is not carried.
 */
function sharedSymbolAxiom(
  model: Model,
  context: ElementRecord,
  reading: RelationReading,
  encodable: Encodable,
): Encodable {
  if (encodable !== true) return encodable;
  const shared = sharedSymbolsOf(model, context, reading);
  if (shared.length === 0) return encodable;
  const contextName = sharedDefinitions(model).contextName(context.id);
  return {
    reason: 'unread-definition',
    detail:
      `the axiom is read in ${contextName}, and reads ${shared
        .map((v) => `\`${v.path}\` as ${v.qualifiedName}`)
        .join(', ')} — a symbol every instance of its owner shares, and no literal pins it; asserted, ` +
      `it would pin that feature in every instance by what holds in ${contextName} alone, so it is not carried`,
  };
}

/**
 * The variables of a reading in `context` that {@link sharedSymbolAxiom} would
 * not carry an axiom over: those read by the feature's OWN symbol, from
 * outside the context, where no value pins it in every instance. A variable
 * read through an instance of its own has the instance's symbol
 * ({@link ContractVariable.instance}) and shares it with no other.
 */
function sharedSymbolsOf(model: Model, context: ElementRecord, reading: RelationReading): ContractVariable[] {
  const definitions = sharedDefinitions(model);
  // The subject of a requirement is any W, and what W has itself (its `:>> x`) is that W's own.
  const own = context.attrs.requirementRole === 'subject' && context.attrs.value === undefined ? model.typesOf(context.id).map((t) => t.id) : [];
  return reading.variables.filter((v) => {
    if (v.symbol !== undefined || v.instance !== undefined) return false;
    const f = model.get(v.featureId);
    if (!f) return true;
    if ([context.id, ...own].some((c) => within(model, f, c)) || pinnedByLiteral(model, f)) return false;
    return !(f.ownerId != null && definitions.pinnedIn(f.ownerId, f));
  });
}

/**
 * The encodability of a definition's OWN assert, read at its own values, where
 * a context that specialises the definition reads it with other inputs over a
 * symbol both share ({@link sharedSymbolAxiom}) — refused the same way. The
 * symbol is every instance's: `x >= a` at P's `a` of 2, asserted over P's `x`,
 * pinned the x of a `p` whose `a` is 0 above 2, and `p.x >= 1.0` was PROVED
 * where p's own assert allows 0.
 */
function sharedAtOwner(
  model: Model,
  el: ElementRecord,
  shared: { context: ElementRecord; vars: ContractVariable[] },
  encodable: Encodable,
): Encodable {
  if (encodable !== true) return encodable;
  const contextName = sharedDefinitions(model).contextName(shared.context.id);
  const owner = el.ownerId != null ? effectiveQualifiedName(model, el.ownerId) : 'its owner';
  return {
    reason: 'unread-definition',
    detail:
      `the axiom reads ${shared.vars.map((v) => `\`${v.path}\` as ${v.qualifiedName}`).join(', ')} — a symbol ` +
      `every instance of ${owner} shares, and no literal pins it — and ${contextName} reads it with inputs of its ` +
      `own; asserted at ${owner}'s values it would pin that feature in ${contextName} too, so it is not carried`,
  };
}

/** Is `f` owned, at any depth, by `contextId`? */
function within(model: Model, f: ElementRecord, contextId: ElementId): boolean {
  const seen = new Set<ElementId>();
  for (let cur = f.ownerId; cur != null && !seen.has(cur); cur = model.get(cur)?.ownerId ?? null) {
    if (cur === contextId) return true;
    seen.add(cur);
  }
  return false;
}

/**
 * Does `f` state a literal — a number or a boolean — that pins its symbol in
 * every instance? Not a `default` a binding overrides, which pins nothing.
 */
function pinnedByLiteral(model: Model, f: ElementRecord): boolean {
  const v = f.attrs.value;
  return (typeof v === 'number' || typeof v === 'boolean') && !defaultGivesWay(model, f);
}

/**
 * The BINDING a redefinition's own value conflicts with, as an axiom of the
 * redefinition: `p::load == 1.0` beside `p::load == 50.0`, for `part p : P {
 * attribute :>> load = 50.0; }` over P's `attribute load = 1.0`
 * ({@link contradictedBindingOf}).
 *
 * A value written with `=` binds the feature in EVERY context that
 * specialises its owner, a redefinition's included — only `default` is
 * overridable — so the model states both values: where they differ the axiom
 * set is inconsistent, no engine may prove anything from it, and
 * `consistency` names the two rows that collide; where only an evaluation
 * could compare them, the solver decides. The binding's value is read in the
 * redefinition's own context, its name the redefinition, and a literal with
 * its unit (`1.0 [kg]` against a redefinition written in grams is the SAME
 * quantity once both are read in SI). Every other redefinition restates a
 * binding, overrides a default, or states nothing, and has no such row.
 */
function bindingRows(model: Model, el: ElementRecord, memo: DerivationMemo): Obligation[] {
  const conflict = contradictedBindingOf(model, el);
  const context = el.ownerId != null ? model.get(el.ownerId) : undefined;
  const name = effectiveNameOf(model, el);
  if (!conflict || !context || name === undefined) return [];
  const { binding } = conflict;
  const raw = binding.attrs.value;
  if (raw === undefined || raw === null) return [];
  const unit = typeof binding.attrs.unit === 'string' ? binding.attrs.unit.trim() : '';
  let reading: RelationReading;
  // A bare literal states the stored magnitude, verbatim, as the
  // redefinition's own {@link literalAxiom} does.
  let verbatim = false;
  if (typeof raw === 'number' && unit !== '') {
    // A literal WITH its unit, read in SI as an author's `[unit]` literal is:
    // `mass == 1.0 [kg]` meets the redefinition's stored grams.
    const text = `${typeof binding.attrs.valueText === 'string' ? binding.attrs.valueText : String(raw)} [${unit}]`;
    reading = literalEquality(model, name, el.id, text, memo);
  } else if (typeof raw === 'number' || typeof raw === 'boolean') {
    const text = longLexemeOf(raw, binding.attrs.valueText);
    const node: ExprNode = {
      kind: 'binary',
      op: '==',
      left: { kind: 'ref', path: [name] },
      right:
        typeof raw === 'boolean'
          ? { kind: 'bool', value: raw }
          : { kind: 'num', value: raw, ...(text !== undefined ? { text } : {}) },
    };
    // A name holding a dot or colon is keyed by its quoted spelling, as the expression reads it (PA5).
    const nameToId = new Map<string, ElementId>([[keySegment(name), el.id]]);
    reading = gateRelation(model, node, nameToId, NO_MARKERS, false, memo, true, `${keySegment(name)} == ${text ?? String(raw)}`);
    verbatim = true;
  } else if (typeof raw === 'string' && raw.trim() !== '' && !isStringLiteral(raw)) {
    reading = readRelation(model, { ...el, ownerId: context.id }, raw.trim(), memo, name, binding);
  } else {
    return [];
  }
  const encodable = sharedSymbolAxiom(model, context, reading, unreadAxiom('axiom', reading.encodable, reading.unread));
  return [
    {
      requirement: null,
      shortId: '',
      subject: null,
      role: 'axiom',
      source: 'feature-value',
      element: instanceRef(model, binding, context),
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: !verbatim && reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: { baseId: binding.id, contextId: context.id, featureId: el.id },
    },
  ];
}

/**
 * Two LITERAL bindings a context inherits under one name and that differ
 * ({@link DefiningEquations.clash}, `decided`), as an axiom: the other
 * binding's value, read for the feature the name keeps there — `A::load ==
 * 7.0` beside A's own `A::load == 5.0`, for `part def C :> A, B`. Every C is
 * an A and a B, and the model states both values, so the axiom set is
 * inconsistent. Where only an evaluation could compare the two, no row is
 * filed: the kept feature's symbol is shared with every A, which a value read
 * in C must not pin, and the name reads no value in C on any surface.
 */
function clashRows(model: Model, memo: DerivationMemo, inScope: (el: ElementRecord) => boolean): Obligation[] {
  const out: Obligation[] = [];
  for (const { context, name, clash } of sharedDefinitions(model).contradictoryClashes()) {
    if (!clash.decided || !inScope(context)) continue;
    const raw = clash.otherValue.attrs.value;
    const unit = typeof clash.otherValue.attrs.unit === 'string' ? clash.otherValue.attrs.unit.trim() : '';
    const text =
      typeof raw === 'number'
        ? `${typeof clash.otherValue.attrs.valueText === 'string' ? clash.otherValue.attrs.valueText : String(raw)}${unit !== '' ? ` [${unit}]` : ''}`
        : String(raw);
    const reading = literalEquality(model, name, clash.keptValue.id, text, memo);
    const encodable = sharedSymbolAxiom(model, context, reading, reading.encodable);
    out.push({
      requirement: null,
      shortId: '',
      subject: null,
      role: 'axiom',
      source: 'feature-value',
      element: instanceRef(model, clash.otherValue, context),
      expression: reading.expression,
      node: reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: { baseId: clash.otherValue.id, contextId: context.id, featureId: clash.keptValue.id },
    });
  }
  return out;
}

/**
 * `name == <literal>` over the feature `featureId`, gated as an author's
 * relation is — a `[unit]` literal read in SI, the feature scaled to meet it —
 * and read by no scope: the literal reads no name, and the name is the
 * feature's whatever the scope around it would make of it.
 */
function literalEquality(
  model: Model,
  name: string,
  featureId: ElementId,
  literal: string,
  memo: DerivationMemo,
): RelationReading {
  const quoted = keySegment(name);
  const text = `${quoted} == ${literal}`;
  const body = parseRelationBody(text);
  const nameToId = new Map<string, ElementId>([[quoted, featureId]]);
  if (!body || (body.hadUnit && !body.resolved)) {
    // Gated over an unparseable side, the reading is refused with the gates' own reason.
    return gateRelation(model, { kind: 'ref', path: [`${name} == ${literal}`] }, nameToId, NO_MARKERS, false, memo, false, text);
  }
  return gateRelation(model, body.node, nameToId, body.literals, body.hadUnit, memo, false, text);
}

/** Every dotted path an expression names, once each. */
function namesOf(node: ExprNode): string[] {
  const out = new Set<string>();
  const walk = (n: ExprNode): void => {
    switch (n.kind) {
      case 'ref':
        out.add(refText(n));
        return;
      case 'unary':
        walk(n.operand);
        return;
      case 'binary':
        walk(n.left);
        walk(n.right);
        return;
      case 'if':
        walk(n.cond);
        walk(n.then);
        walk(n.else);
        return;
      default:
        return;
    }
  };
  walk(node);
  return [...out];
}

/**
 * The axiom a literal feature value states, in the magnitude the FILE STORES.
 *
 * `mtow = 18.5 [kg]` states `mtow == 18.5`, not `mtow == 18.5` converted into
 * something else, and `capacity = 640.0 [Wh]` states `capacity == 640`. The
 * variable denotes the stored magnitude everywhere in this lane — that is the
 * encoder's own charter, "one variable per feature, declared in its STORAGE
 * unit, read in SI" — and each relation lifts its reads by whatever ITS OWN
 * scale map grants ({@link Obligation.scaled}).
 *
 * IT USED TO CONVERT THE MAGNITUDE INTO SI, and that was wrong in a way nothing
 * could see until a solver read the worklist. The converted number met an
 * unscaled variable: `capacity == 2304000` beside `endurance ==
 * 3600·capacity · … ` — one symbol pinned twice, 3600 times apart. Every
 * obligation over the model became "axioms inconsistent", which is a proof
 * from a contradiction and therefore no proof at all.
 *
 * SO THE ROW IS ALWAYS VERBATIM ({@link Obligation.scaled} `false`): the stored
 * literal against the stored magnitude, whatever scale the gates would grant
 * an author's `==` of the same shape. For a dimensioned unit they grant none
 * — `f == <bare literal>` is gate (c)'s declared-unit contract — but a unit of
 * DIMENSION ONE with a factor (`B`, `GiB`, `Hart`, `nat`, `mm/m`) is no
 * dimension against the bare literal, the gates scale it as they scale every
 * relation with something to convert, and the scaled reading pinned `cap =
 * 2.0 [GiB]` to 2 bits: `(= (* 8589934592.0 |cap|) 2.0)`. The row states what
 * the file stores; it compares nothing, so no scale is its to take.
 */
function literalAxiom(
  model: Model,
  el: ElementRecord,
  name: string,
  raw: number | boolean,
  memo: DerivationMemo,
): Obligation {
  const value = raw;
  const nameToId = new Map<string, ElementId>(idScopeFor(model, el.id));
  nameToId.set(keySegment(name), el.id);
  // The parser's lexeme, where the double does not determine it (`text` on a
  // `num` node of ./expr): `m = 0.30000000000000001 [kg]` is that
  // decimal, exactly as the same numeral written in a relation body is, and
  // never the `0.3` its double prints as.
  const text = longLexemeOf(value, el.attrs.valueText);
  const node: ExprNode = {
    kind: 'binary',
    op: '==',
    left: { kind: 'ref', path: [name] },
    right:
      typeof value === 'boolean'
        ? { kind: 'bool', value }
        : { kind: 'num', value, ...(text !== undefined ? { text } : {}) },
  };
  const written = `${keySegment(name)} == ${text ?? String(value)}`;
  const reading = gateRelation(model, node, nameToId, NO_MARKERS, false, memo, true, written);
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'feature-value',
    element: ref(model, el),
    expression: reading.expression,
    node: reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    // Verbatim, whatever the gates' scale map says: see above.
    scaled: false,
    encodable: reading.encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(reading.encodable),
  };
}

/**
 * The lexeme `valueText` of a literal `value`, where the double does not
 * determine it — more than {@link DOUBLE_DIGITS} significant digits — and
 * `undefined` otherwise ({@link literalAxiom}).
 */
function longLexemeOf(value: number | boolean, lexeme: unknown): string | undefined {
  return typeof value === 'number' &&
    typeof lexeme === 'string' &&
    Number(lexeme) === value &&
    significantDigitsOf(lexeme) > DOUBLE_DIGITS
    ? lexeme
    : undefined;
}

/**
 * The equality of the features `el` joins, `a` and `b` those its ends `from` and `to` are read as ({@link carriedEnd}).
 *
 * An end in a part below the element it is read in ({@link bindingHolder}: `bind t = c.y` in S, and in a harness of S) is that
 * part's own y, as a relation over `c.y` there reads it: by the one y of the type, `refine` proved S's bound from a promise of S's
 * other part of the type, and `bounds` found none of what the type asserts of c.
 */
export function joinedEquality(
  model: Model,
  el: ElementRecord,
  [from, a]: readonly [ElementId | undefined, ElementId],
  [to, b]: readonly [ElementId | undefined, ElementId],
  memo: DerivationMemo,
): { reading: RelationReading; expression: string } {
  const holder = bindingHolder(model, el)?.holder.id ?? el.ownerId;
  const below = (id: ElementId | undefined, symbol: string): Extract<ExprNode, { kind: 'ref' }> => {
    const path = holder == null ? undefined : pathBelow(model, id, holder);
    return { kind: 'ref', path: path !== undefined ? path.split('.') : [symbol] };
  };
  const [left, right] = [below(from, '__l'), below(to, '__r')];
  const [l, r] = [refText(left), refText(right)];
  const nameToId = new Map<string, ElementId>([
    [l, a],
    [r, b],
  ]);
  const node: ExprNode = { kind: 'binary', op: '==', left, right };
  const reading = withInstances(model, { ...el, ownerId: holder }, gateRelation(model, node, nameToId, NO_MARKERS, false, memo, true, `${model.qualifiedName(a)} == ${model.qualifiedName(b)}`));
  const symbolAt = (path: string, id: ElementId): string => reading.variables.find((v) => v.path === path)?.qualifiedName ?? model.qualifiedName(id);
  return { reading, expression: `${symbolAt(l, a)} == ${symbolAt(r, b)}` };
}

/**
 * A binding edge read as an axiom.
 *
 * A binding is not a predicate: it states that two features DENOTE THE SAME
 * QUANTITY and publishes no verdict anywhere, so — unlike an author's `==` —
 * it converts across an affine map rather than being refused on one. That is
 * the `identity` exemption `bindingEquation` of {@link ./solver} relies on, and
 * it is passed here for the same reason.
 */
function bindAxiom(
  model: Model,
  el: ElementRecord,
  memo: DerivationMemo,
): Obligation | undefined {
  const [from, to] = [el.source?.[0], el.target?.[0]];
  const holder = bindingHolder(model, el)?.holder.id ?? el.ownerId;
  const a = carriedEnd(model, from, holder);
  const b = carriedEnd(model, to, holder);
  if (a === undefined || b === undefined || !model.has(a) || !model.has(b)) return undefined;
  const { reading, expression } = joinedEquality(model, el, [from, a], [to, b], memo);
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'bind',
    element: ref(model, el),
    expression,
    node: reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable: reading.encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(reading.encodable),
  };
}

/**
 * A binding edge of a definition, read in every context that specialises the
 * definition and reads its two ends DIFFERENTLY ({@link
 * DefiningEquations.changingContexts}) — as {@link instanceRows} reads a
 * definition's assert there: `bind p.load = L` in Q, read in `q : Q {
 * attribute :>> L = 50.0; }`, is `q.p.load == q.L`. A binding holds in every
 * instance of its owner, as an assert does; read only where it is written,
 * the model whose q binds P's `load = 1.0` to 50 did not contradict itself,
 * and `q.p.m2 >= 0.0` was PROVED from it — the same model with `assert
 * constraint { p.load == L }` was inconsistent.
 */
function bindingInstanceRows(model: Model, el: ElementRecord, memo: DerivationMemo): Obligation[] {
  if (el.ownerId == null) return [];
  const left = pathBelow(model, el.source?.[0], el.ownerId);
  const right = pathBelow(model, el.target?.[0], el.ownerId);
  if (left === undefined || right === undefined) return [];
  const definitions = sharedDefinitions(model);
  const out: Obligation[] = [];
  let contexts: ElementRecord[];
  try {
    contexts = definitions.changingContexts(el, [left, right]);
  } catch (e) {
    // A throw in the binding's own context walk (A.2.9): one refused row says which contexts are unread, in the
    // sentence {@link instanceRows} files for a relation, never a throw out of the worklist.
    const encodable: Encodable = {
      reason: 'unread-definition',
      detail: failedReadingSentence(effectiveQualifiedName(model, el.id), `the contexts that read it beside ${definitions.contextName(el.ownerId)}`, e),
    };
    return [
      {
        requirement: null,
        shortId: '',
        subject: null,
        role: 'axiom',
        source: 'bind',
        element: { ...ref(model, el), id: `${el.id}@contexts`, qualifiedName: `${effectiveQualifiedName(model, el.id)} in its other contexts` },
        expression: `${left} == ${right}`,
        node: null,
        vars: [],
        sortPerVar: {},
        scaled: false,
        encodable,
        nonlinear: false,
        verifiedBy: [],
        method: null,
        evidence: [],
        status: statusOf(encodable),
        instance: { baseId: el.id, contextId: el.ownerId },
      },
    ];
  }
  for (const context of contexts) {
    // Listed only because a member reads its own value there: the context's
    // relations are read at its instance (E7), but no bind axiom is filed there
    // yet — sound, only weaker.
    if (definitions.readsBoundOnly(el, [left, right], context.id)) continue;
    // Each end as the context spells it: q's `pp.load` where `part pp :>> p` renames Q's p (H5, E8).
    const reading = readRelation(
      model,
      { ...el, ownerId: context.id },
      `${exprRef(spelledIn(definitions, context.id, left))} == ${exprRef(spelledIn(definitions, context.id, right))}`,
      memo,
      undefined,
      undefined,
      definitions.instanceNameOf(context.id),
    );
    // A name the context declares anew without `:>>` (g8): refused, with the two ends' variables kept (G-mask).
    const hidden = hiddenEndSentence(model, el.ownerId, context.id, [left, right]);
    const encodable: Encodable =
      hidden !== undefined ? { reason: 'unread-definition', detail: hidden } : sharedSymbolAxiom(model, context, reading, reading.encodable);
    out.push({
      requirement: null,
      shortId: '',
      subject: null,
      role: 'axiom',
      source: 'bind',
      element: instanceRef(model, el, context),
      expression: reading.expression,
      node: hidden !== undefined ? null : reading.node,
      vars: reading.variables,
      sortPerVar: reading.sortPerVar,
      scaled: reading.scale !== undefined,
      encodable,
      nonlinear: reading.nonlinear,
      verifiedBy: [],
      method: null,
      evidence: [],
      status: statusOf(encodable),
      ...readFields(reading),
      instance: { baseId: el.id, contextId: context.id },
    });
  }
  return out;
}

/**
 * The value a feature that states NONE reads, as an axiom of the feature —
 * where it is a redefinition (an implicit connector-end copy included) of one
 * that does, read in its own context because that context changes what the
 * value reads ({@link DefiningEquations.valueRef}): `bind w2 = p.m2` binds
 * p's copy of P's `m2 = 10.0 - load`, which in a `p` whose `:>> load = 50.0`
 * overrides a `default` is `m2 == 10.0 - load` over p's load — −40, where the
 * copy was a symbol nothing pinned. Where the context changes nothing, the
 * copy reads the value it redefines by that feature's own symbol, and has no
 * row. `undefined` for every other feature.
 */
function redefinedValueAxiom(model: Model, el: ElementRecord, memo: DerivationMemo): Obligation | undefined {
  if (el.ownerId == null || !isUsage(el.eClass) || RELATION_KINDS.has(el.eClass)) return undefined;
  if (el.attrs.value !== undefined && el.attrs.value !== null) return undefined;
  if (hasStatedValue(model, el)) return undefined;
  const definitions = sharedDefinitions(model);
  const name = definitions.nameOf(el);
  const read = definitions.redefinedValueOf(el);
  if (name === undefined || !read) return undefined;
  const text = statedValueOf(model, read.target);
  if (typeof text !== 'string' || text.trim() === '' || isStringLiteral(text)) return undefined;
  // Read as the copy's own value: the copy is the feature the equality names.
  const reading = readRelation(model, { ...read.target, id: el.id, ownerId: el.ownerId }, text.trim(), memo, name, read.target);
  const encodable = unreadAxiom('axiom', reading.encodable, reading.unread);
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'feature-value',
    element: ref(model, el),
    expression: reading.expression,
    node: reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(encodable),
    ...readFields(reading),
    instance: { baseId: read.target.id, contextId: el.ownerId, featureId: el.id },
  };
}

/**
 * How many bindings that join a feature of an enclosing instance are filed one below the other, each for the
 * instance of the usage that writes it inside the last ({@link instanceRelationRows}): definitions that hold each
 * other go on without end. One left unfiled past it that no later row of the worklist files is not carried, and the
 * rows that read what it joins are refused. It guards definitions that hold each other, not a path of usages: it is
 * independent of `MAX_BINDING_SEGMENTS` of the defining equations, and set to the same 48 so that the check, the
 * literal engine and the proof read a chain of usage bodies as deep as the check reads a path of usages (a chain of
 * 33 to 48 bodies was read by the check and the literal engine while the proof refused it).
 */
const MAX_NESTED_BINDING_DEPTH = 48;

/**
 * How many distinct instances the bindings of {@link MAX_NESTED_BINDING_DEPTH}-deep chains are filed for in all:
 * definitions that hold several usages of each other branch, and the instances grow as the branching to the power of
 * the depth, where the depth cap alone bounds a chain, not the work. One left unfiled past it is not carried, as
 * one past the depth cap is.
 */
const MAX_NESTED_BINDING_PATHS = 2048;

/**
 * The relations an INSTANCE with symbols of its own holds
 * ({@link ContractVariable.instance}): for each feature a row reads through an
 * instance, the value it has there (`R::p::m2 == 10.0 - R::p::load`), and
 * every assert, and every binding, its reader's types hold — and the types of
 * every instance enclosing it (Sys's `bind p.load = q.load` for `s.q.load`) —
 * read in the instance, over the instance's symbols, and so on for what those
 * read.
 *
 * KerML gives every instance of P its own `load` and its own `m2`, and a
 * relation of P holds of each. One symbol per feature made every instance
 * one: `g1.g == g2.g` was PROVED of two values nothing relates, two
 * instances each consistent on its own were "inconsistent" together, and a
 * derived value read where it is not was P's. A symbol per instance makes
 * them apart; THESE rows make each one what P says it is — without them an
 * instance would be a free value, and `consistency` would call a model whose
 * instance breaks P's assert consistent.
 *
 * THE RULE, for every reader of the worklist: an instance's own value is one symbol for each instance, and every
 * relation asserted by every type the instance has, and of every feature the one read redefines, is about that symbol. A
 * redefinition with no value (`attribute :>> x;`, or one whose value the run releases) has the symbol of its own feature and
 * no `instance` on it: a context that changes nothing a relation reads is no other reading of it ({@link instanceRows}), and
 * an H2 of `H2 :> H { attribute :>> x; }` was held to nothing H asserts of x.
 */
function instanceRelationRows(model: Model, rows: readonly Obligation[], memo: DerivationMemo, whole: readonly ElementId[] = [], ofNames?: readonly Obligation[]): Obligation[] {
  const isFiled = (el: ElementRecord): boolean => ofNames === undefined || el.attrs.onlyNamed === true;
  const definitions = sharedDefinitions(model);
  const out: Obligation[] = [];
  const done = new Set<string>();
  // A definition's assert already read in a context that reads it otherwise
  // (`instanceRows`) is that context's own reading: not read again.
  for (const r of rows) {
    if (r.instance && r.instance.path === undefined && r.instance.featureId === undefined) {
      done.add(`${r.instance.baseId} ${definitions.instanceNameOf(r.instance.contextId)}`);
    } else if (r.instance?.text !== undefined) done.add(`${r.instance.baseId} ${r.element.id.slice(r.instance.baseId.length + 1)}`);
  }
  const pending: ReadValue[] = [];
  // A usage's own feature a row reads by its own symbol, by the usage's id: its
  // instance holds the bindings of its types too (below).
  // The holder of a feature redefined with no value holds every assert of its types too (`whole`).
  const owned: { id: ElementId; whole: boolean }[] = [];
  const ownedSeen = new Set<ElementId>();
  const wholeSeen = new Set<ElementId>();
  // The usages the model writes that hold a copy a connector's end made (`bind t = c.u` puts a u in `part c : C;`).
  const holdsCopy = new Set<ElementId>();
  const bound = hasUserBindings(model);
  const read = (vars: readonly ReadValue[]): void => {
    for (const v of vars) {
      if (v.instance) pending.push(v);
      else if (isRedefinedUnvalued(model, v.featureId)) {
        const holder = model.get(v.featureId)!.ownerId!;
        if (wholeSeen.has(holder)) continue;
        wholeSeen.add(holder);
        owned.push({ id: holder, whole: true });
      } else if (bound) {
        const feature = model.get(v.featureId);
        const usage = feature?.ownerId != null ? model.get(feature.ownerId) : undefined;
        if (usage !== undefined && feature?.attrs.implicit === true) holdsCopy.add(usage.id);
        if (!usage || !isUsage(usage.eClass) || usage.attrs.isLibrary === true || ownedSeen.has(usage.id)) continue;
        ownedSeen.add(usage.id);
        owned.push({ id: usage.id, whole: false });
      }
    }
  };
  for (const r of [...rows, ...(ofNames ?? [])]) read(r.vars);
  let budget = MAX_INSTANCE_RELATIONS;
  const file = (row: Obligation | undefined): void => {
    if (!row) return;
    out.push(row);
    budget--;
    read(row.vars);
  };
  // The usages that write a binding joining a feature of an instance enclosing them (R's `part q : Q { bind p.load =
  // L; }`), and those on the way down to one: such a binding holds of every instance of the enclosing definition,
  // though no row reads the usage's instance below it (the contradiction of G424's r: q's p's load is 1, r's L 50).
  const writers = new Map<ElementId, ElementRecord[]>();
  const leading = new Set<ElementId>();
  for (const b of enclosedBindingsOf(model)) {
    const owner = b.ownerId != null ? model.get(b.ownerId) : undefined;
    if (!owner || !isUsage(owner.eClass)) continue;
    const list = writers.get(owner.id);
    if (list) list.push(b);
    else writers.set(owner.id, [b]);
    for (let u: ElementRecord | undefined = owner; u && isUsage(u.eClass) && !leading.has(u.id); u = u.ownerId != null ? model.get(u.ownerId) : undefined) {
      leading.add(u.id);
    }
  }
  // Every assert and binding of `reader`'s types, read for the instance `path`
  // — its bindings alone (`bindings`) for a usage the model writes whose own
  // feature a row reads.
  const hold = (path: string, reader: ElementId, bindings = false): void => {
    const heldKey = `held${bindings ? ' bindings' : ''} ${reader} ${path}`;
    if (done.has(heldKey) || done.has(`held ${reader} ${path}`)) return;
    done.add(heldKey);
    const context = model.get(reader);
    if (!context) return;
    for (const holder of [context, ...generalizationsOf(model, reader).filter((g) => g.attrs.isLibrary !== true)]) {
      // The holder's own instance reads its relations as its own rows do.
      if (path === definitions.instanceNameOf(holder.id)) continue;
      for (const c of model.children(holder.id)) {
        if (!isUserModelElement(model, c) || !isFiled(c)) continue;
        const key = `${c.id} ${path}`;
        if (done.has(key)) continue;
        if (!bindings && isAsserted(c) && typeof c.attrs.expression === 'string' && c.attrs.expression.trim() !== '') {
          done.add(key);
          const overEnds = overEndsRow(model, c, context, path, memo);
          const row = overEnds ?? instanceAssertRow(model, c, context, path, memo);
          // Refused whole, a conjunction is filed as its conjuncts, as the model-level row is ({@link conjunctAxioms}).
          const split = row.encodable !== true && overEnds === undefined ? instanceConjunctRows(model, c, context, path, memo) : undefined;
          for (const r of split ?? [row]) file(r);
        } else if (isBindingEdge(c)) {
          done.add(key);
          file(instanceBindRow(model, c, holder, context, path, memo, undefined, whole.length > 0));
        }
      }
      // A package's binding on the holder's features holds in each of its instances too (w4).
      for (const { binding, ends } of outsideBindingsOf(model, holder.id)) {
        const key = `${binding.id} ${path}`;
        if (done.has(key) || !isFiled(binding)) continue;
        done.add(key);
        file(instanceBindRow(model, binding, holder, context, path, memo, ends));
      }
      // So does a binding a usage below the holder writes that joins one of the holder's own features, in the usage's
      // instance below this one.
      if (leading.size > 0) nested(holder, path, filedAt.get(path) ?? 0);
    }
    if (!bindings) {
      besides(path, context);
      for (const f of ofNames === undefined ? effectiveFeatures(model, reader) : []) {
        const name = f.attrs.isLibrary === true || f.attrs.value === undefined ? undefined : definitions.nameOf(f);
        if (name !== undefined) alsoBound(f, f, reader, path, `${path}::${name}`);
      }
    }
  };
  // What its generals bind a feature to holds beside the value a special gives it ({@link bindingRows}, which files the first where
  // that is written): `from` is the one with the value.
  const alsoBound = (feature: ElementRecord, from: ElementRecord, reader: ElementId, path: string, symbol: string): void => {
    const filed = feature.ownerId !== null && path === definitions.instanceNameOf(feature.ownerId) ? contradictedBindingOf(model, feature)?.binding.id : undefined;
    for (let binding = contradictedBindingOf(model, from)?.binding, left = 20; binding !== undefined && left > 0; binding = contradictedBindingOf(model, binding)?.binding, left--) {
      const key = `bound ${binding.id} ${symbol}`;
      if (binding.id === filed || done.has(key)) continue;
      done.add(key);
      file(instanceValueRow(model, feature, model.require(reader), path, memo, symbol, binding));
    }
  };
  // What the usages it has assert of features beside them: an interface of a general connects the ports of this one.
  const besides = (path: string, context: ElementRecord): void => {
    for (const { constraint, path: below, way, as } of assertedByUsages(model, context)) {
      if (!isFiled(constraint)) continue;
      const at = `${path}::${below.join('::')}`;
      const key = `${constraint.id} ${at}`;
      if (done.has(key)) continue;
      done.add(key);
      file(inheritedAssertRow(model, constraint, context, path, at, as, memo, way));
    }
  };
  // How many bindings deep the instance a binding is filed for is, along the chain of instances that led to it: a
  // definition that holds a usage typed by one that holds the first again (A's `part b : B { bind xb = La; }` in B's
  // `part a : A { bind La = yb; }`) goes on without end, each binding read for the instance below the last. Past
  // MAX_NESTED_BINDING_DEPTH the binding is left unfiled: where no row of the worklist files it by other means, the
  // rows that read what it joins are refused below.
  const filedAt = new Map<string, number>();
  const beyond: { key: string; path: string; frame: string; usage: ElementId }[] = [];
  const nested = (owner: ElementRecord, at: string, depth: number): void => {
    for (const u of model.children(owner.id)) {
      if (!leading.has(u.id)) continue;
      const name = effectiveNameOf(model, u);
      if (name === undefined) continue;
      const here = `${at}::${name}`;
      const written = (writers.get(u.id) ?? []).flatMap((b) => {
        const frame = enclosedBindingFrame(model, b, u, here);
        return frame ? [{ key: `${b.id} ${here}`, path: here, frame: frame.instance, usage: u.id }] : [];
      });
      if (written.length > 0) {
        if (depth >= MAX_NESTED_BINDING_DEPTH || (filedAt.size >= MAX_NESTED_BINDING_PATHS && !filedAt.has(here))) {
          beyond.push(...written);
        } else {
          filedAt.set(here, Math.min(filedAt.get(here) ?? Infinity, depth + 1));
          hold(here, u.id, true);
        }
      }
      nested(u, here, depth);
    }
  };
  // All of what is asked about, and each value stated in it. A reference that is given a thing, and the end of a connection, are
  // names of what is elsewhere: it is held there, with the values it has. What is in it comes first: read for itself, and not by the
  // names of what it is in.
  // But for what is asserted of features beside, which is said by the names of the whole, and before the rest.
  for (const id of whole) besides(definitions.instanceNameOf(id), model.require(id));
  for (const id of whole) {
    const read = definitions.denote(id);
    const values = [...read.values()].map((d) => ({ d, name: definitions.nameOf(d.feature) }));
    const names = [...read].flatMap(([path, d]) => (isGivenElsewhere(model, read, path) ? [`${d.instance}::${definitions.nameOf(d.feature)}`] : []));
    const isElsewhere = (instance: string): boolean => names.some((n) => instance === n || instance.startsWith(`${n}::`));
    const depth = ({ d }: (typeof values)[number]): number => d.instance.split('::').length;
    for (const { d, name } of values.sort((a, b) => depth(b) - depth(a))) {
      if (isElsewhere(d.instance)) continue;
      const symbol = definitions.symbolOf(d);
      // What a reference is given may be in a package, which is read after all these: it says less of each than its own reading.
      if (!/Package$/.test(model.get(d.reader)?.eClass ?? '')) hold(d.instance, d.reader);
      if (name !== undefined && STEP_KINDS.has(d.feature.eClass)) { if (!isElsewhere(`${d.instance}::${name}`)) hold(`${d.instance}::${name}`, d.feature.id); }
      else {
        if (symbol !== effectiveQualifiedName(model, d.feature.id)) pending.push({ featureId: d.feature.id, qualifiedName: symbol, instance: { path: d.instance, reader: d.reader, enclosing: d.enclosing } });
        alsoBound(d.feature, definitions.valueRef(d)?.target ?? d.feature, d.reader, d.instance, symbol);
      }
    }
    hold(definitions.instanceNameOf(id), id);
  }
  const again: ReadValue[] = [];
  while ((pending.length > 0 || owned.length > 0) && budget > 0) {
    // A usage whose own feature a row reads by its own symbol (`r2.q.p.load`
    // over r2's q's p's `:>> load = 3.0`; p4's `:>> load = 7.0 [kg]`): the
    // bindings that hold of its instance — of its types, of the types of every
    // instance enclosing it, and a package's on its types' features (w4) — are
    // filed for that instance, as for one read through an instance. Read for
    // the feature alone, the SMT engine proved such a row at the feature's own
    // value where a binding gives it another the model states (EB4, EB5, W4u:
    // A.5, which the other surfaces read neither of).
    if (pending.length === 0) {
      const { id: usage, whole } = owned.shift()!;
      const path = definitions.instanceNameOf(usage);
      // An implicit connector-end copy is the instance a binding written in an enclosing instance makes of a
      // usage the model never writes there (GI's `bind q.g = K` in s2, G340's `bind r.q.p.load = r.q.L`): it
      // holds every assert its types and the instances around it hold, as an instance read through a symbol of
      // its own does. A usage the model writes (a redefinition with a value) has its asserts read in it as a
      // context ({@link instanceRows}): its bindings alone are held here. One read for the copy in it says nothing of its
      // own and is no such context: it holds its types' asserts too, and `t` bound to `c.u` was unbounded without them.
      const writtenOnly = !whole && model.get(usage)?.attrs.implicit !== true && !holdsCopy.has(usage);
      for (const e of definitions.framesAbove(path) ?? []) hold(e.instance, e.reader, writtenOnly);
      hold(path, usage, writtenOnly);
      continue;
    }
    const v = pending.shift()!;
    const { path, reader, enclosing } = v.instance!;
    const context = model.get(reader);
    const target = model.get(v.featureId);
    if (!context || !target) continue;
    // Two types that refer to each other are in one another without end: an instance that is reached through a usage it has
    // passed is not read again, and what reads it is not known.
    const way = [...(definitions.framesAbove(path) ?? enclosing), { instance: path, reader }];
    if (new Map(way.map((e) => [e.instance, e.reader])).size !== new Set(way.map((e) => e.reader)).size) {
      again.push(v);
      continue;
    }
    const valueKey = `value ${v.qualifiedName}`;
    if (!done.has(valueKey)) {
      done.add(valueKey);
      if (ofNames === undefined) file(instanceValueRow(model, target, context, path, memo, v.qualifiedName));
    }
    // The instances that enclose it hold what THEIR types state of it too:
    // Sys's `bind p.load = q.load` of `s.q.load`, P's `assert sub.x <= 10.0`
    // of `p.sub.x`. Read for the instance alone, it was a value nothing
    // constrained. One read through a usage's own walk (a group's row) has
    // none of the frames above that usage: those are its frames, whether or
    // not a binding joins a feature of an enclosing instance (Q3's p, read
    // for the 50 its assert gives, holds Q's `bind p.load = L` over Q3's own
    // load, and the axioms are inconsistent beside L's 1).
    const frames = enclosing.length === 0 ? (definitions.framesAbove(path) ?? []) : enclosing;
    for (const e of frames) hold(e.instance, e.reader);
    hold(path, reader);
  }
  const unfiled = beyond.filter((b) => !done.has(b.key));
  pending.push(...again);
  if (pending.length > 0 || owned.length > 0 || unfiled.length > 0) {
    // The budget ran out: every row that reads an instance left unread — or an
    // own feature of a usage whose bindings were not filed — is refused. So is
    // every row that reads an instance a binding too many instances down was
    // not filed for, or the enclosing instance it joins.
    const unread = new Set(pending.map((v) => v.instance!.path));
    const unheld = new Set(owned.map((o) => o.id));
    for (const row of [...rows, ...out]) refuseUnreadInstances(model, row, unread, unheld, unfiled);
  }
  return out;
}

/** Is what `path` names, among the `values` of a thing, a reference that is given a thing, or an end that is connected to one? */
export function isGivenElsewhere(model: Model, values: ReadonlyMap<string, { feature: ElementRecord }>, path: string): boolean {
  const { feature } = values.get(path)!;
  if (!STEP_KINDS.has(feature.eClass)) return false;
  if (feature.attrs.isEnd !== true) return feature.attrs.value !== undefined;
  const of = values.get(path.slice(0, Math.max(0, path.lastIndexOf('.'))))?.feature;
  return of !== undefined && redefinedLine(model, of.id).some((id) => { const c = model.require(id); return (c.source ?? []).length + (c.target ?? []).length > 0; });
}

/** A value a relation reads: what {@link instanceRelationRows} needs of it. */
type ReadValue = Pick<ContractVariable, 'featureId' | 'qualifiedName' | 'instance'>;

/** Does the user's feature `id` redefine another, with no value stated on its line, or the nearest one released? */
function isRedefinedUnvalued(model: Model, id: ElementId): boolean {
  const f = model.get(id);
  if (f === undefined || f.ownerId === null || f.attrs.implicit === true || f.attrs.isLibrary === true) return false;
  const over = redefinedClosure(model, f);
  // Released over a general that states one too, it keeps its own in the reading ({@link releasedReading}) and no row states it.
  const nearest = [f, ...over].find((g) => g.attrs.released !== undefined || hasStatedValue(model, g));
  return over.length > 0 && (nearest === undefined || nearest.attrs.released !== undefined);
}

/** The element reference and instance of a relation read for the instance `path`. */
function instanceElement(model: Model, el: ElementRecord, path: string): ContractRef {
  return {
    ...ref(model, el),
    id: `${el.id}@${path}`,
    qualifiedName: `${effectiveQualifiedName(model, el.id)} in ${path}`,
  };
}

/**
 * The value `target` has in the instance `path` (read in `context`), whose
 * symbol there is `symbol`: its own value expression, or the value it reads
 * as a redefinition that states none, read there — or `undefined` for a
 * feature with no value to read (a free value of the instance's own).
 */
function instanceValueRow(
  model: Model,
  target: ElementRecord,
  context: ElementRecord,
  path: string,
  memo: DerivationMemo,
  symbol: string,
  overridden?: ElementRecord,
): Obligation | undefined {
  const definitions = sharedDefinitions(model);
  const name = definitions.nameOf(target);
  if (name === undefined) return undefined;
  // A `default` a binding holds per FEATURE but which this instance reads as
  // its value (F8, A.4 Part 2): the literal the instance variable stands on.
  const d = definitions.denote(context.id).get(name);
  // Two values the context inherits under the name ({@link DefiningEquations.clash}):
  // the instance reads neither, on any surface — not the default of a binding
  // partner either, which one of the two overrides (A.2.1).
  if (d !== undefined && definitions.clash(d.reader, d.feature) !== undefined) return undefined;
  const stand = defaultStandsIn(model, symbol);
  const read = d ? definitions.valueRef(d) : undefined;
  const source = overridden ?? read?.target ?? (hasStatedValue(model, target) ? target : undefined) ?? stand;
  if (!source) return undefined;
  // A `default` that gives way at THIS instance (a held redefinition's
  // fall-through, `held-redef`): the binding that holds it fixes the instance
  // variable, not a value row here. Not one held per feature only in another
  // context, which stands here against the asserted members of its component
  // (`standsAgainstAssertsIn`): the instance variable stands on the literal, as
  // the check and the numeric surface read it, never on Q's asserted `L ==
  // 50.0` carried through the binding (T4E).
  if ((defaultGivesWayIn(model, target, symbol) || defaultGivesWayIn(model, source, symbol)) && !standsAgainstAssertsIn(model, symbol)) {
    return undefined;
  }
  if (source.eClass === 'CalculationUsage' && isParameterisedCalculation(model, source)) return undefined;
  let valueSource = source;
  let text = statedValueOf(model, source);
  if (typeof text !== 'string' || text.trim() === '' || isStringLiteral(text)) {
    // A numeric or boolean literal stated directly (a `default` this instance
    // reads, no binding reaching it) is the instance variable's value too.
    const literal = source.attrs.value;
    if (typeof literal === 'number' || typeof literal === 'boolean') {
      valueSource = source;
      text = String(literal);
    } else {
      const stood = stand?.attrs.value;
      if (typeof stood !== 'number') return undefined;
      valueSource = stand!;
      text = String(stood);
    }
  }
  const beside = besideValueRow(model, valueSource, text.trim(), target, context, path, memo, symbol);
  if (beside !== undefined) return beside;
  const reading = readRelation(model, { ...valueSource, id: target.id, ownerId: context.id }, text.trim(), memo, name, valueSource, path);
  // A value reading a name the instance declares anew without `:>>` (`part e : D { attribute u = 9.0; }` over D's `u default
  // = 5.0; v = u * 2.0`): refused with the asserts and bindings that do. By name v is 18 there, by D's own u it is 10, and
  // the SMT engine proved `e.v > 15.0` where the check reads neither.
  const hidden = valueSource.ownerId != null ? hiddenReadSentence(model, text.trim(), valueSource.ownerId, context.id, relationNamesOf(text)) : undefined;
  const encodable: Encodable = hidden !== undefined ? { reason: 'unread-definition', detail: hidden } : unreadAxiom('axiom', reading.encodable, reading.unread);
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'feature-value',
    element: instanceElement(model, target, path),
    expression: reading.expression,
    node: hidden !== undefined ? null : reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(encodable),
    ...readFields(reading),
    instance: { baseId: valueSource.id, contextId: context.id, featureId: target.id, path, symbol },
  };
}

/**
 * The value of `target` in the instance `path`, where `source` works it out from what is beside that: the gap `y.v - x.v` that E's l
 * has of the ports of E is, for the l of F, that of F's. It is written over the names of the outermost one that has the instance, as
 * what is asserted of it is ({@link assertedByUsages}). `undefined` where it reads nothing beside it.
 */
function besideValueRow(model: Model, source: ElementRecord, text: string, target: ElementRecord, context: ElementRecord, path: string, memo: DerivationMemo, symbol: string): Obligation | undefined {
  const definitions = sharedDefinitions(model);
  const [name, names, unit] = [definitions.nameOf(source), relationNamesOf(text), expressionValueUnitOf(source)];
  if (name === undefined || names.length === 0) return undefined;
  // E's l, and what E has around it: read in an l of F, or in `interface :>> l;`, the names of a value lead there.
  const theirs = [context, ...redefinedClosure(model, context)].map((g) => definitions.instanceNameOf(g.id));
  const around = theirs.flatMap((own) => framesOf(model, own));
  if (around.length === 0) return undefined;
  const isIn = (instance: string, of: string): boolean => instance === of || instance.startsWith(`${of}::`);
  const known = definitions.denote(context.id);
  const instances = names.flatMap((n) => known.get(n)?.instance ?? []);
  const way = wayDown(model, path, context.id);
  const frames = way.slice(0, -1);
  const beside = instances.some((i) => around.some((f) => isIn(i, f.instance)) && !frames.some((f) => isIn(i, f.instance)) && !theirs.some((own) => isIn(i, own)));
  if (!beside && (refusalOfKind(model, 'end', source.id, text, { contextId: context.id, path }) === undefined || connectedTo(model, context)?.length === 0)) return undefined;
  const says = { ...source, id: target.id, attrs: { ...source.attrs, expression: `${exprRef(name)} == ${operand(unit === undefined ? text : resultText({ attrs: { value: text, unit } }))}` } };
  const [first] = frames;
  const row = inheritedAssertRow(model, says, way[0]!.at, first?.instance ?? path, path, first ? overNamesOf(model, way, says) : { why: 'what it is a part of is not told' }, memo);
  return { ...row, source: 'feature-value', instance: { baseId: source.id, contextId: context.id, featureId: target.id, path, symbol } };
}

/** An assert of `context`'s types, read for the instance `path` of `context`. */
function instanceAssertRow(
  model: Model,
  el: ElementRecord,
  context: ElementRecord,
  path: string,
  memo: DerivationMemo,
): Obligation {
  const raw = (el.attrs.expression as string).trim();
  // A general's body as the context spells it: Q's `p.x` is q's `pp.x` over `part pp :>> p` ({@link respelledIn}).
  const read = el.ownerId != null && el.ownerId !== context.id ? respelledIn(model, sharedDefinitions(model), context.id, el.ownerId, raw) : raw;
  const reading = readRelation(model, { ...el, ownerId: context.id }, read, memo, undefined, undefined, path);
  // A name the context declares anew without `:>>` (G8A, G8C): refused, with the variables kept (G-pair-b).
  const hidden = el.ownerId != null ? hiddenReadSentence(model, raw, el.ownerId, context.id, relationNamesOf(raw)) : undefined;
  const encodable: Encodable =
    hidden !== undefined
      ? { reason: 'unread-definition', detail: hidden }
      : sharedSymbolAxiom(model, context, reading, unreadAxiom('axiom', reading.encodable, reading.unread));
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'assert',
    element: instanceElement(model, el, path),
    expression: reading.expression,
    node: hidden !== undefined ? null : reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(encodable),
    ...readFields(reading),
    instance: { baseId: el.id, contextId: context.id, path },
  };
}

/**
 * What `el` asserts of a usage `at` that `context`, read as the instance `path`, has: over the names of `context` ({@link assertedByUsages}).
 * It is no fact of `context` where one of `way`, the features down to that usage, need not be there.
 */
function inheritedAssertRow(model: Model, el: ElementRecord, context: ElementRecord, path: string, at: string, as: InheritedAssertion['as'], memo: DerivationMemo, way: readonly ElementRecord[] = []): Obligation {
  const text = 'text' in as ? as.text : (el.attrs.expression as string);
  const row = instanceAssertRow(model, { ...el, ownerId: context.id, attrs: { ...el.attrs, expression: text } }, context, path, memo);
  const element = instanceElement(model, el, at);
  const instance = { baseId: el.id, contextId: context.id, path, text };
  if ('text' in as) {
    // What it says through a reference, or of a part, that is read as another than this instance has is no fact of the instance.
    const here = { contextId: context.id, path };
    const other = row.encodable !== true ? undefined : as.byReference ? equatedPartsRefusal(model, el.id, text, here) : refusalOfKind(model, 'subsetting', el.id, text, here);
    const only = other !== undefined || row.encodable !== true ? undefined : saidOnlyBelow(model, way, text);
    const encodable: Encodable = other !== undefined ? { reason: 'unread-binding', detail: other } : only !== undefined ? { reason: 'unread-definition', detail: only } : row.encodable;
    return { ...row, element, instance, encodable, status: statusOf(encodable) };
  }
  // A name that names nothing where it is written is a fault of the text, not of this reading.
  const read = readRelation(model, el, text, memo);
  const written = read.encodable;
  const encodable: Encodable = written !== true && written.reason === 'unresolved-name' ? written : { reason: 'unread-definition', detail: `what \`${text}\` says in ${at} is not read: ${as.why}` };
  // Its names are those of where it is written: around `at`, another thing may have one of them.
  return { ...row, element, instance, node: null, vars: read.variables, sortPerVar: read.sortPerVar, encodable, status: statusOf(encodable) };
}

/**
 * {@link instanceAssertRow} of each conjunct of the asserted conjunction `el` ({@link assertConjuncts}), read for the
 * instance `path`: `<id>#<i>@<path>`, as {@link conjunctAxioms} files the model-level row. `undefined` where it is no
 * conjunction, or no conjunct reads.
 */
function instanceConjunctRows(
  model: Model,
  el: ElementRecord,
  context: ElementRecord,
  path: string,
  memo: DerivationMemo,
): Obligation[] | undefined {
  const parts = assertConjuncts(model, el);
  if (parts.length < 2 || mixesUnitRegimes(parts)) return undefined;
  const rows = parts.map((part) => {
    const row = instanceAssertRow(model, conjunctRecord(part), context, path, memo);
    return {
      ...row,
      element: { ...row.element, id: `${el.id}#${part.index}@${path}`, qualifiedName: `${effectiveQualifiedName(model, el.id)}#${part.index} in ${path}` },
    };
  });
  return rows.some((r) => r.encodable === true) ? rows : undefined;
}

/**
 * A binding edge `holder` (one of `context`'s types) owns, read for the
 * instance `path` of `context`: its two ends named as `holder` names them,
 * and read where `context` reads them. `undefined` for an edge whose ends are
 * not features below `holder`. A package's binding on `holder`'s features
 * comes with its `ends` ({@link outsideBindingsOf}): an end of no definition
 * — the package's `L` — is read by its own symbol, one instance beside the
 * instance's (`p2.load == W4::L`). One whose end is a feature of an instance
 * enclosing `holder` is read in that instance ({@link enclosedBindingFrame}):
 * `q.p.load == L` in r, for r's q.
 * With `byType`, an end named by its type alone (`bind level = Supply::level;` in Sink) is read by the symbol of that type; who asks
 * about a thing says which one it is ({@link ./asked-thing}). Without it, the row is refused: a design is not found beside it.
 */
function instanceBindRow(
  model: Model,
  el: ElementRecord,
  holder: ElementRecord,
  context: ElementRecord,
  path: string,
  memo: DerivationMemo,
  ends?: readonly [string | undefined, string | undefined],
  byType = false,
): Obligation | undefined {
  const [left, right] = ends ?? [pathBelow(model, el.source?.[0], holder.id), pathBelow(model, el.target?.[0], holder.id)];
  const definitions = sharedDefinitions(model);
  // An end of an instance enclosing the holder (R's `L` for r's q), or both (S's `a.o` and `b.i` for s's harness): the
  // binding is read in that instance, over its own names (E3).
  const up = ends === undefined && (left === undefined || right === undefined) ? enclosedBindingFrame(model, el, holder, path) : undefined;
  const at = up ?? { reader: context.id, instance: path, ends: [left, right] as const };
  let reading: RelationReading;
  if (at.ends[0] !== undefined && at.ends[1] !== undefined) {
    // Each end as the context spells it: q's `pp.load` where `part pp :>> p` renames Q's p (H5, E8).
    const text = `${exprRef(spelledIn(definitions, at.reader, at.ends[0]))} == ${exprRef(spelledIn(definitions, at.reader, at.ends[1]))}`;
    reading = readRelation(model, { ...el, ownerId: at.reader }, text, memo, undefined, undefined, at.instance);
  } else {
    const own = at.ends[0] ?? at.ends[1];
    const one = carriedEnd(model, (at.ends[0] === undefined ? el.source : el.target)?.[0], null);
    // A feature of the package, or of a part in one, is one thing: the binding as it is written says it already. And one an edit left
    // without a name is none of a type: no name reaches it, and no text says such a binding.
    if (own === undefined || one === undefined || (up === undefined && !byType && (!isInDefinition(model, one) || effectiveNameOf(model, model.require(one)) === undefined))) return undefined;
    const spelled = spelledIn(definitions, at.reader, own);
    const id = definitions.scope(at.reader, 'all').get(spelled);
    if (id === undefined) return undefined;
    const nameToId = new Map<string, ElementId>([
      [spelled, id],
      ['__r', one],
    ]);
    const node: ExprNode = {
      kind: 'binary',
      op: '==',
      left: { kind: 'ref', path: spelled.split('.') },
      right: { kind: 'ref', path: ['__r'] },
    };
    const expression = `${spelled} == ${model.qualifiedName(one)}`;
    const read = { ...el, ownerId: at.reader };
    reading = withInstances(model, read, gateRelation(model, node, nameToId, NO_MARKERS, false, memo, true, expression), at.instance);
  }
  // A name the context declares anew without `:>>` (g8): refused, with the two ends' variables kept (G-mask).
  const hidden = up === undefined ? hiddenEndSentence(model, holder.id, context.id, [left, right]) : undefined;
  const isOfType = up === undefined && ends === undefined && (left === undefined || right === undefined);
  const encodable: Encodable = hidden !== undefined ? { reason: 'unread-definition', detail: hidden }
    : isOfType && !byType ? { reason: 'unread-binding', detail: `\`${reading.expression}\` in ${effectiveQualifiedName(model, holder.id)} names a feature by its type alone, and which one is meant is not said` }
    : reading.encodable;
  return {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'axiom',
    source: 'bind',
    element: instanceElement(model, el, path),
    expression: reading.expression,
    node: hidden !== undefined ? null : reading.node,
    vars: reading.variables,
    sortPerVar: reading.sortPerVar,
    scaled: reading.scale !== undefined,
    encodable,
    nonlinear: reading.nonlinear,
    verifiedBy: [],
    method: null,
    evidence: [],
    status: statusOf(encodable),
    ...readFields(reading),
    instance: { baseId: el.id, contextId: context.id, path },
  };
}

/**
 * Why a binding `writer` wrote is not read in `context`, where an end's first name names a feature the context declares
 * anew without `:>>` beside the one `writer` meant ({@link hiddenByName}, g8): re-spelled there by name, the binding
 * would join the context's feature, not the general's. `undefined` where neither end is hidden. The caller keeps the
 * row's variables, so the refusal reaches only the proofs that read them.
 */
function hiddenEndSentence(
  model: Model,
  writer: ElementId,
  context: ElementId,
  ends: readonly (string | undefined)[],
): string | undefined {
  const hit = hiddenReadOf(model, writer, context, ends);
  if (hit === undefined) return undefined;
  return (
    `\`bind ${ends[0] ?? '…'} = ${ends[1] ?? '…'}\` of ${effectiveQualifiedName(model, writer)} is not read in ${sharedDefinitions(model).contextName(context)}: ` +
    `there \`${hit.name}\` names ${effectiveQualifiedName(model, hit.own)}, declared anew without \`:>>\` beside the ` +
    `${effectiveQualifiedName(model, hit.meant)} it inherits, which KerML does not allow, so this tool does not read which feature the binding joins`
  );
}

/**
 * Refuse `row` when it reads an instance whose relations were not read
 * ({@link MAX_INSTANCE_RELATIONS}), or one a binding was not filed for
 * ({@link MAX_NESTED_BINDING_DEPTH} bindings down, or past {@link MAX_NESTED_BINDING_PATHS} instances, `beyond`): over a symbol nothing
 * constrains, a proof would rest on less than the model states.
 */
function refuseUnreadInstances(
  model: Model,
  row: Obligation,
  unread: ReadonlySet<string>,
  unheld: ReadonlySet<ElementId>,
  beyond: readonly { path: string; frame: string; usage: ElementId }[] = [],
): void {
  if (row.encodable !== true) return;
  const hit = row.vars.filter((v) =>
    v.instance ? unread.has(v.instance.path) : unheld.size > 0 && unheld.has(model.get(v.featureId)?.ownerId ?? ''),
  );
  if (hit.length > 0) {
    row.encodable = {
      reason: 'unread-definition',
      detail:
        `the relation reads ${hit.map((v) => `\`${v.path}\``).join(', ')} in an instance nested deeper than this tool ` +
        `reads the relations of (more than ${MAX_INSTANCE_RELATIONS}), so what the model states of it is not carried`,
    };
    row.status = statusOf(row.encodable);
    return;
  }
  const lost = row.vars.filter((v) =>
    beyond.some((b) =>
      v.instance
        ? v.instance.path === b.path || v.instance.path.startsWith(`${b.path}::`) || v.instance.path === b.frame
        : model.get(v.featureId)?.ownerId === b.usage,
    ),
  );
  if (lost.length === 0) return;
  row.encodable = {
    reason: 'unread-definition',
    detail:
      `the relation reads ${lost.map((v) => `\`${v.path}\``).join(', ')} in an instance a binding joins that lies more than ` +
      `${MAX_NESTED_BINDING_DEPTH} bindings below the first, deeper than this tool reads the bindings of (or among more than ${MAX_NESTED_BINDING_PATHS} such instances), so what the model states of it is not carried`,
  };
  row.status = statusOf(row.encodable);
}

/* ─────────────────────────── the proof footprint ─────────────────────────── */

/**
 * Is this feature-value axiom the binding of a feature the caller released?
 *
 * HERE RATHER THAN IN AN ENGINE because three readers need it and one of them
 * may not import an engine. It is a question about an {@link Obligation} row and
 * a `--free` set, and nothing about SMT: `bounds` drops the same rows, the SMT
 * engine drops the same rows, and {@link footprintOf} has to drop the same rows
 * or the footprint it reports would name axioms the run did not carry. Two
 * readings of one `--free` is how one command would answer over a design space
 * another one bounded differently.
 */
export function isFreedValueAxiom(row: Obligation, free: ReadonlySet<string>): boolean {
  if (free.has(row.element.qualifiedName)) return true;
  // A binding read in a redefinition's context binds the REDEFINITION: freed with it.
  const bound = row.instance?.featureId ?? row.element.id;
  return row.vars.some((v) => free.has(v.qualifiedName) && v.featureId === bound);
}

/**
 * The largest literal exponent the encoder expands into a product.
 *
 * DUPLICATED FROM `src/semantics/smt/encode.ts` rather than imported, and the
 * two are held equal by the corpus equality test below: importing that module
 * here would put the whole SMT encoder — every script-writing line of it — into
 * the browser bundle through `src/ui/store.ts`, which is the cost §3.3b refuses
 * to pay.
 */
const MAX_SCOPE_EXPONENT = 32;

/** The two sorts a relation's terms carry, or a refusal. */
type TwinSort = 'Real' | 'Bool' | undefined;

/** The comparison operators, which take two numbers and give a proposition. */
const TWIN_COMPARISONS = new Set(['<', '<=', '>', '>=']);

/** The boolean connectives, which take two propositions and give one. */
const TWIN_CONNECTIVES = new Set(['and', 'or', 'xor', 'implies']);

/**
 * The qualified names one row's relation READS, as the encoder would name them.
 *
 * The encoder pushes a symbol for every `ref` that resolves against the row's
 * own variables, under either spelling — the dotted path the body writes
 * (`uav.endurance`) or the qualified name (`UAVSurveillance::AirVehicle::endurance`)
 * — and the qualified name is the symbol. This is that walk with no encoding:
 * no scale map, no SMT term, and therefore nothing that could pull an SMT
 * dependency into a caller that must stay synchronous and browser-safe.
 *
 * `undefined` back means THE ENCODER WOULD HAVE REFUSED THIS ROW, and a refused
 * axiom is carried by the read-closure rather than pruned by it — so the two
 * answers have to agree about WHICH rows are refused as well as about what the
 * rest of them read. Getting that wrong in the pruning direction is how the
 * twin under-reports a footprint: MEASURED, a first draft modelled only four of
 * the encoder's refusal paths (unresolved name, `str`, `null`, a non-finite
 * numeral) and pruned `assert constraint weird { trailer.mass }` — a body that
 * is an arithmetic term and not a proposition — from a closure the encoder
 * carried it in.
 *
 * SO IT TYPE-CHECKS THE BODY, in the encoder's own two sorts. Every refusal
 * `src/semantics/smt/encode.ts` makes is either a fact about the ROW (no body,
 * or the unit gates already refused it), a fact about a VARIABLE (a name no SMT
 * symbol can carry, a boolean carrying a unit scale, a scale factor that is not
 * finite and non-zero) or a SORT CLASH — and all three are readable off an
 * {@link Obligation} row, because `encodeVariables` derives each variable's
 * sort, factor and offset from `sortPerVar`, `siFactor`, `siOffset` and
 * `scaled`, which the row carries. What the twin does NOT do is produce a
 * term, a side condition, a nonlinearity reading or a refusal SENTENCE; it
 * answers one question — refused or reads-these — and the corpus test holds it
 * to the encoder's answer on every model the tree ships.
 */
function readsOf(row: Obligation): Set<string> | undefined {
  // `encodeRow`'s own two pre-checks, in its order: a row with no readable body
  // and a row the unit gates already refused never reach the relation walk.
  if (row.node === null || row.encodable !== true) return undefined;
  const bySpelling = new Map<string, ContractVariable>();
  for (const v of row.vars) {
    if (!bySpelling.has(v.path)) bySpelling.set(v.path, v);
    if (!bySpelling.has(v.qualifiedName)) bySpelling.set(v.qualifiedName, v);
  }
  const reads = new Set<string>();
  const sortOf = (v: ContractVariable): VarSort => row.sortPerVar[v.path] ?? 'Real';
  /** `si = value·factor + offset`, or the identity where the gates granted none. */
  const scaleOf = (v: ContractVariable): { factor: number; offset: number } =>
    row.scaled ? { factor: v.siFactor, offset: v.siOffset } : { factor: 1, offset: 0 };

  const walk = (n: ExprNode): TwinSort => {
    switch (n.kind) {
      // `numeral` refuses anything that is not a rational.
      case 'num':
        return Number.isFinite(n.value) ? 'Real' : undefined;
      case 'bool':
        return 'Bool';
      // Neither a string nor a `null` has a numeric or boolean encoding.
      case 'str':
      case 'null':
        return undefined;
      case 'ref': {
        const v = bySpelling.get(refKey(n));
        // `unresolved-name`: the body names nothing the encoder has a symbol for.
        if (v === undefined) return undefined;
        // The SYMBOL the encoder writes — a name read where the validation
        // surface reads no value for it has one of its own (`v.symbol`).
        const symbol = v.symbol ?? v.qualifiedName;
        // `unparseable`: a qualified name carrying `|` or `\` cannot be quoted
        // as an SMT symbol.
        if (symbol.includes('|') || symbol.includes('\\')) return undefined;
        // A feature typed `Natural`, `Positive` or `UnlimitedNatural` whose gate found no floor to carry (`= 2.5`,
        // a free `UnlimitedNatural`): the encoder refuses the read, and so does this twin. A FLOORED one is read
        // like any `Int` — the `type:` axiom is not a symbol, so it changes nothing here (E1).
        if (v.restricted !== undefined && v.floor === undefined) return undefined;
        reads.add(symbol);
        const { factor, offset } = scaleOf(v);
        if (sortOf(v) === 'Bool') {
          // A boolean carrying a unit scale is not a reading this lane has.
          return factor !== 1 || offset !== 0 ? undefined : 'Bool';
        }
        // `unscalable`: a zero or non-finite factor would erase the variable
        // from the relation rather than scale it.
        if (!Number.isFinite(factor) || !Number.isFinite(offset) || factor === 0) return undefined;
        return 'Real';
      }
      case 'unary': {
        const operand = walk(n.operand);
        if (operand === undefined) return undefined;
        if (n.op === 'not') return operand === 'Bool' ? 'Bool' : undefined;
        return operand === 'Real' ? 'Real' : undefined;
      }
      case 'binary': {
        const op = n.op;
        // `%` and a non-literal or oversized exponent are refused BEFORE their
        // operands are walked, exactly as the encoder refuses them.
        if (op === '%') return undefined;
        if (op === '^') {
          const k = literalExponent(n.right);
          if (k === undefined || !Number.isInteger(k) || Math.abs(k) > MAX_SCOPE_EXPONENT) {
            return undefined;
          }
          return walk(n.left) === 'Real' ? 'Real' : undefined;
        }
        const left = walk(n.left);
        if (left === undefined) return undefined;
        const right = walk(n.right);
        if (right === undefined) return undefined;
        if (op === '+' || op === '-' || op === '*') {
          return left === 'Real' && right === 'Real' ? 'Real' : undefined;
        }
        if (op === '/') {
          if (left !== 'Real' || right !== 'Real') return undefined;
          // SMT-LIB leaves `x / 0` unspecified rather than undefined, so a
          // literal-zero divisor is refused rather than guarded.
          if (n.right.kind === 'num' && n.right.value === 0) return undefined;
          return 'Real';
        }
        if (TWIN_COMPARISONS.has(op)) {
          return left === 'Real' && right === 'Real' ? 'Bool' : undefined;
        }
        if (op === '==' || op === '=' || op === '!=') return left === right ? 'Bool' : undefined;
        if (TWIN_CONNECTIVES.has(op)) {
          return left === 'Bool' && right === 'Bool' ? 'Bool' : undefined;
        }
        return undefined;
      }
      case 'if': {
        const cond = walk(n.cond);
        if (cond !== 'Bool') return undefined;
        const then = walk(n.then);
        if (then === undefined) return undefined;
        const other = walk(n.else);
        if (other === undefined || other !== then) return undefined;
        return then;
      }
    }
  };

  // `encodeRelation`'s last gate: a body that encodes to an arithmetic term is
  // not a proposition, and there is nothing for a solver to decide about it.
  return walk(row.node) === 'Bool' ? reads : undefined;
}

/**
 * The axiom rows one obligation's proof can actually reach: its FOOTPRINT.
 *
 * THE MODEL-LEVEL TWIN of the SMT engine's own `relevantAxioms`. It is a
 * RE-IMPLEMENTATION and not a shared function — it has to model the encoder's
 * refusal discipline as well as its symbol walk, since a refused axiom is
 * carried by the closure rather than pruned by it — so the two are held equal
 * by a TEST rather than by construction: `test/campaign/verification.test.ts`
 * runs them against each other over every model the tree ships and requires set
 * equality, and the corpus carries a model whose axiom the encoder refuses on a
 * sort it cannot encode (`test/fixtures/verification/models/footprint-non-proposition.sysml`)
 * so the refusal half of the agreement is not taken on trust. Two things make
 * the twin necessary rather than redundant. `relevantAxioms` is typed over SMT-ENCODED rows, whose
 * type and constructor are both private to the engine, so a caller outside it
 * has nothing it could pass. And the callers that need this answer — the
 * staleness rule above all — run inside `ValidationRule.run`, which is
 * synchronous and reachable from the browser bundle through `src/ui/store.ts`;
 * routing them through the encoder would run half the verify pipeline on every
 * `npm run check` of any file carrying an evidence record, and would put the
 * SMT encoder in the bundle.
 *
 * WHAT THE CLOSURE IS. The symbols the goal reads, and the symbols its premises
 * read, and then every axiom that reads any symbol reached, transitively, until
 * nothing more is added. It is the encoder's own argument, unchanged: an axiom
 * sharing no symbol with the reached set factorises out of `A ∧ P ∧ ¬G`, so
 * dropping it changes neither satisfiability nor unsatisfiability.
 *
 * WHY THE PREMISES SEED IT AND ARE NEVER PRUNED: a premise that shares no
 * symbol with the goal can still be unsatisfiable against an axiom, which is
 * the vacuity this lane must not hide.
 *
 * WHAT IT IS NOT. It is not the unsat core — the core is a solver's choice,
 * measured to move with context warmth (`SmtJudgement.core`), and nothing
 * derived from it may be stored. The footprint is computed from the MODEL and
 * is a function of it alone, which is what makes a digest over it reproducible.
 */
export function footprintOf(
  model: Model,
  obligation: Obligation,
  opts: { rows?: readonly Obligation[]; free?: ReadonlySet<string> } = {},
): ReadonlySet<ElementId> {
  const rows = opts.rows ?? obligationsOf(model);
  const free = opts.free ?? new Set<string>();
  const axioms = axiomsOf(rows, free);
  const premises = premisesOf(obligation, rows);
  const reached = new Set<string>(readsOf(obligation) ?? []);
  for (const p of premises) for (const s of readsOf(p) ?? []) reached.add(s);
  const kept = new Set<ElementId>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of axioms) {
      if (kept.has(a.element.id)) continue;
      const reads = readsOf(a);
      // A refused axiom has no symbols to connect through; it is carried anyway,
      // so the "a refutation needs the whole context" rule can still see it.
      if (reads !== undefined && ![...reads].some((r) => reached.has(r))) continue;
      kept.add(a.element.id);
      for (const r of reads ?? []) reached.add(r);
      grew = true;
    }
  }
  return kept;
}

/** The premise rows filed under the same requirement as this obligation. */
export function premisesOf(
  obligation: Obligation,
  rows: readonly Obligation[],
): Obligation[] {
  if (obligation.requirement === null) return [];
  const id = obligation.requirement.id;
  return rows.filter((r) => r.role === 'premise' && r.requirement?.id === id);
}

/** The axiom rows a run encodes — STEP 0's inputs, in the worklist's own order. */
export function axiomsOf(
  rows: readonly Obligation[],
  free: ReadonlySet<string> = new Set<string>(),
): Obligation[] {
  return rows.filter(
    (r) => r.role === 'axiom' && !(r.source === 'feature-value' && isFreedValueAxiom(r, free)),
  );
}

/* ──────────────── what a relation nothing asserted can still reach ──────────────── */

/**
 * What one relation nothing asserted would have read — the question every guard
 * on the SAT side of this lane asks of it: can it change THIS answer?
 *
 * ONE ENTRY POINT, because four commands ask the question and each used to
 * answer it its own way. A dropped relation can exclude a satisfying point, a
 * counterexample, a design point at a bound or a step-(0) witness, so every
 * one of `verify` (a refutation, and the "assumptions satisfiable" a proof
 * stands on), `consistency` (the word `consistent`), `bounds` (a bound) and
 * `refine` (a refutation over γ) stands down where a refusal REACHES what it
 * answered over — and a reach taken four ways is four chances to under-read
 * it. MEASURED, each way it went wrong: compared by symbol only, a row over a
 * value this tool does not read here (`unread-definition`) is read by a
 * symbol of its own that no asserted relation shares, and `p.e <= 1.0` over
 * P's `e == x * 2.0` (6) left the maximum of `x` at 100 "exactly"; and taken
 * over one refused clause of a requirement `bounds` withheld WHOLE, `p.x <=
 * 5.0` beside a refused `p.z % 2.0 == 0.0` read "unbounded above", exit 0.
 *
 * So a refusal is compared by FEATURE and by SYMBOL, and a refusal whose reach
 * is UNKNOWN — a body that reads nothing this tool could name — reaches
 * everything, because the conservative reading of unknown is that it might
 * matter. A feature VALUE's reach is never unknown: it is at least its own
 * feature ({@link reachOfRow}).
 */
export interface RefusalReach {
  /** The features it reads, by element id — the real ones, never only a symbol. */
  features: readonly ElementId[];
  /** The symbols it would have been read by: each feature's qualified name and its own symbol. */
  symbols: readonly string[];
  /**
   * Features its answer depends on that it does not name — the inputs of a
   * value read where its definition is not written ({@link
   * Obligation.unreadDeps}, which the name-resolution pass feeds here, never
   * through a second reach of its own).
   */
  extraDeps?: readonly ElementId[];
  /** It may read any feature ({@link Obligation.readsAnything}). */
  anything?: boolean;
}

/** May what is refused be about any feature: is that said of it, or nothing at all? */
export const reachesAnything = (reach: RefusalReach): boolean => reach.anything === true || (reach.features.length === 0 && reach.symbols.length === 0 && (reach.extraDeps ?? []).length === 0);

/** What an answer stood on: the features and the symbols its ASSERTED relations read. */
export interface ReachedSet {
  features: ReadonlySet<ElementId>;
  symbols: ReadonlySet<string>;
}

/** Does this refusal reach what the answer stood on? Unknown reach always does. */
export function refusalReaches(reach: RefusalReach, reached: ReachedSet): boolean {
  const deps = reach.extraDeps ?? [];
  if (reachesAnything(reach)) return true;
  return (
    reach.features.some((f) => reached.features.has(f)) ||
    deps.some((f) => reached.features.has(f)) ||
    reach.symbols.some((s) => reached.symbols.has(s))
  );
}

/**
 * Is `said`, what another name says of one thing, no matter for `goal`? What is asked of a type is not about the one thing of it, whose numbers
 * have their own names; it is asked at that one too.
 */
export function isOfOneThing(said: Obligation, goal: Obligation, read: ReadonlySet<string>): boolean {
  return said.onlyNamed === true && goal.instance === undefined && !said.vars.some((v) => read.has(v.symbol ?? v.qualifiedName));
}

/**
 * The reach of a relation whose body reads `vars`: every feature by id, by its
 * qualified name, and by the symbol of its own it is read by where it has one.
 */
export function reachOf(vars: readonly ContractVariable[], symbols: Iterable<string> = []): RefusalReach {
  const out = new Set<string>(symbols);
  for (const v of vars) {
    out.add(v.qualifiedName);
    if (v.symbol !== undefined) out.add(v.symbol);
  }
  return { features: vars.map((v) => v.featureId), symbols: [...out] };
}

/**
 * The reach of one refused row of the worklist — {@link reachOf} its variables
 * — and, for a FEATURE VALUE, always its own feature beside them (an
 * instance's value: the symbol that instance reads it by).
 *
 * `f == E` refused can exclude no point of a question that does not read `f`
 * while no other relation does: `f` is free to equal `E`, whatever `E` reads
 * (where one does, the row says what `E` reads: {@link tellWhatIsUnread}). So its reach is not unknown
 * even where its body reads nothing this tool can name — `attribute mode :
 * Mode = Mode::cruise;` or `xs = (1.0, 2.0)` is refused `unparseable`, and
 * read as reaching everything it took every proof of the file and every
 * `consistency --with-values` set down with it, over a feature none of them
 * read.
 */
export function reachOfRow(
  row: Pick<Obligation, 'vars' | 'source' | 'element' | 'instance' | 'unreadDeps' | 'readsAnything'>,
  symbols: Iterable<string> = [],
): RefusalReach {
  // The inputs its unread values depend on, where it reads them
  // ({@link Obligation.unreadDeps}): the symbol it reads such a value by
  // meets nothing, and the features it is computed from are what it reaches.
  const deps = row.unreadDeps ?? [];
  const reach = { ...reachOf(row.vars, symbols), ...(deps.length > 0 ? { extraDeps: deps } : {}), ...(row.readsAnything === true ? { anything: true } : {}) };
  if (row.source !== 'feature-value') return reach;
  // The value an INSTANCE's feature has is that instance's: it reaches what
  // reads it by the instance's symbol, never every instance of the feature —
  // P's `total` refused for one `p` took the proof of another instance's down.
  const symbol = row.instance?.path !== undefined ? row.instance.symbol : undefined;
  if (symbol !== undefined) return { ...reach, symbols: [...new Set([...reach.symbols, symbol])] };
  // A value read in a context, or for an instance ({@link Obligation.instance}),
  // is the value of the feature it binds there; its row's id names no element.
  const own = row.instance?.featureId ?? row.element.id;
  return {
    ...reach,
    features: [...new Set([...reach.features, own])],
    symbols: [...new Set([...reach.symbols, ...(row.element.id === own ? [row.element.qualifiedName] : [])])],
  };
}

/** What relations read, for {@link reachWhereAsked}: the symbols, and the features with all these redefine. */
export interface Reads {
  symbols: ReadonlySet<string>;
  features: ReadonlySet<ElementId>;
}

/** What the `asserted` relations read, and what the `refused` ones may read beside the values they give. */
export function whatIsRead(model: Model, asserted: Iterable<Obligation>, refused: Iterable<Obligation> = []): Reads {
  const symbols = new Set<string>();
  const features = new Set<ElementId>();
  for (const r of asserted) for (const v of r.vars) {
    symbols.add(v.symbol ?? v.qualifiedName);
    features.add(v.featureId);
  }
  const maybe = new Set<ElementId>();
  for (const r of refused) for (const id of [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? [])]) if (id !== featureOfValue(r)) maybe.add(id);
  // One that is refused reads a feature by no symbol, so it may be that of any instance.
  for (const id of maybe) for (const g of redefinedLine(model, id)) symbols.add(g);
  for (const id of [...features, ...maybe]) for (const g of redefinedLine(model, id)) features.add(g);
  return { symbols, features };
}

/**
 * The `reach` of a refused row in one question, whose relations read `reads`: a value `x == E` limits nothing E reads where none of them
 * reads x, or the x of that instance. The goal beside this one and a requirement that is not asked read other things.
 */
export function reachWhereAsked(model: Model, row: Obligation, reach: RefusalReach, reads: readonly Reads[]): RefusalReach {
  const x = featureOfValue(row);
  if (x === undefined || row.valueIsLimited === true || (reach.anything !== true && (reach.extraDeps ?? []).length === 0)) return reach;
  return isValueRead(model, row, reads) ? reach : { features: reach.features, symbols: reach.symbols };
}

/** Do these relations read the value `row` states, that of its instance where it is one's? One that nothing reads rules nothing out. */
export function isValueRead(model: Model, row: Obligation, reads: readonly Reads[]): boolean {
  const symbol = row.instance?.path !== undefined ? row.instance.symbol : undefined;
  const line = redefinedLine(model, featureOfValue(row)!);
  return reads.some((r) => (symbol !== undefined && r.symbols.has(symbol)) || line.some((id) => (symbol === undefined ? r.features : r.symbols).has(id)));
}

/**
 * What a set of asserted relations reads, as {@link refusalReaches} compares
 * it: every variable's feature, qualified name and symbol, and whatever
 * symbols the caller's encoding read beside them.
 */
export function reachedBy(
  relations: Iterable<{ vars: readonly ContractVariable[]; symbols?: Iterable<string> }>,
): ReachedSet {
  const features = new Set<ElementId>();
  const symbols = new Set<string>();
  for (const r of relations) {
    for (const v of r.vars) {
      features.add(v.featureId);
      symbols.add(v.qualifiedName);
      if (v.symbol !== undefined) symbols.add(v.symbol);
    }
    for (const s of r.symbols ?? []) symbols.add(s);
  }
  return { features, symbols };
}
