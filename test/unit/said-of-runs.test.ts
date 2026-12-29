/** What is said beside a run: the values it shows, why a machine is not run, and a warning over an assignment that declares nothing. */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { checkText } from '@text/check';
import { simulationReport } from '../../src/api/analytics';
import { simulateStateMachine } from '../../src/semantics/simulate';

const D = 'state def D { entry; then a; state a; state b; transition t first a accept go then b; }';
const run = async (body: string): Promise<{ message: string; values: string[] }> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; item def go; ${body} }`, { fileName: 'm.sysml' });
  const r = simulationReport(model!, 'P::h::st');
  return { message: r.message, values: Object.keys(r.trace?.samples.at(-1)?.values ?? {}) };
};

describe('what is said beside a run', () => {
  it('shows the values of the machine, and none of an annotation in it', async () => {
    expect((await run('part h { exhibit state st { @PropertyPattern { p = "state b"; } attribute n : Integer := 0; entry; then a; state a; state b; transition t first a accept go then b; } }')).values).toEqual(['n']);
  });

  it('says of a machine whose states have their steps from a definition why it is not run', async () => {
    const r = await run(`${D} part h { exhibit state st { entry; then s; state s : D; } }`);
    expect(r.message).toContain('its state `P::h::st::s` has those of `P::D`');
    expect(r.message).not.toContain('nothing to simulate');
  });

  it('warns of no name conflict where a step only assigns the inherited feature', async () => {
    const codes = async (step: string): Promise<string[]> =>
      (await checkText(`package P { private import ScalarValues::*; action def F { action s1 { out o : Integer; } } action ac : F { action :>> s1 { ${step} } } }`, { fileName: 'm.sysml' })).diagnostics.map((d) => d.code ?? '');
    expect(await codes('assign o := 5;')).not.toContain('validation/inherited-name-conflict');
    expect(await codes('attribute o : Integer;')).toContain('validation/inherited-name-conflict');
  });
});

describe('the end of a machine', () => {
  it('has the name it is written with, where a simulation says what is active', async () => {
    const { model } = await loadModelText('package P { item def stop; state def M { entry; then a; state a; transition first a accept stop then done; } }', { fileName: 'm.sysml' });
    const run = simulateStateMachine(model!, model!.all().find((e) => e.declaredName === 'M')!.id, [{ event: 'stop' }]);
    expect(run.samples.map((s) => s.activeStateNames)).toEqual([['a'], ['done']]);
  });
});
