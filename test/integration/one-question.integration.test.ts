/**
 * ONE LIST OF QUESTIONS for every command: of which part a requirement is asked, with which limits, and with what the body of its
 * `satisfy` adds. `verify` with both engines, `check`, the numeric check, `consistency` and `bounds` have to ask the same.
 *
 * Every answer is worked out by hand from the text of the model. They are in
 * {@link ../support/one-question-cases}.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { checkConstraintsNumeric } from '../../src/semantics/index';
import { loadModelText } from '../../src/text/load';
import { validate } from '../../src/validation/validate';
import { CASES, type End, type Word } from '../support/one-question-cases';

const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; ${body} }`)).model!;
const WORDS: Record<string, Word> = { proved: 'holds', 'holds-at-values': 'holds', 'holds-at-default': 'holds', refuted: 'fails', vacuous: 'vacuous', inconclusive: 'open' };

const endOf = (b: { outcome: string; value?: number | null }): End =>
  b.outcome === 'optimum' ? Number(b.value) : b.outcome === 'unbounded' ? 'none' : b.outcome === 'vacuous' ? 'vacuous' : 'open';

describe('every command asks the same of the same part', () => {
  describe.each(CASES)('$says', ({ model: text, goals, broken, brokenNumeric, sets, bounds }) => {
    it.each(['smt', 'literal'] as const)('verify, %s', async (engine) => {
      const { results } = await verifyModel(await load(text), { engine });
      const said = results.filter((r) => r.requirement != null).map((r) => [`${r.requirement!.qualifiedName} | ${r.expression}`, WORDS[r.claim] ?? r.claim]);
      expect(Object.fromEntries(said)).toEqual(goals);
    });

    it('check', async () => {
      const model = await load(text);
      const found = validate(model).filter((d) => d.severity !== 'info' && /constraint-violation|target-by-specialisation/.test(d.ruleId ?? ''));
      expect(found.map((d) => d.message)).toHaveLength(broken);
      expect(checkConstraintsNumeric(model).filter((c) => c.result === 'violated')).toHaveLength(brokenNumeric ?? broken);
    });

    it('consistency', async () => {
      const model = await load(text);
      const said = [];
      for (const withValues of [false, true]) said.push((await consistencyReport(model, { withValues })).groups.map((g) => g.outcome));
      expect(said).toEqual(sets.map((s) => [s]));
    });

    if (bounds !== undefined) {
      it.each(Object.entries(bounds))('bounds of %s', async (measure, { at, released }) => {
        const model = await load(text);
        const ends = async (more: { freeAll?: boolean }): Promise<End[]> => (await boundsReport(model, { measure, sense: 'both', withRequirements: true, ...more })).bounds.map(endOf);
        expect({ at: await ends({}), released: await ends({ freeAll: true }) }).toEqual({ at, released });
      });
    }
  });
});
