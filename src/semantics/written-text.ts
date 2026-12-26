/**
 * What the author wrote, in a report on a reading of the model.
 *
 * A relation that calls a calculation is judged, keyed and digested by its formula: `expression` holds `((2 [m]) * (3 [m])) > 5
 * [m**2]` where the file says `Area(2 [m], 3 [m]) > 5 [m**2]` ({@link ./calculation-calls}). A changed calculation has to change
 * what evidence is recorded over. A person looks for the words of the file, so a report gets them beside it, in `written`, and
 * its sentences quote the words first and the formula after them.
 *
 * It is done to the finished report, for every report alike: the parts that judge know nothing of it.
 */
import type { ElementRecord, Model } from '@core/index';
import { formulasByHand, putInTexts, type PutInText } from './calculation-calls';

/** A relation of a report as a person reads it: the words of the file, and the formula they are read as. */
export function said(row: { expression: string; written?: string }): string {
  return row.written === undefined ? row.expression : `${row.written} (read as ${row.expression})`;
}

/** `{ written }` for the text of the element `id` that the reading `model` has as `text`, else nothing. */
export function writtenBeside(model: Model, id: string, text: string): { written?: string } {
  const texts = putInTexts(model);
  const written = texts.length === 0 ? undefined : writtenOf(text, { id }, { all: texts, sure: [] });
  return written === undefined ? {} : { written };
}

/** The fields that hold a sentence. */
const SENTENCES: ReadonlySet<string> = new Set(['message', 'detail', 'reason', 'why', 'note', 'standing', 'sentence', 'refusal']);

/** `report`, of the reading `model`, with what the author wrote beside each formula of a call. The same object where there is none. */
export function withWritten<T>(model: Model, report: T): T {
  const texts = putInTexts(model);
  return texts.length === 0 ? report : (rewritten(report, { all: texts, sure: surely(model, texts) }, new Map()) as T);
}

/** The texts of a reading, and those of them whose formula stands for these words wherever it is met. */
interface Texts {
  all: readonly PutInText[];
  sure: readonly PutInText[];
}

/** A formula another relation writes by hand, or that two different calls become, does not say whose words it is. */
function surely(model: Model, texts: readonly PutInText[]): PutInText[] {
  const byHand = formulasByHand(model);
  return texts.filter((t) => !byHand.has(t.formula) && texts.every((o) => o.formula !== t.formula || o.written === t.written));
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
  const own = texts.all.filter((t) => isAbout(row, t));
  const quotable = own.length === 0 ? texts.sure : [...own, ...texts.sure.filter((t) => own.every((o) => o.formula !== t.formula))];
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'string' && SENTENCES.has(k) ? quoted(v, quotable) : rewritten(v, texts, done);
    if (out[k] !== v) changed = true;
    if (k !== 'expression' && k !== 'raw') continue;
    const written = typeof v === 'string' && row.written === undefined ? writtenOf(v, row, texts) : undefined;
    if (written === undefined) continue;
    out.written = written;
    changed = true;
  }
  const kept = changed ? out : node;
  done.set(node, kept);
  return kept;
}

const isElement = (node: object): node is ElementRecord => 'eClass' in node && 'attrs' in node;

/**
 * The words of the file for the formula `text` of `row`; `undefined` where it holds none. A row that names its element has that
 * element's words or none: another relation may write the same formula by hand.
 */
function writtenOf(text: string, row: Record<string, unknown>, texts: Texts): string | undefined {
  const from = idsOf(row).length > 0 ? texts.all.filter((t) => isAbout(row, t)) : texts.sure;
  const hit = from.find((t) => text === t.formula || (t.value && text.endsWith(` == ${t.formula}`)));
  return hit === undefined ? undefined : text.slice(0, text.length - hit.formula.length) + hit.written;
}

/** Is the row about the element of `t`, itself or read in a context or an instance (`<id>@…`)? */
const isAbout = (row: Record<string, unknown>, t: PutInText): boolean => idsOf(row).some((id) => id === t.id || id.startsWith(`${t.id}@`) || id.startsWith(`${t.id}#`));

/** The elements a row is about, by the fields the reports name them in. */
function idsOf(row: Record<string, unknown>): string[] {
  const of = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'object' && v !== null && 'id' in v && typeof v.id === 'string' ? [v.id] : []);
  return [row.id, row.element, row.clause, row.elementId].flatMap(of);
}

/** A sentence with the words of the file before the formula where it quotes one, and in its place after that. */
function quoted(sentence: string, texts: readonly PutInText[]): string {
  let out = sentence;
  for (const { formula, written, value } of [...texts].sort((a, b) => b.formula.length - a.formula.length)) {
    // A name or a number is in sentences that are about something else.
    if (!/[^\w.'\s]/.test(formula)) continue;
    for (let at = out.indexOf(formula); at >= 0; ) {
      const [before, next] = [out[at - 1] ?? ' ', out[at + formula.length] ?? ' '];
      const quote = before === next && /["`]/.test(before) ? before : '';
      const stands = quote !== '' || (!value && !/[\w.:]/.test(before) && !/[\w:]/.test(next));
      const words = !stands || /read as ["`]?$/.test(out.slice(0, at)) ? formula : `${written}${quote}, read as ${quote}${formula}`;
      out = out.slice(0, at) + words + out.slice(at + formula.length);
      at = out.indexOf(formula, at + words.length);
    }
  }
  return out;
}
