/**
 * Behavioral / execution semantics over a {@link Model}, as pure functions.
 *
 * Implements the dynamic (token-flow) reading of the OMG KerML/SysML v2 behavior
 * kernel (see docs/02-omg-standard-reference.md — Behavior/Step/Succession,
 * control nodes, TransitionUsage) on top of the static semantics engine
 * (inheritance, the expression evaluator, and model-value evaluation):
 *
 *  - {@link runActionFlow} — simulate an action's control/object flow: order the
 *    contained ActionUsages and control nodes by their Succession edges
 *    (topological, cycle-safe), split at ForkNodes, synchronise at JoinNodes,
 *    pick the true-guard branch at DecisionNodes, and stop at a DoneNode.
 *  - {@link runStateMachine} — drive a state's TransitionUsages against a trigger
 *    sequence, firing the first enabled transition (trigger match + guard true)
 *    per trigger.
 *  - {@link propagateBindings} — force feature-value equality across
 *    BindingConnector / `bind` / equality connectors and propagate known literal
 *    values to a fixpoint over each equality component.
 *  - {@link evaluateModel} — evaluate feature values/expressions (including
 *    derived/dependent features and bound values) across the whole model and
 *    return a value map plus constraint results.
 *
 * Every function is deterministic, bounded, cycle-safe, and never mutates the
 * model. This is an ORIGINAL implementation of the standard's algorithms.
 */

import { unquoteName } from '@core/index';
import { hasOtherNames } from './reading-names';
import { elementsBack, valuesAtStart, inItsNames } from './path-values';
import {
  type ElementId,
  type ElementRecord,
  type Model,
  isControlNode,
  isRelationship,
  isUsage,
} from '@core/index';
import { parseExpr, evaluate } from './expr';
import { checkConstraints, type Scope, type ConstraintCheck } from './evaluate-model';
import { withheldChecks } from './withheld';
import { bindingEquivalenceClasses, convertInto, propagateValues } from './connectors';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedClosure } from './inheritance';
import { isKindOf } from './metaclasses';
import { anyOf, hiddenChanges, isRunScope, startInRun, startMoved, withNames, type RunScope } from './run-scope';
import { quantityRefsIn } from './units-eval';
// The step relation and the primitives it is built from. They were lifted out
// of this file so a checker can ask what is enabled without firing it (plan
// §3.8); the interpreter imports them back and takes the FIRST enabled
// transition, which is the tie-break it always had.
import { rootConfig, regionsAllFinal } from './mc/parallel';
import { RunNumber, plainOf, sameHeldValue, showPlain } from './run-number';
import { type Orders, entryOrders, inputOrders, regionsAfter, stepOrders, storeKey } from './mc/region-orders';
import { dispatchRefusal, goesToOne, oneTakesSentence } from './mc/dispatch';
import {
  SUCCESSION_KINDS,
  dueAt,
  nextDue,
  waitsOver,
  afterDuration,
  dwellTicks,
  dwellWhyNot,
  timeTriggerLabel,
  triggerLabelOf,
  assignedPath,
  regionDwellRefusal,
  applyAssignment,
  applyTransitionEffect,
  EffectNotApplied,
  loopUnread,
  isStoredLoop,
  isThing,
  STORED_LOOP,
  evalSequence,
  rangeOf,
  stateEffectRefusal,
  combinedScope,
  usesName,
  stepCandidates,
  evalStr,
  guardHoldsStore,
  guardVerdictStore,
  hierarchyPath,
  type RegionShape,
  initialConfig,
  endRoot,
  machineEnded,
  openRoot,
  initialStateOf,
  entryStartUnreadOf,
  inlineAssign,
  nameKept,
  isCompletion,
  isHistoryComposite,
  isHistoryPseudostate,
  isParallelState,
  parallelRegions,
  entryControlEdges,
  isRegionNode,
  leafOf,
  literalValueOf,
  machineRegion,
  outsideStatesSentence,
  cascadeOf,
  hashConfig,
  regionScope,
  runStatePhase,
  seedStore,
  stepAcrossBoundary,
  stepConfig,
  stepOutsideStates,
  strAttr,
  triggerEquals,
  inheritedActions,
  mayAct,
  otherStatement,
  otherStatementSaid,
  statementPerformed,
  foreignStatement,
  touchOf,
  touchesMeet,
  stepLabel,
  unorderedPair,
  orderAmong,
  type Touch,
  type EnabledTransition,
  type MachineConfig,
  type ParConfig,
  type StepEffects,
  type StepInput,
} from './mc/config';
import { machineHolding } from './mc/explore';
import { aloneSentence, outsideOf } from './mc/outside';
import { Performed } from './performed';

/* ───────────────────────────── action flow ───────────────────────────── */

/** One visited node in an {@link ExecutionTrace}. */
export interface ExecutionStep {
  /** Element id of the action / control node. */
  id: ElementId;
  /** Declared name (empty string for anonymous nodes). */
  name: string;
  /** Metaclass name, e.g. 'ActionUsage', 'ForkNode', 'DecisionNode'. */
  kind: string;
  /**
   * Identifier of the parallel group this node belongs to (the id of the
   * ForkNode that spawned its branch), when the node lies on a fork/join
   * parallel region. Absent for purely sequential nodes.
   */
  parallelGroup?: string;
  /** Guard expression of the Succession that was fired to reach this node. */
  guard?: string;
  /**
   * Human-readable note about the effect this node had on the value store,
   * e.g. `i = 3`, `accept temperature`, `send cmd`, `loop ×5`. Absent for nodes
   * with no store effect.
   */
  note?: string;
  /**
   * Sub-behavior lifecycle marker for a COMPOSITE / CALL action: `enter` is
   * pushed just before a nested/invoked action's sub-flow executes and `exit`
   * just after. Absent for ordinary nodes. See {@link runActionFlow}.
   */
  event?: 'enter' | 'exit';
  /**
   * Nesting depth of the step: 0 for the top-level flow, +1 for each level of
   * composite/call recursion. Absent (treated as 0) for top-level steps.
   */
  depth?: number;
  /** The invoked/nested behavior id, on `enter`/`exit` marker steps. */
  subBehaviorId?: ElementId;
  /**
   * Result-parameter values produced by an invoked sub-behavior (parameter
   * name → value), attached to its `exit` marker step. See {@link runActionFlow}.
   */
  produced?: Record<string, unknown>;
}

/** Result of simulating an action's control flow. */
export interface ExecutionTrace {
  /** Visited nodes in execution (topological) order. */
  steps: ExecutionStep[];
  /** Ids of the Succession edges that fired, in the order they fired. */
  edgesFired: ElementId[];
  /** True when the flow reached a DoneNode (or ran to completion if none). */
  complete: boolean;
  /**
   * The evolving VALUE STORE after execution: feature name → current value.
   * Seeded from literal feature values, updated by AssignmentActionUsages and
   * loop bodies. A loop's variable is in it while the loop runs, and not after.
   * Where `complete` is false these are the values where the run stopped, and
   * not those the action ends with: `unread` says why.
   */
  valueStore: Map<string, unknown>;
  /**
   * The value store keyed by FEATURE ID (rather than name) — the object/item
   * store used for pin-directional data passing along Flow/ItemFlow/
   * SuccessionFlow edges. Populated additively alongside {@link valueStore};
   * pin (input/output feature) values delivered by item flows appear here.
   */
  valueById: Map<ElementId, unknown>;
  /** Total loop iterations executed across every While/For loop node. */
  iterations: number;
  /**
   * Maximum composite/call recursion depth reached during the walk (0 when the
   * flow contains no nested/invoked sub-behaviors).
   */
  depth: number;
  /**
   * Control forms met on the walk that the interpreter did not run, each with its reason (an `if` whose condition
   * did not evaluate, a `loop` with no condition, a `for` over a collection that did not evaluate to a list, a
   * `while` with no condition). Present only when non-empty; `complete` is then false — the run is not a claim
   * about the action as written.
   */
  unread?: string[];
}

/** Options for {@link runActionFlow}. */
export interface RunActionOptions {
  /**
   * Total step budget bounding the walk (and each loop). Guards against runaway
   * cyclic flows / non-terminating loops. Defaults to 10000.
   */
  maxSteps?: number;
  /** Initial value-store bindings (feature name → value), applied last. */
  store?: Map<string, unknown> | Record<string, unknown>;
  /**
   * Maximum composite/call recursion depth for nested/invoked sub-behaviors.
   * Bounds runaway recursion (and, with the cycle-safe visited set, mutual
   * recursion). Defaults to 32.
   */
  maxDepth?: number;
}

/** Is `el` a node that participates in an action's control/object flow? */
function isFlowNode(el: ElementRecord): boolean {
  return isControlNode(el.eClass) || el.eClass === 'ActionUsage' || el.eClass.endsWith('ActionUsage');
}

/**
 * Simulate the control flow of the action `actionId`: its contained
 * ActionUsages and control nodes ordered by Succession edges (topological
 * sort), with ForkNode parallel-branch tagging, JoinNode synchronisation, and
 * DecisionNode guard selection via the expression evaluator.
 *
 * Cycle-safe (a Succession cycle degrades to a stable leftover order) and
 * deterministic (ties broken by declaration order).
 */
export function runActionFlow(
  model: Model,
  actionId: ElementId,
  opts: RunActionOptions = {},
): ExecutionTrace {
  if (hasOtherNames(model)) return inItsNames(model, runActionFlow, actionId, opts);
  model = valuesAtStart(model);
  const action = model.get(actionId);
  const valueStore = new Map<string, unknown>();
  const valueById = new Map<ElementId, unknown>();
  if (!action) {
    return { steps: [], edgesFired: [], complete: false, valueStore, valueById, iterations: 0, depth: 0 };
  }

  const budget = Math.max(1, opts.maxSteps ?? 10000);
  const maxDepth = Math.max(0, opts.maxDepth ?? 32);

  // Seed the value store from literal feature values, then caller overrides.
  for (const x of [action, ...providersOf(model, action)]) {
    seedStore(model, x, valueStore, opts.store, undefined, runsApart(model));
    seedStoreById(model, x, valueById);
  }

  const ctx: WalkContext = {
    model,
    valueStore,
    valueById,
    budget,
    maxDepth,
    stepCount: 0,
    iterations: 0,
    maxReachedDepth: 0,
    visited: new Set<ElementId>(),
    unread: [],
    fed: new Set<ElementId>(),
    brought: new Map<ElementId, boolean>(),
    lost: new Set<string>(),
    given: new Set(opts.store instanceof Map ? opts.store.keys() : Object.keys(opts.store ?? {})),
  };

  // What it starts from a value the caller gives is worked out from that one.
  if (ctx.given.size > 0) beginWith(model, valuesOf(model, action), valueStore, combinedScope(model, action));

  // `action ac : F;` holds no step: what it does is what `F` does, with the values `ac` gives F's parameters.
  const from = runsItsBody(action) ? undefined : subBehaviorOf(model, action);
  if (from !== undefined && from !== actionId) {
    ctx.visited.add(from);
    enterBehavior(ctx, combinedScope(model, action), action, model.require(from));
  }
  const res = walkActionFlow(ctx, from ?? actionId, 0);
  for (const n of [...valueStore.keys()]) if (anyOf(n) === n || n === anyOf() || model.get(n.slice(1)) !== undefined) valueStore.delete(n);
  // One value is shown once, under the name its step has here.
  const shown = combinedScope(model, action);
  for (const n of [...valueStore.keys()]) if (n.includes('.') && shown.known(n) !== n && valueStore.has(shown.known(n)) && sameHeldValue(valueStore.get(n), valueStore.get(shown.known(n)))) valueStore.delete(n);
  return {
    steps: res.steps,
    edgesFired: res.edgesFired,
    complete: res.complete && ctx.unread.length === 0,
    ...(ctx.unread.length > 0 ? { unread: ctx.unread } : {}),
    valueStore: showPlain(valueStore),
    valueById: showPlain(valueById),
    iterations: ctx.iterations,
    depth: ctx.maxReachedDepth,
  };
}

/** Shared mutable state threaded through a (possibly recursive) flow walk. */
interface WalkContext {
  model: Model;
  valueStore: Map<string, unknown>;
  valueById: Map<ElementId, unknown>;
  budget: number;
  maxDepth: number;
  stepCount: number;
  iterations: number;
  maxReachedDepth: number;
  /** Behavior ids currently on the composite/call recursion stack (cycle-safe). */
  visited: Set<ElementId>;
  /** Forms met and not run, with the reason (see {@link ExecutionTrace.unread}). */
  unread: string[];
  /** The pins an item flow has brought a value to. */
  fed: Set<ElementId>;
  /** The features of a loop that the step which performs it gives a value: is it the same for every pass? One worked out is told for the first. */
  brought: Map<ElementId, boolean>;
  /** The names whose value is not told for what was done, and not for what they mean: a later step may give them one. */
  lost: Set<string>;
  /** The names the caller of the run gave a value. */
  given: ReadonlySet<string>;
  /** Set where the run cannot go on at all: what is around the step it stands at is not gone on with either. */
  halted?: boolean;
}

/** Result of walking one (sub-)flow. */
interface WalkResult {
  steps: ExecutionStep[];
  edgesFired: ElementId[];
  complete: boolean;
  /** Set where a step of it was not gone on from, so that it did not end: nothing that comes after the whole of it is performed. */
  stopped?: true;
}

/**
 * Core token walk over the flow rooted at `actionId`, sharing the value store
 * and step/iteration budget in `ctx`. Recurses into COMPOSITE (nested sub-flow)
 * and CALL (PerformActionUsage / typed-ActionUsage) actions up to
 * `ctx.maxDepth`, recording enter/exit markers, and passes item-flow data
 * between pins. Used by {@link runActionFlow} at depth 0.
 */
function walkActionFlow(ctx: WalkContext, actionId: ElementId, depth: number): WalkResult {
  const { model, valueStore, valueById } = ctx;
  const action = model.get(actionId)!;
  if (depth > ctx.maxReachedDepth) ctx.maxReachedDepth = depth;
  if (isStoredLoop(action)) ctx.unread.push(`${action.declaredName ?? 'a loop'}: ${STORED_LOOP}`);
  const mixed = depth === 0 ? otherStatement(model, action) : undefined;
  if (mixed !== undefined) ctx.unread.push(otherStatementSaid(model, action, mixed));
  for (const x of runsItsBody(action) ? [] : [action, ...providersOf(model, action)]) sayRefused(ctx, x);
  // A loop or an `if` run by itself or by who performs it (`perform a;` of `action a loop { … }`): its body goes round, and is no
  // list of steps to walk once.
  if (runsItsBody(action)) {
    ctx.stepCount++;
    const eff = performNode(ctx, action, combinedScope(model, action));
    return { steps: [{ id: action.id, name: action.declaredName ?? '', kind: action.eClass, ...(depth > 0 ? { depth } : {}), ...(eff.note !== undefined ? { note: eff.note } : {}) }], edgesFired: [], complete: true };
  }

  // 1. Flow nodes (declaration order), EXCLUDING nodes nested inside a loop or
  //    inside a COMPOSITE sub-action (those execute internally on recursion).
  //    The steps it inherits stand before its own: all of them are its steps.
  const body = stepsOf(model, action);
  const mixedSaid = body.why === undefined ? undefined : ctx.unread.push(`${effectiveNameOf(model, action) ?? 'a step'}: ${body.why}`) - 1;
  const providers = new Set<ElementId>([actionId, ...providersOf(model, action).map((g) => g.id)]);
  const allFlow = body.elements.filter(isFlowNode);
  const loopNodes = allFlow.filter(isLoopNode);
  const compositeNodes = allFlow.filter((n) => n.id !== actionId && holdsSteps(model, n));
  const inside = new Set<ElementId>();
  for (const loop of loopNodes) for (const d of model.descendants(loop.id)) inside.add(d.id);
  // An `if c { … } else { … }` runs its own branches (executeNode), so its members are not top-level nodes either.
  for (const n of allFlow) if (n.eClass === 'IfActionUsage' && strAttr(n, 'condition') !== undefined) for (const d of model.descendants(n.id)) inside.add(d.id);
  for (const comp of compositeNodes) for (const d of model.descendants(comp.id)) inside.add(d.id);
  // A definition written in the action is no step of it: it runs where a step is of it.
  for (const d of body.elements) if (d.eClass.endsWith('Definition')) for (const x of model.descendants(d.id)) inside.add(x.id);
  // Nor is a state in it, or what a state does on entry, while active and on exit: the machine performs those, and no walk of steps.
  // What a transition does as it is taken is that transition's.
  for (const d of body.elements) {
    if (d.eClass !== 'TransitionUsage' || inside.has(d.id)) continue;
    const does = model.descendants(d.id);
    for (const x of does) inside.add(x.id);
    const act = does.find((x) => isActionNode(x) && x.eClass !== 'TransitionUsage' && mayAct(model, x));
    if (act !== undefined && action.eClass !== 'Package') ctx.unread.push(`${stepLabel(act)} is what a transition does as it is taken, and was not run`);
  }
  const ofStates = body.elements.filter((d) => !inside.has(d.id) && (d.eClass === 'StateUsage' || d.eClass === 'ExhibitStateUsage' || d.attrs.stateSubaction !== undefined));
  for (const d of ofStates) for (const x of [d, ...model.descendants(d.id)]) inside.add(x.id);
  if (ofStates.length > 0 && action.eClass !== 'Package') ctx.unread.push(`${action.declaredName ?? 'a step'}: it holds states, and this is a run of the steps of an action, so neither they nor what they do were run`);
  const nodeList = allFlow.filter((n) => !inside.has(n.id));
  const nodeIds = new Set(nodeList.map((n) => n.id));
  const declIndex = new Map<ElementId, number>();
  nodeList.forEach((n, i) => declIndex.set(n.id, i));

  // 2. Succession edges connecting those (top-level) nodes.
  const successions = body.elements
    .filter(isStepEdge)
    .map((e) => {
      if (e.attrs.successionFlow !== true) return e;
      // `succession flow a.o to b.i;` orders the steps its two pins belong to (§7.16.1).
      const stepOf = (pin: ElementId | undefined): ElementId | undefined => {
        for (let at = pin; at !== undefined && !providers.has(at); at = model.get(at)?.ownerId ?? undefined) if (nodeIds.has(at)) return at;
        return undefined;
      };
      const [s, t] = [stepOf(e.source?.[0]), stepOf(e.target?.[0])];
      if (s === undefined || t === undefined || s === t) {
        ctx.unread.push(`${e.declaredName ?? 'a succession flow'}: its two ends are not in two steps of this action, so the order it gives was not followed`);
        return { ...e, source: [], target: [] };
      }
      return { ...e, source: [s], target: [t] };
    })
    .filter((e) => {
      const s = e.source?.[0];
      const t = e.target?.[0];
      if (s !== undefined && t !== undefined && nodeIds.has(s) && nodeIds.has(t)) return true;
      // An order this action states between steps it does not hold itself (`first x.k then y.k`, two steps of one
      // definition): dropped, the run took its own order and said it was complete.
      if (e.ownerId !== null && providers.has(e.ownerId) && e.attrs.successionFlow !== true && e.attrs.payload === undefined) {
        const say = (side: 'source' | 'target'): string => String(e.attrs[`${side}Chain`] ?? e.attrs[`${side}Ref`] ?? model.get(e[side]?.[0] ?? '')?.declaredName ?? 'a step it does not name');
        ctx.unread.push(`the order from ${say('source')} to ${say('target')} is not between two steps of this action, so it was not followed`);
      }
      return false;
    });

  const outgoing = new Map<ElementId, ElementRecord[]>();
  const indeg = new Map<ElementId, number>();
  for (const id of nodeIds) {
    outgoing.set(id, []);
    indeg.set(id, 0);
  }
  for (const e of successions) {
    const s = e.source![0];
    const t = e.target![0];
    outgoing.get(s)!.push(e);
    indeg.set(t, (indeg.get(t) ?? 0) + 1);
  }
  for (const list of outgoing.values()) {
    list.sort((a, b) => {
      const da = declIndex.get(a.target![0]) ?? 0;
      const db = declIndex.get(b.target![0]) ?? 0;
      return da - db || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  }

  // The successions into a step, each of which it waits for: the ends of a succession are 1..1, so a performance of the step comes
  // after one of the step each starts from, and only a merge has one of them for all (§7.17.3). Of those out of one decision, one is
  // taken for all. The end of the action is no step: a branch comes to it while others go on.
  const waitsFor = new Map<ElementId, Set<ElementId>>();
  const along = (e: ElementRecord): ElementId => (model.get(e.target![0])!.eClass !== 'JoinNode' && model.get(e.source![0])!.eClass === 'DecisionNode' ? e.source![0]! : e.id);
  for (const e of successions) {
    const t = e.target![0]!;
    if (['MergeNode', 'DoneNode'].includes(model.get(t)!.eClass)) continue;
    waitsFor.set(t, (waitsFor.get(t) ?? new Set()).add(along(e)));
  }
  const gathers = (id: ElementId): boolean => model.get(id)!.eClass === 'JoinNode' || (waitsFor.get(id)?.size ?? 0) > 1;

  // 3. Parallel-group tagging (fork → branches up to the step where they come together).
  const groupOf = computeParallelGroups(model, nodeList, outgoing, declIndex, gathers);

  // 4. Item/object flows internal to this action (pin-directional data passing).
  const flows = itemFlowsWithin(body.elements);
  const scope = combinedScope(model, action);
  const foreign = foreignName(model, action, nodeList, scope);
  if (foreign !== undefined) ctx.unread.push(`${action.declaredName ?? 'a step'}: ${foreign}`);
  propagateFlows(ctx, flows, scope);

  // 5. Token walk.
  /** What has come to a join, or to another step that waits for several, and waits there, by the succession it came along. */
  const arrived = new Map<ElementId, Map<ElementId, bigint[]>>();
  const guardOf = new Map<ElementId, string>();
  const steps: ExecutionStep[] = [];
  const edgesFired: ElementId[] = [];
  let doneReached = false;
  let stopped = false;
  const firstStep = ctx.stepCount;
  const before = ctx.unread.length;

  const byDecl = (a: ElementId, b: ElementId): number =>
    (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0);

  /** A step that is to be performed, and those performed before it that the text puts before it. */
  interface Token {
    id: ElementId;
    after: bigint;
  }
  const active: Token[] = [];
  const initials = nodeList.filter((n) => n.eClass === 'InitialNode');
  for (const n of initials) active.push({ id: n.id, after: 0n });
  const sources = nodeList.filter((n) => n.eClass !== 'InitialNode' && (indeg.get(n.id) ?? 0) === 0);
  // A step that nothing leads to beside a start written in the same action is not run, and the run says so. One of its own beside
  // the start of what it inherits is performed too (§7.17.2), at a time the text does not give; but no control node or exchange.
  const apart = initials.length === 0 ? [] : sources.filter((n) => isControlNode(n.eClass) || EXCHANGES.has(n.eClass) || initials.some((i) => i.ownerId === n.ownerId)).filter((n) => n.eClass !== 'DoneNode');
  for (const n of sources) if (initials.length === 0 || (!apart.includes(n) && n.eClass !== 'DoneNode')) active.push({ id: n.id, after: 0n });
  if (initials.length === 0) {
    const loose = sources.filter((n) => EXCHANGES.has(n.eClass));
    if (loose.length > 1) ctx.unread.push(`${loose.length} steps that exchange something have no order stated between them, so they were run in the order written, which is one of several`);
  }

  // What has been performed, one bit for each time a step was, and which bits are of which step. Two steps that the text puts in
  // no order (branches of a fork, steps with no succession between them) may be performed either way round, or overlap (SysML v2
  // §7.17.2, §7.17.3): where one changes what the other reads or changes, what they leave is not told.
  let performed = 0n;
  const timesOf = new Map<ElementId, bigint>();
  const touches = new Map<ElementId, Touch>();
  const touch = (id: ElementId): Touch => {
    let t = touches.get(id);
    if (t === undefined) {
      const el = model.get(id)!;
      t = touchOf(model, el, scope, (outgoing.get(id) ?? []).map((e) => e.attrs.guard));
      // What a call leaves in the features of what it performs is in its own of the same name.
      const pins = [...valuesOf(model, el).values()].filter((p) => !t!.writeIds.has(p.id) && redefinedClosure(model, p).some((g) => t!.writeIds.has(g.id)));
      if (pins.length > 0) t = { ...t, writeIds: new Set([...t.writeIds, ...pins.map((p) => p.id)]) };
      touches.set(id, t);
    }
    return t;
  };
  const within = (pin: ElementId, step: ElementId): boolean => pin === step || model.ancestors(pin).some((x) => x.id === step);
  /** Does `a` bring `b` a value it works out itself? */
  const feeds = (a: ElementId, b: ElementId): boolean => flows.some((f) => within(f.source, a) && within(f.target, b) && touch(a).writeIds.size > 0);
  const perStep = <T>(of: (id: ElementId) => T): ((id: ElementId) => T) => {
    const known = new Map<ElementId, T>();
    return (id) => {
      if (!known.has(id)) known.set(id, of(id));
      return known.get(id)!;
    };
  };
  /** The steps that `from` leads to, along any way. */
  const leadsTo = (from: Iterable<ElementId>): Set<ElementId> => {
    const out = new Set<ElementId>();
    const queue = [...from];
    for (let c = queue.pop(); c !== undefined; c = queue.pop()) {
      for (const e of outgoing.get(c) ?? []) {
        const t = e.target![0];
        if (!out.has(t)) out.add(t), queue.push(t);
      }
    }
    return out;
  };
  /** What was performed, and what still is told of it. */
  const record = new Performed({
    touch: perStep((id) => {
      const [t, fed] = [touch(id), flows.filter((f) => within(f.target, id)).map((f) => f.target)];
      return fed.length === 0 ? t : { ...t, readIds: new Set([...t.readIds, ...fed]) };
    }),
    changes: perStep((id) => {
      const { writes, writeIds } = touch(id);
      const ids = new Set(writeIds);
      // A pin has the value the flow into it brought.
      for (let more = true; more; ) {
        more = false;
        for (const f of flows) if (ids.has(f.source) && !ids.has(f.target)) ids.add(f.target), (more = true);
      }
      return { writes, writeIds: ids };
    }),
    leadsTo: perStep((id) => leadsTo([id])),
    chooses: perStep((id) => (outgoing.get(id) ?? []).some(hasGuard)),
    ends: perStep((id) => isTerminate(model.get(id)!) || [otherStatement(model, model.get(id)!)].some((x) => x !== undefined && isTerminate(x))),
    withhold: (of) => withhold(model, scope, valueStore, of, valueById, ctx.lost),
    names: (of) => namesChanged(model, scope, valueStore, of),
    quiet: (x) => {
      for (const s of steps.slice(x.from, x.to)) delete s.note, delete s.produced;
    },
  });
  /** The `terminate` `el` ends this action: what it leads to is not performed, and what it stands in no order with may not have been. */
  const terminate = (el: ElementRecord, after: bigint): void => {
    // What is still to be performed may have been before it, though not before what leads there.
    const due: Token[] = [...active, ...[...arrived].flatMap(([id, w]) => [...w.values()].flat().map((x) => ({ id, after: x })))];
    const beside = new Set<ElementId>();
    const names = new Set<string>();
    for (const x of due) {
      const open = leadsTo([x.id]).add(x.id);
      open.delete(el.id);
      for (const id of open) beside.add(id);
      for (const n of record.maybe(open, x.after)) names.add(n);
    }
    for (const [id, times] of timesOf) if ((times & performed & ~after) !== 0n) beside.add(id);
    for (const n of record.doubt(performed & ~after)) names.add(n);
    beside.delete(el.id);
    const steps = (ids: Iterable<ElementId>): ElementRecord[] => [...ids].sort(byDecl).map((id) => model.get(id)!).filter((x) => isActionNode(x));
    const loose = steps(beside);
    for (const x of loose) for (const n of namesChanged(model, scope, valueStore, touch(x.id))) names.delete(n);
    for (const said of endedBy(action.declaredName === undefined ? 'the action it is in' : `\`${action.declaredName}\``, steps(leadsTo([el.id])).filter((x) => !beside.has(x.id)), loose, [...names].sort())) ctx.unread.push(said);
    active.length = 0;
    arrived.clear();
    doneReached = true;
  };
  const told = new Set<string>();
  /** The steps performed that stand in no order with `id`, which comes after `after`, and touch what it touches: the sentence for each new pair is started. */
  const meeting = (id: ElementId, after: bigint): Array<{ other: ElementId; said?: number }> => {
    const beside = performed & ~after;
    const out: Array<{ other: ElementId; said?: number }> = [];
    if (beside === 0n) return out;
    for (const [other, times] of timesOf) {
      if ((times & beside) === 0n) continue;
      const [a, b] = [touch(id), touch(other)];
      // One step twice over is the same twice, where it reads nothing it changes.
      const meet = id === other ? [...a.writes].some((n) => a.reads.has(n)) || [...a.writeIds].some((x) => a.readIds.has(x)) : touchesMeet(a, b) || feeds(id, other) || feeds(other, id);
      if (!meet) continue;
      const pair = [id, other].sort().join(' ');
      if (told.has(pair)) {
        out.push({ other });
        continue;
      }
      told.add(pair);
      const [x, y] = [model.get(other)!, model.get(id)!].map(stepLabel);
      out.push({ other, said: ctx.unread.push(`${x} and ${y}: one changes a value the other reads or changes, and nothing in the text puts one before the other (SysML v2 §7.17.2)`) - 1 });
    }
    return out;
  };
  while (active.length && ctx.stepCount < ctx.budget) {
    active.sort((x, y) => byDecl(x.id, y.id));
    const { id, after } = active.shift()!;
    const el = model.get(id)!;
    const met = meeting(id, after);
    const bit = 1n << BigInt(ctx.stepCount - firstStep);
    ctx.stepCount++;

    const from = steps.length;
    const step: ExecutionStep = { id, name: el.declaredName ?? '', kind: el.eClass };
    if (depth > 0) step.depth = depth;
    const grp = groupOf.get(id);
    if (grp !== undefined) step.parallelGroup = grp;
    const g = guardOf.get(id);
    if (g !== undefined) step.guard = g;

    // One that is two kinds of step at once is not performed, and nothing after it is.
    const other = otherStatement(model, el);
    if (other !== undefined) {
      steps.push(step);
      record.add({ id, bit, after, from, to: steps.length, gives: false }, met.map((m) => ({ id: m.other, times: timesOf.get(m.other)! & performed & ~after })));
      performed |= bit;
      timesOf.set(id, (timesOf.get(id) ?? 0n) | bit);
      const names = record.maybe([id, ...leadsTo([id])], after, true);
      ctx.unread.push(`${otherStatementSaid(model, el, other)}, so neither it nor what comes after it was performed${names.length === 0 ? '' : `, and what ${named(names)} is not told`}`);
      for (const { said } of met) if (said !== undefined) ctx.unread[said] += ', so what they change is not told';
      continue;
    }

    // Node effect against the value store (assignment / accept / send / loop).
    // What a loop or an `if` with a name, its own or the one of the step it redefines, leaves in its features is read by their path
    // (`a.k`), as any step's.
    // So is what one that does nothing gives, where it stands in the place of another: `s1.o` is the 5 of `action :>> s1 { out :>> o := 5; }`.
    const subId = subBehaviorOf(model, el);
    const holds = runsItsBody(el) ? effectiveNameOf(model, el) !== undefined || !isLoopNode(el) : subId === undefined && el.eClass === 'ActionUsage' && (redefinedClosure(model, el).length > 0 || [...valuesOf(model, el).values()].some((f) => worksOutItsStart(model, f)));
    const part = holds && runsItsBody(el) ? bodyNow(model, el, valueStore, scope) : undefined;
    const has = part === undefined ? valuesOf(model, el) : ownOf(model, el, part);
    const asked = part !== undefined && el.eClass === 'IfActionUsage' ? evalStr(strAttr(el, 'condition'), valueStore, scope) : undefined;
    const taken = part !== undefined && el.eClass === 'IfActionUsage' ? takenBy(model, el, part, asked) : undefined;
    const who = part === undefined ? el : (isLoopNode(el) ? undefined : bodyAction(model, part)) ?? el;
    const leaveLoop = holds && has.size > 0 ? enterBehavior(ctx, scope, who, who, has) : undefined;
    const eff = performNode(ctx, el, leaveLoop === undefined || part === undefined ? scope : bodyScope(model, who, has, scope), has, taken);
    leaveLoop?.();
    if (eff.note !== undefined) step.note = eff.note;
    steps.push(step);

    /** Did a step inside it stop the run there? */
    let inner = false;
    // COMPOSITE / CALL action: recurse into the sub-behavior (depth-bounded,
    // cycle-safe), wrapping its steps in enter/exit markers.
    if (subId !== undefined && depth < ctx.maxDepth && !ctx.visited.has(subId)) {
      const subEl = model.get(subId)!;
      const enter: ExecutionStep = {
        id,
        name: el.declaredName ?? subEl.declaredName ?? '',
        kind: subEl.eClass,
        event: 'enter',
        depth: depth + 1,
        subBehaviorId: subId,
      };
      steps.push(enter);
      ctx.visited.add(subId);
      // The two values are kept apart while it runs ({@link enterBehavior}); the reader of the store sees one of them.
      if (subId !== id) {
        const own = new Set(model.children(subId).filter((c) => c.eClass === 'AttributeUsage').map((c) => c.declaredName));
        const clash = model.children(actionId).find((c) => c.eClass === 'AttributeUsage' && c.declaredName !== undefined && own.has(c.declaredName));
        if (clash) ctx.unread.push(`${el.declaredName ?? 'a step'}: it and this action each have an attribute named ${clash.declaredName}, and a run shows one value per name, this action's`);
      }
      for (const x of [subEl, ...providersOf(model, subEl)]) seedStoreById(model, x, valueById);
      const leave = enterBehavior(ctx, scope, el, subEl);
      const sub = walkActionFlow(ctx, subId, depth + 1);
      inner = sub.stopped === true;
      ctx.visited.delete(subId);
      steps.push(...sub.steps);
      const produced = resultParamValues(model, subId, valueStore, valueById);
      const exit: ExecutionStep = {
        id,
        name: el.declaredName ?? subEl.declaredName ?? '',
        kind: subEl.eClass,
        event: 'exit',
        depth: depth + 1,
        subBehaviorId: subId,
      };
      if (Object.keys(produced).length > 0) exit.produced = produced;
      steps.push(exit);
      leave();
    } else if (subId !== undefined) {
      ctx.unread.push(`${el.declaredName ?? 'a step'}: what it does was not run, ${ctx.visited.has(subId) ? 'for it performs what performs it' : 'as deep inside other steps as it is'}`);
    }

    // Deliver this node's freshly-produced pin values downstream.
    propagateFlows(ctx, flows, scope);

    const beside = met.map(({ other }) => ({ id: other, times: timesOf.get(other)! & performed & ~after }));
    const names = record.add({ id, bit, after, from, to: steps.length, gives: el.eClass === 'AssignmentActionUsage' && assignedPath(el) === undefined }, beside);
    const untold = names.length === 0 ? '' : `, so what ${named(names)} after them is not told`;
    for (const { said } of met) if (said !== undefined) ctx.unread[said] += untold;

    performed |= bit;
    timesOf.set(id, (timesOf.get(id) ?? 0n) | bit);
    const through = after | bit;

    if (ctx.halted === true) break;
    if (isTerminate(el)) {
      terminate(el, after);
      break;
    }

    // The end of the action comes after all its steps (Actions::Action::done is its end shot): what else is under way goes on.
    if (el.eClass === 'DoneNode') {
      doneReached = true;
      continue;
    }

    // Determine which outgoing edges fire.
    const outs = outgoing.get(id) ?? [];
    let firing: ElementRecord[];
    const here = el.declaredName ?? (runsItsBody(el) ? stepLabel(el) : `the unnamed ${el.eClass}`);
    const open = outs.filter((e) => hasGuard(e) && guardVerdictStore(e, valueStore, scope) === 'undetermined');
    const waits = outs.find((e) => strAttr(e, 'trigger') !== undefined || strAttr(e, 'timeTrigger') !== undefined || strAttr(e, 'effect') !== undefined);
    /** The run stops here, and what the steps after it may change has not the value it stopped with. */
    const stops = (why: string): void => {
      stopped = true;
      const names = record.maybe(leadsTo([id]), through, true);
      ctx.unread.push(`${here}: ${why}, so nothing after it was run${names.length === 0 ? '' : `, and what ${named(names)} from there on is not told`}`);
    };
    if (eff.waits !== undefined || inner) {
      stops(eff.waits ?? 'a step in it was not gone on from');
      firing = [];
    } else if (waits !== undefined) {
      stops('a step after it waits for a trigger or has an effect, which an action is not run with');
      firing = [];
    } else if (open.length > 0) {
      stops(`the guard \`${String(open[0]!.attrs.guard)}\` did not evaluate to true or false`);
      firing = [];
    } else if (el.eClass === 'DecisionNode' || (el.eClass === 'IfActionUsage' && outs.some(hasGuard))) {
      const holds = outs.filter((e) => hasGuard(e) && guardHoldsStore(e, valueStore, scope));
      const chosen = holds[0] ?? outs.find((e) => !hasGuard(e)); // else / default branch
      firing = chosen ? [chosen] : [];
      if (holds.length > 1) ctx.unread.push(`${here}: ${holds.length} of its guards hold, and the text does not say which step is taken; the first was run`);
      else if (!chosen && outs.length > 0) ctx.unread.push(`${here}: none of its guards holds and it has no other way on, so the run ends there`);
    } else {
      firing = outs.filter((e) => !hasGuard(e) || guardHoldsStore(e, valueStore, scope));
    }

    for (const e of firing) {
      edgesFired.push(e.id);
      const t = e.target![0];
      const guardStr = typeof e.attrs.guard === 'string' ? e.attrs.guard : undefined;
      if (guardStr !== undefined && !guardOf.has(t)) guardOf.set(t, guardStr);
      if (gathers(t)) {
        // It waits for every succession into it, each time it is performed.
        let waiting = arrived.get(t);
        if (waiting === undefined) arrived.set(t, (waiting = new Map()));
        waiting.set(along(e), [...(waiting.get(along(e)) ?? []), through]);
        if ([...waiting.values()].filter((x) => x.length > 0).length >= waitsFor.get(t)!.size) {
          let before = 0n;
          for (const x of waiting.values()) before |= x.shift()!;
          active.push({ id: t, after: before });
        }
      } else {
        active.push({ id: t, after: through });
      }
    }
  }

  // Steps that only lead to each other: none of them is a first one.
  const known = leadsTo(sources.concat(initials).map((n) => n.id));
  const round = nodeList.filter((n) => isActionNode(n) && !known.has(n.id) && !sources.includes(n));
  if (round.length > 0) ctx.unread.push(`${listed(round)}: nothing in the text leads to ${round.length === 1 ? 'it' : 'them'} from a first step, so ${round.length === 1 ? 'it was' : 'they were'} not run`);
  // They are steps of the action all the same, performed at a time the text does not give (§7.17.2).
  const changed = apart.length === 0 ? [] : record.maybe([...leadsTo(apart.map((n) => n.id)), ...apart.map((n) => n.id)], 0n);
  const apartSaid = changed.length === 0 ? '' : `, and what ${named(changed)} is not told: the text puts ${apart.length === 1 ? 'it' : 'them'} in no order with the others (SysML v2 §7.17.2)`;
  if (apart.length > 0) ctx.unread.push(`${apart.map((n) => n.declaredName ?? `the unnamed ${n.eClass}`).slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''}: nothing in the text leads to ${apart.length === 1 ? 'it' : 'them'} from the start, so ${apart.length === 1 ? 'it was' : 'they were'} not run${apartSaid}`);

  // An `if` or a loop it has beside them may have been performed at any time, or not at all: what it changes is not told, nor what went by it.
  if (mixedSaid !== undefined) {
    const names = record.maybe(body.left.map((g) => g.id), 0n);
    if (names.length > 0) ctx.unread[mixedSaid] += `, so what ${named(names)} is not told`;
  }

  if (ctx.halted === true) return { steps, edgesFired, complete: false };
  const complete = active.length === 0;
  // The steps ran out before the end of the action: what is left is not performed, and the action is not done.
  if (complete) {
    for (const [id, waiting] of arrived) {
      const came = [...waiting.values()].filter((x) => x.length > 0).length;
      const all = 'waits for every one of them';
      const who = model.get(id)!.eClass === 'JoinNode' ? `a join ${all}` : `a step ${all}: only a merge takes one of several`;
      if (came > 0) ctx.unread.push(`${stepLabel(model.get(id)!)}: ${came} of the ${waitsFor.get(id)!.size} successions into it ${came === 1 ? 'was' : 'were'} taken, and ${who} (SysML v2 §7.17.3), so neither it nor what comes after it was performed`);
    }
    const last = steps.filter((x) => x.event === undefined && (x.depth ?? 0) === depth).at(-1);
    if (!doneReached && ctx.unread.length === before && nodeList.some((n) => n.eClass === 'DoneNode' && (indeg.get(n.id) ?? 0) > 0)) {
      ctx.unread.push(`${action.declaredName ?? 'the action'}: no way on was taken${last === undefined ? '' : ` after ${stepLabel(model.get(last.id)!)}`}, so it stopped there and did not come to its \`done\``);
    }
  }
  const spent = `the run was still going at the step budget (${ctx.budget}), so where it ends was not reached`;
  if (!complete && !ctx.unread.includes(spent)) ctx.unread.push(spent);
  return { steps, edgesFired, complete, ...(stopped ? { stopped } : {}) };
}

/* ─────────────────────── action-flow node effects ────────────────────── */

/** The kinds of step that send or wait for an item. */
const EXCHANGES = new Set(['SendActionUsage', 'AcceptActionUsage']);

/** A node metaclass is a bounded loop (While/For). */
function isLoopNode(el: ElementRecord): boolean {
  return el.eClass === 'WhileLoopActionUsage' || el.eClass === 'ForLoopActionUsage';
}

/** Is `el` an action whose body {@link executeNode} runs: a loop, or an `if` with a condition of its own? */
function runsItsBody(el: ElementRecord): boolean {
  return isLoopNode(el) || (el.eClass === 'IfActionUsage' && strAttr(el, 'condition') !== undefined);
}

/** Does a succession carry a (non-empty) guard? */
function hasGuard(edge: ElementRecord): boolean {
  const g = edge.attrs.guard;
  return typeof g === 'string' && g.trim() !== '';
}

/** The passes the loops of one step may still take together, a loop inside another included, and how many they had. */
interface Passes {
  left: number;
  readonly of: number;
  /** What a body in the step leaves open though the step was gone on with. */
  readonly said: Set<string>;
  /** See {@link WalkContext.lost}. */
  readonly lost: Set<string>;
  /** See {@link WalkContext.fed}. */
  readonly fed: ReadonlySet<ElementId>;
  /** See {@link WalkContext.brought}. */
  readonly brought: ReadonlyMap<ElementId, boolean>;
  /** See {@link WalkContext.halted}. */
  halted?: boolean;
  /** What the condition of the `if` performed gave around it: its branch has names of its own, and the condition stands outside of it. */
  taken?: boolean | null;
  /** See {@link WalkContext.given}. */
  readonly given: ReadonlySet<string>;
  /** What a step in the body waits for, where nothing says that it comes: neither the body nor what it is of ends. */
  waits?: string;
}

/** What is left of the step budget of the walk, for the loops of the step it stands at. */
function passesOf(ctx: WalkContext): Passes {
  const of = Math.max(0, Math.min(ctx.budget - ctx.stepCount, 100000));
  return { left: of, of, said: new Set(), lost: ctx.lost, fed: ctx.fed, brought: ctx.brought, given: ctx.given };
}

/** A statement of `el` that was refused when the text was read is no step of it here, so a run of it is not the one written. */
function sayRefused(ctx: WalkContext, el: ElementRecord): void {
  const code = strAttr(el, 'stateFormRefused');
  if (code === undefined) return;
  const said = `${el.declaredName === undefined ? stepLabel(el) : `\`${el.declaredName}\``} holds a statement that was refused when the text was read (${code}), so it was not run`;
  if (!ctx.unread.includes(said)) ctx.unread.push(said);
}

/** {@link executeNode} for a step of the walk, which keeps what it says of itself. */
function performNode(ctx: WalkContext, el: ElementRecord, scope: Scope, has: ReadonlyMap<string, ElementRecord> = valuesOf(ctx.model, el), taken?: boolean | null): NodeEffect {
  if (runsItsBody(el)) for (const x of [el, ...ctx.model.descendants(el.id)]) sayRefused(ctx, x);
  const passes = passesOf(ctx);
  passes.taken = taken;
  const eff = executeNode(ctx.model, el, ctx.valueStore, scope, passes);
  ctx.iterations += eff.iterations;
  ctx.unread.push(...passes.said);
  if (eff.unread !== undefined) {
    if (!runsItsBody(el) && (statementPerformed(ctx.model, el) ?? el).eClass === 'AssignmentActionUsage') for (const id of touchOf(ctx.model, el, scope).writeIds) ctx.valueById.set(id, undefined);
    // A branch or a loop that was not run, or not to its end: what it would have changed has not the value it had before.
    const names = runsItsBody(el) && passes.halted !== true && isRunScope(scope) ? withhold(ctx.model, scope, ctx.valueStore, touchOf(ctx.model, el, scope), ctx.valueById, ctx.lost) : [];
    // What it has of its own has the name of its own while it is performed ({@link enterBehavior}).
    if (runsItsBody(el) && passes.halted !== true) {
      const { writeIds } = touchOf(ctx.model, el, scope);
      for (const [n, f] of has) if ([f, ...redefinedClosure(ctx.model, f)].some((g) => writeIds.has(g.id))) lose(ctx.valueStore, n, ctx.lost);
    }
    const said = names.length === 0 ? eff.unread : `${eff.unread}, and what ${named(names)} from there on is not told`;
    // A step performed again and again says it once.
    if (!ctx.unread.includes(said)) ctx.unread.push(said);
  }
  if (passes.halted === true) ctx.halted = true;
  return passes.waits === undefined || eff.waits !== undefined ? eff : { ...eff, waits: 'a step in it was not gone on from' };
}

/**
 * Is `el` a `terminate`? With nothing after it, it ends the action it is written in and none around that one, and what comes after
 * that action goes on (SysML v2 §7.17.10: "if the terminate action usage is in a nested action, it is that nested action that is
 * terminated"). A branch of an `if` and the body of a loop are actions (§7.17.11, §7.17.12), and one pass of a loop is one of them.
 */
const isTerminate = (el: ElementRecord): boolean => el.attrs.actionKind === 'terminate';

/** What a `terminate` names to be ended, as written; one with nothing after it may have a name of its own (`action stop terminate;`). */
const terminates = (el: ElementRecord): string | undefined => (el.attrs.statementNamed === true ? undefined : el.declaredName);

const listed = (steps: readonly ElementRecord[]): string =>
  `${steps.slice(0, 3).map(stepLabel).join(steps.length > 2 ? ', ' : ' and ')}${steps.length > 3 ? ` and ${steps.length - 3} more` : ''}`;

/** Names as the subject of a sentence, with its verb. */
const named = (names: readonly string[]): string => {
  const of = names.map((n) => `\`${n}\``);
  return `${of.length === 1 ? of[0] : `${of.slice(0, -1).join(', ')} and ${of.at(-1)}`} ${of.length === 1 ? 'is' : 'are'}`;
};

/** What a run says of a `terminate` that ends `what`: `cut` are the steps only it leads to, `loose` those in no order with it. */
function endedBy(what: string, cut: readonly ElementRecord[], loose: readonly ElementRecord[], from: readonly string[] = []): string[] {
  return [
    ...(cut.length === 0 ? [] : [`\`terminate\` ends ${what} (SysML v2 §7.17.10), so ${listed(cut)} after it ${cut.length === 1 ? 'is' : 'are'} not performed`]),
    ...(loose.length === 0 ? [] : [`\`terminate\` ends ${what} (SysML v2 §7.17.10), and nothing in the text puts ${listed(loose)} before it, so whether ${loose.length === 1 ? 'that was' : 'those were'} performed, and the values ${loose.length === 1 ? 'it changes' : 'they change'}, are not told${from.length === 0 ? '' : `, and so neither is what may rest on that: ${from.map((n) => `\`${n}\``).join(', ')}`}`]),
  ];
}

/** The names that what `touch` changes is read under in the store of a run, `*` where it cannot tell which it changes. */
function namesChanged(model: Model, scope: Scope, store: ReadonlyMap<string, unknown>, touch: Pick<Touch, 'writes' | 'writeIds'>): string[] {
  if (touch.writes.has('*')) return [...store.keys(), anyOf()];
  const run = isRunScope(scope) ? scope : undefined;
  const meant = (n: string): ElementRecord | undefined => run?.feature(n) ?? run?.around(n);
  const out = new Set<string>();
  for (const n of touch.writes) {
    for (const k of store.keys()) if (k.startsWith(`${n}.`) || (n.startsWith('*') && anyOf(k) === n)) out.add(k);
    const f = meant(n);
    if (f === undefined || !isActionNode(f)) out.add(n);
  }
  // By its feature: under its name, where that is no other feature's here, and under the path through the step that has it.
  for (const id of touch.writeIds) {
    const f = model.get(id);
    const n = f === undefined ? undefined : (f.declaredName ?? effectiveNameOf(model, f));
    if (n === undefined) continue;
    const here = meant(n);
    if (here?.id === id || (here === undefined && store.has(n))) out.add(n);
    const owner = model.get(f!.ownerId ?? '');
    for (const c of owner === undefined ? [] : namesOfStep(model, owner)) if (store.has(`${c}.${n}`)) out.add(`${c}.${n}`);
  }
  return [...out];
}

/** The value of `name` is not told from here on; a later step may give it another, which one that two features share is not given. */
function lose(store: Map<string, unknown>, name: string, lost?: Set<string>): void {
  if (!store.has(name) || store.get(name) !== undefined) lost?.add(name);
  store.set(name, undefined);
}

/** Take back the values of what `touch` changes: which of several they are is not told. The names are given back. */
function withhold(model: Model, scope: Scope, store: Map<string, unknown>, touch: Pick<Touch, 'writes' | 'writeIds'>, valueById?: Map<ElementId, unknown>, lost?: Set<string>): string[] {
  const names = namesChanged(model, scope, store, touch);
  for (const n of names) {
    const here = store.has(n) && n.includes('.');
    lose(store, nameKept(store, scope, n), lost);
    // A step that stands in the place of another is called by the name of either ({@link namesOfStep}).
    if (here) lose(store, n, lost);
  }
  // Under its feature, a value that is not told is there and has none: a flow from it brings that ({@link propagateFlows}).
  for (const id of touch.writeIds) valueById?.set(id, undefined);
  return names.filter((n) => !n.startsWith('*')).sort();
}

/** Result of a single node's effect on the value store. */
interface NodeEffect {
  iterations: number;
  note?: string;
  /** The form was not run, and why. */
  unread?: string;
  /** What it waits for, where nothing says that it comes: the step does not end. */
  waits?: string;
}

/**
 * Apply node `el`'s effect to the value `store`: AssignmentActionUsage updates
 * the store; Accept/Send actions are recorded; While/For loops iterate their
 * body against the store (bounded by `budget`). Returns iteration count + note.
 */
function executeNode(
  model: Model,
  el: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
  budget: Passes,
): NodeEffect {
  const performed = statementPerformed(model, el);
  if (performed !== undefined) {
    const foreign = foreignStatement(model, el, performed, scope);
    if (foreign === undefined) return executeNode(model, performed, store, scope, budget);
    withhold(model, scope, store, touchOf(model, el, scope), undefined, budget.lost);
    return { iterations: 0, unread: `${foreign}, so it was not performed, and what it changes is not told` };
  }
  switch (el.eClass) {
    case 'AssignmentActionUsage': {
      const path = assignedPath(el);
      if (path !== undefined) withhold(model, scope, store, touchOf(model, el, scope), undefined, budget.lost);
      if (path !== undefined) return { iterations: 0, unread: `\`assign ${path} := …\` changes a feature of another element, and this run keeps values by the names of its own` };
      const note = applyAssignment(el, store, scope, budget.lost);
      if (note === undefined) {
        // What it names has no value from here on: the one it had is not what the text gives it.
        const target = unquoteName(strAttr(el, 'target') ?? strAttr(el, 'referent') ?? el.declaredName);
        if (target !== undefined && target !== '') lose(store, nameKept(store, scope, target), budget.lost);
        return { iterations: 0, unread: `the value assigned to ${target ?? 'a feature'} could not be worked out, so nothing that reads it after is decided` };
      }
      return { iterations: 0, note };
    }
    case 'AcceptActionUsage': {
      const waits = strAttr(el, 'waitsFor');
      // A time comes; a change may not, and what is after it is then never performed.
      if (waits?.startsWith('when') === true) return { iterations: 0, note: `accept ${waits}`, waits: (budget.waits = `it waits for a change, \`${waits}\`, which this run does not look for (SysML v2 §7.17.8)`) };
      if (waits !== undefined) return { iterations: 0, unread: `\`accept ${waits}\` waits for a time or a change (SysML v2 §7.17.8), and this run has no clock` };
      const what = strAttr(el, 'payload') ?? strAttr(el, 'message') ?? el.declaredName ?? '';
      const note = `accept ${what}`.trim();
      // It waits for a transfer that comes to it (§7.17.8), and a run of the action alone has only what its caller gives: nothing
      // says that another comes, and where one that it sends itself goes is not read. It went on, and called itself complete.
      if (!budget.given.has(what)) {
        budget.waits = `it waits for ${what === '' ? 'something to come' : `\`${what}\``}, and whether that comes is not known to a run of this action alone (SysML v2 §7.17.8)`;
        return { iterations: 0, note, waits: budget.waits };
      }
      return { iterations: 0, note };
    }
    case 'SendActionUsage': {
      const what = strAttr(el, 'payload') ?? strAttr(el, 'message') ?? el.declaredName ?? '';
      return { iterations: 0, note: `send ${what}`.trim() };
    }
    case 'IfActionUsage': {
      // `if c { … } else { … }`: run the branch the condition picks (members tagged `ifBranch: 'else'` are the else
      // body). An `if` drawn as a decision with guarded successions out of it is routed by the walk instead.
      const cond = strAttr(el, 'condition');
      if (cond === undefined) return { iterations: 0 };
      const from = inheritedActions(model, el).find((g) => mayAct(model, g));
      if (from !== undefined) return { iterations: 0, unread: `${stepLabel(el)} is an \`if\` that also has the steps of \`${model.qualifiedName(from.id) || from.id}\`, and nothing says when they are performed, so it was not run` };
      const v = budget.taken === null ? undefined : (budget.taken ?? evalStr(cond, store, scope));
      // An `if` in the branch has a condition of its own.
      budget.taken = undefined;
      const label = el.declaredName ?? `if ${cond}`;
      if (v !== true && v !== false) return { iterations: 0, unread: `${label}: the condition \`${cond}\` did not evaluate to true or false, so neither branch was run` };
      const branch = model.children(el.id).filter((c) => (c.attrs.ifBranch === 'else') === (v === false));
      const own = ownsIn(model, el, branch, store, scope, budget);
      own.begin();
      const left = runBody(model, el, bodyOf(model, branch), store, own.scope, budget);
      own.end();
      return { iterations: 0, note: `if ${cond} → ${v ? 'then' : 'else'}`, ...(left !== undefined ? { unread: left } : {}) };
    }
    case 'WhileLoopActionUsage':
    case 'ForLoopActionUsage': {
      const r = runLoop(model, el, store, scope, budget);
      return { iterations: r.iterations, note: `loop ×${r.iterations}`, ...(r.unread !== undefined ? { unread: r.unread } : {}) };
    }
    default:
      if (isTerminate(el) && terminates(el) !== undefined) {
        budget.halted = true;
        return { iterations: 0, unread: `\`terminate ${terminates(el)}\` ends what it names (SysML v2 §7.17.10), which this run does not follow, so nothing after it was run` };
      }
      if (el.attrs.performByName === true) return { iterations: 0, unread: `${stepLabel(el)} performs an action that is not found` };
      return { iterations: 0, ...(isStoredLoop(el) ? { unread: `${el.declaredName ?? 'a loop'}: ${STORED_LOOP}` } : {}) };
  }
}

/**
 * Run a While/For loop against the store, bounded by `budget` iterations. The
 * loop body is the loop node's inline `attrs.body` assignment (a `name = expr`
 * string) followed by its child body statements (in declaration order). For a
 * ForLoop the loop variable is in the store while the loop runs, and not after it.
 */
function runLoop(
  model: Model,
  loop: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
  budget: Passes,
): { iterations: number; unread?: string } {
  if (loop.eClass !== 'ForLoopActionUsage' || !isRunScope(scope)) return iterate(model, loop, store, scope, budget);
  // The loop's item hides what has its name, and only while the loop runs: after it, the name is what it was before.
  const item = strAttr(loop, 'collection') !== undefined ? strAttr(loop, 'loopVar') ?? 'i' : strAttr(loop, 'variable') ?? strAttr(loop, 'var') ?? 'i';
  const [had, was] = [store.has(item), store.get(item)];
  const r = iterate(model, loop, store, withNames(scope, new Map([[item, undefined]])), budget);
  if (had) store.set(item, was);
  else store.delete(item);
  return r;
}

/** The action a body or a branch is written as, where that is one with a declaration of its own (`loop action a { … }`). */
function bodyAction(model: Model, members: readonly ElementRecord[]): ElementRecord | undefined {
  const own = members.filter((c) => !isRelationship(c.eClass) && c.eClass !== 'Documentation' && c.eClass !== 'Comment');
  const named = own.length === 1 && own[0]!.attrs.asBody === true ? own[0]! : undefined;
  return named === undefined || callTargetOf(model, named) !== undefined ? undefined : named;
}

/** The statements of a body, those of the action it is written as where it is one ({@link bodyAction}). */
function bodyOf(model: Model, members: readonly ElementRecord[]): readonly ElementRecord[] {
  const named = bodyAction(model, members);
  return named === undefined ? members : model.children(named.id);
}

/** What a loop, or an `if` as its condition stands now, runs: its body, or the branch taken; nothing where it takes none. */
function bodyNow(model: Model, el: ElementRecord, store: ReadonlyMap<string, unknown>, scope: Scope): readonly ElementRecord[] {
  if (isLoopNode(el)) return model.children(el.id);
  const v = evalStr(strAttr(el, 'condition'), store, scope);
  return v === true || v === false ? model.children(el.id).filter((c) => (c.attrs.ifBranch === 'else') !== v) : [];
}

/** What `members`, a body or a branch of `el`, have of their own that holds a value, by name: what the other branch has is none of it. */
function ownOf(model: Model, el: ElementRecord, members: readonly ElementRecord[]): Map<string, ElementRecord> {
  const named = bodyAction(model, members);
  return named !== undefined ? valuesOf(model, named) : valuesAmong(model, [...members, ...effectiveFeatures(model, el.id).filter((f) => f.ownerId !== el.id)]);
}

/**
 * The branch of the `if` `el` that the condition gives around it, `asked`: what `branch` has of its own is not there yet. What the `if` has
 * from what it is of is there (`action i : T if g == 1 { … }`), so a condition with such a name is asked in the `if`, which is `undefined`
 * here, and one that has names of both kinds is not decided, `null`.
 */
function takenBy(model: Model, el: ElementRecord, branch: readonly ElementRecord[], asked: unknown): boolean | null | undefined {
  const heads = quantityRefsIn(strAttr(el, 'condition') ?? '')?.map((n) => n.split('.')[0]!);
  const has = (names: ReadonlyMap<string, unknown>): boolean => names.size > 0 && (heads === undefined || heads.some((h) => names.has(h)));
  const inherited = valuesAmong(model, effectiveFeatures(model, el.id).filter((f) => f.ownerId !== el.id));
  if (!has(inherited)) return typeof asked === 'boolean' ? asked : undefined;
  return has(new Map([...ownOf(model, el, branch)].filter(([n, f]) => inherited.get(n)?.id !== f.id))) ? null : undefined;
}

/** Where the names of the body that `who` has are read, `own` those of its own: the item of a loop around it is what it is there. */
function bodyScope(model: Model, who: ElementRecord, own: ReadonlyMap<string, ElementRecord>, around: RunScope): RunScope {
  const inner = combinedScope(model, who);
  const hidden = new Map<string, ElementRecord | undefined>([...(around.locals ?? [])].filter((n) => !own.has(n)).map((n) => [n, undefined]));
  for (const [n, f] of own) if (inner.feature(n)?.id !== f.id) hidden.set(n, f);
  return hidden.size === 0 ? inner : withNames(inner, hidden);
}

/**
 * What a body has of its own, `members` of `el`: a branch of an `if` and each pass of a loop are an action performed (SysML v2 §7.17.11,
 * §7.17.12), so it begins with the values the text gives it there, and it has the names that are its own to the end of it. After that a name
 * is what it is around the body again.
 */
function ownsIn(model: Model, el: ElementRecord, members: readonly ElementRecord[], store: Map<string, unknown>, scope: Scope, budget: Passes): { scope: Scope; begin: () => void; end: () => void } {
  const own = isRunScope(scope) ? ownOf(model, el, members) : new Map<string, ElementRecord>();
  if (!isRunScope(scope) || own.size === 0) return { scope, begin: () => {}, end: () => {} };
  const inside = bodyScope(model, bodyAction(model, members) ?? el, own, scope);
  // Entered by the walk ({@link enterBehavior}), it has its names already.
  const elsewhere = [...own].filter(([n, f]) => scope.locals?.has(n) === true || (scope.feature(n) ?? scope.around(n) ?? f).id !== f.id).map(([n]) => n);
  const brought = new Map([...own].filter(([, f]) => budget.fed.has(f.id) || budget.brought.has(f.id)).map(([n]) => [n, store.get(n)]));
  let kept: Array<readonly [string, boolean, unknown, boolean]> = [];
  let hidden: string[] = [];
  let passes = 0;
  return {
    scope: inside,
    begin: () => {
      kept = elsewhere.map((n) => [n, store.has(n), store.get(n), budget.lost.has(n)] as const);
      hidden = hiddenChanges(elsewhere, store, scope).filter((k) => !store.has(k));
      for (const [n, f] of own) {
        budget.lost.delete(n);
        const v = brought.has(n) ? (passes > 0 && budget.brought.get(f.id) === false ? undefined : brought.get(n)) : literalOr(f, () => inside(n));
        if (v !== undefined || brought.has(n)) store.set(n, v);
        else store.delete(n);
      }
      for (const k of hidden) store.set(k, undefined);
      beginWith(model, own, store, inside);
      passes++;
    },
    end: () => {
      for (const k of hidden) store.delete(k);
      for (const [n, had, was, lost] of kept) {
        if (had) store.set(n, was);
        else store.delete(n);
        if (lost) budget.lost.add(n);
        else budget.lost.delete(n);
      }
    },
  };
}

/** The iterations of {@link runLoop}. */
function iterate(
  model: Model,
  loop: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
  budget: Passes,
): { iterations: number; unread?: string } {
  const label = loop.declaredName ?? `${strAttr(loop, 'loopKind') ?? 'loop'} action`;
  const members = model.children(loop.id);
  const body = bodyOf(model, members);
  const own = ownsIn(model, loop, members, store, scope, budget);
  let iters = 0;
  const untold = loopUnread(model, loop);
  if (untold !== undefined) return { iterations: 0, unread: `${label}: ${untold}, so it was not run` };

  const capped = (n: number): { iterations: number; unread: string } => {
    budget.halted = true; // the run is over: its values are those it stopped with, and no step after it goes by them
    return { iterations: n, unread: `${label}: the loop was still running at the step budget (${budget.of}), so where it ends was not reached` };
  };
  /** One pass per item: `count` of them, the `k`-th being `item(k)`. */
  const forEach = (name: string, count: number, item: (k: number) => unknown): { iterations: number; unread?: string } => {
    for (let k = 0; k < count; k++) {
      if (budget.left <= 0) return capped(iters);
      budget.left--;
      store.set(name, item(k));
      own.begin();
      const left = runBody(model, loop, body, store, own.scope, budget);
      own.end();
      iters++;
      if (left !== undefined) return { iterations: iters, unread: left };
    }
    return { iterations: iters };
  };

  if (loop.eClass === 'ForLoopActionUsage') {
    // `for x in coll { … }` (SysML v2 §7.17.6): one iteration per element of the collection.
    const coll = strAttr(loop, 'collection');
    if (coll !== undefined) {
      const varName = strAttr(loop, 'loopVar') ?? 'i';
      const range = rangeOf(coll, store, scope);
      if (range !== undefined) {
        if (range.bounds === undefined) return { iterations: 0, unread: `${label}: a bound of the range \`${coll}\` has no value that is a whole number, so the loop was not run` };
        const [from, to] = range.bounds;
        return forEach(varName, Math.max(0, to - from + 1), (k) => from + k);
      }
      const items = evalSequence(coll, store, scope) ?? evalStr(coll, store, scope);
      const list = Array.isArray(items) ? items : items !== undefined && items !== null && typeof items !== 'object' ? [items] : undefined;
      if (list === undefined) return { iterations: 0, unread: `${label}: the collection \`${coll}\` did not evaluate to a list, so the loop was not run` };
      return forEach(varName, list.length, (k) => list[k]);
    }
    const varName = strAttr(loop, 'variable') ?? strAttr(loop, 'var') ?? 'i';
    const from = asNumber(evalStr(strAttr(loop, 'from') ?? '0', store, scope));
    const to = asNumber(evalStr(strAttr(loop, 'to') ?? '', store, scope));
    const stepBy = asNumber(evalStr(strAttr(loop, 'step') ?? '1', store, scope));
    if (from === undefined || to === undefined || stepBy === undefined || stepBy === 0) return { iterations: 0, unread: `${label}: a for loop with no collection and no readable bounds, so it was not run` };
    return forEach(varName, Math.max(0, Math.floor((to - from) / stepBy) + 1), (k) => from + k * stepBy);
  }

  const written = strAttr(loop, 'guard') ?? strAttr(loop, 'while') ?? strAttr(loop, 'condition');
  const alone = strAttr(loop, 'loopKind') === 'until';
  const until = strAttr(loop, 'until') ?? (alone ? written : undefined);
  const guard = alone ? undefined : written;
  if (guard === undefined && until === undefined) {
    // `loop { … }` with no `until`, or a while with no condition: nothing ends it but the step budget.
    return { iterations: 0, unread: `${label}: a loop with no condition ends only at the step budget, so it was not run` };
  }
  // `while b { … } until c;` (§7.17.6): `b` is asked before each pass and `c` after it; either may be left out.
  for (;;) {
    if (guard !== undefined) {
      const cond = evalStr(guard, store, scope);
      if (cond === false) break;
      if (cond !== true) return { iterations: iters, unread: `${label}: the condition \`${guard}\` did not evaluate to true or false` };
    }
    if (budget.left <= 0) return capped(iters);
    budget.left--;
    own.begin();
    const left = runBody(model, loop, body, store, own.scope, budget);
    iters++;
    const done = left !== undefined || until === undefined ? undefined : evalStr(until, store, own.scope);
    own.end();
    if (left !== undefined) return { iterations: iters, unread: left };
    if (until !== undefined) {
      if (done === true) break;
      if (done !== false) return { iterations: iters, unread: `${label}: the condition \`${until}\` did not evaluate to true or false` };
    }
  }
  return { iterations: iters };
}

/**
 * Run the statements of an `if` branch or a loop body once, in the order written: another the text allows gives the same, or the
 * body is not run ({@link unorderedPair}). Each does what it does as a step of an action
 * ({@link executeNode}), an `if` or a loop inside included. What a body holds and this does not perform is given back as a
 * sentence, and stops it there: a value worked out past it would be the value of another body.
 */
function runBody(
  model: Model,
  owner: ElementRecord,
  body: readonly ElementRecord[],
  store: Map<string, unknown>,
  scope: Scope,
  budget: Passes,
): string | undefined {
  const inline = strAttr(owner, 'body');
  if (inline !== undefined) inlineAssign(inline, store, scope);
  const here = owner.declaredName ?? (owner.eClass === 'IfActionUsage' ? 'an `if`' : 'a loop');
  const at = new Map(body.map((c, i) => [c.id, i]));
  const order = orderAmong(model, body);
  if (order.some((c) => (at.get(c.source?.[0] ?? '') ?? -1) > (at.get(c.target?.[0] ?? '') ?? body.length))) {
    return `the steps in ${here} are ordered against the order they are written in, which this run does not follow inside a branch or a loop`;
  }
  if ([...body, ...order].some((c) => c.eClass === 'TransitionUsage' || c.eClass === 'DecisionNode' || c.eClass === 'ForkNode')) {
    return `${here} holds a decision or a fork, and a branch or a loop is run here as a plain list of steps`;
  }
  const met = unorderedPair(model, body.filter((c) => isActionNode(c) && c.eClass !== 'TransitionUsage' && mayAct(model, c)), order, scope);
  if (met !== undefined) return `${met.map(stepLabel).join(' and ')} in ${here}: one changes a value the other reads or changes, and nothing in the text puts one before the other (SysML v2 §7.17.2), so ${here} was not run`;
  for (const stmt of body) {
    if (runsItsBody(stmt) && effectiveNameOf(model, stmt) !== undefined && valuesOf(model, stmt).size > 0) return `${effectiveNameOf(model, stmt)} in ${here} is ${isLoopNode(stmt) ? 'a loop' : 'an `if`'} with features of its own, which this run does not keep inside a branch or a loop`;
    if (isStoredLoop(stmt)) return `${stmt.declaredName ?? 'a loop'}: ${STORED_LOOP}`;
    const other = otherStatement(model, stmt);
    if (other !== undefined) return `${otherStatementSaid(model, stmt, other)}, so ${here} was not run past it`;
    if (stmt.eClass === 'ActionUsage' || stmt.eClass === 'PerformActionUsage') {
      if (subBehaviorOf(model, stmt) !== undefined) return `${stmt.declaredName ?? 'an unnamed action'} in ${here} has steps of its own, which this run does not follow inside a branch or a loop`;
    }
    if (!isFlowNode(stmt)) continue;
    const done = executeNode(model, stmt, store, scope, budget);
    if (done.unread !== undefined) return done.unread;
    if (done.waits !== undefined) return `${here}: ${done.waits.replace(/^it /, `${stepLabel(stmt)} `)}, so nothing after it was run`;
    if (isTerminate(stmt)) {
      const [before, after] = [reaching(order, stmt.id, 'source'), reaching(order, stmt.id, 'target')];
      const others = body.filter((c) => c.id !== stmt.id && isActionNode(c));
      const loose = others.filter((c) => !before.has(c.id) && !after.has(c.id));
      for (const said of endedBy(here, others.filter((c) => after.has(c.id)), loose)) budget.said.add(said);
      // Another `terminate` among them may have come first: what does not come before that one may not have been performed.
      const first = loose.filter(isTerminate).map((c) => reaching(order, c.id, 'source'));
      const open = others.filter((c) => loose.includes(c) || (!after.has(c.id) && first.some((b) => !b.has(c.id))));
      for (const c of open) withhold(model, scope, store, touchOf(model, c, scope), undefined, budget.lost);
      return undefined;
    }
  }
  return undefined;
}

/** The steps that `edges` lead to from `from` (`target`), or that lead to it (`source`). */
function reaching(edges: readonly ElementRecord[], from: ElementId, side: 'source' | 'target'): Set<ElementId> {
  const back = side === 'source' ? 'target' : 'source';
  const out = new Set<ElementId>();
  const queue = [from];
  for (let c = queue.pop(); c !== undefined; c = queue.pop()) {
    for (const e of edges) if (e[back]?.includes(c) === true) for (const t of e[side] ?? []) if (!out.has(t)) out.add(t), queue.push(t);
  }
  return out;
}

/** Does a run go into a step and out of it again ({@link enterBehavior}), and so keep its features apart from those around it? */
const runsApart = (model: Model) => (step: ElementId): boolean => subBehaviorOf(model, model.require(step)) !== undefined;

/** The features `behavior` has of its own or inherits that hold a value, by name. */
const valuesOf = (model: Model, behavior: ElementRecord): Map<string, ElementRecord> => valuesAmong(model, effectiveFeatures(model, behavior.id));

/** Those of `members` that hold a value, by name. */
function valuesAmong(model: Model, members: readonly ElementRecord[]): Map<string, ElementRecord> {
  const out = new Map<string, ElementRecord>();
  for (const f of members) {
    const name = f.declaredName ?? effectiveNameOf(model, f);
    if (name === undefined || out.has(name) || f.attrs.isLibrary === true || !isUsage(f.eClass)) continue;
    if (isActionNode(f) || isControlNode(f.eClass) || f.eClass === 'ConstraintUsage') continue;
    out.set(name, f);
  }
  return out;
}

/** Is the value of `f` one worked out when what has it begins (`attribute q : Integer := x;`)? A plain number is the same whenever that is. */
const worksOutItsStart = (model: Model, f: ElementRecord): boolean => {
  const g = [f, ...redefinedClosure(model, f)].find((x) => x.attrs.value !== undefined && x.attrs.value !== null);
  return g?.attrs.initialValue === true && typeof g.attrs.value === 'string' && literalValueOf(g) === undefined;
};

/**
 * Give those of `own` that have none in the store the value they start with, as what has them begins now (KerML §7.4.11): each is worked
 * out from what the run holds at this moment, one that starts from another of them after that one. What stands in a part of it (`p.q`) is
 * not worked out, and is not told where the run has changed what it starts from.
 */
function beginWith(model: Model, own: ReadonlyMap<string, ElementRecord>, store: Map<string, unknown>, scope: RunScope): void {
  const inParts = [...own].flatMap(([name, f]) => {
    const found: [string, ElementRecord][] = [];
    const go = (path: string, x: ElementRecord, deep: number): void => {
      for (const c of deep > 8 ? [] : valuesOf(model, x)) if (!isKindOf(c[1].eClass, 'ActionUsage')) found.push([`${path}.${c[0]}`, c[1]]), go(`${path}.${c[0]}`, c[1], deep + 1);
    };
    if (isThing(f)) go(name, f, 0);
    return found;
  });
  for (const [path, f] of inParts) if (!store.has(path) && worksOutItsStart(model, f) && startMoved(model, f, store, scope)) store.set(path, undefined);
  const open = new Map([...own].filter(([name, f]) => !store.has(name) && worksOutItsStart(model, f)));
  const workOut = (name: string): void => {
    const f = open.get(name);
    if (f === undefined) return;
    open.delete(name);
    for (const n of quantityRefsIn(scope.starting(f)?.text ?? '') ?? []) workOut(n.split('.')[0]!);
    const v = startInRun(name, f, store, scope);
    // One that cannot be worked out is not what the text would give it at the start of the run.
    if (v !== undefined || scope(name) !== undefined) store.set(name, v);
  };
  for (const name of [...open.keys()]) workOut(name);
}

/**
 * Hand the store over to `sub`, what the step `step` performs, and give back the function that hands it back. The run
 * keeps values by name, and a name may mean one feature in the caller and another in `sub`: while `sub` runs, such a
 * name is the one of `sub`, with the value the step gives it (`action f : F { in k = 5; }`), a flow brings it or `sub`
 * states. After it, the name is the caller's again, and what `sub` left in its features is read by their path (`f.o`).
 */
function enterBehavior(ctx: WalkContext, around: RunScope, step: ElementRecord, sub: ElementRecord, own: ReadonlyMap<string, ElementRecord> = valuesOf(ctx.model, sub)): () => void {
  const { model, valueStore: store, valueById } = ctx;
  const inner = combinedScope(model, sub);
  const line = new Set([sub, ...providersOf(model, sub), ...generalizationsOf(model, sub.id)].map((g) => g.id));
  /** Does the name start at something `sub` holds, or what it is of? */
  const within = (name: string): boolean => {
    const f = meantIn(name.split('.')[0]!);
    return f !== undefined && model.ancestors(f.id).some((a) => line.has(a.id));
  };
  const pins = step.id === sub.id ? own : valuesOf(model, step);
  // `action :>> s1 { … }` has the name of what it stands in the place of, and what `s1.o` names there is its own (KerML §7.3.4.5).
  const called = namesOfStep(model, step);
  const replaced = new Set(redefinedClosure(model, step).map((g) => g.id));
  const same = (a: ElementRecord, b: ElementRecord): boolean => inner.isA(a, b.id) || inner.isA(b, a.id) || restatesParameter(model, a, b);
  const meantIn = (name: string): ElementRecord | undefined => inner.feature(name) ?? (name.includes('.') ? undefined : inner.around(name));
  /** Does the name mean one thing around the step and another in it? */
  const parted = (name: string): boolean => {
    const b = meantIn(name);
    if (b === undefined) return false;
    const a = around.feature(name);
    if (around.locals?.has(name) === true) return true;
    if (a !== undefined) return !same(a, b);
    if (ctx.given.has(name)) return false;
    if (own.has(name)) return true;
    // What a step of `sub` holds is of `sub` (`a.o`). What stands around `sub` is what the name means around the step, or another.
    if (within(name)) return false;
    const out = around.around(name);
    return out === undefined || !same(out, b);
  };
  // Under a name that is none around the step, the run still shows what another step held.
  const known = new Map([...store].filter(([n]) => !own.has(n) || around.around(n) !== undefined || around.locals?.has(n) === true));
  /** The value a binding gives the parameter `f`, `pin` in the step: that of `a.o` for `bind a.o = b.i;`. Where the run has changed none of it, what the text gives it stands. */
  const boundTo = (pin: ElementRecord, f: ElementRecord): { value: unknown } | undefined => {
    if (f.attrs.direction !== 'in' || pin.attrs.value !== undefined) return undefined;
    // Another parameter it is held to has its value from there too.
    const others = bindingEquivalenceClasses(model).filter((c) => c.includes(pin.id)).flat().map((id) => model.require(id)).filter((g) => g.id !== pin.id && g.attrs.direction !== 'in');
    const named = others.map((g) => {
      const [at, n] = [model.get(g.ownerId ?? ''), g].map((x) => (x === undefined ? undefined : (x.declaredName ?? effectiveNameOf(model, x))));
      return [[n], [at, n]].find((p) => !p.includes(undefined) && (around.denoted(p.join('.')) ?? around.around(p.join('.')))?.id === g.id);
    });
    if (named.length === 0 || named.includes(undefined)) return undefined;
    const given = named.map((p) => evalStr(p!.map((x) => `'${x}'`).join('.'), known, withNames(around, new Map([[' given', f]])), ' given'));
    const one = given.every((v) => v === given[0]) ? given[0] : undefined;
    return one === undefined && !named.some((p) => known.has(p!.join('.'))) ? undefined : { value: one };
  };
  const values = new Map<string, unknown>();
  const taken = new Set<string>();
  // Performed again, it has nothing yet of what it had the time before.
  const before = called.flatMap((c) => [...own.keys()].map((n) => `${c}.${n}`)).filter((p) => !ctx.given.has(p));
  for (const [name] of own) if (pins.get(name)?.ownerId === step.id) for (const c of called) if (!ctx.given.has(`${c}.${name}`)) known.delete(`${c}.${name}`);
  // What it starts from something is worked out first: another it is given may be read from it.
  const starts = new Map([...pins].filter(([name, pin]) => called.length > 0 && step.id !== sub.id && own.has(name) && pin.ownerId === step.id && !ctx.fed.has(pin.id) && worksOutItsStart(model, pin)));
  const workOut = (name: string): void => {
    const pin = starts.get(name);
    if (pin === undefined) return;
    starts.delete(name);
    for (const n of quantityRefsIn(around.starting(pin)?.text ?? '') ?? []) workOut(n.split('.')[0]!);
    const v = startInRun(`${called[0]}.${name}`, pin, known, around);
    values.set(name, v);
    known.set(`${called[0]}.${name}`, v);
  };
  for (const name of [...starts.keys()]) workOut(name);
  // `in q = x;` holds q to x throughout (KerML §8.4.4.11), and a run keeps what x is as the step begins: where the step may change x, q is not told.
  let writes: ReadonlySet<ElementId> | undefined;
  const followsChange = (pin: ElementRecord): boolean => {
    const on = pin.attrs.initialValue === true ? [] : [...around.rests(pin).on].filter((id) => id !== pin.id && !around.isA(pin, id));
    if (on.length > 0) writes ??= touchOf(model, step, around).writeIds;
    return on.some((id) => writes!.has(id));
  };
  for (const [name, f] of own) {
    if (values.has(name)) continue;
    const pin = pins.get(name);
    const bound = pin === undefined ? undefined : boundTo(pin, f);
    if (pin !== undefined && ctx.fed.has(pin.id)) values.set(name, convertInto(model, pin.id, f.id, valueById.get(pin.id)));
    else if (bound !== undefined) taken.add(name), values.set(name, bound.value);
    else if (pin !== undefined && step.id !== sub.id && pin.ownerId === step.id && (pin.attrs.value !== undefined || (f.attrs.direction !== 'out' && bindingEquivalenceClasses(model).some((c) => c.includes(pin.id))))) {
      const into = ' given';
      const text = pin.attrs.value;
      const path = called.length === 0 ? undefined : `'${called[0]}'.'${name}'`;
      const scope = withNames(around, new Map([[into, f]]));
      if (followsChange(pin)) values.set(name, undefined);
      else if (path !== undefined) values.set(name, evalStr(path, known, scope, into));
      else if (typeof text === 'number' || typeof text === 'string') values.set(name, evalStr(typeof pin.attrs.unit === 'string' ? `(${text}) [${pin.attrs.unit}]` : String(text), known, scope, into));
      else values.set(name, typeof text === 'boolean' ? text : undefined);
    }
  }
  for (const path of before) store.delete(path), ctx.lost.delete(path);
  const hidden = hiddenChanges([...store.keys()].filter((n) => parted(n) && (around.feature(n) ?? around.around(n)) !== undefined), store, around).filter((k) => !store.has(k));
  const kept = new Map<string, unknown>();
  const lost = new Set(ctx.lost);
  for (const [name, v] of [...store]) {
    // `a.o` of a step of an action performed before: this one has an `a` of its own, not performed yet.
    if (name.includes('.') && !ctx.given.has(name) && around.around(name) === undefined && inner.feature(name) !== undefined && within(name)) store.delete(name), ctx.lost.delete(name);
    if (!parted(name)) continue;
    ctx.lost.delete(name);
    if (!own.has(name) || around.around(name) !== undefined || around.locals?.has(name) === true) kept.set(name, v);
    store.delete(name);
  }
  for (const [name, v] of values) store.set(name, v);
  for (const k of hidden) store.set(k, undefined);
  if (runsItsBody(sub) && step.id !== sub.id) for (const name of values.keys()) ctx.brought.set(own.get(name)!.id, ctx.fed.has(pins.get(name)!.id) || literalValueOf(pins.get(name)) !== undefined);
  const apart = runsApart(model);
  /** Has a branch or a loop of `sub` a feature of that name, which the run would not tell from the one around? */
  const blurred = (name: string): boolean => [sub, ...providersOf(model, sub)].some((o) => model.descendants(o.id).some((d) => d.declaredName === name && isUsage(d.eClass) && d.eClass !== 'AssignmentActionUsage' && d.ownerId !== null && !apart(d.ownerId)));
  const stated = new Map<string, unknown>();
  for (const x of [sub, ...providersOf(model, sub)]) seedStore(model, x, stated, undefined, undefined, apart);
  for (const [name, v] of stated) {
    if (store.has(name)) continue;
    const other = around.around(name);
    if (own.has(name) || other === undefined || model.ancestors(other.id).some((a) => a.id === sub.id)) store.set(name, v);
    else if (blurred(name) && usesName(model, sub.id, name)) store.set(name, undefined);
  }
  beginWith(model, own, store, inner);
  const at = new Map(store);
  return () => {
    for (const k of hidden) store.delete(k);
    if (step.id !== sub.id) for (const f of own.values()) ctx.brought.delete(f.id);
    const left = new Map<string, unknown>();
    const others = new Set<string>();
    for (const [name, f] of own) {
      const v = store.has(name) ? store.get(name) : inner(name);
      const pin = pins.get(name) ?? f;
      const stands = [f, pin].flatMap((x) => redefinedClosure(model, x)).filter((g) => g.ownerId !== null && replaced.has(g.ownerId));
      for (const x of new Set([f, pin, ...stands])) {
        valueById.set(x.id, v === undefined ? undefined : convertInto(model, f.id, x.id, v));
      }
      // Under each name it has: a step written in the definition calls it by the one it has there, whatever stands in its place here.
      for (const c of called) {
        const path = `${c}.${name}`;
        if (around.feature(path) !== undefined && (called.length > 1 || replaced.size > 0 || taken.has(name) || store.has(path) || valueById.get(pin.id) !== around(path))) left.set(path, valueById.get(pin.id));
      }
    }
    for (const name of [...store.keys()]) {
      // What `sub` holds under a name that is none around it stays to be read.
      if (!parted(name) || (own.has(name) && around.around(name) === undefined && around.locals?.has(name) !== true)) continue;
      const b = meantIn(name)!;
      if (own.get(name)?.id !== b.id && store.get(name) !== (at.has(name) ? at.get(name) : inner(name) ?? inner.outer(name))) others.add(name);
      if (!kept.has(name)) store.delete(name);
    }
    for (const name of others) ctx.unread.push(`${step.declaredName ?? 'a step'}: it changes ${name}, which is another feature in the action that performs it, and a run keeps one value per name`);
    for (const [name, v] of kept) {
      store.set(name, v);
      if (lost.has(name)) ctx.lost.add(name);
      else ctx.lost.delete(name);
    }
    for (const [name, v] of left) store.set(name, v);
    if (others.size > 0) withhold(model, around, store, touchOf(model, step, around), valueById, ctx.lost);
  };
}

/** The names a step is called by: its own, and those of the steps it stands in the place of. */
const namesOfStep = (model: Model, step: ElementRecord): string[] => [...new Set([step, ...redefinedClosure(model, step)].flatMap((g) => g.declaredName ?? []))];

/** The number written for `f`, where the double is not all of it; else what `read` gives it, where it has a literal. */
function literalOr(f: ElementRecord, read: () => unknown): unknown {
  const v = literalValueOf(f);
  return v === undefined || v instanceof RunNumber ? v : read();
}

/** Seed the FEATURE-ID value store from the literal pin/feature values in `behavior`. */
function seedStoreById(
  model: Model,
  behavior: ElementRecord,
  valueById: Map<ElementId, unknown>,
): void {
  for (const f of model.descendants(behavior.id)) {
    if (!isUsage(f.eClass) || f.eClass === 'AssignmentActionUsage') continue;
    const v = literalValueOf(f);
    if (v === undefined) continue;
    if (!valueById.has(f.id)) valueById.set(f.id, v);
  }
}

/* ─────────────── composite / call actions (sub-behaviors) ─────────────── */

/** ActionUsage-family metaclasses (a node that can host or invoke a behavior). */
function isActionNode(el: ElementRecord): boolean {
  return el.eClass === 'ActionUsage' || el.eClass.endsWith('ActionUsage');
}

/** Does this edge order two steps of an action? A guarded one (`if c then a;`, §7.17.5) is a transition usage. */
function isStepEdge(e: ElementRecord): boolean {
  return SUCCESSION_KINDS.has(e.eClass) || e.eClass === 'TransitionUsage' || e.attrs.successionFlow === true;
}

/**
 * Does `node` own its OWN control/object sub-flow (nested Succession /
 * SuccessionFlow, control node, or loop among its descendants)? Such a node is a
 * COMPOSITE action whose sub-flow is executed recursively rather than flattened.
 */
function ownsSubFlow(model: Model, node: ElementRecord): boolean {
  // An `if` and a loop run their own bodies ({@link executeNode}).
  if (isLoopNode(node) || node.eClass === 'IfActionUsage') return false;
  if (!isActionNode(node) && node.eClass !== 'ActionDefinition') return false;
  return model
    .descendants(node.id)
    .some((d) => isStepEdge(d) || isControlNode(d.eClass) || isLoopNode(d) || CHANGES.has(d.eClass));
}

/** Statements that change a value or exchange an item: a body that holds one is run where its step stands, not beside it. */
const CHANGES = new Set(['AssignmentActionUsage', 'IfActionUsage', 'SendActionUsage', 'AcceptActionUsage']);

/** Does `node` hold steps itself: an order, a statement, a loop or a control node, or a step that does something by what it is of? */
function holdsSteps(model: Model, node: ElementRecord): boolean {
  if (ownsSubFlow(model, node)) return true;
  if (runsItsBody(node) || node.eClass === 'IfActionUsage' || (!isActionNode(node) && node.eClass !== 'ActionDefinition')) return false;
  // One refused when the text was read is a step too, and a run comes here to say so.
  if ([node, ...model.descendants(node.id)].some((x) => x.attrs.stateFormRefused !== undefined && (isActionNode(x) || x.eClass === 'ActionDefinition'))) return true;
  return model.children(node.id).some((c) => isActionNode(c) && c.eClass !== 'TransitionUsage' && mayAct(model, c));
}

/**
 * The actions that `node` has steps from: what it performs, is typed by, specialises, subsets or redefines, where that has any
 * (SysML v2 §7.6.3, §7.17.2: a usage inherits the features of what it is of, and the steps of an action are features of it).
 */
function stepSources(model: Model, node: ElementRecord, seen: ReadonlySet<ElementId> = new Set()): ElementRecord[] {
  if (seen.has(node.id)) return [];
  const on = new Set([...seen, node.id]);
  const named = callTargetOf(model, node);
  const all = new Map([...(named === undefined ? [] : [named]), ...inheritedActions(model, node)].map((g) => [g.id, g]));
  return [...all.values()].filter(
    (g) => (isActionNode(g) || g.eClass === 'ActionDefinition') && g.attrs.isLibrary !== true && !on.has(g.id) && (holdsSteps(model, g) || runsItsBody(g) || stepSources(model, g, on).length > 0),
  );
}

/** Every action a part of `node`'s steps is written in, itself left out, nearest first. */
function providersOf(model: Model, node: ElementRecord, into = new Map<ElementId, ElementRecord>()): ElementRecord[] {
  for (const g of stepSources(model, node)) {
    if (into.has(g.id)) continue;
    into.set(g.id, g);
    providersOf(model, g, into);
  }
  return [...into.values()].filter((g) => g.id !== node.id);
}

/**
 * What the action `action` is made of: what it has from {@link stepSources}, then what it holds itself. A step of its own that
 * redefines an inherited one stands in its place. `why` says what of it cannot be put together, and `left` holds the loops and the `if`s
 * that are its steps as well and are in none of its elements.
 */
function stepsOf(model: Model, action: ElementRecord, seen: ReadonlySet<ElementId> = new Set()): { elements: ElementRecord[]; why?: string; left: ElementRecord[] } {
  const own = model.descendants(action.id);
  const sources = seen.has(action.id) ? [] : stepSources(model, action);
  if (sources.length === 0) return { elements: own, left: [] };
  const out = new Map<ElementId, ElementRecord>();
  const left = new Set<ElementRecord>();
  let why: string | undefined;
  for (const g of sources) {
    if (runsItsBody(g)) {
      left.add(g);
      why ??= `it has the steps of \`${model.qualifiedName(g.id) || g.id}\`, which is a loop or an \`if\`, beside others, and nothing says when they are performed`;
      continue;
    }
    const from = stepsOf(model, g, new Set([...seen, action.id]));
    why ??= from.why;
    for (const g of from.left) left.add(g);
    for (const e of from.elements) if (!out.has(e.id)) out.set(e.id, e);
  }
  const stands = new Map<ElementId, ElementId>();
  for (const c of model.children(action.id)) {
    if (!isFlowNode(c)) continue;
    for (const r of model.relationshipsFrom(c.id)) {
      if (r.eClass !== 'Redefinition') continue;
      for (const t of r.target ?? []) if (out.has(t)) stands.set(t, c.id);
    }
  }
  for (const t of stands.keys()) for (const d of [model.get(t)!, ...model.descendants(t)]) out.delete(d.id);
  const at = (id: ElementId): ElementId => stands.get(id) ?? id;
  const all = [...out.values(), ...own.filter((e) => !out.has(e.id))];
  return {
    elements: stands.size === 0 ? all : all.map((e) => ([...(e.source ?? []), ...(e.target ?? [])].some((x) => stands.has(x)) ? { ...e, source: e.source?.map(at), target: e.target?.map(at) } : e)),
    ...(why === undefined ? {} : { why }),
    left: [...left],
  };
}

/** Is `here` a parameter stated again in an action that has `there` from what it is of, and so its redefinition without saying so (§7.17.2)? */
function restatesParameter(model: Model, here: ElementRecord, there: ElementRecord): boolean {
  if (here.attrs.direction === undefined || here.attrs.direction !== there.attrs.direction || here.declaredName !== there.declaredName || here.ownerId === null) return false;
  const owner = model.get(here.ownerId);
  return owner !== undefined && isUsage(owner.eClass) && providersOf(model, owner).some((g) => g.id === there.ownerId);
}

/**
 * Where an inherited step among `nodes` names a feature that is another one in `action` than where the step is written, a sentence
 * that says so: a run keeps values by name, and would read the one for the other.
 */
function foreignName(model: Model, action: ElementRecord, nodes: readonly ElementRecord[], scope: RunScope): string | undefined {
  for (const n of nodes) {
    if (n.ownerId === action.id || n.ownerId === null || isControlNode(n.eClass) || (n.eClass === 'ActionUsage' && subBehaviorOf(model, n) === n.id)) continue;
    const t = touchOf(model, n, scope);
    for (const name of new Set([...t.reads, ...t.writes])) {
      const here = name === '*' ? undefined : (scope.feature(name) ?? scope.around(name));
      const there = here === undefined ? undefined : combinedScope(model, model.require(n.ownerId)).around(name);
      if (here !== undefined && there !== undefined && !scope.isA(here, there.id) && !restatesParameter(model, here, there)) {
        return `its step ${stepLabel(n)} is written in \`${model.qualifiedName(n.ownerId) || n.ownerId}\`, where \`${name}\` is \`${model.qualifiedName(there.id)}\` and not \`${model.qualifiedName(here.id)}\`, and a run keeps one value per name`;
      }
    }
  }
  return undefined;
}

/**
 * The behavior a node executes as a sub-behavior, or `undefined` when it is a
 * plain leaf action. A COMPOSITE action returns its own id (its nested sub-flow
 * runs, with the steps it inherits: {@link stepsOf}), and so does one that
 * states an inherited step anew; a CALL action, which has all its steps from one other (`perform a;`, `action f : F;`), returns the id
 * of that one.
 */
function subBehaviorOf(model: Model, node: ElementRecord): ElementId | undefined {
  if (!isActionNode(node) || runsItsBody(node)) return undefined;
  const from = stepSources(model, node);
  if (holdsSteps(model, node) || from.length > 1 || (from.length > 0 && restatesStep(model, node))) return node.id;
  return from[0]?.id;
}

/** Does `node` hold a step that redefines one it inherits: with other values, though it may do nothing itself (`action :>> s1 { out :>> o := 5; }`)? */
const restatesStep = (model: Model, node: ElementRecord): boolean =>
  model.children(node.id).some((c) => isFlowNode(c) && model.relationshipsFrom(c.id).some((r) => r.eClass === 'Redefinition'));

/** Resolve the action a CALL node references (typing / subsetting / attr id). */
function callTargetOf(model: Model, node: ElementRecord): ElementRecord | undefined {
  // Explicit attribute reference to the performed behavior.
  for (const key of ['performedAction', 'action', 'behavior', 'performed']) {
    const ref = node.attrs[key];
    if (typeof ref === 'string' && model.has(ref)) {
      const el = model.get(ref)!;
      if (isActionNode(el) || el.eClass === 'ActionDefinition') return el;
    }
  }
  // `perform x;` (SysML v2 §7.17.6): the performed action is the usage's reference subsetting target.
  // So is what `action z ::> x;` refers to.
  if (node.eClass === 'PerformActionUsage' || node.eClass === 'ActionUsage') {
    for (const r of model.relationshipsFrom(node.id)) {
      if (r.eClass !== 'ReferenceSubsetting') continue;
      for (const t of r.target ?? []) {
        const el = model.get(t);
        if (el && (isActionNode(el) || el.eClass === 'ActionDefinition')) return el;
      }
    }
  }
  // Typing / subsetting / redefinition targets that are actions.
  for (const t of model.typesOf(node.id)) {
    if (isActionNode(t) || t.eClass === 'ActionDefinition') return t;
  }
  return undefined;
}

/** Feature-direction of a pin/parameter (`in` / `out` / `inout` / `return`). */
function pinDirection(el: ElementRecord): string | undefined {
  const d = el.attrs.direction;
  return typeof d === 'string' ? d : undefined;
}

/** The out/return result parameters of an action (its produced pins). */
function resultParamsOf(model: Model, actionId: ElementId): ElementRecord[] {
  const action = model.require(actionId);
  return [action, ...providersOf(model, action)].flatMap((x) => model.children(x.id)).filter((c) => {
    if (!isUsage(c.eClass)) return false;
    const d = pinDirection(c);
    return d === 'out' || d === 'inout' || d === 'return' || c.attrs.isResult === true;
  });
}

/** Snapshot the result-parameter values produced by a finished sub-behavior. */
function resultParamValues(
  model: Model,
  actionId: ElementId,
  store: Map<string, unknown>,
  valueById: Map<ElementId, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of resultParamsOf(model, actionId)) {
    let v: unknown;
    // While the behaviour runs its names are its own, and what it assigned is under them.
    if (p.declaredName && store.has(p.declaredName)) v = store.get(p.declaredName);
    else if (valueById.has(p.id)) v = valueById.get(p.id);
    if (v !== undefined && p.declaredName) out[p.declaredName] = v;
  }
  return out;
}

/* ─────────────── object / item-flow data passing (pins) ──────────────── */

/** Metaclasses that carry item/object data along a flow. */
const ITEM_FLOW_EDGE_KINDS = new Set(['ItemFlow', 'Flow', 'FlowUsage', 'SuccessionFlow']);

/** A resolved item flow between two pins inside an action. */
interface FlowEdge {
  source: ElementId;
  target: ElementId;
}

/**
 * The item/object flows among the elements of an action (ItemFlow / Flow /
 * FlowUsage / SuccessionFlow, or a payload-carrying Succession) with resolved
 * source & target pin ids.
 */
function itemFlowsWithin(elements: readonly ElementRecord[]): FlowEdge[] {
  const out: FlowEdge[] = [];
  for (const e of elements) {
    const isFlow = ITEM_FLOW_EDGE_KINDS.has(e.eClass);
    const payloadSuccession = e.eClass === 'Succession' && e.attrs.payload !== undefined;
    if (!isFlow && !payloadSuccession) continue;
    const s = e.source?.[0];
    const t = e.target?.[0];
    if (s === undefined || t === undefined) continue;
    out.push({ source: s, target: t });
  }
  return out;
}

/**
 * Carry each item flow's source-pin value to its target pin, keyed by feature
 * id (and mirrored into the by-name store so downstream expressions can read
 * the input pin by name). Honors pin direction implicitly: a flow's `source`
 * end is an output, its `target` an input. Iterated to a bounded fixpoint.
 */
function propagateFlows(ctx: WalkContext, flows: FlowEdge[], scope: RunScope): void {
  const { model, valueStore: store, valueById } = ctx;
  if (flows.length === 0) return;
  // By its name, a pin is read only where the name means no other feature of the action the flow is in.
  const byName = (pin: ElementId): string | undefined => {
    const name = model.get(pin)?.declaredName;
    const f = name === undefined ? undefined : scope.feature(name);
    return f === undefined || f.id === pin ? name : undefined;
  };
  // What an `accept` waits for is in the store under its name, and so is what the caller of the run gave. Under the name of a pin
  // of any other step the store may hold what another step left (`out o` of two of them).
  const ownName = (pin: ElementId): string | undefined => {
    const name = byName(pin);
    if (name === undefined || ctx.given.has(name) || scope.feature(name)?.id === pin) return name;
    const of = model.get(model.get(pin)?.ownerId ?? '');
    if (model.get(pin)?.eClass === 'AcceptActionUsage' || of?.eClass === 'AcceptActionUsage') return name;
    // And so is the one an assignment has itself and gives.
    return of?.eClass === 'AssignmentActionUsage' && of.attrs.target === name ? name : undefined;
  };
  let changed = true;
  let guard = flows.length + 4;
  while (changed && guard-- > 0) {
    changed = false;
    for (const flow of flows) {
      const from = ownName(flow.source);
      // A feature of the action the flow is in has the value its steps gave the name.
      const own = from !== undefined && store.has(from) && scope.feature(from)?.id === flow.source;
      if (!own && !valueById.has(flow.source) && (from === undefined || !store.has(from))) continue;
      const sv = own || !valueById.has(flow.source) ? store.get(from!) : valueById.get(flow.source);
      if (valueById.get(flow.source) !== sv || !valueById.has(flow.source)) valueById.set(flow.source, sv);
      const tv = sv === undefined ? undefined : convertInto(model, flow.source, flow.target, sv);
      ctx.fed.add(flow.target);
      if (valueById.get(flow.target) !== tv || !valueById.has(flow.target)) {
        valueById.set(flow.target, tv);
        const to = byName(flow.target);
        if (to !== undefined && tv === undefined) lose(store, to, ctx.lost);
        else if (to !== undefined) store.set(to, tv);
        changed = true;
      }
    }
  }
}

/** Coerce a value to a number, or `undefined` when it is not numeric. */
function asNumber(v: unknown): number | undefined {
  const n = plainOf(v);
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

/** Kahn topological sort; leftover (cycle) nodes appended in declaration order. */
function _topoOrder(
  nodeIds: Set<ElementId>,
  outgoing: Map<ElementId, ElementRecord[]>,
  indeg: Map<ElementId, number>,
  declIndex: Map<ElementId, number>,
): ElementId[] {
  const deg = new Map(indeg);
  const byDecl = (a: ElementId, b: ElementId): number =>
    (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0);
  const ready = [...nodeIds].filter((id) => (deg.get(id) ?? 0) === 0).sort(byDecl);
  const order: ElementId[] = [];
  const done = new Set<ElementId>();
  while (ready.length) {
    ready.sort(byDecl);
    const id = ready.shift()!;
    if (done.has(id)) continue;
    done.add(id);
    order.push(id);
    for (const e of outgoing.get(id) ?? []) {
      const t = e.target![0];
      deg.set(t, (deg.get(t) ?? 0) - 1);
      if ((deg.get(t) ?? 0) <= 0 && !done.has(t)) ready.push(t);
    }
  }
  // Any node not reached (part of a cycle) — append deterministically.
  for (const id of [...nodeIds].sort(byDecl)) if (!done.has(id)) order.push(id);
  return order;
}

/**
 * Tag each node that lies on a parallel branch spawned by a ForkNode with that
 * fork's id, walking forward from the fork and stopping at any step that waits for several (`gathers`), a JoinNode or another.
 */
function computeParallelGroups(
  model: Model,
  nodeList: ElementRecord[],
  outgoing: Map<ElementId, ElementRecord[]>,
  declIndex: Map<ElementId, number>,
  gathers: (id: ElementId) => boolean,
): Map<ElementId, string> {
  const groupOf = new Map<ElementId, string>();
  const forks = nodeList
    .filter((n) => n.eClass === 'ForkNode')
    .sort((a, b) => (declIndex.get(a.id) ?? 0) - (declIndex.get(b.id) ?? 0));
  for (const fork of forks) {
    const stack = (outgoing.get(fork.id) ?? []).map((e) => e.target![0]);
    const seen = new Set<ElementId>();
    while (stack.length) {
      const id = stack.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const el = model.get(id);
      if (!el) continue;
      if (gathers(id)) continue; // sync point closes the region
      if (!groupOf.has(id)) groupOf.set(id, fork.id);
      for (const e of outgoing.get(id) ?? []) stack.push(e.target![0]);
    }
  }
  return groupOf;
}

/** A Succession guard holds when it is absent or evaluates to boolean true. */
function _guardHolds(edge: ElementRecord, scope: Scope): boolean {
  const g = edge.attrs.guard;
  if (typeof g !== 'string' || g.trim() === '') return true;
  try {
    const r = evaluate(parseExpr(g), scope);
    return 'value' in r && r.value === true;
  } catch {
    return false;
  }
}

/* ─────────────────────────── state machine ───────────────────────────── */

/** A single transition that fired during a {@link runStateMachine}. */
export interface StateFire {
  transitionId: ElementId;
  from: ElementId;
  to: ElementId;
  /** The trigger that caused the firing. */
  trigger: string;
  /**
   * The active stack the run stands on after this fire, outermost state first
   * (`MachineConfig.stack`): set by the hierarchical interpreter only, and
   * absent on the flat path, which tracks no stack. The witness replay
   * compares it with the trace's own (`replayWitness`), which the leaf alone
   * cannot: two stacks can share a leaf.
   */
  stack?: ElementId[];
}

/** A behavior (entry/do/exit action) performed while in a state. */
export interface PerformedAction {
  /** The state the behavior belongs to. */
  stateId: ElementId;
  /** When the behavior ran relative to the state's lifecycle. */
  phase: 'entry' | 'do' | 'exit';
  /** Element id of the performed ActionUsage. */
  actionId: ElementId;
  /** Declared name of the behavior (empty when anonymous). */
  name: string;
}

/**
 * A discrete clock advance in a timed run: pushes the machine's clock forward by
 * `advance` ticks, enabling any `after(n)` transitions whose dwell time is met.
 */
export interface TimedStep {
  advance: number;
}

/** The most times at which a wait is over that a run of a report goes through, where nobody drives it. */
export const REPORTED_WAITS = 50;

/**
 * One driving step of {@link runStateMachine}: either a NAMED trigger (a plain
 * string) or a {@link TimedStep} time advance. `string[]` is assignable to
 * `StateStep[]`, so existing string-trigger callers are unaffected.
 */
export type StateStep = string | TimedStep;

/** Options for {@link runStateMachine}. */
export interface RunStateOptions {
  /** Initial value-store bindings (feature name → value), applied last. */
  store?: Map<string, unknown> | Record<string, unknown>;
  /**
   * After its steps the run goes on in time by itself, from the end of one wait to the end of the next: always to the earliest that is
   * open in the states it is in, each counted from the entry of its state, until none is open or so many times have been gone
   * through ({@link StateRunResult.nextWait} is then the one still open). By default it stays where its steps end.
   */
  goOn?: number;
  /** The most steps without an event one after the other. By default as many as the machine takes to come to rest; one that goes on for ever is cut off after 64. */
  maxCompletion?: number;
  /**
   * The declaration-order tie-break, resolved the way a recorded run resolved
   * it: wherever two or more transitions are enabled at the level the
   * interpreter fires from — innermost active state, one state on the flat
   * path — the run's `i`-th fire is `follow[i]` if that transition is one of
   * them, and the first declared one otherwise.
   *
   * THE ONE CHOICE THE PROFILE LEAVES OPEN, AND NOTHING ELSE. Run-to-completion,
   * the chase budget, the priority rule and the event order are the
   * interpreter's own whatever this says (but for a change that comes at once,
   * {@link isChange}, which is taken where the driver has its label), so a run that cannot take a named
   * transition fires what the interpreter fires there and parts from the list —
   * which is what lets `check-behaviour` replay a witness that took the second
   * branch of a choice through this function rather than through a copy of its
   * rules, and see a departure as one. Absent, every run is the simulator's.
   */
  follow?: readonly ElementId[];
}

/** Result of driving a state machine against a trigger sequence. */
export interface StateRunResult {
  /** State ids in the order visited, starting with the initial state. */
  visited: ElementId[];
  /**
   * Set when the run did not start: the machine's entry action names where it opens (SysML v2 §7.18.2), in a shape
   * this interpreter does not read — a second or a guarded successor, a target that is not one of its direct states.
   * The sentence says so; nothing was visited, and the run is not `complete`. Additive field.
   */
  unopened?: string;
  /** Transitions fired, in order. */
  fired: StateFire[];
  /** Entry/do/exit behaviors performed, in order. */
  performed: PerformedAction[];
  /** The value store after execution (transition/behavior effects applied). */
  valueStore: Map<string, unknown>;
  /** Currently-active states (one leaf per concurrent region). */
  activeStates: ElementId[];
  /**
   * The current state after all triggers are processed for a single-region
   * machine (or null / the first region's active leaf for a parallel machine).
   */
  finalState: ElementId | null;
  /**
   * The discrete clock value after a TIMED run (0 for untimed runs). Advanced by
   * {@link TimedStep} steps; gates `after(n)` transitions. Additive field.
   */
  clock?: number;
  /**
   * Did the machine end: does it stand at `done` or a final state of its own (SysML v2 §7.18.3), or, where it is parallel,
   * does every region? A machine at rest in any other state is not complete, nor is one whose composite state came to
   * its own end. Absent only where there is no such element. A run that was cut off ({@link completionBudgetHit}) may
   * have it, and the reports do not call that complete.
   */
  complete?: boolean;
  /**
   * True when the completion chase ran out of its `maxCompletion` budget with a
   * completion transition still enabled — the run stopped mid-chase rather than
   * at quiescence.
   *
   * WHY IT IS PUBLISHED. The chase used to exhaust its budget indistinguishably
   * from reaching quiescence: no flag, no return value, and a reader could not
   * tell a machine that settled from one that was cut off at 64 steps. Anything
   * that reports on a run has to be able to say which it was (plan §3.8), so the
   * budget state comes back out. Both interpreter paths set it; it is
   * `undefined` only for a container that holds no machine at all.
   */
  completionBudgetHit?: boolean;
  /**
   * The step the run stopped at WITHOUT TAKING IT, where it stopped at one: the
   * transition it would have fired next, from where it stood, under the label it
   * would have fired under. Absent on a run that took every step it came to.
   *
   * A step whose target sits in no chain of the machine's states — into the
   * machine's own root, or into a node written under an action
   * (`stepOutsideStates`, `./mc/config.ts`) — has no least common ancestor to
   * exit to, and neither UML nor the profile says what it exits and enters; nor
   * does one with an end outside the machine's region, across its boundary into
   * a nested `state def`, another machine, or the machine that holds a composite
   * run on its own (`stepAcrossBoundary`, same file). So the interpreter does
   * not take it, and does not guess at where the run would stand after it: the
   * run stops where it stands, takes no step after it whatever it is driven
   * with, and is not `complete`. `from` is the step's source, which is the state
   * the run stands in or one that holds it. The walk refuses the machine for the
   * same step (`step-outside-states`, `machine-boundary`), so no verdict stands
   * on either side of it (`docs/06` §8.12, §8.14). It used to take the step the
   * way every step was taken before `docs/06` §8.10 — standing at the root or at
   * the node under the action, restarting under the source's composite, or
   * entering the far state of a boundary crossing and staying there — a run the
   * Simulation tab showed and nothing defined.
   *
   * ON A PARALLEL MACHINE ({@link parallelRoot}, from the notation's `parallel`
   * keyword or the API's `attrs.parallel`) the regions are performed together, one event offered to every region, so
   * the stop is the RUN's: no region takes a step after it. {@link refusals} is that one step and `regionCount` is 1.
   */
  refused?: StateFire;
  /**
   * The refusals (`refused` is the first), and how many regions stopped
   * together with the run (`regionCount`, 1: a run is one). Both are set
   * exactly when `refused` is, and nothing advances after it ({@link refusalStopsRun}).
   */
  refusals?: StateFire[];
  regionCount?: number;
  /**
   * The guards the run came to and could not decide, each with its transition, in words. It took none of them, and one might
   * have been taken: from the first on, the run is one the text does not give. The regions of a parallel state that come to
   * something else in another order too, with the value they meet over: the run is that of the order they are written in, and the
   * text gives none (SysML v2 §7.18.1). Each event that several regions waited for, with those that missed it: one takes it, the text
   * does not say which (`./mc/dispatch`), and the run gives it to the first one written. And each value the machine reads that something beside it changes: the run is of the
   * machine alone. Absent where every guard was decided and every order of the regions gives the same.
   */
  undecided?: string[];
  /** When the first wait is over that is open in the states the run ended in, by its clock. Absent where none is open. */
  nextWait?: number;
}

/** The most transitions that need no event a run takes one after the other, where its caller gives no other bound. */
export const MAX_COMPLETION = 64;

/** The most it takes where it does not come to rest within {@link MAX_COMPLETION}: as many as the walk of `reach` has configurations. */
const LONGEST_CHASE = 10_000;

/** What a surface says of a run that nobody drives and that was stopped with a wait still open. */
export const waitsLeftSentence = (nextWait: number): string => `the run was stopped after ${REPORTED_WAITS} ends of waits, and goes on: the next wait is over at t=${nextWait}`;

/** What a surface says of a run whose chase was cut off ({@link StateRunResult.completionBudgetHit}), beside the values it shows. */
export function cutOffSentence(maxCompletion: number = MAX_COMPLETION): string {
  return `the machine still had a transition to take with no event after ${maxCompletion} of them one after the other, so the run was cut off there: the states and values are those it was cut off at, not those it comes to rest with`;
}

/**
 * Drive the state machine rooted at `stateId` against `triggers`. Starts at the
 * initial state (an InitialNode's successor, else the first contained
 * StateUsage). For each trigger, fires the first enabled STEP EDGE (trigger
 * matches + guard true) leaving the current state, moving to its target: it
 * exits to the least common ancestor of the two, innermost first, runs the
 * effect, and enters the target's enclosing states outermost first
 * (`stepConfig`, `./mc/config.ts`; `docs/06` §8.10).
 * Deterministic; bounded by `triggers.length`.
 *
 * A step edge is a `TransitionUsage` or a `Succession` between two states —
 * `STEP_EDGE_KINDS` in `./mc/config.ts`. The notation writes the same edge both
 * ways (`transition idle then active;` and `first active then done;`) and a
 * machine may mix them in one body; reading only the first spelling stopped
 * this interpreter at a state the model plainly leaves, and made every absence
 * `reach` published over such a machine a claim about an edge nothing followed.
 */
export function runStateMachine(
  model: Model,
  stateId: ElementId,
  triggers: StateStep[] = [],
  opts: RunStateOptions = {},
): StateRunResult {
  if (hasOtherNames(model)) return inItsNames(model, runStateMachine, stateId, triggers, opts);
  model = valuesAtStart(model);
  try {
    const run = runStateMachineChecked(model, stateId, triggers, opts);
    if (opts.maxCompletion !== undefined || run.completionBudgetHit !== true) return run;
    // More steps without an event than are usual: to their end, where they have one. A run that goes round shows its first ones.
    const whole = runStateMachineChecked(model, stateId, triggers, { ...opts, maxCompletion: LONGEST_CHASE });
    return whole.completionBudgetHit === true ? run : whole;
  } catch (e) {
    // An effect met mid-run that cannot be applied (`EffectNotApplied`): the run is refused whole, with its reason.
    if (!(e instanceof EffectNotApplied)) throw e;
    const container = model.get(stateId);
    const unopened = `${container ? model.qualifiedName(container.id) || container.id : stateId} is not run: ${e.message}`;
    return { visited: [], fired: [], performed: [], valueStore: new Map(), activeStates: [], finalState: null, complete: false, unopened };
  }
}

function runStateMachineChecked(
  model: Model,
  stateId: ElementId,
  triggers: StateStep[],
  opts: RunStateOptions,
): StateRunResult {
  const container = model.get(stateId);
  const valueStore = new Map<string, unknown>();
  if (!container) {
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null };
  }

  const view = machineRegion(model, container.id);
  const notRun = (why: string): StateRunResult =>
    ({ visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened: `${model.qualifiedName(container.id) || container.id} is not run: ${why}` });
  // Where the machine is not read together with what it inherits from, `view` holds only what is written in it: run so, it opened
  // in a state of its own and took none of the steps it inherits (SysML v2 §7.6.3, §7.18.2).
  if (view.refused !== undefined) {
    return notRun(`${view.refused.sentence}; this run does not read such a machine together with what it inherits, so no state is shown.`);
  }
  // The explorer refuses such a machine (an `edge-not-walked` census row); the run must not open at a guess either.
  if (entryStartUnreadOf(model, view, view.directStates(container.id))) {
    const unopened =
      `${model.qualifiedName(container.id) || container.id} does not start: its entry action names where it opens ` +
      '(SysML v2 §7.18.2), and not as the one unguarded succession into one of its own states that this ' +
      'interpreter reads — so no start is guessed' +
      (model.children(container.id).some((c) => c.attrs.stateSubaction === 'entry' && c.attrs.stateSubactionRef === true)
        ? '; the entry is a reference to an existing action, whose start is the succession written after it ' +
          '(`entry X; then s;` or `first X then s;`), not a `transition` from the action\u2019s name'
        : '') +
      '.';
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened };
  }
  // A composite state entered mid-run opens through the same reading of its own entry action; if that start is
  // not read it would rest at the composite with no substate. Refuse the run, naming the composite.
  const unreadComposite = view.descendants.find((e) => {
    if (e.id === container.id || e.eClass === 'TransitionUsage') return false;
    const sub = machineRegion(model, e.id);
    const subs = sub.directStates(e.id);
    return subs.length > 0 && entryStartUnreadOf(model, sub, subs);
  });
  if (unreadComposite) {
    const unopened =
      `${model.qualifiedName(container.id) || container.id} is not run: its state ` +
      `\`${model.qualifiedName(unreadComposite.id) || unreadComposite.id}\` has an entry action that names where it opens ` +
      '(SysML v2 §7.18.2), and not as the one unguarded succession into one of its own states that this ' +
      'interpreter reads — so the run would rest at that state with no substate; no run is started and no start is guessed.';
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened };
  }
  // A time trigger (`accept after n`, SysML v2 §7.18.3) is run on an abstract discrete clock: a literal positive
  // integer n only. Any other duration has no reading here, so that machine is not run.
  const timeTriggered = machineRegion(model, container.id).descendants.find(
    (e) => typeof e.attrs.timeTrigger === 'string' && e.attrs.timeTrigger && dwellTicks(e, model) === undefined,
  );
  if (timeTriggered) {
    const unopened =
      `${model.qualifiedName(container.id) || container.id} is not run: \`${model.qualifiedName(timeTriggered.id) || timeTriggered.id}\` ` +
      `is triggered by \`accept ${timeTriggerLabel(timeTriggered)}\` (SysML v2 §7.18.3), whose ${timeTriggered.attrs.timeTriggerAt === true ? 'wait' : 'duration'} is not a literal positive ` +
      `integer${dwellWhyNot(timeTriggered, model) ? ` (${dwellWhyNot(timeTriggered, model)})` : ''} — the interpreter\u2019s abstract clock counts whole ticks only, so no run is started and no step is guessed.`;
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened };
  }
  // A parallel state nested below the machine (SysML v2 §7.18.2): its substates are performed concurrently, which
  // `runHierRegion` does for the shapes `nestedParallelRefusal` lets through; every other shape is refused here,
  // with its reason, rather than run as exclusive (which would show a wrong state).
  const nestedRefusal = dispatchRefusal(model, container.id)?.reason ?? nestedParallelRefusal(model, container);
  if (nestedRefusal) {
    const unopened =
      `${model.qualifiedName(container.id) || container.id} is not run: ${nestedRefusal} ` +
      '(SysML v2 §7.18.2) — so no run is started and no state is shown.';
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened };
  }
  // An effect written in a state or on a transition that this evaluator cannot apply is refused here, not skipped:
  // the store, and every guard read from it, would be wrong from that step on.
  const effectRefusal = stateEffectRefusal(model, container.id);
  if (effectRefusal !== undefined) {
    const unopened = `${model.qualifiedName(container.id) || container.id} is not run: ${effectRefusal} — so no run is started and no value is shown.`;
    return { visited: [], fired: [], performed: [], valueStore, activeStates: [], finalState: null, complete: false, unopened };
  }
  seedStore(model, container, valueStore, opts.store);
  const maxCompletion = Math.max(0, opts.maxCompletion ?? MAX_COMPLETION);
  const performed: PerformedAction[] = [];
  const tie: TieBreak = { follow: opts.follow, at: 0, undecided: new Map(), missed: new Map() };
  for (const m of outsideOf(model, container.id)?.all ?? []) tie.undecided.set(`beside ${m.value}`, aloneSentence(m));

  // A parallel machine ROOT (`state def M parallel { state nav {…} state comms {…} }`, SysML v2 §7.18.2) is performed
  // exactly as a parallel state nested in an ordinary machine is: `runHierRegion` opens the machine as the parallel
  // state, enters every region at its own start, and offers every event to every region in declaration order.
  const rootParallel = parallelRoot(model, container);

  // Route to the fuller HIERARCHICAL / TIMED interpreter when the machine has
  // nested composite states, a history pseudostate, an orthogonal join
  // transition, a step into a node written below one of its states, or the run
  // carries timed steps. Otherwise use the (unchanged) flat path so existing
  // behavior is preserved exactly.
  const timed = triggers.some(isTimedStep);
  // A machine that waits is run by the clock whether or not its steps move it: only so is it told when a wait is over.
  const waits = machineRegion(model, container.id).descendants.some((e) => afterDuration(e) !== undefined);
  if (rootParallel || timed || waits || needsHierarchical(model, container)) {
    return runHierMachine(model, container, triggers, valueStore, performed, maxCompletion, rootParallel, tie, opts.goOn ?? 0);
  }

  const stringTriggers = triggers.filter((t): t is string => typeof t === 'string');
  const res = runRegion(model, container.id, container.id, stringTriggers, valueStore, performed, maxCompletion, tie);
  return {
    visited: res.visited,
    fired: res.fired,
    performed,
    valueStore: showPlain(valueStore),
    activeStates: res.finalState !== null ? [res.finalState] : [],
    finalState: res.finalState,
    completionBudgetHit: res.completionBudgetHit,
    ...undecidedOf(tie),
    complete: res.refused === undefined && res.finalState !== null && machineEnded(model, container.id, [res.finalState]),
    ...(res.refused === undefined ? {} : { refused: res.refused, refusals: [res.refused], regionCount: 1 }),
  };
}

/**
 * Did a refusal stop the whole run ({@link StateRunResult.refusals}). Always, now: the regions of a parallel machine
 * are performed together, one step offered to every region, so the step a region does not take stops them all
 * (`regionCount` is 1 on every run this interpreter makes). Kept for a result that lists more regions than refusals.
 */
export function refusalStopsRun(
  model: Model,
  machineId: ElementId,
  res: Pick<StateRunResult, 'refusals' | 'regionCount'>,
): boolean {
  return !runsParallel(model, machineId) || (res.refusals?.length ?? 0) >= (res.regionCount ?? 1);
}

/**
 * The clause of {@link refusedStepSentence} that says what stopped. The regions of a parallel machine are performed
 * together (SysML v2 §7.18.2), so a step one of them does not take stops the whole run: the sentence says so.
 */
function stopClause(model: Model, machineId: ElementId, regions?: { stopped: number; of: number }): string {
  const whole = 'the run stops where it stands without taking it, and takes no step after it';
  void regions;
  const el = model.get(machineId);
  return el !== undefined && parallelRoot(model, el) ? `${whole}; the regions of a parallel machine are performed together, so every region stops` : whole;
}

/**
 * Is the machine rooted at `machineId` marked parallel (the notation's `parallel` on a state definition or usage,
 * SysML v2 §7.18.2, or the API's `attrs.parallel`)? {@link parallelRoot} adds that it has regions to perform.
 */
export function runsParallel(model: Model, machineId: ElementId): boolean {
  return isParallelState(model, machineId);
}

/**
 * Is the machine a parallel one that is PERFORMED as such: marked parallel and holding at least one state (its
 * regions, each child state one). A parallel machine with no state has no regions and runs as any machine does.
 */
export function parallelRoot(model: Model, container: ElementRecord): boolean {
  return runsParallel(model, container.id) && machineRegion(model, container.id).directStates(container.id).length > 0;
}

/**
 * The sentence a surface prints for a run that stopped at a step it does not
 * take ({@link StateRunResult.refused}): which step, where it leads, and what
 * stopped there. One composer, read by the Simulation tab (`SimSample.refused`,
 * composed when the sample is captured, so an edit after it cannot reword a
 * stop that already happened) and the Simulate trace (`executionReport`), with
 * the walk's own words for where the step leads (`outsideStatesSentence`, which
 * the walk's `step-outside-states` refusal prints too).
 *
 * A STEP ACROSS THE MACHINE'S BOUNDARY (`stepAcrossBoundary`) is worded for what
 * it is: an end of it lies outside the machine's region, which the walk refuses
 * on both machines it joins (`machine-boundary`).
 *
 * TWO RUNS ARE WORDED APART, because the plain sentence would be false of them:
 * - On a parallel machine ({@link parallelRoot}) the regions are performed together, so
 *   the step stops every region; the sentence says so.
 * - A composite state run on its own — only a direct call of `runStateMachine`
 *   does that; `executionReport` and `simulate` run the outermost machine — that
 *   steps into ITSELF is not stepping into a machine's root: in the machine
 *   that holds it, a step to an ancestor exits it and enters it again
 *   (`docs/06` §8.10). Run alone, the composite has nothing above it to exit
 *   to, so the run stops there too, and the sentence names that machine rather
 *   than calling the composite "the machine itself". ONLY WHERE A MACHINE
 *   HOLDS IT: the holder is the machine whose region holds the composite, by
 *   `stateMachinesIn`'s rule (`machineHolding`, `./mc/explore`), never just
 *   the state above it. In `state S { state C { … } }` that is `S`, whether or
 *   not `S` owns a transition itself: `S` enters `C`.
 */
export function refusedStepSentence(
  model: Model,
  machineId: ElementId,
  transitionId: ElementId,
  regions?: { stopped: number; of: number },
): string {
  const qn = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  const edge = model.get(transitionId);
  if (!edge?.source?.[0] || !edge.target?.[0]) return `${qn(transitionId)} was not taken, and the run stopped there.`;
  const stop = stopClause(model, machineId, regions);
  if (stepAcrossBoundary(model, machineId, edge)) {
    const far = isRegionNode(model, machineId, edge.target[0]) ? edge.source[0] : edge.target[0];
    const holds = machineHolding(model, far);
    const where =
      holds === far
        ? ', a machine of its own'
        : holds !== null
          ? `, a state of ${qn(holds)}, a machine of its own`
          : model.get(far)?.eClass === 'StateDefinition'
            ? ', a nested `state def` that owns no transition'
            : model.descendants(machineId).some((d) => d.id === far)
              ? ', written in a nested `state def`'
              : '';
    return (
      `${qn(transitionId)} leads from ${qn(edge.source[0])} to ${qn(edge.target[0])}, and ${qn(far)} lies ` +
      `outside this machine’s region${where}. Each machine steps only by its own transitions, so what a step ` +
      `across that boundary exits and enters is not defined here: ${stop}.`
    );
  }
  const held = edge.target[0] === machineId ? machineHolding(model, machineId) : null;
  const holder = held !== null && held !== machineId ? held : undefined;
  if (holder !== undefined) {
    return (
      `${qn(transitionId)} leads from ${qn(edge.source[0])} into ${qn(machineId)}, a composite state of ` +
      `${qn(holder)} run on its own. In ${qn(holder)} a step to an ancestor exits it and enters it again; run on ` +
      `its own, the composite has nothing above it to exit to, so ${stop}.`
    );
  }
  return (
    `${qn(transitionId)} leads from ${qn(edge.source[0])} ${outsideStatesSentence(model, machineId, edge)}. ` +
    `Its target sits in no chain of the machine’s states, so what the step exits and enters is not defined here: ${stop}.`
  );
}

/** A driving step is a discrete-clock time advance rather than a named trigger. */
function isTimedStep(s: StateStep): s is TimedStep {
  return typeof s === 'object' && s !== null && typeof (s as TimedStep).advance === 'number';
}

/** {@link RunStateOptions.follow}, and how many transitions this run has fired so far. */
interface TieBreak {
  readonly follow: readonly ElementId[] | undefined;
  at: number;
  /** The guards the run came to and could not decide, by transition, in words ({@link StateRunResult.undecided}). */
  readonly undecided: Map<ElementId, string>;
  /** The regions that waited in vain for an event another took (`./mc/dispatch`), and those that took it there. */
  readonly missed: Map<string, { readonly gave: Set<string>; readonly regions: Set<string> }>;
}

const undecidedOf = (tie: TieBreak): { undecided?: string[] } => (tie.undecided.size > 0 ? { undecided: [...tie.undecided.values()] } : {});

/** Did the machine end, in a run that nothing cut short or left in doubt: what every report calls complete. */
export const runComplete = (r: StateRunResult): boolean => r.complete === true && r.completionBudgetHit !== true && r.undecided === undefined;

/**
 * Does the transition wait for a change (`accept when c`)? The signal is sent when `c` turns true, "or sent immediately if the
 * expression is true when first evaluated" (SysML v2 §7.17.8), which is on entry to its source; nothing changes `c` while the
 * machine rests there (the machines where something can are refused, `changeTriggerUnread`). So where `c` holds a run takes it once
 * no completion is due, before any event it is driven with, which arrives later. An event may have been waiting already, and then
 * comes first: the walk keeps both orders, and a run that follows one ({@link RunStateOptions.follow}) takes the change where that
 * has it.
 */
const isChange = (tr: ElementRecord): boolean => tr.attrs.changeTrigger === true;

/** Keep that the guard of `tr` was asked and gave neither true nor false. */
function noteUndecided(model: Model, tie: TieBreak, tr: ElementRecord): void {
  tie.undecided.set(tr.id, `\`${model.qualifiedName(tr.id) || tr.id}\` was not taken, for its guard \`${String(tr.attrs.guard)}\` is neither true nor false with the values of the run`);
}

/** Keep that the wait of `tr` was over while its guard was false, and that the guard is true later. */
function noteLate(model: Model, tie: TieBreak, tr: ElementRecord): void {
  tie.undecided.set(tr.id, `\`${model.qualifiedName(tr.id) || tr.id}\` was not taken: its wait was over while its guard \`${String(tr.attrs.guard)}\` was false, the guard is true since, and the text does not say whether it is taken then (SysML v2 §7.17.8, §7.18.3)`);
}

/** The most times at which a wait is over that one advance of the clock goes through. */
const MAX_INSTANTS = 10_000;

/** How far a run follows the orders of the regions: whether two of them part, of the transitions it takes itself. */
const TELL = { first: true, tell: true };

const ORDERS = new WeakMap<object, Map<string, Orders>>();
/**
 * The orders of what the regions of `cfg` do on `what`, asked once: a session runs its machine from the start for every sample
 * (`SimulationSession`, `./simulate`), and meets the same configurations each time.
 */
function ordersOf(model: Model, cfg: MachineConfig, what: string, ask: (extent: typeof TELL) => Orders): Orders {
  const scope = regionScope(model, cfg.regionId);
  let known = ORDERS.get(scope);
  if (known === undefined) ORDERS.set(scope, (known = new Map()));
  const since = (p: ParConfig): unknown => p.regs.map((r) => [[...r.entryTime], r.par === undefined ? 0 : since(r.par)]);
  const key = JSON.stringify([what, cfg.clock, [...cfg.entryTime], cfg.stack, [...cfg.history], storeKey(new Map(cfg.store)), cfg.par === undefined ? 0 : [hashConfig(cfg, false), since(cfg.par)]]);
  let orders = known.get(key);
  if (orders === undefined) known.set(key, (orders = ask(TELL)));
  return orders;
}

/** Notes on `tie` that the regions of `top`, a parallel state, may come to something else in another order, where they may. Once is enough. */
function noteOrders(tie: TieBreak, top: ElementId, ask: () => Orders): void {
  if (tie.undecided.has(top)) return;
  const orders = ask();
  const why = orders.outcomes.length > 1 ? orders.met : orders.unread;
  if (why === undefined) return;
  tie.undecided.set(top, `${why}: nothing puts one region of a parallel state before another (SysML v2 §7.18.1), the run is that of the order they are written in, and another ${orders.outcomes.length > 1 ? 'gives another' : 'may give another'}`);
}

/** The first of `offered` whose guard holds; one written before it whose guard is undecided might have been taken instead. */
function firstHolding(model: Model, tie: TieBreak, offered: readonly ElementRecord[], store: ReadonlyMap<string, unknown>, scope: Scope): ElementRecord | undefined {
  for (const tr of offered) {
    const verdict = guardVerdictStore(tr, store, scope);
    if (verdict === 'holds') return tr;
    if (verdict === 'undetermined') noteUndecided(model, tie, tr);
  }
  return undefined;
}

/**
 * Of the transitions the tie-break chooses between — in the interpreter's own
 * order, head first — the one this run fires, counted as the run's next fire.
 * The head unless {@link RunStateOptions.follow} names another of them here.
 */
function tieBreak<T>(tie: TieBreak, candidates: readonly T[], idOf: (c: T) => ElementId): T {
  const want = tie.follow?.[tie.at];
  tie.at++;
  return (want !== undefined ? candidates.find((c) => idOf(c) === want) : undefined) ?? candidates[0];
}

/**
 * Drive a single region against the trigger sequence, sharing the store.
 * `machineId` is the machine the region belongs to — the region itself, or the
 * parallel machine whose child it is — which is what a step into the machine's
 * own root is read against ({@link StateRunResult.refused}).
 */
function runRegion(
  model: Model,
  machineId: ElementId,
  regionId: ElementId,
  triggers: string[],
  store: Map<string, unknown>,
  performed: PerformedAction[],
  maxCompletion: number,
  tie: TieBreak,
): {
  visited: ElementId[];
  fired: StateFire[];
  finalState: ElementId | null;
  completionBudgetHit: boolean;
  refused?: StateFire;
} {
  // THE SAME CONTAINMENT THE WALK READS: the region's descendants, stopping at a
  // nested `state def` (`regionDescendants`, `./mc/config.ts`). That definition
  // is a machine of its own, and taking the start from every descendant handed
  // the outer run the nested definition's states and its `initial` node: one
  // declared before the outer machine's own took the start, so the simulator
  // began in `Inner::x` and never entered the `a` the walk opens at — every run
  // it showed parted from the walk's witnesses at their first step.
  const view = machineRegion(model, regionId);
  const states = view.descendants.filter((e) => e.eClass === 'StateUsage');

  // THE SAME LIST THE CHECKER READS, and not a second filter that agrees with
  // it today. This path used to build its own — `TransitionUsage` with both
  // endpoints, in descendant order — which is exactly what `regionTransitions`
  // returns, minus the succession edges it was missing. Two filters over one
  // relation is how the simulator and the explorer came to walk different
  // graphs while the differential between them stayed green: a differential
  // cannot see an edge BOTH readers ignore. The declaration-order sort is gone
  // with the duplicate because the view keeps `model.descendants`' order, which
  // is the order the start is read in (`initialStateOf`).
  const transitions = view.transitions;

  // The region's own scope, memoised on the revision: the one the walk reads.
  const scope = regionScope(model, regionId);
  const visited: ElementId[] = [];
  const fired: StateFire[] = [];

  let completionBudgetHit = false;

  let current = initialStateOf(model, view, states);
  if (!current) return { visited, fired, finalState: null, completionBudgetHit };
  openRoot(model, machineId, store, performed);
  visited.push(current);
  enterState(model, current, store, scope, performed);
  const outside = (tr: ElementRecord): boolean =>
    stepOutsideStates(model, machineId, tr) || stepAcrossBoundary(model, machineId, tr);
  const opening = chaseCompletion(model, current, transitions, store, scope, performed, visited, fired, maxCompletion, tie, outside);
  current = opening.current;
  if (opening.exhausted) completionBudgetHit = true;
  let refused = opening.refused;

  for (const trigger of triggers) {
    // A run stopped at a step it does not take takes none after it.
    if (refused !== undefined) break;
    const cur = current!;
    const accepts = (tr: ElementRecord): boolean =>
      tr.source![0] === cur && triggerEquals(tr, trigger) && guardHoldsStore(tr, store, scope);
    const head = firstHolding(model, tie, transitions.filter((tr) => tr.source![0] === cur && triggerEquals(tr, trigger)), store, scope);
    if (!head) continue; // no enabled transition — stay put
    // The list is built only where a run asks for another branch, so the
    // simulator's own run pays for none; its head is `head`.
    const t = tie.follow === undefined ? head : tieBreak(tie, transitions.filter(accepts), (tr) => tr.id);
    const to = t.target![0];
    // A target in no chain of the region's states — the machine's own root, a
    // node under an action — or a step with an end across the machine's
    // boundary is a step nothing here reads: the run stops at `cur` without
    // taking it (`StateRunResult.refused`).
    if (outside(t)) {
      refused = { transitionId: t.id, from: cur, to, trigger };
      break;
    }
    // No composite on this path, and no step whose target is written below one
    // of the region's states (`needsHierarchical`): every target sits directly
    // in the region, so the least common ancestor of a step's two ends is the
    // region, and `stepConfig`'s exit to it is this one exit.
    exitState(model, cur, store, scope, performed);
    applyTransitionEffect(model, t, store, scope);
    fired.push({ transitionId: t.id, from: cur, to, trigger });
    current = to;
    visited.push(to);
    enterState(model, to, store, scope, performed);
    const chased = chaseCompletion(model, current, transitions, store, scope, performed, visited, fired, maxCompletion, tie, outside);
    current = chased.current;
    if (chased.exhausted) completionBudgetHit = true;
    refused = chased.refused;
  }

  if (refused === undefined && current !== null && machineEnded(model, machineId, [current])) endRoot(model, machineId, store, performed);
  return { visited, fired, finalState: current, completionBudgetHit, ...(refused === undefined ? {} : { refused }) };
}

/**
 * Fire completion (trigger-less) transitions, and those whose change has come
 * ({@link isChange}), automatically after entering a state, bounded by `budget`, applying entry/exit behaviors and effects — and
 * SAY whether it stopped at quiescence or ran out of budget.
 *
 * The budget state is returned for the same reason its hierarchical sibling
 * returns one (plan §3.8): a chase cut off mid-run left the machine somewhere
 * it would not have stopped, and a run that could not tell a reader which of
 * the two happened was reporting a bound as a fact. A step the chase does not
 * take (`outside`, {@link StateRunResult.refused}) stops it, and the run.
 */
function chaseCompletion(
  model: Model,
  start: ElementId,
  transitions: readonly ElementRecord[],
  store: Map<string, unknown>,
  scope: Scope,
  performed: PerformedAction[],
  visited: ElementId[],
  fired: StateFire[],
  budget: number,
  tie: TieBreak,
  outside: (tr: ElementRecord) => boolean,
): { current: ElementId; exhausted: boolean; refused?: StateFire } {
  let current = start;
  const due = (tr: ElementRecord): boolean =>
    tr.source![0] === current && isCompletion(tr) && guardHoldsStore(tr, store, scope);
  const enabled = (): ElementRecord | undefined =>
    firstHolding(model, tie, transitions.filter((tr) => tr.source![0] === current && isCompletion(tr)), store, scope) ??
    (tie.follow === undefined ? firstHolding(model, tie, transitions.filter((tr) => tr.source![0] === current && isChange(tr)), store, scope) : undefined);
  for (let i = 0; i < budget; i++) {
    const head = enabled();
    if (!head) return { current, exhausted: false };
    // As at an event: the list only where a run asks for another branch.
    const t = tie.follow === undefined ? head : tieBreak(tie, transitions.filter(due), (tr) => tr.id);
    const to = t.target![0];
    if (outside(t)) return { current, exhausted: false, refused: { transitionId: t.id, from: current, to, trigger: triggerLabelOf(t) } };
    exitState(model, current, store, scope, performed);
    applyTransitionEffect(model, t, store, scope);
    fired.push({ transitionId: t.id, from: current, to, trigger: triggerLabelOf(t) });
    current = to;
    visited.push(to);
    enterState(model, to, store, scope, performed);
  }
  // Budget spent. Exhausted only if something was still enabled: a chase that
  // used its last step to reach quiescence did not run out of anything.
  return { current, exhausted: enabled() !== undefined };
}

/** Record + apply the entry then do behaviors of a state being entered. */
function enterState(
  model: Model,
  stateId: ElementId,
  store: Map<string, unknown>,
  scope: Scope,
  performed: PerformedAction[],
): void {
  runStatePhase(model, stateId, 'entry', store, scope, performed);
  runStatePhase(model, stateId, 'do', store, scope, performed);
}

/** Record + apply the exit behaviors of a state being left. */
function exitState(
  model: Model,
  stateId: ElementId,
  store: Map<string, unknown>,
  scope: Scope,
  performed: PerformedAction[],
): void {
  runStatePhase(model, stateId, 'exit', store, scope, performed);
}

/** A transition's trigger matches when equal, or it is a completion transition. */
function _triggerMatches(tr: ElementRecord, trigger: string): boolean {
  const t = tr.attrs.trigger;
  if (t === undefined || t === null || t === '') return true; // completion transition
  return typeof t === 'string' && t === trigger;
}

/* ───────────── hierarchical / orthogonal / timed state machines ────────── */

/** Container-level transitions (source is the container itself). */
function containerTransitions(model: Model, containerId: ElementId): ElementRecord[] {
  return machineRegion(model, containerId)
    .descendants.filter(
      (e) =>
        e.eClass === 'TransitionUsage' && e.source?.[0] === containerId && e.target?.[0] !== undefined,
    );
}

/**
 * Why a machine holding a parallel state below its root cannot be run, or `undefined` when every such state has a
 * shape `runHierRegion` performs: a parallel state of an ordinary (or non-parallel) machine, entered as a whole
 * (never by a step into one of its regions), left by a triggered transition, whose regions hold no history, and whose own entry action names no start. A parallel state inside a region IS
 * performed (nested regions, a tree). A parallel machine ROOT ({@link parallelRoot}) is checked as the parallel state it is.
 */
function nestedParallelRefusal(model: Model, container: ElementRecord): string | undefined {
  const view = machineRegion(model, container.id);
  const pars = view.descendants.filter(
    (e) => e.id !== container.id && e.eClass !== 'TransitionUsage' && isParallelState(model, e.id),
  );
  const root = parallelRoot(model, container);
  const name = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  // A parallel machine root is checked as the parallel state it is: its regions are its child states.
  for (const p of root ? [container] : pars) {
    const inside = new Set(machineRegion(model, p.id).descendants.map((e) => e.id));
    if (entryControlEdges(model, p.id).length > 0) {
      return `its parallel state ${name(p.id)} has an entry action naming a start, but a parallel state enters all its regions, each at its own start`;
    }
    {
      const rs = parallelRegions(model, p.id);
      const rOf = (id: ElementId): ElementId | undefined =>
        rs.find((r) => r.id === id || machineRegion(model, r.id).descendants.some((e) => e.id === id))?.id;
      const dwellWhy = regionDwellRefusal(
        model,
        view.transitions.filter((t) => t.source?.[0] !== undefined && inside.has(t.source[0])),
        (t) => rOf(t.source![0]),
        name(p.id),
      );
      if (dwellWhy !== undefined) return dwellWhy;
    }
    const regions = parallelRegions(model, p.id);
    if (regions.some((r) => entryStartUnreadOf(model, machineRegion(model, r.id), view.directStates(r.id)))) {
      return `a region of its parallel state ${name(p.id)} has an entry action naming a start that this interpreter does not read`;
    }
    if ([...inside].some((id) => { const e = model.get(id)!; return isHistoryPseudostate(e) || (e.eClass === 'StateUsage' && isHistoryComposite(model, id)); })) {
      return `its parallel state ${name(p.id)} holds a history state, whose resumption inside concurrent regions is not performed`;
    }
    const regionOf = (id: ElementId): ElementId | undefined =>
      regions.find((r) => r.id === id || machineRegion(model, r.id).descendants.some((e) => e.id === id))?.id;
    for (const tr of view.transitions) {
      const from = tr.source?.[0];
      const to = tr.target?.[0];
      // A step into the machine's own root is not taken at run time (`stepOutsideStates`): the run stops there.
      if (root && to === p.id) continue;
      if (from !== undefined && to !== undefined && inside.has(from) && regionOf(from) !== (inside.has(to) ? regionOf(to) : undefined)) {
        return `a transition of its parallel state ${name(p.id)} leaves its region or connects two regions, which a parallel state does not allow and this interpreter does not perform`;
      }
      if (from === p.id && isCompletion(tr) && regions.length === 0) {
        return `its parallel state ${name(p.id)} has no region, so it never completes and its completion transition is not performed`;
      }
      if (to !== undefined && inside.has(to) && from !== undefined && !inside.has(from) && from !== p.id) {
        return `a transition steps into a region of its parallel state ${name(p.id)}, which is not performed`;
      }
      // A completion transition of a parallel machine ROOT may name a state of the machine (the old orthogonal join).
      if (to !== undefined && inside.has(to) && from === p.id && !(root && isCompletion(tr))) {
        return `a transition from its parallel state ${name(p.id)} steps into one of its own regions, which is not performed`;
      }
    }
  }
  return undefined;
}

/** An orthogonal JOIN transition: a container-level completion/`join` edge. */
function isJoinTransition(tr: ElementRecord): boolean {
  return tr.attrs.kind === 'join' || isCompletion(tr);
}

/**
 * Does the machine rooted at `container` require the fuller HIERARCHICAL
 * interpreter — a nested composite state, a history pseudostate, an
 * orthogonal join transition, or a step into a node written below one of a
 * region's states? (Timed runs route there separately.) A simple flat or
 * one-level-parallel machine returns false and uses the legacy path.
 *
 * THE LAST IS HOW THE TWO PATHS STAY ONE STEP. A step enters the states that
 * hold its target, outermost first (`stepConfig`, `docs/06` §8.10), and the
 * flat path enters the target alone. On a machine with no composite those
 * differ only where a target is written below a state — `then S::work` into
 * `state S { action work; }` — and there the flat path stood at `work` with
 * `S` never entered, so `S`'s own transitions were never offered, while the
 * walk and the property search, which read `stepConfig`, stood at `[S, work]`
 * and published absences the simulator contradicted. Such a machine takes the
 * path that drives `stepConfig`. A target in no chain of states
 * (`hierarchyPath` is `null`) does not route: the walk refuses that machine,
 * and either path stops before a step into the root or a node under an action
 * ({@link StateRunResult.refused}).
 */
function needsHierarchical(model: Model, container: ElementRecord): boolean {
  const view = machineRegion(model, container.id);
  for (const s of view.descendants) {
    if (s.eClass !== 'StateUsage') continue;
    if (view.directStates(s.id).length > 0) return true; // nested composite state
    if (isHistoryPseudostate(s) || isHistoryComposite(model, s.id)) return true;
  }
  if (view.descendants.some(isHistoryPseudostate)) return true;
  const nestedTarget = (regionId: ElementId): boolean =>
    machineRegion(model, regionId).transitions.some(
      (t) => (hierarchyPath(model, regionId, t.target![0])?.length ?? 1) > 1,
    );
  if (nestedTarget(container.id)) return true;
  return containerTransitions(model, container.id).some(isJoinTransition);
}

/**
 * The fuller HIERARCHICAL / ORTHOGONAL / TIMED state-machine interpreter. Runs
 * each concurrent region as a stack of nested active states (composite entry
 * cascades outer→inner, exit inner→outer, history resumes the last substate),
 * advances a discrete clock for {@link TimedStep}s (firing enabled `after(n)`
 * transitions), and fires an orthogonal join transition only once every region
 * reaches a final state. Shares the value store; deterministic and bounded.
 */
function runHierMachine(
  model: Model,
  container: ElementRecord,
  steps: StateStep[],
  store: Map<string, unknown>,
  performed: PerformedAction[],
  maxCompletion: number,
  rootParallel: boolean,
  tie: TieBreak,
  goOn: number,
): StateRunResult {
  const visited: ElementId[] = [];
  const fired: StateFire[] = [];
  const history = new Map<ElementId, ElementId>();
  const clockRef = { clock: 0 };

  // One region run: the machine itself. A parallel machine root is opened AS the parallel state (`runHierRegion`),
  // which holds the machine's regions and performs them together.
  const r = runHierRegion(model, container.id, container.id, steps, store, performed, visited, fired, history, clockRef, maxCompletion, tie, rootParallel, goOn);
  const leaves = r.leaves ?? [r.leaf];
  const complete = r.complete && r.refused === undefined;

  return {
    visited,
    fired,
    performed,
    valueStore: showPlain(store),
    activeStates: leaves.filter((s): s is ElementId => s !== null),
    finalState: leaves[0] ?? null,
    clock: clockRef.clock,
    complete,
    completionBudgetHit: r.completionBudgetHit,
    ...(r.nextWait === undefined ? {} : { nextWait: r.nextWait }),
    ...undecidedOf(tie),
    ...(r.refused === undefined ? {} : { refused: r.refused, refusals: [r.refused], regionCount: 1 }),
  };
}

/**
 * Drive a single hierarchical region (rooted at `containerId`) against the step
 * sequence. Returns the active leaf, whether the region reached a final state,
 * and whether the completion chase ever ran out of budget.
 *
 * THE FOUR CLOSURES ARE GONE. `fire`, `enterCascade`, `exitTo` and
 * `chaseHierCompletion` used to be mutable closures over this function's stack;
 * they are now `stepConfig` / `enabledTransitions` in `./mc/config.ts` and this
 * function is the DRIVING LOOP over them — it asks what is enabled and takes
 * `[0]`, which is the same first-enabled tie-break it always had (innermost
 * active state first, declaration order within a state). The point is that a
 * checker can now ask the same question and take a different answer, and
 * `test/unit/semantics.mc.differential.test.ts` holds the two to one relation.
 *
 * The run's arrays, store, clock and history map are still this function's to
 * append to: a configuration is a value, and what a step appended to the run
 * comes back beside it.
 *
 * A step into the machine's own root or into a node under an action
 * (`stepOutsideStates`, read against `machineId`), or one with an end across the
 * machine's boundary (`stepAcrossBoundary`), is not taken: the run stops where
 * it stands and takes no step after it ({@link StateRunResult.refused}).
 */
function runHierRegion(
  model: Model,
  machineId: ElementId,
  containerId: ElementId,
  steps: StateStep[],
  store: Map<string, unknown>,
  performed: PerformedAction[],
  visited: ElementId[],
  fired: StateFire[],
  history: Map<ElementId, ElementId>,
  clockRef: { clock: number },
  maxCompletion: number,
  tie: TieBreak,
  rootParallel: boolean,
  goOn: number,
): { leaf: ElementId | null; leaves?: ElementId[]; complete: boolean; completionBudgetHit: boolean; refused?: StateFire; nextWait?: number } {
  const COMPLETION: StepInput = { kind: 'completion' };
  const TIMEOUT: StepInput = { kind: 'timeout' };
  let refused: StateFire | undefined;

  // The run starts from the RUN's store, clock and history. The regions of a parallel state (or machine root) share
  // them: a region sees the store as the previous region left it, within one event (the semantic profile, `regions`).
  openRoot(model, machineId, store, performed);
  const opening = rootParallel
    ? rootConfig(containerId, { store, clock: clockRef.clock, history })
    : initialConfig(model, containerId, { store, clock: clockRef.clock, history });
  let cfg: MachineConfig = opening.config;
  let completionBudgetHit = false;

  /** Take a step: publish its effects into the run, and keep the new config. */
  const apply = (r: { config: MachineConfig; effects: StepEffects }): void => {
    cfg = r.config;
    visited.push(...r.effects.visited);
    // A step fires one transition; the stack it leaves is the config's.
    fired.push(...r.effects.fired.map((f) => ({ ...f, stack: [...r.config.stack] })));
    performed.push(...r.effects.performed);
    // Written back rather than swapped: `valueStore` is the map the caller gets
    // and the next region reads, so it has to be the same object throughout.
    // Nothing in the step relation deletes a key, so setting is enough.
    for (const [k, v] of r.config.store) store.set(k, v);
    clockRef.clock = r.config.clock;
    for (const [k, v] of r.config.history) history.set(k, v);
    enterRegionsIfParallel();
  };

  /*
   * PARALLEL STATE (SysML v2 §7.18.2) — the nested case. A parallel state `p` is entered as a leaf of the outer
   * stack (`enterCascade` does not descend into it); `enterRegionsIfParallel` then enters ALL its regions, in
   * declaration order, each at its own start, and `par` holds one configuration per region. ORDER INSIDE ONE
   * EVENT: one region takes it (`./mc/dispatch`), the first written that has a transition enabled on it, by its first
   * enabled one, and the run says which others missed it. The end of a wait is each region's own: those are offered to
   * every region in declaration order, and each sees the attribute store AS THE PREVIOUS REGION LEFT IT (one shared
   * store, regions applied sequentially — not a simultaneous snapshot). A transition leaving `p`
   * (or an ancestor) exits every region (inner→outer, regions in declaration order, then `p`). An event that
   * enables a region transition AND a transition leaving `p` is not guessed: the run stops there (`refused`).
   */
  /*
   * NESTED PARALLEL STATES. A region whose active stack ends in a parallel state `P` enters P's regions too (`par`
   * of that region, recursively), so the active regions form a TREE. FLATTENED DECLARATION ORDER, the order an
   * event is offered in: a region first, then the regions of the parallel state it ends in (declaration order, each
   * again followed by its own nested regions), then the region's next sibling. A region's own transitions and its
   * nested regions never both take one event (that is refused, as at the top level), so the nested regions simply
   * follow their region. A completion chases the nested regions first, then the region; a nested parallel state
   * completes when all its regions are final; leaving it exits its regions (inner first) before the state.
   */
  type RegNode = { id: ElementId; cfg: MachineConfig; par: ParNode | null };
  type ParNode = { id: ElementId; regs: RegNode[] };
  let par = null as ParNode | null;
  const regionsOf = (n: ParNode): ParConfig => ({
    id: n.id,
    regs: n.regs.map((r) => ({ id: r.id, stack: r.cfg.stack, entryTime: r.cfg.entryTime, ...(r.par === null ? {} : { par: regionsOf(r.par) }) })),
  });
  const regCfg = (rg: { cfg: MachineConfig }): MachineConfig => ({ ...rg.cfg, store: cfg.store, clock: cfg.clock });
  /** Enter the regions of parallel state `top` (held by region `scopeId`), each at its own start, nested ones at once. */
  const enterPar = (top: ElementId, w: Map<string, unknown>, scopeId: ElementId): ParNode => {
    const scope = regionScope(model, scopeId);
    const regs: RegNode[] = [];
    for (const r of parallelRegions(model, top)) {
      visited.push(r.id);
      runStatePhase(model, r.id, 'entry', w, scope, performed);
      runStatePhase(model, r.id, 'do', w, scope, performed);
      if (isParallelState(model, r.id)) {
        // A region that is itself a parallel state: no stack of its own, its substates are regions entered at once.
        const empty: MachineConfig = { regionId: r.id, stack: [], store: w, clock: cfg.clock, entryTime: new Map(), history: new Map() };
        regs.push({ id: r.id, cfg: empty, par: enterPar(r.id, w, top) });
        continue;
      }
      const o = initialConfig(model, r.id, { store: w, clock: cfg.clock });
      visited.push(...o.effects.visited);
      performed.push(...o.effects.performed);
      w.clear();
      for (const [k, v] of o.config.store) w.set(k, v);
      const rg: RegNode = { id: r.id, cfg: o.config, par: null };
      const t = rg.cfg.stack[rg.cfg.stack.length - 1];
      if (t !== undefined && isParallelState(model, t)) rg.par = enterPar(t, w, r.id);
      regs.push(rg);
    }
    return { id: top, regs };
  };
  const enterRegionsIfParallel = (): void => {
    const top = cfg.stack[cfg.stack.length - 1];
    if (top === undefined || !isParallelState(model, top) || par !== null) return;
    const w = new Map(cfg.store);
    par = enterPar(top, w, cfg.regionId);
    cfg = { ...cfg, store: w };
    for (const [k, v] of w) store.set(k, v);
  };
  /** Leave every region of `node` (inner→outer, regions in declaration order, a region's nested regions before the state that holds them). */
  const exitPar = (node: ParNode, scopeId: ElementId, w: Map<string, unknown>): void => {
    const scope = regionScope(model, scopeId);
    for (const rg of node.regs) {
      if (rg.par !== null) exitPar(rg.par, rg.id, w);
      for (let i = rg.cfg.stack.length - 1; i >= 0; i--) runStatePhase(model, rg.cfg.stack[i], 'exit', w, scope, performed);
      runStatePhase(model, rg.id, 'exit', w, scope, performed);
    }
  };
  /** Leave every region; then the caller leaves `p` itself. */
  const exitRegions = (): void => {
    if (par === null) return;
    const w = new Map(cfg.store);
    exitPar(par, cfg.regionId, w);
    cfg = { ...cfg, store: w };
    for (const [k, v] of w) store.set(k, v);
    par = null;
  };
  /** Take one transition of region `rg` (whose path from the machine's stack is `prefix`); `false` (the run stopping) for a step this reading does not take. */
  const stepRegion = (rg: RegNode, choice: EnabledTransition, prefix: readonly ElementId[]): boolean => {
    if (stepOutsideStates(model, machineId, choice.transition) || stepAcrossBoundary(model, machineId, choice.transition)) {
      refused = {
        transitionId: choice.transition.id,
        from: choice.transition.source![0],
        to: choice.transition.target![0],
        trigger: choice.label,
      };
      return false;
    }
    if (rg.par !== null) {
      const w = new Map(cfg.store);
      exitPar(rg.par, rg.id, w);
      rg.par = null;
      cfg = { ...cfg, store: w };
      for (const [k, v] of w) store.set(k, v);
    }
    const r = stepConfig(model, regCfg(rg), choice);
    rg.cfg = r.config;
    cfg = { ...cfg, store: r.config.store };
    visited.push(...r.effects.visited);
    fired.push(...r.effects.fired.map((f) => ({ ...f, stack: [...prefix, rg.id, ...r.config.stack] })));
    performed.push(...r.effects.performed);
    for (const [k, v] of r.config.store) store.set(k, v);
    const top = rg.cfg.stack[rg.cfg.stack.length - 1];
    if (top !== undefined && isParallelState(model, top)) {
      const w = new Map(cfg.store);
      rg.par = enterPar(top, w, rg.id);
      cfg = { ...cfg, store: w };
      for (const [k, v] of w) store.set(k, v);
    }
    return true;
  };
  /**
   * What `input` enables below `depth` of the stack, and a note of each guard it could not decide that comes before the first of
   * them: from a state further in, or written before it.
   */
  const over = new Set<string>();
  const waitKey = (cfgOf: MachineConfig, tr: ElementRecord): string => `${tr.id} ${dueAt(model, cfgOf, tr)}`;
  const offered = (cfgOf: MachineConfig, input: StepInput, depth = cfgOf.stack.length, node: ParNode | null = cfgOf === cfg ? par : null): EnabledTransition[] => {
    const c = stepCandidates(model, node === null ? cfgOf : { ...cfgOf, par: regionsOf(node) }, input);
    // The signal of a wait is sent when it is over (§7.17.8). Where the guard was false then and is true now, the text does not say
    // whether the signal is still there to be accepted: the transition is not taken, and the run says so.
    const late = (e: EnabledTransition): boolean => input.kind === 'timeout' && over.has(waitKey(cfgOf, e.transition));
    for (const e of c.enabled) if (e.level < depth && late(e)) noteLate(model, tie, e.transition);
    const order = (tr: ElementRecord): number => machineRegion(model, cfgOf.regionId).transitions.indexOf(tr);
    // A guard that says something else once the states inside are left is asked before, as this run reads it, and the run says so.
    const early = c.undetermined.filter((u) => u.now === true).map((u): EnabledTransition => ({ transition: u.transition, level: u.level, label: input.kind === 'trigger' ? input.trigger : input.kind === 'completion' ? '' : triggerLabelOf(u.transition) }));
    const enabled = (early.length === 0 ? c.enabled : [...c.enabled, ...early].sort((a, b) => b.level - a.level || order(a.transition) - order(b.transition))).filter((e) => e.level < depth && !late(e));
    const head = enabled[0];
    for (const u of c.undetermined) {
      if (u.level < depth && (head === undefined || u.level > head.level || (u.level === head.level && order(u.transition) <= order(head.transition)))) {
        if (u.why === undefined) noteUndecided(model, tie, u.transition);
        else tie.undecided.set(u.transition.id, `the run is one reading of the text: \`${model.qualifiedName(u.transition.id) || u.transition.id}\` was ${u.now === true ? '' : 'not '}taken by what its guard \`${u.guard}\` says before the states inside are left, and ${u.why}`);
      }
    }
    return enabled;
  };
  /** A trigger-less transition out of the parallel state a node ends in waits until every one of its regions is final. */
  const nodeShapes = (n: ParNode): RegionShape[] => n.regs.map((r) => ({ stack: r.cfg.stack, ...(r.par !== null && r.cfg.stack.length === 0 ? { sub: nodeShapes(r.par) } : {}) }));
  const nodeCompletion = (cfgOf: MachineConfig, node: ParNode | null): EnabledTransition[] =>
    offered(cfgOf, COMPLETION, node === null || regionsAllFinal(model, nodeShapes(node)) ? cfgOf.stack.length : cfgOf.stack.length - 1, node);
  /** Chase region `rg`'s trigger-less transitions to quiescence (same budget as the outer chase): its nested regions first, then the region. */
  const chaseRegion = (rg: RegNode, prefix: readonly ElementId[]): void => {
    for (let n = 0; n < maxCompletion; n++) {
      if (rg.par !== null) {
        for (const nr of rg.par.regs) chaseRegion(nr, [...prefix, rg.id, ...rg.cfg.stack]);
        if (refused !== undefined) return;
      }
      const en = nodeCompletion(regCfg(rg), rg.par);
      if (en.length === 0) return;
      if (!stepRegion(rg, take(en), prefix)) return;
    }
    if (nodeCompletion(regCfg(rg), rg.par).length > 0) completionBudgetHit = true;
  };
  /** Does any region of `node`, at any depth, take `input`? */
  const anyEnabled = (node: ParNode, input: StepInput): boolean =>
    node.regs.some((rg) => offered(regCfg(rg), input, undefined, rg.par).length > 0 || (rg.par !== null && anyEnabled(rg.par, input)));
  /** The regions of `node`, at any depth, that may take `input` by a transition of their own, with where each stands. */
  const takers = (node: ParNode, input: StepInput, prefix: readonly ElementId[]): { rg: RegNode; enabled: EnabledTransition[]; prefix: readonly ElementId[] }[] =>
    node.regs.flatMap((rg) => {
      const enabled = offered(regCfg(rg), input, undefined, rg.par);
      return [...(enabled.length > 0 ? [{ rg, enabled, prefix }] : []), ...(rg.par === null ? [] : takers(rg.par, input, [...prefix, rg.id, ...rg.cfg.stack]))];
    });
  /**
   * Give the event `input` to one region of `node` (`./mc/dispatch`): the first that can take it, or the one {@link RunStateOptions.follow}
   * names a transition of. A region and one inside it that could both take it are not chosen between, as in `offer`.
   */
  const giveToOne = (node: ParNode, input: Extract<StepInput, { kind: 'trigger' }>, prefix: readonly ElementId[]): void => {
    const all = takers(node, input, prefix);
    const above = all.find((t) => t.rg.par !== null && anyEnabled(t.rg.par, input));
    if (above !== undefined) {
      const c = above.enabled[0]!;
      refused = { transitionId: c.transition.id, from: c.transition.source![0], to: c.transition.target![0], trigger: c.label };
      return;
    }
    const want = tie.follow?.[tie.at];
    const taker = all.find((t) => t.enabled.some((e) => e.level === t.enabled[0]!.level && e.transition.id === want)) ?? all[0];
    if (taker === undefined) return;
    const missed = all.filter((t) => t !== taker);
    if (missed.length > 0) {
      const names = (id: ElementId): string => model.qualifiedName(id) || id;
      const known = tie.missed.get(input.trigger) ?? { gave: new Set<string>(), regions: new Set<string>() };
      known.gave.add(names(taker.rg.id));
      for (const m of missed) known.regions.add(names(m.rg.id));
      tie.missed.set(input.trigger, known);
      tie.undecided.set(`event ${input.trigger}`, oneTakesSentence(input.trigger, [...known.regions], [...known.gave]));
    }
    stepRegion(taker.rg, take(taker.enabled), taker.prefix);
  };
  /**
   * Offer `input`, the end of a wait, to the regions of `node` in flattened declaration order. Only the event transitions run here: the
   * completions (trigger-less transitions) follow once EVERY region, at every depth, has taken its event transition
   * (`settle`), the explorer's timing — the regions perform one step together, so a region's completion never
   * shows in the view another region has of the same event.
   */
  const offer = (node: ParNode, input: StepInput, prefix: readonly ElementId[]): void => {
    for (const rg of node.regs) {
      if (refused !== undefined) return;
      const en = offered(regCfg(rg), input, undefined, rg.par);
      if (en.length > 0) {
        // The region leaves the parallel state it ends in (or a state holding it) — unless a nested region would also take it.
        if (rg.par !== null && anyEnabled(rg.par, input)) {
          const c = en[0];
          refused = { transitionId: c.transition.id, from: c.transition.source![0], to: c.transition.target![0], trigger: c.label };
          return;
        }
        stepRegion(rg, take(en), prefix);
      } else if (rg.par !== null) {
        offer(rg.par, input, [...prefix, rg.id, ...rg.cfg.stack]);
      }
    }
  };

  /**
   * The transition to fire out of an enabled list: its head, which is the
   * interpreter's own pick, unless {@link RunStateOptions.follow} names another
   * one at the same — innermost — level. A transition at an outer level is
   * never a candidate: the priority rule beats it, and no run takes it.
   */
  const take = (enabled: readonly EnabledTransition[]): EnabledTransition =>
    tie.follow === undefined
      ? enabled[0]
      : tieBreak(
          tie,
          enabled.filter((e) => e.level === enabled[0].level),
          (e) => e.transition.id,
        );

  /**
   * Take one chosen transition through `stepConfig` — unless it is a step into
   * the machine's own root or a node under an action, or across the machine's
   * boundary, which nothing here reads: then the run stops where it stands
   * (`refused`), and `false` says so.
   */
  const stepOrStop = (choice: EnabledTransition): boolean => {
    if (
      stepOutsideStates(model, machineId, choice.transition) ||
      stepAcrossBoundary(model, machineId, choice.transition)
    ) {
      refused = {
        transitionId: choice.transition.id,
        from: choice.transition.source![0],
        to: choice.transition.target![0],
        trigger: choice.label,
      };
      return false;
    }
    if (hasRegions(choice)) {
      const at = whole();
      noteOrders(tie, par?.id ?? choice.transition.target![0]!, () => ordersOf(model, at, choice.transition.id, (x) => stepOrders(model, at, choice, x)));
    }
    exitRegions();
    apply(stepConfig(model, cfg, choice));
    return true;
  };

  /**
   * Completion transitions of the outer stack. A parallel state's own completion transitions are held back until
   * every one of its regions is at a final state (SysML v2 §7.18.2): it is complete then, not before.
   */
  const outerCompletion = (): EnabledTransition[] => {
    return nodeCompletion(cfg, par);
  };
  /** Does taking `choice` leave the regions of a parallel state, or enter some? */
  const hasRegions = (choice: EnabledTransition): boolean => par !== null || isParallelState(model, cascadeOf(model, choice.transition.target![0]!, cfg.history).at(-1)!);
  /** The machine as it stands, its regions with it. */
  const whole = (): MachineConfig => (par === null ? cfg : { ...cfg, par: regionsOf(par) });
  /** Say where the regions, taking the transitions that need no event until none is due, come to something else in another order. */
  const noteChase = (): void => {
    let at = whole();
    for (let n = 0; at.par !== undefined && n < maxCompletion && !tie.undecided.has(at.par.id); n++) {
      const from = at;
      const orders = ordersOf(model, from, '', (x) => inputOrders(model, from, COMPLETION, x));
      noteOrders(tie, at.par.id, () => orders);
      const o = orders.outcomes[0];
      if (o === undefined || o.fired.length === 0) return;
      at = { ...at, store: o.store, par: regionsAfter(at.par, o) };
    }
  };
  /** The transitions whose change has come, where the machine comes to rest ({@link isChange}). */
  const changed = (): EnabledTransition[] => {
    const labels = new Set(machineRegion(model, cfg.regionId).transitions.filter((tr) => isChange(tr) && cfg.stack.includes(tr.source![0]!)).map(triggerLabelOf));
    for (const trigger of labels) {
      const enabled = offered(cfg, { kind: 'trigger', trigger });
      if (enabled.length > 0) return enabled;
    }
    return [];
  };
  /**
   * Take the transitions that need no event until none is due: those of the regions first, then those out of the states around
   * them, and again, for one of these may enter a parallel state whose regions have some at once. Cut off after
   * `maxCompletion` of the outer ones, or of one region's, and then the run says so: where it stands is not where it comes to
   * rest (plan §3.8).
   */
  const settle = (): void => {
    for (let fires = 0; ; fires++) {
      noteChase();
      if (par !== null) for (const rg of par.regs) if (refused === undefined) chaseRegion(rg, cfg.stack);
      if (refused !== undefined) return;
      const completing = outerCompletion();
      const enabled = completing.length > 0 || tie.follow !== undefined ? completing : changed();
      if (enabled.length === 0) return;
      if (fires >= maxCompletion) {
        completionBudgetHit = true;
        return;
      }
      if (!stepOrStop(take(enabled))) return;
    }
  };

  const fire = (choice: EnabledTransition): void => {
    if (stepOrStop(choice)) settle();
  };

  /** The configuration of the machine and of each region under way. */
  const configs = (): MachineConfig[] => {
    const regions = (node: ParNode): MachineConfig[] => node.regs.flatMap((rg) => [regCfg(rg), ...(rg.par === null ? [] : regions(rg.par))]);
    return [cfg, ...(par === null ? [] : regions(par))];
  };
  /** The next time a wait out of any active state is over. */
  const firstDue = (): number | undefined => configs().map((c) => nextDue(model, c)).reduce((x, y) => (x === undefined || (y !== undefined && y < x) ? y : x), undefined);
  /** Keep the waits that are over and not taken: their signal has been sent. */
  const passWaits = (): void => {
    for (const c of configs()) for (const tr of waitsOver(model, c)) over.add(waitKey(c, tr));
  };
  /**
   * Take the transitions whose wait is over at the time the clock stands at, innermost first, as many as there are. In a
   * parallel state they are offered to the regions as an event is: one that leaves the state (or one holding it) while a
   * region's is over too is not chosen between (the run stops, `refused`).
   */
  const expire = (): void => {
    for (let k = 0; refused === undefined; k++) {
      const enabled = offered(cfg, TIMEOUT);
      const within = par !== null && anyEnabled(par, TIMEOUT);
      if (enabled.length === 0 && !within) return passWaits();
      if (k >= maxCompletion) {
        completionBudgetHit = true;
        return;
      } else if (enabled.length > 0 && within) {
        const c = enabled[0];
        refused = { transitionId: c.transition.id, from: c.transition.source![0], to: c.transition.target![0], trigger: c.label };
      } else if (enabled.length > 0) {
        fire(take(enabled));
      } else {
        noteOrders(tie, par!.id, () => ordersOf(model, whole(), 'after', (x) => inputOrders(model, whole(), TIMEOUT, x)));
        offer(par!, TIMEOUT, cfg.stack);
        if (refused === undefined) settle();
      }
    }
  };

  if (cfg.stack.length === 0) return { leaf: null, complete: false, completionBudgetHit: false };
  const first = cfg.stack.at(-1)!;
  if (isParallelState(model, first)) noteOrders(tie, first, () => ordersOf(model, cfg, 'enter', (x) => entryOrders(model, cfg, x)));
  apply(opening);
  settle();

  for (const step of steps) {
    // A run stopped at a step it does not take takes none after it.
    if (refused !== undefined) break;
    if (isTimedStep(step)) {
      // Time passes: the clock stands at each time a wait is over before it goes on, and what a transition taken there enters
      // begins its own waits then. Two advances are the one of both together.
      const until = cfg.clock + Math.max(0, step.advance);
      for (let instants = 0; ; instants++) {
        expire();
        const next = refused !== undefined ? undefined : firstDue();
        if (next === undefined || next > until) break;
        if (instants >= MAX_INSTANTS) {
          tie.undecided.set(containerId, `the clock was to go on to ${until}, and at ${cfg.clock}, after ${MAX_INSTANTS} times at which a wait was over, the run was stopped`);
          break;
        }
        cfg = { ...cfg, clock: next };
      }
      cfg = { ...cfg, clock: until };
      clockRef.clock = cfg.clock;
    } else {
      const input: StepInput = { kind: 'trigger', trigger: step };
      const enabled = offered(cfg, input);
      if (par === null) {
        if (enabled.length > 0) fire(take(enabled));
      } else if (enabled.length > 0) {
        // The event leaves the parallel state (or an enclosing one) — unless a region would also take it, which is a
        // priority the specification does not settle for this reading: the run stops here instead of choosing.
        if (anyEnabled(par, input)) {
          const c = enabled[0];
          refused = { transitionId: c.transition.id, from: c.transition.source![0], to: c.transition.target![0], trigger: c.label };
        } else {
          fire(take(enabled));
        }
      } else {
        noteOrders(tie, par.id, () => ordersOf(model, whole(), `on ${step}`, (x) => inputOrders(model, whole(), input, x)));
        if (goesToOne(step)) giveToOne(par, input, cfg.stack); else offer(par, input, cfg.stack);
        if (refused === undefined) settle();
      }
      // A wait that was over while its guard was false, which the event has made true.
      if (refused === undefined) void (offered(cfg, TIMEOUT), par !== null && anyEnabled(par, TIMEOUT));
    }
  }

  for (let waits = 0; waits < goOn && refused === undefined && !completionBudgetHit; waits++) {
    const next = firstDue();
    if (next === undefined) break;
    cfg = { ...cfg, clock: next };
    clockRef.clock = next;
    expire();
  }
  const due = refused === undefined && !completionBudgetHit ? firstDue() : undefined;
  const nextWait = due === undefined ? {} : { nextWait: due };
  const ended = machineEnded(model, machineId, cfg.stack, par !== null && rootParallel ? nodeShapes(par) : undefined);
  if (ended && refused === undefined) endRoot(model, machineId, store, performed);
  if (par !== null) {
    const leavesOf = (n: ParNode): ElementId[] => n.regs.flatMap((rg) => (rg.par !== null ? leavesOf(rg.par) : [leafOf(rg.cfg) ?? rg.id]));
    const leaves = leavesOf(par);
    return { leaf: leaves[0] ?? null, leaves, complete: ended, completionBudgetHit, ...nextWait, ...(refused === undefined ? {} : { refused }) };
  }
  const leaf = leafOf(cfg);
  return { leaf, complete: ended, completionBudgetHit, ...nextWait, ...(refused === undefined ? {} : { refused }) };
}

/* ─────────────────────────── binding propagation ─────────────────────── */

/** The values bindings hold equal, of every member of a binding class that has one ({@link propagateValues}, without item flows). */
export function propagateBindings(model: Model): Map<ElementId, unknown> {
  const values = propagateValues(model, { flows: false });
  const out = new Map<ElementId, unknown>();
  for (const members of bindingEquivalenceClasses(model)) for (const id of members) if (values.has(id)) out.set(id, values.get(id));
  return out;
}

/* ─────────────────────────── model evaluation ────────────────────────── */

/** The result of a whole-model value + constraint evaluation. */
export interface ModelEvaluation {
  /** featureId → evaluated value (only features with a determined value). */
  values: Map<ElementId, unknown>;
  /** Constraint/requirement satisfaction results. */
  constraints: ConstraintCheck[];
}

/**
 * The value of every feature that has one ({@link propagateValues}, without what an item flow would carry), and the
 * verdict of every constraint and requirement.
 */
export function evaluateModel(model: Model): ModelEvaluation {
  const reading = valuesAtStart(model);
  return { values: propagateValues(model, { flows: false }), constraints: elementsBack(reading, withheldChecks(reading, checkConstraints(reading))) };
}

/* ─────────────────────────── model execution ─────────────────────────── */

/** A behavior that was run by {@link executeModel}, with its trace. */
export interface BehaviorTrace {
  /** Element id of the behavior (ActionDefinition/Usage or StateDefinition/Usage). */
  behaviorId: ElementId;
  /** Kind of behavior run. */
  kind: 'action' | 'state';
  /** Declared name of the behavior (empty when anonymous). */
  name: string;
  /** The action-flow result (present when `kind === 'action'`). */
  action?: ExecutionTrace;
  /** The state-machine result (present when `kind === 'state'`). */
  state?: StateRunResult;
}

/** Consolidated whole-model execution result. */
export interface ModelExecution {
  /** featureId → value, from full connector/binding propagation + expressions. */
  values: Map<ElementId, unknown>;
  /** Traces of every top-level behavior that was run. */
  traces: BehaviorTrace[];
  /** Constraint/requirement satisfaction results. */
  constraints: ConstraintCheck[];
}

/**
 * Execute the whole model: run every top-level behavior (action flow / state
 * machine), propagate connector & binding values ({@link propagateValues}) and
 * evaluate feature/expression values, and check all constraints. Returns a
 * consolidated `{ values, traces, constraints }`.
 */
export function executeModel(model: Model): ModelExecution {
  if (hasOtherNames(model)) return inItsNames(model, executeModel);
  model = valuesAtStart(model);
  // Values: full connector/binding propagation overlaid with expression eval.
  const values = propagateValues(model);

  const traces: BehaviorTrace[] = [];
  for (const el of model.all()) {
    if (!isTopLevelBehavior(model, el) && !isOutermostMachine(model, el)) continue;
    if ((el.eClass === 'ActionDefinition' || el.eClass === 'ActionUsage' || isLoopNode(el)) && hasFlow(model, el)) {
      traces.push({
        behaviorId: el.id,
        kind: 'action',
        name: el.declaredName ?? '',
        action: runActionFlow(model, el.id),
      });
    } else if (
      isStateEl(el) &&
      ownsStateMachine(model, el)
    ) {
      traces.push({
        behaviorId: el.id,
        kind: 'state',
        name: el.declaredName ?? '',
        state: runStateMachine(model, el.id, []),
      });
    }
  }

  return { values, traces, constraints: elementsBack(model, withheldChecks(model, checkConstraints(model))) };
}

/* ─────────────────────── unified behavior execution ──────────────────── */

/** One step of a {@link BehaviorExecution} (action node or state lifecycle). */
export interface BehaviorStep {
  id: ElementId;
  name: string;
  kind: string;
  /** Effect note (assignment / accept / send / loop / state phase). */
  note?: string;
  /** Composite/call sub-behavior lifecycle marker (action kind). */
  event?: 'enter' | 'exit';
  /** Nesting depth (composite recursion, or nested-state depth). */
  depth?: number;
  /** State lifecycle phase, for performed behaviors (state kind). */
  phase?: 'entry' | 'do' | 'exit';
}

/**
 * The unified result of {@link executeBehavior} — a single shape covering both
 * action-flow and state-machine execution.
 */
export interface BehaviorExecution {
  /** Which interpreter ran. */
  kind: 'action' | 'state';
  /** Element id of the executed behavior. */
  behaviorId: ElementId;
  /** Declared name (empty when anonymous). */
  name: string;
  /** The step trace (nodes / sub-behavior markers, or visited states + phases). */
  steps: BehaviorStep[];
  /** The value store after execution (feature name → value). Where `unfinished` is set, the one the run stopped with. */
  valueStore: Map<string, unknown>;
  /** Active leaf states (state kind, one per concurrent region). */
  activeStates?: ElementId[];
  /** Final state after the run (state kind). */
  finalState?: ElementId | null;
  /** Discrete clock after a timed run (state kind). */
  clock?: number;
  /** Reached completion (a DoneNode / final states + join). False for a run that was cut off. */
  complete: boolean;
  /** Why the run did not go to its end, where it did not: what an action left out, or where a machine was stopped or not started. */
  unfinished?: string[];
  /** The underlying action-flow trace (kind === 'action'). */
  action?: ExecutionTrace;
  /** The underlying state-machine result (kind === 'state'). */
  state?: StateRunResult;
}

/** Options for {@link executeBehavior}. */
export interface ExecuteBehaviorOptions extends RunActionOptions {
  /**
   * Driving steps for a state machine (named triggers and/or {@link TimedStep}
   * time advances). When omitted, the machine is offered each distinct trigger of
   * its transitions once, before any time passes, and then goes on from wait to
   * wait ({@link RunStateOptions.goOn}, at most {@link REPORTED_WAITS} times).
   */
  triggers?: StateStep[];
  /** Completion-transition chasing bound (state kind). */
  maxCompletion?: number;
}

const unfinished = (why: string[]): { unfinished?: string[] } => (why.length > 0 ? { unfinished: why } : {});

/**
 * Unified behavior entry point: dispatch `id` to the action-flow or
 * state-machine interpreter based on the element (a State* with transitions →
 * state machine; an Action* / composite with a flow → action flow) and return a
 * single {@link BehaviorExecution}. The fuller semantics apply throughout:
 * composite/call recursion and item-flow data passing for actions; hierarchical,
 * orthogonal and timed execution for state machines.
 */
export function executeBehavior(
  model: Model,
  id: ElementId,
  opts: ExecuteBehaviorOptions = {},
): BehaviorExecution {
  if (hasOtherNames(model)) return inItsNames(model, executeBehavior, id, opts);
  model = valuesAtStart(model);
  const el = model.get(id);
  if (!el) {
    return { kind: 'action', behaviorId: id, name: '', steps: [], valueStore: new Map(), complete: false };
  }

  const isActionEl = el.eClass === 'ActionDefinition' || isActionNode(el);
  // A state is run as one whatever it holds itself: what it holds may all be inherited (`exhibit state st : D;`).
  const stateLike = isStateEl(el);
  const actionLike = isActionEl && hasFlow(model, el);

  const runAsState = stateLike || (!actionLike && hasStateMachine(model, el));
  if (runAsState) {
    const triggers = opts.triggers ?? discoverTriggers(model, id);
    const res = runStateMachine(model, id, triggers, {
      store: opts.store,
      maxCompletion: opts.maxCompletion,
      ...(opts.triggers === undefined ? { goOn: REPORTED_WAITS } : {}),
    });
    const steps: BehaviorStep[] = [];
    res.visited.forEach((sid, i) => {
      steps.push({
        id: sid,
        name: effectiveNameOf(model, model.require(sid)) ?? '',
        kind: 'StateUsage',
        note: i === 0 ? 'initial' : 'enter',
      });
    });
    for (const p of res.performed) {
      steps.push({ id: p.actionId, name: p.name, kind: 'behavior', phase: p.phase, note: p.phase });
    }
    return {
      kind: 'state',
      behaviorId: id,
      name: el.declaredName ?? '',
      steps,
      valueStore: res.valueStore,
      activeStates: res.activeStates,
      finalState: res.finalState,
      clock: res.clock,
      complete: runComplete(res),
      ...unfinished([
        ...(res.unopened !== undefined ? [res.unopened] : []),
        ...(res.unopened === undefined && res.visited.length === 0 ? [`${model.qualifiedName(id) || id} holds no state, of its own or from what it is of, so there is none to open in and nothing was run`] : []),
        ...(res.refusals ?? []).map((f) => refusedStepSentence(model, id, f.transitionId, { stopped: res.refusals!.length, of: res.regionCount ?? 1 })),
        ...(res.completionBudgetHit === true ? [cutOffSentence(Math.max(0, opts.maxCompletion ?? MAX_COMPLETION))] : []),
        ...(res.undecided ?? []),
        ...(opts.triggers === undefined && res.nextWait !== undefined ? [waitsLeftSentence(res.nextWait)] : []),
      ]),
      state: res,
    };
  }

  const trace = runActionFlow(model, id, opts);
  return {
    kind: 'action',
    behaviorId: id,
    name: el.declaredName ?? '',
    steps: trace.steps,
    valueStore: trace.valueStore,
    complete: trace.complete,
    ...unfinished(trace.unread ?? []),
    action: trace,
  };
}

/**
 * The distinct events a machine's transitions wait for, in the order they are written: what every run nobody drives offers it.
 * Its own region's (`machineRegion`): a nested `state def`'s are no event of the outer machine's run. A wait is none: time ends it.
 */
export function discoverTriggers(model: Model, stateId: ElementId): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of machineRegion(model, stateId).descendants) {
    if (e.eClass !== 'TransitionUsage') continue;
    const t = e.attrs.trigger;
    if (typeof t !== 'string' || t.trim() === '' || seen.has(t)) continue;
    if (afterDuration(e) !== undefined || /^\s*after\s*\(/.test(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/** A state in the text: `state def`, `state`, `exhibit state`. */
const isStateEl = (el: ElementRecord): boolean => el.eClass === 'StateDefinition' || el.eClass === 'StateUsage' || el.eClass === 'ExhibitStateUsage';

/** A behavior is top-level when it is not nested inside another behavior. */
function isTopLevelBehavior(model: Model, el: ElementRecord): boolean {
  const BEHAVIOR = new Set([
    'ActionDefinition',
    'ActionUsage',
    'WhileLoopActionUsage',
    'ForLoopActionUsage',
    'StateDefinition',
    'StateUsage',
    'ExhibitStateUsage',
  ]);
  if (!BEHAVIOR.has(el.eClass)) return false;
  return !model.ancestors(el.id).some((a) => BEHAVIOR.has(a.eClass));
}

/** Does this action contain any control/flow structure worth simulating? */
function hasFlow(model: Model, el: ElementRecord): boolean {
  return isLoopNode(el) || model
    .descendants(el.id)
    .some((d) => isStepEdge(d) || isControlNode(d.eClass) || isLoopNode(d));
}

/** Does this state contain any transition worth simulating? */
function hasStateMachine(model: Model, el: ElementRecord): boolean {
  return model.descendants(el.id).some((d) => d.eClass === 'TransitionUsage');
}

/**
 * Does this state's OWN region hold a transition — the containment `runRegion`
 * runs over, stopping at a nested `state def`, which is a machine of its own?
 * `isSimulatable` (`./simulate`) reads the same, so the report and the
 * Simulation tab name the same machines.
 */
function ownsStateMachine(model: Model, el: ElementRecord): boolean {
  return machineRegion(model, el.id).descendants.some((d) => d.eClass === 'TransitionUsage');
}

/**
 * A state machine no other machine holds, though a behaviour does: a `state
 * def` whose only content is a nested `state def` is not a machine, and the
 * nested definition — which is — was reported by nothing. It is reported now,
 * as the Simulation tab lists it (`outermostSimulatable`); one inside an
 * action, or inside a machine whose region stops at it, is still not.
 */
function isOutermostMachine(model: Model, el: ElementRecord): boolean {
  if (!isStateEl(el) || !ownsStateMachine(model, el)) return false;
  return !model
    .ancestors(el.id)
    .some(
      (a) =>
        a.eClass === 'ActionDefinition' ||
        a.eClass === 'ActionUsage' ||
        isLoopNode(a) ||
        (isStateEl(a) && ownsStateMachine(model, a)),
    );
}
