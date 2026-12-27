/**
 * Auto-generate `docs/TEST-SUMMARY.md` from a real `vitest run`.
 *
 * `docs/TEST-REPORT.md` is the hand-authored, narrative feature-coverage report
 * (traceability matrix, verdicts). This script does NOT regenerate that — it
 * produces the *machine-checkable* companion: exact per-file pass/fail/skip
 * counts from an actual run, so the narrative numbers can be reconciled against
 * ground truth (previously `npm run report` pointed at a script that did not
 * exist, so the counts silently drifted).
 *
 * Run:  npm run report                       — spawns a full `vitest run`
 *       npm run report -- --from <json>       — reads the JSON of a run that already happened;
 *                                               given once per shard, of a run split into shards (CI)
 */

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { isMainModule } from './lib/is-main';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs', 'TEST-SUMMARY.md');

export interface VitestJson {
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numPendingTests: number;
  numTotalTestSuites: number;
  testResults: Array<{
    name: string;
    assertionResults: Array<{ status: string; fullName?: string }>;
  }>;
}

function run(): VitestJson {
  const raw = execFileSync(
    'npx',
    ['vitest', 'run', '--reporter=json'],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  // The JSON object is the last well-formed `{...}` block on stdout.
  const start = raw.indexOf('{');
  return JSON.parse(raw.slice(start)) as VitestJson;
}

/**
 * The JSON of a run that already happened, when the gate ran it.
 *
 * `--from <file>` reads the `--reporter=json --outputFile=<file>` output of a
 * `vitest run` instead of spawning a second one. The gate runs the suite ONCE
 * — two full runs in one process-loaded machine flake the interop and
 * resolution suites on their time budgets, and `execFileSync` above throws on
 * any red test and prints nothing a person can read — so the closing commit
 * points this script at the gate's own JSON, and the summary is the summary of
 * the run the other documents quote.
 */
function fromFile(file: string): VitestJson {
  const raw = readFileSync(path.resolve(file), 'utf8');
  const start = raw.indexOf('{');
  if (start < 0) throw new Error(`${file} holds no JSON object`);
  return JSON.parse(raw.slice(start)) as VitestJson;
}

/**
 * The run that several shards of it make up (`vitest run --shard=i/n`, one JSON each). A shard is part of a run, so a
 * test file two of them ran means they are not shards of one run: refused, since its tests would count twice. A shard
 * left out shows as files of the tree that did not run ({@link notOfTheTree}).
 */
export function mergeShards(shards: readonly VitestJson[]): VitestJson {
  const testResults = shards.flatMap((s) => s.testResults);
  const names = testResults.map((f) => f.name);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined) throw new Error(`not written: ${twice} is in two of the runs given, so they are not shards of one run`);
  const sum = (k: Exclude<keyof VitestJson, 'testResults'>) => shards.reduce((n, s) => n + s[k], 0);
  return {
    numTotalTests: sum('numTotalTests'),
    numPassedTests: sum('numPassedTests'),
    numFailedTests: sum('numFailedTests'),
    numPendingTests: sum('numPendingTests'),
    numTotalTestSuites: sum('numTotalTestSuites'),
    testResults,
  };
}

/** The test files of this tree, as `vitest.config.ts` collects them (`*.soak.ts` runs only when asked for). */
export function testFiles(dirs: readonly string[] = ['test', 'src']): string[] {
  return dirs.flatMap((dir) =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) return p === 'test/e2e' || e.name === 'node_modules' ? [] : testFiles([p]);
      return /\.(test|spec)\.tsx?$/.test(e.name) ? [p] : [];
    }),
  );
}

/**
 * Why a run is not a run of the tree that has these test files, or undefined when it is one. A file that no shard ran
 * would otherwise leave the summary without a sound: CI compares the summary with its own run, and both would lack it.
 */
export function notOfTheTree(r: VitestJson, files: readonly string[]): string | undefined {
  const ran = r.testResults.map((f) => path.relative(root, f.name));
  const left = files.filter((f) => !ran.includes(f));
  const other = ran.filter((f) => !files.includes(f));
  if (left.length === 0 && other.length === 0) return undefined;
  return `not written: this is not a run of this tree. ${[
    ...(left.length > 0 ? [`Not run: ${left.join(', ')}.`] : []),
    ...(other.length > 0 ? [`Run, and not in the tree: ${other.join(', ')}.`] : []),
  ].join(' ')}`;
}

/** The test files the summary `after` no longer has, or has with fewer tests than `before`. A renamed file is gone under its old name. */
export function lostTests(before: string, after: string): string[] {
  const rows = (s: string) =>
    new Map([...s.matchAll(/^\| (\S+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)].map((m) => [m[1], Number(m[2]) + Number(m[3]) + Number(m[4])]));
  const now = rows(after);
  return [...rows(before)].flatMap(([file, n]) => {
    const m = now.get(file);
    return m === undefined ? [`${file}: gone, with its ${n} tests`] : m < n ? [`${file}: ${m} tests, ${n} before`] : [];
  });
}

/**
 * The summary's text, or a throw — never a summary of a red run.
 *
 * `docs/TEST-SUMMARY.md` is read by the suite that produces it
 * (`test/unit/docs-counts.test.ts` holds its pass/fail split to zero), so a
 * summary recording a failure would make the next run red on that line alone,
 * and that run's summary would record the same failure — a fixed point no run
 * can leave. The published file is therefore a green run's by construction: a
 * red or skipped run gets no text, the file stays as it was, and the gate is
 * where the red is reported. Its totals are compared with nothing in the
 * suite, for the same reason: a stale total must not turn a shard red, since
 * the summary that would mend it is written from green shards only.
 *
 * Exported — and pure — so the suite can assert the refusal by CALLING it on
 * a red run, rather than by reading this comment out of the source: the
 * closing commit's review defanged `process.exit(1)` with the guarding `if`
 * and its message intact and nothing reddened.
 */
export function summarize(r: VitestJson): string {
  if (r.numFailedTests > 0 || r.numPendingTests > 0) {
    throw new Error(
      `not written: ${r.numFailedTests} failed, ${r.numPendingTests} skipped — docs/TEST-SUMMARY.md records green runs only`,
    );
  }
  const rows = r.testResults
    .map((f) => {
      const rel = path.relative(root, f.name);
      const passed = f.assertionResults.filter((a) => a.status === 'passed').length;
      const failed = f.assertionResults.filter((a) => a.status === 'failed').length;
      const skipped = f.assertionResults.filter(
        (a) => a.status === 'pending' || a.status === 'skipped',
      ).length;
      return { rel, passed, failed, skipped };
    })
    .sort((a, b) => a.rel.localeCompare(b.rel));

  const lines = [
    '# Test Summary (auto-generated)',
    '',
    '> Generated by `npm run report` (`scripts/gen-test-report.ts`) from a real',
    "> `vitest run`. This is the machine-checkable companion to the hand-authored",
    '> `docs/TEST-REPORT.md`; if the numbers disagree, this file is ground truth.',
    '',
    // `testResults` is one entry per FILE; `numTotalTestSuites` counts describe
    // blocks (811 at the closing commit, against 152 files) and was the figure
    // this line printed for months — `docs/TEST-SUMMARY.md` said "374 files"
    // about a 97-file suite, and nothing read it.
    `- **Files:** ${r.testResults.length}`,
    `- **Tests:** ${r.numTotalTests} total — ` +
      `${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped`,
    '',
    '| File | Passed | Failed | Skipped |',
    '|------|-------:|-------:|--------:|',
    ...rows.map((x) => `| ${x.rel} | ${x.passed} | ${x.failed} | ${x.skipped} |`),
    '',
  ];
  return lines.join('\n');
}

function main(): void {
  const from = process.argv.flatMap((a, i) => (a === '--from' ? [process.argv[i + 1] ?? ''] : []));
  let r: VitestJson;
  let text: string;
  try {
    r = from.length > 0 ? mergeShards(from.map(fromFile)) : run();
    const other = notOfTheTree(r, testFiles());
    if (other !== undefined) throw new Error(other);
    text = summarize(r);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
  const lost = lostTests(readFileSync(out, 'utf8'), text);
  writeFileSync(out, text);
  if (lost.length > 0) console.log(`Fewer tests than in the summary this replaces:\n  ${lost.join('\n  ')}`);
  console.log(`Wrote ${path.relative(root, out)} — ${r.numTotalTests} tests, ${r.numFailedTests} failed.`);
}

// Imported by `test/unit/docs-counts.test.ts` for `summarize`; the guard keeps
// the import from spawning a full `vitest run` inside the run that imports it.
if (isMainModule(import.meta.url)) main();
