/**
 * What every reader gives for a number under each name of a thing, against ../independent/name-models: the readers of values of
 * {@link compareNumbers}, from outside the boat, and the four readers of a constraint written inside it.
 */
import { drawNames } from '../independent/name-models';
import { packageOf, type Compared, type Seeds } from './compared';
import { compareNumbers } from './end-answers';
import { ask } from './form-answers';

export const compareNames = (seeds: Seeds): Promise<Compared> =>
  compareNumbers('names of one thing', seeds, drawNames, async ({ model, drawn }, tally) => {
    const said = await ask(model);
    for (const [seed, { inside, text: whole }] of drawn) {
      for (const { name, holds, text } of inside) {
        for (const s of said.filter((x) => x.constraint === `${packageOf(seed)}::${name}`)) {
          if (s.truth === 'open') { tally.open(`inside, ${s.reader}: ${holds === undefined ? 'open, and no answer is right' : 'lost'}`); continue; }
          tally.definite(`inside, ${s.reader}: answered`);
          if (holds === undefined || (s.truth === 'true') !== holds) tally.wrong(seed, `INSIDE, ${s.reader}`, `${text}: ${s.raw}, and the text gives ${holds === undefined ? 'no one value' : String(holds)}`, whole);
        }
      }
    }
  });
