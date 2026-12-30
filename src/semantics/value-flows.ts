/**
 * A FLOW BETWEEN TWO VALUES, `flow from a.y to b.u;`. It carries what `y` is to `u`, at some time: the two are not said to be equal, and
 * `u` may have been its own `default` before. So a relation over `u` is asked twice, by the values as they are stated and with the flow
 * as an equality. Where the word is the same it is right either way; where it is not, it hangs on when it is asked, and the answer is
 * undecided and names the flow.
 */
import type { Model } from '@core/index';
import { itemFlowsOf, type ItemFlowInfo } from './connectors';
import { effectiveQualifiedName, redefinedClosure } from './inheritance';
import type { Obligation } from './obligations';
import { readingFrom } from './path-values';

export type ValueFlow = ItemFlowInfo & { source: string; target: string };

/** The flows of the model from one attribute to another. */
export function valueFlowsOf(model: Model): ValueFlow[] {
  const isValue = (id: string | undefined): boolean => id !== undefined && model.get(id)?.eClass === 'AttributeUsage';
  return itemFlowsOf(model).filter((f): f is ValueFlow => model.get(f.id)?.attrs.isLibrary !== true && isValue(f.source) && isValue(f.target));
}

const equalities = new WeakMap<Model, { rev: number; readings: Map<string, Model | undefined> }>();

/** The reading `model` with each flow between two values as a binding of the two, or each of `only`; `undefined` where there is none. */
export function flowsAsEqualities(model: Model, only?: readonly ValueFlow[]): Model | undefined {
  let memo = equalities.get(model);
  if (memo === undefined || memo.rev !== model.rev) equalities.set(model, (memo = { rev: model.rev, readings: new Map() }));
  const key = only === undefined ? 'all' : only.map((f) => f.id).join(' ');
  if (memo.readings.has(key)) return memo.readings.get(key);
  const flows = only ?? valueFlowsOf(model);
  const reading = flows.length === 0 ? undefined : readingFrom(model, (m) => {
    for (const f of flows) {
      const e = m.require(f.id);
      // As `bind b.u = a.y;` is held: what is given stands first, each end with what is said of it.
      const turned = Object.fromEntries(Object.entries(e.attrs).map(([k, v]) => [k.replace(/^(?:source|target)(?=[A-Z])/, (end) => (end === 'source' ? 'target' : 'source')), v]));
      m.create('BindingConnectorAsUsage', { id: `${f.id}::equality`, ownerId: e.ownerId, source: [...(e.target ?? [])], target: [...(e.source ?? [])], attrs: turned });
    }
  });
  memo.readings.set(key, reading);
  // Asked of again, the flows of the reading are said already.
  if (reading !== undefined) equalities.set(reading, { rev: reading.rev, readings: new Map([['all', undefined]]) });
  return reading;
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
 * and say nothing of what is asked here. `again`: whether a word is the same over a reading.
 */
export async function changedByFlows<T>(model: Model, changed: readonly T[], askedOf: (t: T) => FlowsAsked, again: (reading: Model) => Promise<(t: T) => boolean>): Promise<T[]> {
  const every = valueFlowsOf(model);
  const sets = new Map<string, { flows: ValueFlow[]; of: T[] }>();
  for (const t of changed) {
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
    const reading = flows.length === every.length || ++run > MAX_FLOW_SETS ? undefined : flowsAsEqualities(model, flows);
    if (reading === undefined) { out.push(...of); continue; }
    const same = await again(reading);
    out.push(...of.filter((t) => !same(t)));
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
  const lineOf = (id: string): string[] => (model.has(id) ? [id, ...redefinedClosure(model, model.require(id)).map((g) => g.id)] : []);
  const reads = (r: Obligation): void => { for (const id of [...r.vars.map((v) => v.featureId), ...(r.unreadDeps ?? [])]) for (const g of lineOf(id)) features.add(g); };
  rows.forEach(reads);
  for (const s of symbols) for (const r of told.has(s) && !own.has(s) ? [] : bySymbol.get(s) ?? []) {
    met.add(r.instance?.baseId ?? r.element.id);
    reads(r);
    for (const v of r.vars) symbols.add(v.qualifiedName);
  }
  const joined = flows.filter((f) => met.has(`${f.id}::equality`));
  const near = anything ? [...flows] : flows.filter((f) => joined.includes(f) || [f.source, f.target].some((id) => lineOf(id).some((g) => features.has(g))));
  return { joined, near };
}
