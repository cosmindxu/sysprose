/**
 * The names in the texts of a model, followed through an edit.
 *
 * A name in a formula or an import is text: when what it names gets another name, or another place, the text stays as it was and
 * may find another feature, and a limit that was broken is then shown as kept. So a rename writes the new name where the old one
 * was said, and what an edit makes a name mean otherwise is told.
 */
import type { ElementId, ElementRecord, Model } from '@core/index';
import { unquoteName } from '@core/index';
import { resolveFullName } from '@semantics/bind';
import { FIELDS } from '@semantics/calculation-calls';
import { after, isSign, partsOf, tokensOf, WORDS } from '@semantics/expression-tokens';
import { effectiveNameOf, effectiveQualifiedName, redefinedClosure } from '@semantics/inheritance';
import { importedText, quoteName } from './serializer';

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
  field: string;
  said: Said[];
}

/** The names in `text`, written at `el`: not the words of the notation, nor what the text itself declares. */
function namesSaid(model: Model, el: ElementRecord, text: string, asked?: ReadonlySet<string>): Said[] {
  // A note in the text keeps its place and says no name.
  const tokens = tokensOf(text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (x) => (x.startsWith('"') ? x : ' '.repeat(x.length))));
  const own = new Set<string>();
  tokens.forEach((t, i) => {
    const next = tokens[after(tokens, i)];
    if (t.is === 'name' && t.text === 'in' && next?.is === 'name') own.add(next.text);
    if (t.is === 'name' && isSign(next, '|')) own.add(t.text);
  });
  for (const a of [el, ...model.ancestors(el.id)]) if (typeof a.attrs.loopVar === 'string') own.add(a.attrs.loopVar);
  const out: Said[] = [];
  const calls: (string | undefined)[] = [];
  let at = 0;
  tokens.forEach((t, i) => {
    const from = at;
    at += t.text.length;
    const next = tokens[after(tokens, i)];
    if (isSign(t, '(')) {
      const before = tokens.slice(0, i).filter((x) => x.is !== 'space').at(-1);
      calls.push(before?.is === 'name' && !WORDS.has(before.text) ? before.text : undefined);
    } else if (isSign(t, ')')) calls.pop();
    if (t.is !== 'name' || WORDS.has(t.text)) return;
    const parts = partsOf(t.text);
    if (own.has(parts[0]!) || (asked !== undefined && !parts.some((p) => asked.has(unquoteName(p)!)))) return;
    // `f(x = 3)`: the x is the parameter of f, whatever is called so here.
    const callee = parts.length === 1 && isSign(next, '=') ? calls.at(-1) : undefined;
    const paths = beginnings(t.text, parts);
    out.push({ at: from, parts, means: paths.map((p) => meant(model, callee === undefined ? p : `${callee}::${p}`, el)) });
  });
  return out;
}

/** `a::b.c` as `a`, `a::b`, `a::b.c`. */
function beginnings(text: string, parts: readonly string[]): string[] {
  let end = 0;
  return parts.map((p) => text.slice(0, (end = text.indexOf(p, end) + p.length)));
}

/** What `path` names at `el`; of a copy the notation never writes, what it is a copy of. */
function meant(model: Model, path: string, el: ElementRecord): ElementId | undefined {
  let hit = resolveFullName(model, path, el.id, { exclude: el.id });
  for (let i = 0; hit?.attrs.implicit === true && i < 20; i++) {
    const of: ElementRecord | undefined = [...redefinedClosure(model, hit)][0];
    if (of === undefined) break;
    hit = of;
  }
  return hit?.id;
}

/** The one name of an element that says by it what it changes, sends, ends, performs, shows, includes or asserts: `assign k := 1;`. */
const saysByName = (e: ElementRecord): boolean =>
  e.declaredName !== undefined && (e.attrs.byName === true || e.attrs.performByName === true || e.attrs.refers === true || /^(?:assign|send|terminate)$/.test(String(e.attrs.actionKind)));

/** Every text of `el` that names something, by where it is held: `about` 0 is `about 0`. */
function textsAt(el: ElementRecord): [string, string][] {
  const out: [string, string][] = [];
  for (const field of [...FIELDS, 'via', 'actionTarget', 'payload', 'multiplicity']) if (typeof el.attrs[field] === 'string') out.push([field, el.attrs[field]]);
  if (Array.isArray(el.attrs.about)) el.attrs.about.forEach((a, i) => out.push([`about ${i}`, String(a)]));
  if (saysByName(el)) out.push(['declaredName', el.attrs.assignsPath === true || /[.:]/.test(el.declaredName!) ? el.declaredName! : quoteName(el.declaredName!)]);
  return out;
}
function putText(model: Model, el: ElementRecord, field: string, text: string): void {
  if (field === 'declaredName') model.update(el.id, { declaredName: /^'[^']*'$/.test(text) ? unquoteName(text) : text });
  else if (field.startsWith('about ')) model.setAttrs(el.id, { about: (el.attrs.about as string[]).map((a, i) => (i === Number(field.slice(6)) ? text : a)) });
  else model.setAttrs(el.id, { [field]: text });
}

function textsOf(model: Model, asked?: ReadonlySet<string>): Text[] {
  const out: Text[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || el.attrs.implicit === true) continue;
    for (const [field, text] of textsAt(el)) {
      const said = namesSaid(model, el, text, asked);
      if (said.length > 0) out.push({ id: el.id, field, said });
    }
  }
  return out;
}

const namesOf = (model: Model, e: ElementRecord): (string | undefined)[] => [effectiveNameOf(model, e), e.declaredShortName];

/**
 * Make `change`, a rename where `renamed` says of what, and let the texts of the model follow: a name of what has another name now
 * is written anew, and an import is written as the path to what it imports. Told is each name that means another thing after it.
 */
export function followNames(model: Model, change: () => void, renamed?: { id: ElementId; to: (string | undefined)[] }): NameReadOtherwise[] {
  const el = renamed === undefined ? undefined : model.get(renamed.id);
  const asked = el === undefined ? undefined : new Set([...namesOf(model, el), ...renamed!.to].filter((n): n is string => n !== undefined));
  const before = textsOf(model, asked);
  const names = new Map<ElementId, (string | undefined)[]>();
  const paths = new Map<ElementId, string>();
  for (const t of before) {
    for (const s of t.said) {
      for (const id of s.means) {
        if (id === undefined || names.has(id)) continue;
        names.set(id, namesOf(model, model.require(id)));
        paths.set(id, effectiveQualifiedName(model, id));
      }
    }
  }
  change();

  for (const e of model.all()) {
    if (e.attrs.isLibrary === true || typeof e.attrs.importedName !== 'string') continue;
    const now = importedText(model, e);
    if (now !== e.attrs.importedName) model.setAttrs(e.id, { importedName: now });
  }
  for (const t of before) {
    if (el === undefined) break;
    const at = model.get(t.id);
    if (at === undefined) continue;
    const written = textsAt(at).find(([field]) => field === t.field)?.[1];
    if (written === undefined) continue;
    let text = written;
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
    if (text !== written) putText(model, at, t.field, text);
  }

  const out: NameReadOtherwise[] = [];
  for (const t of before) {
    const at = model.get(t.id);
    if (at === undefined) continue;
    const now = namesSaid(model, at, textsAt(at).find(([field]) => field === t.field)?.[1] ?? '', asked);
    if (now.length !== t.said.length) continue;
    for (const [k, s] of now.entries()) {
      const was = t.said[k]!;
      const i = was.means.findIndex((id, j) => id !== undefined && s.means[j] !== id);
      if (i < 0) continue;
      out.push({ id: t.id, name: s.parts.slice(0, i + 1).join('.'), was: paths.get(was.means[i]!)!, ...(s.means[i] === undefined ? {} : { now: effectiveQualifiedName(model, s.means[i]!) }) });
    }
  }
  return out;
}

/** What to tell of them: those that name another thing first, for a check still answers there. */
export function namesReadOtherwise(model: Model, all: readonly NameReadOtherwise[]): string {
  const sorted = [...all].sort((a, b) => Number(b.now !== undefined) - Number(a.now !== undefined));
  const says = sorted.slice(0, 3).map((n) => `\`${n.name}\` in ${effectiveQualifiedName(model, n.id)} was ${n.was} and ${n.now === undefined ? 'names nothing now' : `is ${n.now} now`}`);
  const more = all.length > 3 ? `, and ${all.length - 3} more` : '';
  return `This edit changed what ${all.length === 1 ? 'a name means' : 'some names mean'}: ${says.join('; ')}${more}. Undo takes it back, or write there what is meant.`;
}
