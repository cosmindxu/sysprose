/**
 * Read a text as a model, and note in the model what a save of it would hide: a text with an error is read as far as it goes
 * (`def X;` as `X;`), and what was read may be written as a text with no error at all. The saved text then says what it lacks.
 */
import { astToModel } from './langium/map-to-model';
import { serializeUserModelSignals } from './health';
import type { ParseResult } from './types';

export function parseModel(text: string): ParseResult {
  const result = astToModel(text);
  const lines = [...new Set(result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.line))].sort((a, b) => a - b);
  if (lines.length === 0) return result;
  const root = result.model.roots().find((r) => r.attrs.isLibrary !== true);
  if (root === undefined || !readsClean(result)) return result;
  const source = text.split('\n');
  const shown = lines.slice(0, 5).map((n) => `//   line ${n}: ${(source[n - 1] ?? '').trim().slice(0, 100)}`);
  const more = lines.length > 5 ? [`//   and ${lines.length - 5} more`] : [];
  const held = root.attrs.lineComments as { before?: string[] } | undefined;
  result.model.setAttrs(root.id, {
    lineComments: { ...held, before: ['// This is not all of the text it was read from. These lines had an error, and were left out or read otherwise:', ...shown, ...more, ...(held?.before ?? [])] },
  });
  return result;
}

/** Has what a save writes for the model no error left to tell of? */
function readsClean(result: ParseResult): boolean {
  try {
    return astToModel(serializeUserModelSignals(result.model).text).diagnostics.every((d) => d.severity !== 'error');
  } catch {
    return false; // a model that has no text is not saved
  }
}
