/**
 * Public surface of the API / SDK module (plan §4, module A).
 *
 * Three surfaces over one implementation:
 *  - {@link ModelApi}        — ergonomic in-browser TypeScript SDK.
 *  - {@link evaluateQuery}   — OMG-API-shaped constraint-tree Query engine.
 *  - analytics functions     — pure, JSON-serialisable model analysis.
 *  - {@link SysmlApiServer}  — in-process OMG REST facade.
 */

// SDK
export { ModelApi } from './sdk';
export type { TraverseDir, OmgElementJSON } from './sdk';

// Query engine
export {
  evaluateQuery,
  matchesConstraint,
  getProperty,
  modelCommitId,
} from './query';
export type {
  Query,
  QueryResult,
  Constraint,
  PrimitiveConstraint,
  CompositeConstraint,
  QueryPage,
} from './query';

// Analytics
export {
  isUserElement,
  countByMetaclass,
  modelMetrics,
  requirementSatisfaction,
  traceabilityMatrix,
  whereUsed,
  impactClosure,
  promptsFor,
  coveragePercent,
  orphanReport,
  CONNECTION_KINDS,
  connectivityReport,
  naryConnections,
  signatureCensus,
  constraintReport,
  constraintReportSteps,
  executionReport,
  simulationReport,
  unitReport,
  analysisReport,
  analysisReportSteps,
  countUnfollowedTypings,
} from './analytics';
export type {
  ElementRef,
  ModelMetrics,
  RequirementStatus,
  SatisfactionReport,
  TraceabilityMatrix,
  UsageRef,
  WhereUsedReport,
  ImpactedElement,
  ImpactReport,
  PromptRelation,
  ApplicablePrompt,
  PromptReport,
  OrphanReport,
  ConnectivityReport,
  PortOccurrence,
  PortEnd,
  SignatureCensus,
  ConstraintReport,
  ConstraintReportEntry,
  ExecutionReport,
  SimulationReport,
  ActionFlowRun,
  StateMachineRun,
  ExecutionStepSummary,
  PerformedActionSummary,
  UnitFeatureAnalysis,
  UnitReport,
  AnalysisReport,
  AnalysisViolation,
  AnalysisUnknown,
  SolvedValue,
} from './analytics';

// Verification lane (plan docs/04-formal-verification-plan.md §3.1, §3.2, §3.4, §3.6)
export {
  boundsReport,
  contractReport,
  composeReport,
  type ComposeReport,
  // The per-element half of the keyword inventory: the app asks it about the
  // selection, through the same classifier the command uses.
  keywordUsesOf,
  keywordUsesOn,
  faultTreeReport,
  faultTreeVerdict,
  consistencyReport,
  type ConsistencyReportGroup,
  clausesUnderTag,
  underTagSentence,
  type ClausesUnderTag,
  obligationsReport,
  refinementReport,
  verifyModel,
  ALLOW_INCONCLUSIVE_CODES,
  // The unsat core's vocabulary: the caveat `--why` prints beside every core it
  // names, and the two readers of a `kind:qualifiedName` label. An in-process
  // caller rendering a core needs all three, or it writes the sentence again.
  CORE_SUFFICIENCY_NOTE,
  coreCount,
  coreLabelParts,
  INCONSISTENT_REQUIREMENTS_CODE,
  VERIFICATION_CODES,
  VERIFICATION_ERROR_CODES,
  VERIFICATION_WARNING_CODES,
  VerifyOptionError,
} from './verification';
export type {
  AxiomCensus,
  BoundsReport,
  BoundsReportOptions,
  FaultTreeReport,
  FaultTreeReportOptions,
  FaultTreeVerdict,
  ConsistencyReport,
  ConsistencyReportOptions,
  ContractReport,
  ContractReportOptions,
  KeywordOrigin,
  KeywordUse,
  ObligationReport,
  ObligationVerdict,
  RefinementReport,
  RefinementReportOptions,
  VerifyEngine,
  VerifyEngineOption,
  VerifyOptions,
  VerifyReport,
} from './verification';
// The opt-in physical-capacity lane. Its report and types come through the
// same barrel as the other judged readings, so an in-process caller can branch
// on `verdict.exitCode` without reaching into the semantics layer.
export {
  LINK_BUDGET_FORGIVABLE_CODES,
  LINK_BUDGET_QUALIFIED_CARRIER,
  LINK_BUDGET_SHORT_CARRIER,
  LinkBudgetOptionError,
  linkBudgetLines,
  linkBudgetReport,
  linkBudgetScript,
  validateLinkBudgetOptions,
} from '../semantics';
export type {
  LinkBudgetCheck,
  LinkBudgetDemand,
  LinkBudgetOptions,
  LinkBudgetReport,
  LinkBudgetRow,
  LinkBudgetSolver,
  LinkBudgetVerdict,
  LinkBudgetVerdictCounts,
} from '../semantics';
// Property authoring under gates (plan §3.3). The two halves of one loop — the
// dictionary and template an agent writes a clause FROM, and the gates it is
// judged by — so both come through the barrel, which the standing rule calls the
// door: a surface an agent cannot import in process is a surface it can only
// reach by spawning a CLI.
export {
  GATE_4_LIMIT,
  MANDATORY_FIELDS,
  MEANING_LIMIT,
  MEANING_NOTICE,
  STATEMENT_NOTICE,
  PROPERTY_CODES,
  PROPERTY_CODE_SET,
  PROPERTY_LIMITS,
  PropertyRefError,
  TEMPORAL_FIELDS,
  TEMPORAL_FRAGMENT,
  backTranslate,
  propertyCheck,
  propertyDraft,
} from './property';
export type {
  DictionaryEntry,
  FretishField,
  FretishFieldRow,
  GateResult,
  GateStatus,
  PropertyCheckReport,
  PropertyDraftReport,
  PropertyOptions,
  PropertyOutcome,
} from './property';
// The consistency engine's own payload types, so a consumer coming through
// this barrel can walk a group, a core member and a refusal without a deep
// import into the semantics layer — the same reason the contract and
// obligation types are re-exported below.
export { DEFAULT_MAX_CORE, READING, witnessNumber } from '../semantics/consistency';
// The bounds engine's own payload types, for the same reason: a consumer coming
// through this barrel walks a bound and the measure it is about without a deep
// import into the semantics layer.
export {
  AXIOMS_ONLY_NOTE,
  BOUNDS_CODES,
  OPTIMALITY_NOT_ESTABLISHED_CODE,
  WITH_REQUIREMENTS_NOTE,
} from '../semantics/bounds';
export type {
  Bound,
  BoundOutcome,
  BoundsOptions,
  BoundsResult,
  BoundsSense,
  MeasureRef,
} from '../semantics/bounds';
// The fault-tree engine's own payload types and its composed sentences, for the
// same reason again: a consumer coming through this barrel walks a cut set, a
// basic event and the order bound it was found under without a deep import
// into the semantics layer — and the machine answer is composed once, where
// the rule that the two safety lanes stay apart is written down, beside the
// census that says whether the other lane would have a subject at all.
export {
  behaviouralLaneCensus,
  isBehaviouralElement,
  machineAnswer,
  machineFailureModes,
  machineRootOf,
  machineRouteRefusal,
  CONTRACT_LEVEL_NOTE,
  DEFAULT_MAX_ORDER,
  FAILURE_MODE_DEFINITION,
  FAULT_TREE_CODES,
  ORDERS_NOT_EXPLORED_NOTE,
  SINGLE_POINT_OF_FAILURE_CODE,
} from '../semantics/fault-tree';
export type {
  BasicEvent,
  CutSet,
  FaultTreeGroup,
  FaultTreeOptions,
  FaultTreeOutcome,
  FaultTreeResult,
  MaxOrderSource,
  UndecidedCheck,
  BehaviouralLaneCensus,
  MachineAnswer,
  MachineFailureModes,
} from '../semantics/fault-tree';
export type {
  ConsistencyGroup,
  ConsistencyOptions,
  ConsistencyOutcome,
  ConsistencyRequirement,
  ConsistencyResult,
  ConsistencySubject,
  CoreMember,
  CoreMemberKind,
  RefusedRelation,
  UnengageableRequirement,
} from '../semantics/consistency';
// Evidence (plan §3.10). `recordEvidence` and the digests are exported because
// a record is meant to be produced, stored and re-checked by a consumer, and
// `modelVersionOf` is what tells them whether one has gone stale.
export {
  // Exported for the guard that pins WHICH elements enter the graph digest:
  // library exclusion — and, since commit 7, the exclusion of what a
  // verification run itself wrote — is invisible to any assertion over the hash.
  canonicalElements,
  // The scoped comparison (§3.3b): what a proof stood on, whether an edit could
  // have moved it, and the per-record census `check --json` publishes.
  evidenceScopeCensus,
  isEvidenceArtefact,
  modelVersionOf,
  obligationDigest,
  proofScopeOf,
  proofScopePass,
  recordEvidence,
  scopedStaleness,
  sha256Hex,
  toolVersion,
  toolLabel,
  verdictFor,
  // The file half of the lane: what is written into a model, what is read back
  // out of it, and whether it still holds (plan §3.10).
  CLAIMED_WITHOUT_EVIDENCE_CODE,
  EVIDENCE_RECORD_ATTR,
  EVIDENCE_SUMMARY_ATTRS,
  VERDICT_OVERSTATES_EVIDENCE_CODE,
  attachEvidence,
  detachEvidence,
  evidenceCarriers,
  evidenceHolders,
  evidenceOf,
  evidenceStatus,
  isEvidenceCarrier,
  liveEvidence,
  modelReadings,
  type ModelReadings,
  // The requirement each per-instance record reads, for the case layer of
  // `evidence-attach`: a case is judged over every reading of what it verifies.
  perInstanceReadings,
  recordOfCarrier,
  summariseEvidence,
} from './evidence';
export type {
  AttachReport,
  DetachReport,
  EvidenceBound,
  EvidenceClaim,
  EvidenceHolder,
  EvidenceInstanceFacet,
  EvidenceRecord,
  EvidenceSchemaVersion,
  EvidenceScopeCensusRow,
  EvidenceSkip,
  EvidenceStatusReport,
  EvidenceStatusRow,
  EvidenceSummary,
  EvidenceVerdict,
  ModelVersion,
  ProofScope,
  ScopeAxiom,
  ScopedStaleness,
  ToolVersion,
  VerdictChange,
} from './evidence';
// The payload types both reports publish, and the options the second takes.
// A consumer coming through this barrel — which the standing rule says is the
// door — could otherwise not type either argument or walk either row without a
// deep import into the semantics layer.
export type {
  ClauseInheritanceCensus,
  Contract,
  ContractClause,
  ContractRef,
  ContractSubject,
  ContractVariable,
  Encodable,
  Fragment,
  Refusal,
  RefusalReason,
  VariableRole,
  VarSort,
} from '../semantics/contracts';
export type {
  EvidenceRef,
  Obligation,
  ObligationOptions,
  ObligationRole,
  ObligationSource,
  ObligationStatus,
} from '../semantics/obligations';
// The proof footprint (§3.3b): the read-closure over the worklist, computed at
// the MODEL level so a synchronous, browser-reachable caller can ask for it —
// and asserted set-equal to the SMT engine's own `relevantAxioms` over the
// whole verification corpus, so the two cannot drift.
export { axiomsOf, footprintOf, premisesOf } from '../semantics/obligations';
// Verification cases (plan §3.4). `runVerificationCases` is what `verify` runs
// over its own judged rows, and `writeVerdict` is the only thing in this lane
// that puts a CASE verdict into a file — so both come through the barrel, which
// the standing rule calls the door: a report nobody can import is not an API.
export {
  METHOD_NOT_PERFORMED_CODE,
  NO_PROPERTY_CODE,
  PERFORMED_METHOD,
  VERDICT_CHANGED_CODE,
  VERIFICATION_CASE_CODES,
  methodOf,
  runVerificationCases,
  verificationCasesOf,
  verifiedRequirementsOf,
  writeVerdict,
} from '../semantics/verify';
export type {
  DanglingVerification,
  JudgedObligation,
  MethodReading,
  RequirementFacet,
  VerdictDisagreement,
  VerificationCaseOptions,
  VerificationCaseReport,
  VerificationCaseVerdict,
  VerifiedRequirement,
  WriteVerdictReport,
} from '../semantics/verify';

// Bounded behaviour (plan §3.8). The step relation is here because §3.8 calls it
// an in-process API in those words — a checker that could only be reached by
// spawning a CLI is not one — and `reachReport` because it is what the `reach`
// subcommand is a rendering of.
//
// `ExploreResult` now carries the SUCCESSOR RELATION the walk computed, interned
// to integers in breadth-first discovery order, together with the active stack
// and the active leaf per node. `walkableTransitions` and `afterDuration` are
// exported beside it because they are what `timedTransitions` ranges over: a
// caller holding that set cannot say what it means without them. Its sibling
// `timedLabels` needs no such export — it ranges over the same relation
// `bounds.alphabet` does, and `bounds` is on the result already, which is the
// whole point of the two fields being scoped differently.
//
// `ExploreResult.fired` no longer means what it did (`docs/06` §8.11): it holds
// the transitions a step of some explored run takes, and `ExploreResult.enabled`
// holds the old set, every transition enabled where a run reaches — the set
// `dead` is read against. A caller deriving dead transitions reads `enabled`, or
// `reachReport`'s `transitions.dead`: the walkable transitions less `fired` also
// hold one the priority rule beats and a completion due where the chase budget
// stops, and neither is dead. Those two are `reachReport`'s
// `transitions.enabledNeverFired` (`docs/06` §8.13), withheld with `dead`.
//
// `MachineReach` now carries `ExactnessCensus` beside the edge census: the shape
// of the walk as numbers, including the THREE-VALUED `acyclic`. A caller reading
// that field is reading a fact about the machine only where `walkIsExact` holds,
// and `null` is what it says everywhere else.
export {
  BEHAVIOUR_CODES,
  BEHAVIOUR_UNSUPPORTED_CODE,
  BOUND_EXHAUSTED_CODE,
  // A cycle the interpreter's completion chase goes round without coming to
  // rest (`MachineReach.livelocks`), so a caller branches on it by name.
  COMPLETION_LIVELOCK_CODE,
  DEAD_TRANSITION_CODE,
  DEADLOCK_CODE,
  // What prints where a deadlock row was withheld, so an API caller composing
  // its own report withholds it in the same words the CLI does.
  DEADLOCK_WITHHELD_SENTENCE,
  DEFAULT_MAX_CONFIGS,
  DEFAULT_MAX_DEPTH,
  GUARD_UNDETERMINED_CODE,
  NONDETERMINISTIC_CHOICE_CODE,
  TRAP_ENTRY_WALK_ADMITS,
  TRAP_REFUSAL_SENTENCE,
  UNREACHABLE_STATE_CODE,
  UNRECOVERABLE_MODE_CODE,
  edgeCensus,
  exploreMachine,
  machineAlphabet,
  machineStates,
  reachReport,
  stateMachinesIn,
  transitionLabel,
  walkableTransitions,
} from '../semantics/mc/explore';
export type {
  BoundHit,
  ChaseCycle,
  DeadlockRow,
  EdgeAccount,
  EdgeCensus,
  EdgeCensusRow,
  ExactnessCensus,
  ExploreBounds,
  ExploreOptions,
  ExploreResult,
  LivelockRow,
  LivelockWithheldRow,
  MachineReach,
  NondeterministicChoice,
  ReachOptions,
  ReachReport,
  StateRef,
  TransitionRef,
  TrapCensus,
  TrapRow,
  UndeterminedGuardRow,
  UnsupportedConstruct,
} from '../semantics/mc/explore';
export {
  MAX_COMPLETION,
  advanceClock,
  afterDuration,
  enabledTransitions,
  hashConfig,
  initialConfig,
  isCompletion,
  leafOf,
  stepConfig,
} from '../semantics/mc/config';
export type {
  EnabledTransition,
  MachineConfig,
  StepEffects,
  StepInput,
  StepResult,
} from '../semantics/mc/config';
export { SEMANTIC_PROFILE, profileLines } from '../semantics/mc/profile';
export type { ProfileField } from '../semantics/mc/profile';
// May this absence be stated? One predicate for the claims that shrink as edges
// are added, one gate for the claims that grow, and the two registers of what
// this lane claims — through the same door as the walk itself, because an agent
// that can read a verdict should be able to read the condition it was published
// under.
export {
  ABSENCE_CLAIMS,
  BOUND_FAMILY,
  DWELL_SENTENCE,
  SIMULATOR_SENTENCE,
  WITNESS_CLAIMS,
  environmentSentence,
  environmentTriggers,
  publishabilityOf,
  walkIsExact,
} from '../semantics/mc/publishable';
export type {
  AbsenceClaim,
  ClaimId,
  Exactness,
  ExactnessWalk,
  FailedClause,
  Polarity,
  ProducerRef,
  Publishability,
  PublishabilityWalk,
  WalkRequires,
  WitnessClaim,
} from '../semantics/mc/publishable';
// The component arithmetic over the retained relation: which configurations are
// mutually reachable, which of those sets nothing leaves, whether the relation
// cycles at all, and which configurations can reach a given set. Exported
// through the same door as the walk because the relation is, and a caller
// holding `successors` with no way to ask a question of it holds an array of
// integers.
//
// NOTHING HERE DECIDES WHAT MAY BE PUBLISHED. These functions answer over the
// graph they are handed; whether that graph is the machine's is `walkIsExact`'s
// question, and it is asked first — which is why `MachineReach.exactness`
// reports `acyclic` as `null` rather than as an answer whenever the gate fails.
export {
  acyclic,
  bottomComponents,
  reverseReachable,
  tarjanComponents,
} from '../semantics/mc/scc';
export type { Components } from '../semantics/mc/scc';
// Safety patterns over that graph (plan §3.8), through the same door and for
// the same reason: `check-behaviour` is a rendering of `behaviourReport`, and a
// checker an agent could only reach by spawning a CLI is not an in-process API.
export {
  COVER_REQUIRED_CODE,
  coverRequiredRefusal,
  NOT_COVERED_CODE,
  PATTERNS,
  PROPERTY_FIELDS,
  PROPERTY_PATTERN_CODES,
  RECOVERY_BUDGET_CODE,
  SCOPES,
  SEMANTICS_ADMITS,
  TRIGGER_NOT_OFFERED_CODE,
  WALK_ADMITS,
  behaviourReport,
  checkProperty,
  // The `check-behaviour` lane's exit arithmetic only; not `api/verification`'s
  // unexported `exitCodeOf(results, toolAbsent)`, which counts something else.
  exitCodeOf,
  isPropertyCarrier,
  parsePropertyText,
  propertiesOf,
  traceLine,
  STORE_ATOM_REASON,
  STEP_ATOM_REASON,
} from '../semantics/mc/patterns';
export type {
  BehaviourCounts,
  BehaviourOptions,
  BehaviourReport,
  Modality,
  ModalityValue,
  CoverCensus,
  RecoveryCensus,
  PatternClass,
  PatternName,
  PatternSpec,
  PropertyClaim,
  PropertySource,
  PropertyText,
  PropertyVerdict,
  ScopeName,
  ScopeSpec,
  TraceStep,
} from '../semantics/mc/patterns';
// The text of `reach` and `check-behaviour`, composed as typed lines: the
// terminal prints `textOf(lines)`, and a caller that wants the same sentences
// with the element and the withheld flag beside each takes the lines.
export {
  ELEMENT_REQUIRED_LEAD,
  NO_DEFAULT_MACHINE,
  behaviourLines,
  behaviourMachineFor,
  libraryElementRefusal,
  noMachineRefusal,
  propertyVerdictLines,
  reachLines,
  reachMachineLines,
  rowKeyOf,
  textOf,
} from '../semantics/mc/report-lines';
export type { MachineFor, ReportLine, ReportLineKind, RowKind } from '../semantics/mc/report-lines';
export {
  MALFORMED_PROPERTY_CODE,
  UNKNOWN_ATOM_CODE,
  atomHolds,
  readAtom,
} from '../semantics/mc/atoms';
export type { Atom, AtomKind, AtomRefusal, AtomResult, Observation } from '../semantics/mc/atoms';

// REST facade
export { SysmlApiServer } from './rest';
export type { ApiResponse, ProjectResource } from './rest';

// Version-controlled repository
export { ProjectRepository, relationshipsOfElement } from './versioning';
export type {
  Project,
  Branch,
  Commit,
  Tag,
  ElementChange,
  CommitDiff,
  MergeStrategy,
  MergeOptions,
  MergeConflict,
  MergeResult,
  ElementRelationships,
} from './versioning';

// One answer for every result: yes, no or undecided, and how it was found
export { QUESTIONS, answerCounts, withheldAnswers } from '../semantics/answer';
export type { Answer, AnswerBy, AnswerCounts, Answered, AnsweredCommand } from '../semantics/answer';
