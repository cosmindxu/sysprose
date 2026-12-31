/**
 * A FLOW BETWEEN TWO VALUES, `flow from a.y to b.u;`. It carries what `y` is to `u`, at some time: the two are not said to be equal, and
 * `u` may have been its own `default` before. So a relation over `u` is asked twice, by the values as they are stated and with the flow
 * as an equality. Where the word is the same it is right either way; where it is not, it hangs on when it is asked, and the answer is
 * undecided and names the flow.
 *
 * Both answers are about one value each only where the value is SETTLED: no flow is to it, or exactly one, from a value that is settled,
 * and it has none of its own, a default included, or the number that the source has by itself. Any other, and all that is worked out from
 * it, is open for every definite word ({@link withoutUnsettled}): it is one number first and another then, and in a chain of flows a third.
 */
import { isUsage, type AttrValue, type ElementRecord, type Model } from '@core/index';
import { namesOf, statedBy } from './connected-ends';
import { itemFlowsOf, type ItemFlowInfo } from './connectors';
import { isPackage, isType, spelled as spelledName } from './asked-names';
import { effectiveFeatures, effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import type { Obligation } from './obligations';
import { noted, unreadCall, unreadText } from './calculation-calls';
import { redefining } from './need-not-be';
import { readAgain, readingFrom, writtenModel } from './path-values';
import { ownAt } from './said-beside';
import { statesValue } from './states-value';

export type ValueFlow = ItemFlowInfo & { source: string; target: string };

/**
 * The flows of the model that may give a value: one to a number, or to something that has one in it. What the flow is written with does not
 * matter, `in temp : Real` is a value as `in attribute temp : Real` is.
 */
export function valueFlowsOf(model: Model): ValueFlow[] {
  return itemFlowsOf(model).filter((f): f is ValueFlow => f.source !== undefined && f.target !== undefined && model.get(f.id)?.attrs.isLibrary !== true && model.has(f.source) && hasValue(model, f.target));
}

/** Is `id` a value, or has it one in it? */
function hasValue(model: Model, id: string, on: ReadonlySet<string> = new Set()): boolean {
  const f = model.get(id);
  if (f === undefined || f.attrs.isLibrary === true || on.has(id)) return false;
  return statesValue(model, f) || effectiveFeatures(model, id).some((x) => hasValue(model, x.id, new Set([...on, id])));
}

/** What stands where a feature of `m` does in something more special: `s.b.y` for the y of b in the type of s. */
export function moreSpecial(m: Model): (id: string) => ElementRecord[] {
  const specials = new Map<string, ElementRecord[]>();
  for (const x of m.all()) if (x.attrs.isLibrary !== true) for (const g of generalizationsOf(m, x.id)) if (g.attrs.isLibrary !== true) specials.set(g.id, [...(specials.get(g.id) ?? []), x]);
  const found = new Map<string, ElementRecord[]>();
  const below = (id: string): ElementRecord[] => {
    const known = found.get(id);
    if (known !== undefined) return known;
    found.set(id, []);
    const holder = m.get(m.require(id).ownerId ?? '');
    const line = new Set(lineOf(m, id));
    const holders = holder === undefined || isPackage(holder) ? [] : [...(specials.get(holder.id) ?? []), ...below(holder.id)];
    const there = holders.flatMap((h) => m.children(h.id).filter((x) => isUsage(x.eClass) && lineOf(m, x.id).some((g) => line.has(g))));
    const all = [...new Set([...redefining(m, id), ...there])].filter((x) => x.id !== id);
    found.set(id, all);
    return all;
  };
  return below;
}

/** The number `f` has by what it or its type states; no two texts are the same number. */
export const numberOf = (f: ElementRecord | undefined): string | undefined => (f === undefined ? undefined : typeof f.attrs.value === 'number' || typeof f.attrs.value === 'boolean' ? JSON.stringify([f.attrs.value, f.attrs.unit ?? null]) : `the text of ${f.id}`);

/** Why the first of `ids` is open that is, a target of a flow or a default that may be replaced ({@link ./open-defaults}); `undefined` where none is. */
export const whyLeftOpen = (model: Model, ids: readonly string[]): string | undefined => ids.filter((id) => model.get(id)?.attrs.leftOpen === true).map((id) => unreadCall(model, id)).find((why) => why !== undefined);

/** What a feature has in place of its value `own` where that may be another one: every word that could rest on it is open. */
export const leftOpen = (own: unknown, otherwise = ''): Record<string, AttrValue | undefined> => ({
  value: unreadText(String(own ?? otherwise)), valueText: undefined, unit: undefined, defaultValue: undefined, bodyPutIn: undefined, bodyUnread: true, leftOpen: true, ...(own === undefined || typeof own === 'number' ? { isNumberOpen: true } : {}),
});

/**
 * `model` with no value read that is not settled, `model` itself where there is none. A value stated in one place alone is held there; where
 * a type states it, in the part that the flow is to, and not for the others of the type.
 */
export function withoutUnsettled(model: Model): Model {
  const flows = valueFlowsOf(model);
  // The readings with the flows put in are compared with this one.
  if (flows.length === 0 || flows.some((f) => model.has(`${f.id}::equality`) || model.has(`${f.id}::equality1`))) return model;
  const unread = new Map<string, string[]>();
  const reading = readingFrom(model, (m) => {
    const each = flows.flatMap((f): { f: ValueFlow; source?: string; target: string }[] => {
      const [to, from] = [partsOf(model, f.target), partsOf(model, f.source)];
      if (to.size === 0) return [{ f, source: f.source, target: f.target }];
      return [...to.keys()].flatMap((way) => {
        const target = ownAt(m, f.target, namesOf(way) ?? []);
        return target === undefined ? [] : [{ f, target, ...(from.has(way) ? { source: ownAt(m, f.source, namesOf(way)!) } : {}) }];
      });
    });
    const below = moreSpecial(m);
    const settled = new Map<string, boolean>();
    /** Is what stands at `id`, and at each that redefines it, the same whenever it is asked? */
    const isSettled = (id: string): boolean => {
      const known = settled.get(id);
      if (known !== undefined) return known;
      // In a cycle nothing is.
      settled.set(id, false);
      const line = new Set([...lineOf(m, id), ...below(id).map((x) => x.id)]);
      const its = each.filter((e) => line.has(e.target));
      const is = its.length === 0 || (its.length === 1 && openAt(its[0]!).length === 0);
      settled.set(id, is);
      return is;
    };
    /** Where the value a flow is to is not settled: at that one, and at each that redefines it with a value of its own. */
    const openAt = (e: (typeof each)[number]): ElementRecord[] => {
      const nodes = [m.require(e.target), ...below(e.target).filter((x) => x.attrs.value !== undefined)];
      const line = new Set(lineOf(m, e.target));
      if (e.source === undefined || each.filter((o) => line.has(o.target)).length > 1 || !isSettled(e.source)) return nodes;
      const from = new Set([statedBy(m, m.require(e.source)), ...below(e.source).filter((x) => x.attrs.value !== undefined)].map(numberOf));
      return nodes.filter((n) => { const own = numberOf(statedBy(m, n)); return own !== undefined && !(from.size === 1 && from.has(own)); });
    };
    // What each has is read before any of them is marked: one may have it from another.
    for (const { e, n, own } of each.flatMap((e) => openAt(e).map((n) => ({ e, n, own: statedBy(m, n)?.attrs.value })))) {
      if (!unread.has(n.id)) m.setAttrs(n.id, leftOpen(own, effectiveNameOf(m, m.require(e.f.source))));
      unread.set(n.id, [...new Set([...(unread.get(n.id) ?? []), `${spelled(model, e.f)} carries a value here: which one there is when this is asked is not said`])]);
    }
  });
  return unread.size === 0 ? model : noted(reading, new Map(), unread, []);
}

const equalities = new WeakMap<Model, { rev: number; readings: Map<string, Model | undefined> }>();

/**
 * The reading `model` with each flow between two values as a binding of the two, or each of `only`; `undefined` where there is none. The
 * binding is written where the flow is, and all is read again ({@link readAgain}): it is what `bind b.u = a.y;` there would be, over the
 * ends of a connection and of two wholes too, and where such a binding is not read, neither is the flow.
 */
export function flowsAsEqualities(model: Model, only?: readonly ValueFlow[]): Model | undefined {
  return flowsBound(model, only, false);
}

/**
 * The same, once each has carried: a flow takes nothing from what it is from, which keeps its value, and what it is to has that one in
 * place of its own. As equalities, two that are stated and differ would leave neither. Where several are to one place it has what one of
 * them brings: a reading for each, and none where they are more than {@link MOST_TO_ONE}.
 */
export function flowsCarried(model: Model): Model[] {
  const every = valueFlowsOf(model);
  const to = new Map<string, ValueFlow[]>();
  for (const f of every) to.set(f.target, [...(to.get(f.target) ?? []), f]);
  const ways = Math.max(0, ...[...to.values()].map((fs) => fs.length));
  if (ways > MOST_TO_ONE) return [];
  return Array.from({ length: ways }, (_, k) => flowsBound(model, ways === 1 ? undefined : [...to.values()].map((fs) => fs[k % fs.length]!), true)).filter((m) => m !== undefined);
}
const MOST_TO_ONE = 4;

function flowsBound(model: Model, only: readonly ValueFlow[] | undefined, carried: boolean): Model | undefined {
  let memo = equalities.get(model);
  if (memo === undefined || memo.rev !== model.rev) equalities.set(model, (memo = { rev: model.rev, readings: new Map() }));
  const key = `${carried ? 'carried ' : ''}${only === undefined ? 'all' : only.map((f) => f.id).join(' ')}`;
  if (memo.readings.has(key)) return memo.readings.get(key);
  const every = only ?? valueFlowsOf(model);
  // Asked of again, the flows of such a reading are said already.
  const flows = every.some((f) => model.has(`${f.id}::equality`)) ? [] : every;
  const ends = new Map<string, string>();
  const targets = carried ? new Set(valueFlowsOf(model).flatMap((f) => [f.target, ...partsOf(model, f.target).values()]).flatMap((id) => lineOf(model, id))) : new Set<string>();
  const reading = flows.length === 0 ? undefined : withWritten(model, (m) => {
    for (const f of flows) {
      const e = m.require(writtenAs(model, f));
      // As `bind b.u = a.y;` is held: what is given stands first. The type of the flow and the names of its ends are those of the flow.
      const turned = Object.fromEntries(Object.entries({ sourceChain: e.attrs.targetChain, targetChain: e.attrs.sourceChain }).filter(([, v]) => v !== undefined));
      const [to, from] = [f.target, f.source].map((id) => partsOf(model, id));
      const [toPath, fromPath] = [pathTo(model, e.ownerId, f.target, e.attrs.targetChain), pathTo(model, e.ownerId, f.source, e.attrs.sourceChain)];
      // A whole is given with each number in it, whether or not one is known of the other.
      const each = to!.size > 0 && toPath !== undefined && fromPath !== undefined && [...to!.keys()].every((way) => from!.has(way)) ? [...to!] : [];
      if (carried) for (const id of each.length > 0 ? each.map(([, x]) => x) : [f.target]) withoutOwn(model, m, e.ownerId, id, each.length > 0 ? from!.get(each.find(([, x]) => x === id)![0])! : f.source, targets);
      each.forEach(([way, id], k) => m.create('BindingConnectorAsUsage', {
        id: `${f.id}::equality${k === 0 ? '' : k}`, ownerId: e.ownerId, source: [ownAt(m, f.target, namesOf(way)!) ?? id], target: [ownAt(m, f.source, namesOf(way)!) ?? from!.get(way)!], attrs: { ...turned, sourceChain: `${toPath}.${way}`, targetChain: `${fromPath}.${way}`, carries: true },
      }));
      if (each.length > 0) continue;
      ends.set(`${f.id}::equality`, endsOf(m.create('BindingConnectorAsUsage', { id: `${f.id}::equality`, ownerId: e.ownerId, source: [...(e.target ?? [])], target: [...(e.source ?? [])], attrs: { ...turned, carries: true } })));
      withoutDefault(m, e.ownerId, f.target);
    }
  });
  // A flow to `r.x`, where r is w, is one to `w.x`: no other name of a value is read on where a binding would hold it back.
  if (reading !== undefined && [...ends].some(([id, was]) => { const b = reading.get(id); return b === undefined || endsOf(b) !== was; })) notCarried.add(reading);
  memo.readings.set(key, reading);
  return reading;
}
/** The flow in the text: one with ends of its own has its relation beside it in a reading. */
const writtenAs = (model: Model, f: ValueFlow): string => String(model.get(f.id)?.attrs.relationOf ?? f.id);

/** The numbers in the whole `id`, by the way to each: `x` of `v`. */
function partsOf(model: Model, id: string, on: ReadonlySet<string> = new Set()): Map<string, string> {
  const out = new Map<string, string>();
  if (on.has(id)) return out;
  for (const f of effectiveFeatures(model, id)) {
    const name = effectiveNameOf(model, f);
    if (name === undefined || f.attrs.isLibrary === true || !hasValue(model, f.id)) continue;
    const below = partsOf(model, f.id, new Set([...on, id]));
    if (below.size === 0) out.set(spelledName(name), f.id);
    for (const [way, x] of below) out.set(`${spelledName(name)}.${way}`, x);
  }
  return out;
}

/** The readings with the flows as equalities where one gives a value that has another name by a reference. */
const notCarried = new WeakSet<Model>();
const endsOf = (e: ElementRecord): string => JSON.stringify([e.source, e.target, e.attrs.sourceChain, e.attrs.targetChain]);

/** The reading `model` of the same text with what `write` writes in it. */
function withWritten(model: Model, write: (text: Model) => void): Model {
  const text = writtenModel(model).clone();
  write(text);
  return readAgain(model, text);
}

/**
 * The reading `model` with each of `flows` as `assert constraint { b.u == a.y }` where it is written: read wherever that is, where a
 * binding of what a type hands on is not. For the engines that prove alone, as it gives `u` no value. `overDefault`: some `u` has a
 * `default`, which a binding replaces and an assertion contradicts: a design found is one all the same, and that there is none says
 * nothing. `undefined` where one is of more than a number: such an equation is not read.
 */
function flowsAsserted(model: Model, flows: readonly ValueFlow[]): { reading: Model; overDefault: boolean } | undefined {
  const said: { f: ValueFlow; expression: string }[] = [];
  for (const f of flows) {
    if ([f.source, f.target].some((id) => !statesValue(model, model.require(id)) || effectiveFeatures(model, id).some((x) => x.attrs.isLibrary !== true))) return undefined;
    const { ownerId, attrs } = model.require(f.id);
    const [from, to] = [pathTo(model, ownerId, f.source, attrs.sourceChain), pathTo(model, ownerId, f.target, attrs.targetChain)];
    if (from === undefined || to === undefined) return undefined;
    said.push({ f, expression: `${to} == ${from}` });
  }
  const reading = withWritten(model, (m) => {
    for (const { f, expression } of said) m.create('ConstraintUsage', { id: `${f.id}::equality`, ownerId: m.require(writtenAs(model, f)).ownerId, attrs: { requirementRole: 'assert', declares: 'constraint', expression } });
    for (const { f } of said) withoutDefault(m, m.require(writtenAs(model, f)).ownerId, f.target);
  });
  // One that redefines what is given is given it too, and may say a default of its own.
  const given = new Set(flows.flatMap((f) => [f.target, ...redefinedClosure(model, model.require(f.target)).map((g) => g.id)]));
  const isGiven = (x: ElementRecord): boolean => given.has(x.id) || redefinedClosure(reading, x).some((g) => given.has(g.id));
  return { reading, overDefault: reading.all().some((x) => x.attrs.defaultValue === true && x.attrs.isLibrary !== true && isGiven(x)) };
}

/** The path the feature `id` has from `ownerId`, as it is written there or by its names; `undefined` where one has none. */
function pathTo(model: Model, ownerId: string | null, id: string, chain: unknown): string | undefined {
  if (typeof chain === 'string') return chain;
  const steps: string[] = [];
  for (let at = model.get(id); at !== undefined && at.id !== ownerId; at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
    const name = effectiveNameOf(model, at);
    if (name === undefined || isType(at)) return undefined;
    steps.unshift(spelledName(name));
    if (at.ownerId === ownerId) return steps.join('.');
    // What a package holds is found by its name from anywhere in it.
    if (at.ownerId !== null && isPackage(model.get(at.ownerId))) return [effectiveQualifiedName(model, at.ownerId), ...steps.slice(0, 1)].join('::') + steps.slice(1).map((x) => `.${x}`).join('');
  }
  return undefined;
}

/** What a flow of its own type is to is given in each of that type: its `default` is that of none, once the flow has carried. */
function withoutDefault(m: Model, ownerId: string | null, target: string): void {
  const { attrs, ownerId: holder } = m.require(target);
  if (attrs.defaultValue === true && holder === ownerId) m.setAttrs(target, { value: undefined, defaultValue: undefined });
}

/** `id` and each feature it redefines. */
const lineOf = (model: Model, id: string): string[] => [id, ...redefinedClosure(model, model.require(id)).map((g) => g.id)];

/**
 * What is stated of `target`, by itself, by what it is one of or by one that is it, is gone where the flow has carried another value there.
 * Where it is that of a type, for others of which there is no such flow, it is there until another one comes. `source`, and what both have
 * by one line, keeps its own: a default of it that nothing else replaces, no other flow either, is its value.
 */
function withoutOwn(model: Model, m: Model, holder: string | null, target: string, source: string, targets: ReadonlySet<string>): void {
  const [its, kept] = [new Set(lineOf(model, target)), new Set(lineOf(model, source))];
  // A number in a whole may be one that the reading alone has in that part.
  const at = (id: string | null): ElementRecord | undefined => (id === null ? undefined : (m.get(id) ?? model.get(id)));
  const isGivenHere = (x: ElementRecord): boolean => { for (let up = at(x.ownerId); up !== undefined; up = at(up.ownerId)) { if (up.id === holder) return true; if (isType(up)) return false; } return holder === null; };
  const stated = m.all().filter((x) => x.attrs.value !== undefined && x.attrs.isLibrary !== true && model.has(x.id));
  for (const x of stated) {
    const isOne = lineOf(model, x.id).includes(target);
    if (kept.has(x.id) || !(its.has(x.id) || isOne)) continue;
    if (isGivenHere(at(target)!) ? isOne : false) m.setAttrs(x.id, { value: undefined, valueText: undefined, defaultValue: undefined });
    else m.setAttrs(x.id, { defaultValue: true });
  }
  for (const x of stated) if (kept.has(x.id) && !its.has(x.id) && !targets.has(x.id) && x.attrs.defaultValue === true && !stated.some((o) => o !== x && lineOf(model, o.id).includes(x.id))) m.setAttrs(x.id, { defaultValue: undefined });
}

/** How many flows a composition took as equalities, for the line that counts them. */
export const flowsCounted = (n: number): string => `${n} item flow(s)${n === 0 ? '' : ', taken as equalities'}`;

/** `flow from P::a::y to P::b::u`. */
const spelled = (model: Model, f: ValueFlow): string => `\`flow from ${effectiveQualifiedName(model, f.source)} to ${effectiveQualifiedName(model, f.target)}\``;

/** What asks, and all rows, of the reading with the flows as equalities ({@link flowsAsEqualities}). */
export interface FlowsAsked {
  rows: readonly Obligation[];
  all: readonly Obligation[];
}

/** Why a word is not given that is another one with the flows as equalities, or none: it names those that reach what is asked. */
export function flowSentence(model: Model, asked: FlowsAsked): string {
  const every = valueFlowsOf(model);
  const { joined, near } = flowsReached(model, every, asked);
  const flows = joined.length > 0 ? joined : near.length > 0 ? near : every;
  const names = flows.slice(0, 3).map((f) => spelled(model, f)).join(', ') + (flows.length > 3 ? ', …' : '');
  return flows.length === 1
    ? `${names} carries a value here, and the answer may be another one once it has: when it does is not said`
    : `${names} carry values here, and the answer may be another one once they have: when they do is not said`;
}

/** So many sets of flows are asked on their own in one run, past it a word that is another one with all of them is none. */
const MAX_FLOW_SETS = 16;

/**
 * Of the words that are other ones with every flow as an equality, those that are other ones with the flows alone that may have to do
 * with them. Two values that are stated and are not the same, joined by a flow somewhere else, leave no design at all as an equality,
 * and say nothing of what is asked here. `again`: whether a word is the same over a reading. `isOfNone`: does the word say that there is
 * no design of some kind, by the values as they are stated?
 */
export async function changedByFlows<T>(model: Model, changed: readonly T[], askedOf: (t: T) => FlowsAsked, again: (reading: Model) => Promise<(t: T) => boolean>, isOfNone: (t: T) => boolean): Promise<T[]> {
  const every = valueFlowsOf(model);
  const sets = new Map<string, { flows: ValueFlow[]; of: T[] }>();
  // With each value in the place of the one that was there.
  const kept: ((t: T) => boolean)[] = [];
  for (const carried of changed.length === 0 ? [] : flowsCarried(model)) kept.push(await again(carried));
  for (const t of changed.filter((x) => kept.length === 0 || !kept.every((is) => is(x)))) {
    const asked = askedOf(t);
    // What is not found among the rows may be about anything.
    const flows = asked.rows.length === 0 ? every : flowsReached(model, every, asked).near;
    const key = flows.map((f) => f.id).join(' ');
    const its = sets.get(key);
    if (its === undefined) sets.set(key, { flows, of: [t] });
    else its.of.push(t);
  }
  const out: T[] = [];
  let run = 0;
  for (const { flows, of } of sets.values()) {
    if (flows.length === 0) continue;
    if (++run > MAX_FLOW_SETS) { out.push(...of); continue; }
    // With all of them as bindings it has been asked.
    const bound = flows.length === every.length ? undefined : flowsAsEqualities(model, flows);
    const same = bound === undefined ? () => false : await again(bound);
    const open = of.filter((t) => !same(t));
    // An assertion says nothing of the other names of a value.
    const asserted = open.length === 0 || notCarried.has(bound ?? flowsAsEqualities(model)!) ? undefined : flowsAsserted(model, flows);
    const holds = asserted === undefined ? () => false : await again(asserted.reading);
    out.push(...open.filter((t) => !holds(t) || (asserted!.overDefault && isOfNone(t))));
  }
  return out;
}

/** `joined`: the flows a relation joins to what is asked. `near`: these, and those from or to a feature that is read on the way, whatever has it. */
function flowsReached(model: Model, flows: readonly ValueFlow[], { rows, all }: FlowsAsked): { joined: ValueFlow[]; near: ValueFlow[] } {
  const bySymbol = new Map<string, Obligation[]>();
  const told = new Set<string>();
  let anything = false;
  for (const r of all) {
    if (r.role !== 'axiom') continue;
    if (r.readsAnything === true) anything = true;
    // What is a number for every thing of a type joins no two that have it.
    if (r.source === 'feature-value' && r.vars.length === 1) told.add(r.vars[0]!.qualifiedName);
    for (const v of r.vars) { const its = bySymbol.get(v.qualifiedName); if (its === undefined) bySymbol.set(v.qualifiedName, [r]); else its.push(r); }
  }
  const own = new Set(rows.flatMap((r) => r.vars.map((v) => v.qualifiedName)));
  const symbols = new Set(own);
  const features = new Set<string>();
  const met = new Set<string>();
  const lineAt = (id: string): string[] => (model.has(id) ? lineOf(model, id) : []);
  /** The end of a flow with all that is in it: `flow a.v to b.v` gives `b.v.x`. */
  const inEnd = (id: string, on: ReadonlySet<string> = new Set()): string[] => (on.has(id) || model.get(id)?.attrs.isLibrary === true ? [] : [...lineAt(id), ...effectiveFeatures(model, id).flatMap((x) => inEnd(x.id, new Set([...on, id])))]);
  const reads = (r: Obligation): void => { for (const id of [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? [])]) for (const g of lineAt(id)) features.add(g); };
  rows.forEach(reads);
  for (const s of symbols) for (const r of told.has(s) && !own.has(s) ? [] : bySymbol.get(s) ?? []) {
    met.add(r.instance?.baseId ?? r.element.id);
    reads(r);
    for (const v of r.vars) symbols.add(v.qualifiedName);
  }
  const joined = flows.filter((f) => [...met].some((id) => id.startsWith(`${f.id}::equality`)));
  // What a condition read to choose which thing a name is, no row reads.
  const choosing = new Set(model.all().flatMap((e) => Object.keys(e.attrs.chosenOn ?? {})));
  const near = anything ? [...flows] : flows.filter((f) => joined.includes(f) || inEnd(f.target).some((g) => choosing.has(g)) || [f.source, f.target].some((id) => inEnd(id).some((g) => features.has(g))));
  return { joined, near };
}
