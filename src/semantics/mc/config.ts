/**
 * The state machine's ONE step relation, as a pure function over a
 * configuration (plan docs/04-formal-verification-plan.md §3.8).
 *
 * WHY THIS MODULE EXISTS. `runStateMachine` decides which transition fires by
 * walking mutable closures (`fire` / `enterCascade` / `exitTo` /
 * `chaseHierCompletion`) that write straight into the run's arrays. A checker
 * cannot reuse that: it has to ask "what is enabled here" without firing
 * anything, and it has to fire the SECOND enabled transition as easily as the
 * first. Re-implementing the semantics beside the interpreter is how a model
 * checker ends up deciding a machine the simulator never runs — the two would
 * agree on the day they were written and drift on every commit afterwards. So
 * the relation is lifted out once and BOTH consume it: `runHierRegion` calls
 * {@link enabledTransitions} and takes `[0]`, and `exploreMachine`
 * (`./explore.ts`) calls the same function and takes all of them.
 *
 * THE INVARIANT, and it is a test rather than a wish
 * (`test/unit/semantics.mc.differential.test.ts`): for every machine in the
 * execute suites and both shipped examples, `runStateMachine` equals the left
 * fold of {@link stepConfig} with `choice = enabledTransitions(...)[0]` —
 * visited, fired, performed, store and clock. If the interpreter grows a rule
 * this file does not have, that test goes red.
 *
 * PURITY. {@link stepConfig} never mutates its argument: the store, the stack,
 * the entry-time table and the history map are copied before anything is
 * applied, and the effects a step produced are returned beside the new
 * configuration rather than appended to a caller's array. The interpreter's own
 * arrays are appended to by `runHierRegion`, from the returned effects.
 *
 * WHAT LIVES HERE. The store/scope helpers and the state-machine primitives
 * moved out of `../execute.ts` with the relation, because the relation needs
 * them and a second copy of `guardHoldsStore` is a second semantics. `execute.ts`
 * imports them back; nothing in this module imports `execute.ts` at run time
 * (the two type imports below are erased), so there is no module cycle.
 */

import { stringValue } from '@core/strings';
import { noteText } from '../run-value';
import { evaluateHeld, statedRational, type DecidedResult } from '../exact';
import { errOf, exactOf, kept as keptNumber, plainOf } from '../run-number';
import { bareNumberFault, anyOf, isRunScope, runScope, givenNearer, scopeOver, readInInstance, valueInRun, withNames, type RunScope } from '../run-scope';
import { isKindOf } from '../metaclasses';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedBy, redefinedClosure } from '../inheritance';
import { type ElementId, type ElementRecord, type Model, isUsage, unquoteName } from '@core/index';
import { parseExpr, keySegment, readQuotedName, refKey, type ExprNode } from '../expr';
import { namesReadIn } from '../relations';
import { quantityRefsIn } from '../units-eval';
import type { Scope } from '../evaluate-model';
import { dim, dimEqual, unitByName, unitBySymbol } from '../units';
// The ONE reader of an edge's payload in this codebase: `itemFlowsOf` uses it to
// decide that a `Succession` with an item is a succession flow, and the step
// relation uses it to decide that such an edge is not a step it can model. Two
// readings of "does this edge carry an item" would be two semantics.
import { payloadOf } from '../connectors';
import { conforms } from '../conformance';
import { resolveFullName } from '../bind';
// Type-only, and erased by `isolatedModules`: the two record shapes an
// interpreter run publishes are declared beside `runStateMachine` because they
// are its result type, and importing them as types keeps this module free of a
// run-time dependency on the interpreter it was lifted out of.
import type { PerformedAction, StateFire } from '../execute';
import { besideSentence, parametersFor, type Outside } from './outside';

/* ─────────────────────── store, scope and effects ───────────────────────── */

/** Edge metaclasses that carry an action flow's control token. */
export const SUCCESSION_KINDS = new Set(['Succession', 'SuccessionFlow']);

/**
 * The edge metaclasses the state-machine step relation follows.
 *
 * WHY `Succession` IS HERE. The notation offers two spellings for one thing
 * between two states — `transition idle then active;` maps to a
 * `TransitionUsage`, and `first active then done;` maps to a `Succession`
 * (`src/text/langium/map-to-model.ts`) — and a machine may mix them in one
 * body. A relation built out of the first spelling alone put the second in no
 * configuration, in no transition census and in no report, while the walk still
 * called itself exhaustive: `done` was published unreachable and `active`
 * published as a state with no way out, over an edge nothing had followed. A
 * succession between two states carries neither trigger nor payload, so it is
 * read as what it is — a completion transition — and both readers of this
 * relation now see it.
 *
 * WHY `SuccessionFlow` IS NOT — and why a PAYLOAD, not a metaclass, is what
 * decides it. A succession flow carries an ITEM between two pins as well as the
 * control token, and this relation models no payload. Following it would be
 * inventing a semantics; ignoring it silently is the defect above. So it is
 * neither: `edgeCensus` (`./explore.ts`) accounts for it as an edge the walk
 * does not follow, and the machine is refused rather than walked. The same
 * reasoning applies to the SAME object written the other way round — this
 * codebase already reads a `Succession` carrying a payload as a succession flow
 * (`../connectors.ts`, `itemFlowsOf`) — so {@link regionTransitions} asks
 * `payloadOf`, and a metaclass test alone would have walked one of the two
 * spellings of an edge whose payload it cannot model.
 *
 * ONE SET, TWO READERS. `runRegion` in `../execute.ts` used to filter the
 * descendants itself; it now takes {@link regionTransitions} like everything
 * else, because two filters that must agree are two filters that will drift —
 * and drift here is invisible to a differential, which stays green while BOTH
 * drivers ignore the same edge.
 */
export const STEP_EDGE_KINDS: ReadonlySet<string> = new Set(['TransitionUsage', 'Succession']);

/**
 * Every metaclass that SEQUENCES BEHAVIOUR — the census's domain (`./explore.ts`).
 *
 * NOT "every element under the machine that carries endpoints", which is what
 * the census first read and which refused `state idle : Base;`. A model is full
 * of endpoint-carrying elements that are facts ABOUT states rather than steps
 * BETWEEN them — a `FeatureTyping`, a `Subsetting`, a `Redefinition`, a
 * `Disjoining`, a `connect`, an `allocate`, a `satisfy` — and the step relation
 * being blind to every one of them costs no absence claim, because none of them
 * ever carries the machine's control token. Refusing a machine for one of them
 * withholds the whole report over a relationship that was never a step.
 *
 * The teeth are on this side of the line instead: a member of THIS family that
 * the relation does not hold — a spelling it does not read, a payload it cannot
 * model, an endpoint it cannot resolve — is `unaccounted`, fails the census
 * test and refuses the machine. `test/unit/semantics.mc.reach.test.ts` pins the
 * classification against `ALL_METACLASSES`, so a metaclass added to the
 * metamodel later cannot join the model without someone deciding which side of
 * this line it falls on.
 */
export const CONTROL_EDGE_KINDS: ReadonlySet<string> = new Set([
  'TransitionUsage',
  'Succession',
  'SuccessionFlow',
  'TransitionFeature',
]);

/** A store-aware {@link Scope}: the store (by name) shadows the static scope. */
export function storeScope(store: ReadonlyMap<string, unknown>, scope: Scope): Scope {
  return (name: string) => plainOf(store.has(name) ? store.get(name) : scope(name));
}

/** Evaluate an expression string against the store, or `undefined` if unknown; a number in the unit of `into`, the name that takes it. */
export function evalStr(raw: unknown, store: ReadonlyMap<string, unknown>, scope: Scope, into?: string): unknown {
  if (typeof raw !== 'string') return raw;
  const s = raw.trim();
  if (s === '') return undefined;
  try {
    if (isRunScope(scope)) return valueInRun(s, store, scope, into);
    return keptOf(evaluateHeld(parseExpr(s), storeScope(store, scope), (name) => exactOf(store.has(name) ? store.get(name) : scope(name)), { errs: (name) => errOf(store.get(name)) }));
  } catch {
    return undefined;
  }
}

/** What an expression comes to, as a run holds it. */
const keptOf = (r: DecidedResult): unknown => (!('value' in r) ? undefined : typeof r.value === 'number' ? keptNumber(r.value, r.exact, r.error) : r.value);

/**
 * `(1, 2, 3)` / `(a, b + 1)` — a sequence literal (KerML §8.4.4.10): its top-level comma-separated items, each
 * evaluated; undefined when the text is not one, or an item does not evaluate.
 */
export function evalSequence(text: string, store: Map<string, unknown>, scope: Scope): unknown[] | undefined {
  const parts = splitSequence(text);
  if (parts === undefined) return undefined;
  const out: unknown[] = [];
  for (const p of parts) {
    const v = evalStr(p.trim(), store, scope);
    if (v === undefined) return undefined;
    out.push(v);
  }
  return out;
}

/** The top-level items of `(a, b + 1)`, or `undefined` where the text is no such list. */
function splitSequence(text: string): string[] | undefined {
  const t = text.trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return undefined;
  const inner = t.slice(1, -1);
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of inner) {
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  return parts.length < 2 ? undefined : parts;
}

/** The texts of the two bounds of `1..n`, in parentheses or not; `undefined` where the text is no range. */
function splitRange(text: string): [string, string] | undefined {
  const t = text.trim();
  let depth = 0;
  let quote = '';
  let at = -1;
  let wraps = t.startsWith('(');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (quote !== '') {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      depth--;
      if (depth === 0 && i < t.length - 1) wraps = false;
    } else if (depth === 0 && ch === ',') return undefined;
    // `if c ? 1 else 2..3` is a choice whose last branch is the range: `..` binds closer than `else`.
    else if (depth === 0 && at < 0 && /^if\b/.test(t.slice(i)) && !/[\w.:]/.test(t[i - 1] ?? '')) return undefined;
    else if (depth === 0 && at < 0 && t.startsWith('..', i)) at = i++;
  }
  if (at < 0) return wraps && depth === 0 ? splitRange(t.slice(1, -1)) : undefined;
  const [from, to] = [t.slice(0, at).trim(), t.slice(at + 2).trim()];
  return from === '' || to === '' ? undefined : [from, to];
}

/**
 * The range `text` states (`1..n`, KerML §9.4 `..`), read once, before the first pass: the texts of its bounds, and the whole
 * numbers they are. `bounds` is absent where one has no value or is not a whole number. `undefined` where the text is no range.
 */
export function rangeOf(text: string, store: Map<string, unknown>, scope: Scope): { texts: [string, string]; bounds?: [number, number] } | undefined {
  const texts = splitRange(text);
  if (texts === undefined) return undefined;
  const [from, to] = texts.map((t) => evalStr(t, store, scope));
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) ? { texts, bounds: [from as number, to as number] } : { texts };
}

/**
 * What a guard did against a store: it held, it failed, or the walk could not
 * say.
 *
 * WHY THREE AND NOT TWO. `evalStr` answers `undefined` both when the expression
 * throws and when a name in it has no value anywhere, so a boolean reading of it
 * makes "could not evaluate" and "evaluated to false" the same answer — and
 * `guardHoldsStore` takes the second reading. That is the right reading for
 * STEPPING (the interpreter has to pick something, and a guard it cannot decide
 * must not fire), and the wrong one for a REPORT: an absence published over an
 * undecided guard says the transition is never enabled when the honest answer is
 * that nothing here decided it. So the two readings are separated: the boolean
 * below still drives every step, and `'undetermined'` is what the report reads.
 *
 * WHERE THE LINE ACTUALLY FALLS, measured rather than assumed. `'fails'` means
 * the expression EVALUATED to a Boolean that was not `true`. A non-Boolean value (`if mode` where `mode`
 * is `3`) is undetermined: a malformed guard, not a false one. `'undetermined'` means the
 * expression yielded no value at all, and `evaluate` yields none in more cases
 * than an unresolved name: a non-boolean operand under `not`/`and`/`or`, a
 * mixed-type comparison, non-finite arithmetic (`src/semantics/expr.ts`). So
 * `not mode` over the SAME fully-valued `mode` is undetermined while `mode` is
 * decided — the defect there is a type error in the guard rather than a missing
 * value, and the row says so by naming no unresolved name. That is the
 * conservative direction (a guard the walk could not read is not a guard that is
 * false, whichever way it failed to read), but it is not the narrow
 * unresolved-name reading, and the hint a reader is given branches on which of
 * the two it was.
 */
export type GuardVerdict = 'holds' | 'fails' | 'undetermined';

/** The guard text of an edge, or `undefined` when it carries none. */
export function guardTextOf(edge: ElementRecord): string | undefined {
  const g = edge.attrs.guard;
  if (typeof g !== 'string' || g.trim() === '') return undefined;
  return g.trim();
}

/**
 * What the texts of a transition are read over: in `accept msg : Msg if msg.v > 3`, `msg` is the item that arrives, whatever
 * else has that name around it, and no item's value is known here.
 */
function readOnArrival<S extends ReadonlyMap<string, unknown>>(edge: ElementRecord, store: S, scope: Scope): { store: S | Map<string, unknown>; scope: Scope } {
  const item = unquoteName(strAttr(edge, 'payloadName'));
  if (item === undefined || !isRunScope(scope)) return { store, scope };
  const rest = new Map(store);
  for (const n of store.keys()) if (n === item || n.startsWith(`${item}.`)) rest.delete(n);
  return { store: rest, scope: withNames(scope, new Map([[item, undefined]])) };
}

/** Three-valued reading of a guard against the store — see {@link GuardVerdict}. */
export function guardVerdictStore(
  edge: ElementRecord,
  store: ReadonlyMap<string, unknown>,
  scope: Scope,
): GuardVerdict {
  const g = guardTextOf(edge);
  if (g === undefined) return 'holds'; // an absent guard is not a guard that failed
  const on = readOnArrival(edge, store, scope);
  const v = evalStr(g, on.store, on.scope);
  if (v === true) return 'holds';
  if (v === undefined) return 'undetermined';
  // A guard is a Boolean expression (SysML v2 Part 1 §7.18.2, guard expression
  // of a transition). A value that is not a Boolean (`if 3`, `if mode`) is a
  // malformed guard, not a guard that evaluated to false: no dead/unreachable
  // claim may rest on it.
  if (typeof v !== 'boolean') return 'undetermined';
  return 'fails';
}

/**
 * The names a guard reads and this store and scope give no value to.
 *
 * Read off the parsed expression rather than off the evaluator, because the
 * evaluator short-circuits: `false and x` is decided without ever asking about
 * `x`, and a report that named `x` there would send an author to fix a name
 * that decided nothing. Only called where the verdict is already
 * `'undetermined'`, so every name it returns is one that was actually needed.
 * An expression that does not parse names nothing — the guard is unreadable
 * rather than unresolved — and the empty list is the honest answer.
 */
export function unresolvedGuardNames(
  guard: string,
  store: ReadonlyMap<string, unknown>,
  scope: Scope,
): string[] {
  const resolve = storeScope(store, scope);
  let node;
  try {
    node = parseExpr(guard);
  } catch {
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (n: ExprNode): void => {
    switch (n.kind) {
      case 'ref': {
        const name = refKey(n);
        if (resolve(name) === undefined && !seen.has(name)) {
          seen.add(name);
          out.push(name);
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
 * A guard holds against the store when absent or evaluating to boolean true.
 *
 * The STEP relation's reading, unchanged: an undetermined guard does not fire.
 * What a report may say about one is {@link guardVerdictStore}'s answer.
 */
export function guardHoldsStore(
  edge: ElementRecord,
  store: ReadonlyMap<string, unknown>,
  scope: Scope,
): boolean {
  return guardVerdictStore(edge, store, scope) === 'holds';
}

/** Read a string-valued attribute, or `undefined`. */
export function strAttr(el: ElementRecord, key: string): string | undefined {
  const v = el.attrs[key];
  return typeof v === 'string' ? v : undefined;
}

/** Compact string form of a store value for trace notes. */
export function formatValue(v: unknown): string {
  return noteText(v);
}

/** Loose truthiness for a boolean-ish attribute value. */
export function isTruthy(v: unknown): boolean {
  return v === true || v === 'true' || v === 1;
}

/**
 * Apply an AssignmentActionUsage to the store: `store[target] = eval(value)`.
 * The target name comes from `attrs.target` / `attrs.referent` / `attrs.feature`
 * / the declared name; the value expression from `attrs.value` / `attrs.expression`.
 * A parsed `assign x := -1;` stores the literal as a number, so the value is
 * read raw rather than through {@link strAttr}, which would skip it silently.
 */
export function applyAssignment(
  el: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
  lost?: ReadonlySet<string>,
): string | undefined {
  const target = unquoteName(
    strAttr(el, 'target') ?? strAttr(el, 'referent') ?? strAttr(el, 'feature') ?? el.declaredName,
  );
  const written = el.attrs.value ?? strAttr(el, 'expression');
  if (!target || written === undefined) return undefined;
  // `assign m := 2 [kg];` keeps its number and its unit apart.
  const number = typeof written === 'number' ? keptNumber(written, statedRational(written, el.attrs.valueText)) : written;
  const raw = typeof el.attrs.unit === 'string' ? `${typeof written === 'string' ? `(${written})` : String(written)} [${el.attrs.unit}]` : number;
  // A name two features share ({@link seedStore}) stays unknown. One whose earlier value was `lost` is given a new one.
  const kept = nameKept(store, scope, target);
  if (store.has(kept) && store.get(kept) === undefined && lost?.has(kept) !== true) return undefined;
  if (typeof raw !== 'string' && isRunScope(scope) && bareNumberFault(String(written), scope, target) !== undefined) return undefined;
  const v = evalStr(raw, store, scope, target);
  if (v === undefined) return undefined;
  store.set(kept, v);
  return `${target} = ${formatValue(v)}`;
}

/**
 * The name the store keeps the feature `name` means under: one name for one feature. `attribute y :>> x;` in h gives h's x a new
 * name, and the two have the same value (KerML §7.3.4.5): kept under both, `assign y := 1` left x at what the text gives it.
 */
export function nameKept(store: Map<string, unknown>, scope: Scope, name: string): string {
  if (!isRunScope(scope)) return name;
  const known = scope.known(name);
  if (known !== name) store.delete(name);
  return known;
}

/** {@link bareNumberFault} of a text that may not be one an expression is read from. */
function unitsUnsaid(text: string, scope: Scope, into?: string): string | undefined {
  if (!isRunScope(scope)) return undefined;
  try {
    return bareNumberFault(text, scope, into);
  } catch {
    return undefined;
  }
}

/** Why an assignment, `x := x + 1` or the element of one, has no value to give, in brackets, where its bare number is why; else nothing. */
function whyNotAssigned(of: string | ElementRecord, scope: Scope): string {
  const [into, text] =
    typeof of === 'string'
      ? [of.slice(0, of.indexOf('=')).trim().replace(/:$/, '').trim(), of.slice(of.indexOf('=') + 1)]
      : [strAttr(of, 'target') ?? strAttr(of, 'referent') ?? strAttr(of, 'feature') ?? of.declaredName, of.attrs.value ?? strAttr(of, 'expression')];
  const fault = into === undefined || text === undefined || (typeof of !== 'string' && typeof of.attrs.unit === 'string') ? undefined : unitsUnsaid(String(text), scope, unquoteName(into) ?? into);
  return fault === undefined ? '' : ` (${fault})`;
}

/** The path an assignment changes, where it is one (`assign counter.count := 0;`, SysML v2 §7.17.9): the store has names only. */
export function assignedPath(el: ElementRecord): string | undefined {
  if (el.eClass !== 'AssignmentActionUsage' || el.attrs.assignsPath !== true) return undefined;
  // The scopes know a step `max load` without its quotes, as {@link keySegment} has it.
  return (strAttr(el, 'referent') ?? el.declaredName)?.replace(/'(?:\\.|[^'\\])*'/g, (q) => keySegment(unquoteName(q) ?? q));
}

/** Parse and apply a `name = expr` assignment string to the store. */
export function inlineAssign(text: string, store: Map<string, unknown>, scope: Scope): boolean {
  const idx = text.indexOf('=');
  if (idx <= 0 || text[idx + 1] === '=') return false; // no '=' or an '==' operator
  const lhs = text.slice(0, idx).trim().replace(/:$/, ''); // allow ':=' form
  const rhs = text.slice(idx + 1).trim();
  // The target is a plain identifier or ONE single-quoted unrestricted name (`'max load' = 5`).
  let target = lhs;
  if (lhs.startsWith("'")) {
    try {
      const q = readQuotedName(lhs, 0);
      if (q.end !== lhs.length) return false;
      target = q.name;
    } catch {
      return false;
    }
  } else if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(lhs)) return false;
  const v = evalStr(rhs, store, scope, target);
  if (v === undefined) return false;
  store.set(nameKept(store, scope, target), v);
  return true;
}

/**
 * The instance a walk reads its machine in, when it reads one: `owner` is the type that owns the machine, `instance` a
 * usage or type below it whose own features (redefinitions of what the machine's guards read) the walk sees in place
 * of the owner's. Set only for the length of one walk ({@link inInstance}); every cache this module and the explorer
 * keep is kept apart per instance.
 */
export interface InstanceContext {
  readonly owner: ElementId;
  readonly instance: ElementId;
}
let INSTANCE: InstanceContext | undefined;

/** Run `fn` with the machine owned by `ctx.owner` read in `ctx.instance`. */
export function inInstance<T>(ctx: InstanceContext, fn: () => T): T {
  const prev = INSTANCE;
  INSTANCE = ctx;
  try {
    return fn();
  } finally {
    INSTANCE = prev;
  }
}

/** The instance the current walk reads its machine in, if any ({@link inInstance}). */
export function currentInstance(): InstanceContext | undefined {
  return INSTANCE;
}

/** Owner scope merged with the element's own scope (owner takes priority). */
export function combinedScope(model: Model, el: ElementRecord): RunScope {
  // Read in an instance, the machine's owner is that instance: its redefinitions are the values the guards read.
  const ownerId = el.ownerId != null && INSTANCE !== undefined && el.ownerId === INSTANCE.owner ? INSTANCE.instance : el.ownerId;
  const elsewhere = nearerIn(model, el.id);
  if (INSTANCE === undefined) return scopeOver(runScope(model, el.id), ownerId != null ? runScope(model, ownerId) : undefined, elsewhere);
  // What the machine itself holds is written over the owner's features, and read there with the owner's values.
  const other = otherInInstance(model, INSTANCE);
  return scopeOver(readInInstance(runScope(model, el.id), other), ownerId == null ? undefined : ownerId === INSTANCE.instance ? runScope(model, ownerId) : readInInstance(runScope(model, ownerId), other), elsewhere);
}

/** {@link givenNearer} for `owner`, each name once. */
function nearerIn(model: Model, owner: ElementId): (name: string) => boolean {
  const known = new Map<string, boolean>();
  return (name) => {
    let is = known.get(name);
    if (is === undefined) known.set(name, (is = givenNearer(model, owner, name)));
    return is;
  };
}

/** The features of the instance's owner, at any depth, that the instance states anew. */
function otherInInstance(model: Model, at: InstanceContext): ReadonlySet<ElementId> {
  const out = new Set<ElementId>();
  for (const x of [at.instance, ...generalizationsOf(model, at.instance).map((g) => g.id)]) {
    if (x === at.owner || model.get(x)?.attrs.isLibrary === true) continue;
    for (const d of model.descendants(x)) if (isUsage(d.eClass)) for (const g of redefinedClosure(model, d)) out.add(g.id);
  }
  return out;
}

/**
 * The region's scope and its {@link MachineRegion}, memoised on the model
 * REVISION.
 *
 * `combinedScope` builds a name→feature map by walking every effective feature
 * in scope, and the interpreter pays for it once per region. The explorer asks
 * for it once per step of a walk that may run to ten thousand configurations,
 * which is the same computation ten thousand times over a model that did not
 * change. Keyed on `model.rev` — which the core bumps on every structural
 * change — so an edited model is recomputed rather than answered from a stale
 * cache.
 */
interface RegionCache {
  rev: number;
  scopes: Map<ElementId, RunScope>;
  regions: Map<ElementId, MachineRegion>;
  /** The regions read through their generals ({@link machineRegion} with `inherit`). */
  inherited: Map<ElementId, MachineRegion>;
  /** A redefining state → the state it redefines, when that holds members the redefining state inherits ({@link mergedFrom}). */
  merged: Map<ElementId, ElementRecord | null>;
  /** A machine's dwell reading ({@link dwellReading}), by its outermost state. */
  dwells: Map<ElementId, Map<ElementId, number | string>>;
  /** How long one tick of a machine's clock is, by the root its waits are counted in ({@link clockStepOf}). */
  steps: Map<ElementId, string>;
}
const REGION_CACHE = new WeakMap<Model, RegionCache>();
/** The caches of walks read in an instance ({@link inInstance}), by instance. */
const INSTANCE_CACHE = new WeakMap<Model, Map<ElementId, RegionCache>>();

function cacheFor(model: Model): RegionCache {
  if (INSTANCE !== undefined) {
    let byInstance = INSTANCE_CACHE.get(model);
    if (byInstance === undefined) INSTANCE_CACHE.set(model, (byInstance = new Map()));
    const hit = byInstance.get(INSTANCE.instance);
    if (hit && hit.rev === model.rev) return hit;
    const fresh: RegionCache = { rev: model.rev, scopes: new Map(), regions: new Map(), inherited: new Map(), merged: new Map(), dwells: new Map(), steps: new Map() };
    byInstance.set(INSTANCE.instance, fresh);
    return fresh;
  }
  const hit = REGION_CACHE.get(model);
  if (hit && hit.rev === model.rev) return hit;
  const fresh: RegionCache = { rev: model.rev, scopes: new Map(), regions: new Map(), inherited: new Map(), merged: new Map(), dwells: new Map(), steps: new Map() };
  REGION_CACHE.set(model, fresh);
  return fresh;
}

const NO_SCOPE: RunScope = Object.assign(() => undefined, { reading: () => undefined, feature: () => undefined, inside: () => undefined, around: () => undefined, outer: () => undefined, facets: () => undefined, storedOf: () => undefined, unitRead: () => undefined, rests: () => ({ on: new Set<ElementId>(), open: false }), joined: () => new Set<ElementId>(), denoted: () => undefined, known: (name: string) => name, mayMeet: () => true, written: () => undefined, starting: () => undefined, nameOf: () => undefined, isA: () => false, among: () => false, single: () => false, facetsOf: () => ({}) });

/** The value scope a region's guards and effects are evaluated in. */
export function regionScope(model: Model, regionId: ElementId): RunScope {
  const cache = cacheFor(model);
  const hit = cache.scopes.get(regionId);
  if (hit) return hit;
  const el = model.get(regionId);
  const own = el ? combinedScope(model, el) : NO_SCOPE;
  // A STATE read as a region (a region of a parallel state, a composite opened on its own) sees the features of the
  // states and the machine that hold it, as a guard written in it does (SysML v2 name resolution is lexical); the
  // owner's scope is the fallback, so a name the state itself declares still wins.
  const outer = el && el.eClass === 'StateUsage' && el.ownerId != null ? regionScope(model, el.ownerId) : undefined;
  const scope = scopeOver(own, outer, nearerIn(model, regionId));
  cache.scopes.set(regionId, scope);
  return scope;
}

/**
 * THE REGION OF A MACHINE, read once: the elements it is made of, the step edges
 * between them, and who is whose parent there.
 *
 * ONE VIEW, so the walk and the interpreter cannot read two regions. Until it
 * existed every reader of "what is in this machine" asked `model.descendants`
 * or `model.children` for itself, each with its own idea of where the machine
 * stops; the boundary at a nested `state def` is drawn once, in
 * {@link machineRegion}, and `regionDescendants`, `regionTransitions`,
 * `hierarchyPath`, `isRegionNode` and `initialSubstate` all read it through here. It is
 * memoised on the model revision (`cacheFor`), so a walk that asks ten thousand
 * times is answered from one build.
 *
 * `root` is the machine, or a composite state read as a region of its own
 * (`initialSubstate`). A machine specialising another one is not yet read
 * through its general: `bases` is empty and `inheritedFrom` answers nothing,
 * and with them empty the view is the lists the readers computed before it.
 * `refused` is set where the machine specialises something this walk does not
 * read, and the view is then the machine's own.
 */
export interface MachineRegion {
  readonly root: ElementId;
  /** The general machines whose region this one extends, nearest first. Empty unless a machine is read through its general. */
  readonly bases: readonly ElementId[];
  /** The ids of the elements a step may stand in or leave: `root` and every descendant that is not a nested `state def`. */
  readonly nodes: ReadonlySet<ElementId>;
  /** `model.descendants(root)` in declaration order, stopping BELOW a nested `state def` (which is itself in it). */
  readonly descendants: readonly ElementRecord[];
  /** Every step edge of the region that has both endpoints and no payload, in declaration order. */
  readonly transitions: readonly ElementRecord[];
  /** The `StateUsage`s written directly in `containerId`. */
  directStates(containerId: ElementId): readonly ElementRecord[];
  /** The owner of `id` within the region, or `null` for the root and for anything the region does not hold. */
  parentOf(id: ElementId): ElementId | null;
  /** The general machine that `id` was read from, if the region took it from one. */
  inheritedFrom(id: ElementId): ElementId | undefined;
  /** The steps a general machine writes that this region replaces with a redefining step of its own: not steps of it, and no crossing of its boundary. */
  readonly superseded?: ReadonlySet<ElementId>;
  /** Set when the region is one this walk does not read, with the sentence that says so. */
  readonly refused?: {
    why: 'redefined' | 'two-generals' | 'two-starts' | 'cycle';
    at: ElementId;
    sentence: string;
  };
}

/**
 * The region rooted at `regionId`, memoised on the model revision.
 *
 * A machine is read through its general machine ({@link inheritedRegion}), so
 * the walk and the interpreter see the one view; `inherit = false` reads only
 * what the machine itself holds, which is what a machine that is not read
 * through its general (a refused one, a nested state) falls back to.
 */
export function machineRegion(model: Model, regionId: ElementId, inherit = true): MachineRegion {
  return inherit ? inheritedRegion(model, regionId, []) : ownRegion(model, regionId);
}

function ownRegion(model: Model, regionId: ElementId): MachineRegion {
  const cache = cacheFor(model);
  const hit = cache.regions.get(regionId);
  if (hit) return hit;
  // The elements a region is made of: its descendants, but STOPPING at a nested
  // `state def`.
  //
  // A `state def` written inside another state machine is a machine of its own
  // (`stateMachinesIn`, `./explore.ts`), not a composite region of its parent: its
  // states and its transitions are the nested definition's, and the outer walk
  // neither reaches nor reports them. Descending into it here was how the outer
  // machine came to publish the nested definition's states `unreachable` and its
  // transitions `dead` — absences about a machine nobody walked — so the boundary
  // is drawn once, here, and every machine-scoped traversal reads it.
  //
  // The interpreter's flat path (`runRegion`, `../execute.ts`) reads it too, for
  // its start state as well as its transitions. It used to take its states and
  // its `initial` node from every descendant, so a nested definition declared
  // before the outer machine's own gave the simulator a start the walk never had.
  //
  // A composite state USAGE that owns transitions is unaffected: it is a region of
  // its parent and stays inside it, which is the distinction the metaclass draws
  // (`StateDefinition` vs `StateUsage`).
  //
  // It stops below an entry, do or exit action as well (`do action d { state z; }`): what such an action holds is the
  // action's own behaviour, performed while its state is active, and not a state of this machine. Read as one, `z`
  // was published unreachable by the walk and taken as the start by the simulator's flat path.
  //
  // And at a part written in a state (`state a { part p { exhibit state q { … } } }`): the states and steps in it are those of the
  // machine the part exhibits, which runs beside this one ({@link heldByThing}).
  const within = (top: ElementId) => (el: ElementRecord): boolean => {
    for (let x: ElementRecord | undefined = el; x !== undefined && x.id !== top && x.ownerId !== top; x = x.ownerId === null ? undefined : model.get(x.ownerId)) if (heldByThing(model, x)) return false;
    for (let p: ElementId | null = el.ownerId; p != null && p !== top; p = model.get(p)?.ownerId ?? null) {
      const owner = model.get(p);
      if (owner?.eClass === 'StateDefinition' || owner?.attrs.stateSubaction !== undefined) return false;
    }
    return true;
  };
  // A state that redefines one holding substates and steps holds them too, before its own (T-115, {@link mergedFrom}).
  const merged = mergedFrom(model, regionId);
  const descendants = [
    ...(merged === undefined ? [] : model.descendants(merged.id).filter(within(merged.id))),
    ...model.descendants(regionId).filter(within(regionId)),
  ];
  // The nested definition itself is IN `descendants` (the boundary stops below
  // it) and is not a node: it is a machine of its own, or a definition no walk
  // enters. The machine is a node of its own region.
  const held = new Set<ElementId>(descendants.map((e) => e.id));
  const nodes = new Set<ElementId>([regionId]);
  for (const el of descendants) if (el.eClass !== 'StateDefinition') nodes.add(el.id);
  // Every step edge inside a region that has both endpoints, in declaration
  // order — which is the order the first-enabled tie-break is taken in.
  //
  // {@link STEP_EDGE_KINDS}, not `TransitionUsage` alone: a succession between
  // two states is the same edge written the other way round, and a relation that
  // held only one of the two spellings made the walk publish absences about the
  // other. Edges whose source is not a state on the active stack — an
  // `InitialNode`'s opening edge, a `do` action's own control flow — are still in
  // this list and inert in it: {@link stepCandidates} offers only what leaves the
  // stack, and `walkableTransitions` (`./explore.ts`) censuses only the same.
  //
  // A PAYLOAD DISQUALIFIES AN EDGE whatever it is spelled as. `payloadOf` is the
  // same reader `itemFlowsOf` uses, so an edge this relation drops for carrying an
  // item is exactly an edge the flow machinery already calls an item flow; the
  // census then accounts for it as one the walk does not follow and the machine is
  // refused rather than walked over a token whose payload nothing here models.
  const transitions = descendants.filter(
    (e) =>
      STEP_EDGE_KINDS.has(e.eClass) &&
      e.source?.[0] !== undefined &&
      e.target?.[0] !== undefined &&
      payloadOf(e) === undefined,
  );
  const region: MachineRegion = {
    root: regionId,
    bases: [],
    nodes,
    descendants,
    transitions,
    directStates: (containerId) => directStates(model, containerId),
    parentOf: (id) => (held.has(id) ? (model.get(id)?.ownerId === merged?.id ? regionId : (model.get(id)?.ownerId ?? null)) : null),
    inheritedFrom: () => undefined,
  };
  cache.regions.set(regionId, region);
  return region;
}

const THINGS: ReadonlySet<string> = new Set(['PartUsage', 'PartDefinition', 'ItemUsage', 'ItemDefinition', 'PortUsage', 'PortDefinition', 'OccurrenceUsage', 'OccurrenceDefinition', 'ConnectionUsage', 'ConnectionDefinition', 'InterfaceUsage', 'InterfaceDefinition']);
/** Is `x` a part or another thing, and no behaviour? A machine in it is its own, whatever holds the thing. */
export const isThing = (x: ElementRecord): boolean => THINGS.has(x.eClass);
/** Is `x` a state or a step written directly in a thing? */
function heldByThing(model: Model, x: ElementRecord): boolean {
  if (!STATE_HOLDERS.has(x.eClass) && !STEP_EDGE_KINDS.has(x.eClass)) return false;
  const owner = x.ownerId === null ? undefined : model.get(x.ownerId);
  return owner !== undefined && isThing(owner);
}

/** A usage that is a machine of its own, not a composite state inside another machine. */
export function isMachineRoot(model: Model, m: ElementRecord): boolean {
  for (let p: ElementId | null | undefined = m.ownerId; p != null; p = model.get(p)?.ownerId) {
    const o = model.get(p);
    if (o && o.attrs.isLibrary !== true && model.children(p).some((c) => c.eClass === 'TransitionUsage')) return false;
    if (o && isThing(o)) return true;
  }
  return true;
}

/**
 * Can a state `s` that a state redefines be merged into the redefining state? A redefining usage is a subsetting
 * usage and so inherits the features of what it redefines (SysML v2 Part 1 §7.6: "a redefining usage replaces the
 * redefined usage"; a subsetting usage "inherit[s] the features and structure" of the subsetted one). This view merges
 * only what it can read whole: `s` holds nothing but substates and steps between them (no entry, do, exit, attribute,
 * start or history marker, modifier or redefinition of its own).
 */
function mergeableBody(model: Model, s: ElementRecord): boolean {
  if (s.eClass !== 'StateUsage' || Object.keys(s.attrs).length > 0) return false;
  const kids = model.children(s.id);
  if (kids.length === 0) return false;
  if (!kids.every((c) => c.eClass === 'StateUsage' || c.eClass === 'TransitionUsage')) return false;
  return !model.descendants(s.id).some((d) => d.eClass === 'Redefinition');
}

/** The state `id` redefines, when {@link mergeableBody} says its members are the redefining state's too. */
function mergedFrom(model: Model, id: ElementId): ElementRecord | undefined {
  const cache = cacheFor(model);
  const hit = cache.merged.get(id);
  if (hit !== undefined) return hit ?? undefined;
  let out: ElementRecord | null = null;
  if (model.get(id)?.eClass === 'StateUsage') {
    const rels = model.relationshipsFrom(id).filter((r) => r.eClass === 'Redefinition');
    const to = rels.length === 1 ? rels[0].target?.[0] : undefined;
    const s = to === undefined ? undefined : model.get(to);
    if (s !== undefined && mergeableBody(model, s)) out = s;
  }
  cache.merged.set(id, out);
  return out ?? undefined;
}

/**
 * The machine usages `id` redefines, subsets or refers to (`exhibit state s :>> Eng::s`, `state s :> m0`, `exhibit m0;`), when `id`
 * is a machine usage (not a state def): it has what they hold, as it has what its definition holds (SysML v2 §7.6.3: "redefinition
 * is a kind of subsetting", and a usage inherits the features of what it subsets). A library's, and one that holds `id`, are none.
 */
function generalMachineUsages(model: Model, id: ElementId): ElementRecord[] {
  const m = model.get(id);
  if (m === undefined || (m.eClass !== 'StateUsage' && m.eClass !== 'ExhibitStateUsage')) return [];
  // (A state whose body `ownRegion` already merges from the state it redefines, {@link mergedFrom}, is not read twice.)
  const merged = mergedFrom(model, id)?.id;
  const out = new Map<ElementId, ElementRecord>();
  // `exhibit m0;` keeps the name of what it exhibits, and no reference to it.
  if (m.attrs.byName === true && m.declaredName !== undefined) {
    const t = resolveFullName(model, m.declaredName, m.ownerId, { exclude: id });
    if (t !== undefined && (t.eClass === 'StateUsage' || t.eClass === 'ExhibitStateUsage') && t.attrs.isLibrary !== true) out.set(t.id, t);
  }
  for (const r of model.relationshipsFrom(id)) {
    if (r.eClass !== 'Redefinition' && r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
    for (const to of r.target ?? []) {
      const t = model.get(to);
      if (t === undefined || t.id === id || t.id === merged || (t.eClass !== 'StateUsage' && t.eClass !== 'ExhibitStateUsage') || t.attrs.isLibrary === true) continue;
      if (!model.ancestors(t.id).some((a) => a.id === id)) out.set(t.id, t);
    }
  }
  return [...out.values()];
}

/** The machines `id` is read together with, when it is read together with any: the `state def`s it specialises or is typed by, and {@link generalMachineUsages}. */
export function machineGenerals(model: Model, id: ElementId): ElementRecord[] {
  const m = model.get(id);
  if (m === undefined || (m.eClass !== 'StateDefinition' && m.eClass !== 'StateUsage' && m.eClass !== 'ExhibitStateUsage')) return [];
  const defs = model.typesOf(id).filter((g) => g.eClass === 'StateDefinition' && g.attrs.isLibrary !== true);
  return [...defs, ...generalMachineUsages(model, id).filter((g) => !defs.some((d) => d.id === g.id))];
}

/** Is `m` a usage that stands in no state of another machine, and no machine that writes steps? */
export function isLoneMachineUsage(model: Model, m: ElementRecord): boolean {
  return isMachineRoot(model, m) && !model.ancestors(m.id).some((a) => STATE_HOLDERS.has(a.eClass));
}

/** Is it an attribute stated anew without its keyword: `:>> g := 1;`? */
export const redefinesAttribute = (model: Model, c: ElementRecord): boolean =>
  c.eClass === 'ReferenceUsage' && model.relationshipsFrom(c.id).some((r) => r.eClass === 'Redefinition' && model.get(r.target?.[0] ?? '')?.eClass === 'AttributeUsage');

/** The longest chain of general machines read through; a longer one is refused as a `cycle`. */
const MAX_GENERAL_CHAIN = 8;

/**
 * A machine read through its general machine: the general's region (ids kept)
 * followed by the machine's own nodes and steps.
 *
 * The generals are {@link machineGenerals}: the non-library `state def`s the
 * machine specialises or is typed by, and the machine usages it redefines,
 * subsets or refers to. A usage with nothing of its own has all it does from
 * them, and is run so; the walk reports it through its definition
 * (`stateMachinesIn`, `./explore`). Two or more are read
 * in declaration order when they share no id or declared name. `parentOf` a
 * general's root is the machine, `inheritedFrom` names the general for every
 * node it declares, `descendants` and `transitions` list the generals' first
 * (the first-enabled tie-break takes the inherited step before an own one),
 * `directStates` of the machine lists the inherited states before its own,
 * and the one start is the one `InitialNode` of the merged list. A redefinition
 * is read where it stands for what it redefines whole (T-115): `state :>> s;`
 * is `s`, a `state r :>> s { … }`, named or not, over an `s` with nothing of its own is
 * `r` in its place (the generals' steps over `s` read `r`), a transition that
 * redefines an inherited one replaces it. Where the shape is not one this view
 * reads, `refused` says which and the region is the machine's own: two
 * generals sharing a name, two starts, a cycle or a chain over
 * {@link MAX_GENERAL_CHAIN}, any other redefinition, or an own usage that takes
 * a name the general already holds.
 */
function inheritedRegion(model: Model, id: ElementId, chain: readonly ElementId[]): MachineRegion {
  const cache = cacheFor(model);
  const hit = cache.inherited.get(id);
  if (hit) return hit;
  const own = ownRegion(model, id);
  const m = model.get(id);
  const name = (e: ElementId): string => model.qualifiedName(e);
  const refuse = (why: NonNullable<MachineRegion['refused']>['why'], at: ElementId, sentence: string): MachineRegion => {
    const r: MachineRegion = { ...own, refused: { why, at, sentence } };
    if (chain.length === 0) cache.inherited.set(id, r);
    return r;
  };
  const generals = machineGenerals(model, id);
  const reads =
    generals.length > 0 &&
    (m!.eClass === 'StateDefinition' ||
      isLoneMachineUsage(model, m!) ||
      ((own.transitions.length > 0 || model.relationshipsFrom(id).some((r) => r.eClass === 'Redefinition' && generals.some((g) => g.eClass !== 'StateDefinition' && r.target?.includes(g.id)))) && isMachineRoot(model, m!)));
  if (!reads) {
    cache.inherited.set(id, own);
    return own;
  }
  // Every general is read through ITS own general (a cycle, or a chain too long, refuses the machine).
  const parts: Array<{ g: ElementId; b: MachineRegion; ids: Set<ElementId> }> = [];
  for (const gr of generals) {
    const g = gr.id;
    if (g === id || chain.includes(g)) {
      return refuse('cycle', id, `${name(id)} specialises a chain of general machines this walk does not read (a cycle, or longer than ${MAX_GENERAL_CHAIN})`);
    }
    const b = inheritedRegion(model, g, [...chain, id]);
    if (b.refused) return refuse(b.refused.why, b.refused.at, b.refused.sentence);
    // The chain is measured on the general's own view, which a cached answer carries, not on the path this call came down.
    if (b.bases.length >= MAX_GENERAL_CHAIN) {
      return refuse('cycle', id, `${name(id)} specialises a chain of general machines this walk does not read (a cycle, or longer than ${MAX_GENERAL_CHAIN})`);
    }
    parts.push({ g, b, ids: new Set<ElementId>([g, ...b.descendants.map((e) => e.id)]) });
  }
  // `state st : D :> m0;` with `state m0 : D;`: what D holds is had once, through m0, which may state some of it anew.
  for (let i = parts.length - 1; i >= 0; i--) if (parts.some((q, k) => k !== i && q.b.bases.includes(parts[i]!.g))) parts.splice(i, 1);
  // Two general machines are read one after the other, in declaration order, only when they share nothing and
  // declare no name twice: a state or step both hold under one name has no single meaning here.
  if (parts.length > 1) {
    const seenIds = new Set<ElementId>();
    const seenNames = new Map<string, ElementId>();
    for (const p of parts) {
      for (const x of p.ids) {
        if (seenIds.has(x)) {
          return refuse('two-generals', id, `${name(id)} has two general machines (${parts.map((q) => name(q.g)).join(' and ')}) that share ${name(x)}`);
        }
        seenIds.add(x);
      }
      for (const e of p.b.descendants) {
        if (!isUsage(e.eClass) || !e.declaredName) continue;
        const other = seenNames.get(e.declaredName);
        if (other !== undefined && !p.ids.has(other)) {
          return refuse('two-generals', id, `${name(id)} has two general machines (${parts.map((q) => name(q.g)).join(' and ')}) that both declare \`${e.declaredName}\``);
        }
        seenNames.set(e.declaredName, e.id);
      }
    }
  }
  const gids = parts.map((p) => p.g);
  const baseDesc = parts.flatMap((p) => p.b.descendants);
  const baseTrans = parts.flatMap((p) => p.b.transitions);
  const baseTransIds = new Set(baseTrans.map((t) => t.id));
  const rootStates = parts.flatMap((p) => p.b.directStates(p.g));
  const baseStates = new Set(rootStates.map((x) => x.id));
  const rootOwners = new Set<ElementId>(parts.flatMap((p) => [p.g, ...p.b.bases]));
  // What the machine redefines. SysML v2 gives a redefinition of an inherited member a meaning only where the
  // redefining one can stand for it whole, so each form is read where that is so and refused (`redefined`) otherwise:
  //  - `state :>> s;` (no body) is the state it redefines: a step that names it resolves to `s`;
  //  - `state r :>> s { … }` over an `s` that holds nothing of its own (no substate, entry, do or exit, no attribute)
  //    is `r` in the place of `s`: nothing of `s` is left to merge, so its replacement and its redefinition agree, and
  //    the steps the general writes over `s` read `r`. Over an `s` that holds something, the redefinition would inherit
  //    that and merge it with its own, which this view does not do;
  //  - a transition `t2 :>> t1` (the API only: the grammar has no redefining transition) replaces `t1` when it has both
  //    ends and states every attribute `t1` carries (trigger, guard, effect), with no payload or body on either.
  const alias = new Map<ElementId, ElementId>(); // `state :>> s;` → s
  const replaced = new Map<ElementId, ElementId>(); // s → the redefining state that holds a body
  const replacedTr = new Map<ElementId, ElementId>(); // t1 → t2
  const goneAttrs = new Set<ElementId>(); // attributes of a general the machine states anew
  const droppedOwn = new Set<ElementId>();
  const sentenceAt = (e: ElementRecord, why: string): string => `${name(e.id)} redefines a member of a general machine${why ? `: ${why}` : ''}`;
  for (const e of own.descendants) {
    const rels = model.relationshipsFrom(e.id).filter((r) => r.eClass === 'Redefinition');
    if (rels.length === 0) {
      // A parameter stated again is the general's, which it redefines without saying so (SysML v2 §7.17.2).
      const same = e.ownerId === id && e.attrs.direction !== undefined ? baseDesc.find((d) => d.ownerId !== null && rootOwners.has(d.ownerId) && d.declaredName === e.declaredName && d.attrs.direction === e.attrs.direction) : undefined;
      if (same !== undefined && e.declaredName !== undefined && e.attrs.value === undefined && !goneAttrs.has(same.id)) goneAttrs.add(same.id);
      continue;
    }
    const to = rels[0].target?.[0];
    if (e.ownerId !== id || rels.length !== 1 || to === undefined) return refuse('redefined', e.id, sentenceAt(e, 'not a direct member written in the machine, or redefining two'));
    const kids = model.children(e.id).filter((c) => c.eClass !== 'Redefinition');
    const redefinedAttribute = model.get(to);
    if ((e.eClass === 'AttributeUsage' || redefinesAttribute(model, e)) && redefinedAttribute?.eClass === 'AttributeUsage' && redefinedAttribute.ownerId !== null && rootOwners.has(redefinedAttribute.ownerId)) {
      // `attribute :>> lim = 1;`: the machine's own stands for the general's, and gives it its value (§7.6.3). A region of a
      // parallel state reads its names where it is written, and would find the general's.
      if (goneAttrs.has(to)) return refuse('redefined', e.id, sentenceAt(e, 'the attribute is redefined twice'));
      if (baseDesc.some((d) => d.eClass !== 'TransitionUsage' && isMarkedParallel(d)) || parts.some((q) => isMarkedParallel(model.get(q.g)!))) {
        return refuse('redefined', e.id, sentenceAt(e, 'a region of a parallel state would read the attribute it redefines'));
      }
      if (e.attrs.value !== undefined && [redefinedAttribute, ...redefinedClosure(model, redefinedAttribute)].some((g) => g.attrs.value !== undefined && g.attrs.defaultValue !== true)) {
        return refuse('redefined', e.id, sentenceAt(e, 'the attribute has a value there that is no default, and it is given another here'));
      }
      goneAttrs.add(to);
      continue;
    }
    if (e.eClass === 'StateUsage' && baseStates.has(to)) {
      if (Object.keys(e.attrs).length > 0) return refuse('redefined', e.id, sentenceAt(e, 'it carries a modifier'));
      if (replaced.has(to) || (kids.length > 0 && [...alias.values()].includes(to))) return refuse('redefined', e.id, sentenceAt(e, 'the state is redefined twice'));
      if (kids.length === 0) {
        alias.set(e.id, to);
        droppedOwn.add(e.id);
      } else {
        const sEl = model.get(to)!;
        if (model.children(to).some((c) => c.eClass !== 'Redefinition') || Object.keys(sEl.attrs).length > 0) {
          // The redefining state inherits what the redefined one holds (Part 1 §7.6), merged with its own body. Read
          // when that is substates and steps only and no name is held twice; anything else is not read.
          if (!mergeableBody(model, sEl) || mergedFrom(model, e.id)?.id !== to) {
            return refuse('redefined', e.id, sentenceAt(e, `${name(to)} holds ${Object.keys(sEl.attrs).length > 0 ? 'a modifier' : 'something other than substates and steps between them (an entry, do or exit action, an attribute, a start, or a redefinition)'} that the redefinition inherits and this view does not merge`));
          }
          const held = new Set(model.children(to).filter((c) => c.declaredName !== undefined).map((c) => c.declaredName));
          const twice = kids.find((c) => c.declaredName !== undefined && held.has(c.declaredName));
          if (twice) return refuse('redefined', e.id, sentenceAt(e, `${twice.declaredName} is a name ${name(to)} already holds, which the redefining state inherits; a redefinition would have to say \`:>>\``));
        }
        replaced.set(to, e.id);
      }
      for (const c of model.children(e.id)) if (c.eClass === 'Redefinition') droppedOwn.add(c.id);
      droppedOwn.add(e.id); // re-added below for a replacement
      continue;
    }
    const t1 = model.get(to);
    if (e.eClass === 'TransitionUsage' && t1 !== undefined && t1.eClass === 'TransitionUsage' && baseTransIds.has(to) && t1.ownerId !== null && rootOwners.has(t1.ownerId)) {
      const bodied = (x: ElementRecord): boolean => model.children(x.id).some((c) => c.eClass !== 'Redefinition');
      if (
        e.source?.[0] === undefined || e.target?.[0] === undefined || payloadOf(e) !== undefined ||
        bodied(e) || bodied(t1) || replacedTr.has(to) ||
        Object.keys(t1.attrs).some((k) => !(k in e.attrs))
      ) {
        return refuse('redefined', e.id, sentenceAt(e, 'it does not state both ends and every trigger, guard and effect of the step it replaces'));
      }
      replacedTr.set(to, e.id);
      for (const c of model.children(e.id)) if (c.eClass === 'Redefinition') droppedOwn.add(c.id);
      continue;
    }
    return refuse('redefined', e.id, sentenceAt(e, ''));
  }
  // `droppedOwn` holds a plain alias and the relationships of a redefinition; a body redefinition stays.
  for (const r of replaced.values()) droppedOwn.delete(r);
  const movedIds = new Set<ElementId>();
  for (const r of replaced.values()) {
    movedIds.add(r);
    for (const d of model.descendants(r)) movedIds.add(d.id);
  }
  const aliasKids = (e: ElementRecord): boolean => {
    for (let p: ElementId | null = e.ownerId; p != null; p = model.get(p)?.ownerId ?? null) if (alias.has(p)) return true;
    return false;
  };
  const dropped = new Set<ElementId>(droppedOwn);
  for (const e of own.descendants) if (aliasKids(e)) dropped.add(e.id);
  const movedOwn = own.descendants.filter((e) => movedIds.has(e.id) && !dropped.has(e.id));
  const ownKept = own.descendants.filter((e) => !dropped.has(e.id) && !movedIds.has(e.id));
  // Own steps name the redefining state. One with no name of its own is named as the one it redefines, so a step that names that one
  // means it; where it has a name, a step that names the replaced state reads a name this machine no longer holds.
  for (const [s, r] of replaced) if (model.get(r)?.declaredName === undefined) alias.set(s, r);
  const rename = <T extends ElementRecord>(e: T, map: ReadonlyMap<ElementId, ElementId>): T => {
    if (![...(e.source ?? []), ...(e.target ?? [])].some((x) => map.has(x))) return e;
    return { ...e, source: e.source?.map((x) => map.get(x) ?? x), target: e.target?.map((x) => map.get(x) ?? x) } as T;
  };
  const named = [...ownKept, ...movedOwn].find((e) => [...(e.source ?? []), ...(e.target ?? [])].some((x) => replaced.has(x) && !alias.has(x)));
  if (named) return refuse('redefined', named.id, `${name(named.id)} names a state that a state of this machine redefines`);
  const ownOut = ownKept.map((e) => rename(e, alias));
  const movedOut = movedOwn.map((e) => rename(e, alias));
  // The general's elements, the replaced state's place taken by its replacement and the replaced steps gone.
  const goneTr = new Set<ElementId>(replacedTr.keys());
  const baseOut: ElementRecord[] = [];
  const inS = new Set<ElementId>();
  for (const sId of replaced.keys()) for (const d of model.descendants(sId)) inS.add(d.id);
  for (const e of baseDesc) {
    if (goneTr.has(e.id) || (e.ownerId !== null && goneTr.has(e.ownerId))) continue;
    if (goneAttrs.has(e.id) || (e.ownerId !== null && goneAttrs.has(e.ownerId))) continue;
    if (replaced.has(e.id)) {
      const r = replaced.get(e.id)!;
      const inR = new Set<ElementId>([r, ...model.descendants(r).map((d) => d.id)]);
      const mine = movedOut.filter((d) => inR.has(d.id));
      // What the replaced state holds comes first, then the replacing state's own (the flattened twin's order).
      baseOut.push(...mine.filter((d) => d.id === r), ...baseDesc.filter((d) => inS.has(d.id)).map((d) => rename(d, replaced)), ...mine.filter((d) => d.id !== r));
      continue;
    }
    if (inS.has(e.id)) continue;
    const touches = [...(e.source ?? []), ...(e.target ?? [])].some((x) => replaced.has(x));
    if (touches) {
      const ends = [...(e.source ?? []), ...(e.target ?? [])];
      // `entry; then a;` where the machine states `a` anew: it opens in the state that stands for `a` ({@link entryOpening}).
      const opens = SUCCESSION_KINDS.has(e.eClass) && model.get(e.source?.[0] ?? '')?.attrs.stateSubaction === 'entry' && !replaced.has(e.source![0]!);
      if (!opens && (!baseTransIds.has(e.id) || !ends.every((x) => model.get(x)?.eClass === 'StateUsage'))) {
        return refuse('redefined', e.id, `${name(e.id)} names a state that a state of this machine redefines, other than as a step between states`);
      }
      baseOut.push(rename(e, replaced));
      continue;
    }
    baseOut.push(e);
  }
  const taken = new Set<string>();
  for (const e of baseOut) if (!movedIds.has(e.id) && isUsage(e.eClass) && e.declaredName) taken.add(e.declaredName);
  const clash = ownKept.find((e) => isUsage(e.eClass) && e.declaredName !== undefined && taken.has(e.declaredName));
  if (clash) return refuse('redefined', clash.id, `${name(clash.id)} takes a name its general machine already holds`);
  // `in x : Integer = 1;` as the first parameter is the first of the general, whatever it is called there (KerML 7.4.7.2). One
  // under the same name is no other.
  const otherName = (e: ElementRecord): ElementRecord | undefined => parametersFor(model, e).find((p) => p.declaredName !== e.declaredName);
  const inPlace = ownKept.find((e) => e.ownerId === id && otherName(e) !== undefined);
  if (inPlace) return refuse('redefined', inPlace.id, `${name(inPlace.id)} is by its place the parameter ${name(otherName(inPlace)!.id)} of its general machine`);
  // A name in a guard or an action of the general is what it is where that is written. One the machine has of its own under that name
  // is another feature, and a walk keeps one value per name: it read the machine's own for the general's.
  const mine = new Map(ownKept.filter((e) => e.ownerId === id && isUsage(e.eClass) && e.declaredName !== undefined).map((e) => [e.declaredName!, e]));
  for (const p of mine.size === 0 ? [] : parts) {
    const there = regionScope(model, p.g);
    const touches = [
      ...p.b.transitions.flatMap((t) => [guardTouch(model, t, there), effectTouch(model, t, there)?.touch]),
      ...p.b.descendants.filter((e) => e.attrs.stateSubaction !== undefined).map((e) => touchOf(model, e, there)),
      ...(['entry', 'do', 'exit'] as const).flatMap((phase) => rootBehaviours(model, p.g, phase)).map((e) => touchOf(model, e, there)),
    ];
    for (const n of new Set(touches.flatMap((t) => (t === undefined ? [] : [...t.reads, ...t.writes])))) {
      const [e, other] = [mine.get(n), there.feature(n) ?? there.around(n)];
      if (e === undefined || other === undefined || other.id === e.id || redefinedClosure(model, e).some((g) => g.id === other.id)) continue;
      return refuse('redefined', e.id, `${name(e.id)} has the name of ${name(other.id)}, which ${name(p.g)} reads under it, and is another feature`);
    }
  }
  // `parallel` is written on the machine, and what its general holds is performed as the general says: together with states or
  // steps of its own, one of the two would be read the other way.
  const together = [
    ...(isMarkedParallel(m!) || own.directStates(id).length > 0 || own.transitions.length > 0 ? [isMarkedParallel(m!)] : []),
    ...parts.filter((p) => p.b.directStates(p.g).length > 0).map((p) => isMarkedParallel(model.get(p.g)!) || inheritsParallel(model, p.g)),
  ];
  if (together.some((x) => x !== together[0])) {
    return refuse('redefined', id, `${name(id)} and its general machine are not both \`parallel\`, and one holds states or steps beside the other's (SysML v2 §7.18.2)`);
  }
  const descendants = [...baseOut, ...ownOut];
  const opened = new Set<ElementId | null>([id, ...parts.flatMap((p) => [p.g, ...p.b.bases])]); // a nested state's start is its own
  if (descendants.filter((e) => e.eClass === 'InitialNode' && opened.has(e.ownerId)).length > 1) {
    return refuse('two-starts', id, `${name(id)} and its general machine each open at a start node of their own`);
  }
  const bases = parts.flatMap((p) => [p.g, ...p.b.bases]);
  const ownHeld = new Set<ElementId>([...ownOut, ...movedOut].map((e) => e.id));
  const transIds = new Set<ElementId>([
    ...baseTrans.filter((t) => !goneTr.has(t.id)).map((t) => t.id),
    ...own.transitions.filter((t) => !dropped.has(t.id)).map((t) => t.id),
  ]);
  const nodes = new Set<ElementId>();
  for (const p of parts) for (const n of p.b.nodes) if (!replaced.has(n)) nodes.add(n);
  for (const n of own.nodes) if (!dropped.has(n)) nodes.add(n);
  const replacers = new Set(replaced.values());
  const region: MachineRegion = {
    root: id,
    bases,
    // (What a general replaces of its own general's is replaced here too.)
    superseded: new Set([...parts.flatMap((p) => [...(p.b.superseded ?? [])]), ...goneTr]),
    nodes,
    descendants,
    transitions: descendants.filter((e) => transIds.has(e.id)),
    directStates: (containerId) =>
      containerId === id
        ? [
            ...rootStates.map((x) => (replaced.has(x.id) ? own.descendants.find((d) => d.id === replaced.get(x.id))! : x)),
            ...own.directStates(id).filter((d) => !dropped.has(d.id) && !replacers.has(d.id)),
          ]
        : directStates(model, containerId),
    parentOf: (x) => {
      if (gids.includes(x)) return id;
      if (replaced.has(x)) return null;
      if (ownHeld.has(x)) return own.parentOf(x);
      const up = parts.map((p) => p.b.parentOf(x)).find((v) => v !== null) ?? null;
      return up !== null && replaced.has(up) ? replaced.get(up)! : up;
    },
    inheritedFrom: (x) => {
      if (ownHeld.has(x) || x === id) return undefined;
      const p = parts.find((q) => q.ids.has(x));
      return p ? (p.b.inheritedFrom(x) ?? p.g) : parts.length === 1 ? parts[0].g : undefined;
    },
  };
  if (chain.length === 0) cache.inherited.set(id, region);
  return region;
}

/**
 * The elements a region is made of: its descendants, stopping at a nested
 * `state def` ({@link machineRegion}). A fresh array, as it always was.
 */
export function regionDescendants(model: Model, regionId: ElementId): ElementRecord[] {
  return machineRegion(model, regionId).descendants.slice();
}

/**
 * Every step edge inside a region that has both endpoints, in declaration
 * order — which is the order the first-enabled tie-break is taken in
 * ({@link machineRegion}, which says what makes an edge a step).
 */
export function regionTransitions(model: Model, regionId: ElementId): readonly ElementRecord[] {
  return machineRegion(model, regionId).transitions;
}

/**
 * The literal value of a feature (`attrs.value`), or `undefined` if none/expr.
 */
export function literalValueOf(feat: ElementRecord | undefined): unknown {
  if (!feat) return undefined;
  const raw = feat.attrs.value;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') return keptNumber(raw, statedRational(raw, feat.attrs.valueText));
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  const string = stringValue(s);
  if (string !== undefined) return string;
  // A self-contained literal expression (e.g. "5", "true") with no references.
  try {
    return keptOf(evaluateHeld(parseExpr(s), () => undefined, () => undefined, {}));
  } catch {
    return undefined;
  }
}

/** Is `f` written in an action of the machine `root` (a state's behaviour, an effect, an action declared beside the states)? */
function insideAction(model: Model, f: ElementRecord, root: ElementId): boolean {
  for (let up = f.ownerId; up !== null && up !== root; up = model.get(up)?.ownerId ?? null) {
    const o = model.get(up);
    if (o === undefined) return false;
    if (isActionStep(o) || o.eClass === 'ActionDefinition') return true;
  }
  return false;
}

/**
 * Is the attribute `own` of a state, which hides `outer`, mixed with it by a store of names? It is where anything outside
 * the state reads or sets the name, or what rests on it, and anywhere where `own` states no value to open with.
 */
function namedBeside(model: Model, machine: ElementRecord, descendants: readonly ElementRecord[], own: ElementRecord, outer: ElementRecord): boolean {
  const scope = regionScope(model, machine.id);
  const heldIn = own.ownerId!;
  const valued = literalValueOf(own) !== undefined;
  const elements = new Map([...descendants, ...descendants.flatMap((d) => model.descendants(d.id))].map((d) => [d.id, d]));
  for (const d of elements.values()) {
    if (d.id === own.id || (valued && (d.id === heldIn || model.ancestors(d.id).some((a) => a.id === heldIn)))) continue;
    if (d.eClass === 'AssignmentActionUsage' && unquoteName(strAttr(d, 'target') ?? strAttr(d, 'referent') ?? d.declaredName) === own.declaredName) return true;
    for (const k of ['value', 'expression', 'condition', 'guard', 'until', 'collection', 'from', 'to', 'effect'] as const) {
      const text = d.attrs[k];
      if (typeof text !== 'string' || (d.eClass === 'ConstraintUsage' && k === 'expression')) continue;
      const parts = k === 'effect' && isAssignmentText(text) ? text.split(/:?=/) : [text];
      for (const n of parts.flatMap((t) => quantityRefsIn(t) ?? headsReadIn(t) ?? [own.declaredName!])) {
        if (n.split('.')[0] === own.declaredName) return true;
        const f = scope.feature(n);
        if (f !== undefined && scope.rests(f).on.has(outer.id)) return true;
      }
    }
  }
  return false;
}

/** Does an expression or an assignment inside `step` name `name`? */
export function usesName(model: Model, step: ElementId, name: string): boolean {
  return model.descendants(step).some(
    (d) =>
      (d.eClass === 'AssignmentActionUsage' && unquoteName(strAttr(d, 'target') ?? strAttr(d, 'referent') ?? d.declaredName) === name) ||
      ['value', 'expression', 'condition', 'guard', 'until', 'collection', 'from', 'to'].some((k) => typeof d.attrs[k] === 'string' && (headsReadIn(d.attrs[k]) ?? ['*']).some((h) => h === name || h === '*')),
  );
}

/**
 * Seed the store from literal feature values in the behavior, then overrides.
 *
 * Here rather than in `../execute.ts` because it is the step relation's INITIAL
 * CONDITION: a walk that started from an empty store would evaluate the first
 * guard against a different world than the interpreter does, and the two would
 * diverge on the first `guard: 'ready'` in the corpus.
 *
 * A STATE MACHINE IS SEEDED FROM ITS REGION ({@link machineRegion}), the same
 * elements the walk and the interpreter step over, and not from every
 * descendant: an attribute written in a nested `state def` is that machine's
 * own, and seeded here it took the name (first name wins) from the outer
 * machine's. `region` is the view to read, for a caller that holds one; an
 * action has no region and reads its descendants.
 */
export function seedStore(
  model: Model,
  behavior: ElementRecord,
  store: Map<string, unknown>,
  initial?: Map<string, unknown> | Record<string, unknown>,
  region?: Pick<MachineRegion, 'descendants'>,
  apart?: (step: ElementId) => boolean,
): void {
  // A typed `exhibit state` is seeded from its region only where the region reads a general's states too.
  const viewed =
    behavior.eClass === 'ExhibitStateUsage' && machineRegion(model, behavior.id).bases.length > 0
      ? machineRegion(model, behavior.id).descendants
      : undefined;
  const seeded =
    region?.descendants ??
    viewed ??
    (behavior.eClass === 'StateDefinition' || behavior.eClass === 'StateUsage'
      ? machineRegion(model, behavior.id).descendants
      : model.descendants(behavior.id));
  const machine = isKindOf(behavior.eClass, 'StateUsage') || behavior.eClass === 'StateDefinition';
  const outer = machine ? undefined : combinedScope(model, behavior);
  const around = outer ?? regionScope(model, behavior.id);
  const own = new Map<string, ElementRecord>();
  // A feature that one here redefines under another name is that one, and starts as it does.
  const replaced = new Set(seeded.flatMap((f) => redefinedBy(model, f).map((g) => g.id)));
  for (const f of seeded) {
    // `assign n := 5;` says what n becomes and declares no n; nor is a feature of an action in a machine one of the machine's.
    if (!isUsage(f.eClass) || f.eClass === 'AssignmentActionUsage' || (machine && insideAction(model, f, behavior.id))) continue;
    // What an annotation gives (`@PropertyPattern { p = "…"; }`) is said of the machine, and is no value of it.
    if (f.ownerId !== null && model.get(f.ownerId)?.eClass === 'MetadataUsage') continue;
    // One the behaviour redefines has the name of the one it redefines.
    const name = f.declaredName ?? (f.ownerId === behavior.id && !isActionStep(f) && !isKindOf(f.eClass, 'StateUsage') ? effectiveNameOf(model, f) : undefined);
    if (!name) continue;
    const v = literalValueOf(f);
    if (v !== undefined && replaced.has(f.id) && around.known(name) !== name) continue;
    // A literal the checks read no value from (a binding holds the feature to another one) starts no run either.
    if (v !== undefined && around(name) === undefined && around.feature(name)?.id === f.id) continue;
    // A step of an action may have a feature of a name that means another one around it. The run holds values by name:
    // the step's is not taken for the other, and where the step uses it neither is known.
    if (outer !== undefined && v !== undefined && f.ownerId !== behavior.id) {
      const other = own.get(name) ?? outer.around(name);
      if (other !== undefined && other.id !== f.id) {
        // One that is run on its own has its features then ({@link enterBehavior} in `../execute.ts`).
        if (apart?.(f.ownerId!) !== true && usesName(model, f.ownerId!, name)) store.set(name, undefined);
        continue;
      }
    }
    if (v !== undefined && !own.has(name)) own.set(name, f);
    if (store.has(name)) continue;
    if (v !== undefined) store.set(name, v);
  }
  if (initial) {
    const entries = initial instanceof Map ? initial.entries() : Object.entries(initial);
    for (const [k, v] of entries) store.set(nameKept(store, around, k), v);
  }
}

/**
 * The attributes a walk seeded from a DEFAULT value and a guard or atom reads.
 *
 * `attribute n : Integer default 0` is a start value a specialisation may
 * redefine, where `attribute n = 0` is not, and the walk seeds both the same
 * way ({@link seedStore}). A verdict that rests on the first is true of the
 * default and of nothing a redefinition chooses, so it carries a note naming
 * it: `n = 0 (default, redefinable)`. The note moves no verdict; it says what
 * the verdict holds for.
 *
 * "DEPENDS ON" IS "IS READ BY": a name some transition guard of the machine's
 * region reads, or one of `exprTexts` (the property's own atoms). That is an
 * upper bound — a guard that never decides anything still names its
 * attribute — which is the safe side for a disclosure. Only the feature
 * {@link seedStore} would seed from (the first with a literal value, in region
 * order) counts, so a `=` redefinition of a defaulted attribute is not noted.
 * Each name once, in first-read order.
 */
export function defaultsReadBy(
  model: Model,
  machineId: ElementId,
  exprTexts: readonly (string | undefined)[] = [],
): string[] {
  const machine = model.get(machineId);
  if (!machine) return [];
  const region = machineRegion(model, machineId);
  const texts: string[] = [];
  for (const tr of region.transitions) {
    const g = guardTextOf(tr);
    if (g !== undefined) texts.push(g);
  }
  for (const t of exprTexts) if (t !== undefined && t.trim() !== '') texts.push(t);
  const read: string[] = [];
  for (const t of texts) {
    try {
      for (const n of namesReadIn(parseExpr(t))) if (!read.includes(n)) read.push(n);
    } catch {
      // Not an expression (a `state X` atom, say): it reads no attribute.
    }
  }
  if (read.length === 0) return [];
  const seeded = new Map<string, ElementRecord>();
  for (const f of region.descendants) {
    if (!isUsage(f.eClass) || !f.declaredName || seeded.has(f.declaredName)) continue;
    if (literalValueOf(f) !== undefined) seeded.set(f.declaredName, f);
  }
  const notes: string[] = [];
  for (const n of read) {
    const f = seeded.get(n);
    if (f === undefined || f.attrs.defaultValue !== true) continue;
    const v = literalValueOf(f);
    notes.push(`${n} = ${typeof v === 'string' ? JSON.stringify(v) : String(v)} (default, redefinable)`);
  }
  return notes;
}

/* ──────────────────── state-machine reading primitives ──────────────────── */

/** A transition matches a fired trigger when its non-empty trigger equals it. */
export function triggerEquals(tr: ElementRecord, trigger: string): boolean {
  const t = tr.attrs.trigger;
  if (typeof t === 'string' && t !== '') return t === trigger;
  const tt = timeTriggerLabel(tr);
  return tt !== undefined && tt === trigger;
}

/** A completion transition carries no trigger. */
export function isCompletion(tr: ElementRecord): boolean {
  const t = tr.attrs.trigger;
  return (t === undefined || t === null || t === '') && timeTriggerLabel(tr) === undefined;
}

/**
 * The label a SysML v2 §7.18.3 time trigger (`accept after 5`, `accept after 5[min]`) is offered under:
 * `after 5`, `after 5[min]` — the text as written, so two different delays or units are two different events.
 * `accept at t` is offered as `at t` the same way; the clock reaches `t` once, or has passed it already and the transition is
 * never taken, so nothing that needs it to fire is claimed ({@link dwellTicks} is `undefined` for it).
 * `undefined` for a transition that carries none. The walk has no clock, so it offers this label as a named
 * event at any time (a clock-free over-approximation, see the `time` field of the semantic profile); the
 * interpreter runs such a machine on an abstract discrete clock where the duration is a literal positive integer
 * ({@link dwellTicks}), and refuses it otherwise.
 */
export function timeTriggerLabel(tr: ElementRecord): string | undefined {
  const t = tr.attrs.timeTrigger;
  return typeof t === 'string' && t.trim() !== '' ? `${tr.attrs.timeTriggerAt === true ? 'at' : 'after'} ${t.trim()}` : undefined;
}

/**
 * The one spelling of a dwell that reaches a label: `after(n)`, written as the
 * trigger. Shared by {@link afterDuration} and {@link isDwellLabel} so the two
 * readers of a dwell can never disagree on what one looks like.
 */
const AFTER_LABEL = /^after\s*\(\s*([0-9]+(?:\.[0-9]+)?)\s*\)$/;
/** A time-trigger label, `after 5`, `after 5[min]` or `at t` ({@link timeTriggerLabel}). */
const TIME_TRIGGER_LABEL = /^(?:after\s+[^\s(]|at\s+\S)/;

/** The dwell time of an `after(n)` timed transition, or `undefined`. */
export function afterDuration(tr: ElementRecord): number | undefined {
  const a = tr.attrs.after;
  if (typeof a === 'number') return a;
  const t = tr.attrs.trigger;
  if (typeof t === 'string') {
    const m = AFTER_LABEL.exec(t.trim());
    if (m) return Number(m[1]);
  }
  // A §7.18.3 time trigger: the delay as written, read only as a number where it is one (0 where it is an
  // expression). Nothing in the walk reads the number; it makes the transition a dwell for the gates.
  const tt = timeTriggerLabel(tr);
  if (tt !== undefined) {
    const n = Number.parseFloat(tt.slice('after'.length));
    return Number.isFinite(n) ? n : 0;
  }
  return undefined;
}

/**
 * The level below which an enabled transition is beaten: the innermost one an EVENT or a completion is enabled at. A
 * dwell beats nothing. Two states that both write `accept after 3` share a label and not an instant, each counting from
 * its own entry: a composite's fires while a substate waits out its own, where one event goes to the innermost state
 * that takes it. Read as one event, the composite's never fired and what it leads to was called unreachable.
 */
export function priorityLevel(enabled: readonly EnabledTransition[]): number {
  return Math.max(-1, ...enabled.filter((e) => e.maybe !== true && afterDuration(e.transition) === undefined).map((e) => e.level));
}

/** The outermost state (usage or definition) that holds an element: the machine its dwells are counted in. */
function machineRootOf(model: Model, el: ElementRecord): ElementId {
  let root = el.id;
  for (let o = el.ownerId; o != null; ) {
    const e = model.get(o);
    if (e === undefined || (e.eClass !== 'StateUsage' && e.eClass !== 'StateDefinition' && e.eClass !== 'ExhibitStateUsage')) break;
    root = e.id;
    o = e.ownerId;
  }
  return root;
}

/**
 * The text of a dwell's duration, or a refusal. A name (`accept after timeout`) is read as the literal the
 * attribute it names is bound to by `=` — never one given by `default` or `:=`, which stand against every assertion
 * and may be overridden; anything but a literal positive integer behind the name stays refused.
 */
function dwellText(model: Model, tr: ElementRecord): { text?: string; why?: string } {
  const raw = tr.attrs.timeTrigger;
  if (typeof raw !== 'string' || raw.trim() === '') return {};
  if (tr.attrs.timeTriggerAt === true) return { why: '`accept at` names an instant of a clock, and this reading counts only from the entry of a state' };
  const t = raw.trim();
  const named = /^([A-Za-z_][A-Za-z0-9_]*)\s*(\[[^\]]*\])?$/.exec(t);
  if (named === null) return { text: t };
  const hits: ElementRecord[] = [];
  for (let o = tr.ownerId; o != null && hits.length === 0; ) {
    for (const c of model.children(o)) if (c.eClass === 'AttributeUsage' && c.declaredName === named[1]) hits.push(c);
    o = model.get(o)?.ownerId ?? null;
  }
  if (hits.length !== 1) return { why: `\`${named[1]}\` does not name exactly one attribute` };
  const a = hits[0];
  if (a.attrs.value === undefined || a.attrs.initialValue === true || a.attrs.defaultValue === true) {
    return { why: `\`${named[1]}\` is not bound by \`=\` (a default or \`:=\` value may be overridden)` };
  }
  const v = String(a.attrs.value).trim();
  if (!/^[0-9]+$/.test(v)) return { why: `\`${named[1]}\` is bound to ${v}, not a literal whole number` };
  const unit = typeof a.attrs.unit === 'string' && a.attrs.unit !== '' ? a.attrs.unit : named[2]?.slice(1, -1);
  return { text: unit ? `${v}[${unit}]` : v };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The dwell counts of one machine (SysML v2 §7.18.3), each a tick count or the reason it has none. Unitless dwells
 * keep the abstract reading (`after 5` is 5 ticks). Where they carry units, every dwell of the machine must carry a
 * time unit; each is scaled to the finest unit used and the counts divided by their gcd, so `1 [s]` against
 * `500 [ms]` is 2 ticks against 1. A mix of unitless and united dwells, a non-time or unknown unit, or a count that
 * is no whole number in the finest unit is refused with the reason, for the whole machine.
 */
function dwellReading(model: Model, rootId: ElementId): Map<ElementId, number | string> {
  const cache = cacheFor(model);
  const hit = cache.dwells.get(rootId);
  if (hit) return hit;
  const out = new Map<ElementId, number | string>();
  cache.dwells.set(rootId, out);
  const trs = model.descendants(rootId).filter((e) => afterDuration(e) !== undefined);
  const items = trs.map((tr) => {
    const dt = dwellText(model, tr);
    const tt = typeof tr.attrs.timeTrigger === 'string' && tr.attrs.timeTrigger.trim() !== '';
    if (dt.why !== undefined) return { tr, why: dt.why };
    if (!tt) {
      const n = afterDuration(tr);
      return n !== undefined && Number.isInteger(n) && n >= 1 ? { tr, n, unit: undefined as string | undefined } : { tr, why: 'its duration is not a literal positive integer' };
    }
    const m = /^([0-9]+)\s*(?:\[([^\]]*)\])?$/.exec(dt.text!);
    if (m === null) return { tr, why: 'its duration is not a literal positive integer' };
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1) return { tr, why: 'its duration is not a literal positive integer' };
    return { tr, n, unit: m[2]?.trim() };
  });
  for (const i of items) if ('why' in i && i.why !== undefined) out.set(i.tr.id, i.why);
  const ok = items.filter((i): i is { tr: ElementRecord; n: number; unit: string | undefined } => 'n' in i);
  const united = ok.filter((i) => i.unit !== undefined && i.unit !== '');
  const refuseAll = (why: string): void => {
    for (const i of ok) out.set(i.tr.id, why);
  };
  if (united.length === 0) {
    for (const i of ok) out.set(i.tr.id, i.n);
    return out;
  }
  if (united.length !== ok.length) {
    refuseAll('the dwells of this machine mix unitless and united durations, which share no unit to count in');
    return out;
  }
  const scaled: { tr: ElementRecord; si: number; unit: string }[] = [];
  for (const i of united) {
    const u = unitBySymbol(i.unit!) ?? unitByName(i.unit!);
    if (u === undefined) return refuseAll(`the duration unit \`${i.unit}\` is unknown`), out;
    if (!dimEqual(u.dimension, dim({ T: 1 }))) return refuseAll(`the duration unit \`${i.unit}\` is not a unit of time`), out;
    scaled.push({ tr: i.tr, si: i.n * u.factorToSI, unit: i.unit! });
  }
  if (new Set(united.map((i) => i.unit)).size === 1) {
    for (const i of united) out.set(i.tr.id, i.n);
    cache.steps.set(rootId, `1 [${united[0]!.unit}]`);
    return out;
  }
  const finest = Math.min(...scaled.map((s) => (unitBySymbol(s.unit) ?? unitByName(s.unit))!.factorToSI));
  const counts = scaled.map((s) => s.si / finest);
  if (counts.some((c) => Math.abs(c - Math.round(c)) > 1e-9)) {
    refuseAll('the dwell durations are no whole numbers of the finest unit used');
    return out;
  }
  const ints = counts.map(Math.round);
  const g = ints.reduce(gcd);
  scaled.forEach((s, k) => out.set(s.tr.id, ints[k] / g));
  cache.steps.set(rootId, `${g} [${scaled.find((s) => (unitBySymbol(s.unit) ?? unitByName(s.unit))!.factorToSI === finest)!.unit}]`);
  return out;
}

/**
 * The number of ticks of the abstract discrete clock a dwell waits (SysML v2 §7.18.3 `accept after n`), where the
 * duration is a literal positive integer, or a name bound by `=` to one, and `undefined` for everything else (an
 * expression, zero, a fraction, a transition that is no dwell, units that cannot be compared — see
 * {@link dwellReading}). The interpreter runs, and a witness replays through, only a dwell this reads: no real time
 * is modelled, a tick is one abstract step.
 */
export function dwellTicks(tr: ElementRecord, model: Model): number | undefined {
  if (afterDuration(tr) === undefined) return undefined;
  const r = dwellReading(model, machineRootOf(model, tr)).get(tr.id);
  return typeof r === 'number' ? r : undefined;
}

/** How long one tick of the clock a run of the machine advances is, `10 [s]` for waits of 1 [min] and 50 [s]; `undefined` where its waits write no unit. */
export function clockStepOf(model: Model, machineId: ElementId): string | undefined {
  for (const t of machineRegion(model, machineId).descendants) {
    if (dwellTicks(t, model) !== undefined) return cacheFor(model).steps.get(machineRootOf(model, t));
  }
  return undefined;
}

/** Why a dwell has no tick count, when the reason is one {@link dwellReading} names (units, a name), else `undefined`. */
export function dwellWhyNot(tr: ElementRecord, model: Model): string | undefined {
  const r = dwellReading(model, machineRootOf(model, tr)).get(tr.id);
  return typeof r === 'string' ? r : undefined;
}

/**
 * Is this alphabet label a dwell spelled as a trigger, rather than an event an
 * environment sends?
 *
 * A STRING predicate, for the one reader that holds the alphabet and not the
 * walk: `MachineReach` carries `bounds.alphabet` but not `timedLabels`, and the
 * text report has to say which triggers the environment sentence is about
 * without adding a field to a payload two suites pin key-for-key. On a model the
 * CLI can load the two readings coincide — `after(n)` is the only spelling of a
 * dwell the notation has and it is a parse error there (correction 22) — and on
 * a factory-built one the `after(n)` string IS the label `timedLabels` holds.
 */
export function isDwellLabel(label: string): boolean {
  return AFTER_LABEL.test(label.trim()) || TIME_TRIGGER_LABEL.test(label.trim());
}

/**
 * Why the dwells inside the regions of a parallel state cannot be run or walked, or `undefined` when they can
 * (SysML v2 §7.18.2, §7.18.3). A tick of the abstract discrete clock advances every active state's counter in every
 * region at once, and the dwells then enabled fire as an event offered to the regions does, in declaration order.
 * The interpreter fires a dwell by each state's own entry time, so a dwell label two regions both carry fires in the
 * region whose count is met and not in the other; the walk offers such a label to each region independently (each
 * region may take it or not on one step, {@link candidatesOf} in parallel.ts), a superset of the clocked runs whose
 * existential results still replay through the interpreter. A dwell that is no literal positive integer has no clocked
 * reading and is refused. `regionTrs` are the transitions written inside `p`; `regionOf` is kept for callers.
 */
export function regionDwellRefusal(
  model: Model,
  regionTrs: readonly ElementRecord[],
  regionOf: (tr: ElementRecord) => ElementId | undefined,
  pName: string,
): string | undefined {
  const dwells = regionTrs.filter((t) => afterDuration(t) !== undefined);
  if (dwells.length === 0) return undefined;
  const bad = dwells.find((t) => dwellTicks(t, model) === undefined);
  if (bad !== undefined) {
    const why = dwellWhyNot(bad, model);
    return `a region of its parallel state ${pName} has a timed (\`after\`) transition whose duration is not a literal positive integer, which the interpreter's abstract clock does not count${why ? ` (${why})` : ''}, so no verdict is given over it`;
  }
  void regionOf;
  return undefined;
}

/** The trigger label of a transition (empty for completion transitions). */
export function triggerLabelOf(tr: ElementRecord): string {
  const t = tr.attrs.trigger;
  if (typeof t === 'string' && t !== '') return t;
  return timeTriggerLabel(tr) ?? '';
}

/** Direct child StateUsages of a container (its states at one nesting level). */
export function directStates(model: Model, containerId: ElementId): ElementRecord[] {
  const own = model.children(containerId).filter((c) => c.eClass === 'StateUsage');
  const s = mergedFrom(model, containerId);
  return s === undefined ? own : [...model.children(s.id).filter((c) => c.eClass === 'StateUsage'), ...own];
}

/**
 * The regions of a parallel state: its child states, except a state the parallel state's own completion transition
 * names as its target — that is where a parallel machine root goes on once every region is final (the old orthogonal
 * join), not one more region running beside the others.
 */
export function parallelRegions(model: Model, pId: ElementId): ElementRecord[] {
  const view = machineRegion(model, pId);
  const joined = new Set(
    view.transitions.filter((t) => t.source?.[0] === pId && isCompletion(t) && t.target?.[0] !== undefined).map((t) => t.target![0]),
  );
  return view.directStates(pId).filter((s) => !joined.has(s.id));
}

/** Is `parallel` written on the state (the notation's keyword, SysML v2 §7.18.2, or the API's `attrs.parallel`)? */
const isMarkedParallel = (el: ElementRecord): boolean => isTruthy(el.attrs.parallel) || isTruthy(el.attrs.isParallel);

/** Has the machine all its states from a parallel one ({@link inheritedRegion} refuses the two mixed)? */
const inheritsParallel = (model: Model, id: ElementId): boolean => machineRegion(model, id).bases.some((b) => isMarkedParallel(model.get(b)!) && machineRegion(model, b).directStates(b).length > 0);

/** Is the state a parallel state, by its own keyword or, where all it holds is inherited, by that of the one it has it from? */
export function isParallelState(model: Model, stateId: ElementId): boolean {
  const el = model.get(stateId);
  return el !== undefined && (isMarkedParallel(el) || inheritsParallel(model, stateId));
}

/** Is `el` a history pseudostate (resume-last marker)? */
export function isHistoryPseudostate(el: ElementRecord): boolean {
  return el.attrs.kind === 'history' || el.attrs.pseudostate === 'history';
}

/** A composite state that resumes its last-active substate on re-entry. */
export function isHistoryComposite(model: Model, stateId: ElementId): boolean {
  const s = model.get(stateId);
  if (!s) return false;
  if (s.attrs.history === true || s.attrs.kind === 'history') return true;
  return model.children(stateId).some(isHistoryPseudostate);
}

/**
 * A final/complete state (a region completes when its leaf is final): one marked so. A name marks nothing: SysML has no word for a
 * final state, a state named `final` is one like another, and a region ends by `then done` (§7.18.3).
 */
export function isFinalState(model: Model, stateId: ElementId): boolean {
  const s = model.get(stateId);
  if (!s) return false;
  return s.attrs.kind === 'final' || s.attrs.isFinal === true;
}

/**
 * Does the active leaf END its container: a final state, or a `done` node (SysML v2 §7.18.3: `then done` ends the
 * containing state). Read by the completion rules ({@link stateCompleted}, {@link regionsAllFinal}) — NOT by
 * {@link isFinalState}, which stays the interpreter's `complete` / `finalState` predicate (a `DoneNode` is a
 * terminal node, not a final STATE; `explore.ts` `isTerminalNode` says why).
 */
export function endsContainer(model: Model, id: ElementId): boolean {
  return isFinalState(model, id) || model.get(id)?.eClass === 'DoneNode';
}

/**
 * Has the machine ended: it stands at `done` or a final state of its own, which nothing leaves, or, where it is a parallel
 * state, every region does. The end of a composite state inside it is not its end. `regs` are the regions of a parallel machine.
 */
export function machineEnded(model: Model, machineId: ElementId, stack: readonly ElementId[], regs?: readonly RegionShape[]): boolean {
  const left = (id: ElementId): boolean => regionTransitions(model, machineId).some((t) => t.source?.[0] === id);
  if (stack.length !== 1) return false;
  return (stack[0] === machineId ? regs !== undefined && regionsAllFinal(model, regs) : endsContainer(model, stack[0]!)) && !left(stack[0]!);
}

/**
 * Is a parallel state complete (SysML v2 §7.18.2): it has regions and every one is at a final state it owns — the
 * region's own top-level final, not a final nested inside a composite of the region. `stacks` is one active stack
 * per region. The interpreter and the explorer both ask THIS.
 */
export function regionsAllFinal(model: Model, regs: readonly (readonly ElementId[] | RegionShape)[]): boolean {
  return (
    regs.length > 0 &&
    regs.every((rg) => {
      const stack = Array.isArray(rg) ? (rg as readonly ElementId[]) : (rg as RegionShape).stack;
      if (stack.length === 1) return endsContainer(model, stack[0]);
      // A region that IS a parallel state (stack empty, its own regions below) is final when its regions are.
      const sub = Array.isArray(rg) ? undefined : (rg as RegionShape).sub;
      return stack.length === 0 && sub !== undefined && regionsAllFinal(model, sub);
    })
  );
}

/** What {@link regionsAllFinal} reads of a region: its stack, and the regions below it when the region is itself a parallel state. */
export interface RegionShape {
  readonly stack: readonly ElementId[];
  readonly sub?: readonly RegionShape[];
}

/** The {@link RegionShape}s of the regions of an active parallel state. */
export function regionShapes(p: ParConfig): RegionShape[] {
  return p.regs.map((rg) => ({ stack: rg.stack, ...(rg.par !== undefined && rg.stack.length === 0 ? { sub: regionShapes(rg.par) } : {}) }));
}

/**
 * Has the state at `level` of the active stack COMPLETED, for a trigger-less transition out of it (SysML v2 Part 1
 * §9.2.11.2.1: a transition without an accepter follows the completion of its source's performance, after its
 * middle — the do action AND the substates)? A simple state (the leaf) completes after its entry/do. A composite
 * (a state with an active substate below it on the stack) completes only when its OWN region has come to its end
 * (`then done`): where a composite inside it ends, that one is complete, and it stands in it, as in a simple state
 * inside it that is complete and that nothing leaves ({@link regionsAllFinal} asks the same of a region); a parallel leaf only through the parallel state's own rule, and a composite holding an
 * active parallel state has no final leaf, so it does not complete until the parallel state exits. The parallel state
 * itself (the leaf with `cfg.par`) completes when every region is final.
 */
export function stateCompleted(model: Model, cfg: MachineConfig, level: number): boolean {
  const top = cfg.stack.length - 1;
  // Only a SUBSTATE holds a composite open: a node under the state that is not a state (an action `then s::work`
  // enters) is a subaction of its middle that this reading does not wait on — the state completes as it always did.
  if (level < top) {
    const inside = cfg.stack[level + 1]!;
    return level + 1 === top && endsContainer(model, inside) ? true : model.get(inside)?.eClass !== 'StateUsage';
  }
  return cfg.par === undefined || regionsAllFinal(model, regionShapes(cfg.par));
}

/**
 * Resolve the initial state: an InitialNode's target, else the target of the entry succession
 * ({@link entryOpening}), else the first StateUsage.
 */
export function initialState(
  model: Model,
  stateId: ElementId,
  states: readonly ElementRecord[],
  desc: readonly ElementRecord[],
  declIndex: Map<ElementId, number>,
  owners: readonly ElementId[] = [stateId],
): ElementId | null {
  return regionStart(model, states, desc, declIndex, owners).state;
}

/** The edges an `initial` node, or the `start` of `first start then s;`, opens a region by. */
export function startEdges(model: Model, initialNode: ElementRecord): ElementRecord[] {
  return model.edgesFrom(initialNode.id).filter((e) => SUCCESSION_KINDS.has(e.eClass) || e.eClass === 'TransitionUsage');
}

/** The start of a region and, when an entry succession named it, that succession. */
function regionStart(
  model: Model,
  states: readonly ElementRecord[],
  desc: readonly ElementRecord[],
  declIndex: Map<ElementId, number>,
  owners: readonly ElementId[],
): RegionStart {
  // The region's own: one inside a composite state says where that state opens, and was taken for this region's.
  const initialNode = desc.find((e) => e.eClass === 'InitialNode' && e.ownerId !== null && owners.includes(e.ownerId));
  // An entry action with an edge leaving it says where the region opens (SysML v2 §7.18.2). When that is not the one
  // plain succession {@link entryOpening} reads — a second or a guarded successor, a target that is not a direct state,
  // an `initial` node beside it, entry successions on two owners — the start is NOT read at all: falling back to the
  // first declared state opened the run somewhere the text does not say.
  const withEntry = owners.filter((o) => entryControlEdges(model, o).length > 0);
  if (withEntry.length > 0) {
    const entryEdge = initialNode || withEntry.length > 1 ? undefined : entryOpening(model, withEntry[0], states, desc);
    return entryEdge ? { state: entryEdge.target![0], entryEdge } : { state: null, unread: true };
  }
  if (initialNode) {
    const edges = startEdges(model, initialNode);
    // `first start then a; first start then b;` names two starts, and a guarded one may not be taken: neither is read.
    if (edges.length > 1 || edges[0]?.attrs.guard !== undefined) return { state: null, unread: true };
    const to = edges[0]?.target?.[0];
    if (to && states.some((s) => s.id === to)) return { state: to };
  }
  if (states.length) {
    return {
      state: states.slice().sort((a, b) => (declIndex.get(a.id) ?? 0) - (declIndex.get(b.id) ?? 0))[0].id,
    };
  }
  return { state: null };
}

/** Where a region opens; `unread` when an entry action names a start this reading does not take (no start, then). */
interface RegionStart {
  state: ElementId | null;
  entryEdge?: ElementRecord;
  unread?: true;
}

/** The control edges ({@link CONTROL_EDGE_KINDS}) leaving any entry action written directly in `ownerId`. */
export function entryControlEdges(model: Model, ownerId: ElementId): ElementRecord[] {
  return model
    .children(ownerId)
    .filter((c) => c.attrs.stateSubaction === 'entry')
    .flatMap((c) => model.edgesFrom(c.id).filter((e) => CONTROL_EDGE_KINDS.has(e.eClass)));
}

/**
 * `transition initial then off;` — a transition that states no trigger, guard or effect and holds nothing. Out of an
 * entry action it says what the succession says; out of a state it is that state's completion transition, not asked here.
 */
function plainTransition(model: Model, edge: ElementRecord): boolean {
  return (
    edge.eClass === 'TransitionUsage' &&
    ['trigger', 'timeTrigger', 'guard', 'effect', 'effectType', 'via', 'payloadName'].every((k) => edge.attrs[k] === undefined) &&
    model.children(edge.id).every((c) => c.eClass === 'Documentation' || c.eClass === 'Comment')
  );
}

/**
 * The succession that names where `ownerId` opens: SysML v2 §7.18.2 indicates the initial substate "by a succession
 * from the entry action to that state usage" — `entry; then off;`, `entry action init; first init then off;`, or
 * the {@link plainTransition} `transition init then off;`.
 *
 * Read only on the plain shape: `ownerId` has exactly ONE entry action, and exactly one edge leaves it, an unguarded
 * succession with no payload into one of `states` (edges outside {@link CONTROL_EDGE_KINDS}, such as the entry
 * action's typing, are not counted). Anything else — two entry actions, a second or a guarded
 * successor (`transition first init if c then off;`, a conditional start), a target that is not one of the region's
 * direct states — names no start here, and the edge is left for the explorer's edge census, which refuses the machine
 * over an edge it does not walk rather than opening it somewhere the text does not say.
 */
export function entryOpening(
  model: Model,
  ownerId: ElementId,
  states: readonly ElementRecord[],
  region?: readonly ElementRecord[],
): ElementRecord | undefined {
  const entries = model.children(ownerId).filter((c) => c.attrs.stateSubaction === 'entry');
  if (entries.length !== 1) return undefined;
  // Only the edges that carry the control token count: `entry action init : Init;` also has a typing edge.
  const edges = model.edgesFrom(entries[0].id).filter((e) => CONTROL_EDGE_KINDS.has(e.eClass));
  if (edges.length !== 1) return undefined;
  const edge = (region ?? []).find((e) => e.id === edges[0]!.id) ?? edges[0]!;
  // From an entry that only refers to an action (`entry init;`), a transition leaves that action's name, not the entry's.
  if (!SUCCESSION_KINDS.has(edge.eClass) && (entries[0].attrs.stateSubactionRef === true || !plainTransition(model, edge))) return undefined;
  if (payloadOf(edge) !== undefined) return undefined;
  if (edge.attrs.guard !== undefined || (edge.target ?? []).length !== 1) return undefined;
  // A DIRECT state of the owner: `then b::b2;` names a state below one, which a start cannot enter here.
  const to = edge.target![0];
  // Read through its general, the edge leads to the state that stands for the one it names, which is the machine's own.
  return (model.get(to)?.ownerId === ownerId || to !== edges[0]!.target?.[0]) && states.some((s) => s.id === to) ? edge : undefined;
}

/**
 * The state a region opens in, read from the region's view: an InitialNode's
 * target, else the target of the region's entry succession (its root's, or a
 * general machine's it is read through), else the first of `states` in the
 * region's declaration order. The
 * one reader of a region's start — `initialSubstate` (the walk, over the
 * region's direct states) and the interpreter's flat path (over its states)
 * both ask it, so the two cannot read two starts.
 */
export function initialStateOf(
  model: Model,
  region: Pick<MachineRegion, 'root' | 'descendants'> & Partial<Pick<MachineRegion, 'bases'>>,
  states: readonly ElementRecord[],
): ElementId | null {
  return regionStartOf(model, region, states).state;
}

/**
 * The entry succession a region's start was read from, if it was read from one — the edge the explorer's census
 * accounts for as `opening`, because the start consumes it and no step fires it.
 */
export function entryOpeningOf(
  model: Model,
  region: Pick<MachineRegion, 'root' | 'descendants'> & Partial<Pick<MachineRegion, 'bases'>>,
  states: readonly ElementRecord[],
): ElementRecord | undefined {
  return regionStartOf(model, region, states).entryEdge;
}

/**
 * Whether the region's start is NOT read because of its entry action ({@link regionStart}): an entry action names a
 * start, and not in the one plain shape this reading takes, so the region opens nowhere rather than at a guess.
 */
export function entryStartUnreadOf(
  model: Model,
  region: Pick<MachineRegion, 'root' | 'descendants'> & Partial<Pick<MachineRegion, 'bases'>>,
  states: readonly ElementRecord[],
): boolean {
  return regionStartOf(model, region, states).unread === true;
}

function regionStartOf(
  model: Model,
  region: Pick<MachineRegion, 'root' | 'descendants'> & Partial<Pick<MachineRegion, 'bases'>>,
  states: readonly ElementRecord[],
): RegionStart {
  const desc = region.descendants;
  const declIndex = new Map<ElementId, number>();
  desc.forEach((e, i) => declIndex.set(e.id, i));
  return regionStart(model, states, desc, declIndex, [region.root, ...(region.bases ?? [])]);
}

/** The initial substate of a container (InitialNode target, else first state). */
export function initialSubstate(model: Model, containerId: ElementId): ElementId | null {
  const region = machineRegion(model, containerId);
  return initialStateOf(model, region, region.directStates(containerId));
}

/**
 * A state effect (an entry/do/exit assignment, or a transition's effect text) that this evaluator cannot apply: the
 * run or the walk that meets it is REFUSED with {@link EffectNotApplied.message}, never continued with the store
 * as if the effect had not been written.
 */
export class EffectNotApplied extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EffectNotApplied';
  }
}

/** The most passes the loops of one state behaviour may take together before the machine is refused. */
const PERFORM_BUDGET = 10_000;

const GENERAL_KINDS = new Set(['FeatureTyping', 'Subsetting', 'Redefinition', 'ReferenceSubsetting', 'Subclassification']);

/** Is `c` an action a body holds, of any kind (an assignment, `perform`, an `if`, a loop, a nested action)? */
const isActionStep = (c: ElementRecord): boolean => isKindOf(c.eClass, 'ActionUsage') && c.eClass !== 'TransitionUsage' && !isKindOf(c.eClass, 'StateUsage');

/** The action `entry act { in v = 3; }` performs, where the mapper keeps the name and not the reference (`attrs.performsUnread`). */
function performedByName(model: Model, a: ElementRecord): ElementRecord | undefined {
  if (a.attrs.performsUnread === undefined || a.declaredName === undefined) return undefined;
  return resolveFullName(model, a.declaredName, a.ownerId, { exclude: a.id, accept: (t) => t.attrs.stateSubaction === undefined });
}

/**
 * The actions whose steps are also `x`'s: what it is typed by, specialises or performs (§7.17.2: a usage inherits the features of
 * its definition). A state's own behaviour redefined by another (`entry action e :>> Base::e { … }`) is replaced by it.
 */
export function inheritedActions(model: Model, x: ElementRecord): ElementRecord[] {
  const out = new Map<ElementId, ElementRecord>();
  const named = performedByName(model, x);
  if (named !== undefined) out.set(named.id, named);
  for (const c of model.children(x.id)) {
    if (!GENERAL_KINDS.has(c.eClass)) continue;
    for (const t of c.target ?? []) {
      const g = model.get(t);
      if (g === undefined || g.attrs.isLibrary === true || (c.eClass === 'Redefinition' && g.attrs.stateSubaction !== undefined && x.attrs.stateSubaction !== undefined)) continue;
      out.set(g.id, g);
    }
  }
  return [...out.values()];
}

/**
 * May performing `x` change a value, exchange an item or wait? An assignment, an effect, a send, an accept or a `terminate` in it, at
 * any depth, in what it performs, is typed by or specialises; so may a reference that names nothing loaded. A parameter, a note and
 * an empty action change none.
 */
export function mayAct(model: Model, x: ElementRecord): boolean {
  const { acts } = readingsOf(model);
  let known = acts.get(x.id);
  if (known === undefined) {
    known = actsIn(model, x, new Set());
    acts.set(x.id, known);
  }
  return known;
}

/** What the walk asks of the text again at every step, kept until the model changes. */
interface Readings {
  rev: number;
  acts: Map<ElementId, boolean>;
  touches: Map<ElementId, ReturnType<typeof plainTouch>>;
  others: Map<ElementId, ElementRecord | null>;
  names: Map<string, ElementRecord | undefined>;
}
const READINGS = new WeakMap<Model, Readings>();

function readingsOf(model: Model): Readings {
  let r = READINGS.get(model);
  if (r === undefined || r.rev !== model.rev) {
    r = { rev: model.rev, acts: new Map(), touches: new Map(), others: new Map(), names: new Map() };
    READINGS.set(model, r);
  }
  return r;
}

/** What `name`, written in `from`, is when read from `scope`. */
function meantBy(model: Model, name: string, scope: ElementId | null, from: ElementRecord): ElementRecord | undefined {
  const { names } = readingsOf(model);
  const key = `${from.id}|${scope ?? ''}|${name}`;
  if (!names.has(key)) names.set(key, resolveFullName(model, name, scope, { exclude: from.id }));
  return names.get(key);
}

function actsIn(model: Model, x: ElementRecord, seen: Set<ElementId>): boolean {
  if (seen.has(x.id) || x.attrs.isLibrary === true) return false;
  seen.add(x.id);
  // A statement of it refused when the text was read may do anything.
  if (x.attrs.stateFormRefused !== undefined) return true;
  if (['AssignmentActionUsage', 'SendActionUsage', 'AcceptActionUsage'].includes(x.eClass) || x.attrs.actionKind === 'terminate') return true;
  if (strAttr(x, 'effect') !== undefined || strAttr(x, 'target') !== undefined || x.attrs.performByName === true) return true;
  if (inheritedActions(model, x).some((g) => actsIn(model, g, seen))) return true;
  return model.children(x.id).some((c) => (isActionStep(c) || isKindOf(c.eClass, 'ActionDefinition')) && actsIn(model, c, seen));
}

const STATEMENTS = new Set(['AssignmentActionUsage', 'SendActionUsage', 'AcceptActionUsage', 'IfActionUsage', 'WhileLoopActionUsage', 'ForLoopActionUsage']);

/**
 * The action `x` redefines, subsets, performs or is of that is another kind of statement than `x`, or has steps where `x` is a
 * statement. What redefines a `terminate` is one still, whatever it adds, and the text does not say how the two are one step.
 * An action with no statement of its own does what a loop or an `if` it is of does ({@link inheritedActions}); a loop or an `if` that
 * is of an action with steps is said where it is performed ({@link loopUnread}).
 */
export function otherStatement(model: Model, x: ElementRecord): ElementRecord | undefined {
  const { others } = readingsOf(model);
  const known = others.get(x.id);
  if (known !== undefined) return known ?? undefined;
  const kindOf = (a: ElementRecord): string => (a.attrs.actionKind === 'terminate' ? 'terminate' : STATEMENTS.has(a.eClass) ? a.eClass : 'action');
  const kind = kindOf(x);
  // The type of an `accept` or a `send` is that of its item.
  const generals = (a: ElementRecord): ElementRecord[] => {
    const all = inheritedActions(model, a);
    if (a.eClass !== 'AcceptActionUsage' && a.eClass !== 'SendActionUsage') return all;
    const redefined = new Set(model.children(a.id).filter((c) => c.eClass === 'Redefinition').flatMap((c) => c.target ?? []));
    return all.filter((g) => redefined.has(g.id));
  };
  const seen = new Set<ElementId>([x.id]);
  const done = statementPerformed(model, x);
  if (done !== undefined) seen.add(done.id);
  const queue = generals(x);
  let found: ElementRecord | undefined;
  for (let g = queue.shift(); g !== undefined && found === undefined; g = queue.shift()) {
    if (seen.has(g.id) || !(isActionStep(g) || isKindOf(g.eClass, 'ActionDefinition'))) continue;
    seen.add(g.id);
    const of = kindOf(g);
    const branches = (k: string): boolean => k === 'IfActionUsage' || LOOPS.has(k);
    const elsewhere = (kind === 'action' && branches(of)) || (branches(kind) && of === 'action');
    if (of !== kind && !elsewhere && (of !== 'action' || model.children(g.id).some((c) => isActionStep(c) && mayAct(model, c)) || g.attrs.stateFormRefused !== undefined)) found = g;
    queue.push(...generals(g));
  }
  others.set(x.id, found ?? null);
  return found;
}

/** The assignment, send or accept that `perform s1;` performs: it adds nothing to it, so what it does is what that does (§7.17.6). */
export function statementPerformed(model: Model, x: ElementRecord): ElementRecord | undefined {
  if (x.eClass !== 'PerformActionUsage' || model.children(x.id).some((c) => isActionStep(c))) return undefined;
  const to = model.children(x.id).filter((c) => c.eClass === 'ReferenceSubsetting').flatMap((c) => c.target ?? []);
  const g = to.length === 1 ? model.get(to[0]!) : undefined;
  return g !== undefined && ['AssignmentActionUsage', 'SendActionUsage', 'AcceptActionUsage'].includes(g.eClass) && inheritedActions(model, x).length === 1 && otherStatement(model, g) === undefined ? g : undefined;
}

/**
 * Why `x` cannot perform the statement `g` where the names are those of `scope`: `g` names a feature that is another one there, or
 * one of the part `x` reaches it through (`perform lib.s1;`), and values are kept by name.
 */
export function foreignStatement(model: Model, x: ElementRecord, g: ElementRecord, scope: Scope): string | undefined {
  if (!isRunScope(scope) || g.ownerId === null) return undefined;
  const { reads, writes, far } = plainTouch(model, g);
  const paths = new Set(far.filter((w) => w.path).map((w) => w.name));
  const there = combinedScope(model, model.require(g.ownerId));
  const chain = model.children(x.id).map((c) => (c.eClass === 'ReferenceSubsetting' ? strAttr(c, 'chain') : undefined)).find((c) => c !== undefined);
  // What `g` is written in, from it outwards: all that `lib` holds is lib's, and all that a type of it holds.
  const through: ElementRecord[] = [];
  if (chain !== undefined) {
    const head = unquoteName(chain.split('.')[0]!) ?? '';
    const first = scope.feature(head) ?? scope.around(head);
    const holders = model.ancestors(g.id).filter((a) => a.eClass !== 'Package' && a.eClass !== 'LibraryPackage');
    const at = holders.findIndex((a) => a.id === first?.id);
    through.push(...(at < 0 ? holders : holders.slice(0, at + 1)));
  }
  for (const name of new Set([...reads, ...writes, ...paths])) {
    const [a, b] = [there.around(name), scope.feature(name) ?? scope.around(name)];
    const same = a?.id === b?.id || (a !== undefined && b !== undefined && scope.isA(b, a.id));
    if (name !== '*' && !paths.has(name) && same && !through.some((h) => effectiveFeatures(model, h.id).some((f) => f.eClass !== 'AssignmentActionUsage' && (f.declaredName ?? effectiveNameOf(model, f)) === name))) continue;
    return `${quotedName(model, g)} names \`${name}\`, which is ${a === undefined ? 'another feature' : quotedName(model, a)} there and not the one here, and values are kept by name`;
  }
  return undefined;
}

/** The sentence for {@link otherStatement}. */
export function otherStatementSaid(model: Model, x: ElementRecord, other: ElementRecord): string {
  const what = other.attrs.actionKind === 'terminate' ? 'which is a `terminate`' : STATEMENTS.has(other.eClass) ? `which is ${stepLabel(other)}` : 'which has steps of its own';
  return `${stepLabel(x)} is also \`${model.qualifiedName(other.id) || (other.declaredName ?? other.id)}\`, ${what}, and nothing in the text says how the two are one step (SysML v2 §7.6.3)`;
}

/** Every action performing `x` may perform, `x` first: its steps at any depth, and those of what they perform or are typed by. */
export function performedActions(model: Model, x: ElementRecord, into = new Map<ElementId, ElementRecord>()): ElementRecord[] {
  if (into.has(x.id) || x.attrs.isLibrary === true) return [...into.values()];
  into.set(x.id, x);
  for (const g of inheritedActions(model, x)) performedActions(model, g, into);
  for (const c of model.children(x.id)) if (isActionStep(c)) performedActions(model, c, into);
  return [...into.values()];
}

/** The first names an expression reads (`a` of `a.b`), or `undefined` where it does not parse. */
function headsReadIn(text: unknown): string[] | undefined {
  if (typeof text !== 'string') return [];
  const out = new Set<string>();
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) for (const x of n) walk(x);
    else if (n !== null && typeof n === 'object') {
      const node = n as { kind?: unknown; path?: unknown };
      if (node.kind === 'ref' && Array.isArray(node.path) && typeof node.path[0] === 'string') out.add(node.path[0]);
      for (const v of Object.values(n)) if (v !== null && typeof v === 'object') walk(v);
    }
  };
  try {
    walk(parseExpr(text));
  } catch {
    return undefined;
  }
  return [...out];
}

/**
 * The paths an expression reads (`a.b`), and every name of one with a unit in it, which {@link headsReadIn} does not read. One with a
 * qualifier keeps it, and stands for no feature here.
 */
export function pathsReadIn(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  const out = new Set<string>();
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) for (const x of n) walk(x);
    else if (n !== null && typeof n === 'object') {
      const node = n as { kind?: unknown; path?: unknown; qualifier?: unknown };
      if (node.kind === 'ref' && Array.isArray(node.path) && (node.path.length > 1 || node.qualifier !== undefined)) out.add(`${node.qualifier === undefined ? '' : `${String(node.qualifier)}::`}${node.path.join('.')}`);
      for (const v of Object.values(n)) if (v !== null && typeof v === 'object') walk(v);
    }
  };
  try {
    walk(parseExpr(text));
  } catch {
    return quantityRefsIn(text, true) ?? [];
  }
  return [...out];
}

/** What one state behaviour or transition effect is performed with. */
interface Performance {
  model: Model;
  /** Where the names of the machine are read: the state that owns the behaviour, or the owner of the transition. */
  at: ElementId | null;
  store: Map<string, unknown>;
  scope: Scope;
  /** The parameters and loop variables in scope, by name: the features a parameter is, or the loop whose item the name stands for. */
  locals: Map<string, { ids: ReadonlySet<ElementId>; loop?: ElementId; known: boolean }>;
  stack: ElementId[];
  /** Passes left for the loops. */
  budget: { left: number };
  refuse: (why: string) => never;
}

const quotedName = (model: Model, e: ElementRecord): string => `\`${model.qualifiedName(e.id) || e.id}\``;

/**
 * Hold a name an action reads or assigns to what it means there. The store keeps the machine's values by name, and an action
 * declared elsewhere may name another feature the same way (`action act { assign n := 5; }` beside an `n` of its own): performed by
 * the name, it changed the machine's.
 */
function checkMeant(p: Performance, from: ElementRecord, head: string, use: 'reads' | 'assigns'): void {
  const local = p.locals.get(head);
  const meant = meantBy(p.model, head, from.ownerId, from);
  const inLoop = local?.loop !== undefined && p.model.ancestors(from.id).some((a) => a.id === local.loop);
  if (local !== undefined && (inLoop || (meant !== undefined && local.ids.has(meant.id)))) {
    if (use === 'reads' && !local.known) p.refuse(`${quotedName(p.model, from)} reads the parameter \`${head}\`, which is given no value`);
    return;
  }
  // A name that is nothing where the action stands has one reading left, the machine's (the action is written for its machines).
  if (p.at === null || (meant === undefined && local === undefined)) return;
  const here = meantBy(p.model, head, p.at, from);
  if (local === undefined && (meant?.id === here?.id || (meant !== undefined && here !== undefined && redefinedClosure(p.model, here).some((g) => g.id === meant.id)))) return;
  p.refuse(`${quotedName(p.model, from)} ${use} \`${head}\`, which is ${meant ? quotedName(p.model, meant) : 'another feature'} there and ${local !== undefined ? 'a parameter' : here ? quotedName(p.model, here) : 'nothing'} in the machine, and values are kept by name`);
}

function checkRead(p: Performance, from: ElementRecord, text: unknown): void {
  const heads = headsReadIn(text);
  if (heads === undefined) return void p.refuse(`${quotedName(p.model, from)} holds the expression \`${String(text)}\`, which is not one it reads`);
  for (const h of heads) checkMeant(p, from, h, 'reads');
}

/** Perform one assignment, on the feature it names. */
function performAssignment(p: Performance, asg: ElementRecord): void {
  const target = strAttr(asg, 'target') ?? strAttr(asg, 'referent') ?? strAttr(asg, 'feature') ?? asg.declaredName;
  if (assignedPath(asg) !== undefined) p.refuse(`${quotedName(p.model, asg)} changes \`${assignedPath(asg)}\`, a feature named by a path`);
  if (target !== undefined) checkMeant(p, asg, unquoteName(target) ?? target, 'assigns');
  checkRead(p, asg, asg.attrs.value ?? strAttr(asg, 'expression'));
  if (applyAssignment(asg, p.store, p.scope) === undefined) p.refuse(`${quotedName(p.model, asg)} assigns a value it cannot evaluate${whyNotAssigned(asg, p.scope)}`);
  const local = target === undefined ? undefined : p.locals.get(unquoteName(target) ?? target);
  if (local !== undefined && target !== undefined) p.locals.set(unquoteName(target) ?? target, { ...local, known: true });
}

/** Run `body` with the given names standing for parameters or a loop's item, and give the names back what they stood for. */
function withLocals(p: Performance, given: ReadonlyMap<string, { ids: ReadonlySet<ElementId>; loop?: ElementId; value?: unknown }>, body: (q: Performance) => void): void {
  const before = [...given.keys()].map((n) => [n, p.store.has(n), p.store.get(n)] as const);
  const locals = new Map(p.locals);
  for (const [n, g] of given) {
    locals.set(n, { ids: g.ids, ...(g.loop !== undefined ? { loop: g.loop } : {}), known: g.value !== undefined });
    if (g.value !== undefined) p.store.set(n, g.value);
    else p.store.delete(n);
  }
  const named = new Map([...given].map(([n, g]) => [n, g.loop !== undefined ? undefined : p.model.get([...g.ids][0] ?? '')] as const));
  body({ ...p, locals, scope: isRunScope(p.scope) ? withNames(p.scope, named) : p.scope });
  for (const [n, had, v] of before) {
    if (had) p.store.set(n, v);
    else p.store.delete(n);
  }
}

/** The parameters and attributes `x` and what it inherits from declare, by name, each with the value nearest to `x`. */
function parametersOf(p: Performance, x: ElementRecord): Map<string, { ids: Set<ElementId>; value?: unknown }> {
  const out = new Map<string, { ids: Set<ElementId>; value?: unknown }>();
  const seen = new Set<ElementId>();
  const queue = [x];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (seen.has(cur.id)) continue;
    seen.add(cur.id);
    for (const c of p.model.children(cur.id)) {
      if (!isUsage(c.eClass) || isKindOf(c.eClass, 'ActionUsage')) continue;
      const n = c.declaredName ?? effectiveNameOf(p.model, c);
      if (n === undefined) {
        if (c.attrs.value !== undefined) p.refuse(`${quotedName(p.model, x)} gives a value to a parameter with no name`);
        continue;
      }
      const had = out.get(n);
      const ids = had?.ids ?? new Set<ElementId>();
      ids.add(c.id);
      let value = had?.value;
      if (value === undefined && c.attrs.value !== undefined) {
        // Given in the text of the one who performs it, so read before the parameters hide any name.
        if (typeof c.attrs.unit === 'string') p.refuse(`${quotedName(p.model, c)} is given a value with a unit`);
        checkRead(p, c, c.attrs.value);
        // `out o = n;` holds n to what the action sets o to; values are kept one way only.
        const heads = c.attrs.initialValue === true ? [] : (headsReadIn(c.attrs.value) ?? []);
        if ((c.attrs.direction === 'out' || c.attrs.direction === 'inout') && heads.length > 0 && footprint(p.model, x).writes.has(n)) {
          p.refuse(`${quotedName(p.model, x)} sets its output \`${n}\`, which is held equal to \`${String(c.attrs.value)}\`, and this reading does not carry the value there`);
        }
        value = evalStr(c.attrs.value, p.store, p.scope);
        if (value === undefined) p.refuse(`${quotedName(p.model, c)} is given a value it cannot evaluate`);
      }
      out.set(n, value === undefined ? { ids } : { ids, value });
    }
    queue.push(...inheritedActions(p.model, cur));
  }
  return out;
}

/** What performing `x` may change and read, by name. */
function footprint(model: Model, x: ElementRecord): { reads: Set<string>; writes: Set<string> } {
  const reads = new Set<string>();
  const writes = new Set<string>();
  for (const a of performedActions(model, x)) {
    for (const t of [a.attrs.value, strAttr(a, 'expression'), strAttr(a, 'condition'), strAttr(a, 'until'), strAttr(a, 'guard'), strAttr(a, 'collection')]) {
      for (const h of headsReadIn(t) ?? ['*']) reads.add(h);
    }
    for (const f of model.children(a.id)) if (!isActionStep(f) && isUsage(f.eClass)) for (const h of headsReadIn(f.attrs.value) ?? ['*']) reads.add(h);
    if (a.eClass === 'AssignmentActionUsage') writes.add(assignedName(a));
    if (strAttr(a, 'effect') !== undefined) writes.add('*');
  }
  return { reads, writes };
}

/**
 * Perform the steps of one body: in the order its successions give, or, where it has none, as written. SysML leaves steps with no
 * succession between them unordered (§7.17.2), so they are taken as written only where no other order gives another result
 * ({@link unorderedPair}).
 */
function performSteps(p: Performance, owner: ElementRecord, members: readonly ElementRecord[]): void {
  const { model } = p;
  const top = p.stack.length === 1 && owner.attrs.stateSubaction !== undefined;
  // A send of the state's own behaviour changes no value here; the interface checks read it. One further in is not looked for there.
  const steps = members.filter((c) => isActionStep(c) && !(top && c.eClass === 'SendActionUsage') && mayAct(model, c));
  const edges = orderAmong(model, members);
  const nodes = members.find((c) => ['DecisionNode', 'ForkNode', 'JoinNode', 'MergeNode'].includes(c.eClass));
  const stray = members.find((c) => LOOPS.has(c.eClass) && loopUnread(model, c) !== undefined);
  if (stray !== undefined) p.refuse(`${quotedName(model, stray)}: ${loopUnread(model, stray)}`);
  if (steps.length > 0 && nodes !== undefined) p.refuse(`${quotedName(model, owner)} holds a ${nodes.eClass === 'DecisionNode' ? 'decision' : 'fork, join or merge'}`);
  if (steps.length > 0 && edges.length > 0) {
    if (edges.some((e) => e.eClass === 'TransitionUsage' || strAttr(e, 'guard') !== undefined)) p.refuse(`${quotedName(model, owner)} orders its steps with a condition`);
    const next = new Map<ElementId, ElementId[]>();
    for (const e of edges) for (const a of e.source ?? []) for (const b of e.target ?? []) next.set(a, [...(next.get(a) ?? []), b]);
    const leads = (a: ElementId, b: ElementId): boolean => {
      const seen = new Set<ElementId>();
      const queue = [...(next.get(a) ?? [])];
      while (queue.length > 0) {
        const c = queue.pop()!;
        if (c === b) return true;
        if (seen.has(c)) continue;
        seen.add(c);
        queue.push(...(next.get(c) ?? []));
      }
      return false;
    };
    // The one order they stand in: each leads to the next, and none back.
    steps.sort((a, b) => (a.id === b.id ? 0 : leads(a.id, b.id) ? -1 : leads(b.id, a.id) ? 1 : 0));
    const start = members.find((c) => c.eClass === 'InitialNode');
    steps.forEach((c, i) => {
      if (leads(c.id, c.id)) p.refuse(`the successions of ${quotedName(model, owner)} go round`);
      if (i > 0 && !leads(steps[i - 1]!.id, c.id)) p.refuse(`the successions of ${quotedName(model, owner)} leave ${quotedName(model, steps[i - 1]!)} and ${quotedName(model, c)} in no order`);
    });
    if (start !== undefined && !leads(start.id, steps[0]!.id)) p.refuse(`nothing in ${quotedName(model, owner)} leads from its start to ${quotedName(model, steps[0]!)}`);
    const over = members.find((c) => c.eClass === 'DoneNode' && steps.some((x) => leads(c.id, x.id)));
    if (over !== undefined) p.refuse(`${quotedName(model, owner)} goes on after its \`done\``);
  } else {
    const met = unorderedPair(model, steps, [], p.scope);
    if (met !== undefined) p.refuse(`${met.map(stepLabel).join(' and ')} in ${quotedName(model, owner)} touch the same value and no succession orders them (SysML v2 §7.17.2); write \`then\` between them`);
  }
  for (const c of steps) performStep(p, c);
}

const conditionOf = (p: Performance, x: ElementRecord, text: string): boolean => {
  checkRead(p, x, text);
  const v = evalStr(text, p.store, p.scope);
  return typeof v === 'boolean' ? v : p.refuse(`the condition \`${text}\` of ${quotedName(p.model, x)} is neither true nor false there`);
};

const spend = (p: Performance, x: ElementRecord): void => {
  if (--p.budget.left < 0) p.refuse(`${quotedName(p.model, x)} was still running after ${PERFORM_BUDGET} passes`);
};

const LOOPS = new Set(['WhileLoopActionUsage', 'ForLoopActionUsage']);

/** A model stored by an earlier version holds a loop with a name as a plain action, whose body would be taken once. */
export const isStoredLoop = (el: ElementRecord): boolean => el.eClass === 'ActionUsage' && strAttr(el, 'loopKind') !== undefined;
export const STORED_LOOP = 'an earlier version stored this loop as a plain action; open its text again to have it read as a loop';

/** Why the body of `loop` cannot be gone round as written, or `undefined`; asked by the run of an action and of a state behaviour. */
export function loopUnread(model: Model, loop: ElementRecord): string | undefined {
  const kids = model.children(loop.id);
  if (loop.attrs.loopKind === 'until' && strAttr(loop, 'body') === undefined && !kids.some((c) => isActionStep(c))) return 'it is an `until` with no loop before it (SysML v2 §7.17.6)';
  const from = inheritedActions(model, loop).find((g) => mayAct(model, g));
  if (from !== undefined) return `it is a loop that also has the steps of ${quotedName(model, from)}, and nothing says when they are performed`;
  // `loop action a { attribute k; … } until a.k > 3;`: values are kept by name, and one a pass gives `k` is not under `a.k`.
  const names = new Set([loop.declaredName, ...kids.filter((c) => c.attrs.asBody === true).map((c) => c.declaredName)]);
  for (const text of [strAttr(loop, 'until'), strAttr(loop, 'condition')]) {
    const head = (headsReadIn(text) ?? []).find((h) => names.has(h));
    if (head !== undefined) return `its condition \`${text}\` reads a feature of \`${head}\`, the body it goes round, by a path`;
  }
  // One name for a feature of the body and one around it: what a loop asks is written outside the body, and a run has one value for the name.
  const asked = ['guard', 'while', 'condition', 'until', 'from', 'to', 'step'].map((k) => strAttr(loop, k)).concat(strAttr(loop, 'collection')?.split('..'));
  const heads = asked.flatMap((text) => headsReadIn(text) ?? []);
  const owner = loop.ownerId === null ? undefined : model.get(loop.ownerId);
  if (heads.length === 0 || owner === undefined) return undefined;
  const bodies = [loop, ...kids.filter((c) => c.attrs.asBody === true)].map((b) => runScope(model, b.id));
  const outer = combinedScope(model, owner);
  const twice = heads.find((h) => {
    const around = outer.feature(h) ?? outer.around(h);
    return around !== undefined && bodies.some((b) => (b.feature(h) ?? around).id !== around.id);
  });
  return twice === undefined ? undefined : `what it asks reads \`${twice}\`, and its body has a \`${twice}\` of its own beside the one around it`;
}

const refusedHere = (model: Model, x: ElementRecord): string => `${quotedName(model, x)} holds a statement that was refused when the text was read (${String(x.attrs.stateFormRefused)})`;

/** Perform one step of a body. */
function performStep(p: Performance, x: ElementRecord): void {
  const { model } = p;
  const kids = model.children(x.id);
  const untold = LOOPS.has(x.eClass) ? loopUnread(model, x) : undefined;
  if (untold !== undefined) return p.refuse(`${quotedName(model, x)}: ${untold}`);
  if (x.attrs.stateFormRefused !== undefined) return p.refuse(refusedHere(model, x));
  const other = otherStatement(model, x);
  if (other !== undefined) return p.refuse(otherStatementSaid(model, x, other));
  switch (x.eClass) {
    case 'AssignmentActionUsage':
      return performAssignment(p, x);
    case 'SendActionUsage':
      return p.refuse(`it holds a send, ${quotedName(model, x)}, inside another action`);
    case 'AcceptActionUsage':
      return p.refuse(`it holds an accept, ${quotedName(model, x)}, which waits for an item`);
    case 'IfActionUsage': {
      const cond = strAttr(x, 'condition');
      if (cond === undefined || strAttr(x, 'thenTarget') !== undefined || strAttr(x, 'elseTarget') !== undefined) return p.refuse(`${quotedName(model, x)} is an \`if\` that leads to a step elsewhere`);
      const from = inheritedActions(model, x).find((g) => mayAct(model, g));
      if (from !== undefined) return p.refuse(`${quotedName(model, x)} is an \`if\` that also has the steps of ${quotedName(model, from)}, and nothing says when they are performed`);
      const holds = conditionOf(p, x, cond);
      return performSteps(p, x, kids.filter((c) => (c.attrs.ifBranch === 'else') === !holds));
    }
    case 'WhileLoopActionUsage': {
      const until = strAttr(x, 'until') ?? (strAttr(x, 'loopKind') === 'until' ? strAttr(x, 'condition') : undefined);
      const cond = strAttr(x, 'loopKind') === 'until' ? undefined : strAttr(x, 'condition');
      if (until === undefined && cond === undefined) return p.refuse(`${quotedName(model, x)} is a loop with no condition`);
      while (cond === undefined || conditionOf(p, x, cond)) {
        spend(p, x);
        performSteps(p, x, kids);
        if (until !== undefined && conditionOf(p, x, until)) break;
      }
      return;
    }
    case 'ForLoopActionUsage': {
      const coll = strAttr(x, 'collection');
      if (coll === undefined) return p.refuse(`${quotedName(model, x)} is a loop over nothing named`);
      const range = rangeOf(coll, p.store, p.scope);
      for (const part of range?.texts ?? splitSequence(coll) ?? [coll]) checkRead(p, x, part);
      const [from, to] = range?.bounds ?? [0, Infinity];
      const items = range === undefined
        ? evalSequence(coll, p.store, p.scope) ?? evalStr(coll, p.store, p.scope)
        : to - from <= PERFORM_BUDGET
          ? Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
          : undefined;
      if (!Array.isArray(items)) return p.refuse(`the collection \`${coll}\` of ${quotedName(model, x)} is not a list it can evaluate`);
      for (const item of items) {
        spend(p, x);
        withLocals(p, new Map([[strAttr(x, 'loopVar') ?? 'i', { ids: new Set<ElementId>(), loop: x.id, value: item }]]), (q) => performSteps(q, x, kids));
      }
      return;
    }
    default:
      return performAction(p, x);
  }
}

/** Perform the action `x`: the steps it has of its own, or the ones it has from what it performs, is typed by or specialises. */
function performAction(p: Performance, x: ElementRecord): void {
  const { model } = p;
  if (x.attrs.actionKind === 'terminate') return p.refuse(`it holds a \`terminate\`, ${quotedName(model, x)}`);
  if (x.attrs.performByName === true) return p.refuse(`${quotedName(model, x)} performs an action that is not found`);
  if (x.attrs.stateFormRefused !== undefined) return p.refuse(refusedHere(model, x));
  if (p.stack.includes(x.id)) return p.refuse(`${quotedName(model, x)} performs itself`);
  if (p.stack.length > 0 && x.attrs.stateSubaction !== undefined) return p.refuse(`${quotedName(model, x)} is itself a state behaviour, so the reference would chain or loop`);
  const q: Performance = { ...p, stack: [...p.stack, x.id] };
  if (isStoredLoop(x)) return p.refuse(`${quotedName(model, x)}: ${STORED_LOOP}`);
  // `entry s1;`, `perform lib.s1;` of `action s1 assign x := 5;`.
  if (x.eClass === 'AssignmentActionUsage') return performAssignment(q, x);
  // `entry a;`, `perform a;` of `action a loop { … }`: what is performed goes round, and is no list of steps.
  if (LOOPS.has(x.eClass) || x.eClass === 'IfActionUsage') return performStep(q, x);
  const from = inheritedActions(model, x).filter((g) => mayAct(model, g));
  const steps = model.children(x.id).filter((c) => isActionStep(c));
  const own = steps.some((c) => c.eClass !== 'SendActionUsage' && mayAct(model, c)) || strAttr(x, 'effect') !== undefined || strAttr(x, 'target') !== undefined;
  if (from.length > 1 || (from.length > 0 && (own || steps.length > 0))) {
    return p.refuse(`${quotedName(model, x)} has steps from ${from.map((g) => quotedName(model, g)).join(' and ')}${own || steps.length > 0 ? ' and steps of its own' : ''}, and nothing says in what order`);
  }
  const run = (r: Performance): void => {
    const foreign = from[0]?.eClass === 'AssignmentActionUsage' ? foreignStatement(model, x, from[0], r.scope) : undefined;
    if (foreign !== undefined) return r.refuse(foreign);
    if (from.length === 1) return performAction({ ...r, stack: q.stack }, from[0]!);
    const effect = strAttr(x, 'effect');
    if (effect !== undefined && !inlineAssign(effect, r.store, r.scope) && isAssignmentText(effect)) r.refuse(`the effect \`${effect}\` of ${quotedName(model, x)} is an assignment it cannot evaluate${whyNotAssigned(effect, r.scope)}`);
    if (strAttr(x, 'target') !== undefined && applyAssignment(x, r.store, r.scope) === undefined) r.refuse(`${quotedName(model, x)} assigns a value it cannot evaluate${whyNotAssigned(x, r.scope)}`);
    performSteps(r, x, model.children(x.id));
  };
  // The parameters of the whole line of generals are read where the action is performed, once: below, they are in scope.
  const bound = p.stack.length > 0 && inheritedActions(model, model.require(p.stack.at(-1)!)).some((g) => g.id === x.id);
  const params = bound ? new Map() : parametersOf(q, x);
  return params.size === 0 ? run(q) : withLocals(q, params, run);
}

/** Perform a state's entry, do or exit behaviour, or a transition's effect; one this reading cannot throws {@link EffectNotApplied}. */
function perform(model: Model, x: ElementRecord, at: ElementId | null, store: Map<string, unknown>, scope: Scope, what: string): void {
  const refuse = (why: string): never => {
    throw new EffectNotApplied(`${what} is not one this interpreter can evaluate: ${why} (SysML v2 §7.17, §7.18.2) — so no run or walk goes on past it with the store as if it had not run.`);
  };
  performAction({ model, at, store, scope, locals: new Map(), stack: [], budget: { left: PERFORM_BUDGET }, refuse }, x);
}

/** Apply what a state's entry, do or exit behaviour changes (§7.18.2): its own steps, or those of the action it names or is typed by. */
export function applyBehaviorEffect(
  model: Model,
  el: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
): void {
  const what = `the ${String(el.attrs.stateSubaction)} behaviour ${quotedName(model, el)}`;
  if (el.eClass === 'AssignmentActionUsage') {
    applyAssignment(el, store, scope);
    return;
  }
  if (!mayAct(model, el)) {
    const effect = strAttr(el, 'effect');
    if (effect === undefined) return;
  }
  perform(model, el, el.ownerId, store, scope, what);
}

/**
 * Why a machine's state effects cannot be applied, or `undefined`: a dry run of every entry/do/exit assignment and
 * every transition effect written as an assignment (`n = 1`), in declaration order, over the store the machine opens
 * with. One that does not evaluate is named. The interpreter and the explorer both ask this before they start, so
 * neither shows a value from a store an unapplied effect left wrong; a run that meets a different failure later
 * throws {@link EffectNotApplied} and is refused the same way.
 */
const STATE_HOLDERS = new Set(['StateUsage', 'StateDefinition', 'ExhibitStateUsage']);

/** Actions that change a value, or that another machine or the environment sees. */
const EFFECTFUL = new Set(['AssignmentActionUsage', 'SendActionUsage', 'AcceptActionUsage', 'PerformActionUsage']);

const ACTION_KINDS = new Set([
  'ActionUsage', 'StateUsage', 'ExhibitStateUsage', 'PerformActionUsage', 'AcceptActionUsage', 'SendActionUsage',
  'AssignmentActionUsage', 'IfActionUsage', 'WhileLoopActionUsage', 'ForLoopActionUsage', 'TransitionUsage',
  'CalculationUsage',
]);

/**
 * Why a change trigger of the machine (`accept when c`, SysML v2 §7.17.8) is not run, or `undefined`. It is read as an event that
 * arrives only where `c` holds, which is right while nothing can change `c` during the wait: the signal is sent once, when `c`
 * becomes true, and stays sent if `c` turns false again. In a state with states of its own, or beside another region, something
 * can.
 */
function changeTriggerUnread(model: Model, machine: ElementRecord, descendants: readonly ElementRecord[]): string | undefined {
  for (const t of descendants) {
    if (t.eClass !== 'TransitionUsage' || t.attrs.changeTrigger !== true) continue;
    const from = t.source?.[0];
    if (from === undefined) continue;
    const at = `\`${model.qualifiedName(t.id) || t.id}\` waits for a change (\`accept ${String(t.attrs.trigger)}\`)`;
    const why = 'the condition may turn true and false again during the wait, and the signal is sent all the same (SysML v2 §7.17.8), which this reading would miss';
    if (directStates(model, from).length > 0) return `${at} in a state with states of its own: ${why}`;
    for (let up: ElementId | null | undefined = from; up != null; up = model.get(up)?.ownerId) {
      if (isParallelState(model, up)) return `${at} beside another region: ${why}`;
      if (up === machine.id) break;
    }
  }
  return undefined;
}

const isInnerState = (c: ElementRecord): boolean => (c.eClass === 'StateUsage' || c.eClass === 'ExhibitStateUsage') && c.attrs.stateSubaction === undefined;

/** Does the entry, do or exit action `act` change or send something, or is it one that is not read? */
const hasEffect = (model: Model, act: ElementRecord): boolean =>
  EFFECTFUL.has(act.eClass) || act.attrs.stateSubactionRef === true || act.attrs.performsUnread !== undefined || model.descendants(act.id).some((d) => EFFECTFUL.has(d.eClass));

/** Has the state `s` a transition or an action with an effect in it, at any depth, or in what it or a state in it is of? */
function movesInside(model: Model, s: ElementRecord, seen = new Set<ElementId>()): boolean {
  if (seen.has(s.id)) return false;
  seen.add(s.id);
  return (
    model.children(s.id).some((c) => c.eClass === 'TransitionUsage' || (c.attrs.stateSubaction !== undefined ? hasEffect(model, c) : isInnerState(c) && movesInside(model, c, seen))) ||
    generalizationsOf(model, s.id).some((g) => STATE_HOLDERS.has(g.eClass) && g.attrs.isLibrary !== true && movesInside(model, g, seen))
  );
}

/**
 * Three shapes the interpreter and the explorer would read as a different machine, refused before either starts:
 *
 * - a nested state usage typed by, or subsetting, a state in which something moves or has an effect ({@link movesInside}): it
 *   inherits them (§7.6: a usage inherits the features of its definition; §7.18.1: a non-parallel state with substates has exactly
 *   one active), but the machine's region holds only the usage's own body, so the state would be walked as if it had none;
 * - two attributes of one name in the machine (one shadowing another in a nested state): the store is keyed by name,
 *   so an assignment to one would be read by a guard over the other (§7.5 resolves a name in its own namespace first);
 * - a transition whose target is neither a state nor an action (§8.3.18.9 validateTransitionUsageSuccession: the
 *   target of a transition's succession is an ActionUsage), which the walk would otherwise enter as a state.
 */
function machineStructureRefusal(model: Model, machine: ElementRecord, descendants: readonly ElementRecord[]): string | undefined {
  const name = (e: ElementRecord): string => `\`${model.qualifiedName(e.id) || e.id}\``;
  for (const el of descendants) {
    if (el.id === machine.id || (el.eClass !== 'StateUsage' && el.eClass !== 'ExhibitStateUsage')) continue;
    // What it is typed by or subsets, and their generals; a redefined state is the machine's own, read by `inheritedRegion`.
    const direct = model.relationshipsFrom(el.id).filter((r) => r.eClass === 'FeatureTyping' || r.eClass === 'Subsetting').flatMap((r) => r.target ?? []);
    for (const t of [...new Set(direct.flatMap((d) => [d, ...generalizationsOf(model, d).map((g) => g.id)]))]) {
      const def = model.get(t);
      if (def === undefined || !STATE_HOLDERS.has(def.eClass) || def.attrs.isLibrary === true || def.id === machine.id) continue;
      const kids = model.children(def.id);
      const from = `${name(el)} is ${def.eClass === 'StateDefinition' ? 'typed by' : 'a subset of'} ${name(def)}`;
      // The states inside it are the usage's too: it stands in them, what they do is done, and their transitions take events before
      // the ones out of it do. Walked as an empty state all of that was lost, and what only it leads to was called unreachable.
      // Where they neither move nor do anything, the machine around them comes to the same without them, unless it waits for their end.
      const completesOut = descendants.some((x) => x.eClass === 'TransitionUsage' && x.source?.[0] === el.id && isCompletion(x));
      if (kids.some((c) => c.eClass === 'TransitionUsage' || (isInnerState(c) && (completesOut || movesInside(model, c))))) {
        return `${from}, whose ${kids.some((c) => c.eClass === 'TransitionUsage') ? 'transitions' : 'states'} it inherits (SysML v2 §7.6, §7.18.1), and this reading walks only the state's own body; write them in the state to have them walked`;
      }
      const acts = kids.filter((c) => c.attrs.stateSubaction !== undefined);
      if (acts.some((c) => hasEffect(model, c))) {
        return `${from}, whose entry, do or exit action it inherits (SysML v2 §7.6, §7.18.2), and this reading performs only the state's own; write it in the state to have it performed`;
      }
    }
  }
  const seen = new Map<string, ElementRecord>();
  for (const el of [machine, ...descendants]) {
    if (el.eClass !== 'AttributeUsage' || el.attrs.implicit === true) continue;
    // Only the machine's own and its states' attributes are store keys; a metadata carrier's are not.
    const holder = el.ownerId !== null ? model.get(el.ownerId) : undefined;
    if (holder === undefined || !(holder.id === machine.id || STATE_HOLDERS.has(holder.eClass))) continue;
    const n = el.declaredName;
    if (n === undefined) continue;
    const first = seen.get(n);
    if (first !== undefined) {
      return `${name(el)} and ${name(first)} are two attributes named \`${n}\` in one machine, and this reading keeps one value per name, so an assignment to one would be read as the other (SysML v2 §7.5)`;
    }
    const around = holder.id === machine.id ? undefined : regionScope(model, machine.id).feature(n);
    if (around !== undefined && around.id !== el.id && namedBeside(model, machine, descendants, el, around)) {
      return `${name(el)} hides ${name(around)}, and this reading keeps one value per name, so the one would be read as the other (SysML v2 §7.5)`;
    }
    seen.set(n, el);
  }
  // An accept inside an entry or do action's body: the action cannot complete before the item arrives (§7.17.8, §7.18.1),
  // and this reading runs the body at once, so a completion out of the state would fire before the accept.
  // Successions among such a body's members: the body is applied in declaration order, not in the order written.
  for (const el of descendants) {
    const sub = el.attrs.stateSubaction;
    if (sub !== 'entry' && sub !== 'do' && sub !== 'exit') continue;
    const inner = model.descendants(el.id);
    const acc = inner.find((d) => d.eClass === 'AcceptActionUsage');
    if (acc !== undefined && sub !== 'exit') {
      return `the ${sub} action ${name(el)} holds an accept (${name(acc)}), so it does not complete until that item arrives (SysML v2 §7.17.8, §7.18.1); this reading runs the body at once`;
    }
    // Sends change no value, and the interface checks read them in the order of the text.
    if (inner.some((d) => d.eClass === 'SendActionUsage') && inner.some((d) => d.eClass === 'Succession' || d.attrs.succession === 'then')) {
      return `the ${sub} action ${name(el)} orders its sends with successions, and this reading takes them in declaration order (SysML v2 §7.17.2)`;
    }
  }
  const path = descendants.flatMap((d) => (d.attrs.stateSubaction !== undefined ? [d, ...model.descendants(d.id)] : [d])).find((d) => assignedPath(d) !== undefined);
  if (path !== undefined) {
    return `\`assign ${assignedPath(path)} := …\` changes a feature of another element, and this reading keeps the values of the machine's own names, so a guard over it would read the value before`;
  }
  const change = changeTriggerUnread(model, machine, descendants);
  if (change !== undefined) return change;
  // Triggers: one event per item type and per receiving port. Two accepts of one item through different ports are two
  // events (§7.17.8: an accept receives through its receiver), and an item of a subtype is also accepted by a trigger
  // on its supertype (§7.17.8: the payload declaration "identifies the type of values accepted"); this reading keys
  // events by the type's name alone and matches it exactly.
  const accepts = descendants.filter((d) => d.eClass === 'TransitionUsage' && typeof d.attrs.trigger === 'string');
  const viaOf = new Map<string, Set<string>>();
  for (const t of accepts) {
    const k = String(t.attrs.trigger);
    const s = viaOf.get(k) ?? new Set<string>();
    s.add(typeof t.attrs.via === 'string' ? t.attrs.via : '');
    viaOf.set(k, s);
  }
  for (const [trig, vias] of viaOf) {
    if (vias.size > 1) {
      return `\`${trig}\` is accepted through ${[...vias].map((v) => (v ? `\`${v}\`` : 'no port')).join(' and ')}, which are different events (SysML v2 §7.17.8), and this reading takes them as one`;
    }
  }
  const trigTypes = [...viaOf.keys()].map((k) => ({ k, el: resolveFullName(model, k, machine.id) })).filter((x) => x.el !== undefined);
  for (const a of trigTypes) {
    for (const b of trigTypes) {
      if (a.k !== b.k && conforms(model, a.el!.id, b.el!.id)) {
        return `\`${a.k}\` specialises \`${b.k}\`, so a \`${a.k}\` is also accepted by a trigger on \`${b.k}\` (SysML v2 §7.17.8), and this reading matches triggers by exact type`;
      }
    }
  }
  for (const el of descendants) {
    if (el.eClass !== 'TransitionUsage') continue;
    for (const t of el.target ?? []) {
      const tgt = model.get(t);
      if (tgt === undefined || tgt.attrs.isLibrary === true || !isUsage(tgt.eClass) || ACTION_KINDS.has(tgt.eClass)) continue;
      return `the transition ${name(el)} targets ${name(tgt)}, a ${tgt.eClass} — a transition's target is an action or a state (SysML v2 §8.3.18.9 validateTransitionUsageSuccession)`;
    }
  }
  return undefined;
}

export function stateEffectRefusal(model: Model, machineId: ElementId): string | undefined {
  const machine = model.get(machineId);
  if (!machine) return undefined;
  const view = machineRegion(model, machineId);
  const store = new Map<string, unknown>();
  seedStore(model, machine, store);
  const scope = regionScope(model, machineId);
  const name = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  // A step the mapper refused is NOT in the graph, so a walk of what is left is a walk of a machine the writer did not
  // write: an edge is missing, and every absence claim over the rest (unreachable, dead, deadlock) can be false — the
  // measured mixed machine read `unreachable c` about a state its refused transition enters. The mapper records the
  // code on the element that owned the refused statement (`attrs.stateFormRefused`, `map-to-model.ts`), and the machine
  // root or any element of its region carrying one refuses the whole machine here, before either engine starts. Read
  // over the region's NODES (`view.nodes`, the boundary at a nested `state def` drawn once), so a nested machine's
  // marker cannot over-refuse its parent.
  const refusedStep = strAttr(machine, 'stateFormRefused');
  if (refusedStep !== undefined) {
    return `${name(machineId)} holds a transition statement that was refused at load (${refusedStep}), so the machine's graph is missing an edge`;
  }
  for (const id of view.nodes) {
    if (id === machineId) continue;
    const el = model.get(id);
    const code = el === undefined ? undefined : strAttr(el, 'stateFormRefused');
    if (code !== undefined) {
      return `${name(id)} holds a transition statement that was refused at load (${code}), so the machine's graph is missing an edge`;
    }
  }
  const structural = machineStructureRefusal(model, machine, view.descendants);
  if (structural !== undefined) return structural;
  const root = rootRefusal(model, machineId);
  if (root !== undefined) return root;
  for (const el of [machine, ...view.descendants]) {
    if (el.id !== machineId && el.eClass === 'TransitionUsage') {
      try {
        applyTransitionEffect(model, el, store, scope);
      } catch (e) {
        if (e instanceof EffectNotApplied) return e.message;
        throw e;
      }
      continue;
    }
    // The machine's own in the order they are performed, with those it has from its general.
    const acts = el.id === machineId ? (['entry', 'do', 'exit'] as const).flatMap((p) => rootBehaviours(model, machineId, p)) : model.children(el.id);
    for (const a of acts) {
      if (a.attrs.stateSubaction === undefined) continue;
      try {
        applyBehaviorEffect(model, a, store, scope);
      } catch (e) {
        if (e instanceof EffectNotApplied) return e.message;
        throw e;
      }
    }
  }
  return undefined;
}

/** Does an effect text read as one assignment (a lone `=`)? */
export const isAssignmentText = (t: string): boolean => /[^=!<>:]=(?!=)|[^=!<>]:=/.test(t);
const NAME_EFFECT = /^(?:[A-Za-z_][A-Za-z0-9_]*|'[^']*')(?:::(?:[A-Za-z_][A-Za-z0-9_]*|'[^']*'))*$/;

/** The actions a bare name denotes from `from`'s scope: the nearest enclosing namespace that has one, else a qualified name. */
export function actionsNamed(model: Model, from: ElementRecord, text: string): ElementRecord[] {
  const isAct = (e: ElementRecord): boolean => e.eClass === 'ActionUsage' || e.eClass === 'ActionDefinition' || LOOPS.has(e.eClass);
  const simple = text.replace(/'/g, '');
  for (let o = from.ownerId != null ? model.get(from.ownerId) : undefined; o; o = o.ownerId != null ? model.get(o.ownerId) : undefined) {
    const hit = model.children(o.id).filter((c) => isAct(c) && c.declaredName === simple);
    if (hit.length > 0) return hit;
  }
  const q = model.resolveQualifiedName(simple);
  return q && isAct(q) ? [q] : [];
}

/** The single action a transition's effect text names, or undefined when the text is not a bare name. Throws when it names none/several. */
export function namedEffectAction(model: Model, tr: ElementRecord, effect: string): ElementRecord | undefined {
  const text = effect.trim();
  if (!NAME_EFFECT.test(text)) return undefined;
  const hits = actionsNamed(model, tr, text);
  if (hits.length !== 1) {
    throw new EffectNotApplied(
      `the effect \`${text}\` of \`${model.qualifiedName(tr.id) || tr.id}\` names ${hits.length === 0 ? 'no action' : 'more than one action'} ` +
        'this interpreter can resolve (SysML v2 §7.18.3) — so no run or walk goes on past it with the store as if it had not run.',
    );
  }
  return hits[0];
}

/** Apply a transition's effect to the store: an assignment, or the single action it names. One that cannot be applied throws. */
export function applyTransitionEffect(
  model: Model,
  tr: ElementRecord,
  store: Map<string, unknown>,
  scope: Scope,
): void {
  const on = readOnArrival(tr, store, scope);
  if (on.store === store) return applyEffect(model, tr, store, scope);
  const after = new Map(on.store);
  applyEffect(model, tr, after, on.scope);
  for (const [n, v] of after) if (n !== unquoteName(strAttr(tr, 'payloadName'))) store.set(n, v);
}

function applyEffect(model: Model, tr: ElementRecord, store: Map<string, unknown>, scope: Scope): void {
  // `do action { … } then b;`: the effect written out.
  const written = model.children(tr.id).find((c) => c.attrs.effectAction === true);
  if (written !== undefined) perform(model, written, tr.ownerId, store, scope, `the effect of ${quotedName(model, tr)}`);
  const effect = strAttr(tr, 'effect');
  if (effect === undefined) return;
  const effectType = strAttr(tr, 'effectType');
  if (effectType !== undefined) {
    // `do action powerUp : PowerUp;` (SysML v2 §7.18.3, OnOff4/5): the effect is a NEW action usage typed by PowerUp, so what it does
    // is what PowerUp's body does.
    const defs = actionsNamed(model, tr, effectType).filter((d) => d.eClass === 'ActionDefinition');
    if (defs.length !== 1) {
      throw new EffectNotApplied(
        `the effect \`${effect} : ${effectType}\` of \`${model.qualifiedName(tr.id) || tr.id}\` is typed by a definition this interpreter cannot resolve to one action definition ` +
          '(SysML v2 §7.18.3) — so no run or walk goes on past it with the store as if it had not run.',
      );
    }
    perform(model, defs[0]!, tr.ownerId, store, scope, `the effect \`${effect} : ${effectType}\` of ${quotedName(model, tr)}`);
    return;
  }
  // `do X` refers to the action X and performs it; `do action X` (and an effect set through the API) declares a NEW,
  // empty effect action named X, which changes no value (SysML v2 §7.18.3).
  const x = tr.attrs.effectRef === true ? namedEffectAction(model, tr, effect) : undefined;
  if (x === undefined && tr.attrs.effectRef !== true && NAME_EFFECT.test(effect.trim())) return;
  if (x) {
    perform(model, x, tr.ownerId, store, scope, `the effect of ${quotedName(model, tr)}, ${quotedName(model, x)},`);
    return;
  }
  if (inlineAssign(effect, store, scope)) return;
  if (tr.attrs.effectRef === true && !isAssignmentText(effect)) throw new EffectNotApplied(`the effect \`${effect}\` of ${quotedName(model, tr)} names an action by a path, which this interpreter does not follow (SysML v2 §7.18.3) — so no run or walk goes on past it with the store as if it had not run.`);
  if (isAssignmentText(effect)) {
    throw new EffectNotApplied(
      `the effect \`${effect}\` of \`${model.qualifiedName(tr.id) || tr.id}\` is an assignment this interpreter cannot evaluate when the transition fires${whyNotAssigned(effect, scope)} ` +
        '(SysML v2 §7.18.3) — so no run or walk goes on past it with the store as if it had not been written.',
    );
  }
}

/** Record and apply every behavior of a given phase (entry/do/exit). */
export function runStatePhase(
  model: Model,
  stateId: ElementId,
  phase: 'entry' | 'do' | 'exit',
  store: Map<string, unknown>,
  scope: Scope,
  performed: PerformedAction[],
): void {
  for (const a of model.children(stateId)) {
    if (a.attrs.stateSubaction !== phase) continue;
    performed.push({ stateId, phase, actionId: a.id, name: a.declaredName ?? '' });
    applyBehaviorEffect(model, a, store, scope);
  }
}

type Phase = 'entry' | 'do' | 'exit';

/**
 * The behaviours of one phase the machine itself has: its own, and those of the machines it is read through, but for one that
 * another of them redefines.
 */
export function rootBehaviours(model: Model, machineId: ElementId, phase: Phase): ElementRecord[] {
  const all = [machineId, ...machineRegion(model, machineId).bases].flatMap((o) => model.children(o).filter((c) => c.attrs.stateSubaction === phase));
  const replaced = new Set(all.flatMap((a) => model.relationshipsFrom(a.id).filter((r) => r.eClass === 'Redefinition').flatMap((r) => r.target ?? [])));
  return all.filter((a) => !replaced.has(a.id));
}

/** Record and apply the machine's own behaviours of a phase; an entry that only marks the start (`entry; then a;`) is not recorded. */
function runRootPhase(model: Model, machineId: ElementId, phase: Phase, store: Map<string, unknown>, performed: PerformedAction[]): void {
  for (const a of rootBehaviours(model, machineId, phase)) {
    if (a.declaredName === undefined && a.attrs.stateSubactionRef !== true && !mayAct(model, a)) continue;
    performed.push({ stateId: machineId, phase, actionId: a.id, name: a.declaredName ?? '' });
    applyBehaviorEffect(model, a, store, regionScope(model, machineId));
  }
}

/**
 * Open the machine: its own entry, once, before its first state is entered, then its `do`. The library orders them for every
 * state, the outermost one too (States::StateAction, StatePerformances::StatePerformance: `succession entry then middle`,
 * `do.startShot then nonDoMiddle.startShot`). A `do` that changes a value overlaps the states and is refused ({@link rootRefusal}).
 */
export function openRoot(model: Model, machineId: ElementId, store: Map<string, unknown>, performed: PerformedAction[]): void {
  if (initialSubstate(model, machineId) === null) return;
  runRootPhase(model, machineId, 'entry', store, performed);
  runRootPhase(model, machineId, 'do', store, performed);
}

/** The machine's own exit, once, where it has ended ({@link machineEnded}): `succession middle then exit`. Nothing follows it. */
export function endRoot(model: Model, machineId: ElementId, store: Map<string, unknown>, performed: PerformedAction[]): void {
  runRootPhase(model, machineId, 'exit', store, performed);
}

/** The name an assignment changes, or `*` where it cannot be told. */
const assignedName = (a: ElementRecord): string => unquoteName(strAttr(a, 'target') ?? strAttr(a, 'referent') ?? strAttr(a, 'feature') ?? a.declaredName ?? '*') ?? '*';

/** The feature `name` the action `x` has, of its own or from what it performs, is typed by or specialises. */
function heldFeature(model: Model, x: ElementRecord, name: string, seen = new Set<ElementId>()): ElementRecord | undefined {
  if (seen.has(x.id)) return undefined;
  seen.add(x.id);
  const own = model.children(x.id).find((c) => isUsage(c.eClass) && !isActionStep(c) && (c.declaredName ?? effectiveNameOf(model, c)) === name);
  if (own !== undefined) return own;
  for (const g of inheritedActions(model, x)) {
    const f = heldFeature(model, g, name, seen);
    if (f !== undefined) return f;
  }
  return undefined;
}

/** What performing an action reads and changes: by name for what stands around it, by feature for what it holds itself. */
export interface Touch {
  /** The names it reads that are none of its own, `*` where that cannot be told. */
  readonly reads: ReadonlySet<string>;
  /** The names it changes that are none of its own, and its own name where it changes a feature of its own (`f.o`). */
  readonly writes: ReadonlySet<string>;
  /** The items it waits for, by the name they have once they are there. */
  readonly arrivals: ReadonlySet<string>;
  /** The features it reads or rests on, and those it changes. */
  readonly readIds: ReadonlySet<ElementId>;
  readonly writeIds: ReadonlySet<ElementId>;
  /** Of those it reads, the ones a path leads to in another thing (`h.g`), and the last names of the paths that lead to none found. */
  readonly farIds: ReadonlySet<ElementId>;
  readonly farNames: ReadonlySet<string>;
}

/** What the text of one names. */
interface PlainTouch {
  readonly reads: Set<string>;
  readonly paths: Set<string>;
  readonly writes: Set<string>;
  readonly arrivals: Set<string>;
  readonly own: Set<ElementId>;
  /** What it changes that is named elsewhere than around it, or by a path: the name, and the element that is written in. */
  readonly far: Array<{ name: string; from: ElementId; path: boolean }>;
  /** The names it changes as they are around it. */
  readonly near: Set<string>;
  /** What it reads that is named elsewhere than around it, and where. */
  readonly farReads: Array<{ name: string; from: ElementId }>;
  /** The features of its own that may be given from outside. */
  readonly given: Set<ElementId>;
  /** The paths to what it performs. */
  readonly ways: Set<string>;
}
const plainly = (reads: Iterable<string> = [], paths: Iterable<string> = []): PlainTouch => ({ reads: new Set(reads), paths: new Set(paths), writes: new Set(), arrivals: new Set(), own: new Set(), far: [], near: new Set(), farReads: [], given: new Set(), ways: new Set() });

/** The part of a {@link Touch} the text alone gives. */
function plainTouch(model: Model, x: ElementRecord): PlainTouch {
  const { touches } = readingsOf(model);
  const hit = touches.get(x.id);
  if (hit !== undefined) return hit;
  // An assignment that redefines another one is that instead of it.
  const performed = new Map((x.eClass === 'AssignmentActionUsage' && otherStatement(model, x) === undefined ? [x] : performedActions(model, x)).map((a) => [a.id, a]));
  const out = plainly();
  /** The feature of `x` or of something in it that `name` is, read from `from` outwards; `null` for the item of a loop. */
  const held = (from: ElementRecord | undefined, name: string): ElementRecord | null | undefined => {
    for (let at = from; at !== undefined; at = performed.get(at.ownerId ?? '')) {
      if (at.eClass === 'ForLoopActionUsage' && (strAttr(at, 'loopVar') ?? strAttr(at, 'variable') ?? strAttr(at, 'var') ?? 'i') === name) return null;
      const f = heldFeature(model, at, name);
      if (f !== undefined) return f;
    }
    return undefined;
  };
  const inside = (a: ElementRecord): boolean => a.id === x.id || model.ancestors(a.id).some((o) => o.id === x.id);
  const read = (from: ElementRecord, text: unknown): void => {
    for (const h of headsReadIn(text) ?? ['*']) if (h === '*' || held(from, h) === undefined) out.reads.add(h);
    for (const p of pathsReadIn(text)) if (held(from, p.split('.')[0]!) === undefined) out.paths.add(p);
    if (from.ownerId !== null && !inside(from)) for (const n of [...(headsReadIn(text) ?? []), ...pathsReadIn(text)]) if (held(from, n.split('.')[0]!) === undefined) out.farReads.push({ name: n, from: from.id });
  };
  const change = (from: ElementRecord | undefined, name: string): void => {
    const f = name === '*' ? undefined : held(from, name);
    if (f === undefined) out.writes.add(name);
    else if (f !== null) out.own.add(f.id);
  };
  for (const a of performed.values()) {
    for (const k of ['value', 'expression', 'condition', 'until', 'while', 'guard', 'from', 'to', 'step']) read(a, a.attrs[k]);
    const over = strAttr(a, 'collection');
    if (over !== undefined) for (const part of splitRange(over) ?? splitSequence(over) ?? [over]) read(a, part);
    for (const f of model.children(a.id)) if (!isActionStep(f) && isUsage(f.eClass)) {
      read(a, f.attrs.value);
      if (f.attrs.direction !== 'out') out.given.add(f.id);
    }
    for (const e of model.children(a.id)) if (e.eClass === 'TransitionUsage' || SUCCESSION_KINDS.has(e.eClass)) read(a, e.attrs.guard);
    if (a.eClass === 'AssignmentActionUsage') {
      const path = assignedPath(a);
      if (path === undefined) change(performed.get(a.ownerId ?? ''), assignedName(a));
      if (a.ownerId !== null && (path !== undefined || (!inside(a) && held(performed.get(a.ownerId), assignedName(a)) === undefined))) out.far.push({ name: path ?? assignedName(a), from: a.ownerId, path: path !== undefined });
      else if (path === undefined) out.near.add(assignedName(a));
    }
    for (const c of model.children(a.id)) if ((c.eClass === 'ReferenceSubsetting' || c.eClass === 'Subsetting') && strAttr(c, 'chain') !== undefined) out.ways.add(strAttr(c, 'chain')!);
    if (a.eClass === 'AcceptActionUsage') {
      const item = strAttr(a, 'payload') ?? strAttr(a, 'message') ?? a.declaredName;
      if (item !== undefined && a.attrs.value !== undefined) change(performed.get(a.ownerId ?? ''), item);
      for (const n of [item, strAttr(a, 'payloadName'), a.declaredName]) if (n !== undefined) out.arrivals.add(n);
    }
    if (strAttr(a, 'effect') !== undefined || strAttr(a, 'body') !== undefined) {
      out.reads.add('*');
      out.writes.add('*');
    }
  }
  // Its own features are read by its name, or by that of the step it stands in the place of.
  if (out.own.size > 0) for (const g of [x, ...redefinedClosure(model, x)]) if (g.declaredName !== undefined) out.writes.add(g.declaredName);
  touches.set(x.id, out);
  return out;
}

/** What performing `x` reads and changes where the names around it are those of `scope`; `guards` are read once it is done. */
export function touchOf(model: Model, x: ElementRecord, scope: Scope, guards: readonly unknown[] = []): Touch {
  return touchThere(model, plainTouch(model, x), scope, guards);
}

/** What expressions over the names of a machine read. */
export const textTouch = (model: Model, texts: readonly string[], scope: Scope): Touch => touchThere(model, plainly(), scope, texts);

/**
 * The names the feature `f`, which is `w.name` where that is written, has in `scope`: by the way to what is performed there (`a.x`
 * for `perform a.lib.s1;`), and by the elements it is in. Where none leads to it, or which of several parts of a type it is of is
 * not told, every feature of its name ({@link anyOf}).
 */
function namesFrom(model: Model, scope: RunScope, plain: PlainTouch, w: PlainTouch['far'][number], f: ElementRecord | undefined): string[] {
  const last = w.name.split(/::|\./).at(-1)!;
  if (f === undefined) return [w.path ? anyOf() : anyOf(last)];
  const meant = (n: string): boolean => {
    const g = scope.around(n);
    return g !== undefined && (g.id === f.id || scope.isA(g, f.id) || scope.isA(f, g.id));
  };
  const called = new Set([last, f.declaredName ?? effectiveNameOf(model, f) ?? last]);
  const single = scope.single(f);
  const out = new Set<string>();
  const add = (at: string): void => {
    for (const n of called) {
      const path = at === '' ? n : `${at}.${n}`;
      if (!meant(path)) continue;
      out.add(path);
      const copy = scope.denoted(path);
      const own = copy === undefined ? undefined : (copy.declaredName ?? effectiveNameOf(model, copy));
      if (own !== undefined) out.add(at === '' ? own : `${at}.${own}`);
    }
  };
  if (w.path && meant(w.name)) add(w.name.slice(0, Math.max(0, w.name.lastIndexOf('.'))));
  if (single || plain.ways.size === 1) {
    for (const way of plain.ways) {
      const steps = way.split(/::|\./).slice(0, -1);
      for (let k = steps.length; k > 0; k--) add(steps.slice(0, k).join('.'));
    }
  }
  if (single) {
    const around = [f, ...model.ancestors(f.id)].slice(1).map((a) => a.declaredName);
    for (let k = 0; k <= around.length && (k === 0 || around[k - 1] !== undefined); k++) add(around.slice(0, k).reverse().join('.'));
  }
  // A value of that name that is around here says nothing of the one in a part of the same type.
  return [...out].some((n) => single || n.includes('.')) ? [...out] : [anyOf(last)];
}

/** A {@link plainTouch}, with the features its names are where they are read as in `scope`. */
function touchThere(model: Model, plain: PlainTouch, scope: Scope, guards: readonly unknown[] = []): Touch {
  const reads = new Set([...plain.reads, ...guards.flatMap((g) => headsReadIn(g) ?? ['*'])]);
  const readIds = new Set<ElementId>();
  const writeIds = new Set<ElementId>(plain.own);
  const farIds = new Set<ElementId>();
  const farNames = new Set<string>();
  const writes = new Set(plain.writes);
  if (!isRunScope(scope)) for (const w of plain.far) if (w.path) writes.add('*');
  if (isRunScope(scope)) {
    // The feature a name means, at whatever height it is found.
    const meant = (n: string): ElementRecord | undefined => scope.feature(n) ?? scope.around(n);
    const far = plain.far.map((w) => {
      const there = combinedScope(model, model.require(w.from));
      return { w, there, f: there.denoted(w.name) ?? there.around(w.name) };
    });
    // A name that is another feature where it is changed says nothing of the one it is here.
    for (const n of plain.writes) {
      const of = far.filter(({ w }) => w.name === n);
      const g = meant(n);
      if (of.length > 0 && !plain.near.has(n) && of.every(({ f }) => f !== undefined && g !== undefined && !scope.isA(g, f.id) && !scope.isA(f, g.id))) writes.delete(n);
    }
    for (const n of [...reads]) {
      const f = meant(n);
      if (f === undefined) continue;
      const rests = scope.rests(scope.denoted(n) ?? f);
      // The step or part a path starts at has no value of its own: what is read is what the path leads to.
      const holder = rests.on.size === 1 && (isActionStep(f) || (f.eClass === 'PartUsage' && f.attrs.isRef !== true));
      if (rests.open && !holder) reads.add('*');
      for (const id of rests.on) readIds.add(id);
    }
    for (const n of [...plain.paths, ...guards.flatMap(pathsReadIn)]) {
      const f = n.includes('::') ? undefined : (scope.denoted(n) ?? meant(n));
      if (f === undefined) farNames.add(n.split(/::|\./).at(-1)!);
      else for (const id of scope.rests(f).on) {
        readIds.add(id);
        if (scope.known(n).includes('.')) farIds.add(id);
      }
    }
    // `bind i = lib.x;` gives it that one.
    for (const id of plain.given) {
      const f = model.require(id);
      for (const j of scope.joined(f)) if (!plain.given.has(j)) for (const on of scope.rests(model.require(j)).on) if (on !== id) readIds.add(on);
    }
    for (const n of plain.writes) {
      const f = writes.has(n) ? meant(n) : undefined;
      if (f === undefined || isActionStep(f)) continue;
      writeIds.add(f.id);
      for (const id of [...redefinedClosure(model, f).map((g) => g.id), ...scope.joined(scope.denoted(n) ?? f)]) writeIds.add(id);
    }
    for (const r of plain.farReads) {
      const there = combinedScope(model, model.require(r.from));
      const f = there.denoted(r.name) ?? there.around(r.name);
      if (f !== undefined) for (const id of there.rests(f).on) readIds.add(id);
    }
    for (const { w, there, f } of far) {
      if (f !== undefined) for (const id of [f.id, ...redefinedClosure(model, f).map((g) => g.id), ...there.joined(f)]) writeIds.add(id);
      for (const n of namesFrom(model, scope, plain, w, f)) writes.add(n);
    }
  }
  return { reads, writes, arrivals: plain.arrivals, readIds, writeIds, farIds, farNames };
}

/** What asking the guard of `tr` reads, or `undefined` where it has none. The item it has just accepted is its own. */
export function guardTouch(model: Model, tr: ElementRecord, scope: Scope): Touch | undefined {
  const guard = guardTextOf(tr);
  if (guard === undefined) return undefined;
  const item = unquoteName(strAttr(tr, 'payloadName'));
  const reads = new Set((headsReadIn(guard) ?? ['*']).filter((n) => n !== item));
  return touchThere(model, plainly(reads, pathsReadIn(guard).filter((n) => n.split('.')[0] !== item)), scope);
}

/** What the effect of `tr` reads and changes, and the actions it performs; `undefined` where it has none ({@link applyTransitionEffect}). */
export function effectTouch(model: Model, tr: ElementRecord, scope: Scope): { touch: Touch; acts: ElementRecord[] } | undefined {
  const written = model.children(tr.id).filter((c) => c.attrs.effectAction === true);
  const effect = strAttr(tr, 'effect');
  if (written.length === 0 && effect === undefined) return undefined;
  const acts = [...written];
  const plain = plainly();
  if (effect !== undefined) {
    const type = strAttr(tr, 'effectType');
    const named = type !== undefined ? actionsNamed(model, tr, type) : tr.attrs.effectRef === true && NAME_EFFECT.test(effect.trim()) ? actionsNamed(model, tr, effect.trim()) : undefined;
    if (named !== undefined) acts.push(...named);
    else if (!NAME_EFFECT.test(effect.trim())) {
      const at = effect.indexOf('=');
      plain.writes.add(unquoteName(effect.slice(0, Math.max(0, at)).trim().replace(/:$/, '')) || '*');
      for (const n of headsReadIn(effect.slice(at + 1).trim()) ?? ['*']) plain.reads.add(n);
      for (const n of pathsReadIn(effect.slice(at + 1).trim())) plain.paths.add(n);
    }
  }
  for (const a of acts) {
    const t = plainTouch(model, a);
    for (const k of ['reads', 'paths', 'writes', 'arrivals', 'own'] as const) for (const x of t[k]) plain[k].add(x);
  }
  const item = unquoteName(strAttr(tr, 'payloadName'));
  if (item !== undefined) for (const k of ['reads', 'writes'] as const) plain[k].delete(item);
  return { touch: touchThere(model, plain, scope), acts };
}

/**
 * Does performing `acts` come upon what `meets` asks about at more than one of its steps, or go round over it? Then something else may
 * come between two of them. An assignment is one step: its value is "evaluated at the time of the assignment" and given
 * "atomically" (SysML v2 §7.17.9, §7.17.1).
 */
export function meetsTwice(model: Model, acts: readonly ElementRecord[], scope: Scope, meets: (t: Touch) => boolean): boolean {
  let times = 0;
  for (const a of acts.flatMap((x) => performedActions(model, x))) {
    if (LOOPS.has(a.eClass) || isStoredLoop(a)) {
      if (meets(touchOf(model, a, scope))) return true;
      continue;
    }
    if (a.eClass === 'AssignmentActionUsage') times += meets(touchOf(model, a, scope)) ? 1 : 0;
    // What stands in the action itself: the condition of an `if`, the value given to a parameter.
    const own = [strAttr(a, 'condition'), ...model.children(a.id).filter((f) => !isActionStep(f) && isUsage(f.eClass)).map((f) => f.attrs.value)].flatMap((t) => headsReadIn(t) ?? ['*']);
    if (own.length > 0 && meets(touchThere(model, plainly(own), scope))) times++;
    if (strAttr(a, 'effect') !== undefined) times++;
  }
  return times > 1;
}

/** A step as a sentence names it. */
export function stepLabel(el: ElementRecord): string {
  if (el.eClass === 'AssignmentActionUsage') return `\`assign ${assignedPath(el) ?? strAttr(el, 'target') ?? strAttr(el, 'referent') ?? el.declaredName ?? '…'} := ${String(el.attrs.value ?? '…')}\``;
  if (el.declaredName !== undefined) return `\`${el.declaredName}\``;
  return el.eClass === 'IfActionUsage' ? `\`if ${strAttr(el, 'condition') ?? '…'}\`` : LOOPS.has(el.eClass) ? 'a loop' : `the unnamed ${el.eClass}`;
}

/**
 * The successions among `members`, the statements of one body or of one branch of it. An `else` branch keeps its statements apart by a
 * mark that its successions, found only once every name is known, do not have.
 */
export function orderAmong(model: Model, members: readonly ElementRecord[]): ElementRecord[] {
  const held = new Set(members.map((c) => c.id));
  const owners = new Set(members.flatMap((c) => (c.ownerId === null ? [] : [c.ownerId])));
  return [...owners]
    .flatMap((o) => model.children(o))
    .filter((e) => (SUCCESSION_KINDS.has(e.eClass) || e.eClass === 'TransitionUsage' || e.attrs.successionFlow === true) && (held.has(e.id) || [...(e.source ?? []), ...(e.target ?? [])].every((x) => held.has(x))));
}

const UNORDERED = new WeakMap<Scope, Map<string, [ElementRecord, ElementRecord] | null>>();

/**
 * Two of the steps of one body that `edges` put in no order and of which one changes what the other reads or changes: performed
 * the other way round, or at once, they give other values (SysML v2 §7.17.2). `undefined` where every order gives the same.
 */
export function unorderedPair(model: Model, steps: readonly ElementRecord[], edges: readonly ElementRecord[], scope: Scope): [ElementRecord, ElementRecord] | undefined {
  if (steps.length < 2) return undefined;
  let known = UNORDERED.get(scope);
  if (known === undefined) UNORDERED.set(scope, (known = new Map()));
  const key = steps.map((x) => x.id).join(' ');
  const hit = known.get(key);
  if (hit !== undefined) return hit ?? undefined;
  const next = new Map<ElementId, ElementId[]>();
  for (const e of edges) for (const a of e.source ?? []) next.set(a, [...(next.get(a) ?? []), ...(e.target ?? [])]);
  const after = new Map(steps.map((x) => {
    const seen = new Set<ElementId>();
    const queue = [...(next.get(x.id) ?? [])];
    for (let c = queue.pop(); c !== undefined; c = queue.pop()) {
      if (seen.has(c)) continue;
      seen.add(c);
      queue.push(...(next.get(c) ?? []));
    }
    return [x.id, seen] as const;
  }));
  const touches = steps.map((x) => touchOf(model, x, scope));
  let met: [ElementRecord, ElementRecord] | null = null;
  for (let i = 0; i < steps.length && met === null; i++) {
    for (let k = i + 1; k < steps.length && met === null; k++) {
      if (after.get(steps[i]!.id)!.has(steps[k]!.id) || after.get(steps[k]!.id)!.has(steps[i]!.id)) continue;
      if (touchesMeet(touches[i]!, touches[k]!)) met = [steps[i]!, steps[k]!];
    }
  }
  known.set(key, met);
  return met ?? undefined;
}

/** Does it make a difference which of the two is performed first: does one change what the other reads or changes? */
export function touchesMeet(a: Touch, b: Touch): boolean {
  const over = (w: Touch, o: Touch): boolean =>
    (w.writes.size > 0 && (w.writes.has('*') || o.reads.has('*') || o.writes.has('*'))) ||
    [...w.writes].some((n) => o.reads.has(n) || o.writes.has(n)) ||
    [...w.arrivals].some((n) => o.reads.has(n)) ||
    [...w.writeIds].some((id) => o.readIds.has(id) || o.writeIds.has(id));
  return over(a, b) || over(b, a);
}

/** The names performing `x` changes outside it, `*` for a change it cannot name: each is looked for from its assignment outwards. */
function changedBy(model: Model, x: ElementRecord): string[] {
  const performed = new Map(performedActions(model, x).map((a) => [a.id, a]));
  const out = new Set<string>();
  for (const a of performed.values()) {
    if (strAttr(a, 'effect') !== undefined) out.add('*');
    if (a.eClass !== 'AssignmentActionUsage') continue;
    const name = assignedName(a);
    let at = performed.get(a.ownerId ?? '');
    while (at !== undefined && heldFeature(model, at, name) === undefined) at = performed.get(at.ownerId ?? '');
    if (at === undefined) out.add(name);
  }
  return [...out];
}

/** Why the machine's own entry, do or exit cannot be performed at a time the text fixes, or `undefined`. */
function rootRefusal(model: Model, machineId: ElementId): string | undefined {
  const region = machineRegion(model, machineId);
  const name = (e: ElementRecord): string => quotedName(model, e);
  const machine = model.require(machineId);
  const read = new Set<ElementId>([machineId, ...region.bases]);
  for (const g of generalizationsOf(model, machineId)) {
    if (read.has(g.id) || g.attrs.isLibrary === true || !STATE_HOLDERS.has(g.eClass)) continue;
    const a = model.children(g.id).find((c) => c.attrs.stateSubaction !== undefined && mayAct(model, c));
    if (a !== undefined) return `${name(machine)} has the ${String(a.attrs.stateSubaction)} behaviour ${name(a)} from ${name(g)} (SysML v2 §7.6, §7.18.2), and this reading does not read the machine together with that one`;
  }
  for (const phase of ['entry', 'do', 'exit'] as const) {
    const all = rootBehaviours(model, machineId, phase);
    if (all.length > 1 && all.some((a) => mayAct(model, a))) {
      return `${all.map(name).join(' and ')} are each the ${phase} behaviour of ${name(machine)}, which has one (SysML v2 §7.18.2), and nothing says which is performed; redefine the one with the other`;
    }
  }
  for (const a of rootBehaviours(model, machineId, 'do')) {
    const changed = changedBy(model, a);
    if (changed.length > 0) {
      return `the do behaviour ${name(a)} of the machine changes ${changed.includes('*') ? 'a value' : changed.map((n) => `\`${n}\``).join(', ')} while its states are active, and nothing says when: it starts before them and may overlap them (SysML v2 §7.18.2, StatePerformances: \`do.startShot then nonDoMiddle.startShot\`)`;
    }
  }
  const exit = rootBehaviours(model, machineId, 'exit').find((a) => changedBy(model, a).length > 0);
  if (exit !== undefined) {
    const what = `the exit behaviour ${name(exit)} of the machine changes a value when the machine ends (SysML v2 §7.18.2)`;
    for (const t of region.transitions) {
      const from = model.get(t.source![0]!)!;
      if (read.has(from.id)) return `${what}, and ${name(t)} leaves the machine itself, which this reading does not take for its end`;
      if (region.directStates(machineId).some((s) => s.id === from.id) && endsContainer(model, from.id)) return `${what}, and it goes on after its final state ${name(from)}, so nothing says when that is`;
    }
    const last = region.directStates(machineId).find((s) => isFinalState(model, s.id) && model.children(s.id).some((c) => c.attrs.stateSubaction === 'exit' && mayAct(model, c)));
    if (last !== undefined) return `${what}, after the exit of its final state ${name(last)}, which this reading does not perform`;
  }
  return undefined;
}

/* ──────────────────────────── the configuration ─────────────────────────── */

export { MAX_COMPLETION } from './budget';

/**
 * One configuration of a single region: everything the next step depends on.
 *
 * `stack` is the active state stack, outer→inner, so `stack[stack.length - 1]`
 * is the active leaf. `entryTime` is what an `after(n)` dwell is measured
 * against, and `history` is the shallow last-active-substate map a composite
 * state resumes through. Every field is read-only because a configuration is a
 * VALUE: the explorer keeps thousands of them alive at once and a shared
 * mutable store between two of them would silently merge two futures.
 */
export interface MachineConfig {
  /** The region this configuration belongs to (its transitions and scope). */
  readonly regionId: ElementId;
  /** Active state stack, outer→inner. Empty for a region with no initial state. */
  readonly stack: readonly ElementId[];
  /** The value store (feature name → value). */
  readonly store: ReadonlyMap<string, unknown>;
  /** The discrete clock. Advanced only by {@link advanceClock}. */
  readonly clock: number;
  /** Clock reading at which each state on the stack was entered. */
  readonly entryTime: ReadonlyMap<ElementId, number>;
  /** Composite parent → its last-active substate. */
  readonly history: ReadonlyMap<ElementId, ElementId>;
  /**
   * The concurrent regions of the parallel state that ends `stack` (SysML v2 §7.18.2), one active stack per region
   * in declaration order. Set only by `./parallel` (the interpreter keeps its own, in `runHierRegion`); absent on
   * every other configuration, so nothing that never meets a parallel state sees it.
   */
  readonly par?: ParConfig;
  /**
   * What beside the machine changes values it reads ({@link Outside}, `./outside`), and whether it may have by now. Set by a walk; a
   * run is of the machine alone, and says so.
   */
  readonly beside?: Beside;
}

/** One region of an active parallel state: the region state and its own active stack. */
export interface ParRegion {
  readonly id: ElementId;
  readonly stack: readonly ElementId[];
  readonly entryTime: ReadonlyMap<ElementId, number>;
  /**
   * The regions of a parallel state this region's stack ends in (a parallel state inside a parallel state), or absent.
   * The regions form a TREE: declaration order is depth first — a region, then the regions of the parallel state it
   * ends in, then its next sibling.
   */
  readonly par?: ParConfig;
}

/** The regions of an active parallel state. */
export interface ParConfig {
  readonly id: ElementId;
  readonly regs: readonly ParRegion[];
}

/**
 * A step of the concurrent regions of a parallel state on one input: one entry per region, the transition it takes
 * or `null` where it stays, applied in declaration order, each region on the store the previous one left.
 */
export interface ParMacro {
  readonly picks: readonly (EnabledTransition | null)[];
  /** The order the regions are applied in (region indices); declaration order where absent. */
  readonly order?: readonly number[];
}

/** What is being offered to the machine when asking what is enabled. */
export type StepInput =
  /** Nothing is offered: only trigger-less (completion) transitions are enabled. */
  | { readonly kind: 'completion' }
  /** A named event, matched by {@link triggerEquals} (an exact string match). */
  | { readonly kind: 'trigger'; readonly trigger: string }
  /** The clock as it stands: `after(n)` transitions whose dwell is met. */
  | { readonly kind: 'timeout' };

/** One enabled transition, with the stack level it leaves and the label it fires under. */
export interface EnabledTransition {
  readonly transition: ElementRecord;
  /** Index in `config.stack` of the state the transition leaves. */
  readonly level: number;
  /** The label recorded on the fire — `''` for a completion transition. */
  readonly label: string;
  /** Set on a step of the concurrent regions of a parallel state (`./parallel`): the per-region picks. */
  readonly macro?: ParMacro;
  /**
   * Set where the step is one another choice of the same list takes too, with what the regions do in it in another order
   * (`./region-orders`): what it comes to in that order. No run of the interpreter takes it.
   */
  readonly outcome?: StepResult;
  /** Its guard cannot be told, and it is followed as if it held, beside what is so if it does not ({@link followingBothWays}). It beats nothing. */
  readonly maybe?: true;
}

/** What a walk knows of the values that something else than the steps of the machine changes. */
export interface Beside {
  readonly of: Outside;
  readonly moved: boolean;
  /** The states the machine is in, and the values a do action was to give in a state that was left before it was done ({@link Doing}). */
  readonly active: readonly ElementId[];
  readonly open: ReadonlySet<ElementId>;
}

/** What a step appended to the run: the interpreter's three output arrays. */
export interface StepEffects {
  readonly visited: readonly ElementId[];
  readonly fired: readonly StateFire[];
  readonly performed: readonly PerformedAction[];
}

/** A new configuration and what producing it appended to the run. */
export interface StepResult {
  readonly config: MachineConfig;
  readonly effects: StepEffects;
}

/** The mutable working copy a step is computed on, before it is frozen. */
interface Draft {
  stack: ElementId[];
  store: Map<string, unknown>;
  clock: number;
  entryTime: Map<ElementId, number>;
  history: Map<ElementId, ElementId>;
  visited: ElementId[];
  fired: StateFire[];
  performed: PerformedAction[];
}

function draftOf(cfg: MachineConfig): Draft {
  return {
    stack: [...cfg.stack],
    store: new Map(cfg.store),
    clock: cfg.clock,
    entryTime: new Map(cfg.entryTime),
    history: new Map(cfg.history),
    visited: [],
    fired: [],
    performed: [],
  };
}

function freeze(regionId: ElementId, d: Draft): StepResult {
  return {
    config: {
      regionId,
      stack: d.stack,
      store: d.store,
      clock: d.clock,
      entryTime: d.entryTime,
      history: d.history,
    },
    effects: { visited: d.visited, fired: d.fired, performed: d.performed },
  };
}

/**
 * Enter ONE state: push it, start its dwell, and fire its entry and do phases.
 * No cascade — {@link enterCascade} adds that, and {@link stepConfig} enters a
 * target's enclosing states with this alone, because a step into a nested
 * state enters each of them on the way down to the state it names, not at
 * their own initial substates.
 */
function enterOne(model: Model, d: Draft, scope: Scope, stateId: ElementId): void {
  d.stack.push(stateId);
  d.entryTime.set(stateId, d.clock);
  d.visited.push(stateId);
  runStatePhase(model, stateId, 'entry', d.store, scope, d.performed);
  runStatePhase(model, stateId, 'do', d.store, scope, d.performed);
}

/**
 * Enter a state, cascading into its initial (or history-resumed) substate;
 * entry/do phases fire outer→inner. The interpreter's `enterCascade`.
 */
function enterCascade(model: Model, d: Draft, scope: Scope, stateId: ElementId): void {
  for (const s of cascadeOf(model, stateId, d.history)) enterOne(model, d, scope, s);
}

/** The states entering `stateId` enters, outer→inner: itself, and its initial (or history-resumed) substate with that one's. */
export function cascadeOf(model: Model, stateId: ElementId, history: ReadonlyMap<ElementId, ElementId>): ElementId[] {
  // A parallel state's substates are its concurrent regions (SysML v2 §7.18.2), not alternatives: there is no ONE
  // initial substate to cascade into. The interpreter enters the regions itself (`runHierRegion`); this stops here.
  if (isParallelState(model, stateId)) return [stateId];
  const subs = directStates(model, stateId);
  if (subs.length === 0) return [stateId];
  let next: ElementId | null;
  const resumed = history.get(stateId);
  if (isHistoryComposite(model, stateId) && resumed !== undefined && subs.some((s) => s.id === resumed)) {
    next = resumed;
  } else {
    next = initialSubstate(model, stateId);
  }
  return next ? [stateId, ...cascadeOf(model, next, history)] : [stateId];
}

/**
 * Exit states from the leaf down to (but not below) `targetLen`; exit phases
 * fire inner→outer, and each composite parent records its last-active child.
 * The interpreter's `exitTo`. {@link stepConfig} passes the depth of the least
 * common ancestor of a transition's source and target, so a step out of a
 * composite exits the composite too.
 */
function exitTo(model: Model, d: Draft, scope: Scope, targetLen: number): void {
  while (d.stack.length > targetLen) {
    const leaf = d.stack.pop()!;
    runStatePhase(model, leaf, 'exit', d.store, scope, d.performed);
    const parent = d.stack[d.stack.length - 1];
    if (parent !== undefined) d.history.set(parent, leaf);
  }
}

/**
 * The region's opening configuration: enter the initial state and cascade into
 * it. NOT chased to quiescence — the completion chase is a sequence of steps
 * through {@link enabledTransitions}, and a caller that hid it inside the entry
 * would have a first configuration no `stepConfig` could have produced.
 *
 * A region with no state at all comes back with an empty `stack`, which is what
 * the interpreter reports as `leaf: null`.
 */
export function initialConfig(
  model: Model,
  regionId: ElementId,
  seed: {
    store?: ReadonlyMap<string, unknown>;
    clock?: number;
    history?: ReadonlyMap<ElementId, ElementId>;
  } = {},
): StepResult {
  const scope = regionScope(model, regionId);
  const d: Draft = {
    stack: [],
    store: new Map(seed.store ?? []),
    clock: seed.clock ?? 0,
    entryTime: new Map(),
    history: new Map(seed.history ?? []),
    visited: [],
    fired: [],
    performed: [],
  };
  const init = initialSubstate(model, regionId);
  if (init !== null) enterCascade(model, d, scope, init);
  return freeze(regionId, d);
}

/**
 * Push the clock forward. A pure sibling of the interpreter's
 * `clockRef.clock += Math.max(0, step.advance)`, kept out of
 * {@link stepConfig} because advancing time fires nothing on its own: what it
 * does is make `after(n)` transitions enabled, which the caller then asks for
 * with a `timeout` input.
 */
export function advanceClock(cfg: MachineConfig, advance: number): MachineConfig {
  return { ...cfg, clock: cfg.clock + Math.max(0, advance) };
}

/**
 * When the wait of `tr` is over, where its source is active: the time its source was entered and the delay added (SysML v2 §7.17.8:
 * "added to the time at which the time trigger is evaluated"). `undefined` for a transition that waits for no time.
 */
export function dueAt(model: Model, cfg: MachineConfig, tr: ElementRecord): number | undefined {
  // A time trigger counts the ticks its machine's dwell reading gives it (units scaled to one grain, dwellReading);
  // the after(n) spelling and a time trigger no reading counts keep their written number.
  const n = (tr.attrs.timeTrigger !== undefined ? dwellTicks(tr, model) : undefined) ?? afterDuration(tr);
  return n === undefined ? undefined : (cfg.entryTime.get(tr.source![0]!) ?? 0) + n;
}

/** The transitions out of an active state whose wait is over by the time the clock stands at. */
export function waitsOver(model: Model, cfg: MachineConfig): ElementRecord[] {
  return regionTransitions(model, cfg.regionId).filter((tr) => cfg.stack.includes(tr.source![0]!) && (dueAt(model, cfg, tr) ?? Infinity) <= cfg.clock);
}

/** The next time after the clock at which a wait out of an active state is over, or `undefined`. */
export function nextDue(model: Model, cfg: MachineConfig): number | undefined {
  let next: number | undefined;
  for (const tr of regionTransitions(model, cfg.regionId)) {
    if (!cfg.stack.includes(tr.source![0]!)) continue;
    const due = dueAt(model, cfg, tr);
    if (due !== undefined && due > cfg.clock && (next === undefined || due < next)) next = due;
  }
  return next;
}

/**
 * Every transition enabled in `cfg` under `input`, INNERMOST STATE FIRST and,
 * within one state, in declaration order.
 *
 * The order is the contract: `[0]` is the transition the interpreter fires, so
 * a caller that takes the head reproduces the simulation exactly and a caller
 * that takes the tail is exploring a branch the simulator silently discarded.
 * That is the whole reason this function returns a list rather than an option —
 * `verification/nondeterministic-choice` is `length > 1`.
 */
export function enabledTransitions(
  model: Model,
  cfg: MachineConfig,
  input: StepInput,
): EnabledTransition[] {
  // `resolveNames` left off: this is the interpreter's and the property
  // search's hot path — `checkProperty` calls it once per configuration per
  // input, up to `maxConfigs` times — and resolving the names of a guard whose
  // row nobody keeps re-parsed the expression and walked its AST at every one
  // of them. Measured at ~2.5x on a configuration with an undetermined guard.
  return stepCandidates(model, cfg, input).enabled;
}

/** A transition whose guard was offered at a configuration and decided nothing. */
export interface UndeterminedGuard {
  transition: ElementRecord;
  /** The guard text, as written. */
  guard: string;
  /**
   * Its level on the active stack, outer 0 → innermost last, and load-bearing
   * rather than decoration. An undetermined guard STRICTLY INNER of the
   * innermost level that was enabled may have been the transition the priority
   * rule would have picked, so the enabled set at the outer level is one this
   * walk saw only because an inner edge was withheld — see the
   * nondeterminism note in `./explore.ts`.
   */
  level: number;
  /**
   * The names it reads that nothing here gives a value to.
   *
   * EMPTY where the caller did not ask for them ({@link stepCandidates}'s
   * `resolveNames`), and empty where the guard yielded no value for a reason
   * that is not a missing name at all — a type error inside it. The two are
   * told apart by who is asking: only the walk asks, and it always asks.
   */
  unresolved: readonly string[];
  /** Why it is not decided though it has a value now ({@link askedLater}), and whether it is true now. */
  why?: string;
  now?: boolean;
  /** Why it has no value though every name it reads has one: a bare number in it says no one thing ({@link bareNumberFault}). */
  units?: string;
  /** What it says now is right as long as nothing beside the machine moves, and on this run nothing has had to ({@link Outside}). */
  stands?: boolean;
}

/** What one offered input found: what fires, and what could not be decided. */
export interface StepCandidates {
  enabled: EnabledTransition[];
  undetermined: UndeterminedGuard[];
}

/**
 * {@link enabledTransitions}, and beside it the guards that decided nothing.
 *
 * ONE traversal and ONE {@link matches}, deliberately. The undetermined set has
 * to be read at exactly the configurations and inputs the walk actually offered
 * — a second pass over the transitions would be a second reading of when a
 * guard is consulted, and this module exists because a second reading of the
 * step relation drifts from the first. So the walk asks for both at once and
 * the interpreter keeps asking for the half it uses.
 *
 * `resolveNames` is a COST switch and not a second reading: which transitions
 * are undetermined is decided identically either way, and the flag only says
 * whether to spend a parse and an AST walk naming what each one could not read.
 * The walk wants the names (they are the whole content of the row an author
 * acts on); {@link enabledTransitions} throws the rows away and must not pay
 * for them.
 */
/** Is a guard that cannot be told followed as if it held, and as if it did not? Asked by a walk that has to miss nothing (`./dispatch`, 9), never by a run. */
let bothWays = false;
export function followingBothWays<T>(find: () => T): T {
  const before = bothWays;
  bothWays = true;
  try {
    return find();
  } finally {
    bothWays = before;
  }
}

export function stepCandidates(
  model: Model,
  cfg: MachineConfig,
  input: StepInput,
  resolveNames = false,
): StepCandidates {
  const scope = regionScope(model, cfg.regionId);
  const all = regionTransitions(model, cfg.regionId);
  const enabled: EnabledTransition[] = [];
  const undetermined: UndeterminedGuard[] = [];
  // A transition whose guard may hold by what another has done comes before those further out.
  let from = 0;
  for (let level = cfg.stack.length - 1; level >= 0; level--) {
    const sid = cfg.stack[level];
    for (const tr of all) {
      if (tr.source![0] !== sid) continue;
      if (input.kind === 'completion' && !stateCompleted(model, cfg, level)) continue;
      const verdict = matches(model, cfg, tr, sid, input, scope);
      if (verdict === undefined) continue;
      const why = verdict === 'undetermined' ? undefined : askedLater(model, cfg, tr, level, scope, verdict);
      const outside = cfg.beside?.of.guard(tr);
      // A wait for a change that is over once the do action is done is offered beside every event that comes before.
      const meets = outside ?? (tr.attrs.changeTrigger === true && verdict === 'holds' ? undefined : cfg.beside?.of.doing?.guard(tr, cfg.beside.active, cfg.beside.open));
      if (meets !== undefined) {
        const stands = !(outside !== undefined && cfg.beside!.moved) && verdict !== 'undetermined' && why === undefined;
        if (bothWays) {
          enabled.push({ transition: tr, level, label: labelFor(tr, input), ...(stands && verdict === 'holds' ? {} : { maybe: true as const }) });
          continue;
        }
        undetermined.push({ transition: tr, guard: guardTextOf(tr)!, level, unresolved: [], why: besideSentence(meets), ...(stands ? { stands } : {}) });
        if (!stands) from = Math.max(from, level);
        else if (verdict === 'holds') enabled.push({ transition: tr, level, label: labelFor(tr, input) });
        continue;
      }
      if (verdict === 'undetermined' || why !== undefined) {
        if (bothWays) {
          enabled.push({ transition: tr, level, label: labelFor(tr, input), maybe: true as const });
          continue;
        }
        const guard = guardTextOf(tr)!;
        const unresolved = resolveNames && why === undefined ? unresolvedGuardNames(guard, cfg.store, scope) : [];
        const units = resolveNames && why === undefined && unresolved.length === 0 ? unitsUnsaid(guard, scope) : undefined;
        undetermined.push({
          transition: tr,
          guard,
          level,
          unresolved,
          ...(units === undefined ? {} : { units }),
          ...(why === undefined ? {} : { why, now: verdict === 'holds' }),
        });
      } else if (verdict === 'holds') {
        enabled.push({ transition: tr, level, label: labelFor(tr, input) });
      }
    }
  }
  return { enabled: from === 0 ? enabled : enabled.filter((e) => e.level >= from), undetermined };
}

/** Is there one the walk does not know the answer of here, so that nothing that comes after it is told? */
export const undecidedNow = (undetermined: readonly UndeterminedGuard[]): boolean => undetermined.some((u) => u.stands !== true);

/**
 * Does one transition match the offered input, guard included?
 *
 * `undefined` covers everything that is not about the guard — the wrong
 * trigger, a completion transition offered a trigger, a dwell not yet elapsed —
 * because none of those is a question this walk failed to answer. Only a guard
 * it could not evaluate is `'undetermined'`.
 */
/**
 * Is `tr`, out of the active state `sid`, a wait that is never over (`./waits`, 1): is there a shorter one without a guard out of
 * that state, or out of one around it, which was entered no later?
 */
function comesTooLate(model: Model, cfg: MachineConfig, tr: ElementRecord, sid: ElementId): boolean {
  if (afterDuration(tr) === undefined) return false;
  const n = dwellTicks(tr, model);
  if (n === undefined) return false;
  const active = cfg.stack.slice(0, cfg.stack.indexOf(sid) + 1);
  return regionTransitions(model, cfg.regionId).some(
    (t) => t !== tr && afterDuration(t) !== undefined && active.includes(t.source![0]!) && t.target?.[0] !== undefined && guardTextOf(t) === undefined && (dwellTicks(t, model) ?? n) < n,
  );
}

function matches(
  model: Model,
  cfg: MachineConfig,
  tr: ElementRecord,
  sid: ElementId,
  input: StepInput,
  scope: Scope,
): GuardVerdict | undefined {
  if (comesTooLate(model, cfg, tr, sid)) return undefined;
  if (input.kind === 'trigger') {
    if (!triggerEquals(tr, input.trigger)) return undefined;
  } else if (input.kind === 'completion') {
    if (!isCompletion(tr)) return undefined;
  } else {
    const due = dueAt(model, cfg, tr);
    if (due === undefined || cfg.clock < due) return undefined;
  }
  return guardVerdictStore(tr, cfg.store, scope);
}

/**
 * Does the guard of `tr`, which says `verdict` now, say something else once the states inside its source are left? "Guards [...]
 * happen after the nonDoMiddle Step of the transitionLinkSource [...] and before the exit Step" (KerML 9.2.11.1): what the exit
 * actions further in change is changed by then, and this reading asks before it. Where the two differ neither is taken.
 */
function askedLater(model: Model, cfg: MachineConfig, tr: ElementRecord, level: number, scope: Scope, verdict: GuardVerdict): string | undefined {
  if (guardTextOf(tr) === undefined || (level === cfg.stack.length - 1 && cfg.par === undefined)) return undefined;
  const inside = [...cfg.stack.slice(level + 1)].reverse();
  const regions = cfg.par === undefined ? [] : activeIn(cfg.par);
  const guard = guardTouch(model, tr, scope)!;
  const says = (s: ElementId): boolean => exitTouches(model, s, scope).some((t) => touchesMeet(t, guard));
  const meet = [...regions, ...inside].filter(says);
  if (meet.length === 0) return undefined;
  if (!regions.some(says)) {
    const store = new Map(cfg.store);
    try {
      for (const s of inside) runStatePhase(model, s, 'exit', store, scope, []);
      if (guardVerdictStore(tr, store, scope) === verdict) return undefined;
    } catch (e) {
      if (!(e instanceof EffectNotApplied)) throw e;
    }
  }
  const name = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  return `an exit action of a state inside ${name(tr.source![0]!)} (${name(meet[0]!)}) changes what it reads, and by the text a guard is asked once the states inside are left (KerML 9.2.11.1, 9.2.11.2.2)`;
}

/** The regions of `p` and the states that are active in them. */
const activeIn = (p: ParConfig): ElementId[] => p.regs.flatMap((r) => [...(r.par === undefined ? [] : activeIn(r.par)), ...r.stack, r.id]);

const EXIT_TOUCHES = new WeakMap<Scope, Map<ElementId, readonly Touch[]>>();
/** What the exit actions of a state read and change. */
export function exitTouches(model: Model, stateId: ElementId, scope: Scope): readonly Touch[] {
  let known = EXIT_TOUCHES.get(scope);
  if (known === undefined) EXIT_TOUCHES.set(scope, (known = new Map()));
  let out = known.get(stateId);
  if (out === undefined) known.set(stateId, (out = model.children(stateId).filter((c) => c.attrs.stateSubaction === 'exit').map((a) => touchOf(model, a, scope))));
  return out;
}

/**
 * The label a fire is recorded under.
 *
 * A completion transition fires under `''` and a triggered one under the
 * trigger that was offered — never under a label invented for the report. A
 * timed transition is recorded under the label it carries (`after(5)`), which
 * is what the interpreter's `triggerLabelOf` writes.
 */
function labelFor(tr: ElementRecord, input: StepInput): string {
  if (input.kind === 'trigger') return input.trigger;
  if (input.kind === 'completion') return '';
  return triggerLabelOf(tr);
}

/**
 * The states a step stands in once it is in `id`, outermost first and ending
 * with `id` itself: `[s0, …, sk = id]`, where `s0` is written directly in the
 * region and each next one directly in the one before. It is the chain
 * {@link stepConfig} enters on its way down to a target, and the bottom of the
 * stack the step leaves behind.
 *
 * `null` where there is no such chain: `id` is the region itself, lies outside
 * it, or sits under an element between it and the region that is not a
 * `StateUsage` — a nested `state def`, which is a machine of its own
 * ({@link regionDescendants}), or an action. A step into such a target has no
 * least common ancestor to exit to. Across the machine's boundary
 * ({@link stepAcrossBoundary}), into the machine's root or into a node under an
 * action ({@link stepOutsideStates}), no reader takes it: the walk refuses a
 * machine that holds either (`./explore.ts`, `unsupportedConstructs`) and the
 * interpreter stops before the step (`docs/06` §8.14).
 */
export function hierarchyPath(model: Model, regionId: ElementId, id: ElementId, inherit = true): ElementId[] | null {
  if (id === regionId) return null;
  const region = machineRegion(model, regionId, inherit);
  const path: ElementId[] = [id];
  for (let p = region.parentOf(id); p !== regionId; p = region.parentOf(p)) {
    if (p == null) return null;
    // A general machine's root is this machine read through its general: no state of the path.
    if (region.bases.includes(p)) continue;
    if (model.get(p)?.eClass !== 'StateUsage') return null;
    path.push(p);
  }
  return path.reverse();
}

/**
 * Is `id` one of the nodes a machine's region is made of: the machine itself,
 * or an element of its region ({@link regionDescendants}) that is not a nested
 * `state def`, which is a machine of its own or a definition no walk enters.
 * An edge with an end that is not is a step across the machine's boundary
 * (`boundaryCrossings`, `./explore.ts`).
 */
export function isRegionNode(model: Model, machineId: ElementId, id: ElementId): boolean {
  return machineRegion(model, machineId).nodes.has(id);
}

/**
 * Is `edge` a step whose target sits in no chain of the machine's states, short
 * of a step across its boundary: a step into the machine's own root (`then M`
 * written in `state def M`), or into a node written under an element of its
 * region that is not a state (`then act::inner`, under an action)?
 *
 * Such a step has no least common ancestor to exit to ({@link hierarchyPath}
 * is `null`), and neither UML nor this tool's profile says what it exits and
 * enters: a UML transition targets a vertex of a region, and the machine
 * itself and a node of an action are neither. So nothing here reads it. The
 * walk refuses a machine that holds one (`step-outside-states`, `./explore.ts`)
 * and the interpreter refuses to take one (`runStateMachine`'s `refused`,
 * `../execute.ts`): ONE predicate, read by both, so the two refuse the same
 * steps (`docs/06` §8.12).
 */
export function stepOutsideStates(model: Model, machineId: ElementId, edge: ElementRecord): boolean {
  const from = edge.source?.[0];
  const to = edge.target?.[0];
  if (from === undefined || to === undefined) return false;
  return (
    isRegionNode(model, machineId, from) &&
    isRegionNode(model, machineId, to) &&
    hierarchyPath(model, machineId, to) === null
  );
}

/**
 * Is `edge` a step across the machine's boundary: an end of it sits outside the
 * nodes the machine's region is made of ({@link isRegionNode}) — in a nested
 * `state def`, which is a machine of its own or a definition no walk enters, in
 * another machine, or in the machine that holds a composite the interpreter runs
 * on its own?
 *
 * Each machine steps only by its own transitions, so what such a step exits and
 * enters is defined by nothing here. The walk refuses both machines it joins
 * (`machine-boundary`, `boundaryCrossings` in `./explore.ts`, whose test for an
 * end is this one) and the interpreter stops before taking it, like a step into
 * the root or under an action ({@link stepOutsideStates}): ONE predicate for the
 * interpreter's side, disjoint from that one, so the two together are the steps
 * the interpreter does not take (`docs/06` §8.14). Until then it took the step
 * the old way, exiting down to the source's level and entering the target alone.
 */
export function stepAcrossBoundary(model: Model, machineId: ElementId, edge: ElementRecord): boolean {
  const from = edge.source?.[0];
  const to = edge.target?.[0];
  if (from === undefined || to === undefined) return false;
  return !isRegionNode(model, machineId, from) || !isRegionNode(model, machineId, to);
}

/**
 * Where a {@link stepOutsideStates} edge leads, in the words both refusals
 * print: the machine's own root, or the element above its target that is not a
 * state.
 */
export function outsideStatesSentence(model: Model, machineId: ElementId, edge: ElementRecord): string {
  const qn = (id: ElementId): string => `\`${model.qualifiedName(id) || id}\``;
  const to = edge.target![0];
  if (to === machineId) return `into ${qn(to)}, the machine itself`;
  let above: ElementId | null = model.get(to)?.ownerId ?? null;
  while (above != null && above !== machineId && model.get(above)?.eClass === 'StateUsage') {
    above = model.get(above)?.ownerId ?? null;
  }
  const owner = above == null ? undefined : model.get(above);
  return owner === undefined || above === machineId
    ? `to ${qn(to)}`
    : `to ${qn(to)}, which is written in ${qn(owner.id)} (\`${owner.eClass}\`), not in a state`;
}

/**
 * Fire ONE transition and return the configuration it leads to, plus what the
 * firing appended to the run.
 *
 * A STEP EXITS TO THE LEAST COMMON ANCESTOR of its source and its target, as
 * UML reads a transition, and every transition is external: the source, the
 * states below it and those above it that do not also hold the target are
 * exited, innermost first from the active leaf; then the effect runs; then the
 * target's enclosing states that are not active are entered, outermost first,
 * and the target with its cascade into its initial substate. So a step out of a
 * composite exits the composite; a step to an ancestor, or from a composite into
 * one of its own substates, exits that state and re-enters it; and a
 * self-transition exits and re-enters its state — a composite restarts at its
 * initial substate. The step used to exit only down to the SOURCE's level and
 * enter the target on top of what was left, so `first b then Idle` from inside
 * `C0` left `[C0, Idle]`: `C0` still active, its transitions still enabled, a
 * `state C0` atom still holding, and one more state stacked per round trip
 * (`docs/06` §8.9, §8.10).
 *
 * A target with no chain of states ({@link hierarchyPath} is `null`) is stepped
 * as before: exit down to the source's level, enter the target on top. No
 * caller reaches it: a step across the machine's boundary
 * ({@link stepAcrossBoundary}), into the machine's own root or into a node under
 * an action ({@link stepOutsideStates}) is refused by the walk and stopped
 * before by the interpreter (`docs/06` §8.12, §8.14).
 *
 * `choice` must have come from {@link enabledTransitions} on THIS configuration:
 * the level it names is where the source sits on the stack, and a choice from
 * another configuration would exit the wrong states. A mismatch is a
 * programming error and is raised as one rather than silently firing something
 * else.
 *
 * The argument is never mutated: the stack, the store, the entry-time table and
 * the history map are all copied first.
 */
export function stepConfig(
  model: Model,
  cfg: MachineConfig,
  choice: EnabledTransition,
): StepResult {
  if (choice.level < 0 || choice.level >= cfg.stack.length) {
    throw new Error(
      `stepConfig: level ${choice.level} is not a state of this configuration (stack of ${cfg.stack.length})`,
    );
  }
  const from = choice.transition.source![0];
  if (from !== cfg.stack[choice.level]) {
    throw new Error(
      'stepConfig: the choice leaves a state this configuration is not in — it came from another configuration',
    );
  }
  const scope = regionScope(model, cfg.regionId);
  const d = draftOf(cfg);
  const to = choice.transition.target![0];
  const { keep, above } = stepSpan(model, cfg, choice);
  exitTo(model, d, scope, keep);
  applyTransitionEffect(model, choice.transition, d.store, scope);
  d.fired.push({ transitionId: choice.transition.id, from, to, trigger: choice.label });
  for (const s of above) enterOne(model, d, scope, s);
  enterCascade(model, d, scope, to);
  return freeze(cfg.regionId, d);
}

/** What a step leaves and enters: how many states of the stack stay active, and the states around the target it enters first. */
export function stepSpan(model: Model, cfg: MachineConfig, choice: EnabledTransition): { keep: number; above: readonly ElementId[] } {
  const path = hierarchyPath(model, cfg.regionId, choice.transition.target![0]);
  // How many states stay active: the states above the source on the stack that
  // also hold the target. Never the source itself (`<= level`), nor the target
  // (`< path.length`): every transition is external.
  let keep = choice.level;
  if (path !== null) {
    keep = 0;
    const shared = Math.min(choice.level, path.length - 1);
    while (keep < shared && cfg.stack[keep] === path[keep]) keep++;
  }
  return { keep, above: path === null ? [] : path.slice(keep, -1) };
}

/**
 * A process-local key for a configuration: two configurations with the same
 * hash have the same successors.
 *
 * NOT a digest anybody may publish. Element ids are fresh UUIDs on every load
 * (plan §1.1 D3), so this string is stable only inside one process — it is the
 * explorer's visited-set key and nothing else. Evidence digests canonicalise by
 * qualified name; this deliberately does not, because the walk that uses it
 * runs millions of times and a qualified-name lookup per state per step is the
 * explorer's whole budget.
 *
 * The history map is in the key only where something reads it (`history`,
 * which the walks set from {@link resumesHistory}): merging two configurations
 * that resume DIFFERENT substates would under-report what is reachable. Where
 * no composite resumes, {@link enterCascade} never reads the map, so two
 * configurations that differ only in it have the same successors — and keeping
 * it split them by the last-active child of every composite a run had left,
 * multiplying a machine's configurations with its composites (five composites
 * of four substates, entered and left on events, reached the 10,000-configuration
 * bound; they are 21 configurations without it). The default keeps it, the
 * over-fine key, for a caller that does not know the machine.
 */
export function hashConfig(cfg: MachineConfig, history = true): string {
  const store = [...cfg.store.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${JSON.stringify(v) ?? 'undefined'}`)
    .join(',');
  const resumed = history
    ? [...cfg.history.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([k, v]) => `${k}>${v}`)
        .join(',')
    : '';
  // Dwell rather than absolute entry time, and the absolute clock is NOT in the
  // key: what an `after(n)` transition reads is `clock - entryTime`, and no
  // guard can read the clock at all, so two configurations that differ only in
  // when the whole run started have the same successors and are one
  // configuration. Keeping the reading would cost nothing today — nothing in
  // `./explore.ts` calls {@link advanceClock} — and would make the visited set
  // over-fine, and the walk non-terminating, for the first caller that advances
  // it, which is what a timed `check-behaviour` is.
  const dwell = cfg.stack.map((s) => `${s}@${cfg.clock - (cfg.entryTime.get(s) ?? 0)}`).join('/');
  const parKey = (p: ParConfig): string =>
    p.regs.map((r) => `${r.id}=${r.stack.join('/')}${r.par === undefined ? '' : `{${parKey(r.par)}}`}`).join(';');
  const par = cfg.par === undefined ? '' : `|P:${parKey(cfg.par)}`;
  return `${cfg.regionId}|${cfg.stack.join('/')}|${dwell}|${store}|${resumed}${par}${cfg.beside?.moved === true ? '|moved' : ''}${cfg.beside === undefined || cfg.beside.open.size === 0 ? '' : `|open ${[...cfg.beside.open].sort().join(',')}`}`;
}

/**
 * Does a run of this region ever read the history map — does a composite in it
 * resume its last-active substate? The test {@link enterCascade} applies, over
 * the region, plus a history pseudostate anywhere in it; `exploreMachine`
 * refuses such a machine (`history-state`), so for every machine it walks this
 * is false and {@link hashConfig} leaves the map out of the key.
 */
export function resumesHistory(model: Model, regionId: ElementId): boolean {
  const root = model.get(regionId);
  return [...(root ? [root] : []), ...regionDescendants(model, regionId)].some(
    (el) => isHistoryPseudostate(el) || (el.eClass === 'StateUsage' && isHistoryComposite(model, el.id)),
  );
}

/** The active leaf of a configuration, or `null` for an empty region. */
export function leafOf(cfg: MachineConfig): ElementId | null {
  return cfg.stack.length > 0 ? cfg.stack[cfg.stack.length - 1] : null;
}

/** Every state a configuration is in: its stack, and for each region of an active parallel state the region and its stack. */
export function activeStatesOf(cfg: MachineConfig): readonly ElementId[] {
  const under = (p: ParConfig): ElementId[] => p.regs.flatMap((r) => [r.id, ...r.stack, ...(r.par === undefined ? [] : under(r.par))]);
  if (cfg.par === undefined) return cfg.stack;
  return [...cfg.stack, ...under(cfg.par)];
}

/** The leaves a configuration is in: its own, or for an active parallel state each region's (the region itself if it holds no state). */
export function activeLeavesOf(cfg: MachineConfig): readonly ElementId[] {
  if (cfg.par === undefined) {
    const l = leafOf(cfg);
    return l === null ? [] : [l];
  }
  // A region that ends in a parallel state of its own contributes that state's leaves, not the parallel state.
  const leaves = (p: ParConfig): ElementId[] =>
    p.regs.flatMap((r) => (r.par !== undefined ? leaves(r.par) : [r.stack.length > 0 ? r.stack[r.stack.length - 1] : r.id]));
  return leaves(cfg.par);
}
