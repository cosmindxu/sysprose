/**
 * A note (`//`, `//* … *\/`, SysML v2 §8.2.2.2) says nothing of the statement it stands in, and a `/* … *\/` there is read as one:
 * the statement means what it means without it, and a save keeps both.
 */
import { describe, expect, it } from 'vitest';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { saveRoundTripLosses } from '../../src/text/save-roundtrip';
import { held } from '../support/held';

const VALUES = `attribute x : Real = 2.0;
  attribute y : Real = 2.0 /* two */ + 1.0;
  attribute z : Real = 2.0 // two
     + 1.5;
  attribute w : Real = /* of it */ 4.0;
  assert constraint a_T { x <= /* limit */ 3.0 }
  assert constraint b_F { x >= 3.0 // limit
     + 0.0 }
  assert constraint c_T { y == 3.0 } assert constraint d_T { z == 3.5 } assert constraint e_T { w == 4.0 }
  assert constraint f_T { x //* why */ < 3.0 }
  assert constraint g_F { /* first */ x > 3.0 }
  assert constraint h_T { x < 3.0 /* last */ }
  assert constraint i_F {
     // on top
     x > 3.0
     // below
  }
  assert constraint j_T { x /* in */ <= 3.0 /* out */ }`;
const save = async (text: string): Promise<string> => {
  const { model, report } = await loadModelText(text, { fileName: 'm.sysml' });
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(await saveRoundTripLosses(model!)).toEqual([]);
  return serializeUserModelSignals(model!).text;
};

describe('a note inside a statement', () => {
  it('changes no value and no relation', async () => {
    const r = await held(VALUES);
    expect(r).toEqual({ wrong: [], undecided: [], rows: 10 });
  });

  it('is saved, each once and in a place where it is a note again', async () => {
    const text = await save(`package P { private import ScalarValues::*; ${VALUES} }`);
    for (const note of ['two */', '// two', 'of it', 'limit */', '// limit', 'why', 'first', 'last', 'on top', 'below', '/* in */', '//* out */']) expect(text.split(note).length - 1, note).toBe(1);
    expect(text).toContain('x <= /* limit */ 3.0');
    expect(text).toMatch(/\/\/\* of it \*\/\s+attribute w : Real = 4.0;/);
    expect(await save(text)).toBe(text);
  });

  it('and a comment that stands by itself, or is the text of one, stays an element', async () => {
    const text = await save(`package P { /* free */ /* two */ part a; doc /* d1 */ /* free2 */ comment about a /* on a */ /* free3 */ locale "en" /* loc */ part b /* mid */ : A;
      part def A { attribute k = 1.0; /* end */ } rep r language "x" /* code */ enum def E { red; /* c */ blue; } state def M /* m */ { entry; then s; state s; } }`);
    for (const own of ['free', 'two', 'd1', 'free2', 'on a', 'free3', 'loc', 'end', 'code', 'c']) expect(text, own).toMatch(new RegExp(`(?<!/)/\\* ${own} \\*/`));
    for (const note of ['mid', 'm']) expect(text, note).toContain(`//* ${note} */`);
  });
});
