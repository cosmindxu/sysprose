/**
 * A save writes what the text said, or says in the file what it does not write.
 */
import { describe, expect, it } from 'vitest';
import { parseModel } from '../../src/text';
import { serializeUserModelSignals } from '../../src/text/health';
import { loadModelText } from '../../src/text/load';
import { reordered, saveRoundTripLosses } from '../../src/text/save-roundtrip';

const saved = (text: string): string => serializeUserModelSignals(parseModel(text).model).text;
const errors = (text: string): number => parseModel(text).diagnostics.filter((d) => d.severity === 'error').length;
const TOLD = '// This is not all of the text it was read from.';

describe('a text with an error', () => {
  it.each(['def X;', 'public def X;\n  in def Y;', 'end def;\n  individual def;', 'part def A { abstract def }\n  part def B;'])('`%s` is not saved as one without a word', (body) => {
    const text = saved(`package P {\n  ${body}\n}`);
    expect(errors(text) > 0 || text.startsWith(TOLD), text).toBe(true);
    if (text.startsWith(TOLD)) expect(text).toContain(`//   line 2: ${body.split('\n')[0]}`);
  });
  it.each([
    ['abstract def X;\n  abstract def Y;', 3],
    ['variation def X;\n  variation def Y;', 3],
    ['ref def X;\n  ref def Y;', 3],
    ['private abstract def X;\n  public def Y;', 3],
    ['abstract def X :> Z;\n  def Z;', 3],
    ['abstract def <s> X;', 2],
  ])('`%s` is told of though another error is kept', (body, line) => {
    const text = saved(`package P {\n  ${body}\n}`);
    expect(text.split('\n').slice(0, 3)).toEqual([expect.stringContaining(TOLD), `//   line ${line}: ${body.split('\n')[line - 2]!.trim()}`, 'package P {']);
    expect(saved(text)).toBe(text);
  });
  it.each(['abstract def X;', 'variation def X;', 'ref def X { attribute a; }', 'blok def V;', 'part def A { abstract def X; abstract def Y; }', 'part w; blok def V;'])('`%s` is saved as it stands, and nothing is told', (body) => {
    const text = saved(`package P { ${body} }`);
    expect(text.replace(/\s+/g, ' ').trim()).toBe(`package P { ${body} }`);
  });
  it('a comment before a statement that is kept is no part of it', () => {
    expect(saved('package P {\n  part x; // after\n  blok def V;\n}')).toBe('package P {\n    part x;\n    blok def V;\n}');
  });
  it.each(['individual def X;\n  individual def Y;', 'individual def X :> Y;\n  individual def <s> Y;'])('`%s` has none, and comes back', (body) => {
    expect(errors(`package P {\n  ${body}\n}`)).toBe(0);
    expect(saved(`package P {\n  ${body}\n}`).trim().replace(/\s+/g, ' ')).toBe(`package P { ${body.replace(/\s+/g, ' ')} }`);
  });
  it('says so once, however often it is saved', () => {
    const once = saved('package P {\n  def X;\n}');
    expect(saved(once)).toBe(once);
  });
  it('and one with none says nothing', () => {
    expect(saved('package P { part x; }')).not.toContain('//');
  });
});

describe('what a transition assigns by a path', () => {
  it.each(['lib.x := 5', "lib.'an x' := lib.x + 1", 'y := 2'])('`%s` comes back', async (assign) => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part lib { attribute x : Integer := 0; attribute 'an x' : Integer := 0; } attribute y : Integer := 0;
      part h { exhibit state st { entry; then a; state a; state b; transition t1 first a do assign ${assign} then b; } } }`, { fileName: 'm.sysml' });
    expect(serializeUserModelSignals(model!).text).toContain(`do assign ${assign} then b;`);
    expect(await saveRoundTripLosses(model!)).toEqual([]);
  });
});

describe('a feature that crosses to an end', () => {
  it.each(['end c : T1 ref e : U;', 'end c : T1 [0..1] ref e : U;', 'end c [1] item e : U;'])('`%s` comes back', async (end) => {
    const { model } = await loadModelText(`package P { part def T1; item def U; connection def C { ${end} end d : T1; } }`, { fileName: 'm.sysml' });
    expect(serializeUserModelSignals(model!).text).toContain(end);
    expect(await saveRoundTripLosses(model!)).toEqual([]);
  });
});

it('a clause that verifies by a path what is no requirement keeps the path', async () => {
  const { model } = await loadModelText('package P { package Deep { part near; } verification def V { objective { verify Deep::near; } } }', { fileName: 'm.sysml' });
  expect(serializeUserModelSignals(model!).text).toContain('verify Deep::near;');
  expect(await saveRoundTripLosses(model!)).toEqual([]);
});

it('the comparison of a saved file with the model sees members in another order', () => {
  const model = (body: string) => parseModel(`package P { calc def F { ${body} } }`).model;
  const inOrder = model('in a; in b; return r;');
  expect(reordered(inOrder, model('in a; in b; return r;'))).toEqual([]);
  expect(reordered(inOrder, model('in b; in a; return r;'))).toEqual([expect.stringMatching(/^order in CalculationDefinition P::F: \w+ a stood where \w+ b stands now$/)]);
});
