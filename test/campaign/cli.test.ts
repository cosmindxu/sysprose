/**
 * Level L7 — the command-line channel.
 *
 * The CLI is how an agent actually reaches the checker, so its CONTRACT is
 * tested, not just its happy path: the exit code an automation branches on, the
 * JSON shape it parses, and the guarantee that an unexpected failure never
 * exits 0 (a silent pass is the one outcome that would let a broken model
 * through).
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const CLI = resolve(process.cwd(), 'scripts/sysml-check.ts');
const FIX = resolve(process.cwd(), 'test/fixtures/agent-authoring');

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], input?: string): Run {
  try {
    const stdout = execFileSync('npx', ['tsx', CLI, ...args], {
      encoding: 'utf8',
      ...(input !== undefined ? { input } : {}),
      stdio: input !== undefined ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

/** The exit code and the last line of what the check says of a package with `body` in it. */
function last(body: string, ...more: string[]): { code: number; line: string } {
  const r = run(['-', ...more], `package P { private import ScalarValues::*; ${body} }`);
  return { code: r.code, line: r.stdout.split('\n').find((l) => l.startsWith('<stdin>: ')) ?? '' };
}

describe('L7 — CLI contract', () => {
  it('exits 0 and says OK for a file with no errors', () => {
    const r = run([`${FIX}/L0-empty-file/fixed.sysml`]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('OK');
  }, 60_000);

  it('exits 1 for a file with errors, naming file, line and column', () => {
    const r = run([`${FIX}/L2-extra-closing-brace/input.sysml`]);
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/input\.sysml:\d+:\d+: error parse\/not-all-input-parsed/);
    expect(r.stdout).toContain('hint:');
  }, 60_000);

  it('exits 2 with usage when given no files', () => {
    const r = run([]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Usage');
  }, 60_000);

  it('exits 2 when a file cannot be read, and checks nothing', () => {
    const r = run([`${FIX}/does-not-exist.sysml`]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('cannot read');
  }, 60_000);

  it('emits a JSON report an agent can parse', () => {
    const r = run([`${FIX}/L4-duplicate-name/input.sysml`, '--json']);
    expect(r.code).toBe(1);
    const parsed = JSON.parse(r.stdout) as {
      ok: boolean;
      files: Array<{
        fileName: string;
        ok: boolean;
        summary: { errors: number };
        diagnostics: Array<{ code: string; range?: { start: { line: number } }; hint?: string }>;
      }>;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.files).toHaveLength(1);
    const [f] = parsed.files;
    expect(f.summary.errors).toBeGreaterThan(0);
    const dup = f.diagnostics.find((d) => d.code === 'validation/duplicate-name');
    expect(dup, 'the duplicate-name finding must be present').toBeDefined();
    expect(dup?.range?.start.line, 'and must carry a line number').toBeGreaterThan(0);
    expect(dup?.hint, 'and a hint').toBeTruthy();
  }, 60_000);

  it('reads from stdin with -', () => {
    const r = run(['-'], 'package P {\n    part def A;\n    part def A;\n}\n');
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('duplicate-name');
  }, 60_000);

  it('does not warn about the extension of a piped source', () => {
    // `<stdin>` was passed as the file NAME, so it failed the extension test
    // and every piped run emitted `import/wrong-extension` — a warning about a
    // file that does not exist, which under --strict also failed the run.
    const r = run(['-', '--strict'], 'package P {\n    part def A;\n}\n');
    expect(r.stdout).not.toContain('wrong-extension');
    expect(r.stdout, 'and the report is still labelled <stdin>').toContain('<stdin>: OK');
    expect(r.code).toBe(0);
  }, 60_000);

  it('says OK only where no constraint is violated and none was left unjudged, and keeps its exit code', () => {
    const met = 'part a { attribute m : Real = 1.0; constraint c { m <= 2.0 } }';
    const violated = 'part b { attribute m : Real = 3.0; constraint c { m <= 2.0 } }';
    const open = 'part d { attribute m : Real; constraint c { m <= 2.0 } }';
    expect(last(met)).toEqual({ code: 0, line: expect.stringMatching(/^<stdin>: OK — 0 error/) });
    expect(last(`${met} ${violated}`)).toEqual({ code: 0, line: expect.stringMatching(/^<stdin>: loads, but 1 constraint violated — 0 error/) });
    expect(last(`${met} ${open}`)).toEqual({ code: 0, line: expect.stringMatching(/^<stdin>: loads, but 1 constraint not judged — 0 error/) });
    expect(last(`${violated} ${violated.replace('part b', 'part e')} ${open}`)).toEqual({ code: 0, line: expect.stringMatching(/^<stdin>: loads, but 2 constraints violated, 1 not judged — 0 error/) });
    expect(last(violated, '--strict')).toEqual({ code: 1, line: expect.stringMatching(/^<stdin>: FAILED, 1 constraint violated — 0 error/) });
    // A part whose port is bound whole has the numbers of the other port.
    const boundWhole = 'port def Pipe { inout attribute dia : Real default = 1.0; } part def Pump { port outlet : Pipe; assert constraint { outlet.dia <= 2.0 } } part pump : Pump; part tank { port inlet : Pipe { inout attribute :>> dia = 5.0; } } bind pump.outlet = tank.inlet;';
    expect(last(boundWhole).line).toMatch(/^<stdin>: loads, but 1 constraint violated — 0 error/);
    // Another wording than "could not be evaluated": two parts that are bound and have a port of their own each, and a choice left open.
    const twoOfOneName = 'port def Pipe { inout attribute dia : Real default = 1.0; } part pump { port outlet : Pipe; assert constraint { outlet.dia <= 2.0 } } part tank { port outlet : Pipe { inout attribute :>> dia = 5.0; } } bind pump = tank;';
    expect(last(twoOfOneName).line).toMatch(/^<stdin>: loads, but 1 constraint not judged — 0 error/);
    const choice = 'part def E; abstract part def Car { variation part engine : E { variant part e4 : E; variant part e6 : E; } variation part gear : E { variant part manual : E; variant part auto : E; } assert constraint { engine == engine::e6 implies gear == gear::auto } } part sport : Car { part :>> engine = engine::e6; }';
    expect(last(choice).line).toMatch(/^<stdin>: loads, but 1 constraint not judged — 0 error/);
    expect(last('part def Tank { attribute level : Real; assert constraint { level <= 5.0 } } part tank : Tank { attribute :>> level = 3.0; }').line).toMatch(
      /^<stdin>: loads, but 1 constraint judged only where a value is given — 0 error/,
    );
    // The language alone was asked: what the design does is told as left out.
    expect(last(violated, '--only', 'language')).toEqual({ code: 0, line: expect.stringMatching(/^<stdin>: OK for language alone — 0 error/) });
  }, 120_000);

  it('counts a constraint once, however many parts it is read in, by the worst of what it comes to', () => {
    const says = (body: string): string => last(body).line.replace(/^<stdin>: | — .*$/g, '');
    const T = (asserts: string): string => `part def T { attribute m : Real; ${asserts} }`;
    const part = (name: string, m: number): string => `part ${name} : T { attribute :>> m = ${m}.0; }`;
    expect(says(`${T('constraint c { m <= 2.0 }')} ${part('a', 3)} ${part('b', 4)} ${part('d', 1)}`)).toBe('loads, but 1 constraint violated');
    // through a binding, where a finding counts the parts and one more names each
    const Q = 'part def T { attribute m : Real default = 1.0; assert constraint c { m <= 2.0 } } part def Q { attribute n : Real default = 1.0; part t : T; bind t.m = n; }';
    expect(says(`${Q} part a : Q { attribute :>> n = 3.0; } part b : Q { attribute :>> n = 4.0; }`)).toBe('loads, but 1 constraint violated');
    // two with no name are two
    expect(says(`${T('constraint { m <= 2.0 } constraint { m >= 5.0 }')} ${part('a', 3)} ${part('b', 4)}`)).toBe('loads, but 2 constraints violated');
    // met in one part, and not judged in the other
    expect(says(`${T('attribute n : Real; constraint c { m <= n }')} part a : T { attribute :>> m = 1.0; attribute :>> n = 2.0; } part b : T { attribute :>> m = 1.0; }`)).toMatch(/^loads, but 1 constraint not judged$/);
  }, 120_000);

  it('checks several files at once and fails if any one fails', () => {
    const r = run([
      `${FIX}/L0-empty-file/fixed.sysml`,
      `${FIX}/L2-extra-closing-brace/input.sysml`,
      '--json',
    ]);
    expect(r.code).toBe(1);
    const parsed = JSON.parse(r.stdout) as { ok: boolean; files: Array<{ ok: boolean }> };
    expect(parsed.files).toHaveLength(2);
    expect(parsed.files[0].ok).toBe(true);
    expect(parsed.files[1].ok).toBe(false);
    expect(parsed.ok).toBe(false);
  }, 90_000);

  it('--strict turns warnings into a failure', () => {
    const clean = run([`${FIX}/L4-value-type-mismatch/input.sysml`]);
    const strict = run([`${FIX}/L4-value-type-mismatch/input.sysml`, '--strict']);
    expect(clean.code, 'warnings alone do not fail by default').toBe(0);
    expect(strict.code, 'but they do with --strict').toBe(1);
  }, 90_000);

  it('--strict stays clean for a string value that happens to contain brackets', () => {
    // Review finding: `"R-UAV-001 [rev A]"` was read as a `[rev A]` unit and
    // failed --strict on a model that was clean before the body scan.
    const dir = mkdtempSync(join(tmpdir(), 'sysprose-cli-'));
    const file = join(dir, 'strings.sysml');
    writeFileSync(file, 'package P { part v { attribute id = "R-UAV-001 [rev A]"; } }\n');
    try {
      const r = run([file, '--strict']);
      expect(r.stdout).not.toContain('unknown-unit');
      expect(r.code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  it('--no-library resolves a forward `:>` and an in-file import', () => {
    // `--no-library` used to be a second-class mode: only the LIBRARY binder
    // re-resolved anything, so a forward reference and an `import Lib::*;`
    // both failed on a file that needs no library at all. The parse binds
    // them itself now, so this checks clean AND stays clean under --strict.
    const dir = mkdtempSync(join(tmpdir(), 'sysprose-cli-'));
    const file = join(dir, 'nolib.sysml');
    writeFileSync(
      file,
      `package Lib { part def Widget; }
package Use {
    import Lib::*;
    part def W2 :> Widget;
    part def Car :> Vehicle;
    part def Vehicle;
}
`,
    );
    try {
      const r = run([file, '--no-library', '--strict']);
      expect(r.stdout).not.toContain('unresolved');
      expect(r.code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90_000);

  it('prints a roll-up\'s `listed:` only when it lists a path (PI-11)', () => {
    // Both instances hold: the roll-up counts them and lists none (it printed `; listed: ` with nothing after it).
    const r = run(
      ['-'],
      [
        'package H {',
        '  part def P { attribute load : ScalarValues::Real default = 1.0; constraint c { load <= 10.0 } }',
        '  part def Q { attribute L : ScalarValues::Real default = 1.0; part p : P; bind p.load = L; }',
        '  part q1 : Q { attribute :>> L = 5.0; }',
        '}',
        '',
      ].join('\n'),
    );
    expect(r.stdout).toContain('instances: 2 (2 hold');
    expect(r.stdout).not.toContain('listed:');
  }, 60_000);

  it('rejects an unknown option rather than ignoring it', () => {
    const r = run([`${FIX}/L0-empty-file/fixed.sysml`, '--wat']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('unknown option');
  }, 60_000);

  it('prints help and exits 0', () => {
    const r = run(['--help']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('Usage');
  }, 60_000);
});
