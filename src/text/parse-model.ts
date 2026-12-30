/**
 * Read a text as a model, and note in the model what a save of it would hide: a text with an error is read as far as it goes
 * (`def X;` as `X;`), and what was read may be written with that error gone. A statement the save keeps as it stands, error and
 * all, needs no note; of every other the saved text says that it lacks it.
 */
import { astToModel } from './langium/map-to-model';
import { serializeUserModelSignals } from './health';
import type { ParseDiagnostic, ParseResult } from './types';

export function parseModel(text: string): ParseResult {
  const result = astToModel(text);
  const errors = result.diagnostics.filter((d) => d.severity === 'error');
  const root = errors.length === 0 ? undefined : result.model.roots().find((r) => r.attrs.isLibrary !== true);
  if (root === undefined) return result;
  const lines = [...new Set(errorsLost(text, errors, result).map((d) => d.line))].sort((x, y) => x - y);
  const source = text.split('\n');
  const note = [
    ...(lines.length === 0 ? [] : [TOLD]),
    ...lines.slice(0, 5).map((n) => `//   line ${n}: ${(source[n - 1] ?? '').trim().slice(0, 100)}`),
    ...(lines.length > 5 ? [`//   and ${lines.length - 5} more`] : []),
  ];
  const held = root.attrs.lineComments as { before?: string[] } | undefined;
  const before = held?.before ?? [];
  // The comments of a text with an error are not kept, but for the note of an earlier save: what it tells of is lacking still.
  const earlier = before.includes(TOLD) ? [] : noteAt(source);
  if (note.length + earlier.length > 0) result.model.setAttrs(root.id, { lineComments: { ...held, before: [...note, ...earlier, ...before] } });
  return result;
}

const TOLD = '// This is not all of the text it was read from. These lines had an error, and were left out or read otherwise:';

/** The note an earlier save wrote at the head of the file. */
function noteAt(source: readonly string[]): string[] {
  if (source[0]?.trimEnd() !== TOLD) return [];
  const end = source.findIndex((l) => l.trimEnd() !== TOLD && !/^\/\/ {3}(?:line \d+: |and \d+ more)/.test(l));
  return source.slice(0, end < 0 ? source.length : end).map((l) => l.trimEnd());
}

/** The errors of `text` that what a save writes for the model has no more: all of them where it reads without one. */
function errorsLost(text: string, errors: readonly ParseDiagnostic[], result: ParseResult): readonly ParseDiagnostic[] {
  let saved: string;
  let left: ParseDiagnostic[];
  try {
    saved = serializeUserModelSignals(result.model).text;
    left = astToModel(saved).diagnostics.filter((d) => d.severity === 'error');
  } catch {
    return []; // a model that has no text is not saved
  }
  if (left.length === 0) return errors;
  const [read, written] = [text, saved].map(plain);
  const times = (all: string, part: string): number => all.split(part).length - 1;
  return errors.filter((d) => {
    const statement = statementAt(text, d);
    // A brace too many is in no statement.
    return statement === '' ? !left.some((l) => l.message === d.message) : times(written!, statement) < times(read!, statement);
  });
}

/** The words between the `;`, `{` and `}` around the place of `d`. */
function statementAt(text: string, d: ParseDiagnostic): string {
  const at = d.range?.start.offset ?? text.split('\n').slice(0, d.line - 1).reduce((n, l) => n + l.length + 1, d.column - 1);
  if (/[;{}]/.test(text[at] ?? '')) return '';
  const before = /[^;{}]*$/.exec(text.slice(0, at))![0];
  return plain(before + /^[^;{}]*/.exec(text.slice(at))![0]).trim();
}

/** `text` without its `//` comments, and with one space where it has any. */
const plain = (text: string): string => text.replace(/\/\/.*/g, '').replace(/\s+/g, ' ');
