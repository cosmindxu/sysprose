/**
 * Asks the tool what model files ask, and says where its answer is not the right one.
 *
 *   npx tsx scripts/ask-models.ts <file or folder>...
 *
 * The tool asked is the one of the checkout this is STARTED in, whichever checkout this file is in, so that the same
 * models can be put to two versions. A model file says on its first lines what is asked and what its text gives:
 *
 *   // ask: refine --via satisfy
 *   // right: exit 1, because the parts promise x < 9 and the whole promises x < 5
 *   // today: exit 0 (TODO: A promise read twice)
 *
 * The exit code is the answer, as `docs/CLI-REFERENCE.md` gives it for each command: for those that decide something, 0
 * and 1 are definite and 2 is "not decided". Words in "quotes" must stand in what the command prints, which is how a
 * command that only reports (`reach`, `trace`) is held to an answer. `right` is worked out from the text, with its
 * reason, before the tool is asked. `today` stands only where the tool says something else: a definite answer that is
 * not the right one is a fault, so its line names an open item of `TODO.md`. A file may ask several things, each `ask`
 * with its own lines under it.
 *
 * The models worth keeping are in `test/models`, one folder per subject, and
 * `test/integration/asked-models.integration.test.ts` holds the tool to them. The skill `probe` writes new ones.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainModule } from './lib/is-main';

export interface Answer {
  exit: number;
  says: string[];
}
export interface Question {
  /** The command and its flags, without the file; a flag's value that has spaces stands in "quotes". */
  argv: string[];
  right: Answer;
  today?: Answer & { item?: string };
}
/** What the tool said: its exit code, its report, and everything it printed, the notes on the model included. */
export interface Told {
  exit: number;
  report: string;
  text: string;
}

const EXIT = /^exit ([0-2])((?:,? "[^"]+")*)/;
const answer = (text: string): Answer | undefined => {
  const m = EXIT.exec(text);
  return m === null ? undefined : { exit: Number(m[1]), says: [...m[2].matchAll(/"([^"]+)"/g)].map((q) => q[1]) };
};

/** What a model file asks. Throws on a file that asks nothing, or whose answer is not one this can compare. */
export function questionsOf(text: string): Question[] {
  const out: Question[] = [];
  for (const line of text.split('\n')) {
    const m = /^\/\/ (ask|right|today): (.*)$/.exec(line.trimEnd());
    if (m === null) continue;
    const [, key, said] = m;
    const last = out[out.length - 1];
    if (key === 'ask') {
      out.push({ argv: [...said.matchAll(/"([^"]*)"|\S+/g)].map((w) => w[1] ?? w[0]), right: { exit: -1, says: [] } });
      continue;
    }
    const a = answer(said);
    if (last === undefined) throw new Error(`"${line}" stands before any "// ask:"`);
    if (a === undefined) throw new Error(`"${line}" does not begin with exit 0, exit 1 or exit 2`);
    if (key === 'today') last.today = { ...a, item: /\(TODO: (.+)\)$/.exec(said)?.[1] };
    else if (!/, because \S/.test(said)) throw new Error(`"${line}" gives no reason: write ", because …"`);
    else last.right = a;
  }
  if (out.length === 0) throw new Error('it asks nothing: write "// ask: <command>"');
  const open = out.find((q) => q.right.exit < 0);
  if (open !== undefined) throw new Error(`"// ask: ${open.argv.join(' ')}" has no "// right:"`);
  return out;
}

/** Whether what the tool said is this answer. */
export const isAnswer = (told: Told, a: Answer): boolean => told.exit === a.exit && a.says.every((s) => told.text.includes(s));
export const inWords = (a: Answer): string => `exit ${a.exit}${a.says.map((s) => ` "${s}"`).join('')}`;

/**
 * What an answer is worth: `right`; `today`, as the file says it is while it is not right; `WRONG`, definite and not the
 * right one; `undecided`, where the text gives an answer; or `differs`, the right exit code without the words asked for.
 */
export function judge(told: Told, q: Question): 'right' | 'today' | 'WRONG' | 'undecided' | 'differs' {
  if (isAnswer(told, q.right)) return 'right';
  if (q.today !== undefined && isAnswer(told, q.today)) return 'today';
  return told.exit === q.right.exit ? 'differs' : told.exit === 2 ? 'undecided' : 'WRONG';
}

/** Runs one command of the tool in this process, and returns its exit code and what it printed on both streams. */
export async function tell(main: (argv: string[]) => Promise<number>, argv: string[], file: string): Promise<Told> {
  const [report, notes]: string[][] = [[], []];
  const [out, err] = [process.stdout.write, process.stderr.write];
  const into = (kept: string[]) =>
    ((chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      kept.push(String(chunk));
      (rest.find((r) => typeof r === 'function') as (() => void) | undefined)?.();
      return true;
    }) as typeof process.stdout.write;
  process.stdout.write = into(report);
  process.stderr.write = into(notes);
  try {
    const exit = await main([argv[0], file, ...argv.slice(1)]);
    return { exit, report: report.join(''), text: [...report, ...notes].join('') };
  } finally {
    process.stdout.write = out;
    process.stderr.write = err;
  }
}

/** Why a file cannot be asked about: it does not load cleanly, which most commands answer with the exit code of "not decided". */
export async function notClean(main: (argv: string[]) => Promise<number>, file: string): Promise<string | undefined> {
  const loaded = await tell(main, ['stats'], file);
  return loaded.exit === 0 ? undefined : `it does not load cleanly: ${loaded.text.trim()}`;
}

/** The model files of a file or folder, folders in folders included. */
export function modelFiles(at: string): string[] {
  if (!statSync(at).isDirectory()) return [at];
  return readdirSync(at)
    .sort()
    .flatMap((name) => modelFiles(path.join(at, name)))
    .filter((f) => f.endsWith('.sysml'));
}

async function run(): Promise<void> {
  const files = process.argv.slice(2).flatMap(modelFiles);
  const { main } = (await import(pathToFileURL(path.resolve('scripts/sysprose.ts')).href)) as { main: (argv: string[]) => Promise<number> };
  const count = { right: 0, today: 0, WRONG: 0, undecided: 0, differs: 0, unread: 0 };
  for (const file of files) {
    try {
      const unclean = await notClean(main, file);
      if (unclean !== undefined) throw new Error(unclean);
      for (const q of questionsOf(readFileSync(file, 'utf8'))) {
        const told = await tell(main, q.argv, file);
        const how = judge(told, q);
        count[how]++;
        console.log(`${how.padEnd(9)} ${file}: ${q.argv.join(' ')}: exit ${told.exit}${how === 'right' ? '' : `, right is ${inWords(q.right)}`}`);
        if (how !== 'right' && how !== 'today') console.log(told.report.trimEnd().split('\n').slice(0, 12).join('\n').replace(/^/gm, '          | '));
      }
    } catch (e) {
      count.unread++;
      console.log(`unread    ${file}: ${(e as Error).message}`);
    }
  }
  console.log(Object.entries(count).map(([how, n]) => `${n} ${how}`).join(', '));
  process.exitCode = files.length === 0 || count.WRONG + count.differs + count.unread > 0 ? 1 : 0;
}

if (isMainModule(import.meta.url)) await run();
