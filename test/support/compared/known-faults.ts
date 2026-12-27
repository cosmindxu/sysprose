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

/** One fault of the tool, and every seed that meets it. */
const rows = (area: Area, kind: string, seeds: readonly number[], reason: string): KnownFault[] =>
  seeds.map((seed) => ({ area, seed, kind, reason, todo: 'Links and interfaces' }));

const ITSELF = '`satisfy r;` with no `by`, in a part: the part is what satisfies r (SysML 7.21.4). `requirements` and `trace` say that nothing does.';
const OBJECTIVE = '`verify r;` in the objective of a verification case, the form the standard gives (SysML 7.24.2): the case verifies r. `requirements --json` and `trace` say that nothing does.';
const DERIVATION = '`#derivation connection` with `#original` and `#derive` ends (SysML 9.6) derives one requirement from the other. `requirements --json` and `trace` say that nothing does.';
const OTHER_NAME = '`connectivity` calls a port of a part dangling where the connection names it by a redefinition or a subset of it, or by another name of the part. It is the same port (KerML 7.3.4.4, 7.3.4.5, SysML 7.13.3).';
const INNER = '`icd`, and `exchange-allocation` in `check`, ask only the port itself for the item of an allocated flow. A port in a port is a feature of it too (SysML 7.12.1): a flow right by it is called UNCARRIED where the port has another item, and one that goes against it CONSISTENT where it has none.';

export const KNOWN_FAULTS: readonly KnownFault[] = [
  ...rows('coverage', 'SATISFIED, AND NOT SAID TO BE', [5, 6, 11, 14, 15, 33, 36, 42, 44], ITSELF),
  ...rows('coverage', 'VERIFIED, AND NOT SAID TO BE', [7, 26, 30, 36, 46], OBJECTIVE),
  ...rows('coverage', 'DERIVED, AND NOT SAID TO BE', [7, 36, 37, 41, 42, 43], DERIVATION),
  ...rows('nested ports', 'JOINED, AND SAID NOT TO BE', [7, 9, 10, 31, 40, 47], OTHER_NAME),
  ...rows('nested ports', 'CARRIED, AND SAID NOT TO BE', [17, 20, 23, 25, 31, 40], INNER),
  ...rows('nested ports', 'NOT CARRIED, AND SAID TO BE', [38, 44, 46], INNER),
];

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
