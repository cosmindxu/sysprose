/**
 * What the author wrote, in a report on a reading of the model.
 *
 * A relation that calls a calculation is judged, keyed and digested by its formula: `expression` holds `((2 [m]) * (3 [m])) > 5
 * [m**2]` where the file says `Area(2 [m], 3 [m]) > 5 [m**2]` ({@link ./calculation-calls}). A changed calculation has to change
 * what evidence is recorded over. A person looks for the words of the file, so a report gets them beside it, in `written`, and
 * its sentences quote the words first and the formula after them.
 *
 * It is done to the finished report, for every report alike: the parts that judge know nothing of it. A text that is not read has
 * the words of the file alone, for they are read as nothing else.
 */
import type { ElementRecord, Model } from '@core/index';
import { elementsBack } from './path-values';
import { namesBack } from './reading-names';
import { formulasByHand, putInTexts, unreadCalls, unreadText, type PutInText } from './calculation-calls';

/** A relation of a report as a person reads it: the words of the file, and the formula they are read as. */
export function said(row: { expression: string; written?: string }): string {
  return row.written === undefined ? row.expression : `${row.written} (read as ${row.expression})`;
}

/** `{ written }` for the text of the element `id` that the reading `model` has as `text`, else nothing. */
export function writtenBeside(model: Model, id: string, text: string): { written?: string } {
  const texts = textsOf(model);
  const hit = texts.length === 0 ? undefined : textIn(text, { id }, { of: byElement(texts), sure: [] });
  return hit === undefined || hit.unread ? {} : { written: inWords(text, hit) };
}

/** The fields that hold a sentence. */
const SENTENCES: ReadonlySet<string> = new Set(['message', 'detail', 'reason', 'why', 'note', 'standing', 'sentence', 'refusal']);

/** `report`, of the reading `model`, with what the author wrote beside each formula of a call. The same object where there is none. */
export function withWritten<T>(model: Model, report: T): T {
  const texts = textsOf(model);
  return namesBack(model, texts.length === 0 ? report : (rewritten(report, { of: byElement(texts), sure: surely(model, texts) }, new Map()) as T));
}

/** {@link withWritten}, of elements of the written model only ({@link elementsBack}): what a report outside the checks is given as. */
export const asReported = <T>(reading: Model, report: T): T => elementsBack(reading, withWritten(reading, report));

/** A text of a reading, with whether it is what stands where nothing is read. */
interface Text extends PutInText {
  unread: boolean;
}

/** The texts of the reading `model`: as they are read, and as they stand where a question of its own leaves them unread. */
function textsOf(model: Model): Text[] {
  const put = putInTexts(model);
  return [...put.map((t) => ({ ...t, unread: unreadCalls(model, t.id).length > 0 })), ...put.map((t) => ({ ...t, formula: unreadText(t.written), unread: true }))];
}

interface Placed {
  at: number;
  text: Text;
}

function byElement(texts: readonly Text[]): Map<string, Placed[]> {
  const of = new Map<string, Placed[]>();
  texts.forEach((text, at) => void (of.get(text.id)?.push({ at, text }) ?? of.set(text.id, [{ at, text }])));
  return of;
}

/** The texts of a reading, and those of them whose formula stands for these words wherever it is met. */
interface Texts {
  /** By the element each is of, in the order of the reading. */
  of: ReadonlyMap<string, readonly Placed[]>;
  sure: readonly Text[];
}

/** A formula another relation writes by hand, or that two different calls become, does not say whose words it is. */
function surely(model: Model, texts: readonly Text[]): Text[] {
  const byHand = formulasByHand(model);
  const words = new Map<string, Set<string>>();
  for (const t of texts) void (words.get(t.formula)?.add(t.written) ?? words.set(t.formula, new Set([t.written])));
  return texts.filter((t) => !byHand.has(t.formula) && words.get(t.formula)!.size === 1);
}

function rewritten(node: unknown, texts: Texts, done: Map<object, unknown>): unknown {
  if (typeof node !== 'object' || node === null || isElement(node)) return node;
  const hit = done.get(node);
  if (hit !== undefined) return hit;
  if (Array.isArray(node)) {
    const out = node.map((x) => rewritten(x, texts, done));
    const kept = out.some((x, i) => x !== node[i]) ? out : node;
    done.set(node, kept);
    return kept;
  }
  // A map, a set or an instance of a class is a value of its own, not a row.
  if (Object.getPrototypeOf(node) !== Object.prototype) return node;
  const row = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let changed = false;
  let quotable: readonly Text[] | undefined;
  const toQuote = (): readonly Text[] => {
    const own = textsAbout(row, texts);
    return own.length === 0 ? texts.sure : [...own, ...texts.sure.filter((t) => own.every((o) => o.formula !== t.formula))];
  };
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'string' && SENTENCES.has(k) ? quoted(v, (quotable ??= toQuote())) : rewritten(v, texts, done);
    if (out[k] !== v) changed = true;
    if (k !== 'expression' && k !== 'raw' && k !== 'text') continue;
    const hit = typeof v === 'string' && row.written === undefined ? textIn(v, row, texts) : undefined;
    if (hit === undefined) continue;
    out[hit.unread ? k : 'written'] = inWords(v as string, hit);
    changed = true;
  }
  const kept = changed ? out : node;
  done.set(node, kept);
  return kept;
}

const isElement = (node: object): node is ElementRecord => 'eClass' in node && 'attrs' in node;

/**
 * The text whose formula `text` of `row` is, or ends with; `undefined` where it is none. A row that names its element has that
 * element's words or none: another relation may write the same formula by hand.
 */
function textIn(text: string, row: Record<string, unknown>, texts: Texts): Text | undefined {
  const from = idsOf(row).length > 0 ? textsAbout(row, texts) : texts.sure;
  return from.find((t) => text === t.formula || (t.field === 'value' && text.endsWith(` == ${t.formula}`)));
}

/** `text`, which ends with the formula of `hit`, with the words of the file in its place. */
const inWords = (text: string, hit: Text): string => text.slice(0, text.length - hit.formula.length) + hit.written;

/** The texts of the elements the row is about, each itself or read in a context or an instance (`<id>@…`, `<id>#…`). */
function textsAbout(row: Record<string, unknown>, texts: Texts): Text[] {
  const found = new Set<Placed>();
  for (const id of idsOf(row)) {
    for (let end = 1; end <= id.length; end++) {
      if (end === id.length || id[end] === '@' || id[end] === '#') for (const p of texts.of.get(id.slice(0, end)) ?? []) found.add(p);
    }
  }
  return [...found].sort((a, b) => a.at - b.at).map((p) => p.text);
}

/** The elements a row is about, by the fields the reports name them in. */
function idsOf(row: Record<string, unknown>): string[] {
  const of = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'object' && v !== null && 'id' in v && typeof v.id === 'string' ? [v.id] : []);
  return [row.id, row.element, row.clause, row.elementId].flatMap(of);
}

/**
 * A sentence with the words of the file before the formula where it quotes one, and in its place after that. Each formula is looked
 * for in the sentence as it was, the longer before the shorter: one put in is not searched again, nor is part of an expression.
 */
function quoted(sentence: string, texts: readonly Text[]): string {
  const found: { at: number; text: Text; quote: string }[] = [];
  for (const text of texts) {
    const { formula, field } = text;
    // A name or a number is in sentences that are about something else.
    if (!/[^\w.'\s]/.test(formula)) continue;
    for (let at = sentence.indexOf(formula); at >= 0; at = sentence.indexOf(formula, at + 1)) {
      const [before, next] = [sentence[at - 1] ?? ' ', sentence[at + formula.length] ?? ' '];
      const quote = before === next && /["`]/.test(before) ? before : '';
      if (quote !== '' || (field !== 'value' && isWhole(sentence.slice(0, at), sentence.slice(at + formula.length)))) found.push({ at, text, quote });
    }
  }
  found.sort((a, b) => a.at - b.at || b.text.formula.length - a.text.formula.length);
  let [out, done] = ['', 0];
  for (const { at, text, quote } of found) {
    if (at < done) continue;
    out += sentence.slice(done, at);
    out += text.unread ? text.written : /read as ["`]?$/.test(out) ? text.formula : `${text.written}${quote}, read as ${quote}${text.formula}`;
    done = at + text.formula.length;
  }
  return out + sentence.slice(done);
}

/** Is what stands between the two an expression of its own, and not part of one? */
const isWhole = (before: string, next: string): boolean =>
  !/(?:[\w.:]|[([{+\-*/<>=!&|^]\s*|\b(?:and|or|xor|not|implies|if|then|else)\s+)$/.test(before) && !/^(?:[\w:]|\s*[)\]}[+\-*/<>=!&|^]|\s+(?:and|or|xor|implies|then|else)\b)/.test(next);
