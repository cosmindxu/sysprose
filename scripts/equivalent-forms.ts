/**
 * usage: npx tsx scripts/equivalent-forms.ts <states|runs|actions|variability|interfaces|blocks|contracts|links> [seed] [count]
 *        npx tsx scripts/equivalent-forms.ts files FILE…     (ASK=values,constraints,requirements,families,exchanges,behaviour,proofs)
 * see scripts/lib/equivalent-forms.ts; what is only undecided or unsaid is counted, what disagrees is printed.
 */
import { readFileSync } from 'node:fs';
import type { Asked } from './lib/answers-of';
import { compareForms, compareRewrites, type Area } from './lib/equivalent-forms';

const [area = 'states', ...rest] = process.argv.slice(2);
if (area === 'files') {
  for (const f of rest)
    for (const r of await compareRewrites([readFileSync(f, 'utf8')], process.env.ASK?.split(',') as Asked[] | undefined)) {
      console.log(`${f}, ${r.name}: ${r.same} the same, ${r.undecided} undecided, ${r.silent.length} said of one text only, ${r.wrong.length} wrong`);
      for (const w of r.wrong) console.log(`## ${w}`);
      if (process.env.SILENT) for (const w of r.silent) console.log(`-- ${w}`);
    }
} else {
  const { same, undecided, silent, wrong } = await compareForms(area as Area, Number(rest[0] ?? 1), Number(rest[1] ?? 40));
  console.log(area, { same, undecided, silent, wrong: wrong.length });
  for (const w of wrong.slice(0, 3)) console.log(`## ${w}`);
}
