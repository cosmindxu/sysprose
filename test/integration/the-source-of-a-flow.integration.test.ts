/**
 * A flow changes what it is to, never what it is from: the source keeps its value, and so has the end of the flow that is the source.
 * What it is to has its own value or the one that arrives, and when is not said: it is told only where it is one number all along.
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
    // The target is 28 first and 13 then: nothing goes back into the default of the source.
    ['the source by default', boat('default = 13.0', '= 28.0'), words(...KEPT)],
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
    // The sum is 9.0 first and 7.0 then. Which numbers a target has in a chain of flows is not worked out, so that is left open, too.
    ['the same word before and after', ports('one.m + two.m <= 6.0', 'flow i : I from p1 to p0;'), []],
    ['one number before and after', ports('one.m + two.m <= 6.0', 'flow i : I from p1 to p0;').replace('m = 5.5', 'm = 3.5'), violated('i')],
    ['another word after', ports('one.m + two.m <= 8.0', 'flow i : I from p1 to p0;'), []],
    ['of two flows to one place, with what each brings', ports('one.m + two.m <= 6.0', 'flow i : I from p1 to p0; flow j : I from p2 to p0;'), []],
    ['of two flows to one place, where one brings another word', ports('one.m + two.m <= 12.0', 'flow i : I from p1 to p0; flow j : I from p2 to p0;'), []],
  ]);
});

describe('what a flow is to is open, unless it is one number before and after', () => {
  const TYPES = (from: string, to: string): string => `part def A { out attribute x : Real${from}; attribute twice : Real = x * 2.0; } part def B { in attribute y : Real${to}; } part def S { part a : A; part b : B; flow a.x to b.y; }`;
  const asked = (what: string, by = 's', name = 'r'): string => `requirement ${name} { subject s : S; require constraint { ${what} } } satisfy ${name} by ${by};`;
  const y = { bounds: ['P::s.b.y'], solve: true };
  each([
    // y is 2 first and 5 once the flow has carried: a default at the source is its value, and nothing goes back into it.
    ['the source by its default, the target by a number of the part', `${TYPES(' default = 5.0', '')} part s : S { part :>> b { attribute :>> y = 2.0; } } ${asked('s.b.y <= 3.0')}`, ['consistency: consistent S'], y],
    ['the source keeps its default for what is worked out from it', `${TYPES(' default = 5.0', ' = 2.0')} part s : S; ${asked('s.a.twice >= 9.0')}`,
      ['check: satisfied r', 'smt: proved r', 'literal: holds-at-values r', 'consistency: consistent S']],
    // It is 5 in every S but this one.
    ['one part has another number there', `${TYPES(' = 5.0', ' = 5.0')} part s : S { part :>> b { attribute :>> y = 2.0; } } ${asked('s.b.y >= 4.0')}`, ['check: satisfied r', 'consistency: consistent S'], y],
  ]);
  const chain = (first: string, second: string, third: string): string => `part def A { out attribute x : Real = ${first}; } part def B { inout attribute y : Real default = ${second}; } part def C { in attribute z : Real default = ${third}; }
    part def S { part a : A; part b : B; part c : C; flow a.x to b.y; flow b.y to c.z; } part s : S; ${asked('s.c.z <= 5.0')}`;
  const z = { bounds: ['P::s.c.z'], solve: true };
  each([
    // The second flow may carry the 10 that b has before the first one arrives. With other numbers there is such a design.
    ['through another that has a number of its own first', chain('1.0', '10.0', '1.0'), ['consistency: consistent S'], z],
    ['worked out from what a flow is to', `part def Battery { out attribute v : Real = 12.0; } part def Converter { in attribute vin : Real = 24.0; out attribute vout : Real = vin / 2.0; } part def Radio { in attribute vr : Real = 6.0; }
      part def S { part b : Battery; part c : Converter; part r : Radio; flow b.v to c.vin; flow c.vout to r.vr; } part s : S; ${asked('s.r.vr <= 10.0')}`, ['consistency: consistent S'], { bounds: ['P::s.r.vr'], solve: true }],
    ['of two flows, each to both', `part def A1 { out attribute x : Real = 1.0; } part def A2 { out attribute x : Real = 10.0; } part def T { in attribute t1 : Real default = 1.0; in attribute t2 : Real default = 1.0; }
      part def S { part p : A1; part q : A2; part t : T; flow p.x to t.t1; flow q.x to t.t1; flow q.x to t.t2; flow p.x to t.t2; } part s : S; ${asked('s.t.t1 + s.t.t2 <= 15.0')}`, ['consistency: consistent S'], { bounds: ['P::s.t.t1'], solve: true }],
  ]);
  const holds = (measure: string, n: number): string[] => [...['bounds', 'bounds asked'].flatMap((b) => ['min', 'max'].map((sense) => `${b} ${measure}: optimum ${sense} ${n}`))];
  each([
    ['the same number all along', chain('1.0', '1.0', '1.0'), ['check: satisfied r', 'smt: proved r', 'literal: holds-at-default r', 'consistency: consistent S', 'at values: consistent S', ...holds('s.c.z', 1)], { bounds: ['P::s.c.z'] }],
  ]);
  // What arrives breaks a limit there: that the design is possible is not said.
  each([
    ['a limit at the target that the source cannot meet', `part def A { out attribute x : Real; assert constraint { x >= 2.0 } } part def B { in attribute y : Real; assert constraint { y <= 1.0 } } part def S { part a : A; part b : B; flow a.x to b.y; } part s : S; ${asked('s.b.y >= 0.0')}`, []],
    ['a limit at the target that the number of the source breaks', `part def A { out attribute x : Real = 3.0; } part def B { in attribute y : Real = 1.0; attribute k : Real = 5.0; assert constraint { y <= 2.0 } } part def S { part a : A; part b : B; flow a.x to b.y; } part s : S; ${asked('s.b.k >= 0.0')}`,
      ['check: satisfied B', 'check: satisfied r', 'smt: proved r', 'consistency: consistent S']],
  ]);
});
