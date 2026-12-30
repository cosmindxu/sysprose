/**
 * A step written as a loop or an `if` in the place of one that has steps is not run, for nothing says when those are performed. What they
 * change is then not told, nor what is worked out from it. Drawn models found it told (seed 9710016): the 3 the feature starts with.
 */
import { describe, expect, it } from 'vitest';
import { ModelApi } from '../../src/api/sdk';
import { runActionFlow } from '../../src/semantics';
import { loadModelText } from '../../src/text/load';

describe('a step that redefines another by a loop or an `if`', () => {
  // The steps of the s1 it redefines are its own as well (SysML v2 7.17.2), `assign o := 6` among them, and nothing says when they are performed.
  it.each([
    ['while', 'while g < 2 { assign g := g + 1; }'],
    ['a while that makes no pass', 'while g > 2 { assign g := g + 1; }'],
    ['a while that is not decided', 'while u < 2 { assign g := g + 1; }'],
    ['loop until', 'loop { assign g := g + 1; } until g > 1;'],
    ['for', 'for i in 1..2 { assign g := g + i; }'],
    ['for over a range that is not known', 'for i in 1..u { assign g := g + i; }'],
    ['if', 'if g < 2 { assign g := g + 1; }'],
    ['if and else', 'if g < 2 { assign g := g + 1; } else { assign g := 9; }'],
    ['if that is not decided', 'if u < 2 { assign g := g + 1; }'],
  ])('%s: what it gives, and what is worked out from that, is not told', async (_name, step) => {
    const { model } = await loadModelText(`package P { private import ScalarValues::*; part h { attribute g : Integer := 0; attribute y : Integer := 0; attribute u : Integer;
      action def D0 { action s1 { out o : Integer := 3; assign o := 6; } then action s3 { out o : Integer := 1; assign o := s1.o; } then action s4 { assign y := s3.o; } }
      action ac : D0 { action :>> s1 ${step} } } }`, { fileName: 'm.sysml' });
    const run = runActionFlow(model!, new ModelApi(model!).byName('P::h::ac')!.id);
    expect(['g', 's1.o', 's3.o', 'y'].map((n) => run.valueStore.get(n))).toEqual([undefined, undefined, undefined, undefined]);
    expect(run.unread?.join()).toContain('also has the steps of `P::h::D0::s1`');
  });
});
