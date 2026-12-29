/**
 * An `accept` waits for a transfer that comes (SysML v2 §7.17.8). A run of an action that has none given went on past it, performed
 * what comes after, and called itself complete: `z` was 1 in a design where nothing sends the signal.
 */
import { describe, expect, it } from 'vitest';
import { loadModelText } from '@text/load';
import { runActionFlow } from '../../src/semantics/execute';

const run = async (body: string, store?: Record<string, unknown>): Promise<{ complete: boolean; z: unknown; y: unknown; unread: string }> => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; item def Sig; action ac { attribute z : Integer := 0; attribute y : Integer := 0; ${body} } }`, { fileName: 'm.sysml' });
  const r = runActionFlow(model!, model!.all().find((x) => x.declaredName === 'ac')!.id, store === undefined ? {} : { store });
  return { complete: r.complete, z: r.valueStore.get('z'), y: r.valueStore.get('y'), unread: (r.unread ?? []).join(' | ') };
};
const W = 'action w accept s : Sig;';

describe('an accept in a run of an action', () => {
  it('ends the run there where nothing is known to come, and says what is not told', async () => {
    const r = await run(`${W} then assign z := 1;`);
    expect(r).toMatchObject({ complete: false, z: undefined, y: 0 });
    expect(r.unread).toContain('w: it waits for `s`');
    expect(r.unread).toContain('what `z` is from there on is not told');
  });

  it('is gone past where the caller gives what it waits for', async () => {
    expect(await run(`${W} then assign z := 1;`, { s: 1 })).toMatchObject({ complete: true, z: 1 });
  });

  it('holds up its own branch and what joins it, and not the branch beside it', async () => {
    expect(await run('first start; then fork f; then w1; then a2; action w1 accept s : Sig; then j; action a2; then assign y := 2; then j; join j; then assign z := 1; then done;')).toMatchObject({ complete: false, z: undefined, y: 2 });
  });

  it('holds up what it is written in: an action inside, a branch, a loop', async () => {
    for (const body of [`action i { ${W} }`, `if z == 0 { ${W} }`, `for i in 1..2 { ${W} }`]) {
      expect(await run(`${body} then assign z := 1;`)).toMatchObject({ complete: false, z: undefined });
      expect(await run(`${body} then assign z := 1;`, { s: 1 })).toMatchObject({ complete: true, z: 1 });
    }
  });

  it('does not end for a change that the run does not look for', async () => {
    expect(await run('action w accept when z > 3; then assign z := 1;')).toMatchObject({ complete: false, z: undefined });
  });
});
