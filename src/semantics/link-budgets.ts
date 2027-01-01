/**
 * Physical link-capacity budgets, judged with the same bounded SMT bridge the
 * verification lane uses. This is an OPT-IN reading: nothing here changes what
 * `verify`, `refine`, `fault-tree`, `icd` or the app report.
 *
 * The carrier is explicit. A link owns
 * `@SysproseVerification::LinkBudget { attribute capacity = N; attribute unit = "U"; }`
 * and every exchange allocated to it owns a matching carrier with `demand`.
 * A name rather than a number names a direct numeric child of the holder — one
 * level, never a search through the model — so a budget cannot be inferred from
 * an attribute somebody else happened to call `bandwidth`.
 *
 * The verdict is never a JavaScript sum. The sum is printed as what was read;
 * the decision is a QF_LRA check over `cap` and one `dem` per exchange. `sat`
 * refutes, `unsat` proves, and `unknown`, a timeout or a missing solver abstain.
 */

import { storedText } from '@core/strings';
import { answered, answerOfLink, withAnswers, type AnswerCounts, type Answered } from './answer';
import { familyAsked, familyReading, pathValuesNested, relationReading } from './path-values';
import { asReported } from './written-text';
import { isUsage, type ElementId, type ElementRecord, type Model } from '@core/index';
import {
  ALLOCATION_KINDS,
  FLOW_KINDS,
  LINK_KINDS,
} from '../validation/rules-allocation';
import { carriersOn, unfollowedAbout } from './keywords';
import { dimEqual, resolveUnit, DIMENSIONLESS, type Unit } from './units';
import {
  DEFAULT_TIMEOUT_MS,
  loadZ3,
  rationalToNumber,
  type CheckStatus,
  type WitnessValue,
} from './smt/z3-bridge';
import { readRelation, type ContractVariable, type VarSort } from './contracts';
import { boundTo, declaredFacetsOf, dimensionOfSide, type DerivationMemo } from './units-eval';
import { isAsserted, relationNamesOf } from './defining-equation';
import { relationScope } from './relations';
import { propagateValues } from './connectors';
import { evaluate, mapExpr, parseExpr, refText, type ExprNode } from './expr';
import { parseRelationBody } from './unit-literals';
import { misreadNames } from './misread-names';
import { obligationsOf, type Obligation } from './obligations';
import { flowSentence, flowsAsEqualities, flowsCarried, withoutUnsettled } from './value-flows';
import { judgeBySmt, type SmtJudgement } from './engines/smt';
import {
  checkConstraints,
  checksByRow,
  evaluateFeatureValue,
  type ConstraintCheck,
} from './evaluate-model';
import { familyConfigurations, variantGuard } from './variability';
import { linkInstances, TooManyInstances, valuesOf, type Allocated, type Carrying, type LinkInstance, type LinkInstances, type Maybe } from './link-instances';
import { asOneNumber } from './numbers-put-in';
import { featureIn, nameOf, readPath, type InstanceRead } from './instance-read';
import { effectiveFeatures, generalizationsOf, redefinedClosure, variantGeneral } from './inheritance';
import {
  addRationals,
  compareRationals,
  divideRationals,
  rereadRelation,
  siRational,
  subtractRationals,
  writtenRational,
  type Rational,
  type ReadVariable,
} from './exact';
import { decimalRational, renderRational } from './smt/encode';

export const LINK_BUDGET_QUALIFIED_CARRIER = 'SysproseVerification::LinkBudget';
export const LINK_BUDGET_SHORT_CARRIER = 'LinkBudget';

const CODE_PROVED = 'verification/proved';
const CODE_REFUTED = 'verification/refuted';
const CODE_UNSUPPORTED = 'verification/unsupported-construct';
const CODE_TIMEOUT = 'verification/timeout';
const CODE_TOOL_ABSENT = 'verification/tool-absent';
const CODE_NOT_EVALUABLE = 'verification/not-evaluable';

/** The two codes `--allow-inconclusive` may turn from a 2 into a pass. */
export const LINK_BUDGET_FORGIVABLE_CODES: readonly string[] = [CODE_TIMEOUT, CODE_UNSUPPORTED];

export type LinkBudgetVerdict = 'proved' | 'refuted' | 'undecided' | 'no-budget';

export interface LinkBudgetDemand {
  /** The exchange allocated to the link, qualified. */
  exchange: string;
  /** Magnitude converted into the link's unit. `null` on a symbolic demand with no model value. */
  value: number | null;
  /** The unit `value` is in, the link's; the one written on the demand (or inherited from the link) where `value` is `null`. */
  unit: string;
  /** The expression the cell writes, on a symbolic demand (absent on a literal one). */
  expression?: string;
  /** The words of the file, where `expression` is the formula a call in them is read as. */
  written?: string;
}

export interface LinkBudgetCheck {
  /** The exact QF_LRA script handed to z3, or `''` when no check ran. */
  script: string;
  status: CheckStatus | 'not-run';
  reason: string;
  timedOut: boolean;
  timeoutMs: number;
  elapsedMs: number;
}

export interface LinkBudgetRow {
  link: string;
  capacity: number | null;
  /** The written magnitudes converted into the link's unit. Never a proof by itself. */
  sum: number | null;
  unit: string | null;
  demands: LinkBudgetDemand[];
  verdict: LinkBudgetVerdict;
  code: string | null;
  detail: string;
  witness: WitnessValue[];
  checks: LinkBudgetCheck;
  /** The paths of the allocations read here that are written with `::` through a usage, each as written and as read. */
  readAs?: { written: string; read: string }[];
  /** The capacity cell's expression, on a symbolic row whose `capacity` is `null`. */
  capacityExpr?: string;
  /** The per-configuration judgements, present ONLY on a variant-dependent row. */
  configurations?: { label: string[]; verdict: LinkBudgetVerdict; sum: number | null; code: string | null }[];
  /** The inequality actually judged on a symbolic row (`capacity >= demand + …`). */
  goal?: string;
}

export interface LinkBudgetSolver {
  available: boolean;
  version?: string;
  reason?: string;
}

export interface LinkBudgetVerdictCounts {
  proved: number;
  refuted: number;
  undecided: number;
  noBudget: number;
  evaluated: number;
  exitCode: 0 | 1 | 2;
}

export interface LinkBudgetReport {
  element?: string;
  rows: LinkBudgetRow[];
  solver: LinkBudgetSolver;
  verdict: LinkBudgetVerdictCounts;
  /** The links the element asked for has by its type: they are written there, and are not among the rows. */
  inherited?: string[];
}

/** The report with the answer of each link, and of each configuration of one that depends on a variant. */
export type AnsweredLinkBudgetReport = Omit<LinkBudgetReport, 'rows'> & { rows: (LinkBudgetRow & Answered)[]; answers: AnswerCounts };

export interface LinkBudgetOptions {
  /** Only links under this element. */
  element?: ElementId;
  /** Per-check budget. Positive and finite; defaults to the bridge's 5 s. */
  timeoutMs?: number;
  /** Forgive a timeout or an unsupported structure, never a refutation. */
  allowInconclusive?: boolean;
}

export class LinkBudgetOptionError extends Error {}

interface Cell {
  name: string;
  value: unknown;
  unit?: string;
  /** The number as it is written, where its double is another one ({@link writtenExactly}). */
  exact?: Rational;
}

interface Quantity {
  value: number;
  exact?: Rational;
  unit?: string;
}

interface QuantityRead {
  quantity?: Quantity;
  error?: string;
}

interface SymbolicBudget {
  carrier: ElementRecord;
  obligation: Obligation;
  check: ConstraintCheck;
  /** What the cells write, each with the link or the exchange it is of. */
  cells: { of: ElementRecord; text: string }[];
}

type Base = { link: string; capacity: null; sum: null; unit: null; demands: never[]; witness: never[] };

/** A magnitude in the link's unit: the exact one the solver is given, and the double that is printed. */
interface ExactAmount {
  value: number;
  exact: Rational;
}

interface Prepared {
  row: LinkBudgetRow;
  /** One configuration's judgement of a variant-dependent link: collapsed into the link's single row after judging. */
  config?: { group: string; label: string[]; context?: string; idle?: string[] };
  /** One of the rows of one instance whose load is not known whole ({@link emitUncertain}). */
  fold?: { id: number; why: string; alone?: true };
  /** Why a sum within the capacity is no pass here. */
  noPass?: string;
  /** The exchanges whose demand the model's values make negative. */
  negative?: string[];
  capacity?: ExactAmount;
  demands?: ExactAmount[];
  symbolic?: SymbolicBudget;
  /** A symbolic row read under a variant overlay: decided on the fixed values alone, never by the solver's axiom set. */
  ground?: boolean;
}

/**
 * The values a selected variant redefines, while one context of a link is read: the declared feature's id to the
 * redefining feature whose value stands in for it. `null` outside a per-configuration read. Set and cleared around one
 * synchronous `emitRow`, so nothing else ever sees it.
 */
let OVERLAY: Map<ElementId, ElementRecord> | null = null;
/**
 * Beside {@link OVERLAY}, for the symbolic lane: the configuration's selected variants, the instance the context reads
 * in (`null`: the link where it is declared) and the elements a path is read from when that instance has no feature of
 * its head (the link and the exchanges, then what encloses them).
 */
let READ: { kept: ReadonlySet<string>; context: ElementRecord | null; scopes: ElementRecord[] } | null = null;


/** The element whose value a read of `el` takes: the redefinition the current overlay puts in its place, else itself. */
function valueHolder(el: ElementRecord): ElementRecord {
  return asOneNumber(OVERLAY?.get(el.id) ?? el);
}

export function validateLinkBudgetOptions(opts: LinkBudgetOptions): void {
  if (opts.timeoutMs !== undefined && (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0)) {
    throw new LinkBudgetOptionError(
      `--timeout must be a finite number of milliseconds greater than 0; got ${String(opts.timeoutMs)}`,
    );
  }
}

function isLinkBudgetCarrier(el: ElementRecord): boolean {
  if (el.eClass !== 'MetadataUsage' || el.attrs.annotation !== true) return false;
  const type = el.attrs.type;
  return type === LINK_BUDGET_QUALIFIED_CARRIER || type === LINK_BUDGET_SHORT_CARRIER;
}

/** `0.3000000000000000001`, which a double holds as 0.3: the number the text of `el` says, where that is another than its double. */
function writtenExactly(el: ElementRecord): Rational | undefined {
  const { value, valueText } = el.attrs;
  const exact = typeof value === 'number' && typeof valueText === 'string' ? decimalRational(valueText) : undefined;
  const double = exact && writtenRational(value as number);
  return double !== undefined && compareRationals(double, exact!) !== 0 ? exact : undefined;
}

function cellText(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return undefined;
  return storedText(raw);
}

function cellsOf(model: Model, carrier: ElementRecord): { cells: Map<string, Cell>; unknown: string[] } {
  const cells = new Map<string, Cell>();
  const unknown: string[] = [];
  for (const cell of model.children(carrier.id)) {
    if (cell.eClass !== 'AttributeUsage') continue;
    const name = cell.declaredName ?? '';
    const held = valueHolder(cell);
    const value = cellText(held.attrs.value);
    if (name === '' || value === undefined) continue;
    const ownUnit = cellText(held.attrs.unit);
    const exact = writtenExactly(held);
    cells.set(name, { name, value: held.attrs.value, ...(ownUnit ? { unit: ownUnit } : {}), ...(exact ? { exact } : {}) });
    if (name !== 'capacity' && name !== 'demand' && name !== 'unit') unknown.push(name);
  }
  return { cells, unknown };
}

/**
 * Why the budget written about `holder` is not read: a carrier elsewhere may be about it, or is and names a value, which is
 * looked up where the carrier is written and not in what it annotates.
 */
function aboutRefusal(model: Model, holder: ElementRecord): string | undefined {
  const carriers = carriersOn(model, holder.id, isLinkBudgetCarrier);
  const may = unfollowedAbout(model, isLinkBudgetCarrier).find((u) => (u.rivals.length === 0 ? carriers.length === 0 : u.rivals.includes(holder.id)));
  if (may !== undefined) return `a LinkBudget written in ${q(model, may.carrier.ownerId ?? '')} may be the one of ${q(model, holder.id)}: ${may.sentence}`;
  for (const c of carriers) {
    if (c.ownerId === holder.id) continue;
    const named = [...cellsOf(model, c).cells.values()].find((x) => x.name !== 'unit' && numericLiteral(x.value) === undefined);
    if (named !== undefined) {
      return `the LinkBudget about ${q(model, holder.id)} is written in ${q(model, c.ownerId ?? '')} and gives ${named.name} by a name or a formula (\`${cellText(named.value) ?? ''}\`), which is read only of a budget written in what it is about`;
    }
  }
  return undefined;
}

/** The value a read variable has in the current context: its path read from the context's instance or the link's scopes. */
function readVariable(model: Model, v: ContractVariable): InstanceRead {
  const segs = v.path.split('.');
  const declared = model.get(v.featureId);
  const unit = declared === undefined ? '' : (cellText(declared.attrs.unit)?.trim() ?? '');
  const starts = [...(READ?.context ? [READ.context] : []), ...(READ?.scopes ?? [])];
  for (const st of starts) {
    if (featureIn(model, st, segs[0]!) === undefined) continue;
    return readPath(model, st, segs, unit, READ?.kept ?? new Set());
  }
  return undefined;
}

/**
 * Why the overlay's redefinition of `declared` contradicts it, if it does: a value written with `=` binds the feature in
 * every instance (KerML 8.3.4.10.2), so a redefinition with another value makes the model contradict itself.
 */
function boundClash(model: Model, declared: ElementRecord): string | undefined {
  const held = valueHolder(declared);
  if (held.id === declared.id || declared.attrs.value === undefined || declared.attrs.defaultValue === true || declared.attrs.initialValue === true) return undefined;
  if (held.attrs.value === declared.attrs.value && cellText(held.attrs.unit) === cellText(declared.attrs.unit)) return undefined;
  return `${q(model, declared.id)} is bound with \`=\` in every instance, and ${q(model, held.id)} gives it another value: the model contradicts itself — no verdict (a \`default\` is the value a redefinition may replace)`;
}

/** A number of more digits than a double tells apart in `cells`, in the values of `features`, or in what those are worked out from. */
function tooLong(model: Model, cells: readonly Cell[], features: readonly ElementId[]): string | undefined {
  const more = (text: string): string | undefined => (text.match(/\d[\d.]*(?:[eE][+-]?\d+)?/g) ?? []).find((n) => n.replace(/[eE].*$/, '').replace('.', '').replace(/^0+/, '').length > 15);
  for (const c of cells) {
    const inText = c.exact !== undefined ? renderRational(c.exact) : more(cellText(c.value) ?? '');
    if (inText !== undefined) return c.exact !== undefined ? `the ${c.name}` : `\`${inText}\` in the ${c.name}`;
  }
  const seen = new Set(features);
  for (const id of seen) {
    const f = model.get(id);
    const held = f && valueHolder(f);
    if (held === undefined) continue;
    const text = writtenExactly(held) !== undefined ? String(held.attrs.valueText) : typeof held.attrs.value === 'string' ? more(held.attrs.value) : undefined;
    if (text !== undefined) return `\`${text}\` of ${q(model, held.id)}`;
    for (const g of siblingsNamed(model, held).values()) seen.add(g.id);
  }
  return undefined;
}

/** The features a derived value names: features of its owner, or of a type the owner specialises, by name. */
function siblingsNamed(model: Model, f: ElementRecord): Map<string, ElementRecord> {
  const out = new Map<string, ElementRecord>();
  if (typeof f.attrs.value !== 'string' || f.ownerId === null) return out;
  const names = new Set(f.attrs.value.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
  for (const sc of [f.ownerId, ...generalizationsOf(model, f.ownerId).map((g) => g.id)]) {
    for (const c of model.children(sc)) {
      const n = c.declaredName;
      if (n && c.id !== f.id && names.has(n) && !out.has(n)) out.set(n, c);
    }
  }
  return out;
}

/** Whether the feature's value is, or derives from, one the overlay redefines. */
function dependsOnOverlay(model: Model, f: ElementRecord, depth: number): boolean {
  if (OVERLAY?.has(f.id) === true) return true;
  if (depth >= 16) return false;
  return [...siblingsNamed(model, f).values()].some((d) => dependsOnOverlay(model, d, depth + 1));
}

/**
 * The value a read feature has in the current context, in the unit it is declared in: the value the evaluator gives the
 * redefinition the overlay puts in its place (or the feature itself) — a literal, a `default`, a derivation over the
 * redefining instance's own features — converted when the redefinition states another unit of the same dimension.
 */
function groundValue(model: Model, declared: ElementRecord, depth = 0): { value: number | boolean } | { refusal: string } | undefined {
  const held = valueHolder(declared);
  // A value derived from features the overlay redefines is read on their redefined values: the derivation is the
  // declared one, evaluated in the context's instance.
  if (held.id === declared.id && OVERLAY !== null && OVERLAY.size > 0 && typeof declared.attrs.value === 'string' && depth < 16) {
    const deps = siblingsNamed(model, declared);
    if ([...deps.values()].some((d) => dependsOnOverlay(model, d, 0))) {
      let refusal: string | undefined;
      let node: ExprNode;
      try {
        node = parseExpr(declared.attrs.value);
      } catch {
        return undefined;
      }
      const r = evaluate(node, (name) => {
        const d = deps.get(name);
        if (d === undefined) return undefined;
        const g = groundValue(model, d, depth + 1);
        if (g !== undefined && 'refusal' in g) refusal ??= g.refusal;
        return g !== undefined && 'value' in g ? g.value : undefined;
      });
      if (refusal !== undefined) return { refusal };
      if (!('value' in r)) return undefined;
      return typeof r.value === 'number' && Number.isFinite(r.value) ? { value: r.value } : typeof r.value === 'boolean' ? { value: r.value } : undefined;
    }
  }
  const r = evaluateFeatureValue(model, held.id);
  if (!('value' in r)) {
    // A value written with `=` binds the feature in every instance (KerML 8.3.4.10.2): a redefinition giving it
    // another value contradicts it, and a contradictory model has no verdict.
    const bound = held.id !== declared.id && declared.attrs.value !== undefined && declared.attrs.defaultValue !== true && declared.attrs.initialValue !== true;
    return bound
      ? { refusal: `${q(model, declared.id)} is bound with \`=\` in every instance, and ${q(model, held.id)} gives it another value: the model contradicts itself — no verdict (a \`default\` is the value a redefinition may replace)` }
      : undefined;
  }
  if (typeof r.value === 'boolean') return { value: r.value };
  if (typeof r.value !== 'number' || !Number.isFinite(r.value)) return undefined;
  const from = cellText(held.attrs.unit)?.trim() ?? '';
  const to = cellText(declared.attrs.unit)?.trim() ?? '';
  if (held.id === declared.id || from === '' || from === to) return { value: r.value };
  const a = resolveUnit(from);
  const b = to === '' ? undefined : resolveUnit(to);
  if (a === undefined || b === undefined || !dimEqual(a.dimension, b.dimension)) {
    return { refusal: `${q(model, held.id)} gives ${q(model, declared.id)} in ${from}, which does not convert to ${to === '' ? 'the unit it is declared without' : to}` };
  }
  return { value: (r.value * a.factorToSI + (a.offsetSI ?? 0) - (b.offsetSI ?? 0)) / b.factorToSI };
}

function numericLiteral(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  const text = cellText(value)?.trim() ?? '';
  if (text === '' || !Number.isFinite(Number(text))) return undefined;
  return Number(text);
}

function namedQuantity(model: Model, holder: ElementRecord, name: string): QuantityRead {
  const hits = model.children(holder.id).filter((c) => c.declaredName === name);
  if (hits.length !== 1) {
    return { error: `${hits.length === 0 ? 'no' : 'several'} direct feature(s) named ${name}` };
  }
  const hit = valueHolder(hits[0]!);
  const clash = boundClash(model, hits[0]!);
  if (clash !== undefined) return { error: clash };
  const value = numericLiteral(hit.attrs.value);
  if (value === undefined) return { error: `feature ${name} is not a literal number` };
  const unit = cellText(hit.attrs.unit);
  const exact = writtenExactly(hit);
  return { quantity: { value, ...(exact ? { exact } : {}), ...(unit ? { unit } : {}) } };
}

function quantityOf(model: Model, holder: ElementRecord, cell: Cell | undefined): QuantityRead {
  if (cell === undefined) return { error: 'cell is missing' };
  const direct = numericLiteral(cell.value);
  if (direct !== undefined) return { quantity: { value: direct, ...(cell.exact ? { exact: cell.exact } : {}), ...(cell.unit ? { unit: cell.unit } : {}) } };
  const written = cellText(cell.value)?.trim() ?? '';
  if (written === '') return { error: 'cell has no readable value' };
  const named = namedQuantity(model, holder, written);
  if (named.error !== undefined) return { error: `${written}: ${named.error}` };
  if (cell.unit !== undefined && named.quantity!.unit !== undefined && cell.unit !== named.quantity!.unit) {
    return { error: `${written} states two different units` };
  }
  return {
    quantity: {
      ...named.quantity!,
      unit: cell.unit ?? named.quantity!.unit,
    },
  };
}

function within(model: Model, el: ElementRecord, owner: ElementId): boolean {
  const seen = new Set<ElementId>();
  let cur: ElementId | null | undefined = el.id;
  while (cur && !seen.has(cur)) {
    if (cur === owner) return true;
    seen.add(cur);
    cur = model.get(cur)?.ownerId;
  }
  return false;
}

/** The links `owner`, or a part in it, has by its type and not in its own text. */
function inheritedLinks(model: Model, owner: ElementId): string[] {
  const out = new Set<string>();
  const seen = new Set<ElementId>();
  const visit = (id: ElementId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const f of effectiveFeatures(model, id)) {
      if (f.attrs.isLibrary === true) continue;
      if (!LINK_KINDS.has(f.eClass)) visit(f.id);
      else if (f.attrs.implicit !== true && !within(model, f, owner)) out.add(q(model, f.id));
    }
  };
  visit(owner);
  return [...out].sort();
}

function q(model: Model, id: ElementId | undefined): string {
  return id ? model.qualifiedName(id) || id : '?';
}

function undecided(
  row: Omit<LinkBudgetRow, 'verdict' | 'code' | 'detail' | 'checks'>,
  code: string,
  detail: string,
): LinkBudgetRow {
  return {
    ...row,
    verdict: 'undecided',
    code,
    detail,
    checks: { script: '', status: 'not-run', reason: detail, timedOut: false, timeoutMs: 0, elapsedMs: 0 },
  };
}

function realLiteral(value: number): string {
  if (!Number.isFinite(value)) return '0.0';
  if (Number.isInteger(value)) return `${value}.0`;
  const text = String(value);
  if (!/[eE]/.test(text)) return text;
  const [mantissa, exponent] = text.toLowerCase().split('e');
  const exp = Number(exponent);
  const negative = mantissa!.startsWith('-');
  const digits = mantissa!.replace('-', '').replace('.', '');
  const decimals = (mantissa!.split('.')[1] ?? '').length;
  const shift = decimals - exp;
  if (shift <= 0) return `${negative ? '-' : ''}${digits}${'0'.repeat(-shift)}.0`;
  if (shift >= digits.length) return `${negative ? '-' : ''}0.${'0'.repeat(shift - digits.length)}${digits}`;
  return `${negative ? '-' : ''}${digits.slice(0, shift)}.${digits.slice(shift)}`;
}

/**
 * `value` of `from` in `to`, exactly: 700 [g] is 0.7 [kg], where the double's product is 0.7000000000000001 and a demand of
 * it exceeds a capacity of 0.7. `undefined` for a number or a unit with no exact reading.
 */
function convertExactly(value: number, from: string, to: string, exactly?: Rational): ExactAmount | undefined {
  const [plainly, one, zero] = [value, 1, 0].map((n) => writtenRational(n));
  const written = exactly ?? plainly;
  const si = written && siRational(written, from);
  const origin = zero && siRational(zero, to);
  const unit = one && origin && siRational(one, to);
  const step = unit && subtractRationals(unit, origin);
  const above = si && origin && subtractRationals(si, origin);
  const exact = above && step && divideRationals(above, step);
  return exact && amountOf(exact);
}

function amountOf(exact: Rational): ExactAmount | undefined {
  const value = rationalToNumber(renderRational(exact));
  return typeof value === 'number' && Number.isFinite(value) ? { value, exact } : undefined;
}

function amountTerm(a: number | ExactAmount): string {
  if (typeof a === 'number') return realLiteral(a);
  const shown = writtenRational(a.value);
  return shown !== undefined && compareRationals(shown, a.exact) === 0 ? realLiteral(a.value) : renderRational(a.exact);
}

export function linkBudgetScript(capacity: number | ExactAmount, demands: readonly (number | ExactAmount)[]): string {
  const lines = ['(set-logic QF_LRA)', '(declare-const cap Real)'];
  demands.forEach((_, i) => lines.push(`(declare-const dem${i} Real)`));
  lines.push(`(assert (= cap ${amountTerm(capacity)}))`);
  demands.forEach((d, i) => lines.push(`(assert (= dem${i} ${amountTerm(d)}))`));
  lines.push(`(assert (> (+ ${demands.map((_, i) => `dem${i}`).join(' ')}) cap))`);
  lines.push('(check-sat)', '(exit)');
  return lines.join('\n');
}

type CellClass = 'literal' | 'symbolic' | 'literal-refusal';

/**
 * Does the model say more of what `feature` is than the value written on it: a binding, or an asserted relation that reads it?
 * The number written is then not its value by itself (`cap default = 10.0; bind cap = b;` is b's), and the solver, which
 * is given all of it, reads the cell.
 */
function statedBeside(model: Model, feature: ElementRecord): boolean {
  if (boundTo(model, feature.id, new Map()).length > 0) return true;
  const name = feature.declaredName;
  return model.ofKind('ConstraintUsage').some((c) => {
    const text = c.attrs.expression;
    if (!isAsserted(c) || c.attrs.isLibrary === true || typeof text !== 'string') return false;
    return relationNamesOf(text).some((n) => n.split('.').pop() === name && relationScope(model, c).get(n) === feature.id);
  });
}

/**
 * What a carrier cell asks the budget to do. A number (or a bare name whose only direct feature holds a
 * number) is the literal lane's, untouched; a name resolving to nothing worth converting, a dotted chain,
 * an expression or an operator is for the solver; a bare name whose only direct feature holds something
 * that is not a number keeps the literal lane's refusal.
 */
function classifyCell(model: Model, holder: ElementRecord, cell: Cell | undefined): CellClass {
  if (cell === undefined) return 'literal';
  const value = cell.value;
  if (typeof value === 'number') return Number.isFinite(value) ? 'literal' : 'symbolic';
  const written = cellText(value)?.trim() ?? '';
  if (written === '') return 'literal';
  if (written.startsWith('"')) return 'symbolic';
  if (!/^[A-Za-z_]\w*$/.test(written)) return 'symbolic';
  const hits = model.children(holder.id).filter((c) => c.declaredName === written);
  if (hits.length !== 1) return hits.length === 0 ? 'symbolic' : 'literal';
  const held = valueHolder(hits[0]!).attrs.value;
  if (held === undefined || held === null) return 'symbolic';
  if (statedBeside(model, hits[0]!)) return 'symbolic';
  // A bare number on a feature of a quantity kind is in coherent SI (`x : MassValue = 5` is 5 kg), not in the budget's unit.
  if (numericLiteral(held) !== undefined && !cellText(valueHolder(hits[0]!).attrs.unit)?.trim()) {
    const { unit, kindDimension } = declaredFacetsOf(model, valueHolder(hits[0]!).id);
    if (unit === undefined && kindDimension !== undefined && !dimEqual(kindDimension, DIMENSIONLESS)) return 'symbolic';
  }
  if (typeof held === 'number') return Number.isFinite(held) ? 'literal' : 'symbolic';
  if (typeof held === 'boolean') return 'literal-refusal';
  // A quoted literal is a value that is not a number; a derivation (`d * 2.0`) is a relation
  // the solver reads. Only the former keeps the literal lane's refusal.
  if (typeof held === 'string' && held.trim().startsWith('"')) return 'literal-refusal';
  return numericLiteral(held) !== undefined ? 'literal' : 'symbolic';
}

interface BudgetSide {
  node: ExprNode;
  reading: ReturnType<typeof readRelation>;
  factorOf: (v: ContractVariable) => { factor: number; offset: number };
}

function readBudgetSide(
  model: Model,
  holder: ElementRecord,
  cell: Cell,
  cellUnit: Unit,
  cellUnitName: string,
  unit: Unit,
  unitName: string,
  memo: DerivationMemo,
): BudgetSide | { refusal: string } {
  const raw = cellText(cell.value)?.trim() ?? '';
  if (raw === '') return { refusal: 'cell has no readable value' };
  const reading = readRelation(model, holder, raw, memo);
  if (reading.encodable !== true) return { refusal: `${raw}: ${reading.encodable.detail}` };
  const node = reading.node;
  if (node === null) return { refusal: `${raw}: the relation has no readable body` };
  const parsed = parseRelationBody(raw);
  if (parsed === undefined) return { refusal: `the body \`${raw}\` is not an expression this tool can read` };
  const dim = dimensionOfSide(model, holder, parsed.node, { memo }, parsed.literals);
  if ('unknown' in dim) {
    return { refusal: `${raw}: the side has no readable dimension${dim.detail ? ` (${dim.detail})` : ''}` };
  }
  const factorOf = (v: ContractVariable) =>
    reading.scale?.get(v.featureId) ?? { factor: v.siFactor, offset: v.siOffset };
  const plain =
    dimEqual(dim.dimension, DIMENSIONLESS) &&
    parsed.literals.size === 0 &&
    reading.variables.every((v) => {
      const s = factorOf(v);
      return s.factor === 1 && s.offset === 0;
    });
  if (plain) {
    if (!dimEqual(cellUnit.dimension, unit.dimension)) {
      return { refusal: `incompatible dimensions (${cellUnitName} vs ${unitName})` };
    }
    if ((cellUnit.offsetSI ?? 0) !== 0) {
      return { refusal: `unit ${cellUnitName} is an offset scale, which a sum cannot use` };
    }
    // A whole-side wrap is what makes `k + 2.0` come out in the link's unit: wrapping each symbol
    // alone would leave the added literal behind.
    const wrapped: ExprNode =
      cellUnit.factorToSI === 1
        ? node
        : { kind: 'binary', op: '*', left: node, right: { kind: 'num', value: cellUnit.factorToSI } };
    return { node: wrapped, reading, factorOf: () => ({ factor: 1, offset: 0 }) };
  }
  if (!dimEqual(dim.dimension, unit.dimension)) {
    return { refusal: `incompatible dimensions (${raw} vs ${unitName})` };
  }
  for (const v of reading.variables) {
    const s = factorOf(v);
    if (s.offset !== 0) {
      return { refusal: `\`${v.path}\` is read on an offset scale, which a sum cannot use` };
    }
  }
  return { node, reading, factorOf };
}

class BudgetRefusal extends Error {}

function buildSymbolic(
  model: Model,
  link: ElementRecord,
  carrier: ElementRecord,
  cells: Map<string, Cell>,
  flows: readonly ElementRecord[],
  unit: Unit,
  unitName: string,
  memo: DerivationMemo,
): Prepared {
  const name = q(model, link.id);
  const base = {
    link: name,
    capacity: null,
    sum: null,
    unit: unitName,
    demands: [] as LinkBudgetDemand[],
    witness: [] as WitnessValue[],
  };
  const refuse = (detail: string): Prepared => ({ row: undecided(base, CODE_UNSUPPORTED, detail) });

  const capacityCell = cells.get('capacity');
  if (capacityCell === undefined) return refuse('capacity: cell is missing');
  const capacityExpr = cellText(capacityCell.value)?.trim() ?? '';
  const capacityUnitName = capacityCell.unit ?? unitName;
  const capacityUnit = resolveUnit(capacityUnitName);
  if (capacityUnit === undefined) return refuse(`unknown capacity unit ${capacityUnitName}`);
  if ((capacityUnit.offsetSI ?? 0) !== 0) {
    return refuse(`capacity unit ${capacityUnitName} is an offset scale, which a sum cannot use`);
  }
  const capacitySide = readBudgetSide(model, link, capacityCell, capacityUnit, capacityUnitName, unit, unitName, memo);
  if ('refusal' in capacitySide) return refuse(`capacity: ${capacitySide.refusal}`);

  interface DemandSide {
    flow: ElementRecord;
    cell: Cell;
    side: BudgetSide;
    unitName: string;
    expression: string;
  }
  const demandSides: DemandSide[] = [];
  for (const flow of flows) {
    const flowName = q(model, flow.id);
    const flowCarriers = carriersOn(model, flow.id, isLinkBudgetCarrier);
    if (flowCarriers.length !== 1) {
      return refuse(`${flowName}: ${flowCarriers.length === 0 ? 'no' : 'several'} demand carrier(s)`);
    }
    const flowCells = cellsOf(model, flowCarriers[0]!);
    if (flowCells.unknown.length > 0) {
      return refuse(`${flowName}: unknown carrier cell(s): ${flowCells.unknown.join(', ')}`);
    }
    const demandCell = flowCells.cells.get('demand');
    if (demandCell === undefined) return refuse(`${flowName}: demand: cell is missing`);
    const stated = [demandCell.unit, flowCells.cells.has('unit') ? cellText(flowCells.cells.get('unit')!.value) : undefined]
      .filter((u): u is string => u !== undefined && u.trim() !== '');
    const distinct = [...new Set(stated)];
    if (distinct.length > 1) {
      return refuse(`${flowName}: demand states two different units (${distinct.join(', ')})`);
    }
    const demandUnitName = distinct[0] ?? unitName;
    const demandUnit = resolveUnit(demandUnitName);
    if (demandUnit === undefined) return refuse(`${flowName}: unknown unit ${demandUnitName}`);
    if ((demandUnit.offsetSI ?? 0) !== 0) {
      return refuse(`${flowName}: unit ${demandUnitName} is an offset scale, which a sum cannot use`);
    }
    const side = readBudgetSide(model, flow, demandCell, demandUnit, demandUnitName, unit, unitName, memo);
    if ('refusal' in side) return refuse(`${flowName}: demand: ${side.refusal}`);
    demandSides.push({
      flow,
      cell: demandCell,
      side,
      unitName: demandUnitName,
      expression: cellText(demandCell.value)?.trim() ?? '',
    });
  }

  // One feature read through two different instances (`net1.bw + net2.bw`) is two values: a dotted path is its own
  // variable; a plain name is the feature where it is declared, one variable on every side.
  const byFeature = new Map<string, ContractVariable>();
  const mergeKey = (v: ContractVariable) => (v.path.includes('.') ? `${v.featureId}\u0000${v.path}` : v.featureId);
  const mergedVars: ContractVariable[] = [];
  const pathOf = new Map<string, string>();
  const sortPerVar: Record<string, VarSort> = {};
  let keyN = 0;
  const rewrite = (side: BudgetSide, node: ExprNode): ExprNode => {
    const keyOf = new Map<string, string>();
    for (const v of side.reading.variables) {
      const s = side.factorOf(v);
      const existing = byFeature.get(mergeKey(v));
      if (existing !== undefined) {
        if (existing.siFactor !== s.factor || existing.siOffset !== s.offset) {
          throw new BudgetRefusal(`\`${v.path}\` is read on two different scales across the budget's sides`);
        }
        keyOf.set(v.path, existing.path);
        continue;
      }
      const key = `b${keyN++}`;
      const copy: ContractVariable = { ...v, path: key, siFactor: s.factor, siOffset: s.offset };
      byFeature.set(mergeKey(v), copy);
      pathOf.set(key, v.path);
      mergedVars.push(copy);
      sortPerVar[key] = side.reading.sortPerVar[v.path] ?? 'Real';
      keyOf.set(v.path, key);
    }
    return mapExpr(node, (ref) => {
      const key = keyOf.get(refText(ref));
      return key === undefined ? ref : { kind: 'ref', path: [key] };
    });
  };
  let goal: ExprNode;
  let demandNodes: ExprNode[];
  try {
    const capacityNode = rewrite(capacitySide, capacitySide.node);
    demandNodes = demandSides.map((s) => rewrite(s.side, s.side.node));
    const sum = demandNodes
      .slice(1)
      .reduce<ExprNode>((a, b) => ({ kind: 'binary', op: '+', left: a, right: b }), demandNodes[0]!);
    goal = { kind: 'binary', op: '>=', left: capacityNode, right: sum };
  } catch (e) {
    if (e instanceof BudgetRefusal) return refuse(e.message);
    throw e;
  }
  // Two variables of one feature (read through two instances) are named apart by the path each is read by.
  for (const v of mergedVars) {
    if (mergedVars.some((o) => o !== v && o.featureId === v.featureId)) v.qualifiedName = `${v.qualifiedName} (as ${pathOf.get(v.path) ?? v.path})`;
  }
  const long = tooLong(model, [capacityCell, ...demandSides.map((d) => d.cell)], mergedVars.map((v) => v.featureId));
  if (long !== undefined) return refuse(`${long} is written with more digits than are read in a formula, so the sum is not decided`);
  const goalText = `${capacityExpr || 'capacity'} >= ${demandSides.map((s) => `(${s.expression})`).join(' + ')}`;

  const stated = new Map<string, Rational>();
  const point = Object.assign(new Map<string, number | boolean>(), { exact: stated });
  const readVars: ReadVariable[] = [];
  const ground = OVERLAY !== null;
  for (const v of mergedVars) {
    if (ground) {
      // Under a variant overlay the solver's axiom set would hold every variant's value at once: the row is read on
      // the values this configuration fixes, the selected variant's where it redefines one, the declared one else.
      const declared = model.get(v.featureId);
      const held: InstanceRead = READ !== null ? readVariable(model, { ...v, path: pathOf.get(v.path) ?? v.path }) : declared === undefined ? undefined : groundValue(model, declared);
      if (held !== undefined && 'refusal' in held) return refuse(held.refusal);
      if (held !== undefined) {
        point.set(v.qualifiedName, held.value);
        // A number the model writes is that number, so a demand equal to the capacity is within it; a derived one is a double.
        const { written, unit } = held;
        const exact = written === undefined ? undefined : written.unit === unit ? writtenRational(written.value) : written.unit && unit ? convertExactly(written.value, written.unit, unit)?.exact : undefined;
        if (exact !== undefined) stated.set(v.qualifiedName, exact);
      }
    } else {
      // What a binding carries to a feature without a value is its value too.
      const held = propagateValues(model, { flows: false }).get(v.featureId);
      if (typeof held === 'number' || typeof held === 'boolean') point.set(v.qualifiedName, held);
    }
    const readUnit = v.unit === null ? undefined : resolveUnit(v.unit);
    const factorTerms =
      readUnit?.factorTerms !== undefined && readUnit.factorToSI === v.siFactor ? readUnit.factorTerms : undefined;
    readVars.push({
      path: v.path,
      qualifiedName: v.qualifiedName,
      factor: v.siFactor,
      offset: v.siOffset,
      ...(factorTerms !== undefined ? { factorTerms } : {}),
    });
  }
  const decided = rereadRelation(goal, readVars, point);
  const result: ConstraintCheck['result'] =
    'value' in decided ? (decided.value === true ? 'satisfied' : decided.value === false ? 'violated' : 'unknown') : 'unknown';
  const negative = demandSides.filter((_, i) => {
    const r = rereadRelation({ kind: 'binary', op: '>=', left: demandNodes[i]!, right: { kind: 'num', value: 0 } }, readVars, point);
    return 'value' in r && r.value === false;
  }).map((s) => q(model, s.flow.id));
  const check: ConstraintCheck = {
    id: carrier.id,
    ownerId: carrier.ownerId ?? null,
    expression: goalText,
    result,
    message: result === 'unknown' ? 'the model gives no value for every feature the budget reads' : '',
  };
  if (ground) {
    const reads = mergedVars
      .map((v) => (point.has(v.qualifiedName) ? `${v.qualifiedName} = ${String(point.get(v.qualifiedName))}` : null))
      .filter((x): x is string => x !== null);
    const groundRow = (verdict: LinkBudgetVerdict, code: string, detail: string): LinkBudgetRow => ({
      ...base,
      demands: demandSides.map((s) => ({ exchange: q(model, s.flow.id), value: null, unit: s.unitName, expression: s.expression })),
      verdict,
      code,
      detail,
      witness: [],
      checks: { script: '', status: 'not-run', reason: `evaluated on fixed values: ${reads.join(', ')}`, timedOut: false, timeoutMs: 0, elapsedMs: 0 },
      capacityExpr,
      goal: goalText,
    });
    if (result === 'satisfied') return { row: groundRow('proved', CODE_PROVED, 'within capacity'), ground: true, negative };
    if (result === 'violated') return { row: groundRow('refuted', CODE_REFUTED, 'demand exceeds capacity'), ground: true };
    return {
      row: groundRow('undecided', CODE_NOT_EVALUABLE, 'a feature the budget reads has no value the model fixes here'),
      ground: true,
    };
  }
  const obligation: Obligation = {
    requirement: null,
    shortId: '',
    subject: null,
    role: 'obligation',
    source: 'constraint',
    element: {
      id: carrier.id,
      eClass: carrier.eClass,
      ...(carrier.declaredName !== null ? { declaredName: carrier.declaredName } : {}),
      qualifiedName: q(model, carrier.id),
    },
    expression: goalText,
    node: goal,
    vars: mergedVars,
    sortPerVar,
    scaled: true,
    encodable: true,
    nonlinear: capacitySide.reading.nonlinear || demandSides.some((s) => s.side.reading.nonlinear),
    verifiedBy: [],
    method: null,
    evidence: [],
    status: 'open',
  };
  const row: LinkBudgetRow = {
    ...base,
    demands: demandSides.map((s) => ({
      exchange: q(model, s.flow.id),
      value: null,
      unit: s.unitName,
      expression: s.expression,
    })),
    verdict: 'undecided',
    code: CODE_UNSUPPORTED,
    detail: 'not judged',
    witness: [],
    checks: { script: '', status: 'not-run', reason: 'not judged', timedOut: false, timeoutMs: 0, elapsedMs: 0 },
    capacityExpr,
    goal: goalText,
  };
  return { row, symbolic: { carrier, obligation, check, cells: [{ of: link, text: capacityExpr }, ...demandSides.map((s) => ({ of: s.flow, text: s.expression }))] }, negative };
}

/** Why a cell of a budget is read otherwise than what it names is: asked as a relation where the link or the exchange stands. */
const misreadCell = (model: Model, cells: SymbolicBudget['cells']): string | undefined => misreadNames(model, cells.map(({ of, text }) => ({ at: of.ownerId, text })));

function symbolicRow(row: LinkBudgetRow, judgement: SmtJudgement, timeoutMs: number): LinkBudgetRow {
  const { outcome, detail } = judgement;
  const checks: LinkBudgetCheck = {
    script: '',
    status: outcome === 'proved' ? 'unsat' : outcome === 'refuted' ? 'sat' : 'unknown',
    reason: detail,
    timedOut: outcome === 'timeout',
    timeoutMs,
    elapsedMs: 0,
  };
  if (outcome === 'proved') {
    return { ...row, verdict: 'proved', code: CODE_PROVED, detail: 'within capacity', checks };
  }
  if (outcome === 'refuted') {
    return {
      ...row,
      verdict: 'refuted',
      code: CODE_REFUTED,
      detail: 'demand exceeds capacity',
      witness: judgement.witness,
      checks,
    };
  }
  if (outcome === 'timeout') {
    return { ...row, verdict: 'undecided', code: CODE_TIMEOUT, detail: `solver timed out after ${timeoutMs} ms`, checks };
  }
  if (outcome === 'unsupported') {
    return { ...row, verdict: 'undecided', code: CODE_UNSUPPORTED, detail, checks };
  }
  return { ...row, verdict: 'undecided', code: CODE_NOT_EVALUABLE, detail, checks };
}

/**
 * The features the read ones derive their values from, transitively: a name in a read feature's value expression that
 * is a feature of its owner or of a type the owner specialises. A redefinition of one changes what the budget reads.
 */
function derivedFrom(model: Model, read: ReadonlySet<ElementId>): Set<ElementId> {
  const out = new Set<ElementId>();
  const todo = [...read];
  while (todo.length > 0) {
    const f = model.get(todo.pop()!);
    if (f === undefined) continue;
    for (const c of siblingsNamed(model, f).values()) {
      if (read.has(c.id) || out.has(c.id)) continue;
      out.add(c.id);
      todo.push(c.id);
    }
  }
  return out;
}

/** Whether the capacity cell or a carried exchange's demand cell is for the solver's lane. */
function symbolicCells(model: Model, link: ElementRecord, cells: Map<string, Cell>, flows: readonly ElementRecord[]): boolean {
  if (classifyCell(model, link, cells.get('capacity')) === 'symbolic') return true;
  for (const flow of flows) {
    const flowCarriers = carriersOn(model, flow.id, isLinkBudgetCarrier);
    if (flowCarriers.length !== 1) continue;
    const flowCells = cellsOf(model, flowCarriers[0]!);
    if (flowCells.unknown.length > 0) continue;
    if (classifyCell(model, flow, flowCells.cells.get('demand')) === 'symbolic') return true;
  }
  return false;
}

/** Judge-ready row for a link and the exchanges it carries (one configuration's, or all when the load is not variant-dependent). */
function emitRow(
  out: Prepared[],
  model: Model,
  link: ElementRecord,
  carrier: ElementRecord,
  cells: Map<string, Cell>,
  flows: ElementRecord[],
  unit: Unit,
  unitName: string,
  base: Base,
): void {
    const noPass = (negative: string[]): Pick<Prepared, 'noPass'> => {
      const why = noPassFor(model, flows, negative);
      return why === undefined ? {} : { noPass: why };
    };
    if (symbolicCells(model, link, cells, flows)) {
      if (flows.length === 0) {
        out.push({
          row: undecided(base, CODE_UNSUPPORTED, 'no-demand: no carried exchange — zero demand is never assumed'),
        });
        return;
      }
      const p = buildSymbolic(model, link, carrier, cells, flows, unit, unitName, new Map());
      out.push({ ...p, ...noPass(p.negative ?? []) });
      return;
    }

    const capacityRead = quantityOf(model, link, cells.get('capacity'));
    if (capacityRead.error !== undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `capacity: ${capacityRead.error}`) });
      return;
    }
    const capacityUnitName = capacityRead.quantity!.unit ?? unitName;
    const capacityUnit = resolveUnit(capacityUnitName);
    if (capacityUnit === undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `unknown capacity unit ${capacityUnitName}`) });
      return;
    }
    if (!dimEqual(capacityUnit.dimension, unit.dimension)) {
      out.push({
        row: undecided(base, CODE_UNSUPPORTED, `incompatible capacity unit (${capacityUnitName} vs ${unitName})`),
      });
      return;
    }
    const capacity = convertExactly(capacityRead.quantity!.value, capacityUnitName, unitName, capacityRead.quantity!.exact);
    if (capacity === undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, 'capacity does not convert to a finite number') });
      return;
    }

    if (flows.length === 0) {
      out.push({
        row: undecided(
          { ...base, capacity: capacity.value, unit: unitName },
          CODE_UNSUPPORTED,
          'no-demand: no carried exchange — zero demand is never assumed',
        ),
      });
      return;
    }

    const demands: LinkBudgetDemand[] = [];
    const values: ExactAmount[] = [];
    let failure: string | undefined;
    for (const flow of flows) {
      const flowName = q(model, flow.id);
      const flowCarriers = carriersOn(model, flow.id, isLinkBudgetCarrier);
      if (flowCarriers.length !== 1) {
        failure = `${flowName}: ${flowCarriers.length === 0 ? 'no' : 'several'} demand carrier(s)`;
        break;
      }
      const flowCells = cellsOf(model, flowCarriers[0]!);
      if (flowCells.unknown.length > 0) {
        failure = `${flowName}: unknown carrier cell(s): ${flowCells.unknown.join(', ')}`;
        break;
      }
      const demandRead = quantityOf(model, flow, flowCells.cells.get('demand'));
      if (demandRead.error !== undefined) {
        failure = `${flowName}: demand: ${demandRead.error}`;
        break;
      }
      const statedUnits = [
        flowCells.cells.get('demand')?.unit,
        flowCells.cells.has('unit') ? cellText(flowCells.cells.get('unit')!.value) : undefined,
        demandRead.quantity!.unit,
      ].filter((u): u is string => u !== undefined && u.trim() !== '');
      const distinctUnits = [...new Set(statedUnits)];
      if (distinctUnits.length > 1) {
        failure = `${flowName}: demand states two different units (${distinctUnits.join(', ')})`;
        break;
      }
      const demandUnitName = distinctUnits[0] ?? unitName;
      const demandUnit = resolveUnit(demandUnitName);
      if (demandUnit === undefined) {
        failure = `${flowName}: unknown unit ${demandUnitName}`;
        break;
      }
      if (!dimEqual(demandUnit.dimension, unit.dimension)) {
        failure = `${flowName}: incompatible dimensions (${demandUnitName} vs ${unitName})`;
        break;
      }
      const amount = convertExactly(demandRead.quantity!.value, demandUnitName, unitName, demandRead.quantity!.exact);
      if (amount === undefined) {
        failure = `${flowName}: demand does not convert to a finite number`;
        break;
      }
      demands.push({ exchange: flowName, value: amount.value, unit: unitName });
      values.push(amount);
    }
    const total = values.map((v) => v.exact).reduce<Rational | undefined>((a, b) => a && addRationals(a, b), writtenRational(0));
    const sum = total && amountOf(total);
    if (sum === undefined) failure ??= 'the demands have no finite sum';
    if (failure !== undefined || sum === undefined) {
      out.push({
        row: undecided(
          { ...base, capacity: capacity.value, unit: unitName, demands },
          CODE_UNSUPPORTED,
          failure!,
        ),
      });
      return;
    }
    const negative = demands.filter((_, i) => compareRationals(values[i]!.exact, writtenRational(0)!) < 0).map((d) => d.exchange);
    out.push({
      row: {
        ...base,
        capacity: capacity.value,
        sum: sum.value,
        unit: unitName,
        demands,
        verdict: 'undecided',
        code: CODE_UNSUPPORTED,
        detail: 'not judged',
        checks: { script: '', status: 'not-run', reason: 'not judged', timedOut: false, timeoutMs: 0, elapsedMs: 0 },
      },
      capacity,
      demands: values,
      negative,
      ...noPass(negative),
    });
  }

/** A feature inside a variant that redefines something a budget reads, with the declared feature(s) it stands in for. */
interface Redefiner {
  el: ElementRecord;
  /** The read features it redefines (directly or through a chain of redefinitions). */
  targets: ElementRecord[];
  /** Its variant guard, innermost first (empty for a redefinition outside every variant). */
  guards: ElementRecord[];
  /** The instance the redefinition holds in: the usage or definition that owns it (a variant read by rule: itself). */
  holder: ElementRecord;
  /** A variant of a variation the budget reads (`variation attribute bw { variant attribute hi = 20.0; }`): its value is the variation's by rule (§7.6.7), no redefinition written. */
  byRule?: boolean;
}

/** Every usage that redefines a feature, with what it redefines and its variant guard, once per model revision. */
const variantRedefinitionMemo = new WeakMap<Model, { rev: number; list: { el: ElementRecord; closure: ElementRecord[]; guards: ElementRecord[] }[] }>();
function variantRedefinitions(model: Model): { el: ElementRecord; closure: ElementRecord[]; guards: ElementRecord[] }[] {
  const hit = variantRedefinitionMemo.get(model);
  if (hit !== undefined && hit.rev === model.rev) return hit.list;
  const list: { el: ElementRecord; closure: ElementRecord[]; guards: ElementRecord[] }[] = [];
  for (const el of model.all()) {
    if (el.attrs.isLibrary === true || !isUsage(el.eClass)) continue;
    const closure = redefinedClosure(model, el);
    if (closure.length === 0) continue;
    list.push({ el, closure: [...closure], guards: variantGuard(model, el) });
  }
  variantRedefinitionMemo.set(model, { rev: model.rev, list });
  return list;
}

/**
 * The features inside variants that redefine what this budget reads: the link, a carried exchange, any feature below
 * them (a named capacity or demand, a carrier cell), or a feature a symbolic cell reads. A feature below the link or an
 * exchange is the row's own, not a variant's change to it.
 */
function redefinersOf(model: Model, link: ElementRecord, flows: readonly ElementRecord[], read: ReadonlySet<ElementId>): Redefiner[] {
  const roots = [link, ...flows];
  const isRead = (f: ElementRecord): boolean => read.has(f.id) || roots.some((r) => within(model, f, r.id));
  const out: Redefiner[] = [];
  for (const r of variantRedefinitions(model)) {
    if (roots.some((x) => within(model, r.el, x.id))) continue;
    const targets = r.closure.filter(isRead);
    const holder = r.el.ownerId === null ? undefined : model.get(r.el.ownerId);
    if (targets.length > 0 && holder !== undefined) out.push({ el: r.el, targets, guards: r.guards, holder });
  }
  // A read variation usage takes the value of whichever of its variants is selected.
  for (const id of read) {
    const x = model.get(id);
    if (x === undefined || x.attrs.isVariation !== true || !isUsage(x.eClass)) continue;
    for (const v of model.children(x.id)) {
      if (v.attrs.isVariant !== true) continue;
      out.push({ el: v, targets: [x], guards: variantGuard(model, v), holder: v, byRule: true });
    }
  }
  return out;
}

/**
 * Whether the redefinition is one KerML allows: its owner inherits the feature it redefines (a type the owner
 * specialises declares it, or a feature the owner redefines owns it). A variant redefining a feature it does not
 * inherit (`variant part lo { connection :>> l { … } }` for a link of the variant's owner) changes nothing by the
 * letter of the spec, yet is written to; it is fenced, never read either way.
 */
function inScope(model: Model, r: Redefiner): boolean {
  if (r.byRule === true) return true;
  const owner = r.el.ownerId === null ? undefined : model.get(r.el.ownerId);
  if (owner === undefined) return false;
  const above = new Set<ElementId>([
    ...generalizationsOf(model, owner.id).map((g) => g.id),
    ...redefinedClosure(model, owner).map((g) => g.id),
  ]);
  return r.targets.every((t) => t.ownerId !== null && above.has(t.ownerId));
}

/**
 * Whether some instance reads what `owner` holds as it holds it: a usage is one instance; a definition is instantiated
 * by every usage it types and every definition below it; a variation by its variants alone. An instance in `covering`
 * (a holder of a redefinition the budget reads) is read in its own context, never as `owner` holds it.
 */
function readAsHeld(model: Model, owner: ElementRecord, covering: ReadonlySet<ElementId>, kept: ReadonlySet<string>): boolean {
  const seen = new Set<ElementId>();
  // The variants of a variation that this configuration selects (all of them when it selects none: a point outside the
  // family, or one left unselected, is read as any of them).
  const variantsRead = (variation: ElementRecord): boolean => {
    const variants = model.children(variation.id).filter((c) => c.attrs.isVariant === true);
    const selected = variants.filter((v) => kept.has(v.id));
    return variants.length === 0 || (selected.length > 0 ? selected : variants).some(instanceReads);
  };
  const instanceReads = (inst: ElementRecord): boolean => {
    if (seen.has(inst.id)) return false;
    seen.add(inst.id);
    if (covering.has(inst.id)) return false;
    // A variant this configuration leaves out (a sibling is selected) is no instance here.
    const point = inst.attrs.isVariant === true && inst.ownerId !== null ? model.get(inst.ownerId) : undefined;
    if (point?.attrs.isVariation === true && !kept.has(inst.id) && model.children(point.id).some((v) => kept.has(v.id))) return false;
    if (inst.attrs.isVariation === true) return variantsRead(inst);
    if (isUsage(inst.eClass)) return true;
    // A definition below the owner: read through its own instances.
    return instancesOf(model, inst).some(instanceReads);
  };
  if (owner.attrs.isVariation === true) return variantsRead(owner);
  if (isUsage(owner.eClass)) return true;
  return instancesOf(model, owner).some(instanceReads);
}

/** Whether some usage is of the definition `d`, or of one that specialises it. */
function instantiated(model: Model, d: ElementRecord, seen = new Set<ElementId>()): boolean {
  if (seen.has(d.id)) return false;
  seen.add(d.id);
  return instancesOf(model, d).some((e) => isUsage(e.eClass) || instantiated(model, e, seen));
}

/** Whether some instance reads `t` as declared, no redefinition the budget reads holding in it. */
function declaredValueRead(model: Model, t: ElementRecord, covering: ReadonlySet<ElementId>, kept: ReadonlySet<string>): boolean {
  // A variation usage is, in every configuration, the variant selected for it: its own value is never read.
  if (t.attrs.isVariation === true && isUsage(t.eClass)) return false;
  const owner = t.ownerId === null ? undefined : model.get(t.ownerId);
  if (owner === undefined) return true;
  return readAsHeld(model, owner, covering, kept);
}

/**
 * What a redefinition held in `h` also holds in: the usages enclosing it, the types and definitions it specialises, the
 * features it redefines, the variation it is a variant of — transitively.
 */
function aboveOf(model: Model, h: ElementRecord): Set<ElementId> {
  const out = new Set<ElementId>();
  const todo = [h];
  while (todo.length > 0) {
    const x = todo.pop()!;
    const next: ElementRecord[] = [
      ...model.typesOf(x.id),
      ...generalizationsOf(model, x.id),
      ...redefinedClosure(model, x),
      ...variantGeneral(model, x.id),
    ];
    const owner = x.ownerId === null ? undefined : model.get(x.ownerId);
    if (owner !== undefined && (isUsage(owner.eClass) || owner.eClass.endsWith('Definition'))) next.push(owner);
    for (const n of next) {
      if (n.id === h.id || out.has(n.id) || n.attrs.isLibrary === true) continue;
      out.add(n.id);
      todo.push(n);
    }
  }
  return out;
}

/** The non-library usages and definitions that specialise the definition `d` directly or through others. */
function instancesOf(model: Model, d: ElementRecord): ElementRecord[] {
  return model
    .all()
    .filter((e) => e.attrs.isLibrary !== true && e.id !== d.id && (isUsage(e.eClass) || e.eClass.endsWith('Definition')))
    .filter((e) => model.typesOf(e.id).some((g) => g.id === d.id) || variantGeneral(model, e.id).some((g) => g.id === d.id));
}

/** A fixed literal number a redefinition gives, in the unit the feature it redefines is declared in, else why not. */
function overlayRefusal(model: Model, r: Redefiner): string | undefined {
  const name = q(model, r.el.id);
  if (LINK_KINDS.has(r.el.eClass) || FLOW_KINDS.has(r.el.eClass)) {
    return carriersOn(model, r.el.id, isLinkBudgetCarrier).length > 0
      ? `${name} redefines a budgeted element with a LinkBudget carrier of its own, which is not read`
      : undefined;
  }
  return undefined;
}

/** An exchange allocated to a link, or to one that is the same link or among its values, and the variants it takes. */
interface Carried extends Allocated {
  guard: ReadonlySet<string>;
}

/** The links that redefine or subset `link`, those it redefines or subsets, and theirs: what is allocated to one may be on it. */
function familyOf(model: Model, link: ElementRecord): Set<ElementId> {
  const out = new Set<ElementId>([link.id]);
  const todo = [link.id];
  while (todo.length > 0) {
    const id = todo.pop()!;
    for (const r of model.edgesOf(id)) {
      if (r.eClass !== 'Redefinition' && r.eClass !== 'Subsetting' && r.eClass !== 'ReferenceSubsetting') continue;
      for (const x of [...(r.source ?? []), ...(r.target ?? [])]) {
        const e = model.get(x);
        if (e === undefined || out.has(x) || e.attrs.isLibrary === true || !LINK_KINDS.has(e.eClass)) continue;
        out.add(x);
        todo.push(x);
      }
    }
  }
  return out;
}

/** What is allocated to `link` or to one of its family. */
function allocatedTo(model: Model, link: ElementRecord, allocations: readonly ElementRecord[]): { al: ElementRecord; source: ElementRecord }[] {
  const family = familyOf(model, link);
  return allocations.flatMap((al) => {
    const source = al.source?.[0] === undefined ? undefined : model.get(al.source[0]);
    return source === undefined || !family.has(al.target?.[0] ?? '') ? [] : [{ al, source }];
  });
}

const once = (flows: readonly ElementRecord[]): ElementRecord[] => [...new Map(flows.map((f) => [f.id, f])).values()];

/** Why a sum within the capacity is no pass for these exchanges, if it is none. A sum over it is over it all the same. */
function noPassFor(model: Model, flows: readonly ElementRecord[], negative: readonly string[]): string | undefined {
  const several = flows.map((f) => ({ f, n: valuesOf(model, f) })).find((x) => x.n.hi > 1);
  if (several !== undefined) return `${q(model, several.f.id)} is \`[${several.n.written}]\`, several exchanges, and whether its demand is that of each or of all is not said: it is counted once — no verdict`;
  return negative.length === 0 ? undefined : `${negative.join(', ')} has a negative demand, which gives the others no room — no verdict`;
}

let folds = 0;

/**
 * The rows of a link in an instance some of whose exchanges are on it there or in another: with all of them, and with each
 * group that is together somewhere. {@link foldUncertain} makes one row of them once they are judged.
 */
function emitUncertain(model: Model, emit: (flows: ElementRecord[]) => Prepared[], sure: readonly Carrying[], maybe: readonly Maybe[], everywhere: ElementRecord[]): Prepared[] {
  const flowsOf = (xs: readonly Carrying[]): ElementRecord[] => [...new Map(xs.map((x) => [x.key, x.flow])).values()];
  if (maybe.length === 0) return emit(flowsOf(sure));
  const id = ++folds;
  const paths = (beside: boolean): string => [...new Set(maybe.filter((m) => (m.beside === true) === beside).map((m) => m.through))].join(', ');
  const [elsewhere, others] = [paths(false), paths(true)];
  const open = [
    ...(elsewhere === '' ? [] : [`what is allocated through ${elsewhere} may or may not be on the same link as the rest`]),
    ...(others === '' ? [] : [`${others} may or may not be one more exchange beside the rest`]),
  ].join(', and ');
  const why = `${open}: together they are over the capacity, and nothing says that they are — no verdict`;
  const all = flowsOf([...sure, ...maybe.flatMap((m) => m.flows)]);
  // A negative demand on another of the links may be on this one: what is over the capacity only without it is not called over.
  const negative = emit(everywhere).flatMap((p) => p.negative ?? []);
  const less = everywhere.filter((f) => negative.includes(q(model, f.id)));
  const alone = [sure, ...maybe.filter((m) => m.together).map((m) => m.flows)].filter((g) => g.length > 0).map((g) => { const on = flowsOf(g); return [...on, ...less.filter((f) => !on.includes(f))]; });
  return [
    ...emit(all).map((p) => ({ ...p, fold: { id, why } })),
    ...alone.flatMap((g) => emit(g).map((p) => ({ ...p, fold: { id, why, alone: true as const } }))),
  ];
}

/** One row for each {@link emitUncertain}: within capacity with everything, it is; over it with what is surely together, it is over. */
function foldUncertain(prepared: readonly Prepared[], rows: readonly LinkBudgetRow[]): { prepared: Prepared[]; rows: LinkBudgetRow[] } {
  const out = { prepared: [] as Prepared[], rows: [] as LinkBudgetRow[] };
  for (let i = 0; i < prepared.length; ) {
    const fold = prepared[i]!.fold;
    let j = i + 1;
    while (fold !== undefined && prepared[j]?.fold?.id === fold.id) j++;
    let row = rows[i]!;
    if (fold !== undefined && row.verdict !== 'proved') {
      const over = rows.slice(i + 1, j).find((r) => r.verdict === 'refuted');
      if (over !== undefined) row = over;
      else if (row.verdict === 'refuted') row = { ...row, verdict: 'undecided', code: CODE_UNSUPPORTED, detail: fold.why, sum: null, witness: [] };
    }
    out.prepared.push(prepared[i]!);
    out.rows.push(row);
    i = j;
  }
  return out;
}

const foreignRefusal = (model: Model, r: Redefiner): string => `${q(model, r.el.id)} redefines what the demand of an exchange reads, in the part the exchange is in, and its value there is not read — no verdict`;

const NOT_ENUMERATED =
  'variant-dependent load: carried exchanges sit in variants, but the configurations were not enumerated — no verdict over a sum across variants';

/**
 * Variant-dependent load: one prepared row per configuration holding the link — and, where variants redefine a value
 * the budget reads, one per context of the configuration (the declared values, when an instance reads them, and each
 * selected variant's overlay) — collapsed into the link's row by `collapseGroups`.
 */
function emitVariantRows(
  out: Prepared[],
  model: Model,
  link: ElementRecord,
  carrier: ElementRecord,
  cells: Map<string, Cell>,
  carried: readonly Carried[],
  flows: ElementRecord[],
  unit: Unit,
  unitName: string,
  base: Base,
  redefiners: Redefiner[],
): void {
  const ids = (els: ElementRecord[]) => els.flatMap((e) => variantGuard(model, e).map((g) => g.id));
  const linkGuard = new Set(ids([link]));
  const all = new Set<string>(linkGuard);
  for (const c of carried) for (const x of c.guard) all.add(x);
  for (const r of redefiners) for (const g of r.guards) all.add(g.id);
  // No variant anywhere: the one configuration there is, every redefinition in it.
  const configs = all.size === 0 ? [{ kept: new Set<string>(), label: [] as string[] }] : familyConfigurations(model, [...all]);
  if (configs === null || configs.length === 0) {
    out.push({
      row: undecided(
        base,
        CODE_UNSUPPORTED,
        redefiners.length > 0
          ? 'variant-dependent values: a value the budget reads is redefined in a variant, but the configurations were not enumerated — no verdict'
          : NOT_ENUMERATED,
      ),
    });
    return;
  }
  const group = link.id;
  const linkOwner = link.ownerId === null ? undefined : model.get(link.ownerId);
  const chain = (e: ElementRecord): ElementRecord[] => {
    const out: ElementRecord[] = [];
    for (let x: ElementRecord | undefined = e; x !== undefined; x = x.ownerId === null ? undefined : model.get(x.ownerId)) {
      if (isUsage(x.eClass) || x.eClass.endsWith('Definition')) out.push(x);
    }
    return out;
  };
  const scopes = [...chain(link), ...flows.flatMap(chain)];
  interface Context { name: string | undefined; overlay: Map<ElementId, ElementRecord> | null; holder?: ElementRecord; refusal?: string }
  let any = false;
  for (const cfg of configs) {
    if (![...linkGuard].every((g) => cfg.kept.has(g))) continue;
    any = true;
    const here = carried.filter((c) => [...c.guard].every((g) => cfg.kept.has(g)));
    const active = redefiners.filter((r) => r.guards.every((g) => cfg.kept.has(g.id)));
    // Each instance holding a redefinition the budget reads is its own context: its overlay is every redefinition held
    // in it or in what it specialises, encloses it or it redefines, the nearest one winning. The declared values are a
    // context too while some instance holds no such redefinition.
    // An instance of the link's owner (a specialisation, a usage typed by it, a variant of one) is read on its own; a
    // holder nested inside one instance (a variant of a part the link reads through `net.bw`) is part of that
    // instance's reading, its value reached by the path in the configuration.
    const instanceOfOwner = (h: ElementRecord) =>
      chain(h).some((x) => generalizationsOf(model, x.id).some((g) => g.id === link.id || (linkOwner !== undefined && g.id === linkOwner.id)));
    const inner = active.some((r) => !instanceOfOwner(r.holder));
    const holders = [...new Map(active.filter((r) => instanceOfOwner(r.holder)).map((r) => [r.holder.id, r.holder])).values()];
    const covering = new Set(holders.map((h) => h.id));
    const above = new Map(holders.map((h) => [h.id, aboveOf(model, h)]));
    const contextIn = (h: ElementRecord): Context => {
      const mine = above.get(h.id)!;
      const overlay = new Map<ElementId, ElementRecord>();
      const from = new Map<ElementId, ElementRecord>();
      let refusal: string | undefined;
      for (const r of active) {
        if (r.holder.id !== h.id && !mine.has(r.holder.id)) continue;
        refusal ??= overlayRefusal(model, r);
        if (LINK_KINDS.has(r.el.eClass) || FLOW_KINDS.has(r.el.eClass)) continue;
        for (const t of r.targets) {
          const prev = from.get(t.id);
          if (prev !== undefined && prev.id !== r.holder.id) {
            // The nearer holder wins: the instance itself, else the one the other sits above.
            const nearer = (x: ElementRecord, y: ElementRecord) => x.id === h.id || above.get(x.id)!.has(y.id);
            if (nearer(r.holder, prev)) {
              overlay.set(t.id, r.el);
              from.set(t.id, r.holder);
            } else if (!nearer(prev, r.holder)) {
              refusal ??= `${q(model, t.id)} is redefined both in ${q(model, prev.id)} and in ${q(model, r.holder.id)}, neither of which specialises the other`;
            }
            continue;
          }
          if (prev !== undefined && overlay.get(t.id)!.id !== r.el.id) refusal ??= `${q(model, t.id)} is redefined twice in ${q(model, h.id)}`;
          overlay.set(t.id, r.el);
          from.set(t.id, r.holder);
        }
      }
      return { name: `in ${q(model, h.id)}`, overlay, holder: h, ...(refusal !== undefined ? { refusal } : {}) };
    };
    let loads: LinkInstances;
    try {
      loads = linkInstances(model, link, here, cfg.kept);
    } catch (e) {
      if (!(e instanceof TooManyInstances)) throw e;
      out.push({ row: undecided(base, CODE_UNSUPPORTED, 'the instances the link is in are more than are read — no verdict'), config: { group, label: cfg.label } });
      continue;
    }
    const upOf = (path: readonly ElementRecord[]): Set<ElementId> => new Set(path.flatMap((e) => [e.id, ...aboveOf(model, e)]));
    // What the part an exchange is in redefines holds for its demand there, and the link's own context does not have it.
    const foreignOf = (x: LinkInstance): Redefiner | undefined => {
      if (active.length === 0) return undefined;
      const [there, here] = [upOf(x.from), upOf(x.path)];
      return active.find((r) => there.has(r.holder.id) && !here.has(r.holder.id));
    };
    const foreign = new Map(loads.instances.map((x) => [x, foreignOf(x)]));
    const setOf = (x: LinkInstance): string => JSON.stringify([x.sure.map((f) => f.flow.id).sort(), x.maybe.map((m) => [m.flows.map((f) => f.flow.id), m.through]), x.more, foreign.get(x)?.el.id]);
    const apart = new Set(loads.instances.map(setOf)).size > 1;
    // Nothing allocated in one of them is said beside the verdict on the others; in all of them, it is no pass.
    const loaded = apart ? loads.instances.filter((x) => x.sure.length + x.maybe.length > 0) : loads.instances;
    const idle = apart ? loads.idle : [];
    const contexts: { ctx: Context; load: Pick<LinkInstance, 'sure' | 'maybe' | 'more'>; at?: { name: string; more: number } }[] = [];
    if (redefiners.length === 0 || apart) {
      // Each instance in the context of the nearest of the holders on its path: its own load, its own values.
      const seen = new Map<string, { name: string; more: number }>();
      for (const x of loaded) {
        const on = new Set(x.path.map((e) => e.id));
        const over = new Set(x.path.flatMap((e) => [...aboveOf(model, e)]));
        const held = holders.filter((h) => on.has(h.id) || over.has(h.id));
        const near = held.filter((h) => !held.some((o) => o.id !== h.id && above.get(o.id)!.has(h.id)));
        const key = `${near.map((h) => h.id).join(' ')} ${setOf(x)}`;
        const hit = seen.get(key);
        if (hit !== undefined) {
          hit.more++;
          continue;
        }
        const said = { name: x.name, more: 0 };
        seen.set(key, said);
        const ctx: Context = near.length === 0
          ? { name: undefined, overlay: null }
          : near.length === 1
            ? { ...contextIn(near[0]!), name: undefined }
            : { name: undefined, overlay: null, refusal: `what the budget reads is redefined in ${near.map((h) => q(model, h.id)).join(' and in ')}, which hold for one instance and neither of which specialises the other` };
        const other = foreign.get(x);
        if (other !== undefined) ctx.refusal ??= foreignRefusal(model, other);
        contexts.push({ ctx, load: x, ...(apart ? { at: said } : {}) });
      }
    } else if (loaded[0] !== undefined && foreign.get(loaded[0]) !== undefined) {
      contexts.push({ ctx: { name: undefined, overlay: null, refusal: foreignRefusal(model, foreign.get(loaded[0])!) }, load: loaded[0] });
    } else {
      const load = loaded[0] ?? { sure: once(here.map((c) => c.flow)).map((flow) => ({ flow, key: flow.id })), maybe: [] };
      const declaredRead = redefiners.some((r) => r.targets.some((t) => declaredValueRead(model, t, covering, cfg.kept)));
      const add = (ctx: Context): number => contexts.push({ ctx, load });
      if (declaredRead || holders.length === 0 || inner) add({ name: holders.length === 0 ? undefined : 'as declared', overlay: null });
      for (const h of holders) {
        // A usage refined further by a holder below it is read through that holder's context; a definition by its instances.
        const hOwner = h.ownerId === null ? undefined : model.get(h.ownerId);
        if (isUsage(h.eClass) && hOwner !== undefined && hOwner.eClass.endsWith('Definition')) {
          // A usage a definition declares is in every instance of that definition: read while one of them does not
          // redefine it again.
          const again = new Set(holders.filter((o) => o.id !== h.id && redefinedClosure(model, o).some((g) => g.id === h.id)).map((o) => o.ownerId!));
          if (!readAsHeld(model, hOwner, again, cfg.kept) && (again.size > 0 || instantiated(model, hOwner))) continue;
        } else if (isUsage(h.eClass) && holders.some((o) => o.id !== h.id && above.get(o.id)!.has(h.id))) continue;
        if (!isUsage(h.eClass) && !readAsHeld(model, h, new Set([...covering].filter((x) => x !== h.id)), cfg.kept)) continue;
        add(contextIn(h));
      }
      // No instance at all: each definition is read as one of it would be.
      if (contexts.length === 0) for (const h of [undefined, ...holders]) if (h === undefined || !isUsage(h.eClass)) add({ name: h === undefined ? 'as declared' : `in ${q(model, h.id)}`, overlay: null, ...(h === undefined ? {} : { holder: h }) });
    }
    for (const { ctx, load, at } of contexts) {
      const name = at === undefined ? ctx.name : `in ${at.name}${at.more > 0 ? ` and ${at.more} more like it` : ''}`;
      let tmp: Prepared[] = [];
      if (ctx.refusal !== undefined) {
        tmp.push({ row: undecided(base, CODE_UNSUPPORTED, ctx.refusal) });
      } else {
        // An overlay, even an empty one, reads the symbolic lane on fixed values: the axiom set holds every variant's value.
        OVERLAY = redefiners.length > 0 ? (ctx.overlay ?? new Map()) : null;
        const ctxLink = ctx.holder === undefined ? undefined : featureIn(model, ctx.holder, nameOf(model, link) ?? '');
        READ = redefiners.length > 0 ? { kept: cfg.kept, context: ctx.holder ?? null, scopes: [...(ctxLink ? [ctxLink] : []), ...scopes] } : null;
        try {
          const emit = (on: ElementRecord[]): Prepared[] => {
            const rows: Prepared[] = [];
            emitRow(rows, model, link, carrier, cells, on, unit, unitName, base);
            return rows;
          };
          tmp = emitUncertain(model, emit, load.sure, load.maybe, once(here.map((c) => c.flow)));
          if (load.more !== undefined) for (const p of tmp) p.noPass ??= `${load.more}: how many exchanges that is, is not counted here — no verdict`;
        } finally {
          OVERLAY = null;
          READ = null;
        }
      }
      for (const p of tmp) out.push({ ...p, config: { group, label: cfg.label, ...(name !== undefined ? { context: name } : {}), ...(idle.length > 0 ? { idle } : {}) } });
    }
  }
  if (!any) {
    out.push({ row: undecided(base, CODE_UNSUPPORTED, 'variant-dependent load: no configuration holds the link — no verdict') });
  }
}

/** Replace each link's per-configuration rows by one row: refuted iff some configuration refutes, proved iff all prove. */
function collapseGroups(preparedIn: Prepared[], rowsIn: LinkBudgetRow[]): LinkBudgetRow[] {
  // A configuration read in several contexts (as declared, in the selected variant) holds iff every context holds,
  // fails iff one fails: folded into one row per configuration before the configurations are.
  const prepared: Prepared[] = [];
  const rows: LinkBudgetRow[] = [];
  for (let i = 0; i < preparedIn.length; ) {
    const cfg = preparedIn[i]!.config;
    let j = i + 1;
    if (cfg !== undefined) {
      const key = (p: Prepared) => (p.config === undefined ? null : `${p.config.group}\u0000${p.config.label.join('\u0001')}`);
      while (j < preparedIn.length && key(preparedIn[j]!) === key(preparedIn[i]!)) j++;
    }
    if (cfg === undefined || (j === i + 1 && cfg.context === undefined)) {
      prepared.push(preparedIn[i]!);
      rows.push(rowsIn[i]!);
      i = j;
      continue;
    }
    const rs = rowsIn.slice(i, j);
    const names = preparedIn.slice(i, j).map((p) => p.config!.context ?? 'as declared');
    const bad = rs.findIndex((r) => r.verdict === 'refuted');
    const open = rs.findIndex((r) => r.verdict !== 'proved');
    const pick = bad >= 0 ? bad : open >= 0 ? open : 0;
    const r = rs[pick]!;
    const idle = cfg.idle ?? [];
    const none = idle.length === 0 ? '' : `; nothing is allocated to it in ${idle.slice(0, 5).join(', ')}${idle.length > 5 ? ` and ${idle.length - 5} more` : ''}`;
    const detail = `${
      bad >= 0
        ? `${r.detail} (${names[bad]})`
        : open >= 0
          ? `${r.detail} (${names[open]})`
          : `${r.detail} (${names.join('; ')})`
    }${none}`;
    prepared.push({ ...preparedIn[i]!, config: { group: cfg.group, label: cfg.label } });
    rows.push({ ...r, detail });
    i = j;
  }
  const out: LinkBudgetRow[] = [];
  for (let i = 0; i < prepared.length; ) {
    const cfg = prepared[i]!.config;
    if (cfg === undefined) {
      out.push(rows[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < prepared.length && prepared[j]!.config?.group === cfg.group) j++;
    const rs = rows.slice(i, j);
    const labels = prepared.slice(i, j).map((p) => p.config!.label);
    // No variant: the instances' contexts are the whole reading, no configuration to name.
    if (labels.length === 1 && labels[0]!.length === 0) {
      out.push(rs[0]!);
      i = j;
      continue;
    }
    const text = (k: number) => (labels[k]!.length === 0 ? 'the only configuration' : labels[k]!.join(', '));
    const configurations = rs.map((r, k) => ({ label: labels[k]!, verdict: r.verdict, sum: r.sum, code: r.code }));
    const refuted = rs.findIndex((r) => r.verdict === 'refuted');
    let pick: number;
    let verdict: LinkBudgetVerdict;
    let code: string | null;
    let detail: string;
    if (refuted >= 0) {
      pick = refuted;
      verdict = 'refuted';
      code = CODE_REFUTED;
      const r = rs[refuted]!;
      detail = `${r.detail} in the configuration ${text(refuted)}${r.sum === null ? '' : ` (sum ${realLiteral(r.sum)} ${r.unit ?? ''})`}`;
    } else if (rs.every((r) => r.verdict === 'proved')) {
      pick = 0;
      verdict = 'proved';
      code = CODE_PROVED;
      detail = `within capacity in every configuration holding the link (${rs.length})`;
    } else {
      pick = rs.findIndex((r) => r.verdict !== 'proved');
      verdict = 'undecided';
      code = rs[pick]!.code ?? CODE_UNSUPPORTED;
      const bad = rs.map((r, k) => (r.verdict === 'proved' ? null : `${text(k)}: ${r.detail}`)).filter((x) => x !== null);
      detail = `undecided in ${bad.length} configuration(s) — ${bad.join('; ')}`;
    }
    out.push({ ...rs[pick]!, verdict, code, detail, configurations });
    i = j;
  }
  return out;
}

/** The paths these allocations write as `n1::l`, read as `n1.l` (`mapper/usage-path-spelling`); by its letter it is every Net's `l`. */
function pathsReadAs(allocations: readonly ElementRecord[]): { written: string; read: string }[] {
  const out = new Map<string, { written: string; read: string }>();
  for (const al of allocations) {
    for (const side of ['source', 'target'] as const) {
      const [written, read] = [al.attrs[`${side}Spelled`], al.attrs[`${side}Chain`]];
      // Where the end was moved since, the path is another.
      if (typeof written === 'string' && typeof read === 'string' && written.replace(/::/g, '.') === read.replace(/::/g, '.')) out.set(written, { written, read });
    }
  }
  return [...out.values()];
}

function prepare(model: Model, opts: LinkBudgetOptions): Prepared[] {
  const out: Prepared[] = [];
  const links = model.all().filter(
    (el) =>
      LINK_KINDS.has(el.eClass) &&
      el.attrs.isLibrary !== true &&
      (opts.element === undefined || within(model, el, opts.element)),
  );
  const allocations = model.all().filter(
    (el) => ALLOCATION_KINDS.has(el.eClass) && el.attrs.isLibrary !== true,
  );
  // A flow that redefines or subsets another (`flow :>> h`) says so in its text alone: then each instance is asked which it has.
  const redefinedFlows = model.all().some((el) => el.attrs.alsoOf !== undefined && FLOW_KINDS.has(el.eClass) && el.attrs.isLibrary !== true);
  for (const link of links) {
    const name = q(model, link.id);
    const base = { link: name, capacity: null, sum: null, unit: null, demands: [], witness: [] };
    const first = out.length;
    const carriers = carriersOn(model, link.id, isLinkBudgetCarrier);
    const elsewhere = [link, ...allocatedTo(model, link, allocations).map((c) => c.source).filter((s) => carriers.length > 0 && FLOW_KINDS.has(s.eClass))]
      .map((x) => aboutRefusal(model, x)).find((why) => why !== undefined);
    if (elsewhere !== undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, elsewhere) });
      continue;
    }
    if (carriers.length === 0) {
      // `connection :>> l { … }` has the budget of the link it redefines, and the row of that one reads every instance.
      const budgeted = [...redefinedClosure(model, link)].find((g) => g.id !== link.id && LINK_KINDS.has(g.eClass) && carriersOn(model, g.id, isLinkBudgetCarrier).length > 0);
      if (budgeted !== undefined) {
        if (!links.includes(budgeted)) out.push({ row: undecided(base, CODE_UNSUPPORTED, `the budget of this link is stated at ${q(model, budgeted.id)}, which it redefines, and is read there: ask for that link, or for the whole model`) });
        continue;
      }
      out.push({
        row: {
          ...base,
          verdict: 'no-budget',
          code: CODE_NOT_EVALUABLE,
          detail: 'no LinkBudget carrier on the link',
          checks: { script: '', status: 'not-run', reason: 'no LinkBudget carrier', timedOut: false, timeoutMs: 0, elapsedMs: 0 },
        },
      });
      continue;
    }
    if (carriers.length !== 1) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `${carriers.length} LinkBudget carriers on the link`) });
      continue;
    }
    const { cells, unknown } = cellsOf(model, carriers[0]!);
    if (unknown.length > 0) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `unknown carrier cell(s): ${unknown.join(', ')}`) });
      continue;
    }
    const unitCell = cells.get('unit');
    const holderUnit = unitCell === undefined ? undefined : cellText(unitCell.value);
    if (holderUnit === undefined || holderUnit.trim() === '') {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, 'capacity has no carrier unit') });
      continue;
    }
    const unitName = holderUnit;
    const unit = resolveUnit(unitName);
    if (unit === undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `unknown unit ${unitName}`) });
      continue;
    }
    const onLink = allocatedTo(model, link, allocations);
    // Coordinator fence: a link allocated to this link (\`allocate logical to physical\`) carries that link's exchanges too,
    // and their demand is not summed here — a pass without it would be a sum over part of the load.
    const carriedLink = onLink.map((c) => c.source).find((el) => LINK_KINDS.has(el.eClass));
    if (carriedLink !== undefined) {
      out.push({
        row: undecided(
          base,
          CODE_UNSUPPORTED,
          `carries the link ${q(model, carriedLink.id)}, whose exchanges' demand is not summed here — no verdict over part of the load`,
        ),
      });
      continue;
    }
    const carried: Carried[] = onLink
      .filter((c) => FLOW_KINDS.has(c.source.eClass))
      .map(({ al, source }) => ({ al, flow: source, guard: new Set([al, source].flatMap((e) => variantGuard(model, e).map((g) => g.id))) }));
    // Fence: a guard anywhere (the link, an allocation, its exchange) makes the load a function of the configuration;
    // a plain sum across exclusive variants is not a configuration.
    const guarded = variantGuard(model, link).length > 0 || carried.some((c) => c.guard.size > 0);
    // Written twice, an allocation is still of one exchange.
    const flows = once(carried.map((c) => c.flow));
    // The features a symbolic cell reads, beside the link's and the exchanges' own: what a variant may redefine.
    const read = new Set<ElementId>();
    const symbolicRead = flows.length === 0 || !symbolicCells(model, link, cells, flows) ? undefined : buildSymbolic(model, link, carriers[0]!, cells, flows, unit, unitName, new Map()).symbolic;
    for (const v of symbolicRead?.obligation.vars ?? []) read.add(v.featureId);
    for (const id of derivedFrom(model, read)) read.add(id);
    const redefiners = redefinersOf(model, link, flows, read);
    const outOfScope = redefiners.find((r) => !inScope(model, r));
    if (outOfScope !== undefined) {
      out.push({
        row: undecided(
          base,
          CODE_UNSUPPORTED,
          `${q(model, outOfScope.el.id)} redefines ${outOfScope.targets.map((t) => q(model, t.id)).join(', ')}, which the element it sits in does not inherit (KerML: a feature redefines only an inherited one) — no verdict over a value it may or may not change`,
        ),
      });
      continue;
    }
    // Allocated to the link itself, in its type or from outside by the type's name, every exchange is on it in every instance.
    const inPackage = (e: ElementRecord): boolean => model.ancestors(e.id).every((a) => /Package$/.test(a.eClass));
    const everywhere = !redefinedFlows && carried.every((c) => c.al.attrs.sourceChain === undefined && (c.flow.ownerId === link.ownerId || inPackage(c.flow)) && c.al.target![0] === link.id && c.al.attrs.targetChain === undefined && valuesOf(model, c.flow).lo > 0 && (c.al.ownerId === link.ownerId || inPackage(c.al)));
    if (guarded || redefiners.length > 0 || familyOf(model, link).size > 1 || valuesOf(model, link).hi > 1 || !everywhere) {
      emitVariantRows(out, model, link, carriers[0]!, cells, carried, flows, unit, unitName, base, redefiners);
    } else emitRow(out, model, link, carriers[0]!, cells, flows, unit, unitName, base);
    const readAs = pathsReadAs(carried.map((c) => c.al));
    if (readAs.length > 0) for (const p of out.slice(first)) p.row.readAs = readAs;
  }
  return out;
}

function verdictOf(rows: readonly LinkBudgetRow[], allowInconclusive: boolean): LinkBudgetVerdictCounts {
  const proved = rows.filter((r) => r.verdict === 'proved').length;
  const refuted = rows.filter((r) => r.verdict === 'refuted').length;
  const undecided = rows.filter((r) => r.verdict === 'undecided').length;
  const noBudget = rows.filter((r) => r.verdict === 'no-budget').length;
  const evaluated = proved + refuted;
  const unreadable =
    noBudget > 0 ||
    rows.some(
      (r) =>
        r.verdict === 'undecided' &&
        !(allowInconclusive && r.code !== null && LINK_BUDGET_FORGIVABLE_CODES.includes(r.code)),
    );
  const exitCode: 0 | 1 | 2 = refuted > 0 ? 1 : evaluated === 0 || unreadable ? 2 : 0;
  return { proved, refuted, undecided, noBudget, evaluated, exitCode };
}

/**
 * The budget of every link. One whose load depends on variants is read in each configuration, at the variants it selects;
 * any other reads a variation at none, and so not at all where the variants give what it reads ({@link pathValuesNested}).
 */
export async function linkBudgetReport(model: Model, opts: LinkBudgetOptions = {}): Promise<AnsweredLinkBudgetReport> {
  const reading = familyReading(model);
  const report = await withFlows(reading, opts, await budgetsRead(reading, opts));
  const rows = report.rows.map((r) => (r.configurations === undefined ? r : { ...r, configurations: answered(r.configurations, answerOfLink) }));
  return asReported(reading, { ...report, ...withAnswers('links', 'rows', rows, answerOfLink) });
}

/** `report`, and each word in it that is another one, or none, with the flows between values as equalities ({@link flowsAsEqualities}) left undecided. */
async function withFlows(model: Model, opts: LinkBudgetOptions, report: LinkBudgetReport): Promise<LinkBudgetReport> {
  const told = (r: { verdict: LinkBudgetVerdict }): boolean => r.verdict === 'proved' || r.verdict === 'refuted';
  const equal = report.rows.some((r) => told(r) || (r.configurations ?? []).some(told)) ? flowsAsEqualities(model) : undefined;
  if (equal === undefined) return report;
  const open = { verdict: 'undecided' as const, code: CODE_NOT_EVALUABLE };
  /** The verdict of the row `i`, or of its configuration `k`, over the rows of another reading. */
  const over = (others: readonly LinkBudgetRow[], i: number, k?: number): LinkBudgetVerdict | undefined => {
    const other = others.length === report.rows.length ? others[i] : others.find((o) => o.link === report.rows[i]!.link);
    return k === undefined ? other?.verdict : other?.configurations?.[k]?.verdict;
  };
  const bound = (await budgetsRead(equal, opts)).rows;
  const differs = (r: LinkBudgetRow, i: number): boolean => (told(r) && over(bound, i) !== r.verdict) || (r.configurations ?? []).some((c, k) => told(c) && over(bound, i, k) !== c.verdict);
  const carried: (readonly LinkBudgetRow[])[] = [];
  if (report.rows.some(differs)) for (const m of flowsCarried(model)) carried.push((await budgetsRead(m, opts)).rows);
  const isSame = (verdict: LinkBudgetVerdict, i: number, k?: number): boolean => over(bound, i, k) === verdict || (carried.length > 0 && carried.every((others) => over(others, i, k) === verdict));
  const rows = report.rows.map((r, i): LinkBudgetRow => {
    const configurations = r.configurations?.map((c, k) => (told(c) && !isSame(c.verdict, i, k) ? { ...c, ...open } : c));
    const changed = told(r) && !isSame(r.verdict, i);
    if (!changed && (configurations ?? []).every((c, k) => c === r.configurations![k])) return r;
    return { ...r, ...(configurations === undefined ? {} : { configurations }), ...(changed ? { ...open, witness: [], detail: flowSentence(model, { rows: [], all: [] }) } : {}) };
  });
  return { ...report, rows, verdict: verdictOf(rows, opts.allowInconclusive === true) };
}

async function budgetsRead(model: Model, opts: LinkBudgetOptions = {}): Promise<LinkBudgetReport> {
  validateLinkBudgetOptions(opts);
  const family = familyAsked(model);
  const report = await reportOf(relationReading(withoutUnsettled(family)), opts);
  const read = pathValuesNested(family);
  if (read === family) return report;
  const byConfiguration = (r: LinkBudgetRow): boolean => (r.configurations ?? []).some((c) => c.label.length > 0);
  if (report.rows.every(byConfiguration)) return report;
  const apart = (await reportOf(relationReading(read), opts)).rows;
  const rows = report.rows.map((r, i) => (byConfiguration(r) ? r : (apart.length === report.rows.length ? apart[i] : apart.find((x) => x.link === r.link)) ?? r));
  return { ...report, rows, verdict: verdictOf(rows, opts.allowInconclusive === true) };
}

async function reportOf(model: Model, opts: LinkBudgetOptions): Promise<LinkBudgetReport> {
  const prepared = prepare(model, opts);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rows = prepared.map((p) => ({ ...p.row }));
  const judged = prepared
    .map((p, i) =>
      p.symbolic !== undefined || (p.capacity !== undefined && p.demands !== undefined) ? i : -1,
    )
    .filter((i) => i >= 0);
  const symbolic = prepared.map((p, i) => (p.symbolic !== undefined ? i : -1)).filter((i) => i >= 0);
  const literal = prepared
    .map((p, i) => (p.symbolic === undefined && p.capacity !== undefined && p.demands !== undefined ? i : -1))
    .filter((i) => i >= 0);
  const solver: LinkBudgetSolver = { available: false };
  if (judged.length > 0) {
    const z3 = await loadZ3();
    if (z3.absent) {
      solver.reason = z3.reason;
      for (const i of judged) {
        rows[i] = {
          ...rows[i]!,
          code: CODE_TOOL_ABSENT,
          detail: z3.reason,
          checks: { script: '', status: 'not-run', reason: z3.reason, timedOut: false, timeoutMs, elapsedMs: 0 },
        };
      }
    } else {
      solver.available = true;
      solver.version = z3.version;
      const variables = (count: number) => ['cap', ...Array.from({ length: count }, (_, i) => `dem${i}`)];
      for (const i of literal) {
        const p = prepared[i]!;
        const script = linkBudgetScript(p.capacity!, p.demands!);
        const out = await z3.check(script, { timeoutMs, variables: variables(p.demands!.length) });
        const row = rows[i]!;
        const checks: LinkBudgetCheck = {
          script,
          status: out.status,
          reason: out.reason,
          timedOut: out.timedOut,
          timeoutMs: out.timeoutMs,
          elapsedMs: out.elapsedMs,
        };
        if (out.status === 'sat') {
          rows[i] = {
            ...row,
            verdict: 'refuted',
            code: CODE_REFUTED,
            detail: (p.row.sum ?? Infinity) > (p.row.capacity ?? 0) ? 'demand exceeds capacity' : 'demand exceeds capacity, by less than the digits printed here show',
            witness: out.witness,
            checks,
          };
        } else if (out.status === 'unsat') {
          rows[i] = { ...row, verdict: 'proved', code: CODE_PROVED, detail: 'within capacity', checks };
        } else {
          rows[i] = {
            ...row,
            code: out.timedOut ? CODE_TIMEOUT : CODE_UNSUPPORTED,
            detail: out.timedOut ? `solver timed out after ${out.timeoutMs} ms` : out.reason || 'solver could not decide',
            checks,
          };
        }
      }
      if (symbolic.length > 0) {
        // The model's own rows come first, so a symbolic obligation is judged beside the axioms,
        // premises and values the rest of the file gives — never against a budget-only context.
        const modelRows = obligationsOf(model).filter((r) => r.role !== 'obligation');
        const pointChecks = new Map(checksByRow(checkConstraints(model)));
        // One link read in several contexts is several questions of one carrier: each is asked beside its own point.
        const rounds: number[][] = [];
        for (const i of symbolic) {
          const round = rounds.find((r) => r.every((j) => prepared[j]!.symbolic!.carrier.id !== prepared[i]!.symbolic!.carrier.id));
          if (round) round.push(i);
          else rounds.push([i]);
        }
        for (const round of rounds) {
          for (const i of round) pointChecks.set(prepared[i]!.symbolic!.carrier.id, prepared[i]!.symbolic!.check);
          const judgedRows = [...modelRows, ...round.map((i) => prepared[i]!.symbolic!.obligation)];
          const results = await judgeBySmt(model, judgedRows, { backend: z3, timeoutMs, pointChecks });
          round.forEach((i, k) => {
            const its = symbolicRow(rows[i]!, results[k]!.judgement, timeoutMs);
            const other = its.verdict === 'undecided' ? undefined : misreadCell(model, prepared[i]!.symbolic!.cells);
            rows[i] = other === undefined ? its : { ...its, verdict: 'undecided', code: CODE_NOT_EVALUABLE, detail: other, witness: [] };
          });
        }
      }
    }
  }
  prepared.forEach((p, i) => {
    if (p.noPass !== undefined && rows[i]!.verdict === 'proved') rows[i] = { ...rows[i]!, verdict: 'undecided', code: CODE_UNSUPPORTED, detail: p.noPass };
  });
  const inherited = opts.element === undefined ? [] : inheritedLinks(model, opts.element);
  const folded = foldUncertain(prepared, rows);
  const collapsed = collapseGroups(folded.prepared, folded.rows).map((r) =>
    r.readAs === undefined ? r : { ...r, detail: `${r.detail}; ${r.readAs.map((x) => `\`${x.written}\` read as \`${x.read}\``).join(', ')}` });
  return {
    ...(opts.element !== undefined ? { element: q(model, opts.element) } : {}),
    ...(inherited.length > 0 ? { inherited } : {}),
    rows: collapsed,
    solver,
    verdict: verdictOf(collapsed, opts.allowInconclusive === true),
  };
}

export function linkBudgetLines(r: LinkBudgetReport, name: string): string[] {
  const solver = r.solver.available
    ? `solver z3 ${r.solver.version}`
    : r.solver.reason ? `solver absent (${r.solver.reason})` : 'no solver was needed';
  const out = [
    `${name}: ${r.rows.length} link(s) — ${r.verdict.proved} proved, ${r.verdict.refuted} refuted, ` +
      `${r.verdict.undecided} undecided, ${r.verdict.noBudget} no-budget; ${solver}`,
    '  link-to-link `carries` allocations are reported by `icd` and are not summed here',
    ...(r.inherited === undefined ? [] : [`  not judged here: ${r.element} also has ${r.inherited.join(', ')} by its type; ask for that link, or for the whole model`]),
  ];
  for (const row of r.rows) {
    const money =
      row.capacity === null
        ? 'capacity ?'
        : `capacity ${realLiteral(row.capacity)} ${row.unit ?? '?'}, sum ${row.sum === null ? '?' : realLiteral(row.sum)} ${row.unit ?? '?'}`;
    out.push(`  ${row.verdict.toUpperCase().padEnd(9)} ${row.link}  ${money}  ${row.detail}`);
    for (const d of row.demands) {
      const magnitude = d.value === null ? (d.written ?? d.expression ?? '?') : realLiteral(d.value);
      out.push(`      demand ${d.exchange} ${magnitude} ${d.unit}`);
    }
    if (row.goal !== undefined) out.push(`      goal ${row.goal}`);
    for (const c of row.configurations ?? []) {
      out.push(`      configuration ${c.label.join(', ') || '(only)'}: ${c.verdict}${c.sum === null ? '' : `, sum ${realLiteral(c.sum)}`}${c.code !== null && c.verdict === 'undecided' ? ` (${c.code})` : ''}`);
    }
    if (row.witness.length > 0) {
      out.push(
        `      witness ${row.witness.map((w) => `${w.symbol}=${w.term}`).join(', ')}`,
      );
    }
    if (row.verdict === 'undecided' && row.code !== null) out.push(`      code ${row.code}`);
  }
  return out;
}
