/**
 * ANOTHER NAME OF A PART. `ref part r : C = c1;` (a feature value is a binding, KerML 7.4.11), `bind r = c1;` (SysML 7.13.3) and
 * `ref part r :> c1;` with one of each (KerML 7.3.4.4: what a subset has is had by what it subsets, and that is one) say that r IS c1.
 * So what is promised of r is promised of c1, and `r.y` is `c1.y`. Read as a part of its own, r kept its promise and c1 was free.
 *
 * What says so and is not a plain path to a part of the same one, or may be given anew (a `default`), is `unread`: which part r is,
 * is then not told.
 */
import type { ElementRecord, Model } from '@core/index';
import { isUsage } from '@core/index';
import { effectiveFeatures, generalizationsOf, redefinedClosure } from './inheritance';
import { featureNamed, STEP_KINDS } from './path-values';

const PATH = /^\s*[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*\s*$/;
const once = (many: unknown): boolean => many === undefined || /^\s*\[?\s*1\s*(?:\.\.\s*1\s*)?\]?\s*$/.test(String(many));
const isRef = (f: ElementRecord): boolean => f.attrs.isRef === true;

const cache = new WeakMap<Model, { rev: number; of: Map<string, ReturnType<typeof read>> }>();

/** The path from `scope` to the part its feature `f` is another name of; `undefined` where it is one of its own. */
export function otherNameOf(model: Model, scope: ElementRecord, f: ElementRecord): ElementRecord[] | 'unread' | undefined {
  if (!STEP_KINDS.has(f.eClass)) return undefined;
  let kept = cache.get(model);
  if (kept === undefined || kept.rev !== model.rev) cache.set(model, (kept = { rev: model.rev, of: new Map() }));
  const key = `${scope.id} ${f.id}`;
  if (!kept.of.has(key)) kept.of.set(key, read(model, scope, f));
  return kept.of.get(key);
}

function read(model: Model, scope: ElementRecord, f: ElementRecord): ElementRecord[] | 'unread' | undefined {
  const line = [f, ...redefinedClosure(model, f)].filter((g) => g.attrs.isLibrary !== true);
  const ids = new Set(line.map((g) => g.id));
  const isIt = (x: ElementRecord): boolean => ids.has(x.id) || redefinedClosure(model, x).some((g) => g.id === f.id);
  const kinds = [scope, ...generalizationsOf(model, scope.id)].filter((g) => g.attrs.isLibrary !== true);
  const holders = new Set(kinds.map((g) => g.id));
  /** The way from the scope to a part it, or a part of it, holds. */
  const wayTo = (end: ElementRecord): ElementRecord[] | 'unread' => {
    const way: ElementRecord[] = [];
    for (let at: ElementRecord | undefined = end; at !== undefined && isUsage(at.eClass); at = at.ownerId === null ? undefined : model.get(at.ownerId)) {
      way.unshift(at);
      if (at.ownerId !== null && holders.has(at.ownerId)) return way;
    }
    return 'unread';
  };
  /** As it reads where `by` says it; an heir has it by the name it gives it. */
  const along = (names: readonly string[], by: ElementRecord): ElementRecord[] | 'unread' => {
    const way: ElementRecord[] = [];
    for (let at = model.get(by.ownerId ?? '') ?? scope; way.length < names.length; at = way.at(-1)!) {
      const next = featureNamed(model, at.id, names[way.length]!);
      if (next === undefined || !STEP_KINDS.has(next.eClass)) return 'unread';
      way.push(next);
    }
    return way;
  };
  const found: (ElementRecord[] | 'unread')[] = [];

  const given = line.find((g) => g.attrs.value !== undefined && g.attrs.value !== null);
  if (given !== undefined) {
    const text = String(given.attrs.value);
    found.push(given.attrs.defaultValue === true || given.attrs.initialValue === true || !PATH.test(text) ? 'unread' : along(text.split('.').map((n) => n.trim()), given));
  }
  const features = effectiveFeatures(model, scope.id);
  const place = (x: ElementRecord): number => features.findIndex((g) => g.id === x.id || redefinedClosure(model, g).some((h) => h.id === x.id));
  for (const b of kinds.flatMap((g) => model.children(g.id))) {
    if (b.eClass !== 'BindingConnectorAsUsage' && b.eClass !== 'BindingConnector') continue;
    const [left, right] = [model.get(b.source?.[0] ?? ''), model.get(b.target?.[0] ?? '')];
    if (left === undefined || right === undefined) continue;
    const other = isIt(left) ? right : isIt(right) ? left : undefined;
    if (other === undefined || isIt(other) || !STEP_KINDS.has(other.eClass)) continue;
    // Of two names one is the part's: that of the one held here, and of two alike the first.
    const itself = isRef(f) === isRef(other) ? other.ownerId !== null && holders.has(other.ownerId) && place(f) < place(other) : !isRef(f);
    if (!itself) found.push(wayTo(other));
  }
  for (const g of line) {
    for (const r of model.relationshipsFrom(g.id)) {
      if (r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
      const [to] = (r.target ?? []).map((id) => model.get(id));
      if (to === undefined || to.attrs.isLibrary === true || isIt(to) || !STEP_KINDS.has(to.eClass)) continue;
      // Of several, it is one of them, and nothing says which.
      if (!line.every((x) => once(x.attrs.multiplicity)) || ![to, ...redefinedClosure(model, to)].every((x) => once(x.attrs.multiplicity))) continue;
      const chain = r.attrs.chain;
      const way = typeof chain === 'string' ? along(chain.split('.').map((n) => n.trim()), g) : to.ownerId !== null && holders.has(to.ownerId) ? [to] : undefined;
      // `part engine :> engines;` of a package subsets what no system holds.
      if (way !== undefined) found.push(way);
    }
  }
  const ways = found.filter((w): w is ElementRecord[] => w !== 'unread');
  if (found.length === 0) return undefined;
  if (ways.length < found.length) return 'unread';
  const key = (w: readonly ElementRecord[]): string => w.map((e) => e.declaredName ?? e.id).join('.');
  return new Set(ways.map(key)).size === 1 ? ways[0] : 'unread';
}
