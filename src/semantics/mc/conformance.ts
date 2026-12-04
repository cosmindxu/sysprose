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
 * entry/do/exit actions of the states it leaves and enters, compared as canonical text (an assignment by target and
 * value, an action it performs by name and body, a typed effect by name and type). A step of `X` that stands in the
 * same states under the same label but performs other actions is not a step of `Y`: the row fails and says which
 * action each side performs. An action this reading cannot put in canonical text (a body made of more than
 * assignments) makes the row `inconclusive`, never a pass. Actions `X` performs on events `Y` never offers are not
 * compared (the walk is restricted to A). A state's own entry/exit actions are inherited with the state, so they
 * differ between the two machines only where a state is redefined, which the machine view refuses.
 *
 * WHAT STAYS UNSAID. Both walks must be exhaustive and whole: a cut walk, a guard nobody decided, a dwell offered
 * without a clock, a parallel state, a chase the budget stops or a construct the walk does not explore makes the row
 * `inconclusive` with the reason, never a pass. The comparison reads active states, event labels and the actions of
 * each step, not stores or the values an action computes beyond its text: the row's sentence says what it read.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { machineRegion, namedEffectAction, strAttr } from './config';
import { exploreMachine, type ExploreOptions, type ExploreResult } from './explore';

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

/** The text of an action element's body: assignments by name and value, a reference by its target, an effect text; `null` where it holds more. */
function behaviourText(model: Model, el: ElementRecord, depth = 0): string | null {
  const parts: string[] = [];
  const asg = (a: ElementRecord): string => {
    const v = a.attrs.value ?? a.attrs.expression ?? null;
    return `assign ${a.declaredName ?? ''} := ${typeof v === 'string' ? canon(v) : JSON.stringify(v)}`;
  };
  if (el.attrs.stateSubactionRef === true) {
    const subs = model.children(el.id).filter((c) => c.eClass === 'Subsetting').flatMap((c) => c.target ?? []);
    const x = subs.length === 1 ? model.get(subs[0]) : undefined;
    if (x === undefined || depth > 0) return null;
    const body = behaviourText(model, x, depth + 1);
    return body === null ? null : `performs ${model.qualifiedName(x.id) || x.declaredName} {${body}}`;
  }
  const effect = strAttr(el, 'effect');
  if (effect !== undefined) parts.push(`effect ${canon(effect)}`);
  if (el.eClass === 'AssignmentActionUsage') parts.push(asg(el));
  for (const c of model.children(el.id)) {
    if (c.eClass === 'AssignmentActionUsage') parts.push(asg(c));
    else if (c.eClass === 'FeatureTyping') parts.push(`typed ${(c.target ?? []).map((t) => model.qualifiedName(t) || t).join(',')}`);
    else if (c.eClass === 'Subsetting' || c.eClass === 'Redefinition') continue;
    else return null;
  }
  return parts.join('; ');
}

/** The actions one edge of a walk performs as canonical text, or `null` when one of them cannot be put in text. */
function actionsText(model: Model, walk: ExploreResult, acts: number): string | null {
  const a = walk.actTable[acts];
  const out: string[] = [];
  for (const tid of a.fired) {
    const tr = model.get(tid);
    if (tr === undefined) return null;
    const effect = strAttr(tr, 'effect');
    if (effect === undefined) continue;
    const type = strAttr(tr, 'effectType');
    if (type !== undefined) {
      out.push(`effect ${canon(effect)} : ${type}`);
      continue;
    }
    if (tr.attrs.effectRef === true) {
      let x: ElementRecord | undefined;
      try {
        x = namedEffectAction(model, tr, effect);
      } catch {
        return null;
      }
      const body = x === undefined ? null : behaviourText(model, x, 1);
      if (body === null) return null;
      out.push(`effect performs ${effect} {${body}}`);
      continue;
    }
    out.push(`effect ${canon(effect)}`);
  }
  for (const p of a.performed) {
    const el = model.get(p.actionId);
    const body = el === undefined ? null : behaviourText(model, el);
    if (body === null) return null;
    out.push(`${p.phase} of ${nameOf(model, p.stateId)}: ${body}`);
  }
  return out.join(' | ');
}

/** Why a walk cannot stand as one side of the comparison, or `null`. */
function unfit(walk: ExploreResult): { reason: string; bound: boolean } | null {
  if (walk.unsupported.length > 0) {
    return { reason: `the walk does not explore it: ${walk.unsupported.map((u) => u.detail).join(' ')}`, bound: false };
  }
  if (!walk.exhaustive || walk.openFrontier) {
    return { reason: `its walk did not finish (${walk.boundHit === 'none' ? 'a bound was hit' : `bound hit: ${walk.boundHit}`})`, bound: true };
  }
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
      const yActs = actionsText(model, yw, yw.successorActs[y][k]);
      let mismatch: string | undefined;
      let opaque = false;
      for (const x of xs) {
        for (let j = 0; j < xw.successors[x].length; j++) {
          if (xw.successorLabels[x][j] !== label) continue;
          const tx = xw.successors[x][j];
          if (observation(model, xw, tx) !== want || (yRests && due(tx))) continue;
          const xActs = actionsText(model, xw, xw.successorActs[x][j]);
          if (xActs === null || yActs === null) opaque = true;
          else if (xActs === yActs) next.add(tx);
          else mismatch ??= `the step under \`${label === '' ? 'completion' : label}\` performs ${xActs === '' ? 'no action' : `\`${xActs}\``} where the general performs ${yActs === '' ? 'no action' : `\`${yActs}\``}`;
        }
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
