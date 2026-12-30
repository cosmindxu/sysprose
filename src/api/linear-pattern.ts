/**
 * Does a pattern of a query match a text, in a time that grows with the length of the pattern times that of the text and never
 * faster. The browser's own `RegExp` tries one way after another, and a pattern as short as `(a|a)*b` doubles its ways with
 * each letter; a guard that looks for such shapes finds some of them. Here every way is followed at once (Thompson's
 * construction), so there is no shape to look for. What needs a memory of the way taken (a back-reference, a look ahead or
 * behind) is refused with a reason.
 */

/** A pattern, or a whole query, that is not worked out, with the reason. */
export class QueryRefused extends Error {}

type State =
  | { kind: 'char'; test: (code: number) => boolean; next: number }
  | { kind: 'split'; next: number[] }
  | { kind: 'at'; where: '^' | '$' | 'b' | 'B'; next: number }
  | { kind: 'end' };

/** The states a pattern may take: `(a{1000}){1000}` writes a million in 15 letters. */
const MAX_STATES = 5_000;

export interface LinearPattern {
  /** Is there a match in `text`? `spend` is told of all the work and may throw. */
  test(text: string, spend: (steps: number) => void): boolean;
}

/** A test of one letter, asked of the browser once for each letter: what `\w`, `.` and `[^a-z]` hold is its to say. */
function letterTest(source: string): (code: number) => boolean {
  const re = new RegExp(`^(?:${source})$`);
  const known = new Map<number, boolean>();
  return (code) => {
    let hit = known.get(code);
    if (hit === undefined) known.set(code, (hit = re.test(String.fromCharCode(code))));
    return hit;
  };
}

const isWord = letterTest('\\w');

/** What a letter of a pattern counts: the browser is asked for it, more than once. */
const LETTER = 100;

/**
 * Read `pattern`. Throws a {@link QueryRefused} for one that is no pattern, or that this reader does not follow. `spend` is told of the
 * work of that too. A part is written again for each time it is repeated, so what writes nothing is repeated once: twice is no more.
 */
export function linearPattern(pattern: string, spend: (steps: number) => void = () => {}): LinearPattern {
  spend(pattern.length * LETTER);
  try {
    new RegExp(pattern);
  } catch {
    throw new QueryRefused(`the pattern ${JSON.stringify(pattern)} is not a regular expression`);
  }
  const states: State[] = [];
  const add = (s: State): number => {
    if (states.length >= MAX_STATES) throw new QueryRefused('the pattern is too large');
    return states.push(s) - 1;
  };
  let at = 0;
  let unsaid = 0;
  const count = (steps: number): void => {
    unsaid += steps;
    if (unsaid < 1000) return;
    spend(unsaid);
    unsaid = 0;
  };

  // Each part is a function that writes its states before `next` and says where it begins: at `next` itself where it writes none.
  type Part = (next: number) => number;
  // Ways that go on at one place are one way.
  const split = (ways: number[], next: number): number => {
    const all = [...new Set(ways)];
    return all.length === 1 && all[0] === next ? next : add({ kind: 'split', next: all });
  };
  const alternatives = (): Part => {
    const ways = [sequence()];
    while (pattern[at] === '|') {
      at++;
      ways.push(sequence());
    }
    return ways.length === 1 ? ways[0]! : (next) => (count(ways.length), split(ways.map((w) => w(next)), next));
  };
  const sequence = (): Part => {
    const parts: Part[] = [];
    while (at < pattern.length && pattern[at] !== '|' && pattern[at] !== ')') parts.push(repeated(one()));
    return (next) => (count(parts.length + 1), parts.reduceRight((n, p) => p(n), next));
  };
  const repeated = (part: Part): Part => {
    const m = /^(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/.exec(pattern.slice(at, at + 40));
    if (m === null) return part;
    at += m[0].length;
    const min = m[1] !== undefined ? (m[1] === '+' ? 1 : 0) : Number(m[2]);
    const max = m[1] !== undefined ? (m[1] === '?' ? 1 : Infinity) : m[3] === undefined ? min : m[4] === '' ? Infinity : Number(m[4]);
    if (min > MAX_STATES || (max !== Infinity && max > MAX_STATES)) throw new QueryRefused('the pattern is too large');
    return (next) => {
      let n = next;
      if (max === Infinity) {
        const loop = add({ kind: 'split', next: [next] });
        (states[loop] as { next: number[] }).next.push(part(loop));
        n = loop;
      } else for (let i = min; i < max; i++) {
        const once = part(n);
        if (once === n) break;
        n = add({ kind: 'split', next: [next, once] });
      }
      for (let i = 0; i < min; i++) {
        const once = part(n);
        if (once === n) break;
        n = once;
      }
      return n;
    };
  };
  const letter = (source: string): Part => {
    const test = letterTest(source);
    return (next) => add({ kind: 'char', test, next });
  };
  const one = (): Part => {
    const c = pattern[at]!;
    if (c === '(') {
      const open = /^\((?:\?:|\?<(?![=!])[^>]*>|(?!\?))/.exec(pattern.slice(at));
      if (open === null) throw new QueryRefused('the pattern looks ahead or behind, or sets a mode, which is not followed here');
      at += open[0].length;
      const inner = alternatives();
      at++; // its `)`: the pattern was read as a whole above
      return inner;
    }
    if (c === '[') {
      const from = at++;
      while (pattern[at] !== ']') at += pattern[at] === '\\' ? 2 : 1;
      return letter(pattern.slice(from, ++at));
    }
    if (c === '^' || c === '$') {
      at++;
      return (next) => add({ kind: 'at', where: c, next });
    }
    if (c === '\\') {
      const d = pattern[at + 1]!;
      if (d === 'b' || d === 'B') {
        at += 2;
        return (next) => add({ kind: 'at', where: d, next });
      }
      if (/[1-9k]/.test(d) || /^\\0\d/.test(pattern.slice(at))) throw new QueryRefused('the pattern refers back to a group, which is not followed here');
      const escape = /^\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|c[a-zA-Z]|[^])/.exec(pattern.slice(at))![0];
      if (escape === '\\c') throw new QueryRefused('the pattern has a `\\c` with no letter');
      at += escape.length;
      return letter(escape);
    }
    at++;
    return letter(/[{}\]]/.test(c) ? `\\${c}` : c);
  };

  const whole = alternatives();
  const start = whole(add({ kind: 'end' }));
  spend(unsaid);

  return {
    test(text, spend) {
      const seen = new Int32Array(states.length).fill(-1);
      let now: number[] = [];
      let work = states.length;
      // The states reached at `pos` without a letter; true where the end is among them.
      const reach = (from: number, pos: number, into: number[]): boolean => {
        const stack = [from];
        while (stack.length > 0) {
          const i = stack.pop()!;
          work++;
          if (seen[i] === pos) continue;
          seen[i] = pos;
          const s = states[i]!;
          if (s.kind === 'end') return true;
          if (s.kind === 'char') into.push(i);
          else if (s.kind === 'split') stack.push(...s.next);
          else {
            const edge = (pos > 0 && isWord(text.charCodeAt(pos - 1))) !== (pos < text.length && isWord(text.charCodeAt(pos)));
            if (s.where === '^' ? pos === 0 : s.where === '$' ? pos === text.length : s.where === 'b' ? edge : !edge) stack.push(s.next);
          }
        }
        return false;
      };
      const found = (): boolean => {
        for (let pos = 0; pos <= text.length; pos++) {
          // A match may begin anywhere, so the start is among the states at each letter.
          if (reach(start, pos, now)) return true;
          if (pos === text.length) return false;
          const code = text.charCodeAt(pos);
          const then: number[] = [];
          for (const i of now) {
            work++;
            const s = states[i] as { test: (code: number) => boolean; next: number };
            if (s.test(code) && reach(s.next, pos + 1, then)) return true;
          }
          now = then;
          if (work > 1000) {
            spend(work);
            work = 0;
          }
        }
        return false;
      };
      const hit = found();
      spend(work);
      return hit;
    },
  };
}
