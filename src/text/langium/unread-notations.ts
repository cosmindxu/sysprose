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
    pattern: new RegExp(`=\\s*all\\s+${PATH}`, 'g'),
    why: 'every instance of a type as a value (a KerML extent expression). No check reads one',
  },
];

/**
 * Notations named only where the parser has stopped inside one: each pattern is wider than the notation it names, and a
 * text that was read is never refused for matching it.
 */
const WHERE_STOPPED: readonly { pattern: RegExp; why: string }[] = [
  { pattern: /\bindividual\s+def\b[^;{}]*[;{]?/g, why: 'an individual definition with `def` alone (SysML v2 §7.9.4). Name the kind: `individual part def x;`' },
  { pattern: /\bexpose\b[^;{}]*;?/g, why: 'what a view exposes (§7.26). No check reads a view, so no verdict depends on it' },
  { pattern: /\bfilter\b[^;{}]*;?/g, why: 'a filter condition on the members of a package or a view (§8.2.2.5). No check applies one' },
  { pattern: /\bimport\b[^;{}]*(?:\{[^{}]*\}\s*\w*|[;{])?/g, why: 'an import with a filter condition or a body in this form (§8.2.2.5). Import the names without it' },
  { pattern: /\bif\b[^;{}]*\bthen\b[^;{}]*;?/g, why: 'a conditional succession (§7.17.5) in this form. Write `transition first d if c then a;`' },
  { pattern: /\belse\b[^;{}]*[;{]?/g, why: 'the `else` of a decision or of an `if` action (§7.17.5). Write its condition out on a succession of its own' },
  { pattern: /\bdo\s+send\b[^;{}]*;?/g, why: 'a send action as the effect of a transition (§7.18.3), with a payload that is not `new T()`. No check follows what an effect sends' },
  { pattern: /\baccept\s+(?:[\w']+\s+)?(?:when|at|after)\b[^;{}]*;?/g, why: 'a change or time trigger over an expression, or beside a payload (§7.17.8). The walk keeps no clock date and watches no expression' },
  { pattern: /\b(?:private|public|protected)\s+(?:first|then|if|succession)\b[^;{}]*[;{]?/g, why: 'a visibility on a succession (§7.17.4). Write it without' },
  { pattern: /[=(,]\s*\.\d+/g, why: 'a number with no digit before its point. Write `0.6` for `.6`' },
  { pattern: /\b(?:assume|require)\b[^;{}]*[;{]?/g, why: 'a constraint named by a path, or with a multiplicity, in this form (§7.21.2). Name it plainly: `require c;`' },
  { pattern: /\bsatisfy\s+requirement\b[^;{}]*[;{]?/g, why: 'a requirement declared where it is satisfied (§7.21.4). Declare it, and write `satisfy r by p;`' },
  { pattern: /\bverify\b[^;{}]*[;{]?/g, why: 'a verified requirement with a body, or named by a path (§7.24). Write `verify r;`' },
  { pattern: /\bevent\b[^;{}]*;?/g, why: 'an event occurrence given by a path or a redefinition (§7.9.5). No check reads the order of events' },
  { pattern: /\bmessage\b[^;{}]*;?/g, why: 'a message whose payload has a value (§7.16). Write the payload without it' },
  { pattern: /\ballocat(?:e|ion)\b[^;{}]*[;{]?/g, why: 'an allocation with named ends or a list of ends (§7.15). Write `allocate a to b;`' },
  { pattern: /\bnot\s+satisfy\b[^;{}]*[;{]?/g, why: 'a negated satisfaction (§7.21.4). No check decides that a requirement is not satisfied by design' },
  { pattern: /\bsuccession\b[^;{}]*[;{]?/g, why: 'a succession in this form (§7.13.5). Write `first a then b;`, or `succession s : T first a then b;`' },
  { pattern: /\blocale\b\s*/g, why: 'a language tag on a comment without the word `comment` (§8.2.2.4.2). Write `comment locale "…" /* … */`' },
  { pattern: /[;{}]\s*=\s*[^;{}]*;/g, why: 'an enumerated value with no name (§7.8.2). Name it: `enum small = 60.0;`' },
];

/** The notation of {@link WHERE_STOPPED} the parser stopped inside, for each offset it stopped at; one each. */
export function notationsAt(text: string, offsets: readonly number[]): UnreadNotation[] {
  if (offsets.length === 0) return [];
  const src = code(text);
  const out = new Map<number, UnreadNotation>();
  for (const { pattern, why } of WHERE_STOPPED) {
    for (const m of src.matchAll(pattern)) {
      const lead = /^[;{}]\s*/.exec(m[0])?.[0].length ?? 0;
      const from = m.index + lead;
      const to = m.index + m[0].length;
      if (!out.has(from) && offsets.some((o) => o >= from && o <= to)) {
        out.set(from, { offset: from, length: to - from, found: m[0].slice(lead).replace(/\s+/g, ' ').trim().slice(0, 80), why });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.offset - b.offset);
}

/** `text` with its comments, notes and strings blanked, every offset kept. Quoted names stay: they are names. */
function code(text: string): string {
  return text.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\/\/\*[\s\S]*?\*\/|\/\*[\s\S]*?\*\/|\/\/[^\n\r]*/g, (m) =>
    m.startsWith("'") ? m : m.replace(/[^\n\r]/g, ' '),
  );
}

/** Every such notation in `text`, in order. */
export function unreadNotations(text: string): UnreadNotation[] {
  if (!/\ball\b/.test(text)) return [];
  const src = code(text);
  const out: UnreadNotation[] = [];
  for (const { pattern, why } of NOTATIONS) {
    for (const m of src.matchAll(pattern)) out.push({ offset: m.index, length: m[0].length, found: m[0].replace(/\s+/g, ' '), why });
  }
  return out.sort((a, b) => a.offset - b.offset);
}
