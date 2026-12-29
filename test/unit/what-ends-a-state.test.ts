/**
 * What ends a composite state (SysML v2 §7.18.3): `then done` in its own region, and nothing else. A name marks nothing, and the end of a
 * composite inside it is the end of that one alone.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runStateMachine } from '../../src/semantics/execute';
import { reachReport } from '../../src/semantics/mc/explore';

async function machine(body: string): Promise<{ unreached: string[]; run: (...events: string[]) => (string | undefined)[] }> {
  const text = `package P { item def e1; item def e2; part def H { exhibit state st { entry; then C; ${body} state X; transition first C then X; } } }`;
  const model = (await loadModelText(text, { fileName: 'm.sysml' })).model!;
  const id = model.all().find((x) => x.declaredName === 'st')!.id;
  const m = reachReport(model, { machineId: id } as any).machines[0]!;
  expect(m.exhaustive).toBe(true);
  return {
    unreached: m.states.unreachable.map((s) => s.name!),
    run: (...events) => runStateMachine(model, id, events).activeStates.map((s) => model.get(s)?.declaredName),
  };
}

describe('a composite state is at its end', () => {
  it('not at a state that is only named `final`', async () => {
    const m = await machine('state C { entry; then c1; state c1; state final; state c2; transition first c1 accept e1 then final; transition first final accept e2 then c2; }');
    expect(m.unreached).toEqual(['X']);
    expect(m.run('e1', 'e2')).toEqual(['c2']);
  });

  it('not where a composite inside it is', async () => {
    const inner = 'state D { entry; then d1; state d1; transition first d1 accept e1 then done; }';
    const m = await machine(`state C { entry; then D; ${inner} }`);
    expect(m.unreached).toEqual(['X']);
    expect(m.run('e1')).not.toContain('X');
    // With an end of its own, after the one inside, it is.
    const both = await machine(`state C { entry; then D; ${inner} transition first D then done; }`);
    expect(both.unreached).toEqual([]);
    expect(both.run('e1')).toEqual(['X']);
  });

  it('at `then done` of its own', async () => {
    const m = await machine('state C { entry; then c1; state c1; transition first c1 accept e1 then done; }');
    expect([m.unreached, m.run(), m.run('e1')]).toEqual([[], ['c1'], ['X']]);
  });
});
