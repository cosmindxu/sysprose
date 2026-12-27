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
 * ({@link endUnread}), and every relation through it is undecided with that reason. Ends no text reads get none, so most
 * models are their own reading.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition, isSpecialization, isUsage } from '@core/index';
import { effectiveFeatures, effectiveNameOf, generalizationsOf, isEmptyCopy, redefinedClosure } from './inheritance';
import { featureNamed, land, segmentsOf, STEP_KINDS, valuesBelow, withholdBelow } from './path-values';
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
    if (usage.attrs.isLibrary === true || usage.ownerId === null || isDefinition(usage.eClass) || usage.id.endsWith(RELATION)) continue;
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

/** Is `f` an end the reading gives the feature it is connected to? What that is stands in place of what a general connects it to. */
export const isConnectedEnd = (f: ElementRecord): boolean => typeof f.attrs.connectedEnd === 'string';

/** A feature that is connected to an end, and what the connection binds that end's feature `name` to. */
export interface BoundThroughEnd { port: ElementRecord; name: string; usage: ElementRecord; binding: ElementRecord }

/**
 * The connected features a default of which a binding of the connection gives way to: `bind a.dia = b.dia;` in an interface
 * definition joins the dia of the two ports each interface connects, and a reading of one of the ports sees none of it.
 */
export function boundThroughEnds(model: Model): BoundThroughEnd[] {
  const found: BoundThroughEnd[] = [];
  for (const u of usagesWithEnds(model)) {
    const said = model.children(u.usage.id).filter(isConnectedEnd);
    if (said.length === 0) continue;
    for (const binding of [u.usage, ...u.generals].flatMap((g) => model.children(g.id)).filter((c) => c.eClass === BINDING)) {
      for (const side of [binding.source?.[0], binding.target?.[0]]) {
        const steps = side === undefined ? [] : usagesDownTo(model, side);
        const at = steps.findIndex((f) => said.some((e) => e.id === f.id || redefinedClosure(model, e).some((g) => g.id === f.id)));
        const end = at < 0 ? undefined : said.find((e) => e.id === steps[at]!.id || redefinedClosure(model, e).some((g) => g.id === steps[at]!.id));
        const port = end === undefined ? undefined : model.get(String(end.attrs.connectedEnd));
        if (port === undefined) continue;
        const names = steps.slice(at + 1).map((f) => effectiveNameOf(model, f) ?? '');
        let f: ElementRecord | undefined = port;
        for (const name of names) f = f === undefined ? undefined : featureNamed(model, f.id, name);
        const stated = f === undefined ? undefined : [f, ...redefinedClosure(model, f)].find((g) => g.attrs.value !== undefined);
        if (stated?.attrs.defaultValue === true) found.push({ port, name: names.join('.'), usage: u.usage, binding });
      }
    }
  }
  return found;
}

const BINDING = 'BindingConnectorAsUsage';

/** The usages from the outermost one around the feature `id` down to it. */
function usagesDownTo(model: Model, id: ElementId): ElementRecord[] {
  const out: ElementRecord[] = [];
  for (let f = model.get(id); f !== undefined && isUsage(f.eClass); f = f.ownerId === null ? undefined : model.get(f.ownerId)) out.unshift(f);
  return out;
}

/**
 * An allocation, a flow or a succession is a relationship here and holds no features, so in the reading a usage has its
 * place and its ends, and the relationship stands beside it under this id.
 */
const RELATION = '::relation';

/**
 * The reading `model` with each of those relationships in its own place again, and no usage in it; `model` where it has none.
 * For a report on what flows and allocations join: they carry one another there, and what is written in one is in it. An end of
 * one is then not read, and no value through it.
 */
export function relationsPutBack(model: Model): Model {
  const relations = [...model.all()].filter((e) => e.id.endsWith(RELATION));
  if (relations.length === 0) return model;
  const m = model.clone();
  for (const { id, eClass, source, target, attrs } of relations) {
    const usage = stoodInFor(id);
    for (const c of m.children(usage)) if (c.id.startsWith(`${usage}::end::`) || (c.eClass === 'FeatureTyping' && c.id.startsWith(`${usage}::`))) m.remove(c.id);
    m.update(usage, { eClass, ...(source && { source }), ...(target && { target }), attrs });
    m.remove(id);
  }
  return m;
}

/** The element of the written model an added one stands for. */
export const stoodInFor = (id: ElementId): ElementId => (id.endsWith(RELATION) ? id.slice(0, -RELATION.length) : id);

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
interface Connected { path: string; to: ElementId; }

/** What `u` itself connects to the end at each place; an empty list where it connects nothing there. */
function connectedBy(model: Model, u: ElementRecord, places: readonly Place[]): { at: Connected[][] } | { why: string } {
  const spelled = (to: ElementId, chain: unknown): Connected => ({ to, path: typeof chain === 'string' && chain.includes('.') ? chain : pathDown(model, u, to) });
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
 * declare the end, the most specific first, and what is connected there. Or why that is not known: of ends that are written in
 * another order than its definition has them, say, which is which is not guessed.
 */
export function connectedAtPlaces(model: Model, usage: ElementRecord): { places: { end: readonly ElementRecord[]; to: readonly ElementId[] }[] } | { why: string } {
  if (usage.attrs.unparsedText !== undefined) return { why: 'it is kept as written and not read' };
  const of = placesOf(model, usage, namedDefinitions(model, usage));
  if ('why' in of) return of;
  const by = connectedBy(model, usage, of.places);
  return 'why' in by ? by : { places: of.places.map((end, i) => ({ end, to: by.at[i]!.map((c) => c.to) })) };
}

/** `w.n` for the n of the part w beside `u`: a path that ends at a feature of one part of the model is kept as that feature alone. */
function pathDown(model: Model, u: ElementRecord, to: ElementId): string {
  const around = new Set(model.ancestors(u.id).map((a) => a.id));
  const names: string[] = [];
  for (let at = model.get(to); at !== undefined; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    names.unshift(quote(effectiveNameOf(model, at) ?? ''));
    // One of a general of what is around `u` is had by its name there.
    if (at.ownerId === null || around.has(at.ownerId) || [...around].some((a) => generalizationsOf(model, a).some((g) => g.id === at!.ownerId))) break;
  }
  return names.join('.');
}

const quote = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : `'${name.replace(/(['\\])/g, '\\$1')}'`);

/** What an end of a usage is connected to, where the walk of a path comes to one. */
type FollowEnd = (usage: ElementId, end: ElementRecord) => ElementRecord | undefined;

/**
 * The features on the way from where `u` is written to what the path names, the last of them that; `undefined` where it leads
 * elsewhere. An end on the way is the feature it is connected to there: the q of `a.q` in an interface whose end a is a port p.
 */
function stepsTo(model: Model, u: ElementRecord, c: Connected, follow: FollowEnd): ElementRecord[] | undefined {
  const names = segmentsOf(c.path) ?? (/^(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)$/.test(c.path) ? [c.path.replace(/^'|'$/g, '').replace(/\\(.)/g, '$1')] : undefined);
  if (names === undefined) return undefined;
  const line = (f: ElementRecord): ElementId[] => [f.id, ...redefinedClosure(model, f).map((g) => g.id)];
  for (let scope = u.ownerId; scope !== null; scope = model.get(scope)?.ownerId ?? null) {
    const head = featureNamed(model, scope, names[0]!);
    if (head === undefined) continue;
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

/** What the reading says of the end at one place of a usage: the path it is connected to, or why it is not read. */
type EndValue = { path: string; to: ElementRecord; steps: ElementRecord[] } | { why: string };
interface PlannedUsage { usage: ElementRecord; named: ElementRecord[]; ends: { place: Place; value: EndValue }[] }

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

function plan(model: Model): PlannedUsage[] {
  const usages = usagesWithEnds(model).filter((u) => u.kept !== true);
  if (usages.length === 0) return [];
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
  return [...byUsage.keys()].flatMap((id) => of(id) ?? []);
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
    const value = valueAt(model, usage, place, 'why' in own ? own : { at: own.at[i]! }, above.map(({ g, by }) => ({ g, at: 'why' in by ? undefined : (by.at[i] ?? []) })), follow);
    if (value !== undefined) ends.push({ place, value });
  }
  return ends.length > 0 ? { usage, named, ends } : undefined;
}

/** What the end at `place` of `usage` is; `undefined` where the usage has it as what it is one of says, or its author gives it a value. */
function valueAt(model: Model, usage: ElementRecord, place: Place, own: { at: Connected[] } | { why: string }, above: { g: ElementRecord; at: Connected[] | undefined }[], follow: FollowEnd): EndValue | undefined {
  if ('why' in own) return own;
  const inPlace = new Set(place.map((e) => e.id));
  const given = model.children(usage.id).filter((f) => f.attrs.isEnd !== true && isUsage(f.eClass) && !isEmptyCopy(model, f) && redefinedClosure(model, f).some((g) => inPlace.has(g.id)));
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
  if ([usage, ...above.map(({ g }) => g), ...model.ancestors(usage.id), ...steps].some(isVaried)) return { why: 'a variation decides what it is connected to' };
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
  const planned = plan(model);
  if (planned.length === 0) return model;
  const copy = model.clone();
  // The general's before the special's, so the special's end redefines the one now between it and the definition.
  const depth = (p: PlannedUsage): number => generalizationsOf(copy, p.usage.id).length;
  for (const p of planned.map((q) => ({ q, d: depth(q) })).sort((a, b) => a.d - b.d).map((x) => x.q)) putIn(copy, p);
  return copy;
}

function putIn(m: Model, { usage, named, ends }: PlannedUsage): void {
  const holder = usage.id;
  if (!isUsage(usage.eClass)) {
    const { eClass, ownerId, declaredName, source, target, attrs } = usage;
    m.create(eClass, { id: `${holder}${RELATION}`, ownerId, ...(declaredName === undefined ? {} : { declaredName }), ...(source && { source }), ...(target && { target }), attrs });
    m.update(holder, { eClass: 'OccurrenceUsage', source: [], target: [], attrs: Object.fromEntries(Object.keys(attrs).filter((k) => k !== 'multiplicity').map((k) => [k, undefined])) as unknown as Record<string, AttrValue> });
    for (const t of named) m.create('FeatureTyping', { id: `${holder}::${t.id}`, ownerId: holder, source: [holder], target: [t.id] });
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
    else m.create(kind, { id, ownerId: holder, attrs });
    // Each end at this place that no other of them redefines: `end p : P;` in a special definition says no more than its place.
    const rest = own === undefined ? place : place.slice(1);
    const over = rest.filter((e) => !rest.some((f) => redefinedClosure(m, f).some((g) => g.id === e.id)));
    const said = new Set(own === undefined ? [] : redefinedClosure(m, own).map((g) => g.id));
    const near = new Map(over.filter((e) => !said.has(e.id)).map((e) => nearest(m, holder, at, e)).map((e) => [e.id, e] as const));
    for (const [k, e] of [...near.values()].entries()) {
      m.create('Redefinition', { id: `${id}::r${k}`, ownerId: at, source: [at], target: [e.id] });
      land(m, at, e.id, holder);
    }
    if ('why' in value) {
      // Unread, and so is each value the end would have by its type: one read there would be said of what is not known.
      const text = (path: readonly string[]): string => quote(`${path.length === 0 ? '' : `${path.join('.')} of `}the end ${name}: ${value.why.replace(/['\\`]/g, '')}`);
      withholdBelow(m, at, valuesBelow(m, m.require(at), (f) => f.eClass === 'AttributeUsage'), text);
    }
  }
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

/** The end reference a general of `holder` has for `end` by now, or `end` itself. */
function nearest(m: Model, holder: ElementId, id: ElementId, end: ElementRecord): ElementRecord {
  for (const g of generalizationsOf(m, holder)) {
    const hit = m.children(g.id).find((f) => f.id !== id && f.attrs.value !== undefined && redefinedClosure(m, f).some((x) => x.id === end.id));
    if (hit !== undefined) return hit;
  }
  return end;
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
  m.create(kind, { id: `${id}::beside`, ownerId: usage.ownerId, declaredName: name, attrs: { ...(kind === 'AttributeUsage' ? {} : { isRef: true }), value: value.path } });
  return quote(name);
}
