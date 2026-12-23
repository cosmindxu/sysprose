/**
 * Does each construct of the four areas change anything this tool says?
 *
 * usage: npx tsx scripts/construct-audit.ts [--all]
 *
 * Each row is a construct in the notation of SysML v2 (§7.6-7.18), written once in a small model (`with`) and once left out
 * or written plainly (`without`). Everything the tool reports on the two is compared: the load's messages, the walk of the
 * state machines, the variability, interface and connection reports, the runs of actions and the verdicts on requirements.
 * A construct is DECIDED when some report differs, SAID when a message of its own differs or refuses it, and SILENT when
 * nothing does: it was read, and no word was said of it. A silent one is a finding, unless its row says why it may be.
 */
import { auditConstruct } from './lib/construct-audit';
import { CONSTRUCTS } from './lib/constructs';

const all = process.argv.includes('--all');
const tally: Record<string, number> = {};
for (const c of CONSTRUCTS) {
  const { outcome, shown } = await auditConstruct(c);
  tally[outcome] = (tally[outcome] ?? 0) + 1;
  if (all || outcome === 'SILENT' || outcome === 'BAD ROW') console.log(`${outcome.padEnd(8)} ${c.area.padEnd(11)} ${c.name} — ${shown.slice(0, 150)}`);
}
console.log(tally);
