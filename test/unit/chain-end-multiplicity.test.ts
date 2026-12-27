/** `connect [5] axle.wheel`: an end reached by a path has the product of the multiplicities on it, wherever the last is written. */
import { describe, expect, it } from 'vitest';
import { loadModelText as loadText } from '../../src/text/load';

/** Without the library, which takes most of a load's time and which nothing here names. */
const loadModelText = (text: string) => loadText(text, { library: 'none' });
const said = async (body: string): Promise<string[]> => {
  const { report } = await loadModelText(`package P { part def W; part def A { part wheel : W [2]; } part def C { part hub; ${body} } }`);
  expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual([]);
  return report.diagnostics.filter((d) => d.code === 'validation/connector-end-multiplicity').map((d) => d.message);
};

describe('connector-end-multiplicity: a part written in the part on the path', () => {
  const TOO_MANY: [string, string, string][] = [
    ['two in each of two', 'part axle [2] { part wheel [2]; } connect [5] axle.wheel to [1] hub;', '[0..4]'],
    ['on the target end', 'part axle [2] { part wheel [2]; } connect [1] hub to [5] axle.wheel;', '[0..4]'],
    ['two in one', 'part axle { part wheel [2]; } connect [3] axle.wheel to [1] hub;', '[2]'],
    ['one in each of two', 'part axle [2] { part wheel; } connect [3] axle.wheel to [1] hub;', '[0..2]'],
    ['three steps', 'part car [2] { part axle [2] { part wheel [2]; } } connect [9] car.axle.wheel to [1] hub;', '[0..8]'],
    ['a range', 'part axle [1..2] { part wheel [0..3]; } connect [0..7] axle.wheel to [1] hub;', '[0..6]'],
    ['an upper bound alone', 'part axle [2] { part wheel [2]; } connect [1..5] axle.wheel to [1] hub;', '[0..4]'],
    ['ports', 'part axle [2] { port p [2]; } connect [5] axle.p to [1] hub;', '[0..4]'],
    ['from the type, as before', 'part axle : A [2]; connect [5] axle.wheel to [1] hub;', '[0..4]'],
  ];
  for (const [what, body, has] of TOO_MANY) {
    it(`${what}: more than there are is said`, async () => {
      const m = await said(body);
      expect(m).toHaveLength(1);
      expect(m[0]).toContain(`has ${has}`);
    });
  }
  const FINE: [string, string][] = [
    ['as many as there are', 'part axle [2] { part wheel [2]; } connect [4] axle.wheel to [1] hub;'],
    ['three steps, all of them', 'part car [2] { part axle [2] { part wheel [2]; } } connect [8] car.axle.wheel to [1] hub;'],
    ['no bound on the way', 'part axle [*] { part wheel [2]; } connect [5] axle.wheel to [1] hub;'],
    ['no bound at the end', 'part axle [2] { part wheel [*]; } connect [5] axle.wheel to [1] hub;'],
    ['a bound by a name', 'attribute n; part axle [n] { part wheel [2]; } connect [5] axle.wheel to [1] hub;'],
    ['one that subsets others, its number not written', 'part pool [9]; part axle [2] { part wheel :> pool; } connect [5] axle.wheel to [1] hub;'],
    ['a part on the way that subsets others', 'part pool [9]; part axle :> pool { part wheel [2]; } connect [5] axle.wheel to [1] hub;'],
    ['no multiplicity on the end', 'part axle [2] { part wheel [2]; } connect axle.wheel to hub;'],
  ];
  for (const [what, body] of FINE) {
    it(`${what}: nothing is said`, async () => {
      expect(await said(body)).toEqual([]);
    });
  }
});
