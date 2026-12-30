/**
 * The names in the texts of a model, followed through an edit.
 *
 * A name in a formula or an import is text: when what it names gets another name, or another place, the text stays as it was and
 * may find another feature, and a limit that was broken is then shown as kept. So a rename writes the new name where the old one
 * was said, and what an edit makes a name mean otherwise is told.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, unquoteName } from '@core/index';
import { resolveFullName } from '@semantics/bind';
import { after, before, isSign, partsOf, tokensOf, unitText, WORDS } from '@semantics/expression-tokens';
import { effectiveNameOf, effectiveQualifiedName } from '@semantics/inheritance';
import { resolveInherited } from '@semantics/resolve-names';
import { endsByPath, featureCopied, importedText, isStaleCopy, pathTo, quoteName } from './serializer';

/**
 * Where names are written, by the attribute that holds them, one text or a list of them, and from where each is looked up: from
 * the element (`inside`), or, in the head of a declaration and in what a relationship is written by, from what the element stands
 * in (`beside`). `end` is the name of an end of what types the connection.
 *
 * Every attribute the text of a model is written from stands here or in {@link NOT_NAMES}, and a test holds the two against the
 * serializer: one that is forgotten keeps an old name after a rename, and the saved file then says another thing.
 */
export const HOLDS_NAMES: Readonly<Record<string, 'inside' | 'beside' | 'end'>> = {
  ...Object.fromEntries(['value', 'expression', 'guard', 'condition', 'until', 'collection', 'from', 'to', 'effect', 'trigger', 'timeTrigger', 'waitsFor'].map((f) => [f, 'inside'] as const)),
  ...Object.fromEntries(['multiplicity', 'endCrossMult', 'sourceCrossMult', 'targetCrossMult', 'sourceMult', 'targetMult', 'payloadMult', 'unit'].map((f) => [f, 'inside'] as const)),
  ...Object.fromEntries(['via', 'actionTarget', 'referent', 'payload', 'payloadNew', 'payloadValue', 'ofPayload', 'effectType', 'loopVarType', 'about'].map((f) => [f, 'inside'] as const)),
  ...Object.fromEntries(['sourceChain', 'targetChain', 'sourceSpelled', 'targetSpelled', 'sourceRef', 'targetRef', 'sourceByEnd', 'targetByEnd', 'aliasFor', 'thenTarget', 'elseTarget', 'sendTarget', 'loneFirsts', 'unparsedText'].map((f) => [f, 'inside'] as const)),
  ...Object.fromEntries(['type', 'typeRef', 'alsoTyped', 'alsoOf', 'definedBy', 'specializes', 'redefines', 'references', 'crosses', 'metadata', 'filters', 'declaredBeside', 'chain', 'importedName', 'clients', 'suppliers'].map((f) => [f, 'beside'] as const)),
  sourceEndName: 'end',
  targetEndName: 'end',
};
/** The attributes a text is written from that name no element of the model. */
export const NOT_NAMES: ReadonlySet<string> = new Set([
  // Words of the notation, and marks of how a thing was written.
  'actionEnd', 'actionKind', 'afterFirst', 'annotation', 'asBody', 'asserted', 'assignsPath', 'bodyEnds', 'byName', 'byPath', 'changeTrigger', 'conjugated', 'copyHides', 'crossForm', 'declares', 'defaultValue', 'direction', 'effectAction', 'effectRef', 'effectSend', 'entryTransition', 'featureRole', 'firstVisibility', 'framed', 'hasElse', 'ifBranch', 'ifDeclared', 'implicit', 'importAll', 'initialValue', 'keptStatement', 'keywordless', 'loopDeclared', 'loopKind', 'modifiers', 'naryList', 'negated', 'noKeyword', 'ownName', 'ownedCross', 'partedEnd', 'payloadValueOp', 'performByName', 'requirementRole', 'staleEnd', 'stateSubaction', 'stateSubactionRef', 'statementNamed', 'succession', 'successionFlow', 'thenPrefix', 'thenShort', 'timeTriggerAt', 'variantRef', 'viewRendering', 'visibility',
  'isAbstract', 'isElse', 'isEnd', 'isEvent', 'isExpose', 'isLibrary', 'isMessage', 'isParallel', 'isRef', 'isSufficient', 'isVariant', 'isVariation',
  // What is said to a reader, a number or a string.
  'body', 'language', 'lineComments', 'locale', 'payloadText', 'refusedSteps', 'text', 'textLocale', 'valueText',
  // Names the element itself declares.
  'loopVar', 'payloadName', 'reqId',
  // Ids, and the name of a copy, which goes with the copy.
  'endHead', 'endsInherited',
]);

/** A name whose meaning an edit changed, and which was not written anew. */
export interface NameReadOtherwise {
  /** The element whose text says it. */
  id: ElementId;
  name: string;
  was: string;
  /** What it names now, or `undefined` where it names nothing. */
  now?: string;
}

interface Said {
  /** Where the name is in the text, and its parts. */
  at: number;
  parts: string[];
  /** What each beginning of the path names. */
  means: (ElementId | undefined)[];
}
interface Text {
  id: ElementId;
  held: Held;
  said: Said[];
}

/** Where the names of a text are looked up. */
interface Place {
  scope: ElementId | null;
  /** The element the text is of, which its own names are not. */
  self: ElementId;
}

/** The names in `text`, written at `place`, between the parentheses of `called` where that is given: not the words of the notation, nor what the text itself declares. */
function namesSaid(model: Model, place: Place, text: string, asked?: ReadonlySet<string>, called?: string): Said[] {
  // A note in the text keeps its place and says no name.
  const tokens = tokensOf(text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (x) => (x.startsWith('"') ? x : ' '.repeat(x.length))));
  /** The names the text and what it stands in declare, each with the type its features are found in, where one is written. */
  const own = new Map<string, string | undefined>();
  const word = (i: number): string | undefined => (tokens[i]?.is === 'name' ? tokens[i]!.text : undefined);
  tokens.forEach((t, i) => {
    const j = after(tokens, i);
    // `s->select { in x : Box; x.a > 1 }`: with no type, x is one of s.
    const one = (): string | undefined => {
      const brace = before(tokens, i);
      const select = isSign(tokens[brace], '{') ? before(tokens, brace) : -1;
      const sign = word(select) !== undefined ? before(tokens, select) : -1;
      return isSign(tokens[sign], '->') ? word(before(tokens, sign)) : undefined;
    };
    if (t.is === 'name' && t.text === 'in' && word(j) !== undefined) own.set(word(j)!, isSign(tokens[after(tokens, j)], ':') ? word(after(tokens, after(tokens, j))) : one());
    if (t.is === 'name' && isSign(tokens[j], '|')) own.set(t.text, undefined);
  });
  for (const a of [model.require(place.self), ...model.ancestors(place.self)]) {
    const payload = payloadOf(model, a);
    for (const [name, type] of [[a.attrs.loopVar, a.attrs.loopVarType], [payload, a.attrs.trigger ?? (payload === a.attrs.payload ? undefined : a.attrs.payload)]]) {
      if (typeof name === 'string' && !own.has(name)) own.set(name, typeof type === 'string' ? type : undefined);
    }
  }
  const out: Said[] = [];
  const calls: (string | undefined)[] = [called];
  let at = 0;
  tokens.forEach((t, i) => {
    const from = at;
    at += t.text.length;
    if (t.is === 'unit') for (const s of namesSaid(model, place, t.text.slice(1, -1), asked)) out.push({ ...s, at: s.at + from + 1 });
    const next = tokens[after(tokens, i)];
    if (isSign(t, '(')) {
      const callee = word(before(tokens, i));
      calls.push(callee !== undefined && !WORDS.has(callee) ? callee : undefined);
    } else if (isSign(t, ')')) calls.pop();
    if (t.is !== 'name' || WORDS.has(t.text)) return;
    const parts = partsOf(t.text);
    if (asked !== undefined && !parts.some((p) => asked.has(unquoteName(p)!))) return;
    if (own.has(parts[0]!)) {
      const type = own.get(parts[0]!);
      if (type !== undefined && parts.length > 1) out.push({ at: from, parts, means: [undefined, ...beginnings(t.text, parts).slice(1).map((p) => meant(model, type + p.slice(parts[0]!.length), place))] });
      return;
    }
    // `f(x = 3)`: the x is the parameter of f, whatever is called so here.
    const callee = parts.length === 1 && isSign(next, '=') ? calls.at(-1) : undefined;
    out.push({ at: from, parts, means: beginnings(t.text, parts).map((p) => meant(model, callee === undefined ? p : `${callee}::${p}`, place)) });
  });
  return out;
}

/** `a::b.c` as `a`, `a::b`, `a::b.c`. */
function beginnings(text: string, parts: readonly string[]): string[] {
  let end = 0;
  return parts.map((p) => text.slice(0, (end = text.indexOf(p, end) + p.length)));
}

/** What `path` names there; of a copy the notation never writes, the feature the next load gives it to stand for. */
function meant(model: Model, path: string, { scope, self }: Place): ElementId | undefined {
  return written(model, resolveFullName(model, path, scope, { exclude: self }) ?? received(model, partsOf(path), self))?.id;
}
/** What `path` names in what an action around has accepted: `go.level` after `accept go : Go;`, and `wait.go.level` where the action is `wait`. */
function received(model: Model, path: readonly string[], self: ElementId): ElementRecord | undefined {
  const [first, second] = path.map((p) => unquoteName(p));
  for (const around of model.ancestors(self)) {
    for (const act of model.children(around.id)) {
      if (act.eClass !== 'AcceptActionUsage' || act.declaredName !== first) continue;
      const named = payloadOf(model, act);
      if (named !== undefined && named !== second) continue;
      const rest = path.slice(named === undefined ? 1 : 2);
      if (rest.length === 0) return named === undefined ? act : undefined;
      const type = typeOf(model, act) ?? (typeof act.attrs.payload === 'string' ? resolveFullName(model, act.attrs.payload, act.id) : undefined);
      return type === undefined ? undefined : resolveFullName(model, rest.join('.'), type.id);
    }
  }
  return undefined;
}
function written(model: Model, hit: ElementRecord | undefined): ElementRecord | undefined {
  let at = hit;
  for (let i = 0; at?.attrs.implicit === true && i < 20; i++) at = featureCopied(model, at);
  return at;
}

const typeOf = (model: Model, e: ElementRecord): ElementRecord | undefined => model.get(model.relationshipsFrom(e.id).find((r) => r.eClass === 'FeatureTyping')?.target?.[0] ?? '');
/** What a typed accept action calls what it receives, where it has a name of its own: `msg` of `action wait accept msg : Msg;`. */
const payloadOf = (model: Model, act: ElementRecord): string | undefined =>
  typeof act.attrs.payloadName === 'string' ? act.attrs.payloadName : act.eClass === 'AcceptActionUsage' && act.attrs.statementNamed === true && typeof act.attrs.payload === 'string' && typeOf(model, act) !== undefined ? act.attrs.payload : undefined;

/** The one name of an element that says by it what it changes, sends, ends, performs, shows, includes, renders, frames, accepts or asserts: `assign k := 1;`. */
const saysByName = (model: Model, e: ElementRecord): boolean =>
  e.declaredName !== undefined && e.attrs.statementNamed !== true &&
  (e.attrs.byName === true || e.attrs.performByName === true || e.attrs.refers === true || e.attrs.requirementRole === 'frame' || (e.attrs.requirementRole === 'verify' && e.attrs.declares === undefined) ||
    (e.eClass === 'AcceptActionUsage' && e.attrs.payload === undefined && typeOf(model, e) === undefined) ||
    (e.attrs.isEvent === true && e.eClass === 'ReferenceUsage') || (e.eClass === 'RenderingUsage' && e.attrs.viewRendering === 'render') || /^(?:assign|send|terminate)$/.test(String(e.attrs.actionKind)));

/** The feature `name` that `el` has from its general, or from the type that stands in its text alone (`@M`, an allocation of a kind). */
function inherited(model: Model, el: ElementRecord, name: string, but?: ElementId): ElementRecord | undefined {
  const type = el.attrs.type ?? el.attrs.definedBy;
  const found = resolveInherited(model, el.id, name, undefined, but) ?? (typeof type === 'string' && !type.includes(',') ? resolveFullName(model, `${type}::${quoteName(name)}`, el.ownerId, { exclude: el.id }) : undefined);
  return written(model, found);
}

/** The feature that `e` gives a value or an end by its own name, with no `:>>`: `in x = 3;`, `@M { level = 3; }`, `connect (left ::> a, …)`. */
function filledByName(model: Model, e: ElementRecord): ElementRecord | undefined {
  if (e.declaredName === undefined || e.ownerId === null || isRelationship(e.eClass) || e.attrs.redefines !== undefined) return undefined;
  const owner = model.require(e.ownerId);
  if (e.attrs.direction === undefined && e.attrs.isEnd !== true && owner.eClass !== 'MetadataUsage') return undefined;
  if (model.relationshipsFrom(e.id).some((r) => r.eClass === 'Redefinition')) return undefined;
  return inherited(model, owner, e.declaredName, e.id);
}

/** A text of an element, by where it is held: the attribute, and the place in its list. */
interface Held {
  field: string;
  at?: number;
  text: string;
}

/** Every text of `el` that names something; with `asked`, no end whose copy has none of those names. */
function textsAt(model: Model, el: ElementRecord, asked?: ReadonlySet<string>): Held[] {
  const out: Held[] = [];
  for (const field of Object.keys(HOLDS_NAMES)) {
    const held = el.attrs[field];
    // `action wait accept msg : Msg;` declares `msg`.
    if (field === 'payload' && held === payloadOf(model, el)) continue;
    if (typeof held === 'string') out.push({ field, text: field === 'unit' ? unitText(held) : held });
    else if (Array.isArray(held)) held.forEach((text, at) => out.push({ field, at, text: String(text) }));
  }
  if (saysByName(model, el)) out.push({ field: 'declaredName', text: el.attrs.assignsPath === true || /[.:]/.test(el.declaredName!) ? el.declaredName! : quoteName(el.declaredName!) });
  else if (filledByName(model, el) !== undefined) out.push({ field: 'filled', text: quoteName(el.declaredName!) });
  for (const which of ['source', 'target'] as const) {
    // The path to a copy is made of names when it is written, so there is none to write anew: this one is to tell it by.
    const end = el[which]?.length === 1 && endsByPath(el) ? model.get(el[which]![0]!) : undefined;
    if (end?.attrs.implicit !== true) continue;
    const [name, head] = [end.declaredName, end.attrs.endHead].map((n) => (typeof n === 'string' && n !== '' ? n : undefined));
    if ((head ?? name) === undefined || (asked !== undefined && ![name, head].some((n) => n !== undefined && asked.has(n)))) continue;
    const of = end.ownerId === null ? undefined : effectiveNameOf(model, model.require(end.ownerId));
    out.push({ field: which, text: [of, head ?? name].filter((n) => n !== undefined).map((n) => quoteName(n!)).join('.') });
  }
  return out;
}

function putText(model: Model, el: ElementRecord, { field, at, text }: Held): void {
  if (field === 'declaredName' || field === 'filled') model.update(el.id, { declaredName: /^'(?:\\.|[^'\\])*'$/.test(text) ? unquoteName(text) : text });
  else if (at !== undefined) model.setAttrs(el.id, { [field]: (el.attrs[field] as AttrValue[]).map((x, i) => (i === at ? text : x)) as AttrValue });
  else model.setAttrs(el.id, { [field]: HOLDS_NAMES[field] === 'end' ? unquoteName(text) : field === 'unit' ? text.replace(/'(?:\\.|[^'\\])*'/g, (q) => unquoteName(q)!) : text });
}

/** What the text `held` of `el` says. */
function saidIn(model: Model, el: ElementRecord, { field, text }: Held, asked?: ReadonlySet<string>): Said[] {
  const whole = (means: ElementId | undefined): Said[] => [{ at: 0, parts: [text], means: [means] }];
  if (field === 'filled') return whole(filledByName(model, el)?.id);
  if (field === 'source' || field === 'target') return whole(written(model, model.get(el[field]![0]!))?.id);
  if (HOLDS_NAMES[field] === 'end') {
    const end = inherited(model, el, unquoteName(text)!);
    return whole(end?.attrs.isEnd === true ? end.id : undefined);
  }
  if (field === 'sourceByEnd' || field === 'targetByEnd') return throughEnd(model, el, field === 'sourceByEnd' ? 'source' : 'target', text);
  const of = isRelationship(el.eClass) && field === 'chain' ? model.get(el.source?.[0] ?? '') : el;
  if (of === undefined) return [];
  // `send new Go(level = 3)` keeps what is in the parentheses apart from the name before them.
  const what = typeof el.attrs.payload === 'string' ? el.attrs.payload : el.declaredName === undefined ? undefined : quoteName(el.declaredName);
  const said = namesSaid(model, { scope: HOLDS_NAMES[field] === 'beside' ? of.ownerId : of.id, self: of.id }, text, asked, field === 'payloadNew' ? what : undefined);
  // `filter @M;` is kept as it stands, with the words of the notation in it.
  return field === 'unparsedText' || field === 'loneFirsts' || field === 'declaredBeside' ? said.filter((s) => s.parts.length > 1 || s.parts[0]!.startsWith("'") || quoteName(s.parts[0]!) === s.parts[0]) : said;
}

/** `flow drive.torque to …` in a connection whose end is `drive`: the path starts from the part that end is. */
function throughEnd(model: Model, el: ElementRecord, which: 'source' | 'target', text: string): Said[] {
  const around = model.ancestors(el.id).find((a) => (['source', 'target'] as const).some((s) => a.attrs[`${s}EndName`] !== undefined));
  const parts = partsOf(text);
  const side = (['source', 'target'] as const).find((s) => typeof around?.attrs[`${s}EndName`] === 'string' && unquoteName(around.attrs[`${s}EndName`] as string) === unquoteName(parts[0]));
  if (around === undefined || side === undefined) return [];
  const from = around[side]?.[0];
  const means = beginnings(text, parts).map((p, i) =>
    i === 0 ? inherited(model, around, unquoteName(parts[0])!)?.id
    : i === parts.length - 1 ? written(model, model.get(el[which]?.[0] ?? ''))?.id
    : from === undefined ? undefined
    : meant(model, p.slice(parts[0]!.length).replace(/^\s*\.\s*/, ''), { scope: from, self: el.id }));
  return [{ at: 0, parts, means }];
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

const namesOf = (model: Model, e: ElementRecord): (string | undefined)[] => [effectiveNameOf(model, e), e.declaredShortName];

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
