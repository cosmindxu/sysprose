/**
 * SysML v2 notations this tool does not read, found in the source so that each is refused by its name and its clause.
 *
 * Without this the parser met them as a token it did not expect (`Expecting token of type '}' but found 'then'`), which
 * says neither what was refused nor why; and `end #m x : B;` was read as two declarations, with a warning.
 */
export interface UnreadNotation {
  readonly offset: number;
  readonly length: number;
  readonly found: string;
  readonly why: string;
}

const NAME = String.raw`(?:'(?:\\.|[^'\\])*'|[A-Za-z_]\w*)`;
const PATH = `${NAME}(?:\\s*(?:\\.|::)\\s*${NAME})*`;

const NOTATIONS: readonly { pattern: RegExp; why: string }[] = [
  {
    pattern: new RegExp(`\\bfirst\\s+${PATH}\\s*;`, 'g'),
    why: 'a source written alone, for the `then`s after it (SysML v2 §7.17.4). Write both ends: `first a then b;`',
  },
  {
    pattern: /\bthen\s+(?:merge|fork|join|decide)\b/g,
    why: 'a control node declared where a succession leads (§7.17.4). Declare the node, and write the succession: `merge m; first a then m;`',
  },
  {
    pattern: /\bend\s+#\s*[\w':]+/g,
    why: 'a connection end with a user-defined keyword (SysML v2 §7.27.4). Write the end without it',
  },
  {
    pattern: new RegExp(`=\\s*all\\s+${PATH}`, 'g'),
    why: 'every instance of a type as a value (a KerML extent expression). No check reads one',
  },
];

/** `text` with its comments, notes and strings blanked, every offset kept. Quoted names stay: they are names. */
function code(text: string): string {
  return text.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\/\/\*[\s\S]*?\*\/|\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g, (m) =>
    m.startsWith("'") ? m : m.replace(/[^\n\r]/g, ' '),
  );
}

/** Every such notation in `text`, in order. */
export function unreadNotations(text: string): UnreadNotation[] {
  if (!/\bfirst\b|\bthen\b|\bend\s+#|\ball\b/.test(text)) return [];
  const src = code(text);
  const out: UnreadNotation[] = [];
  for (const { pattern, why } of NOTATIONS) {
    for (const m of src.matchAll(pattern)) out.push({ offset: m.index, length: m[0].length, found: m[0].replace(/\s+/g, ' '), why });
  }
  return out.sort((a, b) => a.offset - b.offset);
}
