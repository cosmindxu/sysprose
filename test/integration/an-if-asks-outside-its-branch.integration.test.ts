/**
 * What a branch of an `if` has of its own is not there yet when the condition is asked: `if g != 1 { attribute g := 1; … }` asks the `g`
 * around it. The branch taken is the one the condition gave, though a name in it is another once the branch is entered.
 */
import { expect, it } from 'vitest';
import { loadModelText } from '../../src/text/load';
import { runActionFlow } from '../../src/semantics/execute';

const CASES: [string, string, number][] = [
  ['a name of the branch', 'if g != 1 { attribute g : Integer := 1; assign x := 3; }', 3],
  ['a name of the branch, not taken', 'if g == 1 { attribute g : Integer := 1; assign x := 3; }', 0],
  ['the other branch', 'if g == 1 { attribute g : Integer := 1; assign x := 3; } else { assign x := 4; }', 4],
  ['a name without a value', 'if g != 1 { attribute g : Integer; assign x := 3; }', 3],
  ['after it the name is what it was', 'if g == 0 { attribute g : Integer := 1; } then assign x := g + 20;', 20],
];

/** Not decided so far, and never another value than this. */
const OPEN: [string, string, number][] = [
  ['a name of the other branch', 'if g == 1 { assign x := 3; } else { attribute g : Integer := 1; assign x := g + 6; }', 7],
  ['an `if` in the branch asks the name of the branch', 'if g == 0 { attribute g : Integer := 1; if g == 1 { attribute g : Integer := 2; assign x := g + 3; } }', 5],
  ['an `if` in the branch that is not taken', 'if g == 0 { attribute g : Integer := 1; if g == 0 { assign x := 9; } else { assign x := 8; } }', 8],
];

const run = async (step: string) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; part h { attribute x : Integer := 0; attribute g : Integer := 0;
    action ac { first start; then ${step} then done; } } }`);
  return runActionFlow(model!, model!.all().find((e) => e.declaredName === 'ac')!.id);
};

it.each(CASES)('%s', async (_, step, x) => {
  const r = await run(step);
  // What no step changes is not in the values of the run.
  expect(r.valueStore.get('x') ?? 0).toBe(x);
  expect(r.complete).toBe(true);
});

it.each(OPEN)('%s', async (_, step, x) => {
  const r = await run(step);
  if (r.complete) expect(r.valueStore.get('x')).toBe(x);
  else expect(r.valueStore.get('x')).toBeUndefined();
});

it.each([
  'if k == 1 { assign x := 3; } else { assign x := 4; }',
  'if k == 0 { attribute k : Integer := 9; assign x := 3; } else { assign x := 4; }',
  'if k == 1 { assign x := z; } else { attribute z : Integer := 7; assign x := z; }',
  'if k == 1 action b { assign x := 3; } else action c { assign x := 4; }',
  'if k == 1 and z == 50 { attribute z : Integer := 7; assign x := 3; } else { assign x := 4; }',
])('is not decided where the condition has a name from what the `if` is of: %s', async (step) => {
  const { model } = await loadModelText(`package P { private import ScalarValues::*; action def T { attribute k : Integer := 1; }
    part h { attribute x : Integer := 0; attribute k : Integer := 0; attribute z : Integer := 50; action ac { first start; then action i : T ${step} then done; } } }`);
  const r = runActionFlow(model!, model!.all().find((e) => e.declaredName === 'ac')!.id);
  expect(r.complete).toBe(false);
  expect(r.valueStore.get('x')).toBeUndefined();
});
