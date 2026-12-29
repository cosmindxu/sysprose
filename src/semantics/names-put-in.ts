/**
 * Names in expressions that the standard reads otherwise than a search by name among what a thing has.
 *
 * A check looks a name up among the features of the thing it judges, and that is what the name means where it is written, but for two:
 *  - a PRIVATE feature is not inherited (KerML 8.3.3.1.10): with `part def A { private attribute k = 1.0; }`, the `k` written in a
 *    special of A is the one of the package around it, though every B has A's as well;
 *  - a feature a redefinition RENAMED is not inherited either (KerML 7.3.4.5): with `part def S :> S0 { attribute c2 :>> c; }`, the
 *    `c` written in S is one around S, and the `c` S0 wrote is the c2 of an S.
 *
 * So the reading of the model every check is handed ({@link ./path-values}) says it in names that mean one thing:
 *  - a private feature whose name means something else in a special gets a name of its own, and each text of its type that says it;
 *  - a name still read otherwise leaves its text unread, with the reason.
 * The model keeps its names, and a model with none of these is its own reading.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isDefinition, isStatementLabel, isUsage, unquoteName } from '@core/index';
import { resolveFullName } from './bind';
import { callsNotedAs, FIELDS, noted, unreadText, writtenText, type PutInText } from './calculation-calls';
import { exprRef } from './expr';
import { partsOf, textOf, tokensOf, WORDS } from './expression-tokens';
import { effectiveNameOf, effectiveQualifiedName, generalizationsOf, redefinedClosure } from './inheritance';
import { resolveMember } from './resolve-names';

type Field = (typeof FIELDS)[number];
interface Text {
  el: ElementRecord;
  field: Field;
  text: string;
}

/** Is `e` a type, whose special ones inherit from it? */
const isType = (e: ElementRecord | undefined): e is ElementRecord => e !== undefined && (isDefinition(e.eClass) || isUsage(e.eClass));
const isOwn = (e: ElementRecord): boolean => e.attrs.isLibrary !== true && e.attrs.implicit !== true;

/** `model` with every name in its expressions meaning what it means where it is written, or `model` itself where all do. */
export function namesPutIn(model: Model): Model {
  const hidden: ElementRecord[] = [];
  const former = new Set<string>();
  for (const e of model.all()) {
    if (!isUsage(e.eClass) || !isOwn(e) || e.ownerId === null) continue;
    if (e.attrs.visibility === 'private' && !isStatementLabel(e) && effectiveNameOf(model, e) !== undefined && isType(model.get(e.ownerId))) hidden.push(e);
    const name = effectiveNameOf(model, e);
    for (const g of redefinedClosure(model, e)) if (g.declaredName !== undefined && g.declaredName !== name && g.attrs.isLibrary !== true) former.add(g.declaredName);
  }
  if (hidden.length === 0 && former.size === 0) return model;
  const names = new Set([...former, ...hidden.map((e) => effectiveNameOf(model, e)!)]);
  const texts = textsSaying(model, names);
  const named = hidden.length === 0 ? model : withNamesOfTheirOwn(model, hidden, texts);
  return othersLeftOut(named, named === model ? texts : textsSaying(named, names), names, former);
}

/** The texts of the model that say one of `names`. */
function textsSaying(model: Model, names: ReadonlySet<string>): Text[] {
  const out: Text[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    for (const field of FIELDS) {
      const text = el.attrs[field];
      if (typeof text === 'string' && namesIn(text).some((n) => names.has(n))) out.push({ el, field, text });
    }
  }
  return out;
}

const namesIn = (text: string): string[] => tokensOf(text).flatMap((t) => (t.is === 'name' && !WORDS.has(t.text) ? partsOf(t.text).map((p) => unquoteName(p)!) : []));
const within = (model: Model, id: ElementId, owner: ElementId): boolean => id === owner || model.ancestors(id).some((a) => a.id === owner);

/** Each private feature of which a special means, or has, another by its name: that one under a name nothing else has. */
function withNamesOfTheirOwn(model: Model, hidden: readonly ElementRecord[], texts: readonly Text[]): Model {
  const taken = new Set<string>();
  for (const e of model.all()) if (e.declaredName !== undefined) taken.add(e.declaredName);
  const names = new Map<ElementId, string>();
  const said = new Map<string, { el: ElementRecord; field: Field; text: string }>();
  const specials = specialsOf(model);
  for (const f of hidden) {
    const type = model.require(f.ownerId!);
    const name = effectiveNameOf(model, f)!;
    if (f.declaredName === undefined || !isMeantOtherwise(model, f, name, type, specials(type.id), texts)) continue;
    // What redefines it all the same reads it as inherited, and so does what has it in a path no check reads anew.
    if (model.relationshipsTo(f.id).some((r) => r.eClass === 'Redefinition') || saidElsewhere(model, type.id, name)) continue;
    let own = `${/^[A-Za-z_]\w*$/.test(name) ? name : 'feature'}_private_in_${(type.declaredName ?? 'it').replace(/\W/g, '_')}`;
    while (taken.has(own)) own += '_';
    const changed = new Map<string, Text>();
    for (const t of texts) {
      if (!within(model, t.el.id, type.id)) continue;
      const key = `${t.el.id} ${t.field}`;
      const text = renamed(model, f, name, own, t.el, said.get(key)?.text ?? t.text, t.text);
      if (text === undefined) break;
      changed.set(key, { ...t, text });
    }
    if (texts.some((t) => within(model, t.el.id, type.id) && !changed.has(`${t.el.id} ${t.field}`))) continue;
    taken.add(own);
    names.set(f.id, own);
    for (const [key, t] of changed) said.set(key, t);
  }
  if (names.size === 0) return model;
  const copy = model.clone();
  callsNotedAs(model, copy);
  for (const [id, name] of names) copy.update(id, { declaredName: name });
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const put: PutInText[] = [];
  for (const { el, field, text } of said.values()) {
    if (text === el.attrs[field]) continue;
    changes.set(el.id, { ...changes.get(el.id), [field]: text });
    put.push({ id: el.id, field, written: writtenText(el, field), formula: writtenText({ attrs: { ...el.attrs, [field]: text } }, field) });
  }
  return noted(copy, changes, new Map(), put);
}

/** The types of the model that specialise each type, worked out once. */
function specialsOf(model: Model): (type: ElementId) => readonly ElementRecord[] {
  let below: Map<ElementId, ElementRecord[]> | undefined;
  return (type) => {
    if (below === undefined) {
      below = new Map();
      for (const e of model.all()) {
        if (e.attrs.isLibrary === true || !isType(e)) continue;
        for (const g of generalizationsOf(model, e.id)) if (g.attrs.isLibrary !== true) below.set(g.id, [...(below.get(g.id) ?? []), e]);
      }
    }
    return below.get(type) ?? [];
  };
}

/** Does a special of the type of `f` say its name outside that type, or have another feature of the name? */
function isMeantOtherwise(model: Model, f: ElementRecord, name: string, type: ElementRecord, specials: readonly ElementRecord[], texts: readonly Text[]): boolean {
  return specials.some((s) => {
    if (texts.some((t) => namesIn(t.text).includes(name) && within(model, t.el.id, s.id) && !within(model, t.el.id, type.id))) return true;
    return [s, ...generalizationsOf(model, s.id)].some((g) => g.id !== type.id && model.children(g.id).some((c) => isUsage(c.eClass) && isOwn(c) && effectiveNameOf(model, c) === name));
  });
}

/** Is `name` said below `type` in a place that is no expression: the path of an end, a name kept as text? */
function saidElsewhere(model: Model, type: ElementId, name: string): boolean {
  const known = new Set<string>([...FIELDS, 'valueText', 'unit', 'body', 'lineComments']);
  const word = new RegExp(`(?<![\\w])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`);
  return model.descendants(type).some((e) => !/^(?:Comment|Documentation|TextualRepresentation)$/.test(e.eClass) && Object.entries(e.attrs).some(([k, v]) => !known.has(k) && v !== undefined && v !== null && word.test(typeof v === 'string' ? v : JSON.stringify(v))));
}

/** `text`, written at `el`, with `own` for each `name` that is `f`; `undefined` where one cannot be told. `was` is it as written. */
function renamed(model: Model, f: ElementRecord, name: string, own: string, el: ElementRecord, text: string, was: string): string | undefined {
  if (!namesIn(was).includes(name)) return text;
  let told = true;
  const out = tokensOf(text).map((t) => {
    if (t.is !== 'name' || WORDS.has(t.text)) return t;
    const parts = partsOf(t.text);
    if (!parts.some((p) => unquoteName(p) === name)) return t;
    if (unquoteName(parts[0]!) !== name || parts.slice(1).some((p) => unquoteName(p) === name)) {
      told = false;
      return t;
    }
    const meant = resolveFullName(model, parts[0]!, el.id);
    return meant?.id === f.id ? { ...t, text: exprRef(own) + t.text.slice(parts[0]!.length) } : t;
  });
  return told ? textOf(out) : undefined;
}

/** The texts with a name that a search by name still takes for a private feature of a general, or for one that has another name there. */
function othersLeftOut(model: Model, texts: readonly Text[], names: ReadonlySet<string>, former: ReadonlySet<string>): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const unread = new Map<ElementId, string[]>();
  for (const { el, field, text } of texts) {
    const why = tokensOf(text).flatMap((t) => {
      const head = t.is === 'name' && !WORDS.has(t.text) ? partsOf(t.text)[0]! : undefined;
      const name = unquoteName(head);
      if (name === undefined || !names.has(name)) return [];
      // A name with a colon is not followed there.
      if (former.has(name) && name.includes(':')) return [`\`${head!}\` is not read: a redefinition gives it another name in a special, and this tool does not follow a name with a \`:\` in it there`];
      return notWhatItSeems(model, el, head!, name) ?? [];
    });
    if (why.length === 0) continue;
    changes.set(el.id, { ...changes.get(el.id), [field]: unreadText(text), ...(field === 'value' ? { valueText: undefined, unit: undefined } : {}), bodyUnread: true });
    unread.set(el.id, [...new Set([...(unread.get(el.id) ?? []), ...why])]);
  }
  return changes.size === 0 ? model : noted(model, changes, unread, []);
}

/** Why the `name` written at `el` is not the feature a search by name finds first; `undefined` where it is. */
function notWhatItSeems(model: Model, el: ElementRecord, head: string, name: string): string | undefined {
  for (const at of [el, ...model.ancestors(el.id)]) {
    if (resolveMember(model, at.id, name) !== undefined) return undefined;
    if (!isType(at)) continue;
    const found = generalizationsOf(model, at.id).flatMap((g) => model.children(g.id)).find((f) => isUsage(f.eClass) && isOwn(f) && f.declaredName === name && !isStatementLabel(f));
    if (found === undefined) continue;
    const meant = resolveFullName(model, head, el.id);
    const here = effectiveQualifiedName(model, at.id);
    const says = meant === undefined ? 'names nothing here' : `is ${effectiveQualifiedName(model, meant.id)} here`;
    if (found.attrs.visibility === 'private') return `\`${name}\` is not read: it ${says}, for the \`${name}\` of ${effectiveQualifiedName(model, found.ownerId!)} is private and ${here} does not inherit it`;
    // Where the old name means nothing else, it is read as the feature that has another name now.
    if (meant === undefined) return undefined;
    return `\`${name}\` is not read: it ${says}, for ${here} has another feature in the place of ${effectiveQualifiedName(model, found.id)}, under a name of its own`;
  }
  return undefined;
}
