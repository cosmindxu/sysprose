/**
 * THE WAY BACK, over all commands at once: a question about one part that reads what is said of another part of its type is asked again
 * without that, and with all of it (src/semantics/asked-back.ts). Every answer is worked out by hand from the text of the model.
 *
 * Two E's: p says something of its own, and p2 nothing. Where E gives y a value by an equation, both were read by the numbers of E, and
 * every question about p2 was undecided for what p says.
 */
import { describe, expect, it } from 'vitest';
import { boundsReport, consistencyReport, refinementReport, verifyModel } from '../../src/api/verification';
import type { Model } from '../../src/core';
import { loadModelText } from '../../src/text/load';

const load = async (body: string): Promise<Model> => (await loadModelText(`package P { private import ScalarValues::*; private import NumericalFunctions::sum; ${body} }`)).model!;
const design = (p: string, asks: string): string => `part def E { attribute x : Real; attribute y : Real; assert constraint { y == 2.0 } }
  part def S { part p : E { ${p} } part p2 : E; } part s : S; requirement o { subject s : S; require constraint { ${asks} } } satisfy o by s;
  requirement c { subject e : E; require constraint { e.y <= 3.0 } } satisfy c by s.p2;`;
const OF_P = 'assert constraint { y - x <= 6.5 }';
const NEVER = 'assert constraint { y >= 3.0 }';

describe('what is said of another part alone', () => {
  it.each([
    // y is 2, whatever p says of its x.
    ['a proof does not rest on it', design(OF_P, 's.p2.y <= 5.0'), 'proved', 'consistent', [2, 2], 'refined'],
    ['a refutation is one with it too', design(OF_P, 's.p2.y <= 1.5'), 'refuted', 'inconsistent', ['vacuous', 'vacuous'], 'not-refined'],
    // The x of p2 can be anything: 4 has 6, and -4 has -2.
    ['what is open stays open', design(OF_P, 's.p2.y + s.p2.x <= 1.5'), 'inconclusive', 'consistent', [2, 2], 'not-refined'],
    // There can be no such p, and so no s: that y is 2 and not at most 1.5 needs no p, and a design beside it is not found.
    ['with a p there can be none of, a proof is one', design(NEVER, 's.p2.y <= 5.0'), 'proved', 'inconclusive', ['vacuous', 'vacuous'], 'refined'],
    ['and a refutation is none', design(NEVER, 's.p2.y <= 1.5'), 'inconclusive', 'inconsistent', ['vacuous', 'vacuous'], 'inconclusive'],
  ])('%s', async (_name, says, word, set, ends, refines) => {
    const { results } = await verifyModel(await load(says), { engine: 'smt' });
    expect(results.filter((r) => r.requirement?.qualifiedName.startsWith('P::o')).map((r) => r.claim)).toEqual([word]);
    for (const withValues of [false, true]) {
      const { groups } = await consistencyReport(await load(says), { withValues });
      expect(groups.find((g) => g.subject!.typeQualifiedName === 'P::S')!.outcome).toBe(set);
    }
    const { bounds } = await boundsReport(await load(says), { measure: 's.p2.y', sense: 'both', withRequirements: true });
    expect(bounds.map((b) => b.value ?? b.outcome)).toEqual(ends);
    expect((await refinementReport(await load(says), {})).groups.map((g) => g.outcome)).toEqual([refines]);
  }, 60_000);

  it('and the answer names it', async () => {
    const { results } = await verifyModel(await load(design(OF_P, 's.p2.y <= 5.0')), { engine: 'smt' });
    expect(results[0]!.detail).toContain('`y - x <= 6.5` of P::S::p is said of another part alone, and the answer does not rest on it');
  }, 60_000);

  it('nor does a relation of another part that is not read leave this one open', async () => {
    // The g of s1 is bound to the x of its r, which is its w: that is not read, and says nothing of s2.
    const m = 'item def W { attribute x : Real default = 2.0; } part def S { attribute g : Real = 1.0; item w : W { attribute :>> x = 3.0; } ref item r : W = w; } part s1 : S { bind r.x = g; } part s2 : S;';
    const { results } = await verifyModel(await load(`${m} constraint one { s1.w.x <= 2.0 } constraint low { s2.w.x <= 1.0 } constraint high { s2.r.x >= 3.0 }`), { engine: 'smt' });
    expect(Object.fromEntries(results.map((r) => [r.clause.qualifiedName, r.claim]))).toEqual({ 'P::one': 'inconclusive', 'P::low': 'refuted', 'P::high': 'proved' });
  }, 60_000);

  it('but one that is not read and names this one does', async () => {
    // What s1 says of the x of s2 is not known: it may be 9, and then there is no such design.
    const m = 'item def W { attribute x : Real default = 2.0; } part def S { item w : W; ref item r : W = w; } part s2 : S;';
    for (const name of ['w', 'r']) {
      const { results } = await verifyModel(await load(`${m} part s1 : S { attribute h : Real; assert constraint { s2.${name}.x == h.foo(3) } } constraint low { s2.w.x <= 3.0 }`), { engine: 'smt' });
      expect(results.map((r) => r.claim)).toEqual(['inconclusive']);
    }
  }, 60_000);

  it('and a requirement in another is asked under what that one assumes, with all that is said of the part', async () => {
    // The b of p is at most 4: what r assumes is never so, and so q asks nothing.
    const m = `part def E { attribute a : Real; attribute b : Real; assert constraint { b <= 6.0 } } part p : E { assert constraint { b <= 4.0 } }
      requirement r { subject e : E; assume constraint { e.b >= 5.0 } requirement q { require constraint { e.a <= 0.5 } } } satisfy r by p;`;
    const { results } = await verifyModel(await load(m), { engine: 'smt' });
    expect(results.map((r) => `${r.clause.qualifiedName} ${r.claim}`)).toContain('P::r::q::«ConstraintUsage» in P::p vacuous');
  }, 60_000);
});

describe('what is read through a reference that is not followed', () => {
  // Which of the two r is hangs on n, which nobody gives. Each says that its v is 1, and so does r of itself; its w is 6 by its type.
  const boat = (said: string): string => `part def L { attribute v : Real; attribute w : Real = 6.0; }
    part def Boat { attribute n : Real; part lamp : L { assert constraint { v == 1.0 } } part two : L { assert constraint { v == 1.0 } } ref part r : L = if n > 2.0 ? lamp else two${said} }`;
  const asks = (relation: string): string => `requirement one { subject b : Boat; require constraint { ${relation} } }`;
  const wordOf = async (says: string): Promise<string[]> => (await verifyModel(await load(says), { engine: 'smt' })).results.map((r) => r.claim);
  const setsOf = async (says: string, withValues: boolean): Promise<string[]> => (await consistencyReport(await load(says), { withValues })).groups.map((g) => g.outcome);

  it('what its own body and its type fix it has, whichever thing it is', async () => {
    const body = boat(' { attribute :>> v = 1.0; }');
    expect(await wordOf(`${body} ${asks('b.r.v <= 2.0')}`)).toEqual(['proved']);
    expect(await wordOf(`${body} ${asks('b.r.v >= 2.0')}`)).toEqual(['refuted']);
    expect(await wordOf(`${boat(';')} ${asks('b.r.w >= 5.0')}`)).toEqual(['proved']);
    expect(await setsOf(`${body} ${asks('b.r.v >= 2.0')}`, true)).toEqual(['inconsistent']);
    const { results } = await verifyModel(await load(`${body} ${asks('b.r.v <= 2.0')}`), { engine: 'smt' });
    expect(results[0]!.detail).toContain('is not followed, and the answer is the same whichever it is');
  }, 60_000);

  it('but once its number is let go of, a design found is none: the thing it is says more', async () => {
    // Of both v is 1: there is no r with 2.
    expect(await setsOf(`${boat(' { attribute :>> v = 1.0; }')} ${asks('b.r.v >= 2.0')}`, false)).toEqual(['inconclusive']);
  }, 60_000);

  it('and what neither fixes is not read', async () => {
    expect(await wordOf(`${boat(';')} ${asks('b.r.v <= 2.0')}`)).toEqual(['inconclusive']);
  }, 60_000);
});

it('a relation of a type that is proved so rests on a default no less, where the place that has another value is the one put aside', async () => {
  // i joins 3.5 to 7. What J works out from its ends is not read there, `one` having another name, so its own row is undecided.
  const { results } = await verifyModel(await load(`port def E { attribute m : Real default = 7.0; }
    interface def I { end one : E; end two : E; attribute both : Real = one.m + two.m; constraint c { both <= 20.0 } }
    interface def J :> I { end onex : E; end twox : E; constraint e { twox.m == onex.m } }
    part s { port p : E; port q : E { attribute :>> m = 3.5; } interface i : J { end onex ::> q; end twox ::> p; } constraint o { i.both > 1.0 } }`), { engine: 'smt' });
  expect(results.filter((r) => r.clause.qualifiedName.startsWith('P::J::e')).map((r) => [r.clause.qualifiedName, r.claim])).toEqual([['P::J::e', 'holds-at-default'], ['P::J::e in P::s::i', 'inconclusive']]);
}, 60_000);
