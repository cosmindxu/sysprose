/**
 * The names a model says, and what each means where it stands: the one reading that a rename follows ({@link ./follow-names}) and
 * that tells where an element is used ({@link ./where-named}).
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { isRelationship, isSpecialization, unquoteName } from '@core/index';
import { resolveFullName } from '@semantics/bind';
import { after, before, isSign, partsOf, tokensOf, unitText, WORDS } from '@semantics/expression-tokens';
import { effectiveNameOf, generalizationsOf, redefinedClosure } from '@semantics/inheritance';
import { resolveInherited, resolveMember } from '@semantics/resolve-names';
import { endsByPath, featureCopied, headText, pathTo, quoteName, specResolver } from './serializer';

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
  ...Object.fromEntries(['sourceByEnd', 'targetByEnd', 'thenTarget', 'elseTarget', 'sendTarget', 'loneFirsts', 'unparsedText'].map((f) => [f, 'inside'] as const)),
  ...Object.fromEntries(['sourceChain', 'targetChain', 'sourceSpelled', 'targetSpelled', 'sourceRef', 'targetRef', 'aliasFor'].map((f) => [f, 'beside'] as const)),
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
  /** The element the text is of. */
  self: ElementId;
  /** The text is no part of what it declares: `: x` in the head of x is another x, where the x in `x = x + 1` is itself. */
  inHead?: boolean;
  /** How the next load reads the whole of the name, where the sign before it has a rule of its own (`:>>`, `:>`). */
  reads?: ReturnType<typeof specResolver>;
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
      if (type !== undefined && parts.length > 1) out.push({ at: from, parts, own: true, means: [undefined, ...meanings(model, type + t.text.slice(parts[0]!.length), [...partsOf(type), ...parts.slice(1)], place).slice(partsOf(type).length)] });
      return;
    }
    // `f(x = 3)`: the x is the parameter of f, whatever is called so here.
    const callee = parts.length === 1 && isSign(next, '=') ? calls.at(-1) : undefined;
    out.push({ at: from, parts, means: callee === undefined ? meanings(model, t.text, parts, place) : [meant(model, `${callee}::${t.text}`, place)] });
  });
  return out;
}

/** `a::b.c` as `a`, `a::b`, `a::b.c`. */
export function beginnings(text: string, parts: readonly string[]): string[] {
  let end = 0;
  return parts.map((p) => text.slice(0, (end = text.indexOf(p, end) + p.length)));
}

/** What `path` names there; of a copy the notation never writes, the feature the next load gives it to stand for. */
function meant(model: Model, path: string, { scope, self, inHead }: Place): ElementId | undefined {
  return written(model, resolveFullName(model, path, scope, inHead === true ? { exclude: self } : {}) ?? received(model, partsOf(path), self))?.id;
}
/** Has a name written in `scope` the feature that `copy` is a copy of? */
function isThere(model: Model, copy: ElementRecord, scope: ElementId | null): boolean {
  const of = written(model, copy);
  if (of === undefined) return false;
  const around = scope === null ? [] : [model.require(scope), ...model.ancestors(scope)];
  return !around.some((a) => generalizationsOf(model, a.id).some((g) => g.id === copy.ownerId) && model.children(a.id).some((c) => c.id !== of.id && c.attrs.implicit !== true && !isRelationship(c.eClass) && effectiveNameOf(model, c) !== copy.declaredName && redefinedClosure(model, c).some((r) => r.id === of.id)));
}
/** What each step of `path` is, where the whole of it is found; where it names nothing, what each beginning of it names by itself. */
function meanings(model: Model, path: string, parts: readonly string[], place: Place): (ElementId | undefined)[] {
  let start: ElementId | undefined;
  // A copy that stands for nothing any more is not there on the next load, and one of a feature that something nearer stands in place of is no name of it.
  const opts = { onStart: (e: ElementRecord): void => void (start = e.id), accept: (e: ElementRecord): boolean => e.attrs.implicit !== true || isThere(model, e, place.scope) };
  // `assert c2 { in x = a; }`: what stands in it finds the features of c2 before those around.
  const first = unquoteName(parts[0])!;
  const around = place.scope === null ? [] : [model.require(place.scope), ...model.ancestors(place.scope)];
  for (const at of around.some((a) => saysByName(model, a)) ? around : []) {
    if (resolveMember(model, at.id, first) !== undefined) break;
    const own = saidByName(model, at);
    const feature = own === undefined ? undefined : resolveMember(model, own.id, first);
    if (feature !== undefined && resolveFullName(model, path, own!.id, { start: feature.id }) !== undefined) return beginnings(path, parts).map((p) => written(model, resolveFullName(model, p, own!.id, { start: feature.id }))?.id);
  }
  const hit = place.reads === undefined ? resolveFullName(model, path, place.scope, { ...opts, ...(place.inHead === true ? { exclude: place.self } : {}) }) : place.reads(path, place.scope, opts);
  const whole = written(model, hit ?? received(model, parts, place.self))?.id;
  return beginnings(path, parts).map((p, i) => (i === parts.length - 1 ? whole : i === 0 && start !== undefined && p !== '$' ? written(model, model.get(start))?.id : start === undefined ? meant(model, p, { ...place, inHead: false }) : written(model, resolveFullName(model, p, place.scope, { start }))?.id));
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
/** What stands in the text for `hit`: itself, or of a copy that a connection leaves, what its owner states by that name or in place of the feature it is a copy of, else that. */
export function written(model: Model, hit: ElementRecord | undefined): ElementRecord | undefined {
  let at = hit;
  for (let i = 0; at?.attrs.implicit === true && i < 20; i++) {
    const { ownerId, declaredName } = at;
    const beside = ownerId === null ? [] : model.children(ownerId).filter((c) => c.attrs.implicit !== true && !isRelationship(c.eClass));
    const of = beside.find((c) => effectiveNameOf(model, c) === declaredName) ?? featureCopied(model, at);
    at = beside.find((c) => redefinedClosure(model, c).some((r) => r.id === of?.id)) ?? of;
  }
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

/** What `el` says by its one name and has its features from: what it asserts, performs, includes; not what it sends, changes or ends. */
const saidByName = (model: Model, el: ElementRecord): ElementRecord | undefined =>
  saysByName(model, el) && !/^(?:assign|send|terminate|accept)$/.test(String(el.attrs.actionKind)) ? resolveFullName(model, /[.:]/.test(el.declaredName!) ? el.declaredName! : quoteName(el.declaredName!), el.ownerId, { exclude: el.id }) : undefined;
/** The feature `name` that `el` has from its general, or from the type that stands in its text alone (`@M`, an allocation of a kind). */
function inherited(model: Model, el: ElementRecord, name: string, but?: ElementId): ElementRecord | undefined {
  const type = el.attrs.type ?? el.attrs.definedBy;
  // `assert c2 { in x = 3; }`: what it says by its name is what it has its parameters from.
  const of = saidByName(model, el);
  const found = resolveInherited(model, el.id, name, undefined, but) ?? (of === undefined ? undefined : resolveMember(model, of.id, name)) ?? (typeof type === 'string' && !type.includes(',') ? resolveFullName(model, `${type}::${quoteName(name)}`, el.ownerId, { exclude: el.id }) : undefined);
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

/** Every text of `el` that names something. With `unread` the names an element may fill by its own are in it before they are looked up. */
export function textsAt(model: Model, el: ElementRecord, unread = false): Held[] {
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
  return out;
}

/** What the text `held` of `el` says. */
export function saidIn(model: Model, el: ElementRecord, { field, text }: Held, asked?: ReadonlySet<string>): Said[] {
  const whole = (means: ElementId | undefined): Said[] => [{ at: 0, parts: [text], means: [means] }];
  if (field === 'filled') return whole(filledByName(model, el)?.id);
  if (HOLDS_NAMES[field] === 'end') {
    const end = inherited(model, el, unquoteName(text)!);
    return whole(end?.attrs.isEnd === true ? end.id : undefined);
  }
  if (field === 'sourceByEnd' || field === 'targetByEnd') return throughEnd(model, el, field === 'sourceByEnd' ? 'source' : 'target', text);
  const of = isRelationship(el.eClass) && field === 'chain' ? model.get(el.source?.[0] ?? '') : el;
  if (of === undefined) return [];
  // `send new Go(level = 3)` keeps what is in the parentheses apart from the name before them.
  const what = typeof el.attrs.payload === 'string' ? el.attrs.payload : el.declaredName === undefined ? undefined : quoteName(el.declaredName);
  const inHead = field === 'declaredName' || HOLDS_NAMES[field] === 'beside';
  const said = namesSaid(model, { scope: inHead ? of.ownerId : of.id, self: of.id, inHead }, text, asked, field === 'payloadNew' ? what : undefined);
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

/** Is it a relationship, or a connection or a transition, which have ends too? */
export const hasEnds = (e: ElementRecord): boolean => isRelationship(e.eClass) || e.source !== undefined || e.target !== undefined;

/** An end of a relationship that is written as the path to what it joins. */
export interface End {
  end: 'source' | 'target';
  id: ElementId;
}
/**
 * The ends of `e` that are written so: not what it stands on, nor what it holds, nor one it keeps the words of. A connection keeps
 * words of its ends too, and is written by the paths: with `asSaved` those are among them.
 */
export function endsNamed(model: Model, e: ElementRecord, asSaved = false): End[] {
  const isKept = !(asSaved && endsByPath(e));
  if (/^(?:Owning|Feature|Variant|Parameter|ResultExpression|ReturnParameter)Membership$/.test(e.eClass)) return [];
  return (['source', 'target'] as const).flatMap((end) =>
    (isKept && e.attrs[`${end}Chain`] !== undefined) || e.attrs[`${end}ByEnd`] !== undefined || (end === 'target' && e.attrs.chain !== undefined)
      ? []
      : (e[end] ?? []).filter((id) => id !== e.ownerId && model.get(id) !== undefined && model.get(id)!.ownerId !== e.id).map((id) => ({ end, id })));
}
/** The declaration in the head of which `e` is stated, where it is: `part x : T`. */
export const headOf = (model: Model, e: ElementRecord): ElementRecord | undefined => (e.ownerId !== null && [...(e.source ?? []), ...(e.target ?? [])].includes(e.ownerId) ? model.get(e.ownerId) : undefined);
/** What the path says that is written for `id`, an end of `e`: read as the next load reads it; `undefined` where there is none. */
export function saidAtEnd(model: Model, e: ElementRecord, id: ElementId): Said | undefined {
  const head = headOf(model, e);
  const at = head ?? e;
  try {
    const path = head === undefined ? pathTo(model, id, at.ownerId, at.id) : headText(model, e, head, id);
    const said = path.includes('«') ? [] : namesSaid(model, { scope: at.ownerId, self: at.id, inHead: true, ...(head !== undefined && isSpecialization(e.eClass) ? { reads: specResolver(model, e.eClass, head.id) } : {}) }, path);
    // A path through the declaration itself, or a special of it, to one that has its name from what this head gives it: neither is found without the other.
    const through = head === undefined ? -1 : (said[0]?.means.slice(0, -1).findIndex((m) => m === head.id || (m !== undefined && generalizationsOf(model, m).some((g) => g.id === head.id))) ?? -1);
    if (through >= 0 && said[0]!.means.slice(through + 1).some((m) => m !== undefined && model.require(m).declaredName === undefined)) return undefined;
    return said.length === 1 ? said[0] : undefined;
  } catch {
    return undefined; // No path reaches it, and Save says so.
  }
}

export const namesOf = (model: Model, e: ElementRecord): (string | undefined)[] => [effectiveNameOf(model, e), e.declaredShortName];
