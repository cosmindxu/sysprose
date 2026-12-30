/**
 * The names the reading of a model has in the place of its own: of one with a dot or a colon in it (`part 'pump 1.2'`, `part 'a::b'`),
 * and of all that stands at the root of a file ({@link ./file-read}).
 *
 * The checks keep the way to a feature as its names with a dot between them, `pump.rate`, and take it apart at the dots; a name that
 * holds one was cut in two there, and what was then found was another feature or none. So the reading of the model every check is
 * handed ({@link ./path-values}) has `․` (U+2024, one dot leader) in the place of each dot in a name, in the names and in every text
 * that says one, and `꞉` (U+A789) in the place of each colon, which parts a qualified name. A report gets both back ({@link namesBack}).
 * The model keeps the author's words.
 */
import { unescaped } from '@core/strings';
import { isDefinition, isUsage, type AttrValue, type ElementId, type ElementRecord, type Model } from '@core/index';
import { namesIn } from './asked-names';
import { pathValuesNested } from './path-values';

const DOT = '․';
const COLON = '꞉';
const PARTS = /[.:]/;
const STANDS_IN = /[․꞉]/;
/** What is no notation, or is written back as it stands. */
const WORDS_OF_THE_AUTHOR: ReadonlySet<string> = new Set(['body', 'text', 'lineComments', 'unparsedText', 'language', 'locale']);
/** A name kept without its quotes. */
const BARE: ReadonlySet<string> = new Set(['loopVar']);
const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

const withoutDots = (name: string): string => name.replaceAll('.', DOT).replaceAll(':', COLON);
const withDots = (text: string): string => text.replaceAll(DOT, '.').replaceAll(COLON, ':');

/** Has it, in the place of a name, what it changes, sends or ends, which may be a path: `assign h.g := 1`? */
const saysAnother = (el: ElementRecord): boolean => el.attrs.statementNamed !== true && (el.attrs.assignsPath === true || el.attrs.actionKind === 'send' || el.attrs.actionKind === 'terminate');
const nameOf = (el: ElementRecord): string | undefined => (saysAnother(el) ? undefined : el.declaredName);

/** `model` with no dot and no colon in a name, or `model` itself where it has none, or has one of the other signs already. */
export function namesOfOnePiece(model: Model): Model {
  const names = new Set<string>();
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    for (const name of [nameOf(el), el.declaredShortName, typeof el.attrs.loopVar === 'string' ? el.attrs.loopVar : undefined]) {
      if (name === undefined) continue;
      if (STANDS_IN.test(name)) return model;
      if (PARTS.test(name)) names.add(name);
    }
  }
  if (names.size === 0) return model;
  const inText = (text: string): string => text.replace(QUOTED, (q) => (q.startsWith("'") && names.has(unescaped(q.slice(1, -1))) ? withoutDots(q) : q));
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
    if (saysAnother(el) && el.declaredName !== undefined) copy.update(el.id, { declaredName: names.has(el.declaredName) ? withoutDots(el.declaredName) : inText(el.declaredName) });
    else rename(copy, el.id, el.declaredName, el.declaredShortName);
    if (Object.keys(attrs).length > 0) copy.setAttrs(el.id, attrs);
  }
  return copy;
}

function rename(copy: Model, id: ElementId, name: string | undefined, short: string | undefined): void {
  if (!PARTS.test(name ?? '') && !PARTS.test(short ?? '')) return;
  copy.update(id, { ...(name === undefined ? {} : { declaredName: withoutDots(name) }), ...(short === undefined ? {} : { declaredShortName: withoutDots(short) }) });
}

/**
 * Is a name of the model another in its reading, which names have the other sign, does a value name anything in full,
 * which names has the reading alone, each for one of these (`inFull`, ./one-thing), and what is the file called in it?
 */
interface Known { rev: number; others: boolean; isInFull: boolean; stand: ReadonlySet<string>; made: ReadonlyMap<string, string>; file: string | undefined }
const KNOWN = new WeakMap<Model, Known>();
function known(model: Model): Known {
  let hit = KNOWN.get(model);
  if (hit === undefined || hit.rev !== model.rev) {
    const names = [...model.all()].flatMap((el) => (el.attrs.isLibrary === true ? [] : [nameOf(el), el.declaredShortName].filter((n) => n !== undefined)));
    const top = model.roots().filter((el) => el.attrs.isLibrary !== true);
    const file = top.find((el) => el.attrs.isFile === true)?.declaredName;
    const isBare = file === undefined && top.some((el) => !el.eClass.endsWith('Package') && (isUsage(el.eClass) || isDefinition(el.eClass)));
    const isInFull = model.all().some((el) => el.attrs.isLibrary !== true && (el.attrs.isRef === true || el.eClass !== 'AttributeUsage') && typeof el.attrs.value === 'string' && el.attrs.value.includes('::'));
    const made = new Map(model.ofKind('Membership').flatMap((e) => (typeof e.attrs.inFull === 'string' ? [[e.declaredName!, e.attrs.inFull] as const] : [])));
    KNOWN.set(model, (hit = { rev: model.rev, made, isInFull, others: isBare || names.some((n) => PARTS.test(n)), stand: new Set(names.filter((n) => STANDS_IN.test(n))), file }));
  }
  return hit;
}
/** Is `reading` one with names the model does not have? */
const isChanged = (reading: Model): boolean => known(reading).stand.size > 0 || known(reading).made.size > 0 || known(reading).file !== undefined;
/** Has the reading of `model` such names, so that what is asked and answered goes through {@link askedOf} and {@link namesBack}? */
export const hasOtherNames = (model: Model): boolean => !isChanged(model) && (known(model).others || (known(model).isInFull && isChanged(pathValuesNested(model))));

/** `report`, on `reading`, with the names as the model has them. */
export function namesBack<T>(reading: Model, report: T): T {
  if (!isChanged(reading)) return report;
  const { file, made } = known(reading);
  const inFull = made.size === 0 ? undefined : new RegExp(`(?<!\\w)(?:${[...made.keys()].join('|')})(?!\\w)`, 'g');
  const asSaid = (text: string): string => (inFull === undefined ? text : text.replace(inFull, (name) => made.get(name)!));
  const outside = (said: string): string => { const text = asSaid(said); return file === undefined || !text.includes(file) ? text : text.replaceAll(`${file}::`, '').replaceAll(file, 'the file'); };
  // A name with `::` in it stands in quotes in a qualified name ({@link asSegment}).
  const quoted = [...known(reading).stand].filter((n) => n.includes(COLON + COLON)).sort((a, b) => b.length - a.length);
  const inPath = quoted.length === 0 ? undefined : new RegExp(quoted.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).map((n) => `(?<=::)${n}(?!')|(?<!')${n}(?=::)`).join('|'), 'g');
  return inStrings(report, (s) => withDots(inPath === undefined ? outside(s) : outside(s).replace(inPath, (n) => `'${n.replace(/[\\']/g, '\\$&')}'`)), new Map()) as T;
}

/** What was asked of the model, `'pump 1.2'.rate` or the event `go 1.2`, as `reading` has it. */
export function askedOf<T>(reading: Model, asked: T): T {
  if (known(reading).stand.size === 0) return asked;
  const { stand } = known(reading);
  const itsOwn = (said: string, name: string): string => (stand.has(withoutDots(name)) ? withoutDots(said) : said);
  const inQuotes = (text: string): string => text.replace(QUOTED, (q) => (q.startsWith("'") ? itsOwn(q, unescaped(q.slice(1, -1))) : q));
  // The name itself, or a qualified name as a report writes it, `P::pump 1.2`.
  const steps = (text: string): string => (text.includes('::') && !text.includes("'") ? text.split('::').map((name) => itsOwn(name, name)).join('::') : inQuotes(text));
  return inStrings(asked, (text) => (stand.has(withoutDots(text)) ? withoutDots(text) : steps(text)), new Map()) as T;
}

/** A measure or a value to set free, `q.x`, as `reading` has it: at the root of a file its name begins with the file's. */
export function placedIn(reading: Model, name: string): string {
  const { file } = known(reading);
  const [first] = namesIn(name);
  return file !== undefined && reading.roots().some((el) => el.attrs.isLibrary !== true && el.declaredName === first) ? `${file}::${name}` : name;
}

/** `node` with each text in it, the keys too, as `change` has it. */
export function inStrings(node: unknown, change: (s: string) => string, done: Map<object, unknown>): unknown {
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
