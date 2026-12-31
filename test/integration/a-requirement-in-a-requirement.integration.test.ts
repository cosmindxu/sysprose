/**
 * What is required in a requirement is asked only where that one's assumption holds, however deep it is written: where it does not, nothing
 * is asked, at the values of the model as of every design. And a requirement that is not read holds back what `bounds` finds with the
 * requirements. What every command says for certain of each model is worked out by hand; what is left out of a list is undecided.
 */
import { describe, expect, it } from 'vitest';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };

describe('what is in a requirement is asked only under its assumption', () => {
  /** Of each E by its own numbers, of which the b is not 4.5 unless told so: nothing is asked of its a then. */
  const asked = (b: string, inner: string, by = ''): string => `part def E { attribute a : Real = 4.5; attribute b : Real = ${b}; }
    requirement def Cap { attribute x : Real; attribute top : Real; assume constraint { x >= 3.0 } require constraint { x >= top } }
    requirement r { subject e : E; assume constraint { e.b == 4.5 } ${inner} } ${by}`;
  const OF_CAP = 'requirement q : Cap { attribute :>> x = e.a; attribute :>> top = 5.0; }';
  /** `check` tells of each condition whether it is so; what is required is judged by `verify`, where it is asked for and by the outer one. */
  const said = (word: 'vacuous' | 'refuted', at = 'r::q', checks = ['satisfied Cap in q', 'violated Cap in q']): string[] => [
    ...[...checks, 'violated Cap in r', `${word === 'refuted' ? 'satisfied' : 'violated'} r`].map((c) => `check: ${c}`),
    ...['smt', 'literal'].flatMap((engine) => [`${engine}: ${word} Cap in ${at}`, `${engine}: ${word} Cap in r`])];
  each([
    ['of a definition', asked('0.5', OF_CAP), [...said('vacuous'), 'consistency: consistent E']],
    ['of a definition, of a part that is said to meet it', asked('0.5', OF_CAP, 'part e1 : E; satisfy r by e1;'), said('vacuous', 'r::q', [])],
    ['of a definition, two deep', asked('0.5', `requirement m { ${OF_CAP} }`), [...said('vacuous', 'r::m::q'), 'consistency: consistent E']],
    ['and it is asked where that holds', asked('4.5', OF_CAP), [...said('refuted'), 'consistency: consistent E', 'at values: inconsistent E']],
  ]);
});

describe('a requirement that is not read', () => {
  const E = 'part def W { attribute m : Real; assert constraint { m >= 3.0 } } part def E { attribute b : Real default = 0.0; part w : W[1..3]; }';
  const ALONE = ['bounds E::b: optimum min 0', 'bounds E::b: optimum max 0'];
  each([
    ['holds back an end that it may move', `${E} requirement r { subject e : E; require constraint { sum(e.w.m) <= 2.0 } }`, ALONE, { bounds: ['P::E::b'] }],
    ['also in another', `${E} requirement r { subject e : E; requirement q { require constraint { sum(e.w.m) <= 2.0 } } }`, ALONE, { bounds: ['P::E::b'] }],
    ['by a condition of a definition', `${E} constraint def K { in u : Real; in v : Real; u <= v } requirement r { subject e : E; requirement q { require constraint : K { in u = sum(e.w.m); in v = 2.0; } } }`, ALONE, { bounds: ['P::E::b'] }],
  ]);
});

describe('an inner requirement that a `satisfy` names by its path is asked by itself', () => {
  // The v of the one there is is 1, 5 is asked, and the assumption of the outer one, m <= 10, is false for it.
  const V = 'part def V { attribute m : Real; attribute v : Real; } part one : V { attribute :>> m = 20.0; attribute :>> v = 1.0; }';
  const outer = (inner: string): string => `requirement outer { subject u : V; assume constraint { u.m <= 10.0 } requirement inner { ${inner} } }`;
  const refused = ['check', 'smt', 'literal'].map((by) => `${by}: ${by === 'check' ? 'violated' : 'refuted'} outer::inner in one`);
  it.each([
    ['with the subject of the outer one', outer('require constraint { u.v >= 5.0 }')],
    ['with that one as its own', outer('subject w : V = u; require constraint { w.v >= 5.0 }')],
  ])('%s', async (_name, requirement) => {
    const alone = await certain(`${V} ${requirement} satisfy outer.inner by one;`);
    expect(alone.filter((word) => / outer::inner in one$/.test(word))).toEqual(refused);
    // Asked through the outer one, it is asked under the assumption of that.
    const through = await certain(`${V} ${requirement} satisfy outer by one;`);
    expect(through.filter((word) => /^(?:smt|literal): .* outer::inner in one$/.test(word)).every((word) => / vacuous /.test(word))).toBe(true);
  }, 60_000);
});
