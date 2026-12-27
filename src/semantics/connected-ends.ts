/**
 * The ends of a connection's definition, and what each usage of it connects to them.
 *
 * An end of a connection is the feature it is connected to (KerML 7.4.6, SysML v2 7.13.2): over `interface def Fasten { end
 * nut : NutPort; … }`, the `nut` of `interface i : Fasten connect w.n to h.s;` is w's n, with the values stated there. The
 * definition says only what every end has.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition } from '@core/index';
import { effectiveNameOf, generalizationsOf } from './inheritance';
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
  return el.attrs.definedBy.split(', ').flatMap((name) => {
    for (let scope = el.ownerId; ; scope = model.get(scope)?.ownerId ?? null) {
      const hit = resolveName(model, scope, name);
      if (hit !== undefined && isDefinition(hit.eClass)) return [hit];
      if (scope === null) return [];
    }
  });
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
    if (usage.attrs.isLibrary === true || usage.ownerId === null || isDefinition(usage.eClass)) continue;
    const text = usage.attrs.unparsedText;
    if (typeof text === 'string') {
      // What it connects is not read, so of a definition its text names no end is.
      const words = new Set(text.match(/[\p{L}_][\p{L}\p{N}_]*|'(?:\\.|[^'\\])*'/gu) ?? []);
      const named = definitions.filter((d) => d.declaredName !== undefined && (words.has(d.declaredName) || words.has(`'${d.declaredName}'`)));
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
