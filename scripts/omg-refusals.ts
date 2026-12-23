/**
 * Every refusal of the parser in the OMG's example models, not the first of each: is it named with a reason?
 *
 * usage: npx tsx scripts/omg-refusals.ts < list-of-files
 *
 * A model that fails shows its first error, and whatever stands behind it stays unseen. Here each statement the parser
 * stopped in is blanked and the model loaded again, until nothing stops it. A refusal is accounted for when it is a
 * `mapper/notation-not-read` that covers the place, or `parse/dangling-then`, whose message states its own reason. The
 * rest are printed: they say only which token the parser did not expect.
 */
import { readFileSync } from 'node:fs';
import { loadModelText } from '../src/text/load';

const LIMIT = 60;

/** `text` with its comments, strings and quoted names blanked, every offset kept. */
const mask = (text: string): string =>
  text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/\*[\s\S]*?\*\/|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, 'x'));

/** The statement around `at`: from the `;`, `{` or `}` before it to its own `;` or closing brace. */
function statementAt(text: string, at: number): [number, number] {
  const s = mask(text);
  let from = at;
  while (from > 0 && !/[;{}]/.test(s[from - 1]!)) from--;
  let to = at;
  for (let depth = 0; to < s.length; to++) {
    if (s[to] === '{') depth++;
    else if (s[to] === '}' && depth === 0) break;
    else if (s[to] === '}' && --depth === 0) return [from, to + 1];
    else if (s[to] === ';' && depth === 0) return [from, to + 1];
  }
  return [from, Math.max(to, from + 1)];
}

const files = readFileSync(0, 'utf8').trim().split('\n');
let refusals = 0;
let unread = 0;
const bare: string[] = [];
for (const file of files) {
  let text = readFileSync(file, 'utf8');
  let round = 0;
  for (; round < LIMIT; round++) {
    const ds = (await loadModelText(text, { library: 'none' })).report.diagnostics;
    const start = (d: (typeof ds)[number]): number => d.range?.start.offset ?? -1;
    const first = ds
      .filter((d) => d.severity === 'error' && /^(parse|lexer)\//.test(d.code ?? '') && start(d) >= 0)
      .sort((a, b) => start(a) - start(b))[0];
    if (first === undefined) break;
    refusals++;
    const at = start(first);
    const named = ds.some((d) => d.code === 'mapper/notation-not-read' && start(d) <= at && (d.range?.end.offset ?? 0) >= at - 1);
    const [from, to] = statementAt(text, at);
    if (!named && first.code !== 'parse/dangling-then') bare.push(`${file.split('/').pop()}: ${text.slice(from, to).replace(/\s+/g, ' ').trim().slice(0, 140)}`);
    const next = text.slice(0, from) + text.slice(from, to).replace(/[^\n]/g, ' ') + text.slice(to);
    text = next === text ? `${text.slice(0, at)} ${text.slice(at + 1)}` : next;
  }
  if (round === LIMIT) unread++;
}
console.log({ files: files.length, refusals, withoutReason: bare.length, notPeeledToTheEnd: unread });
for (const b of bare) console.log(b);
