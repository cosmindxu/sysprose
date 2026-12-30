/**
 * Pure analysis functions over a {@link Model}.
 *
 * Every function returns plain, JSON-serialisable data (no class instances, no
 * model references) so results can be rendered in tables, exported as JSON/CSV,
 * or shipped over the REST facade unchanged. These power the analytics surface in
 * plan §6: element counts, model metrics, requirement-satisfaction coverage,
 * traceability matrices, where-used / transitive impact analysis, the orphan
 * inventory, and connectivity checks.
 */

import { noMachineRefusal } from '@semantics/mc/report-lines';
import { goneFrom } from '@semantics/promises';
import { drain, isUsage,
  REQUIREMENT_KINDS,
  type ElementId,
  type ElementRecord,
  type Model,
  type Steps,
  isControlNode,
  isDefinition,
  isRelationship,
  isTypingSpecialization,
} from '@core/index';
import {
  CONNECTOR_KINDS,
  bindingEquivalenceClasses,
  connectorEndsOf,
  effectiveQualifiedName,
  generalizationsOf,
  isConnector,
  isKindOf,
  itemFlowsOf,
  checkConstraintsSteps,
  checkConstraintsNumericSteps,
  isNonNormativeStatement,
  refusedStepSentence,
  cutOffSentence,
  runComplete,
  reportedValues,
  runActionFlow,
  runStateMachine,
  SimulationSession,
  REPORTED_WAITS,
  waitsLeftSentence,
  isSimulatable,
  machinesToRun,
  discoverTriggers as simTriggers,
  solveSteps,
  evaluateMoEsSteps,
  statementKindOf,
  type ConstraintCheck,
  type MeasureResult,
  type NumericConstraintResult,
  type SimTrace,
} from '../semantics/index';
// `@library/resolve` and NOT the `@library` barrel: the barrel statically
// imports the multi-MB standard-library JSON, and this module is on the app's
// synchronous entry graph (see the note at the top of `src/library/index.ts`).
import { resolveDeclaredTypeName } from '@library/resolve';
// The ONE correct reading of a port's direction in this tree — declared or
// inherited, with net conjugation — imported rather than re-derived: a second
// reading is how two commands come to disagree about what an `in` port is.
import { portFacets } from '@validation/rules-connection';
import { DIMENSIONLESS, dimEqual, dimToString, resolveUnit, siSymbolOf } from '@semantics/units';
import { evaluateFeatureValue } from '@semantics/evaluate-model';
import { isBindingEdge, propagatedValue, propagateValues } from '@semantics/connectors';
import { resolveFullName } from '@semantics/bind';
import { valuesOf } from '@semantics/link-instances';
import { elementsBack, pathValuesNested } from '@semantics/path-values';
import { linksToRequirement, requirementLinks } from '@semantics/requirement-links';
import { endsThroughReferences, textReferencesTo } from '@semantics/text-references';
import { withWritten } from '@semantics/written-text';
import { answerCounts, answered, answerOfConstraint, answerOfCoverage, answerOfPort, withAnswers, type AnswerCounts, type Answered } from '@semantics/answer';
import { answerOfCheck, asAsked, notAskedRows } from '@semantics/constraint-standing';
import { clockStepOf, regionTransitions } from '@semantics/mc/config';
import { machinesNotWalked, stateMachinesIn } from '@semantics/mc/explore';
import { declaredFacetsOf, dimensionalFacets, evaluateQuantity, valueDerivation, type DerivationMemo, type Quantity } from '@semantics/units-eval';

/** A compact, serialisable reference to an element. */
export interface ElementRef {
  id: string;
  eClass: string;
  declaredName?: string;
  qualifiedName: string;
}

function ref(model: Model, el: ElementRecord): ElementRef {
  return {
    id: el.id,
    eClass: el.eClass,
    declaredName: el.declaredName,
    qualifiedName: model.qualifiedName(el.id),
  };
}

/* ───────────────────────────── Counts & metrics ─────────────────────────── */

/**
 * Is `el` the user's own content — as opposed to context the tool put there?
 *
 * Implicit features (usage-scoped connector endpoints materialized by the
 * feature-chain resolver, `attrs.implicit === true`) — and the elements they own
 * (e.g. their `Redefinition` to the type-owned prototype) — are re-derived
 * internals, not user-authored model content. They are excluded from
 * user-facing counts and metrics so a text-authored IBD does not inflate the
 * element census.
 *
 * Exported because every report in this module owes the reader the same answer.
 * It was applied to the metrics and left off the requirement, traceability and
 * connectivity reports, which is how the app's Requirement-satisfaction button
 * came to call a fully-covered model 7.7% covered: the divisor was the bundled
 * library's requirements. A report that answers "how big / how covered / how
 * connected is MY model" has to agree with every other one about whose model it
 * is, so the predicate is one function rather than a habit.
 */
export const isUserElement = (model: Model, el: ElementRecord): boolean =>
  el.attrs.implicit !== true &&
  // The bundled standard library is not the user's model. It is ~38,700
  // elements, so counting it made an 8-element model report 38,770 — three
  // orders of magnitude wrong for an agent asking how big its model is. The
  // library is still reported, as its own `libraryElements` figure, so its
  // presence is VISIBLE rather than silently folded into every total.
  el.attrs.isLibrary !== true &&
  !(el.ownerId != null && model.get(el.ownerId)?.attrs.implicit === true);

/** True when `el` is a bundled standard-library element. */
const isLibrary = (el: ElementRecord): boolean => el.attrs.isLibrary === true;

/**
 * Does `el` declare a type as TEXT that the graph does not carry as an EDGE?
 *
 * Every report in this module navigates edges (`model.typesOf`,
 * `model.edgesOf`), so a feature whose type exists only as a string on
 * `attrs.type`/`attrs.typeRef` is INVISIBLE to all of them. That is not a rare
 * corner: the library binder materialises a `FeatureTyping` for an
 * AttributeUsage only when the resolved type is a member of `ScalarValues`
 * (`src/library/resolve.ts`), so every attribute typed by an ISQ quantity kind
 * or an SI unit — `attribute mtow : ISQ::MassValue` in the shipped UAV example
 * — keeps its type as a display string and nothing else, and the mapper's
 * unresolved-attribute-type path is silent about it by design.
 *
 * The reports therefore answered "nothing" with `libraryExcluded: 0` beside it,
 * which was affirmatively true (nothing had been dropped from the walk) and
 * useless: a reader could not tell "this attribute has no type" from "this
 * report cannot see its type". Each report counts these under
 * `unresolvedTypings` so the silent zero becomes a figure.
 *
 * WHAT THE COUNT DOES NOT CLAIM. It says the walk could not follow a declared
 * type; it does not say the name is wrong, nor that a type exists to be found.
 * A name that resolves to nothing at all is counted the same way, because the
 * report is equally blind either way — and a dangling one is already reported
 * loudly by validation (`unresolved-type-ref`), which is not this report's job.
 */
function hasUnfollowedTyping(model: Model, el: ElementRecord): boolean {
  return unfollowedTypeNameOf(model, el) !== undefined;
}

/** The type name `el` declares as text and the graph does not carry as an edge. */
function unfollowedTypeNameOf(model: Model, el: ElementRecord): string | undefined {
  const declared = el.attrs.type ?? el.attrs.typeRef;
  if (typeof declared !== 'string' || declared.trim() === '') return undefined;
  return model.typesOf(el.id).length === 0 ? declared.trim() : undefined;
}

/**
 * How many of `ids` declare a type this module's edge walks cannot follow.
 *
 * Takes IDS, and de-duplicates them, because every caller assembles its input
 * from sets that overlap — the two axes of a `Parts × Parts` matrix are the
 * same elements twice — and a figure that double-counts is one the reader
 * cannot check against the rows in front of them.
 *
 * Exported for `scripts/sysprose.ts`, which merges several sub-matrices into one
 * view and must not re-derive this from scratch: the CLI figure and the API
 * figure disagreeing is exactly the failure this counter exists to end.
 */
export function countUnfollowedTypings(model: Model, ids: Iterable<ElementId>): number {
  let n = 0;
  for (const id of new Set(ids)) {
    const el = model.get(id);
    if (el && hasUnfollowedTyping(model, el)) n++;
  }
  return n;
}

/**
 * Every element that names `id` as its type IN TEXT with no edge to show for it.
 *
 * WHY A REPORT ABOUT `id` NEEDS THIS DIRECTION. `whereUsed` and `impactClosure`
 * both answer "what depends on this element", and for the query that matters —
 * a type — the blindness is INCOMING: the three attributes written
 * `attribute … : ISQ::MassValue` in the shipped UAV example carry no
 * `FeatureTyping`, so the edge walk finds nothing and a counter that looked only
 * at what the walk STOOD ON printed 0 exactly where the report is most blind.
 *
 * The name is resolved by the binder's own chain
 * ({@link resolveDeclaredTypeName}) rather than by matching text against
 * `qualifiedName`: the two are not the same string for a member re-exported
 * through a package import (`ISQ::MassValue` is written, `ISQBase::MassValue` is
 * contained), and a report that re-derived its own answer could disagree with
 * the model it is reporting on.
 */
function incomingUnfollowedTypings(model: Model, id: ElementId): ElementId[] {
  const out: ElementId[] = [];
  for (const el of model.all()) {
    if (el.id === id || isLibrary(el)) continue;
    const declared = unfollowedTypeNameOf(model, el);
    if (declared === undefined) continue;
    if (resolveDeclaredTypeName(model, declared, el.ownerId, el.id)?.id === id) out.push(el.id);
  }
  return out;
}

/** Number of elements per metaclass, e.g. `{ PartUsage: 3, Package: 1 }`. */
export function countByMetaclass(model: Model): Record<string, number> {
  const out: Record<string, number> = {};
  for (const el of model.all()) {
    if (!isUserElement(model, el)) continue;
    out[el.eClass] = (out[el.eClass] ?? 0) + 1;
  }
  return out;
}

/** Aggregate model metrics. */
export interface ModelMetrics {
  totalElements: number;
  nodeCount: number;
  relationshipCount: number;
  rootCount: number;
  /** Maximum containment nesting depth (a single root counts as depth 1). */
  maxDepth: number;
  /** Count of diagram-able (non-relationship) elements. */
  diagramableCount: number;
  byMetaclass: Record<string, number>;
  /**
   * Bundled standard-library elements present alongside the user's model.
   *
   * Excluded from every other figure here — they are not the user's content —
   * but reported so the library's presence is visible rather than hidden.
   */
  libraryElements: number;
}

export function modelMetrics(model: Model): ModelMetrics {
  const all = model.all().filter((el) => isUserElement(model, el));
  let nodeCount = 0;
  let relationshipCount = 0;
  let maxDepth = 0;
  for (const el of all) {
    if (isRelationship(el.eClass)) relationshipCount++;
    else nodeCount++;
    const depth = model.ancestors(el.id).length + 1;
    if (depth > maxDepth) maxDepth = depth;
  }
  return {
    totalElements: all.length,
    nodeCount,
    relationshipCount,
    rootCount: model.roots().filter((r) => r.attrs.isLibrary !== true).length,
    maxDepth,
    diagramableCount: nodeCount,
    byMetaclass: countByMetaclass(model),
    libraryElements: model.all().filter((el) => el.attrs.isLibrary === true).length,
  };
}

/* ─────────────────────── Requirement satisfaction ───────────────────────── */

const SATISFY_KINDS = new Set(['Satisfy', 'SatisfyRequirementUsage']);

/** One requirement's satisfaction status. */
export interface RequirementStatus {
  requirement: ElementRef;
  satisfiers: ElementRef[];
  satisfied: boolean;
  /** What a `satisfy` of it names that its type has redefined away, and so is no part: `S::c` beside `part c2 :>> c;` of S. */
  namesNothing?: string[];
}

/** Per-requirement satisfaction plus an overall coverage ratio. */
export interface SatisfactionReport {
  requirements: (RequirementStatus & Answered)[];
  /** Of the links, not of whether a requirement holds. */
  answers: AnswerCounts;
  total: number;
  satisfied: number;
  /** satisfied / total (0 when there are no requirements). */
  coverage: number;
  /**
   * Bundled standard-library requirements left out of `total`.
   *
   * Reported rather than dropped in silence: the ratio is only meaningful if
   * the reader can see what the divisor is, and on a model bound against the
   * full library the excluded figure dwarfs the model's own requirements.
   */
  libraryExcluded: number;
  /** Implicit (re-derived) requirement copies left out of `total`. */
  implicitExcluded: number;
  /**
   * The user's own requirement-shaped statements left out of `total` because
   * they are not normative — the ones tagged `#prose` or `#prompt`.
   *
   * Nothing is meant to satisfy an explanation, so counting one is the same
   * mistake the bundled library was: a divisor the reader did not agree to.
   * It is reported rather than dropped in silence for the same reason the other
   * two are — a ratio the rows in front of you do not add up to is a number
   * nobody can check.
   */
  nonNormativeExcluded: number;
}

/**
 * For each requirement, the elements a `satisfy` says satisfy it, with a `by` or
 * without one (`src/semantics/requirement-links.ts`), and whether it is covered. Overall `coverage` = satisfied / total.
 *
 * Only the USER's NORMATIVE requirements are counted. Counting the bundled
 * library's made the shipped UAV example — every one of its requirements
 * satisfied — report 2/26 = 7.7% coverage on the app's own
 * Requirement-satisfaction button. A statement tagged `#prose` or `#prompt`
 * is left out for the neighbouring reason: it binds nothing, so nothing
 * satisfies it, and a requirement-shaped explanation would sit in the divisor
 * forever as a gap that can never be closed. Each exclusion is counted under
 * its own name — see {@link SatisfactionReport}.
 */
export function requirementSatisfaction(model: Model): SatisfactionReport {
  const candidates = model.ofKind(...REQUIREMENT_KINDS);
  const own = candidates.filter((r) => isUserElement(model, r));
  // An untagged requirement is normative: `statementKindOf` answers
  // `requirement` from the metaclass, so a model that has never heard of
  // statement kinds counts exactly what it counted before.
  const reqs = own.filter((r) => statementKindOf(model, r.id) === 'requirement');
  const requirements: RequirementStatus[] = reqs.map((r) => {
    const satisfierIds = linksToRequirement(model, r.id, SATISFY_KINDS).map((l) => l.by);
    // One that names a part its type has redefined away is satisfied by nothing, as one whose name is not found.
    const gone = model.edgesTo(r.id).filter((e) => SATISFY_KINDS.has(e.eClass) && goneFrom(model, e) !== undefined);
    const seen = new Set<string>();
    const satisfiers: ElementRef[] = [];
    for (const sid of satisfierIds) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      const el = model.get(sid);
      if (el) satisfiers.push(ref(model, el));
    }
    return {
      requirement: ref(model, r),
      satisfiers,
      satisfied: satisfiers.length > 0,
      ...(gone.length > 0 ? { namesNothing: gone.map((e) => String(e.attrs.sourceSpelled ?? e.attrs.sourceRef)) } : {}),
    };
  });
  const satisfied = requirements.filter((r) => r.satisfied).length;
  return {
    ...withAnswers('requirements', 'requirements', requirements, answerOfCoverage),
    total: requirements.length,
    satisfied,
    coverage: requirements.length === 0 ? 0 : satisfied / requirements.length,
    libraryExcluded: candidates.filter(isLibrary).length,
    implicitExcluded: candidates.filter((r) => !isLibrary(r) && !isUserElement(model, r)).length,
    nonNormativeExcluded: own.length - reqs.length,
  };
}

/* ───────────────────────── Traceability matrix ──────────────────────────── */

/** A 2D traceability matrix between two element kinds over one relationship kind. */
export interface TraceabilityMatrix {
  fromKind: string;
  toKind: string;
  relKind: string;
  rows: ElementRef[];
  columns: ElementRef[];
  /** `cells[i][j]` = true iff a `relKind` edge links rows[i] → columns[j]. */
  cells: boolean[][];
  /** Flattened list of the existing links. */
  links: Array<{ from: string; to: string; relationshipId: string }>;
  /**
   * Bundled standard-library row and column candidates left out of the matrix.
   *
   * A matrix is read by scanning it, so a library row is worse than a wrong
   * number: it is a line the reader has to dismiss by hand, every time. The
   * count says how many were dismissed for them.
   */
  libraryExcluded: number;
  /** Implicit (re-derived) row and column candidates left out of the matrix. */
  implicitExcluded: number;
  /**
   * Row/column candidates whose declared type this matrix cannot follow.
   *
   * See {@link hasUnfollowedTyping}: a feature typed only by a string on
   * `attrs.type` carries no edge, so a `FeatureTyping` matrix shows it as a
   * blank row and no exclusion counter accounts for it. This one does.
   */
  unresolvedTypings: number;
}

/**
 * Build a from×to traceability matrix: rows are elements of `fromKind`, columns
 * are elements of `toKind`, and a cell is set when a `relKind` edge runs from the
 * row element (source) to the column element (target), or a statement of that kind
 * says so without an edge (`src/semantics/requirement-links.ts`).
 *
 * Rows and columns are the USER's elements. Unfiltered, the shipped UAV example
 * built an 18-row PartUsage axis for the 7 parts it declares, the other 11
 * coming from the bundled library.
 */
export function traceabilityMatrix(
  model: Model,
  fromKind: string,
  toKind: string,
  relKind: string,
): TraceabilityMatrix {
  const rowCandidates = model.ofKind(fromKind);
  const columnCandidates = model.ofKind(toKind);
  const rows = rowCandidates.filter((r) => isUserElement(model, r));
  const columns = columnCandidates.filter((c) => isUserElement(model, c));

  // One pass over the edges instead of a linear scan per cell: the matrix is
  // rows × columns cells and the old `edges.find` inside it made the whole
  // report O(rows·columns·edges) on a model that also carries the library's
  // edges. First edge wins, which is the element order `find` returned.
  //
  // NUL joins the pair because an id is only guaranteed to be a string: a
  // locally parsed model uses `newId()`, but an id can also arrive from an
  // api-json import or the OMG REST client, where it is whatever the server
  // called it. Written as an escape rather than a literal control character so
  // the separator is visible to the next reader — and so the file stays text to
  // the tools that grep it.
  const PAIR = '\u0000';
  const byPair = new Map<string, ElementId>();
  for (const l of requirementLinks(model, relKind)) {
    const key = `${l.by}${PAIR}${l.requirement}`;
    if (!byPair.has(key)) byPair.set(key, l.statement);
  }

  const links: TraceabilityMatrix['links'] = [];
  const cells = rows.map((r) =>
    columns.map((c) => {
      const statement = byPair.get(`${r.id}${PAIR}${c.id}`);
      if (statement !== undefined) {
        links.push({ from: r.id, to: c.id, relationshipId: statement });
        return true;
      }
      return false;
    }),
  );
  // De-duplicated by id: `fromKind` and `toKind` are often the SAME kind (a
  // parts × parts dependency view, requirements × requirements over `Derive`),
  // and a plain concatenation then counts every candidate twice — reporting 22
  // dismissed library parts on the UAV example, which has 11. An exclusion
  // count exists to be trusted at a glance, so it has to be a count of
  // elements, not of slots.
  const candidates = [
    ...new Map([...rowCandidates, ...columnCandidates].map((e) => [e.id, e])).values(),
  ];
  return {
    fromKind,
    toKind,
    relKind,
    rows: rows.map((r) => ref(model, r)),
    columns: columns.map((c) => ref(model, c)),
    cells,
    links,
    libraryExcluded: candidates.filter(isLibrary).length,
    implicitExcluded: candidates.filter((e) => !isLibrary(e) && !isUserElement(model, e)).length,
    // Counted over the candidates that made it onto an AXIS: a library or
    // implicit candidate is already accounted for by its own counter, and
    // counting it twice would make the three figures uncheckable against each
    // other. `countUnfollowedTypings` de-duplicates, which matters here because
    // a `Parts × Parts` view puts the same elements on both axes.
    unresolvedTypings: countUnfollowedTypings(model, [...rows, ...columns].map((e) => e.id)),
  };
}

/* ─────────────────────────────── Where-used ─────────────────────────────── */

/** A single reference to the queried element. */
export interface UsageRef {
  /**
   * The relationship/edge metaclass doing the referencing, or what the text is that names the element where no edge does
   * (`Expression`, `Trigger`, `Metadata`, … of ../semantics/text-references).
   */
  via: string;
  /** The relationship, or the element that holds the text. */
  relationshipId: string;
  /** Whether the queried id sits on the `source` or `target` end of the edge. */
  role: 'source' | 'target';
  /** The element(s) at the opposite end(s) of the edge. */
  relatedElements: ElementRef[];
  /** True when `via` is a specialization-family relationship (typing/generalization). */
  isTyping: boolean;
}

/** Impact / where-used report for one element. */
export interface WhereUsedReport {
  element: ElementRef;
  references: UsageRef[];
  /** Distinct elements that reference the queried element (deduplicated). */
  usedBy: ElementRef[];
  /**
   * Declared types this report cannot follow, in BOTH directions: the queried
   * element's own, plus every element that names it as a type in text without
   * an edge to show for it.
   *
   * See {@link incomingUnfollowedTypings}. `references` is built from
   * `model.edgesOf`, so a typing that lives only as a string on `attrs`
   * produces no row here and an empty report reads as "nothing uses it" — a
   * different statement from "this report cannot see what uses it". Asking
   * where `ISQBase::MassValue` is used in the shipped UAV example is the case:
   * three attributes name it (as `ISQ::MassValue`) and none of them is an edge.
   */
  unresolvedTypings: number;
  /** Texts that hold a name of the element where this tool finds nothing by that name: any of them may mean it. */
  unresolvedNames: number;
}

/** How much of the requirements a `satisfy` names, for a reader: 100 is said of all of them only, and 0 of none, so 199 of 200 is 99. */
export const coveragePercent = (r: Pick<SatisfactionReport, 'satisfied' | 'total'>): number =>
  r.satisfied === 0 || r.total === 0 ? 0 : Math.max(1, Math.floor((r.satisfied * 100) / r.total));

/**
 * Find everything that references `id` via typing, any relationship/edge, or a
 * name in a text (a formula, a guard, a trigger, an annotation) — the basis of
 * impact analysis. For each edge touching `id`, reports the edge kind,
 * the role `id` plays, and the elements at the far end, in the order of the text
 * ({@link Model.edgesInTextOrder}).
 */
export function whereUsed(model: Model, id: string): WhereUsedReport {
  const el = model.get(id);
  const element: ElementRef = el
    ? ref(model, el)
    : { id, eClass: '«unknown»', qualifiedName: '' };
  const references: UsageRef[] = [];
  const usedByMap = new Map<string, ElementRef>();

  // Its own edges, and those at an end written through a reference to what has it; the tie of such an end to what it copies is
  // the tool's.
  const edges = new Map(model.edgesOf(id).map((e) => [e.id, { e, at: id }]));
  for (const end of endsThroughReferences(model, id)) {
    for (const e of model.edgesOf(end.id)) if (!edges.has(e.id) && isUserElement(model, e)) edges.set(e.id, { e, at: end.id });
  }
  for (const { id: edgeId } of model.edgesInTextOrder([...edges.values()].map(({ e }) => e))) {
    const { e, at } = edges.get(edgeId)!;
    if (e.id === id) continue;
    const onSource = (e.source ?? []).includes(at);
    const role: 'source' | 'target' = onSource ? 'source' : 'target';
    const written = (onSource ? e.target : e.source) ?? [];
    // `satisfy R;` with no `by` is said of the part it stands in.
    const otherIds = written.length === 0 && e.eClass === 'Satisfy' && e.ownerId != null ? [e.ownerId] : written;
    const relatedElements: ElementRef[] = [];
    for (const oid of otherIds) {
      if (oid === id) continue;
      const oe = model.get(oid);
      if (oe) {
        const r = ref(model, oe);
        relatedElements.push(r);
        usedByMap.set(oid, r);
      }
    }
    references.push({
      via: e.eClass,
      relationshipId: e.id,
      role,
      relatedElements,
      isTyping: isTypingSpecialization(e.eClass),
    });
  }
  const named = textReferencesTo(model, id);
  for (const { by, holder, via } of named.references) {
    // A connection's path is said by its edge.
    if (edges.has(holder)) continue;
    const r = ref(model, by);
    usedByMap.set(by.id, r);
    references.push({ via, relationshipId: holder, role: 'target', relatedElements: [r], isTyping: false });
  }
  return {
    element,
    references,
    usedBy: [...usedByMap.values()],
    unresolvedNames: named.unread,
    unresolvedTypings: el
      ? countUnfollowedTypings(model, [el.id, ...incomingUnfollowedTypings(model, el.id)])
      : 0,
  };
}

/* ─────────────────── Impact closure & orphan inventory ──────────────────── */

/** One element reached by an impact closure, with how it was reached. */
export interface ImpactedElement {
  element: ElementRef;
  /** Reference hops from the queried element: 1 means it references it directly. */
  depth: number;
  /**
   * The element one hop nearer the query that this one is attached to.
   *
   * Always the reader's own element (or the query itself): a hop that passed
   * THROUGH one of the tool's implicit copies names the element on the near
   * side of the copy, because an id the reader cannot find in their own file is
   * not provenance.
   */
  from: ElementRef;
  /**
   * Metaclass of the edge that carried the walk here from `from`.
   *
   * Normally the edge of the last hop. When the path crossed one of the tool's
   * implicit copies and went across exactly ONE cable — a
   * {@link CONNECTION_KINDS} edge — it is that cable instead, and `from` names
   * the reader's element on the near side, so the pair reads as "reached from
   * here, across a wire of this kind" rather than as a single edge between the
   * two.
   *
   * The distinction is the whole point of the crossing. A copy is tied to the
   * feature it stands for by a `Redefinition` the tool materialised, so the
   * literal last edge of `port --Redefinition--> copy --ConnectionUsage-->
   * copy --Redefinition--> far port` is a redefinition: reporting that labelled
   * a WIRE crossing with the one edge on the path that is not in the reader's
   * file, and answered "what breaks if I change this port" with the word
   * `Redefinition` about a part on the other end of a cable.
   *
   * Only a cable is lifted, and only one. A crossing that meets no cable — a
   * copy of a copy of one declaration, or a reader's `Dependency` hung off an
   * implicit element — keeps its literal last edge, which is then the truth;
   * lifting "the first edge that is not the copy tie" instead would have put
   * the tool's own `FeatureTyping` on that second case. And a crossing that
   * runs straight through a HUB copy wired by two different connections keeps
   * its literal last edge too, because naming the first cable there says two
   * ports on different wires are wired to each other.
   */
  via: string;
}

/** Transitive where-used: everything a change to one element can reach. */
export interface ImpactReport {
  element: ElementRef;
  /**
   * Hops to the DEEPEST element reported, and 0 when nothing was reached.
   *
   * Neither the depth asked for nor the number of passes made: a closure that
   * closes three hops out reports 3, not the barren fourth pass that found
   * nothing to expand. A report that says "4 hops" about a set whose furthest
   * element is 3 hops away invites a bug report.
   */
  depth: number;
  /** Everything reached, nearest hop first. */
  impacted: ImpactedElement[];
  /**
   * The depth limit stopped the walk with somewhere left to go.
   *
   * It is a lookahead over the final frontier, not `frontier.length > 0`: a
   * last hop that landed on elements with no unvisited neighbours has answered
   * the question completely, and calling that incomplete labelled 45 of the 84
   * truncated results over the shipped UAV example as prefixes of themselves.
   * False therefore means this IS the whole impact. True means one more hop has
   * somewhere to go — not that it would report anything, since it may land on
   * an implicit copy whose only way onward is back where the walk has been.
   */
  truncated: boolean;
  /** Bundled standard-library elements dropped from the frontier. */
  libraryExcluded: number;
  /** Implicit (re-derived) elements walked through but never reported. */
  implicitExcluded: number;
  /**
   * Declared types this closure cannot follow — the elements it STOOD ON, plus
   * the elements that name the queried element as a type in text.
   *
   * See {@link hasUnfollowedTyping} and {@link incomingUnfollowedTypings}.
   * Includes the element asked about, unlike the two exclusion counters — it is
   * the one whose blindness the caller is most likely to mistake for an answer,
   * because a closure that reports nothing about a feature reads as "changing
   * it reaches nothing", and one asked about a TYPE reads the same way while
   * the attributes that name it sit right there in the file.
   */
  unresolvedTypings: number;
  /** Texts that hold a name of an element of the walk where this tool finds nothing by it: the walk may go on there. */
  unresolvedNames: number;
}

/**
 * The edge that ties one of the tool's implicit copies to the feature it stands for.
 *
 * `connect a.p to b.q` materialises a usage-scoped copy of each port and links
 * it to the declaration with a `Redefinition`. It is the tool's own
 * bookkeeping, so it is never something a reader can be told they wrote; both
 * places that must know the tie — {@link liftImplicitEndpoint}, which follows
 * it to lift a connection endpoint onto the declared port, and the crossing in
 * {@link impactClosure}, which walks along it — read it from here, so that
 * widening it (to `Subsetting`, say) is one edit and not a hunt for a literal.
 */
const COPY_TIE = 'Redefinition';

/**
 * The metaclasses that are a WIRE: an edge a reader drew between two features.
 *
 * Declared here rather than beside {@link connectivityReport}, its other
 * reader, because the impact closure needs the same list to answer a different
 * question, and two lists would drift: the closure labels a crossing by the
 * cable it went across, and the pin that says no crossing happens on the
 * shipped examples asserts the absence of exactly these kinds. Exported so a
 * test cannot re-guess the set with a substring match — `Connector`,
 * `BindingConnectorAsUsage` and `Allocation` contain none of the words a
 * hand-written `/Connection|Flow|Interface/` looks for, so such a pin passes
 * vacuously on the three kinds it forgot.
 */
export const CONNECTION_KINDS: ReadonlySet<string> = new Set([
  'ConnectionUsage',
  'InterfaceUsage',
  'Connector',
  'BindingConnectorAsUsage',
  'Flow',
  'FlowUsage',
  'SuccessionFlow',
  'Allocation',
]);

/**
 * The far ends of every edge touching `fromId`, with the edge kind that got there.
 *
 * Shared by the walk and by its one-hop lookahead so that "what would the next
 * hop see" is answered by the same code that would take it.
 */
function impactNeighbours(model: Model, fromId: ElementId): Array<{ id: ElementId; via: string }> {
  const out: Array<{ id: ElementId; via: string }> = [];
  for (const usage of whereUsed(model, fromId).references) {
    for (const related of usage.relatedElements) out.push({ id: related.id, via: usage.via });
  }
  return out;
}

/**
 * Everything within `depth` reference hops of `id` — transitive {@link whereUsed}.
 *
 * `whereUsed` answers "what points at this", which is one hop, and one hop is
 * usually the wrong end of the question. On the shipped UAV example the direct
 * users of `AirVehicle` are the part usage `uav` and the two `ReferenceUsage`
 * subjects of the requirements; the requirements THEMSELVES — the things a
 * change has to be re-checked against — are a second hop away, through the
 * `Satisfy` edges. A depth-1 report cannot show them at all.
 *
 * `depth` defaults to 1, which is exactly today's `whereUsed` (as a list of
 * elements rather than of edges), so raising it is opt-in. A depth below 1, or
 * one that is not a finite number at all — `Number.parseInt` on a mistyped
 * `--depth` flag yields `NaN`, and `Math.max(1, NaN)` is `NaN` — is read as 1,
 * because the failure a caller must never get from a bad flag is a confident
 * empty answer. The walk stops early when the frontier empties, so a
 * deliberately large depth is how you ask for the complete closure.
 *
 * Library elements are dropped from the frontier at EVERY hop, with no flag to
 * turn it off, and this is deliberate. `whereUsed` is a lookup: asking what
 * points at one element and being told about a library type is an answer. A
 * closure is a walk, and walking INTO the bundled library does not come back —
 * the library is ~38,700 elements that all reference each other, so one
 * unfiltered hop through `Real` turns "what does my change reach" into the
 * whole standard library. What was dropped is still counted, so the reader can
 * see the walk was pruned rather than wonder. There is deliberately no options
 * parameter to relax it, which a caller that offers a library-inclusion flag
 * has to honour by REFUSING the flag here rather than accepting one that does
 * nothing: unfiltered, the four-hop closure of a single attribute typed by a
 * library type — `usableEnergyFraction` on the shipped UAV example — reaches
 * 3,721 elements instead of none.
 *
 * The tool's own implicit copies are treated differently from the library: they
 * are walked THROUGH — never reported, counted in `implicitExcluded`, and
 * costing the hop they take — rather than dropped. Dropping them was the same
 * trap the connectivity report fell into: `connect a.p to b.q` wires the
 * CONNECTION to usage-scoped copies of the two ports, so a walk that stops at a
 * copy cannot cross a wire at all, and "what breaks if I change this port"
 * answers with the port's own type and nothing on the other end. They are
 * conduits, not destinations, so the walk crosses them and the report stays
 * free of ids the reader cannot find in their file — labelled by the cable, as
 * {@link ImpactedElement.via} describes, and not by the tie at its far end.
 *
 * Three limits worth knowing before reading a result. The walk is UNDIRECTED,
 * because `whereUsed` is: it follows every edge from both ends, so a hop up a
 * typing edge and back down reaches the SIBLINGS of the query — the other ports
 * of the same port definition — which reference it in no direction. And the
 * relationship elements themselves are never destinations: an edge appears as
 * the `via` of the hop it made, so a `ConnectionUsage` or a `Satisfy` is how
 * the walk got somewhere and never a member of `impacted`.
 *
 * The third is what those two do TOGETHER, and it is the one that decides
 * whether this report can answer a wiring question. It depends on the SHAPE of
 * the connection's ends, not on the ports' types. A connection written on the
 * declarations it joins — `connection c connect a to b` inside the `part def`
 * that owns `a` and `b` — binds to those declarations, so the wire is a single
 * hop and always labels the far end, whatever the two ports are typed by. A
 * connection written under a part USAGE, or through a feature chain
 * (`connect engine.fuelOut to fuelIn`), instead binds to usage-scoped COPIES,
 * and then the wire costs three hops: out to the near copy, across, back down
 * to the far declaration. Two ports of the same port definition are two hops
 * apart up and down that definition, so on that shape the undirected typing
 * detour reaches the far port first, the visited set closes it, and the wire
 * never gets to label anything: the report names the far port at depth 2
 * `via: 'FeatureTyping'`, mixed in with every other port of that definition,
 * wired or not.
 *
 * That combination — copied ends, one shared port definition — is not a corner
 * case. It is every connection of both shipped examples, where NO reported
 * element is reached across a wire at any depth, a measurement pinned over
 * `examples/uav-isr.sysml` in `test/integration/uav-example.test.ts` and over
 * `examples/vehicle.sysml` in `test/integration/pipeline.api.test.ts`. The
 * crossing does show in the report when the copies' ports have different port
 * definitions, which `test/unit/api.analytics.test.ts` pins on parsed text in
 * turn. Ask this report what a change REACHES; ask
 * {@link connectivityReport}, which lifts each endpoint to the port it stands
 * for, what is wired to what.
 */
export function impactClosure(model: Model, id: ElementId, depth = 1): ImpactReport {
  const el = model.get(id);
  const element: ElementRef = el
    ? ref(model, el)
    : { id, eClass: '«unknown»', qualifiedName: '' };
  // `Infinity` is a legitimate way to ask for the complete closure and stays
  // itself; only `NaN` — what `Number.parseInt` hands back for a mistyped
  // `--depth` flag, and what `Math.max(1, NaN)` silently propagates — has to be
  // caught, because the answer it produced was an empty report with no error.
  const requested = Math.floor(depth);
  const maxDepth = Number.isNaN(requested) ? 1 : Math.max(1, requested);

  const impacted: ImpactedElement[] = [];
  const seen = new Set<ElementId>([id]);
  // Counted as SETS, not as increments: one library element reached from three
  // different frontier elements is one element the reader cannot see, and a
  // report whose exclusion count exceeds the model's element count is a number
  // nobody can check.
  const libraryDropped = new Set<ElementId>();
  const implicitCrossed = new Set<ElementId>();

  /** A frontier entry, and the nearest REPORTED element on the path to it. */
  interface Step {
    node: ElementRef;
    /** `node` itself, unless the path crossed implicit copies to get here. */
    provenance: ElementRef;
    /**
     * The ONE cable the crossing in progress went across, if there is exactly one.
     *
     * `undefined` on every step that is one of the reader's own elements, on a
     * crossing that has met no wire yet, and on a crossing that has met more
     * than one. Only a {@link CONNECTION_KINDS} edge sets it — a whitelist, not
     * "anything that is not the copy tie", because every other edge incident to
     * a copy is bookkeeping the tool materialised too, and letting one of those
     * label the landing is the same defect one edge family over: a reader's
     * `Dependency` onto an implicit element would be reported as the
     * `FeatureTyping` the tool wrote.
     */
    crossingVia?: string;
    /**
     * Cables this crossing has already gone across.
     *
     * Counted, not flagged, because ONE is the only count that can be named. A
     * hub copy wired by two different connections lets a crossing continue
     * straight through it, and carrying the first cable's label to that landing
     * says "these two ports are wired together" about two ports on different
     * cables — a false statement, where the unlabelled crossing was merely an
     * uninformative one. Past one, the carry is dropped and the landing falls
     * back to the literal last edge.
     */
    cables: number;
  }
  let frontier: Step[] = el ? [{ node: element, provenance: element, cables: 0 }] : [];
  let deepest = 0;
  let hops = 0;
  while (hops < maxDepth && frontier.length > 0) {
    hops++;
    const next: Step[] = [];
    for (const from of frontier) {
      for (const { id: nextId, via } of impactNeighbours(model, from.node.id)) {
        const target = model.get(nextId);
        if (!target) continue;
        if (isLibrary(target)) {
          libraryDropped.add(nextId);
          continue;
        }
        // A model is a graph, not a tree: `a → b → c → a` is a legal
        // dependency ring and every typing edge is walkable from both ends,
        // so the visited set is what makes this terminate at all.
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        const reached = ref(model, target);
        if (!isUserElement(model, target)) {
          implicitCrossed.add(nextId);
          // Exactly one cable is nameable. `??` and not a reassignment because
          // the FIRST cable of a crossing is the one that describes it — a wire
          // between two copies is `Redefinition, ConnectionUsage,
          // Redefinition`, and letting the far tie overwrite it puts the
          // bookkeeping back on the label. `cables === 1` and not a truthy
          // check because a second cable makes the label a lie rather than
          // merely stale, and must silence it rather than pick a winner.
          const cables = from.cables + (CONNECTION_KINDS.has(via) ? 1 : 0);
          next.push({
            node: reached,
            provenance: from.provenance,
            crossingVia: cables === 1 ? (from.crossingVia ?? via) : undefined,
            cables,
          });
          continue;
        }
        impacted.push({
          element: reached,
          depth: hops,
          from: from.provenance,
          via: from.crossingVia ?? via,
        });
        deepest = hops;
        next.push({ node: reached, provenance: reached, cables: 0 });
      }
    }
    frontier = next;
  }

  // Only the depth limit can truncate, and only if a deeper run would REPORT
  // something: the probe looks past the frontier for an unseen element of the
  // reader's own, crossing implicit copies exactly as the walk would, because
  // "the frontier is non-empty" is not the same question and answered it wrong
  // on 45 of the 84 truncated results over the shipped UAV example.
  const reachesMore = (): boolean => {
    const probed = new Set<ElementId>(seen);
    let probe = frontier.map((step) => step.node.id);
    while (probe.length > 0) {
      const onward: ElementId[] = [];
      for (const fromId of probe) {
        for (const { id: nextId } of impactNeighbours(model, fromId)) {
          const target = model.get(nextId);
          if (!target || isLibrary(target) || probed.has(nextId)) continue;
          probed.add(nextId);
          if (isUserElement(model, target)) return true;
          onward.push(nextId);
        }
      }
      probe = onward;
    }
    return false;
  };
  const truncated = hops === maxDepth && frontier.length > 0 && reachesMore();

  return {
    element,
    depth: deepest,
    impacted,
    truncated,
    libraryExcluded: libraryDropped.size,
    implicitExcluded: implicitCrossed.size,
    // `seen` is every element the walk stood on: the query, the impacted
    // elements, and the re-derived copies it crossed on the way (it is marked
    // BEFORE the user-element test, so those are in). Library elements never
    // enter it — they are dropped at the frontier — which is the right axis: a
    // library type the walk declined to follow is already the
    // `libraryExcluded` story.
    unresolvedTypings: countUnfollowedTypings(model, [
      ...seen,
      ...incomingUnfollowedTypings(model, id),
    ]),
    unresolvedNames: [...seen].reduce((n, at) => n + textReferencesTo(model, at).unread, 0),
  };
}

/* ────────────────────── The guidance that applies here ─────────────────── */

/**
 * The last hop that reached the element a prompt hangs on.
 *
 * `self` is the element asked about; `type` is a typing or specialization edge
 * (`Model.typesOf`); `owner` is containment. A prompt two hops out is labelled
 * by the LAST hop only — guidance on the package that owns a part's definition
 * is reached `owner` at distance 2 — because a caller reading a list wants to
 * know what the guidance is attached to, and the whole path is recoverable from
 * {@link ApplicablePrompt.attachedTo} if they need it.
 */
export type PromptRelation = 'self' | 'owner' | 'type';

/** One prompt that applies to an element, and where it came from. */
export interface ApplicablePrompt {
  /** The element carrying the `prompt` statement kind. */
  prompt: ElementRef;
  /**
   * Its guidance, as text: the body of the first documentation or comment
   * child that has one and is addressed to the prompt itself, else the
   * prompt's own `text` attribute, else the empty string.
   *
   * Carried here rather than left for the caller to fetch, because every
   * caller of this function wants the words and there is no shared accessor
   * for them in the tree — the same three-line walk is hand-rolled in the
   * properties panel and the grid builder, and a fourth copy in a CLI would be
   * a fourth chance to read a different channel.
   */
  text: string;
  /** The element the prompt hangs on: the query, an owner, or a type. */
  attachedTo: ElementRef;
  /** How `attachedTo` was reached — see {@link PromptRelation}. */
  via: PromptRelation;
  /** Hops from the element asked about to `attachedTo`; 0 means "written on it". */
  distance: number;
}

/** What guidance applies to one element. */
export interface PromptReport {
  /** The element asked about. */
  element: ElementRef;
  /** Every prompt that applies, nearest first. */
  prompts: ApplicablePrompt[];
  /** Bundled standard-library elements dropped from the walk. */
  libraryExcluded: number;
  /**
   * Elements the tool re-derived — implicit copies and what they own — walked
   * through but never reported.
   */
  implicitExcluded: number;
  /**
   * Elements the walk STOOD ON whose declared type it could not follow.
   *
   * See {@link hasUnfollowedTyping}. Guidance reaches an element through what
   * it IS as well as where it sits, so a type the walk cannot follow is a whole
   * path of guidance this report silently did not look down.
   */
  unresolvedTypings: number;
}

/**
 * Whether an annotating child is addressed to the element that owns it.
 *
 * A `doc`, and a bare `comment`, annotate their owner: there is nothing else
 * they could be about. But `comment about Engine /* … *\/` written inside a
 * prompt is about Engine — the author aimed it somewhere else, and since the
 * previous commit the target survives the round-trip in `attrs.about` instead
 * of being silently dropped. Reading it as the prompt's own words would hand an
 * agent documentation written about a DIFFERENT element as the instruction
 * addressed to it, which is the one failure this whole text field exists to
 * prevent. Names, not ids: `about` holds raw qualified names, so a comment that
 * names its own owner (legal, and redundant) is matched on the last segment.
 */
function annotatesOwner(el: ElementRecord, child: ElementRecord): boolean {
  const about = child.attrs.about;
  if (!Array.isArray(about) || about.length === 0) return true;
  const names = new Set([el.declaredName, el.declaredShortName].filter((n) => n !== undefined));
  return about.some((t) => typeof t === 'string' && names.has(t.split('::').pop()?.trim() ?? ''));
}

/**
 * The guidance text a prompt carries, from whichever channel it is written in.
 *
 * An author can write those words in three disjoint places in this tool and no
 * two writers agree: a `doc` under most elements becomes a `Documentation`
 * child with a `body`, a `doc` under a REQUIREMENT is folded into that
 * element's own `text` attribute instead, and a free-standing comment keeps its
 * words in `body`. A reader that knew only one of them would silently report a
 * prompt with no words, which is worse than reporting no prompt: the caller
 * would act as though nothing had been asked of it. The last read — the
 * prompt's own `body` — is a defence for models built through the API rather
 * than parsed, where an element that is not a `Comment` can still be given one;
 * no authored text produces it (`map-to-model.ts` writes `body` only on
 * `Comment` and `TextualRepresentation`, neither of which can carry `#prompt`).
 */
function promptText(model: Model, el: ElementRecord): string {
  for (const child of model.children(el.id)) {
    if (child.eClass === 'Documentation' || child.eClass === 'Comment') {
      if (!annotatesOwner(el, child)) continue;
      const body = child.attrs.body;
      if (typeof body === 'string' && body !== '') return body;
    }
  }
  const text = el.attrs.text;
  if (typeof text === 'string' && text !== '') return text;
  const body = el.attrs.body;
  return typeof body === 'string' ? body : '';
}

/**
 * Every prompt that applies to `id` — guidance written for an agent working on
 * this element — nearest first, each with where it came from.
 *
 * A `prompt` is a statement kind (`@semantics/statement-kind`): an element
 * tagged `#prompt`, whose words are guidance addressed to a machine reader
 * rather than a rule that binds or an explanation for a person. The point of
 * making it findable is REUSE. Guidance written once on a port definition —
 * "check the fuel line before changing this port" — is guidance about every
 * port of that type, and an agent that has just been handed one port should not
 * have to know that somebody wrote it up one level. So the question this
 * answers is not "what is attached to this element" but "what governs it".
 *
 * WHAT COUNTS AS APPLYING. Three sources, and they are the three ways one
 * element is ABOUT another here: the element itself (a prompt written on it, or
 * one written inside it), its types (what it IS), and its owners (where it
 * sits). The walk takes both edges from every scope it reaches, transitively,
 * so a supertype's guidance reaches a derived part, and a package's guidance
 * reaches everything in it. Prompts are collected from a scope and from the
 * scope's DIRECT children only: guidance nested two levels down was written
 * about the thing that owns it, and hoovering up a subtree would make every
 * package-level query return the whole file.
 *
 * That uniform walk has one consequence worth stating out loud rather than
 * discovering: it also reaches the OWNERS OF TYPES. A part typed by a
 * definition that lives in another package inherits that package's guidance.
 * That is the rule taken to its conclusion — you used a definition from there,
 * so what that package says about its contents is addressed to you — and it is
 * the reason the walk is one rule and not two. It also means `via: 'owner'` is
 * not by itself the element's own owner chain: the owner of a type wears the
 * same label. A caller that wants only its own containment chain has to
 * intersect `attachedTo` with `model.ancestors(id)`; `via` and `distance` will
 * not separate them.
 *
 * ORDER. Nearest first, by hop count, and at equal distance a type comes before
 * an owner: a type says what the element IS, an owner only says where it sits,
 * so of two statements the same distance away the type's is the more specific.
 * That holds at EVERY distance, not just the first hop: each frontier is sorted
 * before it is walked, so the type of an owner outranks the owner of a type two
 * hops out as well. Each prompt is reported ONCE, at the nearest place it was
 * found — and, at equal distance, along the preferred edge, since the sort runs
 * before the collecting — so a caller can read down the list and stop.
 *
 * THE SAME RULES {@link impactClosure} FOLLOWS, for the same reasons. Bundled
 * library elements are dropped at every hop, with no flag to turn it off: the
 * library is ~38,700 elements that all reference each other, and one unfiltered
 * hop through a library type turns "what guidance applies to my part" into a
 * walk of the whole standard library. What was dropped is counted so the reader
 * can see the walk was pruned. The tool's own implicit copies are treated the
 * other way — walked THROUGH, counted, never reported — because `connect a.p to
 * b.q` materialises a usage-scoped copy of each port tied to the declaration by
 * a `Redefinition`, and a walk that stopped at the copy could not reach the port
 * definition where the guidance was written. They are conduits, not
 * destinations. Neither counter includes the element asked about: that is the
 * question, not an exclusion.
 *
 * A model is a graph, not a tree — `part def A :> B` and `part def B :> A` is
 * illegal and parses anyway — so a visited set, not the shape of the data, is
 * what makes this terminate.
 *
 * Pure: reading a model never writes to it.
 */
export function promptsFor(model: Model, id: ElementId): PromptReport {
  const el = model.get(id);
  const element: ElementRef = el
    ? ref(model, el)
    : { id, eClass: '«unknown»', qualifiedName: '' };

  /** An element the guidance may hang on, and how the walk got to it. */
  interface Scope {
    el: ElementRecord;
    via: PromptRelation;
    distance: number;
  }

  const prompts: ApplicablePrompt[] = [];
  const visited = new Set<ElementId>(el ? [id] : []);
  // Nearest wins: a prompt reached as a child of a near scope is not reported
  // again when the walk meets it as a scope of its own further out.
  const reported = new Set<ElementId>();
  // Counted as SETS, not as increments, for the reason `impactClosure` gives:
  // an exclusion count larger than the model is a number nobody can check.
  const libraryDropped = new Set<ElementId>();
  const implicitCrossed = new Set<ElementId>();

  let frontier: Scope[] = el ? [{ el, via: 'self', distance: 0 }] : [];
  while (frontier.length > 0) {
    // Every step out of this whole level, gathered before any of it is taken,
    // so that "a type before an owner" can be decided across the level rather
    // than inside one scope's own two edges (see ORDER above). Deciding it per
    // scope orders the first hop right and then loses the rule: at distance two
    // the level is the concatenation of each scope's steps, so the owner of a
    // type — queued by whichever scope the walk reached first — would come out
    // ahead of the type of an owner, and would also be the one that claims the
    // element if both lead to the same place.
    const candidates: Scope[] = [];
    for (const scope of frontier) {
      const attachedTo = ref(model, scope.el);
      for (const candidate of [scope.el, ...model.children(scope.el.id)]) {
        if (reported.has(candidate.id)) continue;
        // The library and implicit filters apply to the PROMPT as well as to
        // the walk, so a library prompt reached from the element asked about —
        // the one scope the walk does not filter — is still never reported.
        if (!isUserElement(model, candidate)) continue;
        if (statementKindOf(model, candidate.id) !== 'prompt') continue;
        reported.add(candidate.id);
        prompts.push({
          prompt: ref(model, candidate),
          text: promptText(model, candidate),
          attachedTo,
          via: scope.via,
          distance: scope.distance,
        });
      }

      const owner = scope.el.ownerId != null ? model.get(scope.el.ownerId) : undefined;
      candidates.push(
        ...model
          .typesOf(scope.el.id)
          .map((t) => ({ el: t, via: 'type' as const, distance: scope.distance + 1 })),
        ...(owner ? [{ el: owner, via: 'owner' as const, distance: scope.distance + 1 }] : []),
      );
    }

    // Stable, so the order the model holds things in still decides ties within
    // each group; it only moves types ahead of owners.
    candidates.sort((a, b) => (a.via === 'type' ? 0 : 1) - (b.via === 'type' ? 0 : 1));

    const next: Scope[] = [];
    for (const step of candidates) {
      if (visited.has(step.el.id)) continue;
      if (isLibrary(step.el)) {
        libraryDropped.add(step.el.id);
        continue;
      }
      visited.add(step.el.id);
      if (!isUserElement(model, step.el)) implicitCrossed.add(step.el.id);
      next.push(step);
    }
    frontier = next;
  }

  return {
    element,
    prompts,
    libraryExcluded: libraryDropped.size,
    implicitExcluded: implicitCrossed.size,
    // Same axis as `impactClosure`: every scope the walk stood on, the element
    // asked about included.
    unresolvedTypings: countUnfollowedTypings(model, visited),
  };
}

/**
 * Namespace metaclasses: containers, not modelled things.
 *
 * They are `Definition`s to the metamodel, but "declared and never used" is not
 * a judgement that means anything about a container — a package is where the
 * model lives, not a thing the model uses. Nor would the rule pick out anything
 * useful if it were applied: `import` makes a package an endpoint like any
 * other (a `NamespaceImport` targets the package it imports and is sourced on
 * the one importing), so of the packages in a model loaded with the bundled
 * library, the only one with no edge at all is typically the reader's own root
 * package — which would head every report with a finding that is never a
 * finding.
 */
const NAMESPACE_KINDS = new Set(['Package', 'LibraryPackage']);

/** Definitions that are declared and then never used. */
export interface OrphanReport {
  /**
   * Definitions with no edge, in either direction, to anything in the reader's
   * own model.
   */
  orphans: ElementRef[];
  /** Definitions examined — the population `orphans` is a subset of. */
  definitionsExamined: number;
  /** Namespace packages skipped (see {@link NAMESPACE_KINDS}). */
  packagesSkipped: number;
  /** Bundled standard-library definitions skipped. */
  libraryExcluded: number;
  /** Implicit (re-derived) definitions skipped. */
  implicitExcluded: number;
}

/**
 * Definitions nothing uses: declared, complete, and connected to nothing.
 *
 * This is an INVENTORY, not a gate. Two validation rules already fail a check
 * over broken references — `dangling-endpoint` (an error: a relationship whose
 * endpoint id is not in the model) and `orphan-relationship` (a warning: a
 * relationship element with no owner) — and both are about relationships that
 * are wrong. Nothing here is wrong: a `part def` that no `part` instantiates
 * parses, binds and validates clean, and may be a library-in-progress, a
 * deliberate spare, or the leftover of a rename. So it is reported where a
 * reader asks for it and never as a diagnostic.
 *
 * The reading is "a DEFINITION with no edge, either way, to anything else in
 * the reader's model, and that no text outside it names", and the narrowing is the whole value of the report. The naive reading — any element
 * with no edges — is true of 67 of the 113 elements of the shipped UAV example,
 * because attributes, documentation and untyped parts legitimately have none;
 * a finding that fires on 59% of a clean model is not a finding. The narrow one
 * returns exactly `FlyMission` and `FlightModes` there, and `Drive` and
 * `VehicleStates` on the vehicle example: in both files, the behaviour the
 * author wrote out and never performed.
 *
 * "Used" means used HERE. An edge whose far end is a bundled library element,
 * or one of the tool's own implicit copies, is not the reader using anything —
 * counting it would let a definition be kept off this list by content the
 * reader cannot see, and would make this report disagree with every other one
 * in the module about whose model it is.
 *
 * What it therefore CANNOT see, all for the same reason — the rule is
 * deliberately conservative in BOTH directions, and an edge of any kind is
 * enough to keep a definition off the list:
 *
 * - a definition that specialises something and that nothing instantiates:
 *   `part def DeadSubclass :> Base` carries a `Subclassification`, so it counts
 *   as used, by whatever reads the specialisation;
 * - a definition used only through a name this tool finds nothing by (a name
 *   in a formula, a trigger or an annotation is followed, by
 *   `textReferencesTo`);
 * - dead content that is not a definition — an unreferenced attribute of a live
 *   part is invisible here, which is the price of not reporting 67 things.
 */
export function orphanReport(model: Model): OrphanReport {
  const orphans: ElementRef[] = [];
  let definitionsExamined = 0;
  let packagesSkipped = 0;
  let libraryExcluded = 0;
  let implicitExcluded = 0;

  for (const el of model.all()) {
    if (!isDefinition(el.eClass)) continue;
    // Ordered so each candidate is counted under exactly one heading: the
    // library's packages are the library's, not the reader's skipped namespaces.
    if (isLibrary(el)) {
      libraryExcluded++;
      continue;
    }
    if (!isUserElement(model, el)) {
      implicitExcluded++;
      continue;
    }
    if (NAMESPACE_KINDS.has(el.eClass)) {
      packagesSkipped++;
      continue;
    }
    definitionsExamined++;
    // One predicate over both directions and both ends: a definition that is
    // typed by nothing but specialises something IS used, and an edge that only
    // reaches the library or an implicit copy is NOT the reader using it. The
    // far end is what decides, because `edgesOf(...).length` counts an edge the
    // reader did not write as if they had.
    const usedHere = model.edgesOf(el.id).some((edge) =>
      [...(edge.source ?? []), ...(edge.target ?? [])].some((otherId) => {
        if (otherId === el.id) return false;
        const other = model.get(otherId);
        return other != null && isUserElement(model, other);
      }),
    );
    const isWithin = (id: ElementId): boolean => id === el.id || model.ancestors(id).some((a) => a.id === el.id);
    if (!usedHere && textReferencesTo(model, el.id).references.every((r) => isWithin(r.holder))) orphans.push(ref(model, el));
  }

  return { orphans, definitionsExamined, packagesSkipped, libraryExcluded, implicitExcluded };
}

/* ───────────────────────── Connectivity report ──────────────────────────── */

/** One declared port as it occurs under one part usage. */
export interface PortOccurrence {
  /** The part usage the port occurs under. */
  part: ElementRef;
  /** The port, as declared on that part's type (or on the part itself). */
  port: ElementRef;
}

/** Ports, connections, and which ports are left unconnected. */
export interface ConnectivityReport {
  /**
   * Connections written with three or more ends (`interface connect (a.p, b.p, c.p)`, §8.2.2.13 NaryConnectorPart).
   * Their ends are owned end features, not a source and a target, and this report does not read them: the ports they
   * reach are not counted as connected. Listed so the headline is not read as covering them.
   */
  naryUnread: ElementRef[];
  /** Every declared port, and whether some connection joins it in some place: `no` for those of {@link unconnectedPorts}. */
  ports: (ElementRef & Answered)[];
  answers: AnswerCounts;
  portCount: number;
  connectionCount: number;
  connectedPortCount: number;
  /**
   * Declared ports that NO usage of them is wired to anything.
   *
   * Read it at the granularity it is: a port declared on a `part def` used
   * three times is one entry here, and it stays off this list as soon as any
   * one of the three is connected. The per-usage question — "which end is
   * dangling in THIS part?" — is {@link unconnectedPortUsages}.
   */
  unconnectedPorts: ElementRef[];
  /**
   * The (part usage, declared port) pairs this walk found with nothing wired to
   * them — every one it can see, at the granularity it sees them.
   *
   * NOT a complete list of dangling ends, and it must not be read as one:
   * occurrences are enumerated per part USAGE the user wrote, not per instance
   * path, so a nested part inside a definition used twice contributes ONE
   * occurrence for two ends. Wiring either end clears the pair. When that can
   * be happening, {@link sharedOccurrences} says how often.
   *
   * `unconnectedPorts` cannot answer this on its own: when one `part def` is
   * used twice, connecting one usage's port marks the DECLARATION connected,
   * so a genuinely dangling end in the other usage disappears from a report
   * whose whole job is to surface it. Ports occur per usage, so the dangling
   * ends are reported per usage too.
   *
   * Occurrences come from each part usage's types (and their supertypes), plus
   * any port the part usage declares itself. A port on a definition that is
   * never used has no occurrence and appears only in `unconnectedPorts`.
   *
   * One joined under another name of the port or of the part is wired ({@link otherNames}).
   * An occurrence counts as wired when a connection names its port in ANY of
   * the scopes it inherits the port from — the usage, or the definition (or
   * supertype) the port is declared on — with both halves of the key normalised
   * the same way, through {@link liftImplicitEndpoint}. Reading the two halves
   * differently is what made `examples/vehicle.sysml` list three wired ends as
   * dangling: a connection written inside `part vehicle : Vehicle` names
   * usage-scoped copies of the PART as well as of the port, so the wired set was
   * keyed on `vehicle::engine` while this list was keyed on `Vehicle::engine`.
   * Ignoring the inherited scopes has the same effect one level up, on a
   * `connection` written inside the `part def` that owns both ports.
   */
  unconnectedPortUsages: PortOccurrence[];
  /**
   * Declared ports this report cannot answer for at both granularities at once.
   *
   * A port here is counted CONNECTED by the declaration-level walk while every
   * one of its occurrences is dangling — the two halves contradicting each
   * other about the same port. That is not a fact about the model, it is this
   * function failing to reconcile its own two readings, and it is named in one
   * place rather than left to a reader to spot by diffing two lists. A port
   * with no occurrence at all (declared on a definition nothing uses, or on a
   * constraint definition) is not a contradiction and is not listed.
   *
   * The opposite direction cannot arise: a wired occurrence marks its lifted
   * port connected through the same set, so an occurrence cannot be wired while
   * its declaration is not.
   */
  unreconciledPorts: ElementRef[];
  /**
   * Occurrences in {@link unconnectedPortUsages}' population that stand for
   * more than one instance end, so this report cannot separate them.
   *
   * A part usage nested in a definition is copied into every usage of that
   * definition, and the copies are implicit — the occurrence walk sees the one
   * declaration. `part def Rig { part e : Engine; } part v1 : Rig { connect
   * e.p to …; } part v2 : Rig;` has two `e.p` ends, one wired and one not, and
   * one occurrence covering both: wiring `v1`'s clears the row and `v2`'s
   * dangling end has nowhere to appear.
   *
   * Zero means every occurrence stands for exactly one end and the per-usage
   * list is as complete as it reads. Non-zero means it is not, and the number
   * is published for the same reason the excluded counts are: a question this
   * walk could not decide must not be served as a decided absence.
   */
  sharedOccurrences: number;
  connections: Array<{
    connection: ElementRef;
    /**
     * The endpoint ids exactly as the model records them — usage-scoped copies
     * included. Two usages of one definition have DISTINCT endpoints here;
     * `sourcePorts`/`targetPorts` is where they become the same declared port.
     */
    source: string[];
    /** As recorded, like `source`. */
    target: string[];
    /** `source` lifted onto the declared ports counted by `portCount`. */
    sourcePorts: string[];
    /** `target` lifted onto the declared ports counted by `portCount`. */
    targetPorts: string[];
  }>;
  /** Bundled standard-library ports and connections left out of the counts. */
  libraryExcluded: number;
  /**
   * Implicit usage-scoped port copies left out of `portCount`: they are
   * duplicates of a declared port, not ports of their own.
   */
  implicitExcluded: number;
  /**
   * Connection endpoints that named such a copy and were resolved back to the
   * feature it redefines.
   *
   * Reported because it is the difference between "this model has 14 connected
   * ports" and "this report quietly rewrote 18 endpoint references to get
   * there" — and because a model with implicit copies but zero resolved
   * endpoints is the signature of the lift having stopped working.
   *
   * "Feature", not "port": the lift runs on every endpoint of every connection
   * kind, and an `Allocation` or `Flow` end can be a part, an item or an
   * attribute.
   */
  implicitResolved: number;
}

/**
 * The declared feature an implicit connector endpoint stands for, or `id` itself.
 *
 * `connect a.p to b.p` materialises a usage-scoped copy of each port under the
 * PART and wires the connection to the copies, each carrying a `Redefinition`
 * to the port declared on the part's type. The chain is followed to its end
 * (a nested feature chain makes a copy of a copy) and guarded against a cycle.
 *
 * It is a FEATURE, not necessarily a port: `Allocation` and `Flow` ends can be
 * parts, items or attributes, and they are lifted by the same rule.
 *
 * The lift is a mapping, not a replacement. Two usages of one part definition
 * lift onto the SAME declared port, so substituting the lifted id for the raw
 * one would turn `connect a.p to b.p` into a self-edge on `T::p` — the
 * definition-edge collapse the endpoint materialisation exists to prevent.
 * Callers keep both ends of the mapping.
 */
function liftImplicitEndpoint(model: Model, id: ElementId): ElementId {
  const seen = new Set<ElementId>([id]);
  let current = id;
  for (;;) {
    const el = model.get(current);
    if (!el || el.attrs.implicit !== true) return current;
    const redefined = model
      .edgesOf(current)
      .find((e) => e.eClass === COPY_TIE && (e.source ?? []).includes(current))
      ?.target?.[0];
    if (redefined == null || seen.has(redefined) || !model.get(redefined)) return current;
    seen.add(redefined);
    current = redefined;
  }
}

/**
 * Every (part usage, declared port) pair in the user's model.
 *
 * A port is declared once and OCCURS once per usage of the thing that declares
 * it. `part def Node { in port a; out port b; }` with two `Node` parts has two
 * ports and four ends, and only the ends can be dangling — which is why the
 * connectivity report cannot answer "what is unwired?" from the declarations
 * alone.
 *
 * Occurrences are collected from the part usage's types and their supertypes
 * (a `part def` that specialises another inherits its ports), cycle-guarded,
 * plus any port the part usage declares itself. Library ports are skipped by
 * the same predicate as everywhere else, so walking into the implicit library
 * supertypes every `part def` gets costs a traversal, not rows.
 *
 * Each occurrence carries the SCOPES it was found through — the usage itself
 * and its type closure, in walk order. An occurrence inherits its port from
 * those scopes, so it inherits the connections written in them too, and the
 * caller needs the same list to decide whether an end is wired. Without it a
 * `connection` written inside the `part def` that owns both ports wires the
 * declarations and NO usage, so every usage of that definition read as dangling
 * while the declaration-level half of the same report called the ports wired.
 */
interface PortOccurrenceRecord {
  part: ElementRecord;
  port: ElementRecord;
  scopes: ElementId[];
}

/**
 * The scopes an element inherits its members from: itself, then its types and
 * their supertypes in walk order, cycle-guarded.
 *
 * One walk used twice, deliberately. `portOccurrences` collects a part usage's
 * ports from these scopes, and `connectivityReport` asks the same question of a
 * connection's owner to decide which scope that connection may wire. Computing
 * them differently is how the two halves of one report end up meaning two
 * things.
 */
function scopeClosure(model: Model, id: ElementId): ElementId[] {
  const scopes: ElementId[] = [id];
  const seen = new Set<ElementId>([id]);
  const queue = model.typesOf(id);
  while (queue.length > 0) {
    const type = queue.shift()!;
    if (seen.has(type.id)) continue;
    seen.add(type.id);
    scopes.push(type.id);
    queue.push(...model.typesOf(type.id));
  }
  return scopes;
}

/**
 * A definition a usage can INSTANTIATE.
 *
 * `isDefinition` counts `Package` and `LibraryPackage`, and a package is a
 * namespace: its members exist once, no matter how many usages sit beside them.
 * Both places below multiply or gate on "how many usages of this definition
 * exist", and a package would answer that question with a number that means
 * nothing.
 */
function isInstantiableDefinition(eClass: string): boolean {
  return isDefinition(eClass) && eClass !== 'Package' && eClass !== 'LibraryPackage';
}

function portOccurrences(model: Model): PortOccurrenceRecord[] {
  const out: PortOccurrenceRecord[] = [];
  for (const part of model.ofKind('PartUsage')) {
    if (!isUserElement(model, part)) continue;
    const scopes = scopeClosure(model, part.id);
    const seenPorts = new Set<ElementId>();
    for (const scope of scopes) {
      for (const child of model.children(scope)) {
        if (child.eClass !== 'PortUsage' || !isUserElement(model, child)) continue;
        if (seenPorts.has(child.id)) continue;
        seenPorts.add(child.id);
        out.push({ part, port: child, scopes });
      }
    }
  }
  return out;
}

/**
 * The other names of a part and of a port, for {@link connectivityReport}: joined under one, it is joined.
 *
 * A port that redefines another is that port (KerML §7.3.4.5). One that subsets another is a value of it (§7.3.4.4), and all of
 * it where the other has one value only: joined, it joins the other, and the other joins it where they are the same. So with a
 * part, which goes by the name of what it is given or bound to as well (SysML v2 §7.13.3). A name written in a special of the
 * definition that declares the part is no name of it in the others of that definition, and is not taken for one.
 */
interface OtherNames {
  parts: (id: ElementId) => ElementId[];
  /** Of the ports `among`. */
  ports: (id: ElementId, among: ReadonlySet<ElementId>) => ElementId[];
  /** The declared ports joined where those of `joined` are. */
  joinedWith: (joined: ReadonlySet<ElementId>) => Set<ElementId>;
}

function otherNames(model: Model): OtherNames {
  const push = (m: Map<ElementId, ElementId[]>, k: ElementId, v: ElementId): void => { m.set(k, [...(m.get(k) ?? []), v]); };
  const [redefined, redefining, general, special, equal] = Array.from({ length: 5 }, () => new Map<ElementId, ElementId[]>());
  const inSpecialOf = (at: ElementRecord, x: ElementRecord): boolean =>
    at.ownerId !== null && x.ownerId !== null && at.ownerId !== x.ownerId && generalizationsOf(model, at.ownerId).some((g) => g.id === x.ownerId);
  for (const r of model.ofKind('Redefinition', 'Subsetting', 'ReferenceSubsetting')) {
    const s = model.get(r.source?.[0] ?? '');
    if (s === undefined || s.attrs.implicit === true || (s.eClass !== 'PortUsage' && s.eClass !== 'PartUsage')) continue;
    for (const id of r.target ?? []) {
      const t = model.get(liftImplicitEndpoint(model, id));
      if (t === undefined || t.eClass !== s.eClass || !isUserElement(model, t)) continue;
      if (s.eClass === 'PartUsage' && (r.eClass === 'Redefinition' || inSpecialOf(s, t))) continue;
      push(r.eClass === 'Redefinition' ? redefined : general, s.id, t.id);
      push(r.eClass === 'Redefinition' ? redefining : special, t.id, s.id);
    }
  }
  const same = (at: ElementRecord, a: ElementRecord | undefined, b: ElementRecord | undefined): void => {
    if (a?.eClass !== 'PartUsage' || b?.eClass !== 'PartUsage' || a.id === b.id || inSpecialOf(at, a) || inSpecialOf(at, b)) return;
    push(equal, a.id, b.id);
    push(equal, b.id, a.id);
  };
  const lifted = (id: ElementId | undefined): ElementRecord | undefined => (id === undefined ? undefined : model.get(liftImplicitEndpoint(model, id)));
  for (const e of model.all()) {
    if (e.attrs.isLibrary === true) continue;
    if (e.eClass === 'PartUsage' && typeof e.attrs.value === 'string' && e.ownerId !== null) same(e, e, lifted(resolveFullName(model, e.attrs.value, e.ownerId, { exclude: e.id })?.id));
    else if (isBindingEdge(e)) same(e, lifted(e.source?.[0]), lifted(e.target?.[0]));
  }
  const of = (m: Map<ElementId, ElementId[]>, id: ElementId): ElementId[] => m.get(id) ?? [];
  // One value at the most: as written, or as what it redefines or subsets has, or by default in a definition or a usage and not
  // in a package (SysML v2 §7.6.3).
  const singles = new Map<ElementId, boolean>();
  const single = (id: ElementId): boolean => {
    const known = singles.get(id);
    if (known !== undefined) return known;
    singles.set(id, false);
    const el = model.require(id);
    const above = [...of(redefined, id), ...of(general, id)];
    const owner = el.ownerId === null ? undefined : model.get(el.ownerId);
    const own = typeof el.attrs.multiplicity === 'string' && el.attrs.multiplicity.trim() !== '';
    const is = own ? valuesOf(model, el).hi <= 1 : above.length > 0 ? above.some(single) : owner !== undefined && !NAMESPACE_KINDS.has(owner.eClass);
    singles.set(id, is);
    return is;
  };
  const walk = (start: Iterable<ElementId>, step: (id: ElementId) => ElementId[]): Set<ElementId> => {
    const seen = new Set(start);
    for (const id of seen) for (const next of step(id)) seen.add(next);
    return seen;
  };
  // A general of several values is joined with each of them, and leads to no other one.
  const names = (id: ElementId, among?: ReadonlySet<ElementId>): ElementId[] => {
    const many = new Set<ElementId>();
    const all = walk([id], (x) => [...of(redefined, x), ...of(redefining, x), ...of(special, x), ...of(equal, x),
      ...of(general, x).filter((g) => single(g) || (many.add(g), false))].filter((y) => among === undefined || among.has(y)));
    return [...new Set([...all, ...many])];
  };
  return {
    parts: (id) => names(id),
    ports: names,
    joinedWith: (joined) => walk(joined, (x) => [...of(redefined, x), ...of(general, x), ...(single(x) ? of(special, x).filter((s) => model.get(s)?.ownerId === model.get(x)?.ownerId) : [])]),
  };
}

/**
 * Inventory of ports (PortUsage) and connection-like edges, flagging ports not
 * referenced by any connection endpoint as unconnected.
 *
 * Counts the USER's ports, and resolves every endpoint onto them. The filter
 * alone is not enough and is worse than nothing: on the shipped UAV example the
 * 9 connections reference only implicit copies, so dropping the copies from the
 * port list — without lifting the endpoints that name them — turns "37 ports,
 * 23 unconnected" into "15 ports, 15 unconnected", which is a new wrong answer
 * and a more believable one. With the lift it is 15 ports, 14 connected, and
 * the one genuinely dangling port is the finding worth reading.
 *
 * Each connection carries BOTH forms of its endpoints: `source`/`target` as the
 * model records them, and `sourcePorts`/`targetPorts` lifted onto the ports the
 * inventory counts. Reporting only the lifted form would make `connect a.p to
 * b.p` between two usages of one definition read as a self-edge on the
 * definition's port; reporting only the raw form leaves ids in the list that
 * are absent from the inventory, which is unusable to a caller joining the two.
 *
 * The declaration-level and the per-usage answers are two readings of ONE walk,
 * so they are keyed identically — part and port both lifted — and the report
 * checks that they agree ({@link ConnectivityReport.unreconciledPorts}) instead
 * of publishing two lists and leaving the reader to find the contradiction.
 */
/** User connections with three or more owned ends and no source/target: the n-ary form the endpoint readers skip. */
export function naryConnections(model: Model): ElementRecord[] {
  return model.all().filter(
    (e) =>
      CONNECTION_KINDS.has(e.eClass) &&
      isUserElement(model, e) &&
      (e.source?.length ?? 0) + (e.target?.length ?? 0) === 0 &&
      model.children(e.id).filter((c) => c.attrs.isEnd === true).length >= 3,
  );
}

export function connectivityReport(model: Model): ConnectivityReport {
  const portCandidates = model.ofKind('PortUsage');
  const ports = portCandidates.filter((p) => isUserElement(model, p));
  const connectionCandidates = model
    .all()
    .filter(
      (e) => CONNECTION_KINDS.has(e.eClass) && ((e.source?.length ?? 0) + (e.target?.length ?? 0) > 0),
    );
  const connections = connectionCandidates.filter((c) => isUserElement(model, c));

  const connectedPortIds = new Set<string>();
  // Which OCCURRENCE each endpoint wires up, keyed `<scope> NUL <declared
  // port>`: the lifted id alone cannot say which of a definition's usages the
  // endpoint belonged to, and that is exactly what a dangling end is.
  //
  // The scope is the LIFTED OWNER of the endpoint feature — the part usage the
  // endpoint copy hangs under, normalised through the same lift as the port so
  // both halves of the key mean one thing. When that owner is a DEFINITION the
  // endpoint IS the definition's own feature, and naming it does not say which
  // usage of the definition was meant; it wires every usage only when the
  // connection is written inside that definition's own scope (`part def B { in
  // port q; connect ... to q; }`), which is what `writtenIn` below decides. A
  // connector end that reaches a definition's feature from OUTSIDE — `connect
  // A::p to B::q` at package scope — wires no occurrence at all, and
  // `unreconciledPorts` is where the report says so, rather than reporting
  // every usage of `A` as wired on the strength of one two-ended connector.
  const OCC = '\u0000';
  const wiredOccurrences = new Set<string>();
  let implicitResolved = 0;
  const lift = (ids: readonly ElementId[], writtenIn: ReadonlySet<ElementId>): ElementId[] =>
    ids.map((id) => {
      const lifted = liftImplicitEndpoint(model, id);
      if (lifted !== id) implicitResolved++;
      connectedPortIds.add(lifted);
      // The PART half is lifted exactly like the port half. A connection
      // written inside a part usage — `part vehicle : Vehicle { connect
      // engine.fuelOut to fuelIn; }` — names a usage-scoped copy of the port
      // under a usage-scoped copy of the PART, so the raw owner is
      // `vehicle::engine` while `portOccurrences` walks declarations and holds
      // `Vehicle::engine`. Normalising one half and not the other made every
      // wired end of that example turn up in the dangling list, under a
      // headline that called the very same ports wired.
      const owner = model.get(id)?.ownerId;
      if (owner != null) {
        const scope = liftImplicitEndpoint(model, owner);
        const scopeEl = model.get(scope);
        if (scopeEl == null || !isInstantiableDefinition(scopeEl.eClass) || writtenIn.has(scope)) {
          wiredOccurrences.add(`${scope}${OCC}${lifted}`);
        }
      }
      return lifted;
    });
  const endpoints = connections.map((c) => {
    const source = [...(c.source ?? [])];
    const target = [...(c.target ?? [])];
    // The scopes this connection speaks for: its own lifted owner, and whatever
    // that owner inherits from — a connection written in `part def B :> A0` may
    // wire a port `A0` declares, and it wires it in every usage of `B`.
    const writtenIn = new Set<ElementId>(
      c.ownerId == null ? [] : scopeClosure(model, liftImplicitEndpoint(model, c.ownerId)),
    );
    return {
      connection: ref(model, c),
      source,
      target,
      sourcePorts: lift(source, writtenIn),
      targetPorts: lift(target, writtenIn),
    };
  });

  const occurrences = portOccurrences(model);
  // An occurrence is wired by a connection written in ANY scope it inherits the
  // port from — the usage itself, or the definition (or supertype) the port is
  // declared on — because a connection in the definition wires every usage of
  // it. This is the same closure `portOccurrences` used to decide the
  // occurrence exists at all: one walk, one reading of what an occurrence is.
  // And by one written with another name of the part or of the port ({@link otherNames}).
  const names = otherNames(model);
  const portsOf = new Map<ElementId, { scopes: ElementId[]; ports: Set<ElementId> }>();
  for (const o of occurrences) {
    const of = portsOf.get(o.part.id);
    if (of) of.ports.add(o.port.id);
    else portsOf.set(o.part.id, { scopes: o.scopes, ports: new Set([o.port.id]) });
  }
  const partNames = new Map<ElementId, { scopes: ElementId[]; ports: Set<ElementId> }>();
  const namedAs = (part: ElementId): { scopes: ElementId[]; ports: Set<ElementId> } => {
    let of = partNames.get(part);
    if (of === undefined) {
      const all = names.parts(part);
      of = {
        scopes: [...new Set(all.flatMap((p) => portsOf.get(p)?.scopes ?? [p]))],
        ports: new Set(all.flatMap((p) => [...(portsOf.get(p)?.ports ?? [])])),
      };
      partNames.set(part, of);
    }
    return of;
  };
  const wiredMemo = new Map<PortOccurrenceRecord, boolean>();
  const isWired = (o: PortOccurrenceRecord): boolean => {
    let wired = wiredMemo.get(o);
    if (wired === undefined) {
      const { scopes, ports: among } = namedAs(o.part.id);
      wired = names.ports(o.port.id, among).some((port) => scopes.some((scope) => wiredOccurrences.has(`${scope}${OCC}${port}`)));
      wiredMemo.set(o, wired);
    }
    return wired;
  };
  const joinedPortIds = names.joinedWith(new Set([...connectedPortIds, ...occurrences.filter(isWired).map((o) => o.port.id)]));
  const unconnectedPorts = ports
    .filter((p) => !joinedPortIds.has(p.id))
    .map((p) => ref(model, p));
  const unconnectedPortUsages = occurrences
    .filter((o) => !isWired(o))
    .map((o) => ({ part: ref(model, o.part), port: ref(model, o.port) }));

  // The two granularities have to be reconcilable, and the check is cheap
  // enough to run rather than to trust: a port the declaration-level walk calls
  // wired must be wired in at least one of its occurrences. When it is not, the
  // two lists disagree about the same port and the report says so once —
  // dropping a row to make them line up would be inventing an answer.
  const wiredOccurrenceCounts = new Map<ElementId, number>();
  for (const o of occurrences) {
    const wired = isWired(o) ? 1 : 0;
    wiredOccurrenceCounts.set(o.port.id, (wiredOccurrenceCounts.get(o.port.id) ?? 0) + wired);
  }
  const unreconciledPorts = ports
    .filter((p) => connectedPortIds.has(p.id) && wiredOccurrenceCounts.get(p.id) === 0)
    .map((p) => ref(model, p));

  // How many occurrences this walk cannot answer per instance. A nested `part e
  // : Engine` declared inside a `part def` used twice exists twice at runtime,
  // but `portOccurrences` walks the part usages the AUTHOR wrote and sees one —
  // `Rig::e` — standing for both ends. Wiring either end marks that single
  // occurrence wired, and the other, genuinely dangling, has no row to appear
  // on. Counting the implicit copies would not find it: a usage-scoped copy is
  // materialised only where a connection names one, so the unwired usage — the
  // interesting one — has no copy at all.
  //
  // So it is counted structurally: how many instances of the occurrence's part
  // the model implies, by multiplying up the containment chain. That is a
  // granularity this report does not have, not a fact about the model, and it
  // is published for the same reason the excluded counts are — an empty
  // dangling list must not read as "nothing is unwired" when the walk could not
  // have seen the dangling end.
  const usagesOfType = new Map<ElementId, ElementId[]>();
  for (const part of model.ofKind('PartUsage')) {
    if (!isUserElement(model, part)) continue;
    for (const scope of scopeClosure(model, part.id)) {
      if (scope === part.id) continue;
      const known = usagesOfType.get(scope);
      if (known) known.push(part.id);
      else usagesOfType.set(scope, [part.id]);
    }
  }
  const multiplicities = new Map<ElementId, number>();
  const multiplicityOf = (id: ElementId, onPath: Set<ElementId>): number => {
    const cached = multiplicities.get(id);
    if (cached != null) return cached;
    // A containment cycle is a broken model, not a multiplier: stop at one
    // rather than let the walk inflate the number it is about to publish.
    if (onPath.has(id)) return 1;
    onPath.add(id);
    const owner = model.get(id)?.ownerId;
    const ownerEl = owner == null ? undefined : model.get(owner);
    let n = 1;
    if (ownerEl != null && isInstantiableDefinition(ownerEl.eClass)) {
      n = 0;
      for (const user of usagesOfType.get(ownerEl.id) ?? []) n += multiplicityOf(user, onPath);
    } else if (ownerEl != null && ownerEl.eClass === 'PartUsage') {
      n = multiplicityOf(ownerEl.id, onPath);
    }
    onPath.delete(id);
    multiplicities.set(id, n);
    return n;
  };
  const sharedOccurrences = occurrences.filter(
    (o) => multiplicityOf(o.part.id, new Set<ElementId>()) > 1,
  ).length;

  const candidates = [...portCandidates, ...connectionCandidates];
  const naryUnread = naryConnections(model).map((c) => ref(model, c));
  const unreconciled = new Set(unreconciledPorts.map((p) => p.id));
  const portAnswer = (p: ElementRef): Answered =>
    unreconciled.has(p.id)
      ? answerOfPort(false, 'a connection joins the port where it is declared, and none is found in any place it is used')
      : answerOfPort(joinedPortIds.has(p.id), naryUnread.length === 0 ? undefined : 'no connection of two ends joins it, and one of three or more ends is not read');
  return {
    ...withAnswers('connectivity', 'ports', ports.map((p) => ref(model, p)), portAnswer),
    portCount: ports.length,
    connectionCount: connections.length,
    connectedPortCount: ports.filter((p) => joinedPortIds.has(p.id)).length,
    unconnectedPorts,
    unconnectedPortUsages,
    unreconciledPorts,
    sharedOccurrences,
    connections: endpoints,
    naryUnread,
    libraryExcluded: candidates.filter(isLibrary).length,
    implicitExcluded: candidates.filter((e) => !isLibrary(e) && !isUserElement(model, e)).length,
    implicitResolved,
  };
}

/* ─────────────────────────── Signature census ───────────────────────────── */

/**
 * Base metaclasses that model a BEHAVIOUR a part could own.
 *
 * The transposed dependency template — "this part's `in` port may be used
 * inside it to obtain that `out` port" — is intra-procedure in its source, and
 * a part with no body has nothing to compute one from. This set is how the
 * census asks whether any part in the model has a body at all.
 *
 * Matched with {@link isKindOf} and NOT by equality, because the canonical way
 * a part owns a behaviour in this notation is `perform action` / `exhibit
 * state`, which map to `PerformActionUsage` and `ExhibitStateUsage` — subtypes
 * of the kinds below, and invisible to an exact-match set. A census that read
 * the two most idiomatic bodies in the language as "no body at all" would be
 * publishing its own blind spot as a measurement of the corpus.
 */
const BEHAVIOUR_BASE_KINDS: readonly string[] = [
  'ActionUsage',
  'ActionDefinition',
  'StateUsage',
  'StateDefinition',
  'CalculationUsage',
  'CalculationDefinition',
];

/** Does `eClass` model a behaviour — itself, or as a subtype of one? */
const ownsBehaviour = (eClass: string): boolean =>
  BEHAVIOUR_BASE_KINDS.some((k) => isKindOf(eClass, k));

/**
 * Base metaclasses whose directed features are PARAMETERS, not boundary ports.
 *
 * `constraint def EnduranceRule { in cap : …; in p : …; }` declares two `in`
 * features that the port inventory counts as ports, because that is what the
 * graph says they are. They are parameters of a constraint, and a census that
 * did not say so would let a port inventory be read as a system boundary — on
 * `examples/views-tour.sysml` four of six "ports", and all four the report
 * calls unconnected.
 *
 * Matched with {@link isKindOf} for the same reason as
 * {@link BEHAVIOUR_BASE_KINDS}: `assert constraint`, `satisfy requirement`,
 * `concern` and `viewpoint` are all subtypes of the kinds below and all own
 * parameters, and an exact-match set would label theirs as ports.
 */
const PARAMETER_OWNER_BASE_KINDS: readonly string[] = [
  'ConstraintUsage',
  'ConstraintDefinition',
  'RequirementUsage',
  'RequirementDefinition',
  'CalculationUsage',
  'CalculationDefinition',
];

/** Does `eClass` own PARAMETERS rather than boundary ports? */
const ownsParameters = (eClass: string): boolean =>
  PARAMETER_OWNER_BASE_KINDS.some((k) => isKindOf(eClass, k));

/**
 * The direction a port really carries, conjugation applied.
 *
 * Read through {@link portFacets} and nowhere else: `attrs.direction` alone
 * misses an inherited direction and misses conjugation entirely, so `~T` reads
 * as its own opposite. `inout` is not flipped — it is both directions already.
 */
function effectiveDirection(model: Model, id: ElementId): 'in' | 'out' | 'inout' | undefined {
  const facets = portFacets(model, id);
  if (facets?.direction === undefined) return undefined;
  const declared = facets.direction;
  if (declared === 'inout') return 'inout';
  if (declared !== 'in' && declared !== 'out') return undefined;
  if (!facets.conjugated) return declared;
  return declared === 'in' ? 'out' : 'in';
}

/**
 * Is this feature directed — on its own declaration, or on one it redefines?
 *
 * {@link portFacets} is the only correct reading of a PORT's direction, and it
 * answers `undefined` for anything that is not a `PortUsage`. The features
 * inside a `port def` are attributes and items, so the same question has to be
 * asked of them directly, and it is asked the same WAY — declared here, or
 * inherited through the generalization closure. Reading `attrs.direction` alone
 * would miss `port def RR :> PP { attribute :>> a; }`, where `a` carries `PP`'s
 * direction and declares none of its own.
 *
 * Conjugation does not enter: a `~` flips the directions a port USAGE carries,
 * and this counts features on the definition side, where there is no usage to
 * conjugate.
 */
function featureIsDirected(model: Model, id: ElementId): boolean {
  const el = model.get(id);
  if (el === undefined) return false;
  if (typeof el.attrs.direction === 'string') return true;
  return generalizationsOf(model, id).some((g) => typeof g.attrs.direction === 'string');
}

/**
 * What this model holds that a signature reading could be built from.
 *
 * WHY IT IS A CENSUS AND NOT A CHECK. The consistency conditions it measures
 * for — does every `in` port influence some `out` port, does every `out` port
 * depend on some `in` port — presuppose a dependency relation INSIDE a part,
 * and the connector graph is the composition of such relations across part
 * boundaries rather than any part's own. Whether that relation exists in real
 * models is a question about the models, so it is measured before it is
 * answered: a check that fires on every port of every model reports nothing,
 * and this census is what would say so.
 *
 * WHAT IT IS NOT. No field here is named for a dependency and none is derived
 * from one. A `connect` is a structural fact; it is not a guarantee that
 * anything is transported, and reading it as value flow is a refusal this tool
 * already makes elsewhere.
 */
export interface SignatureCensus {
  /**
   * Parts that declare a directed port, own an internal part, AND wire the two
   * together.
   *
   * The shape a dependency template could be derived from: a boundary, and
   * something behind it that the boundary actually reaches. The wiring is part
   * of the question and not a refinement of it — a part whose boundary port is
   * wired only to the OUTSIDE, over internal parts it never touches, offers a
   * template exactly as empty as a part with no internal structure at all
   * (`examples/views-tour.sysml`'s `Drone` is that part, measured).
   *
   * Counted on the element that DECLARES the pair, so one structure is counted
   * once — a usage of a definition is the same part, and counting both would
   * report two templates where the model offers one.
   */
  partsWithBoundaryPortsAndInternalParts: number;
  /** Parts (usages and definitions) in the user's model — the denominator. */
  parts: number;
  /**
   * Connectors whose two ends are ports of the SAME part: an intra-part relation.
   *
   * Decided on the RAW connector ends, never on their lifted form: two usages
   * of one `part def` lift onto the same declared port, so `connect a1.o to
   * a2.i` between two distinct parts would read as a relation inside one. That
   * substitution is the definition-edge collapse the endpoint materialisation
   * exists to prevent, and this is the field §3.7b's release gate is read off.
   */
  sameOwnerPortRelations: number;
  /**
   * Directed features a `port def` holds — a signature on the port itself.
   *
   * Counts FEATURES, not port definitions: one `port def` with three directed
   * features contributes three. Declared on the feature or inherited by it.
   */
  directedFeaturesInPortDefs: number;
  /** Parts that own a behaviour, and therefore have a body to read a template from. */
  partsOwningBehaviour: number;
  /** Item/object flows the user wrote: a `connect` that does state a payload. */
  userItemFlows: number;
  /** Binding equivalence classes touching the user's model. */
  nonLibraryBindingClasses: number;
  /** Ports in the inventory that are parameters of a constraint, not boundary ports. */
  constraintParametersCountedAsPorts: number;
  /** Ports that are `inout`, counted once here and once in EACH of the two below. */
  inoutPorts: number;
  /** Ports readable as an import (`in`), an `inout` port among them. */
  importPorts: number;
  /** Ports readable as an export (`out`), the same `inout` port among them. */
  exportPorts: number;
  /**
   * Connector metaclasses in `CONNECTOR_KINDS` that `CONNECTION_KINDS` omits.
   *
   * `connectivityReport` reads the graph through `CONNECTION_KINDS` while
   * `isConnector` accepts `CONNECTOR_KINDS`, and the delta is a fact about this
   * tool that a reader of the inventory would otherwise have to find by diffing
   * two source files. Computed from those two sets, so aligning THEM empties
   * this row rather than leaving a stale list behind.
   *
   * It compares two sets, and says so: other, narrower lists of connector kinds
   * exist in this tree (`connection-compatibility` walks three, the diagram
   * regrouper seven), and emptying this row would not reconcile them.
   */
  connectorKindsOutsideTheWalk: string[];
  /** Elements of those kinds in the user's model — how much the delta costs HERE. */
  connectorElementsOutsideTheWalk: number;
  /**
   * Declared connections whose every end lifts onto a port the inventory counts.
   *
   * The word a reader expects here is reserved by this lane's claims guard and
   * is not used: a connection between two counted ports is a structural fact
   * about the inventory, and saying anything stronger about what the connection
   * achieves is the claim this census exists not to make.
   */
  connectionsBetweenCountedPorts: number;
  /**
   * Is the port graph free of directed cycles — `null` when undecidable here?
   *
   * `false` withholds {@link longestDirectedChain}: the longest simple path in
   * a cyclic graph is not something this walk decides, and a number it could
   * not decide must not be published as one it did.
   *
   * `null` says the question itself could not be put. The graph's nodes are
   * port OCCURRENCES as `connectivityReport` enumerates them, and when
   * `ConnectivityReport.sharedOccurrences` is non-zero an occurrence stands for
   * more than one instance end — so two distinct ends could be merged into one
   * node and invent a cycle, or a chain, that no instance of the model has.
   * Rather than publish either, both fields go silent.
   */
  portGraphAcyclic: boolean | null;
  /**
   * The longest chain of connectors between two port occurrences, or `null`.
   *
   * `null` means that no port reaches another, that the graph has a cycle, or
   * that the graph could not be read per occurrence at all —
   * {@link portGraphAcyclic} is which. A chain of connectors, and nothing more:
   * the hops are edges somebody drew, not transfers anybody promised.
   *
   * Both ends are OCCURRENCES — a part occurrence and the port declared on it
   * — never bare declarations, because a chain over declarations composes edges
   * that meet only on paper. `part s : Src; part h1 : Hub; part h2 : Hub; part
   * k : Snk;` with `s.o -> h1.p` and `h2.p -> k.i` has two 1-hop chains, and a
   * graph keyed on declared ports would report one 2-hop chain from `s` to `k`
   * that no wire in the model joins.
   *
   * And the chain never composes THROUGH a part: an `in` occurrence and an
   * `out` occurrence of one part are two nodes with no edge between them,
   * because the relation that would join them is the intra-part dependency this
   * whole census exists to report the absence of.
   */
  longestDirectedChain: { from: PortEnd; to: PortEnd; hops: number } | null;
}

/** One end of a chain: the port, and the occurrence of the part it sits on. */
export interface PortEnd {
  /** The part occurrence (or, for a port declared on a definition, that type). */
  owner: ElementRef;
  /** The declared port the inventory counts. */
  port: ElementRef;
}

/**
 * Measure {@link SignatureCensus} over `model`.
 *
 * The report is a parameter so the caller that already has one does not pay for
 * a second walk, and so the census is measured on the SAME inventory the
 * command printed — a census of one walk beside the numbers of another would
 * be two answers under one heading.
 */
export function signatureCensus(
  model: Model,
  report: ConnectivityReport = connectivityReport(model),
): SignatureCensus {
  const ports = model.ofKind('PortUsage').filter((p) => isUserElement(model, p));
  const parts = [...model.ofKind('PartUsage'), ...model.ofKind('PartDefinition')].filter((p) =>
    isUserElement(model, p),
  );

  // Which declared ports each connection joins, as the inventory lifted them.
  // Used twice below, so it is built once: the boundary/internal wiring test
  // and the per-occurrence graph both ask what a connection reaches.
  const liftedEnds = report.connections.map((c) => ({
    from: new Set<ElementId>(c.sourcePorts),
    to: new Set<ElementId>(c.targetPorts),
  }));
  const meets = (a: ReadonlySet<ElementId>, b: ReadonlySet<ElementId>): boolean => {
    for (const id of a) if (b.has(id)) return true;
    return false;
  };

  let partsWithBoundaryPortsAndInternalParts = 0;
  let partsOwningBehaviour = 0;
  for (const part of parts) {
    const boundary = new Set<ElementId>();
    const internalParts: ElementId[] = [];
    let behaviour = false;
    for (const child of model.children(part.id)) {
      if (!isUserElement(model, child)) continue;
      if (child.eClass === 'PortUsage' && effectiveDirection(model, child.id) !== undefined) {
        boundary.add(child.id);
      }
      if (child.eClass === 'PartUsage') internalParts.push(child.id);
      if (ownsBehaviour(child.eClass)) behaviour = true;
    }
    if (behaviour) partsOwningBehaviour++;
    if (boundary.size === 0 || internalParts.length === 0) continue;
    // The ports the internal parts offer — their own, and the ones their types
    // declare, which is where `part engine : Engine` keeps `Engine::fuelOut`.
    const internalPorts = new Set<ElementId>();
    for (const inner of internalParts) {
      for (const scope of scopeClosure(model, inner)) {
        for (const child of model.children(scope)) {
          if (child.eClass === 'PortUsage' && isUserElement(model, child)) internalPorts.add(child.id);
        }
      }
    }
    const wired = liftedEnds.some(
      (e) =>
        (meets(e.from, boundary) && meets(e.to, internalPorts)) ||
        (meets(e.to, boundary) && meets(e.from, internalPorts)),
    );
    if (wired) partsWithBoundaryPortsAndInternalParts++;
  }

  let sameOwnerPortRelations = 0;
  for (const el of model.all()) {
    if (!isUserElement(model, el) || !isConnector(el)) continue;
    const rawEnds = connectorEndsOf(model, el.id);
    if (rawEnds.length !== 2) continue;
    // The LIFT decides what the ends are — it is the reading the inventory
    // counts ports by — and the RAW ends decide whose they are. Lifting the
    // owner too would read `connect a1.o to a2.i` across two usages of one
    // `part def` as a relation inside a single part, because both usages lift
    // onto the same declared port: the definition-edge collapse the endpoint
    // copies exist to prevent. Both halves of the mapping are kept.
    const [a, b] = rawEnds.map((id) => model.get(liftImplicitEndpoint(model, id)));
    if (a === undefined || b === undefined) continue;
    if (a.eClass !== 'PortUsage' || b.eClass !== 'PortUsage') continue;
    const ownerA = model.get(rawEnds[0])?.ownerId ?? undefined;
    const ownerB = model.get(rawEnds[1])?.ownerId ?? undefined;
    if (ownerA !== undefined && ownerA === ownerB) sameOwnerPortRelations++;
  }

  let directedFeaturesInPortDefs = 0;
  for (const def of model.ofKind('PortDefinition')) {
    if (!isUserElement(model, def)) continue;
    for (const child of model.children(def.id)) {
      if (isUserElement(model, child) && featureIsDirected(model, child.id)) {
        directedFeaturesInPortDefs++;
      }
    }
  }

  const userItemFlows = itemFlowsOf(model).filter((f) => {
    const el = model.get(f.id);
    return el !== undefined && isUserElement(model, el);
  }).length;
  // An end written through a part (`bind battery.v = radio.s`) is that part's implicit copy of the feature: the user's
  // binding all the same, which {@link isUserElement} leaves out.
  const nonLibraryBindingClasses = bindingEquivalenceClasses(model).filter((cls) =>
    cls.some((id) => {
      const el = model.get(id);
      return el !== undefined && el.attrs.isLibrary !== true;
    }),
  ).length;

  let constraintParametersCountedAsPorts = 0;
  let inoutPorts = 0;
  let importPorts = 0;
  let exportPorts = 0;
  for (const port of ports) {
    const owner = port.ownerId == null ? undefined : model.get(liftImplicitEndpoint(model, port.ownerId));
    if (owner !== undefined && ownsParameters(owner.eClass)) {
      constraintParametersCountedAsPorts++;
    }
    // An `inout` port is an import AND an export. It is the port any signature
    // reading gets wrong first, in both directions, so it is counted once each
    // way here rather than assigned to whichever side was tested.
    const direction = effectiveDirection(model, port.id);
    if (direction === 'inout') {
      inoutPorts++;
      importPorts++;
      exportPorts++;
    } else if (direction === 'in') importPorts++;
    else if (direction === 'out') exportPorts++;
  }

  // The port graph, at the granularity a wire actually has: one node per port
  // OCCURRENCE — the pair `(part occurrence, declared port)` keyed exactly as
  // `connectivityReport` keys its wired set — and one edge per (source, target)
  // pair of a connection whose ends both lift onto counted ports. A connection
  // whose ends are parts, items or attributes lands on no edge of this graph,
  // and `connectionsBetweenCountedPorts` says so rather than contributing a
  // phantom edge.
  //
  // Keying the nodes on the DECLARED port instead would publish chains that no
  // instance of the model has: two usages of one `part def` lift onto one node,
  // so two connections that touch different usages meet there and compose. It
  // also invents cycles — `connect n1.p to n2.p` between two usages of one
  // definition becomes a self-loop on the definition's port. Both were measured
  // on two-part models before this was written.
  const counted = new Set<ElementId>(ports.map((p) => p.id));
  const NODE = ' ';
  const nodeOf = new Map<string, { owner: ElementId; port: ElementId }>();
  const edges = new Map<string, string[]>();
  const nodes = new Set<string>();
  // The occurrence a raw endpoint belongs to, or `undefined` when it has no
  // owner to belong to. Both halves are lifted the same way, which is the
  // normalisation `unconnectedPortUsages` depends on.
  const endNode = (rawId: ElementId, lifted: ElementId): string | undefined => {
    if (!counted.has(lifted)) return undefined;
    const owner = model.get(rawId)?.ownerId;
    if (owner == null) return undefined;
    const scope = liftImplicitEndpoint(model, owner);
    const key = `${scope}${NODE}${lifted}`;
    if (!nodeOf.has(key)) nodeOf.set(key, { owner: scope, port: lifted });
    return key;
  };
  let connectionsBetweenCountedPorts = 0;
  for (const c of report.connections) {
    const from = c.sourcePorts;
    const to = c.targetPorts;
    if (
      from.length > 0 &&
      to.length > 0 &&
      from.every((id) => counted.has(id)) &&
      to.every((id) => counted.has(id))
    ) {
      connectionsBetweenCountedPorts++;
    }
    // `source`/`sourcePorts` are index-aligned: the raw end and what it lifted
    // onto. The raw end is what says WHICH usage was wired.
    const sources = from.map((lifted, i) => endNode(c.source[i]!, lifted));
    const targets = to.map((lifted, i) => endNode(c.target[i]!, lifted));
    for (const a of sources) {
      if (a === undefined) continue;
      for (const b of targets) {
        if (b === undefined) continue;
        nodes.add(a);
        nodes.add(b);
        const outgoing = edges.get(a);
        if (outgoing) outgoing.push(b);
        else edges.set(a, [b]);
      }
    }
  }

  // Kahn's order, then one pass of dynamic programming over it. The longest
  // SIMPLE path is NP-hard on a general graph and linear on an acyclic one, so
  // the cyclic case is reported as undecided rather than searched: linear work,
  // never exponential.
  const indegree = new Map<string, number>();
  for (const n of nodes) indegree.set(n, 0);
  for (const [, outgoing] of edges) {
    for (const b of outgoing) indegree.set(b, (indegree.get(b) ?? 0) + 1);
  }
  const queue = [...nodes].filter((n) => (indegree.get(n) ?? 0) === 0);
  const order: string[] = [];
  while (queue.length > 0) {
    const n = queue.shift()!;
    order.push(n);
    for (const b of edges.get(n) ?? []) {
      const left = (indegree.get(b) ?? 0) - 1;
      indegree.set(b, left);
      if (left === 0) queue.push(b);
    }
  }
  // An occurrence that stands for more than one instance end merges ends this
  // graph would have to keep apart, so neither the cycle answer nor the chain
  // is this walk's to give. `sharedOccurrences` is the report's own measure of
  // exactly that, and it is the gate rather than a second guess at it.
  const readablePerOccurrence = report.sharedOccurrences === 0;
  const portGraphAcyclic = readablePerOccurrence ? order.length === nodes.size : null;
  let longest: { from: string; to: string; hops: number } | null = null;
  if (portGraphAcyclic === true) {
    const hops = new Map<string, number>();
    const start = new Map<string, string>();
    for (const n of order) {
      if (!hops.has(n)) hops.set(n, 0);
      if (!start.has(n)) start.set(n, n);
      for (const b of edges.get(n) ?? []) {
        const through = (hops.get(n) ?? 0) + 1;
        if (through > (hops.get(b) ?? 0)) {
          hops.set(b, through);
          start.set(b, start.get(n)!);
        }
      }
    }
    for (const n of order) {
      const reached = hops.get(n) ?? 0;
      if (reached > 0 && (longest === null || reached > longest.hops)) {
        longest = { from: start.get(n)!, to: n, hops: reached };
      }
    }
  }
  const endRef = (key: string): PortEnd => {
    const { owner, port } = nodeOf.get(key)!;
    return { owner: ref(model, model.get(owner)!), port: ref(model, model.get(port)!) };
  };

  const outsideKinds = [...CONNECTOR_KINDS].filter((k) => !CONNECTION_KINDS.has(k));
  const outside = new Set(outsideKinds);

  return {
    partsWithBoundaryPortsAndInternalParts,
    parts: parts.length,
    sameOwnerPortRelations,
    directedFeaturesInPortDefs,
    partsOwningBehaviour,
    userItemFlows,
    nonLibraryBindingClasses,
    constraintParametersCountedAsPorts,
    inoutPorts,
    importPorts,
    exportPorts,
    connectorKindsOutsideTheWalk: outsideKinds,
    connectorElementsOutsideTheWalk: model
      .all()
      .filter((el) => isUserElement(model, el) && outside.has(el.eClass)).length,
    connectionsBetweenCountedPorts,
    portGraphAcyclic,
    longestDirectedChain:
      longest === null
        ? null
        : { from: endRef(longest.from), to: endRef(longest.to), hops: longest.hops },
  };
}

/* ───────────────────────── Constraint report ────────────────────────────── */

/** One evaluated constraint/requirement, plus a navigable element reference. */
export interface ConstraintReportEntry extends ConstraintCheck, Answered {
  element: ElementRef;
}

/** Summary of constraint/requirement satisfaction across the model. */
export interface ConstraintReport {
  total: number;
  satisfied: number;
  violated: number;
  unknown: number;
  constraints: ConstraintReportEntry[];
  answers: AnswerCounts;
}

/**
 * Evaluate every ConstraintUsage / RequirementUsage carrying a boolean
 * expression (via the semantics engine) and summarise the satisfied / violated
 * / unknown counts, alongside per-constraint detail with a navigable element
 * reference. JSON-serialisable for the REST facade and UI.
 */
export function constraintReport(model: Model): ConstraintReport {
  return drain(constraintReportSteps(model));
}

/** {@link constraintReport} in steps, for the page (`checkConstraintsSteps`): of the model as it was at the first one. */
export function* constraintReportSteps(model: Model): Steps<ConstraintReport> {
  // Library elements are not the user's, and a statement the author tagged
  // `#prose` / `#prompt` binds nothing, so it has no verdict to report. The
  // second filter is not cosmetic: `runConstraintCheck` DROPS the validator's
  // own `constraint-violation` rows and re-lists this report in their place, so
  // without it the very rows the rule now suppresses came back into the same
  // Problems panel by the other door.
  const read = pathValuesNested(model);
  yield;
  const checks = elementsBack(read, asAsked(read, yield* checkConstraintsSteps(read))).filter((c) => {
    const el = model.get(c.id);
    return el?.attrs.isLibrary !== true && !isNonNormativeStatement(model, c.id);
  });
  let satisfied = 0;
  let violated = 0;
  let unknown = 0;
  const constraints: ConstraintReportEntry[] = [];
  for (const c of checks) {
    yield;
    if (c.result === 'satisfied') satisfied++;
    else if (c.result === 'violated') violated++;
    else unknown++;
    const el = model.get(c.id);
    constraints.push({
      ...c,
      element: el
        ? ref(model, el)
        : { id: c.id, eClass: '«unknown»', qualifiedName: '' },
      ...answerOfCheck(c),
    });
  }
  return withWritten(read, { total: checks.length, satisfied, violated, unknown, constraints, answers: answerCounts('check', constraints) });
}

/* ─────────────────────────── Dimensional analysis ───────────────────────── */

/** Dimensional analysis of one quantity-valued feature. */
export interface UnitFeatureAnalysis {
  element: ElementRef;
  /** Numeric magnitude of the value it states or that is worked out for it, or `null` when it has none that can be read. */
  value: number | null;
  /** The unit the magnitude is expressed in: the declared one, else the coherent SI unit of one worked out; else `null`. */
  unit: string | null;
  /** Human-readable physical dimension (e.g. `M`, `L·T⁻¹`), or `null`. */
  dimension: string | null;
  /** The ISQ quantity kind the feature is typed by, or `null`. */
  quantityKind: string | null;
  /** False when the value's unit dimension conflicts with the quantity kind's. */
  consistent: boolean;
}

/** Model-wide dimensional-analysis report over quantity-valued features. */
export interface UnitReport {
  features: UnitFeatureAnalysis[];
  total: number;
  consistent: number;
  inconsistent: number;
}

/** The kinds of feature an equation, a binding or an item flow gives a number. */
const GIVEN_VALUES: ReadonlySet<string> = new Set(['AttributeUsage', 'ReferenceUsage', 'CalculationUsage']);

/**
 * The value of a feature with its dimension and unit, literal or worked out: the number every surface gives
 * ({@link evaluateFeatureValue}, else what a binding or an item flow carries to it, {@link propagateValues}), in the
 * unit the feature declares. Where it declares none, one worked out from quantities is in coherent SI and says so.
 * `undefined` where the feature has no numeric value, or states one that is not read.
 */
export function featureQuantity(model: Model, featureId: ElementId, memo: DerivationMemo = new Map()): Quantity | undefined {
  const el = model.get(featureId);
  // Only a feature that writes a value, or of a kind that may be given one, has a number to look for: a part has none, and
  // the look costs a walk of the model's equations after an edit.
  if (!el || !isUsage(el.eClass) || (el.attrs.value === undefined && el.attrs.expression === undefined && !GIVEN_VALUES.has(el.eClass))) return undefined;
  const own = evaluateFeatureValue(model, featureId);
  return quantityOfValue(model, featureId, 'value' in own ? own.value : propagatedValue(model, featureId), memo);
}

/** {@link featureQuantity} of a feature whose value `propagateValues` gave. */
function quantityOfValue(asWritten: Model, featureId: ElementId, value: unknown, memo: DerivationMemo): Quantity | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const literal = evaluateQuantity(asWritten, featureId);
  if (literal?.magnitude === value) return literal;
  const model = pathValuesNested(asWritten);
  const facets = declaredFacetsOf(model, featureId);
  const derived = valueDerivation(model, featureId, memo).q;
  const dimension = facets.unitDimension ?? derived?.dimension ?? facets.kindDimension ?? DIMENSIONLESS;
  const unit = facets.unit ?? (derived !== undefined ? siSymbolOf(dimension) : undefined);
  return { magnitude: value, dimension, ...(unit !== undefined ? { unit } : {}), ...(unit !== undefined && resolveUnit(unit)?.offsetSI ? { absolute: true } : {}) };
}

/**
 * Analyse every quantity-valued feature (one carrying a unit and/or typed by an
 * ISQ quantity kind): its magnitude, unit, physical dimension, quantity kind,
 * and whether the value's unit dimension is consistent with the quantity kind.
 * Library content is excluded. JSON-serialisable for the REST facade and UI.
 */
export function unitReport(model: Model): UnitReport {
  const features: UnitFeatureAnalysis[] = [];
  const values = propagateValues(model);
  const memo: DerivationMemo = new Map();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    const facets = dimensionalFacets(model, el.id);
    // Only quantity-valued features: those carrying a unit or an ISQ kind.
    if (!facets.unit && !facets.kindDimension) continue;
    const q = quantityOfValue(model, el.id, values.get(el.id), memo);
    const consistent =
      !facets.unitDimension || !facets.kindDimension
        ? true
        : dimEqual(facets.unitDimension, facets.kindDimension);
    const dimension = q
      ? dimToString(q.dimension)
      : (facets.kindDimension ?? facets.unitDimension)
        ? dimToString((facets.kindDimension ?? facets.unitDimension)!)
        : null;
    features.push({
      element: ref(model, el),
      value: q ? q.magnitude : null,
      unit: facets.unit ?? q?.unit ?? null,
      dimension,
      quantityKind: facets.kindName ?? null,
      consistent,
    });
  }
  const inconsistent = features.filter((f) => !f.consistent).length;
  return {
    features,
    total: features.length,
    consistent: features.length - inconsistent,
    inconsistent,
  };
}

/* ───────────────────────────── Analysis report ──────────────────────────── */

/** One solved feature value, with a navigable element reference. */
export interface SolvedValue {
  element: ElementRef;
  value: number;
  /** The equations the value comes from that may have more than one root: it is one of the values they allow. */
  severalRoots?: string[];
}

/**
 * Numeric-analysis report over the whole model: the solved parametric values,
 * the evaluated measures of effectiveness, and the solver's convergence. Plain
 * and JSON-serialisable for the REST facade and UI (`GET /analytics/analysis`
 * and the parametric "Solve" affordance).
 */
/** A numerically-violated equality/inequality constraint, with a navigable ref. */
export interface AnalysisViolation {
  element: ElementRef;
  /** The shape of the violated relation (see `NumericConstraintResult.kind`). */
  kind: 'equality' | 'inequality' | 'boolean';
  /** The source text of the relation. */
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  /**
   * The amount by which the constraint is violated — 0 for a STRICT ordering
   * violated exactly at its boundary (`mass < 25.0` at 25 kg), where the
   * violation is the tie itself. Presence in this list, not this number, is
   * what says the relation does not hold.
   */
  amount: number;
  /**
   * The coherent SI unit {@link amount} is expressed in, when the relation was
   * judged dimensionally. Absent for a unitless relation, whose amount is in
   * the raw magnitudes the model declares.
   */
  unit?: string;
  /**
   * Set on a definition's relation read in a context or instance of its own
   * (`NumericConstraintResult.context`): the relation (`baseId`) and the
   * context it was read in — `path` the instance path a group row reads
   * through, else `contextId` the context. The app's Solve rows word such a
   * row `… in {path or context}`, never "(at the boundary)".
   */
  context?: { baseId: ElementId; contextId?: ElementId; path?: string };
  /** The element the anchor rule re-anchored the row to, when it did. */
  anchorId?: ElementId;
}

/**
 * A relation NEITHER engine could judge — a `[unit]` the registry does not
 * know, an offset temperature scale in arithmetic, a hand-converted `Real`.
 * Reported rather than dropped: a constraint that silently disappears from the
 * analysis reads as one that holds.
 */
export interface AnalysisUnknown {
  element: ElementRef;
  kind: 'equality' | 'inequality' | 'boolean';
  expression: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
  /** Why it could not be judged, in the author's terms. */
  reason?: string;
  /** As on {@link AnalysisViolation.context}: a context/instance reading. */
  context?: { baseId: ElementId; contextId?: ElementId; path?: string };
  /** The element the anchor rule re-anchored the row to, when it did. */
  anchorId?: ElementId;
  /**
   * On a context/instance reading that abstained: why, as a kind
   * (`NumericConstraintResult.cause`) — one for every instance a relation
   * abstains in for one reason, where each {@link reason} names its instance.
   */
  cause?: NumericConstraintResult['cause'];
}

export interface AnalysisReport {
  converged: boolean;
  iterations: number;
  residual: number;
  /**
   * Solved numeric feature values (library content excluded): only the values
   * the equations DETERMINE — never one along a design freedom ({@link free}).
   */
  values: SolvedValue[];
  /** Evaluated measures of effectiveness. */
  measures: MeasureResult[];
  /**
   * True when NO inequality constraint is KNOWN to be violated at the solved
   * values. It is not a proof that all of them hold: a relation neither engine
   * could judge appears in {@link unknowns} and leaves this flag true, because
   * an unjudged constraint is not a violated one. Read the two together — the
   * Solve header does.
   */
  feasible: boolean;
  /** The numerically-violated equality/inequality constraints. */
  violations: (AnalysisViolation & Answered)[];
  /** The relations neither engine could judge (never silently dropped). */
  unknowns: (AnalysisUnknown & Answered)[];
  /**
   * The features the equations leave free — no value states them and no
   * relation fixes them: no value is reported for them, and a relation over
   * one is in {@link unknowns}, never judged at the point the solve happened
   * to stop at.
   */
  free: ElementRef[];
}

/**
 * Solve the model's numeric constraint system, read off its measures of
 * effectiveness, and summarise convergence. Library content is excluded from
 * the reported values. JSON-serialisable for the REST facade and UI.
 */
export function analysisReport(model: Model): AnalysisReport {
  return drain(analysisReportSteps(model));
}

/** {@link analysisReport} in steps, for the page (`solveSteps`): of the model as it was at the first one. */
export function* analysisReportSteps(model: Model): Steps<AnalysisReport> {
  const read = pathValuesNested(model);
  yield;
  return withWritten(read, yield* analysisOf(model));
}

function* analysisOf(model: Model): Steps<AnalysisReport> {
  const solved = yield* solveSteps(model);
  const values: SolvedValue[] = [];
  const instanceValues: SolvedValue[] = [];
  for (const [id, value] of solved.values) {
    // An instance's own value (`<feature id>@<its symbol>`: `R::p1::m2` for
    // `p1.m2`) is listed under the instance's name, navigable to the feature,
    // after the model's own features.
    const at = id.indexOf('@');
    const el = model.get(at < 0 ? id : id.slice(0, at));
    if (!el || el.attrs.isLibrary === true) continue;
    const roots = solved.severalRoots?.get(id);
    const several = roots === undefined ? {} : { severalRoots: roots };
    if (at < 0) values.push({ element: ref(model, el), value, ...several });
    else instanceValues.push({ element: { id: el.id, eClass: el.eClass, qualifiedName: id.slice(at + 1) }, value, ...several });
  }
  values.push(...instanceValues);

  // Numeric feasibility: violated equalities/inequalities at the solved values.
  yield;
  const numeric = yield* checkConstraintsNumericSteps(model);
  const violations: (AnalysisViolation & Answered)[] = [];
  const unknowns: (AnalysisUnknown & Answered)[] = [];
  const notAsked = notAskedRows(model, numeric.some((c) => c.result === 'violated'));
  for (const c of numeric) {
    yield;
    const element = numericRef(model, c);
    if (c.result === 'violated') {
      violations.push({
        element,
        kind: c.kind,
        expression: c.raw,
        amount: c.amount,
        ...(c.slackUnit ? { unit: c.slackUnit } : {}),
        ...(c.context ? { context: c.context } : {}),
        ...(c.anchorId !== undefined ? { anchorId: c.anchorId } : {}),
        ...answerOfConstraint(notAsked.has(c.id) ? 'unknown' : 'violated', notAsked.get(c.id) ?? ''),
      });
    } else if (c.result === 'unknown') {
      unknowns.push({
        element,
        kind: c.kind,
        expression: c.raw,
        ...(c.reason ? { reason: c.reason } : {}),
        ...(c.context ? { context: c.context } : {}),
        ...(c.anchorId !== undefined ? { anchorId: c.anchorId } : {}),
        ...(c.cause !== undefined ? { cause: c.cause } : {}),
        ...answerOfConstraint('unknown', c.reason ?? 'a value it reads is not known'),
      });
    }
  }
  // "No KNOWN violation" — see the field's doc comment. An `unknown` row is
  // reported through `unknowns`, never folded into this flag. A value the
  // model states twice, decided to differ, is as infeasible as a broken bound.
  const feasible = !numeric.some(
    (c) => (c.kind === 'inequality' || c.conflict !== undefined) && c.result === 'violated' && !notAsked.has(c.id),
  );

  // A design freedom is reported as one: its value was withheld above — an
  // instance's own under the instance's name, as its value would be.
  const free: ElementRef[] = [];
  for (const id of solved.free) {
    const at = id.indexOf('@');
    const el = model.get(at < 0 ? id : id.slice(0, at));
    if (!el || el.attrs.isLibrary === true) continue;
    free.push(at < 0 ? ref(model, el) : { id: el.id, eClass: el.eClass, qualifiedName: id.slice(at + 1) });
  }
  return {
    converged: solved.converged,
    iterations: solved.iterations,
    residual: solved.residual,
    values,
    measures: yield* evaluateMoEsSteps(model),
    feasible,
    violations,
    unknowns,
    free,
  };
}

/**
 * The element a numeric row is about: the relation itself; for one read in a
 * context, the relation, named `<relation> in <context>`; for a value the model
 * states twice, the feature, named in the context it is stated twice in.
 */
function numericRef(
  model: Model,
  c: { id: ElementId; context?: { baseId: ElementId; contextId?: ElementId; path?: string } },
): ElementRef {
  const el = model.get(c.id);
  if (el) return ref(model, el);
  const [splitBase, splitContext] = c.id.split('@');
  const baseId = c.context?.baseId ?? splitBase;
  const contextId = c.context?.contextId ?? splitContext;
  const path = c.context?.path;
  const base = baseId !== undefined ? model.get(baseId) : undefined;
  const label = path ?? (contextId !== undefined ? effectiveQualifiedName(model, contextId) : undefined);
  if (!base || label === undefined) return { id: c.id, eClass: '«unknown»', qualifiedName: '' };
  return {
    ...ref(model, base),
    id: c.id,
    qualifiedName: `${effectiveQualifiedName(model, base.id)} in ${label}`,
  };
}

/* ───────────────────────────── Execution report ─────────────────────────── */

/** Metaclasses of the succession (control-flow) edges of an action body. */
const SUCCESSION_KINDS = new Set(['Succession', 'SuccessionFlow']);

/** A compact, serialisable step of a simulated action flow. */
export interface ExecutionStepSummary {
  id: string;
  name: string;
  kind: string;
  /** Guard of the succession fired to reach this node, when any. */
  guard?: string;
  /** Fork id when the node lies on a parallel branch. */
  parallelGroup?: string;
  /** Sub-behavior lifecycle marker for a composite/call action. */
  event?: 'enter' | 'exit';
  /** Composite/call recursion depth (0 at the top-level flow). */
  depth?: number;
  /** Effect note (assignment / accept / send / loop). */
  note?: string;
  /** Result-parameter values produced by an invoked sub-behavior (on `exit`). */
  produced?: Record<string, unknown>;
  /** The names in `produced` whose number is in words. */
  notFinite?: string[];
}

/** A runnable action flow plus a short trace summary from {@link runActionFlow}. */
export interface ActionFlowRun {
  action: ElementRef;
  nodeCount: number;
  successionCount: number;
  steps: ExecutionStepSummary[];
  edgesFired: number;
  complete: boolean;
  /** What the run met and did not run, with the reason; `complete` is false then. */
  unread?: string[];
  /**
   * The value store after execution (feature name → evaluated value), as a plain
   * JSON-serialisable object. Populated from assignments and literal seeds by
   * {@link runActionFlow}. A number that is infinite, or not a number, is in
   * words (`reportedValue`), for JSON has no such number. Where `complete` is
   * false these are the values the run stopped with; `unread` says where.
   */
  valueStore: Record<string, unknown>;
  /** The names in `valueStore` whose number is in words: a string may hold the same words. Absent where there is none. */
  notFinite?: string[];
  /** Total loop iterations executed across every While/For loop in the flow. */
  iterations: number;
  /**
   * Maximum composite/call recursion depth reached (0 when the flow has no
   * nested/invoked sub-behaviors).
   */
  depth: number;
}

/** A behavior (entry/do/exit action) performed during a state-machine run. */
export interface PerformedActionSummary {
  stateId: string;
  phase: 'entry' | 'do' | 'exit';
  actionId: string;
  name: string;
}

/** A runnable state machine plus a short trace summary from {@link runStateMachine}. */
export interface StateMachineRun {
  stateMachine: ElementRef;
  stateCount: number;
  transitionCount: number;
  /** Distinct trigger alphabet discovered on the machine's transitions, in order. */
  triggers: string[];
  /** State ids visited when driven with the discovered `triggers`. */
  visited: string[];
  finalState: string | null;
  firedCount: number;
  /** Entry/do/exit behaviors performed while running the machine, in order. */
  performed: PerformedActionSummary[];
  /** The value store after the run (feature name → value), JSON-serialisable, written as {@link ActionFlowRun.valueStore} is. */
  valueStore: Record<string, unknown>;
  /** The names in `valueStore` whose number is in words: a string may hold the same words. Absent where there is none. */
  notFinite?: string[];
  /** Active leaf states (one per concurrent region) after the run. */
  activeStates: string[];
  /** Discrete clock after the run (0 for untimed machines): after the events, time goes on from wait to wait ({@link simulationReport}). */
  clock: number;
  /** How long one step of `clock` is, `10 [s]`; absent where the waits write no unit. */
  clockStep?: string;
  /** When the next wait is over, in a run that was stopped with one still open. Absent where none is. */
  nextWait?: number;
  /**
   * Whether the machine ended (`StateRunResult.complete`): it stands at `done` or a final state of its own, every region of a
   * parallel one does, and the run was not cut off. One at rest in another state is not complete.
   */
  complete: boolean;
  /**
   * Whether the run-to-completion chase spent its 64-step budget with something
   * still enabled — i.e. this run was CUT OFF mid-chase rather than settling.
   *
   * Carried here because the flag is worthless at the function boundary alone:
   * `runStateMachine` learned to return it (plan §3.8) precisely so a reader
   * could tell "the machine came to rest" from "the simulator stopped counting",
   * and `visited` / `finalState` / `activeStates` read identically in the two
   * cases. `FlightModes` in `examples/uav-isr.sysml` is one of the second kind:
   * its completion transitions cycle, so every run of it is cut off.
   */
  completionBudgetHit: boolean;
  /** What `completionBudgetHit` means for the states and values here, in words. Present only where it is true. */
  cutOff?: string;
  /** The guards the run could not decide (`StateRunResult.undecided`), in words. Absent where it decided every one. */
  undecided?: string[];
  /**
   * Why the run did not start, where it did not: the machine's entry action names where it opens in a shape the
   * interpreter does not read (`StateRunResult.unopened`). Nothing is visited then. Absent otherwise.
   */
  unopened?: string;
  /**
   * The step the run stopped at without taking it, where it stopped at one: a
   * step into the machine's own root or into a node under an action, which the
   * interpreter does not take (`StateRunResult.refused`, `docs/06` §8.12). The
   * run takes no step after it — on a parallel machine, the region it came in
   * takes none, and the other regions run on — and is not `complete`. Absent
   * otherwise. `sentence` is `refusedStepSentence`'s, the words the Simulation
   * tab and the app's Simulate trace print; for a composite state run on its own
   * that steps into itself, it names the machine that holds the composite.
   */
  refused?: {
    transitionId: string;
    from: string;
    to: string;
    trigger: string;
    sentence: string;
    /**
     * The other regions' refusals of a parallel machine, each with its own
     * sentence; absent unless a second region refused. `refused` is the first
     * region's, and its sentence says whether the remaining regions run on or
     * every region has stopped.
     */
    others?: Array<{ transitionId: string; from: string; to: string; trigger: string; sentence: string }>;
  };
}

/** Runnable behaviors in the model, each with a short simulated trace. */
export interface ExecutionReport {
  actionFlows: ActionFlowRun[];
  stateMachines: StateMachineRun[];
}

/** A value store as a row of the report carries it. */
function storeOf(store: ReadonlyMap<string, unknown>): { valueStore: Record<string, unknown>; notFinite?: string[] } {
  const { values, notFinite } = reportedValues(store);
  return { valueStore: values, ...(notFinite === undefined ? {} : { notFinite }) };
}

/** Is `el` a node that participates in an action's control/object flow? */
function isFlowNode(el: ElementRecord): boolean {
  return isControlNode(el.eClass) || el.eClass === 'ActionUsage' || el.eClass.endsWith('ActionUsage');
}

/**
 * Enumerate the model's runnable behaviors and simulate each with the semantics
 * engine, returning a plain, JSON-serialisable summary (plan §6 execution
 * surface, powering the REST `GET /analytics/execution` route and the UI
 * "Simulate" affordance):
 *
 *  - **Action flows** — every non-library element that directly owns a
 *    Succession/SuccessionFlow edge is an action body; simulated with
 *    {@link runActionFlow} (topological token walk with fork/join + decision
 *    handling).
 *  - **State machines** — every non-library element that directly owns a
 *    TransitionUsage, or is a machine whose states alone do; driven with {@link runStateMachine}
 *    against the distinct trigger alphabet discovered on its transitions (in
 *    declaration order), a deterministic "exercise every trigger" run.
 *
 * THE TWO SETS OVERLAP where a machine mixes the two spellings, and a mixed
 * machine is legal notation: `transition idle then active; first active then
 * done;` in one body owns a succession AND a transition, so it is listed as an
 * action flow (whose token walk finds no action to run and reports no steps)
 * and as a state machine (which now traverses both edges, because the step
 * relation reads a trigger-less, payload-free succession between two states as
 * the completion transition it is — `src/semantics/mc/config.ts`). Both rows are
 * true of it; neither is the whole answer. The sentence that stood here said
 * they were disjoint, which stopped being true the day the relation grew the
 * second spelling. Library content is excluded.
 */
export function executionReport(model: Model): ExecutionReport {
  const actionFlows: ActionFlowRun[] = [];
  const stateMachines: StateMachineRun[] = [];
  const machines = new Set(stateMachinesIn(model).map((m) => m.id));

  for (const el of model.all()) {
    if (isRelationship(el.eClass) || el.attrs.isLibrary === true) continue;
    const children = model.children(el.id);

    // Action flow: directly owns ≥1 succession edge.
    // In an action, a guarded succession (`if c then a;`, §7.17.5) is a transition usage, and no state machine.
    const isLoop = el.eClass === 'WhileLoopActionUsage' || el.eClass === 'ForLoopActionUsage';
    const isAction = el.eClass === 'ActionUsage' || el.eClass === 'ActionDefinition' || (isLoop && el.declaredName !== undefined);
    const isStep = (c: ElementRecord): boolean => SUCCESSION_KINDS.has(c.eClass) || (isAction && (c.eClass === 'TransitionUsage' || c.attrs.successionFlow === true));
    // An action whose steps have no order between them runs too: its loops, branches and assignments change values.
    const acts = isAction && children.some((c) => /^(Assignment|If|WhileLoop|ForLoop|Send|Accept|Terminate)ActionUsage$/.test(c.eClass));
    if (children.some(isStep) || acts) {
      const desc = model.descendants(el.id);
      const trace = runActionFlow(model, el.id);
      actionFlows.push({
        action: ref(model, el),
        nodeCount: desc.filter(isFlowNode).length,
        successionCount: desc.filter(isStep).length,
        steps: trace.steps.map((s) => {
          const step: ExecutionStepSummary = { id: s.id, name: s.name, kind: s.kind };
          if (s.guard !== undefined) step.guard = s.guard;
          if (s.parallelGroup !== undefined) step.parallelGroup = s.parallelGroup;
          if (s.event !== undefined) step.event = s.event;
          if (s.depth !== undefined) step.depth = s.depth;
          if (s.note !== undefined) step.note = s.note;
          if (s.produced !== undefined) {
            const produced = reportedValues(Object.entries(s.produced));
            step.produced = produced.values;
            if (produced.notFinite !== undefined) step.notFinite = produced.notFinite;
          }
          return step;
        }),
        edgesFired: trace.edgesFired.length,
        complete: trace.complete,
        ...(trace.unread !== undefined ? { unread: trace.unread } : {}),
        ...storeOf(trace.valueStore),
        iterations: trace.iterations,
        depth: trace.depth,
      });
    }

    // State machine: the outermost, whose transitions it owns itself or the states inside it do. One inside it is no run of its own.
    const own = children.filter((c) => c.eClass === 'TransitionUsage');
    const transitions = !machines.has(el.id) ? [] : own.length > 0 ? own : regionTransitions(model, el.id).filter((t) => t.eClass === 'TransitionUsage');
    if (transitions.length > 0 && !(isAction && !model.descendants(el.id).some((d) => d.eClass === 'StateUsage'))) {
      const triggers = simTriggers(model, el.id);
      const result = runStateMachine(model, el.id, triggers, { goOn: REPORTED_WAITS });
      stateMachines.push({
        stateMachine: ref(model, el),
        stateCount: model.descendants(el.id).filter((d) => d.eClass === 'StateUsage').length,
        transitionCount: transitions.length,
        triggers,
        visited: result.visited,
        finalState: result.finalState,
        firedCount: result.fired.length,
        performed: result.performed.map((p) => ({
          stateId: p.stateId,
          phase: p.phase,
          actionId: p.actionId,
          name: p.name,
        })),
        ...storeOf(result.valueStore),
        activeStates: result.activeStates,
        clock: result.clock ?? 0,
        ...((step) => (step === undefined ? {} : { clockStep: step }))(clockStepOf(model, el.id)),
        ...(result.nextWait === undefined ? {} : { nextWait: result.nextWait }),
        complete: runComplete(result),
        ...(result.undecided === undefined ? {} : { undecided: result.undecided }),
        completionBudgetHit: result.completionBudgetHit === true,
        ...(result.completionBudgetHit === true ? { cutOff: cutOffSentence() } : {}),
        ...(result.unopened === undefined ? {} : { unopened: result.unopened }),
        ...(result.refused === undefined
          ? {}
          : (() => {
              const all = result.refusals ?? [result.refused];
              const regions = { stopped: all.length, of: result.regionCount ?? 1 };
              const say = (f: (typeof all)[number]) => ({
                ...f,
                sentence: refusedStepSentence(model, el.id, f.transitionId, regions),
              });
              const [first, ...rest] = all.map(say);
              return { refused: { ...first!, ...(rest.length === 0 ? {} : { others: rest }) } };
            })()),
      });
    }
  }

  return { actionFlows, stateMachines };
}

/** A time-stepped simulation of one state machine (JSON-serialisable). */
/** A trace whose constraint readings carry their answer. */
export type AnsweredTrace = Omit<SimTrace, 'samples'> & { samples: (Omit<SimTrace['samples'][number], 'constraints'> & { constraints: (SimTrace['samples'][number]['constraints'][number] & Answered)[] })[] };

export interface SimulationReport {
  /** Whether a state machine was found and simulated. False where the machine is one this interpreter does not run. */
  ran: boolean;
  /** The simulated behavior and its time-series. Present where a machine was found; one that did not start says why in its samples. */
  trace?: AnsweredTrace;
  /** Of each constraint at each step. */
  answers: AnswerCounts;
  /** What was simulated, or why nothing was. */
  message: string;
}

/** The machine `asked` names (an id, a qualified name, or a name one machine of the model has), or the first outermost one. */
function machineToSimulate(model: Model, asked: string | undefined): { id: ElementId } | { why: string } {
  const machines = machinesToRun(model);
  if (asked === undefined) {
    const first = machines[0];
    return first === undefined ? { why: 'No state machine to simulate.' } : { id: first.id };
  }
  const called = (el: ElementRecord): boolean => {
    const name = model.qualifiedName(el.id);
    return name === asked || name.endsWith(`::${asked}`);
  };
  const el = model.get(asked);
  if (el === undefined) {
    const hits = machines.filter(called);
    const whole = hits.filter((m) => model.qualifiedName(m.id) === asked);
    if (hits.length === 1 || whole.length === 1) return { id: (whole[0] ?? hits[0]!).id };
    if (hits.length > 1) return { why: `${hits.length} state machines are named ${asked}: ${hits.map((m) => model.qualifiedName(m.id)).join(', ')}.` };
  }
  const meant = el ?? model.all().find((e) => !isRelationship(e.eClass) && e.attrs.isLibrary !== true && called(e));
  if (meant === undefined) return { why: `Nothing in the model is named ${asked}.` };
  // A state inside a machine is refused in the words `reach` refuses it in.
  const inside = isSimulatable(model, meant.id) ? null : noMachineRefusal(model, meant.id);
  if (inside !== null && inside.holder !== null) return { why: inside.message };
  // An element of another kind that owns transitions itself is run too, as the execution report does.
  if (isSimulatable(model, meant.id) || model.children(meant.id).some((c) => c.eClass === 'TransitionUsage')) return { id: meant.id };
  // One whose states have their steps from elsewhere (`state s : D;`) does something, and is not run: said in the words of `reach`.
  const left = machinesNotWalked(model, meant.id).find((x) => x.machine.id === meant.id);
  if (left !== undefined) return { why: `${model.qualifiedName(meant.id) || meant.id} is a state machine that is not run: ${left.why.replace('a walk reads', 'a run reads')}.` };
  const typed = model.typesOf(meant.id).filter((t) => isSimulatable(model, t.id)).map((t) => model.qualifiedName(t.id));
  return {
    why: `${model.qualifiedName(meant.id) || meant.id} has no transition of its own, so there is nothing to simulate${typed.length > 0 ? `; its transitions are those of ${typed.join(' and ')}, which can be simulated` : ''}.`,
  };
}

/**
 * Run a default TIME-STEPPED simulation of one state machine (a `state def`, a
 * `state` or an `exhibit state`) and return its serialisable time-series.
 * `machine` is its id or its name; without it, the first outermost machine of
 * the model is taken. The auto-script exercises every injectable trigger once
 * (declaration order), all before any time passes, and then goes on in time from
 * the end of one wait to the end of the next, always the first that is open in
 * the states the run is in, until none is open or {@link REPORTED_WAITS} have
 * been gone through; the message then says that the run goes on. For interactive driving, use the SDK
 * `simulationSession`/`simulate` instead.
 */
export function simulationReport(model: Model, machine?: ElementId | string): SimulationReport {
  const { trace, ...rest } = simulationOf(model, machine);
  const samples = trace?.samples.map((s) => ({ ...s, constraints: answered(s.constraints, (c) => answerOfConstraint(c.status, 'a value it reads is not known at this step')) }));
  const answers = answerCounts('simulate', (samples ?? []).flatMap((s) => s.constraints));
  return withWritten(pathValuesNested(model), { ...rest, ...(trace !== undefined ? { trace: { ...trace, samples: samples! } } : {}), answers });
}

function simulationOf(model: Model, machine?: ElementId | string): Omit<SimulationReport, 'answers' | 'trace'> & { trace?: SimTrace } {
  const found = machineToSimulate(model, machine);
  if ('why' in found) return { ran: false, message: found.why };
  const targetId = found.id;

  // Use the SAME trigger discovery the trace reports, so the auto-script and the
  // returned `trace.triggers` cannot disagree.
  const triggers = simTriggers(model, targetId);
  const session = new SimulationSession(model, targetId);
  const events = session.run(triggers.map((event) => ({ event })));
  let waits = 0;
  while (waits < REPORTED_WAITS && session.toNextWait() !== undefined) waits++;
  const trace = session.toTrace(events.truncated || session.nextWait !== undefined);
  const name = trace.behaviorName || targetId;
  const unopened = trace.samples.at(-1)?.unopened;
  if (unopened !== undefined) return { ran: false, trace, message: `"${name}" was not simulated: ${unopened}` };
  const last = trace.samples.at(-1);
  const stopped = last?.cutOff !== undefined ? ' The run was cut off before it came to rest.' : last?.refused !== undefined ? ' The run stopped at a step it does not take.' : last?.undecided !== undefined ? ' It came to something it could not decide.' : '';
  const goesOn = trace.nextWait === undefined ? '' : ` ${waitsLeftSentence(trace.nextWait).replace(/^t/, 'T')}.`;
  return { ran: true, trace, message: `Simulated "${name}" over ${trace.samples.length} samples.${stopped}${goesOn}` };
}
