/**
 * No definite word leaves a command while something else in the model could change it. Each model is put through every command that
 * answers the same question, and what is expected is all that may be said for certain, worked out by hand.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { boundsReport, consistencyReport, verifyModel } from '../../src/api/verification';
import { loadZ3 } from '../../src/semantics/smt/z3-bridge';
import { loadModelText } from '../../src/text/load';

beforeAll(async () => { const z3 = await loadZ3(); if (z3.absent) throw new Error('z3 is a devDependency'); }, 60_000);

const short = (name: string): string => name.replace(/::«ConstraintUsage»/g, '').replace(/P::/g, '');

/** All that any command says for certain of the model `body`: `bounds` of these values, and with these numbers `free`. */
async function certain(body: string, { bounds = [], free = [], solve = false }: { bounds?: string[]; free?: string[]; solve?: boolean } = {}): Promise<string[]> {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${body} }`, { fileName: 'm.sysml' });
  if (model === undefined) throw new Error('not loaded');
  const out: string[] = [];
  const say = (command: string, word: string, of: string): void => { if (!['unknown', 'inconclusive'].includes(word)) out.push(`${command}: ${word} ${short(of)}`.trim()); };
  const api = new ModelApi(model);
  for (const c of api.checkConstraints()) {
    say('check', c.result, model.qualifiedName(c.id));
    for (const i of c.instances ?? []) say('check', i.result, `${model.qualifiedName(c.id)} in ${i.context ?? ''}`);
  }
  for (const engine of ['smt', 'literal'] as const) for (const r of (await verifyModel(model, { engine })).results) say(engine, r.claim, r.clause.qualifiedName);
  if (free.length > 0) for (const r of (await verifyModel(model, { engine: 'smt', free })).results) say('free', r.claim, r.clause.qualifiedName);
  for (const withValues of [false, true]) for (const g of (await consistencyReport(model, { withValues })).groups) say(withValues ? 'at values' : 'consistency', g.outcome, g.subject?.typeQualifiedName ?? '');
  for (const measure of bounds) for (const withRequirements of [false, true]) {
    for (const b of (await boundsReport(model, { measure, sense: 'both', withRequirements })).bounds) say(withRequirements ? 'bounds asked' : 'bounds', b.outcome, `${b.sense} ${b.value ?? ''}`);
  }
  if (solve) { const s = api.solveFeasible(); if (s.decided && s.feasible) out.push('solve: feasible'); }
  return out;
}

type Case = [name: string, body: string, right: string[], ask?: Parameters<typeof certain>[1]];
const each = (cases: Case[]): void => { it.each(cases)('%s', async (_name, body, right, ask) => { expect(await certain(body, ask)).toEqual(right); }, 60_000); };

describe('a flow gives what it goes to another value, whatever the ends are', () => {
  each([
    ['between parameters of actions', `action def Sense { out temp : Real = 80.0; } action def Control { in temp : Real default = 20.0; }
      part def Heater { action sense : Sense; action control : Control; flow sense.temp to control.temp; constraint cool { control.temp <= 50.0 } }`, [], { bounds: ['P::Heater::control::temp'] }],
    ['in a connection between its ends', `part def A { out attribute y : Real = 3.0; } part def B { in attribute u : Real default = 1.0; }
      connection def C { end part x : A; end part z : B; flow x.y to z.u; } part def S { part a : A; part b : B; connection c : C connect a to b; constraint d { b.u <= 2.0 } }`, [], { bounds: ['P::S::b::u'] }],
    ['of attributes with attributes in them', `attribute def V { attribute x : Real; } part def A { out attribute v : V { attribute :>> x = 3.0; } } part def B { in attribute v : V { attribute :>> x default = 1.0; } }
      part def S { part a : A; part b : B; flow a.v to b.v; constraint d { b.v.x <= 2.0 } }`, [], { bounds: ['P::S::b::v::x'] }],
    ['of items', `item def V { attribute x : Real; } part def A { out item v : V { attribute :>> x = 3.0; } } part def B { in item v : V { attribute :>> x default = 1.0; } }
      part def S { part a : A; part b : B; flow a.v to b.v; constraint d { b.v.x <= 2.0 } }`, [], { bounds: ['P::S::b::v::x'] }],
    ['from an attribute that is redefined without the word', `part def Tank { attribute y : Real default = 3.0; } part def Pump { attribute z : Real; } part a : Tank; part b : Pump { :>> z = 9.0; } flow from b.z to a.y;
      requirement r { subject s : Tank; require constraint { s.y <= 5.0 } } satisfy r by a;`, ['consistency: consistent Tank'], { bounds: ['P::a::y'] }],
  ]);
  // Both are 9: the flow, and the binding, say no more than the type.
  const same = (joined: string): string => `part def C { attribute x : Real = 9.0; attribute y : Real default = 3.0; } part p0 : C; part p1 : C { attribute :>> y = 9.0; } ${joined}
    requirement r1 { subject s : C; require constraint { s.y >= s.x } } satisfy r1 by p1;`;
  const ALL = ['check: violated r1', 'check: satisfied r1 in p1', 'smt: proved r1 in p1', 'literal: holds-at-values r1 in p1', 'consistency: consistent C', 'at values: consistent C',
    'bounds: optimum min 9', 'bounds: optimum max 9', 'bounds asked: optimum min 9', 'bounds asked: optimum max 9'];
  each([
    ['and says nothing of another of the type', same('flow from p0.x to p1.x;'), ALL, { bounds: ['P::p1::x'] }],
    ['nor does a binding', same('bind p1.x = p0.x;'), ALL, { bounds: ['P::p1::x'] }],
  ]);
});

describe('an assertion that is not read is about the thing whose type, or whose value, it is written in', () => {
  const asks = { bounds: ['P::b2.load'] };
  each([
    ['in the body of the attribute', 'part def Boat { attribute load : Real { assert constraint { load <= 10.0 } } assert constraint { load >= 1.0 } } part b2 : Boat;', [], asks],
    ['in the body of an attribute with a value it breaks', 'part def Boat { attribute load : Real = 20.0 { assert constraint { load <= 10.0 } } } part b2 : Boat;', ['check: violated Boat::load'], asks],
    ['in the body of another attribute', 'part def Boat { attribute load : Real; attribute h { assert constraint { load <= 10.0 } } } part b2 : Boat;', [], asks],
    ['by a chain from the package', 'part def Boat { attribute load : Real; constraint ok { load <= 10.0 } } part b2 : Boat; assert b2.ok;', [], asks],
  ]);
  // Read, it gives the end.
  each([['by a body that is read', 'part def Boat { attribute load : Real; assert constraint { load <= 10.0 } } part b2 : Boat;', ['bounds: unbounded min', 'bounds: optimum max 10', 'bounds asked: unbounded min', 'bounds asked: optimum max 10'], asks]]);
});

describe('what redefines or subsets an asserted constraint is asserted', () => {
  const model = (own: string): string => `part def Boat { attribute load : Real; assert constraint c { load <= 100.0 } } part b2 : Boat { ${own} } requirement r { subject b : Boat; require constraint { b.load >= 20.0 } } satisfy r by b2;`;
  const AT_MOST_10 = ['consistency: inconsistent Boat', 'at values: inconsistent Boat', 'bounds: unbounded min', 'bounds: optimum max 10', 'bounds asked: vacuous min', 'bounds asked: vacuous max'];
  each([
    ['by its own name', model('constraint :>> c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
    ['by another', model('constraint tight redefines c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
    ['as an assertion itself', model('assert constraint :>> c { load <= 10.0 }'), AT_MOST_10, { bounds: ['P::b2.load'] }],
  ]);
});
