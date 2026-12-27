/**
 * One count of known wrong answers: `npm run metrics`, the open-items dashboard and the table of the independent tests.
 *
 * The dashboard classes the items of TODO.md in `scripts/todo-dashboard/severity.py`, and the metrics run that file. Here the
 * dashboard's own steps are run over a small history, before and after a change of the list, and must say what it says.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { KNOWN_FAULTS } from '../support/compared/known-faults';

const ROOT = process.cwd();
const FOLDER = 'scripts/todo-dashboard';
type Counts = Record<'FALSE' | 'WEAKER' | 'POLISH' | 'HELD', number>;
type Severities = Counts & { items: Record<keyof Counts, string[]> };

function run(cwd: string, command: string, ...args: string[]): string {
  const got = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, MAIN: 'main', PYTHONDONTWRITEBYTECODE: '1' } });
  if (got.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${got.error?.message ?? got.stderr}`);
  return got.stdout;
}
const severities = (root: string): Severities => JSON.parse(run(root, 'python3', join(FOLDER, 'severity.py'), 'TODO.md')) as Severities;

describe('known wrong answers', () => {
  it('npm run metrics gives the number severity.py gives for TODO.md, and coverage as the coverage page has it', () => {
    const { FALSE, items } = severities(ROOT);
    const figures = JSON.parse(run(ROOT, resolve(ROOT, 'node_modules/.bin/tsx'), 'scripts/metrics.ts', '--only', '4,7', '--json')) as {
      known: { items: number; titles: string[] }; coverage: { rows: number; states: Record<string, number> };
    };
    expect(figures.known).toEqual({ items: FALSE, titles: items.FALSE });
    const page = JSON.parse(readFileSync(resolve(ROOT, FOLDER, 'coverage-universe.json'), 'utf8')) as { metrics: { rows: number; unmeasured: number } };
    expect(figures.coverage.rows).toBe(page.metrics.rows);
    expect(figures.coverage.states.unmeasured ?? 0).toBe(page.metrics.unmeasured);
    expect(Object.values(figures.coverage.states).reduce((a, b) => a + b, 0)).toBe(page.metrics.rows);
  }, 60_000);

  it('every fault the independent tests let pass is under an open item of TODO.md that counts as a wrong answer', () => {
    const open = severities(ROOT).items.FALSE;
    expect([...new Set(KNOWN_FAULTS.map((k) => k.todo))].filter((t) => !open.includes(t))).toEqual([]);
  });
});

describe('the dashboard', () => {
  const root = mkdtempSync(join(tmpdir(), 'sysprose-dashboard-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const list = (text: string): void => {
    writeFileSync(join(root, 'TODO.md'), text);
    run(root, 'git', 'add', 'TODO.md');
    run(root, 'git', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'list');
  };
  /** The last point of the timeline and the open items, as the page shows them after a refresh. */
  const page = (): { open: Counts; timeline: Counts } => {
    for (const step of ['entries.py', 'series2.py', 'datasets.py']) run(join(root, FOLDER), 'python3', step);
    const read = <T>(name: string): T => JSON.parse(readFileSync(join(root, FOLDER, name), 'utf8')) as T;
    const open: Counts = { FALSE: 0, WEAKER: 0, POLISH: 0, HELD: 0 };
    for (const x of read<{ severity: keyof Counts }[]>('ds_open.json')) open[x.severity]++;
    const last = read<Record<string, number>[]>('ds_timeline.json').at(-1)!;
    return { open, timeline: { FALSE: last.open_false!, WEAKER: last.open_weaker!, POLISH: last.open_polish!, HELD: last.open_held! } };
  };
  const counts = ({ FALSE, WEAKER, POLISH, HELD }: Severities): Counts => ({ FALSE, WEAKER, POLISH, HELD });

  it('counts what severity.py counts, for a list it has read and for one changed since', () => {
    mkdirSync(join(root, FOLDER), { recursive: true });
    for (const f of ['severity.py', 'entries.py', 'series2.py', 'datasets.py']) cpSync(resolve(ROOT, FOLDER, f), join(root, FOLDER, f));
    // the first item is one a pass classed POLISH and a person then FALSE; the second a pass called FALSE, whatever its words
    writeFileSync(join(root, FOLDER, 'classified.json'), JSON.stringify({ final: [{ id: 1, cls_first: 'POLISH', cls_last: 'POLISH' }, { id: 2, cls_first: 'FALSE', cls_last: 'FALSE' }] }));
    writeFileSync(join(root, FOLDER, 'label_overrides.json'), JSON.stringify({ 1: { cls_last: 'FALSE' } }));
    writeFileSync(join(root, FOLDER, 'corrections_extra.json'), JSON.stringify({ pairs: [] }));
    run(root, 'git', 'init', '-q', '-b', 'main');

    list('# List\n\n## Things\n\n- [ ] **The first of the items here** is this.\n- [ ] **A second one, about bounds of a sum** and more.\n- [ ] **The legend is too small** on a phone.\n');
    const first = page();
    expect(first.open).toEqual({ FALSE: 2, WEAKER: 0, POLISH: 1, HELD: 0 });
    expect(first.timeline).toEqual(first.open);
    expect(counts(severities(root))).toEqual(first.open);

    // one title written anew, one item closed, and new ones: by their section, by a word, and by neither
    list('# List\n\n## Things\n\n- [x] **The first of the items here** is this.\n- [ ] **A second one, about the bounds of sums** and more.\n- [ ] **The legend is too small** on a phone.\n- [ ] **A state with no exit** makes the walk crash.\n'
      + '\n## Wrong answers an independent reading found (one day)\n\n- [x] **Closed**: long ago.\n- [ ] **Actions**: a step is taken twice,\n      and another left out.\n- [ ] **Links**: an end is not read.\n\n## Speed\n\n- [ ] **Chains** are slow.\n');
    const before = counts(severities(root));
    expect(before).toEqual({ FALSE: 4, WEAKER: 0, POLISH: 2, HELD: 0 });
    const second = page();
    expect(second.open).toEqual(before);
    expect(second.timeline).toEqual(before);
    expect(counts(severities(root))).toEqual(before);
  }, 60_000);
});
