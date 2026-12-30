/**
 * Where an element is named: every place of the text that bears its name, over the same list a rename follows
 * ({@link HOLDS_NAMES}), each name resolved in the place it is written in. A connection, a typing or a `satisfy` is kept by what it
 * joins and not by words, so its names are those of the path it is written by: `connect a.p to b.p` names a, b and the p of their
 * type, though the model joins copies of p.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, unquoteName } from '@core/index';
import { resolveDeclaredTypeName } from '@library/resolve';
import { resolveFullName } from '@semantics/bind';
import { NAME, partsOf, tokensOf } from '@semantics/expression-tokens';
import { effectiveFeatures, effectiveNameOf } from '@semantics/inheritance';
import { namesOf, namesSaid, saidIn, textsAt, written, type Held, type Said } from './names-said';
import { headText, pathTo } from './serializer';

/** What a text is, by the attribute that holds it; of a relationship it is the relationship, of any other an `Expression`. */
const KIND: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['type', 'typeRef', 'alsoTyped', 'definedBy', 'loopVarType'].map((f) => [f, 'FeatureTyping'])),
  ...Object.fromEntries(['redefines', 'alsoOf', 'filled', 'sourceEndName', 'targetEndName'].map((f) => [f, 'Redefinition'])),
  ...Object.fromEntries(['chain', 'sourceChain', 'targetChain', 'sourceRef', 'targetRef', 'sourceSpelled', 'targetSpelled', 'sourceByEnd', 'targetByEnd', 'clients', 'suppliers', 'thenTarget', 'elseTarget', 'sendTarget', 'loneFirsts'].map((f) => [f, 'Path'])),
  ...Object.fromEntries(['payload', 'ofPayload', 'effectType'].map((f) => [f, 'Payload'])),
  specializes: 'Specialization', references: 'ReferenceSubsetting', crosses: 'CrossSubsetting', metadata: 'Metadata', about: 'Annotation', aliasFor: 'Membership', importedName: 'Import', trigger: 'Trigger', unit: 'Unit',
};
const TYPES = new Set(['type', 'typeRef', 'alsoTyped', 'definedBy', 'metadata']);

/** A place that says a name. */
export interface NameUse {
  /** The element that holds the text, or the relationship that is written by it. */
  holder: ElementRecord;
  /** What a reader knows the place by: that element or the nearest around it with a name, and the requirement a condition stands in. */
  by: ElementRecord[];
  /** The kind of the relationship, or what the text is: `Expression`, `Trigger`, `Metadata`, … */
  via: string;
  /** It is said in what the relationship joins, so the relationship is the use. */
  joins: boolean;
  /** The end of the relationship the name is said at. */
  end?: 'source' | 'target';
  /** What the paths that say it lead to. */
  to: (ElementId | undefined)[];
}
/** A name of the element that this tool finds nothing by, or cannot read: it may be this one. */
export interface NameUnread {
  by: ElementRecord;
  name: string;
}

interface Place {
  holder: ElementRecord;
  held?: Held;
  end?: 'source' | 'target';
  id?: ElementId;
  said?: Said[];
}
interface Index {
  rev: number;
  byWord: Map<string, Set<Place>>;
  copies: ElementRecord[];
  /** The copies connections make of a feature, and the ends written through a reference to what has it. */
  ends?: Map<ElementId, ElementRecord[]>;
}
const NAMES = new RegExp(NAME, 'g');
const INDEX = new WeakMap<Model, Index>();
const isWritten = (e: ElementRecord): boolean => e.attrs.isLibrary !== true && e.attrs.implicit !== true;

const hasEnds = (e: ElementRecord): boolean => isRelationship(e.eClass) || e.source !== undefined || e.target !== undefined;

/** The ends of the relationship `e` that are written as names: not what it stands on, nor what it holds. */
function endsNamed(model: Model, e: ElementRecord): { end: 'source' | 'target'; id: ElementId }[] {
  if (/^(?:Owning|Feature|Variant|Parameter|ResultExpression|ReturnParameter)Membership$/.test(e.eClass)) return [];
  return (['source', 'target'] as const).flatMap((end) =>
    e.attrs[`${end}Chain`] !== undefined || e.attrs[`${end}ByEnd`] !== undefined || (end === 'target' && e.attrs.chain !== undefined)
      ? []
      : (e[end] ?? []).filter((id) => id !== e.ownerId && model.get(id) !== undefined && model.get(id)!.ownerId !== e.id).map((id) => ({ end, id })));
}

function indexOf(model: Model): Index {
  const hit = INDEX.get(model);
  if (hit?.rev === model.rev) return hit;
  const byWord = new Map<string, Set<Place>>();
  const file = (word: string | undefined, place: Place): void => {
    if (word === undefined || word === '') return;
    const at = byWord.get(word);
    if (at === undefined) byWord.set(word, new Set([place]));
    else at.add(place);
  };
  const names = new Map<ElementId, string[]>();
  const calledBy = (e: ElementRecord): string[] => {
    let out = names.get(e.id);
    if (out === undefined) names.set(e.id, (out = [...new Set([e.declaredName, ...namesOf(model, e), e.attrs.endHead])].filter((n): n is string => typeof n === 'string')));
    return out;
  };
  const copies: ElementRecord[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    if (el.attrs.implicit === true) copies.push(el);
    if (el.attrs.implicit === true || (hasEnds(el) && el.ownerId !== null && !isWritten(model.require(el.ownerId)))) continue;
    for (const held of textsAt(model, el, undefined, true)) {
      if (held.field === 'source' || held.field === 'target') continue;
      const place: Place = { holder: el, held };
      for (const m of held.text.match(NAMES) ?? []) file(m.startsWith("'") ? (unquoteName(m) ?? m) : m, place);
    }
    if (!hasEnds(el)) continue;
    for (const { end, id } of endsNamed(model, el)) {
      const place: Place = { holder: el, end, id };
      const to = model.require(id);
      for (const e of [to, ...model.ancestors(id)]) for (const n of calledBy(e)) file(n, place);
      const of = originalOf(model, to);
      if (of.id !== id) for (const n of calledBy(of)) file(n, place);
    }
  }
  const index: Index = { rev: model.rev, byWord, copies };
  INDEX.set(model, index);
  return index;
}

/** What the names of `place` mean, each beginning of a path for itself. */
function saidAt(model: Model, place: Place): Said[] {
  if (place.said !== undefined) return place.said;
  const { holder, held, id } = place;
  if (held !== undefined) {
    const said = saidIn(model, holder, held);
    if (TYPES.has(held.field)) {
      // A library is found by what it imports as well: `ISQ::MassValue` is ISQBase's.
      for (const s of said) if (s.means.at(-1) === undefined) s.means[s.means.length - 1] = resolveDeclaredTypeName(model, s.parts.join('::'), holder.ownerId, holder.id)?.id;
    }
    return (place.said = said);
  }
  const end = written(model, model.get(id!))?.id;
  // In the head of a declaration a name is looked up from what the declaration stands in.
  const declared = holder.ownerId !== null && [...(holder.source ?? []), ...(holder.target ?? [])].includes(holder.ownerId) ? model.get(holder.ownerId) : undefined;
  const at = declared ?? holder;
  let said: Said[] = [];
  try {
    const path = declared === undefined ? pathTo(model, id!, at.ownerId, at.id) : headText(model, holder, declared, id!);
    if (!path.includes('«')) said = namesSaid(model, { scope: at.ownerId, self: at.id }, path);
  } catch {
    // No path reaches it, and Save says so; what it joins is known all the same.
  }
  if (said.length !== 1) said = [{ at: 0, parts: [effectiveNameOf(model, model.require(id!)) ?? ''], means: [end] }];
  else said[0]!.means[said[0]!.means.length - 1] = end;
  return (place.said = said);
}

/** What a reader knows `el` by, and beside it the requirement a condition of it is stated in. */
function knownBy(model: Model, el: ElementRecord): ElementRecord[] {
  const isNamed = (e: ElementRecord): boolean => typeof effectiveNameOf(model, e) === 'string' && !isRelationship(e.eClass);
  const at = isNamed(el) ? el : model.ancestors(el.id).find(isNamed);
  if (at === undefined) return [model.ancestors(el.id).find((e) => !isRelationship(e.eClass)) ?? el];
  const states = at.id === el.id && (el.attrs.requirementRole === 'require' || el.attrs.requirementRole === 'assume') && el.ownerId !== null ? model.get(el.ownerId) : undefined;
  return states === undefined ? [at] : [at, states];
}

/** What uses what the relationship `e` joins: `e` itself where it has a name, and what it stands in, for one with a name no package. */
export function usersBy(model: Model, e: ElementRecord): ElementRecord[] {
  const isNamed = e.declaredName !== undefined && !isRelationship(e.eClass);
  const around = e.ownerId === null ? [] : knownBy(model, model.require(e.ownerId)).filter((o) => !isNamed || !/Package$/.test(o.eClass));
  return isNamed ? [e, ...around] : around;
}

/** Every place that names `id`, and the names it bears that this tool finds nothing by. */
export function whereNamed(model: Model, id: ElementId): { uses: NameUse[]; unread: NameUnread[] } {
  const el = model.get(id);
  if (el === undefined) return { uses: [], unread: [] };
  const { byWord } = indexOf(model);
  const aliases = model.edgesTo(id).filter((e) => e.eClass === 'Membership');
  const asked = new Set([...namesOf(model, el), ...aliases.flatMap((e) => [e.declaredName, e.declaredShortName])].filter((n): n is string => typeof n === 'string' && n !== ''));
  const uses = new Map<string, NameUse>();
  const unread = new Map<string, NameUnread>();
  for (const place of new Set([...asked].flatMap((n) => [...(byWord.get(n) ?? [])]))) {
    const { holder, held, end } = place;
    // What names itself is not used by it.
    if (holder.id === id || (isRelationship(holder.eClass) && holder.ownerId === id)) continue;
    const said = saidAt(model, place);
    const field = held?.field ?? '';
    const saying = said.filter((s) => s.means.includes(id));
    if (saying.length > 0) {
      const joins = isRelationship(holder.eClass) || end !== undefined || (KIND[field] === 'Path' && hasEnds(holder));
      const via = joins ? holder.eClass : field === 'declaredName' ? (/^(?:Accept|Send)/.test(holder.eClass) ? 'Payload' : holder.eClass) : (KIND[field] ?? 'Expression');
      uses.set(`${holder.id} ${via}`, { holder, by: knownBy(model, holder).filter((b) => b.id !== id), via, joins, to: saying.map((s) => s.means.at(-1)), ...(end === undefined ? {} : { end }) });
      continue;
    }
    // `send Go() to x;` with no Go in the model is a name of its own, and so says nothing of this one.
    if (end !== undefined || /^(?:payload|payloadNew|ofPayload|declaredName|filled)$/.test(field)) continue;
    for (const s of said) {
      const i = s.parts.findIndex((p, k) => s.means[k] === undefined && asked.has(unquoteName(p) ?? p) && !(k === 0 && s.own === true));
      if (i >= 0) unread.set(`${holder.id} ${s.parts.join('.')}`, { by: knownBy(model, holder)[0]!, name: held!.text.slice(s.at).match(/^[^\s,;()[\]{}]+/)?.[0] ?? s.parts.join('.') });
    }
    // Of a declaration kept as it stands it is not known which of its words are names.
    if (field === 'unparsedText' && held!.text.includes('{') && !said.some((s) => s.parts.some((p) => asked.has(unquoteName(p) ?? p)))) {
      const word = tokensOf(held!.text).flatMap((t) => (t.is === 'name' ? partsOf(t.text) : [])).find((p) => asked.has(unquoteName(p) ?? p));
      if (word !== undefined) unread.set(`${holder.id} ${word}`, { by: knownBy(model, holder)[0]!, name: word });
    }
  }
  return { uses: [...uses.values()], unread: [...unread.values()] };
}

/** What the reference `r` is: the feature it is written to reference (`ref part r ::> a;`), or the one it is given (`= a`). */
function referencedBy(model: Model, r: ElementRecord): ElementRecord | undefined {
  const by = model.edgesFrom(r.id).find((e) => e.eClass === 'ReferenceSubsetting')?.target?.[0];
  if (by !== undefined) return model.get(by);
  const { value } = r.attrs;
  if (typeof value !== 'string' || tokensOf(value.trim()).map((t) => t.is).join() !== 'name') return undefined;
  return resolveFullName(model, value.trim(), r.id, { exclude: r.id });
}

/**
 * What stands in the model for the feature `id` at the ends of connections: the copies of it, and, with `ref part r ::> a;` and
 * `connect r.p to b.p`, the p of r where `id` is the port p of a.
 */
export function standInsFor(model: Model, id: ElementId): readonly ElementRecord[] {
  const index = indexOf(model);
  if (index.ends === undefined) {
    const ends = (index.ends = new Map<ElementId, ElementRecord[]>());
    const put = (of: ElementId, end: ElementRecord): void => void (ends.has(of) ? ends.get(of)!.push(end) : ends.set(of, [end]));
    for (const end of index.copies) {
      if (end.ownerId === null) continue;
      const of = originalOf(model, end);
      if (of.id !== end.id) put(of.id, end);
      const name = effectiveNameOf(model, end);
      let at = model.get(end.ownerId);
      for (const seen = new Set<ElementId>(); at !== undefined && !seen.has(at.id); ) {
        seen.add(at.id);
        at = referencedBy(model, at);
        const feature = at === undefined ? undefined : effectiveFeatures(model, at.id).find((f) => effectiveNameOf(model, f) === name);
        if (feature !== undefined && feature.id !== end.id && feature.id !== of.id) put(feature.id, end);
      }
    }
  }
  return index.ends.get(id) ?? [];
}

/** The feature a copy that a connection makes stands for; of any other element, itself. */
export function originalOf(model: Model, el: ElementRecord): ElementRecord {
  let at = el;
  for (const seen = new Set<ElementId>(); at.attrs.implicit === true && !seen.has(at.id); ) {
    seen.add(at.id);
    const to = model.edgesFrom(at.id).find((e) => e.eClass === 'Redefinition')?.target?.[0];
    const of = to === undefined ? undefined : model.get(to);
    if (of === undefined) break;
    at = of;
  }
  return at;
}
