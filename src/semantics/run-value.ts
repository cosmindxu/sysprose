/** How a report writes a value: as it is, or in words where it is no number JSON can carry. */
import { plainOf } from './run-number';

/** What a report writes for a number that is infinite: `1e400` in the text is one, for this tool holds no number that large. */
export const PAST_LARGEST = 'infinite, or past the largest number this tool holds';
export const PAST_LOWEST = 'minus infinite, or past the lowest number this tool holds';
export const NOT_A_NUMBER = 'not a number';

/**
 * `v` as a report writes it. JSON has no infinity and writes `null` for one, which reads as "no value"; the words say what
 * it is, and no number is written that the run does not have.
 */
export function reportedValue(held: unknown): unknown {
  const v = plainOf(held);
  if (Array.isArray(v)) return v.map(reportedValue);
  if (typeof v !== 'number' || Number.isFinite(v)) return v;
  return Number.isNaN(v) ? NOT_A_NUMBER : v > 0 ? PAST_LARGEST : PAST_LOWEST;
}

/** Is `v` a number {@link reportedValue} writes in words, or a list with one in it? */
const isInWords = (v: unknown): boolean => (Array.isArray(v) ? v.some(isInWords) : typeof v === 'number' && !Number.isFinite(v));

/** Values by name as a report writes them, and the names of those written in words: a string may hold the same words. */
export interface ReportedValues {
  values: Record<string, unknown>;
  /** The names whose number was not finite. Absent where there is none. */
  notFinite?: string[];
}

export function reportedValues(values: Iterable<readonly [string, unknown]>): ReportedValues {
  const all = [...values];
  const names = all.filter(([, v]) => isInWords(v)).map(([name]) => name);
  return { values: Object.fromEntries(all.map(([name, v]) => [name, reportedValue(v)])), ...(names.length > 0 ? { notFinite: names } : {}) };
}

/** A value of a report as a line of text shows it: a string in quotes, a number in words (`notFinite`) without. */
export function valueText(v: unknown, notFinite: boolean): string {
  if (v === undefined || v === null) return 'no value';
  return typeof v === 'string' && !notFinite ? JSON.stringify(v) : String(v);
}

/** A value as the note of a step shows it: a string bare, but for one that reads as the words of a number. */
export function noteText(v: unknown): string {
  return v === PAST_LARGEST || v === PAST_LOWEST || v === NOT_A_NUMBER ? JSON.stringify(v) : String(reportedValue(v));
}
