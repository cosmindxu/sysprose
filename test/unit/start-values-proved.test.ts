/**
 * `attribute n : Integer := 0;` says what `n` starts with, not what it is. Where a behaviour of the model assigns it, `n <= 1` was
 * "proved" of the design and the command ended with 0. What is false at the start stays refuted, and a start value that nothing
 * assigns stays the value.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { verifyModel } from '../../src/api/verification';

const machine = (effect: string): string => `exhibit state st { entry; then a; state a; state b; transition t1 first a accept go do ${effect} then b; }`;
const H = (body: string, start = ':= 0'): string => `part def H { attribute n : Integer ${start}; ${body} }`;
const about = (relation = 's.n <= 1', subject = 'x'): string =>
  `requirement def R { subject s : H; require constraint { ${relation} } } ${subject === 'x' ? 'part x : H;' : ''} requirement r : R { subject s = ${subject}; } satisfy r by ${subject};`;

const judge = async (body: string): Promise<string[]> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; item def go; ${body} }`, { fileName: 'm.sysml' });
  const out: string[] = [];
  for (const engine of ['literal', 'smt'] as const) {
    const r = await verifyModel(model!, { engine });
    out.push(`${r.exitCode} ${r.results.map((x) => x.claim).join()}`);
  }
  return out;
};

describe('a value a feature only starts with', () => {
  const changed: Record<string, string> = {
    'the effect of a transition': H(machine('assign n := 5')) + about(),
    'an entry action': H('exhibit state st { entry; then a; state a { entry assign n := 5; } }') + about(),
    'an action the part performs': H('perform action act { assign n := 5; }') + about(),
    'an action by its definition, over a parameter': 'action def A { inout y : Integer; assign y := 5; } ' + H('perform action act : A { inout y = n; }') + about(),
    'a machine by its definition': H('state def K { entry; then a; state a { entry assign n := 5; } } exhibit state k : K;') + about(),
    'a machine of a more special part, for an inherited value': `part def B { attribute n : Integer := 0; } part def H :> B { ${machine('assign n := 5')} } ` + about(),
    'a flow': H('attribute o : Integer = 5; flow from o to n;') + about(),
    'something beside the part, by a path': H('') + 'part o { part x : H; perform action far { assign x.n := 5; } } ' + about('s.n <= 1', 'o.x'),
  };
  for (const [what, body] of Object.entries(changed)) {
    it(`is not proved to stay where ${what} assigns it`, async () => {
      expect(await judge(body)).toEqual(['2 inconclusive', '2 inconclusive']);
    });
  }

  it('is not proved to stay for what is worked out from it, or under an assumption on it', async () => {
    const set = machine('assign n := 5');
    expect(await judge(H(`attribute m : Integer = n + 1; ${set}`) + about('s.m <= 1'))).toEqual(['2 inconclusive', '2 inconclusive']);
    expect(await judge(H(`attribute k : Integer = 1; ${set}`) + about('s.k + s.n <= 2').replace('require', 'assume constraint { s.n <= 1 } require'))).toEqual(['2 inconclusive', '2 inconclusive']);
  });

  it('is named, with what assigns it', async () => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; item def go; ${changed['the effect of a transition']} }`, { fileName: 'm.sysml' });
    const [row] = (await verifyModel(model!, { engine: 'smt' })).results;
    expect(row!.detail).toContain('`P::H::n` only starts with the value it is given');
    expect(row!.detail).toContain('`P::H::st` gives it another while it runs');
  });

  it('refutes where it is false at the start', async () => {
    expect(await judge(H(machine('assign n := 0'), ':= 3') + about())).toEqual(['1 refuted', '1 refuted']);
  });

  const kept: Record<string, string> = {
    'another value is assigned': H(`attribute k : Integer := 0; ${machine('assign k := 5')}`) + about(),
    'the value is bound': H(`attribute k : Integer := 0; ${machine('assign k := 5')}`, '= 0') + about(),
    'an action assigns one of its own under the name': H('perform action act { attribute n : Integer := 0; assign n := 5; }') + about(),
    'a definition beside it assigns its own': `part def Z { attribute n : Integer := 0; ${machine('assign n := 5')} } ` + H('') + about(),
    'the statement reads another': H(`attribute c : Integer = 1; ${machine('assign n := 5')}`) + about('s.c <= 1'),
  };
  for (const [what, body] of Object.entries(kept)) {
    it(`is the value where ${what}`, async () => {
      expect(await judge(body)).toEqual(['0 holds-at-values', '0 proved']);
    });
  }
});
