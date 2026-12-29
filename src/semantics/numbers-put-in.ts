/**
 * Numbers a text writes and the storage does not hold.
 *
 * A number is kept in 64 bits: 9007199254740993 becomes 9007199254740992 there, 1e400 becomes infinite and 1e-400 zero, and a check
 * then finds two different numbers equal. So the reading of the model every check is handed ({@link ./path-values}) writes the first
 * as a sum of numbers that are kept as they are (`9007199254740990 + 3`), which the exact arithmetic of the checks adds up, and
 * leaves a text with one of the others unread, with the reason. The model keeps the author's words.
 */
import type { AttrValue, ElementId, ElementRecord, Model } from '@core/index';
import { FIELDS, noted, unreadText, writtenText, type PutInText } from './calculation-calls';
import { after, textOf, tokensOf, type Token } from './expression-tokens';

/** The digits a number may have and be sure to be kept as it is. */
const KEPT = 15;
/** Below it a number is kept with fewer digits, and above {@link Number.MAX_VALUE} not at all. */
const SMALLEST = 2.2250738585072014e-308;
/** A longer sum than this helps no one. */
const MOST_PARTS = 8;

/** A decimal as its digits and the power of ten they are times, with no zero at either end: `[90, -1]` is `['9', 0]`. */
function decimal(text: string): { digits: string; power: number } {
  const [, whole, part = '', power = '0'] = /^(\d*)\.?(\d*)(?:[eE]([-+]?\d+))?$/.exec(text) ?? [];
  const all = `${whole ?? ''}${part}`.replace(/^0+/, '');
  const digits = all.replace(/0+$/, '');
  return { digits, power: digits === '' ? 0 : Number(power) - part.length + (all.length - digits.length) };
}

/** `text`, a number with no sign, as it can be read; `null` where it is to stay as it is, and `undefined` where it cannot be read. */
export function asKept(text: string): string | null | undefined {
  const n = decimal(text);
  if (n.digits === '') return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < SMALLEST) return undefined;
  const held = decimal(String(value));
  if (held.digits === n.digits && held.power === n.power) return null;
  const parts: string[] = [];
  for (let at = 0; at < n.digits.length; at += KEPT) {
    const digits = n.digits.slice(at, at + KEPT);
    const power = n.power + n.digits.length - at - digits.length;
    if (/^0*$/.test(digits)) continue;
    const part = `${digits.replace(/^0+(?=\d)/, '')}${power === 0 ? '' : `e${power}`}`;
    if (Number(part) < SMALLEST) return undefined;
    parts.push(part);
  }
  return parts.length > MOST_PARTS ? undefined : parts.join(' + ');
}

/** Can a number in `text` be one the storage does not hold? */
const LONG = /\d(?:\.?\d){15,}|\d[eE][-+]?\d{3}/;

/** `model` with its numbers read as they are written, or `model` itself where they all are. */
export function numbersPutIn(model: Model): Model {
  const changes = new Map<ElementId, Record<string, AttrValue | undefined>>();
  const unread = new Map<ElementId, string[]>();
  const put: PutInText[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true) continue;
    for (const field of FIELDS) {
      const held = el.attrs[field];
      if (typeof held !== 'string' && typeof held !== 'number') continue;
      const written = writtenText(el, field);
      if (!LONG.test(written)) continue;
      const why: string[] = [];
      const text = read(written, why, field === 'effect' || /^Assign/.test(el.eClass));
      if (why.length > 0) {
        changes.set(el.id, { ...changes.get(el.id), [field]: unreadText(written), ...(field === 'value' ? { valueText: undefined, unit: undefined } : {}), bodyUnread: true });
        unread.set(el.id, [...(unread.get(el.id) ?? []), ...new Set(why)]);
      } else if (text !== written) {
        changes.set(el.id, { ...changes.get(el.id), [field]: text, ...(field === 'value' ? { valueText: undefined, unit: undefined, ...oneNumber(el, text) } : {}) });
        put.push({ id: el.id, field, written, formula: text });
      }
    }
  }
  return changes.size === 0 ? model : noted(model, changes, unread, put);
}

/** A value that is one number, kept beside the sum for a reader that takes a number and no formula ({@link asOneNumber}). */
const oneNumber = ({ attrs: { valueText, unit } }: ElementRecord, sum: string): Record<string, AttrValue> => (typeof valueText === 'string' && NUMERAL.test(valueText) ? { numberWritten: [sum, valueText, ...(typeof unit === 'string' ? [unit] : [])] } : {});
const NUMERAL = /^\s*[\d.]+(?:[eE][-+]?\d+)?\s*$/;

/** `el` of a reading with its value as the one number the author wrote, where a sum stands for it there. */
export function asOneNumber(el: ElementRecord): ElementRecord {
  const { numberWritten } = el.attrs;
  // Not where the reading has since taken the value back or put another in its place.
  if (!Array.isArray(numberWritten) || numberWritten[0] !== el.attrs.value) return el;
  const [, text, unit] = numberWritten as string[];
  return { ...el, attrs: { ...el.attrs, value: Number(text), valueText: text!, ...(unit === undefined ? {} : { unit }) } };
}

/** `isGiven`: a run gives something the value `text` ends with (`y := 1e400`), and its report says of one past the largest number that it is. */
function read(text: string, why: string[], isGiven: boolean): string {
  const tokens = tokensOf(text);
  const out: string[] = [];
  let skip = -1;
  tokens.forEach((t, i) => {
    if (i <= skip) return;
    const kept = t.is === 'number' ? asKept(t.text) : null;
    const isSaid = kept === undefined && isGiven && Number(t.text) === Infinity && tokens.slice(i + 1).every((x) => x.is === 'space') && /(?:^|=)-?$/.test(tokens.slice(0, i).filter((x) => x.is !== 'space').map((x) => x.text).join(''));
    if (kept === undefined && !isSaid) why.push(`\`${t.text.length > 40 ? `${t.text.slice(0, 38)}…` : t.text}\` is not read: this tool keeps a number between ${SMALLEST.toPrecision(3)} and ${Number.MAX_VALUE.toPrecision(3)}, with up to ${KEPT * MOST_PARTS} digits`);
    if (kept === null || kept === undefined) {
      out.push(t.text);
      return;
    }
    // `9007199254740993 [kg]`: each part has the unit.
    const unit: Token | undefined = tokens[after(tokens, i)]?.is === 'unit' ? tokens[after(tokens, i)] : undefined;
    if (unit !== undefined) skip = after(tokens, i);
    out.push(`(${kept.split(' + ').map((p) => (unit === undefined ? p : `${p} ${unit.text}`)).join(' + ')})`);
  });
  return out.length === tokens.length && out.every((x, i) => x === tokens[i]!.text) ? textOf(tokens) : out.join('');
}
