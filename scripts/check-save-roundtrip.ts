/**
 * check-save-roundtrip — evidence that no parsed text is read and then thrown away.
 *
 * `mapper/parsed-detail-unread` says any property the mapping never READ. A property read and then discarded leaves no
 * element behind, so Save cannot write it: for each file that parses and loads with no error and no "unread" finding,
 * this loads the file, saves it (user model only), loads the saved text, and compares the two models element by
 * element (metaclass, qualified name, endpoints, every attribute). Any element or attribute lost on the way is
 * printed and the exit code is 1.
 *
 *   npx tsx scripts/check-save-roundtrip.ts <file.sysml>...       (or a list file with --list <path>)
 */
import { readFileSync } from 'node:fs';
import { loadModelText } from '../src/text/load';
import { saveRoundTripLosses } from '../src/text/save-roundtrip';

const args = process.argv.slice(2);
const files = args[0] === '--list' ? readFileSync(args[1]!, 'utf8').trim().split('\n') : args;
let checked = 0, skipped = 0, failed = 0;
for (const f of files) {
  const r1 = await loadModelText(readFileSync(f, 'utf8'));
  const ds = r1.report.diagnostics;
  if (!r1.model || ds.some((d) => d.severity === 'error' || String(d.code).includes('unread'))) { skipped++; continue; }
  const lost = await saveRoundTripLosses(r1.model);
  checked++;
  if (lost.length > 0) {
    failed++;
    console.log(`${f}: ${lost.length} element(s) changed or lost through Save`);
    for (const s of lost.slice(0, 8)) console.log(`  - ${s.slice(0, 240)}`);
  }
}
console.log(`check-save-roundtrip: ${checked} file(s) compared, ${skipped} skipped (an error or an unread finding: already loud), ${failed} with a loss`);
process.exitCode = failed > 0 ? 1 : 0;
