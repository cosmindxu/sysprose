/**
 * Port conformance, connection-end conformance and flow ends — the readings the
 * interface rules (`rules-connection.ts`) and the interface reports share.
 *
 * NORMATIVE BASIS.
 *  - SysML v2 §7.12.1: "A feature of a port may be directed … Two features match
 *    if they have conforming definitions and either both have no direction or
 *    they have conjugate directions. The conjugate of direction in is out and
 *    vice versa, while direction inout is its own conjugate. A transfer can occur
 *    from the out features of one port usage to the matching in features of
 *    connected port usages. … Two ports are said to conform if each feature of
 *    one port has a matching feature on the other port."
 *  - §7.12.3: a conjugated port definition has the same features "except that any
 *    directed features have conjugated directions".
 *  - §7.12.2: "A port usage must only be defined by port definitions."
 *  - KerML §7.4.6.1: each connector end redefines the end of the association that
 *    types the connector, and the links are "restricted to those that link things
 *    classified by the types of its association ends". KerML classifiers are not
 *    disjoint unless declared so, so an end whose related feature does not
 *    conform is not a contradiction: the connection can only link something that
 *    is both. The rules built on this module are therefore WARNINGS, worded as
 *    non-conformance, never as emptiness.
 *  - §7.16.1/§8.2.2.13: a streaming flow takes its payload from an output feature
 *    of the source and delivers it to an input feature of the target.
 *
 * DIRECTION. The model stores `attrs.direction` as written, and an implicit
 * per-usage copy of a port's feature keeps its prototype's direction unflipped
 * (`b.meshIn.update` reads `out` though `meshIn : ~MeshPort`). Every reading of
 * a direction here goes through {@link effectiveDirection}, which applies the
 * conjugation of each port the feature is reached through.
 *
 * ABSTENTION. A feature with no definition, a port whose definition cannot be
 * read, or a payload name that does not resolve gives no finding: these readings
 * only ever add a warning where the model states enough to show the mismatch.
 */

import type { ElementId, ElementRecord, Model } from '@core/index';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, redefinedBy, redefinedClosure, variantGeneral } from './inheritance';
import { resolveName } from './resolve-names';
import { connectorEndsOf } from './connectors';

export type Direction = 'in' | 'out' | 'inout';

const DIRECTIONS = new Set<string>(['in', 'out', 'inout']);

export function conjugateDirection(d: Direction): Direction {
  return d === 'in' ? 'out' : d === 'out' ? 'in' : 'inout';
}

function asDirection(v: unknown): Direction | undefined {
  return typeof v === 'string' && DIRECTIONS.has(v) ? (v as Direction) : undefined;
}

function isDefinition(el: ElementRecord): boolean {
  return el.eClass.endsWith('Definition') || el.eClass === 'Classifier' || el.eClass === 'DataType';
}

/** The direction a feature declares, on itself or on the first feature it redefines or subsets that declares one. */
export function declaredDirection(model: Model, id: ElementId): Direction | undefined {
  return directionDeclaration(model, id)?.direction;
}

/** The declared direction with the feature that writes it. */
function directionDeclaration(model: Model, id: ElementId): { direction: Direction; at: ElementRecord } | undefined {
  const el = model.get(id);
  if (!el) return undefined;
  // An implicit per-usage copy carries its prototype's direction verbatim; the
  // prototype is the authority (the copy's flag is not flipped by conjugation).
  const own = asDirection(el.attrs.direction);
  if (own !== undefined && el.attrs.implicit !== true) return { direction: own, at: el };
  for (const g of generalizationsOf(model, id)) {
    if (isDefinition(g) || g.attrs.implicit === true) continue;
    const d = asDirection(g.attrs.direction);
    if (d !== undefined) return { direction: d, at: g };
  }
  return own === undefined ? undefined : { direction: own, at: el };
}

const TYPING_KINDS = new Set(['FeatureTyping', 'ConjugatedPortTyping']);

/** Whether the relationship `r` types `el` by the conjugate of its target. `el`'s own `~` is of all its types, but where they differ. */
export function typingConjugated(el: ElementRecord, r: ElementRecord): boolean {
  return typeof r.attrs.conjugated === 'boolean' ? r.attrs.conjugated : el.attrs.conjugated === true;
}

/**
 * How `id` has each of its types: as it is written (`false`), as its conjugate (`true`), or both ways. THE reading of `~`; every
 * other one here asks it. A `~` is of one typing and not of the port (§7.12.3: `port p : ~P;` is `port p : P::'~P';`), so
 * what a port redefines or subsets passes its types on as they are: `port :>> p : ~D;` over `port p : ~D;` is typed by ~D
 * twice, which is ~D. It reverses all the conjugated definition has, what that inherits included (KerML §7.3.2.4), and a second
 * `~` on one way reverses it back (KerML Type::directionOfExcluding).
 */
export function conjugationsOf(model: Model, id: ElementId): ReadonlyMap<ElementId, ReadonlySet<boolean>> {
  let memo = conjugationMemos.get(model);
  if (memo === undefined || memo.rev !== model.rev) conjugationMemos.set(model, (memo = { rev: model.rev, byPort: new Map() }));
  const hit = memo.byPort.get(id);
  if (hit !== undefined) return hit;
  const ways = new Map<ElementId, Set<boolean>>([[id, new Set([false])]]);
  const queue: [ElementId, boolean][] = [[id, false]];
  for (let i = 0; i < queue.length; i++) {
    const [cur, turned] = queue[i]!;
    const el = model.get(cur);
    if (el === undefined) continue;
    const rels = model.relationshipsFrom(cur);
    const typings = rels.filter((r) => TYPING_KINDS.has(r.eClass));
    const bare = el.attrs.conjugated === true && typings.length === 0 && el.attrs.typeRef === undefined;
    const next: [ElementId, boolean][] = typings.flatMap((r) => (r.target ?? []).map((t): [ElementId, boolean] => [t, typingConjugated(el, r)]));
    const typed = new Set(next.map(([t]) => t));
    for (const g of [...model.typesOf(cur), ...variantGeneral(model, cur)]) if (!typed.has(g.id)) next.push([g.id, bare]);
    for (const [t, flips] of next) {
      const way = turned !== flips;
      const seen = ways.get(t);
      if (seen?.has(way)) continue;
      if (seen) seen.add(way);
      else ways.set(t, new Set([way]));
      queue.push([t, way]);
    }
  }
  memo.byPort.set(id, ways);
  return ways;
}
const conjugationMemos = new WeakMap<Model, { rev: number; byPort: Map<ElementId, ReadonlyMap<ElementId, ReadonlySet<boolean>>> }>();

/** Whether `id` has the definition `defId` conjugated: `'both'` where one of its types says so and another does not. */
export function conjugationOf(model: Model, id: ElementId, defId: ElementId): boolean | 'both' {
  const ways = conjugationsOf(model, id).get(defId);
  if (ways === undefined) return false;
  return ways.size === 2 ? 'both' : ways.has(true);
}

/** Whether a port is written with the `~` of the definition it is known by ({@link declaredDefinitions}); not where it has it both ways. */
export function portConjugated(model: Model, id: ElementId): boolean {
  const def = declaredDefinitions(model, id)[0];
  if (def !== undefined) return conjugationOf(model, id, def.id) === true;
  return [model.get(id), ...generalizationsOf(model, id)].find((g) => g !== undefined && !isDefinition(g) && g.attrs.conjugated === true) !== undefined;
}

/** Whether two ports have a definition the same way round, or one of them both ways ({@link conjugationOf}). */
function sameWay(a: boolean | 'both', b: boolean | 'both'): boolean {
  return a === 'both' || b === 'both' || a === b;
}

/** Whether two ports are conjugated alike, each with respect to the definition it is known by. */
export function conjugatedAlike(model: Model, a: ElementId, b: ElementId): boolean {
  const way = (id: ElementId): boolean | 'both' => {
    const def = declaredDefinitions(model, id)[0];
    return def === undefined ? portConjugated(model, id) : conjugationOf(model, id, def.id);
  };
  return sameWay(way(a), way(b));
}

/**
 * The direction of the feature `id` relative to the port `portId`. A `~` reverses what the port INHERITS through it, and leaves
 * what is written beside it: `port p : ~P { out ref :>> x; }` has an `out x` (KerML Type::directionOfExcluding, "if
 * feature.owningType = self then feature.direction"). `along` is the conjugation of the ports the path came through.
 * `contradicts`: the port has the feature both ways (`port p : D, ~D;`), and no direction is chosen.
 */
function directionFrom(model: Model, portId: ElementId, id: ElementId, along = false): { direction: Direction; contradicts?: true } | undefined {
  const d = directionDeclaration(model, id);
  if (d === undefined) return undefined;
  const ways = conjugationsOf(model, portId);
  const reversed = ways.get(d.at.ownerId ?? '') ?? ways.get(model.get(id)?.ownerId ?? '') ?? new Set([portConjugated(model, portId)]);
  if (reversed.size === 2 && d.direction !== 'inout') return { direction: 'inout', contradicts: true };
  return { direction: along !== reversed.has(true) ? conjugateDirection(d.direction) : d.direction };
}

/** A directed feature of a port nested in one that has the type it comes from both ways: `inner.x` of `port p : D, ~D`. */
function nestedConflict(model: Model, portId: ElementId): { el: ElementRecord; name: string; nested: ElementRecord } | undefined {
  for (const n of effectiveFeatures(model, portId)) {
    if (!isNestedPort(model, n) || !turnedBothWays(model, portId, n)) continue;
    const inner = hasDirectedFeatureDeep(model, n.id) ? firstDirected(model, n.id) : undefined;
    if (inner !== undefined) return { el: inner.el, name: `${effectiveNameOf(model, n) ?? '?'}.${inner.name}`, nested: n };
  }
  return undefined;
}

/** Whether the port has the definition its nested port `n` is written in both as it is and conjugated. */
function turnedBothWays(model: Model, portId: ElementId, n: ElementRecord): boolean {
  return [n, ...redefinedClosure(model, n)].some((g) => conjugationsOf(model, portId).get(g.ownerId ?? '')?.size === 2);
}

function firstDirected(model: Model, portId: ElementId, depth = 0): { el: ElementRecord; name: string } | undefined {
  const f = directedFeaturesOf(model, portId).find((x) => x.direction !== 'inout');
  if (f !== undefined || depth >= MAX_NEST) return f;
  for (const n of effectiveFeatures(model, portId).filter((x) => isNestedPort(model, x))) {
    const deeper = firstDirected(model, n.id, depth + 1);
    if (deeper !== undefined) return { el: deeper.el, name: `${effectiveNameOf(model, n) ?? '?'}.${deeper.name}` };
  }
  return undefined;
}

const eitherWay = (f: DirectedFeature): DirectedFeature => (f.direction === 'inout' ? f : { ...f, direction: 'inout', contradicts: true });

/** The first directed feature a port has both ways, with the two types that give it so: `port :>> p : D;` over `port p : ~D;`. */
export function conjugationConflict(model: Model, portId: ElementId): { feature: string; types: [string, string] } | undefined {
  const direct = directedFeaturesOf(model, portId).find((x) => x.contradicts === true);
  const f = direct ?? nestedConflict(model, portId);
  if (f === undefined) return undefined;
  const homes = 'nested' in f ? [f.nested, ...redefinedClosure(model, f.nested)].map((g) => g.ownerId) : [directionDeclaration(model, f.el.id)?.at.ownerId, f.el.ownerId];
  const said: [string, string] = ['', ''];
  for (const g of [model.get(portId), ...generalizationsOf(model, portId)]) {
    if (g === undefined || isDefinition(g)) continue;
    for (const r of model.relationshipsFrom(g.id)) {
      if (!TYPING_KINDS.has(r.eClass)) continue;
      const own = typingConjugated(g, r);
      for (const t of r.target ?? []) {
        for (const h of homes) for (const w of (h ? conjugationsOf(model, t).get(h) : undefined) ?? []) said[w !== own ? 1 : 0] ||= `${own ? '~' : ''}${model.get(t)?.declaredName ?? '?'}`;
      }
    }
  }
  return { feature: f.name, types: said };
}

/** A port, or an end standing for one (`end a : ~P;` maps to a reference usage that keeps the `~`). */
function isPortLike(model: Model, el: ElementRecord): boolean {
  if (el.eClass === 'PortUsage') return true;
  // The copy an interface has of its definition's end stands for that end.
  return el.eClass === 'ReferenceUsage' && (el.attrs.isEnd === true || (el.attrs.implicit === true && redefinedBy(model, el).some((g) => g.attrs.isEnd === true)));
}

/**
 * The direction of `id` as seen through the port that owns it: its declared direction, conjugated when that port is
 * conjugated (§7.12.3: "any directed features have conjugated directions"). Only the owning port counts: a port
 * nested in a conjugated port is an undirected feature, so it keeps its own type and its features keep their
 * directions (§8.4.8.1: the conjugated port definition reverses "in and out directions", nothing else). An end
 * written without `port` (`end a : ~P;`) is the owning port too.
 */
export function effectiveDirection(model: Model, id: ElementId): Direction | undefined {
  const ownerId = model.get(id)?.ownerId ?? null;
  const owner = ownerId === null ? undefined : model.get(ownerId);
  if (owner === undefined || !isPortLike(model, owner)) return declaredDirection(model, id);
  const d = directionFrom(model, owner.id, id);
  return d?.contradicts ? undefined : d?.direction;
}

/** The definitions a feature is typed by directly (own typings, else its prototype's), without library supertypes. */
export function declaredDefinitions(model: Model, id: ElementId): ElementRecord[] {
  const typed = (fid: ElementId): ElementRecord[] => {
    const out: ElementRecord[] = [];
    for (const r of model.relationshipsFrom(fid)) {
      if (r.eClass !== 'FeatureTyping' && r.eClass !== 'ConjugatedPortTyping') continue;
      for (const t of r.target ?? []) {
        const d = model.get(t);
        if (d && isDefinition(d)) out.push(d);
      }
    }
    return out;
  };
  const own = typed(id);
  if (own.length > 0) return own;
  for (const g of generalizationsOf(model, id)) {
    if (isDefinition(g)) continue;
    const t = typed(g.id);
    if (t.length > 0) return t;
  }
  return [];
}

/** `a` is `b` or specialises it. */
function specialises(model: Model, a: ElementRecord, b: ElementRecord): boolean {
  return a.id === b.id || generalizationsOf(model, a.id).some((g) => g.id === b.id);
}

/**
 * Whether two features' definitions conform: some definition of one is, or
 * specialises, some definition of the other. An untyped side conforms (no basis
 * for a finding).
 */
export function definitionsConform(model: Model, a: ElementId, b: ElementId): boolean {
  const da = declaredDefinitions(model, a);
  const db = declaredDefinitions(model, b);
  if (da.length === 0 || db.length === 0) return true;
  return da.some((x) => db.some((y) => specialises(model, x, y) || specialises(model, y, x)));
}

export interface DirectedFeature {
  el: ElementRecord;
  name: string;
  /** `inout` where `contradicts`. */
  direction: Direction;
  /** The port's types give the feature opposite directions ({@link conjugationConflict}): it is known to go neither way. */
  contradicts?: true;
}

/**
 * The directed features of a port usage as seen from outside it: its effective
 * features (own and inherited from its definitions, redefinitions resolved) that
 * carry a direction, with the port's conjugation applied. Nested ports are not
 * descended into (their own conformance is a separate pair).
 */
/** Whether the port, or a port nested in it (to a bounded depth), has a directed feature. */
export function hasDirectedFeatureDeep(model: Model, portId: ElementId, depth = 0): boolean {
  if (directedFeaturesOf(model, portId).length > 0) return true;
  if (depth >= 8) return false;
  return effectiveFeatures(model, portId).some((f) => f.eClass === 'PortUsage' && f.attrs.isLibrary !== true && hasDirectedFeatureDeep(model, f.id, depth + 1));
}

export function directedFeaturesOf(model: Model, portId: ElementId): DirectedFeature[] {
  const out: DirectedFeature[] = [];
  for (const f of effectiveFeatures(model, portId)) {
    if (f.attrs.isLibrary === true || f.attrs.isEnd === true) continue;
    // A nested port is its own pair; a keyword-less `out x : T;` is a ReferenceUsage, a directed feature of this port.
    if (isNestedPort(model, f)) continue;
    const d = directionFrom(model, portId, f.id);
    if (d === undefined) continue;
    out.push({ el: f, name: f.declaredName ?? effectiveNameOf(model, f) ?? `«${f.eClass}»`, ...d });
  }
  return out;
}

/** A directed feature of a port or of a port in it, by its path from the port: `i.x`. */
export interface PortItem {
  el: ElementRecord;
  name: string;
  /** Absent where it is not known which way it goes, for the reason `open`. */
  direction?: Direction;
  /**
   * `contradicts`: the types of a port on the way give it both ways ({@link conjugationConflict}). `readings`: the `~` of a port
   * around the one that has it turns it by one reading of §7.12.1 and not by the other ({@link effectiveDirection}, {@link portMismatches}).
   */
  open?: 'contradicts' | 'readings';
}

/**
 * All a port carries: its own directed features and those of the ports in it, which are features of it (§7.12.1), each with the
 * direction it has seen from outside the port. The two readings of a `~` around a port in a port are both worked out, and a
 * direction is given where they agree.
 */
export function portItemsOf(model: Model, portId: ElementId): PortItem[] {
  const out: PortItem[] = [];
  const walk = (id: ElementId, path: string, turned: boolean, bothWays: boolean, above: ReadonlySet<ElementId>, depth: number): void => {
    const own = featuresByKind(model, id, false);
    for (const f of own.directed) {
      const name = `${path}${f.name}`;
      if (f.contradicts || (bothWays && f.direction !== 'inout')) out.push({ el: f.el, name, open: 'contradicts' });
      else if (turned && f.direction !== 'inout') out.push({ el: f.el, name, open: 'readings' });
      else out.push({ el: f.el, name, direction: f.direction });
    }
    if (depth >= MAX_NEST) return;
    // A port in one of its own definition would go on for ever.
    const types = declaredDefinitions(model, id).map((t) => t.id);
    if (types.some((t) => above.has(t))) return;
    for (const n of own.nested) walk(n.el.id, `${path}${n.name}.`, turned !== portConjugated(model, id), bothWays || turnedBothWays(model, id, n.el), new Set([...above, ...types]), depth + 1);
  };
  walk(portId, '', false, false, new Set(), 0);
  return out;
}

/**
 * The direction of the feature `id` as {@link portItemsOf} has it of the outermost port it is in (`b.q.i.x`: of q), and `undefined` where
 * that is not decided. In no port it is as declared.
 */
export function directionSeen(model: Model, id: ElementId): Direction | undefined {
  let port: ElementId | undefined;
  for (let at = model.get(model.get(id)?.ownerId ?? ''); at !== undefined && isPortLike(model, at); at = model.get(at.ownerId ?? '')) port = at.id;
  const item = port === undefined ? undefined : portItemsOf(model, port).find((f) => f.el.id === id);
  return item === undefined ? effectiveDirection(model, id) : item.direction;
}

/** The nearest conjugated port around the port `id`, which does not turn it ({@link effectiveDirection}). */
export function conjugatedAround(model: Model, id: ElementId): ElementRecord | undefined {
  for (let at = model.get(model.get(id)?.ownerId ?? ''); at !== undefined && isPortLike(model, at); at = model.get(at.ownerId ?? '')) {
    if (portConjugated(model, at.id)) return at;
  }
  return undefined;
}

export interface PortMismatch {
  /** The port whose feature found no match: a nested one, where {@link path} leads into it. */
  port: ElementId;
  /** The end the path starts at: two ends of one type have the nested port in common. */
  end: ElementId;
  /** The unmatched feature; `direction` is absent for an undirected feature or a nested port. */
  feature: { el: ElementRecord; name: string; direction?: Direction };
  /**
   * Why: `direction` — a feature of a conforming definition exists but its direction is not the conjugate;
   * `definition` — none conforms; `undirected` — an undirected feature has no same-named counterpart;
   * `nested` — a nested port has no same-named counterpart; `contradiction` — the port's own types give the feature
   * opposite directions, so nothing says which it meets.
   */
  reason: 'direction' | 'definition' | 'undirected' | 'nested' | 'contradiction';
  /** The other side's same-definition feature, when the reason is direction. */
  other?: DirectedFeature;
  /** Names of the nested ports descended through from `port` to the feature (empty at the top). */
  path: string[];
  /** The port around it whose own types are what contradict, where that is not `port`; the end the path starts at. */
  typed?: ElementId;
}

/** Words for a mismatch's feature: `out x : T`, `attribute x`, `port x`, with the nested path in front. */
export function mismatchFeatureText(m: PortMismatch, typeSuffix: string): string {
  const prefix = m.path.length > 0 ? `${m.path.join('.')}.` : '';
  const kw = m.reason === 'contradiction' ? 'in or out' : m.feature.direction ?? (m.reason === 'nested' ? 'port' : 'undirected');
  return `${kw} ${prefix}${m.feature.name}${typeSuffix}`;
}

const MAX_NEST = 6;

/**
 * The undirected feature kinds compared by name and conforming definition. §7.12.1: "Two features match if they have
 * conforming definitions and either both have no direction or they have conjugate directions ... each feature of one
 * port has a matching feature on the other port" - the text states no restriction by kind of feature, so every kind
 * of usage a port may own is compared: attributes, items, parts, references, occurrences, connections, interfaces,
 * flows, allocations, and the behavioural and requirement-side usages (actions, calculations, states, constraints,
 * requirements, concerns, cases, views, viewpoints, renderings; §7.9, §7.13, §7.14, §7.17-§7.21). Left out, with no
 * name or definition a counterpart could match: nested ports (compared on their own, §7.12.3), metadata usages
 * (annotations, §7.4), and the behaviour steps and relationship-like usages (transitions, successions, bindings,
 * perform/exhibit/satisfy/assert/include references, control nodes, accept/send/assign/if/loop actions), which
 * reference or order other features rather than being features a port exchanges.
 */
const UNDIRECTED_KINDS = new Set([
  'AttributeUsage', 'EnumerationUsage', 'ItemUsage', 'PartUsage', 'ReferenceUsage', 'OccurrenceUsage',
  'ConnectionUsage', 'InterfaceUsage', 'FlowUsage', 'AllocationUsage',
  'ActionUsage', 'CalculationUsage', 'StateUsage', 'ConstraintUsage', 'RequirementUsage', 'ConcernUsage',
  'CaseUsage', 'AnalysisCaseUsage', 'VerificationCaseUsage', 'UseCaseUsage',
  'ViewUsage', 'ViewpointUsage', 'RenderingUsage',
]);

interface PortFeatures {
  directed: DirectedFeature[];
  undirected: { el: ElementRecord; name: string }[];
  nested: { el: ElementRecord; name: string }[];
}

/** A nested port, `:>> n { … }` over one, written with no keyword, too. */
function isNestedPort(model: Model, f: ElementRecord): boolean {
  return f.eClass === 'PortUsage' || (f.eClass === 'ReferenceUsage' && redefinedClosure(model, f).some((g) => g.eClass === 'PortUsage'));
}

/** The features of a port by kind; directions carry the net conjugation `acc` (of the ancestors) composed with the port's own. */
function featuresByKind(model: Model, portId: ElementId, acc: boolean): PortFeatures {
  const out: PortFeatures = { directed: [], undirected: [], nested: [] };
  const seen = new Set<string>();
  for (const f of effectiveFeatures(model, portId)) {
    if (f.attrs.isLibrary === true || f.attrs.isEnd === true) continue;
    // `port p : ~Power { :>> maxCurrent = 2 [A]; }` writes no name: the feature has the one it redefines.
    const name = f.declaredName ?? effectiveNameOf(model, f);
    const d = directionFrom(model, portId, f.id, acc);
    if (isNestedPort(model, f)) {
      if (name !== undefined && !seen.has(`p:${name}`)) {
        seen.add(`p:${name}`);
        out.nested.push({ el: f, name });
      }
      continue;
    }
    if (d !== undefined) {
      out.directed.push({ el: f, name: name ?? `«${f.eClass}»`, ...d });
      continue;
    }
    if (name !== undefined && UNDIRECTED_KINDS.has(f.eClass) && !seen.has(`u:${name}`)) {
      seen.add(`u:${name}`);
      out.undirected.push({ el: f, name });
    }
  }
  return out;
}

/**
 * The side a port takes in an exchange: `'in'` when every top-level directed feature it has (after conjugation) is `in`,
 * `'out'` when every one is `out`, else `undefined` (none, mixed, or `inout`). Used to tell two sinks or two sources of one
 * n-ary connection (fan-in / fan-out), whose features need not match each other.
 */
export function portSide(model: Model, portId: ElementId): 'in' | 'out' | undefined {
  const d = featuresByKind(model, portId, false).directed.map((f) => f.direction);
  if (d.length === 0) return undefined;
  if (d.every((x) => x === 'in')) return 'in';
  if (d.every((x) => x === 'out')) return 'out';
  return undefined;
}

/** A nested port with something to exchange (an empty one has nothing a counterpart could lack). */
function hasContent(model: Model, portId: ElementId, depth: number): boolean {
  const f = featuresByKind(model, portId, false);
  if (f.directed.length > 0 || f.undirected.length > 0) return true;
  return depth < MAX_NEST && f.nested.some((n) => hasContent(model, n.el.id, depth + 1));
}

/**
 * §7.12.1 port conformance between two port usages: their DIRECTED features
 * (conjugate directions), their UNDIRECTED features of the kinds in `UNDIRECTED_KINDS` (a
 * same-named feature of a conforming definition on the other), and their NESTED
 * ports (the same-named nested port on the other end, compared recursively with
 * the conjugation of every port along the path composed, §7.12.3). `undefined`
 * when neither port has a directed feature and nothing else mismatched (the
 * question is the nominal one the caller already asks); `[]` when they conform.
 */
export function portMismatches(model: Model, a: ElementId, b: ElementId, conjA = false, conjB = false): PortMismatch[] | undefined {
  const out: PortMismatch[] = [];
  let anyDirected = false;
  const visited = new Set<string>();
  // `bothA`/`bothB`: a port around this one has the type it comes from both ways, so its features go neither way.
  const walk = (pa: ElementId, pb: ElementId, accA: boolean, accB: boolean, path: string[], depth: number, bothA = false, bothB = false): void => {
    const key = `${pa}|${pb}`;
    if (visited.has(key)) return; // cycle guard (a port def whose nested port is typed by itself)
    visited.add(key);
    const A = featuresByKind(model, pa, accA);
    const B = featuresByKind(model, pb, accB);
    if (bothA) A.directed = A.directed.map(eitherWay);
    if (bothB) B.directed = B.directed.map(eitherWay);
    if (A.directed.length > 0 || B.directed.length > 0) anyDirected = true;
    const side = (port: ElementId, mine: PortFeatures, theirs: PortFeatures) => {
      const end = mine === A ? a : b;
      for (const f of mine.directed) {
        if (f.contradicts) {
          out.push({ port, end, feature: f, reason: 'contradiction', path, ...(path.length > 0 && !directedFeaturesOf(model, port).some((x) => x.contradicts) ? { typed: end } : {}) });
          continue;
        }
        const conforming = theirs.directed.filter((g) => definitionsConform(model, f.el.id, g.el.id));
        // One the other port has both ways is that port's to say.
        if (conforming.some((g) => g.contradicts || g.direction === conjugateDirection(f.direction))) continue;
        if (conforming.length > 0) out.push({ port, end, feature: f, reason: 'direction', other: conforming[0], path });
        else out.push({ port, end, feature: f, reason: 'definition', path });
      }
      for (const u of mine.undirected) {
        // A same-named DIRECTED feature on the other side is the directed check's finding, not a second one here.
        if (theirs.directed.some((g) => g.name === u.name)) continue;
        const same = theirs.undirected.filter((g) => g.name === u.name);
        if (same.length === 0 || !same.some((g) => definitionsConform(model, u.el.id, g.el.id))) {
          out.push({ port, end, feature: u, reason: 'undirected', path });
        }
      }
      for (const n of mine.nested) {
        if (!theirs.nested.some((g) => g.name === n.name) && hasContent(model, n.el.id, depth + 1)) {
          out.push({ port, end, feature: n, reason: 'nested', path });
        }
      }
    };
    side(pa, A, B);
    side(pb, B, A);
    if (depth >= MAX_NEST) return;
    for (const n of A.nested) {
      const m = B.nested.find((g) => g.name === n.name);
      if (!m) continue;
      walk(
        n.el.id,
        m.el.id,
        accA !== portConjugated(model, pa),
        accB !== portConjugated(model, pb),
        [...path, n.name],
        depth + 1,
        bothA || turnedBothWays(model, pa, n.el),
        bothB || turnedBothWays(model, pb, m.el),
      );
    }
  };
  // `conjA`/`conjB`: the conjugation the ports along each end's path compose (`b.q.inner` through `q : ~Outer`).
  walk(a, b, conjA, conjB, [], 0);
  if (!anyDirected && out.length === 0) return undefined;
  return out;
}

/** The end features of the connection/interface definitions typing `connId`, in declaration order. */
export function definitionEndsOf(model: Model, connId: ElementId): ElementRecord[] {
  for (const def of declaredDefinitions(model, connId)) {
    const ends = definitionEndsFor(model, def.id);
    if (ends.length > 0) return ends;
  }
  return [];
}

/**
 * Pair each related feature of a binary connection with the definition end it
 * redefines: by the end name written in the connection (`connect sender ::> a.p
 * to receiver ::> b.q`), else by position (KerML §7.4.6.2: "matched in order").
 */
export function endPairs(
  model: Model,
  connId: ElementId,
): { end: ElementRecord; related: ElementId; written: 'name' | 'position' }[] {
  const c = model.get(connId);
  if (!c) return [];
  const ends = definitionEndsOf(model, connId);
  if (ends.length === 0) return [];
  const related: [ElementId | undefined, unknown][] = [
    [c.source?.[0], c.attrs.sourceEndName],
    [c.target?.[0], c.attrs.targetEndName],
  ];
  const out: { end: ElementRecord; related: ElementId; written: 'name' | 'position' }[] = [];
  related.forEach(([rid, endName], i) => {
    if (rid === undefined) return;
    if (typeof endName === 'string') {
      const e = ends.find((x) => pairedEndName(model, x) === endName);
      if (e) out.push({ end: e, related: rid, written: 'name' });
      return;
    }
    if (ends[i]) out.push({ end: ends[i], related: rid, written: 'position' });
  });
  return out;
}

export interface EndMismatch {
  end: ElementRecord;
  related: ElementId;
  reason: 'definition' | 'conjugation';
  required: ElementRecord[];
  actual: ElementRecord[];
}

/**
 * KerML §7.4.6.1 end conformance of a connection typed by a connection or
 * interface definition: each related feature should be classified by its end's
 * definition, and a port end's conjugation should agree with the related port's.
 */
export function endMismatches(model: Model, connId: ElementId): EndMismatch[] {
  const c = model.get(connId);
  if (c?.attrs.naryList === true || (c?.attrs.bodyEnds === true && (c.source?.length ?? 0) === 0)) {
    // N-ary connection (three or more related features, written `connect (a, b, c)`): each related feature meets the
    // definition end in the same position (KerML §7.4.6.2, "matched in order"). Fewer related features than ends, or
    // a definition with fewer ends than features, pairs only the positions both have.
    const ends = definitionEndsOf(model, connId);
    const related = connectorEndsOf(model, connId);
    if (ends.length < 3 || related.length < 3) return [];
    const pairs: PairedEnd[] = [];
    // An end written `:>> hub ::> x` says which definition end it is; the others are matched by position.
    const own = model.children(connId).filter((k) => k.attrs.isEnd === true);
    related.forEach((r, i) => {
      const line = own.length === related.length ? redefinedClosure(model, own[i]!).map((g) => g.id) : [];
      const named = ends.find((e) => line.includes(e.id));
      const end = named ?? ends[i];
      if (end) pairs.push({ end, related: r, written: named ? 'name' : 'position' });
    });
    return endMismatchesOfPairs(model, pairs);
  }
  return endMismatchesOfPairs(model, endPairs(model, connId));
}

/**
 * The end features of an interface definition (`defId`), in declaration order. The copy of an end that a path makes in it (`bind
 * load.voltage = 5;` in a special definition) is that end, at its place: which path is written first says nothing of the order.
 */
export function definitionEndsFor(model: Model, defId: ElementId): ElementRecord[] {
  const isEnd = (f: ElementRecord): boolean => f.attrs.isEnd === true;
  const features = effectiveFeatures(model, defId);
  const ends = features.filter(isEnd);
  const copied = features.flatMap((f) => (f.attrs.implicit === true && !isEnd(f) ? (redefinedClosure(model, f).find(isEnd) ?? []) : []));
  if (copied.length === 0) return ends;
  const has = new Set([...ends, ...copied].map((e) => e.id));
  return [defId, ...generalizationsOf(model, defId).map((g) => g.id)].flatMap((id) => model.children(id)).filter((f) => has.has(f.id));
}

/**
 * Does `id` inherit two ends from a connection definition of the library? The library's copy here does not mark its ends, but
 * "unless it is abstract, a connection definition or usage must have at least two end features" (SysML v2 §7.13.2), so one that
 * is not abstract (`CausationConnections::Causation`) has them, and of the abstract ones the two that are binary by name.
 * `Connections::Connection`, which every connection is, has none.
 */
export function hasLibraryEnds(model: Model, id: ElementId): boolean {
  return generalizationsOf(model, id).some(
    (g) =>
      g.attrs.isLibrary === true &&
      ['ConnectionDefinition', 'InterfaceDefinition', 'AllocationDefinition'].includes(g.eClass) &&
      (g.attrs.isAbstract !== true || ['Connections::BinaryConnection', 'Interfaces::BinaryInterface'].includes(model.qualifiedName(g.id))),
  );
}

/** The name a feature is known by, for pairing a written connector end. */
function pairedEndName(model: Model, end: ElementRecord): string | undefined {
  return effectiveNameOf(model, end) ?? end.declaredName;
}

export interface PairedEnd {
  end: ElementRecord;
  related: ElementId;
  written: 'name' | 'position';
}

/** Why a binary end mapping could not be made. */
export type EndPairReason =
  | 'end-count'
  | 'unbound-interface'
  | 'nary-interface'
  | 'duplicate-end'
  | 'self-connection'
  | 'unknown-end'
  | 'untyped-end';

export type EndPairing = { pairs: PairedEnd[] } | { reason: EndPairReason; detail: string };

/**
 * Pair each related feature of an interface usage with the end of the supplied
 * interface definition (`defId`) it fills, by the end name written in the usage
 * (`interface i connect sender ::> a.p to receiver ::> b.q`) else by position.
 *
 * Unlike {@link endPairs}, this REFUSES rather than silently dropping a pair:
 * the contract on the interface definition names an end in every clause path,
 * so a usage that does not map both ends has no clause instance to judge. The
 * refusal reason is stable for an agent to branch on.
 */
export function pairEndsAgainst(model: Model, usageId: ElementId, defId: ElementId): EndPairing {
  const c = model.get(usageId);
  if (!c) return { reason: 'unbound-interface', detail: `the interface usage \`${usageId}\` is not in the model` };
  if (c.attrs.naryList === true || (c.attrs.bodyEnds === true && (c.source?.length ?? 0) === 0)) {
    return { reason: 'nary-interface', detail: 'an interface usage with three or more ends has no two-end mapping' };
  }
  const ends = definitionEndsFor(model, defId);
  if (ends.length !== 2) {
    return {
      reason: 'end-count',
      detail: `the interface definition declares ${ends.length} end(s); a contract maps only the two-end shape`,
    };
  }
  const src = c.source?.[0];
  const tgt = c.target?.[0];
  if (src === undefined || tgt === undefined) {
    return { reason: 'unbound-interface', detail: 'the interface usage does not write both ends' };
  }
  if (src === tgt) {
    return { reason: 'self-connection', detail: 'both ends name the same feature, so the two ends cannot be told apart' };
  }
  const srcName = typeof c.attrs.sourceEndName === 'string' ? c.attrs.sourceEndName : undefined;
  const tgtName = typeof c.attrs.targetEndName === 'string' ? c.attrs.targetEndName : undefined;

  const byName = (name: string, side: 'source' | 'target'): EndPairing => {
    const hits = ends.filter((e) => pairedEndName(model, e) === name);
    if (hits.length === 1) return { pairs: [{ end: hits[0]!, related: side === 'source' ? src : tgt, written: 'name' }] };
    if (hits.length > 1) {
      return { reason: 'duplicate-end', detail: `the \`${name}\` end name matches ${hits.length} ends of the definition` };
    }
    return { reason: 'unknown-end', detail: `\`${name}\` is not an end of the interface definition` };
  };

  const pick = (side: 'source' | 'target', name: string): EndPairing => byName(name, side);
  let srcEnd: ElementRecord | undefined;
  let tgtEnd: ElementRecord | undefined;
  if (srcName !== undefined) {
    const r = pick('source', srcName);
    if ('reason' in r) return r;
    srcEnd = r.pairs[0]!.end;
  }
  if (tgtName !== undefined) {
    const r = pick('target', tgtName);
    if ('reason' in r) return r;
    tgtEnd = r.pairs[0]!.end;
  }
  if (srcEnd === undefined) srcEnd = ends.find((e) => e.id !== tgtEnd?.id);
  if (tgtEnd === undefined) tgtEnd = ends.find((e) => e.id !== srcEnd?.id);
  if (srcEnd === undefined || tgtEnd === undefined) {
    return { reason: 'end-count', detail: 'the two written end names leave no end for the unnamed side' };
  }
  if (srcEnd.id === tgtEnd.id) {
    return { reason: 'duplicate-end', detail: 'both related features map to the same end' };
  }
  for (const [end, related] of [
    [srcEnd, src],
    [tgtEnd, tgt],
  ] as const) {
    if (declaredDefinitions(model, related).length === 0) {
      return {
        reason: 'untyped-end',
        detail: `\`${pairedEndName(model, end) ?? 'the end'}\` is filled by a feature with no declared typing, so conformance cannot be read`,
      };
    }
  }
  return {
    pairs: [
      { end: srcEnd, related: src, written: srcName !== undefined ? 'name' : 'position' },
      { end: tgtEnd, related: tgt, written: tgtName !== undefined ? 'name' : 'position' },
    ],
  };
}

/** End conformance over an already paired pair list. */
function endMismatchesOfPairs(model: Model, pairs: readonly PairedEnd[]): EndMismatch[] {
  const out: EndMismatch[] = [];
  for (const { end, related } of pairs) {
    const required = declaredDefinitions(model, end.id);
    const actual = declaredDefinitions(model, related);
    if (required.length === 0 || actual.length === 0) continue;
    const classified = required.every((r) => actual.some((a) => specialises(model, a, r)));
    if (!classified) {
      out.push({ end, related, reason: 'definition', required, actual });
      continue;
    }
    const rel = model.get(related);
    if (rel?.eClass === 'PortUsage' && required.some((r) => r.eClass === 'PortDefinition')) {
      if (required.some((r) => r.eClass === 'PortDefinition' && !sameWay(conjugationOf(model, end.id, r.id), conjugationOf(model, related, r.id)))) {
        out.push({ end, related, reason: 'conjugation', required, actual });
      }
    }
  }
  return out;
}

/** KerML §7.4.6.1 end conformance of an interface usage against a supplied definition. */
export function endMismatchesAgainst(model: Model, usageId: ElementId, defId: ElementId): EndMismatch[] {
  const pairing = pairEndsAgainst(model, usageId, defId);
  return 'pairs' in pairing ? endMismatchesOfPairs(model, pairing.pairs) : [];
}

/** The payload definition a flow names (`flow of T …`), resolved outward from the flow's owner; undefined if it does not resolve. */
export function payloadDefinition(model: Model, flowId: ElementId, payload: string): ElementRecord | undefined {
  const seen = new Set<ElementId>();
  let scope = model.get(flowId)?.ownerId ?? null;
  while (scope !== null && !seen.has(scope)) {
    seen.add(scope);
    const hit = resolveName(model, scope, payload);
    if (hit) return isDefinition(hit) ? hit : undefined;
    scope = model.get(scope)?.ownerId ?? null;
  }
  const hit = resolveName(model, null, payload);
  return hit && isDefinition(hit) ? hit : undefined;
}
