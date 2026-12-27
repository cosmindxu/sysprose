/**
 * What the independent comparisons found wrong in the tool and is not fixed yet: one row for each seed, with why.
 *
 * The rows are the only disagreements the tests let pass, and each must still be there: when the tool is put right its row
 * makes the test fail, and is taken out. A wrong reference has no row here; it is corrected, with the clause beside it.
 * Known wrong answers are counted in TODO.md, by item; `test/unit/metrics.test.ts` holds every row to an open item there.
 */
import type { Area, Compared, Seeds } from './compared';

export interface KnownFault {
  area: Area;
  seed: number;
  /** The kind of disagreement, as the comparison names it. */
  kind: string;
  /** What the tool does, and what the text says. */
  reason: string;
  /** The open item of TODO.md the fault is counted under, by its title: one count of known wrong answers, kept there. */
  todo: string;
}

export const KNOWN_FAULTS: readonly KnownFault[] = [];

export const knownIn = (area: Area): readonly KnownFault[] => KNOWN_FAULTS.filter((k) => k.area === area);

/** The seeds to ask: `count` of them, and those of the table. */
export const withKnown = (area: Area, from: number, count: number): Seeds => ({ from, count, also: knownIn(area).map((k) => k.seed) });

/** What is wrong and in no row, and which rows name a fault that is gone, each as a line to read. */
export function newsOf(compared: Compared): { unknown: string[]; gone: string[] } {
  const known = knownIn(compared.area);
  return {
    unknown: compared.wrong.filter((w) => !known.some((k) => k.seed === w.seed && k.kind === w.kind)).map((w) => `seed ${w.seed}, ${w.kind}: ${w.detail}\n${w.text}`),
    gone: known.filter((k) => !compared.wrong.some((w) => k.seed === w.seed && k.kind === w.kind)).map((k) => `seed ${k.seed}, ${k.kind}: it is gone, take its row out of KNOWN_FAULTS`),
  };
}
