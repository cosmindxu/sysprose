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
      expect(results.filter((r) => r.requirement == null).map((r) => r.expression)).toEqual([]);
    }, 60_000);

    it('check', async () => {
      const model = await load(text);
      const found = validate(model).filter((d) => d.severity !== 'info' && /constraint-violation|target-by-specialisation/.test(d.ruleId ?? ''));
      expect(found.map((d) => d.message)).toHaveLength(broken);
      expect(checkConstraintsNumeric(model).filter((c) => c.result === 'violated')).toHaveLength(brokenNumeric ?? broken);
    }, 60_000);

    it('consistency', async () => {
      const model = await load(text);
      const said = [];
      for (const withValues of [false, true]) said.push((await consistencyReport(model, { withValues })).groups.map((g) => g.outcome));
      expect(said).toEqual(sets.map((s) => [s]));
    }, 60_000);

    if (bounds !== undefined) {
      it.each(Object.entries(bounds))('bounds of %s', async (measure, { at, released }) => {
        const model = await load(text);
        const ends = async (more: { freeAll?: boolean }): Promise<End[]> => (await boundsReport(model, { measure, sense: 'both', withRequirements: true, ...more })).bounds.map(endOf);
        expect({ at: await ends({}), released: await ends({ freeAll: true }) }).toEqual({ at, released });
      }, 60_000);
    }
  }, 60_000);
});

// The point that is shown is one of what is asked: 1.5 of p. It was asked of every E alone, and what was shown of p was any number.
it('a set of a special is asked with what is asked of the general, and shows a point of both', async () => {
  const model = await load(`part def E { attribute a : Real; attribute b : Real; assert constraint { a <= b + 1.0 } } part def F :> E; part p : F;
    requirement def A7 { subject e : E; require constraint { e.a == 1.5 } } requirement r7 : A7; satisfy r7 by p;
    requirement def A2 { subject e : E; require constraint { e.a <= 4.5 } } requirement def B2 :> A2 { subject e : F :>> e; require constraint { e.a <= 4.0 } } requirement r2 : B2; satisfy r2 by p;`);
  for (const withValues of [false, true]) {
    const { groups } = await consistencyReport(model, { withValues });
    expect(groups.map((g) => g.outcome)).toEqual(['consistent', 'consistent']);
    expect(groups.map((g) => g.witness.find((w) => w.symbol === 'P::p::a')?.value)).toEqual([1.5, 1.5]);
  }
}, 60_000);
