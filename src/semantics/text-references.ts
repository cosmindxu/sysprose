/**
 * Who names an element in a text: a formula, a guard, what a transition waits for, an annotation. The model keeps those as they
 * are written and draws no edge for them, so a report that follows edges alone took a value two requirements read for one that
 * nothing uses. Each name is resolved in the place it is written in, by the rules every other name is.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, unquoteName } from '@core/index';
import { FIELDS } from './calculation-calls';
import { resolveFullName } from './bind';
import { NAME, tokensOf, WORDS } from './expression-tokens';
import { effectiveFeatures, effectiveNameOf, redefinedClosure } from './inheritance';

/** Where an element holds a name that no edge of the model goes by, with what such a text is. */
const HELD: Readonly<Record<string, string>> = {
  ...Object.fromEntries(FIELDS.map((f) => [f, 'Expression'])),
  ...Object.fromEntries(['timeTrigger', 'waitsFor', 'multiplicity', 'payloadNew', 'filters'].map((f) => [f, 'Expression'])),
  trigger: 'Trigger',
  payload: 'Payload',
  via: 'Expression',
  actionTarget: 'Expression',
  metadata: 'Metadata',
  alsoTyped: 'FeatureTyping',
  alsoOf: 'Redefinition',
  unit: 'Unit',
  chain: 'Path',
  sourceChain: 'Path',
  targetChain: 'Path',
  sourceRef: 'Path',
  targetRef: 'Path',
};

export interface TextReference {
  /** What a reader knows the text by: the element that holds it, or the nearest one above it with a name. */
  by: ElementRecord;
  /** The element that holds the text. */
  holder: ElementId;
  /** What the text is: `Expression`, `Trigger`, `Metadata`, … */
  via: string;
}

interface Written {
  holder: ElementRecord;
  via: string;
  /** The path as it is written, `A::b.c`, up to the step that is the word it is filed under. */
  path: string;
}

const INDEX = new WeakMap<Model, { rev: number; byWord: Map<string, Written[]> }>();

function indexOf(model: Model): Map<string, Written[]> {
  const hit = INDEX.get(model);
  if (hit?.rev === model.rev) return hit.byWord;
  const byWord = new Map<string, Written[]>();
  const put = (holder: ElementRecord, via: string, text: string): void => {
    for (const t of tokensOf(text)) {
      if (t.is === 'unit') put(holder, 'Unit', t.text.slice(1, -1));
      if (t.is !== 'name') continue;
      // `A::b.c` names A, b and c, each by the path up to it.
      for (const m of t.text.matchAll(new RegExp(NAME, 'g'))) {
        const word = unquoteName(m[0]) ?? m[0];
        if (m[0] === word && WORDS.has(word)) continue;
        byWord.set(word, [...(byWord.get(word) ?? []), { holder, via, path: t.text.slice(0, m.index + m[0].length) }]);
      }
    }
  };
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    for (const [field, via] of Object.entries(HELD)) {
      const held = el.attrs[field];
      for (const text of Array.isArray(held) ? held : [held]) if (typeof text === 'string') put(el, via, text);
    }
    if (el.eClass === 'MetadataUsage' && typeof el.attrs.type === 'string') put(el, 'Metadata', el.attrs.type);
    // `accept Go;` and `send Go() to x;` are kept as an action of that name.
    if ((el.eClass === 'AcceptActionUsage' || el.eClass === 'SendActionUsage') && typeof el.declaredName === 'string') {
      byWord.set(el.declaredName, [...(byWord.get(el.declaredName) ?? []), { holder: el, via: 'Payload', path: /^[A-Za-z_]\w*$/.test(el.declaredName) ? el.declaredName : `'${el.declaredName.replace(/[\\']/g, '\\$&')}'` }]);
    }
  }
  INDEX.set(model, { rev: model.rev, byWord });
  return byWord;
}

/** The names `id` may be written by: its own, the one it takes from what it redefines, and those of its aliases. */
function namesOf(model: Model, el: ElementRecord): Set<string> {
  const aliases = model.edgesTo(el.id).filter((e) => e.eClass === 'Membership');
  return new Set([el, ...aliases].flatMap((e) => [e.declaredName, e.declaredShortName]).concat(effectiveNameOf(model, el)).filter((n): n is string => typeof n === 'string' && n !== ''));
}

/** The element a reader knows `el` by, and beside it the requirement a condition of it is stated in. */
function knownBy(model: Model, el: ElementRecord): ElementRecord[] {
  const isNamed = (e: ElementRecord): boolean => typeof effectiveNameOf(model, e) === 'string' && !isRelationship(e.eClass);
  const at = isNamed(el) ? el : model.ancestors(el.id).find(isNamed);
  if (at === undefined) return [el];
  const states = at.id === el.id && (el.attrs.requirementRole === 'require' || el.attrs.requirementRole === 'assume') && el.ownerId !== null ? model.get(el.ownerId) : undefined;
  return states === undefined ? [at] : [at, states];
}

/** Every text that names `id`, and how many have its name where this tool finds nothing by it. */
export function textReferencesTo(model: Model, id: ElementId): { references: TextReference[]; unread: number } {
  const el = model.get(id);
  if (el === undefined) return { references: [], unread: 0 };
  const byWord = indexOf(model);
  const references = new Map<string, TextReference>();
  const unread = new Set<ElementId>();
  for (const name of namesOf(model, el)) {
    for (const { holder, via, path } of byWord.get(name) ?? []) {
      if (holder.id === id && via === 'Payload') continue;
      const hit = resolveFullName(model, path.replace(/\s+(?=::|\.)|(?<=::|\.)\s+/g, ''), holder.id, { exclude: holder.id }) ?? (via === 'Payload' && holder.ownerId !== null ? resolveFullName(model, path, holder.ownerId, { exclude: holder.id }) : undefined);
      // `send Go() to x;` with no Go in the model is a name of its own, and so says nothing of this one.
      if (hit === undefined && via !== 'Payload') unread.add(holder.id);
      // The feature an end stands for is the one it copies.
      if (hit === undefined || !(hit.id === id || (hit.attrs.implicit === true && redefinedClosure(model, hit).some((g) => g.id === id)))) continue;
      for (const by of knownBy(model, holder)) if (by.id !== id) references.set(`${by.id} ${holder.id} ${via}`, { by, holder: holder.id, via });
    }
  }
  return { references: [...references.values()], unread: unread.size };
}

/** What the reference `r` is: the feature it is written to reference (`ref part r ::> a;`), or the one it is given (`= a`). */
function referencedBy(model: Model, r: ElementRecord): ElementRecord | undefined {
  const by = model.edgesFrom(r.id).find((e) => e.eClass === 'ReferenceSubsetting')?.target?.[0];
  if (by !== undefined) return model.get(by);
  const { value } = r.attrs;
  if (typeof value !== 'string' || tokensOf(value.trim()).map((t) => t.is).join() !== 'name') return undefined;
  return resolveFullName(model, value.trim(), r.id, { exclude: r.id });
}

const COPIES = new WeakMap<Model, { rev: number; of: Map<ElementId, ElementRecord[]> }>();

/**
 * The ends of connections written through a reference to what has the feature `id`: with `ref part r ::> a;`, `connect r.p to b.p`
 * joins the port p of a, and the model has it at a copy of p in r.
 */
export function endsThroughReferences(model: Model, id: ElementId): readonly ElementRecord[] {
  let hit = COPIES.get(model);
  if (hit?.rev !== model.rev) {
    const of = new Map<ElementId, ElementRecord[]>();
    for (const end of model.all()) {
      if (end.attrs.implicit !== true || end.attrs.isLibrary === true || end.ownerId === null) continue;
      const name = effectiveNameOf(model, end);
      let at = model.get(end.ownerId);
      for (const seen = new Set<ElementId>(); at !== undefined && !seen.has(at.id); ) {
        seen.add(at.id);
        at = referencedBy(model, at);
        const feature = at === undefined ? undefined : effectiveFeatures(model, at.id).find((f) => effectiveNameOf(model, f) === name);
        if (feature !== undefined && feature.id !== end.id) of.set(feature.id, [...(of.get(feature.id) ?? []), end]);
      }
    }
    COPIES.set(model, (hit = { rev: model.rev, of }));
  }
  return hit.of.get(id) ?? [];
}
