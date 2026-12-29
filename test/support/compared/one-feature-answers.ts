/** The four readers beside ../independent/one-feature-models: a feature that two places of the text say something of. */
import { drawOneFeature, type OneFeature } from '../independent/one-feature-models';
import { Tally, loaded, packageOf, seedOf, type Compared, type Seeds } from './compared';
import { ask } from './form-answers';

export async function compareOneFeature(seeds: Seeds, size = 20): Promise<Compared> {
  const tally = new Tally('forms');
  for await (const { model, drawn } of loaded<OneFeature>(seeds, size, drawOneFeature, tally)) {
    const said = await ask(model);
    for (const [seed, d] of drawn) {
      for (const { name, holds, text } of d.asked) {
        const id = `${packageOf(seed)}::${name}`;
        for (const s of said) {
          if (seedOf(s.constraint) !== seed || s.constraint !== id) continue;
          const row = `${d.form}, ${s.reader}`;
          if (s.truth === 'open') tally.open(holds === undefined ? `${row}: open, and no answer is right` : `${row}: lost`);
          else {
            tally.definite(`${row}: answered`);
            if (holds === undefined || (s.truth === 'true') !== holds) tally.wrong(seed, `${d.form}, ${s.reader}`, `${text}: ${s.raw}, and the text gives ${holds === undefined ? 'no one value' : String(holds)}`, d.text);
          }
        }
      }
    }
  }
  return tally.result;
}
