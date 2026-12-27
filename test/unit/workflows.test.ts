/**
 * The way work reaches `main`: what starts the gates, what they stand for, what publishes the site, and the two scripts
 * sessions go by. `docs-counts.test.ts` runs the step that holds docs/TEST-SUMMARY.md to CI's own run.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const workflows = readdirSync('.github/workflows').map((name) => ({ name, text: readFileSync(`.github/workflows/${name}`, 'utf8') }));
const workflow = (name: string) => workflows.find((w) => w.name === name)!.text;
/** The lines that are not comments. */
const code = (text: string) => text.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

describe('the workflows', () => {
  it('react to nothing a stranger can write, and hold no secret', () => {
    // The repository is public: anyone can open an issue, comment, or propose a branch of a fork.
    for (const { name, text } of workflows) {
      expect(code(text), name).not.toMatch(/pull_request_target|issue_comment|^ {2}(issues|discussion\w*|repository_dispatch):|self-hosted|secrets[.[]/m);
    }
  });

  it.each([
    ['ci.yml', 'gate'],
    ['verify-examples.yml', 'examples-gate'],
  ])('%s runs on every branch that is pushed, and `%s` stands for all its jobs', (file, gate) => {
    const text = code(workflow(file));
    expect(text).toContain("on:\n  push:\n    branches: ['**', '!claude/review-**']\n  pull_request:\n  workflow_dispatch:\n");
    expect(text).toContain('\npermissions:\n  contents: read\n');
    const jobs = text.slice(text.search(/^jobs:$/m)).split(/^(?= {2}[\w-]+:$)/m).slice(1);
    const names = jobs.map((j) => /^ {2}([\w-]+):/.exec(j)![1]);
    const last = jobs[names.indexOf(gate)];
    expect(last, `${file} has no job ${gate}`).toBeDefined();
    // A job left out of `needs` could be red with the gate green.
    expect(/^ {4}needs: \[(.+)\]$/m.exec(last)?.[1].split(', ').sort()).toEqual(names.filter((n) => n !== gate).sort());
    // It runs whatever became of the others, or a red one would leave it skipped, which GitHub takes for passed.
    expect(last).toContain('\n    if: $' + '{{ always() }}\n');
    expect(last).toContain('\n          RESULTS: $' + "{{ join(needs.*.result, ' ') }}\n");
    const script = last.slice(last.indexOf('        run: |\n') + '        run: |\n'.length).replace(/^ {10}/gm, '');
    const status = (RESULTS: string) => spawnSync('bash', ['-e', '-c', script], { env: { RESULTS } }).status;
    expect(status('success success success')).toBe(0);
    for (const results of ['success failure success', 'cancelled success', 'success skipped', '']) expect(status(results), `with "${results}"`).not.toBe(0);
  });

  it('publish the site when CI has passed on the tip of `main`, and not before', () => {
    const text = code(workflow('deploy-pages.yml'));
    expect(text).toContain('on:\n  workflow_run:\n    workflows: [CI]\n    types: [completed]\n    branches: [main]\n  workflow_dispatch:\n');
    expect(workflow('ci.yml')).toMatch(/^name: CI$/m);
    const condition = /^ {4}if: >-\n([\s\S]*?)^ {4}runs-on/m.exec(text)![1].replace(/\s+/g, ' ');
    for (const part of ["workflow_run.conclusion == 'success' &&", "workflow_run.event == 'push' &&", 'workflow_run.head_sha == github.sha)']) expect(condition).toContain(part);
    expect(text).toContain('cancel-in-progress: false');
  });
});

/**
 * The scripts in a repository of their own, with a `gh` that answers from files: what the query named after it would
 * print. The queries themselves run against GitHub only.
 */
describe('the scripts sessions go by', () => {
  vi.setConfig({ testTimeout: 60_000 });
  let dir: string;
  const at = (p: string) => join(dir, p);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: at('work'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = (files: Record<string, string>, message: string) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(at('work'), name, '..'), { recursive: true });
      writeFileSync(join(at('work'), name), text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const say = (what: 'runs' | 'jobs' | 'artifacts', text: string | undefined) => (text === undefined ? rmSync(at(what), { force: true }) : writeFileSync(at(what), text));
  const script = (name: string, ...args: string[]) => {
    const r = spawnSync('bash', [resolve('scripts', name), ...args], { cwd: at('work'), encoding: 'utf8', env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}` } });
    return { status: r.status, said: r.stdout };
  };
  const run = (name: string, conclusion: string, attempt = 1) => `${name}\t${conclusion === '-' ? 'in_progress' : 'completed'}\t${conclusion}\t${attempt}\t7\thttps://run\n`;
  const green = run('CI', 'success') + run('verify examples', 'success');
  let first: string;
  let next: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'land-'));
    mkdirSync(at('bin'));
    // No file, no answer: `gh` fails, as it does without a network or a login.
    writeFileSync(at('bin/gh'), `#!/bin/bash\ncase "$2" in *artifacts*) f=artifacts;; */jobs*) f=jobs;; *) f=runs;; esac\ncat "${dir}/$f" 2>/dev/null\n`);
    chmodSync(at('bin/gh'), 0o755);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', at('origin')]);
    execFileSync('git', ['clone', '-q', at('origin'), at('work')], { stdio: 'ignore' });
    for (const [k, v] of [['user.name', 'x'], ['user.email', 'x@example.org'], ['commit.gpgsign', 'false']]) git('config', k, v);
    git('checkout', '-q', '-B', 'main');
    first = commit({ 'test/a.test.ts': "it('a', () => {\n  expect(f()).toBe('undecided');\n});\n", 'test/models/m/a.sysml': '// ask: refine\n// right: exit 1, because y = 2\n' }, 'first');
    git('push', '-q', 'origin', 'main');
    git('checkout', '-q', '-b', 'claude/item');
    next = commit({ 'test/a.test.ts': "it('a', () => {\n  expect(f()).toBe('proved');\n});\n", 'src/b.ts': 'export {};\n' }, 'next');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('land.sh lands what both gates passed as it is, and nothing else', () => {
    const refused = (why: RegExp, ...args: string[]) => {
      const r = script('land.sh', ...args);
      expect(r.said).toMatch(why);
      expect(r.status, r.said).toBe(1);
      expect(git('ls-remote', 'origin', 'main'), 'the branch moved').toContain(first);
    };
    say('artifacts', '0\n');
    say('runs', undefined);
    refused(/could not be read/, 'main', '--push');
    say('runs', '');
    refused(/REFUSED: CI has not passed/, 'main', '--push');
    say('runs', run('CI', 'success'));
    refused(/REFUSED: verify examples has not passed/, 'main', '--push');
    for (const conclusion of ['failure', 'cancelled', 'skipped', '-']) {
      say('runs', run('CI', conclusion) + run('verify examples', 'success'));
      refused(/REFUSED: CI has not passed/, 'main', '--push');
    }
    say('runs', green);
    say('artifacts', '1\n');
    refused(/TEST-SUMMARY\.md is out of date/, 'main', '--push');
    say('artifacts', '0\n');

    // Without --push it only says so, with the expected answer that changed.
    const dry = script('land.sh', 'main');
    expect(dry.status, dry.said).toBe(0);
    expect(dry.said).toMatch(/Each needs its reason[^\n]*\n {2}test\/a\.test\.ts\n {4}- {2}expect\(f\(\)\)\.toBe\('undecided'\);\n/);
    expect(dry.said).toContain('may land on main');
    expect(git('ls-remote', 'origin', 'main')).toContain(first);

    // A gate that failed once and then passed lands, and has to be accounted for.
    say('runs', run('CI', 'success', 2) + run('verify examples', 'success'));
    expect(script('land.sh', 'main').said).toContain('It failed once on this commit');

    // Another session was faster: what was tested is no longer what would come out.
    git('push', '-q', 'origin', `${first}:refs/heads/release`);
    git('checkout', '-q', '-b', 'other', first);
    git('push', '-q', 'origin', `${commit({ 'src/c.ts': 'export {};\n' }, 'other')}:refs/heads/release`);
    git('checkout', '-q', 'claude/item');
    say('runs', green);
    refused(/does not hold all of release/, 'release', '--push');

    const landed = script('land.sh', 'main', next, '--push');
    expect(landed.status, landed.said).toBe(0);
    expect(git('ls-remote', 'origin', 'main')).toContain(next);
    // A model taken away is an expected answer gone.
    rmSync(join(at('work'), 'test/models'), { recursive: true });
    commit({}, 'without the model');
    expect(script('land.sh', 'main').said).toContain('// right: exit 1, because y = 2');
  });

  it('where.sh says where the work goes, whether it is red and who touches the same files', () => {
    git('push', '-q', '-f', 'origin', 'claude/item', `${next}:refs/heads/main`);
    const base = commit({ 'src/b.ts': 'export const b = 1;\n' }, 'on the release');
    git('push', '-q', '-f', 'origin', `${base}:refs/heads/release`);
    git('checkout', '-q', '-b', 'claude/else', next);
    commit({ 'src/b.ts': 'export const b = 2;\n' }, 'Claim: something else');
    git('push', '-q', 'origin', 'claude/else');
    git('checkout', '-q', '-b', 'claude/mine', next);
    commit({ 'src/b.ts': 'export const b = 3;\n' }, 'mine');
    const line = (name: string, sha: string, conclusion: string) => `${name}\t${sha.slice(0, 7)}\tcompleted\t${conclusion}\t7\n`;
    say('runs', line('CI', base, 'failure') + line('verify examples', next, 'success'));
    say('jobs', '    RED: unit/integration (2 of 5)\n');
    const { said, status } = script('where.sh');
    expect(status).toBe(0);
    expect(said).toContain(`Work goes towards release, at ${base.slice(0, 7)}`);
    expect(said).toContain(`CI: failure on ${base.slice(0, 7)}\n    RED: unit/integration (2 of 5)`);
    expect(said).toContain(`verify examples: success on ${next.slice(0, 7)}, which is NOT its newest commit`);
    expect(said).toMatch(/claude\/else, [^\n]*: Claim: something else\n {4}also changes: src\/b\.ts/);
    expect(said).not.toContain('claude/mine,');

    // What cannot be read is never passed over.
    say('runs', undefined);
    expect(script('where.sh').said).toContain('UNKNOWN: CI could not be read. Do not take the branch for green.');
    say('runs', '');
    expect(script('where.sh').said).toContain('CI: UNKNOWN, it never ran there.');
    cpSync(at('origin'), at('gone'), { recursive: true });
    rmSync(at('origin'), { recursive: true });
    expect(script('where.sh').said).toContain('UNKNOWN: git fetch failed, so nothing below is current.');
  });
});
