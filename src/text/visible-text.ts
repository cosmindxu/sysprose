/**
 * Words of a model in a report for a terminal.
 *
 * A `doc` may hold any character, and a terminal obeys some of them: `ESC [1A ESC [2K` erases the line above, and U+0085
 * starts a new one. A report that prints them as they are can be made to show what it does not say. What a machine reads
 * (`--json`, a saved file) keeps the text as written.
 */

/** The characters read as a line break, by a terminal or by a reader of the output. */
const LINE_BREAKS = /[\n\r\v\f\u0085\u2028\u2029]+/;

/**
 * What a terminal obeys or a reader cannot see: C0 (but tab and line feed), DEL and C1, the line and paragraph separators,
 * the marks that reorder text, the characters of no width that no script needs, and the tag characters.
 */
const HIDDEN =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

/** `text` with every such character written out (`\u001b`). Line feeds and tabs stay. */
export function visibleText(text: string): string {
  return text.replace(HIDDEN, (c) => {
    const hex = c.codePointAt(0)!.toString(16);
    return hex.length > 4 ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
  });
}

/** Line breaks and runs of white space as one space each: the same words, whatever their layout. */
export function collapsedText(text: string): string {
  return text.replace(/[\s\u0085]+/g, ' ').trim();
}

/** `text` on one line, for a quotation inside a line of a report. */
export function oneLine(text: string): string {
  return visibleText(collapsedText(text));
}

/** The lines of `text` that have words, for a quotation of several lines. The caller marks each. */
export function linesOf(text: string): string[] {
  return text
    .split(LINE_BREAKS)
    .map((l) => visibleText(l.replace(/\t/g, ' ').trim()))
    .filter((l) => l !== '');
}
