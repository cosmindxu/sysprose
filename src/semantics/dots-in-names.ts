/**
 * Names with a dot in them (`part 'pump 1.2'`).
 *
 * The checks keep the way to a feature as its names with a dot between them, `pump.rate`, and take it apart at the dots; a name that
 * holds one was cut in two there, and what was then found was another feature or none. So the reading of the model every check is
 * handed ({@link ./path-values}) has `․` (U+2024, one dot leader) in the place of each dot in a name, in the names and in every text
 * that says one, and a report gets the dot back ({@link dotsBack}). The model keeps the author's words.
 */
import type { AttrValue, ElementId, Model } from '@core/index';

const DOT = '․';
/** What is no notation, or is written back as it stands. */
const WORDS_OF_THE_AUTHOR: ReadonlySet<string> = new Set(['body', 'text', 'lineComments', 'unparsedText', 'language', 'locale']);
/** A name kept without its quotes. */
const BARE: ReadonlySet<string> = new Set(['loopVar']);
const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

const withoutDots = (name: string): string => name.replaceAll('.', DOT);

/** `model` with no dot in a name, or `model` itself where it has none, or has the other sign already. */
export function dotsPutBy(model: Model): Model {
  const names = new Set<string>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    for (const name of [el.declaredName, el.declaredShortName, typeof el.attrs.loopVar === 'string' ? el.attrs.loopVar : undefined]) {
      if (name?.includes(DOT)) return model;
      if (name?.includes('.')) names.add(name);
    }
  }
  if (names.size === 0) return model;
  const inText = (text: string): string => text.replace(QUOTED, (q) => (q.startsWith("'") && names.has(q.slice(1, -1).replace(/\\(.)/g, '$1')) ? withoutDots(q) : q));
  const inValue = (value: AttrValue): AttrValue =>
    typeof value === 'string' ? inText(value) : Array.isArray(value) ? (value.map((v) => inValue(v as AttrValue)) as AttrValue) : typeof value === 'object' && value !== null ? (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inValue(v as AttrValue)])) as AttrValue) : value;
  const copy = model.clone();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    const attrs: Record<string, AttrValue> = {};
    for (const [k, v] of Object.entries(el.attrs)) {
      if (v === undefined || WORDS_OF_THE_AUTHOR.has(k)) continue;
      const now = BARE.has(k) && typeof v === 'string' ? withoutDots(v) : inValue(v);
      if (JSON.stringify(now) !== JSON.stringify(v)) attrs[k] = now;
    }
    rename(copy, el.id, el.declaredName, el.declaredShortName);
    if (Object.keys(attrs).length > 0) copy.setAttrs(el.id, attrs);
  }
  return copy;
}

function rename(copy: Model, id: ElementId, name: string | undefined, short: string | undefined): void {
  if (name?.includes('.') !== true && short?.includes('.') !== true) return;
  copy.update(id, { ...(name === undefined ? {} : { declaredName: withoutDots(name) }), ...(short === undefined ? {} : { declaredShortName: withoutDots(short) }) });
}

const KNOWN = new WeakMap<Model, { rev: number; dots: boolean; stand: ReadonlySet<string> }>();
/** Does a name of the model have a dot, and which names have the other sign? */
function known(model: Model): { dots: boolean; stand: ReadonlySet<string> } {
  let hit = KNOWN.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const names = [...model.all()].flatMap((el) => (el.attrs.isLibrary === true ? [] : [el.declaredName, el.declaredShortName].filter((n) => n !== undefined)));
    KNOWN.set(model, (hit = { rev: model.rev, dots: names.some((n) => n.includes('.')), stand: new Set(names.filter((n) => n.includes(DOT))) }));
  }
  return hit;
}
/** Is `reading` one whose names have lost their dots? */
const isWithout = (reading: Model): boolean => known(reading).stand.size > 0;
/** Has the model names that its reading has without their dots, so that what is asked and answered goes through {@link askedOf} and {@link dotsBack}? */
export const hasDots = (model: Model): boolean => known(model).dots && !isWithout(model);

/** `report`, on `reading`, with the dots of the names. */
export const dotsBack = <T>(reading: Model, report: T): T => (isWithout(reading) ? (inStrings(report, (s) => s.replaceAll(DOT, '.'), new Map()) as T) : report);

/** What was asked of the model, `'pump 1.2'.rate` or the event `go 1.2`, as `reading` has it. */
export const askedOf = <T>(reading: Model, asked: T): T => (isWithout(reading) ? (inStrings(asked, (s) => (known(reading).stand.has(withoutDots(s)) ? withoutDots(s) : s.replace(QUOTED, (q) => (q.startsWith("'") ? withoutDots(q) : q))), new Map()) as T) : asked);

function inStrings(node: unknown, change: (s: string) => string, done: Map<object, unknown>): unknown {
  if (typeof node === 'string') return change(node);
  if (typeof node !== 'object' || node === null) return node;
  const hit = done.get(node);
  if (hit !== undefined) return hit;
  const keep = <T extends object>(out: T): T => (done.set(node, out), out);
  if (Array.isArray(node)) {
    const out: unknown[] = keep([]);
    for (const x of node) out.push(inStrings(x, change, done));
    return out;
  }
  if (node instanceof Map) {
    const out = keep(new Map<unknown, unknown>());
    for (const [k, v] of node) out.set(inStrings(k, change, done), inStrings(v, change, done));
    return out;
  }
  if (node instanceof Set) {
    const out = keep(new Set<unknown>());
    for (const v of node) out.add(inStrings(v, change, done));
    return out;
  }
  if (Object.getPrototypeOf(node) !== Object.prototype) return node;
  const out: Record<string, unknown> = keep({});
  // The text of the file is what a digest is taken of.
  for (const [k, v] of Object.entries(node)) out[change(k)] = k === 'sourceText' ? v : inStrings(v, change, done);
  return out;
}
