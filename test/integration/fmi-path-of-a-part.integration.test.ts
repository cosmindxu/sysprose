/** `attribute :>> tire.moment = 200;` gives a value to the tire. The block that has the tire has no `moment`, so its FMU lists none. */
import { expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { fmiVariablesOf } from '../../src/interop/fmi/model-description';

const listed = async (text: string, block: string): Promise<string[]> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; ${text} }`);
  return fmiVariablesOf(model!, model!.all().find((e) => e.declaredName === block)!.id).map((v) => `${v.name}=${v.start}`);
};

it('leaves out what a path gives a part, where the part states a default of its own', async () => {
  const text = `part def Tire { attribute moment : Real; } part vehicle { attribute mass : Real = 9.0; part tire : Tire { :>> moment default 300.0; } }
    part compact :> vehicle { attribute :>> tire.moment = 200.0; } part nested :> vehicle { part :>> tire { :>> moment = 200.0; } }`;
  expect(await listed(text, 'compact')).toEqual(['mass=9']);
  expect(await listed(text, 'nested')).toEqual(['mass=9']);
});

it('leaves it out where the path is not followed, and keeps the value of the block under its own name', async () => {
  const text = `part def M { attribute s : Real; } part simple : M; part whole : M { part subs : M[*]; }
    part car : M :> whole { part ps : M[*] :>> subs; part engine :> simple, ps { } }
    part one :> car { attribute :>> s = 1000.0; part :>> engine { } attribute :>> engine.s = 100.0; }`;
  expect(await listed(text, 'one')).toEqual(['s=1000']);
});

it.each([
  ['a feature of a package', 'attribute pm : Real; part v { attribute m :>> pm = 3.0; }', ['m=3']],
  ['a feature of what it references', 'part def E { attribute m : Real; } part e : E; part v ::> e { attribute :>> m = 3.0; }', ['m=3']],
  ['one of the block beside a path', 'part def T { attribute q : Real; } part def A { attribute m : Real; part t : T; } part v : A { attribute :>> m, t.q = 3.0; }', ['m=3']],
  ['a path with a name of its own', 'part def T { attribute q : Real; } part def A { part t : T; } part v : A { attribute z : Real :>> t.q = 3.0; }', ['z=3']],
])('keeps %s', async (_, text, variables) => {
  expect(await listed(text, 'v')).toEqual(variables);
});

it('lists it for the part it is of', async () => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; item def Fuel { attribute fm : Real; } part def Tank { ref item fuel : Fuel { attribute :>> fm; } }
    part v { part tank : Tank { ref item :>> fuel { } attribute :>> fuel.fm = 50.0; } } }`);
  const tank = model!.all().find((e) => e.declaredName === 'tank')!;
  const fuel = model!.children(tank.id).find((e) => e.eClass === 'ItemUsage')!;
  expect(fmiVariablesOf(model!, tank.id)).toEqual([]);
  expect(fmiVariablesOf(model!, fuel.id).map((v) => `${v.name}=${v.start}`)).toEqual(['fm=50']);
});
