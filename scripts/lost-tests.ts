/**
 * The tests that `docs/TEST-SUMMARY.md` had when it was committed and has no more: files gone, and files with fewer
 * tests. Exit 1 when there is one.
 *
 * CI asks this after regenerating the summary on a work branch, where a summary that is merely out of date is a
 * warning: tests may be added there without touching the file, and none may vanish without it. To take tests away on
 * purpose, commit the summary that no longer has them (the run hands it over as its artifact `test-summary`).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lostTests } from './gen-test-report';

const file = 'docs/TEST-SUMMARY.md';
const lost = lostTests(execFileSync('git', ['show', `HEAD:${file}`], { encoding: 'utf8' }), readFileSync(file, 'utf8'));
for (const line of lost) console.log(`fewer tests than the committed ${file} records: ${line}`);
process.exitCode = lost.length > 0 ? 1 : 0;
