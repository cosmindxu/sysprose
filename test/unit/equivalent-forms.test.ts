/**
 * A model written in forms that mean the same is given one answer, or none: `scripts/lib/equivalent-forms.ts` over drawn
 * models, and the rewrites of `scripts/lib/rewrites.ts` over texts of this repository. For variability, interfaces, values,
 * actions, contracts and links that answer is the one worked out from the drawn model apart from the tool.
 *
 * What is known to be wrong, unsaid or always undecided stands in the tables here, and each row must still be so: a row that
 * no longer is makes the test fail, and is taken out.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { answersOf } from '../../scripts/lib/answers-of';
import { compareForms, compareRewrites, type Area } from '../../scripts/lib/equivalent-forms';
import { REWRITES } from '../../scripts/lib/rewrites';

/**
 * A state typed by a definition with states inside stands in those (SysML v2 7.18.2; a usage has the features of its
 * definition, 7.6.3). The tool refuses a machine with such a state, but not where the definition has no transition of its own,
 * nor where none leaves the state: there it takes the state for one with nothing inside, and what those states do is lost.
 */
const TYPED = /^(states by definitions|states by definitions beside them|states that nothing leaves by definitions|one state by a definition): /;
const WRONG: Partial<Record<Area, RegExp>> = { states: TYPED, runs: TYPED };

/**
 * `satisfy R by p`, with the assumption of R inherited and its guarantee its own, or the other way round, and `p` giving a
 * value that the assumption alone reads: `verify` says nothing of `p`, where it does with both in one definition (7.21.2).
 */
const SILENT: Partial<Record<Area, string[]>> = { contracts: ['assumption inherited', 'guarantee inherited'] };

/** Forms the tool leaves undecided in every case: right, and a comparison with them tests nothing. */
const NEVER_DECIDED: Partial<Record<Area, string[]>> = {
  states: ['machine inherited', 'states by definitions beside them', 'states inherited and redeclared'],
  variability: ['points and constraints inherited', 'points inherited'],
  blocks: ['a family of one'],
  contracts: ['a value bound'],
};

/** Seeds in which each known fault shows and as many forms as can be are decided; `scripts/equivalent-forms.ts` asks others. */
const SEED = (area: Area): number => (area === 'states' ? 8 : 11);
const COUNT: Record<Area, number> = { states: 5, runs: 12, actions: 10, variability: 3, interfaces: 8, blocks: 6, contracts: 6, links: 8 };

describe('equivalent forms of one model are given one answer', () => {
  for (const area of Object.keys(COUNT) as Area[]) {
    it(area, async () => {
      const { same, undecided, silent, wrong } = await compareForms(area, SEED(area), COUNT[area]);
      const known = WRONG[area];
      expect(wrong.filter((w) => !known?.test(w))).toEqual([]);
      if (known) expect(wrong.filter((w) => known.test(w)), 'the known fault is gone: take its row out').not.toEqual([]);
      expect(Object.keys(silent).sort()).toEqual(SILENT[area] ?? []);
      // each form has to have been compared: one that is always undecided holds nothing, and stands in the table
      expect(Object.keys(undecided).filter((form) => !same[form] && !silent[form]).sort()).toEqual(NEVER_DECIDED[area] ?? []);
    }, 300_000);
  }
});

const MODELS = 'test/fixtures/verification/models';
describe('rewrites of the models of this repository keep every answer', () => {
  it('behaviour, requirements, families and exchanges', async () => {
    const files = ['mission-dag', 'sink', 'recovery-composite', 'refinement-three-level', 'three-reasons', 'variability-family', 'icd-exchange', 'verification-case-refuted'];
    const done = await compareRewrites(files.map((f) => readFileSync(`${MODELS}/${f}.sysml`, 'utf8')));
    expect(done.map((r) => r.name).length).toBeGreaterThan(5);
    // `recovery-composite` has a state with states inside whose transitions are its own: the fault of TYPED above
    const wrong = done.flatMap((r) => r.wrong.map((w) => `${r.name}: ${w}`));
    const known = /^by a definition (of its own|that inherits it all): machine RecoveryComposite::/;
    expect(wrong.filter((w) => !known.test(w))).toEqual([]);
    expect(wrong.filter((w) => known.test(w)), 'the known fault is gone: take it out').not.toEqual([]);
    for (const r of done) expect(r.same, r.name).toBeGreaterThan(0);
  }, 300_000);

  it('the known fault, at its smallest: a state typed by a definition whose states act', async () => {
    const machine = (b: string, def = ''): string => `package G { item def E; part def H { attribute x : ScalarValues::Integer := 0; ${def} state M { entry; then b; ${b} state a; transition first b accept E if x > 1 then a; } } }`;
    const inside = 'entry; then u; state u { entry assign x := 2; }';
    const never = async (text: string): Promise<string[]> => {
      const { model } = await loadModelText(text);
      return [...(await answersOf(model!, ['behaviour'])).get('machine G::H::M: never')!];
    };
    // `u` is entered with `b` and sets x to 2 (7.18.2), so E leads to `a` in both
    expect(await never(machine(`state b { ${inside} }`))).toEqual(['']);
    expect(await never(machine('state b : D;', `state def D { ${inside} }`)), 'right would be the empty list, or `?`').toEqual(['a']);
  }, 60_000);

  it('a rewrite names the clause that lets it stand', () => {
    for (const r of REWRITES) expect(r.clause, r.name).toMatch(/\d\.\d|^the two above/);
  });
});
