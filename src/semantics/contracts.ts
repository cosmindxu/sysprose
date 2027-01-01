/**
 * The contract inventory: what each requirement ASSUMES and GUARANTEES, on
 * which subject, honoured by which part.
 *
 * The charter of this module, in one line: **report structure, never truth.**
 * Nothing here evaluates a relation, and nothing here may say satisfied,
 * proved or consistent. A contract is a reading of what the author wrote — the
 * `assume` and `require` clauses of a requirement, the `objective` of a case,
 * and the four traceability orientations that say who honours it — plus the
 * one judgement this layer IS allowed to make: whether an engine standing
 * behind the unit gates could encode each relation, and in which fragment.
 *
 * WHY THE FRAGMENT IS COMPUTED HERE AND NOT IN THE ENCODER. `fragment` is
 * `qf-lra` only when every relation is linear AFTER literal substitution, and
 * literal substitution is a property of the MODEL (which feature values are
 * numbers) rather than of the solver. Freeing a feature that appears as a
 * divisor or inside a product promotes the obligation to `qf-nra`, which is why
 * the endurance obligation of `examples/uav-isr.sysml` is linear as the model
 * stands (`battery.capacity * usableEnergyFraction / cruisePower` is a product
 * of three literals) and nonlinear the moment `cruisePower` is released. A
 * command that reports the fragment before any solver exists is how a reader
 * learns that before waiting for one.
 *
 * WHY IT CALLS THE RELATION LAYER RATHER THAN RE-READING BODIES. Encodability
 * is the same gate the numeric surface applies, because it calls the same
 * functions: {@link parseRelationBody}, {@link relationScope},
 * {@link relationVarsOf}, {@link relationRefused}, {@link scaleOfRelation},
 * {@link storageScaleOf} and {@link substituteLiterals}, all lifted into
 * `./relations` for exactly this reason — and {@link readRefusalOf}, the
 * refusals of what a relation reads that the validation surface makes, which
 * the numeric surface asks too. A second reader with its own idea of when a
 * relation is refused would let two engines answer one model differently —
 * the failure the units work closed earlier this year.
 *
 * WHAT IT ADDS ON TOP OF THOSE GATES, and why the addition is a REFUSAL rather
 * than a silence: a collection-valued feature, a remainder and a variable
 * exponent are relations the numeric surface can still evaluate at a point but
 * that no quantifier-free encoding admits. They are listed with their reason,
 * never dropped — a relation that disappears from a worklist reads as one that
 * holds.
 *
 * Pure and deterministic: nothing here reads or writes anything but its
 * arguments.
 */

import { DIMENSIONLESS, dimEqual } from './units';
import {
  REQUIREMENT_KINDS,
  drain,
  isTypingSpecialization,
  type ElementId,
  type ElementRecord,
  type Model,
  type Steps,
} from '@core/index';
import { isBindingEdge } from './connectors';
import { unreadCall } from './calculation-calls';
import { readRefusalOf, unreadDependenciesOf, unreadValuesOf, withheldNamesCause, type ReadRefusal } from './evaluate-model';
import {
  defaultGivesWay,
  givenWayThroughHead,
  givenWayUnvalued,
  unfixedDefaultsDifferAt,
  isAsserted,
  sharedDefinitions,
  shadowedNamesOf,
  shadowedSentence,
} from './defining-equation';
import { constructText, evaluate, inUnitSentence, literalExponent, mapExpr, refText, type ExprNode } from './expr';
import { resolveFullName } from './bind';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure, subjectTypeOf } from './inheritance';
import { clauseRoleOf } from './requirement-clauses';
import { linksToRequirement } from './requirement-links';
import {
  parseRelationBody,
  relationRefused,
  relationScope,
  relationVarsOf,
  scaleOfRelation,
  storageScaleOf,
  substituteLiterals,
  withValueUnit,
  type LoweredLiteral,
  type MarkerDimensions,
  type ScaleMap,
  lowerQualifiedLiterals,
} from './relations';
import { getRequirementAttr, requirementShortId, requirementStatement } from './requirements';
import { keywordsOnRecord } from './keywords';
import { isNonNormativeStatement } from './statement-kind';
import { dimensionalFacets, expressionValueUnitOf, valueUnitRefusal, type DerivationMemo } from './units-eval';

/* ────────────────────────── who owns a contract ──────────────────────────── */

/** The requirement metaclasses a contract can be read off. */
const REQUIREMENT_SET = new Set<string>(REQUIREMENT_KINDS);

/**
 * The case metaclasses whose `objective` clause is a contract on a behaviour.
 *
 * `Cases.sysml` gives every case an `objective obj : RequirementCheck[1]`, so
 * an objective carrying `assume` / `require` children is the standard's own
 * home for a behaviour's precondition and postcondition — which is why this
 * plan ships no `#precondition` keyword for something the specification already
 * names three ways.
 */
const CASE_KINDS = new Set([
  'CaseDefinition',
  'CaseUsage',
  'UseCaseDefinition',
  'UseCaseUsage',
  'VerificationCaseDefinition',
  'VerificationCaseUsage',
]);

/** The case metaclasses whose subject is BOUND rather than defaulted. */
const VERIFICATION_CASE_KINDS = new Set([
  'VerificationCaseDefinition',
  'VerificationCaseUsage',
]);

/**
 * Is `el` the user's own content?
 *
 * This is `isUserElement` of `src/api/analytics.ts`, spelled again because the
 * API layer imports the semantics layer and importing it back would close a
 * cycle through `src/semantics/index.ts`. A copied predicate is a predicate
 * that drifts, so `test/unit/api.verification.test.ts` compares the two element
 * by element over both shipped examples; if they ever disagree that case goes
 * red rather than one report quietly counting a different model than the rest.
 *
 * The stronger filter matters here: `constraintReport` drops library rows only,
 * while a contract inventory that kept re-derived usage-scoped copies would
 * report a requirement the reader cannot open in their own file.
 */
export const isUserModelElement = (model: Model, el: ElementRecord): boolean =>
  el.attrs.implicit !== true &&
  el.attrs.isLibrary !== true &&
  !(el.ownerId != null && model.get(el.ownerId)?.attrs.implicit === true);

/* ──────────────────────────────── shapes ─────────────────────────────────── */

/**
 * A compact reference to an element, structurally the `ElementRef` of
 * `src/api/analytics.ts` so a consumer can join a contract to any other report.
 */
export interface ContractRef {
  id: string;
  eClass: string;
  declaredName?: string;
  qualifiedName: string;
}

/**
 * The quantifier-free fragment a set of relations lives in.
 *
 * `temporal` is declared and never produced here: the temporal reader is
 * `property-draft`'s (§3.3) and the bounded behaviour engine's, and a clause
 * carrying a timing field cannot be written in a constraint body today. It is
 * named so the vocabulary is one vocabulary rather than two.
 */
export type Fragment = 'qf-lra' | 'qf-nra' | 'temporal' | 'unsupported';

/**
 * Why a relation cannot be handed to an engine, in a word an agent can branch
 * on. `no-formal-clause` is the one that is not about a body at all: it is a
 * requirement that has none, which is the commonest row a real requirement set
 * produces and the one `obligations --missing` exists to count.
 * `unread-binding` is a LIMIT OF THIS TOOL, not a defect in the relation: the
 * relation may read a value a binding or a value equates two parts, ports,
 * items or structured attributes over, which this tool does not read through
 * — or one a reference redefined over another's `=` value names, a
 * satisfaction or a requirement usage's subject value a definition writes
 * through a reference or an equated part, or
 * a `default` an asserted equation gives a value this tool does not read
 * (through a binding's end or a reference: `EnclosingAsserts.unreadAsserts`)
 * (`equatedPartsRefusal` of ./defining-equation). The model gives it a value,
 * so it is undecided, never forgiven.
 */
export type RefusalReason =
  | 'no-formal-clause'
  | 'unparseable'
  | 'unresolved-name'
  | 'unit-unresolved'
  | 'dimension-clash'
  | 'offset-arithmetic'
  | 'derived-bare-literal'
  | 'refused-derivation'
  | 'unread-definition'
  | 'unread-binding'
  | 'unscalable'
  | 'collection-valued'
  | 'unsupported-operator'
  | 'non-numeric-operand';

/** A refusal: the branchable reason, and the sentence a person reads. */
export interface Refusal {
  reason: RefusalReason;
  detail: string;
}

/** What an encodability question answers: yes, or no with a reason. */
export type Encodable = true | Refusal;

/** The sort a variable is encoded in. */
export type VarSort = 'Real' | 'Int' | 'Bool';

/**
 * How a variable enters the contract.
 *
 * `derived` wins over a direction because it says the model COMPUTES the value,
 * which is what an engine needs to know first; `input` / `output` come from the
 * port direction the specification puts on the feature or on the port it is
 * reached through. An `inout` end reads as an `input`: it can be written from
 * outside the subject, so the subject does not control it, and what a contract
 * needs to know about a variable is exactly that.
 */
export type VariableRole = 'input' | 'output' | 'parameter' | 'derived';

/** One feature a contract's relations read. */
export interface ContractVariable {
  /** The dotted path as the relation body writes it (`uav.endurance`). */
  path: string;
  featureId: string;
  qualifiedName: string;
  role: VariableRole;
  /** The declared unit, or `null` for a plain number or an SI-by-convention kind. */
  unit: string | null;
  /** The factor taking the stored magnitude into SI (`si = value·factor + offset`). */
  siFactor: number;
  /** The origin offset of the stored scale — non-zero only on °C / °F. */
  siOffset: number;
  /**
   * The type NAME that puts this feature's domain below what its sort encodes — `Natural`, `Positive` or
   * `UnlimitedNatural` ({@link restrictedDomainOf}). Usually that sort is `Int`, but the name alone does not make
   * it so: a user-defined or shadowing `Positive` is `Real`, and a `Natural` whose stated value is a boolean is
   * `Bool`. Such a feature carries `restricted` with no {@link floor}, and the encoder refuses it. Absent for
   * every other feature. Kept even where a floor is carried, because the other readers of it — the proof scope's
   * digest and K3's bound sentence — are about the TYPE, not about what this lane reads.
   */
  restricted?: string;
  /**
   * The floor the SMT lane carries as a `type:` axiom for a {@link restricted} feature: 0 for `Natural` (and
   * for `UnlimitedNatural`, whose 0 exists only where an integral literal pins it) and 1 for `Positive`
   * ({@link carriedFloorOf}). Absent where the lane still refuses the read — the symbol is not declared `Int`
   * here, no type gives it a floor, or the feature states a value that is not a whole number, so the floor and
   * that value cannot both hold.
   */
  floor?: 0 | 1;
  /**
   * The symbol an engine reads this path by, when it is NOT the feature's own
   * nor an instance's ({@link instance}): a name the validation surface reads
   * no value for in this relation's context (`unreadValuesOf` in
   * ./evaluate-model — two inherited values colliding under it, a chain into
   * a calculation with a parameter). Read here, it stands for a value nothing
   * in the model states, so it is a symbol of its own. It is shared by the relations of one context,
   * so nothing may PIN it: an axiom that reads one is refused (`unreadAxiom`
   * in ./obligations), a proof whose assumption reads one is not claimed, and
   * the commands that assert relations as facts refuse every row that reads
   * one (`unreadRowRefusal`). Absent everywhere else.
   */
  symbol?: string;
  /**
   * Set where the path reads its feature through an INSTANCE of its own — a
   * usage of the feature's owner, `g1` and `g2` of `part def G` — whose value
   * may differ from the feature's elsewhere: `qualifiedName` is then that
   * instance's symbol (`R::g1::g`), not the feature's own (`R::G::g`), and
   * `path` names the instance (`R::g1`), `reader` the context the walk read
   * the feature in. One symbol for every instance made `g1.g == g2.g`
   * PROVED. The relations the instance holds — the feature's value read
   * there, every assert and binding of its types, and of the types of every
   * instance that encloses it (`enclosing`, outermost first: `R::s` read in
   * `s` for `s.q.load`) — are filed for it beside the row
   * (`instanceRelationRows` of ./obligations). Absent where the feature's own
   * qualified name is the symbol: read where it is declared, or a value the
   * same in every instance.
   */
  instance?: { path: string; reader: ElementId; enclosing: ReadonlyArray<{ instance: string; reader: ElementId }> };
}

/** One `assume` or `require` clause, read but never judged. */
export interface ContractClause {
  id: string;
  qualifiedName: string;
  declaredName?: string;
  role: 'assume' | 'require';
  /** Where the author wrote it: on the requirement, or inside a case objective. */
  via: 'requirement' | 'objective';
  /**
   * Whether THIS element wrote the clause, or a general type it specialises did.
   *
   * The same word {@link ContractSubject.origin} already uses, for the same
   * reason: a reader shown two clauses having written one has to be able to see
   * which of them this element promised. An `inherited` clause is disclosed and
   * never filed — it reaches the worklist once, on the element whose body holds
   * it, and {@link Contract.inheritedClauses} is the list it is disclosed from.
   */
  origin: 'declared' | 'inherited';
  /**
   * The element whose body holds this clause, when it is not the contract's own.
   *
   * Present exactly when `origin === 'inherited'`, and carried per CLAUSE
   * rather than only per contract because a chain of three states two
   * different facts: `C :> B :> A` inherits A's assumption and B's guarantee,
   * and a reader told both came from "B, A" has been given a sentence that is
   * false of each of them. {@link Contract.clausesInheritedFrom} remains the
   * distinct set over the whole row; this is the attribution of one line.
   */
  inheritedFrom?: ContractRef;
  /** The body as written, before any lowering. */
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  /** The body with every `[unit]` literal lowered to SI, or `null` when unreadable. */
  node: ExprNode | null;
  variables: ContractVariable[];
  sortPerVar: Record<string, VarSort>;
  encodable: Encodable;
  nonlinear: boolean;
  fragment: Fragment;
}

/**
 * The subject a contract is about.
 *
 * `origin` is not decoration. A case with no subject of its own takes
 * `Case::result` by DEFAULT (`subject subj default Case::result;`), which an
 * author may override; a verification case takes `VerificationCase::subj` by
 * BINDING (`subject subj = VerificationCase::subj;`), which is an axiom rather
 * than a default. §3.2's own role map turns on that difference, so a reader who
 * is shown only a name cannot tell which of the two they have.
 */
export interface ContractSubject {
  name: string;
  typeRef: string | null;
  /**
   * The id of the element `typeRef` resolves to, when it resolves to one.
   *
   * It is what makes "N contract(s) on M subject(s)" countable. Two packages
   * may each declare a `part def Sys` and a `subject u : Sys`, and a census
   * keyed on the two display strings reports one subject where the model has
   * two — the headline then under-states the population it is about.
   */
  typeId: string | null;
  origin: 'declared' | 'inherited' | 'case-default' | 'case-bound';
}

/** One requirement (or case objective) read as a contract. */
export interface Contract {
  id: string;
  qualifiedName: string;
  /** The `<R-UAV-001>` short name, or `''`. */
  shortId: string;
  eClass: string;
  declaredName?: string;
  subject: ContractSubject | null;
  assumptions: ContractClause[];
  guarantees: ContractClause[];
  satisfiedBy: ContractRef[];
  derivedFrom: ContractRef[];
  refinedBy: ContractRef[];
  verifiedBy: ContractRef[];
  /**
   * The variables the clauses this element DECLARED read — never the ones an
   * inherited clause reads.
   *
   * Scoped that way deliberately, and the scope is named here because the row
   * displays both kinds of clause: this list feeds the encoder's input and the
   * bounds surface, so widening it to an inherited clause's variables would
   * put names into a verdict's input that the element never wrote. Every
   * renderer therefore has to say `declared` when it prints it, or a reader
   * takes a shorter list for the row's whole reading.
   */
  variables: ContractVariable[];
  /**
   * The weakest fragment that admits every clause this element DECLARED.
   *
   * Same scope as {@link Contract.variables}, and for the same reason — an
   * inherited clause is disclosed, not encoded, so it neither widens nor
   * narrows what this element's own worklist rows land in.
   */
  fragment: Fragment;
  /**
   * Every relation a gate refused, among the ones this element DECLARED: the
   * branchable `reason` an agent switches on, and the `detail` sentence a
   * person reads. Both, and under the same key names
   * {@link ContractClause.encodable} uses — one payload that spelled `reason`
   * two different ways would make the word mean two things.
   *
   * Scoped like {@link Contract.variables}: an inherited clause a gate refused
   * is listed with its refusal on the general type's own row, where it is
   * filed, and appears here on no other.
   */
  unsupported: Array<{ expression: string; written?: string; reason: RefusalReason; detail: string }>;
  /**
   * The definitions whose `assume` / `require` clauses this element inherits
   * but does not re-file.
   *
   * A `requirement r : MassLimit;` usage is the standard's ordinary way of
   * applying a requirement, and it owns no clause of its own. Its contract is
   * therefore empty — but it is NOT the "prose only, nothing to encode" that an
   * empty clause list otherwise means, and counting it as one would inflate the
   * very figure `obligations --missing` exists to measure. The clauses are
   * filed once, on the definition; this names where a reader will find them.
   */
  clausesInheritedFrom: ContractRef[];
  /**
   * The clauses this element inherits and did not write, read but never filed.
   *
   * Deliberately NOT folded into {@link Contract.assumptions} /
   * {@link Contract.guarantees}, and the reason is the one the worklist is
   * built on: an inherited clause's body lives in the general type, so the
   * general type's own contract files it, and folding it here would file one
   * constraint twice — and would make a guarantee obligation on the child true
   * by the tool's own bookkeeping wherever the child never restated it. What
   * the fold WOULD have bought is disclosure, and disclosure is what this list
   * is: every member carries `origin: 'inherited'`, and
   * {@link Contract.clausesInheritedFrom} names the elements they came from.
   */
  inheritedClauses: ContractClause[];
  /** The `#keyword`s on the declaration, exactly as written. */
  keywords: string[];
}

/**
 * How much clause inheritance a model actually practises.
 *
 * A feature that cannot report on its own usefulness is not finished: this is
 * the number that says whether disclosing an inherited clause answers anything
 * a modeller writes, and whether a check OVER an inherited clause would ever
 * have a subject. It counts what is written and judges none of it.
 *
 * `byEdgeKind` is keyed on the specialization family of the FIRST hop from the
 * contract towards the element that holds the clause — `requirement r : Def;`
 * is a `FeatureTyping`, `requirement def Child :> Parent` a `Subclassification`
 * — because those two shapes mean different things to a reader and a census
 * that added them together could not tell them apart. Both keys are always
 * present, at 0 when nothing inherits that way; a hop of any other family gets
 * a key of its own rather than being dropped into neither.
 */
export interface ClauseInheritanceCensus {
  /** Contracts that inherit at least one clause they did not write. */
  contractsWithInheritedClauses: number;
  /** Those contracts again, counted once per distinct first-hop family. */
  byEdgeKind: Record<string, number>;
  /**
   * Named inherited clauses masked by a nearer feature of the same name.
   *
   * Masking is by redefinition or effective name ({@link effectiveFeatures}), and the shipped
   * `require constraint { … }` idiom builds an ANONYMOUS clause, for which it
   * can never fire. This is the count that says whether redefinition of a
   * clause is expressible in a corpus at all — so it counts only a CLAUSE
   * masking a CLAUSE, and counts one masking once however many descendants can
   * see it. An `attribute massOk` that happens to claim a clause's name hides
   * the clause from every reading of the type, but no promise was redefined by
   * it, and a gate read off this number would have been opened by a shape it
   * could not then check.
   */
  namedClausesMasked: number;
  /**
   * Distinct inherited clauses written with no name, which nothing can redefine.
   *
   * Counted once per CLAUSE and not once per disclosure: a clause two levels
   * up is disclosed on every descendant, and a count that added those together
   * would exceed the number of anonymous clauses the model contains.
   */
  anonymousClausesInherited: number;
}

/* ───────────────────────────── small helpers ─────────────────────────────── */

function ref(model: Model, el: ElementRecord): ContractRef {
  return {
    id: el.id,
    eClass: el.eClass,
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    qualifiedName: model.qualifiedName(el.id),
  };
}

/**
 * The `#keyword`s written on a declaration, verbatim.
 *
 * Through the shared reader of {@link ./keywords} rather than over
 * `attrs.metadata` directly: the inventory and the statement-kind vocabulary
 * have to agree about what a keyword IS, down to a qualified spelling, and two
 * readers of one attribute is how they stop agreeing.
 */
function keywordsOnDeclaration(el: ElementRecord): string[] {
  return keywordsOnRecord(el).map((k) => k.written);
}

/** Does this multiplicity admit more than one value? */
function admitsMany(multiplicity: unknown): boolean {
  if (typeof multiplicity !== 'string') return false;
  const text = multiplicity.trim();
  if (text === '') return false;
  const upper = text.includes('..') ? text.slice(text.indexOf('..') + 2).trim() : text;
  if (upper === '*') return true;
  const n = Number(upper);
  return Number.isFinite(n) && n > 1;
}

/**
 * The sort a feature is encoded in.
 *
 * Boolean and the integer kinds are read off the declared type's own
 * generalization closure; everything else is Real. Real is the CONSERVATIVE
 * answer, not a guess dressed up as one: a relation over the reals admits every
 * model a relation over the integers admits and more, so a proof obtained there
 * still covers the integer readings, while the reverse would not.
 */
export function sortOf(model: Model, id: ElementId): VarSort {
  const el = model.get(id);
  if (!el) return 'Real';
  // One whose value is released stays what the value said it is.
  if (typeof el.attrs.value === 'boolean' || typeof el.attrs.released === 'boolean') return 'Bool';
  const names = typeNamesOf(model, id);
  if (names.has('Boolean')) return 'Bool';
  if (names.has('Integer') || names.has('Natural') || names.has('UnlimitedNatural')) return 'Int';
  return 'Real';
}

/** The names a feature's type goes by: its types', theirs generalizations', and the tail of the declared one. */
function typeNamesOf(model: Model, id: ElementId): Set<string> {
  const names = new Set<string>();
  for (const t of model.typesOf(id)) {
    if (t.declaredName) names.add(t.declaredName);
    for (const g of generalizationsOf(model, t.id)) if (g.declaredName) names.add(g.declaredName);
  }
  const declared = model.get(id)?.attrs.type;
  if (typeof declared === 'string') {
    const tail = declared.includes('::') ? declared.slice(declared.lastIndexOf('::') + 2) : declared;
    names.add(tail);
  }
  return names;
}

/**
 * The type that restricts a feature's domain below what {@link sortOf} encodes, or `undefined`.
 *
 * `Natural`, `Positive` and `UnlimitedNatural` NAME a domain below the integers. Where the sort is `Int` the SMT
 * lane carries the type's floor beside it ({@link carriedFloorOf}); without a floor a bound over such a feature
 * reached below the type's own (`min n = -2` for a `Natural` asserted `n > -3`), and a set was consistent only at
 * a negative Natural.
 */
export function restrictedDomainOf(model: Model, id: ElementId): string | undefined {
  const names = typeNamesOf(model, id);
  return ['Positive', 'Natural', 'UnlimitedNatural'].find((n) => names.has(n));
}

/** The least number the type of the feature `id` has: 0 for a `Natural`, 1 for a `Positive`. */
export function leastOfItsType(model: Model, id: ElementId): number {
  const restricted = restrictedDomainOf(model, id);
  return restricted === undefined ? -Infinity : restricted === 'Positive' ? 1 : 0;
}

/** Is `value` one that the type of the feature `id` has? */
export function isOfItsType(model: Model, id: ElementId, value: number): boolean {
  return value >= leastOfItsType(model, id) && (sortOf(model, id) !== 'Int' || Number.isInteger(value));
}

/**
 * The floor this lane carries for a {@link restrictedDomainOf} feature, or `undefined` where it carries none and
 * the encoder refuses the read.
 *
 * The floors are `Natural` → 0 and `Positive` → 1. Three refusals are kept byte for byte, because a floor beside
 * them would publish a different reading rather than a better one:
 *
 *  - the variable is not DECLARED `Int` here. {@link restrictedDomainOf} matches a type by its NAME, while
 *    {@link sortOf} only answers `Int` for `Natural`/`UnlimitedNatural` directly — a library `Positive` reaches
 *    it through its generalization to `Natural` — so a user-defined, shadowing or unresolved `Positive` is
 *    declared `Real`, and a `Natural` whose stated value is a boolean is declared `Bool`. A floor emitted for
 *    either is a cast over a `Real` or an integer relation over a `Bool`, which z3 refuses outright: the
 *    fail-closed reading is the base refusal, not a script the solver cannot parse;
 *  - a stated value that is not a whole number (`k : Natural = 2.5`) gets NO floor. The rule is BY VALUE, so
 *    `= 5.0 / 2.0` and `= 2.5` are one fact: the integer lane cannot state that value, and a floor beside it
 *    would read the file's own value axiom as a contradiction of the model instead of a value this lane does not
 *    carry;
 *  - `UnlimitedNatural` gets 0 ONLY where an integral literal pins it: its type gives no floor of its own, and
 *    a free one stays refused.
 */
function carriedFloorOf(model: Model, id: ElementId, restricted: string): 0 | 1 | undefined {
  if (sortOf(model, id) !== 'Int') return undefined;
  const el = model.get(id);
  const stated = statedNumber(model, el);
  if (stated !== undefined && !Number.isInteger(stated)) return undefined;
  if (restricted === 'Positive') return 1;
  if (restricted === 'Natural') return 0;
  return hasLiteralValue(model, el) ? 0 : undefined;
}

/**
 * Does this feature's value stand on its own as a literal?
 *
 * The same question `assignmentEquation` asks in `./solver` — "a self-contained
 * literal is a seed, not an equation" — asked here for the opposite purpose:
 * the fragment rule substitutes exactly these before it looks for a product of
 * two variables, so `battery.capacity * usableEnergyFraction / cruisePower`
 * is a constant rather than a nonlinearity.
 */
function hasLiteralValue(model: Model, el: ElementRecord | undefined): boolean {
  if (!el || defaultGivesWay(model, el)) return false;
  const raw = el.attrs.value;
  if (typeof raw === 'number' || typeof raw === 'boolean') return true;
  if (typeof raw !== 'string') return false;
  const text = raw.trim();
  if (text === '') return false;
  const body = parseRelationBody(text);
  if (!body) return false;
  const folded = substituteLiterals(body.node, body.literals);
  return 'value' in evaluate(folded, () => undefined);
}

/**
 * The number a feature's stated value denotes, folded the way the fragment folds a literal, or `undefined` where
 * it states no number.
 *
 * Asked for the "not a whole number" rule and for `UnlimitedNatural`'s literal pin, so a written expression counts
 * as the value it folds to: `= 2 + 1` is the 3 whose floor is carried, and `= 5.0 / 2.0` is the 2.5 that keeps the
 * base refusal.
 */
function statedNumber(model: Model, el: ElementRecord | undefined): number | undefined {
  if (!el) return undefined;
  const raw = el.attrs.value;
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  const body = parseRelationBody(text);
  if (!body) return undefined;
  const folded = substituteLiterals(body.node, body.literals);
  const read = evaluate(folded, () => undefined);
  return 'value' in read && typeof read.value === 'number' ? read.value : undefined;
}

/**
 * The variable role: derived, then the port direction, then a plain parameter.
 *
 * The direction is looked for in two places, and the SECOND is the one that
 * actually answers for the canonical shape. An attribute written inside a
 * `port def` is owned by that DEFINITION, not by any port usage, so an owner
 * walk from the resolved feature reaches a `PortDefinition` and stops: the
 * `out` on `out port powerOut : PowerPort;` is never seen, and every
 * port-borne quantity would read `parameter`. What names the direction is the
 * PATH — `u.powerOut.voltage` says which port this reading of `voltage` came
 * through — so each proper prefix of the path is resolved and asked. The owner
 * walk is kept because it is what answers for a direction written on the
 * feature itself (`in attribute x : Real` on an action def).
 *
 * An `inout` end reads as an `input`: it can be written from outside the
 * subject, so the subject does not control it.
 */
function variableRole(
  model: Model,
  id: ElementId,
  path: string,
  nameToId: Map<string, ElementId>,
): VariableRole {
  const el = model.get(id);
  if (!el) return 'parameter';
  const raw = el.attrs.value;
  if (typeof raw === 'string' && raw.trim() !== '' && !hasLiteralValue(model, el) && !defaultGivesWay(model, el)) {
    return 'derived';
  }
  for (let cur: ElementRecord | undefined = el; cur; cur = cur.ownerId != null ? model.get(cur.ownerId) : undefined) {
    const role = directionRole(cur.attrs.direction);
    if (role) return role;
    // Only the feature and the port it hangs on carry a direction; walking
    // further up would credit a part's own direction to every attribute in it.
    if (cur.eClass !== 'AttributeUsage' && cur.eClass !== 'ReferenceUsage') break;
  }
  // Nearest prefix first: `u.a.b.c` asks `u.a.b` before `u.a`, so the port the
  // value is read through wins over the part that owns the port.
  const segments = path.split('.');
  for (let i = segments.length - 1; i > 0; i--) {
    const owner = nameToId.get(segments.slice(0, i).join('.'));
    if (owner === undefined) continue;
    const role = directionRole(model.get(owner)?.attrs.direction);
    if (role) return role;
  }
  return 'parameter';
}

/** `in` / `inout` / `out` read as a variable role, or nothing. */
function directionRole(direction: unknown): VariableRole | undefined {
  if (direction === 'out') return 'output';
  if (direction === 'in' || direction === 'inout') return 'input';
  return undefined;
}

/* ───────────────────────── reading one relation ──────────────────────────── */

/** One relation body, read through the gates the numeric surface applies. */
export interface RelationReading {
  /** The body as written. */
  expression: string;
  /** The body with `[unit]` literals lowered to SI, or `null` when unreadable. */
  node: ExprNode | null;
  variables: ContractVariable[];
  sortPerVar: Record<string, VarSort>;
  /** The per-variable SI scaling, when the gates granted one. */
  scale: ScaleMap | undefined;
  encodable: Encodable;
  nonlinear: boolean;
  fragment: Fragment;
  /**
   * The paths the relation reads that the validation surface reads no value
   * for here (see {@link ContractVariable.symbol}). They refuse no goal on
   * their own — `flag > 0.0 or p.e <= 1.0` is decided without one — and a
   * verdict that does depend on one is undecided (`unread-definition`, which
   * no flag forgives: the value exists in the model). Absent when there are
   * none.
   */
  unread?: string[];
  /**
   * The features the {@link unread} values depend on, as resolved where the
   * relation is read — the inputs whose change made each one unread
   * (`unreadDependenciesOf` of ./evaluate-model). A command that reaches
   * relations by the features they read (`consistency`, `bounds`) reaches an
   * unread value's row through them: its own symbol meets nothing. Absent
   * when there are no unread names.
   */
  unreadDeps?: ElementId[];
  /**
   * The names the body reads that its own element declares while its owner's
   * scope answers them with another feature (`shadowedNamesOf` of
   * ./defining-equation). Such a relation is refused (`unread-definition`);
   * the names are kept so an engine can tell an assumption read by no surface
   * from one it merely could not encode. Absent when there are none.
   */
  shadowed?: string[];
  /**
   * Set on an ASSERTED bare bound (`x >= 0.0`) over a `default` a binding makes give way and gives no value
   * ({@link givenWayUnvalued}), which is carried on one condition the worklist asks of all its rows at once
   * (`refuseMeetingBounds` of ./obligations): that no pair of asserted bounds on the binding's features meets, since
   * a pair that meets (`L >= 5.0` and `L <= 5.0`) fixes the symbol as `L == 5.0` does, and no assertion gives a
   * default a value. `path` is the name the bound reads, `why` the binding's sentence.
   */
  givenWay?: { path: string; why: string };
}

/** A reading that failed at `refusal`, carrying whatever was learned first. */
function refused(
  expression: string,
  refusal: Refusal,
  node: ExprNode | null = null,
  variables: ContractVariable[] = [],
  sortPerVar: Record<string, VarSort> = {},
): RelationReading {
  return {
    expression,
    node,
    variables,
    sortPerVar,
    scale: undefined,
    encodable: refusal,
    nonlinear: false,
    fragment: 'unsupported',
  };
}

/**
 * Read one relation body: parse it, resolve its names, apply every gate, and
 * report the fragment it lands in.
 *
 * `assignTo` names the feature a FEATURE VALUE belongs to, and it is not a
 * convenience. `assignmentEquation` of {@link ./solver} gates the JOINING
 * equality rather than the value expression alone, because `==` is itself in
 * the dimension-sensitive set and an equality is precisely where a plain `Real`
 * meets a dimensioned value. Gating the right-hand side on its own would let
 * `attribute n : Real = km;` through a gate the numeric surface applies.
 *
 * What the relation READS is asked of an author's body and of a feature value
 * ({@link readRefusalOf}) exactly as the numeric surface asks it: a feature
 * value — and a calculation's value body, which the solver reads as `self =
 * expr` and every surface now reads as the value it states — is asked
 * everything but the refusal of an operand's derivation (the solver keeps
 * solving a value whose derivation is refused, and refuses every relation
 * that reads it).
 *
 * `valueOf` is the feature whose value `raw` is, where the reading is of a
 * feature value — itself, or (read in a context, {@link withInstances}) the
 * feature whose stated value the context reads. Its `[unit]`, where that
 * value is written `(expr) [unit]` (`expressionValueUnitOf` of ./units-eval),
 * sits beside the expression and is part of the value — never a calculation's
 * body. The value is then `expr` IN that unit, joined as `x == expr * 1.0
 * [unit]` ({@link withValueUnit}), as the solver lane joins it; and where no
 * gate refused it but the unit-aware evaluator does not put the unit on a
 * number — at the model's point (`(cap * 2.0) [GiB]` puts a unit on bits) or
 * for some value of an input the model leaves free (`(cap * k) [GiB]`) — so is
 * the axiom refused, with that evaluator's sentence (`refused-derivation`,
 * {@link valueUnitRefusal}). Asked where the value is READ: in `el`'s owner,
 * for a copy or an instance read in a context of its own.
 */
export function readRelation(
  model: Model,
  el: ElementRecord,
  raw: string,
  memo: DerivationMemo,
  assignTo?: string,
  valueOf?: ElementRecord,
  instance?: string,
): RelationReading {
  const cache = READINGS.get(memo);
  if (cache === undefined) return withInstances(model, el, readRelationAsWritten(model, el, raw, memo, assignTo, valueOf), instance);
  const entry = cache.find(el, raw, assignTo, valueOf);
  if (entry.reading !== null && entry.reading !== undefined) {
    // A fresh copy for every caller, as every read made one: `withInstances`
    // writes into the variables, and the rows filed from them are the caller's.
    return withInstances(model, el, structuredClone(entry.reading), instance);
  }
  const reading = readRelationAsWritten(model, el, raw, memo, assignTo, valueOf);
  // A key read once costs its lookup alone (a model whose relations are each
  // read once, as the v9 model's, pays no copy for a cache it never uses):
  // the copy is kept from the SECOND read of the key on, taken before the
  // caller has written into the reading it is handed.
  entry.reading = entry.reading === null ? structuredClone(reading) : null;
  return withInstances(model, el, reading, instance);
}

/** What one read is keyed by ({@link ReadingCache}): the element as passed, the body, `assignTo` and `valueOf`. */
interface ReadingKey {
  eClass: ElementRecord['eClass'];
  declaredName: string | null;
  declaredShortName: string | null;
  attrs: unknown;
  source: unknown;
  target: unknown;
  raw: string;
  assignTo: string | null;
  valueOf: ElementRecord | undefined;
  /** `undefined`: the key has not been read yet; `null`: it has been read once; the reading is kept from the second read. */
  reading?: RelationReading | null;
}

/**
 * The readings {@link readRelation} kept for ONE pass, by the memo of that
 * pass ({@link cacheReadings}). The same relation is read once per instance
 * it holds of — 6131 reads of 37 relations in a model of 4098 instance rows —
 * and a key is kept from its second read on, so a key read once costs its
 * lookup alone. Everything but the instance it is re-rooted for ({@link withInstances})
 * is the same each time.
 *
 * A key is told apart by comparing its fields, not by building a string of them
 * (the v9 model reads 78 relations through it with no hit, and the string cost
 * about 1.5% of a pass): two lookups by the element's id and its owner narrow it
 * to the few reads of one relation in one context.
 */
interface ReadingCache {
  /** The key of this read, made at its first ask: the entry it keeps its reading in. */
  find: (el: ElementRecord, raw: string, assignTo?: string, valueOf?: ElementRecord) => ReadingKey;
}

const READINGS = new WeakMap<DerivationMemo, ReadingCache>();

/**
 * Keep the readings {@link readRelation} makes with `memo` for the rest of
 * the pass that owns it: a reading is kept from the SECOND read of its key on
 * (a key read once keeps nothing; the second read computes again), and the
 * third and later callers of it are each handed a copy. A pass-scoped memo is already the pass's reading of ONE model state —
 * the derivations it holds are — so the cache is exactly as long-lived as the
 * memo, which the pass drops when it returns, and needs no invalidation of
 * its own: the model must not change while the pass runs, as for the
 * derivations beside it.
 *
 * A reading is keyed by everything it is read from: the element as passed —
 * often a copy re-owned in a context, or carrying another feature's id — by
 * each of its fields (its attributes and ends by identity, so a copy of one
 * record and the record itself are one key, and two records never are), the
 * body, `assignTo` and `valueOf` (by identity).
 */
export function cacheReadings(memo: DerivationMemo): void {
  if (READINGS.has(memo)) return;
  READINGS.set(memo, newReadingCache());
}

function newReadingCache(): ReadingCache {
  const byId = new Map<ElementId, Map<ElementId | null | undefined, ReadingKey[]>>();
  return {
    find: (el, raw, assignTo, valueOf) => {
      let owners = byId.get(el.id);
      if (owners === undefined) byId.set(el.id, (owners = new Map()));
      let keys = owners.get(el.ownerId);
      if (keys === undefined) owners.set(el.ownerId, (keys = []));
      const declaredName = el.declaredName ?? null;
      const declaredShortName = el.declaredShortName ?? null;
      const at = assignTo ?? null;
      for (const k of keys) {
        if (
          k.eClass === el.eClass &&
          k.declaredName === declaredName &&
          k.declaredShortName === declaredShortName &&
          k.attrs === el.attrs &&
          k.source === el.source &&
          k.target === el.target &&
          k.raw === raw &&
          k.assignTo === at &&
          k.valueOf === valueOf
        ) {
          return k;
        }
      }
      const key: ReadingKey = {
        eClass: el.eClass,
        declaredName,
        declaredShortName,
        attrs: el.attrs,
        source: el.source,
        target: el.target,
        raw,
        assignTo: at,
        valueOf,
      };
      keys.push(key);
      return key;
    },
  };
}

/**
 * A reading with the symbol of every path read through an instance of its
 * own ({@link ContractVariable.instance}) — `instance` re-roots the reading
 * where `el` is a relation of its owner read for one of the owner's
 * instances (`DefiningEquations.instanceReadings`).
 */
export function withInstances(
  model: Model,
  el: ElementRecord,
  reading: RelationReading,
  instance?: string,
): RelationReading {
  if (reading.variables.length === 0) return reading;
  const readings = sharedDefinitions(model).instanceReadings(
    el,
    reading.variables.map((v) => v.path),
    instance,
  );
  if (readings.size === 0) return reading;
  for (const v of reading.variables) {
    const r = readings.get(v.path);
    if (!r) continue;
    v.qualifiedName = r.symbol;
    v.instance = { path: r.instance, reader: r.reader, enclosing: r.enclosing };
  }
  return reading;
}

/**
 * {@link readBody}, and refused where a text of the element is not read ({@link ./calculation-calls}), in the words that say why:
 * whatever is asked of the rows then knows that this one is missing.
 */
function readRelationAsWritten(
  model: Model,
  el: ElementRecord,
  raw: string,
  memo: DerivationMemo,
  assignTo?: string,
  valueOf?: ElementRecord,
): RelationReading {
  const reading = readBody(model, el, raw, memo, assignTo, valueOf);
  const why = unreadCall(model, el.id);
  return why === undefined ? reading : { ...reading, encodable: { reason: 'unread-definition', detail: why } };
}

function readBody(
  model: Model,
  el: ElementRecord,
  raw: string,
  memo: DerivationMemo,
  assignTo?: string,
  valueOf?: ElementRecord,
): RelationReading {
  // What the RELATION is, which for a feature value is the joining equality and
  // not the right-hand side alone. `endurance = capacity * f / power` states
  // `endurance == capacity * f / power`; an axiom row that printed only the
  // quotient would show something that is not a relation and would never name
  // the feature it defines, while the sibling literal row prints `mtow == 18.5`.
  // One field, one shape — the unit beside an expression value included.
  const valueUnit = valueOf !== undefined ? expressionValueUnitOf(valueOf) : undefined;
  const value = valueUnit !== undefined ? `${raw} [${valueUnit}]` : raw;
  const shown = assignTo !== undefined ? `${assignTo} == ${value}` : raw;
  const parsed = parseRelationBody(raw);
  const body = parsed && valueUnit !== undefined ? withValueUnit(parsed, valueUnit) : parsed;
  if (!body) {
    return refused(shown, {
      reason: 'unparseable',
      detail: `the body \`${raw}\` is not an expression this tool can read`,
    });
  }
  if (body.hadUnit && !body.resolved) {
    return refused(shown, {
      reason: 'unit-unresolved',
      detail:
        'a `[unit]` literal in the body names a unit nothing can convert, sits on an offset scale, or is written on something other than a literal, so the body cannot be read in SI',
    });
  }

  // A qualified name whose feature states an `=` literal is read (PA4, decision 10), as the check's scope reads it, but as
  // that feature and not as its numeral: `--free P::v` releases it here too, and what the axioms say of it is read.
  const qualified = new Map<string, ElementId>();
  const inUnit = namesInUnit(lowerQualifiedLiterals(model, body.node, el.ownerId ?? el.id, qualified));
  const lowered = inUnit.size === 0 ? body.node : mapExpr(body.node, (ref) => (inUnit.has(refText(ref)) ? { ...ref, inUnit: 'bare' } : ref));
  const shadowed = shadowedNamesOf(model, el, pathsOf(lowered).filter((p) => !body.literals.has(p) && !qualified.has(p)));
  const nameToId = relationScope(model, el);
  for (const [name, id] of qualified) nameToId.set(name, id);
  let node = lowered;
  // A binding's equality read in a context (`p.load == L` for q, E9) is an
  // identity, as the binding's own row (`bindAxiom` of ./obligations) reads
  // it, so gate (e) is not asked of it (`derivedBareLiteral` of ./relations),
  // even where one end declares no unit — it refused u-m2's `p.load == L`, a
  // bound copy against a derived mass. The operand and offset refusals still
  // apply, and an operand's own value fault is left to that operand's row.
  const binding = assignTo === undefined && isBindingEdge(el);
  let identity = false;
  if (assignTo !== undefined) {
    nameToId.set(assignTo, el.id);
    node = { kind: 'binary', op: '==', left: { kind: 'ref', path: [assignTo] }, right: lowered };
    // A value that is a BARE REFERENCE states an identity of two physical
    // values rather than asking one, so it converts across an affine map — the
    // same exemption `assignmentEquation` makes for `attribute t3 = t1;`.
    identity = body.node.kind === 'ref' && !body.hadUnit;
  }
  // A calculation's value body is a value, read as a feature's value is.
  // A value that is a number alone (`load == 1`, for a default written `1.0 [g]` and read in an instance) is the amount the
  // feature stores, in the unit it stores it in, as a literal's own row has it: no bare number beside a quantity.
  const number = body.node.kind === 'unary' ? body.node.operand : body.node;
  const isStored = assignTo !== undefined && number.kind === 'num' && !body.hadUnit;
  const readBy = { el, operands: assignTo === undefined, binding: binding || isStored };
  const reading = gateRelation(model, node, nameToId, body.literals, body.hadUnit, memo, identity, shown, readBy);
  // A body that reads a name its own element declares is read by no surface
  // (shadowedNamesOf). Refused whatever the gates said, it keeps the variables
  // its owner-scope reading resolves, so whatever counts what a refused
  // relation reaches counts the features the misreading would have pinned.
  if (shadowed.length > 0) {
    const { unread: _unread, unreadDeps: _deps, ...rest } = reading;
    return {
      ...rest,
      encodable: { reason: 'unread-definition', detail: shadowedSentence(model, el, shadowed) },
      shadowed,
    };
  }
  if (valueOf === undefined || valueUnit === undefined || reading.encodable !== true) return reading;
  // The one refusal the gates cannot see: whether `expr` is a NUMBER to put
  // the unit on — at the model's point and for every value of the inputs it
  // leaves free, since the axiom is read for all of them ({@link valueUnitRefusal}) —
  // and where the value is read in a context of its own (`el`'s owner: a copy,
  // an instance), in THAT context, whose inputs may be other quantities.
  const at = el.ownerId != null && el.ownerId !== valueOf.ownerId ? el.ownerId : undefined;
  const sentence = valueUnitRefusal(model, valueOf.id, memo, assignTo, at);
  return sentence === undefined ? reading : refused(shown, { reason: 'refused-derivation', detail: sentence });
}

/** Why the two sides of a body with a `[unit]` in it have no one system of units: what it calls, or the operands with no unit. */
function unscaledSentence(model: Model, node: ExprNode, varIds: readonly ElementId[], variables: readonly { path: string; featureId: ElementId }[], memo: DerivationMemo): string {
  const call = firstConstruct(node);
  if (call !== undefined) return `the body reads \`${call}\`, which this tool works out no value for, beside a value with a unit`;
  const plain = variables.filter((v) => varIds.includes(v.featureId)).filter((v) => {
    const s = storageScaleOf(model, v.featureId, memo);
    return s !== undefined && dimEqual(s.dimension, DIMENSIONLESS) && s.factor === 1;
  });
  return plain.length > 0
    ? `the body sets a value with a unit beside \`${plain.map((v) => v.path).join('`, `')}\`, for which this tool finds neither a unit nor a kind of quantity`
    : 'the body holds a value with a unit, and this tool finds no one system of units for its two sides';
}

/** The names of `node` that state a value in a unit, and beside which stands a number that says none. */
function namesInUnit(node: ExprNode): ReadonlySet<string> {
  const names = new Set<string>();
  mapExpr(node, (ref) => {
    if (ref.inUnit !== undefined) names.add(refText(ref));
    return ref;
  });
  return names;
}

/** Why names have no variable: declared further out than this tool reads for the relation, each with where, or not found at all. */
function unresolvedSentence(model: Model, el: ElementRecord | undefined, names: readonly string[]): string {
  const found = el === undefined ? [] : names.map((n) => resolveFullName(model, n, el.ownerId, { exclude: el.id }));
  if (found.length > 0 && found.every((f) => f !== undefined && f.attrs.isLibrary !== true)) {
    return `${names.map((n, i) => `\`${n}\` is ${effectiveQualifiedName(model, found[i]!.id)}`).join(', ')}, declared around where the relation is written, and this tool reads only the names of the relation's own scope`;
  }
  return `\`${names.join('`, `')}\` names nothing this tool can resolve in the scope of the relation, so there is no variable to encode`;
}

/** The first part of an expression that is no operator, name or literal (`sum(…)`, `DurationOf(…)`), as it is written. */
function firstConstruct(node: ExprNode): string | undefined {
  switch (node.kind) {
    case 'num':
    case 'ref':
      return undefined;
    case 'unary':
      return firstConstruct(node.operand);
    case 'binary':
      return firstConstruct(node.left) ?? firstConstruct(node.right);
    case 'if':
      return firstConstruct(node.cond) ?? firstConstruct(node.then) ?? firstConstruct(node.else);
    default:
      return constructText(node) || undefined;
  }
}

/**
 * Apply every gate to one already-parsed relation node.
 *
 * Split out from {@link readRelation} because two of this lane's relations are
 * not written as a body at all: a `bind` equality is a synthetic `a == b` over
 * two element ids, and a literal feature value is a synthetic `f == 18.5`. Both
 * must go through the SAME gates as an author's `==`, or the worklist would
 * hold an axiom the numeric surface refuses.
 *
 * The gate ORDER is the numeric surface's, and it matters. The dimensional
 * fault is asked first, because a relation comparing a length with a duration
 * is not a numeric relation at all; the offset fault second, because a °C value
 * may be ORDERED and may not be arithmetic on; the SI scaling last, because a
 * body whose literals are already in SI cannot be judged in raw magnitudes.
 * The two halves are separated by asking {@link relationRefused} twice — once
 * with `identity`, which exempts the offset half — so the reason printed is the
 * gate that actually refused rather than a guess between them. The refusals
 * of what the relation READS ({@link readRefusalOf}: an operand whose
 * derivation the validation surface refuses, gate (e), a feature chain it
 * reads no value through) come next, for the relation `readBy` names, in the
 * numeric surface's order — and not for a binding, a connector or a literal
 * value, which name no relation of an author's to read them by (a binding read
 * in a context, `readBy.binding`, is asked all but gate (e)).
 */
export function gateRelation(
  model: Model,
  node: ExprNode,
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
  hadUnit: boolean,
  memo: DerivationMemo,
  identity: boolean,
  expression: string,
  readBy?: { el: ElementRecord; operands: boolean; binding?: boolean },
): RelationReading {
  const varIds = relationVarsOf(node, nameToId);
  const unread = readBy ? unreadValuesOf(model, readBy.el, pathsOf(node).filter((p) => !markers.has(p)), memo, false) : [];
  const variables = variablesOf(model, node, nameToId, markers, memo);
  const unreadDeps = readBy && unread.length > 0 ? unreadDependenciesOf(model, readBy.el, unread, memo) : [];
  if (unread.length > 0) {
    const context = readBy?.el.ownerId != null ? effectiveQualifiedName(model, readBy.el.ownerId) : '';
    for (const v of variables) {
      if (unread.includes(v.path)) v.symbol = `${context}::${v.path} (not read here)`;
    }
  }
  const sortPerVar: Record<string, VarSort> = {};
  for (const v of variables) sortPerVar[v.path] = sortOf(model, v.featureId);

  // A name nothing resolves is asked FIRST, because a body whose operands are
  // unknown is not a relation at all. `relationVarsOf` silently drops such a
  // path — it collects the ids a name maps to and an unmapped name maps to
  // none — so every gate below would then be satisfied VACUOUSLY and the
  // report would call `u.enduranse >= 45.0` encodable in QF_LRA with an empty
  // variable list, on a body the numeric surface already reports as
  // unevaluable. An encodable relation whose variables nobody can name is the
  // failure direction this lane exists to avoid.
  const unresolved = unresolvedNames(node, nameToId, markers);
  if (unresolved.length > 0) {
    // A name a scope the page withholds leaves unread (a binding whose end is a copy standing on one of several features)
    // is a limit of this tool with the sentence of its cause: the model may decide it, the encoder has no symbol for it.
    const withheld = readBy ? withheldNamesCause(model, readBy.el, unresolved) : undefined;
    if (withheld !== undefined) return refused(expression, { reason: 'unread-binding', detail: withheld }, null, variables, sortPerVar);
    const inUnit = namesInUnit(node);
    const first = unresolved.find((n) => inUnit.has(n));
    return refused(
      expression,
      first !== undefined ? { reason: 'unit-unresolved', detail: inUnitSentence(first) } : { reason: 'unresolved-name', detail: unresolvedSentence(model, readBy?.el, unresolved) },
      null,
      variables,
      sortPerVar,
    );
  }

  // A String is a text value. A string literal in a body is refused at the encoder, so a String feature is refused
  // alike, here: read as an unpinned Real, a satisfied `s == t` reached "witness not confirmed" over a value no
  // solver could choose. A violation at the model's values is still `refuted` through the point evaluation.
  const text = variables.find((v) => typeNamesOf(model, v.featureId).has('String'));
  if (text) {
    return refused(
      expression,
      {
        reason: 'non-numeric-operand',
        detail: `\`${text.path}\` is typed \`String\`, a text value this lane does not encode as a number, so no bound, witness or proof is read over it`,
      },
      null,
      variables,
      sortPerVar,
    );
  }

  // The dimensional half of the gate, asked on its own so the reason is exact.
  if (relationRefused(model, node, varIds, nameToId, markers, memo, true)) {
    return refused(
      expression,
      {
        reason: 'dimension-clash',
        detail:
          'two operands that must share a dimension do not — no conversion relates them, so the comparison cannot be judged',
      },
      null,
      variables,
      sortPerVar,
    );
  }
  if (!identity && relationRefused(model, node, varIds, nameToId, markers, memo, false)) {
    return refused(
      expression,
      {
        reason: 'offset-arithmetic',
        detail:
          'the body does arithmetic on an offset temperature scale (°C/°F), where the origin does not cancel; such a value may be ordered and not added, subtracted or equated',
      },
      null,
      variables,
      sortPerVar,
    );
  }
  const read = readBy
    ? readRefusalOf(model, readBy.el, node, nameToId, markers, memo, {
        operands: readBy.operands,
        identity,
        unread,
        binding: readBy.binding === true,
      })
    : undefined;
  if (read) {
    return refused(expression, { reason: READ_REFUSALS[read.reason], detail: read.detail }, null, variables, sortPerVar);
  }
  // An asserted relation over a `default` a binding made give way and gives no value is no axiom: no assertion
  // gives a default a value (decision 14 amended 2026-10-22), and the check, the literal engine and the numeric
  // surface read none there. Carried, it fixed the symbol, and a goal over it was PROVED on this lane alone. A bare
  // bound is the exception below: it fixes nothing, unless it meets another.
  const givenWay =
    readBy && readBy.binding !== true && isAsserted(readBy.el) && readBy.el.ownerId != null
      ? pathsOf(node)
          .filter((p) => !markers.has(p))
          .map((p) => ({ p, why: givenWayUnvalued(model, readBy.el.ownerId!, p) }))
          .find((x) => x.why !== undefined)
      : undefined;
  // An asserted BARE BOUND over one (`x >= 0.0`, a plain number on a unitless Real) fixes no symbol by itself: it is
  // carried, flagged, and the worklist refuses it where bounds on the binding's features meet (`refuseMeetingBounds`).
  const bound = givenWay ? bareBoundOf(node) : undefined;
  const boundVar = bound ? variables.find((v) => v.path === bound.path) : undefined;
  const carried =
    givenWay !== undefined &&
    bound !== undefined &&
    boundVar !== undefined &&
    givenWay.p === bound.path &&
    !hadUnit &&
    markers.size === 0 &&
    boundVar.unit === null &&
    boundVar.siFactor === 1 &&
    boundVar.siOffset === 0 &&
    boundVar.restricted === undefined &&
    (sortPerVar[boundVar.path] === 'Real' || sortPerVar[boundVar.path] === 'Int');
  if (givenWay && !carried) {
    // A bound in a unit or on a restricted domain is one, read on no lane here: its own sentence (K3).
    const why = boundNotCompared(node, givenWay.p, markers, boundVar ?? variables.find((v) => v.path === givenWay.p), hadUnit);
    return refused(
      expression,
      {
        reason: 'unread-definition',
        detail:
          `the axiom reads \`${givenWay.p}\`, a \`default\` a binding makes give way and gives no value (${givenWay.why}); ` +
          (why ? `${why}, and no ` : 'no ') +
          'assertion gives a default a value, so the axiom is not carried',
      },
      null,
      variables,
      sortPerVar,
    );
  }
  // Nor one over a feature with no value that bindings join to such a default through a package's binding on a
  // definition's feature (E1's `L == 5.0`, carried by `bind p2.load = L` into the M that `bind P::load = M` joins to
  // two defaults that differ): carried, it gave M, and every P's load, the assert's 5, and `p3.load <= 6.0` was
  // PROVED on this lane alone.
  const throughHead =
    readBy && readBy.binding !== true && isAsserted(readBy.el) && readBy.el.ownerId != null
      ? pathsOf(node)
          .filter((p) => !markers.has(p))
          .map((p) => ({ p, why: givenWayThroughHead(model, readBy.el.ownerId!, p) }))
          .find((x) => x.why !== undefined)
      : undefined;
  if (throughHead) {
    return refused(
      expression,
      {
        reason: 'unread-definition',
        detail:
          `the axiom reads \`${throughHead.p}\`, which ${throughHead.why}; carried, the axiom would give those defaults its ` +
          'value, and no assertion gives a default a value, so the axiom is not carried',
      },
      null,
      variables,
      sortPerVar,
    );
  }
  // Nor one over a feature with no value that a binding joins to defaults that differ, with no instance fixing the
  // slot (unfixedDefaultsDifferAt, F3: GH115's `2.0 * M == 14.0` beside `bind P::m = M` over P's `default = 5.0` and
  // p1's `:>> m default = 7.0`): carried, it gave M, and every P's m, the 7, and `p2.m >= 6.0` was PROVED on this lane
  // alone, where the other surfaces read no value for it.
  const differ =
    readBy && readBy.binding !== true && isAsserted(readBy.el) && readBy.el.ownerId != null
      ? pathsOf(node)
          .filter((p) => !markers.has(p))
          .map((p) => ({ p, why: unfixedDefaultsDifferAt(model, readBy.el.ownerId!, p) }))
          .find((x) => x.why !== undefined)
      : undefined;
  if (differ) {
    return refused(
      expression,
      {
        reason: 'unread-definition',
        detail: `the axiom reads \`${differ.p}\`: ${differ.why}; no assertion gives it a value, so the axiom is not carried`,
      },
      null,
      variables,
      sortPerVar,
    );
  }

  const collection = varIds.find((id) => admitsMany(model.get(id)?.attrs.multiplicity));
  if (collection !== undefined) {
    const name = model.get(collection)?.declaredName ?? model.qualifiedName(collection);
    return refused(
      expression,
      {
        reason: 'collection-valued',
        detail: `\`${name}\` admits more than one value; only single-valued scalar features are encoded`,
      },
      null,
      variables,
      sortPerVar,
    );
  }

  const operator = unsupportedOperator(node);
  if (operator) return refused(expression, operator, null, variables, sortPerVar);

  const scale = scaleOfRelation(model, varIds, [node], nameToId, hadUnit, markers, memo);
  if (hadUnit && !scale) {
    return refused(
      expression,
      {
        reason: 'unscalable',
        detail: unscaledSentence(model, node, varIds, variables, memo),
      },
      null,
      variables,
      sortPerVar,
    );
  }

  const lowered = substituteLiterals(node, asLiteralMap(markers));
  const free = new Set(
    variables.filter((v) => !hasLiteralValue(model, model.get(v.featureId))).map((v) => v.path),
  );
  const nonlinear = isNonlinear(lowered, free);
  return {
    expression,
    node: lowered,
    variables,
    sortPerVar,
    scale,
    encodable: true,
    nonlinear,
    fragment: nonlinear ? 'qf-nra' : 'qf-lra',
    ...(unread.length > 0 ? { unread, unreadDeps } : {}),
    ...(carried && givenWay ? { givenWay: { path: givenWay.p, why: givenWay.why! } } : {}),
  };
}

/** A relation that is one bound on one name against a plain number: `x >= 0.0`, `5.0 < x` (a lower bound), `x <= -2.0`. */
export interface BareBound {
  path: string;
  side: 'lower' | 'upper';
  strict: boolean;
  value: number;
}

/**
 * `node` as a {@link BareBound}, or `undefined` for anything else: an equation, a unit literal (a lowered `[unit]`
 * one carries its `literal`), a numeral written with more digits than a double carries (its `text`), a name on both
 * sides, or arithmetic.
 */
export function bareBoundOf(node: ExprNode | null): BareBound | undefined {
  if (node === null || node.kind !== 'binary' || !['<', '<=', '>', '>='].includes(node.op)) return undefined;
  const number = (n: ExprNode): number | undefined => {
    if (n.kind === 'num') return n.literal === undefined && n.text === undefined ? n.value : undefined;
    if (n.kind === 'unary' && (n.op === '-' || n.op === '+') && n.operand.kind === 'num') {
      const v = number(n.operand);
      return v === undefined ? undefined : n.op === '-' ? -v : v;
    }
    return undefined;
  };
  const strict = node.op === '<' || node.op === '>';
  const up = node.op === '<' || node.op === '<=';
  if (node.left.kind === 'ref') {
    const value = number(node.right);
    return value === undefined ? undefined : { path: refText(node.left), side: up ? 'upper' : 'lower', strict, value };
  }
  if (node.right.kind === 'ref') {
    const value = number(node.left);
    return value === undefined ? undefined : { path: refText(node.right), side: up ? 'lower' : 'upper', strict, value };
  }
  return undefined;
}

/**
 * Why a bound on `path` against one number is not compared with the other bounds a binding joins it to (K3): written
 * with a `[unit]` or on a feature with a unit or a scale, its magnitude is not read against theirs here; on a restricted
 * domain (`Natural`, `Positive`), the type's own floor could meet it. `undefined` for any other relation, which keeps
 * the generic sentence.
 */
function boundNotCompared(
  node: ExprNode,
  path: string,
  markers: MarkerDimensions,
  v: ContractVariable | undefined,
  hadUnit: boolean,
): string | undefined {
  if (node.kind !== 'binary' || !['<', '<=', '>', '>='].includes(node.op) || v === undefined) return undefined;
  const number = (n: ExprNode): boolean =>
    n.kind === 'num' || (n.kind === 'ref' && markers.has(n.path.join('.'))) || (n.kind === 'unary' && (n.op === '-' || n.op === '+') && number(n.operand));
  const own = (n: ExprNode): boolean => n.kind === 'ref' && n.path.join('.') === path;
  if (!((own(node.left) && number(node.right)) || (own(node.right) && number(node.left)))) return undefined;
  if (hadUnit || markers.size > 0 || v.unit !== null || v.siFactor !== 1 || v.siOffset !== 0) {
    return 'it is a bound in a unit, which is not compared here with the bounds on the features the binding joins it to';
  }
  if (v.restricted !== undefined) {
    return `it is a bound on a \`${v.restricted}\`, whose own floor could meet it`;
  }
  return undefined;
}

/**
 * The branchable reason for each refusal of what a relation reads. An
 * operand's derivation that does arithmetic on an offset scale is the same
 * refusal as that arithmetic written in the body, and as forgivable.
 */
const READ_REFUSALS: Record<ReadRefusal['reason'], RefusalReason> = {
  offset: 'offset-arithmetic',
  derivation: 'refused-derivation',
  'derived-bare-literal': 'derived-bare-literal',
  unit: 'unit-unresolved',
};

/** {@link substituteLiterals} takes a mutable map; the gates take a read-only one. */
function asLiteralMap(markers: MarkerDimensions): Map<string, LoweredLiteral> {
  return markers instanceof Map ? markers : new Map(markers);
}

/**
 * The variables of a relation, in the order the body first names them — one row
 * per distinct PATH, not per resolved feature id.
 *
 * The distinction is not pedantic, and it was measured. An attribute declared
 * in a `port def` is owned by that DEFINITION, so `u.powerIn.voltage` and
 * `u.powerOut.voltage` resolve to the same element: a list built per id reports
 * one row for two quantities and silently loses the other path. `relationScope`
 * and `relationVarsOf` keep the per-id reading, because the GATES are about the
 * feature (its unit, its scale, its multiplicity) — but a report whose stated
 * job is to name the variables a clause reads must name every one of them.
 */
function variablesOf(
  model: Model,
  node: ExprNode,
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
  memo: DerivationMemo,
): ContractVariable[] {
  const out: ContractVariable[] = [];
  for (const path of pathsOf(node)) {
    // A lowered `[unit]` literal is a marker standing for a number, not a
    // variable the body reads.
    if (markers.has(path)) continue;
    const id = nameToId.get(path);
    if (id === undefined) continue;
    const scale = storageScaleOf(model, id, memo);
    const facets = dimensionalFacets(model, id);
    const restricted = restrictedDomainOf(model, id);
    const floor = restricted === undefined ? undefined : carriedFloorOf(model, id, restricted);
    out.push({
      path,
      featureId: id,
      qualifiedName: effectiveQualifiedName(model, id),
      role: variableRole(model, id, path, nameToId),
      unit: facets.unit ?? null,
      siFactor: scale?.factor ?? 1,
      siOffset: scale?.offset ?? 0,
      ...(restricted !== undefined ? { restricted } : {}),
      ...(floor !== undefined ? { floor } : {}),
    });
  }
  return out;
}

/** Every dotted path an expression names, in first-seen order, deduplicated. */
function pathsOf(node: ExprNode): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const walk = (n: ExprNode): void => {
    switch (n.kind) {
      case 'ref': {
        const path = refText(n);
        if (!seen.has(path)) {
          seen.add(path);
          out.push(path);
        }
        return;
      }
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
  return out;
}

/**
 * The paths a relation names that neither the scope nor the lowering markers
 * account for — a misspelt feature, a name out of scope, a call this parser
 * read as a reference.
 */
function unresolvedNames(
  node: ExprNode,
  nameToId: Map<string, ElementId>,
  markers: MarkerDimensions,
): string[] {
  return pathsOf(node).filter((path) => !nameToId.has(path) && !markers.has(path));
}

/**
 * An operator or operand no quantifier-free arithmetic encoding admits.
 *
 * These are refusals the numeric surface does not make, because it EVALUATES at
 * a point and this layer must hand a formula to a solver. `%` and a variable
 * exponent have no linear or polynomial reading; a string or `null` operand is
 * not arithmetic at all. Each is listed with its reason rather than dropped.
 */
function unsupportedOperator(node: ExprNode): Refusal | undefined {
  switch (node.kind) {
    case 'str':
      return {
        reason: 'non-numeric-operand',
        detail: `the body compares the string literal "${node.value}"; only numeric and boolean operands are encoded`,
      };
    case 'null':
      return {
        reason: 'non-numeric-operand',
        detail: 'the body reads `null`, which has no arithmetic encoding',
      };
    case 'unary':
      return unsupportedOperator(node.operand);
    case 'if':
      return (
        unsupportedOperator(node.cond) ??
        unsupportedOperator(node.then) ??
        unsupportedOperator(node.else)
      );
    case 'binary': {
      if (node.op === '%') {
        return {
          reason: 'unsupported-operator',
          detail: 'the remainder operator `%` has no encoding in this fragment',
        };
      }
      if (node.op === '^' && literalExponent(node.right) === undefined) {
        return {
          reason: 'unsupported-operator',
          detail: 'the exponent is not a literal, and a variable exponent has no polynomial reading',
        };
      }
      return unsupportedOperator(node.left) ?? unsupportedOperator(node.right);
    }
    default:
      return undefined;
  }
}

/** Does this expression read a variable nothing has pinned to a literal? */
function readsFree(node: ExprNode, free: ReadonlySet<string>): boolean {
  switch (node.kind) {
    case 'ref':
      return free.has(refText(node));
    case 'unary':
      return readsFree(node.operand, free);
    case 'binary':
      return readsFree(node.left, free) || readsFree(node.right, free);
    case 'if':
      return (
        readsFree(node.cond, free) || readsFree(node.then, free) || readsFree(node.else, free)
      );
    default:
      return false;
  }
}

/**
 * Is this relation nonlinear once the model's own literals are substituted?
 *
 * A product of two free variables, a division BY a free variable and a power
 * other than 0 or 1 over a free base are the three shapes that leave linear
 * real arithmetic. Everything else — a literal coefficient, a division by a
 * literal, a sum of any length — stays in QF_LRA, which is the fragment the
 * flagship example's two guarantees land in as the model stands.
 */
function isNonlinear(node: ExprNode, free: ReadonlySet<string>): boolean {
  switch (node.kind) {
    case 'unary':
      return isNonlinear(node.operand, free);
    case 'if':
      return (
        isNonlinear(node.cond, free) ||
        isNonlinear(node.then, free) ||
        isNonlinear(node.else, free)
      );
    case 'binary': {
      if (isNonlinear(node.left, free) || isNonlinear(node.right, free)) return true;
      if (node.op === '*') return readsFree(node.left, free) && readsFree(node.right, free);
      if (node.op === '/') return readsFree(node.right, free);
      if (node.op === '^') {
        const k = literalExponent(node.right);
        if (k === undefined) return true;
        return k !== 0 && k !== 1 && readsFree(node.left, free);
      }
      return false;
    }
    default:
      return false;
  }
}

/* ─────────────────────────── the inventory ───────────────────────────────── */

/** The clause metaclass a requirement body's `assume` / `require` maps to. */
const CLAUSE_KIND = 'ConstraintUsage';

/** A requirement in a requirement is a required constraint of it, unless it is only referred to, given to it or a variant (SysML v2 §7.21.1). */
const isRequirementIn = (model: Model, f: ElementRecord): boolean =>
  (f.eClass === 'RequirementUsage' || f.eClass === 'ConcernUsage') &&
  f.attrs.isRef !== true && f.attrs.direction === undefined && f.attrs.isVariant !== true && !isNonNormativeStatement(model, f.id);

/**
 * What a requirement assumes and requires, its own and what it inherits, however each is written (SysML v2 §7.21.1): with a formula, by
 * a type, by a name (`require lim;`), as a concern it frames (§8.3.21.5), as a requirement in it, or in a way this tool does not read.
 * A constraint that redefines a clause is one (KerML §7.3.4.5). A {@link Contract} holds those of `assume` and `require` with a formula.
 */
export function statedClauses(model: Model, id: ElementId): ElementRecord[] {
  const isClause = (f: ElementRecord): boolean => f.eClass === CLAUSE_KIND && (clauseRoleOf(f) !== undefined || f.attrs.requirementRole === 'frame');
  return effectiveFeatures(model, id).filter((f) => {
    if (!isRequirementIn(model, f) && !(f.eClass === CLAUSE_KIND && [f, ...redefinedClosure(model, f)].some(isClause))) return false;
    const owner = f.ownerId === null ? undefined : model.get(f.ownerId);
    return owner !== undefined && (owner.id === id || filesOwnClauses(model, owner, 'requirement'));
  });
}

/** `a`, `b` and 7 more. */
const someOf = (names: readonly string[]): string =>
  names.length === 1 ? names[0]! : names.length <= 4 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;

/**
 * What to say of a requirement that has clauses and no formula: "`require lim` holds no formula here, so there is nothing to encode",
 * "`a` in it is judged by itself, …". `undefined` where it has no clause, or one with a formula.
 */
export function noFormulaSentence(model: Model, id: ElementId): string | undefined {
  const clauses = statedClauses(model, id);
  if (clauses.some((c) => typeof c.attrs.expression === 'string')) return undefined;
  const [written, inIt] = [clauses.filter((c) => c.eClass === CLAUSE_KIND), clauses.filter((c) => c.eClass !== CLAUSE_KIND)];
  const words = (c: ElementRecord): string => [c.attrs.requirementRole ?? 'constraint', c.attrs.declares, effectiveNameOf(model, c)].filter((w) => typeof w === 'string').join(' ');
  const said = [
    ...(written.length === 0 ? [] : [`${someOf(written.map((c) => `\`${words(c)}\``))} ${written.length === 1 ? 'holds' : 'hold'} no formula here`]),
    ...(inIt.length === 0 ? [] : [`${someOf(inIt.map((c) => { const name = effectiveNameOf(model, c); return name === undefined ? 'a requirement with no name' : `\`${name}\``; }))} in it ${inIt.length === 1 ? 'is judged by itself' : 'are judged by themselves'}`]),
  ];
  return said.length === 0 ? undefined : `${said.join(', and ')}, so there is nothing to encode`;
}

/** The `objective` clause of a case, if it has one of its own. */
function objectiveOf(model: Model, el: ElementRecord): ElementRecord | undefined {
  return model
    .children(el.id)
    .find((c) => c.eClass === CLAUSE_KIND && c.attrs.requirementRole === 'objective');
}

/**
 * The subject of a requirement: its own `subject` clause, else one inherited
 * through `effectiveFeatures`.
 *
 * The inherited path is what commit 2b opened: `requirement r : MassLimit;`
 * where the DEFINITION declares the subject is the standard's ordinary way of
 * stating it once, and a contract reader that could not follow it would report
 * a subject-less contract for the most idiomatic shape there is.
 */
function subjectOfRequirement(model: Model, el: ElementRecord): ContractSubject | null {
  const own = model.children(el.id).find((c) => c.attrs.requirementRole === 'subject');
  if (own) {
    const said = subjectFrom(model, own, 'declared');
    if (said.typeId !== null || said.typeRef !== null) return said;
    // The subject of a special is that of its general, whatever its name (KerML 7.3.4.5): `subject t = tank;` is of the type `G` gives it.
    for (const g of generalizationsOf(model, el.id)) {
      const theirs = model.children(g.id).find((c) => c.attrs.requirementRole === 'subject');
      const of = theirs === undefined ? undefined : subjectFrom(model, theirs, 'declared');
      if (of !== undefined && of.typeId !== null) return { ...said, typeRef: of.typeRef, typeId: of.typeId };
    }
    return said;
  }
  const inherited = effectiveFeatures(model, el.id).find(
    (c) => c.attrs.requirementRole === 'subject',
  );
  if (inherited) return subjectFrom(model, inherited, 'inherited');
  return null;
}

/** Read a subject clause into `{name, typeRef, origin}`. */
function subjectFrom(
  model: Model,
  el: ElementRecord,
  origin: ContractSubject['origin'],
): ContractSubject {
  const typed = subjectTypeOf(model, el);
  const declared = el.attrs.type ?? el.attrs.typeRef;
  const typeRef =
    typed?.declaredName ?? (typeof declared === 'string' && declared !== '' ? declared : null);
  return { name: el.declaredName ?? '', typeRef, typeId: typed?.id ?? null, origin };
}

/**
 * The subject of a case objective.
 *
 * A case that declares its own subject uses it. Otherwise the standard supplies
 * one, and WHICH way it supplies it is the difference §2.1 turns on:
 * `Cases.sysml` writes `subject subj default Case::result;` — a DEFAULT, which
 * an author may override — while `VerificationCases.sysml` writes
 * `subject subj = VerificationCase::subj;` — a BINDING, which is an axiom. The
 * report says which of the two it read rather than printing one name for both.
 */
function subjectOfCase(model: Model, el: ElementRecord): ContractSubject {
  const declared = subjectOfRequirement(model, el);
  if (declared) return declared;
  return VERIFICATION_CASE_KINDS.has(el.eClass)
    ? {
        name: 'subj',
        typeRef: 'VerificationCases::VerificationCase::subj',
        typeId: null,
        origin: 'case-bound',
      }
    : { name: 'result', typeRef: 'Cases::Case::result', typeId: null, origin: 'case-default' };
}

/** The relationship metaclasses each traceability orientation is written with. */
const SATISFY_KINDS = new Set(['Satisfy', 'SatisfyRequirementUsage']);

/**
 * What `satisfy` names as satisfying a requirement: {@link Contract.satisfiedBy},
 * for a reader that holds only the requirement's id.
 */
export function satisfiersOf(model: Model, id: ElementId): ContractRef[] {
  return incoming(model, id, SATISFY_KINDS);
}

/** What the statements of `kinds` link to the requirement `id` ({@link linksToRequirement}). */
function incoming(model: Model, id: ElementId, kinds: ReadonlySet<string>): ContractRef[] {
  const out: ContractRef[] = [];
  for (const link of linksToRequirement(model, id, kinds)) {
    const el = model.get(link.by);
    if (el) out.push(ref(model, el));
  }
  return out;
}

/** Build one clause record from a clause element. */
function readClause(
  model: Model,
  el: ElementRecord,
  role: 'assume' | 'require',
  via: 'requirement' | 'objective',
  memo: DerivationMemo,
  origin: 'declared' | 'inherited' = 'declared',
): ContractClause {
  const raw = typeof el.attrs.expression === 'string' ? el.attrs.expression : '';
  const reading = readRelation(model, el, raw, memo);
  return {
    id: el.id,
    qualifiedName: model.qualifiedName(el.id),
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    role,
    via,
    origin,
    expression: raw,
    node: reading.node,
    variables: reading.variables,
    sortPerVar: reading.sortPerVar,
    encodable: reading.encodable,
    nonlinear: reading.nonlinear,
    fragment: reading.fragment,
  };
}

/** The clauses a requirement or a case objective carries, in document order. */
function clausesOf(
  model: Model,
  el: ElementRecord,
  memo: DerivationMemo,
): ContractClause[] {
  const out: ContractClause[] = [];
  const isCase = CASE_KINDS.has(el.eClass);
  const owner = isCase ? objectiveOf(model, el) : el;
  if (!owner) return out;
  const via: 'requirement' | 'objective' = isCase ? 'objective' : 'requirement';
  for (const child of model.children(owner.id)) {
    const role = clauseRoleOf(child);
    if (role === undefined) continue;
    if (typeof child.attrs.expression !== 'string' || child.attrs.expression.trim() === '') continue;
    out.push(readClause(model, child, role, via, memo));
  }
  // An objective written as a bare body — `objective { alt > 0.0 }` — states the
  // check itself rather than naming a clause for it. It is the case's
  // guarantee, and dropping it would report an objective as empty when the
  // model is not.
  if (isCase && owner !== el) {
    const bare = owner.attrs.expression;
    if (typeof bare === 'string' && bare.trim() !== '') {
      out.push(readClause(model, owner, 'require', 'objective', memo));
    }
  }
  return out;
}

/**
 * The distinct definitions a set of inherited clauses is filed on, in the order
 * the clauses were read.
 *
 * Read for the one thing this module refuses to do with them: an element does
 * not re-file the clauses it inherits, because the element that holds them is a
 * user element with a contract of its own and filing both would put one clause
 * in the worklist twice. What such an element MUST NOT be reported as is a
 * requirement with nothing to encode — `requirement massOk : MassLimit;` is the
 * idiomatic way to apply a requirement, it is what a `satisfy` names, and
 * calling it prose-only would inflate `--missing`, which is the figure that
 * measures how much of a model this lane cannot reach.
 */
function distinctOwners(model: Model, inherited: readonly InheritedClause[]): ContractRef[] {
  const out: ContractRef[] = [];
  const seen = new Set<ElementId>();
  for (const fact of inherited) {
    if (seen.has(fact.owner.id)) continue;
    seen.add(fact.owner.id);
    out.push(ref(model, fact.owner));
  }
  return out;
}

/**
 * The bucket a general type reached through no readable typing edge falls in.
 *
 * Unreachable on every model measured, and kept anyway: {@link firstHopFamilies}
 * and {@link effectiveFeatures} walk the same closure today, so an owner that
 * contributed a feature is always a key in the map. It is a defence against
 * those two walks diverging later, and a census that quietly dropped a count
 * would be worse than one that names a family it cannot classify.
 */
const UNCLASSIFIED_EDGE = 'Unclassified';

/** One clause an element inherits: the clause, who holds it, and how it arrives. */
interface InheritedClause {
  clause: ElementRecord;
  role: 'assume' | 'require';
  /** Where the author wrote it: in the general type's body, or in its objective. */
  via: 'requirement' | 'objective';
  /**
   * The element whose OWN contract files this clause — the requirement whose
   * body holds it, or the case whose objective does. Never the intervening
   * `objective` element, which is not a contract and files nothing.
   */
  owner: ElementRecord;
  /**
   * The specialization family of the FIRST hop from the element towards
   * `owner`, or `Unclassified` when the owner is reachable through no typing
   * edge this walk can see — a general type contributed some other way, named
   * as such rather than filed under a family it did not use.
   */
  edgeKind: string;
}

/**
 * Does `owner`'s own contract file the clauses in the body named by `via`?
 *
 * The gate on the whole disclosure, and it exists because a disclosure is a
 * promise about where the reader will find the clause filed. `contractsOf`
 * does not read every element that can hold a clause: a `#prose` requirement
 * is dropped because the author said it binds nothing, a library or re-derived
 * element is not the user's own, and a case's contract is read out of its
 * `objective` alone — so an `assume` written straight in a case body is filed
 * by nobody. Publishing one of those on a child's row as an inherited clause
 * would show a body the same report says it left out, and would name it as
 * filed somewhere it is not.
 */
function filesOwnClauses(
  model: Model,
  owner: ElementRecord,
  via: 'requirement' | 'objective',
): boolean {
  if (!isUserModelElement(model, owner)) return false;
  if (via === 'objective') return CASE_KINDS.has(owner.eClass);
  return REQUIREMENT_SET.has(owner.eClass) && !isNonNormativeStatement(model, owner.id);
}

/**
 * The clauses an element inherits and does not own, in effective-feature order.
 *
 * Read through {@link effectiveFeatures} rather than off the generalization
 * list directly, so a clause a nearer feature masks by name is absent here for
 * the same reason it is absent from every other reading of the type — one
 * masking rule, not two.
 *
 * A case is read the way {@link clausesOf} reads one: its clauses live inside
 * an `objective`, which is itself the inherited feature, so the walk descends
 * one level into an inherited objective rather than stopping at it. Without
 * that hop `case def Child :> Parent` would be shown one clause where two
 * apply — exactly the asymmetry this disclosure exists to close — while its
 * `subject` line two rows above already printed `(inherited)`.
 */
function inheritedClauseFacts(model: Model, el: ElementRecord): InheritedClause[] {
  const out: InheritedClause[] = [];
  const firstHop = firstHopFamilies(model, el.id);
  const take = (
    clause: ElementRecord,
    role: 'assume' | 'require',
    via: 'requirement' | 'objective',
    owner: ElementRecord,
  ): void => {
    if (typeof clause.attrs.expression !== 'string' || clause.attrs.expression.trim() === '') return;
    if (!filesOwnClauses(model, owner, via)) return;
    out.push({ clause, role, via, owner, edgeKind: firstHop.get(owner.id) ?? UNCLASSIFIED_EDGE });
  };
  for (const feature of effectiveFeatures(model, el.id)) {
    if (feature.ownerId === el.id) continue;
    const owner = feature.ownerId != null ? model.get(feature.ownerId) : undefined;
    if (!owner) continue;
    const role = clauseRoleOf(feature);
    if (role !== undefined) {
      take(feature, role, 'requirement', owner);
      continue;
    }
    if (feature.eClass !== CLAUSE_KIND || feature.attrs.requirementRole !== 'objective') continue;
    for (const child of model.children(feature.id)) {
      const childRole = clauseRoleOf(child);
      if (childRole === undefined) continue;
      take(child, childRole, 'objective', owner);
    }
    // `objective { alt > 0.0 }` states the check itself rather than naming a
    // clause for it, and {@link clausesOf} files it as the case's guarantee.
    // A child that inherits such an objective inherits that guarantee.
    take(feature, 'require', 'objective', owner);
  }
  return out;
}

/**
 * For every general type of `id`, the specialization family of the first hop
 * taken to reach it.
 *
 * The walk is the one {@link generalizationsOf} takes — breadth-first over the
 * typing relationships — carrying the family of the edge that left the starting
 * element, so a clause two hops up is still reported under the shape the AUTHOR
 * wrote at the top: `requirement r : Def` is a `FeatureTyping` however deep
 * `Def`'s own specialization chain runs. First arrival wins, which is the
 * nearest hop under a breadth-first order.
 */
function firstHopFamilies(model: Model, id: ElementId): Map<ElementId, string> {
  const out = new Map<ElementId, string>();
  const queue: Array<{ id: ElementId; family: string }> = [];
  const seen = new Set<ElementId>([id]);
  for (const rel of model.relationshipsFrom(id)) {
    if (!isTypingSpecialization(rel.eClass)) continue;
    for (const target of rel.target ?? []) {
      if (seen.has(target) || !model.get(target)) continue;
      seen.add(target);
      out.set(target, rel.eClass);
      queue.push({ id: target, family: rel.eClass });
    }
  }
  while (queue.length) {
    const cur = queue.shift()!;
    for (const general of model.typesOf(cur.id)) {
      if (seen.has(general.id)) continue;
      seen.add(general.id);
      out.set(general.id, cur.family);
      queue.push({ id: general.id, family: cur.family });
    }
  }
  return out;
}

/**
 * The named clauses of `el`'s general types that a nearer CLAUSE masks, each
 * with the clause that masks it.
 *
 * {@link effectiveFeatures} drops a feature exactly when a more specific one
 * redefines it or has claimed its name, so a named clause on a general type that is
 * absent from the effective set was masked. The masker is returned with it for
 * two reasons, and both are about the number being read as a gate. It has to
 * be a clause: an `attribute massOk` claims the name just as effectively, but
 * no promise was redefined and a check opened on that count would find nothing
 * to check. And it identifies the masking EVENT, so the same one seen from
 * three descendants counts once — {@link clauseInheritanceCensus} de-duplicates
 * on the pair.
 */
function maskedInheritedClauses(
  model: Model,
  el: ElementRecord,
): Array<{ masked: ElementRecord; masker: ElementRecord }> {
  const effective = effectiveFeatures(model, el.id);
  const present = new Set(effective.map((f) => f.id));
  const out: Array<{ masked: ElementRecord; masker: ElementRecord }> = [];
  for (const general of generalizationsOf(model, el.id)) {
    for (const feature of model.children(general.id)) {
      if (feature.declaredName === undefined) continue;
      if (clauseRoleOf(feature) === undefined) continue;
      if (typeof feature.attrs.expression !== 'string' || feature.attrs.expression.trim() === '') {
        continue;
      }
      if (present.has(feature.id)) continue;
      // Own features come first out of `effectiveFeatures`, then the nearer
      // general types, so the first survivor of that name is the masker.
      const masker = effective.find((f) => effectiveNameOf(model, f) === feature.declaredName);
      if (!masker || clauseRoleOf(masker) === undefined) continue;
      out.push({ masked: feature, masker });
    }
  }
  return out;
}

/**
 * {@link ClauseInheritanceCensus} over a set of contracts already read.
 *
 * Over the CONTRACTS rather than over the model, so the figures are scoped
 * exactly the way every other figure in the report that carries them is: a
 * census taken over the whole model beside a listing taken over one package
 * answers two questions in one block.
 */
export function clauseInheritanceCensus(
  model: Model,
  contracts: readonly Contract[],
): ClauseInheritanceCensus {
  const byEdgeKind: Record<string, number> = { Subclassification: 0, FeatureTyping: 0 };
  let contractsWithInheritedClauses = 0;
  // Both de-duplicated across the whole inventory, because a clause two levels
  // up is disclosed on every descendant and one masking is visible from every
  // descendant below it: these two fields are counts of CLAUSES and of masking
  // EVENTS, and a per-contract sum would report more of each than the model
  // holds. §3.4b's release gate is read off `namedClausesMasked`.
  const maskings = new Set<string>();
  const anonymous = new Set<ElementId>();
  for (const contract of contracts) {
    const el = model.get(contract.id);
    if (!el) continue;
    for (const { masked, masker } of maskedInheritedClauses(model, el)) {
      maskings.add(`${masked.id}\u0000${masker.id}`);
    }
    const facts = inheritedClauseFacts(model, el);
    if (facts.length === 0) continue;
    contractsWithInheritedClauses += 1;
    for (const fact of facts) {
      if (fact.clause.declaredName === undefined) anonymous.add(fact.clause.id);
    }
    for (const family of new Set(facts.map((f) => f.edgeKind))) {
      byEdgeKind[family] = (byEdgeKind[family] ?? 0) + 1;
    }
  }
  return {
    contractsWithInheritedClauses,
    byEdgeKind,
    namedClausesMasked: maskings.size,
    anonymousClausesInherited: anonymous.size,
  };
}

/** The weakest fragment that admits every clause of a contract. */
function rollUp(clauses: readonly ContractClause[]): Fragment {
  if (clauses.length === 0) return 'unsupported';
  if (clauses.some((c) => c.fragment === 'unsupported')) return 'unsupported';
  if (clauses.some((c) => c.fragment === 'temporal')) return 'temporal';
  return clauses.some((c) => c.fragment === 'qf-nra') ? 'qf-nra' : 'qf-lra';
}

/**
 * Every contract in the user's own model.
 *
 * A requirement always yields a contract, even with nothing in its body: a
 * requirement with prose and no constraint is the single most common thing a
 * real requirement set is full of, and reporting it as absent rather than as
 * `no formal clause` is how a worklist comes to under-state what it cannot
 * decide. A `#prose` or `#prompt` statement yields none — the author said it
 * binds nothing.
 *
 * A case yields a contract only when its `objective` actually carries a clause
 * or a body of its own, because an objective with nothing in it states nothing.
 */
const CONTRACTS = new WeakMap<Model, { rev: number; contracts: Contract[] }>();
/** Keep a worklist of contracts stepped through elsewhere for this revision of `model`. */
export function keepContracts(model: Model, rev: number, contracts: Contract[]): void {
  if (model.rev === rev) CONTRACTS.set(model, { rev, contracts });
}
export function contractsOf(model: Model): readonly Contract[] {
  const hit = CONTRACTS.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.contracts;
  const contracts = drain(contractsSteps(model));
  CONTRACTS.set(model, { rev: model.rev, contracts });
  return contracts;
}

/** The same in steps, for a page that goes on meanwhile. */
export function* contractsSteps(model: Model): Steps<Contract[]> {
  const memo: DerivationMemo = new Map();
  const out: Contract[] = [];
  for (const el of model.userAll()) {
    if (!isUserModelElement(model, el)) continue;
    const isRequirement = REQUIREMENT_SET.has(el.eClass);
    const isCase = CASE_KINDS.has(el.eClass);
    if (!isRequirement && !isCase) continue;
    if (isRequirement && isNonNormativeStatement(model, el.id)) continue;
    yield;
    const clauses = clausesOf(model, el, memo);
    if (isCase && clauses.length === 0) continue;
    out.push(assemble(model, el, clauses, isCase, memo));
  }
  return out;
}

/** Assemble one contract from its element and its clauses. */
function assemble(
  model: Model,
  el: ElementRecord,
  clauses: ContractClause[],
  isCase: boolean,
  memo: DerivationMemo,
): Contract {
  const inherited = inheritedClauseFacts(model, el);
  const variables: ContractVariable[] = [];
  const seen = new Set<string>();
  for (const c of clauses) {
    for (const v of c.variables) {
      // Deduplicated by PATH, the way each clause's own list is: two ports of
      // one definition read the same element and are still two quantities.
      if (seen.has(v.path)) continue;
      seen.add(v.path);
      variables.push(v);
    }
  }
  return {
    id: el.id,
    qualifiedName: model.qualifiedName(el.id),
    shortId: REQUIREMENT_SET.has(el.eClass)
      ? requirementShortId(model, el.id)
      : (el.declaredShortName ?? ''),
    eClass: el.eClass,
    ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
    subject: isCase ? subjectOfCase(model, el) : subjectOfRequirement(model, el),
    assumptions: clauses.filter((c) => c.role === 'assume'),
    guarantees: clauses.filter((c) => c.role === 'require'),
    satisfiedBy: satisfiersOf(model, el.id),
    derivedFrom: incoming(model, el.id, new Set(['Derive'])),
    refinedBy: incoming(model, el.id, new Set(['Refine'])),
    verifiedBy: incoming(model, el.id, new Set(['Verify'])),
    variables,
    fragment: rollUp(clauses),
    unsupported: clauses
      .filter((c) => c.encodable !== true)
      .map((c) => ({
        expression: c.expression,
        reason: (c.encodable as Refusal).reason,
        detail: (c.encodable as Refusal).detail,
      })),
    // Unconditionally, where it once answered only for an element that wrote no
    // clause of its own. A child that writes one clause and inherits another
    // was shown one clause where two apply, with nothing on the row to say so —
    // and the same block has always printed `(inherited)` for the SUBJECT, so
    // the disclosure idiom was the tool's own and was withheld from clauses
    // alone. Nothing downstream files more work for it: every consumer that
    // counts obligations tests emptiness FIRST, and the clause is filed once,
    // on the element whose body holds it.
    clausesInheritedFrom: distinctOwners(model, inherited),
    // `fact.via` and not `isCase`: an inherited clause is read where its AUTHOR
    // wrote it, which is the same reading `clausesOf` gives the general type's
    // own row. And the owner is carried per clause, because a chain of three
    // inherits from two different elements and one shared attribution would be
    // false of both lines.
    inheritedClauses: inherited.map((fact) => ({
      ...readClause(model, fact.clause, fact.role, fact.via, memo, 'inherited'),
      inheritedFrom: ref(model, fact.owner),
    })),
    keywords: keywordsOnDeclaration(el),
  };
}

/** The contract of one requirement or case, or `undefined` when it has none. */
export function contractOf(model: Model, id: ElementId): Contract | undefined {
  return contractsOf(model).find((c) => c.id === id);
}

/**
 * The element whose BODY holds a contract's clauses: the `objective` of a case,
 * the requirement itself otherwise.
 *
 * Exported because a caller that wants to say WHERE a new clause goes needs the
 * span of the braces {@link clausesOf} actually reads, and for a case those are
 * the objective's, not the case's. Anchoring on the case's own closing brace puts
 * the clause outside `objective { … }`, where it parses, binds nothing, and is
 * silently absent from the contract — the worst shape a placement bug can take.
 * `undefined` when a case has no objective of its own, which is a case whose
 * clauses have no home yet.
 */
export function clauseHostOf(model: Model, id: ElementId): ElementId | undefined {
  const el = model.get(id);
  if (!el) return undefined;
  if (!CASE_KINDS.has(el.eClass)) return id;
  return objectiveOf(model, el)?.id;
}

/** A negated clause a requirement (or a case objective) wrote and the mapper refused: no surface reads it. */
export interface RefusedClause {
  role: 'assume' | 'require' | 'assert';
  /** The statement as written, whitespace-collapsed: `require not constraint c { … }`. */
  written: string;
}

/**
 * The clauses a requirement or a case objective wrote as a NEGATION and the mapper kept verbatim, in document order.
 *
 * {@link clausesOf} files only a child that carries a string `expression`, which a refused negated clause does not: the
 * mapper keeps it as written (`attrs.negated`, `attrs.unparsedText`) so the save writes it back, and the load degrades.
 * Both reports that call a requirement with no clause "prose only" are therefore false about a requirement that did
 * write one; this is the fact they read to say "its clause is not read" instead. No `Contract` field carries it:
 * {@link clauseHostOf} and the callers hand it the model.
 *
 * The owner is the one {@link clausesOf} reads — the `objective` of a case, the element otherwise — so a clause is
 * reported where it is filed. The absence of a string `expression` is the test, not emptiness: a clause with an
 * expression is read, negated or not.
 */
export function refusedClausesOf(model: Model, id: ElementId): RefusedClause[] {
  const el = model.get(id);
  if (!el) return [];
  const owner = CASE_KINDS.has(el.eClass) ? objectiveOf(model, el) : el;
  if (!owner) return [];
  const out: RefusedClause[] = [];
  for (const child of model.children(owner.id)) {
    if (child.eClass !== CLAUSE_KIND || child.attrs.negated !== true) continue;
    if (typeof child.attrs.expression === 'string') continue;
    const role = child.attrs.requirementRole;
    if (role !== 'assume' && role !== 'require' && role !== 'assert') continue;
    out.push({ role, written: String(child.attrs.unparsedText ?? '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

/**
 * The verdict facet a requirement CLAIMS, with no evidence behind it.
 *
 * Read here rather than judged: a hand-written `verdict = "pass"` is a claim
 * the file makes, and the honest report of it is "claimed pass, no evidence"
 * until an evidence record exists to check it against.
 */
export function claimedVerdictOf(model: Model, id: ElementId): string | undefined {
  const el = model.get(id);
  if (!el || !REQUIREMENT_SET.has(el.eClass)) return undefined;
  return getRequirementAttr(model, id, 'verdict');
}

/** What the requirements of a model are made of: how many could be decided at all, and never how many were. */
export interface RequirementForms {
  /** A clause of their own, or one inherited, in any form and read or not ({@link statedClauses}). */
  withClause: number;
  /** A text and no clause: no engine can decide them. */
  textOnly: number;
  /** Neither. */
  empty: number;
}

/** {@link RequirementForms} over the requirements coverage counts: the user's own, `#prose` and `#prompt` left out. */
export function requirementForms(model: Model): RequirementForms {
  const forms: RequirementForms = { withClause: 0, textOnly: 0, empty: 0 };
  for (const el of model.userAll()) {
    if (!REQUIREMENT_SET.has(el.eClass) || !isUserModelElement(model, el) || isNonNormativeStatement(model, el.id)) continue;
    if (statedClauses(model, el.id).length > 0) forms.withClause++;
    else if (requirementStatement(model, el.id).trim() !== '') forms.textOnly++;
    else forms.empty++;
  }
  return forms;
}
