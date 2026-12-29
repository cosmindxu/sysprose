/**
 * What a finding is about: four questions that a list of errors and warnings runs together.
 *
 *  - `language`: is this well-formed SysML v2 / KerML? Syntax, names, kinds, types, multiplicities, ends. Every rule here
 *    follows a clause of the standard.
 *  - `method`: does it follow a way of modelling the language does not ask for (Arcadia's allocation rules, a requirement
 *    that says what it is about)? Legal either way.
 *  - `design`: is the thing modelled as it should be? A requirement violated at the model's own values, a sink state, a
 *    refuted obligation. A model may be perfectly written and describe a design that fails. Most of these come from their
 *    own commands (`verify`, `reach`, `check-behaviour`, …), whose codes are `verification/*`.
 *  - `tool`: this tool does not read, or does not count, something the language allows. No fault of the model.
 *
 * A finding belongs to one. Its severity is another matter: a legal notation this tool cannot read is an error of the load,
 * and still `tool`.
 */
import type { Diagnostic } from './types';

export type Concern = 'language' | 'method' | 'design' | 'tool';
export const CONCERNS: readonly Concern[] = ['language', 'method', 'design', 'tool'];

/** The rules that are not about the language; every other rule of `RULES` is (`test/unit/validation.concerns.test.ts` lists them). */
const RULE_CONCERN: Readonly<Record<string, Exclude<Concern, 'language'>>> = {
  'exchange-allocation': 'method',
  'exchange-unallocated': 'method',
  'function-port-allocation': 'method',
  'requirement-subject': 'method',
  'split-declaration': 'method',
  'name-looks-alike': 'method',
  // Legal by the standard, and rarely meant: ports of unlike types joined, a value of two types neither of which knows the other.
  'connection-compatibility': 'method',
  'subset-type-conformance': 'method',
  'variation-variant-not-specializing': 'method',
  'constraint-violation': 'design',
  'constraint-by-instance': 'design',
  'target-by-specialisation': 'design',
  'stale-evidence': 'design',
  'requirement-reworded': 'design',
  'port-direction': 'tool',
  'flow-definition-unread': 'tool',
  'modifier-not-read': 'tool',
  'setting-not-read': 'tool',
  'constraint-value-not-read': 'tool',
  'unwritable-note-body': 'tool',
};

/**
 * Rows the app's own buttons write in the Problems tab, whose `ruleId` is no rule of `RULES`: Check, Solve and Simulate say
 * what the design does at the model's values. A constraint Check could not evaluate carries the validator's code, and is
 * sorted by it as after Validate. An error of Solve or Simulate is the run itself failing, and an FMI file that
 * is refused is not a model text: neither is about what the author wrote.
 */
const APP_CONCERN: Readonly<Record<string, (d: Pick<Diagnostic, 'severity'>) => Concern>> = {
  'constraint-check': () => 'design',
  solve: (d) => (d.severity === 'error' ? 'tool' : 'design'),
  simulate: (d) => (d.severity === 'error' ? 'tool' : 'design'),
  'fmi-import': () => 'tool',
  'fmi-export': () => 'tool',
};

/** Codes of the load that say what this tool does not read, or how it reads it, of a text the language may well allow. */
const TOOL_CODES: ReadonlySet<string> = new Set([
  'mapper/notation-not-read', 'mapper/unsupported-keyword', 'mapper/kept-as-written', 'mapper/usage-path-spelling',
  'mapper/then-source', 'mapper/comment-not-kept', 'mapper/end-detail-unread', 'mapper/parsed-detail-unread',
  'mapper/carrier-about-unread', 'mapper/accept-delay-unread', 'mapper/accept-trigger-kind-unread',
  'mapper/negated-assert-unread', 'mapper/state-form-unread',
]);

/** What one finding is about, by itself: see {@link concernsOf} for the findings of one text together. */
export function concernOf(d: Pick<Diagnostic, 'ruleId' | 'severity' | 'notAsked'> & { code?: string; source?: string }): Concern {
  const code = d.code ?? '';
  if (code.startsWith('verification/') || d.source === 'verification') return 'design';
  if (TOOL_CODES.has(code)) return 'tool';
  if (code === 'mapper/then-itself') return 'method'; // valid, and most likely not what was meant
  if (/^(lexer|parse|ref|mapper)\//.test(code)) return 'language';
  if (code === '' && Object.hasOwn(APP_CONCERN, d.ruleId)) return APP_CONCERN[d.ruleId]!(d);
  const rule = code.startsWith('validation/') ? code.slice('validation/'.length) : d.ruleId;
  // Rules about the language that also say, as an info, what is legal and not judged.
  // A constraint that is false and not asked for was read: that is about the design.
  if (d.severity === 'info' && d.notAsked !== true && (rule === 'constraint-violation' || rule === 'connector-endpoints' || rule === 'connection-compatibility')) return 'tool';
  // `[n]`, `[1..n]`: legal, and read by nothing; a malformed one is an error.
  if (rule === 'malformed-multiplicity' && d.severity !== 'error') return 'tool';
  // `[Da]`, `[frame]`: written right, and no conversion is held here.
  if (rule === 'unknown-unit' && d.severity === 'info') return 'tool';
  // A ring of usages is legal (KerML §7.3.2.3); one of definitions is an error.
  if (rule === 'specialization-cycle' && d.severity === 'warning') return 'method';
  return RULE_CONCERN[rule] ?? 'language';
}

/**
 * The concerns of the findings of one text, in their order. Where the parser stopped inside a notation this tool does not
 * read, its words on the tokens there and after are about the tool too, not about what the author wrote.
 */
export function concernsOf(ds: readonly Diagnostic[]): Concern[] {
  const unread = ds.filter((d) => d.code === 'mapper/notation-not-read' && d.range !== undefined).map((d) => d.range!.start.offset);
  const from = unread.length > 0 ? Math.min(...unread) : Infinity;
  return ds.map((d) => (/^parse\//.test(d.code ?? '') && d.range !== undefined && d.range.start.offset >= from ? 'tool' : concernOf(d)));
}
