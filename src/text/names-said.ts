/**
 * The names a model says, and what each means where it stands: the one reading that a rename follows ({@link ./follow-names}) and
 * that tells where an element is used ({@link ./where-named}).
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, unquoteName } from '@core/index';
import { resolveFullName } from '@semantics/bind';
import { after, before, isSign, partsOf, tokensOf, unitText, WORDS } from '@semantics/expression-tokens';
import { effectiveNameOf } from '@semantics/inheritance';
import { resolveInherited } from '@semantics/resolve-names';
import { endsByPath, featureCopied, quoteName } from './serializer';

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
const PLACE_IN_LIST: ReadonlyMap<string, number> = new Map(Object.keys(HOLDS_NAMES).map((f, i) => [f, i]));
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

export interface Said {
  /** Where the name is in the text, and its parts. */
  at: number;
  parts: string[];
  /** What each beginning of the path names. */
  means: (ElementId | undefined)[];
  /** The first of them is declared by the text itself: the x of `s->select { in x : Box; x.a > 1 }`. */
  own?: true;
}
/** Where the names of a text are looked up. */
export interface Place {
  scope: ElementId | null;
  /** The element the text is of, which its own names are not. */
  self: ElementId;
}

/** The names in `text`, written at `place`, between the parentheses of `called` where that is given: not the words of the notation, nor what the text itself declares. */
export function namesSaid(model: Model, place: Place, text: string, asked?: ReadonlySet<string>, called?: string): Said[] {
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
      if (type !== undefined && parts.length > 1) out.push({ at: from, parts, own: true, means: [undefined, ...beginnings(t.text, parts).slice(1).map((p) => meant(model, type + p.slice(parts[0]!.length), place))] });
      return;
    }
    // `f(x = 3)`: the x is the parameter of f, whatever is called so here.
    const callee = parts.length === 1 && isSign(next, '=') ? calls.at(-1) : undefined;
    out.push({ at: from, parts, means: beginnings(t.text, parts).map((p) => meant(model, callee === undefined ? p : `${callee}::${p}`, place)) });
  });
  return out;
}

/** `a::b.c` as `a`, `a::b`, `a::b.c`. */
export function beginnings(text: string, parts: readonly string[]): string[] {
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
export function written(model: Model, hit: ElementRecord | undefined): ElementRecord | undefined {
  let at = hit;
  for (let i = 0; at?.attrs.implicit === true && i < 20; i++) at = featureCopied(model, at);
  return at;
}

const typeOf = (model: Model, e: ElementRecord): ElementRecord | undefined => model.get(model.relationshipsFrom(e.id).find((r) => r.eClass === 'FeatureTyping')?.target?.[0] ?? '');
/** What a typed accept action calls what it receives, where it has a name of its own: `msg` of `action wait accept msg : Msg;`. */
const payloadOf = (model: Model, act: ElementRecord): string | undefined =>
  typeof act.attrs.payloadName === 'string' ? act.attrs.payloadName : act.eClass === 'AcceptActionUsage' && act.attrs.statementNamed === true && typeof act.attrs.payload === 'string' && typeOf(model, act) !== undefined ? act.attrs.payload : undefined;

/** The one name of an element that says by it what it changes, sends, ends, performs, shows, includes, renders, frames, accepts or asserts: `assign k := 1;`. */
export const saysByName = (model: Model, e: ElementRecord): boolean =>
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
const filledByName = (model: Model, e: ElementRecord): ElementRecord | undefined => (mayFill(model, e) ? inherited(model, model.require(e.ownerId!), e.declaredName!, e.id) : undefined);
function mayFill(model: Model, e: ElementRecord): boolean {
  if (e.declaredName === undefined || e.ownerId === null || isRelationship(e.eClass) || e.attrs.redefines !== undefined) return false;
  if (e.attrs.direction === undefined && e.attrs.isEnd !== true && model.require(e.ownerId).eClass !== 'MetadataUsage') return false;
  return !model.relationshipsFrom(e.id).some((r) => r.eClass === 'Redefinition');
}

/** A text of an element, by where it is held: the attribute, and the place in its list. */
export interface Held {
  field: string;
  at?: number;
  text: string;
}

/**
 * Every text of `el` that names something; with `asked`, no end whose copy has none of those names. With `unread` the names an
 * element may fill by its own are in it before they are looked up.
 */
export function textsAt(model: Model, el: ElementRecord, asked?: ReadonlySet<string>, unread = false): Held[] {
  const out: Held[] = [];
  // Of the fifty an element has a few: they are asked of it, and come in the order of the list.
  const has = Object.keys(el.attrs).filter((k) => PLACE_IN_LIST.has(k));
  for (const field of has.length < 2 ? has : has.sort((a, b) => PLACE_IN_LIST.get(a)! - PLACE_IN_LIST.get(b)!)) {
    const held = el.attrs[field];
    // `action wait accept msg : Msg;` declares `msg`.
    if (field === 'payload' && held === payloadOf(model, el)) continue;
    if (typeof held === 'string') out.push({ field, text: field === 'unit' ? unitText(held) : held });
    else if (Array.isArray(held)) held.forEach((text, at) => out.push({ field, at, text: String(text) }));
  }
  if (saysByName(model, el)) out.push({ field: 'declaredName', text: el.attrs.assignsPath === true || /[.:]/.test(el.declaredName!) ? el.declaredName! : quoteName(el.declaredName!) });
  else if (unread ? mayFill(model, el) : filledByName(model, el) !== undefined) out.push({ field: 'filled', text: quoteName(el.declaredName!) });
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

/** What the text `held` of `el` says. */
export function saidIn(model: Model, el: ElementRecord, { field, text }: Held, asked?: ReadonlySet<string>): Said[] {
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

export const namesOf = (model: Model, e: ElementRecord): (string | undefined)[] => [effectiveNameOf(model, e), e.declaredShortName];
