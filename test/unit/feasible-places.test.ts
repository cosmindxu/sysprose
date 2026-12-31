/**
 * Solve says "feasible" of numbers that there are: whole ones where the type has only whole ones, in each part, and none that is only so near
 * to a limit that the search takes it for met.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { loadModelText } from '../../src/text/load';

async function solved(body: string): Promise<string> {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  const { decided, feasible } = new ModelApi(model!).solveFeasible();
  return decided ? (feasible ? 'feasible' : 'not feasible') : 'undecided';
}
/** The n of `box` is at least the one and asked to be at most the other. */
const between = (type: string, least: string, most: string): string => `part def Box { attribute n : ${type}; } part box : Box { assert constraint { n ${least} } } requirement few { subject b : Box; require constraint { b.n ${most} } } satisfy few by box;`;

describe('whole numbers in a part', () => {
  it.each([
    ['none is there', between('Integer', '>= 2.2', '<= 2.8')],
    ['none is there, by a factor', `part def Pack { attribute cells : Integer; } part pack : Pack { assert constraint { cells * 3.7 >= 24.0 } } requirement low { subject p : Pack; require constraint { p.cells * 3.7 <= 25.0 } } satisfy low by pack;`],
    ['one that is asserted is none', `part def Pack { attribute cells : Natural; } part pack : Pack { assert constraint { cells * 4.0 == 10.0 } } requirement few { subject p : Pack; require constraint { p.cells <= 5.0 } } satisfy few by pack;`],
    ['a natural number below 0', between('Natural', '<= -0.5', '<= 5.0')],
  ])('are not found where %s', async (_name, body) => expect(await solved(body)).not.toBe('feasible'), 30_000);
  it.each([
    ['one is there', between('Integer', '>= 2.2', '<= 3.4')],
    ['real ones will do', between('Real', '>= 2.2', '<= 2.8')],
    ['one gives what is asked of another', 'part def Pack { attribute cells : Natural; attribute v : Real = cells * 3.7; } part pack : Pack { assert constraint { v >= 24.0 } } requirement low { subject p : Pack; require constraint { p.v <= 26.0 } } satisfy low by pack;'],
  ])('are found where %s', async (_name, body) => expect(await solved(body)).toBe('feasible'), 30_000);
});

describe('a limit that is not met by its own number', () => {
  it.each([
    ['above it in the part, at most it is asked', between('Real', '> 5.0', '<= 5.0')],
    ['above it in the part, it is asked', between('Real', '> 5.0', '== 5.0')],
    ['not it in the part, it is asked', between('Real', '!= 5.0', '== 5.0')],
    ['both in one place', 'part tank { attribute level : Real; assert constraint { level > 5.0 } assert constraint { level <= 5.0 } }'],
    ['both in the type', 'part def Tank { attribute level : Real; assert constraint { level > 5.0 } assert constraint { level <= 5.0 } } part tank : Tank;'],
  ])('leaves no number: %s', async (_name, body) => expect(await solved(body)).not.toBe('feasible'), 30_000);
  it.each([
    ['with room above', between('Real', '> 5.0', '<= 5.5')],
    ['at least it, and at most it', between('Real', '>= 5.0', '<= 5.0')],
  ])('leaves one: %s', async (_name, body) => expect(await solved(body)).toBe('feasible'), 30_000);
});
