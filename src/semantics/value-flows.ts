/**
 * A FLOW BETWEEN TWO VALUES, `flow from a.y to b.u;`. It carries what `y` is to `u`, at some time: the two are not said to be equal, and
 * `u` may have been its own `default` before. So a relation over `u` is asked twice, by the values as they are stated and with the flow
 * as an equality. Where the word is the same it is right either way; where it is not, it hangs on when it is asked, and the answer is
 * undecided and names the flow.
 */
import type { Model } from '@core/index';
import { itemFlowsOf, type ItemFlowInfo } from './connectors';
import { effectiveQualifiedName } from './inheritance';
import type { Obligation } from './obligations';
import { readingFrom } from './path-values';

export type ValueFlow = ItemFlowInfo & { source: string; target: string };

/** The flows of the model from one attribute to another. */
export function valueFlowsOf(model: Model): ValueFlow[] {
  const isValue = (id: string | undefined): boolean => id !== undefined && model.get(id)?.eClass === 'AttributeUsage';
  return itemFlowsOf(model).filter((f): f is ValueFlow => model.get(f.id)?.attrs.isLibrary !== true && isValue(f.source) && isValue(f.target));
}

const equalities = new WeakMap<Model, { rev: number; reading: Model | undefined }>();

/** The reading `model` with each flow between two values as a binding of the two; `undefined` where there is none. */
export function flowsAsEqualities(model: Model): Model | undefined {
  const hit = equalities.get(model);
  if (hit?.rev === model.rev) return hit.reading;
  const flows = valueFlowsOf(model);
  const reading = flows.length === 0 ? undefined : readingFrom(model, (m) => {
    for (const f of flows) {
      const e = m.require(f.id);
      // As `bind b.u = a.y;` is held: what is given stands first, each end with what is said of it.
      const turned = Object.fromEntries(Object.entries(e.attrs).map(([k, v]) => [k.replace(/^(?:source|target)(?=[A-Z])/, (end) => (end === 'source' ? 'target' : 'source')), v]));
      m.create('BindingConnectorAsUsage', { id: `${f.id}::equality`, ownerId: e.ownerId, source: [...(e.target ?? [])], target: [...(e.source ?? [])], attrs: turned });
    }
  });
  equalities.set(model, { rev: model.rev, reading });
  // Asked of again, the flows of the reading are said already.
  if (reading !== undefined) equalities.set(reading, { rev: reading.rev, reading: undefined });
  return reading;
}

/** How many flows a composition took as equalities, for the line that counts them. */
export const flowsCounted = (n: number): string => `${n} item flow(s)${n === 0 ? '' : ', taken as equalities'}`;

/** `flow from P::a::y to P::b::u`. */
const spelled = (model: Model, f: ValueFlow): string => `\`flow from ${effectiveQualifiedName(model, f.source)} to ${effectiveQualifiedName(model, f.target)}\``;

/**
 * Why a word is not given that is another one with the flows as equalities. `asked`: the rows that ask, and all, of the reading with
 * these ({@link flowsAsEqualities}), by which the sentence names the flows that reach what is asked.
 */
export function flowSentence(model: Model, asked: { rows: readonly Obligation[]; all: readonly Obligation[] }): string {
  const every = valueFlowsOf(model);
  const met = flowsReached(every, asked.rows, asked.all);
  const flows = met.length === 0 ? every : met;
  const names = flows.slice(0, 3).map((f) => spelled(model, f)).join(', ') + (flows.length > 3 ? ', …' : '');
  return flows.length === 1
    ? `${names} carries a value here, and the answer is another one once it has: when it does is not said`
    : `${names} carry values here, and the answer is another one once they have: when they do is not said`;
}

function flowsReached(flows: readonly ValueFlow[], asking: readonly Obligation[], all: readonly Obligation[]): ValueFlow[] {
  const bySymbol = new Map<string, Obligation[]>();
  const told = new Set<string>();
  for (const r of all) {
    if (r.role !== 'axiom') continue;
    // What is a number for every thing of a type joins no two that have it.
    if (r.source === 'feature-value' && r.vars.length === 1) told.add(r.vars[0]!.qualifiedName);
    for (const v of r.vars) { const its = bySymbol.get(v.qualifiedName); if (its === undefined) bySymbol.set(v.qualifiedName, [r]); else its.push(r); }
  }
  const own = new Set(asking.flatMap((r) => r.vars.map((v) => v.qualifiedName)));
  const symbols = new Set(own);
  const met = new Set<string>();
  for (const s of symbols) for (const r of told.has(s) && !own.has(s) ? [] : bySymbol.get(s) ?? []) {
    met.add(r.instance?.baseId ?? r.element.id);
    for (const v of r.vars) symbols.add(v.qualifiedName);
  }
  return flows.filter((f) => met.has(`${f.id}::equality`));
}
