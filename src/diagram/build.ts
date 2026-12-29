/**
 * buildDiagram — project a {@link Model} into a view-specific {@link DiagramGraph}.
 *
 * Each {@link ViewKind} selects a different subset of elements and a different
 * mapping of relationships to edges, following the SysML v2 graphical-notation
 * view catalogue (docs/02 §4) and the module brief:
 *
 *  - general          ≈ BDD : definitions + structural usages as boxes;
 *                       attribute/port compartments in `data`; composition
 *                       (filled ◆), reference (◇), feature typing, the
 *                       specialization family, and satisfy/allocate/dependency
 *                       as edges.
 *  - interconnection  ≈ IBD : parts nested via `parentId`, ports on boundaries
 *                       (`node.ports`), ConnectionUsages as port-to-port edges.
 *  - action           ≈ Activity : ActionUsages + control nodes; Successions.
 *  - state            ≈ State machine : StateUsages; TransitionUsages labelled
 *                       'trigger [guard] / effect'.
 *  - requirement      ≈ Requirement diagram : requirement nodes + their
 *                       satisfy/refine/trace endpoints.
 *  - tree             : pure containment hierarchy.
 *
 * The optional `rootId` scopes the projection to that element's subtree.
 */

import type { ElementId, ElementRecord } from '@core/index';
import {
  Model,
  TEXTUAL_KEYWORD,
  isControlNode,
  isDefinition,
  isRelationship,
  isSpecialization,
  isUsage,
} from '@core/index';
import { quoteName } from '@text/serializer';
import { resolveFullName } from '../semantics/bind';
import { portConjugated } from '../semantics/port-conformance';
import { requirementLinks, type RequirementLink } from '../semantics/requirement-links';
import { valueCell, valueCellHasOperator } from './grid';
import type { DiagramEdge, DiagramGraph, DiagramNode, DiagramPartition, DiagramPort, ViewKind } from './types';

/* ───────────────────────────── classification ──────────────────────────── */

/** Container metaclasses that never render as a diagram box. */
const CONTAINER_KINDS = new Set(['Package', 'LibraryPackage']);

/** Usages that render as a compartment row, not a standalone box (general view). */
const COMPARTMENT_KINDS = new Set(['AttributeUsage', 'PortUsage']);

/** Usages that carry endpoints and render as connectors (not boxes). */
const CONNECTION_USAGE_KINDS = new Set([
  'ConnectionUsage',
  'InterfaceUsage',
  'FlowUsage',
  // `flow of X from a.p to b.q` parses as a Flow: until it was listed here no
  // view drew one (the drone-swarm OA has 33, the SA 21).
  'Flow',
  'BindingConnectorAsUsage',
  'SuccessionFlow',
]);

/** Edge-bearing usages handled by behavioural views. */
const BEHAVIOUR_EDGE_KINDS = new Set(['TransitionUsage']);

/** Kind label for a specialization relationship metaclass. */
function specializeKind(eClass: string): string {
  return eClass === 'FeatureTyping' ? 'typed-by' : 'specialize';
}

/** Map a feature direction to a boundary side (React Flow `Position`). */
function directionSide(direction: unknown): string {
  if (direction === 'in') return 'left';
  if (direction === 'out') return 'right';
  return 'right';
}

/** Best human label for an element. */
function labelOf(el: ElementRecord): string {
  return el.declaredName ?? el.declaredShortName ?? el.eClass;
}

/** Compartment descriptor for an attribute/port usage. */
function compartmentOf(el: ElementRecord): Record<string, unknown> {
  return {
    id: el.id,
    name: labelOf(el),
    eClass: el.eClass,
    type: el.attrs.type,
    value: el.attrs.value,
    // As the text writes it, with its operator and unit: `= 5000` alone would show 5000 [g] as another mass.
    ...(valueCell(el) !== '' ? { written: `${valueCellHasOperator(el) ? '' : '= '}${valueCell(el)}` } : {}),
    multiplicity: el.attrs.multiplicity,
    direction: el.attrs.direction,
  };
}

/** Shared `data` payload for a node. */
function nodeData(model: Model, el: ElementRecord, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    keyword: TEXTUAL_KEYWORD[el.eClass] ?? el.eClass,
    name: labelOf(el),
    shortName: el.declaredShortName,
    isDefinition: isDefinition(el.eClass),
    isUsage: isUsage(el.eClass),
    attrs: el.attrs,
    qualifiedName: model.qualifiedName(el.id),
    // No declared name: the label above falls back to the metaclass.
    unnamed: !el.declaredName && !el.declaredShortName,
    ...extra,
  };
}

/* ──────────────────────────────── scoping ──────────────────────────────── */

/** Set of element ids in scope (subtree of `rootId`, or the whole model). */
function scopeIds(model: Model, rootId?: ElementId, excludeLibrary = true): Set<ElementId> {
  const ids = rootId
    ? new Set<ElementId>([rootId, ...model.descendants(rootId).map((d) => d.id)])
    : new Set<ElementId>(model.all().map((e) => e.id));
  if (excludeLibrary) {
    for (const id of ids) {
      if (model.get(id)?.attrs.isLibrary === true) ids.delete(id);
    }
  }
  return ids;
}

/** Options controlling a diagram projection. */
export interface BuildDiagramOptions {
  /**
   * Exclude bundled standard-library elements (`attrs.isLibrary === true`) from
   * the projection so the user model's diagrams are unchanged by loading the
   * library. Defaults to `true`.
   */
  excludeLibrary?: boolean;
  /**
   * Tree view only: the elements whose children are shown. When given, the
   * tree grows only under these (and always under the scope root), and every
   * collapsed box that owns more says how many (`data.treeHidden`) — a
   * 2,000-element tree read one level at a time instead of as one picture a
   * hundred screens tall. Omitted, the whole tree is drawn.
   */
  treeExpanded?: ReadonlySet<ElementId>;
}

/* ─────────────────────────────── general ───────────────────────────────── */

/** A general-view box: a definition or a structural usage (not a compartment/edge). */
function isStructuralNode(eClass: string): boolean {
  if (isRelationship(eClass)) return false;
  if (CONTAINER_KINDS.has(eClass)) return false;
  if (COMPARTMENT_KINDS.has(eClass)) return false;
  if (CONNECTION_USAGE_KINDS.has(eClass)) return false;
  if (BEHAVIOUR_EDGE_KINDS.has(eClass)) return false;
  if (isControlNode(eClass)) return false;
  return isDefinition(eClass) || isUsage(eClass);
}

/**
 * Reading order for a diagram that spans several packages: when every box lies
 * in one of the scope root's child packages — a layered model's Kinds, Common,
 * OA, SA, LA, PA, EPBS — each box is tagged with its package's position
 * (`data.layoutPartition`), and the layout keeps the packages in that order,
 * left to right, as columns. A reader then meets the model in the order it was
 * written; measured on the drone-swarm model's general view, it also removes a
 * third of the crossings. Nothing is tagged unless at least two packages hold
 * boxes and no box sits outside them. Returns the packages in column order, so
 * the layout can name each column (`DiagramColumn`); undefined when nothing is tagged.
 */
function assignPackagePartitions(model: Model, nodes: DiagramNode[], rootId?: ElementId): DiagramPartition[] | undefined {
  const roots = rootId ? [rootId] : model.all().filter((e) => e.ownerId === null && e.attrs.isLibrary !== true).map((e) => e.id);
  if (roots.length !== 1) return undefined;
  const root = roots[0]!;
  const lanes = model.children(root).filter((c) => CONTAINER_KINDS.has(c.eClass)).map((c) => c.id);
  if (lanes.length < 2) return undefined;
  const laneOf = (id: ElementId): number => {
    let cur: ElementId | null = id;
    let prev: ElementId | null = null;
    while (cur && cur !== root) {
      prev = cur;
      cur = model.get(cur)?.ownerId ?? null;
    }
    return cur === root && prev ? lanes.indexOf(prev) : -1;
  };
  const assigned = nodes.map((n) => laneOf(n.elementId));
  if (assigned.some((l) => l < 0) || new Set(assigned).size < 2) return undefined;
  nodes.forEach((n, i) => {
    n.data = { ...n.data, layoutPartition: assigned[i] };
  });
  return lanes.map((id) => ({ elementId: id, label: labelOf(model.get(id)!) }));
}

function buildGeneral(model: Model, scope: Set<ElementId>, rootId?: ElementId): DiagramGraph {
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();

  for (const el of model.all()) {
    if (!scope.has(el.id) || !isStructuralNode(el.eClass)) continue;
    const attributes: Record<string, unknown>[] = [];
    const ports: Record<string, unknown>[] = [];
    for (const child of model.children(el.id)) {
      if (child.eClass === 'AttributeUsage') attributes.push(compartmentOf(child));
      else if (child.eClass === 'PortUsage') ports.push({ ...compartmentOf(child), conjugated: portConjugated(model, child.id) });
    }
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, { attributes, ports }),
    });
    nodeIds.add(el.id);
  }

  const edges: DiagramEdge[] = [];

  // Composition / reference: a structural usage owned by another box.
  for (const el of model.all()) {
    if (!nodeIds.has(el.id) || !isUsage(el.eClass)) continue;
    if (el.ownerId === null || !nodeIds.has(el.ownerId)) continue;
    const kind = el.eClass === 'ReferenceUsage' ? 'reference' : 'composite';
    edges.push({
      id: `comp:${el.ownerId}->${el.id}`,
      source: el.ownerId,
      target: el.id,
      kind,
    });
  }

  // Relationship-backed edges (typing, specialization, satisfy/allocate/dependency).
  const crossKind: Record<string, string> = {
    Satisfy: 'satisfy',
    Allocation: 'allocate',
    Dependency: 'dependency',
    Verify: 'verify',
    Refine: 'refine',
    Trace: 'trace',
    Derive: 'derive',
  };
  for (const { r, src, tgt, id, more } of drawnLinks(model)) {
    if (!nodeIds.has(src) || !nodeIds.has(tgt)) continue;
    const kind = isSpecialization(r.eClass) ? specializeKind(r.eClass) : crossKind[r.eClass] ?? more.kind;
    if (kind) edges.push({ id: `rel:${id}`, elementId: r.id, source: src, target: tgt, ...more, kind });
  }

  const partitions = assignPackagePartitions(model, nodes, rootId);
  return { nodes, edges, viewKind: 'general', ...(partitions ? { partitions } : {}) };
}

interface DrawnLink {
  r: ElementRecord;
  src: ElementId;
  tgt: ElementId;
  /** `r`'s own, and another one for each further link one statement makes. */
  id: string;
  /** What an edge has that is not one from the first source of `r` to its first target: its ends are no names of `r` to draw anew. */
  more: { reconnectable?: false; kind?: 'derive' };
}

/**
 * Each relationship from its first source to its first target, and what a statement links that writes no edge or only one end of it:
 * `satisfy r;` in a part, `verify r;` in an objective, a derivation connection ({@link requirementLinks}).
 */
function drawnLinks(model: Model): DrawnLink[] {
  const linked = new Map<ElementId, RequirementLink[]>();
  for (const kind of ['Satisfy', 'Verify', 'Derive']) for (const l of requirementLinks(model, kind)) linked.set(l.statement, [...(linked.get(l.statement) ?? []), l]);
  const out: DrawnLink[] = [];
  const add = (r: ElementRecord, more: DrawnLink['more']): void => {
    (linked.get(r.id) ?? []).forEach((l, i) => out.push({ r, src: l.by, tgt: l.requirement, id: i === 0 ? r.id : `${r.id}:${l.by}`, more }));
    linked.delete(r.id);
  };
  for (const r of model.relationships()) {
    const [src, tgt] = [r.source?.[0], r.target?.[0]];
    // A `satisfy` that names a part its type has redefined away links nothing.
    if (src && tgt && (r.eClass !== 'Satisfy' || linked.has(r.id))) out.push({ r, src, tgt, id: r.id, more: {} });
    else if (!src) add(r, { reconnectable: false });
  }
  for (const id of [...linked.keys()]) {
    const r = model.require(id);
    if (!isRelationship(r.eClass)) add(r, { reconnectable: false, kind: 'derive' });
  }
  return out;
}

/* ──────────────────────────── interconnection ──────────────────────────── */

function buildInterconnection(model: Model, scope: Set<ElementId>, rootId?: ElementId): DiagramGraph {
  const partKinds = new Set(['PartUsage', 'ItemUsage', 'PartDefinition']);
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();

  // Candidate part nodes: the scoped root part itself (the frame) plus nested parts.
  //
  // Every in-scope part definition and usage gets a box, including a definition
  // that owns no parts. That looks like clutter when READING a wiring diagram —
  // such a definition can carry no connections — but it is the empty frame a
  // user drops new parts into, which is how the interconnection view is
  // authored (test/e2e/diagram-create-connect.spec.ts, palette-per-view.spec.ts).
  // Filtering them out was tried and reverted: it silently removed the authoring
  // lane. The right lever for an uncluttered picture is SCOPE — see `rootId`
  // and `store.diagramRootId` — which narrows the view without removing anything.
  const candidates = model.all().filter((el) => scope.has(el.id) && partKinds.has(el.eClass));

  for (const el of candidates) {
    const own = model.children(el.id).filter((c) => c.eClass === 'PortUsage');
    const ports: DiagramPort[] = own.map((p) => ({ id: p.id, side: directionSide(p.attrs.direction), label: labelOf(p) }));
    // A part usage also has the ports of its definition — `part memberA :
    // SwarmMember` has SwarmMember's meshOut — and an interconnection diagram
    // draws them on the usage's box, so a connection can be drawn to one. A
    // port the usage already has as a member of its own (declared, or made by a
    // connection that ends on `memberA.meshOut`) is not repeated.
    if (!el.eClass.endsWith('Definition')) {
      const ownNames = new Set(own.map((p) => p.declaredName));
      for (const p of definitionPorts(model, el)) {
        if (ownNames.has(p.declaredName)) continue;
        ports.push({
          id: `${el.id}/${p.id}`,
          side: directionSide(p.attrs.direction),
          label: labelOf(p),
          inherited: { owner: el.id, port: p.id },
        });
      }
    }
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el),
      ports: ports.length ? ports : undefined,
    });
    nodeIds.add(el.id);
  }

  // Nesting: a part nested inside another part node (but not the frame root onto itself).
  for (const n of nodes) {
    const el = model.get(n.elementId)!;
    if (el.id === rootId) continue;
    if (el.ownerId && nodeIds.has(el.ownerId)) n.parentId = el.ownerId;
  }

  // Map a port id to its owning part node (an in-scope ConnectionUsage may bind ports).
  const portOwnerInScope = (portId: ElementId): boolean => {
    const p = model.get(portId);
    return !!p && !!p.ownerId && nodeIds.has(p.ownerId);
  };

  const edges: DiagramEdge[] = [];
  for (const el of model.all()) {
    if (!scope.has(el.id) || !CONNECTION_USAGE_KINDS.has(el.eClass)) continue;
    const src = el.source?.[0];
    const tgt = el.target?.[0];
    if (!src || !tgt) continue;
    if (!portOwnerInScope(src) || !portOwnerInScope(tgt)) continue;
    const isFlow = el.eClass === 'Flow' || el.eClass === 'FlowUsage';
    edges.push({
      id: `conn:${el.id}`,
      elementId: el.id,
      source: src,
      target: tgt,
      kind: isFlow ? 'flow' : 'connection',
      label: el.declaredName ?? (isFlow ? flowPayloadName(el) : undefined),
    });
  }

  return { nodes, edges, viewKind: 'interconnection' };
}

/** The named ports a usage's definition (and its supertypes) declare. */
function definitionPorts(model: Model, el: ElementRecord): ElementRecord[] {
  const out: ElementRecord[] = [];
  const seen = new Set<string>();
  const types = model
    .relationshipsFrom(el.id)
    .filter((r) => r.eClass === 'FeatureTyping')
    .map((r) => r.target?.[0])
    .filter((t): t is ElementId => !!t);
  const visited = new Set<ElementId>();
  while (types.length > 0) {
    const t = types.shift()!;
    if (visited.has(t)) continue;
    visited.add(t);
    for (const c of model.children(t)) {
      if (c.eClass === 'PortUsage' && c.declaredName && !seen.has(c.declaredName)) {
        seen.add(c.declaredName);
        out.push(c);
      }
    }
    for (const r of model.relationshipsFrom(t)) {
      if (r.eClass === 'Subclassification' && r.target?.[0]) types.push(r.target[0]);
    }
  }
  return out;
}

/** The short name of what a flow carries (`of Common::X` → `X`), if any. */
function flowPayloadName(el: ElementRecord): string | undefined {
  const p = el.attrs.payload;
  return typeof p === 'string' && p.trim() ? p.split('::').pop() : undefined;
}

/* ─────────────────────────────── action ────────────────────────────────── */

function buildAction(model: Model, scope: Set<ElementId>): DiagramGraph {
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();
  for (const el of model.all()) {
    if (!scope.has(el.id)) continue;
    // Match the whole ActionUsage family, not just the base metaclass — Accept/
    // Send/Assignment/Perform/If/While/For action usages were previously dropped
    // from the action view entirely.
    const isAction = el.eClass.endsWith('ActionUsage');
    const isCtrl = isControlNode(el.eClass);
    if (!isAction && !isCtrl) continue;
    // A state machine's `start` point belongs to the state view: in the action
    // view it was a loose ● beside actions it has nothing to do with.
    if (isCtrl && /State(Definition|Usage)$/.test(model.get(el.ownerId ?? '')?.eClass ?? '')) continue;
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, { isControl: isCtrl }),
    });
    nodeIds.add(el.id);
  }

  const edges: DiagramEdge[] = [];
  for (const el of model.all()) {
    if (!scope.has(el.id)) continue;
    // `if c then a;` in an action (§7.17.5) is a guarded one, a transition usage between two actions.
    if (el.eClass !== 'Succession' && el.eClass !== 'SuccessionFlow' && el.eClass !== 'TransitionUsage') continue;
    const src = el.source?.[0];
    const tgt = el.target?.[0];
    if (!src || !tgt || !nodeIds.has(src) || !nodeIds.has(tgt)) continue;
    edges.push({ id: `succ:${el.id}`, elementId: el.id, source: src, target: tgt, kind: 'succession', ...(typeof el.attrs.guard === 'string' && el.attrs.guard ? { label: `[${el.attrs.isElse === true ? 'else' : el.attrs.guard}]` } : {}) });
  }

  // Object flows between actions (`flow of X from a.out to b.in`): drawn from
  // the action owning each end to the other, labelled with what flows.
  const actionOf = (id: ElementId | undefined): ElementId | undefined => {
    for (let cur = id; cur; cur = model.get(cur)?.ownerId ?? undefined) if (nodeIds.has(cur)) return cur;
    return undefined;
  };
  for (const el of model.all()) {
    if (!scope.has(el.id)) continue;
    if (el.eClass !== 'Flow' && el.eClass !== 'FlowUsage') continue;
    const src = actionOf(el.source?.[0]);
    const tgt = actionOf(el.target?.[0]);
    if (!src || !tgt || src === tgt) continue;
    edges.push({ id: `flow:${el.id}`, elementId: el.id, source: src, target: tgt, kind: 'flow', label: flowPayloadName(el) ?? el.declaredName, reconnectable: false });
  }

  return { nodes, edges, viewKind: 'action' };
}

/* ──────────────────────────────── state ────────────────────────────────── */

/** Compose a transition label 'trigger [guard] / effect' from its attrs. */
function transitionLabel(el: ElementRecord): string | undefined {
  const trigger = el.attrs.trigger;
  const guard = el.attrs.guard;
  const effect = el.attrs.effect;
  const parts: string[] = [];
  if (typeof trigger === 'string' && trigger) parts.push(trigger);
  else if (typeof el.attrs.timeTrigger === 'string' && el.attrs.timeTrigger) parts.push(`${el.attrs.timeTriggerAt === true ? 'at' : 'after'} ${el.attrs.timeTrigger}`);
  if (typeof guard === 'string' && guard && el.attrs.changeTrigger !== true) parts.push(`[${guard}]`);
  let label = parts.join(' ');
  if (typeof effect === 'string' && effect) label = label ? `${label} / ${effect}` : `/ ${effect}`;
  return label || undefined;
}

function buildState(model: Model, scope: Set<ElementId>): DiagramGraph {
  const stateKinds = new Set(['StateUsage', 'ExhibitStateUsage']);
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();
  for (const el of model.all()) {
    if (!scope.has(el.id) || !stateKinds.has(el.eClass)) continue;
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el),
    });
    nodeIds.add(el.id);
  }

  const edges: DiagramEdge[] = [];
  for (const el of model.all()) {
    if (!scope.has(el.id) || el.eClass !== 'TransitionUsage') continue;
    const src = el.source?.[0];
    const tgt = el.target?.[0];
    if (!src || !tgt || !nodeIds.has(src) || !nodeIds.has(tgt)) continue;
    edges.push({
      id: `trans:${el.id}`,
      elementId: el.id,
      source: src,
      target: tgt,
      kind: 'transition',
      label: transitionLabel(el),
    });
  }

  return { nodes, edges, viewKind: 'state' };
}

/* ──────────────────────────── requirement ──────────────────────────────── */

function buildRequirement(model: Model, scope: Set<ElementId>): DiagramGraph {
  const reqKinds = new Set(['RequirementUsage', 'RequirementDefinition', 'ConstraintUsage', 'ConstraintDefinition']);
  const reqEdgeKind: Record<string, string> = {
    Satisfy: 'satisfy',
    Verify: 'verify',
    Refine: 'refine',
    Trace: 'trace',
    Derive: 'derive',
    Dependency: 'derive',
  };

  const nodeIds = new Set<ElementId>();
  const nodes: DiagramNode[] = [];
  const addNode = (el: ElementRecord) => {
    if (nodeIds.has(el.id)) return;
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el),
    });
    nodeIds.add(el.id);
  };

  // Requirement/constraint nodes in scope.
  for (const el of model.all()) {
    if (scope.has(el.id) && reqKinds.has(el.eClass)) addNode(el);
  }

  // Requirement relationship edges; pull in their (in-scope) non-relationship endpoints.
  const edges: DiagramEdge[] = [];
  for (const { r, src, tgt, id, more } of drawnLinks(model)) {
    const kind = reqEdgeKind[r.eClass] ?? more.kind;
    if (!kind) continue;
    if (!scope.has(src) || !scope.has(tgt)) continue;
    // Only keep edges that touch at least one requirement/constraint node.
    const touchesReq = reqKinds.has(model.get(src)?.eClass ?? '') || reqKinds.has(model.get(tgt)?.eClass ?? '');
    if (!touchesReq) continue;
    const srcEl = model.get(src);
    const tgtEl = model.get(tgt);
    if (srcEl && !isRelationship(srcEl.eClass)) addNode(srcEl);
    if (tgtEl && !isRelationship(tgtEl.eClass)) addNode(tgtEl);
    edges.push({ id: `req:${id}`, elementId: r.id, source: src, target: tgt, ...more, kind });
  }

  return { nodes, edges, viewKind: 'requirement' };
}

/* ──────────────────────────────── tree ─────────────────────────────────── */

/**
 * Element kinds the tree leaves out: an element's documentation is its own
 * text, shown in Properties — as a box of its own it doubled a model's size
 * and said nothing a reader of the tree needs.
 */
const TREE_OMITTED_KINDS = new Set(['Documentation']);

/**
 * The containment tree, drawn as a tree: one box per element, one line from
 * each owner to what it owns. Boxes are NOT nested inside their owners — the
 * lines carry the containment, and a nested box would put every line inside
 * the box it leaves.
 */
function buildTree(
  model: Model,
  scope: Set<ElementId>,
  rootId?: ElementId,
  expanded?: ReadonlySet<ElementId>,
): DiagramGraph {
  const inTree = (el: { id: ElementId; eClass: string }): boolean =>
    scope.has(el.id) && !isRelationship(el.eClass) && !TREE_OMITTED_KINDS.has(el.eClass);
  const opened = (id: ElementId): boolean => !expanded || id === rootId || expanded.has(id);
  // Visible: a top of the scope, or the child of a visible, opened owner.
  const visible = new Map<ElementId, boolean>();
  const isVisible = (id: ElementId): boolean => {
    const known = visible.get(id);
    if (known !== undefined) return known;
    const el = model.get(id);
    let v = false;
    if (el && inTree(el)) {
      const owner = el.ownerId && scope.has(el.ownerId) ? el.ownerId : null;
      v = owner === null || (opened(owner) && isVisible(owner));
    }
    visible.set(id, v);
    return v;
  };
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();
  for (const el of model.all()) {
    if (!isVisible(el.id)) continue;
    const kids = expanded ? model.children(el.id).filter(inTree).length : 0;
    const extra: Record<string, unknown> = {};
    if (kids > 0 && el.id !== rootId) {
      if (opened(el.id)) extra.treeExpanded = true;
      else extra.treeHidden = kids;
    }
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, extra),
    });
    nodeIds.add(el.id);
  }

  const edges: DiagramEdge[] = [];
  for (const n of nodes) {
    const el = model.get(n.elementId)!;
    if (el.ownerId && nodeIds.has(el.ownerId)) {
      edges.push({
        id: `own:${el.ownerId}->${el.id}`,
        source: el.ownerId,
        target: el.id,
        kind: 'containment',
      });
    }
  }

  return { nodes, edges, viewKind: 'tree' };
}

/* ──────────────────────────────── parametric ───────────────────────────── */

/** Constraint/analysis boxes for the parametric view. */
const CONSTRAINT_NODE_KINDS = new Set([
  'ConstraintUsage',
  'ConstraintDefinition',
  'CalculationUsage',
  'CalculationDefinition',
]);

/** Feature metaclasses that render as parameter nodes bound by binding connectors. */
const PARAMETER_NODE_KINDS = new Set(['AttributeUsage', 'ReferenceUsage']);

/** Binding-connector usages that render as `bind` edges. */
const BINDING_USAGE_KINDS = new Set(['BindingConnectorAsUsage']);

/**
 * Parametric / analysis view: constraint & calculation boxes, their parameter
 * features, plus any AttributeUsages bound to them, wired by binding connectors
 * / feature-value bindings (`bind` edges). Satisfy links that touch a constraint
 * are surfaced too so analysis→requirement traceability is visible.
 */
function buildParametric(model: Model, scope: Set<ElementId>): DiagramGraph {
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();

  const addNode = (el: ElementRecord, extra: Record<string, unknown> = {}): void => {
    if (nodeIds.has(el.id)) return;
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, extra),
    });
    nodeIds.add(el.id);
  };

  // Constraint / calculation nodes and their parameter features.
  for (const el of model.all()) {
    if (!scope.has(el.id) || !CONSTRAINT_NODE_KINDS.has(el.eClass)) continue;
    addNode(el, { isConstraint: true });
    for (const child of model.children(el.id)) {
      if (PARAMETER_NODE_KINDS.has(child.eClass)) addNode(child, { isParameter: true });
    }
  }

  const edges: DiagramEdge[] = [];

  // Binding connectors (usage form): pull in the two bound features as nodes and
  // wire a `bind` edge between them.
  for (const el of model.all()) {
    if (!scope.has(el.id) || !BINDING_USAGE_KINDS.has(el.eClass)) continue;
    const src = el.source?.[0];
    const tgt = el.target?.[0];
    if (!src || !tgt || !scope.has(src) || !scope.has(tgt)) continue;
    const s = model.get(src);
    const t = model.get(tgt);
    if (s && !isRelationship(s.eClass)) addNode(s, { isParameter: PARAMETER_NODE_KINDS.has(s.eClass) });
    if (t && !isRelationship(t.eClass)) addNode(t, { isParameter: PARAMETER_NODE_KINDS.has(t.eClass) });
    edges.push({ id: `bind:${el.id}`, elementId: el.id, source: src, target: tgt, kind: 'bind' });
  }

  // Relationship-backed bindings (BindingConnector / feature-value) and analysis
  // Satisfy links that touch a constraint node.
  for (const { r, src, tgt, id, more } of drawnLinks(model)) {
    if (!scope.has(src) || !scope.has(tgt)) continue;
    if (r.eClass === 'BindingConnector' || r.eClass === 'FeatureValue') {
      const s = model.get(src);
      const t = model.get(tgt);
      if (s && !isRelationship(s.eClass)) addNode(s, { isParameter: PARAMETER_NODE_KINDS.has(s.eClass) });
      if (t && !isRelationship(t.eClass)) addNode(t, { isParameter: PARAMETER_NODE_KINDS.has(t.eClass) });
      edges.push({ id: `bind:${r.id}`, elementId: r.id, source: src, target: tgt, kind: 'bind' });
    } else if (r.eClass === 'Satisfy' && (nodeIds.has(src) || nodeIds.has(tgt))) {
      const s = model.get(src);
      const t = model.get(tgt);
      if (s && !isRelationship(s.eClass)) addNode(s);
      if (t && !isRelationship(t.eClass)) addNode(t);
      edges.push({ id: `rel:${id}`, elementId: r.id, source: src, target: tgt, ...more, kind: 'satisfy' });
    }
  }

  return { nodes, edges, viewKind: 'parametric' };
}

/* ──────────────────────────────── geometry ─────────────────────────────── */

/** Read a `{x,y}` position (or `{w,h}`/`{width,height}` size) off an attrs bag. */
function readPoint(v: unknown, ax: string, ay: string): { a: number; b: number } | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const rec = v as Record<string, unknown>;
  const a = rec[ax];
  const b = rec[ay];
  if (typeof a === 'number' && typeof b === 'number') return { a, b };
  return undefined;
}

/**
 * Minimal spatial (geometry) view: part usages placed by their `attrs.position`
 * ({x,y}) and sized by `attrs.size` ({w,h}) when present, otherwise laid out on a
 * simple grid. Containment relationships render as edges. Placeholder-but-
 * functional pending a richer geometric-model phase.
 */
function buildGeometry(model: Model, scope: Set<ElementId>): DiagramGraph {
  const partKinds = new Set(['PartUsage', 'ItemUsage', 'PartDefinition']);
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();

  const GRID_COLS = 4;
  const CELL_W = 200;
  const CELL_H = 150;
  let i = 0;

  for (const el of model.all()) {
    if (!scope.has(el.id) || !partKinds.has(el.eClass)) continue;
    const node: DiagramNode = {
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, { isGeometry: true }),
    };
    const pos = readPoint(el.attrs.position, 'x', 'y');
    node.position = pos
      ? { x: pos.a, y: pos.b }
      : { x: (i % GRID_COLS) * CELL_W, y: Math.floor(i / GRID_COLS) * CELL_H };
    const size = readPoint(el.attrs.size, 'w', 'h') ?? readPoint(el.attrs.size, 'width', 'height');
    if (size) node.size = { w: size.a, h: size.b };
    nodes.push(node);
    nodeIds.add(el.id);
    i += 1;
  }

  const edges: DiagramEdge[] = [];
  for (const n of nodes) {
    const el = model.get(n.elementId)!;
    if (el.ownerId && nodeIds.has(el.ownerId)) {
      edges.push({
        id: `own:${el.ownerId}->${el.id}`,
        source: el.ownerId,
        target: el.id,
        kind: 'containment',
      });
    }
  }

  return { nodes, edges, viewKind: 'geometry' };
}

/* ──────────────────────────────── case ─────────────────────────────────── */

/** Case-kind boxes for the case view: the case defs/usages that frame the view. */
const CASE_NODE_KINDS = new Set([
  'CaseUsage',
  'UseCaseUsage',
  'AnalysisCaseUsage',
  'VerificationCaseUsage',
  'CaseDefinition',
  'UseCaseDefinition',
  'AnalysisCaseDefinition',
  'VerificationCaseDefinition',
]);

/** Feature "roles" a case surfaces as associated nodes (with a matching edge kind). */
const CASE_ROLES = new Set(['actor', 'subject', 'objective', 'stakeholder']);

/** The case role a feature declares (`attrs.caseRole` or the shared `requirementRole`). */
function caseRoleOf(el: ElementRecord): string | undefined {
  const raw = el.attrs.caseRole ?? el.attrs.requirementRole;
  if (typeof raw === 'string' && CASE_ROLES.has(raw)) return raw;
  return undefined;
}

/** The use case an include names: its end, what it refers to (`include Q::u2;`), or what its bare name reaches (`include u2;`). */
function includedCase(model: Model, el: ElementRecord): ElementRecord | undefined {
  const id = el.target?.[0] ?? model.relationshipsFrom(el.id).find((r) => r.eClass === 'ReferenceSubsetting')?.target?.[0];
  if (id !== undefined) return model.get(id);
  if (el.attrs.byName !== true || el.declaredName === undefined) return undefined;
  const named = resolveFullName(model, quoteName(el.declaredName), el.ownerId, { exclude: el.id });
  return named?.id === el.id ? undefined : named;
}

/**
 * Case view ≈ Case / Use-Case diagram: the case defs/usages
 * (Case/UseCase/AnalysisCase/VerificationCase) frame the view; their
 * `actor`/`subject`/`objective`/`stakeholder` features render as associated
 * nodes (edge kind = the role); `include`d use cases render as nodes wired by
 * `include` edges (IncludeUseCaseUsage endpoints); and `satisfy`/`verify` links
 * that touch a case surface the requirement they trace to.
 */
function buildCase(model: Model, scope: Set<ElementId>): DiagramGraph {
  const nodes: DiagramNode[] = [];
  const nodeIds = new Set<ElementId>();
  const caseIds = new Set<ElementId>();

  const addNode = (el: ElementRecord, extra: Record<string, unknown> = {}): void => {
    if (nodeIds.has(el.id)) return;
    nodes.push({
      id: el.id,
      elementId: el.id,
      kind: el.eClass,
      label: labelOf(el),
      data: nodeData(model, el, extra),
    });
    nodeIds.add(el.id);
  };

  // Frame: every in-scope case def/usage.
  for (const el of model.all()) {
    if (!scope.has(el.id) || !CASE_NODE_KINDS.has(el.eClass)) continue;
    addNode(el, { isCase: true, isFrame: true });
    caseIds.add(el.id);
  }

  const edges: DiagramEdge[] = [];

  // Role features (actor/subject/objective/stakeholder) owned by a case node.
  for (const caseId of caseIds) {
    for (const child of model.children(caseId)) {
      if (!scope.has(child.id)) continue;
      const role = caseRoleOf(child);
      if (!role) continue;
      addNode(child, { caseRole: role });
      edges.push({ id: `case:${role}:${caseId}->${child.id}`, source: caseId, target: child.id, kind: role });
    }
  }

  // Includes: an IncludeUseCaseUsage wires its owning case to the included case.
  for (const el of model.all()) {
    if (!scope.has(el.id) || el.eClass !== 'IncludeUseCaseUsage') continue;
    const src = el.source?.[0] ?? el.ownerId ?? undefined;
    const tgtEl = includedCase(model, el);
    if (src && tgtEl && scope.has(tgtEl.id) && !isRelationship(tgtEl.eClass)) {
      // Endpoint form: case → included case (both nodes), the include is the edge.
      const srcEl = model.get(src);
      if (srcEl && !isRelationship(srcEl.eClass)) addNode(srcEl, { isCase: caseIds.has(src) });
      addNode(tgtEl, { isCase: CASE_NODE_KINDS.has(tgtEl.eClass), included: true });
      // The included case may already be a frame node — mark it included regardless.
      const tgtNode = nodes.find((n) => n.id === tgtEl.id);
      if (tgtNode) tgtNode.data.included = true;
      edges.push({
        id: `include:${el.id}`,
        elementId: el.id,
        source: src,
        target: tgtEl.id,
        kind: 'include',
        // Display-only source may be `ownerId` (see `src` fallback) → not a true
        // relationship endpoint; block endpoint reconnection.
        reconnectable: false,
      });
    } else if (el.ownerId && caseIds.has(el.ownerId)) {
      // Reference form: render the include usage itself as the included node.
      addNode(el, { included: true });
      edges.push({
        id: `include:${el.id}`,
        elementId: el.id,
        source: el.ownerId,
        target: el.id,
        kind: 'include',
        // Reference form renders `ownerId → self`; neither endpoint is the
        // element's real source[0]/target[0] → block endpoint reconnection.
        reconnectable: false,
      });
    }
  }

  // satisfy / verify links that touch a case node → surface the requirement end.
  const caseRelKind: Record<string, string> = { Satisfy: 'satisfy', Verify: 'verify' };
  for (const { r, src, tgt, id, more } of drawnLinks(model)) {
    const kind = caseRelKind[r.eClass];
    if (!kind || !scope.has(src) || !scope.has(tgt)) continue;
    if (!caseIds.has(src) && !caseIds.has(tgt)) continue;
    const srcEl = model.get(src);
    const tgtEl = model.get(tgt);
    if (srcEl && !isRelationship(srcEl.eClass)) addNode(srcEl);
    if (tgtEl && !isRelationship(tgtEl.eClass)) addNode(tgtEl);
    edges.push({ id: `case-rel:${id}`, elementId: r.id, source: src, target: tgt, ...more, kind });
  }

  return { nodes, edges, viewKind: 'case' };
}

/* ─────────────────────────────── dispatch ──────────────────────────────── */

/**
 * Build the diagram projection of `model` for `viewKind`, optionally scoped to
 * the subtree rooted at `rootId`.
 */
export function buildDiagram(
  model: Model,
  viewKind: ViewKind,
  rootId?: ElementId,
  opts: BuildDiagramOptions = {},
): DiagramGraph {
  const scope = scopeIds(model, rootId, opts.excludeLibrary ?? true);
  switch (viewKind) {
    case 'general':
      return buildGeneral(model, scope, rootId);
    case 'interconnection':
      return buildInterconnection(model, scope, rootId);
    case 'action':
      return buildAction(model, scope);
    case 'state':
      return buildState(model, scope);
    case 'requirement':
      return buildRequirement(model, scope);
    case 'tree':
      return buildTree(model, scope, rootId, opts.treeExpanded);
    case 'parametric':
      return buildParametric(model, scope);
    case 'geometry':
      return buildGeometry(model, scope);
    case 'case':
      return buildCase(model, scope);
    case 'grid':
      // Rendered by the dedicated grid builder/component ({@link buildGrid} /
      // GridView), not the React Flow graph — return an empty projection.
      return { nodes: [], edges: [], viewKind: 'grid' };
    case 'sequence':
      // Rendered by a dedicated sequence-diagram builder/component (next phase),
      // not the React Flow graph — return an empty, non-throwing projection.
      return { nodes: [], edges: [], viewKind: 'sequence' };
    case 'allocation':
      // Rendered by a dedicated allocation-matrix builder/component (next phase),
      // not the React Flow graph — return an empty, non-throwing projection.
      return { nodes: [], edges: [], viewKind: 'allocation' };
    case 'requirements':
      // Rendered by the model-backed RequirementsTable editor (buildRequirementsTable
      // / RequirementsTable panel), not the React Flow graph — empty projection.
      return { nodes: [], edges: [], viewKind: 'requirements' };
    case 'analysis':
      // Rendered by the model-backed GraphAnalysisView (buildGraphAnalysis /
      // buildDSM), not the React Flow graph — empty projection.
      return { nodes: [], edges: [], viewKind: 'analysis' };
    case 'planning':
      // Rendered by the model-backed PlanningView (buildPlan), not the React
      // Flow graph — empty projection.
      return { nodes: [], edges: [], viewKind: 'planning' };
    case 'regroup':
      // Rendered by the model-backed RegroupView (planRegroup), not the React
      // Flow graph — empty projection.
      return { nodes: [], edges: [], viewKind: 'regroup' };
    case 'contracts':
      // Rendered by the model-backed ContractsTable (buildContractsTable), not
      // the React Flow graph — empty projection.
      return { nodes: [], edges: [], viewKind: 'contracts' };
    default: {
      const _exhaustive: never = viewKind;
      throw new Error(`Unknown view kind: ${String(_exhaustive)}`);
    }
  }
}
