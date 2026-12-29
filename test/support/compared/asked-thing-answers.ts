/**
 * The ends `bounds` gives a value of one thing among several, against ../independent/asked-things,
 * ../independent/said-from-elsewhere and ../independent/parts-in-doubt.
 *
 * An answer withheld where everything that holds is read is counted by name: there is little reason for it.
 */
import { boundsReport, type BoundsReport } from '../../../src/api/verification';
import { drawThings, type AskedEnd, type DrawnThings } from '../independent/asked-things';
import { drawPartsInDoubt } from '../independent/parts-in-doubt';
import { drawSaidFromElsewhere } from '../independent/said-from-elsewhere';
import { Tally, loaded, packageOf, type Area, type Compared, type Seeds } from './compared';

/** What a row says, in the words of the reference; `undefined` where it says it cannot tell. */
export function saidBy({ outcome, value }: BoundsReport['bounds'][number]): string | undefined {
  if (outcome === 'vacuous') return 'none can be';
  if (outcome === 'unbounded') return 'no end';
  return ['optimum', 'infimum', 'supremum'].includes(outcome) ? `${value}${outcome === 'optimum' ? '' : ', not taken'}` : undefined;
}
export function rightOf(asked: AskedEnd, sense: 'min' | 'max'): string[] {
  return asked.untold?.includes(sense) ? [] : asked.is.map((is) => {
    const end = is === 'none' ? undefined : sense === 'min' ? is.low : is.high;
    return is === 'none' ? 'none can be' : end === undefined ? 'no end' : `${end.at}${end.taken ? '' : ', not taken'}`;
  });
}

export const compareAskedThings = (seeds: Seeds): Promise<Compared> => compare(seeds, 'ends of one thing', drawThings);
export const compareSaidFromElsewhere = (seeds: Seeds): Promise<Compared> => compare(seeds, 'ends said from elsewhere', drawSaidFromElsewhere);
export const comparePartsInDoubt = (seeds: Seeds): Promise<Compared> => compare(seeds, 'ends of parts in doubt', drawPartsInDoubt);

async function compare(seeds: Seeds, area: Area, draw: (seed: number) => DrawnThings): Promise<Compared> {
  const tally = new Tally(area);
  for await (const { model, drawn } of loaded(seeds, 10, draw, tally)) {
    for (const [seed, d] of drawn) {
      for (const a of d.asked) {
        const how = `${a.requirements ? ', with requirements' : ''}${a.free ? ', values left open' : ''}`;
        const { bounds } = await boundsReport(model, { measure: `${d.isBare ? '' : `${packageOf(seed)}::`}${a.measure}`, sense: 'both', withRequirements: a.requirements, freeAll: a.free });
        for (const b of bounds) {
          const [said, right] = [saidBy(b), rightOf(a, b.sense)];
          if (said === undefined) { tally.open(`open${a.unread ? ', over what is not read' : ''}${how}`); continue; }
          tally.definite(`${said.includes('n') && !said.includes('not') ? said : 'an end'}${how}`);
          if (!right.includes(said)) tally.wrong(seed, `AN END THAT IS NOT ONE${how}`, `${b.sense} of ${a.measure}${how}: ${said}, and it is ${right.join(' or ') || 'not told'}`, d.text);
        }
      }
    }
  }
  return tally.result;
}
