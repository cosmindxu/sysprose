/**
 * The diagnostic-code catalogue and its documentation must not drift.
 *
 * `docs/DIAGNOSTIC-CODES.md` is what an AI agent reads to understand a `code`
 * it received. A code that exists but is undocumented is a dead end for the
 * agent; a documented code that no longer exists is a lie. Both fail here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DIAGNOSTIC_CODES, diagnosticCode, isKnownCode, renderHint } from '@text/index';
import {
  GUARD_UNDETERMINED_CODE,
  VERIFICATION_CODES,
  VERIFICATION_ERROR_CODES,
  VERIFICATION_WARNING_CODES,
} from '@api/index';
import type { UndeterminedGuardRow } from '@api/index';
import { CHECK_META_CODES } from '../../src/ui/checks';
import { RULES_BY_ID, validate } from '@validation/index';
import { loadModelText } from '@text/load';
import { parseModel } from '@text/index';

const DOC = readFileSync(resolve(process.cwd(), 'docs/DIAGNOSTIC-CODES.md'), 'utf8');
const documented = new Set([...DOC.matchAll(/^### `([^`]+)`$/gm)].map((m) => m[1]));

// `sysprose variability` raises its own `verification/variability-*` codes from
// src/semantics/variability.ts, not from the api lane compared below; their
// severities are pinned against the catalogue in test/unit/semantics.variability.test.ts.
const VARIABILITY_LANE = (code: string): boolean => code.startsWith('verification/variability-');

describe('diagnostic-code catalogue', () => {
  it('documents every code it defines', () => {
    const missing = DIAGNOSTIC_CODES.map((c) => c.code).filter((c) => !documented.has(c));
    expect(
      missing,
      `codes missing from docs/DIAGNOSTIC-CODES.md — run \`npm run codes\`:\n${missing.join('\n')}`,
    ).toEqual([]);
    // A code's section is a render of these two fields, not a second copy of
    // them: a `when`/`hint` reworded here and not regenerated would leave the
    // document telling an agent something the tool no longer says. Split on the
    // `### ` heading and key each section by the code in that heading.
    const sections = new Map(
      DOC.split(/^### /m)
        .slice(1)
        .map((s) => [s.slice(1, s.indexOf('`', 1)), s.slice(s.indexOf('`', 1) + 1)]),
    );
    for (const c of DIAGNOSTIC_CODES) {
      const body = sections.get(c.code);
      expect(body, `${c.code} has no section in docs/DIAGNOSTIC-CODES.md — run \`npm run codes\``).toBeDefined();
      expect(body, `${c.code}'s "when" is not in the document verbatim — run \`npm run codes\``).toContain(c.when);
      expect(body, `${c.code}'s hint is not in the document verbatim — run \`npm run codes\``).toContain(c.hint);
    }
  });

  it('defines every code it documents', () => {
    const stale = [...documented].filter((c) => !isKnownCode(c));
    expect(stale, `documented codes that no longer exist:\n${stale.join('\n')}`).toEqual([]);
  });

  it('gives every code a family, a severity, a trigger and a hint', () => {
    for (const c of DIAGNOSTIC_CODES) {
      expect(c.code, `${c.code} must be <family>/<slug>`).toMatch(/^[a-z]+\/[a-z-]+$/);
      expect(['error', 'warning', 'info']).toContain(c.severity);
      expect(c.when.length, `${c.code} has no trigger description`).toBeGreaterThan(10);
      expect(c.hint.length, `${c.code} has no hint`).toBeGreaterThan(10);
    }
  });

  it('catalogues the parallel-state transition rule under validation/', () => {
    const c = diagnosticCode('validation/transition-in-parallel-state');
    expect(c, 'the new rule has no catalogue entry').toBeDefined();
    expect(c!.source).toBe('validation');
    expect(c!.severity).toBe('error');
    expect(c!.when).toContain('§7.18.2');
  });

  it('explains every `verification/*` code the tool names to a reader', () => {
    // The verification lane states its contracts over CODE STRINGS —
    // `ALLOW_INCONCLUSIVE_CODES` is the scope of `--allow-inconclusive`, and
    // `verify --help`, docs/CLI-REFERENCE.md and docs/USER-GUIDE.md all print
    // those strings and tell the reader to look them up here. Nothing used to
    // enforce that they could be: `verification/timeout` was named in four
    // shipped surfaces and was in no catalogue entry, and the only thing
    // stopping the next engine from adding a fifth such code was somebody
    // remembering. A code a person is shown is a code the catalogue explains,
    // whether or not an engine can reach it yet.
    expect(VERIFICATION_CODES.size, 'the verification lane stopped naming any code').toBeGreaterThan(4);
    const missing = [...VERIFICATION_CODES].filter((c) => !isKnownCode(c));
    expect(
      missing,
      `named in source but absent from the catalogue — add the entry in src/text/langium/diagnostic-codes.ts:\n${missing.join('\n')}`,
    ).toEqual([]);
  });

  it('agrees with the verification lane about which of its codes are errors', () => {
    // `src/api/verification.ts` keeps its own set of the `verification/*` codes
    // it raises as ERRORS rather than as info lines, because `src/api` imports
    // nothing from `src/text` and one severity lookup is not a reason to open
    // that edge. A second copy nothing compares is a copy that drifts: a
    // catalogue edit would leave the emitted diagnostic at `error` while
    // docs/DIAGNOSTIC-CODES.md printed `info`, and a consumer filtering on
    // severity would read the loudest verdict in a run at the same level as
    // "this construct is outside the fragment". This is the comparison.
    const catalogueErrors = DIAGNOSTIC_CODES.filter(
      (c) => c.code.startsWith('verification/') && !VARIABILITY_LANE(c.code) && c.severity === 'error',
    )
      .map((c) => c.code)
      .sort();
    expect([...VERIFICATION_ERROR_CODES].sort(), 'the runtime severity and the catalogue disagree').toEqual(
      catalogueErrors,
    );
    // Both sides non-empty, or the equality holds over two empty sets.
    expect(catalogueErrors.length, 'the lane stopped raising anything as an error').toBeGreaterThan(0);
    // The middle level, bound the same way. A finding about the MODEL that is
    // not a refutation — an unreachable state, a dead transition — is a warning:
    // filing it as info would put it beside "this construct is outside the
    // fragment", which is the tool talking about itself.
    const catalogueWarnings = DIAGNOSTIC_CODES.filter(
      (c) => c.code.startsWith('verification/') && !VARIABILITY_LANE(c.code) && c.severity === 'warning',
    )
      .map((c) => c.code)
      .sort();
    expect(
      [...VERIFICATION_WARNING_CODES].sort(),
      'the runtime severity and the catalogue disagree about the warnings',
    ).toEqual(catalogueWarnings);
    // Both sides non-empty here too, or a lane that downgraded every finding to
    // info while emptying `BEHAVIOUR_WARNING_CODES` would pass this vacuously.
    expect(catalogueWarnings.length, 'the lane stopped raising anything as a warning').toBeGreaterThan(0);
    // And every other verification code is an info line — the reading rule the
    // catalogue states in prose, asserted.
    for (const c of DIAGNOSTIC_CODES) {
      if (!c.code.startsWith('verification/') || VARIABILITY_LANE(c.code)) continue;
      if (VERIFICATION_ERROR_CODES.has(c.code) || VERIFICATION_WARNING_CODES.has(c.code)) continue;
      expect(c.severity, `${c.code} is neither an error, a warning, nor an info line`).toBe('info');
    }
  });

  it('the behaviour engine’s newest row is nameable from the in-process API', () => {
    // §3.8 calls the in-process API a first-class surface in those words, and a
    // consumer that can read `MachineReach.undeterminedGuards` but cannot name
    // its element type or branch on its code without hardcoding a string has
    // half a surface. The type-only import above is the pin for the type: it is
    // erased at runtime and checked by `npm run typecheck`.
    expect(GUARD_UNDETERMINED_CODE).toBe('verification/guard-undetermined');
    expect(VERIFICATION_WARNING_CODES.has(GUARD_UNDETERMINED_CODE)).toBe(true);
    const row: UndeterminedGuardRow = {
      transition: { id: 'x', name: '', qualifiedName: 'x', from: null, to: null, label: '' },
      guard: 'mode == 3',
      unresolved: ['mode'],
    };
    expect(row.unresolved).toEqual(['mode']);
  });

  it('holds the app’s checks codes to the catalogue’s checks/* family', () => {
    // The palette's status rows (`src/ui/checks.ts`) are not findings about
    // source text, so they carry a code and no range; they enter the contract
    // through the catalogue. `CHECK_META_CODES` is the closed set the UI emits,
    // and the catalogue's `checks/*` entries are what holds it: a code added to
    // one without the other fails here, in both directions, so the set is a
    // reading of the catalogue and not a hand list.
    const catalogueChecks = DIAGNOSTIC_CODES.filter((c) => c.code.startsWith('checks/')).map((c) => c.code).sort();
    expect(catalogueChecks.length, 'the catalogue has no `checks/*` family').toBeGreaterThan(0);
    expect([...CHECK_META_CODES].sort(), 'CHECK_META_CODES and the catalogue’s checks/* disagree').toEqual(
      catalogueChecks,
    );
    // Every app row is filed under the app's own source. (The catalogue entry
    // has no `range` field at all, so a `checks/*` code cannot claim a span.)
    for (const c of DIAGNOSTIC_CODES) {
      if (!c.code.startsWith('checks/')) continue;
      expect(c.source, `${c.code} is not filed under the app's own source`).toBe('checks');
    }
  });

  it('has no duplicate codes', () => {
    const seen = DIAGNOSTIC_CODES.map((c) => c.code);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('renders hints with substitutions and leaves no placeholders behind', () => {
    for (const c of DIAGNOSTIC_CODES) {
      const rendered = renderHint(c.code, { found: 'X', expected: [';'] });
      expect(rendered, `${c.code} rendered empty`).toBeTruthy();
      expect(rendered, `${c.code} leaked a placeholder`).not.toMatch(/\{(found|expected)\}/);
    }
  });

  it('renders a readable hint when there is nothing to substitute', () => {
    // An empty substitution must not leave doubled spaces or a dangling space
    // before punctuation — the agent reads this string directly.
    for (const c of DIAGNOSTIC_CODES) {
      const rendered = renderHint(c.code) as string;
      expect(rendered, `${c.code}: doubled space`).not.toMatch(/ {2}/);
      expect(rendered, `${c.code}: space before punctuation`).not.toMatch(/ [.,](\s|$)/);
    }
  });

  it('looks a code up and reports unknown ones as unknown', () => {
    expect(diagnosticCode('parse/mismatched-token')?.source).toBe('parser');
    expect(diagnosticCode('nope/not-a-code')).toBeUndefined();
    expect(isKnownCode('nope/not-a-code')).toBe(false);
  });
});

describe('validation/redefinition-own-sibling (its own rule, so the Problems panel’s rule id is the code’s)', () => {
  const OWN = 'validation/redefinition-own-sibling';
  const ownFindings = async (body: string) =>
    (await loadModelText(`package P {\n${body}\n}`)).report.diagnostics.filter((d) => d.code === OWN);

  it('reports a feature that redefines a feature its own owner declares, with a code and a range', async () => {
    const found = await ownFindings(
      'part def Battery {\n    attribute mass default = 1.2;\n    attribute :>> mass = 0.8;\n}',
    );
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('warning');
    expect(found[0].elementName).toBe('mass');
    expect(found[0].range?.start.line).toBe(4);
    expect(found[0].message).toContain('Battery declares itself');
    // The sibling written after the redefinition is the same shape.
    expect(
      await ownFindings('part def B { attribute :>> w = 2; attribute w default = 1; }'),
    ).toHaveLength(1);
    // It is also found in a usage's body, where the owner has no name of its own.
    const anon = await ownFindings('part def Q {} part : Q { attribute w = 1; attribute :>> w = 2; }');
    expect(anon).toHaveLength(1);
    expect(anon[0].message).toMatch(/in P::«PartUsage» names a feature P::«PartUsage» declares itself/);
  });

  it('is silent for a redefinition of an inherited feature, in a specialisation or a typed usage', async () => {
    expect(
      await ownFindings(`part def Base { attribute mass default = 1.2; }
        part def Battery :> Base { attribute :>> mass = 0.8; }
        part b : Base { attribute :>> mass = 0.5; }
        part c : Battery { attribute m2 :>> mass = 0.1; }`),
    ).toEqual([]);
  });

  it('is silent for a subsetting of the owner’s own feature, which is legal', async () => {
    expect(
      await ownFindings('part def B { attribute mass default = 1.2; attribute heavy :> mass = 3; }'),
    ).toEqual([]);
  });

  it('is raised by its own rule, and the redefinition-conformance rule no longer carries it', () => {
    const m = parseModel('package P { part def B { attribute mass default = 1.2; attribute :>> mass = 0.8; } }').model;
    expect(RULES_BY_ID.get('redefinition-own-sibling')!.run(m).map((d) => [d.ruleId, d.severity])).toEqual([
      ['redefinition-own-sibling', 'warning'],
    ]);
    expect(RULES_BY_ID.get('redefinition-conformance')!.run(m)).toEqual([]);
    // The Problems panel labels the row by the rule id, and `excludeRuleIds` drops it by that id alone.
    expect(validate(m).filter((d) => d.ruleId === 'redefinition-own-sibling')).toHaveLength(1);
    expect(validate(m, { excludeRuleIds: ['redefinition-own-sibling'] }).some((d) => d.ruleId === 'redefinition-own-sibling')).toBe(false);
    expect(validate(m, { excludeRuleIds: ['redefinition-conformance'] }).some((d) => d.ruleId === 'redefinition-own-sibling')).toBe(true);
  });
});

describe('validation/redefinition-not-inherited', () => {
  const CODE = 'validation/redefinition-not-inherited';
  const findings = async (body: string) =>
    (await loadModelText(`package P {\n${body}\n}`)).report.diagnostics.filter((d) => d.code === CODE);

  it('reports a variant redefining a feature of the part around it, which it does not specialise', async () => {
    const found = await findings('part sys { attribute bw = 10; variation part mode { variant part hi; variant part lo { attribute :>> bw = 4; } } }');
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('warning');
    expect(found[0].message).toContain('does not specialise');
  });

  it('is silent for inherited features: a specialisation, a typed usage, a variant of a typed variation, a nested redefinition, an own sibling', async () => {
    expect(
      await findings(`part def Base { attribute mass default = 1.2; part sub { attribute x default 1; } }
        part def Battery :> Base { attribute :>> mass = 0.8; }
        part b : Base { attribute :>> mass = 0.5; part :>> sub { attribute :>> x = 2; } }
        variation part v : Base { variant part v1 : Base { attribute :>> mass = 0.3; } variant part v2 { attribute :>> mass = 0.4; } }
        variation part def VB :> Base { variant part w1 { attribute :>> mass = 0.2; } }
        part def B2 { attribute w default 1; attribute :>> w = 2; }`),
    ).toEqual([]);
  });
});

describe('state-machine well-formedness rules (SysML v2 §7.18.2)', () => {
  const run = async (body: string, code: string) =>
    (await loadModelText(`package P {\nitem def Go;\n${body}\n}`)).report.diagnostics.filter((d) => d.code === `validation/${code}`);

  it('state-action-duplicate: two entry actions; silent for one of each', async () => {
    expect(await run('state def Two { entry; then a; entry; then b; state a; state b; }', 'state-action-duplicate')).toHaveLength(1);
    expect(await run('state def One { entry; then a; do action x; exit action y; state a; }', 'state-action-duplicate')).toEqual([]);
    // §7.18.2 applies to every StateUsage, ExhibitStateUsage too (§8.4.14.4): a duplicate in an exhibit state warns once,
    // anchored on the SECOND action; `do` is counted the same way; one per owner stays silent.
    const exhibited = 'part def D { exhibit state e : M { entry; entry; } }';
    const exhibitBody = `state def M; ${exhibited}`;
    const dup = await run(exhibitBody, 'state-action-duplicate');
    expect(dup).toHaveLength(1);
    expect(dup[0].severity).toBe('warning');
    expect(dup[0].range?.start.column).toBe(exhibitBody.lastIndexOf('entry') + 1);
    expect(await run('state def M; part def D { exhibit state f : M { do action a; do action b; } }', 'state-action-duplicate')).toHaveLength(1);
    expect(await run('state def M; part def D { exhibit state g : M { entry; exit action y; } }', 'state-action-duplicate')).toEqual([]);
    // A lone `entry;` is the at-most-one case itself, not a duplicate: silent.
    expect(await run('state def M; part def D { exhibit state h : M { entry; } }', 'state-action-duplicate')).toEqual([]);
    // A parallel-region state usage is a StateUsage like any other: its two entries warn once.
    expect(await run('state def M { state p parallel { entry; entry; state x; state y; } }', 'state-action-duplicate')).toHaveLength(1);
    // Each owner's DIRECT children only: two per owner in a nested region is exactly 2 (a descendants scan
    // reports 4 — 3 on Outer plus 1 on inner), and one per owner is silent.
    expect(await run('state def Outer { entry; then a; entry; then b; state inner { entry; then c; entry; then d; } state a; state b; state c; state d; }', 'state-action-duplicate')).toHaveLength(2);
    expect(await run('state def Outer { entry; then a; state inner { entry; then b; } state a; state b; }', 'state-action-duplicate')).toEqual([]);
    // An inherited entry action is a specialisation, not a second action in the body (§7.18.2 counts the body).
    expect(await run('state def Y { entry; then a; state a; } state def X :> Y { entry; then b; state b; }', 'state-action-duplicate')).toEqual([]);
    // The committed probe stays exactly one warning (no new finding, no parse error).
    const probe = await loadModelText(readFileSync(resolve(process.cwd(), 'scripts/todo-dashboard/probes/cov-sm-two-entries.sysml'), 'utf8'));
    expect(probe.report.diagnostics.filter((d) => d.code === 'validation/state-action-duplicate')).toHaveLength(1);
    expect(probe.report.diagnostics.filter((d) => d.code?.startsWith('parse/'))).toEqual([]);
  });

  it('accept-payload-unresolved: a missing typed payload and a missing via port; silent for a bare accept name and when both resolve', async () => {
    const bad = await run('state def M { entry; then a; state a; state b; transition t first a accept g : Ghost via noPort then b; }', 'accept-payload-unresolved');
    expect(bad).toHaveLength(2);
    expect(bad[0].severity).toBe('warning');
    expect(await run('state def M { entry; then a; state a; state b; transition t first a accept Go then b; }', 'accept-payload-unresolved')).toEqual([]);
    expect(await run('state def M { entry; then a; state a; state b; transition t first a accept Free then b; }', 'accept-payload-unresolved')).toEqual([]);
  });

  it('guard-not-boolean: a literal guard and an undeclared name; silent for a Boolean over a declared feature', async () => {
    const bad = await run('state def M { attribute n : Integer = 3; entry; then a; state a; state b; transition t1 first a accept Go if 3 then b; transition t2 first b accept Go if nosuch > 1 then a; }', 'guard-not-boolean');
    expect(bad).toHaveLength(2);
    expect(await run('state def M { attribute n : Integer = 3; entry; then a; state a; state b; transition t1 first a accept Go if n > 1 then b; }', 'guard-not-boolean')).toEqual([]);
  });
});
