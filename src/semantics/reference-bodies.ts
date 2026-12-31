/**
 * What is written in the body of a reference is said of the thing it is.
 *
 * `ref part r : A = a { constraint ok { x <= 2.0 } }`: r is a, so the `x` in it is a's (KerML 7.3.4.6: the value of a feature is what it
 * is). A check looks `x` up among what r has, and that is what its type gives: it was read at the default of A where a has 5. Written
 * `r.x`, every reader follows the value of r ({@link ./one-thing}), in each place that has r at what it is there; so each name of the body
 * that r has from its type, or says anew, is put in so. What the body itself adds, and what stands around r, keeps its name. A binding
 * in it, `bind k = x;`, is read as `bind r.k = r.x;` beside r.
 */
import { isUsage, unquoteName, type AttrValue, type ElementId, type ElementRecord, type Model } from '@core/index';
import { callsNotedAs, FIELDS, noted, unreadText, writtenText, type PutInText } from './calculation-calls';
import { firstNamed, namesOf, quote, statedBy } from './connected-ends';
import { isBindingEdge } from './connectors';
import { partsOf, textOf, tokensOf, WORDS, isSign } from './expression-tokens';
import { effectiveNameOf, redefinedClosure } from './inheritance';
import { land, STEP_KINDS } from './path-values';

/** Is `f` given another thing, which it is then? */
export const isAnother = (model: Model, f: ElementRecord): boolean =>
  isUsage(f.eClass) && f.attrs.isEnd !== true && (STEP_KINDS.has(f.eClass) || f.attrs.isRef === true) && typeof statedBy(model, f)?.attrs.value === 'string';

export function bodiesSaidOfWhatItIs(model: Model): Model {
  const given = model.all().filter((q) => q.attrs.isLibrary !== true && isAnother(model, q) && model.children(q.id).length > 0);
  if (given.length === 0) return model;
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const unread = new Map<ElementId, string[]>();
  const put: PutInText[] = [];
  const bindings: { edge: ElementRecord; to: ElementId; ends: (readonly string[] | undefined)[] }[] = [];
  for (const q of given) for (const el of model.descendants(q.id)) {
    if (el.attrs.isLibrary === true) continue;
    if (isBindingEdge(el)) {
      const ends = bindingSaid(model, q, el);
      if (ends !== undefined) bindings.push({ edge: el, to: q.ownerId!, ends });
      continue;
    }
    for (const field of FIELDS) {
      const text = changes.get(el.id)?.[field] ?? el.attrs[field];
      if (typeof text !== 'string') continue;
      const said = inItsNames(model, q, el, text);
      if (said === text) continue;
      changes.set(el.id, { ...changes.get(el.id), [field]: said ?? unreadText(text), ...(field === 'value' ? { valueText: undefined, unit: undefined } : {}) });
      if (said === undefined) unread.set(el.id, [...(unread.get(el.id) ?? []), `\`${text}\` is written in \`${effectiveNameOf(model, q) ?? 'a part without a name'}\`, which is another part, and this tool does not read which name of it is of that`]);
      else put.push({ id: el.id, field, written: writtenText(el, field), formula: said });
    }
  }
  if (bindings.length === 0) return changes.size === 0 ? model : noted(model, changes, unread, put);
  const copy = model.clone();
  for (const { edge, to, ends } of bindings) {
    const [source, target] = ends.map((path, k) => (path === undefined ? (k === 0 ? edge.source : edge.target)?.[0] : ownAt(copy, to, path)));
    if (source === undefined || target === undefined) continue;
    copy.reparent(edge.id, to);
    copy.update(edge.id, { source: [source], target: [target] });
    copy.setAttrs(edge.id, { ...(ends[0] && { sourceChain: undefined }), ...(ends[1] && { targetChain: undefined }) });
  }
  callsNotedAs(model, copy);
  return noted(copy, changes, unread, put);
}

/** The two ends of the binding `b` in the body of `q`, each as the path to it beside `q`, or `undefined` for one around it; `undefined` where neither is of what `q` is. */
function bindingSaid(model: Model, q: ElementRecord, b: ElementRecord): (readonly string[] | undefined)[] | undefined {
  const own = effectiveNameOf(model, q);
  if (q.ownerId === null || own === undefined) return undefined;
  const ends = [[b.attrs.sourceChain, b.source?.[0]], [b.attrs.targetChain, b.target?.[0]]].map(([chain, id]): { path?: readonly string[]; isIts: boolean } => {
    const f = model.get(String(id));
    if (f === undefined) return { isIts: false };
    // The end is the feature of the body itself, or one there is a path to from where the binding is.
    const down = [f, ...model.ancestors(f.id)];
    const depth = down.findIndex((e) => e.id === q.id);
    if (typeof chain !== 'string' && depth >= 0) {
      const names = down.slice(0, depth + 1).reverse().map((e) => effectiveNameOf(model, e));
      return names.includes(undefined) ? { isIts: false } : { path: names as string[], isIts: isOfWhatItIs(model, q, f) };
    }
    const text = typeof chain === 'string' ? chain : quote(effectiveNameOf(model, f) ?? '');
    const said = inItsNames(model, q, b, text, true);
    // `r.x` in r is what r has already.
    if (said === undefined || (said === text && namesOf(text)?.[0] !== own)) return { isIts: false };
    return { path: namesOf(said), isIts: said === text || inItsNames(model, q, b, text) !== text };
  });
  return ends.some((e) => e.isIts) ? ends.map((e) => e.path) : undefined;
}

/** The feature at the end of `path` from `from`, each step one of the step before: a copy that says nothing where it has it from a general. */
function ownAt(m: Model, from: ElementId, path: readonly string[]): ElementId | undefined {
  let at = from;
  for (const name of path) {
    const f = firstNamed(m, at, name);
    if (f === undefined) return undefined;
    if (f.ownerId === at) { at = f.id; continue; }
    const id = `${at}::said::${f.id}`;
    // Of two types that each have one of the name, the one found can be of the second with the copy there already.
    if (m.has(id)) { at = id; continue; }
    m.create(f.eClass, { id, ownerId: at, declaredName: name, attrs: { implicit: true, ...(f.attrs.isRef === true ? { isRef: true } : {}) } });
    m.create('Redefinition', { id: `${id}::r`, ownerId: id, source: [id], target: [f.id] });
    land(m, id, f.id, at);
    at = id;
  }
  return at;
}

/** Has `q` its feature `f` from what it is? What the body says anew is a feature of that; what it adds is its own. */
function isOfWhatItIs(model: Model, q: ElementRecord, f: ElementRecord): boolean {
  const isInside = (x: ElementRecord): boolean => model.ancestors(x.id).some((a) => a.id === q.id);
  return f.attrs.isLibrary !== true && (!isInside(f) || redefinedClosure(model, f).some((g) => !isInside(g)));
}

/**
 * `text`, of `el` in the body of `q`, with each name that `q` has from what it is said as `q.name`, or with `isAll` each name that `q` has;
 * `undefined` where one cannot be told.
 */
function inItsNames(model: Model, q: ElementRecord, el: ElementRecord, text: string, isAll = false): string | undefined {
  const tokens = tokensOf(text);
  // From the inside out: what has the text, down from `q`. The feature a value is of is no scope of it.
  const line = [el, ...model.ancestors(el.id)];
  const scopes = line.slice(isUsage(el.eClass) && typeof el.attrs.expression === 'string' ? 0 : 1, line.findIndex((e) => e.id === q.id) + 1);
  const isIts = (f: ElementRecord): boolean => isAll || isOfWhatItIs(model, q, f);
  const own = effectiveNameOf(model, q);
  let isLost = false;
  const out = tokens.map((t, i) => {
    if (t.is !== 'name' || WORDS.has(t.text) || isSign(tokens[i - 1], '.') || isSign(tokens[i - 1], '#')) return t;
    const first = unquoteName(partsOf(t.text)[0]!)!;
    const k = scopes.findIndex((s) => firstNamed(model, s.id, first) !== undefined);
    if (k < 0 || scopes[k] === el || ![firstNamed(model, scopes[k]!.id, first)!, ...scopes.slice(k, -1)].every(isIts)) return t;
    const steps = scopes.slice(k, -1).reverse().map((s) => effectiveNameOf(model, s));
    if (own === undefined || steps.includes(undefined) || scopes.some((s) => firstNamed(model, s.id, own) !== undefined) || t.text.includes('::')) { isLost = true; return t; }
    return { ...t, text: [own, ...(steps as string[])].map(quote).concat(t.text).join('.') };
  });
  return isLost ? undefined : textOf(out);
}
