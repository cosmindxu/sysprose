/**
 * Interface protocol compatibility of two connected parts' state machines (opt-in `check-behaviour --interfaces`).
 *
 * de Alfaro & Henzinger, "Interface Automata", ESEC/FSE 2001: two interface automata are COMPATIBLE when some
 * environment can drive their synchronous product so that neither side outputs an action the other cannot take
 * (an unspecified reception, their "illegal" state). SysML v2 Part 1 §7.12 (ports, interfaces, §7.12.1 port
 * conformance) gives the connection and the items its ports carry; §7.18.3 gives `accept X via p` (a trigger) and
 * `send X via p` (an action) for the two alphabets.
 *
 * THE READING. For a binary connection between two ports whose owners each hold exactly ONE flat state machine, the
 * items the connected ports carry are the shared alphabet. A transition triggered by `accept X via p` is an input of
 * that item; a transition whose effect action performs `send X via p` is an output of it. Both sides are composed
 * synchronously on the shared items: an output of one fires together with an input of the other, and every other
 * label (an event trigger no port item carries, an internal completion, an item of another port) interleaves, the
 * environment being taken as helpful (it offers any such event whenever asked). The product is walked exhaustively
 * under a bound. Reported: (a) an UNSPECIFIED RECEPTION: a reachable product state where one side can output item X
 * through the connection and the other has, in its current state, no transition accepting X; (b) a DEADLOCK: a
 * reachable product state, not final in both machines, with no enabled step. Each carries the product steps that
 * reach it. An unspecified reception is marked `forced` when the components alone drive the run into it (no
 * environment choice avoids it, the de Alfaro-Henzinger incompatibility) and otherwise it is reachable only when
 * the environment offers the events listed in the witness.
 *
 * An item that comes where the receiver has a step due that needs no event may be accepted after that step: whether it is missed the
 * text leaves open (`./dispatch`, 9), so a pair that would be incompatible by that alone is `undecided`.
 *
 * WHAT STAYS UNSAID. Nothing is claimed for a pair when either machine has a construct this reading cannot attribute
 * with certainty: a send or accept whose port or item does not resolve to one directed feature of exactly one port,
 * a send inside an entry/do/exit action or an effect it cannot read, a transition that accepts a port item and also
 * sends, more than one send in an effect, a guard, a dwell, a nested or parallel state, an `inout` item, ports that do
 * not conform, more than one machine on a part. A walk cut by the bound is `undecided`, never compatible.
 * Untimed. More than two parts (one system of connections inside an enclosing part) and bounded FIFO queues are read by
 * `checkInterfaceSystem` below (if-multi); assume-guarantee contracts are not read.
 */
import { hasOtherNames } from '../reading-names';
import { pathValuesNested, inItsNames } from '../path-values';
import { statementSubject, type ElementId, type ElementRecord, type Model } from '@core/index';
import { effectiveFeatures, generalizationsOf } from '../inheritance';
import { connectorEndsOf, isConnector } from '../connectors';
import { directedFeaturesOf, declaredDefinitions, portMismatches } from '../port-conformance';
import {
  actionsNamed,
  directStates,
  entryStartUnreadOf,
  guardTextOf,
  initialStateOf,
  isFinalState,
  isHistoryComposite,
  isParallelState,
  machineRegion,
  timeTriggerLabel,
  mayAct,
  rootBehaviours,
} from './config';
import { stateMachinesIn } from './explore';

/** The most product states one pair's walk visits before it answers `undecided`. */
export const MAX_INTERFACE_STATES = 100_000;

type Move =
  | { kind: 'internal' | 'env'; label: string; to: ElementId }
  | { kind: 'out' | 'in'; item: string; label: string; to: ElementId; triggered?: boolean };

interface Side {
  owner: ElementRecord;
  start: ElementId;
  moves: Map<ElementId, Move[]>;
  items: readonly string[];
  /** Names of the synthetic states between the consecutive outputs of one step. */
  names: ReadonlyMap<ElementId, string>;
  /** Those states: a step is running there, so the other side's output waits rather than being unspecified. */
  transient: ReadonlySet<ElementId>;
}

/** One product step of a witness. */
export interface InterfaceStep {
  /** `-` for the opening, `A`/`B` for one side alone, `A!`/`B!` for an output taken together with the other's input. */
  who: '-' | 'A' | 'B' | 'A!' | 'B!';
  label: string;
  a: string;
  b: string;
}

export interface InterfaceFinding {
  kind: 'unspecified-reception' | 'deadlock';
  /** The item sent (unspecified reception only). */
  item?: string;
  /** The side that sent it (unspecified reception only). */
  sender?: 'A' | 'B';
  /** The components alone drive the run into it, whatever the environment does (it offers nothing). */
  forced?: boolean;
  witness: readonly InterfaceStep[];
}

export type InterfacePairOutcome =
  | { kind: 'no-verdict'; connection: ElementId; reason: string }
  | { kind: 'undecided'; connection: ElementId; a: string; b: string; reason: string }
  /**
   * Compatible in the de Alfaro-Henzinger sense: some environment (one that withholds the events in the traces) avoids every
   * unspecified reception. `findings` lists what a helpful environment can still reach (unforced receptions, deadlocks).
   */
  | { kind: 'compatible'; connection: ElementId; a: string; b: string; states: number; items: readonly string[]; findings: readonly InterfaceFinding[] }
  /** Incompatible: an unspecified reception is forced, so no environment avoids it (de Alfaro-Henzinger 2001). */
  | { kind: 'incompatible'; connection: ElementId; a: string; b: string; states: number; findings: readonly InterfaceFinding[] };

const nameOf = (model: Model, id: ElementId): string => model.qualifiedName(id) || model.get(id)?.declaredName || id;

class NoVerdict extends Error {}
function refuse(why: string): never {
  throw new NoVerdict(why);
}

/** The port ids a port usage stands for: itself and every port it redefines or subsets. */
function portChain(model: Model, id: ElementId): Set<ElementId> {
  const out = new Set<ElementId>([id]);
  for (const g of generalizationsOf(model, id)) if (g.eClass === 'PortUsage') out.add(g.id);
  return out;
}

export function samePort(model: Model, a: ElementRecord, b: ElementRecord): boolean {
  return a.id === b.id || portChain(model, a.id).has(b.id) || portChain(model, b.id).has(a.id);
}

/** The single machine root of `owner` (its own or one it inherits), or a reason there is none. */
function machineOf(model: Model, owner: ElementRecord): ElementId {
  const roots = new Set<ElementId>();
  for (const el of [owner, ...generalizationsOf(model, owner.id).filter((g) => g.attrs.isLibrary !== true)]) {
    for (const m of stateMachinesIn(model, el.id)) roots.add(m.id);
  }
  if (roots.size === 0) return refuse(`\`${nameOf(model, owner.id)}\` holds no state machine`);
  if (roots.size > 1) return refuse(`\`${nameOf(model, owner.id)}\` holds more than one state machine`);
  return [...roots][0];
}

/** The port of `owner` a `via` name stands for, among the owner's effective port features. */
function resolvePort(model: Model, owner: ElementRecord, via: string, what: string): ElementRecord {
  if (/[.:]/.test(via)) return refuse(`${what} names its port as \`${via}\`, a path this reading does not resolve`);
  const hits = effectiveFeatures(model, owner.id).filter((f) => f.eClass === 'PortUsage' && f.declaredName === via);
  const distinct: ElementRecord[] = [];
  for (const h of hits) if (!distinct.some((d) => samePort(model, d, h))) distinct.push(h);
  if (distinct.length !== 1) {
    return refuse(`${what} names port \`${via}\`, which is ${distinct.length === 0 ? 'no port' : 'more than one port'} of \`${nameOf(model, owner.id)}\``);
  }
  return distinct[0];
}

/** The one directed feature of `port` a payload name stands for (its name, else its type's name). */
function itemOf(model: Model, port: ElementRecord, payload: string, what: string) {
  const feats = directedFeaturesOf(model, port.id);
  const exact = feats.filter((f) => f.name === payload);
  const pick = exact.length > 0 ? exact : feats.filter((f) => declaredDefinitions(model, f.el.id).some((d) => d.declaredName === payload));
  if (pick.length !== 1) {
    return refuse(`${what} carries \`${payload}\`, which is ${pick.length === 0 ? 'no' : 'more than one'} directed item of port \`${port.declaredName}\``);
  }
  return pick[0];
}

/** Actions that perform their body once, more often or not at all. */
const GOES_ROUND = new Set(['WhileLoopActionUsage', 'ForLoopActionUsage', 'IfActionUsage']);

/** The sends a state's entry or exit behaviour performs (its own body, or the action it names), or a reason they cannot be read. */
function subactionSends(model: Model, sub: ElementRecord, name: string): ElementRecord[] {
  let body: ElementRecord = sub;
  const spec = model.children(sub.id).filter((c) => ['FeatureTyping', 'Subsetting', 'Redefinition', 'Subclassification'].includes(c.eClass));
  if (sub.attrs.stateSubactionRef === true) {
    const t = spec.length === 1 ? (spec[0].target ?? [])[0] : undefined;
    const x = t === undefined ? undefined : model.get(t);
    if (x === undefined) return refuse(`${name} names an action this reading cannot resolve`);
    if (model.relationshipsFrom(x.id).some((r) => ['FeatureTyping', 'Subsetting', 'Redefinition', 'Subclassification'].includes(r.eClass))) {
      return refuse(`${name} names an action defined elsewhere, whose sends this reading does not follow`);
    }
    if (GOES_ROUND.has(x.eClass)) return refuse(`${name} names ${x.declaredName ?? 'an action'}, a loop or an \`if\`, and this reading does not say how often it sends`);
    body = x;
  } else if (spec.length > 0 || sub.attrs.performsUnread !== undefined) {
    return refuse(`${name} is typed by an action this reading does not open`);
  }
  const out: ElementRecord[] = [];
  for (const d of model.descendants(body.id)) {
    if (d.eClass === 'SendActionUsage' && d.ownerId !== body.id) return refuse(`${name} sends inside an \`if\` or a loop, and this reading does not say when`);
    if (d.eClass === 'SendActionUsage') out.push(d);
    else if (['AcceptActionUsage', 'PerformActionUsage', 'ActionUsage'].includes(d.eClass)) return refuse(`${name} holds a further action this reading does not follow`);
  }
  return out;
}

/** A connected port of the part a side reads, and the prefix its items' keys carry ('' for a lone pair: the key is the item's name). */
interface Mine {
  port: ElementRecord;
  prefix: string;
}

function readSide(model: Model, owner: ElementRecord, mine: readonly Mine[]): Side {
  /** The key of item `name` of resolved port `p` when `p` is one of the connected ports, else undefined. */
  const keyOf = (p: ElementRecord, name: string): string | undefined => {
    const m = mine.find((x) => samePort(model, p, x.port));
    return m === undefined ? undefined : m.prefix === '' ? name : `${m.prefix}|${name}`;
  };
  const portName = (key: string): string => {
    const i = key.indexOf('|');
    const m = i < 0 ? mine[0] : mine.find((x) => x.prefix === key.slice(0, i));
    return m?.port.declaredName ?? '';
  };
  const machine = machineOf(model, owner);
  const label = `\`${nameOf(model, machine)}\``;
  const view = machineRegion(model, machine);
  if (view.refused !== undefined) return refuse(`${label}: ${view.refused.sentence}`);
  if (isParallelState(model, machine)) return refuse(`${label} is a parallel state`);
  const loadRefused = [model.get(machine)!, ...model.descendants(machine)].find((d) => typeof d.attrs.stateFormRefused === 'string');
  if (loadRefused !== undefined) return refuse(`${label} contains a load-refused state step (${String(loadRefused.attrs.stateFormRefused)}), so its protocol is incomplete`);
  // `machineRegion` deliberately excludes behavior held by the root's state
  // actions. Refuse any send in those actions explicitly rather than allowing
  // a compatible verdict that silently omits its alphabet.
  for (const d of model.descendants(machine)) {
    if (d.eClass !== 'SendActionUsage' || d.attrs.effectSend === true) continue; // an effect's is read with its transition
    let cur = d.ownerId ?? null;
    let belongsToStateAction = false;
    while (cur !== null && cur !== machine) {
      const owner = model.get(cur);
      if (owner?.attrs.stateSubaction !== undefined) {
        if (owner.ownerId === machine) return refuse(`${label} has a send in a root entry/do/exit action, which this reading does not attribute`);
        belongsToStateAction = true;
        break;
      }
      cur = owner?.ownerId ?? null;
    }
    if (!belongsToStateAction) return refuse(`${label} has a send outside a state's entry/exit action, which this reading does not attribute`);
  }
  // Those it only names, or has from its general, are not written in it.
  for (const ph of ['entry', 'do', 'exit'] as const) {
    for (const sub of rootBehaviours(model, machine, ph)) {
      if (mayAct(model, sub) && subactionSends(model, sub, `the root ${ph} action of ${label}`).length > 0) return refuse(`${label} has a send in a root entry/do/exit action, which this reading does not attribute`);
    }
  }
  const states = directStates(model, machine);
  for (const d of view.descendants) {
    if (d.id !== machine && d.eClass === 'AcceptActionUsage') return refuse(`${label} has an accept action this reading does not read`);
  }
  // The state tree: composite (nested) states are flattened to their leaves, as the walk's configurations are (§7.18.2).
  const kids = new Map<ElementId, ElementRecord[]>();
  const parent = new Map<ElementId, ElementId | null>();
  const stateIds = new Set<ElementId>();
  const grow = (list: readonly ElementRecord[], par: ElementId | null): void => {
    for (const st of list) {
      if (stateIds.has(st.id)) return refuse(`${label} reaches state \`${st.declaredName ?? `«${st.eClass}»`}\` twice`);
      stateIds.add(st.id);
      parent.set(st.id, par);
      if (isParallelState(model, st.id) || isHistoryComposite(model, st.id)) return refuse(`${label} has a parallel or history state`);
      const sub = view.directStates(st.id).filter((c) => c.eClass === 'StateUsage');
      kids.set(st.id, sub);
      grow(sub, st.id);
    }
  };
  grow(states, null);
  if (entryStartUnreadOf(model, view, states)) return refuse(`${label} opens in a state its entry action does not name plainly`);
  const start0 = initialStateOf(model, view, states);
  if (start0 === null) return refuse(`${label} has no opening state`);
  const kidsOf = (id: ElementId): ElementRecord[] => kids.get(id) ?? [];
  const nm = (id: ElementId): string => model.get(id)?.declaredName ?? id;
  /** The chain a state is entered through down to a leaf, the state first. */
  const descend = (id: ElementId): ElementId[] => {
    const chain = [id];
    for (let c = id; kidsOf(c).length > 0; ) {
      const r = machineRegion(model, c);
      if (entryStartUnreadOf(model, r, kidsOf(c))) return refuse(`${label}: composite state \`${nm(c)}\` opens in a state its entry action does not name plainly`);
      const i = initialStateOf(model, r, kidsOf(c));
      if (i === null) return refuse(`${label}: composite state \`${nm(c)}\` has no opening state`);
      chain.push(i);
      c = i;
    }
    return chain;
  };
  const pathTo = (id: ElementId): ElementId[] => {
    const out: ElementId[] = [];
    for (let c: ElementId | null | undefined = id; c != null; c = parent.get(c)) out.push(c);
    return out.reverse();
  };
  const leavesUnder = (id: ElementId): ElementId[] => (kidsOf(id).length === 0 ? [id] : kidsOf(id).flatMap((k) => leavesUnder(k.id)));

  // Sends of every state's entry, do and exit behaviour; each send of the machine must be accounted for here.
  const seen = new Set<ElementId>();
  const mineOf = (sd: ElementRecord, name: string): string | undefined => {
    seen.add(sd.id);
    const sv = typeof sd.attrs.via === 'string' && sd.attrs.via !== '' ? sd.attrs.via : undefined;
    if (sv === undefined) return refuse(`${name} sends \`${statementSubject(sd)}\` without a port`);
    const p = resolvePort(model, owner, sv, name);
    const f = itemOf(model, p, statementSubject(sd) ?? '', name);
    if (f.direction === 'inout') return refuse(`${name}: item \`${f.name}\` is inout`);
    if (f.direction !== 'out') return refuse(`${name} sends \`${statementSubject(sd)}\` via \`${sv}\`, where it is an in item`);
    return keyOf(p, f.name);
  };
  const phase = new Map<string, string[]>();
  for (const id of stateIds) {
    for (const ph of ['entry', 'do', 'exit'] as const) {
      const items: string[] = [];
      for (const sub of model.children(id).filter((c) => c.attrs.stateSubaction === ph)) {
        const name = `${ph} action of state \`${nm(id)}\` in ${label}`;
        for (const sd of subactionSends(model, sub, name)) {
          if (ph === 'do') return refuse(`${label} has a send in the do action of \`${nm(id)}\`, which may run any number of times`);
          const it = mineOf(sd, name);
          if (it !== undefined) items.push(it);
        }
      }
      phase.set(`${ph}|${id}`, items);
    }
  }
  for (const d of view.descendants) {
    // A send that is a transition's effect is read with its transition, below.
    if (d.eClass === 'SendActionUsage' && d.attrs.effectSend !== true && !seen.has(d.id)) return refuse(`${label} has a send outside a state's entry/exit action, which this reading does not attribute`);
  }
  const startChain = descend(start0);
  if (startChain.some((id) => (phase.get(`entry|${id}`) ?? []).length > 0)) return refuse(`${label} sends from an entry action while opening, which this reading does not order`);
  const start = startChain[startChain.length - 1];

  const moves = new Map<ElementId, Move[]>();
  const names = new Map<ElementId, string>();
  const transient = new Set<ElementId>();
  for (const id of stateIds) if (kidsOf(id).length === 0) moves.set(id, []);
  const levelOf = new Map<string, number>(); // leaf|key -> depth of the source that offered it
  for (const tr of view.transitions.filter((t) => t.eClass === 'TransitionUsage')) {
    const name = `transition \`${tr.declaredName ?? `«${tr.eClass}»`}\` of ${label}`;
    const from = tr.source?.[0];
    const to = tr.target?.[0];
    if (from === undefined || to === undefined || !stateIds.has(from) || !stateIds.has(to)) return refuse(`${name} does not join two states`);
    if (guardTextOf(tr) !== undefined) return refuse(`${name} has a guard, which this untimed, store-free reading does not decide`);
    if (timeTriggerLabel(tr) !== undefined) return refuse(`${name} is a dwell; this reading is untimed`);
    const trigger = typeof tr.attrs.trigger === 'string' && tr.attrs.trigger !== '' ? tr.attrs.trigger : undefined;
    const via = typeof tr.attrs.via === 'string' && tr.attrs.via !== '' ? tr.attrs.via : undefined;
    const effectSends = sendsOf(model, tr, name);
    let inItem: string | undefined;
    let inLabel = trigger ?? '';
    if (trigger !== undefined) {
      if (via !== undefined) {
        const p = resolvePort(model, owner, via, name);
        const f = itemOf(model, p, trigger, name);
        if (f.direction === 'inout') return refuse(`${name}: item \`${f.name}\` is inout`);
        if (f.direction !== 'in') return refuse(`${name} accepts \`${trigger}\` via \`${via}\`, where it is an out item`);
        inItem = keyOf(p, f.name);
        inLabel = `${trigger} via ${via}`;
      } else {
        const carried = effectiveFeatures(model, owner.id)
          .filter((p) => p.eClass === 'PortUsage')
          .some((p) => directedFeaturesOf(model, p.id).some((f) => f.name === trigger || declaredDefinitions(model, f.el.id).some((d) => d.declaredName === trigger)));
        if (carried) return refuse(`${name} accepts \`${trigger}\`, an item a port carries, without saying which port`);
      }
    }
    if (trigger === undefined && kidsOf(from).length > 0) return refuse(`${name} is a completion transition of a composite state, which this reading does not decide`);
    const effItems: string[] = [];
    for (const sd of effectSends) {
      const it = mineOf(sd, name);
      if (it !== undefined) effItems.push(it);
    }
    const pathS = pathTo(from);
    const pathT = pathTo(to);
    let k = 0;
    while (k < pathS.length - 1 && k < pathT.length - 1 && pathS[k] === pathT[k]) k++;
    const enters = [...pathT.slice(k), ...descend(to).slice(1)];
    const target = enters[enters.length - 1];
    const key = `${trigger ?? ''}@${via ?? ''}`;
    for (const leaf of leavesUnder(from)) {
      const prior = levelOf.get(`${leaf}|${key}`);
      if (prior !== undefined && prior !== pathS.length) return refuse(`${name} and a transition of an enclosing or enclosed state answer the same trigger, so which one fires is a priority this reading does not apply`);
      levelOf.set(`${leaf}|${key}`, pathS.length);
      const exits = pathTo(leaf).slice(k).reverse();
      const seq = [...exits.flatMap((x) => phase.get(`exit|${x}`) ?? []), ...effItems, ...enters.flatMap((x) => phase.get(`entry|${x}`) ?? [])];
      if (seq.length === 0) {
        if (inItem !== undefined) moves.get(leaf)!.push({ kind: 'in', item: inItem, label: `accept ${inLabel}`, to: target });
        else moves.get(leaf)!.push({ kind: trigger === undefined ? 'internal' : 'env', label: trigger === undefined ? 'completion' : inLabel, to: target });
        continue;
      }
      const mids = seq.slice(1).map((_, i) => `${tr.id}@${leaf}#${i}`);
      for (const m of mids) (transient.add(m), moves.set(m, []), names.set(m, `in ${tr.declaredName ?? 'transition'}`));
      let source = leaf;
      if (inItem !== undefined) {
        const m0 = `${tr.id}@${leaf}#in`;
        transient.add(m0);
        moves.set(m0, []);
        names.set(m0, `in ${tr.declaredName ?? 'transition'}`);
        moves.get(leaf)!.push({ kind: 'in', item: inItem, label: `accept ${inLabel}`, to: m0 });
        source = m0;
      }
      for (let i = 0; i < seq.length; i++) {
        const dest = i === seq.length - 1 ? target : mids[i];
        const lab = `${inItem === undefined && i === 0 && trigger !== undefined ? `${inLabel} / ` : ''}send ${seq[i].slice(seq[i].indexOf('|') + 1)} via ${portName(seq[i])}`;
        moves.get(source)!.push({ kind: 'out', item: seq[i], label: lab, to: dest, triggered: inItem === undefined && i === 0 && trigger !== undefined });
        source = dest;
      }
    }
  }
  const items = mine.flatMap((x) => directedFeaturesOf(model, x.port.id).map((f) => {
    if (f.direction === 'inout') return refuse(`port \`${x.port.declaredName}\` carries inout item \`${f.name}\``);
    return f.name;
  }));
  return { owner, start, moves, items, names, transient };
}

/** The sends of the action a transition's effect performs; refuses an effect whose sends it cannot read. */
function sendsOf(model: Model, tr: ElementRecord, name: string): ElementRecord[] {
  // `do send new T() via p`: the send is the transition's own.
  const own = model.children(tr.id).filter((c) => c.attrs.effectSend === true);
  if (own.length > 0) return own;
  const effect = typeof tr.attrs.effect === 'string' ? tr.attrs.effect.trim() : undefined;
  if (effect === undefined) return [];
  if (typeof tr.attrs.effectType === 'string') {
    const defs = actionsNamed(model, tr, tr.attrs.effectType);
    if (defs.length !== 1 || model.descendants(defs[0].id).length > 0) return refuse(`${name} has an effect typed by an action this reading does not open`);
    return [];
  }
  if (tr.attrs.effectRef !== true) return [];
  const hits = actionsNamed(model, tr, effect);
  if (hits.length !== 1) return refuse(`${name} performs \`${effect}\`, which is ${hits.length === 0 ? 'no action' : 'more than one action'} this reading can resolve`);
  const x = hits[0];
  if (model.relationshipsFrom(x.id).some((r) => ['FeatureTyping', 'Subsetting', 'Redefinition', 'Subclassification'].includes(r.eClass))) {
    return refuse(`${name} performs \`${effect}\`, an action defined elsewhere, whose sends this reading does not follow`);
  }
  const out: ElementRecord[] = [];
  for (const d of model.descendants(x.id)) {
    if (d.eClass === 'SendActionUsage' && (d.ownerId !== x.id || GOES_ROUND.has(x.eClass))) return refuse(`${name} performs \`${effect}\`, which sends inside an \`if\` or a loop, and this reading does not say when`);
    if (d.eClass === 'SendActionUsage') out.push(d);
    else if (['AcceptActionUsage', 'PerformActionUsage', 'ActionUsage'].includes(d.eClass)) {
      return refuse(`${name} performs \`${effect}\`, which holds a further action this reading does not follow`);
    }
  }
  return out;
}

interface Node {
  a: ElementId;
  b: ElementId;
  parent: number;
  step: InterfaceStep;
  /** Steps the components take on their own (internal, output): no environment choice stops them. */
  uncontrolled: number[];
}

/** Is a step that needs no event due where `side` stands in `at`? An item that comes there may be taken after it: the text leaves that open (`./dispatch`, 9). */
const goesOn = (side: Side, at: ElementId): boolean => side.moves.get(at)!.some((m) => m.kind === 'internal');
const MISSED_IN_PASSING =
  'an item is missed only if it comes between two steps of its receiver that need no event: a run takes those steps first, and the standard does not say that it must (KerML 9.2.11.1)';

/** Check one connection, or say why it is not judged. */
export function checkInterfacePair(model: Model, connectionId: ElementId, opts: { maxStates?: number; relayEnds?: ReadonlyMap<ElementId, readonly ElementId[]> } = {}): InterfacePairOutcome {
  const max = opts.maxStates ?? MAX_INTERFACE_STATES;
  const ends = opts.relayEnds?.get(connectionId) ?? connectorEndsOf(model, connectionId);
  const stop = (reason: string): InterfacePairOutcome => ({ kind: 'no-verdict', connection: connectionId, reason });
  if (ends.length !== 2) return stop(`the connection has ${ends.length} ends; only a binary connection is read`);
  const pa = model.get(ends[0]);
  const pb = model.get(ends[1]);
  if (pa?.eClass !== 'PortUsage' || pb?.eClass !== 'PortUsage') return stop('its ends are not both ports');
  if (pa.ownerId === pb.ownerId) return stop('both ports belong to one part');
  const mm = portMismatches(model, pa.id, pb.id);
  if (mm === undefined) return stop('the ports carry no directed item');
  if (mm.length > 0) return stop('the ports do not conform (§7.12.1), so which item meets which is not read');
  let A: Side;
  let B: Side;
  try {
    const oa = pa.ownerId === null ? undefined : model.get(pa.ownerId);
    const ob = pb.ownerId === null ? undefined : model.get(pb.ownerId);
    if (oa === undefined || ob === undefined) return refuse('a connected port has no owner');
    A = readSide(model, oa, [{ port: pa, prefix: '' }]);
    B = readSide(model, ob, [{ port: pb, prefix: '' }]);
  } catch (e) {
    if (e instanceof NoVerdict) return stop(e.message);
    throw e;
  }
  const an = nameOf(model, A.owner.id);
  const bn = nameOf(model, B.owner.id);
  const sn = (id: ElementId): string => model.get(id)?.declaredName ?? A.names.get(id) ?? B.names.get(id) ?? id;

  const nodes: Node[] = [{ a: A.start, b: B.start, parent: -1, step: { who: '-', label: 'open', a: sn(A.start), b: sn(B.start) }, uncontrolled: [] }];
  const index = new Map<string, number>([[`${A.start}|${B.start}`, 0]]);
  const add = (a: ElementId, b: ElementId, parent: number, who: InterfaceStep['who'], label: string): number => {
    const k = `${a}|${b}`;
    const hit = index.get(k);
    if (hit !== undefined) return hit;
    nodes.push({ a, b, parent, step: { who, label, a: sn(a), b: sn(b) }, uncontrolled: [] });
    index.set(k, nodes.length - 1);
    return nodes.length - 1;
  };
  type Bad = { item: string; sender: 'A' | 'B'; label: string; target: ElementId; triggered: boolean; passing: boolean };
  const illegal = new Map<number, Bad[]>();
  const noStep: number[] = [];
  for (let head = 0; head < nodes.length; head++) {
    if (nodes.length > max) return { kind: 'undecided', connection: connectionId, a: an, b: bn, reason: `the product walk passed ${max} states` };
    const n = nodes[head];
    let enabled = 0;
    const bad: Bad[] = [];
    const side = (me: Side, other: Side, mine: ElementId, theirs: ElementId, who: 'A' | 'B'): void => {
      const pair = (x: ElementId, y: ElementId): [ElementId, ElementId] => (who === 'A' ? [x, y] : [y, x]);
      const peer = who === 'A' ? 'B' : 'A';
      for (const m of me.moves.get(mine)!) {
        if (m.kind === 'in') continue; // an input fires only together with the other's output
        if (m.kind === 'out') {
          const takers = other.moves.get(theirs)!.filter((o) => o.kind === 'in' && o.item === m.item);
          if (takers.length === 0) {
            if (other.transient.has(theirs)) continue; // the other side is mid-step; the output waits for it
            bad.push({ item: m.item, sender: who, label: `${who}: ${m.label}; ${peer}: no transition accepting ${m.item}`, target: m.to, triggered: m.triggered === true, passing: goesOn(other, theirs) });
            continue;
          }
          for (const t of takers) {
            const [na, nb] = pair(m.to, t.to);
            const k = add(na, nb, head, who === 'A' ? 'A!' : 'B!', `${who}: ${m.label}; ${peer}: ${t.label}`);
            // An output an event triggers (`accept go do ask`) is the environment's to withhold, taken or not.
            if (m.triggered !== true) n.uncontrolled.push(k);
            enabled++;
          }
          continue;
        }
        const [na, nb] = pair(m.to, theirs);
        const k = add(na, nb, head, who, `${who}: ${m.label}`);
        if (m.kind === 'internal') n.uncontrolled.push(k);
        enabled++;
      }
    };
    side(A, B, n.a, n.b, 'A');
    side(B, A, n.b, n.a, 'B');
    if (bad.length > 0) illegal.set(head, bad);
    if (enabled === 0 && bad.length === 0 && !((A.transient.has(n.a) ? false : isFinalState(model, n.a)) && (B.transient.has(n.b) ? false : isFinalState(model, n.b)))) noStep.push(head);
  }

  const witness = (at: number): InterfaceStep[] => {
    const chain: InterfaceStep[] = [];
    for (let k = at; k >= 0; k = nodes[k].parent) chain.push(nodes[k].step);
    return chain.reverse();
  };
  // forced: reached from the opening through steps the components take on their own (output and internal), with
  // the environment offering nothing, so no environment choice avoids it (de Alfaro-Henzinger incompatibility).
  const forcedSet = new Set<number>([0]);
  for (const q = [0]; q.length > 0; ) for (const k of nodes[q.shift()!].uncontrolled) if (!forcedSet.has(k)) (forcedSet.add(k), q.push(k));
  const findings: InterfaceFinding[] = [];
  for (const [i, list] of illegal) {
    for (const b of list) findings.push({
        kind: 'unspecified-reception',
        item: b.item,
        sender: b.sender,
        forced: forcedSet.has(i) && !b.triggered && !b.passing,
        witness: [...witness(i), { who: b.sender, label: b.label, a: nodes[i].step.a, b: nodes[i].step.b }],
      });
  }
  for (const i of noStep) findings.push({ kind: 'deadlock', forced: forcedSet.has(i), witness: witness(i) });
  // Coordinator fence (wave 14): only a FORCED unspecified reception makes the pair incompatible (de Alfaro-Henzinger: two
  // interfaces are compatible when some environment avoids every illegal state; the environment controls its own events, so an
  // illegal state reached only through them is avoided by withholding them). A deadlock is reported, never a verdict.
  if (!findings.some((f) => f.kind === 'unspecified-reception' && f.forced === true)) {
    const open = [...illegal].some(([i, list]) => forcedSet.has(i) && list.some((b) => b.passing && !b.triggered));
    if (open) return { kind: 'undecided', connection: connectionId, a: an, b: bn, reason: MISSED_IN_PASSING };
    return { kind: 'compatible', connection: connectionId, a: an, b: bn, states: nodes.length, items: [...new Set([...A.items, ...B.items])], findings };
  }
  return { kind: 'incompatible', connection: connectionId, a: an, b: bn, states: nodes.length, findings };
}

/** One step of a system witness: `who` is the part acting (`sender -> receiver` for a joint output and input), `states` each part's state after it. */
export interface SystemStep {
  who: string;
  label: string;
  states: readonly string[];
}

export interface SystemFinding {
  kind: 'unspecified-reception' | 'deadlock' | 'queue-overflow';
  /** The connection the item travels (receptions and overflows). */
  connection?: ElementId;
  item?: string;
  sender?: string;
  receiver?: string;
  forced?: boolean;
  witness: readonly SystemStep[];
}

/**
 * The outcome for a SYSTEM: several parts joined by port-to-port connections inside one enclosing part (P1), each part
 * contributing one machine, each connection's items synchronised between its two ends only; with `queue` set, delivery is
 * asynchronous over FIFO queues of that bound (P2).
 */
export type InterfaceSystemOutcome =
  | { kind: 'no-verdict'; system: ElementId; connections: readonly ElementId[]; reason: string }
  | { kind: 'undecided'; system: ElementId; connections: readonly ElementId[]; parts: readonly string[]; reason: string }
  | { kind: 'compatible' | 'incompatible'; system: ElementId; connections: readonly ElementId[]; parts: readonly string[]; states: number; items: readonly string[]; queue?: number; findings: readonly SystemFinding[] };

interface SysNode {
  s: ElementId[];
  q: string[][];
  parent: number;
  step: SystemStep;
  unc: number[];
}

/**
 * Check a set of port-to-port connections owned by one enclosing part as ONE system (P1), synchronously or, with
 * `opts.queue = n`, over bounded FIFO queues (P2).
 *
 * Asynchronous reading (P2). A send enqueues the item on the receiving port's queue (one queue per receiving port, each of
 * capacity n); a receiver step accepting an item takes it from the queue head only. A send into a full queue is a finding
 * `queue-overflow` ("queue overflow at bound n"): an effect of the bound, never a verdict, and that send is not taken. An
 * UNSPECIFIED RECEPTION is a head item the receiver can never accept without consuming: from its current state, over the
 * receiver's own steps that do not read this queue (its internal, environment and output steps, and its reads of other
 * queues), no state with a transition accepting that item is reachable, so the FIFO head blocks the port for good. This is
 * the unspecified reception of communicating finite-state machines (Brand & Zafiropulo, "On Communicating Finite-State
 * Machines", JACM 30(2), 1983), taken with the same forcedness fence as the synchronous reading: only a FORCED one (reached
 * by the components' own steps) makes the system incompatible. Ambiguous routing (one port the end of two connections) gives no
 * verdict, since which connection carries an item is then not determined (§7.12).
 */
export function checkInterfaceSystem(model: Model, systemId: ElementId, connIds: readonly ElementId[], opts: { maxStates?: number; queue?: number; relayEnds?: ReadonlyMap<ElementId, readonly ElementId[]> } = {}): InterfaceSystemOutcome {
  const max = opts.maxStates ?? MAX_INTERFACE_STATES;
  const queueN = opts.queue;
  const stop = (reason: string): InterfaceSystemOutcome => ({ kind: 'no-verdict', system: systemId, connections: connIds, reason });
  const cn = (c: ElementId): string => nameOf(model, c);
  const ports: { port: ElementRecord; peer: ElementRecord; ci: number }[] = [];
  for (let ci = 0; ci < connIds.length; ci++) {
    const ends = opts.relayEnds?.get(connIds[ci]) ?? connectorEndsOf(model, connIds[ci]);
    if (ends.length !== 2) return stop(`connection \`${cn(connIds[ci])}\` has ${ends.length} ends; only binary connections are read`);
    const pa = model.get(ends[0]);
    const pb = model.get(ends[1]);
    if (pa?.eClass !== 'PortUsage' || pb?.eClass !== 'PortUsage') return stop(`the ends of \`${cn(connIds[ci])}\` are not both ports`);
    if (pa.ownerId === pb.ownerId) return stop(`both ports of \`${cn(connIds[ci])}\` belong to one part`);
    const mm = portMismatches(model, pa.id, pb.id);
    if (mm === undefined) return stop(`the ports of \`${cn(connIds[ci])}\` carry no directed item`);
    if (mm.length > 0) return stop(`the ports of \`${cn(connIds[ci])}\` do not conform (§7.12.1), so which item meets which is not read`);
    ports.push({ port: pa, peer: pb, ci }, { port: pb, peer: pa, ci });
  }
  for (let i = 0; i < ports.length; i++) {
    for (let j = i + 1; j < ports.length; j++) {
      if (ports[i].ci !== ports[j].ci && samePort(model, ports[i].port, ports[j].port)) {
        return stop(`port \`${ports[i].port.declaredName}\` is an end of both \`${cn(connIds[ports[i].ci])}\` and \`${cn(connIds[ports[j].ci])}\`, so which connection carries its items is ambiguous`);
      }
    }
  }
  // One side per owning part, in order of first appearance.
  const owners: ElementId[] = [];
  const mines: Mine[][] = [];
  const sideOf = (pr: { port: ElementRecord }): number => owners.indexOf(pr.port.ownerId as ElementId);
  for (const pr of ports) {
    const o = pr.port.ownerId;
    if (o === null) return stop('a connected port has no owner');
    let k = owners.indexOf(o);
    if (k < 0) (owners.push(o), mines.push([]), (k = owners.length - 1));
    mines[k].push({ port: pr.port, prefix: `#${pr.ci}` });
  }
  const sides: Side[] = [];
  try {
    for (let k = 0; k < owners.length; k++) sides.push(readSide(model, model.get(owners[k])!, mines[k]));
  } catch (e) {
    if (e instanceof NoVerdict) return stop(e.message);
    throw e;
  }
  const names = sides.map((sd) => nameOf(model, sd.owner.id));
  // route: connection prefix -> its two side indexes
  const route = new Map<string, [number, number]>();
  for (let ci = 0; ci < connIds.length; ci++) {
    const pr = ports.filter((x) => x.ci === ci);
    route.set(`#${ci}`, [sideOf(pr[0]), sideOf(pr[1])]);
  }
  const prefixOf = (key: string): string => key.slice(0, key.indexOf('|'));
  const itemName = (key: string): string => key.slice(key.indexOf('|') + 1);
  const connOf = (key: string): ElementId => connIds[Number(prefixOf(key).slice(1))];
  const receiverOf = (key: string, from: number): number => {
    const r = route.get(prefixOf(key))!;
    return r[0] === from ? r[1] : r[0];
  };
  const qid = (key: string, recv: number): string => `${prefixOf(key)}>${recv}`;
  const qids: string[] = [];
  for (const [pf, [x, y]] of route) qids.push(`${pf}>${x}`, `${pf}>${y}`);
  const sn = (k: number, id: ElementId): string => model.get(id)?.declaredName ?? sides[k].names.get(id) ?? id;
  const stateNames = (s: readonly ElementId[]): string[] => s.map((id, k) => sn(k, id));
  const keyOfNode = (s: readonly ElementId[], q: readonly string[][]): string => `${s.join('|')}#${q.map((x) => x.join(',')).join(';')}`;

  const open: SysNode = { s: sides.map((x) => x.start), q: qids.map(() => []), parent: -1, step: { who: '-', label: 'open', states: [] }, unc: [] };
  open.step.states = stateNames(open.s);
  const nodes: SysNode[] = [open];
  const index = new Map<string, number>([[keyOfNode(open.s, open.q), 0]]);
  const add = (s: ElementId[], q: string[][], parent: number, who: string, label: string): number => {
    const k = keyOfNode(s, q);
    const hit = index.get(k);
    if (hit !== undefined) return hit;
    nodes.push({ s, q, parent, step: { who, label, states: stateNames(s) }, unc: [] });
    index.set(k, nodes.length - 1);
    return nodes.length - 1;
  };
  const withState = (s: readonly ElementId[], k: number, to: ElementId): ElementId[] => s.map((x, i) => (i === k ? to : x));
  // Can side k, from state `from`, reach (without reading the queue of prefix `pf`) a state with a transition accepting `key`?
  const eventual = new Map<string, boolean>();
  const canAccept = (k: number, from: ElementId, key: string): boolean => {
    const ck = `${k}|${from}|${key}`;
    const hit = eventual.get(ck);
    if (hit !== undefined) return hit;
    const pf = prefixOf(key);
    const seen = new Set<ElementId>([from]);
    let ok = false;
    for (const q = [from]; q.length > 0 && !ok; ) {
      const cur = q.shift()!;
      for (const m of sides[k].moves.get(cur)!) {
        if (m.kind === 'in') {
          if (m.item === key) ok = true;
          else if (prefixOf(m.item) !== pf && !seen.has(m.to)) (seen.add(m.to), q.push(m.to));
        } else if (!seen.has(m.to)) (seen.add(m.to), q.push(m.to));
      }
    }
    eventual.set(ck, ok);
    return ok;
  };
  type Bad = { key: string; sender: number; receiver: number; label: string; triggered: boolean; passing?: boolean };
  const illegal = new Map<number, Bad[]>();
  const overflow = new Map<number, Bad[]>();
  const noStep: number[] = [];
  for (let head = 0; head < nodes.length; head++) {
    if (nodes.length > max) return { kind: 'undecided', system: systemId, connections: connIds, parts: names, reason: `the product walk passed ${max} states` };
    const n = nodes[head];
    let enabled = 0;
    let blocked = false;
    const bad: Bad[] = [];
    const over: Bad[] = [];
    for (let i = 0; i < sides.length; i++) {
      for (const m of sides[i].moves.get(n.s[i])!) {
        if (m.kind === 'in') {
          if (queueN === undefined) continue;
          const qi = qids.indexOf(qid(m.item, i));
          if (n.q[qi][0] !== m.item) continue;
          const q = n.q.map((x, z) => (z === qi ? x.slice(1) : x));
          n.unc.push(add(withState(n.s, i, m.to), q, head, names[i], `${names[i]}: ${m.label}`));
          enabled++;
          continue;
        }
        if (m.kind === 'internal' || m.kind === 'env') {
          const k = add(withState(n.s, i, m.to), n.q, head, names[i], `${names[i]}: ${m.label}`);
          if (m.kind === 'internal') n.unc.push(k);
          enabled++;
          continue;
        }
        const mo = m as Extract<Move, { item: string }>;
        const j = receiverOf(mo.item, i);
        const trig = mo.triggered === true;
        const label = `${names[i]}: ${mo.label}`;
        if (queueN !== undefined) {
          const qi = qids.indexOf(qid(mo.item, j));
          if (n.q[qi].length >= queueN) {
            blocked = true;
            over.push({ key: mo.item, sender: i, receiver: j, label: `${label}; ${names[j]}'s queue on ${cn(connOf(mo.item))} is full`, triggered: trig });
            continue;
          }
          const q = n.q.map((x, z) => (z === qi ? [...x, mo.item] : x));
          const k = add(withState(n.s, i, mo.to), q, head, names[i], label);
          if (!trig) n.unc.push(k);
          enabled++;
          continue;
        }
        const takers = sides[j].moves.get(n.s[j])!.filter((o) => o.kind === 'in' && o.item === mo.item);
        if (takers.length === 0) {
          if (sides[j].transient.has(n.s[j])) continue; // the receiver is mid-step; the output waits for it
          bad.push({ key: mo.item, sender: i, receiver: j, label: `${label}; ${names[j]}: no transition accepting ${itemName(mo.item)}`, triggered: trig, passing: goesOn(sides[j], n.s[j]) });
          continue;
        }
        for (const t of takers) {
          const k = add(withState(withState(n.s, i, mo.to), j, t.to), n.q, head, `${names[i]} -> ${names[j]}`, `${label}; ${names[j]}: ${t.label}`);
          if (!trig) n.unc.push(k);
          enabled++;
        }
      }
    }
    if (queueN !== undefined) {
      for (let qi = 0; qi < qids.length; qi++) {
        const h = n.q[qi][0];
        if (h === undefined) continue;
        const recv = Number(qids[qi].slice(qids[qi].indexOf('>') + 1));
        if (!canAccept(recv, n.s[recv], h)) {
          const snd = receiverOf(h, recv);
          bad.push({ key: h, sender: snd, receiver: recv, label: `${names[recv]}: the head ${itemName(h)} of its queue can never be accepted`, triggered: false });
        }
      }
    }
    if (bad.length > 0) illegal.set(head, bad);
    if (over.length > 0) overflow.set(head, over);
    const allFinal = sides.every((sd, k) => (sd.transient.has(n.s[k]) ? false : isFinalState(model, n.s[k])));
    if (enabled === 0 && bad.length === 0 && !blocked && !(allFinal && n.q.every((x) => x.length === 0))) noStep.push(head);
  }
  const witness = (at: number): SystemStep[] => {
    const chain: SystemStep[] = [];
    for (let k = at; k >= 0; k = nodes[k].parent) chain.push(nodes[k].step);
    return chain.reverse();
  };
  const forcedSet = new Set<number>([0]);
  for (const q = [0]; q.length > 0; ) for (const k of nodes[q.shift()!].unc) if (!forcedSet.has(k)) (forcedSet.add(k), q.push(k));
  const findings: SystemFinding[] = [];
  for (const [i, list] of illegal) {
    for (const b of list) {
      findings.push({
        kind: 'unspecified-reception', connection: connOf(b.key), item: itemName(b.key), sender: names[b.sender], receiver: names[b.receiver],
        forced: forcedSet.has(i) && !b.triggered && b.passing !== true, witness: [...witness(i), { who: names[b.sender], label: b.label, states: nodes[i].step.states }],
      });
    }
  }
  for (const [i, list] of overflow) {
    for (const b of list) {
      findings.push({
        kind: 'queue-overflow', connection: connOf(b.key), item: itemName(b.key), sender: names[b.sender], receiver: names[b.receiver],
        forced: forcedSet.has(i) && !b.triggered, witness: [...witness(i), { who: names[b.sender], label: b.label, states: nodes[i].step.states }],
      });
    }
  }
  for (const i of noStep) findings.push({ kind: 'deadlock', forced: forcedSet.has(i), witness: witness(i) });
  const items = [...new Set(sides.flatMap((sd) => sd.items))];
  const kind = findings.some((f) => f.kind === 'unspecified-reception' && f.forced === true) ? 'incompatible' : 'compatible';
  const missed = [...illegal].some(([i, list]) => forcedSet.has(i) && list.some((b) => b.passing === true && !b.triggered));
  if (kind === 'compatible' && missed) return { kind: 'undecided', system: systemId, connections: connIds, parts: names, reason: MISSED_IN_PASSING };
  return { kind, system: systemId, connections: connIds, parts: names, states: nodes.length, items, ...(queueN !== undefined ? { queue: queueN } : {}), findings };
}

export interface InterfacesReport {
  /** Connections judged on their own: two parts, synchronous. */
  pairs: readonly InterfacePairOutcome[];
  /** Systems of several connected parts, or any connection when a queue bound is given. */
  systems: readonly InterfaceSystemOutcome[];
  /** Relays through an enclosing part's delegating port: the relay port, and its reason when it is not followed. */
  relays: readonly { port: ElementId; connections: readonly ElementId[]; reason?: string }[];
  /** A connection that stands for a followed relay (a.o to sys.p, sys.p to b.i read as a.o to b.i) -> its relay port. */
  relayVia: ReadonlyMap<ElementId, ElementId>;
}

const underOwner = (model: Model, id: ElementId, anc: ElementId): boolean => {
  const seen = new Set<ElementId>();
  let cur = model.get(id)?.ownerId ?? null;
  while (cur !== null && !seen.has(cur)) {
    if (cur === anc) return true;
    seen.add(cur);
    cur = model.get(cur)?.ownerId ?? null;
  }
  return false;
};

/**
 * Delegation through an enclosing part's port (SysML v2 §7.12.2 connections, §7.13 binding; relays as in
 * connection-compatibility's chain reading). A port `p` of a part `sys` that a connector OWNED BY `sys` joins to a port of a
 * part inside `sys` is a relay port. Exactly two connections (or bindings) on `p` with distinct non-relay far ends are read as
 * one connection between the far ends, also through a chain of relay ports each with exactly one connection on each side (the hops' own port conformance is `connection-compatibility`'s); any other shape
 * (fan-out or fan-in, a dangling hop, a cycle, both far ends on one part) is not followed and is reported
 * with its reason, never silently skipped.
 */
function resolveRelays(model: Model, conns: readonly ElementId[]): { ends: Map<ElementId, ElementId[]>; hidden: Set<ElementId>; via: Map<ElementId, ElementId>; relays: InterfacesReport['relays'] } {
  const endsOf = new Map<ElementId, ElementId[]>();
  for (const c of conns) endsOf.set(c, connectorEndsOf(model, c));
  const relayPorts = new Set<ElementId>();
  for (const c of conns) {
    const ends = endsOf.get(c)!;
    if (ends.length !== 2) continue;
    const own = model.get(c)?.ownerId;
    for (let i = 0; i < 2; i++) {
      const me = model.get(ends[i]);
      const other = ends[1 - i];
      if (own != null && me?.ownerId === own && underOwner(model, other, own)) relayPorts.add(me.id);
    }
  }
  const ends = new Map<ElementId, ElementId[]>();
  const hidden = new Set<ElementId>();
  const via = new Map<ElementId, ElementId>();
  const relays: { port: ElementId; connections: readonly ElementId[]; reason?: string }[] = [];
  const depth = (id: ElementId): number => {
    let n = 0;
    for (let cur = model.get(id)?.ownerId ?? null; cur !== null && n < 1000; cur = model.get(cur)?.ownerId ?? null) n++;
    return n;
  };
  const hopsOf = (rp: ElementId): ElementId[] => conns.filter((c) => endsOf.get(c)!.includes(rp));
  for (const rp of relayPorts) hopsOf(rp).forEach((h) => hidden.add(h));
  const done = new Set<ElementId>();
  for (const rp of relayPorts) {
    if (done.has(rp)) continue;
    const hops = hopsOf(rp);
    const fail = (reason: string, port: ElementId = rp, cs: readonly ElementId[] = hops): void => void relays.push({ port, connections: cs, reason });
    if (hops.length !== 2) {
      done.add(rp);
      fail(`${hops.length === 1 ? 'only one connection' : `${hops.length} connections`} on the delegating port, so which item reaches which part is not determined (a relay needs exactly one connection on each side)`);
      continue;
    }
    // Walk both ways from rp along relay ports with exactly one connection on each side (cycle-guarded) to the two far ends.
    const chain: ElementId[] = [rp];
    const chainHops = new Set<ElementId>(hops);
    let reason: string | undefined;
    const far: ElementId[] = [];
    for (const h0 of hops) {
      let hop = h0;
      let cur = rp;
      for (;;) {
        const f = endsOf.get(hop)!.find((e) => e !== cur);
        if (f === undefined || model.get(f)?.eClass !== 'PortUsage') {
          reason = 'a hop does not end at a port';
          break;
        }
        if (!relayPorts.has(f)) {
          far.push(f);
          break;
        }
        if (chain.includes(f)) {
          reason = 'the delegating ports form a cycle';
          break;
        }
        const next = hopsOf(f);
        if (next.length !== 2) {
          reason = `the relay passes through a delegating port with ${next.length} connection(s) (a relay needs exactly one connection on each side)`;
          break;
        }
        chain.push(f);
        next.forEach((n) => chainHops.add(n));
        hop = next.find((n) => n !== hop)!;
        cur = f;
      }
      if (reason !== undefined) break;
    }
    chain.forEach((c) => done.add(c));
    if (reason !== undefined) {
      fail(reason, rp, [...chainHops]);
      continue;
    }
    const [f1, f2] = far;
    if (f1 === f2 || model.get(f1)?.ownerId === model.get(f2)?.ownerId) {
      fail('both far ends belong to one part', rp, [...chainHops]);
      continue;
    }
    const all = [...chainHops];
    const rep = all.reduce((best, c) => (depth(c) < depth(best) ? c : best), all[0]);
    ends.set(rep, [f1, f2]);
    hidden.delete(rep);
    via.set(rep, rp);
    relays.push({ port: rp, connections: all });
  }
  return { ends, hidden, via, relays };
}

/** Does the connection join a port of a part that holds machine `machineId`? */
function touches(model: Model, connectionId: ElementId, machineId: ElementId, relayEnds?: ReadonlyMap<ElementId, readonly ElementId[]>): boolean {
  for (const e of relayEnds?.get(connectionId) ?? connectorEndsOf(model, connectionId)) {
    const owner = model.get(e)?.ownerId;
    const o = owner == null ? undefined : model.get(owner);
    if (o === undefined) continue;
    try {
      if (machineOf(model, o) === machineId) return true;
    } catch (err) {
      if (!(err instanceof NoVerdict)) throw err;
    }
  }
  return false;
}

/**
 * Every connection whose ends are ports, each judged or given its reason. Connections of one enclosing part that share a part
 * are composed as one system (P1); a lone connection is judged as a pair, unless `queue` is given (P2: every group is a system).
 * With `machineId`, only the groups with a connection touching it.
 */
export function interfacesReport(model: Model, opts: { maxStates?: number; machineId?: ElementId; queue?: number } = {}): InterfacesReport {
  if (hasOtherNames(model)) return inItsNames(model, interfacesReport, opts);
  model = pathValuesNested(model);
  const pairs: InterfacePairOutcome[] = [];
  const systems: InterfaceSystemOutcome[] = [];
  const byOwner = new Map<ElementId | null, ElementId[]>();
  const all: ElementId[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || !isConnector(el)) continue;
    const ends = connectorEndsOf(model, el.id);
    if (ends.length < 2 || !ends.every((e) => model.get(e)?.eClass === 'PortUsage')) continue;
    all.push(el.id);
  }
  // A port shared by connections at different containment levels cannot be
  // composed by the owner-local grouping below. Keep every affected connection
  // as an explicit refusal instead of independently calling each pair
  // compatible.
  const crossOwnerShared = new Map<ElementId, { port: ElementRecord; reason: string }[]>();
  const seenPorts: { port: ElementRecord; connection: ElementId; owner: ElementId | null }[] = [];
  for (const connection of all) {
    const owner = model.get(connection)?.ownerId ?? null;
    for (const portId of connectorEndsOf(model, connection)) {
      const port = model.get(portId);
      if (port === undefined) continue;
      for (const hit of seenPorts) {
        if (!samePort(model, hit.port, port)) continue;
        if (hit.connection === connection || hit.owner === owner) continue;
        const reason = `port \`${nameOf(model, port.id)}\` is shared by connections owned at different levels (\`${nameOf(model, hit.connection)}\` and \`${nameOf(model, connection)}\`); their common protocol is not composed`;
        for (const [id, sharedPort] of [[hit.connection, hit.port], [connection, port]] as const) {
          const conflicts = crossOwnerShared.get(id) ?? [];
          if (!conflicts.some((x) => samePort(model, x.port, sharedPort))) conflicts.push({ port: sharedPort, reason });
          crossOwnerShared.set(id, conflicts);
        }
      }
      seenPorts.push({ port, connection, owner });
    }
  }
  const rl = resolveRelays(model, all);
  const relayOpts = { ...opts, relayEnds: rl.ends };
  const activeCrossOwner = new Map<ElementId, string>();
  for (const [id, conflicts] of crossOwnerShared) {
    const conflict = conflicts.find((x) => !rl.relays.some((r) => {
      const relayPort = model.get(r.port);
      return relayPort !== undefined && samePort(model, relayPort, x.port);
    }));
    if (conflict) activeCrossOwner.set(id, conflict.reason);
  }
  for (const id of all) {
    if (rl.hidden.has(id) || activeCrossOwner.has(id)) continue;
    const el = model.get(id)!;
    const list = byOwner.get(el.ownerId) ?? [];
    list.push(el.id);
    byOwner.set(el.ownerId, list);
  }
  for (const [connection, reason] of activeCrossOwner) {
    if (opts.machineId !== undefined && !touches(model, connection, opts.machineId, rl.ends)) continue;
    pairs.push({ kind: 'no-verdict', connection, reason });
  }
  for (const [owner, conns] of byOwner) {
    // connected components over the parts the connections join
    const comp: ElementId[][] = [];
    const partsOf = (c: ElementId): ElementId[] => (rl.ends.get(c) ?? connectorEndsOf(model, c)).map((e) => model.get(e)?.ownerId).filter((x): x is ElementId => x != null);
    const sets: { parts: Set<ElementId>; conns: ElementId[] }[] = [];
    for (const c of conns) {
      const ps = partsOf(c);
      const hit = sets.filter((s) => ps.some((p) => s.parts.has(p)));
      const merged = { parts: new Set<ElementId>(ps), conns: [c] };
      for (const h of hit) {
        h.parts.forEach((p) => merged.parts.add(p));
        merged.conns.unshift(...h.conns);
        sets.splice(sets.indexOf(h), 1);
      }
      sets.push(merged);
    }
    for (const s of sets) comp.push(s.conns.sort((a, b) => conns.indexOf(a) - conns.indexOf(b)));
    for (const group of comp) {
      if (opts.machineId !== undefined && !group.some((c) => touches(model, c, opts.machineId!, rl.ends))) continue;
      if (group.length === 1 && opts.queue === undefined) pairs.push(checkInterfacePair(model, group[0], relayOpts));
      else systems.push(checkInterfaceSystem(model, owner ?? group[0], group, relayOpts));
    }
  }
  const relays = rl.relays.filter((r) => opts.machineId === undefined || r.connections.some((c) => touches(model, c, opts.machineId!, rl.ends)));
  return { pairs, systems, relays, relayVia: rl.via };
}

/** Plain-text lines of the report. */
export function interfacesLines(model: Model, r: InterfacesReport): string[] {
  const out: string[] = [];
  const viaTag = (c: ElementId): string => (r.relayVia.has(c) ? ` (relay through \`${nameOf(model, r.relayVia.get(c)!)}\`)` : '');
  for (const rl of r.relays) {
    if (rl.reason !== undefined) out.push(`relay \`${nameOf(model, rl.port)}\` (${rl.connections.map((x) => nameOf(model, x)).join(', ')}): no verdict, ${rl.reason}`);
  }
  for (const p of r.pairs) {
    const c = nameOf(model, p.connection) + viaTag(p.connection);
    if (p.kind === 'no-verdict') out.push(`${c}: no verdict, ${p.reason}`);
    else if (p.kind === 'undecided') out.push(`${c}: undecided for ${p.a} and ${p.b}, ${p.reason}`);
    else {
      if (p.kind === 'compatible') {
        out.push(
          `${c}: ${p.a} and ${p.b} are compatible over {${p.items.join(', ')}} (${p.states} product state(s): an environment exists that avoids every unspecified reception; ` +
            'synchronous rendezvous on the shared items, other labels from the environment, untimed)' +
            (p.findings.length > 0 ? `; ${p.findings.length} finding(s) a helpful environment can still reach:` : ', nothing reachable to report'),
        );
      } else {
        out.push(`${c}: ${p.a} and ${p.b} are NOT compatible: an unspecified reception is forced, no environment avoids it (${p.findings.length} finding(s) over ${p.states} product state(s))`);
      }
      for (const f of p.findings) {
        out.push(
          f.kind === 'unspecified-reception'
            ? `  unspecified reception: ${f.sender} can send ${f.item} where the other side has no transition accepting it${f.forced ? ' (forced: no environment choice avoids it)' : ' (reachable only when the environment offers the events in the trace)'}`
            : `  deadlock: no step is enabled and the machines are not both final${f.forced ? ' (reached with the environment offering nothing)' : ' (reachable when the environment offers the events in the trace)'}`,
        );
        for (const s of f.witness) out.push(`    ${s.who} ${s.label} -> (${s.a}, ${s.b})`);
      }
    }
  }
  for (const p of r.systems) {
    const c = nameOf(model, p.system);
    const conns = p.connections.map((x) => nameOf(model, x) + viaTag(x)).join(', ');
    if (p.kind === 'no-verdict') {
      out.push(`system \`${c}\` (${conns}): no verdict, ${p.reason}`);
      continue;
    }
    if (p.kind === 'undecided') {
      out.push(`system \`${c}\` (${conns}): undecided for ${p.parts.join(', ')}, ${p.reason}`);
      continue;
    }
    const overflows = p.findings.filter((f) => f.kind === 'queue-overflow').length;
    // Coordinator fence: a full queue blocks its sender, so the runs past an overflow are those of the bounded system only.
    const mode =
      p.queue === undefined
        ? 'synchronous rendezvous'
        : `asynchronous FIFO queues of bound ${p.queue}` +
          (overflows > 0 ? `; a full queue blocks its sender (${overflows} overflow(s)), so this holds at bound ${p.queue} only and a larger bound may differ` : '');
    if (p.kind === 'compatible') {
      out.push(
        `system \`${c}\` (${conns}): ${p.parts.join(', ')} are compatible over {${p.items.join(', ')}} (${p.states} product state(s): an environment exists that avoids every unspecified reception; ${mode}, untimed)` +
          (p.findings.length > 0 ? `; ${p.findings.length} finding(s) a helpful environment can still reach:` : ', nothing reachable to report'),
      );
    } else {
      out.push(`system \`${c}\` (${conns}): ${p.parts.join(', ')} are NOT compatible: an unspecified reception is forced, no environment avoids it (${p.findings.length} finding(s) over ${p.states} product state(s); ${mode})`);
    }
    for (const f of p.findings) {
      const on = f.connection === undefined ? '' : ` on \`${nameOf(model, f.connection)}\``;
      if (f.kind === 'unspecified-reception') {
        out.push(`  unspecified reception${on}: ${f.sender} can send ${f.item} where ${f.receiver} ${p.queue === undefined ? 'has no transition accepting it' : 'can never accept the head of its queue'}${f.forced ? ' (forced: no environment choice avoids it)' : ' (reachable only when the environment offers the events in the trace)'}`);
      } else if (f.kind === 'queue-overflow') {
        out.push(`  queue overflow at bound ${p.queue}${on}: ${f.sender} sends ${f.item} into the full queue of ${f.receiver} (a bound effect, not an incompatibility)`);
      } else {
        out.push(`  deadlock: no step is enabled and the machines are not all final${f.forced ? ' (reached with the environment offering nothing)' : ' (reachable when the environment offers the events in the trace)'}`);
      }
      for (const s of f.witness) out.push(`    ${s.who} ${s.label} -> (${s.states.join(', ')})`);
    }
  }
  if (out.length === 0) out.push('no port-to-port connection');
  return out;
}
