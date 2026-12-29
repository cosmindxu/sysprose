/**
 * DiagramCanvas — renders the active view's laid-out {@link DiagramGraph} with
 * React Flow.
 *
 * Responsibilities:
 *  - Project `store.diagram` → React Flow nodes/edges via the diagram module's
 *    {@link toReactFlow} adapter and the shared {@link nodeTypes}/{@link edgeTypes}.
 *  - Node click → `store.select(elementId)` (unless a palette tool is armed).
 *  - Node drag end → persist the new position back into `store.diagram` so the
 *    manual layout tweak survives until the next rebuild.
 *  - Auto-layout affordance → `store.autoLayout()` (forgets hand-moved boxes).
 *  - Connection gestures → `store.connect(source, target, kind)`, where `kind`
 *    is the armed edge tool's metaclass, or a sensible default for the active
 *    view. Two ways to draw: React Flow handle-drag (`onConnect`) and palette
 *    click-to-connect (source node click, then target node click).
 *  - Palette node tool armed → click the pane or a parent node to create an
 *    element via `store.createElement` under a sensible owner.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  getViewportForBounds,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStoreApi,
  type Connection,
  type Edge,
  type EdgeMouseHandler,
  type Node,
  type NodeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  COLUMN_STRIP_H,
  columnStripCells,
  edgeTypes,
  nodeTypes,
  reconnectEndpoint,
  resolveReparentTarget,
  subtreeRoots,
  toReactFlow,
  type DiagramGraph,
  type ViewKind,
  setNodeActionHandler,
} from '@diagram/index';
import { useAppStore, type PortEnd } from '../store';
import { usePaletteStore } from './Palette';
import { useChecksStore } from './checks-store';
import { useBehaviourStore } from './behaviour-store';
import {
  MARK_ORDER,
  STALE_MARKS_TEXT,
  WITNESS_NOT_SIMULATION,
  behaviourClassesOf,
  marksStatusLine,
  marksStatusText,
  type MarkSummary,
} from '../behaviour-checks';
import { NodeContextMenu } from './NodeContextMenu';
import { PaneContextMenu } from './PaneContextMenu';
import { Legend } from './Legend';
import { icdOverlay, type IcdEdgeMark } from '../icd-overlay';
import { ColumnHeaders, columnStripTop } from './ColumnHeaders';

/**
 * Canvas width (px) below which the minimap becomes a toggle ("Map"). It first
 * guarded the legend; it is set this wide because a permanent minimap sits over
 * the drawing's bottom-right corner, and on a laptop-sized canvas (~830 px)
 * that corner held boxes a reader needed — fitted diagrams put content there.
 */
const MINIMAP_MIN_CANVAS = 1100;
/** Lowest zoom: far enough out that Fit shows a whole large model. */
const MIN_ZOOM = 0.015;

/** A memoised decorated node plus the base node it was derived from (H5-b). */
interface DecoratedNode {
  base: Node;
  node: Node;
}

/* ──────────────────────────── view → edge kind ──────────────────────────── */

/**
 * Default relationship metaclass used when the user draws a connection without
 * an edge tool armed. Chosen to match the active view's semantics.
 */
const DEFAULT_EDGE_KIND: Record<ViewKind, string> = {
  general: 'Specialization',
  interconnection: 'ConnectionUsage',
  action: 'Succession',
  state: 'TransitionUsage',
  requirement: 'Satisfy',
  tree: 'Specialization',
  parametric: 'BindingConnectorAsUsage',
  geometry: 'Specialization',
  // Case view ≈ use-case diagram: default connector is an include link.
  case: 'IncludeUseCaseUsage',
  // Non-graph views (rendered by MatrixView/SequenceView/GridView, not this
  // canvas); present only to keep the map exhaustive over ViewKind.
  allocation: 'AllocationUsage',
  sequence: 'Succession',
  grid: 'Specialization',
  requirements: 'Satisfy',
  analysis: 'Dependency',
  planning: 'Dependency',
  regroup: 'Dependency',
  // The Contracts view draws nothing and is read-only; the entry exists so the
  // record stays exhaustive, not because an edge can be drawn there.
  contracts: 'Satisfy',
};

/** Fit-animation duration, honoring the user's reduced-motion preference. */
function fitDuration(): number {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : 250;
}

/** Resolve an RF node id back to the model element id it renders. */
function elementIdOf(graph: DiagramGraph | null, rfNodeId: string): string | null {
  const n = graph?.nodes.find((dn) => dn.id === rfNodeId);
  return n?.elementId ?? null;
}

/** Connection kinds whose ends are ports when drawn handle to handle. */
const PORT_CONNECTION_KINDS = new Set(['ConnectionUsage', 'InterfaceUsage']);

/** The port a handle stands for, as a connection end — or null for a body handle. */
function portEndOf(graph: DiagramGraph | null, rfNodeId: string, handleId: string | null | undefined): PortEnd | null {
  if (!handleId) return null;
  const port = graph?.nodes.find((dn) => dn.id === rfNodeId)?.ports?.find((p) => p.id === handleId);
  if (!port) return null;
  return port.inherited ? { owner: port.inherited.owner, port: port.inherited.port } : { port: port.id };
}

/** Client-space pointer coords from a React Flow drag event (mouse or touch). */
function pointerXY(evt: MouseEvent | TouchEvent): { x: number; y: number } | null {
  if ('clientX' in evt) return { x: evt.clientX, y: evt.clientY };
  const t = evt.changedTouches?.[0] ?? evt.touches?.[0];
  return t ? { x: t.clientX, y: t.clientY } : null;
}

/* ──────────────────────────────── Inner ─────────────────────────────────── */

/** A mark summary with nothing in it, for a reach result from before step 5. */
const NO_MARKS: MarkSummary = { machines: 0, marked: {}, edgeMarked: {}, trapWithheld: 0, notDecidedOn: 0, notWalked: 0 };

/**
 * The status panel in the canvas's top-left corner (A.4). It exists while a
 * reach result is stored, and reads the store itself: the panel is the one
 * place the K/S/N withheld counts can never be folded away.
 */
function BehaviourMarks(): JSX.Element | null {
  const reach = useChecksStore((s) => s.results.reach);
  const beh = useChecksStore((s) => s.results['check-behaviour']);
  const rev = useAppStore((s) => s.rev);
  const model = useAppStore((s) => s.model);
  const marksHidden = useBehaviourStore((s) => s.marksHidden);
  const detailsOpen = useBehaviourStore((s) => s.detailsOpen);
  const setMarksHidden = useBehaviourStore((s) => s.setMarksHidden);
  const setDetailsOpen = useBehaviourStore((s) => s.setDetailsOpen);
  const witness = useBehaviourStore((s) => s.witness);

  // An open witness reads `witness` (A.5), before any reach marks.
  if (
    witness !== null &&
    beh !== undefined &&
    beh.rev === rev &&
    beh.at === witness.resultAt &&
    model.get(witness.machineId) !== undefined
  ) {
    const view = beh.result.witnesses?.find((v) => v.block === witness.block);
    if (view !== undefined) {
      const qn = model.qualifiedName(witness.machineId) ?? witness.machineId;
      return (
        <div className="behaviour-marks" data-testid="behaviour-marks" role="status" data-state="witness">
          <span className="behaviour-marks-line">{WITNESS_NOT_SIMULATION(qn, witness.step + 1, view.steps.length)}</span>
        </div>
      );
    }
  }

  if (reach === undefined) return null;
  const summary = reach.result.markSummary ?? NO_MARKS;
  const state: 'current' | 'hidden' | 'stale' =
    reach.rev !== rev ? 'stale' : marksHidden ? 'hidden' : 'current';

  return (
    <div className="behaviour-marks" data-testid="behaviour-marks" role="status" data-state={state}>
      {state === 'stale' ? (
        <span className="behaviour-marks-line">{STALE_MARKS_TEXT}</span>
      ) : state === 'hidden' ? (
        <>
          <span className="behaviour-marks-line">Reachability marks are hidden.</span>
          <button
            type="button"
            className="behaviour-marks-hide"
            data-testid="behaviour-marks-hide"
            onClick={() => setMarksHidden(false)}
          >
            Show marks
          </button>
        </>
      ) : (
        <>
          <span className="behaviour-marks-line">{marksStatusLine(summary, reach.at)}</span>
          <button
            type="button"
            className="behaviour-marks-details"
            data-testid="behaviour-marks-details"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen(!detailsOpen)}
          >
            {detailsOpen ? 'Hide details' : 'details'}
          </button>
          <button
            type="button"
            className="behaviour-marks-hide"
            data-testid="behaviour-marks-hide"
            onClick={() => setMarksHidden(true)}
          >
            Hide marks
          </button>
          {detailsOpen && <span className="behaviour-marks-details-text">{marksStatusText(summary)}</span>}
        </>
      )}
    </div>
  );
}

function DiagramCanvasInner(): JSX.Element {
  const diagram = useAppStore((s) => s.diagram);
  const model = useAppStore((s) => s.model);
  const activeView = useAppStore((s) => s.activeView);
  const selectionId = useAppStore((s) => s.selectionId);
  const selectionIds = useAppStore((s) => s.selectionIds);
  const select = useAppStore((s) => s.select);
  const setSelection = useAppStore((s) => s.setSelection);
  const toggleExpand = useAppStore((s) => s.toggleExpand);

  // Node controls (the tree's expand/collapse) reach the store through here.
  useEffect(
    () =>
      setNodeActionHandler((a) => {
        if (a.type === 'tree-toggle') toggleExpand(a.elementId);
      }),
    [toggleExpand],
  );
  const createElement = useAppStore((s) => s.createElement);
  const connect = useAppStore((s) => s.connect);
  const connectPorts = useAppStore((s) => s.connectPorts);
  /** The port picked with the source click, when that click was on a port handle. */
  const pendingPort = useRef<PortEnd | null>(null);
  const updateElement = useAppStore((s) => s.updateElement);
  const reparentMany = useAppStore((s) => s.reparentMany);
  const simActiveStates = useAppStore((s) => s.simActiveStates);
  const rev = useAppStore((s) => s.rev);

  // The behaviour lanes: the reach result paints the state-view marks, and an
  // open witness (step 6) suppresses the simulation glow.
  const reachStored = useChecksStore((s) => s.results.reach);
  const behStored = useChecksStore((s) => s.results['check-behaviour']);
  const marksHidden = useBehaviourStore((s) => s.marksHidden);
  const witness = useBehaviourStore((s) => s.witness);
  const behaviour = useMemo(
    () =>
      behaviourClassesOf({
        reach: reachStored,
        beh: behStored,
        rev,
        activeView,
        marksHidden,
        witness,
        machineExists: (id) => model.get(id) !== undefined,
      }),
    [reachStored, behStored, rev, activeView, marksHidden, witness, model],
  );
  const behaviourClasses = behaviour.classes;
  const witnessOpen = behaviour.witnessOpen;
  // The mark words painted now, for the Legend's Marks section (only while the
  // marks are actually on the diagram, and never for zero of a kind).
  const marksPresent = useMemo(() => {
    if (reachStored === undefined || reachStored.rev !== rev || activeView !== 'state' || marksHidden || witnessOpen) {
      return [];
    }
    const marked = reachStored.result.markSummary?.marked ?? {};
    return MARK_ORDER.filter((m) => (marked[m] ?? 0) > 0);
  }, [reachStored, rev, activeView, marksHidden, witnessOpen]);
  // The edge-mark words painted now, for the Legend's Marks section (S7).
  const edgeMarksPresent = useMemo(() => {
    if (reachStored === undefined || reachStored.rev !== rev || activeView !== 'state' || marksHidden || witnessOpen) {
      return [];
    }
    const marked = reachStored.result.markSummary?.edgeMarked ?? {};
    return (['dead', 'undecided'] as const).filter((m) => (marked[m] ?? 0) > 0);
  }, [reachStored, rev, activeView, marksHidden, witnessOpen]);

  const tool = usePaletteStore((s) => s.tool);
  const pendingSource = usePaletteStore((s) => s.pendingSource);
  const setPendingSource = usePaletteStore((s) => s.setPendingSource);
  const resetTool = usePaletteStore((s) => s.reset);

  // Escape puts an armed palette tool (or a half-drawn connection) down.
  useEffect(() => {
    if (tool.mode === 'select') return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') usePaletteStore.getState().reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool.mode]);

  const rf = useReactFlow();
  const rfStore = useStoreApi();
  /**
   * Fit the whole drawing in the canvas. On a layered General view the column
   * headers are part of it: one cut off at the canvas's edge names nothing, and
   * fitting the boxes alone left the top row's headers there. They also start
   * at the column strip's top edge, below the toolbar floating over the
   * canvas's top-right, which would otherwise hide the names of the columns it
   * lies over; the strip then carries the top row's headers at a size that reads,
   * and the first row of boxes begins just below it, not under it.
   */
  const fitDrawing = useCallback(
    (opts: { maxZoom?: number; duration?: number } = {}) => {
      const columns = useAppStore.getState().diagram?.columns ?? [];
      if (columns.length === 0) return rf.fitView({ padding: 0.15, ...opts });
      const boxes = rf.getNodesBounds(rf.getNodes());
      const x0 = Math.min(boxes.x, ...columns.map((c) => c.x));
      const y0 = Math.min(boxes.y, ...columns.map((c) => c.y));
      const x1 = Math.max(boxes.x + boxes.width, ...columns.map((c) => c.x + c.w));
      // A column's own band is only its header: the piece runs to `bottom`, and
      // a fit that read `y + h` left a lower row of pieces below the canvas.
      const y1 = Math.max(boxes.y + boxes.height, ...columns.map((c) => c.bottom));
      const { width, height, minZoom, maxZoom, domNode } = rfStore.getState();
      const top = columnStripTop(domNode);
      const fitTo = (yTop: number, padTop: number) =>
        getViewportForBounds(
          { x: x0, y: yTop, width: x1 - x0, height: y1 - yTop },
          width,
          // The strip is RESERVED, not merely padded: a top padding the fit
          // then centres under still leaves the last row below the canvas.
          Math.max(1, height - padTop),
          minZoom,
          opts.maxZoom ?? maxZoom,
          { top: 0, x: 0.15, bottom: 0.15 },
        );
      // Top-aligned, not centred in what the width leaves: the first row's headers must land in the strip.
      let viewport = fitTo(y0, top);
      let y = top - y0 * viewport.zoom;
      if (columnStripCells(columns, { x: viewport.x, y, zoom: viewport.zoom }, width, top).length > 0) {
        // The strip carries the top row's headers, over its first COLUMN_STRIP_H px: the boxes begin below that, not under a header.
        viewport = fitTo(boxes.y, top + COLUMN_STRIP_H);
        y = top + COLUMN_STRIP_H - boxes.y * viewport.zoom;
      }
      // The bottom tabs float over the canvas. Reserve their height explicitly:
      // a fit that stops at the canvas edge leaves a lower row under the tabs.
      const reserve = 26;
      const room = Math.max(1, height - top - reserve);
      const maxFitZoom = Math.max(minZoom, room / Math.max(1, y1 - y0));
      if (viewport.zoom > maxFitZoom) {
        viewport = { ...viewport, zoom: maxFitZoom };
        y = top - y0 * maxFitZoom;
      }
      return rf.setViewport({ ...viewport, y }, { duration: opts.duration });
    },
    [rf, rfStore],
  );
  /** The view + scope the viewport was last fitted to (see the rebuild effect). */
  const fittedIdentity = useRef<string | null>(null);
  /** The node ids a fit is waiting for — see the fit effect below. */
  const pendingFit = useRef<string[] | null>(null);
  const [snap, setSnap] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    elementId: string;
    isEdge: boolean;
  } | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  // True only while a Shift+drag box-select is in progress (see onSelectionChange).
  const boxDragging = useRef(false);

  // Canvas overlays each keep a corner: zoom and legend bottom-left, minimap
  // bottom-right, canvas actions top-right. The corners are disjoint only if the
  // minimap stays small enough for the canvas it sits on — with the explorer,
  // palette and properties open, a 1024 px window leaves under 300 px, and the
  // default 200×150 minimap covered the legend. Below MINIMAP_MIN_CANVAS the
  // minimap is a toggle, and opens at a size that fits.
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(1200);
  const [minimapOpen, setMinimapOpen] = useState(false);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setCanvasWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const narrowCanvas = canvasWidth < MINIMAP_MIN_CANVAS;

  // The element a drag-to-reparent would drop onto (highlighted mid-drag). A ref
  // mirrors the state so onNodeDrag only calls setState when the target actually
  // CHANGES — not on every drag frame — keeping the decoratedNodes memo cheap.
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const dropTargetRef = useRef<string | null>(null);
  const setDropTarget = useCallback((id: string | null) => {
    if (dropTargetRef.current !== id) {
      dropTargetRef.current = id;
      setDropTargetId(id);
    }
  }, []);

  // Re-project whenever the store diagram changes (rebuild / layout / mutation).
  useEffect(() => {
    // A diagram change (view switch, rebuild) is never a box-drag; clear the flag
    // defensively so a box-drag interrupted without onSelectionEnd (pointercancel)
    // can't leave it stuck true and let the ensuing reconcile prune the selection.
    boxDragging.current = false;
    // Same defense for the drag-to-reparent highlight: a drag aborted without
    // onNodeDragStop (e.g. the dragged node deleted mid-drag → React Flow aborts)
    // must not leave a node stuck with the rf-reparent-target outline.
    setDropTarget(null);
    if (!diagram) {
      setNodes([]);
      setEdges([]);
      return;
    }
    const { nodes: rfNodes, edges: rfEdges } = toReactFlow(diagram);
    setNodes(rfNodes);
    setEdges(rfEdges);
    // A different diagram (another view, another scope) opens fitted: the old
    // viewport pointed at the old drawing, so the new one could open on empty
    // canvas. So does an empty diagram getting its first boxes, which could
    // otherwise land off-screen. A rebuild of the SAME diagram (an edit, a
    // tree branch opened) keeps the reader's viewport.
    // The scope is read HERE, when the new diagram arrives — not subscribed to:
    // scoping changes it before the rebuild finishes, and reacting then marked
    // the OLD drawing as the scoped one, so the real one was never fitted.
    const scope = useAppStore.getState().diagramRootId;
    const identity = `${diagram.viewKind}|${scope ?? ''}|${diagram.nodes.length > 0}|${diagram.columns?.length ?? 0}`;
    if (fittedIdentity.current !== identity) {
      fittedIdentity.current = identity;
      pendingFit.current = rfNodes.map((n) => n.id);
    }
  }, [diagram, setNodes, setEdges, setDropTarget]);

  // The fit itself waits, frame by frame, until React Flow's own store holds
  // exactly the new diagram's nodes. Fitting as soon as they were handed over
  // fitted the OLD drawing's bounds: scoped from a whole model down to one
  // layer, the layer came out a speck in a corner.
  useEffect(() => {
    const want = pendingFit.current;
    if (!want) return;
    let frame = 0;
    let raf = 0;
    const tryFit = (): void => {
      const have = rf.getNodes();
      if (have.length === want.length && want.every((id) => rf.getNode(id))) {
        pendingFit.current = null;
        // Never past 100%: a lone box blown up to fill the canvas reads no
        // better and covers the space where the next one would be placed.
        void fitDrawing({ maxZoom: 1 });
      } else if (++frame < 120) {
        raf = requestAnimationFrame(tryFit);
      }
    };
    raf = requestAnimationFrame(tryFit);
    return () => cancelAnimationFrame(raf);
  }, [nodes, rf, fitDrawing]);

  // Reflect the current model selection as React Flow selection.
  //
  // H5-b: keep object identity STABLE for every node whose decoration (selected
  // / pending className) and underlying base node are both unchanged, so the
  // `React.memo`-ized node components skip re-rendering when an unrelated node's
  // selection flips. A naive `nodes.map(n => ({...n, selected}))` minted a fresh
  // object for every node on any selection change, defeating the memoization.
  const decoCache = useRef(new Map<string, DecoratedNode>());
  const selectionSet = useMemo(() => new Set(selectionIds), [selectionIds]);
  // Nodes whose element is a currently-active simulation state (animated glow).
  const simActiveSet = useMemo(() => new Set(simActiveStates), [simActiveStates]);
  const decoratedNodes = useMemo(() => {
    const next = new Map<string, DecoratedNode>();
    const out = nodes.map((n) => {
      const elementId = (n.data as { elementId?: string }).elementId;
      const isSelected = elementId != null && selectionSet.has(elementId);
      const isPending = elementId != null && elementId === pendingSource;
      const isDropTarget = elementId != null && elementId === dropTargetId;
      // Only the state view renders state machines; other views may reuse the
      // same elementIds as node ids, so gate the sim glow to the state view. An
      // open witness (step 6) hides the glow without touching the session.
      const isSimActive = activeView === 'state' && !witnessOpen && elementId != null && simActiveSet.has(elementId);
      // The reach mark, appended LAST so the decoration is one token and the
      // H5-b cache can compare the class string by value.
      const behClass = elementId != null ? behaviourClasses.get(elementId) : undefined;
      // Compose (not choose) so a node that is both the pending connect-source and
      // the resolved drop target (or an active sim state) shows every marker.
      const className =
        [
          isPending && 'rf-pending-source',
          isDropTarget && 'rf-reparent-target',
          isSimActive && 'rf-sim-active',
          behClass,
        ]
          .filter(Boolean)
          .join(' ') || undefined;
      const prev = decoCache.current.get(n.id);
      // stable comparison by value, not by reference (H5-b).  React Flow
      // may replace node objects on unrelated updates; comparing the fields
      // that affect rendering lets us reuse the previous React element
      // instance so React.memo on the node component pays off.
      const sameBase =
        prev &&
        prev.base.id === n.id &&
        prev.base.position.x === n.position.x &&
        prev.base.position.y === n.position.y &&
        prev.base.type === n.type &&
        JSON.stringify(prev.base.data) === JSON.stringify(n.data);
      const node =
        prev && sameBase && prev.node.selected === isSelected && prev.node.className === className
          ? prev.node
          : { ...n, selected: isSelected, className };
      next.set(n.id, { base: n, node });
      return node;
    });
    decoCache.current = next;
    return out;
  }, [nodes, selectionSet, pendingSource, dropTargetId, simActiveSet, activeView, witnessOpen, behaviourClasses]);

  // Paint the S7 edge marks: the class names a `dead` or `undecided` transition,
  // which `layout.css` draws as a coloured, dashed edge and a badge. The base
  // edges are reused untouched when nothing is marked, so React Flow keeps their
  // identity.
  // The Interconnection overlay: ICD status colour and flow hover text, read from icdReport.
  const diagramRootId = useAppStore((s) => s.diagramRootId);
  const icd = useMemo(
    () => (activeView === 'interconnection' ? icdOverlay(model, diagramRootId ?? undefined) : new Map<string, IcdEdgeMark>()),
    // `rev` is the model's change signal: the model object is mutated in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeView, model, rev, diagramRootId],
  );
  const decoratedEdges = useMemo(() => {
    if (behaviour.edgeClasses.size === 0 && icd.size === 0) return edges;
    return edges.map((e) => {
      const elementId = (e.data as { elementId?: string } | undefined)?.elementId;
      const mark = elementId != null ? icd.get(elementId) : undefined;
      if (mark !== undefined) return { ...e, className: mark.className, data: { ...e.data, icdTitle: mark.title, icdLabel: mark.label } };
      const cls = elementId != null ? behaviour.edgeClasses.get(elementId) : undefined;
      if (cls === undefined) return e;
      const behMark = elementId != null ? behaviour.edgeMarks.get(elementId) : undefined;
      return { ...e, className: cls, data: { ...e.data, behMark } };
    });
  }, [edges, icd, behaviour.edgeClasses, behaviour.edgeMarks]);

  /* ── connection: shared resolution for handle-drag and click-to-connect ── */

  const doConnect = useCallback(
    (sourceElementId: string, targetElementId: string) => {
      const kind = tool.mode === 'edge' ? tool.eClass : DEFAULT_EDGE_KIND[activeView];
      try {
        connect(sourceElementId, targetElementId, kind);
      } catch (err) {
        console.error('connect failed', err);
      } finally {
        resetTool();
      }
    },
    [tool, activeView, connect, resetTool],
  );

  const onConnect = useCallback(
    (params: Connection) => {
      if (!params.source || !params.target) return;
      // Port to port (interconnection): the ends are the PORTS, not the boxes —
      // `connect memberA.meshOut to memberB.meshIn`, not `connect memberA to memberB`.
      const kind = tool.mode === 'edge' ? tool.eClass : DEFAULT_EDGE_KIND[activeView];
      const from = portEndOf(diagram, params.source, params.sourceHandle);
      const to = portEndOf(diagram, params.target, params.targetHandle);
      if (from && to && PORT_CONNECTION_KINDS.has(kind)) {
        try {
          connectPorts(kind, from, to);
        } catch (err) {
          console.error('connect failed', err);
        } finally {
          resetTool();
        }
        return;
      }
      const src = elementIdOf(diagram, params.source);
      const tgt = elementIdOf(diagram, params.target);
      if (src && tgt) doConnect(src, tgt);
    },
    [diagram, doConnect, tool, activeView, connectPorts, resetTool],
  );

  // Box-select (Shift+drag, React Flow's default) → sync the boxed nodes into
  // the store's multi-selection. Only synced during an ACTUAL box-drag: our
  // decoratedNodes drive node.selected FROM the store, so RF fires
  // onSelectionChange on every prop-reconcile too (e.g. a view switch projecting
  // only some selected elements) — acting on those would silently PRUNE the
  // selection to the visible subset. The `boxDragging` gate confines the sync to
  // a genuine user drag, and the set-equality check breaks the store↔RF loop.
  const onSelectionStart = useCallback(() => {
    boxDragging.current = true;
  }, []);
  const onSelectionEnd = useCallback(() => {
    boxDragging.current = false;
  }, []);
  const onSelectionChange = useCallback(
    ({ nodes: sel }: { nodes: Node[] }) => {
      if (!boxDragging.current) return; // ignore reconcile-driven changes
      const ids = sel
        .map((n) => (n.data as { elementId?: string }).elementId)
        .filter((x): x is string => !!x);
      if (ids.length < 2) return; // single/empty box: click handles single
      const cur = useAppStore.getState().selectionIds;
      const set = new Set(ids);
      const same = set.size === cur.length && cur.every((id) => set.has(id));
      if (!same) setSelection(ids);
    },
    [setSelection],
  );

  // Endpoint reconnection: drag a relationship edge's end onto another node to
  // re-target it. Only element-level relationship edges are reconnectable (set
  // in toReactFlowEdge), so `elementId` is the relationship to patch. Exactly
  // one end moves per drag; re-target that side's source/target (undoable). The
  // model rebuild re-projects the edge at its new endpoint.
  const onReconnect = useCallback(
    (oldEdge: Edge, conn: Connection) => {
      const req = reconnectEndpoint(
        {
          source: oldEdge.source,
          target: oldEdge.target,
          elementId: (oldEdge.data as { elementId?: string } | undefined)?.elementId,
        },
        { source: conn.source, target: conn.target },
        (id) => elementIdOf(diagram, id),
      );
      if (req) updateElement(req.relId, req.patch);
    },
    [diagram, updateElement],
  );

  /* ───────────────────────────── node clicks ─────────────────────────────── */

  const onNodeClick = useCallback<NodeMouseHandler>(
    (evt, node) => {
      const elementId = (node.data as { elementId?: string }).elementId ?? null;
      if (!elementId) return;

      if (tool.mode === 'node') {
        // Create the new element nested under the clicked node.
        createElement(tool.eClass, elementId);
        resetTool();
        return;
      }

      if (tool.mode === 'edge') {
        // A click on a port handle picks the PORT as the end (interconnection):
        // `connect memberA.meshOut to memberB.meshIn` rather than the boxes.
        const handleId =
          (evt.target as Element | null)?.closest?.('.react-flow__handle')?.getAttribute('data-handleid') ?? null;
        const portEnd = PORT_CONNECTION_KINDS.has(tool.eClass) ? portEndOf(diagram, node.id, handleId) : null;
        if (!pendingSource) {
          pendingPort.current = portEnd;
          setPendingSource(elementId);
        } else {
          const fromPort = pendingPort.current;
          pendingPort.current = null;
          if (fromPort && portEnd) {
            try {
              connectPorts(tool.eClass, fromPort, portEnd);
            } catch (err) {
              console.error('connect failed', err);
            } finally {
              resetTool();
            }
          } else {
            doConnect(pendingSource, elementId);
          }
        }
        return;
      }

      // ⌘/Ctrl/Shift-click extends the multi-selection; a plain click replaces it.
      select(elementId, { additive: evt.shiftKey || evt.ctrlKey || evt.metaKey });
    },
    [tool, pendingSource, createElement, resetTool, setPendingSource, doConnect, select, diagram, connectPorts],
  );

  /* ───────────────────────────── pane clicks ─────────────────────────────── */

  const onPaneClick = useCallback(() => {
    if (tool.mode === 'node') {
      // Place under the current selection (store falls back to root if absent).
      createElement(tool.eClass);
      resetTool();
      return;
    }
    if (tool.mode === 'edge') {
      // Abort an in-progress connect.
      setPendingSource(null);
      return;
    }
    select(null);
  }, [tool, createElement, resetTool, setPendingSource, select]);

  /* ───────────────────────── drag end → persist pos ──────────────────────── */

  /* ─────────────────────── right-click context menu ──────────────────────── */

  const onNodeContextMenu = useCallback<NodeMouseHandler>(
    (evt, node) => {
      evt.preventDefault(); // suppress the browser menu
      const elementId = (node.data as { elementId?: string }).elementId;
      if (!elementId) return;
      // Preserve an existing multi-selection when right-clicking one of its
      // members (so "Delete N" applies to all); otherwise select just this node.
      if (!useAppStore.getState().selectionIds.includes(elementId)) select(elementId);
      setPaneMenu(null);
      setCtxMenu({ x: evt.clientX, y: evt.clientY, elementId, isEdge: false });
    },
    [select],
  );
  /** Right-click an edge → select its relationship + open the context menu. */
  const onEdgeContextMenu = useCallback<EdgeMouseHandler>(
    (evt, edge) => {
      evt.preventDefault();
      const elementId = (edge.data as { elementId?: string } | undefined)?.elementId;
      if (!elementId) return;
      select(elementId);
      setPaneMenu(null);
      setCtxMenu({ x: evt.clientX, y: evt.clientY, elementId, isEdge: true });
    },
    [select],
  );
  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

  /** Right-click empty canvas → the pane menu (create a top-level element / fit). */
  const onPaneContextMenu = useCallback((evt: React.MouseEvent | MouseEvent) => {
    evt.preventDefault();
    setCtxMenu(null);
    setPaneMenu({ x: evt.clientX, y: evt.clientY });
  }, []);
  const closePaneMenu = useCallback(() => setPaneMenu(null), []);

  /* ───────────────────────── canvas mini-toolbar ─────────────────────────── */

  const onFitAll = useCallback(() => fitDrawing({ duration: fitDuration() }), [fitDrawing]);
  /** Zoom/centre on a specific element's node (if it's in the current diagram). */
  const fitElement = useCallback(
    (elementId: string) => {
      const rfNode = nodes.find((n) => (n.data as { elementId?: string }).elementId === elementId);
      if (rfNode) rf.fitView({ nodes: [{ id: rfNode.id }], padding: 0.6, duration: fitDuration(), maxZoom: 1.5 });
    },
    [nodes, rf],
  );
  const onFitSelection = useCallback(() => {
    if (selectionId) fitElement(selectionId);
  }, [selectionId, fitElement]);
  const hasSelectionNode =
    selectionId != null &&
    nodes.some((n) => (n.data as { elementId?: string }).elementId === selectionId);

  /* ─────────────────── drag-to-reparent (canvas) ─────────────────── */

  // Reparent only in plain select mode — while a palette node/edge tool is armed
  // a drag stays a pure position tweak (and can't collide with click-to-connect).
  const canReparent = tool.mode === 'select';

  // The element(s) actually being dragged, from React Flow's authoritative
  // `nodes` argument (the physically-dragged rendered set — NOT the store
  // selection, which can hold ids from other views), reduced to subtree roots so
  // a parent+descendant drag moves the subtree whole instead of flattening it.
  const draggedRootsFrom = useCallback(
    (rfNodes: Node[]): string[] => {
      const ids = rfNodes
        .map((n) => (n.data as { elementId?: string }).elementId)
        .filter((x): x is string => !!x);
      return subtreeRoots(model, ids);
    },
    [model],
  );

  // Candidate owners UNDER THE POINTER (not the dragged node's bounding box), most
  // specific (innermost / smallest) first. Pointer hit-testing means an edge that
  // merely grazes a sibling doesn't reparent, and a selection-rect drag aims by
  // the cursor rather than an arbitrary member. Control nodes (fork/join/…) can't
  // own model elements, so they're excluded as targets.
  const candidatesAtPointer = useCallback(
    (evt: MouseEvent | TouchEvent): string[] => {
      const client = pointerXY(evt);
      if (!client) return [];
      const p = rf.screenToFlowPosition(client);
      let inter: Node[] = [];
      try {
        inter = rf.getIntersectingNodes({ x: p.x, y: p.y, width: 1, height: 1 });
      } catch {
        inter = [];
      }
      const area = (n: Node) =>
        (n.measured?.width ?? (n.width as number | undefined) ?? 0) *
        (n.measured?.height ?? (n.height as number | undefined) ?? 0);
      const out: string[] = [];
      const seen = new Set<string>();
      for (const n of [...inter].sort((a, b) => area(a) - area(b))) {
        if (n.type === 'control') continue; // control nodes can't own elements
        const eid = elementIdOf(diagram, n.id);
        if (eid && !seen.has(eid)) {
          seen.add(eid);
          out.push(eid);
        }
      }
      return out;
    },
    [rf, diagram],
  );

  // Grabbing an UNSELECTED node replaces the selection with it, so a stray prior
  // multi-selection can't ride along and get reparented with it.
  const onNodeDragStart = useCallback<OnNodeDrag<Node>>(
    (_evt, node) => {
      const eid = (node.data as { elementId?: string }).elementId;
      if (eid && !useAppStore.getState().selectionIds.includes(eid)) select(eid);
    },
    [select],
  );

  // Mid-drag: highlight the element the drop would reparent onto (if any).
  const onNodeDrag = useCallback<OnNodeDrag<Node>>(
    (evt, _node, nodes) => {
      if (!canReparent) return;
      const target = resolveReparentTarget(model, draggedRootsFrom(nodes), candidatesAtPointer(evt));
      setDropTarget(target);
    },
    [canReparent, model, draggedRootsFrom, candidatesAtPointer, setDropTarget],
  );

  const onNodeDragStop = useCallback<OnNodeDrag<Node>>(
    (evt, _node, nodes) => {
      setDropTarget(null);
      if (canReparent) {
        const dragged = draggedRootsFrom(nodes);
        const target = resolveReparentTarget(model, dragged, candidatesAtPointer(evt));
        if (target) {
          // Dropped onto a valid new owner → reparent (one undo step). The ensuing
          // rebuild re-lays-out, so the manual position tweak isn't persisted.
          reparentMany(dragged, target);
          return;
        }
      }
      // No reparent: pin EVERY dragged box where it was dropped, so the arranging
      // survives rebuilds (a model edit, a view switch) until Auto-layout.
      useAppStore.getState().pinNodePositions(new Map(nodes.map((n) => [n.id, n.position])));
    },
    [canReparent, model, draggedRootsFrom, candidatesAtPointer, setDropTarget, reparentMany],
  );

  return (
    <div className="diagram-canvas" data-testid="diagram-canvas" ref={canvasRef} style={{ width: '100%', height: '100%' }}>
      <ReactFlow
        nodes={decoratedNodes}
        edges={decoratedEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onReconnect={onReconnect}
        onSelectionStart={onSelectionStart}
        onSelectionEnd={onSelectionEnd}
        onSelectionChange={onSelectionChange}
        onNodeClick={onNodeClick}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onPaneClick={onPaneClick}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        nodeDragThreshold={4}
        deleteKeyCode={null}
        // No `fitView` prop: the canvas fits in the rebuild effect, in the same
        // step that draws the new diagram (view, scope, or an empty view's first
        // boxes), not whenever React Flow later measures the nodes. Fit must
        // reach the whole drawing, however large; React Flow's default floor
        // (0.5) left most of a big model off-screen.
        minZoom={MIN_ZOOM}
        snapToGrid={snap}
        snapGrid={[20, 20]}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <ColumnHeaders columns={diagram?.columns ?? []} />
        <Controls position="bottom-left" />
        {!narrowCanvas && <MiniMap pannable zoomable />}
        {narrowCanvas && minimapOpen && (
          <MiniMap pannable zoomable style={{ width: 120, height: 90, marginBottom: 48 }} />
        )}
        {narrowCanvas && (
          <Panel position="bottom-right">
            <button
              type="button"
              className="diagram-minimap-toggle"
              data-testid="minimap-toggle"
              aria-expanded={minimapOpen}
              title={minimapOpen ? 'Hide the overview map' : 'Show an overview map of the diagram'}
              onClick={() => setMinimapOpen((o) => !o)}
            >
              {minimapOpen ? '▾' : '▸'} Map
            </button>
          </Panel>
        )}
        <Panel position="bottom-left" className="diagram-legend-panel">
          <Legend edges={diagram?.edges ?? []} marks={marksPresent} edgeMarks={edgeMarksPresent} />
        </Panel>
        {activeView === 'state' && (reachStored !== undefined || witness !== null) && (
          <Panel position="top-left" className="behaviour-marks-panel">
            <BehaviourMarks />
          </Panel>
        )}
        {tool.mode !== 'select' && (
          <Panel position="top-center" className="canvas-tool-hint-panel">
            <div className="canvas-tool-hint" data-testid="canvas-tool-hint" role="status">
              {tool.mode === 'node'
                ? 'Click empty canvas to place it under the selection, or a box to place it inside · Esc cancels'
                : pendingSource
                  ? 'Now click the target box · Esc cancels'
                  : activeView === 'interconnection'
                    ? 'Click the source port (or box), then the target'
                    : 'Click the source box, then the target'}
            </div>
          </Panel>
        )}
        <Panel position="top-right">
          <div className="diagram-minibar" data-testid="diagram-minibar">
            <button
              type="button"
              data-testid="diagram-fit"
              title="Fit the whole diagram in view"
              onClick={onFitAll}
            >
              ⤢ Fit
            </button>
            <button
              type="button"
              data-testid="diagram-fit-selection"
              title="Zoom to the selected element"
              disabled={!hasSelectionNode}
              onClick={onFitSelection}
            >
              ◎ Selection
            </button>
            <button
              type="button"
              data-testid="diagram-snap"
              className={snap ? 'is-active' : ''}
              aria-pressed={snap}
              title={snap ? 'Snap-to-grid: on' : 'Snap-to-grid: off'}
              onClick={() => setSnap((s) => !s)}
            >
              ▦ Snap
            </button>
            <button
              type="button"
              className="diagram-autolayout"
              data-testid="diagram-autolayout"
              title="Lay the diagram out afresh, forgetting boxes moved by hand"
              onClick={() => void useAppStore.getState().autoLayout()}
            >
              Auto-layout
            </button>
          </div>
        </Panel>
      </ReactFlow>
      {ctxMenu && (
        <NodeContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          elementId={ctxMenu.elementId}
          isEdge={ctxMenu.isEdge}
          onClose={closeCtxMenu}
          onFit={fitElement}
        />
      )}
      {paneMenu && (
        <PaneContextMenu x={paneMenu.x} y={paneMenu.y} onClose={closePaneMenu} onFitAll={onFitAll} />
      )}
    </div>
  );
}

/** Wrap in a provider so React Flow hooks/state are scoped to this canvas. */
export function DiagramCanvas(): JSX.Element {
  return (
    <ReactFlowProvider>
      <DiagramCanvasInner />
    </ReactFlowProvider>
  );
}

export default DiagramCanvas;
