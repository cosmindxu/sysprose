/**
 * The verification lane's reporting surface: `contractReport`,
 * `obligationsReport` — and `verifyModel`, which is the one that judges.
 *
 * THE CHARTER OF THIS LANE, IN ONE LINE: **encode after the gates; report what
 * the gates refuse.** It is the same sentence that heads
 * `src/semantics/relations.ts`, restated here because this file is the door
 * every consumer comes through and the invariant has to be legible at the door.
 * What follows from it, and what nothing in this lane may break:
 *
 *  - **The two REPORT commands report STRUCTURE, never truth.** They may say how
 *    many contracts there are, on how many subjects, and which fragment each
 *    relation lands in. They may never say satisfied, proved, consistent, or
 *    anything about whether a requirement holds. There is no solver behind
 *    them: `verify` is a separate command, with a separate exit contract, and
 *    it is the only function here that reaches a verdict.
 *  - **A relation a gate refuses is LISTED with its reason, never omitted.**
 *    A relation that disappears from a worklist reads as one that holds, which
 *    is the failure direction this whole lane exists to avoid. Every refusal
 *    carries a branchable `reason` and a sentence a person can act on.
 *  - **An empty inventory is stated, never rendered as zero problems.** A model
 *    with requirements and no contracts is a finding about the reader's model
 *    or about this tool, and either way they have to be told.
 *  - **`discharged` and `stale` on a WORKLIST row are read back from an evidence
 *    record**, never computed by `obligationsReport`. `verifyModel` is what
 *    produces the record; reading it back into the worklist is a later commit,
 *    so `obligationsOf` still returns neither.
 *  - **One diagnostic source and one prefix for the whole lane**:
 *    `verification/*`, under the single `DiagnosticSource` `'verification'`.
 *    Four sources for one lane would let a consumer filter three of them and
 *    miss the fourth.
 *
 * The reports are the siblings of `constraintReport` (`./analytics`) in SHAPE —
 * plain, JSON-serialisable data with a navigable reference per row — and
 * deliberately not in LOCATION: `constraintReport` evaluates and these do not,
 * and a reader who found them in the same module would reasonably assume they
 * answer the same kind of question.
 */

import { askedOf, namesBack, placedIn } from '@semantics/reading-names';
import { falseAtAbstractDefault } from '../semantics/constraint-standing';
import { redefinedClosure } from '../semantics/inheritance';
import { checkConstraints } from '../semantics/evaluate-model';
import { atDefaultSentence, DefaultsRestedOn, statingOf, valueRowOf, type AtDefault } from '../semantics/at-default';
import { everyValueReading, pathValuesNested, satisfiedReading, writtenModel } from '@semantics/path-values';
import { asReported, writtenBeside } from '@semantics/written-text';
import { isRequirement, type ElementId, type ElementRecord, type Model } from '@core/index';
import type { Diagnostic } from '@validation/types';
import { collapsedText } from '../text/visible-text';
import {
  clauseInheritanceCensus,
  contractsOf,
  noFormulaSentence,
  isUserModelElement,
  type ClauseInheritanceCensus,
  type Contract,
  type ContractRef,
  type ContractSubject,
  type Refusal,
} from '../semantics/contracts';
import { askedBack, counts, type Back } from '../semantics/asked-back';
import { statedBy } from '../semantics/connected-ends';
import { releasedRows } from '../semantics/released-values';
import { sidesText } from '../semantics/units-eval';
import { changedByFlows, flowSentence, flowsAsEqualities, type FlowsAsked } from '../semantics/value-flows';
import { requirementStatement } from '../semantics/requirements';
import {
  foreignKeyword,
  isSysproseVocabulary,
  keywordsOnRecord,
  ambiguousKeyword,
  resolveKeyword,
} from '../semantics/keywords';
import {
  isNonNormativeStatement,
  statementKindOfKeyword,
  STATEMENT_KIND_PACKAGE,
} from '../semantics/statement-kind';
import {
  obligationsOf,
  taggedStatements,
  type Obligation,
  type ObligationOptions,
  type ObligationStatus,
  type TaggedStatement,
} from '../semantics/obligations';
import {
  judgeLiterally,
  type LiteralOutcome,
  type PremiseReading,
  type ValueBinding,
} from '../semantics/engines/literal';
import {
  freeableFeatures,
  judgeBySmt,
  resolveFreeFeatures,
  TAUTOLOGY_SAID,
  type AxiomCensus,
  type SmtOutcome,
} from '../semantics/engines/smt';
import { hasStatedValue, sharedDefinitions, WITHHELD_CAUSE_PHRASE } from '../semantics/defining-equation';
import { thingsOf, whyNotKnown } from '../semantics/there-is';
import {
  answerCounts,
  answered,
  answerOfAssumption,
  answerOfBound,
  answerOfCase,
  answerOfClaim,
  answerOfConsistency,
  answerOfFaultTree,
  answerOfRefinement,
  answerOfRefinementStep,
  withAnswers,
  type AnswerCounts,
  type Answered,
} from '../semantics/answer';
import { DEFAULT_TIMEOUT_MS, loadZ3, type Z3Load } from '../semantics/smt/z3-bridge';
import type { WitnessValue } from '../semantics/smt/z3-bridge';
import {
  checkConsistency,
  consistencyCensus,
  DEFAULT_MAX_CORE,
  type ConsistencyGroup,
  type ConsistencyRequirement,
  type CoreMember,
  type ConsistencyResult,
} from '../semantics/consistency';
import { BEHAVIOUR_CODES, BEHAVIOUR_WARNING_CODES } from '../semantics/mc/explore';
import { COVER_REQUIRED_CODE, SPECIALISATION_CODE, PROPERTY_PATTERN_CODES } from '../semantics/mc/patterns';
import {
  checkRefinement,
  type RefinementObligation,
  checkCompose,
  type ComposeResult,
  type ComposeRow,
  faultInjectionTargets,
  refinementCensus,
  CONTRACT_SET_VACUOUS_CODE,
  DERIVATION_NOT_REFINEMENT_CODE,
  REFINEMENT_CODES,
  REFINEMENT_FAILED_CODE,
  UNCONNECTED_ASSUMPTION_CODE,
  type RefinementGroup,
  type RefinementResult,
  type RefinementVia,
} from '../semantics/refinement';
import {
  behaviouralLaneCensus,
  computeFaultTree,
  faultTreeCensus,
  machineAnswer,
  machineRouteRefusal,
  FAULT_TREE_CODES,
  SINGLE_POINT_OF_FAILURE_CODE,
  type BehaviouralLaneCensus,
  type FaultTreeGroup,
  type FaultTreeResult,
  type MachineAnswer,
} from '../semantics/fault-tree';
import { FAULT_HYPOTHESIS_QUALIFIED_NAME } from '../semantics/verification-vocabulary';
import {
  checkBounds,
  namedByType,
  prepareBounds,
  AXIOMS_ONLY_NOTE,
  BOUNDS_CODES,
  OPTIMALITY_NOT_ESTABLISHED_CODE,
  WITH_REQUIREMENTS_NOTE,
  type Bound,
  type BoundsResult,
  type BoundsSense,
  type MeasureRef,
} from '../semantics/bounds';
import { askedOfAny, askedReading, askedRows, withinBudget } from '../semantics/asked-of';
import { placeNamed, valueNamed } from '../semantics/asked-thing';
import { satisfyNaming } from '../semantics/requirement-readings';
import {
  METHOD_NOT_PERFORMED_CODE,
  VERDICT_CHANGED_CODE,
  VERIFICATION_CASE_CODES,
  runVerificationCases,
  type VerificationCaseReport,
  type VerificationCaseVerdict,
} from '../semantics/verify';
import { countedFor } from '../semantics/case-rows';
import {
  CLAIMED_WITHOUT_EVIDENCE_CODE,
  VERDICT_OVERSTATES_EVIDENCE_CODE,
  instanceReadingOf,
  type InstanceReading,
  modelVersionOf,
  obligationDigest,
  proofScopeOf,
  proofScopePass,
  recordEvidence,
  statementDigestOf,
  verdictFor,
  type EvidenceBound,
  type EvidenceClaim,
  type EvidenceRecord,
  type EvidenceVerdict,
  type ModelVersion,
  type ProofScope,
  type ProofScopePass,
} from './evidence';
// The gate codes, so the whole lane's vocabulary is one set. `./property`
// imports nothing from here, so the edge is one-way.
import { PROPERTY_CODE_SET } from './property';

/**
 * The unsat core's vocabulary, through this door rather than around it.
 *
 * The engine owns these — it is what reads a core back out of the solver — and
 * the CLI, the app and a test all reach them here, so the caveat that has to
 * stand beside a printed core exists exactly once and the suite pins the
 * shipped bytes rather than a copy of them. A second copy of that sentence is a
 * second sentence to keep true.
 */
export {
  CORE_SUFFICIENCY_NOTE,
  coreCount,
  coreLabelParts,
} from '../semantics/engines/smt';
export type { AxiomCensus } from '../semantics/engines/smt';

/* ─────────────────────────── the contract report ─────────────────────────── */

/** How the inventory may be narrowed. */
export interface ContractReportOptions {
  /** Restrict to contracts at or under this element. */
  scopeId?: ElementId;
  /**
   * Also inventory the `#keyword` vocabulary the file carries.
   *
   * Off by default, and the two codes it produces —
   * `verification/foreign-keyword` and `verification/keyword-names-nothing` —
   * are produced HERE and nowhere else. `npm run check` does not judge a
   * keyword: the 24 validation rules, the checker's exit contract and the
   * fixture corpus are untouched by anything in this option, which is what
   * makes reading somebody else's vocabulary free of consequence.
   */
  keywords?: boolean;
}

/**
 * Is this contract at or under the scope the caller asked for?
 *
 * Scoping is CONTAINMENT, the same reading `--element` has everywhere else in
 * this tool: a reference naming a package answers for the requirements inside
 * it, and one naming a requirement answers for that requirement.
 */
function inScope(model: Model, scopeId?: ElementId): (id: ElementId) => boolean {
  if (!scopeId) return () => true;
  const ids = new Set<ElementId>([scopeId]);
  for (const d of model.descendants(scopeId)) ids.add(d.id);
  return (id) => ids.has(id);
}

/** The inventory, with the figures a reader needs to know what it left out. */
export interface ContractReport {
  contracts: Contract[];
  /** How many contracts were found. */
  total: number;
  /** How many distinct subjects they are about. */
  subjects: number;
  /** How many contracts carry no clause at all — the `no formal clause` rows. */
  noFormalClause: number;
  /** Guarantees by fragment. The three add up to the guarantee count. */
  guaranteesQfLra: number;
  guaranteesQfNra: number;
  guaranteesUnsupported: number;
  /** How many assumptions the whole inventory carries. */
  assumptions: number;
  /**
   * How much clause inheritance the model in scope actually practises.
   *
   * `--json` only, and inside this payload rather than beside it. It answers
   * the question the disclosure raises and does not settle: a reader now sees
   * where a second clause came from, and this says how often anybody writes
   * that shape — which is what a feature that could only ever REASON about an
   * inherited clause has to be argued against.
   */
  clauseInheritance: ClauseInheritanceCensus;
  /** How many requirement-shaped statements were dropped as `#prose` / `#prompt`. */
  nonNormativeExcluded: number;
  /** Bundled standard-library requirements left out of every figure above. */
  libraryExcluded: number;
  /** Re-derived (usage-scoped) copies left out. */
  implicitExcluded: number;
  /**
   * Every `#keyword` in scope with what it resolves to — empty unless
   * {@link ContractReportOptions.keywords} asked for it.
   *
   * An INVENTORY. Nothing in it changes a contract, a clause or an obligation:
   * a reader who sees `#Exception` here has been told what this tool would make
   * of it, not what it made of it.
   */
  keywords: KeywordUse[];
  /**
   * Was the inventory asked for? A consumer needs to tell "no keyword in this
   * model" from "nobody asked", and an empty array says both.
   */
  keywordsAsked: boolean;
  /** What this lane noticed on the way past — always `source: 'verification'`. */
  diagnostics: Diagnostic[];
}

/* ────────────────────────── the keyword inventory ────────────────────────── */

/** Whose vocabulary a keyword belongs to. */
export type KeywordOrigin =
  /** A definition Sysprose ships: `SysproseVerification`, `SysproseStatements`. */
  | 'sysprose'
  /** A third-party spelling this tool recognises through the alias table. */
  | 'foreign'
  /** Something else that really resolves — the model's own, or the library's. */
  | 'other'
  /** It names no `metadata def` in scope. */
  | 'unresolved'
  /** Two imports of one scope answer to it with different definitions: it names neither (see {@link KeywordUse.ambiguousBetween}). */
  | 'ambiguous';

/** One use of one keyword, with what it resolves to. */
export interface KeywordUse {
  /** The keyword exactly as written after the `#`. */
  keyword: string;
  /** The element it is written on. */
  element: ContractRef;
  /** The `metadata def` it names, or `null` when it names none. */
  resolvedTo: {
    id: ElementId;
    qualifiedName: string;
    declaredName?: string;
    /** The short name, which is the keyword spelling the definition declares. */
    shortName?: string;
  } | null;
  origin: KeywordOrigin;
  /**
   * For an `ambiguous` keyword, and for a `foreign` spelling two imports answer to: the qualified names of the
   * definitions two imports answer with, in import order. Absent otherwise. `resolvedTo` is `null`: which of them the
   * keyword names would depend on the order of the imports.
   */
  ambiguousBetween?: string[];
  /**
   * For a third-party spelling: what this tool would read it as, and the
   * provenance sentence that must be printed wherever that reading is used.
   * `null` for every other origin.
   */
  foreign: { readAs: string; note: string } | null;
  /**
   * For a Sysprose keyword recognised by its SPELLING rather than by
   * resolution: the package whose `metadata def` would bind it. `null`
   * otherwise, including for a Sysprose keyword that does resolve.
   *
   * `#prose` and `#prompt` are the reason this field exists. A statement kind
   * is read from the spelling alone — `statement-kind.ts` says so in its own
   * header, the guide tells authors the tag "works whether or not the
   * definitions are in your file", and every rule in the tool honours that — so
   * a file written exactly as documented declares no `SysproseStatements`
   * package and the keyword resolves to nothing. Classifying that as
   * `unresolved` put `verification/keyword-names-nothing` against `#prose` in
   * the same report whose census line said one statement had been left out
   * BECAUSE of it, and sent the reader hunting for a misspelling in a tag the
   * tool had acted on.
   */
  readBySpelling: { package: string } | null;
}

/**
 * Every keyword in scope, in the model's own order.
 *
 * Classified into exactly ONE origin per use, because a row that was both
 * "third-party" and "names nothing" would ask the reader to decide which of the
 * two this tool acted on. The alias table wins that tie: for `#Exception` the
 * tool DOES know what the file meant, and saying only that it names nothing
 * would hide the reading that `obligations --from-keywords` acts on. There is no
 * behavioural twin of that flag to promise here: the keyword lane feeds
 * `obligations`, and `check-behaviour` takes its claim from `--pattern` or from
 * the machine's own carriers.
 *
 * Resolution wins over the shipped vocabulary in the other direction: a model
 * that declares its own `metadata def <exceptional>` in its own package is
 * reported as using its own, because it is. A foreign SPELLING that also
 * resolves keeps both facts — the origin says the spelling is one this tool
 * acts on, `resolvedTo` says what the model itself named — and the renderer
 * prints both, because dropping the second would tell a reader their own
 * definition had been ignored.
 *
 * The last arm before `unresolved` is the statement-kind vocabulary, and it is
 * there because this tool reads `#prose` / `#prompt` / `#'requirement'` from the
 * SPELLING and always has: they classify a statement whether or not
 * `SysproseStatements` is in the file, which is what keeps every model written
 * before that package existed classified the way it was. A keyword the tool
 * acts on is not a keyword that "names nothing", so it is `sysprose` with
 * {@link KeywordUse.readBySpelling} saying how it was recognised — and it
 * raises no `verification/keyword-names-nothing`.
 */
function keywordUses(model: Model, scoped: (id: ElementId) => boolean): KeywordUse[] {
  const out: KeywordUse[] = [];
  for (const el of model.all()) {
    if (!isUserModelElement(model, el) || !scoped(el.id)) continue;
    out.push(...keywordUsesOn(model, el));
  }
  return out;
}

/**
 * The keyword uses on ONE element, classified exactly as the inventory
 * classifies them.
 *
 * Exported because the app asks the same question about the selected element,
 * and a second classifier in the Properties panel is how the panel and the
 * command come to disagree about what a spelling is READ AS — which is the one
 * thing §3.12 says this reader must never let happen. It takes a record rather
 * than an id so the whole-model walk above does not fetch twice.
 */
export function keywordUsesOn(model: Model, el: ElementRecord): KeywordUse[] {
  const out: KeywordUse[] = [];
  for (const keyword of keywordsOnRecord(el)) {
    // Two imports answering with different definitions: the keyword names neither, in either import order.
    const rivals = ambiguousKeyword(model, keyword);
    const def = rivals ? undefined : resolveKeyword(model, keyword);
    const alias = foreignKeyword(keyword);
    // Only when nothing resolved: a model that declares its own
    // `metadata def <prose>` is using its own vocabulary, and `resolvedTo`
    // has to be free to say so.
    const bySpelling =
      !alias && !def && statementKindOfKeyword(keyword.written) !== undefined;
    const origin: KeywordOrigin = alias
      ? 'foreign'
      : def
        ? isSysproseVocabulary(model, def)
          ? 'sysprose'
          : 'other'
        : bySpelling
          ? 'sysprose'
          : rivals
            ? 'ambiguous'
            : 'unresolved';
    out.push({
      keyword: keyword.written,
      element: {
        id: el.id,
        eClass: el.eClass,
        ...(el.declaredName !== undefined ? { declaredName: el.declaredName } : {}),
        qualifiedName: model.qualifiedName(el.id),
      },
      resolvedTo: def
        ? {
            id: def.id,
            qualifiedName: model.qualifiedName(def.id),
            ...(def.declaredName !== undefined ? { declaredName: def.declaredName } : {}),
            ...(def.declaredShortName !== undefined
              ? { shortName: def.declaredShortName }
              : {}),
          }
        : null,
      origin,
      foreign: alias
        ? {
            readAs:
              alias.reads.as === 'keyword'
                ? `\`${alias.reads.keyword}\``
                : // `an assume clause`, but `a require clause`: the string is
                  // read inside a sentence, and the article is chosen on the
                  // word rather than on the backtick in front of it.
                  `${alias.reads.role === 'assume' ? 'an' : 'a'} \`${alias.reads.role}\` clause`,
            note: alias.note,
          }
        : null,
      readBySpelling: bySpelling ? { package: STATEMENT_KIND_PACKAGE } : null,
      ...(rivals ? { ambiguousBetween: rivals.map((r) => model.qualifiedName(r.id)) } : {}),
    });
  }
  return out;
}

/** {@link keywordUsesOn} for a caller holding an id. */
export function keywordUsesOf(model: Model, id: ElementId): KeywordUse[] {
  const el = model.get(id);
  return el ? keywordUsesOn(model, el) : [];
}

/**
 * Every contract in the user's model, with the census of what was excluded.
 *
 * The exclusion figures are not decoration: every other report in this
 * repository states its own, because a number that silently drops a population
 * is a number nobody can check. Here they answer the two questions a reader of
 * an empty inventory asks first — was my requirement dropped as library
 * content, and was it dropped because somebody tagged it `#prose`?
 */
export function contractReport(model: Model, opts: ContractReportOptions = {}): ContractReport {
  const reading = pathValuesNested(model);
  return asReported(reading, contractsRead(reading, askedOf(reading, opts)));
}

function contractsRead(model: Model, opts: ContractReportOptions = {}): ContractReport {
  const scoped = inScope(model, opts.scopeId);
  const keywords = opts.keywords === true ? keywordUses(model, scoped) : [];
  const contracts = contractsOf(model).filter((c) => scoped(c.id));
  const guarantees = contracts.flatMap((c) => c.guarantees);
  const subjects = new Set(
    contracts
      .map((c) => (c.subject ? subjectKey(c.subject) : null))
      .filter((s): s is string => s !== null),
  );
  // Scoped like everything else in the report. A census taken over the whole
  // model beside a listing taken over one package answers two questions in one
  // block, and a reader has no way to tell which of the two a line belongs to.
  const requirementShaped = model
    .all()
    .filter(
      (el) =>
        (el.eClass === 'RequirementDefinition' || el.eClass === 'RequirementUsage') &&
        scoped(el.id),
    );
  return {
    contracts,
    total: contracts.length,
    subjects: subjects.size,
    // A usage that inherits its definition's clauses HAS a body; it does not
    // own one. Counting it here would say "prose only" about a requirement with
    // a constraint.
    noFormalClause: contracts.filter(
      (c) => c.assumptions.length + c.guarantees.length === 0 && c.clausesInheritedFrom.length === 0,
    ).length,
    guaranteesQfLra: guarantees.filter((g) => g.fragment === 'qf-lra').length,
    guaranteesQfNra: guarantees.filter((g) => g.fragment === 'qf-nra').length,
    guaranteesUnsupported: guarantees.filter((g) => g.encodable !== true).length,
    assumptions: contracts.reduce((n, c) => n + c.assumptions.length, 0),
    clauseInheritance: clauseInheritanceCensus(model, contracts),
    nonNormativeExcluded: requirementShaped.filter(
      (el) => isUserModelElement(model, el) && isNonNormativeStatement(model, el.id),
    ).length,
    libraryExcluded: requirementShaped.filter((el) => el.attrs.isLibrary === true).length,
    implicitExcluded: requirementShaped.filter(
      (el) => el.attrs.isLibrary !== true && !isUserModelElement(model, el),
    ).length,
    keywords,
    keywordsAsked: opts.keywords === true,
    diagnostics: numbered([
      ...verificationFindings(model, contracts, scoped),
      ...keywordFindings(keywords),
    ]),
  };
}

/**
 * The key two contracts share when they are about the SAME subject.
 *
 * On the resolved type's element id rather than on its printed name: two
 * packages may each declare a `part def Sys`, and a census keyed on
 * `"u"` + `Sys` reports one subject where the model has two. The separator is
 * the NUL escape `\0` rather than a literal NUL byte, which would make this
 * file BINARY to git and to grep. The display strings
 * are the fallback for a subject the standard supplies (`Case::result`), which
 * resolves to no element in the user's file.
 */
function subjectKey(subject: ContractSubject): string {
  return `${subject.name}\0${subject.typeId ?? subject.typeRef ?? ''}`;
}

/* ────────────────────────── the obligation report ────────────────────────── */

/** The worklist, with the histogram `--missing` prints. */
export interface ObligationReport {
  obligations: Obligation[];
  total: number;
  byRole: { axiom: number; premise: number; obligation: number };
  byStatus: Record<ObligationStatus, number>;
  /** The rows this lane would not decide: `no-formal-clause` + `not-encodable`. */
  missing: number;
  /** How many refused relations there are, by the gate that refused them. */
  refusedByReason: Record<string, number>;
  /** Whether the worklist was narrowed to the `--missing` rows. */
  missingOnly: boolean;
  /**
   * Whether a third-party `#precondition` / `#postcondition` was allowed to
   * file a row. Off by default, published so a consumer reading the worklist
   * back can tell which of the two worklists it is holding.
   */
  fromKeywords: boolean;
  /**
   * How many rows a keyword actually filed — over the WHOLE worklist in scope,
   * like `total`, `byRole` and `byStatus`, and unlike the possibly narrowed
   * {@link obligations} listing.
   *
   * Published rather than left to the caller because the caller got it wrong:
   * counting the listing under `--missing` printed "0 row(s) filed by a
   * keyword" on a report whose own histogram counted the premise that keyword
   * filed and whose own diagnostic named it. One report contradicting itself in
   * three lines is worse than not printing the figure at all.
   */
  filedByKeyword: number;
  diagnostics: Diagnostic[];
}

/**
 * The worklist over a model, or over one element of it.
 *
 * `missing` counts the rows this lane would NOT decide even with every solver
 * installed, and it is the figure §6 calls the deliverable that measures
 * encodability. It is reported whether or not the caller asked for the narrowed
 * listing, so a reader who did not pass `--missing` still learns how much of
 * their model is out of reach.
 */
export function obligationsReport(model: Model, opts: ObligationOptions = {}): ObligationReport {
  const reading = askedReading(model);
  return asReported(reading, obligationsRead(reading, askedOf(reading, opts)));
}

function obligationsRead(model: Model, given: ObligationOptions = {}): ObligationReport {
  const opts = { places: true, ...given };
  const scoped = inScope(model, opts.scopeId);
  const obligations = sayingTheTag(model, worklistOf(model, opts));
  // The histogram is over the WHOLE worklist in scope, never over the narrowed
  // listing: a `--missing` run that reported "2 of 2 missing" would be true of
  // its own filter and false of the model.
  const all = opts.missing ? worklistOf(model, { ...opts, missing: false }) : obligations;
  const byStatus: Record<ObligationStatus, number> = {
    open: 0,
    discharged: 0,
    stale: 0,
    'no-formal-clause': 0,
    'not-encodable': 0,
  };
  for (const o of all) byStatus[o.status]++;
  const refusedByReason: Record<string, number> = {};
  for (const o of all) {
    if (o.encodable === true) continue;
    const reason = (o.encodable as Refusal).reason;
    refusedByReason[reason] = (refusedByReason[reason] ?? 0) + 1;
  }
  return {
    obligations,
    total: all.length,
    byRole: {
      axiom: all.filter((o) => o.role === 'axiom').length,
      premise: all.filter((o) => o.role === 'premise').length,
      obligation: all.filter((o) => o.role === 'obligation').length,
    },
    byStatus,
    missing: byStatus['no-formal-clause'] + byStatus['not-encodable'],
    refusedByReason,
    missingOnly: opts.missing === true,
    fromKeywords: opts.fromKeywords === true,
    filedByKeyword: all.filter((o) => o.provenance).length,
    diagnostics: numbered([
      ...verificationFindings(model, contractsOf(model).filter((c) => scoped(c.id)), scoped),
      // Only the keywords that actually MOVED a row. `contracts --keywords` is
      // the inventory; a worklist reports the vocabulary it acted on, and
      // saying nothing here would be this lane letting a foreign spelling
      // change what must be shown in silence.
      ...contributingKeywordFindings(all),
    ]),
  };
}

/** The clauses of a requirement that no run reads because of a `#prose` or `#prompt` tag, and where the tag is. */
export interface ClausesUnderTag {
  /** The clauses as written: those the tag named here leaves out. */
  expressions: string[];
  kind: 'prose' | 'prompt';
  /** The tagged element: a package or an element around the requirement, or the clause itself. */
  tagged: ContractRef;
  /** Is the tag on the clause itself? */
  onClause: boolean;
}

/**
 * The untagged requirements with a clause that a tag leaves out: the requirement stands in a `#prose package`, or its
 * clause carries the tag. Such a requirement has a clause, and a report that calls it text alone is wrong about the file.
 */
export function clausesUnderTag(model: Model): Map<ElementId, ClausesUnderTag> {
  const out = new Map<ElementId, ClausesUnderTag>();
  for (const { statement, kind, clauses } of taggedStatements(model)) {
    for (const clause of clauses) {
      const expression = writtenModel(model).get(clause.id)?.attrs.expression;
      if (typeof expression !== 'string' || expression.trim() === '') continue;
      const owner = model.ancestors(clause.id).find((a) => isRequirement(a.eClass));
      if (owner === undefined || isNonNormativeStatement(model, owner.id)) continue;
      const known = out.get(owner.id);
      const onClause = statement.id === clause.id;
      if (known === undefined) out.set(owner.id, { expressions: [expression.trim()], kind, tagged: statement, onClause });
      // A clause left out by another tag is not named under this one.
      else if (known.kind === kind && known.onClause === onClause && (onClause || known.tagged.id === statement.id)) known.expressions.push(expression.trim());
    }
  }
  return out;
}

/** Why the clauses of {@link clausesUnderTag} are not judged, as the end of a sentence that begins with the requirement. */
export function underTagSentence(t: ClausesUnderTag): string {
  const n = t.expressions.length;
  const has = `has ${n === 1 ? 'a clause' : `${n} clauses`}, ${t.expressions.map((e) => `\`${collapsedText(e)}\``).join(' and ')}, not judged because `;
  return t.onClause
    ? `${has}${n === 1 ? 'it is' : 'they are'} tagged \`#${t.kind}\``
    : `${has}${t.tagged.qualifiedName} around it is tagged \`#${t.kind}\``;
}

/** The worklist of `model`, each requirement asked of who it is asked of ({@link askedRows}). */
function worklistOf(model: Model, opts: ObligationOptions): Obligation[] {
  return [...withinBudget(model, askedIn(model, opts), opts.maxInstanceGoals)];
}
function askedIn(model: Model, opts: ObligationOptions): readonly Obligation[] {
  const rows = obligationsOf(model, opts);
  if (opts.scopeId === undefined && opts.missing !== true) return askedRows(model, rows);
  // Who is asked is told by the whole of it: what satisfies a requirement may be written elsewhere.
  const all = obligationsOf(model, { ...opts, scopeId: undefined, missing: false });
  const asked = askedRows(model, all);
  if (asked === all) return rows;
  const has = new Set(asked);
  const listed = new Set(rows.map((r) => r.element.id));
  const filed = new Set(all.map((r) => r.element.id));
  const gone = new Set(all.filter((r) => !has.has(r) && listed.has(r.element.id)).map((r) => r.element.id));
  const scoped = inScope(model, opts.scopeId);
  // One that is asked elsewhere alone is listed as it is asked there, and so is one that is not told.
  const isInstead = ({ instance, element }: Obligation): boolean => instance !== undefined && (gone.has(instance.baseId) || (!filed.has(element.id) && scoped(instance.baseId)));
  return asked.filter((r) => listed.has(r.element.id) || (isInstead(r) && (opts.missing !== true || r.encodable !== true)));
}

/**
 * The worklist, with the sentence of each requirement whose clause a tag leaves out saying so. The row itself is as filed:
 * nothing is encoded, and the run is as undecided as before. The rows are changed in place, because what reuses a
 * worklist knows it by its identity.
 */
function sayingTheTag(model: Model, rows: Obligation[]): Obligation[] {
  if (!rows.some((r) => r.status === 'no-formal-clause')) return rows;
  const left = clausesUnderTag(model);
  for (const row of rows) {
    if (row.status !== 'no-formal-clause' || row.encodable === true || row.requirement === null) continue;
    const t = left.get(row.requirement.id);
    if (t !== undefined) row.encodable = { ...row.encodable, detail: `the requirement ${underTagSentence(t)}` };
  }
  return rows;
}

/* ─────────────────────────────── diagnostics ─────────────────────────────── */

/** A finding before it is given its place in the lane's one numbering. */
type Finding = Omit<Diagnostic, 'id' | 'ruleId' | 'source'>;

/**
 * One numbering and one source for whatever produced the findings.
 *
 * Two producers that each numbered from zero would publish two `verification#0`
 * rows in one report, and a consumer keying on the id would silently keep one
 * of them.
 */
function numbered(findings: readonly Finding[]): Diagnostic[] {
  return findings.map((d, i) => ({
    id: `verification#${i}`,
    ruleId: 'verification',
    source: 'verification',
    ...d,
  }));
}

/**
 * What the inventory noticed: a third-party spelling, a keyword that names
 * nothing, and one two imports answer to.
 *
 * Both INFO, and neither is a defect in the model. A foreign keyword is a file
 * written for another tool, which is the case this reader exists for; a keyword
 * that names nothing may be a misspelling, or a vocabulary the file simply
 * never imports. Emitted only when the inventory was asked for, so a keyword
 * can never change what `npm run check` says about a file.
 */
function keywordFindings(uses: readonly KeywordUse[]): Finding[] {
  const out: Finding[] = [];
  for (const use of uses) {
    if (use.origin === 'foreign' && use.foreign) {
      out.push({
        severity: 'info',
        message: `\`#${use.keyword}\` on ${use.element.qualifiedName} is ${use.foreign.note}.`,
        elementId: use.element.id,
        elementName: use.element.qualifiedName,
        code: 'verification/foreign-keyword',
        hint: `It is read as ${use.foreign.readAs} only where a command asks for it (\`obligations --from-keywords\`); this row is an inventory and changes no obligation.`,
      });
      // The spelling is read by the alias table either way, but what it NAMES in the model is ambiguous, and a reader
      // told only the foreign reading would take the keyword to name one of their two definitions.
      if (use.ambiguousBetween) {
        out.push({
          severity: 'info',
          message: `\`#${use.keyword}\` on ${use.element.qualifiedName} is ambiguous: ${use.ambiguousBetween.join(' and ')} both answer to it.`,
          elementId: use.element.id,
          elementName: use.element.qualifiedName,
          code: 'verification/keyword-ambiguous',
          hint: `Write the keyword qualified or import only one of the packages. It names neither meanwhile, whichever import comes first; the third-party spelling is still read as ${use.foreign.readAs} where a command asks for it.`,
        });
      }
    } else if (use.origin === 'ambiguous' && use.ambiguousBetween) {
      out.push({
        severity: 'info',
        message: `\`#${use.keyword}\` on ${use.element.qualifiedName} is ambiguous: ${use.ambiguousBetween.join(' and ')} both answer to it.`,
        elementId: use.element.id,
        elementName: use.element.qualifiedName,
        code: 'verification/keyword-ambiguous',
        hint: 'Write the keyword qualified (`#SysproseVerification::exceptional`) or import only one of the packages. It is read as no tag meanwhile, whichever import comes first.',
      });
    } else if (use.origin === 'unresolved') {
      out.push({
        severity: 'info',
        message: `\`#${use.keyword}\` on ${use.element.qualifiedName} resolves to no metadata definition in scope.`,
        elementId: use.element.id,
        elementName: use.element.qualifiedName,
        code: 'verification/keyword-names-nothing',
        hint: 'Declare or import the `metadata def` the keyword names — `import SysproseVerification::*;` for the one this tool ships — or correct the spelling. The keyword is kept in the file either way, and `npm run check` does not judge it.',
      });
    }
  }
  return out;
}

/**
 * The keywords that actually filed a row, for the worklist that let them.
 *
 * Keyed on the rows rather than on the model, because that is the claim being
 * made: not "this file carries a foreign keyword" (the inventory's job) but
 * "this foreign keyword moved this relation into the worklist". One finding per
 * contributing row, so a reader can match each of them to a line above it.
 */
function contributingKeywordFindings(rows: readonly Obligation[]): Finding[] {
  const out: Finding[] = [];
  for (const row of rows) {
    if (!row.provenance) continue;
    out.push({
      severity: 'info',
      message: `\`#${row.provenance.keyword}\` on ${row.element.qualifiedName} filed this ${row.role} — it is ${row.provenance.note}.`,
      elementId: row.element.id,
      elementName: row.element.qualifiedName,
      code: 'verification/foreign-keyword',
      hint: 'Drop `--from-keywords` and the row goes back to what the notation says it is; write the standard construct (`assume constraint` / `require constraint`) and no keyword is needed at all.',
    });
  }
  return out;
}


/** The metaclasses that own a body the standard admits `assume`/`require` in. */
const CLAUSE_HOSTS = new Set([
  'RequirementDefinition',
  'RequirementUsage',
  'CaseDefinition',
  'CaseUsage',
  'UseCaseDefinition',
  'UseCaseUsage',
  'VerificationCaseDefinition',
  'VerificationCaseUsage',
]);

/**
 * What this lane noticed, as diagnostics nothing writes back into the file.
 *
 * All three are INFO. None of them is a defect in the model: an unsupported
 * expression is a limit of this tool, a contract with no guarantee may be a
 * requirement still being written, and a clause in an action body is notation
 * Sysprose accepts that the standard's `ActionBodyItem` does not admit. They
 * are reported so a reader is never left to infer any of the three from a
 * silence, and they carry `source: 'verification'` so a consumer can filter the
 * whole lane without parsing the code string.
 *
 * `scoped` is the SAME predicate the report's figures use. A finding about an
 * element outside `--element` is a finding about a model the reader did not
 * ask about, printed under a heading that says the report was narrowed.
 */
function verificationFindings(
  model: Model,
  contracts: readonly Contract[],
  scoped: (id: ElementId) => boolean,
): Finding[] {
  const out: Finding[] = [];
  const add = (d: Finding): void => {
    out.push(d);
  };

  for (const contract of contracts) {
    for (const clause of [...contract.assumptions, ...contract.guarantees]) {
      if (clause.encodable === true) continue;
      const refusal = clause.encodable;
      add({
        severity: 'info',
        message: `\`${clause.expression}\` is outside the fragment this lane encodes: ${refusal.detail}.`,
        elementId: clause.id,
        elementName: clause.qualifiedName,
        code: 'verification/unsupported-expression',
        hint: `The relation is listed with its reason rather than dropped; nothing is claimed about it. Rewrite it inside the fragment, or expect \`${refusal.reason}\` in the \`obligations --missing\` histogram.`,
      });
    }
    // …and inherits none. The row four lines above this finding may now list a
    // guarantee the element did not write, and telling that reader the element
    // "guarantees nothing" would contradict the disclosure printed over it in
    // the same report. The finding is about a contract with nothing to show;
    // an inherited guarantee is something to show, filed on the general type.
    if (
      contract.assumptions.length > 0 &&
      contract.guarantees.length === 0 &&
      !contract.inheritedClauses.some((c) => c.role === 'require')
    ) {
      add({
        severity: 'info',
        message: `"${contract.declaredName ?? contract.qualifiedName}" assumes ${contract.assumptions.length} thing(s) and guarantees nothing, so there is nothing to show.`,
        elementId: contract.id,
        elementName: contract.qualifiedName,
        code: 'verification/contract-no-guarantee',
        hint: 'Add a `require constraint { … }` clause stating what the requirement guarantees, or read the assumptions as context rather than as an obligation.',
      });
    }
  }

  for (const el of model.all()) {
    if (!isUserModelElement(model, el) || !scoped(el.id)) continue;
    if (el.eClass !== 'ConstraintUsage') continue;
    const role = el.attrs.requirementRole;
    if (role !== 'assume' && role !== 'require') continue;
    const owner = el.ownerId != null ? model.get(el.ownerId) : undefined;
    if (!owner) continue;
    // A clause inside a case objective is where the standard puts it; a clause
    // on a requirement is its home. Anywhere else — an action body being the
    // case that actually parses today — the notation is this tool's, not the
    // specification's.
    if (CLAUSE_HOSTS.has(owner.eClass)) continue;
    if (owner.eClass === 'ConstraintUsage' && owner.attrs.requirementRole === 'objective') continue;
    add({
      severity: 'info',
      message: `\`${role} constraint\` is written in the body of ${withArticle(readableHost(owner.eClass))}, which Sysprose accepts and the standard's \`ActionBodyItem\` does not admit.`,
      elementId: el.id,
      elementName: model.qualifiedName(el.id),
      code: 'verification/nonstandard-clause-location',
      hint: 'The standard writes a behaviour precondition as `assert constraint precondition { … }`, as a `guard` on the incoming transition, or as a requirement whose `subject` is the behaviour; `contracts` reads all three.',
    });
  }

  return out;
}

/** `a part def`, but `an action def` — the message is a sentence a person reads. */
function withArticle(noun: string): string {
  return `${'aeiou'.includes(noun[0]?.toLowerCase() ?? '') ? 'an' : 'a'} ${noun}`;
}

/** The metaclass, in the words the notation writes it with. */
function readableHost(eClass: string): string {
  switch (eClass) {
    case 'ActionDefinition':
      return 'action def';
    case 'ActionUsage':
    case 'WhileLoopActionUsage':
    case 'ForLoopActionUsage':
      return 'action';
    case 'StateDefinition':
      return 'state def';
    case 'StateUsage':
      return 'state';
    case 'PartDefinition':
      return 'part def';
    case 'PartUsage':
      return 'part';
    default:
      return eClass;
  }
}

/* ══════════════════════════════ verify ═══════════════════════════════════ */

/**
 * `verify` — the only function in this module that reaches a verdict.
 *
 * READ THE EXIT CONTRACT FIRST (`VERIFY_EXIT_CODES` in
 * `scripts/lib/sysprose-spec.ts`, and §2 of the plan). It is the third
 * exit-code contract in this repository and it does not resemble the other two:
 * **1 means refuted**, not "the model did not load cleanly", and **every
 * inconclusive is 2**. A consumer that branched on `sysprose`'s reporting
 * contract here would read a refutation as a parse failure.
 *
 * THE FOUR RULES THIS FUNCTION EXISTS TO ENFORCE, each of which was won at some
 * cost and none of which may be relaxed by a later engine:
 *
 *  1. **A missing solver is never a green build.** `--engine auto` resolves to
 *     `smt` when a backend loads and otherwise emits `verification/tool-absent`
 *     for every obligation ⇒ inconclusive ⇒ exit 2. It NEVER falls back to the
 *     literal engine. A point evaluation is only ever green when it was asked
 *     for by name.
 *  2. **`--allow-inconclusive` is scoped over CODES, not over prose.** It lowers
 *     2 → 0 for {@link ALLOW_INCONCLUSIVE_CODES} and nothing else: never
 *     `tool-absent`, never `vacuous`, never `design-admitted`, and never over a
 *     violation — exit 1 beats it.
 *  3. **The verdict facet is written for two claims only.** `proved` ⇒ `pass`,
 *     `refuted` ⇒ `fail`; everything else writes `inconclusive` and puts the
 *     finer claim in the record. `discharged` is a different question from
 *     `verdict`, and the two are separate fields here for exactly that reason:
 *     under `--engine literal` a `holds-at-values` row IS discharged (the
 *     reader asked for a point evaluation) and its facet is still `inconclusive`.
 *  4. **Vacuity is inconclusive, always, and no flag launders it.** It is this
 *     plan's one declared deviation from the standard's
 *     `allTrue(assumptions) implies allTrue(constraints)` reading (§6, §8.4.17),
 *     recorded in `docs/CONFORMANCE.md`, and it exits 2 with and without
 *     `--allow-inconclusive`.
 */

/** Which engine decides. `auto` picks `smt` when a backend loads, else nothing. */
export type VerifyEngine = 'literal' | 'smt';
export type VerifyEngineOption = 'auto' | VerifyEngine;

/** How a run may be narrowed, and what it is allowed to forgive. */
export interface VerifyOptions {
  /** Default `auto`, which never silently downgrades to `literal`. */
  engine?: VerifyEngineOption;
  /**
   * Feature values to release, by qualified name — an SMT-engine option.
   *
   * The literal engine evaluates AT the model's values, so there is nothing for
   * it to free: asking is a programming error and throws rather than being
   * accepted and ignored. `--free` is also two-sided by rule (§3.4): a freed
   * feature unbounded on either side yields `inconclusive`, never `refuted`.
   */
  free?: readonly string[];
  /** Lower 2 → 0 for the undecided codes only. Never for a violation. */
  allowInconclusive?: boolean;
  /**
   * `allowInconclusive` does not forgive a requirement with no clause to check (prose only): nobody can decide it, whatever
   * engine or time it is given, so a run over it is exit 2. Without `allowInconclusive` it is exit 2 already. With or
   * without it, a requirement whose own text stands over inherited clauses alone is exit 2 ({@link VerifyReport.ownTextOnly}).
   */
  requireClauses?: boolean;
  /** Restrict to obligations at or under this element. */
  scopeId?: ElementId;
  /**
   * The per-check budget in milliseconds — an SMT-engine option.
   *
   * No check in this lane is unbounded and there is no spelling for "no
   * timeout": `src/semantics/smt/z3-bridge.ts` refuses a non-finite or
   * non-positive budget rather than repairing it. The budget is recorded in
   * every record's `flags`, because "unknown after 5000 ms" and "unknown after
   * 50 ms" are different statements about the same model.
   */
  timeoutMs?: number;
  /**
   * Raise the vacuity row from an info line to `verification/vacuous-property`,
   * an ERROR — and change nothing else.
   *
   * §2 is explicit that this flag does **not** move the exit code: vacuity is
   * inconclusive ⇒ exit 2 with it and without it. What it changes is how loud
   * the row is, so a vacuity that was easy to scroll past becomes a finding.
   */
  strictVacuity?: boolean;
  /** The file's bytes, so the record binds the text as well as the graph. */
  sourceText?: string;
  /** The command a reader could re-run, recorded in every record. */
  producedBy?: string;
  /**
   * Judge ONE verification case: report only its obligations, and let its
   * verdict decide the run.
   *
   * The model is still judged WHOLE — every axiom the file states stays in the
   * proof context — and only the REPORT is narrowed, to the obligations of the
   * requirements this case verifies. Narrowing the worklist instead would drop
   * the feature values and `assert constraint` bodies the case's own obligation
   * stands on, and a proof under a context the reader did not remove is a proof
   * about a different model.
   */
  caseId?: ElementId;
}

/**
 * The inconclusive codes `--allow-inconclusive` may lower to 0.
 *
 * Stated as a SET of codes rather than as a sentence, so every gate in the plan
 * can be read against it mechanically. `verification/timeout` is not emitted
 * until the SMT engine lands; it is listed now because the flag's scope is part
 * of the exit contract and a scope that grew quietly with each new engine would
 * be no scope at all.
 */
export const ALLOW_INCONCLUSIVE_CODES: ReadonlySet<string> = new Set([
  'verification/timeout',
  'verification/unsupported-construct',
]);

/** What one obligation came to, and everything a reader needs to argue with it. */
export interface ObligationVerdict {
  requirement: ContractRef | null;
  shortId: string;
  clause: ContractRef;
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  /** The canonical identity of the relation — never an element id. */
  obligationDigest: string;
  claim: EvidenceClaim;
  /** On `holds-at-default`: each default the row rests on, and who has another value. */
  atDefault?: AtDefault[];
  /** The FACET: `pass` only for `proved`, `fail` only for `refuted`. */
  verdict: EvidenceVerdict;
  /**
   * Did the engine that was asked for discharge the relation? A {@link tautology} is one it did, and says nothing about
   * the design: the run counts it in {@link VerifyReport.tautologies} and not in {@link VerifyReport.discharged}.
   */
  discharged: boolean;
  /** The `verification/*` code, for any row that is not decided. */
  code: string | null;
  /** Was this row's contribution to the exit code lowered by `--allow-inconclusive`? */
  forgiven: boolean;
  detail: string;
  /** The assumptions, evaluated before the guarantee. */
  premises: PremiseReading[];
  /**
   * The point, scope or bound the claim holds within.
   *
   * For a point evaluation its `si` slot carries the two magnitudes the
   * comparison was actually made on. That is not decoration: a DERIVED feature
   * stores whatever its own equation produced (uav.endurance stores 0.7877 —
   * hours — beside a requirement written in `[min]`), so a witness read on its
   * own reads as refuting the claim it stands under. The SI pair is the only
   * place a reader can see 2835.7 s against 2700 s and agree with the verdict.
   */
  bound: EvidenceBound;
  /** The model's own values for the features the relation reads. */
  bindings: ValueBinding[];
  /**
   * The solver's own witness, exactly as z3 wrote it, in STORED magnitudes.
   *
   * Empty for the literal engine and for every row no check answered `sat` on.
   * It is kept beside {@link bindings} rather than folded into it because the
   * two are different facts: `bindings` is what the MODEL says, and under
   * `--free` this is what the SOLVER chose. A record that presented the second
   * as the first would say the model contains a value it does not.
   */
  witness: WitnessValue[];
  /**
   * `check(¬G)` alone was unsat: the goal is true of every model.
   *
   * Still `proved` — it is — and FLAGGED, because `x == x` is not evidence
   * about a design: a run with one is exit 2. False for every row that was not proved.
   */
  tautology: boolean;
  /**
   * The `:named` labels of the unsat core the solver returned for THIS proof,
   * sorted — `verify --why` is what prints them.
   *
   * Empty for every row that is not `proved`, and for the literal engine, which
   * asks no solver anything. What it is NOT is the set of axioms the claim
   * depends on: see {@link CORE_SUFFICIENCY_NOTE}, the sentence that has to be
   * printed with it, and note that a `side:` member shares its qualified name
   * with the axiom it guards — a reader deduplicating by name loses a real
   * proof dependency.
   */
  core: readonly string[];
  /**
   * The four axiom counts behind that core, or `null` where no script was built.
   *
   * `--json` only on the text path: it is a census, and §2.5's rule is that a
   * feature reports on its own usefulness inside the payload rather than in a
   * sentence nobody can aggregate.
   */
  axiomCensus: AxiomCensus | null;
}

/** What a run came to, with the arithmetic behind its exit code. */
export interface VerifyReport {
  /** What the caller asked for. */
  engineAsked: VerifyEngineOption;
  /** What it resolved to. `auto` resolves to `smt`, never to `literal`. */
  engine: VerifyEngine;
  /** True when the resolved engine could not run at all — every row is `tool-absent`. */
  toolAbsent: boolean;
  results: (ObligationVerdict & Answered)[];
  /** How many {@link results} say yes, no and undecided. */
  answers: AnswerCounts;
  /** Discharged non-vacuously by the engine that was asked for, {@link tautologies} left out. */
  discharged: number;
  /**
   * Rows proved because their clause is true of every model (`d.mass <= d.mass`). Neither discharged nor undecided: a run
   * with one is exit 2, and `--allow-inconclusive` does not forgive it. The solver finds them; the literal engine does not.
   */
  tautologies: number;
  /** Refuted with every feature at its model value. Nothing else is exit 1. */
  violated: number;
  /** Everything undecided, including vacuous and tool-absent. */
  inconclusive: number;
  /** Refutations obtained under `--free`: a design the model admits, exit 2. */
  designAdmitted: number;
  /** How many inconclusive rows `--allow-inconclusive` lowered. */
  forgiven: number;
  /** How many rows were vacuous — the figure the deviation register is about. */
  vacuous: number;
  exitCode: 0 | 1 | 2;
  allowInconclusive: boolean;
  free: string[];
  /** The per-check budget the SMT engine ran under, or `null` when none did. */
  timeoutMs: number | null;
  /**
   * Requirements with a text of their own whose clauses are all inherited: `Tight :> Base` says "no more than 15 kg" and
   * takes Base's 30. The clause is judged on the row of the one that states it; what this text says is judged nowhere.
   * Present when there is one. Under `requireClauses` such a requirement is exit 2.
   */
  ownTextOnly?: { requirement: ContractRef; clausesFrom: ContractRef[] }[];
  /**
   * The statements tagged `#prose` or `#prompt` this run judged nothing of. Present when there is one. Under `caseId`, the
   * ones that case verifies. They change no exit code; one that has a clause or a `satisfy` link is also a warning
   * ({@link TAGGED_NOT_JUDGED_CODE}).
   */
  leftOut?: TaggedStatement[];
  /** Was the vacuity row raised to an error? It changes no exit code (§2). */
  strictVacuity: boolean;
  modelVersion: ModelVersion;
  /** One record per obligation, ready to write with `--record`. */
  records: EvidenceRecord[];
  /**
   * The verification cases this model declares, each with a computed verdict.
   *
   * ALWAYS PRESENT, and empty for a model that declares none — which is why
   * adding it moved no verdict in the corpus: `cases.exitCode` is 0 over an
   * empty list, so a file with no verification case is decided by its
   * obligations exactly as it was before. What it CAN move is a file that has
   * one: a case whose method this tool does not perform is exit 2 however
   * cleanly every obligation under it was discharged, because a verdict was
   * never given for it.
   */
  cases: Omit<VerificationCaseReport, 'cases'> & { cases: (VerificationCaseVerdict & Answered)[]; answers: AnswerCounts };
  diagnostics: Diagnostic[];
}

/** The claim each engine accepts as a discharge. Nothing else counts. */
const DISCHARGES: Record<VerifyEngine, ReadonlySet<EvidenceClaim>> = {
  // A point evaluation is green only because the reader named it.
  literal: new Set<EvidenceClaim>(['holds-at-values', 'holds-at-default']),
  smt: new Set<EvidenceClaim>(['proved', 'holds-at-default']),
};

/** What the literal engine's outcome is called, and under which code. */
const LITERAL_CLAIM: Record<LiteralOutcome, { claim: EvidenceClaim; code: string | null }> = {
  'holds-at-values': { claim: 'holds-at-values', code: null },
  // ONE CODE FOR BOTH ENGINES' REFUTATIONS. It arrives with the SMT engine and
  // is fitted here in the same commit, because a violation is a violation
  // whichever engine found it and the exit contract is stated over codes: with
  // `null` here the loudest verdict this lane can reach was the only row that
  // filed no diagnostic at all, so a consumer reading `diagnostics` saw every
  // undecided row and no failure. What differs between the engines is the
  // CLAIM's strength — a point evaluation refutes at the model's values, the
  // solver refutes over everything the axioms admit — and `detail` says which.
  refuted: { claim: 'refuted', code: 'verification/refuted' },
  // Vacuity is its own claim, not a flavour of inconclusive: the exit contract
  // treats it as undecided, and the register treats it as a declared deviation.
  vacuous: { claim: 'vacuous', code: 'verification/vacuous-pass' },
  // The values do not determine the answer. NOT forgivable — this is precisely
  // the case §1's warning is about, where a constraint that quietly disappears
  // reads as one that holds.
  'not-evaluable': { claim: 'inconclusive', code: 'verification/not-evaluable' },
  // The construct is outside the fragment this lane encodes at all. Forgivable,
  // because it says nothing about whether the requirement holds.
  unsupported: { claim: 'inconclusive', code: 'verification/unsupported-construct' },
  // A relation over a value an `assert` the model holds false at its values
  // reaches: the point is one the model contradicts. The SMT engine's code for
  // the same model, which it files on every row of the file (on the rows whose
  // context holds the assert, where a gate refuses it); NOT forgivable.
  contradicted: { claim: 'inconclusive', code: 'verification/inconsistent-axioms' },
};

/**
 * What the SMT engine's outcome is called, and under which code.
 *
 * READ THE `null` ROWS FIRST: `proved` and `refuted` are the two DECIDED
 * outcomes, and only they may write a verdict facet. Everything else carries a
 * code, and the code — not the prose — is what the exit contract is written
 * over.
 *
 * Three of these codes are new in this commit and each names a way a proof can
 * be void rather than absent:
 *
 *  - `verification/inconsistent-axioms`: `check(A)` was unsat, so every
 *    negation over that context is unsat and every "proof" from it is a proof
 *    from a contradiction. Never forgiven — a contradictory model is a finding,
 *    not an undecided obligation.
 *  - `verification/vacuous`: `A ∧ P` was unsat. The literal engine's sibling is
 *    `verification/vacuous-pass` (an assumption FALSE AT THE VALUES); this one
 *    is the stronger statement that no assignment at all satisfies the
 *    premises, and the two are kept apart because a reader acts on them
 *    differently. Both are the plan's one declared deviation from the
 *    standard's `allTrue(assumptions) implies allTrue(constraints)` reading,
 *    both are inconclusive, and no flag launders either.
 *  - `verification/free-variable-unbounded`: a freed feature the context does
 *    not confine on both sides. BLOCKING, and never `refuted` — it is the rule
 *    that stops the flagship example printing `cruisePower = -1 W` as a
 *    counterexample.
 *
 * `verification/refuted` is the one code on a DECIDED row. It exists because a
 * violation is the thing this lane is for, and a consumer filtering the lane's
 * diagnostics had no way to see one: every other row carried a code and the
 * refutation carried `null`, so the loudest verdict in the run was the only one
 * absent from the diagnostic list.
 */
const SMT_CLAIM: Record<SmtOutcome, { claim: EvidenceClaim; code: string | null }> = {
  proved: { claim: 'proved', code: null },
  refuted: { claim: 'refuted', code: 'verification/refuted' },
  'design-admitted': { claim: 'design-admitted', code: 'verification/design-admitted' },
  vacuous: { claim: 'vacuous', code: 'verification/vacuous' },
  'axioms-inconsistent': { claim: 'inconclusive', code: 'verification/inconsistent-axioms' },
  'free-unbounded': { claim: 'inconclusive', code: 'verification/free-variable-unbounded' },
  timeout: { claim: 'inconclusive', code: 'verification/timeout' },
  'witness-unconfirmed': { claim: 'inconclusive', code: 'verification/not-evaluable' },
  unsupported: { claim: 'inconclusive', code: 'verification/unsupported-construct' },
  'not-evaluable': { claim: 'inconclusive', code: 'verification/not-evaluable' },
};

/**
 * The code `--strict-vacuity` promotes a vacuity row to.
 *
 * ONE code for both engines' vacuity, because the flag's promise is about the
 * READER — "a vacuity you could scroll past becomes a finding" — and a reader
 * who has to know which engine ran to know which error to grep for has not been
 * given a finding. It changes the code and the severity and NOTHING else: the
 * claim stays `vacuous`, the row stays undecided, and the exit code stays 2
 * (§2, and asserted in the L8 corpus with and without the flag).
 */
const STRICT_VACUITY_CODE = 'verification/vacuous-property';

/**
 * The one code `consistency` writes back, declared beside the lane's other
 * verdict codes rather than inside the engine that emits it.
 *
 * It is an ERROR, and the two sets below are why it is spelled once: the
 * catalogue guard compares {@link VERIFICATION_ERROR_CODES} against the
 * `verification/*` entries `src/text/langium/diagnostic-codes.ts` marks
 * `error`, and {@link VERIFICATION_CODES} against every entry the catalogue
 * carries at all. A code named in one place and not the other is a code a
 * reader is shown and cannot look up.
 */
export const INCONSISTENT_REQUIREMENTS_CODE = 'verification/inconsistent-requirements';

/** A clause proved because it is true of every model: counted apart, and not a discharge. */
export const TAUTOLOGY_CODE = 'verification/tautology';

/** A statement tagged `#prose` or `#prompt` that has a clause or a `satisfy` link: the tag says it binds nothing, the rest says it does. */
export const TAGGED_NOT_JUDGED_CODE = 'verification/tagged-statement-not-judged';

/**
 * The codes this lane raises as WARNINGS: findings about the model that are not
 * refutations.
 *
 * Bound to the catalogue exactly as {@link VERIFICATION_ERROR_CODES} is, and by
 * the same test: `test/unit/diagnostic-codes.test.ts` asserts this set is
 * exactly the `verification/*` entries `src/text/langium/diagnostic-codes.ts`
 * marks `warning`, and that every remaining `verification/*` entry is `info`.
 * Three levels, one reading rule — error for a refuted obligation, warning for
 * a finding about the MODEL that refutes nothing, info for the tool saying what
 * it did not decide.
 */
export const VERIFICATION_WARNING_CODES: ReadonlySet<string> = new Set<string>([
  TAGGED_NOT_JUDGED_CODE,
  TAUTOLOGY_CODE,
  // Only the behaviour engine raises one today: an unreachable state, a dead
  // transition, a state nothing leaves, a set of configurations nothing leaves,
  // a choice the notation does not resolve, a guard nothing in the model
  // decides.
  ...BEHAVIOUR_WARNING_CODES,
]);

/**
 * The codes this lane raises as errors rather than as info lines.
 *
 * EXPORTED SO IT CAN BE BOUND TO THE CATALOGUE. It is a second statement of a
 * severity `src/text/langium/diagnostic-codes.ts` already carries, kept local
 * because `src/api` imports nothing from `src/text` and one severity lookup is
 * not a reason to open that edge — but a second copy that nothing compares is a
 * copy that drifts, so `test/unit/diagnostic-codes.test.ts` asserts this set is
 * exactly the `verification/*` entries the catalogue marks `error`. Edit either
 * one alone and that test goes red.
 */
export const VERIFICATION_ERROR_CODES: ReadonlySet<string> = new Set([
  // A violated requirement is a defect in the model, and the one thing this
  // lane exists to find. Every other code says what the tool did NOT decide.
  'verification/refuted',
  // Only ever present because `--strict-vacuity` asked for it.
  STRICT_VACUITY_CODE,
  // Its twin in the behaviour lane: only ever present because `--cover-required`
  // asked for a decided absence to spend the 1. It is ADDED beside
  // `verification/not-covered`, never substituted for it (§2.2).
  COVER_REQUIRED_CODE,
  // `check-behaviour --conformance`: a specialisation that does not preserve a run of its general is decided and
  // about the model.
  SPECIALISATION_CODE,
  // A requirement set nothing can satisfy is the same KIND of finding as a
  // refutation: decided, about the model, and never a limit of the tool. It is
  // an error for that reason and for one more — it is the only row `consistency`
  // exits 1 on, and a consumer filtering on severity has to see it.
  INCONSISTENT_REQUIREMENTS_CODE,
  // The two rows `refine` exits 1 on. A refinement obligation the solver
  // REFUTED is a decided finding about the architecture — the components admit
  // an implementation that breaks the system contract — and so is a component
  // assumption nothing connects: both are defects in the model rather than
  // limits of the tool, and both have to be visible to a consumer filtering on
  // severity. The other two codes of that command say what was NOT decided and
  // are info lines.
  REFINEMENT_FAILED_CODE,
  UNCONNECTED_ASSUMPTION_CODE,
  // And the third row that command exits 1 on: a `derive` or `refine` chain the
  // solver refuted. The same KIND of finding — decided, about the model — and
  // its own code because the fix is an edit to a requirement rather than to an
  // architecture.
  DERIVATION_NOT_REFINEMENT_CODE,
  // A `verdict = "pass"` facet over a record that did not prove anything. Both
  // artefacts are the tool's own, they contradict each other, and the
  // contradiction overstates — so it is a defect in the FILE, not a limit of
  // the tool, and it is the loudest thing `evidence-status` can find.
  VERDICT_OVERSTATES_EVIDENCE_CODE,
  // The row `fault-tree` exits 1 on: a sub-contract whose failure ALONE breaks
  // the top requirement. Decided, about the model, and the whole reason that
  // command exists — a decomposition whose obligation (3) is proved can still
  // have four of them, so it is a finding rather than a limit and a consumer
  // filtering on severity has to see it. The other rows of that command say
  // what was not enumerated and are info lines.
  SINGLE_POINT_OF_FAILURE_CODE,
]);

/**
 * Every `verification/*` code this lane can put in front of a reader.
 *
 * Derived rather than retyped, and exported so the catalogue guard can assert
 * that each one has an entry in `docs/DIAGNOSTIC-CODES.md`. The lane states its
 * contracts over code STRINGS — the scope of `--allow-inconclusive` above is a
 * set of them, and `verify --help` tells the reader to look them up — so a code
 * the catalogue cannot explain is a contract stated in a vocabulary the reader
 * has no dictionary for. `verification/timeout` was exactly that for a while.
 */
export const VERIFICATION_CODES: ReadonlySet<string> = new Set<string>([
  ...ALLOW_INCONCLUSIVE_CODES,
  ...Object.values(LITERAL_CLAIM)
    .map((v) => v.code)
    .filter((c): c is string => c !== null),
  ...Object.values(SMT_CLAIM)
    .map((v) => v.code)
    .filter((c): c is string => c !== null),
  STRICT_VACUITY_CODE,
  TAGGED_NOT_JUDGED_CODE,
  TAUTOLOGY_CODE,
  INCONSISTENT_REQUIREMENTS_CODE,
  'verification/tool-absent',
  'verification/design-admitted',
  // The two `evidence-status` names. They are declared in `./evidence`, beside
  // the function that emits them, and gathered here because this set is what
  // the catalogue guard reads: a code a reader is shown is a code the catalogue
  // must explain, whichever module raises it.
  CLAIMED_WITHOUT_EVIDENCE_CODE,
  VERDICT_OVERSTATES_EVIDENCE_CODE,
  // The three the case layer raises. Gathered from `src/semantics/verify.ts`
  // rather than retyped, for the same reason as the two above: the catalogue
  // guard reads this set, and a code spelled twice is a code that drifts.
  ...VERIFICATION_CASE_CODES,
  // The five `refine` raises, from `../semantics/refinement`. Three of them are
  // decided findings and two say what was not decided; all five are printed,
  // and a printed code the catalogue cannot explain is a contract stated in a
  // vocabulary the reader has no dictionary for.
  ...REFINEMENT_CODES,
  // And the ones `bounds` raises, from `../semantics/bounds`. Same rule again:
  // this set is what the catalogue guard reads, and the one code that is this
  // command's own — `verification/optimality-not-established` — is precisely a
  // contract stated over a code string, so the reader must have its entry.
  ...BOUNDS_CODES,
  // And the five `property-check`'s gates raise, from `./property`. A clause the
  // gates refuse is the FIRST `verification/*` code most agents will ever be
  // shown, since drafting comes before proving, so it had better be one the
  // catalogue explains.
  ...PROPERTY_CODE_SET,
  // The seven the behaviour engine raises, from `../semantics/mc/explore`. Same
  // rule again: this set is what the catalogue guard reads, and a lane with one
  // prefix has one list of codes whichever module emits them.
  ...BEHAVIOUR_CODES,
  // And the two `check-behaviour` adds on top of them, from
  // `../semantics/mc/patterns`: a property nobody could read, and an atom that
  // names nothing. Both are printed on a row a reader is asked to act on.
  ...PROPERTY_PATTERN_CODES,
  // And the ones `fault-tree` raises, from `../semantics/fault-tree`. Three of
  // the four are borrowed from the refinement lane on purpose — a vacuous
  // contract set is the same fact whichever command met it — and the fourth is
  // this command's own. Same rule as every set above: a printed code the
  // catalogue cannot explain is a contract stated in a vocabulary the reader
  // has no dictionary for.
  ...FAULT_TREE_CODES,
]);

/**
 * The sentence a `tool-absent` row prints, which names what is actually missing.
 *
 * ONE PROBE FOR THE WHOLE LANE. This module used to carry its own dynamic
 * import beside `src/semantics/smt/z3-bridge.ts`'s, which was honest while
 * there was no engine to drive the backend and is a second reading of one
 * switch now that there is: the CI job that asserts exit 2 under
 * `SYSPROSE_NO_Z3` (§5) and the suite that asserts an absent backend must mean
 * the same thing, and two readings of one environment variable is one reading
 * too many. `loadZ3()` answers both questions at once — a backend, or an
 * absence with the sentence a person can act on — and this function only
 * decides how that sentence is introduced and what a reader can do INSTEAD.
 *
 * The remedy is added here rather than left to the bridge because it is a fact
 * about this command, not about the loader: `--engine literal` is `verify`'s
 * other engine, and a bridge that named it would be a module telling its caller
 * which flag to type. Two of the three absence sentences do not carry it, and
 * the one that does is not made to say it twice.
 */
function toolAbsentDetail(load: Z3Load): string {
  if (!load.absent) {
    // Unreachable while the caller only asks for a sentence when the backend is
    // absent. Stated rather than thrown, because a `tool-absent` row that threw
    // would turn an honest inconclusive into a crash.
    return 'solver absent — the backend loaded, so this row should not exist';
  }
  const remedy =
    'Nothing in this run can decide this obligation; run `--engine literal` for a point ' +
    'evaluation at the model’s values, which is not a proof';
  return load.reason.includes('--engine literal')
    ? `solver absent — ${load.reason}`
    : `solver absent — ${load.reason}. ${remedy}`;
}

/**
 * A problem with what was ASKED of `verify`, not a finding about the model.
 *
 * A DISTINCT TYPE, so the caller can tell the two apart. `--free` naming
 * nothing is the reader's spelling, not a defect in this tool, and it reached
 * the terminal as `sysprose: internal error:` with four stack frames — which
 * tells a person the tool is broken when in fact their argument is. That is the
 * same defect class `scripts/sysprose.ts` already records as fixed for `--out`
 * naming a directory; the CLI re-raises this as its own `UsageError`, and the
 * reader gets one sentence and no stack.
 */
export class VerifyOptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerifyOptionError';
  }
}

/** The features a `--free` spelling could have named, for the sentence refusing one. */
function freeableSentence(rows: readonly Obligation[]): string {
  const all = freeableFeatures(rows);
  if (all.length === 0) return 'nothing — no relation in this model reads a feature at all';
  const shown = all.slice(0, 8);
  return shown.join(', ') + (all.length > shown.length ? `, and ${all.length - shown.length} more` : '');
}

/**
 * Verify every obligation in the model, and say by what.
 *
 * Asynchronous because resolving `auto` means asking whether a solver can be
 * loaded, and that is a dynamic import. Everything after that answer is pure.
 */
export async function verifyModel(model: Model, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const reading = askedReading(model);
  return asReported(reading, await verifyReading(reading, askedOf(reading, opts)));
}

/** `r` with no word, for the reason `why`. */
function undecidedBy(r: ObligationVerdict, why: string): ObligationVerdict {
  return { ...r, claim: 'inconclusive', verdict: 'inconclusive', discharged: false, tautology: false, code: 'verification/not-evaluable', core: [], detail: `${why}. This is a limit of this tool, not a defect in the relation` };
}

const isDecided = (r: ObligationVerdict): boolean => r.claim !== 'inconclusive';

/**
 * `results` with one line for all the places a relation is asked in for what they say of their own ({@link Obligation.ofPlace}), or
 * for being of the type a requirement is about ({@link askedReading}), and is undecided in. Where it is decided nowhere and has an
 * undecided line, that one says of how many places it is so as well.
 */
function inOneLine(model: Model, rows: readonly Obligation[], results: readonly ObligationVerdict[]): ObligationVerdict[] {
  const every = new Set(model.ofKind('Satisfy').filter((s) => s.attrs.ofEvery === true).map((s) => s.id));
  const named = new Set([...every].map((id) => sharedDefinitions(model).instanceNameOf(id)));
  const isOfEvery = ({ instance }: Obligation): boolean => instance !== undefined && (every.has(instance.contextId) || named.has(instance.path ?? ''));
  const places = new Set(rows.filter((r) => r.ofPlace === true || isOfEvery(r)).map((r) => r.element.id));
  if (places.size === 0) return [...results];
  const relations = new Map(rows.map((r) => [r.element.id, r.instance?.baseId ?? r.element.id]));
  const relationOf = (r: ObligationVerdict): ElementId => relations.get(r.clause.id) ?? r.clause.id;
  const isOpen = (r: ObligationVerdict): boolean => places.has(r.clause.id) && !isDecided(r);
  const placeOf = (r: ObligationVerdict): string => r.clause.qualifiedName.slice(r.clause.qualifiedName.lastIndexOf(' in ') + 4).replace(/::«satisfy [^»]*»$/, '');
  const open = new Map<ElementId, Map<string, ObligationVerdict>>();
  for (const r of results) {
    if (!isOpen(r)) continue;
    const them = open.get(relationOf(r)) ?? new Map<string, ObligationVerdict>();
    open.set(relationOf(r), them);
    if (!them.has(placeOf(r))) them.set(placeOf(r), r);
  }
  const decided = new Set(results.filter(isDecided).map(relationOf));
  const lined = new Set(results.filter((r) => !isDecided(r) && !isOpen(r)).map(relationOf));
  const placesSaid = (names: readonly string[], more = ''): string =>
    `${names.length}${more} place${names.length > 1 ? 's' : ''} where something may be given otherwise: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}`;
  const said = new Set<ElementId>();
  return results.flatMap((r) => {
    const relation = relationOf(r);
    const them = open.get(relation);
    if (them === undefined) return [r];
    const names = [...them.keys()];
    if (isOpen(r)) {
      if ((!decided.has(relation) && lined.has(relation)) || them.get(names[0]!) !== r) return [];
      return [names.length === 1 ? r : { ...r, detail: `${r.detail}. It is undecided in ${placesSaid(names.slice(1), ' more')}` }];
    }
    if (decided.has(relation) || said.has(relation)) return [r];
    said.add(relation);
    return [{ ...r, detail: `${r.detail}. It is undecided too in ${placesSaid(names)}` }];
  });
}

async function verifyReading(model: Model, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const engineAsked: VerifyEngineOption = opts.engine ?? 'auto';
  const free = [...(opts.free ?? [])];
  const allowInconclusive = opts.allowInconclusive === true;
  if (engineAsked === 'literal' && free.length > 0) {
    // A problem with what was ASKED, not a finding about the model: the literal
    // engine evaluates AT the values, so a freed feature has no value to
    // evaluate. Accepting the flag and ignoring it would print a verdict under
    // a bound the record then claimed was in force.
    throw new VerifyOptionError(
      '`free` is an SMT-engine option: the literal engine evaluates at the model’s own values, ' +
        'so there is nothing for it to release. Ask for `--engine smt`, or drop `--free`.',
    );
  }

  const scope = { places: true, ...(opts.scopeId !== undefined ? { scopeId: opts.scopeId } : {}) };
  const stated = sayingTheTag(model, worklistOf(model, scope));
  const modelVersion = modelVersionOf(model, opts.sourceText);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const strictVacuity = opts.strictVacuity === true;
  const engine: VerifyEngine = engineAsked === 'literal' ? 'literal' : 'smt';
  // `auto` resolves to `smt` and stops there. There is no third arm, and adding
  // one that fell back to `literal` would make a green build mean "no solver".
  const load: Z3Load | null = engine === 'smt' ? await loadZ3() : null;
  const toolAbsent = load !== null && load.absent;

  // A `--free` spelling that names nothing is refused BEFORE anything is
  // judged. The flag changes what a verdict means — it turns a violation into
  // a design the model admits — so a misspelt name that quietly freed nothing
  // would print a verdict under a bound the record then claimed was in force.
  const freed = engine === 'smt' ? resolveFreeFeatures(model, free, stated) : null;
  if (freed) {
    // THREE WAYS TO FREE NOTHING, all refused with the same exit 2 and the
    // same reason: the header, the bound and the record all say the feature
    // was released, and every one of them would be false. See
    // {@link resolveFreeFeatures} for the measured case behind each.
    const refusals: string[] = [];
    if (freed.unresolved.length > 0) {
      refusals.push(
        `--free names nothing in this model: \`${freed.unresolved.join('`, `')}\`. Write the ` +
          'qualified name, the dotted path a constraint body would use (`uav.cruisePower`), or a ' +
          'feature name unique in scope',
      );
    }
    for (const a of freed.ambiguous) {
      refusals.push(
        `--free \`${a.spelling}\` names ${a.candidates.length} elements of this model ` +
          `(${a.candidates.join(', ')}). A bare name is accepted only where it is unique — write ` +
          'the qualified name of the one you mean',
      );
    }
    for (const u of freed.unread) {
      refusals.push(
        `--free \`${u.spelling}\` resolves to ${u.qualifiedName}, which no relation in this model ` +
          'reads: releasing it would change nothing, and the run would report a verdict under a ' +
          `bound that was never in force. Releasable here: ${freeableSentence(stated)}`,
      );
    }
    if (refusals.length > 0) {
      throw new VerifyOptionError(
        `${refusals.join('; ')}. A spelling that freed nothing would print a verdict under a bound ` +
          'that was never in force.',
      );
    }
  }

  // What is asked over the values released, over the names each instance has then ({@link releasedRows}); a clause keeps the
  // digest it has as the file states it, which is what a record of it is found by.
  const run = releasedRows(model, stated, freed?.qualifiedNames ?? new Set<string>(), { worklist: scope });
  const rows = run.rows === stated ? stated : sayingTheTag(model, [...withinBudget(run.model, askedRows(run.model, run.rows))]);
  const asStated = new Map(stated.map((r) => [r.element.id, r] as const));

  const judged: ObligationVerdict[] = (
    await judgeBack(judgeOverDefaults, {
      model,
      rows,
      engine,
      load,
      free: run.free,
      timeoutMs,
      strictVacuity,
      allowInconclusive,
      requireClauses: opts.requireClauses === true,
    })
  ).map((r) => (rows === stated || !asStated.has(r.clause.id) ? r : { ...r, obligationDigest: obligationDigest(asStated.get(r.clause.id)!) }));

  const over = async (reading: Model, how = judge): Promise<{ rows: readonly Obligation[]; claims: Map<ElementId, ObligationVerdict['claim']>; words: readonly ObligationVerdict[] }> => {
    const { model: released, rows: filed, free } = releasedRows(reading, worklistOf(reading, scope), freed?.qualifiedNames ?? new Set<string>(), { worklist: scope });
    const its = released === reading ? filed : withinBudget(released, askedRows(released, filed));
    const words = await judgeBack(how, { model: reading, rows: [...its], engine, load, free, timeoutMs, strictVacuity, allowInconclusive, requireClauses: opts.requireClauses === true });
    return { rows: its, claims: new Map(words.map((r) => [r.clause.id, r.claim])), words };
  };
  // What is asked of a part is not read where something else says more of it. What is proved of any one of the part's type, by what that
  // says, is proved of it.
  const rowOf = new Map(rows.map((r) => [r.element.id, r] as const));
  const satisfied = satisfyNaming(model);
  // Not where a flow gives a number in that part another value at some time: that is another number than the type has.
  const open = engine !== 'smt' ? [] : model.all().filter((e) => e.attrs.openByFlow === true);
  const isOpenIn = (context: ElementId): boolean => {
    const part = open.length === 0 ? undefined : model.get(model.get(context)?.source?.[0] ?? '');
    const line = new Set(part === undefined ? [] : [part.id, ...redefinedClosure(model, part).map((g) => g.id)]);
    return open.some((e) => model.ancestors(e.id).some((a) => [a, ...redefinedClosure(model, a)].some((g) => line.has(g.id))));
  };
  const unread = engine !== 'smt' ? [] : judged.flatMap((r, i) => {
    const row = rowOf.get(r.clause.id);
    return r.claim === 'inconclusive' && row !== undefined && row.encodable !== true && row.instance?.requirementId !== undefined && satisfied.has(row.instance.requirementId) && !isOpenIn(row.instance.contextId)
      ? [{ i, base: row.instance.baseId, requirement: row.instance.requirementId }] : [];
  });
  const ofAny = unread.length === 0 ? undefined : askedOfAny(model, [new Set(unread.map((x) => x.requirement))])?.reading;
  if (ofAny !== undefined) {
    // A default is what a part may have otherwise: without one.
    const isFixed = (r: Obligation): boolean => r.source !== 'feature-value' || model.get(valueRowOf(r))?.attrs.defaultValue !== true;
    const any = new Map((await over(ofAny, (input) => judge({ ...input, rows: input.rows.filter(isFixed) }))).words.map((r) => [r.clause.id, r] as const));
    for (const { i, base } of unread) {
      const [r, its] = [judged[i]!, any.get(base)];
      if (its?.claim !== 'proved' || !its.discharged || its.tautology) continue;
      judged[i] = { ...its, requirement: r.requirement, shortId: r.shortId, clause: r.clause, obligationDigest: r.obligationDigest, detail: `it holds of any one of the type, and so of this part: ${its.detail}` };
    }
  }

  // A word that is another one with a flow between two values as an equality is none ({@link flowsAsEqualities}).
  const equal = judged.some((r) => r.claim !== 'inconclusive') ? flowsAsEqualities(model) : undefined;
  if (equal !== undefined) {
    // A default that something else of the type has another value for by a flow: it holds at that default ({@link ../semantics/at-default}).
    const atDefault = new Map<ObligationVerdict, readonly AtDefault[]>();
    const isMet = (claim: ObligationVerdict['claim'] | undefined): boolean => claim === 'proved' || claim === 'holds-at-values' || claim === 'holds-at-default';
    const sameAs = (words: readonly ObligationVerdict[]) => {
      const byId = new Map(words.map((r) => [r.clause.id, r] as const));
      return (r: ObligationVerdict): boolean => {
        const its = byId.get(r.clause.id);
        if (its?.claim !== r.claim && !(isMet(its?.claim) && isMet(r.claim))) return false;
        if (its?.atDefault !== undefined) atDefault.set(r, its.atDefault);
        return true;
      };
    };
    const { rows: all, words } = await over(equal, judgeOverDefaults);
    const askedOf = (r: ObligationVerdict): FlowsAsked => ({ all, rows: all.filter((x) => x.element.id === r.clause.id) });
    const same = sameAs(words);
    const changed = judged.filter((r) => r.claim !== 'inconclusive' && !same(r));
    const other = new Set(await changedByFlows(model, changed, askedOf, async (reading) => sameAs((await over(reading, judgeOverDefaults)).words), (r) => r.claim !== 'refuted'));
    for (const [i, r] of judged.entries()) {
      if (other.has(r)) judged[i] = undecidedBy(r, flowSentence(model, askedOf(r)));
      else if (r.atDefault === undefined && atDefault.has(r)) judged[i] = holdingAt(r, atDefault.get(r)!, true);
    }
  }

  // A design that the model admits is a thing: all that is said of that one has to be read ({@link ../semantics/there-is}).
  if (load !== null && !load.absent) {
    const known = new Map<string, string | undefined>();
    for (const [i, r] of judged.entries()) {
      const row = rowOf.get(r.clause.id);
      if (r.claim !== 'design-admitted' || row === undefined) continue;
      for (const thing of thingsOf(model, row)) {
        const key = JSON.stringify(thing);
        if (!known.has(key)) known.set(key, (await whyNotKnown(model, thing, { free: freed?.qualifiedNames ?? new Set() }, load, timeoutMs)).why);
        const why = known.get(key);
        if (why !== undefined) { judged[i] = undecidedBy(r, why); break; }
      }
    }
  }

  // THE CASES ARE JUDGED FROM THE WHOLE RUN, and the report is narrowed after.
  // A case's verdict stands on obligations that stand on the model's own
  // axioms, so filtering the worklist before judging would decide `--case` under
  // a context the reader never removed.
  //
  // A READING IS A ROW OF ITS REQUIREMENT. A requirement's clause read in a
  // context or an instance names `<requirement> in <reading>`, whose id is no
  // element's, so the roll-up filed it under nothing: a case verifying a
  // requirement refuted in one instance printed `pass`, `--case` dropped the
  // refuted reading from its rows and its records, and the attach of that file
  // wrote `pass` over the `fail` the readings had written. The case input files
  // each reading under the requirement it reads, as `evidence-attach` does;
  // `results` and the records keep the reading's own name.
  const instances = instanceFacets(model, rows);
  // And a clause of a requirement another says too is a row of that one ({@link countedFor}).
  const counted = countedFor(model, () => rows);
  const cases = runVerificationCases(model, {
    judged: judged.flatMap((r) => {
      if (r.requirement === null) return [r];
      const reading = instances.get(r.clause.id);
      const filed = (requirementId: ElementId, qualifiedName: string): ObligationVerdict & { reading?: string } => ({
        ...r,
        requirement: { ...r.requirement!, id: requirementId, qualifiedName },
        ...(reading !== undefined ? { reading: reading.facet.reading } : {}),
      });
      const own =
        reading === undefined
          ? [r]
          : [
              filed(reading.requirementId, reading.facet.requirement),
              // A reading re-targeted to a usage is also a row of the definition it reads.
              ...(reading.definition ? [filed(reading.definition.requirementId, reading.definition.requirement)] : []),
            ];
      const more = (counted.get(r.clause.id) ?? []).filter((id) => !own.some((o) => o.requirement!.id === id));
      return [...own, ...more.map((id) => filed(id, model.qualifiedName(id)))];
    }),
    ...(opts.caseId !== undefined ? { caseId: opts.caseId } : {}),
    toolAbsent,
  });
  const results = inOneLine(model, rows,
    opts.caseId === undefined
      ? judged
      : (() => {
          const kept = new Set<ElementId>(
            cases.cases.flatMap((c) => c.obligations.map((o) => o.clause.id)),
          );
          return judged.filter((r) => kept.has(r.clause.id));
        })());

  const tautologies = results.filter((r) => r.tautology).length;
  const discharged = results.filter((r) => r.discharged && !r.tautology).length;
  const ownTextOnly =
    opts.caseId !== undefined
      ? []
      : contractsOf(model)
          .filter((c) => c.clausesInheritedFrom.length > 0 && !rows.some((r) => r.requirement?.id === c.id && r.role === 'obligation'))
          .filter((c) => opts.scopeId === undefined || c.id === opts.scopeId || model.ancestors(c.id).some((a) => a.id === opts.scopeId))
          .filter((c) => requirementStatement(model, c.id).trim() !== '')
          .map((c) => ({ requirement: { id: c.id, qualifiedName: c.qualifiedName, eClass: c.eClass }, clausesFrom: c.clausesInheritedFrom }));
  const verifiedByCase = new Set(cases.cases.flatMap((c) => c.verifies.map((v) => v.requirement.id)));
  const leftOut = taggedStatements(model, opts.scopeId).filter(
    (t) => opts.caseId === undefined || verifiedByCase.has(t.statement.id),
  );
  const violated = results.filter((r) => r.claim === 'refuted').length;
  const designAdmitted = results.filter((r) => r.claim === 'design-admitted').length;
  const vacuous = results.filter((r) => r.claim === 'vacuous').length;
  const inconclusive = results.length - discharged - violated - tautologies;
  const forgiven = results.filter((r) => r.forgiven).length;
  // One pass over the judged rows writes every record's proof scope: the
  // rows' digests are computed once for all of them, and dropped after.
  const scopePass = proofScopePass();

  return {
    engineAsked,
    engine,
    toolAbsent,
    ...withAnswers('verify', 'results', results, (r) => answerOfClaim(r, engine)),
    discharged,
    tautologies,
    violated,
    inconclusive,
    designAdmitted,
    forgiven,
    vacuous,
    exitCode: worseOf(worseOf(exitCodeOf(results, toolAbsent), cases.exitCode), opts.requireClauses === true && ownTextOnly.length > 0 ? 2 : 0),
    ...(ownTextOnly.length > 0 ? { ownTextOnly } : {}),
    ...(leftOut.length > 0 ? { leftOut } : {}),
    allowInconclusive,
    free,
    timeoutMs: engine === 'smt' && !toolAbsent ? timeoutMs : null,
    strictVacuity,
    modelVersion,
    records: recordEvidence({
      rows: results.map((r) => ({
        // WHAT THIS PROOF STOOD ON, recorded for the SMT engine and for nothing
        // else. A `holds-at-values` row read the model's numbers at one point;
        // it has no axiom set, no non-vacuity step and therefore no scope a
        // later edit could be tested against, and writing one would invite a
        // reader to scope a point evaluation's staleness to a proof structure it
        // never had. A run the solver never answered (`toolAbsent`) is the same
        // case. The row is found by clause id in the worklist this run judged,
        // so the footprint is the one the run carried, `--free` included.
        ...(engine === 'smt' && !toolAbsent
          ? scopeFor(model, { rows, free: run.free, asked: freed?.qualifiedNames ?? run.free }, r.clause.id, scopePass)
          : {}),
        obligation: {
          // A reading's name is the carrier's and its reading, as the facet
          // beside it says (the requirement a `satisfy` names, not the
          // definition whose clause was read, EV-4).
          requirement: instances.has(r.clause.id)
            ? `${instances.get(r.clause.id)!.facet.requirement} in ${instances.get(r.clause.id)!.facet.reading}`
            : (r.requirement?.qualifiedName ?? null),
          shortId: r.shortId,
          clause: r.clause.qualifiedName,
          obligationDigest: r.obligationDigest,
          expression: r.expression,
          ...writtenBeside(model, r.clause.id, r.expression),
        },
        // A relation true of every model was shown and says nothing of this one: the run is exit 2, and a record read apart from
        // the run must not say `pass` where the run did not.
        claim: r.tautology ? ('inconclusive' as const) : r.claim,
        ...(r.atDefault !== undefined ? { atDefault: r.atDefault } : {}),
        engine,
        bound: r.bound,
        ...(r.bindings.length > 0
          ? { witness: { kind: 'model-values' as const, values: r.bindings } }
          : {}),
        ...(r.tautology ? { code: TAUTOLOGY_CODE } : r.code !== null ? { code: r.code } : {}),
        detail: r.tautology ? `true of every model, so it discharges nothing about this one: ${r.detail}` : r.detail,
        // A ROW READ IN A CONTEXT OR INSTANCE IS A `…/2` RECORD, with the
        // requirement and the reading taken from the row itself rather than
        // left for attach to recover by splitting `<requirement> in <reading>`.
        ...(instances.has(r.clause.id) ? { instance: instances.get(r.clause.id)?.facet } : {}),
        // The words of the element the record is attached to, so that a
        // sentence changed under this clause later can be told.
        ...wordsOf(model, instances.get(r.clause.id)?.requirementId ?? r.requirement?.id),
      })),
      modelVersion,
      producedBy: opts.producedBy ?? `sysprose verify --engine ${engineAsked}`,
      flags: {
        engine: engineAsked,
        free,
        allowInconclusive,
        // The budget is part of the claim: "unknown after 5000 ms" and
        // "unknown after 50 ms" are different statements about one model, and
        // a record that did not carry the bound could be replayed as the
        // stronger of the two.
        ...(engine === 'smt' ? { timeoutMs } : {}),
        // WHICH BUILD answered, in z3's long form with the commit (D2): the
        // sentences name the release alone, so the exact build lives here.
        // Absent when no solver loaded (the literal engine, or the tool absent).
        ...(load !== null && !load.absent ? { solver: load.fullVersion } : {}),
        ...runtimeVersion(),
        ...(strictVacuity ? { strictVacuity } : {}),
        // WHICH CASE, when one was named. `--case` changes which obligations
        // the record set is about, so a record file that did not carry it
        // would replay as a run over the whole model — a strictly larger claim
        // than the one that was made. It is the qualified name rather than the
        // element id for the reason every other name in a record is (D3): ids
        // are fresh on every load and a record keyed on one is unreplayable.
        ...(opts.caseId !== undefined ? { case: model.qualifiedName(opts.caseId) } : {}),
      },
    }),
    cases: { ...cases, ...withAnswers('verification cases', 'cases', cases.cases, (c) => answerOfCase(c, engine)) },
    diagnostics: numbered([
      ...results.filter((r) => r.code !== null).map(verdictFinding),
      ...results.filter((r) => r.tautology).map(tautologyFinding),
      ...cases.cases.flatMap(caseFindings),
      ...leftOut.flatMap(leftOutFinding),
    ]),
  };
}

/** The version of Node the run was made with, which computes the values at the model's point; nothing in a page. */
const runtimeVersion = (): { node?: string } => (typeof process !== 'undefined' && typeof process.versions?.node === 'string' ? { node: process.versions.node } : {});

/** The digest of a requirement's words for its record, or nothing for a row no element of the model answers for. */
function wordsOf(model: Model, requirementId: ElementId | undefined): { statementDigest?: string } {
  return requirementId !== undefined && model.get(requirementId) !== undefined
    ? { statementDigest: statementDigestOf(model, requirementId) }
    : {};
}

/** A row proved of every model, as a warning: its own `code` stays null, because the relation was decided. */
function tautologyFinding(r: ObligationVerdict): Finding {
  return {
    severity: 'warning',
    message: `${r.requirement?.qualifiedName ?? r.clause.qualifiedName}: \`${r.expression}\` is true of every model, so it discharges nothing about this one`,
    elementId: r.clause.id,
    elementName: r.clause.qualifiedName,
    code: TAUTOLOGY_CODE,
    hint: 'State a bound the design has to meet: compare the feature with a value or with another feature, and not with itself. The run is exit 2 with and without `--allow-inconclusive`.',
  };
}

/** A tagged statement nothing was judged of, as a warning, when something about it is formal. Text alone is not a finding. */
function leftOutFinding(t: TaggedStatement): Finding[] {
  const { statement: s, clauses, satisfiedBy } = t;
  if (clauses.length === 0 && satisfiedBy.length === 0) return [];
  const has = [
    ...(clauses.length > 0 ? [`has ${clauses.length} clause(s)`] : []),
    ...(satisfiedBy.length > 0 ? [`is satisfied by ${satisfiedBy.map((x) => x.qualifiedName).join(', ')} in the model`] : []),
  ];
  return [
    {
      severity: 'warning',
      message: `${s.qualifiedName} is tagged \`#${t.kind}\`, so nothing of it was judged, but it ${has.join(' and ')}`,
      elementId: s.id,
      elementName: s.qualifiedName,
      code: TAGGED_NOT_JUDGED_CODE,
      hint: `Remove the \`#${t.kind}\` tag if the statement is a requirement, and it is judged. If it is an explanation, remove its clause and its \`satisfy\` link.`,
    },
  ];
}

/**
 * The worse of two exit codes, under the ordering the contract states.
 *
 * **1 beats 2 beats 0**, which is not the numeric order and is exactly why this
 * is a named function rather than a `Math.max`. A refutation is the loudest
 * thing this lane can say and nothing outranks it; an inconclusive outranks a
 * clean sweep; and a run is green only when both halves are.
 */
function worseOf(a: 0 | 1 | 2, b: 0 | 1 | 2): 0 | 1 | 2 {
  if (a === 1 || b === 1) return 1;
  if (a === 2 || b === 2) return 2;
  return 0;
}

/**
 * One case's findings, as diagnostics under the lane's single source.
 *
 * TWO KINDS OF ROW, and they say different things. The case's own `code` — an
 * unperformed method, no property to check — is why the case has no verdict.
 * `verification/verdict-changed` is about the FILE: a `verdict` facet already in
 * it that says something other than what this run computed. Neither is an
 * error: the first says what the tool did not do, and the second says two
 * artefacts disagree, which a reader resolves by re-attaching or re-running
 * rather than by fixing a defect. A `pass` in the file over a run that did not
 * prove it is called out by name on the row all the same.
 */
function caseFindings(c: VerificationCaseVerdict): Finding[] {
  const out: Finding[] = [];
  if (c.code !== null) {
    out.push({
      // READ FROM THE CODE, exactly as `verdictFinding` does and for the reason
      // its docstring gives: a second copy of a severity that nothing compares
      // is a copy that drifts, and promoting a case code to `error` in the
      // catalogue would otherwise leave this line at `info` while
      // docs/DIAGNOSTIC-CODES.md printed `error`.
      severity: VERIFICATION_ERROR_CODES.has(c.code) ? 'error' : 'info',
      message: `${c.case.qualifiedName}: ${c.detail}`,
      elementId: c.case.id,
      elementName: c.case.qualifiedName,
      code: c.code,
      hint:
        c.code === METHOD_NOT_PERFORMED_CODE
          ? 'This tool performs analysis only. Add `analyze` to the case’s `@VerificationCases::VerificationMethod { kind = …; }` if analysis is what you want it to do, or read the row as what it says: the case was not judged. It exits 2 with and without `--allow-inconclusive`, and it is never exit 1.'
          : 'Point the case at a requirement that states a formal clause — `verify R by <case>;` or `objective { verify R; }` — or read the row as what it says: there was no property for this case to check. Run `npm run sysprose -- obligations <file> --missing` for what the model states and what it does not.',
    });
  }
  for (const change of c.changed) {
    out.push({
      severity: VERIFICATION_ERROR_CODES.has(VERDICT_CHANGED_CODE) ? 'error' : 'info',
      message:
        `${change.requirement}: the file says \`verdict = "${change.claimed}"\`; this run computes ` +
        `\`${change.computed}\` from ${c.case.qualifiedName}` +
        (change.overstates ? ' — the file claims more than this run showed' : ''),
      elementId: c.case.id,
      elementName: c.case.qualifiedName,
      code: VERDICT_CHANGED_CODE,
      hint: 'A `verdict` facet is ordinary requirements management and may have been reached by inspection, so this is a disagreement rather than a defect. `verify --record` then `evidence-attach` rewrites the facet from the claim; `evidence-detach` takes it off. Nothing here changes the file.',
    });
  }
  return out;
}

/**
 * `how`, and the rows it leaves undecided for what is said of another part alone asked again ({@link ../semantics/asked-back}): a proof
 * without that counts, and a refutation that is one with all of it too. One that a check of the values confirms needs no more: what is
 * not read of the other part is no value of this one.
 */
async function judgeBack(how: typeof judge, input: Parameters<typeof judge>[0]): Promise<ObligationVerdict[]> {
  const judged = await how(input);
  const rowOf = new Map(input.rows.map((r) => [r.element.id, r] as const));
  const asked = new Map<string, Set<ElementId>>();
  for (const r of judged) {
    const apart = r.claim === 'inconclusive' ? rowOf.get(r.clause.id)?.apart : undefined;
    if (apart !== undefined) asked.set(apart.rows.join(' '), (asked.get(apart.rows.join(' ')) ?? new Set()).add(r.clause.id));
  }
  if (asked.size === 0) return judged;
  const found = new Map<ElementId, ObligationVerdict>();
  const again = async (back: Back, of: ReadonlySet<ElementId>): Promise<Map<ElementId, ObligationVerdict>> => {
    const rows = askedBack(input.rows, back, input.free.size > 0, of).filter((r) => r.role !== 'obligation' || of.has(r.element.id));
    return new Map((await how({ ...input, rows, askedInAll: input.askedInAll ?? input.rows })).map((r) => [r.clause.id, r] as const));
  };
  const isProof = (r: ObligationVerdict): boolean => r.claim === 'proved' || r.claim === 'holds-at-default' || r.claim === 'vacuous';
  for (const of of asked.values()) {
    const without = await again('without', of);
    const open = new Set([...of].filter((id) => { const r = without.get(id); return r !== undefined && r.claim !== 'inconclusive' && !isProof(r) && rowOf.get(id)!.apart!.isHeld; }));
    const all = open.size === 0 ? undefined : await again('all', open);
    for (const id of of) {
      const its = without.get(id);
      const atValues = its !== undefined && !rowOf.get(id)!.apart!.isHeld && input.free.size === 0 ? its : undefined;
      const r = counts(its, all?.get(id) ?? atValues, isProof, (a, b) => a.claim === b.claim);
      if (r !== undefined && r.claim !== 'inconclusive') found.set(id, r);
    }
  }
  return judged.map((r) => {
    const its = found.get(r.clause.id);
    return its === undefined ? r : { ...its, detail: `${its.detail}; ${rowOf.get(r.clause.id)!.apart!.note}` };
  });
}

/** `r`, a relation of a type, with the word that it holds at the defaults named; `byFlow`: a flow may be what gives another value. */
const holdingAt = (r: ObligationVerdict, atDefault: readonly AtDefault[], byFlow = false): ObligationVerdict =>
  ({ ...r, claim: 'holds-at-default', verdict: verdictFor('holds-at-default'), detail: `${atDefaultSentence(atDefault, byFlow)}; ${r.detail}`, atDefault: [...atDefault] });

/**
 * {@link judge}, and the word for a relation of a type that rests on a default another place gives another value
 * (../semantics/at-default): `holds-at-default`, in both engines. A proof is asked once more without those defaults:
 * where it still stands it does not rest on them, and keeps its word.
 *
 * A default is one number under one name wherever it is read, and without it no longer one: the v of `a` and that of `b` are as many
 * values as things. So a proof stands without it only where each thing has a name of its own ({@link ../semantics/released-values}).
 * With the one name `a.v == b.v` was true of every model, and what is asserted of `a.v` held of `b.v`.
 */
async function judgeOverDefaults(input: Parameters<typeof judge>[0]): Promise<ObligationVerdict[]> {
  const rests = new DefaultsRestedOn(input.model, input.rows, input.free, input.askedInAll);
  const rowOf = new Map(input.rows.map((r) => [r.element.id, r] as const));
  /** The rows `of` where the features `without` state no value. */
  const askedWithout = async (without: ReadonlySet<ElementId>, of: ReadonlySet<ElementId>): Promise<ObligationVerdict[]> => {
    const run = releasedRows(input.model, input.rows, input.free, { ids: without, worklist: { places: true } });
    return judge({ ...input, rows: withinBudget(run.model, askedRows(run.model, run.rows)).filter((r) => r.role !== 'obligation' || of.has(r.element.id)) });
  };
  let judged = await judge(input);
  // What two names of one number make true is no truth of every model.
  for (const r of judged.filter((x) => x.tautology)) {
    const vars = rowOf.get(r.clause.id)?.vars ?? [];
    const shared = new Set(vars.filter((v) => vars.some((o) => o.qualifiedName === v.qualifiedName && o.path !== v.path)).map((v) => statedBy(input.model, input.model.require(v.featureId))?.id ?? v.featureId));
    if (shared.size === 0 || (await askedWithout(shared, new Set([r.clause.id]))).some((x) => x.clause.id === r.clause.id && x.tautology)) continue;
    judged = judged.map((x) => (x === r ? { ...r, tautology: false, detail: r.detail.replace(TAUTOLOGY_SAID, '') } : x));
  }
  const resting = new Map<ElementId, readonly AtDefault[]>();
  const asked = new Map<string, { without: ReadonlySet<ElementId>; rows: Set<ElementId> }>();
  const wordOf = new Map(judged.map((r) => [r.clause.id, r.claim] as const));
  for (const r of judged) {
    const row = rowOf.get(r.clause.id);
    // That its assumptions never hold is said of every one of a type as well, unless each that has another number has a row that says it too.
    const ofAll = row === undefined || r.claim !== 'vacuous' ? [] : rests.ofAssumed(row);
    const varied = r.claim === 'vacuous' ? (ofAll.every((v) => v.there.every((ids) => ids.length > 0 && ids.every((id) => wordOf.get(id) === 'vacuous'))) ? [] : ofAll) : r.discharged && !r.tautology && row !== undefined ? rests.of(row) : [];
    if (varied.length === 0) continue;
    resting.set(r.clause.id, varied.map((v) => v.said));
    // Asked without the default, it would still be about what that chose.
    if (varied.some((v) => v.isChosen)) continue;
    const without = varied.map((v) => v.feature).sort();
    const key = without.join(' ');
    const group = asked.get(key) ?? { without: new Set(without), rows: new Set<ElementId>() };
    asked.set(key, group);
    group.rows.add(r.clause.id);
  }
  if (input.engine === 'smt') {
    for (const { without, rows } of asked.values()) {
      // Under the one name first, which needs no reading of its own: what does not stand there stands nowhere.
      const states = (r: Obligation): ElementId | undefined => statingOf(input.model, valueRowOf(r))?.id;
      const open = input.rows.filter((r) => (r.role === 'obligation' ? rows.has(r.element.id) : !(r.source === 'feature-value' && without.has(states(r) ?? valueRowOf(r)))));
      const stands = (r: ObligationVerdict): boolean => (r.claim === 'proved' || r.claim === 'vacuous') && r.claim === wordOf.get(r.clause.id);
      const standing = new Set((await judge({ ...input, rows: open })).filter(stands).map((r) => r.clause.id));
      if (standing.size === 0) continue;
      // What a part is by default, `ref part r : L default = lampA;`, is no number and is not released: a proof given back stands on it still.
      const { model: unstated } = releasedRows(input.model, input.rows, input.free, { ids: without, worklist: { places: true } });
      if ([...without].some((id) => unstated.get(id)?.attrs.defaultValue === true && hasStatedValue(unstated, unstated.require(id)))) continue;
      for (const r of await askedWithout(without, standing)) if (stands(r)) resting.delete(r.clause.id);
    }
  }
  // Of nothing that exists: the default of an abstract definition which every special replaces ({@link falseAtAbstractDefault}).
  const refuted = judged.some((r) => r.claim === 'refuted' && rowOf.get(r.clause.id)?.instance === undefined);
  const checks = refuted ? new Map(checkConstraints(input.model).map((c) => [c.id, c] as const)) : undefined;
  return judged.map((r) => {
    const check = r.claim === 'refuted' ? checks?.get(r.clause.id) : undefined;
    const ofNothing = check === undefined ? undefined : falseAtAbstractDefault(input.model, check);
    if (ofNothing !== undefined) return { ...r, claim: 'inconclusive', verdict: verdictFor('inconclusive'), code: 'verification/not-evaluable', detail: ofNothing, witness: [], core: [] };
    const atDefault = resting.get(r.clause.id);
    if (atDefault === undefined) return r;
    if (r.claim === 'vacuous') return { ...r, claim: 'inconclusive', verdict: verdictFor('inconclusive'), code: 'verification/not-evaluable', core: [], detail: `${atDefaultSentence(atDefault).replace(/^holds at/, 'what it assumes is false at')}, so whether it holds of each of them is not told; ${r.detail}` };
    return holdingAt(r, atDefault);
  });
}

/**
 * Run the engine that was asked for, and turn its outcomes into verdict rows.
 *
 * THREE ARMS, and the middle one is the whole exit contract: `smt` with no
 * backend is `verification/tool-absent` on every obligation, never a silent
 * downgrade to a point evaluation. A reader who typed `--engine auto` on a
 * machine with no solver has been told nothing about their model, and the only
 * honest way to say so is exit 2.
 */
async function judge(input: {
  model: Model;
  rows: readonly Obligation[];
  /** The worklist `rows` is a part of, where they are asked again by themselves. */
  askedInAll?: readonly Obligation[];
  engine: VerifyEngine;
  load: Z3Load | null;
  free: ReadonlySet<string>;
  timeoutMs: number;
  strictVacuity: boolean;
  allowInconclusive: boolean;
  requireClauses: boolean;
}): Promise<ObligationVerdict[]> {
  const { model, rows, engine, load, strictVacuity, allowInconclusive } = input;
  // `--require-clauses`: prose with nothing to check is not one of the undecided rows the flag may lower.
  const forgives = (row: Obligation): boolean => allowInconclusive && !(input.requireClauses && row.status === 'no-formal-clause');

  if (engine === 'smt' && load !== null && load.absent) {
    return rows
      .filter((row) => row.role === 'obligation')
      .map((row) =>
        toVerdict(row, {
          claim: 'inconclusive',
          code: 'verification/tool-absent',
          detail: toolAbsentDetail(load),
          premises: [],
          bindings: [],
          bound: { kind: 'none', detail: 'nothing was run, so nothing is claimed' },
          engine,
          allowInconclusive: forgives(row),
          strictVacuity,
        }),
      );
  }

  if (engine === 'smt' && load !== null && !load.absent) {
    const judged = await judgeBySmt(model, rows, {
      backend: load,
      free: input.free,
      timeoutMs: input.timeoutMs,
    });
    // A scope the page leaves unread (a binding the editor parted from a copy, two features under one name, a redefinition
    // the file does not keep) is a scope whose axioms the reopened file may hold against the rest: a proof or a refutation
    // over this model's axioms is not one the file gives, so none stands.
    const causes = sharedDefinitions(model).withheldCauses();
    const withheld = causes.length > 0;
    return judged.map(({ row, judgement }) => {
      const { claim, code } = SMT_CLAIM[judgement.outcome];
      if (withheld && (claim === 'proved' || claim === 'refuted')) {
        return toVerdict(row, {
          claim: 'inconclusive',
          code: 'verification/not-evaluable',
          detail:
            `the model holds ${causes.map((c) => WITHHELD_CAUSE_PHRASE[c]).join(' and ')}, so the solver’s axioms may not be ` +
            'those of the saved file: no proof or refutation is read from them',
          premises: [],
          bindings: [],
          bound: { kind: 'none', detail: 'nothing was claimed' },
          engine,
          allowInconclusive: forgives(row),
          strictVacuity,
        });
      }
      return toVerdict(row, {
        claim,
        code,
        detail: judgement.detail,
        premises: judgement.premises,
        bindings: judgement.bindings,
        bound: {
          kind: judgement.boundKind,
          detail: judgement.boundDetail,
          ...(judgement.lhsSI !== undefined && judgement.rhsSI !== undefined
            ? {
                si: {
                  lhs: judgement.lhsSI,
                  rhs: judgement.rhsSI,
                  ...(judgement.dimension !== undefined ? { dimension: judgement.dimension } : {}),
                },
              }
            : {}),
        },
        engine,
        allowInconclusive: forgives(row),
        strictVacuity,
        witness: judgement.witness,
        tautology: judgement.tautology,
        core: judgement.core,
        axiomCensus: judgement.axiomCensus,
      });
    });
  }

  return judgeLiterally(model, rows).map(({ row, judgement }) => {
    const { claim, code } = LITERAL_CLAIM[judgement.outcome];
    return toVerdict(row, {
      claim,
      code,
      detail: judgement.detail,
      premises: judgement.premises,
      bindings: judgement.bindings,
      bound: boundOf(judgement),
      engine,
      allowInconclusive: forgives(row),
      strictVacuity,
    });
  });
}

/**
 * The `proofScope` field for one judged row, or nothing when there is no row.
 *
 * A SPREADABLE HELPER rather than an inline ternary because the absence case is
 * real: `--case` narrows the reported rows AFTER judging, and a clause id that
 * names no row in the worklist must produce a record with NO scope rather than
 * a scope over some other obligation. Silence is the honest answer; the record
 * then reads under the whole-model comparison, which is what a record with no
 * scope has always read under.
 */
function scopeFor(
  model: Model,
  run: { rows: readonly Obligation[]; free: ReadonlySet<string>; asked: ReadonlySet<string> },
  clauseId: ElementId,
  pass: ProofScopePass,
): { proofScope?: ProofScope } {
  const row = run.rows.find((r) => r.role === 'obligation' && r.element.id === clauseId);
  if (row === undefined) return {};
  return {
    proofScope: proofScopeOf(model, row, { ...run, pass }),
  };
}

/**
 * The per-instance facet of every row of the worklist the run judged, by
 * clause id, with the requirement element it reads: present only on a
 * requirement's clause read in a context or an instance. Built once per run,
 * for the records and for the case roll-up.
 */
function instanceFacets(
  model: Model,
  rows: readonly Obligation[],
): ReadonlyMap<ElementId, InstanceReading> {
  const out = new Map<ElementId, InstanceReading>();
  for (const row of rows) {
    const reading = instanceReadingOf(model, row);
    if (reading !== undefined) out.set(row.element.id, reading);
  }
  return out;
}

/**
 * The bound a point evaluation holds within, WITH the two SI magnitudes.
 *
 * The engine already computes them — they were reaching only the `refuted`
 * sentence and were dead for every `holds-at-values` row, the report and the
 * record. They belong here because a witness value alone can be read against
 * the relation it supports: `uav.endurance` STORES 0.7877 (the hours its own
 * equation produced, with no declared unit) beside a requirement written
 * `>= 45.0 [min]`, and a record carrying only that number reads as a
 * refutation. `2835.69 vs 2700 in T` is the pair the comparison was made on.
 */
function boundOf(judgement: {
  bindings: readonly ValueBinding[];
  lhsSI?: number;
  rhsSI?: number;
  exactSides?: readonly [string, string];
  dimension?: string;
}): EvidenceBound {
  const si =
    judgement.lhsSI !== undefined && judgement.rhsSI !== undefined
      ? {
          lhs: judgement.lhsSI,
          rhs: judgement.rhsSI,
          ...(judgement.dimension !== undefined ? { dimension: judgement.dimension } : {}),
        }
      : undefined;
  return {
    kind: 'model-values',
    detail:
      `the model’s own feature values, ${judgement.bindings.length} of them; 0 free variables` +
      (si !== undefined
        ? `; compared as ${sidesText(judgement)}${si.dimension !== undefined ? ` in ${si.dimension}` : ''}, coherent SI`
        : ''),
    ...(si !== undefined ? { si } : {}),
  };
}

/** One judged row, with the two derived answers the exit contract turns on. */
function toVerdict(
  row: Obligation,
  input: {
    claim: EvidenceClaim;
    code: string | null;
    detail: string;
    premises: PremiseReading[];
    bindings: ValueBinding[];
    bound: EvidenceBound;
    engine: VerifyEngine;
    allowInconclusive: boolean;
    /** Raises a vacuity row's code to an error. Changes nothing else (§2). */
    strictVacuity: boolean;
    witness?: WitnessValue[];
    tautology?: boolean;
    core?: readonly string[];
    axiomCensus?: AxiomCensus | null;
  },
): ObligationVerdict {
  const discharged = DISCHARGES[input.engine].has(input.claim);
  // `--strict-vacuity` rewrites the CODE of a vacuity row and nothing else: the
  // claim stays `vacuous`, the row stays undecided, and `exitCodeOf` below
  // cannot see the flag at all. That is the guarantee §2 makes — "it does not
  // change the exit code" — expressed as a place the flag has no reach.
  const code =
    input.strictVacuity && input.claim === 'vacuous' ? STRICT_VACUITY_CODE : input.code;
  return {
    requirement: row.requirement,
    shortId: row.shortId,
    clause: row.element,
    expression: row.expression,
    obligationDigest: obligationDigest(row),
    claim: input.claim,
    verdict: verdictFor(input.claim),
    discharged,
    code,
    forgiven: input.allowInconclusive && code !== null && ALLOW_INCONCLUSIVE_CODES.has(code),
    detail: input.detail,
    premises: input.premises,
    bound: input.bound,
    bindings: input.bindings,
    witness: input.witness ?? [],
    tautology: input.tautology ?? false,
    // A row nobody asked a solver about has no core and no census, and the two
    // defaults say that differently on purpose: an empty core is what "the
    // solver named none" looks like, and a null census is what "there was no
    // script to count" looks like. Zeroes would be a measurement of neither.
    core: input.core ?? [],
    axiomCensus: input.axiomCensus ?? null,
  };
}

/**
 * The exit code.
 *
 * TWO TESTS COME BEFORE THE ROWS, and both are about the shape of the run
 * rather than about any obligation in it. They are first because `exitCodeOf`
 * once read the rows alone, and a run with NO rows fell through to `return 0`:
 * `--engine auto` with no solver over a model that states no requirement
 * printed "no solver ran … this run is exit 2" and exited **0**. That is the
 * exact sentence {@link VERIFY_EXIT_CODES} exists to make impossible — "no
 * solver installed, nothing to report, exit 0" is indistinguishable from a
 * proof — and every rule below it is an implication that holds vacuously over
 * an empty row set.
 *
 *  1. **The engine never ran ⇒ 2.** Nothing was discharged *by the engine that
 *     was asked for*, whatever the rows say, because no solver loaded.
 *  2. **Nothing to verify ⇒ 2.** Exit 0 means "every obligation discharged",
 *     and a model that states none has not been shown anything. A build that
 *     went green because every requirement was deleted is the failure this lane
 *     exists to prevent; the report's own sentence says which of the two
 *     happened.
 *
 * Then the order of the three row tests IS the contract: a violation outranks
 * every forgiveness, a design the model admits is never a violation, and an
 * inconclusive nobody forgave is 2. Reading it in any other order is how a
 * refutation ends up forgiven by a flag scoped to undecided obligations.
 */
function exitCodeOf(results: readonly ObligationVerdict[], toolAbsent: boolean): 0 | 1 | 2 {
  if (toolAbsent) return 2;
  if (results.length === 0) return 2;
  if (results.some((r) => r.claim === 'refuted')) return 1;
  if (results.some((r) => r.claim === 'design-admitted')) return 2;
  if (results.some((r) => !r.discharged && !r.forgiven)) return 2;
  // A clause true of every model was proved and shows nothing about this one, so it is not a discharge.
  if (results.some((r) => r.tautology)) return 2;
  return 0;
}

/**
 * One row's code, as a diagnostic the whole lane files under one source.
 *
 * The severity is READ FROM THE CODE ({@link VERIFICATION_ERROR_CODES}), never fixed at
 * `info`. Every code this lane emitted before the SMT engine landed said what
 * the tool had NOT decided, and info was right for all of them; a refutation
 * and a `--strict-vacuity` vacuity say something about the MODEL, and a
 * consumer filtering on severity would have seen the loudest verdict in the run
 * at the same level as "this construct is outside the fragment".
 */
function verdictFinding(r: ObligationVerdict): Finding {
  return {
    severity: r.code !== null && VERIFICATION_ERROR_CODES.has(r.code) ? 'error' : 'info',
    message: `${r.requirement?.qualifiedName ?? r.clause.qualifiedName}: ${r.detail}`,
    elementId: r.clause.id,
    elementName: r.clause.qualifiedName,
    code: r.code as string,
    hint: r.forgiven
      ? 'This row was forgiven by `--allow-inconclusive`, which lowers exactly the undecided codes and nothing else; the claim itself is unchanged and the record still says `inconclusive`.'
      : r.claim === 'refuted'
        ? 'The requirement does not hold with every feature at the value the model binds it to. Read the witness on the row, fix the design or the requirement, and re-run; `--allow-inconclusive` does not forgive a violation and exit 1 outranks it.'
        : 'The obligation is not discharged. Run `npm run sysprose -- obligations <file>` to see what it stands on, and read `docs/DIAGNOSTIC-CODES.md` for what this code means.',
  };
}

/* ═════════════════════════════ consistency ══════════════════════════════ */

/**
 * `consistency` — the second command in this lane that JUDGES, and the second
 * one whose exit code is a verdict.
 *
 * IT ASKS A DIFFERENT QUESTION FROM `verify`, and the difference is the whole
 * reason it is a separate command rather than a flag. `verify` asks whether
 * each requirement HOLDS of the design the file describes; this asks whether
 * the requirements could be met by ANY design at all. So the two disagree by
 * construction on a file whose values violate a requirement — `verify` refutes
 * it, and this reports the requirement set as perfectly consistent — and a
 * reader who took one for the other would read a satisfiable requirement set as
 * a passing design.
 *
 * WHAT THEY DO NOT DISAGREE ABOUT is what a requirement MEANS: both read
 * `assume ⇒ require`, the reading the shipped library states in
 * `Requirements::RequirementCheck`. Two judging commands that disagreed about
 * that would be two definitions of the word "requirement" in one tool.
 *
 * THREE RULES THIS FUNCTION EXISTS TO ENFORCE, on top of the engine's own:
 *
 *  1. **An absent solver is never a green build.** There is no second engine
 *     here — a point evaluation cannot answer a satisfiability question — so an
 *     absent backend is `verification/tool-absent` over the whole run,
 *     inconclusive, exit 2, and `--allow-inconclusive` does not lower it.
 *  2. **Nothing decided is never a green build.** Exit 0 says every requirement
 *     set on every subject was shown satisfiable. A model that states no
 *     requirement, or one whose requirements state no relation this lane
 *     encodes, has been shown nothing — and that stays exit 2 with the flag and
 *     without it, exactly as it does for `verify`.
 *  3. **An inconsistency is exit 1.** It is a DECIDED finding about the model,
 *     of the same kind as a refutation and of the same loudness: an error in
 *     the report, and the one thing here that outranks every forgiveness.
 */

/** How a consistency run is narrowed and what it is allowed to forgive. */
export interface ConsistencyReportOptions {
  /** Only the subject types conforming to this element. */
  subjectId?: ElementId;
  /** Re-pin the literal feature values as axioms — a different, weaker question. */
  withValues?: boolean;
  /** Run the deletion loop, and earn the word "minimal". */
  minimize?: boolean;
  /** The deletion loop's budget, in core members. */
  maxCore?: number;
  /** The per-check budget in ms. */
  timeoutMs?: number;
  /** Lower 2 → 0 for {@link ALLOW_INCONCLUSIVE_CODES} only. Never over rules 1–3 above. */
  allowInconclusive?: boolean;
  /** The file's bytes, so the report binds the text as well as the graph. */
  sourceText?: string;
}

/** A requirement set as the report gives it: the engine's group, with what the file says beside what was asserted. */
export interface ConsistencyReportGroup extends ConsistencyGroup {
  requirements: (ConsistencyRequirement & {
    /** Present when nothing of the requirement was asserted because a tag leaves its clause out. */
    clausesUnderTag?: ClausesUnderTag;
    /** Present when the requirement has a clause and no relation of its own: where its clauses are, or that they hold no formula. */
    noFormula?: string;
  })[];
  core: (CoreMember & {
    /**
     * On a requirement's clause: what the requirement says in words, as written; `''` when it has none. No check has read
     * it. A conflict of the clauses may be one the words do not have.
     */
    statement?: string;
  })[];
}

/** {@link ConsistencyReportGroup} for each group of a run. */
function reportGroups(model: Model, groups: readonly ConsistencyGroup[]): ConsistencyReportGroup[] {
  const left = clausesUnderTag(model);
  const inherited = new Map(contractsOf(model).map((c) => [c.id, c.clausesInheritedFrom]));
  // Clauses it inherits are filed on their owner, which is asked about here only where it stands on this subject too.
  const onOwner = (g: ConsistencyGroup, id: ElementId): string | undefined => {
    const owners = inherited.get(id) ?? [];
    if (owners.length === 0) return undefined;
    const here = owners.filter((o) => g.requirements.some((q) => q.id === o.id)).length;
    return `its clauses are on ${owners.map((o) => `\`${o.qualifiedName}\``).join(' and ')}, and are ${here === owners.length ? 'counted there' : `not ${here > 0 ? 'all ' : ''}part of this question`}`;
  };
  return groups.map((g) => ({
    ...g,
    requirements: g.requirements.map((q) => {
      if (q.asserted + q.refused > 0) return q;
      const t = left.get(q.id);
      if (t !== undefined) return { ...q, clausesUnderTag: t };
      const noFormula = onOwner(g, q.id) ?? noFormulaSentence(model, q.id);
      return noFormula === undefined ? q : { ...q, noFormula };
    }),
    core: g.core.map((m) => (m.requirement === null ? m : { ...m, statement: requirementStatement(model, m.requirement.id).trim() })),
  }));
}

/** What a consistency run came to, with the arithmetic behind its exit code. */
export interface ConsistencyReport {
  /** True when no solver loaded: every group is `verification/tool-absent`. */
  toolAbsent: boolean;
  /** Was the question asked at the model's own values? */
  withValues: boolean;
  minimize: boolean;
  maxCore: number;
  /** The feature values released because they are literals. Empty under `--with-values`. */
  released: string[];
  groups: (ConsistencyReportGroup & Answered)[];
  answers: AnswerCounts;
  /** Requirement sets shown satisfiable, with the refused count on each row. */
  consistent: number;
  /** Requirement sets nothing can satisfy. Each names a conflicting subset. */
  inconsistent: number;
  inconclusive: number;
  /** How many inconclusive groups `--allow-inconclusive` lowered. */
  forgiven: number;
  allowInconclusive: boolean;
  /** How many requirements were considered at all. */
  requirements: number;
  /** How many relations a gate or the encoder refused, over the whole run. */
  refused: number;
  /** How many requirements brought no relation: text alone, or a clause that a tag leaves out. */
  noFormalClause: number;
  /**
   * How many requirements apply at NO point their own set admits.
   *
   * The price of the implication reading, published as a figure: a set of
   * implications is satisfiable by falsifying every antecedent, so a
   * requirement nothing can engage is named rather than left inside the word
   * "consistent". `0` when no solver ran — nothing was asked.
   */
  unengageable: number;
  /** Total solver checks. */
  checks: number;
  exitCode: 0 | 1 | 2;
  /** The per-check budget the run used, or `null` when no solver ran. */
  timeoutMs: number | null;
  modelVersion: ModelVersion;
  diagnostics: Diagnostic[];
}

/**
 * Decide whether the requirements on each subject can hold at once.
 *
 * Asynchronous because resolving the backend is a dynamic import — the same
 * one `verifyModel` makes, through the same `loadZ3()`, so the two commands
 * cannot disagree about whether a solver exists.
 */
export async function consistencyReport(model: Model, opts: ConsistencyReportOptions = {}): Promise<ConsistencyReport> {
  const reading = satisfiedReading(model);
  return asReported(reading, await consistencyRead(reading, askedOf(reading, opts)));
}

async function consistencyRead(model: Model, opts: ConsistencyReportOptions = {}): Promise<ConsistencyReport> {
  const allowInconclusive = opts.allowInconclusive === true;
  const withValues = opts.withValues === true;
  const minimize = opts.minimize === true;
  const maxCore = opts.maxCore ?? DEFAULT_MAX_CORE;
  const modelVersion = modelVersionOf(model, opts.sourceText);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const load = await loadZ3();

  if (load.absent) {
    // No fallback, and no partial answer: a satisfiability question has no
    // point-evaluation counterpart, so there is nothing to degrade to. The
    // CENSUS is still taken, because "0 requirement(s) on 0 subject(s)" over a
    // file full of requirements would let an absent solver read as an empty
    // model — the same trap `verify` closes by reporting every obligation as
    // `tool-absent` rather than reporting none.
    const census = consistencyCensus(
      model,
      {
        ...(opts.subjectId !== undefined ? { subjectId: opts.subjectId } : {}),
        withValues,
        minimize,
        maxCore,
      },
      {
        code: 'verification/tool-absent',
        detail: `no solver ran, so nothing was decided about this requirement set: solver absent — ${load.reason}`,
      },
    );
    return {
      toolAbsent: true,
      withValues,
      minimize,
      maxCore,
      released: census.released,
      ...withAnswers('consistency', 'groups', reportGroups(model, census.groups), answerOfConsistency),
      consistent: 0,
      inconsistent: 0,
      inconclusive: census.groups.length,
      // Never forgiven, whatever the flag says: `verification/tool-absent` is
      // not in the flag's scope, and a run that decided nothing is exit 2 in
      // any case.
      forgiven: 0,
      allowInconclusive,
      requirements: census.requirements,
      refused: census.refused.length,
      // Both figures come from the census's own deduplicated totals rather than
      // from a sum over the groups: a contract about a supertype is a member of
      // every subtype's group, and a sum would report one relation as two.
      noFormalClause: census.noFormalClause,
      unengageable: 0,
      checks: 0,
      exitCode: 2,
      timeoutMs: null,
      modelVersion,
      diagnostics: numbered([
        {
          severity: 'info',
          message: `no requirement set was checked: solver absent — ${load.reason}`,
          code: 'verification/tool-absent',
          hint: 'Install the solver and re-run. There is no point-evaluation engine for this question — whether a requirement set is satisfiable is not something the model’s own values can answer — so an absent solver decides nothing here, exits 2, and `--allow-inconclusive` does not lower it.',
        },
      ]),
    };
  }

  const result = await checkConsistency(model, {
    backend: load,
    ...(opts.subjectId !== undefined ? { subjectId: opts.subjectId } : {}),
    withValues,
    minimize,
    maxCore,
    timeoutMs,
  });

  const groups = reportGroups(model, result.groups);
  const forgiven = allowInconclusive
    ? result.groups.filter(
        (g) => g.outcome === 'inconclusive' && g.code !== null && ALLOW_INCONCLUSIVE_CODES.has(g.code),
      ).length
    : 0;
  const consistent = result.groups.filter((g) => g.outcome === 'consistent').length;
  const inconsistent = result.groups.filter((g) => g.outcome === 'inconsistent').length;
  const inconclusive = result.groups.filter((g) => g.outcome === 'inconclusive').length;

  return {
    toolAbsent: false,
    withValues,
    minimize,
    maxCore,
    released: result.released,
    ...withAnswers('consistency', 'groups', groups, answerOfConsistency),
    consistent,
    inconsistent,
    inconclusive,
    forgiven,
    allowInconclusive,
    requirements: result.requirements,
    refused: result.refused.length,
    noFormalClause: result.noFormalClause,
    unengageable: result.unengageable.length,
    checks: result.checks,
    exitCode: consistencyExitCode({ consistent, inconsistent, inconclusive, forgiven }),
    timeoutMs: result.timeoutMs ?? null,
    modelVersion,
    diagnostics: numbered(consistencyFindings({ ...result, groups }, allowInconclusive)),
  };
}

/**
 * The exit code of a consistency run.
 *
 * The order IS the contract, and the first test comes before the rows for the
 * same reason it does in `exitCodeOf`: a run that decided nothing must never be
 * green. "No requirement in this file states a relation I can encode, so
 * everything is fine" is indistinguishable from "every requirement set is
 * satisfiable", and only one of them is worth exit 0.
 *
 *  1. **Nothing decided ⇒ 2**, whatever `--allow-inconclusive` says.
 *  2. **An inconsistency ⇒ 1.** Decided, about the model, and it outranks
 *     every forgiveness.
 *  3. **An inconclusive nobody forgave ⇒ 2.**
 */
function consistencyExitCode(counts: {
  consistent: number;
  inconsistent: number;
  inconclusive: number;
  forgiven: number;
}): 0 | 1 | 2 {
  if (counts.consistent + counts.inconsistent === 0) return 2;
  if (counts.inconsistent > 0) return 1;
  if (counts.inconclusive - counts.forgiven > 0) return 2;
  return 0;
}

/**
 * What a consistency run files, under the lane's one source and one prefix.
 *
 * One ERROR per inconsistent requirement set, naming its conflicting subset —
 * anchored at the first member so an editor has somewhere to point, with every
 * member named in the sentence and every member's element id and qualified name
 * in the report's own `core` array. One INFO per refused relation, because a
 * relation that disappears from a satisfiability question reads as one that was
 * satisfied. One INFO per requirement that states nothing formally, for the
 * same reason. One INFO per requirement the set can never engage, which is what
 * the implication reading costs. One INFO per undecided set, carrying the code
 * the exit contract is written over.
 *
 * EVERY LIST IT WALKS IS ALREADY DEDUPLICATED, and that is load-bearing rather
 * than tidy: a contract about a supertype is a member of every subtype's group,
 * so a findings loop over the groups would file the same refusal twice about
 * the same element the moment a model has a type hierarchy.
 */
function consistencyFindings(
  result: Omit<ConsistencyResult, 'groups'> & { groups: ConsistencyReportGroup[] },
  allowInconclusive: boolean,
): Finding[] {
  const out: Finding[] = [];
  for (const group of result.groups) {
    const where = group.subject?.typeQualifiedName ?? group.subject?.typeRef ?? 'no declared subject';
    if (group.outcome === 'inconsistent') {
      const anchor = group.core[0];
      out.push({
        severity: 'error',
        message:
          `the requirement set on ${where} cannot be satisfied: ${group.detail}`,
        ...(anchor ? { elementId: anchor.id, elementName: anchor.qualifiedName } : {}),
        code: INCONSISTENT_REQUIREMENTS_CODE,
        hint:
          'Every member of the subset is named on the row and in the report’s `core`, by element id and qualified name; removing or weakening any one of them is where a fix starts. ' +
          (group.core.some((m) => m.statement) ? 'Read each clause against its requirement’s text first (`statement` in the `core`): a clause that does not say what the text says can be the whole conflict. ' : '') +
          (group.minimized
            ? 'The deletion loop ran to completion, so no member of this subset is redundant.'
            : 'Re-run with `--minimize` to reduce the subset to one where every member is needed; until it has run, this is a conflicting subset and not a minimal one.'),
      });
    } else if (group.outcome === 'inconclusive' && group.code !== null) {
      const forgiven = allowInconclusive && ALLOW_INCONCLUSIVE_CODES.has(group.code);
      out.push({
        severity: 'info',
        message: `the requirement set on ${where} was not decided: ${group.detail}`,
        code: group.code,
        hint: forgiven
          ? 'This row was forgiven by `--allow-inconclusive`, which lowers exactly the undecided codes and nothing else; nothing was shown about this requirement set, and a run in which NOTHING was decided is exit 2 with the flag and without it.'
          : 'Nothing is claimed about this requirement set. Read `docs/DIAGNOSTIC-CODES.md` for what this code means, and `npm run sysprose -- obligations <file> --missing` for what this lane would not decide.',
      });
    }
  }
  // One INFO per requirement that states nothing formally, each filed ONCE.
  // The verdict sentence carries the count; this is where a reader finds out
  // WHICH requirements it counted, and it is filed beside the refusals for the
  // same reason: a requirement that vanishes from a satisfiability question
  // reads as one that was satisfied.
  const prose = new Set<string>();
  for (const group of result.groups) {
    for (const requirement of group.requirements) {
      if (requirement.asserted + requirement.refused > 0) continue;
      if (prose.has(requirement.id)) continue;
      prose.add(requirement.id);
      const t = requirement.clausesUnderTag;
      out.push({
        severity: 'info',
        message: `"${requirement.declaredName ?? requirement.qualifiedName}" ${t ? `${underTagSentence(t)}, so it was not part of the question` : requirement.noFormula !== undefined ? `has a clause and no relation of its own: ${requirement.noFormula}` : 'carries prose and no relation, so it was not part of the question'}.`,
        elementId: requirement.id,
        elementName: requirement.qualifiedName,
        code: 'verification/unsupported-construct',
        hint: t
          ? `Remove the \`#${t.kind}\` tag if the requirement binds, and its clause is part of the question.`
          : requirement.noFormula !== undefined
            ? 'No gate refused it: what it requires is said elsewhere, or not as a formula. The sentence says whether that was part of the question.'
            : 'No gate refused it — the file simply does not say, formally, what it requires. Add a `require constraint { … }` clause, or read the count beside the verdict as how many of the requirements on this subject the answer is not about.',
      });
    }
  }
  // One INFO per requirement the set can never engage — the same fact `verify`
  // files as `verification/vacuous`, one level up: an antecedent nothing
  // satisfies discharges its requirement for free.
  for (const requirement of result.unengageable) {
    out.push({
      severity: 'info',
      message:
        `"${requirement.shortId || requirement.qualifiedName}" applies at no point this requirement set admits: ` +
        `its assumptions (${requirement.assumptions.map((a) => `\`${a}\``).join(', ')}) cannot hold here.`,
      elementId: requirement.id,
      elementName: requirement.qualifiedName,
      code: 'verification/vacuous',
      hint: 'Each requirement is read as `assume ⇒ require`, so a requirement whose assumptions cannot hold beside the rest of the set is met for free and says nothing about the design. Read the assumptions named on the row: either they contradict themselves, or another requirement in the set rules them out. The set is satisfiable and the witness is printed, but a set that holds only because a requirement in it never applies is not reported consistent — vacuity is inconclusive in this lane, exits 2, and no flag lowers it.',
    });
  }
  for (const refusal of result.refused) {
    out.push({
      severity: 'info',
      message: `\`${refusal.expression}\` was not asserted: ${refusal.detail}.`,
      elementId: refusal.id,
      elementName: refusal.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `The relation is listed with its reason rather than dropped, and the count travels with every verdict: an inconsistency found without it is still an inconsistency, but a requirement set that reaches it is undecided rather than consistent, since the very relation that was refused may exclude the point found (\`${refusal.reason}\`).`,
    });
  }
  return out;
}

/* ────────────────────────────── refine ──────────────────────────────────── */

/**
 * `refine` — the THIRD subcommand that judges, and the one whose question is
 * about an architecture rather than about a requirement.
 *
 * The exit contract is the lane's, read the same three ways it is read for
 * `consistency`:
 *
 *  1. **Nothing decided ⇒ 2.** A file that states no decomposition — no
 *     contract satisfied by a part that owns another contract-bearing part —
 *     has been shown nothing, and exit 0 would say every architecture in it was
 *     shown to refine. That stays 2 with `--allow-inconclusive` and without it.
 *  2. **A refuted obligation ⇒ 1.** It is a DECIDED finding about the model, of
 *     the same kind as a refutation under `verify`: the component contracts
 *     admit an implementation that breaks the system contract, and the witness
 *     names it.
 *  3. **A vacuity ⇒ 2, always.** §2's rule for this lane is one claim word and
 *     one exit code: a decomposition whose sub-contracts, connections and
 *     system assumption cannot hold together entails every obligation for
 *     free, and no flag launders that into a pass.
 *
 * `--allow-inconclusive` is scoped exactly as it is everywhere else — the two
 * UNDECIDED codes and nothing more — so `verification/contract-set-vacuous` and
 * `verification/refinement-undecided` are never lowered by it.
 */

/** How a refinement run is narrowed and what it is allowed to forgive. */
export interface RefinementReportOptions {
  /** Only the decomposition at this element: a system contract, or a part in it. */
  elementId?: ElementId;
  /** Which family of edges to read. Only `composition` is answered today. */
  via?: RefinementVia;
  /** Read a bare `connect` as a value equality — the OCRA reading, opt-in. */
  connectionsAsEqualities?: boolean;
  /** The per-check budget in ms. */
  timeoutMs?: number;
  /** Lower 2 → 0 for {@link ALLOW_INCONCLUSIVE_CODES} only. Never over rules 1–3 above. */
  allowInconclusive?: boolean;
  /** The file's bytes, so the report binds the text as well as the graph. */
  sourceText?: string;
}

/** What a refinement run came to, with the arithmetic behind its exit code. */
/** A decomposition with its answer, and one on each obligation of it. */
export type AnsweredRefinementGroup = Omit<RefinementGroup, 'obligations'> & { obligations: (RefinementObligation & Answered)[] } & Answered;

const refinementAnswers = (groups: readonly RefinementGroup[]): { groups: AnsweredRefinementGroup[]; answers: AnswerCounts } =>
  withAnswers('refine', 'groups', groups.map((g) => ({ ...g, obligations: answered(g.obligations, answerOfRefinementStep) })), answerOfRefinement);

export interface RefinementReport {
  /** True when no solver loaded: every group is `verification/tool-absent`. */
  toolAbsent: boolean;
  via: RefinementVia;
  /** Was the OCRA reading of a bare `connect` opted into? */
  connectionsAsEqualities: boolean;
  groups: AnsweredRefinementGroup[];
  answers: AnswerCounts;
  /** Decompositions whose obligations were all discharged non-vacuously. */
  refined: number;
  /** Decompositions with at least one refuted obligation. Each names a witness. */
  notRefined: number;
  /** Decompositions whose contract set cannot hold together at all. */
  vacuous: number;
  inconclusive: number;
  /** How many inconclusive groups `--allow-inconclusive` lowered. */
  forgiven: number;
  allowInconclusive: boolean;
  /** How many contracts the model states at all. */
  contracts: number;
  /**
   * `derive`/`refine` edges whose other end states no contract this lane reads.
   *
   * A `derive requirement Child from rig;` names a part, so it forms no chain —
   * and a run reporting only the chains would tell a reader their file states
   * none at all. Counted so the sentence can be true.
   */
  unreadEdges: number;
  /** The γ census, over the whole run. */
  bindEqualities: number;
  itemFlows: number;
  connectionEqualities: number;
  /** How many connectors nothing read as an equality. */
  notEncoded: number;
  /** How many relations a gate or the encoder refused. */
  refused: number;
  /** Total solver checks. */
  checks: number;
  exitCode: 0 | 1 | 2;
  /** The per-check budget the run used, or `null` when no solver ran. */
  timeoutMs: number | null;
  modelVersion: ModelVersion;
  diagnostics: Diagnostic[];
}

/**
 * Decide whether each decomposition's component contracts entail its system
 * contract.
 *
 * Asynchronous because resolving the backend is a dynamic import — the same one
 * `verifyModel` and `consistencyReport` make, through the same `loadZ3()`, so
 * the three commands cannot disagree about whether a solver exists.
 */
export async function refinementReport(model: Model, opts: RefinementReportOptions = {}): Promise<RefinementReport> {
  const reading = everyValueReading(pathValuesNested(model));
  return asReported(reading, await refinementRead(reading, askedOf(reading, opts)));
}

async function refinementRead(model: Model, opts: RefinementReportOptions = {}): Promise<RefinementReport> {
  const allowInconclusive = opts.allowInconclusive === true;
  const via = opts.via ?? 'composition';
  const connectionsAsEqualities = opts.connectionsAsEqualities === true;
  const modelVersion = modelVersionOf(model, opts.sourceText);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const load = await loadZ3();

  if (load.absent) {
    // No fallback and no partial answer: a refinement obligation is a claim
    // about every implementation the contracts admit, and the model's own
    // values cannot answer it — there is no point evaluation to degrade to.
    // The CENSUS is still taken, so an absent solver cannot read as a file with
    // no architecture in it.
    // THE NOUN FOLLOWS THE FAMILY. A `--via derive` run reads no decomposition
    // at all, and a tool-absent sentence that called its chain one would tell a
    // reader their file states an architecture it does not — the same rule the
    // solved path already obeys.
    const noun =
      via === 'composition'
        ? 'decomposition'
        : via === 'all'
          ? 'decomposition or chain'
          : `\`${via}\` chain`;
    const census = refinementCensus(
      model,
      {
        ...(opts.elementId !== undefined ? { elementId: opts.elementId } : {}),
        via,
        connectionsAsEqualities,
      },
      {
        code: 'verification/tool-absent',
        detail: `no solver ran, so nothing was decided about this ${noun}: solver absent — ${load.reason}`,
      },
    );
    return {
      toolAbsent: true,
      via,
      connectionsAsEqualities,
      ...refinementAnswers(census.groups),
      refined: 0,
      notRefined: 0,
      vacuous: 0,
      inconclusive: census.groups.length,
      // Never forgiven, whatever the flag says: `verification/tool-absent` is
      // not in the flag's scope, and a run that decided nothing is exit 2 in
      // any case.
      forgiven: 0,
      allowInconclusive,
      contracts: census.contracts,
      unreadEdges: census.unreadEdges,
      bindEqualities: census.bindEqualities,
      itemFlows: census.itemFlows,
      connectionEqualities: census.connectionEqualities,
      notEncoded: census.notEncoded.length,
      refused: census.refused.length,
      checks: 0,
      exitCode: 2,
      timeoutMs: null,
      modelVersion,
      diagnostics: numbered([
        {
          severity: 'info',
          message: `no ${noun} was checked: solver absent — ${load.reason}`,
          code: 'verification/tool-absent',
          hint: 'Install the solver and re-run. There is no point-evaluation engine for this question — a refinement obligation is a claim about every implementation the contracts admit, not about the values in the file — so an absent solver decides nothing here, exits 2, and `--allow-inconclusive` does not lower it.',
        },
      ]),
    };
  }

  const result = await checkRefinement(model, {
    backend: load,
    ...(opts.elementId !== undefined ? { elementId: opts.elementId } : {}),
    via,
    connectionsAsEqualities,
    timeoutMs,
  });

  const refined = result.groups.filter((g) => g.outcome === 'refined').length;
  const notRefined = result.groups.filter((g) => g.outcome === 'not-refined').length;
  const vacuous = result.groups.filter((g) => g.outcome === 'vacuous').length;
  const inconclusive = result.groups.filter((g) => g.outcome === 'inconclusive').length;
  const forgiven = allowInconclusive
    ? result.groups.filter(
        (g) =>
          g.outcome === 'inconclusive' && g.code !== null && ALLOW_INCONCLUSIVE_CODES.has(g.code),
      ).length
    : 0;

  return {
    toolAbsent: false,
    via,
    connectionsAsEqualities,
    ...refinementAnswers(result.groups),
    refined,
    notRefined,
    vacuous,
    inconclusive,
    forgiven,
    allowInconclusive,
    contracts: result.contracts,
    unreadEdges: result.unreadEdges,
    bindEqualities: result.bindEqualities,
    itemFlows: result.itemFlows,
    connectionEqualities: result.connectionEqualities,
    notEncoded: result.notEncoded.length,
    refused: result.refused.length,
    checks: result.checks,
    exitCode: refinementExitCode({ refined, notRefined, vacuous, inconclusive, forgiven }),
    timeoutMs: result.timeoutMs ?? null,
    modelVersion,
    diagnostics: numbered(refinementFindings(result, allowInconclusive)),
  };
}

/**
 * The exit code of a refinement run.
 *
 * The order IS the contract, and the first test comes before the rows for the
 * same reason it does in {@link consistencyExitCode}: a run that decided
 * nothing must never be green. "This file states no decomposition I can read,
 * so everything is fine" is indistinguishable from "every architecture in it
 * refines", and only one of them is worth exit 0.
 */
function refinementExitCode(counts: {
  refined: number;
  notRefined: number;
  vacuous: number;
  inconclusive: number;
  forgiven: number;
}): 0 | 1 | 2 {
  if (counts.refined + counts.notRefined === 0) return 2;
  if (counts.notRefined > 0) return 1;
  // A vacuity is inconclusive under every command of this lane and no flag
  // lowers it, so it is tested BEFORE the forgiveness arithmetic rather than
  // inside it.
  if (counts.vacuous > 0) return 2;
  if (counts.inconclusive - counts.forgiven > 0) return 2;
  return 0;
}

/**
 * What a refinement run files, under the lane's one source and one prefix.
 *
 * One ERROR per decomposition that does not refine, anchored at the system
 * contract with the failing obligation named. One INFO per vacuous set, per
 * undecided set, per refused relation, and per connector nothing read as an
 * equality — that last one because a connection that disappears from a
 * refinement question reads as one that carried a value it does not carry, and
 * §3.6 requires it to be listed with the `bind` hint rather than counted.
 */
function refinementFindings(
  result: RefinementResult,
  allowInconclusive: boolean,
): Finding[] {
  const out: Finding[] = [];
  for (const group of result.groups) {
    const where = group.shortId || group.system.qualifiedName;
    // WHAT THE ROW IS ABOUT depends on the family it came from, and a message
    // that named a part for a derivation chain would attribute the answer to an
    // architecture the `derive` edge never mentioned: a derivation joins two
    // REQUIREMENTS, and `group.part` is `null` there for exactly that reason.
    const subject =
      group.part !== null
        ? `the components of \`${group.part.qualifiedName}\``
        : `the ${group.via === 'derive' ? 'derived' : 'refining'} requirement(s) of \`${group.system.qualifiedName}\``;
    const scope =
      group.part !== null
        ? `the decomposition under \`${group.part.qualifiedName}\``
        : `the ${group.via === 'derive' ? 'derivation' : 'refinement'} chain under \`${group.system.qualifiedName}\``;
    if (group.outcome === 'not-refined') {
      const failing = group.obligations.find((o) => o.outcome === 'refuted');
      out.push({
        severity: 'error',
        message: `${subject} do not refine ${where}: ${group.detail}`,
        elementId: failing?.component?.id ?? group.system.id,
        elementName: failing?.component?.qualifiedName ?? group.system.qualifiedName,
        code: group.code ?? REFINEMENT_FAILED_CODE,
        hint:
          group.part !== null
            ? 'Read the witness on the failing row: it is an implementation every component contract admits and the system contract forbids. The obligations are Cimatti’s Theorem 1 in normal form (`nf(C) = ¬A ∨ G`), so a component whose assumption is false contributes nothing — strengthening a sibling’s guarantee, or connecting the quantity the assumption is about, is where a fix starts. Nothing here is about ordering or time.'
            : 'Read the witness on the failing row: it satisfies every requirement written down from this one and breaks the one they were written from — or it satisfies the parent’s assumption and not the child’s, which is a child that applies in fewer situations than the parent’s guarantee is claimed in. The two obligations are `A_R ⊨ A_D` (the derived set assumes no more) and `A_R ∧ ⋀ nf(C_D) ⊨ G_R` (together they entail what the parent promised), read with the orientation the mapper stores: `derive requirement D from R` makes R the parent, and `refine requirement X by Y` makes X the parent. Weaken the child’s assumption, strengthen its guarantee, or correct the direction of the edge. Nothing here is about ordering or time.',
      });
    } else if (group.outcome === 'vacuous') {
      out.push({
        severity: 'info',
        message: `${scope} was not decided — ${group.detail}`,
        elementId: group.system.id,
        elementName: group.system.qualifiedName,
        code: CONTRACT_SET_VACUOUS_CODE,
        hint: 'The sub-contracts, the connections and the system assumption cannot hold together, so every refinement obligation over them is entailed by a contradiction and none of them says anything about the architecture. Read the core named on the row for the statements that collide. It is inconclusive, exits 2, and no flag lowers it.',
      });
    } else if (group.outcome === 'inconclusive' && group.code !== null) {
      const forgiven = allowInconclusive && ALLOW_INCONCLUSIVE_CODES.has(group.code);
      out.push({
        severity: 'info',
        message: `${scope} was not decided: ${group.detail}`,
        elementId: group.system.id,
        elementName: group.system.qualifiedName,
        code: group.code,
        hint: forgiven
          ? 'This row was forgiven by `--allow-inconclusive`, which lowers exactly the undecided codes and nothing else; nothing was shown about this decomposition, and a run in which NOTHING was decided is exit 2 with the flag and without it.'
          : 'Nothing is claimed about this decomposition. Read `docs/DIAGNOSTIC-CODES.md` for what this code means, and `npm run sysprose -- contracts <file>` for what each contract states.',
      });
    }
  }
  for (const connection of result.notEncoded) {
    out.push({
      severity: 'info',
      message: `\`${connection.qualifiedName}\` was not read as an equality: ${connection.hint}`,
      elementId: connection.id,
      elementName: connection.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `A connection joins ${connection.ends.length} feature(s) and states nothing about their values, so γ — the connection assertion — does not assert one. \`--connections-as-equalities\` opts into the OCRA reading, in which it does, and the fact is then printed on every verdict line. Counter-evidence, recorded rather than buried: the one published SysML v2 → OCRA path translates \`connect\` and \`bind\` alike, so this refusal is a stricter reading than that path takes.`,
    });
  }
  for (const refusal of result.refused) {
    out.push({
      severity: 'info',
      message: `\`${refusal.expression}\` was not asserted: ${refusal.detail}.`,
      elementId: refusal.id,
      elementName: refusal.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `The relation is listed with its reason rather than dropped, and the count travels with every verdict (\`${refusal.reason}\`). Any refused conjunct of a system contract stands the whole decomposition down as undecided, because dropping it would weaken the very goal being proved. On a component contract the half it came from decides: a refused \`require\` conjunct only weakens that component's normal form, which a proof survives, while a refused \`assume\` conjunct STRENGTHENS it — dropping \`a₂\` turns \`¬a₁ ∨ ¬a₂ ∨ G\` into \`¬a₁ ∨ G\` — so that contract is left out of the premise set entirely and its own obligation (4) is undecided.`,
    });
  }
  return out;
}

/* ───────────────────────────── the bounds report ─────────────────────────── */

/**
 * `bounds` — the tightest value a measure can take under the model's axioms.
 *
 * THE EXIT CONTRACT OF THIS REPORT, stated once:
 *
 *  1. **0 only for a bound that was DECIDED.** An optimum νZ gave and two plain checks confirmed, an
 *     exact supremum or infimum it proved is approached and never attained, or
 *     an unboundedness it proved — all three are answers about the model. A
 *     value with no optimality claim is not one of them.
 *  2. **There is no 1.** This command judges nothing: it reports the tightest
 *     value the axioms admit, and a number is not a violation. §2 reserves 1
 *     for a refuted obligation, and a bounds run has none.
 *  3. **2 for everything else**, the way every other command in this lane
 *     spends it: an absent solver, a timeout, an axiom set that cannot hold
 *     together, a measure no relation reads — and a bound νZ does not certify
 *     as the optimum, which is its own code precisely so that no flag can lower
 *     it into 1.
 *
 * There is no `--allow-inconclusive` here, deliberately: the flag's whole scope
 * is the two UNDECIDED codes, and forgiving them would leave a run whose only
 * answer was "we could not certify this" reading as a run that answered.
 */

/** How a bounds run is aimed, released and bounded. */
export interface BoundsReportOptions {
  /**
   * The measure: a qualified name, the dotted path a constraint body writes, or
   * a feature name unique in the model — the same three spellings `--free`
   * takes, through the same resolver.
   */
  measure: string;
  /** `min`, `max`, or `both`. Default `max`. */
  sense?: BoundsSense;
  /** Feature values to release, in the spellings a person types. */
  free?: readonly string[];
  /** Release every value the file STATES (`--free all`). */
  freeAll?: boolean;
  /** Fold the `require` bodies in as `assume ⇒ require`, and say so on every line. */
  withRequirements?: boolean;
  /** The per-check budget in ms. */
  timeoutMs?: number;
  /** The file's bytes, so the report binds the text as well as the graph. */
  sourceText?: string;
}

/** What a bounds run came to, with the arithmetic behind its exit code. */
export interface BoundsReport {
  /** True when no solver loaded: every row is `verification/tool-absent`. */
  toolAbsent: boolean;
  /** The feature the run is about, or `null` when no relation reads it. */
  measure: MeasureRef | null;
  /** The measure as asked (`w.p2.load`), set only on a run refused for a value an instance may read otherwise. */
  asked?: string;
  bounds: (Bound & Answered)[];
  answers: AnswerCounts;
  withRequirements: boolean;
  /** The feature values released, sorted. */
  released: string[];
  /** The `require` bodies folded in, by requirement — empty without the flag. */
  requirements: string[];
  /** How many assertions the objective stood on, after the reachability trim. */
  axioms: number;
  /** How many relations a gate refused and nothing asserted. */
  refused: number;
  /** Is the script z3 saw nonlinear in its bytes — the question νZ turns on? */
  nonlinear: boolean;
  fragment: string;
  logic: string;
  /** The unsat core, when the assertions cannot hold together. */
  vacuityCore: string[];
  checks: number;
  exitCode: 0 | 1 | 2;
  /** The per-check budget the run used, or `null` when no solver ran. */
  timeoutMs: number | null;
  modelVersion: ModelVersion;
  diagnostics: Diagnostic[];
}

/**
 * Bound one measure, or say why it was not bounded.
 *
 * Asynchronous because resolving the backend is a dynamic import — the same one
 * `verifyModel`, `consistencyReport` and `refinementReport` make, through the
 * same `loadZ3()`, so the four commands cannot disagree about whether a solver
 * exists.
 */
export async function boundsReport(model: Model, opts: BoundsReportOptions): Promise<BoundsReport> {
  const reading = satisfiedReading(model);
  const asked = askedOf(reading, opts);
  const placed = { ...asked, measure: placedIn(reading, asked.measure), ...(asked.free === undefined ? {} : { free: [...asked.free].map((name) => placedIn(reading, name)) }) };
  try {
    return asReported(reading, await boundsRead(reading, placed));
  } catch (e) {
    throw e instanceof VerifyOptionError ? new VerifyOptionError(namesBack(reading, e.message)) : e;
  }
}

async function boundsRead(model: Model, opts: BoundsReportOptions): Promise<BoundsReport> {
  const sense: BoundsSense = opts.sense ?? 'max';
  const withRequirements = opts.withRequirements === true;
  const modelVersion = modelVersionOf(model, opts.sourceText);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rows = obligationsOf(model);
  // The revision `rows` was read at: the bound below reuses them only while
  // the model is still there (the solver's load is awaited in between).
  const rowsRev = model.rev;

  // THE MEASURE AND EVERY `--free` SPELLING ARE RESOLVED BEFORE ANYTHING RUNS,
  // through the resolver `--free` already uses: a spelling that named nothing
  // would otherwise print a bound over a design space the reader never asked
  // for, and one that named two things would bound whichever the model walk
  // reached first.
  const measure = resolveFreeFeatures(model, [opts.measure], rows, { measure: true });
  // `P::w::dia`, a value w has by its type, and `P::r::dia`, one of what the reference r is given, are the values `w.dia` and `r.dia` name.
  const placed = measure.features.size === 0 ? (placeNamed(model, opts.measure)?.feature ?? valueNamed(model, opts.measure)) : undefined;
  const isPlaced = placed?.eClass === 'AttributeUsage' || placed?.eClass === 'ReferenceUsage';
  if ((measure.unresolved.length > 0 && !isPlaced) || measure.ambiguous.length > 0) {
    throw new VerifyOptionError(
      measure.ambiguous.length > 0
        ? `--measure \`${opts.measure}\` names ${measure.ambiguous[0].candidates.length} elements of ` +
          `this model (${measure.ambiguous[0].candidates.join(', ')}). A bare name is accepted only ` +
          'where it is unique — write the qualified name of the one you mean.'
        : `--measure names nothing in this model: \`${opts.measure}\`. Write the qualified name, the ` +
          'dotted path a constraint body would use (`uav.endurance`), or a feature name unique in ' +
          `scope. Readable here: ${freeableSentence(rows)}`,
    );
  }
  // A REF THAT RESOLVES AND NO RELATION READS is NOT a usage error: it is a
  // fact about the model this report states in a row of its own, because
  // "unbounded" is arithmetically true of such a quantity and would read as a
  // finding about a design that never constrains it.
  const measureId =
    measure.features.values().next().value ??
    measure.unread
      .map((u) => model.all().find((el) => model.qualifiedName(el.id) === u.qualifiedName)?.id)
      .find((id): id is ElementId => id !== undefined) ??
    placed?.id;
  if (measureId === undefined) {
    throw new VerifyOptionError(
      `--measure names nothing in this model: \`${opts.measure}\`. Readable here: ${freeableSentence(rows)}`,
    );
  }
  // An instance's own symbol (`R::p1::m2`) where the measure is read through one.
  const resolvedSymbol = measure.features.keys().next().value;
  const measureSymbol =
    resolvedSymbol !== undefined && measure.features.get(resolvedSymbol) === measureId ? resolvedSymbol : undefined;

  const free = [...(opts.free ?? [])];
  const freed = resolveFreeFeatures(model, free, rows);
  const refusals: string[] = [];
  if (freed.unresolved.length > 0) {
    refusals.push(
      `--free names nothing in this model: \`${freed.unresolved.join('`, `')}\`. Write the qualified ` +
        'name, the dotted path a constraint body would use (`uav.cruisePower`), or a feature name ' +
        'unique in scope',
    );
  }
  for (const a of freed.ambiguous) {
    refusals.push(
      `--free \`${a.spelling}\` names ${a.candidates.length} elements of this model ` +
        `(${a.candidates.join(', ')}). A bare name is accepted only where it is unique`,
    );
  }
  for (const u of freed.unread) {
    refusals.push(
      `--free \`${u.spelling}\` resolves to ${u.qualifiedName}, which no relation in this model ` +
        `reads: releasing it would change nothing. Releasable here: ${freeableSentence(rows)}`,
    );
  }
  if (refusals.length > 0) {
    throw new VerifyOptionError(
      `${refusals.join('; ')}. A spelling that freed nothing would print a bound under a design ` +
        'space that was never in force.',
    );
  }

  const load = await loadZ3();
  const senses: Array<'min' | 'max'> = sense === 'both' ? ['min', 'max'] : [sense];

  if (load.absent) {
    // No fallback and no partial answer: a bound is a claim about every design
    // the axioms admit, and the value in the file is one of them rather than
    // the tightest. The CENSUS is still taken, so an absent solver cannot read
    // as a model with nothing to bound.
    const read = prepareBounds(model, {
      measureId,
      ...(measureSymbol !== undefined ? { measureSymbol } : {}),
      measureSpelling: opts.measure,
      free: freed.qualifiedNames,
      ...(opts.freeAll !== undefined ? { freeAll: opts.freeAll } : {}),
      withRequirements,
      rows,
      rowsRev,
    });
    const { measure: asked, requirements } = read.named === undefined ? read : namedByType({ measure: read.measure, requirements: read.requirements }, read.named);
    const prepared = { ...read, measure: asked, requirements };
    const detail =
      `no solver ran, so nothing was bounded: solver absent — ${load.reason}. ` +
      `The question would have been asked over ${prepared.assertions.length} assertion(s) — ` +
      `${withRequirements ? WITH_REQUIREMENTS_NOTE : AXIOMS_ONLY_NOTE}`;
    return {
      toolAbsent: true,
      measure: prepared.measure,
      ...withAnswers(
        'bounds',
        'bounds',
        senses.map((s): Bound => ({
          sense: s,
          outcome: 'inconclusive',
          code: 'verification/tool-absent',
          detail,
          value: null,
          siValue: null,
          term: '',
          witness: [],
          checks: 0,
        })),
        answerOfBound,
      ),
      withRequirements,
      released: prepared.released,
      requirements: prepared.requirements,
      axioms: prepared.assertions.length,
      refused: prepared.refused.length,
      nonlinear: prepared.syntacticNonlinear,
      fragment: 'qf-lra',
      logic: '',
      vacuityCore: [],
      checks: 0,
      exitCode: 2,
      timeoutMs: null,
      modelVersion,
      diagnostics: numbered([
        {
          severity: 'info',
          message: `no bound was computed: solver absent — ${load.reason}`,
          code: 'verification/tool-absent',
          hint: 'Install the solver and re-run. There is no point-evaluation engine for this question — the value in the file is one design the axioms admit, not the tightest one — so an absent solver decides nothing here and exits 2.',
        },
      ]),
    };
  }

  const result = await checkBounds(model, {
    backend: load,
    measureId,
    ...(measureSymbol !== undefined ? { measureSymbol } : {}),
    measureSpelling: opts.measure,
    sense,
    free: freed.qualifiedNames,
    ...(opts.freeAll !== undefined ? { freeAll: opts.freeAll } : {}),
    withRequirements,
    timeoutMs,
    rows,
    rowsRev,
  });

  return {
    toolAbsent: false,
    measure: result.measure,
    ...(result.asked !== undefined ? { asked: result.asked } : {}),
    ...withAnswers('bounds', 'bounds', result.bounds, answerOfBound),
    withRequirements: result.withRequirements,
    released: result.released,
    requirements: result.requirements,
    axioms: result.axioms,
    refused: result.refused.length,
    nonlinear: result.nonlinear,
    fragment: result.fragment,
    logic: result.logic,
    vacuityCore: result.vacuityCore,
    checks: result.checks,
    exitCode: boundsExitCode(result),
    timeoutMs: result.timeoutMs ?? null,
    modelVersion,
    diagnostics: numbered(boundsFindings(result)),
  };
}

/** The outcomes that are an ANSWER about the model, and therefore exit 0. */
const DECIDED_BOUNDS: ReadonlySet<string> = new Set([
  'optimum',
  'supremum',
  'infimum',
  'unbounded',
]);

/**
 * The exit code of a bounds run.
 *
 * The empty test comes first for the reason it does everywhere in this lane: a
 * run that decided nothing must never be green, and "this file gave me no row
 * to compute" is indistinguishable from "every bound was found" at exit 0.
 */
function boundsExitCode(result: BoundsResult): 0 | 1 | 2 {
  if (result.bounds.length === 0) return 2;
  return result.bounds.every((b) => DECIDED_BOUNDS.has(b.outcome)) ? 0 : 2;
}

/**
 * What a bounds run files, under the lane's one source and one prefix.
 *
 * Every row is an INFO, and that is the reading rule rather than a shrug: not
 * one of them is a defect in the model. A bound is a fact about what the axioms
 * admit, and the rows that are not bounds are this tool saying what it did not
 * establish — which is the one thing a silence could never say.
 */
function boundsFindings(result: BoundsResult): Finding[] {
  const out: Finding[] = [];
  const name = result.asked ?? result.measure?.qualifiedName ?? '';
  for (const bound of result.bounds) {
    if (bound.code === null) continue;
    out.push({
      severity: 'info',
      message: `${bound.sense} \`${name}\` was not established: ${bound.detail}`,
      ...(result.measure ? { elementId: result.measure.id, elementName: name } : {}),
      code: bound.code,
      hint:
        bound.code === OPTIMALITY_NOT_ESTABLISHED_CODE
          ? 'The value on the row is a bound z3 reached, not one it established as the tightest: νZ is complete for linear real arithmetic, and a product or a quotient of two features is not that. Pin the feature that makes the objective nonlinear, or read the row as the bound it is. It exits 2, and no flag lowers it — a non-optimal bound presented as the optimum is the one sentence this command may never write.'
          : 'Nothing is claimed about this bound. Read `docs/DIAGNOSTIC-CODES.md` for what this code means, and `npm run sysprose -- obligations <file>` for the axioms this measure would have been bounded over.',
    });
  }
  for (const refusal of result.refused) {
    out.push({
      severity: 'info',
      message: `\`${refusal.expression}\` was not asserted: ${refusal.detail}.`,
      elementId: refusal.id,
      elementName: refusal.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `The relation is listed with its reason rather than dropped (\`${refusal.reason}\`), and the count travels with every verdict line. An axiom that was not asserted widens the space the bound was computed over, so a bound taken with one missing is looser than the model's — never tighter. A refusal that shares a symbol with what the measure REACHES therefore stands its row down under \`verification/not-evaluable\` instead of publishing one; one out of reach factorises and cannot move the answer, so it is listed and nothing else.`,
    });
  }
  return out;
}

/* ──────────────────────────── the fault tree ─────────────────────────────── */

/**
 * `fault-tree` — which combinations of contract failures break the top
 * requirement.
 *
 * THE EXIT CONTRACT OF THIS REPORT, stated once:
 *
 *  1. **0 only when every tree was ENUMERATED, every check it ran was DECIDED,
 *     and none of the trees has a single point of failure.** Cut sets of order
 *     2 and above are a description of an architecture, not a finding against
 *     it — a system with no order-1 cut set and one order-2 set is exactly what
 *     redundancy looks like — so they do not spend the 1. An UNDECIDED check
 *     does not get the same treatment, and the asymmetry is the point: a tree
 *     that found an order-2 cut set and left an order-1 check unanswered is
 *     precisely the state §3.9's MUST-NEVER list is about, so it spends the 2
 *     even though the enumeration produced rows.
 *  2. **1 for a decided negative about the architecture**: a sub-contract whose
 *     failure ALONE breaks the top requirement, or a top event that is already
 *     open with every sub-contract honoured.
 *  3. **2 for everything else**, the way every other command in this lane
 *     spends it: an absent solver, a timeout, a contract set that cannot hold
 *     together (never "no cut set"), a clause a gate refused, and a model that
 *     states no decomposition to injure at all.
 *
 * There is no `--allow-inconclusive` here, and the reason is sharper than
 * `bounds`': the flag's whole scope is the two UNDECIDED codes, and an
 * undecided order-1 check is precisely the state §3.9 forbids reading as "no
 * single point of failure". A flag that lowered it to 0 would launder the one
 * sentence this command may never write.
 */

/** How a fault-tree run is aimed, bounded and told what to read. */
export interface FaultTreeReportOptions {
  /** Only the tree at this element: a system contract, or the part it is about. */
  elementId?: ElementId;
  /**
   * `--element` named a STATE MACHINE, and the caller routed it here.
   *
   * The other lane's subject, given a measured answer rather than a tree: no
   * contract is withdrawn, nothing is enumerated, and the run is exit 2 under
   * the row that names a machine whose failure modes this command found none
   * of, or found and does not inject.
   *
   * PRECONDITION, ENFORCED: a member of `stateMachinesIn(model)` — the same
   * population `behaviouralLane.machines` counts. Anything else is refused
   * with {@link VerifyOptionError} carrying `machineRouteRefusal`'s sentence
   * (a state inside a machine: name the machine; a `state def` owning no
   * transition: not one of this tool's machines), never answered — an answer
   * over a leaf would count the leaf's descendants and call a tagged hazard
   * `0 \`#exceptional\` state(s)` about itself, and an answer over an element
   * the census did not count would sit beside `machines: 0` in one payload.
   * The command line refuses first with the same sentence, so this throw is
   * the guard for a caller of the API. A machine that arrived as `elementId`
   * instead would select no decomposition and be refused as naming none —
   * never answered with an empty list.
   */
  machineId?: ElementId;
  /** The order bound. Overrides a `FaultHypothesis` carrier; defaults to 2. */
  maxOrder?: number;
  /** The per-check budget in ms. */
  timeoutMs?: number;
  /** The file's bytes, so the report binds the text as well as the graph. */
  sourceText?: string;
}

/** What a fault-tree run came to, with the arithmetic behind its exit code. */
export interface FaultTreeReport {
  /**
   * True when no solver loaded: every tree is `verification/tool-absent`.
   *
   * `false` on a machine run, which consults no solver at all: there is no
   * tree for one to be absent from, and the answer is a count.
   */
  toolAbsent: boolean;
  groups: (FaultTreeGroup & Answered)[];
  answers: AnswerCounts;
  /**
   * The measured answer when `--element` named a state machine; `null` on
   * every contract-level run. When it is set, `groups` is empty BY DESIGN and
   * the exit code is 2 — an empty cut-set list over a machine is the one
   * sentence this command never prints, and this field is what a `--json`
   * reader gets instead of one.
   */
  machine: MachineAnswer | null;
  /**
   * The behavioural-lane census over the whole file, on every run (plan §2.5:
   * inside the payload, `--json` only, nothing on the text path). It is the
   * number the behavioural fault tree is held behind, and it is recorded here
   * so a reader can tell whether that lane would have a subject.
   */
  behaviouralLane: BehaviouralLaneCensus;
  /** Trees with at least one minimal cut set up to the order bound. */
  withCutSets: number;
  /** Trees with a sub-contract whose failure alone breaks the top requirement. */
  singlePointsOfFailure: number;
  /** Trees enumerated to the bound with no cut set found. */
  noCutSet: number;
  /** Trees whose contract set cannot hold together at all. */
  vacuous: number;
  /** Trees whose top event is already open with every sub-contract honoured. */
  topEventOpen: number;
  inconclusive: number;
  /**
   * How many individual checks the solver did not decide, over every tree.
   *
   * ITS OWN FIGURE RATHER THAN A LINE IN `inconclusive`, and that is the whole
   * repair: `inconclusive` counts TREES whose outcome is undecided, and a tree
   * that found an order-2 cut set AND left an order-1 check unanswered has
   * outcome `cut-sets`, so it contributes nothing to that count. Without this
   * number the exit code cannot see the one state §3.9 forbids — "no single
   * point of failure" over a component nobody checked — and the run goes green
   * on it. Every undecided check is on a group's `undecided` list; this is
   * their sum, and {@link faultTreeVerdict} spends the 2 on it.
   */
  undecidedChecks: number;
  /** How many contracts the model states at all. */
  contracts: number;
  /** The γ census, over the whole run. */
  bindEqualities: number;
  itemFlows: number;
  connectionEqualities: number;
  notEncoded: number;
  /** How many relations a gate or the encoder refused. */
  refused: number;
  /** Total solver checks. */
  checks: number;
  exitCode: 0 | 1 | 2;
  /** The per-check budget the run used, or `null` when no solver ran. */
  timeoutMs: number | null;
  modelVersion: ModelVersion;
  diagnostics: Diagnostic[];
}

/**
 * Enumerate the minimal cut sets of every decomposition the model states.
 *
 * Asynchronous because resolving the backend is a dynamic import — the same one
 * `verifyModel`, `consistencyReport` and `refinementReport` make, through the
 * same `loadZ3()`, so the four commands cannot disagree about whether a solver
 * exists.
 */
export async function faultTreeReport(model: Model, opts: FaultTreeReportOptions = {}): Promise<FaultTreeReport> {
  const reading = everyValueReading(pathValuesNested(model));
  return asReported(reading, await faultTreeRead(reading, askedOf(reading, opts)));
}

async function faultTreeRead(model: Model, opts: FaultTreeReportOptions = {}): Promise<FaultTreeReport> {
  const modelVersion = modelVersionOf(model, opts.sourceText);
  const behaviouralLane = behaviouralLaneCensus(model);

  if (opts.machineId !== undefined) {
    // THE MACHINE ROUTE, BEFORE THE SOLVER IS EVEN LOADED: the answer is a
    // count and needs none, and a run that said "no solver ran" over a machine
    // would attribute its empty enumeration to the wrong cause. The guard is
    // first: the answer is composed only over a census root, so `machine` and
    // `behaviouralLane` in one payload are about the same population.
    const refusal = machineRouteRefusal(model, opts.machineId);
    if (refusal !== null) throw new VerifyOptionError(refusal);
    // The contract census is still taken. Only the decomposition SELECTION is
    // scoped to the machine — and a machine selects none, which is why
    // `groups` is empty — while `contracts` and the γ figures are file-wide,
    // as they are on every run, rather than reading as "not looked at".
    const census = faultInjectionTargets(model, { elementId: opts.machineId });
    return {
      toolAbsent: false,
      ...withAnswers('fault-tree', 'groups', [] as FaultTreeGroup[], answerOfFaultTree),
      machine: machineAnswer(model, opts.machineId),
      behaviouralLane,
      withCutSets: 0,
      singlePointsOfFailure: 0,
      noCutSet: 0,
      vacuous: 0,
      topEventOpen: 0,
      inconclusive: 0,
      undecidedChecks: 0,
      contracts: census.contracts,
      bindEqualities: census.bindEqualities,
      itemFlows: census.itemFlows,
      connectionEqualities: census.connectionEqualities,
      notEncoded: census.notEncoded.length,
      refused: census.refused.length,
      checks: 0,
      exitCode: 2,
      timeoutMs: null,
      modelVersion,
      diagnostics: [],
    };
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const load = await loadZ3();

  if (load.absent) {
    // No fallback and no partial answer, and here the rule bites harder than it
    // does one lane up: a cut set is a claim about what the contracts admit,
    // the model's own values cannot answer it, and an empty cut-set list is
    // read by every safety reader as "nothing breaks this". The CENSUS is still
    // taken, so an absent solver cannot read as a model with no architecture.
    const census = faultTreeCensus(
      model,
      {
        ...(opts.elementId !== undefined ? { elementId: opts.elementId } : {}),
        // THE BOUND THE READER ASKED FOR travels into the census too, so a
        // solverless run does not print a bound, or a provenance, the run was
        // never given: "order bound 2, from the default" under `--max-order 1`
        // attributes an assumption to nobody.
        ...(opts.maxOrder !== undefined ? { maxOrder: opts.maxOrder } : {}),
      },
      {
        code: 'verification/tool-absent',
        detail: `no solver ran, so no fault was injected into this decomposition: solver absent — ${load.reason}`,
      },
    );
    return {
      toolAbsent: true,
      ...withAnswers('fault-tree', 'groups', census.groups, answerOfFaultTree),
      machine: null,
      behaviouralLane,
      withCutSets: 0,
      singlePointsOfFailure: 0,
      noCutSet: 0,
      vacuous: 0,
      topEventOpen: 0,
      inconclusive: census.groups.length,
      undecidedChecks: 0,
      contracts: census.contracts,
      bindEqualities: census.bindEqualities,
      itemFlows: census.itemFlows,
      connectionEqualities: census.connectionEqualities,
      notEncoded: census.notEncoded.length,
      refused: census.refused.length,
      checks: 0,
      exitCode: 2,
      timeoutMs: null,
      modelVersion,
      diagnostics: numbered([
        {
          severity: 'info',
          message: `no fault tree was built: solver absent — ${load.reason}`,
          code: 'verification/tool-absent',
          hint: 'Install the solver and re-run. There is no point-evaluation engine for this question — a cut set is a claim about every implementation the remaining contracts admit — so an absent solver enumerates nothing, exits 2, and no flag lowers it. An empty cut-set list is never printed here: "no combination of failures breaks this" is not something a run with no solver may say.',
        },
      ]),
    };
  }

  const result = await computeFaultTree(model, {
    backend: load,
    ...(opts.elementId !== undefined ? { elementId: opts.elementId } : {}),
    ...(opts.maxOrder !== undefined ? { maxOrder: opts.maxOrder } : {}),
    timeoutMs,
  });

  return {
    toolAbsent: false,
    ...withAnswers('fault-tree', 'groups', result.groups, answerOfFaultTree),
    machine: null,
    behaviouralLane,
    ...faultTreeVerdict(result),
    contracts: result.contracts,
    bindEqualities: result.bindEqualities,
    itemFlows: result.itemFlows,
    connectionEqualities: result.connectionEqualities,
    notEncoded: result.notEncoded.length,
    refused: result.refused.length,
    checks: result.checks,
    timeoutMs: result.timeoutMs ?? null,
    modelVersion,
  };
}

/** The counted half of a fault-tree report: the figures, the exit code, the rows. */
export interface FaultTreeVerdict {
  withCutSets: number;
  singlePointsOfFailure: number;
  noCutSet: number;
  vacuous: number;
  topEventOpen: number;
  inconclusive: number;
  undecidedChecks: number;
  exitCode: 0 | 1 | 2;
  diagnostics: Diagnostic[];
}

/**
 * Count a fault-tree enumeration and judge it.
 *
 * EXPORTED, ALONE IN THIS FILE, and the reason is a defect this arithmetic
 * once had: a tree that found an order-2 cut set and left an order-1 check
 * undecided exited 0 — the machine-readable form of "no single point of
 * failure" — over exactly the state §3.9 forbids saying it about. That state
 * has no reproducible trigger through {@link faultTreeReport}, whose backend is
 * resolved inside it and whose timeouts are a property of the machine the suite
 * runs on; it is reached by driving `computeFaultTree` with a stub solver. So
 * the judgement is a pure function of a {@link FaultTreeResult} and the suite
 * asks it directly, rather than the exit contract's sharpest clause being the
 * one nothing can execute.
 */
export function faultTreeVerdict(result: FaultTreeResult): FaultTreeVerdict {
  const withCutSets = result.groups.filter((g) => g.outcome === 'cut-sets').length;
  const singlePointsOfFailure = result.groups.filter((g) => g.singlePointOfFailure === true).length;
  const noCutSet = result.groups.filter((g) => g.outcome === 'no-cut-set').length;
  const vacuous = result.groups.filter((g) => g.outcome === 'vacuous').length;
  const topEventOpen = result.groups.filter((g) => g.outcome === 'top-event-open').length;
  const inconclusive = result.groups.filter((g) => g.outcome === 'inconclusive').length;
  const undecidedChecks = result.groups.reduce((n, g) => n + g.undecided.length, 0);
  return {
    withCutSets,
    singlePointsOfFailure,
    noCutSet,
    vacuous,
    topEventOpen,
    inconclusive,
    undecidedChecks,
    exitCode: faultTreeExitCode({
      enumerated: withCutSets + noCutSet,
      singlePointsOfFailure,
      topEventOpen,
      vacuous,
      inconclusive,
      undecidedChecks,
    }),
    diagnostics: numbered(faultTreeFindings(result)),
  };
}

/**
 * The exit code of a fault-tree run.
 *
 * The order IS the contract, and the first test comes before the rows for
 * {@link refinementExitCode}'s reason: a run that enumerated nothing must never
 * be green. "This file states no decomposition I can read, so nothing breaks
 * it" is indistinguishable from "every tree was checked and none has a single
 * point of failure", and only one of them is worth exit 0.
 */
function faultTreeExitCode(counts: {
  enumerated: number;
  singlePointsOfFailure: number;
  topEventOpen: number;
  vacuous: number;
  inconclusive: number;
  undecidedChecks: number;
}): 0 | 1 | 2 {
  if (counts.enumerated + counts.topEventOpen === 0) return 2;
  if (counts.singlePointsOfFailure > 0 || counts.topEventOpen > 0) return 1;
  // A vacuity is inconclusive under every command of this lane and no flag
  // lowers it, so it is tested BEFORE the remaining rows rather than inside them.
  if (counts.vacuous > 0) return 2;
  // AN UNDECIDED CHECK, WHEREVER IT SITS. `inconclusive` counts trees whose
  // OUTCOME was undecided, and it cannot see the check that went unanswered
  // inside a tree that also found a cut set — the state §3.9's MUST-NEVER list
  // is about. `refine` gets this for free because its group outcomes partition;
  // here the outcome is `cut-sets` and the undecided row is a passenger, so it
  // is counted separately and spends the 2 on its own. There is no
  // `--allow-inconclusive` in this lane to lower it.
  if (counts.undecidedChecks > 0) return 2;
  if (counts.inconclusive > 0) return 2;
  return 0;
}

/**
 * What a fault-tree run files, under the lane's one source and one prefix.
 *
 * One ERROR per single point of failure and per top event that is already open
 * — both are decided facts about the model — and one INFO per vacuous set, per
 * undecided tree, per refused relation and per connector nothing read as an
 * equality. A tree with cut sets of order 2 and above and no order-1 one files
 * an INFO instead: it is a description of a redundant architecture, and filing
 * it as an error would teach a reader to delete the redundancy that produced it.
 */
function faultTreeFindings(result: FaultTreeResult): Finding[] {
  const out: Finding[] = [];
  for (const group of result.groups) {
    const where = group.shortId || group.top.qualifiedName;
    const label = group.exceptional ? `${where} (#exceptional)` : where;
    if (group.outcome === 'cut-sets' && group.singlePointOfFailure === true) {
      const spof = group.cutSets.filter((c) => c.order === 1);
      const basic = group.linkEvents !== undefined ? 'basic events (a sub-contract, or a declared link failure)' : 'sub-contracts';
      const verb = group.linkEvents !== undefined ? 'occurring' : 'failing';
      out.push({
        severity: 'error',
        message:
          `${label} has ${spof.length} single point(s) of failure: ` +
          `${spof.map((c) => `{${c.shortIds.join(', ')}}`).join(', ')} — ${group.detail}`,
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: SINGLE_POINT_OF_FAILURE_CODE,
        hint: `Each of these ${basic}, ${verb} alone, admits an implementation the top requirement forbids — read the witness on the row. A fix is redundancy (a second sub-contract that guarantees the same quantity, so the set becomes order 2), a stronger sibling guarantee, or a weaker top requirement. It is a decided finding about the model and the run exits 1; no flag forgives one. This is contract-level analysis: it says nothing about ordering, time, rates or probabilities.`,
      });
      // A TREE WHOSE CUT SETS ALL NEED TWO OR MORE FAILURES FILES NO ERROR, and
      // that is a decision rather than an omission: it is what redundancy looks
      // like from the failure side, the enumeration is the report's ordinary
      // OUTPUT rather than a finding against the model, and a diagnostic would
      // teach a reader to delete the redundancy that produced it. The cut sets
      // are on the group, which every surface of this command prints.
    } else if (group.outcome === 'top-event-open') {
      out.push({
        severity: 'error',
        message: `${label}: ${group.detail}`,
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: REFINEMENT_FAILED_CODE,
        hint: 'Obligation (3) is refuted with every sub-contract honoured, so the empty set is a cut set and no fault had to be injected. Run `npm run sysprose -- refine <file> --via composition` and read the witness there: a fault tree over an architecture that does not refine would describe failures nothing has to cause.',
      });
    } else if (group.outcome === 'vacuous') {
      out.push({
        severity: 'info',
        message: `${label} was not enumerated — ${group.detail}`,
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: CONTRACT_SET_VACUOUS_CODE,
        hint: 'The sub-contracts, the connections and the top requirement’s assumption cannot hold together, so obligation (3) can never FAIL and no fault set could be a cut set. Read the core named on the row for the statements that collide. It is inconclusive, exits 2, and no flag lowers it — and it is emphatically not "no cut set".',
      });
    } else if (group.outcome === 'inconclusive' && group.code !== null) {
      out.push({
        severity: 'info',
        message: `${label} was not enumerated: ${group.detail}`,
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: group.code,
        hint: 'Nothing is claimed about this tree, and no absence of failure is claimed either. Read `docs/DIAGNOSTIC-CODES.md` for what this code means, and `npm run sysprose -- refine <file> --via composition` for what the decomposition itself came to. There is no `--allow-inconclusive` here: an undecided order-1 check is exactly the state a "no single point of failure" sentence may never be written over.',
      });
    }
    // AN UNDECIDED CHECK INSIDE A TREE THAT STILL FOUND CUT SETS, which is the
    // one place the branches above cannot reach: the group's outcome is
    // `cut-sets`, so it is neither `inconclusive` nor silent, and before this
    // row a run in that state filed no diagnostic at all while exiting on it.
    // The code is the undecided check's own — a timeout is the same fact
    // whichever command met it — so the JSON `diagnostics` array names what the
    // exit code was spent on.
    if (group.outcome === 'cut-sets' && group.undecided.length > 0) {
      const notMinimal = group.cutSets.filter((c) => !c.minimal).length;
      out.push({
        severity: 'info',
        message:
          `${label} was enumerated but ${group.undecided.length} check(s) were NOT decided, so no ` +
          `absence is claimed over them: ${group.undecided.map((u) => u.detail).join('; ')}` +
          (group.singlePointOfFailure === null
            ? ' — and because one of them is an order-1 check, nothing is claimed about single points of failure either'
            : '') +
          (notMinimal > 0
            ? ` — ${notMinimal} of the cut set(s) listed are NOT shown to be minimal: a proper subset of each was not decided`
            : ''),
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: group.undecided[0].code,
        hint: 'The cut sets on this tree are real — each was confirmed against a counterexample — but the enumeration is incomplete, so the list is neither complete up to the order bound nor certified minimal. The run exits 2 for it and no flag lowers that: an undecided order-1 check is exactly the state a "no single point of failure" sentence may never be written over. Raise the per-check budget, simplify the arithmetic the contracts state, or read the undecided rows on the report.',
      });
    }
    // A `FaultHypothesis` NOBODY COULD READ, which is worse than none at all:
    // the bound is the one input of this analysis that is an assumption, and a
    // report that said "from the default" over a file that pins one would
    // attribute it to nobody. The run is unchanged — the default bound is
    // honest about what it enumerated — but the reader is told the carrier is
    // there and was not read.
    if (group.maxOrderSource === 'carrier-unreadable') {
      out.push({
        severity: 'info',
        message:
          `${label} carries a \`@${FAULT_HYPOTHESIS_QUALIFIED_NAME}\` whose \`maxOrder\` this tool ` +
          `could not read, so this tree ran under the default bound of ${group.maxOrder} rather ` +
          'than under the one the model states',
        elementId: group.top.id,
        elementName: group.top.qualifiedName,
        code: 'verification/unsupported-expression',
        hint: `Write the cell as a whole number of at least 1 — \`@${FAULT_HYPOTHESIS_QUALIFIED_NAME} { maxOrder = 2; }\`, or \`{ attribute maxOrder = 2; }\`; both spellings are read. The order bound is an assumption about how many independent failures are considered credible, so it is never guessed at from a malformed cell — but it is never silently attributed to the default either while the file states one.`,
      });
    }
  }
  // A `LinkFailure` carrier is never silently dropped: one on a non-link, and one on a link that carries no encoded
  // equality, are listed under the lane's existing not-evaluable code (no new code).
  for (const u of result.linkFailures?.unread ?? []) {
    out.push({
      severity: 'info',
      message: `\`${u.holder}\`: ${u.reason}`,
      elementId: u.carrierId,
      elementName: u.holder,
      code: 'verification/not-evaluable',
      hint: 'Write `@SysproseVerification::LinkFailure { }` on the connection or interface usage that is the physical link. A carrier anywhere else is never read, so it creates no basic event and no cut set.',
    });
  }
  for (const d of result.linkFailures?.declared ?? []) {
    if (result.linkFailures!.used.includes(d.link)) continue;
    out.push({
      severity: 'info',
      message:
        d.carried.length === 0
          ? `\`${d.link}\` declares a link failure but carries no encoded equality (no \`allocate\` of a flow or link onto it that this run encoded), so the event can withdraw nothing and creates no cut set`
          : `\`${d.link}\` declares a link failure, but none of the ${d.carried.length} equality(ies) it carries is reached by a decomposition of this run, so it is a basic event of no tree`,
      elementName: d.link,
      code: 'verification/not-evaluable',
      hint: 'A link failure is binary: the link does not carry its traffic, and it acts only by withholding the γ equalities every carrier path of which has failed. Allocate the flows the link carries onto it (`allocate flow to link`) so the event has something to withdraw. Capacity adequacy is `links --budget`, a separate judgement.',
    });
  }
  for (const connection of result.notEncoded) {
    out.push({
      severity: 'info',
      message: `\`${connection.qualifiedName}\` was not read as an equality: ${connection.hint}`,
      elementId: connection.id,
      elementName: connection.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `A connection joins ${connection.ends.length} feature(s) and states nothing about their values, so γ — the connection assertion — does not assert one, and a fault set judged over it is judged over fewer equalities than a reader may expect. \`bind\` the attributes if they are one quantity. This command has no \`--connections-as-equalities\`: the opt-in belongs to the report that judges the architecture, and a cut set found under a reading of the wiring the model does not state would be a failure of somebody else's design.`,
    });
  }
  for (const refusal of result.refused) {
    out.push({
      severity: 'info',
      message: `\`${refusal.expression}\` was not asserted: ${refusal.detail}.`,
      elementId: refusal.id,
      elementName: refusal.qualifiedName,
      code: 'verification/unsupported-expression',
      hint: `The relation is listed with its reason rather than dropped (\`${refusal.reason}\`). A refused clause of the top contract, and a refused \`assume\` of any sub-contract, stand the whole tree down: every fault set would otherwise be judged against a premise set SMALLER than the model states, which invents cut sets and can rule none out.`,
    });
  }
  return out;
}

/** Options of {@link composeReport}. */
export interface ComposeReportOptions {
  /** Only the assumptions of the contract(s) at this element. */
  elementId?: ElementId;
  timeoutMs?: number;
}

/**
 * The payload of `contracts --compose`: every `assume` clause read against the guarantees the
 * model's equalities reach (assume–guarantee composition; see `checkCompose`).
 *
 * A READING, NOT A VERDICT: it is opt-in, adds no validation rule and no default row, and its
 * refutations and open assumptions do not move an exit code. With no solver, nothing is decided
 * and the report says so.
 */
export interface ComposeReport {
  toolAbsent: boolean;
  /** Present when a solver ran. */
  result: (Omit<ComposeResult, 'rows'> & { rows: (ComposeRow & Answered)[] }) | null;
  answers: AnswerCounts;
  discharged: number;
  refuted: number;
  open: number;
  undecided: number;
  reason: string | null;
}

export async function composeReport(model: Model, opts: ComposeReportOptions = {}): Promise<ComposeReport> {
  const reading = everyValueReading(pathValuesNested(model));
  return asReported(reading, await composeRead(reading, askedOf(reading, opts)));
}

async function composeRead(model: Model, opts: ComposeReportOptions = {}): Promise<ComposeReport> {
  const load = await loadZ3();
  if (load.absent) {
    return { toolAbsent: true, result: null, answers: answerCounts('contracts --compose', []), discharged: 0, refuted: 0, open: 0, undecided: 0, reason: load.reason };
  }
  const result = await checkCompose(model, {
    backend: load,
    ...(opts.elementId !== undefined ? { elementId: opts.elementId } : {}),
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
  const { rows, answers } = withAnswers('contracts --compose', 'rows', result.rows, answerOfAssumption);
  const n = (o: ComposeRow['outcome']): number => result.rows.filter((r) => r.outcome === o).length;
  return {
    toolAbsent: false,
    result: { ...result, rows },
    answers,
    discharged: n('discharged'),
    refuted: n('refuted'),
    open: n('open'),
    undecided: n('undecided'),
    reason: null,
  };
}
