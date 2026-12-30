/**
 * Words that are keywords here and may be names in the standard (`attribute class;`).
 *
 * KerML reserves them, or this grammar uses them for a notation of its own; SysML v2 (8.2.2.1.2) does not, so a model may well have a
 * part called `class`. The grammar reads each as the start of something else, and says of that whatever it says. In quotes each is a
 * name like any other, so that is what the author is told.
 */
const WORDS: ReadonlySet<string> = new Set(
  ('assoc bool chains class composite conjugates const datatype derive differences disjoint expr featured initial intersects inv inverse namespace new portion ' +
    'readonly redefinition refine struct subclassifier subset subtype trace typed typing unions var').split(' '),
);
/** `initial` is a name where it is declared. */
const NOT_IN_A_DECLARATION = 'initial';

const DECLARING: ReadonlySet<string> = new Set(
  ('def part item attribute port action state requirement constraint calc concern occurrence connection interface allocation view viewpoint rendering verification ' +
    'analysis case enum flow message metadata ref feature classifier type package objective subject actor stakeholder perform exhibit include snapshot timeslice ' +
    'individual variant event return in out inout').split(' '),
);
/** `in bool redefines onOccurrence;` (KerML) has no name of its own. */
const KINDS: ReadonlySet<string> = new Set(['assoc', 'bool', 'class', 'datatype', 'expr', 'inv', 'namespace', 'struct']);
const OF_ANY_KIND: ReadonlySet<string> = new Set(['in', 'out', 'inout', 'ref', 'return', 'variant', 'individual']);
const AFTER_A_NAME = /^(?:;|\{|\}|:|=|\[|\(|default|specializes|subsets|redefines|references|defined)/;
const BEFORE_A_REFERENCE = /^(?::|=|\*|\/|\+|-|<|>|\(|,|and|or|not|implies|xor|to|from|by|connect|bind|satisfy|specializes|subsets|redefines|if)/;
const AFTER_A_REFERENCE = /^(?:;|\{|\}|\)|,|\.|::|=|!|\*|\/|\+|-|<|>|\[|and|or|implies|xor|to|by|then|do)/;
const COMPARED = /^(?:=|!|\*|\/|\+|-|<|>|\.|::)/;

const TOKEN = /\/\/\*[^]*?\*\/|\/\/[^\n]*|\/\*[^]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\w+|::?>>?|::|[=!:<>]=+|\S/g;

/** A keyword that stands in `text` where a name is to be, with where it stands. */
export interface KeywordAsName {
  word: string;
  offset: number;
}

export function keywordsAsNames(text: string): KeywordAsName[] {
  const tokens = [...text.matchAll(TOKEN)].filter((t) => !/^\/[/*]/.test(t[0]));
  const whole = (pattern: RegExp, token: string): boolean => (/^\w/.test(token) ? pattern.exec(token)?.[0] === token : pattern.test(token));
  return tokens.flatMap((t, i) => {
    const word = t[0];
    if (!WORDS.has(word)) return [];
    const before = tokens[i - 1]?.[0] ?? '';
    const next = tokens[i + 1]?.[0] ?? '';
    const isDeclared = DECLARING.has(before) && !(KINDS.has(word) && OF_ANY_KIND.has(before)) && whole(AFTER_A_NAME, next) && word !== NOT_IN_A_DECLARATION;
    const isStep = before === '.' || before === '::';
    const isRead = (whole(BEFORE_A_REFERENCE, before) && whole(AFTER_A_REFERENCE, next)) || (/^[{;]$/.test(before) && whole(COMPARED, next) && next !== '='); // `class = 1;` gives a feature of that name a value
    // `metadata def <derive>`: a short name may be one. `initial.x` starts at one.
    if (!isDeclared && !isStep && (!isRead || (before === '<' && next === '>') || word === NOT_IN_A_DECLARATION)) return [];
    return [{ word, offset: t.index }];
  });
}
