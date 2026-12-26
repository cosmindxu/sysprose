/**
 * A value given by a path, read as the nested form the checks know.
 *
 * `part car : Vehicle { attribute :>> engine.mass = 100; }` redefines a feature chain (KerML §7.3.4.6, SysML v2 §7.6.6): the
 * car's engine has that mass, as in `part :>> engine { attribute :>> mass = 100; }`. The checks read values through the
 * features an element has and inherits, and a feature that redefines a chain is on neither line. So a check is handed a
 * READING of the model: a copy in which each such value stands in the nested form. The model itself, its text and the
 * digest a verdict is recorded over ({@link writtenModel}) stay as written, and a model without such a value is its own
 * reading: the same object, at no cost.
 *
 * Only what the two forms say alike is moved:
 *  - every step before the last is a part, an item or a port of multiplicity one, so the chain names one feature;
 *  - the value is a number or a boolean, for a name in it would be looked up from another place;
 *  - no other value is stated for the feature. The nested form overrides one it inherits; a redefinition of a chain does
 *    not (it is on no line of the step's type), so there the two would differ.
 * Any other value given by a path stays where it is, and the feature gets one no check can read ({@link UNREAD}) in the
 * nested place: read past, the type's own `mass default = 300` would answer for a car whose text says 100.
 */
import type { ElementId, ElementRecord } from '@core/index';
import { isUsage, Model } from '@core/index';
import { callsPutIn } from './calculation-calls';
import { isBindingEdge } from './connectors';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, inheritedNameClashes, redefinedBy, redefinedClosure } from './inheritance';

const STEP_KINDS: ReadonlySet<string> = new Set(['PartUsage', 'ItemUsage', 'PortUsage']);
/** What a step may say of itself without the two forms differing. */
const LEAF_ATTRS: ReadonlySet<string> = new Set(['value', 'valueText', 'unit', 'type', 'lineComments', 'visibility', 'keywordless']);
/** `attribute :>> engine.mass = 100;`, and `:>> engine.mass = 100;` with no keyword. */
const isLeaf = (e: ElementRecord): boolean => e.eClass === 'AttributeUsage' || (e.eClass === 'ReferenceUsage' && e.attrs.keywordless === true);

const readings = new WeakMap<Model, { rev: number; reading: Model }>();
const written = new WeakMap<Model, Model>();

/** The model `m` is a reading of, or `m` itself. */
export function writtenModel(m: Model): Model {
  return written.get(m) ?? m;
}

/** The element of the written model a finding about `id` in a reading of it stands at: itself, or what holds the step added. */
export function writtenElement(reading: Model, id: ElementId): ElementId {
  const m = writtenModel(reading);
  let at: ElementRecord | undefined = reading.get(id);
  while (at !== undefined && !m.has(at.id) && at.ownerId !== null) at = reading.get(at.ownerId);
  return at?.id ?? id;
}

/**
 * `model` with every value given by a path in its nested form and every call of its calculations put in
 * ({@link ./calculation-calls}), or `model` itself where there is neither.
 */
export function pathValuesNested(model: Model): Model {
  if (written.has(model)) return model;
  const hit = readings.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.reading;
  const reading = callsPutIn(read(model));
  readings.set(model, { rev: model.rev, reading });
  if (reading !== model) written.set(reading, model);
  return reading;
}

/**
 * The feature `owner` has itself that `leaf`, a value by a path in it, redefines in a part of it; `undefined` where it has
 * none. A part e of D with a part f of D in it: `:>> f.u = …` in e redefines D's u, which e has too, and stood there as e's
 * own `u`. What it says is of f's, so in the reading e's is left as it was.
 */
function ownOf(m: Model, leaf: ElementId, owner: ElementId): ElementRecord | undefined {
  const redefined = new Set(redefinedClosure(m, m.require(leaf)).map((g) => g.id));
  const has = generalizationsOf(m, owner).flatMap((g) => m.children(g.id));
  // One of another definition that has the same name is as much what `u` means in e.
  const name = effectiveNameOf(m, m.require(leaf));
  return has.find((f) => redefined.has(f.id)) ?? [...m.children(owner), ...has].find((f) => name !== undefined && f.declaredName === name && isUsage(f.eClass));
}

/** `bind u = z` in e, beside `:>> f.u = 5`, was taken to end at that value: it ends at `own`, the u e has itself. */
function endAtOwn(m: Model, leaf: ElementId, owner: ElementId, own: ElementRecord): void {
  const ends = [...m.all()].filter((e) => isBindingEdge(e) && (e.source?.includes(leaf) === true || e.target?.includes(leaf) === true));
  if (ends.length === 0) return;
  if (own.ownerId === owner) return moveEnds(m, ends, leaf, own.id);
  const id = `${owner}::path::own::${own.id}`;
  if (!m.has(id)) {
    m.create('AttributeUsage', { id, ownerId: owner, attrs: { implicit: true }, ...(own.declaredName === undefined ? {} : { declaredName: own.declaredName }) });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [own.id] });
  }
  moveEnds(m, ends, leaf, id);
}

function moveEnds(m: Model, edges: Iterable<ElementRecord>, from: ElementId, to: ElementId): void {
  const moved = (ids: readonly ElementId[] | undefined): ElementId[] | undefined => ids?.map((id) => (id === from ? to : id));
  for (const e of edges) m.update(e.id, { source: moved(e.source), target: moved(e.target) });
}

interface PathValue {
  leaf: ElementId;
  rel: ElementId;
  steps: string[];
  chain: string;
  /** Whether the leaf says no more than a plain value, so it can stand in the nested place itself. */
  plain: boolean;
}

function read(model: Model): Model {
  const paths = pathValuesOf(model);
  if (paths.length === 0) return model;
  const copy = model.clone();
  const nested: { p: PathValue; owner: ElementId; at: ElementId }[] = [];
  // One that finds no way yet is tried again after the others: `:>> e.w` past an e whose definition still has its own `:>> f.w`,
  // and with it two features w.
  const queue = generalsFirst(copy, paths);
  for (let left = queue.length; queue.length > 0; ) {
    const p = queue.shift()!;
    const owner = copy.require(p.leaf).ownerId!;
    const own = ownOf(copy, p.leaf, owner);
    if (own !== undefined) endAtOwn(copy, p.leaf, owner, own);
    const at = nest(copy, p);
    if (at === null && --left > 0) {
      queue.push(p);
      continue;
    }
    if (at !== null) left = queue.length;
    if (at !== undefined && at !== null) nested.push({ p, owner, at });
    if (at !== p.leaf && own !== undefined) copy.remove(p.rel);
  }
  for (const n of nested) settle(copy, n.p, n.owner, n.at);
  return copy;
}

function pathValuesOf(model: Model): PathValue[] {
  const out: PathValue[] = [];
  for (const rel of model.ofKind('Redefinition')) {
    if (rel.attrs.isLibrary === true) continue;
    const leaf = model.get((rel.source ?? [])[0] ?? '');
    if (leaf === undefined || !isLeaf(leaf) || leaf.ownerId === null || leaf.attrs.value === undefined) continue;
    const steps = typeof rel.attrs.chain === 'string' ? segmentsOf(rel.attrs.chain) : stepsDown(model, leaf.ownerId, rel.target?.[0]);
    if (steps === undefined) continue;
    out.push({ leaf: leaf.id, rel: rel.id, steps, chain: typeof rel.attrs.chain === 'string' ? rel.attrs.chain : steps.join('.'), plain: movable(model, leaf, rel) });
  }
  return out;
}

/**
 * The names from `owner` down to the feature `id` in a part of it, `undefined` where it is in none. A path that ends at a
 * feature the part declares itself (`part e { attribute z; } attribute :>> e.z = 5;`) names one feature of the model, and is
 * kept as a redefinition of that, with no chain.
 */
function stepsDown(model: Model, owner: ElementId, id: ElementId | undefined): string[] | undefined {
  const steps: string[] = [];
  let at = id === undefined ? undefined : model.get(id);
  for (; at !== undefined && at.id !== owner; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    const name = effectiveNameOf(model, at);
    if (name === undefined) return undefined;
    steps.unshift(name);
  }
  return at !== undefined && steps.length > 1 ? steps : undefined;
}

/** A general's paths before its special's, so the special's step is found on the general's. */
function generalsFirst(m: Model, paths: readonly PathValue[]): PathValue[] {
  const depth = (p: PathValue): number => generalizationsOf(m, m.require(p.leaf).ownerId!).length;
  return paths.map((p) => ({ p, d: depth(p) })).sort((a, b) => a.d - b.d).map((x) => x.p);
}

/** Is `leaf` an unnamed attribute that says no more than a plain value? */
function movable(model: Model, leaf: ElementRecord, rel: ElementRecord): boolean {
  if (leaf.declaredName !== undefined || leaf.declaredShortName !== undefined) return false;
  if (typeof leaf.attrs.value !== 'number' && typeof leaf.attrs.value !== 'boolean') return false;
  if (Object.entries(leaf.attrs).some(([k, v]) => v !== undefined && v !== false && !LEAF_ATTRS.has(k))) return false;
  return model.children(leaf.id).every((c) => c.id === rel.id || c.eClass === 'FeatureTyping');
}

/** `engine.'my mass'` as its names; `undefined` where the text is no plain path. */
function segmentsOf(chain: string): string[] | undefined {
  const text = chain.trim();
  if (!/^(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)(?:\s*\.\s*(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*))+$/.test(text)) return undefined;
  return (text.match(/'(?:\\.|[^'\\])*'|[A-Za-z_]\w*/g) ?? []).map((s) => (s.startsWith("'") ? s.slice(1, -1).replace(/\\(.)/g, '$1') : s));
}

/** The value of a feature no check may read: a name nothing has, so whatever needs it says so and is undecided. */
const UNREAD = (chain: string): string => `'the value given by the path ${chain.replace(/['\\]/g, '')}'`;

function setUnread(m: Model, id: ElementId, chain: string): void {
  m.setAttrs(id, { value: UNREAD(chain), valueText: undefined, unit: undefined, defaultValue: undefined });
}

/** The feature `scope` has under `name`, its own or inherited, the most specific; `undefined` where two answer. */
function featureNamed(m: Model, scope: ElementId, name: string): ElementRecord | undefined {
  if (inheritedNameClashes(m, scope).has(name)) return undefined;
  const hits = effectiveFeatures(m, scope).filter((f) => effectiveNameOf(m, f) === name && f.attrs.isLibrary !== true);
  const own = hits.filter((f) => f.ownerId === scope);
  return own.length === 1 ? own[0] : hits.length === 1 ? hits[0] : undefined;
}

/** Give the feature `p` names its value in the nested place; the feature there, `undefined` where that is taken, `null` where a step is not found. */
function nest(m: Model, p: PathValue): ElementId | null | undefined {
  let scope = m.require(p.leaf).ownerId!;
  let one = true;
  const added: ElementId[] = [];
  const giveUp = (): null => {
    for (const id of added.reverse()) m.remove(id);
    return null;
  };
  for (const name of p.steps.slice(0, -1)) {
    const step = featureNamed(m, scope, name);
    if (step === undefined) return giveUp();
    // Through a step of another kind (an action, a requirement) the value is not read, nor is it read past.
    one &&= STEP_KINDS.has(step.eClass) && isOne(m, step);
    if (step.ownerId === scope) {
      // The part a binding's end added on its way (`bind e.w = e.e.w`) is stated here: it holds a value now, which a proof reads.
      if (step.attrs.implicit === true) m.setAttrs(step.id, { implicit: undefined });
      scope = step.id;
      continue;
    }
    const id = `${scope}::path::${step.id}`;
    m.create(STEP_KINDS.has(step.eClass) ? step.eClass : 'ReferenceUsage', { id, ownerId: scope, attrs: step.attrs.isRef === true ? { isRef: true } : {} });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [step.id] });
    land(m, id, step.id, scope);
    added.push(id);
    scope = id;
  }
  let target = featureNamed(m, scope, p.steps[p.steps.length - 1]!);
  if (target === undefined || target.eClass !== 'AttributeUsage' || target.id === p.leaf) return giveUp();
  if (p.plain && one && target.ownerId === scope) target = pastEndCopy(m, target, p.leaf) ?? target;
  if (target.ownerId === scope && p.plain && one && ![target, ...redefinedClosure(m, target)].some((g) => g.attrs.value !== undefined)) {
    // The part has a feature of that name and says nothing of its value (`part e { attribute z; }`): this is it.
    const { value, valueText, unit } = m.require(p.leaf).attrs;
    m.setAttrs(target.id, { value, ...(valueText === undefined ? {} : { valueText }), ...(unit === undefined ? {} : { unit }) });
    m.remove(p.rel);
    return target.id;
  }
  if (target.ownerId === scope) {
    // The place is taken: a second value for it, whichever is written first, and neither is read.
    setUnread(m, target.id, p.chain);
    return undefined;
  }
  if (p.plain && one) {
    m.reparent(p.leaf, scope);
    m.update(p.rel, { target: [target.id] });
    m.setAttrs(p.rel, { chain: undefined });
    land(m, p.leaf, target.id, scope);
    return p.leaf;
  }
  const id = `${scope}::path::${target.id}`;
  m.create('AttributeUsage', { id, ownerId: scope, attrs: { value: UNREAD(p.chain) } });
  m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [target.id] });
  land(m, id, target.id, scope);
  return id;
}

/**
 * Let what redefines `was` in a part that specialises `scope` redefine `id`, the feature now between the two, as the text
 * would have it: `part e : V` with `bind x = e.f.w` has a copy of f's w that redefined D's, and past the `:>> f.w = 2` of V
 * it read what D says of w.
 */
function land(m: Model, id: ElementId, was: ElementId, scope: ElementId): void {
  for (const r of m.ofKind('Redefinition')) {
    const f = r.target?.includes(was) === true ? m.get(r.source?.[0] ?? '') : undefined;
    if (f === undefined || f.id === id || f.ownerId === null || f.ownerId === scope) continue;
    const over = [...generalizationsOf(m, f.ownerId), ...redefinedClosure(m, m.require(f.ownerId))];
    if (over.some((g) => g.id === scope)) m.update(r.id, { target: r.target!.map((t) => (t === was ? id : t)) });
  }
}

/**
 * The feature a binding's end copy stands for, with the copy gone and the binding ending at `leaf`; `undefined` where `f`
 * is no such copy. `bind x = e.w` puts a `w` of its own in e for the binding to end at, which says nothing of e's w: a
 * value there is no second one, and in the nested form the binding ends at the feature that has it.
 */
function pastEndCopy(m: Model, f: ElementRecord, leaf: ElementId): ElementRecord | undefined {
  const general = f.attrs.implicit === true && f.attrs.value === undefined ? redefinedBy(m, f)[0] : undefined;
  if (general === undefined) return undefined;
  moveEnds(m, [...m.all()].filter((e) => e.ownerId !== f.id && (e.source?.includes(f.id) === true || e.target?.includes(f.id) === true)), f.id, leaf);
  m.remove(f.id);
  return general;
}

/** Where another value is stated for the feature `at`, above or below it, the lower one is not read. */
function settle(m: Model, p: PathValue, owner: ElementId, at: ElementId): void {
  const line = (f: ElementRecord): ElementId[] => [f.id, ...redefinedClosure(m, f).map((g) => g.id)];
  const meets = (a: ElementRecord, b: ElementRecord): boolean => {
    const of = new Set(line(a));
    return line(b).some((id) => of.has(id));
  };
  const self = m.require(at);
  if (redefinedClosure(m, self).some((g) => g.attrs.value !== undefined)) setUnread(m, at, p.chain);
  const step = m.require(self.ownerId!);
  const above = new Set(generalizationsOf(m, owner).map((g) => g.id));
  for (const f of m.ofKind('AttributeUsage', 'ReferenceUsage')) {
    if (f.id === at || f.id === p.leaf || f.attrs.value === undefined || f.ownerId === null || f.attrs.isLibrary === true || !meets(self, f)) continue;
    const holder = m.require(f.ownerId);
    if (!meets(step, holder)) continue;
    const homes = m.ancestors(f.id).map((a) => a.id);
    if (homes.some((h) => above.has(h))) setUnread(m, at, p.chain);
    else if (homes.some((h) => h !== owner && generalizationsOf(m, h).some((g) => g.id === owner))) setUnread(m, f.id, p.chain);
  }
}

/** Is `step` a part, item or port the model has exactly one of, and says no value for? */
function isOne(m: Model, step: ElementRecord): boolean {
  if (step.attrs.isEnd === true) return false;
  for (const g of [step, ...redefinedClosure(m, step)]) {
    if (g.attrs.value !== undefined || g.attrs.isVariation === true || g.attrs.isVariant === true || g.attrs.isDerived === true) return false;
    const many = g.attrs.multiplicity;
    if (many !== undefined && !/^\s*\[?\s*1\s*(?:\.\.\s*1\s*)?\]?\s*$/.test(String(many))) return false;
    // A step that subsets another takes its number from there.
    if (redefinedBy(m, g).length === 0 && m.relationshipsFrom(g.id).some((r) => r.eClass === 'Subsetting' || r.eClass === 'ReferenceSubsetting')) return false;
  }
  return true;
}
