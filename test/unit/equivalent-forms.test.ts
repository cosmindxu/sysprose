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
 * `satisfy R by p`, with the assumption of R inherited and its guarantee its own, or the other way round, and `p` giving a
 * value that the assumption alone reads: `verify` says nothing of `p`, where it does with both in one definition (7.21.2).
 */
const SILENT: Partial<Record<Area, string[]>> = { contracts: ['assumption inherited', 'guarantee inherited'] };

/** Forms the tool leaves undecided in every case: right, and a comparison with them tests nothing. */
const NEVER_DECIDED: Partial<Record<Area, string[]>> = {
  // a state with states inside that a definition gives is not walked, and says so
  states: ['machine inherited', 'one state by a definition', 'states by definitions', 'states by definitions beside them', 'states inherited and redeclared', 'states that nothing leaves by definitions'],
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
      expect(wrong).toEqual([]);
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
    expect(done.flatMap((r) => r.wrong.map((w) => `${r.name}: ${w}`))).toEqual([]);
    for (const r of done) expect(r.same, r.name).toBeGreaterThan(0);
  }, 300_000);

  it('a state typed by a definition with states inside is not walked as an empty one', async () => {
    const machine = (b: string, defs = '', leave = 'transition first b accept E if x > 1 then a;'): string => `package G { item def E; part def H { attribute x : ScalarValues::Integer := 0; ${defs} state M { entry; then b; ${b} state a; ${leave} transition first a accept E then a; } } }`;
    const inside = 'entry; then u; state u { entry assign x := 2; }';
    const never = async (text: string): Promise<string[]> => {
      const { model } = await loadModelText(text);
      return [...(await answersOf(model!, ['behaviour'])).get('machine G::H::M: never')!];
    };
    // `u` is entered with `b` and sets x to 2 (7.18.2), so E leads to `a`
    expect(await never(machine(`state b { ${inside} }`))).toEqual(['']);
    for (const [b, defs, leave] of [
      ['state b : D;', `state def D { ${inside} }`],
      ['state b : D;', `state def D parallel { state r { ${inside} } state q; }`],
      ['state b : D;', `state def D0 { ${inside} } state def D :> D0;`],
      ['state b : D;', `state def D { ${inside} }`, ''], // nothing leaves `b`: it is stuck only where `u` is
      ['state b :> c;', `state c { ${inside} }`],
      ['state b : D;', `state def U { entry assign x := 2; } state def D { entry; then u; state u : U; }`],
      ['state b : D;', 'state def D { entry; then u; state u; state v; transition first u accept E then v; }', ''],
    ] as const) expect(await never(machine(b, defs, leave)), `${b} ${defs}`).toEqual(['?']);
    // one in which nothing moves or acts is read as it was
    for (const D of ['state def D;', 'state def D { entry; then u; state u; state v { entry; then w; state w; } }']) expect(await never(machine('state b : D;', D, 'transition first b accept E then a;')), D).toEqual(['']);
  }, 60_000);

  it('nor where the machine has that state from another one, states it anew, or has it further in', async () => {
    const D = 'state def D { entry; then u; state u { entry assign x := 2; } }';
    const steps = (b: string): string => `entry; then b; ${b} state a; transition first b accept E if x > 1 then a;`;
    const again = 'transition first a accept E then b;';
    const never = async (body: string): Promise<string[]> => {
      const { model } = await loadModelText(`package G { item def E; part def H { attribute x : ScalarValues::Integer := 0; ${body} } }`);
      return [...(await answersOf(model!, ['behaviour'])).get('machine G::H::M: never')!];
    };
    for (const body of [
      `${D} state def M0 { ${steps('state b : D;')} } state def M :> M0 { ${again} }`,
      `${D} state def M0 { ${steps('state b : D;')} } state def M :> M0 { state :>> b; ${again} }`,
      `${D} state def M0 { ${steps('state b : D;')} } state def M :> M0 { state c :>> b; transition first a accept E then c; }`,
      `${D} state def M0 { ${steps('state b;')} } state def M :> M0 { state :>> b : D; ${again} }`,
      `state def U { entry; then w; state w { entry assign x := 2; } } state M { ${steps('state b { entry; then u; state u : U; }')} }`,
      `${D} state M { ${steps('state b parallel { state r : D; state q; }')} }`,
    ]) expect(await never(body), body).toEqual(['?']);
    // Written in the state it redefines, those states are the machine's: `a` is reached.
    expect(await never(`state def M0 { ${steps('state b { entry; then u; state u { entry assign x := 2; } }')} } state def M :> M0 { state :>> b; ${again} }`)).toEqual(['']);
  }, 60_000);

  it('a rewrite names the clause that lets it stand', () => {
    for (const r of REWRITES) expect(r.clause, r.name).toMatch(/\d\.\d|^the two above/);
  });
});
