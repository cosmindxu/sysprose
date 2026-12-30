/**
 * `useAppStore` — the single UI state container and command surface for the
 * modeler. Everything the panels do flows through here: the live
 * {@link Model}, the {@link ModelApi}/{@link SysmlApiServer} SDK surfaces, the
 * current selection/expansion, the active diagram view + its laid-out
 * {@link DiagramGraph}, validation diagnostics, the textual-editor buffer,
 * project name, the last query result, and an undo/redo history.
 *
 * ──────────────────────────────────────────────────────────────────────────
 *  STORE SELECTOR API (what the panel agents may rely on)
 * ──────────────────────────────────────────────────────────────────────────
 * Subscribe with the zustand hook, selecting only what you need, e.g.:
 *
 *   const selectionId = useAppStore((s) => s.selectionId);
 *   const diagram     = useAppStore((s) => s.diagram);
 *   const select      = useAppStore((s) => s.select);
 *
 * IMPORTANT — model reactivity:
 *   The {@link Model} is a mutable class instance, so mutating it does NOT by
 *   itself re-render React. Every command that mutates the model bumps a
 *   monotonically-increasing `rev` counter, and so does an edit made through
 *   the SDK on `window.sysml` (`afterSdkEdit`). Panels that read the model
 *   directly (Explorer tree, Properties fields) MUST subscribe to `rev` so
 *   they re-render on mutations:
 *
 *     const rev   = useAppStore((s) => s.rev);     // re-render trigger
 *     const model = useAppStore((s) => s.model);   // stable instance
 *
 * State fields:
 *   model        : Model              — single source of truth (mutated in place)
 *   api          : ModelApi           — ergonomic SDK (also on window.sysml)
 *   server       : SysmlApiServer     — in-process OMG REST facade
 *   selectionId  : string | null      — currently selected element id
 *   expandedIds  : Set<string>        — expanded tree-node ids (Explorer)
 *   activeView   : ViewKind           — current diagram/view kind
 *   diagram      : DiagramGraph | null— laid-out projection for activeView
 *   diagnostics  : Diagnostic[]       — current validation/parse findings
 *   textBuffer   : string             — textual-editor contents
 *   textDirty    : boolean            — buffer has edits not applied to model
 *   serializeError: string | null     — why the model could not be written as text
 *   projectName  : string             — current project name
 *   queryResult  : QueryResult | null — last API-console query result
 *   rev          : number             — bumps on every model mutation
 *
 * Commands (all keep model + diagram + text + diagnostics consistent and push
 * undo snapshots where they mutate):
 *   select(id) · toggleExpand(id) · expand(id, open?) · setActiveView(v)
 *   rebuildDiagram() · createElement(eClass, ownerId?, name?, opts?) → id
 *   updateElement(id, patch) · setAttr(id, k, v) · deleteElement(id)
 *   setRequirementShortId(id, value) · setRequirementAttr(id, key, value)
 *   setStatementKind(id, kind|null)
 *   reparent(id, ownerId) · connect(sourceId, targetId, kind)
 *   runValidation() · setTextBuffer(s) · applyText() · regenerateText()
 *   newProject() · saveProject(name?) · loadProject(name) · listProjects()
 *   importModel(text, fmt) · exportModel(fmt) → string · runQuery(q) → result
 *   undo() · redo()
 *   drive*() — Google Drive (optional): sign in, open, save, guards; see
 *   `./store.drive`. Every command that replaces the model with another one
 *   (New, Open, Import, a collab room, a branch switch) detaches the attached
 *   Drive file (`driveDetach`), so a save never writes another model into
 *   it; applying text, Undo and Redo edit the same one.
 *
 * What a replacement would lose is read off `savedText` — the text the model
 * had when last saved (in this browser, to Drive, or as a Versions commit) or
 * opened — by `browserDirty`; the UI asks before replacing such a model
 * (`driveGuard`). The store commands themselves never ask: `window.sysml` and
 * the tests call them directly.
 */

import { answerCounts } from '../semantics/answer';
import { machineHolding } from '@semantics/mc/explore';
import { create } from 'zustand';
import * as Y from 'yjs';
import {
  Model,
  FORMAT_VERSION,
  buildSampleModel,
  duplicateSubtree,
  collectSubtrees,
  pasteSubtrees,
  isDefinition,
  isRelationship,
  isRequirement,
  type AttrValue,
  type ChangeEvent,
  type ClipboardPayload,
  type CreateElementOptions,
  type ElementId,
  type ElementRecord,
  type SerializedModel,
  type Steps,
} from '@core/index';
// Browser-safe collaboration client (Yjs CRDT + y-websocket + awareness). This
// re-export barrel never pulls in the Node-only "ws" relay (scripts/collab-server.ts).
import {
  bindModelToDoc,
  docHoldsModel,
  watchRelay,
  connect as collabConnect,
  setLocalSelection,
  readPeers,
  type CollabConnection,
  type ModelDocBinding,
  type Peer,
} from '../collab';
import {
  measureTextHealth,
  parseModel,
  replacedParseDiagnostic,
  retractResolvedSpecializationWarnings,
  serializeUserModelSignals,
  typedValueAttrs,
  followRedefinitionRemovals,
  settleRedefinitionsAfter,
  resolveConnectorFeatureChains,
  type MeasuredText,
  type ParseDiagnostic,
  type ParseResult,
} from '@text/index';
// Import the JSON-free resolver directly; the multi-MB full library is loaded
// asynchronously via a dynamic import (see loadStandardLibraryAsync) so it is
// code-split into a lazy chunk and never blocks first paint.
import { resolveDeclaredTypeName, resolveTypeReferences } from '@library/resolve';
import { unevaluatedConstraintFinding, validateSteps, type Diagnostic } from '@validation/index';
import {
  ModelApi,
  SysmlApiServer,
  constraintReportSteps,
  executionReport,
  analysisReportSteps,
  evaluateQuery,
  type ActionFlowRun,
  type StateMachineRun,
  type AnalysisReport,
  type AnalysisViolation,
  type AnalysisUnknown,
  type SolvedValue,
  type ElementRef,
  type Query,
  type QueryResult,
  type Branch,
  type Commit,
  type MergeConflict,
  type MergeStrategy,
  evidenceHolders,
  evidenceStatus,
  type EvidenceStatusReport,
  type EvidenceStatusRow,
} from '@api/index';
import {
  buildDiagram,
  layoutDiagram,
  buildAllocationMatrix,
  buildSequence,
  buildGrid,
  buildGeometryScene,
  buildGraphAnalysis,
  buildDSM,
  defaultAnalysisConfig,
  restyleNodeSizes,
  buildPlan,
  defaultPlanConfig,
  planRegroup,
  defaultRegroupConfig,
  seedRegroupFromClusters,
  seedRegroupFromNodeIds,
  planApply,
  applyRegroup as applyRegroupOps,
  subtreeRoots,
  type DiagramGraph,
  type ViewKind,
  type AllocationMatrix,
  type SequenceDiagram,
  type GridModel,
  type GeometryScene,
  type AnalysisConfig,
  type GraphAnalysisModel,
  type DSMModel,
  type PlanConfig,
  type PlanModel,
  type RegroupConfig,
  type RegroupModel,
  type RegroupApplyPlan,
} from '@diagram/index';
import {
  createDefaultStore,
  detectFormat,
  downloadText,
  driveLinkFromUrl,
  exportModel as ioExportModel,
  importModel as ioImportModel,
  loadDriveConfig,
  MIME_BY_EXTENSION,
  ProjectInTheWay,
  stampOf,
  withStamp,
  type DriveFileRef,
  type ModelFormat,
  type ProjectStore,
} from '@persistence/index';
import {
  SimulationSession,
  waitsLeftSentence,
  UNWRITABLE_NOTE_BODY_REFUSAL,
  claimedVerdictOf,
  clearStatementKind as semClearStatementKind,
  hasRequirementAttr,
  isSimulatable as semIsSimulatable,
  machinesToRun,
  valueText,
  isWritableNoteBody,
  requirementShortId,
  setRequirementAttr as semSetRequirementAttr,
  setRequirementShortId as semSetRequirementShortId,
  setStatementKind as semSetStatementKind,
  statementKindOf,
  statementKindOfKeyword,
  canCarryStatementKind,
  reachesTheFile,
  keywordsOnRecord,
  instanceRollup,
  anchorFor,
  effectiveQualifiedName,
  type RmAttrKey,
  type StatementKind,
  type SimSample,
} from '@semantics/index';
import { resolveFullName } from '@semantics/bind';
import { followNames, namesReadOtherwise, nameTaken, type NameReadOtherwise } from '@text/follow-names';
import { quoteName } from '@text/serializer';
import { said } from '@semantics/written-text';
import { parseModelDescription, importFmiBlock, notImported } from '@interop/index';
import { GENERATOR_ID, LEGACY_STORAGE_DB } from '../branding';
import {
  fetchLinkedModel,
  linkedModelFromUrl,
  resolveHttpUrl,
  type LinkedModel,
  type LinkedModelParams,
} from './linked-model';
import {
  DRIVE_MESSAGES,
  browserTextDirty,
  createDriveActions,
  initialDriveState,
  leaveBeforeUnload,
  pinsMark,
  saveState,
  withFinalNewline,
  type DriveActions,
  type DriveNotice,
  type DrivePrompt,
  type DriveState,
  type SaveOverWhy,
} from './store.drive';

/** Max number of undo snapshots retained. */
const UNDO_LIMIT = 50;

/** Persistence backend (chosen once for the session). */
const projectStore: ProjectStore = createDefaultStore({ dbName: LEGACY_STORAGE_DB });

/* ───────────────────────────── Collaboration types ──────────────────────── */

/** A remote collaborator as surfaced to the UI (mirrors {@link Peer}). */
export type CollabPeer = Peer;

/** Live collaboration state exposed to the panels. */
export interface CollabState {
  /** True while this page is in the room and the relay answers: edits go to the room and come from it. */
  connected: boolean;
  /**
   * `joining`: asked to join, and the page does not know yet what the room holds, so nothing of the model is shared.
   * `in`: the model on screen is the room's, also while the relay is out of reach (`connected` is false then).
   */
  phase?: 'joining' | 'in';
  /** How many elements of the room this page cannot read, and left out. */
  unread?: number;
  /** The room / document name currently joined (empty when disconnected). */
  room: string;
  /** The WebSocket relay base URL in use / to use. */
  url: string;
  /** This client's presence identity (random per session — do not assert in unit tests). */
  self: { name: string; color: string };
  /** Remote peers currently present in the room (excludes self). */
  peers: CollabPeer[];
  /**
   * A room to join at a relay a link named, until the user answers: joining shares the model, so a link does not do it. The
   * link named the room as well (`?room=`), or the user did, with the `secret` they typed.
   */
  invite?: { room: string; url: string; secret?: string } | null;
  /** The relay the user agreed to join, of those that are not on this computer. */
  agreed?: string;
  /** The relay turned the last connection away: its secret is missing or another one. */
  refused?: boolean;
}

/* ───────────────────────── Google Drive (optional) ──────────────────────── */

// The Drive slice, its commands and its selectors live in `./store.drive`
// (spread into the store below, as one more group of commands); what the
// panels read of them is re-exported here, beside the rest of the store.
export {
  DRIVE_MESSAGES,
  browserDirty,
  checkFileName,
  createDriveServices,
  driveConflictMessage,
  driveDirty,
  driveFileName,
  driveFileView,
  driveLink,
  driveMessage,
  driveTime,
  initialDriveState,
  leaveBeforeUnload,
  leaveUnsaved,
  setDriveServices,
  withFinalNewline,
} from './store.drive';
export type {
  DriveActions,
  DriveFile,
  DriveNotice,
  DriveOpenedFrom,
  DrivePendingOp,
  DrivePrompt,
  DriveServices,
  DriveState,
} from './store.drive';

/* ─────────────────────────────── State shape ────────────────────────────── */

/** One end of a port-to-port connection — see {@link AppState.connectPorts}. */
export interface PortEnd {
  /** The part whose port it is, when the port is the part's through its type. */
  owner?: ElementId;
  port: ElementId;
}

export interface AppState extends DriveActions {
  // Data + SDK surfaces.
  model: Model;
  api: ModelApi;
  server: SysmlApiServer;

  // UI state.
  /** The PRIMARY selected element (drives Properties / breadcrumb / fit). */
  selectionId: ElementId | null;
  /** The full multi-selection set (always includes `selectionId` when non-null). */
  selectionIds: ElementId[];
  /** Element hovered in ANY navigator (Explorer / Requirements table), so the
   *  parallel views can cross-highlight the same element. Transient UI state. */
  hoverId: ElementId | null;
  /** Element whose inline rename input is open (Explorer). Transient UI state. */
  renamingId: ElementId | null;
  /** Element currently under a drag (Explorer drop-target highlight). Transient UI state. */
  dragOverId: ElementId | null;
  /** Element whose "add child" picker is open (Explorer). Transient UI state. */
  pickerId: ElementId | null;
  /** Explorer subtree scope (null = whole tree). Transient UI state. */
  focusId: ElementId | null;
  /**
   * Diagram scope (null = the whole user model, the default).
   *
   * The diagram builder has always supported a scope root, but nothing ever
   * passed one, so an interconnection view was always the entire model: every
   * definition and every assembly on one canvas, growing with the model. That
   * is what made the published UAV diagram unreadable — the wiring was correct,
   * but competing with seven unrelated boxes.
   *
   * Scope narrows the picture WITHOUT removing anything from the view's
   * vocabulary; filtering definitions out was tried instead and reverted,
   * because an empty definition frame is what a user drops new parts into.
   */
  diagramRootId: ElementId | null;
  expandedIds: Set<ElementId>;
  activeView: ViewKind;
  diagram: DiagramGraph | null;
  /**
   * Boxes the user has moved by hand, per diagram (view + scope — see
   * {@link diagramKey}): node id → position (parent-relative, as React Flow
   * reports it). Every rebuild lays the diagram out afresh and then puts these
   * boxes back where the user left them, so an edit elsewhere in the model does
   * not undo the arranging. Auto-layout clears the current diagram's pins.
   * An apply of text gives every element a new id, so the pins follow their
   * elements by qualified name ({@link carryPins}).
   * Save keeps them with the project in this browser, beside the model and
   * never in its text; Open puts them back, and New, Import and a file opened
   * as text start without any — see {@link pinsOf}.
   */
  diagramPins: DiagramPins;
  /** True while a graph view is being laid out (the layout runs off-page). */
  diagramLayoutPending: boolean;
  /** Allocation-matrix projection — populated only while `activeView === 'allocation'`. */
  matrix: AllocationMatrix | null;
  /** Sequence-diagram projection — populated only while `activeView === 'sequence'`. */
  sequence: SequenceDiagram | null;
  /** Tabular grid projection — populated only while `activeView === 'grid'`. */
  grid: GridModel | null;
  /** 3D geometry-scene projection — populated only while `activeView === 'geometry'`. */
  scene: GeometryScene | null;
  /** Graph Analysis config (filter + algorithms); persists across view switches. */
  analysisConfig: AnalysisConfig;
  /** Graph Analysis projection — populated while `activeView === 'analysis'`. */
  analysis: GraphAnalysisModel | null;
  /** DSM projection — populated while `activeView === 'analysis'` (DSM mode). */
  dsm: DSMModel | null;
  /** Planning (wave-slicing) config; persists across view switches. */
  planConfig: PlanConfig;
  /** Migration/effort plan projection — populated while `activeView === 'planning'`. */
  plan: PlanModel | null;
  /** Regroup Workbench config (bundles + membership); persists across view switches. */
  regroupConfig: RegroupConfig;
  /** Regroup preview projection — populated while `activeView === 'regroup'`. PREVIEW-ONLY. */
  regroup: RegroupModel | null;
  /**
   * Pre-validated APPLY plan for the current regroup config (op list + errors
   * + summary counts) — refreshed alongside `regroup`. Computing it is pure;
   * only the `applyRegroup()` command mutates the model.
   */
  regroupApply: RegroupApplyPlan | null;
  /* ── Interactive simulation (Phase 2) — non-serialisable; never snapshotted ── */
  /** The live time-stepped simulation session, or null when not simulating. */
  simSession: SimulationSession | null;
  /** The state machine being simulated. */
  simTargetId: ElementId | null;
  /** The session's captured time-series (mirror of `simSession.trace`). */
  simTrace: readonly SimSample[];
  /** Sample cursor the UI is viewing (drives the on-canvas active-state animation). */
  simIndex: number;
  /** Active state ids at the current cursor — drives `.rf-sim-active` on the canvas. */
  simActiveStates: ElementId[];
  /** Whether auto-play is running (the UI goes on with `simToNextWait`). */
  simPlaying: boolean;
  /** Whether to solve the parametric/constraint network each step (Phase 3). */
  simSolve: boolean;
  diagnostics: Diagnostic[];
  /** Validate, Check or Solve while its work spans several tasks: the rows in {@link diagnostics} are not its own yet. */
  analysisRunning: AnalysisKind | null;
  textBuffer: string;
  textDirty: boolean;
  /**
   * Why the model could not be written as text, or `null` when it could.
   *
   * A model can carry something the notation has no spelling for — a note body
   * containing the sequence that ends a note, a multiplicity containing the
   * bracket that ends one — and the serializer refuses rather than write a file
   * that parses cleanly and means something else. That refusal used to be
   * swallowed into the empty string, so the Text tab showed an empty document
   * while the status strip still said "in sync with model". While this is set,
   * {@link AppState.textBuffer} is the LAST text that could be written, the Text
   * view says so, and `applyText` refuses — a stale buffer must not be able to
   * replace the model it no longer describes. The element itself is named in the
   * Problems panel by the rule that reports it.
   */
  serializeError: string | null;
  /**
   * The Text view's text as the model stood when it was last saved — in this
   * browser (Save), to Google Drive, or as a commit in the Versions tab — or
   * opened: a project loaded with Open ▾, a `?model=` link, a Drive file, a
   * branch head the Versions tab loaded; New counts too, and so does the
   * model a session starts with. One final newline. A commit holds the work
   * for this session as a save does: switching back to its branch loads it.
   *
   * What New, Open ▾, Import, a branch switch or merge and a room join would
   * lose is the model's text differing from this, or its boxes moved by hand
   * differing from `savedPins` (`browserDirty`): derived,
   * never stored, so Undo back to the saved state reads saved again. A text,
   * not `rev`, which the library merge moves after every open — the merge
   * carries this across instead (`refreshAfterLibraryLoad`). Null when the
   * model last saved could not be written as text.
   */
  savedText: string | null;
  /**
   * The boxes moved by hand as Save, Open or New left them ({@link pinsMark}),
   * the pins' side of {@link AppState.savedText}: `browserDirty` compares
   * them too, so an arrangement nothing holds is asked about like unsaved text.
   */
  savedPins: string;
  /**
   * `savedText` was last set by a Versions-tab commit, branch switch or merge,
   * which hold the model in memory alone: they go with the tab. Only a save
   * that persists (Save, a `?model=` link, a Drive save) clears it: New, Open ▾
   * and a Drive open replace the model but leave it, the commit is still only
   * in the repository. `browserDirty` does not read it; the tab's question does.
   */
  savedInVersions: boolean;
  /**
   * Where `savedText` is kept for good: in this browser (Save, Open ▾), in Google Drive, or nowhere — the model a session
   * starts with, New, a link. For the word beside Save ({@link saveState}).
   */
  savedIn: 'browser' | 'drive' | null;
  projectName: string;
  queryResult: QueryResult | null;
  /** Bumps on every model mutation; selector hook for model-backed panels. */
  rev: number;
  /**
   * False until the standard library has finished merging into the model (see
   * {@link loadStandardLibraryAsync}). The App renders a brief loading gate and
   * withholds `window.sysml` / the diagram until this flips true, so the model
   * is DETERMINISTIC by the time the app is interactive — neither users nor E2E
   * tests ever observe the (idempotent, undo-free) library merge mid-session.
   */
  libraryReady: boolean;

  /**
   * The model named by the page's `?model=` link, or null when the session was
   * not opened from one. While `status` is 'loading' the App keeps its loading
   * gate up, so a linked visit never shows the sample model first. See
   * `src/ui/linked-model.ts`. `projectName` is the project's name when the
   * link finished loading: the Check panel names the linked file only while
   * the project still has it, i.e. until another model replaces the linked one.
   */
  linkedModel: (LinkedModel & { status: 'loading' | 'loaded' | 'failed'; error?: string; projectName?: string }) | null;

  // ── Real-time collaboration (Yjs CRDT + presence) ────────────────────────
  /** Live collaboration status, room, transport URL, self identity + remote peers. */
  collab: CollabState;

  // ── Google Drive (optional) ──────────────────────────────────────────────
  /**
   * The deployment's Drive configuration, the session, the attached file and
   * what the Drive strip shows. Its commands are the `drive*` ones (see
   * `./store.drive`).
   */
  drive: DriveState;

  // ── Version control (over api.repository / ProjectRepository) ────────────
  /** The branch the Versions UI currently targets (reads/writes/switch). */
  currentBranchId: string;
  /** All branches of the working project. */
  branches: Branch[];
  /** Commit history of {@link currentBranchId}, oldest → newest. */
  commits: Commit[];
  /** Result of the last merge: the new merge-commit id (if any) + conflicts. */
  mergeResult: { commitId?: string; conflicts: MergeConflict[] } | null;

  // Undo/redo snapshot stacks (model.toJSON()).
  undoStack: SerializedModel[];
  redoStack: SerializedModel[];

  // ── Commands ──────────────────────────────────────────────────────────
  select(id: ElementId | null, opts?: { additive?: boolean }): void;
  /** Replace the selection with an explicit set (e.g. a canvas box-select). */
  setSelection(ids: ElementId[]): void;
  /** Delete every element in the multi-selection in one undo step. */
  deleteSelection(): void;
  /** Duplicate every selected subtree (skipping relationships) in one undo step. */
  duplicateSelection(): void;
  /** Detached clipboard of copied subtrees (survives edits; null when empty). */
  clipboard: ClipboardPayload | null;
  /** Copy the current selection's subtrees into the clipboard (not undoable). */
  copySelection(): void;
  /** Paste the clipboard under `ownerId` (default: the primary selection), in
   *  one undo step; returns the new root ids. Copies of the user's elements
   *  never go inside the standard library: under a library element they land
   *  at the top level of the model, and the strip says so ({@link createElement}). */
  pasteClipboard(ownerId?: ElementId | null): ElementId[];
  /** Set/clear the cross-view hover highlight (null = nothing hovered). */
  setHover(id: ElementId | null): void;
  /** Set which element's rename input is open (null = none). Transient UI state. */
  setRenamingId(id: ElementId | null): void;
  /** Set the current drag-over element (null = none). Transient UI state. */
  setDragOverId(id: ElementId | null): void;
  /** Set which element's "add child" picker is open (null = none). Transient UI state. */
  setPickerId(id: ElementId | null): void;
  /** Set the Explorer subtree scope (null = whole tree). Transient UI state. */
  setFocusId(id: ElementId | null): void;
  /** Scope the diagram to `id`'s subtree, or pass null to show the whole model. */
  setDiagramRoot(id: ElementId | null): void;
  toggleExpand(id: ElementId): void;
  expand(id: ElementId, open?: boolean): void;
  setActiveView(v: ViewKind): void;
  rebuildDiagram(): Promise<void>;
  /** Keep hand-moved boxes where they were dropped, across rebuilds. */
  pinNodePositions(moved: ReadonlyMap<string, { x: number; y: number }>): void;
  /** Forget the current diagram's hand-moved boxes and lay it out afresh. */
  autoLayout(): Promise<void>;
  /** Merge a patch into the Graph Analysis config and rebuild the projection. */
  setAnalysisConfig(patch: Partial<AnalysisConfig>): void;
  /** Merge a patch into the Planning config and rebuild the plan projection. */
  setPlanConfig(patch: Partial<PlanConfig>): void;
  /**
   * Merge a patch into the Regroup config and rebuild the preview. PURE UI
   * state — the model is never mutated (Phase 1 has no Apply).
   */
  setRegroupConfig(patch: Partial<RegroupConfig>): void;
  /** Named what-if snapshots of the Regroup config (session-scoped). */
  scenarios: Record<string, RegroupConfig>;
  /** Snapshot the current Regroup config under `name`. */
  saveScenario(name: string): void;
  /** Restore a saved scenario into the live Regroup config. */
  loadScenario(name: string): void;
  /** Forget a saved scenario. */
  deleteScenario(name: string): void;
  /** Replace the Regroup config with Louvain-cluster-seeded bundles (read-only). */
  seedRegroup(): void;
  /**
   * Switch to the Regroup Workbench seeded from a specific set of graph nodes —
   * the handoff from the Graph Analysis view ("regroup this community"). Each
   * node rolls up to its nearest candidate part; the resolved parts become one
   * new bundle. PURE-config + a view switch (no model mutation).
   */
  regroupFromCluster(nodeIds: string[], label?: string): void;
  /**
   * APPLY the previewed regroup as ONE atomic, undoable mutation: create the
   * new composite parts, reparent the explicitly-assigned members, synthesize
   * the delegation ports + bindings, and rewire the crossing connections.
   * Refuses (zero mutation) when the pre-validated plan carries errors or has
   * nothing to do. On an unexpected mid-apply throw the just-pushed undo
   * snapshot is restored and popped — the model is never left half-applied.
   */
  applyRegroup(): void;

  /**
   * Make an element under `ownerId` — the selection when it is not given, the
   * top level of the model when it is null or gone. Never inside the standard
   * library: the text leaves the library out, so an owner there is refused for
   * the top level of the model, and the strip says so. Selects the new element.
   * `field`: made from a field — the Documentation box's first keystroke — it
   * goes in as a field's change does, over text typed in the Text view and not
   * applied ({@link typedTextFirst}); when that text, applied first, gives the
   * owner its documentation, that one is returned, for the box to write over.
   */
  createElement(eClass: string, ownerId?: ElementId | null, name?: string, opts?: { field?: boolean }): ElementId;
  updateElement(id: ElementId, patch: Partial<Omit<ElementRecord, 'id' | 'ownerId'>>): void;
  /**
   * Set one attribute. A `value` given as text is stored as the parser reads it, its unit apart; where the text says
   * no unit the element's own stays, or `unit` in its place (the Value box, which may have shown another).
   */
  setAttr(id: ElementId, key: string, value: AttrValue, opts?: { unit?: string }): void;
  /**
   * Type a usage by name, as the text `part x : Name` would: the name is
   * resolved the way a loaded model's is (the element's scopes, then the
   * standard library) and the usage's typing is replaced by one to that
   * definition. An empty name removes the typing; a name that resolves to
   * nothing leaves the model as it is (the text field keeps what was typed).
   */
  bindType(id: ElementId, name: string): void;
  /**
   * Set a requirement's ID — the `<R1>` short name the file keeps — or clear it
   * with an empty value. ONE undo step; the same value again is not a change
   * and spends none. Both id controls (the grid's ID cell and the Properties
   * box) go through here rather than `setAttr(id, 'reqId', …)`: that wrote the
   * legacy slot the serializer only falls back to, so the edited id was shown
   * and the old one saved. Refused, before any snapshot, for a standard-library
   * element (undo restores those verbatim) and for anything that is not a
   * requirement.
   */
  setRequirementShortId(id: ElementId, value: string | null): void;
  /**
   * Set one requirement facet — status, verdict, risk, priority, criticality,
   * rationale, source, owner, verification method, or the statement kind — or
   * clear it with an empty value. ONE undo step per call, whatever it takes in
   * the model (a lazily created metadata carrier, an attribute, a keyword).
   * A value the key does not allow is refused: the model is untouched and the
   * snapshot comes straight back off the undo stack. Two calls do nothing at
   * all, before any snapshot is taken — a clear of a key that is not set, and
   * anything aimed at a standard-library element, which undo restores verbatim
   * and so could never take back.
   */
  setRequirementAttr(id: ElementId, key: RmAttrKey, value: string | null): void;
  /**
   * Say what kind of statement an element makes — `requirement`, `prose` or
   * `prompt` — or take the kind off with `null`.
   *
   * Separate from {@link setRequirementAttr} because the kind is the one facet
   * that is NOT about requirements: the guidance a `prompt` carries is most
   * useful on a definition or a package, where every element of that type or in
   * that package inherits it, and those are not requirements. ONE undo step.
   * Refused — model untouched, snapshot straight back off the stack — for a
   * library element, and for an element whose notation has nowhere to write the
   * keyword (a `connect`, a bare `doc`), which is a refusal the panel is
   * expected to prevent by not offering the control at all.
   */
  setStatementKind(id: ElementId, kind: StatementKind | null): void;
  /**
   * Replace the `#Tag` keywords written on an element with the ones in `text`
   * (`Hazard, Accepted` or `#Hazard #Accepted`). A statement-kind keyword
   * (`#prose`, `#prompt`, …) is the Kind control's and is kept. Refused — no
   * change — for a name that is not one, or where the notation has no place
   * to write a keyword.
   */
  setTags(id: ElementId, text: string): void;
  /**
   * Set a requirement's subject from `name : Type` (`holder : SwarmMember`);
   * an empty text removes it. The type binds as the Type field's does.
   */
  setSubject(id: ElementId, text: string): void;
  deleteElement(id: ElementId): void;
  /** Deep-clone an element + its subtree as a sibling; returns the new root id. */
  duplicateElement(id: ElementId): ElementId | null;
  /**
   * Move an element under `ownerId` (null: the top level of the model). A user
   * element asked into the standard library goes to the top level instead, as
   * in {@link createElement}, and the strip says so.
   */
  reparent(id: ElementId, ownerId: ElementId | null): void;
  /**
   * Reparent several elements under one new owner in a SINGLE undo step. Skips
   * ids that don't exist, are already owned by `ownerId`, or whose move is
   * illegal (self / cycle); applies the rest. Used by canvas drag-to-reparent.
   * Into the standard library, a user element goes to the top level of the
   * model instead, as in {@link reparent}.
   */
  reparentMany(ids: ElementId[], ownerId: ElementId | null): void;
  connect(sourceId: ElementId, targetId: ElementId, kind: string): ElementId;
  /**
   * A connection or interface (`kind`) between two PORTS, drawn handle to
   * handle. An end is a port of the part's own (`{ port }`) or a port the part
   * has through its type (`{ owner, port }`), which becomes the feature chain
   * `memberA.meshOut` — exactly what `connect memberA.meshOut to …` parses to.
   */
  connectPorts(kind: string, from: PortEnd, to: PortEnd): ElementId;

  runValidation(): void;
  runConstraintCheck(): void;
  simulate(): void;
  solveParametric(): void;
  /* ── Interactive simulation (Phase 2) ── */
  /** Start (or restart) an interactive simulation of `id` (auto-picks a state machine when omitted). */
  simStart(id?: ElementId | null): void;
  /** Inject a named event into the running session and move the cursor to the new sample. */
  simInject(event: string): void;
  /** Advance the running session's clock by `dt` (default 1) and move the cursor forward. */
  simAdvance(dt?: number): void;
  /** Let the run go on to the end of the first wait open in the states it is in; false where none is, or the trace is full. */
  simToNextWait(): boolean;
  /** Move the view cursor over the captured trace WITHOUT driving the machine. */
  simSeek(index: number): void;
  /** Reset the running session to its initial sample. */
  simReset(): void;
  /** Toggle auto-play (the UI goes on with `simToNextWait`). */
  simSetPlaying(playing: boolean): void;
  /** Toggle per-step parametric solving; restarts a live session with the new mode. */
  simSetSolve(on: boolean): void;
  /** Tear down the session and leave simulation. */
  simStop(): void;
  setTextBuffer(text: string): void;
  applyText(): void;
  regenerateText(): void;

  newProject(name?: string): void;
  /**
   * Store the project in this browser. Over a copy of that name this page neither opened nor saved, or one saved from
   * another tab since, nothing is stored: the strip asks (`answerSaveOver`), and the call rejects with
   * `ProjectInTheWay`. `over` is the stamp of the copy the user agreed to replace.
   */
  saveProject(name?: string, opts?: { over?: string }): Promise<void>;
  loadProject(name: string): Promise<void>;
  listProjects(): Promise<string[]>;

  importModel(text: string, fmt: ModelFormat): void;
  /** Import an FMI 3.0 modelDescription.xml as a new SysML block (added, not replacing). */
  importFmi(xml: string): void;
  exportModel(fmt: ModelFormat): string;

  runQuery(query: Query): QueryResult;

  // ── Collaboration commands ───────────────────────────────────────────────
  /**
   * Join a collaboration room: create a fresh Y.Doc, two-way bind it to the live
   * {@link Model}, open the WebSocket transport + awareness, and start mirroring
   * peer presence into {@link CollabState.peers}. `url` defaults to the current
   * {@link CollabState.url} (which is seeded from the `collabUrl=` query or
   * `ws://localhost:1234`). Idempotent — reconnecting first tears down any prior
   * session.
   */
  /**
   * Join `room`; `token` is the relay's secret, which may also stand in the room's name (`my-room?token=…`). With no `url`, a
   * relay elsewhere that only a link named is asked about first ({@link CollabState.invite}): it gets the model and the secret.
   */
  connectCollab(room: string, url?: string, token?: string): void;
  /** Leave the current room and tear down the doc/binding/transport. */
  disconnectCollab(): void;

  // ── Version-control commands (over api.repository) ───────────────────────
  refreshVersions(): void;
  commitVersion(description?: string): void;
  createBranchCmd(name: string): void;
  switchBranch(branchId: string): void;
  mergeBranchesCmd(sourceBranchId: string, targetBranchId: string, strategy: MergeStrategy): void;

  undo(): void;
  redo(): void;
}

/* ──────────────────────────────── Helpers ───────────────────────────────── */

/**
 * Map a textual-notation parse diagnostic to the validation Diagnostic shape.
 *
 * Carries the Agent Diagnostics Contract fields through unchanged (`code`,
 * `range`, `expected`, `found`, `hint`) — they used to be discarded here, which
 * left the Problems panel with an English sentence and nothing to navigate by.
 * The `(line N:C)` suffix stays on the message: it is what the panel shows
 * today and what the existing E2E asserts, and the structured `range` is the
 * field new consumers should read.
 */
function parseDiagToDiagnostic(d: ParseDiagnostic, i: number): Diagnostic {
  return {
    id: `parse#${i}`,
    ruleId: 'parse',
    severity: d.severity,
    message: `${d.message} (line ${d.line}:${d.column})`,
    ...(d.code ? { code: d.code } : {}),
    ...(d.range ? { range: d.range } : {}),
    ...(d.expected ? { expected: d.expected } : {}),
    ...(d.found ? { found: d.found } : {}),
    ...(d.hint ? { hint: d.hint } : {}),
    source: d.source ?? 'parser',
  };
}

/**
 * What the last {@link safeValidate} found, of the model at that revision: the
 * error findings on the user's own elements, and whether validation threw.
 * {@link loadHealth} reads it so a check does not validate again when a
 * recompute has just done so. The model is held weakly: a model the store has
 * dropped (a project load, a collab replace) is not kept alive by it.
 */
let validationHealth: { model: WeakRef<Model>; modelRev: number; errors: number; threw: boolean } | null = null;

/** Safe validation that never throws into a render. */
function safeValidate(model: Model): Diagnostic[] {
  const steps = safeValidateSteps(model, false);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value ?? [];
  }
}

/**
 * {@link safeValidate} in steps (one per rule, or more, see `validateSteps`), for
 * the recompute to run between frames. With `watch`, returns null, recording
 * nothing, as soon as the model changed while it stepped: what it found is of a model
 * that is gone.
 */
function* safeValidateSteps(model: Model, watch: boolean): Generator<void, Diagnostic[] | null> {
  const modelRev = model.rev;
  try {
    const steps = validateSteps(model);
    let step = steps.next();
    for (; !step.done; step = steps.next()) {
      yield;
      // Not one more step of a pass over a model that has moved: a rule that
      // yields inside itself would read the rest of it at another revision.
      if (watch && model.rev !== modelRev) return null;
    }
    const found = step.value;
    validationHealth = {
      model: new WeakRef(model),
      modelRev,
      // A finding whose element is gone from the model is the user's to look
      // at (fails closed); `loadModelText` would skip it.
      errors: userErrors(found, (id) => {
        const el = model.get(id);
        return el === undefined || isUserEl(el);
      }),
      threw: false,
    };
    return found;
  } catch (err) {
    console.error('validation failed', err);
    if (watch && model.rev !== modelRev) return null;
    validationHealth = { model: new WeakRef(model), modelRev, errors: 0, threw: true };
    return [];
  }
}

/**
 * The error findings that are the user's to fix: on no element, or on one
 * `mine` says is theirs — the bundled library's findings are not counted, as
 * `loadModelText` does not count them.
 */
function userErrors(found: readonly Diagnostic[], mine: (id: ElementId) => boolean): number {
  let n = 0;
  for (const d of found) {
    if (d.severity === 'error' && (d.elementId === undefined || mine(d.elementId))) n++;
  }
  return n;
}

/**
 * Root ids of the USER model — the bundled standard library (roots carrying
 * `attrs.isLibrary`) is kept out of the Explorer's auto-expanded set and out of
 * the textual buffer so loading it never changes the user-facing project.
 */
function userRootIds(model: Model): ElementId[] {
  return model.rootIds().filter((id) => model.get(id)?.attrs.isLibrary !== true);
}

/* ── Named Regroup scenarios — persisted to localStorage (durable across reloads). */
const SCENARIO_KEY = 'sysmlv2-scenarios';

function loadScenarios(): Record<string, RegroupConfig> {
  try {
    const raw = localStorage.getItem(SCENARIO_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RegroupConfig>) : {};
  } catch {
    return {};
  }
}

function persistScenarios(scenarios: Record<string, RegroupConfig>): void {
  try {
    localStorage.setItem(SCENARIO_KEY, JSON.stringify(scenarios));
  } catch {
    /* localStorage unavailable / quota — best-effort persistence */
  }
}

/* ── Selection helpers ──────────────────────────────────────────────────────
   The store carries a multi-selection: `selectionIds` is the full set and
   `selectionId` is the PRIMARY (last-focused) element that drives Properties /
   the breadcrumb. These keep the two in sync so no write site can desync them. */

/** A single-element selection patch (primary + set aligned). */
function singleSel(id: ElementId | null): { selectionId: ElementId | null; selectionIds: ElementId[] } {
  return { selectionId: id, selectionIds: id ? [id] : [] };
}

/** Selection reset to the model's first user root (after a model swap). */
function rootSelection(model: Model): { selectionId: ElementId | null; selectionIds: ElementId[] } {
  return singleSel(userRootIds(model)[0] ?? model.roots()[0]?.id ?? null);
}

/** Re-validate a NON-EMPTY selection against the live model, dropping ids that
 *  no longer exist and keeping the primary in the set. Falls back to a user root
 *  only when everything was dropped. Returns the SAME references when nothing
 *  changed, so callers on hot paths (the model-subscribe handler) don't churn
 *  re-renders. Callers must handle a legitimately-empty selection themselves. */
/**
 * Drop a diagram scope whose root no longer exists.
 *
 * A scope pointing at a deleted element would silently render an empty canvas
 * with no way to tell why, so it degrades to the whole model.
 */
function validDiagramRoot(rootId: ElementId | null, model: Model): ElementId | null {
  return rootId !== null && model.has(rootId) ? rootId : null;
}

function validSelection(
  s: { selectionId: ElementId | null; selectionIds: ElementId[] },
  model: Model,
): { selectionId: ElementId | null; selectionIds: ElementId[] } {
  const kept = s.selectionIds.filter((x) => model.has(x));
  const primaryOk = s.selectionId != null && model.has(s.selectionId);
  // Fast path: still fully valid → return the same array/primitive references.
  if (primaryOk && kept.length === s.selectionIds.length) {
    return { selectionId: s.selectionId, selectionIds: s.selectionIds };
  }
  const selectionId = primaryOk ? s.selectionId : (kept[kept.length - 1] ?? null);
  if (selectionId == null) return rootSelection(model);
  if (!kept.includes(selectionId)) kept.push(selectionId);
  return { selectionId, selectionIds: kept };
}

/** The first of the machines a run can be made of, the outermost ones of the user's model (or null). */
function outermostSimulatable(model: Model): ElementId | null {
  return machinesToRun(model)[0]?.id ?? null;
}

/** An element belongs to the bundled standard library (never edited by the user). */
const isLibraryEl = (el: ElementRecord): boolean => el.attrs.isLibrary === true;
/** An element belongs to the user's model (everything that isn't library). */
const isUserEl = (el: ElementRecord): boolean => el.attrs.isLibrary !== true;

/**
 * True when `id` sits in the standard library: under a library root, or one
 * itself. The flag on the root is what counts, not the element's own: the
 * Text view, Save to Drive and Export ▾ → SysML write the user's roots only
 * (`userRootIds`), so an element of the user's put anywhere under a library
 * root, flag or no flag, is left out of all three — while model JSON keeps
 * it, and an edit to it does not read unsaved. Properties asks it too: it
 * writes no documentation on such an element.
 */
export function inLibrary(model: Model, id: ElementId): boolean {
  const el = model.get(id);
  if (!el) return false;
  const owners = model.ancestors(id);
  return isLibraryEl(owners[owners.length - 1] ?? el);
}

/**
 * The owner a user element asked to go under `ownerId` gets: `ownerId`
 * itself, or — when that is in the standard library ({@link inLibrary}) —
 * null, the top level of the user's model. `refused` says which.
 */
function userOwner(model: Model, ownerId: ElementId | null): { ownerId: ElementId | null; refused: boolean } {
  return ownerId !== null && inLibrary(model, ownerId) ? { ownerId: null, refused: true } : { ownerId, refused: false };
}

/**
 * A library element asked to move under an element outside the standard
 * library: the Text view would write it into the user's package and the
 * library would lose it. The top level is not outside: a library root is a
 * root.
 */
function staysInLibrary(model: Model, el: ElementRecord, ownerId: ElementId | null): boolean {
  return !isUserEl(el) && ownerId !== null && model.has(ownerId) && !inLibrary(model, ownerId);
}

/**
 * A call to the SDK on `window.sysml` that would put a user element inside the
 * standard library, where the store's commands put none: a `create` or a
 * `reparent` whose owner is in the library ({@link inLibrary}). Returns its
 * arguments with the top level of the model for the owner, and what the strip
 * says once it has run — or null for any other call. A library element, one
 * `create` is given `attrs.isLibrary` for or one `reparent` moves, goes where
 * it is asked.
 */
function sdkIntoLibrary(model: Model, name: string, args: unknown[]): { args: unknown[]; what: 'new' | 1 } | null {
  if (name === 'create') {
    const opts = args[1] as CreateElementOptions | undefined;
    if (opts?.attrs?.isLibrary === true || !userOwner(model, opts?.ownerId ?? null).refused) return null;
    return { args: [args[0], { ...opts, ownerId: null }, ...args.slice(2)], what: 'new' };
  }
  if (name === 'reparent') {
    const el = model.get(args[0] as ElementId);
    const ownerId = (args[1] as ElementId | null | undefined) ?? null;
    if (!el || !isUserEl(el) || !userOwner(model, ownerId).refused) return null;
    return { args: [args[0], null, ...args.slice(2)], what: 1 };
  }
  return null;
}

/** An empty serialised model — used with `resetPreserving` to clear only the user scope. */
const EMPTY_SNAPSHOT: SerializedModel = {
  formatVersion: FORMAT_VERSION,
  generator: GENERATOR_ID,
  elements: [],
  rootIds: [],
};

/**
 * What is known of a text a file of the model can hold, and how it is known.
 *
 * `parse`: the text was parsed — by {@link applyText}, which made the live model
 * from it, or by {@link measureTextHealth}, here or in the checks worker — and,
 * when `validationErrors` is set, validated the way a terminal loads it.
 *
 * `signal`: the serializer, writing the text, wrote back a fault it could see
 * (`serializeUserModelSignals`: a value, as typed, that the grammar cannot read
 * where it stands). That only ever says the text is faulty: a signal that found
 * nothing is not kept, and a signal never replaces a parse
 * (review 2026-10-14, LH-2: a faulty line applied in the Text view read 1 error,
 * then 0 once the serializer wrote the same text back).
 */
interface TextHealth {
  readonly source: 'parse' | 'signal';
  /**
   * Parse errors (`parse`); or the faulty lines the serializer wrote back
   * verbatim (`signal`), which are more than 0 and are no parse's count.
   */
  readonly parseErrors: number;
  /**
   * Error findings on the user's elements of the model the text parses to, the
   * full library merged; null when only the parse is known — the seed of
   * {@link applyText}, whose model is the live one while it stands unedited — and
   * for a signal.
   */
  readonly validationErrors: number | null;
  /**
   * What the model the text parses to writes (`MeasuredText.rewritten`), from
   * the same measurement as `validationErrors`: set beside the text the model on
   * screen writes, it says whether a file holding this text holds that model.
   * Undefined where no measurement ran (the seed of {@link applyText}, a signal).
   */
  readonly rewritten?: string | null;
}

/** How many distinct texts {@link healthMemo} keeps: what Save and Export write now, and before the last edit. */
const HEALTH_MEMO_SIZE = 4;

/** What is known of the last few distinct texts, by {@link withFinalNewline} of the text, the newest last. */
const healthMemo = new Map<string, TextHealth>();

/** Count the errors among a parse's diagnostics. */
function errorsOf(diagnostics: readonly Pick<ParseDiagnostic, 'severity'>[]): number {
  return diagnostics.filter((d) => d.severity === 'error').length;
}

/**
 * Keep what is known of `text`, the newest last. Save adds the one final newline
 * a file ends in and a text typed may end otherwise, which is not a difference to
 * a parse: the key is the text as Save writes it.
 *
 * A signal never replaces a parse, and one that found no fault is not kept: it
 * says nothing. A parse replaces a signal, and keeps what an earlier measurement
 * of the same text found (its validation count, and what its parse writes) when
 * it brings none of its own.
 */
function rememberText(text: string, health: TextHealth): void {
  const key = withFinalNewline(text);
  const prior = healthMemo.get(key);
  let next: TextHealth | undefined;
  if (health.source === 'parse') {
    // A measurement's counts go together: a parse that brings none keeps an earlier one's.
    const measured = health.validationErrors !== null ? health : prior?.source === 'parse' && prior.validationErrors !== null ? prior : null;
    next = {
      source: 'parse',
      parseErrors: health.parseErrors,
      validationErrors: measured?.validationErrors ?? null,
      ...(measured?.rewritten !== undefined ? { rewritten: measured.rewritten } : {}),
    };
  } else if (prior?.source === 'parse') {
    next = prior;
  } else if (health.parseErrors > 0) {
    next = { source: 'signal', parseErrors: health.parseErrors, validationErrors: null };
  }
  if (next === undefined) return;
  healthMemo.delete(key);
  healthMemo.set(key, next);
  for (const old of healthMemo.keys()) {
    if (healthMemo.size <= HEALTH_MEMO_SIZE) break;
    healthMemo.delete(old);
  }
}

/**
 * The text the serializer last wrote of a model, with that model and its revision
 * (`Model.rev`, which moves on every change to it): while they stand, it is the
 * text Export ▾ SysML writes, and a check's load health reads it rather than
 * writing the model again on the page at the click — a few hundred milliseconds on
 * the drone-swarm model. The model is held weakly, as {@link validationHealth}
 * holds it.
 */
let lastWritten: { model: WeakRef<Model>; modelRev: number; text: string } | null = null;

/**
 * The text Export ▾ SysML writes for `model` now: {@link lastWritten} while the
 * model has not changed since, else written afresh (and its signal kept). Throws
 * what the serializer throws.
 */
function exportTextNow(model: Model): string {
  return writtenNow(model) ?? writeText(model);
}

/** {@link lastWritten}'s text while `model` has not changed since it was written, else null. */
function writtenNow(model: Model): string | null {
  return lastWritten !== null && lastWritten.model.deref() === model && lastWritten.modelRev === model.rev ? lastWritten.text : null;
}

/** Write the model's user text, keeping what the serializer saw of it ({@link rememberText}) and the text ({@link lastWritten}). */
function writeText(model: Model): string {
  const { text, faults } = serializeUserModelSignals(model);
  rememberText(text, { source: 'signal', parseErrors: faults, validationErrors: null });
  lastWritten = { model: new WeakRef(model), modelRev: model.rev, text };
  return text;
}

/**
 * The text view of the model — or, when the model cannot be written, the
 * previous text and the reason.
 *
 * Never throws into a render. Library packages are excluded so the Text view
 * shows only the user's model and re-applying the text never re-ingests (and
 * duplicates) the standard library.
 *
 * The failure branch used to return the empty string, which is a claim about
 * the model — "it is empty" — that the store then published as clean and in
 * sync. Returning the previous buffer plus {@link AppState.serializeError}
 * keeps the Text view honest and gives `applyText` something to refuse on. The
 * patch is PARTIAL on failure: `textDirty` is left as it was, because whether
 * the user has unapplied edits is not what just changed.
 *
 * What the serializer saw as it wrote the text — a fault it wrote back verbatim
 * — is kept for {@link loadHealth}, as is the text itself: it can only ever
 * tell a check the text is faulty, never that it loads (see {@link TextHealth}).
 */
function textView(model: Model, previous: string): Partial<AppState> {
  try {
    return {
      textBuffer: writeText(model),
      textDirty: false,
      serializeError: null,
    };
  } catch (err) {
    console.error('serialization failed', err);
    return { textBuffer: previous, serializeError: serializeRefusal(err) };
  }
}

/** The sentence shown for a serializer refusal (its message, or a last resort). */
function serializeRefusal(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message === '' ? 'The model could not be written as text.' : message;
}

/** What a row with a value carries where the run is not complete: a row is read alone. */
const NOT_COMPLETE = ' (the run is not complete)';

/** Build navigable info rows for a simulated action-flow trace. */
function actionFlowDiagnostics(flow: ActionFlowRun): Diagnostic[] {
  const name = flow.action.declaredName || flow.action.qualifiedName || flow.action.id;
  const header: Diagnostic = {
    id: 'simulate#0',
    ruleId: 'simulate',
    severity: 'info',
    message: `Action flow "${name}": ${flow.steps.length} step(s), ${flow.edgesFired} edge(s) fired${
      flow.iterations ? `, ${flow.iterations} loop iteration(s)` : ''
    }${flow.depth ? `, composite depth ${flow.depth}` : ''}${flow.complete ? ', complete' : ', not run to its end'}.`,
    elementId: flow.action.id,
  };
  const steps: Diagnostic[] = flow.steps.map((s, i) => {
    const indent = '  '.repeat(s.depth ?? 0);
    // Composite / call sub-behavior enter/exit markers.
    if (s.event) {
      const produced = s.produced && Object.keys(s.produced).length > 0
        ? ` ⇒ ${Object.entries(s.produced).map(([k, v]) => `${k}=${valueText(v, s.notFinite?.includes(k) === true)}`).join(', ')}${flow.complete ? '' : NOT_COMPLETE}`
        : '';
      return {
        id: `simulate#${i + 1}`,
        ruleId: 'simulate',
        severity: 'info' as const,
        message: `${i + 1}. ${indent}${s.event === 'enter' ? '▶ enter' : '◀ exit'} ${s.name || `«${s.kind}»`}${produced}`,
        elementId: s.id,
      };
    }
    return {
      id: `simulate#${i + 1}`,
      ruleId: 'simulate',
      severity: 'info' as const,
      message: `${i + 1}. ${indent}${s.name || `«${s.kind}»`} (${s.kind})${s.guard ? ` [guard: ${s.guard}]` : ''}${
        s.parallelGroup ? ' ∥' : ''
      }${s.note ? ` — ${s.note}${flow.complete || !/ = |^loop /.test(s.note) ? '' : NOT_COMPLETE}` : ''}`,
      elementId: s.id,
    };
  });
  const unread: Diagnostic[] = (flow.unread ?? []).map((why, i) => ({
    id: `simulate#unread#${i}`,
    ruleId: 'simulate',
    severity: 'warning',
    message: `Not run to its end — ${why}.`,
    elementId: flow.action.id,
  }));
  // Value-store rows: the evolving feature name → value map after execution.
  const storeEntries = Object.entries(flow.valueStore ?? {});
  const store: Diagnostic[] = storeEntries.map(([k, v], i) => ({
    id: `simulate#store#${i}`,
    ruleId: 'simulate',
    severity: 'info',
    message: `store: ${k} = ${valueText(v, flow.notFinite?.includes(k) === true)}${flow.complete ? '' : NOT_COMPLETE}`,
    elementId: flow.action.id,
  }));
  return [header, ...unread, ...steps, ...store];
}

/** Build navigable info rows for a simulated state-machine run. */
function stateMachineDiagnostics(model: Model, machine: StateMachineRun): Diagnostic[] {
  const name =
    machine.stateMachine.declaredName || machine.stateMachine.qualifiedName || machine.stateMachine.id;
  const stateName = (id: string): string => model.get(id)?.declaredName ?? id;
  const active = (machine.activeStates ?? []).map(stateName).join(', ');
  const header: Diagnostic = {
    id: 'simulate#0',
    ruleId: 'simulate',
    severity: 'info',
    message: `State machine "${name}": triggers [${machine.triggers.join(', ')}] → ${machine.firedCount} transition(s) fired${
      active ? `; active: ${active}` : ''
    }${machine.clock ? `; clock ${machine.clock}${machine.clockStep === undefined ? '' : ` (steps of ${machine.clockStep})`}` : ''}${machine.complete ? '; complete' : ''}.${machine.unopened ? ` Not started: ${machine.unopened}` : ''}${machine.refused ? ` Stopped: ${[machine.refused, ...(machine.refused.others ?? [])].map((r) => r.sentence).join(' ')}` : ''}`,
    elementId: machine.stateMachine.id,
  };
  const states: Diagnostic[] = machine.visited.map((sid, i) => ({
    id: `simulate#${i + 1}`,
    ruleId: 'simulate',
    severity: 'info',
    message: `${i + 1}. ${stateName(sid)}${i === 0 ? ' (initial)' : ''}${
      sid === machine.finalState && i === machine.visited.length - 1 ? ' (final)' : ''
    }`,
    elementId: sid,
  }));
  // Performed behaviors: entry/do/exit actions run while driving the machine.
  const performed: Diagnostic[] = (machine.performed ?? []).map((p, i) => ({
    id: `simulate#perf#${i}`,
    ruleId: 'simulate',
    severity: 'info',
    message: `performed ${p.phase}: ${p.name || `«behavior»`} @ ${stateName(p.stateId)}`,
    elementId: p.actionId,
  }));
  // Value-store rows after the run (transition/behavior effects applied).
  const store: Diagnostic[] = Object.entries(machine.valueStore ?? {}).map(([k, v], i) => ({
    id: `simulate#store#${i}`,
    ruleId: 'simulate',
    severity: 'info',
    message: `store: ${k} = ${valueText(v, machine.notFinite?.includes(k) === true)}${machine.cutOff !== undefined || machine.refused !== undefined || machine.undecided !== undefined ? NOT_COMPLETE : ''}`,
    elementId: machine.stateMachine.id,
  }));
  const cut: Diagnostic[] =
    machine.cutOff === undefined
      ? []
      : [{ id: 'simulate#cut', ruleId: 'simulate', severity: 'warning', message: `Not run to its end — ${machine.cutOff}.`, elementId: machine.stateMachine.id }];
  if (machine.nextWait !== undefined)
    cut.push({ id: 'simulate#waits', ruleId: 'simulate', severity: 'info', message: `Not run to its end — ${waitsLeftSentence(machine.nextWait)}.`, elementId: machine.stateMachine.id });
  (machine.undecided ?? []).forEach((why, i) =>
    cut.push({ id: `simulate#undecided#${i}`, ruleId: 'simulate', severity: 'warning', message: `Not decided — ${why}.`, elementId: machine.stateMachine.id }),
  );
  return [header, ...cut, ...states, ...performed, ...store];
}

/**
 * The context or instance a Solve row was read in, for the `… in {label}`
 * wording: the group's instance `path` (F7), else the context's qualified name.
 * A row whose `context` is set never prints "(at the boundary)" — its `amount`
 * of 0 is the context-row convention, not a strict ordering at its boundary.
 */
function solveContextLabel(
  model: Model,
  context: { baseId: ElementId; contextId?: ElementId; path?: string },
): string {
  if (context.path !== undefined) return context.path;
  if (context.contextId !== undefined) return effectiveQualifiedName(model, context.contextId);
  return effectiveQualifiedName(model, context.baseId);
}

/** An instance value/free row's ref is a symbol (`<feature>@<its path>`), not the feature's own name. */
function isInstanceRef(model: Model, element: ElementRef): boolean {
  return element.qualifiedName !== model.qualifiedName(element.id);
}

/** `a, b, c, … and N more (N words)` for a folded row's first-few labels. */
function foldTail(labels: readonly string[], shown: number, word: string): string {
  const head = labels.slice(0, shown).join(', ');
  return labels.length > shown
    ? `${head}, … and ${labels.length - shown} more (${labels.length} ${word})`
    : `${head} (${labels.length} ${word})`;
}

/** The violation rows: a context row says where it stands, the rest quote the amount (C.3). */
function solveViolations(model: Model, violations: AnalysisViolation[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const groups = new Map<string, AnalysisViolation[]>();
  for (const v of violations) {
    if (v.context) {
      const list = groups.get(v.context.baseId);
      if (list) list.push(v);
      else groups.set(v.context.baseId, [v]);
    } else {
      out.push({
        id: `solve#viol#${out.length}`,
        ruleId: 'solve',
        severity: 'warning',
        message:
          v.amount === 0
            ? `violated ${v.kind}: ${said(v)} (at the boundary)`
            : `violated ${v.kind}: ${said(v)} (by ${v.amount.toPrecision(4)}${
                v.unit ? ` [${v.unit}]` : ''
              })`,
        elementId: v.element.id,
      });
    }
  }
  // Context rows of one relation fold past five, keeping the first five paths.
  for (const group of groups.values()) {
    if (group.length <= 5) {
      for (const v of group) {
        out.push({
          id: `solve#viol#${out.length}`,
          ruleId: 'solve',
          severity: 'warning',
          message: `violated ${v.kind}: ${said(v)} in ${solveContextLabel(model, v.context!)}`,
          elementId: v.anchorId ?? v.context!.baseId,
        });
      }
    } else {
      const labels = group.map((v) => solveContextLabel(model, v.context!));
      out.push({
        id: `solve#viol#${out.length}`,
        ruleId: 'solve',
        severity: 'warning',
        message: `violated ${group[0]!.kind}: ${said(group[0]!)} in ${foldTail(labels, 5, 'contexts')}`,
        elementId: group[0]!.context!.baseId,
      });
    }
  }
  return out;
}

/** The unknown rows: a context row says where it stood, the rest the reason (C.3); context rows fold by relation and cause (C.2). */
function solveUnknowns(model: Model, unknowns: AnalysisUnknown[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const groups = new Map<string, AnalysisUnknown[]>();
  for (const u of unknowns) {
    if (u.context) {
      const key = `${u.context.baseId}\u0000${u.cause ?? `\u0000${u.reason ?? ''}`}`;
      const list = groups.get(key);
      if (list) list.push(u);
      else groups.set(key, [u]);
    } else {
      out.push({
        id: `solve#unknown#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `unjudged ${u.kind}: ${said(u)}${u.reason ? ` — ${u.reason}` : ''}`,
        elementId: u.element.id,
      });
    }
  }
  for (const group of groups.values()) {
    const reason = group[0]!.reason ? ` — ${group[0]!.reason}` : '';
    if (group.length <= 5) {
      for (const u of group) {
        out.push({
          id: `solve#unknown#${out.length}`,
          ruleId: 'solve',
          severity: 'info',
          message: `unjudged ${u.kind}: ${said(u)} in ${solveContextLabel(model, u.context!)}${u.reason ? ` — ${u.reason}` : ''}`,
          elementId: u.anchorId ?? u.context!.baseId,
        });
      }
    } else {
      const labels = group.map((u) => solveContextLabel(model, u.context!));
      out.push({
        id: `solve#unknown#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `unjudged ${group[0]!.kind}: ${said(group[0]!)} in ${foldTail(labels, 5, 'contexts')}${reason}`,
        elementId: group[0]!.context!.baseId,
      });
    }
  }
  return out;
}

/** What a reader has to know of a value that is one root of several, or nothing. */
const rootNote = (roots: string[] | undefined): string => (roots === undefined ? '' : ` (one root of ${roots.map((r) => `\`${r}\``).join(', ')}, which may have others)`);

/** The value rows: an instance value folds per feature past five, keeping the first three paths. */
function solveValues(model: Model, values: SolvedValue[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const groups = new Map<string, SolvedValue[]>();
  for (const v of values) {
    if (isInstanceRef(model, v.element)) {
      const list = groups.get(v.element.id);
      if (list) list.push(v);
      else groups.set(v.element.id, [v]);
    } else {
      out.push({
        id: `solve#value#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `value: ${v.element.declaredName || v.element.qualifiedName || v.element.id} = ${v.value}${rootNote(v.severalRoots)}`,
        elementId: v.element.id,
      });
    }
  }
  for (const group of groups.values()) {
    if (group.length <= 5) {
      for (const v of group) {
        out.push({
          id: `solve#value#${out.length}`,
          ruleId: 'solve',
          severity: 'info',
          message: `value: ${v.element.qualifiedName} = ${v.value}${rootNote(v.severalRoots)}`,
          elementId: v.element.id,
        });
      }
    } else {
      const feature = model.get(group[0]!.element.id);
      const name = feature?.declaredName || group[0]!.element.qualifiedName.split('::').pop() || group[0]!.element.id;
      out.push({
        id: `solve#value#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `value: ${name} in ${foldTail(group.map((v) => v.element.qualifiedName), 3, 'instances')}`,
        elementId: group[0]!.element.id,
      });
    }
  }
  return out;
}

/** The free rows: an instance freedom folds per feature past five, keeping the first three paths. */
function solveFree(model: Model, free: ElementRef[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const groups = new Map<string, ElementRef[]>();
  for (const f of free) {
    if (isInstanceRef(model, f)) {
      const list = groups.get(f.id);
      if (list) list.push(f);
      else groups.set(f.id, [f]);
    } else {
      out.push({
        id: `solve#free#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `free: ${f.declaredName || f.qualifiedName || f.id} — left free by the equations (no value states it, no relation fixes it); its relations are unjudged`,
        elementId: f.id,
      });
    }
  }
  for (const group of groups.values()) {
    if (group.length <= 5) {
      for (const f of group) {
        out.push({
          id: `solve#free#${out.length}`,
          ruleId: 'solve',
          severity: 'info',
          message: `free: ${f.qualifiedName} — left free by the equations (no value states it, no relation fixes it); its relations are unjudged`,
          elementId: f.id,
        });
      }
    } else {
      const feature = model.get(group[0]!.id);
      const name = feature?.declaredName || group[0]!.qualifiedName.split('::').pop() || group[0]!.id;
      out.push({
        id: `solve#free#${out.length}`,
        ruleId: 'solve',
        severity: 'info',
        message: `free: ${name} — left free by the equations in ${foldTail(
          group.map((f) => f.qualifiedName),
          3,
          'instances',
        )}; its relations are unjudged`,
        elementId: group[0]!.id,
      });
    }
  }
  return out;
}

/**
 * Build navigable info rows for a numeric-analysis (Solve) run: a header with the
 * solver convergence, one row per solved feature value, one row per feature the
 * equations leave free, and one row per evaluated measure of effectiveness (each
 * navigable to its underlying feature element).
 *
 * Rows a binding or context reads once per instance (`<id>@<instance>`, C.2)
 * fold past five: a relation's violations per relation, its unknowns per (relation,
 * cause, else reason), an instance's values/freedoms per feature. v9 has no
 * such rows, so its Solve view is byte-identical.
 */
function analysisDiagnostics(model: Model, report: AnalysisReport): Diagnostic[] {
  const header: Diagnostic = {
    id: 'solve#0',
    ruleId: 'solve',
    severity: report.converged ? 'info' : 'warning',
    message: `Solve: ${report.converged ? 'converged' : 'did not converge'} in ${
      report.iterations
    } iteration(s), residual ${report.residual.toExponential(2)}; ${
      report.values.length
    } value(s), ${report.measures.length} measure(s).`,
  };
  const measures: Diagnostic[] = report.measures.map((mo, i) => ({
    id: `solve#moe#${i}`,
    ruleId: 'solve',
    severity: 'info',
    message: `MoE: ${mo.name || mo.id} = ${mo.value ?? '(unknown)'}${
      mo.unit ? ` [${mo.unit}]` : ''
    }${mo.dimension ? ` {${mo.dimension}}` : ''}${rootNote(mo.severalRoots)}`,
    elementId: mo.id,
  }));
  // An unjudged relation is not a satisfied one: saying "all satisfied" beside
  // an `unjudged` row below would be the same silent-drop failure in words.
  const unjudged = report.unknowns?.length ?? 0;
  const unjudgedNote = unjudged > 0 ? ` ${unjudged} constraint(s) unjudged.` : '';
  // One that is false and not asked for is none: `check` says why.
  const violated = report.violations.filter((v) => v.answer !== 'undecided');
  const feasibility: Diagnostic = {
    id: 'solve#feasible',
    ruleId: 'solve',
    severity: report.feasible ? 'info' : 'warning',
    message: report.feasible
      ? `Feasibility: no violated inequality constraint.${unjudgedNote}`
      : `Feasibility: ${violated.length} violated constraint(s).${unjudgedNote}`,
  };
  const violations = solveViolations(model, violated);
  const unknowns = solveUnknowns(model, report.unknowns ?? []);
  const values = solveValues(model, report.values);
  const free = solveFree(model, report.free ?? []);
  const rows = [header, feasibility, ...violations, ...unknowns, ...values, ...free, ...measures];
  if (
    report.values.length === 0 &&
    report.measures.length === 0 &&
    report.violations.length === 0 &&
    report.free.length === 0 &&
    (report.unknowns?.length ?? 0) === 0
  ) {
    header.message = 'Solve: no parametric constraints or measures to evaluate.';
  }
  return rows.map((r): Diagnostic => ({ ...r, producer: 'solve' }));
}

/** Filename + MIME for an export format. */
function exportTarget(fmt: ModelFormat, projectName: string): { filename: string; mime: string } {
  switch (fmt) {
    case 'sysml':
      return { filename: `${projectName}.sysml`, mime: MIME_BY_EXTENSION['.sysml'] };
    case 'api-json':
      return { filename: `${projectName}.api.json`, mime: MIME_BY_EXTENSION['.json'] };
    case 'model-json':
    default:
      return { filename: `${projectName}.json`, mime: MIME_BY_EXTENSION['.json'] };
  }
}

/** Root-name → project name (ignores library roots; falls back to 'Untitled'). */
function deriveProjectName(model: Model): string {
  const firstUser = userRootIds(model)[0];
  const name = firstUser ? model.get(firstUser)?.declaredName : model.roots()[0]?.declaredName;
  return name ?? 'Untitled';
}

/* ─────────────────────────────── Collaboration helpers ──────────────────── */

/** Whimsical, human-readable random self name so peers are distinguishable. */
const SELF_ANIMALS = [
  'Otter', 'Falcon', 'Lynx', 'Heron', 'Maple', 'Cobalt', 'Willow', 'Ember',
  'Comet', 'Basil', 'Cedar', 'Onyx', 'Pika', 'Wren', 'Slate', 'Fern',
];
const SELF_COLORS = [
  '#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4',
  '#42d4f4', '#f032e6', '#469990', '#9a6324', '#800000',
];

/** A random per-session identity. Random by design — not asserted in unit tests. */
function randomSelf(): { name: string; color: string } {
  const rid = Math.random().toString(36).slice(2, 6);
  const name = `${SELF_ANIMALS[Math.floor(Math.random() * SELF_ANIMALS.length)]}-${rid}`;
  const color = SELF_COLORS[Math.floor(Math.random() * SELF_COLORS.length)];
  return { name, color };
}

/** The nearest element that holds both, or `null` for the top level of the model. */
function commonOwner(model: Model, a: ElementId, b: ElementId): ElementId | null {
  const above = new Set(model.ancestors(b).map((e) => e.id));
  return model.ancestors(a).find((e) => above.has(e.id))?.id ?? null;
}

/**
 * `include u2;` in the use case a line is drawn from, as the parser makes it: by the name where that reaches the use case, and
 * by a reference to it (`include Q::u2;`) where it does not. One of a definition is typed by it (`include use case : D;`).
 */
function includeOf(model: Model, sourceId: ElementId, targetId: ElementId): ElementId {
  const target = model.require(targetId);
  const attrs = { actionKind: 'include' };
  const make = (): ElementId => {
    const byName = !isDefinition(target.eClass) && target.declaredName !== undefined && resolveFullName(model, quoteName(target.declaredName), sourceId)?.id === targetId;
    if (byName) return model.create('IncludeUseCaseUsage', { ownerId: sourceId, declaredName: target.declaredName, attrs: { ...attrs, byName: true } }).id;
    const include = model.create('IncludeUseCaseUsage', { ownerId: sourceId, attrs }).id;
    model.create(isDefinition(target.eClass) ? 'FeatureTyping' : 'ReferenceSubsetting', { ownerId: include, source: [include], target: [targetId] });
    return include;
  };
  return model.transaction(make);
}

/** Relationships the parser makes their source own (see `connect`). */
const OWNED_BY_SOURCE = new Set([
  'FeatureTyping',
  'Specialization',
  'Subclassification',
  'Subsetting',
  'Redefinition',
  'ReferenceSubsetting',
]);

/** Counts rebuilds, so only the latest started one publishes its layout. */
let diagramGeneration = 0;

/** Hand-placed boxes: per diagram ({@link diagramKey}), node id → position. */
export type DiagramPins = Record<string, Record<string, { x: number; y: number }>>;

/** One diagram's identity for hand-placed boxes: its view and its scope root. */
function diagramKey(view: ViewKind, rootId: ElementId | null): string {
  return `${view}|${rootId ?? ''}`;
}

/**
 * Put hand-moved boxes back after a fresh layout. Only boxes still in the
 * diagram are moved; the edges touching them stop following their laid-out
 * route (it no longer fits) and float between the boxes instead.
 */
function applyPins(
  graph: DiagramGraph,
  pins: Record<string, { x: number; y: number }> | undefined,
): DiagramGraph {
  if (!pins) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => (pins[n.id] ? { ...n, position: { ...pins[n.id]! } } : n)),
  };
}

/**
 * Each user element by its qualified name, where that name is its alone (an
 * unnamed element shares its `«kind»` with its unnamed siblings): what finds a
 * hand-placed box's element again in a model rebuilt from text.
 */
function userElementsByName(model: Model): Map<string, ElementId> {
  const byName = new Map<string, ElementId>();
  const shared = new Set<string>();
  for (const el of model.all()) {
    if (!isUserEl(el)) continue;
    const name = model.qualifiedName(el.id);
    if (byName.has(name)) shared.add(name);
    else byName.set(name, el.id);
  }
  for (const name of shared) byName.delete(name);
  return byName;
}

/**
 * The ids a model rebuilt from text can keep: each user element of `parsed`
 * that `live` has under the same qualified name — where that name is its
 * alone in both ({@link userElementsByName}) — and of the same kind, mapped
 * from its id in the parse to its id in the live model.
 */
function carriedIds(live: Model, parsed: Model): Map<ElementId, ElementId> {
  const before = userElementsByName(live);
  const carried = new Map<ElementId, ElementId>();
  for (const [name, id] of userElementsByName(parsed)) {
    const was = before.get(name);
    if (was !== undefined && live.get(was)?.eClass === parsed.get(id)?.eClass) carried.set(id, was);
  }
  return carried;
}

/**
 * A parse with the ids `carried` maps put in place of its own: the model data
 * to reset to — every id is a whole string there, as an element's own or as a
 * reference to it — and the parse result whose ranges and deferred warnings
 * name the same ids, so the library merge's retraction still finds them.
 */
function withCarriedIds(
  parsed: ParseResult,
  carried: ReadonlyMap<ElementId, ElementId>,
): { result: ParseResult; data: SerializedModel } {
  const to = (id: ElementId): ElementId => carried.get(id) ?? id;
  const swap = (value: unknown): unknown =>
    typeof value === 'string'
      ? to(value)
      : Array.isArray(value)
        ? value.map(swap)
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, swap(inner)]))
          : value;
  const data = swap(parsed.model.toJSON()) as SerializedModel;
  const result: ParseResult = {
    ...parsed,
    ranges: new Map([...parsed.ranges].map(([id, range]) => [to(id), range])),
    deferredSpecializationWarnings: parsed.deferredSpecializationWarnings.map((w) => ({
      ...w,
      elementId: to(w.elementId),
    })),
  };
  return { result, data };
}

/**
 * Hand-placed boxes carried over to a model rebuilt from text, where every
 * element came back under a new id: each box — and the scope root of each
 * diagram that has some — goes to the element of the same qualified name
 * ({@link userElementsByName}, before and after). A box whose element is gone,
 * renamed or moved to another owner, or whose name is not its alone, is
 * dropped, and lays out afresh.
 */
function carryPins(
  pins: DiagramPins,
  before: ReadonlyMap<string, ElementId>,
  after: ReadonlyMap<string, ElementId>,
): DiagramPins {
  const newId = new Map<ElementId, ElementId>();
  for (const [name, id] of before) {
    const now = after.get(name);
    if (now !== undefined) newId.set(id, now);
  }
  const carried: DiagramPins = {};
  for (const [key, boxes] of Object.entries(pins)) {
    // A diagramKey: the view, and the scope root ('' for the whole model).
    const bar = key.indexOf('|');
    const root = key.slice(bar + 1);
    const rootNow = root === '' ? '' : newId.get(root);
    if (rootNow === undefined) continue;
    const kept: Record<string, { x: number; y: number }> = {};
    for (const [id, p] of Object.entries(boxes)) {
      const now = newId.get(id);
      if (now !== undefined) kept[now] = p;
    }
    if (Object.keys(kept).length > 0) carried[`${key.slice(0, bar)}|${rootNow}`] = kept;
  }
  return carried;
}

/**
 * A model snapshot with hand-placed boxes beside it, in its `meta`: how Save
 * keeps them with the project in this browser's store, and how the Undo step
 * of a command that replaces them (New, Open, Import, an apply of text) keeps
 * the ones it replaced. Never the model's text — the `.sysml` file, the Text
 * view and a Google Drive file are the model alone.
 */
function withPins(data: SerializedModel, pins?: DiagramPins, projectName?: string): SerializedModel {
  return {
    ...data,
    meta: {
      ...data.meta,
      ...(pins === undefined ? {} : { diagramPins: pins }),
      ...(projectName === undefined ? {} : { projectName }),
    },
  };
}

/**
 * The project name an Undo step carries, or undefined: only the steps that
 * replace the model along with the boxes (New, Open, Import, an apply of text),
 * and a switch of branch (which re-derives the name), hold it — the project's
 * name before the step, and for its Redo the name after — so an Undo or Redo of
 * any other step leaves the name be.
 */
function projectNameOf(data: SerializedModel): string | undefined {
  const raw = data.meta?.projectName;
  return typeof raw === 'string' ? raw : undefined;
}

/**
 * The hand-placed boxes a snapshot carries, or undefined when it carries none:
 * a project saved before they were kept, or an Undo step that left them be.
 * The store holds whatever a build of this app wrote, so only well-formed
 * positions are taken and the rest is skipped.
 */
function pinsOf(data: SerializedModel): DiagramPins | undefined {
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  const raw = data.meta?.diagramPins;
  if (raw === undefined) return undefined;
  const pins: DiagramPins = {};
  if (!isRecord(raw)) return pins;
  for (const [key, boxes] of Object.entries(raw)) {
    if (!isRecord(boxes)) continue;
    const kept: Record<string, { x: number; y: number }> = {};
    for (const [id, p] of Object.entries(boxes)) {
      if (!isRecord(p) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      kept[id] = { x: p.x as number, y: p.y as number };
    }
    if (Object.keys(kept).length > 0) pins[key] = kept;
  }
  return pins;
}

/**
 * What the tree view shows open: the Explorer's expanded elements, plus every
 * ancestor of the selection, so a selected element is always in the tree.
 */
function treeExpansion(
  model: Model,
  s: { expandedIds: ReadonlySet<ElementId>; selectionIds: ElementId[]; selectionId: ElementId | null },
): Set<ElementId> {
  const open = new Set<ElementId>(s.expandedIds);
  const selected = new Set<ElementId>(s.selectionIds);
  if (s.selectionId) selected.add(s.selectionId);
  for (const id of selected) {
    for (let cur = model.get(id)?.ownerId ?? null; cur; cur = model.get(cur)?.ownerId ?? null) open.add(cur);
  }
  return open;
}

/** The relay an address leads to, as `wss://host`: what it is, not what a long address looks like. `null` where it is none. */
export function relayOf(url: string): string | null {
  try {
    const u = new URL(url);
    return (u.protocol === 'ws:' || u.protocol === 'wss:') && u.host !== '' ? `${u.protocol}//${u.host}` : null;
  } catch {
    return null;
  }
}

/** A room's name without the secret that may follow it (`my-room?token=…`). */
export const roomName = (room: string): string => room.split('?')[0]!;

/** Read the default collab URL (`collabUrl=`) and the room a link asks to join (`room=`) from the page URL. */
function collabDefaultsFromUrl(): { url: string; room: string | null } {
  let url = 'ws://localhost:1234';
  let room: string | null = null;
  try {
    if (typeof window !== 'undefined' && typeof window.location !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      url = params.get('collabUrl') || url;
      room = params.get('room');
    }
  } catch {
    /* non-browser / opaque location — keep defaults */
  }
  return { url, room };
}

/** Live transport handles kept OUTSIDE React state (never serialized / snapshotted). */
interface CollabRuntime {
  doc: Y.Doc;
  /** Null until the page knows what the room holds: the model on screen is not the room's before. */
  binding: ModelDocBinding | null;
  conn: CollabConnection;
  onAwareness: () => void;
  onStatus: (e: { status: string }) => void;
  /** Unsubscribe the model listener that refreshes panels on remote CRDT applies, and the watch over the relay. */
  unsubscribe: Array<() => void>;
}
let collabRuntime: CollabRuntime | null = null;

/** How long a page that joins a room waits for the relay before it opens this browser's own copy of the room. */
const RELAY_FIRST_ANSWER_MS = 3_000;

/** Whether `model` has every element of `before` as it was there, in the same order. What it has beside them does not count. */
function holdsAllOf(model: Model, before: SerializedModel): boolean {
  const plain = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(plain);
    if (v === null || typeof v !== 'object') return v ?? null;
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x != null).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)]));
  };
  const words = (el: ElementRecord): string =>
    JSON.stringify([el.eClass, el.declaredName ?? '', el.declaredShortName ?? '', el.ownerId, plain(el.attrs), el.source ?? [], el.target ?? []]);
  const place = new Map(model.toJSONWhere(isUserEl).elements.map((el, i) => [el.id, i]));
  const last = new Map<ElementId | null, number>();
  return before.elements.every((el) => {
    const now = model.get(el.id);
    if (now === undefined || words(now) !== words(el)) return false;
    const at = place.get(el.id) ?? -1;
    const inOrder = at > (last.get(el.ownerId) ?? -1);
    last.set(el.ownerId, at);
    return inOrder;
  });
}

/** The model on screen is a room's: other people change it, and get what is changed here. */
function modelIsRooms(): boolean {
  return collabRuntime !== null && collabRuntime.binding !== null;
}

/* ─────────────────────────────── Store factory ──────────────────────────── */

const initialModel = buildSampleModel();
// The app boots with ONLY the user sample so first paint is fast. The full
// standard library (potentially tens of thousands of elements) is merged into
// this same model ASYNCHRONOUSLY right after the store is created — see
// loadStandardLibraryAsync + the `void loadStandardLibraryAsync()` kickoff at
// the bottom of this module — which then binds the sample's textual type
// references (e.g. `mass : Real`) and refreshes the UI. The library shares this
// model instance so the api/server below observe a single source of truth.
const initialApi = new ModelApi(initialModel);
const initialServer = new SysmlApiServer(initialModel);
/** The sample's text: the Text view's first contents, and the text the session starts saved at. */
const initialText = textView(initialModel, '');

// Coalesce the per-mutation RECOMPUTE — validation (91 rules), textual
// re-serialization, and the ELK diagram rebuild — into a single pass after a
// burst of edits settles, instead of running all three synchronously on every
// edit (findings C4, C5, L6 — the dominant large-model cost). `rev` is bumped
// immediately (see afterMutation) so model-backed panels (Explorer/Properties)
// stay responsive; the heavier derived state lands one debounce later. The
// explicit `rebuildDiagram()`/`regenerateText()` actions stay immediate, so
// nothing that awaits them is affected.
const RECOMPUTE_DEBOUNCE_MS = 80;
// Hard cap on how long a sustained burst (e.g. continuous remote CRDT applies)
// may postpone the recompute — without it a peer typing faster than the debounce
// would starve this client's diagnostics/text/diagram indefinitely (Fable #1).
const RECOMPUTE_MAX_WAIT_MS = 250;
let recomputeTimer: ReturnType<typeof setTimeout> | null = null;
let recomputeDeadline = 0;
/**
 * A recompute under way, in steps (see {@link recomputeSteps}): one task on a
 * small model, but on a large one the steps run in separate tasks, so that no
 * one task holds the page for the whole of it. Until it finishes the edit's
 * recompute is still pending, as while it waits out its quiet period.
 */
let recomputeJob: Generator<void | 'cut', 'done' | 'stale'> | null = null;
let recomputeSliceTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * How long one task of a recompute may run before it lets the page draw: the
 * browser reports a task over 50 ms as long. A step that is itself longer (the
 * text) still runs whole.
 */
const RECOMPUTE_SLICE_MS = 40;
/**
 * Where a step that cannot be divided is next (the text, the results), a task
 * that has run this long ends first, so that step has a task of its own and
 * the task is not up to {@link RECOMPUTE_SLICE_MS} plus that step. A small
 * model's recompute, which has run less, stays one task.
 */
const RECOMPUTE_CUT_MS = 10;
/**
 * How long the last recompute took. On a large model a recompute is itself a
 * few hundred milliseconds (validation, serialization and the diagram build of
 * a 3,700-element model: ~175 ms), so running one every 250 ms of typing left
 * the keyboard waiting between keystrokes. The waits above are therefore
 * floors: the quiet period grows to 1.5×, and the cap to 4×, the last
 * recompute's own duration.
 */
let lastRecomputeMs = 0;
/** The time the recompute under way has kept the page so far, over its tasks. */
let busyMs = 0;
// While a store command that OWNS its derived state (sets diagnostics/text
// synchronously) is mutating the model, suppress the collab model-subscribe
// listener's auto-scheduled recompute — otherwise that listener, which fires
// synchronously from `model.reset`/`resetPreserving`, would re-arm a recompute
// AFTER the command's `cancelRecompute()` and later clobber the command's richer
// diagnostics/text (Fable D2). The listener still bumps `rev` for panel refresh.
let autoRecomputeSuppressed = false;
// Whether any recompute coalesced into the current window must overwrite the
// text buffer even if it is dirty (a local model mutation discards unapplied
// text edits — the historical `afterMutation` behavior, which a field's change
// that leaves typed text standing opts out of); remote CRDT applies
// pass `false` so they never clobber the user's in-progress text edits.
let recomputePendingForce = false;

/**
 * Validate, Check or Solve under way ({@link AnalysisKind}): asked for, and its
 * rows not in Problems yet. One at a time, as each replaces the rows of the
 * last. `steps` is null until it begins, and again while an edit's recompute is
 * to end first.
 */
interface Analysis {
  readonly kind: AnalysisKind;
  readonly model: Model;
  modelRev: number;
  steps: Generator<void | 'cut', Diagnostic[]> | null;
  /** How often it has given way to an edit so far ({@link GIVES_WAY}). */
  gaveWay: number;
}
/**
 * How often a command, or a palette check's read of the load, gives way to
 * edits: it waits for a recompute, or begins again as the model has changed.
 * After that it goes to its end in one task, which no edit can come into, with
 * the recompute still owed first: edits that come faster than it ends (typing,
 * a peer's, a script's) would otherwise keep it from ever ending. As the
 * recompute's own cap, that holds the page once, for all of that work.
 */
const GIVES_WAY = 4;
let analysis: Analysis | null = null;

/** Whether a task that has run `spent` ms ends at this step, for the page to draw. */
function taskEnds(step: void | 'cut', spent: number): boolean {
  return spent >= RECOMPUTE_SLICE_MS || (step === 'cut' && spent >= RECOMPUTE_CUT_MS);
}

/** What waits for the page to have no recompute pending ({@link whenLoadReadable}): each is called once, in a task of its own. */
let afterRecompute: Array<() => void> = [];

/** No recompute is pending any more, however it ended: what waited for that goes on, each in the next tasks. */
function recomputeOver(): void {
  const waiting = afterRecompute;
  afterRecompute = [];
  for (const go of waiting) setTimeout(go, 0);
}

/**
 * True while an edit's recompute is still waiting out its quiet period, or
 * under way: the diagram, Problems and the Text tab do not show that edit yet.
 */
export function recomputePending(): boolean {
  return recomputeTimer !== null || recomputeJob !== null;
}

/**
 * True while the waiting recompute is one a local model edit forced: when it
 * runs it replaces the text buffer, whatever was typed there and not applied.
 */
export function forcedRecomputePending(): boolean {
  return recomputePending() && recomputePendingForce;
}

/** The body of {@link flushRecompute}; the store factory, whose closure runs recomputes, installs it. */
let flushRecomputeImpl: () => void = () => {};

/** Start the waiting recompute now, in tasks (the store factory installs it); nothing when none waits, or one is under way. */
let hastenRecompute: () => void = () => {};

/**
 * The text just applied, or the library just merged, is binding its references (`resolveTypeReferences`,
 * `resolveConnectorFeatureChains`): those updates are no edit of a person's, and the raw-call settle leaves them alone.
 */
let bindingReferences = 0;
function whileBindingReferences(run: () => void): void {
  bindingReferences++;
  try {
    run();
  } finally {
    bindingReferences--;
  }
}

/** Start settling the edits made to `model` (the store factory installs it): the model on screen, whichever it is now. */
let watchModelImpl: (model: Model) => void = () => {};

/**
 * The save in this browser still being stored, if one is: resolves with
 * whether the browser kept it, once `savedText` says so. A command that would
 * replace the model waits for it (`driveGuard`): saved as of its click, it
 * may yet be refused.
 */
let browserSaving: Promise<boolean> | null = null;

/**
 * The `savedText` of each save in this browser still being stored, which a
 * refusal takes back — unless another save, or a command that replaced the
 * model, has set it since. The library merge's refresh lays the saved text
 * out afresh (a Save that applied typed text starts that merge) and moves
 * these along: the same save, in the app's layout.
 */
const savesBeingStored = new Set<{ saved: string | null }>();

/**
 * How many edits the SDK on `window.sysml` has made to the model on screen.
 * Such an edit pushes no Undo step and regenerates the text, so neither tells
 * of it: a Drive open compares this instead, and does not replace an edit made
 * while the file downloaded (`driveOpen`).
 */
let sdkEditCount = 0;

/**
 * The project this page works on, as this browser holds it: the name it was opened or saved under here, and the stamp of
 * that copy; nulls for one this page has not stored. Save overwrites that copy alone ({@link AppState.saveProject}). One
 * object for as long as the project is the same: New, Open, Import, a link and a file begin another ({@link workOn}), and
 * the Undo of one of them brings the object back with the model, as its later saves left it.
 */
interface ProjectInHand {
  name: string | null;
  stamp: string | null;
  /** The stamps of this page's own saves of it the browser has not answered yet. */
  storing?: string[];
  /** It is a room's model now, and that is without something the project on screen had before joining. */
  outsideRoom?: boolean;
}
let inHand: ProjectInHand = { name: null, stamp: null };
/** The project an Undo or Redo snapshot is of. */
const inHandOfSnapshot = new WeakMap<object, ProjectInHand>();
/** How many changes came from a room this session, and how many had when an Undo or Redo snapshot was taken. */
let changesOfRoom = 0;
const roomChangesAtSnapshot = new WeakMap<object, number>();
/** The project a commit of this session is of, for the branch switch that loads it. */
const inHandOfCommit = new Map<string, ProjectInHand>();

/** The model on screen is of `project` now: a question about saving the one before is over. */
function workOn(project: ProjectInHand = { name: null, stamp: null }): void {
  if (project === inHand) return;
  inHand = project;
  if (useAppStore.getState().drive.prompt?.kind === 'save-over') {
    useAppStore.setState((s) => ({ drive: { ...s.drive, prompt: null } }));
  }
}

/** A mark no other save has: of the time and of chance (`crypto.randomUUID` is missing on a plain `http:` address). */
function newStamp(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/** Rows of a run, of Solve or of a refused import, which the next command replaces; the others are of the model. */
const COMMAND_ROWS: ReadonlySet<string> = new Set(['simulate', 'solve', 'fmi-import', 'parse']);

/**
 * The rows about the model a command that adds rows of its own leaves standing: what validation, or Check, found of the
 * model as it is. What is violated stays listed while it is true. The parse rows are not among them: the caller puts
 * those that stand first ({@link standingParseRows}).
 */
function modelRows(rows: readonly Diagnostic[]): Diagnostic[] {
  return rows.filter((d) => !COMMAND_ROWS.has(d.ruleId));
}

/**
 * Run the recompute an edit is still waiting on NOW, with the force flag that
 * debounce carried — and nothing at all when none is waiting. For a caller
 * that must read the derived text as of the last edit before acting on it, as
 * a Drive save does with the text it uploads.
 *
 * Only a PENDING recompute is fired, never a fresh one: a recompute rebuilds
 * the diagnostics from validation alone, which would erase the parse rows that
 * `refreshAfterLibraryLoad` keeps after a faulted apply. An edit since then
 * would have dropped them anyway (they no longer describe the model); with no
 * edit, they must stand.
 */
export function flushRecompute(): void {
  flushRecomputeImpl();
}

/* ────────────── evidence in the app: read-only, and paid for once ────────── */

/**
 * The empty report — what a model nothing was ever recorded about gets.
 *
 * `graph` is the empty string rather than a digest of nothing: a caller
 * comparing a record's digest against this must not accidentally MATCH, and
 * `''` is the one value no SHA-256 hex string can take.
 */
const NO_EVIDENCE_REPORT: EvidenceStatusReport = {
  graph: '',
  rows: [],
  answers: answerCounts('evidence-status', []),
  current: 0,
  stale: 0,
  unrecorded: 0,
  overstated: 0,
};

/**
 * The evidence status of the open model, computed at most once per revision.
 *
 * WHY IT IS MEMOISED, AND KEYED ON `(model, rev)`. `evidenceStatus` takes the
 * canonical digest of the whole user model — a SHA-256 over a sorted,
 * id-canonicalised serialization — and the Properties chip that wants it
 * re-renders on every keystroke. Hashing the model once per character is a cost
 * a reader pays for a sentence that cannot have changed: `rev` is the store's
 * own "the model moved" counter, so it is exactly the key under which the
 * answer is still valid.
 *
 * BUT `rev` ALONE IS NOT AN IDENTITY. It is a counter on one store, and a
 * second model asked at the same number is a different question: the store
 * starts at `rev: 0` and every panel harness in `test/unit` resets a freshly
 * parsed model at `rev: 0` too, so a memo keyed on the number alone hands the
 * second model the FIRST one's report — the app showing a verdict it did not
 * compute for the model on screen, which is the one thing this lane's gate
 * exists to prevent. The model reference is therefore part of the key.
 *
 * AND IT IS SKIPPED ENTIRELY when there is nothing to say. Two things make a
 * model worth hashing: an evidence carrier, or a `verdict` facet somebody wrote
 * by hand — which is the `unrecorded` row, and the one a cheap "are there
 * carriers?" test alone would miss.
 *
 * (The Requirements table's Evidence column does NOT come through here: it is
 * built by `buildRequirementsTable`, which asks `evidenceStatus` itself, once
 * per build, and that panel memoises the whole build on the same `[model, rev]`
 * key. Naming it here would be describing a caller this function does not have.)
 */
let evidenceMemo: { model: Model; rev: number; report: EvidenceStatusReport } | null = null;

export function evidenceStatusAt(model: Model, rev: number): EvidenceStatusReport {
  if (evidenceMemo && evidenceMemo.model === model && evidenceMemo.rev === rev) {
    return evidenceMemo.report;
  }
  let report = NO_EVIDENCE_REPORT;
  try {
    const worthAsking =
      evidenceHolders(model).length > 0 ||
      model.all().some((el) => claimedVerdictOf(model, el.id) !== undefined);
    if (worthAsking) report = evidenceStatus(model);
  } catch (err) {
    // A degraded model must not take the panel down with it: the chip then
    // reads `none`, which is what "this app cannot tell you" looks like.
    console.error('evidenceStatusAt failed', err);
    report = NO_EVIDENCE_REPORT;
  }
  evidenceMemo = { model, rev, report };
  return report;
}

/** The evidence row for one element, or `undefined` when it has none. */
export function evidenceRowAt(
  model: Model,
  rev: number,
  id: ElementId,
): EvidenceStatusRow | undefined {
  return evidenceStatusAt(model, rev).rows.find((r) => r.id === id);
}

/**
 * The sentence the app prints where a verdict would go, with the exact command.
 *
 * NO SOLVER IS IN THIS BUNDLE. z3 WASM needs `SharedArrayBuffer`, which needs
 * COOP/COEP headers GitHub Pages cannot set; the local dev and preview servers
 * send them and serve z3 (`vite.config.ts`), so there the palette's Checks run
 * the solver in the page, but keep no record: only the terminal writes one (plan
 * §6, non-goal 9). `crossOriginIsolated` is ASKED rather than assumed: where the
 * page is not isolated the headers are the reason and the reader can act on it;
 * where it is, the palette can run it. A hint that gave the wrong reason would
 * send somebody to fix a header that was already set.
 */
export function proveInTerminalHint(command: string): string {
  const isolated =
    typeof globalThis !== 'undefined' &&
    (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
  if (isolated) {
    return `The palette’s Checks can run the solver in this page where z3 loads; to keep the verdict as a record, run it in a terminal: ${command}`;
  }
  return `This page is not cross-origin isolated, so no in-browser engine could run here — run it in a terminal: ${command}`;
}

/* ───────── What Validate, Check and Solve list, in steps (see `startAnalysis`) ───────── */

/** The rows of {@link AppState.runConstraintCheck}. */
function* constraintCheckSteps(model: Model): Steps<Diagnostic[]> {
  const base = ((yield* safeValidateSteps(model, true)) ?? []).filter(
    (d) =>
      d.ruleId !== 'constraint-violation' &&
      d.ruleId !== 'target-by-specialisation' &&
      d.ruleId !== 'constraint-by-instance',
  );
  let report;
  try {
    report = yield* constraintReportSteps(model);
  } catch (err) {
    console.error('constraint check failed', err);
    report = { total: 0, satisfied: 0, violated: 0, unknown: 0, constraints: [] };
  }
  const constraintDiags: Diagnostic[] = [];
  for (const [i, c] of report.constraints.entries()) {
    yield;
    const open = c.result === 'unknown' ? unevaluatedConstraintFinding(model, c) : undefined;
    const rows: Diagnostic[] = [
      {
        id: `constraint-check#${i}`,
        ruleId: 'constraint-check',
        producer: 'check',
        severity: open?.severity ?? (c.result === 'violated' ? 'warning' : 'info'),
        ...(open ? { code: open.code } : {}),
        message:
          c.result === 'satisfied'
            ? // An equation that defines a valueless feature (CV-17) says what it
              // defines and the value it fixes; the bare expression would hide
              // the one number the user is looking for.
              c.message.startsWith('Constraint satisfied: defines')
              ? `${c.message} (${said(c)})`
              : `Constraint satisfied: ${said(c)}`
            : (open?.message ?? c.message),
        elementId: c.id,
      } satisfies Diagnostic,
    ];
    // Non-binding context rows (a target over a measure nothing specialises
    // in that context) stay one row each, worded as the validator words
    // them, re-anchored at the anchor rule so an implicit specialiser never
    // leaves a row with no source span to point at (H6a).
    // A selection constraint `sysprose variability` decides has its verdict per configuration in its own row.
    const instances = open?.decided ? [] : (c.instances ?? []);
    instances.forEach((inst, j) => {
      if (inst.via === true || inst.instance !== undefined || inst.generic === true || inst.unread !== undefined) return;
      rows.push({
        id: `constraint-check#${i}.${j}`,
        ruleId: 'constraint-check',
        producer: 'check',
        severity: inst.result === 'violated' ? 'warning' : 'info',
        message: inst.message,
        elementId: anchorFor(model, c, inst),
      });
    });
    // Rows read through a binding (`via`) and expanded group rows share the
    // rule's formatter, so the Check and the validator say the same thing.
    instanceRollup(model, c).forEach((r, k) => {
      rows.push({
        id: `constraint-check#${i}.r${k}`,
        ruleId: 'constraint-check',
        producer: 'check',
        severity: r.severity,
        message: r.message,
        elementId: r.elementId,
        ...(r.instances ? { instances: r.instances } : {}),
        ...(r.instance !== undefined ? { instance: r.instance } : {}),
        ...(r.relation !== undefined ? { relation: r.relation } : {}),
      });
    });
    constraintDiags.push(...rows);
  }
  return [...base, ...constraintDiags];
}

/** The rows of {@link AppState.solveParametric}. */
function* solveRowsSteps(model: Model): Steps<Diagnostic[]> {
  let report: AnalysisReport;
  try {
    report = yield* analysisReportSteps(model);
  } catch (err) {
    console.error('solve failed', err);
    return [{ id: 'solve#err', ruleId: 'solve', severity: 'error', message: 'Solve failed.' }];
  }
  yield;
  return analysisDiagnostics(model, report);
}

/** A toolbar command whose work grows with the model, so that it runs in tasks (`startAnalysis`). */
export type AnalysisKind = 'validate' | 'check' | 'solve';

const ANALYSES: Record<AnalysisKind, (model: Model) => Steps<Diagnostic[]>> = {
  *validate(model) {
    return (yield* safeValidateSteps(model, true)) ?? [];
  },
  check: constraintCheckSteps,
  solve: solveRowsSteps,
};

/** The rows of `kind`; before they are returned, a cut: showing them, which cannot be divided, is next. */
function* rowsSteps(kind: AnalysisKind, model: Model): Generator<void | 'cut', Diagnostic[]> {
  const rows = yield* ANALYSES[kind](model);
  yield 'cut';
  return rows;
}

export const useAppStore = create<AppState>((set, get) => {
  /**
   * THE ONE PLACE A USER EDIT IS SETTLED. A redefinition may target a feature the saved text cannot name: Save
   * writes `:>> M`, and the next load lands that on the most specific `M` its owner then inherits. Any edit that
   * changes what that name lands on (a retype, a typing drawn or deleted, a feature moved, renamed, added or
   * removed, a paste) leaves the page apart from the file it saves, and the page can then prove what the reloaded
   * file refutes. So every command that edits the model — it takes its undo snapshot with {@link pushUndo} and ends
   * in {@link afterMutation}, or is a call of the SDK, which ends in {@link afterSdkEdit} — has the model's changes
   * in between listened to here, and the end of the command moves the redefinitions they left where the saved text
   * puts them ({@link settleRedefinitions}), in the same undo step. No command names what it changes, so none can
   * forget it.
   *
   * A REMOVAL of a redefinition's target is also followed on the model itself, whoever removes from it: the explicit
   * redefinitions that stay are landed on the feature the name they are saved by finds now
   * ({@link followRedefinitionRemovals}), where `Model.remove`'s walk up the removed target's redefinitions would skip
   * a level. That holds for the SDK, a peer's edit and a direct call as for a command. A change that arrives with no
   * command open — a raw call on the model on screen (`window.sysml.model.update`) — is settled where it ends too, by
   * the same call ({@link settleRedefinitionsAfter}); not in a room, where a peer's edit arrives the same way and its
   * sender settles it. A REST commit settles its changes once they are in (`createCommit`, docs/USER-GUIDE.md).
   */
  let editEvents: ChangeEvent[] = [];
  let editOpen = false;
  /** A settle is under way: the moves it makes are no edit to settle. */
  let settling = false;
  let editWatch: { model: Model; unsubscribe: () => void; unplan: () => void } | null = null;

  /** Settle `events` (in the one undo step of the command that made them, or of no command). */
  function settleNow(model: Model, events: readonly ChangeEvent[]): void {
    if (events.length === 0) return;
    settling = true;
    try {
      withCommandMutation(() => settleRedefinitionsAfter(model, events));
    } finally {
      settling = false;
    }
  }

  /** Listen to `model` for the changes of the commands that edit it, and follow its removals. */
  function watchModel(model: Model): void {
    if (editWatch?.model === model) return;
    editWatch?.unsubscribe();
    editWatch?.unplan();
    editWatch = {
      model,
      unsubscribe: model.subscribe((events) => {
        // The model replaced whole is no longer the reading of the text before; the command that replaces it with
        // another such reading, or puts one back, says so after ({@link readWithFaults}).
        if (events.some((ev) => ev.type === 'reset')) faultyReading = null;
        if (settling) return;
        if (!editOpen) {
          // An edit that is no command: a raw call on the model on screen (`window.sysml.model.update`), a script that
          // changes it directly. Settled where it ends. Not in a room: a peer's edit arrives here too, and its sender
          // settles it (the settle's moves come as edits, docs/USER-GUIDE.md). Nor the binding of references an open or a
          // library merge does ({@link whileBindingReferences}).
          if (modelIsRooms() || bindingReferences > 0) return;
          settleNow(
            model,
            events.filter((ev) => ev.type !== 'reset' && ev.type !== 'order' && ev.element?.attrs.isLibrary !== true),
          );
          return;
        }
        for (const ev of events) {
          // The model replaced whole is the text or the snapshot it was made from: nothing it holds is to settle.
          if (ev.type === 'reset') endEdit();
          else if (ev.type !== 'order' && ev.element?.attrs.isLibrary !== true) editEvents.push(ev);
        }
      }),
      unplan: followRedefinitionRemovals(model),
    };
  }

  watchModelImpl = watchModel;

  /** Make a rename, a move or a deletion with the names in the model's texts following it ({@link followNames}), and say of which none could. */
  function following(model: Model, change: () => void, renamed?: { id: ElementId; to: (string | undefined)[] }): void {
    let otherwise: NameReadOtherwise[] = [];
    withCommandMutation(() => (otherwise = followNames(model, change, renamed, () => {
      model.adoptSerialOrder();
      settleEdit(model);
    })));
    const taken = renamed === undefined || !model.has(renamed.id) ? undefined : nameTaken(model, renamed.id, renamed.to);
    const notes = [...(taken === undefined ? [] : [taken]), ...(otherwise.length > 0 ? [namesReadOtherwise(model, otherwise)] : [])];
    if (notes.length > 0) sayLibraryNote(notes.join(' '));
  }

  /** Start listening to `model` for the changes of the command that is beginning. */
  function beginEdit(model: Model): void {
    watchModel(model);
    editEvents = [];
    editOpen = true;
  }

  /** Stop listening: the command is over, or the model was replaced whole. */
  function endEdit(): void {
    editOpen = false;
    editEvents = [];
  }

  /** End the command's listening, and settle what its changes left (one undo step with them). */
  function settleEdit(model: Model): void {
    if (!editOpen) return;
    const events = editEvents;
    endEdit();
    settleNow(model, events);
  }

  /**
   * Snapshot the current model onto the undo stack and clear redo. A command
   * that replaces the hand-placed boxes along with the model (New, Open,
   * Import, an apply of text) passes `pins`: its Undo then puts back the boxes
   * of the model it brings back. Moving a box is no step of its own, so no
   * other Undo touches them. A command that sets the project name from the model
   * it brings (a switch of branch) passes `name`: its Undo gives the name back.
   */
  function pushUndo(opts: { pins?: boolean; name?: boolean } = {}): void {
    const { model, undoStack } = get();
    beginEdit(model);
    // Snapshot only the USER model — the ~38.8 k-element standard library is
    // immutable and shared, so cloning it on every edit (up to UNDO_LIMIT deep
    // copies) was the dominant undo cost (finding C6). Restores re-attach the
    // live library via Model.resetPreserving.
    const user = model.toJSONWhere(isUserEl);
    const snap =
      opts.pins || opts.name
        ? withPins(user, opts.pins ? get().diagramPins : undefined, get().projectName)
        : user;
    keepReadingOf(snap, model);
    inHandOfSnapshot.set(snap, inHand);
    roomChangesAtSnapshot.set(snap, changesOfRoom);
    const next = [...undoStack, snap];
    if (next.length > UNDO_LIMIT) next.splice(0, next.length - UNDO_LIMIT);
    set({ undoStack: next, redoStack: [] });
  }

  /**
   * The coalesced recompute body (C4/C5/L6), in steps: refresh diagnostics,
   * re-serialize the textual view (keeps the bidirectional text sync; §5), and
   * rebuild the diagram. The text buffer is overwritten when a local model edit
   * forced the recompute ({@link recomputePendingForce}), and otherwise only
   * when it is not dirty; remote CRDT applies are not forcing, so they never
   * clobber unapplied text edits. A step yields where the recompute may let the
   * page draw ({@link advanceRecompute}); it returns 'stale', having changed
   * nothing, when the model changed meanwhile, and then the recompute is made
   * again. Its results are set in the one step at its end, which decides again
   * whether to replace the text buffer: text typed meanwhile is left alone.
   */
  function* recomputeSteps(): Generator<void | 'cut', 'done' | 'stale'> {
    const { model } = get();
    const rev = model.rev;
    const diagnostics = yield* safeValidateSteps(model, true);
    if (diagnostics === null) return 'stale';
    yield 'cut'; // the text cannot be divided
    const writesText = (): boolean => recomputePendingForce || !get().textDirty;
    const written = writesText() ? textView(model, get().textBuffer) : null;
    yield 'cut'; // nor can the results
    if (get().model !== model || model.rev !== rev) return 'stale';
    const patch: Partial<AppState> = { diagnostics };
    if (writesText()) Object.assign(patch, written ?? textView(model, get().textBuffer));
    recomputeJob = null;
    recomputePendingForce = false;
    set(patch);
    void get().rebuildDiagram();
    return 'done';
  }

  /**
   * Run `job`, which is {@link recomputeJob}, for one task: until it finishes,
   * or until {@link RECOMPUTE_SLICE_MS} have gone and the page should draw
   * (`sliced`), when the rest is left to a timer. A stale step starts the
   * recompute again. `lastRecomputeMs` is the time it kept the page, over all
   * its tasks.
   */
  function advanceRecompute(job: Generator<void | 'cut', 'done' | 'stale'>, sliced: boolean): void {
    let current = job;
    const started = performance.now();
    try {
      for (;;) {
        const step = current.next();
        if (step.done && step.value === 'done') break;
        if (step.done) recomputeJob = current = recomputeSteps();
        const spent = performance.now() - started;
        if (sliced && taskEnds(step.done ? undefined : step.value, spent)) {
          const later = current;
          recomputeSliceTimer = setTimeout(() => {
            recomputeSliceTimer = null;
            if (recomputeJob === later) advanceRecompute(later, true);
          }, 0);
          break;
        }
      }
    } catch (err) {
      recomputeJob = null;
      recomputePendingForce = false;
      stopAnalysis(); // one that waits for this recompute would be over an edit the page does not show
      recomputeOver();
      throw err;
    } finally {
      busyMs += performance.now() - started;
    }
    if (recomputeJob !== null) return;
    lastRecomputeMs = busyMs;
    recomputeOver();
  }

  /** Start a recompute: the timer's, or a flush's. */
  function startRecompute(sliced: boolean): void {
    busyMs = 0;
    recomputeJob = recomputeSteps();
    advanceRecompute(recomputeJob, sliced);
  }

  /**
   * Debounce a recompute; `forceText` sticks for the whole coalescing window.
   * The per-burst delay is capped at RECOMPUTE_MAX_WAIT_MS so a long stream of
   * closely-spaced calls can't postpone the recompute forever (Fable #1). An
   * edit while a recompute is under way ends it: it is of a model that is gone.
   * It keeps its burst's deadline, and a recompute that reaches the deadline
   * runs in one task, which an edit cannot end: the cap holds on a model whose
   * recompute spans several tasks, as on one whose recompute is one.
   */
  function scheduleRecompute(forceText: boolean): void {
    recomputePendingForce = recomputePendingForce || forceText;
    const superseded = recomputeJob !== null;
    stopRecomputeJob();
    const now = Date.now();
    const quiet = Math.max(RECOMPUTE_DEBOUNCE_MS, 1.5 * lastRecomputeMs);
    const cap = Math.max(RECOMPUTE_MAX_WAIT_MS, 4 * lastRecomputeMs);
    if (recomputeTimer !== null) clearTimeout(recomputeTimer);
    else if (!superseded) recomputeDeadline = now + cap;
    const wait = Math.max(0, Math.min(quiet, recomputeDeadline - now));
    recomputeTimer = setTimeout(() => {
      recomputeTimer = null;
      startRecompute(Date.now() + 2 < recomputeDeadline); // 2 ms: a timer may fire a little early
    }, wait);
  }

  /** End the recompute under way, if one is: it changed nothing, as it sets its results in one step at its end. */
  function stopRecomputeJob(): void {
    recomputeJob = null;
    if (recomputeSliceTimer !== null) {
      clearTimeout(recomputeSliceTimer);
      recomputeSliceTimer = null;
    }
  }

  /**
   * Cancel any pending coalesced recompute. Called by actions that set the
   * derived state (diagnostics / text buffer) SYNCHRONOUSLY and with richer
   * content than the recompute would (parse or analysis diagnostics, applied
   * text) — otherwise a recompute scheduled by an immediately-preceding edit
   * would fire ~80 ms later and silently overwrite that richer state (Fable #2).
   */
  function cancelRecompute(): void {
    if (recomputeTimer !== null) {
      clearTimeout(recomputeTimer);
      recomputeTimer = null;
    }
    stopRecomputeJob();
    recomputePendingForce = false;
    stopAnalysis();
    recomputeOver();
  }

  /**
   * Validate, Check or Solve, clicked. Two things come first and then its own
   * steps, in tasks of {@link RECOMPUTE_SLICE_MS} as the recompute's: on a
   * small model all of it is over in the click's own task.
   *
   * An edit's recompute still waiting runs now, not never: these commands set
   * their own rows, which it would overwrite later, but it also brings the Text
   * view up to the edit — and with it what reads unsaved (`browserDirty`,
   * `driveDirty`). Dropped, an edit a script made just before
   * (`sysml.create(…)`, then Validate) never reached the text.
   *
   * What it finds is of the model at one revision. Changed meanwhile — an edit,
   * a peer's, the library merged — the model is read again from the start, once
   * the edit's recompute is over, and after {@link GIVES_WAY} such turns to its
   * end in one task; a command that replaces the model or sets
   * rows of its own ends it ({@link cancelRecompute}). A second click on the
   * same command while it is under way changes nothing, and another command
   * takes its place. `analysisRunning` says it is under way, from the end of the
   * click's task until its rows are set, or it threw.
   */
  function startAnalysis(kind: AnalysisKind): void {
    const { model } = get();
    if (analysis?.kind === kind && analysis.model === model) return;
    stopAnalysis();
    const started = performance.now();
    const job: Analysis = { kind, model, modelRev: model.rev, steps: null, gaveWay: 0 };
    analysis = job;
    hastenRecompute();
    advanceAnalysis(job, started);
  }

  /** Run `job` for one task, begun at `started`: until it ends, or has to wait, or the page should draw. */
  function advanceAnalysis(job: Analysis, started: number): void {
    const { model } = job;
    try {
      while (analysis === job) {
        if (get().model !== model) return stopAnalysis();
        if (recomputePending()) {
          job.steps = null;
          if (job.gaveWay < GIVES_WAY) {
            job.gaveWay++;
            afterRecompute.push(() => advanceAnalysis(job, performance.now()));
            break;
          }
          flushRecompute();
          continue;
        }
        if (job.steps === null || model.rev !== job.modelRev) {
          if (job.steps !== null) job.gaveWay++;
          job.modelRev = model.rev;
          job.steps = rowsSteps(job.kind, model);
        }
        const step = job.steps.next();
        if (step.done) {
          analysis = null;
          // Solve says what its own relations came to; what else is violated stays beside it.
          const kept = job.kind === 'solve' ? modelRows(get().diagnostics) : [];
          set({ diagnostics: [...standingParseRows(model), ...step.value, ...kept], analysisRunning: null });
          return;
        }
        if (job.gaveWay < GIVES_WAY && taskEnds(step.value, performance.now() - started)) {
          setTimeout(() => advanceAnalysis(job, performance.now()), 0);
          break;
        }
      }
    } catch (err) {
      if (analysis === job) stopAnalysis();
      throw err;
    }
    if (analysis === job && get().analysisRunning !== job.kind) set({ analysisRunning: job.kind });
  }

  /** End the analysis under way, if one is: Problems keeps the rows it has. */
  function stopAnalysis(): void {
    analysis = null;
    if (get().analysisRunning !== null) set({ analysisRunning: null });
  }

  hastenRecompute = () => {
    if (recomputeTimer === null) return;
    clearTimeout(recomputeTimer);
    recomputeTimer = null;
    startRecompute(true);
  };

  flushRecomputeImpl = () => {
    if (recomputeTimer !== null) {
      clearTimeout(recomputeTimer);
      recomputeTimer = null;
      startRecompute(false);
    } else if (recomputeJob !== null) {
      // Under way: the rest of it now, in this task.
      if (recomputeSliceTimer !== null) clearTimeout(recomputeSliceTimer);
      recomputeSliceTimer = null;
      advanceRecompute(recomputeJob, false);
    }
  };

  /**
   * Run `mutate` (a model reset/mutation) with the collab subscribe listener's
   * auto-recompute suppressed, so an active collab session can't re-arm a
   * recompute mid-command and later clobber the command's own derived state
   * (Fable D2). Restores the flag even if `mutate` throws.
   */
  function withCommandMutation(mutate: () => void): void {
    const before = autoRecomputeSuppressed;
    autoRecomputeSuppressed = true;
    try {
      mutate();
    } finally {
      autoRecomputeSuppressed = before;
    }
  }

  /**
   * Re-run after any local model mutation: list the model in the order its
   * text gives it (`Model.adoptSerialOrder`: an element just added or moved
   * goes where Save writes it, as a terminal and every copy list it; nothing
   * to do after an edit that added or moved nothing), bump `rev` immediately so
   * model-backed panels refresh, then schedule the coalesced recompute
   * (diagnostics + text + diagram). The text buffer is force-refreshed — but
   * for `keepTyped`: a change that could not apply the text typed in the Text
   * view first leaves it standing ({@link typedTextFirst}). New and Open, which
   * asked before, refresh it.
   */
  function afterMutation(keepTyped = false): void {
    get().model.adoptSerialOrder();
    settleEdit(get().model);
    if (keepTyped) changesOverTyped++;
    set({ rev: get().rev + 1 });
    scheduleRecompute(!keepTyped);
  }

  /**
   * After an edit made through the SDK (`window.sysml`), which changes the
   * model directly, outside every store command: refresh what the store
   * derives from the model, as after an edit in the app — `rev` at once (the
   * Explorer, Properties), then the coalesced recompute (Problems, the
   * diagram, the Text view). The Text view shows the edit, and so the copy in
   * this browser and an attached Drive file read unsaved: both compare the
   * Text view's text.
   *
   * THE RULE FOR THE TEXT: an SDK edit never replaces text typed in the Text
   * view and not applied (`typed`, read before the edit — afterwards the model
   * is no longer the text it was applied from). That text stays, reading "not
   * yet applied", as it does when a collaborator edits the model; an edit in
   * the app is the user's own, and replaces it — but for a field's change,
   * which applies it first or leaves it ({@link typedTextFirst}). Applying the typed text — or
   * saving it, outside a room — then makes it the model in place of the SDK's
   * edit, and one Undo brings the edit back (the apply's own step). Any other
   * text — the model's, or the one a faulted apply kept — is regenerated: it
   * is no longer the model, and a Drive file opened with a syntax error must
   * read unsaved.
   *
   * In a collaboration room the model listener has bumped `rev` and scheduled
   * a recompute already — one that keeps a dirty buffer, as a peer's edit
   * must. This only makes that same recompute replace a buffer nobody typed:
   * one edit, one refresh.
   *
   * First, in a room or not, the model is listed in the order its text gives
   * it, as after an edit in the app ({@link afterMutation}): once per call, so
   * a script that adds many elements in one `commit(fn)` re-lists the model
   * once.
   */
  function afterSdkEdit(typed: boolean): void {
    get().model.adoptSerialOrder();
    settleEdit(get().model);
    if (autoRecomputeSuppressed) return;
    if (modelIsRooms()) {
      if (!typed) scheduleRecompute(true);
      return;
    }
    const { model } = get();
    set((s) =>
      s.selectionId == null && s.selectionIds.length === 0
        ? { rev: s.rev + 1 }
        : { rev: s.rev + 1, ...validSelection(s, model) },
    );
    scheduleRecompute(!typed);
  }

  /**
   * Before a change goes in — a Properties box, a rename, a Requirements table
   * cell, an element placed, drawn, moved, pasted or deleted — with text typed
   * in the Text view and not applied: that text is the user's too,
   * and the change must not replace it. It is applied first, as Apply text →
   * model does, when the elements the change names (`ids`) survive it: the
   * apply keeps the id of each element the text has under the same qualified
   * name and kind ({@link carriedIds}), the change then goes in over the
   * typed text — the model is the same object, and holds it — and the Text
   * view shows both. Two Undo steps: the change's, then the apply's. The
   * project's name stays, as a save's apply leaves it.
   *
   * Otherwise the typed text stays, reading "not yet applied", as over an
   * SDK edit or a peer's (`'kept'`): when it has a syntax error, in a
   * collaboration room, when an element named is not in it, or when the
   * model has changed since the typing began — applying it then would put it
   * over that change. A recompute an earlier edit in the app forced goes
   * first, as before a save (`applyTypedTextToSave`). Null when no typed text
   * stands.
   */
  function typedTextFirst(ids: ReadonlyArray<ElementId | null | undefined>): 'applied' | 'kept' | null {
    // Only over typed text: a box's keystrokes must not run each other's recompute.
    if (typedTextUnapplied() && forcedRecomputePending()) flushRecompute();
    if (!typedTextUnapplied()) return null;
    const { model, textBuffer, projectName, expandedIds } = get();
    const over = typedFrom !== null && typedFrom.model === model && typedFrom.modelRev === model.rev;
    if (!over || modelIsRooms()) return 'kept';
    const result = parseModel(textBuffer);
    if (result.diagnostics.some((d) => d.severity === 'error')) return 'kept';
    const carried = carriedIds(model, result.model);
    const survivors = new Set(carried.values());
    if (!ids.every((id) => id == null || survivors.has(id))) return 'kept';
    applyParsed(result, carried);
    set({ projectName, expandedIds: new Set([...expandedIds].filter((id) => model.has(id))) });
    return 'applied';
  }

  /**
   * The body of {@link AppState.applyText}: make `parsed`, the parse of the
   * Text view's text, the live model. Every element comes back under a new
   * id, but for those `carried` maps (the parse's id to the live model's).
   */
  function applyParsed(parsed: ParseResult, carried?: ReadonlyMap<ElementId, ElementId>): void {
    if (get().simSession) get().simStop(); // replacing the model orphans the sim target
    cancelRecompute();
    const { model, textBuffer, diagramPins } = get();
    const { result, data } = carried
      ? withCarriedIds(parsed, carried)
      : { result: parsed, data: parsed.model.toJSON() };
    lastParse = result;
    // The text's own parse, a terminal's count: its validation is the live model's
    // for as long as the model stands as this text (see textHealthOf).
    rememberText(textBuffer, { source: 'parse', parseErrors: errorsOf(result.diagnostics), validationErrors: null });
    // The text makes every element anew, under a new id (a carried one keeps
    // its own): the boxes moved by hand follow their elements by qualified
    // name, and this step's Undo puts back the ones the old ids had.
    pushUndo({ pins: true });
    const pinnedBefore = Object.keys(diagramPins).length > 0 ? userElementsByName(model) : null;
    const nameBefore = deriveProjectName(model);
    // Replace the live model's contents in place (keeps api/server bound). A
    // carried apply keeps the standard library standing and binds the text's
    // references to it at once, as the merge below would: the field's change
    // that goes in next may name a library type (`bindType`, `setSubject`).
    withCommandMutation(() =>
      whileBindingReferences(() => {
        if (!carried) return model.reset(data);
        model.resetPreserving(data, isLibraryEl);
        resolveTypeReferences(model);
        resolveConnectorFeatureChains(model);
      }),
    );
    readWithFaults(model, result.diagnostics, result);
    const pins = pinnedBefore ? carryPins(diagramPins, pinnedBefore, userElementsByName(model)) : {};
    const parseDiags = result.diagnostics.map(parseDiagToDiagnostic);
    const validationDiags = safeValidate(model);
    const nameNow = deriveProjectName(model);
    set((s) => ({
      diagnostics: [...parseDiags, ...validationDiags],
      textDirty: false,
      // The model now IS this text, so anything that could not be written
      // before is gone with the model that held it: nothing the parser
      // produces can carry a note body or a multiplicity that closes its own
      // delimiter. Leaving the old reason standing would keep refusing the
      // apply that just succeeded.
      serializeError: null,
      rev: s.rev + 1,
      // A text that renames the first package renames the project; any other leaves the name it was saved under.
      ...(nameNow === nameBefore ? {} : { projectName: nameNow }),
      ...validSelection(s, model),
      expandedIds: new Set(userRootIds(model)),
      diagramPins: pins,
    }));
    // The live model is now this text — until the model changes by any
    // route other than the library merge (see lastAppliedText).
    lastApplied = { text: textBuffer, model, modelRev: model.rev };
    void get().rebuildDiagram();
    // model.reset dropped the library (a carried apply kept it); re-merge it and
    // bind type references asynchronously so the (potentially large) library
    // never blocks the edit.
    void loadStandardLibraryAsync();
  }

  /**
   * Undo with text typed in the Text view and not applied, and nothing changed in the app since: the typing is the last
   * thing done, so it is what goes. The model stays. Redo brings the text back as it was typed.
   */
  function undoTyping(): void {
    const { model, textBuffer, redoStack } = get();
    const here = model.toJSONWhere(isUserEl);
    keepReadingOf(here, model);
    inHandOfSnapshot.set(here, inHand);
    typedSteps.set(here, textBuffer);
    set({ ...textView(model, textBuffer), redoStack: [...redoStack, here].slice(-UNDO_LIMIT) });
    sayLibraryNote(DRIVE_MESSAGES.typingUndone);
  }

  /** The typed text an Undo took out ({@link undoTyping}), back in the Text view, not applied. */
  function redoTyping(text: string): void {
    flushRecompute();
    get().setTextBuffer(text);
  }

  /**
   * The changes made over the typed text are all undone: where the model writes the text the typing began over, the
   * text is typed over this model again, and the next change applies it first ({@link typedTextFirst}).
   */
  function typedOverModelAgain(): void {
    const { model } = get();
    if (typedFrom === null || typedFrom.model !== model) return;
    if (textView(model, typedFrom.text).textBuffer === typedFrom.text) typedFrom = { ...typedFrom, modelRev: model.rev };
  }

  // Every method of the SDK on `window.sysml` runs through a check of the
  // model's revision: a call that moved it — `create`, `update`, `delete`,
  // `reparent`, `commit(fn)`, and whatever mutating method the SDK gains
  // later — is an SDK edit; a read moves nothing, and nothing follows it.
  // Only the outermost call counts (`commit(fn)` makes `fn`'s edits one), and
  // only on the model on screen. Installed on the instance, so `window.sysml`
  // stays a `ModelApi`.
  let sdkDepth = 0;
  /**
   * The names in the model's texts follow a rename, a move and a deletion through the SDK as they do those in the app. Inside one
   * `commit(fn)` each rename is followed on its own, and what the moves and deletions left is told once, at its end.
   */
  function asCommand(model: Model, name: string, args: unknown[], run: (args: unknown[]) => unknown): unknown {
    if (model !== get().model) return run(args);
    let result: unknown;
    const make = (): void => void (result = run(args));
    const [id, patch] = args as [ElementId, Partial<ElementRecord> | undefined];
    const el = name === 'update' ? model.get(id) : undefined;
    if (el !== undefined && isUserEl(el) && (patch?.declaredName ?? patch?.declaredShortName) !== undefined) following(model, make, { id, to: [patch!.declaredName, patch!.declaredShortName] });
    else if (sdkDepth === 1 && (name === 'delete' || name === 'reparent' || (name === 'commit' && typeof args[0] === 'function'))) following(model, make);
    else make();
    return result;
  }
  for (const name of Object.getOwnPropertyNames(ModelApi.prototype)) {
    const method: unknown = Object.getOwnPropertyDescriptor(ModelApi.prototype, name)?.value;
    if (name === 'constructor' || typeof method !== 'function') continue;
    Object.defineProperty(initialApi, name, {
      configurable: true,
      writable: true,
      value: function sdkCall(this: ModelApi, ...asked: unknown[]): unknown {
        const model = initialApi.model;
        // Nor does a user element land inside the standard library through
        // the SDK, inside `commit(fn)` or out of it: the strip says where it
        // went instead, once the call has made it.
        const outside = sdkIntoLibrary(model, name, asked);
        const call = (): unknown => {
          const result = asCommand(model, name, outside?.args ?? asked, (args) => method.apply(this, args));
          if (outside) sayNotIntoLibrary(outside.what);
          return result;
        };
        if (sdkDepth > 0 || model !== get().model) return call();
        const from = model.rev;
        const typed = typedTextUnapplied();
        beginEdit(model);
        sdkDepth++;
        try {
          return call();
        } finally {
          sdkDepth--;
          if (model.rev !== from) {
            sdkEditCount++;
            afterSdkEdit(typed);
          } else {
            // A call that changed nothing has nothing to settle.
            endEdit();
          }
        }
      },
    });
  }

  // The model on screen follows its removals from the start: a call that goes to it directly is followed too.
  watchModel(initialModel);

  return {
    model: initialModel,
    api: initialApi,
    server: initialServer,

    ...rootSelection(initialModel),
    clipboard: null,
    hoverId: null,
    renamingId: null,
    dragOverId: null,
    pickerId: null,
    focusId: null,
    diagramRootId: null,
    diagramPins: {},
    diagramLayoutPending: false,
    expandedIds: new Set(userRootIds(initialModel)),
    activeView: 'general',
    diagram: null,
    matrix: null,
    analysisConfig: defaultAnalysisConfig(),
    analysis: null,
    dsm: null,
    planConfig: defaultPlanConfig(),
    plan: null,
    regroupConfig: defaultRegroupConfig(),
    scenarios: loadScenarios(),
    regroup: null,
    regroupApply: null,
    simSession: null,
    simTargetId: null,
    simTrace: [],
    simIndex: 0,
    simActiveStates: [],
    simPlaying: false,
    simSolve: false,
    sequence: null,
    grid: null,
    scene: null,
    diagnostics: safeValidate(initialModel),
    analysisRunning: null,
    textBuffer: '',
    textDirty: false,
    serializeError: null,
    ...initialText,
    // The model a session starts with counts as saved: a first visit that
    // touched nothing has nothing to lose. The boot's library merge carries
    // this across its refresh (refreshAfterLibraryLoad).
    savedText:
      initialText.serializeError == null && initialText.textBuffer !== undefined
        ? withFinalNewline(initialText.textBuffer)
        : null,
    savedPins: pinsMark({}),
    savedInVersions: false,
    savedIn: null,
    projectName: deriveProjectName(initialModel),
    queryResult: null,
    rev: 0,
    // Flips true once loadStandardLibraryAsync (kicked off below) settles.
    libraryReady: false,
    // Set by the `?model=` kickoff below, before the first render.
    linkedModel: null,

    collab: {
      connected: false,
      room: collabDefaultsFromUrl().room ?? '',
      url: collabDefaultsFromUrl().url,
      self: randomSelf(),
      peers: [],
    },

    // Filled in by the Drive boot below (never under unit tests).
    drive: initialDriveState,
    ...createDriveActions(set, get, {
      openText,
      whenLibraryReady,
      whenLibrarySettled,
      flushRecompute,
      forcedRecomputePending,
      lastAppliedText,
      typedTextFaulted,
      applyTypedTextToSave,
      readingFault,
      sayReadingInDrive,
      typedOverChanges,
      sayTypedTextOverChanges,
      sayWhatTheBrowserKept,
      savedTextNow,
      browserSaving: () => browserSaving,
      sdkEdits: () => sdkEditCount,
    }),

    // Version-control state. Left empty/lazy so the repository is only seeded
    // when the Versions UI first calls refreshVersions() (keeps deterministic
    // commit ids and avoids eager seeding at module load).
    currentBranchId: '',
    branches: [],
    commits: [],
    mergeResult: null,

    undoStack: [],
    redoStack: [],

    /* ─────────────────────────── Selection / view ─────────────────────── */

    select(id, opts) {
      set((s) => {
        if (id == null) return singleSel(null);
        if (!opts?.additive) return singleSel(id);
        // Additive (⌘/Ctrl/Shift-click): toggle the id in the set; the primary
        // becomes the toggled id (or the last survivor when it was removed).
        const had = s.selectionIds.includes(id);
        const selectionIds = had ? s.selectionIds.filter((x) => x !== id) : [...s.selectionIds, id];
        const selectionId = had ? (selectionIds[selectionIds.length - 1] ?? null) : id;
        return { selectionId, selectionIds };
      });
    },

    setSelection(ids) {
      const { model } = get();
      // Dedup + keep only live ids; primary = the last one.
      const seen = new Set<ElementId>();
      const selectionIds: ElementId[] = [];
      for (const id of ids) {
        if (!seen.has(id) && model.has(id)) {
          seen.add(id);
          selectionIds.push(id);
        }
      }
      set({ selectionId: selectionIds[selectionIds.length - 1] ?? null, selectionIds });
    },

    deleteSelection() {
      const { model, selectionIds } = get();
      const ids = selectionIds.filter((id) => model.has(id));
      if (ids.length === 0) return;
      const typed = typedTextFirst(ids);
      pushUndo();
      // Removing an ancestor cascades its descendants; the has-guard skips ids
      // already removed by an earlier cascade.
      following(model, () => {
        for (const id of ids) if (model.has(id)) model.remove(id);
      });
      set(singleSel(null));
      afterMutation(typed === 'kept');
    },

    duplicateSelection() {
      const { model, selectionIds } = get();
      // Only duplicate TOP-LEVEL selections (drop any whose ancestor is also
      // selected — its clone already comes along) and skip relationships.
      const selected = new Set(selectionIds);
      const ids = selectionIds.filter((id) => {
        const el = model.get(id);
        if (!el || isRelationship(el.eClass)) return false;
        return !model.ancestors(id).some((a) => selected.has(a.id));
      });
      if (ids.length === 0) return;
      const typed = typedTextFirst(ids);
      const redoBefore = get().redoStack;
      pushUndo();
      const newRoots: ElementId[] = [];
      try {
        for (const id of ids) {
          const nid = duplicateSubtree(model, id);
          if (nid) newRoots.push(nid);
        }
      } catch {
        // Roll back partial clones, drop the empty undo entry, restore redo, and
        // refresh derived state (unreachable with plain JSON attrs; defensive).
        const { undoStack } = get();
        const snap = undoStack[undoStack.length - 1];
        if (snap) withCommandMutation(() => model.resetPreserving(snap, isLibraryEl));
        set({ undoStack: undoStack.slice(0, -1), redoStack: redoBefore });
        afterMutation(typed === 'kept');
        return;
      }
      set({ selectionId: newRoots[newRoots.length - 1] ?? null, selectionIds: newRoots });
      afterMutation(typed === 'kept');
    },

    copySelection() {
      const { model, selectionIds } = get();
      const ids = selectionIds.filter((id) => model.has(id) && !isRelationship(model.get(id)!.eClass));
      if (ids.length === 0) return;
      try {
        set({ clipboard: collectSubtrees(model, ids) });
      } catch {
        // A structuredClone of non-cloneable attrs (unreachable with plain JSON
        // attrs) — copy is read-only, so just leave the clipboard untouched.
      }
    },

    pasteClipboard(ownerId) {
      const { model, clipboard, selectionId } = get();
      if (!clipboard || clipboard.records.length === 0) return [];
      // Default target: the primary selection (paste as its children); fall back
      // to the root when nothing valid is selected.
      const asked = ownerId !== undefined ? ownerId : selectionId;
      const target = asked && model.has(asked) ? asked : null;
      // Copies of the user's elements go to the top level of the model, not
      // under a library element, as in `createElement` (copies of library
      // elements go where they are asked, as a moved one does).
      const ofUser = clipboard.records.some((r) => clipboard.rootIds.includes(r.id) && r.attrs.isLibrary !== true);
      const placed = ofUser ? userOwner(model, target) : { ownerId: target, refused: false };
      const typed = typedTextFirst([placed.ownerId]);
      const redoBefore = get().redoStack;
      pushUndo();
      let roots: ElementId[];
      try {
        roots = pasteSubtrees(model, clipboard, placed.ownerId);
      } catch {
        const { undoStack } = get();
        const snap = undoStack[undoStack.length - 1];
        if (snap) withCommandMutation(() => model.resetPreserving(snap, isLibraryEl));
        set({ undoStack: undoStack.slice(0, -1), redoStack: redoBefore });
        afterMutation(typed === 'kept');
        return [];
      }
      if (roots.length === 0) {
        // Nothing survived (e.g. a payload of only now-dangling relationships) —
        // roll back to the snapshot, drop the empty undo entry, restore redo.
        const { undoStack } = get();
        const snap = undoStack[undoStack.length - 1];
        if (snap) withCommandMutation(() => model.resetPreserving(snap, isLibraryEl));
        set({ undoStack: undoStack.slice(0, -1), redoStack: redoBefore });
        afterMutation(typed === 'kept');
        return [];
      }
      set((s) => {
        const expandedIds = new Set(s.expandedIds);
        if (placed.ownerId) expandedIds.add(placed.ownerId);
        return { expandedIds, selectionId: roots[roots.length - 1], selectionIds: roots };
      });
      afterMutation(typed === 'kept');
      if (placed.refused) sayNotIntoLibrary(roots.length);
      return roots;
    },

    setHover(id) {
      if (get().hoverId !== id) set({ hoverId: id });
    },

    setRenamingId(id) {
      if (get().renamingId !== id) set({ renamingId: id });
    },

    setDragOverId(id) {
      if (get().dragOverId !== id) set({ dragOverId: id });
    },

    setPickerId(id) {
      if (get().pickerId !== id) set({ pickerId: id });
    },

    setDiagramRoot(id) {
      if (get().diagramRootId === id) return;
      set({ diagramRootId: id });
      void get().rebuildDiagram();
    },

    setFocusId(id) {
      if (get().focusId !== id) set({ focusId: id });
    },

    toggleExpand(id) {
      set((s) => {
        const next = new Set(s.expandedIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return { expandedIds: next };
      });
      // The tree view grows with the Explorer's expansion.
      if (get().activeView === 'tree') void get().rebuildDiagram();
    },

    expand(id, open = true) {
      const was = get().expandedIds.has(id);
      set((s) => {
        const next = new Set(s.expandedIds);
        if (open) next.add(id);
        else next.delete(id);
        return { expandedIds: next };
      });
      if (was !== open && get().activeView === 'tree') void get().rebuildDiagram();
    },

    pinNodePositions(moved) {
      set((s) => {
        if (!s.diagram) return {};
        const key = diagramKey(s.activeView, s.diagramRootId);
        const pins = { ...(s.diagramPins[key] ?? {}) };
        for (const [id, p] of moved) pins[id] = { x: p.x, y: p.y };
        return {
          diagramPins: { ...s.diagramPins, [key]: pins },
          diagram: {
            ...s.diagram,
            nodes: s.diagram.nodes.map((dn) => {
              const p = moved.get(dn.id);
              return p ? { ...dn, position: { x: p.x, y: p.y } } : dn;
            }),
          },
        };
      });
    },

    async autoLayout() {
      set((s) => {
        const key = diagramKey(s.activeView, s.diagramRootId);
        if (!(key in s.diagramPins)) return {};
        const { [key]: _dropped, ...rest } = s.diagramPins;
        return { diagramPins: rest };
      });
      await get().rebuildDiagram();
    },

    setActiveView(v) {
      set({ activeView: v });
      void get().rebuildDiagram();
    },

    setAnalysisConfig(patch) {
      set((s) => ({ analysisConfig: { ...s.analysisConfig, ...patch } }));
      // Fast path: node-size scale/contrast only re-map radii (O(n)); they don't
      // touch topology, so skip the expensive rebuild (Louvain + force layout)
      // — critical for the size sliders, which fire per drag step.
      const keys = Object.keys(patch);
      const sizeOnly =
        keys.length > 0 && keys.every((k) => k === 'sizeScale' || k === 'sizeContrast');
      const { analysis, analysisConfig } = get();
      if (sizeOnly && analysis) {
        set({ analysis: restyleNodeSizes(analysis, analysisConfig.sizeScale, analysisConfig.sizeContrast) });
        return;
      }
      void get().rebuildDiagram();
    },

    setPlanConfig(patch) {
      set((s) => ({ planConfig: { ...s.planConfig, ...patch } }));
      void get().rebuildDiagram();
    },

    setRegroupConfig(patch) {
      set((s) => ({ regroupConfig: { ...s.regroupConfig, ...patch } }));
      void get().rebuildDiagram();
    },

    saveScenario(name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      // Deep-copy so later edits don't mutate the saved snapshot.
      const scenarios = { ...get().scenarios, [trimmed]: structuredClone(get().regroupConfig) };
      set({ scenarios });
      persistScenarios(scenarios);
    },

    loadScenario(name) {
      const saved = get().scenarios[name];
      if (!saved) return;
      set({ regroupConfig: structuredClone(saved) });
      void get().rebuildDiagram();
    },

    deleteScenario(name) {
      if (!(name in get().scenarios)) return;
      const scenarios = { ...get().scenarios };
      delete scenarios[name];
      set({ scenarios });
      persistScenarios(scenarios);
    },

    seedRegroup() {
      const { model, regroupConfig } = get();
      try {
        set({ regroupConfig: seedRegroupFromClusters(model, regroupConfig.partKind) });
      } catch (err) {
        console.error('seedRegroup failed', err);
        return;
      }
      void get().rebuildDiagram();
    },

    regroupFromCluster(nodeIds, label) {
      const { model, regroupConfig } = get();
      let config: RegroupConfig;
      try {
        config = seedRegroupFromNodeIds(model, regroupConfig.partKind, nodeIds, label);
      } catch (err) {
        console.error('regroupFromCluster failed', err);
        return;
      }
      // Switch to the workbench AND install the seeded config in one update, then
      // rebuild the (pure) regroup preview + apply plan for the new active view.
      set({ activeView: 'regroup', regroupConfig: config });
      void get().rebuildDiagram();
    },

    applyRegroup() {
      const { model, regroupConfig } = get();
      const typed = typedTextFirst(Object.keys(regroupConfig.membership));
      // Fresh pre-validation against the CURRENT model (the cached plan could
      // predate a collab/remote edit). Errors ⇒ refuse with zero mutation.
      let plan: RegroupApplyPlan;
      try {
        plan = planApply(model, regroupConfig);
      } catch (err) {
        console.error('applyRegroup: planning failed', err);
        return;
      }
      set({ regroupApply: plan });
      if (plan.errors.length > 0) {
        console.error('applyRegroup refused:', plan.errors.join(' | '));
        return;
      }
      const { newParts, moves, ports, rewires } = plan.summary;
      if (newParts === 0 && moves === 0 && ports === 0 && rewires === 0) return; // nothing to do
      // pushUndo clears the redo stack; keep it so a FAILED apply (which is a
      // no-op once rolled back) doesn't destroy the user's redo history.
      const redoBefore = get().redoStack;
      pushUndo();
      try {
        // One event batch; atomicity comes from the snapshot restore below —
        // model.transaction does NOT roll back on throw.
        model.transaction(() => applyRegroupOps(model, plan));
        // The config is consumed: the next preview starts fresh over the new shape.
        set({ regroupConfig: defaultRegroupConfig() });
        afterMutation(typed === 'kept');
      } catch (err) {
        console.error('applyRegroup failed', err);
        // Multi-step mutation may have partially landed: restore the snapshot
        // we just pushed (exactly like undo()'s restore), pop it, and put the
        // redo stack back. The model is now byte-identical to its pre-apply
        // state, so the existing `regroup` preview/diagram projections are
        // still accurate — no rebuild; instead surface the failure in the
        // plan-errors strip so the UI is never silent about a failed apply.
        cancelRecompute();
        const snapshot = get().undoStack[get().undoStack.length - 1];
        withCommandMutation(() => model.resetPreserving(snapshot, isLibraryEl));
        faultyReading = readingOfSnapshot.get(snapshot) ?? null;
        set((s) => ({
          undoStack: s.undoStack.slice(0, -1),
          redoStack: redoBefore,
          diagnostics: safeValidate(model),
          ...(typed === 'kept' ? {} : textView(model, s.textBuffer)),
          rev: s.rev + 1,
          regroupApply: {
            ...plan,
            errors: [`Apply failed — the model was restored, nothing was changed: ${String(err)}`],
          },
        }));
      }
    },

    /**
     * Recompute the projection for the active view. Graph views
     * (general/interconnection/action/state/requirement/tree/parametric/case)
     * are built with {@link buildDiagram} + laid out with {@link layoutDiagram}
     * into `diagram`; the non-graph views project into their own state:
     * 'allocation' → {@link buildAllocationMatrix} into `matrix`, 'sequence' →
     * {@link buildSequence} into `sequence`, 'grid' → {@link buildGrid} into `grid`,
     * 'planning' → {@link buildPlan} into `plan`, 'geometry' →
     * {@link buildGeometryScene} into `scene` (rendered by the lazy Three.js
     * `Geometry3DView`).
     */
    async rebuildDiagram() {
      const { model, activeView } = get();
      // Layout is asynchronous and its cost grows with the diagram, so a slow
      // rebuild (the whole model) can finish after a fast later one (a scoped
      // view, another view) — and must not overwrite it with a stale diagram.
      const generation = ++diagramGeneration;

      if (activeView === 'allocation') {
        try {
          set({ matrix: buildAllocationMatrix(model) });
        } catch (err) {
          console.error('rebuildDiagram (allocation) failed', err);
          set({ matrix: { rowElements: [], colElements: [], cells: [], relKind: 'allocate' } });
        }
        return;
      }

      if (activeView === 'sequence') {
        try {
          set({ sequence: buildSequence(model) });
        } catch (err) {
          console.error('rebuildDiagram (sequence) failed', err);
          set({ sequence: { lifelines: [], messages: [] } });
        }
        return;
      }

      if (activeView === 'grid') {
        try {
          set({ grid: buildGrid(model) });
        } catch (err) {
          console.error('rebuildDiagram (grid) failed', err);
          set({ grid: { columns: [], rows: [] } });
        }
        return;
      }

      if (activeView === 'requirements') {
        // The requirements table is MODEL-BACKED: the RequirementsTable panel
        // reads the live model + `rev` and re-derives its rows itself. There is
        // no projection to compute here, so nothing to build.
        return;
      }

      if (activeView === 'contracts') {
        // Same shape as `requirements`, and for the same reason: the
        // ContractsTable panel reads the live model + `rev` and derives its own
        // rows. Without this arm the view would fall through to the React Flow
        // branch below, `buildDiagram` would return the deliberately empty
        // `contracts` projection, and `store.diagram` would be overwritten with
        // an empty graph on every keystroke — stale state written for a view
        // that never reads it.
        return;
      }

      if (activeView === 'analysis') {
        const { analysisConfig } = get();
        try {
          // `analysis` also backs the config-strip stats, so build it in both
          // modes; build the DSM (a second independent Louvain) only when its
          // mode is active, so a DSM-order change never re-runs the force layout.
          set({
            analysis: buildGraphAnalysis(model, analysisConfig),
            dsm: analysisConfig.mode === 'dsm' ? buildDSM(model, analysisConfig) : null,
          });
        } catch (err) {
          console.error('rebuildDiagram (analysis) failed', err);
          set({ analysis: null, dsm: null });
        }
        return;
      }

      if (activeView === 'planning') {
        try {
          set({ plan: buildPlan(model, get().planConfig) });
        } catch (err) {
          console.error('rebuildDiagram (planning) failed', err);
          set({ plan: null });
        }
        return;
      }

      if (activeView === 'regroup') {
        // Read-only preview: planRegroup AND planApply are pure — the apply
        // PLAN (op list + summary + errors) is just derived state here.
        try {
          const regroupConfig = get().regroupConfig;
          set({
            regroup: planRegroup(model, regroupConfig),
            regroupApply: planApply(model, regroupConfig),
          });
        } catch (err) {
          console.error('rebuildDiagram (regroup) failed', err);
          set({ regroup: null, regroupApply: null });
        }
        return;
      }

      if (activeView === 'geometry') {
        try {
          set({ scene: buildGeometryScene(model) });
        } catch (err) {
          console.error('rebuildDiagram (geometry) failed', err);
          set({
            scene: {
              items: [],
              bounds: {
                min: { x: 0, y: 0, z: 0 },
                max: { x: 0, y: 0, z: 0 },
                center: { x: 0, y: 0, z: 0 },
                size: { x: 0, y: 0, z: 0 },
              },
            },
          });
        }
        return;
      }

      // Graph views (including 'case') build a React Flow projection.
      try {
        // A scope root of null is the whole user model — the long-standing
        // default, kept so every existing view and e2e behaves unchanged.
        const scoped = validDiagramRoot(get().diagramRootId, model);
        if (scoped !== get().diagramRootId) set({ diagramRootId: scoped });
        const rootId = scoped ?? undefined;
        const graph = buildDiagram(model, activeView, rootId, {
          ...(activeView === 'tree' ? { treeExpanded: treeExpansion(model, get()) } : {}),
        });
        set({ diagramLayoutPending: true });
        const laid = applyPins(await layoutDiagram(graph), get().diagramPins[diagramKey(activeView, scoped)]);
        if (generation !== diagramGeneration) return; // a newer rebuild owns the canvas
        set({ diagram: laid, diagramLayoutPending: false });
      } catch (err) {
        console.error('rebuildDiagram failed', err);
        if (generation !== diagramGeneration) return;
        set({ diagram: { nodes: [], edges: [], viewKind: get().activeView }, diagramLayoutPending: false });
      }
    },

    /* ───────────────────────────── Mutations ──────────────────────────── */

    createElement(eClass, ownerId, name, opts) {
      const { model } = get();
      const owner = ownerId !== undefined ? ownerId : get().selectionId;
      // Guard: only nest under an existing owner; otherwise create at root.
      // Nor under one in the standard library, which the text leaves out.
      const placed = userOwner(model, owner && model.has(owner) ? owner : null);
      const ownerArg = placed.ownerId;
      // The Documentation box in Properties makes an element's documentation
      // on its first keystroke: a field's change. The box shows its element's
      // first doc or comment, so one the typed text gave it is the one written.
      const typed = typedTextFirst([ownerArg]);
      if (typed === 'applied' && opts?.field) {
        const doc =
          eClass === 'Documentation' && ownerArg
            ? model.children(ownerArg).find((c) => c.eClass === 'Documentation' || c.eClass === 'Comment')
            : undefined;
        if (doc) return doc.id;
      }
      pushUndo();
      const el = model.create(eClass, {
        declaredName: name,
        ownerId: ownerArg,
      });
      set((s) => {
        const expandedIds = new Set(s.expandedIds);
        if (ownerArg) expandedIds.add(ownerArg);
        return { expandedIds, ...singleSel(el.id) };
      });
      afterMutation(typed === 'kept');
      if (placed.refused) sayNotIntoLibrary('new');
      return el.id;
    },

    updateElement(id, patch) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // Not a change — a box or a cell left as it was: nothing to apply, nor to undo.
      if ((Object.keys(patch) as Array<keyof typeof patch>).every((key) => el[key] === patch[key])) return;
      const typed = typedTextFirst([id, ...(patch.source ?? []), ...(patch.target ?? [])]);
      if (typed === 'applied') return get().updateElement(id, patch);
      pushUndo();
      const renames = isUserEl(el) && (('declaredName' in patch && patch.declaredName !== undefined) || ('declaredShortName' in patch && patch.declaredShortName !== undefined));
      if (renames) following(model, () => void model.update(id, patch), { id, to: [patch.declaredName, patch.declaredShortName] });
      else model.update(id, patch);
      afterMutation(typed === 'kept');
    },

    bindType(id, name) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      const query = name.trim();
      const typings = model.relationshipsFrom(id).filter((r) => r.eClass === 'FeatureTyping');
      let targetId: ElementId | null = null;
      if (query) {
        const target = resolveDeclaredTypeName(model, query, el.ownerId, el.id);
        if (!target || target.id === el.id) return;
        if (typings.length === 1 && typings[0]!.target?.[0] === target.id) return; // typed so already
        targetId = target.id;
      } else if (typings.length === 0) {
        return;
      }
      // An element in the standard library is not retyped: the typing would
      // be a user element under it, left out of the text, and the old one is
      // the library's, which Undo would not bring back. A change only; a blur
      // that changes nothing returned above.
      if (inLibrary(model, id)) {
        sayLibraryNote(DRIVE_MESSAGES.notTypedInLibrary);
        return;
      }
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().bindType(id, name);
      pushUndo();
      withCommandMutation(() =>
        model.transaction(() => {
          for (const t of typings) model.remove(t.id);
          if (targetId) model.create('FeatureTyping', { ownerId: id, source: [id], target: [targetId] });
        }),
      );
      afterMutation(typed === 'kept');
    },

    setAttr(id, key, value, opts) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // A note body is written into the file with no escaping, and the notation
      // gives the sequence that ENDS a note no escape at all:
      // written back it would close the note early and the rest of the value
      // would be read as declarations. So it must not be stored either. The
      // panels ask `isWritableNoteBody` first and put the reason on the box;
      // this is the backstop for every other caller, and it refuses BEFORE
      // pushUndo so a refused write costs no undo step.
      const isNote = key === 'body' || (key === 'text' && isRequirement(el.eClass));
      if (isNote && !isWritableNoteBody(value)) {
        console.error('setAttr refused', UNWRITABLE_NOTE_BODY_REFUSAL);
        return;
      }
      // A value typed is the element its text reads as (`3000 [kg]`: 3000, and its unit apart); a value given
      // otherwise invalidates the parser's source lexeme for the one before.
      const unit = opts?.unit ?? el.attrs.unit;
      const attrs: Record<string, AttrValue | undefined> =
        key !== 'value'
          ? { [key]: value }
          : typeof value === 'string'
            ? typedValueAttrs(value, typeof unit === 'string' ? unit : undefined)
            : { value, valueText: undefined };
      // Not a change: nothing to apply, nor to undo.
      if (Object.keys(attrs).every((k) => el.attrs[k] === attrs[k])) return;
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setAttr(id, key, value, opts);
      pushUndo();
      model.setAttrs(id, attrs);
      afterMutation(typed === 'kept');
    },

    setRequirementShortId(id, value) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // Same refusal as the facet commands: undo keeps library elements
      // verbatim, so an edit to one would outlive its own undo step.
      if (el.attrs.isLibrary === true) return;
      const next = value === null || value === '' ? undefined : value;
      // Not a change: the id the controls SHOW is the one coming back. The
      // comparison is on the displayed value, not the raw slot, because the
      // grid commits on blur whether or not a key was pressed, and a blank
      // `<''>` id — displayed as '' — would otherwise be read as "clear it"
      // and the file would lose the `<''>` it held. A snapshot here would
      // also spend an undo step on a model that never moved — and the
      // Properties box calls this on every keystroke, including the ones that
      // re-type the current value.
      if (requirementShortId(model, id) === (next ?? '')) return;
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setRequirementShortId(id, value);
      const redoBefore = get().redoStack;
      pushUndo();
      try {
        semSetRequirementShortId(model, id, next);
        afterMutation(typed === 'kept');
      } catch (err) {
        // The writer validates before it mutates (a non-requirement, or one
        // under a faulted declaration, is refused whole), so there is nothing
        // to undo: drop the snapshot, keep the redo.
        console.error('setRequirementShortId failed', err);
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
      }
    },

    setRequirementAttr(id, key, value) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // The standard library is not the user's to edit, and undo could not take
      // the edit back if it were: `resetPreserving(snap, isLibraryEl)` restores
      // a snapshot while keeping every library element exactly as it stands, so
      // a facet written onto one would outlive its own undo step.
      if (el.attrs.isLibrary === true) return;
      // A clear of a key that is not set changes nothing. Pushing a snapshot for
      // it would spend an undo step on a model that never moved and throw the
      // redo stack away with it — the same early return duplicateElement and
      // reparentMany make when there is nothing to do.
      const clearing = value === undefined || value === null || value === '';
      if (clearing && !hasRequirementAttr(model, id, key)) return;
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setRequirementAttr(id, key, value);
      // pushUndo clears redo; keep it so a REFUSED write doesn't destroy the
      // user's redo history — same shape as reparent().
      const redoBefore = get().redoStack;
      pushUndo();
      try {
        semSetRequirementAttr(model, id, key, value);
        afterMutation(typed === 'kept');
      } catch (err) {
        // The write validates before it mutates, so there is nothing to undo:
        // drop the snapshot and put the redo stack back. Surfacing the reason
        // is the panel's job — the store's job is not to leave a phantom step.
        console.error('setRequirementAttr failed', err);
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
      }
    },

    setTags(id, text) {
      const { model } = get();
      const el = model.get(id);
      if (!el || el.attrs.isLibrary === true) return;
      if (!reachesTheFile(model, id) || !canCarryStatementKind(model, id)) return;
      const tags = text
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#/, ''))
        .filter(Boolean);
      if (tags.some((t) => !/^[A-Za-z_][A-Za-z0-9_]*(::[A-Za-z_][A-Za-z0-9_]*)*$/.test(t))) return;
      const written = keywordsOnRecord(el).map((k) => k.written);
      const kept = written.filter((w) => statementKindOfKeyword(w) !== undefined);
      const next = [...kept, ...tags.filter((t, i) => !kept.includes(t) && tags.indexOf(t) === i)];
      if (next.length === written.length && next.every((t, i) => t === written[i])) return;
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setTags(id, text);
      pushUndo();
      if (next.length > 0) model.setAttrs(id, { metadata: next });
      else {
        delete el.attrs.metadata;
        model.setAttrs(id, {});
      }
      afterMutation(typed === 'kept');
    },

    setSubject(id, text) {
      const { model } = get();
      const el = model.get(id);
      if (!el || el.attrs.isLibrary === true || !isRequirement(el.eClass)) return;
      const current = model.children(id).find((c) => c.attrs.requirementRole === 'subject');
      const [rawName = '', rawType = ''] = text.includes(':') ? text.split(':') : [text, ''];
      const name = rawName.trim();
      const typeName = rawType.trim();
      if (name === '' && typeName === '') {
        if (!current) return;
        const typed = typedTextFirst([id]);
        if (typed === 'applied') return get().setSubject(id, text);
        pushUndo();
        withCommandMutation(() => model.remove(current.id));
        afterMutation(typed === 'kept');
        return;
      }
      if (name !== '' && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
      // Not a change — the box left as it was: nothing to apply, nor to undo.
      if (current && (name === '' || current.declaredName === name)) {
        const typings = model.relationshipsFrom(current.id).filter((r) => r.eClass === 'FeatureTyping');
        const now = typeName ? resolveDeclaredTypeName(model, typeName, id, current.id) : undefined;
        if (typeName ? !!now && typings.length === 1 && typings[0]!.target?.[0] === now.id : typings.length === 0) return;
      }
      // Before the type is looked up: the typed text may declare it.
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setSubject(id, text);
      const type = typeName ? resolveDeclaredTypeName(model, typeName, id, current?.id ?? id) : undefined;
      if (typeName && !type) return; // a type that names nothing is not bound — and not half-written
      pushUndo();
      withCommandMutation(() =>
        model.transaction(() => {
          const subject =
            current ??
            model.create('ReferenceUsage', { ownerId: id, attrs: { requirementRole: 'subject' } });
          if (name) model.update(subject.id, { declaredName: name });
          for (const t of model.relationshipsFrom(subject.id).filter((r) => r.eClass === 'FeatureTyping')) {
            model.remove(t.id);
          }
          if (type) model.create('FeatureTyping', { ownerId: subject.id, source: [subject.id], target: [type.id] });
        }),
      );
      afterMutation(typed === 'kept');
    },

    setStatementKind(id, kind) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // Same two refusals setRequirementAttr makes, for the same reasons: undo
      // restores a snapshot while keeping library elements verbatim, so an edit
      // to one would outlive its own undo step; and a clear of a kind nobody
      // wrote changes nothing, so it must not spend an undo step and throw the
      // redo stack away with it.
      if (el.attrs.isLibrary === true) return;
      // `hasRequirementAttr` answers "is a kind keyword actually WRITTEN here",
      // which is the question, and it is not requirement-only for this key —
      // reusing it beats a second copy of the keyword scan in the UI layer.
      const tagged = hasRequirementAttr(model, id, 'statementKind');
      if (kind === null && !tagged) return;
      if (kind !== null && tagged && kind === statementKindOf(model, id)) return;
      const typed = typedTextFirst([id]);
      if (typed === 'applied') return get().setStatementKind(id, kind);
      const redoBefore = get().redoStack;
      pushUndo();
      try {
        if (kind === null) semClearStatementKind(model, id);
        else semSetStatementKind(model, id, kind);
        afterMutation(typed === 'kept');
      } catch (err) {
        // `setStatementKind` validates before it mutates (it refuses a notation
        // with nowhere to put the keyword), so there is nothing to undo.
        console.error('setStatementKind failed', err);
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
      }
    },

    deleteElement(id) {
      const { model } = get();
      if (!model.has(id)) return;
      const typed = typedTextFirst([id]);
      pushUndo();
      let removed: ElementId[] = [];
      following(model, () => void (removed = model.remove(id)));
      const removedSet = new Set(removed);
      set((s) => {
        const selectionIds = s.selectionIds.filter((x) => !removedSet.has(x));
        const selectionId =
          s.selectionId && !removedSet.has(s.selectionId)
            ? s.selectionId
            : (selectionIds[selectionIds.length - 1] ?? null);
        return { selectionId, selectionIds };
      });
      afterMutation(typed === 'kept');
    },

    duplicateElement(id) {
      const { model } = get();
      const root = model.get(id);
      if (!root) return null;
      // A relationship has no meaningful subtree — cloning it just makes a
      // redundant parallel edge. The node context menu already forbids this
      // (node-only); keep the Ctrl/⌘+D path consistent.
      if (isRelationship(root.eClass)) return null;
      const typed = typedTextFirst([id]);
      const redoBefore = get().redoStack;
      pushUndo();
      let newRootId: ElementId | null;
      try {
        newRootId = duplicateSubtree(model, id);
      } catch {
        // A structuredClone of non-cloneable attrs (unreachable with plain JSON
        // attrs, but defensive) could throw mid-clone. Roll the partial clones
        // back to the snapshot we just pushed, drop that now-empty undo entry,
        // restore the redo stack pushUndo cleared, and refresh derived state.
        const { undoStack } = get();
        const snap = undoStack[undoStack.length - 1];
        if (snap) withCommandMutation(() => model.resetPreserving(snap, isLibraryEl));
        set({ undoStack: undoStack.slice(0, -1), redoStack: redoBefore });
        afterMutation(typed === 'kept');
        return null;
      }
      if (!newRootId) return null;
      set((s) => {
        const expandedIds = new Set(s.expandedIds);
        const ownerId = model.get(newRootId)?.ownerId;
        if (ownerId) expandedIds.add(ownerId);
        return { expandedIds, ...singleSel(newRootId) };
      });
      afterMutation(typed === 'kept');
      return newRootId;
    },

    reparent(id, ownerId) {
      const { model } = get();
      const el = model.get(id);
      if (!el) return;
      // A user element asked into the standard library goes to the top level
      // of the model instead, and the strip says so; one already there has
      // nowhere to go, and spends no undo step. A library element moves
      // within the library as it always did.
      const placed = isUserEl(el) ? userOwner(model, ownerId) : { ownerId, refused: false };
      // Nor does a library element move out of the library into the user's
      // model, where the text would write it as the user's: nothing moves.
      if (staysInLibrary(model, el, ownerId)) {
        sayLibraryNote(DRIVE_MESSAGES.libraryStays(1));
        return;
      }
      if (placed.refused) sayNotIntoLibrary(1);
      if (placed.refused && el.ownerId === null) return;
      const to = placed.ownerId;
      const typed = typedTextFirst([id, to]);
      const redoBefore = get().redoStack;
      try {
        pushUndo();
        following(model, () => model.reparent(id, to));
        // Listed as Undo, Save and the checks worker rebuild it (D-1).
        model.adoptSerialOrder();
        if (to) get().expand(to, true);
        afterMutation(typed === 'kept');
      } catch (err) {
        // Illegal reparent (cycle / self): roll the snapshot back off the stack
        // and restore the redo stack pushUndo cleared (don't destroy redo history).
        console.error('reparent failed', err);
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
      }
    },

    reparentMany(ids, ownerId) {
      const { model } = get();
      // Reduce to subtree roots first: reparenting must move whole subtrees, not
      // flatten them (a set holding both a parent and its descendant would
      // otherwise rip the descendant out and re-own it directly). Then keep only
      // elements that exist and would actually change owner — where a user
      // element asked into the standard library goes to the top level of the
      // model instead, as in `reparent`, and the strip says how many did.
      let roots = subtreeRoots(model, ids).filter((id) => model.has(id));
      // A library element stays in the library, as in `reparent`: the rest of
      // the selection still moves.
      const staying = roots.filter((id) => staysInLibrary(model, model.get(id)!, ownerId));
      if (staying.length > 0) {
        roots = roots.filter((id) => !staying.includes(id));
        sayLibraryNote(DRIVE_MESSAGES.libraryStays(staying.length));
      }
      const intoLibrary = userOwner(model, ownerId).refused;
      const ownerFor = (id: ElementId): ElementId | null =>
        intoLibrary && isUserEl(model.get(id)!) ? null : ownerId;
      const refused = intoLibrary ? roots.filter((id) => isUserEl(model.get(id)!)).length : 0;
      if (refused > 0) sayNotIntoLibrary(refused);
      const targets = roots.filter((id) => model.get(id)?.ownerId !== ownerFor(id));
      if (targets.length === 0) return;
      const typed = typedTextFirst([...targets, ownerId]);
      // Capture redo so a fully-failed call doesn't destroy the user's redo
      // history (pushUndo clears it) — matches duplicateSelection/duplicateElement.
      const redoBefore = get().redoStack;
      pushUndo();
      let moved = 0;
      following(model, () => {
        for (const id of targets) {
          try {
            model.reparent(id, ownerFor(id));
            moved++;
          } catch (err) {
            // Skip an individual illegal move (self / cycle); the rest still apply.
            console.error('reparent failed', err);
          }
        }
      });
      if (moved === 0) {
        // Nothing actually changed — drop the snapshot we just pushed and
        // restore the redo stack pushUndo cleared.
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
        return;
      }
      model.adoptSerialOrder(); // as in `reparent`
      if (ownerId && targets.some((id) => ownerFor(id) === ownerId)) get().expand(ownerId, true);
      afterMutation(typed === 'kept');
    },

    connect(sourceId, targetId, kind) {
      const { model } = get();
      if (!model.has(sourceId) || !model.has(targetId)) {
        throw new Error('connect: source or target does not exist');
      }
      const typed = typedTextFirst([sourceId, targetId]);
      if (kind === 'IncludeUseCaseUsage' && isUserEl(model.require(sourceId))) {
        pushUndo();
        let include = '';
        withCommandMutation(() => (include = includeOf(model, sourceId, targetId)));
        set(singleSel(include));
        afterMutation(typed === 'kept');
        return include;
      }
      pushUndo();
      // A typing or specialization belongs to the element it types / the
      // specific element, as the parser makes it — so a line drawn with the
      // palette saves as `part x : T` / `part def S :> T`, not a separate
      // statement. Every other relationship goes beside its source, and a
      // binding where both its features are reached. Not
      // inside the standard library, which the text leaves out: a line drawn
      // from a library box goes to the top level of the model, as in
      // `createElement`.
      const placed = userOwner(
        model,
        OWNED_BY_SOURCE.has(kind) ? sourceId : kind === 'BindingConnectorAsUsage' ? commonOwner(model, sourceId, targetId) : (model.get(sourceId)?.ownerId ?? null),
      );
      const edge = model.create(kind, {
        ownerId: placed.ownerId,
        source: [sourceId],
        target: [targetId],
      });
      set(singleSel(edge.id));
      afterMutation(typed === 'kept');
      if (placed.refused) sayNotIntoLibrary('new');
      return edge.id;
    },

    connectPorts(kind, from, to) {
      const { model } = get();
      const ends = [from.port, from.owner, to.port, to.owner];
      const typed = ends.every((id) => id == null || model.has(id)) ? typedTextFirst(ends) : null;
      const partOf = (e: PortEnd): ElementRecord | undefined => model.get(e.owner ?? model.get(e.port)?.ownerId ?? '');
      const a = partOf(from);
      const b = partOf(to);
      if (!a || !b || !model.has(from.port) || !model.has(to.port)) {
        throw new Error('connectPorts: a part or port does not exist');
      }
      // Beside the parts, as `connect a.p to b.q` is written: in the source
      // part's owner, from where both parts are reached by name.
      const ownerId = a.ownerId ?? null;
      // An end the part has through its type is a chain from the owner down to
      // the part, then the port: `memberA.meshOut`.
      const chain = (e: PortEnd): string | undefined => {
        if (!e.owner) return undefined;
        const names: string[] = [];
        for (let cur = model.get(e.owner); cur && cur.id !== ownerId; cur = cur.ownerId ? model.get(cur.ownerId) : undefined) {
          names.unshift(cur.declaredName ?? '');
          if (!cur.ownerId) break;
        }
        return [...names, model.get(e.port)?.declaredName ?? ''].join('.');
      };
      pushUndo();
      let edgeId = '';
      withCommandMutation(() =>
        model.transaction(() => {
          const sourceRef = chain(from);
          const targetRef = chain(to);
          const created = model.create(kind, {
            ownerId,
            source: sourceRef === undefined ? [from.port] : [],
            target: targetRef === undefined ? [to.port] : [],
          });
          if (sourceRef !== undefined || targetRef !== undefined) {
            model.setAttrs(created.id, {
              ...(sourceRef !== undefined ? { sourceRef } : {}),
              ...(targetRef !== undefined ? { targetRef } : {}),
            });
            // The same binding a parse does: the chain's part feature is made
            // (or found) and the end points at it.
            resolveConnectorFeatureChains(model);
          }
          edgeId = created.id;
        }),
      );
      set(singleSel(edgeId));
      afterMutation(typed === 'kept');
      return edgeId;
    },

    /* ─────────────────────────── Validation / text ────────────────────── */

    runValidation() {
      startAnalysis('validate');
    },

    /**
     * Run the KerML constraint/requirement checker and surface every result in
     * the Problems list: satisfied → info, violated → warning, unknown → info,
     * each navigable to its owning constraint. One that could not be evaluated
     * carries the validator's code and sentence, so its class in the tab is the
     * one Validate gives it (about the tool), and a satisfied one stays about
     * the design. Structural validation findings
     * are kept, but the validator's own `constraint-violation` and
     * `target-by-specialisation` rows are dropped here to avoid double-listing
     * the constraints we re-report in full.
     *
     * A target over a valueless measure (`Common::m >= 0.9`) also gets one row
     * per context that specialises the measure, right after its own row and
     * worded as the validator words it — `LA::m = 0.78 misses Common::t (…)` —
     * navigable to the specialiser, the estimate the row is about.
     */
    runConstraintCheck() {
      startAnalysis('check');
    },

    /**
     * Simulate the active behavior and surface its trace in the Problems list as
     * navigable info rows (each row selects the underlying action/state element),
     * above the rows about the model, which stay: a violated requirement is still violated.
     *
     * Target selection: the current selection when it is itself a runnable action
     * flow or state machine; otherwise the first candidate matching the active
     * view (a state machine for the 'state' view, an action flow for the 'action'
     * view), falling back to any runnable behavior. State machines are driven with
     * the trigger alphabet discovered on their transitions. Uses
     * {@link executionReport} (which runs the semantics engine) so the console/UI
     * and the REST `/analytics/execution` route show identical traces.
     */
    simulate() {
      stopAnalysis(); // its rows would replace these
      flushRecompute(); // the edit's text first, as `startAnalysis`
      const { model, activeView, selectionId } = get();
      let report;
      try {
        report = executionReport(model);
      } catch (err) {
        console.error('simulate failed', err);
        set({
          diagnostics: [
            ...standingParseRows(model),
            { id: 'simulate#err', ruleId: 'simulate', severity: 'error', message: 'Simulation failed.' },
            ...modelRows(get().diagnostics),
          ],
        });
        return;
      }
      const { actionFlows, stateMachines } = report;

      // Prefer an exact selection match, then the active view's kind, then any.
      let flow = selectionId ? actionFlows.find((f) => f.action.id === selectionId) : undefined;
      let machine = selectionId
        ? (stateMachines.find((m) => m.stateMachine.id === selectionId) ?? stateMachines.find((m) => m.stateMachine.id === machineHolding(model, selectionId)))
        : undefined; // a state in a machine is run with its machine, never alone
      if (!flow && !machine) {
        if (activeView === 'state') machine = stateMachines[0];
        else if (activeView === 'action') flow = actionFlows[0];
        else {
          flow = actionFlows[0];
          if (!flow) machine = stateMachines[0];
        }
      }

      let diags: Diagnostic[];
      if (machine && (activeView === 'state' || !flow)) {
        diags = stateMachineDiagnostics(model, machine);
      } else if (flow) {
        diags = actionFlowDiagnostics(flow);
      } else if (machine) {
        diags = stateMachineDiagnostics(model, machine);
      } else {
        diags = [
          {
            id: 'simulate#none',
            ruleId: 'simulate',
            severity: 'info',
            message: 'Nothing to simulate: no runnable action flow or state machine in the model.',
          },
        ];
      }
      set({ diagnostics: [...standingParseRows(model), ...diags, ...modelRows(get().diagnostics)] });
    },

    /**
     * Solve the model's numeric parametric constraints and evaluate its measures
     * of effectiveness ({@link analysisReport}, which runs the semantics solver),
     * surfacing the solved values / MoE results in the Problems list as navigable
     * info rows (each selects its underlying feature), above the rows about the model. Drives the parametric
     * view's "Solve" affordance and mirrors the REST `/analytics/analysis` route.
     */
    solveParametric() {
      startAnalysis('solve');
    },

    /* ── Interactive simulation (Phase 2) ── */

    simStart(id) {
      const { model } = get();
      let targetId = id ?? get().simTargetId ?? null;
      if (!targetId || !semIsSimulatable(model, targetId)) {
        targetId = outermostSimulatable(model);
      }
      if (!targetId) {
        set({
          simSession: null,
          simTargetId: null,
          simTrace: [],
          simIndex: 0,
          simActiveStates: [],
          simPlaying: false,
        });
        return;
      }
      // A fresh session over the LIVE model (not the cached SDK api, which can
      // hold a stale model after new/open). Its constructor captures sample 0.
      const session = new SimulationSession(model, targetId, { solve: get().simSolve });
      const last = session.trace[session.trace.length - 1];
      set({
        simSession: session,
        simTargetId: targetId,
        // A FRESH array reference each capture so trace-keyed memos recompute
        // (SimulationSession.trace returns its live, in-place-mutated samples).
        simTrace: session.trace.slice(),
        simIndex: session.trace.length - 1,
        simActiveStates: last ? last.activeStates.slice() : [],
        simPlaying: false,
      });
    },

    simInject(event) {
      const { simSession: s, simTargetId, model } = get();
      if (!s) return;
      if (!simTargetId || !model.has(simTargetId)) return void get().simStop(); // target gone
      const sample = s.inject(event);
      set({ simTrace: s.trace.slice(), simIndex: sample.index, simActiveStates: sample.activeStates.slice() });
    },

    simAdvance(dt = 1) {
      const { simSession: s, simTargetId, model } = get();
      if (!s) return;
      if (!simTargetId || !model.has(simTargetId)) return void get().simStop(); // target gone
      const sample = s.advance(dt);
      set({ simTrace: s.trace.slice(), simIndex: sample.index, simActiveStates: sample.activeStates.slice() });
    },

    simToNextWait() {
      const { simSession: s, simTargetId, model } = get();
      if (!s) return false;
      if (!simTargetId || !model.has(simTargetId)) return (get().simStop(), false); // target gone
      const sample = s.toNextWait();
      if (sample === undefined) return false;
      set({ simTrace: s.trace.slice(), simIndex: sample.index, simActiveStates: sample.activeStates.slice() });
      return true;
    },

    simSeek(index) {
      const t = get().simTrace;
      if (t.length === 0) return;
      const i = Math.max(0, Math.min(index, t.length - 1));
      set({ simIndex: i, simActiveStates: t[i].activeStates.slice() });
    },

    simReset() {
      const { simSession: s, simTargetId, model } = get();
      if (!s) return;
      if (!simTargetId || !model.has(simTargetId)) return void get().simStop(); // target gone
      const s0 = s.reset();
      set({
        simTrace: s.trace.slice(),
        simIndex: s0.index,
        simActiveStates: s0.activeStates.slice(),
        simPlaying: false,
      });
    },

    simSetPlaying(playing) {
      set({ simPlaying: playing });
    },

    simSetSolve(on) {
      set({ simSolve: on });
      const { simSession, simTargetId, simTrace } = get();
      if (!simSession || !simTargetId) return;
      // Rebuild the driving script from the current trace so toggling solve mode
      // REPLAYS the run (a fresh session with the new mode) instead of losing it.
      const script = simTrace.slice(1).map((s, i) => {
        const step: { event?: string; advance?: number } = {};
        if (s.event) step.event = s.event;
        const dt = s.clock - simTrace[i].clock;
        if (dt > 0) step.advance = dt;
        return step;
      });
      get().simStart(simTargetId); // fresh session in the new solve mode (captures sample 0)
      const s = get().simSession;
      if (s && script.length > 0) {
        s.run(script);
        const last = s.trace[s.trace.length - 1];
        set({
          simTrace: s.trace.slice(),
          simIndex: s.trace.length - 1,
          simActiveStates: last ? last.activeStates.slice() : [],
        });
      }
    },

    simStop() {
      set({
        simSession: null,
        simTargetId: null,
        simTrace: [],
        simIndex: 0,
        simActiveStates: [],
        simPlaying: false,
      });
    },

    setTextBuffer(text) {
      const { model, textBuffer, textDirty, serializeError } = get();
      // Typing begins over the model's own text: remember it (see typedFrom).
      // Not over a text the model did not write — typed before, kept by a
      // faulted apply, the last one a refusing serializer could write — nor
      // while an edit's recompute is still to replace it.
      if (!textDirty) {
        typedFrom =
          serializeError === null && !recomputePending() ? { text: textBuffer, model, modelRev: model.rev } : null;
      }
      // User keystrokes supersede a pending FORCED recompute (from a just-made
      // canvas/tree edit): downgrade it so it refreshes diagnostics/diagram but
      // no longer overwrites the buffer the user is now typing into (Fable D3).
      recomputePendingForce = false;
      // Typed back to that text, the model unchanged since: nothing typed
      // stands, and an edit through the SDK or by a peer shows in the text.
      const typedBack =
        typedFrom !== null && text === typedFrom.text && typedFrom.model === model && typedFrom.modelRev === model.rev;
      set({ textBuffer: text, textDirty: !typedBack });
    },

    applyText() {
      // While the model cannot be written, the buffer is the LAST text that
      // could be written — an older model. Parsing it here would replace the
      // live model with a text that never described it, on one click, silently.
      // A buffer the user has EDITED is a different thing: applying it is their
      // explicit intent and it is the way out of the state, so the refusal is
      // only over the buffer nobody typed into.
      if (get().serializeError !== null && !get().textDirty) return;
      applyParsed(parseModel(get().textBuffer));
    },

    regenerateText() {
      set(textView(get().model, get().textBuffer));
    },

    /* ───────────────────────────── Projects ───────────────────────────── */

    newProject(name = 'NewModel') {
      stopAnalysis(); // of the model this replaces
      if (get().simSession) get().simStop(); // a new model orphans the sim target
      const { model } = get();
      pushUndo({ pins: true });
      get().driveDetach(); // the attached Drive file no longer holds this model
      forgetParseResult(); // the new model did not come from the open text
      takeDownLibraryNote(true); // it names an element of the model replaced
      workOn();
      // Clear the USER model but keep the already-loaded standard library in
      // place (so `mass : Real` still resolves in the fresh project, and an
      // undo of New restores the prior user model beside the same library — C6).
      model.resetPreserving(EMPTY_SNAPSHOT, isLibraryEl);
      const root = model.create('Package', { declaredName: name });
      set((s) => ({
        projectName: name,
        ...singleSel(root.id),
        expandedIds: new Set([root.id]),
        queryResult: null,
        diagramPins: {}, // a fresh layout; Undo puts the old boxes back
        rev: s.rev + 1,
      }));
      afterMutation();
      // A new, empty model has nothing to lose: the next New, Open or Import
      // does not ask about it.
      set({ savedText: savedTextNow(), savedPins: pinsMark({}), savedIn: null });
    },

    async saveProject(name, opts = {}) {
      const { model, projectName } = get();
      const target = name ?? projectName;
      const project = inHand;
      const stamp = newStamp();
      // Saved as of the click: the text is the model's as it is written, and
      // an edit made while the browser stores it reads unsaved. A command that
      // would replace the model meanwhile waits for the browser's answer
      // (`browserSaving`).
      const before = get().savedText;
      const pinsBefore = get().savedPins;
      const inVersionsBefore = get().savedInVersions;
      const inBefore = get().savedIn;
      const mark = { saved: savedTextNow() };
      set({ savedText: mark.saved, savedPins: pinsMark(get().diagramPins), savedInVersions: false, savedIn: 'browser' });
      savesBeingStored.add(mark);
      // The boxes moved by hand go beside the model, as of the click too;
      // the text knows nothing of them.
      const data = withStamp(withPins(model.toJSON(), get().diagramPins), stamp);
      const own = project.name === target && project.stamp !== null;
      // A copy this page is still storing is this project's own too.
      const over = opts.over !== undefined ? [opts.over] : [...(own ? [project.stamp!] : []), ...(project.storing ?? [])];
      project.storing = [...(project.storing ?? []), stamp];
      const storing = (async (): Promise<void> => {
        try {
          await projectStore.saveProject(target, data, { over });
          project.name = target;
          project.stamp = stamp;
          project.outsideRoom = false;
        } catch (err) {
          // The browser refused to store it, or holds another copy: it is not saved after all.
          if (get().savedText === mark.saved) {
            set({ savedText: before, savedPins: pinsBefore, savedInVersions: inVersionsBefore, savedIn: inBefore });
          }
          if (err instanceof ProjectInTheWay && project === inHand) await askSaveOver(err, own ? 'changed' : project.outsideRoom === true ? 'room' : 'other');
          throw err;
        } finally {
          project.storing = project.storing?.filter((s) => s !== stamp);
          savesBeingStored.delete(mark);
        }
        // Not of a model that took its place while the browser stored it (a script's call; the app's commands wait).
        if (project === inHand) set({ projectName: target });
      })();
      const settled = storing.then(
        () => true,
        () => false,
      );
      browserSaving = settled;
      void settled.then(() => {
        if (browserSaving === settled) browserSaving = null;
      });
      await storing;
    },

    async loadProject(name) {
      const data = await projectStore.loadProject(name);
      if (!data) throw new Error(`No such project: ${name}`);
      stopAnalysis(); // of the model this replaces
      const { model } = get();
      pushUndo({ pins: true });
      get().driveDetach(); // the attached Drive file no longer holds this model
      forgetParseResult(); // the loaded model did not come from the open text
      takeDownLibraryNote(true);
      workOn({ name, stamp: stampOf(data) });
      model.reset(data);
      // Stored by this build or an earlier one, which listed a model in the order its elements were added: listed in
      // the order its text gives it, as a terminal over the text it saves reads it (`Model.adoptSerialOrder`).
      model.adoptSerialOrder({ whole: true });
      set((s) => ({
        projectName: name,
        ...rootSelection(model),
        expandedIds: new Set(userRootIds(model)),
        queryResult: null,
        // The boxes saved with it; a project saved before they were kept has
        // none, and lays out afresh.
        diagramPins: pinsOf(data) ?? {},
        rev: s.rev + 1,
      }));
      afterMutation();
      // The project as stored: what this browser holds.
      set((s) => ({ savedText: savedTextNow(), savedPins: pinsMark(s.diagramPins), savedIn: 'browser' }));
      // (Re)load the library when the saved project predates library support
      // (a no-op merge when it already carries one) and bind references — done
      // asynchronously so a large library never blocks the load.
      void loadStandardLibraryAsync();
    },

    async listProjects() {
      return projectStore.listProjects();
    },

    /* ───────────────────────────── Import / export ────────────────────── */

    importModel(text, fmt) {
      if (get().simSession) get().simStop(); // importing replaces the model → orphans the sim target
      cancelRecompute();
      const { model } = get();
      const result = ioImportModel(text, fmt);
      forgetParseResult(); // an import carries no retractable parse result
      takeDownLibraryNote(true);
      pushUndo({ pins: true });
      get().driveDetach(); // the attached Drive file no longer holds this model
      workOn();
      withCommandMutation(() => {
        model.reset(result.model.toJSON());
        // A model JSON or an element graph lists the model in whatever order it was written in; a parse is in the
        // text's own order already (`Model.adoptSerialOrder`).
        if (fmt !== 'sysml') model.adoptSerialOrder({ whole: true });
      });
      if (fmt === 'sysml') readWithFaults(model, result.diagnostics ?? [], null);
      const parseDiags = (result.diagnostics ?? []).map(parseDiagToDiagnostic);
      set((s) => ({
        diagnostics: [...parseDiags, ...safeValidate(model)],
        projectName: deriveProjectName(model),
        ...rootSelection(model),
        expandedIds: new Set(userRootIds(model)),
        queryResult: null,
        diagramPins: {}, // a file carries no boxes; Undo puts the old ones back
        ...textView(model, s.textBuffer),
        rev: s.rev + 1,
      }));
      void get().rebuildDiagram();
      // Merge the standard library (when the import didn't carry one) and bind
      // the imported model's type references against it — asynchronously.
      void loadStandardLibraryAsync();
    },

    importFmi(xml) {
      const parsed = parseModelDescription(xml);
      const why = notImported(parsed);
      if (why !== undefined) {
        stopAnalysis(); // its rows would replace this one
        // Not a real FMI modelDescription — don't silently create a junk block.
        set({
          diagnostics: [
            ...standingParseRows(get().model),
            {
              id: 'fmi-import#invalid',
              ruleId: 'fmi-import',
              severity: 'error',
              message: why,
            },
            ...modelRows(get().diagnostics),
          ],
        });
        return;
      }
      const { model } = get();
      const typed = typedTextFirst([]);
      const redoBefore = get().redoStack;
      try {
        pushUndo();
        const id = importFmiBlock(model, parsed); // ADDS a block (does not replace)
        set(singleSel(id));
        afterMutation(typed === 'kept');
        if (parsed.notRead.length > 0) {
          const message = `Not imported: ${parsed.notRead.map((n) => `${n.name} (${n.why})`).join(', ')}.`;
          set((s) => ({ diagnostics: [...s.diagnostics, { id: 'fmi-import#not-read', ruleId: 'fmi-import', severity: 'warning', message, elementId: id }] }));
        }
      } catch (err) {
        console.error('FMI import failed', err);
        endEdit();
        set((s) => ({ undoStack: s.undoStack.slice(0, -1), redoStack: redoBefore }));
      }
    },

    exportModel(fmt) {
      const { model, projectName } = get();
      let text: string;
      try {
        text = ioExportModel(model, fmt);
      } catch (err) {
        // The SysML export runs the same serializer as the Text view, so it can
        // refuse for the same reason — and this is called straight from a
        // Toolbar click handler and a command, neither of which has anywhere to
        // catch a throw (the app has no error boundary). Record the refusal
        // where the Text view shows it, export nothing, and let the Problems
        // panel name the offending element.
        console.error('export failed', err);
        set({ serializeError: serializeRefusal(err) });
        return '';
      }
      const { filename, mime } = exportTarget(fmt, projectName);
      try {
        downloadText(filename, text, mime);
      } catch (err) {
        // No DOM (e.g. unit test) — still return the serialized text.
        console.error('downloadText failed', err);
      }
      return text;
    },

    /* ────────────────────────────── Query ─────────────────────────────── */

    runQuery(query) {
      const result = evaluateQuery(get().model, query);
      set({ queryResult: result });
      return result;
    },

    /* ─────────────────────────── Collaboration ────────────────────────── */

    connectCollab(room, url, token) {
      // Reconnecting: always tear down any prior session first (idempotent).
      get().disconnectCollab();
      const trimmed = roomName(room).trim();
      if (!trimmed) return;
      const secret = token?.trim() || (new URLSearchParams(room.split('?')[1] ?? '').get('token') ?? '');
      const { collab } = get();
      const useUrl = (url && url.trim()) || collab.url || 'ws://localhost:1234';
      if (!url?.trim() && useUrl !== collab.agreed && relayOf(useUrl) !== null && !/^wss?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(relayOf(useUrl)!)) {
        set((s) => ({ collab: { ...s.collab, invite: { room: trimmed, url: useUrl, ...(secret ? { secret } : {}) } } }));
        return;
      }
      set((s) => ({ collab: { ...s.collab, invite: null, refused: false, agreed: useUrl } }));
      const self = collab.self;

      let doc: Y.Doc;
      let conn: CollabConnection;
      try {
        doc = new Y.Doc();
        conn = collabConnect(doc, { url: useUrl, room: trimmed, user: self, ...(secret ? { token: secret } : {}) });
      } catch (err) {
        console.error('connectCollab failed', err);
        sayLibraryNote(DRIVE_MESSAGES.roomNotJoined(trimmed));
        return;
      }

      // Awareness → peers: whenever presence changes, re-read remote peers and
      // bump `rev` so model-backed panels (Explorer remote-selection rings) refresh.
      const onAwareness = () => {
        set((s) => ({
          collab: { ...s.collab, peers: readPeers(conn.awareness) },
          rev: s.rev + 1,
        }));
      };
      conn.awareness.on('change', onAwareness);

      let open = Boolean((conn.provider as { wsconnected?: boolean }).wsconnected);
      let answers = true;
      const rt: CollabRuntime = { doc, binding: null, conn, onAwareness, onStatus: () => {}, unsubscribe: [] };
      collabRuntime = rt;

      // Transport status → connected flag. Connected — again, after the relay
      // was out of reach — the room's peers change the model from now on: a
      // Drive file attached meanwhile lets go of it, as joining does below
      // (the Drive commands refuse to attach one while connected).
      const showConnected = (): void => {
        const connected = open && answers && rt.binding !== null;
        if (connected === get().collab.connected) return;
        set((s) => ({ collab: { ...s.collab, connected } }));
        if (connected) get().driveDetach();
      };
      rt.onStatus = (e: { status: string }) => {
        open = e.status === 'connected';
        showConnected();
      };
      conn.provider.on('status', rt.onStatus);
      rt.unsubscribe.push(
        watchRelay(conn, (now) => {
          answers = now;
          showConnected();
        }),
      );
      // 1008: the relay does not know the secret. Asking again every few seconds would not change that.
      conn.provider.on('connection-close', (e: { code?: number } | null) => {
        if (e?.code !== 1008) return;
        conn.provider.disconnect();
        open = false;
        set((s) => ({ collab: { ...s.collab, connected: false, refused: true, ...(rt.binding === null ? { phase: undefined } : {}) } }));
      });

      /** The model on screen becomes the room's: the model the room holds, or, in an empty room, the one on screen. */
      const enter = (): void => {
        if (rt !== collabRuntime || rt.binding !== null) return;
        const { model } = get();
        const theirs = docHoldsModel(doc);
        // The project on screen joined this room before: the room's model is that project, further on.
        const same = theirs && userRootIds(model).some((id) => doc.getMap('elements').has(id));
        if (theirs) flushRecompute(); // whether the model is saved is read off its text
        const own = theirs ? model.toJSONWhere(isUserEl) : null;
        const [kept, nameBefore] = [saveState(get()), inHand.name ?? get().projectName];
        if (theirs) {
          stopAnalysis(); // of the model this replaces
          if (get().simSession) get().simStop();
          forgetParseResult();
          takeDownLibraryNote(true);
        }
        try {
          rt.binding = bindModelToDoc(model, doc, {
            onUnread: (ids) => {
              set((s) => ({ collab: { ...s.collab, unread: ids.length } }));
            },
            onError: (err) => {
              console.error('collab: a change of the room could not be taken in', err);
              // Out of the transport's own call first.
              queueMicrotask(() => {
                if (rt !== collabRuntime) return;
                get().disconnectCollab();
                sayLibraryNote(DRIVE_MESSAGES.roomLeft(trimmed));
              });
            },
          });
        } catch (err) {
          console.error('collab: the room could not be joined', err);
          if (own !== null) withCommandMutation(() => model.resetPreserving(own, isLibraryEl));
          get().disconnectCollab();
          sayLibraryNote(DRIVE_MESSAGES.roomNotJoined(trimmed));
          return;
        }
        // The room's peers change the model from now on: the attached Drive file
        // can no longer be said to hold it.
        get().driveDetach();
        if (own !== null) {
          // The copy this browser holds is of the model before: where that had anything the room's has not, it is another
          // version, and Save asks before it replaces it.
          const without = same && !holdsAllOf(model, own);
          const more = model.toJSONWhere(isUserEl).elements.length - own.elements.length;
          if (!same) workOn();
          else if (without) workOn({ name: null, stamp: null, outsideRoom: true });
          const root = userRootIds(model).map((id) => model.get(id)).find((el) => el?.declaredName);
          set((s) => ({
            ...(same ? {} : { projectName: root?.declaredName ?? s.projectName, diagramPins: {}, savedIn: null }),
            ...rootSelection(model),
            expandedIds: new Set(userRootIds(model)),
            queryResult: null,
            // Of the model before, and of an Undo that is not there any more.
            drive: s.drive.notice?.kind === 'info' ? { ...s.drive, notice: null } : s.drive,
            // What stood before is another model: an Undo to it would put it over the room's, for everyone there.
            undoStack: [],
            redoStack: [],
            rev: s.rev + 1,
          }));
          afterMutation();
          if (!same) {
            set((s) => ({ savedText: savedTextNow(), savedPins: pinsMark(s.diagramPins) }));
            sayLibraryNote(DRIVE_MESSAGES.roomModelOpened(trimmed, nameBefore, kept));
          } else if (without) sayLibraryNote(DRIVE_MESSAGES.roomVersionOpened(trimmed, nameBefore, kept));
          else if (more > 0) sayLibraryNote(DRIVE_MESSAGES.roomHasMore(trimmed, nameBefore, more));
        }

        // Remote CRDT applies mutate the shared Model directly (via the doc→model
        // observer inside bindModelToDoc) WITHOUT going through a store command, so
        // they never bump `rev`. Subscribe to the model so any change — local OR
        // remote — refreshes the model-backed panels (Explorer tree, Properties,
        // remote-selection rings). Cheap (a counter bump); the doc observer batches
        // each remote update into a single model transaction → one event batch here.
        rt.unsubscribe.push(
          model.subscribe(() => {
            // A remote (or non-command) change may have removed a selected element;
            // re-validate so `selectionIds`/`selectionId` never retain a dead id.
            // Preserve a deliberately-empty selection (don't force-select a root),
            // and rely on validSelection's identity-stable no-op path to avoid churn.
            set((s) =>
              s.selectionId == null && s.selectionIds.length === 0
                ? { rev: s.rev + 1 }
                : { rev: s.rev + 1, ...validSelection(s, model) },
            );
            // Remote (or local-non-command) applies changed the model → refresh the
            // derived views too, coalesced. `false`: never clobber unapplied text
            // edits (C5/L6 — replaces the old TextEditor regenerate-on-rev effect).
            // Suppressed while a command owns its derived state (D2).
            if (!autoRecomputeSuppressed) scheduleRecompute(false);
            // No command of this page's is under way: the change is a peer's.
            if (!autoRecomputeSuppressed && !editOpen) {
              changesOfRoom++;
              if (typedTextUnapplied()) peerOverTyped = true;
            }
          }),
        );
        set((s) => ({ collab: { ...s.collab, phase: 'in' }, rev: s.rev + 1 }));
        showConnected();
      };

      // Nothing of the model goes into the room before the page knows what the room holds. A room that holds a model
      // opens it here, and a page that put its own beside it gave everyone both. So it waits for the relay's first answer
      // and for this browser's copy of the room, which may have changes the relay never got; for the copy alone where the
      // relay does not answer. Work begun meanwhile is asked about, as before joining.
      const { model: before, textBuffer: textBefore, undoStack: undoBefore } = get();
      let copyRead = conn.persistence === null;
      let synced = (conn.provider as { synced?: boolean }).synced === true;
      let waited = false;
      let asked = false;
      const look = (): void => {
        if (rt !== collabRuntime || rt.binding !== null || asked) return;
        const theirs = docHoldsModel(doc);
        if (!copyRead || !(synced || (waited && theirs))) return;
        const now = get();
        if (theirs && (now.model !== before || now.undoStack !== undoBefore || now.textBuffer !== textBefore)) {
          asked = true;
          now.driveGuard('Join room', 'dirty', enter);
        } else enter();
      };
      set((s) => ({
        collab: {
          ...s.collab,
          room: trimmed,
          url: useUrl,
          connected: false,
          phase: 'joining',
          unread: 0,
          peers: readPeers(conn.awareness),
        },
        rev: s.rev + 1,
      }));
      // Publish our current selection to peers immediately.
      setLocalSelection(conn.awareness, get().selectionId);
      conn.provider.on('sync', (is: boolean) => {
        synced ||= is;
        look();
      });
      void conn.offlineCopyRead?.then(() => {
        copyRead = true;
        look();
      });
      if (conn.persistence !== null) {
        setTimeout(() => {
          waited = true;
          look();
        }, RELAY_FIRST_ANSWER_MS);
      }
      look();
    },

    disconnectCollab() {
      const rt = collabRuntime;
      collabRuntime = null;
      if (rt) {
        for (const stop of rt.unsubscribe) {
          try {
            stop();
          } catch {
            /* ignore */
          }
        }
        try {
          rt.conn.awareness.off('change', rt.onAwareness);
        } catch {
          /* ignore */
        }
        try {
          (rt.conn.provider as { off?: (ev: string, cb: unknown) => void }).off?.('status', rt.onStatus);
        } catch {
          /* ignore */
        }
        try {
          rt.conn.disconnect();
        } catch {
          /* ignore */
        }
        try {
          rt.binding?.unbind();
        } catch {
          /* ignore */
        }
        try {
          rt.doc.destroy();
        } catch {
          /* ignore */
        }
      }
      set((s) => ({
        collab: { ...s.collab, connected: false, phase: undefined, unread: 0, peers: [] },
        rev: s.rev + 1,
      }));
    },

    /* ─────────────────────────── Version control ──────────────────────── */

    /**
     * Repopulate the Versions UI from {@link ModelApi.repository}: the branch
     * list and the commit history of the current branch. Seeds `currentBranchId`
     * to the repository's `main` branch on first call (this is also what triggers
     * lazy repository seeding).
     */
    refreshVersions() {
      const { api } = get();
      const repo = api.repository; // seeds the working project on first access
      const branchId = get().currentBranchId || api.branchId;
      set({
        currentBranchId: branchId,
        branches: repo.listBranches(api.projectId),
        commits: repo.listCommits(api.projectId, branchId),
      });
    },

    /**
     * Snapshot the live working model as a new immutable Commit on the current
     * branch (advancing its head), then refresh the Versions UI. The api/server
     * stay bound to the same live model.
     */
    commitVersion(description) {
      const { api } = get();
      const repo = api.repository;
      const branchId = get().currentBranchId || api.branchId;
      const count = repo.listCommits(api.projectId, branchId).length;
      const commit = repo.commit(api.projectId, branchId, get().model, description ?? `Snapshot ${count}`);
      get().refreshVersions();
      inHandOfCommit.set(commit.id, inHand);
      // Of a text with a syntax error the commit holds what could be read, and not the rest: nothing is held by it.
      const reading = readingOf(get().model);
      if (reading !== null) {
        readingOfCommit.set(commit.id, reading);
        return;
      }
      // The commit holds the model for this session, as a save does: a branch
      // switch, or New, loses nothing switching back to this branch restores.
      // Not the tab, though: the repository goes with it (`savedInVersions`).
      versionsHold();
    },

    /**
     * Branch from the current branch's head, then switch the UI to the new
     * branch. The working model is unchanged (the new head is the same commit).
     */
    createBranchCmd(name) {
      const { api } = get();
      const repo = api.repository;
      const from = get().currentBranchId || api.branchId;
      const head = repo.getBranch(from)?.headCommitId;
      const branch = repo.createBranch(api.projectId, name, head);
      set({ currentBranchId: branch.id });
      get().refreshVersions();
    },

    /**
     * Switch the current branch and load THAT branch's head into the live
     * working model (via `model.reset`, keeping api/server bound), then refresh
     * the diagram / text / validation. Re-merges the standard library
     * asynchronously (a no-op when the snapshot already carries one).
     */
    switchBranch(branchId) {
      const { api, model } = get();
      const branch = api.repository.getBranch(branchId);
      if (!branch) return;
      if (get().simSession) get().simStop(); // switching branches replaces the model
      cancelRecompute();
      pushUndo({ name: true });
      get().driveDetach(); // another branch's model is not what the attached Drive file holds
      forgetParseResult(); // the branch head did not come from the open text
      takeDownLibraryNote(true);
      // A commit of another project of this session is that project again; the first one, and a merge's, are of this one.
      workOn(inHandOfCommit.get(branch.headCommitId) ?? inHand);
      withCommandMutation(() => {
        model.reset(api.repository.getModelAtCommit(branch.headCommitId).toJSON());
        // A commit lists the model as it stood when it was made (`Model.adoptSerialOrder`).
        model.adoptSerialOrder({ whole: true });
      });
      const reading = readingOfCommit.get(branch.headCommitId);
      faultyReading = reading === undefined ? null : { ...reading, model, parse: null, modelRev: model.rev, roots: userRootIds(model) };
      set((s) => ({
        currentBranchId: branchId,
        diagnostics: safeValidate(model),
        ...textView(model, s.textBuffer),
        projectName: deriveProjectName(model),
        ...rootSelection(model),
        expandedIds: new Set(userRootIds(model)),
        queryResult: null,
        rev: s.rev + 1,
      }));
      // The branch head holds the text it loaded: nothing unsaved there. The boxes
      // stay as they were, and unsaved: a branch head holds none.
      if (faultyReading === null) versionsHold();
      void get().rebuildDiagram();
      get().refreshVersions();
      void loadStandardLibraryAsync();
    },

    /**
     * Three-way merge `sourceBranchId` (theirs) into `targetBranchId` (ours) via
     * the repository engine. Stores the result (merge-commit id + per-element
     * conflicts). On a resolving strategy that produced a commit, also switch to
     * the target branch and load the merge-commit model into the live workspace.
     */
    mergeBranchesCmd(sourceBranchId, targetBranchId, strategy) {
      const { api } = get();
      const result = api.repository.mergeBranches(api.projectId, sourceBranchId, targetBranchId, {
        strategy,
      });
      set({
        mergeResult: {
          commitId: result.commit?.id,
          conflicts: result.conflicts,
        },
      });
      if (result.applied && result.commit) {
        // Target head now points at the merge commit; switchBranch loads it.
        get().switchBranch(targetBranchId);
      } else {
        get().refreshVersions();
      }
    },

    /* ──────────────────────────── Undo / redo ─────────────────────────── */

    undo() {
      if (get().undoStack.length === 0) return;
      takeDownLibraryNote();
      if (typedTextUnapplied() && forcedRecomputePending()) flushRecompute();
      if (typedTextUnapplied() && changesOverTyped === 0) return undoTyping();
      // Typed text a change was made over stays: the change is what goes.
      const typed = typedTextUnapplied();
      const { model, undoStack, redoStack } = get();
      cancelRecompute();
      const snapshot = undoStack[undoStack.length - 1];
      // A step that replaced the hand-placed boxes (New, Open, Import) puts
      // them back, and its Redo the ones that replaced them.
      const pins = pinsOf(snapshot);
      const name = projectNameOf(snapshot);
      const user = model.toJSONWhere(isUserEl);
      const current =
        pins || name !== undefined
          ? withPins(user, pins ? get().diagramPins : undefined, name === undefined ? undefined : get().projectName)
          : user;
      keepReadingOf(current, model);
      inHandOfSnapshot.set(current, inHand);
      roomChangesAtSnapshot.set(current, changesOfRoom);
      withCommandMutation(() => model.resetPreserving(snapshot, isLibraryEl));
      faultyReading = readingOfSnapshot.get(snapshot) ?? null; // what the model put back was
      workOn(inHandOfSnapshot.get(snapshot) ?? inHand);
      set((s) => ({
        undoStack: undoStack.slice(0, -1),
        redoStack: [...redoStack, current].slice(-UNDO_LIMIT),
        diagnostics: safeValidate(model),
        ...(typed ? {} : textView(model, s.textBuffer)),
        ...(name === undefined ? {} : { projectName: name }),
        ...validSelection(s, model),
        ...(pins ? { diagramPins: pins } : {}),
        rev: s.rev + 1,
      }));
      if (typed && --changesOverTyped === 0) typedOverModelAgain();
      if (modelIsRooms() && roomChangesAtSnapshot.get(snapshot) !== changesOfRoom) sayLibraryNote(DRIVE_MESSAGES.roomUndone('Undo'));
      void get().rebuildDiagram();
    },

    redo() {
      if (get().redoStack.length === 0) return;
      takeDownLibraryNote();
      if (typedTextUnapplied() && forcedRecomputePending()) flushRecompute();
      const typed = typedTextUnapplied();
      const { model, undoStack, redoStack } = get();
      const snapshot = redoStack[redoStack.length - 1];
      const step = typedSteps.get(snapshot);
      if (step !== undefined) {
        // Text typed since stands, and is not replaced.
        if (!typed) redoTyping(step);
        set({ redoStack: redoStack.slice(0, -1) });
        return;
      }
      cancelRecompute();
      const pins = pinsOf(snapshot);
      const name = projectNameOf(snapshot);
      const user = model.toJSONWhere(isUserEl);
      const current =
        pins || name !== undefined
          ? withPins(user, pins ? get().diagramPins : undefined, name === undefined ? undefined : get().projectName)
          : user;
      keepReadingOf(current, model);
      inHandOfSnapshot.set(current, inHand);
      roomChangesAtSnapshot.set(current, changesOfRoom);
      withCommandMutation(() => model.resetPreserving(snapshot, isLibraryEl));
      faultyReading = readingOfSnapshot.get(snapshot) ?? null; // what the model put back was
      workOn(inHandOfSnapshot.get(snapshot) ?? inHand);
      set((s) => ({
        redoStack: redoStack.slice(0, -1),
        undoStack: [...undoStack, current].slice(-UNDO_LIMIT),
        diagnostics: safeValidate(model),
        ...(typed ? {} : textView(model, s.textBuffer)),
        ...(name === undefined ? {} : { projectName: name }),
        ...validSelection(s, model),
        ...(pins ? { diagramPins: pins } : {}),
        rev: s.rev + 1,
      }));
      if (typed) changesOverTyped++;
      if (modelIsRooms() && roomChangesAtSnapshot.get(snapshot) !== changesOfRoom) sayLibraryNote(DRIVE_MESSAGES.roomUndone('Redo'));
      void get().rebuildDiagram();
    },
  };
});

/* ─────────────────────── Collaboration wiring (post-store) ───────────────── */

// The model on screen is watched whichever it is: a store given another model (a test, a script) settles its edits too.
useAppStore.subscribe((state) => watchModelImpl(state.model));

// Push the local selection to peers whenever it changes (drives remote-selection
// highlights on every collaborator's Explorer). Only active while connected.
let lastPushedSelection: ElementId | null = null;
useAppStore.subscribe((state) => {
  if (collabRuntime && state.selectionId !== lastPushedSelection) {
    lastPushedSelection = state.selectionId;
    try {
      setLocalSelection(collabRuntime.conn.awareness, state.selectionId);
    } catch (err) {
      console.error('collab: pushing selection failed', err);
    }
  }
});

// A page URL with a `room=` asks to join it (`CollabInvite`). It used to join at once: a link sent to someone then shared the
// model they opened next with whoever had made the link, at a relay it named.
{
  const { room, url } = collabDefaultsFromUrl();
  if (room !== null && room.trim() !== '' && relayOf(url) !== null) {
    useAppStore.setState((s) => ({ collab: { ...s.collab, invite: { room, url } } }));
  }
}

/**
 * Which link this page was opened with. A well-formed `?drive=` wins over
 * `?model=`/`?source=` — it is the more specific intent, and the linked model
 * would only be replaced by the Drive file — and says so once when both are
 * there. A malformed `?drive=` is no link at all, so it leaves `?model=` be.
 */
export function pageLinks(search?: string): {
  drive: DriveFileRef | null;
  model: LinkedModelParams;
} {
  const drive = driveLinkFromUrl(search);
  const model = linkedModelFromUrl(search);
  if (drive && model.model) {
    console.warn('the page names both ?drive= and ?model=; opening the Google Drive file');
    return { drive, model: { model: null, source: null } };
  }
  return { drive, model };
}

/**
 * Start the Drive slice: record the `?drive=` link — SYNCHRONOUSLY, before the
 * first render, so the loading gate holds for it as it does for `?model=` —
 * then read the deployment's `drive.json`. A deployment without one turns a
 * pending link `unsupported`, which drops the gate to the sample model; one
 * with it starts loading Google's sign-in script for the pending link.
 */
export async function bootDrive(
  link: DriveFileRef | null,
  pageHref: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  useAppStore.setState((s) => ({
    drive: { ...s.drive, configStatus: 'loading', link: link ? { ref: link, status: 'pending' } : null },
  }));
  const config = await loadDriveConfig(pageHref, { fetchImpl });
  useAppStore.setState((s) => ({
    drive: {
      ...s.drive,
      config,
      configStatus: config ? 'ready' : 'absent',
      link:
        !config && s.drive.link?.status === 'pending'
          ? { ...s.drive.link, status: 'unsupported' }
          : s.drive.link,
    },
  }));
  // A link waiting for its file starts loading Google's sign-in script NOW,
  // not at the click: the gate is the one sign-in entry point that exists
  // before any panel, and a script fetched inside the click could outlast the
  // click's permission to open the sign-in window.
  const { drive } = useAppStore.getState();
  if (drive.configStatus === 'ready' && drive.link?.status === 'pending') {
    void useAppStore.getState().drivePrepare();
  }
}

/** The page's links, read once (see {@link pageLinks}). */
const bootLinks = pageLinks();

// Google Drive (optional): the deployment's `drive.json` and a `?drive=` link.
// Gated like the other boot inputs — and on the build MODE as well, because
// unlike them it acts on EVERY load, not only when its parameter is present:
// under Vitest every unit file importing this module would otherwise fetch
// `drive.json` from jsdom's localhost on import. Under tests the slice stays
// `absent`; a test that needs it sets it explicitly.
if (
  typeof window !== 'undefined' &&
  (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE !== 'test'
) {
  void bootDrive(bootLinks.drive, window.location.href);
  const trackOnline = (): void =>
    useAppStore.setState((s) => ({ drive: { ...s.drive, online: navigator.onLine } }));
  trackOnline();
  window.addEventListener('online', trackOnline);
  window.addEventListener('offline', trackOnline);
}

// Open the model named by `?model=` (see src/ui/linked-model.ts). The status is
// set SYNCHRONOUSLY, before the first render, so the App's loading gate stays
// up until the linked model is in place. The fetch runs alongside the boot-time
// library load; the model is applied only once that load has settled, so the
// linked text replaces a fully initialized model, never one mid-merge.
{
  const { model: modelParam, source: sourceParam } = bootLinks.model;
  if (modelParam) {
    const base = window.location.href;
    const url = resolveHttpUrl(modelParam, base);
    const sourceUrl = sourceParam ? resolveHttpUrl(sourceParam, base) : null;
    const linked: LinkedModel = { url: url?.href ?? modelParam, source: sourceUrl?.href ?? null };
    useAppStore.setState({ linkedModel: { ...linked, status: 'loading' } });
    void (async () => {
      try {
        if (!url) throw new Error('only http(s) URLs or paths relative to this page are accepted');
        const text = await fetchLinkedModel(url);
        await whenLibraryReady();
        await openText(text, detectFormat(url.pathname, text));
        // The linked model is where this session starts: Undo must not step
        // back into the sample model it replaced, and — opened as it was
        // published — it has nothing unsaved.
        useAppStore.setState({
          undoStack: [],
          redoStack: [],
          linkedModel: { ...linked, status: 'loaded', projectName: useAppStore.getState().projectName },
          savedText: savedTextNow(),
          savedPins: pinsMark(useAppStore.getState().diagramPins),
          savedInVersions: false,
          savedIn: null,
        });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        console.error(`could not open linked model ${modelParam}: ${error}`);
        await whenLibraryReady();
        useAppStore.setState({ linkedModel: { ...linked, status: 'failed', error } });
      }
    })();
  }
}

/**
 * Replace the live model with a file's text, the way an OPENED file replaces
 * it, and resolve once that model has settled.
 *
 * `.sysml` takes the text path, not importModel: applyText keeps the parse
 * result, so the Problems panel is exactly what editing this text would show —
 * including retracting specialization warnings the library resolves, which an
 * import (no retained parse result) keeps standing. Anything else is imported.
 * Either way the replacement re-merges the library asynchronously, and this
 * waits for THAT load ({@link whenLibrarySettled}): afterwards the text buffer
 * and the diagnostics are final.
 *
 * Either way it lays out afresh, as Import does: a file carries no boxes moved
 * by hand, and those of the model it replaced are not its own, though the
 * apply alone would carry them over by name. Its Undo step puts them back.
 * It is another project, too ({@link workOn}) — but for the attached Drive
 * file read again (`sameProject`).
 *
 * There is deliberately no recompute after it. The refresh already rewrote the
 * buffer — or, with a parse error standing, kept the text as given and marked
 * it dirty — and a recompute rebuilds the diagnostics from validation alone,
 * erasing the parse rows the refresh kept on purpose.
 *
 * Callers wait for the BOOT library first (`whenLibraryReady`), so the text
 * replaces a fully initialized model, never one mid-merge.
 */
export async function openText(text: string, fmt: ModelFormat, opts: { sameProject?: boolean } = {}): Promise<void> {
  const st = useAppStore.getState();
  if (fmt === 'sysml') {
    st.setTextBuffer(text);
    st.applyText();
    // Once it applied (it pushed its Undo step), the file's model lays out
    // afresh, and the library note — about an element of the model it
    // replaced — comes down; an apply refused leaves the model, its boxes and
    // that note as they were.
    if (useAppStore.getState().undoStack !== st.undoStack) {
      // Named by its own first package, whatever the project before was saved as.
      useAppStore.setState((s) => ({ diagramPins: {}, projectName: deriveProjectName(s.model) }));
      takeDownLibraryNote(true);
      if (opts.sameProject !== true) workOn();
    }
  } else {
    st.importModel(text, fmt);
  }
  await whenLibrarySettled();
}

/** Resolve once the boot-time standard-library load has settled. */
function whenLibraryReady(): Promise<void> {
  if (useAppStore.getState().libraryReady) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useAppStore.subscribe((s) => {
      if (!s.libraryReady) return;
      unsubscribe();
      resolve();
    });
  });
}

/* ─────────────────────── Asynchronous standard-library load ──────────────── */

/**
 * The most recent `parseModel` result, kept so its warnings can be RETRACTED
 * once the library binder settles. Null whenever the live model did not come
 * from parsing text (an import, a loaded project).
 */
let lastParse: ParseResult | null = null;

/**
 * The exact buffer the last `applyText` parsed, with the model it made and that
 * model's own revision (`Model.rev`, which moves on every structural change
 * and on nothing else) — carried across the library merge, which adds the
 * library and binds references but leaves the user's model as the text made
 * it. Any other change (an edit, an undo, an import, a load, a remote
 * transaction) moves `Model.rev`, and the model is no longer that text's.
 *
 * Not the store's `rev`: that one also moves for what never touches the model
 * — every collab presence change, every refresh — and with a collab session
 * connected, for each event batch of the merge itself. See
 * {@link lastAppliedText}.
 */
let lastApplied: { text: string; model: Model; modelRev: number } | null = null;

/**
 * The Text view's text when typing in it began — the model's own text then —
 * with that model and its revision. A buffer typed back to it (a character
 * typed and deleted, the textarea's own Undo) holds nothing typed, as long as
 * the model has not changed since: `setTextBuffer` clears `textDirty`, so an
 * edit through the SDK, a peer's edit and Save treat it as the model's text,
 * not as text typed and not applied. Once the model has changed — by any
 * route but the library merge, which it is carried across, as `lastApplied`
 * is — the text it was is no longer the model's, and it stays typed.
 */
let typedFrom: { text: string; model: Model; modelRev: number } | null = null;

/**
 * How many changes went into the model over text typed in the Text view and
 * not applied, which stayed ({@link typedTextFirst}'s `'kept'`): applying that
 * text later — Apply, a Save, an Export ▾ → SysML — puts it over them, and each
 * says so ({@link applyTypedText}, {@link applyTypedTextToSave}). It is forgotten
 * as soon as no typed text stands (see below). An SDK edit or a faulted apply
 * does not count: each has its own rule for the text ({@link afterSdkEdit}).
 *
 * Undo takes the last of them back and leaves the text; with none, the typed
 * text is the last thing done, and Undo takes that out ({@link typedSteps}).
 */
let changesOverTyped = 0;
/** A peer in the room changed the model while typed text stood: applying the text puts it over that change too. */
let peerOverTyped = false;

/**
 * The typed text an Undo took out of the Text view, by the Redo snapshot that
 * brings it back: the text as typed, syntax errors and all. The model of that
 * snapshot is the one it was typed over.
 */
const typedSteps = new WeakMap<object, string>();

/**
 * The text the live model was last applied from, or null once the model has
 * changed by any other route since.
 *
 * A Drive save applies a dirty buffer before uploading it — and only when the
 * buffer is not this text. After a faulted apply the refresh marks the buffer
 * dirty although nobody typed (it keeps the text rather than regenerating it),
 * and `applyText` always pushes an undo step, so re-applying the same text on
 * every save would stack one identical undo step per save. Null rather than a
 * stale text after any other change, so a text typed back to what was applied
 * before an edit IS applied again.
 */
export function lastAppliedText(): string | null {
  const { model } = useAppStore.getState();
  return lastApplied !== null && lastApplied.model === model && lastApplied.modelRev === model.rev
    ? lastApplied.text
    : null;
}

/**
 * The model a check judges against what a file of it would hold: the number of
 * errors `loadModelText` would report on each text a file named by the copied
 * command can hold — parse errors, and the error findings validation puts on
 * the user's own elements of the model that text parses to — plus one for each
 * of: validation of the live model throwing, the serializer refusing the model,
 * the texts not checked. A check whose answer rests on a model with errors is a
 * report of what parsed, and says so (the terminal exits 1 or 2 on it).
 *
 * Measured over the TEXTS, never read off Problems: Simulate, Solve and Check
 * replace `diagnostics`, and an edit does not clean the parse part — the text
 * the model is written back as keeps the raw text of a value whose
 * expression the parser could not read (`attribute rate : Real = 1 +;`), a
 * value typed in the Properties panel is stored raw, and a model-JSON import
 * carries the same raw text. Nor is validation read off the live model alone:
 * a file is judged on the model its text parses to, and a rename leaves the
 * name a connector's end is written with behind (`connect a.pwrOut to …`), so
 * the file fails validation where the live model, whose ends are elements,
 * does not.
 *
 * A text counts as loading only once a PARSE has said so: the apply that made
 * the live model from it, or `measureTextHealth` — in the checks worker at a
 * palette click ({@link loadHealthNow}), so the page does not stall for it, and
 * on the page where there is no worker ({@link loadHealth}). And it counts only
 * as a file of THIS model: a text that parses cleanly to another model — one
 * whose parse writes back another text than the model on screen writes — is a
 * file a terminal would check in its place ({@link LoadHealth.otherModel}). What
 * the serializer sees as it writes a text can only say it is faulty
 * (`src/text/health.ts`).
 */
export interface LoadHealth {
  /**
   * Parse errors of each distinct text below + `validationErrors` + one each for
   * `validateThrew`, `unwritable`, `unchecked` and `otherModel`.
   */
  readonly errors: number;
  /** What Save in this browser and Save to Drive write ({@link savedTextNow}); null when the model cannot be written. */
  readonly saved: TextLoad | null;
  /** What Export ▾ SysML writes; null when the serializer refuses the model. */
  readonly exported: TextLoad | null;
  /** The two are one text (Save's differs by its final newline), so a parse error is counted once. */
  readonly sameText: boolean;
  /**
   * Error findings on the user's elements (library elements are not counted):
   * the most any one reading found — the live model, and the model each
   * distinct text parses to.
   */
  readonly validationErrors: number;
  /** Validation of the live model threw, so what it finds is not known. */
  readonly validateThrew: boolean;
  /** Why the model cannot be written as text, or null. */
  readonly unwritable: string | null;
  /**
   * A standard-library merge into the live model is still running. Until it
   * has finished, the live model's findings include false ones about library
   * types, so `errors` may read high: run again once it settles.
   */
  readonly libraryPending: boolean;
  /**
   * Why a text could not be measured — no standard library was there to validate
   * it with, on the page and in no worker either — or null (absent): every text
   * was. A load nobody could check is never clean.
   */
  readonly unchecked?: string | null;
  /**
   * A text parses cleanly, but to a model other than the one on screen (the text
   * that says which has `otherModel` too): its parse writes another text than
   * the model on screen does — a field written back as typed closed its owner,
   * added a declaration or turned the rest of its line into a comment — so a
   * terminal would check a model the page never walked. Counts as one error.
   * Absent where nothing measured it.
   */
  readonly otherModel?: boolean;
}

/** What is known of one text a file of the model can hold. */
export interface TextLoad {
  /**
   * Its parse errors (`basis` `parse`), or the faulty lines the serializer found in
   * it (`signal`); 0, which says nothing, for a text nobody measured (`unmeasured`).
   */
  readonly parseErrors: number;
  /**
   * `parse` (or absent): the text was parsed, and `parseErrors` is a terminal's
   * count. `signal`: it was not parsed — the serializer wrote into it, as typed,
   * values the grammar cannot read where they stand (`src/text/health.ts`), so it
   * is taken as not loading cleanly, and `parseErrors` counts the lines it found,
   * not a parse's errors. `unmeasured`: nobody could parse it, and nothing is known
   * of it ({@link LoadHealth.unchecked} says why, and counts the error).
   */
  readonly basis?: 'parse' | 'signal' | 'unmeasured';
  /** It parses cleanly, but to a model other than the one on screen ({@link LoadHealth.otherModel}). */
  readonly otherModel?: boolean;
}

/**
 * The full-library merge of the lazy chunk, once its data is in; null before,
 * and for good when the full library could not be loaded. {@link loadHealth}
 * merges it into a text's own parse, as `loadModelText` does; without it a text
 * cannot be validated as a terminal validates it, so it is not measured here.
 */
let fullLibraryMerge: ((model: Model) => unknown) | null = null;

/** What the page knows at a check's click besides the texts' own counts. */
interface LoadFacts {
  readonly sameText: boolean;
  readonly unwritable: string | null;
  /** Error findings on the user's elements of the live model, at this revision. */
  readonly liveErrors: number;
  readonly validateThrew: boolean;
  readonly libraryPending: boolean;
  /** The text the model on screen writes (Export ▾ SysML's), null when it cannot be written. */
  readonly onScreen: string | null;
  /**
   * The text the live model stands as the parse of, bound as a terminal binds
   * it ({@link loadHealthNow}), by {@link withFinalNewline}; null when none.
   */
  readonly live: string | null;
}

/**
 * Whether `text` parses cleanly to a model other than the one on screen: what its
 * parse writes back (`health.rewritten`) is not what the model on screen writes.
 * The live model's own text is its model by construction; a text with parse
 * errors is faulty already, and with no text on screen there is nothing to set
 * beside it (the model is unwritable, which counts).
 */
function readsOtherModel(facts: LoadFacts, text: string, health: TextHealth): boolean {
  if (health.source !== 'parse' || health.parseErrors > 0 || facts.onScreen === null) return false;
  if (facts.live !== null && withFinalNewline(text) === facts.live) return false;
  if (health.rewritten === undefined) return false; // only the live text goes unmeasured (textHealthOf)
  return health.rewritten === null || withFinalNewline(health.rewritten) !== withFinalNewline(facts.onScreen);
}

/**
 * The load health of what the page knows (`facts`) and of each text (Save's,
 * then Export's): the text and its health, null for no text, or a health
 * undefined for one nobody could measure (then `unchecked` says why, and
 * counts).
 */
function composeHealth(
  facts: LoadFacts,
  saved: readonly [string, TextHealth | undefined] | null,
  exported: readonly [string, TextHealth | undefined] | null,
  unchecked: string | null,
): LoadHealth {
  const load = (t: readonly [string, TextHealth | undefined] | null): TextLoad | null => {
    if (t === null) return null;
    const [text, h] = t;
    return {
      parseErrors: h?.parseErrors ?? 0,
      basis: h?.source ?? 'unmeasured',
      otherModel: h !== undefined && readsOtherModel(facts, text, h),
    };
  };
  const savedLoad = load(saved);
  const exportedLoad = load(exported);
  const validationErrors = Math.max(facts.liveErrors, saved?.[1]?.validationErrors ?? 0, exported?.[1]?.validationErrors ?? 0);
  const otherModel = savedLoad?.otherModel === true || (!facts.sameText && exportedLoad?.otherModel === true);
  const errors =
    (savedLoad?.parseErrors ?? 0) +
    (facts.sameText ? 0 : (exportedLoad?.parseErrors ?? 0)) +
    validationErrors +
    (facts.validateThrew ? 1 : 0) +
    (facts.unwritable === null ? 0 : 1) +
    (unchecked === null ? 0 : 1) +
    (otherModel ? 1 : 0);
  return {
    errors,
    saved: savedLoad,
    exported: exportedLoad,
    sameText: facts.sameText,
    validationErrors,
    validateThrew: facts.validateThrew,
    unwritable: facts.unwritable,
    libraryPending: facts.libraryPending,
    unchecked,
    otherModel,
  };
}

/**
 * What is known of `text` without parsing it now, or undefined when only a parse
 * can tell. A text a parse measured is known; so is one the serializer found a
 * fault in (a signal: faulty, its count a floor). The text the live model was
 * applied from is known while `appliedLive` names it: the model then stands as
 * that text's own parse, bound to the full library as a terminal binds it, and
 * its validation (read beside, at this revision) is the text's. Every other text
 * — any the serializer wrote and saw nothing wrong in — must be parsed.
 */
function textHealthOf(text: string, appliedLive: string | null): TextHealth | undefined {
  const key = withFinalNewline(text);
  const known = healthMemo.get(key);
  if (known === undefined) return undefined;
  const live = appliedLive !== null && withFinalNewline(appliedLive) === key;
  // A parse is known for a text only with what its measurement found: its validation, and what its parse writes.
  if (known.source === 'parse' && !live && (known.validationErrors === null || known.rewritten === undefined)) return undefined;
  rememberText(text, known); // the newest again
  return known;
}

/**
 * A load health that waits on texts no parse has measured: the palette's runner
 * (`panels/checks-runner.ts`) has them measured in the checks worker and finishes
 * it with the counts, so the page is not held for a parse.
 */
export interface PendingLoadHealth {
  /** The texts to measure, each parsed and validated as a terminal loads it (`measureTextHealth`). */
  readonly unmeasured: readonly string[];
  /**
   * The health once they are measured, in the order of {@link unmeasured}; the
   * counts are kept, so the next check over the same text needs no parse.
   */
  finish(measured: readonly MeasuredText[]): LoadHealth;
  /** The health when they could not be measured, and why: never clean. */
  unchecked(why: string): LoadHealth;
  /**
   * Measure them here, on the page's thread, and finish: for a page with no
   * worker to measure them in. (A worker that is dead or late is not made up for
   * here: its load is {@link unchecked}.)
   */
  here(): LoadHealth;
}

/** The load health at a check's click: known now, or {@link PendingLoadHealth} on texts still to parse. */
export type LoadHealthNow = { readonly known: LoadHealth } | PendingLoadHealth;

/** Whether {@link validationHealth} is of `model` as it stands. */
function validatedNow(model: Model): boolean {
  return validationHealth !== null && validationHealth.model.deref() === model && validationHealth.modelRev === model.rev;
}

/**
 * Whether {@link loadHealthNow} can answer from what the page already holds: no
 * edit's recompute still waiting, and the model's text written and its validation
 * run since it last changed. Then it only looks things up. Otherwise it would
 * first do work that grows with the model, on the page's thread: the recompute
 * an edit still owes, which validates the model and writes its text (0.14 to
 * 0.63 s on the drone-swarm model in a browser, as loaded as the machine is), or
 * the text or the validation alone. So the palette starts the run before it
 * reads the load, and the row says `checking the load…` while the page does that
 * work (`runCheckedOnceDrawn`, `panels/checks-runner.ts`; review 2026-10-14
 * D-3).
 */
export function loadHealthAtHand(): boolean {
  if (recomputePending()) return false;
  const { model } = useAppStore.getState();
  return writtenNow(model) !== null && validatedNow(model);
}

/**
 * Call `then` once {@link loadHealthNow} can be read without the work an edit
 * owes: the edit's recompute, started now, and where the model has changed with
 * none waiting (a raw call on it) its validation, each in tasks that let the
 * page draw. At once where they fit in this task; otherwise in a task of their
 * own. `then` is called whatever becomes of the recompute: ended by an edit, it
 * is waited for again; failed, `loadHealthNow` finds what is missing, as it
 * does, in one task, once this has given way to edits {@link GIVES_WAY} times.
 */
export function whenLoadReadable(then: () => void): void {
  hastenRecompute();
  let validation: ReturnType<typeof safeValidateSteps> | null = null;
  let of = -1; // the revision `validation` is of
  let gaveWay = 0;
  const go = (): void => {
    const started = performance.now();
    for (;;) {
      if (gaveWay >= GIVES_WAY) return then();
      if (recomputePending()) {
        validation = null;
        gaveWay++;
        afterRecompute.push(go);
        return;
      }
      const { model } = useAppStore.getState();
      if (validatedNow(model)) return then();
      if (validation !== null && model.rev !== of) {
        validation = null;
        gaveWay++;
        continue;
      }
      of = model.rev;
      validation ??= safeValidateSteps(model, true);
      if (validation.next().done) validation = null; // done, or the model moved: the look above says which
      if (taskEnds(undefined, performance.now() - started)) {
        setTimeout(go, 0);
        return;
      }
    }
  };
  go();
}

/**
 * The load health of the live model as of now, with no parse on the page: what
 * is known of each text a file can hold (see {@link textHealthOf}), and the texts
 * a parse must still measure. Reads the text the serializer last wrote while the
 * model has not changed since, and the live model's validation when one ran at
 * this revision (it validates the live model when none did). Read where a
 * palette check starts — at the click, or once its row is drawn when
 * {@link loadHealthAtHand} says reading it costs the page — in the same turn as
 * the store's `rev`.
 */
export function loadHealthNow(): LoadHealthNow {
  flushRecompute();
  const { model, serializeError } = useAppStore.getState();
  const savedText = savedTextNow();
  let exportedText: string | null = null;
  let exportRefusal: string | null = null;
  try {
    exportedText = exportTextNow(model);
  } catch (err) {
    console.error('export failed', err);
    exportRefusal = serializeRefusal(err);
  }
  // Save adds the one final newline a file ends in; Export writes none. Not a
  // difference to a parse, so the two are one text and are measured once.
  const sameText = savedText !== null && exportedText !== null && withFinalNewline(exportedText) === savedText;
  const unwritable = serializeError ?? exportRefusal ?? (savedText === null ? serializeRefusal('') : null);

  let validation = validationHealth;
  if (!validatedNow(model)) {
    safeValidate(model);
    validation = validationHealth;
  }
  const libraryPending = libraryLoads.size > 0;
  const validateThrew = validation === null || validation.threw;
  // The applied text reads the live model's validation only while that model is
  // its parse bound to the full library: not while a merge still runs, nor over
  // the curated subset a failed fetch leaves, nor when validation threw.
  const appliedLive = fullLibraryMerge !== null && !libraryPending && !validateThrew ? lastAppliedText() : null;
  const facts: LoadFacts = {
    sameText,
    unwritable,
    liveErrors: validation?.errors ?? 0,
    validateThrew,
    libraryPending,
    onScreen: exportedText,
    live: appliedLive === null ? null : withFinalNewline(appliedLive),
  };

  const texts = [savedText, sameText ? null : exportedText] as const;
  const known = texts.map((t) => (t === null ? null : textHealthOf(t, appliedLive)));
  const unmeasured = texts.filter((t, i): t is string => t !== null && known[i] === undefined);
  const compose = (h: readonly (TextHealth | null | undefined)[], unchecked: string | null): LoadHealth => {
    const pair = (i: number) => (texts[i] === null ? null : ([texts[i], h[i] ?? undefined] as const));
    return composeHealth(facts, pair(0), sameText ? pair(0) : pair(1), unchecked);
  };
  if (unmeasured.length === 0) return { known: compose(known, null) };

  const finish = (measured: readonly MeasuredText[]): LoadHealth => {
    let next = 0;
    const healths = texts.map((t, i) => {
      if (t === null || known[i] !== undefined) return known[i];
      const m = measured[next++];
      const health: TextHealth = {
        source: 'parse',
        parseErrors: m.parseErrors,
        validationErrors: m.validationErrors,
        rewritten: m.rewritten,
      };
      rememberText(t, health);
      return health;
    });
    return compose(healths, null);
  };
  const unchecked = (why: string): LoadHealth => compose(known, why);
  const noLibrary = 'the standard library has not loaded in this page, so the text cannot be validated as a terminal validates it';
  return {
    unmeasured,
    finish,
    unchecked,
    here: () => {
      const merge = fullLibraryMerge;
      if (merge === null) return unchecked(noLibrary);
      return finish(unmeasured.map((t) => measureTextHealth(t, merge)));
    },
  };
}

/**
 * The load health of the live model, as of now, measured on the page's thread:
 * {@link loadHealthNow}, with each text it could not judge parsed, merged with
 * the full library, validated and written back here — seconds a text on a model
 * the size of the drone swarm, once per text (the counts are kept). The palette
 * has a worker do that part; this is the same answer where there is none.
 */
export function loadHealth(): LoadHealth {
  const now = loadHealthNow();
  return 'known' in now ? now.known : now.here();
}

/**
 * The Text view holds text typed there and not applied: `textDirty`, and not
 * the text the model was last applied from — a faulted apply leaves its text
 * dirty although nobody typed it (see {@link lastAppliedText}).
 */
function typedTextUnapplied(): boolean {
  const { textDirty, textBuffer } = useAppStore.getState();
  return textDirty && textBuffer !== lastAppliedText();
}

// The typed text a field's change went in over is gone — applied, replaced by
// the model's own text, or the model replaced — so the next typed text is not
// one a change was made over.
useAppStore.subscribe(() => {
  if ((changesOverTyped > 0 || peerOverTyped) && !typedTextUnapplied()) {
    changesOverTyped = 0;
    peerOverTyped = false;
  }
});

/** Where the first syntax error of a text typed in the Text view is: what a save that kept the text back names. */
export interface TypedTextFault {
  line: number;
  column: number;
}

/**
 * The model on screen is what the parser could read of a text with a syntax error: an apply or an import made it so,
 * and each says in the guide that it takes the partial reading. Edits leave it one — what was edited is still that
 * reading. It ends where the model is replaced whole (`reset`): a text without errors applied, New, Open, a branch
 * switch, the Undo of the apply; and Undo and Redo of any step put back what the model they bring was
 * ({@link readingOfSnapshot}). Over such a model:
 * - Validate, Check, Solve and Simulate keep the parse rows beside their own ({@link standingParseRows});
 * - Save in this browser stores nothing, as the copy there may be the good one, and Export writes the file: the strip
 *   says why, or of what ({@link readingFault}).
 */
interface FaultyReading {
  readonly model: Model;
  /** The parse rows as published with it. */
  readonly rows: readonly Diagnostic[];
  /** The parse, for the rows the library answers later ({@link parseRowsOf}); null for an import, whose rows all stay. */
  readonly parse: ParseResult | null;
  /** The model's revision as read: the parse rows are about that model, and its text, alone. */
  modelRev: number;
  /** The top elements read: a model that holds none of them any more is not this reading (a room's peer replaced it). */
  readonly roots: readonly ElementId[];
  readonly line: number;
}

let faultyReading: FaultyReading | null = null;

/** The faulty reading an Undo or Redo snapshot holds, for the step that puts it back. */
const readingOfSnapshot = new WeakMap<object, FaultyReading>();

/** The faulty reading a commit of this session holds, for the branch switch that puts it back. */
const readingOfCommit = new Map<string, FaultyReading>();

/** `model` was just made from a text whose parse found `found`: note it when a syntax error is among them. */
function readWithFaults(model: Model, found: readonly ParseDiagnostic[], parse: ParseResult | null): void {
  const line = found.find((d) => d.severity === 'error')?.line;
  faultyReading =
    line === undefined
      ? null
      : { model, rows: found.map(parseDiagToDiagnostic), parse, modelRev: model.rev, roots: userRootIds(model), line };
}

/** The faulty reading `model` is, or null. */
function readingOf(model: Model): FaultyReading | null {
  const r = faultyReading;
  return r !== null && r.model === model && (r.roots.length === 0 || r.roots.some((id) => model.has(id))) ? r : null;
}

/** Note what `model` is beside `snapshot`, which was just taken of it. */
function keepReadingOf(snapshot: object, model: Model): void {
  const reading = readingOf(model);
  if (reading !== null) readingOfSnapshot.set(snapshot, reading);
}

/**
 * The parse rows an analysis keeps: those of the text the model on screen was read from with a syntax error, for as
 * long as the model is that reading unchanged. After an edit the Text view holds the model's own text, which has other
 * lines, and the rows go, as they always did ({@link recomputeSteps}); Save and Export go on saying it.
 */
function standingParseRows(model: Model): Diagnostic[] {
  const reading = readingOf(model);
  if (reading === null || reading.modelRev !== model.rev) return [];
  return reading.parse ? parseRowsOf(reading.parse, model) : [...reading.rows];
}

/** The line of the first syntax error of the text the model on screen was read from, or null: it is no such reading. */
export function readingFault(): { readLine: number } | null {
  const reading = readingOf(useAppStore.getState().model);
  return reading === null ? null : { readLine: reading.line };
}

/** The text {@link typedTextFault} parsed last, and its first syntax error: one parse per text. */
let typedFault: { text: string; fault: TypedTextFault | null } | null = null;

/**
 * The first syntax error of text typed in the Text view and not applied yet,
 * or null — when it has none, or there is no such text.
 */
export function typedTextFault(): TypedTextFault | null {
  if (!typedTextUnapplied()) return null;
  const { textBuffer } = useAppStore.getState();
  if (typedFault?.text !== textBuffer) {
    const first = parseModel(textBuffer).diagnostics.find((d) => d.severity === 'error');
    typedFault = { text: textBuffer, fault: first ? { line: first.line, column: first.column } : null };
  }
  return typedFault.fault;
}

/**
 * Text typed in the Text view and not applied yet has a parse error. Applying
 * it makes the parser's recovery of it the model — elements the text puts in
 * one package may land in another — which is not what is on screen. So a save
 * in this browser does not apply such a text first: Save and Ctrl/Cmd+S, the
 * browser copy a Drive save also keeps, the offline row's Save each store the
 * model as it stands, and the editor goes on reading "not yet applied".
 * (A Drive save still applies it, and uploads the text as typed.)
 */
export function typedTextFaulted(): boolean {
  return typedTextFault() !== null;
}

/**
 * The model's text as it stands, for {@link AppState.savedText}: the Text
 * view's text once an edit's pending recompute has run — unless that is text
 * typed there and not applied, which is not the model; then the model's own
 * text. The text a faulted apply was made from stays: it is what the model
 * was applied from, as a Drive open keeps it. Null for a model the serializer
 * refuses. The model's own text is the one last written while the model has not
 * changed since ({@link exportTextNow}), so a check's click with text typed in the
 * Text view does not write the model again.
 */
function savedTextNow(): string | null {
  flushRecompute();
  const { model, textBuffer, textDirty, serializeError } = useAppStore.getState();
  if (serializeError !== null) return null;
  if (!textDirty || textBuffer === lastAppliedText()) return withFinalNewline(textBuffer);
  try {
    return withFinalNewline(exportTextNow(model));
  } catch (err) {
    console.error('serialization failed', err);
    return null;
  }
}

/**
 * The Versions tab's commit or branch head holds the model as it stands: it
 * reads saved ({@link AppState.savedText}) — and not for the tab, whose
 * repository is in memory ({@link AppState.savedInVersions}), unless the text
 * it marks is the one that was saved already.
 */
function versionsHold(): void {
  const saved = savedTextNow();
  useAppStore.setState((s) => ({ savedText: saved, savedInVersions: s.savedInVersions || saved !== s.savedText }));
}

/**
 * The page's `beforeunload` listener: asks (`leaveBeforeUnload`) before the
 * tab closes or reloads over work nothing holds. It counts what the store does
 * not show yet: an edit whose recompute is still waiting has not reached the
 * text, and a browser save still being stored may yet be refused. Installed
 * for the page's lifetime — it asks only by preventing the leave.
 */
export function askBeforeLeaving(e: Event): boolean {
  return leaveBeforeUnload(useAppStore.getState(), e, forcedRecomputePending() || browserSaving !== null);
}

/**
 * Whether the Versions tab's merge of `sourceBranchId` into `targetBranchId`
 * with `strategy` would load a model in place of the working one
 * (`mergeBranchesCmd`): a merge that resolves — a clean one, or `ours` /
 * `theirs`. A `manual` merge that meets conflicts makes no commit and loads
 * nothing, so the tab asks nothing before it.
 */
export function mergeLoads(sourceBranchId: string, targetBranchId: string, strategy: MergeStrategy): boolean {
  const { api } = useAppStore.getState();
  return api.repository.mergeWouldApply(api.projectId, sourceBranchId, targetBranchId, { strategy });
}

/**
 * Why a save in this browser, or Export ▾ → SysML, kept text typed in the
 * Text view back: its first syntax error, or `'room'` — a collaboration room
 * is connected (see {@link applyTypedTextToSave}).
 */
export type TypedTextKept = TypedTextFault | 'room';

/**
 * What a save or an export has to say about the typed text it met: why it was
 * kept back ({@link TypedTextKept}), or `'over-changes'`: it was applied, over
 * field changes made in the app since the typing began, which the apply drops
 * (see {@link applyTypedTextToSave}). Or that the model itself is what could be read of a text with a syntax error at
 * `readLine` ({@link readingFault}): this browser then stores nothing.
 */
export type TypedTextNote = TypedTextKept | 'over-changes' | { readLine: number };

/**
 * Before a save in this browser — Save and Ctrl/Cmd+S (in the Text view's
 * editor too), the offline row's Save, the guard's Save — and before
 * Export ▾ → SysML: make text typed in the Text view the model, as Apply
 * does — unless it is applied already, or kept back; the model is then saved
 * (or exported) as it stands, and why the text was kept back is returned for
 * the save to say ({@link sayWhatTheBrowserKept}, {@link sayWhatTheExportKept}).
 * Null when nothing was kept back. A text is kept back
 * - over a parse error (see {@link typedTextFaulted});
 * - in a collaboration room, but for the guard's Save (`replacing`: the
 *   command it guards replaces the model right after). An apply resets the
 *   room's model for every peer — `model.reset` reseeds the shared document —
 *   and the text was typed over the model as it stood before: the room's
 *   listener keeps a typed buffer when a peer edits, so a Save would erase
 *   the peers' edits for everyone. **Apply text → model** still does it, as
 *   a choice.
 *
 * A field's change made while the text stood (a Properties box, a rename:
 * {@link typedTextFirst} kept the text, as the element is not in it, or the
 * model changed since the typing began) is in the model but not in the typed
 * text, so the apply drops it: `'over-changes'` is returned, for the save to
 * say so (the strip's info note, once per Save or Export). An SDK edit, a
 * peer's edit and a faulted apply leave the text standing too, but they are no
 * field's change, and say nothing. The guard's Save says it after the command it
 * guards has replaced the model (`driveRunPending`), in words that do not promise one Undo; a save
 * to Google Drive says it in the Drive strip ({@link sayTypedTextOverChanges}).
 *
 * The save writes the project that is open. An apply renames the project
 * after the model's first package (`deriveProjectName`), and the save after
 * it would then overwrite another saved project of that name, and leave the
 * open one as it was: the name stays — and an export still names its file
 * after the open project.
 *
 * A model that is what could be read of a text with a syntax error ({@link readingFault}) — no typed text without one
 * took its place — is said before anything else: it is not the model of any text, and a save in this browser must not
 * put it over a good copy.
 *
 * A recompute a local model edit forced goes first: it replaces the text
 * buffer whatever was typed there — that is what an edit does to text nobody
 * applied — so applying the buffer before it would put the older text back
 * over the edit, and the save would hold neither. Typing after the edit takes
 * the force off, and the typed text wins. (A Drive save's upload does the
 * same, `payloadNow` in `./store.drive`.)
 */
export function applyTypedTextToSave(opts: { replacing?: boolean } = {}): TypedTextNote | null {
  if (forcedRecomputePending()) flushRecompute();
  if (!typedTextUnapplied()) return readingFault();
  const fault = typedTextFault();
  if (fault !== null) return readingFault() ?? fault;
  if (modelIsRooms() && opts.replacing !== true) return readingFault() ?? 'room';
  const over = changesOverTyped > 0;
  const { projectName, applyText } = useAppStore.getState();
  applyText();
  useAppStore.setState({ projectName });
  return over ? 'over-changes' : null;
}

/** Typed text stands over a change made since ({@link changesOverTyped}): applying it, as a Drive save does, drops the change. */
function typedOverChanges(): boolean {
  return changesOverTyped > 0 && typedTextUnapplied();
}

/** **Apply text → model**: the text wins over changes made in the app since the typing began, and the strip says so. */
export function applyTypedText(): void {
  const over = typedOverChanges() || (peerOverTyped && typedTextUnapplied());
  useAppStore.getState().applyText();
  if (over) sayTypedTextOverChanges();
}

/**
 * Another copy is stored under the name a save asked for ({@link ProjectInTheWay}): the strip asks what to do, and
 * proposes a name nothing is stored under.
 */
async function askSaveOver(err: ProjectInTheWay, why: SaveOverWhy): Promise<void> {
  let taken: string[] = [];
  try {
    taken = await projectStore.listProjects();
  } catch {
    // The name proposed may be taken too: the save then asks again.
  }
  let n = 2;
  while (taken.includes(`${err.project} ${n}`)) n++;
  const prompt: DrivePrompt = { kind: 'save-over', name: err.project, why, stamp: err.stamp, suggested: `${err.project} ${n}` };
  useAppStore.setState((s) => ({ drive: { ...s.drive, prompt } }));
}

/**
 * After a save to Google Drive applied typed text over a field's change — Save with the attached file
 * unsaved ({@link applyTypedTextToSave} applied it first), the strip's Save to Drive, Save to Drive as…
 * (`payloadNow`), the guard's Save — say so in the strip, over the save's own notice: the note goes up
 * after the save, which clears the notice when it begins. A notice standing (the upload's error, the
 * offline refusal, a command's own) is kept, and the sentence added to it. `replaced` is the guard's
 * command, which has replaced the model since: one Undo no longer brings the change back, it takes two.
 * The next save that holds the model takes the note down, as it does Save's own.
 */
export function sayTypedTextOverChanges(replaced?: string): void {
  const message = replaced === undefined ? DRIVE_MESSAGES.typedTextAppliedOverChanges : DRIVE_MESSAGES.typedTextSavedOverChangesThenReplaced(replaced);
  const standing = useAppStore.getState().drive.notice;
  if (standing !== null && standing !== keptBackNote?.notice && standing !== libraryNote?.notice) {
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice: { ...standing, message: `${standing.message} ${message}` } } }));
    return;
  }
  const notice: DriveNotice = { kind: 'info', message, retryable: false };
  keptBackNote = { notice, by: 'save' };
  heldExportNote = null;
  useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
}

/**
 * The note {@link sayWhatTheBrowserKept} or {@link sayWhatTheExportKept} put
 * up last, and which of them: taken back by the next of its kind that holds
 * the typed text, and replaced by a newer note of either kind.
 */
let keptBackNote: { notice: DriveNotice; by: 'save' | 'export' } | null = null;

/**
 * After a save in this browser alone (Save and Ctrl/Cmd+S with no Drive file
 * attached, the offline row's Save): when typed text was kept back (`kept`,
 * from {@link applyTypedTextToSave}), the strip under the toolbar says so —
 * on every deployment, Google Drive or not — naming the line of a syntax
 * error, since neither Problems nor the strip under the editor lists the
 * parse errors of a text not applied, or the room. A save that kept nothing
 * back takes an earlier such note down: it no longer describes the copy in
 * this browser. Another notice standing (the browser refused the save, say)
 * is left as it is.
 */
export function sayWhatTheBrowserKept(kept: TypedTextNote | null): void {
  sayWhatWasKept(kept, 'save');
}

/**
 * After Export ▾ → SysML wrote its file: the same note as
 * {@link sayWhatTheBrowserKept}, about the file. An export that kept nothing
 * back takes down an earlier export's note, and leaves a save's: the copy in
 * this browser still lacks the text — as an export's stays after a save.
 */
export function sayWhatTheExportKept(kept: TypedTextNote | null): void {
  sayWhatWasKept(kept, 'export');
}

/** The sentence for `kept`, from a save or an export (`by`). */
function keptBackMessage(kept: TypedTextNote, by: 'save' | 'export'): string {
  if (kept === 'over-changes') {
    return by === 'save' ? DRIVE_MESSAGES.typedTextOverChanges : DRIVE_MESSAGES.typedTextExportedOverChanges;
  }
  if (typeof kept === 'object' && 'readLine' in kept) {
    return by === 'save' ? DRIVE_MESSAGES.readingNotSaved(kept.readLine) : DRIVE_MESSAGES.readingExported(kept.readLine);
  }
  if (by === 'save') return kept === 'room' ? DRIVE_MESSAGES.typedTextInRoom : DRIVE_MESSAGES.typedTextKeptBack(kept.line);
  return kept === 'room' ? DRIVE_MESSAGES.typedTextNotExportedInRoom : DRIVE_MESSAGES.typedTextNotExported(kept.line);
}

/**
 * Put up the note that a save or an export (`by`) kept typed text back — or
 * applied it over a field's change ({@link TypedTextNote}) — over an earlier
 * such note, or the library note ({@link sayNotIntoLibrary}), or take its own
 * kind down.
 */
function sayWhatWasKept(kept: TypedTextNote | null, by: 'save' | 'export'): void {
  const { drive } = useAppStore.getState();
  // The last kept-back note, of either kind, when it is the notice up now.
  const standing = drive.notice !== null && drive.notice === keptBackNote?.notice ? keptBackNote : null;
  // The library note is about an element placed before: a save or an export
  // that kept typed text back says so over it — it standing must never let
  // one go unsaid — and one that kept nothing back leaves it.
  const library = drive.notice !== null && drive.notice === libraryNote?.notice;
  // An export's note held behind another notice is superseded by a newer note
  // of either kind, and by an export that holds the text.
  if (by === 'export') heldExportNote = null;
  if (kept !== null && (drive.notice === null || standing !== null || library)) {
    const message = keptBackMessage(kept, by);
    const notice: DriveNotice = { kind: 'info', message, retryable: false };
    keptBackNote = { notice, by };
    heldExportNote = null;
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
  } else if (kept !== null && by === 'save' && typeof kept === 'object' && 'readLine' in kept) {
    // Nothing was stored: said beside a notice of another kind, never left out.
    addToNotice(keptBackMessage(kept, 'save'));
  } else if (kept !== null && by === 'export') {
    // A notice of another kind stands (a Drive error, `<name> closed`): the
    // file lacks the typed text all the same, so the note waits for the strip.
    heldExportNote = { kind: 'info', message: keptBackMessage(kept, 'export'), retryable: false };
  } else if (kept === null && standing?.by === by) {
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice: null } }));
  }
}

/** Add `message` to the notice standing, once. */
function addToNotice(message: string): void {
  const { notice } = useAppStore.getState().drive;
  if (notice === null || notice.message.includes(message)) return;
  useAppStore.setState((s) => ({ drive: { ...s.drive, notice: { ...notice, message: `${notice.message} ${message}` } } }));
}

/**
 * After a save to Google Drive of a model edited since it was read from a text with a syntax error: the file holds the
 * reading, not that text (before an edit it holds the text as typed, and nothing is to say).
 */
export function sayReadingInDrive(): void {
  const fault = readingFault();
  if (fault === null || lastAppliedText() !== null) return;
  const message = DRIVE_MESSAGES.readingInDrive(fault.readLine);
  if (useAppStore.getState().drive.notice !== null) return addToNotice(message);
  const notice: DriveNotice = { kind: 'info', message, retryable: false };
  keptBackNote = { notice, by: 'save' };
  useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
}

/**
 * The note an export that kept typed text back could not put up, because a
 * notice of another kind stood: it goes up once that notice has gone.
 */
let heldExportNote: DriveNotice | null = null;

/**
 * The note {@link sayNotIntoLibrary} put up last — or holds back (`held`)
 * while a notice of another kind stands, until that one has gone. A note that
 * a save or an export kept typed text back replaces it; Undo and Redo take it
 * down.
 */
let libraryNote: { notice: DriveNotice; held: boolean } | null = null;

/**
 * Say in the strip under the toolbar that a new element (`'new'`), or so many
 * moved ones, went to the top level of the user's model, not into the
 * standard library where they were asked to go — on every deployment, Google
 * Drive or not. It replaces an earlier such note, or a kept-back one: both
 * are about something done before. A notice of another kind — a failed Drive
 * save and its Try again, `<name> closed` — is never covered: the note waits
 * until that one has gone, then goes up.
 */
function sayNotIntoLibrary(what: 'new' | number): void {
  sayLibraryNote(DRIVE_MESSAGES.notIntoLibrary(what));
}

/**
 * The same note for the refusals that change nothing: a library element not
 * moved into the user's model (`libraryStays`), a type not set on one
 * (`notTypedInLibrary`). It stands as {@link sayNotIntoLibrary}'s does.
 */
function sayLibraryNote(message: string): void {
  const notice: DriveNotice = { kind: 'info', message, retryable: false };
  const standing = useAppStore.getState().drive.notice;
  const replaces = standing === null || standing === libraryNote?.notice || standing === keptBackNote?.notice;
  libraryNote = { notice, held: !replaces };
  if (replaces) useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
}

/**
 * Take the library note down, or forget it while it is held — Undo and Redo
 * call it: the element it names may be back where it was, or gone. So do New,
 * Open, Import, a file opened as text and a branch switch, which replace the
 * model it is about (`replaced`: an export's held note, about the model
 * exported, goes too). A notice of another kind standing is left as it is.
 */
function takeDownLibraryNote(replaced = false): void {
  if (replaced) heldExportNote = null;
  if (libraryNote === null) return;
  const standing = useAppStore.getState().drive.notice === libraryNote.notice;
  libraryNote = null;
  if (standing) useAppStore.setState((s) => ({ drive: { ...s.drive, notice: null } }));
}

// A held library note goes up once the notice it waited behind has gone:
// dismissed, or taken down by what it was about. An export's held note goes up
// the same way, first — the file lacking typed text is the older worry.
useAppStore.subscribe(() => {
  if (useAppStore.getState().drive.notice !== null) return;
  if (heldExportNote !== null) {
    const notice = heldExportNote;
    heldExportNote = null;
    keptBackNote = { notice, by: 'export' };
    useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
    return;
  }
  if (libraryNote?.held !== true) return;
  const { notice } = libraryNote;
  libraryNote = { notice, held: false };
  useAppStore.setState((s) => ({ drive: { ...s.drive, notice } }));
});

/**
 * Forget the retained parse result — call it from EVERY path that replaces the
 * live model without parsing the open text.
 *
 * `lastParse` outlives one `applyText`, and `refreshAfterLibraryLoad` runs a
 * few hundred milliseconds later, so a load/branch switch in between made the
 * refresh rebuild the Problems panel from the PREVIOUS document: rows with the
 * old file's line numbers, about text that is no longer open. Retraction could
 * not drop them either — its elements are gone from the model, and a warning
 * whose element it cannot find is kept, not retracted. Hence a named call
 * rather than an assignment: a future `model.reset` + `loadStandardLibraryAsync`
 * pair has something to copy.
 */
function forgetParseResult(): void {
  lastParse = null;
}

/**
 * The parse rows to keep after the library binder has run.
 *
 * Carrying them over verbatim left a permanent, FALSE "Unresolved reference"
 * in the Problems panel for every reference only the standard library can
 * resolve: the warning was true when the parse published it and untrue a few
 * hundred milliseconds later, and nothing took it back. `checkText` already
 * retracted those; the panel did not, so the app disagreed with its own CLI.
 * Retraction needs the parse RESULT (which reference each warning belongs to),
 * not the widened diagnostics, so the last one is kept — and when there is none
 * (an import, a loaded project) the rows are carried over as before.
 */
function retainedParseRows(current: Diagnostic[], model: Model): Diagnostic[] {
  return lastParse ? parseRowsOf(lastParse, model) : current.filter((d) => d.ruleId === 'parse');
}

/** The rows of `parse` that still hold of `model`, the parse's own warnings the library has since answered taken back. */
function parseRowsOf(parse: ParseResult, model: Model): Diagnostic[] {
  const kept = new Map(retractResolvedSpecializationWarnings(model, parse).map((d) => [replacedParseDiagnostic.get(d) ?? d, d]));
  // Widen with the ORIGINAL index so a retracted row does not renumber the ids
  // the Problems panel is keyed on.
  return parse.diagnostics
    .flatMap((d, i) => (kept.has(d) ? [parseDiagToDiagnostic(kept.get(d)!, i)] : []));
}

/**
 * Refresh derived UI state after the library has been merged/bound.
 *
 * PARSE diagnostics are carried over. `applyText` publishes the parser's errors
 * and then kicks off the (asynchronous) library merge; this refresh used to land
 * a few hundred ms later with a validation-only diagnostics list and silently
 * erase them, so applying malformed notation replaced the user's model and
 * reported NOTHING. Validation findings are recomputed here because the merged
 * library can change them; parse findings describe the TEXT, which the merge did
 * not touch, so they must survive it. They are dropped on the next real model
 * mutation (`recomputeSteps`), where they would genuinely be stale.
 */
function refreshAfterLibraryLoad(): void {
  const { model } = useAppStore.getState();
  // `rev` bumps below a few hundred ms after EVERY apply, import and load,
  // although the user changed nothing — so `rev` must never serve as a
  // "saved" marker: a file opened and saved would read as edited the moment
  // its library settled. What was saved is compared as text, and what was
  // applied is tied to the model's own revision (see lastApplied).
  useAppStore.setState((s) => {
    const parseRows = retainedParseRows(s.diagnostics, model);
    // A FAULTED APPLY KEEPS THE USER'S TEXT. Re-serializing the model here
    // replaced the buffer the user typed with the model recovery made of it —
    // for a file with a syntax error that means their text is REPLACED by a
    // partial reading of it, in a refresh that lands a few hundred ms after
    // the apply, with no undo of its own. So when a parse ERROR is standing
    // (warnings do not count: a forward reference is normal and would freeze
    // the buffer forever), the text is left alone and marked dirty, because
    // the model genuinely was not regenerated from it.
    //
    // Nor is text typed since the apply replaced: keystrokes made while the
    // library merged — right after a Save that applied the text, say — are
    // neither in the model nor anywhere else. It stays, "not yet applied".
    //
    // An import's text is not in the Text view, which holds the model's own.
    const faulted = lastParse !== null && parseRows.some((d) => d.ruleId === 'parse' && d.severity === 'error');
    const typed = s.textDirty && s.textBuffer !== lastAppliedText();
    const text: Partial<AppState> = faulted ? { textDirty: true } : typed ? {} : textView(model, s.textBuffer);
    // The merge is the library's step, not the user's: a model that read
    // saved before it still does, in the text the refresh lays it out in —
    // the boot's sample, a project just loaded. Not while an edit's recompute
    // is waiting: the text then lags the model, and carrying it would count
    // that edit as saved.
    const carried =
      text.serializeError === null && text.textBuffer !== undefined && !recomputePending() && !browserTextDirty(s)
        ? { savedText: withFinalNewline(text.textBuffer) }
        : {};
    // A save still being stored is that save in the new layout: its refusal
    // must still take it back.
    if (carried.savedText !== undefined) {
      for (const mark of savesBeingStored) if (mark.saved === s.savedText) mark.saved = carried.savedText;
    }
    return {
      diagnostics: [...parseRows, ...safeValidate(model)],
      ...text,
      ...carried,
      rev: s.rev + 1,
    };
  });
  void useAppStore.getState().rebuildDiagram();
}

/**
 * Run a library merge on the live model as what it is: the library load's
 * own step, which the user did not make.
 *
 * - The collab listener's auto-recompute is suppressed for it, as for a store
 *   command (`withCommandMutation`, Fable D2): the refresh right after owns the
 *   derived state, and a recompute the merge armed would land after it and
 *   rebuild the diagnostics from validation alone — erasing the parse rows the
 *   refresh keeps. The listener still bumps `rev` for the panels.
 * - The applied text is carried across the model revisions the merge made.
 *   The merge is synchronous, so nothing else can have changed the model in
 *   between; a merge that throws carries nothing (the conservative side: the
 *   next save re-applies).
 * - So is the text typing began over ({@link typedFrom}): the model is still
 *   that text, and a field's change can still apply the typed text first.
 */
function mergeLibrary(model: Model, merge: () => void): void {
  const from = model.rev;
  const suppressed = autoRecomputeSuppressed;
  autoRecomputeSuppressed = true;
  try {
    whileBindingReferences(merge);
  } finally {
    autoRecomputeSuppressed = suppressed;
  }
  if (lastApplied !== null && lastApplied.model === model && lastApplied.modelRev === from) {
    lastApplied = { ...lastApplied, modelRev: model.rev };
  }
  if (faultyReading !== null && faultyReading.model === model && faultyReading.modelRev === from) {
    faultyReading.modelRev = model.rev;
  }
  if (typedFrom !== null && typedFrom.model === model && typedFrom.modelRev === from) {
    typedFrom = { ...typedFrom, modelRev: model.rev };
  }
}

/**
 * Every standard-library load still running, each as its OWN deferred: a
 * load registers one on entry and settles it in its `finally`, after its
 * refresh has run. One shared flag would not do, because loads overlap — every
 * apply, import and load starts one, possibly while an earlier one (the boot
 * load included) is still merging — and a flag the first one cleared would
 * release a waiter while the second is in flight.
 */
const libraryLoads = new Set<Promise<void>>();

/**
 * Resolve once no standard-library load is running — including any started
 * while this was waiting. Afterwards the refresh has run, so the text buffer
 * and the diagnostics describe the settled model.
 *
 * `whenLibraryReady` cannot stand in for it: `libraryReady` is true from the
 * end of the boot load on, so it does not wait for the re-merge an apply, an
 * import or a load starts.
 */
export function whenLibrarySettled(): Promise<void> {
  return Promise.all([...libraryLoads]).then(() =>
    libraryLoads.size > 0 ? whenLibrarySettled() : undefined,
  );
}

/**
 * Merge the FULL standard library into the live model and bind every
 * outstanding type reference, then refresh the UI.
 *
 * The library JSON is pulled via a DYNAMIC import so it is code-split into a
 * lazy chunk and never blocks first paint: the app renders the user sample
 * immediately, and this runs afterwards (idempotent, so re-calling it after an
 * apply/import/load never duplicates the library). Falls back to the curated
 * subset when the full bundle cannot be loaded. Errors are swallowed (logged)
 * so a library hiccup never breaks the interactive app.
 */
async function loadStandardLibraryAsync(): Promise<void> {
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  libraryLoads.add(settled);
  try {
    try {
      const { loadFullStandardLibrary, preloadFullLibrary } = await import('../library/full-library');
      // Fetch the library data ASSET (emitted out of the JS graph) before the
      // synchronous merge. In the browser this fetches the Vite-emitted
      // `stdlib-<hash>.json`; a fetch/parse failure throws here and drops us into
      // the curated-subset fallback below.
      await preloadFullLibrary();
      fullLibraryMerge = loadFullStandardLibrary;
      const { model } = useAppStore.getState();
      mergeLibrary(model, () => {
        loadFullStandardLibrary(model); // idempotent: skips when a library is present
        resolveTypeReferences(model);
        // Connector endpoints chained through freshly-bound library types.
        resolveConnectorFeatureChains(model);
      });
      refreshAfterLibraryLoad();
    } catch (err) {
      console.error('full standard library unavailable; loading curated subset', err);
      try {
        const { loadCuratedLibrary } = await import('../library/standard-library');
        const { model } = useAppStore.getState();
        mergeLibrary(model, () => {
          if (!model.all().some((e) => e.attrs.isLibrary === true)) loadCuratedLibrary(model);
          resolveTypeReferences(model);
          resolveConnectorFeatureChains(model);
        });
        refreshAfterLibraryLoad();
      } catch (err2) {
        console.error('curated standard-library fallback failed', err2);
      }
    }
  } finally {
    // However the merge resolved (full library, curated fallback, or a total
    // failure), the model is now in its final settled shape: unblock the app.
    // This is what makes the interactive model DETERMINISTIC — the library is
    // present BEFORE window.sysml / the diagram-canvas appear, so tests (and
    // users) never see counts drift as the library merges in mid-session.
    try {
      if (!useAppStore.getState().libraryReady) useAppStore.setState({ libraryReady: true });
    } finally {
      // Even if a subscriber threw out of that update: a deferred left
      // unsettled would hold every `whenLibrarySettled` waiter — the `?model=`
      // gate, a Drive open or save — for good.
      libraryLoads.delete(settled);
      settle();
    }
  }
}

// Kick off the asynchronous library load once, right after the store exists, so
// the app is interactive with the user sample first and gains the full library
// (and resolved types) a moment later.
void loadStandardLibraryAsync();

/** Say in the problem list what an FMI export left out ({@link FmiModelDescription.notes}), as the import does. */
export function sayFmiNotes(notes: readonly string[]): void {
  const id = 'fmi-export#left-out';
  useAppStore.setState((s) => ({
    diagnostics: [...s.diagnostics.filter((d) => d.id !== id), ...(notes.length > 0 ? [{ id, ruleId: 'fmi-export', severity: 'warning' as const, message: notes.join(' ') }] : [])],
  }));
}
