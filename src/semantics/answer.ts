/**
 * One clear answer in every result: `yes`, `no` or `undecided`, and how it was found.
 *
 * Each command has words of its own (`proved`, `consistent`, `refined`, `CONSISTENT`, `holds`), and a reader of the JSON had
 * to know them all. Every row of a command that judges now carries {@link Answered} beside its own words, which stay as they
 * are, and the report carries the {@link AnswerCounts} of its rows with the question `yes` answers.
 *
 * THIS MODULE IS THE ONE MAPPING. Each table is a `Record` over the whole vocabulary of its command, so a new word without an
 * answer does not compile.
 *
 * THREE RULES:
 *
 *  1. `yes` and `no` are said of what was DECIDED, and of nothing else. A run that asked under a condition (`design-admitted`:
 *     a value was released), over nothing (`vacuous`: the assumption never holds) or a clause true of every model has not
 *     shown the requirement of this design: it is `undecided`, with the reason.
 *  2. The answers agree with the exit code: a `no` is exit 1, an `undecided` that no flag forgave is exit 2, and exit 0 has
 *     neither. Three contracts are older than this module and stay as they are: `icd` and `contracts --compose` end with 0
 *     over what they leave undecided, and a cover no run meets is `no` and exit 2 unless `--cover-required` was given.
 *  3. An `undecided` row says why, in the code and the sentence the row already had.
 */

/** The answer to the question of the command ({@link QUESTIONS}). */
export type Answer = 'yes' | 'no' | 'undecided';

/**
 * How a `yes` or a `no` was found. A closed list:
 *
 *  - `proof`: by the solver, over the statements of the model. A `yes` holds in every case they admit; a `no` has a
 *    counterexample that was read again.
 *  - `calculation`: by working it out at the values the model gives.
 *  - `default`: it holds at a value that is only a default, and another value is given elsewhere. Neither a proof nor true of
 *    every part: the places that say another value are named on the row.
 *  - `walk`: by going through every case one by one: the states a machine can reach, the configurations of a family.
 *  - `structure`: by what is written and linked, no value read.
 *  - `record`: read from a record in the file, made of this very model. Nothing was run again.
 */
export type AnswerBy = 'proof' | 'calculation' | 'default' | 'walk' | 'structure' | 'record';

/** What every row of a judging command carries beside its own words. */
export interface Answered {
  answer: Answer;
  /** How it was found; `null` where it was not. */
  by: AnswerBy | null;
  /** Present exactly where the answer is `undecided`. */
  whyUndecided?: { code: string | null; reason: string };
}

/** The commands whose rows carry an answer. */
export type AnsweredCommand =
  | 'check'
  | 'verify'
  | 'verification cases'
  | 'consistency'
  | 'refine'
  | 'bounds'
  | 'fault-tree'
  | 'contracts --compose'
  | 'reach'
  | 'check-behaviour'
  | 'simulate'
  | 'icd'
  | 'links'
  | 'variability'
  | 'requirements'
  | 'connectivity'
  | 'evidence-status';

/** The question `yes` answers, per command. It is printed with the counts, so that nobody takes one command's `yes` for another's. */
export const QUESTIONS: Record<AnsweredCommand, string> = {
  check: 'Does the constraint hold at the values the model gives?',
  verify: 'Does the requirement hold for what the row names, as the model states it?',
  'verification cases': 'Does the design pass this verification case?',
  consistency: 'Can the requirements on this subject hold together?',
  refine: 'Do the contracts of the parts give what the contract of the whole promises?',
  bounds: 'Is the bound decided?',
  'fault-tree': 'Is it shown that no single failure breaks the top requirement?',
  'contracts --compose': 'Do the guarantees of the connected parts give this assumption?',
  reach: 'Is every state of the machine reached, and every transition taken, in some run?',
  'check-behaviour': 'Does the machine have this property?',
  simulate: 'Does the constraint hold at this step of this one run?',
  icd: 'Is every exchange allocated to a connection that carries it?',
  links: 'Does the link carry the sum of what is allocated to it?',
  variability: 'Is the family or the configuration valid, and does what is stated hold in it?',
  requirements: 'Does a `satisfy` name something that is said to meet the requirement? (Whether it does is what `verify` answers.)',
  connectivity: 'Is the port connected in at least one place?',
  'evidence-status': 'Does a record made of this very model say that the requirement holds?',
};

/** How many rows answer what, and what was asked. */
export interface AnswerCounts {
  question: string;
  yes: number;
  no: number;
  undecided: number;
}

/* ─────────────────────────────── the building blocks ─────────────────────── */

const yes = (by: AnswerBy): Answered => ({ answer: 'yes', by });
const no = (by: AnswerBy): Answered => ({ answer: 'no', by });
const undecided = (reason: string, code: string | null = null): Answered => ({ answer: 'undecided', by: null, whyUndecided: { code, reason } });
const given = (answer: Answer, by: AnswerBy, reason: string, code: string | null = null): Answered =>
  answer === 'undecided' ? undecided(reason, code) : { answer, by };

/** Each row with its answer beside its own fields. */
export function answered<T extends object>(rows: readonly T[], of: (row: T) => Answered): (T & Answered)[] {
  return rows.map((row) => ({ ...row, ...of(row) }));
}

/** The counts of a command's rows. */
export function answerCounts(command: AnsweredCommand, rows: readonly Answered[]): AnswerCounts {
  const n = (a: Answer): number => rows.filter((r) => r.answer === a).length;
  return { question: QUESTIONS[command], yes: n('yes'), no: n('no'), undecided: n('undecided') };
}

/** The rows of a report under their key, each with its answer, and the counts of them beside. */
export function withAnswers<K extends string, T extends object>(
  command: AnsweredCommand,
  key: K,
  rows: readonly T[],
  of: (row: T) => Answered,
): Record<K, (T & Answered)[]> & { answers: AnswerCounts } {
  const said = answered(rows, of);
  return { [key]: said, answers: answerCounts(command, said) } as Record<K, (T & Answered)[]> & { answers: AnswerCounts };
}

const ANSWERS: ReadonlySet<unknown> = new Set<Answer>(['yes', 'no', 'undecided']);

/**
 * A report over a model that did not load as it is written: every answer in it, and every count, is `undecided`. The words of
 * the command stay as they are; its exit code is 2 there.
 */
export function withheldAnswers<T>(report: T, reason: string): T {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x === null || typeof x !== 'object') return x;
    const o = x as Record<string, unknown>;
    if (typeof o.question === 'string' && typeof o.yes === 'number' && typeof o.no === 'number' && typeof o.undecided === 'number') {
      return { ...o, yes: 0, no: 0, undecided: o.yes + o.no + o.undecided };
    }
    const out = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v)]));
    return ANSWERS.has(o.answer) && 'by' in o ? { ...out, ...undecided(reason) } : out;
  };
  return walk(report) as T;
}

/* ───────────────────────────── claims about a requirement ────────────────── */

/**
 * What an engine may claim, exhaustively.
 *
 * `proved` is reserved for UNSAT-of-negation under a satisfiable axiom set. The literal engine cannot reach it and never will:
 * `holds-at-values` is a point evaluation, and the two words are kept apart so a display that upgrades one to the other has to
 * do so in the open. `holds-at-default` is either engine's word for a relation of a TYPE that holds at a default another value
 * is given for elsewhere: it is said of the default and of no part that has another value.
 */
export type EvidenceClaim =
  | 'proved'
  | 'holds-at-values'
  | 'holds-at-default'
  | 'holds-structurally'
  | 'holds-within-bound'
  | 'refuted'
  | 'design-admitted'
  | 'vacuous'
  | 'inconclusive';

const CLAIM: Record<EvidenceClaim, Answer> = {
  proved: 'yes',
  'holds-at-values': 'yes',
  'holds-at-default': 'yes',
  'holds-structurally': 'yes',
  // It holds as far as was looked, which is not an answer about the rest.
  'holds-within-bound': 'undecided',
  refuted: 'no',
  // With the released values the design admits a counterexample: neither shown to hold nor violated at the model's values.
  'design-admitted': 'undecided',
  // The assumption never holds, so the requirement was asked of nothing. The standard's formula calls that true; no reader does.
  vacuous: 'undecided',
  inconclusive: 'undecided',
};

const CLAIM_BY: Record<EvidenceClaim, AnswerBy | 'engine'> = {
  proved: 'proof',
  'holds-at-values': 'calculation',
  'holds-at-default': 'default',
  'holds-structurally': 'structure',
  'holds-within-bound': 'walk',
  refuted: 'engine',
  'design-admitted': 'engine',
  vacuous: 'engine',
  inconclusive: 'engine',
};

const ENGINE_BY: Record<'literal' | 'smt', AnswerBy> = { literal: 'calculation', smt: 'proof' };

/** A row of `verify`. */
export function answerOfClaim(
  row: { claim: EvidenceClaim; code: string | null; detail: string; tautology?: boolean },
  engine: 'literal' | 'smt',
): Answered {
  if (row.tautology === true) return undecided('the clause is true of every model, so it shows nothing about this one', 'verification/tautology');
  const by = CLAIM_BY[row.claim];
  return given(CLAIM[row.claim], by === 'engine' ? ENGINE_BY[engine] : by, row.detail, row.code);
}

const CASE: Record<'pass' | 'fail' | 'inconclusive' | 'error', Answer> = { pass: 'yes', fail: 'no', inconclusive: 'undecided', error: 'undecided' };

/** A verification case of `verify`: one that stands on a row that holds at a default holds at the default. */
export function answerOfCase(
  row: { verdict: keyof typeof CASE; code: string | null; detail: string; obligations: readonly { claim: string }[] },
  engine: 'literal' | 'smt',
): Answered {
  const atDefault = row.verdict === 'pass' && row.obligations.some((o) => o.claim === 'holds-at-default');
  return given(CASE[row.verdict], atDefault ? 'default' : ENGINE_BY[engine], row.detail, row.code);
}

const RECORD_STATUS: Record<'current' | 'stale' | 'unrecorded' | 'none', 'read' | 'undecided'> = {
  current: 'read',
  stale: 'undecided',
  unrecorded: 'undecided',
  none: 'undecided',
};

/** A row of `evidence-status`: what a record of this very model says, and nothing where there is none. */
export function answerOfRecord(row: { status: keyof typeof RECORD_STATUS; claim?: EvidenceClaim; code?: string; detail: string }): Answered {
  if (RECORD_STATUS[row.status] === 'undecided' || row.claim === undefined) return undecided(row.detail, row.code ?? null);
  return given(CLAIM[row.claim], 'record', row.detail, row.code ?? null);
}

/* ────────────────────────────── the solver's questions ───────────────────── */

const CONSISTENCY: Record<'consistent' | 'inconsistent' | 'inconclusive', Answer> = { consistent: 'yes', inconsistent: 'no', inconclusive: 'undecided' };

/** A requirement set of `consistency`. */
export const answerOfConsistency = (row: { outcome: keyof typeof CONSISTENCY; code: string | null; detail: string }): Answered =>
  given(CONSISTENCY[row.outcome], 'proof', row.detail, row.code);

const REFINEMENT: Record<'refined' | 'not-refined' | 'vacuous' | 'inconclusive', Answer> = {
  refined: 'yes',
  'not-refined': 'no',
  vacuous: 'undecided',
  inconclusive: 'undecided',
};

/** A decomposition of `refine`. */
export const answerOfRefinement = (row: { outcome: keyof typeof REFINEMENT; code: string | null; detail: string }): Answered =>
  given(REFINEMENT[row.outcome], 'proof', row.detail, row.code);

const REFINEMENT_STEP: Record<'proved' | 'refuted' | 'undecided' | 'no-assumption', Answer> = {
  proved: 'yes',
  refuted: 'no',
  undecided: 'undecided',
  'no-assumption': 'yes',
};

/** One obligation of a decomposition. A part that assumes nothing has nothing to be given: `yes`, by what is written. */
export const answerOfRefinementStep = (row: { outcome: keyof typeof REFINEMENT_STEP; code: string | null; detail: string }): Answered =>
  given(REFINEMENT_STEP[row.outcome], row.outcome === 'no-assumption' ? 'structure' : 'proof', row.detail, row.code);

const BOUND: Record<'optimum' | 'supremum' | 'infimum' | 'unbounded' | 'bound-without-optimality' | 'vacuous' | 'inconclusive', Answer> = {
  optimum: 'yes',
  supremum: 'yes',
  infimum: 'yes',
  unbounded: 'yes',
  'bound-without-optimality': 'undecided',
  vacuous: 'undecided',
  inconclusive: 'undecided',
};

/** A bound of `bounds`, which judges nothing: there is no `no`. */
export const answerOfBound = (row: { outcome: keyof typeof BOUND; code: string | null; detail: string }): Answered =>
  given(BOUND[row.outcome], 'proof', row.detail, row.code);

const FAULT_TREE: Record<'cut-sets' | 'no-cut-set' | 'vacuous' | 'top-event-open' | 'inconclusive', 'by single point' | Answer> = {
  // Only a set of several failures breaks it, or one alone does: the tree says which.
  'cut-sets': 'by single point',
  'no-cut-set': 'by single point',
  vacuous: 'undecided',
  // It is broken with no failure at all.
  'top-event-open': 'no',
  inconclusive: 'undecided',
};

/** A tree of `fault-tree`. One check left open anywhere leaves the tree undecided, unless a single failure was found. */
export function answerOfFaultTree(row: {
  outcome: keyof typeof FAULT_TREE;
  singlePointOfFailure: boolean | null;
  undecided: readonly { code: string; detail: string }[];
  code: string | null;
  detail: string;
}): Answered {
  const of = FAULT_TREE[row.outcome];
  if (row.singlePointOfFailure === true) return no('proof');
  if (of !== 'by single point') return given(of, 'proof', row.detail, row.code);
  const open = row.undecided[0];
  if (open !== undefined) return undecided(open.detail, open.code);
  return row.singlePointOfFailure === false ? yes('proof') : undecided(row.detail, row.code);
}

const COMPOSE: Record<'discharged' | 'refuted' | 'open' | 'undecided', Answer> = { discharged: 'yes', refuted: 'no', open: 'undecided', undecided: 'undecided' };

/** An assumption of `contracts --compose`. One nothing in the model guarantees is a condition on the surroundings: not decided here. */
export const answerOfAssumption = (row: { outcome: keyof typeof COMPOSE; reason: string | null; detail: string }): Answered =>
  given(COMPOSE[row.outcome], 'proof', row.detail, row.reason);

const LINK: Record<'proved' | 'refuted' | 'undecided' | 'no-budget', Answer> = { proved: 'yes', refuted: 'no', undecided: 'undecided', 'no-budget': 'undecided' };

/** A link of `links --budget`, or one configuration of it. */
export const answerOfLink = (row: { verdict: keyof typeof LINK; code: string | null; detail?: string }): Answered =>
  given(LINK[row.verdict], 'proof', row.detail ?? 'the budget is not decided in this configuration', row.code);

/* ─────────────────────────────── values and walks ────────────────────────── */

const CONSTRAINT: Record<'satisfied' | 'violated' | 'unknown', Answer> = { satisfied: 'yes', violated: 'no', unknown: 'undecided' };

/** A constraint at the values the model gives, or at one step of a run. */
export const answerOfConstraint = (result: keyof typeof CONSTRAINT, reason: string, code: string | null = null): Answered =>
  given(CONSTRAINT[result], 'calculation', reason, code);

const PROPERTY: Record<'pass' | 'fail' | 'vacuous' | 'inconclusive' | 'covered' | 'not-covered', Answer> = {
  pass: 'yes',
  fail: 'no',
  vacuous: 'undecided',
  inconclusive: 'undecided',
  covered: 'yes',
  // Decided: no run does it. Exit 2 unless `--cover-required` calls that a fault, and the answer to the question is `no` either way.
  'not-covered': 'no',
};

/** A property of `check-behaviour`. */
export const answerOfProperty = (row: { claim: keyof typeof PROPERTY; code: string | null; detail: string }): Answered =>
  given(PROPERTY[row.claim], 'walk', row.detail, row.code);

/**
 * A machine of `reach`: `no` names the states or steps; nothing is said of what is missing where the walk was cut short.
 * `whyOpen`: why the states and steps are neither claimed nor denied that are not; `whyWait`: why, where a wait is the reason.
 */
export function answerOfMachine(row: {
  suppressed: boolean;
  exhaustive: boolean;
  qualification: string;
  states: { total: number; reachable: readonly unknown[]; unreachable: readonly unknown[]; undecided: readonly { qualifiedName: string; overWait?: true }[] };
  transitions: { total: number; dead: readonly unknown[]; enabledNeverFired: readonly unknown[]; undecided: readonly { overWait?: true }[] };
  unsupported: readonly { detail: string }[];
}, whyOpen: string, whyWait?: string): Answered {
  if (row.unsupported.length > 0) return undecided(row.unsupported[0]!.detail, 'verification/behaviour-unsupported-construct');
  if (row.suppressed || !row.exhaustive) return undecided(row.qualification);
  if (row.states.unreachable.length + row.transitions.dead.length + row.transitions.enabledNeverFired.length > 0) return no('walk');
  const named = row.states.undecided.filter((s) => s.overWait !== true);
  const open = named.length + row.transitions.undecided.filter((t) => t.overWait !== true).length;
  if (open === 0) return whyWait === undefined ? yes('walk') : undecided(whyWait);
  const what = named.length > 0 ? named.map((s) => `\`${s.qualifiedName}\``).join(', ') : `${open} ${open === 1 ? 'transition' : 'transitions'}`;
  return undecided(`${what}: ${whyOpen}`);
}

/** A machine `reach` names and does not walk. */
export const answerOfMachineNotWalked = (row: { why: string }): Answered => undecided(row.why);

/* ──────────────────────────────── structure ──────────────────────────────── */

const ICD: Record<'CONSISTENT' | 'UNCARRIED' | 'UNUSED' | 'UNJUDGED', Answer> = {
  CONSISTENT: 'yes',
  UNCARRIED: 'no',
  // A connection nothing is allocated to is no fault, and there was nothing to ask of it.
  UNUSED: 'undecided',
  UNJUDGED: 'undecided',
};

/** A connection of `icd`. */
export const answerOfInterface = (row: { status: keyof typeof ICD; undecided?: readonly string[] }): Answered =>
  given(ICD[row.status], 'structure', row.undecided?.join(' ') ?? (row.status === 'UNUSED' ? 'no exchange is allocated to this connection' : 'what the connection carries could not be read'));

/** An exchange of `icd` that no connection carries. */
export const answerOfUnallocated = (): Answered => no('structure');

/** A requirement of `requirements`: is there a link. */
export const answerOfCoverage = (row: { satisfied: boolean }): Answered => (row.satisfied ? yes('structure') : no('structure'));

/** A port of `connectivity`. */
export const answerOfPort = (connected: boolean, notRead: string | undefined): Answered =>
  connected ? yes('structure') : notRead === undefined ? no('structure') : undecided(notRead);

/* ──────────────────────────────── families ───────────────────────────────── */

const CONFIGURATION: Record<'invalid' | 'not-evaluated' | 'partial' | 'holds' | 'holds-over-read-constraints' | 'violated', Answer> = {
  invalid: 'no',
  'not-evaluated': 'undecided',
  partial: 'undecided',
  holds: 'yes',
  'holds-over-read-constraints': 'undecided',
  violated: 'no',
};

const CONFIGURATION_WHY: Record<keyof typeof CONFIGURATION, string> = {
  invalid: '',
  'not-evaluated': 'the configuration is not evaluated',
  partial: 'the configuration does not choose at every variation point',
  holds: '',
  'holds-over-read-constraints': 'it holds over the constraints that were read, and one was not',
  violated: '',
};

/** A configuration of `variability`. One in which a connection loses an end is not valid, whatever its constraints say. */
export const answerOfConfiguration = (row: { status: keyof typeof CONFIGURATION; connectionBroken?: readonly unknown[]; note?: string; blockedBy?: readonly string[] }): Answered =>
  row.connectionBroken !== undefined
    ? no('walk')
    : given(CONFIGURATION[row.status], 'walk', row.note ?? (row.blockedBy !== undefined && row.blockedBy.length > 0 ? row.blockedBy.join('; ') : CONFIGURATION_WHY[row.status]));

const EVALUATION: Record<'holds' | 'violated' | 'undecided', Answer> = { holds: 'yes', violated: 'no', undecided: 'undecided' };
const EVALUATION_WORD: Record<'HOLDS' | 'VIOLATED' | 'UNDECIDED', Answer> = { HOLDS: 'yes', VIOLATED: 'no', UNDECIDED: 'undecided' };

/** A constraint or requirement of `variability`, over the configurations. */
export const answerOfEvaluation = (row: { verdict: keyof typeof EVALUATION; items: readonly { reason?: string }[]; coverage: string }): Answered =>
  given(EVALUATION[row.verdict], 'walk', row.items.find((i) => i.reason !== undefined)?.reason ?? row.coverage);

/** The same in one configuration. */
export const answerOfEvaluationIn = (row: { word: keyof typeof EVALUATION_WORD; reason?: string }): Answered =>
  given(EVALUATION_WORD[row.word], 'calculation', row.reason ?? 'it could not be worked out in this configuration');

/** What {@link answerOfFamily} reads of a constraint evaluated in each configuration; `items` lists those it fails in, up to a limit. */
interface ValuedConstraint {
  id: string;
  kind: 'constraint' | 'requirement';
  configurationId?: string;
  holds: number;
  violated: number;
  undecided: number;
  items: readonly { configuration: string; word: string }[];
}

/** Whether a configuration is left in which every one of the constraints holds. */
function configurationsLeft(evaluations: readonly ValuedConstraint[]): 'some' | 'none' | 'not told' {
  const all = evaluations.filter((e) => e.kind === 'constraint' && e.configurationId === undefined);
  if (all.some((e) => e.violated > 0 && e.holds + e.undecided === 0)) return 'none';
  const total = Math.min(...all.map((e) => e.holds + e.violated + e.undecided));
  if (all.reduce((n, e) => n + e.violated, 0) < total) return 'some';
  const failing = all.map((e) => e.items.filter((i) => i.word === 'VIOLATED').map((i) => i.configuration));
  if (new Set(failing.flat()).size >= total) return 'none';
  return all.every((e, i) => failing[i]!.length === e.violated) ? 'some' : 'not told';
}

/** A family of `variability`: some configuration is valid, no connection loses an end, and everything stated was read. */
export function answerOfFamily(row: {
  status: 'read' | 'not-read';
  reasons: readonly string[];
  points: readonly { configurable: boolean }[];
  constraints: readonly { read: boolean; decided?: true; id: string; name: string; reason?: string }[];
  evaluations: readonly ValuedConstraint[];
  displaced: readonly { scope: string; name: string; reason: string }[];
  analysis: { established: boolean; reason?: string; void: boolean; connectionBroken: readonly unknown[] } | null;
}): Answered {
  if (row.status === 'not-read' || row.analysis === null) return undecided(row.reasons.join('; ') || 'the family is not read');
  if (row.analysis.connectionBroken.length > 0 || (row.analysis.established && row.analysis.void)) return no('walk');
  if (!row.analysis.established) return undecided(row.analysis.reason ?? 'the configurations were not all gone through');
  if (!row.points.some((p) => p.configurable)) return undecided('no variation point can be configured');
  // A constraint over values, not over what is chosen, takes a configuration out that the selections allow.
  const left = configurationsLeft(row.evaluations.filter((e) => row.constraints.some((c) => c.decided === true && c.id === e.id)));
  if (left === 'none') return no('walk');
  if (left === 'not told') return undecided('constraints over the values of the variants fail in more configurations than are listed, and whether one is left is not told');
  const unread = row.constraints.find((c) => !c.read && c.decided !== true) ?? row.displaced.find((d) => d.scope === 'family');
  return unread === undefined ? yes('walk') : undecided(`the constraint ${unread.name} is not read: ${unread.reason ?? 'its form is not known'}`);
}
