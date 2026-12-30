/**
 * The names in the texts of a model, followed through an edit.
 *
 * A name in a formula or an import is text: when what it names gets another name, or another place, the text stays as it was and
 * may find another feature, and a limit that was broken is then shown as kept. So a rename writes the new name where the old one
 * was said, and what an edit makes a name mean otherwise is told.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, unquoteName } from '@core/index';
import { effectiveNameOf, effectiveQualifiedName } from '@semantics/inheritance';
import { HOLDS_NAMES, namesOf, saidIn, textsAt, type Held, type Said } from './names-said';
import { featureCopied, importedText, isStaleCopy, pathTo, quoteName } from './serializer';

/** A name whose meaning an edit changed, and which was not written anew. */
export interface NameReadOtherwise {
  /** The element whose text says it. */
  id: ElementId;
  name: string;
  was: string;
  /** What it names now, or `undefined` where it names nothing. */
  now?: string;
}

interface Text {
  id: ElementId;
  held: Held;
  said: Said[];
}

function putText(model: Model, el: ElementRecord, { field, at, text }: Held): void {
  if (field === 'declaredName' || field === 'filled') model.update(el.id, { declaredName: /^'(?:\\.|[^'\\])*'$/.test(text) ? unquoteName(text) : text });
  else if (at !== undefined) model.setAttrs(el.id, { [field]: (el.attrs[field] as AttrValue[]).map((x, i) => (i === at ? text : x)) as AttrValue });
  else model.setAttrs(el.id, { [field]: HOLDS_NAMES[field] === 'end' ? unquoteName(text) : field === 'unit' ? text.replace(/'(?:\\.|[^'\\])*'/g, (q) => unquoteName(q)!) : text });
}

function textsOf(model: Model, asked?: ReadonlySet<string>): Text[] {
  const out: Text[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    for (const held of textsAt(model, el, asked)) {
      const said = saidIn(model, el, held, asked);
      if (said.length > 0) out.push({ id: el.id, held, said });
    }
  }
  return out;
}
/** What `held` was before the edit, as it is now. */
const heldNow = (model: Model, el: ElementRecord, { field, at }: Held): Held | undefined =>
  field === 'filled' ? (el.declaredName === undefined ? undefined : { field, text: quoteName(el.declaredName) }) : textsAt(model, el).find((h) => h.field === field && h.at === at);

/**
 * Make `change`, a rename where `renamed` says of what, and let the texts of the model follow: a name of what has another name now
 * is written anew, and an import is written as the path to what it imports. Told is each name that means another thing after it.
 */
export function followNames(model: Model, change: () => void, renamed?: { id: ElementId; to: (string | undefined)[] }): NameReadOtherwise[] {
  const el = renamed === undefined ? undefined : model.get(renamed.id);
  const asked = el === undefined ? undefined : new Set([...namesOf(model, el), ...renamed!.to].filter((n): n is string => n !== undefined));
  const texts = textsOf(model, asked);
  const names = new Map<ElementId, (string | undefined)[]>();
  const paths = new Map<ElementId, string>();
  for (const t of texts) {
    for (const s of t.said) {
      for (const id of s.means) {
        if (id === undefined || names.has(id)) continue;
        names.set(id, namesOf(model, model.require(id)));
        paths.set(id, effectiveQualifiedName(model, id));
      }
    }
  }
  /** The copies that connections leave, each with what it copies, and which of the names of that it goes by. */
  const copies = el === undefined ? [] : model.all().filter((c) => c.attrs.implicit === true && c.attrs.isLibrary !== true && [c.declaredName, c.attrs.endHead].some((n) => typeof n === 'string' && asked!.has(n)) && !isStaleCopy(model, c)).flatMap((copy) => {
    const of = featureCopied(model, copy);
    const called = of === undefined ? [] : namesOf(model, of);
    return of === undefined ? [] : [{ id: copy.id, of: of.id, name: called.indexOf(copy.declaredName), head: typeof copy.attrs.endHead === 'string' ? called.indexOf(copy.attrs.endHead) : -1 }];
  });
  /** What each redefinition is written by: `:>> m` says a name too, and a feature with no other has it from there. */
  const redefined = el !== undefined ? [] : model.all().filter((e) => e.eClass === 'Redefinition' && e.attrs.isLibrary !== true).flatMap((e) => {
    const [feature, of] = [model.get(e.source?.[0] ?? ''), model.get(e.target?.[0] ?? '')];
    const name = of === undefined ? undefined : effectiveNameOf(model, of);
    if (feature === undefined || feature.attrs.implicit === true || of === undefined || name === undefined) return [];
    return [{ id: e.id, feature: feature.id, name: typeof e.attrs.chain === 'string' ? e.attrs.chain : quoteName(name), was: effectiveQualifiedName(model, of.id) }];
  });
  change();

  // What it redefines is gone: the author's `:>> m = 9;` is kept as it is written, not as a value with no name.
  const lost = redefined.filter((e) => !model.has(e.id) && model.has(e.feature) && !model.relationshipsFrom(e.feature).some((x) => x.eClass === 'Redefinition'));
  for (const e of lost) {
    const kept = model.require(e.feature).attrs.redefines;
    model.setAttrs(e.feature, { redefines: [...(Array.isArray(kept) ? kept : []), e.name] as AttrValue });
  }
  for (const c of copies) {
    const [copy, of] = [model.get(c.id), model.get(c.of)];
    if (copy === undefined || of === undefined) continue;
    const [name, head] = [namesOf(model, of)[c.name], namesOf(model, of)[c.head]];
    // Where something else there has the new name, the end stays as it is written.
    const other = (n: string): boolean => model.children(copy.ownerId!).some((x) => x.id !== copy.id && !isRelationship(x.eClass) && namesOf(model, x).includes(n));
    if (name !== undefined && name !== copy.declaredName && !other(name)) model.update(copy.id, { declaredName: name });
    if (head !== undefined && head !== copy.attrs.endHead && !other(head)) model.setAttrs(copy.id, { endHead: head });
  }
  for (const t of texts) {
    const at = model.get(t.id);
    if (at === undefined) continue;
    if (el === undefined) {
      // A path that says what a relationship goes to is one with it: it starts anew from where its first step is now.
      const path = /^(?:chain|sourceChain|targetChain)$/.test(t.held.field) ? t.said[0] : undefined;
      const [first, last] = [path?.means[0], path?.means.at(-1)];
      if (path === undefined || first === undefined || last === undefined || !model.has(first) || saidIn(model, at, t.held)[0]?.means.at(-1) === last) continue;
      const from = isRelationship(at.eClass) && t.held.field === 'chain' ? model.get(at.source?.[0] ?? '') : at;
      const text = pathTo(model, first, from?.ownerId ?? null, from?.id) + t.held.text.slice(path.at + path.parts[0]!.length);
      if (saidIn(model, at, { ...t.held, text })[0]?.means.at(-1) === last) putText(model, at, { ...t.held, text });
      continue;
    }
    const held = heldNow(model, at, t.held);
    // A declaration kept as it stands has names of its own, and which of its words are those is not known.
    if (held === undefined || held.field === 'source' || held.field === 'target' || (held.field === 'unparsedText' && held.text.includes('{'))) continue;
    let text = held.text;
    for (const s of [...t.said].reverse()) {
      let end = s.at;
      const spots = s.parts.map((p) => {
        const from = text.indexOf(p, end);
        end = from + p.length;
        return from;
      });
      for (let i = s.parts.length - 1; i >= 0; i--) {
        const id = s.means[i];
        const target = id === undefined ? undefined : model.get(id);
        if (target === undefined) continue;
        const which = names.get(id!)!.indexOf(unquoteName(s.parts[i]));
        const now = which < 0 ? undefined : namesOf(model, target)[which];
        if (now === undefined || now === unquoteName(s.parts[i])) continue;
        text = text.slice(0, spots[i]) + quoteName(now) + text.slice(spots[i]! + s.parts[i]!.length);
      }
    }
    if (text !== held.text) putText(model, at, { ...held, text });
  }
  for (const e of model.all()) {
    if (e.attrs.isLibrary === true || typeof e.attrs.importedName !== 'string') continue;
    const now = importedText(model, e);
    if (now !== e.attrs.importedName) model.setAttrs(e.id, { importedName: now });
  }

  const out: NameReadOtherwise[] = lost.map(({ feature, name, was }) => ({ id: feature, name, was }));
  for (const t of texts) {
    const at = model.get(t.id);
    if (at === undefined) continue;
    const held = heldNow(model, at, t.held);
    const now = held === undefined ? [] : saidIn(model, at, held, asked);
    if (now.length !== t.said.length) continue;
    for (const [k, s] of now.entries()) {
      const was = t.said[k]!;
      const i = was.means.findIndex((id, j) => id !== undefined && s.means[j] !== id);
      if (i < 0 || (held!.field.endsWith('hain') && s.means.at(-1) === was.means.at(-1))) continue;
      out.push({ id: t.id, name: s.parts.slice(0, i + 1).join('.'), was: paths.get(was.means[i]!)!, ...(s.means[i] === undefined ? {} : { now: effectiveQualifiedName(model, s.means[i]!) }) });
    }
  }
  return out;
}

/** Where a text stands, for a reader: the element that holds it, or the nearest around it that has a name. */
const placeOf = (model: Model, id: ElementId): string => effectiveQualifiedName(model, ([model.require(id), ...model.ancestors(id)].find((e) => !isRelationship(e.eClass) && effectiveNameOf(model, e) !== undefined) ?? model.require(id)).id);

/** What to tell of them: those that name another thing first, for a check still answers there. */
export function namesReadOtherwise(model: Model, all: readonly NameReadOtherwise[]): string {
  const sorted = [...all].sort((a, b) => Number(b.now !== undefined) - Number(a.now !== undefined));
  const says = sorted.slice(0, 3).map((n) => `\`${n.name}\` in ${placeOf(model, n.id)} was ${n.was} and ${n.now === undefined ? 'names nothing now' : `is ${n.now} now`}`);
  const more = all.length > 3 ? `, and ${all.length - 3} more` : '';
  return `This edit changed what ${all.length === 1 ? 'a name means' : 'some names mean'}: ${says.join('; ')}${more}. Undo takes it back, or write there what is meant.`;
}
