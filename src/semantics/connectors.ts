/**
 * Connector / binding / item-flow semantics over a {@link Model}, as pure
 * functions.
 *
 * Implements the static reading of the OMG KerML/SysML v2 connection kernel
 * (Connector / BindingConnector / Succession / ItemFlow — see
 * docs/02-omg-standard-reference.md) on top of the model graph:
 *
 *  - {@link connectorEndsOf} — the connected features of a connector (its
 *    `source`/`target` endpoints, or, when absent, the referents of its end
 *    sub-features).
 *  - {@link bindingEquivalenceClasses} — the equality partition induced by every
 *    BindingConnector / `bind` / equality connector, computed with union-find.
 *  - {@link propagateValues} — full connector + binding value propagation to a
 *    fixpoint: literal feature values seed each binding equivalence class, and
 *    item flows carry a source feature's value to its target, iterated until
 *    stable. Supersedes `propagateBindings` (which remains available).
 *  - {@link itemFlowsOf} — every item/object flow with its payload and its
 *    source/target features.
 *
 * Every function is deterministic, bounded, cycle-safe, and never mutates the
 * model. This is an ORIGINAL, clean-room implementation of the standard's
 * algorithms.
 */

import { isUsage } from '@core/index';
import { evaluateFeatureValues } from './evaluate-model';
import { pathValuesNested } from './path-values';
import { type ElementId, type ElementRecord, type Model } from '@core/index';
import { defaultGivesWay, hasStatedValue, readsContradictedDefinition } from './defining-equation';
import { generalizationsOf, redefinedClosure } from './inheritance';
import { parseExpr, evaluate } from './expr';
import { boundApart, declaredFacetsOf, type DerivationMemo } from './units-eval';
import { DIMENSIONLESS, dimEqual, resolveUnit, type Dimension } from './units';

/* ─────────────────────────── connector ends ──────────────────────────── */

/**
 * Metaclasses that are connectors (carry two or more connected features).
 *
 * Exported because it is WIDER than `CONNECTION_KINDS`, the set the
 * connectivity inventory walks (`src/api/analytics.ts`), and the delta —
 * `BindingConnector` and `ItemFlow` — is a fact about this tool rather than
 * about any model. The signature census publishes that delta as a row computed
 * from THESE TWO sets, so aligning them retires the row instead of leaving a
 * hand-written list of kinds behind in a second file.
 *
 * Two sets, and only two: narrower lists of connector kinds live elsewhere for
 * their own reasons — `connection-compatibility` walks the three it can judge a
 * direction on, the diagram regrouper the seven it can draw — and emptying the
 * census row would not reconcile those. The row measures the inventory's walk
 * against this one, which is the pair a reader of the inventory is affected by.
 */
export const CONNECTOR_KINDS: ReadonlySet<string> = new Set([
  'Connector',
  'ConnectionUsage',
  'InterfaceUsage',
  'BindingConnector',
  'BindingConnectorAsUsage',
  'Flow',
  'FlowUsage',
  'SuccessionFlow',
  'ItemFlow',
  'Allocation',
]);

/** Is `id` a reference a reading adds for an end, or the redefinition that says of which ({@link ./connected-ends})? It is no further end. */
const isAddedEnd = (id: ElementId): boolean => id.includes('::end::');

/** Relationship metaclasses that let an end sub-feature name its referent. */
const END_REFERENCE_KINDS = new Set(['ReferenceSubsetting', 'Subsetting', 'Redefinition']);

/**
 * The relationships by which an end feature names what it connects: its reference subsetting when it has one
 * (`end :>> a ::> x` connects `x`; `:>> a` says which definition end it is, §7.13.2), else any of the kinds above.
 */
function endReferences(model: Model, endId: ElementId): ElementRecord[] {
  const rels = model.relationshipsFrom(endId).filter((r) => END_REFERENCE_KINDS.has(r.eClass) && !isAddedEnd(r.id));
  const refs = rels.filter((r) => r.eClass === 'ReferenceSubsetting');
  return refs.length > 0 ? refs : rels;
}

/** Connections written with their ends, or with those of the connection they redefine or subset. */
export const ENDS_INHERITED_BY: ReadonlySet<string> = new Set(['ConnectionUsage', 'InterfaceUsage', 'Connector']);

/**
 * The connection whose ends `c` has, where it writes none: "at least two end features (which may be owned or inherited)"
 * (SysML v2 §7.13.2). The nearest one it redefines or subsets that writes them; with one end of its own, those count.
 */
export function endsInheritedFrom(model: Model, c: ElementRecord): ElementRecord | undefined {
  const writes = (x: ElementRecord): boolean =>
    (x.source?.length ?? 0) + (x.target?.length ?? 0) > 0 || x.attrs.sourceRef !== undefined || x.attrs.targetRef !== undefined ||
    model.children(x.id).some((k) => k.attrs.isEnd === true);
  if (!ENDS_INHERITED_BY.has(c.eClass) || c.attrs.isLibrary === true || c.attrs.isVariation === true || (c.attrs.endsInherited === undefined && writes(c))) return undefined;
  return generalizationsOf(model, c.id).find((g) => ENDS_INHERITED_BY.has(g.eClass) && g.attrs.isLibrary !== true && g.attrs.endsInherited === undefined && writes(g));
}

/** The members that write a connection's ends, its own or those of {@link endsInheritedFrom}. */
function endFeaturesOf(model: Model, id: ElementId): ElementRecord[] {
  const c = model.get(id);
  const from = c === undefined ? undefined : endsInheritedFrom(model, c);
  return model.children(from?.id ?? id).filter((k) => !isAddedEnd(k.id));
}

/**
 * The connected features of the connector `connectorId`: its `source` then
 * `target` endpoints, in order. When a connector carries no endpoint arrays
 * (its ends are modelled as child end sub-features), the referents of those
 * sub-features (via ReferenceSubsetting/Subsetting/Redefinition or an
 * `attrs.referencedFeature` id) are returned instead.
 */
export function connectorEndsOf(model: Model, connectorId: ElementId): ElementId[] {
  const c = model.get(connectorId);
  if (!c) return [];
  const ends: ElementId[] = [];
  for (const s of c.source ?? []) ends.push(s);
  for (const t of c.target ?? []) ends.push(t);
  if (ends.length > 0) return ends;

  // Fall back to end sub-features that reference the connected feature.
  for (const child of endFeaturesOf(model, connectorId)) {
    const rf = child.attrs.referencedFeature ?? child.attrs.referent;
    if (typeof rf === 'string' && model.has(rf)) {
      ends.push(rf);
      continue;
    }
    for (const r of endReferences(model, child.id)) {
      for (const target of r.target ?? []) ends.push(target);
    }
  }
  return ends;
}

/**
 * The feature chain each end of {@link connectorEndsOf} was written as (`b.q.inner`), in the same order; `undefined`
 * where an end was named directly or its path is not kept. The ports along a chain conjugate what its end carries.
 */
export function connectorEndChainsOf(model: Model, connectorId: ElementId): (string | undefined)[] {
  const c = model.get(connectorId);
  if (!c) return [];
  const text = (v: unknown) => (typeof v === 'string' && v.includes('.') ? v : undefined);
  const out: (string | undefined)[] = [];
  for (const _ of c.source ?? []) out.push((c.source?.length ?? 0) === 1 ? text(c.attrs.sourceChain) : undefined);
  for (const _ of c.target ?? []) out.push((c.target?.length ?? 0) === 1 ? text(c.attrs.targetChain) : undefined);
  if (out.length > 0) return out;
  for (const child of endFeaturesOf(model, connectorId)) {
    const rf = child.attrs.referencedFeature ?? child.attrs.referent;
    if (typeof rf === 'string' && model.has(rf)) {
      out.push(text(child.attrs.referencedChain));
      continue;
    }
    for (const r of endReferences(model, child.id)) {
      for (const _ of r.target ?? []) out.push(text(r.attrs.chain));
    }
  }
  return out;
}

/** Is `el` a connector metaclass (endpoint-bearing)? */
export function isConnector(el: ElementRecord): boolean {
  return CONNECTOR_KINDS.has(el.eClass);
}

/* ─────────────────────── binding equivalence classes ─────────────────── */

/**
 * Is `el` a binding/equality connector that forces its endpoints equal?
 * BindingConnector(AsUsage), or any connector whose kind is `bind` / `equals`
 * / `equality` (via `attrs.connectorKind` / `attrs.kind`), or one flagged
 * `attrs.bind === true`.
 */
export function isBindingEdge(el: ElementRecord): boolean {
  // One the editor's settle marked: an end of it is a copy the saved file does not make, which reads it unresolved.
  if (el.attrs.staleEnd === true) return false;
  if (el.eClass === 'BindingConnectorAsUsage' || el.eClass === 'BindingConnector') return true;
  if (el.attrs.bind === true) return true;
  const kind = el.attrs.connectorKind ?? el.attrs.kind;
  return kind === 'bind' || kind === 'equals' || kind === 'equality';
}

/** Minimal union-find over element ids, preserving first-seen order. */
class UnionFind {
  private parent = new Map<ElementId, ElementId>();
  readonly order: ElementId[] = [];

  ensure(id: ElementId): void {
    if (!this.parent.has(id)) {
      this.parent.set(id, id);
      this.order.push(id);
    }
  }

  find(x: ElementId): ElementId {
    this.ensure(x);
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    let c = x;
    while (this.parent.get(c) !== r) {
      const nxt = this.parent.get(c)!;
      this.parent.set(c, r);
      c = nxt;
    }
    return r;
  }

  union(a: ElementId, b: ElementId): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }

  /** Members grouped by their component root, in first-seen order. */
  classes(): ElementId[][] {
    const byRoot = new Map<ElementId, ElementId[]>();
    for (const id of this.order) {
      const root = this.find(id);
      const list = byRoot.get(root);
      if (list) list.push(id);
      else byRoot.set(root, [id]);
    }
    return [...byRoot.values()];
  }
}

/** Build a union-find over every binding/equality connector in the model. */
function bindingUnionFind(model: Model): UnionFind {
  const uf = new UnionFind();
  for (const el of model.all()) {
    if (!isBindingEdge(el)) continue;
    const s = el.source?.[0];
    const t = el.target?.[0];
    if (s === undefined || t === undefined) continue;
    uf.union(s, t);
  }
  return uf;
}

/**
 * The equality partition induced by every binding/equality connector: an array
 * of equivalence classes, each a list of feature ids that the model forces to
 * hold a common value. Singleton (unconnected) features are not included.
 */
export function bindingEquivalenceClasses(model: Model): readonly ElementId[][] {
  return bindingClasses(model).list;
}

/** The features bindings hold `id` equal to, itself among them; `undefined` where none does. */
export function bindingClassOf(model: Model, id: ElementId): readonly ElementId[] | undefined {
  return bindingClasses(model).of.get(id);
}

/** The classes of a revision: a run asks for the one of each name it reads. */
function bindingClasses(model: Model): { list: readonly ElementId[][]; of: ReadonlyMap<ElementId, readonly ElementId[]> } {
  const hit = BINDING_CLASSES.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit;
  const list = bindingUnionFind(model).classes();
  const fresh = { rev: model.rev, list, of: new Map(list.flatMap((c) => c.map((id) => [id, c] as const))) };
  BINDING_CLASSES.set(model, fresh);
  return fresh;
}

const BINDING_CLASSES = new WeakMap<Model, { rev: number; list: readonly ElementId[][]; of: ReadonlyMap<ElementId, readonly ElementId[]> }>();

/* ───────────────────────────── item flows ────────────────────────────── */

/** Metaclasses that model an item/object flow (payload transfer). */
const ITEM_FLOW_KINDS = new Set(['ItemFlow', 'Flow', 'FlowUsage', 'SuccessionFlow']);

/** A single item/object flow: its payload plus its source and target features. */
export interface ItemFlowInfo {
  /** Element id of the flow. */
  id: ElementId;
  /** Declared name of the flow (empty when anonymous). */
  name: string;
  /** Metaclass of the flow. */
  kind: string;
  /** The payload item/type carried by the flow, if declared. */
  payload: string | undefined;
  /** Source feature id (the flow's output end), if any. */
  source: ElementId | undefined;
  /** Target feature id (the flow's input end), if any. */
  target: ElementId | undefined;
}

/**
 * The payload item/type of a flow, read from its usual attribute slots.
 *
 * Exported because the state-machine step relation (`./mc/config.ts`) asks the
 * same question for the opposite reason: an edge that carries an item is an item
 * flow HERE and is not a step the relation can model THERE, and a second reading
 * of "does this edge carry a payload" would let the two drift.
 */
export function payloadOf(el: ElementRecord): string | undefined {
  const raw =
    el.attrs.payload ?? el.attrs.item ?? el.attrs.ofPayload ?? el.attrs.payloadType ?? el.attrs.itemType;
  return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
}

/**
 * Every item/object flow in the model with its payload and source/target
 * features. Successions that carry a payload are treated as SuccessionFlows.
 */
export function itemFlowsOf(model: Model): ItemFlowInfo[] {
  const hit = ITEM_FLOWS.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.flows;
  const flows = itemFlowsUncached(model);
  ITEM_FLOWS.set(model, { rev: model.rev, flows });
  return flows;
}

/** {@link itemFlowsOf} of a revision. */
const ITEM_FLOWS = new WeakMap<Model, { rev: number; flows: ItemFlowInfo[] }>();

function itemFlowsUncached(model: Model): ItemFlowInfo[] {
  const out: ItemFlowInfo[] = [];
  for (const el of model.all()) {
    const isFlow = ITEM_FLOW_KINDS.has(el.eClass);
    // A Succession with a payload behaves as a succession flow.
    const isPayloadSuccession = el.eClass === 'Succession' && payloadOf(el) !== undefined;
    if (!isFlow && !isPayloadSuccession) continue;
    out.push({
      id: el.id,
      name: el.declaredName ?? '',
      kind: el.eClass,
      payload: payloadOf(el),
      source: el.source?.[0],
      target: el.target?.[0],
    });
  }
  return out;
}

/* ──────────────────────── full value propagation ─────────────────────── */

/**
 * Give each feature `known` has no value for the one its bindings hold it equal to, in its own unit. Where the values
 * known in a binding class are not one, none is given: which of them came first in the text is no reason to choose it.
 * Nor is one given to a feature that states a value the checks could not read, or that two asserted equations give two:
 * the binding does not settle what the model says of it otherwise. Answers whether a value was added.
 */
export function carryBindings(
  model: Model,
  known: Map<ElementId, unknown>,
  classes = bindingEquivalenceClasses(model),
  memo: DerivationMemo = new Map(),
): boolean {
  let changed = false;
  for (const members of classes) {
    const seeds = members.filter((id) => known.has(id));
    const open = members.filter((id) => !known.has(id) && takesCarried(model, id, memo));
    if (seeds.length === 0 || open.length === 0) continue;
    const first = known.get(seeds[0]!);
    if (!seeds.slice(1).every((id) => sameValue(convertInto(model, id, seeds[0]!, known.get(id)), first))) continue;
    for (const id of open) {
      const value = convertInto(model, seeds[0]!, id, first);
      if (value === undefined) continue;
      known.set(id, value);
      changed = true;
    }
  }
  return changed;
}

/** May a binding or a flow give `id` its value: it states none, and no two equations or bindings disagree on it? */
function takesCarried(model: Model, id: ElementId, memo: DerivationMemo): boolean {
  const f = model.get(id);
  return f !== undefined && !hasStatedValue(model, f) && !readsContradictedDefinition(model, id) && !boundApart(model, id, memo);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return a === b;
}

/**
 * The values of a model's features: each one the checks read ({@link evaluateFeatureValues}), then what a binding or an
 * item flow carries to a feature without one, to a fixpoint. The one table of values every surface that lists them
 * takes them from, so two of them cannot answer differently. A feature that is in none is left out.
 */
export function propagateValues(model: Model, opts: { flows?: boolean } = {}): Map<ElementId, unknown> {
  const flowing = opts.flows !== false;
  let hit = TABLES.get(model);
  if (hit === undefined || hit.rev !== model.rev) TABLES.set(model, (hit = { rev: model.rev, byFlow: new Map() }));
  let table = hit.byFlow.get(flowing);
  if (table === undefined) hit.byFlow.set(flowing, (table = valueTable(model, flowing)));
  return new Map(table);
}

/** {@link propagateValues}' tables of a revision, with item flows and without. */
const TABLES = new WeakMap<Model, { rev: number; byFlow: Map<boolean, Map<ElementId, unknown>> }>();

/**
 * What {@link propagateValues} has for one feature, without the values of the rest of the model: a panel asks for it after
 * every edit. A value is carried along bindings and flows only, so the features those join to it are all it can rest on.
 */
export function propagatedValue(model: Model, id: ElementId, opts: { flows?: boolean } = {}): unknown {
  const flowing = opts.flows !== false;
  const hit = TABLES.get(model);
  const table = hit !== undefined && hit.rev === model.rev ? hit.byFlow.get(flowing) : undefined;
  return table !== undefined ? table.get(id) : valueTable(model, flowing, id).get(id);
}

/** The features bindings, and item flows where `flows` has them, join to `id`; itself among them. */
function joinedTo(id: ElementId, classes: readonly ElementId[][], flows: ReturnType<typeof itemFlowsOf>): Set<ElementId> {
  if (!classes.some((c) => c.includes(id)) && !flows.some((f) => f.target === id || f.source === id)) return new Set([id]);
  const links = [...classes, ...flows.flatMap((f) => (f.source === undefined || f.target === undefined ? [] : [[f.source, f.target]]))];
  const joined = new Set([id]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const link of links) {
      if (!link.some((x) => joined.has(x)) || link.every((x) => joined.has(x))) continue;
      for (const x of link) joined.add(x);
      grown = true;
    }
  }
  return joined;
}

function valueTable(model: Model, flowing: boolean, only?: ElementId): Map<ElementId, unknown> {
  const read = pathValuesNested(model);
  const allClasses = bindingEquivalenceClasses(read);
  const allFlows = flowing ? itemFlowsOf(read) : [];
  const joined = only === undefined ? undefined : joinedTo(only, allClasses, allFlows);
  const known = evaluateFeatureValues(
    read,
    (joined === undefined ? read.all() : [...joined].flatMap((id) => read.get(id) ?? []))
      .filter((e) => e.attrs.isLibrary !== true && isUsage(e.eClass) && model.has(e.id))
      .map((e) => e.id),
  );
  const classes = joined === undefined ? allClasses : allClasses.filter((c) => joined.has(c[0]!));
  const flows = joined === undefined ? allFlows : allFlows.filter((f) => f.source !== undefined && joined.has(f.source));
  const memo: DerivationMemo = new Map();
  for (let changed = true; changed; ) {
    changed = carryBindings(read, known, classes, memo);
    for (const { source, target } of flows) {
      if (source === undefined || target === undefined || !known.has(source) || known.has(target) || !takesCarried(read, target, memo)) continue;
      const value = convertInto(read, source, target, known.get(source));
      if (value === undefined) continue;
      known.set(target, value);
      changed = true;
    }
  }
  return known;
}

/**
 * The point a solve starts from: the literals the features state and what bindings and item flows carry of them, with
 * no expression read. The solver solves those itself, as equations in SI. No table of values: {@link propagateValues} is.
 * A value the caller holds a feature at (`fixed`) stands in place of the literal it states: what a binding carries is that.
 */
export function seedValues(model: Model, fixed: ReadonlyMap<ElementId, number> = new Map()): Map<ElementId, unknown> {
  const known = new Map<ElementId, unknown>();

  // 1. Seed with literal feature values — never a `default` a binding
  //    overrides, which the binding gives its value instead.
  for (const el of model.all()) {
    const v = literalValueOf(el);
    if (v !== undefined && !defaultGivesWay(model, el)) known.set(el.id, v);
  }
  for (const [id, v] of fixed) known.set(id, v);

  // 2. Pre-compute the binding equivalence partition and the item flows.
  const classes = bindingEquivalenceClasses(model);
  const flows = itemFlowsOf(model);

  // 3. Iterate binding-class seeding + directional flow propagation to a
  //    fixpoint (bounded by the number of features + flows for safety).
  let changed = true;
  let guard = known.size + classes.length + flows.length + model.size + 2;
  while (changed && guard-- > 0) {
    changed = false;

    // (a) Binding classes: the one value known in the class to every member, none where two of them differ.
    for (const members of classes) {
      const seeds = members.filter((id) => known.has(id));
      const first = known.get(seeds[0]!);
      if (seeds.length === 0 || !seeds.slice(1).every((id) => sameValue(convertInto(model, id, seeds[0]!, known.get(id), true), first))) continue;
      for (const id of members) {
        const value = known.has(id) ? undefined : convertInto(model, seeds[0]!, id, first, true);
        if (value !== undefined) {
          known.set(id, value);
          changed = true;
        }
      }
    }

    // (b) Item flows: carry the source value forward to the target.
    for (const flow of flows) {
      if (flow.source === undefined || flow.target === undefined) continue;
      const value = known.has(flow.source) && !known.has(flow.target) ? convertInto(model, flow.source, flow.target, known.get(flow.source), true) : undefined;
      if (value !== undefined) {
        known.set(flow.target, value);
        changed = true;
      }
    }
  }
  return known;
}

/* ─────────────────────────────── helpers ─────────────────────────────── */

/**
 * The affine map from a feature's STORED magnitude to SI, and the dimension it
 * carries — the storage unit being its declared unit, else the coherent SI unit
 * of its declared quantity kind. `undefined` only when the feature NAMES a unit
 * the registry cannot resolve, where converting would invent a factor.
 *
 * DIMENSION ONE is a kind, not the absence of one. The ISO 80000-13
 * information units are dimension one and still carry a factor (a byte is
 * 8 bit), so a scale is returned for them too; refusing one whose dimension
 * was `DIMENSIONLESS` copied 2 bytes into a `[bit]` feature as 2 bits.
 *
 * A feature with NO kind at all — a plain `Real` sink — is dimension one with a
 * factor of 1: its magnitude IS its SI value. That is what the solver's gate
 * (c) reads it as, and what the unit-aware evaluator reads it as (`r : Real =
 * 2.0` against `2 [B]` is VIOLATED on both surfaces, 2 not being 16 bit). It is
 * returned rather than refused so this site and the solver agree; refusing it
 * left `bind cap = r` writing 2 here and 16 there, and the model NOT CONVERGED.
 * Nothing changes for a model without units: two factor-1 sides copy verbatim,
 * and a DIMENSIONED value against a kind-less one still copies, their
 * dimensions being unequal.
 */
function storageOf(
  model: Model,
  id: ElementId,
): { factor: number; offset: number; dimension: Dimension } | undefined {
  // The unit the value is declared in — a binding's implicit end copy is
  // stored in the unit of the feature it redefines (`storageScaleOf` of
  // ./relations, whose reading this must be).
  const facets = declaredFacetsOf(model, id);
  if (facets.unit !== undefined) {
    const u = resolveUnit(facets.unit);
    if (!u) return undefined;
    return { factor: u.factorToSI, offset: u.offsetSI ?? 0, dimension: u.dimension };
  }
  // A redefinition that names no type (`attribute :>> q = k.q * 3.0;`) has that of the feature it redefines, and a value
  // computed for it is in coherent SI: taken for a plain number, 15 km came into a feature in [km] as 15000 of them.
  const f = model.get(id);
  const inherited = f === undefined || typeof f.attrs.value === 'number' ? [] : redefinedClosure(model, f);
  const kind = facets.kindDimension ?? inherited.map((g) => declaredFacetsOf(model, g.id).kindDimension).find((d) => d !== undefined);
  return { factor: 1, offset: 0, dimension: kind ?? DIMENSIONLESS };
}

/**
 * Carry a bound value from one feature to another, converting when BOTH sides
 * are dimensioned and their dimensions agree.
 *
 * A binding equivalence class is a statement that two features denote the same
 * quantity, not that they hold the same number: `bind a = b` with `a` in
 * kilometres and `b` a unit-less `LengthValue` (which the quantity engine reads
 * as metres) must fill `b` with 5000, not 5. A boolean, a string and a plain
 * number are carried as they are, the number in the unit of what takes it, as
 * `= 5` written there would be. A plain `Real` takes a quantity in coherent SI
 * as its number; one in another unit (5 [g]) is a number in no unit the model
 * states, and only the solver holds it, as written (`bare`: {@link unitLostAt}).
 * A quantity into a feature of another dimension (a mass into a length), or one
 * in a unit nothing converts, has no number there: `undefined`, as the checks
 * refuse to read it.
 *
 * An OFFSET (affine) scale converts like any other, and must: the solver reads
 * `bind a = b` as the equation `a − b = 0` in SI, so copying 20 °C into a
 * kelvin-storage feature as 20 is what would leave THAT equation with a
 * residual of 273.15 — and it published a kelvin constraint on the copy as
 * satisfied with 253.15 K of slack. The two sites must agree; they now do,
 * both converting.
 */
export function convertInto(model: Model, fromId: ElementId, toId: ElementId, value: unknown, bare = false): unknown {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  const from = storageOf(model, fromId);
  const to = storageOf(model, toId);
  if (!from || !to) return declaredFacetsOf(model, fromId).unit === declaredFacetsOf(model, toId).unit ? value : undefined;
  if (!dimEqual(from.dimension, to.dimension)) return isPlain(from) || (isPlain(to) && (bare || isCoherent(from))) ? value : undefined;
  if (from.factor === to.factor && from.offset === to.offset) return value;
  return (value * from.factor + from.offset - to.offset) / to.factor;
}

type Storage = NonNullable<ReturnType<typeof storageOf>>;
const isCoherent = (s: Storage): boolean => s.factor === 1 && s.offset === 0;
const isPlain = (s: Storage): boolean => dimEqual(s.dimension, DIMENSIONLESS) && isCoherent(s);

/**
 * The features that declare no unit or kind and that a binding holds equal to a quantity in a unit other than the
 * coherent one: `attribute t : Real; bind t = f;` over an `f` of 5 [g]. The number the solver holds for one is in a unit
 * the feature does not say, so no bare number is compared with it.
 */
export function unitLostAt(model: Model): ReadonlySet<ElementId> {
  const out = new Set<ElementId>();
  for (const members of bindingEquivalenceClasses(model)) {
    const states = (id: ElementId): boolean => hasStatedValue(model, model.require(id));
    const converted = members.some((id) => {
      const s = storageOf(model, id);
      return states(id) && s !== undefined && !isCoherent(s);
    });
    if (!converted) continue;
    for (const id of members) {
      const { unit, kindDimension } = declaredFacetsOf(model, id);
      if (unit === undefined && kindDimension === undefined && !states(id)) out.add(id);
    }
  }
  return out;
}

/**
 * Do the ends of a binding differ so that the value of neither is one of the other ({@link convertInto})? A plain number
 * stated at one end is read in the unit of the other, and a quantity stated at one is held in a plain one as written.
 */
export function unlikeEnds(model: Model, a: ElementId, b: ElementId): boolean {
  const states = (id: ElementId): boolean => {
    const f = model.get(id);
    return f !== undefined && hasStatedValue(model, f);
  };
  const carries = (from: ElementId, to: ElementId): boolean => convertInto(model, from, to, 1, true) !== undefined;
  const [there, back] = [carries(a, b), carries(b, a)];
  return !((there && back) || (there && states(a)) || (back && states(b)));
}

/** The literal value of a feature (`attrs.value`), or `undefined` if none/expr. */
function literalValueOf(feat: ElementRecord | undefined): unknown {
  if (!feat) return undefined;
  const raw = feat.attrs.value;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1);
  }
  // A self-contained literal expression (e.g. "5", "true") with no references.
  try {
    const r = evaluate(parseExpr(s), () => undefined);
    return 'value' in r ? r.value : undefined;
  } catch {
    return undefined;
  }
}
