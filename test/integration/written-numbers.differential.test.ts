/**
 * One written number is one value wherever it stands, and two are in the order of their digits: a value, a relation, a requirement, an
 * enumeration, a limit given anew, with a unit, for every reader. The pairs and the right answers are drawn and worked out in
 * ../support/independent/written-numbers.
 */
import { describe, expect, it } from 'vitest';
import { compared } from '../support/written-number-forms';
import { drawPair, holds, order } from '../support/independent/written-numbers';
import { Draw } from '../support/independent/draw';

/** `PAIRS=400 SEED=7` for a wide run. */
const [PAIRS, SEED] = [Number(process.env.PAIRS ?? 4), Number(process.env.SEED ?? 1)];

describe('a number is the one its digits say', () => {
  it('in whole numbers of ten powers, by the reference', () => {
    expect([order('0.1', '1.0e-1'), order('1234567.123456789', '1234567.123456788'), order('9007199254740992.0', '9007199254740993.0')]).toEqual([0, 1, -1]);
    expect(holds('0.30000000000000001', '>', '0.3')).toBe(true);
  });

  it.each([
    ['1234567.123456789', '1234567.123456789'],
    ['0.1234567890123456', '0.1234567890123457'],
    ['9007199254740993.0', '9007199254740992.0'],
  ])('%s beside %s, in every form and for every reader', async (a, b) => {
    const r = await compared([{ a, b }]);
    expect(r.wrong).toEqual([]);
    expect(r.undecided).toEqual([]);
    expect(r.answers).toBeGreaterThan(400);
  }, 120_000);

  it(`and so for ${PAIRS} drawn pairs`, async () => {
    const d = new Draw(SEED);
    let [answers, undecided] = [0, 0];
    for (let left = PAIRS; left > 0; left -= 4) {
      const r = await compared(Array.from({ length: Math.min(4, left) }, () => drawPair(d)));
      expect(r.wrong).toEqual([]);
      answers += r.answers;
      undecided += r.undecided.length;
      if (process.env.PAIRS !== undefined) console.log(`${left} left, ${answers} answers, undecided ${undecided}: ${r.undecided.slice(0, 3).join(' | ')}`);
    }
    expect(undecided).toBe(0);
    expect(answers).toBeGreaterThan(PAIRS * 400);
  }, 3_600_000);
});
