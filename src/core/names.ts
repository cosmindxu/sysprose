/**
 * Qualified-name SPLITTING — the one place a textual reference is cut into
 * segments.
 *
 * WHY THIS MODULE EXISTS. The splitter used to live inside the textual mapper
 * (`src/text/langium/map-to-model.ts`), so every other layer that had to make
 * sense of a reference string re-derived it: the semantics resolver split on
 * `::` only, core's `resolveQualifiedName` split on `::` only, and the mapper
 * treated `.` and `::` alike and understood quoting. Three splitters meant
 * `'a.b'::c` shattered differently depending on who asked, and a dotted
 * `a.p` connector end was resolvable by exactly one of them. Core owns it now
 * so the mapper, the semantics binder and the serializer share one answer.
 *
 * The notation's rules, in one place:
 *  - `::` and `.` are both segment separators (SysML writes feature chains with
 *    `.` and qualified names with `::`; a resolver has to accept both);
 *  - a single-quoted *unrestricted name* is one segment even when it contains a
 *    separator (`'a.b'::c` is two segments, not three), and `\` escapes inside
 *    it are the notation's own escape, not part of the name.
 */
import { unescaped } from './strings';

/**
 * Strip a single-quoted unrestricted name's surrounding quotes and unescape it.
 * Anything not quoted is returned unchanged (`undefined` passes through, so
 * callers can pipe an optional AST field straight in).
 */
export function unquoteName(s: string | undefined): string | undefined {
  if (s == null) return s;
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return unescaped(s.slice(1, -1));
  }
  return s;
}

/**
 * Split a qualified name on `::` / `.` separators that lie OUTSIDE single
 * quotes, so a quoted segment containing a dot or `::` (`'a.b'::c`) is not
 * shattered (finding F7). Each returned segment is still quoted; the caller
 * unquotes it.
 */
export function splitQualified(ref: string): string[] {
  const segs: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < ref.length; i++) {
    const c = ref[i];
    if (inQuote) {
      cur += c;
      if (c === '\\' && i + 1 < ref.length) cur += ref[++i]; // keep escaped char verbatim
      else if (c === "'") inQuote = false;
    } else if (c === "'") {
      inQuote = true;
      cur += c;
    } else if (c === ':' && ref[i + 1] === ':') {
      segs.push(cur);
      cur = '';
      i++; // consume the second ':'
    } else if (c === '.') {
      segs.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  segs.push(cur);
  return segs;
}

/**
 * The names of a qualified name, without quotes: `A::'x::y'` is A and `x::y`. Only `::` separates here, and only a segment that is
 * one quoted name whole is taken as one, so a name kept without its quotes (`it's`) is read as it stands.
 */
export function qualifiedSegments(ref: string): string[] {
  if (!ref.includes("'")) return ref.split('::').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const m of ref.matchAll(/\s*('(?:\\.|[^'\\])*'(?=\s*(?:::|$))|(?:(?!::)[^])+)\s*(?:::|$)/g)) {
    const name = unquoteName(m[1]!.trim());
    if (name) out.push(name);
  }
  return out;
}

/** `name` as a segment of a qualified name shown to a reader: in quotes where it holds `::`, which would read as two names. */
export const asSegment = (name: string): string => (name.includes('::') ? `'${name.replace(/[\\']/g, '\\$&')}'` : name);

/** Split a (possibly quoted) qualified/dotted ref into clean name segments. */
export function refSegments(ref: string): string[] {
  return splitQualified(ref)
    .map((s) => unquoteName(s.trim()) ?? '')
    .filter(Boolean);
}

/** What follows a leading `$::` (KerML BNF QualifiedName: the name is read from the global namespace), or undefined without one. */
export function globalName(ref: string): string | undefined {
  return /^\s*\$\s*::([^]*)$/.exec(ref)?.[1];
}

/**
 * The last step of a feature chain written by a global name: `sensor.$::A::Sensor::rate` steps to the feature
 * `A::Sensor::rate`, which the chain knows as `sensor.rate`. `before` is the chain so far, `feature` the global name,
 * `name` its last segment and `after` what the chain goes on with (`.x.y`, or nothing). Undefined where no step is one.
 */
export function globalStep(ref: string): { before: string; feature: string; name: string; after: string } | undefined {
  if (!ref.includes('$')) return undefined;
  let at = -1;
  for (const m of ref.matchAll(/'(?:\\.|[^'\\])*'|\.\s*\$\s*::/g)) if (m[0][0] === '.') at = m.index;
  if (at < 0) return undefined;
  const tail = globalName(ref.slice(at + 1))!;
  const feature = /^(?:'(?:\\.|[^'\\])*'|[^'.])*/.exec(tail)![0].trim();
  return { before: ref.slice(0, at), feature: `$::${feature}`, name: /(?:'(?:\\.|[^'\\])*'|[^':])*$/.exec(feature)![0].trim(), after: tail.slice(/^(?:'(?:\\.|[^'\\])*'|[^'.])*/.exec(tail)![0].length) };
}

/** A feature chain with each step written by a global name spelled by the step's own name (`sensor.rate`): how a chain is kept and saved. */
export function plainChain(ref: string): string {
  for (let step = globalStep(ref); step !== undefined; step = globalStep(ref)) ref = `${step.before}.${step.name}${step.after}`;
  return ref;
}
