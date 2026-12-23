/**
 * A model written in forms that mean the same is given one answer, or none: `scripts/lib/equivalent-forms.ts`. For
 * variability, interfaces and values, that answer is the one worked out from the model apart from the tool.
 */
import { describe, expect, it } from 'vitest';
import { compareForms, type Area } from '../../scripts/lib/equivalent-forms';

const sum = (n: Record<string, number>): number => Object.values(n).reduce((a, b) => a + b, 0);

describe('equivalent forms of one model are given one answer', () => {
  for (const [area, count] of [['states', 10], ['variability', 10], ['interfaces', 10], ['blocks', 10]] as [Area, number][]) {
    it(area, async () => {
      const { same, wrong } = await compareForms(area, 7, count);
      expect(wrong).toEqual([]);
      // Not all left undecided: the comparison has to have compared something in each form it can.
      expect(sum(same)).toBeGreaterThan(count * 3);
    }, 300_000);
  }
});
