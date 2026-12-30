/**
 * The strings of the notation, read in one place: `"C:\\tmp"` is the seven characters C:\tmp for every reader, or a value would
 * differ from itself where one of them reads the escape and another does not (KerML 8.2.2, STRING_VALUE and ESCAPE_SEQUENCE).
 */

const ONE = /^"(?:\\[^]|[^"\\])*"$/;
const MEANS: Readonly<Record<string, string>> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r' };

/** What the text between the quotes of a string, or of a name in quotes, says: `\n` is a line end, `\\` one backslash. */
export const unescaped = (inner: string): string =>
  // `\u0001` is what a control character is written as, which the notation has no letter for.
  inner.replace(/\\(?:u([0-9a-fA-F]{4})|([^]))/g, (_, code: string | undefined, c: string) => (code !== undefined ? String.fromCharCode(Number.parseInt(code, 16)) : (MEANS[c] ?? c)));

/** `inner` as it is written between the quotes `quote`: what {@link unescaped} takes back to it. */
export const escaped = (inner: string, quote: '"' | "'"): string =>
  inner.replace(/["'\\\b\t\n\f\r]/g, (c) => (c === '\\' || c === quote ? `\\${c}` : c === '"' || c === "'" ? c : `\\${Object.keys(MEANS).find((k) => MEANS[k] === c)!}`));

/** Is `text` one string and nothing else? `"a" + "b"` is two. */
export const isStringLiteral = (text: string): boolean => ONE.test(text.trim());

/** What the string `text` says; `undefined` where it is no string. */
export const stringValue = (text: string): string | undefined => (isStringLiteral(text) ? unescaped(text.trim().slice(1, -1)) : undefined);

/** The text a stored value says: that of a string without its quotes, and any other as it stands. */
export const storedText = (raw: string): string => stringValue(raw) ?? (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw);
