/**
 * The ends of a connection's definition, and what each usage of it connects to them.
 *
 * An end of a connection is the feature it is connected to (KerML 7.4.6, SysML v2 7.13.2): over `interface def Fasten { end
 * nut : NutPort; … }`, the `nut` of `interface i : Fasten connect w.n to h.s;` is w's n, with the values stated there. The
 * definition says only what every end has.
 *
 * So in the READING the checks are handed ({@link ./path-values}) each usage says it as a part would: per connected end, a
 * reference that redefines the end with the connected path as its value (`ref port :>> nut = w.n;`). What a relation over
 * the ends is in that usage is then read like any other in an instance. Where the text does not say which one feature an
 * end is, or says it in a way this does not follow, the reference holds the reason in place of a path
 * ({@link endUnread}), and every relation through it is undecided with that reason. So it does for an end of a definition's
 * connection that a usage or a special of that definition has otherwise ({@link endsReadOtherwise}). Ends no text reads get
 * none, so most models are their own reading.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition, isSpecialization, isUsage, refSegments } from '@core/index';
import { isGivenNearer, resolveFullName } from './bind';
import { typeOf } from './calculation-kinds';
import { referenceRefusal, valuesNobodyGives } from './defining-equation';
import { isKindOf } from './metaclasses';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, isEmptyCopy, isParameter, redefinedClosure } from './inheritance';
import { featureNamed, land, leaveUnread, segmentsOf, STEP_KINDS, valuesBelow, withholdBelow } from './path-values';
import { resolveName } from './resolve-names';

/** A usage that has ends: a connection, an interface, a flow, an allocation, a binding, or one kept as written. */
export interface UsageWithEnds {
  usage: ElementRecord;
  /** What it is one of, the nearest first, without the library's. */
  generals: ElementRecord[];
  /** Its own ends, then every end of what it is one of; one that another redefines among them. */
  ends: ElementRecord[];
  /** Its text is kept and not read (`allocation al : A { end a ::> x; … }`). */
  kept?: true;
}

const isEnd = (e: ElementRecord): boolean => e.attrs.isEnd === true && e.attrs.isLibrary !== true;

/** The ends the element `owner` declares itself, in order. */
export const ownEnds = (model: Model, owner: ElementId): ElementRecord[] => model.children(owner).filter(isEnd);

/** The definitions a flow or an allocation written with its two ends names: it is a relationship, and is typed by no edge. */
function namedDefinitions(model: Model, el: ElementRecord): ElementRecord[] {
  if (typeof el.attrs.definedBy !== 'string') return [];
  return el.attrs.definedBy.split(', ').flatMap((name) => definitionNamed(model, el.ownerId, name) ?? []);
}

/** The definition `name` names in `from` or around it. */
function definitionNamed(model: Model, from: ElementId | null, name: string): ElementRecord | undefined {
  for (let scope = from; ; scope = model.get(scope)?.ownerId ?? null) {
    const hit = resolveName(model, scope, name);
    if (hit !== undefined && isDefinition(hit.eClass)) return hit;
    if (scope === null) return undefined;
  }
}

/** Every usage of `model` that has ends of its own or of a definition of the model. */
export function usagesWithEnds(model: Model): UsageWithEnds[] {
  const hit = USAGES.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.usages;
  const usages = usagesUncached(model);
  USAGES.set(model, { rev: model.rev, usages });
  return usages;
}

const USAGES = new WeakMap<Model, { rev: number; usages: UsageWithEnds[] }>();

function usagesUncached(model: Model): UsageWithEnds[] {
  const byOwner = new Map<ElementId, ElementRecord[]>();
  for (const e of model.all()) {
    if (!isEnd(e) || e.ownerId === null) continue;
    byOwner.set(e.ownerId, [...(byOwner.get(e.ownerId) ?? []), e]);
  }
  if (byOwner.size === 0) return [];
  const definitions = [...byOwner.keys()].flatMap((id) => model.get(id) ?? []).filter((d) => isDefinition(d.eClass));
  const out: UsageWithEnds[] = [];
  for (const usage of model.all()) {
    if (usage.attrs.isLibrary === true || usage.ownerId === null || isDefinition(usage.eClass) || usage.attrs.relationOf !== undefined) continue;
    // A subject, or another parameter, stands for what is given for it, and connects nothing itself: it reads as its definition does.
    if (isParameter(usage)) continue;
    const text = usage.attrs.unparsedText;
    if (typeof text === 'string') {
      // What it connects is not read, so of a definition its text names no end is.
      const words = new Set(text.match(/[\p{L}_][\p{L}\p{N}_]*|'(?:\\.|[^'\\])*'/gu) ?? []);
      const far = new Set([...text.matchAll(/::\s*(?:'((?:\\.|[^'\\])*)'|([\p{L}_][\p{L}\p{N}_]*))/gu)].map((m) => m[1] ?? m[2]));
      const named = definitions.filter((d) => {
        if (d.declaredName === undefined || !(words.has(d.declaredName) || words.has(`'${d.declaredName}'`))) return false;
        // Another of that name than the one it has there is not the one meant, unless the name is written after another.
        const here = far.has(d.declaredName) ? undefined : definitionNamed(model, usage.ownerId, d.declaredName);
        return here === undefined || here.id === d.id;
      });
      const generals = named.flatMap((d) => [d, ...generalizationsOf(model, d.id)]).filter((g) => g.attrs.isLibrary !== true);
      const ends = generals.flatMap((g) => byOwner.get(g.id) ?? []);
      if (ends.length > 0) out.push({ usage, generals, ends, kept: true });
      continue;
    }
    const generals = [
      ...new Map(
        [...generalizationsOf(model, usage.id), ...namedDefinitions(model, usage).flatMap((d) => [d, ...generalizationsOf(model, d.id)])]
          .filter((g) => g.attrs.isLibrary !== true)
          .map((g) => [g.id, g] as const),
      ).values(),
    ];
    const ends = [usage, ...generals].flatMap((g) => byOwner.get(g.id) ?? []);
    if (ends.length > 0) out.push({ usage, generals, ends });
  }
  return out;
}

/** Does `u` name a feature it connects, or have one from what it is one of? */
const connects = (model: Model, u: UsageWithEnds): boolean =>
  [u.usage, ...u.generals.filter((g) => !isDefinition(g.eClass))].some(
    (c) => (c.source?.length ?? 0) > 0 || (c.target?.length ?? 0) > 0 || ownEnds(model, c.id).some((e) => model.relationshipsFrom(e.id).some((r) => r.eClass === 'ReferenceSubsetting')),
  );

/** Why no relation is read through the end `name` of `where`, which the usage `u` has. */
export function endUnreadBecause(model: Model, u: UsageWithEnds, name: string, where: string): string {
  if (u.kept === true) return `what \`${String(u.usage.attrs.unparsedText).replace(/\s+/g, ' ').trim()}\` connects to the end \`${name}\` of ${where} is kept as written and not read`;
  const usage = effectiveNameOf(model, u.usage) ?? `«${u.usage.eClass}»`;
  return connects(model, u)
    ? `\`${usage}\` connects features to the end \`${name}\` of ${where}: the end is the feature it is connected to, which may state what the end's type does not, and this tool does not read which one that is`
    : `\`${usage}\` has the end \`${name}\` of ${where} and connects no feature to it, so the text does not say what the end is`;
}

/* ── The reading: a reference per connected end ───────────────────────────────────────────────────────────────────── */

/** What the reading leaves the end `f` unread for, where it is a reference put there; `undefined` for any other feature. */
export const endUnread = (f: ElementRecord): string | undefined => (typeof f.attrs.endUnread === 'string' ? f.attrs.endUnread : undefined);

/** The values below an end that is taken back that nobody gives, by their names there ({@link takeEndBack}). */
export const endValuesToGive = (f: ElementRecord): readonly string[] => (Array.isArray(f.attrs.endValuesToGive) ? (f.attrs.endValuesToGive as string[]) : []);

/** Is `f` an end the reading gives the feature it is connected to? What that is stands in place of what a general connects it to. */
export const isConnectedEnd = (f: ElementRecord): boolean => typeof f.attrs.connectedEnd === 'string';

/** Is the value of `f` one the reading gives for the ends of a connection: which feature an end is, or why it is not read? The text states none there. */
export const isValueForEnds = (f: ElementRecord): boolean => isAddedForEnds(f) || isConnectedEnd(f) || endUnread(f) !== undefined;

/** What the reading leaves the value of `f` unread for, where a connection says another or a further one of it ({@link saidThroughEnds}). */
export const heldBack = (f: ElementRecord): string | undefined => (typeof f.attrs.heldBack === 'string' ? f.attrs.heldBack : undefined);

/** Is `f` an end that is connected to an attribute, so that it has a value itself? */
export const isEndOfAttribute = (model: Model, f: ElementRecord): boolean =>
  isConnectedEnd(f) && endUnread(f) === undefined && isKindOf(model.get(f.attrs.connectedEnd as ElementId)?.eClass ?? '', 'AttributeUsage');

const BINDING = 'BindingConnectorAsUsage';

/** The usages from the outermost one around the feature `id` down to it. */
function usagesDownTo(model: Model, id: ElementId): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (let f = model.get(id); f !== undefined && isUsage(f.eClass); f = f.ownerId === null ? undefined : model.get(f.ownerId)) out.unshift(f);
  return out;
}

/** Is `e` an element the reading adds for the ends of a connection? The model as written has none of them, and no report shows one. */
export const isAddedForEnds = (e: ElementRecord): boolean => e.attrs.addedForEnds !== undefined;

/**
 * The reading `model` with each relationship that has a usage in its place ({@link putIn}) in its own place again, and no usage
 * in it; `model` where it has none. For a report on what flows and allocations join: they carry one another there, and what is
 * written in one is in it. An end of one is then not read, and no value through it.
 */
export function relationsPutBack(model: Model): Model {
  const relations = [...model.all()].filter((e) => e.attrs.relationOf !== undefined);
  if (relations.length === 0) return model;
  const m = model.clone();
  for (const relation of relations) {
    const { eClass, source, target, attrs } = relation;
    const usage = stoodInFor(relation);
    for (const c of m.children(usage)) if (c.attrs.addedForEnds === usage) m.remove(c.id);
    m.update(usage, { eClass, ...(source && { source }), ...(target && { target }), attrs: { ...attrs, relationOf: undefined } as unknown as Record<string, AttrValue> });
    m.remove(relation.id);
  }
  return m;
}

/** The element of the written model that `e` stands for: the usage whose relationship it is, or itself. */
export const stoodInFor = (e: ElementRecord): ElementId => (typeof e.attrs.relationOf === 'string' ? e.attrs.relationOf : e.id);

/** Is the end `end` of `u` given a value, or a reason it has none, in the reading `model`? */
export function endIsRead(model: Model, u: UsageWithEnds, end: ElementRecord): boolean {
  const holders = [u.usage, ...u.generals.filter((g) => !isDefinition(g.eClass))];
  const states = (f: ElementRecord): boolean => (f.attrs.value !== undefined || f.attrs.endUnread !== undefined) && (f.id === end.id || redefinedClosure(model, f).some((g) => g.id === end.id));
  return holders.some((h) => model.children(h.id).some(states));
}

/** One end by its place: what declares it, the most specific first, each redefined by the one before. */
type Place = ElementRecord[];
type Places = { places: Place[] } | { why: string };

/**
 * The ends of `owner` in order. An end redefines the general's end at the same place (KerML checkFeatureEndRedefinition), so
 * one that names another than that is two ends at once, and which was meant is not guessed.
 */
function placesOf(model: Model, owner: ElementRecord, named: readonly ElementRecord[] = []): Places {
  const direct = [...model.typesOf(owner.id), ...named].filter((g) => g.attrs.isLibrary !== true && g.id !== owner.id);
  const above = direct.filter((g) => !direct.some((h) => h.id !== g.id && generalizationsOf(model, h.id).some((x) => x.id === g.id)));
  const lists: Place[][] = [];
  for (const g of above) {
    if (generalizationsOf(model, g.id).some((x) => x.id === owner.id)) return { why: 'it specialises itself' };
    const of = placesOf(model, g);
    if ('why' in of) return of;
    if (of.places.length > 0) lists.push(of.places);
  }
  if (lists.length > 1) return { why: 'it has the ends of more than one definition' };
  const general = lists[0] ?? [];
  const own = ownEnds(model, owner.id);
  const places: Place[] = [];
  for (const [i, end] of own.entries()) {
    const over = new Set(redefinedClosure(model, end).map((g) => g.id));
    const says = general.findIndex((p) => p.some((g) => over.has(g.id)));
    const name = end.declaredName;
    const by = says >= 0 ? says : name === undefined ? -1 : general.findIndex((p) => p.some((g) => effectiveNameOf(model, g) === name));
    if (by >= 0 && by !== i) return { why: `the ends are written in another order than ${effectiveNameOf(model, above[0]!) ?? 'its definition'} has them` };
    places.push([end, ...(general[i] ?? [])]);
  }
  return { places: [...places, ...general.slice(own.length)] };
}

/** A path from the owner of a usage to the feature an end is connected to. */
interface Connected { path: string; to: ElementId; /** What the first name of the path means, where the path is not as it is written. */ head?: ElementId; }

/**
 * `lamp.i`, and which lamp, for the `P::Fast::lamp.i` of a connection in P::Fast: Save writes a path so where a general has a feature of
 * the first name too. What the names mean is resolved, as the loader does it, and not compared as text.
 */
function fromHere(model: Model, u: ElementRecord, chain: string): Omit<Connected, 'to'> {
  const steps = [''];
  for (const s of chain.match(/'(?:[^'\\]|\\[^])*'|[^'.]+|\./g) ?? []) {
    if (s === '.') steps.push('');
    else steps[steps.length - 1] += s;
  }
  const around = new Set(model.ancestors(u.id).map((a) => a.id));
  let meant = resolveFullName(model, steps[0]!, u.ownerId);
  if (meant === undefined) return { path: chain };
  // One name may be of an import or an alias here, too, where something further out has a feature of that name.
  if (!around.has(meant.id) && refSegments(steps[0]!).length < 2) return { path: chain, head: meant.id };
  let below = 1;
  // `P::hot.lamp.i` within hot starts with what is around the connection, too.
  for (; around.has(meant.id) && below < steps.length; below++) {
    const next: ElementRecord | undefined = featureNamed(model, meant.id, namesOf(steps[below]!)?.[0] ?? '');
    if (next === undefined) return { path: chain };
    meant = next;
  }
  return { path: [quote(effectiveNameOf(model, meant) ?? ''), ...steps.slice(below)].join('.'), head: meant.id };
}

/** What `u` itself connects to the end at each place; an empty list where it connects nothing there. */
function connectedBy(model: Model, u: ElementRecord, places: readonly Place[]): { at: Connected[][] } | { why: string } {
  const spelled = (to: ElementId, chain: unknown): Connected => ({ to, ...(typeof chain === 'string' && chain.includes('.') ? fromHere(model, u, chain) : pathDown(model, u, to)) });
  if (u.attrs.sourceRef !== undefined || u.attrs.targetRef !== undefined) return { why: `the model has nothing under the name \`${String(u.attrs.sourceRef ?? u.attrs.targetRef)}\`` };
  const at: Connected[][] = places.map(() => []);
  const own = ownEnds(model, u.id);
  const pair = [u.source, u.target].map((ids) => ids ?? []);
  const inherits = u.attrs.endsInherited !== undefined;
  if (own.length > 0) {
    if (pair.some((ids) => ids.length > 0) && u.attrs.bodyEnds !== true) return { why: 'ends are written both beside it and in its body' };
    for (const [i, end] of own.entries()) {
      const rels = model.relationshipsFrom(end.id);
      const refs = rels.filter((r) => r.eClass === 'ReferenceSubsetting' || r.eClass === 'Subsetting');
      for (const r of refs) for (const t of r.target ?? []) if (model.has(t)) at[i]?.push(spelled(t, r.attrs.chain));
    }
    return { at };
  }
  if (inherits || pair.every((ids) => ids.length === 0)) return { at };
  if (pair.some((ids) => ids.length !== 1) || places.length < 2) return { why: 'this tool does not read how it writes its ends' };
  for (const [i, name] of [u.attrs.sourceEndName, u.attrs.targetEndName].entries()) {
    if (typeof name === 'string') {
      const by = places.findIndex((p) => p.some((g) => effectiveNameOf(model, g) === name));
      if (by >= 0 && by !== i) return { why: 'the ends are written in another order than its definition has them' };
    }
    // Written through an end of the connection around it (`a.p` for the p of what its end a is), it is kept as that feature, and the text beside it.
    at[i]!.push(spelled(pair[i]![0]!, i === 0 ? (u.attrs.sourceByEnd ?? u.attrs.sourceChain) : (u.attrs.targetByEnd ?? u.attrs.targetChain)));
  }
  return { at };
}

/**
 * What the connection `usage` itself connects at each of its ends, for a report on what a connection joins: the features that
 * declare the end, the most specific first, what is connected there, and the path to it from where the connection is written.
 * Or why that is not known: of ends that are written in another order than its definition has them, say, which is which is not
 * guessed.
 */
export function connectedAtPlaces(model: Model, usage: ElementRecord): { places: { end: readonly ElementRecord[]; to: readonly ElementId[]; by: readonly string[] }[] } | { why: string } {
  if (usage.attrs.unparsedText !== undefined) return { why: 'it is kept as written and not read' };
  const of = placesOf(model, usage, namedDefinitions(model, usage));
  if ('why' in of) return of;
  const by = connectedBy(model, usage, of.places);
  return 'why' in by ? by : { places: of.places.map((end, i) => ({ end, to: by.at[i]!.map((c) => c.to), by: by.at[i]!.map((c) => c.path) })) };
}

/** `w.n` for the n of the part w beside `u`: a path that ends at a feature of one part of the model is kept as that feature alone. */
function pathDown(model: Model, u: ElementRecord, to: ElementId): Omit<Connected, 'to'> {
  const around = new Set(model.ancestors(u.id).map((a) => a.id));
  const names: string[] = [];
  let head = to;
  for (let at = model.get(to); at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    head = at.id;
    names.unshift(quote(effectiveNameOf(model, at) ?? ''));
    // One of a general of what is around `u` is had by its name there.
    if (at.ownerId === null || around.has(at.ownerId) || [...around].some((a) => generalizationsOf(model, a).some((g) => g.id === at!.ownerId))) break;
  }
  return { path: names.join('.'), head };
}

const quote = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replace(/(['\\])/g, '\\$1')}'`);

/** What an end of a usage is connected to, where the walk of a path comes to one. */
type FollowEnd = (usage: ElementId, end: ElementRecord) => ElementRecord | undefined;

/** The names of a path, one or more. */
const namesOf = (path: string): string[] | undefined => segmentsOf(path) ?? (/^(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)$/.test(path) ? [path.replace(/^'|'$/g, '').replace(/\\(.)/g, '$1')] : undefined);

/**
 * The features on the way from where `u` is written to what the path names, the last of them that; `undefined` where it leads
 * elsewhere. An end on the way is the feature it is connected to there: the q of `a.q` in an interface whose end a is a port p.
 */
function stepsTo(model: Model, u: ElementRecord, c: Connected, follow: FollowEnd): ElementRecord[] | undefined {
  const names = namesOf(c.path);
  if (names === undefined) return undefined;
  const line = (f: ElementRecord): ElementId[] => [f.id, ...redefinedClosure(model, f).map((g) => g.id)];
  for (let scope = u.ownerId; scope !== null; scope = model.get(scope)?.ownerId ?? null) {
    const head = featureNamed(model, scope, names[0]!);
    if (head === undefined) continue;
    // `P::lamp.i` beside a lamp here is not of that one.
    if (c.head !== undefined && !line(head).includes(c.head)) return undefined;
    const steps = [follow(scope, head) ?? head];
    for (const name of names.slice(1)) {
      const before = steps[steps.length - 1]!;
      const next = featureNamed(model, before.id, name);
      if (next === undefined) return undefined;
      steps.push(follow(before.id, next) ?? next);
    }
    const last = steps[steps.length - 1]!;
    const to = model.require(c.to);
    // The loader ends some paths at a copy it makes below the end itself, which stands for the feature of that name.
    const isIt = line(last).includes(c.to) || line(to).includes(last.id) || (to.attrs.implicit === true && line(to).some((id) => line(last).includes(id)));
    return isIt ? steps : undefined;
  }
  return undefined;
}

/** May there be none of `u`: a lower bound of 0, its own or of what it redefines or subsets? One not written as a number is not known. */
function maybeNone(model: Model, u: ElementRecord): boolean {
  for (const g of [u, ...generalizationsOf(model, u.id)]) {
    if (!isUsage(g.eClass)) continue;
    const many = g.attrs.multiplicity;
    if (many !== undefined) return !/^\s*\[?\s*0*[1-9]\d*\b/.test(String(many));
  }
  return false;
}

/** Why an end is not read that a variation is on the way to: ./variability reads it, where a configuration selects a variant. */
export const DECIDED_BY_VARIATION = 'a variation decides what it is connected to';
const isVaried = (e: ElementRecord): boolean => e.attrs.isVariation === true || e.attrs.isVariant === true;

/** Does `f`, or a feature of it, state a value below what `than` has too? */
function states(model: Model, f: ElementRecord, depth = 0): boolean {
  return effectiveFeatures(model, f.id).some((g) => g.attrs.isLibrary !== true && isUsage(g.eClass) && (g.attrs.value !== undefined || (depth < 6 && states(model, g, depth + 1))));
}

/** Why the feature `to` does not say all the end is; `undefined` where the end's own declarations add no value. */
function saysMore(model: Model, place: Place, to: ElementRecord): string | undefined {
  const of = new Set([to.id, ...generalizationsOf(model, to.id).map((g) => g.id)]);
  for (const end of place) {
    if (end.attrs.value !== undefined) return 'the end is given a value as well';
    if (model.children(end.id).some((f) => isUsage(f.eClass) && f.attrs.isLibrary !== true && !isEmptyCopy(model, f) && (f.attrs.value !== undefined || states(model, f)))) return 'the end states values of its own beside those of what it is connected to';
    for (const t of model.typesOf(end.id)) if (isDefinition(t.eClass) && t.attrs.isLibrary !== true && !of.has(t.id) && states(model, t)) return `what it is connected to is not declared to be a ${effectiveNameOf(model, t) ?? 'thing of its type'}`;
  }
  return undefined;
}

/* ── What a connection says of the features it connects ────────────────────────────────────────────────────────────── */

/** A feature by where it is had: `path` below `from`. */
interface Below { from: ElementId; path: readonly string[] }

/** What is said of an end, `path` below it: a binding (`by`) joins the feature there with `other`, or the end (`by`) has the value of `value` there. */
interface SaidOfEnd { path: readonly string[]; by: ElementRecord; other?: Below; value?: ElementRecord }

/** A value that is not read, as a connection says another or a further one of it. */
interface Held extends Below { usage: ElementRecord; because: string }

/** The features a usage connects to one of its ends, by what stands for the end there, the most specific first. */
interface ConnectedAt { ends: ElementRecord[]; ports: Below[] }

const featureAt = (model: Model, { from, path }: Below): ElementRecord | undefined =>
  path.reduce<ElementRecord | undefined>((f, name) => (f === undefined ? f : featureNamed(model, f.id, name)), model.get(from));

/** What states the value of `f`: itself, or the nearest it redefines. */
const statedBy = (model: Model, f: ElementRecord): ElementRecord | undefined => [f, ...redefinedClosure(model, f)].find((g) => g.attrs.value !== undefined);

const sameNumber = (a: ElementRecord, b: ElementRecord): boolean => a === b || (typeof a.attrs.value !== 'string' && a.attrs.value === b.attrs.value && a.attrs.unit === b.attrs.unit);

/** The path to `f` itself and to each feature below it that has a value. */
function valuedBelow(model: Model, f: ElementRecord, path: readonly string[] = [], on: readonly ElementId[] = []): string[][] {
  const here = statedBy(model, f) === undefined ? [] : [[...path]];
  if (path.length > 8 || on.includes(f.id)) return here;
  const below = effectiveFeatures(model, f.id).filter((g) => isUsage(g.eClass) && g.attrs.isLibrary !== true);
  return [...here, ...below.flatMap((g) => valuedBelow(model, g, [...path, effectiveNameOf(model, g) ?? ''], [...on, f.id]))].filter((p) => !p.includes(''));
}

/** Where `names`, written in `owner`, lead: from the feature of the first name, in `owner` or around it. */
function startOf(model: Model, owner: ElementId | null, names: readonly string[] | undefined): Below | undefined {
  for (let scope = owner; names !== undefined && scope !== null; scope = model.get(scope)?.ownerId ?? null) {
    const head = featureNamed(model, scope, names[0]!);
    if (head !== undefined && !isGivenNearer(model, owner!, names[0]!, scope, head.id)) return { from: head.id, path: names.slice(1) };
    if (head !== undefined) break;
  }
  // What an import or an alias gives is read on from the feature it means.
  const meant = names === undefined || owner === null ? undefined : resolveFullName(model, /^[A-Za-z_]\w*$/.test(names[0]!) ? names[0]! : `'${names[0]!.replace(/(['\\])/g, '\\$1')}'`, owner);
  return meant !== undefined && isUsage(meant.eClass) && meant.attrs.isLibrary !== true ? { from: meant.id, path: names!.slice(1) } : undefined;
}

/** What `usage` itself connects, whichever end it is for. */
function connectedAnywhere(model: Model, usage: ElementRecord): Connected[] {
  const refs = ownEnds(model, usage.id).flatMap((e) => model.relationshipsFrom(e.id)).filter((r) => r.eClass === 'ReferenceSubsetting' || r.eClass === 'Subsetting');
  return [...(usage.source ?? []), ...(usage.target ?? []), ...refs.flatMap((r) => r.target ?? [])].filter((id) => model.has(id)).map((to) => ({ to, ...pathDown(model, usage, to) }));
}

/** The features `u` connects to each of its ends, itself or by what it is one of: all it connects to each, where which is which is not known. */
function connectedAt(model: Model, u: UsageWithEnds, follow: FollowEnd): ConnectedAt[] {
  const { usage } = u;
  if (u.kept === true) {
    // Of a text that is not read, whatever it names may be what it connects.
    const paths = String(usage.attrs.unparsedText).match(/(?:[\p{L}_][\p{L}\p{N}_]*|'(?:\\.|[^'\\])*')(?:\s*\.\s*(?:[\p{L}_][\p{L}\p{N}_]*|'(?:\\.|[^'\\])*'))*/gu) ?? [];
    const ports = paths.flatMap((path) => startOf(model, usage.ownerId, namesOf(path)) ?? []).filter((p) => p.from !== usage.id);
    return u.ends.map((e) => ({ ends: [e], ports }));
  }
  const of = placesOf(model, usage, namedDefinitions(model, usage));
  const places = 'why' in of ? u.ends.map((e): Place => [e]) : of.places;
  const lines = [usage, ...u.generals.filter((g) => !isDefinition(g.eClass))].map((g) => {
    const by = connectedBy(model, g, places);
    return { g, by: 'why' in of || 'why' in by ? places.map(() => connectedAnywhere(model, g)) : by.at };
  });
  const own = model.children(usage.id).filter((f) => isUsage(f.eClass));
  return places.map((place, i) => {
    const line = lines.find(({ by }) => by[i]!.length > 0);
    const ends = [...own.filter((f) => !place.includes(f) && redefinedClosure(model, f).some((g) => place.includes(g))), ...place];
    return { ends, ports: line === undefined ? [] : line.by[i]!.flatMap((c) => alsoOf(model, portOf(model, line.g, c, follow))) };
  });
}

/** Where the feature `c` is had that `u` connects: from the last end on its way that is another feature, or from its first name. */
function portOf(model: Model, u: ElementRecord, c: Connected, follow: FollowEnd): Below {
  const past = new Set<ElementRecord>();
  const steps = stepsTo(model, u, c, (usage, end) => {
    const to = follow(usage, end);
    if (to !== undefined) past.add(to);
    return to;
  });
  if (steps === undefined) return { from: c.to, path: [] };
  const from = Math.max(0, steps.map((f) => past.has(f)).lastIndexOf(true));
  return { from: steps[from]!.id, path: namesOf(c.path)!.slice(from + 1) };
}

/** `port`, and the features it is another name of: what a reference names, and what a binding makes it one with. */
function alsoOf(model: Model, port: Below): Below[] {
  const out = [port];
  for (const p of out) {
    const f = featureAt(model, p);
    if (f === undefined || out.length > 8) continue;
    const { value } = f.attrs;
    const bound = model.edgesOf(f.id).filter((e) => e.eClass === BINDING).flatMap((e) => [...(e.source ?? []), ...(e.target ?? [])]);
    const also = [typeof value === 'string' && isUsage(f.eClass) && f.eClass !== 'AttributeUsage' ? startOf(model, f.ownerId, namesOf(value)) : undefined, ...bound.map((id): Below => ({ from: id, path: [] }))];
    for (const x of also) if (x !== undefined && featureAt(model, x) !== undefined && !out.some((y) => featureAt(model, y) === featureAt(model, x))) out.push(x);
  }
  return out;
}

/**
 * The values that a connection says more of. An end is the feature it is connected to, so what is said of the end is said of
 * that feature: by a binding (`bind a.dia = b.dia;` in an interface definition, or `bind a = b;`), and by a value that the end
 * states itself (`end b : NP { attribute :>> dia = 7.0; }`). A default gives way to it and a stated value may be contradicted
 * by it, and neither is seen where the feature is read by its own name: its value is then not read there. One that is stated
 * stays beside a default and beside the same number.
 */
function saidThroughEnds(model: Model, follow: FollowEnd): Held[] {
  const usages = usagesWithEnds(model);
  if (usages.length === 0) return [];
  const said = new Map<ElementId, SaidOfEnd[]>();
  const say = (end: ElementId, what: SaidOfEnd): void => void said.set(end, [...(said.get(end) ?? []), what]);
  const nameOf = (f: ElementRecord): string => effectiveNameOf(model, f) ?? '';
  const endIn = (steps: readonly ElementRecord[]): number => steps.findIndex((f) => [f, ...redefinedClosure(model, f)].some(isEnd));
  for (const b of model.ofKind(BINDING)) {
    const sides = [b.source?.[0], b.target?.[0]].map((id) => (id === undefined ? [] : usagesDownTo(model, id)));
    const below = (steps: readonly ElementRecord[]): Below | undefined => {
      const from = steps[Math.max(0, endIn(steps))];
      return from && { from: from.id, path: steps.slice(steps.indexOf(from) + 1).map(nameOf) };
    };
    for (const [i, steps] of sides.entries()) {
      const end = steps[endIn(steps)];
      // One that names an end of one usage is read as a binding of the feature that end is, where the end is read.
      const its = end === undefined ? undefined : [end, ...redefinedClosure(model, end)].find(isEnd);
      if (end === undefined || (end !== its && follow(end.ownerId!, its!) !== undefined)) continue;
      say(end.id, { path: below(steps)!.path, by: b, other: below(sides[1 - i]!) });
    }
  }
  const within = new Map<ElementId, UsageWithEnds[]>();
  for (const u of usages) for (const a of model.ancestors(u.usage.id)) within.set(a.id, [...(within.get(a.id) ?? []), u]);
  const held: Held[] = [];
  const seen = new Set<UsageWithEnds>();
  const visit = (u: UsageWithEnds): void => {
    if (seen.has(u)) return;
    seen.add(u);
    // What the connections in its definition say of the ends of that comes first: it is said of what they are connected to here.
    for (const g of [u.usage, ...u.generals]) for (const inner of within.get(g.id) ?? []) visit(inner);
    const at = connectedAt(model, u, follow);
    const here = (b: Below | undefined): (Below | undefined)[] => {
      const place = at.find(({ ends }) => ends.some((e) => e.id === b?.from));
      if (b === undefined || place !== undefined) return place?.ports.map((p) => ({ from: p.from, path: [...p.path, ...b!.path] })) ?? [undefined];
      const f = model.require(b.from);
      return [u.generals.some((g) => g.id === f.ownerId) ? { from: u.usage.id, path: [nameOf(f), ...b.path] } : b];
    };
    for (const { ends, ports } of at) {
      for (const port of ports) {
        for (const what of [...ends.flatMap((e) => said.get(e.id) ?? []), ...saidByEnd(model, ends, port)]) {
          const others = what.value === undefined ? here(what.other) : [];
          const path = [...port.path, ...what.path];
          if (isEnd(model.require(port.from))) for (const other of what.value === undefined ? others : [undefined]) say(port.from, { ...what, path, ...(other && { other }) });
          held.push(...notRead(model, u.usage, port, what, others));
        }
      }
    }
  };
  for (const u of usages) visit(u);
  return held;
}

/** The values the end itself states that the feature `port` has otherwise; none for one whose end only says what every such feature has. */
function saidByEnd(model: Model, ends: readonly ElementRecord[], port: Below): SaidOfEnd[] {
  const to = featureAt(model, port);
  const [end] = ends;
  if (to === undefined || end === undefined || (isEnd(end) && saysMore(model, [...ends], to) === undefined)) return [];
  return valuedBelow(model, end).flatMap((path): SaidOfEnd[] => {
    const value = statedBy(model, featureAt(model, { from: end.id, path })!)!;
    if (path.length === 0) return [{ path, by: end, other: startOf(model, value.ownerId, typeof value.attrs.value === 'string' ? namesOf(value.attrs.value) : undefined) }];
    const its = featureAt(model, { from: to.id, path });
    const stated = its === undefined ? undefined : statedBy(model, its);
    // The feature has the same, or one of its own in place of it.
    return its === undefined || stated === value || (stated !== undefined && redefinedClosure(model, stated).includes(value)) ? [] : [{ path, by: end, value }];
  });
}

/** What of the values at or below `what.path` of `port` is not read, in each element that has the port, with the reason. */
function notRead(model: Model, usage: ElementRecord, port: Below, what: SaidOfEnd, others: readonly (Below | undefined)[]): Held[] {
  const froms = [port, ...others].flatMap((b) => (b === undefined ? [] : [model.require(b.from)]));
  const holders = new Set(froms.flatMap((f) => [f, ...specialisedBy(model, f.id)]).flatMap((f) => f.ownerId ?? []));
  const has = (holder: ElementId, id: ElementId): ElementId => {
    const f = model.require(id);
    const inherits = f.ownerId !== holder && generalizationsOf(model, holder).some((g) => g.id === f.ownerId);
    return (inherits ? featureNamed(model, holder, effectiveNameOf(model, f) ?? '')?.id : undefined) ?? id;
  };
  const by = what.by.ownerId === null ? '' : ` of ${effectiveQualifiedName(model, what.by.ownerId)}`;
  const spelled = (path: readonly string[]): string => path.map(quote).join('.');
  const name = spelled([effectiveNameOf(model, model.require(port.from)) ?? '', ...port.path]);
  const out: Held[] = [];
  for (const holder of holders) {
    const from = has(holder, port.from);
    const first = featureAt(model, { from, path: [...port.path, ...what.path] });
    if (first === undefined) continue;
    const beside = others.map((o) => (o === undefined ? undefined : featureAt(model, { from: has(holder, o.from), path: o.path })));
    // One that has no value has one by what is said of the end, and is not free to be solved for.
    const paths = what.value === undefined ? new Map([first, ...beside].flatMap((f) => (f === undefined ? [] : valuedBelow(model, f))).map((q) => [q.join('.'), q] as const)).values() : [[]];
    for (const q of paths) {
      const its = featureAt(model, { from: first.id, path: q });
      if (its === undefined) continue;
      const mine = statedBy(model, its);
      const theirs = what.value === undefined ? beside.map((f) => f && featureAt(model, { from: f.id, path: q })).map((f) => f && statedBy(model, f)) : [what.value];
      const stays = mine !== undefined && mine.attrs.defaultValue !== true && theirs.every((v) => v === undefined || v.attrs.defaultValue === true || sameNumber(v, mine));
      if (stays) continue;
      const path = [...what.path, ...q];
      const toIt = path.length === 0 ? 'it' : `its \`${spelled(path)}\``;
      const instead = mine === undefined ? '' : mine.attrs.defaultValue === true ? ' in place of the default it has' : ' beside the one it states';
      const because =
        what.by.eClass === BINDING
          ? `\`${effectiveNameOf(model, usage) ?? `«${usage.eClass}»`}\` connects \`${name}\`, and a binding${by} gives ${toIt} a value${instead}, which this tool does not carry to \`${name}\``
          : `\`${effectiveNameOf(model, usage) ?? `«${usage.eClass}»`}\` connects \`${name}\` to the end \`${effectiveNameOf(model, what.by) ?? ''}\`${by}, which gives ${toIt} a value of its own${instead}, and this tool does not read which one holds`;
      out.push({ usage, from, path: [...port.path, ...path], because });
    }
  }
  return out;
}

const SPECIALISED = new WeakMap<Model, { rev: number; by: Map<ElementId, ElementRecord[]> }>();

/** The usages that redefine or subset the feature `id`, or what does. */
function specialisedBy(model: Model, id: ElementId): readonly ElementRecord[] {
  let hit = SPECIALISED.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const by = new Map<ElementId, ElementRecord[]>();
    for (const u of model.all()) if (isUsage(u.eClass) && u.attrs.isLibrary !== true) for (const g of generalizationsOf(model, u.id)) if (isUsage(g.eClass)) by.set(g.id, [...(by.get(g.id) ?? []), u]);
    SPECIALISED.set(model, (hit = { rev: model.rev, by }));
  }
  return hit.by.get(id) ?? [];
}

/** Of every usage and type, the elements that are one of it. */
function specialsOf(model: Model): ReadonlyMap<ElementId, readonly ElementRecord[]> {
  let hit = SPECIALS.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const by = new Map<ElementId, ElementRecord[]>();
    for (const e of model.all()) if (e.attrs.isLibrary !== true && (isUsage(e.eClass) || isDefinition(e.eClass))) for (const g of generalizationsOf(model, e.id)) if (g.attrs.isLibrary !== true) by.set(g.id, [...(by.get(g.id) ?? []), e]);
    SPECIALS.set(model, (hit = { rev: model.rev, by }));
  }
  return hit.by;
}
const SPECIALS = new WeakMap<Model, { rev: number; by: Map<ElementId, ElementRecord[]> }>();

/** An element that has a feature, by the names from it down to where that is had: the s of t is `{ from: t, path: [s] }`. */
type Within = Below;

/** The feature `b`, by its place in what `at` is: one of an element on the way there, or of what that is one of; else `b` itself. */
function hadIn(model: Model, at: Within, b: Below): Below {
  const f = model.require(b.from);
  if (f.ownerId === null) return b;
  const has = (e: ElementRecord | undefined): boolean => e !== undefined && (e.id === f.ownerId || generalizationsOf(model, e.id).some((g) => g.id === f.ownerId));
  const path = [effectiveNameOf(model, f) ?? '', ...b.path];
  for (let k = at.path.length; k >= 0; k -= 1) {
    const way = at.path.slice(0, k);
    if (has(featureAt(model, { from: at.from, path: way }))) return { from: at.from, path: [...way, ...path] };
  }
  const around = model.ancestors(at.from).find((a) => !isPackage(a) && has(a));
  return around === undefined ? b : { from: around.id, path };
}
const isPackage = (e: ElementRecord): boolean => e.eClass.endsWith('Package');

/**
 * The elements that have what is written in `owner` about the feature `path` below it, and each element around one that has it so.
 * One that is written with nothing of its own has it all from what it is one of, and is left out. A part of a type that has parts
 * of that type again is gone up through once.
 */
function placesWith(model: Model, owner: ElementId, path: readonly string[]): Within[] {
  if (isPackage(model.require(owner))) return [{ from: owner, path }];
  const out = new Map<string, { at: Within; through: readonly ElementId[] }>();
  const isPlain = (e: ElementRecord): boolean => e.ownerId !== null && isPackage(model.require(e.ownerId)) && !model.children(e.id).some((c) => isUsage(c.eClass) || c.eClass === BINDING);
  const add = (from: ElementId, way: readonly string[], through: readonly ElementId[]): void => {
    for (const e of [model.require(from), ...(specialsOf(model).get(from) ?? [])]) {
      const key = JSON.stringify([e.id, way]);
      if (!out.has(key) && out.size < MOST_PLACES && (e.id === from || !isPlain(e))) out.set(key, { at: { from: e.id, path: way }, through });
    }
  };
  add(owner, path, []);
  for (const { at, through } of out.values()) {
    // The one around it, and what is one of that: `part t : T;` has the s of T, and all that is said in it.
    const e = model.require(at.from);
    const name = effectiveNameOf(model, e);
    if (isDefinition(e.eClass) || e.ownerId === null || name === undefined || through.includes(e.id)) continue;
    if (!isPackage(model.require(e.ownerId))) add(e.ownerId, [name, ...at.path], [...through, e.id]);
  }
  return [...out.values()].map((x) => x.at);
}
const MOST_PLACES = 1000;

/** The steps to an end of the binding `b` from what `b` is written in: without the usages around it, up to one that is `last`. */
function writtenIn(model: Model, b: ElementRecord, steps: ElementRecord[], last?: (f: ElementRecord) => boolean): ElementRecord[] {
  const around = new Set(model.ancestors(b.id).map((a) => a.id));
  let k = 0;
  while (k < steps.length - 1 && around.has(steps[k]!.id) && last?.(steps[k]!) !== true) k += 1;
  return steps.slice(k);
}

/** The scope a side of the binding `b` begins in: the one around it that has the feature `first`. */
function scopeOf(model: Model, b: ElementRecord, first: ElementRecord): ElementId {
  const has = (id: ElementId): boolean => id === first.ownerId || generalizationsOf(model, id).some((g) => g.id === first.ownerId);
  return [b.ownerId!, ...model.ancestors(b.ownerId!).map((a) => a.id)].find(has) ?? first.ownerId ?? b.ownerId!;
}

/**
 * The values that something said over a reference says more of. `ref part r = w;` is w itself, so what is said of r is said of w,
 * as if it were written there, and a default gives way to it: a binding (`bind r.dia = g;`), or a value that r states itself, by
 * its type or by what it redefines (`ref part r = w { :>> dia = 5.0; }`). Read by the name of w, or through r, that is not seen, so
 * where the two values are not one the value is not read there. The same where only a special says what r is
 * (`ref part :>> r = w;`), and where only a special gives g its value; and only in what has both: a binding in one part of a type
 * says nothing of another.
 */
function saidThroughReferences(model: Model): Held[] {
  const held: Held[] = [];
  const given = new Map<string, Within[]>();
  const line = (f: ElementRecord): ElementRecord[] => [f, ...redefinedClosure(model, f)];
  const references = model.all().filter((r) => r.attrs.isLibrary !== true && isUsage(r.eClass) && (r.attrs.isRef === true || r.eClass === 'AttributeUsage') && !isEnd(r) && typeof r.attrs.value === 'string' && r.ownerId !== null);
  const bindings = references.length === 0 ? [] : model.ofKind(BINDING).filter((b) => b.attrs.isLibrary !== true && b.ownerId !== null);
  // What a reference inside a part names around that part is read as the type around has it, so there it is held back in the type.
  const wheres = (at: Within, port: Below): Below[] => {
    const where = hadIn(model, at, port);
    return where.from !== port.from && where.path.length - port.path.length <= at.path.length ? [where, port] : [where];
  };
  const names = (steps: readonly ElementRecord[]): string[] => steps.map((f) => effectiveNameOf(model, f) ?? '');
  /** `at` has a value of its own at `where` that another than it is told; `why` ends the reason. */
  const hold = (at: Within, where: Below, r: ElementRecord, name: string, path: string[], isDefault: boolean, by: string, end: string): void => {
    const full = { from: where.from, path: [...where.path, ...path] };
    const route: string[] = [];
    for (let k = 0; k <= full.path.length; k += 1) route.push(k === 0 ? '' : (featureAt(model, { from: full.from, path: full.path.slice(0, k) })?.id ?? ''));
    // One that has it all from what it is one of is held back with that.
    const key = JSON.stringify([full.path, route]);
    const before = given.get(key) ?? [];
    if (before.some((x) => x.from === full.from || generalizationsOf(model, full.from).some((g) => g.id === x.from))) return;
    given.set(key, [...before, { from: full.from, path: [] }]);
    const from = where.path.length > at.path.length && where.from === at.from ? where.path.slice(at.path.length) : where.path;
    const spelled = [...(where.path.length === 0 || (from === where.path && isPackage(model.require(where.from))) ? [effectiveNameOf(model, model.require(where.from)) ?? ''] : []), ...from].map(quote).join('.');
    const its = path.length === 0 ? 'it' : `its \`${path.map(quote).join('.')}\``;
    held.push({ usage: r, ...full, because: `\`${name}\` is \`${spelled}\`, and ${by} ${its} a value ${end}${isDefault ? 'in place of the default it has' : 'beside the one it states'}, which this tool does not carry to \`${spelled}\`` });
  };
  for (const r of references) {
    const to = startOf(model, r.ownerId, namesOf(String(r.attrs.value)));
    if (to === undefined || featureAt(model, to) === undefined) continue;
    const name = effectiveNameOf(model, r) ?? '';
    const ports = alsoOf(model, to);
    const isPlain = r.attrs.isRef !== true;
    const stated = valuedBelow(model, r).filter((q) => q.length > 0);
    for (const at of stated.length === 0 ? [] : placesWith(model, r.ownerId!, [])) {
      const mine = featureAt(model, { from: at.from, path: [...at.path, name] });
      if (mine === undefined || !line(mine).includes(r)) continue;
      for (const where of ports.flatMap((port) => wheres(at, port))) {
        for (const q of valuedBelow(model, mine)) {
          if (q.length === 0) continue;
          const said = statedBy(model, featureAt(model, { from: mine.id, path: q })!)!;
          const f = featureAt(model, { from: where.from, path: [...where.path, ...q] });
          const value = f && statedBy(model, f);
          if (value === undefined || value === said || sameNumber(value, said) || redefinedClosure(model, value).includes(said)) continue;
          if (said.attrs.defaultValue === true && value.attrs.defaultValue !== true) continue;
          hold(at, where, r, name, q, value.attrs.defaultValue === true, `\`${name}\` gives`, 'of its own ');
        }
      }
    }
    const about = new Set(line(r).map((f) => f.id));
    for (const b of bindings) {
      const sides = [b.source?.[0], b.target?.[0]].map((id) => (id === undefined ? [] : usagesDownTo(model, id)));
      for (const [i, side] of sides.entries()) {
        const steps = writtenIn(model, b, side, (f) => line(f).some((g) => about.has(g.id)));
        const n = steps.findIndex((f) => line(f).some((g) => about.has(g.id)));
        const others = writtenIn(model, b, sides[1 - i]!);
        if (n < 0 || others.length === 0) continue;
        const below = names(steps.slice(n + 1));
        for (const at of placesWith(model, scopeOf(model, b, steps[0]!), names(steps.slice(0, n)))) {
          // Is it this reference that is had there?
          const has = isPackage(model.require(at.from)) && at.path.length === 0 ? steps[n] : featureAt(model, { from: at.from, path: [...at.path, name] });
          if (has === undefined || !line(has).includes(r) || line(has).some((x) => x !== r && x.attrs.value !== undefined && redefinedClosure(model, x).includes(r))) continue;
          const g = featureAt(model, hadIn(model, at, { from: others[0]!.id, path: names(others.slice(1)) }));
          if (g === undefined) continue;
          for (const where of ports.flatMap((port) => wheres(at, port))) {
            const f = featureAt(model, { from: where.from, path: [...where.path, ...below] });
            if (f === undefined) continue;
            for (const q of valuedBelow(model, f)) {
              const value = statedBy(model, featureAt(model, { from: f.id, path: q })!)!;
              const isDefault = value.attrs.defaultValue === true;
              const all = valuesJoined(model, at, g, b).flatMap((x) => featureAt(model, { from: x.id, path: q }) ?? []).flatMap((x) => statedBy(model, x) ?? []);
              if ((isPlain && !isDefault) || !all.some((v) => !sameNumber(v, value) && (isDefault || v.attrs.defaultValue !== true))) continue;
              const of = model.require(b.ownerId!);
              hold(at, where, r, name, [...below, ...q], isDefault, `a binding of ${effectiveQualifiedName(model, of.id)} gives`, '');
            }
          }
        }
      }
    }
  }
  return held;
}

/** `f`, and what other bindings than `but` make one with it, as what is at `at` has them. */
function valuesJoined(model: Model, at: Within, f: ElementRecord, but: ElementRecord): ElementRecord[] {
  const out = [f];
  const seen = new Set([but.id]);
  for (const g of out) {
    for (const x of [g, ...redefinedClosure(model, g)]) for (const b of model.edgesOf(x.id)) {
      if (b.eClass !== BINDING || seen.has(b.id) || out.length > 32) continue;
      seen.add(b.id);
      for (const id of [...(b.source ?? []), ...(b.target ?? [])]) {
        if (id === x.id) continue;
        const [first, ...rest] = writtenIn(model, b, usagesDownTo(model, id));
        const other = first && featureAt(model, hadIn(model, at, { from: first.id, path: rest.map((s) => effectiveNameOf(model, s) ?? '') }));
        if (other !== undefined && !out.includes(other)) out.push(other);
      }
    }
  }
  return out;
}

/**
 * The values of a feature that an element has from two generals which each redefine it (`part y : A1, A2;`, where both write
 * `port :>> p { ... }`): it is what both say, and it is read as the first says. Where the other says more of a value below it,
 * that value is not read. What the element itself states in their place is read.
 */
function saidByTwoGenerals(model: Model): Held[] {
  const held: Held[] = [];
  for (const [id, generals] of twoGenerals(model)) {
    const by = new Map<string, ElementRecord[]>();
    for (const g of generals) for (const f of model.children(g.id)) {
      const name = isUsage(f.eClass) && !isEmptyCopy(model, f) ? effectiveNameOf(model, f) : undefined;
      if (name !== undefined) by.set(name, [...(by.get(name) ?? []), f]);
    }
    for (const [name, all] of by) {
      if (all.length < 2) continue;
      const over = new Map(all.map((f) => [f, new Set(redefinedClosure(model, f).map((g) => g.id))] as const));
      const last = all.filter((f) => !all.some((g) => over.get(g)!.has(f.id)));
      const read = last.length < 2 ? undefined : firstNamed(model, id, name);
      if (read === undefined || !last.some((f) => last.some((g) => g !== f && [...over.get(f)!].some((x) => over.get(g)!.has(x))))) continue;
      // What one is by its value has the values of that: `attribute :>> l = strict;`.
      const named = new Map(last.map((f) => { const v = statedBy(model, f); return [f, v === undefined || typeof v.attrs.value !== 'string' ? undefined : startOf(model, v.ownerId, namesOf(v.attrs.value))] as const; }));
      const paths = new Map(last.flatMap((f) => [f, named.get(f) && featureAt(model, named.get(f)!)].flatMap((x) => (x === undefined ? [] : valuedBelow(model, x)))).map((q) => [q.join('.'), q] as const));
      for (const path of paths.values()) {
        // Two values of one attribute are told as such where it is read.
        if (path.length === 0 && read.eClass === 'AttributeUsage') continue;
        const at = (f: ElementRecord): ElementRecord | undefined => {
          const [own, its] = [{ from: f.id, path }, path.length > 0 && named.get(f) ? { from: named.get(f)!.from, path: [...named.get(f)!.path, ...path] } : undefined].map((b) => { const g = b && featureAt(model, b); return g && statedBy(model, g); });
          return its ?? own;
        };
        const mine = at(read);
        const isOwn = mine !== undefined && model.ancestors(mine.id).some((a) => a.id === id);
        const other = last.find((f) => {
          const v = at(f);
          return v !== undefined && v !== mine && !(mine !== undefined && redefinedClosure(model, mine).includes(v)) && !(mine !== undefined && sameNumber(v, mine));
        });
        if (isOwn || other === undefined) continue;
        const from = (f: ElementRecord): string => effectiveNameOf(model, model.require(f.ownerId!)) ?? 'a general';
        const its = [name, ...path].map(quote).join('.');
        const names = last.map((f) => `\`${from(f)}\``);
        held.push({ usage: model.require(id), from: id, path: [name, ...path], because: `\`${effectiveNameOf(model, model.require(id)) ?? 'the feature'}\` has \`${quote(name)}\` from ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}, which do not say the same of \`${its}\`, and this tool does not read what they say together` });
      }
    }
  }
  return held;
}

/** The elements that are one of two types neither of which is one of the other, with all they are one of. */
function twoGenerals(model: Model): Map<ElementId, readonly ElementRecord[]> {
  const out = new Map<ElementId, readonly ElementRecord[]>();
  for (const e of model.all()) {
    if (e.attrs.isLibrary === true || !(isUsage(e.eClass) || isDefinition(e.eClass))) continue;
    const generals = generalizationsOf(model, e.id).filter((g) => g.attrs.isLibrary !== true);
    if (generals.length > 2) out.set(e.id, generals);
  }
  return out;
}

/** The feature of `scope` that is read under a name two of its generals each give a feature. */
const firstNamed = (model: Model, scope: ElementId, name: string): ElementRecord | undefined => {
  const all = effectiveFeatures(model, scope).filter((f) => f.attrs.isLibrary !== true && effectiveNameOf(model, f) === name);
  return all.find((f) => f.ownerId === scope) ?? all[0];
};

/** Give the feature `held` names an element of its own that says why its value is not read. */
function holdBack(m: Model, { from, path, usage, because }: Held): void {
  let at = from;
  for (const name of path) {
    const f = featureNamed(m, at, name) ?? firstNamed(m, at, name);
    if (f === undefined) return;
    if (f.ownerId !== at) {
      const id = `${at}::held::${f.id}`;
      m.create(f.eClass, { id, ownerId: at, attrs: { implicit: true, addedForEnds: usage.id, ...(f.attrs.isRef === true ? { isRef: true } : {}) } });
      m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id], attrs: { addedForEnds: usage.id } });
      land(m, id, f.id, at);
      at = id;
    } else at = f.id;
  }
  const f = m.require(at);
  if (f.attrs.heldBack !== undefined) return;
  // A default that gives way is no value here. One that is stated stays one of two, which the binding's own row is about.
  if (statedBy(m, f)?.attrs.defaultValue === true) leaveUnread(m, at, because);
  m.setAttrs(at, { heldBack: because });
}

/** What the reading says of the end at one place of a usage: the path it is connected to, or why it is not read. */
type EndValue = { path: string; to: ElementRecord; steps: ElementRecord[] } | { why: string };
interface PlannedUsage { usage: ElementRecord; named: ElementRecord[]; ends: { place: Place; value: EndValue }[] }
/** The usages whose ends are read, and what an end of one is connected to. */
interface Plan { usages: PlannedUsage[]; follow: FollowEnd }

/** The names in the text of a value, a relation or a guard of the model: an end of none of them is read by nothing. */
function namesRead(model: Model): Set<string> {
  const out = new Set<string>();
  for (const e of model.all()) {
    if (e.attrs.isLibrary === true) continue;
    // A binding reads its two sides, and has them as elements and not as text.
    if (e.eClass === BINDING) for (const id of [e.source?.[0], e.target?.[0]]) for (const f of id === undefined ? [] : usagesDownTo(model, id)) out.add(effectiveNameOf(model, f) ?? '');
    for (const [key, v] of Object.entries(e.attrs)) {
      if (typeof v !== 'string' || NOT_READ.has(key)) continue;
      for (const word of v.match(/'(?:\\.|[^'\\])*'|[\p{L}_][\p{L}\p{N}_]*/gu) ?? []) out.add(word.startsWith("'") ? word.slice(1, -1).replace(/\\(.)/g, '$1') : word);
    }
  }
  return out;
}
const NOT_READ: ReadonlySet<string> = new Set(['sourceChain', 'targetChain', 'chain', 'sourceRef', 'targetRef', 'sourceEndName', 'targetEndName', 'type', 'definedBy', 'multiplicity', 'visibility', 'direction', 'importedName', 'unparsedText', 'keptStatement', 'endsInherited', 'body', 'text']);

function plan(model: Model): Plan {
  const usages = usagesWithEnds(model).filter((u) => u.kept !== true);
  if (usages.length === 0) return { usages: [], follow: () => undefined };
  const read = namesRead(model);
  const isRead = (e: ElementRecord): boolean => {
    const name = effectiveNameOf(model, e);
    return name !== undefined && read.has(name);
  };
  // A path an end is connected by may lead through the end of another connection, which is then read as well.
  let taken = new Set<UsageWithEnds>();
  for (let grown = true; grown; ) {
    grown = false;
    for (const u of usages) {
      if (taken.has(u) || !u.ends.some(isRead)) continue;
      taken = taken.add(u);
      grown = true;
      const { sourceByEnd, targetByEnd, sourceChain, targetChain } = u.usage.attrs;
      const chains = [sourceByEnd, targetByEnd, sourceChain, targetChain, ...ownEnds(model, u.usage.id).flatMap((e) => model.relationshipsFrom(e.id).map((r) => r.attrs.chain))];
      for (const chain of chains) if (typeof chain === 'string') for (const name of segmentsOf(chain) ?? []) read.add(name);
      // Where the path is not kept as written, by where what it names stands.
      const ids = [u.usage.source?.[0], u.usage.target?.[0], ...ownEnds(model, u.usage.id).flatMap((e) => model.relationshipsFrom(e.id).map((r) => r.target?.[0]))];
      for (const id of ids) {
        for (const f of id === undefined ? [] : usagesDownTo(model, id)) read.add(effectiveNameOf(model, f) ?? '');
      }
    }
  }
  const byUsage = new Map([...taken].map((u) => [u.usage.id, u] as const));
  const planned = new Map<ElementId, PlannedUsage | undefined>();
  const of = (id: ElementId): PlannedUsage | undefined => {
    const u = byUsage.get(id);
    if (u === undefined || planned.has(id)) return planned.get(id);
    planned.set(id, undefined);
    planned.set(id, planOf(model, u, follow));
    return planned.get(id);
  };
  const follow: FollowEnd = (usage, end) => {
    const hit = of(usage)?.ends.find(({ place }) => place.some((e) => e.id === end.id))?.value;
    return hit !== undefined && 'to' in hit ? hit.to : undefined;
  };
  return { usages: [...byUsage.keys()].flatMap((id) => of(id) ?? []), follow };
}

function planOf(model: Model, u: UsageWithEnds, follow: FollowEnd): PlannedUsage | undefined {
  const { usage } = u;
  const named = namedDefinitions(model, usage);
  const of = placesOf(model, usage, named);
  if ('why' in of) {
    // Which end is which is not known, so each has the reason.
    const heads = u.ends.filter((e) => !u.ends.some((f) => redefinedClosure(model, f).some((g) => g.id === e.id)));
    return { usage, named, ends: heads.map((e) => ({ place: [e], value: { why: of.why } })) };
  }
  const { places } = of;
  const own = connectedBy(model, usage, places);
  const above = u.generals.filter((g) => !isDefinition(g.eClass)).map((g) => ({ g, by: connectedBy(model, g, places) }));
  const ends: PlannedUsage['ends'] = [];
  for (const [i, place] of places.entries()) {
    const value = valueAt(model, u, place, 'why' in own ? own : { at: own.at[i]! }, above.map(({ g, by }) => ({ g, at: 'why' in by ? undefined : (by.at[i] ?? []) })), follow);
    if (value !== undefined) ends.push({ place, value });
  }
  return ends.length > 0 ? { usage, named, ends } : undefined;
}

/** What the end at `place` of `usage` is; `undefined` where the usage has it as what it is one of says, or its author gives it a value. */
function valueAt(model: Model, { usage, generals }: UsageWithEnds, place: Place, own: { at: Connected[] } | { why: string }, above: { g: ElementRecord; at: Connected[] | undefined }[], follow: FollowEnd): EndValue | undefined {
  if ('why' in own) return own;
  const inPlace = new Set(place.map((e) => e.id));
  // What the usage, or what it is one of, says of the end beside its declaration: `attribute :>> a.dia = 3.0;`.
  const given = [usage, ...generals].flatMap((g) => model.children(g.id)).filter((f) => f.attrs.isEnd !== true && isUsage(f.eClass) && !isEmptyCopy(model, f) && redefinedClosure(model, f).some((g) => inPlace.has(g.id)));
  const byAuthor = given.some((f) => f.attrs.value !== undefined);
  const general = above.find(({ at }) => at === undefined || at.length > 0);
  if (own.at.length === 0) {
    if (byAuthor || general !== undefined || place.some((e) => e.attrs.value !== undefined)) return undefined;
    return { why: 'nothing is connected to it' };
  }
  if (own.at.length > 1) return { why: 'more than one feature is connected to it' };
  if (byAuthor) return { why: 'a feature is connected to it and it is given a value as well' };
  if (given.length > 0) return { why: 'the end states values of its own beside those of what it is connected to' };
  if (maybeNone(model, usage)) return { why: 'its multiplicity leaves open whether there is such a connection' };
  const [c] = own.at;
  const steps = stepsTo(model, usage, c!, follow);
  if (steps === undefined) return { why: `this tool does not follow the path \`${c!.path}\` it is connected by` };
  // `interface w : Plug connect w.sup to b.i;`: the end is itself, or something the connection has.
  if (steps.some((s) => s.id === usage.id || model.ancestors(s.id).some((a) => a.id === usage.id))) return { why: `it is connected to \`${c!.path}\`, which is in the connection itself` };
  if ([usage, ...above.map(({ g }) => g), ...model.ancestors(usage.id), ...steps].some(isVaried)) return { why: DECIDED_BY_VARIATION };
  const to = steps[steps.length - 1]!;
  const more = saysMore(model, place, to);
  if (more !== undefined) return { why: more };
  // What a general connects to the end holds here as well: the same feature, or one this one is one of.
  for (const { g, at } of above) {
    if (at === undefined) return { why: `${effectiveNameOf(model, g) ?? 'what it is one of'} connects it in a way this tool does not read` };
    for (const c2 of at) {
      const theirs = stepsTo(model, g, c2, follow);
      const line = new Set(steps.flatMap((s, i) => (i < steps.length - 1 ? [] : [s.id, ...generalizationsOf(model, s.id).map((x) => x.id)])));
      const last = theirs?.[theirs.length - 1];
      const before = (path: string): string => path.split('.').slice(0, -1).join('.');
      const isOf = last !== undefined && [last, ...(last.attrs.implicit === true ? redefinedClosure(model, last) : [])].some((x) => line.has(x.id));
      if (!isOf || before(c2.path) !== before(c!.path)) return { why: `it is connected to \`${c!.path}\`, and ${effectiveNameOf(model, g) ?? 'what it is one of'} connects it to \`${c2.path}\`` };
    }
  }
  return { path: c!.path, to, steps };
}

/** `model` with, in each usage of a connection whose ends are read, what each end is; `model` itself where there is none. */
export function connectedEndsPutIn(model: Model): Model {
  const { usages: planned, follow } = plan(model);
  const said = [...saidThroughEnds(model, follow), ...saidThroughReferences(model), ...saidByTwoGenerals(model)];
  if (planned.length === 0 && said.length === 0) return model;
  const copy = model.clone();
  for (const x of said) holdBack(copy, x);
  // The general's before the special's, so the special's end redefines the one now between it and the definition.
  const depth = (p: PlannedUsage): number => generalizationsOf(copy, p.usage.id).length;
  for (const p of planned.map((q) => ({ q, d: depth(q) })).sort((a, b) => a.d - b.d).map((x) => x.q)) putIn(copy, p);
  return copy;
}

function putIn(m: Model, { usage, named, ends }: PlannedUsage): void {
  const holder = usage.id;
  if (!isUsage(usage.eClass)) {
    // An allocation, a flow or a succession is a relationship here and holds no features: a usage has its place and its ends, and
    // it stands beside that.
    const { eClass, ownerId, declaredName, source, target, attrs } = usage;
    m.create(eClass, { id: `${holder}::relation`, ownerId, ...(declaredName === undefined ? {} : { declaredName }), ...(source && { source }), ...(target && { target }), attrs: { ...attrs, relationOf: holder } });
    m.update(holder, { eClass: 'OccurrenceUsage', source: [], target: [], attrs: Object.fromEntries(Object.keys(attrs).filter((k) => k !== 'multiplicity').map((k) => [k, undefined])) as unknown as Record<string, AttrValue> });
    for (const t of named) m.create('FeatureTyping', { id: `${holder}::${t.id}`, ownerId: holder, source: [holder], target: [t.id], attrs: { addedForEnds: holder } });
  }
  for (const [i, { place, value }] of ends.entries()) {
    const id = `${usage.id}::end::${i}`;
    const name = effectiveNameOf(m, place[0]!) ?? `end ${i + 1}`;
    // An end the usage declares itself is the feature of it, and one it has from its definition gets a reference beside it.
    const own = place[0]!.ownerId === holder ? place[0]! : undefined;
    const inPlace = new Set(place.map((e) => e.id));
    for (const f of m.children(holder)) if (isUsage(f.eClass) && isEmptyCopy(m, f) && redefinedClosure(m, f).some((g) => inPlace.has(g.id))) dropCopy(m, f, 'to' in value ? value.to : undefined);
    const kind = 'why' in value || !(STEP_KINDS.has(value.to.eClass) || value.to.eClass === 'AttributeUsage') ? 'ReferenceUsage' : value.to.eClass;
    const attrs: Record<string, AttrValue> = {
      ...(kind === 'AttributeUsage' ? {} : { isRef: true }),
      ...('why' in value ? { endUnread: value.why } : { value: pastOwnNames(m, holder, usage, value, id), defaultValue: true, connectedEnd: value.to.id }),
    };
    const at = own?.id ?? id;
    if (own !== undefined) {
      m.setAttrs(at, attrs);
      nameConnected(m, own);
    }
    else m.create(kind, { id, ownerId: holder, attrs: { ...attrs, addedForEnds: holder } });
    // Each end at this place that no other of them redefines: `end p : P;` in a special definition says no more than its place.
    const rest = own === undefined ? place : place.slice(1);
    const all = [...rest, ...between(m, holder, at, inPlace)];
    const said = new Set(own === undefined ? [] : redefinedClosure(m, own).map((g) => g.id));
    const over = all.filter((e) => !said.has(e.id) && !all.some((f) => redefinedClosure(m, f).some((g) => g.id === e.id)));
    for (const [k, e] of over.entries()) {
      m.create('Redefinition', { id: `${id}::r${k}`, ownerId: at, source: [at], target: [e.id], attrs: { addedForEnds: holder } });
      land(m, at, e.id, holder);
    }
    if ('why' in value) withholdValues(m, at, name, value.why);
  }
}

/**
 * Leave unread each value that the end `at` would have by its type, and one it would have itself: read there, it would be said of what is
 * not known. Each keeps the type it is declared with, so a relation that compares it with `20 [V]` is refused for the end and not for its unit.
 */
function withholdValues(m: Model, at: ElementId, name: string, why: string): void {
  const end = m.require(at);
  const text = (path: readonly string[]): string => quote(`${path.length === 0 ? '' : `${path.join('.')} of `}the end ${name}: ${why.replace(/['\\`]/g, '')}`);
  withholdBelow(m, at, valuesBelow(m, end, (f) => f.eClass === 'AttributeUsage'), text);
  for (const f of m.descendants(at)) {
    if (f.attrs.ofVariation !== at) continue;
    const type = typeOf(m, f);
    m.setAttrs(f.id, { addedForEnds: end.ownerId!, ...(type === undefined ? {} : { type: m.qualifiedName(type.id) }) });
  }
  if (redefinedClosure(m, end).some((g) => g.attrs.value !== undefined)) leaveUnread(m, at, `the end ${name}: ${why}`);
}

/** An end that is taken back, why, and the values below it that nobody gives: only the author can add those, so they are named first. */
interface EndTakenBack {
  end: ElementRecord;
  why: string;
  toGive: string[];
}

/**
 * The ends of `reading` that are not the same, with the same values, in all that has the connection; each with why.
 *
 * A connection of a definition joins what each thing of that definition has: in a usage or a special that gives its lamp another port, or
 * the port another value, `lamp.in1` is that one. An end is read once, where it is written, as the definition has it. No check reads a
 * relation through it then ({@link referenceRefusal}), but a value had no such gate: whoever read one was told the definition's for the
 * usage's. So that question is put to every end before anyone reads it, and there is no second list of the ways to give a port another
 * value. An end that a relation only ties to such a one (`supply.voltage >= load.voltage`) is what it is everywhere, and stays read.
 */
export function endsReadOtherwise(reading: Model): EndTakenBack[] {
  return [...reading.all()].filter(isConnectedEnd).flatMap((end) => {
    const refusal = referenceRefusal(reading, end);
    // Its last clause says what follows for a relation (`…, so no relation that reads through it is read`).
    return refusal === undefined ? [] : [{ end, why: refusal.replace(/, so no relation (?!.*, so no relation ).*$/s, ''), toGive: valuesNobodyGives(reading, end) }];
  });
}

/** Take back, in the reading `m`, which feature the end `end` is: it is unread for the reason `why`, as one is whose path is not followed. */
export function takeEndBack(m: Model, { end, why, toGive }: EndTakenBack): void {
  m.setAttrs(end.id, { value: undefined, defaultValue: undefined, connectedEnd: undefined, isRef: true, endUnread: why, ...(toGive.length === 0 ? {} : { endValuesToGive: toGive }) });
  withholdValues(m, end.id, effectiveNameOf(m, end) ?? '', why);
}

/** Take the copy `f` of an end away: what a path ended at it, or below it, ends at the feature the end is, or at what the copy redefines. */
function dropCopy(m: Model, f: ElementRecord, to: ElementRecord | undefined): void {
  for (const c of m.children(f.id)) if (isUsage(c.eClass)) dropCopy(m, c, to === undefined ? undefined : featureNamed(m, to.id, effectiveNameOf(m, c) ?? ''));
  const instead = to?.id ?? redefinedClosure(m, f)[0]?.id;
  const moved = (ids: readonly ElementId[] | undefined): ElementId[] | undefined => ids?.map((id) => (id === f.id && instead !== undefined ? instead : id));
  for (const e of [...m.edgesOf(f.id)]) if (e.ownerId !== f.id && !(isSpecialization(e.eClass) && e.source?.includes(f.id) === true)) m.update(e.id, { source: moved(e.source), target: moved(e.target) });
  m.remove(f.id);
}

/**
 * What an end written in the usage is connected to, kept as its referent: subsetting it as well, the end would be a second
 * feature that says something of its own of it.
 */
function nameConnected(m: Model, end: ElementRecord): void {
  const refs = m.relationshipsFrom(end.id).filter((r) => r.eClass === 'ReferenceSubsetting' || r.eClass === 'Subsetting');
  const to = refs.length === 1 && refs[0]!.target?.length === 1 ? refs[0]!.target[0] : undefined;
  if (to === undefined) return;
  const { chain } = refs[0]!.attrs;
  m.setAttrs(end.id, { referencedFeature: to, ...(chain === undefined ? {} : { referencedChain: chain }) });
  m.remove(refs[0]!.id);
}

/** What stands for an end `inPlace` in a general of `holder`: the reference one has by now, or the copy that a path in it made (`bind h = a.dia;`). */
function between(m: Model, holder: ElementId, id: ElementId, inPlace: ReadonlySet<ElementId>): ElementRecord[] {
  return generalizationsOf(m, holder)
    .flatMap((g) => m.children(g.id))
    .filter((f) => f.id !== id && !inPlace.has(f.id) && isUsage(f.eClass) && (f.attrs.value !== undefined || isEmptyCopy(m, f)) && redefinedClosure(m, f).some((x) => inPlace.has(x.id)));
}

/**
 * The path to write for the end `id` in `holder`: as the author wrote it, or, where the usage has a feature under its first
 * name (`interface i : F connect a to b;` over ends a and b), the name of a reference to it beside the usage.
 */
function pastOwnNames(m: Model, holder: ElementId, usage: ElementRecord, value: { path: string; to: ElementRecord; steps: ElementRecord[] }, id: ElementId): string {
  const head = effectiveNameOf(m, value.steps[0]!);
  const has = [holder, ...generalizationsOf(m, holder).map((g) => g.id)].flatMap((o) => m.children(o)).some((f) => isUsage(f.eClass) && f.attrs.isLibrary !== true && (effectiveNameOf(m, f) === head || f.declaredShortName === head));
  if (!has) return value.path;
  const name = `${value.path.replace(/['\\]/g, '')} of ${effectiveNameOf(m, usage) ?? 'the connection'} ${id.slice(-1)}`;
  const kind = STEP_KINDS.has(value.to.eClass) || value.to.eClass === 'AttributeUsage' ? value.to.eClass : 'ReferenceUsage';
  m.create(kind, { id: `${id}::beside`, ownerId: usage.ownerId, declaredName: name, attrs: { ...(kind === 'AttributeUsage' ? {} : { isRef: true }), value: value.path, addedForEnds: holder } });
  return quote(name);
}
