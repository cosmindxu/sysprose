/**
 * `checkText` — the headless "is this `.sysml` file any good, and if not why"
 * entry point. The core of the Agent Diagnostics Contract
 * (`docs/AGENT-AUTHORING-CAMPAIGN.md`).
 *
 * WHY. Before this existed, the only way to get errors out of the tool was to
 * drive the browser: open the Text tab, paste, click Apply, read the Problems
 * panel, and regex line/column out of an English sentence. An AI agent
 * authoring models as text needs one function that takes a string and returns
 * every finding with a stable code and an exact source span. That is this.
 *
 * WHAT IT COMBINES. Three stages that were only ever wired together inside the
 * UI store: parse (`parseModel`), standard-library binding
 * (`loadFullStandardLibrary` + `resolveTypeReferences` + the connector
 * feature-chain pass) and model validation (`validate`). Skipping the library
 * stage would report every `: Real` as an unresolved type, so it is the
 * DEFAULT; `library: 'none'` exists for speed in tests that do not need it.
 *
 * WHERE THE WORK LIVES NOW. All three stages moved to `./load.ts`, which keeps
 * the bound model as well as the report so that headless ANALYSIS (metrics,
 * requirement coverage, traceability, where-used) has a model to work on. This
 * file is the projection of that result onto the report alone — the contract
 * agents and the CLI were already written against, unchanged.
 *
 * FAIL DIRECTION. `checkText` never throws. An internal failure is reported as
 * an `import/internal-error` diagnostic with `ok: false`, because a checker
 * that crashes silently would let a broken model through as "clean" — the
 * conservative verdict is the one that costs least when wrong.
 */

import { loadModelText, type CheckReport, type LoadOptions } from './load';
import { saveRoundTripLosses } from './save-roundtrip';

/**
 * Options for {@link checkText} — the loader's options, since checking is
 * loading and then discarding the model, plus `roundTrip`.
 */
export type CheckOptions = LoadOptions & {
  /**
   * Also save the model, load the saved text and compare: anything parsed that does not come back is reported as
   * `import/save-roundtrip-loss` (warning). The CLI turns it on; it costs a second load.
   */
  roundTrip?: boolean;
};

export type { CheckReport, Normalization, LoadOptions, LoadResult } from './load';

/**
 * Check a source text and report everything wrong with it.
 *
 * Never throws. Resolves to a `CheckReport` whose `ok` is the single boolean an
 * automation should branch on. Use {@link loadModelText} instead when you also
 * want the model the report is about.
 */
export async function checkText(text: string, opts: CheckOptions = {}): Promise<CheckReport> {
  const { roundTrip, ...loadOpts } = opts;
  const loaded = await loadModelText(text, loadOpts);
  const report = loaded.report;
  // A file with an error, or with a finding that already says a part was not read, is loud; the round trip asks the
  // rest whether anything parsed and read was thrown away.
  if (roundTrip !== true || loaded.model === undefined || report.diagnostics.some((d) => d.severity === 'error' || String(d.code ?? '').endsWith('-unread'))) return report;
  let losses: string[];
  try {
    losses = await saveRoundTripLosses(loaded.model);
  } catch (err) {
    losses = [`the round trip failed: ${err instanceof Error ? err.message : String(err)}`];
  }
  losses.forEach((l, i) => {
    report.diagnostics.push({
      id: `save-roundtrip-loss#${i}`,
      ruleId: 'save-roundtrip-loss',
      severity: 'warning',
      code: 'import/save-roundtrip-loss',
      message: `Saving this model and loading it again does not give back: ${l}. A part of the text was read and not kept, so no check can be sure it took it into account.`,
    });
  });
  if (losses.length > 0) {
    report.summary.warnings += losses.length;
    if (opts.strict === true) report.ok = false;
  }
  return report;
}
