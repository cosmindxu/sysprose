/**
 * The account of a model (src/semantics/account.ts), as a report: which statements may bear on a relation that `verify` asks and are
 * in none of its rows. It changes no answer, and no command reads it.
 *
 * Usage: npx tsx scripts/account.ts FILE...
 */
import { readFileSync } from 'node:fs';
import { accountOf, isRead, leftOutOfSets, type Flag } from '../src/semantics/account';
import { contractsOf } from '../src/semantics/contracts';
import { obligationsOf } from '../src/semantics/obligations';
import { pathValuesNested } from '../src/semantics/path-values';
import { requirementReadings } from '../src/semantics/requirement-readings';
import { loadModelText } from '../src/text/load';
import { isMainModule } from './lib/is-main';

export interface ReportOfAccount {
  /** Relations asked, each in one place, and those of them an engine reads. */
  asked: number;
  read: number;
  flags: (Flag & { relation: string })[];
  /** By kind and form: how many statements there are, how many have no row, and how many of these may bear on a relation asked. */
  statements: Map<string, { all: number; noRow: number; bearing: number }>;
}

export async function reportOfAccount(text: string): Promise<ReportOfAccount> {
  const { model } = await loadModelText(text);
  if (model === null || model === undefined) throw new Error('the text does not load');
  const reading = pathValuesNested(model);
  const rows = obligationsOf(reading, { places: true });
  const account = accountOf(reading, rows);
  const contracts = contractsOf(reading);
  const { members, rowsOf } = requirementReadings(reading, contracts, rows);
  const bearing = new Set(account.asked.flatMap(({ bearing: b }) => [...b.facts, ...b.via, ...b.givenWay.keys(), ...b.either, ...b.past]));
  const statements: ReportOfAccount['statements'] = new Map();
  for (const s of account.statements) {
    const key = `${s.kind}: ${s.form}`;
    const n = statements.get(key) ?? { all: 0, noRow: 0, bearing: 0 };
    n.all++;
    if (!account.filed.has(s.element.id)) { n.noRow++; if (bearing.has(s.element.id)) n.bearing++; }
    statements.set(key, n);
  }
  const goals = rows.filter((r) => r.role === 'obligation' && r.source !== 'none' && r.expression !== '');
  const flags = [...account.flags, ...leftOutOfSets(reading, contracts, members, rowsOf)].map((f) => ({ ...f, relation: reading.qualifiedName(f.goal) }));
  return { asked: goals.length, read: goals.filter(isRead).length, flags, statements };
}

if (isMainModule(import.meta.url)) {
  for (const file of process.argv.slice(2)) {
    const { asked, read, flags, statements } = await reportOfAccount(readFileSync(file, 'utf8'));
    console.log(`${file}: ${asked} asked, ${read} read, ${flags.length} flagged`);
    for (const f of flags) console.log(`  ${f.rule} ${f.how} ${f.relation} in ${f.place}: ${f.why}`);
    for (const [key, n] of [...statements].filter(([, x]) => x.bearing > 0)) console.log(`  no row, and may bear on what is asked: ${n.bearing} of ${n.all} ${key}`);
  }
}
