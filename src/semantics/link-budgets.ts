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

import type { ElementId, ElementRecord, Model } from '@core/index';
import {
  ALLOCATION_KINDS,
  FLOW_KINDS,
  LINK_KINDS,
} from '../validation/rules-allocation';
import { carriersOn } from './keywords';
import { convert, dimEqual, resolveUnit } from './units';
import {
  DEFAULT_TIMEOUT_MS,
  loadZ3,
  type CheckStatus,
  type WitnessValue,
} from './smt/z3-bridge';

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
  /** Magnitude converted into the link's unit. */
  value: number;
  /** The unit as written on the demand (or inherited from the link). */
  unit: string;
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
}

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
}

interface Quantity {
  value: number;
  unit?: string;
}

interface QuantityRead {
  quantity?: Quantity;
  error?: string;
}

interface Prepared {
  row: LinkBudgetRow;
  capacity?: number;
  demands?: number[];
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

function cellText(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== 'string') return undefined;
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string') return parsed;
    } catch {
      // A malformed literal is still text somebody wrote; never drop it quietly.
    }
    return raw.slice(1, -1);
  }
  return raw;
}

function cellsOf(model: Model, carrier: ElementRecord): { cells: Map<string, Cell>; unknown: string[] } {
  const cells = new Map<string, Cell>();
  const unknown: string[] = [];
  for (const cell of model.children(carrier.id)) {
    if (cell.eClass !== 'AttributeUsage') continue;
    const name = cell.declaredName ?? '';
    const value = cellText(cell.attrs.value);
    if (name === '' || value === undefined) continue;
    const ownUnit = cellText(cell.attrs.unit);
    cells.set(name, { name, value: cell.attrs.value, ...(ownUnit ? { unit: ownUnit } : {}) });
    if (name !== 'capacity' && name !== 'demand' && name !== 'unit') unknown.push(name);
  }
  return { cells, unknown };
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
  const value = numericLiteral(hits[0]!.attrs.value);
  if (value === undefined) return { error: `feature ${name} is not a literal number` };
  const unit = cellText(hits[0]!.attrs.unit);
  return { quantity: { value, ...(unit ? { unit } : {}) } };
}

function quantityOf(model: Model, holder: ElementRecord, cell: Cell | undefined): QuantityRead {
  if (cell === undefined) return { error: 'cell is missing' };
  const direct = numericLiteral(cell.value);
  if (direct !== undefined) return { quantity: { value: direct, ...(cell.unit ? { unit: cell.unit } : {}) } };
  const written = cellText(cell.value)?.trim() ?? '';
  if (written === '') return { error: 'cell has no readable value' };
  const named = namedQuantity(model, holder, written);
  if (named.error !== undefined) return { error: `${written}: ${named.error}` };
  if (cell.unit !== undefined && named.quantity!.unit !== undefined && cell.unit !== named.quantity!.unit) {
    return { error: `${written} states two different units` };
  }
  return {
    quantity: {
      value: named.quantity!.value,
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

export function linkBudgetScript(capacity: number, demands: readonly number[]): string {
  const lines = ['(set-logic QF_LRA)', '(declare-const cap Real)'];
  demands.forEach((_, i) => lines.push(`(declare-const dem${i} Real)`));
  lines.push(`(assert (= cap ${realLiteral(capacity)}))`);
  demands.forEach((d, i) => lines.push(`(assert (= dem${i} ${realLiteral(d)}))`));
  lines.push(`(assert (> (+ ${demands.map((_, i) => `dem${i}`).join(' ')}) cap))`);
  lines.push('(check-sat)', '(exit)');
  return lines.join('\n');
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
  for (const link of links) {
    const name = q(model, link.id);
    const base = { link: name, capacity: null, sum: null, unit: null, demands: [], witness: [] };
    const carriers = carriersOn(model, link.id, isLinkBudgetCarrier);
    if (carriers.length === 0) {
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
    const capacityRead = quantityOf(model, link, cells.get('capacity'));
    if (capacityRead.error !== undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `capacity: ${capacityRead.error}`) });
      continue;
    }
    const capacityUnitName = capacityRead.quantity!.unit ?? unitName;
    const capacityUnit = resolveUnit(capacityUnitName);
    if (capacityUnit === undefined) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, `unknown capacity unit ${capacityUnitName}`) });
      continue;
    }
    if (!dimEqual(capacityUnit.dimension, unit.dimension)) {
      out.push({
        row: undecided(base, CODE_UNSUPPORTED, `incompatible capacity unit (${capacityUnitName} vs ${unitName})`),
      });
      continue;
    }
    const capacityValue = convert(capacityRead.quantity!.value, capacityUnit, unit);
    if (!Number.isFinite(capacityValue)) {
      out.push({ row: undecided(base, CODE_UNSUPPORTED, 'capacity does not convert to a finite number') });
      continue;
    }

    const carried = allocations.filter((al) => al.target?.[0] === link.id && al.source?.[0] !== undefined);
    const flows = carried
      .map((al) => model.get(al.source![0]!))
      .filter((el): el is ElementRecord => el !== undefined && FLOW_KINDS.has(el.eClass));
    if (flows.length === 0) {
      out.push({
        row: undecided(
          { ...base, capacity: capacityValue, unit: unitName },
          CODE_UNSUPPORTED,
          'no-demand: no carried exchange — zero demand is never assumed',
        ),
      });
      continue;
    }

    const demands: LinkBudgetDemand[] = [];
    const values: number[] = [];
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
      const value = convert(demandRead.quantity!.value, demandUnit, unit);
      if (!Number.isFinite(value)) {
        failure = `${flowName}: demand does not convert to a finite number`;
        break;
      }
      demands.push({ exchange: flowName, value, unit: demandUnitName });
      values.push(value);
    }
    if (failure !== undefined) {
      out.push({
        row: undecided(
          { ...base, capacity: capacityValue, unit: unitName, demands },
          CODE_UNSUPPORTED,
          failure,
        ),
      });
      continue;
    }
    out.push({
      row: {
        ...base,
        capacity: capacityValue,
        sum: values.reduce((n, v) => n + v, 0),
        unit: unitName,
        demands,
        verdict: 'undecided',
        code: CODE_UNSUPPORTED,
        detail: 'not judged',
        checks: { script: '', status: 'not-run', reason: 'not judged', timedOut: false, timeoutMs: 0, elapsedMs: 0 },
      },
      capacity: capacityValue,
      demands: values,
    });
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

export async function linkBudgetReport(model: Model, opts: LinkBudgetOptions = {}): Promise<LinkBudgetReport> {
  validateLinkBudgetOptions(opts);
  const prepared = prepare(model, opts);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rows = prepared.map((p) => ({ ...p.row }));
  const judged = prepared.map((p, i) => (p.capacity === undefined || p.demands === undefined ? -1 : i)).filter((i) => i >= 0);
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
      for (const i of judged) {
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
            detail: 'demand exceeds capacity',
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
    }
  }
  return {
    ...(opts.element !== undefined ? { element: q(model, opts.element) } : {}),
    rows,
    solver,
    verdict: verdictOf(rows, opts.allowInconclusive === true),
  };
}

export function linkBudgetLines(r: LinkBudgetReport, name: string): string[] {
  const solver = r.solver.available
    ? `solver z3 ${r.solver.version}`
    : `solver absent${r.solver.reason ? ` (${r.solver.reason})` : ''}`;
  const out = [
    `${name}: ${r.rows.length} link(s) — ${r.verdict.proved} proved, ${r.verdict.refuted} refuted, ` +
      `${r.verdict.undecided} undecided, ${r.verdict.noBudget} no-budget; ${solver}`,
    '  link-to-link `carries` allocations are reported by `icd` and are not summed here',
  ];
  for (const row of r.rows) {
    const money =
      row.capacity === null
        ? 'capacity ?'
        : `capacity ${realLiteral(row.capacity)} ${row.unit ?? '?'}, sum ${row.sum === null ? '?' : realLiteral(row.sum)} ${row.unit ?? '?'}`;
    out.push(`  ${row.verdict.toUpperCase().padEnd(9)} ${row.link}  ${money}  ${row.detail}`);
    for (const d of row.demands) {
      out.push(`      demand ${d.exchange} ${realLiteral(d.value)} ${d.unit}`);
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
