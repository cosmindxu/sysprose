/**
 * A name in a guard of a machine definition is what it is where the guard is written. `exhibit state m : M { attribute n = 1; }` has an
 * `n` of its own, which is no `n` that M reads: the walk of `m` read it, reached a state behind `if n == 1` over an `n` of 0, and
 * called one behind an `n` of 1 unreachable. A walk keeps one value per name, so it says that it does not read such a machine.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { reachReport } from '../../src/semantics/mc/explore';
import { runStateMachine } from '../../src/semantics/execute';

const M = (own = ''): string => `state def M { ${own} entry; then a; state a; state b; transition t first a accept go if n == 1 then b; }`;
const load = async (body: string): Promise<any> => (await loadModelText(`package P { private import ScalarValues::*; item def go; ${body} }`, { fileName: 'm.sysml' })).model;
const idOf = (m: any, name: string): string => m.all().find((x: any) => x.declaredName === name && x.attrs.isLibrary !== true).id;
const walk = async (body: string, of = 'm'): Promise<string> => {
  const m = await load(body);
  const r = reachReport(m, { scopeId: idOf(m, of) }).machines[0]!;
  const names = (xs: ReadonlyArray<{ name: string }>): string => xs.map((s) => s.name).join(' ');
  return r.exhaustive ? `reached ${names(r.states.reachable)}; not ${names(r.states.unreachable)}` : r.unsupported.map((u) => u.detail).join(' ');
};

describe('a machine with a value of its own under a name its definition reads', () => {
  it('is not walked with that value', async () => {
    const part = (outer: number, own: number): string => `part def H { attribute n : Integer = ${outer}; ${M()} exhibit state m : M { attribute n : Integer = ${own}; } }`;
    for (const body of [part(0, 1), part(1, 0), `attribute n : Integer = 0; ${M()} part h { exhibit state m : M { attribute n : Integer = 1; } }`]) {
      expect(await walk(body)).toMatch(/P::[Hh]::m::n has the name of P::(H::)?n, which P::(H::)?M reads under it, and is another feature/);
    }
    // The definition itself is walked as before.
    expect(await walk(part(0, 1), 'M')).toBe('reached a; not b');
    const m = await load(part(0, 1));
    expect(runStateMachine(m, idOf(m, 'm'), ['go']).unopened ?? '').toContain('is another feature');
  });

  it('is not walked where an entry or an effect of the definition changes the other one', async () => {
    const D = 'state def M { entry; then a; state a { entry assign n := 1; } state b; }';
    expect(await walk(`part def H { attribute n : Integer := 0; ${D} exhibit state m : M { attribute n : Integer := 0; } }`)).toContain('is another feature');
  });

  it('is walked where the value stands for the one of the definition, or the definition reads no such name', async () => {
    expect(await walk(`${M('attribute n : Integer default 0;')} part h { exhibit state m : M { attribute :>> n = 1; } }`)).toBe('reached a b; not ');
    expect(await walk(`part def H { attribute n : Integer = 1; ${M()} exhibit state m : M { attribute k : Integer = 0; } }`)).toBe('reached a b; not ');
  });
});
