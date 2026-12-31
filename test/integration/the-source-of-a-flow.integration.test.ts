/**
 * A flow changes what it is to, never what it is from: the source keeps its value, and so has the end of the flow that is the source.
 * What it is to has its own value or the one that arrives, and when is not said: it is told only where the word is the same with both.
 * What every command says for certain of each model is worked out by hand; what is left out of a list is undecided.
 */
import { describe, expect, it } from 'vitest';
import { type Ask, certain } from '../support/certain';

type Case = [name: string, body: string, right: string[], ask?: Ask];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };

/** What the values alone say of each constraint of `ask`: `check`, and `verify` with both engines. */
const words = (...of: [name: string, holds: boolean][]): string[] => [
  ...of.map(([name, holds]) => `check: ${holds ? 'satisfied' : 'violated'} ask::${name}`),
  ...of.map(([name, holds]) => `smt: ${holds ? 'proved' : 'refuted'} ask::${name}`),
  ...of.map(([name, holds]) => `literal: ${holds ? 'holds-at-values' : 'refuted'} ask::${name}`)];

describe('between two ports of a part', () => {
  const boat = (from: string, to: string): string => `port def Socket { attribute v : Real; } flow def Plug { end supply : Socket; end load : Socket; }
    part def Boat { port out1 : Socket { attribute :>> v ${from}; } port in1 : Socket { attribute :>> v ${to}; } flow w : Plug from out1 to in1; } part cold : Boat;
    part ask { constraint source { cold.out1.v == 13.0 } constraint supply { cold.w.supply.v == 13.0 } constraint less { cold.out1.v <= 5.0 }
      constraint target { cold.in1.v == 28.0 } constraint load { cold.w.load.v == 28.0 } constraint both { cold.out1.v + cold.in1.v >= 30.0 } }`;
  const KEPT: [string, boolean][] = [['source', true], ['supply', true], ['less', false]];
  each([
    ['both with a number', boat('= 13.0', '= 28.0'), words(...KEPT)],
    ['the target by default', boat('= 13.0', 'default = 28.0'), words(...KEPT)],
    // A default gives way where the two are one, and the target is 28 then too.
    ['the source by default', boat('default = 13.0', '= 28.0'), words(...KEPT, ['target', true], ['load', true])],
    ['the same number at both', boat('= 13.0', '= 13.0'), words(...KEPT, ['target', false], ['load', false], ['both', false])],
  ]);
});

describe('between a part and another', () => {
  const S = (wired: string): string => `part def A { out attribute y : Real = 13.0; } part def B { in attribute u : Real = 28.0; out attribute z : Real = u + 1.0; } part def C { in attribute w : Real = 5.0; }
    part def S { part a : A; part b : B; part c : C; ${wired} } part s : S; part ask { constraint a { s.a.y == 13.0 } constraint b { s.b.u == 28.0 } constraint z { s.b.z == 29.0 } constraint w { s.c.w == 5.0 } }`;
  each([
    ['what no flow is to is what it is', S('flow from a.y to b.u;'), words(['a', true], ['w', true])],
    ['the source of one that is the target of another is open', S('flow from a.y to b.u; flow from b.z to c.w;'), words(['a', true])],
    ['each the source of the other: neither is told', S('flow from a.y to b.u; flow from b.u to a.y;'), words(['w', true])],
  ]);
});

describe('what a flow asks of its own two ends', () => {
  const ports = (asked: string, flows: string): string => `port def P { attribute m : Real; } flow def I { end one : P; end two : P; constraint c { ${asked} } }
    part s { port p0 : P { attribute :>> m = 5.5; } port p1 : P { attribute :>> m = 3.5; } port p2 : P { attribute :>> m = 9.0; } ${flows} }`;
  const violated = (...where: string[]): string[] => [...where.map((i) => `check: violated I::c in ${i}`), ...['smt', 'literal'].flatMap((engine) => where.map((i) => `${engine}: refuted I::c in s::${i}`))];
  each([
    ['the same word before and after', ports('one.m + two.m <= 6.0', 'flow i : I from p1 to p0;'), violated('i')],
    ['another word after', ports('one.m + two.m <= 8.0', 'flow i : I from p1 to p0;'), []],
    ['of two flows to one place, with what each brings', ports('one.m + two.m <= 6.0', 'flow i : I from p1 to p0; flow j : I from p2 to p0;'), violated('i', 'j')],
    // The sum over i is 9.0, 7.0 once i has carried, and 12.5 once j has; over j it is never less than 12.5.
    ['of two flows to one place, where one brings another word', ports('one.m + two.m <= 12.0', 'flow i : I from p1 to p0; flow j : I from p2 to p0;'), violated('j')],
  ]);
});
