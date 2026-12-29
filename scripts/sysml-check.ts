#!/usr/bin/env tsx
/**
 * `sysml-check` — check `.sysml` files from the command line.
 *
 * The primary channel for an AI agent authoring models as text: write a file,
 * run this, read the JSON, fix the file, repeat. No browser, no server.
 *
 *   npm run check -- examples/vehicle.sysml
 *   npm run check -- model.sysml --json
 *   cat model.sysml | npm run check -- -
 *
 * Exit codes are the contract:
 *   0  no file has errors (or warnings, with --strict); a violated constraint is a warning, and the last line says so
 *   1  at least one file has errors (or warnings, with --strict)
 *   2  usage or I/O problem — nothing was checked
 *
 * That is NOT `sysprose`'s contract, which is about whether the MODEL loaded.
 * The one sentence both commands' help texts quote lives in
 * `./lib/sysprose-spec` as `CHECK_EXIT_CODES`, so the reference document and
 * this `--help` cannot state it differently.
 *
 * See docs/AGENT-AUTHORING-CAMPAIGN.md for the agent loop and
 * docs/DIAGNOSTIC-CODES.md for what each `code` means.
 */

import { readFileSync } from 'node:fs';
import { checkText, type CheckReport } from '../src/text/check';
import { visibleText } from '../src/text/visible-text';
import { concernsOf, CONCERNS, type Concern } from '../src/validation/concerns';
import { runMain } from './lib/exit';
import { CHECK_EXIT_CODES } from './lib/sysprose-spec';

const USAGE = `sysml-check — check SysML v2 textual notation

Usage:
  npm run check -- <file.sysml> [more files…] [options]
  cat model.sysml | npm run check -- -

Options:
  --json          Machine-readable report on stdout (the agent-facing format)
  --strict        Treat warnings as failures (affects "ok" and the exit code)
  --only LIST     Report and judge these findings alone, comma-separated:
                    language  is it well-formed SysML v2 / KerML?
                    method    does it follow a way of modelling the language does not ask for?
                    design    does what it describes hold at the model's own values?
                    tool      what does this tool not read, or not count?
                  Every finding is one of the four; the summary counts each.
                  The checks of behaviour and requirements are commands of
                  their own: npm run sysprose -- reach | check-behaviour | verify
  --no-library    Skip standard-library binding (faster; library types
                  such as Real then report as unresolved)
  --ranges        Include the element→source-range table (implies richer --json)
  -h, --help      This text

A violated constraint is a warning, so the exit code is 0 without --strict; the
summary line says OK only where none is violated and none was left unjudged.

${CHECK_EXIT_CODES}`;

interface Options {
  files: string[];
  json: boolean;
  strict: boolean;
  library: 'full' | 'none';
  ranges: boolean;
  only?: ReadonlySet<Concern>;
}

function parseArgs(argv: string[]): Options | { error: string } {
  const opts: Options = { files: [], json: false, strict: false, library: 'full', ranges: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    switch (a) {
      case '--only': {
        const asked = (argv[++i] ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');
        const unknown = asked.filter((x) => !(CONCERNS as readonly string[]).includes(x));
        if (asked.length === 0 || unknown.length > 0) return { error: `--only takes ${CONCERNS.join(', ')}${unknown.length > 0 ? `; not ${unknown.join(', ')}` : ''}` };
        opts.only = new Set(asked as Concern[]);
        break;
      }
      case '--json':
        opts.json = true;
        break;
      case '--strict':
        opts.strict = true;
        break;
      case '--no-library':
        opts.library = 'none';
        break;
      case '--ranges':
        opts.ranges = true;
        break;
      default:
        if (a.startsWith('-') && a !== '-') return { error: `unknown option: ${a}` };
        opts.files.push(a);
    }
  }
  if (opts.files.length === 0) return { error: 'no input files' };
  return opts;
}

/** Read one input; `-` means stdin. */
function read(file: string): string {
  return file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8');
}

/** What each finding of a report is about, and the report narrowed to the kinds asked for. */
interface Sorted { report: CheckReport; concerns: Concern[]; left: Partial<Record<Concern, number>>; errorsLeft: number; only?: ReadonlySet<Concern> }

function sort(report: CheckReport, only: ReadonlySet<Concern> | undefined, strict: boolean): Sorted {
  const concerns = concernsOf(report.diagnostics);
  if (only === undefined) return { report, concerns, left: {}, errorsLeft: 0 };
  const kept = report.diagnostics.map((d, i) => [d, concerns[i]!] as const).filter(([, c]) => only.has(c));
  const left: Partial<Record<Concern, number>> = {};
  for (const c of concerns) if (!only.has(c)) left[c] = (left[c] ?? 0) + 1;
  const count = (s: string): number => kept.filter(([d]) => d.severity === s).length;
  const summary = { ...report.summary, errors: count('error'), warnings: count('warning'), infos: count('info') };
  return { report: { ...report, diagnostics: kept.map(([d]) => d), summary, ok: summary.errors === 0 && !(strict && summary.warnings > 0) }, concerns: kept.map(([, c]) => c), left, errorsLeft: report.summary.errors - summary.errors, only };
}

/** The rules that say how a constraint fares: a warning where it is violated, an info where it holds or was not judged. */
const JUDGES = new Set(['constraint-violation', 'constraint-by-instance', 'target-by-specialisation']);

/** How `check` words what `variability` decides of a constraint over variants (`decidedSelectionConstraints`). */
const SELECTION = /is a selection constraint over the variation points of /;
type Finding = CheckReport['diagnostics'][number];

/**
 * What the constraints of a report came to, for its summary line: `1 constraint violated, 2 not judged`, or nothing. Each counts once,
 * by the worst that is said of it: a finding is about one part that has it, or about several.
 */
function constraintsSaid(report: CheckReport): string {
  // Whatever is not said to hold was not judged: a wording nobody thought of here must not read as OK.
  const holds = (d: Finding): boolean =>
    d.instances !== undefined
      ? d.instances.unknown + d.instances.unread === 0
      : SELECTION.test(d.message)
        ? !/ (PARTIAL|NOT EVALUATED|INVALID selection|HOLDS over the constraints read)\b|no configuration is written/.test(d.message)
        : / (meets?|holds?) |satisfied/.test(d.message) && !/could not/i.test(d.message);
  // Of a definition that states no value, what it comes to stands in the rows of those that state one.
  const words = ['violated', 'not judged', 'judged only where a value is given', 'holds'];
  const comesTo = (d: Finding): number => (d.severity !== 'info' ? 0 : holds(d) ? 3 : / evaluated per specialisation: /.test(d.message) ? 2 : 1);
  const worst = new Map<string, number>();
  for (const d of report.diagnostics) {
    if (!JUDGES.has(d.ruleId)) continue;
    const constraint = d.relationId ?? d.elementId ?? d.id;
    worst.set(constraint, Math.min(worst.get(constraint) ?? 3, comesTo(d)));
  }
  return words
    .slice(0, 3)
    .map((word, k) => [[...worst.values()].filter((w) => w === k).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word], k) => (k > 0 ? `${n} ${word}` : `${n} constraint${n === 1 ? '' : 's'} ${word}`))
    .join(', ');
}

/** Human-readable rendering: one `file:line:col: severity code message` per finding. */
function renderText({ report, concerns, left, errorsLeft, only }: Sorted): string {
  const name = report.fileName ?? '<stdin>';
  const lines: string[] = [];
  for (const d of report.diagnostics) {
    const at = d.range ? `${d.range.start.line}:${d.range.start.column}` : '-';
    lines.push(`${name}:${at}: ${d.severity} ${d.code ?? d.ruleId}  ${d.message}`);
    if (d.instances) {
      const { total, satisfied, violated, unknown, unread, listed } = d.instances;
      const atLeast = d.instances.atLeast === true ? 'at least ' : '';
      lines.push(
        `    instances: ${total} (${satisfied} hold \u00b7 ${violated} violated \u00b7 ${unknown} unknown \u00b7 ${atLeast}${unread} unread)${listed.length > 0 ? `; listed: ${listed.join(', ')}` : ''}`,
      );
    }
    if (d.expected && d.expected.length > 0) {
      lines.push(`    expected: ${d.expected.join(' | ')}${d.found ? `   found: ${d.found}` : ''}`);
    }
    if (d.hint) lines.push(`    hint: ${d.hint}`);
  }
  const { errors, warnings, infos } = report.summary;
  const said = constraintsSaid(report);
  const outcome = report.ok ? (said === '' ? 'OK' : `loads, but ${said}`) : `FAILED${said === '' ? '' : `, ${said}`}`;
  lines.push(
    `${name}: ${outcome}${only ? ` for ${[...only].join(', ')} alone` : ''} — ${errors} error(s), ${warnings} warning(s), ${infos} info(s); ` +
      `${report.elements.count} element(s)${report.elements.roots.length > 0 ? `, roots: ${report.elements.roots.join(', ')}` : ''}`,
  );
  // Only where there is something to tell apart: a clean file keeps its one line.
  if (concerns.length > 0) lines.push(`    about: ${CONCERNS.map((c) => [c, concerns.filter((x) => x === c).length] as const).filter(([, n]) => n > 0).map(([c, n]) => `${n} ${c}`).join(', ')}`);
  const out = Object.entries(left);
  if (out.length > 0) lines.push(`    left out by --only: ${out.map(([c, n]) => `${n} ${c}`).join(', ')}${errorsLeft > 0 ? `; ${errorsLeft} of them error(s), and what they stop at was not read` : ''}`);
  return lines.join('\n');
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const parsed = parseArgs(argv);
  if ('error' in parsed) {
    process.stderr.write(`sysml-check: ${parsed.error}\n\n${USAGE}\n`);
    return 2;
  }

  const reports: CheckReport[] = [];
  for (const file of parsed.files) {
    let text: string;
    try {
      text = read(file);
    } catch (err) {
      process.stderr.write(
        `sysml-check: cannot read ${file}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 2;
    }
    reports.push(
      await checkText(text, {
        library: parsed.library,
        strict: parsed.strict,
        includeRanges: parsed.ranges,
        roundTrip: true,
        // Piped input has no file name, so it is labelled rather than named:
        // `<stdin>` is not a file whose extension anyone can fix.
        ...(file === '-' ? { displayName: '<stdin>' } : { fileName: file }),
      }),
    );
  }

  const sorted = reports.map((r) => sort(r, parsed.only, parsed.strict));
  const ok = sorted.every((s) => s.report.ok);
  if (parsed.json) {
    process.stdout.write(`${JSON.stringify({ ok, files: sorted.map(({ report, concerns, left }) => ({ ...report, diagnostics: report.diagnostics.map((d, i) => ({ ...d, concern: concerns[i] })), ...(parsed.only ? { leftOut: left } : {}) })) }, null, 2)}\n`);
  } else {
    process.stdout.write(`${visibleText(sorted.map(renderText).join('\n\n'))}\n`);
  }
  return ok ? 0 : 1;
}

// Ends the run the same way `sysprose` does — see scripts/lib/exit.ts for why
// `process.exit` truncated `--json` through a pipe.
runMain('sysml-check', main);
