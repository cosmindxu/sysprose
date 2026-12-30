/**
 * Specialisation conformance (audit S5): does `state def X :> Y` preserve the traces of `Y`?
 *
 * SysML v2 Part 1 §7.6 (Specialization): a specialising definition inherits the features of its general and may
 * add its own, so a user of `Y` may expect an `X` to behave as a `Y` does. This reads that expectation off the two
 * machines' exhaustive walks and says what it found — never "refines", and never a claim about what `X` adds.
 *
 * THE CHECK. Every run of `Y` over the events `Y` names (the alphabet A) is a run `X` can follow: from the opening
 * configurations, each step of `Y` (an event of A, or a completion step) has a step of `X` under the same label that
 * stands in the same active states (compared by name: an inherited state keeps its name). It is trace inclusion by
 * the subset construction over `X`, so a failure comes with the shortest trace of `Y` that `X` cannot follow. The
 * events `X` adds are never offered (the walk is restricted to A: a step `X` takes on its own event is not a step of
 * `Y`), a rest of `Y` (no completion step due) is a rest of `X` too, and an event `Y` drops (no transition accepts it) is no step of `Y`, so `X` may take it up.
 *
 * THE ACTIONS OF A STEP. A matched step must also do the same: the effect of each transition it fires and the
 * entry/do/exit actions of the states it leaves and enters, compared position by position by meaning where the reading
 * decides it (an assignment: other targets differ, values with no free name compare as numbers, equal expression trees
 * agree up to the order of `*`, `==`, `and`, `or`, `xor` operands; a send: item and port; a performed action: the same
 * element, else its body) and otherwise as canonical text. A step of `X` that stands in the same states under the
 * same label but PROVED to perform other actions is not a step of `Y`: the row fails and says which action each side
 * performs. Spelled differently and not decided either way (`p + q` against `q + p`) is `inconclusive`, never a fail;
 * an action this reading cannot read (a body of more than assignments and sends) is `inconclusive`, never a pass. Actions `X` performs on events `Y` never offers are not
 * compared (the walk is restricted to A). A state's own entry/exit actions are inherited with the state, so they
 * differ between the two machines only where a state is redefined, which the machine view refuses.
 *
 * AN EVENT BETWEEN TWO STEPS THAT NEED NONE may come or not (`./dispatch`, 9). Where one can, the check is made both ways, and what comes
 * out differently is `inconclusive`.
 *
 * WHAT STAYS UNSAID. Both walks must be exhaustive and whole: a cut walk, a guard nobody decided, a dwell offered
 * without a clock, a parallel state, a chase the budget stops or a construct the walk does not explore makes the row
 * `inconclusive` with the reason, never a pass. The comparison reads active states, event labels and the actions of
 * each step, not stores or the values an action computes beyond its text: the row's sentence says what it read.
 */
import { hasOtherNames } from '../reading-names';
import { pathValuesNested, inItsNames } from '../path-values';
import { statementSubject, type ElementId, type ElementRecord, type Model } from '@core/index';
import { actionsNamed, inheritedActions, machineRegion, mayAct, namedEffectAction, strAttr } from './config';
import { evaluate, parseExpr, type ExprNode } from '../expr';
import { readText, siExact, unitRefsIn } from '../units-eval';
import { dimEqual } from '../units';
import { effectiveFeatures, generalizationsOf } from '../inheritance';
import { directedFeaturesOf, declaredDefinitions } from '../port-conformance';
import { samePort } from './interfaces';
import { EVENT_BETWEEN } from './publishable';
import { exploreMachine, type StepActs, type ExploreOptions, type ExploreResult } from './explore';

/** One step of the `Y` trace `X` cannot follow: the label offered and the active stack of `Y` after it. */
export interface ConformanceStep {
  /** The event offered, `''` for a completion step, `'-'` for the opening. */
  event: string;
  stack: readonly ElementId[];
  leaf: ElementId | null;
}

export type ConformanceOutcome =
  | { kind: 'none' }
  | { kind: 'pass'; general: ElementId; alphabet: readonly string[]; pairs: number; yConfigs: number; xConfigs: number }
  | { kind: 'fail'; general: ElementId; alphabet: readonly string[]; witness: readonly ConformanceStep[]; yWalk: ExploreResult; xWalk: ExploreResult; actionReason?: string }
  | { kind: 'inconclusive'; general: ElementId; alphabet: readonly string[]; reason: string; bound: boolean };

/** The most (Y configuration, X configuration set) pairs the search visits before it gives up. */
export const MAX_CONFORMANCE_PAIRS = 200_000;

const nameOf = (model: Model, id: ElementId): string => model.get(id)?.declaredName ?? id;

/** What a walk's configuration stands in, as names: equal for the same active states of two machines. */
function observation(model: Model, walk: ExploreResult, i: number): string {
  return walk.configStates[i].map((id) => nameOf(model, id)).join('/') + '|' + walk.configRegionLeaves[i].length;
}

/** Effect text in canonical spacing: none around punctuation, one space between words (`x:=1` and `x := 1` are one text). */
const canon = (t: string): string => t.trim().replace(/\s*([^\w\s])\s*/g, '$1').replace(/\s+/g, ' ');

/** One action of a step: its canonical text (what a report quotes) and, where this reading knows its shape, the shape. */
interface Item {
  text: string;
  /** `entry of S`: which state action it belongs to. */
  at?: string;
  /** An assignment: its target and its value (raw text, or a non-text value). */
  asg?: { target: string; value: unknown };
  /** An action performed by name (an effect naming an action, a state's `perform`): the element and its body. */
  performs?: { id: ElementId; body: readonly Item[] };
  /** A `send X via p`. */
  send?: ElementRecord;
}

/** `n = 1 + 1` / `n := 1 + 1` as an assignment, or `null` where the effect text is not one. */
function parseAssignText(text: string): { target: string; value: string } | null {
  const m = /^\s*([A-Za-z_][\w.]*)\s*:?=(?!=)\s*(\S[\s\S]*)$/.exec(text);
  return m === null ? null : { target: m[1], value: m[2] };
}

/** The items of an action element's body: assignments, sends, a reference by its target, an effect text; `null` where it holds more. */
function behaviourItems(model: Model, el: ElementRecord, depth = 0): Item[] | null {
  const parts: Item[] = [];
  const asg = (a: ElementRecord): Item => {
    const written = a.attrs.value ?? a.attrs.expression ?? null;
    // `assign m := 2 [kg];` keeps its number and its unit apart.
    const v = typeof a.attrs.unit === 'string' && written !== null ? `${typeof written === 'string' ? `(${written})` : String(written)} [${a.attrs.unit}]` : written;
    const target = statementSubject(a) ?? '';
    return { text: `assign ${target} := ${typeof v === 'string' ? canon(v) : JSON.stringify(v)}`, asg: { target, value: v } };
  };
  if (el.attrs.stateSubactionRef === true) {
    const subs = model.children(el.id).filter((c) => c.eClass === 'Subsetting').flatMap((c) => c.target ?? []);
    const x = subs.length === 1 ? model.get(subs[0]) : undefined;
    if (x === undefined || depth > 0) return null;
    const body = behaviourItems(model, x, depth + 1);
    return body === null ? null : [{ text: `performs ${model.qualifiedName(x.id) || x.declaredName} {${body.map((i) => i.text).join('; ')}}`, performs: { id: x.id, body } }];
  }
  if (inheritedActions(model, el).some((g) => mayAct(model, g))) return null;
  const effect = strAttr(el, 'effect');
  if (effect !== undefined) parts.push({ text: `effect ${canon(effect)}` });
  if (el.eClass === 'AssignmentActionUsage') parts.push(asg(el));
  for (const c of model.children(el.id)) {
    if (c.eClass === 'AssignmentActionUsage') parts.push(asg(c));
    else if (c.eClass === 'SendActionUsage') parts.push({ text: `send ${statementSubject(c) ?? ''} via ${strAttr(c, 'via') ?? ''}`, send: c });
    else if (c.eClass === 'FeatureTyping') parts.push({ text: `typed ${(c.target ?? []).map((t) => model.qualifiedName(t) || t).join(',')}` });
    else if (c.eClass === 'Subsetting' || c.eClass === 'Redefinition') continue;
    else return null;
  }
  return parts;
}

/** The actions one edge of a walk performs, or `null` when one of them cannot be read. */
function actionItems(model: Model, walk: ExploreResult, a: StepActs): Item[] | null {
  const out: Item[] = [];
  for (const tid of a.fired) {
    const tr = model.get(tid);
    if (tr === undefined) return null;
    if (model.children(tid).some((c) => c.attrs.effectAction === true && mayAct(model, c))) return null;
    const effect = strAttr(tr, 'effect');
    if (effect === undefined) continue;
    const type = strAttr(tr, 'effectType');
    if (type !== undefined) {
      if (actionsNamed(model, tr, type).some((d) => mayAct(model, d))) return null;
      out.push({ text: `effect ${canon(effect)} : ${type}` });
      continue;
    }
    if (tr.attrs.effectRef === true) {
      let x: ElementRecord | undefined;
      try {
        x = namedEffectAction(model, tr, effect);
      } catch {
        return null;
      }
      const body = x === undefined ? null : behaviourItems(model, x, 1);
      if (x === undefined || body === null) return null;
      out.push({ text: `effect performs ${effect} {${body.map((i) => i.text).join('; ')}}`, performs: { id: x.id, body } });
      continue;
    }
    const as = parseAssignText(effect);
    out.push(as === null ? { text: `effect ${canon(effect)}` } : { text: `effect ${canon(effect)}`, asg: { target: as.target, value: as.value } });
  }
  for (const p of a.performed) {
    const el = model.get(p.actionId);
    const body = el === undefined ? null : behaviourItems(model, el);
    if (body === null) return null;
    // The two machines have names of their own; what each does as a whole is the same place in both.
    const at = `${p.phase} of ${p.stateId === walk.machineId ? 'the machine' : nameOf(model, p.stateId)}`;
    // An action with nothing in it (`entry; then a;`, `exit action bye;`) is none.
    for (const i of body) out.push({ ...i, text: `${at}: ${i.text}`, at });
  }
  return out;
}

/** Are they the same elements, fired and performed in the same order? Then they do the same, whatever they hold. */
const sameActs = (a: StepActs, b: StepActs): boolean => {
  const key = (x: StepActs): string => [...x.fired, '|', ...x.performed.map((p) => `${p.phase}.${p.actionId}`)].join(',');
  return key(a) === key(b);
};

const textOfItems = (items: readonly Item[]): string => items.map((i) => i.text).join(' | ');

type Same = 'same' | 'different' | 'unknown';

/** The value of an assignment's right-hand side where it needs no name (a number, text or Boolean), else `undefined`. */
function constantOf(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? undefined;
  try {
    const r = evaluate(parseExpr(v), () => undefined);
    return 'value' in r ? r.value : undefined;
  } catch {
    return undefined;
  }
}

/** Commutative operators over any operand type (`+` is left out: on text it is concatenation). */
const COMMUTATIVE = new Set(['*', '==', '!=', 'and', 'or', 'xor']);

/** The tree with the operands of a commutative operator in a fixed order, as a key. */
function treeKey(n: ExprNode): string {
  if (n.kind === 'binary' && COMMUTATIVE.has(n.op)) {
    const l = treeKey(n.left);
    const r = treeKey(n.right);
    return `(${n.op} ${l <= r ? `${l} ${r}` : `${r} ${l}`})`;
  }
  if (n.kind === 'binary') return `(${n.op} ${treeKey(n.left)} ${treeKey(n.right)})`;
  if (n.kind === 'unary') return `(u${n.op} ${treeKey(n.operand)})`;
  if (n.kind === 'if') return `(if ${treeKey(n.cond)} ${treeKey(n.then)} ${treeKey(n.else)})`;
  if (n.kind === 'num') return `#${n.value}${n.literal === undefined ? '' : JSON.stringify(n.literal)}${n.text ?? ''}`;
  return JSON.stringify(n);
}

function sameAssignment(a: NonNullable<Item['asg']>, b: NonNullable<Item['asg']>): Same {
  if (a.target !== b.target) return /[^\w]/.test(a.target + b.target) ? 'unknown' : 'different';
  const measured = [a.value, b.value].filter((v) => typeof v === 'string' && unitRefsIn(v).length > 0).length;
  if (measured > 0) {
    // 2 [kg] is 2000 [g]; beside a bare number, the unit that one is in is the target's to say.
    const [qa, qb] = [a.value, b.value].map((v) => (typeof v === 'string' ? readText(v, () => undefined) : undefined));
    if (measured < 2 || qa === undefined || qb === undefined || !('q' in qa) || !('q' in qb)) return 'unknown';
    const [x, y] = [siExact(qa.q), siExact(qb.q)];
    if (!dimEqual(qa.q.dimension, qb.q.dimension)) return 'different';
    return x === undefined || y === undefined ? 'unknown' : x.num * y.den === y.num * x.den ? 'same' : 'different';
  }
  const ca = constantOf(a.value);
  const cb = constantOf(b.value);
  if (ca !== undefined && cb !== undefined) return ca === cb ? 'same' : 'different';
  if (typeof a.value === 'string' && typeof b.value === 'string') {
    try {
      if (treeKey(parseExpr(a.value)) === treeKey(parseExpr(b.value))) return 'same';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

/** The port a send's `via` stands for on the part that owns the send, and the item it carries, as element ids; `null` where not one. */
function sendEnds(model: Model, sd: ElementRecord): { port: ElementRecord; item: ElementId } | null {
  const via = strAttr(sd, 'via');
  if (via === undefined || /[.:]/.test(via)) return null;
  for (let o = model.owner(sd.id); o !== undefined; o = model.owner(o.id)) {
    const hits = effectiveFeatures(model, o.id).filter((f) => f.eClass === 'PortUsage' && f.declaredName === via);
    if (hits.length === 0) continue;
    const port = hits[0];
    if (!hits.every((h) => samePort(model, h, port))) return null;
    const payload = statementSubject(sd) ?? '';
    const feats = directedFeaturesOf(model, port.id);
    const exact = feats.filter((f) => f.name === payload);
    const pick = exact.length > 0 ? exact : feats.filter((f) => declaredDefinitions(model, f.el.id).some((d) => d.declaredName === payload));
    return pick.length === 1 ? { port, item: pick[0].el.id } : null;
  }
  return null;
}

function sameSend(model: Model, a: ElementRecord, b: ElementRecord): Same {
  const ea = sendEnds(model, a);
  const eb = sendEnds(model, b);
  if (ea === null || eb === null) return 'unknown';
  const itemRoot = (id: ElementId): Set<ElementId> => new Set([id, ...generalizationsOf(model, id).map((g) => g.id)]);
  const portsSame = samePort(model, ea.port, eb.port);
  const itemsSame = itemRoot(ea.item).has(eb.item) || itemRoot(eb.item).has(ea.item);
  if (portsSame && itemsSame) return 'same';
  return 'different';
}

function sameItem(model: Model, a: Item, b: Item): Same {
  if ((a.at ?? '') !== (b.at ?? '')) return 'different';
  if (a.text === b.text) return 'same';
  if (a.asg !== undefined && b.asg !== undefined) return sameAssignment(a.asg, b.asg);
  if (a.send !== undefined && b.send !== undefined) return sameSend(model, a.send, b.send);
  if (a.performs !== undefined && b.performs !== undefined) {
    if (a.performs.id === b.performs.id) return 'same';
    return sameSequence(model, a.performs.body, b.performs.body);
  }
  return 'unknown';
}

/** Two action sequences compared position by position: a different length or one position proved different is different. */
function sameSequence(model: Model, a: readonly Item[], b: readonly Item[]): Same {
  if (a.length !== b.length) return 'different';
  let out: Same = 'same';
  for (let i = 0; i < a.length; i++) {
    const r = sameItem(model, a[i], b[i]);
    if (r === 'different') return 'different';
    if (r === 'unknown') out = 'unknown';
  }
  return out;
}

/** Why a walk cannot stand as one side of the comparison, or `null`. */
function unfit(walk: ExploreResult): { reason: string; bound: boolean } | null {
  if (walk.unsupported.length > 0) {
    return { reason: `the walk does not explore it: ${walk.unsupported.map((u) => u.detail).join(' ')}`, bound: false };
  }
  if (walk.boundHit === 'orders') return { reason: `not every order of its regions was followed: ${walk.ordersUnread}`, bound: false };
  if (!walk.exhaustive || walk.openFrontier) {
    return { reason: `its walk did not finish (${walk.boundHit === 'none' ? 'a bound was hit' : `bound hit: ${walk.boundHit}`})`, bound: true };
  }
  // The comparison follows the one opening of a run, and a parallel state alone has more.
  if (walk.openings > 1 || walk.passed !== undefined) return { reason: 'its regions may be performed in several orders, which this comparison does not follow', bound: false };
  if (walk.undeterminedGuards.length > 0) {
    return { reason: `${walk.undeterminedGuards.length} guard(s) its walk could not evaluate left edges undecided`, bound: false };
  }
  if (walk.timedTransitions.size > 0) {
    return { reason: 'it carries a dwell its walk offers as an event without a clock', bound: false };
  }
  if (walk.chaseKeyed || walk.chaseStops > 0 || walk.budgetStops.length > 0) {
    return { reason: 'the interpreter’s chase budget can stop a chase in it, so its runs and the walk’s can part', bound: false };
  }
  if (walk.configRegionLeaves.some((l) => l.length > 1)) {
    return { reason: 'it holds a parallel state, whose regions this comparison does not follow', bound: false };
  }
  return null;
}

/**
 * Compare `machineId` with its nearest general machine. `none` when it has no general; otherwise a row that is one
 * of `pass`, `fail` (with the witness) and `inconclusive` (with the reason).
 */
export function checkConformance(model: Model, machineId: ElementId, opts: ExploreOptions = {}): ConformanceOutcome {
  if (hasOtherNames(model)) return inItsNames(model, checkConformance, machineId, opts);
  const told = conformanceOver(model, machineId, opts);
  if ((told.outcome.kind !== 'pass' && told.outcome.kind !== 'fail') || !told.between) return told.outcome;
  // Whether an event comes between two steps that need none is left open (`./dispatch`, 9): the row stands where it is so both ways.
  const other = conformanceOver(model, machineId, { ...opts, eventsBetween: true }).outcome;
  if (other.kind === told.outcome.kind) return told.outcome;
  const { general, alphabet } = told.outcome;
  if (other.kind === 'inconclusive') return other;
  return { kind: 'inconclusive', general, alphabet, reason: `no conformance claimed: a run of one machine parts from the other ${EVENT_BETWEEN}`, bound: false };
}

/** {@link checkConformance} over the walks `opts` asks for, and whether an event may come between two steps of either that need none. */
function conformanceOver(model: Model, machineId: ElementId, opts: ExploreOptions): { outcome: ConformanceOutcome; between: boolean } {
  const seen = { between: false };
  return { outcome: compareWalks(model, machineId, opts, seen), between: seen.between };
}

function compareWalks(model: Model, machineId: ElementId, opts: ExploreOptions, seen: { between: boolean }): ConformanceOutcome {
  model = pathValuesNested(model);
  const view = machineRegion(model, machineId);
  const general = view.bases[0] ?? (view.refused !== undefined ? model.typesOf(machineId).find((g) => g.eClass === 'StateDefinition' && g.attrs.isLibrary !== true)?.id : undefined);
  if (general === undefined) return { kind: 'none' };
  const stop = (reason: string, bound = false, alphabet: readonly string[] = []): ConformanceOutcome => ({
    kind: 'inconclusive',
    general,
    alphabet,
    reason: `no conformance claimed: ${reason}`,
    bound,
  });
  if (view.refused !== undefined) return stop(view.refused.sentence);
  if (machineRegion(model, general).refused !== undefined) return stop(machineRegion(model, general).refused!.sentence);
  const yw = exploreMachine(model, general, opts);
  const xw = exploreMachine(model, machineId, opts);
  seen.between = yw.between || xw.between;
  const alphabet = yw.bounds.alphabet;
  for (const [who, w] of [
    ['the general machine', yw],
    ['the specialising machine', xw],
  ] as const) {
    const u = unfit(w);
    if (u !== null) return stop(`${who}: ${u.reason}`, u.bound, alphabet);
  }

  type Node = { y: number; xs: readonly number[]; parent: number; event: string };
  const nodes: Node[] = [{ y: 0, xs: [0], parent: -1, event: '-' }];
  const witnessOf = (at: number, extra?: { y: number; event: string }): ConformanceStep[] => {
    const chain: Array<{ y: number; event: string }> = [];
    for (let k = at; k >= 0; k = nodes[k].parent) chain.push({ y: nodes[k].y, event: nodes[k].event });
    chain.reverse();
    if (extra) chain.push(extra);
    return chain.map((c) => ({ event: c.event, stack: yw.configStates[c.y], leaf: yw.configLeaves[c.y] }));
  };
  if (observation(model, yw, 0) !== observation(model, xw, 0)) {
    return { kind: 'fail', general, alphabet, witness: witnessOf(0), yWalk: yw, xWalk: xw };
  }
  // What each performs as it opens.
  const [yOpens, xOpens] = [yw, xw].map((w) => actionItems(model, w, w.openingActs));
  const opens = sameActs(yw.openingActs, xw.openingActs) ? 'same' : yOpens === null || xOpens === null ? 'unknown' : sameSequence(model, xOpens!, yOpens!);
  if (opens === 'unknown') return stop('the two machines open with actions this reading does not compare, so whether they do the same is not decided', false, alphabet);
  if (opens === 'different') {
    const said = (items: readonly Item[]): string => (items.length === 0 ? 'no action' : `\`${textOfItems(items)}\``);
    return { kind: 'fail', general, alphabet, witness: witnessOf(0), yWalk: yw, xWalk: xw, actionReason: `the opening performs ${said(xOpens!)} where the general performs ${said(yOpens!)}` };
  }
  const visited = new Set<string>(['0|0']);
  for (let head = 0; head < nodes.length; head++) {
    if (nodes.length > MAX_CONFORMANCE_PAIRS) return stop(`the comparison visited more than ${MAX_CONFORMANCE_PAIRS} pairs`, true, alphabet);
    const { y, xs } = nodes[head];
    for (let k = 0; k < yw.successors[y].length; k++) {
      const ty = yw.successors[y][k];
      const label = yw.successorLabels[y][k];
      const want = observation(model, yw, ty);
      const next = new Set<number>();
      // Where the general comes to rest (no completion step is due), the specialising machine must too: a completion
      // it adds moves the run on where the general stays, which is a run of the general it cannot follow.
      const yRests = !yw.successorLabels[ty].includes('');
      const due = (x: number): boolean => xw.successorLabels[x].includes('');
      const yActs = actionItems(model, yw, yw.actTable[yw.successorActs[y][k]]);
      let mismatch: string | undefined;
      let opaque = false;
      let undecided = false;
      for (const x of xs) {
        for (let j = 0; j < xw.successors[x].length; j++) {
          if (xw.successorLabels[x][j] !== label) continue;
          const tx = xw.successors[x][j];
          if (observation(model, xw, tx) !== want || (yRests && due(tx))) continue;
          const xSteps = xw.actTable[xw.successorActs[x][j]];
          const xItems = actionItems(model, xw, xSteps);
          if (sameActs(xSteps, yw.actTable[yw.successorActs[y][k]])) next.add(tx);
          else if (xItems === null || yActs === null) opaque = true;
          else {
            const verdict = sameSequence(model, xItems, yActs);
            if (verdict === 'same') next.add(tx);
            else if (verdict === 'unknown') undecided = true;
            else {
              const xActs = textOfItems(xItems);
              const yText = textOfItems(yActs);
              mismatch ??= `the step under \`${label === '' ? 'completion' : label}\` performs ${xActs === '' ? 'no action' : `\`${xActs}\``} where the general performs ${yText === '' ? 'no action' : `\`${yText}\``}`;
            }
          }
        }
      }
      if (next.size === 0 && undecided && !opaque) {
        return stop(`a step under \`${label === '' ? 'completion' : label}\` has actions the two steps spell differently, and this reading does not decide whether they do the same`, false, alphabet);
      }
      if (next.size === 0 && opaque) {
        return stop(`a step under \`${label === '' ? 'completion' : label}\` performs an action whose body this reading cannot put in text (more than assignments), so whether the two steps do the same is not decided`, false, alphabet);
      }
      if (next.size === 0) {
        return { kind: 'fail', general, alphabet, witness: witnessOf(head, { y: ty, event: label }), yWalk: yw, xWalk: xw, ...(mismatch === undefined ? {} : { actionReason: mismatch }) };
      }
      const sorted = [...next].sort((a, b) => a - b);
      const key = `${ty}|${sorted.join(',')}`;
      if (visited.has(key)) continue;
      visited.add(key);
      nodes.push({ y: ty, xs: sorted, parent: head, event: label });
    }
  }
  return { kind: 'pass', general, alphabet, pairs: nodes.length, yConfigs: yw.configs, xConfigs: xw.configs };
}
