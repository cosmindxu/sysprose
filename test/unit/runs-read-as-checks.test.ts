/**
 * A run reads in a part what the checks read there. A binding of a definition carries that definition's own value, and a special of it, or
 * one part, may give another to what the value comes from. The right answers are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { runActionFlow, runStateMachine } from '../../src/semantics';
import { loadModelText } from '../../src/text/load';

/** What the check, the `if` of an action and the guard of a machine say of `relation` in the part h: 'T', 'F', or '-' where they cannot. */
async function asked(beside: string, head: string, relation: string): Promise<{ check: string; action: string; machine: string }> {
  const text = `package P { private import ScalarValues::*; private import ISQ::*; private import SI::*; ${beside} part h${head.replace(/\}\s*$/, '')} constraint k { ${relation} }
    action ac { attribute got : Integer := 0; first start; then if ${relation} { assign got := 1; } else { assign got := 2; } then done; }
    exhibit state st { entry; then a; state a; state yes; state no; transition first a accept go if ${relation} then yes; transition first a accept go if not (${relation}) then no; } } }`;
  const { model, report } = await loadModelText(text, { fileName: 'm.sysml' });
  expect(report.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)).toEqual([]);
  const api = new ModelApi(model!);
  const id = (name: string): string => api.byName(`P::h::${name}`)!.id;
  const word = api.checkConstraints().find((c) => c.id === id('k'))!.result;
  const run = runActionFlow(model!, id('ac'));
  const got = run.unread === undefined ? run.valueStore.get('got') : undefined;
  const last = model!.get(runStateMachine(model!, id('st'), ['go']).visited.at(-1)!)?.declaredName;
  return { check: word === 'satisfied' ? 'T' : word === 'violated' ? 'F' : '-', action: got === 1 ? 'T' : got === 2 ? 'F' : '-', machine: last === 'yes' ? 'T' : last === 'no' ? 'F' : '-' };
}

const A = (equation = 'w == q * 2.0', bind = 'bind t = w;'): string => `part def A { attribute q : Real default = 4.0; attribute w : Real; assert constraint { ${equation} } attribute t : Real; ${bind} } part def B :> A { attribute :>> q = 5.0; }`;
const all = (t: string): object => ({ check: t, action: t, machine: t });

describe('a value that a binding of a definition carries', () => {
  it.each([
    ['in a special that changes what it comes from', A(), ' : B { }', 't == 10', 'T'],
    ['and not the one of the definition', A(), ' : B { }', 't == 8', 'F'],
    ['in one part that changes it', A(), ' : A { attribute :>> q = 5.0; }', 't == 10', 'T'],
    ['in a part that changes nothing', A(), ' : A { }', 't == 8', 'T'],
    ['through two bindings', A(undefined, 'attribute z : Real; bind z = w; bind t = z;'), ' : B { }', 't == 10', 'T'],
    ['the other way round', A(undefined, 'bind w = t;'), ' : B { }', 't == 10', 'T'],
    ['that no decimal is', A('w == q / 3.0'), ' : B { }', 't * 3.0 == 5', 'T'],
    ['in a part below', A(), ' { part b : B; }', 'b.t == 10', 'T'],
    ['in a part below, by a value over it', A(), ' { part b : B; attribute u : Real = b.t; }', 'u == 10', 'T'],
    ['of true or false', 'part def A { attribute q : Real default = 4.0; attribute w : Boolean = q > 4.5; attribute t : Boolean; bind t = w; } part def B :> A { attribute :>> q = 5.0; }', ' : B { }', 't', 'T'],
  ])('%s', async (_name, beside, head, relation, right) => {
    expect(await asked(beside, head, relation)).toEqual(all(right));
  });

  it('with a unit: the run says it cannot where the check says so', async () => {
    const mass = 'part def A { attribute q : MassValue default = 4.0 [kg]; attribute w : MassValue; assert constraint { w == q * 2.0 } attribute t : MassValue; bind t = w; } part def B :> A { attribute :>> q = 5000.0 [g]; }';
    const said = await asked(mass, ' : B { }', 't == 10 [kg]');
    for (const word of Object.values(said)) expect(['T', '-']).toContain(word);
  });
});
