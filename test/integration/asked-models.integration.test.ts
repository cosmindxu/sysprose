/**
 * The models under `test/models`: what each asks is answered as its text gives, or as its `today` line says while it is
 * not. `scripts/ask-models.ts` has the form of those lines.
 *
 * One test per folder, so a model that is added changes no count. A model that is taken away changes none either, so
 * `scripts/land.sh` lists it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inWords, judge, modelFiles, notClean, questionsOf, tell, type Question, type Told } from '../../scripts/ask-models';
import { main } from '../../scripts/sysprose';

const folders = readdirSync('test/models', { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const openItems = [...readFileSync('TODO.md', 'utf8').matchAll(/^- \[ \] \*\*(.+?)\*\*/gm)].map((m) => m[1]);

/** What is wrong with an answer, or with the line that excuses it. */
function fault(q: Question, told: Told, open: readonly string[]): string | undefined {
  const how = judge(told, q);
  if (q.today !== undefined) {
    if (how === 'right') return 'it is answered rightly now: take the "today" line away';
    if (q.today.exit !== 2 && !open.includes(q.today.item ?? '')) return `"today" is a wrong answer, so it ends in (TODO: <title of an open item>), and "${q.today.item ?? ''}" is none`;
  }
  return how === 'right' || how === 'today' ? undefined : `${how}: exit ${told.exit}, right is ${inWords(q.right)}\n${told.report.slice(0, 1500)}`;
}

describe('what the models under test/models ask is answered as their text gives', () => {
  it.each(folders)('%s', async (folder) => {
    const faults: string[] = [];
    const files = modelFiles(`test/models/${folder}`);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const say = (what: string | undefined, of = '') => what !== undefined && faults.push(`${file}${of}: ${what}`);
      say(await notClean(main, file));
      try {
        for (const q of questionsOf(readFileSync(file, 'utf8'))) say(fault(q, await tell(main, q.argv, file), openItems), `: ${q.argv.join(' ')}`);
      } catch (e) {
        say((e as Error).message);
      }
    }
    expect(faults).toEqual([]);
  }, 600_000);
});

describe('the lines that say what is asked', () => {
  const told = (exit: number, report = ''): Told => ({ exit, report, text: report });
  const one = (lines: string) => questionsOf(lines)[0];
  it('are read with their quotes, several in a file', () => {
    const [a, b] = questionsOf('// ask: reach\n// right: exit 0 "unreachable: B", because nothing leads there\n// today: exit 0 "unreachable: A" (TODO: Some item)\n// ask: refine --via "a b"\n// right: exit 1, because y = 2\npackage P;');
    expect(a).toEqual({ argv: ['reach'], right: { exit: 0, says: ['unreachable: B'] }, today: { exit: 0, says: ['unreachable: A'], item: 'Some item' } });
    expect(b).toEqual({ argv: ['refine', '--via', 'a b'], right: { exit: 1, says: [] } });
  });
  it.each([
    ['package P;', /asks nothing/],
    ['// ask: refine', /has no "\/\/ right:"/],
    ['// right: exit 1, because y = 2', /before any "\/\/ ask:"/],
    ['// ask: refine\n// right: exit 1', /gives no reason/],
    ['// ask: refine\n// right: refined, because it adds up', /does not begin with exit/],
  ])('and a file that leaves something out is refused: %s', (text, why) => {
    expect(() => questionsOf(text)).toThrow(why);
  });
  it('and an answer is held to them', () => {
    const q = one('// ask: refine\n// right: exit 1, because y = 2');
    expect([0, 1, 2].map((exit) => judge(told(exit), q))).toEqual(['WRONG', 'right', 'undecided']);
    const none = one('// ask: refine\n// right: exit 2 "vacuous", because the promises contradict');
    expect([told(0, 'vacuous'), told(1), told(2, 'vacuous'), told(2)].map((t) => judge(t, none))).toEqual(['WRONG', 'WRONG', 'right', 'differs']);
    // What the tool says today is held as well, so neither a loss nor a mended fault goes unseen.
    const open = one('// ask: refine\n// right: exit 1, because y = 2\n// today: exit 2');
    expect([fault(open, told(2), []), fault(open, told(0), [])?.slice(0, 5), fault(open, told(1), [])]).toEqual([undefined, 'WRONG', expect.stringContaining('take the "today" line away')]);
    const wrong = one('// ask: refine\n// right: exit 1, because y = 2\n// today: exit 0 (TODO: Some item)');
    expect([fault(wrong, told(0), ['Some item']), fault(wrong, told(0), [])]).toEqual([undefined, expect.stringContaining('"Some item" is none')]);
  });
});
