/**
 * A declaration that ends with no `;` is read as if one stood there, and what follows is a declaration of its own: `= 2 t;` is
 * 2, not two tonnes. The load says so. And what the notation cuts itself is no such place.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';

const said = async (body: string): Promise<string[]> => {
  const { report } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  expect(report.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return report.diagnostics.filter((d) => d.code === 'mapper/no-semicolon').map((d) => d.message);
};

describe('a missing `;` is told', () => {
  it.each([
    ['attribute m : Real = 2 t;', 'No `;` stands after `attribute m : Real = 2`, so `t;` is read as a declaration of its own. A unit is written in brackets: `2 [t]`.'],
    ['attribute m : Integer = 0x1F;', 'No `;` stands after `attribute m : Integer = 0`, so `x1F;` is read as a declaration of its own. A number is written in decimal digits, with nothing between them.'],
    ['attribute m : Integer = 1_000;', 'No `;` stands after `attribute m : Integer = 1`, so `_000;` is read as a declaration of its own. A number is written in decimal digits, with nothing between them.'],
    ['part a part b;', 'No `;` stands after `part a`, so `part b;` is read as a declaration of its own.'],
    ['part a { attribute g }', 'No `;` stands after `attribute g`.'],
    ['enum def E { red; blue }', 'No `;` stands after `blue`.'],
  ])('%s', async (body, message) => {
    expect(await said(body)).toEqual([message]);
  });
  it('with the place it is missing at', async () => {
    const { report } = await loadModelText('package P {\n  part a\n  part b;\n}', { fileName: 'm.sysml' });
    expect(report.diagnostics.find((d) => d.code === 'mapper/no-semicolon')).toMatchObject({ severity: 'warning', range: { start: { line: 2 } } });
  });
});

describe('and nothing is said', () => {
  it.each([
    'part a; part b { attribute g = 2; }',
    'action j { action k accept S : Real; action l send k; } state s { entry; then s1; state s1; accept S then s1; }',
    'part def Q { doc /* x */ comment /* y */ } calc def C { in x : Real; x + 1.0 } calc def D { in x : Real; x } constraint c { 1 > 0 }',
    'part def Q; connection def CC { end c : Q ref e : Q; end d [1] ref f : Q; end [1] part z : Q; }',
    'action w { if true { } else { } while true { } loop { } until true; }',
  ])('of %s', async (body) => {
    expect(await said(body)).toEqual([]);
  });
});

it('an end may have a feature that crosses to it, and the end is the one after it', async () => {
  const { model } = await loadModelText('package P { part def T; part def U; connection def C { end c : T ref e : U; end d : T; } }', { fileName: 'm.sysml' });
  const ends = model!.children(model!.resolveQualifiedName('P::C')!.id).filter((e) => e.attrs.isEnd === true);
  expect(ends.map((e) => [e.declaredName, model!.typesOf(e.id).map((t) => t.declaredName)])).toEqual([['e', ['U']], ['d', ['T']]]);
});
