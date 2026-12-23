/** usage: npx tsx scripts/equivalent-forms.ts <states|variability|interfaces|blocks> [seed] [count] — see scripts/lib/equivalent-forms.ts */
import { compareForms, type Area } from './lib/equivalent-forms';

const [area = 'states', seed = '1', count = '40'] = process.argv.slice(2);
const { same, undecided, wrong } = await compareForms(area as Area, Number(seed), Number(count));
console.log(area, { same, undecided, wrong: wrong.length });
for (const w of wrong.slice(0, 3)) console.log(`## ${w}`);
