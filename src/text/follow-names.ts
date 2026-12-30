/**
 * The names in the texts of a model, followed through an edit.
 *
 * A name in a formula or an import is text: when what it names gets another name, or another place, the text stays as it was and
 * may find another feature, and a limit that was broken is then shown as kept. So a rename writes the new name where the old one
 * was said, and what an edit makes a name mean otherwise is told.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition, isRelationship, isSpecialization, unquoteName } from '@core/index';
import { effectiveNameOf, effectiveQualifiedName } from '@semantics/inheritance';
import { endsNamed, hasEnds, headOf, HOLDS_NAMES, namesOf, saidAtEnd, saidIn, saysByName, textsAt, written, type Held, type Said } from './names-said';
import { endsByPath, importedText, isStaleCopy, pathTo, quoteName } from './serializer';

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
/** An end that is written as a path, with what the path says. */
interface Joined {
  id: ElementId;
  end: 'source' | 'target';
  at: number;
  said: Said;
}

function putText(model: Model, el: ElementRecord, { field, at, text }: Held): void {
  if (field === 'declaredName' || field === 'filled') model.update(el.id, { declaredName: /^'(?:\\.|[^'\\])*'$/.test(text) ? unquoteName(text) : text });
  else if (at !== undefined) model.setAttrs(el.id, { [field]: (el.attrs[field] as AttrValue[]).map((x, i) => (i === at ? text : x)) as AttrValue });
  else model.setAttrs(el.id, { [field]: HOLDS_NAMES[field] === 'end' ? unquoteName(text) : field === 'unit' ? text.replace(/'(?:\\.|[^'\\])*'/g, (q) => unquoteName(q)!) : text });
}

const isWritten = (e: ElementRecord): boolean => e.attrs.isLibrary !== true && e.attrs.implicit !== true;
function textsOf(model: Model, asked?: ReadonlySet<string>): Text[] {
  return model.all().filter(isWritten).flatMap((el) => textsAt(model, el).flatMap((held) => {
    const said = saidIn(model, el, held, asked);
    return said.length === 0 ? [] : [{ id: el.id, held, said }];
  }));
}
/** The paths relationships are written by; with `asked`, those with one of its names on the way. */
function joinedIn(model: Model, asked?: ReadonlySet<string>): Joined[] {
  const known = new Map<ElementId, boolean>();
  const bears = (e: ElementRecord): boolean => {
    let hit = known.get(e.id);
    if (hit === undefined) known.set(e.id, (hit = [...namesOf(model, e), e.declaredName, e.attrs.endHead].some((n) => typeof n === 'string' && asked!.has(n))));
    return hit;
  };
  const isAsked = (id: ElementId): boolean => {
    const to = model.require(id);
    const of = written(model, to);
    return [to, ...model.ancestors(id), ...(of === undefined ? [] : [of])].some(bears);
  };
  return model.all().filter((e) => isWritten(e) && hasEnds(e) && (e.ownerId === null || isWritten(model.require(e.ownerId)))).flatMap((e) =>
    endsNamed(model, e, true).flatMap(({ end, id }, at) => {
      const said = asked === undefined || isAsked(id) ? saidAtEnd(model, e, id) : undefined;
      return said?.means.at(-1) === undefined ? [] : [{ id: e.id, end, at, said }];
    }));
}
/** What `held` was before the edit, as it is now. */
const heldNow = (model: Model, el: ElementRecord, { field, at }: Held): Held | undefined =>
  field === 'filled' ? (el.declaredName === undefined ? undefined : { field, text: quoteName(el.declaredName) }) : textsAt(model, el).find((h) => h.field === field && h.at === at);

/**
 * Make `change`, a rename where `renamed` says of what, and let the texts of the model follow: a name of what has another name now
 * is written anew, and an import is written as the path to what it imports. Told is each name that means another thing after it,
 * once `settle` has put the redefinitions and the copies where the next load puts them.
 */
export function followNames(model: Model, change: () => void, renamed?: { id: ElementId; to: (string | undefined)[] }, settle: () => void = () => {}): NameReadOtherwise[] {
  const el = renamed === undefined ? undefined : model.get(renamed.id);
  const asked = el === undefined ? undefined : new Set([...namesOf(model, el), ...renamed!.to].filter((n): n is string => n !== undefined));
  const texts = textsOf(model, asked);
  const joined = joinedIn(model, asked);
  const names = new Map<ElementId, (string | undefined)[]>();
  const paths = new Map<ElementId, string>();
  /** What is only on the way to a thing: a path through another package or definition to the same thing says the same. */
  const ways = new Set<ElementId>();
  for (const s of [...texts.flatMap((t) => t.said), ...joined.map((e) => e.said)]) {
    for (const id of s.means) {
      if (id === undefined || names.has(id)) continue;
      names.set(id, namesOf(model, model.require(id)));
      paths.set(id, effectiveQualifiedName(model, id));
      if (isDefinition(model.require(id).eClass)) ways.add(id);
    }
  }
  /** The copies that connections leave, each with the feature it stands for, and which of the names of that it goes by: a copy of a copy is one of the same. */
  const copies = el === undefined ? [] : model.all().filter((c) => c.attrs.implicit === true && c.attrs.isLibrary !== true && [c.declaredName, c.attrs.endHead].some((n) => typeof n === 'string' && asked!.has(n)) && !isStaleCopy(model, c)).flatMap((copy) => {
    const of = written(model, copy);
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
    if (held === undefined || (held.field === 'unparsedText' && held.text.includes('{'))) continue;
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

  settle();
  const out = new Map<string, NameReadOtherwise>();
  const tell = (n: NameReadOtherwise): void => void out.set(`${n.id} ${n.name} ${n.now ?? ''}`, n);
  const told = (id: ElementId, was: Said, now: Said | undefined): void => {
    const i = was.means.findIndex((m, k) => m !== undefined && now?.means[k] !== m && (was.means.at(-1) === undefined || k === was.means.length - 1 || !ways.has(m)));
    const means = now?.means[i];
    if (i >= 0) tell({ id, name: (now ?? was).parts.slice(0, i + 1).join('.'), was: paths.get(was.means[i]!)!, ...(means === undefined ? {} : { now: effectiveQualifiedName(model, means) }) });
  };
  for (const { feature, name, was } of lost) tell({ id: feature, name, was });
  /** What the relationships an element is declared with lead to: they are what is written, and not the words kept beside them. */
  const leadsTo = (e: ElementRecord, id: ElementId | undefined): boolean => id !== undefined && [e, ...model.relationshipsFrom(e.id)].some((r) => isSpecialization(r.eClass) && r.target?.includes(id) === true);
  for (const t of texts) {
    const at = model.get(t.id);
    // The words a connection keeps of its ends are not what is written: that is told of the ends.
    if (at === undefined || (/^(?:source|target)Chain$/.test(t.held.field) && endsByPath(at))) continue;
    const held = heldNow(model, at, t.held);
    const now = held === undefined ? [] : saidIn(model, at, held, asked);
    if (now.length !== t.said.length) continue;
    for (const [k, s] of now.entries()) {
      const was = t.said[k]!;
      // The words kept for an end are written while they lead to it, and the path to it where they do not.
      const end = held!.field === 'targetChain' || held!.field === 'chain' ? at.target : held!.field === 'sourceChain' ? at.source : undefined;
      if ((el === undefined && end !== undefined && (s.means.at(-1) === was.means.at(-1) || saidAtEnd(model, at, end[0] ?? '')?.means.at(-1) === was.means.at(-1))) || (HOLDS_NAMES[held!.field] === 'beside' && (el === undefined || held!.field !== 'chain') && leadsTo(at, was.means.at(-1)))) continue;
      told(t.id, was, s);
    }
  }
  for (const { id, end, at, said } of joined) {
    const e = model.get(id);
    const to = e === undefined ? undefined : endsNamed(model, e, true).filter((x) => x.end === end)[at - (end === 'target' ? endsNamed(model, e, true).filter((x) => x.end === 'source').length : 0)];
    // What went with the edit is written no more.
    if (e === undefined || to === undefined) continue;
    const now = saidAtEnd(model, e, to.id);
    if (now?.means.at(-1) === said.means.at(-1)) continue;
    told(headOf(model, e)?.id ?? id, { ...said, means: said.means.map((m, k) => (k === said.means.length - 1 ? m : undefined)) }, now === undefined ? undefined : { ...now, means: [...Array<undefined>(said.means.length - 1).fill(undefined), now.means.at(-1)] });
  }
  return [...out.values()];
}

/** What to tell where a rename gave `id` a name that another beside it has: a name can then mean either. */
export function nameTaken(model: Model, id: ElementId, to: readonly (string | undefined)[]): string | undefined {
  const el = model.require(id);
  if (isRelationship(el.eClass) || saysByName(model, el)) return undefined;
  const beside = (el.ownerId === null ? model.roots() : model.children(el.ownerId)).filter((e) => e.id !== id && isWritten(e) && !isRelationship(e.eClass) && !saysByName(model, e));
  const name = to.find((n) => n !== undefined && beside.some((e) => e.declaredName === n || e.declaredShortName === n));
  return name === undefined ? undefined : `There are two \`${name}\` in ${el.ownerId === null ? 'this model' : placeOf(model, el.ownerId)} now, and a name can mean only one of them. Undo takes it back, or choose another name.`;
}

/** Where a text stands, for a reader: the element that holds it, or the nearest around it that has a name. */
const placeOf = (model: Model, id: ElementId): string => effectiveQualifiedName(model, ([model.require(id), ...model.ancestors(id)].find((e) => !isRelationship(e.eClass) && effectiveNameOf(model, e) !== undefined) ?? model.require(id)).id);

/** What to tell of them: those that name another thing first, for a check still answers there. */
export function namesReadOtherwise(model: Model, all: readonly NameReadOtherwise[]): string {
  const sorted = [...all].sort((a, b) => Number(b.now !== undefined) - Number(a.now !== undefined));
  const says = sorted.slice(0, 3).map((n) => `\`${n.name}\` in ${placeOf(model, n.id)} was ${n.was} and ${n.now === undefined ? 'names nothing now' : `is ${n.now === n.was ? 'another ' : ''}${n.now} now`}`);
  const more = all.length > 3 ? `, and ${all.length - 3} more` : '';
  return `This edit changed what ${all.length === 1 ? 'a name means' : 'some names mean'}: ${says.join('; ')}${more}. Undo takes it back, or write there what is meant.`;
}
