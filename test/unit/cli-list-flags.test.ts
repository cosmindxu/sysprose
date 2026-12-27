/** A flag that takes a list and is given twice names both: the second `--free` does not take back what the first released. */
import { describe, expect, it } from 'vitest';
import { flagValue, isArgError, parseArgs } from '../../scripts/lib/args';
import { ALL_COMMANDS } from '../../scripts/lib/sysprose-spec';

const flagsOf = (command: string) => ALL_COMMANDS.find((c) => c.name === command)!.flags;
const valueOf = (command: string, name: string, argv: string[]): string | undefined => {
  const args = parseArgs(argv, flagsOf(command));
  if (isArgError(args)) throw new Error(args.error);
  return flagValue(args, name);
};

describe('a flag given twice', () => {
  it.each(['verify', 'bounds'])('%s --free: both names are released', (command) => {
    expect(valueOf(command, 'free', ['--free', 'P::H::x', '--free=P::H::y'])).toBe('P::H::x,P::H::y');
  });
  it('one value: the last one, as before', () => {
    expect(valueOf('bounds', 'sense', ['--sense', 'min', '--sense', 'max'])).toBe('max');
  });
});
