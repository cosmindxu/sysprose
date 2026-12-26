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
import { pathValuesNested } from './path-values';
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
import { bindingEquivalenceClasses, convertInto, propagateValues } from './connectors';
import { effectiveFeatures, effectiveNameOf } from './inheritance';
import { isRunScope, withNames, type RunScope } from './run-scope';
// The step relation and the primitives it is built from. They were lifted out
// of this file so a checker can ask what is enabled without firing it (plan
// §3.8); the interpreter imports them back and takes the FIRST enabled
// transition, which is the tie-break it always had.
import { rootConfig, regionsAllFinal } from './mc/parallel';
import {
  SUCCESSION_KINDS,
  advanceClock,
  afterDuration,
  dwellTicks,
  dwellWhyNot,
  timeTriggerLabel,
  assignedPath,
  regionDwellRefusal,
  applyAssignment,
  applyTransitionEffect,
  EffectNotApplied,
  loopUnread,
  isStoredLoop,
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
  isCompletion,
  isHistoryComposite,
  isHistoryPseudostate,
  isParallelState,
  parallelRegions,
  entryControlEdges,
  isRegionNode,
  isTruthy,
  leafOf,
  literalValueOf,
  machineRegion,
  outsideStatesSentence,
  regionScope,
  runStatePhase,
  seedStore,
  stepAcrossBoundary,
  stepConfig,
  stepOutsideStates,
  strAttr,
  triggerEquals,
  type EnabledTransition,
  type MachineConfig,
  type StepEffects,
  type StepInput,
} from './mc/config';
import { machineHolding } from './mc/explore';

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
  model = pathValuesNested(model);
  const action = model.get(actionId);
  const valueStore = new Map<string, unknown>();
  const valueById = new Map<ElementId, unknown>();
  if (!action) {
    return { steps: [], edgesFired: [], complete: false, valueStore, valueById, iterations: 0, depth: 0 };
  }

  const budget = Math.max(1, opts.maxSteps ?? 10000);
  const maxDepth = Math.max(0, opts.maxDepth ?? 32);

  // Seed the value store from literal feature values, then caller overrides.
  seedStore(model, action, valueStore, opts.store);
  seedStoreById(model, action, valueById);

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
    given: new Set(opts.store instanceof Map ? opts.store.keys() : Object.keys(opts.store ?? {})),
  };

  const res = walkActionFlow(ctx, actionId, 0);
  return {
    steps: res.steps,
    edgesFired: res.edgesFired,
    complete: res.complete && ctx.unread.length === 0,
    ...(ctx.unread.length > 0 ? { unread: ctx.unread } : {}),
    valueStore,
    valueById,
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
  /** The names the caller of the run gave a value. */
  given: ReadonlySet<string>;
}

/** Result of walking one (sub-)flow. */
interface WalkResult {
  steps: ExecutionStep[];
  edgesFired: ElementId[];
  complete: boolean;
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
  // A loop or an `if` run by itself or by who performs it (`perform a;` of `action a loop { … }`): its body goes round, and is no
  // list of steps to walk once.
  if (runsItsBody(action)) {
    ctx.stepCount++;
    const eff = executeNode(model, action, valueStore, combinedScope(model, action), passesOf(ctx));
    ctx.iterations += eff.iterations;
    if (eff.unread !== undefined) ctx.unread.push(eff.unread);
    return { steps: [{ id: action.id, name: action.declaredName ?? '', kind: action.eClass, ...(depth > 0 ? { depth } : {}), ...(eff.note !== undefined ? { note: eff.note } : {}) }], edgesFired: [], complete: true };
  }

  // 1. Flow nodes (declaration order), EXCLUDING nodes nested inside a loop or
  //    inside a COMPOSITE sub-action (those execute internally on recursion).
  const allFlow = model.descendants(actionId).filter(isFlowNode);
  const loopNodes = allFlow.filter(isLoopNode);
  const compositeNodes = allFlow.filter((n) => n.id !== actionId && ownsSubFlow(model, n));
  const inside = new Set<ElementId>();
  for (const loop of loopNodes) for (const d of model.descendants(loop.id)) inside.add(d.id);
  // An `if c { … } else { … }` runs its own branches (executeNode), so its members are not top-level nodes either.
  for (const n of allFlow) if (n.eClass === 'IfActionUsage' && strAttr(n, 'condition') !== undefined) for (const d of model.descendants(n.id)) inside.add(d.id);
  for (const comp of compositeNodes) for (const d of model.descendants(comp.id)) inside.add(d.id);
  // A definition written in the action is no step of it: it runs where a step is of it.
  for (const d of model.descendants(actionId)) if (d.eClass.endsWith('Definition')) for (const x of model.descendants(d.id)) inside.add(x.id);
  const nodeList = allFlow.filter((n) => !inside.has(n.id));
  const nodeIds = new Set(nodeList.map((n) => n.id));
  const declIndex = new Map<ElementId, number>();
  nodeList.forEach((n, i) => declIndex.set(n.id, i));

  // 2. Succession edges connecting those (top-level) nodes.
  const successions = model
    .descendants(actionId)
    .filter(isStepEdge)
    .map((e) => {
      if (e.attrs.successionFlow !== true) return e;
      // `succession flow a.o to b.i;` orders the steps its two pins belong to (§7.16.1).
      const stepOf = (pin: ElementId | undefined): ElementId | undefined => {
        for (let at = pin; at !== undefined && at !== actionId; at = model.get(at)?.ownerId ?? undefined) if (nodeIds.has(at)) return at;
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
      if (e.ownerId === actionId && e.attrs.successionFlow !== true && e.attrs.payload === undefined) {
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

  // 3. Parallel-group tagging (fork → branches up to the syncing join).
  const groupOf = computeParallelGroups(model, nodeList, outgoing, declIndex);

  // 4. Item/object flows internal to this action (pin-directional data passing).
  const flows = itemFlowsWithin(model, actionId, nodeIds);
  const scope = combinedScope(model, action);
  propagateFlows(ctx, flows, scope);

  // 5. Token walk.
  const arrived = new Map<ElementId, number>();
  const guardOf = new Map<ElementId, string>();
  const steps: ExecutionStep[] = [];
  const edgesFired: ElementId[] = [];
  let doneReached = false;

  const byDecl = (a: ElementId, b: ElementId): number =>
    (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0);

  const active: ElementId[] = [];
  const initials = nodeList.filter((n) => n.eClass === 'InitialNode');
  if (initials.length) for (const n of initials) active.push(n.id);
  else {
    for (const id of nodeIds) if ((indeg.get(id) ?? 0) === 0) active.push(id);
    // Steps that change something, with no order stated between them (SysML v2 §7.17.2: they may overlap): run in the order
    // written, which the text does not give.
    const loose = active.filter((id) => /^(Assignment|If|WhileLoop|ForLoop|Send|Accept)ActionUsage$/.test(model.get(id)!.eClass));
    if (loose.length > 1) ctx.unread.push(`${loose.length} steps that change or exchange something have no order stated between them, so they were run in the order written, which is one of several`);
  }

  while (active.length && ctx.stepCount < ctx.budget) {
    active.sort(byDecl);
    const id = active.shift()!;
    const el = model.get(id)!;
    ctx.stepCount++;

    const step: ExecutionStep = { id, name: el.declaredName ?? '', kind: el.eClass };
    if (depth > 0) step.depth = depth;
    const grp = groupOf.get(id);
    if (grp !== undefined) step.parallelGroup = grp;
    const g = guardOf.get(id);
    if (g !== undefined) step.guard = g;

    // Node effect against the value store (assignment / accept / send / loop).
    // What a loop with a name leaves in its features is read by their path (`a.k`), as any step's.
    const leaveLoop = isLoopNode(el) && el.declaredName !== undefined && valuesOf(model, el).size > 0 ? enterBehavior(ctx, scope, el, el) : undefined;
    const eff = executeNode(model, el, valueStore, scope, passesOf(ctx));
    leaveLoop?.();
    ctx.iterations += eff.iterations;
    if (eff.unread !== undefined) ctx.unread.push(eff.unread);
    if (eff.note !== undefined) step.note = eff.note;
    steps.push(step);

    // COMPOSITE / CALL action: recurse into the sub-behavior (depth-bounded,
    // cycle-safe), wrapping its steps in enter/exit markers.
    const subId = subBehaviorOf(model, el);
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
      seedStoreById(model, subEl, valueById);
      const leave = enterBehavior(ctx, scope, el, subEl);
      const sub = walkActionFlow(ctx, subId, depth + 1);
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

    if (el.eClass === 'DoneNode') {
      doneReached = true;
      active.length = 0; // terminate this (sub-)flow at a DoneNode
      break;
    }

    // Determine which outgoing edges fire.
    const outs = outgoing.get(id) ?? [];
    let firing: ElementRecord[];
    const here = `${el.declaredName ?? `the unnamed ${el.eClass}`}`;
    const open = outs.filter((e) => hasGuard(e) && guardVerdictStore(e, valueStore, scope) === 'undetermined');
    const waits = outs.find((e) => strAttr(e, 'trigger') !== undefined || strAttr(e, 'timeTrigger') !== undefined || strAttr(e, 'effect') !== undefined);
    if (waits !== undefined) {
      ctx.unread.push(`${here}: a step after it waits for a trigger or has an effect, which an action is not run with, so nothing after it was run`);
      firing = [];
    } else if (open.length > 0) {
      ctx.unread.push(`${here}: the guard \`${String(open[0]!.attrs.guard)}\` did not evaluate to true or false, so nothing after it was run`);
      firing = [];
    } else if (el.eClass === 'DecisionNode' || el.eClass === 'IfActionUsage') {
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
      const target = model.get(t)!;
      if (target.eClass === 'JoinNode') {
        arrived.set(t, (arrived.get(t) ?? 0) + 1);
        if ((arrived.get(t) ?? 0) >= (indeg.get(t) ?? 0)) active.push(t);
      } else {
        active.push(t);
      }
    }
  }

  // Steps that nothing leads to, beside a start: they are performed too (§7.17.2, a composite step is part of its action),
  // at a time the text does not give. They were left out, and the run said it was complete.
  if (initials.length > 0) {
    const ran = new Set(steps.map((s) => s.id));
    const apart = nodeList.filter((n) => (indeg.get(n.id) ?? 0) === 0 && n.eClass !== 'InitialNode' && n.eClass !== 'DoneNode' && !ran.has(n.id));
    if (apart.length > 0) ctx.unread.push(`${apart.map((n) => n.declaredName ?? `the unnamed ${n.eClass}`).slice(0, 3).join(', ')}${apart.length > 3 ? ` and ${apart.length - 3} more` : ''}: nothing in the text leads to ${apart.length === 1 ? 'it' : 'them'} from the start, so ${apart.length === 1 ? 'it was' : 'they were'} not run`);
  }

  const complete = doneReached || active.length === 0;
  const spent = `the run was still going at the step budget (${ctx.budget}), so where it ends was not reached`;
  if (!complete && !ctx.unread.includes(spent)) ctx.unread.push(spent);
  return { steps, edgesFired, complete };
}

/* ─────────────────────── action-flow node effects ────────────────────── */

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
}

/** What is left of the step budget of the walk, for the loops of the step it stands at. */
function passesOf(ctx: WalkContext): Passes {
  const of = Math.max(0, Math.min(ctx.budget - ctx.stepCount, 100000));
  return { left: of, of };
}

/** Result of a single node's effect on the value store. */
interface NodeEffect {
  iterations: number;
  note?: string;
  /** The form was not run, and why. */
  unread?: string;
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
  switch (el.eClass) {
    case 'AssignmentActionUsage': {
      const path = assignedPath(el);
      if (path !== undefined) return { iterations: 0, unread: `\`assign ${path} := …\` changes a feature of another element, and this run keeps values by the names of its own` };
      const note = applyAssignment(el, store, scope);
      if (note === undefined) {
        // What it names has no value from here on: the one it had is not what the text gives it.
        const target = unquoteName(strAttr(el, 'target') ?? strAttr(el, 'referent') ?? el.declaredName);
        if (target !== undefined && target !== '') store.set(target, undefined);
        return { iterations: 0, unread: `the value assigned to ${target ?? 'a feature'} could not be worked out, so nothing that reads it after is decided` };
      }
      return { iterations: 0, note };
    }
    case 'AcceptActionUsage': {
      const waits = strAttr(el, 'waitsFor');
      if (waits !== undefined) return { iterations: 0, unread: `\`accept ${waits}\` waits for a time or a change (SysML v2 §7.17.8), and this run has no clock` };
      const what = strAttr(el, 'payload') ?? strAttr(el, 'message') ?? el.declaredName ?? '';
      // Optionally bind the accepted payload into the store when a value given.
      // The parser stores a literal value as a number or boolean, not a string,
      // so read the attribute raw: `evalStr` passes non-strings through.
      const val = el.attrs.value ?? undefined;
      if (what && val !== undefined) {
        const v = evalStr(val, store, scope);
        if (v !== undefined) store.set(what, v);
      }
      return { iterations: 0, note: `accept ${what}`.trim() };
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
      const v = evalStr(cond, store, scope);
      const label = el.declaredName ?? `if ${cond}`;
      if (v !== true && v !== false) return { iterations: 0, unread: `${label}: the condition \`${cond}\` did not evaluate to true or false, so neither branch was run` };
      const branch = bodyOf(model, model.children(el.id).filter((c) => (c.attrs.ifBranch === 'else') === (v === false)));
      const left = runBody(model, el, branch, store, scope, budget);
      return { iterations: 0, note: `if ${cond} → ${v ? 'then' : 'else'}`, ...(left !== undefined ? { unread: left } : {}) };
    }
    case 'WhileLoopActionUsage':
    case 'ForLoopActionUsage': {
      const r = runLoop(model, el, store, scope, budget);
      return { iterations: r.iterations, note: `loop ×${r.iterations}`, ...(r.unread !== undefined ? { unread: r.unread } : {}) };
    }
    default:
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

/** The statements of a body, where it is one action with a declaration of its own (`loop action a { … }`) those of the action. */
function bodyOf(model: Model, members: readonly ElementRecord[]): readonly ElementRecord[] {
  const own = members.filter((c) => !isRelationship(c.eClass) && c.eClass !== 'Documentation' && c.eClass !== 'Comment');
  const named = own.length === 1 && own[0]!.attrs.asBody === true ? own[0]! : undefined;
  return named === undefined || callTargetOf(model, named) !== undefined ? members : model.children(named.id);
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
  const body = bodyOf(model, model.children(loop.id));
  let iters = 0;
  const untold = loopUnread(model, loop);
  if (untold !== undefined) return { iterations: 0, unread: `${label}: ${untold}, so it was not run` };

  const capped = (n: number) => ({ iterations: n, unread: `${label}: the loop was still running at the step budget (${budget.of}), so where it ends was not reached` });
  /** One pass per item: `count` of them, the `k`-th being `item(k)`. */
  const forEach = (name: string, count: number, item: (k: number) => unknown): { iterations: number; unread?: string } => {
    for (let k = 0; k < count; k++) {
      if (budget.left <= 0) return capped(iters);
      budget.left--;
      store.set(name, item(k));
      const left = runBody(model, loop, body, store, scope, budget);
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
    const left = runBody(model, loop, body, store, scope, budget);
    iters++;
    if (left !== undefined) return { iterations: iters, unread: left };
    if (until !== undefined) {
      const done = evalStr(until, store, scope);
      if (done === true) break;
      if (done !== false) return { iterations: iters, unread: `${label}: the condition \`${until}\` did not evaluate to true or false` };
    }
  }
  return { iterations: iters };
}

/**
 * Run the statements of an `if` branch or a loop body once, in the order written. Each does what it does as a step of an action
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
  if (body.some((c) => isStepEdge(c) && (at.get(c.source?.[0] ?? '') ?? -1) > (at.get(c.target?.[0] ?? '') ?? body.length))) {
    return `the steps in ${here} are ordered against the order they are written in, which this run does not follow inside a branch or a loop`;
  }
  if (body.some((c) => c.eClass === 'TransitionUsage' || c.eClass === 'DecisionNode' || c.eClass === 'ForkNode')) {
    return `${here} holds a decision or a fork, and a branch or a loop is run here as a plain list of steps`;
  }
  for (const stmt of body) {
    if (isLoopNode(stmt) && stmt.declaredName !== undefined && valuesOf(model, stmt).size > 0) return `${stmt.declaredName} in ${here} is a loop with features of its own, which this run does not keep inside a branch or a loop`;
    if (isStoredLoop(stmt)) return `${stmt.declaredName ?? 'a loop'}: ${STORED_LOOP}`;
    if (stmt.eClass === 'ActionUsage' || stmt.eClass === 'PerformActionUsage') {
      if (subBehaviorOf(model, stmt) !== undefined) return `${stmt.declaredName ?? 'an unnamed action'} in ${here} has steps of its own, which this run does not follow inside a branch or a loop`;
      continue;
    }
    if (!isFlowNode(stmt)) continue;
    const done = executeNode(model, stmt, store, scope, budget);
    if (done.unread !== undefined) return done.unread;
  }
  return undefined;
}

/** The features `behavior` has of its own or inherits that hold a value, by name. */
function valuesOf(model: Model, behavior: ElementRecord): Map<string, ElementRecord> {
  const out = new Map<string, ElementRecord>();
  for (const f of effectiveFeatures(model, behavior.id)) {
    const name = f.declaredName ?? effectiveNameOf(model, f);
    if (name === undefined || out.has(name) || f.attrs.isLibrary === true || !isUsage(f.eClass)) continue;
    if (isActionNode(f) || isControlNode(f.eClass) || f.eClass === 'ConstraintUsage') continue;
    out.set(name, f);
  }
  return out;
}

/**
 * Hand the store over to `sub`, what the step `step` performs, and give back the function that hands it back. The run
 * keeps values by name, and a name may mean one feature in the caller and another in `sub`: while `sub` runs, such a
 * name is the one of `sub`, with the value the step gives it (`action f : F { in k = 5; }`), a flow brings it or `sub`
 * states. After it, the name is the caller's again, and what `sub` left in its features is read by their path (`f.o`).
 */
function enterBehavior(ctx: WalkContext, around: RunScope, step: ElementRecord, sub: ElementRecord): () => void {
  const { model, valueStore: store, valueById } = ctx;
  const inner = combinedScope(model, sub);
  const own = valuesOf(model, sub);
  const pins = step.id === sub.id ? own : valuesOf(model, step);
  const same = (a: ElementRecord, b: ElementRecord): boolean => inner.isA(a, b.id) || inner.isA(b, a.id);
  /** Does the name mean one thing around the step and another in it? */
  const parted = (name: string): boolean => {
    const b = inner.feature(name);
    if (b === undefined) return false;
    const a = around.feature(name);
    if (around.locals?.has(name) === true) return true;
    return a === undefined ? own.has(name) && !ctx.given.has(name) : !same(a, b);
  };
  const values = new Map<string, unknown>();
  for (const [name, f] of own) {
    const pin = pins.get(name);
    if (pin !== undefined && ctx.fed.has(pin.id)) values.set(name, convertInto(model, pin.id, f.id, valueById.get(pin.id)));
    else if (pin !== undefined && step.id !== sub.id && pin.ownerId === step.id && (pin.attrs.value !== undefined || bindingEquivalenceClasses(model).some((c) => c.includes(pin.id)))) {
      const into = ' given';
      const text = pin.attrs.value;
      const path = step.declaredName === undefined ? undefined : `'${step.declaredName}'.'${name}'`;
      const scope = withNames(around, new Map([[into, f]]));
      if (path !== undefined) values.set(name, evalStr(path, store, scope, into));
      else if (typeof text === 'number' || typeof text === 'string') values.set(name, evalStr(typeof pin.attrs.unit === 'string' ? `(${text}) [${pin.attrs.unit}]` : String(text), store, scope, into));
      else values.set(name, typeof text === 'boolean' ? text : undefined);
    }
  }
  const kept = new Map<string, unknown>();
  for (const [name, v] of [...store]) {
    if (!parted(name)) continue;
    if (around.feature(name) !== undefined || around.locals?.has(name) === true) kept.set(name, v);
    store.delete(name);
  }
  for (const [name, v] of values) store.set(name, v);
  const inside = new Map<string, unknown>();
  seedStore(model, sub, inside);
  for (const [name, v] of inside) {
    if (store.has(name)) continue;
    const other = around.feature(name);
    if (own.has(name) || other === undefined || model.ancestors(other.id).some((a) => a.id === sub.id)) store.set(name, v);
    else if (usesName(model, sub.id, name)) store.set(name, undefined);
  }
  return () => {
    const left = new Map<string, unknown>();
    for (const [name, f] of own) {
      const v = store.has(name) ? store.get(name) : inner(name);
      const pin = pins.get(name) ?? f;
      for (const x of new Set([f, pin])) {
        if (v === undefined) valueById.delete(x.id);
        else valueById.set(x.id, convertInto(model, f.id, x.id, v));
      }
      const path = `${step.declaredName}.${name}`;
      if (step.declaredName !== undefined && around.feature(path) !== undefined && valueById.get(pin.id) !== around(path)) left.set(path, valueById.get(pin.id));
    }
    for (const name of [...store.keys()]) {
      const a = around.feature(name);
      if (kept.has(name) || (a === undefined && around.locals?.has(name) !== true) || !parted(name)) continue;
      const b = inner.feature(name)!;
      if (own.get(name)?.id !== b.id && store.get(name) !== inner(name)) ctx.unread.push(`${step.declaredName ?? 'a step'}: it changes ${name}, which is another feature in the action that performs it, and a run keeps one value per name`);
      store.delete(name);
    }
    for (const [name, v] of kept) store.set(name, v);
    for (const [name, v] of left) store.set(name, v);
  };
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

/**
 * The behavior a node executes as a sub-behavior, or `undefined` when it is a
 * plain leaf action. A COMPOSITE action returns its own id (its nested sub-flow
 * runs); a CALL action (PerformActionUsage, or an ActionUsage typed by / subset
 * of an ActionDefinition that owns a flow) returns the referenced behavior id.
 */
function subBehaviorOf(model: Model, node: ElementRecord): ElementId | undefined {
  if (!isActionNode(node) || isLoopNode(node)) return undefined;
  if (ownsSubFlow(model, node)) return node.id;
  const target = callTargetOf(model, node);
  if (target && (ownsSubFlow(model, target) || runsItsBody(target))) return target.id;
  return undefined;
}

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
  return model.children(actionId).filter((c) => {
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
 * The item/object flows internal to `actionId` (descendant ItemFlow / Flow /
 * FlowUsage / SuccessionFlow, or a payload-carrying Succession) with resolved
 * source & target pin ids. `nodeIds` bounds the flows to this flow level.
 */
function itemFlowsWithin(
  model: Model,
  actionId: ElementId,
  _nodeIds: Set<ElementId>,
): FlowEdge[] {
  const out: FlowEdge[] = [];
  for (const e of model.descendants(actionId)) {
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
  let changed = true;
  let guard = flows.length + 4;
  while (changed && guard-- > 0) {
    changed = false;
    for (const flow of flows) {
      const from = byName(flow.source);
      const sv = valueById.has(flow.source) ? valueById.get(flow.source) : from === undefined ? undefined : store.get(from);
      if (sv === undefined) continue;
      if (!valueById.has(flow.source)) valueById.set(flow.source, sv);
      const tv = convertInto(model, flow.source, flow.target, sv);
      ctx.fed.add(flow.target);
      if (valueById.get(flow.target) !== tv) {
        valueById.set(flow.target, tv);
        const to = byName(flow.target);
        if (to !== undefined) store.set(to, tv);
        changed = true;
      }
    }
  }
}

/** Coerce a value to a number, or `undefined` when it is not numeric. */
function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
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
 * fork's id, walking forward from the fork and stopping at any JoinNode.
 */
function computeParallelGroups(
  model: Model,
  nodeList: ElementRecord[],
  outgoing: Map<ElementId, ElementRecord[]>,
  declIndex: Map<ElementId, number>,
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
      if (el.eClass === 'JoinNode') continue; // sync point closes the region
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
  /** Bound on automatic completion-transition chasing per step. Default 64. */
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
   * interpreter's own whatever this says, so a run that cannot take a named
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
   * have been taken: from the first on, the run is one the text does not give. Absent where every guard was decided.
   */
  undecided?: string[];
}

/** The most transitions that need no event a run takes one after the other, where its caller gives no other bound. */
export const MAX_COMPLETION = 64;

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
  model = pathValuesNested(model);
  try {
    return runStateMachineChecked(model, stateId, triggers, opts);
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

  // The explorer refuses such a machine (an `edge-not-walked` census row); the run must not open at a guess either.
  const view = machineRegion(model, container.id);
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
  const nestedRefusal = nestedParallelRefusal(model, container);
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
  const tie: TieBreak = { follow: opts.follow, at: 0, undecided: new Map() };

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
  const timeTriggers = machineRegion(model, container.id).descendants.some((e) => typeof e.attrs.timeTrigger === 'string' && e.attrs.timeTrigger);
  if (rootParallel || timed || timeTriggers || needsHierarchical(model, container)) {
    return runHierMachine(model, container, triggers, valueStore, performed, maxCompletion, rootParallel, tie);
  }

  const stringTriggers = triggers.filter((t): t is string => typeof t === 'string');
  const res = runRegion(model, container.id, container.id, stringTriggers, valueStore, performed, maxCompletion, tie);
  return {
    visited: res.visited,
    fired: res.fired,
    performed,
    valueStore,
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
  const el = model.get(machineId);
  return el !== undefined && (isTruthy(el.attrs.parallel) || isTruthy(el.attrs.isParallel));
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
 * - A composite state run on its own — `executionReport` runs every element
 *   that owns a transition, a state written inside a machine among them — that
 *   steps into ITSELF is not stepping into a machine's root: in the machine
 *   that holds it, a step to an ancestor exits it and enters it again
 *   (`docs/06` §8.10). Run alone, the composite has nothing above it to exit
 *   to, so the run stops there too, and the sentence names that machine rather
 *   than calling the composite "the machine itself". ONLY WHERE A MACHINE
 *   HOLDS IT: the holder is the machine whose region holds the composite, by
 *   `stateMachinesIn`'s rule (`machineHolding`, `./mc/explore`), never just
 *   the state above it. A composite whose enclosing states own no transition
 *   — a `state S { state C { … } }`, or a lone `state def` holding it — is a
 *   machine itself, and naming `S` as a machine that would exit and re-enter
 *   it was false: the step is the plain one, into the machine itself, in the
 *   words `reach` prints for the same step.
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
}

const undecidedOf = (tie: TieBreak): { undecided?: string[] } => (tie.undecided.size > 0 ? { undecided: [...tie.undecided.values()] } : {});

/** Did the machine end, in a run that nothing cut short or left in doubt: what every report calls complete. */
export const runComplete = (r: StateRunResult): boolean => r.complete === true && r.completionBudgetHit !== true && r.undecided === undefined;

/** Keep that the guard of `tr` was asked and gave neither true nor false. */
function noteUndecided(model: Model, tie: TieBreak, tr: ElementRecord): void {
  tie.undecided.set(tr.id, `\`${model.qualifiedName(tr.id) || tr.id}\` was not taken, for its guard \`${String(tr.attrs.guard)}\` is neither true nor false with the values of the run`);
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
 * Fire completion (trigger-less) transitions automatically after entering a
 * state, bounded by `budget`, applying entry/exit behaviors and effects — and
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
  const enabled = (): ElementRecord | undefined => firstHolding(model, tie, transitions.filter((tr) => tr.source![0] === current && isCompletion(tr)), store, scope);
  for (let i = 0; i < budget; i++) {
    const head = enabled();
    if (!head) return { current, exhausted: false };
    // As at an event: the list only where a run asks for another branch.
    const t = tie.follow === undefined ? head : tieBreak(tie, transitions.filter(due), (tr) => tr.id);
    const to = t.target![0];
    if (outside(t)) return { current, exhausted: false, refused: { transitionId: t.id, from: current, to, trigger: '' } };
    exitState(model, current, store, scope, performed);
    applyTransitionEffect(model, t, store, scope);
    fired.push({ transitionId: t.id, from: current, to, trigger: '' });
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
): StateRunResult {
  const visited: ElementId[] = [];
  const fired: StateFire[] = [];
  const history = new Map<ElementId, ElementId>();
  const clockRef = { clock: 0 };

  // One region run: the machine itself. A parallel machine root is opened AS the parallel state (`runHierRegion`),
  // which holds the machine's regions and performs them together.
  const r = runHierRegion(model, container.id, container.id, steps, store, performed, visited, fired, history, clockRef, maxCompletion, tie, rootParallel);
  const leaves = r.leaves ?? [r.leaf];
  const complete = r.complete && r.refused === undefined;

  return {
    visited,
    fired,
    performed,
    valueStore: store,
    activeStates: leaves.filter((s): s is ElementId => s !== null),
    finalState: leaves[0] ?? null,
    clock: clockRef.clock,
    complete,
    completionBudgetHit: r.completionBudgetHit,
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
  rootParallel = false,
): { leaf: ElementId | null; leaves?: ElementId[]; complete: boolean; completionBudgetHit: boolean; refused?: StateFire } {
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
   * EVENT: the event is offered to every region in declaration order, each region takes its own first enabled
   * transition, a region with none stays, and each region sees the attribute store AS THE PREVIOUS REGION LEFT
   * IT (one shared store, regions applied sequentially — not a simultaneous snapshot). A transition leaving `p`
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
  const offered = (cfgOf: MachineConfig, input: StepInput, depth = cfgOf.stack.length): EnabledTransition[] => {
    const c = stepCandidates(model, cfgOf, input);
    const enabled = c.enabled.filter((e) => e.level < depth);
    const head = enabled[0];
    const order = (tr: ElementRecord): number => machineRegion(model, cfgOf.regionId).transitions.indexOf(tr);
    for (const u of c.undetermined) {
      if (u.level < depth && (head === undefined || u.level > head.level || (u.level === head.level && order(u.transition) < order(head.transition)))) noteUndecided(model, tie, u.transition);
    }
    return enabled;
  };
  /** A trigger-less transition out of the parallel state a node ends in waits until every one of its regions is final. */
  const nodeShapes = (n: ParNode): RegionShape[] => n.regs.map((r) => ({ stack: r.cfg.stack, ...(r.par !== null && r.cfg.stack.length === 0 ? { sub: nodeShapes(r.par) } : {}) }));
  const nodeCompletion = (cfgOf: MachineConfig, node: ParNode | null): EnabledTransition[] =>
    offered(cfgOf, COMPLETION, node === null || regionsAllFinal(model, nodeShapes(node)) ? cfgOf.stack.length : cfgOf.stack.length - 1);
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
    node.regs.some((rg) => offered(regCfg(rg), input).length > 0 || (rg.par !== null && anyEnabled(rg.par, input)));
  /**
   * Offer `input` to the regions of `node` in flattened declaration order. Only the event transitions run here: the
   * completions (trigger-less transitions) follow once EVERY region, at every depth, has taken its event transition
   * (`chaseAll`), the explorer's timing — the regions perform one step together, so a region's completion never
   * shows in the view another region has of the same event.
   */
  const offer = (node: ParNode, input: StepInput, prefix: readonly ElementId[]): void => {
    for (const rg of node.regs) {
      if (refused !== undefined) return;
      const en = offered(regCfg(rg), input);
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
    exitRegions();
    apply(stepConfig(model, cfg, choice));
    return true;
  };

  /**
   * Fire completion (trigger-less) transitions until none is enabled — and SAY
   * whether it stopped because none was enabled or because the budget ran out.
   *
   * The budget state is the return value this closure did not use to have, and
   * the reason it now does is honesty downstream: a chase that stopped at 64
   * steps has left the machine mid-run, and a report that called the result
   * quiescent would be reporting a bound as a fact (plan §3.8).
   */
  /**
   * Completion transitions of the outer stack. A parallel state's own completion transitions are held back until
   * every one of its regions is at a final state (SysML v2 §7.18.2): it is complete then, not before.
   */
  const outerCompletion = (): EnabledTransition[] => {
    return nodeCompletion(cfg, par);
  };
  const chaseHierCompletion = (): { fires: number; exhausted: boolean } => {
    let fires = 0;
    while (fires < maxCompletion) {
      const enabled = outerCompletion();
      if (enabled.length === 0) return { fires, exhausted: false };
      if (!stepOrStop(take(enabled))) return { fires, exhausted: false };
      fires++;
    }
    // Budget spent. Exhausted only if something was still enabled: a chase that
    // used its last step to reach quiescence did not run out of anything.
    return { fires, exhausted: outerCompletion().length > 0 };
  };

  const fire = (choice: EnabledTransition): void => {
    if (!stepOrStop(choice)) return;
    if (chaseHierCompletion().exhausted) completionBudgetHit = true;
  };

  if (cfg.stack.length === 0) return { leaf: null, complete: false, completionBudgetHit: false };
  apply(opening);
  const chaseAll = (): void => {
    if (par !== null) for (const rg of par.regs) chaseRegion(rg, cfg.stack);
    if (refused === undefined && chaseHierCompletion().exhausted) completionBudgetHit = true;
  };
  chaseAll();

  for (const step of steps) {
    // A run stopped at a step it does not take takes none after it.
    if (refused !== undefined) break;
    if (isTimedStep(step)) {
      cfg = advanceClock(cfg, step.advance);
      clockRef.clock = cfg.clock;
      // Every `after(n)` whose dwell the advance met, innermost first, bounded
      // by the same budget the chase uses.
      // In a parallel state the dwells are offered to the regions exactly as an event is: one that leaves the state
      // (or one holding it) while a region's would fire too is not chosen between (the run stops, `refused`).
      for (let k = 0; k < maxCompletion && refused === undefined; k++) {
        const enabled = offered(cfg, TIMEOUT);
        if (par === null) {
          if (enabled.length === 0) break;
          fire(take(enabled));
        } else if (enabled.length > 0) {
          if (anyEnabled(par, TIMEOUT)) {
            const c = enabled[0];
            refused = { transitionId: c.transition.id, from: c.transition.source![0], to: c.transition.target![0], trigger: c.label };
          } else {
            fire(take(enabled));
            chaseAll();
          }
        } else if (anyEnabled(par, TIMEOUT)) {
          offer(par, TIMEOUT, cfg.stack);
          if (refused === undefined) for (const rg of par.regs) chaseRegion(rg, cfg.stack);
          if (refused === undefined && chaseHierCompletion().exhausted) completionBudgetHit = true;
        } else break;
      }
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
          chaseAll();
        }
      } else {
        offer(par, input, cfg.stack);
        if (refused === undefined) for (const rg of par.regs) chaseRegion(rg, cfg.stack);
        if (refused === undefined && chaseHierCompletion().exhausted) completionBudgetHit = true;
      }
    }
  }

  const ended = machineEnded(model, machineId, cfg.stack, par !== null && rootParallel ? nodeShapes(par) : undefined);
  if (ended && refused === undefined) endRoot(model, machineId, store, performed);
  if (par !== null) {
    const leavesOf = (n: ParNode): ElementId[] => n.regs.flatMap((rg) => (rg.par !== null ? leavesOf(rg.par) : [leafOf(rg.cfg) ?? rg.id]));
    const leaves = leavesOf(par);
    return { leaf: leaves[0] ?? null, leaves, complete: ended, completionBudgetHit, ...(refused === undefined ? {} : { refused }) };
  }
  const leaf = leafOf(cfg);
  return { leaf, complete: ended, completionBudgetHit, ...(refused === undefined ? {} : { refused }) };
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
  return { values: propagateValues(model, { flows: false }), constraints: checkConstraints(pathValuesNested(model)) };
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
  model = pathValuesNested(model);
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

  return { values, traces, constraints: checkConstraints(model) };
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
   * time advances). When omitted, the machine is exercised against the distinct
   * trigger alphabet discovered on its transitions.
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
  model = pathValuesNested(model);
  const el = model.get(id);
  if (!el) {
    return { kind: 'action', behaviorId: id, name: '', steps: [], valueStore: new Map(), complete: false };
  }

  const isActionEl = el.eClass === 'ActionDefinition' || isActionNode(el);
  const stateLike = isStateEl(el) && hasStateMachine(model, el);
  const actionLike = isActionEl && hasFlow(model, el);

  const runAsState = stateLike || (!actionLike && hasStateMachine(model, el));
  if (runAsState) {
    const triggers = opts.triggers ?? discoverMachineTriggers(model, id);
    const res = runStateMachine(model, id, triggers, {
      store: opts.store,
      maxCompletion: opts.maxCompletion,
    });
    const steps: BehaviorStep[] = [];
    res.visited.forEach((sid, i) => {
      steps.push({
        id: sid,
        name: model.get(sid)?.declaredName ?? '',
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
        ...(res.refusals ?? []).map((f) => refusedStepSentence(model, id, f.transitionId, { stopped: res.refusals!.length, of: res.regionCount ?? 1 })),
        ...(res.completionBudgetHit === true ? [cutOffSentence(Math.max(0, opts.maxCompletion ?? MAX_COMPLETION))] : []),
        ...(res.undecided ?? []),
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
 * Distinct, non-empty transition triggers of a machine, in declaration order —
 * its own region's (`machineRegion`), the transitions `runRegion` steps
 * by: a nested `state def`'s triggers are no event of the outer machine's run.
 */
function discoverMachineTriggers(model: Model, stateId: ElementId): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of machineRegion(model, stateId).descendants) {
    if (e.eClass !== 'TransitionUsage') continue;
    const t = e.attrs.trigger;
    if (typeof t !== 'string' || t === '' || seen.has(t)) continue;
    if (afterDuration(e) !== undefined) continue; // timed transitions need clock steps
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
